// Statistics kit — pure, deterministic math. NOTHING here invents data: every output is computed from numbers the
// reader entered or that Evidara extracted verbatim from the paper. Standard, textbook formulas, so each result is
// reproducible and checkable. No DOM, no network, no AI. Returned values carry a `method` string naming the formula.

// ---------- distributions ----------
// Error function (Abramowitz & Stegun 7.1.26), ~1e-7 accuracy.
export function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
export const normCdf = (z, mean = 0, sd = 1) => 0.5 * (1 + erf((z - mean) / (sd * Math.SQRT2)));
// Two-sided p from a z statistic.
export const pFromZ = z => 2 * (1 - normCdf(Math.abs(z)));
// Inverse normal CDF (Acklam's algorithm) — used for exact critical values.
export function zFromP(p) {
  if (p <= 0) return -Infinity; if (p >= 1) return Infinity;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pl = 0.02425; let q, r;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p <= 1 - pl) { q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}
// Critical z for a two-sided confidence level (e.g. 0.95 -> 1.959964).
export const zCrit = (conf = 0.95) => zFromP(1 - (1 - conf) / 2);

export function gammaln(x) {
  const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015;
  for (let j = 0; j < 6; j++) s += g[j] / ++y;
  return -t + Math.log(2.5066282746310005 * s / x);
}
// Regularised incomplete beta I_x(a,b) (Numerical Recipes).
export function ibeta(x, a, b) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
  const cf = (x, a, b) => {
    const EPS = 3e-12, FPMIN = 1e-300; let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= 200; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; const del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? bt * cf(x, a, b) / a : 1 - bt * cf(1 - x, b, a) / b;
}
// Two-sided p from a t statistic with df degrees of freedom.
export function pFromT(t, df) { if (!(df > 0)) return NaN; const x = df / (df + t * t); return ibeta(x, df / 2, 0.5); }
// Regularised lower incomplete gamma P(a,x) (series + continued fraction).
export function gammaP(a, x) {
  if (x <= 0) return 0;
  if (x < a + 1) { let ap = a, sum = 1 / a, del = sum; for (let n = 0; n < 200; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-12) break; } return sum * Math.exp(-x + a * Math.log(x) - gammaln(a)); }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i <= 200; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-12) break; }
  return 1 - Math.exp(-x + a * Math.log(x) - gammaln(a)) * h;
}
// Upper-tail p from a chi-square statistic.
export const pFromChi2 = (x, df) => (x <= 0 || df <= 0) ? 1 : 1 - gammaP(df / 2, x / 2);

// ---------- helpers ----------
const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[, ]/g, '')); return Number.isFinite(n) ? n : NaN; };
export const seFromCI = (lo, hi, conf = 0.95, log = false) => { lo = num(lo); hi = num(hi); if (log) { lo = Math.log(lo); hi = Math.log(hi); } return (hi - lo) / (2 * zCrit(conf)); };
export const fmt = (v, d = 2) => !Number.isFinite(v) ? '—' : (Math.abs(v) >= 1000 || (v !== 0 && Math.abs(v) < 0.001)) ? v.toExponential(2) : v.toFixed(d).replace(/\.?0+$/, '') || '0';
export const fmtP = p => !Number.isFinite(p) ? '—' : p < 0.0001 ? '< 0.0001' : p < 0.001 ? p.toExponential(1) : p.toFixed(p < 0.01 ? 4 : 3);
const ci = (est, lo, hi) => ({ est, lo, hi });

// ---------- binary outcomes: a 2x2 table ----------
// g1 = {ev, n} intervention/exposed; g2 = {ev, n} control/unexposed. conf = confidence level.
export function twoByTwo(g1, g2, conf = 0.95) {
  let a = num(g1.ev), n1 = num(g1.n), c = num(g2.ev), n2 = num(g2.n);
  if (![a, n1, c, n2].every(Number.isFinite) || n1 <= 0 || n2 <= 0 || a < 0 || c < 0 || a > n1 || c > n2) return { ok: false, error: 'Enter events ≤ total, totals > 0, for both groups.' };
  const r1 = a / n1, r2 = c / n2; let b = n1 - a, d = n2 - c, zc = zCrit(conf);
  const zeros = [a, b, c, d].some(x => x === 0);
  // Haldane–Anscombe 0.5 correction only for the ratio measures when a cell is zero.
  const ca = a + (zeros ? 0.5 : 0), cb = b + (zeros ? 0.5 : 0), cc = c + (zeros ? 0.5 : 0), cd = d + (zeros ? 0.5 : 0);
  const out = { ok: true, cells: { a, b, c, d, n1, n2 }, risk1: r1, risk2: r2, zeroCorrected: zeros, conf };
  // Risk ratio
  const rr = (ca / (ca + cb)) / (cc / (cc + cd)); const seRR = Math.sqrt(1 / ca - 1 / (ca + cb) + 1 / cc - 1 / (cc + cd));
  out.RR = { ...ci(rr, Math.exp(Math.log(rr) - zc * seRR), Math.exp(Math.log(rr) + zc * seRR)), se: seRR, lnEst: Math.log(rr), lnSe: seRR, p: pFromZ(Math.log(rr) / seRR), method: 'Katz log method' };
  // Odds ratio
  const or = (ca * cd) / (cb * cc); const seOR = Math.sqrt(1 / ca + 1 / cb + 1 / cc + 1 / cd);
  out.OR = { ...ci(or, Math.exp(Math.log(or) - zc * seOR), Math.exp(Math.log(or) + zc * seOR)), se: seOR, lnEst: Math.log(or), lnSe: seOR, p: pFromZ(Math.log(or) / seOR), method: 'Woolf log method' };
  // Risk difference
  const rd = r1 - r2; const seRD = Math.sqrt(r1 * (1 - r1) / n1 + r2 * (1 - r2) / n2);
  out.RD = { ...ci(rd, rd - zc * seRD, rd + zc * seRD), se: seRD, p: pFromZ(seRD ? rd / seRD : 0), method: 'Wald' };
  // Number needed to treat/harm (from RD); CI from the RD interval
  const nnt = rd !== 0 ? 1 / Math.abs(rd) : Infinity;
  out.NNT = { est: nnt, lo: out.RD.lo * out.RD.hi < 0 ? Infinity : 1 / Math.abs(out.RD.hi), hi: out.RD.lo * out.RD.hi < 0 ? Infinity : 1 / Math.abs(out.RD.lo), kind: rd < 0 ? 'benefit (fewer events with intervention)' : rd > 0 ? 'harm (more events with intervention)' : 'no difference', spansNull: out.RD.lo * out.RD.hi < 0, method: '1 / |risk difference|' };
  // Pearson chi-square (no continuity correction) for the 2x2
  const N = n1 + n2, chi = N * Math.pow(a * d - b * c, 2) / ((a + b) * (c + d) * (a + c) * (b + d));
  out.chi2 = { stat: Number.isFinite(chi) ? chi : NaN, df: 1, p: pFromChi2(chi, 1), method: 'Pearson χ² (2×2)' };
  return out;
}

// ---------- continuous outcomes: two independent means ----------
// g1/g2 = {mean, sd, n}. Mean difference, pooled SD, Cohen's d, Hedges' g, t-test.
export function twoMeans(g1, g2, conf = 0.95) {
  const m1 = num(g1.mean), s1 = num(g1.sd), n1 = num(g1.n), m2 = num(g2.mean), s2 = num(g2.sd), n2 = num(g2.n);
  if (![m1, s1, n1, m2, s2, n2].every(Number.isFinite) || n1 < 2 || n2 < 2 || s1 < 0 || s2 < 0) return { ok: false, error: 'Enter mean, SD (≥0) and n (≥2) for both groups.' };
  const md = m1 - m2, df = n1 + n2 - 2;
  const sp = Math.sqrt(((n1 - 1) * s1 * s1 + (n2 - 1) * s2 * s2) / df);
  const seMD = sp * Math.sqrt(1 / n1 + 1 / n2);
  // t critical from the normal is fine for CI display; p uses the exact t distribution
  const tc = zCrit(conf); // normal approx critical value for the CI half-width
  const t = seMD ? md / seMD : 0;
  const d = sp ? md / sp : 0, J = 1 - 3 / (4 * (n1 + n2) - 9), g = d * J;
  const seD = Math.sqrt((n1 + n2) / (n1 * n2) + d * d / (2 * (n1 + n2)));
  return {
    ok: true, conf, pooledSD: sp, df,
    MD: { ...ci(md, md - tc * seMD, md + tc * seMD), se: seMD, t, p: pFromT(t, df), method: 'pooled-variance t-test' },
    d: { ...ci(d, d - tc * seD, d + tc * seD), se: seD, method: "Cohen's d (pooled SD)" },
    g: { ...ci(g, g - tc * seD * J, g + tc * seD * J), se: seD * J, method: "Hedges' g (small-sample corrected)" },
  };
}

// ---------- a single proportion (Wilson score interval) ----------
export function proportion(ev, n, conf = 0.95) {
  ev = num(ev); n = num(n); if (!Number.isFinite(ev) || !Number.isFinite(n) || n <= 0 || ev < 0 || ev > n) return { ok: false, error: 'Enter events ≤ total, total > 0.' };
  const p = ev / n, z = zCrit(conf), z2 = z * z, den = 1 + z2 / n, c = (p + z2 / (2 * n)) / den, half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / den;
  return { ok: true, conf, p, n, ev, ...ci(p, Math.max(0, c - half), Math.min(1, c + half)), method: 'Wilson score interval' };
}

// ---------- a correlation coefficient ----------
export function correlation(r, n, conf = 0.95) {
  r = num(r); n = num(n); if (!Number.isFinite(r) || Math.abs(r) >= 1 || !Number.isFinite(n) || n < 4) return { ok: false, error: 'Enter r between −1 and 1 and n ≥ 4.' };
  const zf = Math.atanh(r), se = 1 / Math.sqrt(n - 3), zc = zCrit(conf);
  const t = r * Math.sqrt((n - 2) / (1 - r * r));
  return { ok: true, conf, r, n, ...ci(r, Math.tanh(zf - zc * se), Math.tanh(zf + zc * se)), t, df: n - 2, p: pFromT(t, n - 2), r2: r * r, method: 'Fisher z transform' };
}

// ---------- inverse-variance meta-analysis (fixed + DerSimonian–Laird random) ----------
// rows = [{yi, sei, label?}]. For ratio measures pass yi/sei on the log scale (set opts.log so CIs exponentiate).
export function metaIV(rows, { conf = 0.95, log = false } = {}) {
  const r = rows.map(x => ({ ...x, yi: num(x.yi), sei: num(x.sei) })).filter(x => Number.isFinite(x.yi) && Number.isFinite(x.sei) && x.sei > 0);
  const k = r.length; if (k < 2) return { ok: false, error: 'Add at least two studies with an effect and its standard error (or CI).' };
  const zc = zCrit(conf);
  const w = r.map(x => 1 / (x.sei * x.sei)), sw = w.reduce((a, b) => a + b, 0);
  const fixed = r.reduce((a, x, i) => a + w[i] * x.yi, 0) / sw, seF = Math.sqrt(1 / sw);
  const Q = r.reduce((a, x, i) => a + w[i] * Math.pow(x.yi - fixed, 2), 0), df = k - 1;
  const sw2 = w.reduce((a, b) => a + b * b, 0);
  const tau2 = Math.max(0, (Q - df) / (sw - sw2 / sw));
  const wr = r.map(x => 1 / (x.sei * x.sei + tau2)), swr = wr.reduce((a, b) => a + b, 0);
  const random = r.reduce((a, x, i) => a + wr[i] * x.yi, 0) / swr, seR = Math.sqrt(1 / swr);
  const I2 = Q > df ? (Q - df) / Q * 100 : 0;
  const pack = (est, se, weights) => { const lo = est - zc * se, hi = est + zc * se; return { est: log ? Math.exp(est) : est, lo: log ? Math.exp(lo) : lo, hi: log ? Math.exp(hi) : hi, raw: est, se, p: pFromZ(est / se), weights }; };
  return {
    ok: true, k, log, conf, tau2, Q: { stat: Q, df, p: pFromChi2(Q, df) }, I2,
    fixed: pack(fixed, seF, w.map(x => x / sw * 100)),
    random: pack(random, seR, wr.map(x => x / swr * 100)),
    studies: r.map((x, i) => ({ ...x, est: log ? Math.exp(x.yi) : x.yi, lo: log ? Math.exp(x.yi - zc * x.sei) : x.yi - zc * x.sei, hi: log ? Math.exp(x.yi + zc * x.sei) : x.yi + zc * x.sei, weightRandom: wr[i] / swr * 100 })),
    heterogeneity: I2 < 25 ? 'low' : I2 < 50 ? 'moderate' : I2 < 75 ? 'substantial' : 'considerable',
  };
}

// ---------- plain-language magnitude bands (for the auto-discussion; never a verdict) ----------
export const dBand = d => { const a = Math.abs(d); return a < 0.2 ? 'negligible' : a < 0.5 ? 'small' : a < 0.8 ? 'moderate' : 'large'; };
export const ratioBand = x => { const a = x >= 1 ? x : 1 / x; return a < 1.1 ? 'negligible' : a < 1.5 ? 'small' : a < 2.5 ? 'moderate' : 'large'; };
export const spansNull = (lo, hi, nullVal) => lo <= nullVal && hi >= nullVal;

// ---------- extras for an automatic meta-analysis: prediction interval, small-study test, leave-one-out ----------
// Two-sided t critical value: the t with P(|T| > t) = 1 - conf on df degrees of freedom (bisection on pFromT).
export function tCrit(conf = 0.95, df = 1) {
  if (!(df > 0)) return NaN; const target = 1 - conf; let lo = 0, hi = 1e3;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (pFromT(mid, df) > target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
// Prediction interval for the true effect in a new study (Higgins, Thompson & Spiegelhalter 2009): random-effects
// estimate ± t(k-2) × sqrt(tau² + SE²). Needs k >= 3. Ratio measures come back on the ratio scale.
export function predictionInterval(mr, conf = 0.95) {
  if (!mr?.ok || mr.k < 3) return null;
  const t = tCrit(conf, mr.k - 2), half = t * Math.sqrt(mr.tau2 + mr.random.se ** 2), c = mr.random.raw;
  return mr.log ? { lo: Math.exp(c - half), hi: Math.exp(c + half) } : { lo: c - half, hi: c + half };
}
// Egger's regression test for funnel-plot asymmetry (Egger et al. BMJ 1997): regress yi/sei on 1/sei; the intercept
// measures asymmetry. Meaningful only with about ten or more studies (Cochrane Handbook 13.3.5.4); k >= 3 to compute.
export function egger(rows) {
  const r = rows.map(x => ({ yi: num(x.yi), sei: num(x.sei) })).filter(x => Number.isFinite(x.yi) && x.sei > 0);
  const k = r.length; if (k < 3) return null;
  const X = r.map(x => 1 / x.sei), Y = r.map(x => x.yi / x.sei);
  const mx = X.reduce((a, b) => a + b, 0) / k, my = Y.reduce((a, b) => a + b, 0) / k;
  const sxx = X.reduce((a, x) => a + (x - mx) ** 2, 0); if (!(sxx > 0)) return null;
  const slope = X.reduce((a, x, i) => a + (x - mx) * (Y[i] - my), 0) / sxx, intercept = my - slope * mx;
  const rss = Y.reduce((a, y, i) => a + (y - intercept - slope * X[i]) ** 2, 0), s2 = rss / (k - 2);
  const seInt = Math.sqrt(s2 * (1 / k + mx * mx / sxx)); const t = intercept / seInt;
  return { intercept, se: seInt, t, df: k - 2, p: Number.isFinite(t) ? pFromT(Math.abs(t), k - 2) : NaN, k };
}
// Leave-one-out: the random-effects pool recomputed with each study left out in turn.
export function leaveOneOut(rows, opts = {}) {
  if (rows.length < 3) return [];
  return rows.map((x, i) => { const m = metaIV(rows.filter((_, j) => j !== i), opts); return m.ok ? { omitted: x.label, est: m.random.est, lo: m.random.lo, hi: m.random.hi, p: m.random.p } : null; }).filter(Boolean);
}
