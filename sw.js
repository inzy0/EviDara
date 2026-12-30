// Evidara service worker: network-first for our own assets so a new deploy is picked up automatically
// (no manual hard refresh), with the cache as a fallback when offline or when the network stalls (see below). Cross-origin calls (APIs, the
// worker backend, CDNs) are never intercepted. Bump CACHE to force every client to drop old files.
//
// IMPORTANT: a plain fetch(req) reuses the request's default cache mode, so GitHub Pages' max-age (~10 min)
// let the browser's HTTP disk cache serve a STALE script even though we fetch "network-first" — a new deploy
// did not show up until the cache expired (users had to hard-reload, and even that did not always work behind
// the SW). We now revalidate every own-asset request (cache: 'no-cache' → conditional GET, 304 when unchanged),
// so a deploy is reflected on the very next load with no hard refresh.
const CACHE = 'evidara-v175';
// Offline reading: public, read-only data that pages read from other hosts (Matrix lens data, Europe PMC
// records and full text, OpenAlex lists). Network first, as before; when the network fails or stalls, the copy
// saved the last time this device opened it is used. Capped, and kept across deploys. Account calls are never stored.
const READ = 'evidara-reading-v1', READ_MAX = 400, READ_STALL = 6000;
const READ_HOSTS = [
  u => u.hostname === 'raw.githubusercontent.com' && u.pathname.startsWith('/inzy0/EviDara/'),
  u => u.hostname === 'www.ebi.ac.uk' && u.pathname.startsWith('/europepmc/webservices/rest/'),
  u => u.hostname === 'api.openalex.org',
  u => u.hostname.endsWith('.workers.dev') && /^\/(oa|epmc)\//.test(u.pathname),
];
let readPuts = 0;
async function trimReading() {
  const c = await caches.open(READ), keys = await c.keys();
  if (keys.length > READ_MAX) await Promise.all(keys.slice(0, keys.length - READ_MAX).map(k => c.delete(k)));
}
function reading(req) {
  return (async () => {
    const key = req.url;
    const net = fetch(req).then(res => {
      if (res.ok && (res.type === 'cors' || res.type === 'basic') && +(res.headers.get('content-length') || 0) < 4e6) {
        const copy = res.clone(); caches.open(READ).then(c => c.put(key, copy)).then(() => { if (++readPuts % 25 === 0) return trimReading(); }).catch(() => {});
      }
      return res;
    });
    net.catch(() => {});
    const first = await Promise.race([net.then(r => ({ r }), () => ({ fail: true })), new Promise(r => setTimeout(() => r({ slow: true }), READ_STALL))]);
    if (first.r) return first.r;
    const hit = await caches.match(key, { cacheName: READ });
    if (hit) return hit;
    return net;   // nothing saved: wait for (or fail with) the network as before
  })();
}
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k !== CACHE && k !== READ).map(k => caches.delete(k)));   // the reading cache outlives deploys
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) { if (READ_HOSTS.some(t => t(url))) e.respondWith(reading(req)); return; }   // other hosts: only public reading data, never account calls
  // Revalidate against the server instead of trusting the HTTP disk cache, so new deploys are never masked.
  let revalReq = req;
  try { revalReq = new Request(req, { cache: 'no-cache' }); } catch { /* some requests reject a cache override — fall back to the original */ }
  // Hashed bundle chunks (js/build/name-HASH.js) never change once published: serve them from the cache.
  if (/\/js\/build\/[^/]+-[A-Za-z0-9_-]{8}\.js$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok && res.type === 'basic') { const c = res.clone(); caches.open(CACHE).then(k => k.put(req, c)); } return res; })));
    return;
  }
  // Everything else: revalidate with the server, but never let one slow request hold the page. Some networks
  // stall a GitHub Pages request for 20-30 s; after STALL ms we answer from the cache (the network copy still
  // refreshes the cache when it lands), and with nothing cached we send one retry and take whichever comes first.
  const STALL = 3000;
  const store = res => { if (res && res.ok && res.type === 'basic') { const c = res.clone(); caches.open(CACHE).then(k => k.put(req, c)).catch(() => {}); } return res; };
  e.respondWith((async () => {
    const net = fetch(revalReq).then(store);
    net.catch(() => {});
    const timer = ms => new Promise(r => setTimeout(r, ms));
    const first = await Promise.race([net.then(r => ({ r }), () => ({ fail: true })), timer(STALL).then(() => ({ slow: true }))]);
    if (first.r) return first.r;
    const cached = await caches.match(req);
    if (cached) return cached;
    const retry = timer(first.fail ? 300 : 1000).then(() => fetch(revalReq)).then(store);
    retry.catch(() => {});
    try { return await Promise.any([net, retry]); } catch { return new Response('Offline', { status: 503, statusText: 'Offline' }); }
  })());
});
