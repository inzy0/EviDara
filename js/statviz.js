// Statistical charts drawn on a canvas from computed/entered numbers — forest plot, 2×2 mosaic, two-group
// distribution overlay, and funnel plot. Theme-aware (reads the CSS tokens), crisp on high-DPI screens, and every
// chart is a plain canvas you can download as PNG. No data is invented: these draw exactly what the workbench passes.
const vcss = n => (getComputedStyle(document.documentElement).getPropertyValue(n) || '').trim();
const palette = () => ({ A: vcss('--petal-a') || '#E0563F', B: vcss('--petal-b') || '#D174D2', C: vcss('--petal-c') || '#3F567F', ink: vcss('--ink') || '#241a22', grid: 'rgba(127,127,127,.25)', paper: vcss('--card') || '#fff', mut: vcss('--muted') || '#6a5f67' });
const fmt = (v, d = 2) => !Number.isFinite(v) ? '—' : v.toFixed(d).replace(/\.?0+$/, '') || '0';

// Make a canvas sized w×h CSS px, backing store scaled for the display, with a ready 2D context.
function canvas(w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const c = document.createElement('canvas'); c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  c.style.width = '100%'; c.style.maxWidth = w + 'px'; c.style.height = 'auto'; c.dataset.wh = `${w}x${h}`;
  const x = c.getContext('2d'); x.scale(dpr, dpr); x.textBaseline = 'middle'; x.font = `13px ${vcss('--font-body') || 'system-ui, sans-serif'}`;
  return { c, x, w, h, P: palette() };
}

// Forest plot. rows = [{label, est, lo, hi, weight?}]; pooled = {est, lo, hi, label} optional; log scales ratios.
export function forestPlot(rows, { log = false, pooled = null, title = '', measure = 'Effect', nullValue = log ? 1 : 0 } = {}) {
  const all = [...rows, ...(pooled ? [pooled] : [])].filter(r => Number.isFinite(r.est));
  const W = 680, rowH = 30, top = title ? 56 : 32, bottom = 54, h = top + all.length * rowH + bottom;
  const { c, x, P } = canvas(W, h);
  const labelW = 250, plotL = labelW + 12, plotR = W - 70, valX = W - 64;
  const vals = all.flatMap(r => [r.lo, r.hi, r.est]).concat([nullValue]).filter(Number.isFinite);
  let min = Math.min(...vals), max = Math.max(...vals);
  const T = log ? v => Math.log(Math.max(v, 1e-6)) : v => v; const invspan = (log ? Math.log(Math.max(max, 1e-6)) - Math.log(Math.max(min, 1e-6)) : max - min) || 1;
  const sx = v => plotL + (T(v) - T(log ? min : min)) / invspan * (plotR - plotL);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, h);
  if (title) { x.fillStyle = P.ink; x.font = `700 15px ${vcss('--font-display') || 'system-ui'}`; x.fillText(title, 12, 22); x.font = '13px system-ui, sans-serif'; }
  // header
  x.fillStyle = P.mut; x.font = '600 12px system-ui, sans-serif'; x.fillText('Study', 12, top - 14); x.textAlign = 'right'; x.fillText(`${measure} (95% CI)`, W - 12, top - 14); x.textAlign = 'left';
  // null line
  if (Number.isFinite(nullValue)) { const nx = sx(nullValue); x.strokeStyle = P.grid; x.lineWidth = 1; x.beginPath(); x.moveTo(nx, top - 4); x.lineTo(nx, top + all.length * rowH + 2); x.stroke(); }
  const maxW = Math.max(...rows.map(r => r.weight || 1), 1);
  all.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2, isP = pooled && r === pooled;
    x.fillStyle = P.ink; x.font = `${isP ? '700' : '400'} 13px system-ui, sans-serif`;
    const lbl = String(r.label || '').slice(0, 40); x.fillText(lbl + (lbl.length >= 40 ? '…' : ''), 12, y);
    const xl = sx(Math.max(r.lo, log ? min : min)), xh = sx(Math.min(r.hi, max)), xe = sx(r.est);
    if (isP) { // diamond
      x.fillStyle = P.A; x.beginPath(); x.moveTo(xl, y); x.lineTo(xe, y - 8); x.lineTo(xh, y); x.lineTo(xe, y + 8); x.closePath(); x.fill();
    } else {
      x.strokeStyle = P.C; x.lineWidth = 1.5; x.beginPath(); x.moveTo(xl, y); x.lineTo(xh, y); x.stroke();
      [xl, xh].forEach(px => { x.beginPath(); x.moveTo(px, y - 4); x.lineTo(px, y + 4); x.stroke(); });
      const bs = 5 + 7 * Math.sqrt((r.weight || 1) / maxW); x.fillStyle = P.C; x.fillRect(xe - bs / 2, y - bs / 2, bs, bs);
    }
    x.fillStyle = P.ink; x.font = `${isP ? '700' : '400'} 12px system-ui, sans-serif`; x.textAlign = 'right';
    x.fillText(`${fmt(r.est)} (${fmt(r.lo)}–${fmt(r.hi)})`, W - 12, y); x.textAlign = 'left';
  });
  // axis
  const ay = top + all.length * rowH + 16; x.strokeStyle = P.grid; x.beginPath(); x.moveTo(plotL, ay); x.lineTo(plotR, ay); x.stroke();
  x.fillStyle = P.mut; x.font = '11px system-ui, sans-serif'; x.textAlign = 'center';
  [min, nullValue, max].filter(Number.isFinite).forEach(t => { const px = sx(t); x.beginPath(); x.moveTo(px, ay - 3); x.lineTo(px, ay + 3); x.stroke(); x.fillText(fmt(t), px, ay + 14); });
  x.fillText('← favours left' + '        ' + 'favours right →', (plotL + plotR) / 2, ay + 30); x.textAlign = 'left';
  return c;
}

// 2×2 outcome mosaic: event proportion in each group as a stacked bar.
export function mosaic2x2({ a, b, c, d, n1, n2 }, { labels = ['Group 1', 'Group 2'] } = {}) {
  const W = 420, H = 230; const { c: cv, x, P } = canvas(W, H);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, H);
  const groups = [{ ev: a, n: n1, label: labels[0] }, { ev: c, n: n2, label: labels[1] }];
  const barW = 150, gap = 70, left = 60, top = 26, barH = 150;
  groups.forEach((g, i) => {
    const gx = left + i * (barW + gap), r = g.n ? g.ev / g.n : 0, eh = barH * r;
    x.fillStyle = P.A; x.fillRect(gx, top + (barH - eh), barW, eh);
    x.fillStyle = P.grid; x.fillRect(gx, top, barW, barH - eh);
    x.strokeStyle = P.mut; x.lineWidth = 1; x.strokeRect(gx, top, barW, barH);
    x.fillStyle = '#fff'; x.font = '700 14px system-ui, sans-serif'; x.textAlign = 'center';
    if (eh > 20) x.fillText(`${(r * 100).toFixed(1)}%`, gx + barW / 2, top + (barH - eh) + eh / 2);
    x.fillStyle = P.ink; x.fillText(g.label, gx + barW / 2, top + barH + 16); x.font = '11px system-ui, sans-serif'; x.fillStyle = P.mut;
    x.fillText(`${g.ev} / ${g.n} events`, gx + barW / 2, top + barH + 32);
  });
  x.textAlign = 'left'; x.fillStyle = P.mut; x.font = '11px system-ui, sans-serif'; x.fillText('Filled = event rate', 12, 14);
  return cv;
}

// Two-group normal-distribution overlay from mean & SD (a picture of the groups, assuming roughly normal data).
export function meansDist(g1, g2, { labels = ['Group 1', 'Group 2'] } = {}) {
  const W = 480, H = 240; const { c, x, P } = canvas(W, H);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, H);
  const gs = [{ m: +g1.mean, s: +g1.sd, c: P.A, label: labels[0] }, { m: +g2.mean, s: +g2.sd, c: P.C, label: labels[1] }].filter(g => Number.isFinite(g.m) && g.s > 0);
  if (!gs.length) return c;
  const lo = Math.min(...gs.map(g => g.m - 4 * g.s)), hi = Math.max(...gs.map(g => g.m + 4 * g.s)), span = (hi - lo) || 1;
  const L = 36, R = 12, T = 30, B = 40, pw = W - L - R, ph = H - T - B;
  const pdf = (v, m, s) => Math.exp(-0.5 * ((v - m) / s) ** 2) / (s * Math.sqrt(2 * Math.PI));
  const peak = Math.max(...gs.map(g => pdf(g.m, g.m, g.s)));
  const X = v => L + (v - lo) / span * pw, Y = p => T + ph - p / peak * ph;
  x.strokeStyle = P.grid; x.beginPath(); x.moveTo(L, T + ph); x.lineTo(L + pw, T + ph); x.stroke();
  gs.forEach(g => {
    x.beginPath(); for (let i = 0; i <= 120; i++) { const v = lo + span * i / 120; const px = X(v), py = Y(pdf(v, g.m, g.s)); i ? x.lineTo(px, py) : x.moveTo(px, py); }
    x.strokeStyle = g.c; x.lineWidth = 2; x.stroke(); x.lineTo(X(g.m + 4 * g.s), T + ph); x.lineTo(X(g.m - 4 * g.s), T + ph); x.closePath(); x.globalAlpha = 0.12; x.fillStyle = g.c; x.fill(); x.globalAlpha = 1;
    x.strokeStyle = g.c; x.setLineDash([4, 3]); x.beginPath(); x.moveTo(X(g.m), Y(pdf(g.m, g.m, g.s))); x.lineTo(X(g.m), T + ph); x.stroke(); x.setLineDash([]);
  });
  x.font = '11px system-ui, sans-serif'; x.textAlign = 'center'; x.fillStyle = P.mut;
  [lo, (lo + hi) / 2, hi].forEach(v => x.fillText(fmt(v, 1), X(v), T + ph + 16));
  let ly = 16; gs.forEach(g => { x.fillStyle = g.c; x.fillRect(L + 4, ly - 4, 10, 10); x.fillStyle = P.ink; x.textAlign = 'left'; x.fillText(`${g.label} (M=${fmt(g.m, 1)}, SD=${fmt(g.s, 1)})`, L + 20, ly); ly += 0; x.textAlign = 'center'; });
  return c;
}

// Funnel plot for a meta-analysis: effect (x) vs standard error (y, small SE at top). Pseudo 95% CI funnel.
export function funnel(studies, pooled, { log = false } = {}) {
  const W = 440, H = 320; const { c, x, P } = canvas(W, H);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, H);
  const pts = studies.map(s => ({ e: log ? Math.log(s.est) : s.est, se: s.sei })).filter(p => Number.isFinite(p.e) && Number.isFinite(p.se));
  if (!pts.length) return c;
  const centre = log ? Math.log(pooled.est) : pooled.est, zc = 1.959964;
  const maxSE = Math.max(...pts.map(p => p.se)) * 1.1, halfW = zc * maxSE;
  const lo = centre - halfW * 1.2, hi = centre + halfW * 1.2, span = (hi - lo) || 1;
  const L = 44, R = 16, T = 24, B = 40, pw = W - L - R, ph = H - T - B;
  const X = e => L + (e - lo) / span * pw, Y = se => T + (se / maxSE) * ph;
  // funnel lines
  x.strokeStyle = P.grid; x.setLineDash([5, 4]); x.beginPath(); x.moveTo(X(centre), Y(0)); x.lineTo(X(centre - halfW), Y(maxSE)); x.moveTo(X(centre), Y(0)); x.lineTo(X(centre + halfW), Y(maxSE)); x.stroke(); x.setLineDash([]);
  x.strokeStyle = P.A; x.beginPath(); x.moveTo(X(centre), T); x.lineTo(X(centre), T + ph); x.stroke();
  pts.forEach(p => { x.fillStyle = P.C; x.globalAlpha = .7; x.beginPath(); x.arc(X(p.e), Y(p.se), 5, 0, 7); x.fill(); x.globalAlpha = 1; });
  x.strokeStyle = P.grid; x.beginPath(); x.moveTo(L, T); x.lineTo(L, T + ph); x.lineTo(L + pw, T + ph); x.stroke();
  x.fillStyle = P.mut; x.font = '11px system-ui, sans-serif'; x.textAlign = 'center';
  x.fillText(log ? 'Effect (log scale)' : 'Effect', L + pw / 2, H - 8);
  x.save(); x.translate(12, T + ph / 2); x.rotate(-Math.PI / 2); x.fillText('Standard error', 0, 0); x.restore();
  x.textAlign = 'left'; return c;
}

// Histogram of a list of numbers (e.g. sample sizes, p-values across studies). Bars are counts per bin; nothing invented.
export function histogram(values, { title = '', bins = 0, xlabel = '', color } = {}) {
  const W = 460, H = 300; const { c, x, P } = canvas(W, H);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, H);
  const vals = (values || []).map(Number).filter(Number.isFinite);
  x.fillStyle = P.ink; x.font = `700 14px ${vcss('--font-head') || 'system-ui, sans-serif'}`; x.textAlign = 'left'; x.fillText(title, 12, 16);
  if (vals.length < 1) { x.fillStyle = P.mut; x.font = '12px system-ui, sans-serif'; x.fillText('No values to plot.', 12, 40); return c; }
  const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1;
  const k = bins || Math.max(4, Math.min(16, Math.ceil(Math.sqrt(vals.length))));
  const counts = new Array(k).fill(0);
  for (const v of vals) { const b = Math.min(k - 1, Math.floor((v - lo) / span * k)); counts[b]++; }
  const top = Math.max(1, ...counts);
  const L = 40, R = 14, T = 30, B = 42, pw = W - L - R, ph = H - T - B, bw = pw / k;
  x.strokeStyle = P.grid; x.beginPath(); x.moveTo(L, T); x.lineTo(L, T + ph); x.lineTo(L + pw, T + ph); x.stroke();
  x.fillStyle = color || P.A;
  counts.forEach((n, i) => { const bh = ph * n / top; x.fillRect(L + i * bw + 1, T + ph - bh, bw - 2, bh);
    if (n) { x.fillStyle = P.mut; x.font = '10px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText(String(n), L + i * bw + bw / 2, T + ph - bh - 7); x.fillStyle = color || P.A; } });
  x.fillStyle = P.mut; x.font = '10px system-ui, sans-serif'; x.textAlign = 'center';
  for (let i = 0; i <= k; i += Math.ceil(k / 6)) x.fillText(fmt(lo + span * i / k, Math.abs(hi) < 10 ? 2 : 0), L + i * bw, T + ph + 14);
  if (xlabel) { x.fillText(xlabel, L + pw / 2, H - 10); }
  x.textAlign = 'left'; return c;
}

// Horizontal bar chart for categories. rows = [{label, value}]. Good for counts/means by group.
export function barChart(rows, { title = '', unit = '', color, maxBars = 18 } = {}) {
  const data = (rows || []).filter(r => Number.isFinite(+r.value)).slice(0, maxBars).map(r => ({ label: String(r.label), value: +r.value }));
  const W = 560, rowH = 26, top = title ? 40 : 16, bottom = 16, H = top + Math.max(1, data.length) * rowH + bottom;
  const { c, x, P } = canvas(W, H);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, H);
  if (title) { x.fillStyle = P.ink; x.font = `700 14px ${vcss('--font-head') || 'system-ui, sans-serif'}`; x.fillText(title, 12, 20); }
  if (!data.length) { x.fillStyle = P.mut; x.font = '12px system-ui, sans-serif'; x.fillText('No values to plot.', 12, top + 10); return c; }
  const labelW = 170, plotL = labelW + 12, plotR = W - 54;
  const max = Math.max(...data.map(r => Math.abs(r.value)), 1);
  data.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2;
    x.fillStyle = P.mut; x.font = '12px system-ui, sans-serif'; x.textAlign = 'right';
    x.fillText(r.label.length > 24 ? r.label.slice(0, 23) + '…' : r.label, labelW, y);
    const bw = (Math.abs(r.value) / max) * (plotR - plotL);
    x.fillStyle = color || P.C; x.fillRect(plotL, y - 8, bw, 16);
    x.fillStyle = P.ink; x.textAlign = 'left'; x.fillText(fmt(r.value, Math.abs(r.value) < 10 ? 2 : 0) + (unit ? ' ' + unit : ''), plotL + bw + 6, y);
  });
  x.textAlign = 'left'; return c;
}

// Line chart over an ordered numeric x (e.g. years). points = [{x, y}].
export function lineChart(points, { title = '', xlabel = '', ylabel = '', color } = {}) {
  const pts = (points || []).map(p => ({ x: +p.x, y: +p.y })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x);
  const W = 520, H = 300; const { c, x, P } = canvas(W, H);
  x.fillStyle = P.paper; x.fillRect(0, 0, W, H);
  if (title) { x.fillStyle = P.ink; x.font = `700 14px ${vcss('--font-head') || 'system-ui, sans-serif'}`; x.fillText(title, 12, 18); }
  if (pts.length < 2) { x.fillStyle = P.mut; x.font = '12px system-ui, sans-serif'; x.fillText('Not enough points to plot a line.', 12, 44); return c; }
  const L = 46, R = 16, T = 34, B = 40, pw = W - L - R, ph = H - T - B;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const xlo = Math.min(...xs), xhi = Math.max(...xs), ylo = Math.min(0, ...ys), yhi = Math.max(...ys);
  const sx = v => L + (v - xlo) / ((xhi - xlo) || 1) * pw, sy = v => T + ph - (v - ylo) / ((yhi - ylo) || 1) * ph;
  x.strokeStyle = P.grid; x.beginPath(); x.moveTo(L, T); x.lineTo(L, T + ph); x.lineTo(L + pw, T + ph); x.stroke();
  x.strokeStyle = color || P.A; x.lineWidth = 2; x.beginPath();
  pts.forEach((p, i) => { const X = sx(p.x), Y = sy(p.y); i ? x.lineTo(X, Y) : x.moveTo(X, Y); });
  x.stroke(); x.fillStyle = color || P.A;
  pts.forEach(p => { x.beginPath(); x.arc(sx(p.x), sy(p.y), 3, 0, 7); x.fill(); });
  x.fillStyle = P.mut; x.font = '10px system-ui, sans-serif'; x.textAlign = 'center';
  const step = Math.max(1, Math.ceil((xhi - xlo) / 8));
  for (let v = xlo; v <= xhi; v += step) x.fillText(String(Math.round(v)), sx(v), T + ph + 14);
  x.textAlign = 'right'; for (let i = 0; i <= 4; i++) { const v = ylo + (yhi - ylo) * i / 4; x.fillText(fmt(v, Math.abs(yhi) < 10 ? 1 : 0), L - 6, sy(v)); }
  if (xlabel) { x.textAlign = 'center'; x.fillText(xlabel, L + pw / 2, H - 8); }
  x.textAlign = 'left'; return c;
}

// Tiny inline sparkline. Returns a small canvas.
export function sparkline(values, { w = 90, h = 24, color } = {}) {
  const vals = (values || []).map(Number).filter(Number.isFinite);
  const { c, x, P } = canvas(w, h);
  x.clearRect(0, 0, w, h);
  if (vals.length < 2) return c;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1;
  x.strokeStyle = color || P.C; x.lineWidth = 1.5; x.beginPath();
  vals.forEach((v, i) => { const X = 2 + i / (vals.length - 1) * (w - 4), Y = h - 2 - (v - lo) / span * (h - 4); i ? x.lineTo(X, Y) : x.moveTo(X, Y); });
  x.stroke();
  const lastX = w - 2, lastY = h - 2 - (vals.at(-1) - lo) / span * (h - 4);
  x.fillStyle = color || P.C; x.beginPath(); x.arc(lastX, lastY, 2, 0, 7); x.fill();
  return c;
}
