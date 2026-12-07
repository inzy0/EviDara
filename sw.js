// Evidara service worker: network-first for our own assets so a new deploy is picked up automatically
// (no manual hard refresh), with the cache only as an offline fallback. Cross-origin calls (APIs, the
// worker backend, CDNs) are never intercepted. Bump CACHE to force every client to drop old files.
const CACHE = 'evidara-v2';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;   // only our own files; leave API/CDN calls alone
  e.respondWith((async () => {
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok && fresh.type === 'basic') { const c = await caches.open(CACHE); c.put(req, fresh.clone()).catch(() => {}); }
      return fresh;
    } catch {
      const cached = await caches.match(req);
      return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
