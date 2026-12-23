// Copia de apps/api/src/lib/chunk.ts: la app y la web dividen igual el texto.
// Fragmentos de unos 400 tokens (~1600 caracteres en español) con algo de solapamiento.
const TARGET = 1600;
const OVERLAP = 200;

/**
 * Divide el texto respetando párrafos y frases. Cada fragmento es una porción
 * literal del texto original, para que Evidencia pueda subrayarlo tal cual.
 */
export function chunkText(text: string): string[] {
  const t = text.trim();
  if (!t) return [];
  if (t.length <= TARGET) return [t];

  const out: string[] = [];
  let start = 0;
  while (start < t.length) {
    let end = Math.min(start + TARGET, t.length);
    if (end < t.length) {
      // Corta en el mejor límite cercano: párrafo, línea, frase o espacio.
      const window = t.slice(start + TARGET / 2, end);
      const cut = lastIndex(window, ['\n\n', '\n', '. ', '? ', '! ', '; ', ' ']);
      if (cut >= 0) end = start + TARGET / 2 + cut;
    }
    out.push(t.slice(start, end).trim());
    if (end >= t.length) break;
    // Retrocede un poco para solapar, empezando en un espacio.
    let next = Math.max(end - OVERLAP, start + 1);
    const sp = t.indexOf(' ', next);
    if (sp > 0 && sp < end) next = sp + 1;
    start = next;
  }
  return out.filter(Boolean);
}

function lastIndex(s: string, seps: string[]): number {
  for (const sep of seps) {
    const i = s.lastIndexOf(sep);
    if (i >= 0) return i + sep.length;
  }
  return -1;
}
