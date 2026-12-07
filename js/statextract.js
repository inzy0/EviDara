// Pull statistics that a paper ACTUALLY REPORTS, verbatim, out of its text — so the workbench can pre-fill the editor
// and the comparison can place real effects from similar studies side by side. This never computes or guesses a
// value: it only lifts numbers the authors wrote. Everything it returns is tagged with the exact substring it came
// from (`raw`) so the reader can check it against the paper. Anything it is unsure of is left blank for the reader.
import { seFromCI } from './statkit.js';

const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
const N = s => { const n = parseFloat(String(s).replace(/[, ]/g, '')); return Number.isFinite(n) ? n : NaN; };
// Confidence-interval separators seen in papers: en/em dash, hyphen, "to", comma.
const RANGE = '(-?\\d+(?:\\.\\d+)?)\\s*(?:to|[–—‒-]|,)\\s*(-?\\d+(?:\\.\\d+)?)';

// Effect estimates with a 95% CI — the rows a forest plot / meta-analysis can use. Ratio measures (OR/RR/HR/IRR) are
// flagged `log:true` so the kit pools them on the log scale. Returns {measure, est, lo, hi, se, yi, log, p, raw}.
export function extractEffects(text) {
  const t = strip(text); const out = []; const seen = new Set();
  const measures = [
    { re: /\b(aOR|adjusted odds ratio|OR|odds ratio)\b/i, key: 'OR', log: true },
    { re: /\b(aRR|adjusted risk ratio|relative risk|risk ratio|RR)\b/i, key: 'RR', log: true },
    { re: /\b(aHR|adjusted hazard ratio|hazard ratio|HR)\b/i, key: 'HR', log: true },
    { re: /\b(IRR|incidence rate ratio|rate ratio)\b/i, key: 'IRR', log: true },
    { re: /\b(SMD|standardi[sz]ed mean difference)\b/i, key: 'SMD', log: false },
    { re: /\b(WMD|weighted mean difference|mean difference|MD)\b/i, key: 'MD', log: false },
    { re: /\b(Hedges'?\s*g)\b/i, key: "Hedges' g", log: false },
    { re: /\b(Cohen'?s\s*d)\b/i, key: "Cohen's d", log: false },
  ];
  // measure ... value ... 95% CI low–high
  const big = new RegExp(`(${measures.map(m => m.re.source).join('|')})\\s*(?:=|:|was|of|,)?\\s*(-?\\d+(?:\\.\\d+)?)\\s*[,;(]?\\s*(?:95\\s*%\\s*(?:CI|confidence interval)|CI)\\s*[,:=]?\\s*\\[?\\(?\\s*${RANGE}`, 'gi');
  let m;
  while ((m = big.exec(t)) && out.length < 40) {
    const label = m[1]; const est = N(m[m.length - 3]); const lo = N(m[m.length - 2]); const hi = N(m[m.length - 1]);
    if (![est, lo, hi].every(Number.isFinite) || lo > hi) continue;
    const def = measures.find(x => x.re.test(label)) || { key: label.toUpperCase(), log: false };
    const key = `${def.key}|${est}|${lo}|${hi}`; if (seen.has(key)) continue; seen.add(key);
    const raw = t.slice(Math.max(0, m.index), m.index + m[0].length).trim();
    const log = def.log && est > 0 && lo > 0;
    out.push({ measure: def.key, est, lo, hi, log, se: seFromCI(lo, hi, 0.95, log), yi: log ? Math.log(est) : est, raw });
  }
  return out;
}

// Event / total pairs ("15/120", "15 of 120", "15 (12.5%) of 120") — candidate 2×2 cells.
export function extractCounts(text) {
  const t = strip(text); const out = []; const re = /\b(\d{1,6})\s*(?:\/|of|out of)\s*(\d{1,7})\b/gi; let m;
  while ((m = re.exec(t)) && out.length < 20) { const ev = N(m[1]), n = N(m[2]); if (Number.isFinite(ev) && Number.isFinite(n) && ev <= n && n > 0 && n < 1e7) out.push({ ev, n, raw: m[0].trim(), ctx: t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 10).trim() }); }
  return out;
}

// Mean ± SD or mean (SD) with an optional n — candidate group summaries for a two-means comparison.
export function extractMeans(text) {
  const t = strip(text); const out = []; const seen = new Set();
  const add = (mean, sd, raw, idx) => { if (Number.isFinite(mean) && Number.isFinite(sd) && sd >= 0) { const k = `${mean}|${sd}`; if (!seen.has(k)) { seen.add(k); out.push({ mean, sd, raw: raw.trim(), ctx: t.slice(Math.max(0, idx - 30), idx + raw.length + 6).trim() }); } } };
  let m;
  const pm = /(-?\d+(?:\.\d+)?)\s*(?:±|\+\/?-|\\u00b1)\s*(\d+(?:\.\d+)?)/g; while ((m = pm.exec(t)) && out.length < 24) add(N(m[1]), N(m[2]), m[0], m.index);
  const paren = /(-?\d+(?:\.\d+)?)\s*\(\s*(?:SD|s\.?d\.?|standard deviation)\s*[=:]?\s*(\d+(?:\.\d+)?)\s*\)/gi; while ((m = paren.exec(t)) && out.length < 24) add(N(m[1]), N(m[2]), m[0], m.index);
  const mEq = /\bM\s*=\s*(-?\d+(?:\.\d+)?)\s*[,;(]?\s*SD\s*=\s*(\d+(?:\.\d+)?)/gi; while ((m = mEq.exec(t)) && out.length < 24) add(N(m[1]), N(m[2]), m[0], m.index);
  return out;
}

// Correlations ("r = 0.42", "r(48) = .42").
export function extractCorrelations(text) {
  const t = strip(text); const out = []; const re = /\br\s*(?:\(\s*(\d{1,6})\s*\))?\s*=\s*(-?0?\.\d+)/gi; let m;
  while ((m = re.exec(t)) && out.length < 16) { const r = N(m[2]), n = m[1] ? N(m[1]) + 2 : NaN; if (Number.isFinite(r) && Math.abs(r) < 1) out.push({ r, n, raw: m[0].trim() }); }
  return out;
}

// p-values and sample sizes, for the quick "what the paper reports" summary.
export function extractReported(text) {
  const t = strip(text);
  const uniq = a => [...new Set(a.map(x => x.trim()))];
  return {
    p: uniq(t.match(/\bp\s*[<=>≤≥]\s*0?\.\d+/gi) || []).slice(0, 12),
    n: uniq(t.match(/\bn\s*=\s*\d[\d,]*/gi) || []).slice(0, 12),
    ci: uniq(t.match(/95\s*%\s*(?:CI|confidence interval)[^;.)]{0,44}/gi) || []).slice(0, 12),
  };
}

// One call: everything, for pre-filling the workbench. `text` = abstract + any full-text sections.
export function extractAll(text) {
  return { effects: extractEffects(text), counts: extractCounts(text), means: extractMeans(text), correlations: extractCorrelations(text), reported: extractReported(text) };
}

// Pull the full text of an article (abstract + sections) into one string for extraction.
export function articleText(a, full) {
  const parts = [strip(a?.abstractHtml) || a?.abstract || ''];
  if (full?.sections) for (const s of full.sections) { if (s.text) parts.push(s.text); if (s.paras) parts.push(s.paras.join(' ')); }
  if (full?.abstract) for (const x of full.abstract) if (x.text) parts.push(x.text);
  return parts.filter(Boolean).join('\n');
}
