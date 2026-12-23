import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { NewerDatabaseError, openDb } from '../src/db.ts';
import { ask as answer } from '../src/ask.ts';
import type { Embed } from '../src/embedder.ts';
import { Memory, type Source, UserError } from '../src/memory.ts';
import { ftsQuery } from '../src/search.ts';

const dir = mkdtempSync(join(tmpdir(), 'franx-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const noModel: Embed = async () => { throw new Error('sin modelo'); };
/** Vector fijo: todo se parece a todo, lo peor que le puede pasar a la separación entre cuadernos. */
const same: Embed = async (t) => t.map(() => [new Float32Array(384).fill(1 / Math.sqrt(384))]);

function open(embed: Embed = noModel, path = join(dir, randomUUID() + '.db')) {
  const db = openDb(path);
  return { db, path, m: new Memory(db, path, embed) };
}
async function note(m: Memory, notebookId: string, content: string, title = content.slice(0, 40)) {
  const id = randomUUID();
  m.add({ id, notebookId, type: 'note', title, content });
  await m.ingest(id);
  return id;
}
/** Pregunta sin IA. */
async function ask(m: Memory, input: { question: string; conversationId: string | null; notebookId: string }) {
  let sources: Source[] = [];
  const r = await answer(m, input, null, { meta: (e) => { sources = e.sources; }, delta: () => {} }, new AbortController().signal);
  return { ...r, sources };
}
const count = (db: DatabaseSync, t: string) => (db.prepare(`select count(*) n from ${t}`).get() as { n: number }).n;

test('los datos siguen ahí al cerrar y abrir', async () => {
  const a = open();
  const nb = a.m.createNotebook('  Mi   universidad ');
  assert.equal(nb.name, 'Mi universidad');
  await note(a.m, nb.id, 'El examen de redes es el viernes');
  a.m.close();
  const b = open(noModel, a.path);
  assert.deepEqual(b.m.notebooks().map((n) => n.name), ['Mi universidad']);
  assert.equal(b.m.items(nb.id).items[0].status, 'ready');
  b.m.close();
});

test('busca sin tildes, en plural y sin que los símbolos rompan la búsqueda', async () => {
  const { m } = open();
  const nb = m.createNotebook('General');
  const id = await note(m, nb.id, 'La reunión con Tomás quedó para el lunes');
  for (const question of ['¿cuándo es la reunion?', 'REUNIONES', '"tomás" AND (reunión) OR * ^ : -', "reunión'; drop table items;--"]) {
    const r = await ask(m, { question, conversationId: null, notebookId: nb.id });
    assert.equal(r.sources[0]?.itemId, id, question);
    assert.match(r.content, /\[1\]/);
  }
  for (const question of ['¿qué es lo que hay?', '***', '¿Dónde guardé el pasaporte?']) {
    const r = await ask(m, { question, conversationId: null, notebookId: nb.id });
    assert.equal(r.sources.length, 0, question);
  }
  assert.equal(ftsQuery('?! "" *'), '');
  m.close();
});

test('nunca mezcla cuadernos', async () => {
  const { m } = open(same);
  const [a, b] = [m.createNotebook('A'), m.createNotebook('B')];
  const id = await note(m, a.id, 'La clave del casillero es azul');
  const inBook = (notebookId: string) => ask(m, { question: 'casillero', conversationId: null, notebookId });
  assert.equal((await inBook(b.id)).sources.length, 0);
  assert.equal((await inBook(a.id)).sources.length, 1);
  m.moveItem(id, b.id);
  assert.equal((await inBook(a.id)).sources.length, 0);
  assert.equal((await inBook(b.id)).sources.length, 1);
  // Una conversación de A no recibe mensajes preguntados desde B.
  const first = await inBook(a.id);
  const other = await ask(m, { question: 'casillero', conversationId: first.conversationId, notebookId: b.id });
  assert.notEqual(other.conversationId, first.conversationId);
  m.close();
});

test('borrar un cuaderno se lleva todo lo suyo, y el último no se puede borrar', async () => {
  const { db, m } = open(same);
  const [a, b] = [m.createNotebook('A'), m.createNotebook('B')];
  await note(m, a.id, 'Nota de A');
  await note(m, b.id, 'Nota de B');
  await ask(m, { question: 'nota', conversationId: null, notebookId: a.id });
  assert.deepEqual(m.notebookStats(a.id), { items: 1, conversations: 1 });
  m.removeNotebook(a.id);
  for (const t of ['items', 'chunks', 'chunks_fts', 'vectors']) assert.equal(count(db, t), 1, t);
  for (const t of ['conversations', 'messages', 'message_sources']) assert.equal(count(db, t), 0, t);
  assert.throws(() => m.removeNotebook(b.id), UserError);
  m.close();
});

test('borrar un recuerdo deja la conversación con "fuente eliminada"', async () => {
  const { m } = open();
  const nb = m.createNotebook('General');
  const id = await note(m, nb.id, 'El wifi es Colibrí, ver [7] y `código`');
  const r = await ask(m, { question: 'wifi colibri', conversationId: null, notebookId: nb.id });
  assert.match(r.content, /ver \(7\) y código/);
  await ask(m, { question: 'wifi otra vez', conversationId: r.conversationId, notebookId: nb.id });
  m.removeItem(id);
  const msgs = m.messages(r.conversationId);
  assert.deepEqual(msgs.map((x) => x.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(msgs[1].sources[0].itemId, null);
  assert.match(msgs[1].sources[0].quote, /Colibrí/);
  m.close();
});

test('termina al abrir lo que quedó a medias o sin vectores', async () => {
  const a = open();
  const nb = a.m.createNotebook('General');
  await note(a.m, nb.id, 'Guardada sin modelo');
  const half = randomUUID();
  a.m.add({ type: 'note', id: half, notebookId: nb.id, title: 'A medias', content: 'Se cerró la app' });
  a.db.prepare(`update items set status = 'indexing' where id = ?`).run(half);
  assert.equal(count(a.db, 'vectors'), 0);
  a.m.close();
  const b = open(same, a.path);
  await b.m.resume();
  assert.equal(count(b.db, 'vectors'), 2);
  assert.ok(b.m.items(nb.id).items.every((i) => i.status === 'ready'));
  b.m.close();
});

test('borrar o cerrar mientras se procesa no rompe nada', async () => {
  let go = () => {};
  const slow: Embed = async (t) => { await new Promise<void>((r) => { go = r; }); return same(t); };
  const { db, m } = open(slow);
  const nb = m.createNotebook('General');
  const id = randomUUID();
  m.add({ type: 'note', id, notebookId: nb.id, title: 'x', content: 'x' });
  const done = m.ingest(id);
  await new Promise((r) => setTimeout(r, 5));
  m.removeItem(id);
  go();
  await done;
  assert.equal(count(db, 'chunks'), 0);
  const id2 = randomUUID();
  m.add({ type: 'note', id: id2, notebookId: nb.id, title: 'y', content: 'y' });
  const done2 = m.ingest(id2);
  await new Promise((r) => setTimeout(r, 5));
  m.close();
  go();
  await done2;
});

test('rechaza notas vacías, muy largas o de un cuaderno que no existe', () => {
  const { m } = open();
  const nb = m.createNotebook('General');
  const add = (notebookId: string, content: string) => () => m.add({ type: 'note', id: randomUUID(), notebookId, title: 't', content });
  assert.throws(add(nb.id, '  '), UserError);
  assert.throws(add(nb.id, 'a'.repeat(10_001)), UserError);
  assert.throws(add(randomUUID(), 'hola'), UserError);
  m.close();
});

test('no toca una base creada por una versión más nueva', () => {
  const { db, m, path } = open();
  db.exec('pragma user_version = 99');
  m.close();
  assert.throws(() => openDb(path), NewerDatabaseError);
  const raw = new DatabaseSync(path);
  assert.equal((raw.prepare('pragma user_version').get() as { user_version: number }).user_version, 99);
  raw.close();
  assert.ok(!readdirSync(dir).some((f) => f.endsWith('.bak')));
});
