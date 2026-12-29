// Weekly digest + cross-lens links, built only from the intake files already collected.
//
//   digest/<lens>.json   what is new for each lens in the last 7 days:
//                        papers, guidelines, retractions and trial results by their own dates;
//                        trials and grants by the day Evidara first saw them (a baseline is
//                        taken the first time, so nothing old is ever presented as new).
//   digest/index.json    counts per lens, for a site-wide "this week" view.
//   digest/seen/<lens>.json  first-seen dates (state for the above).
//   cross/<lens>.json    genes (Open Targets) and approved drugs (ChEMBL) that this lens shares
//                        with other lenses, with the parameters on both sides.
//   cross/index.json     the most-shared genes and drugs across Evidara.
//
// Usage: node tools/matrix-digest.mjs        (no network)
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MX = join(ROOT, 'data', 'matrix'), FEED = join(MX, 'feed');
const DAY = 864e5, WINDOW = 7, KEEP = 120;
const today = new Date().toISOString().slice(0, 10);
const since = new Date(Date.now() - WINDOW * DAY).toISOString().slice(0, 10);
const read = p => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const write = (p, o) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(o)); };

const lenses = readdirSync(MX).filter(f => f.endsWith('.json') && f !== 'index.json').map(f => f.slice(0, -5))
  .filter(l => read(join(MX, l + '.json'))?.nodes);

// kind -> how to read its items. `own`: the item's own date field; otherwise first-seen.
const KINDS = {
  preprints:   { own: 'd', label: 'Preprint' },
  guidelines:  { own: 'd', label: 'Guideline' },
  retractions: { own: 'd', label: 'Retraction' },
  results:     { own: 'r', label: 'Trial results posted' },
  trials:      { own: null, label: 'Trial registered or newly recruiting' },
  funding:     { own: null, label: 'NIH-funded project' },
  eugrants:    { own: null, label: 'European grant' },
};

const index = { built: new Date().toISOString(), window: { from: since, to: today }, lenses: {} };
const genes = new Map(), drugs = new Map();

for (const lens of lenses) {
  const seenP = join(FEED, 'digest', 'seen', lens + '.json');
  const seen = read(seenP) || {};
  const items = [], counts = {};
  for (const [kind, K] of Object.entries(KINDS)) {
    const f = read(join(FEED, kind, lens + '.json'));
    if (!f?.nodes) continue;
    const first = !seen[kind];
    const S = seen[kind] || (seen[kind] = {});
    for (const [node, v] of Object.entries(f.nodes)) {
      for (const t of v.top || []) {
        const id = String(t.id ?? t.num ?? '');
        if (!id) continue;
        if (!S[id]) S[id] = first ? '0' : today;     // '0' = baseline, never "new"
        const d = K.own ? String(t[K.own] || '').slice(0, 10) : S[id];
        if (d && d !== '0' && d >= since && d <= today) items.push({ k: kind, id, t: t.t, d, node, src: t.src, doi: t.doi, by: t.by || t.sp || t.f || t.org });
      }
    }
    // forget ids not seen for a long time so state stays small
    for (const id of Object.keys(S)) if (S[id] !== '0' && S[id] < new Date(Date.now() - KEEP * DAY).toISOString().slice(0, 10)) delete S[id];
  }
  // one row per id (the same paper can sit under several parameters)
  const byId = new Map();
  for (const it of items) { const key = it.k + ':' + it.id; const o = byId.get(key); if (o) { if (!o.nodes.includes(it.node)) o.nodes.push(it.node); } else byId.set(key, { ...it, nodes: [it.node], node: undefined }); }
  const list = [...byId.values()].sort((a, b) => (a.k === 'retractions' ? -1 : 0) - (b.k === 'retractions' ? -1 : 0) || b.d.localeCompare(a.d));
  for (const it of list) counts[it.k] = (counts[it.k] || 0) + 1;
  write(seenP, seen);
  write(join(FEED, 'digest', lens + '.json'), { lens, built: index.built, window: index.window, counts, total: list.length, items: list.slice(0, 60) });
  index.lenses[lens] = { counts, total: list.length };

  // cross-lens: genes and approved drugs
  const T = read(join(FEED, 'targets', lens + '.json'));
  for (const [node, v] of Object.entries(T?.nodes || {})) for (const g of v.top || []) {
    if (!g.sym) continue;
    const o = genes.get(g.sym) || { sym: g.sym, id: g.id, name: g.name, at: new Map() };
    const a = o.at.get(lens) || []; if (!a.includes(node)) a.push(node); o.at.set(lens, a); genes.set(g.sym, o);
  }
  const D = read(join(FEED, 'drugs', lens + '.json'));
  for (const [node, v] of Object.entries(D?.nodes || {})) {
    if (v.none || !v.chembl || !(v.moa || []).length) continue;   // a known mechanism keeps out water, cholesterol etc.
    const o = drugs.get(v.chembl) || { chembl: v.chembl, name: v.key || v.drug, phase: v.phase, moa: v.moa.slice(0, 2).filter(x => typeof x === 'string'), at: new Map() };
    const a = o.at.get(lens) || []; if (!a.includes(node)) a.push(node); o.at.set(lens, a); drugs.set(v.chembl, o);
  }
}

const shared = m => [...m.values()].filter(o => o.at.size >= 2);
const G = shared(genes), Dr = shared(drugs);
for (const lens of lenses) {
  const pick = (arr, key) => arr.filter(o => o.at.has(lens)).map(o => ({ ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'at')), here: o.at.get(lens), other: [...o.at].filter(([l]) => l !== lens).map(([l, n]) => ({ l, n: n.length })).sort((a, b) => b.n - a.n) }))
    .sort((a, b) => b.other.length - a.other.length || b.here.length - a.here.length).slice(0, 40);
  write(join(FEED, 'cross', lens + '.json'), { lens, built: index.built, genes: pick(G), drugs: pick(Dr) });
}
const top = arr => arr.map(o => ({ ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'at')), lenses: [...o.at].map(([l, n]) => ({ l, n: n.length })).sort((a, b) => b.n - a.n) }))
  .sort((a, b) => b.lenses.length - a.lenses.length).slice(0, 60);
write(join(FEED, 'cross', 'index.json'), { built: index.built, genes: top(G), drugs: top(Dr), nGenes: G.length, nDrugs: Dr.length });
write(join(FEED, 'digest', 'index.json'), index);

const tot = Object.values(index.lenses).reduce((s, x) => s + x.total, 0);
console.log(`digest: ${lenses.length} lenses, ${tot} new items in ${since}..${today} · cross: ${G.length} shared genes, ${Dr.length} shared drugs`);
