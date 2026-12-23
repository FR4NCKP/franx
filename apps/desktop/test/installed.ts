// Prueba la app ya instalada, con una carpeta de datos temporal. Uso: node test/installed.ts <ruta de Franx.exe> [carpeta para capturas]
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, PHOTO, WORD, body, wait } from './app.ts';

const data = mkdtempSync(join(tmpdir(), 'franx-instalada-'));
const start = () => new App(process.argv[2], [], { FRANX_DATA: data, FRANX_AI: 'http://127.0.0.1:9' }, process.argv[3]);
let app = start();
try {
  let t = Date.now();
  await app.open();
  console.log('abre en ms:', Date.now() - t);
  assert.equal(await app.js(`franx.window('state')`), true, 'a pantalla completa');
  await app.click('Cerrar bienvenida');
  await app.until(`!document.querySelector('fx-welcome')`);
  await app.enter('General');
  await app.type('#fx-draft', 'El casero dijo que el alquiler sube a 950 soles desde marzo');
  await app.drop('Horario_de_clases.docx', '', WORD);
  await app.drop('foto.png', 'image/png', PHOTO);
  await app.ready('El casero');
  await app.ready('Horario de clases');
  await app.ready('Cita con la dentista Rojas');
  // Sin palabras en común: prueba que el modelo de búsqueda va dentro del instalador.
  await app.type('fx-chat-panel input, fx-chat-panel textarea', '¿cuánto voy a pagar por el departamento?');
  await app.until(`document.querySelector('.answer')?.innerText.includes('950 soles')`);
  assert.equal(await app.js(`franx.call('ai.saveKey', { provider: 'groq', key: 'clave-falsa-123456' }).then((r) => r.error)`), 'Groq no aceptó la clave. Revísala en Tu IA.', 'habla con el servicio real, no con FRANX_AI');
  await app.shot('instalada');
  await app.close();
  assert.deepEqual(app.errors, []);
  app = start();
  t = Date.now();
  await app.open();
  console.log('segunda vez abre en ms:', Date.now() - t);
  await app.enter('General');
  await app.until(`${body('950 soles')} && ${body('dentista Rojas')}`);
  await app.close();
  console.log('INSTALADA BIEN', readdirSync(data).filter((f) => /franx|archivos/.test(f)).join(' '));
} finally {
  if (app.proc.exitCode === null) app.proc.kill();
  await wait(500);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
