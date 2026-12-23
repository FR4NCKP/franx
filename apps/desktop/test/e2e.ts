// Prueba la app real con una carpeta de datos temporal. Uso: npm run build && node test/e2e.ts [carpeta para capturas]
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, PHOTO, WORD, body, card, wait } from './app.ts';
import { GOOD_KEY, fakeAi } from './fake-ai.ts';

const root = join(import.meta.dirname, '..');
const data = mkdtempSync(join(tmpdir(), 'franx-e2e-'));
const shots = process.argv[2];
const fake = await fakeAi();

const start = () => new App(join(root, 'node_modules/electron/dist/electron.exe'), [root], { FRANX_DATA: data, FRANX_AI: fake.url, FRANX_KEY_PUBLICA: fake.publicKey }, shots);
const full = `franx.window('state')`;
let app = start();
try {
  let t = Date.now();
  await app.open();
  console.log('abre en ms:', Date.now() - t);
  assert.equal(await app.js(full), true, 'debe abrir a pantalla completa');
  assert.ok(await app.js('innerWidth >= screen.width && innerHeight >= screen.height'), 'debe ocupar todo el monitor');
  await app.shot('1-bienvenida');
  for (let i = 0; i < 3; i++) { await app.click('Siguiente'); await wait(150); }
  assert.ok(await app.js(`${body('Paso 4 de 4')} && ${body('Elige tu IA')}`));
  await app.shot('1b-bienvenida-ia');
  await app.js(`document.querySelector('fx-welcome .primary').click()`);
  await app.until(`!!document.querySelector('fx-ai-panel .detail') && !document.querySelector('fx-welcome')`);
  await app.shot('1c-tu-ia');
  await app.click('Cerrar Tu IA');
  await app.until(`!document.querySelector('fx-ai-panel')`);

  // Abre en los cuadernos: nada se carga ni se puede guardar hasta elegir uno.
  assert.ok(await app.js(`${body('Tus cuadernos')} && !document.querySelector('fx-omnibox')`));
  await app.shot('1d-cuadernos');
  const dark = `document.documentElement.classList.contains('th-dark')`;
  const was = await app.js(dark);
  await app.click('Cambiar a modo');
  await app.until(`${dark} !== ${was}`);
  await app.shot('1e-cuadernos-otro-modo');
  await app.click('Cambiar a modo');
  await app.until(`${dark} === ${was}`);
  await app.enter('General');

  await app.type('#fx-draft', 'El casero dijo que el alquiler sube a 950 soles desde marzo');
  await app.type('#fx-draft', 'La reunión con Tomás quedó para el lunes a las 4');
  await app.until(`document.querySelectorAll('fx-memory-panel button').length > 0 && ${body('950 soles')} && ${body('Tomás')}`);
  await app.until(`franx.call('notebooks.list').then((n) => franx.call('items.list', { notebookId: n.value[0].id })).then((r) => r.value.items.length === 2 && r.value.items.every((i) => i.status === 'ready'))`, 30_000);

  // Sin palabras en común con la nota: solo la encuentra por significado.
  const ask = 'fx-chat-panel input, fx-chat-panel textarea';
  await app.type(ask, '¿cuánto voy a pagar por el departamento?');
  await app.until(`document.querySelector('.answer')?.innerText.includes('950 soles')`);
  await wait(900);
  assert.ok(await app.js(`document.querySelector('fx-evidence-panel').innerText.includes('950 soles')`), 'Evidencia muestra la fuente');
  await app.shot('2-respuesta');
  assert.equal(fake.state.chats.length, 0, 'sin IA elegida no se envía nada');

  // Tu IA: una clave mala no se guarda, la buena sí, y la respuesta llega citada.
  await app.click('Elegir mi IA');
  await app.until(`!!document.querySelector('#fx-ai-key')`);
  await app.type('#fx-ai-key', 'clave-mala-123');
  await app.until(body('Groq no aceptó la clave'));
  await app.shot('5-clave-mala');
  await app.js(`document.querySelector('#fx-ai-key').select()`);
  await app.type('#fx-ai-key', GOOD_KEY);
  await app.until(body('Listo: Groq responderá'));
  await app.js(`(() => { const s = document.querySelector('#fx-ai-model'); s.value = 'openai/gpt-oss-20b'; s.dispatchEvent(new Event('change')); })()`);
  await app.until(`franx.call('ai.state').then((r) => r.value.providers.find((p) => p.id === 'groq').model === 'openai/gpt-oss-20b')`);
  await app.shot('6-clave-guardada');
  assert.ok(!(await app.js(`document.documentElement.outerHTML.includes(${JSON.stringify(GOOD_KEY)}) || franx.call('ai.state').then((r) => JSON.stringify(r).includes(${JSON.stringify(GOOD_KEY)}))`)), 'la clave no vuelve a la ventana');
  const key64 = Buffer.from(GOOD_KEY).toString('base64').slice(0, 30);
  for (const f of readdirSync(data).filter((f) => /\.(json|db|db-wal)$/.test(f))) {
    const raw = readFileSync(join(data, f), 'latin1');
    assert.ok(!raw.includes(GOOD_KEY) && !raw.includes(key64), 'clave sin cifrar en ' + f);
  }
  await app.click('Local');
  await app.until(body('Falta descargar el modelo'));
  await app.shot('7-local');
  await app.click('Cerrar Tu IA');
  await app.until(`!document.querySelector('fx-ai-panel')`);
  await app.type(ask, '¿cuánto voy a pagar por el departamento desde marzo?');
  await app.until(`[...document.querySelectorAll('.answer')].at(-1)?.innerText.includes('desde marzo.') && !document.querySelector('.fx-caret')`);
  assert.equal(await app.js(`[...document.querySelectorAll('.answer')].at(-1).querySelectorAll('.fx-cite').length`), 1);
  assert.equal(fake.state.chats[0].body.model, 'openai/gpt-oss-20b');
  await app.shot('8-respuesta-ia');
  assert.equal(await app.js(full), true, 'sigue a pantalla completa');
  fake.state.fail = { status: 429, body: { error: { message: 'x' } } };
  await app.type(ask, '¿y el alquiler?');
  await app.until(body('Llegaste al límite de uso de Groq'));

  // Enlace, documento y captura, guardados como lo haría una persona.
  await app.type('#fx-draft', 'https://pagina.prueba/pagina');
  await app.ready('Receta de ceviche');
  assert.equal(fake.state.pages, 1);
  assert.match(fake.state.chats.at(-1)!.body.messages[1].content, /<pagina>[\s\S]*lenguado/, 'la IA elegida resume el enlace');
  const router = '11111111-1111-4111-8111-111111111111';
  await app.js(`franx.call('notebooks.list').then((n) => franx.call('items.add', { id: '${router}', notebookId: n.value[0].id, type: 'url', title: 'router', url: 'http://127.0.0.1:1/' })).then(() => franx.call('items.ingest', { id: '${router}' }))`);
  await app.until(`franx.call('items.get', { ids: ['${router}'] }).then((r) => r.value[0].status === 'error' && r.value[0].error.includes('red local'))`);
  await app.js(`franx.call('items.remove', { id: '${router}' })`);

  await app.drop('Horario_de_clases.docx', '', WORD);
  await app.ready('Horario de clases');
  await app.drop('foto.png', 'image/png', PHOTO);
  await app.ready('Cita con la dentista Rojas');
  await app.shot('9-recuerdos');
  assert.ok(await app.js(`!/captura/i.test(document.body.innerText + document.querySelector('#fx-draft').placeholder)`), 'dice imágenes, no capturas');

  const chats = fake.state.chats.length;
  await app.js(`${card('Cita con la dentista')}.querySelector('.open').click()`);
  await app.until(`document.querySelector('fx-evidence-panel').innerText.includes('10:30')`);
  assert.ok(!(await app.js(`document.querySelector('fx-evidence-panel').innerText.includes('Leer con')`)), 'gpt-oss no lee imágenes');
  await app.shot('10-captura');
  await app.js(`${card('Horario de clases')}.querySelector('.open').click()`);
  await app.until(`document.querySelector('fx-evidence-panel').innerText.includes('B-204')`);
  await app.js(`document.querySelector('.opendoc').click()`);
  await app.shot('11-documento');
  const copies = join(tmpdir(), 'Franx-prueba');
  const opened = () => readdirSync(copies, { recursive: true }).map(String).filter((f) => f.endsWith('.docx'));
  for (let i = 0; i < 30 && !(existsSync(copies) && opened().length); i++) await wait(100);
  await wait(200);
  assert.deepEqual(opened().map((f) => f.split('\\').at(-1)), ['Horario_de_clases.docx']);
  assert.match(readFileSync(join(copies, opened()[0]) + ':Zone.Identifier', 'utf8'), /ZoneId=3/, 'Word lo abre en vista protegida');
  assert.equal(fake.state.chats.length, chats, 'ni la captura ni el documento salen de la computadora');

  await app.type(ask, '¿en qué aula tengo estadística?');
  await app.until(`document.querySelector('fx-evidence-panel').innerText.includes('B-204')`);

  // Con una IA que lee imágenes aparece el botón, y solo envía la captura al pulsarlo.
  await app.click('Cambiar');
  await app.until(`!!document.querySelector('fx-ai-panel .detail')`);
  await app.click('Gemini');
  await app.until(`!!document.querySelector('#fx-ai-key')`);
  await app.type('#fx-ai-key', GOOD_KEY);
  await app.until(body('Listo: Gemini responderá'));
  await app.click('Cerrar Tu IA');
  await app.js(`${card('Cita con la dentista')}.querySelector('.open').click()`);
  await app.until(`document.querySelector('.opendoc')?.innerText.includes('Leer con Gemini')`);
  await app.shot('12-leer-con-ia');
  await app.js(`document.querySelector('.opendoc').click()`);
  await app.until(`document.querySelector('fx-evidence-panel').innerText.includes('El alquiler sube')`);
  assert.match(fake.state.chats.at(-1)!.body.messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,\/9j/);
  await app.js(`franx.call('ai.choose', { provider: 'groq' })`);

  // Vuelve a los cuadernos, crea uno (entra solo), y desde ahí renombra y borra.
  await app.click('Volver a tus cuadernos');
  await app.until(body('5 recuerdos'));
  await app.click('Nuevo cuaderno');
  await app.type('#fx-nb-new', 'Universidad');
  await app.until(`!!document.querySelector('fx-omnibox') && ${body('Tu memoria está vacía')}`);
  await app.click('Volver a tus cuadernos');
  await app.click('Nuevo cuaderno');
  await app.type('#fx-nb-new', 'Trabjo');
  await app.until(`!!document.querySelector('fx-omnibox')`);
  await app.click('Volver a tus cuadernos');
  await app.click('Opciones de Trabjo');
  await app.shot('14-menu-cuaderno');
  await app.click('Cambiar nombre');
  await app.js(`document.querySelector('fx-notebook-home .input').select()`);
  await app.type('fx-notebook-home .input', 'Trabajo');
  await app.until(`${body('Trabajo')} && !${body('Trabjo')}`);
  await app.shot('15-cuadernos');
  await app.js(`window.confirm = (m) => { window.asked = m; return true; }`);
  await app.click('Opciones de Trabajo');
  await app.click('Borrar');
  await app.until(`!${body('Trabajo')} && window.asked.includes('0 recuerdos y 0 conversaciones')`);
  await app.enter('General');
  await app.click('Menú de la cuenta');
  await app.until(body('libres'));
  assert.ok(!(await app.js(body('Cerrar sesión'))), 'no hay sesión que cerrar');
  await app.shot('3-menu');

  // Exporta, borra un recuerdo y lo recupera importando el mismo respaldo.
  await app.click('Exportar mi memoria');
  await app.until(body('tu respaldo quedó guardado'));
  await app.js(`franx.call('items.remove', { id: ${card('Horario de clases')} && (await franx.call('notebooks.list').then((n) => franx.call('items.list', { notebookId: n.value[0].id }))).value.items.find((i) => i.title === 'Horario de clases').id })`.replace(/^/, '(async () => ') + ')()');
  await app.click('Menú de la cuenta');
  await app.click('Importar una memoria');
  await app.until(body('Importé 1 recuerdo. 4 ya los tenías.'));
  await app.ready('Horario de clases');
  await app.click('Menú de la cuenta');
  await wait(500);
  await app.shot('13-menu-respaldo');
  await app.click('Menú de la cuenta');

  // Hay una versión nueva: si la descarga llega dañada, sin firma o con la firma de otra versión no se instala; con la buena sí.
  assert.ok(await app.js(body('Actualizar Franx')));
  assert.equal(fake.state.update.headers?.['x-user-staging-id'] ?? '', '', 'no identifica la computadora');
  await app.shot('16-hay-version');
  await app.click('Actualizar Franx');
  await app.until(body('No se pudo descargar la actualización'));
  for (const signed of [null, '9.9.8']) {
    fake.state.update.signed = signed;
    await app.js(`franx.call('update.check')`);
    await app.click('Actualizar Franx');
    await app.until(body('no lleva la firma de Franx'));
    assert.equal(await app.js(`franx.call('update.install').then((r) => r.error)`), 'Primero descarga la actualización');
    assert.ok(await app.js(body('Actualizar Franx')), 'se puede volver a intentar');
  }
  await app.shot('21-sin-firma');
  fake.state.update.signed = '9.9.9';
  await app.js(`franx.call('update.check')`);
  await app.click('Actualizar Franx');
  await app.until(body('Instalar y reiniciar'));
  await app.shot('17-lista-para-instalar');
  await app.click('Menú de la cuenta');
  await app.click('Buscar actualizaciones');
  await app.until(body('Hay una versión nueva, la 9.9.9'));

  // La ventana no puede pedir nada fuera de la lista ni leer archivos.
  assert.equal(await app.js(`franx.call('constructor').then((r) => r.ok)`), false);
  assert.equal(await app.js(`franx.call('items.get', { ids: ["' or 1=1"] }).then((r) => r.ok)`), false);
  assert.equal(await app.js(`fetch('/..%5c..%5c..%5cpackage.json').then((r) => r.status)`), 403);
  assert.equal(await app.js(`typeof require + typeof process`), 'undefinedundefined');
  assert.equal(await app.js(`fetch('https://example.com').then(() => 'salió', () => 'bloqueado')`), 'bloqueado');
  app.errors = app.errors.filter((e) => !/example\.com|403/.test(e));

  await app.click('Salir de pantalla completa');
  await app.until(`${full}.then((x) => x === false)`);
  await app.until(`!!document.querySelector('[aria-label="Pantalla completa"]')`);
  await app.shot('4-ventana');
  await app.click('Pantalla completa');
  await app.until(`${full}.then((x) => x === true)`);

  // Elimino una nota y cierro antes de que venza "Deshacer".
  await app.click('Eliminar La reunión con Tomás');
  const gone = new Promise((r) => app.proc.once('exit', r));
  await app.click('Instalar y reiniciar');
  await gone;
  fake.state.update.version = null;
  assert.deepEqual(app.errors, []);
  const outside = app.requests.filter((u) => !/^(franx:|data:|blob:)/.test(u) && !u.startsWith('https://example.com'));
  assert.deepEqual(outside, [], 'no sale nada a internet');

  app = start();
  t = Date.now();
  await app.open();
  console.log('segunda vez abre en ms:', Date.now() - t);
  await app.until(body('Universidad'));
  await app.enter('General');
  await app.until(body('950 soles'));
  assert.ok(!(await app.js(body('Tomás'))), 'la nota eliminada no vuelve');
  await app.until(`[...document.querySelectorAll('.card .thumb')].some((i) => i.naturalWidth === 900)`);
  assert.deepEqual(readdirSync(join(tmpdir(), 'Franx-prueba')), [], 'las copias abiertas se borran al cerrar');
  assert.deepEqual(await app.js(`franx.call('notebooks.list').then((r) => r.value.map((n) => n.name))`), ['General', 'Universidad']);
  assert.equal(await app.js(full), true);
  assert.ok(!(await app.js(body('Actualizar Franx'))), 'sin versión nueva no hay botón');
  await app.click('Menú de la cuenta');
  await app.click('Buscar actualizaciones');
  await app.until(body('Ya tienes la última versión, la '));
  await app.until(body('Responde Groq'));
  await app.type(ask, '¿cuánto sube el alquiler?');
  await app.until(`document.querySelector('.answer')?.innerText.includes('950 soles')`); // la clave se descifra al reabrir
  await app.close();
  console.log('TODO BIEN');
} finally {
  if (app.proc.exitCode === null) app.proc.kill();
  fake.close();
  rmSync(join(process.env.LOCALAPPDATA!, 'franx-prueba-updater'), { recursive: true, force: true });
  await wait(500);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
