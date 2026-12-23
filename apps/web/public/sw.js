// Service worker de Franx. Solo hace una cosa: recibir lo que compartes desde otra app
// de Android (Web Share Target). El resto de peticiones van directo a la red.
const SHARE_CACHE = 'franx-share';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/share-target') return;

  event.respondWith((async () => {
    // Guarda lo compartido un momento; la app lo recoge al abrirse (ya con tu sesión) y lo borra.
    const form = await event.request.formData();
    const cache = await caches.open(SHARE_CACHE);
    const file = form.get('file');
    const hasFile = file instanceof File && file.size > 0;
    const meta = {
      title: String(form.get('title') || ''),
      text: String(form.get('text') || ''),
      url: String(form.get('url') || ''),
      hasFile,
      fileName: hasFile ? file.name : '',
      at: Date.now(),
    };
    await cache.put('/shared/meta', new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
    if (hasFile) await cache.put('/shared/file', new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream' } }));
    else await cache.delete('/shared/file');
    return Response.redirect('/?shared=1', 303);
  })());
});
