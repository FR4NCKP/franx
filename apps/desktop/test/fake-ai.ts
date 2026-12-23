import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { signedText } from '../src/signature.ts';

export const GOOD_KEY = 'clave-buena-de-prueba-123456';
export const ANSWER = ['El alquiler sube a `950', ' soles` ', '【1】', ' desde marzo [9].'];

export const PAGE = `<html><head><title>Receta de ceviche clásico</title><meta name="description" content="Ceviche peruano para cuatro personas."></head><body><nav>Inicio Contacto</nav><article><h1>Ceviche</h1><p>Corta un kilo de lenguado en cubos y mézclalo con el jugo de quince limones.</p><p>${'Deja reposar el pescado con la cebolla y el ají limo. '.repeat(8)}</p></article><script>alert(1)</script></body></html>`;

/** Las seis IA, simuladas en esta computadora: /groq, /gemini, /openai, /claude, /openrouter y /local. */
export async function fakeAi() {
  const state = {
    /** Peticiones de chat recibidas. */
    chats: [] as { provider: string; body: any }[],
    /** Si se pone, la próxima pregunta responde con este error. */
    fail: null as { status: number; body: unknown } | null,
    /** Corta la conexión a mitad de la respuesta. */
    cut: false,
    /** Deja la respuesta abierta después del primer trozo. */
    hang: false,
    aborted: 0,
    /** Versión publicada (null: ninguna nueva), si el archivo llega dañado, y qué versión dice la firma (null: sin firma). */
    update: { version: '9.9.9' as string | null, broken: true, signed: null as string | null, headers: null as IncomingMessage['headers'] | null },
    /** Veces que se leyó la página de prueba. */
    pages: 0,
    localModels: [] as string[],
  };
  const keys = generateKeyPairSync('ed25519');
  const json = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const read = async (req: IncomingMessage) => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; };

  const server = createServer(async (req, res) => {
    const [, provider, ...rest] = req.url!.split('?')[0].split('/');
    const path = '/' + rest.join('/');
    const body = await read(req);
    if (provider === 'actualizacion') {
      const file = Buffer.alloc(400_000, 'instalador ');
      if (rest[0]?.endsWith('.yml')) {
        state.update.headers = req.headers;
        const hash = createHash('sha512').update(file).digest('base64');
        return res.end(`version: ${state.update.version ?? '0.0.1'}\nfiles:\n  - url: Franx-Instalador.exe\n    sha512: ${hash}\n    size: ${file.length}\npath: Franx-Instalador.exe\nsha512: ${hash}\n${state.update.signed ? `firma: ${sign(null, signedText(state.update.signed, hash), keys.privateKey).toString('base64')}\n` : ''}`);
      }
      if (!rest[0]?.endsWith('.exe')) { res.writeHead(404); return res.end(); }
      if (state.update.broken) { state.update.broken = false; file[9] = 0; }
      res.writeHead(200, { 'content-length': file.length });
      return res.end(file);
    }
    if (provider === 'pagina') {
      state.pages++;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(PAGE);
    }
    if (path === '/api/version') return json(res, 200, { version: '1' });
    if (path === '/api/tags') return json(res, 200, { models: state.localModels.map((name) => ({ name })) });
    if (path === '/api/pull') {
      state.localModels = [body.model];
      return res.end([{ status: 'x', total: 1e9, completed: 5e8 }, { status: 'x', total: 500, completed: 500 }, { status: 'success' }].map((l) => JSON.stringify(l) + '\n').join(''));
    }
    if (provider === 'openrouter' && path === '/models') return json(res, 200, { data: [{ id: 'google/gemini-helium' }] }); // pública
    const key = req.headers.authorization?.replace('Bearer ', '');
    if (provider === 'claude' && !req.headers['anthropic-version']) return json(res, 400, { error: { message: 'falta la versión' } });
    if (provider !== 'local' && key !== GOOD_KEY) return json(res, provider === 'gemini' ? 400 : 401, { error: { message: 'Incorrect API key provided: ' + key } });
    if (path === '/key') return json(res, 200, { data: {} });
    if (path === '/models' || path === '/v1/models') {
      const ids = { groq: ['whisper-large-v3', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'llama-x'], gemini: ['models/gemini-helium', 'models/gemini-embedding-2'], openai: ['gpt-6-luna', 'gpt-6-luna-audio'], claude: ['claude-opus-5-6', 'claude-haiku-5-5'] }[provider] ?? [];
      return json(res, 200, { data: ids.map((id) => ({ id, type: 'model' })), has_more: false });
    }

    state.chats.push({ provider, body });
    if (state.fail) { const f = state.fail; state.fail = null; return json(res, f.status, f.body); }
    res.on('close', () => { if (!res.writableFinished) state.aborted++; });
    const parts = state.cut || state.hang ? ANSWER.slice(0, 1) : ANSWER;
    const say = (o: any) => res.write(provider === 'local' ? JSON.stringify(o) + '\n' : `${o.type ? `event: ${o.type}\n` : ''}data: ${JSON.stringify(o)}\n\n`);
    res.writeHead(200, { 'content-type': provider === 'local' ? 'application/x-ndjson' : 'text/event-stream' });
    if (provider === 'claude') {
      say({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      say({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    }
    for (const t of parts) {
      say(provider === 'claude' ? { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } : provider === 'local' ? { message: { content: t } } : { choices: [{ delta: { content: t } }] });
      await new Promise((r) => setTimeout(r, 20));
    }
    if (state.hang) { state.hang = false; return; }
    if (state.cut) { state.cut = false; res.destroy(); return; }
    if (provider === 'claude') {
      say({ type: 'content_block_stop', index: 0 });
      say({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } });
      say({ type: 'message_stop' });
    } else if (provider === 'local') say({ done: true });
    else res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { state, url, publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), close: () => { server.closeAllConnections(); server.close(); } };
}
