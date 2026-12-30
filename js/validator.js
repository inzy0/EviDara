// Research Validator — P0: read a study sentence by sentence, structure it into sections, detect the study type and
// the reporting guidelines that apply, and run a deterministic, cited reporting-completeness checklist. Works on any
// study already in Evidara (full text) or on your own upload (PDF / Word / Excel / text / paste). Later phases add
// AI section briefs, full guideline item-level scoring, cross-verification and a Word report. HONEST SCOPE: this is a
// reporting-completeness and rigour appraisal — a signal and a gap list, never a verdict on truth or a guarantee of
// journal acceptance. Every item shows the sentence it was found in; nothing is invented.
import { influenceCard } from './icite.js';
import { h, toast, store, download, splitSentences } from './util.js';
import { icon } from './icons.js';
import { pFromT, pFromChi2, ibeta } from './statkit.js';
import { figCandidates } from './figures.js';
import * as VC from './valchecks.js';
import { tableData } from './visuals.js';

// ---------- Numerical audit (statcheck-style recompute, GRIM, CI<->p agreement, fragility) ----------
const pFromF = (F, d1, d2) => (F <= 0 || d1 <= 0 || d2 <= 0) ? 1 : Math.max(0, Math.min(1, ibeta(d2 / (d2 + d1 * F), d2 / 2, d1 / 2)));
const pFromR = (r, df) => { if (!(df > 0) || Math.abs(r) >= 1) return NaN; const t = Math.abs(r) * Math.sqrt(df / (1 - r * r)); return pFromT(t, df); };
const sig = p => Number.isFinite(p) && p < 0.05;
function statIncon(op, rp, cp) { if (!Number.isFinite(cp)) return false; if (op === '<') return cp >= rp + 1e-9; if (op === '>') return cp < rp; if (sig(rp) !== sig(cp)) return true; return Math.abs(cp - rp) > 0.02; }
function grimOk(mean, N, d) { if (!(N > 0) || N > 500) return true; const k = Math.round(mean * N); const recon = Math.round((k / N) * 10 ** d) / 10 ** d; return Math.abs(recon - mean) < 0.5 * 10 ** (-d) + 1e-9; }
function fragilityIndex(a, n1, c, n2) {
  const pOf = (a, c) => { const b = n1 - a, d = n2 - c; const n = n1 + n2; const E = (r, col) => r * col / n; const chi = [[a, b], [c, d]].reduce((s, row, i) => s + row.reduce((ss, o, j) => { const r = i ? c + d : a + b, col = j ? b + d : a + c; const e = E(r, col); return ss + (e > 0 ? (o - e) ** 2 / e : 0); }, 0), 0); return pFromChi2(chi, 1); };
  const start = pOf(a, c); let moves = 0; let aa = a, cc = c;
  if (start < 0.05) { while (pOf(aa, cc) < 0.05 && moves < Math.min(n1, n2)) { if (aa / n1 < cc / n2) { aa++; } else { cc--; if (cc < 0) break; } moves++; } return { startSig: true, index: moves }; }
  return { startSig: false, index: null };
}
function numericalAudit(doc) {
  const t = doc.fullText; const checks = [], cip = [], grim = []; let frag = null;
  const add = (type, text, reported, computed, ok, note) => checks.push({ type, text: text.replace(/\s+/g, ' ').trim().slice(0, 120), reported, computed: Number.isFinite(computed) ? computed.toFixed(computed < 0.001 ? 4 : 3) : '—', ok, note });
  for (const m of t.matchAll(/\bt\s*\(\s*(\d+(?:\.\d+)?)\s*\)\s*=\s*(-?\d+(?:\.\d+)?)\s*,?\s*p\s*([<=>])\s*(0?\.\d+)/gi)) { const df = +m[1], v = Math.abs(+m[2]), op = m[3], rp = +m[4], cp = pFromT(v, df); add('t-test', m[0], `p${op}${rp}`, cp, !statIncon(op, rp, cp)); }
  for (const m of t.matchAll(/(?:χ2|chi-?squared?|x2|χ²)\s*\(\s*(\d+)\s*(?:,\s*[nN]\s*=\s*\d+)?\)\s*=\s*(\d+(?:\.\d+)?)\s*,?\s*p\s*([<=>])\s*(0?\.\d+)/gi)) { const df = +m[1], v = +m[2], op = m[3], rp = +m[4], cp = pFromChi2(v, df); add('χ²', m[0], `p${op}${rp}`, cp, !statIncon(op, rp, cp)); }
  for (const m of t.matchAll(/\bF\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)\s*=\s*(\d+(?:\.\d+)?)\s*,?\s*p\s*([<=>])\s*(0?\.\d+)/gi)) { const d1 = +m[1], d2 = +m[2], v = +m[3], op = m[4], rp = +m[5], cp = pFromF(v, d1, d2); add('F-test', m[0], `p${op}${rp}`, cp, !statIncon(op, rp, cp)); }
  for (const m of t.matchAll(/\br\s*\(\s*(\d+)\s*\)\s*=\s*(-?0?\.\d+)\s*,?\s*p\s*([<=>])\s*(0?\.\d+)/gi)) { const df = +m[1], v = +m[2], op = m[3], rp = +m[4], cp = pFromR(v, df); add('correlation', m[0], `p${op}${rp}`, cp, !statIncon(op, rp, cp)); }
  // CI <-> p agreement for ratio effects (null = 1)
  for (const m of t.matchAll(/\b(OR|HR|RR|odds ratio|hazard ratio|risk ratio|relative risk)\b[^.\d]{0,8}(\d+(?:\.\d+)?)\s*\(?\s*95\s*%?\s*(?:CI|confidence interval)[^\d]{0,6}(\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)\s*\)?[^.]{0,34}?p\s*([<=>])\s*(0?\.\d+)/gi)) {
    const lo = +m[3], hi = +m[4], op = m[5], rp = +m[6]; const excl = (lo > 1 && hi > 1) || (lo < 1 && hi < 1); const signif = op === '>' ? false : rp < 0.05 || (op === '<' && rp <= 0.05); cip.push({ text: m[0].replace(/\s+/g, ' ').trim().slice(0, 130), ok: excl === signif, excl, signif });
  }
  // GRIM (best-effort): a mean to d decimals with an n in the same clause
  for (const m of t.matchAll(/\b(?:mean|M|average)\b[^.\d]{0,22}?(\d+\.\d+)\b[^.]{0,72}?\b[nN]\s*=\s*(\d{1,4})\b/gi)) { const mean = +m[1], N = +m[2], d = (m[1].split('.')[1] || '').length; if (d >= 1 && !grimOk(mean, N, d)) grim.push({ text: m[0].replace(/\s+/g, ' ').trim().slice(0, 120), mean, N }); }
  // Fragility: a clear 2x2 (a/n1 ... vs ... c/n2)
  const fm = t.match(/(\d{1,5})\s*\/\s*(\d{1,6})[^.]{0,50}?(?:versus|vs\.?|compared (?:with|to)|and|whereas)[^.]{0,30}?(\d{1,5})\s*\/\s*(\d{1,6})/i);
  if (fm) { const a = +fm[1], n1 = +fm[2], c = +fm[3], n2 = +fm[4]; if (a <= n1 && c <= n2 && n1 > 1 && n2 > 1) { try { const f = fragilityIndex(a, n1, c, n2); frag = { a, n1, c, n2, ...f, text: fm[0].replace(/\s+/g, ' ').trim().slice(0, 120) }; } catch {} } }
  return { checks, cip, grim, frag };
}
function numericalAuditCard(doc) {
  const A = numericalAudit(doc);
  const total = A.checks.length + A.cip.length + A.grim.length + (A.frag ? 1 : 0);
  const row = (label, state, detail) => h('tr', {}, h('td', {}, h('b', {}, label)), h('td', {}, h('span', { class: 'chip ' + (state === 'ok' ? 'ok' : 'warn') }, state === 'ok' ? 'OK' : 'Check')), h('td', {}, detail));
  const body = [];
  for (const c of A.checks) body.push(row(c.type, c.ok ? 'ok' : 'warn', h('span', {}, c.ok ? 'Recomputed p ≈ reported.' : `Reported ${c.reported}, recomputed p = ${c.computed} — verify.`, h('div', { class: 'ev' }, '“' + c.text + '”'))));
  for (const c of A.cip) body.push(row('CI ↔ p', c.ok ? 'ok' : 'warn', h('span', {}, c.ok ? 'Interval and p-value agree.' : `The 95% CI ${c.excl ? 'excludes' : 'includes'} no-effect but p is ${c.signif ? 'significant' : 'non-significant'} — inconsistent.`, h('div', { class: 'ev' }, '“' + c.text + '”'))));
  for (const g of A.grim) body.push(row('GRIM', 'warn', h('span', {}, `Mean ${g.mean} is not achievable from n = ${g.N} integer responses — verify the mean/n pairing.`, h('div', { class: 'ev' }, '“' + g.text + '”'))));
  if (A.frag) body.push(row('Fragility index', A.frag.startSig && A.frag.index != null && A.frag.index < 5 ? 'warn' : 'ok', A.frag.startSig ? (A.frag.index != null ? `Fragility index ≈ ${A.frag.index}: changing ${A.frag.index} outcome${A.frag.index === 1 ? '' : 's'} would flip significance${A.frag.index < 5 ? ' (fragile).' : '.'}` : 'Could not compute.') : 'The 2×2 result is not statistically significant, so fragility does not apply.'));
  return h('div', { class: 'card' }, h('h3', {}, 'Numerical audit'),
    h('p', { class: 'meta' }, 'Automated consistency checks on the reported numbers — recomputed p-values (statcheck-style), CI↔p agreement, GRIM for impossible means, and a fragility index. These detect inconsistency, not fraud; verify each against the paper.'),
    total ? h('table', { class: 'stattable valcheck' }, h('thead', {}, h('tr', {}, h('th', {}, 'Check'), h('th', {}, ''), h('th', {}, 'Detail'))), h('tbody', {}, ...body)) : h('p', { class: 'meta' }, 'No recomputable test statistics (e.g. “t(48) = 2.1, p = .04”), ratio effects with CIs, means with n, or 2×2 counts were detected in the text.'));
}

const view = document.getElementById('view');

// Study type -> the reporting guideline(s) and risk-of-bias tool(s) that a high-impact journal would expect.
function guidelinesFor(design) {
  const d = (design || '').toLowerCase();
  if (/meta|systematic/.test(d)) return { type: 'Systematic review / meta-analysis', lists: ['PRISMA 2020', 'AMSTAR-2', 'GRADE'] };
  if (/quasi-experimental/.test(d)) return { type: 'Non-randomised intervention study', lists: ['TREND', 'ROBINS-I', 'GRADE'] };
  if (/random/.test(d)) return { type: 'Randomised controlled trial', lists: ['CONSORT 2010', 'RoB 2', 'GRADE'] };
  if (/measurement/.test(d)) return { type: 'Diagnostic accuracy study', lists: ['STARD 2015', 'QUADAS-2', 'COSMIN'] };
  if (/diagnostic/.test(d)) return { type: 'Diagnostic accuracy study', lists: ['STARD 2015', 'QUADAS-2'] };
  if (/observational|cohort|case-control|case–control|cross-section|registry/.test(d)) return { type: 'Observational study', lists: ['STROBE', 'ROBINS-I'] };
  if (/case report|case series/.test(d)) return { type: 'Case report / series', lists: ['CARE'] };
  if (/guideline|consensus/.test(d)) return { type: 'Guideline', lists: ['AGREE II'] };
  if (/trial/.test(d)) return { type: 'Clinical trial', lists: ['CONSORT (adapted)', 'RoB 2'] };
  if (/review/.test(d)) return { type: 'Narrative review', lists: ['SANRA'] };
  return { type: design || 'Study', lists: ['General appraisal', 'GRADE'] };
}

// Deterministic reporting-completeness items. Each: id, label, test regex, and which designs it applies to (null = all).
const CHECK = [
  ['reg', 'Registration / protocol ID', /\b(NCT\d{6,}|ISRCTN\d+|ACTRN\d{6,}|CTRI\/\d|ChiCTR[-\w]*\d|DRKS\d+|UMIN\d+|EudraCT|PROSPERO|CRD\d{6,}|clinicaltrials\.gov|registered (prospectively|at|on|with|in|under)|prospectively registered|(trial|study|protocol) (was )?registr|registration (number|no|id)|registry (number|identifier))/i, ['Randomised controlled trial', 'Clinical trial', 'Systematic review / meta-analysis']],
  ['ethics', 'Ethics / IRB approval', /\b(ethic(s|al)? (committee|approval|board|statement|clearance|number)|institutional review board|\bIRB\b|research ethics|approved by (the )?[a-z]|approval (was )?(granted|obtained)|declaration of helsinki|ethics review)/i, null],
  ['consent', 'Informed consent', /\b(informed consent|consent (was|were|to participate|form)|written (informed )?consent|(parental|verbal|oral|opt-out) consent|consent (was )?obtained|assent (was )?obtained|waiver of consent)/i, null],
  ['ssize', 'Sample-size / power calculation', /\b(sample[- ]size (calculation|estimation|was (calculated|estimated|determined))|power (analysis|calculation)|powered to detect|to (detect|achieve) .{0,30}(power|difference)|\d{2,3}\s*% power|G\*?Power|α\s*=|alpha (of|=|was set)|significance level of|required (a )?(total )?(sample|n)|minimum (sample|detectable))/i, null],
  ['random', 'Randomisation / allocation', /\b(randomi[sz]ed|randomi[sz]ation|randomly (assigned|allocated)|random (assignment|allocation|sequence)|allocation (concealment|sequence)|computer-generated|(permuted|random) block|stratified randomi|1\s*:\s*1 (ratio|allocation)|sequentially numbered)/i, ['Randomised controlled trial', 'Clinical trial']],
  ['blind', 'Blinding / masking', /\b(double-?blind|single-?blind|triple-?blind|blinded|blinding|mask(ed|ing)|open-?label|(participants|investigators|assessors|outcome assessors|patients|clinicians)[^.]{0,40}(blind|unaware|masked)|placebo-controlled)/i, ['Randomised controlled trial', 'Clinical trial']],
  ['primary', 'Primary outcome defined', /\b((co-)?primary (outcome|endpoint|end point|efficacy)|main (outcome|endpoint|end point)|primary (measure|analysis))/i, null],
  ['ci', 'Confidence intervals reported', /(\b\d{2,3}\s*%?\s*(confidence interval|CI)\b|\bCI[:,]?\s*[\d.–−-]|confidence intervals?|\(\s*\d+(?:\.\d+)?\s*(?:to|–|−|-)\s*\d+(?:\.\d+)?\s*\))/i, null],
  ['pval', 'Exact p-values reported', /\bp(-?value)?s?\s*[<=>]\s*0?\.\d+/i, null],
  ['effect', 'Effect size reported', /\b(hazard ratio|odds ratio|risk ratio|relative risk|rate ratio|incidence rate ratio|prevalence ratio|mean difference|cohen'?s d|hedges'? g|standardi[sz]ed mean difference|number needed to treat|\bHR\b|\bOR\b|\bRR\b|\bIRR\b|\bSMD\b|\bNNT\b|β\s*(coefficient|=)|beta (coefficient|=))\b/i, null],
  ['flow', 'Participant flow / attrition', /\b(flow (chart|diagram)|CONSORT (diagram|flow)|PRISMA (flow|diagram)|assessed for eligibility|lost to follow-?up|withdraw|drop-?outs?|attrition|excluded \d|intention-to-treat|per-protocol|\d+ (were |patients |participants )?(analy[sz]ed|randomi[sz]ed|included|enrolled))/i, ['Randomised controlled trial', 'Clinical trial', 'Observational study', 'Systematic review / meta-analysis']],
  ['limits', 'Limitations stated', /\b(limitation|strengths and (weaknesses|limitations)|caveat|shortcoming)/i, null],
  ['funding', 'Funding statement', /\b(funded by|funding (was|source|statement|for)|grant (number|no|from)|financial support|(no|without) (external |specific )?funding|received no funding|supported (by|in part)|sponsor)/i, null],
  ['coi', 'Conflicts of interest', /\b(conflicts? of interest|competing (financial )?interest|declare(d)? no|no (competing|conflicts)|nothing to disclose|(financial )?disclosure(s)?|authors? (report|declare)|ICMJE)/i, null],
  ['data', 'Data availability', /\b(data (are|is|will be)? ?availab|availab[a-z]* (from|on (reasonable )?request|upon request|in the|at)|data sharing|deposited (in|at)|accession (number|code)|data repository|supplementary (data|material)|github\.com|figshare|dryad|osf\.io|zenodo|underlying data|individual participant data)/i, null],
  ['code', 'Code / reproducibility', /\b(code (is |are )?availab|(source |analysis )?code|github\.com|gitlab\.com|bitbucket|osf\.io|zenodo|(R|python|stata|analysis) (scripts?|code)|scripts? (are )?availab|reproducib|open source)/i, null],
  ['guideline', 'Reporting guideline followed', /\b(CONSORT|STROBE|PRISMA|STARD|TRIPOD|ARRIVE|CARE (guideline|checklist)|SPIRIT|CHEERS|AGREE|SQUIRE|EQUATOR|reporting (guideline|checklist|standard)|(followed|according to|in accordance with) the .{0,20}(statement|guideline|checklist))/i, null],
];

// A one-line "why it matters" for each checklist item (brief, plain language).
const WHY = {
  reg: 'Pre-registration guards against selective reporting; ICMJE journals require it for trials.',
  ethics: 'Shows the study was independently approved and ethically conducted.',
  consent: 'Confirms participants agreed to take part (or why consent was waived).',
  ssize: 'Shows the study was large enough to answer its question, set in advance.',
  random: 'Fair allocation is the core defence against selection bias in a trial.',
  blind: 'Blinding reduces performance and detection bias.',
  primary: 'A single pre-specified primary outcome prevents cherry-picking results.',
  ci: 'Confidence intervals show the precision of an estimate, not just significance.',
  pval: 'Exact p-values let readers judge the strength of evidence.',
  effect: 'The size of an effect matters more than whether it is "significant".',
  flow: 'A flow diagram accounts for everyone screened, included and lost.',
  limits: 'Honest limitations show the authors understand their study’s bounds.',
  funding: 'Funding sources are a potential source of bias readers must see.',
  coi: 'Competing interests must be declared for transparency.',
  data: 'Sharing data supports verification and reuse (FAIR principles).',
  code: 'Sharing analysis code makes the results reproducible.',
  guideline: 'Following the field’s reporting guideline is expected by leading journals.',
};
// A reference link for each item (what to read / where to act).
const REF = {
  reg: ['Register a trial (ICMJE/WHO)', 'https://clinicaltrials.gov/'],
  ethics: ['Declaration of Helsinki', 'https://www.wma.net/policies-post/wma-declaration-of-helsinki-ethical-principles-for-medical-research-involving-human-subjects/'],
  consent: ['Informed consent (ICH-GCP)', 'https://ichgcp.net/'],
  ssize: ['Sample size & power (EQUATOR)', 'https://www.equator-network.org/'],
  random: ['CONSORT guideline', 'https://www.equator-network.org/reporting-guidelines/consort/'],
  blind: ['CONSORT guideline', 'https://www.equator-network.org/reporting-guidelines/consort/'],
  primary: ['SPIRIT / CONSORT outcomes', 'https://www.equator-network.org/reporting-guidelines/spirit-2013-statement-defining-standard-protocol-items-for-clinical-trials/'],
  ci: ['SAMPL statistical reporting', 'https://www.equator-network.org/reporting-guidelines/sampl/'],
  pval: ['SAMPL statistical reporting', 'https://www.equator-network.org/reporting-guidelines/sampl/'],
  effect: ['SAMPL statistical reporting', 'https://www.equator-network.org/reporting-guidelines/sampl/'],
  flow: ['CONSORT / PRISMA flow', 'https://www.equator-network.org/'],
  limits: ['EQUATOR Network', 'https://www.equator-network.org/'],
  funding: ['ICMJE recommendations', 'https://www.icmje.org/recommendations/'],
  coi: ['ICMJE disclosure of interest', 'https://www.icmje.org/disclosure-of-interest/'],
  data: ['FAIR data principles', 'https://www.go-fair.org/fair-principles/'],
  code: ['Reproducible research', 'https://www.nature.com/articles/d41586-021-01260-z'],
  guideline: ['EQUATOR reporting guidelines', 'https://www.equator-network.org/'],
};
// Link each named guideline chip to its home page.
const GUIDE_LINK = {
  'CONSORT 2010': 'https://www.equator-network.org/reporting-guidelines/consort/', 'CONSORT (adapted)': 'https://www.equator-network.org/reporting-guidelines/consort/',
  'STROBE': 'https://www.equator-network.org/reporting-guidelines/strobe/', 'PRISMA 2020': 'https://www.equator-network.org/reporting-guidelines/prisma-2020/',
  'STARD 2015': 'https://www.equator-network.org/reporting-guidelines/stard/', 'TRIPOD': 'https://www.equator-network.org/reporting-guidelines/tripod-statement/',
  'CARE': 'https://www.equator-network.org/reporting-guidelines/care/', 'AGREE II': 'https://www.agreetrust.org/', 'SANRA': 'https://www.equator-network.org/reporting-guidelines/sanra/',
  'GRADE': 'https://www.gradeworkinggroup.org/', 'RoB 2': 'https://www.riskofbias.info/welcome/rob-2-0-tool', 'ROBINS-I': 'https://www.riskofbias.info/welcome/home/current-version-of-robins-i',
  'AMSTAR-2': 'https://amstar.ca/', 'QUADAS-2': 'https://www.bristol.ac.uk/population-health-sciences/projects/quadas/quadas-2/', 'PROBAST': 'https://www.probast.org/',
};
// The core expected items for the detected design (brief) — a requirements checklist to follow.
const REQUIREMENTS = {
  'Randomised controlled trial': ['Trial design & registration', 'Eligibility criteria & setting', 'Interventions in enough detail to replicate', 'Pre-specified primary & secondary outcomes', 'Sample-size calculation', 'Randomisation: sequence, concealment, implementation', 'Blinding of participants/assessors', 'Statistical methods', 'Participant flow (CONSORT diagram)', 'Numbers analysed & effect estimates with CIs', 'Harms / adverse events', 'Limitations, funding, registration, protocol access'],
  'Observational study': ['Design stated in title/abstract', 'Setting, dates & eligibility', 'Variables & data sources/measurement', 'Bias handling & confounders adjusted', 'Study size justification', 'Statistical methods incl. missing data', 'Participant numbers (flow)', 'Descriptive & outcome data', 'Adjusted estimates with CIs', 'Limitations, generalisability, funding'],
  'Systematic review / meta-analysis': ['Protocol & registration (PROSPERO)', 'Eligibility criteria (PICO)', 'Information sources & full search strategy', 'Selection & data-collection process', 'Risk-of-bias assessment of studies', 'Effect measures & synthesis methods', 'Study-selection flow (PRISMA)', 'Risk of bias across studies / publication bias', 'Syntheses with CIs & heterogeneity', 'Certainty of evidence (GRADE)', 'Limitations, funding, registration'],
  'Diagnostic accuracy study': ['Study design & clinical question', 'Participants & sampling', 'Index test & reference standard', 'Sensitivity/specificity with CIs', 'Flow & timing (STARD diagram)', 'Limitations, registration'],
  'Prediction model': ['Source of data & participants', 'Outcome & candidate predictors', 'Sample size & missing-data handling', 'Model development & validation', 'Performance: calibration & discrimination', 'Limitations (TRIPOD)'],
  default: ['A clear aim / research question', 'Methods in enough detail to replicate', 'Results with effect sizes & intervals', 'An honest limitations section', 'Ethics, funding and conflicts statements', 'Data & code availability'],
};
const requirementsFor = type => REQUIREMENTS[type] || REQUIREMENTS.default;
const artcl = w => /^[aeiou]/i.test(String(w)) ? 'an' : 'a';
const PRIORITY = ['reg', 'ethics', 'primary', 'ssize', 'random', 'blind', 'ci', 'effect', 'flow', 'pval', 'data', 'code', 'coi', 'funding', 'guideline', 'limits'];

// Deterministic novelty / aim / contribution read (from the text's own wording).
function noveltyBrief(doc) {
  const sents = splitSentences(doc.fullText);
  const aim = sents.find(s => /\b(we aim(ed)?|the (aim|objective|purpose|goal)s? (of|was|is|were)|this (study|paper|work|article) (aim|sought|aimed|examine|investigate|evaluate|assess|present|develop|propose)|we (investigate|examine|evaluate|assess|develop|propose|present|report|describe))\b/i.test(s));
  const novelty = sents.filter(s => /\b(first|novel|to our knowledge|for the first time|unique|new (method|approach|model|tool|framework|questionnaire|scale)|unlike (previous|prior)|no (previous|prior) stud|gap in the (literature|knowledge)|has not (yet )?been|remains (unknown|unclear)|we (propose|introduce|develop))\b/i.test(s)).slice(0, 3);
  return { aim: aim ? aim.trim().slice(0, 300) : '', novelty: novelty.map(s => s.trim().slice(0, 300)) };
}

function normalizeDoc({ title, sections, design, journal, year, source, retracted, meta, figures, tables, pmcid, doi, references, rec }) {
  const secs = (sections || []).map(s => {
    const paras = (s.paras || (s.text ? [s.text] : [])).filter(Boolean);
    const text = paras.join(' ');
    return { title: s.title || 'Section', paras, text, sentences: splitSentences(text).filter(t => t && t.length > 2) };
  }).filter(s => s.paras.length);
  const fullText = secs.map(s => s.text).join('\n');
  return { title: title || 'Untitled study', design: design || '', journal, year, source, retracted, sections: secs, fullText, meta: meta || null, pmcid: pmcid || null, doi: doi || null, references: references || null, figures: figures || [], tables: tables || [], rec: rec || null };
}

function reportingReport(doc) {
  const g = guidelinesFor(doc.design);
  const sents = splitSentences(doc.fullText);
  // Presence is tested against the whole text (robust to sentence-splitting); evidence is a representative sentence,
  // or a short snippet around the match when the match straddles a sentence boundary.
  const findEv = re => { const s = sents.find(t => re.test(t)); if (s) return s.trim().slice(0, 220); const m = doc.fullText.match(re); if (m) { const i = Math.max(0, doc.fullText.indexOf(m[0]) - 30); return doc.fullText.slice(i, i + 200).replace(/\s+/g, ' ').trim(); } return ''; };
  const items = CHECK.map(([id, label, re, applies]) => {
    const applicable = !applies || applies.includes(g.type);
    const present = applicable && re.test(doc.fullText);
    return { id, label, applicable, present, evidence: present ? findEv(re) : '' };
  });
  const scored = items.filter(i => i.applicable);
  const present = scored.filter(i => i.present).length;
  const pct = scored.length ? Math.round(present / scored.length * 100) : 0;
  return { guidelines: g, items, present, total: scored.length, pct };
}

function scoreBand(p) { return p >= 80 ? ['Strong reporting', 'ok'] : p >= 55 ? ['Adequate reporting', ''] : ['Incomplete reporting', 'warn']; }

// ---------- P3: rigour dimensions (derived from the reporting checklist) ----------
const DIMS = {
  'Internal validity': ['random', 'blind', 'flow', 'primary', 'ssize'],
  'Statistical validity': ['ci', 'pval', 'effect', 'ssize'],
  'Reproducibility & transparency': ['reg', 'data', 'code', 'funding', 'coi', 'guideline'],
  'Ethical conduct': ['ethics', 'consent'],
  'Limitations acknowledged': ['limits'],
};
// What each dimension means (brief, for the expandable explanation).
const DIM_WHY = {
  'Internal validity': 'How well the design controls bias so its claims can be trusted — fair allocation (randomisation), blinding, a full participant flow, a pre-specified primary outcome, and adequate power.',
  'Statistical validity': 'Whether the analysis and its reporting are sound — confidence intervals, exact p-values, effect sizes, and an a-priori sample-size/power calculation.',
  'Reproducibility & transparency': 'Whether others could repeat the work and judge bias — registration, data and code availability, funding and conflict statements, and a named reporting guideline.',
  'Ethical conduct': 'Whether the study was independently approved and participants gave informed consent.',
  'Limitations acknowledged': 'Whether the authors honestly state the study’s limitations.',
};
function dimensionScores(rep) {
  const byId = Object.fromEntries(rep.items.map(i => [i.id, i]));
  return Object.entries(DIMS).map(([name, ids]) => { const app = ids.map(id => byId[id]).filter(i => i && i.applicable); const pres = app.filter(i => i.present).length; return { name, present: pres, total: app.length, score: app.length ? Math.round(pres / app.length * 100) : null }; }).filter(d => d.total);
}

// Deterministic reporting-completeness score for a short submission (used by grey-literature contributions).
// Same checklist as the full validator, run over the title + summary text. A signal of how fully the work is
// reported against its guideline family — not a verdict on whether the findings are correct.
export function scoreSubmission({ title = '', abstract = '', text = '', design = '' } = {}) {
  const fullText = [title, abstract, text].filter(Boolean).join('. ');
  const rep = reportingReport({ title, design, fullText, sections: [], figures: [], tables: [] });
  const [band, tone] = scoreBand(rep.pct);
  return { pct: rep.pct, present: rep.present, total: rep.total, band, tone, type: rep.guidelines.type, lists: rep.guidelines.lists, dims: dimensionScores(rep) };
}

// ---------- P4: cross-verification (internal consistency, over-claiming, references) ----------
function crossVerify(doc) {
  const text = doc.fullText;
  const effRe = /\b(hazard ratio|odds ratio|risk ratio|relative risk|HR|OR|RR)\b[^.\d]{0,12}(\d+(?:\.\d+)?)/gi;
  const effs = [...text.matchAll(effRe)].map(m => `${m[1].toUpperCase()} ${m[2]}`);
  const ns = [...new Set([...text.matchAll(/\bn\s*=\s*(\d[\d,]*)/gi)].map(m => m[1].replace(/,/g, '')))];
  const consistency = [];
  const absSec = doc.sections.find(s => /abstract|summary/i.test(s.title));
  if (absSec) {
    const absNums = [...new Set((absSec.text.match(/\b\d+(?:\.\d+)?/g) || []).filter(x => x.length >= 2 && !/^(19|20)\d\d$/.test(x)))];
    const body = doc.sections.filter(s => s !== absSec).map(s => s.text).join(' ').replace(/\s/g, '');
    if (body) { const missing = absNums.filter(x => !body.includes(x)); consistency.push(missing.length ? { tone: 'warn', text: `${missing.length} number(s) in the abstract are not repeated in the body — verify: ${missing.slice(0, 8).join(', ')}` } : { tone: 'ok', text: 'Every number in the abstract re-appears in the body.' }); }
  }
  if (new Set(effs).size !== effs.length) consistency.push({ tone: 'warn', text: 'The same effect measure is stated more than once — check the values match.' });
  const strong = /\b(prov(e|es|en|ed)|confirms?\b|causes?\b|caused\b|guarantee|definitiv|unequivocal|undeniabl|first to (show|demonstrate|report|prove)|cure[sd]?\b|clearly demonstrates)\b/i;
  const dsc = doc.sections.filter(s => /discuss|conclusion|interpret/i.test(s.title)).map(s => s.text).join(' ') || text;
  const claims = splitSentences(dsc).filter(s => strong.test(s)).slice(0, 6).map(s => s.trim());
  const textRefs = (text.match(/\b(doi\.org|10\.\d{4,9}\/|et al\.|\[\d{1,3}\])/gi) || []).length;
  // Use the OpenAlex reference count when the full text omits the bibliography (common for brand-new records).
  const oaCount = (doc.references && (doc.references.count || (doc.references.refs || []).length)) || 0;
  const refs = Math.max(textRefs, oaCount);
  return { effs: [...new Set(effs)].slice(0, 12), ns, consistency, claims, refs };
}

function reportBlocks(doc, rep, dims, cv, judgement, cert, dual) {
  const B = []; const push = (t, text) => B.push({ t, text });
  push('h1', 'Evidara validation report'); push('p', doc.title);
  if (cert) push('p', `Reproducibility certificate — fingerprint ${cert.fp}… · rubric ${cert.rubric} · evidence snapshot ${cert.snapshot}${cert.r != null ? ` · R ${cert.r}` : ''}${cert.rvvi != null ? ` · RVVI ${cert.rvvi}` : ''} · score by deterministic code (AI excluded). The same text always yields this score.`);
  push('sp');
  const RV = rvvi(doc, rep, dims, cv, rvLevel());
  push('p', `Validity Index (RV-1.0, ${RV.L.name} level): ${RV.retracted ? 'withheld (retracted)' : 'Q = ' + RV.Qadj + '/100 — ' + RV.band[0]}${RV.badge ? ` · ${RV.badge} standard` : ''}${RV.provisional ? ' · provisional (abstract only)' : ''}.`);
  for (const d of RV.domains) push('li', `${d.label} (${d.wt}% weight): ${d.score}%`);
  if (RV.gates.length) { push('p', 'Gates & caps applied:'); for (const g of RV.gates) push('li', g.text + (typeof g.cap === 'number' && g.cap > 0 ? ` (caps at ${g.cap})` : '')); }
  if (RV.mislabel.length) { push('p', 'Possible mislabelled design:'); for (const m of RV.mislabel) push('li', m); }
  push('p', `Verification: ${RV.confidence.verified} of ${RV.confidence.total} applicable items verified (quoted); ${RV.confidence.notFound} not found.`);
  push('sp');
  // Validation proof — how the number was reached (derivation in words)
  {
    const raw = Math.round(RV.domains.reduce((a, d) => a + d.score * d.wt, 0) / 100);
    const caps = RV.gates.filter(g => typeof g.cap === 'number' && g.cap > 0);
    push('h2', 'Validation proof — how this number was reached');
    push('p', 'The Validity Index is a fixed formula (RV-1.0 §23) applied to signals read from the paper; the AI commentary never touches it. Each domain earns its weight in full only at 100%; its contribution is score × weight.');
    for (const d of RV.domains) push('li', `${d.label}: ${d.score}% × ${d.wt}% weight = ${(d.score * d.wt / 100).toFixed(1)} points`);
    push('li', `Weighted mean (sum of points) = ${raw}/100`);
    push('li', `${RV.L.name}-level factor ×${RV.L.factor} → ${RV.Q}`);
    if (RV.retracted) push('li', 'Retracted — score withheld.');
    else if (!caps.length) push('li', 'No score-capping gate applied → unchanged.');
    else for (const g of caps) push('li', `Cap at ${g.cap}: ${g.text}`);
    push('li', `Final Validity Index (Q) = ${RV.retracted ? '—' : RV.Qadj} → band “${RV.band[0]}” (fixed boundaries 40/60/70/80/90).`);
    push('p', `Standard badge: ${RV.badge ? RV.badge + ' awarded' : 'none — not every Gold/Silver condition is met'}.`);
    push('sp');
  }
  // Relevance, burden & impact (§22)
  {
    const R = RV.rel;
    push('h2', 'Relevance, burden & impact (R)');
    push('p', `Relevance R = ${RV.R}/100 (impact: ${R.level}). Relevance-adjusted index RVVI = ${RV.rvvi == null ? '—' : RV.rvvi} = Q ${RV.Qadj} × (0.85 + 0.15 × R/100). Relevance is bounded: it can lower the headline by up to 15% but never raise it above Q, and never rescues a weak study (a paper under Q 50 cannot exceed 59). R is kept strictly separate from quality.`);
    for (const c of R.components) push('li', `${c.label}: ${c.score}/100 — ${c.note}`);
    push('p', `Who benefits: ${R.who}`);
    push('p', 'Burden magnitude is read from the study’s own figures, not embedded: IHME Global Burden of Disease is licensed for non-commercial use only, so verify the real magnitude via GBD Compare (vizhub.healthdata.org/gbd-compare) and the WHO Global Health Observatory (who.int/data/gho).');
    push('p', 'Caveats: population-level burden does not prove this study applies (ecological fallacy); modelled burden estimates carry uncertainty and lag a few years; a rare condition can matter greatly to those affected — low burden lowers R, never the quality score.');
    push('sp');
  }
  const overall = overallScore(rep, dims, cv);
  push('p', `(Legacy submission-readiness blend: ${overall.score}%.)`);
  push('p', `Detected type: ${rep.guidelines.type}`); push('p', `Guidelines applied: ${rep.guidelines.lists.join(', ')}`); push('p', `Reporting completeness: ${rep.pct}% (${rep.present} of ${rep.total} items found)`); push('sp');
  push('h2', 'Classification'); for (const [k, v] of classify(doc)) push('li', `${k}: ${v}`); push('sp');
  push('h2', 'Statistical appraisal'); for (const [label, tone, detail] of statChecks(doc)) push('li', `${label} [${tone === 'ok' ? 'OK' : tone === 'warn' ? 'CHECK' : 'NOTE'}]: ${detail}`); push('sp');
  const kn = keyNumbers(doc); const knAll = [...kn.effects.map(x => 'Effect: ' + x), ...kn.cis.map(x => 'CI: ' + x), ...kn.pvals.map(x => x), ...kn.ns.map(x => x), ...kn.reliab.map(x => 'Reliability: ' + x)];
  if (knAll.length) { push('h2', 'Key reported numbers'); for (const x of knAll) push('li', x); push('sp'); }
  const NA = numericalAudit(doc);
  if (NA.checks.length || NA.cip.length || NA.grim.length || NA.frag) {
    push('h2', 'Numerical audit');
    for (const c of NA.checks) push('li', `${c.type} [${c.ok ? 'OK' : 'CHECK'}]: reported ${c.reported}, recomputed p = ${c.computed}. “${c.text}”`);
    for (const c of NA.cip) push('li', `CI↔p [${c.ok ? 'OK' : 'CHECK'}]: “${c.text}”`);
    for (const g of NA.grim) push('li', `GRIM [CHECK]: mean ${g.mean} not achievable from n = ${g.N}. “${g.text}”`);
    if (NA.frag) push('li', NA.frag.startSig && NA.frag.index != null ? `Fragility index ≈ ${NA.frag.index}${NA.frag.index < 5 ? ' (fragile)' : ''}.` : 'Fragility: result not significant or not computable.');
    push('p', 'Numerical audit detects inconsistency, not fraud. Verify each against the paper.'); push('sp');
  }
  // Extended appraisal (advisory — never changes the Validity Index): harms, spin, E-value, estimand, equity
  {
    const H = harmsBalance(doc), S = spinSignals(doc), E = eValueFrom(doc), EST = estimandCheck(doc), EQ = equityCheck(doc);
    push('h2', 'Extended appraisal (advisory)');
    push('p', 'Harms & benefit balance:');
    for (const f of H.flags) push('li', `[${f.sev}] ${f.text}`);
    if (H.balance) push('li', H.balance);
    if (S.flags.length) { push('p', 'Spin & over-interpretation:'); for (const f of S.flags) push('li', `[${f.sev}] ${f.text}`); }
    if (E) {
      push('p', `E-value (unmeasured confounding) — observed ${E.effect} ${E.rr} (95% CI ${E.lo}–${E.hi}):`);
      push('li', `E-value (point estimate) = ${E.point.toFixed(2)}.`);
      push('li', E.crossesNull ? 'E-value for the CI limit: 1.00 (interval includes the null).' : `E-value for the CI limit closest to the null = ${E.evBound.toFixed(2)}.`);
    }
    if (EST) { push('p', `Estimand (ICH E9(R1)) — ${EST.n}/${EST.total} attributes addressed${EST.explicit ? ' (paper uses the word “estimand”)' : ''}:`); for (const [name, ok] of EST.rows) push('li', `${ok ? 'Addressed' : 'Not found'} — ${name}`); }
    push('p', 'Equity, sex/gender & patient involvement:');
    push('li', `${EQ.sexReported ? 'Yes' : 'Not found'} — participants reported by sex`);
    push('li', `${EQ.sager ? 'Yes' : 'Not found'} — sex/gender analysis (SAGER)`);
    push('li', `${EQ.ethnicity ? 'Yes' : '—'} — race / ethnicity reported`);
    push('li', `${EQ.ppi ? 'Yes' : 'Not found'} — patient & public involvement (GRIPP2)`);
    push('li', `${EQ.equityFrame ? 'Yes' : '—'} — equity / under-served framing`);
    push('p', 'These extended checks are advisory and do not change the Validity Index (Q), the RVVI or the fingerprint.');
    push('sp');
  }
  // Systematic-review & meta-analysis (§33.7) — only when there is extractable data
  {
    const M = metaExtract(doc); const stats = M.studies.length >= 3 ? metaStats(M.studies, M.isRatio) : null;
    if (stats || M.pvals.length >= 5 || M.prisma.identified != null || M.grade.length) {
      push('h2', 'Systematic review / meta-analysis');
      if (stats) { push('li', `Pooled ${M.isRatio ? 'ratio' : 'effect'} (random effects, k=${stats.k}): ${srFmt(stats.pooled.est)} (95% CI ${srFmt(stats.pooled.lo)}–${srFmt(stats.pooled.hi)}); I² = ${stats.I2}%; 95% prediction interval ${srFmt(stats.pred.lo)}–${srFmt(stats.pred.hi)}.`);
        if (stats.egger) push('li', `Egger test: intercept ${srFmt(stats.egger.intercept)}, p = ${stats.egger.p.toFixed(3)}${stats.egger.asym ? ' — possible small-study/publication bias' : ''}.`); }
      if (M.pvals.length >= 3) push('li', `P-curve: ${M.pvals.length} significant p-values, ${M.pvals.filter(p => p < 0.025).length} below 0.025.`);
      if (M.prisma.identified != null) push('li', `PRISMA: identified ${M.prisma.identified}${M.prisma.included != null ? `, included ${M.prisma.included}` : ''}.`);
      if (M.grade.length) push('li', `GRADE ratings found: ${[...new Set(M.grade)].join(', ')}.`);
      push('sp');
    }
  }
  const nb = noveltyBrief(doc);
  if (nb.aim || nb.novelty.length) { push('h2', 'Aim & novelty'); if (nb.aim) push('p', `Aim: ${nb.aim}`); for (const s of nb.novelty) push('li', `“${s}”`); push('sp'); }
  const byIdW = Object.fromEntries(rep.items.map(i => [i.id, i]));
  push('h2', 'Rigour dimensions');
  for (const d of dims) {
    push('p', `${d.name}: ${d.score}% (${d.present}/${d.total} items). ${DIM_WHY[d.name] || ''}`);
    for (const id of (DIMS[d.name] || [])) { const it = byIdW[id]; if (!it || !it.applicable) continue; push('li', `${it.present ? 'Done' : 'Missing'}: ${it.label}${it.present ? '' : ` — ${gapAdvice(it.id, rep.guidelines.type)}`}`); }
  }
  push('sp');
  push('h2', 'Reporting checklist'); for (const i of rep.items) { if (!i.applicable) continue; push('li', `${i.present ? 'PRESENT' : 'NOT FOUND'} — ${i.label}${i.evidence ? ` — “${i.evidence}”` : ''}`); } push('sp');
  const G = GUIDELINE_ITEMS[rep.guidelines.type];
  if (G) { push('h2', `${G.name} item-level compliance`); for (const [num, label, re] of G.items) push('li', `${re.test(doc.fullText) ? 'Reported' : 'Not found'} — ${num}. ${label}`); push('sp'); }
  const robT = ROB_TOOLS[rep.guidelines.type];
  if (robT) { push('h2', `Risk of bias (${robT.name}, heuristic)`); push('p', 'A first-pass domain rating inferred from the methods; not a substitute for a trained assessor.'); push('sp'); }
  if (isSports(doc)) { const scv = sportsContext(doc); push('h2', `Sports context vector (${scv.score}% of dimensions reported)`); for (const r of scv.rows) push('li', `${r.reported ? 'Reported' : 'Not reported'} — ${r.name}`); push('sp'); }
  // Registry-vs-paper diff (§23.3) — only if the user fetched the registry record
  if (doc._registry && doc._registry.R) {
    const { R, D } = doc._registry;
    push('h2', 'Registry vs paper (cross-reference)');
    push('p', `Registry ${R.nct} · status ${R.status || '—'} · planned n ${R.enrollment ?? '—'} · ${R.primaries.length} primary / ${R.secondaries.length} secondary outcome(s)${D.consistency != null ? ` · ${D.consistency}% of registered primaries found in the paper` : ''}. Advisory triangulation — does not change the Validity Index.`);
    if (D.findings.length) for (const f of D.findings) push('li', `${f.id} [${f.severity}, ${f.status}] ${f.text}${f.fix ? ' Fix: ' + f.fix : ''}`);
    else push('li', 'No registration-timing, outcome-switching or sample-size discrepancy detected against the registry.');
    push('sp');
  }
  // Claim-evidence graph (§23.5)
  {
    const G = claimEvidenceGraph(doc);
    if (G.claims.length) {
      push('h2', 'Claim-evidence graph');
      push('p', `${G.claims.length} claims detected; ${G.claims.length - G.unsupported.length} link to in-text support (numbers, results text, tables/figures or citations), ${G.unsupported.length} have no visible support.`);
      for (const c of G.unsupported) push('li', `Unsupported claim ${c.id}: “${c.text}”`);
      push('sp');
    }
  }
  // Sibling / duplicate-reporting signals (§23.3)
  {
    const S = siblingSignals(doc);
    if (S.flags.length) { push('h2', 'Sibling publications & duplicate reporting'); for (const f of S.flags) push('li', `[${f.sev}] ${f.text}`); push('sp'); }
  }
  // Expert-review panel simulation (§25.2)
  {
    const P = expertPanel(doc, rep, dims, cv, RV);
    push('h2', 'Expert-review panel (simulated)');
    push('p', `Modal recommendation “${P.modal[0]}” · ${P.agreement}% agreement across ${P.reviewers.length} role reviewers · ${P.spread}/4 recommendation levels used. A heuristic simulation, not real experts or an editorial decision.`);
    for (const r of P.reviewers) {
      push('p', `${r.role} — ${r.rec[0]} (Q ${r.score}, confidence ${r.conf}). ${r.summary}`);
      for (const m of r.major) push('li', `Major: ${m}`);
      for (const m of r.minor) push('li', `Minor: ${m}`);
      for (const q of r.questions) push('li', `Q to authors: ${q}`);
    }
    push('p', 'Red team:'); for (const x of P.redTeam) push('li', x);
    push('li', `Single change most likely to flip the verdict: ${P.flip}.`);
    push('sp');
  }
  const missing = rep.items.filter(i => i.applicable && !i.present);
  // Added improvement notes — section by section, article-anchored (same as the on-page card).
  {
    const IN = improvementNotes(doc, rep);
    push('h2', `Added improvement notes — section by section (${IN.total})`);
    push('p', `The whole article read into specific, text-anchored improvement notes — ${IN.keyN ? IN.keyN + ' key point(s) to address first' : 'refinements only'}. Deterministic, not AI, not a verdict.${IN.abstractOnly ? ' Only the abstract was readable for this record.' : ''}`);
    for (const g of IN.groups) { push('p', g.section + ':'); for (const n of g.notes) push('li', `[${n.sev === 'key' ? 'KEY' : n.sev === 'improve' ? 'IMPROVE' : 'POLISH'}] ${n.text}${n.quote ? ` — “${n.quote}”` : ''}${n.fix ? ` — How to improve: ${n.fix}` : ''}`); }
    push('sp');
  }
  if (missing.length) { push('h2', `Gaps to close for a top-journal submission (${missing.length})`); for (const i of missing) push('li', `${i.label}: ${gapAdvice(i.id, rep.guidelines.type)}${REF[i.id] ? ` (see ${REF[i.id][0]}: ${REF[i.id][1]})` : ''}`); push('sp'); }
  // Where to improve · pending tasks (prioritised)
  const ranked = missing.slice().sort((a, b) => PRIORITY.indexOf(a.id) - PRIORITY.indexOf(b.id));
  push('h2', 'Where to improve · pending tasks');
  let nTask = 0;
  for (const i of ranked) { push('li', `${i.label}: ${gapAdvice(i.id, rep.guidelines.type)}${REF[i.id] ? ` — ${REF[i.id][0]}: ${REF[i.id][1]}` : ''}`); nTask++; }
  for (const c of cv.consistency) if (c.tone === 'warn') { push('li', c.text); nTask++; }
  if (cv.claims.length) { push('li', `Soften or support ${cv.claims.length} strongly-worded claim(s) in the discussion so they match the evidence.`); nTask++; }
  for (const d of dims) if (d.score != null && d.score < 50) { push('li', `Strengthen ${d.name.toLowerCase()} (${d.present}/${d.total} items reported).`); nTask++; }
  if (!nTask) push('p', 'No major reporting gaps detected by this scan.');
  push('sp');
  // Requirements for this design
  push('h2', `What ${artcl(rep.guidelines.type)} ${rep.guidelines.type} must report`);
  for (const r of requirementsFor(rep.guidelines.type)) push('li', r);
  const gl = rep.guidelines.lists.map(l => GUIDE_LINK[l]).find(Boolean); if (gl) push('p', `Full guideline: ${gl}`);
  push('sp');
  push('h2', 'Cross-verification');
  for (const c of cv.consistency) push('p', c.text);
  push('p', `Effect measures found: ${cv.effs.length ? cv.effs.join('; ') : 'none detected'}. Sample sizes (n=): ${cv.ns.length ? cv.ns.join(', ') : 'none detected'}. Citation-like references: ${cv.refs}.`);
  if (cv.claims.length) { push('p', 'Statements to double-check for over-claiming (strong causal/absolute wording):'); for (const c of cv.claims) push('li', `“${c.slice(0, 220)}”`); }
  push('sp');
  push('h2', 'AI judgement (two-engine cross-check)');
  if (judgement && judgement.length) {
    for (const j of judgement) {
      const v = j.verdict === 'disagree' ? 'Engines disagree' : j.verdict === 'unavailable' ? 'Not assessed' : j.verdict.toUpperCase();
      push('p', `${j.label}: ${v} — ${j.confidence}`);
      for (const a of (j.answers || [])) push('li', `${a.model}: ${a.v.toUpperCase()}${a.reason ? ' — ' + a.reason : ''}`);
    }
    push('p', 'These are AI appraisals from the text, cross-checked by two free engines; agreement raises confidence and disagreement is flagged. Verify them against the paper.');
  } else push('p', 'Not run. Open the Validator and click “Run two-engine judgement” before exporting to include it here.');
  push('sp');
  push('h2', 'Dual-pipeline extraction (agreement)');
  if (dual && dual.fields && dual.fields.length) {
    push('p', `Two independent pipelines (${dual.crossFamily ? 'two model families' : 'one engine, two prompts'}). Extraction agreement ${dual.agreement == null ? 'n/a' : dual.agreement + '%'} (${dual.agree}/${dual.scored} fields). Agreement is a reliability signal and does not change the Validity Index.`);
    for (const f of dual.fields) push('li', `${f.label} — ${f.state}${f.a ? `. A: ${f.a}` : ''}${f.b ? ` · B: ${f.b}` : ''}`);
    push('p', 'Fields marked Contested disagreed between pipelines and need your eye.');
  } else push('p', 'Not run. Open the Validator and click “Run dual-pipeline extraction” before exporting to include it here.');
  push('sp');
  push('h2', 'Full text, section by section');
  for (const s of doc.sections) { push('h2', s.title); for (const p of s.paras) push('p', p); }
  push('sp');
  push('p', 'Evidara Research Validator — a reporting-completeness and rigour appraisal from the study’s own text. It is a signal and a gap list, not a verdict on whether the findings are true and not a guarantee of journal acceptance. Verify every quoted item against the paper.');
  return B;
}

// ---------- P2: AI section briefs (grounded in each section's own text; numbers not in the section are flagged) ----------
function roleOf(title) {
  const t = (title || '').toLowerCase();
  if (/abstract|summary/.test(t)) return 'abstract';
  if (/introduc|background|aim|objective|rationale/.test(t)) return 'intro';
  if (/method|material|design|participant|procedure|statistic|analys|protocol|measure/.test(t)) return 'methods';
  if (/result|finding/.test(t)) return 'results';
  if (/discuss|interpret|conclusion|implication|limitation/.test(t)) return 'discussion';
  return 'other';
}
const BRIEF_Q = {
  abstract: 'In 2–3 sentences, what is this study about and what did it find? Use only the text provided.',
  intro: 'Using only this section: what gap or problem does the study address, what is its aim, and what is novel about it? 2–3 sentences.',
  methods: 'Using only this section: what study design was used, who or what was studied, what was measured or tested, and how was it analysed? 2–3 sentences.',
  results: 'Using only this section: what are the main findings and the key numbers? 2–3 sentences.',
  discussion: 'Using only this section: what do the authors claim their findings mean, and what limitations do they state? 2–3 sentences.',
  other: 'Summarise this section in 2 sentences, using only its own text.',
};
const briefNums = a => [...new Set((String(a).match(/\b\d+(?:\.\d+)?\s?%?/g) || []).map(s => s.trim()).filter(x => x && !/^(19|20)\d\d$/.test(x) && x.length <= 7))];
const numsNotIn = (answer, text) => { const tn = text.replace(/\s/g, ''); return briefNums(answer).filter(x => !tn.includes(x.replace(/\s/g, ''))); };
const plainText = t => String(t || '').replace(/\[[^\]]*\]/g, '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();
async function freeAnswer(question, text, title) {
  // Send the whole text — the worker (study mode, single source) now accepts the full article, so no client-side cap.
  // Keep a very generous ceiling only as a safety rail against a pathological input, never a normal full paper.
  const src = [{ title: title || 'Study', text: String(text).slice(0, 120000) }];
  try { const { online, user } = await import('./backend.js'); if (online() && user()) { const A = await import('./api.js'); const r = await A.askAI(question, src, 'standard', 'intermediate', { mode: 'study', engine: 'free' }); return { answer: r.answer, model: r.model || 'Evidara AI' }; } throw new Error('cloud needs sign-in'); }
  catch { const L = await import('./localai.js'); const r = await L.ask({ question, sources: src, mode: 'study', level: 'intermediate' }); return { answer: r.answer, model: (r.model || 'open-source model') + ' (on device)' }; }
}
function aiBriefsCard(doc) {
  const card = h('div', { class: 'card' });
  const body = h('div', { class: 'valbriefs' });
  const status = h('div', { class: 'meta' });
  // Every substantive section of the paper, with no cap — the validator reads the whole article.
  const secs = doc.sections.filter(s => s.text.length > 100);
  let done = false;
  const gen = async (btn) => {
    if (done) return; done = true; btn.disabled = true; body.replaceChildren();
    // Whole-study synthesis first ("in plain words").
    status.replaceChildren(h('span', { class: 'spinner' }), ' Reading the whole study…');
    const synRow = h('div', { class: 'valbrief' }, h('b', {}, 'In plain words (whole study)'), h('div', { class: 'meta' }, 'Thinking…')); body.append(synRow);
    try {
      const r = await freeAnswer('In 3–4 sentences and in plain language, what is this whole study about, what did it do, and what did it find? Use only the text provided.', doc.fullText, doc.title);
      const a = plainText(r.answer); const flags = numsNotIn(a, doc.fullText);
      synRow.replaceChildren(h('b', {}, 'In plain words (whole study)'), h('p', {}, a),
        flags.length ? h('div', { class: 'note bad' }, `Numbers not found anywhere in the paper — verify: ${flags.join(', ')}` ) : null,
        h('div', { class: 'meta' }, `${r.model} · grounded in the paper · check against the text`));
    } catch (e) { synRow.replaceChildren(h('b', {}, 'In plain words (whole study)'), h('div', { class: 'meta warn' }, 'Could not generate: ' + e.message)); }
    // Per-section briefs. The question embeds the section title so each is unique (no shared-cache collisions) and
    // the number flag checks the whole paper, so a figure quoted from a nearby section is not mislabelled as invented.
    let prev = '';
    for (let i = 0; i < secs.length; i++) {
      const s = secs[i];
      status.replaceChildren(h('span', { class: 'spinner' }), ` Reading “${s.title}” (${i + 1}/${secs.length})…`);
      const row = h('div', { class: 'valbrief' }, h('b', {}, s.title), h('div', { class: 'meta' }, 'Thinking…'));
      body.append(row);
      try {
        const q = `For the section titled “${s.title}” only: ${BRIEF_Q[roleOf(s.title)] || BRIEF_Q.other}`;
        const r = await freeAnswer(q, s.text, `${doc.title} — ${s.title}`);
        const a = plainText(r.answer); const flags = numsNotIn(a, doc.fullText);
        const dup = a && a === prev; prev = a;
        row.replaceChildren(h('b', {}, s.title), h('p', {}, a),
          dup ? h('div', { class: 'note warn' }, 'This brief is identical to the previous section — the two sections may contain the same text.') : null,
          flags.length ? h('div', { class: 'note bad' }, `Numbers not found anywhere in the paper — verify: ${flags.join(', ')}`) : null,
          h('div', { class: 'meta' }, `${r.model} · grounded in this section · check against the text`));
      } catch (e) { row.replaceChildren(h('b', {}, s.title), h('div', { class: 'meta warn' }, 'Could not generate: ' + e.message)); }
    }
    status.replaceChildren(h('b', {}, 'Done. '), h('span', { class: 'meta' }, `All ${secs.length} sections through the conclusion. Briefs are drafted by the free open-source AI from the text — verify every number against the paper.`));
  };
  card.replaceChildren(h('h3', {}, 'AI section briefs'),
    h('p', { class: 'meta' }, 'A plain-language brief of the whole study and then of every section through the conclusion — what it sets out to do, the gap and novelty, the plan, and the findings — written by the free Evidara AI strictly from the text. Numbers not found anywhere in the paper are flagged, and sections that repeat each other are noted. Needs sign-in for the cloud model, or it runs an open-source model on your device.'),
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: e => gen(e.currentTarget) }, 'Generate section briefs (free AI)')), status, body);
  return card;
}

// ---------- P4b: two-engine agreement on judgment questions ----------
const JUDGE = [
  ['Clear primary outcome', 'Is there a single, clearly pre-specified primary outcome? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Effects with intervals', 'Are the main results reported with effect sizes AND confidence intervals (not only p-values)? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Conclusions supported', 'Do the authors’ conclusions follow from the results without over-claiming? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Limitations discussed', 'Are the study’s limitations adequately discussed? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Design appropriate', 'Is the study design appropriate for its research question as described? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Ethics & consent', 'Does the study report ethics approval and informed consent (or justify their absence)? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Sample adequately justified', 'Is the sample size justified (power/precision) and adequate for the analysis? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Methods reproducible', 'Are the methods described in enough detail to be reproduced by another team? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Results address the aim', 'Do the reported results directly address the stated aim or research question? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
  ['Generalisability addressed', 'Do the authors state to whom the findings generalise (external validity)? Answer "Yes" or "No" first, then a concise one-to-two-sentence reason, using only the text.'],
];
const yesno = a => { const m = String(a).toLowerCase().match(/\b(yes|no)\b/); return m ? m[1] : 'unclear'; };
async function cloudAnswer(question, text, title) {
  const { online, user } = await import('./backend.js'); if (!(online() && user())) return null;
  const A = await import('./api.js'); const r = await A.askAI(question, [{ title, text: String(text).slice(0, 6000) }], 'standard', 'intermediate', { mode: 'study', engine: 'free' });
  return { answer: r.answer, model: r.model || 'Cloud model' };
}
async function deviceAnswer(question, text, title) {
  const L = await import('./localai.js'); const r = await L.ask({ question, sources: [{ title, text: String(text).slice(0, 6000) }], mode: 'study', level: 'intermediate' });
  return { answer: r.answer, model: (r.model || 'open-source model') + ' (on device)' };
}
function judgmentCard(doc, state) {
  const card = h('div', { class: 'card' });
  const body = h('div', { class: 'valbriefs' });
  const status = h('div', { class: 'meta' });
  const text = doc.sections.filter(s => /method|result|discuss|conclusion|abstract/i.test(s.title)).map(s => s.text).join('\n') || doc.fullText;
  let done = false;
  const run = async (btn) => {
    if (done) return; done = true; btn.disabled = true; body.replaceChildren();
    const results = [];
    for (let i = 0; i < JUDGE.length; i++) {
      const [label, q] = JUDGE[i];
      status.replaceChildren(h('span', { class: 'spinner' }), ` Asking two engines: ${label} (${i + 1}/${JUDGE.length})…`);
      const row = h('div', { class: 'valbrief' }, h('b', {}, label), h('div', { class: 'meta' }, 'Thinking…')); body.append(row);
      const [c, d] = await Promise.allSettled([cloudAnswer(q, text, doc.title).catch(() => null), deviceAnswer(q, text, doc.title).catch(() => null)]);
      const cv = c.status === 'fulfilled' && c.value ? c.value : null, dv = d.status === 'fulfilled' && d.value ? d.value : null;
      const have = [cv, dv].filter(Boolean);
      if (!have.length) { row.replaceChildren(h('b', {}, label), h('div', { class: 'meta warn' }, 'No free engine available (sign in for the cloud model, or allow the on-device model).')); results.push({ label, verdict: 'unavailable', confidence: 'no engine available', answers: [] }); continue; }
      const ans = have.map(x => ({ v: yesno(x.answer), model: x.model, reason: plainText(x.answer).replace(/^(yes|no)[\s,.:-]*/i, '').trim() }));
      let conf, cls, verdict;
      if (ans.length === 2) { if (ans[0].v === ans[1].v && ans[0].v !== 'unclear') { conf = 'High (both engines agree)'; cls = 'ok'; verdict = ans[0].v; } else { conf = 'Low — engines disagree, review'; cls = 'warn'; verdict = 'disagree'; } }
      else { conf = 'Medium (one engine only)'; cls = ''; verdict = ans[0].v; }
      results.push({ label, verdict, confidence: conf, answers: ans });
      if (state) state.judgement = results.slice();
      row.replaceChildren(h('b', {}, label), ' ', h('span', { class: 'chip ' + cls }, verdict === 'disagree' ? '⚠ disagree' : verdict.toUpperCase()), h('span', { class: 'chip' }, conf),
        ...ans.map(a => h('div', { class: 'meta' }, `${a.model}: ${a.v.toUpperCase()}${a.reason ? ' — ' + a.reason : ''}`)));
    }
    if (state) state.judgement = results;
    status.replaceChildren(h('b', {}, 'Done. '), h('span', { class: 'meta' }, 'Each judgment is checked by two free engines; agreement raises confidence, disagreement is flagged. These are AI appraisals from the text — verify them. They are now included in the Word report.'));
  };
  card.replaceChildren(h('h3', {}, 'AI judgement · two-engine cross-check'),
    h('p', { class: 'meta' }, 'Ten judgment questions answered independently by the cloud model and an on-device model. Where they agree, confidence is higher; where they disagree, it is flagged for your review. Run this before exporting to include it in the Word report. Needs sign-in for the cloud engine and/or the on-device model.'),
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: e => run(e.currentTarget) }, 'Run two-engine judgement')), status, body);
  return card;
}

// ---------- Dual-pipeline extraction (§39.3 / §21 / V-14.5) ----------
// Two INDEPENDENT pipelines extract the same structured fields from the study. Where they agree, the field is
// "Verified by agreement"; where they differ it is "Contested" (blueprint §21 Contested rule). The overall
// extraction-agreement % is a reliability signal (§54 target ≥95%). ADVISORY: this is live AI and NEVER touches
// the deterministic Validity Index (Q), the RVVI or the reproducibility fingerprint.
const DUAL_FIELDS = [
  ['Study design', 'What is the study design? Answer with just the design name (e.g. randomised controlled trial, cohort study, case-control, cross-sectional, diagnostic accuracy, systematic review, case report).', 'design'],
  ['Primary outcome', 'What is the primary outcome or endpoint? Answer in a few words.', 'text'],
  ['Participants analysed', 'What is the total number of participants (or studies, for a review) analysed? Answer with just the number.', 'num'],
  ['Randomisation', 'Was randomisation used to allocate participants? Answer Yes or No.', 'yn'],
  ['Blinding', 'Was any blinding or masking used? Answer Yes or No.', 'yn'],
  ['Ethics approval', 'Is ethics-committee / IRB approval reported? Answer Yes or No.', 'yn'],
  ['Direction of effect', 'Does the main result show benefit, harm, or no difference for the intervention or exposure studied? Answer with one word: benefit, harm, or none.', 'dir'],
  ['Funding source', 'What is the funding source? Answer in a few words, or "none" / "not stated".', 'text'],
];
const dualNum = s => { const m = String(s).match(/\d[\d,]{0,8}\d|\d/); return m ? +m[0].replace(/,/g, '') : null; };
const dualDir = s => { const x = String(s).toLowerCase(); if (/\b(harm|worse|harmful|increase[sd]? (?:the )?risk|adverse|detriment)\b/.test(x)) return 'harm'; if (/\b(no (?:difference|effect|benefit)|none|null|neutral|no significant|not significant|unchanged)\b/.test(x)) return 'none'; if (/\b(benefit|improv|reduc|lower|protect|effective|favou?rable|increase[sd]? (?:function|survival))\b/.test(x)) return 'benefit'; return 'unclear'; };
const dualDesign = s => { const x = String(s).toLowerCase(); if (/meta|systematic/.test(x)) return 'systematic review'; if (/random|\brct\b/.test(x)) return 'randomised trial'; if (/diagnostic/.test(x)) return 'diagnostic accuracy'; if (/case[- ]?control/.test(x)) return 'case-control'; if (/cohort/.test(x)) return 'cohort'; if (/cross[- ]?section/.test(x)) return 'cross-sectional'; if (/case (report|series)/.test(x)) return 'case report'; if (/cohort|observational|registry/.test(x)) return 'observational'; if (/trial/.test(x)) return 'clinical trial'; if (/review/.test(x)) return 'review'; if (/qualitativ/.test(x)) return 'qualitative'; return x.replace(/[^a-z ]/g, '').trim().slice(0, 40) || 'unclear'; };
const dualTokens = s => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3));
const dualJacc = (a, b) => { const A = dualTokens(a), B = dualTokens(b); if (!A.size || !B.size) return 0; let i = 0; for (const x of A) if (B.has(x)) i++; return i / (A.size + B.size - i); };
function dualNorm(kind, v) { if (kind === 'num') return dualNum(v); if (kind === 'yn') return yesno(v); if (kind === 'dir') return dualDir(v); if (kind === 'design') return dualDesign(v); return plainText(v).toLowerCase().trim().slice(0, 120); }
function dualAgree(kind, a, b) {
  if (a == null || b == null || a === '' || b === '') return false;
  if (kind === 'num') return a === b;
  if (kind === 'yn' || kind === 'dir') return a === b && a !== 'unclear';
  if (kind === 'design') return a === b || dualJacc(a, b) >= 0.5;
  return dualJacc(a, b) >= 0.4;
}
function dualPipelineCard(doc, state) {
  const card = h('div', { class: 'card' });
  const body = h('div', { class: 'valbriefs' });
  const status = h('div', { class: 'meta' });
  const summary = h('div', {});
  const text = doc.sections.filter(s => /method|result|discuss|conclusion|abstract/i.test(s.title)).map(s => s.text).join('\n') || doc.fullText;
  let done = false;
  const run = async (btn) => {
    if (done) return; done = true; btn.disabled = true; body.replaceChildren(); summary.replaceChildren();
    // Pick two pipelines. Prefer two different model families (cloud + on-device); otherwise one engine run
    // with two different prompt framings (still an independent re-read, labelled honestly).
    let cloudOK = false; try { const { online, user } = await import('./backend.js'); cloudOK = online() && user(); } catch {}
    const engines = [];
    if (cloudOK) engines.push({ name: 'Pipeline A · cloud model', run: (q) => cloudAnswer(q, text, doc.title) });
    engines.push({ name: cloudOK ? 'Pipeline B · on-device model' : 'Pipeline A · on-device model', run: (q) => deviceAnswer(q, text, doc.title) });
    let A, B, crossFamily;
    if (engines.length >= 2) { A = engines[0]; B = engines[1]; crossFamily = true; }
    else { A = { name: 'Pipeline A · on-device model', run: engines[0].run }; B = { name: 'Pipeline B · on-device model (second prompt)', run: engines[0].run }; crossFamily = false; }
    const pre = q => 'Using only the study text, answer precisely. ' + q;
    const preB = q => 'As an independent second reviewer, re-read the study and answer strictly from its own text. ' + q;
    const results = []; let agreeN = 0, scored = 0;
    for (let i = 0; i < DUAL_FIELDS.length; i++) {
      const [label, q, kind] = DUAL_FIELDS[i];
      status.replaceChildren(h('span', { class: 'spinner' }), ` Two pipelines extracting: ${label} (${i + 1}/${DUAL_FIELDS.length})…`);
      const row = h('div', { class: 'valbrief' }, h('b', {}, label), h('div', { class: 'meta' }, 'Extracting…')); body.append(row);
      const [ra, rb] = await Promise.allSettled([A.run(pre(q)).catch(() => null), B.run(preB(q)).catch(() => null)]);
      const av = ra.status === 'fulfilled' && ra.value ? ra.value : null, bv = rb.status === 'fulfilled' && rb.value ? rb.value : null;
      if (!av && !bv) { row.replaceChildren(h('b', {}, label), h('div', { class: 'meta warn' }, 'No free engine available (sign in for the cloud model, or allow the on-device model).')); results.push({ label, state: 'unavailable', a: '', b: '' }); continue; }
      const aRaw = av ? plainText(av.answer).slice(0, 160) : '', bRaw = bv ? plainText(bv.answer).slice(0, 160) : '';
      const aN = av ? dualNorm(kind, aRaw) : null, bN = bv ? dualNorm(kind, bRaw) : null;
      let st, cls;
      if (av && bv) { scored++; if (dualAgree(kind, aN, bN)) { st = 'Verified by agreement'; cls = 'ok'; agreeN++; } else { st = 'Contested'; cls = 'warn'; } }
      else { st = 'Single pipeline only'; cls = ''; }
      results.push({ label, state: st, a: aRaw, b: bRaw, aModel: av?.model || '', bModel: bv?.model || '' });
      row.replaceChildren(h('b', {}, label), ' ', h('span', { class: 'chip ' + cls }, st === 'Verified by agreement' ? '✓ agreement' : st === 'Contested' ? '⚠ contested' : 'single'),
        av ? h('div', { class: 'meta' }, `${A.name}: ${aRaw || '—'}`) : null,
        bv ? h('div', { class: 'meta' }, `${B.name}: ${bRaw || '—'}`) : null);
      if (state) state.dual = { crossFamily, agreement: scored ? Math.round(agreeN / scored * 100) : null, scored, agree: agreeN, fields: results.slice() };
    }
    const pct = scored ? Math.round(agreeN / scored * 100) : null;
    if (state) state.dual = { crossFamily, agreement: pct, scored, agree: agreeN, fields: results };
    summary.replaceChildren(
      h('div', { class: 'confstrip' },
        h('b', {}, pct == null ? 'Extraction agreement — n/a' : `Extraction agreement ${pct}%`),
        h('span', { class: 'chip ' + (pct != null && pct >= 95 ? 'ok' : pct != null && pct >= 70 ? '' : 'warn') }, `${agreeN}/${scored} fields agree`),
        h('span', { class: 'chip' }, crossFamily ? 'two model families' : 'one engine · two prompts')),
      h('p', { class: 'meta' }, crossFamily ? 'Two different model families read the study independently. Fields where they agree are more trustworthy; Contested fields need your eye.' : 'Only one engine was available, so the study was read twice with two different prompts — a weaker independence check than two model families (sign in for the cloud model to get a true cross-family comparison).'));
    status.replaceChildren(h('b', {}, 'Done. '), h('span', { class: 'meta' }, 'Agreement is a reliability signal, not a score — it never changes the Validity Index. Run before exporting to include it in the report.'));
  };
  card.replaceChildren(h('h3', {}, 'Dual-pipeline extraction · agreement'),
    h('p', { class: 'meta' }, 'Two independent AI pipelines extract the same eight study facts; where they agree the field is “Verified by agreement”, where they differ it is “Contested” (Gold-Standard Framework §39.3 / §21). The extraction-agreement % is a reliability signal and never changes the Validity Index. Needs sign-in for the cloud model and/or the on-device model.'),
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: e => run(e.currentTarget) }, 'Run dual-pipeline extraction')), summary, status, body);
  return card;
}

// ---------- Overall submission-readiness (weighted blend) ----------
function overallScore(rep, dims, cv) {
  const ds = dims.filter(d => d.score != null).map(d => d.score);
  const dimAvg = ds.length ? Math.round(ds.reduce((a, b) => a + b, 0) / ds.length) : rep.pct;
  const flags = cv.consistency.filter(c => c.tone === 'warn').length + (cv.claims.length ? 1 : 0);
  const cvScore = Math.max(0, 100 - flags * 15);
  const score = Math.round(0.5 * rep.pct + 0.3 * dimAvg + 0.2 * cvScore);
  const band = score >= 80 ? ['Submission-ready', 'ok'] : score >= 60 ? ['Minor revisions needed', ''] : score >= 40 ? ['Major revisions needed', 'warn'] : ['Not ready for submission', 'warn'];
  return { score, band, parts: [['Reporting completeness', rep.pct, 50], ['Rigour dimensions', dimAvg, 30], ['Internal consistency', cvScore, 20]] };
}

// ---------- Multi-signal classification ----------
function classify(doc) {
  const t = doc.fullText; const out = [];
  out.push(['Study design', doc.design || 'Unclassified']);
  out.push(['Research type', /\b(systematic review|meta-?analysis|scoping review|umbrella review|narrative review)\b/i.test(t) ? 'Secondary (evidence synthesis)' : 'Primary research']);
  const qual = /\b(interview|focus group|thematic analysis|grounded theory|qualitative|phenomenolog|open-ended|lived experience)\b/i.test(t);
  const quant = /\b(\bp\s*[<=>]|mean\b|standard deviation|regression|correlation|cronbach|odds ratio|hazard ratio|prevalence|incidence|\bSD\b)\b/i.test(t);
  out.push(['Data type', qual && quant ? 'Mixed methods' : qual ? 'Qualitative' : quant ? 'Quantitative' : 'Unclear']);
  const temp = /\bprospectiv/i.test(t) ? 'Prospective' : /\bretrospectiv/i.test(t) ? 'Retrospective' : /\bcross-?section/i.test(t) ? 'Cross-sectional' : /\b(longitudinal|cohort|follow-?up)\b/i.test(t) ? 'Longitudinal' : '';
  if (temp) out.push(['Temporality', temp]);
  if (/\bmulti-?cent(re|er)/i.test(t)) out.push(['Setting', 'Multi-centre']); else if (/\bsingle-?cent(re|er)/i.test(t)) out.push(['Setting', 'Single-centre']);
  if (/\b(in vitro)\b/i.test(t)) out.push(['Subjects', 'In vitro']); else if (/\b(animal|murine|\brat(s)?\b|\bmice\b|rodent|zebrafish)\b/i.test(t)) out.push(['Subjects', 'Animal']); else if (/\b(patients|participants|subjects|human|adults|children|volunteers)\b/i.test(t)) out.push(['Subjects', 'Human']);
  const ladder = ['Systematic review / meta-analysis', 'Randomised controlled trial', 'Clinical trial', 'Observational study', 'Diagnostic accuracy study', 'Case report / series', 'Narrative review'];
  const li = ladder.indexOf(guidelinesFor(doc.design).type);
  if (li >= 0) out.push(['Evidence ladder', `${li + 1} of ${ladder.length} (1 = systematic reviews; ranks designs, not this study’s quality)`]);
  return out;
}

// ---------- Statistical appraisal ----------
function statChecks(doc) {
  const t = doc.fullText; const out = [];
  const pCount = (t.match(/\bp\s*[<=>]\s*0?\.\d+/gi) || []).length;
  const correction = /\b(bonferroni|holm|šid[aá]k|benjamini|hochberg|false discovery|\bFDR\b|adjusted for multiple|multiple comparison|multiplicity|family-?wise)\b/i.test(t);
  out.push(['Multiple testing', pCount > 5 && !correction ? 'warn' : '', pCount > 5 && !correction ? `${pCount} p-values reported without a stated correction for multiple comparisons.` : pCount ? `${pCount} p-value(s)${correction ? '; a multiple-comparison correction is mentioned.' : '.'}` : 'No p-values detected.']);
  const power = /\b(power (analysis|calculation)|sample[- ]size calculation|powered to detect|a priori (sample|power))\b/i.test(t);
  const n = +((t.match(/\bn\s*=\s*(\d[\d,]*)/i) || [])[1] || '').replace(/,/g, '');
  if (n) out.push(['Sample size', n < 30 ? 'warn' : '', `Largest reported n = ${n}${n < 30 ? ' — small, interpret with caution.' : '.'} ${power ? 'An a-priori power/sample-size calculation is reported.' : 'No power/sample-size calculation found.'}`]);
  const ci = /\b(confidence interval|\bCI\b|credible interval)\b/i.test(t);
  out.push(['Estimation with intervals', ci ? 'ok' : 'warn', ci ? 'Confidence/credible intervals are reported.' : 'No intervals found — report effect estimates with confidence intervals, not only p-values.']);
  const effect = /\b(effect size|cohen’?s? d|hedges|hazard ratio|odds ratio|risk ratio|mean difference|cronbach’?s? (alpha|α)|η²|r\s*=)\b/i.test(t);
  out.push(['Effect sizes', effect ? 'ok' : 'warn', effect ? 'Effect sizes / magnitudes are reported.' : 'Report the size of effects, not only whether they are significant.']);
  const assume = /\b(normality|shapiro|levene|homogeneity of variance|assumptions were (met|checked|tested)|kolmogorov)\b/i.test(t);
  out.push(['Assumption checks', assume ? 'ok' : '', assume ? 'Statistical assumptions were checked.' : 'No explicit check of statistical assumptions found.']);
  return out;
}

function noveltyCard(doc) {
  const nb = noveltyBrief(doc); if (!nb.aim && !nb.novelty.length) return null;
  return h('div', { class: 'card' }, h('h3', {}, 'Aim & novelty'),
    h('p', { class: 'meta' }, 'What the study set out to do and what it claims is new — in its own words.'),
    nb.aim ? h('p', {}, h('b', {}, 'Aim: '), nb.aim) : null,
    nb.novelty.length ? h('div', {}, h('div', { class: 'meta' }, 'Claimed novelty / contribution:'), h('ul', { class: 'gaplist' }, ...nb.novelty.map(s => h('li', {}, h('span', { class: 'ev' }, '“' + s + '”'))))) : null);
}
function requirementsCard(rep) {
  const req = requirementsFor(rep.guidelines.type);
  const link = rep.guidelines.lists.map(l => GUIDE_LINK[l]).find(Boolean);
  return h('div', { class: 'card' }, h('h3', {}, `What ${artcl(rep.guidelines.type)} ${rep.guidelines.type} must report`),
    h('p', { class: 'meta' }, 'The core items the applicable guideline expects — use it as a checklist when writing or revising.'),
    h('ul', { class: 'reqlist' }, ...req.map(r => h('li', {}, r))),
    link ? h('a', { class: 'linkbtn', href: link, target: '_blank', rel: 'noopener noreferrer' }, 'Open the full guideline ↗') : null);
}
function suggestionsCard(doc, rep, dims, cv, missing) {
  const ranked = missing.slice().sort((a, b) => PRIORITY.indexOf(a.id) - PRIORITY.indexOf(b.id));
  const tasks = [];
  for (const i of ranked) tasks.push({ text: `${i.label}: ${gapAdvice(i.id, rep.guidelines.type)}`, ref: REF[i.id] });
  for (const c of cv.consistency) if (c.tone === 'warn') tasks.push({ text: c.text });
  if (cv.claims.length) tasks.push({ text: `Soften or support ${cv.claims.length} strongly-worded claim${cv.claims.length > 1 ? 's' : ''} in the discussion so they match the evidence.` });
  for (const d of dims) if (d.score != null && d.score < 50) tasks.push({ text: `Strengthen ${d.name.toLowerCase()} — only ${d.present}/${d.total} of its items are reported.` });
  tasks.push({ text: 'Generate the AI section briefs below for a plain-language read of each section (free).' });
  tasks.push({ text: 'Run the two-engine AI judgement below for a cross-checked quality read (free).' });
  return h('div', { class: 'card' }, h('h3', {}, `Where to improve · pending tasks (${tasks.length})`),
    h('p', { class: 'meta' }, 'A prioritised to-do list toward a high-impact-journal standard — highest-impact first, with a reference to act on each.'),
    h('ol', { class: 'suglist' }, ...tasks.map(t => h('li', {}, t.text, t.ref ? h('span', {}, ' ', h('a', { class: 'linkbtn', href: t.ref[1], target: '_blank', rel: 'noopener noreferrer' }, t.ref[0] + ' ↗')) : null))));
}

// ---------- Added improvement notes: precise, article-anchored, section by section ----------
// Reads the whole article and turns the deterministic signals (reporting presence, over-claims, spin, numerical
// inconsistencies, missing harms, p-without-CI, estimand, equity) into specific notes tied to the section they
// belong in — each quoting the paper's own words where it can, with exactly how to fix it. Never AI-written,
// never a verdict. When only the abstract was read, it says so and scopes the notes to what it could see.
function quoteNear(doc, re, max = 200) {
  for (const s of doc.sections) { const hit = (s.sentences || []).find(t => re.test(t)); if (hit) return hit.trim().replace(/\s+/g, ' ').slice(0, max); }
  const m = doc.fullText.match(re); if (m) { const i = Math.max(0, doc.fullText.indexOf(m[0]) - 40); return doc.fullText.slice(i, i + max).replace(/\s+/g, ' ').trim(); }
  return '';
}
const IMPROVE_SECTIONS = ['Title & abstract', 'Introduction', 'Methods', 'Results', 'Discussion & conclusions', 'Transparency & open science'];
const ITEM_SECTION = { reg: 'Methods', ethics: 'Methods', consent: 'Methods', ssize: 'Methods', random: 'Methods', blind: 'Methods', primary: 'Methods', guideline: 'Methods', ci: 'Results', pval: 'Results', effect: 'Results', flow: 'Results', limits: 'Discussion & conclusions', funding: 'Transparency & open science', coi: 'Transparency & open science', data: 'Transparency & open science', code: 'Transparency & open science' };
function improvementNotes(doc, rep) {
  const byId = Object.fromEntries(rep.items.map(i => [i.id, i]));
  const missing = id => byId[id] && byId[id].applicable && !byId[id].present;
  const cv = crossVerify(doc), S = spinSignals(doc), H = harmsBalance(doc), EST = estimandCheck(doc), EQ = equityCheck(doc), NA = numericalAudit(doc);
  const t = doc.fullText; const type = rep.guidelines.type;
  const cnt = re => (t.match(re) || []).length;
  const pN = cnt(/\bp\s*[<=>]\s*0?\.\d+/gi), ciN = cnt(/\b(?:95\s*%?\s*(?:confidence interval|CI)|credible interval)\b/gi), effN = cnt(/\b(?:hazard ratio|odds ratio|risk ratio|relative risk|mean difference|\bHR\b|\bOR\b|\bRR\b|effect size|cohen)\b/gi);
  const hasRole = r => doc.sections.some(s => roleOf(s.title) === r);
  const abstractOnly = !hasRole('methods') && !hasRole('results');
  const buckets = Object.fromEntries(IMPROVE_SECTIONS.map(s => [s, []]));
  const add = (section, sev, text, { quote = '', fix = '', ref = null } = {}) => buckets[section].push({ sev, text, quote, fix, ref });

  // Missing reporting items, routed to the section they belong in (article-specific: only the ones THIS design needs).
  for (const i of rep.items) {
    if (!i.applicable || i.present) continue;
    const section = ITEM_SECTION[i.id]; if (!section) continue;
    add(section, i.id === 'reg' || i.id === 'primary' || i.id === 'ethics' ? 'key' : 'improve', `${i.label} — not found in the text.`, { fix: gapAdvice(i.id, type), ref: REF[i.id] });
  }

  // --- Title & abstract ---
  const absSec = doc.sections.find(s => roleOf(s.title) === 'abstract');
  if (absSec) {
    if (absSec.text.length > 280 && !/\b(background|objectives?|methods|results|conclusions?)\b\s*[:.\u2014-]/i.test(absSec.text))
      add('Title & abstract', 'improve', 'The abstract is unstructured — no Background / Methods / Results / Conclusions labels.', { fix: 'Use a structured abstract and put one quantified primary result (effect + 95% CI) in it; most high-impact journals require this.' });
    const incon = cv.consistency.find(c => c.tone === 'warn' && /abstract/i.test(c.text));
    if (incon) add('Title & abstract', 'key', incon.text, { fix: 'Every number in the abstract should appear, identically, in the Results — reconcile or correct the mismatch.' });
    if (!/\b(\d+\s*%|\bn\s*=|95\s*%|p\s*[<=>])/i.test(absSec.text))
      add('Title & abstract', 'improve', 'The abstract carries no key figure (no n, %, effect size or p-value).', { fix: 'State the main result numerically in the abstract so a reader can judge it without opening the paper.' });
  }

  // --- Introduction ---
  const intro = doc.sections.filter(s => roleOf(s.title) === 'intro').map(s => s.text).join(' ');
  if (intro) {
    if (!/\b(aim(?:ed|s)?|objective|purpose|we (?:sought|aimed|set out|investigat|examin|tested|hypothesi)|this study (?:aim|examin|investigat|test|evaluat))\b/i.test(intro))
      add('Introduction', 'improve', 'No explicit aim / objective sentence was found in the introduction.', { fix: 'Close the introduction with one sentence stating the specific aim or research question.' });
    if (!/\b(gap|unclear|unknown|remains?|little is known|few studies|no (?:study|studies|data|evidence|consensus)|has not been|yet to be|under-?(?:studied|explored|reported))\b/i.test(intro))
      add('Introduction', 'polish', 'The knowledge gap the study fills is not stated in so many words.', { fix: 'Name the specific gap in current evidence that justifies the study.' });
    if (/Randomised controlled trial|Observational study|Diagnostic/i.test(type) && !/\b(hypothesi|we predicted|expected that|primary hypothesis)\b/i.test(intro))
      add('Introduction', 'polish', 'No stated hypothesis for an analytical design.', { fix: 'State the a-priori hypothesis (direction and primary comparison) the study tests.' });
  }

  // --- Methods ---
  const methods = doc.sections.filter(s => roleOf(s.title) === 'methods').map(s => s.text).join(' ');
  if (methods) {
    if (!/\b(inclusion|exclusion|eligib|enrolled|recruited|selection criteria|participants were)\b/i.test(methods))
      add('Methods', 'improve', 'Eligibility (inclusion / exclusion) criteria are not clearly described.', { fix: 'List the inclusion and exclusion criteria and the setting/dates of recruitment.' });
    if (!/\b(SPSS|\bR\b(?:\s*(?:version|v?\d|statistical|software|\(R Foundation))|\bSAS\b|Stata|Python|GraphPad|Prism|MATLAB|JASP|jamovi|statistical (?:software|package)|software version)\b/i.test(methods) && /\b(analys|statistic|model|regression|test)\b/i.test(methods))
      add('Methods', 'polish', 'The statistical software (and version) is not named.', { fix: 'Name the software and version used for analysis — it is required for reproducibility.' });
    if (!/\b(test|model|regression|ANOVA|t-?test|chi-?squared?|χ2|mixed[- ]effect|Cox|Kaplan|Mann[- ]Whitney|Wilcoxon|Bayesian|generalised linear|GLM|correlation)\b/i.test(methods))
      add('Methods', 'improve', 'The statistical methods / tests used are not clearly named.', { fix: 'State which test or model answers each outcome, and the significance threshold.' });
    if (EST && EST.n < EST.total) {
      const miss = EST.rows.filter(r => !r[1]).map(r => r[0]);
      add('Methods', 'improve', `Estimand not fully specified — ${EST.n}/${EST.total} ICH E9(R1) attributes found. Missing: ${miss.join(', ')}.`, { fix: 'Define the estimand explicitly, especially how intercurrent events (discontinuation, rescue, non-adherence) are handled.' });
    }
  }

  // --- Results ---
  const results = doc.sections.filter(s => roleOf(s.title) === 'results').map(s => s.text).join(' ') || t;
  if (results) {
    if (pN >= 1 && ciN === 0)
      add('Results', 'key', `The results report ${pN} p-value${pN === 1 ? '' : 's'} but no confidence intervals.`, { quote: quoteNear(doc, /[^.]*\bp\s*[<=>]\s*0?\.\d+[^.]*\./i), fix: 'Report every effect estimate with its 95% CI — a p-value alone does not convey magnitude or precision.', ref: REF.ci });
    else if (effN >= 1 && ciN === 0)
      add('Results', 'improve', 'Effect sizes are reported without confidence intervals.', { quote: quoteNear(doc, /[^.]*\b(?:hazard ratio|odds ratio|risk ratio|relative risk|\bHR\b|\bOR\b|\bRR\b)\b[^.]*\./i), fix: 'Add 95% CIs to each effect estimate.', ref: REF.ci });
    if (/\bp\s*<\s*0?\.0?5\b/i.test(results) && !/\bp\s*=\s*0?\.\d/i.test(results))
      add('Results', 'polish', 'P-values are given as thresholds (p<0.05) rather than exact values.', { fix: 'Report exact p-values (e.g. p=0.032), not p<0.05.' });
    if (/\b\d+(?:\.\d+)?\s*%/.test(results) && !/\bn\s*=\s*\d|\b\d+\s*(?:of|\/)\s*\d+|\b\d+\s+(?:patients|participants|cases|events|subjects)\b/i.test(results))
      add('Results', 'improve', 'Results give percentages without the underlying counts / denominators.', { fix: 'Report absolute numbers (numerator/denominator) alongside every percentage.' });
    // Numerical inconsistencies found by the numerical audit, surfaced here as precise, quoted fix-notes.
    for (const c of (NA.checks || [])) if (!c.ok) add('Results', 'key', `A reported ${c.type} p-value does not match the one recomputed from its statistic (reported ${c.reported}, recomputed ${c.computed}).`, { quote: c.text, fix: 'Re-check the test statistic, degrees of freedom and p-value against each other.' });
    for (const c of (NA.cip || [])) if (!c.ok) add('Results', 'key', `A 95% CI and its p-value disagree — the interval ${c.excl ? 'excludes' : 'includes'} no-effect but the p-value is ${c.signif ? 'significant' : 'non-significant'}.`, { quote: c.text, fix: 'Reconcile the interval and the p-value; one of them is misreported.' });
    for (const g of (NA.grim || [])) add('Results', 'improve', `A reported mean (${g.mean}) is not achievable from n = ${g.N} integer responses (GRIM).`, { quote: g.text, fix: 'Re-check the mean and its sample size — the pairing is arithmetically impossible.' });
    if (NA.frag && NA.frag.startSig && NA.frag.index != null && NA.frag.index < 5)
      add('Results', 'improve', `The main 2×2 result is statistically fragile — changing just ${NA.frag.index} outcome${NA.frag.index === 1 ? '' : 's'} would flip significance.`, { quote: NA.frag.text, fix: 'Report the fragility index and interpret a borderline result cautiously.' });
  }

  // --- Discussion & conclusions ---
  const disc = doc.sections.filter(s => roleOf(s.title) === 'discussion').map(s => s.text).join(' ');
  for (const c of cv.claims.slice(0, 4)) add('Discussion & conclusions', 'key', 'Strongly-worded claim — check it is matched by the evidence, and soften if not.', { quote: c.slice(0, 220), fix: 'Replace causal / absolute wording (proves, causes, confirms, first to…) with calibrated language unless the design supports it.' });
  for (const f of (S.flags || [])) add('Discussion & conclusions', f.sev === 'major' ? 'key' : 'improve', f.text, { fix: 'Align the conclusion with the pre-specified primary outcome; label secondary/subgroup findings as hypothesis-generating.' });
  if (disc && missing('limits')) { /* already routed as a missing item */ }
  for (const f of (H.flags || [])) if (f.sev === 'major' || f.sev === 'note') add('Discussion & conclusions', f.sev === 'major' ? 'key' : 'improve', f.text, { fix: f.sev === 'major' ? 'Report adverse events / harms per arm with severity and withdrawals — this is expected (CONSORT-Harms).' : 'Add the absolute benefit (ARR) and NNT so benefit can be weighed against harm.' });

  // --- Transparency & open science (equity extras beyond the routed statements) ---
  if (!EQ.sexReported) add('Transparency & open science', 'polish', 'Participant sex / gender breakdown is not clearly reported.', { fix: 'Report the sex/gender distribution and, where relevant, analyse by sex (SAGER guidelines).' });
  if (!EQ.ppi && /Randomised controlled trial|Observational study/i.test(type)) add('Transparency & open science', 'polish', 'No patient / public involvement (PPI) statement.', { fix: 'State whether patients or the public were involved in design or conduct (GRIPP2), or that they were not.' });

  const groups = IMPROVE_SECTIONS.map(s => ({ section: s, notes: buckets[s] })).filter(g => g.notes.length);
  const total = groups.reduce((a, g) => a + g.notes.length, 0);
  const keyN = groups.reduce((a, g) => a + g.notes.filter(n => n.sev === 'key').length, 0);
  return { groups, total, keyN, abstractOnly, coverageWords: (t.match(/\S+/g) || []).length, sectionCount: doc.sections.length };
}
function improvementNotesCard(doc, rep) {
  const R = improvementNotes(doc, rep);
  const sevChip = sev => h('span', { class: 'chip ' + (sev === 'key' ? 'warn' : '') }, sev === 'key' ? 'Key' : sev === 'improve' ? 'Improve' : 'Polish');
  const noteEl = n => h('li', { class: 'impr-note' },
    h('div', { class: 'impr-head' }, sevChip(n.sev), ' ', h('b', {}, n.text)),
    n.quote ? h('div', { class: 'ev' }, '“' + n.quote + (/[.!?]$/.test(n.quote) ? '' : '…') + '”') : null,
    n.fix ? h('div', { class: 'impr-fix' }, h('span', { class: 'meta' }, 'How to improve: '), n.fix) : null,
    n.ref ? h('a', { class: 'linkbtn', href: n.ref[1], target: '_blank', rel: 'noopener noreferrer' }, n.ref[0] + ' ↗') : null);
  return h('div', { class: 'card imprcard' },
    h('h3', {}, `Added improvement notes — section by section (${R.total})`),
    h('p', { class: 'meta' }, 'The whole article, read section by section, turned into specific improvement notes — each tied to what this paper actually says, quoting its own words where possible, with exactly how to raise it toward a high-impact-journal standard. Read deterministically from the text (no AI, no verdict). ',
      h('b', {}, R.keyN ? `${R.keyN} key point${R.keyN === 1 ? '' : 's'} to address first.` : 'No key issues flagged — notes below are refinements.')),
    R.abstractOnly ? h('div', { class: 'note' }, 'ℹ Only the abstract was readable for this record, so these notes cover the abstract. Upload the full manuscript (PDF/Word) or paste the full text for a complete section-by-section read.') : h('div', { class: 'meta', style: 'margin-bottom:8px' }, `Read in full: ${R.sectionCount} sections · ${R.coverageWords.toLocaleString()} words.`),
    R.groups.length ? h('div', { class: 'imprgroups' }, ...R.groups.map(g => h('details', { class: 'imprgroup', open: true },
      h('summary', {}, h('b', {}, g.section), h('span', { class: 'meta' }, ` · ${g.notes.length} note${g.notes.length === 1 ? '' : 's'}${g.notes.some(n => n.sev === 'key') ? ' · has key points' : ''}`)),
      h('ul', { class: 'imprlist' }, ...g.notes.map(noteEl))))) : h('p', { class: 'meta' }, 'No specific improvement notes — the expected items for this design are reported and no over-claim, spin or numerical inconsistency was detected. Verify against the paper.'));
}

function classificationCard(doc) {
  const rows = classify(doc);
  return h('div', { class: 'card' }, h('h3', {}, 'Detailed classification'),
    h('p', { class: 'meta' }, 'What kind of study this is, read from multiple signals in the text — to pick the right guidelines and the right expectations.'),
    h('div', { class: 'classgrid' }, ...rows.map(([k, v]) => h('div', { class: 'classrow' }, h('span', { class: 'meta' }, k), h('b', {}, v)))));
}
function statCard(doc) {
  const rows = statChecks(doc);
  return h('div', { class: 'card' }, h('h3', {}, 'Statistical appraisal'),
    h('p', { class: 'meta' }, 'Simple, transparent checks on how the statistics are reported — prompts to verify, not a re-analysis.'),
    h('table', { class: 'stattable valcheck' }, h('thead', {}, h('tr', {}, h('th', {}, 'Check'), h('th', {}, ''), h('th', {}, 'Detail'))),
      h('tbody', {}, ...rows.map(([label, tone, detail]) => h('tr', {}, h('td', {}, h('b', {}, label)), h('td', {}, h('span', { class: 'chip ' + (tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : '') }, tone === 'ok' ? 'OK' : tone === 'warn' ? 'Check' : 'Note')), h('td', {}, detail))))));
}
function referencesCard(doc) {
  const card = h('div', { class: 'card' }); const body = h('div', {});
  const refSec = doc.sections.find(s => /references|bibliography|works cited|literature cited/i.test(s.title));
  const text = refSec ? refSec.text : doc.fullText;
  const textDois = [...new Set((text.match(/10\.\d{4,9}\/[^\s"'<>,;)\]}]+/g) || []).map(d => d.replace(/[.,;]+$/, '')))];
  const inText = (doc.fullText.match(/\[\d{1,3}(?:[,–-]\s?\d{1,3})*\]|\([A-Z][A-Za-z]+(?: et al\.?)?,?\s*\d{4}[a-z]?\)/g) || []).length;
  const oaRefs = (doc.references && Array.isArray(doc.references.refs)) ? doc.references.refs : [];
  const oaCount = doc.references ? (doc.references.count || oaRefs.length) : 0;

  // Prefer the reference list resolved from OpenAlex (works even when the full text omits the bibliography).
  if (oaRefs.length) {
    const retracted = oaRefs.filter(r => r.retracted);
    const withDoi = oaRefs.filter(r => r.doi);
    const years = oaRefs.map(r => r.year).filter(Boolean);
    const med = years.length ? [...years].sort((a, b) => a - b)[Math.floor(years.length / 2)] : null;
    const recent = years.filter(y => y >= new Date().getFullYear() - 5).length;
    const donut = donutSVG([{ label: 'Not retracted', value: oaRefs.length - retracted.length, color: vcol('--ok', '#2ea043') }, { label: 'Retracted', value: retracted.length, color: vcol('--bad', '#e5484d') }]);
    body.replaceChildren(h('div', { class: 'refaudit' }, donut,
      h('div', {}, h('div', { class: 'chips' }, h('span', { class: 'chip ok' }, `${oaRefs.length} resolved`),
        retracted.length ? h('span', { class: 'chip warn' }, `⚠ ${retracted.length} RETRACTED`) : h('span', { class: 'chip' }, 'no retractions'),
        med ? h('span', { class: 'chip' }, `median year ${med}`) : null, years.length ? h('span', { class: 'chip' }, `${recent}/${years.length} last 5 yrs`) : null,
        h('span', { class: 'chip' }, `${withDoi.length} with DOI`)),
        h('p', { class: 'meta' }, `The study cites ${oaCount} works (OpenAlex). ${oaRefs.length} resolved to a real indexed record with its title, year and retraction status.`))),
      retracted.length ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '⚠ Retracted references cited'), h('ul', { class: 'gaplist' }, ...retracted.map(r => h('li', {}, h('b', {}, 'Retracted: '), `${r.title || r.doi} (${r.year || 'n.d.'})`)))) : null,
      h('details', { class: 'exrev', style: 'margin-top:8px' }, h('summary', {}, h('span', { class: 'exrole' }, h('b', {}, `All ${oaRefs.length} references`))),
        h('div', { class: 'exbody' }, h('ol', { class: 'gaplist reflist' }, ...oaRefs.map(r => h('li', {},
          r.doi ? h('a', { href: 'https://doi.org/' + r.doi, target: '_blank', rel: 'noopener noreferrer' }, r.title || r.doi) : (r.title || '(untitled record)'),
          h('span', { class: 'meta' }, ` · ${r.year || 'n.d.'}${r.retracted ? ' · ⚠ RETRACTED' : ''}`)))))),
      h('p', { class: 'meta' }, 'Reference list resolved from OpenAlex (free) — real titles, years and retraction flags. Advisory triangulation; it never changes the Validity Index.'));
  } else if (textDois.length) {
    body.replaceChildren(h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: e => resolveText(e.currentTarget) }, 'Check the references (resolve DOIs)')));
  }

  async function resolveText(btn) {
    btn.disabled = true; body.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Resolving references via OpenAlex (free)…'));
    try {
      const { oaUrl } = await import('./api.js'); const sample = textDois.slice(0, 20); const rows = []; let retracted = 0; const years = [];
      for (const d of sample) {
        try { const w = await (await fetch(oaUrl(`https://api.openalex.org/works/doi:${encodeURIComponent(d)}?select=display_name,publication_year,is_retracted`), { signal: AbortSignal.timeout(8000) })).json();
          if (w && w.display_name) { if (w.is_retracted) retracted++; if (w.publication_year) years.push(w.publication_year); rows.push({ d, ok: true, year: w.publication_year, retracted: w.is_retracted, title: w.display_name }); } else rows.push({ d, ok: false }); }
        catch { rows.push({ d, ok: false }); }
      }
      const med = years.length ? [...years].sort((a, b) => a - b)[Math.floor(years.length / 2)] : null;
      const recent = years.filter(y => y >= new Date().getFullYear() - 5).length;
      const real = rows.filter(r => r.ok && !r.retracted).length; const unresolved = rows.filter(r => !r.ok).length;
      const donut = donutSVG([{ label: 'Resolved (real)', value: real, color: vcol('--ok', '#2ea043') }, { label: 'Retracted', value: retracted, color: vcol('--bad', '#e5484d') }, { label: 'Unverifiable', value: unresolved, color: '#d9a400' }]);
      body.replaceChildren(h('div', { class: 'refaudit' }, donut,
        h('div', {}, h('div', { class: 'chips' }, h('span', { class: 'chip ok' }, `${real} resolved (real)`),
          retracted ? h('span', { class: 'chip warn' }, `⚠ ${retracted} RETRACTED`) : h('span', { class: 'chip' }, 'no retractions'),
          h('span', { class: 'chip ' + (unresolved ? 'warn' : '') }, `${unresolved} unverifiable`),
          med ? h('span', { class: 'chip' }, `median year ${med}`) : null, years.length ? h('span', { class: 'chip' }, `${recent}/${years.length} last 5 yrs`) : null),
          h('p', { class: 'meta' }, `${real} of ${sample.length} sampled DOIs resolved to a real indexed work. An unverifiable DOI may be a typo, a very new/obscure source, or — rarely — a fabricated citation; check each by hand.`))),
        retracted ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '⚠ Retracted references cited'), h('ul', { class: 'gaplist' }, ...rows.filter(r => r.retracted).map(r => h('li', {}, h('b', {}, 'Retracted: '), `${r.title} (${r.d})`)))) : null,
        unresolved ? h('details', { class: 'exrev', style: 'margin-top:8px' }, h('summary', {}, h('span', { class: 'exrole' }, h('b', {}, `Unverifiable DOIs (${unresolved}) — check for fabrication`))), h('div', { class: 'exbody' }, h('ul', { class: 'gaplist' }, ...rows.filter(r => !r.ok).map(r => h('li', {}, r.d))))) : null,
        h('p', { class: 'meta' }, 'Citing retracted work, or a reference that does not resolve, is exactly what reviewers and integrity checks look for. The first 20 DOIs are resolved to stay fast.'));
    } catch (e) { body.replaceChildren(h('div', { class: 'warn' }, 'Could not resolve references: ' + e.message)); btn.disabled = false; }
  }

  const refCount = oaRefs.length || oaCount || textDois.length;
  const haveList = oaRefs.length > 0;
  card.replaceChildren(h('h3', {}, 'References & written literature'),
    h('p', { class: 'meta' }, 'The study’s reference list and in-text citations. Resolved against OpenAlex (free): each reference’s existence, year and whether it has been retracted.'),
    h('div', { class: 'chips' },
      h('span', { class: 'chip' + (refCount ? '' : ' warn') }, `${refCount} reference${refCount === 1 ? '' : 's'}`),
      inText ? h('span', { class: 'chip' }, `${inText} in-text citations`) : null,
      haveList ? h('span', { class: 'chip ok' }, 'reference list resolved') : refSec ? h('span', { class: 'chip ok' }, 'reference section found') : h('span', { class: 'chip warn' }, 'no reference section in the full text')),
    (!haveList && !textDois.length) ? h('p', { class: 'meta' }, oaCount ? `OpenAlex lists ${oaCount} cited works but none resolved just now — reopen the Validator shortly.` : 'No references were found in the full text, and OpenAlex lists none for this record (it may be too new to be indexed yet).') : null,
    body);
  return card;
}
function talkCard(doc, rep) {
  const card = h('div', { class: 'card' }); const mount = h('div', {}); let built = false;
  const btn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    if (built) return; built = true; btn.disabled = true; mount.replaceChildren(h('div', { class: 'meta' }, 'Loading…'));
    try {
      const { talkPanel } = await import('./talk.js');
      const summary = `Validator appraisal: detected type ${rep.guidelines.type}; reporting completeness ${rep.pct}% (${rep.present} of ${rep.total} items); guidelines applied ${rep.guidelines.lists.join(', ')}.`;
      mount.replaceChildren(talkPanel({ mode: 'review', key: 'validate:' + String(doc.title).slice(0, 80),
        sources: [{ title: doc.title, text: doc.fullText.slice(0, 9000) }, { title: 'Evidara validator appraisal', text: summary }],
        title: 'Talk to the validator', intro: 'Ask about the study and this appraisal — design, methods, statistics, gaps, and how to improve it for a top journal. Answers come from the paper and the appraisal; verify every number against the text.',
        starters: ['Explain the main methodological weaknesses in plain words.', 'What must I fix first to submit to a high-impact journal?', 'Are the statistics appropriate for this study design?', 'Summarise this study for a non-specialist.'] }));
    } catch (e) { mount.replaceChildren(h('div', { class: 'meta warn' }, 'Could not start the conversation: ' + e.message)); }
  } }, 'Talk to the validator about this study');
  card.replaceChildren(h('h3', {}, 'Talk to the validator'),
    h('p', { class: 'meta' }, 'A conversation about the study and its appraisal — the free AI answers from the paper and the validator’s findings. Needs sign-in for the cloud model, or an on-device model.'),
    h('div', { class: 'row' }, btn), mount);
  return card;
}

// Every statistic the study reports, pulled straight from the text (deterministic).
function keyNumbers(doc) {
  const t = doc.fullText; const uniq = a => [...new Set(a)];
  const effects = uniq((t.match(/\b(?:hazard ratio|odds ratio|risk ratio|relative risk|mean difference|\bHR\b|\bOR\b|\bRR\b|\bSMD\b)\b[^.\d]{0,12}\d+(?:\.\d+)?(?:\s*\(?\s*95\s*%?\s*(?:CI|confidence interval)[^)]{0,34}\))?/gi) || []).map(x => x.replace(/\s+/g, ' ').trim())).slice(0, 24);
  const cis = uniq((t.match(/95\s*%?\s*(?:CI|confidence interval)[^.)\d]{0,8}\d+(?:\.\d+)?\s*(?:to|–|-)\s*\d+(?:\.\d+)?/gi) || []).map(x => x.replace(/\s+/g, ' ').trim())).slice(0, 24);
  const pvals = uniq((t.match(/\bp\s*[<=>]\s*0?\.\d+/gi) || []).map(x => x.replace(/\s+/g, '').toLowerCase())).slice(0, 24);
  const ns = uniq((t.match(/\bn\s*=\s*\d[\d,]*/gi) || []).map(x => x.replace(/\s+/g, ''))).slice(0, 24);
  const reliab = uniq((t.match(/\b(?:cronbach'?s?\s*(?:alpha|α)|\bKMO\b|\bICC\b|kappa|κ|\br\b)\s*(?:was|were|of|is|=|:|≈)?\s*(?:=|:)?\s*0?\.?\d+/gi) || []).map(x => x.replace(/\s+/g, ' ').trim())).slice(0, 16);
  return { effects, cis, pvals, ns, reliab };
}
// ---------- RVVI scoring backbone (aligned to the Gold-Standard Framework, RV-1.0) ----------
// Three strictness levels change the gates, the Gold/Silver thresholds and a small benefit-of-the-doubt factor.
const RV_LEVELS = {
  easy: { name: 'Easy', factor: 1.06, gold: 75, silver: 65, strictGates: false, desc: 'Lenient self-check — a small benefit of the doubt; only the hardest gates (retraction, missing ethics) apply.' },
  moderate: { name: 'Moderate', factor: 1.0, gold: 85, silver: 75, strictGates: true, desc: 'Balanced appraisal — the full set of gates and the standard thresholds.' },
  hard: { name: 'Hard', factor: 0.92, gold: 90, silver: 82, strictGates: true, desc: 'Journal-grade strictness — no benefit of the doubt; every gate applies; Gold needs an exemplary paper.' },
};
const rvLevel = () => { try { const v = localStorage.getItem('evd:rvLevel'); return RV_LEVELS[v] ? v : 'moderate'; } catch { return 'moderate'; } };
// Q domains and weights (Framework §23.2, sum 100).
const Q_DOMAINS = [
  ['Design & internal validity', 28, 'iv'], ['Statistical validity', 18, 'stat'], ['Reporting completeness', 16, 'report'],
  ['Transparency & reproducibility', 11, 'transp'], ['Outcome & measurement quality', 9, 'outcome'],
  ['Interpretation & limitations honesty', 8, 'interp'], ['Novelty & contribution', 5, 'novelty'], ['Cross-section consistency', 5, 'consist'],
];
// Does the study claim a design the methods don't support? (Framework §4 mislabelled-design detection.)
function mislabelledDesign(doc) {
  const t = doc.fullText; const out = [];
  if (/\brandomi[sz]ed[ -]controlled trial\b|\bRCT\b/i.test(t) && !/\b(randomi[sz]ed|randomly (assigned|allocated)|random (allocation|sequence)|allocation concealment)\b/i.test(t)) out.push('Claims a randomised controlled trial, but no randomisation method is described.');
  if (/\bprospective\b/i.test(t) && /\b(retrospective|chart review|records? (were )?reviewed|existing (data|records|database)|secondary analysis)\b/i.test(t)) out.push('Uses both “prospective” and retrospective-data wording — verify the temporality.');
  if (/\bsystematic review\b/i.test(t) && !/\b(search strateg|databases?|inclusion criteria|PRISMA|screened|eligibility)\b/i.test(t)) out.push('Claims a systematic review, but no search strategy or databases are described.');
  if (/\bcontrolled trial\b/i.test(t) && !/\b(control (group|arm)|comparator|placebo|versus|compared (with|to))\b/i.test(t)) out.push('Claims a controlled trial, but no comparator/control group is described.');
  return out;
}
// ---------- Relevance, burden & practical sense (§22): the "does it matter" layer ----------
// R is scored SEPARATELY from quality, is bounded, and can never lift a paper over a quality gate (§22 principle).
// Burden MAGNITUDE is not embedded here: IHME GBD is non-commercial-licensed (framework §22.1 licence note), so the
// validator reads the burden the study itself states and offers a GBD Compare / WHO GHO link-out to verify it. The
// research-intensity ("neglect") enrichment is an advisory OpenAlex add-on shown in the card and NEVER folded into R —
// so R is reproducible from the paper's own text alone and stays inside the reproducibility fingerprint.
function relevance(doc, rep, dims) {
  const t = doc.fullText; const L = t.toLowerCase();
  const has = re => re.test(t); const count = re => (L.match(re) || []).length;
  const kw = topicKeywords(doc); const condition = kw.slice(0, 3).join(', ') || null;
  const geoM = t.match(/\b(?:in|across|throughout|from)\s+((?:India|China|the\s+(?:UK|US|USA|United\s+(?:States|Kingdom))|Africa|Europe|Asia|[A-Z][a-z]{3,}(?:\s[A-Z][a-z]{3,})?))\b/);
  const geo = geoM ? geoM[1] : null;

  // 1 · Burden weight — does the study quantify the problem (prevalence/incidence/mortality/DALYs/cost), ideally cited?
  const burdenNum = has(/\b(?:prevalence|incidence|mortality|morbidity|burden|dalys?|disability[- ]adjusted|deaths?|cases?|affect(?:s|ed|ing)?|cost(?:s|ing)?|economic)\b[^.]{0,80}?\d/i);
  const burdenLead = has(/\b(?:leading cause|major cause|most common|commonest|one of the (?:leading|commonest|most common)|among the (?:leading|commonest))\b/i);
  const burdenCited = burdenNum && has(/\b(?:prevalence|incidence|mortality|burden|dalys?|deaths?|affect)\b[^.]{0,120}?[\[(]\s*\d/i);
  const burden = burdenCited ? 90 : burdenNum && burdenLead ? 80 : burdenNum ? 65 : burdenLead ? 55
    : has(/\b(?:common|widespread|significant (?:public )?health|important (?:public )?health|unmet (?:clinical )?need|public health (?:problem|concern|priority))\b/i) ? 45 : 25;
  const burdenStated = burdenNum || burdenLead;

  // 2 · Trend — is the problem described as rising or falling?
  const rising = has(/\b(?:rising|increasing(?:ly)?|growing|escalat|surg(?:e|ing)|epidemic|pandemic|on the rise|more (?:common|prevalent)|climbing|doubl(?:ed|ing))\b/i);
  const falling = has(/\b(?:declining|decreasing|falling|reduc(?:ed|ing) (?:incidence|prevalence|burden|mortality))\b/i);
  const trend = rising ? 80 : falling ? 42 : 55;

  // 3 · Research gap / neglect — does the study articulate an under-researched gap it addresses?
  const gap = count(/\b(?:few (?:studies|trials)|no (?:studies|trials|rct|randomi)|little (?:is )?known|limited (?:evidence|data)|scarce|paucity|remains? (?:unclear|unknown|uncertain|poorly understood)|under[- ]?(?:studied|researched|explored|investigated|recognised|recognized)|first (?:study|trial|to (?:examine|report|investigate|assess))|knowledge gap|evidence gap|not (?:well )?(?:established|studied|understood))\b/gi);
  const neglect = gap >= 3 ? 85 : gap === 2 ? 72 : gap === 1 ? 60 : 40;

  // 4 · Representativeness — how well is the sample described and how broad is it?
  const sex = has(/\b(?:both sexes|men and women|male and female|women|female)\b/i) && has(/\b(?:men|male)\b/i);
  const ageRange = has(/\baged?\b[^.]{0,40}?\d+\s*(?:to|–|-|and|±)\s*\d+/i) || has(/\bmean age\b/i) || has(/\bage range\b/i);
  const multi = has(/\b(?:multi[- ]?cent(?:re|er)|multicent|multinational|multiple (?:centres|centers|sites|countries)|\d+\s+(?:centres|centers|sites|countries|hospitals|clinics))\b/i);
  const geoNamed = has(/\b(?:low[- ]and[- ]middle[- ]income|lmics?|high[- ]income|rural|urban|nationwide|national|community[- ]based|population[- ]based|primary care)\b/i) || !!geo;
  const narrow = has(/\bsingle[- ](?:cent(?:re|er)|site|institution|hospital)\b/i) || has(/\bconvenience sampl/i);
  let repScore = 30 + (sex ? 18 : 0) + (ageRange ? 16 : 0) + (multi ? 20 : 0) + (geoNamed ? 16 : 0);
  if (narrow) repScore = Math.min(repScore, 55); repScore = Math.min(100, repScore);

  // 5 · Effect meaningfulness — MCID / absolute effect / NNT / patient-important outcome, not just statistical?
  const mcid = has(/\b(?:minimal(?:ly)? (?:clinically )?important (?:difference|change)|\bmcid\b|smallest worthwhile (?:effect|change|difference)|clinically (?:important|meaningful|relevant|worthwhile))\b/i);
  const absolute = has(/\b(?:absolute risk reduction|\barr\b|number needed to treat|\bnnt\b|number needed to harm|\bnnh\b|absolute (?:difference|benefit|effect|reduction))\b/i);
  const esize = has(/\b(?:cohen'?s d|effect size|standardi[sz]ed mean difference|\bsmd\b|hedges'? g|partial eta)\b/i);
  const patientImp = has(/\b(?:patient[- ]important|patient[- ]reported|patient[- ]centred|quality of life|\bqol\b|survival|function(?:al)? (?:outcome|status|recovery)|disability|return to (?:work|sport|play))\b/i);
  const surrogateOnly = has(/\bsurrogate (?:outcome|marker|end[- ]?point)\b/i) && !patientImp;
  let effScore = 35 + (mcid ? 22 : 0) + (absolute ? 20 : 0) + (esize ? 10 : 0) + (patientImp ? 15 : 0);
  if (surrogateOnly) effScore = Math.min(effScore, 50); effScore = Math.min(100, effScore);
  let level = 'Not stated', levelCls = '';
  if (has(/\b(?:large|substantial|marked|strong|clinically important) (?:effect|benefit|improvement|reduction|difference|increase)\b/i)) { level = 'Large'; levelCls = 'ok'; }
  else if (has(/\bmoderate (?:effect|benefit|improvement|reduction|difference|increase)\b/i)) { level = 'Moderate'; levelCls = 'ok'; }
  else if (has(/\b(?:small|modest|slight|minor) (?:effect|benefit|improvement|reduction|difference|increase)\b/i)) { level = 'Small'; levelCls = 'warn'; }
  else if (has(/\b(?:no (?:significant |clinically )?(?:effect|benefit|difference)|trivial|negligible|not (?:clinically )?(?:significant|meaningful|important))\b/i)) { level = 'Trivial / none'; levelCls = 'warn'; }
  else if (mcid || absolute) { level = 'Reported — see effect sizes'; }

  // 6 · Practicality / implementation
  const practBits = [[/\b(?:cost|cost[- ]effective|affordab|economic|budget[- ]impact)\b/i, 'cost'],
    [/\b(?:workforce|staff(?:ing)?|trained|training|personnel|specialist required)\b/i, 'workforce'],
    [/\b(?:feasib|implementation|implement(?:ed|ing)?|scalab|roll[- ]?out|real[- ]world|pragmatic|routine (?:care|practice|clinical))\b/i, 'implementation'],
    [/\b(?:adherence|complian|uptake|acceptab|tolerab)\b/i, 'adherence'],
    [/\b(?:safety|adverse events?|side effects?|harms?|contraindic)\b/i, 'safety'],
    [/\b(?:equipment|infrastructure|resource[- ]limited|low[- ]resource|access(?:ibility)?)\b/i, 'resources']];
  const practFound = practBits.filter(([re]) => has(re)).map(x => x[1]);
  const pract = Math.min(100, 30 + practFound.length * 14);

  const components = [
    { key: 'burden', label: 'Burden weight', score: burden, note: burdenStated ? 'The study quantifies the problem’s burden' + (burdenCited ? ', with a citation.' : '.') : 'No explicit burden figure found — magnitude is not verified here.', tell: 'How big the problem is — as the study states it; verify the real magnitude via GBD / WHO.' },
    { key: 'trend', label: 'Trend', score: trend, note: rising ? 'Framed as a rising / growing problem.' : falling ? 'Framed as a declining problem.' : 'No trend direction stated.', tell: 'Is the problem rising or falling.' },
    { key: 'neglect', label: 'Research gap', score: neglect, note: gap ? `${gap} gap / under-researched statement(s) found.` : 'No explicit knowledge-gap statement.', tell: 'High burden with little research is more valuable to study (neglect).' },
    { key: 'repr', label: 'Representativeness', score: repScore, note: ([sex && 'both sexes', ageRange && 'age range', multi && 'multi-centre', geoNamed && 'setting named', narrow && 'single-centre / convenience'].filter(Boolean).join(', ')) || 'population poorly described', tell: 'Does the sample match where the burden actually sits.' },
    { key: 'effect', label: 'Effect meaningfulness', score: effScore, note: ([mcid && 'MCID', absolute && 'absolute / NNT', esize && 'effect size', patientImp && 'patient-important outcome', surrogateOnly && 'surrogate only'].filter(Boolean).join(', ')) || 'no clinical-meaning anchor stated', tell: 'Is the effect a real-world difference, not only statistical.' },
    { key: 'pract', label: 'Practicality', score: pract, note: practFound.length ? 'Addresses: ' + practFound.join(', ') + '.' : 'Cost / feasibility / implementation not addressed.', tell: 'Could this be done in real settings.' },
  ];
  const R = Math.round(components.reduce((a, c) => a + c.score, 0) / components.length);
  const who = condition ? `People affected by ${condition}${geo ? ' (study set in ' + geo + ')' : ''}.` : 'Population not clearly identified from the text.';
  return { R, components, level, levelCls, who, condition, geo, burdenStated, burdenCited, kw };
}
function rvvi(doc, rep, dims, cv, levelKey) {
  const L = RV_LEVELS[levelKey] || RV_LEVELS.moderate;
  const byId = Object.fromEntries(rep.items.map(i => [i.id, i]));
  const dimScore = name => { const d = dims.find(x => x.name === name); return d && d.score != null ? d.score : rep.pct; };
  const presAvg = ids => { const app = ids.map(id => byId[id]).filter(i => i && i.applicable); return app.length ? Math.round(app.filter(i => i.present).length / app.length * 100) : null; };
  const sc = statChecks(doc); const ok = sc.filter(s => s[1] === 'ok').length, warn = sc.filter(s => s[1] === 'warn').length;
  const statScore = sc.length ? Math.round((ok + (sc.length - ok - warn) * 0.5) / sc.length * 100) : 60;
  const consistWarn = cv.consistency.filter(c => c.tone === 'warn').length;
  const consistScore = Math.max(0, 100 - consistWarn * 20 - (cv.claims.length ? 15 : 0));
  const nb = noveltyBrief(doc);
  const vals = { iv: dimScore('Internal validity'), stat: statScore, report: rep.pct, transp: dimScore('Reproducibility & transparency'),
    outcome: presAvg(['primary', 'ci', 'effect']) ?? 50, interp: Math.max(0, (byId.limits?.present ? 100 : 40) - cv.claims.length * 15),
    novelty: nb.aim ? (nb.novelty.length ? 75 : 60) : 40, consist: consistScore };
  const domains = Q_DOMAINS.map(([label, wt, key]) => ({ label, wt, score: Math.min(100, Math.max(0, Math.round(vals[key] ?? rep.pct))) }));
  let Q = Math.round(domains.reduce((a, d) => a + d.score * d.wt, 0) / 100);
  Q = Math.min(100, Math.max(0, Math.round(Q * L.factor)));
  // Gates & caps (Framework §14), by strictness level.
  const t = doc.fullText;
  const human = /\b(patients|participants|subjects|human|adults|children|volunteers|women|men)\b/i.test(t) && !/\b(in vitro|animal|murine|\bmice\b|\brat(s)?\b)\b/i.test(t);
  const gates = [];
  if (doc.retracted) gates.push({ text: 'This work is marked as RETRACTED — score withheld.', cap: 0 });
  if (human && !byId.ethics?.present) gates.push({ text: 'Human research with no ethics-approval statement found.', cap: 49 });
  if (L.strictGates) {
    if (!byId.primary?.present) gates.push({ text: 'No clearly pre-specified primary outcome found.', cap: 59 });
    if (doc.sections.length === 1 && /abstract|summary/i.test(doc.sections[0].title)) gates.push({ text: 'Only the abstract was available — the result is provisional.', provisional: true });
    if (cv.claims.length) gates.push({ text: 'Strong conclusion wording detected — check it against the primary result (possible over-claim).', note: true });
  }
  const retracted = gates.some(g => g.cap === 0);
  let Qadj = Q; for (const g of gates) if (typeof g.cap === 'number' && g.cap > 0) Qadj = Math.min(Qadj, g.cap);
  const provisional = gates.some(g => g.provisional);
  const band = Qadj >= 90 ? ['Exemplary', 'ok'] : Qadj >= 80 ? ['High confidence', 'ok'] : Qadj >= 70 ? ['Acceptable', ''] : Qadj >= 60 ? ['Borderline', 'warn'] : Qadj >= 40 ? ['Weak', 'warn'] : ['Unreliable', 'warn'];
  const iv = domains[0].score;
  const noCapGate = !gates.some(g => typeof g.cap === 'number' && g.cap >= 0);
  let badge = null;
  if (!retracted && noCapGate && Qadj >= L.gold && iv >= (levelKey === 'hard' ? 80 : 70) && rep.pct >= (levelKey === 'hard' ? 90 : 80)) badge = 'Gold';
  else if (!retracted && noCapGate && Qadj >= L.silver) badge = 'Silver';
  const applic = rep.items.filter(i => i.applicable);
  const confidence = { verified: applic.filter(i => i.present && i.evidence).length, notFound: applic.filter(i => !i.present).length, total: applic.length };
  // Relevance & impact (§22): bounded, text-derived. RVVI = Qadj × (0.85 + 0.15·R/100) — relevance can lower the headline
  // by up to 15% but never raise it above Qadj, and never rescues a weak study (a paper under Q 50 cannot exceed 59, §24).
  const rel = relevance(doc, rep, dims); const R = rel.R;
  let rvviNum = retracted ? null : Math.round(Qadj * (0.85 + 0.15 * R / 100));
  if (rvviNum != null && Qadj < 50) rvviNum = Math.min(rvviNum, 59);
  return { L, levelKey, Q, Qadj: retracted ? null : Qadj, domains, gates, band, badge, provisional, confidence, retracted, mislabel: mislabelledDesign(doc), rel, R, rvvi: rvviNum };
}

// ---------- Validation visuals (§33): domain radar, reporting heat map, risk-of-bias traffic lights, forest ----------
const svgEl = html => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
const vcol = (n, f) => { const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); return v || f; };
// Donut chart (reference audit §7.4 etc.): segments = [{label, value, color}].
function donutSVG(segments) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1; const R = 54, r = 32, cx = 64, cy = 64; let a0 = -Math.PI / 2; const parts = [];
  const mut = vcol('--muted', '#888');
  if (!segments.some(s => s.value)) parts.push(`<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${mut}44" stroke-width="${R - r}"/>`);
  segments.forEach(s => { if (!s.value) return; const a1 = a0 + s.value / total * 2 * Math.PI; const big = a1 - a0 > Math.PI ? 1 : 0;
    const p = (ang, rad) => [(cx + Math.cos(ang) * rad).toFixed(2), (cy + Math.sin(ang) * rad).toFixed(2)];
    const [x0, y0] = p(a0, R), [x1, y1] = p(a1, R), [x2, y2] = p(a1, r), [x3, y3] = p(a0, r);
    parts.push(`<path d="M${x0},${y0} A${R},${R} 0 ${big} 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 ${big} 0 ${x3},${y3} Z" fill="${s.color}"><title>${s.label}: ${s.value}</title></path>`); a0 = a1; });
  parts.push(`<text x="${cx}" y="${cy - 2}" font-size="20" font-weight="800" text-anchor="middle" fill="var(--text)">${total}</text><text x="${cx}" y="${cy + 14}" font-size="9" text-anchor="middle" fill="${mut}">checked</text>`);
  return svgEl(`<svg viewBox="0 0 128 128" width="128" height="128" role="img" aria-label="Reference audit donut">${parts.join('')}</svg>`);
}
function radarSVG(domains) {
  const n = domains.length, cx = 170, cy = 165, R = 120;
  const accent = vcol('--accent', '#e0563f'), mut = vcol('--muted', '#888');
  const pt = (i, r) => { const a = -Math.PI / 2 + i / n * 2 * Math.PI; return [(cx + Math.cos(a) * r).toFixed(1), (cy + Math.sin(a) * r).toFixed(1)]; };
  const rings = [25, 50, 75, 100].map(v => `<polygon points="${domains.map((_, i) => pt(i, R * v / 100).join(',')).join(' ')}" fill="none" stroke="rgba(127,127,127,.22)"/>`).join('');
  const spokes = domains.map((_, i) => { const [x, y] = pt(i, R); return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="rgba(127,127,127,.18)"/>`; }).join('');
  const poly = `<polygon points="${domains.map((d, i) => pt(i, R * d.score / 100).join(',')).join(' ')}" fill="${accent}33" stroke="${accent}" stroke-width="2"/>`;
  const dots = domains.map((d, i) => { const [x, y] = pt(i, R * d.score / 100); return `<circle cx="${x}" cy="${y}" r="3" fill="${accent}"/>`; }).join('');
  const labels = domains.map((d, i) => { const [x, y] = pt(i, R + 18); const w = d.label.split(/[ &]/)[0]; return `<text x="${x}" y="${y}" font-size="10" text-anchor="middle" dominant-baseline="middle" fill="${mut}">${w} ${d.score}</text>`; }).join('');
  return svgEl(`<svg viewBox="0 0 340 330" width="100%" style="max-width:360px;display:block;margin:auto" role="img" aria-label="Domain radar">${rings}${spokes}${poly}${dots}${labels}</svg>`);
}
function heatmapSVG(rep) {
  const items = rep.items.filter(i => i.applicable); const cols = 4, cell = 80, gap = 6, rows = Math.ceil(items.length / cols);
  const ok = vcol('--ok', '#2ea043'), bad = vcol('--bad', '#e5484d'), amber = '#d9a400';
  const W = cols * (cell + gap), H = rows * 46;
  const cells = items.map((it, k) => { const x = (k % cols) * (cell + gap), y = Math.floor(k / cols) * 46; const c = it.present ? (it.evidence ? ok : amber) : bad;
    return `<g><rect x="${x}" y="${y}" width="${cell}" height="40" rx="6" fill="${c}22" stroke="${c}"/><text x="${x + cell / 2}" y="${y + 17}" font-size="9" text-anchor="middle" fill="var(--text)">${it.label.split(' ').slice(0, 2).join(' ')}</text><text x="${x + cell / 2}" y="${y + 30}" font-size="8" text-anchor="middle" fill="${c}">${it.present ? (it.evidence ? 'found' : 'partial') : 'missing'}</text></g>`; }).join('');
  return svgEl(`<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" role="img" aria-label="Reporting heat map">${cells}</svg>`);
}
function trafficSVG(rep) {
  const byId = Object.fromEntries(rep.items.map(i => [i.id, i]));
  const DOM = [['Randomisation', 'random'], ['Blinding', 'blind'], ['Participant flow', 'flow'], ['Primary outcome', 'primary'], ['Sample size', 'ssize'], ['Selective reporting', 'reg']];
  const ok = vcol('--ok', '#2ea043'), bad = vcol('--bad', '#e5484d'); const rows = DOM.filter(([, id]) => byId[id] && byId[id].applicable);
  if (!rows.length) return null;
  const H = rows.length * 30 + 10;
  const g = rows.map(([label, id], i) => { const it = byId[id]; const c = it.present ? ok : bad; const y = 10 + i * 30; return `<circle cx="16" cy="${y}" r="9" fill="${c}"/><text x="34" y="${y + 4}" font-size="12" fill="var(--text)">${label}</text><text x="250" y="${y + 4}" font-size="11" fill="${c}">${it.present ? 'low concern' : 'not reported'}</text>`; }).join('');
  return svgEl(`<svg viewBox="0 0 340 ${H}" width="100%" style="max-width:360px" role="img" aria-label="Risk-of-bias traffic lights">${g}</svg>`);
}
function visualsCard(doc, rep, RV) {
  const card = h('div', { class: 'card' }, h('h3', {}, 'Validation visuals'),
    h('p', { class: 'meta' }, 'A visual summary — the quality domains as a radar, the reporting items as a heat map, and the bias-relevant items as traffic lights. Rendered from the same scored data.'),
    h('div', { class: 'visgrid' },
      h('div', {}, h('div', { class: 'meta' }, 'Quality domain radar'), radarSVG(RV.domains)),
      h('div', {}, h('div', { class: 'meta' }, 'Reporting heat map'), heatmapSVG(rep))),
    (() => { const tr = trafficSVG(rep); return tr ? h('div', {}, h('div', { class: 'meta', style: 'margin-top:8px' }, 'Risk-of-bias relevant items'), tr) : null; })());
  // Recomputed forest plot, if effect+CI pairs are present (appended async to keep render fast).
  const rows = [];
  for (const m of doc.fullText.matchAll(/\b(?:OR|HR|RR|odds ratio|hazard ratio|risk ratio|relative risk|mean difference|\bMD\b)\b[^.\d-]{0,8}(-?\d+(?:\.\d+)?)\s*\(?\s*95\s*%?\s*(?:CI|confidence interval)[^\d-]{0,6}(-?\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(-?\d+(?:\.\d+)?)/gi)) { const est = +m[1], lo = +m[2], hi = +m[3]; if ([est, lo, hi].every(Number.isFinite) && lo <= hi) rows.push({ label: 'Effect ' + (rows.length + 1), est, lo, hi }); }
  if (rows.length) { const log = rows.some(r => r.est > 0 && r.lo > 0 && /ratio|OR|HR|RR/i.test(doc.fullText));
    import('./statviz.js').then(V => { try { const c = V.forestPlot(rows.slice(0, 12), { log, measure: 'Reported effect', nullValue: log ? 1 : 0, title: 'Reported effects (as published)' }); card.append(h('div', {}, h('div', { class: 'meta', style: 'margin-top:8px' }, 'Reported effects'), c, h('p', { class: 'meta' }, 'Each effect exactly as the paper reports it; measures may differ, compare like with like.'))); } catch {} }).catch(() => {}); }
  return card;
}

// ---------- Full guideline item-level checklists (§6) ----------
const GUIDELINE_ITEMS = {
  'Randomised controlled trial': { name: 'CONSORT 2010', url: 'https://www.equator-network.org/reporting-guidelines/consort/', items: [
    ['1', 'Title/abstract identify a randomised trial', /randomi[sz]ed.{0,25}trial|\bRCT\b/i],
    ['2', 'Scientific background & objectives', /(background|rationale|objective|aim|hypothesis)/i],
    ['3', 'Trial design (parallel/factorial, allocation ratio)', /parallel|factorial|crossover|cluster|allocation ratio|superiority|non-inferiority|1\s*:\s*1/i],
    ['4', 'Eligibility criteria & settings', /(inclusion|exclusion|eligib|setting|centre|center|recruit)/i],
    ['5', 'Interventions, replicable (TIDieR)', /intervention|dose|frequency|protocol|administered|session|usual care/i],
    ['6', 'Pre-specified primary & secondary outcomes', /primary (outcome|endpoint|end point)/i],
    ['7', 'Sample size determination', /sample[- ]size|power (analysis|calculation)|powered to detect/i],
    ['8', 'Randomisation — sequence generation', /sequence (generation|was generated)|computer-generated|random (number|sequence)|block|stratified|minimisation/i],
    ['9', 'Allocation concealment mechanism', /allocation concealment|sealed|opaque|central(ised)? (allocation|randomisation)|pharmacy-controlled/i],
    ['10', 'Implementation (who enrolled/assigned)', /enrolled participants|assigned participants|generated the (allocation|sequence)|who (enrolled|assigned)/i],
    ['11', 'Blinding (who was blinded)', /double-?blind|single-?blind|blinded|mask(ed|ing)|placebo-controlled|open-?label/i],
    ['12', 'Statistical methods', /statistic|analys|regression|t-test|ANOVA|mixed[- ]model|intention-to-treat/i],
    ['13', 'Participant flow (CONSORT diagram)', /flow (diagram|chart)|CONSORT (diagram|flow)|assessed for eligibility|lost to follow/i],
    ['14', 'Baseline data (table)', /baseline (characteristics|table|data)|table 1/i],
    ['15', 'Numbers analysed (ITT/per-protocol)', /intention-to-treat|\bITT\b|per-protocol|were analysed/i],
    ['16', 'Outcomes & estimation (effect + CI)', /confidence interval|\b95\s*%?\s*CI\b|effect size|hazard ratio|odds ratio|mean difference/i],
    ['17', 'Harms / adverse events', /adverse event|\bharm|side effect|safety|tolerab/i],
    ['18', 'Limitations', /limitation/i],
    ['19', 'Registration & protocol', /NCT\d|ISRCTN|registr|protocol (is )?available/i],
    ['20', 'Funding & role of funders', /fund|grant|sponsor|financial support/i],
  ] },
  'Observational study': { name: 'STROBE', url: 'https://www.equator-network.org/reporting-guidelines/strobe/', items: [
    ['1', 'Design in title/abstract', /cohort|case-control|cross-sectional|observational/i],
    ['2', 'Background / rationale', /background|rationale/i],
    ['3', 'Objectives / hypotheses', /objective|aim|hypothesis/i],
    ['4', 'Study design stated', /cohort|case-control|cross-sectional|prospective|retrospective|longitudinal/i],
    ['5', 'Setting, locations, dates', /setting|period|between \d{4}|recruit|dates|enrol/i],
    ['6', 'Eligibility / participants', /inclusion|exclusion|eligib|participants were|cases were|controls were/i],
    ['7', 'Variables (outcome, exposure, confounders)', /exposure|outcome|confounder|covariate|predictor|variable/i],
    ['8', 'Data sources / measurement', /measured|assessed|data (were|source)|questionnaire|medical record|register/i],
    ['9', 'Bias — efforts to address', /\bbias|confound|selection/i],
    ['10', 'Study size justification', /sample[- ]size|power|study size/i],
    ['11', 'Quantitative variables handling', /categori[sz]ed|continuous|quartile|tertile|cut-?off|per unit/i],
    ['12', 'Statistical methods', /regression|logistic|\bcox\b|adjusted|model|statistic/i],
    ['13', 'Confounding adjustment', /adjust(ed|ment)|multivariable|covariate|propensity|\bDAG\b|E-value/i],
    ['14', 'Missing data handling', /missing data|imputation|complete[- ]case/i],
    ['15', 'Participants (numbers, flow)', /flow|participants were|lost to follow|excluded|eligible/i],
    ['16', 'Descriptive / outcome data', /table 1|baseline|characteristics|\bmean\b|median|prevalence|incidence/i],
    ['17', 'Main results (estimates + CI)', /confidence interval|\b95\s*%?\s*CI\b|odds ratio|hazard ratio|risk ratio/i],
    ['18', 'Limitations (bias direction/size)', /limitation/i],
    ['19', 'Generalisability', /generali[sz]|external validity|applicab/i],
    ['20', 'Funding', /fund|grant|support/i],
  ] },
  'Systematic review / meta-analysis': { name: 'PRISMA 2020', url: 'https://www.equator-network.org/reporting-guidelines/prisma-2020/', items: [
    ['1', 'Title identifies SR/MA', /systematic review|meta-?analysis/i],
    ['2', 'Structured abstract', /abstract/i],
    ['3', 'Rationale', /rationale|background/i],
    ['4', 'Objectives (PICO)', /objective|\bPICO\b|population.{0,40}intervention/i],
    ['5', 'Eligibility criteria', /inclusion|exclusion|eligib/i],
    ['6', 'Information sources (databases)', /PubMed|MEDLINE|Embase|Cochrane|CINAHL|Scopus|Web of Science|databases?/i],
    ['7', 'Full search strategy', /search (strategy|string|terms)|search was (conducted|performed)|search equation/i],
    ['8', 'Selection process', /screened|two reviewers|independently|title and abstract|full-?text/i],
    ['9', 'Data collection process', /data (were )?extract|extraction (form|sheet)/i],
    ['10', 'Risk-of-bias assessment', /risk of bias|\bRoB\b|ROBINS|quality assessment|Newcastle|Cochrane tool|AMSTAR/i],
    ['11', 'Effect measures', /odds ratio|risk ratio|mean difference|standardi[sz]ed mean|hazard ratio|effect measure/i],
    ['12', 'Synthesis methods', /random-?effects|fixed-?effect|meta-?analys|pooled|heterogeneity|I2|I-squared|τ²/i],
    ['13', 'Study selection flow (PRISMA)', /PRISMA (flow|diagram)|flow diagram|records identified|studies included/i],
    ['14', 'Study characteristics', /characteristics of (the )?(included )?studies|table/i],
    ['15', 'Risk of bias across studies', /risk of bias (of|in|across)|funnel|publication bias|Egger/i],
    ['16', 'Results of syntheses (forest, CI)', /forest plot|confidence interval|pooled (estimate|effect)|\b95\s*%?\s*CI\b/i],
    ['17', 'Certainty (GRADE)', /GRADE|certainty of (the )?evidence|quality of evidence/i],
    ['18', 'Limitations', /limitation/i],
    ['19', 'Registration (PROSPERO)', /PROSPERO|CRD\d|registr|protocol/i],
    ['20', 'Funding', /fund|grant|support/i],
  ] },
};
// ---------- Risk-of-bias tool, per design (§7) with traffic-light domains ----------
const ROB_TOOLS = {
  'Randomised controlled trial': { name: 'Cochrane RoB 2', url: 'https://www.riskofbias.info/welcome/rob-2-0-tool', domains: [
    ['Randomisation process', b => (b.random && b.conceal) ? 'low' : b.random ? 'some' : 'high'],
    ['Deviations from intended intervention', b => (b.blind || b.itt) ? 'low' : 'some'],
    ['Missing outcome data', b => (b.flow || b.itt) ? 'low' : 'some'],
    ['Measurement of the outcome', b => (b.blind || b.objective) ? 'low' : 'some'],
    ['Selection of the reported result', b => b.reg ? 'low' : 'some'],
  ] },
  'Observational study': { name: 'ROBINS-I', url: 'https://www.riskofbias.info/welcome/home/current-version-of-robins-i', domains: [
    ['Confounding', b => b.confound ? 'low' : 'some'],
    ['Selection of participants', b => b.flow ? 'low' : 'some'],
    ['Classification of exposures', b => b.measure ? 'low' : 'some'],
    ['Deviations from intended exposure', b => 'some'],
    ['Missing data', b => b.missing ? 'low' : 'some'],
    ['Measurement of outcomes', b => (b.blind || b.objective || b.measure) ? 'low' : 'some'],
    ['Selection of the reported result', b => b.reg ? 'low' : 'some'],
  ] },
  'Diagnostic accuracy study': { name: 'QUADAS-2', url: 'https://www.bristol.ac.uk/population-health-sciences/projects/quadas/quadas-2/', domains: [
    ['Patient selection', b => b.flow ? 'low' : 'some'],
    ['Index test', b => b.blind ? 'low' : 'some'],
    ['Reference standard', b => b.measure ? 'low' : 'some'],
    ['Flow and timing', b => b.flow ? 'low' : 'some'],
  ] },
};
function robCard(doc, rep) {
  const T = ROB_TOOLS[rep.guidelines.type]; if (!T) return null;
  const t = doc.fullText;
  const b = {
    random: /\brandomi[sz]ed|randomly (assigned|allocated)|random (sequence|allocation)\b/i.test(t),
    conceal: /allocation concealment|sealed|opaque|central(ised)? (allocation|randomisation)|pharmacy-controlled/i.test(t),
    blind: /double-?blind|single-?blind|blinded|mask(ed|ing)|placebo-controlled/i.test(t),
    itt: /intention-to-treat|\bITT\b|per-protocol/i.test(t),
    flow: /flow (diagram|chart)|lost to follow|attrition|assessed for eligibility|excluded \d|participants were/i.test(t),
    objective: /\b(mortality|death|laboratory|imaging|objective (outcome|measure)|device-measured|accelerometer)\b/i.test(t),
    reg: /NCT\d|ISRCTN|PROSPERO|CRD\d|registr/i.test(t),
    confound: /adjust(ed|ment)|multivariable|covariate|propensity|\bDAG\b|confounder/i.test(t),
    measure: /validated|reliability|\bICC\b|kappa|measured using|calibrat/i.test(t),
    missing: /missing data|imputation|complete[- ]case/i.test(t),
  };
  const col = { low: vcol('--ok', '#2ea043'), some: '#d9a400', high: vcol('--bad', '#e5484d') };
  const lab = { low: 'Low concern', some: 'Some concerns', high: 'High risk' };
  const ratings = T.domains.map(([name, fn]) => ({ name, r: fn(b) }));
  const overall = ratings.some(x => x.r === 'high') ? 'high' : ratings.some(x => x.r === 'some') ? 'some' : 'low';
  const H = ratings.length * 30 + 44;
  const svg = `<svg viewBox="0 0 360 ${H}" width="100%" style="max-width:380px" role="img" aria-label="Risk of bias">` +
    ratings.map((x, i) => { const y = 14 + i * 30; return `<circle cx="16" cy="${y}" r="9" fill="${col[x.r]}"/><text x="34" y="${y + 4}" font-size="12" fill="var(--text)">${x.name}</text><text x="250" y="${y + 4}" font-size="11" fill="${col[x.r]}">${lab[x.r]}</text>`; }).join('') +
    `<circle cx="16" cy="${14 + ratings.length * 30}" r="10" fill="${col[overall]}"/><text x="34" y="${18 + ratings.length * 30}" font-size="13" font-weight="700" fill="var(--text)">Overall: ${lab[overall]}</text></svg>`;
  return h('div', { class: 'card' }, h('h3', {}, `Risk of bias — ${T.name}`),
    h('p', { class: 'meta' }, 'A heuristic domain rating inferred from the reported methods — a first pass, not a substitute for a trained assessor using the full tool. ', h('a', { class: 'linkbtn', href: T.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the tool ↗')),
    svgEl(svg));
}

// ---------- Sports & S&C pack: Sports Context Vector + Fit Finder (§24) ----------
const SCV_DIMS = [
  ['Sport & demands', /\b(football|soccer|basketball|rugby|tennis|running|sprint|cycling|swim|row(ing)?|athletic|handball|volleyball|hockey|cricket|baseball|boxing|wrestl|judo|weightlifting|powerlifting|crossfit|endurance|team sport)\b/i],
  ['Competition level', /\b(elite|professional|sub-elite|collegiate|college|amateur|recreational|youth|junior|masters|\bpara\b|national|international|division)\b/i],
  ['Age & sex reporting', /\b(aged?\s*\d|years? old|\bmale\b|\bfemale\b|\bmen\b|\bwomen\b|boys|girls|sex|maturation|SAGER)\b/i],
  ['Body region / tissue', /\b(hamstring|quadriceps|\bACL\b|knee|ankle|shoulder|\bhip\b|groin|calf|achilles|tendon|ligament|muscle|bone|cartilage|lumbar|spine|rotator cuff)\b/i],
  ['Injury / illness definition', /\b(time-?loss|medical attention|injury definition|IOC consensus|recurren|severity|incidence of injur)\b/i],
  ['Exposure / load', /\b(per 1000 ?(athlete[- ])?hours|exposure|session[- ]?RPE|\bGPS\b|training load|workload|acute.?chronic|\bACWR\b|minutes played|match exposure)\b/i],
  ['Environment', /\b(altitude|\bheat\b|humidity|\bcold\b|surface|artificial turf|indoor|outdoor|travel|climate)\b/i],
  ['Equipment / technology', /\b(footwear|\bshoe|wearable|orthotic|insole|GPS unit|accelerometer|inertial)\b/i],
  ['Intervention detail (FITT/CERT)', /\b(frequency.{0,20}intensity|\bFITT\b|sets?\s*(and|x|×)\s*rep|progression|supervised|\bCERT\b|return-to-sport criteria|periodi[sz])\b/i],
  ['Outcomes & measurement noise', /\b(smallest worthwhile change|\bSWC\b|typical error|minimal (clinically )?important difference|\bMCID\b|reliability|\bICC\b|performance test|\bPROM\b)\b/i],
  ['Design realities (clustering/N-of-1)', /\b(single-case|N-of-1|crossover|repeated measures|cluster(ed)? by team|magnitude-based)\b/i],
  ['Ecological validity', /\b(field (test|setting|based)|\bmatch\b|competition|season-long|lab(oratory)? (test|setting)|transfer to (sport|competition|performance))\b/i],
];
function isSports(doc) { const t = doc.fullText; return /\b(athlet|sport|player|footballer|runner|cyclist|swimmer|rugby|soccer|basketball|strength and conditioning|S&C|injury (prevention|surveillance|incidence)|return to (sport|play)|exercise (training|intervention)|physiotherap|rehabilitation)\b/i.test(t) && /\b(hamstring|ACL|injury|training|exercise|performance|athlete|sport|player)\b/i.test(t); }
function sportsContext(doc) { const rows = SCV_DIMS.map(([name, re]) => ({ name, reported: re.test(doc.fullText) })); return { rows, score: Math.round(rows.filter(r => r.reported).length / rows.length * 100) }; }
function sportsCard(doc) {
  if (!isSports(doc)) return null;
  const scv = sportsContext(doc);
  const chips = h('div', { class: 'chips' }, ...scv.rows.map(r => h('span', { class: 'chip ' + (r.reported ? 'ok' : 'warn') }, (r.reported ? '✓ ' : '✗ ') + r.name)));
  // Fit Finder
  const FIT = [['Injury / tissue', 25, 'injury'], ['Sport & demands', 20, 'sport'], ['Level', 15, 'level'], ['Age & sex', 15, 'agesex'], ['Environment', 10, 'env'], ['Intervention feasibility', 10, 'interv'], ['Outcome relevance', 5, 'outcome']];
  const SPORTS = ['', 'Football/Soccer', 'Basketball', 'Rugby', 'Running/Athletics', 'Tennis', 'Cycling', 'Swimming', 'Cricket', 'Hockey', 'Volleyball', 'Weightlifting/Powerlifting', 'Combat sports', 'Other'];
  const LEVELS = ['', 'Elite/Professional', 'Collegiate/Sub-elite', 'Amateur/Recreational', 'Youth/Junior', 'Masters', 'Para'];
  const REGIONS = ['', 'Hamstring', 'ACL/Knee', 'Ankle', 'Shoulder', 'Hip/Groin', 'Calf/Achilles', 'Spine/Lumbar', 'Tendon (general)', 'General/other'];
  const ENVS = ['', 'Indoor', 'Outdoor', 'Heat/Humidity', 'Altitude', 'Cold', 'Any'];
  const sel = (opts) => h('select', { class: 'btn small ghost' }, ...opts.map(o => h('option', { value: o }, o || '—')));
  const inSport = sel(SPORTS), inLevel = sel(LEVELS), inSex = sel(['', 'Male', 'Female', 'Mixed']), inAge = sel(['', 'Youth', 'Adult', 'Masters']), inRegion = sel(REGIONS), inEnv = sel(ENVS);
  const out = h('div', {});
  const compute = () => {
    const t = doc.fullText.toLowerCase(); const has = w => w && t.includes(String(w).toLowerCase().split('/')[0].toLowerCase());
    const score = { injury: inRegion.value ? (has(inRegion.value) ? 1 : /\b(injury|tendon|muscle|ligament)\b/i.test(t) ? 0.5 : 0) : 0.5,
      sport: inSport.value ? (has(inSport.value) ? 1 : /\b(sport|athlet|player)\b/i.test(t) ? 0.4 : 0) : 0.5,
      level: inLevel.value ? (has(inLevel.value) ? 1 : 0.4) : 0.5,
      agesex: (inSex.value || inAge.value) ? ((has(inSex.value) || has(inAge.value)) ? 1 : 0.4) : 0.5,
      env: inEnv.value && inEnv.value !== 'Any' ? (has(inEnv.value) ? 1 : 0.3) : 0.6,
      interv: /\b(exercise|training|intervention|programme|program|rehab)\b/i.test(t) ? 0.8 : 0.4,
      outcome: /\b(performance|injury|return to|strength|power|incidence)\b/i.test(t) ? 0.8 : 0.5 };
    const fit = Math.round(FIT.reduce((a, [, w, k]) => a + w * (score[k] ?? 0.5), 0));
    const label = fit >= 75 ? ['Direct', 'ok'] : fit >= 50 ? ['Transferable with caution', ''] : fit >= 25 ? ['Indirect', 'warn'] : ['Not applicable', 'warn'];
    out.replaceChildren(h('div', { class: 'readyscore' }, h('div', { class: 'readybig ' + label[1] }, `${fit}%`), h('div', {}, h('b', {}, 'Fit: ' + label[0]), h('div', { class: 'meta' }, 'How well this study applies to the athlete/context you entered.'))),
      h('div', { class: 'chips' }, ...FIT.map(([name, w, k]) => h('span', { class: 'chip' }, `${name} ${Math.round((score[k] ?? 0.5) * 100)}%`))),
      h('p', { class: 'meta' }, 'Deterministic: the same context always gives the same fit. A low fit does not mean a bad study — only that it may not transfer to your setting.'));
  };
  return h('div', { class: 'card' }, h('h3', {}, 'Sports & S&C context'),
    h('p', { class: 'meta' }, `Sports Context Vector — which of the dimensions that change how a sports study is interpreted are reported (${scv.score}% reported).`),
    chips,
    h('details', { class: 'gitem', style: 'margin-top:10px' }, h('summary', {}, h('b', {}, 'Fit Finder'), h('span', { class: 'meta' }, ' — does this study apply to your athlete? (click to open)')),
      h('p', { class: 'meta' }, 'Enter the context in front of you; the fit is computed against what this paper studied.'),
      h('div', { class: 'labvars' },
        h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Sport'), inSport), h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Level'), inLevel),
        h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Sex'), inSex), h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Age'), inAge),
        h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Injury / region'), inRegion), h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Environment'), inEnv)),
      h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: compute }, 'Compute fit')), out));
}

function guidelineItemsCard(doc, rep) {
  const G = GUIDELINE_ITEMS[rep.guidelines.type];
  if (!G) return null;
  const sents = splitSentences(doc.fullText);
  const evFor = re => { const s = sents.find(t => re.test(t)); return s ? s.trim().slice(0, 150) : ''; };
  const rows = G.items.map(([num, label, re]) => { const present = re.test(doc.fullText); return { num, label, present, evidence: present ? evFor(re) : '' }; });
  const found = rows.filter(r => r.present).length;
  const pct = Math.round(found / rows.length * 100);
  return h('details', { class: 'card gitem' }, h('summary', {}, h('b', {}, `${G.name} item-level compliance`), h('span', { class: 'meta' }, ` — ${found}/${rows.length} items (${pct}%) · click to expand`)),
    h('p', { class: 'meta' }, `Each ${G.name} item checked against the study's own text. `, h('a', { class: 'linkbtn', href: G.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the guideline ↗')),
    h('table', { class: 'stattable valcheck' }, h('thead', {}, h('tr', {}, h('th', {}, 'Item'), h('th', {}, ''), h('th', {}, 'Evidence'))),
      h('tbody', {}, ...rows.map(r => h('tr', {}, h('td', {}, h('b', {}, r.num + '. '), r.label), h('td', {}, h('span', { class: 'chip ' + (r.present ? 'ok' : 'warn') }, r.present ? 'Reported' : 'Not found')), h('td', {}, r.evidence ? h('span', { class: 'ev' }, '“' + r.evidence + '…”') : h('span', { class: 'meta' }, '—')))))));
}

function keyNumbersCard(doc) {
  const k = keyNumbers(doc);
  const total = k.effects.length + k.cis.length + k.pvals.length + k.ns.length + k.reliab.length;
  const group = (label, arr) => arr.length ? h('div', { class: 'knum-group' }, h('div', { class: 'meta' }, label), h('div', { class: 'chips' }, ...arr.map(x => h('span', { class: 'chip' }, x)))) : null;
  return h('div', { class: 'card' }, h('h3', {}, 'Key reported numbers'),
    h('p', { class: 'meta' }, total ? 'Every statistic the study reports, pulled straight from the text so you can scan them and check them against the tables.' : 'No reported statistics were detected in the text.'),
    group('Effect estimates', k.effects), group('Confidence intervals', k.cis), group('p-values', k.pvals), group('Sample sizes', k.ns), group('Reliability / validity (alpha, KMO, ICC, kappa, r)', k.reliab));
}

// ---------- Determinism & fingerprint (§21) ----------
const RUBRIC_VERSION = 'RV-1.0';
const SNAPSHOT_ID = '2026-12-13'; // date the guideline item lists, RoB mappings, gates and checks were last fixed
async function sha256Hex(str) { try { const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)); return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); } catch { return ''; } }
const paperIdentity = doc => ((doc.title || '').toLowerCase().replace(/\W+/g, ' ').trim().slice(0, 80)) || 'untitled';
function reproCard(doc, RV) {
  const card = h('div', { class: 'card' });
  const certBox = h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Computing the paper fingerprint…');
  const histBox = h('div', {});
  const row = (k, v) => h('tr', {}, h('td', {}, h('b', {}, k)), h('td', {}, String(v)));
  card.replaceChildren(h('h3', {}, 'Reproducibility certificate'),
    h('p', { class: 'meta' }, 'The Validity Index is computed by deterministic code from the study’s own text — the same text always gives the same score, for anyone. The AI commentary (section briefs, two-engine judgement, Talk) is separate, labelled, and never changes the score.'),
    certBox, histBox);
  (async () => {
    const fp = await sha256Hex(doc.fullText.replace(/\s+/g, ' ').trim());
    if (!fp) { certBox.replaceChildren(h('span', { class: 'meta warn' }, 'Fingerprint unavailable in this browser (needs a secure context).')); return; }
    const short = fp.slice(0, 16);
    doc._cert = { fp: short, rubric: RUBRIC_VERSION, snapshot: SNAPSHOT_ID, q: RV.retracted ? null : RV.Qadj, level: RV.L.name, r: RV.R, rvvi: RV.rvvi };
    certBox.replaceChildren(h('table', { class: 'stattable' }, h('tbody', {},
      row('Paper fingerprint (SHA-256)', short + '…'), row('Rubric version', RUBRIC_VERSION), row('Evidence snapshot', SNAPSHOT_ID),
      row('Scoring method', 'Deterministic code (AI excluded from the score)'), row('Strictness level', RV.L.name),
      row('Validity Index (Q)', RV.retracted ? 'withheld (retracted)' : RV.Qadj),
      row('Relevance (R)', `${RV.R}/100 (${RV.rel.level})`),
      row('Relevance-adjusted (RVVI)', RV.rvvi == null ? 'withheld (retracted)' : RV.rvvi))));
    // Change log — compare with the last check of the same paper on this device.
    const identity = paperIdentity(doc); let H = {}; try { H = JSON.parse(localStorage.getItem('evd:rvhist') || '{}'); } catch {}
    const arr = Array.isArray(H[identity]) ? H[identity] : []; const last = arr[arr.length - 1]; const today = new Date().toISOString().slice(0, 10);
    if (last && last.fp !== fp) histBox.replaceChildren(h('div', { class: 'note' }, `⚠ The text changed since the last check (${last.at}). Score moved ${last.q == null ? 'withheld' : last.q} → ${RV.retracted ? 'withheld' : RV.Qadj}.`));
    else if (last && last.fp === fp) histBox.replaceChildren(h('div', { class: 'meta' }, `Unchanged since ${last.at} — identical fingerprint, identical score.`));
    if (!last || last.fp !== fp || last.at !== today) { arr.push({ fp, q: RV.retracted ? null : RV.Qadj, r: RV.R, rvvi: RV.rvvi, level: RV.levelKey, at: today }); H[identity] = arr.slice(-12); try { localStorage.setItem('evd:rvhist', JSON.stringify(H)); } catch {} }
    if (arr.length > 1) histBox.append(h('details', { class: 'gitem', style: 'margin-top:8px' }, h('summary', {}, h('b', {}, `Score history (${arr.length})`)),
      h('ul', { class: 'gaplist' }, ...arr.slice().reverse().map(e => h('li', {}, `${e.at}: Q ${e.q == null ? 'withheld' : e.q} · ${(RV_LEVELS[e.level] || {}).name || e.level} level · ${e.fp.slice(0, 10)}…`)))));
    histBox.append(h('p', { class: 'meta' }, 'History is kept on this device. A true cross-user cache (same report for everyone, stored under the fingerprint) needs the shared backend — a later step.'));
  })();
  return card;
}

// ---------- Validation proof (§23 derivation, made visible): why the number is placed where it is ----------
function proofFlowSVG(steps) {
  const n = steps.length, W = 1000, bw = 150, gap = (W - n * bw) / (n - 1);
  const accent = vcol('--accent', '#e0563f'), text = vcol('--text', '#222');
  let x = 0; const parts = [];
  steps.forEach((s, i) => {
    const cx = x + bw / 2;
    parts.push(`<rect x="${x.toFixed(1)}" y="18" width="${bw}" height="70" rx="11" fill="${accent}26" stroke="${accent}" stroke-opacity="0.75"/>`);
    parts.push(`<text x="${cx.toFixed(1)}" y="40" font-size="11.5" font-weight="700" text-anchor="middle" fill="${text}">${s[0]}</text>`);
    if (s[1]) parts.push(`<text x="${cx.toFixed(1)}" y="62" font-size="16" font-weight="800" text-anchor="middle" fill="${accent}">${s[1]}</text>`);
    if (s[2]) parts.push(`<text x="${cx.toFixed(1)}" y="79" font-size="9" text-anchor="middle" fill="${text}" fill-opacity="0.82">${s[2]}</text>`);
    if (i < n - 1) { const ax = x + bw, axe = x + bw + gap; parts.push(`<line x1="${ax}" y1="53" x2="${(axe - 7).toFixed(1)}" y2="53" stroke="${accent}" stroke-opacity="0.65" stroke-width="2"/><polygon points="${(axe - 8).toFixed(1)},48 ${axe.toFixed(1)},53 ${(axe - 8).toFixed(1)},58" fill="${accent}" fill-opacity="0.8"/>`); }
    x += bw + gap;
  });
  return svgEl(`<svg viewBox="0 0 ${W} 96" width="100%" style="min-width:820px" role="img" aria-label="How the score is derived, step by step">${parts.join('')}</svg>`);
}
function contribBarSVG(domains, raw) {
  const W = 1000, y = 16, bh = 30; let x = 0; const parts = [];
  const mut = vcol('--muted', '#888'), text = vcol('--text', '#222');
  domains.forEach((d, i) => { const c = d.score * d.wt / 100; const w = c / 100 * W; const col = `hsl(${Math.round(8 + i * 42)},68%,52%)`;
    if (w > 0.4) parts.push(`<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${bh}" fill="${col}" opacity="0.85"><title>${d.label}: ${d.score}% of ${d.wt}% weight = ${c.toFixed(1)} points</title></rect>`);
    x += w; });
  parts.push(`<rect x="${x.toFixed(1)}" y="${y}" width="${(W - x).toFixed(1)}" height="${bh}" fill="rgba(127,127,127,.13)"><title>Points not earned: ${(100 - raw)}</title></rect>`);
  const mx = raw / 100 * W; parts.push(`<line x1="${mx.toFixed(1)}" y1="${y - 5}" x2="${mx.toFixed(1)}" y2="${y + bh + 5}" stroke="${text}" stroke-width="1.5"/>`);
  parts.push(`<text x="${Math.min(mx, W - 4).toFixed(1)}" y="${y + bh + 19}" font-size="12" font-weight="700" text-anchor="${mx > W - 80 ? 'end' : 'start'}" fill="${text}">weighted Q = ${raw}/100</text>`);
  [0, 25, 50, 75, 100].forEach(t => parts.push(`<text x="${(t / 100 * W).toFixed(1)}" y="${y - 3}" font-size="8" fill="${mut}" text-anchor="${t === 0 ? 'start' : t === 100 ? 'end' : 'middle'}">${t}</text>`));
  return svgEl(`<svg viewBox="0 0 ${W} 72" width="100%" style="min-width:600px" role="img" aria-label="Each domain's weighted contribution, stacked to the Validity Index">${parts.join('')}</svg>`);
}
function bandScaleSVG(Qadj) {
  const W = 1000, y = 20, bh = 26;
  const bands = [[0, 40, 'Unreliable', '#e5484d'], [40, 60, 'Weak', '#e08a00'], [60, 70, 'Borderline', '#d9a400'], [70, 80, 'Acceptable', '#8b9440'], [80, 90, 'High confidence', '#3aa05a'], [90, 100, 'Exemplary', '#2ea043']];
  const parts = bands.map(([a, b, lab, c]) => { const x = a / 100 * W, w = (b - a) / 100 * W; return `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${bh}" fill="${c}30" stroke="${c}77"/><text x="${(x + w / 2).toFixed(1)}" y="${y + bh / 2 + 3}" font-size="9" text-anchor="middle" fill="var(--text)">${lab}</text><text x="${x.toFixed(1)}" y="${y + bh + 12}" font-size="8" fill="var(--muted)">${a}</text>`; }).join('');
  const text = vcol('--text', '#222'); let marker = '';
  if (Number.isFinite(Qadj)) { const mx = Qadj / 100 * W; marker = `<polygon points="${(mx - 6).toFixed(1)},${y - 11} ${(mx + 6).toFixed(1)},${y - 11} ${mx.toFixed(1)},${y - 1}" fill="${text}"/><text x="${mx.toFixed(1)}" y="${y - 14}" font-size="13" font-weight="700" text-anchor="middle" fill="${text}">${Qadj}</text>`; }
  return svgEl(`<svg viewBox="0 0 ${W} 74" width="100%" style="min-width:600px" role="img" aria-label="Where the final score lands on the band scale">${parts}<text x="${W}" y="${y + bh + 12}" font-size="8" fill="var(--muted)" text-anchor="end">100</text>${marker}</svg>`);
}
function proofCard(doc, rep, RV) {
  const domains = RV.domains;
  const raw = Math.round(domains.reduce((a, d) => a + d.score * d.wt, 0) / 100);
  const afterFactor = RV.Q, factor = RV.L.factor;
  const caps = RV.gates.filter(g => typeof g.cap === 'number' && g.cap > 0);
  const sent = doc.sections.reduce((n, s) => n + s.sentences.length, 0);
  const hasBody = doc.sections.some(s => !/^abstract/i.test(s.title || ''));
  const iv = domains[0].score, hard = RV.levelKey === 'hard';
  const flow = proofFlowSVG([
    ['Full text', `${sent.toLocaleString()}`, hasBody ? `sentences · ${doc.sections.length} sections` : 'sentences · abstract only'],
    ['8 domains', 'scored 0–100', 'design-specific'],
    ['Weighted mean', `${raw}`, 'by §23.2 weights'],
    ['Level factor', `×${factor}`, `${RV.L.name} → ${afterFactor}`],
    ['Gates & caps', caps.length ? `${caps.length} cap${caps.length > 1 ? 's' : ''}` : 'none', caps.length ? `→ ${RV.retracted ? '—' : RV.Qadj}` : 'no change'],
    ['Placement', RV.retracted ? '—' : `${RV.Qadj}`, RV.band[0]],
  ]);
  // Adjustment waterfall
  const steps = [['Weighted mean of the 8 domains (§23.2)', `${raw}`]];
  steps.push([`${RV.L.name}-level factor ×${factor}`, `${afterFactor}`]);
  if (RV.retracted) steps.push(['Retracted — score withheld', '—']);
  else if (!caps.length) steps.push(['No score-capping gate applied', 'unchanged']);
  else { let run = afterFactor; for (const g of caps) { run = Math.min(run, g.cap); steps.push([`Cap at ${g.cap}: ${g.text}`, `${run}`]); } }
  steps.push(['Final Validity Index (Q)', RV.retracted ? '—' : `${RV.Qadj}`]);
  // Gold/Silver criteria
  const crit = [
    ['Not retracted', !RV.retracted],
    ['No score-capping gate fired', !RV.gates.some(g => typeof g.cap === 'number' && g.cap >= 0)],
    [`Q ≥ ${RV.L.gold} for Gold (≥ ${RV.L.silver} for Silver) — now ${RV.retracted ? '—' : RV.Qadj}`, RV.Qadj != null && RV.Qadj >= RV.L.silver],
    [`Design & internal validity ≥ ${hard ? 80 : 70}% — now ${iv}%`, iv >= (hard ? 80 : 70)],
    [`Reporting completeness ≥ ${hard ? 90 : 80}% — now ${rep.pct}%`, rep.pct >= (hard ? 90 : 80)],
  ];
  return h('details', { class: 'card proofcard', open: true },
    h('summary', { class: 'proofsummary' },
      h('div', {}, h('h3', {}, 'Validation proof — how this number was reached'),
        h('div', { class: 'meta' }, `Final Q ${RV.retracted ? '—' : RV.Qadj}/100 · ${RV.band[0]} · ${RV.L.name} level · click to show / hide the full derivation`)),
      h('span', { class: 'proofchev' }, '⌄')),
    h('p', { class: 'meta' }, 'The Validity Index is not a black box or an AI opinion. It is a fixed, published formula (Framework RV-1.0 §23) applied to signals read from this paper’s own text, so the same text always produces the same number — see the reproducibility certificate below. Here is the whole derivation, step by step, and exactly why the score lands in its band.'),

    h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '1 · The pipeline'),
      h('div', { class: 'proofscroll' }, flow),
      h('p', { class: 'meta' }, 'Deterministic throughout. The AI section briefs further down are commentary only — they never touch this score.')),

    h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '2 · Why that weighted mean — each domain’s contribution'),
      h('div', { class: 'proofscroll' }, contribBarSVG(domains, raw)),
      h('p', { class: 'meta' }, 'Each domain earns its weight in full only at 100%. Its contribution is score × weight. The segments add up to the weighted mean — the honest reason the number is what it is. Hover a segment for its points.'),
      h('table', { class: 'stattable proofcontrib' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Domain'), h('th', {}, 'Weight'), h('th', {}, 'Score'), h('th', {}, 'Points (score × weight)'))),
        h('tbody', {}, ...domains.map(d => h('tr', {},
          h('td', {}, d.label), h('td', {}, d.wt + '%'), h('td', {}, d.score + '%'), h('td', {}, h('b', {}, (d.score * d.wt / 100).toFixed(1))))),
          h('tr', { class: 'proofsum' }, h('td', { colspan: '3' }, h('b', {}, 'Weighted mean (sum of points)')), h('td', {}, h('b', {}, `${raw} / 100`)))))),

    h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '3 · The adjustments, in order'),
      h('ul', { class: 'proofwf' }, ...steps.map((s, i) => h('li', { class: i === steps.length - 1 ? 'final' : '' },
        h('span', {}, s[0]), h('b', {}, s[1]))))),

    h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '4 · Why it is placed there — the band scale'),
      h('div', { class: 'proofscroll' }, bandScaleSVG(RV.retracted ? NaN : RV.Qadj)),
      h('p', { class: 'meta' }, RV.retracted ? 'Score withheld — the work is marked retracted.' : `A final Q of ${RV.Qadj} falls in the “${RV.band[0]}” band. The band boundaries (40 / 60 / 70 / 80 / 90) are fixed by the framework, not by this paper.`)),

    h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '5 · Gold / Silver standard — the test'),
      h('ul', { class: 'proofcrit' }, ...crit.map(([lab, ok]) => h('li', { class: ok ? 'met' : 'unmet' },
        h('span', { class: 'proofmark' }, ok ? '✓' : '✗'), ' ', lab))),
      h('p', { class: 'meta' }, RV.badge ? `All Gold conditions, or the Silver threshold, are met → ${RV.badge} standard awarded.` : 'Not every condition is met, so no standard badge is awarded. The crosses above show exactly which ones to close.')),

    h('p', { class: 'meta' }, 'Every signal above is matched in the paper’s own words and shown in the checklists further down. This proof is a derivation of reporting and rigour — not a verdict on whether the findings are true.'));
}

// ---------- Relevance, burden & impact card (§22): the "does it matter" layer, kept separate from quality ----------
function relevanceCard(doc, rep, RV) {
  const rel = RV.rel;
  const card = h('details', { class: 'card relcard', open: false },
    h('summary', { class: 'proofsummary' },
      h('div', {}, h('h3', {}, 'Relevance, burden & impact (R)'),
        h('div', { class: 'meta' }, `Relevance R = ${rel.R}/100 · impact ${rel.level} · relevance-adjusted RVVI ${RV.rvvi == null ? '—' : RV.rvvi} · click to show / hide`)),
      h('span', { class: 'proofchev' }, '⌄')));
  card.append(
    h('p', { class: 'meta' }, 'Quality is not importance. A flawless study of a trivial question is worth less than a sound study of a major problem — but burden must never rescue a weak study. So relevance (R) is scored separately, is bounded, and cannot lift a paper over a quality gate. It is read from the paper’s own text (deterministic — part of the reproducibility fingerprint).'),
    // R headline + how it adjusts Q
    h('div', { class: 'readyscore', style: 'margin:4px 0 10px' },
      h('div', { class: 'readybig ' + (rel.R >= 70 ? 'ok' : rel.R >= 45 ? '' : 'warn') }, `${rel.R}`),
      h('div', {}, h('b', {}, `Impact: ${rel.level}`),
        h('div', { class: 'meta' }, RV.rvvi == null ? 'Score withheld (retracted).' : `RVVI ${RV.rvvi} = Q ${RV.Qadj} × (0.85 + 0.15 × ${rel.R}/100). Relevance only discounts the headline (down to 85% of Q) when a study addresses a low-relevance question — it never raises it above Q and never earns a Gold badge.`),
        h('div', { class: 'meta' }, rel.who))),
    // six components, each shown with a bar (§22.3)
    h('div', { class: 'readybars' }, ...rel.components.map(c => h('div', { class: 'readybar', title: c.tell },
      h('div', { class: 'valdim-top' }, h('span', {}, c.label), h('b', {}, `${c.score}`)),
      h('div', { class: 'valbar' }, h('i', { style: `width:${c.score}%` })),
      h('div', { class: 'meta' }, c.note)))));
  // ---- Real burden data: LIVE WHO GHO (free, non-commercial, attributed) + verified IHME GBD deep-links ----
  // Advisory only: NEVER folded into the R score, so R stays reproducible from the paper's text (fingerprint-safe).
  const kws = (rel.kw || []).slice(0, 4);
  const q = encodeURIComponent(kws.slice(0, 3).join(' '));
  const burdenBlock = h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'How big is this problem, really? — real WHO data + IHME GBD'));
  burdenBlock.append(h('p', { class: 'meta' }, 'The scores above read the burden the study itself states. Here is independent data. WHO Global Health Observatory figures are fetched live below (free, used under WHO’s non-commercial terms, with attribution). IHME’s Global Burden of Disease — the richest source of DALYs and prevalence — has no public API, and its non-commercial agreement does not permit embedding or re-deriving its numbers in a tool like this, so it is deep-linked to the official tools rather than copied in.'));
  const whoOut = h('div', { class: 'regout' });
  if (kws.length) {
    const whoBtn = h('button', { class: 'btn small', type: 'button' }, 'Fetch WHO burden data for this topic');
    whoBtn.onclick = async () => { whoBtn.disabled = true; whoOut.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Querying WHO Global Health Observatory…'));
      try {
        const { whoUrl } = await import('./api.js');
        if (!whoUrl('https://ghoapi.azureedge.net/api/Indicator')) { whoOut.replaceChildren(h('div', { class: 'note' }, 'Live WHO data needs the Evidara backend relay (the GHO API has no cross-origin access). Use the IHME GBD links below.')); whoBtn.disabled = false; return; }
        const grab = async u => { const ru = whoUrl(u); const r = await fetch(ru, { signal: AbortSignal.timeout(18000) }); return r.ok ? r.json() : null; };
        const found = new Map();
        for (const kw of kws) { const j = await grab(`https://ghoapi.azureedge.net/api/Indicator?$filter=contains(IndicatorName,'${encodeURIComponent(kw)}')&$select=IndicatorCode,IndicatorName`);
          (j?.value || []).forEach(i => { if (i.IndicatorName && !/archived/i.test(i.IndicatorName)) found.set(i.IndicatorCode, i.IndicatorName); }); }
        if (!found.size) { whoOut.replaceChildren(h('div', { class: 'note' }, `No WHO GHO indicator name matches ${kws.map(k => '“' + k + '”').join(', ')}. This topic may not map to a WHO indicator — use the IHME GBD links below.`)); return; }
        const burdenTerm = /death|mortalit|dalys?|disability[- ]adjusted|prevalence|incidence|burden|years of life|years lived/i;
        const ranked = [...found.entries()].sort((a, b) => (burdenTerm.test(b[1]) ? 1 : 0) - (burdenTerm.test(a[1]) ? 1 : 0)).slice(0, 8);
        const top = ranked.find(([, n]) => burdenTerm.test(n)) || ranked[0];
        let valNote = null;
        if (top) { const d = await grab(`https://ghoapi.azureedge.net/api/${top[0]}?$orderby=TimeDim desc&$top=80&$select=SpatialDim,SpatialDimType,Dim1,TimeDim,NumericValue,Low,High,Value`);
          const rows = (d?.value || []).filter(r => r.Value != null || r.NumericValue != null);
          const pick = rows.find(r => r.SpatialDim === 'GLOBAL' && (r.Dim1 === 'SEX_BTSX' || !r.Dim1)) || rows.find(r => r.SpatialDim === 'GLOBAL') || rows.find(r => r.Dim1 === 'SEX_BTSX') || rows[0];
          if (pick) { const scope = pick.SpatialDim === 'GLOBAL' ? 'global' : `${pick.SpatialDimType === 'COUNTRY' ? 'country-level' : (pick.SpatialDimType || 'regional').toLowerCase()} data (${new Set(rows.map(r => r.SpatialDim)).size} areas)`;
            const sex = pick.Dim1 === 'SEX_BTSX' ? ', both sexes' : pick.Dim1 === 'SEX_MLE' ? ', males' : pick.Dim1 === 'SEX_FMLE' ? ', females' : '';
            valNote = h('div', { class: 'note' }, h('b', {}, top[1]), ': ', h('b', {}, String(pick.Value ?? pick.NumericValue)), pick.Low != null && pick.High != null ? ` [${pick.Low}–${pick.High}]` : '', ` — ${scope}${sex}, year ${pick.TimeDim}.`); } }
        whoOut.replaceChildren(
          valNote,
          h('div', { class: 'meta', style: 'margin-top:6px' }, `WHO GHO indicators matching this topic (${ranked.length} shown) — real indicator names from WHO’s catalogue:`),
          h('div', { class: 'chips' }, ...ranked.map(([code, name]) => h('span', { class: 'chip', title: code }, name.length > 60 ? name.slice(0, 60) + '…' : name))),
          h('div', { class: 'row', style: 'margin-top:6px' }, h('a', { class: 'chip', href: 'https://www.who.int/data/gho', target: '_blank', rel: 'noopener noreferrer' }, 'Open WHO GHO portal ↗')),
          h('p', { class: 'meta' }, 'Source: WHO Global Health Observatory (who.int/data/gho), used under WHO’s non-commercial data terms. Live figures; the topic match is approximate — confirm the indicator fits your study. Deliberately NOT folded into the R score.'));
      } catch (e) { whoOut.replaceChildren(h('div', { class: 'note bad' }, 'Could not reach WHO GHO: ' + e.message)); whoBtn.disabled = false; }
    };
    burdenBlock.append(whoBtn, whoOut);
  }
  burdenBlock.append(
    h('div', { class: 'meta', style: 'margin-top:12px' }, 'IHME Global Burden of Disease — the authoritative source for DALYs, prevalence and deaths by cause, age, sex and location. Open the official tools for ' + (rel.condition ? '“' + rel.condition + '”' : 'this condition') + ':'),
    h('div', { class: 'chips' },
      h('a', { class: 'chip', href: 'https://vizhub.healthdata.org/gbd-compare/', target: '_blank', rel: 'noopener noreferrer' }, 'GBD Compare ↗'),
      h('a', { class: 'chip', href: 'https://vizhub.healthdata.org/gbd-results/', target: '_blank', rel: 'noopener noreferrer' }, 'GBD Results tool ↗'),
      q ? h('a', { class: 'chip', href: `https://ghdx.healthdata.org/search/site/${q}`, target: '_blank', rel: 'noopener noreferrer' }, 'Search GHDx ↗') : null),
    h('p', { class: 'meta' }, 'IHME GBD is free for non-commercial use, but its licence does not permit embedding or building a derivative dataset from its numbers, and it has no public API — so Evidara links to the official source rather than copying the data in. © IHME, used by reference.'));
  card.append(burdenBlock);
  // Advisory neglect enrichment — OpenAlex research volume (NEVER folded into R)
  if ((rel.kw || []).length) {
    const out = h('div', { class: 'regout' });
    const btn = h('button', { class: 'btn small', type: 'button', style: 'margin-top:6px' }, 'Check research intensity (OpenAlex — advisory)');
    btn.onclick = async () => { btn.disabled = true; out.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Querying OpenAlex…'));
      try {
        const { oaUrl } = await import('./api.js'); const s = encodeURIComponent(rel.kw.slice(0, 3).join(' '));
        const grab = async u => { try { return await (await fetch(oaUrl(u), { signal: AbortSignal.timeout(10000) })).json(); } catch { return await (await fetch(u, { signal: AbortSignal.timeout(10000) })).json(); } };
        const all = await grab(`https://api.openalex.org/works?search=${s}&per-page=1`);
        const trials = await grab(`https://api.openalex.org/works?search=${s}&filter=type:article,from_publication_date:${new Date().getFullYear() - 5}-01-01&per-page=1`);
        const total = all?.meta?.count ?? null, recent = trials?.meta?.count ?? null;
        out.replaceChildren(h('div', { class: 'note' },
          total == null ? 'OpenAlex did not respond — advisory only.' :
          `≈ ${total.toLocaleString()} works match “${rel.kw.slice(0, 3).join(' ')}” on OpenAlex (${recent != null ? recent.toLocaleString() + ' in the last 5 years' : 'recent count unavailable'}). `
          + (total < 500 ? 'A small literature — the topic looks under-researched, which raises relevance if the burden is real.' : total > 20000 ? 'A very large literature — the topic is well studied; added value depends on the specific gap.' : 'A moderate literature.')),
          h('p', { class: 'meta' }, 'Advisory only: a live search, approximate, and deliberately NOT folded into R (so the R score stays reproducible from the paper’s text alone). A true burden-vs-research neglect ratio needs the licensed GBD burden denominator.'));
      } catch (e) { out.replaceChildren(h('div', { class: 'note bad' }, 'Could not query OpenAlex: ' + e.message)); }
    };
    card.append(btn, out);
  }
  // Mandated caveats (§22.3)
  card.append(h('div', { class: 'note', style: 'margin-top:10px' },
    'Caveats: population-level burden does not prove this particular study applies to a given patient (ecological fallacy); modelled burden estimates carry uncertainty and lag a few years; and a rare condition can matter enormously to the people who have it — low burden lowers R, but never the quality score.'));
  return card;
}

// ---------- Expert-review simulation (§25.2): role-based heuristic reviewers, disagreement panel, red team ----------
const REC = s => s >= 85 ? ['Accept', 'ok'] : s >= 70 ? ['Minor revision', 'ok'] : s >= 50 ? ['Major revision', 'warn'] : ['Reject-equivalent', 'bad'];
const CONF = n => n >= 4 ? 'High' : n >= 2 ? 'Moderate' : 'Low';
function expertPanel(doc, rep, dims, cv, RV) {
  const byId = Object.fromEntries(rep.items.map(i => [i.id, i]));
  const applic = id => byId[id] && byId[id].applicable;
  const has = id => applic(id) && byId[id].present;
  const miss = id => applic(id) && !byId[id].present;
  const dim = name => { const d = dims.find(x => x.name === name); return d && d.score != null ? d.score : rep.pct; };
  const evN = ids => ids.filter(id => has(id) && byId[id].evidence).length;
  const NA = numericalAudit(doc);
  const numFail = NA.checks.filter(c => !c.ok).length + NA.cip.filter(c => !c.ok).length + NA.grim.length;
  const overclaim = cv.claims.length, inconsist = cv.consistency.filter(c => c.tone === 'warn').length;
  const nb = noveltyBrief(doc);
  const t = doc.fullText;
  const human = /\b(patients|participants|subjects|adults|children|volunteers|women|men)\b/i.test(t) && !/\b(in vitro|animal|murine|\bmice\b|\brat(s)?\b)\b/i.test(t);
  const type = rep.guidelines.type;
  const isRCT = /randomi/i.test(type) || /\bRCT\b/i.test(t);
  const patientImportant = /\b(mortality|survival|death|quality of life|\bQoL\b|disability|pain|function(al)?|readmission|adverse event|patient-reported|symptom|return to (work|play|sport))\b/i.test(t);
  const R = [];
  const push = (role, icon, score, anchored, summary, major, minor, questions) =>
    R.push({ role, icon, score: Math.round(Math.max(0, Math.min(100, score))), rec: REC(Math.round(Math.max(0, Math.min(100, score)))), conf: CONF(anchored), summary, major: major.filter(Boolean), minor: minor.filter(Boolean), questions: questions.filter(Boolean) });

  // 1 · Handling editor
  push('Handling editor', '🧑‍⚖️', RV.retracted ? 0 : RV.Qadj, RV.confidence.verified,
    RV.retracted ? 'The record is retracted — it cannot proceed.' : `Reads as a “${RV.band[0].toLowerCase()}” submission for ${type}. ${RV.gates.some(g => g.cap > 0) ? 'Score-capping issues must be resolved before a decision.' : 'No blocking gate; see the panel below for where to focus.'}`,
    [RV.retracted && 'Retracted record — reject-equivalent.', ...RV.gates.filter(g => typeof g.cap === 'number' && g.cap > 0).map(g => g.text), ...RV.mislabel],
    [overclaim ? 'Title/abstract wording may overstate the primary result.' : null, inconsist ? 'Internal inconsistencies between sections need reconciling.' : null],
    ['Confirm ethics approval, prospective registration and competing interests before resubmission.']);
  // 2 · Clinical / domain expert
  push('Clinical / domain expert', '🩺', ([byId.primary, byId.effect, byId.ci, byId.limits].filter(i => i && i.applicable && i.present).length / 4) * 100, evN(['primary', 'effect', 'ci', 'limits']),
    `${has('primary') ? 'A primary outcome is stated' : 'No clear primary outcome is stated'}; ${patientImportant ? 'the outcomes are clinically meaningful' : 'the clinical importance of the outcomes is unclear'}.`,
    [miss('primary') && 'No clearly defined primary clinical outcome.', !patientImportant && 'Outcomes may be surrogate rather than patient-important.'],
    [miss('effect') && 'Effect size for the main comparison not clearly reported.', miss('limits') && 'Clinical limitations/generalisability not discussed.'],
    ['How do these results change management for the target patient group?']);
  // 3 · Methodologist
  push('Methodologist', '🔬', dim('Internal validity'), evN(['random', 'blind', 'flow', 'primary', 'ssize']),
    `Design read as ${type}. Internal-validity signals ${dim('Internal validity') >= 70 ? 'are largely present' : 'have gaps'}.`,
    [isRCT && miss('random') && 'RCT claimed but randomisation/allocation concealment not described.', isRCT && miss('blind') && 'Blinding/masking not described for an interventional trial.', ...RV.mislabel],
    [miss('flow') && 'Participant flow / attrition not reported (CONSORT/PRISMA diagram).', miss('ssize') && 'No a-priori sample-size justification.'],
    ['Which biases are most likely given the design, and how were they mitigated?']);
  // 4 · Statistician
  push('Statistician', '📊', Math.max(0, (RV.domains.find(d => d.label.startsWith('Statistical')) || { score: 60 }).score - numFail * 12), evN(['ci', 'pval', 'effect', 'ssize']),
    `${numFail ? `${numFail} reported statistic(s) did not reconcile on recomputation.` : 'Reported test statistics reconcile on recomputation.'} ${has('ci') ? 'Intervals are reported.' : 'Confidence intervals are missing.'}`,
    [numFail ? 'Numerical inconsistencies in reported statistics (see numerical audit).' : null, miss('ci') && 'No confidence intervals for the main estimate.'],
    [miss('ssize') && 'No power/sample-size calculation to interpret a null result.', miss('pval') && 'Exact p-values not reported.', NA.frag && NA.frag.startSig && NA.frag.index != null && NA.frag.index < 5 ? `Main binary result is fragile (index ≈ ${NA.frag.index}).` : null],
    ['Were multiplicity, missing data and model assumptions handled, and can the analysis code be shared?']);
  // 5 · Ethics & integrity officer
  push('Ethics & integrity officer', '⚖️', RV.retracted ? 0 : ([has('ethics') || !human, has('consent') || !human, has('coi'), has('reg') || !applic('reg')].filter(Boolean).length / 4) * 100, evN(['ethics', 'consent', 'coi', 'reg']),
    RV.retracted ? 'Retracted — an integrity concern is already on record.' : `${human && miss('ethics') ? 'No ethics-approval statement for human research.' : 'Ethics/consent signals present or not applicable.'}`,
    [RV.retracted && 'This work is retracted.', human && miss('ethics') && 'Human research without an ethics-approval statement.', human && miss('consent') && 'Informed consent not stated.'],
    [miss('coi') && 'Conflicts of interest not declared.', applic('reg') && miss('reg') && 'Trial/review not registered.'],
    ['Please supply the approval reference, consent statement and full COI/funding disclosure.']);
  // 6 · Reporting-guideline editor
  push('Reporting-guideline editor', '📋', rep.pct, evN(['guideline', 'primary', 'flow', 'ci']),
    `${rep.pct}% of the expected ${rep.guidelines.lists.join('/')} reporting items were located in the text (${rep.present}/${rep.total}).`,
    [rep.pct < 60 && 'Reporting completeness is below what the applicable guideline expects.', miss('guideline') && 'No reporting guideline (CONSORT/STROBE/PRISMA…) is named.'],
    rep.items.filter(i => i.applicable && !i.present).slice(0, 3).map(i => `${i.label} not located.`),
    ['Please complete the guideline checklist with the page/line for each item.']);
  // 7 · Patient & public reviewer
  push('Patient & public reviewer', '👥', (patientImportant ? 70 : 40) + (has('limits') ? 15 : 0) + (/\b(plain language|lay summary|patient and public involvement|\bPPI\b|GRIPP)/i.test(t) ? 15 : 0), evN(['primary', 'limits']),
    `${patientImportant ? 'Outcomes include things patients care about.' : 'It is hard to see the benefit that matters to patients.'} ${/\b(plain language|lay summary|patient and public involvement|\bPPI\b)/i.test(t) ? 'Public involvement is mentioned.' : 'No patient/public involvement is described.'}`,
    [!patientImportant && 'Only surrogate/biomarker outcomes — the patient benefit is unclear.'],
    [!/\b(plain language|lay summary|patient and public involvement|\bPPI\b|GRIPP)/i.test(t) && 'No patient/public involvement (GRIPP2) reported.', !/\b(harm|side effect|adverse)/i.test(t) && 'Harms/side-effects not clearly described for patients.'],
    ['What does this mean for someone living with the condition, in plain terms?']);
  // 8 · Evidence-synthesis & reference reviewer
  const refN = cv.refs || 0;
  push('Evidence-synthesis & reference reviewer', '🔗', Math.min(100, (refN >= 20 ? 70 : refN >= 10 ? 55 : refN ? 40 : 20) + (nb.aim ? 10 : 0) + (nb.novelty.length ? 20 : 0)), (refN ? 2 : 0) + (nb.novelty.length ? 2 : 0),
    `${refN} reference(s) detected. ${nb.novelty.length ? 'A novelty/contribution claim is made.' : 'The contribution over prior work is not clearly stated.'}`,
    [!refN && 'No reference list detected to situate the work.', !nb.aim && 'No explicit aim/research question stated.'],
    [!nb.novelty.length && 'Contribution beyond existing literature not articulated.', 'Reference existence and support were not deep-verified (resolve DOIs in References).'],
    ['How does this add to the most recent systematic review on the question?']);
  // 9 · Sports & S&C expert (conditional)
  if (isSports(doc)) { const scv = sportsContext(doc); push('Sports & S&C expert', '🏃', scv.score, Math.round(scv.rows.filter(r => r.reported).length / 2),
    `Sports/rehab study: ${scv.rows.filter(r => r.reported).length}/${scv.rows.length} Sports Context Vector dimensions reported.`,
    [scv.score < 50 && 'Key sport context (level, sport, load, season phase) is largely unreported.'],
    scv.rows.filter(r => !r.reported).slice(0, 3).map(r => `${r.name} not reported.`),
    ['For which athlete population (sport, level, sex, age) does this transfer?']); }

  const counts = {}; R.forEach(r => counts[r.rec[0]] = (counts[r.rec[0]] || 0) + 1);
  const order = ['Accept', 'Minor revision', 'Major revision', 'Reject-equivalent'];
  const modal = Object.entries(counts).sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))[0];
  const agreement = Math.round(modal[1] / R.length * 100);
  const spread = order.filter(o => counts[o]).length;
  // Red team
  const redTeam = [];
  if (/observational|cohort|case.control|cross.sectional/i.test(type)) redTeam.push('Residual confounding is the leading rival explanation — association here is not causation.');
  if (isRCT && miss('blind')) redTeam.push('Without blinding, performance and detection bias could generate the observed effect.');
  if (miss('ssize')) redTeam.push('With no power calculation, a positive result may be chance and a null result may be underpowered.');
  if (NA.frag && NA.frag.startSig && NA.frag.index != null && NA.frag.index < 5) redTeam.push(`The main binary result is fragile: changing about ${NA.frag.index} event(s) would erase significance.`);
  if (overclaim) redTeam.push('The take-home claim is stronger than the primary estimate supports; a cautious reading changes the message.');
  if (!redTeam.length) redTeam.push('No single dominant threat found, but absence of a flaw in the text is not proof of none.');
  const flip = (human && miss('ethics')) ? 'provide the ethics-approval statement' : miss('primary') ? 'pre-specify and report one primary outcome' : (isRCT && miss('random')) ? 'describe randomisation and allocation concealment' : numFail ? 'correct the inconsistent reported statistics' : miss('ci') ? 'report confidence intervals for the main effect' : 'register the protocol and report against it';
  const topMajors = [...new Set(R.flatMap(r => r.major))].slice(0, 3);
  const decisionLetter = `Dear authors,\n\nAfter a role-based appraisal, the panel’s modal recommendation is “${modal[0]}” (${agreement}% agreement across ${R.length} reviewers; ${spread} of 4 recommendation levels used).\n\n${topMajors.length ? 'The main points to address before this could progress:\n' + topMajors.map((m, i) => `  ${i + 1}. ${m}`).join('\n') : 'No major blocking concerns were raised by the panel.'}\n\nThe single change most likely to move the verdict: ${flip}.\n\nThis is a simulated, heuristic appraisal of reporting and rigour read from your text — not a real editorial decision or a verdict on whether the findings are true.`;
  return { reviewers: R, counts, order, modal, agreement, spread, redTeam, flip, decisionLetter };
}
function expertPanelCard(doc, rep, dims, cv, RV) {
  const P = expertPanel(doc, rep, dims, cv, RV);
  const recChip = rec => h('span', { class: 'chip ' + rec[1] }, rec[0]);
  return h('div', { class: 'card expanel' },
    h('h3', {}, 'Expert-review panel — simulated'),
    h('p', { class: 'meta' }, `Eight role-based reviewers${P.reviewers.length > 8 ? ' (plus a sports & S&C expert)' : ''} read the same fixed signals from this paper, each in journal-report format with its own recommendation. This is a heuristic simulation — not real experts, not an editorial decision, and not a verdict on whether the findings are true. Disagreement is shown, never averaged away.`),
    // Recommendation distribution + agreement
    h('div', { class: 'panelsummary' },
      h('div', { class: 'panelmodal' }, h('div', { class: 'meta' }, 'Panel-modal recommendation'), h('div', { class: 'panelbig' }, recChip(REC(P.modal[0] === 'Accept' ? 90 : P.modal[0] === 'Minor revision' ? 78 : P.modal[0] === 'Major revision' ? 60 : 40))),
        h('div', { class: 'meta' }, `${P.agreement}% agreement · ${P.reviewers.length} reviewers · ${P.spread}/4 levels used`)),
      h('div', { class: 'paneldist' }, ...P.order.map(o => h('div', { class: 'distrow' },
        h('span', { class: 'distlab' }, o), h('span', { class: 'distbar' }, h('i', { class: REC(o === 'Accept' ? 90 : o === 'Minor revision' ? 78 : o === 'Major revision' ? 60 : 40)[1], style: `width:${(P.counts[o] || 0) / P.reviewers.length * 100}%` })), h('b', {}, `${P.counts[o] || 0}`))))),
    // Per-reviewer dropdowns
    h('div', { class: 'exrevs' }, ...P.reviewers.map(r => h('details', { class: 'exrev' },
      h('summary', {},
        h('span', { class: 'exrole' }, h('span', { class: 'exicon' }, r.icon), h('b', {}, r.role)),
        h('span', { class: 'exmeta' }, recChip(r.rec), h('span', { class: 'chip' }, `Q ${r.score}`), h('span', { class: 'meta' }, `conf ${r.conf}`))),
      h('div', { class: 'exbody' },
        h('p', {}, r.summary),
        r.major.length ? h('div', {}, h('div', { class: 'exh' }, 'Major concerns'), h('ul', { class: 'gaplist' }, ...r.major.map(m => h('li', {}, m)))) : h('p', { class: 'meta' }, 'No major concerns.'),
        r.minor.length ? h('div', {}, h('div', { class: 'exh' }, 'Minor concerns'), h('ul', { class: 'gaplist' }, ...r.minor.map(m => h('li', {}, m)))) : null,
        r.questions.length ? h('div', {}, h('div', { class: 'exh' }, 'Questions to authors'), h('ul', { class: 'gaplist' }, ...r.questions.map(q => h('li', {}, q)))) : null))),
    ),
    // Disagreement panel
    h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Where the panel disagrees'),
      h('p', { class: 'meta' }, P.spread <= 1 ? 'The panel is unanimous at this strictness level.' : `Reviewers split across ${P.spread} recommendation levels — ${P.agreement}% land on “${P.modal[0]}”. The split is driven by which signals each role weighs most; the methodologist, statistician and ethics officer are the usual sources of a harsher read.`)),
    // Red team
    h('details', { class: 'exrev redteam' }, h('summary', {}, h('span', { class: 'exrole' }, h('span', { class: 'exicon' }, '🛡️'), h('b', {}, 'Red team — can the main conclusion be broken?'))),
      h('div', { class: 'exbody' }, h('ul', { class: 'gaplist' }, ...P.redTeam.map(x => h('li', {}, x))),
        h('p', { class: 'note' }, `Single change most likely to flip the verdict: ${P.flip}.`))),
    // Decision letter
    h('details', { class: 'exrev' }, h('summary', {}, h('span', { class: 'exrole' }, h('span', { class: 'exicon' }, '✉️'), h('b', {}, 'Draft decision letter (handling editor)'))),
      h('div', { class: 'exbody' }, h('pre', { class: 'decisionletter' }, P.decisionLetter))));
}

// ---------- Registry-vs-paper diff (§23.3 cross-reference engine · §33.2 timeline · §38.6 outcome switching) ----------
// Advisory only — a live registry fetch must never change the deterministic Validity Index (that would break the fingerprint).
const REG_STOP = new Set('with from that this were have been than other among only also into over will each more most both such been using used based group groups study trial patients participants subjects outcome outcomes measure measured change between after before during month months week weeks days year years time point points baseline follow followup end total number score scores rate ratio mean within'.split(' '));
const regTokens = s => (s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !REG_STOP.has(w));
const regDate = s => { if (!s) return null; const d = new Date(s.length === 4 ? s + '-01-01' : s.length === 7 ? s + '-01' : s); return isNaN(d) ? null : d; };
function extractRegistration(doc) {
  const t = doc.fullText; let m;
  if ((m = t.match(/\bNCT0*(\d{8})\b/i))) { const id = 'NCT' + m[1].padStart(8, '0'); return { id, registry: 'ClinicalTrials.gov', fetchable: true, url: `https://clinicaltrials.gov/study/${id}` }; }
  if ((m = t.match(/\bISRCTN\s*(\d{6,8})\b/i))) return { id: 'ISRCTN' + m[1], registry: 'ISRCTN', fetchable: false, url: `https://www.isrctn.com/ISRCTN${m[1]}` };
  if ((m = t.match(/\bACTRN\s*(\d{14})\b/i))) return { id: 'ACTRN' + m[1], registry: 'ANZCTR', fetchable: false, url: `https://www.anzctr.org.au/Trial/Registration/TrialReview.aspx?id=ACTRN${m[1]}` };
  if ((m = t.match(/\bCTRI\/(\d{4})\/(\d{2,3})\/(\d{6})\b/i))) return { id: `CTRI/${m[1]}/${m[2]}/${m[3]}`, registry: 'CTRI (India)', fetchable: false, url: 'https://ctri.nic.in/Clinicaltrials/login.php' };
  if ((m = t.match(/\b(?:PROSPERO[^\w]{0,4})?CRD\s*(\d{8,})\b/i))) return { id: 'CRD' + m[1], registry: 'PROSPERO', fetchable: false, url: `https://www.crd.york.ac.uk/prospero/display_record.php?RecordID=${m[1].slice(-6)}` };
  if ((m = t.match(/\bEudraCT\s*(\d{4}-\d{6}-\d{2})\b/i))) return { id: m[1], registry: 'EudraCT', fetchable: false, url: 'https://www.clinicaltrialsregister.eu/' };
  if ((m = t.match(/\bDRKS\s*0*(\d{7,8})\b/i))) return { id: 'DRKS' + m[1], registry: 'DRKS', fetchable: false, url: `https://drks.de/search/en/trial/DRKS${m[1]}` };
  if ((m = t.match(/\bChiCTR[-\w]*?(\d{6,})\b/i))) return { id: 'ChiCTR' + m[1], registry: 'ChiCTR', fetchable: false, url: 'https://www.chictr.org.cn/' };
  return null;
}
async function fetchCTGov(nct) {
  const r = await fetch(`https://clinicaltrials.gov/api/v2/studies/${nct}?fields=protocolSection`, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('registry HTTP ' + r.status);
  const ps = (await r.json()).protocolSection || {};
  const st = ps.statusModule || {}, dm = ps.designModule || {}, om = ps.outcomesModule || {}, im = ps.identificationModule || {};
  return {
    nct, title: im.briefTitle || im.officialTitle || '', status: st.overallStatus || '',
    submit: st.studyFirstSubmitDate || (st.studyFirstPostDateStruct || {}).date || '',
    start: (st.startDateStruct || {}).date || '', primComplete: (st.primaryCompletionDateStruct || {}).date || '', lastUpdate: (st.lastUpdatePostDateStruct || {}).date || '',
    enrollment: (dm.enrollmentInfo || {}).count ?? null, studyType: dm.studyType || '', phases: dm.phases || [],
    primaries: (om.primaryOutcomes || []).map(o => ({ measure: o.measure || '', timeFrame: o.timeFrame || '' })),
    secondaries: (om.secondaryOutcomes || []).map(o => ({ measure: o.measure || '', timeFrame: o.timeFrame || '' })),
  };
}
const regFound = (txt, measure) => { const toks = regTokens(measure); return toks.length ? toks.filter(w => txt.includes(w)).length / toks.length >= 0.6 : false; };
function diffRegistry(doc, rep, R) {
  const txt = doc.fullText.toLowerCase();
  const findings = []; let fi = 0; const F = (domain, severity, status, text, fix) => findings.push({ id: 'F-' + String(++fi).padStart(3, '0'), domain, severity, status, text, fix });
  const subD = regDate(R.submit), startD = regDate(R.start);
  if (subD && startD) { const days = Math.round((subD - startD) / 864e5);
    if (days > 30) F('Registration timing', 'major', 'Verified', `Registered about ${Math.round(days / 30)} month(s) AFTER enrolment began (submitted ${R.submit}, start ${R.start}). Retrospective registration weakens pre-specification.`, 'Prospective registration is expected; disclose and justify the timing.');
    else F('Registration timing', 'minor', 'Verified', `Registered close to when enrolment began (submitted ${R.submit}, start ${R.start}).`, ''); }
  for (const o of R.primaries) if (!regFound(txt, o.measure)) F('Outcome switching', 'critical', 'Inferred', `Registered PRIMARY outcome not clearly found in the paper: “${o.measure}”${o.timeFrame ? ' (' + o.timeFrame + ')' : ''}. Possible dropped or demoted primary.`, 'Report every registered primary outcome, or explain the change.');
  const paperPrimary = ((rep.items.find(i => i.id === 'primary') || {}).evidence || '').toLowerCase();
  if (paperPrimary && R.primaries.length && !R.primaries.some(o => { const tk = regTokens(o.measure); return tk.length && tk.filter(w => paperPrimary.includes(w)).length >= Math.max(1, tk.length * 0.5); })) F('Outcome switching', 'major', 'Inferred', 'The paper’s stated primary outcome may not match any registered primary — check for promotion of a secondary outcome.', 'Align the reported primary with the registered primary, or explain the change.');
  if (R.enrollment) { const ns = [...doc.fullText.matchAll(/\b[nN]\s*=\s*(\d{2,6})\b/g)].map(m => +m[1]); const maxN = ns.length ? Math.max(...ns) : null;
    if (maxN) { const diff = Math.abs(maxN - R.enrollment) / R.enrollment; if (diff > 0.15) F('Sample size', 'major', 'Inferred', `Planned enrolment in the registry was ${R.enrollment}; the paper’s largest reported n is ${maxN} (${Math.round(diff * 100)}% difference). Check for under-recruitment or an analysed-vs-planned mismatch.`, 'Reconcile planned, enrolled and analysed numbers in a flow diagram.'); } }
  if (/TERMINATED|WITHDRAWN|SUSPENDED/i.test(R.status) && !/terminat|withdraw|suspend|stopped early|halted|discontinu/i.test(txt)) F('Trial status', 'major', 'Verified', `The registry marks this trial as ${R.status}, but the paper does not mention early stopping.`, 'State that the trial was stopped and the reason.');
  const matched = R.primaries.filter(o => regFound(txt, o.measure)).length;
  return { findings, consistency: R.primaries.length ? Math.round(matched / R.primaries.length * 100) : null, matchedPrimaries: matched };
}
function registryTimelineSVG(R) {
  const ev = [['Registered', R.submit, '#3aa05a'], ['Enrolment start', R.start, '#e0563f'], ['Primary completion', R.primComplete, '#8b9440'], ['Last update', R.lastUpdate, '#8894a0']]
    .map(([lab, d, c]) => ({ lab, raw: d, d: regDate(d), c })).filter(e => e.d);
  if (ev.length < 2) return null;
  ev.sort((a, b) => a.d - b.d);
  const W = 1000, y = 60, min = ev[0].d, max = ev[ev.length - 1].d, span = Math.max(1, max - min);
  const X = d => 80 + (d - min) / span * (W - 160);
  const parts = [`<line x1="80" y1="${y}" x2="${W - 80}" y2="${y}" stroke="rgba(127,127,127,.4)" stroke-width="2"/>`];
  const subD = regDate(R.submit), startD = regDate(R.start);
  if (subD && startD && subD > startD) parts.push(`<rect x="${X(startD).toFixed(1)}" y="${y - 9}" width="${Math.max(2, X(subD) - X(startD)).toFixed(1)}" height="18" fill="#e5484d22" stroke="#e5484d" stroke-dasharray="3 3"/><text x="${((X(startD) + X(subD)) / 2).toFixed(1)}" y="${y - 15}" font-size="9" text-anchor="middle" fill="#e5484d">retrospective gap</text>`);
  ev.forEach((e, i) => { const x = X(e.d), up = i % 2 === 0, ty = up ? y - 22 : y + 28;
    parts.push(`<line x1="${x.toFixed(1)}" y1="${y}" x2="${x.toFixed(1)}" y2="${ty}" stroke="${e.c}" stroke-width="1"/><circle cx="${x.toFixed(1)}" cy="${y}" r="5" fill="${e.c}"/><text x="${x.toFixed(1)}" y="${(ty + (up ? -3 : 11)).toFixed(1)}" font-size="10" font-weight="600" text-anchor="middle" fill="var(--text)">${e.lab}</text><text x="${x.toFixed(1)}" y="${(ty + (up ? -15 : 23)).toFixed(1)}" font-size="8.5" text-anchor="middle" fill="var(--muted)">${e.raw}</text>`); });
  return svgEl(`<svg viewBox="0 0 ${W} 120" width="100%" style="min-width:680px" role="img" aria-label="Registry versus paper timeline">${parts.join('')}</svg>`);
}
function renderRegistryResult(out, doc, rep, R, D) {
  const txt = doc.fullText.toLowerCase();
  const sevChip = s => h('span', { class: 'chip ' + (s === 'critical' || s === 'major' ? 'warn' : '') }, s);
  const tl = registryTimelineSVG(R);
  const rows = [...R.primaries.map(o => [o, 'Primary']), ...R.secondaries.slice(0, 8).map(o => [o, 'Secondary'])];
  out.replaceChildren(
    h('div', { class: 'regmeta' }, h('span', { class: 'chip' }, 'status: ' + (R.status || '—')), R.enrollment != null ? h('span', { class: 'chip' }, 'planned n=' + R.enrollment) : null,
      h('span', { class: 'chip' }, `${R.primaries.length} primary · ${R.secondaries.length} secondary`), D.consistency != null ? h('span', { class: 'chip ' + (D.consistency >= 80 ? 'ok' : 'warn') }, `${D.consistency}% of registered primaries found`) : null),
    tl ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Registry timeline'), h('div', { class: 'proofscroll' }, tl)) : null,
    rows.length ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Outcome diff — registered vs reported'),
      h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Registered outcome'), h('th', {}, 'Type'), h('th', {}, 'In paper?'))),
        h('tbody', {}, ...rows.map(([o, kind]) => { const found = regFound(txt, o.measure); return h('tr', {}, h('td', {}, o.measure + (o.timeFrame ? ` — ${o.timeFrame}` : '')), h('td', {}, kind), h('td', {}, h('span', { class: 'chip ' + (found ? 'ok' : 'warn') }, found ? 'reported' : 'not found'))); })))) : null,
    D.findings.length ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, `Findings (${D.findings.length})`),
      h('ul', { class: 'gaplist' }, ...D.findings.map(f => h('li', {}, h('b', {}, f.id + ' '), sevChip(f.severity), ' ', h('span', { class: 'chip' }, f.status), ' ', f.text, f.fix ? h('div', { class: 'meta' }, 'Fix: ' + f.fix) : null))))
      : h('div', { class: 'note' }, '✓ No registration-timing, outcome-switching or sample-size discrepancy detected against the registry.'),
    h('p', { class: 'meta' }, `Compared against the live ${R.nct} record. Advisory triangulation (§23.3) — it does not change the Validity Index.`));
}
function registryCard(doc, rep) {
  const reg = extractRegistration(doc);
  const card = h('div', { class: 'card regcard' }, h('h3', {}, 'Registry vs paper — cross-reference'),
    h('p', { class: 'meta' }, 'Compares the paper with its public trial/review registry record: registration timing, registered vs reported outcomes (switching), planned vs reported sample size and trial status. Fetched live from the registry on request — it is advisory triangulation and never changes the Validity Index. Outcome matching is heuristic text-overlap; a “not found” is a prompt to check, not proof.'));
  if (!reg) { card.append(h('div', { class: 'note' }, 'No trial/review registration ID (NCT, ISRCTN, ACTRN, CTRI, PROSPERO…) was found in the text. For a registered trial this is itself a reporting gap; for non-interventional work it may not apply.')); return card; }
  const out = h('div', { class: 'regout' });
  const btn = h('button', { class: 'btn small', type: 'button' }, reg.fetchable ? 'Fetch registry & compare' : 'What to compare');
  if (reg.fetchable) btn.onclick = async () => {
    btn.disabled = true; out.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Fetching the registry record…'));
    try { const R = await fetchCTGov(reg.id); const D = diffRegistry(doc, rep, R); doc._registry = { id: reg.id, R, D }; renderRegistryResult(out, doc, rep, R, D); }
    catch (e) { out.replaceChildren(h('div', { class: 'note bad' }, 'Could not fetch the registry record (' + e.message + '). Open the registry link above and compare by hand.')); }
    finally { btn.disabled = false; }
  }; else btn.onclick = () => out.replaceChildren(h('p', { class: 'meta' }, `${reg.registry} has no open cross-origin API. Open the link above and check: (1) registered before first enrolment, (2) each registered primary outcome is reported with the same definition and timing, (3) planned vs analysed sample size.`));
  card.append(h('div', { class: 'reghead' }, h('span', { class: 'chip ok' }, reg.registry), h('b', {}, reg.id), h('a', { class: 'linkbtn', href: reg.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open registry ↗')),
    h('div', { class: 'row', style: 'gap:8px;margin:8px 0' }, btn), out);
  if (doc._registry && doc._registry.id === reg.id) renderRegistryResult(out, doc, rep, doc._registry.R, doc._registry.D);
  return card;
}

// ---------- Claim-evidence graph (§23.5 / §33.6): tie every conclusion to its support; flag unsupported claims ----------
const CE_STOP = new Set('with from that this these those were have been than other among only also into over will each more most both such been using used based group groups study trial studies patients participants subjects outcome outcomes result results finding findings there their they them when what which while because however therefore thus here would could should about between after before during significant significantly associated increase decrease higher lower effect effects shown show found observed compared conclusion conclude suggests suggest indicate demonstrate present data analysis'.split(' '));
const ceTok = s => (s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !CE_STOP.has(w));
const CITE_RE = /\[\d{1,3}(?:[,–-]\s?\d{1,3})*\]|\((?:[A-Z][A-Za-z'’-]+(?:\s+(?:et al\.?|and|&)\s+[A-Z][A-Za-z'’-]+)?),?\s*\d{4}[a-z]?\)/g;
const NUM_RE = /\bp\s*[<=>]\s*0?\.\d+|\b\d+(?:\.\d+)?\s*%|95\s*%\s*(?:CI|confidence)|\b(?:hazard|odds|risk|rate) ratio|\b[HOR]R\s*[=:]|\bn\s*=\s*\d|\bmean\b|\bmedian\b|±|\bSD\b|\bCI\b|\b\d+\.\d+\b/i;
// Leading \b only — these are stems (demonstrat, improv, reduc…) that are followed by more letters, so a trailing \b must NOT be required.
const CLAIM_RE = /\b(?:conclude|conclusion|demonstrat|showed|shows|shown|suggest|indicat|reveal|prove|confirm|support the|associat|correlat|predict|effective|efficac|improv|reduc|increas|decreas|lower|higher|benefit|superior|caus|lead to|leads to|result in|results in|resulted in|is (?:a )?(?:safe|effective)|was (?:significant|associated|superior)|were (?:significant|associated))/i;
// Decimal-safe sentence split (the shared splitSentences shreds "1.2"/"0.001"): only break at .!? + space + capital/open-paren.
const ceSentences = txt => (txt || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z(])/).map(s => s.trim()).filter(s => s.length > 1);
function claimEvidenceGraph(doc) {
  const claimSecs = doc.sections.filter(s => /abstract|discussion|conclusion|interpretation|summary|comment/i.test(s.title));
  // Pull claim-bearing sentences by meaning, not by section title (plain-paste often lands in one "Opening" block).
  const resultSents = [];
  const allSents = doc.sections.flatMap(s => ceSentences(s.text));
  const resultTitled = doc.sections.filter(s => /result|finding|outcome/i.test(s.title)).flatMap(s => ceSentences(s.text));
  (resultTitled.length ? resultTitled : allSents).forEach(x => { if (NUM_RE.test(x)) resultSents.push(x); });
  const seen = new Set(); const candidates = [];
  const pool = (claimSecs.length ? claimSecs : doc.sections).map(s => ({ title: s.title, sentences: ceSentences(s.text) }));
  pool.forEach(s => s.sentences.forEach(x => {
    const t = x.trim(); if (t.length < 30 || t.length > 320) return; if (!CLAIM_RE.test(t)) return;
    const k = t.slice(0, 60).toLowerCase(); if (seen.has(k)) return; seen.add(k);
    candidates.push({ text: t, section: s.title });
  }));
  const CAP = 40; const total = candidates.length;
  const claims = candidates.slice(0, CAP).map((c, i) => {
    const cites = (c.text.match(CITE_RE) || []).length;
    const tabs = (c.text.match(/\b(?:table|fig(?:ure|\.)?)\s*\d/gi) || []).length;
    const selfNum = NUM_RE.test(c.text);
    const toks = new Set(ceTok(c.text));
    const strongStat = r => /\bp\s*[<=>]\s*0?\.\d+|95\s*%\s*(?:CI|confidence)|\bCI\b|\b(?:hazard|odds|risk|rate) ratio|\b[HOR]R\s*[=:]/i.test(r);
    const support = resultSents.filter(r => { if (!NUM_RE.test(r)) return false; const hits = ceTok(r).filter(w => toks.has(w)).length; return hits >= 2 || (hits >= 1 && strongStat(r)); }).slice(0, 3);
    const linked = { cites, tabs, nums: selfNum, results: support.length };
    const types = (cites > 0 ? 1 : 0) + (tabs > 0 ? 1 : 0) + (selfNum ? 1 : 0) + (support.length > 0 ? 1 : 0);
    const supported = types > 0;
    const strength = types >= 3 ? 'Strong' : types === 2 ? 'Moderate' : types === 1 ? 'Weak' : 'None';
    return { id: 'C' + (i + 1), text: c.text, section: c.section, linked, support, supported, types, strength };
  });
  // Sort so the weakest links surface first — unsupported, then by support strength (the actionable ordering).
  claims.sort((a, b) => a.types - b.types || (parseInt(a.id.slice(1)) - parseInt(b.id.slice(1))));
  const unsupported = claims.filter(c => !c.supported);
  const evCounts = { nums: claims.filter(c => c.linked.nums).length, results: claims.filter(c => c.linked.results > 0).length, tabs: claims.filter(c => c.linked.tabs > 0).length, cites: claims.filter(c => c.linked.cites > 0).length };
  return { claims, unsupported, resultCount: resultSents.length, evCounts, total, truncated: total > CAP };
}
function claimGraphSVG(claims, evCounts) {
  if (!claims.length) return null;
  const W = 1000, rowH = 32, H = Math.max(claims.length, 4) * rowH + 46, lx = 60, rx = W - 240;
  const ok = vcol('--ok', '#2ea043'), bad = vcol('--bad', '#e5484d'), mut = vcol('--muted', '#888'), text = vcol('--text', '#222');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  // Each evidence type gets its own colour so an edge says which kind of support it is.
  const ev = [['Reported numbers', 'nums', '#3aa0d6'], ['Results text', 'results', '#2ea043'], ['Tables / figures', 'tabs', '#b06bd0'], ['Citations', 'cites', '#e0863f']];
  const eY = i => 46 + i * ((H - 72) / (ev.length - 1));
  const cY = i => 34 + i * rowH;
  const parts = [];
  // One group per claim: holds its edges + node, so hovering the claim highlights exactly its links (CSS).
  claims.forEach((c, ci) => {
    const col = c.supported ? ok : bad; const g = [];
    ev.forEach(([, key, ecol], ei) => { const on = key === 'nums' ? c.linked.nums : key === 'results' ? c.linked.results > 0 : key === 'tabs' ? c.linked.tabs > 0 : c.linked.cites > 0;
      if (on) g.push(`<line class="cig-edge" x1="${lx + 14}" y1="${cY(ci)}" x2="${rx - 10}" y2="${eY(ei).toFixed(1)}" stroke="${ecol}" stroke-opacity="0.4" stroke-width="1.4"/>`); });
    g.push(`<circle cx="${lx}" cy="${cY(ci)}" r="7" fill="${col}22" stroke="${col}" stroke-width="2"/><text x="${lx}" y="${cY(ci) + 3.5}" font-size="8.5" font-weight="700" text-anchor="middle" fill="${col}">${c.id.slice(1)}</text><text x="${lx + 16}" y="${cY(ci) + 3.5}" font-size="10" fill="${text}">${esc(c.text.slice(0, 58) + (c.text.length > 58 ? '…' : ''))}</text>`);
    parts.push(`<g class="cig-c"><title>${esc(c.id)} — ${c.strength} support (${c.types}/4 evidence types)</title>${g.join('')}</g>`);
  });
  // Evidence nodes with a live count of how many claims link to each.
  ev.forEach(([lab, key, ecol], ei) => { const n = evCounts ? evCounts[key] : null;
    parts.push(`<rect x="${rx}" y="${(eY(ei) - 13).toFixed(1)}" width="210" height="26" rx="8" fill="${ecol}1f" stroke="${ecol}88"/><text x="${rx + 105}" y="${(eY(ei) + 4).toFixed(1)}" font-size="10.5" font-weight="600" text-anchor="middle" fill="${text}">${lab}${n != null ? ` · ${n}` : ''}</text>`); });
  return svgEl(`<svg class="cig" viewBox="0 0 ${W} ${H}" width="100%" style="min-width:720px" role="img" aria-label="Claim to evidence graph — each claim linked to the kinds of support it has">${parts.join('')}</svg>`);
}
function claimGraphCard(doc) {
  const G = claimEvidenceGraph(doc);
  const card = h('div', { class: 'card' }, h('h3', {}, 'Claim-evidence graph'),
    h('p', { class: 'meta' }, 'Each main claim in the abstract/discussion/conclusion is linked to the support it has inside the paper — reported numbers, results text, tables/figures and citations. A claim with no link is flagged: a conclusion the text does not visibly back. Heuristic — read the paper to confirm.'));
  if (!G.claims.length) { card.append(h('div', { class: 'note' }, 'No clear claim sentences were detected to map (the text may be very short or an abstract only).')); return card; }
  const strong = G.claims.filter(c => c.types >= 3).length, moderate = G.claims.filter(c => c.types === 2).length;
  card.append(h('div', { class: 'chips', style: 'margin:2px 0 8px' },
    h('span', { class: 'chip' }, `${G.claims.length}${G.truncated ? ' of ' + G.total : ''} claims`),
    h('span', { class: 'chip ok' }, `${strong} strongly linked`), h('span', { class: 'chip' }, `${moderate} moderate`),
    h('span', { class: 'chip ' + (G.unsupported.length ? 'warn' : '') }, `${G.unsupported.length} with no visible support`)),
    G.truncated ? h('p', { class: 'meta' }, `Showing the first ${G.claims.length} of ${G.total} claim sentences detected (the weakest-linked are listed first).`) : null,
    h('div', { class: 'proofscroll' }, claimGraphSVG(G.claims, G.evCounts)),
    G.unsupported.length ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Claims with no visible support'),
      h('ul', { class: 'gaplist' }, ...G.unsupported.map(c => h('li', {}, h('b', {}, c.id + '. '), h('span', { class: 'ev' }, '“' + c.text.slice(0, 220) + '”'), h('div', { class: 'meta' }, 'No reported number, results sentence, table/figure or citation is attached to this claim in the text — support it or soften it.'))))) : h('p', { class: 'note' }, '✓ Every detected claim links to at least one piece of in-text support.'),
    h('details', { class: 'exrev', style: 'margin-top:8px' }, h('summary', {}, h('span', { class: 'exrole' }, h('b', {}, 'All claims and their evidence'))),
      h('div', { class: 'exbody' }, h('ul', { class: 'gaplist' }, ...G.claims.map(c => h('li', { class: c.supported ? '' : 'warn' },
        h('b', {}, c.id + ' '), h('span', { class: 'chip ' + (c.types >= 3 ? 'ok' : c.types === 2 ? '' : 'warn') }, `${c.strength} (${c.types}/4)`), ' ',
        h('span', { class: 'meta' }, [c.linked.nums ? 'numbers' : null, c.linked.results ? `${c.linked.results} result sentence(s)` : null, c.linked.tabs ? `${c.linked.tabs} table/fig` : null, c.linked.cites ? `${c.linked.cites} citation(s)` : null].filter(Boolean).join(' · ') || 'no link'),
        h('div', {}, h('span', { class: 'ev' }, '“' + c.text.slice(0, 240) + '”'))))))));
  return card;
}

// ---------- Sibling / salami detection (§23.3): duplicate or split reporting from the same dataset ----------
function siblingSignals(doc) {
  const t = doc.fullText; const sents = splitSentences(t); const flags = [];
  const add = (sev, text, ev) => flags.push({ sev, text, ev: ev ? ev.trim().slice(0, 200) : '' });
  const nct = [...new Set((t.match(/\bNCT0*\d{8}\b/gi) || []).map(x => x.toUpperCase().replace(/NCT0*/, 'NCT').padStart(0)))];
  const nctIds = [...new Set(t.match(/\bNCT\d{8}\b/gi) || [])];
  if (nctIds.length > 1) add('major', `More than one trial registration ID is cited (${nctIds.join(', ')}) — check whether results from separate trials are being combined or split.`, '');
  const pat = [
    [/\b(secondary|post[- ]hoc|exploratory) analysis of\b/i, 'Describes itself as a secondary/post-hoc analysis of another study — verify it is not double-counting a primary report.'],
    [/\b(sub-?study|ancillary study|companion (paper|study|article)|part of (a|the) (larger|parent))\b/i, 'Describes itself as a sub-study / companion to a parent study — check for overlapping participants with sibling papers.'],
    [/\b(previously (reported|published|described)|as (we|previously) (reported|described)|same (cohort|sample|dataset|participants))\b/i, 'Refers to a previously reported cohort/sample — overlap with earlier papers is possible (salami slicing risk).'],
    [/\b(pooled|combined) (data|analysis|cohort) (from|of)\b/i, 'Pools data from multiple sources — confirm each source is reported once, not re-used.'],
  ];
  for (const [re, msg] of pat) { const s = sents.find(x => re.test(x)); if (s) add('minor', msg, s); }
  return { flags, nctIds };
}
function siblingCard(doc) {
  const S = siblingSignals(doc);
  const card = h('div', { class: 'card' }, h('h3', {}, 'Sibling publications & duplicate-reporting check'),
    h('p', { class: 'meta' }, 'Looks for signs that this paper shares a dataset or cohort with other publications (salami slicing, duplicate or split reporting). In-text signals below; use the search to look for other papers from the same registered trial.'));
  if (S.flags.length) card.append(h('ul', { class: 'gaplist' }, ...S.flags.map(f => h('li', {}, h('span', { class: 'chip ' + (f.sev === 'major' ? 'warn' : '') }, f.sev), ' ', f.text, f.ev ? h('div', { class: 'ev' }, '“' + f.ev + '…”') : null))));
  else card.append(h('div', { class: 'note' }, '✓ No in-text signal of duplicate or split reporting (secondary analysis, shared cohort, multiple trial IDs). Absence of a signal is not proof of none.'));
  if (S.nctIds.length) {
    const out = h('div', { class: 'regout' });
    const btn = h('button', { class: 'btn small', type: 'button' }, `Find other papers citing ${S.nctIds[0]}`);
    btn.onclick = async () => { btn.disabled = true; out.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Searching OpenAlex…'));
      try { const { oaUrl } = await import('./api.js'); const url = `https://api.openalex.org/works?search=${encodeURIComponent(S.nctIds[0])}&per-page=10&select=display_name,publication_year,doi,id`;
        let j; try { j = await (await fetch(oaUrl(url), { signal: AbortSignal.timeout(9000) })).json(); } catch { j = await (await fetch(url, { signal: AbortSignal.timeout(9000) })).json(); }
        const works = (j.results || []).filter(w => (w.display_name || '').toLowerCase() !== String(doc.title).toLowerCase());
        if (!works.length) out.replaceChildren(h('p', { class: 'note' }, 'No other indexed papers mention this trial ID. Sibling papers may still exist under different wording.'));
        else out.replaceChildren(h('p', { class: 'meta' }, `${works.length} other work(s) mention ${S.nctIds[0]} — potential sibling publications from the same trial (verify overlap):`),
          h('ul', { class: 'gaplist' }, ...works.slice(0, 8).map(w => h('li', {}, w.doi ? h('a', { href: w.doi, target: '_blank', rel: 'noopener noreferrer' }, w.display_name) : w.display_name, h('span', { class: 'meta' }, ` · ${w.publication_year || ''}`)))));
      } catch (e) { out.replaceChildren(h('div', { class: 'note bad' }, 'Search failed: ' + e.message)); } finally { btn.disabled = false; }
    };
    card.append(h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, btn), out);
  }
  return card;
}

// ---------- Topic landscape & trends (§26): where the paper sits, how fast the field moves, currency ----------
function topicKeywords(doc) {
  const t = (doc.title + ' ' + (doc.sections.find(s => /abstract/i.test(s.title)) || {}).text || '').toLowerCase();
  const stop = CE_STOP; const freq = {};
  (t.match(/[a-z][a-z-]{3,}/g) || []).forEach(w => { if (!stop.has(w) && w.length > 4) freq[w] = (freq[w] || 0) + 1; });
  return Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 4).map(x => x[0]);
}
// Interactive SVG line chart for the topic trend: labelled X (year) + Y (publications) axes with ticks and gridlines,
// a hover tooltip giving each year's exact count, and a clickable source reference. Theme-aware (CSS tokens). No data
// is invented — it plots exactly the year→count pairs OpenAlex returned.
function trendChart(points, { xlabel = 'Year', ylabel = 'Publications', sourceUrl = '', worksUrl = '' } = {}) {
  const pts = (points || []).map(p => ({ x: +p.x, y: +p.y })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
  const wrap = h('div', { class: 'trendchart' });
  if (pts.length < 2) { wrap.append(h('p', { class: 'note' }, 'Not enough points to plot a line.')); return wrap; }
  const W = 560, H = 300, L = 58, R = 16, T = 14, Bm = 44, pw = W - L - R, ph = H - T - Bm;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const xlo = Math.min(...xs), xhi = Math.max(...xs), yhi = Math.max(...ys) || 1, ylo = 0;
  const sx = v => L + (v - xlo) / ((xhi - xlo) || 1) * pw, sy = v => T + ph - (v - ylo) / ((yhi - ylo) || 1) * ph;
  const fmtN = v => v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : v >= 1e3 ? (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(Math.round(v));
  const NS = 'http://www.w3.org/2000/svg';
  const el = (n, a = {}) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const txt = (s, a) => { const e = el('text', a); e.textContent = s; return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trendsvg', preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': 'Publications per year on this topic' });
  // Y gridlines + ticks
  for (let i = 0; i <= 4; i++) { const v = ylo + (yhi - ylo) * i / 4, Y = sy(v);
    svg.append(el('line', { x1: L, y1: Y, x2: L + pw, y2: Y, class: 'trendgrid' }));
    svg.append(txt(fmtN(v), { x: L - 9, y: Y, class: 'trendtick', 'text-anchor': 'end', 'dominant-baseline': 'middle' })); }
  // X ticks (years)
  const step = Math.max(1, Math.ceil((xhi - xlo) / 8));
  for (let v = xlo; v <= xhi; v += step) { const X = sx(v);
    svg.append(el('line', { x1: X, y1: T + ph, x2: X, y2: T + ph + 4, class: 'trendaxis' }));
    svg.append(txt(String(Math.round(v)), { x: X, y: T + ph + 18, class: 'trendtick', 'text-anchor': 'middle' })); }
  // axes
  svg.append(el('line', { x1: L, y1: T, x2: L, y2: T + ph, class: 'trendaxis' }));
  svg.append(el('line', { x1: L, y1: T + ph, x2: L + pw, y2: T + ph, class: 'trendaxis' }));
  svg.append(txt(xlabel, { x: L + pw / 2, y: H - 6, class: 'trendlabel', 'text-anchor': 'middle' }));
  svg.append(txt(ylabel, { x: 15, y: T + ph / 2, class: 'trendlabel', 'text-anchor': 'middle', transform: `rotate(-90 15 ${T + ph / 2})` }));
  // area + line + dots
  const dline = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`).join(' ');
  svg.append(el('path', { d: `${dline} L ${sx(xhi).toFixed(1)} ${(T + ph).toFixed(1)} L ${sx(xlo).toFixed(1)} ${(T + ph).toFixed(1)} Z`, class: 'trendarea' }));
  svg.append(el('path', { d: dline, class: 'trendline' }));
  pts.forEach(p => svg.append(el('circle', { cx: sx(p.x), cy: sy(p.y), r: 2.5, class: 'trenddot' })));
  // hover guide + focus + tooltip
  const guide = el('line', { class: 'trendguide', y1: T, y2: T + ph, opacity: 0 });
  const focus = el('circle', { r: 4.5, class: 'trendfocus', opacity: 0 });
  const overlay = el('rect', { x: L, y: T, width: pw, height: ph, fill: 'transparent', style: 'cursor:crosshair' });
  svg.append(guide, focus, overlay);
  const tip = h('div', { class: 'trendtip' });
  const move = (cx) => { const r = svg.getBoundingClientRect(); if (!r.width) return;
    const vx = (cx - r.left) / r.width * W; let best = pts[0], bd = Infinity;
    for (const p of pts) { const dd = Math.abs(sx(p.x) - vx); if (dd < bd) { bd = dd; best = p; } }
    const X = sx(best.x), Y = sy(best.y);
    guide.setAttribute('x1', X); guide.setAttribute('x2', X); guide.setAttribute('opacity', 1);
    focus.setAttribute('cx', X); focus.setAttribute('cy', Y); focus.setAttribute('opacity', 1);
    tip.textContent = `${best.x} · ${best.y.toLocaleString()} publications`;
    tip.style.left = (X / W * r.width) + 'px'; tip.style.top = (Y / H * r.height - 12) + 'px'; tip.classList.add('on'); };
  const leave = () => { guide.setAttribute('opacity', 0); focus.setAttribute('opacity', 0); tip.classList.remove('on'); };
  overlay.addEventListener('mousemove', e => move(e.clientX));
  overlay.addEventListener('mouseleave', leave);
  overlay.addEventListener('touchstart', e => { if (e.touches[0]) move(e.touches[0].clientX); }, { passive: true });
  overlay.addEventListener('touchmove', e => { if (e.touches[0]) { move(e.touches[0].clientX); e.preventDefault(); } });
  wrap.append(h('div', { class: 'trendplot' }, svg, tip));
  if (sourceUrl || worksUrl) wrap.append(h('p', { class: 'meta trendsrc' }, 'Data: ',
    h('a', { href: worksUrl || sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'OpenAlex — works per year'),
    sourceUrl ? h('span', {}, ' · ', h('a', { href: sourceUrl, target: '_blank', rel: 'noopener noreferrer' }, 'live query (JSON)')) : null,
    ' · hover a point for the exact count.'));
  return wrap;
}
function topicCard(doc) {
  const kw = topicKeywords(doc);
  const card = h('div', { class: 'card' }, h('h3', {}, 'Topic landscape & currency'),
    h('p', { class: 'meta' }, 'Where this paper sits in its field: how much is published on the topic each year, whether the field is growing or mature, and whether newer evidence may have superseded it. Topic is matched from the title/abstract keywords (approximate); fetched live from OpenAlex on request.'));
  if (!kw.length) { card.append(h('div', { class: 'note' }, 'Not enough title/abstract text to identify a topic.')); return card; }
  const out = h('div', { class: 'regout' });
  card.append(h('div', { class: 'chips' }, h('span', { class: 'meta' }, 'Topic keywords: '), ...kw.map(k => h('span', { class: 'chip' }, k))));
  const btn = h('button', { class: 'btn small', type: 'button', style: 'margin-top:8px' }, 'Build the topic landscape');
  btn.onclick = async () => { btn.disabled = true; out.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Querying OpenAlex…'));
    try {
      const { oaUrl } = await import('./api.js'); const q = encodeURIComponent(kw.slice(0, 3).join(' '));
      const grab = async u => { try { return await (await fetch(oaUrl(u), { signal: AbortSignal.timeout(10000) })).json(); } catch { return await (await fetch(u, { signal: AbortSignal.timeout(10000) })).json(); } };
      const trend = await grab(`https://api.openalex.org/works?search=${q}&group_by=publication_year`);
      const rev = await grab(`https://api.openalex.org/works?search=${q}&filter=type:review,from_publication_date:${new Date().getFullYear() - 2}-01-01&per-page=5&select=display_name,publication_year,doi`);
      const groups = (trend.group_by || []).map(g => ({ y: +g.key, n: g.count })).filter(g => g.y >= 2000 && g.y <= new Date().getFullYear()).sort((a, b) => a.y - b.y);
      const total = groups.reduce((a, g) => a + g.n, 0);
      const last3 = groups.filter(g => g.y >= new Date().getFullYear() - 3).reduce((a, g) => a + g.n, 0);
      const prev3 = groups.filter(g => g.y >= new Date().getFullYear() - 6 && g.y < new Date().getFullYear() - 3).reduce((a, g) => a + g.n, 0);
      const slope = prev3 ? (last3 - prev3) / prev3 : 0;
      const status = !total ? 'Unknown' : slope > 0.25 ? 'Growing' : slope < -0.25 ? 'Declining' : last3 > 0 ? 'Mature' : 'Emerging';
      const paperYear = +doc.year || null; const newer = (rev.results || []).filter(r => !paperYear || (r.publication_year || 0) >= paperYear);
      let chart = null; try { chart = trendChart(groups.map(g => ({ x: g.y, y: g.n })), { xlabel: 'Year', ylabel: 'Publications', sourceUrl: `https://api.openalex.org/works?search=${q}&group_by=publication_year`, worksUrl: `https://openalex.org/works?page=1&filter=default.search%3A${q}` }); } catch {}
      out.replaceChildren(
        h('div', { class: 'chips' }, h('span', { class: 'chip ' + (status === 'Growing' ? 'ok' : status === 'Declining' ? 'warn' : '') }, 'Field: ' + status),
          h('span', { class: 'chip' }, `${total.toLocaleString()} works (2000–now)`), h('span', { class: 'chip' }, `${last3.toLocaleString()} in the last 3 years`)),
        chart ? h('div', { style: 'margin-top:10px' }, h('h4', { class: 'trendtitle' }, 'Publications per year on this topic'), chart) : null,
        newer.length ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '⚠ Possible newer evidence (currency)'),
          h('p', { class: 'meta' }, 'Recent reviews on this topic that may supersede this paper — check whether they change the conclusion:'),
          h('ul', { class: 'gaplist' }, ...newer.slice(0, 5).map(r => h('li', {}, r.doi ? h('a', { href: r.doi, target: '_blank', rel: 'noopener noreferrer' }, r.display_name) : r.display_name, h('span', { class: 'meta' }, ` · ${r.publication_year || ''}`))))) : h('p', { class: 'note', style: 'margin-top:8px' }, 'No very recent review surfaced for these keywords. (Keyword match is approximate.)'),
        h('p', { class: 'meta' }, 'Volumes and reviews from OpenAlex, matched by keyword — a landscape sketch, not a systematic search.'));
    } catch (e) { out.replaceChildren(h('div', { class: 'note bad' }, 'Could not build the landscape: ' + e.message)); } finally { btn.disabled = false; }
  };
  card.append(h('div', { class: 'row', style: 'gap:8px' }, btn), out);
  return card;
}

// ---------- Systematic-review & meta-analysis visuals (§33.7): funnel+Egger, p-curve, leave-one-out, heterogeneity, PRISMA, GRADE ----------
const srFmt = v => Number.isFinite(v) ? (+v.toFixed(2)).toString() : '—';
const tcrit = df => { const T = { 1: 12.71, 2: 4.3, 3: 3.18, 4: 2.78, 5: 2.57, 6: 2.45, 7: 2.36, 8: 2.31, 9: 2.26, 10: 2.23, 12: 2.18, 15: 2.13, 20: 2.09, 25: 2.06, 30: 2.04 }; if (df <= 0) return 1.96; if (T[df]) return T[df]; if (df > 30) return 1.96; const ks = Object.keys(T).map(Number).filter(k => k <= df); return T[ks[ks.length - 1]] || 2.04; };
function metaExtract(doc) {
  const t = doc.fullText;
  const isRatio = (t.match(/\b(odds ratio|risk ratio|hazard ratio|rate ratio|\bOR\b|\bRR\b|\bHR\b|\bIRR\b)/gi) || []).length >= (t.match(/\b(mean difference|standardi[sz]ed mean difference|\bSMD\b|\bWMD\b|\bMD\b|cohen)/gi) || []).length;
  const studies = []; const re = /(-?\d+\.\d+)\s*[\(\[]\s*(?:95\s*%?\s*(?:CI|confidence interval)?\s*[:,]?\s*)?(-?\d+\.\d+)\s*(?:to|,|–|—|-)\s*(-?\d+\.\d+)\s*[\)\]]/gi;
  let m, i = 0;
  while ((m = re.exec(t))) {
    const est = +m[1], lo = +m[2], hi = +m[3];
    if (!(lo <= est + 1e-9 && est <= hi + 1e-9 && lo < hi)) continue;
    if (isRatio && lo <= 0) continue;
    const pre = t.slice(Math.max(0, m.index - 44), m.index);
    if (/\b(pooled|overall|summary|combined|total|random[- ]effects?|fixed[- ]effects?|meta[- ]analy)\b[^.]{0,30}$/i.test(pre)) continue; // skip the review's own pooled estimate
    const lm = pre.match(/([A-Z][A-Za-z'’.\-]+(?:\s+(?:et al\.?|and|&)\s+[A-Z][A-Za-z'’.\-]+)?(?:\s*,?\s*\d{4}[a-z]?)?)\s*$/);
    studies.push({ label: lm ? lm[1].trim().slice(0, 32) : 'Study ' + (i + 1), est, lo, hi });
    i++; if (studies.length >= 60) break;
  }
  const seen = new Set(); const uniq = studies.filter(s => { const k = s.est + '|' + s.lo + '|' + s.hi; if (seen.has(k)) return false; seen.add(k); return true; });
  const pvals = []; for (const mm of t.matchAll(/\bp\s*=\s*(0?\.\d+)\b/gi)) { const p = +mm[1]; if (p > 0 && p < 0.05) pvals.push(p); }
  const num = re2 => { const mm = t.match(re2); return mm ? +mm[1].replace(/,/g, '') : null; };
  const prisma = {
    identified: num(/(\d[\d,]*)\s+(?:records|citations|studies|articles|reports|references)\s+(?:were\s+)?(?:identified|retrieved|found)/i),
    duplicates: num(/(\d[\d,]*)\s+duplicates?/i),
    screened: num(/(\d[\d,]*)\s+(?:records|titles|abstracts|studies)\s+(?:were\s+)?screened/i),
    fulltext: num(/(\d[\d,]*)\s+(?:full[- ]text|reports)\s+(?:articles?\s+)?(?:were\s+)?(?:assessed|reviewed|retrieved|sought)/i),
    included: num(/(\d[\d,]*)\s+studies\s+(?:were\s+)?(?:included|eligible)/i),
    excluded: [...t.matchAll(/(\d[\d,]*)\s+(?:were\s+)?excluded/gi)].map(x => +x[1].replace(/,/g, '')),
  };
  const grade = [...t.matchAll(/\b(high|moderate|low|very low)[- ]?(?:certainty|quality)(?:\s+(?:of\s+)?evidence)?/gi)].map(x => x[1].toLowerCase());
  return { isRatio, studies: uniq, pvals, prisma, grade };
}
function metaStats(studies, isRatio) {
  const z = 1.959964;
  const rows = studies.map(s => { const y = isRatio ? Math.log(s.est) : s.est; const se = (isRatio ? Math.log(s.hi) - Math.log(s.lo) : s.hi - s.lo) / (2 * z); return { ...s, y, se, w: se > 0 ? 1 / (se * se) : 0 }; }).filter(r => r.w > 0 && Number.isFinite(r.y));
  const k = rows.length; if (k < 2) return null;
  const Sw = rows.reduce((a, r) => a + r.w, 0); const ybar = rows.reduce((a, r) => a + r.w * r.y, 0) / Sw;
  const Q = rows.reduce((a, r) => a + r.w * (r.y - ybar) ** 2, 0); const df = k - 1; const I2 = Q > 0 ? Math.max(0, (Q - df) / Q) * 100 : 0;
  const C = Sw - rows.reduce((a, r) => a + r.w * r.w, 0) / Sw; const tau2 = C > 0 ? Math.max(0, (Q - df) / C) : 0;
  const Sw2 = rows.reduce((a, r) => a + 1 / (r.se * r.se + tau2), 0); const ybarR = rows.reduce((a, r) => a + (1 / (r.se * r.se + tau2)) * r.y, 0) / Sw2; const seR = Math.sqrt(1 / Sw2);
  const tc = tcrit(df); const spread = Math.sqrt(tau2 + seR * seR); const bt = v => isRatio ? Math.exp(v) : v;
  const pooled = { est: bt(ybarR), lo: bt(ybarR - z * seR), hi: bt(ybarR + z * seR) };
  const pred = { lo: bt(ybarR - tc * spread), hi: bt(ybarR + tc * spread) };
  let egger = null;
  if (k >= 3) { const xs = rows.map(r => 1 / r.se), ys = rows.map(r => r.y / r.se), n = k; const Sx = xs.reduce((a, b) => a + b, 0), Sy = ys.reduce((a, b) => a + b, 0), Sxx = xs.reduce((a, b) => a + b * b, 0), Sxy = xs.reduce((a, b, idx) => a + b * ys[idx], 0); const den = n * Sxx - Sx * Sx;
    if (den !== 0 && n > 2) { const b = (n * Sxy - Sx * Sy) / den, a = (Sy - b * Sx) / n; const res = ys.map((yy, idx) => yy - (a + b * xs[idx])); const s2 = res.reduce((s, r) => s + r * r, 0) / (n - 2); const seA = Math.sqrt(s2 * Sxx / den); const tA = seA > 0 ? a / seA : 0; egger = { intercept: a, t: tA, p: pFromT(Math.abs(tA), n - 2), asym: pFromT(Math.abs(tA), n - 2) < 0.1 }; } }
  return { rows, k, pooled, pred, I2: Math.round(I2), tau2, egger, isRatio };
}
function leaveOneOut(rows, isRatio) {
  const z = 1.959964, bt = v => isRatio ? Math.exp(v) : v;
  return rows.map((_, idx) => { const sub = rows.filter((__, j) => j !== idx); const Sw = sub.reduce((a, r) => a + r.w, 0); const ybar = sub.reduce((a, r) => a + r.w * r.y, 0) / Sw; const Q = sub.reduce((a, r) => a + r.w * (r.y - ybar) ** 2, 0); const dfj = sub.length - 1; const C = Sw - sub.reduce((a, r) => a + r.w * r.w, 0) / Sw; const tau2 = C > 0 ? Math.max(0, (Q - dfj) / C) : 0; const Sw2 = sub.reduce((a, r) => a + 1 / (r.se * r.se + tau2), 0); const yr = sub.reduce((a, r) => a + (1 / (r.se * r.se + tau2)) * r.y, 0) / Sw2; const seR = Math.sqrt(1 / Sw2); return { label: rows[idx].label, est: bt(yr), lo: bt(yr - z * seR), hi: bt(yr + z * seR) }; });
}
function prismaFlow(p) {
  const boxes = [['Identified', p.identified], ['After duplicates removed', p.identified != null && p.duplicates != null ? p.identified - p.duplicates : null], ['Screened', p.screened], ['Full-text assessed', p.fulltext], ['Included', p.included]].filter(b => b[1] != null);
  if (boxes.length < 2) return null;
  const flags = [];
  if (p.identified != null && p.duplicates != null && p.screened != null && (p.identified - p.duplicates) !== p.screened) flags.push(`Identified − duplicates (${p.identified}−${p.duplicates}=${p.identified - p.duplicates}) does not equal screened (${p.screened}).`);
  if (p.fulltext != null && p.included != null && p.included > p.fulltext) flags.push(`Included (${p.included}) exceeds full-text assessed (${p.fulltext}).`);
  const totalExcluded = (p.excluded || []).reduce((a, b) => a + b, 0);
  const W = 560, bh = 46, gap = 24, H = boxes.length * (bh + gap) + 6; const accent = vcol('--accent', '#e0563f'), text = vcol('--text', '#222'); const parts = [];
  boxes.forEach(([lab, n], i) => { const y = 6 + i * (bh + gap); parts.push(`<rect x="140" y="${y}" width="280" height="${bh}" rx="10" fill="${accent}1f" stroke="${accent}" stroke-opacity=".7"/><text x="280" y="${y + 19}" font-size="11" font-weight="600" text-anchor="middle" fill="${text}">${lab}</text><text x="280" y="${y + 36}" font-size="13" font-weight="800" text-anchor="middle" fill="${accent}">n = ${n.toLocaleString()}</text>`); if (i < boxes.length - 1) { const ay = y + bh, aye = y + bh + gap; parts.push(`<line x1="280" y1="${ay}" x2="280" y2="${aye - 7}" stroke="${text}" stroke-opacity=".5" stroke-width="1.5"/><polygon points="275,${aye - 7} 285,${aye - 7} 280,${aye}" fill="${text}" fill-opacity=".6"/>`); } });
  const svg = svgEl(`<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" role="img" aria-label="PRISMA flow rebuilt">${parts.join('')}</svg>`);
  return h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'PRISMA flow (rebuilt from reported counts)'), h('div', { class: 'proofscroll' }, svg),
    totalExcluded ? h('p', { class: 'meta' }, `${totalExcluded.toLocaleString()} record(s) reported excluded in total.`) : null,
    flags.length ? h('ul', { class: 'gaplist' }, ...flags.map(f => h('li', {}, h('span', { class: 'chip warn' }, 'check'), ' ', f))) : h('div', { class: 'note' }, '✓ The reported counts reconcile.'));
}
function systematicReviewCard(doc, rep) {
  const type = rep.guidelines.type; const M = metaExtract(doc);
  const isSR = /systematic review|meta.?analysis/i.test(type + ' ' + doc.fullText.slice(0, 600));
  const enough = M.studies.length >= 3;
  if (!isSR && !enough && M.pvals.length < 5 && M.prisma.identified == null && !M.grade.length) return null;
  const card = h('div', { class: 'card' }, h('h3', {}, 'Systematic review & meta-analysis visuals'),
    h('p', { class: 'meta' }, 'For reviews and meta-analyses: a publication-bias funnel with an Egger test, a p-curve, a leave-one-out sensitivity plot, pooled effect with heterogeneity and a prediction interval, a rebuilt PRISMA flow, and a GRADE summary. Built from numbers extracted from the text — approximate; read the forest plot and tables to confirm.'));
  const mount = h('div', {}, h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Building the meta-analysis visuals…'));
  card.append(mount);
  (async () => {
    let viz; try { viz = await import('./statviz.js'); } catch { viz = {}; }
    const stats = enough ? metaStats(M.studies, M.isRatio) : null; const blocks = []; const measure = M.isRatio ? 'Ratio' : 'Effect';
    if (stats) {
      try { const fp = viz.forestPlot(stats.rows.map(r => ({ label: r.label, est: r.est, lo: r.lo, hi: r.hi, weight: r.w })), { log: M.isRatio, measure, title: `Pooled effect — random effects, k=${stats.k}`, pooled: { label: 'Pooled', est: stats.pooled.est, lo: stats.pooled.lo, hi: stats.pooled.hi } });
        blocks.push(h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Pooled effect & heterogeneity'), h('div', { class: 'proofscroll' }, fp),
          h('div', { class: 'chips' }, h('span', { class: 'chip ' + (stats.I2 >= 75 ? 'warn' : stats.I2 >= 50 ? '' : 'ok') }, `I² = ${stats.I2}%`), h('span', { class: 'chip' }, `pooled ${srFmt(stats.pooled.est)} (${srFmt(stats.pooled.lo)}–${srFmt(stats.pooled.hi)})`), h('span', { class: 'chip' }, `95% prediction interval ${srFmt(stats.pred.lo)}–${srFmt(stats.pred.hi)}`)),
          h('p', { class: 'meta' }, stats.I2 >= 75 ? 'High heterogeneity (I² ≥ 75%) — pooling may not be appropriate; the prediction interval shows where a new study’s true effect could plausibly lie.' : 'The prediction interval is wider than the confidence interval — it shows the spread of true effects across settings, not just the uncertainty of the mean.'))); } catch (e) { }
      try { const fn = viz.funnel(stats.rows.map(r => ({ est: r.est, sei: r.se })), { est: stats.pooled.est }, { log: M.isRatio }); const eg = stats.egger;
        blocks.push(h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Publication bias — funnel plot & Egger test'), h('div', { class: 'proofscroll' }, fn),
          h('p', { class: 'meta' }, stats.k < 10 ? `With fewer than 10 studies, funnel-plot asymmetry tests are unreliable${eg ? ` (Egger intercept ${srFmt(eg.intercept)}, p = ${eg.p.toFixed(3)})` : ''} — read as indicative only.` : (eg && eg.asym ? `Egger test suggests asymmetry (intercept ${srFmt(eg.intercept)}, p = ${eg.p.toFixed(3)}) — possible small-study or publication-bias effect.` : `No strong funnel asymmetry${eg ? ` (Egger p = ${eg.p.toFixed(3)})` : ''}.`)))); } catch (e) { }
      try { const loo = leaveOneOut(stats.rows, M.isRatio); const fp2 = viz.forestPlot(loo.map(r => ({ label: '− ' + r.label, est: r.est, lo: r.lo, hi: r.hi })), { log: M.isRatio, measure, title: 'Leave-one-out (pooled with each study removed)' });
        const ests = loo.map(r => r.est); const swing = ests.length ? (Math.max(...ests) - Math.min(...ests)) / (stats.pooled.est || 1) : 0;
        blocks.push(h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Leave-one-out sensitivity'), h('div', { class: 'proofscroll' }, fp2),
          h('p', { class: 'meta' }, swing > 0.2 ? 'Removing one study shifts the pooled estimate noticeably — the result leans on individual studies.' : 'The pooled estimate is stable when any single study is removed.'))); } catch (e) { }
    } else if (isSR) blocks.push(h('div', { class: 'note' }, `Only ${M.studies.length} study-level effect estimate(s) with a confidence interval were found in the text — not enough to pool or draw a funnel. Paste the forest-plot data (effect and 95% CI per study) to enable the pooled visuals.`));
    if (M.pvals.length >= 3) { try { const low = M.pvals.filter(p => p < 0.025).length, high = M.pvals.length - low; const hist = viz.histogram ? viz.histogram(M.pvals, { title: 'P-curve — significant p-values', bins: 5, xlabel: 'p-value' }) : null;
      blocks.push(h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'P-curve'), hist ? h('div', { class: 'proofscroll' }, hist) : null,
        h('p', { class: 'meta' }, `${M.pvals.length} significant p-values. ` + (low > high ? 'Right-skewed (more values near 0) — consistent with a genuine effect (evidential value).' : 'Flat or left-skewed — a pattern also seen with selective reporting / p-hacking; interpret with caution.')))); } catch (e) { } }
    const pf = prismaFlow(M.prisma); if (pf) blocks.push(pf);
    if (M.grade.length) { const counts = {}; M.grade.forEach(g => counts[g] = (counts[g] || 0) + 1); const high = counts['high'] || 0;
      blocks.push(h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'GRADE certainty of evidence'), h('div', { class: 'chips' }, ...Object.entries(counts).map(([g, n]) => h('span', { class: 'chip ' + (g === 'high' ? 'ok' : g === 'low' || g === 'very low' ? 'warn' : '') }, `${g}: ${n}`))),
        h('p', { class: 'meta' }, high ? 'Some outcomes are rated high certainty — check the downgrading for risk of bias, inconsistency, indirectness, imprecision and publication bias is justified.' : 'Certainty ratings extracted from the text; verify each against the GRADE evidence profile.'))); }
    mount.replaceChildren(...(blocks.filter(Boolean).length ? blocks.filter(Boolean) : [h('div', { class: 'note' }, 'No extractable meta-analysis data (study effects, p-values, PRISMA counts or GRADE ratings) was found in the text.')]));
  })();
  return card;
}

// ---------- Image integrity & figure similarity (§25.1 / §33 image-forensics): local, in-browser ----------
function wrapCanvas(cv) { const d = h('div', { class: 'proofscroll' }); cv.style.maxWidth = '100%'; cv.style.height = 'auto'; cv.style.borderRadius = '8px'; d.append(cv); return d; }
// Fetch a figure's bytes through the Evidara worker (the PMC OA archive sends no CORS headers, so the browser cannot
// read figure pixels directly). Tries each candidate URL; returns the first that comes back as a real image blob.
async function fetchFigureBlob(cands) {
  const { CONFIG } = await import('./config.js');
  if (!CONFIG.apiUrl || !cands || !cands.length) return null;
  for (const u of cands) {
    try { const r = await fetch(CONFIG.apiUrl.replace(/\/$/, '') + '/figproxy?src=' + encodeURIComponent(u), { signal: AbortSignal.timeout(20000) });
      if (r.ok) { const b = await r.blob(); if (b && b.size > 200 && /^image\//.test(b.type)) return b; } } catch { /* try next */ }
  }
  return null;
}
const median = a => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
// Plain-language reading for one figure. Published figures are JPEG-compressed and often structurally repetitive, so
// absolute error-level / copy-move numbers run high on perfectly normal figures — the honest signal is a figure that
// clearly STANDS OUT from the paper's own other figures, plus genuine cross-figure duplicates.
function figInterpretation(kind, elar, cm, meta, standsOut, elaMed) {
  const parts = [];
  if (elar) parts.push(standsOut
    ? `its error-level score (${elar.score}) is clearly higher than the other figures in this paper${elaMed ? ` (around ${elaMed})` : ''} — compression is uneven across it, which can mark a pasted or locally-edited area, though a sharp inset, legend box or heavy crop can do the same`
    : `its error-level score (${elar.score}) sits in the normal range for this paper’s figures${elaMed ? ` (around ${elaMed})` : ''}; published figures are JPEG-compressed, which keeps these scores naturally high, so it is not a concern by itself`);
  if (cm && cm.count) parts.push(`copy-move screening found ${cm.count} repeated textured block${cm.count === 1 ? '' : 's'} within it — structured figures (charts, spectra, molecular diagrams) repeat a lot of texture, so a high count is usually the figure’s own content rather than a duplicated region; use the overlay to see where`);
  if (meta.editors.length) parts.push(`the file was saved with ${meta.editors.join(', ')}, which is normal for figures`);
  const lead = standsOut ? 'Worth a visual check: ' : (elaMed ? 'Looks typical for this paper: ' : 'Screened: ');
  return lead + parts.join('; ') + '. These are screening signals for inspection, not findings of misconduct — confirm anything that matters against the original figure file.';
}
function imageIntegrityCard(doc) {
  const card = h('div', { class: 'card' }, h('h3', {}, 'Image integrity & figure similarity'),
    h('p', { class: 'meta' }, 'Screens figures for manipulation and duplication: error-level analysis (edited regions), copy-move / clone detection (duplicated regions such as a repeated blot band), perceptual-hash matching across figures (a reused image), and editing-software metadata. It reads this paper’s own open-access figures where available, and you can add any image from your device. Everything runs in your browser — nothing is sent anywhere. Published figures are compressed and repetitive, so Evidara compares each figure against the others in the same paper and highlights only ones that stand out, plus near-duplicate pairs. These are indicators for inspection, not proof: a flagged figure needs an expert. Full text/image similarity against the published literature needs a licensed service (iThenticate / Proofig-type).'));
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const drop = h('div', { class: 'imgdrop', tabindex: 0, role: 'button' }, h('b', {}, 'Add your own figure images'), h('div', { class: 'meta' }, 'Click or drop PNG/JPG figures here (e.g. saved from the PDF) — nothing leaves your browser.'));
  const summary = h('div', { class: 'imgsummary' });
  const out = h('div', { class: 'imgout' }); const dupBox = h('div', {});
  let baseline = null; // {elaMed, elaThresh} computed from the paper's own figures, reused for later uploads
  const store = []; const hamL = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; return d; };
  function renderDup() {
    const pairs = [];
    for (let i = 0; i < store.length; i++) for (let j = i + 1; j < store.length; j++) { const d = hamL(store[i].dhash, store[j].dhash); if (d <= 10) pairs.push([store[i].name, store[j].name, d]); }
    dupBox.replaceChildren(pairs.length ? h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, '⚠ Near-duplicate figures'),
      h('ul', { class: 'gaplist' }, ...pairs.map(([a, b, d]) => h('li', {}, `“${a}” and “${b}” are near-identical (hamming ${d}/64) — check for an accidentally reused or duplicated figure.`))))
      : (store.length > 1 ? h('p', { class: 'note' }, '✓ No near-duplicate figures among those screened.') : null));
  }
  // Run the forensics on one blob and return its raw data (no verdict yet — the verdict needs the paper baseline).
  async function screenBlob(F, blob, name, kind) {
    const img = await F.loadImageFile(blob); const dh = F.dHash(img); const meta = await F.readMeta(blob);
    const elar = await F.ela(img); const cm = F.copyMove(img);
    store.push({ name, dhash: dh, kind });
    let thumbUrl = ''; try { thumbUrl = URL.createObjectURL(blob); } catch { }
    return { name, kind, dh, meta, elar, cm, thumbUrl };
  }
  // Robust baseline across a set of figures: a figure "stands out" only if its error-level score is a clear outlier
  // above its siblings (median + 4·MAD, or 45% over the median). Needs ≥4 figures to compare, else no verdict.
  function computeBaseline(results) {
    const vals = results.map(r => r.elar ? r.elar.score : null).filter(v => v != null);
    if (vals.length < 4) return null;
    const med = median(vals); const mad = median(vals.map(v => Math.abs(v - med)));
    return { elaMed: +med.toFixed(1), elaThresh: Math.max(med * 1.45, med + 4 * 1.4826 * mad) };
  }
  // Render one figure's result card. Returns true if it stood out.
  function renderResult(d) {
    const standsOut = !!(baseline && d.elar && d.elar.score >= baseline.elaThresh);
    const chipCls = standsOut ? 'warn' : (baseline ? 'ok' : '');
    const chipTxt = standsOut ? 'stands out' : (baseline ? 'typical' : 'screened');
    out.append(h('div', { class: 'imgrow' },
      h('div', { class: 'imgcardhead' },
        d.thumbUrl ? h('img', { class: 'imgthumb', src: d.thumbUrl, alt: d.name, loading: 'lazy' }) : null,
        h('div', { class: 'imgcardmeta' }, h('b', {}, d.name),
          h('div', { class: 'meta' }, `${d.kind} · ${d.meta.type}${d.meta.hasExif ? ' · EXIF' : ''} · phash ${d.dh.slice(0, 12)}…`),
          h('span', { class: 'chip ' + chipCls }, chipTxt))),
      h('p', { class: 'imginterp' }, figInterpretation(d.kind, d.elar, d.cm, d.meta, standsOut, baseline ? baseline.elaMed : null)),
      d.elar ? h('details', { class: 'exrev' }, h('summary', {}, h('span', { class: 'exrole' }, h('b', {}, `Error-level analysis — score ${d.elar.score}`))), h('div', { class: 'exbody' }, h('p', { class: 'meta' }, 'Brighter regions compressed differently from the rest — look for a pasted area that stands out from a uniform background.'), wrapCanvas(d.elar.canvas))) : null,
      d.cm.count ? h('details', { class: 'exrev' }, h('summary', {}, h('span', { class: 'exrole' }, h('b', {}, `Copy-move overlay — ${d.cm.count} repeated block(s)`))), h('div', { class: 'exbody' }, h('p', { class: 'meta' }, 'Red boxes mark textured blocks that closely match another block elsewhere in the same image. Structured figures (charts, spectra, molecular diagrams) naturally repeat texture, so a high count is often the figure’s own content.'), wrapCanvas(d.cm.canvas))) : null,
    ));
    return standsOut;
  }
  async function handle(files) {
    let F; try { F = await import('./imgforensics.js'); } catch (e) { out.append(h('div', { class: 'note bad' }, 'Image tools failed to load: ' + e.message)); return; }
    for (const f of [...files].slice(0, 12)) {
      if (!/^image\//.test(f.type)) continue;
      const row = h('div', { class: 'imgrow' }, h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Analysing ' + f.name + '…')); out.append(row);
      try { const d = await screenBlob(F, f, f.name, 'your upload'); row.remove(); renderResult(d); }
      catch (e) { row.replaceChildren(h('div', { class: 'note bad' }, 'Could not analyse ' + f.name + ': ' + e.message)); }
    }
    renderDup();
  }
  input.onchange = () => input.files.length && handle(input.files);
  drop.onclick = () => input.click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); e.dataTransfer.files.length && handle(e.dataTransfer.files); };

  // This paper's own open-access figures (and image-form tables), ready to screen with one click.
  const paperFigs = [
    ...(doc.figures || []).filter(f => f.href).map(f => ({ label: f.label || 'Figure', caption: f.caption || '', kind: 'paper figure', cands: figCandidates(doc.pmcid, f.href) })),
    ...(doc.tables || []).filter(t => t.href).map(t => ({ label: t.label || 'Table', caption: t.caption || '', kind: 'table image', cands: figCandidates(doc.pmcid, t.href) })),
  ].filter(f => f.cands.length);
  let screened = false;
  const paperBtn = h('button', { class: 'btn', type: 'button' }, `Screen the ${paperFigs.length} figure${paperFigs.length === 1 ? '' : 's'} from this paper`);
  paperBtn.onclick = async () => {
    if (screened) return; screened = true; paperBtn.disabled = true;
    const F = await import('./imgforensics.js').catch(() => null);
    if (!F) { summary.replaceChildren(h('div', { class: 'note bad' }, 'Image tools failed to load.')); paperBtn.disabled = false; screened = false; return; }
    const total = Math.min(paperFigs.length, 16);
    const prog = h('div', { class: 'meta' }); summary.replaceChildren(prog);
    const results = []; let missing = 0;
    for (let i = 0; i < total; i++) {
      const pf = paperFigs[i];
      prog.replaceChildren(h('span', { class: 'spinner' }), ` Fetching and screening figure ${i + 1} of ${total}…`);
      const blob = await fetchFigureBlob(pf.cands);
      const name = pf.label + (pf.caption ? ' — ' + pf.caption.slice(0, 70) : '');
      if (!blob) { missing++; out.append(h('div', { class: 'imgrow' }, h('div', { class: 'note' }, `Could not fetch “${pf.label}” from the open-access archive (it may not be mirrored there yet). Save it from the PDF and add it below to screen it.`))); continue; }
      try { results.push(await screenBlob(F, blob, name, pf.kind)); } catch (e) { out.append(h('div', { class: 'imgrow' }, h('div', { class: 'note bad' }, `Could not analyse ${name}: ${e.message}`))); }
    }
    baseline = computeBaseline(results);
    let stood = 0; for (const d of results) if (renderResult(d)) stood++;
    renderDup();
    summary.replaceChildren(h('div', { class: 'proofblock' }, h('div', { class: 'prooflabel' }, 'Figure screen — summary'),
      h('p', { class: 'meta' }, `Screened ${results.length} of this paper’s ${paperFigs.length} figure${paperFigs.length === 1 ? '' : 's'}. ` +
        (baseline ? `Comparing each figure with the others in this paper, ${results.length - stood} ${results.length - stood === 1 ? 'looks' : 'look'} typical and ${stood} ${stood === 1 ? 'stands' : 'stand'} out for a visual check. ` : 'Too few readable figures to compare them against each other — see each figure’s screens below. ') +
        (missing ? `${missing} figure${missing === 1 ? ' was' : 's were'} not available in the open archive. ` : '') +
        'Error-level and copy-move numbers run naturally high on compressed, structured published figures, so only clear outliers and near-duplicate pairs are worth a closer look — none of this is proof of misconduct.')));
  };
  if (paperFigs.length) card.append(h('div', { class: 'imgpaper' },
    h('p', { class: 'meta' }, `This paper has ${paperFigs.length} open-access figure${paperFigs.length === 1 ? '' : 's'} Evidara can read directly. Screen them for manipulation, duplication and reuse — then add any others from your device.`),
    h('div', { class: 'row' }, paperBtn)));
  else card.append(h('p', { class: 'note' }, 'No open-access figure files were found for this study (it may be abstract-only, a preprint, or not mirrored). Add the figures from the PDF below to screen them.'));
  card.append(summary, drop, input, out, dupBox);
  return card;
}

// ================= Extended appraisal (advisory) — Gold-Standard Framework additions =================
// These panels are read deterministically from the text and are shown for completeness. Like the registry,
// claim-evidence and sibling panels, they are ADVISORY: none of them touches the Validity Index (Q), the
// RVVI or the reproducibility fingerprint (RV-1.0 is frozen). They add detail, not score.

// Harms & benefit balance (§38.7, Module E). Missing harms reporting in an interventional study is a MAJOR issue.
function harmsBalance(doc) {
  const t = doc.fullText; const has = re => re.test(t);
  const type = guidelinesFor(doc.design).type;
  const interventional = /Randomised controlled trial|Clinical trial/i.test(type) || /\b(intervention|treatment arm|treated with|randomi[sz]ed to|allocated to)\b/i.test(t);
  const harmsReported = has(/\b(adverse events?|adverse (?:drug )?reactions?|side[- ]effects?|\bharms?\b|serious adverse|\bSAEs?\b|treatment[- ]emergent|tolerab(?:le|ility)|safety (?:outcomes?|profile|data|monitoring|endpoints?|analysis)|complications?|withdraw(?:al|n) (?:due to|because of))\b/i);
  const harmsNone = has(/\b(no (?:serious )?adverse events?|no side[- ]effects?|well[- ]tolerated|no (?:safety )?concerns?|no harms?)\b/i);
  const nnt = (t.match(/\bnumber needed to treat\b|\bNNT\b[^.]{0,20}?\d+|\bNNT\s*(?:=|:|was|of)?\s*\d+/gi) || []);
  const nnh = (t.match(/\bnumber needed to harm\b|\bNNH\b[^.]{0,20}?\d+|\bNNH\s*(?:=|:|was|of)?\s*\d+/gi) || []);
  const absBenefit = has(/\b(absolute risk reduction|\bARR\b|absolute (?:difference|benefit|reduction))\b/i);
  const flags = [];
  if (interventional && !harmsReported) flags.push({ sev: 'major', text: 'This looks like an interventional study but no adverse-event / harms reporting was found. Harms reporting is expected (CONSORT-Harms); its absence is a major gap, not a minor one.' });
  else if (harmsReported && harmsNone) flags.push({ sev: 'note', text: 'Harms are mentioned and reported as none/well-tolerated — check this is backed by active, systematic ascertainment, not silence.' });
  else if (harmsReported) flags.push({ sev: 'ok', text: 'Adverse-event / safety reporting is present. Check it reports severity, frequency per arm and withdrawals due to harms.' });
  if (!absBenefit && interventional) flags.push({ sev: 'note', text: 'Benefit appears reported in relative terms only — add the absolute benefit (ARR) and NNT so readers can weigh it against harms.' });
  const balance = (nnt.length && nnh.length) ? `NNT and NNH are both reported — a benefit-to-harm comparison is possible (NNT: ${nnt.length}, NNH: ${nnh.length}).` : nnt.length ? 'NNT reported but no NNH — the harm side of the balance is missing.' : nnh.length ? 'NNH reported but no NNT — the benefit side of the balance is missing.' : null;
  return { interventional, harmsReported, harmsNone, nnt: nnt.length, nnh: nnh.length, absBenefit, flags, balance };
}

// Spin detection (§16, §23.3): a favourable conclusion drawn from a non-significant / null primary result,
// or emphasis shifted onto secondary / subgroup outcomes. Heuristic and advisory.
function spinSignals(doc) {
  const t = doc.fullText; const flags = [];
  const dsc = doc.sections.filter(s => /discuss|conclusion|interpret|implication/i.test(s.title)).map(s => s.text).join(' ');
  const absc = (doc.sections.find(s => /abstract|summary/i.test(s.title)) || {}).text || '';
  const concl = (dsc + ' ' + absc).trim() || t;
  const nullPrimary = /\b((?:primary (?:outcome|endpoint|end point|analysis)|main (?:outcome|endpoint))[^.]{0,80}?(?:no (?:significant|statistical)|not (?:statistically )?significant|did not (?:significantly )?(?:differ|reach|improve|change)|non-?significant|failed to (?:reach|show|demonstrate)))|(?:no (?:significant|statistical)[^.]{0,40}?(?:in|for|on)[^.]{0,30}?primary)/i.test(t) || /\bprimary (?:outcome|endpoint)[^.]{0,60}?p\s*[=>]\s*0?\.(?:0[6-9]|[1-9])/i.test(t);
  const favourable = /\b(effective|efficac|beneficial|benefit|superior|promising|favou?rable|improv(?:ed|ement)|supports? the use|recommend|should be (?:considered|used)|clinically (?:useful|meaningful)|well[- ]tolerated and effective)\b/i.test(concl);
  const secondaryEmphasis = /\b(secondary (?:outcome|endpoint|analysis)|subgroup|post[- ]?hoc|exploratory (?:outcome|analysis))[^.]{0,80}?(?:significant|improv|benefit|effective|favou?rable)\b/i.test(concl);
  if (nullPrimary && favourable) flags.push({ sev: 'major', text: 'Possible spin: the primary result appears non-significant / null, but the conclusion uses favourable wording. Check the conclusion matches the primary outcome.' });
  if (secondaryEmphasis && nullPrimary) flags.push({ sev: 'warn', text: 'Possible outcome-emphasis spin: a positive secondary / subgroup / post-hoc result is highlighted alongside a non-significant primary. Secondary findings are hypothesis-generating.' });
  const causalObs = /\b(causes?|caused|causal|leads? to|results? in)\b/i.test(concl) && /Observational study/i.test(guidelinesFor(doc.design).type);
  if (causalObs) flags.push({ sev: 'warn', text: 'Causal language in an observational design — association does not establish causation; soften unless a causal method (e.g. Mendelian randomisation, strong confounding control) is used.' });
  return { nullPrimary, favourable, flags };
}

// E-value (§38.5 / V-6.7): how strong an unmeasured confounder would have to be to explain away an observational
// association, computed deterministically from the first ratio effect and its CI (VanderWeele & Ding 2017).
function eValueFrom(doc) {
  const t = doc.fullText; const type = guidelinesFor(doc.design).type;
  if (!/Observational study/i.test(type) && !/\b(cohort|case-control|case–control|cross-section|observational|registry)\b/i.test(t)) return null;
  const m = t.match(/\b(OR|HR|RR|odds ratio|hazard ratio|risk ratio|relative risk)\b[^.\d]{0,8}(\d+(?:\.\d+)?)[\s,(]{0,6}95\s*%?\s*(?:CI|confidence interval)[^\d]{0,6}(\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)\s*\)?/i);
  if (!m) return null;
  const rr = +m[2], lo = +m[3], hi = +m[4]; if (!(rr > 0) || !(lo > 0) || !(hi > 0)) return null;
  const ev = r => { if (r <= 1) r = 1 / r; return +(r + Math.sqrt(r * (r - 1))).toFixed(2); };
  const point = ev(rr);
  // E-value for the CI limit closest to the null (1).
  let bound = 1, evBound = 1;
  if (lo > 1) { bound = lo; evBound = ev(lo); } else if (hi < 1) { bound = hi; evBound = ev(hi); } else { bound = 1; evBound = 1; }
  return { effect: m[1].toUpperCase(), rr, lo, hi, point, evBound, crossesNull: !(lo > 1 || hi < 1), text: m[0].replace(/\s+/g, ' ').trim().slice(0, 130) };
}

// Estimand framework (ICH E9(R1), §16) — the five attributes a trial should define. Presence-only, for trials.
function estimandCheck(doc) {
  const t = doc.fullText; const type = guidelinesFor(doc.design).type;
  if (!/Randomised controlled trial|Clinical trial/i.test(type)) return null;
  const has = re => re.test(t);
  const rows = [
    ['Treatment conditions', has(/\b(intervention|treatment (?:arm|group)|allocated to|randomi[sz]ed to|comparator|control (?:arm|group)|placebo)\b/i)],
    ['Population', has(/\b(eligib|inclusion criteria|exclusion criteria|participants were|patients with|enrolled|recruited)\b/i)],
    ['Variable (endpoint)', has(/\b((?:co-)?primary (?:outcome|endpoint|end point)|main outcome|primary (?:measure|analysis))\b/i)],
    ['Intercurrent events', has(/\b(intercurrent events?|treatment (?:discontinuation|switching|cessation)|rescue (?:medication|therapy|treatment)|non-?adherence|protocol deviation|competing (?:risk|event)|crossover)\b/i)],
    ['Population-level summary', has(/\b(estimand|treatment[- ]policy|hypothetical strategy|composite strategy|while[- ]on[- ]treatment|principal stratum|intention[- ]to[- ]treat|per[- ]protocol)\b/i)],
  ];
  const n = rows.filter(r => r[1]).length;
  return { rows, n, total: rows.length, explicit: has(/\bestimand\b/i) };
}

// Equity & patient involvement (§25 SAGER, GRIPP2, §40). Presence-only, advisory.
function equityCheck(doc) {
  const t = doc.fullText; const has = re => re.test(t);
  return {
    sexReported: has(/\b((?:\d+\s*%?\s*)?(?:female|male|women|men)\b[^.]{0,30}(?:participants|patients|%|were)|sex (?:distribution|ratio)|by sex|both sexes)\b/i),
    sager: has(/\b(sex[- ]?(?:and|\/)?[- ]?gender|SAGER|disaggregated by sex|sex[- ]specific|stratified by (?:sex|gender)|gender (?:analysis|differences))\b/i),
    ethnicity: has(/\b(race|racial|ethnic(?:ity)?|ancestry)\b/i),
    ppi: has(/\b(patient and public involvement|\bPPI\b|public involvement|patient involvement|co-?design(?:ed)?|co-?produc|patient partners?|lived experience|community (?:advisory|engagement|involvement)|GRIPP2|public (?:contributors?|advisory))\b/i),
    equityFrame: has(/\b(health (?:equity|inequalit|disparit)|underserved|marginali[sz]ed|low[- ]and[- ]middle[- ]income|\bLMICs?\b|socioeconomic|PROGRESS[- ]?Plus)\b/i),
  };
}

// Deterministic plain-language verdict for the cover (§16, §40, §50).
function plainVerdict(doc, rep, RV) {
  const type = rep.guidelines.type;
  if (RV.retracted) return `This ${type.toLowerCase()} is marked retracted, so no validity score is given — treat its findings with great caution.`;
  const band = RV.band[0].toLowerCase();
  const miss = rep.items.filter(i => i.applicable && !i.present).length;
  const q = RV.Qadj;
  const lead = q >= 80 ? 'reports its methods well' : q >= 70 ? 'reports its methods adequately' : q >= 60 ? 'has material reporting gaps' : 'is missing much of what a reader needs to judge it';
  const tail = miss ? ` ${miss} expected reporting item${miss === 1 ? ' is' : 's are'} not found — see the gap list below.` : ' Nearly all expected reporting items were found.';
  return `In plain words: this ${type.toLowerCase()} ${lead} (Validity Index ${q}/100, “${band}”).${tail} This is a reporting-and-rigour signal, not a verdict on whether the findings are true.`;
}

function extendedCard(doc, rep) {
  const H = harmsBalance(doc); const S = spinSignals(doc); const E = eValueFrom(doc);
  const EST = estimandCheck(doc); const EQ = equityCheck(doc);
  const sevChip = sev => h('span', { class: 'chip ' + (sev === 'major' || sev === 'warn' ? 'warn' : sev === 'ok' ? 'ok' : '') }, sev === 'major' ? 'major' : sev === 'warn' ? 'check' : sev === 'ok' ? 'ok' : 'note');
  const blocks = [];
  // Harms & benefit balance
  blocks.push(h('details', { class: 'valdim', open: H.flags.some(f => f.sev === 'major') }, h('summary', {}, h('div', { class: 'valdim-top' }, h('span', {}, 'Harms & benefit balance'), h('b', {}, H.harmsReported ? 'reported' : H.interventional ? 'missing' : 'n/a'))),
    h('div', { class: 'valdim-detail' }, h('p', { class: 'meta' }, 'Harms must be reported as fully as benefits (CONSORT-Harms). A benefit-to-harm view needs both NNT and NNH.'),
      h('ul', { class: 'gaplist' }, ...H.flags.map(f => h('li', {}, sevChip(f.sev), ' ', f.text)), H.balance ? h('li', {}, sevChip('note'), ' ', H.balance) : null))));
  // Spin
  if (S.flags.length) blocks.push(h('details', { class: 'valdim', open: S.flags.some(f => f.sev === 'major') }, h('summary', {}, h('div', { class: 'valdim-top' }, h('span', {}, 'Spin & over-interpretation'), h('b', {}, S.flags.length + ''))),
    h('div', { class: 'valdim-detail' }, h('p', { class: 'meta' }, 'A favourable conclusion drawn from a non-significant primary result, or emphasis shifted to secondary/subgroup findings.'),
      h('ul', { class: 'gaplist' }, ...S.flags.map(f => h('li', {}, sevChip(f.sev), ' ', f.text))))));
  // E-value
  if (E) blocks.push(h('details', { class: 'valdim' }, h('summary', {}, h('div', { class: 'valdim-top' }, h('span', {}, 'E-value (unmeasured confounding)'), h('b', {}, E.crossesNull ? '—' : E.point.toFixed(2)))),
    h('div', { class: 'valdim-detail' }, h('p', { class: 'meta' }, 'How strong an unmeasured confounder would have to be (on the risk-ratio scale), associated with both exposure and outcome, to explain away the observed association (VanderWeele & Ding, 2017).'),
      h('ul', { class: 'gaplist' },
        h('li', {}, `Observed ${E.effect} ${E.rr} (95% CI ${E.lo}–${E.hi}).`),
        E.crossesNull ? h('li', {}, sevChip('note'), ' The interval crosses the null, so an E-value for the point estimate is informative but the association is not significant.') : null,
        h('li', {}, `E-value (point estimate) = ${E.point.toFixed(2)} — a confounder weaker than this could not fully explain the result.`),
        h('li', {}, E.crossesNull ? 'E-value for the CI limit: 1.00 (the interval includes the null).' : `E-value for the CI limit closest to the null = ${E.evBound.toFixed(2)} — a confounder weaker than this could move the interval to include no effect.`),
        h('li', { class: 'ev' }, '“' + E.text + '”')))));
  // Estimand
  if (EST) blocks.push(h('details', { class: 'valdim' }, h('summary', {}, h('div', { class: 'valdim-top' }, h('span', {}, 'Estimand (ICH E9(R1))'), h('b', {}, `${EST.n}/${EST.total}`))),
    h('div', { class: 'valdim-detail' }, h('p', { class: 'meta' }, 'A well-defined trial states five estimand attributes. ' + (EST.explicit ? 'The paper uses the word “estimand”.' : 'The paper does not use the word “estimand”; attributes are inferred from the text.')),
      h('ul', { class: 'dimitems' }, ...EST.rows.map(([name, ok]) => h('li', { class: ok ? 'done' : 'todo' }, h('span', { class: 'chip ' + (ok ? 'ok' : 'warn') }, ok ? 'Addressed' : 'Not found'), ' ', name))))));
  // Equity & patient involvement
  blocks.push(h('details', { class: 'valdim' }, h('summary', {}, h('div', { class: 'valdim-top' }, h('span', {}, 'Equity, sex/gender & patient involvement'), h('b', {}, [EQ.sexReported, EQ.sager, EQ.ppi, EQ.equityFrame].filter(Boolean).length + '/4'))),
    h('div', { class: 'valdim-detail' }, h('p', { class: 'meta' }, 'SAGER (sex & gender reporting), GRIPP2 (patient & public involvement) and an equity lens.'),
      h('ul', { class: 'dimitems' },
        h('li', { class: EQ.sexReported ? 'done' : 'todo' }, h('span', { class: 'chip ' + (EQ.sexReported ? 'ok' : 'warn') }, EQ.sexReported ? 'Yes' : 'Not found'), ' Participants reported by sex'),
        h('li', { class: EQ.sager ? 'done' : 'todo' }, h('span', { class: 'chip ' + (EQ.sager ? 'ok' : 'warn') }, EQ.sager ? 'Yes' : 'Not found'), ' Sex/gender analysis (SAGER)'),
        h('li', { class: EQ.ethnicity ? 'done' : 'todo' }, h('span', { class: 'chip ' + (EQ.ethnicity ? 'ok' : '') }, EQ.ethnicity ? 'Yes' : '—'), ' Race / ethnicity reported'),
        h('li', { class: EQ.ppi ? 'done' : 'todo' }, h('span', { class: 'chip ' + (EQ.ppi ? 'ok' : 'warn') }, EQ.ppi ? 'Yes' : 'Not found'), ' Patient & public involvement (GRIPP2)'),
        h('li', { class: EQ.equityFrame ? 'done' : 'todo' }, h('span', { class: 'chip ' + (EQ.equityFrame ? 'ok' : '') }, EQ.equityFrame ? 'Yes' : '—'), ' Equity / under-served framing')))));
  return h('div', { class: 'card' }, h('h3', {}, 'Extended appraisal'),
    h('p', { class: 'meta' }, 'Further checks from the Gold-Standard Framework — harms balance, spin, unmeasured-confounding sensitivity, estimand, and equity. Advisory: these add detail and do not change the Validity Index.'),
    h('div', { class: 'valdims' }, ...blocks));
}

// Decision-threshold calculator (§38.4 / V-9.4): user sets the smallest effect worth acting on; the tool checks
// whether the detected effect and its CI clear that bar. User-specific and deterministic — never changes Q (like Fit Finder).
function decisionThresholdCard(doc) {
  const t = doc.fullText;
  // Detect a representative ratio or mean-difference effect with a CI.
  const rm = t.match(/\b(OR|HR|RR|odds ratio|hazard ratio|risk ratio|relative risk)\b[^.\d]{0,8}(\d+(?:\.\d+)?)[\s,(]{0,6}95\s*%?\s*(?:CI|confidence interval)[^\d]{0,6}(\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(\d+(?:\.\d+)?)/i);
  const dm = t.match(/\b(mean difference|MD|difference (?:of|was|in))\b[^.\d]{0,14}(-?\d+(?:\.\d+)?)[\s,(]{0,6}95\s*%?\s*(?:CI|confidence interval)[^\d-]{0,6}(-?\d+(?:\.\d+)?)\s*(?:to|–|-)\s*(-?\d+(?:\.\d+)?)/i);
  const det = rm ? { kind: 'ratio', label: rm[1].toUpperCase(), est: +rm[2], lo: +rm[3], hi: +rm[4] } : dm ? { kind: 'mean', label: 'mean difference', est: +dm[2], lo: +dm[3], hi: +dm[4] } : null;
  const card = h('div', { class: 'card' });
  const out = h('div', { style: 'margin-top:10px' });
  const barIn = h('input', { type: 'number', step: 'any', class: 'bigsearch', style: 'max-width:180px', placeholder: det ? (det.kind === 'ratio' ? 'e.g. 0.80' : 'e.g. 5') : 'your threshold' });
  const dirSel = h('select', { class: 'btn small ghost' }, h('option', { value: 'benefit-lt' }, 'Benefit if below (protective ratio / lower)'), h('option', { value: 'benefit-gt' }, 'Benefit if above (higher is better)'));
  const compute = () => {
    const bar = parseFloat(barIn.value); if (!Number.isFinite(bar) || !det) { out.replaceChildren(h('p', { class: 'meta' }, det ? 'Enter a threshold.' : 'No effect estimate with a CI was detected to test.')); return; }
    const gt = dirSel.value === 'benefit-gt';
    // Clears if the whole CI is on the beneficial side of the bar; probably clears if the point estimate is, but the CI straddles.
    const estClears = gt ? det.est >= bar : det.est <= bar;
    const ciClears = gt ? det.lo >= bar : det.hi <= bar;
    const ciStraddle = det.lo <= bar && det.hi >= bar;
    let verdict, cls;
    if (ciClears) { verdict = 'Clears the bar'; cls = 'ok'; }
    else if (estClears && ciStraddle) { verdict = 'Probably clears (point estimate clears, CI straddles your bar)'; cls = 'warn'; }
    else if (ciStraddle) { verdict = 'Uncertain (CI straddles your bar)'; cls = 'warn'; }
    else { verdict = 'Does not clear the bar'; cls = 'bad'; }
    out.replaceChildren(h('div', { class: 'note ' + (cls === 'ok' ? '' : cls) }, (cls === 'ok' ? '✓ ' : cls === 'bad' ? '✗ ' : '⚠ ') + verdict),
      h('p', { class: 'meta' }, `Detected ${det.label} = ${det.est} (95% CI ${det.lo}–${det.hi}); your action threshold = ${bar} (${gt ? 'higher is better' : 'lower is better'}). This is your own decision bar applied to the paper's estimate — it depends on your inputs and does not change the study's score.`));
  };
  card.replaceChildren(h('h3', {}, 'Decision-threshold calculator'),
    h('span', { class: 'chip' }, 'Depends on your inputs'),
    h('p', { class: 'meta' }, 'Set the smallest effect worth acting on in your setting; the tool checks whether the study’s estimate and its confidence interval clear that bar (§38.4).'),
    det ? h('p', { class: 'meta' }, `Testing the detected ${det.label} = ${det.est} (95% CI ${det.lo}–${det.hi}).`) : h('p', { class: 'meta' }, 'No ratio or mean-difference effect with a 95% CI was detected in the text to test against.'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' }, h('span', { class: 'meta' }, 'My threshold:'), barIn, dirSel, h('button', { class: 'btn small', type: 'button', onclick: compute }, 'Check')),
    out);
  return card;
}

function render(doc) {
  const rep = reportingReport(doc);
  const byId = Object.fromEntries(rep.items.map(i => [i.id, i]));
  const dims = dimensionScores(rep);
  const cv = crossVerify(doc);
  const overall = overallScore(rep, dims, cv);
  const RV = rvvi(doc, rep, dims, cv, rvLevel());
  const state = { judgement: null, dual: null };
  const [bandLabel, bandCls] = scoreBand(rep.pct);
  const numStats = (() => {
    const t = doc.fullText;
    const n = (re) => (t.match(re) || []).length;
    return { p: n(/\bp\s*[<=>]\s*0?\.\d+/gi), ci: n(/\b95\s*%?\s*(?:confidence interval|CI)\b/gi), eff: n(/\b(?:hazard ratio|odds ratio|risk ratio|relative risk|\bHR\b|\bOR\b|\bRR\b)\b/gi), nn: n(/\bn\s*=\s*\d/gi) };
  })();
  const missing = rep.items.filter(i => i.applicable && !i.present);

  view.replaceChildren(h('section', { class: 'section wide validator' },
    h('div', { class: 'rhead' }, h('div', {}, h('div', { class: 'kicker' }, 'Research validator'), h('h2', {}, doc.title)),
      h('a', { class: 'btn ghost small', href: '#validate' }, 'Validate another')),
    doc.retracted ? h('div', { class: 'note bad' }, '⚠ This work is marked as RETRACTED in the record.') : null,
    chapterNav(),
    h('p', { class: 'sub' }, 'A reporting-completeness and rigour appraisal, read from the study’s own text. It is a signal and a gap list — not a verdict on whether the findings are true, and not a guarantee of journal acceptance.'),

    // RVVI headline (Gold-Standard Framework RV-1.0) with the three strictness levels
    h('div', { class: 'card valbanner' },
      h('div', { class: 'rhead' }, h('div', { class: 'kicker' }, 'VALIDITY INDEX · RV-1.0'),
        h('div', { class: 'seg small rvseg', role: 'tablist', title: 'Strictness of the appraisal' },
          ...Object.entries(RV_LEVELS).map(([k, l]) => h('button', { type: 'button', class: k === RV.levelKey ? 'on' : '', onclick: () => { try { localStorage.setItem('evd:rvLevel', k); } catch {} render(doc); } }, l.name)))),
      h('p', { class: 'meta' }, RV.L.desc),
      h('div', { class: 'readyscore' },
        h('div', { class: 'readybig ' + RV.band[1] }, RV.retracted ? '—' : `${RV.Qadj}`),
        h('div', {}, h('b', {}, RV.retracted ? 'Score withheld (retracted)' : RV.band[0]),
          h('div', { class: 'meta' }, RV.provisional ? 'Provisional — abstract only. ' : '', `Quality (Q) out of 100, ${RV.L.name} level.`),
          RV.badge ? h('span', { class: 'rvbadge ' + RV.badge.toLowerCase() }, RV.badge + ' standard') : null)),
      RV.rvvi != null ? h('div', { class: 'rvviline' },
        h('span', { class: 'meta' }, 'Relevance-adjusted · '), h('b', {}, `RVVI ${RV.rvvi}`),
        h('span', { class: 'meta' }, ` = Q ${RV.Qadj} × (0.85 + 0.15 × R/100), with relevance R = ${RV.R}/100 · impact ${RV.rel.level}. Relevance can lower the headline by up to 15%, never raise it, and never rescues a weak study (details below).`)) : null,
      RV.gates.length ? h('div', { class: 'rvgates' }, h('div', { class: 'meta' }, 'Gates & caps applied:'),
        ...RV.gates.map(g => h('div', { class: 'note ' + (g.cap === 0 ? 'bad' : g.note || g.provisional ? '' : 'bad') }, (g.cap === 0 ? '✗ ' : g.note || g.provisional ? 'ℹ ' : '⚠ ') + g.text + (typeof g.cap === 'number' && g.cap > 0 ? ` (caps the score at ${g.cap}).` : '')))) : null,
      RV.mislabel.length ? h('div', { class: 'rvgates' }, h('div', { class: 'meta' }, 'Possible mislabelled design:'), ...RV.mislabel.map(m => h('div', { class: 'note bad' }, '⚠ ' + m))) : null,
      h('div', { class: 'readybars' }, ...RV.domains.map(d => h('div', { class: 'readybar' },
        h('div', { class: 'valdim-top' }, h('span', {}, `${d.label} `, h('span', { class: 'meta' }, `(${d.wt}%)`)), h('b', {}, `${d.score}%`)),
        h('div', { class: 'valbar' }, h('i', { style: `width:${d.score}%` }))))),
      h('div', { class: 'confstrip' }, h('span', { class: 'meta' }, 'Verification: '),
        h('span', { class: 'chip ok' }, `${RV.confidence.verified} verified (quoted)`), h('span', { class: 'chip warn' }, `${RV.confidence.notFound} not found`),
        h('span', { class: 'meta' }, `of ${RV.confidence.total} applicable items`)),
      h('p', { class: 'valverdict' }, plainVerdict(doc, rep, RV)),
      h('p', { class: 'meta' }, 'Aligned to the Research Validator Gold-Standard Framework (RV-1.0): design-specific, evidence-anchored, reporting kept separate from rigour, with gates that cap the score. A signal and a gap list — never a verdict on truth or journal acceptance.')),

    // ===== 1. Score: how the headline was reached, with its breakdown in tabs (reporting, rigour, visuals, relevance) =====
    chapter('v-score', 'How the score was reached', null,
      proofCard(doc, rep, RV),
      tabsCard('Score breakdown', 'Everything the Validity Index is built from, in one place.', [
        [`Reporting checklist · ${rep.pct}%`, () => h('div', {},
          h('p', { class: 'meta' }, `${bandLabel}: ${rep.present} of ${rep.total} expected reporting items found. Each item is matched in the study’s own text; the sentence it was found in is shown so you can check it. Items not applicable to this design are greyed out and excluded.`),
          h('table', { class: 'stattable valcheck' }, h('thead', {}, h('tr', {}, h('th', {}, 'Item'), h('th', {}, 'Found'), h('th', {}, 'Evidence (from the text)'))),
            h('tbody', {}, ...rep.items.map(i => h('tr', { class: i.applicable ? '' : 'na' },
              h('td', {}, h('b', {}, i.label), WHY[i.id] ? h('div', { class: 'meta valwhy' }, WHY[i.id]) : null, REF[i.id] ? h('a', { class: 'linkbtn', href: REF[i.id][1], target: '_blank', rel: 'noopener noreferrer' }, REF[i.id][0] + ' ↗') : null),
              h('td', {}, i.applicable ? h('span', { class: 'chip ' + (i.present ? 'ok' : 'warn') }, i.present ? 'Present' : 'Not found') : h('span', { class: 'chip' }, 'n/a')),
              h('td', {}, i.evidence ? h('span', { class: 'ev' }, '“' + i.evidence + '…”') : h('span', { class: 'meta' }, i.applicable ? '—' : 'not applicable to this design')))))))],
        ['Rigour dimensions', () => h('div', {},
          h('p', { class: 'meta' }, 'Grouped from the reporting items reviewers weigh. A low score flags a reporting gap, not necessarily a flawed study.'),
          h('div', { class: 'valdims' }, ...dims.map(d => {
            const items = (DIMS[d.name] || []).map(x => byId[x]).filter(i => i && i.applicable);
            return h('details', { class: 'valdim' },
              h('summary', {}, h('div', { class: 'valdim-top' }, h('span', {}, d.name), h('b', {}, d.score + '%')), h('div', { class: 'valbar' }, h('i', { style: `width:${d.score}%` })), h('div', { class: 'meta' }, `${d.present} of ${d.total} items reported · click to expand`)),
              h('div', { class: 'valdim-detail' }, h('p', { class: 'meta' }, DIM_WHY[d.name] || ''),
                h('ul', { class: 'dimitems' }, ...items.map(i => h('li', { class: i.present ? 'done' : 'todo' },
                  h('div', { class: 'dimitem-head' }, h('span', { class: 'chip ' + (i.present ? 'ok' : 'warn') }, i.present ? 'Done' : 'Missing'), ' ', h('b', {}, i.label)),
                  WHY[i.id] ? h('div', { class: 'meta' }, WHY[i.id]) : null,
                  i.present ? (i.evidence ? h('div', { class: 'ev' }, '“' + i.evidence.slice(0, 180) + '…”') : null) : h('div', { class: 'meta' }, 'To fix: ' + gapAdvice(i.id, rep.guidelines.type)),
                  REF[i.id] ? h('a', { class: 'linkbtn', href: REF[i.id][1], target: '_blank', rel: 'noopener noreferrer' }, REF[i.id][0] + ' ↗') : null)))));
          })))],
        ['Visuals', () => visualsCard(doc, rep, RV)],
        ['Relevance & impact', () => relevanceCard(doc, rep, RV)],
      ])),

    // ===== 2. The study: type, what was read, aim & novelty, classification =====
    chapter('v-study', 'The study', null,
      h('div', { class: 'valtop' },
        h('div', { class: 'card' }, h('h3', {}, 'Detected study type'), h('div', { class: 'chips' }, h('span', { class: 'chip ok' }, rep.guidelines.type)),
          h('div', { class: 'meta', style: 'margin-top:6px' }, 'Guidelines a high-impact journal would apply:'),
          h('div', { class: 'chips' }, ...rep.guidelines.lists.map(l => GUIDE_LINK[l] ? h('a', { class: 'chip', href: GUIDE_LINK[l], target: '_blank', rel: 'noopener noreferrer' }, l + ' ↗') : h('span', { class: 'chip' }, l)))),
        h('div', { class: 'card' }, h('h3', {}, 'What was read'),
          h('div', { class: 'meta' }, `${doc.sections.length} sections · ${doc.sections.reduce((n, s) => n + s.sentences.length, 0).toLocaleString()} sentences · ${(doc.fullText.match(/\S+/g) || []).length.toLocaleString()} words`),
          doc.meta && doc.meta.pages ? h('div', { class: 'meta', style: 'margin-top:2px' },
            doc.meta.read >= doc.meta.pages ? `Full document read — all ${doc.meta.pages} ${doc.meta.pages === 1 ? 'page' : 'pages'} of the ${doc.meta.kind || 'file'}.` : `Read ${doc.meta.read} of ${doc.meta.pages} pages (${doc.meta.kind || 'file'}; capped at 400).`) : null,
          h('div', { class: 'chips', style: 'margin-top:6px' }, h('span', { class: 'chip' }, `${numStats.nn} × n=`), h('span', { class: 'chip' }, `${numStats.p} p-values`), h('span', { class: 'chip' }, `${numStats.ci} CIs`), h('span', { class: 'chip' }, `${numStats.eff} effect terms`)))),
      noveltyCard(doc),
      classificationCard(doc)),

    // ===== 3. Integrity: notices, references, journal, registry, baseline table, data & code, duplicates, images =====
    chapter('v-integrity', 'Integrity', 'Checked against public records (Crossref, Retraction Watch, DOAJ, NLM, ClinicalTrials.gov, repositories) or recomputed from the paper\'s own numbers. Screening signals, never accusations.',
      VC.integrityCard(doc),
      referencesCard(doc),
      registryCard(doc, rep),
      VC.baselineCard(doc, tableData),
      VC.dataLinksCard(doc),
      siblingCard(doc),
      imageIntegrityCard(doc),
      tabsCard('Claims & consistency', 'Whether the conclusions match the evidence the paper itself reports.', [
        ['Cross-verification', () => h('div', {},
          h('p', { class: 'meta' }, 'Simple internal checks on the study’s own text: consistency, effect/sample reporting, over-claiming and references. Prompts to verify, not verdicts.'),
          ...cv.consistency.map(c => h('div', { class: 'note ' + (c.tone === 'ok' ? '' : 'bad') }, (c.tone === 'ok' ? '✓ ' : '⚠ ') + c.text)),
          h('div', { class: 'chips', style: 'margin-top:8px' }, ...cv.effs.map(e => h('span', { class: 'chip' }, e)), ...cv.ns.map(n => h('span', { class: 'chip' }, 'n=' + n)), h('span', { class: 'chip' }, `${cv.refs} references`)),
          cv.claims.length ? h('div', {}, h('div', { class: 'meta', style: 'margin-top:8px' }, 'Statements to double-check for over-claiming:'), h('ul', { class: 'gaplist' }, ...cv.claims.map(c => h('li', {}, h('span', { class: 'ev' }, '“' + c.slice(0, 200) + '”'))))) : h('p', { class: 'meta' }, 'No strong causal/absolute over-claim wording detected.'))],
        ['Claim-evidence graph', () => claimGraphCard(doc)],
        ['Spin, harms, E-value & equity', () => extendedCard(doc, rep)],
      ])),

    // ===== 4. Reporting & risk of bias =====
    chapter('v-reporting', 'Reporting & risk of bias', null,
      guidelineItemsCard(doc, rep),
      robCard(doc, rep),
      systematicReviewCard(doc, rep),
      sportsCard(doc)),

    // ===== 5. Numbers & statistics (one card) =====
    chapter('v-numbers', 'Numbers & statistics', null,
      tabsCard('Numbers & statistics', 'The study\'s numbers: what is reported, what recomputes, and what they mean for a decision.', [
        ['Statistical appraisal', () => statCard(doc)],
        ['Numerical audit', () => numericalAuditCard(doc)],
        ['Sample size', () => VC.sampleSizeCard(doc)],
        ['Key numbers', () => keyNumbersCard(doc)],
        ['Decision threshold', () => decisionThresholdCard(doc)],
      ])),

    // ===== 6. Where it sits in the evidence =====
    chapter('v-evidence', 'Where it sits in the evidence', null, VC.evidencePositionCard(doc) || topicCard(doc), doc.rec?.pmid ? influenceCard(doc.rec.pmid) : null),

    // ===== 7. What to fix (one prioritised place) =====
    chapter('v-fix', 'What to fix', null,
      tabsCard(`What to fix (${missing.length} reporting gap${missing.length === 1 ? '' : 's'})`, 'Highest-impact first. A reporting item “not found” may be reported in wording this scan did not catch: check the paper.', [
        ['Priorities', () => suggestionsCard(doc, rep, dims, cv, missing)],
        ['Section by section', () => improvementNotesCard(doc, rep)],
        ['Gap list', () => missing.length ? h('ul', { class: 'gaplist' }, ...missing.map(i => h('li', {}, h('b', {}, i.label + '. '), gapAdvice(i.id, rep.guidelines.type), REF[i.id] ? h('span', {}, ' ', h('a', { class: 'linkbtn', href: REF[i.id][1], target: '_blank', rel: 'noopener noreferrer' }, REF[i.id][0] + ' ↗')) : null))) : h('p', { class: 'meta' }, 'No reporting gaps found.')],
        ['What this design must report', () => requirementsCard(rep)],
      ])),

    // ===== 8. Reviews: people, then the simulated panel =====
    chapter('v-reviews', 'Reviews', 'Structured reviews from Evidara members, and a simulated expert panel built from the checks above.',
      reviewsSlot(doc, rep, RV),
      expertPanelCard(doc, rep, dims, cv, RV)),

    // ===== 9. AI second opinion (one card) =====
    chapter('v-ai', 'AI second opinion', 'Free AI reads of the paper. Each one says which engine wrote it; check every point against the text.',
      tabsCard('AI second opinion', null, [
        ['Section briefs', () => aiBriefsCard(doc)],
        ['Two-engine judgement', () => judgmentCard(doc, state)],
        ['Dual-pipeline extraction', () => dualPipelineCard(doc, state)],
        ['Talk to the validator', () => talkCard(doc, rep)],
      ])),

    // ===== 10. Reports & exports, then the full text (collapsed) =====
    chapter('v-export', 'Reports & exports', null,
      reproCard(doc, RV),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn small', type: 'button', title: 'A journal-style peer-review report: summary, major concerns, minor concerns, comments by section', onclick: async () => { try { const { downloadDocx } = await import('./docx.js'); downloadDocx(`evidara-reviewer-report-${String(doc.title).replace(/[^\w]+/g, '-').slice(0, 40)}`, reviewerBlocks(doc, rep, dims, cv, RV)); } catch (e) { toast('Could not build the reviewer report: ' + e.message); } } }, 'Reviewer report (.docx)'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { const { downloadDocx } = await import('./docx.js'); const fp = await sha256Hex(doc.fullText.replace(/\s+/g, ' ').trim()); const cert = { fp: fp.slice(0, 16), rubric: RUBRIC_VERSION, snapshot: SNAPSHOT_ID }; downloadDocx(`evidara-validation-${String(doc.title).replace(/[^\w]+/g, '-').slice(0, 40)}`, reportBlocks(doc, rep, dims, cv, state.judgement, cert, state.dual)); } catch (e) { toast('Could not build the Word file: ' + e.message); } } }, 'Full validation report (.docx)'),
        h('button', { class: 'btn ghost small', type: 'button', title: 'Open your browser’s print dialog and choose “Save as PDF”', onclick: () => {
          const opened = [...document.querySelectorAll('#view details:not([open])')]; opened.forEach(d => d.open = true);
          const restore = () => opened.forEach(d => d.open = false); window.addEventListener('afterprint', restore, { once: true });
          setTimeout(() => window.print(), 60);
        } }, 'Save as PDF'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { await exportMd(doc, rep, dims, cv, state.judgement, state.dual); } catch (e) { toast('Could not build the Markdown file: ' + e.message); } } }, 'Markdown'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { await exportJson(doc, rep, dims, cv, state.judgement, state.dual); } catch (e) { toast('Could not build the JSON file: ' + e.message); } } }, 'JSON')),
      h('p', { class: 'meta' }, 'The reviewer report is written like a journal referee report from the checks on this page. The full report carries everything shown here with the reproducibility fingerprint.'),
      h('details', { class: 'card valfull' }, h('summary', {}, h('h3', {}, 'The full text, section by section'), h('span', { class: 'meta' }, ` · ${doc.sections.length} sections, exactly as written`)),
        h('div', { class: 'row', style: 'gap:8px;margin:6px 0' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: e => { const op = e.currentTarget.closest('.valfull').querySelectorAll('details.valsec'); const anyClosed = [...op].some(d => !d.open); op.forEach(d => (d.open = anyClosed)); e.currentTarget.textContent = anyClosed ? 'Collapse all' : 'Expand all'; } }, 'Expand all')),
        h('div', { class: 'valsecs' }, ...doc.sections.map(s => h('details', { class: 'valsec' },
          h('summary', {}, h('b', {}, s.title), h('span', { class: 'meta' }, ` · ${s.sentences.length} sentence${s.sentences.length === 1 ? '' : 's'} · ${(s.text.match(/\S+/g) || []).length} words`)),
          h('div', { class: 'valsec-body' }, ...s.paras.map(p => h('p', {}, p)))))))),
  ));
}

// ---------- page structure helpers ----------
const CHAPTERS = [['v-score', 'Score'], ['v-study', 'Study'], ['v-integrity', 'Integrity'], ['v-reporting', 'Reporting & bias'], ['v-numbers', 'Numbers'], ['v-evidence', 'Evidence'], ['v-fix', 'What to fix'], ['v-reviews', 'Reviews'], ['v-ai', 'AI'], ['v-export', 'Export']];
function chapterNav() {
  return h('nav', { class: 'valnav', 'aria-label': 'Validator chapters' }, ...CHAPTERS.map(([id, l]) => h('a', { href: '#', onclick: e => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, l)));
}
function chapter(id, title, intro, ...nodes) {
  return h('section', { class: 'valchap', id }, h('h2', { class: 'valchap-h' }, title), intro ? h('p', { class: 'meta' }, intro) : null, ...nodes.filter(Boolean));
}
// One card holding several former cards as tabs. Each tab builds when first opened; empty tabs are left out.
function tabsCard(title, intro, tabs) {
  const built = tabs.map(([label, make]) => { let node = null; try { node = make(); } catch (e) { node = h('p', { class: 'meta' }, 'Could not build this part: ' + e.message); } return node ? [label, node] : null; }).filter(Boolean);
  if (!built.length) return null;
  const body = h('div', { class: 'vtab-body' });
  const btns = built.map(([label, node], i) => h('button', { type: 'button', role: 'tab', class: i === 0 ? 'on' : '', 'aria-selected': String(i === 0), onclick: () => show(i) }, label));
  const show = i => { btns.forEach((b, j) => { b.classList.toggle('on', i === j); b.setAttribute('aria-selected', String(i === j)); }); body.replaceChildren(built[i][1]); };
  show(0);
  return h('div', { class: 'card vtabs' }, h('h3', {}, title), intro ? h('p', { class: 'meta' }, intro) : null, h('div', { class: 'seg small vtab-bar', role: 'tablist' }, ...btns), body);
}
// Human reviews (js/reviews.js): structured reviews by signed-in members, shown beside the automatic checks.
function reviewsSlot(doc, rep, RV) {
  const slot = h('div', { class: 'card' }, h('h3', {}, 'Member reviews'), h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading reviews…'));
  import('./reviews.js').then(R => slot.replaceWith(R.reviewsCard({ key: doc.pmcid || doc.doi || null, title: doc.title, design: rep.guidelines.type, autoQ: RV.retracted ? null : RV.Qadj })))
    .catch(e => slot.replaceChildren(h('h3', {}, 'Member reviews'), h('p', { class: 'meta' }, 'Could not load reviews: ' + e.message)));
  return slot;
}
// A journal-style referee report from this page's checks (deterministic; no AI).
function reviewerBlocks(doc, rep, dims, cv, RV) {
  const B = []; const push = (t, text, extra = {}) => B.push({ t, text, ...extra });
  const IN = improvementNotes(doc, rep), NA = numericalAudit(doc), nb = noveltyBrief(doc);
  const ss = VC.sampleSize(doc), bl = VC.baselineCheck(doc, tableData), dl = VC.dataLinks(doc), integ = doc._integrity || {};
  push('h1', 'Peer-review report'); push('p', doc.title);
  push('small', `${doc.journal || ''}${doc.year ? ' · ' + doc.year : ''}${doc.doi ? ' · doi:' + doc.doi : ''} · prepared with Evidara Validator (rubric ${RUBRIC_VERSION}) on ${new Date().toISOString().slice(0, 10)}`);
  push('line');
  push('h2', 'Summary of the submission');
  push('p', `Design: ${rep.guidelines.type}. Applicable reporting guidelines: ${rep.guidelines.lists.join(', ')}.`);
  if (nb.aim) push('quote', nb.aim, { label: 'Stated aim' });
  if (nb.novelty[0]) push('quote', nb.novelty[0], { label: 'Claimed novelty' });
  push('p', `Validity Index ${RV.retracted ? 'withheld (retracted)' : RV.Qadj + '/100 (' + RV.band[0] + ')'}; reporting completeness ${rep.pct}% (${rep.present} of ${rep.total} items).`);
  push('h2', 'Major concerns');
  const major = [];
  if (doc.retracted) major.push('The record marks this work as retracted.');
  for (const n of integ.status || []) if (/retraction|expression_of_concern|withdrawal|removal/.test(n.type)) major.push(`${n.label} on record${n.date ? ' (' + n.date + ')' : ''}: notice doi:${n.doi}.`);
  for (const g of RV.gates) if (!(g.note || g.provisional)) major.push(g.text);
  for (const g of IN.groups) for (const n of g.notes) if (n.sev === 'key') major.push(`${g.section}: ${n.text}${n.fix ? ' Suggested: ' + n.fix : ''}`);
  const statFail = NA.checks.filter(c => !c.ok);
  if (statFail.length) major.push(`${statFail.length} reported test statistic${statFail.length > 1 ? 's do' : ' does'} not reproduce the stated p-value: ${statFail.slice(0, 3).map(c => `"${c.text}" (recomputed p = ${c.computed})`).join('; ')}.`);
  if (NA.cip.some(c => !c.ok)) major.push('At least one confidence interval disagrees with its p-value (the interval and the significance statement point in different directions).');
  if (NA.grim.length) major.push(`${NA.grim.length} reported mean${NA.grim.length > 1 ? 's are' : ' is'} not possible for the stated sample size (GRIM test).`);
  if (ss && ss.diff != null && ss.diff < -0.15) major.push(`The sample size calculation does not reproduce: recomputed ${ss.calc} per group (${ss.how}, power ${Math.round(ss.power * 100)}%, α ${ss.alpha}) versus ${Math.round(ss.statedPer)} stated. Please give the full assumptions.`);
  if (bl.ks && bl.ks.p < 0.001) major.push(`Baseline-table p-values are not uniformly distributed (${bl.rows.length} variables, uniformity test p = ${bl.ks.p < 0.001 ? '< 0.001' : bl.ks.p.toFixed(3)}). Please describe the randomisation method and confirm the baseline values.`);
  if ((integ.refsSerious || []).length) major.push(`Cited works now retracted or under an expression of concern: ${integ.refsSerious.slice(0, 5).join('; ')}. Please check whether any conclusion depends on them.`);
  if (!major.length) push('p', 'No major concerns were raised by the automatic checks.'); else major.forEach(m => push('li', m));
  push('h2', 'Minor concerns');
  const minor = [];
  for (const g of IN.groups) for (const n of g.notes) if (n.sev !== 'key') minor.push(`${g.section}: ${n.text}${n.fix ? ' Suggested: ' + n.fix : ''}`);
  if (cv.claims.length) minor.push(`Soften or support ${cv.claims.length} strongly worded claim${cv.claims.length > 1 ? 's' : ''}, e.g. "${cv.claims[0].slice(0, 160)}".`);
  if (dl.onRequest) minor.push('Data are "available on request"; please deposit them in a public repository with a persistent identifier.');
  if (!dl.stmt.length) minor.push('Add a data and code availability statement.');
  if (!minor.length) push('p', 'None.'); else minor.slice(0, 40).forEach(m => push('li', m));
  push('h2', 'Reporting items not found');
  const miss = rep.items.filter(i => i.applicable && !i.present);
  if (!miss.length) push('p', 'All expected items were found.'); else miss.forEach(i => push('li', `${i.label}: ${gapAdvice(i.id, rep.guidelines.type)}`));
  push('h2', 'Comments by section');
  for (const g of IN.groups) { push('h3', g.section); for (const n of g.notes) { push('li', n.text); if (n.quote) push('quote', n.quote, { label: 'Text' }); } }
  push('line');
  push('small', 'Generated from deterministic checks on the paper\'s own text and public records; no AI wrote it and it makes no accept/reject recommendation. A reviewer should verify each point against the manuscript before sending.');
  return B;
}

function gapAdvice(id, type) {
  const A = {
    reg: 'State the prospective registration ID (e.g. ClinicalTrials.gov NCT, or PROSPERO for reviews). Unregistered studies are commonly desk-rejected.',
    ethics: 'Name the ethics committee / IRB and the approval reference, and cite the Declaration of Helsinki where relevant.',
    consent: 'State that informed consent was obtained (written, where applicable), or why it was waived.',
    ssize: 'Report an a-priori sample-size / power calculation (effect, power, alpha), or justify the sample otherwise.',
    random: 'Describe sequence generation, allocation concealment and who was blinded.',
    blind: 'State who was blinded (participants, carers, assessors) or that the study was open-label and why.',
    primary: 'Name a single pre-specified primary outcome and its measurement.',
    ci: 'Report effect estimates with confidence intervals, not just p-values.',
    pval: 'Give exact p-values rather than p<0.05.',
    effect: 'Report the effect size with its measure (HR/OR/RR/mean difference), not only significance.',
    flow: 'Add a participant flow diagram (CONSORT/PRISMA) with numbers screened, included, lost.',
    limits: 'Add an explicit limitations paragraph.',
    funding: 'Add a funding statement (or state no external funding).',
    coi: 'Add a conflicts-of-interest / disclosure statement.',
    data: 'Add a data-availability statement (repository + accession, or on reasonable request).',
    code: 'Share the analysis code (e.g. a GitHub/Zenodo link) for reproducibility.',
    guideline: `State that reporting follows the relevant guideline for a ${type} and attach its checklist.`,
  };
  return A[id] || 'Report this item explicitly.';
}

// Build the reproducibility certificate stamp used on every export (same as the Word report).
async function exportCert(doc, rep, dims, cv) {
  const fp = await sha256Hex(doc.fullText.replace(/\s+/g, ' ').trim());
  const RV = rvvi(doc, rep, dims, cv, rvLevel());
  return { fp: fp.slice(0, 16), rubric: RUBRIC_VERSION, snapshot: SNAPSHOT_ID, r: RV.R, rvvi: RV.rvvi };
}
// Render the full report-block list (the same content as the Word report) to Markdown.
function blocksToMarkdown(blocks, title) {
  const md = [];
  for (const b of blocks) {
    const t = (b.text == null ? '' : String(b.text));
    if (b.t === 'h1') md.push('# ' + t, '');
    else if (b.t === 'h2') md.push('', '## ' + t, '');
    else if (b.t === 'li') md.push('- ' + t);
    else if (b.t === 'sp') md.push('');
    else md.push(t, '');
  }
  return md.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
// Export the FULL validation report as Markdown (everything the on-screen report shows, same as the Word file).
async function exportMd(doc, rep, dims, cv, judgement, dual) {
  const cert = await exportCert(doc, rep, dims, cv);
  const blocks = reportBlocks(doc, rep, dims, cv, judgement, cert, dual);
  download('evidara-validation.md', blocksToMarkdown(blocks, doc.title), 'text/markdown');
}
// Export the FULL validation report as structured JSON: every computed layer, plus the human-readable report blocks.
async function exportJson(doc, rep, dims, cv, judgement, dual) {
  const cert = await exportCert(doc, rep, dims, cv);
  const RV = rvvi(doc, rep, dims, cv, rvLevel());
  const blocks = reportBlocks(doc, rep, dims, cv, judgement, cert, dual);
  const M = metaExtract(doc); const mstats = M.studies.length >= 3 ? metaStats(M.studies, M.isRatio) : null;
  const obj = {
    title: doc.title,
    generated: new Date().toISOString(),
    certificate: { fingerprint: cert.fp, rubric: cert.rubric, evidenceSnapshot: cert.snapshot, scoredBy: 'deterministic code (AI excluded)' },
    validityIndex: {
      level: RV.L.name, q: RV.retracted ? null : RV.Qadj, band: RV.band[0], badge: RV.badge || null,
      provisional: !!RV.provisional, retracted: !!RV.retracted,
      domains: RV.domains.map(d => ({ label: d.label, weight: d.wt, score: d.score })),
      gates: RV.gates.map(g => ({ text: g.text, cap: typeof g.cap === 'number' ? g.cap : null })),
      mislabel: RV.mislabel || [],
      confidence: RV.confidence,
    },
    relevance: { r: RV.R, rvvi: RV.rvvi, impact: RV.rel.level, who: RV.rel.who, components: RV.rel.components.map(c => ({ label: c.label, score: c.score, note: c.note })) },
    detected: { type: rep.guidelines.type, guidelines: rep.guidelines.lists },
    reportingCompleteness: { pct: rep.pct, present: rep.present, total: rep.total,
      items: rep.items.map(i => ({ id: i.id, label: i.label, applicable: i.applicable, present: i.present, evidence: i.evidence || '' })) },
    classification: Object.fromEntries(classify(doc)),
    statisticalAppraisal: statChecks(doc).map(([label, tone, detail]) => ({ label, tone, detail })),
    keyNumbers: keyNumbers(doc),
    numericalAudit: numericalAudit(doc),
    metaAnalysis: mstats ? { k: mstats.k, pooled: mstats.pooled, i2: mstats.I2, prediction: mstats.pred, egger: mstats.egger || null, isRatio: M.isRatio } : null,
    rigourDimensions: dims.map(d => ({ name: d.name, score: d.score, present: d.present, total: d.total })),
    crossVerification: { consistency: cv.consistency, effects: cv.effs, sampleSizes: cv.ns, references: cv.refs, overclaims: cv.claims },
    extendedAppraisal: {
      harms: (() => { const H = harmsBalance(doc); return { interventional: H.interventional, harmsReported: H.harmsReported, nnt: H.nnt, nnh: H.nnh, absoluteBenefit: H.absBenefit, flags: H.flags, balance: H.balance }; })(),
      spin: spinSignals(doc).flags,
      eValue: eValueFrom(doc),
      estimand: estimandCheck(doc),
      equity: equityCheck(doc),
    },
    improvementNotes: (() => { const IN = improvementNotes(doc, rep); return { total: IN.total, keyPoints: IN.keyN, abstractOnly: IN.abstractOnly, bySection: IN.groups.map(g => ({ section: g.section, notes: g.notes.map(n => ({ severity: n.sev, note: n.text, quote: n.quote || null, howToImprove: n.fix || null })) })) }; })(),
    claimEvidenceGraph: (() => { const g = claimEvidenceGraph(doc); return { total: g.claims.length, unsupported: g.unsupported.map(c => c.text) }; })(),
    registry: doc._registry && doc._registry.R ? doc._registry : null,
    aiJudgement: judgement || null,
    dualPipeline: dual || null,
    report: blocks,
    disclaimer: 'Evidara Research Validator — a reporting-completeness and rigour appraisal from the study’s own text. A signal and a gap list, not a verdict on whether the findings are true and not a guarantee of journal acceptance.',
  };
  download('evidara-validation.json', JSON.stringify(obj, null, 2), 'application/json');
}

// ---------- entry ----------
// Reconstruct an OpenAlex inverted-index abstract.
const reconstructAbstract = inv => { if (!inv) return ''; const out = []; for (const [w, ps] of Object.entries(inv)) for (const i of ps) out[i] = w; return out.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(); };
// Normalise whatever key the Validate links pass (PMC/MED/pmid/bare DOI/doi:…/DOI URL/oa:…/W…).
function normalizeKey(key) {
  let k = String(key || '').trim();
  k = k.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');       // DOI URL -> bare DOI
  k = k.replace(/^doi:\s*/i, '');                             // doi:10.x -> 10.x
  if (/^oa:/i.test(k)) k = k.replace(/^oa:\s*/i, '').toUpperCase(); // oa:Wxxx -> Wxxx
  if (/^openalex:/i.test(k)) k = k.replace(/^openalex:\s*/i, '').toUpperCase();
  return k;
}

// Build a validator doc from OpenAlex when Europe PMC is down or has no record (DOI/PMID/PMCID/OpenAlex id).
async function openAlexDoc(key) {
  const { oaUrl, designOf } = await import('./api.js');
  let q = null;
  if (/^PMC\d+$/i.test(key)) q = `pmcid:${key.toUpperCase()}`;
  else if (/^MED:\d+$/i.test(key)) q = `pmid:${key.split(':')[1]}`;
  else if (/^\d+$/.test(key)) q = `pmid:${key}`;
  else if (/^10\.\d{4,}\//.test(key)) q = `doi:${key.replace(/^doi:/i, '')}`;
  else if (/^W\d+$/i.test(key)) q = key.toUpperCase();
  else return null;
  const base = `https://api.openalex.org/works/${encodeURIComponent(q)}?select=display_name,abstract_inverted_index,publication_year,primary_location,type,doi,ids`;
  const grab = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(9000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  try {
    let w = null;
    try { w = await grab(oaUrl(base)); } catch { w = await grab(base); } // relay (keyed) first, else OpenAlex direct (CORS-open)
    if (!w || !w.display_name) return null;
    const abs = reconstructAbstract(w.abstract_inverted_index);
    const sections = abs ? [{ title: 'Abstract', paras: [abs] }] : [];
    const doi = w.doi ? w.doi.replace('https://doi.org/', '') : null;
    let references = null;
    try { const { openAlexReferences } = await import('./api.js'); references = await openAlexReferences({ doi, pmcid: w.ids?.pmcid, pmid: w.ids?.pmid }); } catch { /* none */ }
    return normalizeDoc({ title: w.display_name, sections, design: designOf(`${w.display_name} ${abs}`), journal: w.primary_location?.source?.display_name || '', year: String(w.publication_year || ''), source: 'OpenAlex', doi, references });
  } catch { return null; }
}

// Flatten a JATS section into its complete paragraph list: the section's own paragraphs PLUS every nested
// sub-section's paragraphs (with the sub-section heading kept as a short lead-in). Europe PMC's full-text XML puts
// most of a review/meta-analysis's Methods and Results inside sub-sections (e.g. "Search strategy", "Risk of bias"),
// so reading only the top-level paragraphs silently dropped the bulk of the article. This reads the whole thing.
function flattenSectionParas(s) {
  const out = [...((s.paras) || [])];
  for (const ss of (s.subs || [])) {
    if (ss.title && ss.title.trim()) out.push(ss.title.replace(/[:.\s]+$/, '') + ':');
    out.push(...((ss.paras) || []));
  }
  const paras = out.filter(Boolean);
  return paras.length ? paras : (s.text ? [s.text] : []);
}

async function fromEvidara(rawKey) {
  const key = normalizeKey(rawKey);
  const { getArticle, getFullText, abstractSections } = await import('./api.js');
  const { studyDesign } = await import('./verify.js');
  let a = null;
  // Europe PMC can 503 (overloaded) or simply not hold a record (e.g. a dataset/DOI). Try once, retry a transient
  // failure once, then fall back to OpenAlex. A dataset or text-less record ends with a clear, actionable message.
  for (let attempt = 0; attempt < 2 && !a; attempt++) {
    try { a = await getArticle(key); break; }
    catch (e) { if (attempt === 0 && /\b(HTTP 5\d\d|took over|cannot reach)\b/i.test(e.message)) { await new Promise(r => setTimeout(r, 1200)); continue; } break; }
  }
  if (!a) {
    const oa = await openAlexDoc(key);
    if (oa && oa.sections.length) return oa;
    throw new Error('This study could not be read from Europe PMC or OpenAlex (it may be a dataset, paywalled, or a temporary outage). Upload the manuscript PDF/Word, or paste its text, to validate it.');
  }
  let full = null;
  if (a.pmcid && a.hasFullText) { try { full = await getFullText(a.pmcid); } catch { /* abstract only */ } }
  const abs = abstractSections(a.abstractHtml);
  const sections = [
    ...(abs.length ? [{ title: 'Abstract', paras: abs.map(s => (s.title && s.title !== 'Abstract' ? s.title + ': ' : '') + s.text) }] : []),
    ...((full?.sections) || []).map(s => ({ title: s.title, paras: flattenSectionParas(s) })),
  ];
  if (!sections.length) { const oa = await openAlexDoc(key); if (oa && oa.sections.length) return oa; throw new Error('This record has no readable abstract or full text to validate. Upload the manuscript PDF/Word, or paste its text.'); }
  // Pull the reference list from OpenAlex (free). Europe PMC's full text often omits the bibliography (and 500s on
  // brand-new records), so the References card has nothing to read; this gives a real, resolved list either way.
  let references = null;
  try { const { openAlexReferences } = await import('./api.js'); references = await openAlexReferences({ pmcid: a.pmcid, pmid: a.pmid, doi: a.doi }); } catch { /* references stay from text only */ }
  return normalizeDoc({ title: a.title, sections, design: studyDesign(a), journal: a.journal, year: a.year, source: a.source, retracted: (a.corrections || []).some(c => /retract/i.test(c.type || c.title || '')), pmcid: a.pmcid || null, doi: a.doi || null, references, figures: (full?.figures) || [], tables: (full?.tables) || [], rec: { mesh: a.mesh || [], keywords: a.keywords || [], pubTypes: a.pubTypes || [], pmid: a.pmid || null, abstract: a.abstractHtml || '' } });
}

async function fromFile(file) {
  const nb = await import('./nbsrc.js');
  const { designOf } = await import('./api.js');
  const r = await nb.readFile(file);
  const sections = r.sections || [];
  const text = sections.map(s => (s.paras || []).join(' ')).join(' ');
  const meta = { kind: r.kind || null, pages: r.pages || 0, read: r.read || 0, source: 'upload', name: file.name };
  return normalizeDoc({ title: r.title || file.name.replace(/\.[^.]+$/, ''), sections, design: designOf(text), meta });
}

async function fromText(text) {
  const nb = await import('./nbsrc.js');
  const { designOf } = await import('./api.js');
  const r = nb.readPlain(text);
  return normalizeDoc({ title: (r.sections[0]?.paras[0] || 'Pasted study').slice(0, 90), sections: r.sections, design: designOf(text) });
}

function landing() {
  const idIn = h('input', { type: 'text', class: 'bigsearch', placeholder: 'PMCID, DOI or PubMed ID of a study in Evidara', 'aria-label': 'Study id' });
  const fileIn = h('input', { type: 'file', accept: '.pdf,.docx,.xlsx,.txt,.md,.markdown,.csv,.html,.htm', hidden: true, onchange: () => fileIn.files[0] && run(() => fromFile(fileIn.files[0])) });
  const paste = h('textarea', { rows: 5, maxlength: 200000, 'aria-label': 'Full study text', placeholder: 'Or paste the full study text here…' });
  const run = async (builder) => {
    view.replaceChildren(h('section', { class: 'section' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Reading the study sentence by sentence…')));
    try { const doc = await builder(); if (!doc.sections.length) { toast('No readable text found in that study.'); return landing(); } render(doc); }
    catch (e) { view.replaceChildren(h('section', { class: 'section' }, h('div', { class: 'empty' }, 'Could not read that: ' + e.message, ' ', h('button', { class: 'btn small', type: 'button', onclick: landing }, 'Back')))); }
  };
  view.replaceChildren(h('section', { class: 'section narrow validator' },
    h('div', { class: 'kicker' }, 'Research validator'), h('h2', {}, 'Validate a study'),
    h('p', { class: 'sub' }, 'Reads a study sentence by sentence, structures every section, detects the study type, maps the reporting guidelines a top journal would apply, and runs a cited reporting-completeness checklist with a gap list. It is an appraisal and a signal — never a verdict on the findings or a promise of acceptance.'),
    h('div', { class: 'card' }, h('h3', {}, 'A study already in Evidara'),
      h('div', { class: 'searchrow' }, idIn, h('button', { class: 'searchbtn', type: 'button', 'aria-label': 'Validate', onclick: () => idIn.value.trim() && (location.hash = '#validate/' + encodeURIComponent(idIn.value.trim())) }, '→')),
      h('p', { class: 'meta' }, 'Reads the full text when it is open access; otherwise the abstract.')),
    h('div', { class: 'card' }, h('h3', {}, 'Or upload your own manuscript'),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => fileIn.click() }, 'Choose a file'), fileIn, h('span', { class: 'meta' }, 'PDF, Word (.docx), Excel (.xlsx), text or Markdown')),
      h('details', { style: 'margin-top:10px' }, h('summary', { class: 'meta' }, 'Or paste the text'), paste,
        h('button', { class: 'btn small', type: 'button', style: 'margin-top:8px', onclick: () => paste.value.trim().length > 200 ? run(() => fromText(paste.value)) : toast('Paste at least a few sentences') }, 'Validate pasted text'))),
    h('div', { class: 'card' }, h('h3', {}, 'Only checking citations?'), h('p', { class: 'meta' }, 'Paste a reference list and every entry is looked up: fake or mismatched DOIs, unknown titles and retracted papers are flagged. '), h('a', { class: 'btn small', href: '#refcheck' }, 'Open the reference checker →')),
    h('p', { class: 'note' }, 'Your uploads and pasted text stay in this browser; nothing is sent anywhere for this reading-and-structure pass.')));
}

export async function validatePage([arg]) {
  if (arg) {
    view.replaceChildren(h('section', { class: 'section' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Reading the study sentence by sentence…')));
    try { render(await fromEvidara(decodeURIComponent(arg))); }
    catch (e) { view.replaceChildren(h('section', { class: 'section' }, h('div', { class: 'empty' }, 'Could not load that study: ' + e.message, ' ', h('a', { class: 'btn small', href: '#validate' }, 'Validate another')))); }
    return;
  }
  landing();
}
