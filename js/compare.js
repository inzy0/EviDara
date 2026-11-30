// Compare studies side by side, and export citations (RIS for Zotero/Mendeley/EndNote, BibTeX for LaTeX).
// Everything is read from the studies' own titles and abstracts; nothing is generated.
import { h, toast, download } from './util.js';
import { articleHref, enlarge } from './art.js';
import { sections, numbers, appraisal, keyFinding, DESIGN_RANK, LEVEL_NOTE } from './study.js';

export function compareTable(studies) {
  const cols = studies.slice(0, 6).map(x => {
    const txt = `${x.title}. ${x.abstract || ''}`;
    const S = sections(x.abstract || ''), N = numbers(txt), AP = appraisal(txt);
    return { x, S, N, AP, kf: keyFinding(x.abstract || ''), rank: DESIGN_RANK.indexOf(x.design) };
  });
  const best = Math.min(...cols.map(c => (c.rank < 0 ? 99 : c.rank)));
  const maxQ = Math.max(...cols.map(c => c.AP.filter(a => a[1]).length));
  const list = (arr, k = 4) => arr.length ? arr.slice(0, k).join(' · ') : h('span', { class: 'meta' }, 'not reported in the abstract');
  const rows = [
    ['Study', c => h('a', { href: articleHref(c.x) }, c.x.title)],
    ['Published', c => [c.x.journal, c.x.year].filter(Boolean).join(' · ') || '—'],
    ['Design', c => h('span', { class: c.rank === best ? 'cmpbest' : '' }, c.x.design || '—', c.rank === best && cols.length > 1 ? ' ★' : '')],
    ['Evidence level', c => LEVEL_NOTE[c.x.design] || '—'],
    ['Aim', c => c.S.aim[0] ? `“${c.S.aim[0]}”` : h('span', { class: 'meta' }, 'not stated separately')],
    ['Sample', c => list(c.N.sample, 3)],
    ['Methods (first sentence)', c => c.S.methods[0] ? `“${c.S.methods[0]}”` : h('span', { class: 'meta' }, 'not stated separately')],
    ['Key finding', c => c.kf ? `“${c.kf}”` : '—'],
    ['Effect sizes', c => list(c.N.effects)],
    ['p-values', c => list(c.N.pvalues)],
    ['95% CI', c => list(c.N.ci, 3)],
    ['Conclusion', c => c.S.conclusion[0] ? `“${c.S.conclusion[0]}”` : h('span', { class: 'meta' }, 'no separate conclusion')],
    ['Quality signals in abstract', c => { const n = c.AP.filter(a => a[1]).length; return h('span', { class: n === maxQ && cols.length > 1 ? 'cmpbest' : '' }, `${n} of ${c.AP.length}: ${c.AP.filter(a => a[1]).map(a => a[0]).join(', ') || 'none'}`); }],
    ['Found in', c => (c.x.dbs || []).join(', ') || '—'],
  ];
  const table = h('table', { class: 'cmptable' },
    h('tbody', {}, ...rows.map(([label, fn]) => h('tr', {}, h('th', {}, label), ...cols.map(c => h('td', {}, fn(c)))))));
  const wrap = h('div', { class: 'cmpwrap' }, table);
  const card = h('div', { class: 'card cmpcard' },
    h('div', { class: 'rhead' }, h('h3', {}, `Side-by-side comparison of ${cols.length} studies`),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { const c = wrap.cloneNode(true); enlarge(c, 'Study comparison'); } }, '⤢ Expand'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => download('evidara-comparison.csv', toCSV(rows, cols), 'text/csv') }, 'Download CSV'))),
    h('p', { class: 'meta' }, `Quoted from each abstract; ★ marks the strongest design and the most quality signals. "Not reported" means not in the abstract, not absent from the study.${studies.length > 6 ? ' Showing the first 6 selected.' : ''}`),
    wrap);
  return card;
}
function toCSV(rows, cols) {
  const cell = v => `"${String(v instanceof Node ? v.textContent : Array.isArray(v) ? v.join(' ') : v ?? '').replace(/"/g, '""')}"`;
  return rows.map(([label, fn]) => [cell(label), ...cols.map(c => cell(fn(c)))].join(',')).join('\n');
}

// ---------- citations ----------
const clean = s => String(s || '').replace(/[{}]/g, '').trim();
function risOf(x) {
  const L = [`TY  - ${x.trial ? 'GEN' : x.preprint ? 'UNPB' : 'JOUR'}`, `TI  - ${clean(x.title)}`];
  for (const a of x.authors || []) L.push(`AU  - ${clean(a)}`);
  if (x.journal) L.push(`JO  - ${clean(x.journal)}`);
  if (x.year) L.push(`PY  - ${x.year}`);
  if (x.doi) L.push(`DO  - ${x.doi}`);
  if (x.url) L.push(`UR  - ${x.url}`);
  if (x.abstract) L.push(`AB  - ${clean(x.abstract).slice(0, 4000)}`);
  L.push(`N1  - Exported from Evidara · found in ${(x.dbs || []).join(', ')}`, 'ER  - ');
  return L.join('\r\n');
}
function bibOf(x, used) {
  const first = clean((x.authors || [])[0] || 'anon').split(/[ ,]+/).filter(Boolean).pop() || 'anon';
  let key = `${first.replace(/[^A-Za-z]/g, '') || 'ref'}${x.year || ''}`; let k = key, i = 1; while (used.has(k)) k = key + String.fromCharCode(96 + i++); used.add(k);
  const f = [['title', `{${clean(x.title)}}`], ['author', (x.authors || []).map(clean).join(' and ')], ['journal', clean(x.journal)], ['year', x.year], ['doi', x.doi], ['url', x.url]].filter(([, v]) => v);
  return `@${x.preprint ? 'unpublished' : 'article'}{${k},\n${f.map(([n, v]) => `  ${n} = {${v}}`).join(',\n')}\n}`;
}
export function exportCitations(studies, fmt = 'ris') {
  if (!studies.length) { toast('Select at least one article'); return; }
  if (fmt === 'bib') { const used = new Set(); download(`evidara-${studies.length}-references.bib`, studies.map(x => bibOf(x, used)).join('\n\n'), 'application/x-bibtex'); }
  else download(`evidara-${studies.length}-references.ris`, studies.map(risOf).join('\r\n'), 'application/x-research-info-systems');
  import('./stats.js').then(S => S.track('feature', `exported citations (${fmt})`)).catch(() => {});
  toast(`${studies.length} references downloaded (${fmt === 'bib' ? 'BibTeX' : 'RIS: opens in Zotero, Mendeley, EndNote'})`);
}
