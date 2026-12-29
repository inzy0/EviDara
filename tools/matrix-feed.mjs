// Daily full sweep of every MATRIX lens on Europe PMC -> data/matrix/feed/<lens>.json
// For each parameter (node): how many systematic reviews, meta-analyses and RCTs from the last 5 years match its
// search terms, plus the most-cited of them. Each study is also linked to any other parameter named in its title or
// abstract (same rule as the worker's 2-hourly sweep). Studies are found automatically and are NOT graded: the page
// shows them as live evidence to read, never as graded links.
//   node tools/matrix-feed.mjs [lens ...]        (no args = every lens in data/matrix/)
// Runs from .github/workflows/matrix-feed.yml once a day; safe to run by hand.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data/matrix'), OUT = join(DIR, 'feed');
const PER_NODE = 5, CONC = 3, YEARS = 5, KEEP = 300, HIST = 90;
// Index terms too generic to be a parameter of their own.
const STOP = new Set(["humans", "human", "female", "male", "adult", "adults", "aged", "middle aged", "aged, 80 and over", "young adult", "child", "children", "child, preschool", "adolescent", "adolescents", "infant", "animals", "women", "men", "elderly", "older adults", "review", "systematic review", "systematic reviews as topic", "scoping review", "umbrella review", "meta-analysis", "meta analysis", "meta-analysis as topic", "network meta-analysis", "randomized controlled trial", "randomised controlled trial", "randomized clinical trial", "randomized controlled trials as topic", "rct", "treatment outcome", "risk factors", "cross-sectional studies", "prospective studies", "retrospective studies", "cohort studies", "quality of life", "evidence-based medicine", "prevalence", "incidence", "epidemiology", "therapy", "treatment", "risk", "mortality", "outcome", "outcomes", "efficacy", "safety", "covid-19", "sars-cov-2", "china", "united states", "india", "double-blind method", "single-blind method", "administration, oral", "pain measurement", "surveys and questionnaires", "cattle", "mice", "rats", "time factors", "follow-up studies", "placebos", "dose-response relationship, drug", "research design", "reproducibility of results", "sensitivity and specificity", "drug therapy, combination", "combined modality therapy", "clinical trials as topic", "practice guidelines as topic", "health", "public health", "patients", "intervention", "interventions", "trial", "trials", "study", "evidence"]);
const API = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?';
const UA = { 'User-Agent': 'Evidara-matrix-feed/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = t => '"' + String(t).replace(/["()\[\]]/g, ' ').replace(/\s+/g, ' ').trim() + '"';
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function design(rec) {
  const pt = ((rec.pubTypeList && rec.pubTypeList.pubType) || []).join(' ').toLowerCase(), t = (rec.title || '').toLowerCase();
  if (/meta-analysis/.test(pt) || /meta-analy/.test(t)) return 'Meta-analysis';
  if (/systematic review/.test(pt) || /systematic review/.test(t)) return 'Systematic review';
  if (/randomi[sz]ed controlled trial/.test(pt) || /randomi[sz]ed/.test(t)) return 'RCT';
  return 'Study';
}
// Other parameters named in a study's title/abstract (terms of 5+ characters, whole-word).
function matchNodes(nodes, text, self) {
  const low = ' ' + text.toLowerCase() + ' ', out = [];
  for (const n of nodes) {
    if (n.id === self) continue;
    for (const t of n.terms || []) {
      const w = String(t).toLowerCase(); if (w.length < 5) continue;
      if (new RegExp('[^a-z0-9]' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^a-z0-9]').test(low)) { out.push(n.id); break; }
    }
    if (out.length >= 6) break;
  }
  return out;
}
function query(n, from, to) {
  const terms = (n.terms && n.terms.length ? n.terms : [n.label]).slice(0, 4).map(t => 'TITLE:' + q(t)).join(' OR ');
  const types = '(PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")';
  // Same rule as the worker: a MeSH heading (KW:) narrows conditions, except headings with a standalone "A" (KW: drops it).
  if (n.mesh && !/(^|[\s,])A($|[\s,])/.test(n.mesh)) return `KW:${q(n.mesh)} AND (${terms}) AND ${types} AND FIRST_PDATE:[${from} TO ${to}]`;
  const anc = [].concat(n.anchor || []);
  const a = anc.length ? ' AND (' + anc.map(x => (n.anchorField === 'TITLE' || n.d === 'OUT' ? 'TITLE:' : 'TITLE_ABS:') + q(x)).join(' OR ') + ')' : '';
  return `(${terms})${a} AND ${types} AND FIRST_PDATE:[${from} TO ${to}]`;
}
async function get(params, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + new URLSearchParams(params), { headers: UA, signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) return null;
    } catch { /* retry */ }
    await sleep(1500 * (i + 1));
  }
  return null;
}

async function sweepLens(lens) {
  const d = JSON.parse(readFileSync(join(DIR, lens + '.json'), 'utf8'));
  const nodes = (d.nodes || []).filter(n => n.d !== 'LIT');
  const to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - YEARS * 365.25 * 864e5).toISOString().slice(0, 10);
  const prev = existsSync(join(OUT, lens + '.json')) ? JSON.parse(readFileSync(join(OUT, lens + '.json'), 'utf8')) : null;
  const firstSeen = new Map((prev?.items || []).map(it => [it.id, it.seen]));
  const per = {}, items = new Map(), kw = new Map();
  // Words already covered by a parameter: suggestions must be new to the lens.
  const known = nodes.flatMap(n => [n.label, ...(n.terms || [])]).map(t => String(t).toLowerCase()).filter(t => t.length >= 4);
  const isKnown = t => known.some(k => k === t || (t.length >= 6 && k.includes(t)) || (k.length >= 6 && t.includes(k)));
  let i = 0, failed = 0;
  async function worker() {
    while (i < nodes.length) {
      const n = nodes[i++];
      const r = await get({ query: query(n, from, to), format: 'json', resultType: 'core', pageSize: String(PER_NODE), sort: 'CITED desc' });
      if (!r) { failed++; if (prev?.nodes?.[n.id]) per[n.id] = prev.nodes[n.id]; continue; }   // keep yesterday's on failure
      const recs = (r.resultList && r.resultList.result) || [];
      const hist = (prev?.nodes?.[n.id]?.hist || []).filter(x => x[0] !== to).concat([[to, r.hitCount || 0]]).slice(-HIST);
      per[n.id] = { n: r.hitCount || 0, top: [], hist };
      for (const rec of recs) {
        const id = rec.pmcid || (rec.pmid ? 'MED:' + rec.pmid : (rec.source || 'X') + ':' + rec.id);
        per[n.id].top.push(id);
        const terms = new Set([...((rec.keywordList && rec.keywordList.keyword) || []), ...(((rec.meshHeadingList && rec.meshHeadingList.meshHeading) || []).map(m => m.descriptorName))]
          .map(t => strip(t).toLowerCase()).filter(t => t.length >= 4 && t.length <= 60 && !STOP.has(t) && !/^\d/.test(t)));
        for (const t of terms) { const k = kw.get(t) || { n: 0, ids: new Set() }; if (!k.ids.has(id)) { k.ids.add(id); k.n++; } kw.set(t, k); }
        const it = items.get(id);
        if (it) { if (!it.links.includes(n.id)) it.links.unshift(n.id); continue; }
        items.set(id, {
          id, node: n.id, links: [n.id, ...matchNodes(nodes, strip(rec.title) + ' ' + strip(rec.abstractText), n.id)],
          title: strip(rec.title).slice(0, 400), journal: strip(rec.journalInfo?.journal?.title || '').slice(0, 200), year: String(rec.pubYear || ''),
          design: design(rec), doi: rec.doi || '', pmid: rec.pmid || '', pmcid: rec.pmcid || '', cited: rec.citedByCount || 0,
          seen: firstSeen.get(id) || to,
        });
      }
      await sleep(250);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  // Accumulate: keep earlier finds still inside the window (newest first, then most cited).
  // Every study found today stays; up to KEEP earlier ones ride along.
  const ord = (a, b) => (b.seen > a.seen) - (b.seen < a.seen) || b.cited - a.cited;
  const older = (prev?.items || []).filter(it => !items.has(it.id) && it.seen >= from && (!it.year || it.year >= from.slice(0, 4))).sort(ord).slice(0, KEEP);
  const list = [...items.values(), ...older].sort(ord);
  // Emerging terms: author keywords / MeSH headings that recur across today's reviews and trials but are not yet a
  // parameter of this lens. Found automatically and NOT reviewed: the page labels them that way.
  const suggest = [...kw.entries()].filter(([t, k]) => k.n >= 3 && !isKnown(t)).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, 14)
    .map(([t, k]) => ({ term: t, n: k.n, eg: [...k.ids].slice(0, 3) }));
  const out = { lens, built: new Date().toISOString(), window: [from, to], rule: 'systematic reviews, meta-analyses and RCTs; title terms (+ topic anchor); most-cited first', nodes: per, total: list.length, newToday: list.filter(x => !firstSeen.has(x.id)).length, failed, suggest, items: list };
  writeFileSync(join(OUT, lens + '.json'), JSON.stringify(out));
  return out;
}

mkdirSync(OUT, { recursive: true });
const want = process.argv.slice(2);
const lenses = (want.length ? want : readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)))
  .filter(l => { try { const d = JSON.parse(readFileSync(join(DIR, l + '.json'), 'utf8')); return Array.isArray(d.nodes) && d.nodes.length; } catch { return false; } });
const index = [];
for (const l of lenses) {
  const t = Date.now(), o = await sweepLens(l);
  const hits = Object.values(o.nodes).reduce((s, x) => s + (x.n || 0), 0);
  console.log(`${l.padEnd(12)} nodes ${Object.keys(o.nodes).length} studies ${o.total} new ${o.newToday} failed ${o.failed} matching ${hits} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
  index.push({ lens: l, built: o.built, studies: o.total, newToday: o.newToday, matching: hits });
}
// Change in matching studies for a parameter over ~7 days (needs history spanning at least 3 days).
function delta(hist) {
  if (!hist || hist.length < 2) return null;
  const [lastD, lastN] = hist[hist.length - 1], cut = new Date(Date.parse(lastD) - 7 * 864e5).toISOString().slice(0, 10);
  const base = hist.find(x => x[0] >= cut) || hist[0];
  if ((Date.parse(lastD) - Date.parse(base[0])) / 864e5 < 3) return null;
  return { from: base[0], d: lastN - base[1], n: lastN };
}
// Index + cross-lens blend, rebuilt from every lens file on disk so partial runs keep them current.
const all = readdirSync(OUT).filter(f => f.endsWith('.json') && f !== 'index.json' && f !== 'blend.json').map(f => { try { return JSON.parse(readFileSync(join(OUT, f), 'utf8')); } catch { return null; } }).filter(o => o && o.lens && o.items);
const label = {};
for (const o of all) { try { for (const n of JSON.parse(readFileSync(join(DIR, o.lens + '.json'), 'utf8')).nodes || []) label[o.lens + '/' + n.id] = n.label; } catch {} }
const old = existsSync(join(OUT, 'index.json')) ? JSON.parse(readFileSync(join(OUT, 'index.json'), 'utf8')) : { lenses: [] };
const idx = all.map(o => { const p = index.find(x => x.lens === o.lens) || old.lenses.find(x => x.lens === o.lens) || {};
  return { lens: o.lens, built: o.built, studies: o.total, newToday: o.newToday, matching: p.matching ?? Object.values(o.nodes).reduce((s, x) => s + (x.n || 0), 0), suggest: (o.suggest || []).length }; });
writeFileSync(join(OUT, 'index.json'), JSON.stringify({ built: new Date().toISOString(), lenses: idx }, null, 1));
const by = new Map(), today = new Date().toISOString().slice(0, 10), fresh = [], rising = [];
for (const o of all) {
  for (const it of o.items) {
    const b = by.get(it.id) || { id: it.id, title: it.title, journal: it.journal, year: it.year, design: it.design, doi: it.doi, pmid: it.pmid, pmcid: it.pmcid, cited: it.cited, seen: it.seen, lenses: [] };
    if (!b.lenses.some(l => l.lens === o.lens)) b.lenses.push({ lens: o.lens, nodes: it.links.slice(0, 4) });
    if (it.seen < b.seen) b.seen = it.seen;
    by.set(it.id, b);
  }
  for (const [id, x] of Object.entries(o.nodes)) { const dd = delta(x.hist); if (dd && dd.d > 0 && dd.n >= 10) rising.push({ lens: o.lens, node: id, label: label[o.lens + '/' + id] || id, ...dd, pct: Math.round(1000 * dd.d / Math.max(1, dd.n - dd.d)) / 10 }); }
}
const cross = [...by.values()].filter(b => b.lenses.length >= 2).sort((a, b) => b.lenses.length - a.lenses.length || b.cited - a.cited);
// Each lens also carries its own shared list (studies other lenses found too), so its page needs no extra fetch.
for (const o of all) {
  const shared = o.items.map(it => by.get(it.id)).filter(b => b && b.lenses.length >= 2).sort((a, b) => b.lenses.length - a.lenses.length || b.cited - a.cited).slice(0, 30)
    .map(b => ({ id: b.id, also: b.lenses.filter(l => l.lens !== o.lens).slice(0, 6) }));
  if (JSON.stringify(shared) !== JSON.stringify(o.shared || [])) { o.shared = shared; writeFileSync(join(OUT, o.lens + '.json'), JSON.stringify(o)); }
}
for (const b of by.values()) if (b.seen === today) fresh.push(b);
fresh.sort((a, b) => b.cited - a.cited);
rising.sort((a, b) => b.pct - a.pct || b.d - a.d);
writeFileSync(join(OUT, 'blend.json'), JSON.stringify({ built: new Date().toISOString(), lenses: all.length, unique: by.size,
  rule: 'Studies found by more than one lens sweep; newest finds across all lenses; parameters whose matching count grew most over ~7 days. Automatic, not graded.',
  cross: cross.slice(0, 240), crossTotal: cross.length, fresh: fresh.slice(0, 60), freshTotal: fresh.length, rising: rising.slice(0, 30) }));
console.log(`blend: ${all.length} lenses, ${by.size} unique studies, ${cross.length} shared by 2+ lenses, ${fresh.length} new today, ${rising.length} rising`);
