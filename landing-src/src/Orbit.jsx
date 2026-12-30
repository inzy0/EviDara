import { useEffect, useRef } from 'react';
import { makeHalo, makeSparks, makeStrands } from './strands.js';
import { makeFX } from './fx.js';
import { motionOff, calm, onMotion } from './motion.js';
import { flatPlanet } from './flat.js';

/* The closing planet. After the atlas, a small copy of its globe (the same 5,190 MeSH headings, each spike as long as
   its Europe PMC paper count, from data/atlas.json) rolls down behind the page. In the last section it settles in the
   middle and the glowing ring sweeps in round it, tilted like a planet's rings. Decorative: the real, interactive atlas
   stays in its own section. A fixed canvas behind the content, drawn only while it can be seen. */

const here = p => new URL(p, window.location.href).href;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = x => x * x * (3 - 2 * x);
const mix = (a, b, t) => a + (b - a) * t;

async function mountOrbit(canvas, { startEl, finEl }) {
  const [THREE, D] = await Promise.all([
    import(/* @vite-ignore */ here('./vendor/three/three.module.min.js')),
    fetch(here('./data/atlas.json')).then(r => r.json()),
  ]);
  let still = motionOff(), sp = calm() ? .4 : 1, clk = 0, lastF = 0;          // reduced motion: calm, not frozen
  const offMotion = onMotion(() => { still = motionOff(); sp = calm() ? .4 : 1; });
  const small = window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  const R = new THREE.WebGLRenderer({ canvas, antialias: !small, alpha: true, powerPreference: 'high-performance' });
  R.debug.checkShaderErrors = false;   // the check waits for each shader to finish compiling: a freeze
  R.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.25 : 1.5));
  const fx = (R.extensions.has('EXT_color_buffer_float') || R.extensions.has('EXT_color_buffer_half_float')) ? makeFX(THREE, R, { small, reflect: false }) : null;
  const lightW = new THREE.Vector3();
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, .1, 60); cam.position.z = 10;
  const world = new THREE.Group(); sc.add(world);

  // The globe: a dark core that hides the far side, one spike per heading, a light at each tip.
  const W = D.w, N = W.length, wMax = Math.max(...W), golden = Math.PI * (3 - Math.sqrt(5)), lw = Math.log(1 + wMax);
  const step = small ? 2 : 1, M = Math.ceil(N / step);
  const lp = new Float32Array(M * 6), lc = new Float32Array(M * 6), tp = new Float32Array(M * 3), tc = new Float32Array(M * 3);
  for (let j = 0, m = 0; j < N; j += step, m++) {
    const y = 1 - (j + .5) / N * 2, r = Math.sqrt(1 - y * y), th = golden * j, x = Math.cos(th) * r, z = Math.sin(th) * r;
    const h = .04 + .42 * Math.log(1 + W[j]) / lw, hot = Math.min(1, h * 2.2);
    lp.set([x, y, z, x * (1 + h), y * (1 + h), z * (1 + h)], m * 6);
    lc.set([.08, .06, .045, .3 + .42 * hot, .22 + .26 * hot, .15 + .08 * hot], m * 6);
    tp.set([x * (1 + h), y * (1 + h), z * (1 + h)], m * 3);
    const g = j % 23 === 0; tc.set(g ? [.35, 1, .6] : [1, .86, .66], m * 3);   // a few tips carry the green light
  }
  const globe = new THREE.Group(); world.add(globe);
  const coreG = new THREE.SphereGeometry(.985, 48, 32), coreM = new THREE.MeshBasicMaterial({ color: 0x120c09 });
  globe.add(new THREE.Mesh(coreG, coreM));
  const sG = new THREE.BufferGeometry(); sG.setAttribute('position', new THREE.BufferAttribute(lp, 3)); sG.setAttribute('color', new THREE.BufferAttribute(lc, 3));
  const sM = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .62, blending: THREE.AdditiveBlending, depthWrite: false });
  globe.add(new THREE.LineSegments(sG, sM));
  const tG = new THREE.BufferGeometry(); tG.setAttribute('position', new THREE.BufferAttribute(tp, 3)); tG.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  const tM = new THREE.PointsMaterial({ size: small ? .03 : .022, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  globe.add(new THREE.Points(tG, tM));
  const atmo = makeHalo(THREE, { size: 4.2, alpha: .3 }); world.add(atmo.mesh);

  // The ring, wider and thinner than the hero's, so it reads as a planet's rings.
  const rings = new THREE.Group(); world.add(rings);
  const strands = makeStrands(THREE, small ? { S: 130, P: 300, maj: 1.95, tube: .22, seed: 19 } : { S: 260, P: 440, maj: 1.95, tube: .22, seed: 19 });
  const sparks = makeSparks(THREE, { N: small ? 220 : 560, maj: 1.95, tube: .22, px: R.getPixelRatio() });
  rings.add(strands.mesh, sparks.mesh);

  const size = () => { R.setSize(window.innerWidth, window.innerHeight, false); cam.aspect = window.innerWidth / window.innerHeight; cam.updateProjectionMatrix(); };
  window.addEventListener('resize', size); size();

  let raf = 0, on = false, t0 = 0;
  const frame = t => {
    if (!t0) t0 = t;
    const rdt = lastF ? Math.min(.1, (t - lastF) / 1000) : 0; lastF = t; if (!still) clk += rdt * sp;
    const vh = window.innerHeight, y = window.scrollY;
    const start = startEl.getBoundingClientRect().bottom + y, finTop = finEl.getBoundingClientRect().top + y;
    const p = clamp((y + vh - start) / Math.max(1, finTop - start));              // the roll down the page
    const e = ease(clamp((y + vh * .8 - finTop) / (vh * .85)));                    // the planet forming at the end
    const narrow = cam.aspect < .9, half = 2.68 * cam.aspect;
    // Rolling: it swings from side to side down the page, spinning as it goes, small and quiet behind the content.
    const sway = Math.sin(p * Math.PI * 2.2 + .3), rx = sway * half * (narrow ? .25 : .62);
    world.position.set(mix(rx, 0, e), mix(narrow ? .9 : 0, narrow ? .95 : .62, e), 0);
    world.scale.setScalar(mix(narrow ? .38 : .5, narrow ? .46 : .7, e));
    globe.rotation.set(.35, p * 14 + clk * .3, Math.cos(p * Math.PI * 2.2) * .35 * (1 - e));   // constant .3 rad/s spin
    // The rings sweep in from wide and flat to tilted round the globe, tracing themselves as they arrive.
    rings.visible = e > .001;
    rings.scale.setScalar(mix(2.6, 1, e));
    rings.rotation.set(mix(.2, 1.22, e), mix(-.8, .18, e), -.32 - clk * .2);   // rings turn the other way, .2 rad/s
    const tt = clk;
    strands.uni.uTime.value = sparks.uni.uTime.value = tt;
    strands.uni.uReveal.value = still ? 2 : e * 1.25;
    world.updateMatrixWorld(); lightW.set(world.position.x - .2, world.position.y + .3, -2.5);
    strands.uni.uGain.value = sparks.uni.uGain.value = e;
    canvas.style.opacity = String(clamp(mix(.62, 1, e) * clamp((y + vh - start) / (vh * .3))));
    if (fx) fx.render(sc, cam, { light: lightW, sun: .18 * e, rays: .35 + .35 * e, time: clk }); else R.render(sc, cam);
    if (on) raf = requestAnimationFrame(frame);
  };
  return {
    run(v) { if (v === on) return; on = v; cancelAnimationFrame(raf); if (on) raf = requestAnimationFrame(frame); },
    destroy() { on = false; cancelAnimationFrame(raf); offMotion(); fx?.dispose(); window.removeEventListener('resize', size); [coreG, coreM, sG, sM, tG, tM].forEach(o => o.dispose()); atmo.dispose(); strands.dispose(); sparks.dispose(); R.dispose(); },
  };
}

// startSel: the section after which the globe starts rolling; the planet forms in #finale.
export function Orbit({ startSel = '#top' }) {
  const cv = useRef(null);
  useEffect(() => {
    const startEl = document.querySelector(startSel), finEl = document.getElementById('finale');
    if (!startEl || !finEl) return;
    let ctl, off = false, mounting = false;
    // Draw only once the page has scrolled past the atlas, and stop again above it. The 3D scene (a WebGL context,
    // shaders, geometry) is not even built until the reader comes within two screens of it: no load-time cost.
    const mount = () => {
      if (mounting) return; mounting = true;
      mountOrbit(cv.current, { startEl, finEl })
        .then(c => { if (off) c.destroy(); else { ctl = c; vis(); } })
        .catch(() => {
          // No WebGL: the same planet in 2D (flat.js), on a fresh canvas (the failed one may hold a dead context).
          const old = cv.current; if (!old || off) return;
          const c2 = document.createElement('canvas'); c2.className = 'orb-cv'; c2.setAttribute('aria-hidden', 'true');
          old.style.display = 'none'; old.after(c2);
          flatPlanet(c2, { startEl, finEl, dataUrl: here('./data/atlas.json') })
            .then(c => { if (off) { c.destroy(); c2.remove(); } else { ctl = c; vis(); } })
            .catch(() => c2.remove());
        });
    };
    const vis = () => { const b = startEl.getBoundingClientRect().bottom; if (!mounting && b < window.innerHeight * 2) mount(); ctl?.run(b < window.innerHeight * 1.05); };
    window.addEventListener('scroll', vis, { passive: true });
    vis();
    return () => { off = true; window.removeEventListener('scroll', vis); ctl?.destroy(); cv.current?.parentNode?.querySelectorAll('canvas.orb-cv').forEach(c => c !== cv.current && c.remove()); };
  }, [startSel]);
  return <canvas ref={cv} className="orb-cv" aria-hidden="true" />;
}
