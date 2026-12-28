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
const PER_NODE = 5, CONC = 3, YEARS = 5;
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
  const per = {}, items = new Map();
  let i = 0, failed = 0;
  async function worker() {
    while (i < nodes.length) {
      const n = nodes[i++];
      const r = await get({ query: query(n, from, to), format: 'json', resultType: 'core', pageSize: String(PER_NODE), sort: 'CITED desc' });
      if (!r) { failed++; if (prev?.nodes?.[n.id]) per[n.id] = prev.nodes[n.id]; continue; }   // keep yesterday's on failure
      const recs = (r.resultList && r.resultList.result) || [];
      per[n.id] = { n: r.hitCount || 0, top: [] };
      for (const rec of recs) {
        const id = rec.pmcid || (rec.pmid ? 'MED:' + rec.pmid : (rec.source || 'X') + ':' + rec.id);
        per[n.id].top.push(id);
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
  const list = [...items.values()].sort((a, b) => (b.seen > a.seen) - (b.seen < a.seen) || b.cited - a.cited);
  const out = { lens, built: new Date().toISOString(), window: [from, to], rule: 'systematic reviews, meta-analyses and RCTs; title terms (+ topic anchor); most-cited first', nodes: per, total: list.length, newToday: list.filter(x => !firstSeen.has(x.id)).length, failed, items: list };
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
if (!want.length) writeFileSync(join(OUT, 'index.json'), JSON.stringify({ built: new Date().toISOString(), lenses: index }, null, 1));
