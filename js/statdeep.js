// Deep statistics engine for the Analysis tab. Pure functions, no DOM.
// - pullStudy(): gathers every reported record a study holds: text, tables (as grids), chart data from figures,
//   test statistics, p-values, sample sizes, psychometric / diagnostic indices.
// - analyseTable(): reads a table's layout (group means, counts, correlation matrix, effect + CI, numbers) and
//   computes what that layout supports.
// - Advanced tools: p-value consistency re-check (statcheck-style), effect sizes from test statistics, power and
//   sample size, GRIM, E-value, fragility index, approximate Bayes factor.
// Hard rule, same as statextract: only numbers the study reports are lifted, each with the text it came from;
// everything else is computed from them with a named formula. Nothing is guessed.
import * as K from './statkit.js';
import * as X from './statextract.js';

const NUM = '-?\\d+(?:\\.\\d+)?';
const n_ = s => { const v = parseFloat(String(s).replace(/[,\s]/g, '').replace(/^\./, '0.').replace(/^-\./, '-0.')); return Number.isFinite(v) ? v : NaN; };
const dec = s => { const m = String(s).match(/\.(\d+)/); return m ? m[1].length : 0; };
const clean = s => String(s ?? '').replace(/\u2212/g, '-').replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u2009\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- extra distributions ----------
// Upper-tail p for F(d1, d2).
export const pFromF = (F, d1, d2) => (!(F > 0) || !(d1 > 0) || !(d2 > 0)) ? NaN : K.ibeta(d2 / (d2 + d1 * F), d2 / 2, d1 / 2);
// Fisher's exact test (two-sided, sum of tables no more likely than the observed one).
export function fisherExact(a, b, c, d) {
  const r1 = a + b, r2 = c + d, c1 = a + c, n = r1 + r2;
  const lf = k => K.gammaln(k + 1);
  const lp = x => lf(r1) + lf(r2) + lf(c1) + lf(n - c1) - lf(n) - lf(x) - lf(r1 - x) - lf(c1 - x) - lf(r2 - c1 + x);
  const lo = Math.max(0, c1 - r2), hi = Math.min(r1, c1), obs = lp(a);
  let p = 0; for (let x = lo; x <= hi; x++) { const v = lp(x); if (v <= obs + 1e-7) p += Math.exp(v); }
  return Math.min(1, p);
}

// ---------- table cells ----------
// One cell -> {k:'msd'|'cnt'|'med'|'eci'|'p'|'num'|'txt', ...}. `hint` is the column header + row label, which
// settles "12 (4.5)": a mean (SD) or a count (%).
export function parseCell(raw, hint = '') {
  const s = clean(raw); if (!s || /^[-–—.]+$|^n\/?a$|^ns$/i.test(s)) return { k: 'txt', s };
  const H = hint.toLowerCase();
  let m;
  if ((m = s.match(new RegExp(`^(${NUM})\\s*(?:±|\uFFFD|\\+\\/-|\\+-)\\s*(\\d+(?:\\.\\d+)?)`)))) return { k: 'msd', mean: n_(m[1]), sd: n_(m[2]), s };
  if ((m = s.match(/^p?\s*([<>≤≥=])\s*(0?\.\d+|1(?:\.0+)?)\s*\**$/i))) return { k: 'p', p: n_(m[2]), op: m[1], s };
  if ((m = s.match(new RegExp(`^(${NUM})\\s*[\\[(]\\s*(${NUM})\\s*(?:to|[–—-]|,)\\s*(${NUM})\\s*[\\])]\\s*\\**$`)))) {
    const est = n_(m[1]), lo = n_(m[2]), hi = n_(m[3]);
    if (/median|iqr|range|q1|quartile/.test(H)) return { k: 'med', med: est, lo, hi, s };
    if (lo <= est && est <= hi) return { k: 'eci', est, lo, hi, s };
    return { k: 'med', med: est, lo, hi, s };
  }
  if ((m = s.match(new RegExp(`^(${NUM})\\s*\\(\\s*(${NUM})\\s*(%?)\\s*\\)\\s*\\**$`)))) {
    const a = n_(m[1]), b = n_(m[2]);
    const pct = m[3] === '%' || /%|n \(|no\.|number|frequency|count/.test(H);
    const msdHint = /mean|sd|s\.d|standard deviation|±/.test(H);
    if (pct && !msdHint) return { k: 'cnt', n: a, pct: b, s };
    if (msdHint) return { k: 'msd', mean: a, sd: b, s };
    return Number.isInteger(a) && !m[1].includes('.') && b <= 100 ? { k: 'cnt', n: a, pct: b, s } : { k: 'msd', mean: a, sd: b, s };
  }
  if ((m = s.match(new RegExp(`^(${NUM})\\s*(%?)\\s*[*†‡a-d]{0,3}$`)))) return { k: 'num', v: n_(m[1]), pct: m[2] === '%', s, sig: /\*/.test(s) };
  return { k: 'txt', s };
}

// A table as a grid of strings, from Europe PMC's {head, rows} (cells {t, cs}) or from plain string rows.
export function gridFromCells(head = [], rows = []) {
  const expand = r => r.flatMap(c => { const t = typeof c === 'string' ? c : (c?.t ?? ''); const cs = Math.min(12, c?.cs || 1); return [t, ...Array(cs - 1).fill('')]; });
  return { head: head.map(expand), body: rows.map(expand) };
}

const ROLE_N = /\(?\s*n\s*=\s*(\d[\d,]*)\s*\)?/i;
// Group size stated in a header ("Experimental (n = 25)").
const headerN = h => { const m = String(h || '').match(ROLE_N); return m ? n_(m[1]) : NaN; };

// Read a table's layout and compute what it supports. Returns {kind, ..., note}.
export function analyseTable(t, { studyN = NaN, conf = 0.95 } = {}) {
  let head = (t.head || []).filter(r => r.some(x => clean(x)));
  let body = (t.body || []).filter(r => r.some(x => clean(x)));
  // no thead: treat a leading row of mostly text as the header
  // a matrix whose header row is just 1, 2, 3 …
  if (!head.length && body.length > 2 && body[0].slice(1).every((x, i) => clean(x) === String(i + 1))) { head = [body[0]]; body = body.slice(1); }
  if (!head.length && body.length > 1) { const first = body[0]; const txt = first.filter(x => parseCell(x).k === 'txt').length; if (txt >= Math.ceil(first.length * 0.6)) { head = [first]; body = body.slice(1); } }
  const width = Math.max(0, ...head.map(r => r.length), ...body.map(r => r.length));
  const colName = j => head.map(r => clean(r[j] || '')).filter(Boolean).join(' · ') || (j === 0 ? '' : `Column ${j + 1}`);
  const names = Array.from({ length: width }, (_, j) => colName(j));
  const cells = body.map(r => Array.from({ length: width }, (_, j) => parseCell(r[j] || '', names[j] + ' ' + (r[0] || ''))));
  const labels = body.map(r => clean(r[0] || ''));
  const kindCount = (j, k) => cells.filter(r => r[j]?.k === k).length;
  const dataRows = cells.length || 1;
  const colsOf = k => names.map((_, j) => j).filter(j => j > 0 && kindCount(j, k) >= Math.max(1, Math.ceil(dataRows * 0.4)));
  const pCol = names.findIndex((nm, j) => j > 0 && (/^p\b|p[- ]?value|sig/i.test(nm) || kindCount(j, 'p') >= Math.ceil(dataRows * 0.4)));
  const base = { names, labels, cells, width, rows: body.length, pCol };

  const msd = colsOf('msd'), cnt = colsOf('cnt'), eci = colsOf('eci'), num = colsOf('num');
  // Two or more group columns of mean (SD): compare the first two groups row by row.
  if (msd.length >= 2) {
    const [a, b] = msd; const nA = headerN(names[a]), nB = headerN(names[b]);
    const comps = cells.map((r, i) => {
      const x = r[a], y = r[b]; if (x?.k !== 'msd' || y?.k !== 'msd') return null;
      const nn1 = Number.isFinite(nA) ? nA : (Number.isFinite(studyN) ? Math.floor(studyN / 2) : NaN), nn2 = Number.isFinite(nB) ? nB : (Number.isFinite(studyN) ? Math.ceil(studyN / 2) : NaN);
      const res = K.twoMeans({ mean: x.mean, sd: x.sd, n: nn1 }, { mean: y.mean, sd: y.sd, n: nn2 }, conf);
      const rep = pCol > 0 ? r[pCol] : null;
      return { label: labels[i] || `Row ${i + 1}`, g1: { ...x, n: nn1 }, g2: { ...y, n: nn2 }, res, reportedP: rep?.k === 'p' ? rep : rep?.k === 'num' && rep.v <= 1 ? { p: rep.v, op: '=', s: rep.s } : null };
    }).filter(Boolean);
    return { ...base, kind: 'groupMeans', groups: [names[a], names[b]], nKnown: Number.isFinite(nA) && Number.isFinite(nB), nSource: Number.isFinite(nA) && Number.isFinite(nB) ? 'column headers' : Number.isFinite(studyN) ? `study total n = ${studyN}, split evenly (set the real group sizes)` : 'not stated', comps, extraGroups: msd.length - 2 };
  }
  // Two or more group columns of n (%): compare proportions row by row.
  if (cnt.length >= 2) {
    const [a, b] = cnt; const nA = headerN(names[a]), nB = headerN(names[b]);
    const comps = cells.map((r, i) => {
      const x = r[a], y = r[b]; if (x?.k !== 'cnt' || y?.k !== 'cnt') return null;
      const t1 = Number.isFinite(nA) ? nA : (x.pct > 0 ? Math.round(x.n / (x.pct / 100)) : NaN), t2 = Number.isFinite(nB) ? nB : (y.pct > 0 ? Math.round(y.n / (y.pct / 100)) : NaN);
      const res = Number.isFinite(t1) && Number.isFinite(t2) ? K.twoByTwo({ ev: x.n, n: t1 }, { ev: y.n, n: t2 }, conf) : { ok: false, error: 'Group totals not stated' };
      return { label: labels[i] || `Row ${i + 1}`, a: { ev: x.n, n: t1, pct: x.pct }, b: { ev: y.n, n: t2, pct: y.pct }, res, fisher: res.ok ? fisherExact(x.n, t1 - x.n, y.n, t2 - y.n) : NaN };
    }).filter(Boolean);
    return { ...base, kind: 'groupCounts', groups: [names[a], names[b]], comps };
  }
  // Effect + CI per row: a forest plot.
  if (eci.length >= 1) {
    const j = eci[0]; const isRatio = /\b(or|rr|hr|irr|odds|risk ratio|hazard)\b/i.test(names[j]);
    const rows = cells.map((r, i) => r[j]?.k === 'eci' ? { label: labels[i] || `Row ${i + 1}`, est: r[j].est, lo: r[j].lo, hi: r[j].hi, log: isRatio && r[j].lo > 0 } : null).filter(Boolean);
    return { ...base, kind: 'effects', measure: names[j], rows };
  }
  // A correlation matrix: square, values in [-1, 1], a diagonal of 1 / — / blank.
  if (num.length >= 2 && cells.length >= 2) {
    const vals = cells.flatMap(r => r.filter(c => c?.k === 'num').map(c => c.v));
    const inUnit = vals.length && vals.every(v => Math.abs(v) <= 1);
    const looksSquare = Math.abs((width - 1) - cells.length) <= 1;
    if (inUnit && looksSquare && /\br\b|correl|1\.|matrix/i.test(names.join(' ') + labels.join(' ') + (t.caption || '')) ) {
      const pairs = [];
      cells.forEach((r, i) => r.forEach((c, j) => { if (j > 0 && c?.k === 'num' && Math.abs(c.v) < 1 && i !== j - 1) { const a = labels[i] || `Var ${i + 1}`, nm = names[j] || '', b = /^\d+\.?$/.test(nm) && labels[+nm.replace('.', '') - 1] ? labels[+nm.replace('.', '') - 1] : (nm || `Var ${j}`); if (!pairs.some(p => (p.a === b && p.b === a) && p.r === c.v)) pairs.push({ a, b, r: c.v, sig: c.sig }); } }));
      return { ...base, kind: 'corrMatrix', pairs };
    }
  }
  // Plain numeric columns: descriptives per column, chart per column.
  const numCols = names.map((_, j) => j).filter(j => j > 0 && cells.filter(r => ['num', 'msd', 'cnt'].includes(r[j]?.k)).length >= Math.max(2, Math.ceil(dataRows * 0.5)));
  if (numCols.length) {
    const cols = numCols.map(j => {
      const series = cells.map((r, i) => { const c = r[j]; const v = c?.k === 'num' ? c.v : c?.k === 'msd' ? c.mean : c?.k === 'cnt' ? c.n : NaN; return { label: labels[i] || `Row ${i + 1}`, value: v, sd: c?.k === 'msd' ? c.sd : undefined, pct: c?.k === 'cnt' ? c.pct : undefined }; }).filter(x => Number.isFinite(x.value));
      return { j, name: names[j], series, desc: describe(series.map(x => x.value)), kind: kindCount(j, 'msd') ? 'msd' : kindCount(j, 'cnt') ? 'cnt' : 'num' };
    });
    // separate "Mean" and "SD" columns: a CI for each row's mean, using the study's sample size
    const mj = names.findIndex((nm, j) => j > 0 && /^mean\b|\bmean$/i.test(nm.trim())), sj = names.findIndex((nm, j) => j > 0 && /^(sd|s\.d\.?|std\.? dev|standard deviation)\b/i.test(nm.trim()));
    let meanCI = null;
    if (mj > 0 && sj > 0) {
      const z = Number.isFinite(studyN) && studyN > 1 ? K.zCrit(conf) : NaN;
      meanCI = cells.map((r, i) => { const m = r[mj]?.v, sd = r[sj]?.v; if (!Number.isFinite(m) || !Number.isFinite(sd)) return null; const se = Number.isFinite(studyN) ? sd / Math.sqrt(studyN) : NaN; return { label: labels[i] || `Row ${i + 1}`, mean: m, sd, se, lo: m - z * se, hi: m + z * se, cv: m ? sd / Math.abs(m) : NaN }; }).filter(Boolean);
    }
    return { ...base, kind: 'numeric', cols, meanCI, n: studyN };
  }
  return { ...base, kind: 'text' };
}

// Descriptive statistics for a list of numbers.
export function describe(v) {
  const a = v.filter(Number.isFinite).slice().sort((x, y) => x - y); const n = a.length;
  if (!n) return { n: 0 };
  const mean = a.reduce((s, x) => s + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)) : 0;
  const q = p => { const i = (n - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };
  return { n, mean, sd, median: q(0.5), q1: q(0.25), q3: q(0.75), min: a[0], max: a[n - 1], cv: mean ? sd / Math.abs(mean) : NaN };
}

// ---------- test statistics reported in text: re-check the p-value (statcheck-style) ----------
// Returns [{type, df, stat, reportedP:{op,p}, p (recomputed), status, raw, effect}]
export function extractTests(text) {
  const t = clean(text).replace(/χ\s*²|χ\s*2|chi[- ]?square[d]?|\bX2\b/gi, 'χ2'); const out = []; let m;
  const pAfter = idx => { const w = t.slice(idx, idx + 60); const mm = w.match(/\bp\s*([<>=≤≥])\s*(0?\.\d+|1(?:\.0+)?)/i); return mm ? { op: mm[1], p: n_(mm[2]), dec: dec(mm[2]), s: mm[0] } : null; };
  const push = (o, idx, len) => { o.raw = t.slice(idx, idx + len + 50).trim(); o.reportedP = pAfter(idx + len - 2); out.push(o); };
  const RT = new RegExp(`\\bt\\s*\\(\\s*(\\d+(?:\\.\\d+)?)\\s*\\)\\s*=\\s*(${NUM})`, 'g');
  while ((m = RT.exec(t)) && out.length < 60) push({ type: 't', df: [n_(m[1])], stat: n_(m[2]), sdec: dec(m[2]) }, m.index, m[0].length);
  const RF = new RegExp(`\\bF\\s*\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*\\)\\s*=\\s*(\\d+(?:\\.\\d+)?)`, 'g');
  while ((m = RF.exec(t)) && out.length < 60) push({ type: 'F', df: [n_(m[1]), n_(m[2])], stat: n_(m[3]), sdec: dec(m[3]) }, m.index, m[0].length);
  const RC = new RegExp(`χ2\\s*\\(\\s*(\\d+)\\s*(?:,\\s*N\\s*=\\s*(\\d[\\d,]*))?\\s*\\)\\s*=\\s*(\\d+(?:\\.\\d+)?)`, 'gi');
  while ((m = RC.exec(t)) && out.length < 60) push({ type: 'χ²', df: [n_(m[1])], N: m[2] ? n_(m[2]) : NaN, stat: n_(m[3]), sdec: dec(m[3]) }, m.index, m[0].length);
  const RZ = new RegExp(`\\b[zZ]\\s*=\\s*(${NUM})`, 'g');
  while ((m = RZ.exec(t)) && out.length < 60) { const v = n_(m[1]); if (Math.abs(v) < 40) push({ type: 'z', df: [], stat: v, sdec: dec(m[1]) }, m.index, m[0].length); }
  const RR = new RegExp(`\\br\\s*\\(\\s*(\\d+)\\s*\\)\\s*=\\s*(-?0?\\.\\d+)`, 'g');
  while ((m = RR.exec(t)) && out.length < 60) push({ type: 'r', df: [n_(m[1])], stat: n_(m[2]), sdec: dec(m[2]) }, m.index, m[0].length);
  return out.map(checkTest);
}
const pOf = (type, stat, df) => type === 't' ? K.pFromT(stat, df[0]) : type === 'F' ? pFromF(stat, df[0], df[1]) : type === 'χ²' ? K.pFromChi2(stat, df[0]) : type === 'z' ? K.pFromZ(stat) : type === 'r' ? K.pFromT(stat * Math.sqrt(df[0] / (1 - stat * stat)), df[0]) : NaN;
export function checkTest(o) {
  const p = pOf(o.type, o.stat, o.df);
  // the test statistic was rounded: the true p lies between the p's of stat ± half a unit in the last place
  const h = 0.5 * 10 ** -(o.sdec || 0), a = Math.abs(o.stat);
  const pa = pOf(o.type, o.type === 'r' ? Math.sign(o.stat || 1) * Math.min(0.9999, a + h) : a + h, o.df), pb = pOf(o.type, o.type === 'r' ? Math.sign(o.stat || 1) * Math.max(0, a - h) : Math.max(0, a - h), o.df);
  const pmin = Math.min(pa, pb), pmax = Math.max(pa, pb);
  let status = 'no p reported';
  const r = o.reportedP;
  if (r && Number.isFinite(p)) {
    const rh = 0.5 * 10 ** -(r.dec || 3);
    let ok;
    if (r.op === '<' || r.op === '≤') ok = pmin < r.p + 1e-12;
    else if (r.op === '>' || r.op === '≥') ok = pmax > r.p - 1e-12;
    else ok = pmax >= r.p - rh && pmin <= r.p + rh;
    const decisionFlip = ok ? false : ((r.op === '<' || r.op === '=') && r.p <= 0.05) !== (p <= 0.05);
    status = ok ? 'consistent' : decisionFlip ? 'gross inconsistency' : 'inconsistent';
  }
  return { ...o, p, pRange: [pmin, pmax], status, effect: effectFromTest(o) };
}
// Effect sizes that follow from a test statistic alone.
export function effectFromTest(o) {
  const { type, stat, df } = o;
  if (type === 't' && df[0] > 0) { const r = Math.sqrt(stat * stat / (stat * stat + df[0])); return { d: 2 * stat / Math.sqrt(df[0]), r, label: `d ≈ ${K.fmt(2 * stat / Math.sqrt(df[0]))} (independent groups), r = ${K.fmt(r)}` }; }
  if (type === 'F' && df[0] > 0 && df[1] > 0) { const eta = (stat * df[0]) / (stat * df[0] + df[1]); const f = Math.sqrt(eta / (1 - eta)); return { eta2p: eta, f, label: `partial η² = ${K.fmt(eta, 3)} (${eta < 0.01 ? 'negligible' : eta < 0.06 ? 'small' : eta < 0.14 ? 'medium' : 'large'}), Cohen's f = ${K.fmt(f)}` }; }
  if (type === 'χ²' && Number.isFinite(o.N) && o.N > 0) { const v = Math.sqrt(stat / (o.N * Math.max(1, Math.min(df[0], 1)))); return { V: v, label: `${df[0] === 1 ? 'φ' : "Cramér's V (min dim. assumed 2)"} = ${K.fmt(v)}` }; }
  if (type === 'r') return { r: stat, label: `r² = ${K.fmt(stat * stat, 3)}` };
  return null;
}

// ---------- psychometric / reliability / diagnostic indices reported in text ----------
const BANDS = {
  alpha: v => v >= 0.9 ? 'excellent' : v >= 0.8 ? 'good' : v >= 0.7 ? 'acceptable' : v >= 0.6 ? 'questionable' : 'poor',
  icc: v => v >= 0.9 ? 'excellent' : v >= 0.75 ? 'good' : v >= 0.5 ? 'moderate' : 'poor',   // Koo & Li 2016
  kappa: v => v > 0.8 ? 'almost perfect' : v > 0.6 ? 'substantial' : v > 0.4 ? 'moderate' : v > 0.2 ? 'fair' : 'slight',   // Landis & Koch 1977
  kmo: v => v >= 0.9 ? 'marvellous' : v >= 0.8 ? 'meritorious' : v >= 0.7 ? 'middling' : v >= 0.6 ? 'mediocre' : v >= 0.5 ? 'miserable' : 'unacceptable',   // Kaiser 1974
  icvi: v => v >= 0.78 ? 'acceptable (≥ 0.78)' : 'below 0.78',
  scvi: v => v >= 0.9 ? 'excellent (≥ 0.90)' : v >= 0.8 ? 'acceptable (≥ 0.80)' : 'below 0.80',
  auc: v => v >= 0.9 ? 'excellent' : v >= 0.8 ? 'good' : v >= 0.7 ? 'fair' : v > 0.5 ? 'poor' : 'no discrimination',
  ave: v => v >= 0.5 ? 'adequate convergent validity (≥ 0.50)' : 'below 0.50',
  loading: v => v >= 0.7 ? 'strong' : v >= 0.4 ? 'acceptable (≥ 0.40)' : 'weak',
  pct: v => v >= 90 ? 'high' : v >= 80 ? 'good' : v >= 70 ? 'fair' : 'low',
};
export function extractPsychometrics(text) {
  const t = clean(text); const out = []; const seen = new Set(); let m;
  const add = (key, name, v, raw, extra = {}) => { if (!Number.isFinite(v)) return; const k = key + '|' + v; if (seen.has(k)) return; seen.add(k); const { band: bk, ...rest } = extra; out.push({ key, name, v, ...rest, band: bk === 'none' ? '' : (BANDS[bk || key]?.(v) || ''), raw: raw.trim().slice(0, 140) }); };
  const R = (re, fn) => { re.lastIndex = 0; while ((m = re.exec(t)) && out.length < 80) fn(m); };
  R(/(Cronbach'?s?\s*(?:alpha|α)|internal consistency|\bα\b|\balpha\b)[^.;]{0,50}?(?:=|of|was|:|was found to be)\s*(0?\.\d+)/gi, m => {
    const v = n_(m[2]); const ctx = t.slice(Math.max(0, m.index - 80), m.index + m[0].length + 20);
    if (v >= 0.3 && v < 1 && (/cronbach|internal consistency|reliab/i.test(ctx))) add('alpha', "Cronbach's α", v, m[0]);
  });
  R(new RegExp(`\\bICC\\s*(?:\\(\\s*[\\d,.\\s]+\\))?[^.;0-9]{0,20}(?:=|of|was|:)?\\s*(0?\\.\\d+)(?:\\s*[,;(]?\\s*(?:95\\s*%\\s*CI)?[:,]?\\s*(0?\\.\\d+)\\s*(?:to|[–—-])\\s*(0?\\.\\d+))?`, 'gi'), m => add('icc', 'ICC', n_(m[1]), m[0], m[2] ? { lo: n_(m[2]), hi: n_(m[3]) } : {}));
  R(/(?:Cohen'?s\s*)?(?:kappa|κ)\b[^.;0-9]{0,20}(?:=|of|was|:)?\s*(0?\.\d+)/gi, m => add('kappa', "Cohen's κ", n_(m[1]), m[0]));
  R(/(?:KMO|Kaiser[- ]Meyer[- ]Olkin)[^0-9]{0,60}?(0?\.\d+)/gi, m => add('kmo', 'KMO sampling adequacy', n_(m[1]), m[0]));
  R(/Bartlett'?s?[^.;]{0,70}?(?:χ2|χ²|chi[- ]?square[d]?)?\s*(?:\(\s*(\d+)\s*\))?\s*=\s*(\d+(?:\.\d+)?)[^.;]{0,30}?(p\s*[<=]\s*0?\.\d+)?/gi, m => add('bartlett', "Bartlett's test of sphericity χ²", n_(m[2]), m[0], { band: 'none', df: m[1] ? n_(m[1]) : NaN, pTxt: m[3] || '' }));
  R(/\b(S-?CVI\s*\/?\s*(?:Ave|UA)?|I-?CVI|CVI|CVR)\b[^0-9]{0,30}(0?\.\d+|1(?:\.0+)?)/gi, m => { const lab = m[1].replace(/\s+/g, ''); const key = /^S/i.test(lab) ? 'scvi' : /CVR/i.test(lab) ? 'cvr' : 'icvi'; add(key, lab.toUpperCase().replace('S-CVI/AVE', 'S-CVI/Ave'), n_(m[2]), m[0]); });
  R(/(?<![\/\w])(AVE\b|[Aa]verage variance extracted)[^0-9]{0,20}(0?\.\d+)/g, m => add('ave', 'AVE', n_(m[2]), m[0]));
  R(/composite reliability[^0-9]{0,20}(0?\.\d+)/gi, m => add('cr', 'Composite reliability', n_(m[1]), m[0], { band: 'alpha' }));
  R(/\b(AUC|area under the (?:ROC )?curve)\b[^0-9]{0,20}(0?\.\d+)/gi, m => add('auc', 'AUC', n_(m[2]), m[0]));
  R(/\b(sensitivity|specificity|PPV|NPV|positive predictive value|negative predictive value|(?:diagnostic )?accuracy)\b[^0-9%]{0,20}(\d+(?:\.\d+)?)\s*%/gi, m => add('dx:' + m[1].toLowerCase(), m[1][0].toUpperCase() + m[1].slice(1), n_(m[2]), m[0], { band: 'pct', unit: '%' }));
  R(/(?:factor )?loadings?[^.;]{0,50}?(?:from|between|ranged?(?: from)?)?\s*(0?\.\d+)\s*(?:to|and|[–—-])\s*(0?\.\d+)/gi, m => { add('loading', 'Factor loadings (lowest)', n_(m[1]), m[0]); add('loadingHi', 'Factor loadings (highest)', n_(m[2]), m[0], { band: 'loading' }); });
  R(/(\d+(?:\.\d+)?)\s*%\s*(?:of\s*(?:the\s*)?)?(?:total\s*|cumulative\s*)?variance/gi, m => add('varexp', 'Variance explained', n_(m[1]), m[0], { band: 'none', unit: '%' }));
  R(/test[- ]retest[^.;]{0,60}?(?:\br|ICC|correlation|reliability)\s*(?:=|of|was|:|\()\s*(0?\.\d+)/gi, m => add('retest', 'Test–retest', n_(m[1]), m[0], { band: 'icc' }));
  R(/\b(SEM|standard error of measurement)\b\s*(?:=|of|was|:)\s*(\d+(?:\.\d+)?)/g, m => add('sem', 'SEM (measurement error)', n_(m[2]), m[0], { band: 'none' }));
  R(/\b(MDC|MCID|minimal(?:ly)? (?:detectable|clinically important) (?:change|difference))\s*(?:95|90)?\s*(?:=|of|was|:)\s*(\d+(?:\.\d+)?)/gi, m => add('mdc', m[1].toUpperCase().startsWith('MCID') ? 'MCID' : 'MDC', n_(m[2]), m[0], { band: 'none' }));
  R(/\b(RMSEA|CFI|TLI|SRMR|GFI)\s*[=:]\s*(0?\.\d+)/g, m => { const k = m[1].toUpperCase(), v = n_(m[2]); const good = k === 'RMSEA' ? v <= 0.06 : k === 'SRMR' ? v <= 0.08 : v >= 0.95; const ok = k === 'RMSEA' ? v <= 0.08 : k === 'SRMR' ? v <= 0.1 : v >= 0.9; add('fit:' + k, k + ' (model fit)', v, m[0], { band: 'none', fit: good ? 'good fit' : ok ? 'acceptable fit' : 'poor fit' }); });
  return out;
}

// Overall sample size: the largest stated "n = X" / "X participants".
export function studySize(text) {
  const t = clean(text); const vals = [];
  for (const m of t.matchAll(/\b[Nn]\s*=\s*(\d[\d,]{0,6})\b/g)) vals.push(n_(m[1]));
  for (const m of t.matchAll(/\b(\d[\d,]{0,6})\s+(?:participants|subjects|players|athletes|patients|individuals|volunteers|respondents|students|children|adults|men|women)\b/gi)) vals.push(n_(m[1]));
  const ok = vals.filter(v => v >= 3 && v < 5e6);
  return ok.length ? Math.max(...ok) : NaN;
}
export function pValues(text) {
  return [...clean(text).matchAll(/\bp\s*([<=>≤≥])\s*(0?\.\d+|1(?:\.0+)?)/gi)].map(m => ({ op: m[1], p: n_(m[2]) })).filter(x => x.p > 0 && x.p <= 1);
}

// ---------- power and sample size (normal approximation) ----------
export function powerTwoGroups(d, n1, n2, alpha = 0.05) {
  if (![d, n1, n2].every(Number.isFinite) || n1 < 2 || n2 < 2) return NaN;
  const z = K.zFromP(1 - alpha / 2), ncp = Math.abs(d) * Math.sqrt(n1 * n2 / (n1 + n2));
  return K.normCdf(ncp - z) + K.normCdf(-ncp - z);
}
export const nPerGroup = (d, power = 0.8, alpha = 0.05) => !(Math.abs(d) > 0) ? NaN : Math.ceil(2 * ((K.zFromP(1 - alpha / 2) + K.zFromP(power)) / Math.abs(d)) ** 2);
export function powerCorr(r, n, alpha = 0.05) { if (!(Math.abs(r) > 0 && Math.abs(r) < 1) || !(n > 3)) return NaN; const z = K.zFromP(1 - alpha / 2), ncp = Math.abs(Math.atanh(r)) * Math.sqrt(n - 3); return K.normCdf(ncp - z) + K.normCdf(-ncp - z); }
export const nCorr = (r, power = 0.8, alpha = 0.05) => !(Math.abs(r) > 0 && Math.abs(r) < 1) ? NaN : Math.ceil(((K.zFromP(1 - alpha / 2) + K.zFromP(power)) / Math.atanh(Math.abs(r))) ** 2 + 3);
// Smallest effect detectable with 80% power at these group sizes.
export const mdes = (n1, n2, power = 0.8, alpha = 0.05) => !(n1 > 1 && n2 > 1) ? NaN : (K.zFromP(1 - alpha / 2) + K.zFromP(power)) * Math.sqrt((n1 + n2) / (n1 * n2));

// ---------- integrity / robustness tools ----------
// GRIM (Brown & Heathers 2016): can a mean of integer-valued data with n people take this value?
export function grim(mean, n, decimals = dec(String(mean)), items = 1) {
  if (!(n > 0) || !Number.isFinite(mean) || n * items > 10 ** decimals * 10) return { applicable: false };
  const N = n * items, target = Number(mean).toFixed(decimals);
  const base = Math.floor(mean * N);
  const ok = [base - 1, base, base + 1, base + 2].some(s => (s / N).toFixed(decimals) === target);
  return { applicable: true, ok };
}
// E-value (VanderWeele & Ding 2017): how strong unmeasured confounding would need to be to explain away a ratio.
export function eValue(rr, lo, hi) {
  if (!(rr > 0)) return null;
  const f = x => { const y = x >= 1 ? x : 1 / x; return y + Math.sqrt(y * (y - 1)); };
  const nearer = rr >= 1 ? lo : hi;   // CI limit closer to the null
  const ciE = !Number.isFinite(nearer) ? NaN : (rr >= 1 ? (nearer <= 1 ? 1 : f(nearer)) : (nearer >= 1 ? 1 : f(nearer)));
  return { point: f(rr), ci: ciE };
}
// Fragility index (Walsh 2014): event changes in the group with fewer events needed to lose p < 0.05 (Fisher).
export function fragility(e1, n1, e2, n2) {
  if (![e1, n1, e2, n2].every(Number.isFinite) || e1 > n1 || e2 > n2) return null;
  const p0 = fisherExact(e1, n1 - e1, e2, n2 - e2);
  if (p0 >= 0.05) return { p0, index: 0, note: 'not significant to begin with' };
  let a = e1, c = e2, k = 0; const lowFirst = e1 / n1 <= e2 / n2;
  while (k < Math.max(n1, n2)) { k++; if (lowFirst) a = Math.min(n1, a + 1); else c = Math.min(n2, c + 1); if (fisherExact(a, n1 - a, c, n2 - c) >= 0.05) return { p0, index: k }; }
  return { p0, index: NaN };
}
// BIC approximation to the Bayes factor for a t-test (Wagenmakers 2007). N = total sample size.
export function bayesFactorT(t, N) {
  if (!Number.isFinite(t) || !(N > 3)) return NaN;
  const df = N - 2; const bf01 = Math.sqrt(N) * Math.pow(1 + t * t / df, -N / 2);
  return 1 / bf01;
}
export const bfBand = bf => !Number.isFinite(bf) ? '' : bf > 100 ? 'extreme evidence for an effect' : bf > 30 ? 'very strong evidence for an effect' : bf > 10 ? 'strong evidence for an effect' : bf > 3 ? 'moderate evidence for an effect' : bf > 1 ? 'anecdotal evidence for an effect' : bf > 1 / 3 ? 'anecdotal evidence for no effect' : bf > 1 / 10 ? 'moderate evidence for no effect' : 'strong evidence for no effect';

// ---------- one call: pull everything the study holds ----------
// a = article record; full = {sections, tables, figures, abstract}; tables: [{label, caption, head, body}] already as
// grids; charts: [{label, caption, cats, series}] numeric chart data from figures.
export function pullStudy({ text, tables = [], charts = [], conf = 0.95 }) {
  const tableText = tables.map(t => [t.caption, ...(t.head || []).map(r => r.join(' ')), ...(t.body || []).map(r => r.join(' ')), t.foot].filter(Boolean).join('\n')).join('\n');
  const all = text + '\n' + tableText;
  const base = X.extractAll(all);
  const N = studySize(all);
  // a table of contents / index is not data
  const isToc = t => /^(index|contents|table of contents)\b/i.test(String(t.caption || '').trim()) || (t.head || []).some(r => r.some(c => /page\s*no|^contents$/i.test(String(c).trim())));
  const analysed = tables.filter(t => !isToc(t)).map(t => ({ t, a: analyseTable(t, { studyN: N, conf }) }));
  // correlations from matrices join the list of correlations
  for (const { a } of analysed) if (a.kind === 'corrMatrix') for (const p of a.pairs) base.correlations.push({ r: p.r, n: N, raw: `${p.a} × ${p.b}: r = ${p.r} (table)` });
  // effects from effect+CI tables join the effects
  for (const { t, a } of analysed) if (a.kind === 'effects') for (const r of a.rows) base.effects.push({ measure: a.measure.slice(0, 18) || 'Effect', est: r.est, lo: r.lo, hi: r.hi, log: r.log, raw: `${t.label || 'Table'}: ${r.label}` });
  // means / counts from group tables pre-fill the two-means and 2×2 panels
  for (const { t, a } of analysed) {
    if (a.kind === 'groupMeans') for (const c of a.comps) base.means.push({ mean: c.g1.mean, sd: c.g1.sd, n: c.g1.n, raw: `${t.label || 'Table'} · ${c.label} · ${a.groups[0]}`, pair: c }, { mean: c.g2.mean, sd: c.g2.sd, n: c.g2.n, raw: `${t.label || 'Table'} · ${c.label} · ${a.groups[1]}`, pair: c });
    if (a.kind === 'groupCounts') for (const c of a.comps) if (Number.isFinite(c.a.n) && Number.isFinite(c.b.n)) base.counts.push({ ev: c.a.ev, n: c.a.n, raw: `${t.label || 'Table'} · ${c.label} · ${a.groups[0]}` }, { ev: c.b.ev, n: c.b.n, raw: `${t.label || 'Table'} · ${c.label} · ${a.groups[1]}` });
  }
  const chartTables = charts.filter(c => c.series?.length).map(c => ({ ...c, desc: c.series.map(s => ({ name: s.name, d: describe(s.values) })) }));
  return { ...base, N, tests: extractTests(all), psych: extractPsychometrics(all), pvals: pValues(all), tables: analysed, charts: chartTables, words: all.split(/\s+/).length };
}

// "visual-spatial abilities emerged as the strongest area (91.77% of maximum score), followed by memory (87.32%)" ->
// [{label, value, unit, raw}]. Labelled percentages / scores written in the text, for at-a-glance charts.
const VERB = /\b(emerged|was|were|is|are|showed|shown|scored|had|has|reached|achieved|demonstrated|observed|reported|found|increased|decreased|improved|declined)\b/i;
export function labelledValues(text) {
  const t = clean(text); const out = []; const seen = new Set(); let m;
  const re = /([^,;:.()]{2,120}?)\s*\(\s*(-?\d+(?:\.\d+)?)\s*(%)[^)]{0,50}\)/g;
  while ((m = re.exec(t)) && out.length < 30) {
    let seg = m[1].trim();
    const vm = seg.match(VERB);
    if (vm) { const after = seg.slice(vm.index + vm[0].length); const inIdx = after.lastIndexOf(' in '); seg = inIdx >= 0 ? after.slice(inIdx + 4) : seg.slice(0, vm.index); }
    seg = seg.replace(/^(?:results?\s+(?:revealed|showed|indicated)\s+that|that|followed by|by|and|or|with|the|of|in)\s+/i, '').replace(/^(?:the|and)\s+/i, '').trim();
    const words = seg.split(/\s+/).filter(Boolean); if (!words.length || words.length > 7) continue;
    const label = words.join(' '); const value = n_(m[2]);
    if (!/[a-z]/i.test(label) || /^\d/.test(label) || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase()); out.push({ label: label[0].toUpperCase() + label.slice(1), value, unit: '%', raw: m[0].trim() });
  }
  return out;
}
