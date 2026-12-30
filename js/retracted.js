// Integrity notices for any card that carries data-doi: retractions, expressions of concern, withdrawals and corrections.
// Crossref's "updated-by" records (publisher notices + the Retraction Watch database) are checked first; Europe PMC
// ("retracted publication") and OpenAlex's is_retracted flag back up retractions. Batched, cached for 7 days,
// idle-time only. A flag says the record carries that notice; it is shown with its source, never inferred.
import { h } from './util.js';
import { oaUrl } from './api.js';

const KEY = 'evidara.retracted.v2', TTL = 7 * 864e5, MAX = 4000;
let cache = null;
const load = () => { if (cache) return cache; try { cache = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { cache = {}; } return cache; };
const save = () => { try { const e = Object.entries(cache); if (e.length > MAX) cache = Object.fromEntries(e.sort((a, b) => b[1].t - a[1].t).slice(0, MAX)); localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage full or off */ } };
const norm = d => String(d || '').trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:/, '');
const fresh = d => { const c = load()[d]; return c && Date.now() - c.t < TTL ? c : null; };

// Crossref notices: { doi: { r, e, w, c, notice } } for DOIs with a retraction / concern / withdrawal / correction.
async function crossref(dois) {
  const out = new Map();
  for (let i = 0; i < dois.length; i += 40) {
    const part = dois.slice(i, i + 40).filter(d => !/[,\s]/.test(d));
    if (!part.length) continue;
    const r = await fetch(`https://api.crossref.org/works?filter=${part.map(d => 'doi:' + encodeURIComponent(d)).join(',')}&select=DOI,updated-by&rows=40`);
    if (!r.ok) throw new Error('crossref ' + r.status);
    for (const it of (await r.json()).message?.items || []) {
      const u = (it['updated-by'] || []).filter(x => x.type !== 'new_version'); if (!u.length) continue;
      const has = re => u.find(x => re.test(x.type));
      const R = has(/retraction/), C = has(/expression_of_concern/), W = has(/withdrawal|removal/), F = has(/correction|erratum|corrigendum/);
      const pick = R || W || C || F;
      out.set(norm(it.DOI), { r: R ? 1 : 0, e: C ? 1 : 0, w: W ? 1 : 0, c: F ? 1 : 0, notice: pick?.DOI || '', date: (pick?.updated?.['date-parts']?.[0] || []).join('-') });
    }
  }
  return out;
}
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

const flagged = c => c && (c.r || c.w || c.e || c.c);
function paint(card, c) {
  if (!flagged(c) || card.dataset.rpaint) return;
  card.dataset.rpaint = '1';
  // The paper page and result cards may already show this from the Europe PMC record (paper.js integrity banner,
  // feed/hub chips); never announce the same retraction or concern twice.
  const shown = re => [...card.querySelectorAll('.chip, .pflag')].some(e => re.test(e.textContent));
  if ((c.r && shown(/retract/i)) || (c.e && !c.r && !c.w && shown(/concern/i))) return;
  const kind = c.r ? ['RETRACTED', 'bad', 'This paper has been retracted.', ' Do not rely on its findings.'] : c.w ? ['WITHDRAWN', 'bad', 'This paper has been withdrawn.', ' Do not rely on its findings.']
    : c.e ? ['EXPRESSION OF CONCERN', 'warn', 'The publisher has issued an expression of concern.', ' Its findings are under question; read the notice.'] : ['CORRECTED', '', 'A correction has been published for this paper.', ' Read it alongside the correction.'];
  if (c.r || c.w) card.classList.add('is-retracted'); else if (c.e) card.classList.add('is-concern');
  const chips = card.querySelector('.chips');
  const chip = h('span', { class: 'chip ' + kind[1], title: `${kind[2]} Source: ${c.s}` }, kind[0]);
  chips ? chips.prepend(chip) : card.prepend(chip);
  if (!c.r && !c.w && !c.e && !card.classList.contains('paper-head')) return;   // corrections: chip only on cards
  const note = h('p', { class: 'retract-note' + (c.e && !c.r && !c.w ? ' concern' : c.c && !c.e && !c.r && !c.w ? ' corrected' : ''), role: 'note' }, h('b', {}, kind[2]), kind[3] + ` Source: ${c.s}${c.date ? ', ' + c.date : ''}.`,
    c.notice ? [' ', h('a', { href: 'https://doi.org/' + c.notice, target: '_blank', rel: 'noopener noreferrer' }, 'Read the notice ↗')] : null);
  const title = card.querySelector('.ptitle, h1, h2');
  title ? title.after(note) : card.append(note);
}

let pending = new Set(), timer = 0, busy = false;
async function flush() {
  timer = 0; if (busy || !pending.size || !navigator.onLine) return;
  busy = true;
  const todo = [...pending]; pending = new Set();
  const c = load(), now = Date.now();
  try {
    const x = await crossref(todo).catch(() => null);
    const left = todo.filter(d => !x?.get(d)?.r && !x?.get(d)?.w);
    const a = left.length ? await epmc(left).catch(() => null) : new Set();
    const rest = left.filter(d => !a?.has(d));
    const b = rest.length ? await openalex(rest).catch(() => null) : new Set();
    for (const d of todo) {
      const n = x?.get(d);
      if (n && (n.r || n.w)) c[d] = { ...n, s: 'Crossref (publisher / Retraction Watch)', t: now };
      else if (a?.has(d)) c[d] = { r: 1, e: n?.e || 0, c: n?.c || 0, s: 'Europe PMC', t: now };
      else if (b?.has(d)) c[d] = { r: 1, e: n?.e || 0, c: n?.c || 0, s: 'OpenAlex (Retraction Watch data)', t: now };
      else if (n && (n.e || n.c)) c[d] = { ...n, s: 'Crossref (publisher / Retraction Watch)', t: now };
      else if (x && a && b) c[d] = { r: 0, t: now };   // only cache "clean" when every source answered
    }
    save();
    for (const el of document.querySelectorAll('[data-doi]')) { const d = norm(el.dataset.doi); if (flagged(c[d])) paint(el, c[d]); }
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
export const _test = { norm, epmc, openalex, crossref };
// For one DOI (paper pages): the cached or freshly checked record.
export async function statusOf(doi) { const d = norm(doi); const c = fresh(d); if (c) return c; pending.add(d); await flush(); return load()[d] || null; }
