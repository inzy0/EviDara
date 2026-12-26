// MATRIX — a living, evidence-graded atlas. Every parameter of a field sits on one ring (grouped by domain), every
// link between two parameters is a typed chord inside the ring, and evidence weight is drawn as a radial bar outside.
// The ring keeps growing: the Evidara worker sweeps Europe PMC on a schedule for recent systematic reviews,
// meta-analyses and RCTs per parameter and links each study to every parameter it names ("Research intake (live)").
// Those automatic links are labelled as automatic. The curated links carry their own evidence grade.
import { h, store, toast, copyText } from './util.js';
import { api, online } from './backend.js';
import { searchArticles, keyOf } from './api.js';

const LENSES = [{ id: 'health', label: 'Health system', file: 'data/matrix/health.json' }];
const C = { fg: '#dcdce0', mute: '#8a8a94', dim: '#55555d', line: '#26262b', lilac: '#c8b7ea', teal: '#9ed8cf', rose: '#ec9aa2', amber: '#e8cb8c', bone: '#f2efe8', live: '#b69cff' };
const TYPE_COL = { CAUSAL: C.lilac, BIDIR: C.lilac, MEDIATES: C.lilac, MODERATES: C.amber, ASSOC: '#a9a9b2', PROTECTS: C.teal, TREATS: C.teal, MEASURES: '#8fb3e8', HARMS: '#f0a37a', CONFOUND: C.amber, NULL: C.rose, AUTO: C.live };
const GRADE_COL = { A: C.bone, B: C.teal, C: C.amber, D: '#8a8a93', X: C.rose, L: C.live };
const GRADE_TXT = { A: 'high', B: 'moderate', C: 'low', D: 'consensus / mechanistic', X: 'tested, not supported', L: 'live study (auto-linked)' };
const FILTERS = [['ALL', 'All'], ['CAUSAL', 'Causal'], ['TREATS', 'Treats'], ['PROTECTS', 'Protects'], ['MEASURES', 'Measures'], ['HARMS', 'Harms'], ['NULL', 'Non-linking'], ['AUTO', 'Live links']];
const passF = (e, f) => f === 'ALL' || (f === 'AUTO' ? e.auto : f === 'CAUSAL' ? /^(CAUSAL|BIDIR|MEDIATES)$/.test(e.type) : e.type === f && !e.auto);
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const base = () => new URL('.', location.href).href;
const ease = t => 1 - Math.pow(1 - t, 3);

// Story beats for the tour (the reel's captions), per lens. Each can filter links and/or focus a parameter.
const TOURS = {
  health: D => [
    { k: `${D.domains.length} domains · one ring`, t: 'Determinants → risks → burden → care → outcomes', s: `${D.nodes.length} parameters, ${D.edges.length} typed, evidence-graded links`, f: 'ALL' },
    { k: 'Filter · treats & protects', t: 'What actually improves health', s: D.treatment.filter(x => x.g === 'A').slice(0, 4).map(x => x.n).join(' · '), f: 'TREATS' },
    { k: 'Filter · non-linking', t: 'What the evidence says does not work', s: D.edges.filter(e => e.type === 'NULL').slice(0, 3).map(e => e.note).filter(Boolean).join(' · '), f: 'NULL' },
    { k: 'Surgical safety checklist · grade A', t: 'Deaths 1.5% → 0.8%', s: 'Complications 11% → 7% (Haynes 2009, NEJM)', n: 'qsf_check' },
    { k: 'Out-of-pocket spending · every driver lit', t: '39.4% of India’s health spend', s: 'Stock-outs, private dominance, PHC bypass and waits all feed it', n: 'fin_oop' },
    { k: 'High blood pressure · grade A', t: '1.4 billion people, 1 in 5 controlled', s: 'Diet, obesity → BP → CVD, stroke, CKD; CHWs and protocols treat it', n: 'rsk_bp' },
    { k: 'Research intake · live', t: 'The ring keeps growing', s: 'New reviews and trials are linked to the parameters they name, every two hours', f: 'AUTO' },
  ],
};

export async function matrixPage(rest = []) {
  const view = document.getElementById('view');
  const lensId = LENSES.some(l => l.id === store.get('mxLens', 'health')) ? store.get('mxLens', 'health') : 'health';
  const lens = LENSES.find(l => l.id === lensId);
  const root = h('div', { class: 'mx' }, h('div', { class: 'mx-load' }, h('span', { class: 'spinner' }), ' Loading the matrix…'));
  view.replaceChildren(root);
  let D;
  try { D = await (await fetch(lens.file, { cache: 'no-cache' })).json(); }
  catch (e) { root.replaceChildren(h('div', { class: 'empty' }, 'Could not load the matrix data: ' + e.message)); return; }
  build(root, D, rest[0] || '');
}

function build(root, D, deep) {
  // ---------- graph
  const domOrder = D.domains.map(d => d[0]), domName = Object.fromEntries(D.domains);
  let nodes = [], edges = [], byId = {}, lit = [];
  const index = () => {
    nodes = [...D.nodes, ...lit.map(x => x.node)].sort((a, b) => domOrder.indexOf(a.d) - domOrder.indexOf(b.d));
    edges = [...D.edges, ...lit.flatMap(x => x.edges)];
    byId = {}; nodes.forEach((n, i) => { n.i = i; n.out = []; n.inn = []; byId[n.id] = n; });
    edges = edges.filter(e => byId[e.s] && byId[e.t]);
    edges.forEach(e => { e.S = byId[e.s]; e.T = byId[e.t]; e.S.out.push(e); e.T.inn.push(e); if (e.ph == null) e.ph = Math.random(); });
    layout();
  };
  // Angles: domains in order with a small gap between them.
  let doms = [];
  const layout = () => {
    const gap = 0.014, used = new Set(nodes.map(n => n.d)), nd = domOrder.filter(d => used.has(d)).length;
    const step = (Math.PI * 2 - gap * nd) / Math.max(1, nodes.length);
    let a = -Math.PI / 2, cur = null; doms = [];
    for (const n of nodes) {
      if (n.d !== cur) { if (cur) doms[doms.length - 1].a1 = a - step / 2; a += gap; cur = n.d; doms.push({ d: n.d, a0: a - step / 2, n: 0 }); }
      n.a = a; n.step = step; doms[doms.length - 1].n++; a += step;
    }
    if (doms.length) doms[doms.length - 1].a1 = a - step / 2;
  };
  index();

  // ---------- DOM
  const cv = h('canvas', { class: 'mx-cv', 'aria-label': `Radial atlas: ${D.nodes.length} parameters in ${D.domains.length} domains on a ring, typed links as chords inside, evidence weight as bars outside` });
  const tip = h('div', { class: 'mx-tip', hidden: true });
  const cap = h('div', { class: 'mx-cap' });
  const corner = h('div', { class: 'mx-corner' }, 'hover a parameter · click to open · click a domain to zoom · drag / scroll');
  const legend = h('div', { class: 'mx-legend' }, ...[['CAUSAL', 'causal'], ['TREATS', 'treats / protects'], ['MEASURES', 'measures'], ['HARMS', 'harms'], ['NULL', 'tested: no link'], ['AUTO', 'live study link']].map(([t, l]) => h('span', {}, h('i', { style: `background:${TYPE_COL[t]}` }), l)));
  const stat = (id, label) => h('div', { class: 'mx-stat' }, h('small', {}, label), h('b', { id }, '0'), h('div', { class: 'mx-bar' }, h('i')));
  const head = h('header', { class: 'mx-head' },
    h('div', { class: 'mx-brand' }, h('small', {}, 'Evidara · MATRIX'), h('b', {}, D.title), h('span', {}, D.sub)),
    stat('mxN', 'Parameters'), stat('mxE', 'Links'), stat('mxD', 'Domains'), stat('mxX', 'Non-links'), stat('mxA', 'Grade A'), stat('mxL', 'Live studies'));
  const q = h('input', { type: 'search', class: 'mx-q', placeholder: 'Find a parameter, e.g. out-of-pocket, ASHA, AMR', list: 'mxList', autocomplete: 'off', 'aria-label': 'Find a parameter' });
  const dl = h('datalist', { id: 'mxList' });
  const fBtns = FILTERS.map(([f, l]) => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': f === 'ALL' ? 'true' : 'false', dataset: { f }, onclick: () => setFilter(f) }, l));
  const bTour = h('button', { type: 'button', class: 'mx-b', 'aria-pressed': 'false', onclick: () => tour.on ? stopTour() : startTour() }, '▶ Tour');
  const bOrbit = h('button', { type: 'button', class: 'mx-b', 'aria-pressed': reduce() ? 'false' : 'true', onclick: () => { orbit = !orbit; bOrbit.setAttribute('aria-pressed', String(orbit)); } }, 'Orbit');
  const bReset = h('button', { type: 'button', class: 'mx-b', onclick: () => { stopTour(); unlock(); camTo({ zoom: 1, px: 0, py: 0 }); setFilter('ALL'); } }, 'Reset');
  const bFull = h('button', { type: 'button', class: 'mx-b', title: 'Full screen', onclick: () => { const s = stage; document.fullscreenElement ? document.exitFullscreen() : s.requestFullscreen?.().catch(() => {}); } }, '⛶');
  const bShare = h('button', { type: 'button', class: 'mx-b', onclick: () => shareMx(lock) }, 'Share');
  const tools = h('div', { class: 'mx-tools', role: 'toolbar', 'aria-label': 'Matrix filters' }, h('label', {}, 'Find'), q, dl, h('span', { class: 'mx-sep' }), h('label', {}, 'Links'), ...fBtns, h('span', { class: 'mx-sep' }), bTour, bOrbit, bReset, bFull, bShare);
  const zoomBtns = h('div', { class: 'mx-zoom' }, h('button', { type: 'button', class: 'mx-b', 'aria-label': 'Zoom in', onclick: () => camTo({ zoom: Math.min(5, camT.zoom * 1.35) }) }, '+'), h('button', { type: 'button', class: 'mx-b', 'aria-label': 'Zoom out', onclick: () => camTo({ zoom: Math.max(0.7, camT.zoom / 1.35) }) }, '−'));
  const stage = h('div', { class: 'mx-stage' }, cv, tip, cap, corner, legend, zoomBtns);
  const side = h('aside', { class: 'mx-side', 'aria-hidden': 'true', 'aria-label': 'Parameter details' });
  const panels = h('div', { class: 'mx-grid' });
  const foot = h('p', { class: 'mx-note' }, D.sourceNote, ' Live studies are found and linked automatically by title/abstract terms — read the study before citing. Educational reference, not individual medical advice.');
  root.className = 'mx'; root.replaceChildren(head, tools, stage, panels, foot, side);
  D.nodes.forEach(n => dl.append(h('option', { value: n.label })));

  // ---------- header stats (count-up)
  const setStats = () => {
    const v = { mxN: D.nodes.length, mxE: D.edges.length, mxD: D.domains.length, mxX: D.edges.filter(e => e.type === 'NULL').length, mxA: D.nodes.filter(n => n.grade === 'A').length, mxL: liveTotal };
    const mx = { mxN: D.nodes.length, mxE: D.edges.length, mxD: 40, mxX: 40, mxA: D.nodes.length, mxL: Math.max(500, liveTotal) };
    for (const [k, val] of Object.entries(v)) {
      const el = root.querySelector('#' + k), bar = el.parentElement.querySelector('.mx-bar i'), from = +el.textContent || 0;
      let t0 = null; const st = t => { t0 ??= t; const p = reduce() ? 1 : Math.min(1, (t - t0) / 1200); el.textContent = Math.round(from + (val - from) * ease(p)); if (p < 1) requestAnimationFrame(st); };
      requestAnimationFrame(st); bar.style.width = (100 * Math.min(1, val / mx[k])).toFixed(1) + '%';
    }
  };
  let liveTotal = 0; setStats();

  // ---------- camera + state
  const cam = { rot: 0, zoom: 1, px: 0, py: 0 }, camT = { ...cam };
  let anim = null; // {from,to,t0,dur}
  const camTo = (to, dur = 900) => { Object.assign(camT, to); anim = reduce() ? null : { from: { ...cam }, to: { ...camT }, t0: performance.now(), dur }; if (!anim) Object.assign(cam, camT); };
  let orbit = !reduce(), filter = 'ALL', hover = null, lock = null, hoverDom = null, W = 0, H = 0, R = 0, L = 46, dpr = 1;
  const born = new Map(); // live node id -> time it appeared (pulse)

  const setFilter = f => { filter = f; fBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === f))); };
  const geom = () => {
    const r = stage.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    // Ring radius so that bars + domain ring + codes always fit; L = longest evidence bar.
    const m = Math.min(W, H); R = Math.max(70, Math.min(m * 0.34, (m / 2 - 46) / 1.38)); L = Math.min(46, R * 0.35);
  };
  const ro = new ResizeObserver(geom); ro.observe(stage); geom();

  // Focus a parameter: rotate it to face right, zoom in and shift the centre left (the reel's fan view).
  // The node lands at ~58% of the visible width (the side panel covers the right of wide screens), so its name fits.
  const focusPos = (z, withSide) => { const vis = withSide && innerWidth > 900 ? Math.max(W * 0.45, W - 440) : W; return { px: vis * 0.58 - W / 2 - R * z, py: 0 }; };
  const focusNode = (n, { open = true, quiet = false } = {}) => {
    lock = n; hover = null; const z = W < 640 ? 1.9 : 2.3;
    let target = -n.a; while (target - cam.rot > Math.PI) target -= 2 * Math.PI; while (target - cam.rot < -Math.PI) target += 2 * Math.PI;
    camTo({ rot: target, zoom: z, ...focusPos(z, open) }, 1100);
    if (!quiet) showCap(`${n.d === 'LIT' ? 'Live study' : domName[n.d]} · ${n.grade === 'L' ? n.design : 'grade ' + n.grade}`, n.label, n.desc || '');
    if (open) openSide(n);
    history.replaceState(null, '', '#matrix/' + encodeURIComponent(n.id));
  };
  const focusDom = d => { const g = doms.find(x => x.d === d); if (!g) return; const mid = (g.a0 + g.a1) / 2, z = W < 640 ? 1.7 : 2;
    let target = -mid; while (target - cam.rot > Math.PI) target -= 2 * Math.PI; while (target - cam.rot < -Math.PI) target += 2 * Math.PI;
    camTo({ rot: target, zoom: z, ...focusPos(z, false) }, 1000); showCap(`${g.n} parameters`, domName[d] || d, ''); };
  const unlock = () => { lock = null; closeSide(); hideCap(); if (location.hash.startsWith('#matrix/')) history.replaceState(null, '', '#matrix'); };

  // ---------- caption (reel style)
  let capT = 0;
  function showCap(k, t, s) { cap.replaceChildren(h('small', {}, k), h('b', {}, t), s ? h('span', {}, s) : ''); cap.classList.remove('in'); void cap.offsetWidth; cap.classList.add('in'); clearTimeout(capT); }
  function hideCap() { cap.classList.remove('in'); }

  // ---------- tour
  const beats = (TOURS[D.lens] || (() => []))(D);
  const tour = { on: false, i: 0, t: 0 };
  function startTour() { stage.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'nearest' }); tour.on = true; tour.i = -1; bTour.setAttribute('aria-pressed', 'true'); bTour.textContent = '■ Stop'; nextBeat(); }
  function stopTour() { if (!tour.on) return; tour.on = false; clearTimeout(tour.t); bTour.setAttribute('aria-pressed', 'false'); bTour.textContent = '▶ Tour'; }
  function nextBeat() {
    if (!tour.on) return; tour.i++;
    if (tour.i >= beats.length) { stopTour(); camTo({ zoom: 1, px: 0, py: 0 }); setFilter('ALL'); lock = null; hideCap(); return; }
    const b = beats[tour.i];
    setFilter(b.f || 'ALL');
    if (b.n && byId[b.n]) focusNode(byId[b.n], { open: false, quiet: true }); else { lock = null; camTo({ zoom: 1, px: 0, py: 0 }); }
    showCap(b.k, b.t, b.s);
    tour.t = setTimeout(nextBeat, reduce() ? 6000 : 5200);
  }

  // ---------- drawing
  const ctx = cv.getContext('2d');
  const dispFont = (getComputedStyle(document.body).getPropertyValue('--font-display') || '').trim() || 'system-ui, sans-serif';
  const P = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  const ctrl = (e) => { const [x1, y1] = P(e.S.a, R - 3), [x2, y2] = P(e.T.a, R - 3); let d = Math.abs(e.S.a - e.T.a); if (d > Math.PI) d = 2 * Math.PI - d; const k = 0.62 - 0.5 * (d / Math.PI); return [x1, y1, (x1 + x2) / 2 * k, (y1 + y2) / 2 * k, x2, y2]; };
  const qpt = (c, t) => { const u = 1 - t; return [u * u * c[0] + 2 * u * t * c[2] + t * t * c[4], u * u * c[1] + 2 * u * t * c[3] + t * t * c[5]]; };
  let last = performance.now(), raf = 0;
  function frame(now) {
    if (!cv.isConnected) { cancelAnimationFrame(raf); ro.disconnect(); pro.disconnect(); clearInterval(poll); stopTour(); removeEventListener('keydown', onKey); return; }
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(64, now - last); last = now;
    if (anim) { const p = Math.min(1, (now - anim.t0) / anim.dur), e = ease(p); for (const k of ['rot', 'zoom', 'px', 'py']) cam[k] = anim.from[k] + (anim.to[k] - anim.from[k]) * e; if (p >= 1) anim = null; }
    else if (orbit && !lock && !hover && !drag && !tour.on) { cam.rot += dt * 0.00004; camT.rot = cam.rot; }
    draw(now);
  }
  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.save(); ctx.translate(W / 2 + cam.px, H / 2 + cam.py); ctx.scale(cam.zoom, cam.zoom); ctx.rotate(cam.rot);
    const z = cam.zoom, lw = 1 / z, focus = lock || hover;
    const nb = focus ? new Set([focus.id, ...focus.out.map(e => e.t), ...focus.inn.map(e => e.s)]) : null;
    // domain wedges + ring
    doms.forEach((g, i) => {
      ctx.beginPath(); ctx.arc(0, 0, R + 2, g.a0, g.a1); ctx.arc(0, 0, R + L + 12, g.a1, g.a0, true); ctx.closePath();
      ctx.fillStyle = g.d === hoverDom ? 'rgba(200,183,234,.10)' : g.d === 'LIT' ? 'rgba(182,156,255,.07)' : i % 2 ? 'rgba(255,255,255,.018)' : 'rgba(255,255,255,.035)'; ctx.fill();
      ctx.beginPath(); ctx.arc(0, 0, R + L + 16, g.a0 + 0.004, g.a1 - 0.004); ctx.strokeStyle = g.d === 'LIT' ? C.live : '#3a3a42'; ctx.lineWidth = 2 * lw; ctx.stroke();
    });
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.strokeStyle = '#2c2c33'; ctx.lineWidth = lw; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R * 0.22, 0, Math.PI * 2); ctx.strokeStyle = '#1f1f25'; ctx.stroke();
    // chords
    const hot = [];
    for (const e of edges) {
      const inF = passF(e, filter);
      let a, w;
      if (focus) { if (e.S === focus || e.T === focus) { a = 0.9; w = 1.6; hot.push(e); } else { a = inF ? 0.035 : 0.015; w = 0.6; } }
      else if (filter !== 'ALL') { if (inF) { a = 0.7; w = 1.2; hot.push(e); } else { a = 0.025; w = 0.5; } }
      else { a = e.auto ? 0.22 : ({ A: 0.32, B: 0.24, C: 0.18, D: 0.13, X: 0.3 }[e.grade] || 0.18); w = 0.7; }
      const c = ctrl(e); e.c = c;
      ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.quadraticCurveTo(c[2], c[3], c[4], c[5]);
      ctx.globalAlpha = a; ctx.strokeStyle = TYPE_COL[e.auto ? 'AUTO' : e.type] || '#999'; ctx.lineWidth = w * lw;
      if (e.type === 'NULL') ctx.setLineDash([4 * lw, 4 * lw]); ctx.stroke(); if (e.type === 'NULL') ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    // flow particles along lit links (direction source → target)
    if (!reduce() && hot.length && hot.length < 260) for (const e of hot) {
      if (e.type === 'NULL') continue; const t = ((now / 1600) + e.ph) % 1, [x, y] = qpt(e.c, t);
      ctx.beginPath(); ctx.arc(x, y, 1.8 * lw, 0, Math.PI * 2); ctx.fillStyle = TYPE_COL[e.auto ? 'AUTO' : e.type]; ctx.fill();
    }
    // radial evidence bars + node dots
    const step = nodes.length ? nodes[0].step : 0.01, bw = Math.max(1, Math.min(6, step * R * 0.62));
    for (const n of nodes) {
      const dim = nb && !nb.has(n.id), len = 6 + (n.w || 0.4) * L, [cx, cy] = [Math.cos(n.a), Math.sin(n.a)];
      ctx.globalAlpha = dim ? 0.18 : n === focus ? 1 : 0.85; ctx.strokeStyle = GRADE_COL[n.grade] || C.mute; ctx.lineWidth = bw * (n === focus ? 1.6 : 1) / Math.max(1, z * 0.7);
      ctx.beginPath(); ctx.moveTo(cx * (R + 5), cy * (R + 5)); ctx.lineTo(cx * (R + 5 + len), cy * (R + 5 + len)); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx * R, cy * R, (n === focus ? 3.2 : 1.6) * lw * Math.min(1.6, z), 0, Math.PI * 2); ctx.fillStyle = n === focus ? '#fff' : (GRADE_COL[n.grade] || C.mute); ctx.fill();
      const b = born.get(n.id); if (b && now - b < 4000) { const p = (now - b) / 4000; ctx.globalAlpha = 1 - p; ctx.beginPath(); ctx.arc(cx * R, cy * R, (4 + p * 26) * lw, 0, Math.PI * 2); ctx.strokeStyle = C.live; ctx.lineWidth = 1.5 * lw; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    // labels: domain codes always; parameter names when zoomed in, or for the focus and its neighbours
    ctx.textBaseline = 'middle';
    const lab = (a, r, text, col, size, bold) => {
      ctx.save(); ctx.rotate(a); ctx.translate(r, 0); const flip = Math.cos(a + cam.rot) < 0; if (flip) ctx.rotate(Math.PI);
      ctx.font = `${bold ? 600 : 400} ${size / z}px ui-monospace, Menlo, Consolas, monospace`; ctx.fillStyle = col; ctx.textAlign = flip ? 'right' : 'left'; ctx.fillText(text, 0, 0); ctx.restore();
    };
    for (const g of doms) lab((g.a0 + g.a1) / 2, R + L + 24, g.d === 'LIT' ? 'LIVE' : g.d, g.d === hoverDom ? C.bone : g.d === 'LIT' ? C.live : C.mute, 10, true);
    const showAll = z > 2.6;
    for (const n of nodes) {
      const isF = n === focus, isN = nb && nb.has(n.id);
      if (!(isF || isN || showAll)) continue;
      if (!isF && !isN && !inView(n)) continue;
      const t = n.label.length > 42 ? n.label.slice(0, 40) + '…' : n.label;
      lab(n.a, R + 12 + (n.w || 0.4) * L + 4, t, isF ? '#fff' : isN ? C.fg : C.mute, isF ? 12 : 10, isF);
    }
    ctx.restore();
    // centre text (not rotated)
    if (!focus || cam.zoom < 1.4) {
      ctx.save(); ctx.translate(W / 2 + cam.px, H / 2 + cam.py); ctx.textAlign = 'center'; ctx.fillStyle = C.bone;
      ctx.font = `700 ${Math.max(12, R * 0.07)}px ${dispFont}`; ctx.fillText(D.center || 'THE MATRIX', 0, -4);
      ctx.font = `${Math.max(9, R * 0.034)}px ui-monospace, Menlo, monospace`; ctx.fillStyle = C.mute;
      ctx.fillText(`${nodes.length} PARAMETERS · ${edges.length} LINKS`, 0, Math.max(14, R * 0.07)); ctx.restore();
    }
  }
  const inView = n => { const x = W / 2 + cam.px + Math.cos(n.a + cam.rot) * R * cam.zoom, y = H / 2 + cam.py + Math.sin(n.a + cam.rot) * R * cam.zoom; return x > -40 && x < W + 40 && y > -20 && y < H + 20; };

  // ---------- pointer
  const local = ev => { const r = cv.getBoundingClientRect(); const x = ev.clientX - r.left - W / 2 - cam.px, y = ev.clientY - r.top - H / 2 - cam.py; const rr = Math.hypot(x, y) / cam.zoom; let a = Math.atan2(y, x) - cam.rot; a = ((a + Math.PI / 2) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI / 2; return { rr, a, sx: ev.clientX - r.left, sy: ev.clientY - r.top }; };
  const angDist = (a, b) => { let d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
  const hit = ev => {
    const { rr, a } = local(ev);
    if (rr > R - 24 && rr < R + L + 14) { let best = null, bd = 1e9; for (const n of nodes) { const d = angDist(n.a, a); if (d < bd) { bd = d; best = n; } } if (best && bd < Math.max(best.step * 1.2, 0.02 / cam.zoom)) return { n: best }; }
    if (rr >= R + L + 14 && rr < R + L + 46) { const g = doms.find(g => angDist((g.a0 + g.a1) / 2, a) <= (g.a1 - g.a0) / 2 + 0.002); if (g) return { d: g.d }; }
    return {};
  };
  let drag = null;
  cv.addEventListener('pointerdown', ev => { drag = { x: ev.clientX, y: ev.clientY, a: local(ev).a, rot: cam.rot, px: cam.px, py: cam.py, moved: false, id: ev.pointerId }; });
  cv.addEventListener('pointermove', ev => {
    if (drag) {
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; cv.setPointerCapture?.(drag.id); cv.classList.add('drag'); stopTour(); }
      if (drag.moved) { anim = null; if (cam.zoom < 1.3 && !lock) { const a = local(ev).a; cam.rot += a - drag.a; camT.rot = cam.rot; } else { cam.px = drag.px + dx; cam.py = drag.py + dy; Object.assign(camT, { px: cam.px, py: cam.py }); } }
      return;
    }
    const r = hit(ev); hoverDom = r.d || null;
    const n = r.n || null; if (n !== hover) hover = lock ? null : n;
    cv.style.cursor = r.n || r.d ? 'pointer' : 'grab';
    if (r.n) { const { sx, sy } = local(ev); showTip(r.n, sx, sy); } else tip.hidden = true;
  });
  cv.addEventListener('pointerleave', () => { if (!drag) { hover = null; hoverDom = null; tip.hidden = true; } });
  const endDrag = ev => {
    if (!drag) return; const moved = drag.moved; drag = null; cv.classList.remove('drag');
    if (moved) return;
    const r = hit(ev); stopTour();
    if (r.n) focusNode(r.n); else if (r.d) focusDom(r.d); else if (lock) { unlock(); camTo({ zoom: 1, px: 0, py: 0 }); }
  };
  cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', () => { drag = null; cv.classList.remove('drag'); });
  cv.addEventListener('wheel', ev => {
    ev.preventDefault(); stopTour(); const { sx, sy } = local(ev), z0 = cam.zoom, z1 = Math.max(0.7, Math.min(5, z0 * Math.exp(-ev.deltaY * 0.0015)));
    const ox = sx - W / 2 - cam.px, oy = sy - H / 2 - cam.py; anim = null;
    cam.px -= ox * (z1 / z0 - 1); cam.py -= oy * (z1 / z0 - 1); cam.zoom = z1; Object.assign(camT, cam);
  }, { passive: false });
  function showTip(n, x, y) {
    const outs = n.out.length + n.inn.length;
    tip.innerHTML = `<h4>${esc(n.label)}</h4><div class="m">${esc(n.d === 'LIT' ? 'Live study · ' + (n.design || '') : domName[n.d])} · ${n.grade === 'L' ? 'auto-linked' : 'grade ' + esc(n.grade)} · ${outs} link${outs === 1 ? '' : 's'}</div><p>${esc((n.desc || '').slice(0, 220))}</p>${n.ref ? `<div class="m">${esc(n.ref)}</div>` : ''}`;
    tip.hidden = false; const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(W - tw - 8, x + 16) + 'px'; tip.style.top = Math.min(H - th - 8, Math.max(8, y + 12)) + 'px';
  }
  q.addEventListener('change', () => { const v = q.value.trim().toLowerCase(); const n = nodes.find(n => n.label.toLowerCase() === v) || nodes.find(n => n.label.toLowerCase().includes(v)); if (n) { stopTour(); focusNode(n); } else if (v) toast('No parameter matches that'); });
  const onKey = e => { if (e.key === 'Escape' && (lock || side.classList.contains('open'))) { unlock(); camTo({ zoom: 1, px: 0, py: 0 }); } };
  addEventListener('keydown', onKey);

  // ---------- side panel
  function closeSide() { side.classList.remove('open'); side.setAttribute('aria-hidden', 'true'); }
  function openSide(n) {
    side.classList.add('open'); side.setAttribute('aria-hidden', 'false');
    const linkRow = (e, dir) => { const o = dir === 'out' ? e.T : e.S; return h('li', {}, h('span', { class: 'mx-ty', style: `color:${TYPE_COL[e.auto ? 'AUTO' : e.type]}` }, e.auto ? 'STUDY' : e.type), ' ', h('a', { href: '#matrix/' + encodeURIComponent(o.id), onclick: ev => { ev.preventDefault(); focusNode(o); } }, o.label), ' ', h('em', {}, e.auto ? 'auto' : e.grade), e.note ? h('small', {}, ' — ' + e.note) : ''); };
    const grp = (title, list, dir) => list.length ? h('section', {}, h('h4', {}, title, h('em', {}, String(list.length))), h('ul', { class: 'mx-links' }, ...list.slice(0, 60).map(e => linkRow(e, dir)))) : '';
    const curOut = n.out.filter(e => !e.auto), curIn = n.inn.filter(e => !e.auto);
    const liveEv = h('div', { class: 'mx-ev' }, h('p', { class: 'mx-dim' }, 'Loading studies…'));
    const comm = h('div', { class: 'mx-ev' });
    const terms = n.terms && n.terms.length ? n.terms : [n.label.replace(/\(.*?\)/g, '').trim()];
    side.replaceChildren(
      h('button', { type: 'button', class: 'mx-b mx-x', 'aria-label': 'Close', onclick: () => { unlock(); camTo({ zoom: 1, px: 0, py: 0 }); } }, '✕'),
      h('div', { class: 'mx-eye' }, n.d === 'LIT' ? 'Research intake · live' : domName[n.d]),
      h('h2', {}, n.label),
      h('div', { class: 'mx-chips' }, h('span', { class: 'mx-g', style: `border-color:${GRADE_COL[n.grade]};color:${GRADE_COL[n.grade]}` }, n.grade === 'L' ? (n.design || 'Study') : 'Grade ' + n.grade), h('span', { class: 'mx-dim' }, GRADE_TXT[n.grade] || ''), n.mod && n.mod !== 'NA' ? h('span', { class: 'mx-dim' }, '· modifiable: ' + n.mod) : '', n.indep && n.indep !== 'NA' ? h('span', { class: 'mx-dim' }, '· ' + n.indep) : ''),
      n.desc ? h('p', {}, n.desc) : '', n.ref ? h('p', { class: 'mx-dim' }, 'Source: ' + n.ref) : '',
      n.d === 'LIT' && n.href ? h('p', {}, h('a', { class: 'mx-b mx-open', href: n.href }, 'Read this study in Evidara →')) : '',
      grp('Drives / acts on →', curOut, 'out'), grp('← Driven / acted on by', curIn, 'in'),
      n.d !== 'LIT' ? h('section', {}, h('h4', {}, 'Live evidence', h('em', {}, 'Europe PMC · reviews & trials, last 5 years')), liveEv) : grp('Linked parameters', n.out, 'out'),
      n.d !== 'LIT' ? h('section', {}, h('h4', {}, 'On Evidara', h('em', {}, 'community')), comm) : '',
      h('div', { class: 'mx-acts' },
        h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(terms[0])}` }, 'Research hub'),
        h('a', { class: 'mx-b', href: `#feed?q=${encodeURIComponent(terms[0])}` }, 'Explore papers'),
        h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(n.label)}&ask=1` }, 'Ask Evidara AI'),
        h('button', { type: 'button', class: 'mx-b', onclick: async () => { await copyText(base() + 'app.html#matrix/' + encodeURIComponent(n.id)); toast('Link copied'); } }, 'Copy link'),
        h('button', { type: 'button', class: 'mx-b', onclick: () => shareMx(n) }, 'Share')));
    side.scrollTop = 0;
    if (n.d === 'LIT') return;
    // Stored sweep results for this parameter, then a fresh Europe PMC search.
    const stored = lit.filter(x => x.item.links.includes(n.id)).map(x => x.item);
    const row = a => h('div', { class: 'mx-st' }, h('a', { href: a.href }, a.title), h('div', { class: 'mx-dim' }, [a.design, a.journal, a.year, a.cited ? a.cited + ' citations' : ''].filter(Boolean).join(' · ')));
    const query = terms.slice(0, 4).map(t => `"${t.replace(/"/g, '')}"`).join(' OR ');
    // Terms must be in the TITLE: abstracts of big trials list conditions (e.g. hypertension as a side effect) in passing.
    const inTitle = ' AND (' + terms.slice(0, 4).map(t => `TITLE:"${t.replace(/"/g, '')}"`).join(' OR ') + ')';
    searchArticles({ query, raw: inTitle + (n.anchor ? ` AND TITLE_ABS:"${n.anchor}"` : '') + ' AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")', days: 5 * 365, openOnly: false, pageSize: 6, sort: 'cited' })
      .then(r => {
        if (!side.classList.contains('open') || lock !== n) return;
        const fresh = r.results.filter(a => !stored.some(s => s.id === keyOf(a))).map(a => ({ title: a.title, href: '#paper/' + encodeURIComponent(keyOf(a)), journal: a.journal, year: a.year, cited: a.citedBy, design: (a.pubTypes || []).find(t => /meta|systematic|random/i.test(t)) || '' }));
        const all = [...stored.map(s => ({ ...s, design: s.design + ' · linked by sweep' })), ...fresh];
        liveEv.replaceChildren(...(all.length ? all.slice(0, 10).map(row) : [h('p', { class: 'mx-dim' }, 'No recent reviews or trials matched these terms.')]),
          h('p', { class: 'mx-dim' }, `${r.hitCount.toLocaleString()} matching reviews & trials in Europe PMC.`));
      }).catch(() => liveEv.replaceChildren(...(stored.length ? stored.map(row) : []), h('p', { class: 'mx-dim' }, 'Europe PMC did not answer — try again shortly.')));
    communityFor(terms).then(list => { comm.replaceChildren(...(list.length ? list.map(p => h('div', { class: 'mx-st' }, h('a', { href: '#mp/' + encodeURIComponent(p.id) }, p.title), h('div', { class: 'mx-dim' }, p.kind + (p.by ? ' · ' + p.by : '')))) : [h('p', { class: 'mx-dim' }, online() ? 'No Evidara community posts on this yet — ' : 'Community posts need the Evidara server. ', h('a', { href: '#reels' }, 'post one'))])); });
  }
  let commCache = null;
  async function communityFor(terms) {
    if (!online()) return [];
    try { commCache ??= (await api('/mposts/feed?limit=80')).posts || []; } catch { return []; }
    const res = terms.filter(t => t.length >= 4).map(t => new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i'));
    return commCache.filter(p => { const s = [p.caption, p.paperTitle, p.extra?.title, (p.tags || []).join(' ')].join(' '); return res.some(r => r.test(s)); })
      .slice(0, 4).map(p => ({ id: p.id, title: (p.extra?.title || p.paperTitle || (p.caption || '').split('\n')[0] || 'Post').slice(0, 120), kind: p.kind === 'reel' ? 'Reel' : 'Post', by: p.author?.name || '' }));
  }
  function shareMx(n) {
    import('./sharecard.js').then(S => S.openShare({ extra: [{ id: 'matrix', label: n ? 'MATRIX · ' + n.label : 'Evidara MATRIX', line: n ? (n.desc || '').slice(0, 80) : 'Every parameter on one ring, every link evidence-graded', url: base() + 'app.html#matrix' + (n ? '/' + encodeURIComponent(n.id) : '') }], target: 'matrix' })).catch(() => toast('Could not open sharing'));
  }

  // ---------- live intake (network)
  let poll = 0, seen = new Set(), firstLoad = true;
  async function pullLive() {
    if (!online()) { liveBox.update(null, 'Live intake needs the Evidara server.'); return; }
    let r; try { r = await api('/matrix/intake?lens=' + encodeURIComponent(D.lens) + '&limit=150'); } catch (e) { liveBox.update(null, 'Could not reach the research loop: ' + e.message); return; }
    liveTotal = r.total || 0;
    const items = (r.items || []).filter(it => it.links && it.links.length);
    let fresh = 0;
    for (const it of items.slice().reverse()) {
      if (seen.has(it.id)) continue; seen.add(it.id); fresh++;
      const id = 'lit:' + it.id, href = '#paper/' + encodeURIComponent(it.pmcid || (it.pmid ? 'MED:' + it.pmid : it.id));
      const item = { ...it, href };
      const node = { id, d: 'LIT', label: it.title, desc: [it.design, it.journal, it.year].filter(Boolean).join(' · '), grade: 'L', design: it.design, w: Math.min(1, 0.25 + Math.log10(1 + (it.cited || 0)) / 3), href, terms: [] };
      lit.push({ item, node, edges: it.links.map(t => ({ s: id, t, type: 'ASSOC', grade: 'L', auto: true, note: it.design })) });
      if (!firstLoad) born.set(id, performance.now());
    }
    lit = lit.slice(-120);
    if (fresh) { index(); if (!firstLoad) toast(`MATRIX: ${fresh} new stud${fresh === 1 ? 'y' : 'ies'} linked`); }
    firstLoad = false; setStats(); liveBox.update(r);
  }

  // ---------- panels
  const pn = (title, em, ...kids) => h('section', { class: 'mx-pn' }, h('h3', {}, title, h('em', {}, em)), ...kids);
  // 1 investigation feed
  const feed = h('div', { class: 'mx-feed' });
  const feedRows = () => D.edges.filter(e => e.type !== 'ASSOC').map(e => h('div', { onclick: () => byId[e.s] && focusNode(byId[e.s]) }, h('span', { class: 'mx-ty', style: `color:${TYPE_COL[e.type]}` }, e.type.toLowerCase()), ' ', h('b', {}, byId[e.s]?.label || e.s), ' → ', byId[e.t]?.label || e.t, ' ', h('em', {}, e.grade)));
  const feedIn = h('div', { class: 'mx-feed-in' }, ...feedRows(), ...feedRows());
  feed.append(feedIn);
  // 2 live research loop
  const liveList = h('div', { class: 'mx-livelist' }), liveStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' connecting…');
  const liveBox = {
    update(r, err) {
      if (err) { liveStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' ' + err); return; }
      const ago = r.last?.at ? Math.round((Date.now() - Date.parse(r.last.at)) / 6e4) : null;
      liveStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` research loop live · ${r.total} studies linked`, h('small', {}, ago == null ? ' · first sweep starting' : ` · last sweep ${ago < 60 ? ago + ' min' : Math.round(ago / 60) + ' h'} ago (${(r.last.nodes || []).map(id => byId[id]?.label || id).slice(0, 3).join(', ')}) · every 2 h`));
      liveList.replaceChildren(...(r.items || []).slice(0, 14).map(it => h('div', { class: 'mx-li' }, h('a', { href: '#paper/' + encodeURIComponent(it.pmcid || (it.pmid ? 'MED:' + it.pmid : it.id)) }, it.title), h('div', { class: 'mx-dim' }, it.design + ' · ' + (it.year || '') + ' → ', ...it.links.slice(0, 4).map(id => byId[id] ? h('button', { type: 'button', class: 'mx-chip', onclick: () => focusNode(byId[id]) }, byId[id].label) : '')))));
      if (!(r.items || []).length) liveList.replaceChildren(h('p', { class: 'mx-dim' }, 'The first sweep has started — studies appear here within a few minutes.'));
    },
  };
  // 3 determinant × burden field
  const heat = h('canvas', { class: 'mx-pc', height: 300 }), heatRead = h('div', { class: 'mx-foot' }, 'hover a cell · click to open the driver');
  // 4 cascades
  const casc = h('canvas', { class: 'mx-pc', height: 200 }), cascNote = h('div', { class: 'mx-foot' });
  const cNames = Object.keys(D.cascades || {}); let cSel = cNames[0];
  const cBtns = h('div', { class: 'mx-scen' }, ...cNames.map(nm => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(nm === cSel), onclick: () => { cSel = nm; cBtns.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.textContent === nm))); drawCasc(); } }, nm)));
  // 5 policy dispatch
  const verdict = g => ({ A: 'USE', B: 'CONSIDER', C: 'SELECTIVE', D: 'SELECTIVE', X: 'AVOID' }[g]);
  const tx = h('table', { class: 'mx-tx' }, h('tr', {}, h('th', {}, 'Intervention'), h('th', {}, 'Verdict'), h('th', {}, 'Effect')), ...(D.treatment || []).map(t => h('tr', { title: t.src }, h('td', {}, t.n), h('td', {}, h('span', { class: 'mx-v v-' + verdict(t.g) }, verdict(t.g))), h('td', {}, t.eff))));
  // 6 evidence index
  const gr = ['A', 'B', 'C', 'D', 'X'];
  const idx = h('div', { class: 'mx-idx' }, h('span', { class: 'h' }, ''), ...gr.map(g => h('span', { class: 'h' }, g)), h('span', { class: 'h' }, 'n'),
    ...D.domains.filter(d => d[0] !== 'LIT').flatMap(([code, name]) => { const ns = D.nodes.filter(n => n.d === code), mx = Math.max(1, ...gr.map(g => ns.filter(n => n.grade === g).length));
      return [h('button', { type: 'button', class: 'mx-ic', title: name, onclick: () => focusDom(code) }, code), ...gr.map(g => { const c = ns.filter(n => n.grade === g).length; return h('span', { class: 'cell', title: `${name}: ${c} × grade ${g}`, style: `background:${c ? GRADE_COL[g] : 'var(--mxl)'};opacity:${c ? 0.25 + 0.75 * c / mx : 1}` }); }), h('span', { class: 'st' }, String(ns.length))]; }));
  // 7 care-continuum levels
  const stg = h('div', { class: 'mx-stg' }), stgBtns = h('div', { class: 'mx-scen' });
  const showStage = i => { stgBtns.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', String(i === j))); stg.replaceChildren(...(D.stageMatrix || []).flatMap(r => [h('span', {}, r[0]), h('b', {}, r[i + 1])])); };
  (D.stages || []).forEach((s, i) => stgBtns.append(h('button', { type: 'button', class: 'mx-b', onclick: () => showStage(i) }, s.split(' ')[0])));
  const stgName = h('em', {}, (D.stages || [''])[1] || '');
  stgBtns.addEventListener('click', e => { const b = e.target.closest('button'); if (b) stgName.textContent = D.stages[[...stgBtns.children].indexOf(b)]; });
  // 8 reality check + pathway
  const qa = h('div', { class: 'mx-qa' }, ...(D.cure || []).map(([qq, a, why, g]) => h('div', {}, h('b', {}, qq), h('div', { class: 'ans ' + (/^No/.test(a) ? 'no' : /^Yes/.test(a) ? 'yes' : 'part') }, a), h('p', {}, why, ' ', h('em', {}, 'Grade ' + g)))));
  const path = h('div', { class: 'mx-path' }, ...(D.pathway || []).map(([n, t, d, who]) => h('div', {}, h('small', {}, `STEP ${n} · ${who}`), h('b', {}, t), h('p', {}, d))));

  panels.append(
    pn('Investigation feed', 'typed links · click to trace', feed),
    pn('Research loop', 'network · auto-updating', liveStat, liveList, h('button', { type: 'button', class: 'mx-b', onclick: () => pullLive() }, 'Refresh now')),
    pn('Determinant × burden field', 'link density', heat, heatRead),
    pn('Care cascades', 'where people are lost', cBtns, casc, cascNote),
    pn('Policy dispatch', 'use · consider · selective · avoid', h('div', { class: 'mx-scroll' }, tx)),
    pn('Evidence index', 'grade × domain · click a code', h('div', { class: 'mx-scroll' }, idx)),
    pn('Care-continuum levels', 'what each level does', stgBtns, h('div', { class: 'mx-mute' }, stgName), stg),
    h('section', { class: 'mx-pn mx-wide' }, h('h3', {}, 'Is there an absolute solution?', h('em', {}, 'stated plainly, with the grade')), qa, path));
  if ((D.stages || []).length) { showStage(1); }

  function drawHeat(hi) {
    const g = heat.getContext('2d'), w = heat.clientWidth, hh = 300, d2 = Math.min(2, devicePixelRatio || 1); heat.width = w * d2; heat.height = hh * d2; g.setTransform(d2, 0, 0, d2, 0, 0);
    const rows = D.drivers || [], cols = D.tops || [], lx = Math.min(130, w * 0.38), top = 60, cw = (w - lx - 4) / Math.max(1, cols.length), ch = (hh - top - 4) / Math.max(1, rows.length);
    g.font = '9px ui-monospace, monospace'; g.textBaseline = 'middle';
    cols.forEach((c, j) => { g.save(); g.translate(lx + cw * (j + 0.5), top - 4); g.rotate(-Math.PI / 3); g.fillStyle = hi && hi[1] === j ? C.bone : C.mute; g.fillText((byId[c]?.label || c).slice(0, 14), 0, 0); g.restore(); });
    rows.forEach((r, i) => { g.fillStyle = hi && hi[0] === i ? C.bone : C.mute; g.fillText((byId[r]?.label || r).slice(0, 20), 0, top + ch * (i + 0.5));
      cols.forEach((c, j) => { const v = D.heat?.[i]?.[j] || 0; g.fillStyle = v ? (hi && hi[0] === i && hi[1] === j ? C.bone : C.lilac) : '#1b1b20'; g.globalAlpha = v ? 0.85 : 1; g.fillRect(lx + cw * j + 1, top + ch * i + 1, cw - 2, ch - 2); g.globalAlpha = 1; }); });
    heat._geo = { lx, top, cw, ch, rows, cols };
  }
  heat.addEventListener('mousemove', e => { const G = heat._geo; if (!G) return; const r = heat.getBoundingClientRect(), j = Math.floor((e.clientX - r.left - G.lx) / G.cw), i = Math.floor((e.clientY - r.top - G.top) / G.ch);
    if (i >= 0 && j >= 0 && i < G.rows.length && j < G.cols.length) { drawHeat([i, j]); const v = D.heat?.[i]?.[j]; heatRead.textContent = `${byId[G.rows[i]]?.label} → ${byId[G.cols[j]]?.label}: ${v ? 'direct link in the atlas' : 'no direct link'}`; } });
  heat.addEventListener('click', e => { const G = heat._geo; const r = heat.getBoundingClientRect(), i = Math.floor((e.clientY - r.top - G.top) / G.ch); if (G.rows[i] && byId[G.rows[i]]) { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[G.rows[i]]); } });
  function drawCasc() {
    const g = casc.getContext('2d'), w = casc.clientWidth, hh = 200, d2 = Math.min(2, devicePixelRatio || 1); casc.width = w * d2; casc.height = hh * d2; g.setTransform(d2, 0, 0, d2, 0, 0);
    const s = D.cascades?.[cSel] || []; const bw = w / Math.max(1, s.length); g.font = '9px ui-monospace, monospace'; g.textAlign = 'center';
    s.forEach(([lab, v], i) => { const x = i * bw + 6, bh = (hh - 46) * v / 100, prev = i ? s[i - 1][1] : v, lost = (hh - 46) * (prev - v) / 100;
      g.fillStyle = C.fg; g.fillRect(x, hh - 28 - bh, bw - 12, bh); if (lost > 0) { g.fillStyle = C.rose; g.globalAlpha = 0.55; g.fillRect(x, hh - 28 - bh - lost, bw - 12, lost); g.globalAlpha = 1; }
      g.fillStyle = C.bone; g.fillText(v + '%', x + (bw - 12) / 2, hh - 34 - bh - Math.max(0, lost)); g.fillStyle = C.mute; let tl = lab; while (tl.length > 3 && g.measureText(tl).width > bw - 10) tl = tl.slice(0, -2); if (tl !== lab) tl = tl.slice(0, -1) + '…'; g.fillText(tl, x + (bw - 12) / 2, hh - 12); });
    cascNote.textContent = D.cascadeNotes?.[cSel] || '';
  }
  const pro = new ResizeObserver(() => { drawHeat(); drawCasc(); }); pro.observe(panels);

  // ---------- start
  raf = requestAnimationFrame(frame);
  if (deep && byId[deep]) setTimeout(() => focusNode(byId[deep]), 400);
  else if (!store.get('mxToured', false) && !reduce()) { store.set('mxToured', true); setTimeout(() => { if (cv.isConnected && !lock) startTour(); }, 1600); }
  pullLive().then(() => { if (deep && !byId[deep] && deep.startsWith('lit:')) { /* a live study not in the latest 150 */ } else if (deep && byId[deep] && !lock) focusNode(byId[deep]); });
  poll = setInterval(() => { if (!document.hidden && cv.isConnected) pullLive(); }, 5 * 60e3);
}
