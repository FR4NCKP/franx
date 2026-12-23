import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';

const PORT = 9377;
export const card = (t: string) => `[...document.querySelectorAll('fx-memory-panel .card')].find((c) => c.innerText.includes(${JSON.stringify(t)}))`;
/** Un Word y una captura de prueba, como código para `drop`. */
export const WORD = `Uint8Array.fromBase64(${JSON.stringify(Buffer.from(zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>Estadística: miércoles a las 7 en el aula B-204</w:t></w:r></w:p></w:body></w:document>') })).toString('base64'))})`;
export const PHOTO = `await new Promise((r) => { const c = document.createElement('canvas'); c.width = 900; c.height = 300; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 300); x.fillStyle = '#111'; x.font = '28px Segoe UI'; x.fillText('Cita con la dentista Rojas', 40, 90); x.fillText('Viernes 15 de enero a las 10:30', 40, 160); c.toBlob(r); })`;
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const body = (s: string) => `document.body.innerText.includes(${JSON.stringify(s)})`;

/** Abre Franx y lo maneja como lo haría una persona. */
export class App {
  private readonly exe: string;
  private readonly args: string[];
  private readonly env: Record<string, string>;
  private readonly shots: string | undefined;
  constructor(exe: string, args: string[], env: Record<string, string>, shots?: string) {
    this.exe = exe;
    this.args = args;
    this.env = env;
    this.shots = shots;
  }

  proc!: ChildProcess;
  ws!: WebSocket;
  errors: string[] = [];
  requests: string[] = [];
  private seq = 0;
  private waiting = new Map<number, (m: any) => void>();

  async open() {
    this.proc = spawn(this.exe, [`--remote-debugging-port=${PORT}`, ...this.args], { env: { ...process.env, ...this.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc.stderr!.on('data', (d) => { const s = String(d); if (/falló|Error/.test(s)) this.errors.push(s.trim()); });
    let url = '';
    for (let i = 0; i < 80 && !url; i++) {
      await wait(250);
      url = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l: any) => l.find((t: any) => t.type === 'page' && t.url.startsWith('franx:'))?.webSocketDebuggerUrl ?? '').catch(() => '');
    }
    assert.ok(url, 'la ventana no abrió: ' + this.errors.join('\n'));
    this.ws = new WebSocket(url);
    await new Promise((r) => { this.ws.onopen = r; });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id) { this.waiting.get(m.id)?.(m); this.waiting.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') this.errors.push(JSON.stringify(m.params.exceptionDetails.exception?.description));
      else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') this.errors.push(m.params.entry.text);
      else if (m.method === 'Network.requestWillBeSent') this.requests.push(m.params.request.url);
    };
    for (const d of ['Runtime', 'Log', 'Network', 'Page']) await this.send(d + '.enable');
    await this.until(`!!document.querySelector('fx-workspace')`);
  }
  send(method: string, params: object = {}): Promise<any> {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r) => this.waiting.set(id, r));
  }
  async js(expression: string): Promise<any> {
    const m = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description + '\n' + expression);
    return m.result?.result?.value;
  }
  async until(expr: string, ms = 15_000) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await this.js(expr).catch(() => false)) return;
    if (this.shots) await this.shot('fallo');
    throw new Error('no se cumplió: ' + expr);
  }
  async type(selector: string, text: string, enter = true) {
    await this.js(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.send('Input.insertText', { text });
    if (enter) for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
  }
  click(label: string) {
    return this.js(`(() => { const all = [...document.querySelectorAll('button')].filter((x) => x.offsetParent); const name = (x) => (x.getAttribute('aria-label') ?? x.textContent).trim(); const b = all.find((x) => name(x) === ${JSON.stringify(label)}) ?? all.find((x) => name(x).startsWith(${JSON.stringify(label)})); if (!b) throw new Error('sin botón: ' + ${JSON.stringify(label)}); b.click(); })()`);
  }
  /** Franx abre en la pantalla de cuadernos: entra a uno. */
  async enter(notebook: string) {
    await this.until(`!!document.querySelector('fx-notebook-home .open')`);
    await this.click('Abrir ' + notebook);
    await this.until(`!!document.querySelector('fx-omnibox') && !document.querySelector('fx-notebook-home')`);
  }
  /** Suelta un archivo en la barra de arriba. `source` es código que devuelve sus bytes. */
  async drop(name: string, type: string, source: string) {
    await this.js(`(async () => { const bytes = ${source}; const d = new DataTransfer(); d.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })); document.querySelector('fx-omnibox').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
    await this.until(`!!document.querySelector('.doc-chip, .preview img')`);
    await this.js(`document.querySelector('fx-omnibox .save').click()`);
  }
  /** Espera a que un recuerdo termine de prepararse. */
  ready(title: string) { return this.until(`(() => { const c = ${card(title)}; return !!c && !c.querySelector('.state, .retry'); })()`, 40_000); }
  async shot(name: string) {
    if (!this.shots) return;
    const m = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(this.shots, name + '.png'), Buffer.from(m.result.data, 'base64'));
  }
  async close() {
    const gone = new Promise((r) => this.proc.once('exit', r));
    void this.click('Cerrar Franx').catch(() => {}); // la ventana puede cerrarse antes de contestar
    await Promise.race([gone, wait(8000).then(() => { throw new Error('no se cerró'); })]);
  }
}
