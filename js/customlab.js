// Customised analysis, built from the study's own PICOS (no AI, nothing random).
// 1. PICOS is read from the study itself: the MeSH headings NLM indexers assigned (placed into Population /
//    Intervention / Comparison / Outcome / Design / Methods by the MeSH tree, as the Evidence map does) and plain
//    cue phrases in the abstract ("patients with …", "randomised to …", "compared with …", "primary outcome was …").
//    Every term says where it came from, and the reader can switch terms on and off or add their own.
// 2. Similar studies are searched in Europe PMC with exactly those terms (OR inside a PICOS element, AND across
//    them), one search per evidence tier, so systematic reviews, meta-analyses and randomised trials on the same
//    question are pulled in beside studies of this study's own design.
// 3. The chosen studies go into the combined workbench (pivots, charts, pooled meta-analysis from reported numbers).
// Everything (PICOS edits, tiers, found studies, selection, whether the analysis was built) saves automatically on
// this device and comes back the next time the study is opened.
import { h, toast, download, csvField } from './util.js';
import * as X from './statextract.js';
import { studyDesign } from './verify.js';
import * as QF from './qfollow.js';
import * as TB from './trialbias.js';

const PIC = [
  ['P', 'Population & condition'], ['I', 'Intervention or exposure'], ['C', 'Comparison'], ['O', 'Outcomes'], ['M', 'Methods'],
];
// Evidence tiers, highest first. q = the Europe PMC filter for that tier.
export const TIERS = [
  { id: 'ma', lvl: 6, name: 'Systematic reviews & meta-analyses', q: '(PUB_TYPE:"Systematic Review" OR PUB_TYPE:"Meta-Analysis" OR TITLE:"systematic review" OR TITLE:"meta-analysis")' },
  { id: 'rct', lvl: 5, name: 'Randomised controlled trials', q: '(PUB_TYPE:"Randomized Controlled Trial" OR TITLE:"randomised" OR TITLE:"randomized")' },
  { id: 'ct', lvl: 4, name: 'Other clinical & controlled trials', q: '(PUB_TYPE:"Clinical Trial" OR PUB_TYPE:"Controlled Clinical Trial" OR TITLE:"controlled trial")' },
  { id: 'obs', lvl: 3, name: 'Cohort & case-control studies', q: '(PUB_TYPE:"Observational Study" OR TITLE_ABS:"cohort study" OR TITLE_ABS:"case-control")' },
  { id: 'xs', lvl: 2, name: 'Cross-sectional studies', q: '(TITLE_ABS:"cross-sectional")' },
  { id: 'case', lvl: 1, name: 'Case series & case reports', q: '(PUB_TYPE:"Case Reports" OR TITLE:"case series" OR TITLE:"case report")' },
];
const tierById = id => TIERS.find(t => t.id === id);
// Which tier a record belongs to, from its publication types first, then its title/abstract wording.
export function tierOf(r) {
  const pt = (r.pubTypes || []).join(' | '), t = `${r.title || ''} ${String(r.abstractHtml || r.abstract || '').slice(0, 1500)}`;
  if (/systematic review|meta-analysis/i.test(pt) || /systematic review|meta-analys/i.test(r.title || '')) return 'ma';
  if (/randomi[sz]ed controlled trial/i.test(pt) || /\brandomi[sz]ed\b/i.test(r.title || '')) return 'rct';
  if (/clinical trial/i.test(pt) || /controlled trial/i.test(t)) return 'ct';
  if (/observational/i.test(pt) || /\bcohort\b|case-control/i.test(t)) return 'obs';
  if (/cross-sectional/i.test(t)) return 'xs';
  if (/case reports?/i.test(pt) || /case series|case report/i.test(r.title || '')) return 'case';
  return null;
}

// ---------- PICOS from the study ----------
const clean = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/^(the|a|an|their|its|both)\s+/i, '').replace(/\s+(in|of|on|for|and|or|with|among|at|to)$/i, '').replace(/^[\s,;:-]+|[\s,;:.-]+$/g, '').trim();
const CUES = {
  P: [/\b(?:patients|adults|children|women|men|participants|individuals|subjects|people|athletes|infants|adolescents|elderly|survivors|cases)\s+(?:with|who had|who have|undergoing|suffering from|diagnosed with|after)\s+([^,.;:()]{3,60})/gi],
  I: [/\b(?:effects? of|efficacy of|effectiveness of|impact of|safety of|benefits? of)\s+([^,.;:()]{3,50}?)\s+(?:on|in|for|among|versus|vs\.?|compared|as|after|at)\b/gi,
      /\brandomi[sz]ed\s+(?:\(\d[^)]*\)\s+)?(?:to|into)\s+(?:receive\s+|either\s+)?([^,.;:()]{3,50})/gi],
  C: [/\b(?:compared (?:with|to)|versus|vs\.?|against)\s+([^,.;:()]{3,45})/gi,
      /\b(placebo|sham(?: [a-z]+)?|usual care|standard care|standard of care|no treatment|waiting list|wait-list|routine care)\b/gi],
  O: [/\bprimary (?:end ?points?|outcomes?(?: measures?)?)\s+(?:was|were|is|are|included|consisted of)\s+(?:the\s+)?([^.;()]{3,70})/gi,
      /\bsecondary (?:end ?points?|outcomes?(?: measures?)?)\s+(?:was|were|included)\s+(?:the\s+)?([^.;()]{3,70})/gi],
  M: [/\b(double-blind(?:ed)?|single-blind(?:ed)?|triple-blind(?:ed)?|placebo-controlled|crossover|cross-over|multicent(?:re|er)|intention-to-treat|per-protocol|propensity score|random-effects|fixed-effects|PRISMA|GRADE|risk of bias|mendelian randomi[sz]ation|machine learning|follow-up of \d+\s*(?:weeks?|months?|years?))\b/gi],
};
const SECT = { P: 'P', L: 'P', T: 'P', X: 'P', I: 'I', C: 'C', O: 'O', M: 'M', S: 'M' };
export async function extractPicos(a, text) {
  const P = { P: [], I: [], C: [], O: [], M: [] };
  const add = (k, t, src, on, generic = false) => {
    t = clean(t); if (t.length < 3 || t.length > 70) return;
    if (/^(the|this|these|those|it|we|our|patients?|participants?|controls?|groups?|each|all|other)$/i.test(t)) return;
    if (P[k].some(x => x.t.toLowerCase() === t.toLowerCase())) return;
    if (P[k].length >= 8) return;
    P[k].push({ t, src, on, ...(generic ? { generic } : {}) });
  };
  // MeSH headings (and author keywords that are MeSH names), placed by the MeSH tree
  try {
    const { sectorsForNames } = await import('./picosmap.js');
    for (const m of await sectorsForNames([...(a.mesh || []), ...(a.keywords || [])])) {
      const k = SECT[m.sector]; if (!k) continue;
      add(k, m.name, (a.mesh || []).some(x => String(x).toLowerCase() === m.name.toLowerCase()) ? 'MeSH' : 'keyword = MeSH', false, m.generic);
    }
  } catch { /* MeSH tree unavailable: abstract cues only */ }
  // Cue phrases in the title and abstract
  const txt = String(text || '').replace(/<[^>]+>/g, ' ');
  for (const [k, res] of Object.entries(CUES)) for (const re of res) for (const m of txt.matchAll(re)) add(k, m[1], 'abstract', false);
  // "X versus Y" in the title: X is the intervention, Y the comparison
  const vs = String(a.title || '').match(/([A-Za-z][\w\s-]{2,40}?)\s+(?:versus|vs\.?|compared with)\s+([\w\s-]{3,40})/i);
  if (vs) { add('I', vs[1].split(/\s(?:of|for|in)\s/).pop(), 'title', false); add('C', vs[2].split(/\s(?:in|for|among|on)\s/)[0], 'title', false); }
  // Author keywords not already placed: offered under Population/Intervention for the reader to place
  for (const kw of (a.keywords || []).slice(0, 6)) if (!Object.values(P).flat().some(x => x.t.toLowerCase() === String(kw).toLowerCase())) add('I', kw, 'author keyword', false);
  // Default search: the first specific condition, up to two interventions, the first outcome
  const firstOn = (k, n) => { let c = 0; for (const x of P[k]) { if (c >= n) break; if (!x.generic && x.src !== 'author keyword' && x.t.split(' ').length <= 5) { x.on = true; c++; } } };
  firstOn('P', 1); firstOn('I', 2); firstOn('O', 1);
  return { P, design: studyDesign(a), tier: tierOf(a) };
}

// ---------- the search ----------
const esc = t => t.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
const groupQ = terms => terms.length ? '(' + terms.map(t => `TITLE_ABS:"${esc(t)}" OR MESH_HEADING:"${esc(t)}"`).join(' OR ') + ')' : '';
export function picosQuery(P, drop = []) {
  return ['P', 'I', 'C', 'O', 'M'].filter(k => !drop.includes(k)).map(k => groupQ(P[k].filter(x => x.on).map(x => x.t))).filter(Boolean).join(' AND ');
}
export async function searchTiers(P, tiers, perTier = 12, years = 0) {
  const yr = years ? ` AND PUB_YEAR:[${new Date().getFullYear() - years + 1} TO 3000]` : '';
  const { searchArticles } = await import('./api.js');
  // Relax when too few studies match: drop Methods, then Comparison, then Outcomes (said on screen).
  const ladders = [[], ['M'], ['M', 'C'], ['M', 'C', 'O']];
  for (const drop of ladders) {
    const base = picosQuery(P, drop); if (!base) return { base: '', drop, groups: [] };
    const groups = await Promise.all(tiers.map(async id => {
      const q = `(${base}) AND ${tierById(id).q}${yr}`;
      try { const r = await searchArticles({ query: q, field: '', days: 0, openOnly: false, pageSize: perTier, sort: 'relevance' });
        return { id, q, hits: r.hitCount || 0, results: r.results }; }
      catch (e) { return { id, q, hits: 0, results: [], err: e.message }; }
    }));
    const total = groups.reduce((s, g) => s + g.results.length, 0);
    if (total >= 3 || drop.length === 3) return { base, drop, groups, years, at: Date.now() };
  }
}

// ---------- autosave (IndexedDB, this device) ----------
const SK = id => 'custom:' + id;
const slim = r => ({ id: r.id, source: r.source, pmid: r.pmid, pmcid: r.pmcid, doi: r.doi, title: r.title, journal: r.journal, year: r.year, abstractHtml: String(r.abstractHtml || '').slice(0, 6000),
  pubTypes: r.pubTypes || [], mesh: (r.mesh || []).slice(0, 30), keywords: (r.keywords || []).slice(0, 15), citedBy: r.citedBy || 0, authors: (r.authors || []).slice(0, 6), isOA: !!r.isOA });
async function loadState(id) { try { const { idb } = await import('./idb.js'); return await idb.get(SK(id)); } catch { return null; } }
async function saveState(id, st) { try { const { idb } = await import('./idb.js'); return await idb.set(SK(id), { ...st, at: Date.now() }); } catch { return false; } }
const recKey = r => r.pmcid || (r.pmid ? 'MED:' + r.pmid : r.source && r.id ? `${r.source}:${r.id}` : r.doi || r.title);

// ---------- the reproducible record: pyramid, flow, exports ----------
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v)); for (const c of kids.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c))); return el; };
const plain = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// One RIS field per line: a line break inside a journal name or keyword would start a bogus tag.
const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const urlOf = r => r.pmcid ? `https://europepmc.org/article/PMC/${r.pmcid}` : r.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/` : r.doi ? `https://doi.org/${r.doi}` : '';
// How many studies exist at each evidence level for this PICOS (Europe PMC's own counts), highest level on top.
function pyramid(groups, ownTier) {
  const rows = TIERS.map(t => ({ t, g: groups.find(g => g.id === t.id) })).filter(x => x.g);
  const max = Math.max(1, ...rows.map(x => x.g.hits));
  const W = 520, rh = 30, H = rows.length * (rh + 6) + 8, mid = 360;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cus-pyr', role: 'img', 'aria-label': 'Number of matching studies at each evidence level' });
  rows.forEach(({ t, g }, i) => {
    const w = g.hits ? 36 + 280 * Math.log10(g.hits + 1) / Math.log10(max + 1) : 6, y = 4 + i * (rh + 6);
    svg.append(sv('text', { x: 196, y: y + rh / 2 + 5, 'text-anchor': 'end', class: 'cus-pl' }, t.name.replace(' & meta-analyses', ' & MAs').replace('Other clinical & controlled trials', 'Other trials').replace('Cohort & case-control studies', 'Cohort & case-control').replace('Case series & case reports', 'Case series & reports')),
      sv('rect', { x: mid - w / 2, y, width: w, height: rh, rx: 6, class: 'cus-pb' + (t.id === ownTier ? ' own' : '') + (g.hits ? '' : ' none') }, sv('title', {}, `${t.name}: ${g.hits.toLocaleString()}`)),
      sv('text', { x: mid, y: y + rh / 2 + 4, 'text-anchor': 'middle', class: 'cus-pv' }, g.err ? 'error' : g.hits.toLocaleString()));
  });
  return svg;
}
function gapNotes(groups) {
  const zero = groups.filter(g => !g.err && !g.hits).map(g => tierById(g.id).name.toLowerCase());
  const notes = [];
  if (zero.length) notes.push(`No ${zero.join(', ')} matched this PICOS in Europe PMC. That can be a real evidence gap, or the terms may need widening or synonyms.`);
  const ma = groups.find(g => g.id === 'ma'), rct = groups.find(g => g.id === 'rct');
  if (ma && rct && rct.hits >= 2 && !ma.hits) notes.push('Two or more randomised trials but no systematic review or meta-analysis matched: this question may be ready for a synthesis.');
  if (rct && !rct.hits && groups.some(g => ['obs', 'xs', 'case'].includes(g.id) && g.hits >= 3)) notes.push('Observational studies exist but no randomised trial matched: the question may not yet have been tested in a trial.');
  return notes;
}
// Search flow, PRISMA-style (a record of this search, not a formal systematic review).
function flow(found, nSel) {
  const hits = found.groups.reduce((s, g) => s + g.hits, 0), shown = found.groups.reduce((s, g) => s + g.results.length, 0);
  const boxes = [
    [`Records matching the PICOS in Europe PMC: ${hits.toLocaleString()}`, found.groups.map(g => `${tierById(g.id).name}: ${g.hits.toLocaleString()}`).join(' · ')],
    [`Shown for screening: ${shown}`, 'Top results by relevance in each tier, duplicates and this study removed'],
    [`Selected by you: ${nSel}`, 'Screened by title, abstract and PICOS match'],
    [`In the combined analysis: ${nSel + 1}`, 'Your selection plus this study'],
  ];
  const W = 520, bh = 58, gap = 20, H = boxes.length * (bh + gap);
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cus-flow', role: 'img', 'aria-label': 'Search flow' });
  boxes.forEach(([a, b], i) => {
    const y = i * (bh + gap);
    svg.append(sv('rect', { x: 20, y, width: W - 40, height: bh, rx: 10, class: 'cus-fb' }), sv('text', { x: W / 2, y: y + 22, 'text-anchor': 'middle', class: 'cus-ft' }, a),
      sv('text', { x: W / 2, y: y + 41, 'text-anchor': 'middle', class: 'cus-fs' }, b.length > 74 ? b.slice(0, 73) + '…' : b));
    if (i < boxes.length - 1) svg.append(sv('path', { d: `M${W / 2} ${y + bh + 2} v${gap - 6} m-5 -6 l5 6 l5 -6`, class: 'cus-fa' }));
  });
  return svg;
}
function toRIS(recs) {
  return recs.map(({ r, tier, match }) => [`TY  - ${tier === 'ma' ? 'JOUR' : 'JOUR'}`, `TI  - ${plain(r.title)}`, ...(r.authors || []).map(x => `AU  - ${one(x.last ? `${x.last}, ${x.first || x.initials || ''}`.replace(/, $/, '') : x.name)}`),
    r.journal ? `JO  - ${one(r.journal)}` : '', r.year ? `PY  - ${r.year}` : '', r.doi ? `DO  - ${r.doi}` : '', r.pmid ? `AN  - PMID:${r.pmid}` : '', urlOf(r) ? `UR  - ${urlOf(r)}` : '',
    ...(r.keywords || []).map(k => `KW  - ${one(k)}`), r.abstractHtml ? `AB  - ${plain(r.abstractHtml).slice(0, 4000)}` : '',
    `N1  - Evidara customised analysis. Evidence tier: ${tier ? tierById(tier).name : 'not classified'}. Matched PICOS: ${match || 'none'}.`, 'ER  - '].filter(Boolean).join('\r\n')).join('\r\n\r\n') + '\r\n';
}
const csvCell = csvField;
function toCSV(recs) {
  const head = ['evidence_tier', 'selected', 'title', 'journal', 'year', 'doi', 'pmid', 'pmcid', 'matched_picos', 'cited_by', 'url'];
  return [head.join(','), ...recs.map(({ r, tier, match, sel }) => [tier ? tierById(tier).name : '', sel ? 'yes' : 'no', plain(r.title), r.journal, r.year, r.doi, r.pmid, r.pmcid, match, r.citedBy, urlOf(r)].map(csvCell).join(','))].join('\r\n') + '\r\n';
}
function searchLog(a, st, recs) {
  const f = st.found, L = [];
  L.push(`# Evidara search log`, '', `Study: ${plain(a.title)}${a.doi ? ` (doi:${a.doi})` : ''}`, `Searched: ${new Date(f.at || Date.now()).toISOString()} in Europe PMC (relevance order)`, `Years: ${f.years ? 'last ' + f.years : 'any'}`, '', '## PICOS');
  for (const [k, name] of PIC) { const xs = st.P[k]; if (!xs.length) continue; L.push(`- **${name}**: ` + xs.map(x => `${x.on ? '[x]' : '[ ]'} ${x.t} (${x.src})`).join('; ')); }
  L.push(`- **Study design**: ${st.design}`, '');
  if (f.drop.length) L.push(`Widened automatically by leaving out: ${f.drop.map(k => PIC.find(p => p[0] === k)[1]).join(', ')}`, '');
  L.push('## Searches by evidence tier', '');
  for (const g of f.groups) L.push(`### ${tierById(g.id).name}: ${g.hits.toLocaleString()} records`, '', '```', g.q || '', '```', '');
  L.push('## Selected studies', '');
  recs.filter(x => x.sel).forEach((x, i) => L.push(`${i + 1}. ${plain(x.r.title)}. ${x.r.journal || ''} ${x.r.year || ''}. ${x.r.doi ? 'doi:' + x.r.doi : urlOf(x.r)} [${x.tier ? tierById(x.tier).name : 'tier not classified'}; PICOS ${x.match || '-'}]`));
  L.push('', 'Note: one database, relevance-ranked, screened by the reader. This records the search so it can be repeated; it is not a formal systematic review.');
  return L.join('\n') + '\n';
}

// ---------- the panel ----------
// self: this study in combinedLab's shape. combinedLab: the workbench builder from statlab.js.
export function customAnalysis({ a, text, self, combinedLab }) {
  const id = a.pmcid || a.doi || a.id || a.title;
  const out = h('div', { class: 'cus' });
  const savedNote = h('span', { class: 'meta cus-saved' });
  let st = null, timer = null;
  const persist = () => { clearTimeout(timer); timer = setTimeout(async () => { if (await saveState(id, st)) savedNote.textContent = `✓ Saved automatically on this device · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; }, 350); };

  const picosBox = h('div', { class: 'cus-picos' });
  const tierBox = h('div', { class: 'cus-tiers' });
  const qBox = h('p', { class: 'meta cus-q' });
  const resBox = h('div', { class: 'cus-res' });
  const labBox = h('div', { class: 'cus-lab' });
  const findBtn = h('button', { class: 'btn', type: 'button', onclick: () => find() }, 'Find studies with this PICOS');

  const drawPicos = () => {
    picosBox.replaceChildren(...PIC.map(([k, name]) => {
      const list = st.P[k];
      const inp = h('input', { type: 'text', class: 'cus-add', placeholder: 'Add a term…', maxlength: 60, onkeydown: e => { if (e.key === 'Enter' && inp.value.trim()) { e.preventDefault(); list.push({ t: inp.value.trim(), src: 'you', on: true }); inp.value = ''; changed(); } } });
      return h('div', { class: 'cus-row' }, h('b', { class: 'cus-k' }, h('span', { class: 'cus-letter' }, k), ' ', name),
        h('div', { class: 'chips' }, ...(list.length ? list.map((x, i) => h('span', { class: 'chip cus-chip' + (x.on ? ' on' : ''), title: `From: ${x.src}${x.generic ? ' (broad heading)' : ''}. Click to ${x.on ? 'leave out of' : 'use in'} the search.` },
          h('button', { type: 'button', class: 'cus-tog', 'aria-pressed': String(!!x.on), onclick: () => { x.on = !x.on; changed(); } }, x.t, h('small', {}, ' · ' + x.src)),
          x.src === 'you' ? h('button', { type: 'button', class: 'cus-x', 'aria-label': 'Remove ' + x.t, onclick: () => { list.splice(i, 1); changed(); } }, '×') : null))
          : [h('span', { class: 'meta' }, 'Nothing found in the record. ')]), inp));
    }), h('div', { class: 'cus-row' }, h('b', { class: 'cus-k' }, h('span', { class: 'cus-letter' }, 'S'), ' Study design'), h('div', { class: 'chips' }, h('span', { class: 'chip on' }, st.design), st.tier ? h('span', { class: 'meta' }, `evidence tier: ${tierById(st.tier).name}`) : null)));
    const q = picosQuery(st.P);
    qBox.replaceChildren(h('b', {}, 'Search: '), q ? h('code', {}, q.length > 600 ? q.slice(0, 600) + '…' : q) : 'switch on at least one term');
    findBtn.disabled = !q;
  };
  const drawTiers = () => {
    const own = tierById(st.tier)?.lvl || 0;
    tierBox.replaceChildren(h('b', {}, 'Evidence tiers to pull in'), h('span', { class: 'meta' }, ' · higher tiers on the same question are added for a combined analysis'),
      h('div', { class: 'chips' }, ...TIERS.map(t => h('button', { type: 'button', class: 'chip vchip' + (st.tiers.includes(t.id) ? ' on' : ''), 'aria-pressed': String(st.tiers.includes(t.id)),
        onclick: () => { const i = st.tiers.indexOf(t.id); if (i >= 0) { if (st.tiers.length > 1) st.tiers.splice(i, 1); } else st.tiers.push(t.id); changed(); } },
        t.name, t.lvl > own && own ? h('small', {}, ' ↑ higher') : t.id === st.tier ? h('small', {}, ' = this study') : null))),
      h('div', { class: 'chips cus-years' }, h('span', { class: 'meta' }, 'Published: '), ...[[0, 'any year'], [10, 'last 10 years'], [5, 'last 5 years'], [2, 'last 2 years']].map(([y, l]) => h('button', { type: 'button', class: 'chip vchip' + ((st.years || 0) === y ? ' on' : ''), 'aria-pressed': String((st.years || 0) === y), onclick: () => { st.years = y; changed(); } }, l))));
  };
  const drawResults = () => {
    if (!st.found) { resBox.replaceChildren(); return; }
    const { groups, drop } = st.found;
    const onTerms = Object.fromEntries(['P', 'I', 'C', 'O'].map(k => [k, st.P[k].filter(x => x.on).map(x => x.t.toLowerCase())]));
    const matchKeys = r => { const hay = `${r.title} ${r.abstractHtml} ${(r.mesh || []).join(' ')}`.toLowerCase(); return ['P', 'I', 'C', 'O'].filter(k => onTerms[k].length && onTerms[k].some(t => hay.includes(t))); };
    const matchChips = r => matchKeys(r).map(k => h('span', { class: 'cus-m' }, k));
    const recs = () => groups.flatMap(g => g.results.map(r => ({ r, tier: g.id, match: matchKeys(r).join(''), sel: st.sel.includes(recKey(r)) })));
    const stamp = new Date(st.found.at || Date.now()).toISOString().slice(0, 10), base = `evidara-picos-${stamp}`;
    const notes = gapNotes(groups);
    const insight = h('div', { class: 'cus-insight' },
      h('div', { class: 'card soft' }, h('h4', {}, 'Evidence at each level for this PICOS'), h('p', { class: 'meta' }, 'Europe PMC\'s own counts of matching records per tier (bar length on a log scale; your study\'s tier outlined).'), pyramid(groups, st.tier),
        ...notes.map(n => h('p', { class: 'cus-gap' }, n))),
      h('div', { class: 'card soft' }, h('h4', {}, 'Search flow'), h('p', { class: 'meta' }, `PRISMA-style record of this search on ${stamp}, not a formal systematic review.`), flow(st.found, st.sel.length),
        h('div', { class: 'row cus-exp' }, h('span', { class: 'meta' }, 'Export: '),
          h('button', { class: 'btn small ghost', type: 'button', disabled: !st.sel.length, title: 'For Zotero, EndNote, Mendeley', onclick: () => { download(base + '-selected.ris', toRIS(recs().filter(x => x.sel)), 'application/x-research-info-systems'); toast('RIS file saved'); } }, 'RIS (selected)'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { download(base + '-screened.csv', '\uFEFF' + toCSV(recs()), 'text/csv'); toast('CSV saved'); } }, 'CSV (all screened)'),
          h('button', { class: 'btn small ghost', type: 'button', title: 'Exact queries, counts, PICOS and selection, so the search can be repeated', onclick: () => { download(base + '-search-log.md', searchLog(a, st, recs()), 'text/markdown'); toast('Search log saved'); } }, 'Search log')),
        h('div', { class: 'row cus-exp' }, followBtn(), h('span', { class: 'meta' }, 'Get a notice when new reviews or trials on this PICOS appear (checked daily, kept in this browser).'))));
    insight.append(TB.registryCard(TB.termsFromPicos(st.P)));
    const own = tierById(st.tier)?.lvl || 0;
    const count = st.sel.length;
    resBox.replaceChildren(
      insight,
      drop.length ? h('p', { class: 'warn' }, `Too few studies matched every element, so the search was widened by leaving out: ${drop.map(k => PIC.find(p => p[0] === k)[1]).join(', ')}.`) : null,
      ...groups.map(g => { const t = tierById(g.id); return h('div', { class: 'cus-tier' }, h('h4', {}, t.name, ' ', h('span', { class: 'meta' }, `· ${g.hits.toLocaleString()} in Europe PMC${g.hits > g.results.length ? `, top ${g.results.length} by relevance` : ''}`), t.lvl > own && own ? h('span', { class: 'chip ok' }, '↑ higher evidence') : null),
        g.err ? h('p', { class: 'meta' }, 'Could not search this tier: ' + g.err) : !g.results.length ? h('p', { class: 'meta' }, 'None found with this PICOS.') : null,
        ...g.results.map(r => { const k = recKey(r); const on = st.sel.includes(k);
          return h('label', { class: 'cus-item' + (on ? ' on' : '') }, h('input', { type: 'checkbox', checked: on, onchange: e => { if (e.target.checked) st.sel.push(k); else st.sel = st.sel.filter(x => x !== k); changed(false); drawResults(); } }),
            h('span', {}, h('a', { href: `#paper/${encodeURIComponent(k)}`, onclick: e => e.stopPropagation() }, r.title || 'Untitled'), h('span', { class: 'meta' }, ` · ${r.journal || ''} ${r.year || ''}`), ' ', ...matchChips(r))); })); }),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', disabled: !count, onclick: () => build() }, `Run the combined analysis: this study + ${count} selected`),
        h('span', { class: 'meta' }, 'Letters show which of your PICOS terms each study\'s title, abstract or MeSH contains.')));
  };
  const fid = 'q:' + id;
  const followBtn = () => {
    const on = QF.has(fid);
    return h('button', { class: 'btn small' + (on ? '' : ' ghost'), type: 'button', 'aria-pressed': String(on), onclick: () => {
      try { const now = QF.toggle({ id: fid, title: a.title, href: `#paper/${encodeURIComponent(recKey(a))}/analysis`, base: st.found.base, tiers: st.found.groups.map(g => ({ id: g.id, name: tierById(g.id).name, q: tierById(g.id).q })) });
        toast(now ? 'Following this question. New evidence will show when you open Evidara.' : 'Stopped following this question.'); drawResults(); } catch (e) { toast(e.message); } } }, on ? '★ Following this question' : '☆ Follow this question');
  };
  if (QF.has(fid)) QF.markSeen(fid);
  const changed = (redrawAll = true) => { if (redrawAll) { drawPicos(); drawTiers(); } persist(); };

  async function find() {
    findBtn.disabled = true; labBox.replaceChildren(); st.built = false;
    resBox.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ` Searching Europe PMC tier by tier (${st.tiers.length})…`));
    try {
      const r = await searchTiers(st.P, TIERS.filter(t => st.tiers.includes(t.id)).map(t => t.id), 12, st.years || 0);
      const selfKey = recKey(a), seen = new Set([selfKey, a.doi].filter(Boolean));
      r.groups.forEach(g => { g.results = g.results.filter(x => { const k = recKey(x); if (seen.has(k) || (x.doi && seen.has(x.doi))) return false; seen.add(k); if (x.doi) seen.add(x.doi); return true; }).map(slim); });
      st.found = r;
      // Pre-select: up to 3 from each tier, highest tiers first, 12 at most
      st.sel = []; for (const g of r.groups) for (const x of g.results.slice(0, 3)) if (st.sel.length < 12) st.sel.push(recKey(x));
      drawResults(); persist();
    } catch (e) { resBox.replaceChildren(h('div', { class: 'warn' }, 'Search failed: ' + e.message)); }
    findBtn.disabled = false;
  }
  function build() {
    const recs = st.found.groups.flatMap(g => g.results).filter(r => st.sel.includes(recKey(r)));
    const set = [self, ...recs.map(r => ({ id: recKey(r), title: r.title, abstract: X.articleText(r, null), journal: r.journal, year: r.year, doi: r.doi, pmid: r.pmid, pmcid: r.pmcid, authors: r.authors, keywords: r.keywords, mesh: r.mesh,
      pubTypes: r.pubTypes, design: studyDesign(r), preprint: r.source === 'PPR', source: r.source, dbs: [r.source === 'PPR' ? 'Preprint' : 'Europe PMC'], citedBy: r.citedBy }))];
    const tiersIn = [...new Set(recs.map(tierOf).filter(Boolean))].map(id => tierById(id).name);
    labBox.replaceChildren(h('h3', {}, 'Combined analysis'), h('p', { class: 'meta' }, `This study plus ${recs.length} stud${recs.length === 1 ? 'y' : 'ies'} matched on its PICOS${tiersIn.length ? ` (${tiersIn.join(', ')})` : ''}. Every number comes from each paper's own reported values. Studies at different evidence levels answer the question with different strength: weigh reviews and trials accordingly.`), combinedLab(set));
    if (!st.built) { st.built = true; persist(); }
    labBox.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  (async () => {
    out.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Reading this study\'s PICOS (MeSH headings and abstract)…'));
    const saved = await loadState(id);
    if (saved && saved.v === 1) { st = saved; savedNote.textContent = `✓ Restored your saved analysis from ${new Date(saved.at).toLocaleString()}`; }
    else { const p = await extractPicos(a, text); const own = TIERS.find(t => t.id === p.tier)?.lvl || 0;
      st = { v: 1, P: p.P, design: p.design, tier: p.tier, tiers: TIERS.filter(t => own >= 5 ? t.lvl >= 4 : own ? t.lvl >= own : t.lvl >= 4).map(t => t.id), found: null, sel: [], built: false }; }
    out.replaceChildren(
      h('div', { class: 'row cus-top' }, h('p', { class: 'meta' }, 'Built from this study\'s PICOS: the MeSH headings NLM assigned and the wording of its abstract, each labelled with its source. Switch terms on or off, add your own, choose the evidence tiers, then pull in matching studies. Changes save automatically.'), savedNote,
        h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const { idb } = await import('./idb.js'); await idb.del(SK(id)); savedNote.textContent = ''; st = null; out.replaceWith(customAnalysis({ a, text, self, combinedLab })); } }, 'Start over')),
      h('div', { class: 'card soft' }, h('h3', {}, 'PICOS of this study'), picosBox, tierBox, qBox, h('div', { class: 'row' }, findBtn)), resBox, labBox);
    drawPicos(); drawTiers(); drawResults();
    if (st.built && st.sel.length && st.found) build();
  })().catch(e => out.replaceChildren(h('div', { class: 'warn' }, 'Could not build the customised analysis: ' + e.message)));
  return out;
}
