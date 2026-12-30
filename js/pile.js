// Evidence pile: designated research topics, scanned from Europe PMC and kept on this device (IndexedDB). Each study
// is read automatically from its record and abstract: identification (PMID, PMCID, DOI, trial or review
// registration), question, design, methods, sample size, outcomes, follow-up, populations, the direction the abstract
// reports, effect estimates quoted with their 95% CI, and its versions and changes (preprint and journal version,
// errata, expressions of concern, retractions, updates). Every scan adds to the pile and logs what changed; the
// topic's evidence model is rebuilt and a new version kept only when its insights change. Gaps in the pile are listed
// with hypotheses and modified protocols to test them. Everything automatic is labelled automatic and is not graded:
// the rules read abstracts, not full papers, and people should check what matters against the paper.
import { h, toast, download } from './util.js';
import { idb } from './idb.js';
import { searchArticles, getArticle, abstractSections, designOf, askAI, epmcCount, oaUrl } from './api.js';
import { extractEffects } from './statextract.js';

const view = document.getElementById('view');
const PREFIX = 'pile:';
const CAPS = [100, 300, 600, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
const COMPACT_OVER = 2500, CHUNK = 5000, CHUNK_PREFIX = 'pilechunk:';
const wait = ms => new Promise(r => setTimeout(r, ms));
// ---------- search settings (per topic) ----------
const DEFAULT_OPTS = { stems: true, field: 'ta', y0: '', y1: '', types: 'all', eng: false, noPre: false, excl: '', registry: true, openalex: false, remind: 7 };
const optsOf = T => ({ ...DEFAULT_OPTS, ...(T?.opts || {}) });
const settingsText = T => {
  const o = optsOf(T), b = [];
  if (o.stems) b.push('word endings'); if (o.field === 'all') b.push('everywhere incl. full text');
  if (o.y0 || o.y1) b.push(`${o.y0 || '\u2026'}\u2013${o.y1 || 'now'}`);
  if (o.types !== 'all') b.push({ trials_reviews: 'trials and reviews', trials: 'trials only', reviews: 'reviews only' }[o.types]);
  if (o.eng) b.push('English only'); if (o.noPre) b.push('no preprints'); if (o.excl) b.push('leaving out: ' + o.excl);
  if (o.registry) b.push('+ ClinicalTrials.gov'); if (o.openalex) b.push('+ OpenAlex');
  return b.length ? ' \u00b7 ' + b.join(', ') : '';
};
const OPS = /^(AND|OR|NOT|TO)$/;
const stemBase = w => w.toLowerCase().replace(/(ies|es|s|ing|ed|e)$/, '');
const editDist = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
// "exercises" -> "exercis*" so exercise, exercises and exercising all match; quoted phrases and short words stay as typed.
export function stemQuery(q) {
  return String(q).replace(/"[^"]*"|(?<![\w*:-])[A-Za-z][A-Za-z]{4,}(?![\w*:-])/g, m => m.startsWith('"') || OPS.test(m) ? m : (b => (b.length >= 4 ? b : m) + '*')(m.replace(/(ies|es|s|ing|ed)$/i, '')));
}
// The Europe PMC expression for a topic and its settings.
export function buildQuery(T) {
  const o = optsOf(T), core = o.stems ? stemQuery(T.query) : T.query;
  let q = o.field === 'all' ? `(${core})` : `TITLE_ABS:(${core})`;
  const y0 = parseInt(o.y0, 10) || 0, y1 = parseInt(o.y1, 10) || 0;
  if (y0 || y1) q += ` AND PUB_YEAR:[${y0 || 1800} TO ${y1 || new Date().getFullYear() + 1}]`;
  if (o.types === 'trials_reviews') q += ' AND (PUB_TYPE:"randomized controlled trial" OR PUB_TYPE:"clinical trial" OR PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis")';
  else if (o.types === 'trials') q += ' AND (PUB_TYPE:"randomized controlled trial" OR PUB_TYPE:"clinical trial")';
  else if (o.types === 'reviews') q += ' AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"review")';
  if (o.eng) q += ' AND LANG:eng';
  if (o.noPre) q += ' NOT SRC:PPR';
  const ex = String(o.excl || '').split(/[,;]/).map(x => x.trim().replace(/"/g, '')).filter(Boolean).map(x => /\s/.test(x) ? `"${x}"` : x);
  if (ex.length) q += ` NOT TITLE_ABS:(${ex.join(' OR ')})`;
  return q;
}
// Spelling: Wikipedia's search suggestion for each word (Europe PMC does not correct spelling). Returns null when nothing changes.
export async function spellCheck(query) {
  const words = [...new Set((String(query).match(/[A-Za-z][A-Za-z]{4,}/g) || []).filter(w => !OPS.test(w)))].slice(0, 12);
  const fixes = [];
  await Promise.all(words.map(async w => {
    try {
      const r = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(w)}&srinfo=suggestion&srlimit=1&srwhat=text&format=json&origin=*`);
      const sug = (await r.json())?.query?.searchinfo?.suggestion;
      if (sug && /^[a-z-]+$/i.test(sug) && stemBase(sug) !== stemBase(w) && editDist(sug, w) <= 2) fixes.push([w, sug]);
    } catch { /* optional */ }
  }));
  if (!fixes.length) return null;
  let fixed = String(query); for (const [a, b] of fixes) fixed = fixed.replace(new RegExp(`\\b${a}\\b`, 'g'), b);
  return { fixes, fixed };
}
// ---------- registered trials (ClinicalTrials.gov) ----------
const ONGOING = new Set(['recruiting', 'active not recruiting', 'active, not recruiting', 'not yet recruiting', 'enrolling by invitation']);
// finished at least two years ago, no results posted, and no paper found that names the trial
const ended2y = t => (t.st === 'completed' || t.st === 'terminated') && t.done && new Date(t.done) < Date.now() - 2 * 365.25 * 864e5;
const unreported = (t, linked) => ended2y(t) && !t.res && !linked.has(t.id) && !(t.pubN > 0);
const STOPPED = new Set(['terminated', 'withdrawn', 'suspended']);
const CT_FIELDS = 'NCTId,BriefTitle,Condition,InterventionName,OverallStatus,Phase,StudyType,EnrollmentCount,StartDate,PrimaryCompletionDate,CompletionDate,HasResults,LocationCountry,PrimaryOutcomeMeasure,LeadSponsorName';
const ctOf = st => {
  const p = st.protocolSection || {}, sm = p.statusModule || {};
  return { id: p.identificationModule?.nctId, t: String(p.identificationModule?.briefTitle || '').slice(0, 220), st: String(sm.overallStatus || '').replace(/_/g, ' ').toLowerCase(),
    ph: (p.designModule?.phases || []).map(x => x === 'NA' ? '' : x.replace(/_/g, ' ').toLowerCase().replace(/phase(\d)/, 'phase $1')).filter(Boolean).join('/'), ty: String(p.designModule?.studyType || '').toLowerCase(), n: p.designModule?.enrollmentInfo?.count ?? null,
    start: sm.startDateStruct?.date || '', pc: sm.primaryCompletionDateStruct?.date || '', done: sm.completionDateStruct?.date || '', res: !!st.hasResults,
    cty: [...new Set((p.contactsLocationsModule?.locations || []).map(l => l.country).filter(Boolean))].slice(0, 8),
    po: (p.outcomesModule?.primaryOutcomes || []).map(x => String(x.measure || '').slice(0, 140)).slice(0, 3), c: (p.conditionsModule?.conditions || []).slice(0, 5).map(x => String(x).slice(0, 80)), iv: (p.armsInterventionsModule?.interventions || []).map(x => String(x.name || '').slice(0, 80)).filter(Boolean).slice(0, 5), sp: String(p.sponsorCollaboratorsModule?.leadSponsor?.name || '').slice(0, 100) };
};
// ClinicalTrials.gov expands queries widely; keep a trial only if every AND part of the query (any of its OR words) appears in
// its title, conditions, interventions or primary outcomes.
function queryGroups(q) {
  return String(q).replace(/[()]/g, ' ').split(/\s+AND\s+/i).map(g => g.split(/\s+OR\s+/i).map(w => w.replace(/["*]/g, '').replace(/\bNOT\b.*$/i, '').trim().toLowerCase()).filter(Boolean)
    .map(w => w.split(/\s+/).map(x => x.length > 5 ? x.slice(0, Math.max(5, x.length - 3)) : x))).filter(g => g.length);
}
const onTopic = (t, groups) => { const txt = [t.t, ...(t.c || []), ...(t.iv || []), ...(t.po || [])].join(' ').toLowerCase(); return groups.every(g => g.some(words => words.every(w => txt.includes(w)))); };
async function scanRegistry(T, prog, stop, t0) {
  if (!optsOf(T).registry) return null;
  const cap = Math.min(T.cap, 10000), term = T.query.replace(/\*/g, '');
  let token = '', total = 0, got = 0, added = 0, changed = 0, off = 0;
  T.trials = T.trials || {};
  const groups = queryGroups(term);
  while (got < cap && !stop.stopped) {
    const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(term)}&pageSize=${Math.min(1000, cap - got)}&countTotal=true&fields=${CT_FIELDS}` + (token ? `&pageToken=${encodeURIComponent(token)}` : '');
    let j = null;
    for (let i = 0; i < 3 && !j; i++) { try { const r = await fetch(url); if (!r.ok) throw new Error('ClinicalTrials.gov answered ' + r.status); j = await r.json(); } catch (e) { if (i === 2) { if (!got) throw e; } else await wait(1500 * (i + 1)); } }
    if (!j) break;
    if (j.totalCount != null) total = j.totalCount;
    for (const raw of j.studies || []) {
      const x = ctOf(raw); if (!x.id) continue;
      if (groups.length && !onTopic(x, groups)) { off++; if (T.trials[x.id]) delete T.trials[x.id]; continue; }
      const o = T.trials[x.id];
      if (!o) { T.trials[x.id] = { ...x, first: t0, last: t0 }; added++; continue; }
      const ch = [];
      if (o.st !== x.st) ch.push(`Status: ${o.st || '?'} \u2192 ${x.st}`);
      if (!o.res && x.res) ch.push('Results posted');
      if (x.n && o.n !== x.n) ch.push(`Enrolment ${o.n ?? '?'} \u2192 ${x.n}`);
      if (o.done && x.done && o.done !== x.done) ch.push(`Completion date ${o.done} \u2192 ${x.done}`);
      T.trials[x.id] = { ...x, first: o.first, last: t0, log: [...(o.log || []), ...ch.map(text => ({ at: t0, text }))].slice(-10) };
      if (ch.length) changed++;
    }
    got += (j.studies || []).length;
    prog(`Registered trials: read ${got.toLocaleString()} of ${Math.min(cap, total).toLocaleString()} from ClinicalTrials.gov\u2026`);
    if (!j.nextPageToken || !(j.studies || []).length) break; token = j.nextPageToken;
  }
  // Is each finished trial without posted results named in any paper? (Europe PMC search for its NCT number)
  const linked = new Set(Object.values(T.studies).flatMap(x => x.regs || []));
  const todo = Object.values(T.trials).filter(t => ended2y(t) && !t.res && !linked.has(t.id) && (!t.pubChk || Date.now() - new Date(t.pubChk) > 30 * 864e5)).slice(0, 300);
  for (let i = 0; i < todo.length && !stop.stopped; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async t => { try { t.pubN = await epmcCount(`"${t.id}"`); t.pubChk = t0; } catch { /* try next scan */ } }));
    prog(`Registered trials: looking for papers that name ${Math.min(i + 6, todo.length)} of ${todo.length} finished trials\u2026`);
  }
  T.regScan = { at: t0, total, got, added, changed, off };
  return T.regScan;
}
// ---------- OpenAlex: journals that Europe PMC does not index (no PubMed ID) ----------
const w2a = w => {
  let abs = ''; const inv = w.abstract_inverted_index;
  if (inv) { const arr = []; for (const [word, pos] of Object.entries(inv)) for (const p of pos) arr[p] = word; abs = arr.filter(Boolean).join(' '); }
  return { id: String(w.id || '').split('/').pop(), source: 'OA', title: w.title || 'Untitled', year: w.publication_year, journal: w.primary_location?.source?.display_name || '',
    doi: w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//i, '') : null, abstractHtml: abs, pubTypes: w.type === 'review' ? ['review'] : [], citedBy: w.cited_by_count || 0, language: w.language, mesh: [], keywords: [], corrections: [] };
};
async function scanOpenAlex(T, prog, stop, t0, seenKeys, readOne) {
  const o = optsOf(T); if (!o.openalex) return null;
  const cap = Math.min(Math.ceil(T.cap / 2), 5000);
  const f = [`title_and_abstract.search:${T.query.replace(/[*,]/g, ' ')}`, 'has_pmid:false', o.noPre ? 'type:article|review' : 'type:article|review|preprint'];
  const y0 = parseInt(o.y0, 10) || 0, y1 = parseInt(o.y1, 10) || 0;
  if (y0 || y1) f.push(`publication_year:${y0 || 1800}-${y1 || new Date().getFullYear() + 1}`);
  if (o.eng) f.push('language:en');
  const dois = new Set(Object.values(T.studies).map(x => x.doi).filter(Boolean));
  let cursor = '*', got = 0, added = 0, total = 0;
  while (got < cap && !stop.stopped) {
    const url = oaUrl(`https://api.openalex.org/works?filter=${encodeURIComponent(f.join(','))}&per-page=200&cursor=${encodeURIComponent(cursor)}&select=id,doi,title,publication_year,primary_location,abstract_inverted_index,cited_by_count,type,language`);
    let j = null;
    for (let i = 0; i < 3 && !j; i++) { try { const r = await fetch(url); if (!r.ok) throw new Error('OpenAlex answered ' + r.status); j = await r.json(); } catch (e) { if (i === 2) { if (!got) throw e; } else await wait(1500 * (i + 1)); } }
    if (!j) break;
    total = j.meta?.count || total;
    for (const w of j.results || []) {
      const a = w2a(w); if (a.doi && dois.has(a.doi.toLowerCase())) continue;
      const r = readOne(a, 'OpenAlex'); seenKeys.push(r.key); if (r.added) added++;
    }
    got += (j.results || []).length;
    prog(`OpenAlex: read ${got.toLocaleString()} of ${Math.min(cap, total).toLocaleString()} studies outside PubMed\u2026`);
    if (!j.meta?.next_cursor || !(j.results || []).length) break; cursor = j.meta.next_cursor;
  }
  return { total, got, added };
}
// Comparators named in an abstract
const COMPS = [['placebo or sham', /\bplacebo|\bsham\b/], ['usual care, waitlist or no treatment', /\busual care|\bstandard care|\bwait(?:ing)?[- ]?list|\bno[- ]treatment\b|\bno intervention\b|\battention control/], ['another active treatment', /\b(?:versus|vs\.?|compared (?:with|to)|head[- ]to[- ]head)\b/]];
const SR = 'Systematic review / meta-analysis', RCT = 'Randomised trial';
const PRIMARY = new Set([RCT, 'Quasi-experimental / controlled study', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey', 'Observational (other)', 'Diagnostic / measurement study', 'Laboratory / experimental', 'Qualitative', 'Case report / series']);
const DIR = { effect: ['Effect or association reported', 'ok'], null: ['No difference reported', 'warn'], mixed: ['Mixed', ''], unclear: ['Not clear from the abstract', ''] };
const GROUPS = [
  ['children', 'Children and adolescents', /\b(child|children|childhood|adolescen\w*|paediatric|pediatric|infant\w*|toddler\w*|youth|school-?age\w*|teenager\w*|neonat\w*)\b/],
  ['older', 'Older adults', /\b(older adults?|older people|elderly|geriatric|aged (6[5-9]|[7-9]\d)|over 65|≥ ?65|nursing home)\b/],
  ['women', 'Women, pregnancy', /\b(women|woman|female participants|pregnan\w*|maternal|postpartum|menopaus\w*)\b/],
  ['lmic', 'Low- and middle-income settings', /\b(low[- ] and middle[- ]income|lmics?|low[- ]income countr\w*|sub-saharan|africa\w*|india\w*|pakistan\w*|bangladesh\w*|nigeria\w*|kenya\w*|ethiopia\w*|uganda\w*|tanzania\w*|ghana\w*|nepal\w*|malawi\w*|rwanda\w*|vietnam\w*|indonesia\w*|brazil\w*|peru\w*|haiti\w*)\b/],
];
const OUTS = [
  ['longterm', 'Follow-up of 12 months or more'],
  ['qol', 'Quality of life or patient-reported outcomes', /\b(quality of life|qol|hrqol|patient-reported|proms?|wellbeing|well-being|satisfaction)\b/],
  ['safety', 'Adverse events, harms, safety', /\b(adverse (events?|effects?|reactions?)|harms?|safety|side[- ]effects?|complications?|tolerab\w*)\b/],
  ['cost', 'Costs, cost-effectiveness', /\b(cost|costs|cost-effective\w*|economic evaluation|qaly|budget impact)\b/],
];
const GENERIC_MESH = new Set('humans|female|male|adult|middle aged|aged|aged, 80 and over|animals|child|adolescent|young adult|infant|child, preschool|infant, newborn|treatment outcome|retrospective studies|prospective studies|cross-sectional studies|risk factors|cohort studies|follow-up studies|surveys and questionnaires|time factors|incidence|prevalence|case-control studies|reproducibility of results|mice|rats|pregnancy|united states|china|severity of illness index|longitudinal studies|logistic models|multivariate analysis|odds ratio|randomized controlled trials as topic|double-blind method|single-blind method|sensitivity and specificity|age factors|sex factors'.split('|'));
const REG = /\b(NCT\d{8}|ISRCTN\d{8}|ACTRN\d{14}|ChiCTR[-\w]{6,}|CTRI\/\d{4}\/\d{2,3}\/\d{4,6}|DRKS\d{8}|IRCT\d{6,}N?\d*|EUCTR\d{4}-\d{6}-\d{2}|JPRN-\w+|KCT\d{7}|PACTR\d{15}|TCTR\d{11}|CRD\d{11}|NTR\d{3,5}|UMIN\d{9})\b/g;

const nowIso = () => new Date().toISOString();
const num = x => Number(String(x).replace(/,/g, ''));
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const fmtD = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const plural = (n, w) => `${Number(n).toLocaleString()} ${n === 1 ? w : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's'}`;
// Named instruments whose names contain "and" or commas, kept whole before outcome lists are split
const INSTR = [[/western ontario and mc ?master universit(?:y|ies)(?: osteoarthritis index)?|\bwomac\b/gi, 'WOMAC'], [/timed[- ]up[- ]and[- ]go(?: test)?|\btug\b/gi, 'timed up and go test'], [/knee injury and osteoarthritis outcome score|\bkoos\b/gi, 'KOOS'], [/hospital anxiety and depression scale|\bhads\b/gi, 'HADS'], [/activities of daily living/gi, 'activities of daily living'], [/short[- ]form[- ]?36|\bsf-36\b/gi, 'SF-36']];
const keyOfA = a => a.pmid ? 'MED:' + a.pmid : a.pmcid || (a.doi ? 'DOI:' + a.doi.toLowerCase() : `${a.source}:${a.id}`);
const paperHref = s => s.pmcid ? '#paper/' + s.pmcid : s.pmid ? '#paper/' + encodeURIComponent('MED:' + s.pmid) : s.source === 'PPR' ? '#paper/' + encodeURIComponent('PPR:' + s.id) : s.doi ? 'https://doi.org/' + s.doi : '#';
const tkey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w.length > 2).slice(0, 12).join(' ');

// ---------- reading one study (automatic, from the record and the abstract) ----------
const sentencesOf = t => String(t || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z(\d])/).map(x => x.trim()).filter(x => x.length > 15);
const AIM = /\b(aim(s|ed)?|objectives?|purpose|we (sought|aimed|investigated|examined|evaluated|assessed|compared|explored|tested|hypothesi[sz]ed)|this (study|trial|review|analysis) (aims?|investigated|examined|evaluated|assessed|compared|explored|sought)|to (determine|assess|evaluate|investigate|examine|compare|explore|estimate|quantify) (whether|if|the))\b/i;
const CONC = /\b(conclu\w*|in summary|overall,|these (findings|results|data) (suggest|indicate|show)|our (findings|results|data) (suggest|indicate|show)|we found|this study (shows|suggests|demonstrates))\b/i;
const NULLD = /\bno (statistically )?significant (difference|differences|effect|effects|association|associations|change|changes|improvement|benefit|reduction|increase|correlation)|did not (significantly )?(differ|improve|reduce|increase|change|affect|predict|show|alter|decrease)|(was|were) not (significantly )?(associated|different|effective|related|correlated)|not significantly (different|associated|related)|no (clear |clinically (meaningful |relevant )?)?(benefit|effect|difference)|similar (between|in both|across)|comparable between|no association\b/i;
const EFFD = /\bsignificant(ly)? (improv|reduc|increas|decreas|higher|lower|greater|better|worse|associat|differ|predict|correlat|shorter|longer)|\b(improved|reduced|increased|decreased|lowered|enhanced|attenuated|prevented)\b|\b(was|were) (positively |negatively |independently |significantly )?associated with|\beffective in\b|\bp\s*[<≤]\s*0?\.0[0-5]\b/i;

function followMonths(t) {
  let best = 0;
  const re = /(\d+(?:\.\d+)?)[- ]?(years?|yrs?|months?|weeks?)[- ](?:of )?(?:follow[- ]?up|post[- ]?(?:intervention|treatment|operative|surgery)|after)|follow[- ]?up (?:of|at|period of|duration of|lasting)? ?(?:up to |a median of |a mean of )?(\d+(?:\.\d+)?) ?(years?|yrs?|months?|weeks?)/gi;
  let m; while ((m = re.exec(t))) { const v = num(m[1] || m[3]), u = (m[2] || m[4]).toLowerCase(); const mo = /^y/.test(u) ? v * 12 : /^m/.test(u) ? v : v / 4.35; if (mo < 600) best = Math.max(best, mo); }
  return best;
}
function sampleSize(t) {
  const c = [];
  let m; const r1 = /\bn\s*=\s*(\d[\d,]*)/gi; while ((m = r1.exec(t))) c.push(num(m[1]));
  const r2 = /\b(\d[\d,]{1,9})\s+(?:\w+\s){0,2}(patients|participants|subjects|adults|children|adolescents|women|men|individuals|people|persons|athletes|students|infants|newborns|cases|respondents|volunteers|players|mothers|pregnancies|eyes|knees|residents|workers|veterans|households|families|survivors|users|smokers|runners|older adults)\b/gi;
  while ((m = r2.exec(t))) c.push(num(m[1]));
  const ok = c.filter(x => Number.isFinite(x) && x >= 2 && x < 5e7 && !(x >= 1900 && x <= 2100 && c.length > 1));
  return ok.length ? Math.max(...ok) : null;
}
function outcomesOf(t) {
  const out = [];
  const re = /\b(?:primary|secondary|main|co-primary)?\s*(?:outcomes?|end ?points?|outcome measures?)\s+(?:measures?\s+)?(?:was|were|included|comprised|consisted of|are|is)\s+(?:the\s+)?([^.;]{4,220})/gi;
  let m; while ((m = re.exec(t)) && out.length < 12) {
    let txt = m[1]; for (const [re2, name] of INSTR) txt = txt.replace(re2, name.replace(/ and /g, ' \u0001 '));
    for (let p of txt.split(/,|;|\band\b|\bas well as\b/)) {
      p = p.replace(/\(.*?\)/g, '').replace(/\s*\([^)]*$/, '').replace(/^[^(]*\)\s*/, '').replace(/^\s*(the|changes? in|change from baseline in|incidence of|rates? of|levels? of|scores? on|measured by|assessed by)\s+/i, '').trim().toLowerCase();
      p = p.replace(/\u0001/g, 'and').replace(/\s+(assessed|measured|evaluated|collected|recorded|at baseline|at \d+|after|over|during|using)\b.*$/, '').replace(/\s+/g, ' ').trim().replace(/\b(womac|koos|hads|sf-36)\b/g, x => x.toUpperCase());
      if (p.length >= 3 && p.length <= 70 && !/^\d/.test(p) && !/^(assessed|measured|evaluated|collected|recorded|obtained|at baseline|baseline|at \d|after|before|during|using|with|by)\b/.test(p)) out.push(p);
    }
  }
  return [...new Set(out)].slice(0, 10);
}
export function readStudy(a) {
  const secs = abstractSections(a.abstractHtml);
  const all = secs.map(s => s.text).join(' ');
  const sec = re => secs.filter(s => re.test(s.title)).map(s => s.text).join(' ');
  const S = sentencesOf(all), low = all.toLowerCase();
  const question = (sentencesOf(sec(/objective|aim|purpose|question/i)).find(x => AIM.test(x)) || S.find(x => AIM.test(x)) || sentencesOf(sec(/objective|aim|purpose/i))[0] || '').slice(0, 400);
  const methods = (sec(/method|design|setting|participants|patients|intervention|measure|data source|study selection|eligib/i) || S.filter(x => /\b(randomi[sz]ed|recruited|enrolled|included|cohort|we (analy[sz]ed|conducted|performed|used)|data (were|was) (collected|obtained)|participants|questionnaire|searched)\b/i.test(x)).slice(0, 3).join(' ')).slice(0, 700);
  const results = sec(/result|finding/i) || S.filter(x => /\b(p ?[<=>]|95% ?ci|significant|associated|odds|risk|hazard|mean|differ)/i.test(x)).join(' ');
  const conclusion = (sec(/conclu|interpretation|implication|significance/i) || S.filter(x => CONC.test(x)).slice(-1)[0] || S.slice(-1)[0] || '').slice(0, 500);
  const dt = (results + ' ' + conclusion).toLowerCase();
  const isNull = NULLD.test(dt), isEff = EFFD.test(dt.replace(NULLD, ' '));
  const direction = isNull && isEff ? 'mixed' : isEff ? 'effect' : isNull ? 'null' : 'unclear';
  const pt = (a.pubTypes || []).map(x => String(x).toLowerCase());
  let design = pt.some(x => /meta-analysis|systematic review/.test(x)) ? SR : pt.includes('randomized controlled trial') ? RCT : designOf(all, a.source === 'PPR' ? 'preprint' : '', a.title);
  if (pt.some(x => /retraction of publication|published erratum/.test(x))) design = 'Notice (erratum or retraction)';
  const corr = (a.corrections || []).map(c => ({ type: c.type || '', ref: String(c.reference || '').slice(0, 200), id: c.id || '', src: c.source || '' }));
  const ct = corr.map(c => c.type.toLowerCase());
  const months = followMonths(all);
  const regs = [...new Set((all.match(REG) || []).map(x => x.toUpperCase()))].slice(0, 6);
  return {
    key: keyOfA(a), id: a.id, source: a.source, pmid: a.pmid, pmcid: a.pmcid, doi: a.doi ? a.doi.toLowerCase() : null,
    title: a.title, year: Number(a.year) || null, journal: a.journal, citedBy: a.citedBy || 0, oa: !!a.isOA, lang: a.language,
    design, question, methods, outcomes: outcomesOf(all), n: sampleSize(all), followMonths: months || null, longterm: months >= 12 || /\blong[- ]term\b/.test(low),
    groups: GROUPS.filter(([, , re]) => re.test(low)).map(g => g[0]), outs: OUTS.filter(([k, , re]) => re && re.test(low)).map(o => o[0]).concat(months >= 12 || /\blong[- ]term\b/.test(low) ? ['longterm'] : []),
    direction, conclusion, effects: extractEffects(all).slice(0, 8).map(e => ({ measure: e.measure, est: e.est, lo: e.lo, hi: e.hi, raw: e.raw.slice(0, 160) })),
    regs, comp: (c => c.length > 1 ? c.filter(x => x !== 'another active treatment') : c)(COMPS.filter(([, re]) => re.test(low)).map(c => c[0])), via: a.source === 'OA' ? 'OpenAlex' : 'Europe PMC', mesh: (a.mesh || []).slice(0, 25), keywords: (a.keywords || []).slice(0, 15).map(k => String(k).toLowerCase()),
    preprint: a.source === 'PPR', corrections: corr,
    retracted: pt.includes('retracted publication') || ct.some(x => /retraction in/.test(x)), concern: ct.some(x => /expression of concern in/.test(x)),
    corrected: ct.some(x => /erratum in|corrected and republished in|correction in/.test(x)), updatedBy: ct.some(x => /update in/.test(x)), updateOf: ct.some(x => /update of/.test(x)),
  };
}

// What changed in a study between two scans.
function studyChanges(o, s) {
  const ch = [];
  if (s.retracted && !o.retracted) ch.push('Retracted');
  if (s.concern && !o.concern) ch.push('Expression of concern published');
  if (s.corrected && !o.corrected) ch.push('Correction (erratum) published');
  if (s.updatedBy && !o.updatedBy) ch.push('A newer version (update) was published');
  if (s.design !== o.design && !o.manual?.design) ch.push(`Design now read as ${s.design} (was ${o.design})`);
  if ((s.citedBy || 0) - (o.citedBy || 0) >= 5) ch.push(`Citations ${o.citedBy} \u2192 ${s.citedBy}`);
  if (s.published && !o.published) ch.push('Preprint now has a journal version');
  if ((s.versionCount || 0) > (o.versionCount || 0) && o.versionCount) ch.push(`Preprint version ${o.versionCount} \u2192 ${s.versionCount}`);
  return ch;
}
// a study's working values: corrections a person made override the automatic reading
const val = (s, k) => s.manual && s.manual[k] !== undefined && s.manual[k] !== '' ? s.manual[k] : s[k];
const live = T => Object.values(T.studies).filter(s => !val(s, 'excluded') && val(s, 'design') !== 'Notice (erratum or retraction)');

// ---------- the topic's evidence model ----------
function buildModel(T) {
  const st = live(T);
  const byDesign = {}; for (const s of st) { const d = val(s, 'design'); byDesign[d] = (byDesign[d] || 0) + 1; }
  const dir = {}; for (const s of st) { const d = val(s, 'design'); if (!PRIMARY.has(d) && d !== SR) continue; dir[d] ??= { effect: 0, null: 0, mixed: 0, unclear: 0 }; dir[d][val(s, 'direction')]++; }
  const terms = {}; for (const s of st) for (const o of val(s, 'outcomes') || []) terms[o] = (terms[o] || 0) + 1;
  const topOutcomes = Object.entries(terms).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const medN = {}; for (const d of Object.keys(byDesign)) { const m = median(st.filter(s => val(s, 'design') === d).map(s => Number(val(s, 'n')))); if (m != null) medN[d] = m; }
  const years = {}; for (const s of st) if (s.year) years[s.year] = (years[s.year] || 0) + 1;
  const flags = { retracted: st.filter(s => s.retracted).length, concern: st.filter(s => s.concern).length, corrected: st.filter(s => s.corrected).length, preprints: st.filter(s => s.preprint).length,
    publishedPreprints: st.filter(s => s.preprint && s.published).length, updated: st.filter(s => s.updatedBy).length, registered: st.filter(s => s.regs?.length).length, checked: st.filter(s => s.checked).length };
  const trials = dir[RCT] || { effect: 0, null: 0, mixed: 0, unclear: 0 }, nT = byDesign[RCT] || 0, nS = byDesign[SR] || 0;
  const best = nS ? `${plural(nS, 'systematic review')} and ${plural(nT, 'randomised trial')}` : nT ? plural(nT, 'randomised trial') + ', no systematic review' : 'no randomised trials or systematic reviews';
  const statement = `${plural(st.length, 'study')} in the pile. Strongest designs: ${best}.` + (nT ? ` Among the trials, the abstracts report an effect or association in ${trials.effect}, no difference in ${trials.null}, mixed results in ${trials.mixed} and are unclear in ${trials.unclear}.` : '')
    + (topOutcomes.length ? ` Most measured outcomes: ${topOutcomes.slice(0, 4).map(x => x[0]).join(', ')}.` : '');
  const m = { at: nowIso(), n: st.length, byDesign, dir, topOutcomes, medN, years, flags, statement };
  m.sig = JSON.stringify([m.n, m.byDesign, m.dir, m.topOutcomes.slice(0, 6).map(x => x[0]), m.flags]);
  return m;
}
function diffModels(a, b) {
  if (!a) return ['First model of this topic'];
  const out = [];
  if (a.n !== b.n) out.push(`Studies ${a.n.toLocaleString()} \u2192 ${b.n.toLocaleString()}`);
  for (const d of new Set([...Object.keys(a.byDesign), ...Object.keys(b.byDesign)])) { const x = a.byDesign[d] || 0, y = b.byDesign[d] || 0; if (x !== y && (d === RCT || d === SR || Math.abs(y - x) >= 3)) out.push(`${d}: ${x} \u2192 ${y}`); }
  for (const d of [RCT, SR]) {
    const x = a.dir[d], y = b.dir[d]; if (!x || !y) continue;
    const tx = x.effect + x.null + x.mixed + x.unclear, ty = y.effect + y.null + y.mixed + y.unclear;
    const px = pct(x.null, tx), py = pct(y.null, ty);
    if (Math.abs(px - py) >= 10) out.push(`${d}: share reporting no difference ${px}% \u2192 ${py}%`);
    else { const L = { effect: 'effect or association', null: 'no difference', mixed: 'mixed', unclear: 'unclear' }; const ch = Object.keys(L).filter(k => x[k] !== y[k]).map(k => `${L[k]} ${x[k]} \u2192 ${y[k]}`); if (ch.length) out.push(`${d}, what the abstracts report: ${ch.join(', ')}`); }
  }
  const ta = new Set(a.topOutcomes.slice(0, 6).map(x => x[0])); const nt = b.topOutcomes.slice(0, 6).map(x => x[0]).filter(x => !ta.has(x)); if (nt.length) out.push('New among the most measured outcomes: ' + nt.join(', '));
  for (const [k, l] of [['retracted', 'Retracted'], ['concern', 'Expressions of concern'], ['corrected', 'Corrected'], ['publishedPreprints', 'Preprints now published'], ['updated', 'Studies with a newer version']]) if ((a.flags[k] || 0) !== (b.flags[k] || 0)) out.push(`${l}: ${a.flags[k] || 0} \u2192 ${b.flags[k] || 0}`);
  if (!out.length) out.push('Small changes in the counts (designs, flags or the order of outcomes)');
  return out;
}

// ---------- terms rising and fading over time (MeSH headings and author keywords) ----------
function termTrends(T) {
  const st = live(T).filter(s => s.year); if (st.length < 20) return { rising: [], fading: [] };
  const maxY = Math.max(...st.map(s => s.year)), cut = maxY - 2;
  const recent = st.filter(s => s.year >= cut), older = st.filter(s => s.year < cut); if (recent.length < 5 || older.length < 5) return { rising: [], fading: [] };
  const cnt = list => { const c = {}; for (const s of list) for (const t of new Set([...s.mesh.map(x => String(x).toLowerCase()), ...s.keywords])) if (!GENERIC_MESH.has(t) && t.length > 2) c[t] = (c[t] || 0) + 1; return c; };
  const cr = cnt(recent), co = cnt(older), out = [];
  for (const t of new Set([...Object.keys(cr), ...Object.keys(co)])) {
    const r = (cr[t] || 0) / recent.length, o = (co[t] || 0) / older.length;
    if ((cr[t] || 0) + (co[t] || 0) < 4) continue;
    out.push({ t, r, o, ratio: (r + .01) / (o + .01), nr: cr[t] || 0, no: co[t] || 0 });
  }
  return { rising: out.filter(x => x.ratio >= 2 && x.nr >= 3).sort((a, b) => b.ratio - a.ratio).slice(0, 12), fading: out.filter(x => x.ratio <= .5 && x.no >= 3).sort((a, b) => a.ratio - b.ratio).slice(0, 8), cut, maxY };
}

// ---------- gaps, hypotheses, modified protocols (rules over the pile's counts) ----------
// Reasons for a gap (Robinson, Saldanha, McKoy. J Clin Epidemiol 2011;64:1325, PMID 21937195) and the PICOS element it concerns.
export const REASONS = { A: 'Insufficient or imprecise information', B: 'Biased information', C: 'Inconsistent results', D: 'Not the right information' };
const KIND = { design: ['B', 'Study design'], power: ['A', 'Population size'], conflict: ['C', 'Outcome'], synthesis: ['A', 'Synthesis'], population: ['D', 'Population'], outcome: ['D', 'Outcome'],
  measurement: ['C', 'Outcome'], identification: ['B', 'Study design'], integrity: ['B', 'Study design'], versions: ['B', 'Publication'], trend: ['A', 'Time'], update: ['A', 'Synthesis'],
  comparator: ['D', 'Comparison'], registry: ['B', 'Publication'], ongoing: ['A', 'Time'], earlystop: ['A', 'Study design'], setting: ['D', 'Setting'] };
// Study type for the EPICOT+ research recommendation (Brown et al. BMJ 2006;333:804)
const STUDY = { design: 'Randomised controlled trial (pilot, then definitive)', power: 'Adequately powered multicentre randomised trial', conflict: 'Individual participant data meta-analysis, or a trial stratified by the suspected moderator',
  synthesis: 'Registered systematic review with meta-analysis', population: 'Randomised trial or prospective cohort in this group', outcome: 'Trial or cohort that measures the missing outcome', measurement: 'Core outcome set (Delphi), then trials that use it',
  identification: 'Registry audit of the published trials', integrity: 'Sensitivity re-analysis without the questioned studies', versions: 'Meta-research comparing preprints with journal versions', trend: 'Scoping or systematic review',
  update: 'Updated or living systematic review', comparator: 'Head-to-head randomised trial', registry: 'Meta-research: registry-to-publication tracing', ongoing: 'Prospective meta-analysis', earlystop: 'Feasibility study with an embedded recruitment trial (SWAT)', setting: 'Multinational randomised trial' };
function findGaps(T) {
  const st = live(T), M = T.models.at(-1) || buildModel(T), n = st.length; if (n < 5) return [];
  const prim = st.filter(s => PRIMARY.has(val(s, 'design')));
  const nT = M.byDesign[RCT] || 0, nS = M.byDesign[SR] || 0, topic = T.name;
  const out1 = M.topOutcomes[0]?.[0] || 'the main outcome';
  const groupN = Object.fromEntries(GROUPS.map(([k]) => [k, st.filter(s => (val(s, 'groups') || []).includes(k)).length]));
  const G = [];
  const add = (kind, title, finding, hypothesis, protocol, sev = 2, extra = {}) => G.push({ kind, title, finding, hypothesis, protocol, sev, reason: KIND[kind]?.[0] || 'A', picos: KIND[kind]?.[1] || '', design: STUDY[kind] || '', ...extra });
  if (nT < 2 && prim.length >= 5) add('design', 'Few or no randomised trials', `${plural(nT, 'randomised trial')} among ${plural(prim.length, 'primary study')}; the evidence is mostly ${Object.entries(M.byDesign).filter(([d]) => PRIMARY.has(d)).sort((a, b) => b[1] - a[1])[0]?.[0].toLowerCase() || 'observational'}.`,
    `The associations reported for ${topic} hold when allocation is randomised (they are not explained by confounding).`,
    `A pilot randomised controlled trial (feasibility: recruitment, retention, adherence), then a definitive trial. Primary outcome: ${out1}. Register the protocol and the analysis plan before recruiting (SPIRIT, CONSORT); size it from the effect sizes quoted in this pile.`, 3);
  const trials = st.filter(s => val(s, 'design') === RCT); const mN = median(trials.map(s => Number(val(s, 'n'))));
  if (trials.length >= 3 && mN != null && mN < 100) add('power', 'Trials are small', `Median sample size of the ${trials.length} trials with a reported size: ${mN}. Small trials miss moderate effects and overstate the ones they find.`,
    `The effect of ${topic} on ${out1} is smaller than the small trials suggest, but still clinically relevant.`, 'An adequately powered, multicentre trial with a pre-specified minimal clinically important difference; or a prospective meta-analysis that harmonises the outcome across planned trials.');
  const d = M.dir[RCT]; if (d) { const tot = d.effect + d.null + d.mixed; if (tot >= 4 && d.effect >= tot * .3 && d.null >= tot * .3) add('conflict', 'Trials disagree', `Trial abstracts report an effect in ${d.effect} and no difference in ${d.null} (mixed: ${d.mixed}). The pile does not say why.`,
    `The disagreement is explained by a moderator: dose or intensity, population, follow-up length, or how ${out1} was measured.`, 'Pre-specified subgroup analysis or meta-regression on those moderators; better, an individual participant data meta-analysis. A new trial could stratify randomisation by the suspected moderator.', 3); }
  if (nS === 0 && prim.length >= 10) add('synthesis', 'No systematic review', `${plural(prim.length, 'primary study')} and no systematic review or meta-analysis in the pile.`, `Pooled, the studies on ${topic} show a consistent direction for ${out1}.`, 'A registered systematic review (PROSPERO; PRISMA 2020), with risk of bias per study and GRADE certainty. The Research hub can run and record the search.');
  for (const [k, label] of GROUPS.map(g => [g[0], g[1]])) if (groupN[k] <= Math.max(1, n * .03)) add('population', `${label} barely studied`, `${groupN[k]} of ${n} abstracts mention ${label.toLowerCase()}.`, `The effect of ${topic} differs in ${label.toLowerCase()} from that in the populations studied so far.`, `A study in ${label.toLowerCase()} (trial if feasible, otherwise a prospective cohort), or a pre-specified subgroup in the next trial, with recruitment targets for this group.`, 1, { pop: label.toLowerCase() });
  const has = k => st.filter(s => (val(s, 'outs') || []).includes(k)).length;
  if (has('longterm') < Math.max(2, n * .1)) add('outcome', 'Little long-term follow-up', `${has('longterm')} of ${n} abstracts report follow-up of 12 months or more, or call it long-term.`, `Effects of ${topic} on ${out1} fade (or grow) after 12 months.`, 'Extend follow-up of an existing cohort or trial to at least 12 months, with planned retention measures and outcome assessment blinded to group.');
  if (has('safety') < Math.max(2, n * .1)) add('outcome', 'Harms rarely reported', `${has('safety')} of ${n} abstracts mention adverse events, harms or safety.`, `${topic} has harms that the current studies do not capture.`, 'Pre-specify adverse-event collection and reporting (CONSORT Harms 2022) in new protocols; pool harms from existing trials\u2019 full reports and registries.');
  if (has('qol') < Math.max(2, n * .1)) add('outcome', 'Few patient-reported outcomes', `${has('qol')} of ${n} abstracts mention quality of life or patient-reported outcomes.`, `Changes in ${out1} translate into changes people notice in daily life.`, 'Add a validated patient-reported outcome (from a core outcome set if one exists; see COMET) as a secondary outcome.', 1);
  if (has('cost') < Math.max(1, n * .03) && nT >= 2) add('outcome', 'No economic evidence', `${has('cost')} of ${n} abstracts mention costs or cost-effectiveness.`, `${topic} is cost-effective compared with usual care.`, 'A trial-based economic evaluation (CHEERS 2022) alongside the next trial.', 1);
  const distinct = new Set(st.flatMap(s => val(s, 'outcomes') || [])).size, withOut = st.filter(s => (val(s, 'outcomes') || []).length).length;
  if (withOut >= 8 && distinct >= withOut * .8 && M.topOutcomes[0][1] <= Math.max(3, withOut * .2)) add('measurement', 'Outcomes are measured in many different ways', `${withOut} abstracts name their outcomes, using ${distinct} different outcome phrases; the most common appears in only ${M.topOutcomes[0][1]}.`, `Results look inconsistent partly because studies measure different outcomes.`, 'Agree a core outcome set (COMET method: Delphi with patients and clinicians) and use it in new studies.', 1);
  if (nT) { const reg = trials.filter(s => s.regs?.length).length; if (reg < trials.length * .5) add('identification', 'Trial registration often not stated', `${reg} of ${trials.length} trial abstracts give a registration number.`, 'Unregistered or unreported-registration trials report larger effects (selective reporting).', 'Check registries (Trial record page) for each trial; in new trials, register before enrolment and report the number in the abstract.', 1); }
  const flagged = st.filter(s => s.retracted || s.concern);
  if (flagged.length) add('integrity', 'Retracted or questioned studies in the pile', `${flagged.length} stud${flagged.length === 1 ? 'y is' : 'ies are'} retracted or under an expression of concern: ${flagged.slice(0, 3).map(s => `"${s.title.slice(0, 60)}"`).join(', ')}.`, 'Conclusions that rely on these studies change when they are removed.', 'Re-run any synthesis without them (sensitivity analysis) and note which reviews cite them.', 3);
  const unpub = st.filter(s => s.preprint && !s.published && s.year && s.year <= new Date().getFullYear() - 2);
  if (unpub.length >= 2) add('versions', 'Old preprints never published', `${unpub.length} preprints from two or more years ago have no journal version on record.`, 'Preprints with no difference reported are less likely to reach a journal (publication bias).', 'Compare the direction of published and unpublished preprints; contact authors; include preprints in reviews with a sensitivity analysis.', 1);
  const yrs = M.years, Y = new Date().getFullYear(), last3 = [Y - 1, Y - 2, Y - 3].reduce((a, y) => a + (yrs[y] || 0), 0), prev3 = [Y - 4, Y - 5, Y - 6].reduce((a, y) => a + (yrs[y] || 0), 0);
  if (prev3 >= 10 && last3 < prev3 * .6) add('trend', 'Research activity is falling', `${last3} studies in ${Y - 3}\u2013${Y - 1} against ${prev3} in ${Y - 6}\u2013${Y - 4}.`, 'The question is considered settled, or attention moved to a related question (see rising terms).', 'Before a new primary study, check whether a recent review settled it; if not, a registered review is the cheapest next step.', 1);
  // the newest systematic review predates many trials
  if (nS) {
    const srY = st.filter(s => val(s, 'design') === SR && s.year).map(s => s.year), lastSR = srY.length ? Math.max(...srY) : 0, after = trials.filter(s => s.year > lastSR).length;
    if (lastSR && after >= 5) add('update', 'Newest review predates many trials', `The newest systematic review in the pile is from ${lastSR}; ${after} randomised trials were published after it.`,
      `Adding the newer trials changes the pooled estimate, or its certainty, for ${out1}.`, 'An updated systematic review, or a living review that adds trials as they appear, with a cumulative meta-analysis showing when the answer stabilised.', 2);
  }
  // comparators
  if (trials.length >= 5) {
    const c = k => trials.filter(s => (s.comp || []).includes(k)).length, pl = c('placebo or sham'), uc = c('usual care, waitlist or no treatment'), ac = c('another active treatment');
    if (ac <= trials.length * .1) add('comparator', 'Few head-to-head comparisons', `Of ${trials.length} trial abstracts, ${pl} mention placebo or sham, ${uc} usual care, a waitlist or no treatment, and ${ac} another active treatment.`,
      `${topic} differs in effect from the main alternative treatments, not only from no treatment.`, 'A head-to-head (comparative effectiveness) trial against the most used alternative, with a superiority or non-inferiority margin set in advance.', 2, { comp: 'the most used active alternative' });
    if (pl === 0 && uc >= 3) add('comparator', 'No placebo- or sham-controlled trials', `${uc} trial abstracts compare with usual care, a waitlist or no treatment; none mention placebo or sham.`,
      `Part of the effect of ${topic} comes from expectation (non-specific effects).`, 'A trial with a credible sham or attention control and blinded outcome assessment; test whether blinding worked.', 1, { comp: 'sham or attention control', design: 'Sham-controlled randomised trial' });
  }
  // registered trials
  const R = Object.values(T.trials || {});
  if (R.length >= 3) {
    const linked = new Set(st.flatMap(s => s.regs || []));
    const fin = R.filter(ended2y), unpub = fin.filter(t => unreported(t, linked));
    const link = t => [t.id, t.t, 'https://clinicaltrials.gov/study/' + t.id];
    if (unpub.length >= 3) add('registry', 'Finished trials with no results or paper found', `${unpub.length} of ${fin.length} registered trials that finished over two years ago have no results posted on ClinicalTrials.gov, and no paper in Europe PMC names their registration number.`,
      'Trials that found no difference are the ones left unreported, so the published evidence overstates the effect (publication bias).', 'Trace each trial (registry, Europe PMC search by NCT number, author contact); compare registered with published outcomes; include unpublished results in the next review with a sensitivity analysis.', unpub.length >= fin.length * .3 ? 3 : 2, { items: unpub.slice(0, 12).map(link) });
    const ongoing = R.filter(t => ONGOING.has(t.st));
    if (ongoing.length) {
      const yrs = {}; for (const t of ongoing) { const y = (t.pc || t.done || '').slice(0, 4); if (y) yrs[y] = (yrs[y] || 0) + 1; }
      add('ongoing', 'Trials under way', `${ongoing.length} registered trials are recruiting or running` + (Object.keys(yrs).length ? ` (expected to finish: ${Object.entries(yrs).sort().slice(0, 6).map(([y, k]) => `${y}: ${k}`).join(', ')})` : '') + '.',
        'Some of the gaps here will be filled when these trials report; others will remain.', 'Before starting a study, check these for overlap; consider a prospective meta-analysis with their investigators, agreeing outcomes in advance.', 1, { items: ongoing.slice(0, 12).map(link) });
    }
    const stopped = R.filter(t => STOPPED.has(t.st));
    if (stopped.length >= 3 && stopped.length >= R.length * .15) add('earlystop', 'Many trials stopped or withdrawn', `${stopped.length} of ${R.length} registered trials were terminated, withdrawn or suspended.`,
      'Recruitment or feasibility problems, not the treatment, end these trials.', 'A feasibility study with an embedded recruitment trial (Study Within A Trial) before the definitive trial; report why trials stopped.', 2, { items: stopped.slice(0, 12).map(link) });
    const cty = {}; let withC = 0; for (const t of R) if (t.cty?.length) { withC++; for (const c of t.cty) cty[c] = (cty[c] || 0) + 1; }
    const topC = Object.entries(cty).sort((a, b) => b[1] - a[1]);
    if (withC >= 10 && topC[0] && topC[0][1] >= withC * .4) add('setting', 'Trials concentrated in few countries', `${topC[0][1]} of ${withC} registered trials with listed sites recruit in ${topC[0][0]}; next: ${topC.slice(1, 4).map(([c, k]) => `${c} (${k})`).join(', ') || 'none'}.`,
      `The effect of ${topic} depends on the setting (health system, access, culture).`, 'A multinational trial, or replication in under-represented countries, with setting as a pre-specified subgroup.', 1);
  }
  return G.sort((a, b) => b.sev - a.sev);
}

// ---------- storage ----------
// A topic is stored as its metadata under pile:<id> and its studies in chunks of 5,000 under pilechunk:<id>:<n>,
// so a 100,000-study pile is never one giant value.
async function load(id) {
  const T = await idb.get(PREFIX + id); if (!T) return null;
  if (!T.studies) { T.studies = {}; for (let i = 0; i < (T.chunks || 0); i++) Object.assign(T.studies, (await idb.get(`${CHUNK_PREFIX}${id}:${i}`)) || {}); }
  return T;
}
async function save(T) {
  const keys = Object.keys(T.studies), n = Math.ceil(keys.length / CHUNK), old = T.chunks || 0;
  for (let i = 0; i < n; i++) {
    const part = {}; for (const k of keys.slice(i * CHUNK, (i + 1) * CHUNK)) part[k] = T.studies[k];
    if (!(await idb.set(`${CHUNK_PREFIX}${T.id}:${i}`, part))) throw new Error('This browser\u2019s storage is full, so the pile could not be saved. Free some space or choose a smaller limit.');
  }
  for (let i = n; i < old; i++) await idb.del(`${CHUNK_PREFIX}${T.id}:${i}`);
  const { studies, ...meta } = T; meta.chunks = n; meta.count = keys.length;
  if (!(await idb.set(PREFIX + T.id, meta))) throw new Error('This browser\u2019s storage is full, so the topic could not be saved.');
  T.chunks = n; T.count = keys.length;
}
async function removeTopic(T) { for (let i = 0; i < (T.chunks || 0); i++) await idb.del(`${CHUNK_PREFIX}${T.id}:${i}`); await idb.del(PREFIX + T.id); }
const countOf = T => T.count ?? Object.keys(T.studies || {}).length;
// Large piles keep the extracted fields but shorter text, so 100,000 studies fit in the browser.
const clipT = (x, n) => x && x.length > n ? x.slice(0, n - 1) + '\u2026' : x;
const compact = s => ({ ...s, question: clipT(s.question, 260), methods: clipT(s.methods, 260), conclusion: clipT(s.conclusion, 260), mesh: (s.mesh || []).slice(0, 12), keywords: (s.keywords || []).slice(0, 8), effects: (s.effects || []).slice(0, 4), corrections: (s.corrections || []).slice(0, 3) });
async function allTopics() { const out = []; for (const k of await idb.keys(PREFIX)) { const T = await idb.get(k); if (T) out.push(T); } return out.sort((a, b) => String(b.lastScan || b.created).localeCompare(String(a.lastScan || a.created))); }

// ---------- scanning ----------
async function scanTopic(T, prog = () => {}, stop = { stopped: false }) {
  const t0 = nowIso(); let cursor = '*', total = 0, got = 0, added = 0, changed = 0, partial = false; const seenKeys = [];
  const readOne = (a, via) => {
    let s = readStudy(a); if (big) s = compact(s); if (via) s.via = via;
    const o = T.studies[s.key];
    if (!o) { T.studies[s.key] = { ...s, firstSeen: t0, lastSeen: t0, history: [{ at: t0, text: 'Added to the pile' }], origin: 'scan' }; added++; return { key: s.key, added: true }; }
    { const ch = studyChanges(o, s); T.studies[s.key] = { ...s, firstSeen: o.firstSeen, lastSeen: t0, manual: o.manual, checked: o.checked, note: o.note, origin: o.origin, published: o.published, versionCount: o.versionCount, reviewed: o.reviewed, versionOf: o.versionOf, history: [...(o.history || []), ...ch.map(text => ({ at: t0, text }))].slice(-30) }; if (ch.length) changed++; }
    return { key: s.key };
  };
  const big = T.cap > COMPACT_OVER, size = T.cap >= 10000 ? 1000 : T.cap > 1000 ? 500 : 100, started = Date.now();
  while (got < T.cap && !stop.stopped) {
    let r = null;
    for (let tries = 0; tries < 3 && !r; tries++) { try { r = await searchArticles({ query: buildQuery(T), field: '', days: 0, openOnly: false, pageSize: Math.min(size, T.cap - got), cursor, sort: T.sort === 'date' ? 'date' : 'relevance' }); } catch (e) { if (tries === 2) { if (!got) throw e; partial = true; } else await new Promise(res => setTimeout(res, 2000 * (tries + 1))); } }
    if (!r) break;
    total = r.hitCount || 0;
    for (const a of r.results) { const x = readOne(a); seenKeys.push(x.key); }
    got += r.results.length;
    const want = Math.min(T.cap, total), sec = (Date.now() - started) / 1000, left = got && want > got ? Math.round(sec / got * (want - got)) : 0;
    prog(`Read ${got.toLocaleString()} of ${want.toLocaleString()} studies (${total.toLocaleString()} match in Europe PMC)${left > 20 ? `, about ${left >= 90 ? Math.round(left / 60) + ' min' : left + ' s'} left` : ''}\u2026`);
    await new Promise(res => setTimeout(res, 0));
    if (!r.results.length || !r.next || r.next === cursor) break; cursor = r.next;
  }
  if (stop.stopped) partial = true;
  const extra = {};
  if (!stop.stopped) { try { const before = added; extra.openalex = await scanOpenAlex(T, prog, stop, t0, seenKeys, (a, via) => readOne(a, via)); if (extra.openalex) extra.openalex.added = added - before; } catch (e) { extra.oaError = e.message; } }
  if (!stop.stopped) { try { extra.registry = await scanRegistry(T, prog, stop, t0); } catch (e) { extra.regError = e.message; } }
  // versions: preprints and their journal versions
  const pprs = Object.values(T.studies).filter(s => s.preprint).map(s => s.id).filter(x => /^PPR\d+$/i.test(x));
  if (pprs.length) {
    prog(`Checking ${pprs.length} preprint${pprs.length === 1 ? '' : 's'} for journal versions\u2026`);
    try {
      const P = await import('./preprint.js'); const res = await P.lookup(pprs);
      for (const s of Object.values(T.studies)) {
        const r = s.preprint && res[s.id]; if (!r) continue;
        const pub = r.pub ? { ref: r.pub.ref, src: r.pub.source, id: r.pub.id } : null, vc = r.versions?.length || 0;
        const ch = studyChanges({ ...s, published: s.published, versionCount: s.versionCount }, { ...s, published: pub, versionCount: vc });
        if (ch.length && s.firstSeen !== t0) { s.history = [...(s.history || []), ...ch.map(text => ({ at: t0, text }))].slice(-30); changed++; }
        s.published = pub; s.versionCount = vc; s.reviewed = !!r.evals;
      }
    } catch { /* preprint check is optional */ }
  }
  // the same study as a preprint and in a journal: link the two versions
  const byT = new Map(); for (const s of Object.values(T.studies)) { const k = tkey(s.title); if (!k) continue; if (!byT.has(k)) byT.set(k, []); byT.get(k).push(s); }
  for (const list of byT.values()) if (list.length > 1 && list.some(s => s.preprint) && list.some(s => !s.preprint)) { const j = list.find(s => !s.preprint); for (const s of list.filter(x => x.preprint)) { if (!s.published) s.published = { ref: `${j.journal} ${j.year || ''}`.trim(), src: j.source, id: j.id }; s.versionOf = j.key; } }
  T.scans.push({ at: t0, total, got, added, changed, partial, oa: extra.openalex?.added || 0, reg: extra.registry?.got || 0 });
  T.scans = T.scans.slice(-60); T.lastScan = t0; if (!partial) T.lastKeys = seenKeys;
  const insight = integrate(T);
  await save(T);
  return { added, changed, total, got, insight, partial, ...extra };
}
// Keep a new model version only when the insights changed.
function integrate(T) {
  const M = buildModel(T), prev = T.models.at(-1);
  if (prev && prev.sig === M.sig) return null;
  M.changes = diffModels(prev, M);
  T.models.push(M); T.models = T.models.slice(-40);
  return M.changes;
}

// ---------- small charts ----------
function bars(data, { w = 560, hgt = 150, color = 'var(--accent)', label = '' } = {}) {
  if (!data.length) return h('p', { class: 'meta' }, 'No data yet.');
  const max = Math.max(...data.map(d => d[1]), 1), bw = w / data.length;
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${hgt + 22}`); svg.setAttribute('class', 'pl-bars'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
  data.forEach(([k, v], i) => {
    const bh = Math.max(v ? 2 : 0, (v / max) * hgt), r = document.createElementNS(NS, 'rect');
    Object.entries({ x: i * bw + 1, y: hgt - bh, width: Math.max(1, bw - 2), height: bh, rx: 2, fill: color }).forEach(([a, b]) => r.setAttribute(a, b));
    const tt = document.createElementNS(NS, 'title'); tt.textContent = `${k}: ${v}`; r.append(tt); svg.append(r);
    if (data.length <= 16 || i % Math.ceil(data.length / 12) === 0) { const t = document.createElementNS(NS, 'text'); t.setAttribute('x', i * bw + bw / 2); t.setAttribute('y', hgt + 15); t.setAttribute('text-anchor', 'middle'); t.setAttribute('class', 'pl-ax'); t.textContent = String(k); svg.append(t); }
  });
  return svg;
}
function hbars(rows, total) {
  const max = Math.max(...rows.map(r => r[1]), 1);
  return h('div', { class: 'pl-hbars' }, ...rows.map(([k, v]) => h('div', { class: 'pl-hb' }, h('span', { class: 'pl-hb-l', title: k }, k), h('span', { class: 'pl-hb-b' }, h('i', { style: `width:${(v / max) * 100}%` })), h('span', { class: 'pl-hb-v' }, total ? `${v} (${pct(v, total)}%)` : String(v)))));
}
function forest(effects) {
  const NS = 'http://www.w3.org/2000/svg', W = 620, rowH = 18, svg = document.createElementNS(NS, 'svg');
  const ratio = effects[0].log, X = v => ratio ? Math.log(Math.max(v, 1e-3)) : v;
  const lo = Math.min(...effects.map(e => X(e.lo)), ratio ? 0 : 0), hi = Math.max(...effects.map(e => X(e.hi)), 0), pad = (hi - lo) * .05 || 1;
  const sx = v => 250 + ((X(v) - lo + pad) / (hi - lo + 2 * pad)) * (W - 270);
  svg.setAttribute('viewBox', `0 0 ${W} ${effects.length * rowH + 24}`); svg.setAttribute('class', 'pl-forest'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Effect estimates quoted in the abstracts, with their 95% confidence intervals');
  const line = (x1, y1, x2, y2, cls) => { const l = document.createElementNS(NS, 'line'); Object.entries({ x1, y1, x2, y2, class: cls }).forEach(([a, b]) => l.setAttribute(a, b)); svg.append(l); };
  const null0 = sx(ratio ? 1 : 0); line(null0, 0, null0, effects.length * rowH + 4, 'pl-null');
  effects.forEach((e, i) => {
    const y = i * rowH + 12; line(sx(e.lo), y, sx(e.hi), y, 'pl-ci');
    const c = document.createElementNS(NS, 'rect'); Object.entries({ x: sx(e.est) - 3.5, y: y - 3.5, width: 7, height: 7, class: 'pl-pt' }).forEach(([a, b]) => c.setAttribute(a, b)); svg.append(c);
    const t = document.createElementNS(NS, 'text'); t.setAttribute('x', 0); t.setAttribute('y', y + 4); t.setAttribute('class', 'pl-ax'); t.textContent = `${e.study} \u00b7 ${e.est} (${e.lo}\u2013${e.hi})`; svg.append(t);
  });
  const t = document.createElementNS(NS, 'text'); t.setAttribute('x', null0); t.setAttribute('y', effects.length * rowH + 20); t.setAttribute('text-anchor', 'middle'); t.setAttribute('class', 'pl-ax'); t.textContent = ratio ? 'no effect (1)' : 'no effect (0)'; svg.append(t);
  return svg;
}

// ---------- the page ----------
export async function pilePage(rest = []) {
  const id = rest[0] && !rest[0].startsWith('?') ? rest[0].split('?')[0] : null;
  const tabQ = new URLSearchParams(location.hash.split('?')[1] || '').get('tab') || 'overview';
  const box = h('section', { class: 'section wide pile' });
  view.replaceChildren(box);
  const topics = await allTopics();
  const hero = h('div', { class: 'pl-hero glass' },
    h('div', {}, h('div', { class: 'kicker' }, 'Research hub \u00b7 Evidence pile'), h('h1', {}, 'Every study on your topics, ', h('span', { class: 'grad' }, 'read and kept up to date.')),
      h('p', { class: 'sub' }, 'Name the research topics to follow. Each scan gathers the studies from Europe PMC into a pile on this device and reads every one: what it asked, how it was identified and registered, its design, methods, sample, outcomes, the direction it reports, quoted effect sizes, and its versions and corrections. Rescans add new studies and log what changed. The trends, the topic\u2019s evidence model, its gaps and the hypotheses to test them update from the pile.'),
      h('p', { class: 'meta tiny' }, 'Automatic: rules read titles, records and abstracts, not full papers, and are not graded. Correct anything in the Studies tab; your corrections override the automatic reading. Nothing is uploaded.')),
    h('div', { class: 'pl-topics' }, h('h3', {}, 'Your topics'), topics.length ? h('div', { class: 'pl-tlist' }, ...topics.map(T => h('a', { class: 'pl-t' + (T.id === id ? ' on' : ''), href: '#pile/' + T.id }, h('b', {}, T.name),
      h('span', { class: 'meta tiny' }, `${countOf(T).toLocaleString()} studies \u00b7 ${T.lastScan ? 'scanned ' + fmtD(T.lastScan) : 'not scanned'}`)))) : h('p', { class: 'meta' }, 'No topics yet.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('button', { class: 'btn small', type: 'button', onclick: () => addForm() }, '+ Add a topic'),
        topics.length > 1 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => scanAll(topics) }, 'Rescan all topics') : null)));
  const formBox = h('div', {}), main = h('div', {});
  box.append(hero, formBox, main);
  const status = h('p', { class: 'meta pl-status', 'aria-live': 'polite' });

  function addForm(T = null) {
    const P = new URLSearchParams(location.hash.split('?')[1] || ''), pq = (P.get('q') || '').slice(0, 600);
    const name = h('input', { type: 'text', maxlength: 120, placeholder: 'Topic name, e.g. Exercise for knee osteoarthritis', value: T?.name || P.get('name') || pq.replace(/["()*]/g, ' ').replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase()).slice(0, 120) });
    const query = h('input', { type: 'text', maxlength: 600, placeholder: 'Search query, e.g. (knee osteoarthritis) AND (exercise OR "physical therapy")', value: T?.query || pq });
    const O = optsOf(T);
    const chk = (k, label) => { const i = h('input', { type: 'checkbox', checked: !!O[k] }); i.dataset.k = k; return h('label', { class: 'row tiny pl-chk', style: 'gap:6px' }, i, ' ' + label); };
    const fieldSel = h('select', { 'aria-label': 'Search in' }, h('option', { value: 'ta', selected: O.field !== 'all' }, 'Search titles and abstracts'), h('option', { value: 'all', selected: O.field === 'all' }, 'Search everywhere, including full text'));
    const typeSel = h('select', { 'aria-label': 'Study types' }, ...[['all', 'All study types'], ['trials_reviews', 'Trials and systematic reviews'], ['trials', 'Trials only'], ['reviews', 'Reviews only']].map(([v, l]) => h('option', { value: v, selected: O.types === v }, l)));
    const y0 = h('input', { type: 'number', min: 1800, max: 2100, placeholder: 'From year', value: O.y0, 'aria-label': 'From year', style: 'width:120px' });
    const y1 = h('input', { type: 'number', min: 1800, max: 2100, placeholder: 'To year', value: O.y1, 'aria-label': 'To year', style: 'width:120px' });
    const excl = h('input', { type: 'text', maxlength: 300, placeholder: 'Leave out studies with these words, comma separated (e.g. mice, rats, protocol)', value: O.excl, 'aria-label': 'Words to leave out' });
    const remind = h('select', { 'aria-label': 'Rescan reminder' }, ...[[7, 'Remind me to rescan after 7 days'], [30, 'Remind me after 30 days'], [0, 'Never remind me']].map(([v, l]) => h('option', { value: v, selected: Number(O.remind) === v }, l)));
    const checks = [chk('stems', 'Match word endings (exercise also finds exercises, exercising)'), chk('eng', 'English only'), chk('noPre', 'Leave out preprints'),
      chk('registry', 'Add registered trials from ClinicalTrials.gov (for unpublished and ongoing trials)'), chk('openalex', 'Add studies from journals outside PubMed (OpenAlex)')];
    const readOpts = () => ({ field: fieldSel.value, types: typeSel.value, y0: y0.value, y1: y1.value, excl: excl.value.trim(), remind: Number(remind.value), ...Object.fromEntries(checks.map(c => { const i = c.querySelector('input'); return [i.dataset.k, i.checked]; })) });
    const adv = h('details', { class: 'pl-adv' }, h('summary', {}, 'Advanced search settings'), h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, fieldSel, typeSel, y0, y1, remind), excl, h('div', { class: 'pl-checks' }, ...checks));
    const checkOut = h('div', { class: 'pl-check', 'aria-live': 'polite' });
    const checkQ = async () => {
      const qv = query.value.trim(); if (qv.length < 3) { checkOut.textContent = 'Type a query first.'; return; }
      checkOut.replaceChildren(h('span', { class: 'meta' }, 'Checking the query\u2026'));
      const tmp = { query: qv, opts: readOpts() };
      try {
        const [n, sp] = await Promise.all([epmcCount(buildQuery(tmp)), spellCheck(qv)]);
        const parts = [h('p', {}, h('b', {}, n.toLocaleString()), ` ${n === 1 ? 'study matches' : 'studies match'} in Europe PMC with these settings.`)];
        if (sp) { const n2 = await epmcCount(buildQuery({ ...tmp, query: sp.fixed })); if (n2 > n) parts.push(h('p', {}, 'Did you mean ', h('b', {}, sp.fixed), ` (${n2.toLocaleString()} studies)? `, h('button', { class: 'btn small', type: 'button', onclick: () => { query.value = sp.fixed; name.value = sp.fixes.reduce((v, [w, f]) => v.replace(new RegExp(`\\b${w}\\b`, 'gi'), m => m[0] === m[0].toUpperCase() ? f[0].toUpperCase() + f.slice(1) : f), name.value); checkQ(); } }, 'Use this'))); }
        if (!tmp.opts.stems) { const n3 = await epmcCount(buildQuery({ ...tmp, opts: { ...tmp.opts, stems: true } })); if (n3 > n * 1.2) parts.push(h('p', { class: 'meta' }, `Matching word endings would find ${n3.toLocaleString()}.`)); }
        if (tmp.opts.field !== 'all' && n < 50) { const n4 = await epmcCount(buildQuery({ ...tmp, opts: { ...tmp.opts, field: 'all' } })); if (n4 > n) parts.push(h('p', { class: 'meta' }, `Searching everywhere, including full text, would find ${n4.toLocaleString()} (less precise).`)); }
        if (n < 20) parts.push(h('p', { class: 'meta' }, 'Few matches. Check the spelling, join synonyms with OR (exercise OR "physical activity"), or drop a word.'));
        checkOut.replaceChildren(...parts);
      } catch (e) { checkOut.textContent = 'Could not check the query: ' + e.message; }
    };
    const cap = h('select', { 'aria-label': 'Studies per scan', onchange: () => hint() }, ...CAPS.map(c => h('option', { value: c, selected: (T?.cap || 300) === c }, `Up to ${c.toLocaleString()} studies per scan`)));
    const capHint = h('p', { class: 'meta tiny pl-caphint' });
    const hint = () => {
      const c = Number(cap.value);
      if (c <= 1000) { capHint.textContent = ''; return; }
      const mins = Math.max(1, Math.round(c / 1000 * 0.2)), mb = Math.round(c * (c > COMPACT_OVER ? 1.7 : 2.6) / 1000);
      capHint.textContent = `A full scan of ${c.toLocaleString()} studies takes roughly ${mins < 60 ? mins + ' minute' + (mins === 1 ? '' : 's') : Math.round(mins / 6) / 10 + ' hours'} on a good connection and uses about ${mb.toLocaleString()} MB of this browser\u2019s storage.` + (c > COMPACT_OVER ? ' Piles this size keep shorter text for each study (question, methods and conclusion are clipped; identifiers, design, sample size, outcomes, direction and effects are kept).' : '') + (c >= 25000 ? ' Use a desktop browser with free memory; you can stop a scan at any time and keep what it has read.' : '');
    };
    const sort = h('select', {}, h('option', { value: 'relevance', selected: T?.sort !== 'date' }, 'Most relevant first'), h('option', { value: 'date', selected: T?.sort === 'date' }, 'Newest first'));
    const err = h('span', { class: 'meta' });
    formBox.replaceChildren(h('div', { class: 'card pl-form' }, h('h3', {}, T ? 'Edit topic' : 'Add a research topic'),
      h('label', { class: 'pl-f' }, h('span', {}, 'Name'), name), h('label', { class: 'pl-f' }, h('span', {}, 'Query (title and abstract; AND, OR, NOT, brackets and "phrases" work)'), query),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, cap, sort, h('button', { class: 'btn small ghost', type: 'button', onclick: checkQ }, 'Check query')), capHint, checkOut, adv,
      h('div', { class: 'row', style: 'gap:8px;margin-top:10px' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        if (name.value.trim().length < 3 || query.value.trim().length < 3) { err.textContent = 'Give the topic a name and a query'; return; }
        const t = T || { id: 't' + Date.now().toString(36), created: nowIso(), scans: [], studies: {}, models: [], ai: [] };
        const before = T ? JSON.stringify([T.query, T.cap, T.sort, optsOf(T)]) : '';
        Object.assign(t, { name: name.value.trim(), query: query.value.trim(), cap: Number(cap.value), sort: sort.value, opts: readOpts() });
        const rescanNeeded = !T || before !== JSON.stringify([t.query, t.cap, t.sort, optsOf(t)]);
        if (t.cap > 5000) try { await navigator.storage?.persist?.(); } catch {}
        try { await save(t); } catch (e) { err.textContent = e.message; return; } formBox.replaceChildren(); if (rescanNeeded) location.hash = '#pile/' + t.id + '?scan=1'; else pilePage([t.id]);
      } }, T ? 'Save' : 'Add and scan'), h('button', { class: 'btn ghost', type: 'button', onclick: () => formBox.replaceChildren() }, 'Cancel'), err)));
    hint(); name.focus(); if (pq) checkQ();
  }
  async function scanAll(list) {
    for (const meta of list) { const T = await load(meta.id); if (!T) continue; status.textContent = `Scanning ${T.name}\u2026`; try { await scanTopic(T, t => { status.textContent = `${T.name}: ${t}`; }); } catch (e) { toast(`${T.name}: ${e.message}`); } }
    status.textContent = ''; toast('All topics rescanned'); pilePage(rest);
  }
  if (!id) {
    main.append(h('div', { class: 'card pl-how' }, h('h3', {}, 'How the pile works'), h('ol', {},
      h('li', {}, 'Add a topic with a search query. The first scan gathers up to the number of studies you choose.'),
      h('li', {}, 'Each study is read: identification, question, design, methods, sample, outcomes, follow-up, populations, reported direction, quoted effect sizes, versions and corrections.'),
      h('li', {}, 'Rescan any time. New studies join the pile, and changes (retractions, corrections, journal versions of preprints, citations) are logged per study.'),
      h('li', {}, 'The topic\u2019s evidence model is rebuilt after each scan; a new version is kept only when the insights change, with what changed.'),
      h('li', {}, 'Gaps and hypotheses lists what the pile is missing and proposes hypotheses and modified protocols to test.')), status));
    if (new URLSearchParams(location.hash.split('?')[1] || '').get('new')) addForm();
    return;
  }
  let T = await load(id);
  if (!T) { main.append(h('div', { class: 'card' }, 'That topic is not in this browser.')); return; }
  const tabs = [['overview', 'Overview'], ['trends', 'Trends and insights'], ['map', 'Evidence map'], ['studies', 'Studies'], ['registry', 'Registered trials'], ['changes', 'Changes and versions'], ['gaps', 'Gaps and hypotheses']];
  const openTab = k => tabBar.querySelectorAll('button')[tabs.findIndex(t => t[0] === k)]?.click();
  let cur = tabs.some(t => t[0] === tabQ) ? tabQ : 'overview';
  const body = h('div', { class: 'pl-body' });
  const tabBar = h('div', { class: 'seg pl-tabs', role: 'tablist' }, ...tabs.map(([k, l]) => h('button', { type: 'button', role: 'tab', class: k === cur ? 'on' : '', 'aria-selected': String(k === cur), onclick: e => { cur = k; tabBar.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-selected', String(b === e.currentTarget)); }); draw(); } }, l)));
  const scanBtn = h('button', { class: 'btn', type: 'button', onclick: () => rescan() }, T.lastScan ? 'Rescan now' : 'Scan now');
  main.append(h('div', { class: 'pl-head' }, h('div', {}, h('h2', {}, T.name), h('div', { class: 'meta' }, h('code', {}, T.query), ` \u00b7 up to ${T.cap.toLocaleString()} per scan \u00b7 ${T.sort === 'date' ? 'newest first' : 'most relevant first'}` + settingsText(T))),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, scanBtn, h('button', { class: 'btn ghost', type: 'button', onclick: () => addForm(T) }, 'Edit'),
      h('button', { class: 'btn ghost', type: 'button', onclick: exportCsv }, 'Export CSV'), h('button', { class: 'btn ghost', type: 'button', onclick: () => download(`evidence-pile-${T.id}.json`, JSON.stringify(T, null, 1), 'application/json') }, 'Export JSON'),
      h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm(`Delete the topic "${T.name}" and its pile from this browser?`)) return; await removeTopic(T); location.hash = '#pile'; } }, 'Delete topic'))),
    status, tabBar, body);
  const stopBtn = h('button', { class: 'btn ghost', type: 'button', hidden: true, onclick: () => { stopFlag.stopped = true; stopBtn.disabled = true; stopBtn.textContent = 'Stopping\u2026'; } }, 'Stop scan');
  let stopFlag = { stopped: false };
  scanBtn.after(stopBtn);
  async function rescan() {
    scanBtn.disabled = true; stopFlag = { stopped: false }; stopBtn.hidden = false; stopBtn.disabled = false; stopBtn.textContent = 'Stop scan';
    try {
      const r = await scanTopic(T, t => { status.textContent = t; }, stopFlag);
      status.textContent = (r.partial ? `Scan stopped early: ${r.got.toLocaleString()} records read and kept` : `Scan done: ${r.got.toLocaleString()} records read`) + `, ${r.added.toLocaleString()} new, ${r.changed.toLocaleString()} changed. ` + (r.insight ? 'The evidence model changed: ' + r.insight.join('; ') + '.' : 'No new insight: the evidence model is unchanged.')
        + (r.openalex ? ` OpenAlex added ${r.openalex.added.toLocaleString()} from journals outside PubMed.` : '') + (r.oaError ? ` OpenAlex: ${r.oaError}.` : '')
        + (r.registry ? ` Registered trials: ${r.registry.got.toLocaleString()} read (${r.registry.added.toLocaleString()} new, ${r.registry.changed.toLocaleString()} changed).` : '') + (r.regError ? ` ClinicalTrials.gov: ${r.regError}.` : '');
      if (r.total < 50) spellCheck(T.query).then(async sp => {
        if (!sp) { if (r.total < 20) status.append(' Few studies match. Edit the topic: join synonyms with OR, drop a word, or search everywhere (Advanced search settings).'); return; }
        const n2 = await epmcCount(buildQuery({ ...T, query: sp.fixed })); if (n2 <= r.total) return;
        status.append(' ', h('b', {}, `Did you mean "${sp.fixed}"? `), `(${n2.toLocaleString()} studies) `, h('button', { class: 'btn small', type: 'button', onclick: async () => { T.query = sp.fixed; await save(T); location.hash = '#pile/' + T.id + '?scan=1'; } }, 'Use it and rescan'));
      }).catch(() => {});
    } catch (e) { status.textContent = 'Scan failed: ' + e.message; }
    stopBtn.hidden = true; scanBtn.disabled = false; scanBtn.textContent = 'Rescan now';
    const card = box.querySelector('.pl-t.on .meta'); if (card) card.textContent = `${countOf(T).toLocaleString()} studies \u00b7 scanned ${fmtD(T.lastScan)}`;
    draw();
  }
  function exportCsv() {
    const cols = ['key', 'title', 'year', 'journal', 'doi', 'pmid', 'pmcid', 'registrations', 'design', 'question', 'methods', 'sample_size', 'outcomes', 'follow_up_months', 'populations', 'direction', 'conclusion', 'effects', 'preprint', 'journal_version', 'retracted', 'expression_of_concern', 'corrected', 'newer_version', 'cited_by', 'checked_by_you', 'excluded', 'note', 'first_seen', 'last_seen', 'changes'];
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = Object.values(T.studies).map(s => [s.key, s.title, s.year, s.journal, s.doi, s.pmid, s.pmcid, (s.regs || []).join(' '), val(s, 'design'), s.question, s.methods, val(s, 'n'), (val(s, 'outcomes') || []).join('; '), s.followMonths, (val(s, 'groups') || []).join(' '), val(s, 'direction'), s.conclusion,
      (s.effects || []).map(e => e.raw).join(' | '), s.preprint, s.published?.ref || '', s.retracted, s.concern, s.corrected, s.updatedBy, s.citedBy, !!s.checked, !!val(s, 'excluded'), s.note || '', s.firstSeen, s.lastSeen, (s.history || []).map(x => x.at.slice(0, 10) + ' ' + x.text).join(' | ')].map(q).join(','));
    download(`evidence-pile-${T.name.replace(/[^\w]+/g, '-').slice(0, 40)}.csv`, [cols.join(','), ...rows].join('\r\n'), 'text/csv');
  }
  const tile = (n, l, cls = '') => h('div', { class: 'pl-tile ' + cls }, h('b', {}, typeof n === 'number' ? n.toLocaleString() : n), h('span', {}, l));
  function draw() {
    if (!Object.keys(T.studies).length && !(cur === 'registry' && Object.keys(T.trials || {}).length)) { body.replaceChildren(h('div', { class: 'card' }, h('p', {}, 'The pile is empty. Scan the topic to fill it.'))); return; }
    const M = T.models.at(-1) || buildModel(T);
    if (cur === 'overview') body.replaceChildren(...overview(M));
    else if (cur === 'trends') body.replaceChildren(...trends(M));
    else if (cur === 'map') body.replaceChildren(...evmap(M));
    else if (cur === 'registry') body.replaceChildren(...registry());
    else if (cur === 'studies') body.replaceChildren(...studies());
    else if (cur === 'changes') body.replaceChildren(...changes());
    else body.replaceChildren(...gaps());
  }
  function overview(M) {
    const last = T.scans.at(-1), G = findGaps(T);
    return [h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Evidence model'), h('span', { class: 'meta' }, `version ${T.models.length} \u00b7 ${fmtD(M.at)}`)),
      h('p', { class: 'pl-statement' }, M.statement), h('p', { class: 'meta tiny' }, 'Automatic, from the abstracts; not graded. Directions are what abstracts say, not a judgement of the evidence.'),
      h('div', { class: 'pl-tiles' }, tile(M.n, 'studies'), tile(M.byDesign[SR] || 0, 'systematic reviews'), tile(M.byDesign[RCT] || 0, 'randomised trials'), tile(M.flags.registered, 'give a registration'),
        tile(M.flags.preprints, 'preprints'), tile(M.flags.retracted + M.flags.concern, 'retracted or questioned', M.flags.retracted + M.flags.concern ? 'bad' : ''), tile(M.flags.checked, 'checked by you'), ...regTiles())),
      h('div', { class: 'card' }, h('h3', {}, 'Latest scan'), last ? h('p', {}, `${fmtD(last.at)}: ${last.got.toLocaleString()} records read of ${last.total.toLocaleString()} matching; ${last.added.toLocaleString()} new to the pile, ${last.changed.toLocaleString()} changed.`) : null,
        h('h4', {}, 'What changed in the model'), M.changes?.length ? h('ul', {}, ...M.changes.map(c => h('li', {}, c))) : h('p', { class: 'meta' }, 'No change in this version.'),
        h('p', { class: 'meta tiny' }, 'A new model version is kept only when the insights change.')),
      h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Top gaps'), h('button', { class: 'linkbtn', type: 'button', onclick: () => { openTab('gaps'); } }, 'All gaps and hypotheses \u2192')),
        G.length ? h('ul', {}, ...G.slice(0, 3).map(g => h('li', {}, h('b', {}, g.title), ': ', g.finding))) : h('p', { class: 'meta' }, 'No gaps found by the rules (or fewer than 5 studies).'))];
  }
  function trends(M) {
    const st = live(T);
    const ys = Object.keys(M.years).map(Number).filter(y => y > 1900); const y0 = Math.max(Math.min(...ys), Math.max(...ys) - 40), y1 = Math.max(...ys);
    const yearData = ys.length ? Array.from({ length: y1 - y0 + 1 }, (_, i) => [y0 + i, M.years[y0 + i] || 0]) : [];
    const periods = [[0, 2005, 'to 2005'], [2006, 2010, '2006\u201310'], [2011, 2015, '2011\u201315'], [2016, 2020, '2016\u201320'], [2021, 2100, '2021 on']];
    const designs = Object.entries(M.byDesign).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const tt = termTrends(T);
    const eff = []; for (const s of st) for (const e of s.effects || []) eff.push({ ...e, log: ['OR', 'RR', 'HR', 'IRR'].includes(e.measure), study: (t => t.length > 24 ? t.slice(0, 23).trim() + '\u2026' : t)((s.title || '').split(' ').slice(0, 5).join(' ')) + (s.year ? ' ' + s.year : ''), key: s.key });
    const byMeasure = {}; for (const e of eff) (byMeasure[e.measure] ??= []).push(e);
    const groups = GROUPS.map(([k, l]) => [l, st.filter(s => (val(s, 'groups') || []).includes(k)).length]);
    const outs = OUTS.map(([k, l]) => [l, st.filter(s => (val(s, 'outs') || []).includes(k)).length]);
    return [
      h('div', { class: 'card' }, h('h3', {}, 'Studies per year'), bars(yearData, { label: 'Studies per year' }), h('p', { class: 'meta tiny' }, `From the ${st.length.toLocaleString()} studies in the pile, which is up to ${T.cap.toLocaleString()} records per scan, not every study ever published. The latest year may be incomplete.`)),
      h('div', { class: 'card' }, h('h3', {}, 'Designs over time'), h('div', { class: 'pl-tbl' }, h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Design'), ...periods.map(p => h('th', {}, p[2])), h('th', {}, 'All'))),
        h('tbody', {}, ...designs.map(d => h('tr', {}, h('td', {}, d), ...periods.map(([a, b]) => h('td', {}, String(st.filter(s => val(s, 'design') === d && s.year >= a && s.year <= b).length))), h('td', {}, h('b', {}, String(M.byDesign[d]))))))))),
      h('div', { class: 'card' }, h('h3', {}, 'What the abstracts report, by design'), h('div', { class: 'pl-tbl' }, h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Design'), ...Object.values(DIR).map(x => h('th', {}, x[0])), h('th', {}, 'Median sample size'))),
        h('tbody', {}, ...Object.entries(M.dir).sort((a, b) => (M.byDesign[b[0]] || 0) - (M.byDesign[a[0]] || 0)).map(([d, c]) => h('tr', {}, h('td', {}, d), ...Object.keys(DIR).map(k => h('td', {}, String(c[k]))), h('td', {}, M.medN[d] != null ? M.medN[d].toLocaleString() : '\u2014')))))),
        h('p', { class: 'meta tiny' }, '"Effect or association" means the abstract reports a statistically significant effect or association, in either direction; it is not a judgement of benefit or of quality.')),
      h('div', { class: 'pl-2' }, h('div', { class: 'card' }, h('h3', {}, 'Most measured outcomes'), M.topOutcomes.length ? hbars(M.topOutcomes, 0) : h('p', { class: 'meta' }, 'Few abstracts name their outcomes in a way the rules can read.')),
        h('div', { class: 'card' }, h('h3', {}, 'Who and what is covered'), h('h4', {}, 'Populations mentioned'), hbars(groups, st.length), h('h4', {}, 'Outcomes beyond the main one'), hbars(outs, st.length))),
      h('div', { class: 'pl-2' }, h('div', { class: 'card' }, h('h3', {}, 'Rising terms'), tt.rising.length ? hbars(tt.rising.map(x => [x.t, x.nr]), 0) : h('p', { class: 'meta' }, 'Not enough studies across years to compare.'),
        tt.rising.length ? h('p', { class: 'meta tiny' }, `MeSH headings and keywords at least twice as common in ${tt.cut}\u2013${tt.maxY} as before (counts are recent studies).`) : null),
        h('div', { class: 'card' }, h('h3', {}, 'Fading terms'), tt.fading.length ? hbars(tt.fading.map(x => [x.t, x.no]), 0) : h('p', { class: 'meta' }, 'None found.'), tt.fading.length ? h('p', { class: 'meta tiny' }, `At most half as common since ${tt.cut} (counts are earlier studies).`) : null)),
      h('div', { class: 'card' }, h('h3', {}, `Effect estimates quoted in abstracts (${eff.length})`), h('p', { class: 'meta tiny' }, 'Exactly as written, with their 95% CI; not pooled, not checked against the paper, and they may compare different things. Use them to see spread and to size new studies.'),
        ...Object.entries(byMeasure).sort((a, b) => b[1].length - a[1].length).slice(0, 4).map(([k, list]) => h('div', { class: 'pl-fgrp' }, h('h4', {}, `${k} (${list.length})`), forest(list.slice(0, 30))))),
      h('div', { class: 'card' }, h('h3', {}, 'Versions and corrections'), h('div', { class: 'pl-tiles' }, tile(M.flags.preprints, 'preprints'), tile(M.flags.publishedPreprints, 'preprints with a journal version'), tile(M.flags.updated, 'have a newer version'),
        tile(M.flags.corrected, 'corrected'), tile(M.flags.concern, 'expression of concern', M.flags.concern ? 'warn' : ''), tile(M.flags.retracted, 'retracted', M.flags.retracted ? 'bad' : '')))];
  }
  let fq = '', fDesign = '', fDir = '', fFlag = '', openKey = null, page = 0, fOut = '', fCol = '';
  const COLF = { sr: s => val(s, 'design') === SR, rct: s => val(s, 'design') === RCT, prim: s => PRIMARY.has(val(s, 'design')) && val(s, 'design') !== RCT, other: s => !PRIMARY.has(val(s, 'design')) && val(s, 'design') !== SR };
  function studies() {
    const all = Object.values(T.studies);
    const lastKeys = new Set(T.lastKeys || []);
    const list = all.filter(s => (!fDesign || val(s, 'design') === fDesign) && (!fOut || (val(s, 'outcomes') || []).includes(fOut)) && (!fCol || COLF[fCol](s)) && (!fDir || val(s, 'direction') === fDir)
      && (!fFlag || (fFlag === 'new' ? s.firstSeen === T.lastScan : fFlag === 'changed' ? (s.history || []).some(x => x.at === T.lastScan && x.text !== 'Added to the pile') : fFlag === 'flagged' ? s.retracted || s.concern || s.corrected : fFlag === 'checked' ? s.checked : fFlag === 'excluded' ? val(s, 'excluded') : fFlag === 'manual' ? s.origin === 'you' : fFlag === 'gone' ? !lastKeys.has(s.key) : true))
      && (!fq || (s.title + ' ' + s.question + ' ' + (s.outcomes || []).join(' ') + ' ' + (s.journal || '')).toLowerCase().includes(fq.toLowerCase())))
      .sort((a, b) => (b.year || 0) - (a.year || 0));
    const sel = (opts, v, fn, label) => h('select', { 'aria-label': label, onchange: e => { fn(e.target.value); page = 0; draw(); } }, ...opts.map(([k, l]) => h('option', { value: k, selected: k === v }, l)));
    const q = h('input', { type: 'search', placeholder: 'Filter by words', value: fq, onkeydown: e => { if (e.key === 'Enter') { fq = e.target.value; page = 0; draw(); } } });
    const addIn = h('input', { type: 'text', placeholder: 'DOI or PMID to add by hand' });
    const PER = 40, shown = list.slice(page * PER, page * PER + PER);
    return [h('div', { class: 'card pl-filters' }, h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, q,
      sel([['', 'All designs'], ...[...new Set(all.map(s => val(s, 'design')))].sort().map(d => [d, d])], fDesign, v => { fDesign = v; }, 'Design'),
      sel([['', 'Any direction'], ...Object.entries(DIR).map(([k, v]) => [k, v[0]])], fDir, v => { fDir = v; }, 'Direction'),
      sel([['', 'Everything'], ['new', 'New in the last scan'], ['changed', 'Changed in the last scan'], ['flagged', 'Retracted, questioned or corrected'], ['checked', 'Checked by you'], ['manual', 'Added by you'], ['excluded', 'Excluded'], ['gone', 'Not returned by the last scan']], fFlag, v => { fFlag = v; }, 'Show')),
      h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, addIn, h('button', { class: 'btn small', type: 'button', onclick: async () => {
        const raw = addIn.value.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''); if (!raw) return;
        try { const a = await getArticle(/^\d+$/.test(raw) ? 'MED:' + raw : raw); if (!a) { toast('Not found in Europe PMC'); return; }
          const s = readStudy(a); if (T.studies[s.key]) { toast('Already in the pile'); return; }
          T.studies[s.key] = { ...s, firstSeen: nowIso(), lastSeen: nowIso(), origin: 'you', history: [{ at: nowIso(), text: 'Added by you' }] }; integrate(T); await save(T); addIn.value = ''; toast('Added'); draw();
        } catch (e) { toast(e.message); } } }, 'Add study')),
      h('p', { class: 'meta' }, `${list.length.toLocaleString()} of ${all.length.toLocaleString()} studies`, fOut || fCol ? h('span', {}, ` \u00b7 from the evidence map: ${[fOut, { sr: 'systematic reviews', rct: 'randomised trials', prim: 'other primary studies', other: 'other' }[fCol]].filter(Boolean).join(', ')} `, h('button', { class: 'linkbtn', type: 'button', onclick: () => { fOut = ''; fCol = ''; draw(); } }, 'Clear')) : null)),
    ...shown.map(studyCard),
    list.length > PER ? h('div', { class: 'row', style: 'gap:8px;justify-content:center' }, h('button', { class: 'btn small ghost', type: 'button', disabled: page === 0, onclick: () => { page--; draw(); } }, 'Previous'), h('span', { class: 'meta' }, `${page + 1} of ${Math.ceil(list.length / PER)}`), h('button', { class: 'btn small ghost', type: 'button', disabled: (page + 1) * PER >= list.length, onclick: () => { page++; draw(); } }, 'Next')) : null];
  }
  function studyCard(s) {
    const open = openKey === s.key, d = DIR[val(s, 'direction')] || DIR.unclear;
    const chips = [val(s, 'design'), s.year, s.preprint ? (s.published ? 'preprint, now published' : 'preprint') : null, s.retracted ? 'RETRACTED' : null, s.concern ? 'expression of concern' : null, s.corrected ? 'corrected' : null, s.updatedBy ? 'newer version exists' : null, s.checked ? 'checked by you' : null, val(s, 'excluded') ? 'excluded' : null, s.firstSeen === T.lastScan && T.scans.length > 1 ? 'new' : null].filter(Boolean);
    return h('div', { class: 'card pl-study' + (open ? ' open' : '') + (val(s, 'excluded') ? ' ex' : '') },
      h('button', { class: 'pl-sh', type: 'button', 'aria-expanded': String(open), onclick: () => { openKey = open ? null : s.key; draw(); } },
        h('b', {}, s.title), h('span', { class: 'chips' }, ...chips.map(c => h('span', { class: 'chip sm' + (/RETRACTED/.test(c) ? ' bad' : /concern/.test(c) ? ' warn' : c === 'new' ? ' ok' : '') }, String(c))), h('span', { class: 'chip sm ' + d[1] }, d[0]))),
      open ? studyDetail(s) : null);
  }
  function studyDetail(s) {
    const row = (k, v) => v ? h('div', { class: 'pl-kv' }, h('span', { class: 'pl-k' }, k), h('span', {}, v)) : null;
    const editing = h('div', {});
    const edit = () => {
      const m = s.manual || {};
      const dsel = h('select', {}, ...[...PRIMARY, SR, 'Review', 'Protocol', 'Guideline / consensus', 'Editorial / commentary', 'Other / not stated'].map(x => h('option', { value: x, selected: val(s, 'design') === x }, x)));
      const rsel = h('select', {}, ...Object.entries(DIR).map(([k, v]) => h('option', { value: k, selected: val(s, 'direction') === k }, v[0])));
      const nIn = h('input', { type: 'number', min: 1, value: val(s, 'n') ?? '' });
      const oIn = h('input', { type: 'text', value: (val(s, 'outcomes') || []).join('; ') });
      const note = h('textarea', { rows: 2 }); note.value = s.note || '';
      const ex = h('input', { type: 'checkbox', checked: !!m.excluded });
      editing.replaceChildren(h('div', { class: 'pl-edit' }, h('label', { class: 'pl-f' }, h('span', {}, 'Design'), dsel), h('label', { class: 'pl-f' }, h('span', {}, 'What it reports'), rsel), h('label', { class: 'pl-f' }, h('span', {}, 'Sample size'), nIn),
        h('label', { class: 'pl-f' }, h('span', {}, 'Outcomes (separate with ;)'), oIn), h('label', { class: 'pl-f' }, h('span', {}, 'Your note'), note), h('label', { class: 'row tiny', style: 'gap:6px' }, ex, ' Exclude from the model'),
        h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn small', type: 'button', onclick: async () => {
          s.manual = { design: dsel.value, direction: rsel.value, n: nIn.value ? Number(nIn.value) : undefined, outcomes: oIn.value.split(';').map(x => x.trim().toLowerCase()).filter(Boolean), excluded: ex.checked };
          s.note = note.value.trim(); s.checked = true; s.history = [...(s.history || []), { at: nowIso(), text: 'Checked and corrected by you' }];
          const ch = integrate(T); try { await save(T); } catch (e) { toast(e.message); return; } toast(ch ? 'Saved. The model changed: ' + ch.join('; ') : 'Saved'); draw();
        } }, 'Save as checked'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => editing.replaceChildren() }, 'Cancel'))));
    };
    return h('div', { class: 'pl-detail' },
      h('div', { class: 'pl-ids' }, ...[s.pmid ? ['PMID', s.pmid, 'https://pubmed.ncbi.nlm.nih.gov/' + s.pmid] : null, s.pmcid ? ['PMCID', s.pmcid, null] : null, s.doi ? ['DOI', s.doi, 'https://doi.org/' + s.doi] : null,
        ...(s.regs || []).map(r => ['Registered', r, /^NCT/.test(r) ? 'https://clinicaltrials.gov/study/' + r : /^CRD/.test(r) ? 'https://www.crd.york.ac.uk/prospero/display_record.php?RecordID=' + r.slice(3).replace(/^0+/, '') : null])].filter(Boolean)
        .map(([k, v, href]) => h('span', { class: 'chip sm' }, k + ' ', href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, v) : v)),
        h('a', { class: 'chip sm', href: paperHref(s) }, 'Open in Evidara')),
      row('Journal', [s.journal, s.year, s.citedBy ? plural(s.citedBy, 'citation') : ''].filter(Boolean).join(' \u00b7 ')),
      row('Question', s.question), row('Methods', s.methods), row('Sample size', val(s, 'n') ? Number(val(s, 'n')).toLocaleString() + (s.manual?.n ? ' (corrected by you)' : ' (largest number of people the abstract gives)') : ''),
      row('Outcomes', (val(s, 'outcomes') || []).join('; ')), row('Follow-up', s.followMonths ? `${Math.round(s.followMonths)} months` : s.longterm ? 'described as long-term' : ''),
      row('Populations', (val(s, 'groups') || []).map(k => GROUPS.find(g => g[0] === k)?.[1]).join(', ')), row('Conclusion', s.conclusion),
      s.effects?.length ? row('Effects quoted', h('ul', { class: 'pl-eff' }, ...s.effects.map(e => h('li', {}, e.raw)))) : null,
      row('Versions', [s.preprint ? 'Preprint' + (s.versionCount > 1 ? `, ${s.versionCount} versions` : '') + (s.reviewed ? ', publicly reviewed' : '') : null, s.published ? 'journal version: ' + s.published.ref : null, ...s.corrections.map(c => `${c.type} ${c.ref}`.trim())].filter(Boolean).join(' \u00b7 ')),
      row('History', h('ul', { class: 'pl-hist' }, ...(s.history || []).map(x => h('li', {}, h('span', { class: 'meta tiny' }, fmtD(x.at) + ' '), x.text)))),
      s.note ? row('Your note', s.note) : null,
      h('p', { class: 'meta tiny' }, s.checked ? 'Checked by you; your corrections override the automatic reading.' : 'Automatic reading of the record and abstract; not checked.'),
      h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn small ghost', type: 'button', onclick: edit }, 'Correct or check'), h('a', { class: 'btn small ghost', href: paperHref(s) }, 'Read the paper')), editing);
  }
  function regStats() {
    const R = Object.values(T.trials || {}), linked = new Set(Object.values(T.studies).flatMap(s => s.regs || []));
    return { R, linked, ongoing: R.filter(t => ONGOING.has(t.st)), stopped: R.filter(t => STOPPED.has(t.st)), withRes: R.filter(t => t.res),
      unpub: R.filter(t => unreported(t, linked)) };
  }
  function regTiles() {
    if (!optsOf(T).registry && !Object.keys(T.trials || {}).length) return [];
    const r = regStats();
    return [tile(r.R.length, 'registered trials'), tile(r.ongoing.length, 'trials under way'), tile(r.unpub.length, 'finished trials with no results or paper found', r.unpub.length ? 'warn' : '')];
  }
  function evmap(M) {
    const st = live(T), R = Object.values(T.trials || {});
    const COLS = [['Systematic reviews', 'sr', COLF.sr], ['Randomised trials', 'rct', COLF.rct], ['Other primary studies', 'prim', COLF.prim], ['Other', 'other', COLF.other]];
    const outs = M.topOutcomes.slice(0, 12).map(x => x[0]);
    const go = (o, col) => { fq = ''; fDesign = ''; fDir = ''; fFlag = ''; fOut = o; fCol = col; page = 0; openTab('studies'); };
    const heat = (n, max) => n ? `background:color-mix(in srgb, var(--accent) ${Math.round(12 + 55 * n / max)}%, transparent)` : '';
    const table = (title, note, heads, rows) => {
      const max = Math.max(1, ...rows.flatMap(r => r.cells.map(c => c.n)));
      return h('div', { class: 'card' }, h('h3', {}, title), h('p', { class: 'meta tiny' }, note), h('div', { class: 'pl-tbl' }, h('table', { class: 'stattable pl-map' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), ...heads.map(c => h('th', {}, c)))),
        h('tbody', {}, ...rows.map(r => h('tr', {}, h('th', { scope: 'row' }, r.label), ...r.cells.map(c => h('td', { class: c.n ? '' : 'gap', style: heat(c.n, max) },
          c.n ? (c.go ? h('button', { type: 'button', class: 'linkbtn', onclick: c.go, title: 'Show these studies' }, c.n.toLocaleString()) : c.n.toLocaleString()) : '0'))))))));
    };
    const regOut = (o, on) => R.filter(t => ONGOING.has(t.st) === on && (t.po || []).some(p => p.toLowerCase().includes(o.toLowerCase()))).length;
    const t1 = outs.length ? table('Outcomes by study design', 'Each cell counts the studies whose abstract names the outcome; empty cells are gaps in the map. Registered trials count primary outcomes that contain the phrase. Click a number to see the studies.',
      [...COLS.map(c => c[0]), 'Registered, under way', 'Registered, ended'],
      outs.map(o => ({ label: o, cells: [...COLS.map(([, d, f]) => ({ n: st.filter(s => f(s) && (val(s, 'outcomes') || []).includes(o)).length, go: () => go(o, d) })), { n: regOut(o, true) }, { n: regOut(o, false) }] })))
      : h('div', { class: 'card' }, h('p', { class: 'meta' }, 'Too few abstracts name their outcomes to draw an outcome map.'));
    const t2 = table('Populations by outcome type', 'Which groups are studied for which kinds of outcome, as mentioned in abstracts.', OUTS.map(o => o[1]),
      GROUPS.map(([k, l]) => ({ label: l, cells: OUTS.map(([ok]) => ({ n: st.filter(s => (val(s, 'groups') || []).includes(k) && (val(s, 'outs') || []).includes(ok)).length })) })));
    const t3 = table('Comparators by design', 'What the studies compare with, as named in abstracts.', COLS.map(c => c[0]),
      COMPS.map(c => c[0]).map(c => ({ label: c, cells: COLS.map(([, , f]) => ({ n: st.filter(s => f(s) && (s.comp || []).includes(c)).length })) })));
    return [h('div', { class: 'card pl-how' }, h('p', {}, 'An evidence and gap map shows where studies exist and where they do not, in the style of Campbell Collaboration and 3ie evidence and gap maps. Counts come from automatic reading of abstracts. A map shows how much research there is, not whether a treatment works.')), t1, h('div', { class: 'pl-2' }, t2, t3)];
  }
  let rf = '', rq = '';
  function registry() {
    const { R, ongoing, unpub, stopped, withRes } = regStats();
    if (!R.length) return [h('div', { class: 'card' }, h('p', {}, optsOf(T).registry ? 'No registered trials yet. Rescan to pull them from ClinicalTrials.gov.' : 'Registered trials are off for this topic. Edit the topic and tick "Add registered trials" under Advanced search settings.'))];
    const byPile = new Map(); for (const s of Object.values(T.studies)) for (const r of s.regs || []) { if (!byPile.has(r)) byPile.set(r, []); byPile.get(r).push(s); }
    const unpubSet = new Set(unpub.map(t => t.id));
    const FILT = [['', 'All statuses'], ['ongoing', 'Under way'], ['completed', 'Completed'], ['unpub', 'Finished 2+ years ago, no results or paper found'], ['named', 'Named in a paper (Europe PMC)'], ['stopped', 'Stopped or withdrawn'], ['results', 'Results posted'], ['linked', 'Cited by studies in the pile']];
    const list = R.filter(t => (!rf || (rf === 'ongoing' ? ONGOING.has(t.st) : rf === 'completed' ? t.st === 'completed' : rf === 'unpub' ? unpubSet.has(t.id) : rf === 'stopped' ? STOPPED.has(t.st) : rf === 'results' ? t.res : rf === 'named' ? t.pubN > 0 : byPile.has(t.id)))
      && (!rq || [t.t, t.id, t.sp, ...(t.po || []), ...(t.cty || []), ...(t.c || []), ...(t.iv || [])].join(' ').toLowerCase().includes(rq.toLowerCase()))).sort((a, b) => String(b.start).localeCompare(String(a.start)));
    const count = f => { const o = {}; for (const t of R) for (const k of [].concat(f(t))) if (k) o[k] = (o[k] || 0) + 1; return Object.entries(o).sort((a, b) => b[1] - a[1]); };
    const sy = Object.fromEntries(count(t => { const y = parseInt(String(t.start).slice(0, 4), 10); return y > 1990 ? String(y) : null; }));
    const ys = Object.keys(sy).map(Number), yMin = Math.min(...ys), yMax = Math.max(...ys);
    const yearData = ys.length ? Array.from({ length: yMax - yMin + 1 }, (_, i) => [yMin + i, sy[yMin + i] || 0]) : [];
    const q = h('input', { type: 'search', placeholder: 'Filter by words, NCT number, sponsor or country (Enter)', value: rq, onkeydown: e => { if (e.key === 'Enter') { rq = e.target.value; draw(); } } });
    const sel = h('select', { 'aria-label': 'Trial status', onchange: e => { rf = e.target.value; draw(); } }, ...FILT.map(([k, l]) => h('option', { value: k, selected: k === rf }, l)));
    const rs = T.regScan;
    return [h('div', { class: 'card' }, h('h3', {}, 'Registered trials (ClinicalTrials.gov)'),
        h('p', { class: 'meta tiny' }, (rs ? `${rs.total.toLocaleString()} registered studies match the query in ClinicalTrials.gov; ${R.length.toLocaleString()} kept${rs.off ? ` (${rs.off.toLocaleString()} left out because a part of the query is missing from their title, conditions, interventions and outcomes)` : ''}, last read ${fmtD(rs.at)}. ` : '') + 'Registries show trials that never reached a journal and trials still running, so they reveal gaps that publications alone hide. "No results or paper found" means no results are posted on ClinicalTrials.gov and no paper in Europe PMC names the registration number; a paper that omits the number is missed, so treat it as a lead to check.'),
        h('div', { class: 'pl-tiles' }, tile(R.length, 'registered'), tile(ongoing.length, 'under way'), tile(withRes.length, 'results posted'), tile(unpub.length, 'finished 2+ years ago, no results or paper found', unpub.length ? 'warn' : ''), tile(stopped.length, 'stopped or withdrawn'), tile(R.filter(t => byPile.has(t.id)).length, 'cited by studies in the pile'))),
      h('div', { class: 'pl-2' }, h('div', { class: 'card' }, h('h3', {}, 'Trials started per year'), yearData.length ? bars(yearData, { label: 'Registered trials started per year' }) : h('p', { class: 'meta' }, 'No start dates.')),
        h('div', { class: 'card' }, h('h3', {}, 'Where they recruit'), hbars(count(t => t.cty || []).slice(0, 12), R.length))),
      h('div', { class: 'pl-2' }, h('div', { class: 'card' }, h('h3', {}, 'Status'), hbars(count(t => t.st || 'not given'), R.length)),
        h('div', { class: 'card' }, h('h3', {}, 'Phase or type'), hbars(count(t => t.ph || t.ty || 'not given').slice(0, 8), R.length))),
      h('div', { class: 'card pl-filters' }, h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, q, sel, h('button', { class: 'btn small ghost', type: 'button', onclick: exportTrials }, 'Export trials CSV')),
        h('p', { class: 'meta' }, `${list.length.toLocaleString()} of ${R.length.toLocaleString()} trials`)),
      ...list.slice(0, 120).map(t => h('div', { class: 'card pl-trial' },
        h('div', { class: 'rhead' }, h('a', { href: 'https://clinicaltrials.gov/study/' + t.id, target: '_blank', rel: 'noopener noreferrer' }, h('b', {}, t.t)),
          h('span', { class: 'chips' }, h('span', { class: 'chip sm' + (ONGOING.has(t.st) ? ' ok' : STOPPED.has(t.st) ? ' warn' : '') }, t.st || 'status not given'),
            t.res ? h('span', { class: 'chip sm ok' }, 'results posted') : unpubSet.has(t.id) ? h('span', { class: 'chip sm bad' }, 'no results or paper found') : null,
            t.pubN > 0 ? h('a', { class: 'chip sm', href: `https://europepmc.org/search?query=%22${t.id}%22`, target: '_blank', rel: 'noopener noreferrer' }, `named in ${t.pubN} paper${t.pubN === 1 ? '' : 's'}`) : null)),
        h('p', { class: 'meta tiny' }, [t.id, t.ph || t.ty, t.n ? Number(t.n).toLocaleString() + ' participants' : '', t.start && `${t.start} \u2192 ${t.done || '?'}`, t.sp, (t.cty || []).slice(0, 4).join(', ')].filter(Boolean).join(' \u00b7 ')),
        t.po?.length ? h('p', { class: 'tiny' }, h('b', {}, 'Primary outcome: '), t.po.join('; ')) : null,
        byPile.has(t.id) ? h('p', { class: 'tiny' }, h('b', {}, 'In the pile: '), ...byPile.get(t.id).slice(0, 3).flatMap((x, i) => [i ? ' \u00b7 ' : '', h('a', { href: paperHref(x) }, x.title.slice(0, 90))])) : null,
        t.log?.length ? h('p', { class: 'meta tiny' }, 'Changes: ' + t.log.map(x => `${fmtD(x.at)} ${x.text}`).join('; ')) : null)),
      list.length > 120 ? h('p', { class: 'meta' }, `Showing 120 of ${list.length.toLocaleString()}; filter, or export the CSV for all.`) : null];
  }
  function exportTrials() {
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`, linked = new Set(Object.values(T.studies).flatMap(s => s.regs || []));
    const rows = Object.values(T.trials || {}).map(t => [t.id, t.t, t.st, t.ph, t.ty, t.n, t.start, t.pc, t.done, t.res, linked.has(t.id), t.pubN ?? '', t.sp, (t.cty || []).join('; '), (t.po || []).join(' | '), t.first, t.last].map(q).join(','));
    download(`registered-trials-${T.name.replace(/[^\w]+/g, '-').slice(0, 40)}.csv`, ['nct,title,status,phase,type,enrolment,start,primary_completion,completion,results_posted,cited_in_pile,papers_naming_nct,sponsor,countries,primary_outcomes,first_seen,last_seen', ...rows].join('\r\n'), 'text/csv');
  }
  function regChanges() {
    const feed = []; for (const t of Object.values(T.trials || {})) for (const x of t.log || []) feed.push({ ...x, t });
    if (!feed.length) return [];
    feed.sort((a, b) => b.at.localeCompare(a.at));
    return [h('div', { class: 'card' }, h('h3', {}, `Registered trial changes (${feed.length})`), h('ul', { class: 'pl-hist' }, ...feed.slice(0, 150).map(x => h('li', {}, h('span', { class: 'meta tiny' }, fmtD(x.at) + ' '), h('b', {}, x.text), ' \u2014 ',
      h('a', { href: 'https://clinicaltrials.gov/study/' + x.t.id, target: '_blank', rel: 'noopener noreferrer' }, x.t.t.slice(0, 110))))))];
  }
  let gReason = '';
  function gapRec(g) {
    const M = T.models.at(-1) || buildModel(T), out1 = M.topOutcomes[0]?.[0] || 'the main outcome';
    const cc = {}; for (const x of live(T)) for (const c of x.comp || []) cc[c] = (cc[c] || 0) + 1;
    const comp = g.comp || Object.entries(cc).sort((a, b) => b[1] - a[1])[0]?.[0] || 'usual care';
    const ep = [['E', 'Evidence', `${g.finding} (Evidara evidence pile of ${countOf(T).toLocaleString()} studies, read automatically from abstracts)`], ['P', 'Population', g.pop ? g.pop[0].toUpperCase() + g.pop.slice(1) : `People in the studies on ${T.name}`],
      ['I', 'Intervention or exposure', T.name], ['C', 'Comparison', comp], ['O', 'Outcome', g.out || out1], ['T', 'Time stamp', new Date().toISOString().slice(0, 10)], ['+', 'Study type', g.design || '']];
    const text = `${g.title}\nFinding: ${g.finding}\nHypothesis: ${g.hypothesis}\n` + ep.map(([k, l, v]) => `${k} (${l}): ${v}`).join('\n') + `\nModified protocol: ${g.protocol}\nReason for the gap: ${g.reason}, ${REASONS[g.reason]} (${g.picos})\n`;
    return { ep, text };
  }
  function gapCard(g) {
    const { ep, text } = gapRec(g);
    return h('div', { class: 'pl-gap sev' + g.sev },
      h('div', { class: 'rhead' }, h('h4', {}, g.title), h('span', { class: 'chips' }, h('span', { class: 'chip sm', title: 'Reason for the gap' }, `${g.reason} \u00b7 ${REASONS[g.reason]}`), g.picos ? h('span', { class: 'chip sm', title: 'PICOS element' }, g.picos) : null)),
      h('p', {}, h('b', {}, 'Finding: '), g.finding),
      g.items?.length ? h('ul', { class: 'pl-hist' }, ...g.items.map(([id, t, href]) => h('li', {}, h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, id), ' ', t))) : null,
      h('p', {}, h('b', {}, 'Hypothesis: '), g.hypothesis), h('p', {}, h('b', {}, 'Modified protocol: '), g.protocol),
      h('details', { class: 'pl-epicot' }, h('summary', {}, 'Research recommendation (EPICOT+)'),
        h('table', { class: 'stattable' }, h('tbody', {}, ...ep.map(([k, l, v]) => h('tr', {}, h('th', { scope: 'row' }, `${k} \u00b7 ${l}`), h('td', {}, v))))),
        h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { download('research-recommendation.txt', text, 'text/plain'); } } }, 'Copy recommendation')));
  }
  function changes() { return [...changesBase(), ...regChanges()]; }
  function changesBase() {
    const feed = []; for (const s of Object.values(T.studies)) for (const x of s.history || []) if (x.text !== 'Added to the pile') feed.push({ ...x, s });
    feed.sort((a, b) => b.at.localeCompare(a.at));
    return [h('div', { class: 'card' }, h('h3', {}, 'Model versions'), h('p', { class: 'meta tiny' }, 'Each version is the evidence model after a scan or a correction that changed it.'),
      h('ol', { class: 'pl-models', reversed: true }, ...T.models.slice().reverse().map((M, i) => h('li', {}, h('b', {}, `Version ${T.models.length - i}`), h('span', { class: 'meta' }, ' \u00b7 ' + fmtD(M.at)), h('div', {}, M.statement), M.changes?.length ? h('ul', {}, ...M.changes.map(c => h('li', { class: 'meta' }, c))) : null)))),
      h('div', { class: 'card' }, h('h3', {}, 'Scans'), h('div', { class: 'pl-tbl' }, h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['When', 'Matching', 'Read', 'New', 'Changed'].map(x => h('th', {}, x)))),
        h('tbody', {}, ...T.scans.slice().reverse().map(x => h('tr', {}, h('td', {}, fmtD(x.at)), h('td', {}, x.total.toLocaleString()), h('td', {}, x.got.toLocaleString()), h('td', {}, x.added.toLocaleString()), h('td', {}, x.changed.toLocaleString()))))))),
      h('div', { class: 'card' }, h('h3', {}, `Study changes (${feed.length})`), feed.length ? h('ul', { class: 'pl-hist' }, ...feed.slice(0, 150).map(x => h('li', {}, h('span', { class: 'meta tiny' }, fmtD(x.at) + ' '), h('b', {}, x.text), ' \u2014 ', h('a', { href: paperHref(x.s) }, x.s.title.slice(0, 110))))) : h('p', { class: 'meta' }, 'No changes yet. Rescan later to see retractions, corrections, journal versions of preprints and citation changes.'))];
  }
  function gaps() {
    const G = findGaps(T);
    const aiBox = h('div', {});
    const drawAi = () => aiBox.replaceChildren(...(T.ai || []).slice().reverse().map(a => h('div', { class: 'card pl-ai' }, h('div', { class: 'rhead' }, h('h4', {}, 'Drafted by Evidara AI'), h('span', { class: 'meta' }, fmtD(a.at))),
      h('p', { class: 'meta tiny' }, 'Automatic, not graded. Generated from the gaps and the study summaries below; check every claim against the studies before using it.'), h('div', { class: 'pl-aitext' }, a.text))));
    drawAi();
    const ask = async btn => {
      btn.disabled = true; btn.textContent = 'Drafting\u2026';
      try {
        const st = live(T).filter(s => PRIMARY.has(val(s, 'design')) || val(s, 'design') === SR).sort((a, b) => (b.citedBy || 0) - (a.citedBy || 0)).slice(0, 14);
        const gapText = G.map((g, i) => `Gap ${i + 1}: ${g.title}. ${g.finding}`).join('\n');
        const sources = [{ title: `Evidence pile summary: ${T.name}`, journal: 'Evidara evidence pile', year: new Date().getFullYear(), text: `${(T.models.at(-1) || buildModel(T)).statement}\n\n${gapText}` },
          ...st.map(s => ({ title: s.title, journal: s.journal, year: s.year, doi: s.doi, text: [`Design: ${val(s, 'design')}`, s.question && 'Question: ' + s.question, val(s, 'n') && 'Sample: ' + val(s, 'n'), (val(s, 'outcomes') || []).length && 'Outcomes: ' + val(s, 'outcomes').join('; '), s.conclusion && 'Conclusion: ' + s.conclusion].filter(Boolean).join('\n') }))];
        const r = await askAI(`For the topic "${T.name.slice(0, 120)}": using only these sources, what is missing or unexplained, and which testable hypotheses and modified study protocols would address each gap? Name the sources you rely on.`, sources, 'standard', 'advanced', { mode: 'answer', engine: 'free' });
        T.ai = [...(T.ai || []), { at: nowIso(), text: String(r.answer || '').slice(0, 20000) }].slice(-10); await save(T).catch(e => toast(e.message)); drawAi();
      } catch (e) { toast(/sign in/i.test(e.message) ? 'Sign in to use Evidara AI' : e.message); }
      btn.disabled = false; btn.textContent = 'Draft more with Evidara AI';
    };
    return [h('div', { class: 'card' }, h('h3', {}, `Gaps found (${G.length})`), h('p', { class: 'meta tiny' }, 'Automatic: rules applied to the counts in the pile (designs, sample sizes, directions, populations and outcomes mentioned in abstracts, registrations, versions). A gap here means the pile, as read from abstracts, lacks it; check the full papers and registries before acting.'),
      G.length ? null : h('p', { class: 'meta' }, 'No gaps found by the rules (or fewer than 5 studies).'),
      h('p', { class: 'meta tiny' }, 'Each gap names its reason, after ', h('a', { href: 'https://pubmed.ncbi.nlm.nih.gov/21937195/', target: '_blank', rel: 'noopener noreferrer' }, 'Robinson et al. 2011'), ' (A insufficient or imprecise, B biased, C inconsistent, D not the right information), and the PICOS element it concerns. Each has a research recommendation in the EPICOT+ format of ', h('a', { href: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC1602035/', target: '_blank', rel: 'noopener noreferrer' }, 'Brown et al. 2006'), '.'),
      G.length ? h('div', { class: 'row pl-reasons', style: 'gap:6px;flex-wrap:wrap;margin:8px 0' }, ...[['', 'All'], ...Object.entries(REASONS)].map(([k, l]) => { const n = k ? G.filter(g => g.reason === k).length : G.length; return h('button', { type: 'button', class: 'chip' + (gReason === k ? ' on' : ''), 'aria-pressed': String(gReason === k), onclick: () => { gReason = k; draw(); } }, `${k ? k + ' \u00b7 ' : ''}${l} (${n})`); })) : null,
      ...G.filter(g => !gReason || g.reason === gReason).map(gapCard),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:8px' }, h('button', { class: 'btn small', type: 'button', onclick: e => ask(e.currentTarget) }, 'Draft more with Evidara AI'),
        h('a', { class: 'btn small ghost', href: '#lab' }, 'Plan a study in Experiment Lab'), G.length ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`gaps-${T.name.replace(/[^\w]+/g, '-').slice(0, 40)}.txt`, `Gaps and research recommendations: ${T.name}\nEvidara evidence pile, ${new Date().toISOString().slice(0, 10)}. Automatic, from abstracts and registry records; not graded.\n\n` + G.map(g => gapRec(g).text).join('\n'), 'text/plain') }, 'Export all recommendations') : null, h('span', { class: 'meta tiny' }, 'Sends the gap list and short summaries of up to 14 studies to Evidara AI; needs sign-in.'))), aiBox];
  }
  draw();
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('scan') || (T.lastScan && optsOf(T).remind && Date.now() - new Date(T.lastScan) > optsOf(T).remind * 864e5)) {
    if (!T.lastScan || new URLSearchParams(location.hash.split('?')[1] || '').get('scan')) { history.replaceState(null, '', '#pile/' + T.id); rescan(); }
    else status.textContent = `Last scanned ${fmtD(T.lastScan)}. Rescan to pick up new studies and changes.`;
  }
}
