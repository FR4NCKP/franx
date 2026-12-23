// Ensaya una actualización completa con dos instaladores de "Franx Prueba" (otro nombre y otra carpeta: no toca el Franx de nadie).
// Uso: node test/update.ts <carpeta con la versión vieja> <carpeta con la nueva> <carpeta donde instalar> [carpeta para capturas]
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { App, body, wait } from './app.ts';

const [old, next, base, shots] = process.argv.slice(2);
const dir = join(base, 'Franx Prueba');
const exe = join(dir, 'Franx Prueba.exe');
const ps = (c: string) => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).trim();
const version = () => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
const running = () => ps(`@(Get-Process 'Franx Prueba' -ErrorAction SilentlyContinue | Where-Object MainWindowTitle).Count`);

/** Foto solo de la ventana del instalador. */
const photo = (out: string) => ps(`Add-Type -AssemblyName System.Drawing; Add-Type 'using System; using System.Runtime.InteropServices; public class W { [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); public struct R { public int L, T, Right, B; } }'; $p = Get-Process 'Franx-Instalador' -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | Select-Object -First 1; if ($p) { $r = New-Object W+R; [void][W]::GetWindowRect($p.MainWindowHandle, [ref]$r); $b = New-Object Drawing.Bitmap ($r.Right - $r.L), ($r.B - $r.T); $g = [Drawing.Graphics]::FromImage($b); $h = $g.GetHdc(); [void][W]::PrintWindow($p.MainWindowHandle, $h, 2); $g.ReleaseHdc($h); $b.Save('${out}'); $p.MainWindowTitle }`);

const asked: string[] = [];
const server = createServer((req, res) => {
  const file = join(next, req.url!.split('?')[0].replace(/^\//, ''));
  asked.push(`${req.url!.split('?')[0]} ${req.headers.range ?? ''}`.slice(0, 80));
  if (!existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-length': statSync(file).size });
  createReadStream(file).pipe(res);
});
await new Promise<void>((r) => { server.listen(18765, '127.0.0.1', r); });

const setup = spawnSync(join(old, 'Franx-Instalador.exe'), ['/S', `/D=${dir}`], { windowsVerbatimArguments: true });
assert.equal(setup.status, 0, 'instala la versión vieja');
const before = version();
let app = new App(exe, [], {}, shots);
try {
  await app.open();
  await app.click('Cerrar bienvenida');
  await app.enter('General');
  await app.type('#fx-draft', 'Esta nota debe seguir después de actualizar');
  await app.ready('Esta nota debe seguir');
  await app.until(body('Actualizar Franx'));
  let t = Date.now();
  await app.click('Actualizar Franx');
  await app.until(body('Descargando')).then(() => app.shot('18-descargando'));
  await app.until(body('Instalar y reiniciar'), 40_000);
  console.log('descarga en ms:', Date.now() - t, asked);
  await app.js(`window.confirm = () => true`);
  const gone = new Promise((r) => app.proc.once('exit', r));
  t = Date.now();
  await app.click('Instalar y reiniciar');
  await gone;
  console.log('cierra en ms:', Date.now() - t);
  await wait(4000);
  const title = photo(join(shots ?? base, '20-instalando.png'));
  console.log('ventana de avance:', title);
  assert.ok(title, 'muestra el avance');
  while (Date.now() - t < 75_000 && running() === '0') await wait(500);
  console.log('vuelve a abrir en ms:', Date.now() - t, `${before} -> ${version()}`);
  assert.notEqual(running(), '0', 'se abre sola');
  assert.notEqual(version(), before);
  await wait(3000);
  ps(`Get-Process 'Franx Prueba' | Where-Object MainWindowTitle | ForEach-Object { [void]$_.CloseMainWindow() }`);
  for (let i = 0; i < 20 && ps(`@(Get-Process 'Franx Prueba' -ErrorAction SilentlyContinue).Count`) !== '0'; i++) await wait(300);
  app = new App(exe, ['--updated'], {}, shots);
  await app.open();
  await app.until(body('Listo: Franx se actualizó a la versión ' + version().replace(/\.0$/, '')));
  await app.shot('19-actualizada');
  await app.enter('General');
  await app.until(body('Esta nota debe seguir'));
  assert.ok(!(await app.js(body('Actualizar Franx'))), 'ya tiene la última');
  await app.close();
  console.log('ACTUALIZADA BIEN');
} finally {
  if (app.proc.exitCode === null) app.proc.kill();
  server.closeAllConnections();
  server.close();
}
