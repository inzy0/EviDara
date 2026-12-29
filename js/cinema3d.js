// "Cinema" look: the home page's evidence ring and a small atlas globe as a backdrop behind every app page, through the
// same cinematic pass (js/fx3d.js: HDR emissive bloom, volumetric light, ACES grade with split-tone) and the same
// instanced metal and emissive beads. Scrolling turns the ring and drifts the pair apart; each page change gives them a
// spin. Kept light: no mirror floor, ~30 fps cap, pixel ratio 1, paused when the tab is hidden, and the frame-time
// governor in fx3d sheds rays and resolution on slow GPUs. The decorative globe is not data: the real atlas is #atlas.
//
// Where the browser allows it, the whole scene runs in a worker on an OffscreenCanvas (js/cinema-worker.js), so
// creating the WebGL context, compiling shaders and drawing never block the page. Otherwise it runs here, as before.
// Three.js r170 (MIT, vendored).
import * as THREE from '../vendor/three/three.module.min.js';
import { createCinema } from './cinema-scene.js';

let S = null;
const mobile = () => matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const scrollFrac = () => { const d = document.documentElement; return Math.max(0, Math.min(1, scrollY / Math.max(1, d.scrollHeight - innerHeight))); };

function makeCanvas() { const c = document.createElement('canvas'); c.className = 'cine3d'; c.setAttribute('aria-hidden', 'true'); return c; }

// One driver for both modes: `send(type, payload)` reaches the scene wherever it runs.
function wire(send) {
  let pending = 0, px = 0, py = 0;
  const size = () => send('size', { w: innerWidth, h: innerHeight });
  const onMove = e => { px = e.clientX / innerWidth - 0.5; py = e.clientY / innerHeight - 0.5; if (!pending) pending = requestAnimationFrame(() => { pending = 0; send('ptr', { x: px, y: py }); }); };
  const onScroll = () => send('scroll', { v: scrollFrac() });
  const onHash = () => send('kick', {});
  const onVis = () => send('hidden', { v: document.hidden });
  addEventListener('resize', size); addEventListener('pointermove', onMove, { passive: true }); addEventListener('scroll', onScroll, { passive: true });
  addEventListener('hashchange', onHash); document.addEventListener('visibilitychange', onVis);
  onScroll();
  return () => { cancelAnimationFrame(pending); removeEventListener('resize', size); removeEventListener('pointermove', onMove); removeEventListener('scroll', onScroll); removeEventListener('hashchange', onHash); document.removeEventListener('visibilitychange', onVis); };
}

function onPage(motion) {
  const canvas = makeCanvas();
  const sc = createCinema(THREE, canvas, { w: innerWidth, h: innerHeight, mobile: mobile(), motion });
  if (!sc) return null;
  document.body.prepend(canvas);
  const unwire = wire((t, p) => t === 'size' ? sc.resize(p.w, p.h) : t === 'ptr' ? sc.pointer(p.x, p.y) : t === 'scroll' ? sc.scroll(p.v) : t === 'kick' ? sc.kick() : t === 'hidden' ? sc.setHidden(p.v) : null);
  return { mode: 'page', setMotion: m => sc.setMotion(m), stop() { unwire(); sc.dispose(); canvas.remove(); } };
}

function inWorker(motion, fallback) {
  if (typeof OffscreenCanvas === 'undefined' || !HTMLCanvasElement.prototype.transferControlToOffscreen || typeof Worker === 'undefined') return null;
  let w;
  try { w = new Worker(new URL('js/cinema-worker.js', document.baseURI), { type: 'module', name: 'cinema' }); } catch { return null; }
  const canvas = makeCanvas();
  const off = canvas.transferControlToOffscreen();
  let unwire = () => {}, live = true;
  const S2 = { mode: 'worker', setMotion: m => w.postMessage({ t: 'motion', v: m }), stop() { live = false; unwire(); w.postMessage({ t: 'stop' }); setTimeout(() => w.terminate(), 500); canvas.remove(); } };
  const giveUp = () => { if (!live) return; live = false; unwire(); w.terminate(); canvas.remove(); fallback(); };
  w.onerror = giveUp;   // e.g. a module worker this browser cannot load
  w.onmessage = ({ data }) => {
    if (data.t === 'fail') giveUp();
    else if (data.t === 'ok' && live) { document.body.prepend(canvas); unwire = wire((t, p) => w.postMessage({ t, ...p })); }
  };
  w.postMessage({ t: 'init', canvas: off, opts: { w: innerWidth, h: innerHeight, mobile: mobile(), motion } }, [off]);
  return S2;
}

// motion: 'on' | 'calm' (40% speed) | 'off' (one still frame)
export function startCinema({ motion = 'on' } = {}) {
  if (S) { S.setMotion(motion); return; }
  S = inWorker(motion, () => { S = onPage(motion); }) || onPage(motion);
}
export function stopCinema() { if (S) { S.stop(); S = null; } }
