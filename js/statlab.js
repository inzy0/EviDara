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
import { appraisal, sections, keyFinding } from './study.js';
import { studyDesign, reuse, checks as verifyChecks } from './verify.js';
import { evidaraScore, scoreStars } from './score.js';

const CONF = [[0.90, '90%'], [0.95, '95%'], [0.99, '99%']];
const numIn = (v, on, w = 80) => { const i = h('input', { type: 'number', step: 'any', value: v ?? '', style: `width:${w}px`, inputmode: 'decimal' }); i.addEventListener('input', on); return i; };
const dl = (cv, name) => { const u = cv.toDataURL('image/png'); const a = h('a', { href: u, download: `evidara-${name}.png` }); document.body.append(a); a.click(); a.remove(); };
function figBox(cv, name, caption) {
  return h('figure', { class: 'statfig' }, cv, h('figcaption', {}, h('span', { class: 'meta' }, caption || ''), h('button', { class: 'linkbtn', type: 'button', onclick: () => dl(cv, name) }, '⬇ PNG')));
}
const pill = (p, nullSpanned) => h('span', { class: 'chip ' + (nullSpanned ? 'warn' : p < 0.05 ? 'ok' : '') }, 'p ' + K.fmtP(p));
// A results table of computed measures. items = [{name, r:{est,lo,hi,p?}, log?, nullVal, method, unit?}]
function resultsTable(items, conf) {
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

export function analysisLab(a, full) {
  const text = X.articleText(a, full);
  const data = X.extractAll(text);
  const design = studyDesign(a);
  let conf = Number(localStorage.getItem('evd:statConf')) || 0.95;
  const body = h('div', { class: 'lab-body' });
  const TABS = [['found', 'Reported effects'], ['bin', '2×2 table'], ['means', 'Two means'], ['prop', 'Proportion'], ['corr', 'Correlation'], ['meta', 'Meta-analysis'], ['similar', 'Similar studies'], ['custom', 'Customised analysis'], ['report', 'Appraisal & discussion'], ['talk', 'Talk to the analysis']];
  let tab = 'found';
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
    const intro = h('p', { class: 'meta' }, 'Binary outcome (event yes/no) in two groups. Pre-filled from the first two “x / n” counts in the paper; edit them, or type your own, to get RR, OR, risk difference, NNT and χ² with confidence intervals.');
    draw();
    return out;
  }

  // ---- panel: two means ----
  function panelMeans() {
    const m = data.means;
    let g1 = { mean: m[0]?.mean ?? 10, sd: m[0]?.sd ?? 2, n: 30 }, g2 = { mean: m[1]?.mean ?? 8, sd: m[1]?.sd ?? 2.5, n: 30 }, lab = ['Group 1', 'Group 2'];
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
    const intro = h('p', { class: 'meta' }, 'Compare two groups on a continuous outcome. Pre-filled from “mean ± SD” values in the paper (sample sizes default to 30 — set the real n). Gives the mean difference, Cohen’s d, Hedges’ g and a t-test.');
    draw();
    return out;
  }

  function panelProp() {
    const c = data.counts; let ev = c[0]?.ev ?? 40, n = c[0]?.n ?? 200; const out = h('div', {});
    const draw = () => { const r = K.proportion(ev, n, conf);
      out.replaceChildren(h('p', { class: 'meta' }, 'A single proportion with a Wilson score interval (reliable for small samples and extreme proportions).'),
        h('div', { class: 'row' }, h('label', { class: 'f' }, 'Events', numIn(ev, e => { ev = +e.target.value; draw(); }, 90)), h('label', { class: 'f' }, 'Total', numIn(n, e => { n = +e.target.value; draw(); }, 90))),
        r.ok ? resultsTable([{ name: 'Proportion', r: { est: r.est, lo: r.lo, hi: r.hi, p: NaN }, nullVal: NaN, method: r.method, d: 3 }], conf) : h('p', { class: 'warn' }, r.error),
        r.ok ? h('p', { class: 'meta' }, `${r.ev} of ${r.n} = ${(r.p * 100).toFixed(1)}% (${Math.round(conf * 100)}% CI ${(r.lo * 100).toFixed(1)}%–${(r.hi * 100).toFixed(1)}%).`) : null); };
    draw(); return out;
  }

  function panelCorr() {
    const cc = data.correlations; let r0 = cc[0]?.r ?? 0.3, n = cc[0]?.n || 50; const out = h('div', {});
    const draw = () => { const r = K.correlation(r0, n, conf);
      out.replaceChildren(h('p', { class: 'meta' }, 'A correlation coefficient with a Fisher-z confidence interval and a t-test.'),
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
    const summary = `Evidara analysis summary for this study:\n` +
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
      const self = { id: a.doi || a.pmcid || a.id, title: a.title, abstract: text, journal: a.journal, year: a.year, doi: a.doi, design, preprint: a.source === 'PPR', source: a.source, dbs: [a.source === 'PPR' ? 'Preprint' : (a.source || 'Europe PMC')], citedBy: a.citedBy };
      let set = [self];
      try {
        const { relatedPapers, getArticle } = await import('./api.js');
        const rel = a.doi ? await relatedPapers(a.doi) : [];
        const arts = await Promise.all(rel.slice(0, 8).map(async w => {
          try { const key = w.pmcid || (w.pmid ? 'MED:' + w.pmid : (w.doi || '')); const art = key ? await getArticle(key) : null;
            if (art) return { id: key, title: art.title, abstract: X.articleText(art, null), journal: art.journal, year: art.year, doi: art.doi, design: studyDesign(art), preprint: art.source === 'PPR', source: art.source, citedBy: art.citedBy };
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

  function render(metaSeed) {
    if (tab === 'found') body.replaceChildren(panelFound());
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
  drawTabs(); render();
  return h('div', { class: 'card statlab' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Analysis & statistics'), confSeg),
    h('p', { class: 'labnote' }, 'Everything here is computed from numbers this paper reports (or that you enter) with named, standard formulas — nothing is invented. Edit any value to recompute and redraw. Results are a tool for appraisal, not medical advice or the authors’ conclusions.'),
    seg, body);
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

  function panelMeta() {
    let data = bestRows().filter(r => [r.est, r.lo, r.hi].every(Number.isFinite) && r.lo <= r.hi);
    if (data.length < 2) return h('p', { class: 'meta' }, 'Fewer than two studies here report a comparable effect with a confidence interval, so there is nothing to pool. Add studies to the selection, or enter effects in an individual study’s workbench.');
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
    draw(); return out;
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
    const summary = 'Combined analysis summary across the selected studies:\n' + (withEff.length ? withEff.slice(0, 12).map(r => `- ${(r.s.title || '').slice(0, 60)}: ${r.best.measure} = ${K.fmt(r.best.est)} (95% CI ${K.fmt(r.best.lo)}–${K.fmt(r.best.hi)})`).join('\n') : '- No effect-with-CI found in these abstracts.');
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
    h('div', { class: 'rhead' }, h('h3', {}, 'Combined statistical workbench'), confSeg),
    h('p', { class: 'labnote' }, `Across the ${studies.length} selected studies. Every figure is each study’s own reported number (or one you enter), combined with named, standard formulas — nothing is invented. Edit any value to recompute. A tool for appraisal, not medical advice or the authors’ conclusions.`),
    seg, body);
}
