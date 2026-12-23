// Exportar e importar.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ask } from '../src/ask.ts';
import { exportTo, importFrom } from '../src/backup.ts';
import { openDb } from '../src/db.ts';
import { UserError } from '../src/errors.ts';
import { createExtract } from '../src/extract.ts';
import { Memory, type NewItem } from '../src/memory.ts';

const dir = mkdtempSync(join(tmpdir(), 'franx-backup-'));
after(() => rmSync(dir, { recursive: true, force: true }));
function open(ocr = async () => '') {
  const home = mkdtempSync(join(dir, 'm'));
  const path = join(home, 'franx.db');
  const m = new Memory(openDb(path), path, async (t) => t.map(() => []), createExtract({ ocr, page: async () => ({ title: 'P', description: '', text: 'texto' }), ai: () => null }));
  return { m, home, files: () => readdirSync(m.files).sort() };
}
async function save(m: Memory, notebookId: string, item: Partial<NewItem>) {
  const id = randomUUID();
  m.add({ id, notebookId, type: 'note', title: 't', ...item });
  await m.ingest(id);
  return id;
}
const question = async (m: Memory, notebookId: string, q: string) => {
  let sources: { itemId: string | null }[] = [];
  const r = await ask(m, { question: q, conversationId: null, notebookId }, null, { meta: (e) => { sources = e.sources; }, delta: () => {} }, new AbortController().signal);
  return { ...r, sources };
};
const dump = (m: Memory) => m.notebooks().map((n) => ({
  name: n.name,
  items: m.items(n.id).items.map(({ error: _e, ...i }) => i),
  talks: m.conversations(n.id).map((c) => ({ ...c, messages: m.messages(c.id) })),
}));
const zipOf = (data: object, files: Record<string, Uint8Array> = {}) => {
  const path = join(dir, randomUUID() + '.zip');
  writeFileSync(path, zipSync({ ...files, 'franx-memoria.json': strToU8(JSON.stringify({ app: 'Franx', version: 2, ...data }, null, 2)) }));
  return path;
};

test('exportar e importar en otra computadora deja todo igual', async () => {
  const a = open(async () => 'Turno del dentista');
  const [uni, work] = [a.m.createNotebook('Universidad'), a.m.createNotebook('Trabajo')];
  await save(a.m, uni.id, { content: 'El examen de redes es el viernes 😀', title: 'Examen' });
  await save(a.m, uni.id, { type: 'img', title: 'Captura pegada', file: { bytes: new Uint8Array([1, 2, 3]), ext: 'png' } });
  await save(a.m, work.id, { type: 'doc', title: 'Acta', fileName: 'Acta: marzo/2026.txt', file: { bytes: strToU8('Se aprobó el presupuesto'), ext: 'txt' } });
  await save(a.m, work.id, { type: 'url', title: 'x', url: 'https://example.com' });
  await question(a.m, uni.id, '¿cuándo es el examen de redes?');
  const zip = join(dir, 'ida.zip');
  writeFileSync(join(a.home, 'ia.json'), 'clave cifrada');
  await exportTo(a.m, zip);
  const inside = unzipSync(readFileSync(zip));
  assert.ok(!Object.keys(inside).some((n) => /(^|\/)ia\.json$/.test(n)) && !strFromU8(inside['franx-memoria.json']).includes('clave cifrada'), 'las claves no salen');
  assert.ok(Object.keys(inside).some((n) => /^documentos\/[0-9a-f]{8}-Acta_ marzo_2026\.txt$/.test(n)));

  const b = open();
  b.m.createNotebook('General');
  assert.deepEqual(await importFrom(b.m, zip), { added: 4, known: 0, failed: 0 });
  await b.m.resume();
  assert.deepEqual(dump(b.m).filter((n) => n.name !== 'General'), dump(a.m));
  assert.deepEqual(b.files(), a.files());
  const book = b.m.notebooks().find((n) => n.name === 'Universidad')!.id;
  assert.equal((await question(b.m, book, 'examen de redes')).sources.length, 1, 'se puede buscar');

  // Importar otra vez no duplica ni toca nada.
  const before = dump(b.m);
  assert.deepEqual(await importFrom(b.m, zip), { added: 0, known: 4, failed: 0 });
  assert.deepEqual(dump(b.m), before);
  a.m.close();
  b.m.close();
});

test('importa el respaldo de la versión web', async () => {
  const [nb, img, note, doc, bad, talk, q, r] = Array.from({ length: 8 }, () => randomUUID());
  const at = '2026-11-20T15:04:05.123456+00:00';
  const item = (o: object) => ({ notebook_id: nb, title: 'T', content: '', url: null, image_path: null, file_name: null, status: 'ready', created_at: at, archivo: null, ...o });
  const path = zipOf({
    exportedAt: at,
    notebooks: [{ id: nb, name: 'general', created_at: at }],
    items: [
      item({ id: img, type: 'img', title: 'Captura pegada', content: '(sin texto)', image_path: `u/${img}.webp`, archivo: `capturas/${img}.webp` }),
      item({ id: note, type: 'note', title: 'Wifi', content: 'La clave del wifi es Colibrí' }),
      item({ id: doc, type: 'doc', title: 'Perdido', content: 'texto que sí quedó', image_path: `u/${doc}.pdf`, file_name: 'a.pdf', archivo: 'documentos/no-esta.pdf' }),
      item({ id: bad, type: 'note', content: null }),
    ],
    conversations: [{ id: talk, notebook_id: nb, title: '¿wifi?', created_at: at, updated_at: at }],
    messages: [{ id: r, conversation_id: talk, role: 'assistant', content: 'Es Colibrí [1]', latency_ms: 900, created_at: at }, { id: q, conversation_id: talk, role: 'user', content: '¿wifi?', latency_ms: null, created_at: at }],
    message_sources: [{ id: randomUUID(), message_id: r, n: 1, item_id: note, quote: 'Colibrí', score_bm25: 1, score_vec: 0.5, score_rrf: 0.03 }],
  }, { [`capturas/${img}.webp`]: new Uint8Array([9]) });
  const { m, files } = open(async () => 'Leído por Windows');
  const mine = m.createNotebook('General');
  assert.deepEqual(await importFrom(m, path), { added: 3, known: 0, failed: 1 });
  await m.resume();
  assert.equal(m.notebooks().length, 1, 'los dos "General" se juntan');
  const by = new Map(m.items(mine.id).items.map((i) => [i.id, i]));
  assert.deepEqual([by.get(img)!.title, by.get(img)!.content], ['Leído por Windows', 'Leído por Windows']);
  assert.equal(by.get(note)!.createdAt, Date.parse(at));
  assert.deepEqual([by.get(doc)!.status, by.get(doc)!.imagePath], ['ready', undefined]);
  assert.deepEqual(files(), [`${img}.webp`]);
  assert.deepEqual(m.messages(talk).map((x) => [x.role, x.sources[0]?.itemId]), [['user', undefined], ['assistant', note]]);
  m.close();
});

test('un respaldo malicioso no escribe fuera de su carpeta ni mete programas', async () => {
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const evil = new Uint8Array([1]);
  const path = zipOf({ items: [
    { id: a, type: 'doc', title: 'x', content: 'x', image_path: '../../../fuera.txt', archivo: 'documentos/x.txt' },
    { id: b, type: 'doc', title: 'x', content: 'x', image_path: 'x.exe', archivo: 'documentos/x.exe' },
    { id: '../../x', type: 'note', title: 'x', content: 'x' },
    { id: c, type: 'url', title: 'x', content: 'x', url: 'javascript:alert(1)' },
    null, 7, 'x',
  ], messages: [{ id: 'x' }], notebooks: 'no' }, { 'documentos/x.txt': evil, 'documentos/x.exe': evil });
  const { m, home, files } = open();
  m.createNotebook('General');
  assert.deepEqual(await importFrom(m, path), { added: 2, known: 0, failed: 2 });
  assert.deepEqual(files(), [`${a}.txt`]);
  assert.ok(!existsSync(join(home, '../fuera.txt')) && !existsSync(join(home, '../../fuera.txt')));

  const slip = join(dir, 'slip.zip');
  writeFileSync(slip, zipSync({ '../../fuera.txt': evil, 'franx-memoria.json': strToU8('{"app":"Franx","version":2}') }));
  await assert.rejects(importFrom(m, slip), /dañado/);
  m.close();
});

test('si algo falla no se importa nada a medias', async () => {
  const { m, files } = open();
  const nb = m.createNotebook('General');
  const fails = (path: string, message: RegExp) => assert.rejects(importFrom(m, path), (e) => e instanceof UserError && message.test(e.message));
  const file = (bytes: Uint8Array) => { const p = join(dir, randomUUID() + '.zip'); writeFileSync(p, bytes); return p; };
  await fails(join(dir, 'no-existe.zip'), /no es un respaldo/);
  await fails(file(strToU8('hola')), /no es un respaldo/);
  await fails(file(zipSync({ 'otra.txt': strToU8('x') })), /no es un respaldo/);
  await fails(file(zipSync({ 'franx-memoria.json': strToU8('{"app":"Otra","version":1}') })), /no es un respaldo/);
  await fails(file(zipSync({ 'franx-memoria.json': strToU8('{"app":') })), /dañado/);
  await fails(zipOf({ version: 3 }), /más nueva/);

  // El segundo archivo está dañado: tampoco queda el primero.
  const ids = [randomUUID(), randomUUID()];
  const bytes = zipSync({
    'franx-memoria.json': strToU8(JSON.stringify({ app: 'Franx', version: 2, items: ids.map((id) => ({ id, type: 'doc', title: 'x', content: 'x', image_path: id + '.txt', archivo: `documentos/${id}.txt` })) })),
    [`documentos/${ids[0]}.txt`]: strToU8('bien'), [`documentos/${ids[1]}.txt`]: strToU8('texto que se va a dañar '.repeat(50)),
  });
  const at = Buffer.from(bytes).lastIndexOf(`documentos/${ids[1]}.txt`, bytes.length - 200) + `documentos/${ids[1]}.txt`.length;
  bytes.fill(0xff, at, at + 12);
  await fails(file(bytes), /dañado/);
  assert.deepEqual([files(), m.items(nb.id).items], [[], []]);
  m.close();
});

test('exportar no pisa el respaldo anterior si falla', async () => {
  const { m } = open();
  const nb = m.createNotebook('General');
  await save(m, nb.id, { type: 'img', file: { bytes: new Uint8Array([1]), ext: 'png' } });
  const target = join(dir, 'fijo.zip');
  await exportTo(m, target);
  const good = readFileSync(target);
  await assert.rejects(exportTo(m, join(dir, 'no', 'existe.zip')), /Prueba en otra carpeta/);
  // El archivo desaparece justo cuando se va a copiar.
  await assert.rejects(exportTo(m, target, (t) => { if (t.startsWith('Copiando')) rmSync(m.files, { recursive: true }); }), UserError);
  assert.deepEqual(readFileSync(target), good);
  assert.ok(!readdirSync(dir).some((f) => f.endsWith('.parcial')));
  m.close();
});
