// Validator integrity checks: each one is checked against a real public record or recomputed from the paper's own
// numbers, and shows what it looked up and where. They are screening signals for a reader or reviewer, never
// accusations and never verdicts on truth.
//  - Publication status: Crossref "updated-by" notices (publisher + Retraction Watch): retraction, expression of
//    concern, correction, withdrawal.
//  - Reference notices: the same lookup across the reference list (batched, up to 200 DOIs).
//  - Journal: DOAJ listing (open-access journals that meet DOAJ criteria) and MEDLINE indexing (NLM Catalog).
//  - Sample size: the paper's own power calculation re-run (normal approximation) and compared with what it states.
//  - Baseline table (trials): Carlisle-style check of the p-values for baseline differences between arms.
//  - Data & code: the repositories and DOIs named in the paper, checked through their public APIs.
//  - Evidence position: the study's PICOS searched by evidence tier, including systematic reviews newer than it.
import { h } from './util.js';
import { pFromT, pFromChi2, zFromP } from './statkit.js';

const T = ms => AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
const getJ = async (url, ms = 12000) => { const r = await fetch(url, { signal: T(ms) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
const card = (title, intro) => { const body = h('div', {}); const el = h('div', { class: 'card vchk' }, h('h3', {}, title), intro ? h('p', { class: 'meta' }, intro) : null, body); return { el, body }; };
const spin = msg => h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' ' + msg);
const chip = (txt, cls = '') => h('span', { class: 'chip ' + cls }, txt);
const cleanDoi = d => String(d || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/[.,;)\]]+$/, '').toLowerCase();
const fmtDate = u => { const p = u?.updated?.['date-parts']?.[0]; return p ? p.filter(Boolean).join('-') : ''; };
const SERIOUS = /retraction|expression_of_concern|withdrawal|removal/;
const LABEL = { retraction: 'Retraction', expression_of_concern: 'Expression of concern', correction: 'Correction', erratum: 'Erratum', corrigendum: 'Corrigendum', withdrawal: 'Withdrawal', removal: 'Removal', addendum: 'Addendum', clarification: 'Clarification' };
const notices = item => {
  const seen = new Set();
  return (item?.['updated-by'] || []).filter(u => u.type !== 'new_version').filter(u => { const k = u.type + u.DOI; if (seen.has(k)) return false; seen.add(k); return true; })
    .map(u => ({ type: u.type, label: LABEL[u.type] || u.label || u.type, doi: u.DOI, date: fmtDate(u), source: (item['updated-by'] || []).filter(x => x.DOI === u.DOI && x.type === u.type).map(x => x.source).join(' + ') }));
};
async function crossrefBatch(dois) {
  const out = new Map();
  for (let i = 0; i < dois.length; i += 40) {
    const part = dois.slice(i, i + 40);
    try {
      const j = await getJ(`https://api.crossref.org/works?filter=${part.map(d => 'doi:' + encodeURIComponent(d)).join(',')}&select=DOI,updated-by,title&rows=40`, 20000);
      for (const it of j.message?.items || []) out.set(String(it.DOI).toLowerCase(), it);
    } catch { /* that batch stays unchecked */ }
  }
  return out;
}
const docDois = doc => {
  const refs = (doc.references && Array.isArray(doc.references.refs)) ? doc.references.refs.map(r => r.doi).filter(Boolean) : [];
  const refSec = doc.sections.find(s => /references|bibliography|works cited|literature cited/i.test(s.title));
  const txt = refSec ? (refSec.text.match(/10\.\d{4,9}\/[^\s"'<>,;)\]}]+/g) || []) : [];
  const self = cleanDoi(doc.doi);
  return [...new Set([...refs, ...txt].map(cleanDoi).filter(d => d && d !== self))].slice(0, 200);
};

// ---------- 1. publication status + reference notices + journal ----------
export function integrityCard(doc) {
  const { el, body } = card('Integrity record: notices, references & journal', 'Looked up live in Crossref (publisher notices and the Retraction Watch database), DOAJ and the NLM Catalog. A notice is a fact on the record; a missing notice does not prove a paper is sound.');
  const status = h('div', {}, spin('Checking Crossref for notices on this paper…'));
  const refs = h('div', {}, spin('Checking the reference list for notices…'));
  const journal = h('div', {}, spin('Checking the journal…'));
  body.append(h('h4', {}, 'This paper'), status, h('h4', {}, 'Its references'), refs, h('h4', {}, 'The journal'), journal);
  (async () => {
    const doi = cleanDoi(doc.doi);
    let issns = [];
    // This paper
    if (!doi) status.replaceChildren(h('p', { class: 'meta' }, 'No DOI, so Crossref cannot be checked for notices on this paper.'));
    else {
      try {
        const w = (await getJ(`https://api.crossref.org/works/${encodeURIComponent(doi)}`)).message;
        issns = w.ISSN || [];
        const n = notices(w); (doc._integrity ||= {}).status = n;
        status.replaceChildren(n.length ? h('ul', { class: 'gaplist' }, ...n.map(x => h('li', { class: SERIOUS.test(x.type) ? 'bad' : '' }, h('b', {}, (SERIOUS.test(x.type) ? '⚠ ' : 'ℹ ') + x.label), ` ${x.date ? 'on ' + x.date : ''} · notice `, h('a', { href: 'https://doi.org/' + x.doi, target: '_blank', rel: 'noopener noreferrer' }, x.doi), h('span', { class: 'meta' }, ` · source: ${x.source}`))))
          : h('div', { class: 'chips' }, chip('✓ No retraction, correction or expression of concern on record in Crossref', 'ok')));
      } catch (e) { status.replaceChildren(h('p', { class: 'meta' }, 'Crossref did not answer for this DOI (' + e.message + ').')); }
    }
    // References
    const ds = docDois(doc);
    if (!ds.length) refs.replaceChildren(h('p', { class: 'meta' }, 'No reference DOIs could be read for this paper.'));
    else {
      const got = await crossrefBatch(ds);
      const hits = ds.map(d => ({ d, it: got.get(d) })).filter(x => x.it).map(x => ({ ...x, n: notices(x.it) })).filter(x => x.n.length);
      const serious = hits.filter(x => x.n.some(n => SERIOUS.test(n.type))), minor = hits.filter(x => !x.n.some(n => SERIOUS.test(n.type)));
      (doc._integrity ||= {}).refsSerious = serious.map(x => `${(x.it.title || [x.d])[0]} (doi:${x.d}; ${x.n.map(n => n.label).join(', ')})`);
      refs.replaceChildren(h('div', { class: 'chips' }, chip(`${got.size} of ${ds.length} reference DOIs found in Crossref`), serious.length ? chip(`⚠ ${serious.length} retracted / under concern`, 'warn') : chip('no retracted or concern-flagged references', 'ok'), minor.length ? chip(`${minor.length} later corrected`) : null),
        hits.length ? h('ul', { class: 'gaplist' }, ...[...serious, ...minor].map(x => h('li', {}, h('b', {}, x.n.map(n => n.label).join(', ') + ': '), h('a', { href: 'https://doi.org/' + x.d, target: '_blank', rel: 'noopener noreferrer' }, (x.it.title || [x.d])[0]), h('span', { class: 'meta' }, ` · ${x.n.map(n => n.date).filter(Boolean).join(', ')}`)))) : null,
        serious.length ? h('p', { class: 'meta' }, 'Citing a later-retracted paper is not misconduct (it may have been retracted after this paper was written), but any conclusion that leans on it needs re-checking.') : null);
    }
    // Journal
    if (!issns.length) { journal.replaceChildren(h('p', { class: 'meta' }, `${doc.journal || 'The journal'}: no ISSN on record, so DOAJ and MEDLINE could not be checked.`)); return; }
    const [doaj, med] = await Promise.all([
      getJ(`https://doaj.org/api/v3/search/journals/${encodeURIComponent(issns.map(i => 'issn:' + i).join(' OR '))}`).then(j => j.results?.[0] || null).catch(() => undefined),
      (async () => { const { euFetch } = await import('./moresrc.js'); const j = await (await euFetch(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=nlmcatalog&retmode=json&term=${encodeURIComponent('(' + issns.map(i => i + '[issn]').join(' OR ') + ') AND currentlyindexed[All]')}`)).json(); return +j.esearchresult.count > 0; })().catch(() => undefined),
    ]);
    const bj = doaj?.bibjson;
    journal.replaceChildren(h('div', { class: 'chips' }, chip(`ISSN ${issns.join(' / ')}`),
      med === undefined ? chip('MEDLINE: could not check') : med ? chip('✓ Currently indexed in MEDLINE', 'ok') : chip('Not currently indexed in MEDLINE'),
      doaj === undefined ? chip('DOAJ: could not check') : doaj ? chip('✓ Listed in DOAJ', 'ok') : chip('Not listed in DOAJ')),
      bj ? h('p', { class: 'meta' }, [bj.editorial?.review_process?.length ? `Peer review (as DOAJ records it): ${bj.editorial.review_process.join(', ')}.` : '', bj.apc ? (bj.apc.has_apc ? ' Charges an article processing charge.' : ' No article processing charge.') : '', bj.license?.[0]?.type ? ` Licence: ${bj.license[0].type}.` : ''].join('')) : null,
      h('p', { class: 'meta' }, 'Not being in MEDLINE or DOAJ is common for new, regional, subscription or non-biomedical journals and is not by itself a warning sign. Being in them means the journal passed those indexes\' selection criteria.'));
  })();
  return el;
}

// ---------- 2. sample size recheck ----------
const pct = s => { const v = parseFloat(String(s).replace(',', '.')); return v > 1 ? v / 100 : v; };
export function sampleSize(doc) {
  const sents = doc.fullText.split(/(?<=[.;])\s+(?=[A-Z(])/);
  const s = sents.find(x => /\bpower\b/i.test(x) && /\b(sample size|detect|participants|patients|subjects|per (group|arm)|in each (group|arm))\b/i.test(x));
  if (!s) return null;
  const ctx = sents.slice(Math.max(0, sents.indexOf(s) - 1), sents.indexOf(s) + 3).join(' ');
  const pw = ctx.match(/(\d{2}(?:\.\d+)?)\s*%\s*power|power\s*(?:of|=|was|at)?\s*(\d{2}(?:\.\d+)?)\s*%|power\s*(?:of|=)\s*(0\.\d+)/i);
  if (!pw) return { sentence: s, note: 'A power statement was found but the power level could not be read.' };
  const power = pct(pw[1] || pw[2] || pw[3]);
  const al = ctx.match(/(?:alpha|α|significance level|type I error(?: rate)?|level of significance)\s*(?:of|=|was|at|set at)?\s*(0?\.\d+|\d+(?:\.\d+)?\s*%)/i);
  const alpha = al ? pct(al[1]) : 0.05;
  const oneSided = /one-?sided|one-?tailed/i.test(ctx);
  const za = zFromP(1 - alpha / (oneSided ? 1 : 2)), zb = zFromP(power);
  let need = null, how = '';
  const d = ctx.match(/effect size\s*(?:\((?:Cohen'?s\s*)?d\)\s*)?(?:of|=|was)?\s*(\d?\.\d+)/i);
  const prop = ctx.match(/\bfrom\s*(\d+(?:\.\d+)?)\s*%\s*to\s*(\d+(?:\.\d+)?)\s*%/i) || ctx.match(/(\d+(?:\.\d+)?)\s*%\s*(?:in the [\w\s-]{2,30}?)?\s*(?:vs\.?|versus|compared (?:with|to)|and)\s*(\d+(?:\.\d+)?)\s*%/i);
  const mean = ctx.match(/difference\s*(?:of|in [\w\s-]{2,30}? of)\s*(\d+(?:\.\d+)?)[^.]{0,60}?(?:SD|standard deviation)\s*(?:of|=)?\s*(\d+(?:\.\d+)?)/i);
  if (d && +d[1] > 0) { const es = +d[1]; need = 2 * ((za + zb) / es) ** 2; how = `standardised effect size d = ${es}`; }
  else if (mean && +mean[1] > 0 && +mean[2] > 0) { const es = +mean[1] / +mean[2]; need = 2 * ((za + zb) / es) ** 2; how = `difference ${mean[1]} with SD ${mean[2]} (d = ${es.toFixed(2)})`; }
  else if (prop) { const p1 = pct(prop[1]), p2 = pct(prop[2]); if (p1 > 0 && p1 < 1 && p2 > 0 && p2 < 1 && p1 !== p2) { const pb = (p1 + p2) / 2; need = (za * Math.sqrt(2 * pb * (1 - pb)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2; how = `proportions ${prop[1]}% vs ${prop[2]}%`; } }
  if (!need) return { sentence: s, power, alpha, note: 'The effect the study was powered for could not be read in a form that can be recomputed (effect size d, a difference with its SD, or two proportions).' };
  const perG = ctx.match(/(\d{2,5})\s*(?:participants|patients|subjects|individuals|people|women|men|children)?\s*(?:per|in each|for each)\s*(?:group|arm)/i);
  const tot = ctx.match(/(?:total (?:sample size )?of|total of|required|needed|sample size of|sample size was|enrol(?:l)?|recruit)\s*(?:at least\s*)?(\d{2,5})/i);
  const drop = ctx.match(/(\d{1,2}(?:\.\d+)?)\s*%\s*(?:drop-?outs?|attrition|loss(?:es)? to follow-?up|withdrawal)/i) || ctx.match(/(?:drop-?out|attrition|loss to follow-?up)\s*(?:rate\s*)?(?:of)?\s*(\d{1,2}(?:\.\d+)?)\s*%/i);
  const dr = drop ? pct(drop[1]) : 0;
  const statedPer = perG ? +perG[1] : tot ? +tot[1] / 2 : null;
  const calc = Math.ceil(need), calcDrop = dr ? Math.ceil(need / (1 - dr)) : null;
  const ref = statedPer == null ? null : (dr && statedPer >= calc * 1.03 ? calcDrop : calc);
  const diff = ref ? (statedPer - ref) / ref : null;
  return { sentence: s, power, alpha, oneSided, how, calc, calcDrop, dropout: dr, statedPer, statedFrom: perG ? perG[0] : tot ? tot[0] : '', diff };
}
export function sampleSizeCard(doc) {
  const r = sampleSize(doc);
  const { el, body } = card('Sample size recheck', 'The paper\'s own power calculation re-run with the standard two-group normal-approximation formula, from the numbers it states.');
  if (!r) { body.append(h('p', { class: 'meta' }, 'No power or sample-size calculation was found in the text. Trials and most comparative studies are expected to report one.')); return el; }
  body.append(h('blockquote', { class: 'quote' }, `“${r.sentence.trim().slice(0, 420)}”`));
  if (r.note) { body.append(h('p', { class: 'meta' }, r.note)); return el; }
  const ok = r.diff == null ? null : Math.abs(r.diff) <= 0.15 || r.diff > 0;
  body.append(h('div', { class: 'chips' }, chip(`power ${Math.round(r.power * 100)}%`), chip(`α ${r.alpha}${r.oneSided ? ' one-sided' : ' two-sided'}`), chip(r.how),
      chip(`recomputed: ${r.calc} per group${r.calcDrop ? ` (${r.calcDrop} with ${Math.round(r.dropout * 100)}% drop-out)` : ''}`, 'ok'),
      r.statedPer != null ? chip(`paper: ${Math.round(r.statedPer)} per group`, ok ? 'ok' : 'warn') : null),
    h('p', {}, r.statedPer == null ? 'The paper\'s target number could not be read next to the calculation; compare the recomputed figure with the methods by hand.'
      : ok ? (r.diff > 0.15 ? 'The stated sample size is larger than the recomputed minimum, which is conservative (extra margin, a continuity correction or planned subgroup analyses can explain it).' : 'The stated sample size agrees with the recomputed figure (within 15%).')
      : `The stated sample size is ${Math.round(-r.diff * 100)}% smaller than this recomputation. Check the assumptions: a one-sided test, a crossover or cluster design, a non-inferiority margin or a t-distribution correction would change the number.`),
    h('p', { class: 'meta' }, 'Normal approximation for two equal groups; cluster, crossover, survival and non-inferiority designs need their own formulas, so treat a mismatch as a question to check rather than an error.'));
  return el;
}

// ---------- 3. baseline table (Carlisle-style) ----------
function ksUniform(ps) {
  const x = [...ps].sort((a, b) => a - b), n = x.length; let D = 0;
  x.forEach((v, i) => { D = Math.max(D, (i + 1) / n - v, v - i / n); });
  const l = (Math.sqrt(n) + 0.12 + 0.11 / Math.sqrt(n)) * D; let p = 0;
  for (let k = 1; k <= 100; k++) p += 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * l * l);
  return { D, p: Math.max(0, Math.min(1, p)) };
}
const numPair = s => { const m = String(s || '').replace(/[−–]/g, '-').replace(/(\d)·(\d)/g, '$1.$2').match(/^\s*(-?\d+(?:\.\d+)?)\s*(?:±|\+\/-|\(|\[)\s*(\d+(?:\.\d+)?)\s*%?\s*[)\]]?\s*$/); if (m) return [+m[1], +m[2]]; const f = String(s || '').trim().match(/^(\d+)\s*\/\s*(\d+)$/); return f ? [+f[1], +f[2], 'split'] : null; };
export function baselineCheck(doc, tableData) {
  if (!/randomi[sz]/i.test(doc.design + ' ' + doc.fullText.slice(0, 4000))) return { applies: false };
  const tables = (doc.tables || []).filter(t => (t.rows || []).length);
  const t = tables.find(x => /baseline|characteristic|demograph/i.test(`${x.label} ${x.caption}`)) || tables.find(x => /^table\s*1\b/i.test(x.label || ''));
  if (!t) return { applies: true, note: 'No baseline-characteristics table could be read from the full text.' };
  const td = tableData(t);
  const nRow = td.rows.find(r => /^\s*(n|no\.?|number( of (participants|patients|subjects))?|participants|patients)\s*(\(n\))?\s*$/i.test(r.label || ''));
  const arms = td.cols.map((c, i) => ({ i, c, n: +((c.match(/\bn\s*=\s*(\d{1,6})/i) || [])[1] || (i && nRow ? (String(nRow.cells[i] || '').match(/^\s*(\d{1,6})\s*$/) || [])[1] : 0) || 0) }))
    .filter(c => c.n > 0 && !/\b(total|overall|all (participants|patients)|whole|combined)\b/i.test(c.c) && !/^p\b|p.?value/i.test(c.c)).slice(0, 2);
  if (arms.length < 2) return { applies: true, table: t.label, note: 'The arm sizes (n = …) are not in the table header, so the baseline comparison cannot be recomputed.' };
  const [A, B] = arms, rows = [];
  for (const r of td.rows) {
    const a = numPair(r.cells[A.i]), b = numPair(r.cells[B.i]); if (!a || !b) continue;
    if (a[2] === 'split' || b[2] === 'split') { if (a[0] + a[1] !== A.n || b[0] + b[1] !== B.n) continue; a[1] = a[0] / A.n * 100; b[1] = b[0] / B.n * 100; }
    const isProp = Math.abs(a[0] / A.n * 100 - a[1]) < 1.5 && Math.abs(b[0] / B.n * 100 - b[1]) < 1.5 && Number.isInteger(a[0]) && Number.isInteger(b[0]);
    let p;
    if (isProp) { const x1 = a[0], x2 = b[0], n = A.n + B.n, c = x1 + x2; if (!c || c === n) continue; const exp = [[c * A.n / n, (n - c) * A.n / n], [c * B.n / n, (n - c) * B.n / n]]; const obs = [[x1, A.n - x1], [x2, B.n - x2]]; let chi = 0; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) chi += (obs[i][j] - exp[i][j]) ** 2 / exp[i][j]; p = pFromChi2(chi, 1); }
    else { if (!(a[1] > 0 && b[1] > 0)) continue; const v1 = a[1] ** 2 / A.n, v2 = b[1] ** 2 / B.n, tt = (a[0] - b[0]) / Math.sqrt(v1 + v2); const df = (v1 + v2) ** 2 / (v1 ** 2 / (A.n - 1) + v2 ** 2 / (B.n - 1)); p = pFromT(Math.abs(tt), df); }
    if (!Number.isFinite(p)) continue;
    if (isProp && rows.some(x => x.kind === 'n (%)' && Math.abs(x.p - p) < 1e-9)) continue;   // the other side of a binary variable
    rows.push({ label: r.label, p, kind: isProp ? 'n (%)' : 'mean (SD)' });
  }
  if (rows.length < 6) return { applies: true, table: t.label, arms: [A, B].map(x => td.cols[x.i]), rows, note: `Only ${rows.length} baseline variables could be read as two-arm summaries; at least 6 are needed for a distribution check.` };
  const cont = rows.filter(r => r.kind === 'mean (SD)');
  const basis = cont.length >= 5 ? 'continuous' : 'all';
  const ps = (basis === 'continuous' ? cont : rows).map(r => r.p), ks = ksUniform(ps);
  const low = ps.filter(p => p < 0.05).length, high = ps.filter(p => p > 0.95).length;
  return { applies: true, table: t.label, arms: [A, B].map(x => td.cols[x.i]), rows, ks, low, high, basis, nTested: ps.length };
}
export function baselineCard(doc, tableData) {
  const r = baselineCheck(doc, tableData);
  if (!r.applies) return null;
  const { el, body } = card('Baseline-table check (randomised trials)', 'In a properly randomised trial, differences between arms at baseline arise by chance, so the p-values for those differences should spread evenly between 0 and 1 (Carlisle\'s method). Too many very similar or very different arms can be a sign of a data problem.');
  if (r.note) { body.append(h('p', { class: 'meta' }, (r.table ? r.table + ': ' : '') + r.note)); return el; }
  const bins = Array(10).fill(0); r.rows.forEach(x => bins[Math.min(9, Math.floor(x.p * 10))]++);
  const mx = Math.max(1, ...bins);
  const flag = r.ks.p < 0.001, mild = !flag && r.ks.p < 0.01;
  body.append(h('div', { class: 'chips' }, chip(`${r.table}: ${r.rows.length} variables`), chip(`arms: ${r.arms.join(' vs ')}`), chip(`p < 0.05: ${r.low}`), chip(`p > 0.95: ${r.high}`), chip(`uniformity test p = ${r.ks.p < 0.001 ? '< 0.001' : r.ks.p.toFixed(3)} (${r.nTested}${r.basis === 'continuous' ? ' continuous' : ''} variables)`, flag ? 'warn' : mild ? '' : 'ok')),
    h('div', { class: 'vchk-hist', role: 'img', 'aria-label': 'Histogram of baseline p-values in ten bins' }, ...bins.map((b, i) => h('div', { class: 'vchk-bin', title: `${(i / 10).toFixed(1)}–${((i + 1) / 10).toFixed(1)}: ${b}` }, h('i', { style: `height:${Math.round(b / mx * 100)}%` }), h('span', {}, (i / 10).toFixed(1))))),
    h('p', {}, mild ? 'A mild departure from an even spread. With few variables, rounded summary values and counts, this is common in genuine trials and is not by itself a concern.' : flag ? 'The baseline p-values are clearly not evenly spread. This is a screening signal only: stratified or minimised randomisation, rounding of summary statistics, skewed variables and correlated variables all distort it. Check the raw table before drawing any conclusion.'
      : 'The baseline p-values are consistent with chance differences between randomised arms.'),
    h('details', { class: 'exrev' }, h('summary', {}, h('span', { class: 'exrole' }, h('b', {}, 'Each variable'))), h('div', { class: 'exbody' }, h('ul', { class: 'gaplist' }, ...r.rows.map(x => h('li', {}, `${x.label || '—'} (${x.kind}): p = ${x.p < 0.001 ? '< 0.001' : x.p.toFixed(3)}`))))),
    h('p', { class: 'meta' }, 'Recomputed from the summary values printed in the table (Welch t-test for means, χ² for counts). Carlisle JB, Anaesthesia 2017;72:944–52.'));
  return el;
}

// ---------- 4. data & code links ----------
export function dataLinks(doc) {
  const t = doc.fullText;
  const stmt = (t.match(/[^.]*\b(data (availability|sharing|access)|availability of (data|materials)|code availability|(data|datasets?|code|scripts?) (are|is|were|will be) (publicly |openly |freely )?(available|deposited|accessible))\b[^.]*\./gi) || []).slice(0, 4);
  const onRequest = /available (from|on|upon) (the )?(corresponding author )?(on |upon )?(reasonable )?request|on reasonable request/i.test(t);
  const urls = [...new Set((t.match(/https?:\/\/[^\s)\]>"'<,;]+/g) || []).map(u => u.replace(/[.,;:]+$/, '')))];
  const dois = [...new Set((t.match(/\b10\.(5281|6084|5061|17605|7910|17632|18150|5066|15131|25740)\/[^\s"'<>,;)\]]+/g) || []).map(cleanDoi))];
  const links = [];
  for (const u of urls) {
    let m;
    if ((m = u.match(/github\.com\/([\w.-]+)\/([\w.-]+)/i))) links.push({ kind: 'GitHub', url: u, api: `https://api.github.com/repos/${m[1]}/${m[2].replace(/\.git$/, '')}`, name: (j) => j.full_name, extra: j => j.archived ? 'archived' : `updated ${String(j.pushed_at || '').slice(0, 10)}` });
    else if ((m = u.match(/zenodo\.org\/(?:records?|deposit)\/(\d+)/i))) links.push({ kind: 'Zenodo', url: u, api: `https://zenodo.org/api/records/${m[1]}`, name: j => j.metadata?.title, extra: j => j.metadata?.access_right || '' });
    else if ((m = u.match(/osf\.io\/([a-z0-9]{5})\b/i))) links.push({ kind: 'OSF', url: u, api: `https://api.osf.io/v2/guids/${m[1]}/`, name: j => j.data?.attributes?.title || j.data?.id, extra: j => j.data?.type || '' });
    else if (/figshare|datadryad|dataverse|openneuro|physionet|ebi\.ac\.uk\/(ena|biostudies|pride)|ncbi\.nlm\.nih\.gov\/(geo|sra|bioproject)|kaggle|mendeley\.com\/datasets|gitlab|bitbucket|huggingface/i.test(u)) links.push({ kind: (u.match(/\/\/(?:www\.)?([^/]+)/) || [])[1], url: u });
  }
  for (const d of dois) links.push({ kind: 'DataCite DOI', url: 'https://doi.org/' + d, api: `https://api.datacite.org/dois/${encodeURIComponent(d)}`, name: j => j.data?.attributes?.titles?.[0]?.title, extra: j => j.data?.attributes?.publisher || '' });
  return { stmt, onRequest, links: links.slice(0, 15) };
}
export function dataLinksCard(doc) {
  const r = dataLinks(doc);
  const { el, body } = card('Data & code availability (checked)', 'The data and code statements, and every repository the paper names, checked through the repository\'s own public API.');
  body.append(r.stmt.length ? h('div', {}, ...r.stmt.map(s => h('blockquote', { class: 'quote' }, `“${s.trim().slice(0, 360)}”`))) : h('p', { class: 'meta' }, 'No data or code availability statement was found.'),
    r.onRequest ? h('p', { class: 'note' }, 'ℹ Data are said to be "available on request". That cannot be checked from outside and depends on the authors answering.') : null);
  if (!r.links.length) { body.append(h('p', { class: 'meta' }, 'No repository link or data DOI was found in the text.')); return el; }
  const list = h('ul', { class: 'gaplist' });
  body.append(list);
  for (const L of r.links) {
    const li = h('li', {}, h('b', {}, L.kind + ': '), h('a', { href: L.url, target: '_blank', rel: 'noopener noreferrer' }, L.url.length > 70 ? L.url.slice(0, 69) + '…' : L.url), ' ', L.api ? h('span', { class: 'meta' }, '· checking…') : h('span', { class: 'meta' }, '· this site does not allow a check from the browser; open it to confirm'));
    list.append(li);
    if (L.api) getJ(L.api).then(j => { li.lastChild.replaceWith(chip(`✓ exists${L.name(j) ? ': ' + String(L.name(j)).slice(0, 60) : ''}${L.extra(j) ? ' · ' + L.extra(j) : ''}`, 'ok')); })
      .catch(e => { li.lastChild.replaceWith(chip(/404/.test(e.message) ? '✗ not found (404): link broken or record removed' : `could not check (${e.message})`, /404/.test(e.message) ? 'warn' : '')); });
  }
  return el;
}

// ---------- 5. evidence position (PICOS) ----------
export function evidencePositionCard(doc) {
  const rec = doc.rec;
  if (!rec) return null;
  const { el, body } = card('Where this study sits in the evidence', 'This study\'s PICOS (from its MeSH headings and abstract) searched in Europe PMC by evidence tier, including systematic reviews published after it.');
  const go = h('button', { class: 'btn small', type: 'button', onclick: () => run() }, 'Find the evidence on the same question');
  body.append(h('div', { class: 'row' }, go));
  async function run() {
    go.disabled = true; body.replaceChildren(spin('Reading the PICOS and searching each evidence tier…'));
    try {
      const C = await import('./customlab.js');
      const a = { title: doc.title, mesh: rec.mesh || [], keywords: rec.keywords || [], pubTypes: rec.pubTypes || [], abstractHtml: rec.abstract || '', source: doc.source };
      const p = await C.extractPicos(a, doc.fullText.slice(0, 6000));
      const tiers = ['ma', 'rct', 'ct', 'obs'];
      const found = await C.searchTiers(p.P, tiers, 3);
      if (!found || !found.base) { body.replaceChildren(h('p', { class: 'meta' }, 'Not enough PICOS terms could be read to search for the same question.')); return; }
      const { epmcCount, searchArticles } = await import('./api.js');
      const yr = +doc.year || 0, ma = C.TIERS.find(t => t.id === 'ma').q;
      const newer = yr ? await epmcCount(`(${found.base}) AND ${ma} AND PUB_YEAR:[${yr + 1} TO 3000]`).catch(() => null) : null;
      const latest = await searchArticles({ query: `(${found.base}) AND ${ma}`, field: '', days: 0, openOnly: false, pageSize: 3, sort: 'date' }).then(r => r.results).catch(() => []);
      const terms = ['P', 'I', 'C', 'O', 'M'].flatMap(k => p.P[k].filter(x => x.on).map(x => `${k}: ${x.t}`));
      body.replaceChildren(h('div', { class: 'chips' }, ...terms.map(t => chip(t))),
        found.drop.length ? h('p', { class: 'meta' }, `Widened by leaving out: ${found.drop.join(', ')}.`) : null,
        h('div', { class: 'chips' }, ...found.groups.map(g => chip(`${C.TIERS.find(t => t.id === g.id).name}: ${g.hits.toLocaleString()}`, g.id === p.tier ? 'ok' : ''))),
        newer != null ? h('p', {}, newer ? h('b', {}, `${newer.toLocaleString()} systematic review${newer === 1 ? '' : 's'} or meta-analys${newer === 1 ? 'is' : 'es'} on the same question appeared after ${yr}. `) : `No systematic review on the same question appeared after ${yr}. `,
          newer ? 'Read this study alongside the newer synthesis.' : '') : null,
        latest.length ? h('div', {}, h('b', {}, 'Most recent reviews: '), h('ul', { class: 'gaplist' }, ...latest.map(r => h('li', {}, h('a', { href: `#paper/${encodeURIComponent(r.pmcid || (r.pmid ? 'MED:' + r.pmid : r.id))}` }, r.title), h('span', { class: 'meta' }, ` · ${r.journal || ''} ${r.year || ''}`))))) : null,
        doc.pmcid || rec.pmid ? h('p', {}, h('a', { href: `#paper/${encodeURIComponent(doc.pmcid || 'MED:' + rec.pmid)}/analysis` }, 'Open the customised analysis to pull these into a combined analysis ›')) : null,
        h('p', { class: 'meta' }, 'Counts are Europe PMC records matching the PICOS terms; some will be off-topic. Edit the PICOS in the customised analysis for a tighter search.'));
      import('./trialbias.js').then(TB => { const t = TB.termsFromPicos(p.P); if (t.cond || t.intr) body.append(TB.registryCard(t)); }).catch(() => {});
    } catch (e) { body.replaceChildren(h('p', { class: 'meta' }, 'Could not search right now: ' + e.message), h('div', { class: 'row' }, go)); go.disabled = false; }
  }
  return el;
}
