// Compare studies side by side, and export citations (RIS for Zotero/Mendeley/EndNote, BibTeX for LaTeX).
// Everything is read from the studies' own titles and abstracts; nothing is generated.
import { h, toast, download } from './util.js';
import { articleHref, enlarge } from './art.js';
import { sections, numbers, appraisal, keyFinding, DESIGN_RANK, LEVEL_NOTE } from './study.js';

// Side-by-side comparison. Stateful: filter by design/type, set how many to show (up to 50, editable), and pull in
// similar studies (OpenAlex related works) to compare against. Everything is read from each study's own abstract.
export function compareTable(initial, { limit = 50 } = {}) {
  let pool = (initial || []).slice();
  let cap = Math.min(Math.max(+limit || 50, 2), 50);
  let designF = '';
  const card = h('div', { class: 'card cmpcard' });
  const designsOf = () => [...new Set(pool.map(x => x.design).filter(Boolean))];
  const shown = () => pool.filter(x => !designF || x.design === designF).slice(0, cap);

  async function addSimilar(btn) {
    const old = btn.textContent; btn.disabled = true; btn.textContent = 'Finding similar…';
    try {
      const { relatedPapers, getArticle, designOf } = await import('./api.js');
      const seen = new Set(pool.map(x => (x.doi || x.title || '').toLowerCase()));
      const seeds = pool.filter(x => x.doi).slice(0, 4); let added = 0;
      for (const s of seeds) {
        if (added >= 12) break;
        let rel = []; try { rel = await relatedPapers(s.doi); } catch {}
        for (const w of rel.slice(0, 4)) {
          if (added >= 12) break;
          const dk = (w.doi || w.title || '').toLowerCase(); if (!dk || seen.has(dk)) continue; seen.add(dk);
          const key = w.pmcid || (w.pmid ? 'MED:' + w.pmid : w.doi); if (!key) continue;
          let art = null; try { art = await getArticle(key); } catch {}
          const abstract = art ? String(art.abstractHtml || art.abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
          const title = art?.title || w.title || 'Untitled';
          pool.push({ title, abstract, journal: art?.journal || w.venue || '', year: String(art?.year || w.year || ''), authors: (art?.authors || []).map(a => a.name || a).filter(Boolean),
            doi: w.doi || art?.doi || null, design: designOf(`${title}. ${abstract}`, '', title), dbs: ['OpenAlex related'], inside: key, url: '#paper/' + encodeURIComponent(key), similar: true });
          added++;
        }
      }
      if (added) cap = Math.min(50, Math.max(cap, shown().length + added));
      toast(added ? `Added ${added} similar studies` : 'No new similar studies found for this set');
    } catch (e) { toast('Could not fetch similar studies: ' + e.message); }
    btn.disabled = false; btn.textContent = old; render();
  }

  function render() {
    const cols = shown().map(x => {
      const txt = `${x.title}. ${x.abstract || ''}`;
      const S = sections(x.abstract || ''), N = numbers(txt), AP = appraisal(txt);
      return { x, S, N, AP, kf: keyFinding(x.abstract || ''), rank: DESIGN_RANK.indexOf(x.design) };
    });
    const best = Math.min(...cols.map(c => (c.rank < 0 ? 99 : c.rank)));
    const maxQ = Math.max(0, ...cols.map(c => c.AP.filter(a => a[1]).length));
    const list = (arr, k = 4) => arr.length ? arr.slice(0, k).join(' · ') : h('span', { class: 'meta' }, 'not reported in the abstract');
    const rows = [
      ['Study', c => h('a', { href: articleHref(c.x) }, c.x.title, c.x.similar ? h('span', { class: 'chip sm' }, ' similar') : null)],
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
    const wrap = h('div', { class: 'cmpwrap' }, cols.length ? table : h('p', { class: 'meta' }, 'No studies match this filter.'));
    const designSel = h('select', { class: 'btn small ghost', 'aria-label': 'Filter by study type', onchange: e => { designF = e.target.value; render(); } },
      h('option', { value: '' }, `All study types (${pool.length})`), ...designsOf().map(d => h('option', { value: d, selected: d === designF }, `${d} (${pool.filter(x => x.design === d).length})`)));
    const capIn = h('input', { type: 'number', min: 2, max: 50, value: cap, style: 'width:62px', 'aria-label': 'How many to show', onchange: e => { cap = Math.min(Math.max(+e.target.value || 2, 2), 50); render(); } });
    card.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, `Side-by-side comparison of ${cols.length} stud${cols.length === 1 ? 'y' : 'ies'}`),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { const c = wrap.cloneNode(true); enlarge(c, 'Study comparison'); } }, '⤢ Expand'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => download('evidara-comparison.csv', '\uFEFF' + toCSV(rows, cols), 'text/csv') }, 'Download CSV'))),
      h('div', { class: 'row cmpcontrols' }, h('span', { class: 'meta' }, 'Study type:'), designSel, h('span', { class: 'meta' }, 'Show up to'), capIn,
        h('button', { class: 'btn small ghost', type: 'button', title: 'Pull in related studies from OpenAlex to compare against', onclick: e => addSimilar(e.currentTarget) }, '+ Add similar studies')),
      h('p', { class: 'meta' }, `Quoted from each abstract; ★ marks the strongest design and the most quality signals. "Not reported" means not in the abstract, not absent from the study.${pool.length > cols.length ? ` ${pool.length} in the set; showing ${cols.length}.` : ''}`),
      wrap);
  }
  render();
  return card;
}
function toCSV(rows, cols) {
  // Formula-safe: a cell starting with = + - @ would run as a formula in Excel or Sheets, so it gets a leading apostrophe.
  const cell = v => { let t = String(v instanceof Node ? v.textContent : Array.isArray(v) ? v.join(' ') : v ?? '').replace(/\s+/g, ' ').trim(); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  return rows.map(([label, fn]) => [cell(label), ...cols.map(c => cell(fn(c)))].join(',')).join('\r\n');
}

// ---------- citations ----------
// One line per field: a line break inside a title or abstract would start a new RIS tag (or break a BibTeX field).
const clean = s => String(s || '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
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
