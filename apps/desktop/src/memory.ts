import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { chunkText } from './chunk.ts';
import { tx } from './db.ts';
import { DOC_EXTS } from './docs.ts';
import type { Embed } from './embedder.ts';
import { LaterError, UserError } from './errors.ts';
import { search, toBlob } from './search.ts';

export { UserError };

export const NOTE_MAX = 10_000;
export const FILE_MAX = 25 * 1024 * 1024;
/** A la ventana le basta el comienzo: el texto de un documento puede tener un millón de caracteres. */
const PREVIEW = 20_000;
/** Título de una imagen sin nombre. El segundo es el de las versiones anteriores y la web. */
const AUTO_IMG_TITLES = ['Imagen pegada', 'Captura pegada'];
export const IMG_EXTS = ['png', 'jpg', 'webp'];
const PAGE = 60;
const EMBED_BATCH = 8;
const HISTORY = 4;

export interface Source { n: number; itemId: string | null; quote: string; bm25: number; vec: number; rrf: number }
export interface Item {
  id: string; type: 'img' | 'url' | 'note' | 'doc'; title: string; content: string; url?: string; fileName?: string;
  /** Archivo de la captura o del documento, dentro de la carpeta "archivos". */
  imagePath?: string;
  status: 'pending' | 'indexing' | 'ready' | 'error'; error?: string; createdAt: number;
}

/** Saca el texto de una captura, un enlace o un documento. */
export type Extract = (item: Item, path: string | null, signal: AbortSignal) => Promise<{ content: string; title?: string }>;
export interface NewItem {
  id: string; notebookId: string; type: Item['type']; title: string;
  content?: string; url?: string; fileName?: string; file?: { bytes: Uint8Array; ext: string };
}

const COLS = 'url, file_name as fileName, file_path as imagePath, status, error, created_at as createdAt';
const ITEM_COLS = `id, type, title, substr(content, 1, ${PREVIEW}) as content, ${COLS}`;

/** La memoria de Franx en esta PC: cuadernos, recuerdos, búsqueda y conversaciones. */
export class Memory {
  readonly db: DatabaseSync;
  private readonly path: string;
  /** Carpeta de capturas y documentos. */
  readonly files: string;
  private readonly embed: Embed;
  private readonly extract: Extract;
  /** Los recuerdos se procesan de a uno, en orden. Enlaces y documentos van en otra fila: un libro o una página lenta no hacen esperar a las notas. */
  private readonly lanes: Record<'fast' | 'slow', Promise<void>> = { fast: Promise.resolve(), slow: Promise.resolve() };
  private readonly queued = new Map<string, Promise<void>>();
  private readonly stop = new AbortController();
  private closed = false;

  constructor(db: DatabaseSync, path: string, embed: Embed, extract: Extract = async () => ({ content: '' })) {
    this.db = db;
    this.path = path;
    this.files = join(dirname(path), 'archivos');
    this.embed = embed;
    this.extract = extract;
    mkdirSync(this.files, { recursive: true });
  }

  // ===== Cuadernos =====
  notebooks() {
    return this.db.prepare(`
      select id, name, created_at as createdAt, (select count(*) from items where notebook_id = notebooks.id) as items
      from notebooks order by created_at, rowid`).all() as { id: string; name: string; createdAt: number; items: number }[];
  }

  createNotebook(name: string) {
    const nb = { id: randomUUID(), name: cleanName(name), createdAt: Date.now(), items: 0 };
    this.db.prepare('insert into notebooks (id, name, created_at) values (?, ?, ?)').run(nb.id, nb.name, nb.createdAt);
    return nb;
  }

  renameNotebook(id: string, name: string): void {
    this.mustChange(this.db.prepare('update notebooks set name = ? where id = ?').run(cleanName(name), id), 'Ese cuaderno ya no existe');
  }

  notebookStats(id: string) {
    const n = (table: string) => (this.db.prepare(`select count(*) as n from ${table} where notebook_id = ?`).get(id) as { n: number }).n;
    return { items: n('items'), conversations: n('conversations') };
  }

  removeNotebook(id: string): void {
    const paths = tx(this.db, () => {
      if (this.notebooks().length <= 1) throw new UserError('No puedes borrar tu único cuaderno');
      const rows = this.db.prepare('select file_path as p from items where notebook_id = ? and file_path is not null').all(id) as { p: string }[];
      this.db.prepare('delete from notebooks where id = ?').run(id);
      return rows.map((r) => r.p);
    });
    paths.forEach((p) => dropFile(join(this.files, p)));
  }

  /** Lo que ocupa la memoria y lo que queda libre en el disco. */
  usage() {
    const size = (p: string) => statSync(p, { throwIfNoEntry: false })?.size ?? 0;
    const disk = statfsSync(dirname(this.path));
    const files = readdirSync(this.files).reduce((n, f) => n + size(join(this.files, f)), 0);
    return { files, db: size(this.path) + size(this.path + '-wal'), free: disk.bavail * disk.bsize };
  }

  // ===== Recuerdos =====
  items(notebookId: string, before?: number): { items: Item[]; more: boolean } {
    const rows = this.db.prepare(`
      select ${ITEM_COLS} from items where notebook_id = ? and created_at < ?
      order by created_at desc, rowid desc limit ?`).all(notebookId, before ?? Number.MAX_SAFE_INTEGER, PAGE + 1);
    return { items: rows.slice(0, PAGE).map(toItem), more: rows.length > PAGE };
  }

  itemsById(ids: string[]): Item[] {
    if (!ids.length) return [];
    return this.db.prepare(`select ${ITEM_COLS} from items where id in (select value from json_each(?))`).all(JSON.stringify(ids)).map(toItem);
  }

  /** Guarda un recuerdo. El archivo se escribe antes que la fila: nunca queda una fila sin su archivo. */
  add(item: NewItem): void {
    const { id, notebookId, type, file } = item;
    this.mustHaveNotebook(notebookId);
    let content = '';
    let url: string | null = null;
    if (type === 'note') {
      content = item.content ?? '';
      if (!content.trim()) throw new UserError('La nota está vacía');
      if (content.length > NOTE_MAX) throw new UserError('La nota supera los 10 000 caracteres');
    } else if (type === 'url') {
      const u = URL.parse(item.url ?? '');
      if (!u || !/^https?:$/.test(u.protocol)) throw new UserError('Ese enlace no es válido');
      url = u.href;
    } else {
      if (!file?.bytes.length) throw new UserError('El archivo está vacío');
      if (file.bytes.length > FILE_MAX) throw new UserError('El archivo pesa más de 25 MB');
      if (!(type === 'img' ? IMG_EXTS : DOC_EXTS as readonly string[]).includes(file.ext)) throw new UserError('Franx no puede guardar ese tipo de archivo');
    }
    const name = file && type !== 'note' && type !== 'url' ? `${id}.${file.ext}` : null;
    if (name) writeFileSync(join(this.files, name), file!.bytes, { flag: 'wx' });
    try {
      this.db.prepare(`insert into items (id, notebook_id, type, title, content, url, file_path, file_name, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, notebookId, type, item.title.slice(0, 300), content, url, name, item.fileName?.slice(0, 255) ?? null, Date.now());
    } catch (e) {
      if (name) dropFile(join(this.files, name));
      throw e;
    }
  }

  /** Dónde está el archivo de una captura o un documento. */
  file(id: string): { path: string; type: Item['type']; name: string } | null {
    const r = this.db.prepare('select type, file_path as p, file_name as name from items where id = ? and file_path is not null').get(id) as { type: Item['type']; p: string; name: string | null } | undefined;
    return r ? { path: join(this.files, r.p), type: r.type, name: r.name ?? r.p } : null;
  }

  moveItem(id: string, notebookId: string): void {
    this.mustHaveNotebook(notebookId);
    this.mustChange(this.db.prepare('update items set notebook_id = ? where id = ?').run(notebookId, id), 'Ese recuerdo ya no existe');
  }

  removeItem(id: string): void {
    const file = this.file(id);
    this.db.prepare('delete from items where id = ?').run(id);
    if (file) dropFile(file.path);
  }

  /** Pone el recuerdo en la cola para leerlo y que se pueda buscar. */
  ingest(id: string): Promise<void> {
    const waiting = this.queued.get(id);
    if (waiting) return waiting;
    const type = (this.db.prepare('select type from items where id = ?').get(id) as { type: string } | undefined)?.type;
    if (!type) return Promise.resolve();
    this.db.prepare(`update items set status = 'indexing', error = null where id = ?`).run(id);
    const lane = type === 'url' || type === 'doc' ? 'slow' : 'fast';
    const job = this.lanes[lane].then(() => this.process(id)).catch(() => {}).finally(() => this.queued.delete(id));
    this.lanes[lane] = job;
    this.queued.set(id, job);
    return job;
  }

  /** Al abrir: termina lo que quedó a medias y los recuerdos que se guardaron sin vectores. */
  async resume(): Promise<void> {
    const rows = this.db.prepare(`
      select id from items where status in ('pending', 'indexing')
      or exists (select 1 from chunks c where c.item_id = items.id and not exists (select 1 from vectors v where v.chunk_id = c.id))
      order by created_at`).all() as { id: string }[];
    await Promise.all(rows.map((r) => this.ingest(r.id)));
  }

  /** Cambia el texto de una captura por el que leyó la IA. */
  async setText(id: string, content: string, title?: string): Promise<void> {
    const item = this.row(id);
    if (!item) throw new UserError('Ese recuerdo ya no existe');
    if (!(await this.index({ ...item, content, title: this.titled(item, title) }))) throw new UserError('No pude guardar el texto. Inténtalo otra vez.');
  }

  private async process(id: string): Promise<void> {
    let item = this.closed ? undefined : this.row(id);
    if (!item) return;
    if (item.type !== 'note' && !item.content) {
      try {
        const read = await this.extract(item, this.file(id)?.path ?? null, this.stop.signal);
        item = { ...item, content: read.content, title: this.titled(item, read.title) };
      } catch (e) {
        if (this.closed) return; // se termina la próxima vez que se abra Franx
        this.db.prepare('update items set status = ?, error = ? where id = ?')
          .run(e instanceof LaterError ? 'pending' : 'error', e instanceof UserError ? e.message : 'No pude leer este recuerdo', id);
        return;
      }
    }
    if (!(await this.index(item)) && !this.closed) this.db.prepare(`update items set status = 'error', error = 'No pude preparar este recuerdo' where id = ?`).run(id);
  }

  /** El título que escribió la persona se respeta; el automático se cambia por uno mejor. */
  private titled(item: Item, better?: string): string {
    return better && (item.type === 'url' || (item.type === 'img' && AUTO_IMG_TITLES.includes(item.title))) ? better.slice(0, 300) : item.title;
  }

  /** Guarda el texto y sus fragmentos de una sola vez. */
  private async index(item: Item): Promise<boolean> {
    const { id, title, content } = item;
    const parts = chunkText(content);
    // Una captura sin texto igual se encuentra por el título que le pusieron.
    if (!parts.length && !AUTO_IMG_TITLES.includes(title)) parts.push(title);
    const vectors: Float32Array[][] = [];
    try {
      for (let i = 0; i < parts.length && !this.closed; i += EMBED_BATCH) {
        vectors.push(...await this.embed(parts.slice(i, i + EMBED_BATCH).map((body) => ({ title, body }))));
      }
    } catch {
      vectors.length = 0; // sin el modelo, el recuerdo igual se encuentra por palabras; se completa al volver a abrir
    }
    if (this.closed) return false;
    try {
      tx(this.db, () => {
        if (!this.row(id)) return; // lo borraron mientras se procesaba
        this.db.prepare('delete from chunks where item_id = ?').run(id);
        const chunk = this.db.prepare('insert into chunks (item_id, pos, content) values (?, ?, ?)');
        const fts = this.db.prepare('insert into chunks_fts (rowid, title, content) values (?, ?, ?)');
        const vec = this.db.prepare('insert into vectors (chunk_id, pos, vec) values (?, ?, ?)');
        parts.forEach((body, pos) => {
          const { lastInsertRowid } = chunk.run(id, pos, body);
          fts.run(lastInsertRowid, title, body);
          vectors[pos]?.forEach((v, k) => vec.run(lastInsertRowid, k, toBlob(v)));
        });
        this.db.prepare(`update items set title = ?, content = ?, status = 'ready', error = null where id = ?`).run(title, content, id);
      });
      return true;
    } catch {
      return false;
    }
  }

  /** El recuerdo con su texto completo. */
  private row(id: string): Item | undefined {
    const r = this.db.prepare(`select id, type, title, content, ${COLS} from items where id = ?`).get(id);
    return r && toItem(r);
  }

  // ===== Conversaciones =====
  conversations(notebookId: string) {
    return this.db.prepare(`
      select id, title, updated_at as updatedAt from conversations where notebook_id = ?
      order by updated_at desc, rowid desc limit 40`).all(notebookId) as { id: string; title: string; updatedAt: number }[];
  }

  messages(conversationId: string) {
    const sources = this.db.prepare(`
      select n, item_id as itemId, quote, score_bm25 as bm25, score_vec as vec, score_rrf as rrf
      from message_sources where message_id = ? order by n`);
    const rows = this.db.prepare(`
      select id, role, content, latency_ms as latencyMs, created_at as createdAt
      from messages where conversation_id = ? order by seq`).all(conversationId) as
      { id: string; role: 'user' | 'assistant'; content: string; latencyMs: number | null; createdAt: number }[];
    return rows.map((m) => ({ ...m, latencyMs: m.latencyMs ?? undefined, sources: sources.all(m.id).map((s) => ({ ...s })) as unknown as Source[] }));
  }

  removeConversation(id: string): void {
    this.db.prepare('delete from conversations where id = ?').run(id);
  }

  /** Lo que hace falta para responder: conversación, fragmentos más cercanos y mensajes recientes. */
  async find(input: { question: string; conversationId: string | null; notebookId: string }, count: number) {
    this.mustHaveNotebook(input.notebookId);
    const known = !!input.conversationId && !!this.db.prepare('select 1 from conversations where id = ? and notebook_id = ?').get(input.conversationId, input.notebookId);
    const recent = known ? this.messages(input.conversationId!).slice(-HISTORY) : [];
    let hits = await this.near(input.notebookId, input.question, count);
    // "¿Y a qué hora?" no dice de qué habla: se busca junto con la pregunta anterior.
    const last = recent.findLast((m) => m.role === 'user')?.content;
    if (!hits.length && last) hits = await this.near(input.notebookId, `${last}\n${input.question}`, count);

    const items = new Map(this.itemsById(hits.map((h) => h.itemId)).map((i) => [i.id, i]));
    const sources = hits.filter((h) => items.has(h.itemId)).map((h, i) => {
      const { title, type, createdAt } = items.get(h.itemId)!;
      return { n: i + 1, itemId: h.itemId, quote: h.content, bm25: h.bm25, vec: h.vec, rrf: h.rrf, title, type, createdAt };
    });
    // Sin las citas viejas, que usaban otra numeración.
    const history = recent.map((m) => ({ role: m.role, content: m.content.replace(/\[\d{1,2}\]/g, '').slice(0, 1500) }));
    return { conversationId: known ? input.conversationId! : randomUUID(), isNew: !known, sources, history };
  }

  private async near(notebookId: string, text: string, count: number) {
    const vector = await this.embed([{ title: '', body: text }]).then((r) => r[0]?.[0] ?? null, () => null);
    return search(this.db, notebookId, text, vector, count);
  }

  /** Guarda la pregunta y su respuesta juntas. Devuelve el id de la respuesta, o null si borraron la conversación mientras tanto. */
  saveTurn(input: { question: string; conversationId: string; notebookId: string; isNew: boolean }, answer: string, sources: Source[], askedAt: number, latencyMs: number): string | null {
    const messageId = randomUUID();
    const { conversationId, question, notebookId } = input;
    if (!input.isNew && !this.db.prepare('select 1 from conversations where id = ?').get(conversationId)) return null;
    tx(this.db, () => {
      this.mustHaveNotebook(notebookId);
      const now = Date.now();
      this.db.prepare('insert into conversations (id, notebook_id, title, created_at, updated_at) values (?, ?, ?, ?, ?) on conflict (id) do update set updated_at = excluded.updated_at')
        .run(conversationId, notebookId, question.slice(0, 80), now, now);
      const add = this.db.prepare('insert into messages (id, conversation_id, role, content, latency_ms, created_at) values (?, ?, ?, ?, ?, ?)');
      add.run(randomUUID(), conversationId, 'user', question, null, askedAt);
      add.run(messageId, conversationId, 'assistant', answer, latencyMs, now);
      const src = this.db.prepare('insert into message_sources (message_id, n, item_id, quote, score_bm25, score_vec, score_rrf) values (?, ?, (select id from items where id = ?), ?, ?, ?, ?)');
      for (const x of sources) src.run(messageId, x.n, x.itemId, x.quote, x.bm25, x.vec, x.rrf);
    });
    return messageId;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stop.abort();
    this.db.close();
  }

  private mustHaveNotebook(id: string): void {
    if (!this.db.prepare('select 1 from notebooks where id = ?').get(id)) throw new UserError('Ese cuaderno ya no existe');
  }

  private mustChange(r: { changes: number | bigint }, message: string): void {
    if (!r.changes) throw new UserError(message);
  }
}

function dropFile(path: string): void {
  try { rmSync(path, { force: true, maxRetries: 3 }); } catch { console.error('no se pudo borrar un archivo'); }
}

function toItem(r: Record<string, unknown>): Item {
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)) as unknown as Item;
}

function cleanName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!clean) throw new UserError('Ponle un nombre al cuaderno');
  return clean;
}
