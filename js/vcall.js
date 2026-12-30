// The live validation call (opened from js/vroom.js). Video, audio, screens, annotations, reactions and captions go
// directly between the participants' browsers: WebRTC media plus one data channel per pair of people. Evidara's
// server passes the connection set-up messages, enforces the room controls (who is in, who may share, co-hosts,
// people removed, a locked room's waiting list) and keeps the written record: checks, notes, chat, data-file and
// capture fingerprints, screen shares, moderation and recording consents.
import { h, toast, download, copyText } from './util.js';
import { icon } from './icons.js';
import { readTable, sampleRows, diffTables, keyCandidates } from './vdata.js';
import { STATUS, STAGES, checkState, fingerprint, pickFile, fileRow, verifyFile, eventText, fmtTime } from './vroom.js';

const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const MAX_CALL = 8;   // peer-to-peer: every participant sends to every other, so groups stay small
const REACTS = ['\u{1F44D}', '\u{1F44F}', '\u2705', '\u2753', '\u{1F62E}', '\u{1F389}'];
const INK = ['#ff5a4f', '#ffd166', '#3ccf7a', '#4cc9f0', '#c77dff', '#ffffff', '#111111'];
const rnd = (n = 10) => Math.random().toString(36).slice(2, 2 + n);
const colorFor = id => INK[[...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 5];
const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
const typing = () => { const a = document.activeElement; return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable); };
const sha256hex = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const BOARD = [1600, 900];

export function inCall(box, B, m, me, mode, localStream, head) {
  const sid = rnd(10);
  const peers = new Map();        // userId -> peer
  const tiles = new Map();        // key -> tile ('<user>:cam', '<user>:screen', 'board')
  const outSig = [], outLog = [], log = [];
  let after = 0, logAfter = 0, first = true, joined = false, left = false, timer = 0, busy = false;
  let R = m.room || { lock: false, share: 'all', grants: [], cohosts: [], admitted: [], removed: [] };
  let canCheck = m.role !== 'viewer' || !!m.cohost;
  let present = [], waitList = [], waiting = false, baseline = Infinity;
  let screen = null, camTrack = localStream?.getVideoTracks()[0] || null;
  let layoutMode = 'auto', pinned = null, speaker = null, speakerAt = 0, lowBw = false, sinkId = '', showCaps = true;
  let focusItem = null, hands = new Map(), chatSeen = 0;
  const isMod = id => id === m.hostId || R.cohosts.includes(id);
  const canShare = id => R.share === 'all' || isMod(id) || R.grants.includes(id);
  const meMod = () => isMod(me.id);
  const nameOf = id => id === me.id ? me.name : (peers.get(id)?.name || present.find(p => p.id === id)?.name || 'Someone');
  const cleanups = [];
  const every = (fn, ms) => { const t = setInterval(fn, ms); cleanups.push(() => clearInterval(t)); };

  // ---------- layout ----------
  const mainEl = h('div', { class: 'vr-main', hidden: true });
  const gridEl = h('div', { class: 'vr-grid-v' });
  const caps = h('div', { class: 'vr-caps', 'aria-live': 'polite' });
  const banner = h('div', { class: 'vr-focus', hidden: true });
  const netNote = h('div', { class: 'vr-net meta' });
  const bar = h('div', { class: 'vr-bar', role: 'toolbar', 'aria-label': 'Call controls' });
  const clock = h('span', { class: 'vr-clock' });
  const layoutSeg = h('div', { class: 'seg small vr-lay', role: 'group', 'aria-label': 'Layout' }, ...[['auto', 'Auto'], ['grid', 'Grid'], ['speaker', 'Speaker']].map(([k, l]) =>
    h('button', { type: 'button', class: k === layoutMode ? 'on' : '', 'data-k': k, onclick: () => setLayout(k) }, l)));
  const boardB = h('button', { class: 'btn small ghost', type: 'button', onclick: () => tiles.has('board') ? closeBoard() : openBoard(true) }, 'Whiteboard');
  const area = h('div', { class: 'vr-area' }, mainEl, gridEl, caps);
  const stage = h('div', { class: 'vr-stage' }, h('div', { class: 'vr-top' }, clock, layoutSeg, boardB, h('button', { class: 'btn small ghost', type: 'button', onclick: e => shortcuts(e.currentTarget) }, 'Shortcuts')), banner, area, netNote, bar);
  const side = h('div', { class: 'vr-side' });
  box.replaceChildren(head(), h('div', { class: 'vr-call' }, stage, side));

  // ---------- popovers ----------
  let pop = null;
  function popover(anchor, ...kids) {
    closePop();
    pop = h('div', { class: 'vr-pop', role: 'menu' }, ...kids);
    document.body.append(pop);
    const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(innerWidth - pw - 8, r.left + r.width / 2 - pw / 2)) + 'px';
    pop.style.top = (r.top - ph - 8 > 8 ? r.top - ph - 8 : Math.min(innerHeight - ph - 8, r.bottom + 8)) + 'px';
    pop.querySelector('button, select, input')?.focus();
    return pop;
  }
  function closePop() { pop?.remove(); pop = null; }
  const onDocDown = e => { if (pop && !pop.contains(e.target)) closePop(); };
  document.addEventListener('pointerdown', onDocDown, true);
  cleanups.push(() => document.removeEventListener('pointerdown', onDocDown, true), closePop);
  const item = (label, fn, on) => h('button', { type: 'button', role: 'menuitem', class: on ? 'on' : '', onclick: () => { closePop(); fn(); } }, label);

  // ---------- tiles ----------
  const ro = new ResizeObserver(es => { for (const e of es) { const T = [...tiles.values()].find(t => t.vw === e.target); if (T) { fit(T); applyView(T); } } });
  cleanups.push(() => ro.disconnect());
  function tile(key, name, { self = false, kind = 'cam', owner = me.id, of = name } = {}) {
    if (tiles.has(key)) return tiles.get(key);
    const v = h('video', { autoplay: true, playsinline: true });
    v.muted = self;
    if (sinkId && !self && v.setSinkId) v.setSinkId(sinkId).catch(() => {});
    const ink = h('canvas', { class: 'vr-ink' });
    const vw = h('div', { class: 'vr-vw' }, kind === 'board' ? null : v, ink);
    const badges = h('span', { class: 'vr-badges' });
    const q = h('span', { class: 'vr-q', hidden: true });
    const T = { key, name, kind, owner, self, of, v, vw, ink, badges, q, strokes: new Map(), laser: [], rect: { x: 0, y: 0, w: 0, h: 0 },
      view: { z: 1, x: 0, y: 0, rot: 0, flip: self && kind === 'cam', inv: false, hc: false, gray: false } };
    const tools = h('span', { class: 'vr-tt' },
      h('button', { type: 'button', class: 'vr-tb', title: 'Spotlight', 'aria-label': 'Spotlight ' + name, onclick: () => pin(T) }, icon('expand', 15)),
      h('button', { type: 'button', class: 'vr-tb', title: 'View options', 'aria-label': 'View options for ' + name, 'aria-haspopup': 'menu', onclick: e => tileMenu(T, e.currentTarget) }, icon('menu', 15)));
    T.el = h('div', { class: `vr-tile ${kind}${self ? ' self' : ''}`, tabindex: 0, dataset: { initial: initials(name), key } }, vw, h('span', { class: 'vr-name' }, name + (self && kind === 'cam' ? ' (you)' : '')), badges, q, tools);
    T.el.addEventListener('dblclick', e => { if (!T.el.classList.contains('drawing') && !e.target.closest('.vr-tt')) pin(T); });
    v.addEventListener('loadedmetadata', () => fit(T)); v.addEventListener('resize', () => fit(T));
    inkHandlers(T); panHandlers(T);
    tiles.set(key, T); ro.observe(vw); applyView(T);
    return T;
  }
  function dropTile(key) {
    const T = tiles.get(key); if (!T) return;
    ro.unobserve(T.vw); T.el.remove(); tiles.delete(key);
    if (pinned === key) pinned = null; if (inkT === T) stopInk(); if (speaker === key) speaker = null;
    arrange();
  }
  function fit(T) {
    const W = T.vw.clientWidth, H = T.vw.clientHeight; if (!W || !H) return;
    const [iw, ih] = T.kind === 'board' ? BOARD : [T.v.videoWidth, T.v.videoHeight];
    let w = W, hh = H, x = 0, y = 0;
    if (iw && ih) { const r = Math.min(W / iw, H / ih); w = iw * r; hh = ih * r; x = (W - w) / 2; y = (H - hh) / 2; }
    Object.assign(T.ink.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
    const d = devicePixelRatio || 1; T.ink.width = Math.max(1, Math.round(w * d)); T.ink.height = Math.max(1, Math.round(hh * d));
    T.rect = { x, y, w, h: hh }; paint(T);
  }
  function applyView(T) {
    const o = T.view, W = T.vw.clientWidth || 1, H = T.vw.clientHeight || 1;
    const fitRot = o.rot % 180 ? Math.min(W / H, H / W) : 1;
    T.vw.style.transform = `translate(${o.x}px, ${o.y}px) scale(${o.z * fitRot}) rotate(${o.rot}deg) scaleX(${o.flip ? -1 : 1})`;
    T.v.style.filter = [o.inv ? 'invert(1) hue-rotate(180deg)' : '', o.hc ? 'contrast(1.6) saturate(1.2)' : '', o.gray ? 'grayscale(1)' : ''].filter(Boolean).join(' ') || 'none';
    T.el.classList.toggle('zoomed', o.z > 1);
    T.el.classList.toggle('viewed', o.z !== 1 || o.rot || o.inv || o.hc || o.gray || (o.flip !== (T.self && T.kind === 'cam')));
  }
  const zoomBy = (T, f) => { const o = T.view; o.z = Math.max(1, Math.min(6, o.z * f)); if (o.z === 1) { o.x = 0; o.y = 0; } applyView(T); };
  function panHandlers(T) {
    let drag = null;
    T.vw.addEventListener('pointerdown', e => { if (T.view.z <= 1 || T.el.classList.contains('drawing')) return; drag = { x: e.clientX - T.view.x, y: e.clientY - T.view.y }; T.vw.setPointerCapture(e.pointerId); });
    T.vw.addEventListener('pointermove', e => { if (!drag) return; T.view.x = e.clientX - drag.x; T.view.y = e.clientY - drag.y; applyView(T); });
    T.vw.addEventListener('pointerup', () => { drag = null; });
    T.el.addEventListener('wheel', e => { if (!e.ctrlKey && T.view.z <= 1) return; e.preventDefault(); zoomBy(T, e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  }
  function tileMenu(T, anchor) {
    const o = T.view, set = (k, v) => () => { o[k] = v; applyView(T); };
    popover(anchor,
      h('div', { class: 'vr-pop-h' }, T.of),
      item(pinned === T.key ? 'Remove spotlight' : 'Spotlight for me', () => pin(T)),
      item('Full screen', () => (T.el.requestFullscreen?.() || Promise.reject()).catch(() => toast('Full screen is not available here'))),
      T.kind !== 'board' && document.pictureInPictureEnabled ? item('Picture in picture', () => T.v.requestPictureInPicture().catch(e => toast(e.message))) : null,
      h('div', { class: 'vr-pop-row' }, h('button', { type: 'button', onclick: () => zoomBy(T, 1.4), 'aria-label': 'Zoom in' }, 'Zoom +'), h('button', { type: 'button', onclick: () => zoomBy(T, 1 / 1.4), 'aria-label': 'Zoom out' }, 'Zoom \u2212'),
        h('button', { type: 'button', onclick: () => { o.rot = (o.rot + 90) % 360; applyView(T); } }, 'Rotate')),
      T.kind !== 'board' ? item((o.flip ? '\u2713 ' : '') + 'Mirror (flip left to right)', set('flip', !o.flip)) : null,
      T.kind !== 'board' ? item((o.inv ? '\u2713 ' : '') + 'Invert colours', set('inv', !o.inv)) : null,
      T.kind !== 'board' ? item((o.hc ? '\u2713 ' : '') + 'High contrast', set('hc', !o.hc)) : null,
      T.kind !== 'board' ? item((o.gray ? '\u2713 ' : '') + 'Greyscale', set('gray', !o.gray)) : null,
      item('Reset view', () => { Object.assign(o, { z: 1, x: 0, y: 0, rot: 0, flip: T.self && T.kind === 'cam', inv: false, hc: false, gray: false }); applyView(T); }),
      h('hr'),
      mode === 'watch' && !peers.size ? null : item(inkT === T ? 'Stop drawing' : 'Draw or point on this', () => inkT === T ? stopInk() : startInk(T)),
      item('Capture as evidence', () => capture(T)),
      h('p', { class: 'meta tiny' }, 'View changes are only on your screen. Drawings are shown to everyone in the call.'));
  }
  function pin(T) { pinned = pinned === T.key ? null : T.key; if (pinned && layoutMode === 'grid') setLayout('auto'); arrange(); }
  function setLayout(k) { layoutMode = k; layoutSeg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); if (k === 'grid') pinned = null; arrange(); }
  function focusTile() {
    if (layoutMode === 'grid') return null;
    if (pinned && tiles.has(pinned)) return tiles.get(pinned);
    if (tiles.has('board')) return tiles.get('board');
    const scr = [...tiles.values()].find(T => T.kind === 'screen' && !T.self); if (scr) return scr;
    if (layoutMode === 'speaker') return (speaker && tiles.get(speaker)) || [...tiles.values()].find(T => !T.self) || null;
    return null;
  }
  function arrange() {
    const F = focusTile();
    if (F) { if (F.el.parentNode !== mainEl) mainEl.replaceChildren(F.el); mainEl.hidden = false; gridEl.classList.add('strip'); }
    else { mainEl.hidden = true; mainEl.replaceChildren(); gridEl.classList.remove('strip'); }
    for (const T of tiles.values()) { if (T !== F && T.el.parentNode !== gridEl) gridEl.append(T.el); T.el.classList.toggle('pinned', T.key === pinned); }
    gridEl.dataset.n = String(gridEl.children.length); gridEl.hidden = !gridEl.children.length;
    for (const T of tiles.values()) if (T.v.srcObject && T.v.paused) T.v.play().catch(() => {});
  }

  // ---------- annotations: pen, highlighter, laser pointer; coordinates are fractions of the video frame ----------
  let inkT = null, tool = 'pen', inkColor = colorFor(me.id);
  const inkBar = h('div', { class: 'vr-inkbar', hidden: true, role: 'toolbar', 'aria-label': 'Drawing tools' });
  area.append(inkBar);
  function drawInkBar() {
    const tb = (k, l) => h('button', { type: 'button', class: 'vr-ib' + (tool === k ? ' on' : ''), onclick: () => { tool = k; drawInkBar(); } }, l);
    inkBar.replaceChildren(h('span', { class: 'vr-ib-t' }, inkT ? 'Drawing on ' + inkT.of : ''), tb('pen', 'Pen'), tb('hl', 'Highlighter'), tb('laser', 'Pointer'),
      ...INK.map(c => h('button', { type: 'button', class: 'vr-sw' + (inkColor === c ? ' on' : ''), style: `background:${c}`, 'aria-label': 'Colour ' + c, onclick: () => { inkColor = c; drawInkBar(); } })),
      h('button', { type: 'button', class: 'vr-ib', onclick: undoInk }, 'Undo'),
      h('button', { type: 'button', class: 'vr-ib', onclick: () => clearInk(inkT, false) }, 'Clear mine'),
      inkT && (meMod() || inkT.owner === me.id) ? h('button', { type: 'button', class: 'vr-ib', onclick: () => clearInk(inkT, true) }, 'Clear all') : null,
      h('button', { type: 'button', class: 'vr-ib on', onclick: stopInk }, 'Done'));
  }
  function startInk(T) { stopInk(); inkT = T; T.el.classList.add('drawing'); inkBar.hidden = false; drawInkBar(); }
  function stopInk() { inkT?.el.classList.remove('drawing'); inkT = null; inkBar.hidden = true; }
  function inkHandlers(T) {
    let st = null, pend = [], flushT = 0;
    const pt = e => [Math.max(0, Math.min(1, e.offsetX / (T.ink.clientWidth || 1))), Math.max(0, Math.min(1, e.offsetY / (T.ink.clientHeight || 1)))];
    const flush = () => { flushT = 0; if (!st || !pend.length) return; bcast({ t: 'ink', k: T.key, s: st.id, c: st.c, w: st.w, a: st.a, p: pend.splice(0) }); };
    T.ink.addEventListener('pointerdown', e => {
      if (inkT !== T) return; e.preventDefault(); T.ink.setPointerCapture(e.pointerId);
      const p = pt(e);
      if (tool === 'laser') { st = { laser: true }; laserAt(T, p, me.id); bcast({ t: 'laser', k: T.key, p }); return; }
      st = { id: rnd(8), c: inkColor, w: tool === 'hl' ? .02 : .004, a: tool === 'hl' ? .35 : 1, pts: [p], by: me.id };
      T.strokes.set(st.id, st); pend = [p]; paint(T); flush();
    });
    T.ink.addEventListener('pointermove', e => {
      if (!st || inkT !== T) return; const p = pt(e);
      if (st.laser) { laserAt(T, p, me.id); if (!flushT) flushT = setTimeout(() => { flushT = 0; bcast({ t: 'laser', k: T.key, p }); }, 40); return; }
      st.pts.push(p); pend.push(p); paint(T); if (!flushT) flushT = setTimeout(flush, 40);
    });
    const end = () => { if (st && !st.laser) { clearTimeout(flushT); flush(); } st = null; };
    T.ink.addEventListener('pointerup', end); T.ink.addEventListener('pointercancel', end);
  }
  function strokesOn(c, T, W, H) {
    for (const s of T.strokes.values()) {
      if (!s.pts.length) continue;
      c.globalAlpha = s.a; c.strokeStyle = s.c; c.lineWidth = Math.max(1, s.w * W); c.lineCap = 'round'; c.lineJoin = 'round';
      c.beginPath(); c.moveTo(s.pts[0][0] * W, s.pts[0][1] * H);
      for (const p of s.pts.length > 1 ? s.pts.slice(1) : [[s.pts[0][0] + .0001, s.pts[0][1]]]) c.lineTo(p[0] * W, p[1] * H);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  function paint(T) {
    const c = T.ink.getContext('2d'), W = T.ink.width, H = T.ink.height;
    c.clearRect(0, 0, W, H);
    if (T.kind === 'board') { c.fillStyle = '#fbfaf7'; c.fillRect(0, 0, W, H); }
    strokesOn(c, T, W, H);
    const now = performance.now();
    T.laser = T.laser.filter(l => now - l.at < 900);
    for (const l of T.laser) { const a = 1 - (now - l.at) / 900; c.fillStyle = l.c; c.globalAlpha = a; c.beginPath(); c.arc(l.p[0] * W, l.p[1] * H, Math.max(4, W * .007) * (0.6 + a * .6), 0, 7); c.fill(); }
    c.globalAlpha = 1;
    if (T.laser.length && !T.raf) T.raf = requestAnimationFrame(() => { T.raf = 0; paint(T); });
  }
  const laserAt = (T, p, by) => { T.laser.push({ p, at: performance.now(), c: by === me.id ? inkColor : colorFor(by) }); paint(T); };
  function undoInk() {
    if (!inkT) return; const mine = [...inkT.strokes.values()].filter(s => s.by === me.id); const s = mine[mine.length - 1]; if (!s) return;
    inkT.strokes.delete(s.id); paint(inkT); bcast({ t: 'ink-del', k: inkT.key, s: s.id });
  }
  function clearInk(T, all) {
    if (!T) return; for (const [k, s] of T.strokes) if (all || s.by === me.id) T.strokes.delete(k);
    paint(T); bcast({ t: 'ink-clear', k: T.key, all });
  }
  function openBoard(announce) {
    if (!tiles.has('board')) { tile('board', 'Whiteboard', { kind: 'board', owner: 'board', of: 'Whiteboard' }); arrange(); }
    boardB.textContent = 'Hide whiteboard'; if (announce) bcast({ t: 'board' });
  }
  function closeBoard() { dropTile('board'); boardB.textContent = 'Whiteboard'; }

  // Saves a still of a tile (with its drawings) on this device; only its SHA-256 fingerprint goes into the record.
  async function capture(T) {
    const [iw, ih] = T.kind === 'board' ? BOARD : [T.v.videoWidth, T.v.videoHeight];
    if (!iw) { toast('Nothing to capture yet'); return; }
    const label = prompt('What does this capture show? It goes into the record with the image\u2019s fingerprint. No patient details.', '');
    if (label === null) return;
    const cv = document.createElement('canvas'); cv.width = iw; cv.height = ih + 30; const c = cv.getContext('2d');
    if (T.kind === 'board') { c.fillStyle = '#fbfaf7'; c.fillRect(0, 0, iw, ih); } else c.drawImage(T.v, 0, 0, iw, ih);
    strokesOn(c, T, iw, ih);
    c.fillStyle = '#111'; c.fillRect(0, ih, iw, 30); c.fillStyle = '#fff'; c.font = '14px sans-serif';
    c.fillText(`Evidara validation call \u00b7 ${m.title.slice(0, 60)} \u00b7 ${T.of} \u00b7 ${new Date().toLocaleString()}`, 10, ih + 20);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    if (!blob) { toast('Could not capture this tile'); return; }
    const hex = await sha256hex(await blob.arrayBuffer());
    download(`evidara-capture-${m.id.slice(0, 6)}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`, blob, 'image/png');
    addLog('snapshot', { of: T.of.slice(0, 120), kind: T.kind, w: iw, h: ih + 30, size: blob.size, sha256: hex, label: label.trim().slice(0, 200) });
    toast('Saved on this computer. Its fingerprint is in the record.');
  }

  // ---------- data channel messages ----------
  function bcast(o) { const s = JSON.stringify(o); for (const p of peers.values()) if (p.dc?.readyState === 'open') { try { p.dc.send(s); } catch { /* closed */ } } }
  function sendTo(p, o) { if (p.dc?.readyState === 'open') { try { p.dc.send(JSON.stringify(o)); } catch { /* closed */ } } }
  const stateMsg = () => ({ t: 'st', mic: !!localStream?.getAudioTracks().some(t => t.enabled), cam: !!camTrack?.enabled, scr: screen?.id || null });
  function resendInk(p) {
    for (const T of tiles.values()) for (const s of T.strokes.values()) if (s.by === me.id) sendTo(p, { t: 'ink', k: T.key, s: s.id, c: s.c, w: s.w, a: s.a, p: s.pts });
    if (tiles.has('board')) sendTo(p, { t: 'board' });
  }
  const tileKey = (from, k) => k === 'board' ? 'board' : k;
  function onMsg(p, o) {
    switch (o.t) {
      case 'st': p.st = { mic: !!o.mic, cam: !!o.cam }; p.screenId = o.scr || null; place(p); badges(); break;
      case 'ink': {
        if (o.k === 'board') openBoard(false);
        const T = tiles.get(tileKey(p.id, o.k)); if (!T || typeof o.s !== 'string' || !Array.isArray(o.p)) return;
        let s = T.strokes.get(o.s); if (!s) { if (T.strokes.size > 3000) return; s = { id: o.s, c: /^#[0-9a-f]{6}$/i.test(o.c) ? o.c : '#ff5a4f', w: Math.min(.05, +o.w || .004), a: Math.min(1, +o.a || 1), pts: [], by: p.id }; T.strokes.set(o.s, s); }
        if (s.by !== p.id) return;
        for (const q of o.p.slice(0, 2000)) if (Array.isArray(q)) s.pts.push([+q[0] || 0, +q[1] || 0]);
        paint(T); break;
      }
      case 'ink-del': { const T = tiles.get(o.k); const s = T?.strokes.get(o.s); if (s && s.by === p.id) { T.strokes.delete(o.s); paint(T); } break; }
      case 'ink-clear': { const T = tiles.get(o.k); if (!T) return; const all = o.all && (isMod(p.id) || T.owner === p.id); for (const [k, s] of T.strokes) if (all || s.by === p.id) T.strokes.delete(k); paint(T); break; }
      case 'laser': { const T = tiles.get(o.k); if (T && Array.isArray(o.p)) laserAt(T, [+o.p[0] || 0, +o.p[1] || 0], p.id); break; }
      case 'board': openBoard(false); break;
      case 're': if (REACTS.includes(o.e)) burst(p.cam, o.e); break;
      case 'cap': if (showCaps && typeof o.x === 'string') caption(p.id, p.name, o.x.slice(0, 300), !!o.f); break;
    }
  }

  // ---------- peers ----------
  const selfCam = tile(`${me.id}:cam`, me.name, { self: true, of: me.name });
  if (localStream) selfCam.v.srcObject = localStream;
  if (!camTrack) selfCam.el.classList.add('noav');
  arrange();
  const send = (to, kind, data) => { const p = peers.get(to); outSig.push({ to, kind, data: { s: sid, t: p?.sid, d: data } }); kick(); };
  const addLog = (kind, data) => { outLog.push({ kind, data }); kick(); };

  // Perfect negotiation (W3C WebRTC pattern): both sides may offer; the "polite" side yields on a collision.
  function makePeer(pi) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const p = { id: pi.id, sid: pi.sid, name: pi.name, mode: pi.mode, pc, polite: me.id < pi.id, makingOffer: false, ignoreOffer: false, pendingIce: [],
      streams: new Map(), screenId: null, st: { mic: pi.mode === 'call', cam: pi.mode === 'call' }, scr: null, q: null };
    p.cam = tile(`${pi.id}:cam`, pi.name, { owner: pi.id, of: pi.name });
    if (pi.mode === 'watch') p.cam.el.classList.add('noav');
    peers.set(pi.id, p);
    p.dc = pc.createDataChannel('evd', { negotiated: true, id: 0 });
    p.dc.onopen = () => { sendTo(p, stateMsg()); resendInk(p); };
    p.dc.onmessage = e => { if (typeof e.data === 'string' && e.data.length < 200000) { try { onMsg(p, JSON.parse(e.data)); } catch { /* ignore a bad message */ } } };
    if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    else { pc.addTransceiver('audio', { direction: 'recvonly' }); pc.addTransceiver('video', { direction: 'recvonly' }); }
    if (screen) addScreenTo(p);
    pc.onnegotiationneeded = async () => { try { p.makingOffer = true; await pc.setLocalDescription(); send(pi.id, 'desc', pc.localDescription.toJSON()); } catch { /* retried on next change */ } finally { p.makingOffer = false; } };
    pc.onicecandidate = ({ candidate }) => { if (candidate) send(pi.id, 'ice', candidate.toJSON()); };
    pc.ontrack = ({ track, streams }) => {
      const s = streams[0] || p.streams.get('_') || new MediaStream(); if (!streams[0]) { s.addTrack(track); p.streams.set('_', s); } else p.streams.set(s.id, s);
      s.onremovetrack = () => { if (!s.getTracks().length) p.streams.delete(s.id); place(p); };
      s.onaddtrack = () => place(p);
      track.onunmute = () => place(p);
      place(p); rec?.addStream(s);
    };
    pc.onconnectionstatechange = () => {
      p.cam.el.dataset.state = pc.connectionState;
      if (pc.connectionState === 'failed') { pc.restartIce?.(); netNote.textContent = `Could not connect to ${p.name} directly. A network may be blocking peer-to-peer video; a phone hotspot or another network usually works.`; }
      if (pc.connectionState === 'connected') { netNote.textContent = ''; applyBw(p); }
    };
    arrange();
    return p;
  }
  // which incoming stream is the camera and which the shared screen (the sharer says which, over the data channel)
  function place(p) {
    let camS = null, scrS = null;
    for (const s of p.streams.values()) { if (!s.getTracks().length) continue; if (p.screenId && s.id === p.screenId) scrS = s; else if (!camS) camS = s; }
    if (p.cam.v.srcObject !== camS) { p.cam.v.srcObject = camS; p.cam.v.play?.().catch(() => {}); }
    p.cam.el.classList.toggle('noav', !camS?.getVideoTracks().some(t => t.readyState === 'live') || p.st.cam === false);
    if (camS) meter(p.cam.key, camS);
    const key = p.id + ':screen';
    if (scrS && scrS.getVideoTracks().length) {
      const T = tile(key, p.name + '\u2019s screen', { kind: 'screen', owner: p.id, of: p.name + '\u2019s screen' });
      if (T.v.srcObject !== scrS) { T.v.srcObject = scrS; T.v.play?.().catch(() => {}); rec?.addStream(scrS); }
    } else if (tiles.has(key)) dropTile(key);
    arrange();
  }
  function dropPeer(uidv) {
    const p = peers.get(uidv); if (!p) return;
    try { p.pc.close(); } catch { /* */ }
    peers.delete(uidv); dropTile(p.cam.key); dropTile(uidv + ':screen'); unmeter(p.cam.key);
    capLines.get(uidv)?.el.remove(); capLines.delete(uidv);
    arrange();
  }
  async function onSignal(s) {
    const p = peers.get(s.from); const env = s.data || {};
    if (!p || env.s !== p.sid || (env.t && env.t !== sid)) return;     // from an older session of theirs or mine
    const pc = p.pc;
    try {
      if (s.kind === 'bye') { dropPeer(s.from); return; }
      if (s.kind === 'desc') {
        const desc = env.d;
        const collision = desc.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision; if (p.ignoreOffer) return;
        await pc.setRemoteDescription(desc);
        for (const c of p.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (desc.type === 'offer') { await pc.setLocalDescription(); send(s.from, 'desc', pc.localDescription.toJSON()); }
      } else if (s.kind === 'ice') {
        if (!pc.remoteDescription) p.pendingIce.push(env.d); else await pc.addIceCandidate(env.d).catch(e => { if (!p.ignoreOffer) throw e; });
      }
    } catch { /* a failed step is recovered by the next offer or an ICE restart */ }
  }

  // ---------- the sync loop ----------
  const waitBox = h('div', { class: 'vr-wait', hidden: true }, h('div', {}, h('h3', {}, 'Waiting for the host to let you in'), h('p', { class: 'meta' }, 'The room is locked. The host or a co-host has been told you are here.'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => finish('You left the waiting room.') }, 'Leave')));
  area.append(waitBox);
  const kick = () => { if (!busy && !left) { clearTimeout(timer); timer = setTimeout(tick, 120); } };
  async function tick() {
    if (left) return; busy = true;
    const body = { sid, mode, first, after, logAfter, signals: outSig.splice(0), log: outLog.splice(0) };
    if (!joined) body.log.unshift({ kind: 'join', data: { mode, camera: !!camTrack, mic: !!localStream?.getAudioTracks().length, sid } });
    try {
      const r = await B.api(`/vmeets/${m.id}/sync`, { method: 'POST', body });
      if (r.ended) { m.status = 'ended'; finish('The host ended the meeting.'); return; }
      if (r.room) setRoom(r.room);
      if (r.waiting) {
        if (!waiting) { waiting = true; waitBox.hidden = false; }
        busy = false; timer = setTimeout(tick, 2500); return;
      }
      if (waiting) { waiting = false; waitBox.hidden = true; toast('You are in'); }
      first = false; joined = true;
      if (typeof r.canCheck === 'boolean' && r.canCheck !== canCheck) { canCheck = r.canCheck; panel.refresh(true); }
      if (m.status !== r.status) { m.status = r.status; box.querySelector('.vr-head')?.replaceWith(head()); }
      // peers: connect to new ones (two watchers need no connection), drop the ones that left or rejoined
      const all = r.peers.slice(0, 40);
      const newWait = all.filter(p => p.mode === 'wait');
      if (meMod()) for (const w of newWait) if (!waitList.some(x => x.id === w.id)) toast(`${w.name} is waiting to join. Open People to let them in.`);
      waitList = newWait;
      const seen = new Set();
      for (const pi of all) {
        if (pi.mode === 'wait') continue;
        seen.add(pi.id);
        const cur = peers.get(pi.id);
        if (cur && cur.sid !== pi.sid) dropPeer(pi.id);
        if (!peers.has(pi.id) && !(mode === 'watch' && pi.mode === 'watch')) {
          if ([...peers.values()].filter(x => x.mode === 'call').length >= MAX_CALL - 1 && pi.mode === 'call') { netNote.textContent = `More than ${MAX_CALL} people are on camera; some are not shown.`; continue; }
          makePeer(pi);
        }
        const p2 = peers.get(pi.id); if (p2) p2.mode = pi.mode;
      }
      for (const k of [...peers.keys()]) if (!seen.has(k)) dropPeer(k);
      for (const s of r.signals) { after = Math.max(after, s.id); await onSignal(s); }
      present = all.filter(p => p.mode !== 'wait');
      if (r.log.length) { const fresh = []; for (const e of r.log) { logAfter = Math.max(logAfter, e.id); log.push(e); fresh.push(e); } onLog(fresh); }
      else panel.refresh();
    } catch (e) {
      if (/removed you/i.test(e.message)) { finish('The host removed you from this call.'); return; }
      if (/cancel/i.test(e.message)) { finish(e.message); return; }
      outSig.unshift(...body.signals); outLog.unshift(...body.log.filter(x => x.kind !== 'join'));
      netNote.textContent = 'Connection to Evidara interrupted; retrying\u2026';
    }
    busy = false;
    if (left) return;
    const settling = [...peers.values()].some(p => !['connected', 'closed'].includes(p.pc.connectionState));
    timer = setTimeout(tick, outSig.length || outLog.length ? 150 : settling ? 1000 : 2500);
  }
  function setRoom(r) {
    const wasMod = meMod(), couldShare = canShare(me.id);
    R = r;
    if (meMod() !== wasMod) { toast(meMod() ? 'You are now a co-host' : 'You are no longer a co-host'); drawBar(); panel.refresh(true); }
    else if (canShare(me.id) !== couldShare) { toast(canShare(me.id) ? 'You can now share your screen' : 'Screen sharing is now limited to the host, co-hosts and people they allow'); drawBar(); }
    if (screen && !canShare(me.id)) stopShare();
  }

  // ---------- the record: entries arriving from everyone ----------
  function onLog(fresh) {
    for (const e of fresh) {
      if (baseline === Infinity && e.user_id === me.id && e.kind === 'join' && e.data.sid === sid) baseline = e.id;
      if (e.id <= baseline || e.user_id === me.id) continue;
      const d = e.data || {};
      if (e.kind === 'mod') {
        const forMe = d.target === me.id || d.target === 'all';
        if (d.act === 'mute' && forMe) { const t = localStream?.getAudioTracks()[0]; if (t?.enabled) { t.enabled = false; drawBar(); bcast(stateMsg()); toast(`${e.name} muted you. Unmute when you need to speak.`); } }
        if (d.act === 'lower' && forMe && hands.get(me.id)) toast(`${e.name} lowered your hand`);
        if ((d.act === 'remove' || d.act === 'deny') && d.target === me.id) { finish(d.act === 'deny' ? 'The host did not let you in.' : 'The host removed you from this call.'); return; }
        if (d.act === 'remove') dropPeer(d.target);
      }
      if (e.kind === 'edited' && (d.fields || []).some(f => ['checklist', 'title', 'purpose', 'startsAt', 'durationMin'].includes(f))) refetch();
      if (e.kind === 'hand' && d.up && meMod()) toast(`${e.name} ${d.why === 'share' ? 'asks to share their screen' : 'raised their hand'}`);
      if (e.kind === 'chat' && panel.cur() !== 'chat') toast(`${e.name}: ${String(d.text).slice(0, 80)}`);
    }
    // state from the whole record so far
    hands = new Map(); let fi = null;
    for (const e of log) {
      if (e.kind === 'hand') hands.set(e.user_id, e.data.up ? (e.data.why || 'hand') : null);
      if (e.kind === 'mod' && e.data.act === 'lower') { if (e.data.target === 'all') hands = new Map(); else hands.delete(e.data.target); }
      if (e.kind === 'mod' && e.data.act === 'focus') fi = e.data.value || null;
    }
    if (fi !== focusItem) { focusItem = fi; const it = m.checklist.find(x => x.id === fi); banner.hidden = !it; banner.replaceChildren(it ? h('span', {}, h('b', {}, 'Now checking: '), it.text, h('span', { class: 'meta' }, ' \u00b7 ' + it.stage)) : ''); if (it) panel.show('checks'); }
    badges(); drawBar(); panel.refresh(); consentPrompts(); checkRecording();
    recBadge.hidden = !recOn();
  }
  async function refetch() {
    try { const r = await B.api('/vmeets/' + encodeURIComponent(m.id)); const { role, cohost } = m; Object.assign(m, r.meeting, { role, cohost }); box.querySelector('.vr-head')?.replaceWith(head()); panel.refresh(true); } catch { /* next change */ }
  }
  async function modAct(act, target = '', name = '', value = '') {
    try { const r = await B.api(`/vmeets/${m.id}/room`, { method: 'POST', body: { act, target, name, value } }); setRoom(r.room); kick(); panel.refresh(true); return true; }
    catch (e) { toast(e.message); return false; }
  }
  function badges() {
    const set = (T, uid2, st) => {
      if (!T) return; const hand = hands.get(uid2);
      T.badges.replaceChildren(...[isMod(uid2) ? (uid2 === m.hostId ? 'Host' : 'Co-host') : null, hand ? (hand === 'share' ? '\u270B wants to share' : '\u270B') : null,
        st && st.mic === false ? 'muted' : null].filter(Boolean).map(t => h('span', { class: 'vr-bdg' + (t.startsWith('\u270B') ? ' hand' : '') }, t)));
    };
    set(selfCam, me.id, stateMsg());
    for (const p of peers.values()) { set(p.cam, p.id, p.st); p.cam.el.classList.toggle('noav', !p.cam.v.srcObject?.getVideoTracks().some(t => t.readyState === 'live') || p.st.cam === false); }
  }

  // ---------- controls ----------
  const btn = (ic, label, fn, cls = '', key = '') => { const b = h('button', { class: 'vr-ctl ' + cls, type: 'button', title: label + (key ? ` (${key})` : ''), 'aria-label': label, onclick: () => fn(b) }, icon(ic, 18), h('span', {}, label)); return b; };
  const micOn = () => !!localStream?.getAudioTracks().some(t => t.enabled);
  function toggleMic() { const t = localStream?.getAudioTracks()[0]; if (!t) return toast('No microphone in use'); t.enabled = !t.enabled; drawBar(); bcast(stateMsg()); badges(); }
  async function toggleCam() {
    if (mode === 'watch') return toast('You joined to watch. Leave and rejoin with your camera to be seen.');
    if (!camTrack) {   // joined with the mic only: turn the camera on now
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
        camTrack = s.getVideoTracks()[0]; localStream.addTrack(camTrack);
        for (const p of peers.values()) p.pc.addTrack(camTrack, localStream);
        selfCam.v.srcObject = localStream; selfCam.el.classList.remove('noav');
      } catch (e) { toast('Camera not available: ' + e.message); return; }
    } else camTrack.enabled = !camTrack.enabled;
    selfCam.el.classList.toggle('noav', !camTrack.enabled); drawBar(); bcast(stateMsg());
  }
  async function shareMenu(anchor) {
    if (screen) { stopShare(); return; }
    if (mode === 'watch') return toast('Join with camera or mic to share your screen');
    if (!navigator.mediaDevices?.getDisplayMedia) return toast('This browser cannot share a screen. A desktop Chrome, Edge or Firefox can.');
    if (!canShare(me.id)) {
      if (hands.get(me.id) === 'share') return toast('You have already asked. The host or a co-host can allow you.');
      addLog('hand', { up: true, why: 'share' }); toast('Asked the host to let you share your screen'); return;
    }
    const audio = h('input', { type: 'checkbox' });
    popover(anchor, h('div', { class: 'vr-pop-h' }, 'Share your screen'),
      item('Sharp text: spreadsheets, documents, code', () => startShare('text', audio.checked)),
      item('Smooth motion: video, animations', () => startShare('motion', audio.checked)),
      h('label', { class: 'row tiny vr-pop-chk' }, audio, ' Include the tab or system sound'),
      h('p', { class: 'meta tiny' }, 'Close other windows with patient details first. Everyone in the call sees what you share.'));
  }
  async function startShare(quality, withAudio) {
    const text = quality === 'text';
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: text ? 10 : 30, width: { ideal: text ? 2560 : 1920 }, height: { ideal: text ? 1440 : 1080 } },
        audio: withAudio, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: withAudio ? 'include' : 'exclude' });
    } catch { screen = null; return; }
    const vt = screen.getVideoTracks()[0];
    if ('contentHint' in vt) vt.contentHint = text ? 'text' : 'motion';
    for (const p of peers.values()) addScreenTo(p);
    const T = tile(`${me.id}:screen`, 'Your screen', { self: true, kind: 'screen', of: me.name + '\u2019s screen' });
    T.v.srcObject = screen; arrange();
    vt.onended = stopShare;
    bcast(stateMsg()); drawBar();
    addLog('share', { on: true, quality, audio: !!screen.getAudioTracks().length });
  }
  function addScreenTo(p) { p.scr = screen.getTracks().map(t => p.pc.addTrack(t, screen)); if (p.pc.connectionState === 'connected') setTimeout(() => applyBw(p), 1500); }
  function stopShare() {
    if (!screen) return; screen.getTracks().forEach(t => t.stop()); screen = null;
    for (const p of peers.values()) { for (const s of p.scr || []) { try { p.pc.removeTrack(s); } catch { /* closed */ } } p.scr = null; }
    dropTile(`${me.id}:screen`); bcast(stateMsg()); drawBar();
    addLog('share', { on: false });
  }
  function applyBw(p) {
    for (const s of p.pc.getSenders()) {
      if (s.track?.kind !== 'video') continue;
      const prm = s.getParameters(); if (!prm.encodings?.length) continue;
      const isScr = !!screen?.getVideoTracks().includes(s.track);
      if (lowBw) { prm.encodings[0].maxBitrate = isScr ? 500000 : 150000; prm.encodings[0].scaleResolutionDownBy = isScr ? 1 : 2; }
      else { delete prm.encodings[0].maxBitrate; prm.encodings[0].scaleResolutionDownBy = 1; }
      s.setParameters(prm).catch(() => {});
    }
  }
  function toggleHand() { const up = !hands.get(me.id); hands.set(me.id, up ? 'hand' : null); addLog('hand', { up }); drawBar(); badges(); }
  let lastReact = 0;
  function reactMenu(anchor) {
    popover(anchor, h('div', { class: 'vr-pop-row vr-reacts' }, ...REACTS.map(e => h('button', { type: 'button', 'aria-label': 'React ' + e, onclick: () => {
      closePop(); if (Date.now() - lastReact < 800) return; lastReact = Date.now(); burst(selfCam, e); bcast({ t: 're', e }); } }, e))));
  }
  function burst(T, e) {
    if (!T) return; const b = h('span', { class: 'vr-react' + (reduced() ? ' still' : '') }, e);
    b.style.left = (25 + Math.random() * 50) + '%'; T.el.append(b); setTimeout(() => b.remove(), 2600);
  }
  // automatic captions of your own speech, made by the browser's speech recognition and sent to the others
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let srec = null, capsOn = false;
  function toggleCaps() {
    if (capsOn) { capsOn = false; try { srec?.stop(); } catch { /* */ } srec = null; drawBar(); return; }
    if (!SR) return toast('Automatic captions need a browser with speech recognition, such as Chrome or Edge');
    if (!localStream?.getAudioTracks().length) return toast('Join with a microphone to caption your speech');
    if (!confirm('Caption your speech for everyone in the call?\n\nCaptions are made by your browser\u2019s speech recognition. In Chrome and Edge this sends your microphone audio to Google or Microsoft to be transcribed. Captions are automatic and can be wrong; they are not saved in the record.')) return;
    capsOn = true; drawBar();
    const go = () => {
      if (!capsOn) return;
      srec = new SR(); srec.continuous = true; srec.interimResults = true; srec.lang = navigator.language || 'en-GB';
      srec.onresult = ev => {
        if (!micOn()) return;
        let text = '', fin = false;
        for (let i = ev.resultIndex; i < ev.results.length; i++) { text += ev.results[i][0].transcript; fin = ev.results[i].isFinal; }
        text = text.trim(); if (!text) return;
        caption(me.id, me.name, text, fin); bcast({ t: 'cap', x: text.slice(0, 300), f: fin });
      };
      srec.onend = () => { if (capsOn) setTimeout(go, 300); };
      srec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { capsOn = false; drawBar(); toast('Captions were blocked by the browser'); } };
      try { srec.start(); } catch { /* already running */ }
    };
    go();
  }
  const capLines = new Map();
  function caption(id, name, text, fin) {
    let L = capLines.get(id);
    if (!L) { L = { el: h('div', { class: 'vr-cap' }) }; capLines.set(id, L); caps.append(L.el); }
    L.el.replaceChildren(h('b', {}, name + ': '), text);
    clearTimeout(L.t); L.t = setTimeout(() => { L.el.remove(); capLines.delete(id); }, fin ? 4000 : 7000);
  }
  async function settings(anchor) {
    let devs = [];
    try { devs = await navigator.mediaDevices.enumerateDevices(); } catch { /* none */ }
    const sel = (kind, cur, fn) => { const list = devs.filter(d => d.kind === kind); if (!list.length) return null;
      const s = h('select', { onchange: () => fn(s.value) }, ...list.map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === cur }, d.label || `${kind.replace('input', '').replace('output', '')} ${i + 1}`))); return s; };
    const camSel = mode === 'call' && camTrack ? sel('videoinput', camTrack.getSettings().deviceId, v => switchDevice('video', v)) : null;
    const micSel = mode === 'call' && localStream?.getAudioTracks()[0] ? sel('audioinput', localStream.getAudioTracks()[0].getSettings().deviceId, v => switchDevice('audio', v)) : null;
    const spkSel = HTMLMediaElement.prototype.setSinkId ? sel('audiooutput', sinkId || 'default', v => { sinkId = v; for (const T of tiles.values()) if (!T.self) T.v.setSinkId?.(v).catch(() => {}); }) : null;
    const chk = (label, on, fn) => { const c = h('input', { type: 'checkbox', checked: on, onchange: () => fn(c.checked) }); return h('label', { class: 'row tiny vr-pop-chk' }, c, ' ' + label); };
    popover(anchor, h('div', { class: 'vr-pop-h' }, 'Settings'),
      camSel ? h('label', { class: 'vr-pop-f' }, 'Camera', camSel) : null,
      micSel ? h('label', { class: 'vr-pop-f' }, 'Microphone', micSel) : null,
      spkSel ? h('label', { class: 'vr-pop-f' }, 'Speaker', spkSel) : null,
      camTrack ? chk('Mirror my camera (only on my screen)', selfCam.view.flip, v => { selfCam.view.flip = v; applyView(selfCam); }) : null,
      chk('Low bandwidth: send smaller video', lowBw, v => { lowBw = v; for (const p of peers.values()) applyBw(p); }),
      chk('Show other people\u2019s captions', showCaps, v => { showCaps = v; if (!v) { caps.replaceChildren(); capLines.clear(); } }),
      h('p', { class: 'meta tiny' }, 'Device labels appear after the browser has allowed the camera or microphone.'));
  }
  async function switchDevice(kind, deviceId) {
    try {
      const ns = await navigator.mediaDevices.getUserMedia(kind === 'video' ? { video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } } } : { audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true } });
      const nt = ns.getTracks()[0]; const old = kind === 'video' ? camTrack : localStream.getAudioTracks()[0];
      if (old) nt.enabled = old.enabled;
      for (const p of peers.values()) { const snd = p.pc.getSenders().find(s => s.track === old); if (snd) await snd.replaceTrack(nt); }
      if (old) { localStream.removeTrack(old); old.stop(); }
      localStream.addTrack(nt);
      if (kind === 'video') camTrack = nt; else { unmeter(selfCam.key); meter(selfCam.key, localStream); }
      selfCam.v.srcObject = localStream; selfCam.v.play?.().catch(() => {});
      toast(kind === 'video' ? 'Camera switched' : 'Microphone switched');
    } catch (e) { toast('Could not switch: ' + e.message); }
  }
  function shortcuts(anchor) {
    popover(anchor, h('div', { class: 'vr-pop-h' }, 'Keyboard shortcuts'),
      h('table', { class: 'vr-keys' }, ...[['M', 'Mute or unmute'], ['V', 'Camera on or off'], ['S', 'Share screen'], ['H', 'Raise or lower hand'], ['C', 'Open chat'], ['L', 'Change layout'], ['W', 'Whiteboard'], ['Esc', 'Stop drawing, close menus']]
        .map(([k, l]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, l)))),
      h('p', { class: 'meta tiny' }, 'Double-click a tile to spotlight it. Ctrl + scroll zooms a tile; drag to move around when zoomed.'));
  }
  const onKey = e => {
    if (e.key === 'Escape') { closePop(); stopInk(); return; }
    if (typing() || e.ctrlKey || e.metaKey || e.altKey || waiting) return;
    const k = e.key.toLowerCase();
    if (k === 'm' && mode === 'call') toggleMic();
    else if (k === 'v' && mode === 'call') toggleCam();
    else if (k === 's' && mode === 'call') shareMenu(shareB);
    else if (k === 'h') toggleHand();
    else if (k === 'c') panel.show('chat');
    else if (k === 'l') setLayout({ auto: 'grid', grid: 'speaker', speaker: 'auto' }[layoutMode]);
    else if (k === 'w') tiles.has('board') ? closeBoard() : openBoard(true);
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  const micB = btn('mic', 'Mute', toggleMic, '', 'M');
  const camB = btn('video', 'Camera off', toggleCam, '', 'V');
  const shareB = btn('share', 'Share screen', b => shareMenu(b), '', 'S');
  const handB = btn('flag', 'Raise hand', toggleHand, '', 'H');
  const reactB = btn('heart', 'React', b => reactMenu(b));
  const capB = btn('transcript', 'Captions', toggleCaps);
  const setB = btn('menu', 'Settings', b => settings(b));
  const recB = btn('record', 'Record', () => recordFlow());
  const leaveB = btn('leave', 'Leave', () => finish(), 'danger');
  const endB = btn('stop', 'End for all', async () => { if (!confirm('End the meeting for everyone? The validation record is then final.')) return; try { await B.api(`/vmeets/${m.id}/end`, { method: 'POST' }); m.status = 'ended'; } catch (e) { toast(e.message); } finish('Meeting ended.'); }, 'danger');
  const recBadge = h('span', { class: 'vr-recbadge', hidden: true }, '\u25cf Recording');
  const lbl = (b, t) => { b.lastChild.textContent = t; b.setAttribute('aria-label', t); };
  function drawBar() {
    const call = mode === 'call';
    lbl(micB, micOn() ? 'Mute' : 'Unmute'); micB.classList.toggle('off', call && !micOn()); micB.setAttribute('aria-pressed', String(!micOn()));
    const camOn = !!camTrack?.enabled; lbl(camB, camOn ? 'Camera off' : 'Camera on'); camB.classList.toggle('off', call && !camOn);
    lbl(shareB, screen ? 'Stop sharing' : canShare(me.id) ? 'Share screen' : 'Ask to share'); shareB.classList.toggle('on', !!screen);
    const up = !!hands.get(me.id); lbl(handB, up ? 'Lower hand' : 'Raise hand'); handB.classList.toggle('on', up); handB.setAttribute('aria-pressed', String(up));
    capB.classList.toggle('on', capsOn); capB.setAttribute('aria-pressed', String(capsOn));
    const host = m.role === 'host';
    bar.replaceChildren(...[mode === 'watch' ? h('span', { class: 'meta' }, 'Watching') : null, call ? micB : null, call ? camB : null, call ? shareB : null, handB, reactB, call && SR ? capB : null, setB,
      host && m.allowRecord ? recB : null, recBadge, leaveB, host ? endB : null].filter(Boolean));
  }
  drawBar();

  // ---------- speaking indicator and active speaker ----------
  let ac = null; const meters = new Map();
  function meter(key, stream) {
    if (!stream?.getAudioTracks().length) return;
    const old = meters.get(key); if (old && old.stream === stream && old.n === stream.getAudioTracks().length) return;
    try {
      ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume?.().catch(() => {});
      old?.src.disconnect();
      const src = ac.createMediaStreamSource(stream), an = ac.createAnalyser(); an.fftSize = 512; src.connect(an);
      meters.set(key, { src, an, buf: new Uint8Array(an.fftSize), stream, n: stream.getAudioTracks().length, lvl: 0 });
    } catch { /* no audio analysis in this browser */ }
  }
  const unmeter = key => { try { meters.get(key)?.src.disconnect(); } catch { /* */ } meters.delete(key); };
  if (localStream) meter(selfCam.key, localStream);
  every(() => {
    let best = null, bestL = 0;
    for (const [key, M] of meters) {
      M.an.getByteTimeDomainData(M.buf); let s = 0; for (const x of M.buf) { const d = (x - 128) / 128; s += d * d; }
      M.lvl = M.lvl * .6 + Math.sqrt(s / M.buf.length) * .4;
      const T = tiles.get(key), muted = key === selfCam.key ? !micOn() : peers.get(T?.owner)?.st.mic === false;
      const talk = M.lvl > .035 && !muted; T?.el.classList.toggle('talk', talk);
      if (talk && key !== selfCam.key && M.lvl > bestL) { best = key; bestL = M.lvl; }
    }
    if (best && best !== speaker && Date.now() - speakerAt > 1500) { speaker = best; speakerAt = Date.now(); if (layoutMode === 'speaker' && !pinned) arrange(); }
  }, 160);

  // ---------- connection quality per person ----------
  every(async () => {
    for (const p of peers.values()) {
      if (p.pc.connectionState !== 'connected') { p.cam.q.hidden = true; continue; }
      let rtt = null, lost = 0, recv = 0, fps = null, hgt = null;
      try {
        (await p.pc.getStats()).forEach(x => {
          if (x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded' && x.currentRoundTripTime != null) rtt = x.currentRoundTripTime * 1000;
          if (x.type === 'inbound-rtp') { lost += x.packetsLost || 0; recv += x.packetsReceived || 0; if (x.kind === 'video') { if (x.framesPerSecond) fps = x.framesPerSecond; if (x.frameHeight) hgt = Math.max(hgt || 0, x.frameHeight); } }
        });
      } catch { continue; }
      const dl = lost - (p.lost || 0), dr = recv - (p.recv || 0); p.lost = lost; p.recv = recv;
      const loss = dl + dr > 0 ? Math.max(0, dl) / (dl + dr) * 100 : 0;
      const q = rtt == null ? '' : rtt > 400 || loss > 8 ? 'poor' : rtt > 200 || loss > 3 ? 'fair' : 'good';
      p.q = { rtt, loss, fps, hgt, q };
      p.cam.q.hidden = !q; p.cam.q.className = 'vr-q ' + q;
      p.cam.q.title = `Connection ${q}: ${Math.round(rtt)} ms round trip, ${loss.toFixed(1)}% packets lost${hgt ? `, receiving ${hgt}p` : ''}${fps ? ` at ${Math.round(fps)} fps` : ''}`;
      p.cam.q.setAttribute('aria-label', p.cam.q.title);
    }
  }, 3000);

  // ---------- clock ----------
  const t0 = m.startedAt ? new Date(m.startedAt).getTime() : Date.now(), tEnd = new Date(m.startsAt).getTime() + m.durationMin * 60e3;
  const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const drawClock = () => { const left2 = tEnd - Date.now(); clock.textContent = `\u25cf ${mmss(Date.now() - t0)} \u00b7 ${left2 > 0 ? `${Math.ceil(left2 / 60e3)} min left` : `${Math.ceil(-left2 / 60e3)} min over`}`; clock.classList.toggle('late', left2 < 5 * 60e3); };
  drawClock(); every(drawClock, 1000);

  // ---------- recording (host only, after every present participant consents) ----------
  let rec = null, recRid = null;
  function recordFlow() {
    if (rec) { rec.stop(); return; }
    recRid = rnd(6);
    addLog('record-request', { rid: recRid });
    toast('Asked everyone to agree to recording. It starts when all present have agreed.');
  }
  function consentState() {
    if (!recRid) return null;
    const yes = new Set(log.filter(e => e.kind === 'consent' && e.data.rid === recRid && e.data.yes).map(e => e.user_id));
    const no = log.filter(e => e.kind === 'consent' && e.data.rid === recRid && !e.data.yes);
    return { all: present.every(p => yes.has(p.id)), no, waiting: present.filter(p => !yes.has(p.id)) };
  }
  function checkRecording() {
    const c = consentState(); if (!c || m.role !== 'host') return;
    if (c.no.length) { if (rec) rec.stop(); lbl(recB, 'Record'); recRid = null; toast(`${c.no[0].name} declined recording. Not recording.`); return; }
    if (!rec && c.all) startRec();
    else if (!rec) lbl(recB, `Waiting for ${c.waiting.length}\u2026`);
    else if (!c.all) { rec.stop(); toast('Someone joined without agreeing to recording, so recording stopped.'); }
  }
  function startRec() {
    rec = recorder(() => { const F = focusTile(); return [...tiles.values()].map(T => ({ T, big: T === F })); }, [localStream, screen, ...[...peers.values()].flatMap(p => [...p.streams.values()])].filter(Boolean), blob => {
      download(`evidara-validation-${m.id.slice(0, 6)}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`, blob, 'video/webm');
      addLog('record-stop', { rid: recRid }); rec = null; recRid = null; recB.classList.remove('on'); lbl(recB, 'Record');
    });
    if (!rec) { toast('This browser cannot record calls'); return; }
    addLog('record-start', { rid: recRid }); recB.classList.add('on'); lbl(recB, 'Stop recording');
  }
  const recOn = () => { let on = false; for (const e of log) { if (e.kind === 'record-start') on = true; if (e.kind === 'record-stop') on = false; } return on; };
  const asked = new Set();
  function consentPrompts() {
    // the request still open: not stopped and not declined by anyone
    let rid = null, by = '';
    for (const e of log) {
      if (e.kind === 'record-request') { rid = e.data.rid; by = e.name; }
      if ((e.kind === 'record-stop' && e.data.rid === rid) || (e.kind === 'consent' && e.data.rid === rid && !e.data.yes)) rid = null;
    }
    if (!rid || m.role === 'host' || asked.has(rid) || log.some(e => e.kind === 'consent' && e.data.rid === rid && e.user_id === me.id)) return;
    asked.add(rid);
    const pop2 = h('div', { class: 'vr-consent card', role: 'alertdialog', 'aria-label': 'Recording consent' },
      h('b', {}, `${by} (host) asks to record this call`), h('p', { class: 'meta' }, 'The recording is saved on the host\u2019s computer, not on Evidara. Your answer is kept in the validation record.'),
      h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { addLog('consent', { rid, yes: true }); pop2.remove(); } }, 'I agree'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { addLog('consent', { rid, yes: false }); pop2.remove(); } }, 'No')));
    box.append(pop2); cleanups.push(() => pop2.remove());
  }

  // ---------- side panel ----------
  const panel = sidePanel();
  side.append(panel.el);
  function sidePanel() {
    const tabs = [['checks', 'Checklist'], ['chat', 'Chat'], ['files', 'Evidence'], ['notes', 'Notes'], ['people', 'People']];
    let cur = 'checks', openItem = null, editing = null, invites = null;
    const body = h('div', { class: 'vr-pbody' });
    const tabBtns = new Map();
    const tabBar = h('div', { class: 'seg small vr-tabs', role: 'tablist' }, ...tabs.map(([k, l]) => { const b = h('button', { type: 'button', role: 'tab', class: k === cur ? 'on' : '', onclick: () => show(k) }, l, h('span', { class: 'vr-cnt', hidden: true })); tabBtns.set(k, b); return b; }));
    const noteIn = h('textarea', { rows: 2, placeholder: 'Add a note to the record (no patient details)' });
    const chatIn = h('textarea', { rows: 2, placeholder: 'Message everyone. Chat is kept in the validation record.', onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } } });
    const chatList = h('div', { class: 'vr-chat', 'aria-live': 'polite' });
    const noteList = h('div', { class: 'vr-notes' });
    // data proofing: results stay in this box (and on this device) until closed
    const proofBox = h('div', { class: 'vr-proof', 'aria-live': 'polite' });
    const pmeta = t => h('p', { class: 'meta tiny' }, t);
    const closeProof = () => h('button', { class: 'btn small ghost', type: 'button', onclick: () => proofBox.replaceChildren() }, 'Close');
    const tableOf = (header, rows, lead = null) => h('div', { class: 'vr-tbl' }, h('table', { class: 'stattable' },
      h('thead', {}, h('tr', {}, lead ? h('th', {}, lead[0]) : null, ...header.map(c => h('th', {}, c)))),
      h('tbody', {}, ...rows.map((r, i) => h('tr', {}, lead ? h('td', {}, String(lead[1][i])) : null, ...header.map((_, j) => h('td', {}, String(r[j] ?? ''))))))));
    async function loadTable(f) {
      proofBox.replaceChildren(pmeta('Reading ' + f.name + '\u2026'));
      try { return await readTable(f); } catch (e) { proofBox.replaceChildren(pmeta(e.message), closeProof()); return null; }
    }
    async function doSample() {
      const f = await pickFile(); if (!f) return;
      const T = await loadTable(f); if (!T) return;
      const nIn = h('input', { type: 'number', min: 1, max: Math.min(200, T.rows.length), value: Math.min(T.rows.length, Math.max(5, Math.min(20, Math.ceil(Math.sqrt(T.rows.length))))), 'aria-label': 'Rows to check' });
      proofBox.replaceChildren(h('h4', {}, 'Random rows to check against the source'),
        pmeta(`${T.name}: ${T.rows.length.toLocaleString()} data rows, ${T.header.length} columns. The draw is reproducible: anyone with this exact file can repeat it from the record and get the same rows.`),
        h('label', { class: 'row tiny', style: 'gap:8px;align-items:center' }, 'How many rows', nIn),
        h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn small', type: 'button', onclick: async () => {
          const n = Math.max(1, Math.min(200, T.rows.length, Math.round(Number(nIn.value)) || 10));
          const draw = log.filter(e => e.kind === 'sample' && e.data.sha256 === T.sha256).length + outLog.filter(e => e.kind === 'sample' && e.data.sha256 === T.sha256).length + 1;
          const seed = `evidara-vmeet|${m.id}|${T.sha256}|${draw}`;
          const { picked } = await sampleRows(T.rows.length, n, seed);
          addLog('sample', { name: T.name, sha256: T.sha256, total: T.rows.length, n: picked.length, draw, seed, picked });
          proofBox.replaceChildren(h('h4', {}, `Rows to check: ${picked.length} of ${T.rows.length.toLocaleString()}`),
            pmeta('Row numbers count data rows after the header. Show each row and compare it with its source (form, device export, lab report), then mark the related check. Only the row numbers go into the record; the values stay on this device.'),
            tableOf(T.header, picked.map(i => T.rows[i - 1]), ['Row', picked]), closeProof());
        } }, 'Draw the rows'), closeProof()));
    }
    async function doDiff() {
      toast('Choose the earlier version, for example the raw export');
      const fa = await pickFile(); if (!fa) return;
      toast('Now choose the later version, for example the cleaned or locked dataset');
      const fb = await pickFile(); if (!fb) return;
      const A = await loadTable(fa); if (!A) return; const Bt = await loadTable(fb); if (!Bt) return;
      const keys = keyCandidates(A, Bt);
      const sel = h('select', { 'aria-label': 'How to match rows' }, ...keys.map(k => h('option', { value: k }, 'Match rows by ' + k)), h('option', { value: '' }, 'Match rows by position'));
      proofBox.replaceChildren(h('h4', {}, 'Compare two versions'),
        pmeta(`Earlier: ${A.name} (${A.rows.length.toLocaleString()} rows, ${A.header.length} columns). Later: ${Bt.name} (${Bt.rows.length.toLocaleString()} rows, ${Bt.header.length} columns).`),
        keys.length ? pmeta('Matching by an ID column finds rows that were added, removed or edited even if the order changed.') : pmeta('No column has a unique value in every row of both files, so rows are matched by position.'),
        sel, h('div', { class: 'row', style: 'gap:6px;margin-top:6px' }, h('button', { class: 'btn small', type: 'button', onclick: () => showDiff(A, Bt, diffTables(A, Bt, sel.value)) }, 'Compare'), closeProof()));
    }
    function showDiff(A, Bt, d) {
      const cols = Object.entries(d.colChanges).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
      const add = h('button', { class: 'btn small', type: 'button', onclick: () => {
        const cut = a => a.slice(0, 15).map(x => String(x).slice(0, 60));
        addLog('diff', { a: { name: A.name, sha256: A.sha256, rows: d.rowsA }, b: { name: Bt.name, sha256: Bt.sha256, rows: d.rowsB }, key: String(d.key).slice(0, 60), identical: d.identical,
          same: d.same, changed: d.changed, onlyA: d.onlyA, onlyB: d.onlyB, dupA: d.dupA, dupB: d.dupB, colsAdded: cut(d.colsAdded), colsRemoved: cut(d.colsRemoved),
          colChanges: Object.fromEntries(cols.slice(0, 25).map(([c, n]) => [String(c).slice(0, 60), n])) });
        add.disabled = true; add.textContent = 'Added to the record';
      } }, 'Add this summary to the record');
      proofBox.replaceChildren(h('h4', {}, d.identical ? 'The two files are byte-for-byte identical' : 'What changed'),
        h('ul', { class: 'vr-dsum' }, ...[[d.same, 'rows unchanged'], [d.changed, 'rows changed'], [d.onlyA, d.key ? 'rows only in the earlier file (removed)' : 'extra rows at the end of the earlier file'], [d.onlyB, d.key ? 'rows only in the later file (added)' : 'extra rows at the end of the later file']]
          .map(([n, t]) => h('li', {}, h('b', {}, n.toLocaleString()), ' ' + (n === 1 ? t.replace(/^rows/, 'row') : t))),
          d.dupA || d.dupB ? h('li', {}, `Repeated ${d.key} values: ${d.dupA} in the earlier file, ${d.dupB} in the later (only the first of each was compared)`) : null,
          d.colsAdded.length ? h('li', {}, 'Columns added: ' + d.colsAdded.join(', ')) : null, d.colsRemoved.length ? h('li', {}, 'Columns removed: ' + d.colsRemoved.join(', ')) : null),
        pmeta(d.key ? 'Rows matched by ' + d.key + '.' : 'Rows matched by position.'),
        cols.length ? h('div', {}, h('h4', {}, 'Changes by column'), tableOf(['Column', 'Rows changed'], cols)) : null,
        d.examples.length ? h('details', {}, h('summary', {}, `First ${d.examples.length} changed values (shown only here)`), tableOf(['Row', 'Column', 'Earlier', 'Later'], d.examples.map(x => [x.row, x.col, x.a, x.b]))) : null,
        d.onlyAEx.length || d.onlyBEx.length ? h('details', {}, h('summary', {}, 'Examples of removed and added rows'), d.onlyAEx.length ? pmeta('Removed ' + d.key + ': ' + d.onlyAEx.join(', ')) : null, d.onlyBEx.length ? pmeta('Added ' + d.key + ': ' + d.onlyBEx.join(', ')) : null) : null,
        pmeta('Only the counts, column names and both fingerprints go into the record; values stay on this device.'),
        h('div', { class: 'row', style: 'gap:6px' }, add, closeProof()));
    }
    function sendChat() { const t = chatIn.value.trim(); if (!t) return; addLog('chat', { text: t.slice(0, 1000) }); chatIn.value = ''; }
    function show(k) { cur = k; tabBtns.forEach((b, kk) => { b.classList.toggle('on', kk === k); b.setAttribute('aria-selected', String(kk === k)); }); draw(true); if (k === 'chat') setTimeout(() => chatIn.focus(), 0); }
    function counts() {
      const chats = log.filter(e => e.kind === 'chat');
      if (cur === 'chat') chatSeen = chats.length;
      const c1 = tabBtns.get('chat').lastChild, n = chats.length - chatSeen; c1.hidden = n <= 0; c1.textContent = String(n);
      const c2 = tabBtns.get('people').lastChild, w = meMod() ? waitList.length + [...hands.values()].filter(Boolean).length : 0; c2.hidden = w <= 0; c2.textContent = String(w);
    }
    function draw(force) {
      counts();
      const keep = body.scrollTop;
      if (cur === 'chat') {
        const chats = log.filter(e => e.kind === 'chat');
        const atEnd = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 40;
        chatList.replaceChildren(...chats.map(e => h('div', { class: 'vr-msg' + (e.user_id === me.id ? ' me' : '') }, h('span', { class: 'meta tiny' }, `${e.name} \u00b7 ${fmtTime(e.at)}`), h('span', {}, e.data.text))),
          chats.length ? null : h('p', { class: 'meta' }, 'No messages yet.'));
        if (!body.contains(chatList)) body.replaceChildren(chatList, h('div', { class: 'vr-noteadd' }, chatIn, h('button', { class: 'btn small', type: 'button', onclick: sendChat }, 'Send')));
        if (atEnd || force) chatList.scrollTop = chatList.scrollHeight;
        return;
      }
      if (cur === 'notes') {
        const notes = log.filter(e => ['note', 'share', 'record-start', 'record-stop', 'consent', 'record-request', 'mod', 'snapshot', 'file'].includes(e.kind));
        noteList.replaceChildren(...notes.map(e => h('div', { class: 'vr-noteline' }, h('span', { class: 'meta tiny' }, fmtTime(e.at) + ' \u00b7 ' + e.name), h('span', {}, eventText(e)))));
        if (!body.contains(noteList)) body.replaceChildren(h('p', { class: 'meta tiny' }, 'Notes and events, in order. Entries cannot be edited; add a new note to correct one.'), noteList,
          h('div', { class: 'vr-noteadd' }, noteIn, h('button', { class: 'btn small', type: 'button', onclick: () => { const t = noteIn.value.trim(); if (!t) return; addLog('note', { text: t.slice(0, 2000) }); noteIn.value = ''; } }, 'Add note')));
        return;
      }
      if (!force && body.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
      if (cur === 'checks') body.replaceChildren(...(editing ? checkEditor() : checkList()));
      else if (cur === 'files') body.replaceChildren(...evidence());
      else body.replaceChildren(...people());
      body.scrollTop = keep;
    }
    function checkList() {
      const st = checkState(m, log), done = st.filter(x => x.last).length;
      return [h('div', { class: 'row vr-ck-top' }, h('span', { class: 'meta' }, `${done} of ${st.length} checks decided${canCheck ? '' : ' \u00b7 you are watching; the host, co-hosts, invited people and admins mark checks'}`),
        meMod() ? h('button', { class: 'linkbtn', type: 'button', onclick: () => { editing = m.checklist.map(x => ({ ...x })); draw(true); } }, 'Edit checks') : null,
        meMod() && focusItem ? h('button', { class: 'linkbtn', type: 'button', onclick: () => modAct('focus', '', '', '') }, 'Clear focus') : null),
      ...STAGES.concat([...new Set(st.map(x => x.stage))].filter(s => !STAGES.includes(s))).map(stage => {
        const list = st.filter(x => x.stage === stage); if (!list.length) return null;
        return h('div', { class: 'vr-stage-g' }, h('h4', {}, stage), ...list.map(it => {
          const s = it.last ? STATUS[it.last.data.status] : null, isOpen = openItem === it.id || (focusItem === it.id && openItem !== '-' + it.id);
          const note = h('input', { type: 'text', maxlength: 400, placeholder: 'Note or evidence shown (optional)' });
          const mark = k => { addLog('check', { item: it.id, status: k, note: note.value.trim() }); openItem = null; note.value = ''; };
          return h('div', { class: 'vr-item' + (it.last ? ' ' + it.last.data.status : '') + (focusItem === it.id ? ' focus' : '') },
            h('button', { class: 'vr-item-h', type: 'button', 'aria-expanded': String(isOpen), onclick: () => { openItem = isOpen ? '-' + it.id : it.id; draw(true); } },
              h('span', { class: 'chip sm ' + (s ? s[1] : '') }, s ? s[0] : 'Open'), h('span', {}, it.text)),
            it.last ? h('div', { class: 'meta tiny' }, `${it.last.name}, ${fmtTime(it.last.at)}${it.last.data.note ? ': ' + it.last.data.note : ''}${it.hist.length > 1 ? ` \u00b7 ${it.hist.length} decisions` : ''}`) : null,
            isOpen ? h('div', { class: 'vr-mark' },
              canCheck ? note : null,
              canCheck ? h('div', { class: 'row' }, ...Object.entries(STATUS).map(([k, [l, c]]) => h('button', { class: 'btn small ' + (c === 'ok' ? '' : 'ghost'), type: 'button', onclick: () => mark(k) }, l))) : null,
              meMod() && focusItem !== it.id ? h('button', { class: 'linkbtn', type: 'button', onclick: () => modAct('focus', '', '', it.id) }, 'Focus everyone on this check') : null) : null);
        }));
      })];
    }
    function checkEditor() {
      const decided = new Set(log.filter(e => e.kind === 'check').map(e => e.data.item));
      const rows = editing.map((it, i) => h('div', { class: 'vr-cl-row' },
        h('select', { onchange: e => { it.stage = e.target.value; } }, ...STAGES.map(s => h('option', { value: s, selected: s === it.stage }, s))),
        h('input', { type: 'text', value: it.text, maxlength: 300, oninput: e => { it.text = e.target.value; } }),
        decided.has(it.id) ? h('span', { class: 'meta tiny', title: 'Decided checks stay in the record' }, 'decided') : h('button', { class: 'linkbtn danger', type: 'button', 'aria-label': 'Remove check', onclick: () => { editing.splice(i, 1); draw(true); } }, '\u00d7')));
      return [h('p', { class: 'meta tiny' }, 'Changes reach everyone in the call and are noted in the record. Checks that already have a decision cannot be removed.'),
        h('div', { class: 'vr-cl-edit' }, ...rows),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { editing.push({ id: 'c' + rnd(6), stage: STAGES[0], text: '' }); draw(true); } }, '+ Add a check'),
        h('div', { class: 'row', style: 'gap:8px;margin-top:8px' },
          h('button', { class: 'btn small', type: 'button', onclick: async () => {
            const list = editing.filter(x => x.text.trim());
            try { const r = await B.api('/vmeets/' + m.id, { method: 'PATCH', body: { checklist: list } }); m.checklist = r.meeting.checklist; editing = null; draw(true); toast('Checks updated for everyone'); kick(); } catch (e) { toast(e.message); }
          } }, 'Save checks'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { editing = null; draw(true); } }, 'Cancel'))];
    }
    function evidence() {
      const files = log.filter(e => e.kind === 'file'), snaps = log.filter(e => e.kind === 'snapshot'), proofs = log.filter(e => e.kind === 'sample' || e.kind === 'diff');
      return [h('p', { class: 'meta' }, 'Fingerprint a data file shown in the call, or capture a tile (with its drawings) from its \u2630 menu. Fingerprints (SHA-256) are computed on this device; files and captures are not uploaded. Later, anyone can check a file against the record.'),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, h('button', { class: 'btn small', type: 'button', onclick: async () => {
          const f = await pickFile(); if (!f) return;
          toast('Fingerprinting ' + f.name + '\u2026');
          try { const fp = await fingerprint(f); const label = prompt('What is this file? (e.g. "Locked dataset v3", "Raw device export, site A")', '') || ''; addLog('file', { ...fp, label: label.slice(0, 200) }); } catch (e) { toast(e.message); }
        } }, 'Fingerprint a file'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => verifyFile([...files, ...snaps]) }, 'Check a file against the record')),
        h('h4', {}, 'Data proofing'), pmeta('Pick random rows to check against their source records, or compare two versions of a dataset (CSV or TSV). Both run on this device; show the results by sharing your screen.'),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, h('button', { class: 'btn small ghost', type: 'button', onclick: doSample }, 'Random rows to check'), h('button', { class: 'btn small ghost', type: 'button', onclick: doDiff }, 'Compare two versions')),
        proofBox, ...proofs.map(e => h('div', { class: 'vr-noteline' }, h('span', { class: 'meta tiny' }, fmtTime(e.at) + ' \u00b7 ' + e.name), h('span', {}, eventText(e)))),
        h('h4', {}, `Data files (${files.length})`), ...files.map(fileRow), files.length ? null : h('p', { class: 'meta' }, 'None yet.'),
        h('h4', {}, `Captures (${snaps.length})`), ...snaps.map(fileRow), snaps.length ? null : h('p', { class: 'meta' }, 'None yet.')];
    }
    function people() {
      const mod = meMod(), host = m.role === 'host';
      const act = (label, fn, cls = 'linkbtn') => h('button', { class: cls, type: 'button', onclick: fn }, label);
      const row = (p, self) => {
        const hand = hands.get(p.id), pr = peers.get(p.id), st = self ? stateMsg() : pr?.st;
        const tags = [p.id === m.hostId ? 'Host' : isMod(p.id) ? 'Co-host' : null, self ? 'you' : null, p.mode === 'watch' ? 'watching' : null, st && st.mic === false && p.mode === 'call' ? 'muted' : null,
          (self ? screen : pr?.screenId) ? 'sharing' : null, R.share === 'mods' && R.grants.includes(p.id) ? 'may share' : null, pr?.q?.q ? 'connection ' + pr.q.q : null].filter(Boolean);
        const acts = mod && !self && p.id !== m.hostId ? [
          p.mode === 'call' && st?.mic !== false ? act('Mute', () => modAct('mute', p.id, p.name)) : null,
          hand ? act('Lower hand', () => modAct('lower', p.id, p.name)) : null,
          R.share === 'mods' && !isMod(p.id) ? act(R.grants.includes(p.id) ? 'Stop sharing rights' : 'Allow sharing', () => modAct(R.grants.includes(p.id) ? 'ungrant' : 'grant', p.id, p.name)) : null,
          host ? act(isMod(p.id) ? 'Remove co-host' : 'Make co-host', () => modAct(isMod(p.id) ? 'uncohost' : 'cohost', p.id, p.name)) : null,
          host || !isMod(p.id) ? act('Remove', () => { if (confirm(`Remove ${p.name} from this call? They cannot rejoin unless the host lets them back.`)) modAct('remove', p.id, p.name); }, 'linkbtn danger') : null] : [];
        return h('li', { class: 'vr-person' }, h('div', {}, h('b', {}, p.name), hand ? h('span', { class: 'vr-bdg hand' }, hand === 'share' ? '\u270B wants to share' : '\u270B') : null,
          h('span', { class: 'meta tiny' }, tags.length ? ' ' + tags.join(' \u00b7 ') : '')), acts.some(Boolean) ? h('div', { class: 'vr-pacts' }, ...acts) : null,
          hand === 'share' && mod && !self && R.share === 'mods' && !R.grants.includes(p.id) ? h('div', {}, act('Allow sharing', async () => { if (await modAct('grant', p.id, p.name)) modAct('lower', p.id, p.name); }, 'btn small')) : null);
      };
      const inv = h('textarea', { rows: 2, placeholder: 'Email addresses, separated by commas' });
      const out = [];
      if (mod) {
        if (invites === null) { invites = []; B.api('/vmeets/' + m.id).then(r => { invites = r.invites || []; draw(); }).catch(() => {}); }
        const shareSel = h('select', { 'aria-label': 'Who can share a screen', onchange: e => modAct('share', '', '', e.target.value) },
          h('option', { value: 'all', selected: R.share === 'all' }, 'Everyone can share a screen'), h('option', { value: 'mods', selected: R.share === 'mods' }, 'Only host, co-hosts and people allowed'));
        out.push(h('div', { class: 'vr-roomctl' }, h('h4', {}, 'Room controls'),
          h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
            h('button', { class: 'btn small ' + (R.lock ? '' : 'ghost'), type: 'button', 'aria-pressed': String(R.lock), onclick: () => modAct(R.lock ? 'unlock' : 'lock') }, R.lock ? 'Room locked: unlock' : 'Lock the room'),
            h('button', { class: 'btn small ghost', type: 'button', onclick: () => modAct('mute', 'all') }, 'Mute everyone'),
            [...hands.values()].some(Boolean) ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => modAct('lower', 'all') }, 'Lower all hands') : null),
          shareSel,
          h('p', { class: 'meta tiny' }, R.lock ? 'New people wait until you let them in. People already here stay.' : 'Lock the room to make new people wait for you to let them in.'),
          h('div', { class: 'vr-noteadd' }, inv, h('div', { class: 'row', style: 'gap:6px' },
            h('button', { class: 'btn small', type: 'button', onclick: async () => { if (!inv.value.trim()) return; try { await B.api('/vmeets/' + m.id, { method: 'PATCH', body: { invite: inv.value } }); inv.value = ''; invites = null; toast('Invited. They get a notice with the link.'); draw(true); } catch (e) { toast(e.message); } } }, 'Invite to this call'),
            h('button', { class: 'btn small ghost', type: 'button', onclick: () => { copyText(`https://inzy0.github.io/EviDara/app.html#vroom/${m.id}`); toast('Link copied'); } }, 'Copy link')))));
        if (waitList.length) out.push(h('h4', {}, `Waiting to join (${waitList.length})`), h('ul', { class: 'vr-people plain' }, ...waitList.map(w => h('li', { class: 'vr-person' }, h('b', {}, w.name),
          h('div', { class: 'vr-pacts' }, act('Let in', () => modAct('admit', w.id, w.name), 'btn small'), act('Deny', () => modAct('deny', w.id, w.name), 'linkbtn danger'))))));
      }
      out.push(h('h4', {}, `Here now (${present.length + 1})`), h('ul', { class: 'vr-people plain' }, row({ id: me.id, name: me.name, mode }, true), ...present.map(p => row(p, false))));
      if (host && R.removed.length) out.push(h('h4', {}, 'Removed'), h('ul', { class: 'vr-people plain' }, ...R.removed.map(x => h('li', { class: 'vr-person' }, h('b', {}, x.name || 'Someone'), h('div', { class: 'vr-pacts' }, act('Let back', () => modAct('unremove', x.id, x.name)))))));
      if (mod && invites?.length) out.push(h('h4', {}, `Invited (${invites.length})`), h('ul', { class: 'vr-people' }, ...invites.map(i => h('li', {}, i.email, h('span', { class: 'meta tiny' }, ' ' + ({ yes: 'coming', no: 'not coming', maybe: 'maybe', pending: 'no reply yet' }[i.rsvp] || i.rsvp))))));
      const joinedL = [...new Map(log.filter(e => e.kind === 'join').map(e => [e.user_id, e])).values()];
      out.push(h('h4', {}, 'Joined during this meeting'), h('ul', { class: 'vr-people' }, ...joinedL.map(e => h('li', {}, e.name, h('span', { class: 'meta tiny' }, ' first joined ' + fmtTime(e.at))))));
      return out;
    }
    draw(true);
    return { el: h('div', { class: 'vr-panel card' }, tabBar, body), refresh: force => draw(force), show, cur: () => cur };
  }

  // ---------- leaving ----------
  async function finish(msg) {
    if (left) return; left = true; clearTimeout(timer);
    if (rec) rec.stop();
    capsOn = false; try { srec?.stop(); } catch { /* */ }
    cleanups.splice(0).forEach(f => { try { f(); } catch { /* */ } });
    for (const [k] of peers) outSig.push({ to: k, kind: 'bye', data: { s: sid, t: peers.get(k)?.sid } });
    try { await B.api(`/vmeets/${m.id}/sync`, { method: 'POST', body: { sid, mode, after, logAfter, leave: true, signals: outSig.splice(0), log: joined ? [{ kind: 'leave', data: {} }] : [] } }); } catch { /* best effort */ }
    for (const k of [...peers.keys()]) dropPeer(k);
    localStream?.getTracks().forEach(t => t.stop()); screen?.getTracks().forEach(t => t.stop());
    try { ac?.close(); } catch { /* */ }
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    window.removeEventListener('pagehide', onHide); mo.disconnect();
    if (document.body.contains(box)) {
      const { recordView } = await import('./vroom.js');
      let fullLog = log; try { fullLog = (await B.api(`/vmeets/${m.id}/log`)).log; } catch { /* keep what we have */ }
      box.replaceChildren(head(), h('div', { class: 'card vr-note' }, msg || 'You left the call.', ' ', m.status !== 'ended' && !/removed|did not let/i.test(msg || '') ? h('a', { href: '#vroom/' + m.id, onclick: () => setTimeout(() => location.reload(), 30) }, 'Rejoin') : null), recordView(m, fullLog, B, me));
    }
  }
  const onHide = () => { if (!left) finish(); };
  window.addEventListener('pagehide', onHide);
  const mo = new MutationObserver(() => { if (!document.body.contains(box) && !left) finish(); });
  mo.observe(document.getElementById('view'), { childList: true });
  tick();
}

// Records the call on this computer: the visible tiles (the spotlit one large) with their drawings, drawn on a
// canvas, plus every audio track, mixed.
function recorder(getTiles, streams, onDone) {
  if (typeof MediaRecorder === 'undefined') return null;
  const W = 1280, H = 720, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const ac = new (window.AudioContext || window.webkitAudioContext)(), dest = ac.createMediaStreamDestination();
  const wired = new Set();
  const addStream = s => { if (!s || wired.has(s) || !s.getAudioTracks().length) return; wired.add(s); try { ac.createMediaStreamSource(s).connect(dest); } catch { /* */ } };
  streams.forEach(addStream);
  let on = true;
  const put = (T, x, y, w, hh) => {
    const [iw, ih] = T.kind === 'board' ? BOARD : [T.v.videoWidth, T.v.videoHeight];
    c.fillStyle = '#111'; c.fillRect(x, y, w, hh);
    if (iw && ih) {
      const r = Math.min(w / iw, hh / ih), dw = iw * r, dh = ih * r, dx = x + (w - dw) / 2, dy = y + (hh - dh) / 2;
      if (T.kind === 'board') { c.fillStyle = '#fbfaf7'; c.fillRect(dx, dy, dw, dh); } else if (!T.el.classList.contains('noav')) c.drawImage(T.v, dx, dy, dw, dh);
      if (T.ink.width > 1) c.drawImage(T.ink, dx, dy, dw, dh);
    }
    const name = T.of || ''; c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(x + 6, y + hh - 30, Math.min(w - 12, 14 + name.length * 8), 24); c.fillStyle = '#fff'; c.font = '14px sans-serif'; c.fillText(name, x + 12, y + hh - 13);
  };
  const draw = () => {
    if (!on) return;
    const list = getTiles(), big = list.find(t => t.big), rest = list.filter(t => !t.big);
    c.fillStyle = '#0b0908'; c.fillRect(0, 0, W, H);
    if (big) {
      put(big.T, 0, 0, rest.length ? 960 : W, H);
      const hh = rest.length ? Math.min(H / rest.length, 180) : 0;
      rest.forEach((t, i) => put(t.T, 964, i * hh, W - 964, hh - 4));
    } else {
      const n = Math.max(1, list.length), cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), w = W / cols, hh = H / rows;
      list.forEach((t, i) => put(t.T, (i % cols) * w, Math.floor(i / cols) * hh, w - 4, hh - 4));
    }
    c.fillStyle = 'rgba(255,80,80,.9)'; c.font = 'bold 15px sans-serif'; c.fillText('\u25cf Recorded with everyone\u2019s consent \u00b7 Evidara validation call \u00b7 ' + new Date().toLocaleString(), 14, 24);
    setTimeout(draw, 66);
  };
  draw();
  const out = new MediaStream([...cv.captureStream(15).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  let mr; try { mr = new MediaRecorder(out, type ? { mimeType: type } : {}); } catch { on = false; return null; }
  const parts = [];
  mr.ondataavailable = e => e.data.size && parts.push(e.data);
  mr.onstop = () => { on = false; ac.close().catch(() => {}); onDone(new Blob(parts, { type: 'video/webm' })); };
  mr.start(2000);
  return { stop: () => { if (mr.state !== 'inactive') mr.stop(); }, addStream };
}
