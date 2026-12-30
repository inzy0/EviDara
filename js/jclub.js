// Journal club: pick papers (from My Library, a paper page, or pasted DOIs / PMIDs / PMCIDs) and get an evidence table
// and a printable handout. Every table cell starts as text quoted from the paper's own abstract as indexed in Europe PMC
// (PubMed as fallback); the reader can edit any cell, and edited cells are marked. Exports: Word (.docx) handout,
// Word evidence table (landscape), PDF via the browser's print dialog, CSV, and copy-as-table for spreadsheets.
// Appraisal prompts are Evidara's own short questions per study design, not a copy of any published checklist.
import { h, store, toast, copyText, download } from './util.js';
import { gradeWorksheet, gradeRows, GRADE_HEAD, GRADE_CREDIT } from './grade.js';
import * as Lib from './library.js';

const view = document.getElementById('view');
const KEY = 'jclub';
const MAX = 20;
const CELL = 520; // characters kept per table cell (the handout keeps the full section text)

export const COLS = [
  ['study', 'Study', 1.25], ['design', 'Design', 0.85], ['aim', 'Aim / question', 1.5], ['methods', 'Methods & participants', 1.9],
  ['results', 'Main results', 2.2], ['conclusion', 'Authors\u2019 conclusion', 1.6], ['flags', 'Flags', 0.8], ['notes', 'Our appraisal / notes', 1.4],
];

const S = () => store.get(KEY, null) || { meta: { title: 'Journal club', date: new Date().toISOString().slice(0, 10), presenter: '', notes: '' }, keys: [], recs: {}, edits: {} };
const save = st => store.set(KEY, st);

// DOI / PMID / PMCID / Europe PMC key / doi.org or pubmed URL -> the key getArticle() understands.
export function normKey(raw) {
  let s = String(raw || '').trim().replace(/[.,;]+$/, '');
  if (!s) return null;
  let m;
  if ((m = s.match(/(?:doi\.org\/|doi:\s*)(10\.\d{4,9}\/\S+)/i)) || (m = s.match(/^(10\.\d{4,9}\/\S+)$/))) return m[1].toLowerCase();
  if ((m = s.match(/\b(PMC\d{4,})\b/i))) return m[1].toUpperCase();
  if ((m = s.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{5,9})/i)) || (m = s.match(/^(?:PMID:?\s*|MED:)(\d{5,9})$/i)) || (m = s.match(/^(\d{5,9})$/))) return 'MED:' + m[1];
  if ((m = s.match(/^(PPR:PPR\d+)$/i))) return m[1].toUpperCase();
  if (/^[A-Z]{2,5}:[\w.-]+$/.test(s)) return s;   // other Europe PMC sources saved from Explore (AGR:, CTX:, …)
  return null;
}

// ---------- pull the record and slot the abstract into columns ----------
const SEC = {
  aim: /\b(objective|aims?|purpose|goal|question|hypothes|rationale)/i,
  bg: /\b(background|introduction|context|importance)/i,
  methods: /\b(method|design|setting|participant|patient|population|material|intervention|measure|procedure|data source|study selection|eligib|search|exposure|subjects|sample)/i,
  results: /\b(result|finding|main outcome|outcome)/i,
  conclusion: /\b(conclusion|interpretation|implication|significance|discussion|relevance)/i,
};
const clip = (s, n = CELL) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + ' \u2026' : s; };
const sentences = t => String(t || '').match(/(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+(?=\s|$)|$)/g)?.map(x => x.trim()).filter(Boolean) || [];

export function slot(sections) {
  const out = { aim: '', methods: '', results: '', conclusion: '', structured: false };
  const named = sections.filter(s => !/^abstract$/i.test(s.title));
  if (named.length >= 2) {
    out.structured = true;
    const take = re => named.filter(s => re.test(s.title)).map(s => (named.length > 1 ? `${s.title}: ` : '') + s.text);
    out.aim = take(SEC.aim).join('\n') || take(SEC.bg).slice(-1).join('');
    out.methods = named.filter(s => SEC.methods.test(s.title) && !SEC.results.test(s.title)).map(s => `${s.title}: ${s.text}`).join('\n');
    out.results = named.filter(s => SEC.results.test(s.title) && !SEC.conclusion.test(s.title)).map(s => s.text).join('\n');
    out.conclusion = named.filter(s => SEC.conclusion.test(s.title)).map(s => s.text).join('\n');
    return out;
  }
  // Unstructured abstract: first sentence as the aim, last as the conclusion, the middle as results. Still verbatim.
  const ss = sentences(sections.map(s => s.text).join(' '));
  if (!ss.length) return out;
  if (ss.length < 3) { out.results = ss.join(' '); return out; }
  out.aim = ss[0]; out.conclusion = ss[ss.length - 1];
  const mid = ss.slice(1, -1); const mi = mid.findIndex(x => /\b(we (conducted|performed|enrolled|recruited|searched|analy[sz]ed|included)|participants|patients were|randomi[sz]ed|data were)/i.test(x));
  if (mi >= 0 && mid.length > 1) { out.methods = mid[mi]; mid.splice(mi, 1); }
  out.results = mid.join(' ');
  return out;
}

async function fetchRec(key) {
  const { getArticle, abstractSections, designOf } = await import('./api.js');
  const { vancouver } = await import('./cite.js');
  const { studyDesign } = await import('./verify.js');
  const a = await getArticle(key);
  if (!a) throw new Error('not found in Europe PMC or PubMed');
  a.pubTypes ||= []; a.corrections ||= []; a.authors ||= [];
  const secs = abstractSections(a.abstractHtml);
  let design = studyDesign(a);
  if (/^(research article|journal article|other)/i.test(design) || /retract|errat|correct|published erratum|expression of concern|news|historical/i.test(design)) { const d = designOf(`${a.title} ${secs.map(s => s.text).join(' ').slice(0, 3000)}`); design = /^other/i.test(d) ? 'Not stated (check the paper)' : `${d} (inferred from the abstract — check)`; }
  const flags = [];
  if (a.pubTypes.some(t => /retracted publication/i.test(t)) || a.corrections.some(c => /retraction in/i.test(c.type || ''))) flags.push('RETRACTED');
  if (a.pubTypes.some(t => /retraction of publication/i.test(t))) flags.push('Retraction notice');
  if (a.corrections.some(c => /expression of concern/i.test(c.type || ''))) flags.push('Expression of concern');
  if (a.corrections.some(c => /erratum in|correction in/i.test(c.type || ''))) flags.push('Corrected');
  if (a.source === 'PPR') flags.push('Preprint (not peer reviewed)');
  if (!secs.length) flags.push('No abstract');
  if (a.isOA) flags.push('Open access');
  const first = a.authors[0]?.last || a.authors[0]?.name || (a.authorString || '').split(',')[0] || 'Anon';
  const keyNow = a.pmcid || (a.source === 'MED' && a.pmid ? `MED:${a.pmid}` : key);
  return {
    key, open: keyNow, title: a.title, first, etal: a.authors.length > 1 || /,/.test(a.authorString || ''), year: a.year || '', journal: a.journal || '',
    doi: a.doi || '', pmid: a.pmid || '', pmcid: a.pmcid || '', cite: vancouver(a), design, flags, citedBy: a.citedBy || 0,
    sections: secs, ...slot(secs), fetched: new Date().toISOString().slice(0, 10),
  };
}

// Default cell text for a record (before the reader's edits).
export function cellOf(r, col) {
  if (col === 'study') return `${r.first}${r.etal ? ' et al.' : ''} (${r.year || 'n.d.'})\n${r.journal}${r.doi ? `\ndoi:${r.doi}` : r.pmid ? `\nPMID ${r.pmid}` : ''}`;
  if (col === 'design') return r.design;
  if (col === 'flags') return (r.flags || []).join('\n');
  if (col === 'notes') return '';
  return clip(r[col]);
}
const val = (st, r, col) => st.edits?.[r.key]?.[col] ?? cellOf(r, col);

// ---------- appraisal prompts (Evidara's own wording) ----------
const PROMPTS = [
  [/systematic|meta-?analys|umbrella/i, 'Systematic review / meta-analysis', ['Is the question focused (population, intervention or exposure, comparison, outcomes)?', 'Was the search wide enough (databases, grey literature, languages, dates) to find most relevant studies?', 'Were the included studies checked for risk of bias, and did that change the conclusions?', 'Were the results combined sensibly? How much heterogeneity was there and was it explained?', 'Is there a sign of publication or small-study bias?', 'How certain is the evidence for the main outcomes (e.g. GRADE)?']],
  [/randomi[sz]ed|clinical trial|\brct\b/i, 'Trial', ['Was allocation truly random and concealed until assignment?', 'Were the groups similar at the start, and treated the same apart from the intervention?', 'Who was blinded (participants, clinicians, assessors), and could lack of blinding bias the outcome?', 'How many were lost to follow-up, and were they analysed in the groups they were assigned to?', 'Are the outcomes ones patients care about? How large and how precise is the effect (CI, NNT)?', 'Do these participants and this setting resemble ours?']],
  [/diagnos|accuracy|sensitivity|specificity/i, 'Diagnostic accuracy', ['Was there an appropriate reference standard, applied to everyone?', 'Were the index test and reference standard read independently (blinded)?', 'Did the patients cover the range seen in practice (spectrum)?', 'What are the sensitivity, specificity and likelihood ratios, with confidence intervals?', 'Would the test change management in our setting?']],
  [/cohort|longitudinal|observational|prospective|retrospective/i, 'Cohort / observational', ['Were exposure and outcome measured the same, valid way for everyone?', 'Which confounders were measured and adjusted for, and which might be missing?', 'Was follow-up long enough and complete enough?', 'Is there a dose\u2013response or a plausible mechanism?', 'How large and precise is the association, and does the wording stay associational rather than causal?']],
  [/case-?control/i, 'Case-control', ['Were cases and controls drawn from the same base population?', 'Could recall or selection bias explain the difference?', 'Were matching and adjustment adequate for the main confounders?', 'How precise are the odds ratios?']],
  [/cross-?sectional|survey|questionnaire|prevalence/i, 'Cross-sectional / survey', ['Is the sample representative of the population it describes? What was the response rate?', 'Were the questionnaires or measures validated?', 'Are causal claims made from data collected at one time point?', 'Are the estimates reported with confidence intervals?']],
  [/qualitative|interview|focus group/i, 'Qualitative', ['Is a qualitative approach right for the question?', 'How were participants chosen, and whose voices might be missing?', 'Is the analysis described clearly enough to follow, and are quotes used fairly?', 'Did the researchers reflect on their own influence?', 'How far do the findings transfer to our setting?']],
  [/guideline|consensus|position/i, 'Guideline / consensus', ['Who developed it, and were conflicts of interest declared and managed?', 'Was the evidence searched for and graded systematically?', 'Are recommendations clearly linked to the evidence and its certainty?', 'Is it current and applicable here?']],
  [/case report|case series/i, 'Case report / series', ['Is the case described in enough detail to judge it?', 'Are other explanations considered?', 'What, if anything, should it change \u2014 or is it a signal for further study?']],
];
const GENERIC = ['What question does the study answer, and is the design right for it?', 'What are the main sources of bias?', 'How large and how precise are the main results?', 'Would this change what we do? What would we need to know first?'];
export function promptsFor(design) { for (const [re, label, qs] of PROMPTS) if (re.test(design || '')) return { label, qs }; return { label: 'General', qs: GENERIC }; }

// ---------- exports ----------
const studyLine = r => `${r.first}${r.etal ? ' et al.' : ''} ${r.year}`.trim();
export function tableRows(st) { return [COLS.map(c => c[1]), ...st.keys.map(k => st.recs[k]).filter(Boolean).map(r => COLS.map(([c]) => val(st, r, c)))]; }

function handoutBlocks(st, { table = true } = {}) {
  const m = st.meta; const recs = st.keys.map(k => st.recs[k]).filter(Boolean);
  const B = [{ t: 'h1', text: m.title || 'Journal club' }, { t: 'p', text: [m.date && `Date: ${m.date}`, m.presenter && `Presenter: ${m.presenter}`, `${recs.length} ${recs.length === 1 ? 'paper' : 'papers'}`].filter(Boolean).join('   \u00b7   ') }];
  if (m.notes) B.push({ t: 'p', text: m.notes });
  B.push({ t: 'small', text: 'Abstract text below is quoted from the paper\u2019s record in Europe PMC / PubMed. Check every point against the full paper before relying on it.' });
  recs.forEach((r, i) => {
    B.push({ t: 'line' }, { t: 'h2', text: `${i + 1}. ${r.title}` }, { t: 'p', text: r.cite });
    B.push({ t: 'p', bold: true, text: `Design: ${val(st, r, 'design')}${r.flags?.length ? '   \u00b7   ' + r.flags.join(' \u00b7 ') : ''}` });
    if (r.flags?.includes('RETRACTED')) B.push({ t: 'p', bold: true, text: '\u26a0 This paper has been retracted. Discuss why, and do not rely on its findings.' });
    for (const s of r.sections || []) B.push({ t: 'quote', label: s.title, text: s.text });
    const ed = st.edits?.[r.key] || {};
    const changed = COLS.filter(([c]) => c !== 'notes' && ed[c] != null && ed[c] !== cellOf(r, c));
    if (changed.length) for (const [c, l] of changed) B.push({ t: 'quote', label: `${l} (edited by the group)`, text: ed[c] });
    if (ed.notes) B.push({ t: 'quote', label: 'Our notes', text: ed.notes });
    const P = promptsFor(val(st, r, 'design'));
    B.push({ t: 'h3', text: `Appraisal questions \u2014 ${P.label}` }, ...P.qs.map(q => ({ t: 'li', text: q })), { t: 'p', text: 'Notes:' }, { t: 'line' }, { t: 'line' }, { t: 'line' });
  });
  const gRows = gradeRows(st.grade || [], k => { const r = st.recs[k]; return r && { short: studyLine(r), design: val(st, r, 'design') }; });
  if (gRows.length) B.push({ t: 'h2', text: 'Certainty of the evidence (GRADE, group judgement)' }, { t: 'table', header: true, size: 14, cols: [1.3, 1.6, 0.7, 1.3, 1, 0.9, 1.4], rows: [GRADE_HEAD, ...gRows] }, { t: 'small', text: GRADE_CREDIT });
  B.push({ t: 'h2', text: 'For the whole group' }, ...['Taken together, what do these papers tell us?', 'Would they change our practice? If so, what would we need first?', 'What question should next session\u2019s search answer?'].map(q => ({ t: 'li', text: q })));
  if (table && recs.length) B.push({ t: 'pb' }, { t: 'h2', text: 'Evidence table' }, { t: 'table', header: true, size: 14, cols: COLS.map(c => c[2]), rows: tableRows(st) });
  B.push({ t: 'small', text: `Prepared with Evidara (free, open sources) on ${new Date().toISOString().slice(0, 10)}. Appraisal prompts are Evidara\u2019s own short questions, not a published checklist.` });
  return B;
}
const fileBase = st => (st.meta.title || 'journal-club').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'journal-club';
const csvCell = s => /[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s);

// Print: a clean document outside the app shell, in its own window, so the browser's "Save as PDF" gives a tidy file.
export function printHtml(st, kind) {
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  const B = kind === 'table' ? [{ t: 'h1', text: `${st.meta.title || 'Journal club'} \u2014 evidence table` }, { t: 'small', text: 'Cells quoted from each paper\u2019s abstract (Europe PMC / PubMed) unless marked as edited. Check against the full paper.' }, { t: 'table', rows: tableRows(st), header: true }] : handoutBlocks(st);
  const html = B.map(b => b.t === 'h1' ? `<h1>${esc(b.text)}</h1>` : b.t === 'h2' ? `<h2>${esc(b.text)}</h2>` : b.t === 'h3' ? `<h3>${esc(b.text)}</h3>` : b.t === 'li' ? `<li>${esc(b.text)}</li>`
    : b.t === 'small' ? `<p class="s">${esc(b.text)}</p>` : b.t === 'quote' ? `<p class="q"><b>${esc(b.label)}:</b> ${esc(b.text)}</p>` : b.t === 'line' ? '<div class="ln"></div>' : b.t === 'pb' ? '<div class="pb"></div>'
    : b.t === 'table' ? `<table><thead><tr>${b.rows[0].map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.slice(1).map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : `<p${b.bold ? ' class="b"' : ''}>${esc(b.text)}</p>`).join('').replace(/(<li>.*?<\/li>)+/gs, m => `<ul>${m}</ul>`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(st.meta.title || 'Journal club')}</title><style>
    @page{size:A4 ${kind === 'table' ? 'landscape' : 'portrait'};margin:16mm}body{font:11pt/1.45 Georgia,'Times New Roman',serif;color:#111;margin:0}
    h1{font:700 20pt/1.2 system-ui,sans-serif;margin:0 0 6px}h2{font:700 13pt/1.3 system-ui,sans-serif;margin:18px 0 4px}h3{font:700 11pt system-ui,sans-serif;margin:12px 0 4px}
    p{margin:4px 0}.s{font-size:9pt;color:#555;font-style:italic}.q{margin-left:14px}.b{font-weight:700}.ln{border-bottom:1px solid #bbb;height:22px}.pb{break-after:page}
    table{border-collapse:collapse;width:100%;font:${kind === 'table' ? '8.5' : '7.5'}pt/1.35 system-ui,sans-serif}th,td{border:1px solid #bbb;padding:4px 5px;vertical-align:top;text-align:left}th{background:#ede9f7}thead{display:table-header-group}tr{break-inside:avoid}
  </style></head><body>${html}<script>onload=()=>{setTimeout(()=>print(),200)}<\/script></body></html>`;
}
function printDoc(st, kind) {
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to print, or use the Word export.'); return; }
  w.document.write(printHtml(st, kind)); w.document.close();
}

// ---------- add from other pages ----------
export function addKey(key, rec) {
  const k = normKey(key) || key; const st = S();
  if (st.keys.includes(k)) { toast('Already in your journal club'); return false; }
  if (st.keys.length >= MAX) { toast(`A session holds up to ${MAX} papers`); return false; }
  st.keys.push(k); if (rec) st.recs[k] = rec; save(st); toast('Added to Journal club'); return true;
}

// ---------- page ----------
export async function jclubPage(args = []) {
  const st = S();
  const q = new URLSearchParams((location.hash.split('?')[1]) || '');
  if (q.get('add')) { const k = normKey(q.get('add')) || q.get('add'); if (!st.keys.includes(k) && st.keys.length < MAX) { st.keys.push(k); save(st); } history.replaceState(null, '', '#jclub'); }

  const status = h('p', { class: 'meta jc-status', role: 'status' });
  const tableBox = h('div', { class: 'jc-tablewrap' });
  const gradeBox = h('div', { class: 'jc-grade' });
  const renderGrade = () => { st.grade ||= []; const papers = st.keys.map(k => st.recs[k]).filter(Boolean).map(r => ({ key: r.key, short: studyLine(r), design: val(st, r, 'design') })); gradeBox.replaceChildren(gradeWorksheet(st.grade, papers, () => save(st))); };
  const listBox = h('div', { class: 'jc-list' });
  const libBox = h('div', { class: 'jc-lib', hidden: true });

  const metaIn = (k, label, attrs = {}) => h('label', { class: 'jc-field' }, h('span', { class: 'meta' }, label),
    h('input', { ...attrs, value: st.meta[k] || '', oninput: e => { st.meta[k] = e.target.value; save(st); } }));
  const notesIn = h('textarea', { class: 'jc-notes', rows: 2, 'aria-label': 'Session notes', placeholder: 'Why these papers, the clinical question, what to read before the session…', oninput: e => { st.meta.notes = e.target.value; save(st); } });
  notesIn.value = st.meta.notes || '';

  const paste = h('textarea', { class: 'jc-paste', rows: 3, placeholder: 'Paste DOIs, PMIDs, PMCIDs or doi.org / PubMed links — one per line', 'aria-label': 'Paper identifiers' });
  const addPasted = () => {
    const lines = paste.value.replace(/\b(PMID|PMCID|doi)\s*:\s*/gi, '$1:').split(/[\n\s,;]+/).map(x => x.trim()).filter(Boolean);
    let n = 0, bad = [];
    for (const l of lines) { const k = normKey(l); if (!k) { bad.push(l); continue; } if (st.keys.includes(k)) continue; if (st.keys.length >= MAX) break; st.keys.push(k); n++; }
    save(st); paste.value = bad.join('\n');
    toast(n ? `Added ${n} ${n === 1 ? 'paper' : 'papers'}${bad.length ? ` · ${bad.length} not recognised (left in the box)` : ''}` : bad.length ? 'Not recognised: use a DOI, PMID or PMCID' : 'Nothing new to add');
    if (n) loadAll();
  };

  function renderLib() {
    const rs = Lib.readings();
    if (!rs.length) { libBox.replaceChildren(h('p', { class: 'meta' }, 'Your Library has no saved papers yet. Use Save on any paper in Explore, or paste identifiers above.')); return; }
    const byF = {}; for (const r of rs) (byF[r.folder || 'Unfiled'] ||= []).push(r);
    libBox.replaceChildren(...Object.entries(byF).map(([f, items]) => h('details', { class: 'jc-folder', open: Object.keys(byF).length <= 3 },
      h('summary', {}, `${f} `, h('span', { class: 'meta' }, `(${items.length})`)),
      ...items.map(r => { const k = normKey(r.source) || r.source; const usable = !/^#/.test(r.source || '');
        return h('label', { class: 'jc-libitem' + (usable ? '' : ' off') }, h('input', { type: 'checkbox', disabled: !usable, checked: st.keys.includes(k), onchange: e => {
          if (e.target.checked) { if (st.keys.length >= MAX) { e.target.checked = false; toast(`A session holds up to ${MAX} papers`); return; } if (!st.keys.includes(k)) st.keys.push(k); }
          else { st.keys = st.keys.filter(x => x !== k); }
          save(st); loadAll(); } }), h('span', {}, r.title || r.source, usable ? null : h('span', { class: 'meta' }, ' · a search, not a paper'))); }))));
  }

  function renderList() {
    if (!st.keys.length) { listBox.replaceChildren(h('div', { class: 'empty jc-empty' }, h('b', {}, 'No papers yet.'), ' Tick papers from your Library or paste identifiers, and the evidence table fills in here.')); return; }
    listBox.replaceChildren(...st.keys.map((k, i) => { const r = st.recs[k];
      return h('div', { class: 'jc-item' + (r?.flags?.includes('RETRACTED') ? ' bad' : '') },
        h('span', { class: 'jc-n' }, String(i + 1)),
        h('div', { class: 'jc-it' }, r ? h('a', { href: `#paper/${encodeURIComponent(r.open || k)}` }, r.title) : h('span', {}, k),
          h('div', { class: 'meta' }, r ? [studyLine(r), r.journal, r.design].filter(Boolean).join(' · ') : (st.errs?.[k] ? `Could not load: ${st.errs[k]}` : 'Loading\u2026')),
          r?.flags?.length ? h('div', { class: 'jc-flags' }, ...r.flags.map(f => h('span', { class: 'jc-flag' + (/RETRACT|concern/i.test(f) ? ' bad' : /Preprint|No abstract|Corrected/.test(f) ? ' warn' : '') }, f))) : null),
        h('div', { class: 'jc-acts' },
          h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { [st.keys[i - 1], st.keys[i]] = [st.keys[i], st.keys[i - 1]]; save(st); draw(); } }, '\u2191'),
          h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Move down', disabled: i === st.keys.length - 1, onclick: () => { [st.keys[i + 1], st.keys[i]] = [st.keys[i], st.keys[i + 1]]; save(st); draw(); } }, '\u2193'),
          h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Remove', onclick: () => { st.keys.splice(i, 1); delete st.recs[k]; save(st); draw(); } }, '\u2715'))); }));
  }

  function renderTable() {
    const recs = st.keys.map(k => st.recs[k]).filter(Boolean);
    if (!recs.length) { tableBox.replaceChildren(); return; }
    const tbl = h('table', { class: 'jc-table' },
      h('thead', {}, h('tr', {}, ...COLS.map(([, l]) => h('th', {}, l)))),
      h('tbody', {}, ...recs.map(r => h('tr', { class: r.flags?.includes('RETRACTED') ? 'bad' : '' }, ...COLS.map(([c]) => {
        const td = h('td', { contenteditable: 'true', spellcheck: 'true', dataset: { col: c }, class: st.edits?.[r.key]?.[c] != null ? 'edited' : '' });
        td.innerText = val(st, r, c);
        if (c === 'notes' && !td.innerText) td.dataset.ph = 'Type your notes\u2026';
        td.addEventListener('input', () => { const v = td.innerText.replace(/\n+$/, ''); st.edits[r.key] ||= {}; if (v === cellOf(r, c)) delete st.edits[r.key][c]; else st.edits[r.key][c] = v; td.classList.toggle('edited', st.edits[r.key][c] != null); save(st); });
        return td; })))));
    const unstructured = recs.filter(r => !r.structured && r.sections?.length).length;
    tableBox.replaceChildren(h('div', { class: 'jc-scroll' }, tbl),
      h('p', { class: 'meta jc-foot' }, 'Click any cell to edit it; edited cells are underlined and marked “edited by the group” in the handout. ',
        unstructured ? `${unstructured} ${unstructured === 1 ? 'abstract is' : 'abstracts are'} unstructured: Aim, Methods and Conclusion were taken from its first, method and last sentences — check them. ` : '',
        'Long sections are shortened with “…” in the table; the handout quotes them in full.'));
  }

  function draw() { renderList(); renderTable(); renderGrade(); if (!libBox.hidden) renderLib(); exportBar.hidden = !st.keys.some(k => st.recs[k]); }

  let loading = false;
  async function loadAll(force = false) {
    if (loading) return; loading = true;
    st.errs = {};
    const todo = st.keys.filter(k => force || !st.recs[k]);
    draw();
    let done = 0;
    const one = async k => {
      try { st.recs[k] = await fetchRec(k); }
      catch (e) { st.errs[k] = e.message || 'lookup failed'; }
      done++; status.textContent = todo.length ? `Looking up papers in Europe PMC\u2026 ${done}/${todo.length}` : ''; save(st); draw();
    };
    status.textContent = todo.length ? `Looking up papers in Europe PMC\u2026 0/${todo.length}` : '';
    const q = [...todo]; await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => { while (q.length) await one(q.shift()); }));
    const ids = r => [r.doi && 'd:' + r.doi.toLowerCase(), r.pmid && 'p:' + r.pmid, r.pmcid && 'c:' + r.pmcid].filter(Boolean);
    const seenIds = new Set(); let dup = 0;
    st.keys = st.keys.filter(k => { const r = st.recs[k]; if (!r) return true; const my = ids(r); if (my.some(x => seenIds.has(x))) { delete st.recs[k]; dup++; return false; } my.forEach(x => seenIds.add(x)); return true; });
    if (dup) toast(`${dup} duplicate ${dup === 1 ? 'paper was' : 'papers were'} removed (same paper under another identifier)`);
    const failed = Object.keys(st.errs).length;
    status.textContent = todo.length ? `${todo.length - failed} of ${todo.length} loaded${failed ? ` · ${failed} could not be found — check the identifier` : ''}.` : '';
    for (const k of Object.keys(st.recs)) if (!st.keys.includes(k)) delete st.recs[k];
    save(st); loading = false; draw();
  }

  const exportBar = h('div', { class: 'jc-export' },
    h('button', { class: 'btn small', type: 'button', onclick: async () => { const { downloadDocx } = await import('./docx.js'); downloadDocx(fileBase(st) + '-handout', handoutBlocks(st), { page: 'A4' }); toast('Handout saved (.docx)'); } }, 'Handout (.docx)'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const { downloadDocx } = await import('./docx.js'); downloadDocx(fileBase(st) + '-evidence-table', [{ t: 'h1', text: `${st.meta.title || 'Journal club'} \u2014 evidence table` }, { t: 'small', text: 'Cells quoted from each paper\u2019s abstract (Europe PMC / PubMed) unless edited by the group. Check against the full paper.' }, { t: 'table', header: true, size: 15, cols: COLS.map(c => c[2]), rows: tableRows(st) }], { landscape: true }); toast('Evidence table saved (.docx, landscape)'); } }, 'Evidence table (.docx)'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => printDoc(st, 'handout') }, 'Print / PDF handout'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => printDoc(st, 'table') }, 'Print / PDF table'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(fileBase(st) + '-evidence-table.csv', '\ufeff' + tableRows(st).map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv') }, 'CSV'),
    h('button', { class: 'btn small ghost', type: 'button', title: 'Paste into Google Sheets, Excel or Word', onclick: () => { copyText(tableRows(st).map(r => r.map(c => String(c).replace(/[\t\n]+/g, ' ')).join('\t')).join('\n')); toast('Table copied — paste into a spreadsheet'); } }, 'Copy table'));

  view.replaceChildren(h('section', { class: 'section wide jclub' },
    h('div', { class: 'jc-top' },
      h('div', {}, h('div', { class: 'kicker' }, 'Research tools'), h('h1', {}, 'Journal club'), h('p', { class: 'meta' }, 'Pick the papers; get an evidence table and a printable handout with appraisal questions for each study design. Every cell starts as the paper\u2019s own abstract text, and you can edit any of it.')),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { if (!st.keys.length || confirm('Start a new session? The current papers, edits and notes are cleared.')) { store.set(KEY, null); jclubPage(); } } }, 'New session')),
    h('div', { class: 'jc-grid' },
      h('div', { class: 'card jc-card' },
        h('h2', {}, 'Session'),
        h('div', { class: 'jc-fields' }, metaIn('title', 'Title', { type: 'text', maxlength: 120 }), metaIn('date', 'Date', { type: 'date' }), metaIn('presenter', 'Presenter', { type: 'text', maxlength: 80, placeholder: 'Optional' })),
        notesIn),
      h('div', { class: 'card jc-card' },
        h('h2', {}, 'Add papers'),
        paste, h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: addPasted }, 'Add'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: e => { libBox.hidden = !libBox.hidden; e.target.textContent = libBox.hidden ? 'From My Library' : 'Hide Library'; if (!libBox.hidden) renderLib(); } }, 'From My Library'),
          h('span', { class: 'meta' }, `Up to ${MAX} papers. Also: “Journal club” on any paper page.`)),
        libBox)),
    h('div', { class: 'jc-head' }, h('h2', {}, 'Papers'), status,
      h('button', { class: 'btn ghost small', type: 'button', title: 'Look every paper up again (e.g. to catch a new retraction)', onclick: () => loadAll(true) }, 'Refresh')),
    listBox,
    h('div', { class: 'jc-head' }, h('h2', {}, 'Evidence table')),
    exportBar, tableBox,
    h('div', { class: 'jc-head' }, h('h2', {}, 'Certainty of the evidence (GRADE)')), gradeBox));
  draw();
  loadAll();
}
