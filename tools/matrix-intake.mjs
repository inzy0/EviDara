// More databases for every MATRIX lens parameter, refreshed on a rolling schedule:
//   trials  ClinicalTrials.gov API v2 (NLM, public): trials under way (recruiting, active, not yet recruiting):
//           total count and the newest few, written to data/matrix/feed/trials/<lens>.json
//   trend   OpenAlex (CC0): papers per publication year over the last 11 years, written to feed/trend/<lens>.json.
//           Without a key OpenAlex allows about 100 calls a day, so this one fills slowly; set OPENALEX_KEY to go faster.
//   preprints  Europe PMC preprint index (medRxiv, bioRxiv and others), last 12 months: count and newest, NOT peer reviewed
//   plain   MedlinePlus (NLM): plain-language health topic pages that match the parameter, written to feed/plain/<lens>.json
// Each source keeps its own files, so the three can run at once. Nothing here is graded; the page labels it automatic.
//   node tools/matrix-intake.mjs [trials|trend|plain ...] [lens ...]
//   env INTAKE_TRIALS / INTAKE_TREND / INTAKE_PLAIN = calls allowed this run for that source
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data/matrix'), FEED = join(DIR, 'feed');
const UA = { 'User-Agent': 'Evidara-matrix-intake/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = new Date().toISOString().slice(0, 10), YEAR = +today.slice(0, 4);
const age = at => at ? (Date.parse(today) - Date.parse(at)) / 864e5 : Infinity;
const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

// Search words: the parameter's own terms and label, without words that describe a statistic rather than a subject.
const GEN = new Set('the and for with from into over under after before during within without among between via per of in on at to by or vs versus all any burden worldwide global prevalence incidence rates rate risk adults adult people population effect effects role evidence trends trend outcomes outcome use using based new versus association associated level levels years year'.split(' '));
const words = t => String(t).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !GEN.has(w) && !/^\d+$/.test(w)).slice(0, 5);
const phrases = n => [...new Set((n.terms && n.terms.length ? n.terms : [n.label]).slice(0, 3).map(t => String(t).replace(/["()\[\]]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))];
const labelWords = n => words(n.label).length ? words(n.label) : words((n.terms || [])[0] || n.label);
const termWords = n => words((n.terms || [])[0] || n.label);
// Search steps from narrow to broad, each a list of words or phrases; repeated steps dropped.
const steps = n => { const out = [], seen = new Set(), lw = labelWords(n);
  for (const [kind, v] of [['ph', phrases(n)], ['w', termWords(n)], ['w', lw], ['w', lw.length > 2 ? lw.slice(0, 2) : []]]) { const k = kind + v.join(' '); if (v.length && !seen.has(k)) { seen.add(k); out.push([kind, v]); } }
  return out; };

async function getJSON(url, headers = UA, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(40000) });
      if (r.status === 429) return { limited: true, retry: +r.headers.get('retry-after') || 0 };
      if (r.ok) return await r.json();
      if (r.status >= 400 && r.status < 500) return null;
    } catch {}
    await sleep(2000 * (i + 1));
  }
  return null;
}
async function getText(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url, { headers: { 'User-Agent': UA['User-Agent'] }, signal: AbortSignal.timeout(40000) }); if (r.ok) return await r.text(); if (r.status === 429) return null; } catch {}
    await sleep(2000 * (i + 1));
  }
  return null;
}

// ---------- ClinicalTrials.gov ----------
const CT = 'https://clinicaltrials.gov/api/v2/studies?';
const CT_FIELDS = 'NCTId,BriefTitle,Phase,OverallStatus,LeadSponsorName,StartDate,EnrollmentCount';
// The lens subject (the parameter's anchor words), added when the parameter's own words do not already name it:
// "exercise therapy" in the pain lens means exercise therapy for pain.
const anchorOf = (n, text) => { const anc = [].concat(n.anchor || []).filter(Boolean); return !anc.length || anc.some(x => text.toLowerCase().includes(String(x).toLowerCase())) ? [] : anc.slice(0, 4); };
async function trialsFor(n) {
  // Exact phrases; if nothing is registered under them, every subject word of the label; then its first two words.
  // Searched only in conditions, interventions and titles: the default search also reads eligibility text.
  const area = x => `(AREA[ConditionSearch]${x} OR AREA[InterventionSearch]${x} OR AREA[TitleSearch]${x})`;
  // Each phrase gets the lens subject on its own: "age | older athletes" must not search every trial about age.
  const ancA = (term, text) => { const anc = anchorOf(n, text); return anc.length ? [`(${term}) AND (${anc.map(x => area(`"${x}"`)).join(' OR ')})`, text + ' + ' + anc.join('/')] : [term, text]; };
  const tries = steps(n).map(([k, v]) => { if (k !== 'ph') return ancA(v.map(area).join(' AND '), v.join(' '));
    const parts = v.map(p => ancA(area(`"${p}"`), p)); return [parts.map(x => '(' + x[0] + ')').join(' OR '), parts.map(x => x[1]).join(' | ')]; });
  for (const [mode, [term, label]] of tries.entries()) {
    const j = await getJSON(CT + new URLSearchParams({ 'query.term': term, 'filter.overallStatus': 'RECRUITING,ACTIVE_NOT_RECRUITING,NOT_YET_RECRUITING,ENROLLING_BY_INVITATION', countTotal: 'true', pageSize: '4', fields: CT_FIELDS, sort: 'StartDate:desc' }));
    await sleep(1300);   // ClinicalTrials.gov asks for about 50 requests a minute
    if (!j || j.limited) return j;
    if (!j.totalCount && mode < tries.length - 1) continue;
    return {
      at: today, n: j.totalCount || 0, q: label, mode,
      top: (j.studies || []).map(s => { const p = s.protocolSection || {}; return {
        id: p.identificationModule?.nctId, t: p.identificationModule?.briefTitle,
        ph: (p.designModule?.phases || []).filter(x => x !== 'NA').map(x => x.replace('EARLY_PHASE1', 'Early 1').replace('PHASE', '')).join('/') || null,
        st: p.statusModule?.overallStatus, s: p.statusModule?.startDateStruct?.date || null,
        sp: p.sponsorCollaboratorsModule?.leadSponsor?.name || null, en: p.designModule?.enrollmentInfo?.count ?? null };
      }).filter(x => x.id)
    };
  }
  return null;
}

// ---------- OpenAlex ----------
const OA = 'https://api.openalex.org/works?';
async function trendFor(n) {
  const from = YEAR - 10, key = process.env.OPENALEX_KEY;
  const lw = labelWords(n), anc = anchorOf(n, lw.join(' '));
  if (!lw.length) return null;
  const search = anc.length ? `${lw.join(' ')} AND (${anc.map(x => /\s/.test(x) ? `"${x}"` : x).join(' OR ')})` : lw.join(' ');
  const p = { filter: `title_and_abstract.search:${search},publication_year:${from}-${YEAR}`, group_by: 'publication_year' };
  if (key) p.api_key = key;
  const j = await getJSON(OA + new URLSearchParams(p));
  await sleep(key ? 150 : 1100);
  if (!j || j.limited) return j;
  const c = {};
  for (const g of j.group_by || []) if (+g.key >= from && +g.key <= YEAR) c[g.key] = g.count;
  return { at: today, q: search, c, total: j.meta?.count ?? null };
}

// ---------- Preprints (Europe PMC: medRxiv, bioRxiv, Research Square, SSRN, Preprints.org …) ----------
// Early signals, not peer reviewed: the last 12 months, newest first.
const EP = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?';
async function preFor(n) {
  const ta = x => `TITLE_ABS:"${String(x).replace(/"/g, ' ')}"`;
  const from = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const ancT = (term, text) => { const anc = anchorOf(n, text); return anc.length ? [`(${term}) AND (${anc.map(ta).join(' OR ')})`, text + ' + ' + anc.join('/')] : [term, text]; };
  const sets = steps(n).slice(0, 3).map(([k, v]) => { if (k !== 'ph') return ancT(v.map(ta).join(' AND '), v.join(' '));
    const parts = v.map(p => ancT(ta(p), p)); return [parts.map(x => '(' + x[0] + ')').join(' OR '), parts.map(x => x[1]).join(' | ')]; });
  for (const [mode, [term, label]] of sets.entries()) {
    const qy = `(${term}) AND SRC:PPR AND FIRST_PDATE:[${from} TO ${today}]`;
    let j = null;
    for (let i = 0; i < 3 && !j; i++) { j = await getJSON(EP + new URLSearchParams({ query: qy, format: 'json', pageSize: '3', resultType: 'core', sort: 'P_PDATE_D desc' })); if (!j || j.limited || j.errCode) { j = null; await sleep(5000 * (i + 1)); } }
    await sleep(300);
    if (!j) return null;
    if (!j.hitCount && mode < sets.length - 1) continue;
    return { at: today, n: j.hitCount || 0, q: label, mode,
      top: (j.resultList?.result || []).map(r => ({ id: r.id, t: strip(r.title), d: r.firstPublicationDate, by: r.bookOrReportDetails?.publisher || null, doi: r.doi || null })) };
  }
  return null;
}

// ---------- MedlinePlus ----------
const MP = 'https://wsearch.nlm.nih.gov/ws/query?';
async function plainFor(n) {
  const lw = labelWords(n);
  if (!lw.length) return null;
  const xml = await getText(MP + 'db=healthTopics&retmax=6&term=' + encodeURIComponent(lw.join(' ')).replace(/%20/g, '+'));
  await sleep(800);   // MedlinePlus allows 85 requests a minute
  if (xml == null) return null;
  const docs = [...xml.matchAll(/<document[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/document>/g)].map(m => {
    const title = strip(strip((/<content name="title">([\s\S]*?)<\/content>/.exec(m[2]) || [])[1]));
    return { t: title, u: m[1] };
  });
  // Keep only MedlinePlus pages whose title shares a subject word with the parameter: a loose search returns neighbours.
  const keep = docs.filter(d => /^https:\/\/medlineplus\.gov\//.test(d.u) && d.t && words(d.t).some(w => lw.some(x => x.slice(0, 5) === w.slice(0, 5)))).slice(0, 3);
  return { at: today, q: lw.join(' '), l: keep };
}

const SOURCES = {
  trials: { fn: trialsFor, budget: +(process.env.INTAKE_TRIALS || 500), stale: 7 },
  trend: { fn: trendFor, budget: +(process.env.INTAKE_TREND || (process.env.OPENALEX_KEY ? 1500 : 90)), stale: 60 },
  plain: { fn: plainFor, budget: +(process.env.INTAKE_PLAIN || 400), stale: 30 },
  preprints: { fn: preFor, budget: +(process.env.INTAKE_PREPRINTS || 700), stale: 3 },
};

const args = process.argv.slice(2), srcs = args.filter(a => SOURCES[a]), want = args.filter(a => !SOURCES[a]);
const lenses = (want.length ? want : readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)))
  .map(l => { try { const d = JSON.parse(readFileSync(join(DIR, l + '.json'), 'utf8')); return Array.isArray(d.nodes) && d.nodes.length && !d.metric ? [l, d.nodes.filter(n => n.d !== 'LIT')] : null; } catch { return null; } }).filter(Boolean);

for (const name of srcs.length ? srcs : Object.keys(SOURCES)) {
  const { fn, budget, stale } = SOURCES[name], out = join(FEED, name);
  mkdirSync(out, { recursive: true });
  const state = {};
  for (const [l] of lenses) { const f = join(out, l + '.json'); state[l] = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { lens: l, nodes: {} }; }
  // Never-fetched parameters first, then the oldest; parameters taken in turn across lenses so every lens moves each run.
  const queue = [];
  for (const [l, nodes] of lenses) for (const n of nodes) { const cur = state[l].nodes[n.id]; if (age(cur && cur.at) > stale) queue.push({ l, n, at: cur ? cur.at : '' }); }
  queue.sort((a, b) => a.at.localeCompare(b.at) || a.l.localeCompare(b.l));
  let ok = 0, failed = 0, limited = false;
  const dirty = new Set(), t0 = Date.now();
  for (const job of queue.slice(0, budget)) {
    const r = await fn(job.n);
    if (r && r.limited) { limited = true; console.log(`${name}: rate limit reached, stopping for this run`); break; }
    if (!r) { failed++; continue; }
    state[job.l].nodes[job.n.id] = r; dirty.add(job.l); ok++;
    if (ok % 50 === 0) { for (const l of dirty) save(name, out, state[l]); dirty.clear(); console.log(`${name}: ${ok} done, ${failed} failed (${((Date.now() - t0) / 60000).toFixed(1)} min)`); }
  }
  for (const l of Object.keys(state)) save(name, out, state[l]);
  // Index: coverage per lens, so the page and the next run can see how far each source has got.
  const idx = lenses.map(([l, nodes]) => { const s = state[l]; return { lens: l, of: nodes.length, have: Object.keys(s.nodes).length, ...(s.sum || {}) }; });
  writeFileSync(join(out, 'index.json'), JSON.stringify({ built: new Date().toISOString(), source: name, lenses: idx }, null, 1));
  const have = idx.reduce((s, x) => s + x.have, 0), of = idx.reduce((s, x) => s + x.of, 0);
  console.log(`${name}: ${ok} refreshed, ${failed} failed${limited ? ', stopped at rate limit' : ''} · ${queue.length - ok} still due · coverage ${have}/${of} (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
}

// Per-lens summary written beside the parameters: totals and the lens-wide lists the panel shows.
function save(name, out, s) {
  const live = new Set(lenses.find(([l]) => l === s.lens)?.[1].map(n => n.id) || []);
  for (const id of Object.keys(s.nodes)) if (!live.has(id)) delete s.nodes[id];   // a parameter removed from the lens
  const v = Object.entries(s.nodes);
  if (name === 'trials') {
    const seen = new Map();
    for (const [id, r] of v) for (const t of r.top || []) if (!seen.has(t.id)) seen.set(t.id, { ...t, node: id });
    s.sum = { trials: v.reduce((a, [, r]) => a + (r.n || 0), 0), withTrials: v.filter(([, r]) => r.n > 0).length };
    s.newest = [...seen.values()].filter(t => t.s).sort((a, b) => b.s.localeCompare(a.s)).slice(0, 12);
  } else if (name === 'trend') {
    // Growth: last two full years against the two before them; the current year is partial and left out.
    const g = r => { const c = r.c || {}, a = (c[YEAR - 1] || 0) + (c[YEAR - 2] || 0), b = (c[YEAR - 3] || 0) + (c[YEAR - 4] || 0); return b >= 20 ? (a - b) / b : null; };
    for (const [, r] of v) { const x = g(r); r.g = x == null ? null : Math.round(x * 100) / 100; }
    s.sum = { withTrend: v.length };
    s.rising = v.filter(([, r]) => r.g > 0).sort((a, b) => b[1].g - a[1].g).slice(0, 8).map(([id, r]) => ({ node: id, g: Math.round(r.g * 100) }));
  } else if (name === 'preprints') {
    const seen = new Map();
    for (const [id, r] of v) for (const t of r.top || []) if (!seen.has(t.id)) seen.set(t.id, { ...t, node: id });
    s.sum = { preprints: v.reduce((a, [, r]) => a + (r.n || 0), 0), withPreprints: v.filter(([, r]) => r.n > 0).length };
    s.newest = [...seen.values()].filter(t => t.d).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 12);
  } else {
    s.sum = { withPages: v.filter(([, r]) => r.l && r.l.length).length };
  }
  s.built = today;
  writeFileSync(join(out, s.lens + '.json'), JSON.stringify(s));
}
