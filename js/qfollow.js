// Followed research questions (living evidence alerts): a PICOS question from a study's customised analysis,
// kept in this browser only. Once a day, on app open, Europe PMC is asked how many records matching the same PICOS
// were first published since the reader last looked, per evidence tier (systematic reviews, trials, …).
// A small notice links back to the analysis. Nothing is sent anywhere except the Europe PMC count queries.
import { h } from './util.js';

const KEY = 'evidara.qfollow.v1', NOTE = 'evidara.qfollow.noted', MAX = 25;
const today = () => new Date().toISOString().slice(0, 10);
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const write = m => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage off */ } };

export const all = () => Object.values(read());
export const has = id => !!read()[id];
// q: { id, title, href, base, tiers: [{ id, name, q }] }
export function toggle(q) {
  const m = read();
  if (m[q.id]) { delete m[q.id]; write(m); return false; }
  if (Object.keys(m).length >= MAX) throw new Error(`You can follow up to ${MAX} questions; unfollow one first.`);
  m[q.id] = { ...q, since: today(), checked: '', news: null };
  write(m); return true;
}
export function markSeen(id) { const m = read(); if (m[id]) { m[id].since = today(); m[id].news = null; write(m); } }

// New records per tier since `since` for one question (Europe PMC first-publication date).
async function countNew(f) {
  const { epmcCount } = await import('./api.js');
  const out = {};
  for (const t of f.tiers) {
    try { out[t.id] = await epmcCount(`(${f.base}) AND ${t.q} AND FIRST_PDATE:[${f.since} TO ${today()}]`); } catch { out[t.id] = null; }
  }
  return out;
}
// Checked at most once a day per question. Returns questions with something new.
export async function check({ force = false } = {}) {
  const m = read(); const out = [];
  for (const f of Object.values(m)) {
    if (!force && f.checked === today()) { if (f.news && Object.values(f.news).some(n => n > 0)) out.push(f); continue; }
    if (f.since >= today()) { f.checked = today(); continue; }
    f.news = await countNew(f); f.checked = today();
    if (Object.values(f.news).some(n => n > 0)) out.push(f);
  }
  write(m);
  return out;
}
export const newsText = f => f.tiers.filter(t => f.news?.[t.id] > 0).map(t => `${f.news[t.id]} ${t.name.toLowerCase()}`).join(', ');

export async function notify() {
  if (!all().length || !navigator.onLine) return;
  let last = 0; try { last = +localStorage.getItem(NOTE) || 0; } catch { /* */ }
  if (Date.now() - last < 6 * 36e5) return;
  const R = await check();
  if (!R.length) return;
  try { localStorage.setItem(NOTE, String(Date.now())); } catch { /* */ }
  const close = () => box.remove();
  const box = h('aside', { class: 'mxf-note', role: 'status', 'aria-live': 'polite' },
    h('button', { type: 'button', class: 'mxf-x', 'aria-label': 'Dismiss', onclick: close }, '×'),
    h('b', {}, `New evidence on ${R.length} question${R.length === 1 ? '' : 's'} you follow`),
    h('ul', {}, ...R.slice(0, 4).map(f => h('li', {}, h('a', { href: f.href, onclick: close }, f.title.length > 80 ? f.title.slice(0, 79) + '…' : f.title), h('small', {}, ` · since ${f.since}: ${newsText(f)}`)))),
    R.length > 4 ? h('small', {}, `and ${R.length - 4} more`) : '');
  document.body.append(box);
  setTimeout(() => box.isConnected && box.classList.add('fade'), 20000);
  setTimeout(close, 21000);
}
