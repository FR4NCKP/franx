import { join } from 'node:path';
import { type UtilityProcess, utilityProcess } from 'electron';
import type { Embed } from './embedder.ts';

/** Pide los vectores al proceso del modelo. Si ese proceso se cae, la próxima petición lo abre de nuevo. */
export function embedClient(modelDir: string): { embed: Embed; stop(): void } {
  let child: UtilityProcess | undefined;
  let seq = 0;
  const waiting = new Map<number, { resolve: (v: Float32Array[][]) => void; reject: (e: Error) => void }>();

  const start = () => {
    const c = utilityProcess.fork(join(import.meta.dirname, 'embed-worker.js'), [], { serviceName: 'Franx búsqueda' });
    c.on('message', (m: { id: number; vectors?: Float32Array[][]; error?: string }) => {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.vectors) w?.resolve(m.vectors);
      else w?.reject(new Error(m.error));
    });
    c.on('exit', () => {
      child = undefined;
      for (const w of waiting.values()) w.reject(new Error('El modelo de búsqueda se cerró'));
      waiting.clear();
    });
    return c;
  };

  return {
    embed: (texts) => new Promise((resolve, reject) => {
      child ??= start();
      waiting.set(++seq, { resolve, reject });
      child.postMessage({ id: seq, dir: modelDir, texts });
    }),
    // De golpe y antes de cerrar Franx: si onnxruntime se cierra por su cuenta, a veces se traba y Windows
    // no libera sus 440 MB hasta reiniciar. Aquí no se guarda nada, así que no se pierde nada.
    stop: () => { child?.kill(); },
  };
}
