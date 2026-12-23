// Recoge lo que se compartió a Franx desde otra app (ver public/sw.js) y lo guarda como recuerdo.
import { toAttachment } from './attachment';
import { FranxStore } from './franx-store';
import { ImageError } from './image';

const SHARE_CACHE = 'franx-share';
const MAX_AGE_MS = 30 * 60_000;

interface SharedMeta { title: string; text: string; url: string; hasFile: boolean; fileName: string; at: number }

export async function takeShared(store: FranxStore): Promise<void> {
  if (!('caches' in window)) return;
  const cache = await caches.open(SHARE_CACHE).catch(() => null);
  const metaRes = await cache?.match('/shared/meta');
  if (!cache || !metaRes) return;

  const meta = (await metaRes.json().catch(() => null)) as SharedMeta | null;
  const fileRes = meta?.hasFile ? await cache.match('/shared/file') : undefined;
  const blob = fileRes ? await fileRes.blob() : null;
  await cache.delete('/shared/meta');
  await cache.delete('/shared/file');
  if (location.search.includes('shared=1')) history.replaceState(null, '', '/');
  if (!meta || Date.now() - meta.at > MAX_AGE_MS) return;

  // Un enlace compartido suele llegar en "text" junto al título: me quedo solo con la URL.
  const all = [meta.url, meta.text, meta.title].join(' ');
  const link = meta.url || all.match(/https?:\/\/\S+/)?.[0] || '';
  let text = '';
  // Para archivos no uso el nombre ("Screenshot_…"): el OCR o el nombre del documento dan un título mejor.
  if (blob) text = '';
  else if (link) text = link;
  else text = [meta.title, meta.text].filter(Boolean).join('\n').trim();

  await store.openLastNotebook();
  try {
    const file = blob ? await toAttachment(new File([blob], meta.fileName || 'archivo', { type: blob.type })) : null;
    const ok = await store.addItem(text, file);
    if (ok) store.say('Guardado en Franx desde Compartir.');
  } catch (e) {
    store.say(e instanceof ImageError ? e.message : 'No pude guardar lo que compartiste.');
  }
}
