import type { DatabaseSync } from 'node:sqlite';

export interface Hit { chunkId: number; itemId: string; content: string; bm25: number; vec: number; rrf: number }

/** Sin coincidencia de palabras, un fragmento debe parecerse al menos esto para contar como fuente.
 * Medido con test/calibrate.ts: lo ajeno llega a 0,31 y lo que sí corresponde suele pasar de 0,33. */
export const MIN_VEC = 0.32;
const RRF_K = 60;

// Palabras que aparecen en casi cualquier pregunta: buscarlas traería toda la memoria.
const STOP = new Set((
  'a al algo alguna alguno ante antes aqui asi aun aunque cada como con cosa cosas cual cuales cuando cuanta cuantas cuanto cuantos de decia decir del desde dice dije ' +
  'donde dos e el ella ellos en entre era eran es esa ese eso esos esta estaba estan estar este esto estos fue ha hace hacer hasta hay he la las le les lo los ' +
  'mas me mi mis mucho muy nada ni no nos o otra otro para pero por porque pues que quien quiero recuerda recuerdas saber se sea ser si sin sobre solo son soy su sus ' +
  'tambien te ti tiene tengo tenia todo todos tu tus un una uno unos vez y ya yo ' +
  'anote guarde guardado guardada anotado the of and is are was what where when how in on to for it my i did do'
).split(' '));

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Consulta FTS5 segura: solo letras y números, entre comillas y por prefijo (reunión → reuniones). */
export function ftsQuery(text: string): string {
  const words = new Set((plain(text).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w)));
  return [...words].slice(0, 32).map((w) => {
    const stem = w.length > 5 ? w.replace(/(es|s|as|os|a|o)$/, '') : w;
    return stem.length >= 4 ? `"${stem}"*` : `"${stem}"`;
  }).join(' OR ');
}

/** Búsqueda híbrida dentro de un cuaderno: palabras + significado, combinadas con RRF. */
export function search(db: DatabaseSync, notebookId: string, text: string, query: Float32Array | null, count = 6): Hit[] {
  const pool = count * 3;
  const match = ftsQuery(text);
  const words = match
    ? db.prepare(`
        select f.rowid as id, -bm25(chunks_fts) as score
        from chunks_fts f join chunks c on c.id = f.rowid join items i on i.id = c.item_id
        where chunks_fts match ? and i.notebook_id = ?
        order by score desc limit ?`).all(match, notebookId, pool) as { id: number; score: number }[]
    : [];

  const best = new Map<number, number>();
  if (query) {
    const rows = db.prepare(`
      select v.chunk_id as id, v.vec from vectors v
      join chunks c on c.id = v.chunk_id join items i on i.id = c.item_id
      where i.notebook_id = ?`).iterate(notebookId) as Iterable<{ id: number; vec: Uint8Array }>;
    for (const r of rows) {
      const s = dot(query, fromBlob(r.vec));
      if (s > (best.get(r.id) ?? -Infinity)) best.set(r.id, s);
    }
  }
  const near = [...best].sort((a, b) => b[1] - a[1]).slice(0, pool);

  const hits = new Map<number, { bm25: number; vec: number; rrf: number }>();
  words.forEach((w, i) => hits.set(w.id, { bm25: w.score, vec: Math.max(0, best.get(w.id) ?? 0), rrf: 1 / (RRF_K + i + 1) }));
  near.forEach(([id, s], i) => {
    const h = hits.get(id) ?? { bm25: 0, vec: Math.max(0, s), rrf: 0 };
    h.rrf += 1 / (RRF_K + i + 1);
    hits.set(id, h);
  });

  const read = db.prepare('select item_id, content from chunks where id = ?');
  return [...hits]
    .filter(([, h]) => h.bm25 > 0 || h.vec >= MIN_VEC)
    .sort((a, b) => b[1].rrf - a[1].rrf)
    .slice(0, count)
    .map(([chunkId, h]) => {
      const c = read.get(chunkId) as { item_id: string; content: string };
      return { chunkId, itemId: c.item_id, content: c.content, ...h };
    });
}

export function toBlob(v: Float32Array): Uint8Array {
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
}

function fromBlob(b: Uint8Array): Float32Array {
  // SQLite puede entregar bytes sin alinear a 4: en ese caso se copian.
  return b.byteOffset % 4 === 0 ? new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4) : new Float32Array(b.slice().buffer);
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
