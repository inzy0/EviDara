// More databases for every MATRIX lens parameter, refreshed on a rolling schedule:
//   trials  ClinicalTrials.gov API v2 (NLM, public): trials under way (recruiting, active, not yet recruiting):
//           total count and the newest few, written to data/matrix/feed/trials/<lens>.json
//   trend   OpenAlex (CC0): papers per publication year over the last 11 years, written to feed/trend/<lens>.json.
//           Without a key OpenAlex allows about 100 calls a day, so this one fills slowly; set OPENALEX_KEY to go faster.
//   preprints  Europe PMC preprint index (medRxiv, bioRxiv and others), last 12 months: count and newest, NOT peer reviewed
//   guidelines   practice guidelines indexed in Europe PMC, last 10 years
//   retractions  retracted publications on the subject (Europe PMC), any year
//   funding      NIH RePORTER: projects funded in the last two fiscal years, newest, which institutes
//   safety       openFDA FAERS: adverse-event reports for parameters that name a drug or drug class
//   results      ClinicalTrials.gov: finished trials with results posted, newest results first
//   interest     Wikipedia page views of the matching article, last 12 months (public interest)
//   targets      Open Targets (CC0): genes and proteins most strongly linked to a disease parameter
//   eugrants     Europe PMC grant index: UK and European funders; grant facts only, no personal names
//   drugs        ChEMBL (CC BY-SA 3.0) mechanism and stage + DailyMed label link, for parameters naming a drug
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
async function trialsFor(n, { status = 'RECRUITING,ACTIVE_NOT_RECRUITING,NOT_YET_RECRUITING,ENROLLING_BY_INVITATION', extra = '', sort = 'StartDate:desc' } = {}) {
  // Exact phrases; if nothing is registered under them, every subject word of the label; then its first two words.
  // Searched only in conditions, interventions and titles: the default search also reads eligibility text.
  const area = x => `(AREA[ConditionSearch]${x} OR AREA[InterventionSearch]${x} OR AREA[TitleSearch]${x})`;
  // Each phrase gets the lens subject on its own: "age | older athletes" must not search every trial about age.
  const ancA = (term, text) => { const anc = anchorOf(n, text); return anc.length ? [`(${term}) AND (${anc.map(x => area(`"${x}"`)).join(' OR ')})`, text + ' + ' + anc.join('/')] : [term, text]; };
  const tries = steps(n).map(([k, v]) => { if (k !== 'ph') return ancA(v.map(area).join(' AND '), v.join(' '));
    const parts = v.map(p => ancA(area(`"${p}"`), p)); return [parts.map(x => '(' + x[0] + ')').join(' OR '), parts.map(x => x[1]).join(' | ')]; });
  for (const [mode, [term, label]] of tries.entries()) {
    const j = await getJSON(CT + new URLSearchParams({ 'query.term': extra ? `(${term}) AND ${extra}` : term, 'filter.overallStatus': status, countTotal: 'true', pageSize: '4', fields: CT_FIELDS + ',ResultsFirstPostDate', ...(sort ? { sort } : {}) }));
    await sleep(1300);   // ClinicalTrials.gov asks for about 50 requests a minute
    if (!j || j.limited) return j;
    if (!j.totalCount && mode < tries.length - 1) continue;
    return {
      at: today, n: j.totalCount || 0, q: label, mode,
      top: (j.studies || []).map(s => { const p = s.protocolSection || {}; return {
        id: p.identificationModule?.nctId, t: p.identificationModule?.briefTitle,
        ph: (p.designModule?.phases || []).filter(x => x !== 'NA').map(x => x.replace('EARLY_PHASE1', 'Early 1').replace('PHASE', '')).join('/') || null,
        st: p.statusModule?.overallStatus, s: p.statusModule?.startDateStruct?.date || null,
        sp: p.sponsorCollaboratorsModule?.leadSponsor?.name || null, en: p.designModule?.enrollmentInfo?.count ?? null,
        ...(p.statusModule?.resultsFirstPostDateStruct?.date ? { r: p.statusModule.resultsFirstPostDateStruct.date } : {}) };
      }).filter(x => x.id)
    };
  }
  return null;
}

// Finished trials whose results are posted on ClinicalTrials.gov, most relevant first: outcomes anyone can read.
const resultsFor = n => trialsFor(n, { status: 'COMPLETED,TERMINATED', extra: 'AREA[HasResults]true', sort: '' });   // most relevant first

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
// One Europe PMC search helper for preprints, guidelines and retractions: narrow-to-broad steps, each phrase anchored.
async function epmcFor(n, filter, { sort = 'P_PDATE_D desc', size = 3 } = {}) {
  const ta = x => `TITLE_ABS:"${String(x).replace(/"/g, ' ')}"`;
  const ancT = (term, text) => { const anc = anchorOf(n, text); return anc.length ? [`(${term}) AND (${anc.map(ta).join(' OR ')})`, text + ' + ' + anc.join('/')] : [term, text]; };
  const sets = steps(n).slice(0, 3).map(([k, v]) => { if (k !== 'ph') return ancT(v.map(ta).join(' AND '), v.join(' '));
    const parts = v.map(p => ancT(ta(p), p)); return [parts.map(x => '(' + x[0] + ')').join(' OR '), parts.map(x => x[1]).join(' | ')]; });
  for (const [mode, [term, label]] of sets.entries()) {
    const qy = `(${term}) AND ${filter}`;
    let j = null;
    for (let i = 0; i < 3 && !j; i++) { j = await getJSON(EP + new URLSearchParams({ query: qy, format: 'json', pageSize: String(size), resultType: 'core', sort })); if (!j || j.limited || j.errCode) { j = null; await sleep(5000 * (i + 1)); } }
    await sleep(300);
    if (!j) return null;
    if (!j.hitCount && mode < sets.length - 1) continue;
    return { at: today, n: j.hitCount || 0, q: label, mode,
      top: (j.resultList?.result || []).map(r => ({ id: r.id, src: r.source, t: strip(r.title), d: r.firstPublicationDate, by: r.bookOrReportDetails?.publisher || r.journalInfo?.journal?.isoabbreviation || r.journalInfo?.journal?.title || null, doi: r.doi || null })) };
  }
  return null;
}
const preFor = n => epmcFor(n, `SRC:PPR AND FIRST_PDATE:[${new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10)} TO ${today}]`);
// Clinical practice guidelines indexed in the last 10 years (Europe PMC / MEDLINE publication type).
const guideFor = n => epmcFor(n, `(PUB_TYPE:"practice guideline" OR PUB_TYPE:"guideline") AND FIRST_PDATE:[${YEAR - 10}-01-01 TO ${today}]`);
// Retracted publications on the subject, any year: an integrity signal, never a judgement on the field.
const retractFor = n => epmcFor(n, `PUB_TYPE:"retracted publication"`);

// ---------- NIH RePORTER: research funded in the last two fiscal years ----------
async function postJSON(url, body, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
      if (r.status === 429) return { limited: true };
      if (r.ok) return await r.json();
      if (r.status >= 400 && r.status < 500) return null;
    } catch {}
    await sleep(3000 * (i + 1));
  }
  return null;
}
async function fundFor(n) {
  const qt = x => `"${String(x).replace(/"/g, ' ')}"`;
  const ancF = (term, text) => { const anc = anchorOf(n, text); return anc.length ? [`(${term}) AND (${anc.map(qt).join(' OR ')})`, text + ' + ' + anc.join('/')] : [term, text]; };
  const sets = steps(n).slice(0, 3).map(([k, v]) => k !== 'ph' ? ancF(v.join(' AND '), v.join(' ')) : (() => { const parts = v.map(p => ancF(qt(p), p)); return [parts.map(x => '(' + x[0] + ')').join(' OR '), parts.map(x => x[1]).join(' | ')]; })());
  for (const [mode, [term, label]] of sets.entries()) {
    // Word matches read titles and NIH project terms only: abstracts mention too much in passing.
    const j = await postJSON('https://api.reporter.nih.gov/v2/projects/search', {
      criteria: { advanced_text_search: { operator: 'advanced', search_field: mode ? 'projecttitle,terms' : 'projecttitle,terms,abstracttext', search_text: term }, fiscal_years: [YEAR - 1, YEAR] },
      include_fields: ['ProjectNum', 'ProjectTitle', 'Organization', 'AwardAmount', 'AgencyIcAdmin', 'ProjectStartDate', 'FiscalYear', 'ApplId'],
      offset: 0, limit: 500, sort_field: 'project_start_date', sort_order: 'desc' });
    await sleep(1100);   // RePORTER asks for no more than one request a second
    if (!j || j.limited) return j;
    const total = j.meta?.total || 0;
    if (!total && mode < sets.length - 1) continue;
    const res = j.results || [], ic = {};
    for (const r of res) { const a = r.agency_ic_admin?.abbreviation; if (a) ic[a] = (ic[a] || 0) + 1; }
    return { at: today, n: total, q: label, mode, fy: [YEAR - 1, YEAR],
      usd: total <= res.length ? res.reduce((a, r) => a + (r.award_amount || 0), 0) : null,   // only when every project was read
      ic: Object.entries(ic).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, c]) => ({ k, c })),
      top: res.slice(0, 3).map(r => ({ id: r.appl_id, num: r.project_num, t: r.project_title, org: r.organization?.org_name || null, s: (r.project_start_date || '').slice(0, 10) || null, usd: r.award_amount ?? null, ic: r.agency_ic_admin?.abbreviation || null })) };
  }
  return null;
}

// ---------- openFDA: adverse-event reports (FAERS) for parameters that name a drug or drug class ----------
// Drugs are recognised locally from openFDA's own list of substance names and classes (refreshed monthly), plus
// international names FDA spells differently and plain-English class names.
const FDA = 'https://api.fda.gov/drug/';
const SALT = new Set('hydrochloride hcl sodium potassium calcium sulfate sulphate maleate mesylate besylate citrate tartrate fumarate succinate acetate phosphate bromide chloride magnesium monohydrate dihydrate trihydrate anhydrous hydrobromide dipropionate propionate furoate valerate decanoate disodium tromethamine'.split(' '));
const INTL = { paracetamol: 'ACETAMINOPHEN', adrenaline: 'EPINEPHRINE', noradrenaline: 'NOREPINEPHRINE', salbutamol: 'ALBUTEROL', lignocaine: 'LIDOCAINE', frusemide: 'FUROSEMIDE', 'glyceryl trinitrate': 'NITROGLYCERIN', pethidine: 'MEPERIDINE', ciclosporin: 'CYCLOSPORINE', rifampicin: 'RIFAMPIN', aciclovir: 'ACYCLOVIR', colecalciferol: 'CHOLECALCIFEROL', 'vitamin d': 'CHOLECALCIFEROL', 'co-trimoxazole': 'SULFAMETHOXAZOLE\\TRIMETHOPRIM', bendroflumethiazide: 'BENDROFLUMETHIAZIDE', aspirin: 'ASPIRIN' };
const CLASSES = [[/\bstatins?\b/, 'HMG-CoA Reductase Inhibitor [EPC]', 'statins'], [/\bopioids?\b/, 'Opioid Agonist [EPC]', 'opioids'], [/\bnsaids?\b|non-?steroidal anti-?inflammatory/, 'Nonsteroidal Anti-inflammatory Drug [EPC]', 'NSAIDs'],
  [/\bssris?\b|serotonin reuptake/, 'Serotonin Reuptake Inhibitor [EPC]', 'SSRIs'], [/\bsglt-?2\b/, 'Sodium-Glucose Cotransporter 2 Inhibitor [EPC]', 'SGLT2 inhibitors'], [/\bglp-?1\b/, 'GLP-1 Receptor Agonist [EPC]', 'GLP-1 receptor agonists'],
  [/\bbenzodiazepines?\b/, 'Benzodiazepine [EPC]', 'benzodiazepines'], [/\bcorticosteroids?\b|\bglucocorticoids?\b/, 'Corticosteroid [EPC]', 'corticosteroids'], [/\bbeta[- ]?blockers?\b/, 'beta-Adrenergic Blocker [EPC]', 'beta-blockers'],
  [/\bace inhibitors?\b/, 'Angiotensin Converting Enzyme Inhibitor [EPC]', 'ACE inhibitors'], [/angiotensin receptor blockers?|\barbs\b/, 'Angiotensin 2 Receptor Blocker [EPC]', 'angiotensin receptor blockers'],
  [/proton pump inhibitors?|\bppis?\b/, 'Proton Pump Inhibitor [EPC]', 'proton pump inhibitors'], [/\bbisphosphonates?\b/, 'Bisphosphonate [EPC]', 'bisphosphonates'], [/\bdoacs?\b|factor xa/, 'Factor Xa Inhibitor [EPC]', 'factor Xa inhibitors'],
  [/\bantipsychotics?\b/, 'Atypical Antipsychotic [EPC]', 'atypical antipsychotics'], [/checkpoint inhibitors?|\bpd-?1\b/, 'Programmed Death Receptor-1 Blocking Antibody [EPC]', 'PD-1 blockers'], [/anti-?tnf|tnf (?:inhibitors?|blockers?)/, 'Tumor Necrosis Factor Blocker [EPC]', 'TNF blockers'],
  [/calcium channel blockers?/, 'Calcium Channel Blocker [EPC]', 'calcium channel blockers'], [/\bthiazides?\b/, 'Thiazide Diuretic [EPC]', 'thiazide diuretics'], [/\binsulins?\b/, 'Insulin [EPC]', 'insulin']];
const SUFFIX = /(mab|nib|tide|pril|sartan|olol|statin|azole|cillin|mycin|cycline|floxacin|vir|gliflozin|gliptin|dipine|zepam|zolam|tidine|prazole|parin|xaban|gatran|lukast|semide|triptan|setron|dronate|platin|taxel|rubicin|tinib|zumab|ximab|umab|cept|glutide|tirzepatide|formin|lamide|barbital|oxetine|faxine|pramine|triptyline|peridol|apine|idone|caine|profen|fenac|coxib|sone|olone|nidazole|conazole)$/;
const NAMES = join(FEED, 'fda', '_names.json');
let fdaNames = null;
async function loadFdaNames() {
  if (fdaNames) return fdaNames;
  let c = existsSync(NAMES) ? JSON.parse(readFileSync(NAMES, 'utf8')) : { at: null, subs: [], probe: {} };
  if (age(c.at) > 30) {
    const j = await getJSON(FDA + 'label.json?count=openfda.substance_name.exact&limit=1000'); await sleep(400);
    if (j && j.results) c = { ...c, at: today, subs: j.results.map(r => r.term) };
  }
  const base = new Map();
  for (const sname of c.subs) { const w = sname.toLowerCase().split(/\s+/); const core = w.filter(x => !SALT.has(x)).join(' '); if (core && !base.has(core)) base.set(core, sname); }
  return fdaNames = { c, base };
}
async function drugOf(n) {
  const { c, base } = await loadFdaNames();
  const text = [n.label, ...(n.terms || []).slice(0, 3)].join(' ').toLowerCase();
  for (const [re, cls, name] of CLASSES) if (re.test(text)) return { kind: 'class', key: cls, name };
  for (const [k, v] of Object.entries(INTL)) if (new RegExp('\\b' + k.replace(/[-]/g, '[- ]?') + '\\b').test(text)) return { kind: 'sub', key: v, name: k };
  const toks = text.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);
  for (const len of [3, 2, 1]) for (let i = 0; i + len <= toks.length; i++) { const g = toks.slice(i, i + len).join(' '); if (g.length >= 5 && base.has(g)) return { kind: 'sub', key: base.get(g), name: g }; }
  // Names not in the top list (newer biologics, rarer drugs): ask openFDA once per word that looks like a drug name.
  for (const w of toks) {
    if (w.length < 6 || !SUFFIX.test(w)) continue;
    if (!(w in c.probe)) {
      const j = await getJSON(FDA + 'label.json?' + new URLSearchParams({ search: `openfda.substance_name:"${w}"`, limit: '1' })); await sleep(400);
      if (j && j.limited) return j;
      c.probe[w] = j?.results?.[0]?.openfda?.substance_name?.find(x => x.toLowerCase().includes(w)) || null;
      writeFileSync(NAMES, JSON.stringify(c));
    }
    if (c.probe[w]) return { kind: 'sub', key: c.probe[w], name: w };
  }
  return null;
}
const drugCache = new Map();
async function safetyFor(n) {
  const d = await drugOf(n);
  if (d && d.limited) return d;
  if (!d) return { at: today, none: true };
  const ck = d.kind + '|' + d.key;
  if (!drugCache.has(ck)) {
    const field = d.kind === 'class' ? 'patient.drug.openfda.pharm_class_epc' : 'patient.drug.openfda.substance_name';
    const sq = `${field}:"${d.key}"`;
    const all = await getJSON(FDA + 'event.json?' + new URLSearchParams({ search: sq, limit: '1' })); await sleep(400);
    if (all && all.limited) return all;
    const ser = await getJSON(FDA + 'event.json?' + new URLSearchParams({ search: `${sq} AND serious:1`, limit: '1' })); await sleep(400);
    const rx = await getJSON(FDA + 'event.json?' + new URLSearchParams({ search: sq, count: 'patient.reaction.reactionmeddrapt.exact', limit: '8' })); await sleep(400);
    if (!all || !all.meta) { drugCache.set(ck, null); }
    else drugCache.set(ck, { reports: all.meta.results?.total || 0, serious: ser?.meta?.results?.total ?? null, top: (rx?.results || []).map(r => ({ t: r.term.toLowerCase(), c: r.count })), upd: all.meta.last_updated || null });
  }
  const v = drugCache.get(ck);
  if (!v) return null;
  return { at: today, drug: d.name, key: d.key, kind: d.kind, ...v };
}

// ---------- Wikipedia: public interest (monthly page views of the matching article, last 12 full months) ----------
const WUA = { 'User-Agent': UA['User-Agent'], Accept: 'application/json' };
const near = (title, n) => { const tw = words(title), want = new Set([...labelWords(n), ...termWords(n)]); return tw.length && tw.filter(w => want.has(w) || [...want].some(x => x.slice(0, 5) === w.slice(0, 5))).length / tw.length >= 0.67; };
async function interestFor(n) {
  const qy = termWords(n).join(' ') || labelWords(n).join(' ');
  if (!qy) return null;
  const sr = await getJSON('https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ action: 'query', list: 'search', srsearch: qy, srlimit: '3', format: 'json' }), WUA); await sleep(150);
  if (!sr || sr.limited) return sr;
  // Only an article whose title is mostly the parameter's own words: a loose search returns neighbouring topics.
  const hit = (sr.query?.search || []).find(x => near(x.title, n));
  if (!hit) return { at: today, none: true, q: qy };
  const end = new Date(Date.UTC(YEAR, new Date().getUTCMonth(), 0)), start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
  const f = d => d.toISOString().slice(0, 10).replace(/-/g, '');
  const pv = await getJSON(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(hit.title.replace(/ /g, '_'))}/monthly/${f(start)}00/${f(end)}00`, WUA); await sleep(150);
  if (!pv || pv.limited) return pv;
  const m = (pv.items || []).map(x => ({ m: x.timestamp.slice(0, 6), v: x.views }));
  return { at: today, q: qy, title: hit.title, url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(hit.title.replace(/ /g, '_')), m, total: m.reduce((a, x) => a + x.v, 0) };
}

// ---------- Open Targets (CC0): genes and proteins linked to a disease parameter ----------
async function targetsFor(n) {
  const qy = termWords(n).join(' ') || labelWords(n).join(' ');
  if (!qy) return null;
  const gql = q => postJSON('https://api.platform.opentargets.org/api/v4/graphql', { query: q });
  const sj = await gql(`{ search(queryString:${JSON.stringify(qy)}, entityNames:["disease"], page:{index:0,size:3}){ hits { id name } } }`); await sleep(250);
  if (!sj || sj.limited) return sj;
  const hit = (sj.data?.search?.hits || []).find(h => near(h.name, n));
  if (!hit) return { at: today, none: true, q: qy };
  const dj = await gql(`{ disease(efoId:${JSON.stringify(hit.id)}){ name associatedTargets(page:{index:0,size:6}){ count rows{ score target{ id approvedSymbol approvedName } } } } }`); await sleep(250);
  const at = dj?.data?.disease?.associatedTargets;
  if (!at) return null;
  return { at: today, q: qy, id: hit.id, name: hit.name, n: at.count, top: at.rows.map(r => ({ id: r.target.id, sym: r.target.approvedSymbol, name: r.target.approvedName, sc: Math.round(r.score * 100) / 100 })) };
}

// ---------- Europe PMC grant index (Grist): UK and European funders (Wellcome, NIHR, UKRI, ERC and others) ----------
async function eugrantsFor(n) {
  const kw = x => `kw:"${String(x).replace(/"/g, ' ')}"`;
  const sets = steps(n).slice(0, 3).map(([k, v]) => k === 'ph' ? [v.map(kw).join(' OR '), v.join(' | ')] : [v.map(kw).join(' AND '), v.join(' ')]);
  for (const [mode, [term, label]] of sets.entries()) {
    const j = await getJSON('https://www.ebi.ac.uk/europepmc/GristAPI/rest/get/query=' + encodeURIComponent(term) + '&resultType=core&format=json'); await sleep(400);
    if (!j || j.limited) return j;
    const total = +j.HitCount || 0;
    if (!total && mode < sets.length - 1) continue;
    // Grant facts only (title, funder, institution, dates); people's names are left out.
    const recs = [].concat(j.RecordList?.Record || []).map(r => ({ id: r.Grant?.Id, t: r.Grant?.Title, f: r.Grant?.Funder?.Name || null, org: r.Institution?.Name || null, s: r.Grant?.StartDate || null, e: r.Grant?.EndDate || null })).filter(x => x.t);
    const live = recs.filter(x => !x.e || x.e >= today);
    return { at: today, n: total, q: label, mode, live: live.length, of: recs.length,
      top: recs.sort((a, b) => String(b.s || '').localeCompare(String(a.s || ''))).slice(0, 3) };
  }
  return null;
}

// ---------- ChEMBL (CC BY-SA 3.0) + DailyMed: how a named drug works, its development stage and official label ----------
async function drugsFor(n) {
  const d = await drugOf(n);
  if (d && d.limited) return d;
  if (!d || d.kind !== 'sub') return { at: today, none: true };
  const name = d.key.toLowerCase().split(/\s+/).filter(w => !SALT.has(w)).join(' ');
  const mj = await getJSON('https://www.ebi.ac.uk/chembl/api/data/molecule/search.json?' + new URLSearchParams({ q: name, limit: '5' })); await sleep(400);
  if (!mj) return null;
  const mol = (mj.molecules || []).find(m => (m.pref_name || '').toLowerCase() === name) || (mj.molecules || []).find(m => (m.pref_name || '').toLowerCase().startsWith(name));
  let moa = [];
  if (mol) {
    const pid = mol.molecule_hierarchy?.parent_chembl_id || mol.molecule_chembl_id;
    const mc = await getJSON('https://www.ebi.ac.uk/chembl/api/data/mechanism.json?' + new URLSearchParams({ molecule_chembl_id: pid, limit: '5' })); await sleep(400);
    moa = [...new Set((mc?.mechanisms || []).map(x => x.mechanism_of_action).filter(Boolean))].slice(0, 3);
  }
  const lj = await getJSON(FDA + 'label.json?' + new URLSearchParams({ search: `openfda.substance_name:"${d.key}"`, limit: '1' })); await sleep(400);
  const setid = lj?.results?.[0]?.set_id || null;
  return { at: today, drug: d.name, key: d.key, chembl: mol?.molecule_chembl_id || null, phase: mol?.max_phase != null ? +mol.max_phase : null, approved: mol?.first_approval || null, atc: (mol?.atc_classifications || [])[0] || null, moa, setid };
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
  guidelines: { fn: guideFor, budget: +(process.env.INTAKE_GUIDELINES || 500), stale: 14 },
  retractions: { fn: retractFor, budget: +(process.env.INTAKE_RETRACTIONS || 400), stale: 30 },
  funding: { fn: fundFor, budget: +(process.env.INTAKE_FUNDING || 400), stale: 14 },
  safety: { fn: safetyFor, budget: +(process.env.INTAKE_SAFETY || 600), stale: 30 },
  results: { fn: resultsFor, budget: +(process.env.INTAKE_RESULTS || 250), stale: 14 },
  interest: { fn: interestFor, budget: +(process.env.INTAKE_INTEREST || 600), stale: 30 },
  targets: { fn: targetsFor, budget: +(process.env.INTAKE_TARGETS || 500), stale: 60 },
  eugrants: { fn: eugrantsFor, budget: +(process.env.INTAKE_EUGRANTS || 500), stale: 14 },
  drugs: { fn: drugsFor, budget: +(process.env.INTAKE_DRUGS || 600), stale: 60 },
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
  } else if (name === 'guidelines' || name === 'retractions') {
    const seen = new Map();
    for (const [id, r] of v) for (const t of r.top || []) if (!seen.has(t.id)) seen.set(t.id, { ...t, node: id });
    s.sum = { total: v.reduce((a, [, r]) => a + (r.n || 0), 0), withAny: v.filter(([, r]) => r.n > 0).length };
    s.newest = [...seen.values()].filter(t => t.d).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 12);
  } else if (name === 'funding') {
    const seen = new Map();
    for (const [id, r] of v) for (const t of r.top || []) if (!seen.has(t.id)) seen.set(t.id, { ...t, node: id });
    s.sum = { projects: v.reduce((a, [, r]) => a + (r.n || 0), 0), withFunding: v.filter(([, r]) => r.n > 0).length };
    s.newest = [...seen.values()].filter(t => t.s).sort((a, b) => b.s.localeCompare(a.s)).slice(0, 12);
    s.most = v.filter(([, r]) => r.n > 0).sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([id, r]) => ({ node: id, n: r.n }));
  } else if (name === 'safety') {
    const drugs = new Map();
    for (const [id, r] of v) if (!r.none && r.key) { const d = drugs.get(r.key) || { drug: r.drug, kind: r.kind, reports: r.reports, serious: r.serious, nodes: [] }; d.nodes.push(id); drugs.set(r.key, d); }
    s.sum = { withDrug: [...drugs.values()].reduce((a, d) => a + d.nodes.length, 0), drugs: drugs.size };
    s.drugs = [...drugs.values()].sort((a, b) => b.reports - a.reports).slice(0, 12);
  } else if (name === 'results') {
    const seen = new Map();
    for (const [id, r] of v) for (const t of r.top || []) if (!seen.has(t.id)) seen.set(t.id, { ...t, node: id });
    s.sum = { total: v.reduce((a, [, r]) => a + (r.n || 0), 0), withAny: v.filter(([, r]) => r.n > 0).length };
    s.newest = [...seen.values()].filter(t => t.r).sort((a, b) => b.r.localeCompare(a.r)).slice(0, 12);
  } else if (name === 'interest') {
    const w = v.filter(([, r]) => !r.none && r.total);
    s.sum = { withArticle: w.length };
    s.most = w.sort((a, b) => b[1].total - a[1].total).slice(0, 8).map(([id, r]) => ({ node: id, title: r.title, total: r.total }));
  } else if (name === 'targets') {
    const w = v.filter(([, r]) => !r.none && r.top);
    s.sum = { withTargets: w.length };
    const g = new Map();
    // Shared only across different diseases: three parameters that map to the same disease share nothing new.
    for (const [id, r] of w) for (const t of r.top) { const x = g.get(t.sym) || { sym: t.sym, id: t.id, nodes: [], dis: new Set() }; x.nodes.push(id); x.dis.add(r.name); g.set(t.sym, x); }
    s.shared = [...g.values()].filter(x => x.dis.size >= 2).sort((a, b) => b.dis.size - a.dis.size).slice(0, 12).map(({ dis, ...x }) => ({ ...x, diseases: [...dis] }));
  } else if (name === 'eugrants') {
    const seen = new Map();
    for (const [id, r] of v) for (const t of r.top || []) if (!seen.has(t.id)) seen.set(t.id, { ...t, node: id });
    s.sum = { grants: v.reduce((a, [, r]) => a + (r.n || 0), 0), withAny: v.filter(([, r]) => r.n > 0).length };
    s.newest = [...seen.values()].filter(t => t.s).sort((a, b) => String(b.s).localeCompare(String(a.s))).slice(0, 10);
  } else if (name === 'drugs') {
    const w = v.filter(([, r]) => !r.none && r.key), seen = new Map();
    for (const [id, r] of w) { const x = seen.get(r.key) || { ...r, nodes: [] }; x.nodes.push(id); seen.set(r.key, x); }
    s.sum = { drugs: seen.size };
    s.list = [...seen.values()].map(({ at, ...x }) => x).slice(0, 30);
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
  // The lens panel needs only totals and lists: a small copy without the per-parameter records.
  const { nodes: _n, ...sum } = s; mkdirSync(join(out, 'sum'), { recursive: true });
  writeFileSync(join(out, 'sum', s.lens + '.json'), JSON.stringify(sum));
}
