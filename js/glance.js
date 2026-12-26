// "Results at a glance" for a paper's Overview: the study's own headline numbers as an editable chart plus key-figure
// tiles (sample size, reliability / validity indices, re-checked test statistics, effects with CIs). Built only from
// numbers the paper writes; each one keeps the sentence it came from. Returns null when there is nothing to show.
import { h } from './util.js';
import * as D from './statdeep.js';
import { chartStudio } from './chartstudio.js';

const fmt = v => Number.isFinite(v) ? String(+v.toFixed(3)) : '—';

export function glanceCard(text, { charts = [], onOpen, primary = '' } = {}) {
  const t = String(text || ''); if (t.trim().length < 40) return null;
  // headline values from the abstract when it has them (the body repeats and adds detail)
  const lvP = primary ? D.labelledValues(primary) : []; const lv = lvP.length >= 2 ? lvP : D.labelledValues(t);
  const psych = D.extractPsychometrics(t);
  const tests = D.extractTests(t);
  const N = D.studySize(t);
  const effects = (() => { try { return D.pullStudy({ text: t }).effects; } catch { return []; } })();
  const chart = lv.length >= 2 ? { type: 'bar', title: 'Headline results (as reported)', cats: lv.map(x => x.label), series: [{ name: lv[0].unit === '%' ? 'Percent' : 'Value', values: lv.map(x => x.value) }], src: lv.map(x => x.raw) }
    : charts.find(c => c.series?.length) ? { ...charts.find(c => c.series?.length), src: ['Chart data from the author’s figure'] } : null;
  const tiles = [];
  if (Number.isFinite(N)) tiles.push(['Participants', String(N), 'largest stated sample size']);
  for (const x of psych.slice(0, 6)) tiles.push([x.name, fmt(x.v) + (x.unit || '') + (x.lo ? ` (${fmt(x.lo)}–${fmt(x.hi)})` : ''), x.band || x.fit || '']);
  const okT = tests.filter(x => x.status === 'consistent').length, badT = tests.filter(x => /inconsistent/.test(x.status)).length;
  if (tests.length) tiles.push(['Test statistics', String(tests.length), `${okT} p-value${okT === 1 ? '' : 's'} re-check${okT === 1 ? 's' : ''} OK${badT ? ` · ${badT} do not match` : ''}`]);
  if (effects.length) { const sig = effects.filter(e => !(e.lo <= (e.log ? 1 : 0) && e.hi >= (e.log ? 1 : 0))).length; tiles.push(['Effects with CI', String(effects.length), `${sig} exclude no effect`]); }
  if (!chart && !tiles.length) return null;
  return h('div', { class: 'card glance' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Results at a glance'), h('span', { class: 'chip' }, 'From the paper’s own numbers')),
    tiles.length ? h('div', { class: 'glance-tiles' }, ...tiles.map(([k, v, s]) => h('div', { class: 'glance-tile' }, h('span', { class: 'meta' }, k), h('b', {}, v), s ? h('small', {}, s) : null))) : null,
    chart ? chartStudio(chart, { compact: true, source: chart.src, note: 'Drawn from the numbers the paper reports. Change the chart type, sort, edit any value, or download it; “Reset” returns to the paper’s numbers.' }) : null,
    h('p', { class: 'meta' }, 'Bands use standard published cut-offs (e.g. Cronbach’s α, ICC by Koo & Li 2016, κ by Landis & Koch 1977). A reading aid, not a verdict.'),
    onOpen ? h('button', { class: 'btn ghost small', type: 'button', onclick: onOpen }, 'Open the full analysis ›') : null);
}
