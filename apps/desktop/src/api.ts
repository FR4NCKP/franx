import type { AiSettings } from './ai-settings.ts';
import { type Answerer, ask } from './ask.ts';
import { type Imported, exportTo, importFrom } from './backup.ts';
import { UserError } from './errors.ts';
import { readImage, titleFrom } from './extract.ts';
import type { Item, Memory } from './memory.ts';
import type { Updates } from './updates.ts';
import { AiError, type Image, type ProviderId, type Providers, isProvider } from './providers.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUESTION_MAX = 2000;
const TYPES = ['note', 'url', 'img', 'doc'];

function id(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new UserError('Dato inválido');
  return v;
}
function text(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length > max) throw new UserError('Texto inválido');
  return v;
}

const maybe = (v: unknown, max: number) => (v == null ? undefined : text(v, max));

function provider(v: unknown): ProviderId {
  if (!isProvider(v)) throw new UserError('IA desconocida');
  return v;
}

export interface Deps {
  memory: Memory;
  ai: AiSettings;
  providers: Providers;
  local: { installed(): boolean; start(): Promise<boolean> };
  updates: Updates;
  /** Avisos hacia la ventana: trozos de la respuesta y avance de la descarga. */
  emit(id: string, type: string, data: unknown): void;
  openPage(provider: ProviderId): void;
  /** Abre una copia del documento con el programa de Windows. */
  openFile(file: { path: string; name: string }): Promise<void>;
  /** Ventanas de Windows para elegir dónde guardar o qué respaldo abrir; null si la persona cancela. */
  pickSave(name: string): Promise<string | null>;
  pickOpen(): Promise<string | null>;
  /** La captura lista para enviarla a la IA. */
  image(path: string): Image;
}

/** La IA elegida, o null si todavía no hay ninguna. */
export function answerer(ai: AiSettings, providers: Providers): Answerer | null {
  const c = ai.chosen();
  return c && { local: c.provider === 'local', stream: (msgs, s) => providers.stream(c.provider, c.key, c.model, msgs, s) };
}

/** Las únicas operaciones que la ventana puede pedir. Todo lo que llega se valida aquí. */
export function createApi({ memory: m, ai, providers, local, updates, emit, openPage, openFile, pickSave, pickOpen, image }: Deps) {
  /** Preguntas y descargas en curso, para poder cancelarlas. */
  const running = new Map<string, AbortController>();
  const track = async <T>(key: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const c = new AbortController();
    running.set(key, c);
    try { return await fn(c.signal); } finally { running.delete(key); }
  };

  let copying = false;
  const alone = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (copying) throw new UserError('Espera a que termine el respaldo en curso');
    copying = true;
    try { return await fn(); } finally { copying = false; }
  };

  const ops: Record<string, (a: Record<string, unknown>) => unknown> = {
    'notebooks.list': () => m.notebooks(),
    'notebooks.create': (a) => m.createNotebook(text(a.name, 1000)),
    'notebooks.rename': (a) => m.renameNotebook(id(a.id), text(a.name, 1000)),
    'notebooks.stats': (a) => m.notebookStats(id(a.id)),
    'notebooks.remove': (a) => m.removeNotebook(id(a.id)),
    'usage': () => m.usage(),
    'items.list': (a) => m.items(id(a.notebookId), typeof a.before === 'number' ? a.before : undefined),
    'items.get': (a) => {
      if (!Array.isArray(a.ids) || a.ids.length > 1000) throw new UserError('Dato inválido');
      return m.itemsById(a.ids.map(id));
    },
    'items.add': (a) => {
      if (!TYPES.includes(a.type as string)) throw new UserError('Dato inválido');
      if (a.bytes != null && !(a.bytes instanceof Uint8Array)) throw new UserError('Dato inválido');
      m.add({
        id: id(a.id), notebookId: id(a.notebookId), type: a.type as Item['type'], title: text(a.title, 1000),
        content: maybe(a.content, 100_000), url: maybe(a.url, 5000), fileName: maybe(a.fileName, 1000),
        file: a.bytes ? { bytes: a.bytes, ext: text(a.ext, 10) } : undefined,
      });
    },
    'items.open': async (a) => {
      const file = m.file(id(a.id));
      if (file?.type !== 'doc') throw new UserError('Ese documento ya no existe');
      await openFile(file);
    },
    /** "Leer con IA": envía la captura a la IA elegida, solo porque la persona lo pidió. */
    'items.readImage': (a) => {
      const itemId = id(a.id);
      const file = m.file(itemId);
      const who = answerer(ai, providers);
      if (file?.type !== 'img') throw new UserError('Esa imagen ya no existe');
      if (!who) throw new UserError('Primero elige una IA en Tu IA');
      return track(itemId, async (signal) => {
        if (who.local) await local.start();
        const content = await readImage(who, image(file.path), signal);
        await m.setText(itemId, content, titleFrom(content));
      });
    },
    'items.move': (a) => m.moveItem(id(a.id), id(a.notebookId)),
    'items.remove': (a) => m.removeItem(id(a.id)),
    'items.ingest': (a) => { void m.ingest(id(a.id)); },
    'backup.export': (a) => alone(async (): Promise<boolean> => {
      const run = id(a.run);
      const path = await pickSave(`franx-memoria-${new Date().toLocaleDateString('sv')}.zip`);
      if (path) await exportTo(m, path, (t) => emit(run, 'progress', t));
      return !!path;
    }),
    'backup.import': (a) => alone(async (): Promise<Imported | null> => {
      const run = id(a.run);
      const path = await pickOpen();
      if (!path) return null;
      const r = await importFrom(m, path, (t) => emit(run, 'progress', t));
      void m.resume(); // los vectores se preparan de nuevo en esta computadora
      return r;
    }),
    'chat.list': (a) => m.conversations(id(a.notebookId)),
    'chat.messages': (a) => m.messages(id(a.id)),
    'chat.remove': (a) => m.removeConversation(id(a.id)),
    'chat.ask': (a) => {
      const question = text(a.question, 100_000).trim();
      if (!question) throw new UserError('Falta la pregunta');
      if (question.length > QUESTION_MAX) throw new UserError(`La pregunta supera los ${QUESTION_MAX} caracteres`);
      const run = id(a.run);
      const input = { question, notebookId: id(a.notebookId), conversationId: a.conversationId == null ? null : id(a.conversationId) };
      const who = answerer(ai, providers);
      return track(run, async (signal) => {
        if (who?.local) await local.start();
        return ask(m, input, who,
          { meta: (e) => emit(run, 'meta', e), delta: (t) => emit(run, 'delta', t) }, signal);
      });
    },
    'run.cancel': (a) => { running.get(id(a.run))?.abort(); },

    'update.state': () => ({ version: updates.version, updated: updates.updated }),
    'update.check': () => updates.check(),
    'update.download': (a) => { const run = id(a.run); return updates.download((pct) => emit(run, 'progress', pct)); },
    'update.install': () => {
      if (copying) throw new UserError('Espera a que termine el respaldo en curso');
      updates.install();
    },

    'ai.state': () => ai.state(),
    'ai.saveKey': async (a) => { await ai.saveKey(provider(a.provider), text(a.key, 2000)); return ai.state(); },
    'ai.choose': async (a) => { await ai.choose(provider(a.provider)); return ai.state(); },
    'ai.setModel': (a) => { ai.setModel(provider(a.provider), text(a.model, 300)); return ai.state(); },
    'ai.removeKey': (a) => { ai.removeKey(provider(a.provider)); return ai.state(); },
    'ai.refresh': async (a) => { await ai.refresh(provider(a.provider)); return ai.state(); },
    'ai.openPage': (a) => openPage(provider(a.provider)),
    /** ¿Qué le falta a la IA local? */
    'ai.local': async () => {
      if (!(await local.start())) return local.installed() ? 'stopped' : 'missing';
      await ai.refresh('local');
      return ai.state().providers.find((p) => p.id === 'local')!.models.length ? 'ready' : 'no-model';
    },
    'ai.pull': (a) => {
      const run = id(a.run);
      return track(run, async (signal) => {
        for await (const pct of providers.pull(signal)) emit(run, 'progress', pct);
        await ai.refresh('local');
      });
    },
  };

  return async (op: unknown, args: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> => {
    const run = op !== 'run.cancel' && (args as { run?: unknown } | null | undefined)?.run;
    try {
      if (typeof op !== 'string' || !Object.hasOwn(ops, op)) throw new UserError('Operación desconocida');
      return { ok: true, value: await ops[op](args && typeof args === 'object' ? args as Record<string, unknown> : {}) };
    } catch (e) {
      const known = e instanceof UserError || e instanceof AiError;
      if (!known) console.error('falló', op, e instanceof Error ? e.name : 'error'); // sin contenido de la memoria
      return { ok: false, error: known ? e.message : 'Algo falló en Franx. Inténtalo otra vez.' };
    } finally {
      // El resultado viaja por otro camino y puede adelantarse: "end" le dice a la ventana que ya le llegaron todos los avisos.
      if (typeof run === 'string') emit(run, 'end', null);
    }
  };
}
