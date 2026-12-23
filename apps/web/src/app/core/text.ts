import { ItemType, Segment } from './models';

/** Tipo que detecta la omnibox mientras escribo. */
export function detectType(raw: string, attachment: 'img' | 'doc' | null): ItemType | 'auto' {
  if (attachment) return attachment;
  if (!raw) return 'auto';
  if (!/\s/.test(raw) && /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(raw)) return 'url';
  return 'note';
}

/** Quita tildes y pasa a minúsculas (para buscar sin importar acentos). */
export function norm(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function host(url?: string): string {
  if (!url) return '';
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

export function clock(ts: number): string {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

const DAY = 86_400_000;

/** "ahora", "hace 5 min", "hace 2 h", "ayer · 18:42", "hace 3 d", "hace 2 sem" o "mar 17 nov". */
export function relativeTime(ts: number, now = Date.now()): string {
  const diff = now - ts;
  if (diff < 60_000) return 'ahora';
  if (diff < 3_600_000) return 'hace ' + Math.floor(diff / 60_000) + ' min';
  const startToday = new Date(now).setHours(0, 0, 0, 0);
  if (ts >= startToday) return 'hace ' + Math.floor(diff / 3_600_000) + ' h';
  if (ts >= startToday - DAY) return 'ayer · ' + clock(ts);
  const days = Math.ceil((startToday - ts) / DAY);
  if (days < 7) return 'hace ' + days + ' d';
  if (days < 28) return 'hace ' + Math.floor(days / 7) + ' sem';
  return new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short' })
    .format(ts).replace(/[.,]/g, '');
}

const STOP = new Set(
  ('que cual los las del con como donde una uno por para era fue esto eso esa ese este esta hay cuando quien tus mis sus ' +
   'muy mas pero sin sobre entre desde hasta tambien solo ser son esta estan tiene tienen puede debes debe todo toda').split(' '));

function words(s: string): string[] {
  return norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
}

/**
 * La frase del fragmento que respalda la cita [n] de una respuesta.
 * Compara las palabras de la oración que lleva la cita con cada frase o línea del fragmento
 * y devuelve la más parecida, tal cual aparece en el texto (para poder subrayarla).
 * Si nada coincide, devuelve el fragmento entero.
 */
export function citedSpan(chunk: string, answer: string, n: number): string {
  const at = answer.indexOf(`[${n}]`);
  if (at < 0 || !chunk) return chunk;
  // Oración de la respuesta que termina en la cita (sin otras citas).
  const before = answer.slice(0, at);
  const start = Math.max(before.lastIndexOf('. '), before.lastIndexOf('? '), before.lastIndexOf('\n')) + 1;
  const claim = new Set(words(before.slice(start).replace(/\[\d{1,2}\]/g, '')));
  if (!claim.size) return chunk;

  // Frases y líneas del fragmento, con su posición exacta.
  const parts = [...chunk.matchAll(/[^\n.!?]+[.!?]?/g)].map((m) => m[0].trim()).filter((p) => p.length > 2);
  let best = '';
  let bestScore = 0;
  for (const p of parts) {
    const ws = words(p);
    if (!ws.length) continue;
    const hits = ws.filter((w) => claim.has(w)).length;
    // Premia coincidencias y castiga un poco las frases larguísimas.
    const score = hits / Math.sqrt(ws.length);
    if (hits && score > bestScore) { best = p; bestScore = score; }
  }
  return best || chunk;
}

/**
 * Divide una respuesta en texto, `código` y citas [n].
 * Solo convierte en cita los números que existen entre las fuentes.
 */
export function parseAnswer(content: string, validCites: Set<number>): Segment[] {
  const out: Segment[] = [];
  const re = /`([^`\n]+)`|\[(\d{1,2})\]/g;
  let last = 0;
  for (let m = re.exec(content); m; m = re.exec(content)) {
    if (m[2] && !validCites.has(+m[2])) continue;
    if (m.index > last) out.push({ kind: 'text', text: content.slice(last, m.index) });
    out.push(m[1] != null ? { kind: 'code', text: m[1] } : { kind: 'cite', n: +m[2] });
    last = re.lastIndex;
  }
  if (last < content.length) out.push({ kind: 'text', text: content.slice(last) });
  return out;
}
