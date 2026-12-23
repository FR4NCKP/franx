import Anthropic from '@anthropic-ai/sdk';

export type ProviderId = 'groq' | 'gemini' | 'openai' | 'claude' | 'openrouter' | 'local';
export interface Image { mime: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string }
export type Msg = { role: 'system' | 'user' | 'assistant'; content: string; image?: Image };
export type ErrorKind = 'key' | 'limit' | 'network' | 'model' | 'other';
type Fetch = typeof fetch;

/** Error de una IA ya redactado para mostrarlo. Nunca incluye la clave. */
export class AiError extends Error {
  readonly kind: ErrorKind;
  constructor(kind: ErrorKind, message: string) { super(message); this.kind = kind; }
}

interface Provider {
  name: string;
  note: string;
  /** Página donde se consigue la clave (o Ollama, en la local). */
  page: string;
  base: string;
  /** El primero que la cuenta tenga disponible es el recomendado. */
  models: string[];
  keyCheck?: string;
}

// Mismos servicios, direcciones y modelos que Meeting Franx.
export const PROVIDERS: Record<ProviderId, Provider> = {
  groq: { name: 'Groq', note: 'Tiene plan gratis', page: 'https://console.groq.com/keys', base: 'https://api.groq.com/openai/v1', models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] },
  gemini: { name: 'Gemini', note: 'De Google', page: 'https://aistudio.google.com/apikey', base: 'https://generativelanguage.googleapis.com/v1beta/openai', models: ['gemini-helium', 'gemini-3.8-flash'] },
  openai: { name: 'OpenAI', note: 'ChatGPT, de pago por uso', page: 'https://platform.openai.com/api-keys', base: 'https://api.openai.com/v1', models: ['gpt-6-luna', 'gpt-6.1-terra'] },
  claude: { name: 'Claude', note: 'Anthropic, de pago por uso', page: 'https://platform.claude.com/settings/keys', base: 'https://api.anthropic.com', models: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'] },
  openrouter: { name: 'OpenRouter', note: 'Muchas IA con una clave', page: 'https://openrouter.ai/settings/keys', base: 'https://openrouter.ai/api/v1', models: ['google/gemini-helium', 'openai/gpt-oss-120b'], keyCheck: '/key' },
  local: { name: 'Local', note: 'Sin internet, más lenta', page: 'https://ollama.com/download', base: 'http://127.0.0.1:11434', models: ['qwen3:4b-instruct'] },
};
export const isProvider = (v: unknown): v is ProviderId => typeof v === 'string' && Object.hasOwn(PROVIDERS, v);

const NOT_CHAT = /whisper|tts|embed|image|audio|transcri|live|realtime|moderation|guard|dall|sora|veo|imagen|omni|banana|speech|orpheus|robotics|computer-use|aqa|codex|:batch|bge-|minilm/i;
// Modelos que aceptan imágenes. Si no se sabe, no se ofrece "Leer con IA".
const SEES = /gemini|claude|gpt-(4o|4\.1|[5-9])|llama-4|muse-spark|gemma-?[34]|qwen-?3\.[5-9]|[-_/\d]vl\b|vision|pixtral|llava/i;
export const seesImages = (model: string): boolean => SEES.test(model);
// Razonar menos = responder antes. Si un modelo no lo admite, se quita y se repite la petición.
const EFFORT: [string, string][] = [['gpt-oss', 'low'], ['gemini-helium', 'minimal'], ['gemini', 'low'], ['gpt-6', 'none']];
const CHECK_MS = 20_000;
const CLOUD_IDLE_MS = 60_000;
const LOCAL_IDLE_MS = 300_000; // sin tarjeta gráfica, leer la pregunta puede tardar minutos
const MAX_TOKENS = 2000; // incluye el razonamiento; el largo de la respuesta lo fija el prompt

/** Habla con las IA. `fetch` se inyecta: en la app es el de Electron, que usa el proxy y los certificados de Windows. */
export class Providers {
  private readonly fetch: Fetch;
  private readonly bases: Partial<Record<ProviderId, string>>;
  private readonly noEffort = new Set<string>();

  constructor(fetchFn: Fetch = fetch, bases: Partial<Record<ProviderId, string>> = {}) {
    this.fetch = fetchFn;
    this.bases = bases;
  }

  private base(p: ProviderId): string { return this.bases[p] ?? PROVIDERS[p].base; }

  /** Comprueba la clave y devuelve los modelos de chat de la cuenta, los recomendados primero. */
  async models(p: ProviderId, key: string): Promise<string[]> {
    const signal = AbortSignal.timeout(CHECK_MS);
    try {
      let ids: string[] = [];
      if (p === 'claude') {
        for await (const m of this.claude(key).models.list({}, { signal })) ids.push(m.id);
      } else if (p === 'local') {
        const r = await this.request(p, '/api/tags', { signal });
        ids = ((await r.json()) as { models?: { name: string }[] }).models?.map((m) => m.name) ?? [];
      } else {
        const headers = { authorization: `Bearer ${key}` };
        // La lista de modelos de OpenRouter es pública: no prueba la clave.
        if (PROVIDERS[p].keyCheck) await this.request(p, PROVIDERS[p].keyCheck, { headers, signal }, true);
        const r = await this.request(p, '/models', { headers, signal }, true);
        ids = ((await r.json()) as { data?: { id: string }[] }).data?.map((m) => m.id.replace(/^models\//, '')) ?? [];
      }
      ids = [...new Set(ids.filter((i) => !NOT_CHAT.test(i)))].sort();
      const first = PROVIDERS[p].models.filter((m) => ids.includes(m));
      return [...first, ...ids.filter((i) => !first.includes(i))];
    } catch (e) {
      throw this.explain(p, e);
    }
  }

  /** La respuesta, en trozos de texto. */
  async *stream(p: ProviderId, key: string, model: string, messages: Msg[], cancel: AbortSignal): AsyncGenerator<string> {
    // Si la IA deja de mandar datos, no se espera para siempre.
    const idle = new AbortController();
    const ms = p === 'local' ? LOCAL_IDLE_MS : CLOUD_IDLE_MS;
    let timer = setTimeout(() => idle.abort(), ms);
    const signal = AbortSignal.any([cancel, idle.signal]);
    const source = p === 'claude' ? this.streamClaude(key, model, messages, signal)
      : p === 'local' ? this.streamOllama(model, messages, signal) : this.streamCompatible(p, key, model, messages, signal);
    let any = false;
    try {
      for await (const t of source) {
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), ms);
        if (t.trim()) any = true;
        yield t;
      }
    } catch (e) {
      if (idle.signal.aborted && !cancel.aborted) throw new AiError('network', `${PROVIDERS[p].name} tardó demasiado en responder. Inténtalo otra vez.`);
      throw this.explain(p, e);
    } finally {
      clearTimeout(timer);
    }
    if (!any && !cancel.aborted) throw new AiError('other', `${PROVIDERS[p].name} devolvió una respuesta vacía. Inténtalo otra vez o elige otro modelo en Tu IA.`);
  }

  private async *streamCompatible(p: ProviderId, key: string, model: string, messages: Msg[], signal: AbortSignal): AsyncGenerator<string> {
    const effort = this.noEffort.has(model) ? undefined : EFFORT.find(([m]) => model.includes(m))?.[1];
    const body = { model, messages: messages.map(compatible), stream: true, max_completion_tokens: MAX_TOKENS, reasoning_effort: effort };
    const send = () => this.request(p, '/chat/completions', {
      method: 'POST', signal, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    let res: Response;
    try {
      res = await send();
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 400 && body.reasoning_effort && /reason/i.test(e.detail))) throw e;
      this.noEffort.add(model);
      body.reasoning_effort = undefined;
      res = await send();
    }
    for await (const line of lines(res)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      const ev = JSON.parse(data) as { error?: { code?: unknown }; choices?: { delta?: { content?: string | null } }[] };
      if (ev.error) throw new HttpError(Number(ev.error.code) || 500, '');
      const text = ev.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  }

  private async *streamClaude(key: string, model: string, messages: Msg[], signal: AbortSignal): AsyncGenerator<string> {
    // Estos modelos piensan antes de responder. Para citar notas basta lo mínimo; donde se puede, se apaga.
    const options: Partial<Anthropic.MessageCreateParamsStreaming> = /^claude-haiku-5/.test(model) ? { thinking: { type: 'disabled' } }
      : /^claude-(opus|sonnet|fable|mythos)-(5|4-[678])/.test(model) ? { output_config: { effort: 'low' } } : {};
    const stream = this.claude(key).messages.stream({
      model, max_tokens: 8000, ...options,
      system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'),
      messages: messages.filter((m) => m.role !== 'system').map(({ role, content, image }) => ({
        role: role as 'user' | 'assistant',
        content: image ? [{ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } }, { type: 'text', text: content }] : content,
      })),
    }, { signal });
    for await (const ev of stream) {
      if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') yield ev.delta.text;
      else if (ev.type === 'message_delta' && ev.delta.stop_reason === 'refusal') throw new AiError('other', 'Claude prefirió no responder esta pregunta.');
    }
  }

  private async *streamOllama(model: string, messages: Msg[], signal: AbortSignal): AsyncGenerator<string> {
    const res = await this.request('local', '/api/chat', {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: messages.map(({ image, ...m }) => (image ? { ...m, images: [image.base64] } : m)), stream: true, think: false, keep_alive: '30m', options: { temperature: 0.3, num_predict: 700, num_ctx: 8192 } }),
    });
    for await (const line of lines(res)) {
      const ev = JSON.parse(line) as { error?: string; message?: { content?: string }; done?: boolean };
      if (ev.error) throw new HttpError(500, '');
      if (ev.message?.content) yield ev.message.content;
      if (ev.done) return;
    }
  }

  /** Descarga el modelo local recomendado. Entrega el avance de 0 a 100 (solo del archivo grande, no de los auxiliares). */
  async *pull(signal: AbortSignal): AsyncGenerator<number> {
    try {
      const res = await this.request('local', '/api/pull', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: PROVIDERS.local.models[0] }) });
      for await (const line of lines(res)) {
        const ev = JSON.parse(line) as { error?: string; status?: string; total?: number; completed?: number };
        if (ev.error) throw new AiError('other', 'No se pudo descargar el modelo. Revisa tu internet y el espacio en disco.');
        if (ev.total && ev.total > 50e6) yield Math.floor(((ev.completed ?? 0) / ev.total) * 100);
        if (ev.status === 'success') return;
      }
      throw new AiError('network', 'La descarga se cortó. Vuelve a intentarlo: sigue desde donde quedó.');
    } catch (e) {
      throw this.explain('local', e);
    }
  }

  private claude(key: string): Anthropic {
    // Dirección y credencial explícitas: no se usan las variables de entorno de la PC.
    return new Anthropic({ apiKey: key, authToken: null, baseURL: this.base('claude'), fetch: this.fetch, maxRetries: 1 });
  }

  private async request(p: ProviderId, path: string, init: RequestInit, checkingKey = false): Promise<Response> {
    const res = await this.fetch(this.base(p) + path, { ...init, redirect: 'error' });
    if (res.ok) return res;
    // Gemini responde 400, no 401, a una clave inválida.
    throw new HttpError(checkingKey && res.status === 400 ? 401 : res.status, (await res.text().catch(() => '')).slice(0, 2000));
  }

  private explain(p: ProviderId, e: unknown): Error {
    if (e instanceof AiError) return e;
    const name = PROVIDERS[p].name;
    if (e instanceof Anthropic.APIConnectionError || e instanceof Anthropic.APIUserAbortError) return offline(p);
    const status = e instanceof HttpError ? e.status : e instanceof Anthropic.APIError ? e.status ?? 500 : 0;
    const detail = e instanceof HttpError ? e.detail : e instanceof Error ? e.message : '';
    if (!status) return e instanceof SyntaxError ? new AiError('other', `${name} respondió algo que Franx no entiende. Inténtalo otra vez.`) : offline(p);
    if (status === 402 || /credit balance|insufficient_quota|billing/i.test(detail)) return new AiError('limit', `Tu cuenta de ${name} no tiene saldo. Recárgala o elige otra IA en Tu IA.`);
    if (status === 401 || status === 403 || /api.?key not valid|valid api key/i.test(detail)) return new AiError('key', `${name} no aceptó la clave. Revísala en Tu IA.`);
    if (status === 404 || /model.{0,40}(not found|does not exist|decommissioned)/i.test(detail)) return new AiError('model', `Ese modelo no está disponible en ${name}. Elige otro en Tu IA.`);
    if (status === 400 && /image|vision|multimodal/i.test(detail)) return new AiError('model', 'El modelo que elegiste no puede leer imágenes. Elige otro en Tu IA.');
    if (status === 429) return new AiError('limit', `Llegaste al límite de uso de ${name}. Espera un momento o elige otra IA en Tu IA.`);
    if (status === 413) return new AiError('limit', `La pregunta es demasiado grande para tu plan de ${name}. Elige otro modelo en Tu IA.`);
    if (status >= 500) return new AiError('other', `${name} tiene problemas ahora mismo. Inténtalo en unos minutos.`);
    return new AiError('other', `${name} no pudo responder (error ${status}). Prueba con otro modelo en Tu IA.`);
  }
}

class HttpError extends Error {
  readonly status: number;
  /** Solo para clasificar el error: puede repetir la clave, así que nunca se muestra ni se registra. */
  readonly detail: string;
  constructor(status: number, detail: string) { super('HTTP ' + status); this.status = status; this.detail = detail; }
}

/** Formato de OpenAI, que también usan Groq, Gemini y OpenRouter. */
function compatible({ image, ...m }: Msg): object {
  return image ? { ...m, content: [{ type: 'text', text: m.content }, { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } }] } : m;
}

function offline(p: ProviderId): AiError {
  return new AiError('network', p === 'local' ? 'Ollama no responde. Ábrelo y vuelve a intentarlo.' : `No hay conexión con ${PROVIDERS[p].name}. Revisa tu internet.`);
}

async function* lines(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  let buf = '';
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield line;
    }
  }
  if (buf.trim()) yield buf.trim();
}
