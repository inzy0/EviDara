// Evidence map (PICOS): a circular, time-aware map of everything researched about one condition.
// Centre = the condition. Ring 1 = nine branches: the PICOS core (Population, Intervention, Comparison, Outcome,
// Study design) plus Topography (body), Methods & assessment, Context & settings, Linked conditions. Ring 2 = the
// subjects inside each branch, sized by number of studies and coloured by a computed status.
// HOW IT IS BUILT (no AI writes anything):
//  - studies across databases: PubMed/MEDLINE (richest — MeSH UIs + structured abstracts), Europe PMC for everything
//    not in MEDLINE (PMC-only, preprints, patents, Agricola), and OpenAlex (Crossref, repositories, proceedings,
//    books — ~250M works), all deduplicated by PMID / PMCID / DOI;
//  - the MeSH headings NLM indexers assigned (Europe PMC records resolve MeSH by name through the MeSH-name index);
//  - each heading is placed in a branch by its MeSH tree (MeSH 2026, U.S. National Library of Medicine);
//  - counts, years, designs and the intervention x outcome gap matrix are counted from those records;
//  - exact whole-PubMed counts are fetched for any node you open;
//  - findings, limitations and future-research items are sentences quoted verbatim from the abstracts, with PMIDs.
// Status labels are computed signals from the shown rules, never claims about effectiveness.
import { h, toast, store, download, uid } from './util.js';
import { icon } from './icons.js';
import { CONFIG } from './config.js';

const EU = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
// Europe PMC federates many platforms beyond PubMed/MEDLINE — PMC, preprint servers (bioRxiv/medRxiv), patents,
// Agricola and more — and still carries MeSH for the indexed records. We reach it through the hardened Evidara relay
// (retries transient upstream blips, caches at the edge); if no relay is configured we call Europe PMC directly.
const EPMC_REST = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const epmcBase = () => (CONFIG.apiUrl ? CONFIG.apiUrl.replace(/\/$/, '') + '/epmc' : EPMC_REST);
async function epmcGet(path, ms = 45000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(epmcBase() + path, { signal: ctl.signal }); if (!r.ok) throw new Error('Europe PMC HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
async function epmcCount(query) { try { const j = await epmcGet(`/search?query=${encodeURIComponent(query)}&format=json&pageSize=1&resultType=idlist`); return +(j.hitCount || 0); } catch { return 0; } }
// OpenAlex (~250M works) aggregates Crossref, institutional repositories, DOAJ, conference proceedings, books and
// journals not in PubMed/Europe PMC — reached through the Evidara /oa relay (owner's polite-pool key, IP-capped).
const OA_REST = 'https://api.openalex.org';
const oaBase = () => (CONFIG.apiUrl ? CONFIG.apiUrl.replace(/\/$/, '') + '/oa' : OA_REST);
async function oaGet(path, ms = 45000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(oaBase() + path, { signal: ctl.signal }); if (!r.ok) throw new Error('OpenAlex HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
async function oaCount(query) { try { const j = await oaGet(`/works?filter=title_and_abstract.search:${encodeURIComponent(query)},is_paratext:false&per-page=1`); return +(j.meta?.count || 0); } catch { return 0; } }
// Rebuild a plain abstract from OpenAlex's inverted index {word: [positions]} so auto-MeSH can read it.
function invToText(inv) { if (!inv) return ''; const w = []; for (const [word, pos] of Object.entries(inv)) for (const p of pos) w[p] = word; return w.join(' ').replace(/\s+/g, ' ').trim(); }
const OA_DESIGN = { review: 'Review' }; // OpenAlex has no RCT/SR granularity; only 'review' maps to a design type.
function understandOa(w) {
  const ids = w.ids || {};
  const pmid = (String(ids.pmid || '').match(/(\d+)\s*$/) || [])[1] || '';
  const pmcid = (String(ids.pmcid || '').match(/(PMC\d+)/i) || [])[1] || '';
  const doi = String(w.doi || '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase();
  const title = (w.display_name || '').replace(/\s+/g, ' ').slice(0, 300);
  const abstract = invToText(w.abstract_inverted_index);
  const m = autoMeshFor(title, [], abstract);
  const uid = pmid ? 'MED:' + pmid : pmcid ? 'PMC:' + pmcid : doi ? 'DOI:' + doi : 'OA:' + String(w.id || '').split('/').pop();
  const href = pmcid || (pmid ? 'MED:' + pmid : '');
  const ext = w.id || (doi ? 'https://doi.org/' + doi : null);
  const pt = OA_DESIGN[w.type] ? [OA_DESIGN[w.type]] : [];
  return { uid, pmid, pmcid, doi, src: 'OA', href, ext, automesh: m.length > 0, title, journal: w.primary_location?.source?.display_name || '', year: +w.publication_year || 0, pt, m, q: scanAbstractText(abstract) };
}
const SRC_LABEL = { PPR: 'preprint', PMC: 'PMC full text', PAT: 'patent', AGR: 'Agricola', CBA: 'Chinese biomed', ETH: 'thesis', HIR: 'grey literature', NBK: 'book', OA: 'OpenAlex' };
const NOW = new Date().getFullYear();
const SECTORS = [
  { id: 'P', name: 'Population', color: '#7aa2f7', core: true },
  { id: 'I', name: 'Intervention', color: '#ff7a59', core: true },
  { id: 'C', name: 'Comparison', color: '#e0af68', core: true },
  { id: 'O', name: 'Outcome', color: '#9ece6a', core: true },
  { id: 'S', name: 'Study design', color: '#bb9af7', core: true },
  { id: 'T', name: 'Topography (body)', color: '#73daca' },
  { id: 'M', name: 'Methods & assessment', color: '#7dcfff' },
  { id: 'X', name: 'Context & settings', color: '#f7768e' },
  { id: 'L', name: 'Linked conditions', color: '#c0caf5' },
];
const PER = { P: 9, I: 14, C: 7, O: 14, S: 9, T: 9, M: 9, X: 7, L: 9 };
const STATUS = {
  established: { name: 'Established', color: '#2ec27e', rule: 'At least 1 systematic review or meta-analysis and 8+ studies' },
  emerging: { name: 'Emerging', color: '#ff9f1c', rule: 'Half or more of its studies are from the last 3 years' },
  synth: { name: 'Needs synthesis', color: '#3a86ff', rule: '2+ randomised trials but no systematic review yet' },
  test: { name: 'Needs testing', color: '#e5383b', rule: 'Intervention studied 3+ times but never in a randomised trial' },
  growing: { name: 'Growing', color: '#8d99ae', rule: 'Studied, none of the above signals' },
  sparse: { name: 'Sparse', color: '#495057', rule: '1-2 studies only' },
};
const DESIGN_PT = { 'Randomized Controlled Trial': 'Randomised controlled trial', 'Systematic Review': 'Systematic review', 'Meta-Analysis': 'Meta-analysis', 'Clinical Trial': 'Clinical trial', 'Controlled Clinical Trial': 'Controlled clinical trial',
  'Observational Study': 'Observational study', 'Case Reports': 'Case report', 'Review': 'Review', 'Practice Guideline': 'Guideline', 'Guideline': 'Guideline', 'Comparative Study': 'Comparative study', 'Multicenter Study': 'Multicentre study', 'Clinical Trial Protocol': 'Trial protocol', 'Validation Study': 'Validation study', 'Evaluation Study': 'Evaluation study' };
const OUT_NAMES = new Set(['Treatment Outcome', 'Quality of Life', 'Recurrence', 'Return to Sport', 'Patient Satisfaction', 'Pain Measurement', 'Range of Motion, Articular', 'Muscle Strength', 'Recovery of Function', 'Disability Evaluation', 'Patient Reported Outcome Measures', 'Reinjury', 'Treatment Failure', 'Postoperative Complications', 'Survival Rate', 'Mortality', 'Incidence', 'Prevalence', 'Risk Factors', 'Length of Stay']);
const CMP_NAMES = new Set(['Placebos', 'Placebo Effect', 'Sham', 'Standard of Care', 'Watchful Waiting', 'Usual Care']);
const GENERIC = new Set(['Time Factors', 'Follow-Up Studies', 'Reproducibility of Results', 'Contrast Media', 'Sensitivity and Specificity', 'Surveys and Questionnaires', 'Data Collection', 'Pilot Projects', 'Feasibility Studies', 'Research Design']);
const SKIP = new Set(['Humans', 'Animals', 'Female', 'Male', 'Adult', 'Middle Aged', 'Aged', 'Young Adult', 'Adolescent', 'Child', 'Aged, 80 and over', 'Infant', 'Child, Preschool']);
const POP_CHECK = new Set(['Female', 'Male', 'Adult', 'Middle Aged', 'Aged', 'Young Adult', 'Adolescent', 'Child', 'Aged, 80 and over', 'Infant', 'Child, Preschool', 'Animals']);
// Full MeSH 2026 hierarchy (data/mesh_tree.json): names, tree numbers, and the 2-level categories used for branches.
// LEX (data/mesh_lex.json): a lexical index of MeSH descriptor names + real NLM entry terms (synonyms) -> UI, used to
// AUTO-MATCH MeSH onto records NLM never indexed (preprints, PMC-only, patents) by plain dictionary lookup over their
// title / author keywords / abstract. This is deterministic string matching against the controlled vocabulary, not a
// model and not NLM human indexing — every auto-matched heading is flagged so the map stays honest.
let CATS = null, TREE = null, TN2UI = null, NAME2UI = null, LEX = null;
async function cats(withLex = true) {
  if (TREE) { if (withLex && !LEX) { try { LEX = (await (await fetch('data/mesh_lex.json')).json()).lex || {}; } catch { LEX = {}; } } return CATS; }
  const j = await (await fetch('data/mesh_tree.json')).json();
  TREE = j.d; TN2UI = {}; CATS = {}; NAME2UI = new Map();
  for (const [ui, [name, tns]] of Object.entries(TREE)) { const list = tns ? tns.split('|') : []; for (const t of list) TN2UI[t] = ui; CATS[ui] = [...new Set(list.map(t => t.split('.').slice(0, 2).join('.')))].join('|'); if (name) NAME2UI.set(name.toLowerCase(), ui); }
  if (withLex) { try { LEX = (await (await fetch('data/mesh_lex.json')).json()).lex || {}; } catch { LEX = {}; } }
  return CATS;
}
// One study's MeSH headings (or author keywords that are exact MeSH names) placed into PICOS branches by the same
// MeSH-tree rules the map uses. Loads only the tree, not the lexicon. Age/sex headings are kept but marked generic.
export async function sectorsForNames(names) {
  await cats(false);
  const out = [], seen = new Set();
  for (const n of names || []) {
    const ui = NAME2UI.get(String(n || '').trim().toLowerCase()); if (!ui || seen.has(ui)) continue; seen.add(ui);
    const nm = nameOf(ui); if (nm === 'Humans' || nm === 'Animals') continue;
    out.push({ name: nm, ui, sector: sectorOf(ui, nm), generic: POP_CHECK.has(nm) || GENERIC.has(nm) });
  }
  return out;
}
// Generic headings we never auto-assign from free text (they appear everywhere and would flood the map).
const AUTO_STOP = new Set([...SKIP, ...GENERIC, 'Humans', 'Research', 'Disease', 'Therapeutics', 'Diagnosis', 'Patients', 'Methods']);
// Deterministic MeSH auto-match: longest-phrase, non-overlapping lookups of title/keywords (any length) and abstract
// (multi-word only, for precision) against the MeSH lexical index. Returns [ui, major(0), auto(1)] triples, ranked.
function autoMeshFor(title, keywords, abstract) {
  if (!LEX) return [];
  const found = new Map();
  const scan = (text, weight, minWords) => {
    const words = String(text || '').toLowerCase().replace(/[^a-z0-9\s'/-]/g, ' ').split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      for (let n = 4; n >= minWords; n--) {
        if (i + n > words.length) continue;
        const phrase = words.slice(i, i + n).join(' ');
        if (phrase.length < 5) continue;
        const ui = LEX[phrase];
        if (ui) { found.set(ui, (found.get(ui) || 0) + weight * n); i += n - 1; break; }
      }
    }
  };
  scan(title, 3, 1);
  for (const k of (keywords || [])) scan(k, 3, 1);
  scan(abstract, 1, 2);
  const out = [];
  for (const [ui, sc] of [...found.entries()].sort((a, b) => b[1] - a[1])) { if (AUTO_STOP.has(nameOf(ui))) continue; out.push([ui, 0, 1]); if (out.length >= 12) break; }
  return out;
}
const nameOf = ui => TREE?.[ui]?.[0] || ui;
const treesOf = ui => (TREE?.[ui]?.[1] || '').split('|').filter(Boolean);

function sectorOf(ui, name) {
  if (POP_CHECK.has(name)) return 'P';
  if (CMP_NAMES.has(name)) return 'C';
  if (OUT_NAMES.has(name)) return 'O';
  const t = ((CATS && CATS[ui]) || '').split('|'); const has = p => t.some(x => x.startsWith(p));
  if (GENERIC.has(name)) return null;
  if (has('E05.318') || has('N05.715') || has('V')) return 'S';
  if (has('I03')) return 'X'; // sports and activities: the context a study is set in
  if (has('M01')) return 'P';
  if (has('E02') || has('E04') || has('E03') || has('D27') || has('D26') || has('E07')) return 'I';
  if (has('G') || has('C23') || has('F01') || has('F02') || has('E01.789') || has('N06')) return 'O';
  if (has('E01') || has('E05') || has('L01')) return 'M';
  if (has('A')) return 'T';
  if (has('I0') || has('N02') || has('N03') || has('Z01') || has('N04')) return 'X';
  if (has('C')) return 'L';
  return null;
}

// --------------------------------------------------------------------------------------------- data --
const CUE_SCAN = {
  findings: /\b(conclusion|we found|results (show|suggest|indicate)|was associated with|were associated with|significantly (improved|reduced|increased|decreased|lower|higher)|is effective|was effective|evidence (suggests|supports|indicates))/i,
  limits: /\b(limitation|limited by|small sample|interpret(ed)? with caution|risk of bias|low (quality|certainty)|heterogeneity|lack of (high-quality|randomi[sz]ed|controlled)|few (studies|trials))/i,
  future: /\b(future (research|studies|trials)|further (research|studies|investigation|trials)|warrant|needed to (confirm|determine|establish|clarify)|should (investigate|examine|explore|be investigated)|more (research|studies|high-quality))/i,
};
// One PubMed record, understood and kept small: headings (UI + major flag), design, year, and up to two verbatim
// sentences each for what was found, the stated limitations and the future research called for.
function understand(pa) {
  const t = sel => pa.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() || '';
  const year = +(t('Article Journal JournalIssue PubDate Year') || (t('Article Journal JournalIssue PubDate MedlineDate').match(/\d{4}/) || [0])[0]) || 0;
  const q = { findings: [], limits: [], future: [] };
  for (const a of pa.querySelectorAll('Abstract AbstractText')) {
    const label = (a.getAttribute('Label') || a.getAttribute('NlmCategory') || '').toLowerCase();
    for (const x of a.textContent.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z])/)) {
      if (x.length < 40 || x.length > 420) continue;
      for (const k of Object.keys(q)) if (q[k].length < 2 && CUE_SCAN[k].test(x) && (k !== 'findings' || !label || /conclu|result|finding|interpret/.test(label))) q[k].push(x);
    }
  }
  const pmid = t('MedlineCitation > PMID');
  const ids = Object.fromEntries([...pa.querySelectorAll('PubmedData ArticleIdList ArticleId')].map(x => [x.getAttribute('IdType'), x.textContent.trim()]));
  const title = t('ArticleTitle').slice(0, 300);
  let m = [...pa.querySelectorAll('MeshHeading > DescriptorName')].map(d => [d.getAttribute('UI'), d.getAttribute('MajorTopicYN') === 'Y' ? 1 : 0]);
  let automesh = false;
  if (!m.length) { // PubMed record not yet MeSH-indexed (in process): auto-match from its own title/keywords/abstract
    const kws = [...pa.querySelectorAll('KeywordList Keyword')].map(k => k.textContent.trim());
    const absText = [...pa.querySelectorAll('Abstract AbstractText')].map(a => a.textContent).join(' ');
    m = autoMeshFor(title, kws, absText); automesh = m.length > 0;
  }
  return { uid: 'MED:' + pmid, pmid, pmcid: ids.pmc || '', doi: (ids.doi || '').toLowerCase(), src: 'MED', href: 'MED:' + pmid, automesh, title, journal: t('Journal ISOAbbreviation') || t('Journal Title'), year,
    pt: [...pa.querySelectorAll('PublicationType')].map(x => x.textContent.trim()).filter(x => DESIGN_PT[x]), m, q };
}
// Scan a flat abstract string (Europe PMC gives one unstructured string, not labelled sections) for the same cues.
function scanAbstractText(text) {
  const q = { findings: [], limits: [], future: [] };
  const clean = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return q;
  for (const x of clean.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    if (x.length < 40 || x.length > 420) continue;
    for (const k of Object.keys(q)) if (q[k].length < 2 && CUE_SCAN[k].test(x)) q[k].push(x);
  }
  return q;
}
// One Europe PMC record (preprint, PMC-only article, patent, Agricola, …), reduced to the same shape as a PubMed
// record. MeSH comes by descriptor name (Europe PMC gives no UI), resolved to a UI through the MeSH-name index.
function understandEpmc(r) {
  const year = +r.pubYear || +((r.firstPublicationDate || '').slice(0, 4)) || 0;
  let m = (r.meshHeadingList?.meshHeading || []).map(mh => { const ui = NAME2UI.get((mh.descriptorName || '').toLowerCase()); return ui ? [ui, mh.majorTopic_YN === 'Y' ? 1 : 0] : null; }).filter(Boolean);
  const pt = (r.pubTypeList?.pubType || []).map(x => String(x).trim()).filter(x => DESIGN_PT[x]);
  const title = (r.title || '').replace(/\s+/g, ' ').slice(0, 300);
  const kw = (r.keywordList?.keyword || []).map(String);
  let automesh = false;
  if (!m.length) { m = autoMeshFor(title, kw, r.abstractText || ''); automesh = m.length > 0; }
  const pmid = r.pmid || '';
  const uid = pmid ? 'MED:' + pmid : (r.source || 'EPMC') + ':' + (r.id || r.pmcid || r.doi || Math.random().toString(36).slice(2));
  const href = r.pmcid || (pmid ? 'MED:' + pmid : '');
  const ext = r.source && r.id ? `https://europepmc.org/article/${r.source}/${r.id}` : null;
  return { uid, pmid, pmcid: r.pmcid || '', src: r.source || 'EPMC', id: r.id || '', doi: r.doi || '', href, ext, automesh,
    title, journal: r.journalTitle || r.journalInfo?.journal?.title || r.bookOrReportDetails?.publisher || '', year,
    pt, m, q: scanAbstractText(r.abstractText || '') };
}
async function esCount(euFetch, term) { return +((await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=0&term=${encodeURIComponent(term)}`)).json()).esearchresult?.count || 0); }
// PubMed only returns the first ~10,000 records of any one search (efetch rejects retstart > 9999 with HTTP 400),
// so a big topic is split by publication DATE until every slice is safely under that ceiling. The range is given as
// {y,m,d} dates and bisected by the calendar midpoint: sparse years resolve in one count call, dense recent ranges
// recurse down to months and, if needed, days — so no slice can ever exceed the retrievable window.
const PM_CEIL = 9000, DAY_MS = 86400000;
const ymd = d => `${d.y}/${String(d.m).padStart(2, '0')}/${String(d.d).padStart(2, '0')}`;
const dayTerm = (query, lo, hi) => `(${query}) AND ${ymd(lo)}:${ymd(hi)}[dp]`;
const toObj = ms => { const dt = new Date(ms); return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }; };
async function slices(euFetch, query, lo, hi) {
  const c = await esCount(euFetch, dayTerm(query, lo, hi));
  if (!c) return [];
  const loMs = Date.UTC(lo.y, lo.m - 1, lo.d), hiMs = Date.UTC(hi.y, hi.m - 1, hi.d);
  // under the ceiling, or a single day that still isn't (vanishingly rare) — can't subdivide further
  if (c <= PM_CEIL || hiMs - loMs < DAY_MS) return [[lo, hi, Math.min(c, 9999)]];
  const midMs = loMs + Math.floor((hiMs - loMs) / 2 / DAY_MS) * DAY_MS;
  const nextMs = midMs + DAY_MS;
  return [...await slices(euFetch, query, lo, toObj(midMs)), ...await slices(euFetch, query, toObj(nextMs), hi)];
}
// Scan every study across platforms: PubMed/MEDLINE first (richest — MeSH UIs + structured abstracts), then Europe
// PMC for everything NOT already in MEDLINE (preprints, PMC-only articles, patents, Agricola…), deduplicated by a
// stable uid. cap = Infinity means no ceiling (scan everything); the Stop button and incremental saving are the
// guardrails. If Europe PMC is unreachable, the PubMed results still stand and epmcErr is reported.
async function scanAll(query, { cap = Infinity, since = '', onStep = () => {}, stop = () => false, onBatch = () => {} } = {}) {
  const { euFetch } = await import('./moresrc.js');
  const q = since ? `(${query}) AND ("${since}"[EDAT] : "3000"[EDAT])` : query;
  const recs = [], seen = new Set(), seenPmid = new Set(), seenPmc = new Set(), seenDoi = new Set();
  // Deduplicate across databases: a record is new only if its uid and every strong id (pmid, pmcid, doi) are unseen.
  const push = r => {
    if (!r || seen.has(r.uid)) return;
    if (r.pmid && seenPmid.has(r.pmid)) return;
    if (r.pmcid && seenPmc.has(r.pmcid)) return;
    if (r.doi && seenDoi.has(r.doi)) return;
    seen.add(r.uid); if (r.pmid) seenPmid.add(r.pmid); if (r.pmcid) seenPmc.add(r.pmcid); if (r.doi) seenDoi.add(r.doi);
    recs.push(r);
  };
  const denom = todo => (cap === Infinity ? todo : Math.min(todo, cap));
  onStep('Counting studies across the databases…');
  const exact = { total: await esCount(euFetch, query), rct: await esCount(euFetch, `(${query}) AND randomized controlled trial[pt]`), sr: await esCount(euFetch, `(${query}) AND (systematic review[pt] OR meta-analysis[pt])`), recent: await esCount(euFetch, `(${query}) AND ${NOW - 2}:${NOW}[dp]`) };
  // Everything in Europe PMC that is NOT a MEDLINE record (those are covered, more richly, by the PubMed pass).
  const epmcExtraQ = `(${query}) AND NOT (SRC:MED)` + (since ? ` AND (FIRST_PDATE:[${since.replace(/\//g, '-')} TO 3000-01-01])` : '');
  exact.epmcExtra = await epmcCount(epmcExtraQ);
  exact.oa = await oaCount(query); // OpenAlex total reach (includes overlaps with the above; deduped during the scan)
  exact.platforms = exact.total + exact.epmcExtra;
  const parts = await slices(euFetch, q, { y: 1800, m: 1, d: 1 }, { y: NOW + 1, m: 12, d: 31 });
  const todo = parts.reduce((a, x) => a + x[2], 0) + exact.epmcExtra + Math.round(exact.oa * 0.5);
  // ---- PubMed / MEDLINE ---- (newest slices first)
  for (const [lo, hi] of parts.sort((a, b) => Date.UTC(b[0].y, b[0].m - 1, b[0].d) - Date.UTC(a[0].y, a[0].m - 1, a[0].d))) {
    const es = await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=0&usehistory=y&term=${encodeURIComponent(dayTerm(q, lo, hi))}`)).json();
    const { webenv, querykey, count } = es.esearchresult || {};
    // never let retstart cross NCBI's 9,999 ceiling even if a slice counted slightly high
    for (let start = 0; start < +count && start < 9800; start += 200) {
      if (stop() || recs.length >= cap) return { exact, recs, todo, capped: recs.length >= cap, stopped: stop() };
      const lbl = lo.y === hi.y ? `${lo.y}` : `${lo.y}-${hi.y}`;
      onStep(`Scanning PubMed / MEDLINE: ${recs.length.toLocaleString()} of ${denom(todo).toLocaleString()} read (${lbl})…`, recs.length / denom(todo));
      const xml = await (await euFetch(`${EU}/efetch.fcgi?db=pubmed&retmode=xml&query_key=${querykey}&WebEnv=${encodeURIComponent(webenv)}&retstart=${start}&retmax=200`, 60000)).text();
      const doc = new DOMParser().parseFromString(xml, 'text/xml');
      for (const pa of doc.querySelectorAll('PubmedArticle')) push(understand(pa));
      onBatch(recs);
    }
  }
  // ---- Europe PMC breadth (preprints, PMC-only, patents, Agricola…), paged by cursorMark, deduped against MEDLINE ----
  let epmcErr = null;
  if (exact.epmcExtra > 0) {
    try {
      let cursor = '*';
      for (let guard = 0; guard < 100000; guard++) {
        if (stop() || recs.length >= cap) return { exact, recs, todo, capped: recs.length >= cap, stopped: stop() };
        const page = await epmcGet(`/search?query=${encodeURIComponent(epmcExtraQ)}&format=json&resultType=core&pageSize=100&cursorMark=${encodeURIComponent(cursor)}`);
        const list = page.resultList?.result || [];
        for (const r of list) push(understandEpmc(r));
        onStep(`Scanning Europe PMC (preprints, PMC, patents…): ${recs.length.toLocaleString()} of ${denom(todo).toLocaleString()} read…`, recs.length / denom(todo));
        onBatch(recs);
        const nc = page.nextCursorMark;
        if (!list.length || !nc || nc === cursor) break;
        cursor = nc;
      }
    } catch (e) { epmcErr = e.message || String(e); }
  }
  // ---- OpenAlex (Crossref, repositories, DOAJ, proceedings, books…), deduped against everything above, auto-MeSH'd ----
  let oaErr = null;
  if (exact.oa > 0 && !stop() && recs.length < cap) {
    try {
      const sel = 'id,display_name,publication_year,type,doi,ids,primary_location,abstract_inverted_index';
      const oaFilter = `title_and_abstract.search:${encodeURIComponent(query)},is_paratext:false` + (since ? `,from_publication_date:${since.replace(/\//g, '-')}` : '');
      let cursor = '*';
      for (let guard = 0; guard < 100000; guard++) {
        if (stop() || recs.length >= cap) return { exact, recs, todo, capped: recs.length >= cap, stopped: stop(), epmcErr, oaErr };
        const page = await oaGet(`/works?filter=${oaFilter}&per-page=200&cursor=${encodeURIComponent(cursor)}&select=${sel}`);
        const list = page.results || [];
        for (const w of list) push(understandOa(w));
        onStep(`Scanning OpenAlex — Crossref, repositories, proceedings, books: ${recs.length.toLocaleString()} of ${denom(todo).toLocaleString()} read…`, Math.min(1, recs.length / denom(todo)));
        onBatch(recs);
        cursor = page.meta?.next_cursor;
        if (!list.length || !cursor) break;
      }
    } catch (e) { oaErr = e.message || String(e); }
  }
  return { exact, recs, todo, capped: false, stopped: stop(), epmcErr, oaErr };
}
// Saved topics (this browser): the understood records, so the map reopens instantly and updates only add new studies.
const topicKey = qy => 'pm:' + qy.trim().toLowerCase();
async function saveTopic(t) { const { idb } = await import('./idb.js'); return idb.set(topicKey(t.query), t); }
export async function loadTopic(qy) { const { idb } = await import('./idb.js'); return idb.get(topicKey(qy)); }
export async function listTopics() { const { idb } = await import('./idb.js'); const out = []; for (const k of await idb.keys('pm:')) { const t = await idb.get(k); if (t) out.push({ query: t.query, at: t.at, n: t.recs.length, total: t.exact?.total || 0 }); } return out.sort((a, b) => b.at.localeCompare(a.at)); }
async function deleteTopic(qy) { const { idb } = await import('./idb.js'); return idb.del(topicKey(qy)); }
// Open (or create) a Mind-tree notebook for this query and jump straight to its readable Study guide.
// Matches a scanned topic to a tree by query; the guide reads the scan from IndexedDB (no network/AI).
export function openStudyGuide(query) {
  const q = String(query || '').trim(); if (!q) return;
  let v; try { v = JSON.parse(localStorage.getItem('evd:trees') || 'null'); } catch {}
  if (!v || !Array.isArray(v.notebooks)) v = { version: 1, notebooks: [] };
  const low = q.toLowerCase();
  let nb = v.notebooks.find(n => (n.picosQuery || '').toLowerCase() === low) || v.notebooks.find(n => (n.title || '').toLowerCase() === low);
  if (!nb) { nb = { id: uid(), title: q, emoji: '🌳', created: Date.now(), updated: Date.now(), nodes: [], edges: [], chat: [], view: 'guide', picosQuery: q }; v.notebooks.unshift(nb); }
  else { nb.picosQuery = nb.picosQuery || q; nb.view = 'guide'; nb.updated = Date.now(); }
  try { localStorage.setItem('evd:trees', JSON.stringify(v)); } catch {}
  location.hash = `#trees/${nb.id}/guide`;
}

// ---- Public library: prebuilt maps anyone can load straight from the site, no scan ----
// A manifest (data/picos/index.json) + one gzipped file per map (data/picos/<slug>.json.gz). Loading a public map
// caches it into this browser's IndexedDB, so it reopens instantly and the Mind-trees library can read it too.
const PUB_DIR = 'data/picos';
export const slugifyTopic = qy => String(qy || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
export async function listPublicTopics() {
  try { const r = await fetch(`${PUB_DIR}/index.json`, { cache: 'no-cache' }); if (!r.ok) return []; const j = await r.json(); return (Array.isArray(j) ? j : j.maps || []).filter(m => m && m.slug && m.query); }
  catch { return []; }
}
async function fetchTopicFile(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (/\.gz($|\?)/.test(url)) {
    if (typeof DecompressionStream !== 'function') throw new Error('gzip unsupported in this browser');
    const text = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text();
    return JSON.parse(text);
  }
  return r.json();
}
export async function loadPublicTopic(entry) {
  const slug = typeof entry === 'string' ? entry : entry.slug;
  const file = (typeof entry === 'object' && entry.file) || `${slug}.json.gz`;
  let topic;
  try { topic = await fetchTopicFile(`${PUB_DIR}/${file}`); }
  catch (e) { try { topic = await fetchTopicFile(`${PUB_DIR}/${slug}.json`); } catch { throw e; } }
  if (!topic || !topic.query || !Array.isArray(topic.recs)) throw new Error('that public map file is empty or malformed');
  await saveTopic(topic);
  return topic;
}
// Owner: package a locally-saved map for the public library — a gzipped file (if the browser supports it) and the
// manifest entry. The caller downloads the file + an updated index.json and commits both to site/data/picos/.
export async function exportTopic(query) {
  const t = await loadTopic(query); if (!t) throw new Error('no saved map for "' + query + '"');
  const json = JSON.stringify(t); const slug = slugifyTopic(query); const studies = t.recs?.length || 0;
  let blob, file;
  if (typeof CompressionStream === 'function') {
    blob = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    file = `${slug}.json.gz`;
  } else { blob = new Blob([json], { type: 'application/json' }); file = `${slug}.json`; }
  const entry = { slug, query: t.query, file, studies, total: t.exact?.total || studies, rct: t.exact?.rct || 0, reviews: t.exact?.sr || 0, at: t.at, bytes: blob.size };
  return { blob, file, entry };
}
// runtime shape used by the views
const hydrate = recs => recs.map(r => ({ ...r, uid: r.uid || (r.pmid ? 'MED:' + r.pmid : (r.src || 'MED') + ':' + (r.id || r.pmid || '')), src: r.src || 'MED', href: r.href || (r.pmid ? 'MED:' + r.pmid : (r.pmcid || '')), mesh: (r.m || []).map(([ui, mj, auto]) => ({ ui, name: nameOf(ui), major: !!mj, auto: !!auto })) }));
// Loop-based min/max — Math.min(...bigArray) overflows the call stack past ~120k args (a big map has 1M+ records).
const arrMin = (a, init = Infinity) => { let m = init; for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; };
const arrMax = (a, init = -Infinity) => { let m = init; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };

function build(query, recs, yearCap = 9999, includeAuto = true) {
  const R = recs.filter(r => !r.year || r.year <= yearCap);
  const isRct = r => r.pt.includes('Randomized Controlled Trial');
  const isSr = r => r.pt.includes('Systematic Review') || r.pt.includes('Meta-Analysis');
  // the condition itself: the most frequent major disease heading, plus any heading named in the query
  const qWords = query.toLowerCase().split(/\W+/).filter(w => w.length > 3);
  const majorC = {}; for (const r of R) for (const m of r.mesh) if (m.major && sectorOf(m.ui, m.name) === 'L') majorC[m.name] = (majorC[m.name] || 0) + 1;
  const core = new Set(Object.entries(majorC).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]));
  const nodes = new Map();
  const add = (sec, key, name, r) => {
    const k = sec + '|' + key; let n = nodes.get(k);
    if (!n) { n = { sec, key, name, recs: [], years: {} }; nodes.set(k, n); }
    if (n.recs.at(-1) !== r) { n.recs.push(r); if (r.year) n.years[r.year] = (n.years[r.year] || 0) + 1; }
  };
  for (const r of R) {
    for (const p of r.pt) if (DESIGN_PT[p]) add('S', 'pt:' + p, DESIGN_PT[p], r);
    for (const m of r.mesh) {
      if (!includeAuto && m.auto) continue;
      if (core.has(m.name) || qWords.some(w => m.name.toLowerCase() === w)) continue;
      const sec = sectorOf(m.ui, m.name); if (!sec) continue;
      if (sec !== 'P' && SKIP.has(m.name)) continue;
      add(sec, m.ui || m.name, m.name, r);
    }
  }
  // Comparison branch: placebo / sham headings + interventions compared head-to-head inside randomised trials
  const topI = [...nodes.values()].filter(n => n.sec === 'I').sort((a, b) => b.recs.length - a.recs.length).slice(0, 25);
  const pairs = {};
  for (const r of R.filter(isRct)) { const inR = topI.filter(n => n.recs.includes(r)).map(n => n.name).sort(); for (let i = 0; i < inR.length; i++) for (let j = i + 1; j < inR.length; j++) { const k = inR[i] + ' vs ' + inR[j]; (pairs[k] ||= []).push(r); } }
  for (const [k, list] of Object.entries(pairs)) if (list.length >= 2) for (const r of list) add('C', 'vs:' + k, k, r);
  for (const n of nodes.values()) {
    const N = n.recs.length; n.n = N; n.rct = n.recs.filter(isRct).length; n.sr = n.recs.filter(isSr).length; n.recent = n.recs.filter(r => r.year >= NOW - 2).length;
    const testable = ['I', 'O', 'C', 'M', 'T'].includes(n.sec);
    n.status = N <= 2 ? 'sparse' : n.sec === 'I' && n.rct === 0 ? 'test' : testable && n.rct >= 2 && n.sr === 0 ? 'synth' : n.recent / N >= 0.5 ? 'emerging' : n.sr >= 1 && N >= 8 ? 'established' : 'growing';
  }
  const bySec = Object.fromEntries(SECTORS.map(s => [s.id, [...nodes.values()].filter(n => n.sec === s.id).sort((a, b) => b.n - a.n)]));
  return { R, core: [...core], bySec, nodes, isRct, isSr };
}

// verbatim sentences by cue, each with its record
const CUE = {
  findings: /\b(conclusion|we found|results (show|suggest|indicate)|was associated with|were associated with|significantly (improved|reduced|increased|decreased|lower|higher)|is effective|was effective|evidence (suggests|supports|indicates))/i,
  limits: /\b(limitation|limited by|small sample|interpret(ed)? with caution|risk of bias|low (quality|certainty)|heterogeneity|lack of (high-quality|randomi[sz]ed|controlled)|few (studies|trials))/i,
  future: /\b(future (research|studies|trials)|further (research|studies|investigation|trials)|warrant|needed to (confirm|determine|establish|clarify)|should (investigate|examine|explore|be investigated)|more (research|studies|high-quality))/i,
};
function quotes(recs, kind, max = 12) {
  const out = []; const seen = new Set();
  for (const r of recs) for (const x of (r.q?.[kind] || [])) { const k = x.slice(0, 80).toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push({ s: x, r }); if (out.length >= max) return out; }
  return out;
}

// A compact, structured digest of a saved PICOS topic for reuse elsewhere (e.g. the Mind-tree notebook).
// Pulls only real, already-scanned records from this browser — no network, no AI. Returns null if not scanned here.
export async function topicSummary(query) {
  const t = await loadTopic(query); if (!t) return null;
  await cats(); // MeSH names/sectors must be loaded before build()/hydrate() (crashes otherwise when opened cold)
  const recs = hydrate(t.recs || []);
  const b = build(query, recs, 9999, true);
  const q2 = (kind) => quotes(recs, kind, 10).map(({ s, r }) => ({ s, title: r.title || '', year: r.year || 0, pmcid: r.pmcid || '', href: r.href || '', doi: r.doi || '', journal: r.journal || '' }));
  const sec = id => (b.bySec[id] || []).map(n => ({ name: n.name, n: n.n, rct: n.rct, sr: n.sr, status: n.status, recs: n.recs }));
  const interventions = sec('I').slice(0, 24), outcomes = sec('O').slice(0, 16);
  // untested intervention x outcome pairs (a gap to test): no study has both, from the scanned records
  const gaps = [];
  for (const i of interventions.slice(0, 14)) { const iset = new Set(i.recs); for (const o of outcomes.slice(0, 12)) { const both = o.recs.filter(r => iset.has(r)).length; if (both === 0) gaps.push({ i: i.name, o: o.name }); } }
  const strip = arr => arr.map(({ recs, ...rest }) => rest);
  const years = recs.map(r => r.year).filter(Boolean);
  return {
    found: true, query: t.query, at: t.at,
    counts: { total: t.exact?.total || recs.length, studies: recs.length, rct: recs.filter(b.isRct).length, reviews: recs.filter(b.isSr).length },
    since: years.length ? arrMin(years) : null,
    findings: q2('findings'), limits: q2('limits'), future: q2('future'),
    interventions: strip(interventions), outcomes: strip(outcomes), gaps: gaps.slice(0, 24),
    topography: strip(sec('L').slice(0, 12)), population: strip(sec('P').slice(0, 12)),
  };
}
// The FULL scanned library, auto-classified for the Mind trees: every record grouped under its MeSH category within
// each PICOS sector (Population, Intervention, Comparison, Outcome, Study design, Topography, Methods, Context,
// Linked conditions), quality-sorted (randomised trials & reviews first, then newest). No caps, no AI — real records.
export async function topicLibrary(query, { includeAuto = true } = {}) {
  const t = await loadTopic(query); if (!t) return { found: false, query };
  await cats(); // ensure MeSH names/sectors are loaded before build()/hydrate()
  const recs = hydrate(t.recs || []);
  const S = build(query, recs, 9999, includeAuto);
  const keyOf = r => r.pmcid || (r.pmid ? 'MED:' + r.pmid : (r.href || r.doi || r.uid || ''));
  const strip = r => ({ key: keyOf(r), title: r.title || '', year: r.year || 0, journal: r.journal || '', rct: S.isRct(r), sr: S.isSr(r) });
  const qsort = (a, b) => (S.isRct(b) - S.isRct(a)) || (S.isSr(b) - S.isSr(a)) || ((b.year || 0) - (a.year || 0));
  const sectors = [];
  for (const sc of SECTORS) {
    const cats = (S.bySec[sc.id] || []).filter(n => n.n >= 1)
      .sort((a, b) => b.n - a.n)
      .map(n => ({ name: n.name, n: n.n, rct: n.rct, sr: n.sr, status: n.status, studies: n.recs.slice().sort(qsort).map(strip) }));
    if (cats.length) sectors.push({ sec: sc.id, name: sc.name, color: sc.color, cats });
  }
  return { found: true, query: t.query, at: t.at, total: recs.length,
    counts: { total: t.exact?.total || recs.length, studies: recs.length, rct: recs.filter(S.isRct).length, reviews: recs.filter(S.isSr).length },
    sectors };
}

// ---- Topic Study Builder: a scratch→advanced curriculum from the scanned records (no AI writes facts) ----
// Superficial→deep aspect spine; within each aspect categories are ordered Basic→Intermediate→Advanced by evidence
// maturity. Plus specialty/domain bands, multi-specialty crossover studies, consensus strength, heuristic
// agreement/disagreement flags (verbatim quotes only), untested gaps, common theory, and linking questions.
const ASPECTS = [
  { key: 'structure', emoji: '🧱', label: 'Structure & types', match: /structure|type|classif|morpholog|gross anatom|shape/i, sec: ['T'] },
  { key: 'composition', emoji: '🧬', label: 'Composition & fibres', match: /collagen|fibr|matrix|proteoglycan|elastin|composition|extracellular|tenocyte|cell/i },
  { key: 'architecture', emoji: '🏗️', label: 'Architecture & ultrastructure', match: /architect|ultrastructure|cross.?section|fascicle|crimp|alignment/i },
  { key: 'development', emoji: '🌱', label: 'Development & ageing', match: /develop|embry|growth|ageing|aging|maturation|senescence/i },
  { key: 'mechanism', emoji: '⚙️', label: 'Mechanism & mechanics', match: /mechan|biomech|physiolog|stiffness|elastic|viscoelastic|tensile|signal|molecular/i },
  { key: 'load', emoji: '🏋️', label: 'Load & training', match: /load|exercise|training|strength|physical activ|sport|stress|strain|conditioning|overload/i },
  { key: 'injury', emoji: '🩹', label: 'Injury, flags & complications', match: /injur|ruptur|tear|tendinopath|tendinitis|lesion|complication|pain|overuse|strain injur/i },
  { key: 'healing', emoji: '🩺', label: 'Healing & regeneration', match: /healing|repair|regenerat|wound|remodel|scar/i },
  { key: 'nutrition', emoji: '🥗', label: 'Nutrition, recovery & supplements', match: /nutri|diet|supplement|vitamin|protein|amino|food|recovery|rest|sleep/i },
  { key: 'treatment', emoji: '💉', label: 'Treatment & rehabilitation', match: /therap|treatment|surg|rehabilit|graft|inject|conservativ|management|physiotherap/i, sec: ['I'] },
  { key: 'outcome', emoji: '🎯', label: 'Outcomes & measures', match: null, sec: ['O'] },
  { key: 'intercorrelation', emoji: '🔗', label: 'Intercorrelation (muscle · fascia · bone · joint)', match: /muscle|fascia|ligament|bone|joint|myotendinous|enthesis|aponeurosis/i, sec: ['L'] },
];
const POS_CUE = /\b(improv|effective|efficac|benefit|signific(ant|antly)? (increas|improv|reduc|better|higher)|was effective|is effective|superior|reduc(e|ed|es) (pain|risk|the)|enhanc|promot(e|ed|es)|positive (effect|associat)|associated with (improv|better|reduc|lower|decreas)|beneficial)/i;
const NEG_CUE = /\b(no (significant|signif\.?|effect|benefit|difference|associat|improvement|change)|not (effective|significant|associat|superior|beneficial)|ineffective|no clear|insufficient evidence|lack of (effect|benefit|efficac|evidence)|did not (improve|reduce|differ|change|affect)|failed to|no evidence|unclear|conflicting|inconclusive)/i;
const polarity = s => { const p = POS_CUE.test(s), n = NEG_CUE.test(s); return n && !p ? 'neg' : p && !n ? 'pos' : (p && n) ? 'mixed' : 'neutral'; };
export async function topicCurriculum(query, { includeAuto = true } = {}) {
  const t = await loadTopic(query); if (!t) return { found: false, query };
  await cats();
  const recs = hydrate(t.recs || []);
  const S = build(query, recs, 9999, includeAuto);
  const keyOf = r => r.pmcid || (r.pmid ? 'MED:' + r.pmid : (r.href || r.doi || r.uid || ''));
  const strip = r => ({ key: keyOf(r), title: r.title || '', year: r.year || 0, journal: r.journal || '', rct: S.isRct(r), sr: S.isSr(r) });
  const qsort = (a, b) => (S.isRct(b) - S.isRct(a)) || (S.isSr(b) - S.isSr(a)) || ((b.year || 0) - (a.year || 0));
  const levelOf = st => st === 'established' ? 'basic' : (st === 'emerging' || st === 'test' || st === 'sparse') ? 'advanced' : 'intermediate';
  const consensusOf = (sr, rct) => sr >= 2 ? 'strong' : sr === 1 ? 'moderate' : rct >= 2 ? 'trials' : 'limited';
  // every category across every sector
  const allCats = [];
  for (const sc of SECTORS) for (const n of (S.bySec[sc.id] || [])) allCats.push({ name: n.name, sec: sc.id, secName: sc.name, n: n.n, rct: n.rct, sr: n.sr, status: n.status, level: levelOf(n.status), recs: n.recs });
  // assign to the first matching aspect; leftovers go to "More headings"
  const used = new Set();
  const aspects = ASPECTS.map(a => {
    const members = allCats.filter(c => !used.has(c) && ((a.sec && a.sec.includes(c.sec)) || (a.match && a.match.test(c.name))));
    members.forEach(c => used.add(c));
    return { key: a.key, emoji: a.emoji, label: a.label, cats: members };
  });
  const leftovers = allCats.filter(c => !used.has(c));
  if (leftovers.length) aspects.push({ key: 'more', emoji: '➕', label: 'More headings', cats: leftovers });
  const LR = { basic: 0, intermediate: 1, advanced: 2 };
  const shapeCat = c => {
    const fq = [], seenQ = new Set(); for (const r of c.recs) for (const s of (r.q?.findings || [])) { const k = s.slice(0, 80).toLowerCase(); if (seenQ.has(k)) continue; seenQ.add(k); fq.push({ s, pol: polarity(s), title: r.title || '', key: keyOf(r) }); }
    const pos = fq.filter(x => x.pol === 'pos'), neg = fq.filter(x => x.pol === 'neg');
    const conflict = (pos.length && neg.length) ? { pos: pos.slice(0, 3), neg: neg.slice(0, 3) } : null;
    // verbatim findings for the reading view (reviews/positive first, then any)
    const findings = [...fq].sort((a, b) => (b.pol !== 'neutral') - (a.pol !== 'neutral')).slice(0, 6);
    return { name: c.name, sec: c.sec, secName: c.secName, n: c.n, rct: c.rct, sr: c.sr, level: c.level, consensus: consensusOf(c.sr, c.rct), conflict, findings, studies: c.recs.slice().sort(qsort).slice(0, 12).map(strip) };
  };
  aspects.forEach(a => { a.cats = a.cats.sort((x, y) => (LR[x.level] - LR[y.level]) || (y.n - x.n)).slice(0, 24).map(shapeCat); });
  const aspectsOut = aspects.filter(a => a.cats.length);
  // specialty/domain bands
  const specialties = SECTORS.map(sc => ({ sec: sc.id, name: sc.name, cats: (S.bySec[sc.id] || []).slice(0, 16).map(n => ({ name: n.name, n: n.n })) })).filter(s => s.cats.length);
  // multi-combined specialty: records spanning >=3 sectors (cross-cutting, high value), quality first
  const recSecs = new Map();
  for (const r of recs) { const secs = new Set(); for (const m of r.mesh) { if (!includeAuto && m.auto) continue; const sx = sectorOf(m.ui, m.name); if (sx) secs.add(sx); } recSecs.set(r, secs); }
  const crossover = recs.filter(r => recSecs.get(r).size >= 3).sort(qsort).slice(0, 40).map(r => ({ ...strip(r), specialties: [...recSecs.get(r)] }));
  // untested intervention -> outcome gaps
  const I = (S.bySec.I || []).slice(0, 20), O = (S.bySec.O || []).slice(0, 16);
  const gaps = []; for (const i of I) { const iset = new Set(i.recs); for (const o of O) if (!o.recs.some(r => iset.has(r))) gaps.push({ i: i.name, o: o.name }); }
  // common theory: the headings shared across the most records (the loop every specialty returns to)
  const common = allCats.slice().sort((a, b) => b.n - a.n).slice(0, 24).map(c => ({ name: c.name, n: c.n, sec: c.secName }));
  // linking questions: future-research calls (verbatim) + the gaps phrased as questions
  const future = quotes(recs, 'future', 30).map(({ s, r }) => ({ q: s, from: 'future', title: r.title || '', key: keyOf(r) }));
  const linking = [...future, ...gaps.slice(0, 20).map(g => ({ q: `Does ${g.i} affect ${g.o}? No study in the scan pairs them yet.`, from: 'gap' }))];
  return { found: true, query: t.query, at: t.at, total: recs.length,
    counts: { total: t.exact?.total || recs.length, studies: recs.length, rct: recs.filter(S.isRct).length, reviews: recs.filter(S.isSr).length },
    aspects: aspectsOut, specialties, crossover, gaps: gaps.slice(0, 40), common, linking };
}

// Umbrella hierarchy: every heading rolls up its MeSH tree inside its branch (e.g. Resistance Training -> Exercise
// Therapy -> Physical Therapy Modalities -> Therapeutics), each node counting distinct studies.
const ROOTS = { P: ['M01'], I: ['E02', 'E04', 'E03', 'E07', 'D27', 'D26'], C: [], O: ['G', 'C23', 'F01', 'F02', 'E01.789', 'N06'], S: ['E05.318', 'N05.715', 'V'], T: ['A'], M: ['E01', 'E05', 'L01'], X: ['I0', 'N02', 'N03', 'N04', 'Z01'], L: ['C'] };
function umbrella(R, core, qWords, isRct, isSr, includeAuto = true) {
  const root = { id: 'root', name: '', n: R.length, kids: new Map(), rct: R.filter(isRct).length, sr: R.filter(isSr).length, recent: R.filter(r => r.year >= NOW - 2).length, sample: [] };
  for (const sc of SECTORS) root.kids.set(sc.id, { id: sc.id, sec: sc.id, name: sc.name, n: 0, rct: 0, sr: 0, recent: 0, kids: new Map(), sample: [] });
  const bump = (node, r) => { node.n++; if (isRct(r)) node.rct++; if (isSr(r)) node.sr++; if (r.year >= NOW - 2) node.recent++; if (node.sample.length < 30) node.sample.push(r); };
  for (const r of R) {
    const touched = new Set();
    const touch = (path, sec) => { let node = root.kids.get(sec); if (!touched.has(sec)) { touched.add(sec); bump(node, r); }
      for (const [id, name, tn] of path) { let k = node.kids.get(id); if (!k) { k = { id, sec, tn, name, n: 0, rct: 0, sr: 0, recent: 0, kids: new Map(), sample: [] }; node.kids.set(id, k); } if (!touched.has(sec + id)) { touched.add(sec + id); bump(k, r); } node = k; } };
    for (const p of r.pt) touch([['pt:' + p, DESIGN_PT[p]]], 'S');
    for (const m of r.mesh) {
      if (!includeAuto && m.auto) continue;
      if (core.includes(m.name) || qWords.some(w => m.name.toLowerCase() === w)) continue;
      const sec = sectorOf(m.ui, m.name); if (!sec || (sec !== 'P' && SKIP.has(m.name))) continue;
      const tns = treesOf(m.ui).filter(t => ROOTS[sec].some(rt => t.startsWith(rt)) && !(sec === 'L' && t.startsWith('C23')));
      if (!tns.length) { touch([['syn:' + m.ui, m.name]], sec); continue; }
      for (const tn of tns) { const parts = tn.split('.'); const path = []; for (let i = 1; i <= parts.length; i++) { const t = parts.slice(0, i).join('.'); path.push([t, TN2UI[t] ? nameOf(TN2UI[t]) : t, t]); } touch(path, sec); }
    }
  }
  return root;
}

// ----------------------------------------------------------------------------------------------- view --
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export async function picosMap(stage, hint, initial = '') {
  hint.textContent = 'Type a condition. Evidara maps every branch of its research: PICOS, body, methods, settings and linked conditions, with study counts, gaps and what is emerging.';
  const q = h('input', { type: 'search', class: 'bigsearch', placeholder: 'A condition, e.g. hamstring strain, knee osteoarthritis, low back pain, stroke rehabilitation', value: initial || store.get('picosQ', '') });
  const go = h('button', { class: 'btn', type: 'button' }, 'Build the map');
  const status = h('div', { class: 'meta pm-status' });
  const body = h('div', { class: 'pm-body' });
  stage.replaceChildren(h('div', { class: 'pm' },
    h('div', { class: 'pm-top glass' }, h('div', { class: 'row' }, q, go),
      h('div', { class: 'chips' }, ...['tendon', 'tendinopathy', 'tendon healing', 'Achilles tendon rupture', 'rotator cuff tendinopathy', 'muscle', 'muscle hypertrophy', 'hamstring muscle injury', 'muscle atrophy', 'sarcopenia', 'ligament', 'anterior cruciate ligament', 'anterior cruciate ligament reconstruction', 'medial collateral ligament injury', 'hamstring strain injury', 'knee osteoarthritis', 'low back pain', 'stroke rehabilitation', 'type 2 diabetes exercise'].map(x => h('button', { type: 'button', class: 'chip pick', onclick: () => { q.value = x; run(); } }, x))),
      status),
    body));
  let data = null, S = null, view = 'umbrella', yearCap = NOW, rot = 0, zoom = 1, tilt = false, focus = null, uFocus = null, U = null;
  let includeAuto = store.get('picosAuto', true); // include MeSH auto-matched onto un-indexed records (preprints etc.)
  const capVal = +store.get('picosCap', 0); // 0 = no limit (scan everything)
  const capSel = h('select', { 'aria-label': 'How many studies to scan' }, ...[[0, 'No limit — scan every study (slow)'], [2000, 'up to 2,000 studies'], [5000, 'up to 5,000'], [20000, 'up to 20,000'], [50000, 'up to 50,000'], [100000, 'up to 100,000'], [200000, 'up to 200,000'], [500000, 'up to 500,000'], [1000000, 'up to 1,000,000 (very slow)']].map(([v, l]) => h('option', { value: v, selected: v === capVal }, l)));
  capSel.addEventListener('change', () => store.set('picosCap', +capSel.value));
  const prog = h('progress', { max: 1, value: 0, hidden: true, class: 'pm-prog' });
  const stopB = h('button', { class: 'btn small ghost', type: 'button', hidden: true, onclick: () => { stopping = true; } }, 'Stop and keep what is read');
  const savedBox = h('div', { class: 'pm-saved' });
  const pubBox = h('div', { class: 'pm-public' });
  const pendingPubs = new Map(); // maps published this session, so one index.json download carries them all
  // Auto-index records NLM never indexed (preprints, PMC-only, patents) by matching their title/keywords/abstract to
  // MeSH terms — deterministic dictionary lookup, flagged as auto, toggleable so the map can be read either way.
  const autoChk = h('input', { type: 'checkbox', id: 'pm-auto', checked: includeAuto });
  const autoBox = h('label', { class: 'pm-auto meta', for: 'pm-auto', title: 'Place studies that have no NLM MeSH on the map by matching their title, author keywords and abstract to MeSH terms (lexical match, not NLM indexing).' }, autoChk, ' Auto-MeSH un-indexed studies');
  autoChk.addEventListener('change', () => { includeAuto = autoChk.checked; store.set('picosAuto', includeAuto); if (data) { S = build(data.query, data.recs, yearCap, includeAuto); U = null; draw(); } });
  stage.querySelector('.pm-top').append(h('div', { class: 'row pm-scanrow' }, h('span', { class: 'meta' }, 'Scan'), capSel, autoBox, prog, stopB), savedBox, pubBox);
  let stopping = false;
  const dl = (blob, name) => { const u = URL.createObjectURL(blob); const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); };
  async function publishTopic(query) {
    try {
      toast('Packaging the map…');
      const { blob, file, entry } = await exportTopic(query);
      pendingPubs.set(entry.slug, entry);
      dl(blob, file);
      const cur = await listPublicTopics();
      const maps = [...cur.filter(m => !pendingPubs.has(m.slug)), ...pendingPubs.values()].sort((a, b) => (b.studies || 0) - (a.studies || 0));
      dl(new Blob([JSON.stringify({ maps }, null, 2)], { type: 'application/json' }), 'index.json');
      const mb = (entry.bytes / 1048576).toFixed(1);
      toast(`Downloaded ${file} (${mb} MB) + index.json. Commit both to site/data/picos/ and push to make “${query}” public.`);
    } catch (e) { toast('Could not export: ' + e.message); }
  }
  const drawPublic = async () => {
    let maps = []; try { maps = await listPublicTopics(); } catch {}
    if (!maps.length) { pubBox.replaceChildren(); return; }
    pubBox.replaceChildren(h('span', { class: 'meta' }, 'Public library:'), ...maps.map(m => h('button', { type: 'button', class: 'chip pick pm-pubchip',
      title: `${(m.studies || 0).toLocaleString()} studies${m.rct ? ' · ' + m.rct.toLocaleString() + ' RCT' : ''}${m.reviews ? ' · ' + m.reviews.toLocaleString() + ' reviews' : ''} — load instantly, no scan`,
      onclick: async () => {
        body.replaceChildren(h('div', { class: 'pm-loading' }, h('span', { class: 'spinner' }), ` Loading “${m.query}” from the public library…`));
        try { const t = await loadPublicTopic(m); q.value = t.query; store.set('picosQ', t.query); history.replaceState(null, '', `#picos/${encodeURIComponent(t.query)}`); finish(t.query, t); drawSaved(); }
        catch (e) { toast('Could not load that public map: ' + e.message); body.replaceChildren(h('div', { class: 'empty' }, 'Could not load that public map: ' + e.message)); }
      } }, `${m.query} · ${(m.studies || 0).toLocaleString()}`)));
  };
  drawPublic();
  const drawSaved = async () => {
    const list = await listTopics();
    savedBox.replaceChildren(...(list.length ? [h('span', { class: 'meta' }, 'Saved maps:'), ...list.map(t => h('span', { class: 'pm-savedchip' },
      h('button', { type: 'button', class: 'chip pick', title: `${t.n.toLocaleString()} of ${t.total.toLocaleString()} studies, scanned ${new Date(t.at).toLocaleString()}`, onclick: () => { q.value = t.query; run(); } }, `${t.query} · ${t.n.toLocaleString()}`),
      h('button', { type: 'button', class: 'linkbtn', title: 'Open the readable study guide for this topic', onclick: () => openStudyGuide(t.query) }, icon('book', 16)),
      h('button', { type: 'button', class: 'linkbtn', title: 'Publish to the public library (downloads the files to commit)', onclick: () => publishTopic(t.query) }, '⇪'),
      h('button', { type: 'button', class: 'linkbtn', title: 'Delete this saved map', onclick: async () => { if (confirm(`Delete the saved map for "${t.query}"?`)) { await deleteTopic(t.query); drawSaved(); } } }, '×')))] : [h('span', { class: 'meta' }, 'Maps you build are saved in this browser and reopen instantly.')]));
  };
  drawSaved();
  const finish = (query, t) => {
    data = { query, exact: t.exact, recs: hydrate(t.recs), at: t.at, capped: t.capped, partial: t.partial };
    yearCap = NOW; focus = null; uFocus = null;
    const years = data.recs.map(r => r.year).filter(Boolean); data.minYear = years.length ? Math.max(1950, arrMin(years)) : 1950; data.maxYear = Math.max(arrMax(years), NOW);
    S = build(query, data.recs, yearCap, includeAuto); U = null;
    const reachBits = [`PubMed / MEDLINE ${t.exact.total.toLocaleString()}`];
    if (t.exact.epmcExtra) reachBits.push(`Europe PMC +${t.exact.epmcExtra.toLocaleString()} (preprints, PMC, patents, Agricola)`);
    if (t.exact.oa) reachBits.push(`OpenAlex ${t.exact.oa.toLocaleString()} (Crossref, repositories, proceedings, books; overlaps removed)`);
    const coverNote = t.partial ? ' Scan stopped early. ' : t.capped ? ' Scan limit reached — raise it to read more. ' : '';
    const autoN = data.recs.filter(r => r.automesh).length;
    const autoNote = autoN ? `${autoN.toLocaleString()} had no NLM MeSH and were auto-indexed from their title / keywords / abstract (toggle “Auto-MeSH” to include or hide). ` : '';
    status.replaceChildren(`${data.recs.length.toLocaleString()} unique studies assembled across databases on "${query}" — ${reachBits.join(' · ')} · ${t.exact.rct.toLocaleString()} randomised trials · ${t.exact.sr.toLocaleString()} systematic reviews / meta-analyses · ${t.exact.recent.toLocaleString()} since ${NOW - 2}.${coverNote} ${autoNote}Saved ${new Date(t.at).toLocaleString()}. `,
      t.epmcErr ? h('span', { class: 'meta' }, '(Europe PMC breadth unavailable this run.) ') : null,
      t.oaErr ? h('span', { class: 'meta' }, '(OpenAlex unavailable this run.) ') : null,
      h('button', { class: 'linkbtn', type: 'button', title: 'Fetch only studies added since this scan', onclick: () => run({ update: true }) }, 'Update with new studies'), ' · ',
      h('button', { class: 'linkbtn', type: 'button', onclick: () => run({ rescan: true }) }, 'Rescan everything'), ' · ',
      h('button', { class: 'btn small', type: 'button', title: 'Open a readable scratch→advanced study guide built from this scan', onclick: () => openStudyGuide(query) }, 'Open study guide'));
    draw();
  };
  const run = async ({ update = false, rescan = false } = {}) => {
    const query = q.value.trim(); if (query.length < 3) { toast('Type a condition'); return; }
    store.set('picosQ', query); history.replaceState(null, '', `#picos/${encodeURIComponent(query)}`);
    go.disabled = true;
    try {
      await cats();
      const saved = rescan ? null : await loadTopic(query);
      if (saved && !update) { finish(query, saved); go.disabled = false; return; }
      body.replaceChildren(h('div', { class: 'pm-loading' }, h('span', { class: 'spinner' }), update ? ' Looking for new studies…' : ' Scanning every study on this topic…'));
      stopping = false; prog.hidden = false; stopB.hidden = false; prog.value = 0;
      const since = update && saved ? saved.at.slice(0, 10).replace(/-/g, '/') : '';
      let lastSave = 0;
      const res = await scanAll(query, { cap: (+capSel.value || Infinity), since, stop: () => stopping,
        onStep: (t, f) => { status.textContent = t; if (f != null) prog.value = f; },
        onBatch: async recs => { if (!update && recs.length - lastSave >= 1000) { lastSave = recs.length; await saveTopic({ query, at: new Date().toISOString(), exact: { total: 0, rct: 0, sr: 0, recent: 0 }, recs, partial: true }); } } });
      let recs = res.recs;
      if (update && saved) { const have = new Set(saved.recs.map(r => r.uid || (r.pmid ? 'MED:' + r.pmid : ''))); const add = recs.filter(r => !have.has(r.uid)); recs = [...add, ...saved.recs]; toast(`${add.length} new studies added`); }
      const t = { query, at: new Date().toISOString(), exact: res.exact, recs, capped: res.capped, partial: res.stopped, epmcErr: res.epmcErr, oaErr: res.oaErr };
      await saveTopic(t); drawSaved(); finish(query, t);
    } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, `Could not build the map: ${e.message}`)); }
    prog.hidden = true; stopB.hidden = true; go.disabled = false;
  };
  go.onclick = () => run(); q.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });

  function draw() {
    const tabs = h('div', { class: 'seg' }, ...[['umbrella', 'Umbrella map'], ['map', 'Circle map'], ['gaps', 'Gap matrix'], ['insights', 'Insights'], ['quotes', 'Findings, limits, future'], ['time', 'Timeline']].map(([k, l]) => h('button', { type: 'button', class: k === view ? 'on' : '', onclick: () => { view = k; draw(); } }, l)));
    const legend = h('div', { class: 'pm-legend' }, ...Object.entries(STATUS).map(([k, s]) => h('span', { class: 'pm-lg', title: s.rule }, h('i', { style: `background:${s.color}` }), s.name)), h('span', { class: 'meta' }, '· hover a colour for its rule'));
    const pane = h('div', { class: 'pm-pane' });
    body.replaceChildren(h('div', { class: 'pm-bar' }, tabs, legend), pane);
    if (view !== 'map' && yearCap !== data.maxYear) { yearCap = data.maxYear; S = build(data.query, data.recs, yearCap, includeAuto); U = null; }
    if (view === 'umbrella') umbrellaView(pane); else if (view === 'map') mapView(pane); else if (view === 'gaps') gapView(pane); else if (view === 'insights') insightView(pane); else if (view === 'quotes') quoteView(pane); else timeView(pane);
    body.append(h('p', { class: 'meta pm-credit' }, 'Built by scanning studies across databases — PubMed / MEDLINE, Europe PMC (PMC, preprint servers, patents, Agricola) and OpenAlex (Crossref, institutional repositories, DOAJ, conference proceedings, books) — deduplicated by PMID / PMCID / DOI, and their MeSH headings (MeSH 2026, U.S. National Library of Medicine; no endorsement implied). Records with no NLM MeSH (many preprints) are auto-indexed by matching their title, author keywords and abstract to MeSH descriptor names and entry terms — a deterministic dictionary match, not a model and not NLM human indexing; these are flagged “auto-MeSH” and can be hidden with the Auto-MeSH toggle. Counts are from the records shown; open a node for exact whole-PubMed counts. Status colours are computed from the rules in the legend, not judgements of effectiveness. Quotes are verbatim from abstracts.'));
  }

  // ---- circle map with time, rotation, zoom and tilt ----
  function mapView(pane) {
    const W = 1000, C = 500, R1 = 175, R2 = 340;
    const svg = h('div', { class: 'pm-svgwrap' + (tilt ? ' tilt' : '') });
    const side = h('div', { class: 'pm-side' });
    const slider = h('input', { type: 'range', min: data.minYear, max: data.maxYear, value: yearCap, step: 1 });
    const yl = h('b', {}, String(yearCap));
    const play = h('button', { class: 'btn small', type: 'button' }, '▶ Play through time');
    const ctrls = h('div', { class: 'pm-ctrls' }, h('span', {}, 'Up to '), yl, slider, play,
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { tilt = !tilt; svg.classList.toggle('tilt', tilt); } }, '⬭ Tilt 3D'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { rot = 0; zoom = 1; paint(); } }, '⌖ Reset view'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`evidence-map-${data.query.replace(/\W+/g, '-')}.svg`, svg.innerHTML, 'image/svg+xml') }, '⤓ SVG'));
    pane.replaceChildren(ctrls, h('div', { class: 'pm-grid' }, svg, side));
    const paint = () => {
      const secs = SECTORS; const span = (Math.PI * 2) / secs.length;
      let g = `<defs><radialGradient id="pmglow"><stop offset="0" stop-color="#ffffff" stop-opacity=".18"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>`;
      g += `<circle cx="${C}" cy="${C}" r="${R2 + 120}" fill="url(#pmglow)"/>`;
      g += `<g transform="translate(${C} ${C}) scale(${zoom}) rotate(${rot}) translate(${-C} ${-C})">`;
      for (const r of [R1, R2]) g += `<circle cx="${C}" cy="${C}" r="${r}" class="pm-ring"/>`;
      secs.forEach((sc, i) => {
        const a0 = i * span - Math.PI / 2, a1 = a0 + span, am = (a0 + a1) / 2;
        const pt = (r, a) => `${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}`;
        const Ro = R1 + 34, Ri = R1 - 34, b0 = a0 + 0.02, b1 = a1 - 0.02;
        g += `<path d="M ${pt(Ro, b0)} A ${Ro} ${Ro} 0 0 1 ${pt(Ro, b1)} L ${pt(Ri, b1)} A ${Ri} ${Ri} 0 0 0 ${pt(Ri, b0)} Z" fill="${sc.color}" opacity="${sc.core ? 0.9 : 0.55}" class="pm-sector" data-sec="${sc.id}"/>`;
        const tx = C + R1 * Math.cos(am), ty = C + R1 * Math.sin(am);
        const total = S.bySec[sc.id].reduce((a, n) => a + n.n, 0);
        g += `<text x="${tx}" y="${ty - 4}" class="pm-sl" text-anchor="middle" transform="rotate(${-rot} ${tx} ${ty})">${esc(sc.name)}</text><text x="${tx}" y="${ty + 12}" class="pm-sn" text-anchor="middle" transform="rotate(${-rot} ${tx} ${ty})">${S.bySec[sc.id].length} subjects</text>`;
        const list = S.bySec[sc.id].slice(0, PER[sc.id]);
        const mx = Math.max(1, arrMax(S.bySec[sc.id].map(n => n.n)));
        list.forEach((n, k) => {
          const a = a0 + span * ((k + 0.5) / list.length);
          const rr = R2 + (k % 2 ? 26 : -16);
          const x = C + rr * Math.cos(a), y = C + rr * Math.sin(a);
          const sx = C + (R1 + 34) * Math.cos(am), sy = C + (R1 + 34) * Math.sin(am);
          const rad = 5 + 17 * Math.sqrt(n.n / mx);
          g += `<path d="M ${sx} ${sy} Q ${C + (R1 + 110) * Math.cos(a)} ${C + (R1 + 110) * Math.sin(a)} ${x} ${y}" class="pm-link" stroke="${sc.color}"/>`;
          g += `<g class="pm-node${focus === n ? ' on' : ''}" data-k="${esc(n.sec + '|' + n.key)}"><circle cx="${x}" cy="${y}" r="${rad.toFixed(1)}" fill="${STATUS[n.status].color}" stroke="${sc.color}"/><text x="${x}" y="${y + 3.5}" class="pm-nn" text-anchor="middle" transform="rotate(${-rot} ${x} ${y})">${n.n}</text>`;
          const lx = C + (rr + rad + 10) * Math.cos(a), ly = C + (rr + rad + 10) * Math.sin(a);
          const adeg = (a * 180) / Math.PI; const flip = Math.cos(((adeg + rot) * Math.PI) / 180) < 0;
          g += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="pm-nl" text-anchor="${flip ? 'end' : 'start'}" dominant-baseline="middle" transform="rotate(${flip ? adeg + 180 : adeg} ${lx.toFixed(1)} ${ly.toFixed(1)})">${esc(n.name.length > 30 ? n.name.slice(0, 29) + '…' : n.name)}</text></g>`;
        });
      });
      g += `<circle cx="${C}" cy="${C}" r="${R1 - 46}" class="pm-core"/></g>`;
      g += `<text x="${C}" y="${C - 18}" class="pm-ct" text-anchor="middle">${esc(data.query.length > 26 ? data.query.slice(0, 25) + '…' : data.query)}</text>`;
      g += `<text x="${C}" y="${C + 6}" class="pm-cn" text-anchor="middle">${S.R.length} studies to ${yearCap}</text>`;
      g += `<text x="${C}" y="${C + 26}" class="pm-cs" text-anchor="middle">${S.R.filter(S.isRct).length} RCTs · ${S.R.filter(S.isSr).length} reviews</text>`;
      svg.innerHTML = `<svg viewBox="0 0 ${W} ${W}" class="pm-svg" role="img" aria-label="Evidence map of ${esc(data.query)}">${g}</svg>`;
      svg.querySelectorAll('.pm-node').forEach(el => el.addEventListener('click', () => { focus = S.nodes.get(el.dataset.k); paint(); showNode(side, focus); }));
      svg.querySelectorAll('.pm-sector').forEach(el => el.addEventListener('click', () => showSector(side, el.dataset.sec)));
    };
    // drag to rotate, wheel to zoom
    let drag = null;
    svg.addEventListener('pointerdown', e => { if (e.target.closest('.pm-node,.pm-sector')) return; const b = svg.getBoundingClientRect(); drag = { cx: b.left + b.width / 2, cy: b.top + b.height / 2, a: Math.atan2(e.clientY - (b.top + b.height / 2), e.clientX - (b.left + b.width / 2)), rot }; svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove', e => { if (!drag) return; const a = Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx); rot = drag.rot + ((a - drag.a) * 180) / Math.PI; paint(); });
    svg.addEventListener('pointerup', () => { drag = null; });
    svg.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.6, Math.min(2.6, zoom * (e.deltaY < 0 ? 1.1 : 0.9))); paint(); }, { passive: false });
    const setYear = y => { yearCap = +y; yl.textContent = String(yearCap); slider.value = yearCap; S = build(data.query, data.recs, yearCap, includeAuto); if (focus) focus = S.nodes.get(focus.sec + '|' + focus.key) || null; paint(); };
    slider.addEventListener('input', () => setYear(slider.value));
    let timer = null;
    play.onclick = () => {
      if (timer) { clearInterval(timer); timer = null; play.textContent = '▶ Play through time'; return; }
      play.textContent = '⏸ Pause'; let y = data.minYear; setYear(y);
      timer = setInterval(() => { y += Math.max(1, Math.round((data.maxYear - data.minYear) / 40)); if (y >= data.maxYear) { setYear(data.maxYear); clearInterval(timer); timer = null; play.textContent = '▶ Play through time'; } else setYear(y); }, 450);
    };
    paint(); showOverview(side);
  }

  const srcTag = r => r.src && r.src !== 'MED' ? ` · ${SRC_LABEL[r.src] || r.src}` : '';
  const studyLink = r => {
    const a = r.href ? h('a', { href: `#paper/${r.href}` }, r.title || 'Untitled')
      : r.ext ? h('a', { href: r.ext, target: '_blank', rel: 'noopener noreferrer' }, r.title || 'Untitled')
        : h('span', {}, r.title || 'Untitled');
    return h('li', {}, a, h('span', { class: 'meta' }, ` · ${r.journal} ${r.year || ''}${r.pt?.includes('Randomized Controlled Trial') ? ' · RCT' : ''}${r.pt?.includes('Systematic Review') || r.pt?.includes('Meta-Analysis') ? ' · review' : ''}${srcTag(r)}`), r.automesh ? h('span', { class: 'pm-automesh', title: 'MeSH auto-matched from this record’s title/keywords/abstract (lexical match, not NLM indexing)' }, ' · auto-MeSH') : null);
  };
  function spark(years) {
    const ys = Object.keys(years).map(Number); if (!ys.length) return '';
    const a = Math.min(...ys), b = Math.max(...ys), mx = Math.max(...Object.values(years)); const w = 260, hh = 46;
    const bars = []; for (let y = a; y <= b; y++) { const v = years[y] || 0; const x = ((y - a) / Math.max(1, b - a)) * (w - 6); bars.push(`<rect x="${x.toFixed(1)}" y="${(hh - 4 - (v / mx) * (hh - 10)).toFixed(1)}" width="5" height="${((v / mx) * (hh - 10)).toFixed(1)}" rx="1.5"/>`); }
    return `<svg viewBox="0 0 ${w} ${hh}" class="pm-spark">${bars.join('')}<text x="0" y="${hh}" >${a}</text><text x="${w}" y="${hh}" text-anchor="end">${b}</text></svg>`;
  }
  function showOverview(side) {
    const ins = insights();
    side.replaceChildren(h('h3', {}, 'At a glance'), h('p', { class: 'meta' }, 'Tap a branch (inner ring) or a subject (outer ring). Drag to rotate, scroll to zoom, play to watch the field grow.'),
      ...ins.slice(0, 6).map(x => h('div', { class: 'pm-ins' }, h('b', {}, x.title), h('span', {}, x.items.slice(0, 4).map(n => n.name || n).join(' · ') || 'none'))));
  }
  function showSector(side, id) {
    const sc = SECTORS.find(s => s.id === id), list = S.bySec[id];
    side.replaceChildren(h('h3', { style: `color:${sc.color}` }, sc.name), h('p', { class: 'meta' }, `${list.length} subjects in ${S.R.length} records. Sorted by number of studies.`),
      h('ol', { class: 'pm-list' }, ...list.slice(0, 40).map(n => h('li', {}, h('button', { type: 'button', class: 'linkbtn', onclick: () => { focus = n; showNode(side, n); } }, n.name), h('span', { class: 'meta' }, ` ${n.n} · ${n.rct} RCT · ${n.sr} reviews · `), h('span', { class: 'pm-tag', style: `background:${STATUS[n.status].color}` }, STATUS[n.status].name)))));
  }
  async function showNode(side, n) {
    if (!n) return;
    const sc = SECTORS.find(s => s.id === n.sec);
    const exactBox = h('div', { class: 'meta' }, n.key.startsWith('pt:') || n.key.startsWith('vs:') ? '' : 'Exact whole-PubMed counts: loading…');
    side.replaceChildren(h('div', { class: 'meta', style: `color:${sc.color}` }, sc.name), h('h3', {}, n.name),
      h('div', { class: 'pm-stats' }, ...[['studies', n.n], ['RCTs', n.rct], ['reviews', n.sr], [`since ${NOW - 2}`, n.recent]].map(([l, v]) => h('div', {}, h('b', {}, String(v)), h('span', {}, l)))),
      h('p', {}, h('span', { class: 'pm-tag', style: `background:${STATUS[n.status].color}` }, STATUS[n.status].name), ' ', h('span', { class: 'meta' }, STATUS[n.status].rule)),
      exactBox, (() => { const d = h('div'); d.innerHTML = spark(n.years); return d; })(),
      h('h4', {}, `Studies (${n.recs.length.toLocaleString()})`), h('ol', { class: 'pm-list', style: n.recs.length > 40 ? 'max-height:52vh;overflow:auto' : '' }, ...n.recs.slice().sort((a, b) => (S.isRct(b) - S.isRct(a)) || (S.isSr(b) - S.isSr(a)) || ((b.year || 0) - (a.year || 0))).map(studyLink)),
      h('div', { class: 'row' }, h('a', { class: 'btn small', href: `#feed?q=${encodeURIComponent(`${data.query} ${n.name.replace(/ vs .*/, '')}`)}` }, 'Search this in Explore'), h('a', { class: 'btn small ghost', href: `#hub?q=${encodeURIComponent(`${data.query} ${n.name}`)}&ask=1` }, 'Ask AI about it')));
    if (!n.key.startsWith('pt:') && !n.key.startsWith('vs:')) {
      try {
        const { euFetch } = await import('./moresrc.js');
        const cnt = async extra => +((await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=0&term=${encodeURIComponent(`(${data.query}) AND "${n.name}"[MeSH Terms]${extra}`)}`)).json()).esearchresult?.count || 0);
        const [all, rct, sr] = [await cnt(''), await cnt(' AND randomized controlled trial[pt]'), await cnt(' AND (systematic review[pt] OR meta-analysis[pt])')];
        exactBox.textContent = `Exact whole-PubMed counts for "${data.query}" + ${n.name}: ${all.toLocaleString()} studies · ${rct.toLocaleString()} RCTs · ${sr.toLocaleString()} systematic reviews / meta-analyses.`;
      } catch { exactBox.textContent = 'Exact counts unavailable right now.'; }
    }
  }

  function insights() {
    const all = [...S.nodes.values()];
    const by = (f, sort, max = 10) => all.filter(f).sort(sort).slice(0, max);
    const I = S.bySec.I.slice(0, 12), O = S.bySec.O.slice(0, 10);
    const untested = []; for (const i of I) for (const o of O) if (!i.recs.some(r => o.recs.includes(r))) untested.push(`${i.name} → ${o.name}`);
    return [
      { title: 'Emerging (growing fastest)', items: by(n => n.status === 'emerging' && n.n >= 3, (a, b) => b.recent / b.n - a.recent / a.n) },
      { title: 'Established (reviewed)', items: by(n => n.status === 'established', (a, b) => b.n - a.n) },
      { title: 'Needs synthesis (trials, no review)', items: by(n => n.status === 'synth', (a, b) => b.rct - a.rct) },
      { title: 'Needs testing (no randomised trial)', items: by(n => n.status === 'test', (a, b) => b.n - a.n) },
      { title: 'Untested intervention → outcome pairs', items: untested.slice(0, 12) },
      { title: 'Most studied interventions', items: S.bySec.I.slice(0, 10) },
      { title: 'Most measured outcomes', items: S.bySec.O.slice(0, 10) },
      { title: 'Populations studied', items: S.bySec.P.slice(0, 10) },
      { title: 'Body regions (topography)', items: S.bySec.T.slice(0, 10) },
      { title: 'Methods & assessments used', items: S.bySec.M.slice(0, 10) },
      { title: 'Head-to-head comparisons in trials', items: S.bySec.C.slice(0, 10) },
      { title: 'Sparse areas (1-2 studies) to explore', items: by(n => n.status === 'sparse' && ['I', 'O', 'P'].includes(n.sec), (a, b) => b.recent - a.recent, 14) },
    ];
  }
  function insightView(pane) {
    pane.replaceChildren(h('div', { class: 'pm-insgrid' }, ...insights().map(x => h('div', { class: 'card pm-inscard' }, h('h4', {}, x.title),
      x.items.length ? h('ul', {}, ...x.items.map(n => typeof n === 'string' ? h('li', {}, n) : h('li', {}, h('b', {}, n.name), h('span', { class: 'meta' }, ` ${n.n} studies · ${n.rct} RCT · ${n.sr} reviews`)))) : h('p', { class: 'meta' }, 'None in these records.')))));
  }
  function gapView(pane) {
    const I = S.bySec.I.slice(0, 14), O = S.bySec.O.slice(0, 12);
    const cell = (i, o) => i.recs.filter(r => o.recs.includes(r));
    const mx = Math.max(1, ...I.flatMap(i => O.map(o => cell(i, o).length)));
    const out = h('div', { class: 'pm-gapout' });
    const table = h('table', { class: 'pm-gap' }, h('thead', {}, h('tr', {}, h('th', {}, 'Intervention ↓ · Outcome →'), ...O.map(o => h('th', { title: o.name }, h('span', {}, o.name))))),
      h('tbody', {}, ...I.map(i => h('tr', {}, h('th', {}, i.name), ...O.map(o => { const c = cell(i, o); const rc = c.filter(S.isRct).length;
        return h('td', { class: c.length ? '' : 'zero', style: c.length ? `background:rgba(255,122,89,${0.15 + 0.85 * c.length / mx})` : '', title: `${i.name} × ${o.name}: ${c.length} studies, ${rc} RCTs`, onclick: () => { const sorted = c.slice().sort((a, b) => (S.isRct(b) - S.isRct(a)) || (S.isSr(b) - S.isSr(a)) || ((b.year || 0) - (a.year || 0))); out.replaceChildren(h('h4', {}, `${i.name} × ${o.name}`), c.length ? h('p', { class: 'meta' }, `All ${c.length.toLocaleString()} studies (randomised trials and reviews first).`) : null, c.length ? h('ol', { class: 'pm-list', style: c.length > 40 ? 'max-height:62vh;overflow:auto' : '' }, ...sorted.map(studyLink)) : h('p', {}, 'No study in these records measured this outcome for this intervention: a candidate question to test.')); } },
          c.length ? String(c.length) : '0', rc ? h('sup', {}, `${rc}R`) : null); })))));
    pane.replaceChildren(h('p', { class: 'meta' }, 'Each cell = studies that have both the intervention and the outcome. Superscript R = randomised trials. 0 = no study in these records: a gap to test. Click a cell for its studies.'), h('div', { class: 'pm-gapwrap' }, table), out);
  }
  function quoteView(pane) {
    const pri = [...S.R].sort((a, b) => (S.isSr(b) - S.isSr(a)) || (S.isRct(b) - S.isRct(a)) || (b.year - a.year));
    const sec = (title, kind, note) => h('div', { class: 'card pm-qs' }, h('h4', {}, title), h('p', { class: 'meta' }, note),
      h('ul', {}, ...quotes(pri, kind).map(x => h('li', {}, h('blockquote', {}, `“${x.s}”`), h('a', { class: 'meta', ...(x.r.href ? { href: `#paper/${x.r.href}` } : { href: x.r.ext || '#', target: '_blank', rel: 'noopener noreferrer' }) }, `${x.r.title.slice(0, 90)} · ${x.r.journal} ${x.r.year}${S.isSr(x.r) ? ' · review' : S.isRct(x.r) ? ' · RCT' : ''}${x.r.src && x.r.src !== 'MED' ? ' · ' + (SRC_LABEL[x.r.src] || x.r.src) : ''}`)))));
    pane.replaceChildren(h('div', { class: 'pm-insgrid' }, sec('What has been found', 'findings', 'Conclusion and result sentences, systematic reviews and trials first.'), sec('Limitations the authors state', 'limits', 'What weakens the current evidence.'), sec('What still needs to be found', 'future', 'Future research the authors call for.')));
  }
  function timeView(pane) {
    const ys = {}; for (const r of S.R) if (r.year) { const y = ys[r.year] ||= { all: 0, rct: 0, sr: 0 }; y.all++; if (S.isRct(r)) y.rct++; if (S.isSr(r)) y.sr++; }
    const keys = Object.keys(ys).map(Number).sort(), a = keys[0], b = keys.at(-1), mx = Math.max(...Object.values(ys).map(v => v.all));
    const W = 900, H = 260; let g = '';
    for (let y = a; y <= b; y++) { const v = ys[y] || { all: 0, rct: 0, sr: 0 }; const x = 40 + ((y - a) / Math.max(1, b - a)) * (W - 60); const bh = v.all / mx * (H - 50);
      g += `<rect x="${x}" y="${H - 30 - bh}" width="${Math.max(3, (W - 60) / (b - a + 1) - 2)}" height="${bh}" fill="#8d99ae"><title>${y}: ${v.all} studies, ${v.rct} RCTs, ${v.sr} reviews</title></rect>`;
      g += `<rect x="${x}" y="${H - 30 - v.rct / mx * (H - 50)}" width="${Math.max(3, (W - 60) / (b - a + 1) - 2)}" height="${v.rct / mx * (H - 50)}" fill="#ff7a59"/>`;
      g += `<rect x="${x}" y="${H - 30 - v.sr / mx * (H - 50)}" width="${Math.max(3, (W - 60) / (b - a + 1) - 2)}" height="${v.sr / mx * (H - 50)}" fill="#2ec27e"/>`; }
    g += `<text x="40" y="${H - 10}" class="pm-ax">${a}</text><text x="${W - 20}" y="${H - 10}" class="pm-ax" text-anchor="end">${b}</text>`;
    pane.replaceChildren(h('p', { class: 'meta' }, 'Studies per year in these records: grey all, orange randomised trials, green systematic reviews / meta-analyses.'), (() => { const d = h('div', { class: 'pm-time' }); d.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}</svg>`; return d; })());
  }
  // ---- umbrella sunburst: condition -> branch -> umbrella term -> term -> sub-term; arc = share of studies ----
  function umbrellaView(pane) {
    if (!U) U = umbrella(S.R, S.core, data.query.toLowerCase().split(/\W+/).filter(w => w.length > 3), S.isRct, S.isSr, includeAuto);
    const stack = [U];
    const W = 1000, C = 500, R0 = 120, RW = 105, DEPTH = 3;
    const svg = h('div', { class: 'pm-svgwrap pm-sun' }), side = h('div', { class: 'pm-side' });
    const crumbs = h('div', { class: 'pm-crumbs' });
    pane.replaceChildren(h('p', { class: 'meta' }, `Every study rolled up through the MeSH hierarchy. Arc size = number of studies (exact, from the ${S.R.length.toLocaleString()} scanned). Click an arc to open it; click the centre to go back up.`), crumbs, h('div', { class: 'pm-grid' }, svg, side));
    const kidsOf = n => [...n.kids.values()].filter(k => k.n > 0).sort((a, b) => b.n - a.n);
    const colorOf = (n, depth) => { const sc = SECTORS.find(x => x.id === n.sec); const base = sc ? sc.color : '#888'; return depth === 0 ? base : `color-mix(in srgb, ${base} ${Math.max(35, 100 - depth * 18)}%, #0b1220)`; };
    const paint = () => {
      const top = stack.at(-1); let g = '';
      const arcs = [];
      const lay = (node, a0, a1, depth) => {
        if (depth > DEPTH) return;
        const ks = kidsOf(node).slice(0, depth === 1 ? 40 : 24); const tot = ks.reduce((s2, k) => s2 + k.n, 0) || 1;
        let a = a0;
        for (const k of ks) { const span = (a1 - a0) * (k.n / tot); if (span > 0.004) { arcs.push({ k, a0: a, a1: a + span, depth }); lay(k, a, a + span, depth + 1); } a += span; }
      };
      lay(top, -Math.PI / 2, Math.PI * 1.5, 1);
      const pt = (r, a) => `${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}`;
      for (const { k, a0, a1, depth } of arcs) {
        const r0 = R0 + (depth - 1) * RW, r1 = r0 + RW - 3, big = a1 - a0 > Math.PI ? 1 : 0;
        const d = `M ${pt(r1, a0)} A ${r1} ${r1} 0 ${big} 1 ${pt(r1, a1)} L ${pt(r0, a1)} A ${r0} ${r0} 0 ${big} 0 ${pt(r0, a0)} Z`;
        g += `<path d="${d}" fill="${colorOf(k, depth - 1)}" class="pm-arc" data-id="${esc(k.sec + '|' + k.id)}"><title>${esc(k.name)}: ${k.n} studies · ${k.rct} RCTs · ${k.sr} reviews · ${k.recent} since ${NOW - 2}</title></path>`;
        const am = (a0 + a1) / 2, rm = (r0 + r1) / 2, len = (a1 - a0) * rm;
        if (len > 34) { const deg = (am * 180) / Math.PI; const flip = Math.cos(am) < 0; const maxc = Math.max(4, Math.floor(RW / 7.5));
          const label = k.name.length > maxc ? k.name.slice(0, maxc - 1) + '…' : k.name;
          g += `<text x="${(C + rm * Math.cos(am)).toFixed(1)}" y="${(C + rm * Math.sin(am)).toFixed(1)}" class="pm-al" text-anchor="middle" dominant-baseline="middle" transform="rotate(${flip ? deg + 180 : deg} ${(C + rm * Math.cos(am)).toFixed(1)} ${(C + rm * Math.sin(am)).toFixed(1)})">${esc(label)}${len > 70 ? ` · ${k.n}` : ''}</text>`; }
      }
      g += `<circle cx="${C}" cy="${C}" r="${R0 - 6}" class="pm-core pm-up"/><text x="${C}" y="${C - 10}" class="pm-ct" text-anchor="middle">${esc((top.name || data.query).slice(0, 24))}</text><text x="${C}" y="${C + 14}" class="pm-cn" text-anchor="middle">${top.n.toLocaleString()} studies</text>${stack.length > 1 ? `<text x="${C}" y="${C + 34}" class="pm-cs" text-anchor="middle">↑ back</text>` : ''}`;
      svg.innerHTML = `<svg viewBox="0 0 ${W} ${W}" class="pm-svg">${g}</svg>`;
      const byId = new Map(arcs.map(x => [x.k.sec + '|' + x.k.id, x.k]));
      svg.querySelectorAll('.pm-arc').forEach(el => el.addEventListener('click', () => { const k = byId.get(el.dataset.id); if (!k) return; if (k.kids.size) stack.push(k); paint(); nodeSide(k); }));
      svg.querySelector('.pm-up')?.addEventListener('click', () => { if (stack.length > 1) { stack.pop(); paint(); nodeSide(stack.at(-1)); } });
      crumbs.replaceChildren(...stack.map((n, i) => h('button', { type: 'button', class: 'linkbtn', onclick: () => { stack.length = i + 1; paint(); nodeSide(stack.at(-1)); } }, i ? n.name : data.query)).flatMap((b, i) => i ? [' › ', b] : [b]));
    };
    const nodeSide = async n => {
      const kids = kidsOf(n);
      const st = n.id === 'root' ? null : (n.n <= 2 ? 'sparse' : n.sec === 'I' && n.rct === 0 ? 'test' : ['I', 'O', 'C', 'M', 'T'].includes(n.sec) && n.rct >= 2 && n.sr === 0 ? 'synth' : n.recent / n.n >= 0.5 ? 'emerging' : n.sr >= 1 && n.n >= 8 ? 'established' : 'growing');
      const exactBox = h('div', { class: 'meta' });
      side.replaceChildren(h('div', { class: 'meta' }, n.sec ? SECTORS.find(x => x.id === n.sec)?.name : 'Whole topic'), h('h3', {}, n.name || data.query),
        h('div', { class: 'pm-stats' }, ...[['studies', n.n], ['RCTs', n.rct], ['reviews', n.sr], [`since ${NOW - 2}`, n.recent]].map(([l, v]) => h('div', {}, h('b', {}, v.toLocaleString()), h('span', {}, l)))),
        st ? h('p', {}, h('span', { class: 'pm-tag', style: `background:${STATUS[st].color}` }, STATUS[st].name), ' ', h('span', { class: 'meta' }, STATUS[st].rule)) : null, exactBox,
        kids.length ? h('h4', {}, `Inside (${kids.length})`) : null,
        kids.length ? h('ol', { class: 'pm-list' }, ...kids.slice(0, 30).map(k => h('li', {}, h('button', { type: 'button', class: 'linkbtn', onclick: () => { if (k.kids.size) { stack.push(k); paint(); } nodeSide(k); } }, k.name), h('span', { class: 'meta' }, ` ${k.n.toLocaleString()} · ${k.rct} RCT · ${k.sr} rev`)))) : null,
        h('h4', {}, 'Studies'), h('ol', { class: 'pm-list' }, ...n.sample.slice(0, 20).map(studyLink)));
      if (n.tn && TN2UI[n.tn]) {
        try { const { euFetch } = await import('./moresrc.js'); const nm = nameOf(TN2UI[n.tn]);
          const c = await esCount(euFetch, `(${data.query}) AND "${nm}"[MeSH Terms]`);
          exactBox.textContent = `Whole PubMed: ${c.toLocaleString()} studies on "${data.query}" indexed with ${nm} or anything under it.`; } catch { /* offline */ }
      }
    };
    paint(); nodeSide(U);
  }

  if (q.value.trim() && initial) run();
}
