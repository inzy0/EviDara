// Followed Matrix parameters: kept in this browser only (no account, nothing sent anywhere).
// On app open, the weekly digest of each followed lens is checked for items under a followed
// parameter that appeared after it was last looked at; a small notice links straight to it.
import { h } from './util.js';

const KEY = 'evidara.mxfollow.v1', NOTE = 'evidara.mxfollow.noted';
const today = () => new Date().toISOString().slice(0, 10);
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const write = m => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage off */ } };
const k = (lens, node) => lens + '/' + node;

export const all = () => read();
export const has = (lens, node) => !!read()[k(lens, node)];
export function toggle(lens, node, label, lensTitle) {
  const m = read(), key = k(lens, node);
  if (m[key]) delete m[key]; else m[key] = { lens, node, label, lensTitle: lensTitle || lens, since: today() };
  write(m); return !!m[key];
}
export function markSeen(lens, node) {
  const m = read(); let ch = false;
  for (const [key, f] of Object.entries(m)) if (f.lens === lens && (!node || f.node === node) && f.since !== today()) { f.since = today(); ch = true; }
  if (ch) write(m);
}

const digestP = {};
function digest(lens) {
  return digestP[lens] ??= fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/digest/' + encodeURIComponent(lens) + '.json', { cache: 'no-cache' })
    .then(r => r.ok ? r.json() : Promise.reject(new Error(r.status)))
    .catch(() => fetch('data/matrix/feed/digest/' + encodeURIComponent(lens) + '.json').then(r => r.ok ? r.json() : null)).catch(() => null);
}

// New items per followed parameter since it was last opened.
export async function check() {
  const F = Object.values(read());
  if (!F.length) return [];
  const lenses = [...new Set(F.map(f => f.lens))];
  const D = Object.fromEntries(await Promise.all(lenses.map(async l => [l, await digest(l)])));
  return F.map(f => {
    const items = (D[f.lens]?.items || []).filter(it => (it.nodes || [it.node]).includes(f.node) && it.d > f.since);
    const kinds = {}; for (const it of items) kinds[it.k] = (kinds[it.k] || 0) + 1;
    return { ...f, n: items.length, kinds, items };
  });
}

export const KIND = { preprints: 'preprint', guidelines: 'guideline', retractions: 'retraction', results: 'trial result', trials: 'trial', funding: 'NIH project', eugrants: 'grant' };
export const kindText = kinds => Object.entries(kinds).map(([kk, n]) => `${n} ${KIND[kk] || kk}${n === 1 ? '' : 's'}`).join(', ');

// Called once per app open, in idle time.
export async function notify() {
  if (!Object.keys(read()).length) return;
  let last = 0; try { last = +localStorage.getItem(NOTE) || 0; } catch { /* */ }
  if (Date.now() - last < 6 * 36e5) return;
  const R = (await check()).filter(r => r.n);
  if (!R.length) return;
  try { localStorage.setItem(NOTE, String(Date.now())); } catch { /* */ }
  const total = R.reduce((s, r) => s + r.n, 0);
  const close = () => box.remove();
  const box = h('aside', { class: 'mxf-note', role: 'status', 'aria-live': 'polite' },
    h('button', { type: 'button', class: 'mxf-x', 'aria-label': 'Dismiss', onclick: close }, '×'),
    h('b', {}, `${total} new item${total === 1 ? '' : 's'} on parameters you follow`),
    h('ul', {}, ...R.slice(0, 4).map(r => h('li', {}, h('a', { href: `#matrix/${encodeURIComponent(r.lens)}/${encodeURIComponent(r.node)}`, onclick: close }, r.label), h('small', {}, ` · ${r.lensTitle} · ${kindText(r.kinds)}`)))),
    R.length > 4 ? h('small', {}, `and ${R.length - 4} more in the Matrix`) : '');
  document.body.append(box);
  setTimeout(() => box.isConnected && box.classList.add('fade'), 20000);
  setTimeout(close, 21000);
}
