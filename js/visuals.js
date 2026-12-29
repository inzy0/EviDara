// Tables, charts and figures from the paper itself.
// - Tables and figures come straight from the open full text (Europe PMC JATS); nothing is redrawn or reworded.
// - Charts are drawn only from a table's own numbers (first number in each cell) and say so.
// - The reader can enlarge and zoom anything, mark table cells, draw over figures and write an explanation.
//   Those marks are the reader's own, saved only on this device, and always labelled as such.
import { h, store, toast } from './util.js';
import { tableEl } from './readerfmt.js';
import { figImg } from './figures.js';
import { sentences } from './study.js';
import * as FA from './figai.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const c of kids.flat()) if (c !== null && c !== undefined) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
};
const clip = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const btn = (label, onclick, extra = {}) => h('button', { class: 'vbtn', type: 'button', onclick, ...extra }, label);

// ---------- the reader's own notes (this device only) ----------
const NK = 'visnotes';
const allNotes = () => { const o = store.get(NK, {}); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; };
export function getNote(k) {
  const n = allNotes()[k];
  const base = { cells: {}, marks: [], text: '' };
  if (!n || typeof n !== 'object') return base;
  return { cells: n.cells && typeof n.cells === 'object' && !Array.isArray(n.cells) ? n.cells : {}, marks: Array.isArray(n.marks) ? n.marks : [], text: typeof n.text === 'string' ? n.text : '' };
}
function setNote(k, n) {
  const o = allNotes();
  const empty = !n.text && !Object.keys(n.cells).length && !n.marks.length;
  if (empty) delete o[k]; else o[k] = { cells: n.cells, marks: n.marks, text: n.text, at: Date.now() };
  const ks = Object.keys(o);
  if (ks.length > 400) ks.sort((a, b) => (o[a].at || 0) - (o[b].at || 0)).slice(0, ks.length - 400).forEach(x => delete o[x]);
  if (!store.set(NK, o)) toast('Could not save on this device (storage is full or blocked).');
}

// ---------- table data: merged cells expanded, numeric columns found ----------
function expandRows(rows) {
  const out = [];
  rows.forEach((r, ri) => {
    out[ri] = out[ri] || [];
    let c = 0;
    for (const cell of r) {
      while (out[ri][c] !== undefined) c++;
      const rs = cell.rs || 1, cs = cell.cs || 1;
      for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) { if (ri + dr >= rows.length) continue; (out[ri + dr] = out[ri + dr] || [])[c + dc] = cell.t || ''; }
      c += cs;
    }
  });
  return out.map(r => Array.from(r || [], x => x ?? ''));
}
// First number in a cell as written: "23.4 ± 5.1" -> 23.4, "12 (34%)" -> 12, "<0.001" -> 0.001, "1,204" -> 1204, "0·45" -> 0.45.
export const numOf = s => {
  const t = String(s ?? '').replace(/(\d)·(\d)/g, '$1.$2').replace(/[−–]/g, '-').replace(/(\d),(?=\d{3}(\D|$))/g, '$1').trim();
  const m = t.match(/^[<>≤≥~≈]?\s*(-?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
};
export function tableData(t) {
  const body = expandRows(t.rows || []);
  const head = expandRows(t.head || []);
  const width = Math.max(0, ...body.map(r => r.length), ...head.map(r => r.length));
  const cols = Array.from({ length: width }, (_, c) => {
    const parts = [];
    for (const r of head) { const x = String(r[c] || '').trim(); if (x && parts[parts.length - 1] !== x) parts.push(x); }
    return parts.join(' › ') || (c === 0 ? 'Row' : `Column ${c + 1}`);
  });
  const rows = []; let grp = '';
  (t.rows || []).forEach((r, i) => {
    if (r.length === 1 && (r[0].cs || 1) > 1) { grp = String(r[0].t || '').trim(); return; }
    const cells = body[i] || [];
    if (!cells.some(x => String(x).trim())) return;
    const own = String(cells[0] || '').trim();
    rows.push({ label: grp && own ? `${grp} › ${own}` : own || grp, cells });
  });
  const numeric = [];
  for (let c = 1; c < width; c++) {
    const vals = rows.map(r => String(r.cells[c] ?? '').trim()).filter(x => x && !/^([-–—]|n.?a.?|n.?r.?|nd|—)$/i.test(x));
    const n = vals.filter(x => numOf(x) !== null).length;
    if (n >= 2 && n / Math.max(1, vals.length) >= 0.6) numeric.push(c);
  }
  return { cols, rows, numeric };
}

// ---------- bar chart from a table's own numbers ----------
const PAL = ['var(--accent)', 'var(--accent-2)', '#d99a2b', '#3fa37c'];
export function barChart(td, colIdx, title = '') {
  const rows = td.rows.filter(r => colIdx.some(c => numOf(r.cells[c]) !== null)).slice(0, 40);
  const k = colIdx.length, bh = 15, gap = 12, rowH = k * bh + gap, labW = 250, plotW = 460, W = labW + plotW + 120;
  const top = k > 1 ? 34 : 12, H = top + rows.length * rowH + 30;
  const vals = rows.flatMap(r => colIdx.map(c => numOf(r.cells[c]))).filter(v => v !== null);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = (hi - lo) || 1;
  const x = v => labW + (v - lo) / span * plotW;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'vchart', role: 'img', 'aria-label': title || 'Bar chart of the table values' });
  if (k > 1) colIdx.forEach((c, i) => svg.append(
    sv('rect', { x: labW + i * 170, y: 8, width: 12, height: 12, rx: 3, style: `fill:${PAL[i]}` }),
    sv('text', { x: labW + i * 170 + 18, y: 18, class: 'vlab' }, sv('title', {}, td.cols[c]), clip(td.cols[c], 24))));
  svg.append(sv('line', { x1: x(0), x2: x(0), y1: top - 4, y2: H - 24, class: 'vaxis' }));
  rows.forEach((r, ri) => {
    const y0 = top + ri * rowH;
    svg.append(sv('text', { x: labW - 8, y: y0 + (k * bh) / 2 + 3, 'text-anchor': 'end', class: 'vlab' }, sv('title', {}, r.label), clip(r.label || '—', 38)));
    colIdx.forEach((c, i) => {
      const v = numOf(r.cells[c]); if (v === null) return;
      const y = y0 + i * bh, a = x(Math.min(0, v)), b = x(Math.max(0, v));
      svg.append(sv('rect', { x: a, y, width: Math.max(1.5, b - a), height: bh - 3, rx: 3, style: `fill:${PAL[i]}` }, sv('title', {}, `${r.label} · ${td.cols[c]}: ${r.cells[c]}`)));
      svg.append(v < 0 ? sv('text', { x: a - 5, y: y + bh - 5, 'text-anchor': 'end', class: 'vval' }, clip(r.cells[c], 24))
        : sv('text', { x: b + 5, y: y + bh - 5, class: 'vval' }, clip(r.cells[c], 24)));
    });
  });
  for (const v of [...new Set([lo, 0, hi])]) svg.append(sv('text', { x: x(v), y: H - 8, 'text-anchor': 'middle', class: 'vtick' }, String(+v.toPrecision(4))));
  return svg;
}
// Pick up to four numeric columns and draw them; the note says exactly what was drawn.
function chartPanel(t, td) {
  const chosen = [td.numeric[0]];
  const area = h('div', { class: 'vchartarea' });
  const chips = h('div', { class: 'chips vcols' });
  const draw = () => {
    chips.replaceChildren(h('span', { class: 'meta' }, 'Columns: '), ...td.numeric.map(c => h('button', { type: 'button', class: 'chip vchip' + (chosen.includes(c) ? ' on' : ''), 'aria-pressed': String(chosen.includes(c)), title: td.cols[c],
      onclick: () => { const i = chosen.indexOf(c); if (i >= 0) { if (chosen.length > 1) chosen.splice(i, 1); } else if (chosen.length < 4) chosen.push(c); else toast('Up to four columns at a time.'); draw(); } }, clip(td.cols[c], 30))));
    const svg = barChart(td, chosen, `${t.label || 'Table'}: ${chosen.map(c => td.cols[c]).join(', ')}`);
    area.replaceChildren(h('div', { class: 'vchartwrap', title: 'Click to enlarge', role: 'button', tabindex: 0, onclick: () => openViewer({ title: `Chart from ${t.label || 'the table'}`, node: svg.cloneNode(true), kind: 'chart' }) }, svg));
  };
  draw();
  return h('div', { class: 'vchartpanel' }, chips, area,
    h('p', { class: 'meta' }, `Drawn by Evidara from the numbers printed in ${t.label || 'this table'} (the first number in each cell). Spreads (±, ranges, CIs) are not drawn, and different columns can use different units. Check every value against the table.`));
}

// ---------- marks on table cells ----------
function cellOf(tbl, key) { const [r, c] = key.split(',').map(Number); return tbl.rows[r]?.cells[c] || null; }
function applyMarks(tbl, n) {
  tbl.querySelectorAll('.vmark').forEach(el => { el.classList.remove('vmark'); el.removeAttribute('data-n'); el.removeAttribute('title'); });
  sortedCells(n).forEach(([k, note], i) => { const el = cellOf(tbl, k); if (!el) return; el.classList.add('vmark'); el.dataset.n = String(i + 1); el.title = `Your note ${i + 1}: ${note}`; });
}
const sortedCells = n => Object.entries(n.cells).sort((a, b) => { const [ar, ac] = a[0].split(',').map(Number), [br, bc] = b[0].split(',').map(Number); return ar - br || ac - bc; });
function notesView(n, tbl) {
  const cells = sortedCells(n);
  if (!cells.length && !n.text && !n.marks.length) return [];
  return [h('div', { class: 'vnote' }, h('b', {}, 'Your notes'), h('span', { class: 'meta' }, ' · saved only on this device, not part of the paper'),
    n.text ? h('p', { class: 'vnote-text' }, n.text) : null,
    n.marks.length ? h('p', { class: 'meta' }, `${n.marks.length} drawing mark${n.marks.length === 1 ? '' : 's'} on this figure.`) : null,
    cells.length ? h('ol', { class: 'vcells' }, ...cells.map(([k, note]) => h('li', {}, h('span', { class: 'meta' }, `“${clip(tbl ? cellOf(tbl, k)?.textContent : k, 60)}” `), note))) : null)];
}

// ---------- drawing over figures ----------
function paint(c, m, w, hgt) {
  const P = (m.p || []).map(([a, b]) => [a * w, b * hgt]);
  c.save(); c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = c.fillStyle = m.c || '#e53935';
  if (m.t === 'text') {
    const fs = Math.max(12, Math.round(w * 0.024)); c.font = `700 ${fs}px system-ui, sans-serif`; c.lineWidth = Math.max(3, fs / 4); c.strokeStyle = 'rgba(255,255,255,.92)';
    const [x, y] = P[0] || [0, 0]; c.strokeText(m.s || '', x, y); c.fillText(m.s || '', x, y);
  } else if (m.t === 'arrow' && P.length >= 2) {
    const [a, b] = [P[0], P[P.length - 1]]; const lw = Math.max(2.5, w * 0.004); c.lineWidth = lw;
    c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), hl = lw * 5;
    c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(b[0] - hl * Math.cos(ang - 0.45), b[1] - hl * Math.sin(ang - 0.45)); c.lineTo(b[0] - hl * Math.cos(ang + 0.45), b[1] - hl * Math.sin(ang + 0.45)); c.closePath(); c.fill();
  } else if (P.length) {
    c.lineWidth = m.t === 'hl' ? Math.max(10, w * 0.022) : Math.max(2.5, w * 0.004);
    if (m.t === 'hl') c.globalAlpha = 0.35;
    c.beginPath(); c.moveTo(P[0][0], P[0][1]); for (const p of P.slice(1)) c.lineTo(p[0], p[1]); if (P.length === 1) c.lineTo(P[0][0] + 0.1, P[0][1]); c.stroke();
  }
  c.restore();
}
function figStage(img, key, { edit = false, onChange } = {}) {
  const cv = h('canvas', { class: 'vdraw', 'aria-hidden': 'true' });
  const el = h('div', { class: 'vfig' + (edit ? ' editing' : '') }, img, cv);
  let n = getNote(key), tool = null, color = '#e53935', cur = null;
  const redraw = () => {
    const w = img.offsetWidth, hh = img.offsetHeight; if (!w || !hh) return;
    const dpr = window.devicePixelRatio || 1; cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); cv.style.width = w + 'px'; cv.style.height = hh + 'px';
    const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, hh);
    for (const m of n.marks) paint(c, m, w, hh); if (cur) paint(c, cur, w, hh);
  };
  img.addEventListener('load', redraw);
  if ('ResizeObserver' in window) new ResizeObserver(redraw).observe(img);
  const save = () => { setNote(key, n); onChange?.(); };
  const pt = e => { const r = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
  if (edit) {
    cv.addEventListener('pointerdown', e => {
      if (!tool) return; e.preventDefault();
      const p = pt(e);
      if (tool === 'text') {
        const inp = h('input', { class: 'vtextin', type: 'text', maxlength: 120, placeholder: 'Type, then Enter', style: `left:${p[0] * 100}%;top:${p[1] * 100}%` });
        const done = ok => { if (ok && inp.value.trim()) { n.marks.push({ t: 'text', c: color, p: [p], s: inp.value.trim() }); save(); redraw(); } inp.remove(); };
        inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); });
        inp.addEventListener('blur', () => done(true));
        el.append(inp); setTimeout(() => inp.focus(), 0); return;
      }
      cv.setPointerCapture(e.pointerId); cur = { t: tool, c: color, p: [p] }; redraw();
    });
    cv.addEventListener('pointermove', e => { if (!cur) return; const p = pt(e); if (cur.t === 'arrow') cur.p = [cur.p[0], p]; else cur.p.push(p); redraw(); });
    const end = () => { if (!cur) return; cur.p = cur.p.map(([a, b]) => [+a.toFixed(4), +b.toFixed(4)]); if (cur.p.length > 400) cur.p = cur.p.filter((_, i) => i % Math.ceil(cur.p.length / 400) === 0); n.marks.push(cur); cur = null; save(); redraw(); };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  }
  return {
    el, redraw,
    setTool(t) { tool = t; el.classList.toggle('drawing', !!t); },
    setColor(c) { color = c; },
    undo() { n.marks.pop(); save(); redraw(); },
    clear() { n.marks = []; save(); redraw(); },
    reload() { n = getNote(key); redraw(); },
  };
}

// ---------- full-screen viewer: zoom, mark, draw, explain ----------
export function openViewer({ title, node, kind = 'chart', key = null, tbl = null, stage = null, onChange, startEdit = false, ai = null }) {
  let z = 1;
  const zoomTxt = h('span', { class: 'meta vzoom' }, '100%');
  const st = h('div', { class: 'vstage' }, node);
  const wrap = h('div', { class: 'vstagewrap' }, st);
  const setZ = v => { z = Math.min(4, Math.max(0.4, Math.round(v * 10) / 10)); st.style.zoom = String(z); zoomTxt.textContent = Math.round(z * 100) + '%'; stage?.redraw(); };
  wrap.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); setZ(z + (e.deltaY < 0 ? 0.1 : -0.1)); }, { passive: false });
  const tools = h('div', { class: 'vtools vbar' }, btn('−', () => setZ(z - 0.2), { 'aria-label': 'Zoom out' }), zoomTxt, btn('+', () => setZ(z + 0.2), { 'aria-label': 'Zoom in' }), btn('Fit', () => setZ(1)));
  const panel = h('div', { class: 'vpanel' });
  const fire = () => { onChange?.(); drawPanel(); };
  let editor = null, aiEl = null;
  const addNote = one => { const m = getNote(key); m.text = (m.text ? m.text + '\n' : '') + 'AI reading (estimate): ' + one; setNote(key, m); fire(); };
  const showAI = auto => { aiEl = FA.aiCard(ai.paper, key, ai.item, { auto, onAdd: addNote }); drawPanel(); aiEl.scrollIntoView?.({ block: 'nearest' }); };
  if (ai && key) { tools.append(h('span', { class: 'vsep' }), btn('✦ AI explain', () => showAI(true), { class: 'vbtn vai', title: 'What it shows, what it means, the idea, the mindset and what makes it distinctive' })); if (FA.cached(key)) aiEl = FA.aiCard(ai.paper, key, ai.item, { onAdd: addNote }); }
  // Explanation box (tables and figures only; charts are Evidara's drawing, not an item to annotate)
  const explain = () => {
    if (!key) return null;
    const n = getNote(key);
    const ta = h('textarea', { class: 'vexplain', rows: 3, maxlength: 4000, placeholder: 'Explain this in your own words: what it shows, which row or line matters, what it means for you…' }, n.text);
    let t; ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { const m = getNote(key); m.text = ta.value.trim(); setNote(key, m); onChange?.(); }, 350); });
    return h('label', { class: 'vexplain-l' }, h('b', {}, 'Your explanation'), h('span', { class: 'meta' }, ' · saved only on this device, not part of the paper'), ta);
  };
  const drawPanel = () => {
    if (!key) { panel.replaceChildren(); return; }
    const n = getNote(key);
    const list = tbl && Object.keys(n.cells).length ? h('ol', { class: 'vcells' }, ...sortedCells(n).map(([k, note]) => h('li', {}, h('span', { class: 'meta' }, `“${clip(cellOf(tbl, k)?.textContent, 60)}” `), note, ' ',
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { const m = getNote(key); delete m.cells[k]; setNote(key, m); applyMarks(tbl, m); fire(); } }, 'remove')))) : null;
    panel.replaceChildren(...[editor, list, aiEl, explain()].filter(Boolean));
  };
  if (kind === 'table' && tbl && key) {
    let marking = startEdit;
    const mk = btn('✎ Mark cells', () => { marking = !marking; mk.classList.toggle('on', marking); st.classList.toggle('marking', marking); if (marking) toast('Click any cell to add your note to it.'); });
    mk.classList.toggle('on', marking); st.classList.toggle('marking', marking);
    tools.append(mk);
    applyMarks(tbl, getNote(key));
    tbl.addEventListener('click', e => {
      if (!marking) return;
      const cell = e.target.closest('td, th'); if (!cell || !tbl.contains(cell)) return;
      const k = `${cell.parentElement.rowIndex},${cell.cellIndex}`;
      const n = getNote(key);
      const ta = h('textarea', { rows: 2, maxlength: 600, placeholder: 'What does this cell mean? Why does it matter?' }, n.cells[k] || '');
      const saveCell = () => { const m = getNote(key); if (ta.value.trim()) m.cells[k] = ta.value.trim(); else delete m.cells[k]; setNote(key, m); applyMarks(tbl, m); editor = null; fire(); };
      editor = h('div', { class: 'vcelled' }, h('b', {}, 'Note on cell: '), h('span', { class: 'meta' }, `“${clip(cell.textContent, 80)}”`), ta,
        h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: saveCell }, 'Save note'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => { editor = null; drawPanel(); } }, 'Cancel')));
      drawPanel(); setTimeout(() => ta.focus(), 0);
    });
  }
  if (kind === 'figure' && stage) {
    const toolBtns = [['pen', '✎ Pen'], ['hl', '▬ Highlight'], ['arrow', '➜ Arrow'], ['text', 'T Text']].map(([t, l]) => btn(l, e => {
      const on = !e.currentTarget.classList.contains('on'); toolBtns.forEach(b => b.classList.remove('on')); if (on) e.currentTarget.classList.add('on'); stage.setTool(on ? t : null); }));
    const colors = ['#e53935', '#fbc02d', '#1e88e5', '#43a047', '#111111'].map((c, i) => h('button', { type: 'button', class: 'vswatch' + (i === 0 ? ' on' : ''), style: `background:${c}`, 'aria-label': 'Colour ' + c,
      onclick: e => { colors.forEach(b => b.classList.remove('on')); e.currentTarget.classList.add('on'); stage.setColor(c); } }));
    tools.append(h('span', { class: 'vsep' }), ...toolBtns, ...colors, btn('↶ Undo', () => { stage.undo(); fire(); }), btn('Clear', () => { if (confirm('Remove all your drawing on this figure?')) { stage.clear(); fire(); } }));
    if (startEdit) { toolBtns[0].classList.add('on'); stage.setTool('pen'); }
  }
  const close = () => { m.remove(); removeEventListener('keydown', onKey); onChange?.(); };
  const onKey = e => { if (e.key === 'Escape' && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) close(); if ((e.key === '+' || e.key === '=') && e.ctrlKey) { e.preventDefault(); setZ(z + 0.2); } if (e.key === '-' && e.ctrlKey) { e.preventDefault(); setZ(z - 0.2); } };
  const m = h('div', { class: 'modal lightbox vview', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, title), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: close }, '✕')), tools, wrap, panel));
  addEventListener('keydown', onKey); document.body.append(m);
  drawPanel(); setTimeout(() => stage?.redraw(), 50);
  if (ai && key && startEdit === 'ai') showAI(true);
  return m;
}

// ---------- blocks ----------
export const itemKey = (key, x) => `${key}|${x.id || x.label || String(x.caption || '').slice(0, 40)}`;
const capEl = (label, caption) => {
  const cap = h('figcaption', { class: 'vcap' }, h('b', {}, label), ' ', caption || '');
  if (String(caption || '').length > 320) { cap.classList.add('clamp'); return [cap, h('button', { class: 'linkbtn', type: 'button', onclick: e => { cap.classList.toggle('clamp'); e.currentTarget.textContent = cap.classList.contains('clamp') ? 'Show the full caption' : 'Show less'; } }, 'Show the full caption')]; }
  return [cap];
};
const aiItem = (x, kind) => ({ label: x.label || (kind === 'table' ? 'Table' : 'Figure'), caption: x.caption || '', href: x.href || '', kind, table: kind === 'table' ? { head: x.head, rows: x.rows } : null });
const isImgTable = t => !(t.rows || []).length && !(t.head || []).length && !!t.href;
// Every table and figure of a paper, for the AI panel (tables published as images are read as images).
export function aiItems(full, key) {
  const tables = (full?.tables || []).filter(t => (t.rows || []).length || (t.head || []).length || t.href);
  const figs = (full?.figures || []).filter(f => f.href);
  return [...tables.map(t => ({ k: itemKey(key, isImgTable(t) ? { ...t, label: t.label || 'Table' } : t), item: aiItem(t, isImgTable(t) ? 'figure' : 'table') })), ...figs.map(f => ({ k: itemKey(key, f), item: aiItem(f, 'figure') }))];
}
export const aiPanel = (full, key) => { const items = aiItems(full, key); return items.length ? FA.paperPanel(key, items, k => getNote(k).text) : null; };
// The inline AI card under a block, toggled by its button.
function aiToggle(key, k, item, slot, refresh) {
  return btn('✦ AI explain', e => {
    if (slot.firstChild) { slot.replaceChildren(); e.currentTarget.classList.remove('on'); return; }
    e.currentTarget.classList.add('on');
    slot.append(FA.aiCard(key, k, item, { auto: true, onAdd: one => { const m = getNote(k); m.text = (m.text ? m.text + '\n' : '') + 'AI reading (estimate): ' + one; setNote(k, m); refresh(); } }));
  }, { class: 'vbtn vai', title: 'AI mode: what it shows, what it means, the idea, the mindset and what makes it distinctive' });
}

// A figure (or a table published as an image) with the reader's drawing shown on top.
export function figureBlock(f, { pmcid, key }) {
  const k = itemKey(key, f);
  const notes = h('div', { class: 'vnotes' });
  const inline = figStage(figImg(pmcid, f, 'vimg'), k);
  const refresh = () => { inline.reload(); notes.replaceChildren(...notesView(getNote(k), null)); };
  const ai = { paper: key, item: aiItem(f, 'figure') }, aiSlot = h('div', { class: 'vaislot' });
  const open = startEdit => { const st = figStage(figImg(pmcid, f, 'vimg'), k, { edit: true }); openViewer({ title: f.label || 'Figure', node: st.el, kind: 'figure', key: k, stage: st, onChange: refresh, startEdit, ai }); };
  inline.el.classList.add('zoomable'); inline.el.title = 'Click to enlarge'; inline.el.addEventListener('click', () => open(false));
  const n = (String(f.label || '').match(/(S?\d+)/) || [])[1];
  const fig = h('figure', { class: 'rfigure vfigure', id: n ? (/table/i.test(f.label || '') ? 'tbl-' : 'fig-') + n : undefined }, inline.el, ...capEl(f.label || 'Figure', f.caption),
    h('div', { class: 'vtools' }, btn('⤢ Enlarge', () => open(false)), btn('✎ Draw & explain', () => open(true)), aiToggle(key, k, ai.item, aiSlot, refresh)), aiSlot, notes);
  refresh();
  return fig;
}
// A table as published, with enlarge/zoom, a chart of its numbers, and the reader's cell notes.
export function tableBlock(t, { pmcid, key }) {
  if (!(t.rows || []).length && !(t.head || []).length && t.href && pmcid) return figureBlock({ ...t, label: t.label || 'Table' }, { pmcid, key });
  const k = itemKey(key, t);
  const fig = tableEl(t, null);
  fig.querySelector('.texpand')?.remove();
  fig.classList.add('vtable');
  const tbl = fig.querySelector('table');
  const td = tbl ? tableData(t) : null;
  const notes = h('div', { class: 'vnotes' });
  const chartBox = h('div', { class: 'vchartbox', hidden: true });
  const refresh = () => { const n = getNote(k); if (tbl) applyMarks(tbl, n); notes.replaceChildren(...notesView(n, tbl)); };
  const open = startEdit => {
    const c = tableEl(t, null); c.querySelector('.texpand')?.remove(); c.removeAttribute('id');
    openViewer({ title: t.label || 'Table', node: c, kind: 'table', key: k, tbl: c.querySelector('table'), onChange: refresh, startEdit, ai: { paper: key, item: aiItem(t, 'table') } });
  };
  let chartBtn = null;
  if (td && td.numeric.length && td.rows.length >= 2) chartBtn = btn('▥ Chart the numbers', () => {
    if (chartBox.hidden && !chartBox.firstChild) chartBox.append(chartPanel(t, td));
    chartBox.hidden = !chartBox.hidden; chartBtn.classList.toggle('on', !chartBox.hidden);
  });
  const aiSlot = h('div', { class: 'vaislot' });
  if (tbl) fig.querySelector('figcaption').after(h('div', { class: 'vtools' }, btn('⤢ Enlarge', () => open(false)), chartBtn, btn('✎ Mark & explain', () => open(true)), aiToggle(key, k, aiItem(t, 'table'), aiSlot, refresh)));
  fig.append(chartBox, aiSlot, notes);
  refresh();
  return fig;
}
// The whole set for an article: tables first, then figures, `max` shown before "Show all".
export function visualSection(full, { pmcid, key, max = 99, open = true, title = 'Tables, charts and figures' }) {
  const tables = (full.tables || []).filter(t => (t.rows || []).length || (t.head || []).length || t.href);
  const figs = (full.figures || []).filter(f => f.href);
  const make = [...tables.map(t => () => tableBlock(t, { pmcid, key })), ...figs.map(f => () => figureBlock(f, { pmcid, key }))];
  const box = h('details', { class: 'artsec xsec vsection', open }, h('summary', {}, h('h3', {}, title),
    h('span', { class: 'meta' }, [tables.length ? `${tables.length} table${tables.length === 1 ? '' : 's'}` : '', figs.length ? `${figs.length} figure${figs.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '))));
  box.append(h('p', { class: 'meta' }, 'From the paper itself, as published. Enlarge and zoom any table or figure, chart a table\'s numbers, mark cells or draw over a figure, and write your own explanation. Your marks are saved only on this device and are never shown as part of the paper.'));
  const list = h('div', { class: 'vlist' }, ...make.slice(0, max).map(f => f()));
  const ap = aiPanel(full, key); if (ap) box.append(ap);
  box.append(list);
  if (make.length > max) { const more = h('button', { class: 'btn ghost small', type: 'button', onclick: () => { list.append(...make.slice(max).map(f => f())); more.remove(); } }, `Show all ${make.length}`); box.append(more); }
  return box;
}

// ---------- numbers in the abstract, drawn one at a time (for every study, even abstract-only) ----------
export function numberPictures(text) {
  const pct = [], pv = [];
  for (const s of sentences(text)) {
    for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s?%(?!\s*(?:CI|confidence|credible))/gi)) if (pct.length < 8) pct.push({ v: parseFloat(m[1]), raw: m[0], s });
    for (const m of s.matchAll(/\bp\s*([<=>≤≥])\s*(0?\.\d+|1(?:\.0+)?)\b/gi)) if (pv.length < 6) pv.push({ op: m[1], v: parseFloat(m[2]), raw: m[0], s });
  }
  if (!pct.length && !pv.length) return null;
  const meter = x => h('div', { class: 'vmeter' }, h('div', { class: 'vmeter-top' }, h('b', {}, x.raw.trim()), x.v > 100 ? h('span', { class: 'meta' }, ' (over 100%, bar capped)') : null),
    h('div', { class: 'vbarbg', role: 'img', 'aria-label': x.raw }, h('div', { class: 'vbarfill', style: `width:${Math.min(100, x.v)}%` })),
    h('p', { class: 'vq' }, `“${x.s}”`));
  const L = v => Math.log10(Math.min(1, Math.max(0.0001, v)));
  const px = v => 20 + (L(v) + 4) / 4 * 460;
  const pscale = x => {
    const svg = sv('svg', { viewBox: '0 0 500 54', class: 'vpscale', role: 'img', 'aria-label': `${x.raw} on a p-value scale` },
      sv('line', { x1: 20, x2: 480, y1: 26, y2: 26, class: 'vaxis' }),
      sv('line', { x1: px(0.05), x2: px(0.05), y1: 12, y2: 40, class: 'vcut' }), sv('text', { x: px(0.05), y: 10, 'text-anchor': 'middle', class: 'vtick' }, '0.05'),
      ...[0.0001, 0.001, 0.01, 0.1, 1].map(v => sv('text', { x: px(v), y: 52, 'text-anchor': 'middle', class: 'vtick' }, String(v))),
      sv('circle', { cx: px(x.v), cy: 26, r: 7, style: `fill:${x.v < 0.05 ? 'var(--accent)' : 'var(--muted)'}` }),
      /[<≤]/.test(x.op) ? sv('path', { d: `M${px(x.v) - 10} 26 l-10 0 m0 0 l5 -4 m-5 4 l5 4`, class: 'vaxis' }) : null);
    return h('div', { class: 'vmeter' }, h('div', { class: 'vmeter-top' }, h('b', {}, x.raw.replace(/\s+/g, ' ')), h('span', { class: 'meta' }, x.v < 0.05 || (/[<≤]/.test(x.op) && x.v <= 0.05) ? ' · below 0.05' : ' · not below 0.05')), svg, h('p', { class: 'vq' }, `“${x.s}”`));
  };
  return h('details', { class: 'artsec xsec', open: true }, h('summary', {}, h('h3', {}, 'Numbers in pictures'), h('span', { class: 'meta' }, `${pct.length + pv.length} from the abstract`)),
    h('p', { class: 'meta' }, 'Each picture shows one number exactly as the abstract reports it, with the sentence it comes from. Numbers from different sentences measure different things, so do not compare the bars with each other. A p-value below 0.05 is usually called "statistically significant"; it says nothing about how big or important an effect is.'),
    pct.length ? h('div', { class: 'vmeters' }, ...pct.map(meter)) : null,
    pv.length ? h('div', { class: 'vmeters' }, ...pv.map(pscale)) : null);
}
