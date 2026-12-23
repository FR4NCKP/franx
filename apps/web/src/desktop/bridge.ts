import { ApiError } from '../app/core/memory-repo';

interface Bridge {
  call(op: string, args?: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
  window(action: 'minimize' | 'fullscreen' | 'close' | 'state'): Promise<boolean | undefined>;
  onEvent(fn: (e: { id: string; type: string; data: unknown }) => void): void;
  onFullScreen(fn: (on: boolean) => void): void;
}

/** Puente con el proceso principal de la app (apps/desktop/src/preload.cts). Solo existe en la app instalada. */
export const bridge = (window as unknown as { franx: Bridge }).franx;

const listeners = new Map<string, (type: string, data: unknown) => void>();
bridge.onEvent((e) => listeners.get(e.id)?.(e.type, e.data));

/** Operación larga: va avisando su avance y se puede cancelar. */
export async function run<T>(op: string, args: object, on: (type: string, data: unknown) => void, signal?: AbortSignal): Promise<T> {
  const id = crypto.randomUUID();
  const cancel = () => void bridge.call('run.cancel', { run: id });
  let end!: () => void;
  const ended = new Promise<void>((r) => { end = r; });
  listeners.set(id, (type, data) => (type === 'end' ? end() : on(type, data)));
  signal?.addEventListener('abort', cancel);
  try {
    // El resultado puede llegar antes que los últimos avisos: se espera a los dos.
    const [value] = await Promise.all([call<T>(op, { ...args, run: id }), ended]);
    return value;
  } finally {
    listeners.delete(id);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function call<T>(op: string, args?: unknown): Promise<T> {
  const r = await bridge.call(op, args);
  if (!r.ok) throw new ApiError(500, r.error);
  return r.value as T;
}
