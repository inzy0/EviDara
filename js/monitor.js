// Athlete monitoring dashboard. A coach uploads (or pastes) a CSV of test/monitoring data; everything is computed and
// charted in the browser and NEVER uploaded — athlete data stays on this device. Produces descriptive statistics,
// percentiles & rankings, readiness z-scores, coefficient of variation, smallest worthwhile change (SWC),
// acute:chronic workload ratio (ACWR) and radar athlete profiles. No AI, no server, no account needed.
import { h, toast, store, download, csvField } from './util.js';

const view = () => document.getElementById('view');
const NAME_RE = /athlete|player|name|subject|participant|id$/i;
const DATE_RE = /date|day|session|week|time/i;

// ---------- CSV ----------
function parseCSV(text) {
  text = text.replace(/\r\n?/g, '\n').trim();
  const delim = (text.split('\n')[0].match(/\t/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const cols = (rows.shift() || []).map(c => c.trim());
  return { cols, rows: rows.filter(r => r.some(c => c && c.trim())).map(r => cols.map((_, i) => (r[i] ?? '').trim())) };
}
const num = v => { const n = parseFloat(String(v).replace(/[, ]/g, '')); return Number.isFinite(n) ? n : null; };
const parseDate = v => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

// ---------- stats ----------
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const sd = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const pctl = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = (p / 100) * (s.length - 1); const lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
const pctRank = (a, v) => a.length ? Math.round(a.filter(x => x <= v).length / a.length * 100) : 0;
const fmt = n => n == null || !Number.isFinite(n) ? '–' : Math.abs(n) >= 1000 ? Math.round(n).toLocaleString() : Math.round(n * 100) / 100;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- SVG charts ----------
function lineChart(series, { w = 760, hgt = 300, band = null, ylab = '' } = {}) {
  const all = series.flatMap(s => s.pts.map(p => p.y)).concat(band ? [band.lo, band.hi] : []);
  if (!all.length) return '<p class="meta">No data to plot.</p>';
  const xs = series.flatMap(s => s.pts.map(p => p.x));
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1, y0 = Math.min(...all), y1 = Math.max(...all);
  const pad = 46, px = x => pad + ((x - x0) / (x1 - x0 || 1)) * (w - pad - 12), py = y => hgt - 28 - ((y - y0) / ((y1 - y0) || 1)) * (hgt - 48);
  const cols = ['#ff6a3d', '#7aa2f7', '#2ec27e', '#e0af68', '#bb9af7', '#f7768e', '#7dcfff', '#9ece6a'];
  let g = '';
  for (let i = 0; i <= 4; i++) { const yy = y0 + (y1 - y0) * i / 4; g += `<line x1="${pad}" y1="${py(yy).toFixed(1)}" x2="${w}" y2="${py(yy).toFixed(1)}" stroke="rgba(127,127,127,.2)"/><text x="4" y="${(py(yy) + 4).toFixed(1)}" font-size="10" fill="currentColor" opacity=".6">${fmt(yy)}</text>`; }
  if (band) g += `<rect x="${pad}" y="${py(band.hi).toFixed(1)}" width="${w - pad - 12}" height="${Math.max(0, py(band.lo) - py(band.hi)).toFixed(1)}" fill="rgba(46,194,126,.12)"/>`;
  series.forEach((s, i) => { const c = cols[i % cols.length]; const pts = s.pts.slice().sort((a, b) => a.x - b.x); g += `<polyline fill="none" stroke="${c}" stroke-width="2" points="${pts.map(p => `${px(p.x).toFixed(1)},${py(p.y).toFixed(1)}`).join(' ')}"/>` + pts.map(p => `<circle cx="${px(p.x).toFixed(1)}" cy="${py(p.y).toFixed(1)}" r="2.5" fill="${c}"/>`).join(''); });
  const legend = series.length > 1 ? series.map((s, i) => `<span class="mon-leg"><i style="background:${cols[i % cols.length]}"></i>${esc(s.name)}</span>`).join('') : '';
  return `<svg viewBox="0 0 ${w} ${hgt}" width="100%">${g}</svg>${legend ? `<div class="mon-legend">${legend}</div>` : ''}${ylab ? `<div class="meta">${esc(ylab)}</div>` : ''}`;
}
function barsChart(rows, { w = 760 } = {}) {
  if (!rows.length) return '<p class="meta">No data.</p>';
  const mx = Math.max(...rows.map(r => Math.abs(r.v))) || 1, lh = 26, pad = 150;
  let g = '';
  rows.forEach((r, i) => { const y = i * lh + 6, bw = (Math.abs(r.v) / mx) * (w - pad - 60); g += `<text x="${pad - 8}" y="${y + 14}" font-size="12" fill="currentColor" text-anchor="end">${esc(r.name).slice(0, 22)}</text><rect x="${pad}" y="${y + 3}" width="${bw.toFixed(1)}" height="16" rx="3" fill="${r.color || '#ff6a3d'}"/><text x="${pad + bw + 6}" y="${y + 15}" font-size="11" fill="currentColor">${fmt(r.v)}${r.extra || ''}</text>`; });
  return `<svg viewBox="0 0 ${w} ${rows.length * lh + 12}" width="100%">${g}</svg>`;
}
function radarChart(axes, { size = 320 } = {}) {
  const C = size / 2, R = size / 2 - 46, n = axes.length;
  const pt = (i, r) => { const a = (i / n) * Math.PI * 2 - Math.PI / 2; return [C + r * R * Math.cos(a), C + r * R * Math.sin(a)]; };
  let g = '';
  for (const grid of [0.25, 0.5, 0.75, 1]) g += `<polygon points="${axes.map((_, i) => pt(i, grid).map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="rgba(127,127,127,.25)"/>`;
  axes.forEach((a, i) => { const [x, y] = pt(i, 1); g += `<line x1="${C}" y1="${C}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(127,127,127,.25)"/>`; const [lx, ly] = pt(i, 1.2); g += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="10" fill="currentColor" text-anchor="middle">${esc(a.label)}</text>`; });
  g += `<polygon points="${axes.map((a, i) => pt(i, Math.max(0.02, a.v)).map(v => v.toFixed(1)).join(',')).join(' ')}" fill="rgba(255,106,61,.35)" stroke="#ff6a3d" stroke-width="2"/>`;
  return `<svg viewBox="0 0 ${size} ${size}" width="100%" style="max-width:340px">${g}</svg>`;
}
const svgBox = (html, title) => { const d = h('div', { class: 'mon-chart' }); d.innerHTML = html; return title ? h('div', {}, h('h4', {}, title), d) : d; };

// ---------- the page ----------
export function monitorPage() {
  const body = h('div', { class: 'mon' });
  view().replaceChildren(h('section', { class: 'section wide' },
    h('div', { class: 'kicker' }, 'Athlete monitoring'), h('h2', {}, 'Monitoring dashboard'),
    h('p', { class: 'sub' }, 'Upload your squad’s test or load data (CSV) and get descriptive statistics, percentiles and rankings, readiness z-scores, coefficient of variation, smallest worthwhile change, acute:chronic workload ratio and radar profiles. Your data stays in this browser — it is never uploaded.'),
    body));
  const saved = store.get('monData', null);
  if (saved?.cols) render(saved);
  else intro();

  function intro() {
    const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt', hidden: true, onchange: async () => { try { load(parseCSV(await file.files[0].text())); } catch (e) { toast('Could not read the file: ' + e.message); } } });
    const ta = h('textarea', { rows: 6, placeholder: 'Or paste CSV here: first row = column names. Include an athlete/name column, a date column (optional) and your numeric metrics (CMJ height, sprint, RSI, load, sleep, soreness…).' });
    body.replaceChildren(h('div', { class: 'card mon-intro' },
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Upload CSV'), file,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => load(sampleData()) }, 'Try sample data')),
      h('p', { class: 'meta', style: 'margin:12px 0 4px' }, 'Or paste:'), ta,
      h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { if (ta.value.trim().length < 10) { toast('Paste some CSV first'); return; } try { load(parseCSV(ta.value)); } catch (e) { toast(e.message); } } }, 'Use pasted data')),
      h('p', { class: 'meta', style: 'margin-top:14px' }, 'Excel: use File → Save As → CSV, then upload. Expected shape — one row per athlete per test day. Example columns: Athlete, Date, CMJ_height, Sprint_10m, RSI, Load_AU, Sleep_h, Soreness.')));
  }
  function load(data) {
    if (!data.cols.length || !data.rows.length) { toast('No rows found'); return; }
    data.athleteCol = data.cols.find(c => NAME_RE.test(c)) ?? data.cols[0];
    data.dateCol = data.cols.find(c => DATE_RE.test(c)) ?? '';
    try { store.set('monData', data); } catch { /* too big for storage; keep in memory */ }
    render(data);
  }

  function render(data) {
    const { cols, rows } = data;
    const idx = c => cols.indexOf(c);
    const athleteCol = data.athleteCol || cols[0];
    const dateCol = data.dateCol || '';
    const ai = idx(athleteCol), di = dateCol ? idx(dateCol) : -1;
    // numeric metric columns = numeric, not the athlete or date column
    const metrics = cols.filter((c, i) => i !== ai && i !== di && rows.filter(r => num(r[i]) != null).length >= Math.max(2, rows.length * 0.3));
    const athletes = [...new Set(rows.map(r => r[ai]).filter(Boolean))];
    const colVals = m => rows.map(r => num(r[idx(m)])).filter(v => v != null);
    const byAthlete = (m) => athletes.map(a => { const vs = rows.filter(r => r[ai] === a).map(r => ({ v: num(r[idx(m)]), t: di >= 0 ? parseDate(r[di]) : null })).filter(x => x.v != null); return { a, vs }; });

    const header = h('div', { class: 'row mon-head' },
      h('span', { class: 'meta' }, `${athletes.length} athletes · ${metrics.length} metrics · ${rows.length} rows${dateCol ? '' : ' · no date column (trends need one)'}`),
      (() => { const s = h('select', { 'aria-label': 'Athlete column' }, ...cols.map(c => h('option', { value: c, selected: c === athleteCol }, 'Athlete: ' + c))); s.onchange = () => { data.athleteCol = s.value; load(data); }; return s; })(),
      (() => { const s = h('select', { 'aria-label': 'Date column' }, h('option', { value: '' }, 'Date: (none)'), ...cols.map(c => h('option', { value: c, selected: c === dateCol }, 'Date: ' + c))); s.onchange = () => { data.dateCol = s.value; load(data); }; return s; })(),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { store.set('monData', null); intro(); } }, 'New dataset'));

    // 1. Descriptive statistics + CV + SWC
    const descRows = metrics.map(m => { const v = colVals(m); const bSD = sd(v); return { m, n: v.length, mean: mean(v), median: median(v), sd: bSD, cv: mean(v) ? bSD / mean(v) * 100 : 0, min: Math.min(...v), max: Math.max(...v), swc: 0.2 * bSD }; });
    const descTable = h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable' },
      h('thead', {}, h('tr', {}, ...['Metric', 'n', 'Mean', 'Median', 'SD', 'CV%', 'Min', 'Max', 'SWC (0.2×SD)'].map(t => h('th', {}, t)))),
      h('tbody', {}, ...descRows.map(r => h('tr', {}, h('th', {}, r.m), h('td', {}, String(r.n)), h('td', {}, fmt(r.mean)), h('td', {}, fmt(r.median)), h('td', {}, fmt(r.sd)), h('td', {}, Math.round(r.cv) + '%'), h('td', {}, fmt(r.min)), h('td', {}, fmt(r.max)), h('td', {}, fmt(r.swc)))))));

    // metric pickers
    let metricT = metrics[0], metricR = metrics[0], athleteR = athletes[0];
    const trendBox = h('div', {}), rankBox = h('div', {}), radarBox = h('div', {});
    const drawTrend = () => {
      if (!metricT) { trendBox.replaceChildren(h('p', { class: 'meta' }, 'No numeric metric.')); return; }
      const v = colVals(metricT); const m = mean(v), swc = 0.2 * sd(v);
      let series;
      if (di >= 0) series = byAthlete(metricT).filter(x => x.vs.length).map(x => ({ name: x.a, pts: x.vs.filter(p => p.t).map(p => ({ x: p.t, y: p.v })) })).filter(s => s.pts.length);
      else series = [{ name: 'order', pts: rows.map((r, i) => ({ x: i, y: num(r[idx(metricT)]) })).filter(p => p.y != null) }];
      trendBox.replaceChildren(svgBox(lineChart(series, { band: { lo: m - swc, hi: m + swc }, ylab: `${metricT} over ${di >= 0 ? 'time' : 'row order'}. Green band = squad mean ± smallest worthwhile change.` })));
    };
    const drawRank = () => {
      if (!metricR) { rankBox.replaceChildren(); return; }
      const all = colVals(metricR);
      const latest = byAthlete(metricR).filter(x => x.vs.length).map(x => { const last = di >= 0 ? x.vs.slice().sort((a, b) => (a.t || 0) - (b.t || 0)).at(-1).v : mean(x.vs.map(p => p.v)); return { name: x.a, v: last, pr: pctRank(all, last) }; }).sort((a, b) => b.v - a.v);
      rankBox.replaceChildren(svgBox(barsChart(latest.map(r => ({ name: r.name, v: r.v, extra: ` · ${r.pr}th pct`, color: r.pr >= 67 ? '#2ec27e' : r.pr <= 33 ? '#e5383b' : '#ff6a3d' })))));
    };
    const drawRadar = () => {
      if (!athleteR || !metrics.length) { radarBox.replaceChildren(); return; }
      const axes = metrics.map(m => { const all = colVals(m); const vs = rows.filter(r => r[ai] === athleteR).map(r => num(r[idx(m)])).filter(v => v != null); const val = vs.length ? mean(vs) : null; return { label: m.length > 10 ? m.slice(0, 9) + '…' : m, v: val == null ? 0 : pctRank(all, val) / 100 }; });
      radarBox.replaceChildren(svgBox(radarChart(axes)), h('p', { class: 'meta' }, `${athleteR}: each axis is their percentile vs the squad on that metric.`));
    };

    // 2. Readiness z-scores (per athlete, latest value vs their own history)
    const zRows = athletes.map(a => {
      const cells = metrics.map(m => { const vs = rows.filter(r => r[ai] === a).map(r => ({ v: num(r[idx(m)]), t: di >= 0 ? parseDate(r[di]) : null })).filter(x => x.v != null); if (vs.length < 2) return null; const hist = vs.map(x => x.v); const last = di >= 0 ? vs.slice().sort((x, y) => (x.t || 0) - (y.t || 0)).at(-1).v : hist.at(-1); const s = sd(hist); return s ? (last - mean(hist)) / s : 0; });
      return { a, cells };
    });
    const zColor = z => z == null ? '' : `background:rgba(${z >= 0 ? '46,194,126' : '229,56,59'},${Math.min(0.8, Math.abs(z) / 2.5)})`;
    const zTable = h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable mon-z' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Athlete'), ...metrics.map(m => h('th', {}, m)))),
      h('tbody', {}, ...zRows.map(r => h('tr', {}, h('th', {}, r.a), ...r.cells.map(z => h('td', { style: zColor(z) }, z == null ? '–' : (z >= 0 ? '+' : '') + (Math.round(z * 100) / 100))))))));

    // 3. ACWR (needs a load column + dates)
    const loadCol = metrics.find(m => /load|acwr|rpe|minutes|distance|trimp|au\b/i.test(m));
    let acwrSection = null;
    if (loadCol && di >= 0) {
      const now = Math.max(...rows.map(r => parseDate(r[di])).filter(Boolean));
      const DAY = 864e5;
      const acwr = athletes.map(a => {
        const vs = rows.filter(r => r[ai] === a).map(r => ({ v: num(r[idx(loadCol)]), t: parseDate(r[di]) })).filter(x => x.v != null && x.t);
        const acute = vs.filter(x => x.t > now - 7 * DAY).reduce((s, x) => s + x.v, 0);
        const chronicDays = vs.filter(x => x.t > now - 28 * DAY);
        const chronic = chronicDays.reduce((s, x) => s + x.v, 0) / 4;
        const ratio = chronic ? acute / chronic : null;
        return { a, acute, chronic, ratio };
      }).filter(x => x.ratio != null).sort((a, b) => (b.ratio || 0) - (a.ratio || 0));
      acwrSection = h('div', { class: 'mon-sec' }, h('h3', {}, `Acute : chronic workload ratio — ${loadCol}`),
        h('p', { class: 'meta' }, 'Acute = last 7 days total; chronic = last 28 days average week. A ratio much above ~1.5 (red) or below ~0.8 (amber) is often flagged for review. Guidance only, not a rule.'),
        svgBox(barsChart(acwr.map(r => ({ name: r.a, v: Math.round((r.ratio || 0) * 100) / 100, color: r.ratio > 1.5 ? '#e5383b' : r.ratio < 0.8 ? '#e0af68' : '#2ec27e' })))));
    }

    const metSel = (onPick, sel) => { const s = h('select', {}, ...metrics.map(m => h('option', { value: m, selected: m === sel }, m))); s.onchange = () => onPick(s.value); return s; };
    body.replaceChildren(header,
      h('div', { class: 'mon-tiles' }, ...[[athletes.length, 'athletes'], [metrics.length, 'metrics'], [rows.length, 'rows'], [descRows.filter(r => r.cv < 10).length, 'stable metrics (CV<10%)']].map(([v, l]) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, l)))),
      h('div', { class: 'mon-sec' }, h('h3', {}, 'Descriptive statistics'), h('p', { class: 'meta' }, 'SWC = smallest worthwhile change (0.2 × between-athlete SD); a change bigger than this is likely meaningful. CV = coefficient of variation (spread relative to the mean).'), descTable),
      h('div', { class: 'mon-sec' }, h('div', { class: 'row' }, h('h3', {}, 'Trend'), metSel(v => { metricT = v; drawTrend(); }, metricT)), trendBox),
      h('div', { class: 'mon-sec' }, h('div', { class: 'row' }, h('h3', {}, 'Rankings (latest value)'), metSel(v => { metricR = v; drawRank(); }, metricR)), rankBox),
      h('div', { class: 'mon-sec' }, h('h3', {}, 'Readiness — z-scores'), h('p', { class: 'meta' }, 'Each athlete’s latest value vs their own history (needs ≥2 entries). Green = above their norm, red = below. For metrics where lower is better (soreness, sprint time), read the colours accordingly.'), zTable),
      acwrSection,
      h('div', { class: 'mon-sec' }, h('div', { class: 'row' }, h('h3', {}, 'Athlete profile'), (() => { const s = h('select', {}, ...athletes.map(a => h('option', { value: a, selected: a === athleteR }, a))); s.onchange = () => { athleteR = s.value; drawRadar(); }; return s; })()), radarBox),
      h('div', { class: 'row', style: 'margin-top:16px' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => {
        const out = [['Metric', 'n', 'Mean', 'Median', 'SD', 'CV%', 'Min', 'Max', 'SWC'].join(','), ...descRows.map(r => [r.m, r.n, fmt(r.mean), fmt(r.median), fmt(r.sd), Math.round(r.cv), fmt(r.min), fmt(r.max), fmt(r.swc)].map(csvField).join(','))].join('\r\n');
        download('athlete-summary.csv', out, 'text/csv');
      } }, 'Download summary (CSV)'),
      h('span', { class: 'meta' }, 'This data never leaves your browser.')));
    drawTrend(); drawRank(); drawRadar();
  }
}

function sampleData() {
  const cols = ['Athlete', 'Date', 'CMJ_height', 'Sprint_10m', 'RSI', 'Load_AU', 'Sleep_h', 'Soreness'];
  const names = ['Athlete A', 'Athlete B', 'Athlete C', 'Athlete D', 'Athlete E', 'Athlete F'];
  const rows = []; const base = { 'Athlete A': 41, 'Athlete B': 38, 'Athlete C': 44, 'Athlete D': 36, 'Athlete E': 40, 'Athlete F': 37 };
  for (let w = 0; w < 8; w++) for (const n of names) {
    const d = new Date(2026, 8, 1 + w * 7).toISOString().slice(0, 10);
    const cmj = (base[n] + Math.sin(w / 2) * 1.5 + (Math.random() - 0.5) * 1.2).toFixed(1);
    rows.push([n, d, cmj, (1.72 + (Math.random() - 0.5) * 0.06).toFixed(2), (0.5 + Math.random() * 0.4).toFixed(2), Math.round(1500 + Math.random() * 1400 - (w === 3 ? 500 : 0)), (6.5 + Math.random() * 2).toFixed(1), (Math.round(1 + Math.random() * 4))]);
  }
  return { cols, rows, athleteCol: 'Athlete', dateCol: 'Date' };
}
