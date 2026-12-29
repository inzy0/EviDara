// Retraction warnings for any card that carries data-doi.
// Checks the DOIs on screen against Europe PMC ("retracted publication") and OpenAlex's
// is_retracted flag (Retraction Watch data). Batched, cached for 7 days, idle-time only.
// A flag says the record is marked retracted; it is shown with its source, never inferred.
import { h } from './util.js';
import { oaUrl } from './api.js';

const KEY = 'evidara.retracted.v1', TTL = 7 * 864e5, MAX = 4000;
let cache = null;
const load = () => { if (cache) return cache; try { cache = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { cache = {}; } return cache; };
const save = () => { try { const e = Object.entries(cache); if (e.length > MAX) cache = Object.fromEntries(e.sort((a, b) => b[1].t - a[1].t).slice(0, MAX)); localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage full or off */ } };
const norm = d => String(d || '').trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:/, '');
const fresh = d => { const c = load()[d]; return c && Date.now() - c.t < TTL ? c : null; };

async function epmc(dois) {
  const hit = new Set();
  for (let i = 0; i < dois.length; i += 20) {
    const part = dois.slice(i, i + 20);
    const q = `(${part.map(d => `DOI:"${d.replace(/"/g, '')}"`).join(' OR ')}) AND PUB_TYPE:"retracted publication"`;
    const r = await fetch(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&resultType=lite&pageSize=100`);
    if (!r.ok) throw new Error('epmc ' + r.status);
    for (const x of (await r.json()).resultList?.result || []) if (x.doi) hit.add(norm(x.doi));
  }
  return hit;
}
async function openalex(dois) {
  const hit = new Set();
  for (let i = 0; i < dois.length; i += 50) {
    const part = dois.slice(i, i + 50).filter(d => !/[|,]/.test(d));
    if (!part.length) continue;
    const r = await fetch(oaUrl(`https://api.openalex.org/works?filter=doi:${part.map(encodeURIComponent).join('|')},is_retracted:true&select=doi&per-page=50`));
    if (!r.ok) throw new Error('openalex ' + r.status);
    for (const w of (await r.json()).results || []) if (w.doi) hit.add(norm(w.doi));
  }
  return hit;
}

function paint(card, c) {
  if (!c?.r || card.classList.contains('is-retracted')) return;
  card.classList.add('is-retracted');
  const chips = card.querySelector('.chips');
  const chip = h('span', { class: 'chip bad', title: `Marked retracted in ${c.s}` }, 'RETRACTED');
  chips ? chips.prepend(chip) : card.prepend(chip);
  const note = h('p', { class: 'retract-note', role: 'note' }, h('b', {}, 'This paper has been retracted.'), ` Do not rely on its findings. Source: ${c.s}.`);
  const title = card.querySelector('.ptitle');
  title ? title.after(note) : card.append(note);
}

let pending = new Set(), timer = 0, busy = false;
async function flush() {
  timer = 0; if (busy || !pending.size || !navigator.onLine) return;
  busy = true;
  const todo = [...pending]; pending = new Set();
  const c = load(), now = Date.now();
  try {
    const a = await epmc(todo).catch(() => null);
    const rest = todo.filter(d => !a?.has(d));
    const b = rest.length ? await openalex(rest).catch(() => null) : new Set();
    for (const d of todo) {
      if (a?.has(d)) c[d] = { r: 1, s: 'Europe PMC', t: now };
      else if (b?.has(d)) c[d] = { r: 1, s: 'OpenAlex (Retraction Watch data)', t: now };
      else if (a && b) c[d] = { r: 0, t: now };   // only cache "not retracted" when both answered
    }
    save();
    for (const el of document.querySelectorAll('[data-doi]')) { const d = norm(el.dataset.doi); if (c[d]?.r) paint(el, c[d]); }
  } finally { busy = false; if (pending.size) schedule(); }
}
function schedule() {
  if (timer) return;
  timer = 1;
  const go = () => flush();
  window.requestIdleCallback ? requestIdleCallback(go, { timeout: 3000 }) : setTimeout(go, 800);
}

export function scan(root = document) {
  for (const el of root.querySelectorAll ? root.querySelectorAll('[data-doi]') : []) {
    if (el.dataset.rchk) continue;
    el.dataset.rchk = '1';
    const d = norm(el.dataset.doi);
    if (!d.startsWith('10.')) continue;
    const c = fresh(d);
    if (c) paint(el, c); else pending.add(d);
  }
  if (pending.size) schedule();
}

let mo = null;
export function watch() {
  if (mo) return;
  scan();
  let t = 0;
  mo = new MutationObserver(() => { if (!t) t = setTimeout(() => { t = 0; scan(); }, 500); });
  mo.observe(document.body, { childList: true, subtree: true });
}
export const _test = { norm, epmc, openalex };
