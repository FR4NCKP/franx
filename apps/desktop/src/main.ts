import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, copyFile, readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { BrowserWindow, Menu, type IpcMainInvokeEvent, app, dialog, ipcMain, nativeImage, nativeTheme, net, protocol, safeStorage, session, shell } from 'electron';
import { AiSettings } from './ai-settings.ts';
import { answerer, createApi } from './api.ts';
import { NewerDatabaseError, openDb } from './db.ts';
import { embedClient } from './embed-client.ts';
import { UserError } from './errors.ts';
import { createExtract, safeName } from './extract.ts';
import { Memory } from './memory.ts';
import { ocr } from './ocr.ts';
import { type Image, PROVIDERS, type ProviderId, Providers } from './providers.ts';
import { createUpdates } from './updates.ts';
import { readPage } from './web.ts';

const ORIGIN = 'franx://app';
const root = join(import.meta.dirname, '..');
const UI = app.isPackaged ? join(process.resourcesPath, 'ui') : join(root, '../web/dist/desktop/browser');
const MODEL = app.isPackaged ? join(process.resourcesPath, 'models/minilm') : join(root, 'models/minilm');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

// Otra carpeta de datos, para las pruebas. Sin empaquetar, además no se abren ventanas ni programas de Windows.
const otherData = process.env.FRANX_DATA;
const testing = !app.isPackaged && !!otherData;
app.setPath('userData', otherData || join(app.getPath('appData'), app.getName()));
protocol.registerSchemesAsPrivileged([{ scheme: 'franx', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/** Copias de los documentos que se abren con otros programas. */
const OPENED = join(app.getPath('temp'), otherData ? 'Franx-prueba' : 'Franx');

let win: BrowserWindow | null = null;
let memory: Memory | null = null;
const search = embedClient(MODEL);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  void app.whenReady().then(start);
}

function start(): void {
  Menu.setApplicationMenu(null);
  const data = app.getPath('userData');
  mkdirSync(data, { recursive: true });
  clearOpened();

  // Solo en desarrollo: las pruebas usan una IA y una página simuladas en esta misma computadora.
  const fake = app.isPackaged ? undefined : process.env.FRANX_AI;
  const bases = fake ? Object.fromEntries(Object.keys(PROVIDERS).map((p) => [p, `${fake}/${p}`])) : {};
  const providers = new Providers(((url: string, init?: RequestInit) => net.fetch(url, init)) as typeof fetch, bases);
  const ai = new AiSettings(join(data, 'ia.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (t) => safeStorage.encryptString(t),
    decrypt: (b) => safeStorage.decryptString(b),
  }, providers);
  try {
    const path = join(data, 'franx.db');
    memory = new Memory(openDb(path), path, search.embed, createExtract({
      ocr, ai: () => answerer(ai, providers),
      page: (url, signal) => readPage(fake ? url.replace('https://pagina.prueba', fake) : url, { signal, online: () => net.isOnline(), trusted: fake }),
    }));
  } catch (e) {
    dialog.showErrorBox('Franx no pudo abrir tu memoria', e instanceof NewerDatabaseError
      ? 'Tu memoria se guardó con una versión más nueva de Franx. Instala la última versión para abrirla. No se cambió nada.'
      : `No se cambió nada. Tus recuerdos están en:\n${data}\n\nCierra otros programas que usen esa carpeta y vuelve a abrir Franx.`);
    app.exit(1);
    return;
  }

  const api = createApi({
    memory, ai, providers, updates: createUpdates(fake ? { url: fake + '/actualizacion', dir: data, key: process.env.FRANX_KEY_PUBLICA } : undefined), local: ollama(bases.local ?? PROVIDERS.local.base, !!fake),
    emit: (id, type, value) => win?.webContents.send('franx:event', { id, type, data: value }),
    openPage: (p: ProviderId) => void shell.openExternal(PROVIDERS[p].page),
    openFile, image: forAi,
    pickSave: async (name) => {
      if (testing) return join(data, 'respaldo.zip');
      const r = await dialog.showSaveDialog(win!, { title: 'Exportar mi memoria', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Respaldo de Franx', extensions: ['zip'] }] });
      return r.canceled ? null : r.filePath;
    },
    pickOpen: async () => {
      if (testing) return join(data, 'respaldo.zip');
      const r = await dialog.showOpenDialog(win!, { title: 'Importar una memoria', defaultPath: app.getPath('documents'), properties: ['openFile'], filters: [{ name: 'Respaldo de Franx', extensions: ['zip'] }] });
      return r.filePaths[0] ?? null;
    },
  });
  const fromApp = (e: IpcMainInvokeEvent) => e.senderFrame !== null && e.senderFrame === win?.webContents.mainFrame && e.senderFrame.url.startsWith(ORIGIN + '/');
  ipcMain.handle('franx:api', (e, op, args) => (fromApp(e) ? api(op, args) : { ok: false, error: 'No permitido' }));
  ipcMain.handle('franx:window', (e, action) => {
    if (!fromApp(e) || !win) return;
    if (action === 'minimize') win.minimize();
    else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
    else if (action === 'close') win.close();
    return win?.isFullScreen() ?? false;
  });

  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'clipboard-sanitized-write'));
  protocol.handle('franx', serve);
  openWindow();
  void memory.resume();
}

function clearOpened(): void {
  if (!existsSync(OPENED)) return;
  for (const name of readdirSync(OPENED)) {
    const dir = join(OPENED, name);
    try {
      for (const f of readdirSync(dir)) chmodSync(join(dir, f), 0o666); // Electron no borra archivos de solo lectura
      rmSync(dir, { recursive: true, force: true });
    } catch { /* sigue abierta en otro programa: se borra la próxima vez */ }
  }
}

/** Abre una copia de solo lectura: lo que guarda Franx no se modifica por accidente. Las copias se borran al cerrar. */
async function openFile(file: { path: string; name: string }): Promise<void> {
  mkdirSync(OPENED, { recursive: true });
  const copy = join(mkdtempSync(join(OPENED, 'd')), safeName(file.name, extname(file.path).slice(1)));
  await copyFile(file.path, copy);
  // Marca de "viene de internet": Word y Excel lo abren en vista protegida. Falla si el disco no es NTFS.
  await writeFile(copy + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
  await chmod(copy, 0o444);
  if (testing) return; // las pruebas no abren programas
  if (await shell.openPath(copy)) throw new UserError('Windows no tiene un programa para abrir este documento');
}

/** Reduce la captura antes de enviarla: más rápido, y dentro de los límites de todas las IA. */
function forAi(path: string): Image {
  const img = nativeImage.createFromPath(path);
  const { width, height } = img.getSize();
  // Electron no abre WebP: esas ya vienen reducidas de la versión web.
  if (img.isEmpty()) return { mime: 'image/webp', base64: readFileSync(path).toString('base64') };
  const scale = Math.min(1, 1800 / Math.max(width, height));
  return { mime: 'image/jpeg', base64: (scale < 1 ? img.resize({ width: Math.round(width * scale), quality: 'best' }) : img).toJPEG(88).toString('base64') };
}

/** Ollama corre aparte: aquí solo se mira si está y se abre si hace falta. */
function ollama(base: string, fake: boolean) {
  const exe = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', 'ollama.exe');
  const alive = () => net.fetch(base + '/api/version', { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
  return {
    installed: () => fake || existsSync(exe),
    async start(): Promise<boolean> {
      if (await alive()) return true;
      if (fake || !existsSync(exe)) return false;
      spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 500));
        if (await alive()) return true;
      }
      return false;
    },
  };
}

/** Entrega los archivos de la interfaz, y nada que esté fuera de su carpeta. */
async function serve(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.host !== 'app') return new Response(null, { status: 404 });
  const capture = url.pathname.match(/^\/archivos\/([0-9a-f-]{36})$/i)?.[1];
  if (capture) {
    const f = memory?.file(capture);
    if (f?.type !== 'img') return new Response(null, { status: 404 });
    try {
      return new Response(await readFile(f.path), { headers: { 'content-type': MIME[extname(f.path)], 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
    } catch { return new Response(null, { status: 404 }); }
  }
  let file: string;
  try { file = normalize(join(UI, decodeURIComponent(url.pathname))); } catch { return new Response(null, { status: 400 }); }
  if (file !== UI && !file.startsWith(UI + sep)) return new Response(null, { status: 403 });
  if (!extname(file)) file = join(UI, 'index.html');
  try {
    return new Response(await readFile(file), {
      headers: { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function openWindow(): void {
  const prefs = join(app.getPath('userData'), 'ventana.json');
  let fullscreen = true;
  try { fullscreen = JSON.parse(readFileSync(prefs, 'utf8')).fullscreen !== false; } catch { /* primera vez */ }

  win = new BrowserWindow({
    title: 'Franx', width: 1280, height: 800, minWidth: 420, minHeight: 560, fullscreen, show: false,
    icon: join(UI, 'icons/icon-512.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121811' : '#EBF0E3',
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  const w = win;
  const changed = (on: boolean) => {
    w.webContents.send('franx:fullscreen', on);
    try { writeFileSync(prefs, JSON.stringify({ fullscreen: on })); } catch { /* es solo una preferencia */ }
  };
  w.on('enter-full-screen', () => changed(true));
  w.on('leave-full-screen', () => changed(false));
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => { win = null; });

  w.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      e.preventDefault();
      w.setFullScreen(!w.isFullScreen());
    }
  });
  // La ventana nunca sale de la app ni abre otras: los enlaces guardados van al navegador de la persona.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !testing) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => { if (!e.url.startsWith(ORIGIN + '/')) e.preventDefault(); });
  void w.loadURL(ORIGIN + '/');
}

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  search.stop();
  memory?.close();
  clearOpened();
});
