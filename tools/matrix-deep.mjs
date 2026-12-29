// Rolling depth map for every MATRIX lens -> data/matrix/feed/deep/<lens>.json
// Each run goes a little deeper, then saves its place:
//   seed    a batch of parameters not mapped yet (or mapped over 21 days ago): take the most-cited recent reviews and
//           trials for the parameter, count the index terms (author keywords + MeSH headings) they share, and keep the
//           recurring ones as level-1 subtopics.
//   expand  the next frontier of subtopics (shallowest and most-studied first): search Europe PMC for the subtopic
//           inside its parent parameter, store the true match count, example studies and its own recurring terms as
//           the next level, down to MAX_DEPTH.
//   link    the same topic under different parameters or lenses becomes an interconnection.
// Everything here is found automatically from indexing and is NOT graded; the page says so.
//   node tools/matrix-deep.mjs [lens ...]    env DEEP_SEED / DEEP_EXPAND = per-lens budget for this run
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data/matrix'), OUT = process.env.DEEP_OUT || join(DIR, 'feed/deep');
const SEED = +(process.env.DEEP_SEED || 12), EXPAND = +(process.env.DEEP_EXPAND || 36);
const MAX_DEPTH = 5, KIDS = [0, 8, 5, 4, 3, 3], MAX_TOPICS = 3000, LEAF = 4, ROUND = 12, RESEED_DAYS = 21, YEARS = 10, CONC = 3, PAGE = 25;
const API = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?';
const UA = { 'User-Agent': 'Evidara-matrix-deep/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = t => '"' + String(t).replace(/["()\[\]]/g, ' ').replace(/\s+/g, ' ').trim() + '"';
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['humans', 'human', 'female', 'male', 'adult', 'adults', 'aged', 'middle aged', 'aged, 80 and over', 'young adult', 'child', 'children', 'child, preschool', 'adolescent', 'adolescents', 'infant', 'animals', 'women', 'men', 'elderly', 'older adults', 'review', 'systematic review', 'systematic reviews as topic', 'scoping review', 'umbrella review', 'meta-analysis', 'meta analysis', 'meta-analysis as topic', 'network meta-analysis', 'randomized controlled trial', 'randomised controlled trial', 'randomized clinical trial', 'randomized controlled trials as topic', 'rct', 'treatment outcome', 'risk factors', 'cross-sectional studies', 'prospective studies', 'retrospective studies', 'cohort studies', 'quality of life', 'evidence-based medicine', 'prevalence', 'incidence', 'epidemiology', 'therapy', 'treatment', 'risk', 'mortality', 'outcome', 'outcomes', 'efficacy', 'safety', 'covid-19', 'sars-cov-2', 'china', 'united states', 'india', 'double-blind method', 'single-blind method', 'administration, oral', 'surveys and questionnaires', 'cattle', 'mice', 'rats', 'time factors', 'follow-up studies', 'placebos', 'dose-response relationship, drug', 'research design', 'reproducibility of results', 'sensitivity and specificity', 'drug therapy, combination', 'combined modality therapy', 'clinical trials as topic', 'practice guidelines as topic', 'health', 'public health', 'patients', 'intervention', 'interventions', 'trial', 'trials', 'study', 'evidence', 'pregnancy', 'infant, newborn', 'severity of illness index', 'odds ratio', 'risk assessment', 'longitudinal studies', 'case-control studies', 'retrospective study', 'prognosis', 'age factors', 'sex factors', 'treatment efficacy', 'clinical trial', 'systematic literature review', 'grade', 'publication bias', 'heterogeneity']);
// MeSH inverts some headings ("rhinitis, allergic"): read them the natural way for display, matching and search.
const natural = t => { const m = /^([^,]+), ([^,]+)$/.exec(t); return m && !/\d/.test(t) ? m[2] + ' ' + m[1] : t; };
const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

function design(rec) {
  const pt = ((rec.pubTypeList && rec.pubTypeList.pubType) || []).join(' ').toLowerCase(), t = (rec.title || '').toLowerCase();
  if (/meta-analysis/.test(pt) || /meta-analy/.test(t)) return 'Meta-analysis';
  if (/systematic review/.test(pt) || /systematic review/.test(t)) return 'Systematic review';
  if (/randomi[sz]ed controlled trial/.test(pt) || /randomi[sz]ed/.test(t)) return 'RCT';
  return 'Study';
}
// Wider than the feed rule (title or abstract, any review or trial, 10 years): depth needs a broad literature to map.
function baseQuery(n, from, to) {
  const terms = (n.terms && n.terms.length ? n.terms : [n.label]).slice(0, 4).map(t => 'TITLE_ABS:' + q(t)).join(' OR ');
  const types = '(PUB_TYPE:"review" OR PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")';
  if (n.mesh && !/(^|[\s,])A($|[\s,])/.test(n.mesh)) return `KW:${q(n.mesh)} AND (${terms}) AND ${types} AND FIRST_PDATE:[${from} TO ${to}]`;
  const anc = [].concat(n.anchor || []);
  const a = anc.length ? ' AND (' + anc.map(x => 'TITLE_ABS:' + q(x)).join(' OR ') + ')' : '';
  return `(${terms})${a} AND ${types} AND FIRST_PDATE:[${from} TO ${to}]`;
}
// Fallbacks for parameters whose exact phrase finds almost nothing (a specific finding such as "omalizumab food
// allergy"): mode 1 needs every important word of a term (any order, no lens anchor); mode 2 every word of the label.
const WSTOP = new Set('the and for with from into over under after before during within without among between via per of in on at to by or vs versus all any one two 2 3 6'.split(' '));
const words = t => String(t).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !WSTOP.has(w)).slice(0, 5);
function rootQuery(n, mode, from, to) {
  if (!mode) return baseQuery(n, from, to);
  const types = '(PUB_TYPE:"review" OR PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")';
  const src = mode === 1 ? (n.terms && n.terms.length ? n.terms : [n.label]).slice(0, 4) : [n.label];
  const parts = src.map(words).filter(w => w.length).map(w => '(' + w.map(x => 'TITLE_ABS:' + q(x)).join(' AND ') + ')');
  return parts.length ? `(${parts.join(' OR ')}) AND ${types} AND FIRST_PDATE:[${from} TO ${to}]` : baseQuery(n, from, to);
}
async function get(params, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + new URLSearchParams(params), { headers: UA, signal: AbortSignal.timeout(45000) });
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) return null;
    } catch { /* retry */ }
    await sleep(1500 * (i + 1));
  }
  return null;
}
const termsOf = rec => new Set([...((rec.keywordList && rec.keywordList.keyword) || []), ...(((rec.meshHeadingList && rec.meshHeadingList.meshHeading) || []).map(m => m.descriptorName))]
  .map(t => strip(t).toLowerCase()).filter(t => t.length >= 4 && t.length <= 60 && !STOP.has(t) && !/^\d/.test(t)));
const study = rec => ({ id: rec.pmcid || (rec.pmid ? 'MED:' + rec.pmid : (rec.source || 'X') + ':' + rec.id), title: strip(rec.title).slice(0, 120), year: String(rec.pubYear || ''), design: design(rec), cited: rec.citedByCount || 0 });

// Recurring terms across a result page, minus anything that is the parameter itself or an ancestor.
function recurring(recs, exclude, k) {
  const cnt = new Map();
  for (const rec of recs) for (const t of termsOf(rec)) { const key = natural(t); if (exclude(key)) continue; const c = cnt.get(key) || { raw: t, n: 0, ex: [] }; c.n++; if (c.ex.length < 1) c.ex.push(study(rec)); cnt.set(key, c); }
  return [...cnt.entries()].filter(([, c]) => c.n >= 2).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, k);
}

async function deepLens(lens) {
  const L = JSON.parse(readFileSync(join(DIR, lens + '.json'), 'utf8'));
  const nodes = (L.nodes || []).filter(n => n.d !== 'LIT'), byId = Object.fromEntries(nodes.map(n => [n.id, n]));
  const file = join(OUT, lens + '.json');
  const S = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { lens, topics: {}, roots: {} };
  // Short topic ids (base 36) instead of path keys: the paths repeated in every parent/kids reference doubled the file.
  S.seq ??= 0;
  if (Object.keys(S.topics).some(k => k.includes('/'))) {
    const map = new Map(Object.keys(S.topics).map(k => [k, (++S.seq).toString(36)]));
    const T = {};
    for (const [k, t] of Object.entries(S.topics)) T[map.get(k)] = { ...t, parent: t.parent ? map.get(t.parent) ?? null : null, kids: t.kids ? t.kids.map(x => map.get(x)).filter(Boolean) : undefined };
    S.topics = T;
    for (const r of Object.values(S.roots)) r.kids = (r.kids || []).map(x => map.get(x)).filter(Boolean);
  }
  // Near the cap, drop the weakest unsearched leaves (level 2+, fewest of the top studies) to make room for depth.
  { const cap0 = Math.max(MAX_TOPICS, nodes.length * 20), all = Object.entries(S.topics);
    if (all.length > cap0 * 0.9) {
      const drop = all.filter(([, t]) => !t.at && t.depth >= 2 && !(t.kids || []).length).sort((a, b) => a[1].seen - b[1].seen || b[1].depth - a[1].depth).slice(0, Math.round(cap0 * 0.2)).map(([k]) => k);
      const gone = new Set(drop);
      for (const k of drop) delete S.topics[k];
      for (const t of Object.values(S.topics)) if (t.kids) t.kids = t.kids.filter(k => !gone.has(k));
      S.pruned = (S.pruned || 0) + drop.length;
    } }
  const kidKey = new Map(Object.entries(S.topics).map(([k, t]) => [(t.parent || t.node) + '|' + t.label, k]));
  const today = new Date().toISOString().slice(0, 10), to = today, from = new Date(Date.now() - YEARS * 365.25 * 864e5).toISOString().slice(0, 10);
  const own = n => [n.label, ...(n.terms || []), n.mesh || ''].map(t => natural(String(t).toLowerCase())).filter(t => t.length >= 4);
  const clash = (key, words) => words.some(w => w === key || (w.length >= 6 && key.includes(w)) || (key.length >= 6 && w.includes(key)));
  let jobs = [];
  // Seed: parameters never mapped first, then the stalest.
  const seedable = nodes.filter(n => !S.roots[n.id] || (S.roots[n.id].n < 10 && S.roots[n.id].mode == null) || (Date.parse(today) - Date.parse(S.roots[n.id].at)) / 864e5 > RESEED_DAYS)
    .sort((a, b) => (S.roots[a.id] ? 1 : 0) - (S.roots[b.id] ? 1 : 0) || String(S.roots[a.id]?.at || '').localeCompare(String(S.roots[b.id]?.at || '')));
  // Big lenses: a seed budget, topic cap and first-level width that scale with their size.
  const big = nodes.length > 100, cap = Math.max(MAX_TOPICS, nodes.length * 20), k1 = big ? 6 : KIDS[1], KW = big ? [0, 6, 3, 3, 2, 2] : KIDS;
  for (const n of seedable.slice(0, Math.max(SEED, big ? Math.ceil(nodes.length / 3) : 0))) jobs.push({ kind: 'seed', n });
  let i = 0, ok = 0, failed = 0, total = 0;
  const addKids = (parentKey, node, depth, list, ancestors) => {
    const kids = [];
    for (const [label, c] of list) {
      if (Object.keys(S.topics).length >= cap) break;
      if (ancestors.includes(label)) continue;
      const pk = (parentKey || node) + '|' + label;
      let key = kidKey.get(pk);
      if (!key) { key = (++S.seq).toString(36); kidKey.set(pk, key); S.topics[key] = { node, depth, label, raw: c.raw, seen: c.n, ex: c.ex, parent: parentKey || null }; }
      else { S.topics[key].seen = c.n; if (!S.topics[key].at) S.topics[key].ex = c.ex; }
      kids.push(key);
    }
    return kids;
  };
  const pathLabels = key => { const out = []; let t = S.topics[key]; while (t) { out.push(t.label); t = t.parent ? S.topics[t.parent] : null; } return out; };
  async function worker() {
    while (i < jobs.length) {
      const j = jobs[i++];
      if (j.kind === 'seed') {
        const n = j.n;
        let r = null, mode = 0;
        for (let m = 0; m <= 2; m++) {
          const x = await get({ query: rootQuery(n, m, from, to), format: 'json', resultType: 'core', pageSize: String(PAGE), sort: 'CITED desc' });
          if (x && (!r || (x.hitCount || 0) > (r.hitCount || 0))) { r = x; mode = m; }
          if (r && (r.hitCount || 0) >= 10) break;
        }
        if (!r) { failed++; continue; }
        const words = own(n), recs = (r.resultList && r.resultList.result) || [];
        const old = S.roots[n.id]?.kids || [];
        S.roots[n.id] = { at: today, n: r.hitCount || 0, mode, kids: addKids(null, n.id, 1, recurring(recs, k => clash(k, words), k1), []) };
        for (const k of old) if (!S.roots[n.id].kids.includes(k)) S.roots[n.id].kids.push(k);   // keep earlier branches
        ok++;
      } else {
        const t = S.topics[j.key], n = byId[t.node], words = own(n), anc = pathLabels(j.key);
        // A topic appears once per parameter, so deeper levels must bring new, narrower terms.
        const used = new Set(Object.values(S.topics).filter(x => x.node === t.node).map(x => x.label));
        // Nested: the search keeps every topic on the path, so a level can only narrow the one above it.
        const path = []; for (let k = j.key; k; k = S.topics[k]?.parent) path.push(S.topics[k]);
        const tq = `(${rootQuery(n, S.roots[t.node]?.mode || 0, from, to)})` + path.map(x => ` AND (TITLE_ABS:${q(x.label)} OR KW:${q(x.raw)})`).join('');
        const r = await get({ query: tq, format: 'json', resultType: 'core', pageSize: String(PAGE), sort: 'CITED desc' });
        if (!r) { failed++; continue; }
        const recs = (r.resultList && r.resultList.result) || [];
        t.n = r.hitCount || 0; t.at = today; t.top = recs.slice(0, 3).map(study);
        if (t.depth < MAX_DEPTH && t.n >= LEAF) t.kids = addKids(j.key, t.node, t.depth + 1, recurring(recs, k => clash(k, words) || anc.some(a => clash(k, [a])) || used.has(k), KW[t.depth + 1]), anc);
        // Already-expanded children of a topic are not re-queued; a topic with too few studies simply stays a leaf.
        ok++;
      }
      await sleep(300);
    }
  }
  total += jobs.length; await Promise.all(Array.from({ length: CONC }, worker));
  // Expansion in rounds, so one run can go several levels down. In each round half the picks widen the shallowest
  // level and half follow the best-studied branches straight down (a child of a topic with many studies outranks one
  // of a thin topic), so every lens gains depth on every run, not only width.
  const parentN = t => (t.parent ? S.topics[t.parent]?.n : S.roots[t.node]?.n) || 0;
  // Big lenses get a bigger budget (about one expansion per parameter), so they deepen at the pace of small ones.
  for (let left = Math.max(EXPAND, Math.min(nodes.length, 3 * EXPAND)); left > 0;) {
    const open = Object.entries(S.topics).filter(([, t]) => !t.at && t.depth <= MAX_DEPTH && byId[t.node]);
    if (!open.length) break;
    const wide = [...open].sort((a, b) => a[1].depth - b[1].depth || b[1].seen - a[1].seen);
    // Depth picks take turns across parameters, so every parameter deepens, not one.
    const byNode = new Map();
    for (const e of [...open].sort((a, b) => b[1].depth - a[1].depth || parentN(b[1]) * b[1].seen - parentN(a[1]) * a[1].seen)) { const l = byNode.get(e[1].node) || []; l.push(e); byNode.set(e[1].node, l); }
    // Lagging parameters first (least depth searched so far), each offering its deepest, best-studied open branch.
    const reached = new Map(); for (const t of Object.values(S.topics)) if (t.at) reached.set(t.node, Math.max(reached.get(t.node) || 0, t.depth));
    const lanes = [...byNode.values()].sort((a, b) => (reached.get(a[0][1].node) || 0) - (reached.get(b[0][1].node) || 0) || parentN(b[0][1]) * b[0][1].seen - parentN(a[0][1]) * a[0][1].seen), deep = [];
    for (let r = 0; deep.length < open.length; r++) { let any = false; for (const l of lanes) if (l[r]) { deep.push(l[r]); any = true; } if (!any) break; }
    const want = Math.min(ROUND, left, open.length), pick = new Set();
    for (let w = 0, d = 0; pick.size < want && (d < deep.length || w < wide.length);) {
      for (let r = big ? 3 : 1; r > 0; r--) { while (d < deep.length && pick.has(deep[d][0])) d++; if (d < deep.length && pick.size < want) pick.add(deep[d++][0]); }   // big lenses: 3 deep picks per wide one
      while (w < wide.length && pick.has(wide[w][0])) w++; if (w < wide.length && pick.size < want) pick.add(wide[w++][0]);
    }
    jobs = [...pick].map(key => ({ kind: 'expand', key })); i = 0; left -= jobs.length;
    total += jobs.length; await Promise.all(Array.from({ length: CONC }, worker));
  }
  S.lens = lens; S.built = new Date().toISOString();
  S.rule = 'Subtopics are index terms (author keywords and MeSH headings) that recur across the most-cited reviews and trials of the last 10 years for a parameter; each deeper level is searched inside the whole path above it. Counts are Europe PMC matches. Found automatically, not graded.';
  const ts = Object.values(S.topics);
  S.stats = { params: Object.keys(S.roots).length, of: nodes.length, topics: ts.length, expanded: ts.filter(t => t.at).length, depth: ts.reduce((m, t) => Math.max(m, t.at ? t.depth : t.depth - 1), 0) };
  return { S, ok, failed, jobs: total };
}

mkdirSync(OUT, { recursive: true });
const want = process.argv.slice(2);
const lenses = (want.length ? want : readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)))
  .filter(l => { try { const d = JSON.parse(readFileSync(join(DIR, l + '.json'), 'utf8')); return Array.isArray(d.nodes) && d.nodes.length && !d.metric; } catch { return false; } });
const maps = {};
// Start at a different lens each day: if a run is cut short (time limit), the same lenses are not always the ones left.
const day = Math.floor(Date.now() / 864e5), rot = lenses.length ? day % lenses.length : 0;
for (const l of [...lenses.slice(rot), ...lenses.slice(0, rot)]) {
  const t = Date.now(), { S, ok, failed, jobs } = await deepLens(l);
  maps[l] = S; writeFileSync(join(OUT, l + '.json'), JSON.stringify(S));   // saved now, so a cut-short run keeps its work
  console.log(`${l.padEnd(12)} jobs ${jobs} ok ${ok} failed ${failed} · params ${S.stats.params}/${S.stats.of} topics ${S.stats.topics} expanded ${S.stats.expanded} depth ${S.stats.depth} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
}
if (process.env.DEEP_NOLINK) process.exit(0);   // parallel passes: link once at the end, never from several processes
// Interconnections: the same topic label anywhere else, in this lens (another parameter) or another lens.
for (const f of readdirSync(OUT).filter(f => f.endsWith('.json') && f !== 'index.json')) { const l = f.slice(0, -5); if (!maps[l]) try { maps[l] = JSON.parse(readFileSync(join(OUT, f), 'utf8')); } catch {} }
const where = new Map();
for (const [l, S] of Object.entries(maps)) for (const [key, t] of Object.entries(S.topics || {})) { const a = where.get(t.label) || []; a.push({ lens: l, node: t.node, key }); where.set(t.label, a); }
const index = [];
for (const [l, S] of Object.entries(maps)) {
  let links = 0;
  for (const [key, t] of Object.entries(S.topics || {})) {
    const seen = new Set([l + '/' + t.node]);
    t.also = (where.get(t.label) || []).filter(x => { const k = x.lens + '/' + x.node; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5).map(x => ({ lens: x.lens, node: x.node }));
    if (t.at) delete t.ex;   // searched topics carry their own top studies
    else if (t.depth > 1) { delete t.ex; t.also = t.also.slice(0, 3); }   // not searched yet: a label, a count, a few links
    links += t.also.length;
  }
  // Hubs: topics that sit under the most parameters of this lens.
  const hub = new Map();
  for (const t of Object.values(S.topics || {})) { const s = hub.get(t.label) || new Set(); s.add(t.node); hub.set(t.label, s); }
  S.hubs = [...hub.entries()].filter(([, s]) => s.size >= 2).sort((a, b) => b[1].size - a[1].size).slice(0, 20).map(([label, s]) => ({ label, nodes: [...s].slice(0, 12) }));
  S.stats = { ...(S.stats || {}), links };
  writeFileSync(join(OUT, l + '.json'), JSON.stringify(S));
  // A few-KB summary for the lens panel (stats, deepest chains, hubs): the page opens without fetching the full map,
  // which loads only when a parameter is opened.
  const T = S.topics || {}, ends = Object.entries(T).filter(([, t]) => t.at && t.depth >= 3 && !(t.kids || []).some(k => T[k]?.at));
  const seenNode = new Map();
  const chains = ends.sort((a, b) => b[1].depth - a[1].depth || (b[1].n || 0) - (a[1].n || 0)).filter(([, t]) => { const c = seenNode.get(t.node) || 0; seenNode.set(t.node, c + 1); return c < 1; }).slice(0, 8)
    .map(([key]) => { const out = []; for (let k = key; k; k = T[k]?.parent) out.unshift({ label: T[k].label, n: T[k].n ?? null, node: T[k].node }); return out; });
  mkdirSync(join(OUT, 'sum'), { recursive: true });
  writeFileSync(join(OUT, 'sum', l + '.json'), JSON.stringify({ lens: l, built: S.built, stats: S.stats, hubs: S.hubs, chains }));
  index.push({ lens: l, built: S.built, ...S.stats });
}
writeFileSync(join(OUT, 'index.json'), JSON.stringify({ built: new Date().toISOString(), lenses: index }, null, 1));
const sum = k => index.reduce((s, x) => s + (x[k] || 0), 0);
console.log(`deep: ${index.length} lenses · ${sum('topics')} topics · ${sum('expanded')} expanded · ${sum('links')} interconnections · max depth ${Math.max(0, ...index.map(x => x.depth || 0))}`);
