// Charts and diagrams for grey-literature articles.
// - chartSVG(spec): bar / column / line / area / pie / doughnut / scatter from { type, title, cats[], series[{name, values[]}] }.
// - diagramSVG(spec): SmartArt-style process, cycle, hierarchy and list diagrams from { kind, title, items[{text, level}] }.
// - parseDocxChart(xml) / parseSmartArt(xml): read Word's chart XML (cached values) and SmartArt data XML into those specs.
// - svgToPng(svg): rasterise for upload as a figure image (the published figure is an ordinary hosted PNG).
// Everything is drawn from data, with text escaped; nothing from the document is injected as markup.

const PALETTE = ['#4f8cff', '#e0563f', '#2fb38a', '#f0a531', '#8f6be8', '#e05ca8', '#3cb7d6', '#9aa63a'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => { const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : a >= 1e4 ? (n / 1e3).toFixed(0) + 'k' : a >= 100 ? Math.round(n).toString() : Number(n.toFixed(2)).toString(); };
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

export const CHART_TYPES = [['column', 'Column'], ['bar', 'Bar'], ['line', 'Line'], ['area', 'Area'], ['pie', 'Pie'], ['doughnut', 'Doughnut'], ['scatter', 'Scatter']];
export const DIAGRAM_KINDS = [['process', 'Process (steps)'], ['cycle', 'Cycle'], ['hierarchy', 'Hierarchy'], ['list', 'List (blocks)']];

// "Nice" axis ticks.
function ticks(min, max, n = 5) {
  if (min === max) { max = min + 1; }
  const span = max - min, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => span / s <= n) || 10 * mag;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const out = []; for (let v = lo; v <= hi + step / 2; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

export function chartSVG(spec, { width = 760, height = 440 } = {}) {
  const type = spec.type || 'column';
  const series = (spec.series || []).filter(s => s && Array.isArray(s.values)).map(s => ({ name: s.name || '', values: s.values.map(v => Number(v)) }));
  const cats = (spec.cats || []).map(String);
  const W = width, H = height, titleH = spec.title ? 34 : 10;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Segoe UI, Arial, sans-serif">`, `<rect width="${W}" height="${H}" fill="#ffffff"/>`];
  if (spec.title) parts.push(`<text x="${W / 2}" y="24" text-anchor="middle" font-size="17" font-weight="700" fill="#1d2433">${esc(clip(spec.title, 90))}</text>`);
  if (!series.length) { parts.push(`<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="14" fill="#667">No data</text></svg>`); return parts.join(''); }
  const legendH = series.length > 1 || type === 'pie' || type === 'doughnut' ? 28 : 0;

  if (type === 'pie' || type === 'doughnut') {
    const vals = series[0].values.map(v => (isFinite(v) && v > 0 ? v : 0)), total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = W * 0.36, cy = titleH + (H - titleH) / 2, r = Math.min(W * 0.3, (H - titleH) / 2 - 14), ir = type === 'doughnut' ? r * 0.55 : 0;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2, large = a1 - a0 > Math.PI ? 1 : 0, col = PALETTE[i % PALETTE.length];
      const p = (ang, rad) => `${(cx + rad * Math.cos(ang)).toFixed(2)} ${(cy + rad * Math.sin(ang)).toFixed(2)}`;
      if (v > 0) {
        if (vals.filter(x => x > 0).length === 1) parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}"/>`);
        else parts.push(`<path d="M ${p(a0, r)} A ${r} ${r} 0 ${large} 1 ${p(a1, r)} ${ir ? `L ${p(a1, ir)} A ${ir} ${ir} 0 ${large} 0 ${p(a0, ir)}` : `L ${cx} ${cy}`} Z" fill="${col}" stroke="#fff" stroke-width="2"/>`);
        const mid = (a0 + a1) / 2, pct = Math.round((v / total) * 100);
        if (pct >= 4) parts.push(`<text x="${cx + (ir ? (r + ir) / 2 : r * 0.62) * Math.cos(mid)}" y="${cy + (ir ? (r + ir) / 2 : r * 0.62) * Math.sin(mid) + 5}" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">${pct}%</text>`);
      }
      a0 = a1;
    });
    if (ir) parts.push(`<circle cx="${cx}" cy="${cy}" r="${ir - 1}" fill="#fff"/>`);
    // legend on the right
    const lx = W * 0.7; let ly = titleH + 20;
    vals.forEach((v, i) => { if (ly > H - 10) return; parts.push(`<rect x="${lx}" y="${ly - 11}" width="13" height="13" rx="3" fill="${PALETTE[i % PALETTE.length]}"/><text x="${lx + 20}" y="${ly}" font-size="13" fill="#1d2433">${esc(clip(cats[i] || `Item ${i + 1}`, 26))} (${fmt(v)})</text>`); ly += 22; });
    parts.push('</svg>'); return parts.join('');
  }

  const horiz = type === 'bar', scatter = type === 'scatter';
  const all = series.flatMap(s => s.values).filter(isFinite);
  const t = ticks(Math.min(0, ...all), Math.max(0, ...all));
  const vmin = t[0], vmax = t[t.length - 1];
  const L = horiz ? Math.min(180, 14 + 7 * Math.max(...cats.map(c => clip(c, 26).length), 3)) : 58, R = 18, T = titleH + 10, B = 46 + legendH;
  const pw = W - L - R, ph = H - T - B;
  const n = Math.max(cats.length, ...series.map(s => s.values.length));
  const valPos = v => horiz ? L + ((v - vmin) / (vmax - vmin)) * pw : T + ph - ((v - vmin) / (vmax - vmin)) * ph;
  // grid + value axis
  for (const v of t) {
    const p = valPos(v);
    parts.push(horiz ? `<line x1="${p}" y1="${T}" x2="${p}" y2="${T + ph}" stroke="#e3e7ef"/><text x="${p}" y="${T + ph + 18}" text-anchor="middle" font-size="12" fill="#556">${fmt(v)}</text>`
      : `<line x1="${L}" y1="${p}" x2="${L + pw}" y2="${p}" stroke="#e3e7ef"/><text x="${L - 8}" y="${p + 4}" text-anchor="end" font-size="12" fill="#556">${fmt(v)}</text>`);
  }
  const zero = valPos(Math.max(vmin, Math.min(0, vmax)));
  parts.push(horiz ? `<line x1="${zero}" y1="${T}" x2="${zero}" y2="${T + ph}" stroke="#9aa3b5"/>` : `<line x1="${L}" y1="${zero}" x2="${L + pw}" y2="${zero}" stroke="#9aa3b5"/>`);
  const band = (horiz ? ph : pw) / Math.max(1, n);
  const catPos = i => (horiz ? T : L) + band * (i + 0.5);
  // category labels
  if (!scatter) cats.slice(0, n).forEach((c, i) => {
    const every = Math.ceil(n / (horiz ? 30 : 14));
    if (i % every) return;
    parts.push(horiz ? `<text x="${L - 8}" y="${catPos(i) + 4}" text-anchor="end" font-size="12" fill="#334">${esc(clip(c, 26))}</text>`
      : `<text x="${catPos(i)}" y="${T + ph + 18}" text-anchor="middle" font-size="12" fill="#334">${esc(clip(c, Math.max(6, Math.floor(band / 7))))}</text>`);
  });
  if (type === 'column' || type === 'bar') {
    const k = series.length, bw = Math.max(2, (band * 0.76) / k);
    series.forEach((s, si) => s.values.forEach((v, i) => {
      if (!isFinite(v)) return;
      const off = -band * 0.38 + bw * si, a = valPos(0 < vmin ? vmin : 0 > vmax ? vmax : 0), b = valPos(v), col = PALETTE[si % PALETTE.length];
      parts.push(horiz ? `<rect x="${Math.min(a, b)}" y="${catPos(i) + off}" width="${Math.abs(b - a)}" height="${bw - 1}" rx="2" fill="${col}"/>`
        : `<rect x="${catPos(i) + off}" y="${Math.min(a, b)}" width="${bw - 1}" height="${Math.abs(b - a)}" rx="2" fill="${col}"/>`);
    }));
  } else if (scatter) {
    // scatter: cats hold x values (numbers); each series' values are y
    const xs = cats.map(Number).filter(isFinite), xt = ticks(Math.min(...xs, 0), Math.max(...xs, 1));
    const xPos = x => L + ((x - xt[0]) / (xt[xt.length - 1] - xt[0])) * pw;
    for (const x of xt) parts.push(`<text x="${xPos(x)}" y="${T + ph + 18}" text-anchor="middle" font-size="12" fill="#556">${fmt(x)}</text>`);
    series.forEach((s, si) => s.values.forEach((v, i) => { const x = Number(cats[i]); if (isFinite(v) && isFinite(x)) parts.push(`<circle cx="${xPos(x)}" cy="${valPos(v)}" r="5" fill="${PALETTE[si % PALETTE.length]}" fill-opacity=".85"/>`); }));
  } else {
    series.forEach((s, si) => {
      const pts = s.values.map((v, i) => (isFinite(v) ? [catPos(i), valPos(v)] : null)).filter(Boolean), col = PALETTE[si % PALETTE.length];
      if (!pts.length) return;
      if (type === 'area') parts.push(`<path d="M ${pts[0][0]} ${zero} ${pts.map(p => `L ${p[0]} ${p[1]}`).join(' ')} L ${pts[pts.length - 1][0]} ${zero} Z" fill="${col}" fill-opacity=".25"/>`);
      parts.push(`<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round"/>`);
      if (pts.length <= 40) pts.forEach(p => parts.push(`<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${col}"/>`));
    });
  }
  if (legendH) {
    let lx = L, ly = H - 14;
    series.forEach((s, i) => { const label = clip(s.name || `Series ${i + 1}`, 28); parts.push(`<rect x="${lx}" y="${ly - 11}" width="13" height="13" rx="3" fill="${PALETTE[i % PALETTE.length]}"/><text x="${lx + 19}" y="${ly}" font-size="13" fill="#1d2433">${esc(label)}</text>`); lx += 34 + label.length * 7.2; });
  }
  parts.push('</svg>');
  return parts.join('');
}

// Wrap text into lines of at most `max` characters.
function wrap(text, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean), lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
}
const boxText = (cx, cy, text, max, size = 13, fill = '#fff') => {
  const lines = wrap(text, max), lh = size + 3, y0 = cy - ((lines.length - 1) * lh) / 2 + size / 3;
  return lines.map((l, i) => `<text x="${cx}" y="${y0 + i * lh}" text-anchor="middle" font-size="${size}" font-weight="600" fill="${fill}">${esc(l)}</text>`).join('');
};

export function diagramSVG(spec, { width = 760 } = {}) {
  const kind = spec.kind || 'process';
  const items = (spec.items || []).map(x => (typeof x === 'string' ? { text: x, level: 0 } : x)).filter(x => String(x.text || '').trim()).slice(0, 24);
  const W = width, titleH = spec.title ? 36 : 8;
  const head = h => [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" font-family="Segoe UI, Arial, sans-serif">`, `<rect width="${W}" height="${h}" fill="#ffffff"/>`,
    spec.title ? `<text x="${W / 2}" y="25" text-anchor="middle" font-size="17" font-weight="700" fill="#1d2433">${esc(clip(spec.title, 90))}</text>` : '',
    '<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#8a94a8"/></marker></defs>'];
  if (!items.length) return head(120).concat([`<text x="${W / 2}" y="80" text-anchor="middle" font-size="14" fill="#667">No items</text></svg>`]).join('');

  if (kind === 'cycle') {
    const n = items.length, H = Math.max(360, 300 + n * 8) + titleH, cx = W / 2, cy = titleH + (H - titleH) / 2, R = Math.min(W / 2 - 110, (H - titleH) / 2 - 60), bw = 150, bh = 62;
    const out = head(H);
    const pos = i => { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; return [cx + R * Math.cos(a), cy + R * Math.sin(a), a]; };
    for (let i = 0; i < n; i++) {
      const [, , a0] = pos(i), a1 = a0 + (Math.PI * 2) / n, ra = R, m0 = a0 + 0.32, m1 = a1 - 0.32;
      out.push(`<path d="M ${cx + ra * Math.cos(m0)} ${cy + ra * Math.sin(m0)} A ${ra} ${ra} 0 0 1 ${cx + ra * Math.cos(m1)} ${cy + ra * Math.sin(m1)}" fill="none" stroke="#8a94a8" stroke-width="2" marker-end="url(#ar)"/>`);
    }
    items.forEach((it, i) => { const [x, y] = pos(i); out.push(`<rect x="${x - bw / 2}" y="${y - bh / 2}" width="${bw}" height="${bh}" rx="14" fill="${PALETTE[i % PALETTE.length]}"/>`, boxText(x, y, it.text, 20)); });
    out.push('</svg>'); return out.join('');
  }

  if (kind === 'hierarchy') {
    // build a tree from levels (0 = root level)
    const roots = [], stack = [];
    for (const it of items) {
      const node = { text: it.text, kids: [] }, lv = Math.max(0, Math.min(5, it.level || 0));
      while (stack.length > lv) stack.pop();
      if (!stack.length) roots.push(node); else stack[stack.length - 1].kids.push(node);
      stack.push(node);
    }
    const levels = []; const walk = (nd, d) => { (levels[d] ||= []).push(nd); nd.kids.forEach(k => walk(k, d + 1)); }; roots.forEach(r => walk(r, 0));
    const leaves = nd => (nd.kids.length ? nd.kids.reduce((a, k) => a + leaves(k), 0) : 1);
    const total = roots.reduce((a, r) => a + leaves(r), 0), colW = (W - 40) / Math.max(1, total);
    const bw = Math.min(170, colW - 12), bh = 58, gapY = 92, H = titleH + 24 + levels.length * gapY;
    const out = head(H); let cursor = 20;
    const place = (nd, d) => {
      if (!nd.kids.length) { nd.x = cursor + colW / 2; cursor += colW; } else { nd.kids.forEach(k => place(k, d + 1)); nd.x = (nd.kids[0].x + nd.kids[nd.kids.length - 1].x) / 2; }
      nd.y = titleH + 16 + d * gapY + bh / 2; nd.d = d;
    };
    roots.forEach(r => place(r, 0));
    const draw = nd => { nd.kids.forEach(k => { out.push(`<path d="M ${nd.x} ${nd.y + bh / 2} V ${(nd.y + k.y) / 2} H ${k.x} V ${k.y - bh / 2}" fill="none" stroke="#8a94a8" stroke-width="2"/>`); draw(k); }); };
    roots.forEach(draw);
    const paint = nd => { out.push(`<rect x="${nd.x - bw / 2}" y="${nd.y - bh / 2}" width="${bw}" height="${bh}" rx="12" fill="${PALETTE[nd.d % PALETTE.length]}"/>`, boxText(nd.x, nd.y, nd.text, Math.max(8, Math.floor(bw / 8.2)))); nd.kids.forEach(paint); };
    roots.forEach(paint);
    out.push('</svg>'); return out.join('');
  }

  if (kind === 'list') {
    const cols = Math.min(3, items.length), rows = Math.ceil(items.length / cols), bw = (W - 40 - (cols - 1) * 14) / cols, bh = 76, H = titleH + 16 + rows * (bh + 14);
    const out = head(H);
    items.forEach((it, i) => { const c = i % cols, r = Math.floor(i / cols), x = 20 + c * (bw + 14), y = titleH + 10 + r * (bh + 14); out.push(`<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="14" fill="${PALETTE[i % PALETTE.length]}"/>`, boxText(x + bw / 2, y + bh / 2, it.text, Math.floor(bw / 8.4))); });
    out.push('</svg>'); return out.join('');
  }

  // process: left-to-right chevron steps, wrapping onto rows of up to 4
  const per = Math.min(4, items.length), rows = Math.ceil(items.length / per), gap = 34, bw = (W - 40 - (per - 1) * gap) / per, bh = 80, H = titleH + 16 + rows * (bh + 30);
  const out = head(H);
  items.forEach((it, i) => {
    const c = i % per, r = Math.floor(i / per), x = 20 + c * (bw + gap), y = titleH + 10 + r * (bh + 30);
    out.push(`<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="14" fill="${PALETTE[i % PALETTE.length]}"/>`,
      `<text x="${x + 12}" y="${y + 18}" font-size="11" font-weight="800" fill="#fff" fill-opacity=".85">${i + 1}</text>`, boxText(x + bw / 2, y + bh / 2 + 4, it.text, Math.floor(bw / 8.4)));
    if (i < items.length - 1 && c < per - 1) out.push(`<line x1="${x + bw + 4}" y1="${y + bh / 2}" x2="${x + bw + gap - 6}" y2="${y + bh / 2}" stroke="#8a94a8" stroke-width="2.5" marker-end="url(#ar)"/>`);
  });
  out.push('</svg>');
  return out.join('');
}

// SVG string -> PNG data URL (2x for crisp text).
export function svgToPng(svg, scale = 2) {
  return new Promise((resolve, reject) => {
    const m = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/); const w = m ? +m[1] : 760, hgt = m ? +m[2] : 440;
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = w * scale; c.height = hgt * scale; const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height); resolve(c.toDataURL('image/png')); };
    img.onerror = () => reject(new Error('Could not draw the chart'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

// ---------- Word (.docx) chart XML -> chart spec ----------
const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const kids = (el, name, ns = C_NS) => (el ? [...el.getElementsByTagNameNS(ns, name)] : []);
const first = (el, name, ns = C_NS) => kids(el, name, ns)[0] || null;
const cachePts = el => { if (!el) return []; const pts = kids(el, 'pt'); const out = []; for (const p of pts) out[+p.getAttribute('idx') || 0] = first(p, 'v')?.textContent ?? ''; return out; };

export function parseDocxChart(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const plot = first(doc, 'plotArea'); if (!plot) return null;
  const MAP = { barChart: null, bar3DChart: null, lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', ofPieChart: 'pie', doughnutChart: 'doughnut', scatterChart: 'scatter', radarChart: 'line', bubbleChart: 'scatter' };
  let typeEl = null, type = 'column';
  for (const k of Object.keys(MAP)) { const e = first(plot, k); if (e) { typeEl = e; type = MAP[k] || ((first(e, 'barDir')?.getAttribute('val') || 'col') === 'bar' ? 'bar' : 'column'); break; } }
  if (!typeEl) return null;
  let cats = [];
  const series = kids(typeEl, 'ser').map((ser, i) => {
    const name = cachePts(first(first(ser, 'tx'), 'strCache')).join(' ') || first(first(ser, 'tx'), 'v')?.textContent || `Series ${i + 1}`;
    const catEl = first(ser, type === 'scatter' ? 'xVal' : 'cat'), valEl = first(ser, type === 'scatter' ? 'yVal' : 'val');
    const c = cachePts(first(catEl, 'strCache') || first(catEl, 'numCache') || first(catEl, 'multiLvlStrCache'));
    if (c.length > cats.length) cats = c;
    return { name, values: cachePts(first(valEl, 'numCache')).map(v => (v === '' || v == null ? NaN : Number(v))) };
  }).filter(s => s.values.length);
  if (!series.length) return null;
  const title = kids(first(doc, 'title'), 't', A_NS).map(t => t.textContent).join('').trim() || (series.length === 1 && type !== 'pie' ? '' : '');
  return { type, title, cats: cats.map(c => c ?? ''), series };
}

// ---------- Word SmartArt data XML -> diagram spec ----------
const D_NS = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
export function parseSmartArt(xml, layoutHint = '') {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const pts = new Map();
  for (const pt of doc.getElementsByTagNameNS(D_NS, 'pt')) {
    const t = pt.getAttribute('type') || 'node';
    if (t !== 'node' && t !== 'doc') continue;
    const text = [...pt.getElementsByTagNameNS(A_NS, 't')].map(x => x.textContent).join('').replace(/\s+/g, ' ').trim();
    pts.set(pt.getAttribute('modelId'), { type: t, text, kids: [] });
  }
  const docPt = [...pts.values()].find(p => p.type === 'doc');
  const cx = [...doc.getElementsByTagNameNS(D_NS, 'cxn')].filter(c => !c.getAttribute('type') || c.getAttribute('type') === 'parOf')
    .map(c => ({ src: c.getAttribute('srcId'), dst: c.getAttribute('destId'), ord: +(c.getAttribute('srcOrd') || 0) })).sort((a, b) => a.ord - b.ord);
  const hasParent = new Set();
  for (const c of cx) { const s = pts.get(c.src), d = pts.get(c.dst); if (s && d) { s.kids.push(d); hasParent.add(c.dst); } }
  const top = docPt ? docPt.kids : [...pts.entries()].filter(([id, p]) => !hasParent.has(id) && p.type === 'node').map(([, p]) => p);
  const items = []; const walk = (nd, lv) => { if (nd.text) items.push({ text: nd.text, level: lv }); nd.kids.forEach(k => walk(k, nd.text ? lv + 1 : lv)); };
  top.forEach(t => walk(t, 0));
  if (!items.length) return null;
  const hint = String(layoutHint).toLowerCase();
  const kind = /cycle|circle|radial/.test(hint) ? 'cycle' : /hierarchy|org|tree/.test(hint) || items.some(x => x.level > 0) ? 'hierarchy' : /process|arrow|chevron|step|flow/.test(hint) ? 'process' : 'list';
  return { kind, title: '', items };
}

// Plain-text data entry for the chart builder: first row = header (blank/label, series names); each next row = category, values.
export function parseChartTable(text) {
  const rows = String(text || '').split(/\r?\n/).map(r => r.split(/\t|,|;/).map(c => c.trim())).filter(r => r.some(Boolean));
  if (rows.length < 2) return { cats: [], series: [] };
  const head = rows[0], body = rows.slice(1);
  const series = head.slice(1).map((name, j) => ({ name: name || `Series ${j + 1}`, values: body.map(r => { const v = parseFloat(String(r[j + 1] || '').replace(/[^0-9.eE+-]/g, '')); return isFinite(v) ? v : NaN; }) }));
  return { cats: body.map(r => r[0] || ''), series: series.filter(s => s.values.some(isFinite)) };
}
export function chartTableText(spec) {
  const head = ['', ...(spec.series || []).map(s => s.name)].join(', ');
  return [head, ...(spec.cats || []).map((c, i) => [c, ...(spec.series || []).map(s => (isFinite(s.values[i]) ? s.values[i] : ''))].join(', '))].join('\n');
}
// Hierarchy/list entry: one item per line; leading spaces, "-" or "*" (2 spaces or 1 dash per level) set the level.
export function parseItems(text) {
  return String(text || '').split(/\r?\n/).map(l => { const m = l.match(/^(\s*)([-*•]*)\s*(.*)$/); const lv = Math.floor((m[1].replace(/\t/g, '  ').length) / 2) + m[2].length; return { text: m[3].trim(), level: lv }; }).filter(x => x.text);
}
export const itemsText = items => (items || []).map(x => '  '.repeat(x.level || 0) + x.text).join('\n');
