// Analysis workbench for one study. It extracts the numbers the paper reports, lets the reader edit them and add
// their own, and recomputes every applicable statistic live — effect sizes, confidence intervals, p-values, a 2×2
// table, two-group means, a proportion, a correlation, and an inverse-variance meta-analysis — each drawn as a chart
// you can alter and download. It compares the study's effect against similar studies (their own reported numbers),
// and writes a transparent, rule-based results / discussion / conclusion with reliability–validity–precision flags.
// Hard rule: nothing here is invented. Every figure is computed from entered/extracted values with a named formula,
// and the auto write-up only restates those numbers and the record — it is never the authors' own conclusion.
import { h, toast } from './util.js';
import * as K from './statkit.js';
import * as X from './statextract.js';
import * as V from './statviz.js';
import * as D from './statdeep.js';
import { chartStudio } from './chartstudio.js';
import { appraisal, sections, keyFinding } from './study.js';
import { studyDesign, reuse, checks as verifyChecks } from './verify.js';
import { evidaraScore, scoreStars } from './score.js';

const CONF = [[0.90, '90%'], [0.95, '95%'], [0.99, '99%']];
const numIn = (v, on, w = 80) => { const i = h('input', { type: 'number', step: 'any', value: v ?? '', style: `width:${w}px`, inputmode: 'decimal' }); i.addEventListener('input', on); return i; };
const dl = (cv, name) => { const u = cv.toDataURL('image/png'); const a = h('a', { href: u, download: `evidara-${name}.png` }); document.body.append(a); a.click(); a.remove(); };
export function figBox(cv, name, caption) {
  return h('figure', { class: 'statfig' }, cv, h('figcaption', {}, h('span', { class: 'meta' }, caption || ''), h('button', { class: 'linkbtn', type: 'button', onclick: () => dl(cv, name) }, '⬇ PNG')));
}
const pill = (p, nullSpanned) => h('span', { class: 'chip ' + (nullSpanned ? 'warn' : p < 0.05 ? 'ok' : '') }, 'p ' + K.fmtP(p));
// A results table of computed measures. items = [{name, r:{est,lo,hi,p?}, log?, nullVal, method, unit?}]
export function resultsTable(items, conf) {
  const rows = items.filter(Boolean).map(it => {
    const r = it.r; const spanned = Number.isFinite(it.nullVal) && K.spansNull(r.lo, r.hi, it.nullVal);
    return h('tr', {},
      h('td', {}, h('b', {}, it.name), it.method ? h('div', { class: 'meta' }, it.method) : null),
      h('td', { class: 'num' }, K.fmt(r.est, it.d ?? 2) + (it.unit || '')),
      h('td', { class: 'num' }, `${K.fmt(r.lo, it.d ?? 2)} to ${K.fmt(r.hi, it.d ?? 2)}`),
      h('td', {}, Number.isFinite(r.p) ? pill(r.p, spanned) : (spanned ? h('span', { class: 'chip warn' }, 'CI crosses no-effect') : h('span', { class: 'chip ok' }, 'CI excludes no-effect'))));
  });
  return h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Measure'), h('th', { class: 'num' }, 'Estimate'), h('th', { class: 'num' }, `${Math.round(conf * 100)}% CI`), h('th', {}, 'Significance'))), h('tbody', {}, ...rows));
}

// Shown on a panel whose numbers are placeholders rather than the study's own.
const origin = raw => raw ? h('p', { class: 'note src-ok' }, 'From the study: “' + String(raw).slice(0, 200) + '”') : h('p', { class: 'note warn' }, 'Example values: nothing suitable was found in this study, so these are placeholders, not the study’s numbers. Enter the study’s own values, or use “Pull details from the study”.');
// A table given as HTML (grey literature) -> {head, body} grid of strings.
function htmlGrid(t) {
  try {
    const doc = new DOMParser().parseFromString(String(t.html || ''), 'text/html'); const tb = doc.querySelector('table'); if (!tb) return null;
    const rows = [...tb.querySelectorAll('tr')].map(tr => ({ th: !tr.querySelector('td') || !!tr.closest('thead'), cells: [...tr.querySelectorAll('th,td')].flatMap(c => [((c.textContent || '').replace(/\s+/g, ' ').trim()), ...Array(Math.min(11, (Number(c.getAttribute('colspan')) || 1) - 1)).fill('')]) }));
    let k = 0; while (k < rows.length && rows[k].th) k++;
    return { label: t.label || '', caption: t.caption || '', head: rows.slice(0, k).map(r => r.cells), body: rows.slice(k).map(r => r.cells) };
  } catch { return null; }
}

export function analysisLab(a, full, opts = {}) {
  let text = X.articleText(a, full);
  const data = X.extractAll(text); data.pulled = false;
  const design = studyDesign(a);
  let conf = Number(localStorage.getItem('evd:statConf')) || 0.95;
  const body = h('div', { class: 'lab-body' });
  const TABS = [['data', 'Study data'], ['tables', 'Tables & charts'], ['found', 'Reported effects'], ['bin', '2×2 table'], ['means', 'Two means'], ['prop', 'Proportion'], ['corr', 'Correlation'], ['adv', 'Advanced statistics'], ['power', 'Power & sample size'], ['meta', 'Meta-analysis'], ['similar', 'Similar studies'], ['custom', 'Customised analysis'], ['report', 'Appraisal & discussion'], ['ai', 'AI analysis'], ['talk', 'Talk to the analysis']];
  let tab = 'data';
  const KEY = opts.key || a.pmcid || a.doi || a.id || a.title || 'x';
  // ---- pull: every record the study holds (text, tables, chart data) -> data; auto mode pulls on open ----
  const autoOn = () => localStorage.getItem('evd:statAuto') !== '0';
  let pulling = false, pullErr = '';
  const status = h('div', { class: 'lab-status' });
  const autoBox = h('input', { type: 'checkbox', checked: autoOn() });
  autoBox.addEventListener('change', () => { localStorage.setItem('evd:statAuto', autoBox.checked ? '1' : '0'); if (autoBox.checked && !data.pulled) pull(); });
  const pullBtn = h('button', { class: 'btn small', type: 'button', onclick: () => pull() }, 'Pull details from the study');
  function drawStatus() {
    pullBtn.disabled = pulling; pullBtn.textContent = pulling ? 'Pulling…' : data.pulled ? 'Pull again' : 'Pull details from the study';
    const bits = data.pulled ? [`${data.tables.length} table${data.tables.length === 1 ? '' : 's'}`, `${data.charts.length} chart${data.charts.length === 1 ? '' : 's'}`, `${data.tests.length} test statistic${data.tests.length === 1 ? '' : 's'}`, `${data.psych.length} reliability/validity ind${data.psych.length === 1 ? 'ex' : 'ices'}`, `${data.effects.length} effect${data.effects.length === 1 ? '' : 's'} with CI`, `${data.means.length} mean${data.means.length === 1 ? '' : 's'}`, `${data.pvals.length} p-value${data.pvals.length === 1 ? '' : 's'}`] : [];
    status.replaceChildren(h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap;align-items:center' }, pullBtn,
      h('label', { class: 'row agree', style: 'gap:6px', title: 'Pull everything automatically whenever an analysis opens' }, autoBox, 'Auto mode'),
      h('span', { class: 'meta' }, pulling ? h('span', {}, h('span', { class: 'spinner' }), ' Reading the text, tables and charts…') : pullErr ? 'Could not pull: ' + pullErr : data.pulled ? 'Pulled: ' + bits.join(' · ') : 'Only the abstract text has been read so far.')));
  }
  async function pull() {
    if (pulling) return; pulling = true; pullErr = ''; drawStatus();
    try {
      let F = full;
      if (a.pmcid && !((F?.sections) || []).length) { try { const { getFullText } = await import('./api.js'); const got = await Promise.race([getFullText(a.pmcid), new Promise(r => setTimeout(() => r(null), 12000))]); if (got) { F = got; full = F; } } catch { /* abstract only */ } }
      text = X.articleText(a, F);
      const grids = [...((F?.tables) || []).filter(t => (t.rows || []).length).map((t, i) => ({ label: t.label || `Table ${i + 1}`, caption: t.caption || '', foot: t.foot || '', ...D.gridFromCells(t.head || [], t.rows || []) })),
        ...(opts.tables || []).map(htmlGrid).filter(Boolean)];
      const r = D.pullStudy({ text, tables: grids, charts: opts.charts || [], conf });
      for (const k of Object.keys(data)) delete data[k];
      Object.assign(data, r, { pulled: true, labelled: (() => { const ab = D.labelledValues(String(a.abstract || '').replace(/<[^>]+>/g, ' ')); return ab.length >= 2 ? ab : D.labelledValues(text); })(), figures: [...(opts.figures || []), ...(((F?.figures) || []).map(f => ({ label: f.label || 'Figure', caption: f.caption || '' })))] });
    } catch (e) { pullErr = e.message; }
    pulling = false; drawStatus(); render();
  }
  const seg = h('div', { class: 'seg wrap lab-tabs', role: 'tablist' });
  const confSeg = h('div', { class: 'seg small', title: 'Confidence level for every interval' }, ...CONF.map(([v, l]) => h('button', { type: 'button', class: v === conf ? 'on' : '', onclick: () => { conf = v; localStorage.setItem('evd:statConf', v); drawConf(); render(); } }, l)));
  const drawTabs = () => seg.replaceChildren(...TABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', class: k === tab ? 'on' : '', onclick: () => { tab = k; drawTabs(); render(); } }, l)));
  const drawConf = () => confSeg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', CONF[i][0] === conf));

  // ---- panel: reported effects (auto-extracted) -> editable forest ----
  function panelFound() {
    let rows = data.effects.map(e => ({ ...e }));
    const wrap = h('div', {}); const chart = h('div', {}); const tableBox = h('div', {});
    const addRow = () => { rows.push({ measure: 'OR', est: 1, lo: 0.8, hi: 1.25, log: true, raw: 'added by you' }); draw(); };
    const draw = () => {
      const edit = h('table', { class: 'stattable editable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Measure'), h('th', {}, 'Estimate'), h('th', {}, 'CI low'), h('th', {}, 'CI high'), h('th', {}, 'Ratio?'), h('th', {}, ''))),
        h('tbody', {}, ...rows.map((r, i) => h('tr', {},
          h('td', {}, h('input', { type: 'text', value: r.measure, style: 'width:72px', oninput: e => { r.measure = e.target.value; } })),
          h('td', {}, numIn(r.est, e => { r.est = +e.target.value; draw(); }, 70)),
          h('td', {}, numIn(r.lo, e => { r.lo = +e.target.value; draw(); }, 70)),
          h('td', {}, numIn(r.hi, e => { r.hi = +e.target.value; draw(); }, 70)),
          h('td', {}, h('input', { type: 'checkbox', checked: r.log, onchange: e => { r.log = e.target.checked; draw(); } })),
          h('td', {}, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { rows.splice(i, 1); draw(); } }, '✕')),
          r.raw && r.raw !== 'added by you' ? null : null))));
      const valid = rows.filter(r => [r.est, r.lo, r.hi].every(Number.isFinite) && r.lo <= r.hi);
      const anyRatio = valid.some(r => r.log);
      const fRows = valid.map(r => ({ label: `${r.measure} ${K.fmt(r.est)}`, est: r.est, lo: r.lo, hi: r.hi }));
      chart.replaceChildren(fRows.length ? figBox(V.forestPlot(fRows, { log: anyRatio, measure: 'Reported effect', nullValue: anyRatio ? 1 : 0 }), 'reported-effects', 'Effects exactly as the paper reports them (and any you added). Edit a number to redraw.') : h('p', { class: 'meta' }, 'No effect-with-CI found in the text. Add one from the table to chart it.'));
      tableBox.replaceChildren(edit);
    };
    draw();
    return h('div', {}, h('p', { class: 'meta' }, `Evidara found ${data.effects.length} effect estimate(s) with a 95% CI in this paper's text, quoted verbatim below. Edit any value, tick “Ratio?” for OR/RR/HR, or add a row — the forest plot redraws instantly. Ratio measures are plotted on a log scale against the no-effect line at 1.`),
      tableBox, h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: addRow }, '+ Add an effect')), chart,
      data.effects.length ? h('details', { class: 'rawsrc' }, h('summary', {}, 'Where these came from'), h('ul', { class: 'meta' }, ...data.effects.map(e => h('li', {}, `“${e.raw}”`)))) : null);
  }

  // ---- panel: 2x2 binary outcome ----
  function panelBin() {
    const c = data.counts;
    let g1 = { ev: c[0]?.ev ?? 15, n: c[0]?.n ?? 100 }, g2 = { ev: c[1]?.ev ?? 20, n: c[1]?.n ?? 100 };
    let lab = ['Intervention', 'Control'];
    const out = h('div', {});
    const draw = () => {
      const r = K.twoByTwo(g1, g2, conf);
      const grid = h('div', { class: 'twobytwo' },
        h('div', {}), h('div', { class: 'hd' }, 'Events'), h('div', { class: 'hd' }, 'Total'),
        h('div', { class: 'hd' }, h('input', { type: 'text', value: lab[0], style: 'width:110px', oninput: e => { lab[0] = e.target.value; draw(); } })), h('div', {}, numIn(g1.ev, e => { g1.ev = +e.target.value; draw(); }, 70)), h('div', {}, numIn(g1.n, e => { g1.n = +e.target.value; draw(); }, 70)),
        h('div', { class: 'hd' }, h('input', { type: 'text', value: lab[1], style: 'width:110px', oninput: e => { lab[1] = e.target.value; draw(); } })), h('div', {}, numIn(g2.ev, e => { g2.ev = +e.target.value; draw(); }, 70)), h('div', {}, numIn(g2.n, e => { g2.n = +e.target.value; draw(); }, 70)));
      if (!r.ok) { out.replaceChildren(intro, grid, h('p', { class: 'warn' }, r.error)); return; }
      const items = [
        { name: 'Risk ratio (RR)', r: r.RR, nullVal: 1, method: r.RR.method },
        { name: 'Odds ratio (OR)', r: r.OR, nullVal: 1, method: r.OR.method },
        { name: 'Risk difference (RD)', r: r.RD, nullVal: 0, method: r.RD.method },
        { name: `Absolute risks`, r: { est: r.risk1, lo: r.risk2, hi: r.risk2, p: NaN }, nullVal: NaN, method: `${lab[0]} ${(r.risk1 * 100).toFixed(1)}% vs ${lab[1]} ${(r.risk2 * 100).toFixed(1)}%`, d: 3 },
      ];
      const nntTxt = Number.isFinite(r.NNT.est) ? (r.NNT.spansNull ? `NNT ≈ ${K.fmt(r.NNT.est, 1)} — but the risk-difference CI crosses zero, so the number needed to treat is not reliable here.` : `NNT ≈ ${Math.ceil(r.NNT.est)} for ${r.NNT.kind} (${Math.round(conf * 100)}% CI ${K.fmt(r.NNT.lo, 1)}–${K.fmt(r.NNT.hi, 1)}).`) : 'NNT undefined (no risk difference).';
      out.replaceChildren(intro, grid,
        r.zeroCorrected ? h('p', { class: 'meta' }, 'A cell was zero, so RR/OR use the 0.5 continuity correction (noted on each).') : null,
        resultsTable(items, conf),
        h('p', { class: 'meta' }, `χ² = ${K.fmt(r.chi2.stat)} (df 1), ${K.fmtP(r.chi2.p)}. ${nntTxt}`),
        figBox(V.mosaic2x2({ ...r.cells }, { labels: lab }), '2x2-mosaic', 'Event rate in each group. Change any count above to redraw.'));
    };
    const intro = h('div', {}, h('p', { class: 'meta' }, 'Binary outcome (event yes/no) in two groups. Pre-filled from the first two “x / n” counts in the paper; edit them, or type your own, to get RR, OR, risk difference, NNT and χ² with confidence intervals.'), origin(c[0] && c[1] ? `${c[0].raw} · ${c[1].raw}` : null));
    draw();
    return out;
  }

  // ---- panel: two means ----
  function panelMeans() {
    const m = data.means;
    const pr = m.find(x => x.pair)?.pair;
    let g1 = pr ? { mean: pr.g1.mean, sd: pr.g1.sd, n: Number.isFinite(pr.g1.n) ? pr.g1.n : 30 } : { mean: m[0]?.mean ?? 10, sd: m[0]?.sd ?? 2, n: Number.isFinite(m[0]?.n) ? m[0].n : 30 },
      g2 = pr ? { mean: pr.g2.mean, sd: pr.g2.sd, n: Number.isFinite(pr.g2.n) ? pr.g2.n : 30 } : { mean: m[1]?.mean ?? 8, sd: m[1]?.sd ?? 2.5, n: Number.isFinite(m[1]?.n) ? m[1].n : 30 },
      lab = pr ? [`${pr.label} · group 1`, `${pr.label} · group 2`] : ['Group 1', 'Group 2'];
    const srcRaw = pr ? m.filter(x => x.pair === pr).map(x => x.raw).join(' · ') : (m[0] && m[1] ? `${m[0].raw} · ${m[1].raw}` : null);
    const out = h('div', {});
    const draw = () => {
      const r = K.twoMeans(g1, g2, conf);
      const grid = h('div', { class: 'meansgrid' },
        h('div', {}), h('div', { class: 'hd' }, 'Mean'), h('div', { class: 'hd' }, 'SD'), h('div', { class: 'hd' }, 'n'),
        h('div', { class: 'hd' }, h('input', { type: 'text', value: lab[0], style: 'width:100px', oninput: e => { lab[0] = e.target.value; draw(); } })), h('div', {}, numIn(g1.mean, e => { g1.mean = +e.target.value; draw(); }, 70)), h('div', {}, numIn(g1.sd, e => { g1.sd = +e.target.value; draw(); }, 70)), h('div', {}, numIn(g1.n, e => { g1.n = +e.target.value; draw(); }, 60)),
        h('div', { class: 'hd' }, h('input', { type: 'text', value: lab[1], style: 'width:100px', oninput: e => { lab[1] = e.target.value; draw(); } })), h('div', {}, numIn(g2.mean, e => { g2.mean = +e.target.value; draw(); }, 70)), h('div', {}, numIn(g2.sd, e => { g2.sd = +e.target.value; draw(); }, 70)), h('div', {}, numIn(g2.n, e => { g2.n = +e.target.value; draw(); }, 60)));
      if (!r.ok) { out.replaceChildren(intro, grid, h('p', { class: 'warn' }, r.error)); return; }
      out.replaceChildren(intro, grid,
        resultsTable([{ name: 'Mean difference', r: r.MD, nullVal: 0, method: r.MD.method }, { name: "Cohen's d", r: r.d, nullVal: 0, method: r.d.method }, { name: "Hedges' g", r: r.g, nullVal: 0, method: r.g.method }], conf),
        h('p', { class: 'meta' }, `Pooled SD ${K.fmt(r.pooledSD)}, t(${r.df}) = ${K.fmt(r.MD.t)}, ${K.fmtP(r.MD.p)}. Standardised effect is ${K.dBand(r.d.est)}.`),
        figBox(V.meansDist(g1, g2, { labels: lab }), 'means-distribution', 'Each group as a normal curve from its mean and SD (assumes roughly normal data). Dashed line = group mean.'));
    };
    const intro = h('div', {}, h('p', { class: 'meta' }, 'Compare two groups on a continuous outcome. Pre-filled from “mean ± SD” values in the paper (group sizes come from the table header when stated, otherwise 30 — set the real n). Gives the mean difference, Cohen’s d, Hedges’ g and a t-test.'), origin(srcRaw));
    draw();
    return out;
  }

  function panelProp() {
    const c = data.counts; let ev = c[0]?.ev ?? 40, n = c[0]?.n ?? 200; const out = h('div', {});
    const draw = () => { const r = K.proportion(ev, n, conf);
      out.replaceChildren(h('p', { class: 'meta' }, 'A single proportion with a Wilson score interval (reliable for small samples and extreme proportions).'), origin(c[0]?.raw),
        h('div', { class: 'row' }, h('label', { class: 'f' }, 'Events', numIn(ev, e => { ev = +e.target.value; draw(); }, 90)), h('label', { class: 'f' }, 'Total', numIn(n, e => { n = +e.target.value; draw(); }, 90))),
        r.ok ? resultsTable([{ name: 'Proportion', r: { est: r.est, lo: r.lo, hi: r.hi, p: NaN }, nullVal: NaN, method: r.method, d: 3 }], conf) : h('p', { class: 'warn' }, r.error),
        r.ok ? h('p', { class: 'meta' }, `${r.ev} of ${r.n} = ${(r.p * 100).toFixed(1)}% (${Math.round(conf * 100)}% CI ${(r.lo * 100).toFixed(1)}%–${(r.hi * 100).toFixed(1)}%).`) : null); };
    draw(); return out;
  }

  function panelCorr() {
    const cc = data.correlations; let r0 = cc[0]?.r ?? 0.3, n = Number.isFinite(cc[0]?.n) ? cc[0].n : (Number.isFinite(data.N) ? data.N : 50); const out = h('div', {});
    const draw = () => { const r = K.correlation(r0, n, conf);
      out.replaceChildren(h('p', { class: 'meta' }, 'A correlation coefficient with a Fisher-z confidence interval and a t-test.'), origin(cc[0]?.raw),
        cc.length > 1 ? h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, h('span', { class: 'meta' }, 'Other correlations in the study:'), ...cc.slice(0, 12).map(x => h('button', { class: 'chip pick', type: 'button', title: x.raw, onclick: () => { r0 = x.r; if (Number.isFinite(x.n)) n = x.n; draw(); } }, `r = ${x.r}`))) : null,
        h('div', { class: 'row' }, h('label', { class: 'f' }, 'r', numIn(r0, e => { r0 = +e.target.value; draw(); }, 90)), h('label', { class: 'f' }, 'n', numIn(n, e => { n = +e.target.value; draw(); }, 90))),
        r.ok ? resultsTable([{ name: 'Correlation r', r: { est: r.r, lo: r.lo, hi: r.hi, p: r.p }, nullVal: 0, method: r.method, d: 3 }], conf) : h('p', { class: 'warn' }, r.error),
        r.ok ? h('p', { class: 'meta' }, `r² = ${K.fmt(r.r2, 3)} (${(r.r2 * 100).toFixed(1)}% of variance shared), t(${r.df}) = ${K.fmt(r.t)}, ${K.fmtP(r.p)}.`) : null); };
    draw(); return out;
  }

  // ---- panel: meta-analysis across rows ----
  function panelMeta(seed) {
    let rows = (seed || data.effects.map(e => ({ label: `${e.measure} ${K.fmt(e.est)}`, est: e.est, lo: e.lo, hi: e.hi, log: e.log }))).map(r => ({ ...r }));
    if (rows.length < 2) rows = rows.concat([{ label: 'Study A', est: 0.8, lo: 0.6, hi: 1.05, log: true }, { label: 'Study B', est: 0.75, lo: 0.55, hi: 1.02, log: true }].slice(0, 2 - rows.length));
    const out = h('div', {});
    const draw = () => {
      const log = rows.some(r => r.log);
      const edit = h('table', { class: 'stattable editable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Study'), h('th', {}, 'Effect'), h('th', {}, 'CI low'), h('th', {}, 'CI high'), h('th', {}, ''))),
        h('tbody', {}, ...rows.map((r, i) => h('tr', {},
          h('td', {}, h('input', { type: 'text', value: r.label, style: 'width:130px', oninput: e => { r.label = e.target.value; } })),
          h('td', {}, numIn(r.est, e => { r.est = +e.target.value; draw(); }, 68)), h('td', {}, numIn(r.lo, e => { r.lo = +e.target.value; draw(); }, 68)), h('td', {}, numIn(r.hi, e => { r.hi = +e.target.value; draw(); }, 68)),
          h('td', {}, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { rows.splice(i, 1); draw(); } }, '✕'))))));
      const ivRows = rows.filter(r => [r.est, r.lo, r.hi].every(Number.isFinite) && r.lo <= r.hi).map(r => ({ label: r.label, yi: log ? Math.log(r.est) : r.est, sei: K.seFromCI(r.lo, r.hi, conf, log) }));
      const mr = K.metaIV(ivRows, { conf, log });
      const charts = h('div', {});
      let summary = null;
      if (mr.ok) {
        const fr = mr.studies.map(s => ({ label: s.label, est: s.est, lo: s.lo, hi: s.hi, weight: s.weightRandom }));
        const pooled = { label: `Pooled (random, DL)`, est: mr.random.est, lo: mr.random.lo, hi: mr.random.hi };
        charts.replaceChildren(figBox(V.forestPlot(fr, { log, measure: 'Effect', pooled, nullValue: log ? 1 : 0, title: `Random-effects meta-analysis (k = ${mr.k})` }), 'meta-forest', 'Box size = study weight; diamond = pooled random-effects estimate.'),
          figBox(V.funnel(mr.studies.map(s => ({ est: s.est, sei: s.sei })), pooled, { log }), 'meta-funnel', 'Funnel plot — asymmetry can hint at small-study effects or publication bias.'));
        summary = h('div', {}, resultsTable([{ name: 'Fixed effect', r: mr.fixed, nullVal: log ? 1 : 0, method: 'inverse-variance' }, { name: 'Random effects', r: mr.random, nullVal: log ? 1 : 0, method: 'DerSimonian–Laird' }], conf),
          h('p', { class: 'meta' }, `Heterogeneity: I² = ${K.fmt(mr.I2, 0)}% (${mr.heterogeneity}), τ² = ${K.fmt(mr.tau2, 3)}, Q = ${K.fmt(mr.Q.stat)} (df ${mr.Q.df}, ${K.fmtP(mr.Q.p)}). With moderate-plus heterogeneity prefer the random-effects estimate.`));
      } else summary = h('p', { class: 'warn' }, mr.error);
      out.replaceChildren(intro, edit, h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { rows.push({ label: 'New study', est: log ? 1 : 0, lo: log ? 0.8 : -0.2, hi: log ? 1.25 : 0.2, log }); draw(); } }, '+ Add study')), summary, charts);
    };
    const intro = h('p', { class: 'meta' }, 'Pool several studies by inverse-variance meta-analysis. Pre-filled from the effects found in this paper; add rows (e.g. from the Similar studies tab) to combine them. Ratio effects are pooled on the log scale. This is an exploratory pool, not a registered systematic review.');
    draw();
    return out;
  }

  // ---- panel: similar studies ----
  function panelSimilar() {
    const out = h('div', {});
    const list = h('div', { class: 'simlist' });
    const run = h('button', { class: 'btn small', type: 'button', onclick: () => load() }, 'Find similar studies');
    let found = [];
    async function load() {
      run.disabled = true; list.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Finding related studies and reading their reported effects…'));
      try {
        const { relatedPapers, getArticle } = await import('./api.js');
        const rel = a.doi ? await relatedPapers(a.doi) : [];
        if (!rel.length) { list.replaceChildren(h('div', { class: 'empty' }, 'No related studies found for this paper in OpenAlex.')); run.disabled = false; return; }
        const rowsOut = [];
        for (const w of rel.slice(0, 8)) {
          let eff = [];
          try { const key = w.pmcid || (w.pmid ? 'MED:' + w.pmid : (w.doi || '')); if (key) { const art = await getArticle(key); if (art) eff = X.extractEffects(X.articleText(art, null)); } } catch {}
          rowsOut.push({ w, eff });
        }
        found = rowsOut;
        draw();
      } catch (e) { list.replaceChildren(h('div', { class: 'warn' }, 'Could not load similar studies: ' + e.message)); }
      run.disabled = false;
    }
    function draw() {
      const own = data.effects[0];
      const pooled = [];
      if (own) pooled.push({ label: `This study: ${own.measure} ${K.fmt(own.est)}`, est: own.est, lo: own.lo, hi: own.hi, log: own.log });
      list.replaceChildren(...found.map(({ w, eff }) => {
        const best = eff[0];
        if (best) pooled.push({ label: (w.title || 'Study').slice(0, 34), est: best.est, lo: best.lo, hi: best.hi, log: best.log });
        return h('div', { class: 'simrow' }, h('b', {}, w.title || 'Untitled'), h('span', { class: 'meta' }, ` · ${w.venue || ''} ${w.year || ''}`),
          best ? h('div', { class: 'chip ok' }, `${best.measure} ${K.fmt(best.est)} (${K.fmt(best.lo)}–${K.fmt(best.hi)})`) : h('div', { class: 'chip' }, 'No effect-with-CI in its abstract'));
      }));
      const chartable = pooled.filter(p => [p.est, p.lo, p.hi].every(Number.isFinite) && p.lo <= p.hi);
      const extra = h('div', {});
      if (chartable.length >= 2) {
        const log = chartable.some(p => p.log);
        extra.replaceChildren(figBox(V.forestPlot(chartable, { log, measure: 'Reported effect', nullValue: log ? 1 : 0, title: 'This study vs similar studies (as each reported)' }), 'similar-forest', 'Effects as each paper reported them. Measures may not be identical — compare like with like.'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { tab = 'meta'; drawTabs(); render(chartable); } }, 'Pool these in the meta-analysis →'));
      } else if (found.length) extra.replaceChildren(h('p', { class: 'meta' }, 'Not enough comparable effects (with a CI) were found in the related abstracts to chart a comparison.'));
      out.replaceChildren(intro, h('div', { class: 'row' }, run), list, extra);
    }
    const intro = h('p', { class: 'meta' }, 'Pull related studies from OpenAlex and read each one’s own reported effect straight from its abstract, then line them up beside this study. Nothing is estimated for a study that does not report it.');
    out.replaceChildren(intro, h('div', { class: 'row' }, run), list);
    return out;
  }

  // ---- panel: transparent appraisal / results / discussion / conclusion ----
  function panelReport() {
    const sc = evidaraScore(a, full);
    const ap = appraisal(text); const met = ap.filter(([, v]) => v);
    const sec = sections(X.articleText(a, null));
    const eff = data.effects;
    const vck = (() => { try { return verifyChecks(a, full); } catch { return []; } })();
    const flag = s => vck.find(c => new RegExp(s, 'i').test(c.label));
    // precision from the tightest reported CI + sample size; reliability from design + registration; validity from control/blinding/COI
    const nMax = Math.max(0, ...(data.reported.n.map(s => +String(s).replace(/[^\d]/g, '')) || []));
    const ciWidth = eff.length ? Math.min(...eff.map(e => e.log ? (Math.log(e.hi) - Math.log(e.lo)) : (e.hi - e.lo))) : null;
    const precision = ciWidth == null ? 'not quantifiable from the abstract' : ciWidth < 0.5 ? 'high (narrow confidence intervals)' : ciWidth < 1.2 ? 'moderate' : 'low (wide confidence intervals)';
    const registered = /trial/i.test(design) ? (flag('Registration')?.state === 'ok' ? 'registered' : 'no registration found') : 'n/a (not a trial)';
    const reliability = /meta-analysis|systematic/i.test(design) ? 'high (evidence synthesis)' : /randomi/i.test(design) ? (met.some(m => m[0] === 'Blinded') ? 'high (randomised, blinding mentioned)' : 'moderate–high (randomised)') : /cohort|observational|case-control/i.test(design) ? 'moderate (observational — confounding possible)' : 'limited (design gives weaker causal evidence)';
    const controlled = ap.find(c => c[0] === 'Control or comparison group')?.[1];
    const validity = [controlled ? 'has a comparison group' : 'no clear comparison group', flag('Conflict')?.state === 'ok' ? 'conflicts disclosed' : 'conflicts not found in text', flag('Funding')?.state === 'ok' ? 'funding stated' : 'funding not found'].join('; ');
    const meter = (label, level, cls) => h('div', { class: 'statmeter' }, h('span', { class: 'meta' }, label), h('b', { class: 'chip ' + cls }, level));
    const lvlCls = s => /high/i.test(s) ? 'ok' : /low|limited|weaker/i.test(s) ? 'warn' : '';
    // Results: restate the key computed/reported effects
    const resultLines = eff.length ? eff.map(e => h('li', {}, `${e.measure} = ${K.fmt(e.est)} (95% CI ${K.fmt(e.lo)}–${K.fmt(e.hi)})${K.spansNull(e.lo, e.hi, e.log ? 1 : 0) ? ' — interval includes no effect' : ' — interval excludes no effect'}.`)) : [h('li', {}, (keyFinding(text) || 'No numeric effect with a confidence interval was reported in the text Evidara can read.'))];
    // Discussion: rule-based reading of direction/magnitude/precision (clearly labelled, not a verdict)
    const disc = [];
    for (const e of eff.slice(0, 4)) {
      const band = e.log ? K.ratioBand(e.est) : K.dBand(e.est); const spans = K.spansNull(e.lo, e.hi, e.log ? 1 : 0);
      disc.push(`The ${e.measure} of ${K.fmt(e.est)} is a ${band} ${e.log ? (e.est < 1 ? 'reduction' : 'increase') : (e.est < 0 ? 'decrease' : 'increase')}; its ${Math.round(conf * 100)}% CI ${spans ? 'includes the no-effect value, so the result is compatible with no real effect' : 'excludes the no-effect value, consistent with a real effect of uncertain size'}.`);
    }
    if (!disc.length) disc.push('No effect size with a confidence interval was available to appraise quantitatively; read the full paper for the primary outcome.');
    disc.push(`Design: ${design}. ${LEVELNOTE(design)}`);
    if (sec.methods.length < 1) disc.push('The abstract gives little method detail, which limits appraisal — check the full methods.');
    const conclusion = eff.length
      ? `Taken at face value, this ${design.toLowerCase()} reports ${eff.filter(e => !K.spansNull(e.lo, e.hi, e.log ? 1 : 0)).length ? 'at least one statistically significant effect' : 'effects whose confidence intervals include no effect'}. Weigh it with reliability ${reliability.split(' (')[0]}, precision ${precision.split(' (')[0]}, and the study’s own limitations before acting on it.`
      : `This record does not report a confidence-interval effect in the text Evidara can read, so no quantitative conclusion is drawn here; see the full paper.`;
    return h('div', {},
      h('div', { class: 'card soft' }, h('div', { class: 'rhead' }, h('h3', {}, 'Automatic appraisal'), h('span', { class: 'chip ' + (sc.score >= 60 ? 'ok' : 'warn') }, `${scoreStars(sc)} · ${sc.score}/100 · ${sc.band}`)),
        h('p', { class: 'meta' }, 'A transparent, rule-based read computed from the record and the numbers above — a signal of evidence strength, not a verdict on whether the findings are true, and never the authors’ own words. Always check against the paper.'),
        h('div', { class: 'statmeters' }, meter('Reliability', reliability, lvlCls(reliability)), meter('Validity', validity, ''), meter('Precision', precision, lvlCls(precision)), meter('Registration', registered, /registered$/.test(registered) ? 'ok' : (/n\/a/.test(registered) ? '' : 'warn')))),
      h('div', { class: 'card soft' }, h('h3', {}, 'Results (as reported / computed)'), h('ul', { class: 'disc' }, ...resultLines)),
      h('div', { class: 'card soft' }, h('h3', {}, 'Discussion'), h('ul', { class: 'disc' }, ...disc.map(d => h('li', {}, d)))),
      h('div', { class: 'card soft' }, h('h3', {}, 'Conclusion'), h('p', {}, conclusion),
        h('p', { class: 'meta' }, 'Reporting completeness: ' + `${met.length}/${ap.length} items — ` + ap.map(([k, v]) => (v ? '✓ ' : '· ') + k).join('  '))));
  }
  const LEVELNOTE = d => /randomi/i.test(d) ? 'Randomisation supports causal inference if done and analysed well.' : /cohort|observational/i.test(d) ? 'Observational: association, not proof of cause; residual confounding is possible.' : /meta/i.test(d) ? 'Synthesis strength depends on the included studies and their heterogeneity.' : /case report|series/i.test(d) ? 'Hypothesis-generating only; no comparison group.' : 'Interpret within the limits of this design.';

  // ---- panel: talk to the analysis ----
  async function panelTalk(host) {
    const { talkPanel } = await import('./talk.js');
    const sc = evidaraScore(a, full);
    const summary = digest() + `\n\nEvidara analysis summary for this study:\n` +
      (data.effects.length ? data.effects.map(e => `- ${e.measure} = ${K.fmt(e.est)} (95% CI ${K.fmt(e.lo)}–${K.fmt(e.hi)})`).join('\n') : '- No effect-with-CI found in the abstract.') +
      `\n- Study design: ${design}. Evidara evidence score ${sc.score}/100 (${sc.band}; a signal from design & reporting, not a verdict).` +
      `\n- Reported sample sizes: ${data.reported.n.join(', ') || 'not stated'}. Reported p-values: ${data.reported.p.join(', ') || 'not stated'}.`;
    const el = talkPanel({ mode: 'study', key: 'analysis:' + (a.pmcid || a.doi || a.id),
      sources: [{ title: a.title, journal: a.journal, year: a.year, doi: a.doi, text: text + '\n\n' + summary }],
      title: 'Talk to this analysis', intro: 'Ask about the numbers and the appraisal above — effect sizes, confidence intervals, what they mean, how it compares. The assistant answers only from this paper’s text and the computed summary; it says so when something is not reported. Check every number against the paper.',
      starters: ['Explain the main effect size and its confidence interval in plain words.', 'Is this result statistically and clinically significant?', 'What are the biggest threats to validity here?', 'How does the precision of this estimate affect how much I trust it?'] });
    host.replaceChildren(el);
  }

  // ---- Customised analysis: the full combined workbench (variable explorer, pivots, charts, pooled meta, distributions,
  // talk) run over this study placed beside the related studies OpenAlex lists. Lazy-built and cached.
  let customEl = null;
  function panelCustom() {
    if (customEl) return customEl;
    const out = h('div', {});
    const info = h('p', { class: 'meta' }, 'A full customised workbench: this study placed beside the related studies OpenAlex lists, with the variable explorer (group-by / measure, pivot, recommended chart, sparklines, evidence map), pooled meta-analysis, distributions and a talk-to-the-analysis — all from the papers’ own reported numbers.');
    const run = h('button', { class: 'btn', type: 'button', onclick: () => load() }, 'Build customised analysis');
    let built = false;
    async function load() {
      if (built) return; built = true; run.disabled = true;
      out.replaceChildren(info, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Gathering this study and its related studies…'));
      const self = { id: a.doi || a.pmcid || a.id, title: a.title, abstract: text, journal: a.journal, year: a.year, doi: a.doi, pmid: a.pmid, pmcid: a.pmcid, authors: a.authors, keywords: a.keywords, mesh: a.mesh, pubTypes: a.pubTypes, design, preprint: a.source === 'PPR', source: a.source, dbs: [a.source === 'PPR' ? 'Preprint' : (a.source || 'Europe PMC')], citedBy: a.citedBy };
      let set = [self];
      try {
        const { relatedPapers, getArticle } = await import('./api.js');
        const rel = a.doi ? await relatedPapers(a.doi) : [];
        const arts = await Promise.all(rel.slice(0, 8).map(async w => {
          try { const key = w.pmcid || (w.pmid ? 'MED:' + w.pmid : (w.doi || '')); const art = key ? await getArticle(key) : null;
            if (art) return { id: key, title: art.title, abstract: X.articleText(art, null), journal: art.journal, year: art.year, doi: art.doi, pmid: art.pmid, pmcid: art.pmcid, authors: art.authors, keywords: art.keywords, mesh: art.mesh, pubTypes: art.pubTypes, design: studyDesign(art), preprint: art.source === 'PPR', source: art.source, citedBy: art.citedBy };
          } catch {}
          return { id: w.doi || w.title, title: w.title, abstract: '', journal: w.venue || '', year: w.year, doi: w.doi || null, design: '', preprint: false, source: 'OpenAlex', citedBy: w.cites };
        }));
        set = [self, ...arts.filter(Boolean)];
      } catch { /* this study alone */ }
      out.replaceChildren(h('p', { class: 'meta' }, `Customised analysis across this study${set.length > 1 ? ` and ${set.length - 1} related stud${set.length - 1 === 1 ? 'y' : 'ies'}` : ' (no related studies found)'}. Open “Explore variables” for the pivot, charts and evidence map.`), combinedLab(set));
    }
    customEl = out; out.replaceChildren(info, h('div', { class: 'row' }, run));
    return out;
  }

  // ---- helpers for the new panels ----
  const needPull = what => h('div', { class: 'empty' }, h('p', {}, `${what} needs the study's details pulled first.`), h('button', { class: 'btn', type: 'button', onclick: () => pull() }, 'Pull details from the study'));
  const chip = (txt, cls = '') => h('span', { class: 'chip ' + cls }, txt);
  const statusCls = s => s === 'consistent' ? 'ok' : /gross/.test(s) ? 'bad' : /inconsistent/.test(s) ? 'warn' : '';
  const gridNode = t => h('div', { class: 'tblwrap' }, h('table', { class: 'stattable srcgrid' },
    t.head?.length ? h('thead', {}, ...t.head.map(r => h('tr', {}, ...r.map(c => h('th', {}, c))))) : null,
    h('tbody', {}, ...(t.body || []).slice(0, 60).map(r => h('tr', {}, ...r.map(c => h('td', {}, c)))))));
  // A table's numbers as an editable chart spec.
  function specFromAnalysis(t, an) {
    if (an.kind === 'groupMeans') return { type: 'column', title: t.caption || t.label || 'Group means', cats: an.comps.map(c => c.label), series: [{ name: an.groups[0], values: an.comps.map(c => c.g1.mean) }, { name: an.groups[1], values: an.comps.map(c => c.g2.mean) }] };
    if (an.kind === 'groupCounts') return { type: 'column', title: t.caption || t.label || 'Percent by group', cats: an.comps.map(c => c.label), series: [{ name: an.groups[0] + ' %', values: an.comps.map(c => c.a.pct) }, { name: an.groups[1] + ' %', values: an.comps.map(c => c.b.pct) }] };
    if (an.kind === 'numeric') return { type: 'bar', title: t.caption || t.label || 'Values', cats: an.cols[0].series.map(x => x.label), series: an.cols.slice(0, 6).map(c => ({ name: c.name || 'Value', values: an.cols[0].series.map(x => c.series.find(y => y.label === x.label)?.value ?? null) })) };
    if (an.kind === 'corrMatrix') return { type: 'bar', title: 'Correlations', cats: an.pairs.map(p => `${p.a} × ${p.b}`), series: [{ name: 'r', values: an.pairs.map(p => p.r) }] };
    if (an.kind === 'effects') return { type: 'bar', title: an.measure || 'Effects', cats: an.rows.map(r => r.label), series: [{ name: an.measure || 'Estimate', values: an.rows.map(r => r.est) }] };
    return null;
  }

  // ---- panel: everything pulled from the study, with an automatic read-out ----
  function panelData() {
    if (!data.pulled) return h('div', {}, h('p', { class: 'meta' }, 'Pull every record this study holds: the full text, each table (read cell by cell), chart data from figures, test statistics, p-values, sample sizes and reliability / validity / diagnostic indices. Turn on Auto mode to do this whenever an analysis opens.'), needPull('This summary'));
    const tiles = [['Sample size', Number.isFinite(data.N) ? String(data.N) : 'not stated'], ['Tables', data.tables.length], ['Charts with data', data.charts.length], ['Figures', data.figures.length], ['Test statistics', data.tests.length], ['p-values', data.pvals.length], ['Effects with CI', data.effects.length], ['Means ± SD', data.means.length], ['Counts', data.counts.length], ['Correlations', data.correlations.length], ['Reliability / validity', data.psych.length], ['Headline values', data.labelled.length]];
    // automatic read-out
    const hl = [];
    for (const { t, a: an } of data.tables) {
      if (an.kind === 'groupMeans' && an.comps.length) { const big = an.comps.filter(c => c.res.ok && Math.abs(c.res.d.est) >= 0.8), sig = an.comps.filter(c => c.res.ok && c.res.MD.p < 0.05); hl.push(`${t.label || 'Table'}: ${an.comps.length} between-group comparison${an.comps.length === 1 ? '' : 's'} (${an.groups.join(' vs ')}); ${sig.length} with p < 0.05 on re-computation, ${big.length} large effect${big.length === 1 ? '' : 's'} (|d| ≥ 0.8)${big.length ? ': ' + big.slice(0, 3).map(c => `${c.label} d = ${K.fmt(c.res.d.est)}`).join('; ') : ''}. Group sizes: ${an.nSource}.`); }
      if (an.kind === 'groupCounts') hl.push(`${t.label || 'Table'}: ${an.comps.length} proportion comparison${an.comps.length === 1 ? '' : 's'}; ${an.comps.filter(c => c.fisher < 0.05).length} significant by Fisher’s exact test.`);
      if (an.kind === 'corrMatrix') { const strong = an.pairs.filter(p => Math.abs(p.r) >= 0.5); hl.push(`${t.label || 'Table'}: correlation matrix with ${an.pairs.length} pairs; ${strong.length} strong (|r| ≥ 0.5).`); }
      if (an.kind === 'numeric') hl.push(`${t.label || 'Table'}: ${an.cols.length} numeric column${an.cols.length === 1 ? '' : 's'} over ${an.rows} rows; descriptive statistics and charts in Tables & charts.`);
      if (an.kind === 'effects') hl.push(`${t.label || 'Table'}: ${an.rows.length} effect estimates with CIs (${an.measure}).`);
    }
    if (data.tests.length) { const ok = data.tests.filter(x => x.status === 'consistent').length, bad = data.tests.filter(x => /inconsistent/.test(x.status)); hl.push(`${data.tests.length} test statistic${data.tests.length === 1 ? '' : 's'} re-computed: ${ok} match the reported p-value${bad.length ? `, ${bad.length} do not (see Advanced statistics)` : ''}.`); }
    for (const x of data.psych.slice(0, 8)) hl.push(`${x.name} = ${K.fmt(x.v, 3)}${x.unit || ''}${x.lo ? ` (95% CI ${K.fmt(x.lo, 3)}–${K.fmt(x.hi, 3)})` : ''}${x.band ? ' · ' + x.band : x.fit ? ' · ' + x.fit : ''}.`);
    if (data.labelled.length >= 2) { const s = data.labelled.slice().sort((p, q) => q.value - p.value); hl.push(`Headline values range from ${s.at(-1).label} (${s.at(-1).value}%) to ${s[0].label} (${s[0].value}%); spread ${K.fmt(s[0].value - s.at(-1).value)} points.`); }
    if (!hl.length) hl.push('No tables, test statistics or indices were found to analyse; the other tabs still accept your own numbers.');
    const list = (title, items, fn) => items.length ? h('details', { class: 'rawsrc' }, h('summary', {}, `${title} (${items.length})`), h('ul', { class: 'meta' }, ...items.slice(0, 40).map(x => h('li', {}, fn(x))))) : null;
    return h('div', {},
      h('div', { class: 'glance-tiles' }, ...tiles.map(([k, v]) => h('div', { class: 'glance-tile' }, h('span', { class: 'meta' }, k), h('b', {}, String(v))))),
      h('div', { class: 'card soft' }, h('h3', {}, 'Automatic analysis'), h('ul', { class: 'disc' }, ...hl.map(x => h('li', {}, x))), h('p', { class: 'meta' }, 'Computed by named formulas from the study’s own numbers. Open each tab for the detail, charts and editing.')),
      data.labelled.length >= 2 ? chartStudio({ type: 'bar', title: 'Headline values (as reported)', cats: data.labelled.map(x => x.label), series: [{ name: 'Percent', values: data.labelled.map(x => x.value) }] }, { source: data.labelled.map(x => x.raw) }) : null,
      list('Test statistics', data.tests, x => `“${x.raw.slice(0, 120)}”`),
      list('Reliability, validity & diagnostic indices', data.psych, x => `${x.name} = ${x.v}${x.unit || ''} · “${x.raw}”`),
      list('Means ± SD', data.means, x => `${x.mean} ± ${x.sd}${Number.isFinite(x.n) ? ` (n = ${x.n})` : ''} · “${x.raw}”`),
      list('Counts', data.counts, x => `${x.ev} of ${x.n} · “${x.raw}”`),
      list('Correlations', data.correlations, x => `r = ${x.r} · “${x.raw}”`),
      list('p-values', data.pvals, x => `p ${x.op} ${x.p}`),
      list('Figures', data.figures, x => `${x.label}: ${x.caption || '(no caption)'}`));
  }

  // ---- panel: every table and chart, analysed + editable charts ----
  function panelTables() {
    if (!data.pulled) return needPull('Table analysis');
    const items = [...data.tables.map((x, i) => ({ k: 't' + i, label: `${x.t.label || 'Table ' + (i + 1)}${x.t.caption ? ': ' + x.t.caption.slice(0, 60) : ''}`, x })), ...data.charts.map((c, i) => ({ k: 'c' + i, label: `${c.label || 'Chart ' + (i + 1)}${c.title ? ': ' + c.title.slice(0, 60) : ''} (chart data)`, c }))];
    const builder = h('div', {}, h('h4', {}, 'Build your own chart'), chartStudio({ type: 'column', title: 'My chart', cats: ['A', 'B', 'C'], series: [{ name: 'Value', values: [1, 2, 3] }] }, { openEditor: true, note: 'Type or paste your own numbers. Nothing here is taken from the study.' }));
    if (!items.length) return h('div', {}, h('p', { class: 'meta' }, 'No tables or chart data were found in this study. Build a chart from your own numbers below.'), builder);
    const sel = h('select', { 'aria-label': 'Table or chart' }, ...items.map(it => h('option', { value: it.k }, it.label)));
    const out = h('div', {});
    const nIn = { a: null, b: null };
    const draw = () => {
      const it = items.find(x => x.k === sel.value) || items[0];
      if (it.c) {
        const c = it.c; const kids = [h('p', { class: 'meta' }, `${c.caption || ''}`), chartStudio({ type: c.type || 'column', title: c.title || c.label, cats: c.cats || [], series: c.series }, { note: 'The author’s chart, redrawn from its own data. Edit, change type or download.' })];
        kids.push(h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Series', 'n', 'Mean', 'SD', 'Median', 'Min', 'Max'].map(x => h('th', {}, x)))), h('tbody', {}, ...c.desc.map(s => h('tr', {}, h('td', {}, s.name), ...[s.d.n, s.d.mean, s.d.sd, s.d.median, s.d.min, s.d.max].map(v => h('td', { class: 'num' }, K.fmt(v))))))));
        if (c.series.length >= 2) { const x = c.series[0].values, y = c.series[1].values; const pairs = x.map((v, i) => [v, y[i]]).filter(p => p.every(Number.isFinite)); if (pairs.length >= 4) { const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length, my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length; const sxy = pairs.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0), sxx = pairs.reduce((s, p) => s + (p[0] - mx) ** 2, 0), syy = pairs.reduce((s, p) => s + (p[1] - my) ** 2, 0); const r = sxy / Math.sqrt(sxx * syy); const cr = K.correlation(r, pairs.length, conf); if (cr.ok) kids.push(h('p', { class: 'meta' }, `Across the ${pairs.length} categories, “${c.series[0].name}” and “${c.series[1].name}” correlate r = ${K.fmt(r, 3)} (${Math.round(conf * 100)}% CI ${K.fmt(cr.lo, 3)} to ${K.fmt(cr.hi, 3)}, ${K.fmtP(cr.p)}). Categories are not independent people, so read this descriptively.`)); } }
        out.replaceChildren(...kids); return;
      }
      const { t, a: an0 } = it.x;
      let an = an0;
      if (an.kind === 'groupMeans' && (nIn.a || nIn.b)) an = D.analyseTable({ ...t, head: t.head.map((r, ri) => ri === t.head.length - 1 ? r.map((c, j) => c && an0.names[j] === an0.groups[0] && nIn.a ? `${c} (n = ${nIn.a})` : c && an0.names[j] === an0.groups[1] && nIn.b ? `${c} (n = ${nIn.b})` : c) : r) }, { studyN: data.N, conf });
      const kids = [h('details', { class: 'rawsrc' }, h('summary', {}, 'The table as published'), gridNode(t)), h('p', {}, chip({ groupMeans: 'Layout: group means ± SD', groupCounts: 'Layout: group counts n (%)', effects: 'Layout: effect estimates with CI', corrMatrix: 'Layout: correlation matrix', numeric: 'Layout: numeric columns', text: 'Layout: text only' }[an.kind] || an.kind, 'ok'))];
      if (an.kind === 'groupMeans') {
        const na = numIn(Number.isFinite(an.comps[0]?.g1.n) ? an.comps[0].g1.n : '', e => { nIn.a = +e.target.value || null; draw(); }, 70), nb = numIn(Number.isFinite(an.comps[0]?.g2.n) ? an.comps[0].g2.n : '', e => { nIn.b = +e.target.value || null; draw(); }, 70);
        kids.push(h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap' }, h('span', { class: 'meta' }, `Group sizes (${an.nSource}):`), h('label', { class: 'f' }, an.groups[0].slice(0, 30), na), h('label', { class: 'f' }, an.groups[1].slice(0, 30), nb)));
        kids.push(h('div', { class: 'tblwrap' }, h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Outcome', an.groups[0].slice(0, 24), an.groups[1].slice(0, 24), 'Mean diff (CI)', "Hedges' g", 't, p (re-computed)', 'Reported p', 'Check'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...an.comps.map(c => { const r = c.res; if (!r.ok) return h('tr', {}, h('td', {}, c.label), h('td', { colspan: 7, class: 'meta' }, r.error));
            const pr = c.reportedP; let chk = '—', cls = '';
            if (pr) { const ok = pr.op === '<' || pr.op === '≤' ? r.MD.p < pr.p + 0.0005 : Math.abs(r.MD.p - pr.p) <= Math.max(0.006, pr.p * 0.25); chk = ok ? 'close' : (r.MD.p < 0.05) !== (pr.p < 0.05 || pr.op === '<') ? 'differs (crosses 0.05)' : 'differs'; cls = ok ? 'ok' : 'warn'; }
            return h('tr', {}, h('td', {}, c.label), h('td', { class: 'num' }, `${c.g1.mean} ± ${c.g1.sd}`), h('td', { class: 'num' }, `${c.g2.mean} ± ${c.g2.sd}`),
              h('td', { class: 'num' }, `${K.fmt(r.MD.est)} (${K.fmt(r.MD.lo)} to ${K.fmt(r.MD.hi)})`), h('td', { class: 'num' }, `${K.fmt(r.g.est)} · ${K.dBand(r.g.est)}`),
              h('td', { class: 'num' }, `t(${r.df}) = ${K.fmt(r.MD.t)}, ${K.fmtP(r.MD.p)}`), h('td', { class: 'num' }, pr ? pr.s || `${pr.op} ${pr.p}` : '—'), h('td', {}, chip(chk, cls))); })))));
        const fr = an.comps.filter(c => c.res.ok).map(c => ({ label: c.label.slice(0, 28), est: c.res.g.est, lo: c.res.g.lo, hi: c.res.g.hi }));
        if (fr.length) kids.push(figBox(V.forestPlot(fr, { measure: "Hedges' g", nullValue: 0, title: `Standardised differences: ${an.groups[0].slice(0, 20)} vs ${an.groups[1].slice(0, 20)}` }), 'table-effects', 'Each row’s standardised difference with its CI. Right of 0 = higher in the first group.'));
        kids.push(h('p', { class: 'meta' }, 'Re-computed with a pooled-variance t-test from the reported means, SDs and group sizes. A paper may have used another test (paired, Welch, non-parametric), so a “differs” flag is a prompt to check, not an error finding.'));
      } else if (an.kind === 'groupCounts') {
        kids.push(h('div', { class: 'tblwrap' }, h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Row', an.groups[0].slice(0, 24), an.groups[1].slice(0, 24), 'Risk ratio (CI)', 'Risk diff (CI)', 'χ² p', 'Fisher exact p'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...an.comps.map(c => h('tr', {}, h('td', {}, c.label), h('td', { class: 'num' }, `${c.a.ev}/${c.a.n}`), h('td', { class: 'num' }, `${c.b.ev}/${c.b.n}`),
            ...(c.res.ok ? [h('td', { class: 'num' }, `${K.fmt(c.res.RR.est)} (${K.fmt(c.res.RR.lo)}–${K.fmt(c.res.RR.hi)})`), h('td', { class: 'num' }, `${K.fmt(c.res.RD.est, 3)} (${K.fmt(c.res.RD.lo, 3)} to ${K.fmt(c.res.RD.hi, 3)})`), h('td', { class: 'num' }, K.fmtP(c.res.chi2.p)), h('td', { class: 'num' }, K.fmtP(c.fisher))] : [h('td', { colspan: 4, class: 'meta' }, c.res.error)])))))));
        const fr = an.comps.filter(c => c.res.ok && c.res.RR.est > 0).map(c => ({ label: c.label.slice(0, 28), est: c.res.RR.est, lo: c.res.RR.lo, hi: c.res.RR.hi }));
        if (fr.length) kids.push(figBox(V.forestPlot(fr, { log: true, measure: 'Risk ratio', nullValue: 1, title: 'Risk ratio per row' }), 'table-rr', 'Group totals come from the header, or are back-calculated from n and %.'));
      } else if (an.kind === 'corrMatrix') {
        const n = data.N;
        kids.push(h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Pair', 'r', `${Math.round(conf * 100)}% CI`, 'p', 'Strength'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...an.pairs.map(p => { const c = Number.isFinite(n) ? K.correlation(p.r, n, conf) : { ok: false }; return h('tr', {}, h('td', {}, `${p.a} × ${p.b}`), h('td', { class: 'num' }, K.fmt(p.r, 3)), h('td', { class: 'num' }, c.ok ? `${K.fmt(c.lo, 3)} to ${K.fmt(c.hi, 3)}` : 'needs n'), h('td', { class: 'num' }, c.ok ? K.fmtP(c.p) : '—'), h('td', {}, Math.abs(p.r) >= 0.5 ? 'strong' : Math.abs(p.r) >= 0.3 ? 'moderate' : Math.abs(p.r) >= 0.1 ? 'weak' : 'negligible')); }))));
        kids.push(h('p', { class: 'meta' }, Number.isFinite(n) ? `CIs and p use the study sample size n = ${n}.` : 'The sample size was not found, so CIs need n (set it in the Correlation tab).'));
      } else if (an.kind === 'numeric') {
        kids.push(h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Column', 'n', 'Mean', 'SD', 'Median', 'IQR', 'Min', 'Max', 'CV'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...an.cols.map(c => h('tr', {}, h('td', {}, c.name || '—'), ...[c.desc.n, c.desc.mean, c.desc.sd, c.desc.median].map(v => h('td', { class: 'num' }, K.fmt(v))), h('td', { class: 'num' }, `${K.fmt(c.desc.q1)}–${K.fmt(c.desc.q3)}`), ...[c.desc.min, c.desc.max].map(v => h('td', { class: 'num' }, K.fmt(v))), h('td', { class: 'num' }, Number.isFinite(c.desc.cv) ? (c.desc.cv * 100).toFixed(1) + '%' : '—'))))));
        kids.push(h('p', { class: 'meta' }, 'Descriptive statistics across the rows of each column (the rows are table entries, not individual participants).'));
        if (an.meanCI?.length) {
          kids.push(h('h4', {}, `Each row’s mean with its ${Math.round(conf * 100)}% confidence interval`),
            h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Row', 'Mean', 'SD', 'SE', `${Math.round(conf * 100)}% CI`, 'CV'].map(x => h('th', {}, x)))),
              h('tbody', {}, ...an.meanCI.map(r => h('tr', {}, h('td', {}, r.label), h('td', { class: 'num' }, K.fmt(r.mean)), h('td', { class: 'num' }, K.fmt(r.sd)), h('td', { class: 'num' }, K.fmt(r.se, 3)), h('td', { class: 'num' }, Number.isFinite(r.lo) ? `${K.fmt(r.lo)} to ${K.fmt(r.hi)}` : 'needs n'), h('td', { class: 'num' }, Number.isFinite(r.cv) ? (r.cv * 100).toFixed(1) + '%' : '—'))))),
            Number.isFinite(an.n) ? figBox(V.forestPlot(an.meanCI.map(r => ({ label: r.label.slice(0, 28), est: r.mean, lo: r.lo, hi: r.hi })), { measure: 'Mean', nullValue: NaN, title: 'Means with confidence intervals' }), 'means-ci', `SE = SD / √n with the study’s n = ${an.n}; normal-approximation interval.`) : h('p', { class: 'meta' }, 'The study’s sample size was not found, so the intervals need n.'));
        }
      } else if (an.kind === 'effects') {
        kids.push(figBox(V.forestPlot(an.rows.map(r => ({ label: r.label.slice(0, 28), est: r.est, lo: r.lo, hi: r.hi })), { log: an.rows.some(r => r.log), measure: an.measure, nullValue: an.rows.some(r => r.log) ? 1 : 0 }), 'table-forest', 'Each row’s estimate with its CI, as published.'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { tab = 'meta'; drawTabs(); render(an.rows.map(r => ({ label: r.label, est: r.est, lo: r.lo, hi: r.hi, log: r.log }))); } }, 'Pool these rows in the meta-analysis →'));
      } else kids.push(h('p', { class: 'meta' }, 'This table holds text only; there are no numbers to compute from.'));
      const spec = specFromAnalysis(t, an);
      if (spec && spec.cats.length) kids.push(h('h4', {}, 'Chart this table'), chartStudio(spec, { note: 'Drawn from this table’s numbers. Change the chart type, edit any value, or download PNG / SVG / CSV.' }));
      out.replaceChildren(...kids);
    };
    sel.addEventListener('change', () => { nIn.a = nIn.b = null; draw(); });
    draw();
    return h('div', {}, h('p', { class: 'meta' }, `${items.length} table${items.length === 1 ? '' : 's'} and chart${items.length === 1 ? '' : 's'} pulled from the study. Each is read cell by cell: Evidara recognises the layout and computes what it supports (between-group differences, risk ratios, correlations with CIs, descriptives), then draws an editable chart.`),
      h('label', { class: 'f' }, 'Table or chart', sel), out, builder);
  }

  // ---- panel: advanced statistics ----
  function panelAdv() {
    if (!data.pulled) return needPull('Advanced statistics');
    const kids = [];
    // 1. p-value re-check
    if (data.tests.length) {
      const ok = data.tests.filter(x => x.status === 'consistent').length, inc = data.tests.filter(x => x.status === 'inconsistent').length, gross = data.tests.filter(x => x.status === 'gross inconsistency').length;
      kids.push(h('div', { class: 'card soft' }, h('h3', {}, 'Do the p-values match the test statistics?'),
        h('p', { class: 'meta' }, `Each reported test statistic is re-computed from its degrees of freedom (allowing for rounding), the same idea as the statcheck tool. ${ok} consistent · ${inc} inconsistent · ${gross} gross (the significance decision changes).`),
        h('div', { class: 'tblwrap' }, h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Reported', 'Re-computed p', 'Reported p', 'Check', 'Effect size from the statistic', 'Bayes factor (approx.)'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...data.tests.map(x => { const N = x.type === 't' ? x.df[0] + 2 : NaN; const bf = x.type === 't' ? D.bayesFactorT(x.stat, N) : NaN;
            return h('tr', {}, h('td', {}, `${x.type}${x.df.length ? '(' + x.df.join(', ') + (Number.isFinite(x.N) ? ', N = ' + x.N : '') + ')' : ''} = ${x.stat}`), h('td', { class: 'num' }, K.fmtP(x.p)), h('td', { class: 'num' }, x.reportedP ? `${x.reportedP.op} ${x.reportedP.p}` : '—'), h('td', {}, chip(x.status, statusCls(x.status))), h('td', {}, x.effect?.label || '—'), h('td', {}, Number.isFinite(bf) ? `BF₁₀ ≈ ${K.fmt(bf)} · ${D.bfBand(bf)}` : '—')); })))),
        h('p', { class: 'meta' }, 'd from t assumes two independent groups. The Bayes factor uses the BIC approximation (Wagenmakers 2007) with N = df + 2; treat it as a rough guide.')));
    } else kids.push(h('p', { class: 'meta' }, 'No test statistics in APA form (t(df) = …, F(df1, df2) = …, χ²(df) = …, r(df) = …, z = …) were found to re-check.'));
    // 2. psychometrics
    if (data.psych.length) {
      const items = data.psych.filter(x => Number.isFinite(x.v));
      kids.push(h('div', { class: 'card soft' }, h('h3', {}, 'Reliability, validity & diagnostic accuracy'),
        h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, ...['Index', 'Value', 'Reading', 'Source text'].map(x => h('th', {}, x)))),
          h('tbody', {}, ...items.map(x => h('tr', {}, h('td', {}, x.name), h('td', { class: 'num' }, K.fmt(x.v, 3) + (x.unit || '') + (x.lo ? ` (${K.fmt(x.lo, 3)}–${K.fmt(x.hi, 3)})` : '')), h('td', {}, x.band || x.fit || '—'), h('td', { class: 'meta' }, `“${x.raw}”`))))),
        (() => { const unit = items.filter(x => x.v <= 1 && !x.unit && !/bartlett|sem|mdc/i.test(x.key)); return unit.length >= 2 ? chartStudio({ type: 'bar', title: 'Reliability & validity indices', cats: unit.map(x => x.name), series: [{ name: 'Value', values: unit.map(x => x.v) }] }, { compact: true }) : null; })(),
        h('p', { class: 'meta' }, 'Cut-offs: Cronbach’s α ≥ 0.70 acceptable, ≥ 0.80 good, ≥ 0.90 excellent; ICC < 0.5 poor, 0.5–0.75 moderate, 0.75–0.9 good, > 0.9 excellent (Koo & Li 2016); κ by Landis & Koch (1977); KMO by Kaiser (1974); I-CVI ≥ 0.78 and S-CVI/Ave ≥ 0.90 (Polit & Beck 2006); CFI/TLI ≥ 0.95 and RMSEA ≤ 0.06 good fit (Hu & Bentler 1999).')));
      const alpha = items.find(x => x.key === 'alpha'), sem = items.find(x => x.key === 'sem');
      if (alpha && !sem) kids.push(h('p', { class: 'meta' }, `Measurement error from α: SEM = SD × √(1 − α) = SD × ${K.fmt(Math.sqrt(1 - alpha.v), 3)}; MDC95 = 1.96 × √2 × SEM = SD × ${K.fmt(1.96 * Math.SQRT2 * Math.sqrt(1 - alpha.v), 3)}. Multiply by the score SD the study reports.`));
    }
    // 3. robustness of ratio effects
    const ratios = data.effects.filter(e => e.log);
    if (ratios.length) kids.push(h('div', { class: 'card soft' }, h('h3', {}, 'How robust are the ratio effects? (E-value)'),
      h('ul', { class: 'disc' }, ...ratios.slice(0, 8).map(e => { const ev = D.eValue(e.est, e.lo, e.hi); return h('li', {}, `${e.measure} ${K.fmt(e.est)} (${K.fmt(e.lo)}–${K.fmt(e.hi)}): E-value ${K.fmt(ev.point)} for the estimate, ${K.fmt(ev.ci)} for the CI limit. An unmeasured confounder would need associations of at least this size with both exposure and outcome to explain the effect away.`); })),
      h('p', { class: 'meta' }, 'VanderWeele & Ding (2017). Most useful for observational studies; for odds ratios with common outcomes it overstates robustness.')));
    // 4. fragility of 2x2 results
    const cnt = data.tables.flatMap(x => x.a.kind === 'groupCounts' ? x.a.comps.filter(c => c.res.ok).map(c => ({ ...c, tl: x.t.label })) : []);
    if (data.counts.length >= 2 && !cnt.length) cnt.push({ label: 'First two counts in the text', a: { ev: data.counts[0].ev, n: data.counts[0].n }, b: { ev: data.counts[1].ev, n: data.counts[1].n } });
    if (cnt.length) kids.push(h('div', { class: 'card soft' }, h('h3', {}, 'Fragility index'),
      h('ul', { class: 'disc' }, ...cnt.slice(0, 8).map(c => { const f = D.fragility(c.a.ev, c.a.n, c.b.ev, c.b.n); return h('li', {}, `${c.tl ? c.tl + ' · ' : ''}${c.label}: ${c.a.ev}/${c.a.n} vs ${c.b.ev}/${c.b.n} → Fisher p ${K.fmtP(f?.p0)}; ${f?.index === 0 ? 'not significant, so no fragility index' : Number.isFinite(f?.index) ? `${f.index} event change${f.index === 1 ? '' : 's'} would make it non-significant` : 'could not be computed'}.`); })),
      h('p', { class: 'meta' }, 'Walsh et al. (2014). A small index (e.g. ≤ 3) means the result rests on very few patients.')));
    // 5. GRIM
    const grimRows = data.tables.flatMap(x => x.a.kind === 'groupMeans' ? x.a.comps.flatMap(c => [[c.label, x.a.groups[0], c.g1], [c.label, x.a.groups[1], c.g2]]) : []).filter(([, , g]) => Number.isFinite(g.n) && g.n < 100);
    if (grimRows.length) { const res = grimRows.map(([l, gname, g]) => ({ l, gname, g, r: D.grim(g.mean, g.n) })).filter(x => x.r.applicable);
      if (res.length) kids.push(h('div', { class: 'card soft' }, h('h3', {}, 'GRIM check (whole-number scores only)'),
        h('p', { class: 'meta' }, 'For scores that can only be whole numbers (e.g. Likert totals, counts), a mean of n people must be a fraction with denominator n (Brown & Heathers 2016). Ignore this for continuous measures such as time or weight.'),
        h('ul', { class: 'disc' }, ...res.slice(0, 20).map(x => h('li', {}, `${x.l} · ${x.gname.slice(0, 24)}: mean ${x.g.mean}, n = ${x.g.n} → ${x.r.ok ? 'possible' : 'not possible for whole-number data'}`))))); }
    // 6. distribution of reported p-values
    const exact = data.pvals.filter(x => x.op === '=').map(x => x.p);
    if (exact.length >= 4) kids.push(h('div', { class: 'card soft' }, h('h3', {}, 'Distribution of reported p-values'), figBox(V.histogram(exact, { title: 'Exactly reported p-values', bins: 10, xlabel: 'p' }), 'p-values', `${exact.length} exact p-values; ${exact.filter(p => p > 0.04 && p < 0.05).length} sit just under 0.05. A pile-up just below 0.05 can hint at selective reporting.`)));
    if (kids.length === 1 && !data.tests.length) kids.push(h('p', { class: 'meta' }, 'Nothing else in this study supports the advanced checks. Power & sample size works from any effect you enter.'));
    return h('div', {}, h('p', { class: 'meta' }, 'Advanced checks on the numbers the study reports: whether p-values follow from the test statistics, effect sizes and approximate Bayes factors, reliability and validity bands, robustness to confounding, fragility, and GRIM.'), ...kids);
  }

  // ---- panel: power and sample size ----
  function panelPower() {
    const ds = [...data.tables.flatMap(x => x.a.kind === 'groupMeans' ? x.a.comps.filter(c => c.res.ok).map(c => ({ d: c.res.d.est, n1: c.g1.n, n2: c.g2.n, src: c.label })) : []), ...(data.tests || []).filter(x => x.effect?.d).map(x => ({ d: x.effect.d, n1: Math.floor((x.df[0] + 2) / 2), n2: Math.ceil((x.df[0] + 2) / 2), src: x.raw.slice(0, 40) }))];
    const best = ds.sort((p, q) => Math.abs(q.d) - Math.abs(p.d))[0];
    let d = best ? +K.fmt(Math.abs(best.d), 2) : 0.5, n1 = best && Number.isFinite(best.n1) ? best.n1 : (Number.isFinite(data.N) ? Math.floor(data.N / 2) : 30), n2 = best && Number.isFinite(best.n2) ? best.n2 : (Number.isFinite(data.N) ? Math.ceil(data.N / 2) : 30), alpha = 0.05;
    let r = Math.abs(data.correlations?.[0]?.r || 0.3), nr = Number.isFinite(data.N) ? data.N : 50;
    const out = h('div', {});
    const draw = () => {
      const pw = D.powerTwoGroups(d, n1, n2, alpha), n80 = D.nPerGroup(d, 0.8, alpha), n90 = D.nPerGroup(d, 0.9, alpha), md = D.mdes(n1, n2, 0.8, alpha);
      const pr = D.powerCorr(r, nr, alpha), nr80 = D.nCorr(r, 0.8, alpha);
      const curve = []; for (let n = 5; n <= Math.max(60, n80 * 1.6); n += Math.max(1, Math.round(n80 / 25))) curve.push({ x: n, y: D.powerTwoGroups(d, n, n, alpha) * 100 });
      out.replaceChildren(
        h('div', { class: 'card soft' }, h('h3', {}, 'Two groups (difference in means)'),
          best ? h('p', { class: 'note src-ok' }, `Pre-filled from the study: ${best.src} (d = ${K.fmt(best.d)}).`) : h('p', { class: 'note warn' }, 'Example values: no group comparison was found in this study. Enter your own effect size and group sizes.'),
          h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', { class: 'f' }, "Effect size d", numIn(d, e => { d = +e.target.value; draw(); }, 80)), h('label', { class: 'f' }, 'n group 1', numIn(n1, e => { n1 = +e.target.value; draw(); }, 80)), h('label', { class: 'f' }, 'n group 2', numIn(n2, e => { n2 = +e.target.value; draw(); }, 80)), h('label', { class: 'f' }, 'α', numIn(alpha, e => { alpha = +e.target.value || 0.05; draw(); }, 70))),
          h('div', { class: 'glance-tiles' }, ...[['Power at these sizes', Number.isFinite(pw) ? (pw * 100).toFixed(1) + '%' : '—'], ['n per group for 80%', Number.isFinite(n80) ? n80 : '—'], ['n per group for 90%', Number.isFinite(n90) ? n90 : '—'], ['Smallest d detectable (80%)', K.fmt(md)]].map(([k, v]) => h('div', { class: 'glance-tile' }, h('span', { class: 'meta' }, k), h('b', {}, String(v))))),
          curve.length > 2 ? figBox(V.lineChart(curve, { title: `Power vs group size (d = ${d})`, xlabel: 'n per group', ylabel: 'Power %' }), 'power-curve', 'Two-sided test, normal approximation. 80% is the usual target.') : null,
          h('p', { class: 'meta' }, Number.isFinite(pw) && pw < 0.8 ? `At ${Math.round(pw * 100)}% power, a real effect of this size would be missed ${Math.round((1 - pw) * 100)}% of the time; a non-significant result here is weak evidence of no effect. Power computed from an observed effect (post hoc) is a planning aid, not proof.` : 'Power computed from an observed effect (post hoc) is a planning aid for the next study, not proof about this one.')),
        h('div', { class: 'card soft' }, h('h3', {}, 'Correlation'),
          h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', { class: 'f' }, 'r', numIn(r, e => { r = +e.target.value; draw(); }, 80)), h('label', { class: 'f' }, 'n', numIn(nr, e => { nr = +e.target.value; draw(); }, 80))),
          h('p', {}, `Power ${Number.isFinite(pr) ? (pr * 100).toFixed(1) + '%' : '—'} · n for 80% power: ${Number.isFinite(nr80) ? nr80 : '—'}`)));
    };
    draw(); return h('div', {}, h('p', { class: 'meta' }, 'How likely the study was to detect an effect of a given size, how many people a future study needs, and the smallest effect these group sizes can reliably detect.'), out);
  }

  // ---- digest of everything pulled and computed, for the AI and the talk panel ----
  function digest() {
    const L = [`Evidara computed analysis digest (numbers lifted verbatim from the study, statistics computed by named formulas):`];
    L.push(`Study design: ${design}. Largest stated sample size: ${Number.isFinite(data.N) ? data.N : 'not stated'}.`);
    if (data.labelled?.length) L.push('Headline values: ' + data.labelled.map(x => `${x.label} ${x.value}%`).join('; ') + '.');
    for (const x of data.psych || []) L.push(`${x.name} = ${x.v}${x.unit || ''}${x.lo ? ` (95% CI ${x.lo}–${x.hi})` : ''}${x.band ? ` [${x.band}]` : x.fit ? ` [${x.fit}]` : ''}.`);
    for (const x of data.tests || []) L.push(`${x.type}(${x.df.join(', ')}) = ${x.stat}: re-computed ${K.fmtP(x.p)}; reported ${x.reportedP ? x.reportedP.op + ' ' + x.reportedP.p : 'none'}; ${x.status}${x.effect ? '; ' + x.effect.label : ''}.`);
    for (const e of data.effects || []) L.push(`${e.measure} = ${K.fmt(e.est)} (95% CI ${K.fmt(e.lo)}–${K.fmt(e.hi)}).`);
    for (const { t, a: an } of data.tables || []) {
      if (an.kind === 'groupMeans') L.push(`${t.label} (${an.groups.join(' vs ')}; n from ${an.nSource}): ` + an.comps.filter(c => c.res.ok).map(c => `${c.label}: ${c.g1.mean}±${c.g1.sd} vs ${c.g2.mean}±${c.g2.sd}, MD ${K.fmt(c.res.MD.est)}, g ${K.fmt(c.res.g.est)}, ${K.fmtP(c.res.MD.p)}`).join('; '));
      else if (an.kind === 'groupCounts') L.push(`${t.label}: ` + an.comps.map(c => `${c.label}: ${c.a.ev}/${c.a.n} vs ${c.b.ev}/${c.b.n}${c.res.ok ? `, RR ${K.fmt(c.res.RR.est)}, Fisher ${K.fmtP(c.fisher)}` : ''}`).join('; '));
      else if (an.kind === 'corrMatrix') L.push(`${t.label} correlations: ` + an.pairs.map(p => `${p.a}×${p.b} r=${p.r}`).join('; '));
      else if (an.kind === 'numeric') L.push(`${t.label}${t.caption ? ' (' + t.caption.slice(0, 80) + ')' : ''}: ` + an.cols.map(c => `${c.name}: mean ${K.fmt(c.desc.mean)}, range ${K.fmt(c.desc.min)}–${K.fmt(c.desc.max)}`).join('; '));
    }
    if (!data.pulled) L.push(`Means ± SD found: ${data.means.length}; counts: ${data.counts.length}; correlations: ${data.correlations.length}.`);
    return L.join('\n');
  }

  // ---- panel: AI statistical analysis (labelled AI; cloud when signed in, else on this device) ----
  function panelAI() {
    const ck = 'evd:statAI:' + KEY;
    const out = h('div', {});
    const saved = (() => { try { return JSON.parse(localStorage.getItem(ck) || 'null'); } catch { return null; } })();
    const btn = h('button', { class: 'btn', type: 'button' }, saved ? 'Run the AI analysis again' : 'Run AI analysis');
    const show = r => out.replaceChildren(h('div', { class: 'card soft' }, h('div', { class: 'rhead' }, h('h3', {}, 'AI statistical analysis'), chip('Evidara AI · check every number', 'warn')),
      h('div', { class: 'ai-out' }), h('p', { class: 'meta' }, `${r.model || 'open-source AI'} · ${new Date(r.at).toLocaleString()} · written from this study’s text and the computed digest only; not the authors’ conclusions and not medical advice.`)));
    const render2 = async r => { show(r); try { const { renderAnswer } = await import('./hub.js'); out.querySelector('.ai-out').replaceWith(renderAnswer(r.answer, [{ title: a.title, doi: a.doi }])); } catch { out.querySelector('.ai-out').textContent = r.answer; } };
    btn.addEventListener('click', async () => {
      if (!data.pulled) await pull();
      btn.disabled = true; out.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Evidara AI is reading the study and the computed analysis…'));
      const q = 'Act as a careful biostatistician. Using ONLY the study text and the Evidara computed analysis digest in the source, write a detailed statistical analysis of this study with these headings: ## Design and data available; ## Descriptive results; ## Inferential results (effect sizes, confidence intervals, p-values); ## Reliability and validity (only if reported); ## Consistency and integrity checks (p-value re-checks, GRIM, fragility); ## Power and precision; ## Practical / clinical significance; ## Statistical limitations; ## Further analyses we recommend. Quote numbers exactly as given, say "not reported" when something is missing, and never invent a value.';
      const src = [{ title: a.title, journal: a.journal, year: a.year, doi: a.doi, text: digest() + '\n\n--- Study text ---\n' + String(text).slice(0, 60000) }];
      try {
        const B = await import('./backend.js'); let r;
        if (B.online() && B.user()) { const A = await import('./api.js'); r = await A.askAI(q, src, 'standard', 'advanced', { mode: 'study', engine: 'free' }); }
        else { const L = await import('./localai.js'); r = await L.ask({ question: q, sources: src, mode: 'study', level: 'advanced', onProgress: (p, t) => { out.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ` Not signed in, so preparing the open-source model on your device (first time only): ${Math.round(p * 100)}%`)); } }); }
        const rec = { answer: r.answer, model: r.model, at: Date.now() };
        try { localStorage.setItem(ck, JSON.stringify(rec)); } catch {}
        await render2(rec); btn.textContent = 'Run the AI analysis again';
      } catch (e) { out.replaceChildren(h('p', { class: 'warn' }, 'The AI analysis could not run: ' + e.message)); }
      btn.disabled = false;
    });
    if (saved) render2(saved);
    return h('div', {}, h('p', { class: 'meta' }, 'Evidara AI writes a full statistical analysis from this study’s text and every number computed above (tables, re-checked tests, reliability indices, power). Signed in, it runs on the free cloud model; otherwise on your device. The last analysis is kept here.'),
      h('div', { class: 'row', style: 'gap:8px' }, btn, h('button', { class: 'btn ghost', type: 'button', onclick: () => { tab = 'talk'; drawTabs(); render(); } }, 'Ask follow-up questions →')), out);
  }

  function render(metaSeed) {
    if (tab === 'data') body.replaceChildren(panelData());
    else if (tab === 'tables') body.replaceChildren(panelTables());
    else if (tab === 'adv') body.replaceChildren(panelAdv());
    else if (tab === 'power') body.replaceChildren(panelPower());
    else if (tab === 'ai') body.replaceChildren(panelAI());
    else if (tab === 'found') body.replaceChildren(panelFound());
    else if (tab === 'bin') body.replaceChildren(panelBin());
    else if (tab === 'means') body.replaceChildren(panelMeans());
    else if (tab === 'prop') body.replaceChildren(panelProp());
    else if (tab === 'corr') body.replaceChildren(panelCorr());
    else if (tab === 'meta') body.replaceChildren(panelMeta(metaSeed));
    else if (tab === 'similar') body.replaceChildren(panelSimilar());
    else if (tab === 'custom') body.replaceChildren(panelCustom());
    else if (tab === 'report') body.replaceChildren(panelReport());
    else if (tab === 'talk') { body.replaceChildren(h('div', { class: 'meta' }, 'Loading…')); panelTalk(body); }
  }
  drawTabs(); drawStatus(); render();
  if (autoOn()) setTimeout(() => pull(), 0);
  return h('div', { class: 'card statlab' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Analysis & statistics'), confSeg),
    h('p', { class: 'labnote' }, 'Everything here is computed from numbers this paper reports (or that you enter) with named, standard formulas — nothing is invented. Edit any value to recompute and redraw. Results are a tool for appraisal, not medical advice or the authors’ conclusions.'),
    status, seg, body);
}

// ---- Combined statistics workbench across MANY selected studies (used by the research hub) ----
// Extracts each study's own reported effect, lines them up, pools them by inverse-variance meta-analysis, and shows
// the spread of sample sizes / p-values — all editable. Same hard rule: only numbers the papers report, or ones you type.
const parseSampleN = text => { const m = String(text || '').match(/\b(?:n\s*=\s*|sample of\s+|enrol+ed\s+|included\s+|randomi[sz]ed\s+|total of\s+)(\d[\d,]{1,6})\b/i); return m ? +m[1].replace(/,/g, '') : null; };
const parsePvals = text => (String(text || '').match(/\bp\s*[<=]\s*(0?\.\d+)/gi) || []).map(s => parseFloat(s.replace(/[^\d.]/g, ''))).filter(v => v > 0 && v <= 1);

export function combinedLab(studies) {
  let conf = Number(localStorage.getItem('evd:statConf')) || 0.95;
  const rows = (studies || []).map(s => { const text = `${s.title}. ${s.abstract || ''}`; const eff = X.extractEffects(text); return { s, text, eff, best: eff[0] || null }; });
  const withEff = rows.filter(r => r.best);
  const body = h('div', { class: 'lab-body' });
  const TABS = [['across', 'Effects across studies'], ['explore', 'Explore variables'], ['meta', 'Pooled meta-analysis'], ['dist', 'Distributions'], ['talk', 'Talk to the analysis']];
  let tab = 'across';
  const seg = h('div', { class: 'seg wrap lab-tabs', role: 'tablist' });
  const confSeg = h('div', { class: 'seg small', title: 'Confidence level for every interval' }, ...CONF.map(([v, l]) => h('button', { type: 'button', class: v === conf ? 'on' : '', onclick: () => { conf = v; localStorage.setItem('evd:statConf', v); drawConf(); render(); } }, l)));
  const drawTabs = () => seg.replaceChildren(...TABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', class: k === tab ? 'on' : '', onclick: () => { tab = k; drawTabs(); render(); } }, l)));
  const drawConf = () => confSeg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', CONF[i][0] === conf));
  const bestRows = () => withEff.map(r => ({ label: (r.s.title || 'Study').slice(0, 38), est: r.best.est, lo: r.best.lo, hi: r.best.hi, log: r.best.log, measure: r.best.measure }));
  const median = a => { const s = [...a].filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return null; return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const designCountsOf = frows => { const m = new Map(); for (const r of frows) { const d = r.s.design || 'Unknown'; m.set(d, (m.get(d) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };

  function panelAcross() {
    if (!withEff.length) return h('p', { class: 'meta' }, 'None of the selected studies reported an effect estimate with a 95% confidence interval in its abstract. Use the Distributions tab for sample sizes and reported p-values, or open an individual study for its own workbench.');
    const table = h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Study'), h('th', {}, 'Measure'), h('th', { class: 'num' }, 'Estimate'), h('th', { class: 'num' }, '95% CI'), h('th', {}, 'Signal'))),
      h('tbody', {}, ...withEff.map(r => { const e = r.best; const spans = K.spansNull(e.lo, e.hi, e.log ? 1 : 0);
        return h('tr', {}, h('td', {}, (r.s.title || 'Study').slice(0, 60)), h('td', {}, e.measure), h('td', { class: 'num' }, K.fmt(e.est)), h('td', { class: 'num' }, `${K.fmt(e.lo)} to ${K.fmt(e.hi)}`), h('td', {}, spans ? h('span', { class: 'chip warn' }, 'crosses no-effect') : h('span', { class: 'chip ok' }, 'excludes no-effect'))); })));
    const fr = bestRows().filter(r => [r.est, r.lo, r.hi].every(Number.isFinite) && r.lo <= r.hi);
    const log = fr.some(r => r.log);
    const chart = fr.length ? figBox(V.forestPlot(fr, { log, measure: 'Reported effect', nullValue: log ? 1 : 0, title: `Reported effect in ${fr.length} studies` }), 'hub-effects', 'Each study’s own reported effect, exactly as published. Measures may differ between studies — compare like with like. Pool comparable ones in the Meta-analysis tab.') : null;
    return h('div', {}, h('p', { class: 'meta' }, `${withEff.length} of ${rows.length} selected studies report an effect estimate with a confidence interval in the abstract. Shown verbatim below; nothing is estimated for a study that did not report it.`), table, chart);
  }

  // Automatic search + meta-analysis beyond the selection (js/autometa.js): built once, kept across tab switches.
  let autoEl = null, autoSummary = '';
  function autoPanel() {
    if (autoEl) return autoEl;
    autoEl = h('div', { class: 'automa-host' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading the automatic meta-analysis…'));
    import('./autometa.js').then(M => autoEl.replaceChildren(M.autoMetaPanel({ seed: studies[0] || {}, selection: studies || [], conf: () => conf, onSummary: t => { autoSummary = t; } })))
      .catch(e => autoEl.replaceChildren(h('p', { class: 'warn' }, 'Could not load the automatic meta-analysis: ' + e.message)));
    return autoEl;
  }
  function panelMeta() {
    let data = bestRows().filter(r => [r.est, r.lo, r.hi].every(Number.isFinite) && r.lo <= r.hi);
    if (data.length < 2) return h('div', {}, h('p', { class: 'meta' }, `${data.length ? 'Only one of the selected studies reports' : 'None of the selected studies report'} a comparable effect with a confidence interval, so Evidara searched for more studies on the same question and pooled what they report.`), autoPanel());
    const out = h('div', {});
    const draw = () => {
      const log = data.some(r => r.log);
      const edit = h('table', { class: 'stattable editable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Study'), h('th', {}, 'Effect'), h('th', {}, 'CI low'), h('th', {}, 'CI high'), h('th', {}, ''))),
        h('tbody', {}, ...data.map((r, i) => h('tr', {},
          h('td', {}, h('input', { type: 'text', value: r.label, style: 'width:150px', oninput: e => { r.label = e.target.value; } })),
          h('td', {}, numIn(r.est, e => { r.est = +e.target.value; draw(); }, 68)), h('td', {}, numIn(r.lo, e => { r.lo = +e.target.value; draw(); }, 68)), h('td', {}, numIn(r.hi, e => { r.hi = +e.target.value; draw(); }, 68)),
          h('td', {}, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { data.splice(i, 1); draw(); } }, '✕'))))));
      const ivRows = data.map(r => ({ label: r.label, yi: log ? Math.log(r.est) : r.est, sei: K.seFromCI(r.lo, r.hi, conf, log) }));
      const mr = K.metaIV(ivRows, { conf, log });
      const charts = h('div', {}); let summary = null;
      if (mr.ok) {
        const fr = mr.studies.map(s => ({ label: s.label, est: s.est, lo: s.lo, hi: s.hi, weight: s.weightRandom }));
        const pooled = { label: 'Pooled (random, DL)', est: mr.random.est, lo: mr.random.lo, hi: mr.random.hi };
        charts.replaceChildren(figBox(V.forestPlot(fr, { log, measure: 'Effect', pooled, nullValue: log ? 1 : 0, title: `Random-effects meta-analysis (k = ${mr.k})` }), 'hub-meta-forest', 'Box size = study weight; diamond = pooled random-effects estimate.'),
          figBox(V.funnel(mr.studies.map(s => ({ est: s.est, sei: s.sei })), pooled, { log }), 'hub-meta-funnel', 'Funnel plot — asymmetry can hint at small-study effects or publication bias.'));
        summary = h('div', {}, resultsTable([{ name: 'Fixed effect', r: mr.fixed, nullVal: log ? 1 : 0, method: 'inverse-variance' }, { name: 'Random effects', r: mr.random, nullVal: log ? 1 : 0, method: 'DerSimonian–Laird' }], conf),
          h('p', { class: 'meta' }, `Heterogeneity: I² = ${K.fmt(mr.I2, 0)}% (${mr.heterogeneity}), τ² = ${K.fmt(mr.tau2, 3)}, Q = ${K.fmt(mr.Q.stat)} (df ${mr.Q.df}, ${K.fmtP(mr.Q.p)}). With moderate-plus heterogeneity prefer the random-effects estimate.`));
      } else summary = h('p', { class: 'warn' }, mr.error);
      out.replaceChildren(intro, edit, h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { data.push({ label: 'New study', est: log ? 1 : 0, lo: log ? 0.8 : -0.2, hi: log ? 1.25 : 0.2, log }); draw(); } }, '+ Add study')), summary, charts);
    };
    const intro = h('p', { class: 'meta' }, 'Pooled across the selected studies that report a comparable effect, by inverse-variance meta-analysis (fixed + DerSimonian–Laird random effects). Edit, add or remove rows to explore. Ratio measures are pooled on the log scale. This is an exploratory pool, not a registered systematic review — the studies may measure different things.');
    draw(); return h('div', {}, out, autoPanel());
  }

  function panelDist() {
    const samples = rows.map(r => parseSampleN(r.text)).filter(n => n && n >= 3 && n <= 5e6);
    const pvals = rows.flatMap(r => parsePvals(r.text));
    const years = rows.map(r => +r.s.year).filter(Boolean);
    const dir = { reduction: 0, increase: 0, null: 0 };
    for (const r of withEff) { const e = r.best; if (K.spansNull(e.lo, e.hi, e.log ? 1 : 0)) dir.null++; else if ((e.log && e.est < 1) || (!e.log && e.est < 0)) dir.reduction++; else dir.increase++; }
    const stat = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const mean = a.reduce((x, y) => x + y, 0) / a.length; const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; const sd = Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / a.length); return { n: a.length, mean, med, min: s[0], max: s.at(-1), sd }; };
    const sS = stat(samples);
    const figs = h('div', { class: 'statfigs' },
      samples.length ? figBox(V.histogram(samples, { title: 'Sample sizes across studies', xlabel: 'Reported n' }), 'hub-samples', `${samples.length} studies state a sample size.`) : null,
      pvals.length ? figBox(V.histogram(pvals, { title: 'Reported p-values', xlabel: 'p', color: '#3F567F' }), 'hub-pvals', `${pvals.length} p-values read from the abstracts.`) : null,
      years.length ? figBox(V.histogram(years, { title: 'Publication years', xlabel: 'year', color: '#D174D2' }), 'hub-years', '') : null);
    const descr = sS ? h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Measure'), h('th', { class: 'num' }, 'k'), h('th', { class: 'num' }, 'Mean'), h('th', { class: 'num' }, 'Median'), h('th', { class: 'num' }, 'Min'), h('th', { class: 'num' }, 'Max'), h('th', { class: 'num' }, 'SD'))),
      h('tbody', {}, h('tr', {}, h('td', {}, 'Sample size (n)'), h('td', { class: 'num' }, sS.n), h('td', { class: 'num' }, K.fmt(sS.mean, 0)), h('td', { class: 'num' }, K.fmt(sS.med, 0)), h('td', { class: 'num' }, K.fmt(sS.min, 0)), h('td', { class: 'num' }, K.fmt(sS.max, 0)), h('td', { class: 'num' }, K.fmt(sS.sd, 0))))) : null;
    return h('div', {}, h('p', { class: 'meta' }, 'The spread of what the selected studies report — sample sizes, p-values and years read from the abstracts, and the direction of each study’s effect. Read from text, so they cover only the studies that state them.'),
      withEff.length ? h('div', { class: 'chips' }, h('span', { class: 'chip ok' }, `effect reduced / protective: ${dir.reduction}`), h('span', { class: 'chip' }, `effect increased: ${dir.increase}`), h('span', { class: 'chip warn' }, `CI crosses no-effect: ${dir.null}`)) : null,
      descr, figs);
  }

  async function panelTalk(host) {
    const { talkPanel } = await import('./talk.js');
    const srcs = rows.filter(r => r.s.abstract).slice(0, 12).map(r => ({ title: r.s.title, journal: r.s.journal, year: r.s.year, doi: r.s.doi, text: (r.s.abstract || '').slice(0, 1800) }));
    const summary = (autoSummary ? autoSummary + '\n\n' : '') + 'Combined analysis summary across the selected studies:\n' + (withEff.length ? withEff.slice(0, 12).map(r => `- ${(r.s.title || '').slice(0, 60)}: ${r.best.measure} = ${K.fmt(r.best.est)} (95% CI ${K.fmt(r.best.lo)}–${K.fmt(r.best.hi)})`).join('\n') : '- No effect-with-CI found in these abstracts.');
    host.replaceChildren(talkPanel({ mode: 'review', key: 'hubstats:' + srcs.map(s => s.doi || s.title).join('|').slice(0, 200),
      sources: srcs.length ? srcs : [{ title: 'Combined analysis', text: summary }],
      title: 'Talk to the combined analysis', intro: 'Ask about the pooled numbers and the spread across these studies. The assistant answers only from these abstracts and the computed summary. Check every number against the papers.',
      starters: ['Summarise what these studies show, like a systematic reviewer.', 'Which studies are the strongest and weakest, and why?', 'Is the pooled effect consistent across studies, or is there a lot of heterogeneity?', 'What are the main gaps and risks of bias here?'] }));
  }

  // ---- Explore variables: pick an independent (group-by) and a dependent (measure) variable; pivot, chart, sparkline,
  // an evidence map and a plain-language read — all from the studies' own reported values.
  const IVS = [['design', 'Study design'], ['year', 'Publication year'], ['journal', 'Journal'], ['source', 'Database / source'], ['peer', 'Peer-reviewed / preprint'], ['direction', 'Effect direction']];
  const DVS = [['count', 'Number of studies'], ['sample', 'Sample size (n)'], ['effect', 'Reported effect estimate'], ['year', 'Publication year'], ['cites', 'Citations'], ['pval', 'Reported p-value (lowest)']];
  const AGGS = [['mean', 'Mean'], ['median', 'Median'], ['sum', 'Sum'], ['min', 'Min'], ['max', 'Max']];
  const EV_TIERS = [['Systematic review / meta-analysis', /meta-?analysis|systematic/i], ['Randomised controlled trial', /random/i], ['Clinical trial', /trial/i], ['Observational study', /observational|cohort|case.?control|cross.?section|registry/i], ['Guideline', /guideline|consensus/i], ['Review', /review/i], ['Case report', /case report|case series/i]];
  function evidenceMap(frows) {
    const counts = new Map([...EV_TIERS.map(t => [t[0], 0]), ['Preprint', 0], ['Other', 0]]);
    for (const r of frows) {
      if (r.s.preprint) { counts.set('Preprint', counts.get('Preprint') + 1); continue; }
      const d = r.s.design || ''; let placed = false;
      for (const [name, re] of EV_TIERS) { if (re.test(d)) { counts.set(name, counts.get(name) + 1); placed = true; break; } }
      if (!placed) counts.set('Other', counts.get('Other') + 1);
    }
    const shown = [...counts].filter(([, n]) => n); const max = Math.max(1, ...shown.map(([, n]) => n));
    if (!shown.length) return h('p', { class: 'meta' }, 'No studies to map.');
    return h('div', { class: 'evmap' }, ...shown.map(([name, n], i) => h('div', { class: 'evtier', style: `--rank:${i}` },
      h('span', { class: 'evname' }, name), h('span', { class: 'evbarwrap' }, h('span', { class: 'evbar', style: `width:${Math.round(n / max * 100)}%` })), h('span', { class: 'evn' }, String(n)))));
  }
  function practical(frows) {
    const n = frows.length;
    const samples = frows.map(r => parseSampleN(r.text)).filter(x => x && x >= 3);
    const years = frows.map(r => +r.s.year).filter(Boolean);
    const we = frows.filter(r => r.best); const crosses = we.filter(r => K.spansNull(r.best.lo, r.best.hi, r.best.log ? 1 : 0)).length;
    const dcs = designCountsOf(frows);
    const tierPresent = EV_TIERS.find(([, re]) => frows.some(r => !r.s.preprint && re.test(r.s.design || '')));
    const bullets = [];
    bullets.push(`${n} stud${n === 1 ? 'y' : 'ies'} in this selection${years.length ? `, published ${Math.min(...years)}–${Math.max(...years)}` : ''}.`);
    if (dcs.length) bullets.push(`Designs: ${dcs.slice(0, 4).map(([d, c]) => `${d} (${c})`).join(', ')}${dcs.length > 4 ? ', …' : ''}.`);
    if (samples.length) bullets.push(`Sample size: median ${K.fmt(median(samples), 0)} (range ${K.fmt(Math.min(...samples), 0)}–${K.fmt(Math.max(...samples), 0)}) across the ${samples.length} studies that state n.`);
    if (we.length) bullets.push(`${we.length} report an effect with a confidence interval; ${crosses} of those cross the no-effect line.`);
    const practice = [`Strongest evidence tier present: ${tierPresent ? tierPresent[0] : (frows.some(r => r.s.preprint) ? 'Preprints only' : 'Other / unclassified')}.`];
    const caveats = [];
    if (samples.length && samples.filter(x => x < 100).length / samples.length > 0.5) caveats.push('many samples are small (under 100)');
    if (we.length && crosses / we.length > 0.4) caveats.push('a large share of effects are not statistically clear (CIs cross no effect)');
    const preN = frows.filter(r => r.s.preprint).length; if (preN) caveats.push(`${preN} ${preN === 1 ? 'is a preprint' : 'are preprints'} (not yet peer reviewed)`);
    if (new Set(we.map(r => r.best.measure)).size > 1) caveats.push('effect measures differ between studies, so compare and pool with care');
    if (caveats.length) practice.push(`Before acting on this: ${caveats.join('; ')}.`);
    return h('div', {}, h('ul', { class: 'labdisc' }, ...bullets.map(b => h('li', {}, b))),
      h('div', { class: 'note' }, h('b', {}, 'For practical implementation: '), practice.join(' ')),
      h('p', { class: 'meta' }, 'A descriptive summary from the selection’s own data — not a clinical recommendation or the authors’ conclusions.'));
  }
  function panelExplore() {
    let iv = localStorage.getItem('evd:labIV') || 'design', dv = localStorage.getItem('evd:labDV') || 'count', agg = localStorage.getItem('evd:labAgg') || 'mean';
    let fDesign = '', fYearFrom = '', fPre = false;
    const ivVal = r => { const s = r.s;
      if (iv === 'design') return s.design || 'Unknown design';
      if (iv === 'year') return s.year ? String(s.year) : 'Unknown year';
      if (iv === 'journal') return (s.journal || 'Unknown').slice(0, 40);
      if (iv === 'source') return (Array.isArray(s.dbs) && s.dbs[0]) || s.source || 'Unknown';
      if (iv === 'peer') return s.preprint ? 'Preprint' : 'Peer-reviewed';
      if (iv === 'direction') { const e = r.best; if (!e) return 'No effect reported'; if (K.spansNull(e.lo, e.hi, e.log ? 1 : 0)) return 'Crosses no-effect'; return ((e.log && e.est < 1) || (!e.log && e.est < 0)) ? 'Reduction / protective' : 'Increase'; }
      return 'All'; };
    const dvVal = r => { const s = r.s;
      if (dv === 'count') return 1;
      if (dv === 'sample') return parseSampleN(r.text);
      if (dv === 'effect') return r.best ? r.best.est : null;
      if (dv === 'year') return +s.year || null;
      if (dv === 'cites') { const c = s.citedBy ?? s.cites; return Number.isFinite(+c) ? +c : null; }
      if (dv === 'pval') { const ps = parsePvals(r.text); return ps.length ? Math.min(...ps) : null; }
      return null; };
    const aggregate = arr => { const a = arr.filter(Number.isFinite); if (!a.length) return null;
      if (agg === 'sum') return a.reduce((x, y) => x + y, 0); if (agg === 'min') return Math.min(...a); if (agg === 'max') return Math.max(...a);
      if (agg === 'median') return median(a); return a.reduce((x, y) => x + y, 0) / a.length; };
    const out = h('div', {});
    const draw = () => {
      const frows = rows.filter(r => (!fDesign || r.s.design === fDesign) && (!fYearFrom || (+r.s.year || 0) >= +fYearFrom) && !(fPre && r.s.preprint));
      const groups = new Map();
      for (const r of frows) { const g = ivVal(r); if (!groups.has(g)) groups.set(g, { n: 0, vals: [], years: [] }); const G = groups.get(g); G.n++; const v = dvVal(r); if (Number.isFinite(v)) G.vals.push(v); if (+r.s.year) G.years.push(+r.s.year); }
      let entries = [...groups.entries()].map(([g, G]) => ({ g, n: G.n, value: dv === 'count' ? G.n : aggregate(G.vals), years: G.years }));
      entries = iv === 'year' ? entries.sort((a, b) => (+a.g || 0) - (+b.g || 0)) : entries.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
      const dvLabel = (DVS.find(d => d[0] === dv) || [])[1], dvIsCount = dv === 'count';
      const measureCol = dvIsCount ? 'Studies' : `${(AGGS.find(a => a[0] === agg) || [])[1]} ${dvLabel.toLowerCase()}`;
      const ivLabel = (IVS.find(i => i[0] === iv) || [])[1];
      const yearsAll = [...new Set(frows.map(r => +r.s.year).filter(Boolean))].sort();
      const table = h('table', { class: 'stattable pivot' }, h('thead', {}, h('tr', {}, h('th', {}, ivLabel), h('th', { class: 'num' }, 'Studies'), dvIsCount ? null : h('th', { class: 'num' }, measureCol), h('th', {}, 'Trend by year'))),
        h('tbody', {}, ...(entries.length ? entries.map(e => { const counts = yearsAll.map(y => e.years.filter(yy => yy === y).length);
          return h('tr', {}, h('td', {}, e.g), h('td', { class: 'num' }, e.n), dvIsCount ? null : h('td', { class: 'num' }, e.value == null ? '—' : K.fmt(e.value, Math.abs(e.value) < 10 ? 2 : 0)),
            h('td', {}, counts.some(c => c) && counts.length > 1 ? V.sparkline(counts) : h('span', { class: 'meta' }, '—'))); }) : [h('tr', {}, h('td', { colspan: 4 }, h('span', { class: 'meta' }, 'No studies match the filters.')))])));
      const chartRows = entries.filter(e => e.value != null).map(e => ({ label: e.g, value: e.value }));
      let chart = null;
      if (iv === 'year' && chartRows.length >= 2) chart = figBox(V.lineChart(chartRows.map(e => ({ x: +e.label, y: e.value })), { title: `${measureCol} by year`, xlabel: 'year' }), 'lab-explore-line', 'Recommended: a line chart for a measure over time.');
      else if (chartRows.length) chart = figBox(V.barChart(chartRows, { title: `${measureCol} by ${ivLabel.toLowerCase()}` }), 'lab-explore-bar', 'Recommended: a bar chart to compare a measure across categories.');
      out.replaceChildren(controls, table, chart,
        h('h4', { class: 'labh4' }, 'Evidence map'), h('p', { class: 'meta' }, 'The selection placed on the usual evidence hierarchy (by each study’s reported design).'), evidenceMap(frows),
        h('h4', { class: 'labh4' }, 'What this selection shows, and for practice'), practical(frows));
    };
    const sel = (opts, cur, on) => { const s = h('select', { class: 'btn small ghost' }, ...opts.map(o => h('option', { value: o[0], selected: o[0] === cur }, o[1]))); s.addEventListener('change', () => on(s.value)); return s; };
    const aggWrap = h('label', { class: 'labvar', hidden: dv === 'count' }, h('span', { class: 'meta' }, 'Aggregate'), sel(AGGS, agg, v => { agg = v; localStorage.setItem('evd:labAgg', v); draw(); }));
    const dvSel = sel(DVS, dv, v => { dv = v; localStorage.setItem('evd:labDV', v); aggWrap.hidden = v === 'count'; draw(); });
    const fDesignSel = h('select', { class: 'btn small ghost' }, h('option', { value: '' }, 'All designs'), ...[...new Set(rows.map(r => r.s.design).filter(Boolean))].map(d => h('option', { value: d }, d)));
    fDesignSel.addEventListener('change', () => { fDesign = fDesignSel.value; draw(); });
    const fYearSel = h('select', { class: 'btn small ghost' }, h('option', { value: '' }, 'Any year'), ...[...new Set(rows.map(r => +r.s.year).filter(Boolean))].sort((a, b) => b - a).map(y => h('option', { value: y }, `${y}+`)));
    fYearSel.addEventListener('change', () => { fYearFrom = fYearSel.value; draw(); });
    const preCb = h('input', { type: 'checkbox' }); preCb.addEventListener('change', () => { fPre = preCb.checked; draw(); });
    const controls = h('div', { class: 'labvars' },
      h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Independent variable (group by)'), sel(IVS, iv, v => { iv = v; localStorage.setItem('evd:labIV', v); draw(); })),
      h('label', { class: 'labvar' }, h('span', { class: 'meta' }, 'Dependent variable (measure)'), dvSel), aggWrap,
      h('span', { class: 'labvarsep' }, 'Filters'), fDesignSel, fYearSel, h('label', { class: 'row tiny' }, preCb, ' Hide preprints'));
    draw();
    return h('div', {}, h('p', { class: 'meta' }, 'Pull any two variables together: choose what to group by (independent) and what to measure (dependent), then read the pivot table, a recommended chart, per-group year sparklines, an evidence map and a plain-language summary. Every value is read from the studies themselves — nothing is invented.'), out);
  }

  function render() {
    if (tab === 'across') body.replaceChildren(panelAcross());
    else if (tab === 'explore') body.replaceChildren(panelExplore());
    else if (tab === 'meta') body.replaceChildren(panelMeta());
    else if (tab === 'dist') body.replaceChildren(panelDist());
    else if (tab === 'talk') { body.replaceChildren(h('div', { class: 'meta' }, 'Loading…')); panelTalk(body); }
  }
  drawTabs(); render();
  return h('div', { class: 'card statlab' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Combined statistical workbench'),
      h('div', { class: 'row lab-headtools' }, h('button', { class: 'btn small', type: 'button', title: 'Search for related studies, pool their reported effects and interpret the result', onclick: e => { tab = 'meta'; drawTabs(); render(); e.currentTarget.closest('.statlab')?.querySelector('.lab-body')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 'Auto meta-analysis'), confSeg)),
    h('p', { class: 'labnote' }, `Across the ${studies.length} selected studies. Every figure is each study’s own reported number (or one you enter), combined with named, standard formulas — nothing is invented. Edit any value to recompute. A tool for appraisal, not medical advice or the authors’ conclusions.`),
    seg, body);
}
