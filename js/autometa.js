// Automatic meta-analysis for the combined statistical workbench. From the study in view (or a selection), Evidara
// searches Europe PMC for studies on the same question, reads the effect each abstract itself reports with its
// confidence interval, keeps the ones that use the same measure, pools them (inverse variance, DerSimonian–Laird
// random effects) and writes a transparent, rule-based interpretation. Published reviews and meta-analyses are listed
// beside the pool but never pooled with it: they reuse the same trials, so pooling them would count patients twice.
// Hard rule, as in the rest of the workbench: every number is one a paper reports, or a standard formula applied to it.
import { h, csvSafe } from './util.js';
import * as K from './statkit.js';
import * as X from './statextract.js';
import * as V from './statviz.js';
import { searchArticles, epmcCount, designOf, studyKey } from './api.js';
import { figBox, resultsTable } from './statlab.js';

// MeSH headings that describe nearly every study (population, design, statistics) and so say nothing about its topic.
const GENERIC_MESH = new Set(['humans', 'male', 'female', 'adult', 'aged', 'aged, 80 and over', 'middle aged', 'young adult', 'adolescent', 'child', 'child, preschool', 'infant', 'infant, newborn', 'animals', 'mice', 'rats', 'pregnancy', 'treatment outcome', 'retrospective studies', 'prospective studies', 'cohort studies', 'cross-sectional studies', 'case-control studies', 'follow-up studies', 'risk factors', 'risk assessment', 'time factors', 'incidence', 'prevalence', 'surveys and questionnaires', 'double-blind method', 'single-blind method', 'randomized controlled trials as topic', 'reproducibility of results', 'sensitivity and specificity', 'logistic models', 'multivariate analysis', 'proportional hazards models', 'odds ratio', 'regression analysis', 'severity of illness index', 'prognosis', 'survival rate', 'kaplan-meier estimate', 'hospitalization', 'length of stay', 'quality of life', 'socioeconomic factors', 'age factors', 'sex factors', 'disease models, animal', 'pilot projects', 'feasibility studies']);
// Title words that describe the kind of paper rather than its topic.
const STOP = new Set(('a an the of in on for and or to with by at from as is are was were be been vs versus its their this that these those into over under after before during between among within without via than not no ' +
  'study studies trial trials effect effects efficacy effectiveness association associations associated analysis analyses review systematic meta randomized randomised controlled control clinical ' +
  'cohort retrospective prospective observational cross sectional case report reports series patients patient people adults adult children child participants subjects individuals population ' +
  'outcome outcomes impact role evaluation evaluating assessment assessing comparison comparing compared new novel use using based single centre center multicentre multicenter ' +
  'year years month months week weeks day days results result evidence data approach versus adjunct following post pre among toward towards').split(' '));
export const FAMILY = {
  SMD: { name: 'standardised mean difference', short: 'SMD', log: false, note: 'SMD, Hedges’ g and Cohen’s d are pooled together as standardised mean differences.' },
  MD: { name: 'mean difference', short: 'MD', log: false, note: 'Mean differences are in each outcome’s own units, so pool them only when the studies measure the same outcome on the same scale.' },
  OR: { name: 'odds ratio', short: 'OR', log: true, noun: 'odds' },
  RR: { name: 'risk ratio', short: 'RR', log: true, noun: 'risk' },
  HR: { name: 'hazard ratio', short: 'HR', log: true, noun: 'hazard (rate of events over time)' },
  IRR: { name: 'incidence rate ratio', short: 'IRR', log: true, noun: 'event rate' },
};
export const family = m => /SMD|Hedges|Cohen/i.test(m || '') ? 'SMD' : (FAMILY[m] ? m : null);
export const isSynthesis = a => /meta-?analy|systematic review|umbrella review|pooled analysis/i.test(a.title || '') || (a.pubTypes || []).some(p => /meta-analysis|systematic review/i.test(p));
const plain = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const lc = s => String(s || '').toLowerCase();

// ---- 1. what to search for: the study's own keywords / specific MeSH, ordered by where they appear in its title ----
export function topicTerms(seed) {
  const title = lc(plain(seed.title));
  const phrases = []; const seen = new Set();
  for (const raw of [...(seed.keywords || []), ...(seed.mesh || []).filter(m => !GENERIC_MESH.has(lc(m)))]) {
    const t = plain(raw).replace(/["*]/g, '').trim(); const k = lc(t);
    if (!t || seen.has(k) || t.split(/\s+/).length > 4 || STOP.has(k)) continue; seen.add(k); phrases.push(t);
  }
  const pos = t => { const k = lc(t); const i = title.indexOf(k); if (i >= 0) return i; const w = k.split(/\s+/).find(x => x.length > 3 && title.includes(x)); return w ? title.indexOf(w) + 0.5 : 1e4 + phrases.indexOf(t); };
  phrases.sort((a, b) => pos(a) - pos(b));
  // A phrase that contains an earlier one ("acute stroke" after "stroke") adds nothing to an AND search: drop it.
  const has = (big, small) => (' ' + lc(big) + ' ').includes(' ' + lc(small) + ' ');
  for (let i = phrases.length - 1; i >= 0; i--) if (phrases.some((q, j) => j !== i && has(phrases[i], q) && (j < i || lc(q) !== lc(phrases[i])))) phrases.splice(i, 1);
  const covered = phrases.map(lc).join(' ');
  const words = [...new Set(title.replace(/[^a-z0-9\- ]+/g, ' ').split(/\s+/))].filter(w => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w) && !covered.includes(w));
  const terms = [...phrases.slice(0, 6), ...words.slice(0, phrases.length ? 4 : 7)];
  return { terms, from: phrases.length ? (seed.keywords?.length ? 'keywords' : 'MeSH') : 'title' };
}
const clause = t => `TITLE_ABS:"${String(t).replace(/"/g, '')}"`;
const NOT_RETRACTED = ' NOT PUB_TYPE:"Retracted Publication"';
export const queryOf = terms => terms.map(clause).join(' AND ');

// Candidate queries: the leading term (usually the intervention or exposure, which titles name first) with each other
// term, plus the leading three together. Counted first, then searched from the most specific one that still has
// enough records, widening until enough comparable effects are found.
async function plan(terms) {
  if (!terms.length) return [];
  const [t0, ...rest] = terms;
  const cands = rest.length ? [...(rest.length >= 2 ? [[t0, rest[0], rest[1]]] : []), ...rest.slice(0, 8).map(t => [t0, t])] : [[t0]];
  const counted = await Promise.all(cands.map(async c => { const q = queryOf(c); try { return { q, terms: c, n: await epmcCount(q + NOT_RETRACTED) }; } catch { return { q, terms: c, n: 0 }; } }));
  const enough = counted.filter(c => c.n >= 25).sort((a, b) => a.n - b.n), thin = counted.filter(c => c.n > 0 && c.n < 25).sort((a, b) => b.n - a.n);
  const out = [...enough, ...thin];
  if (!out.length && rest.length) out.push({ q: queryOf([t0]), terms: [t0], n: NaN });
  return out;
}

// ---- 2. read each record: its own reported effects, design, and whether it is a synthesis ----
const authorOf = a => a.authors?.[0]?.last || String(a.authorString || '').split(/[ ,]/)[0] || (a.journal || 'Study');
const linkOf = a => a.pmcid ? '#paper/' + a.pmcid : a.pmid ? '#paper/MED:' + a.pmid : a.doi ? 'https://doi.org/' + a.doi : '';
function recordOf(a, extra = {}) {
  const text = `${plain(a.title)}. ${plain(a.abstractHtml ?? a.abstract ?? '')}`;
  return { a, text, eff: X.extractEffects(text), syn: isSynthesis(a) || /systematic review|meta-analysis/i.test(a.design || ''), design: a.design || designOf(text), ...extra };
}
// The first effect a record reports in this family, if it passes basic sanity checks (estimate inside its interval,
// ratio measures positive, not an absurdly wide interval).
export function pick(rec, fam) {
  for (const e of rec.eff) {
    if (family(e.measure) !== fam) continue;
    if (!(e.lo <= e.est && e.est <= e.hi)) continue;
    if (FAMILY[fam].log) { if (!(e.lo > 0) || e.hi / e.lo > 100) continue; }
    else if (!(e.hi > e.lo)) continue;
    return e;
  }
  return null;
}

async function gather(seed, selection, { query, onStatus }) {
  const recs = []; const keys = new Set();
  const add = r => { const ks = [r.a.doi && 'doi:' + lc(r.a.doi), r.a.pmcid && 'pmc:' + r.a.pmcid, r.a.pmid && 'pmid:' + r.a.pmid, 'title:' + studyKey(r.a.title)].filter(Boolean);
    if (ks.some(k => keys.has(k))) return false; ks.forEach(k => keys.add(k)); recs.push(r); return true; };
  selection.forEach((s, i) => add(recordOf({ ...s, abstractHtml: s.abstract }, { inSel: true, isSeed: i === 0 })));
  const searches = []; let read = 0, offTopic = 0;
  const tt = topicTerms(seed);
  const steps = query ? [{ q: query, terms: [], n: NaN }] : await plan(tt.terms);
  // Relevance gate for search results: the record must mention the leading term and at least one other topic term,
  // and one of them must be in its title (a passing mention deep in an abstract is not the same question).
  const gateTerms = query ? [...query.matchAll(/"([^"]+)"/g)].map(m => m[1]) : tt.terms;
  const relevant = r => { if (gateTerms.length < 2) return true; const t = lc(r.text), ti = lc(plain(r.a.title)); const has = gateTerms.map(g => t.includes(lc(g)));
    return has[0] && has.slice(1).some(Boolean) && gateTerms.some((g, i) => has[i] && ti.includes(lc(g))); };
  if (!steps.length) return { recs, searches, read, offTopic, terms: tt };
  const famCount = () => { const m = {}; for (const r of recs) if (!r.syn && !r.inSel) for (const f of new Set(r.eff.map(e => family(e.measure)).filter(Boolean))) m[f] = (m[f] || 0) + 1; return Math.max(0, ...Object.values(m)); };
  for (const st of steps.slice(0, 3)) {
    onStatus?.(`Searching Europe PMC: ${st.q}`);
    let cursor = '*', got = 0, hit = st.n;
    for (let p = 0; p < 3; p++) {
      const res = await searchArticles({ query: st.q + NOT_RETRACTED, field: '', days: 0, openOnly: false, pageSize: 100, cursor, sort: 'relevance' });
      hit = res.hitCount; got += res.results.length; read += res.results.length;
      for (const a of res.results) { const r = recordOf(a); if (relevant(r)) add(r); else offTopic++; }
      onStatus?.(`Read ${read} abstracts…`);
      if (!res.next || res.next === cursor || got >= hit) break; cursor = res.next;
    }
    searches.push({ q: st.q, hits: hit, read: got });
    if (famCount() >= 6) break;
  }
  return { recs, searches, read, offTopic, terms: tt };
}

// ---- 3. pool and interpret ----
export function analyse(recs, fam, { conf = 0.95, off = new Set() } = {}) {
  const F = FAMILY[fam]; const log = F.log;
  const prim = [], syn = [], labels = new Map();
  const label = r => { const base = `${authorOf(r.a)} ${r.a.year || ''}`.trim(); const n = (labels.get(base) || 0) + 1; labels.set(base, n); return n > 1 ? `${base}${String.fromCharCode(96 + n)}` : base; };
  for (const r of recs) { const e = pick(r, fam); if (!e) continue; const row = { r, e, label: label(r), id: r.a.doi || r.a.pmcid || r.a.pmid || studyKey(r.a.title) }; (r.syn ? syn : prim).push(row); }
  const used = prim.filter(x => !off.has(x.id));
  const ivRows = used.map(x => ({ label: x.label, yi: log ? Math.log(x.e.est) : x.e.est, sei: K.seFromCI(x.e.lo, x.e.hi, 0.95, log), design: x.r.design }));
  const mr = K.metaIV(ivRows, { conf, log });
  const out = { fam, F, log, prim, syn, used, mr };
  if (mr.ok) { out.pi = K.predictionInterval(mr, conf); out.eg = K.egger(ivRows); out.loo = K.leaveOneOut(ivRows, { conf, log }); out.rctShare = mr.studies.reduce((a, s, i) => a + (/random/i.test(ivRows[i].design) ? s.weightRandom : 0), 0) / 100; }
  return out;
}

const LEVELS = ['', 'Very low', 'Low', 'Moderate', 'High'];
export function interpret(res, conf = 0.95) {
  const { mr, F, log, pi, eg, loo, rctShare, used } = res; if (!mr?.ok) return null;
  const nullV = log ? 1 : 0, R = mr.random, pct = Math.round(conf * 100);
  const sig = !K.spansNull(R.lo, R.hi, nullV);
  const dir = log ? (R.est < 1 ? `lower ${F.noun}` : `higher ${F.noun}`) : (R.est < 0 ? 'lower scores' : 'higher scores');
  const band = log ? K.ratioBand(R.est) : res.fam === 'SMD' ? K.dBand(R.est) : null;
  const pts = [];
  const headline = `Across ${mr.k} studies, the pooled ${F.name} is ${K.fmt(R.est)} (${pct}% CI ${K.fmt(R.lo)} to ${K.fmt(R.hi)}; random effects): ` +
    (sig ? `${band ? `a ${band}` : 'an'} effect towards ${dir}, and the interval excludes no effect (p ${K.fmtP(R.p)}).` : `the interval includes no effect (p ${K.fmtP(R.p)}), so these studies together do not show a clear difference.`);
  pts.push(log ? `Reading it: ${/^[aeiouhrfl]/i.test(F.short) ? 'an' : 'a'} ${F.short} below 1 means lower ${F.noun} in the group each study names first (usually the intervention or exposure) than in its comparison group; above 1 means higher.`
    : `Reading it: below 0 means lower scores in the group each study names first (usually the intervention). Whether lower is better depends on the outcome (lower pain is good, lower function is not). ${F.note}`);
  if (band && res.fam === 'SMD') pts.push(`Size: ${K.fmt(Math.abs(R.est))} standard deviations is ${band} by Cohen’s rough guide (0.2 small, 0.5 moderate, 0.8 large).`);
  pts.push(`Consistency: I² = ${K.fmt(mr.I2, 0)}% (${mr.heterogeneity}); τ² = ${K.fmt(mr.tau2, 3)}; Q = ${K.fmt(mr.Q.stat)} on ${mr.Q.df} df (${K.fmtP(mr.Q.p)}). ` +
    (mr.I2 >= 50 ? 'The studies disagree more than chance explains, so the single pooled number hides real differences between settings, people or outcomes.' : 'The studies broadly agree.'));
  if (pi) pts.push(`Prediction interval: a new study’s true effect would probably fall between ${K.fmt(pi.lo)} and ${K.fmt(pi.hi)}. ` + (K.spansNull(pi.lo, pi.hi, nullV) ? (sig ? 'That range includes no effect, so the benefit or harm may not appear in every setting.' : 'That range includes no effect.') : 'That range excludes no effect, so the direction looks consistent across settings.'));
  else pts.push('Prediction interval: needs at least three studies.');
  if (eg && mr.k >= 10) pts.push(`Small-study effects: Egger’s test intercept ${K.fmt(eg.intercept)} (p ${K.fmtP(eg.p)}). ` + (eg.p < 0.1 ? 'The funnel looks asymmetric: small studies may be reporting larger effects, a possible sign of publication bias.' : 'No clear funnel asymmetry.'));
  else pts.push(`Small-study effects: not tested; Egger’s test needs about ten studies and there ${mr.k === 1 ? 'is' : 'are'} ${mr.k}.`);
  if (loo?.length) { const flips = loo.filter(l => K.spansNull(l.lo, l.hi, nullV) === sig); const lo = Math.min(...loo.map(l => l.est)), hi = Math.max(...loo.map(l => l.est));
    pts.push(`Robustness: leaving out one study at a time moves the pooled ${F.short} between ${K.fmt(lo)} and ${K.fmt(hi)}. ` + (flips.length ? `Leaving out ${flips.map(f => f.omitted).slice(0, 3).join(', ')} changes whether the result excludes no effect, so the conclusion rests on ${flips.length === 1 ? 'that study' : 'those studies'}.` : 'No single study changes the conclusion.')); }
  // Certainty: GRADE-style, applied automatically and labelled as such.
  let lvl = rctShare >= 0.5 ? 4 : 2; const why = [rctShare >= 0.5 ? `Starts high: ${Math.round(rctShare * 100)}% of the weight comes from randomised trials.` : `Starts low: most of the weight (${Math.round((1 - rctShare) * 100)}%) comes from non-randomised studies.`];
  lvl--; why.push('Down one: studies were matched by keywords and read from abstracts only, so risk of bias and how closely populations, interventions and outcomes match were not checked.');
  if (mr.I2 >= 50 || (pi && sig && K.spansNull(pi.lo, pi.hi, nullV))) { lvl--; why.push('Down one: inconsistency between studies.'); }
  if (!sig || mr.k < 3) { lvl--; why.push(!sig ? 'Down one: imprecision (the interval includes no effect).' : 'Down one: imprecision (fewer than three studies).'); }
  if (eg && mr.k >= 10 && eg.p < 0.1) { lvl--; why.push('Down one: possible publication bias.'); }
  lvl = Math.max(1, lvl);
  const bottom = `Bottom line: on what these ${mr.k} abstracts report, ${sig ? `the evidence points to ${dir}` : 'there is no clear difference'}, with ${LEVELS[lvl].toLowerCase()} certainty. ` +
    'This is a quick automated evidence scan, not a systematic review: check that each study matches your question, and read the full texts before relying on it.';
  return { headline, pts, level: LEVELS[lvl], why, bottom, sig, used: used.length };
}

// ---- 4. the panel ----
export function autoMetaPanel({ seed, selection = [], conf = () => 0.95, onSummary } = {}) {
  const root = h('div', { class: 'automa' });
  const status = h('p', { class: 'meta automa-status' });
  const qIn = h('input', { type: 'text', class: 'automa-q', 'aria-label': 'Search used for the automatic meta-analysis', placeholder: 'Europe PMC query, e.g. TITLE_ABS:"virtual reality" AND TITLE_ABS:"stroke"' });
  const again = h('button', { class: 'btn small', type: 'button', onclick: () => run(qIn.value.trim() || null) }, 'Search again');
  const results = h('div', {});
  root.append(
    h('h4', { class: 'labh4' }, 'Automatic search and meta-analysis'),
    h('p', { class: 'meta' }, 'Evidara searches Europe PMC for studies on the same question, reads the effect each abstract reports with its confidence interval, pools the ones that use the same measure (inverse variance, DerSimonian–Laird random effects) and explains the result. Reviews and meta-analyses found are listed separately and never pooled with the studies, because they reuse the same trials. Untick a study to leave it out; edit the search to change the question.'),
    h('div', { class: 'row automa-qrow' }, qIn, again), status, results);
  let data = null, fam = null; const off = new Set();

  async function run(query) {
    again.disabled = true; results.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Finding related studies…'));
    try {
      data = await gather(seed, selection, { query, onStatus: t => { status.textContent = t; } });
      if (!query && data.searches[0]) qIn.value = data.searches[0].q;
      off.clear(); fam = defaultFamily(); draw();
    } catch (e) { results.replaceChildren(h('p', { class: 'warn' }, 'The search could not finish: ' + (e.message || e) + '. Try again, or edit the search.')); }
    again.disabled = false;
  }
  function famCounts() {
    const m = new Map();
    for (const f of Object.keys(FAMILY)) { let p = 0, s = 0; for (const r of data.recs) if (pick(r, f)) r.syn ? s++ : p++; if (p || s) m.set(f, { p, s }); }
    return m;
  }
  function defaultFamily() {
    const m = famCounts(); if (!m.size) return null;
    const seedRec = data.recs.find(r => r.isSeed); const seedFam = seedRec && seedRec.eff.map(e => family(e.measure)).find(f => f && m.get(f)?.p >= 2);
    if (seedFam) return seedFam;
    return [...m].sort((a, b) => (b[1].p >= 2) - (a[1].p >= 2) || b[1].p - a[1].p || b[1].s - a[1].s)[0][0];
  }
  function draw() {
    const S = data.searches; const nEff = data.recs.filter(r => r.eff.length).length;
    status.textContent = S.length ? `Searched Europe PMC ${S.length === 1 ? 'once' : S.length + ' times'} (${S.map(s => `${s.hits.toLocaleString()} records`).join(', ')}); read ${data.read} abstracts and set aside ${data.offTopic} that only mention the topic in passing; ${nEff} of ${data.recs.length} studies report an effect with a confidence interval.` : 'No search terms could be found for this study. Type a search above.';
    const counts = famCounts();
    if (!fam || !counts.size) { results.replaceChildren(h('p', { class: 'meta' }, 'None of the studies found report an effect with a confidence interval in their abstracts, so there is nothing to pool. Try a broader search above (fewer terms, or the condition alone).')); onSummary?.(''); return; }
    const chips = h('div', { class: 'chips automa-fams', role: 'group', 'aria-label': 'Effect measure to pool' }, ...[...counts].map(([f, c]) =>
      h('button', { type: 'button', class: 'chip' + (f === fam ? ' on' : ''), 'aria-pressed': String(f === fam), onclick: () => { fam = f; off.clear(); draw(); } }, `${FAMILY[f].short}: ${c.p} stud${c.p === 1 ? 'y' : 'ies'}${c.s ? `, ${c.s} review${c.s === 1 ? '' : 's'}` : ''}`)));
    const cf = conf(); const res = analyse(data.recs, fam, { conf: cf, off }); const it = interpret(res, cf);
    const parts = [h('p', { class: 'meta' }, 'Measure to pool (only studies reporting the same measure are combined):'), chips];
    if (it) {
      parts.push(h('div', { class: 'card soft automa-read' },
        h('div', { class: 'rhead' }, h('h3', {}, 'Results and interpretation'), h('span', { class: 'chip ' + (/High|Moderate/.test(it.level) ? 'ok' : 'warn') }, `Certainty: ${it.level}`)),
        h('p', {}, h('b', {}, it.headline)), h('ul', { class: 'labdisc' }, ...it.pts.map(p => h('li', {}, p))),
        h('details', {}, h('summary', {}, 'How the certainty was rated'), h('ul', { class: 'labdisc' }, ...it.why.map(w => h('li', {}, w))), h('p', { class: 'meta' }, 'GRADE-style rating applied automatically from the numbers above. It is a signal, not a formal GRADE assessment.')),
        h('div', { class: 'note' }, it.bottom)));
      const R = res.mr; const nullV = res.log ? 1 : 0;
      parts.push(resultsTable([{ name: 'Random effects', r: R.random, nullVal: nullV, method: `DerSimonian–Laird, k = ${R.k}` }, { name: 'Fixed effect', r: R.fixed, nullVal: nullV, method: 'inverse variance' },
        res.pi ? { name: 'Prediction interval', r: { est: R.random.est, lo: res.pi.lo, hi: res.pi.hi }, nullVal: nullV, method: `t on ${R.k - 2} df` } : null], cf));
      const fr = R.studies.map(s => ({ label: s.label, est: s.est, lo: s.lo, hi: s.hi, weight: s.weightRandom }));
      parts.push(h('div', { class: 'statfigs' },
        figBox(V.forestPlot(fr, { log: res.log, measure: FAMILY[fam].short, pooled: { label: 'Pooled (random, DL)', est: R.random.est, lo: R.random.lo, hi: R.random.hi }, title: `Automatic meta-analysis: ${FAMILY[fam].name} (k = ${R.k})` }), 'auto-meta-forest', 'Box size = weight; diamond = pooled random-effects estimate. Each line is the effect the study’s abstract reports.'),
        R.k >= 3 ? figBox(V.funnel(R.studies.map(s => ({ est: s.est, sei: s.sei })), { est: R.random.est }, { log: res.log }), 'auto-meta-funnel', 'Funnel plot: with ten or more studies, asymmetry can hint at small-study effects or publication bias.') : null));
      if (res.loo?.length) parts.push(h('details', {}, h('summary', {}, `Leave-one-out (${res.loo.length} reruns)`),
        h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Left out'), h('th', { class: 'num' }, FAMILY[fam].short), h('th', { class: 'num' }, `${Math.round(cf * 100)}% CI`), h('th', { class: 'num' }, 'p'))),
          h('tbody', {}, ...res.loo.map(l => h('tr', {}, h('td', {}, l.omitted), h('td', { class: 'num' }, K.fmt(l.est)), h('td', { class: 'num' }, `${K.fmt(l.lo)} to ${K.fmt(l.hi)}`), h('td', { class: 'num' }, K.fmtP(l.p))))))));
    } else if (res.prim.length < 2) parts.push(res.syn.length ? reviewRead(res) : '', h('p', { class: 'meta' }, `${res.prim.length === 1 ? 'Only one study' : 'No study'} found reports a ${FAMILY[fam].name} with a confidence interval, so there is nothing to pool for this measure.${res.syn.length ? ' The published reviews below give the pooled picture so far.' : ' Try another measure above, or broaden the search.'}`));
    else parts.push(h('p', { class: 'meta' }, 'Tick at least two studies to pool.'));
    if (res.prim.length) parts.push(h('h4', { class: 'labh4' }, `Studies found (${res.prim.length})`), studyTable(res.prim, true));
    if (res.syn.length) {
      const nullV = res.log ? 1 : 0; const clear = res.syn.filter(x => !K.spansNull(x.e.lo, x.e.hi, nullV));
      const below = clear.filter(x => x.e.est < nullV).length, above = clear.length - below;
      const med = [...res.syn.map(x => x.e.est)].sort((a, b) => a - b)[Math.floor((res.syn.length - 1) / 2)];
      parts.push(h('h4', { class: 'labh4' }, `Published reviews and meta-analyses (${res.syn.length})`),
        h('p', { class: 'meta' }, `Each review’s own reported ${FAMILY[fam].name}, shown side by side and not pooled. ${clear.length} of ${res.syn.length} exclude no effect` + (clear.length ? ` (${below} below ${nullV}, ${above} above)` : '') + `; median ${K.fmt(med)}. Reviews may pool different outcomes and overlap in the trials they include.`),
        res.syn.length >= 2 ? figBox(V.forestPlot(res.syn.map(x => ({ label: x.label, est: x.e.est, lo: x.e.lo, hi: x.e.hi })), { log: res.log, measure: FAMILY[fam].short, title: `Reviews’ own pooled ${FAMILY[fam].short} (not combined)` }), 'auto-meta-reviews', 'Each line is one published review’s reported estimate.') : null,
        studyTable(res.syn, false));
    }
    parts.push(h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => csv(res) }, '⬇ Data (CSV)')));
    results.replaceChildren(...parts);
    onSummary?.(summaryText(res, it));
  }
  // When no primary studies can be pooled, read what the published reviews report (never pooling them).
  function reviewRead(res) {
    const nullV = res.log ? 1 : 0, F = FAMILY[fam], n = res.syn.length;
    const clear = res.syn.filter(x => !K.spansNull(x.e.lo, x.e.hi, nullV)), below = clear.filter(x => x.e.est < nullV).length, above = clear.length - below;
    const ests = res.syn.map(x => x.e.est).sort((a, b) => a - b), med = ests[Math.floor((n - 1) / 2)];
    const recent = [...res.syn].sort((a, b) => (+b.r.a.year || 0) - (+a.r.a.year || 0))[0];
    const pts = [`${n} published review${n === 1 ? '' : 's'} on this question report a ${F.name}; their own estimates run from ${K.fmt(ests[0])} to ${K.fmt(ests.at(-1))} (median ${K.fmt(med)}).`,
      `${clear.length} of ${n} exclude no effect: ${below} below ${nullV} and ${above} above.` + (below && above ? ' The directions differ, most likely because the reviews measure different outcomes (for example lower pain and higher function both count as improvement), so read each review’s outcome before comparing.' : clear.length ? ' They point the same way.' : ''),
      `Most recent: ${recent.label}, ${F.short} ${K.fmt(recent.e.est)} (95% CI ${K.fmt(recent.e.lo)} to ${K.fmt(recent.e.hi)}): “${recent.e.raw.slice(0, 140)}”.`];
    const level = n >= 3 && clear.length / n >= 0.7 && !(below && above) ? 'Low' : 'Very low';
    return h('div', { class: 'card soft automa-read' },
      h('div', { class: 'rhead' }, h('h3', {}, 'Results and interpretation'), h('span', { class: 'chip warn' }, `Certainty: ${level}`)),
      h('p', {}, h('b', {}, `Too few primary studies report a ${F.name} with a confidence interval to pool (${res.prim.length}). What the published reviews already found:`)),
      h('ul', { class: 'labdisc' }, ...pts.map(p => h('li', {}, p))),
      h('div', { class: 'note' }, 'Bottom line: Evidara did not pool these reviews, because they overlap in the trials they include and may measure different outcomes. Start from the most recent, most relevant review, and check its included trials against your question.'));
  }
  function studyTable(list, pooled) {
    return h('table', { class: 'stattable automa-studies' }, h('thead', {}, h('tr', {}, pooled ? h('th', {}, 'Pool') : null, h('th', {}, 'Study'), h('th', {}, 'Design'), h('th', { class: 'num' }, FAMILY[fam].short), h('th', { class: 'num' }, '95% CI'), h('th', {}, 'As reported'))),
      h('tbody', {}, ...list.map(x => { const href = linkOf(x.r.a);
        return h('tr', { class: off.has(x.id) ? 'off' : '' },
          pooled ? h('td', {}, h('input', { type: 'checkbox', checked: !off.has(x.id), 'aria-label': 'Include ' + x.label, onchange: e => { e.target.checked ? off.delete(x.id) : off.add(x.id); draw(); } })) : null,
          h('td', {}, href ? h('a', { href, ...(href.startsWith('http') ? { target: '_blank', rel: 'noopener' } : {}) }, h('b', {}, x.label)) : h('b', {}, x.label), x.r.isSeed ? h('span', { class: 'chip ok' }, 'this study') : x.r.inSel ? h('span', { class: 'chip' }, 'selected') : null,
            h('div', { class: 'meta' }, plain(x.r.a.title).slice(0, 120))),
          h('td', {}, x.r.design), h('td', { class: 'num' }, K.fmt(x.e.est)), h('td', { class: 'num' }, `${K.fmt(x.e.lo)} to ${K.fmt(x.e.hi)}`), h('td', { class: 'meta' }, '“' + x.e.raw.slice(0, 90) + '”')); })));
  }
  function csv(res) {
    const q = v => `"${csvSafe(v).replace(/"/g, '""')}"`;
    const lines = [['role', 'study', 'title', 'year', 'doi', 'pmid', 'pmcid', 'design', 'measure', 'estimate', 'ci_low', 'ci_high', 'included', 'quote'].join(',')];
    for (const [role, list] of [['study', res.prim], ['review', res.syn]]) for (const x of list) lines.push([role, x.label, plain(x.r.a.title), x.r.a.year, x.r.a.doi, x.r.a.pmid, x.r.a.pmcid, x.r.design, x.e.measure, x.e.est, x.e.lo, x.e.hi, role === 'study' ? !off.has(x.id) : false, x.e.raw].map(q).join(','));
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = h('a', { href: url, download: `evidara-auto-meta-${fam}.csv` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function summaryText(res, it) {
    if (!it) return `Automatic search: no pool for ${FAMILY[fam].name} (${res.prim.length} stud${res.prim.length === 1 ? 'y' : 'ies'}); ${res.syn.length} published reviews report one.`;
    return `Automatic meta-analysis (searched Europe PMC: ${data.searches.map(s => s.q).join(' | ')}):\n${it.headline}\n${it.pts.join('\n')}\nCertainty (automatic, GRADE-style): ${it.level}.\nStudies pooled: ${res.used.map(x => `${x.label} ${x.e.measure} ${K.fmt(x.e.est)} (${K.fmt(x.e.lo)}–${K.fmt(x.e.hi)})`).join('; ')}.` +
      (res.syn.length ? `\nPublished reviews (not pooled): ${res.syn.slice(0, 8).map(x => `${x.label} ${K.fmt(x.e.est)} (${K.fmt(x.e.lo)}–${K.fmt(x.e.hi)})`).join('; ')}.` : '');
  }
  run(null);
  return root;
}
