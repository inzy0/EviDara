// Evidence Atlas: every MeSH 2026 disease heading as one point on a globe. Each body system is a band, and a point
// rises off the surface by how much it has been studied: PubMed papers indexed with that exact heading, 2016 to today.
// Live: the Evidara API (worker/src/atlas_live.js) recounts the headings on PubMed in small batches every few minutes,
// adds MeSH supplementary disease concepts once PubMed shows at least 10 papers for them, and measures which headings
// are indexed together; the page polls for changes every minute and flares the points whose counts moved. Picking a
// heading draws arcs to the headings most often studied with it (papers with both, and how many times chance). The fourth axis is the lens: scrub
// from the world's research to India's and the whole landscape re-forms; in the India lens, coral marks headings India
// studies at least twice as much as its average share. Drag to turn, hover or search to read a heading, pick a band
// to light it. Real data only: data/atlas.json is the saved snapshot (first paint, offline), the API is the live source.
// The globe itself is drawn by js/atlas-scene.js: in a worker on an OffscreenCanvas where the browser allows it
// (js/atlas-worker.js), so creating the WebGL context and every frame stay off this page's main thread.
// Three.js r170 (MIT), vendored. Respects reduced motion, pauses off-screen, falls back to a ranked list without WebGL.
import { CONFIG } from './config.js';

const fmt = n => n.toLocaleString('en-US');

const CSS = `
.atl{position:relative;width:100%;height:100%;min-height:420px;color:#efe9de;font:14px/20px "Geist","Inter",system-ui,sans-serif;-webkit-font-smoothing:antialiased;touch-action:pan-y}
.atl canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;outline:none}
.atl canvas:active{cursor:grabbing}
.atl-tip{position:absolute;left:0;top:0;z-index:3;pointer-events:none;min-width:200px;max-width:280px;padding:12px 14px;border-radius:12px;background:rgba(22,21,19,.92);box-shadow:0 0 0 1px rgba(239,233,222,.1),0 12px 32px rgba(0,0,0,.35);opacity:0;transform:translate3d(0,6px,0);transition:opacity .16s cubic-bezier(.22,1,.36,1),transform .16s cubic-bezier(.22,1,.36,1)}
.atl-tip.on{opacity:1;transform:translate3d(0,0,0)}
.atl-tip b{display:block;font-weight:500;font-size:15px;line-height:20px;color:#efe9de}
.atl-tip i{display:block;font-style:normal;font-size:12px;line-height:16px;color:#8a847a;margin:2px 0 8px}
.atl-tip dl{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:0;font:12px/16px "Geist Mono","JetBrains Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums}
.atl-tip dt{color:#8a847a}.atl-tip dd{margin:0;text-align:right;color:#efe9de}
.atl-tip dd.hot{color:#f07a62}
.atl-ui{position:absolute;z-index:2;display:flex;flex-direction:column;gap:8px}
.atl-lens{left:24px;bottom:24px;width:min(320px,calc(100% - 48px))}
.atl-lab{display:flex;justify-content:space-between;font-size:12px;line-height:16px;color:#aaa398}
.atl-lab button{all:unset;cursor:pointer;display:inline-flex;align-items:center;min-height:24px;padding:0 4px;color:#aaa398;transition:color .15s cubic-bezier(.22,1,.36,1)}
.atl-lab button:hover,.atl-lab button.on{color:#efe9de}
.atl-lab button:focus-visible{outline:2px solid #E8573B;outline-offset:3px;border-radius:4px}
.atl-range{-webkit-appearance:none;appearance:none;width:100%;height:24px;background:transparent;margin:0;cursor:pointer}
.atl-range::-webkit-slider-runnable-track{height:2px;border-radius:2px;background:linear-gradient(90deg,#efe9de var(--p,0%),rgba(239,233,222,.16) var(--p,0%))}
.atl-range::-moz-range-track{height:2px;border-radius:2px;background:rgba(239,233,222,.16)}
.atl-range::-moz-range-progress{height:2px;background:#efe9de}
.atl-range::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-7px;border-radius:50%;background:#efe9de;box-shadow:0 0 0 4px rgba(22,21,19,.9)}
.atl-range::-moz-range-thumb{width:16px;height:16px;border:0;border-radius:50%;background:#efe9de}
.atl-range:focus-visible{outline:2px solid #E8573B;outline-offset:4px;border-radius:8px}
.atl-pause{all:unset;cursor:pointer;align-self:flex-start;font:12px/16px "Geist Mono","JetBrains Mono",monospace;color:#8a847a;padding:4px 8px;margin:-4px -8px;border-radius:6px;transition:color .15s cubic-bezier(.22,1,.36,1)}
.atl-pause:hover{color:#efe9de}.atl-pause:focus-visible{outline:2px solid #E8573B;outline-offset:2px}
.atl-key{font-size:12px;line-height:16px;color:#8a847a;min-height:16px}
.atl-key .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#E8573B;margin-right:6px;vertical-align:0}
.atl-find{right:24px;top:24px;width:min(260px,calc(100% - 48px))}
.atl-find input{all:unset;box-sizing:border-box;width:100%;height:36px;padding:0 12px;border-radius:10px;background:rgba(28,26,24,.86);box-shadow:inset 0 0 0 1px rgba(239,233,222,.1);color:#efe9de;font-size:14px}
.atl-find input::placeholder{color:#8a847a}
.atl-find input:focus-visible{box-shadow:inset 0 0 0 1px rgba(232,87,59,.9)}
.atl-hits{display:flex;flex-direction:column;border-radius:10px;overflow:hidden;background:rgba(28,26,24,.94);box-shadow:inset 0 0 0 1px rgba(239,233,222,.08)}
.atl-hits:empty{display:none}
.atl-hits button{all:unset;cursor:pointer;display:flex;justify-content:space-between;gap:12px;height:32px;padding:0 12px;align-items:center;font-size:13px;color:#d6cfc3}
.atl-hits button span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#8a847a;font-variant-numeric:tabular-nums}
.atl-hits button:hover,.atl-hits button:focus-visible{background:rgba(239,233,222,.06);color:#efe9de}
.atl-bands{right:24px;bottom:24px;width:min(240px,calc(100% - 48px));gap:0;max-height:calc(100% - 120px);overflow:auto;scrollbar-width:thin}
.atl-bands button{all:unset;cursor:pointer;display:flex;justify-content:space-between;gap:12px;height:28px;min-height:24px;flex-shrink:0;align-items:center;font-size:13px;color:#aaa398;padding:0 8px;border-radius:6px;transition:color .15s cubic-bezier(.22,1,.36,1),background-color .15s cubic-bezier(.22,1,.36,1)}
.atl-bands button span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#7b7266;font-variant-numeric:tabular-nums}
.atl-bands button:hover{color:#efe9de;background:rgba(239,233,222,.05)}
.atl-bands button.on{color:#efe9de;background:rgba(239,233,222,.08)}
.atl-bands button:focus-visible{outline:2px solid #E8573B;outline-offset:-2px}
.atl-src{position:absolute;left:24px;top:24px;z-index:2;font:12px/16px "Geist Mono","JetBrains Mono",monospace;color:#7b7266;font-variant-numeric:tabular-nums;max-width:calc(100% - 340px)}
.atl.compact .atl-bands{display:none}
.atl.compact .atl-src{display:none}
@media (max-width:760px){.atl-bands{display:none}.atl-src{display:none}.atl-find{left:16px;right:16px;top:16px;width:auto}.atl-lens{left:16px;bottom:16px;width:calc(100% - 32px)}}
.atl-tip.pinned{pointer-events:auto;max-width:320px}
.atl-links{margin-top:10px;padding-top:8px;box-shadow:inset 0 1px 0 rgba(239,233,222,.1)}
.atl-links p{margin:0 0 6px;font-size:12px;line-height:16px;color:#8a847a}
.atl-links p.h{color:#d6cfc3}
.atl-links p.n{margin:6px 0 0;font-size:11px}
.atl-links button{all:unset;cursor:pointer;display:flex;justify-content:space-between;gap:12px;width:100%;box-sizing:border-box;padding:3px 6px;margin:0 -6px;border-radius:6px;font-size:13px;line-height:18px;color:#efe9de}
.atl-links button span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#f07a62;font-variant-numeric:tabular-nums;white-space:nowrap}
.atl-links button:hover,.atl-links button:focus-visible{background:rgba(239,233,222,.07)}
.atl-live{position:absolute;left:24px;top:44px;z-index:2;display:flex;flex-wrap:wrap;align-items:center;gap:0 6px;font:12px/16px "Geist Mono","JetBrains Mono",monospace;color:#8a847a;max-width:calc(100% - 340px)}
.atl-live b{font-weight:500;color:#4ade80}
.atl-live .sub{flex-basis:100%;color:#7b7266}
.atl-live .dot{width:7px;height:7px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 0 rgba(74,222,128,.6);animation:atlPing 2s cubic-bezier(.22,1,.36,1) infinite}
.atl-live .dot.off{background:#7b7266;animation:none}
@keyframes atlPing{0%{box-shadow:0 0 0 0 rgba(74,222,128,.55)}80%,100%{box-shadow:0 0 0 7px rgba(74,222,128,0)}}
@media (prefers-reduced-motion:reduce){.atl-live .dot{animation:none}}
.atl.compact .atl-live{top:24px}
.atl.compact .atl-live .sub{display:none}
@media (max-width:760px){.atl-live{left:16px;top:60px;max-width:calc(100% - 32px)}.atl-live .sub{display:none}}
.atl-fallback{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;gap:6px;padding:32px;max-width:520px}
.atl-fallback p{margin:0 0 8px;color:#aaa398}
.atl-fallback div{display:grid;grid-template-columns:1fr auto;gap:12px;font-size:13px;color:#d6cfc3}
.atl-fallback div span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#8a847a}
`;

let cssDone = false;
const injectCss = () => { if (cssDone) return; cssDone = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); };
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else e.setAttribute(k, v); } e.append(...kids.filter(k => k != null)); return e; };

let dataP;
export const loadAtlas = () => (dataP ??= fetch(new URL('data/atlas.json', document.baseURI)) /* both pages that load the atlas sit at the site root; import.meta.url would point into js/build in the app */.then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(e => { dataP = null; throw e; }));

// Deterministic per-heading jitter so a band's big headings spread around it instead of bunching.
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };


// ---------- live data (worker/src/atlas_live.js): PubMed counts, links, added concepts ----------
const API = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const getJson = (path, ms = 9000) => API() ? fetch(API() + path, { signal: AbortSignal.timeout(ms) }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }) : Promise.reject(new Error('no api'));
let liveP;
export const loadLive = () => (liveP ??= getJson('/atlas/live').catch(e => { liveP = null; throw e; }));
const linkCache = new Map();
export const loadLinks = id => { if (!linkCache.has(id)) linkCache.set(id, getJson('/atlas/links?id=' + encodeURIComponent(id)).catch(e => { linkCache.delete(id); throw e; })); return linkCache.get(id); };
const hm = iso => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const readPaused = () => { try { return localStorage.getItem('evd-motion') === 'off'; } catch { return false; } };

export async function mountAtlas(root, opts = {}) {
  injectCss();
  root.classList.add('atl');
  if (opts.compact) root.classList.add('compact');
  const S = await loadAtlas();
  // working copy: the live feed adds headings (MeSH supplementary disease concepts) and replaces counts
  const D = { groups: S.groups, id: [...S.id], n: [...S.n], g: [...S.g], w: [...S.w], i: [...S.i], basis: S.basis || 'europepmc', from: S.from || 2016 };
  let N = D.n.length;
  const CAP = N + 8000;
  const at = new Map(D.id.map((u, k) => [u, k]));
  const parentOf = new Map();                                     // added concept -> its MeSH heading
  const reduceQ = matchMedia('(prefers-reduced-motion: reduce)');
  let reduce = reduceQ.matches;
  const mobile = matchMedia('(max-width: 760px), (pointer: coarse)').matches;

  // ---------- layout (plain maths, so the page needs no three.js): a Fibonacci sphere walked in group order ----------
  const order = [...Array(N).keys()].sort((a, b) => D.g[a] - D.g[b] || hash(D.id[a]) - hash(D.id[b]));
  const dir = new Float32Array(CAP * 3), hW = new Float32Array(CAP), hI = new Float32Array(CAP), share = new Float32Array(CAP), grp = new Float32Array(CAP);
  const golden = Math.PI * (3 - Math.sqrt(5));
  order.forEach((k, j) => { const y = 1 - (j + 0.5) / N * 2, r = Math.sqrt(1 - y * y), th = golden * j; dir[k * 3] = Math.cos(th) * r; dir[k * 3 + 1] = y; dir[k * 3 + 2] = Math.sin(th) * r; });
  const bandMid = D.groups.map((_, gi) => { let s = 0, c = 0; order.forEach((k, j) => { if (D.g[k] === gi) { s += 1 - (j + 0.5) / N * 2; c++; } }); const y = c ? s / c : 0, z = Math.sqrt(Math.max(0, 1 - y * y)), l = Math.hypot(y, z) || 1; return [0, y / l, z / l]; });
  const hairPts = []; { let prev = -1; order.forEach((k, j) => { if (D.g[k] !== prev && j) { const y = 1 - j / N * 2, r = Math.sqrt(1 - y * y); for (let s = 0; s < 96; s++) { const a = s / 96 * Math.PI * 2, b = (s + 1) / 96 * Math.PI * 2; hairPts.push(Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(b) * r, y, Math.sin(b) * r); } } prev = D.g[k]; }); }
  // an added concept sits beside its heading, a small deterministic step away
  const placeNear = (k, p) => {
    let ax = dir[p * 3], ay = dir[p * 3 + 1], az = dir[p * 3 + 2];
    let tx = az, ty = 0, tz = -ax; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;        // (0,1,0) × a
    const bx = ay * tz - az * ty, by = az * tx - ax * tz, bz = ax * ty - ay * tx;                   // a × t
    const ang = hash(D.id[k]) * Math.PI * 2, rad = 0.018 + 0.03 * hash(D.id[k] + 'r'), c = Math.cos(ang) * rad, s = Math.sin(ang) * rad;
    ax += tx * c + bx * s; ay += ty * c + by * s; az += tz * c + bz * s; const l = Math.hypot(ax, ay, az) || 1;
    dir[k * 3] = ax / l; dir[k * 3 + 1] = ay / l; dir[k * 3 + 2] = az / l;
  };
  let wMax = 1, iMax = 1, wSum = 0, iSum = 0, avgShare = 0, groupCount = [];
  function recompute() {
    wMax = 1; iMax = 1; wSum = 0; iSum = 0;
    for (let k = 0; k < N; k++) { if (D.w[k] > wMax) wMax = D.w[k]; if (D.i[k] > iMax) iMax = D.i[k]; if (!parentOf.has(D.id[k])) { wSum += D.w[k]; iSum += D.i[k]; } }
    avgShare = wSum ? iSum / wSum : 0;
    groupCount = D.groups.map(() => 0);
    for (let k = 0; k < N; k++) {
      hW[k] = Math.log10(1 + D.w[k]) / Math.log10(1 + wMax);
      hI[k] = Math.log10(1 + D.i[k]) / Math.log10(1 + iMax);
      share[k] = D.w[k] >= 20 && avgShare ? (D.i[k] / D.w[k]) / avgShare : 0;     // tiny counts make ratios meaningless
      grp[k] = D.g[k]; groupCount[D.g[k]]++;
    }
  }
  recompute();
  const dataMsg = (changed = [], withDir = false) => ({ t: 'data', N, wMax, w: Float32Array.from(D.w.slice(0, N)), hW: hW.slice(0, N), hI: hI.slice(0, N), share: share.slice(0, N), grp: grp.slice(0, N), changed, dir: withDir ? dir.slice() : null });

  // ---------- the globe: in a worker where possible, else on this page ----------
  const canvas = document.createElement('canvas'); canvas.tabIndex = 0;
  const init = { cap: CAP, dir: dir.slice(), hair: new Float32Array(hairPts), bandMid, opts: { mobile, dpr: Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2), cinema: opts.cinema, globe: opts.globe, spin: opts.spin, tilt: opts.tilt, resumeMs: opts.resumeMs, reduce, paused: readPaused() } };
  let send = () => {}, stopScene = () => {}, onMsg = () => {};
  const ok = await (async () => {
    const canWork = typeof OffscreenCanvas !== 'undefined' && canvas.transferControlToOffscreen && typeof Worker !== 'undefined';
    if (canWork) {
      try {
        const w = new Worker(new URL('js/atlas-worker.js', document.baseURI), { type: 'module', name: 'atlas' });
        const off = canvas.transferControlToOffscreen();
        const r = await new Promise(res => {
          w.onmessage = ({ data }) => { if (data.t === 'ok') res(true); else if (data.t === 'fail') res(false); else onMsg(data); };
          w.onerror = () => res(false);
          w.postMessage({ t: 'init', canvas: off, init }, [off]);
        });
        if (!r) { w.terminate(); return false; }
        w.onmessage = ({ data }) => onMsg(data);
        send = m => w.postMessage(m); stopScene = () => { w.postMessage({ t: 'stop' }); setTimeout(() => w.terminate(), 500); };
        return true;
      } catch { return false; }
    }
    // No OffscreenCanvas: the same scene, on the page, in an idle moment.
    await new Promise(r => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 1200 }) : setTimeout(r, 120)));
    try {
      const [THREE, M] = await Promise.all([import(new URL('vendor/three/three.module.min.js', document.baseURI).href), import(new URL('js/atlas-scene.js', document.baseURI).href)]);
      const sc = M.createAtlasScene(THREE, canvas, init, m => onMsg(m));
      send = m => sc.handle(m); stopScene = () => sc.handle({ t: 'stop' });
      return true;
    } catch { return false; }
  })();
  if (!ok) return fallback();
  root.prepend(canvas);
  send(dataMsg());

  // ---------- overlay UI ----------
  const tip = el('div', { class: 'atl-tip', role: 'status', 'aria-live': 'polite' });
  const range = el('input', { class: 'atl-range', type: 'range', min: '0', max: '100', value: '0', 'aria-label': 'Lens: world research to India research' });
  const bW = el('button', { type: 'button', class: 'on', onclick: () => lensTo(0) }, 'World');
  const bI = el('button', { type: 'button', onclick: () => lensTo(1) }, 'India');
  const key = el('div', { class: 'atl-key' });
  // Pause/play the idle spin. Remembered on this device and shared with the home page's scenes ('evd-motion').
  // The OS "reduce motion" setting (often on in Windows laptops) slows the spin to 40% rather than stopping it.
  const pauseB = el('button', { type: 'button', class: 'atl-pause', 'aria-pressed': 'false' });
  const lens = el('div', { class: 'atl-ui atl-lens' }, pauseB, el('div', { class: 'atl-lab' }, bW, bI), range, key);
  const input = el('input', { type: 'search', placeholder: 'Find a condition', 'aria-label': 'Find a condition on the atlas', autocomplete: 'off', spellcheck: 'false' });
  const hits = el('div', { class: 'atl-hits', role: 'listbox' });
  const find = el('div', { class: 'atl-ui atl-find' }, input, hits);
  const bands = el('div', { class: 'atl-ui atl-bands', role: 'group', 'aria-label': 'Body systems' });
  let sel = -1;
  const renderBands = () => bands.replaceChildren(...D.groups.map((name, gi) => el('button', { type: 'button', 'data-g': gi, class: sel === gi ? 'on' : '', onclick: () => selectBand(sel === gi ? -1 : gi) }, el('span', {}, name), el('span', {}, fmt(groupCount[gi])))));
  renderBands();
  const src = el('div', { class: 'atl-src' });
  const liveEl = el('div', { class: 'atl-live', role: 'status', 'aria-live': 'polite' });
  root.append(tip, src, liveEl, find, lens, bands);
  const live = { on: false, now: null, progress: null, total: null, error: null };
  const setSrc = () => {
    const added = parentOf.size;
    src.textContent = `${fmt(N - added)} MeSH 2026 disease headings${added ? ` + ${fmt(added)} added concepts` : ''} · papers ${D.from}–today, ${D.basis === 'pubmed' ? 'PubMed' : 'Europe PMC'}`;
    canvas.setAttribute('aria-label', `Evidence Atlas: ${fmt(N)} conditions on a globe. Use the search box or the band list to read them.`);
  };
  const setLive = () => {
    liveEl.replaceChildren();
    if (!live.on) { if (live.error) liveEl.append(el('span', { class: 'dot off' }), 'Live feed unavailable · showing the saved counts'); return; }
    const p = live.progress || {};
    liveEl.append(el('span', { class: 'dot' }), el('b', {}, 'Live'), ` · PubMed · updated ${hm(p.last || live.now)}`,
      el('span', { class: 'sub' }, `${fmt(p.links || 0)} links measured · ${fmt(parentOf.size)} conditions added`));
  };
  setSrc();

  let mixNow = 0, mixTarget = 0;
  const setKey = () => {
    const m = mixNow;
    key.innerHTML = '';
    if (m > 0.5) key.append(el('span', { class: 'dot' }), `India studies it at least twice its average share (${(avgShare * 100).toFixed(1)}%)`);
    else key.append(`Height: papers worldwide, ${fmt(wSum)} heading-tags in all`);
    bW.classList.toggle('on', m <= 0.5); bI.classList.toggle('on', m > 0.5);
    range.style.setProperty('--p', Math.round(m * 100) + '%');
  };

  // ---------- state ----------
  let focus = -1, pinned = false, paused = init.opts.paused;
  const motionMsg = () => send({ t: 'motion', paused, reduce });
  reduceQ.addEventListener?.('change', e => { reduce = e.matches; motionMsg(); });
  const showPause = () => { pauseB.textContent = paused ? '▶ Play spin' : '❚❚ Pause spin'; pauseB.setAttribute('aria-pressed', String(paused)); };
  pauseB.addEventListener('click', () => {
    paused = !paused; try { if (paused) localStorage.setItem('evd-motion', 'off'); else localStorage.removeItem('evd-motion'); } catch { /* private mode */ }
    window.dispatchEvent(new CustomEvent('evd-motion', { detail: { on: !paused, from: 'atlas' } })); showPause(); motionMsg();
  });
  const onMotionEv = e => { if (e.detail?.from === 'atlas') return; paused = readPaused(); showPause(); motionMsg(); };
  window.addEventListener('evd-motion', onMotionEv); showPause();
  const lensTo = v => { mixTarget = v; range.value = String(Math.round(v * 100)); if (reduce) mixNow = v; send({ t: 'mix', v, snap: reduce }); setKey(); opts.onLens?.(v); };
  range.addEventListener('input', () => { mixTarget = mixNow = +range.value / 100; send({ t: 'mix', v: mixTarget, snap: true }); setKey(); });

  function selectBand(gi) {
    sel = gi; send({ t: 'sel', g: gi });
    if (gi >= 0 && focus >= 0) { showTip(-1); input.value = ''; }
    [...bands.children].forEach(b => b.classList.toggle('on', +b.dataset.g === gi));
  }
  // links: arcs from the picked heading to the headings most often indexed with it (measured PubMed counts)
  let linkFor = -1, linkList = [];
  async function showLinks(k) {
    linkFor = k; linkList = []; send({ t: 'links', k, list: [] }); if (k < 0) return null;
    let r; try { r = await loadLinks(D.id[k]); } catch { if (linkFor === k) renderLinkInfo(k, null); return null; }
    if (linkFor !== k) return r;
    linkList = r.links.map(([id, n, lift]) => ({ id, n, lift, k: at.has(id) ? at.get(id) : -1 })).filter(l => l.k >= 0 && l.n > 0).slice(0, 10);
    send({ t: 'links', k, list: linkList.map(l => ({ k: l.k, n: l.n })) }); renderLinkInfo(k, r);
    return r;
  }
  const linkBox = el('div', { class: 'atl-links' });
  function renderLinkInfo(k, r) {
    if (focus !== k) return;
    linkBox.replaceChildren();
    if (!pinned) return;
    if (!r) { linkBox.append(el('p', {}, 'Linked conditions could not load.')); placeTip(); return; }
    if (!linkList.length) linkBox.append(el('p', {}, r.pending ? `Links being measured on PubMed (${r.pending} pairs queued).` : r.sampled ? 'No other heading is often indexed with it.' : 'Links not measured yet: the live job reaches it soon.'));
    else {
      linkBox.append(el('p', { class: 'h' }, 'Studied together (papers with both headings)'));
      for (const l of linkList.slice(0, 5)) linkBox.append(el('button', { type: 'button', onclick: e => { e.stopPropagation(); pick(l.k); } }, el('span', {}, D.n[l.k]), el('span', {}, `${fmt(l.n)}${l.lift ? ' · ' + (l.lift >= 10 ? Math.round(l.lift) : l.lift.toFixed(1)) + '×' : ''}`)));
      linkBox.append(el('p', { class: 'n' }, '× = how many times more often than chance'));
    }
    placeTip();
  }
  function showTip(k, pin) {
    focus = k; pinned = !!pin; send({ t: 'focus', k, pinned });
    if (k < 0) { tip.classList.remove('on'); showLinks(-1); return; }
    const s = D.w[k] ? D.i[k] / D.w[k] : 0, par = parentOf.get(D.id[k]);
    tip.innerHTML = '';
    tip.append(el('b', {}, D.n[k]), el('i', {}, par && at.has(par) ? `Added concept · under ${D.n[at.get(par)]}` : D.groups[D.g[k]]),
      el('dl', {}, el('dt', {}, 'Papers, world'), el('dd', {}, fmt(D.w[k])), el('dt', {}, 'Papers, India'), el('dd', {}, fmt(D.i[k])),
        el('dt', {}, 'India share'), el('dd', { class: share[k] >= 2 ? 'hot' : '' }, D.w[k] ? (s * 100).toFixed(1) + '%' : '—')));
    tip.classList.toggle('pinned', pinned);
    if (pinned) { linkBox.replaceChildren(el('p', {}, 'Finding linked conditions…')); tip.append(linkBox); showLinks(k); } else showLinks(-1);
    tip.classList.add('on'); placeTip();
  }
  // The scene reports where the focused point is on screen; the page places the card there.
  let tipAt = null;
  function placeTip() {
    if (focus < 0 || !tipAt) return;
    const w = root.clientWidth, h = root.clientHeight;
    const tw = tip.offsetWidth || 220, th = tip.offsetHeight || 100;
    const left = Math.min(w - tw - 12, Math.max(12, tipAt.x + 16)), top = Math.min(h - th - 12, Math.max(12, tipAt.y - th - 16));
    tip.style.left = left + 'px'; tip.style.top = top + 'px';
    tip.style.visibility = tipAt.front || pinned ? 'visible' : 'hidden';
  }
  onMsg = m => {
    if (m.t === 'tip') { tipAt = m; placeTip(); }
    else if (m.t === 'hover') { if (m.k !== focus && !pinned) showTip(m.k, false); }
    else if (m.t === 'tap') { if (m.k >= 0) { showTip(m.k, true); opts.onPick?.(D.n[m.k], D.id[m.k]); } else { showTip(-1); opts.onPick?.(null, null); } }
    else if (m.t === 'mix') { mixNow = m.v; setKey(); }
  };

  // search
  let hitList = [];
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase(); hits.innerHTML = ''; hitList = [];
    if (q.length < 2) return;
    const starts = [], has = [];
    for (let k = 0; k < N; k++) { const n = D.n[k].toLowerCase(); if (n.startsWith(q)) starts.push(k); else if (n.includes(q)) has.push(k); }
    hitList = [...starts.sort((a, b) => D.w[b] - D.w[a]), ...has.sort((a, b) => D.w[b] - D.w[a])].slice(0, 6);
    hits.append(...hitList.map(k => el('button', { type: 'button', role: 'option', onclick: () => pick(k) }, el('span', {}, D.n[k]), el('span', {}, fmt(D.w[k])))));
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && hitList[0] != null) { e.preventDefault(); pick(hitList[0]); } if (e.key === 'Escape') { input.value = ''; hits.innerHTML = ''; showTip(-1); } });
  function pick(k) { hits.innerHTML = ''; input.value = D.n[k]; selectBand(-1); send({ t: 'face', k }); showTip(k, true); opts.onPick?.(D.n[k], D.id[k]); }

  // ---------- pointer: drag to turn, hover to read (positions relative to the canvas) ----------
  const rel = e => { const b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); send({ t: 'pdown', ...rel(e) }); });
  canvas.addEventListener('pointermove', e => send({ t: 'pmove', ...rel(e), mouse: e.pointerType === 'mouse' }));
  canvas.addEventListener('pointerup', e => send({ t: 'pup', ...rel(e) }));
  canvas.addEventListener('pointercancel', () => send({ t: 'pcancel' }));
  canvas.addEventListener('pointerleave', () => { if (!pinned) showTip(-1); });
  canvas.addEventListener('keydown', e => { if (/^Arrow(Left|Right|Up|Down)$/.test(e.key)) { e.preventDefault(); send({ t: 'key', key: e.key }); } });

  // ---------- live: merge the feed, flare what changed, then poll for changes ----------
  // The saved snapshot and the live feed must use the same counting: live counts replace the snapshot only once
  // (nearly) every heading has been measured on PubMed, or when the snapshot itself is PubMed's.
  let adopt = D.basis === 'pubmed';
  function applyLive(L, first) {
    let grew = 0; const changed = [];
    if (first && !adopt) {
      const base = S.id.length, have = (L.nodes || []).filter(([id]) => at.has(id) && !String(id).startsWith('C')).length;
      if (have >= base * 0.98) { adopt = true; D.basis = 'pubmed'; D.from = L.from || D.from; }
      else { live.on = false; live.error = null; live.progress = L.progress; liveEl.replaceChildren(el('span', { class: 'dot off' }), `Live recount on PubMed in progress: ${fmt(have)} of ${fmt(base)} headings`); return; }
    }
    for (const [id, name, g, parent] of L.extra || []) {
      if (at.has(id) || !at.has(parent) || N >= CAP) continue;
      const k = N++; at.set(id, k); parentOf.set(id, parent);
      D.id[k] = id; D.n[k] = name; D.g[k] = g; D.w[k] = 0; D.i[k] = 0; placeNear(k, at.get(parent)); grew++;
    }
    for (const [id, w, i] of L.nodes || []) {
      const k = at.get(id); if (k == null) continue;
      if (D.w[k] !== w || D.i[k] !== i) { D.w[k] = w; D.i[k] = i; if (!first) changed.push(k); }
    }
    live.on = true; live.error = null; live.now = L.now; live.progress = L.progress; live.total = L.total;
    if (changed.length || grew || first) {
      recompute(); send(dataMsg(changed, grew > 0)); renderBands(); setSrc(); setKey();
      if (focus >= 0) showTip(focus, pinned);
    }
    setLive();
    opts.onLive?.({ changed: changed.length, grew, progress: L.progress, now: L.now });
  }
  let pollT = 0, dead = false, visible = true;
  const poll = async () => {
    if (dead) return;
    if (visible && !document.hidden && live.now) {
      try { applyLive(await getJson('/atlas/live?since=' + encodeURIComponent(live.now)), false); } catch { /* keep the last data; try again */ }
    }
    pollT = setTimeout(poll, 60e3);
  };
  loadLive().then(L => { if (!dead) { applyLive(L, true); pollT = setTimeout(poll, 60e3); } }).catch(e => { live.error = String(e?.message || e); setLive(); });

  // ---------- size and visibility ----------
  const resize = () => { const w = root.clientWidth, h = root.clientHeight; if (!w || !h) return;
    // With the band list showing, centre the globe in the space left of it and pull the camera back until the spikes fit there.
    const bandsOn = !root.classList.contains('compact') && w > 760;
    send({ t: 'size', w, h, bandsOn, reserve: bandsOn ? (bands.offsetWidth || 240) + 24 + 32 : 0 }); };
  const ro = new ResizeObserver(resize); ro.observe(root); resize();
  const visMsg = () => send({ t: 'vis', visible, hidden: document.hidden });
  // Use the newest entry: a stale 'off-screen' entry queued with a fresh 'on-screen' one used to leave the atlas frozen.
  const io = new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; visMsg(); }, { rootMargin: '80px' }); io.observe(root);
  document.addEventListener('visibilitychange', visMsg);
  setKey();
  opts.onReady?.({ count: N });

  const stats = { get count() { return N; }, get wSum() { return wSum; }, get iSum() { return iSum; }, get avgShare() { return avgShare; }, get hot() { let c = 0; for (let k = 0; k < N; k++) if (share[k] >= 2) c++; return c; }, get added() { return parentOf.size; } };
  const kOf = name => { const s = String(name).toLowerCase(); return D.n.findIndex(n => n.toLowerCase() === s); };
  const info = name => { const k = kOf(name); return k < 0 ? null : { id: D.id[k], name: D.n[k], group: D.groups[D.g[k]], world: D.w[k], india: D.i[k], ratio: D.w[k] && avgShare ? D.i[k] / D.w[k] / avgShare : 0, added: parentOf.has(D.id[k]), basis: D.basis }; };
  // measured partners of a heading, with names (for pages that list them)
  const linksOf = async id => { const r = await loadLinks(id); return { ...r, links: r.links.filter(([o]) => at.has(o)).map(([o, n, lift]) => ({ id: o, name: D.n[at.get(o)], n, lift })) }; };
  return {
    get count() { return N; }, stats, info, linksOf, live, lensTo, selectBand, pick, clear: () => { showTip(-1); input.value = ''; hits.innerHTML = ''; },
    find: name => { const k = kOf(name); if (k >= 0) pick(k); return k; },
    findId: id => { const k = at.get(id); if (k != null) pick(k); return k ?? -1; },
    destroy() { dead = true; window.removeEventListener('evd-motion', onMotionEv); clearTimeout(pollT); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', visMsg); stopScene(); root.innerHTML = ''; root.classList.remove('atl', 'compact'); }
  };

  function fallback() {
    const top = [...Array(N).keys()].sort((a, b) => D.w[b] - D.w[a]).slice(0, 12);
    root.append(el('div', { class: 'atl-fallback' }, el('p', {}, `The 3D atlas needs WebGL. The most-studied of ${fmt(N)} disease headings, ${D.from} to today:`),
      ...top.map(k => el('div', {}, el('span', {}, D.n[k]), el('span', {}, fmt(D.w[k]))))));
    opts.onReady?.({ count: N, fallback: true });
    // The same counts as the 3D view (headings under a parent are not double-counted; tiny counts give no ratio),
    // so the page's text stays true without WebGL. These are the saved snapshot's counts (the live PubMed recount
    // is merged only by the 3D view), so the page labels them as such.
    let fw = 0, fi = 0; for (let k = 0; k < N; k++) if (!parentOf.has(D.id[k])) { fw += D.w[k]; fi += D.i[k]; }
    const fAvg = fw ? fi / fw : 0; let fHot = 0; for (let k = 0; k < N; k++) if (D.w[k] >= 20 && fAvg && (D.i[k] / D.w[k]) / fAvg >= 2) fHot++;
    return { count: N, stats: { count: N, wSum: fw, iSum: fi, avgShare: fAvg, hot: fHot, added: parentOf.size, snapshot: true }, info: () => null, linksOf: async () => ({ links: [] }), live: { on: false }, lensTo() {}, selectBand() {}, pick() {}, clear() {}, find() { return -1; }, findId() { return -1; }, destroy() { root.innerHTML = ''; } };
  }
}
