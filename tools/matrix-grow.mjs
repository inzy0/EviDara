// Growing areas for every MATRIX lens, twice a day, from the open literature.
//
// The sweep (matrix-feed.mjs) notices index terms (MeSH headings and author keywords) that keep turning up in a lens's
// newest reviews and trials but are not one of its parameters. On its own it forgets them at the next run. This step
// keeps them:
//   watch   every such term, with how many separate sweeps have seen it;
//   areas   a term seen in 2+ sweeps becomes an area of the lens. Each area is searched on Europe PMC every run
//           (systematic reviews, meta-analyses and RCTs of the last 5 years, most-cited first): count, history, top
//           studies, the lens parameters those studies name, and the other lenses whose parameters they name.
//   bridges an area that grows in 2+ lenses, or whose top studies are shared between lenses, ties those lenses together.
// Areas are found automatically and are NOT reviewed or graded: the page labels them that way, and the hand-built
// parameters and their grades are never touched.
//
//   feed/grow/<lens>.json   watch list + areas of one lens
//   feed/grow/index.json    every area across Evidara, counts per lens, and the bridges between lenses
//
// Usage: node tools/matrix-grow.mjs [lens ...]   (run after matrix-feed.mjs; needs its feed/<lens>.json)
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MX = join(ROOT, 'data/matrix'), FEED = join(MX, 'feed'), OUT = join(FEED, 'grow');
const PROMOTE_RUNS = 2, NEW_PER_RUN = 4, MAX_AREAS = 80, REFRESH_PER_RUN = 12, WATCH_KEEP = 300, HIST = 120, PER_AREA = 6, CONC = 3, YEARS = 5;
const API = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?';
const UA = { 'User-Agent': 'Evidara-matrix-grow/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = p => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const write = (p, o) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(o)); };
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const q = t => '"' + String(t).replace(/["()\[\]]/g, ' ').replace(/\s+/g, ' ').trim() + '"';
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
// "accidents, traffic" -> "Traffic accidents" (MeSH inverted headings read naturally on the page)
const nice = t => { const m = /^([^,]+),\s*([^,]+)$/.exec(t); const s = m && !/\band\b/.test(t) ? `${m[2]} ${m[1]}` : t; return s.charAt(0).toUpperCase() + s.slice(1); };
const now = new Date(), to = now.toISOString().slice(0, 10), from = new Date(now.getTime() - YEARS * 365.25 * 864e5).toISOString().slice(0, 10);
const TYPES = '(PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")';

function design(rec) {
  const pt = ((rec.pubTypeList && rec.pubTypeList.pubType) || []).join(' ').toLowerCase(), t = (rec.title || '').toLowerCase();
  if (/meta-analysis/.test(pt) || /meta-analy/.test(t)) return 'Meta-analysis';
  if (/systematic review/.test(pt) || /systematic review/.test(t)) return 'Systematic review';
  if (/randomi[sz]ed controlled trial/.test(pt) || /randomi[sz]ed/.test(t)) return 'RCT';
  return 'Study';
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

const SEED = process.argv.includes('--seed');   // one-time: also count the suggestions of the last sweeps in git history
const want = process.argv.slice(2).filter(a => !a.startsWith('--'));
const revs = SEED ? execFileSync('git', ['log', '--format=%H', '-n', '8', '--', 'data/matrix/feed/index.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean).slice(1) : [];
const past = (lens, rev) => { try { return JSON.parse(execFileSync('git', ['show', rev + ':data/matrix/feed/' + lens + '.json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; } };
const lenses = readdirSync(MX).filter(f => f.endsWith('.json') && f !== 'index.json').map(f => f.slice(0, -5))
  .filter(l => read(join(MX, l + '.json'))?.nodes && existsSync(join(FEED, l + '.json')));
const run = want.length ? lenses.filter(l => want.includes(l)) : lenses;

// Every parameter term of every lens (5+ characters), for naming the parameters a study touches.
const DEF = Object.fromEntries(lenses.map(l => [l, read(join(MX, l + '.json'))]));
const termIndex = [];
for (const l of lenses) for (const n of (DEF[l].nodes || []).filter(n => n.d !== 'LIT'))
  for (const t of new Set([n.label, ...(n.terms || [])].map(x => String(x || '').toLowerCase()).filter(x => x.length >= 5 && x.length <= 60)))
    termIndex.push({ lens: l, node: n.id, re: new RegExp('[^a-z0-9]' + esc(t) + '[^a-z0-9]') });
const touches = text => { const low = ' ' + text.toLowerCase() + ' ', hit = new Map(); for (const x of termIndex) if (!hit.has(x.lens + '/' + x.node) && x.re.test(low)) hit.set(x.lens + '/' + x.node, x); return [...hit.values()]; };

async function growLens(lens) {
  const def = DEF[lens], feed = read(join(FEED, lens + '.json'));
  const st = read(join(OUT, lens + '.json')) || { lens, watch: {}, areas: [] };
  const known = (def.nodes || []).flatMap(n => [n.label, ...(n.terms || [])]).map(t => String(t).toLowerCase()).filter(t => t.length >= 4);
  const isKnown = t => known.some(k => k === t || (t.length >= 6 && k.includes(t)) || (k.length >= 6 && t.includes(k)));
  // 1. watch: each sweep that saw a term counts once
  const sweeps = [...revs.map(r => past(lens, r)).filter(Boolean).reverse(), feed];
  for (const sw of sweeps) for (const s of sw.suggest || []) {
    const runKey = sw.built || to;
    const t = String(s.term || '').toLowerCase().trim(); if (!t || isKnown(t)) continue;
    const w = st.watch[t] || { first: to, runs: 0, n: 0 };
    if (w.lastRun !== runKey) { w.runs++; w.lastRun = runKey; }
    w.last = to; w.n = Math.max(w.n, s.n || 0); w.eg = (s.eg || []).slice(0, 3);
    st.watch[t] = w;
  }
  // 2. promote: seen in enough separate sweeps, not yet an area, a few per run so growth stays steady
  const have = new Set(st.areas.map(a => a.term));
  const ready = Object.entries(st.watch).filter(([t, w]) => w.runs >= PROMOTE_RUNS && !have.has(t) && !isKnown(t))
    .sort((a, b) => b[1].runs - a[1].runs || b[1].n - a[1].n).slice(0, Math.max(0, Math.min(NEW_PER_RUN, MAX_AREAS - st.areas.length)));
  for (const [t, w] of ready) st.areas.push({ id: slug(t), term: t, label: nice(t), added: to, from: 'recurring index term in this lens\'s newest reviews and trials', runs: w.runs, n: null, hist: [], top: [], nodes: [], lenses: [] });
  // drop watch entries not seen for 60 days, keep the list bounded
  const cutoff = new Date(now.getTime() - 60 * 864e5).toISOString().slice(0, 10);
  st.watch = Object.fromEntries(Object.entries(st.watch).filter(([t, w]) => w.last >= cutoff && !st.areas.some(a => a.term === t)).sort((a, b) => b[1].runs - a[1].runs || b[1].n - a[1].n).slice(0, WATCH_KEEP));
  // 3. refresh: new areas first, then the least recently searched
  const queue = st.areas.slice().sort((a, b) => (a.checked || '') < (b.checked || '') ? -1 : 1).slice(0, REFRESH_PER_RUN);
  let i = 0, failed = 0;
  async function worker() {
    while (i < queue.length) {
      const a = queue[i++];
      const r = await get({ query: `(TITLE_ABS:${q(a.term)} OR KW:${q(a.term)}) AND ${TYPES} AND FIRST_PDATE:[${from} TO ${to}]`, format: 'json', resultType: 'core', pageSize: String(PER_AREA), sort: 'CITED desc' });
      if (!r) { failed++; continue; }
      const recs = (r.resultList && r.resultList.result) || [];
      a.n = r.hitCount || 0; a.checked = to;
      a.hist = (a.hist || []).filter(x => x[0] !== to).concat([[to, a.n]]).slice(-HIST);
      a.top = recs.map(rec => ({ id: rec.pmcid || (rec.pmid ? 'MED:' + rec.pmid : (rec.source || 'X') + ':' + rec.id), title: strip(rec.title).slice(0, 300), year: String(rec.pubYear || ''), design: design(rec),
        doi: rec.doi || '', pmid: rec.pmid || '', pmcid: rec.pmcid || '', cited: rec.citedByCount || 0 }));
      const nodeHits = new Map(), lensHits = new Map();
      for (const rec of recs) for (const x of touches(strip(rec.title) + ' ' + strip(rec.abstractText))) {
        if (x.lens === lens) nodeHits.set(x.node, (nodeHits.get(x.node) || 0) + 1);
        else { const k = x.lens + '/' + x.node; lensHits.set(k, (lensHits.get(k) || 0) + 1); }
      }
      a.nodes = [...nodeHits.entries()].sort((p, r2) => r2[1] - p[1]).slice(0, 8).map(([node, n]) => ({ node, n }));
      a.lenses = [...lensHits.entries()].sort((p, r2) => r2[1] - p[1]).slice(0, 10).map(([k, n]) => { const [l, node] = k.split('/'); return { lens: l, node, n }; });
      await sleep(250);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  // an area with no matching reviews or trials at all after being searched is dropped (it was noise)
  st.areas = st.areas.filter(a => a.n == null || a.n > 0);
  const trend = a => { const hh = a.hist || []; if (hh.length < 2) return 0; const old = hh.find(x => x[0] >= new Date(now.getTime() - 7 * 864e5).toISOString().slice(0, 10)) || hh[0]; return a.n - old[1]; };
  for (const a of st.areas) a.week = trend(a);
  st.areas.sort((a, b) => (b.n || 0) - (a.n || 0));
  Object.assign(st, { lens, built: now.toISOString(), window: [from, to], failed,
    rule: 'Index terms that recur in this lens\'s newest reviews and trials across 2+ sweeps become areas; each is searched twice a day on Europe PMC (systematic reviews, meta-analyses and RCTs, last 5 years). Automatic, not reviewed or graded.' });
  write(join(OUT, lens + '.json'), st);
  return { lens, areas: st.areas.length, added: ready.length, watching: Object.keys(st.watch).length, failed };
}

const log = [];
for (const l of run) { try { log.push(await growLens(l)); } catch (e) { console.error('grow', l, e.message); } }
for (const x of log) if (x.added || x.failed) console.log(`${x.lens}: ${x.areas} areas (+${x.added}), watching ${x.watching}${x.failed ? ', ' + x.failed + ' searches failed' : ''}`);

// Index + bridges, rebuilt from every lens file on disk
const all = lenses.map(l => read(join(OUT, l + '.json'))).filter(Boolean);
const byTerm = new Map(), byStudy = new Map();
for (const s of all) for (const a of s.areas) {
  const t = byTerm.get(a.term) || { term: a.term, label: a.label, lenses: [] }; t.lenses.push({ lens: s.lens, n: a.n }); byTerm.set(a.term, t);
  for (const it of a.top || []) { const b = byStudy.get(it.id) || new Set(); b.add(s.lens + '|' + a.id); byStudy.set(it.id, b); }
}
const pair = new Map();
const bump = (x, y, why) => { if (x === y) return; const k = [x, y].sort().join('~'); const p = pair.get(k) || { a: k.split('~')[0], b: k.split('~')[1], terms: new Set(), studies: 0, params: 0 }; why(p); pair.set(k, p); };
for (const t of byTerm.values()) for (let i = 0; i < t.lenses.length; i++) for (let j = i + 1; j < t.lenses.length; j++) bump(t.lenses[i].lens, t.lenses[j].lens, p => p.terms.add(t.label));
for (const set of byStudy.values()) { const ls = [...new Set([...set].map(x => x.split('|')[0]))]; for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) bump(ls[i], ls[j], p => p.studies++); }
for (const s of all) for (const a of s.areas) for (const x of a.lenses || []) bump(s.lens, x.lens, p => p.params++);
const bridges = [...pair.values()].map(p => ({ a: p.a, b: p.b, terms: [...p.terms].slice(0, 8), studies: p.studies, params: p.params, w: p.terms.size * 3 + p.studies * 2 + p.params }))
  .filter(p => p.w >= 2).sort((x, y) => y.w - x.w).slice(0, 300);
const shared = [...byTerm.values()].filter(t => t.lenses.length >= 2).sort((x, y) => y.lenses.length - x.lenses.length).slice(0, 80);
const newest = all.flatMap(s => s.areas.map(a => ({ lens: s.lens, id: a.id, label: a.label, added: a.added, n: a.n }))).sort((x, y) => (y.added > x.added) - (y.added < x.added) || (y.n || 0) - (x.n || 0)).slice(0, 40);
const rising = all.flatMap(s => s.areas.filter(a => a.week > 0).map(a => ({ lens: s.lens, id: a.id, label: a.label, n: a.n, week: a.week }))).sort((x, y) => y.week - x.week).slice(0, 30);
write(join(OUT, 'index.json'), { built: now.toISOString(), lenses: all.map(s => ({ lens: s.lens, areas: s.areas.length, watching: Object.keys(s.watch || {}).length })),
  total: all.reduce((n, s) => n + s.areas.length, 0), newest, rising, shared, bridges,
  rule: 'Areas grow automatically from recurring index terms in each lens\'s newest reviews and trials; bridges tie lenses that grow the same area, share top studies, or whose area studies name each other\'s parameters. Automatic, not graded.' });
console.log(`grow: ${all.length} lenses, ${all.reduce((n, s) => n + s.areas.length, 0)} areas, ${shared.length} shared areas, ${bridges.length} bridges`);
