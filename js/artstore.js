// Article links + the small session store behind them. Split out of art.js so Explore can link to articles
// without loading the whole article page (see tools/build-app.mjs: keeps the first paint small).
const MEM = new Map();
const SKEY = 'evd:arts';

// Remember an item and return its in-Evidara link. Items that are in Europe PMC go to the full reader (#paper).
export function articleHref(it) {
  if (it.inside) return `#paper/${encodeURIComponent(it.inside)}`;
  const id = it.id || (it.doi ? 'doi:' + String(it.doi).toLowerCase() : 't:' + String(it.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 100));
  const item = { ...it, id };
  MEM.set(id, item);
  try { const o = JSON.parse(sessionStorage.getItem(SKEY) || '{}'); o[id] = item; const ks = Object.keys(o); while (ks.length > 300) delete o[ks.shift()]; sessionStorage.setItem(SKEY, JSON.stringify(o)); } catch { /* storage full or blocked */ }
  return `#article/${encodeURIComponent(id)}`;
}
export function recall(id) {
  if (MEM.has(id)) return MEM.get(id);
  try { const o = JSON.parse(sessionStorage.getItem(SKEY) || '{}'); if (o[id]) return o[id]; } catch { /* ignore */ }
  return null;
}
