// Preprint → journal version. Europe PMC links preprints to their later journal article ("Preprint of"), lists every
// preprint version, and flags preprints that have public peer reviews (Review Commons, eLife, PREreview, …).
// Feed cards for preprints get a "Now published" chip; the paper page gets a full status card.
import { h } from './util.js';

const EP = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const KEY = 'evidara.ppr.v1', TTL = 7 * 864e5;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = c => { try { const e = Object.entries(c).sort((a, b) => b[1].t - a[1].t).slice(0, 600); localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(e))); } catch {} };

function parse(r) {
  const cc = r.commentCorrectionList?.commentCorrection || [];
  const pub = cc.find(c => /preprint of/i.test(c.type || ''));
  return {
    pub: pub ? { source: pub.source, id: pub.id, ref: String(pub.reference || '').replace(/\s+/g, ' ').trim(), note: pub.note || '' } : null,
    versions: (r.versionList?.version || []).map(v => ({ id: v.id, n: v.versionNumber, date: v.firstPublishDate, evals: v.hasEvaluations === 'Y' })),
    evals: r.hasEvaluations === 'Y' || (r.versionList?.version || []).some(v => v.hasEvaluations === 'Y'),
    doi: r.doi || null, t: Date.now(),
  };
}

export async function lookup(ids) {
  const c = load(); const want = [...new Set(ids.filter(i => /^PPR\d+$/i.test(i)))];
  const need = want.filter(i => !c[i] || Date.now() - c[i].t > TTL);
  for (let i = 0; i < need.length; i += 40) {
    const chunk = need.slice(i, i + 40);
    const q = `(${chunk.map(x => 'EXT_ID:' + x).join(' OR ')}) AND SRC:PPR`;
    try {
      const j = await (await fetch(`${EP}?query=${encodeURIComponent(q)}&resultType=core&pageSize=${chunk.length}&format=json`)).json();
      const got = new Map((j.resultList?.result || []).map(r => [r.id, parse(r)]));
      chunk.forEach(x => { c[x] = got.get(x) || { pub: null, versions: [], evals: false, t: Date.now() }; });
    } catch { /* offline: try again next time */ }
  }
  save(c);
  return Object.fromEntries(want.map(i => [i, c[i]]).filter(([, v]) => v));
}

async function journalRec(src, id) {
  try {
    const j = await (await fetch(`${EP}?query=${encodeURIComponent(`EXT_ID:${id} AND SRC:${src}`)}&resultType=lite&format=json`)).json();
    return j.resultList?.result?.[0] || null;
  } catch { return null; }
}
const hrefFor = (src, id, pmcid) => pmcid ? `#paper/${pmcid}` : `#paper/${encodeURIComponent(src === 'MED' ? 'MED:' + id : src + ':' + id)}`;

// ---- feed cards ----
let busy = false;
async function scan(root = document) {
  if (busy) return; busy = true;
  try {
    const cards = [...root.querySelectorAll('.pcard[data-ppr]:not([data-ppr-done])')];
    if (!cards.length) return;
    cards.forEach(c => c.dataset.pprDone = '1');
    const res = await lookup(cards.map(c => c.dataset.ppr));
    for (const c of cards) {
      const s = res[c.dataset.ppr]; if (!s) continue;
      const chips = c.querySelector('.chips'); if (!chips) continue;
      if (s.pub) chips.append(h('a', { class: 'chip good ppr-pub', href: hrefFor(s.pub.source, s.pub.id), title: `This preprint has a journal version: ${s.pub.ref}${s.pub.note ? ' (' + s.pub.note + ')' : ''}` }, 'Now published ↗'));
      if (s.evals) chips.append(h('span', { class: 'chip', title: 'Public peer reviews of this preprint exist (shown on Europe PMC / Sciety)' }, 'Publicly reviewed'));
    }
  } finally { busy = false; }
}
export function watch() {
  let t; const kick = () => { clearTimeout(t); t = setTimeout(() => scan(), 600); };
  new MutationObserver(kick).observe(document.body, { childList: true, subtree: true }); kick();
}

// ---- paper page ----
export function preprintCard(a) {
  const id = String(a.id || '').toUpperCase();
  const card = h('div', { class: 'card pprcard' }, h('h3', {}, 'Preprint status'), h('p', { class: 'meta' }, 'Checking Europe PMC for a journal version…'));
  if (!/^PPR\d+$/.test(id)) return card;
  (async () => {
    const s = (await lookup([id]))[id];
    if (!s) { card.replaceChildren(h('h3', {}, 'Preprint status'), h('p', { class: 'meta' }, 'Europe PMC could not be reached right now.')); return; }
    const body = [h('h3', {}, 'Preprint status')];
    if (s.pub) {
      const rec = await journalRec(s.pub.source, s.pub.id);
      body.push(h('div', { class: 'ppr-pubbox' }, h('span', { class: 'chip good' }, 'Published in a journal'),
        h('a', { href: hrefFor(s.pub.source, s.pub.id, rec?.pmcid) }, rec?.title || s.pub.ref || 'Journal version'),
        h('div', { class: 'meta' }, [rec?.journalTitle, rec?.pubYear || null, rec?.doi ? 'doi:' + rec.doi : null].filter(Boolean).join(' · ') || s.pub.ref),
        s.pub.note ? h('div', { class: 'meta' }, `Europe PMC: ${s.pub.note}.`) : null),
        h('p', { class: 'meta' }, 'Prefer the journal version for reading and citing: it is the version of record and may differ from this preprint in data, analysis or conclusions.'));
    } else {
      body.push(h('p', {}, h('span', { class: 'chip warn' }, 'No journal version linked yet'), ' '),
        h('p', { class: 'meta' }, 'Europe PMC has not linked this preprint to a journal article as of today. It may still be under review, published under a different title, or never published. This preprint has not been certified by journal peer review.'));
    }
    if (s.versions.length > 1) {
      body.push(h('h4', {}, `Versions (${s.versions.length})`), h('ol', { class: 'ppr-versions' }, ...s.versions.sort((x, y) => x.n - y.n).map(v =>
        h('li', { class: v.id === id ? 'on' : '' }, h('a', { href: hrefFor('PPR', v.id) }, `Version ${v.n}`), h('span', { class: 'meta' }, ` · ${v.date || ''}${v.evals ? ' · reviewed' : ''}${v.id === id ? ' · this version' : ''}`)))));
    }
    if (s.evals) {
      body.push(h('p', {}, h('span', { class: 'chip' }, 'Publicly reviewed'), ' Reviews of this preprint have been posted openly. ',
        h('a', { href: `https://europepmc.org/article/PPR/${id}`, target: '_blank', rel: 'noopener noreferrer' }, 'Read on Europe PMC ↗'),
        (s.doi || a.doi) ? [' · ', h('a', { href: `https://sciety.org/articles/activity/${s.doi || a.doi}`, target: '_blank', rel: 'noopener noreferrer' }, 'Sciety ↗')] : null));
    }
    body.push(h('p', { class: 'meta ic-note' }, 'Source: Europe PMC preprint links and version records.'));
    card.replaceChildren(...body);
  })();
  return card;
}
