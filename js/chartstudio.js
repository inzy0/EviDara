// Editable chart + data table, used across the Analysis tab and the at-a-glance card. The reader can change the chart
// type, title, every number and label, add or remove rows and series, and download PNG / SVG / CSV. "Reset" goes back
// to the numbers exactly as the study reports them. The chart is drawn from the table, so the two never disagree.
import { h, toast } from './util.js';
import { chartSVG, svgToPng, CHART_TYPES } from './charts.js';

const clone = o => JSON.parse(JSON.stringify(o));
const save = (blob, name) => { const u = URL.createObjectURL(blob); const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); };
const slug = s => String(s || 'chart').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'chart';

// spec = {type, title, cats:[], series:[{name, values:[]}]}. opts: {note, source, compact, onChange}
export function chartStudio(spec, opts = {}) {
  const orig = clone(spec); let sp = clone(spec);
  sp.series = (sp.series || []).map(s => ({ name: s.name || 'Series', values: (sp.cats || []).map((_, i) => s.values?.[i] ?? null) }));
  const view = h('div', { class: 'cs-view' });
  const grid = h('div', { class: 'cs-grid' });
  const typeSel = h('select', { 'aria-label': 'Chart type' }, ...CHART_TYPES.map(([k, l]) => h('option', { value: k }, l)));
  typeSel.value = sp.type || 'column';
  const titleIn = h('input', { type: 'text', value: sp.title || '', placeholder: 'Chart title', 'aria-label': 'Chart title' });
  const editing = h('details', { class: 'cs-edit', open: opts.openEditor || undefined }, h('summary', {}, 'Edit the data'), grid,
    h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { sp.cats.push(`Item ${sp.cats.length + 1}`); sp.series.forEach(s => s.values.push(null)); drawGrid(); draw(); } }, '+ Row'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { sp.series.push({ name: `Series ${sp.series.length + 1}`, values: sp.cats.map(() => null) }); drawGrid(); draw(); } }, '+ Series'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { sp = clone(orig); sp.series = sp.series.map(s => ({ name: s.name, values: sp.cats.map((_, i) => s.values?.[i] ?? null) })); typeSel.value = sp.type || 'column'; titleIn.value = sp.title || ''; drawGrid(); draw(); toast('Back to the study’s numbers'); } }, 'Reset to the study’s numbers'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: sortDesc }, 'Sort high → low')));
  function sortDesc() {
    const idx = sp.cats.map((_, i) => i).sort((a, b) => (sp.series[0]?.values[b] ?? -Infinity) - (sp.series[0]?.values[a] ?? -Infinity));
    sp.cats = idx.map(i => sp.cats[i]); sp.series.forEach(s => { s.values = idx.map(i => s.values[i]); }); drawGrid(); draw();
  }
  function drawGrid() {
    const cell = (val, on, cls = '') => { const i = h('input', { type: 'text', value: val ?? '', class: cls, inputmode: cls === 'num' ? 'decimal' : undefined }); i.addEventListener('input', () => { on(i.value); draw(); }); return i; };
    grid.replaceChildren(h('table', { class: 'stattable editable cs-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Label'), ...sp.series.map((s, j) => h('th', {}, cell(s.name, v => { s.name = v; }), sp.series.length > 1 ? h('button', { class: 'linkbtn danger', type: 'button', title: 'Remove series', onclick: () => { sp.series.splice(j, 1); drawGrid(); draw(); } }, '✕') : null)), h('th', {}, ''))),
      h('tbody', {}, ...sp.cats.map((c, i) => h('tr', {},
        h('td', {}, cell(c, v => { sp.cats[i] = v; })),
        ...sp.series.map(s => h('td', {}, cell(s.values[i], v => { const n = parseFloat(String(v).replace(/[^0-9.eE+-]/g, '')); s.values[i] = Number.isFinite(n) ? n : null; }, 'num'))),
        h('td', {}, h('button', { class: 'linkbtn danger', type: 'button', title: 'Remove row', onclick: () => { sp.cats.splice(i, 1); sp.series.forEach(s => s.values.splice(i, 1)); drawGrid(); draw(); } }, '✕')))))));
  }
  let svgStr = '';
  function draw() {
    sp.type = typeSel.value; sp.title = titleIn.value;
    const clean = { ...sp, series: sp.series.map(s => ({ name: s.name, values: s.values.map(v => v ?? NaN) })) };
    svgStr = chartSVG(clean, { width: 760, height: Math.max(360, sp.type === 'bar' ? 70 + sp.cats.length * 34 : 420) });
    view.innerHTML = svgStr;
    opts.onChange?.(clone(sp));
  }
  typeSel.addEventListener('change', draw); titleIn.addEventListener('input', draw);
  const csv = () => [['Label', ...sp.series.map(s => s.name)], ...sp.cats.map((c, i) => [c, ...sp.series.map(s => s.values[i] ?? '')])].map(r => r.map(x => /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x).join(',')).join('\n');
  const dl = h('div', { class: 'row cs-dl', style: 'gap:6px;flex-wrap:wrap' },
    h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { const png = await svgToPng(svgStr, 2); save(await (await fetch(png)).blob(), `evidara-${slug(sp.title)}.png`); } catch (e) { toast('Could not make the PNG: ' + e.message); } } }, '⬇ PNG'),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => save(new Blob([svgStr], { type: 'image/svg+xml' }), `evidara-${slug(sp.title)}.svg`) }, '⬇ SVG'),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => save(new Blob([csv()], { type: 'text/csv' }), `evidara-${slug(sp.title)}.csv`) }, '⬇ CSV'));
  drawGrid(); draw();
  return h('div', { class: 'chartstudio' + (opts.compact ? ' compact' : '') },
    h('div', { class: 'cs-bar' }, h('label', { class: 'f' }, 'Chart', typeSel), h('label', { class: 'f grow' }, 'Title', titleIn), dl),
    view,
    opts.note ? h('p', { class: 'meta' }, opts.note) : null,
    opts.source ? h('details', { class: 'rawsrc' }, h('summary', {}, 'Where these numbers came from'), h('ul', { class: 'meta' }, ...[].concat(opts.source).map(s => h('li', {}, `“${s}”`)))) : null,
    editing);
}
