// Proceso aparte para el modelo de búsqueda: mientras calcula, la ventana de Franx no se traba.
import { type Embed, loadEmbedder } from './embedder.ts';

let ready: Promise<Embed> | undefined;

process.parentPort.on('message', async ({ data }: { data: { id: number; dir: string; texts: Parameters<Embed>[0] } }) => {
  try {
    ready ??= loadEmbedder(data.dir);
    process.parentPort.postMessage({ id: data.id, vectors: await (await ready)(data.texts) });
  } catch (e) {
    process.parentPort.postMessage({ id: data.id, error: e instanceof Error ? e.message : 'error' });
  }
});

// Si Franx se cierra de golpe, este proceso no queda abierto ocupando memoria.
const parent = process.ppid;
setInterval(() => { try { process.kill(parent, 0); } catch { process.kill(process.pid, 'SIGKILL'); } }, 5000).unref();
