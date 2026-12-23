import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import * as ort from 'onnxruntime-node';

/** Por cada texto, un vector normalizado por ventana. */
export type Embed = (texts: { title: string; body: string }[]) => Promise<Float32Array[][]>;

export const DIMS = 384;
// El modelo se entrenó con 128 tokens: <s> + título + cuerpo + </s>.
const TITLE_TOKENS = 24;
const WINDOW = 126;
const OVERLAP = 20;
const BOS = 0;
const PAD = 1;
const EOS = 2;
const BATCH = 16;

/** Modelo multilingüe de búsqueda (paraphrase-multilingual-MiniLM-L12-v2). Corre siempre en la PC. */
export async function loadEmbedder(dir: string): Promise<Embed> {
  const [tokenizer, config] = await Promise.all(
    ['tokenizer.json', 'tokenizer_config.json'].map(async (f) => JSON.parse(await readFile(join(dir, f), 'utf8'))));
  const tok = new Tokenizer(tokenizer, config);
  const session = await ort.InferenceSession.create(join(dir, 'model_optimized.onnx'), { graphOptimizationLevel: 'all' });
  const ids = (text: string): number[] => (text.trim() ? tok.encode(text, { add_special_tokens: false }).ids : []);

  return async (texts) => {
    const windows: { text: number; ids: number[] }[] = [];
    texts.forEach(({ title, body }, text) => {
      const head = ids(title).slice(0, TITLE_TOKENS);
      const rest = ids(body);
      const size = WINDOW - head.length;
      let from = 0;
      do {
        windows.push({ text, ids: [BOS, ...head, ...rest.slice(from, from + size), EOS] });
        from += size - OVERLAP;
      } while (from + OVERLAP < rest.length);
    });

    const out: Float32Array[][] = texts.map(() => []);
    for (let i = 0; i < windows.length; i += BATCH) {
      const batch = windows.slice(i, i + BATCH);
      const vecs = await run(session, batch.map((w) => w.ids));
      batch.forEach((w, k) => out[w.text].push(vecs[k]));
    }
    return out;
  };
}

async function run(session: ort.InferenceSession, batch: number[][]): Promise<Float32Array[]> {
  const len = Math.max(...batch.map((b) => b.length));
  const input = new BigInt64Array(batch.length * len).fill(BigInt(PAD));
  const mask = new BigInt64Array(batch.length * len);
  batch.forEach((row, r) => row.forEach((id, c) => { input[r * len + c] = BigInt(id); mask[r * len + c] = 1n; }));
  const feeds: Record<string, ort.Tensor> = {};
  for (const name of session.inputNames) {
    const data = name === 'input_ids' ? input : name === 'attention_mask' ? mask : new BigInt64Array(input.length);
    feeds[name] = new ort.Tensor('int64', data, [batch.length, len]);
  }
  const hidden = (await session.run(feeds))[session.outputNames[0]].data as Float32Array;

  // Promedio de los tokens reales y normalización: así el producto punto es el coseno.
  return batch.map((row, r) => {
    const v = new Float32Array(DIMS);
    for (let c = 0; c < row.length; c++) {
      const at = (r * len + c) * DIMS;
      for (let d = 0; d < DIMS; d++) v[d] += hidden[at + d];
    }
    const norm = Math.hypot(...v) || 1;
    return v.map((x) => x / norm);
  });
}
