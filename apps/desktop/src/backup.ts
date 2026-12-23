import { createReadStream, createWriteStream, existsSync, renameSync, rmSync, statfsSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { type Entry, openPromise } from 'yauzl';
import { ZipFile } from 'yazl';
import { tx } from './db.ts';
import { DOC_EXTS, clip } from './docs.ts';
import { UserError } from './errors.ts';
import { FILE_MAX, IMG_EXTS, type Memory } from './memory.ts';

const DATA = 'franx-memoria.json';
const VERSION = 2;
const JSON_MAX = 400e6;
const NOT_OURS = 'Ese archivo no es un respaldo de Franx';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = Record<string, unknown>;
type Progress = (text: string) => void;

const noSpace = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOSPC';

/**
 * Guarda toda la memoria en un .zip con el mismo formato que la versión web: un JSON y los archivos.
 * Las claves de las IA y los vectores no se incluyen.
 */
export async function exportTo(m: Memory, target: string, progress: Progress = () => {}): Promise<void> {
  progress('Leyendo tus recuerdos…');
  const all = (sql: string) => m.db.prepare(sql).all().map((r) => {
    for (const k of ['created_at', 'updated_at']) if (k in r) r[k] = new Date(Number(r[k])).toISOString();
    return r as Row;
  });
  const items = all('select id, notebook_id, type, title, content, url, file_path as image_path, file_name, status, created_at from items order by created_at, rowid');
  const files: { from: string; to: string; packed: boolean }[] = [];
  for (const it of items) {
    const stored = it.image_path as string | null;
    const from = stored && join(m.files, stored);
    it.archivo = from && existsSync(from) ? inZip(it, stored) : null;
    if (it.archivo) files.push({ from: from!, to: it.archivo as string, packed: !/\.(txt|md|csv)$/.test(stored!) });
  }
  const data = {
    app: 'Franx', version: VERSION, exportedAt: new Date().toISOString(),
    notebooks: all('select id, name, created_at from notebooks order by created_at, rowid'),
    items,
    conversations: all('select id, notebook_id, title, created_at, updated_at from conversations order by created_at'),
    messages: all('select id, conversation_id, role, content, latency_ms, created_at from messages order by seq'),
    message_sources: all('select message_id, n, item_id, quote, score_bm25, score_vec, score_rrf from message_sources order by message_id, n'),
  };

  const zip = new ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(data)), DATA);
  // Si un archivo no se puede leer, falla toda la exportación: mejor avisar que entregar un respaldo incompleto.
  const fail = (e: Error) => { (zip.outputStream as unknown as Readable).destroy(e); };
  let done = 0;
  for (const f of files) {
    // Capturas, PDF y Office ya vienen comprimidos.
    zip.addReadStreamLazy(f.to, { compress: !f.packed }, (cb) => {
      progress(`Copiando archivos… ${++done} de ${files.length}`);
      cb(null, createReadStream(f.from).on('error', fail));
    });
  }
  zip.on('error', fail);
  zip.end();
  // Con otro nombre hasta terminar: un respaldo a medias nunca parece completo ni pisa al anterior.
  const partial = target + '.parcial';
  try {
    await pipeline(zip.outputStream, createWriteStream(partial, { flush: true }));
    renameSync(partial, target);
  } catch (e) {
    rmSync(partial, { force: true });
    throw new UserError(noSpace(e) ? 'No hay espacio en el disco para guardar el respaldo' : 'No pude guardar el respaldo ahí. Prueba en otra carpeta.');
  }
}

function inZip(it: Row, stored: string): string {
  if (it.type !== 'doc') return 'imagenes/' + stored;
  return `documentos/${String(it.id).slice(0, 8)}-${String(it.file_name || stored).replace(/[/:*?"<>|\\\u0000-\u001f]+/g, '_')}`;
}

export interface Imported { added: number; known: number; failed: number }

/** Suma un respaldo a la memoria. Lo que ya existe no se toca ni se duplica. Todo lo que trae el .zip se valida. */
export async function importFrom(m: Memory, source: string, progress: Progress = () => {}): Promise<Imported> {
  progress('Leyendo el respaldo…');
  const zip = await openPromise(source, { autoClose: false }).catch(() => { throw new UserError(NOT_OURS); });
  const written: string[] = [];
  try {
    const entries = new Map<string, Entry>();
    try {
      for await (const e of zip.eachEntry()) if (!entries.has(e.fileName)) entries.set(e.fileName, e);
    } catch { throw new UserError('El respaldo está dañado. No se importó nada.'); }
    const main = entries.get(DATA);
    if (!main || main.uncompressedSize > JSON_MAX) throw new UserError(NOT_OURS);
    const data = await zip.openReadStreamPromise(main).then(buffer).then((b) => JSON.parse(b.toString('utf8')) as Row, () => { throw new UserError('El respaldo está dañado. No se importó nada.'); });
    if (data?.app !== 'Franx' || typeof data.version !== 'number') throw new UserError(NOT_OURS);
    if (data.version > VERSION) throw new UserError('Ese respaldo es de una versión más nueva de Franx. Instala la última versión para importarlo.');
    const rows = (key: string) => (Array.isArray(data[key]) ? data[key] as unknown[] : []).filter((r): r is Row => !!r && typeof r === 'object');
    const has = (table: string, id: unknown) => !!m.db.prepare(`select 1 from ${table} where id = ?`).get(id as string);

    const result: Imported = { added: 0, known: 0, failed: 0 };
    const seen = new Set<string>();
    const items: (NewRow & { entry?: Entry })[] = [];
    for (const r of rows('items')) {
      const id = String(r.id).toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      if (UUID.test(id) && has('items', id)) { result.known++; continue; }
      const it = readItem(r, id);
      const entry = typeof r.archivo === 'string' ? entries.get(r.archivo) : undefined;
      const usable = it?.file && entry && entry.uncompressedSize <= FILE_MAX;
      if (!it || (it.type !== 'note' && it.type !== 'url' && !usable && !it.content)) { result.failed++; continue; }
      items.push(usable ? { ...it, entry } : { ...it, file: null });
    }

    const need = items.reduce((n, it) => n + (it.entry?.uncompressedSize ?? 0), 0);
    const disk = statfsSync(m.files);
    if (need + 100e6 > disk.bavail * disk.bsize) throw new UserError('No hay espacio en el disco para importar este respaldo');
    const withFile = items.filter((it) => it.entry);
    for (const [i, it] of withFile.entries()) {
      progress(`Copiando archivos… ${i + 1} de ${withFile.length}`);
      const path = join(m.files, it.file!); // el nombre lo pone Franx: el del .zip nunca decide dónde se escribe
      written.push(path);
      await pipeline(await zip.openReadStreamPromise(it.entry!), createWriteStream(path));
    }

    progress('Guardando…');
    tx(m.db, () => {
      const local = m.notebooks();
      const byName = new Map(local.map((n) => [n.name.toLowerCase(), n.id]));
      const books = new Map<string, string>();
      for (const r of rows('notebooks')) {
        const id = String(r.id).toLowerCase();
        const name = text(r.name, 60).replace(/\s+/g, ' ').trim();
        if (!UUID.test(id) || !name) continue;
        // El mismo cuaderno, o uno con el mismo nombre ("General" existe en todas partes), se junta.
        const same = local.some((n) => n.id === id) ? id : byName.get(name.toLowerCase());
        if (!same) {
          m.db.prepare('insert into notebooks (id, name, created_at) values (?, ?, ?)').run(id, name, time(r.created_at));
          byName.set(name.toLowerCase(), id);
        }
        books.set(id, same ?? id);
      }
      const fallback = local[0]?.id ?? [...books.values()][0] ?? m.createNotebook('General').id;
      const book = (r: unknown) => books.get(String(r).toLowerCase()) ?? fallback;

      const addItem = m.db.prepare(`insert into items (id, notebook_id, type, title, content, url, file_path, file_name, status, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`);
      for (const it of items) {
        addItem.run(it.id, book(it.notebook), it.type, it.title, it.content, it.url, it.file, it.name, it.createdAt);
        result.added++;
      }

      const addTalk = m.db.prepare('insert into conversations (id, notebook_id, title, created_at, updated_at) values (?, ?, ?, ?, ?)');
      for (const r of rows('conversations')) {
        const id = String(r.id).toLowerCase();
        if (UUID.test(id) && !has('conversations', id)) addTalk.run(id, book(r.notebook_id), text(r.title, 80) || 'Conversación', time(r.created_at), time(r.updated_at));
      }
      const addMessage = m.db.prepare('insert into messages (id, conversation_id, role, content, latency_ms, created_at) values (?, ?, ?, ?, ?, ?)');
      const fresh = new Set<string>();
      // La pregunta va antes que su respuesta aunque tengan la misma hora.
      const messages = rows('messages').map((r) => ({ r, at: time(r.created_at) })).sort((a, b) => a.at - b.at || Number(b.r.role === 'user') - Number(a.r.role === 'user'));
      for (const { r, at } of messages) {
        const [id, talk] = [String(r.id).toLowerCase(), String(r.conversation_id).toLowerCase()];
        if (!UUID.test(id) || (r.role !== 'user' && r.role !== 'assistant') || has('messages', id) || !has('conversations', talk)) continue;
        addMessage.run(id, talk, r.role, text(r.content, 50_000), typeof r.latency_ms === 'number' ? Math.round(r.latency_ms) : null, at);
        fresh.add(id);
      }
      const addSource = m.db.prepare('insert or ignore into message_sources (message_id, n, item_id, quote, score_bm25, score_vec, score_rrf) values (?, ?, (select id from items where id = ?), ?, ?, ?, ?)');
      const score = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      for (const r of rows('message_sources')) {
        const id = String(r.message_id).toLowerCase();
        if (fresh.has(id) && Number.isInteger(r.n)) addSource.run(id, r.n as number, String(r.item_id).toLowerCase(), text(r.quote, 20_000), score(r.score_bm25), score(r.score_vec), score(r.score_rrf));
      }
    });
    return result;
  } catch (e) {
    for (const path of written) rmSync(path, { force: true });
    if (e instanceof UserError) throw e;
    throw new UserError(noSpace(e) ? 'No hay espacio en el disco para importar este respaldo' : 'El respaldo está dañado. No se importó nada.');
  } finally {
    zip.close();
  }
}

interface NewRow { id: string; notebook: unknown; type: string; title: string; content: string; url: string | null; file: string | null; name: string | null; createdAt: number }

/** Un recuerdo del respaldo ya validado, o null si no sirve. */
function readItem(r: Row, id: string): NewRow | null {
  const type = String(r.type);
  if (!UUID.test(id) || !['img', 'url', 'note', 'doc'].includes(type)) return null;
  let content = typeof r.content === 'string' ? clip(r.content) : '';
  if (type === 'img' && content.trim() === '(sin texto)') content = ''; // así marca la web las capturas sin texto: aquí se leen de nuevo
  if (type === 'note' && !content.trim()) return null;
  const link = type === 'url' ? URL.parse(String(r.url)) : null;
  if (type === 'url' && !/^https?:$/.test(link?.protocol ?? '')) return null;
  const ext = extname(String(r.image_path || r.archivo || '')).slice(1).toLowerCase();
  const allowed: readonly string[] = type === 'img' ? IMG_EXTS : type === 'doc' ? DOC_EXTS : [];
  return {
    id, type, content, notebook: r.notebook_id, title: text(r.title, 300).trim() || 'Sin título', url: link?.href ?? null,
    file: allowed.includes(ext) ? `${id}.${ext}` : null, name: text(r.file_name, 255) || null, createdAt: time(r.created_at),
  };
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
function time(v: unknown): number {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return t > 0 && t < Date.now() + 86_400_000 ? t : Date.now();
}
