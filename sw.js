// Evidara service worker: network-first for our own assets so a new deploy is picked up automatically
// (no manual hard refresh), with the cache only as an offline fallback. Cross-origin calls (APIs, the
// worker backend, CDNs) are never intercepted. Bump CACHE to force every client to drop old files.
//
// IMPORTANT: a plain fetch(req) reuses the request's default cache mode, so GitHub Pages' max-age (~10 min)
// let the browser's HTTP disk cache serve a STALE script even though we fetch "network-first" â€” a new deploy
// did not show up until the cache expired (users had to hard-reload, and even that did not always work behind
// the SW). We now revalidate every own-asset request (cache: 'no-cache' â†’ conditional GET, 304 when unchanged),
// so a deploy is reflected on the very next load with no hard refresh.
const CACHE = 'evidara-v47';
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
  // Revalidate against the server instead of trusting the HTTP disk cache, so new deploys are never masked.
  let revalReq = req;
  try { revalReq = new Request(req, { cache: 'no-cache' }); } catch { /* some requests reject a cache override â€” fall back to the original */ }
  e.respondWith((async () => {
    try {
      const fresh = await fetch(revalReq);
      if (fresh && fresh.ok && fresh.type === 'basic') { const c = await caches.open(CACHE); c.put(req, fresh.clone()).catch(() => {}); }
      return fresh;
    } catch {
      const cached = await caches.match(req);
      return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
