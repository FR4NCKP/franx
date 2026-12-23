import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { extractText } from './docs.ts';
import { UserError } from './errors.ts';

const { path, ext } = workerData as { path: string; ext: string };
try {
  parentPort!.postMessage({ text: await extractText(new Uint8Array(readFileSync(path)), ext) });
} catch (e) {
  parentPort!.postMessage({ error: e instanceof UserError ? e.message : 'No pude leer el documento' });
}
