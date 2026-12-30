/* 2D-canvas versions of the home page's ring and planet, used only when WebGL can't start (hardware acceleration
   off, a blocklisted GPU, or a browser that no longer falls back to software WebGL). Without them the hero showed
   only a faint glow and the closing planet was missing. They follow the same motion policy as the 3D scenes
   (motion.js): Pause motion stops them, reduce motion slows them to 40%. Decorative only. */
import { speed, onMotion } from './motion.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = x => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + (b - a) * t;

// Seeded random, so the strands look the same on every visit.
function rng(seed) { let s = seed >>> 0; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9 >>> 0) / 4294967296); }

// A torus of loose light strands plus sparks: each strand winds round the ring, drifting across the tube.
function makeTorus({ strands = 120, pts = 84, sparks = 140, seed = 7 } = {}) {
  const r = rng(seed);
  const S = Array.from({ length: strands }, () => ({ p0: r() * Math.PI * 2, k: (r() - .5) * 3, w: .55 + r() * .5, a: .035 + r() * .05, ph: r() * 6.28 }));
  const P = Array.from({ length: sparks }, () => ({ u: r() * Math.PI * 2, p: r() * Math.PI * 2, v: .08 + r() * .25, s: .6 + r() * 1.6, g: r() < .12 }));
  return { S, P, pts };
}

// Draw the torus centred at (cx, cy), major radius R (px), tube t (fraction of R), tilt rx, spin rz, time tt.
function drawTorus(c, T, { cx, cy, R, tube = .2, rx = 1.1, ry = 0, rz = 0, tt = 0, alpha = 1, reveal = 1 }) {
  const cX = Math.cos(rx), sX = Math.sin(rx), cY = Math.cos(ry), sY = Math.sin(ry), cZ = Math.cos(rz), sZ = Math.sin(rz);
  const proj = (u, phi) => {
    const rr = 1 + tube * Math.cos(phi);
    let x = rr * Math.cos(u), y = rr * Math.sin(u), z = tube * Math.sin(phi);
    [x, y] = [x * cZ - y * sZ, x * sZ + y * cZ];          // spin in the ring's own plane
    [y, z] = [y * cX - z * sX, y * sX + z * cX];          // tilt towards the viewer
    [x, z] = [x * cY + z * sY, -x * sY + z * cY];
    const f = 4 / (4 - z);                                  // gentle perspective
    return [cx + x * R * f, cy + y * R * f, z];
  };
  c.save(); c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
  const umax = Math.PI * 2 * clamp(reveal);
  for (const s of T.S) {
    c.beginPath();
    for (let i = 0; i <= T.pts; i++) {
      const u = i / T.pts * umax, phi = s.p0 + s.k * u + Math.sin(u * 3 + s.ph + tt * .6) * .35;
      const [x, y] = proj(u, phi);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.strokeStyle = `rgba(255,226,186,${(s.a * alpha).toFixed(3)})`; c.lineWidth = s.w; c.stroke();
  }
  for (const p of T.P) {
    const u = p.u + tt * p.v; if (u % (Math.PI * 2) > umax) continue;
    const [x, y, z] = proj(u, p.p + tt * .3);
    const a = (.35 + .4 * (z + .3)) * alpha;
    c.fillStyle = p.g ? `rgba(110,240,160,${a.toFixed(3)})` : `rgba(255,236,200,${a.toFixed(3)})`;
    c.beginPath(); c.arc(x, y, p.s * (1 + z * .4), 0, 6.283); c.fill();
  }
  c.restore();
}

// Shared loop: sizes the canvas, runs at ~30 fps while visible, redraws once when motion is paused.
function loop(canvas, draw) {
  const c = canvas.getContext('2d'); if (!c) throw new Error('no 2d context');
  let w = 0, h = 0, dpr = 1, raf = 0, on = false, clk = 0, last = 0, sp = speed();
  const size = () => { dpr = Math.min(window.devicePixelRatio || 1, 1.5); w = canvas.clientWidth || window.innerWidth; h = canvas.clientHeight || window.innerHeight; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); paint(); };
  const paint = () => { c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h); draw(c, w, h, clk); };
  const frame = t => {
    if (!on) return;
    raf = requestAnimationFrame(frame);
    if (t - last < 32) return;
    const dt = last ? Math.min(.1, (t - last) / 1000) : 0; last = t; clk += dt * sp; paint();
  };
  const offM = onMotion(() => { sp = speed(); paint(); });
  window.addEventListener('resize', size); size();
  return {
    paint,
    run(v) { if (v === on) return; on = v; cancelAnimationFrame(raf); last = 0; if (on) raf = requestAnimationFrame(frame); },
    destroy() { on = false; cancelAnimationFrame(raf); offM(); window.removeEventListener('resize', size); },
  };
}

// Hero ring. getPose() -> { at, f }: the scroll scene, as in Ring.jsx. Scene 0 sits right of the headline; later
// scenes bring it to the middle, a little larger.
export function flatRing(canvas, getPose) {
  const T = makeTorus({ strands: window.innerWidth < 760 ? 70 : 130, pts: 84, sparks: 150, seed: 11 });
  return loop(canvas, (c, w, h, tt) => {
    const { at = 0, f = 0 } = getPose() || {}; const k = ease(clamp(at + f));
    const narrow = w < 760;
    const cx = mix(narrow ? .5 : .66, .5, k) * w, cy = mix(narrow ? .3 : .47, .5, k) * h;
    const R = Math.min(w, h) * mix(narrow ? .26 : .29, .3, k);
    const g = c.createRadialGradient(cx, cy, R * .2, cx, cy, R * 1.9);
    g.addColorStop(0, 'rgba(224,168,106,.20)'); g.addColorStop(.45, 'rgba(201,138,84,.08)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    drawTorus(c, T, { cx, cy, R, tube: .21, rx: mix(1.05, 1.25, k), ry: .35 + Math.sin(tt * .25) * .12, rz: tt * .35, tt });
  });
}

// Closing planet: a globe of the atlas headings (spike = paper count) that rolls down the page behind the content
// and, in #finale, settles in the middle with the ring sweeping round it. Same scroll maths as Orbit.jsx.
export async function flatPlanet(canvas, { startEl, finEl, dataUrl }) {
  const D = await fetch(dataUrl).then(r => r.json());
  const W = D.w, N = W.length, lw = Math.log(1 + Math.max(...W)), golden = Math.PI * (3 - Math.sqrt(5));
  const step = Math.max(1, Math.round(N / (window.innerWidth < 760 ? 700 : 1500)));
  const G = [];
  for (let j = 0; j < N; j += step) {
    const y = 1 - (j + .5) / N * 2, r = Math.sqrt(1 - y * y), th = golden * j;
    G.push([Math.cos(th) * r, y, Math.sin(th) * r, .04 + .42 * Math.log(1 + W[j]) / lw, j % 23 === 0]);
  }
  const T = makeTorus({ strands: 90, pts: 96, sparks: 160, seed: 19 });
  const ctl = loop(canvas, (c, w, h, tt) => {
    const vh = window.innerHeight, y = window.scrollY;
    const start = startEl.getBoundingClientRect().bottom + y, finTop = finEl.getBoundingClientRect().top + y;
    const p = clamp((y + vh - start) / Math.max(1, finTop - start));
    const e = ease(clamp((y + vh * .8 - finTop) / (vh * .85)));
    const narrow = w / h < .9, half = w / 2;
    const sway = Math.sin(p * Math.PI * 2.2 + .3);
    const cx = w / 2 + mix(sway * half * (narrow ? .25 : .55), 0, e), cy = h / 2 - mix(narrow ? .2 : 0, narrow ? .22 : .16, e) * h;
    const R = Math.min(w, h) * mix(narrow ? .14 : .17, narrow ? .17 : .22, e);
    canvas.style.opacity = String(clamp(mix(.62, 1, e) * clamp((y + vh - start) / (vh * .3))));
    // halo
    const g = c.createRadialGradient(cx, cy, R * .8, cx, cy, R * 2.6);
    g.addColorStop(0, `rgba(224,168,106,${(.10 + .14 * e).toFixed(3)})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    // the ring, drawn over the globe once the planet starts forming
    const ringArgs = { cx, cy, R: R * mix(4.2, 1.95, e), tube: .11, rx: mix(.2, 1.22, e), ry: mix(-.8, .18, e) * .5, rz: -.32 - tt * .2, tt, alpha: e, reveal: e * 1.25 };
    // globe core
    c.fillStyle = '#120c09'; c.beginPath(); c.arc(cx, cy, R * .985, 0, 6.283); c.fill();
    const rot = p * 14 + tt * .3, cr = Math.cos(rot), sr = Math.sin(rot), tl = .35, ct = Math.cos(tl), stl = Math.sin(tl);
    c.save(); c.globalCompositeOperation = 'lighter'; c.lineWidth = 1;
    for (const [x0, y0, z0, hh, gr] of G) {
      let x = x0 * cr + z0 * sr, z = -x0 * sr + z0 * cr, yy = y0;
      [yy, z] = [yy * ct - z * stl, yy * stl + z * ct];
      if (z < -.15) continue;                      // far side hidden by the core
      const a = clamp(.25 + z * .6);
      const hot = Math.min(1, hh * 2.2);
      c.strokeStyle = `rgba(${Math.round(80 + 110 * hot)},${Math.round(56 + 70 * hot)},${Math.round(38 + 20 * hot)},${(a * .8).toFixed(3)})`;
      c.beginPath(); c.moveTo(cx + x * R, cy - yy * R); c.lineTo(cx + x * R * (1 + hh), cy - yy * R * (1 + hh)); c.stroke();
      c.fillStyle = gr ? `rgba(90,255,150,${a.toFixed(3)})` : `rgba(255,220,168,${a.toFixed(3)})`;
      c.fillRect(cx + x * R * (1 + hh) - .8, cy - yy * R * (1 + hh) - .8, 1.6, 1.6);
    }
    c.restore();
    if (e > .001) drawTorus(c, T, ringArgs);
  });
  return ctl;
}
