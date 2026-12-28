// @ts-check
import { FRAG, VERT } from './shader.js';
import { HORIZON, INK_DARK, INK_LIGHT, MOON, PERF, SCALARS, SUN, SUN_R, contrast, hexRgb, luminance, numAt, paletteAt } from './config.js';

/* The renderer for the sky. Progress comes in through setProgress() (from the scrubbed GSAP timeline); nothing here
   touches React state. It renders only while running (section on screen and tab visible), lowers its pixel ratio and
   detail when frames run slow, and reports the text colour to use whenever the sky crosses from dark to light.

   @param {any} THREE  the three.js module
   @param {HTMLCanvasElement} canvas
   @param {{ weak: boolean, onTone: (ink: string, light: boolean) => void, onLost: () => void }} opts */
export function mountSky(THREE, canvas, { weak, onTone, onLost }) {
  const R = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  R.outputColorSpace = THREE.LinearSRGBColorSpace;      // the shader writes display colours directly
  const maxDpr = weak ? PERF.maxDprWeak : PERF.maxDprDesktop;
  let dpr = Math.min(window.devicePixelRatio || 1, maxDpr), quality = weak ? 0 : 1;

  const v3 = () => new THREE.Vector3();
  const U = {
    uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uH: { value: HORIZON.desktop }, uQ: { value: quality },
    uPhase: { value: 0 }, uScroll: { value: 0 }, uSun: { value: v3() }, uMoon: { value: v3() },
    uZen: { value: v3() }, uHor: { value: v3() }, uGlow: { value: v3() }, uWater: { value: v3() }, uCLit: { value: v3() }, uCShade: { value: v3() }, uLine: { value: v3() },
    uA: { value: new THREE.Vector4() }, uB: { value: new THREE.Vector4() }, uPtr: { value: new THREE.Vector2() },
  };
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: U, depthTest: false, depthWrite: false });
  const scene = new THREE.Scene(), cam = new THREE.Camera();
  scene.add(new THREE.Mesh(geo, mat));

  // ---- sizing: ignore small height-only changes on phones (the address bar showing and hiding)
  let w = 0, h = 0;
  const resize = (force = false) => {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!force && W === w && Math.abs(H - h) < 120 && weak) return;
    w = W; h = H; R.setPixelRatio(dpr); R.setSize(W, H, false);
    U.uRes.value.set(Math.round(W * dpr), Math.round(H * dpr));
    U.uH.value = W / Math.max(1, H) < 0.9 ? HORIZON.phone : HORIZON.desktop;
  };
  resize(true);
  const ro = new ResizeObserver(() => resize()); ro.observe(canvas);

  // ---- inputs
  let target = 0, prog = 0;
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  const onMove = e => { ptr.tx = (e.clientX / window.innerWidth) * 2 - 1; ptr.ty = -((e.clientY / window.innerHeight) * 2 - 1); };
  if (!weak && matchMedia('(pointer: fine)').matches) window.addEventListener('pointermove', onMove, { passive: true });

  // ---- per-frame uniforms from the config
  const set = (u, c) => u.value.set(c[0], c[1], c[2]);
  let lastInk = '', phase = 0;
  const apply = (p, dt) => {
    const pal = paletteAt(p), s = numAt(SCALARS, p), sun = numAt(SUN, p);
    const moon = p < MOON[0].p || p > MOON[MOON.length - 1].p ? { x: 0, y: 0, a: 0 } : numAt(MOON, p);
    set(U.uZen, pal.zenith); set(U.uHor, pal.horizon); set(U.uGlow, pal.glow); set(U.uWater, pal.water);
    set(U.uCLit, pal.cloudLit); set(U.uCShade, pal.cloudShade); set(U.uLine, pal.line);
    U.uSun.value.set(sun.x, sun.y, SUN_R); U.uMoon.value.set(moon.x, moon.y, moon.a);
    U.uA.value.set(s.stars, s.starEdge, s.mist, s.cloud * (quality ? 1 : 0.8));
    U.uB.value.set(s.pulseAmp, 0, s.lineGlow, s.rise);
    phase += s.pulseRate * dt * 0.5;                     // integrate the rate so a rate change never jumps the line
    U.uPhase.value = phase; U.uScroll.value = p;
    // text sits in the upper half: judge it against the sky there (zenith-leaning mix)
    const bg = pal.zenith.map((z, i) => z * 0.6 + pal.horizon[i] * 0.4), L = luminance(bg);
    const light = contrast(L, luminance(hexRgb(INK_DARK))) > contrast(L, luminance(hexRgb(INK_LIGHT)));
    const ink = light ? INK_DARK : INK_LIGHT;
    if (ink !== lastInk) { lastInk = ink; onTone(ink, light); }
  };

  // ---- loop: runs only while asked to, adapts when frames are slow
  let raf = 0, running = false, last = 0, t0 = performance.now(), frames = 0, slowSum = 0;
  const frame = now => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    prog += (target - prog) * 0.35;                        // GSAP already smooths; this only removes sub-frame jitter
    ptr.x += (ptr.tx - ptr.x) * 0.05; ptr.y += (ptr.ty - ptr.y) * 0.05; U.uPtr.value.set(ptr.x, ptr.y);
    U.uTime.value = (now - t0) / 1000;
    apply(prog, dt);
    R.render(scene, cam);
    if (dt > 0) { frames++; slowSum += dt * 1000; }
    if (frames >= PERF.sampleFrames) {
      const avg = slowSum / frames; frames = 0; slowSum = 0;
      if (avg > PERF.slowFrameMs) {
        if (quality > 0) { quality = 0; U.uQ.value = 0; }
        else if (dpr > 0.75) { dpr = Math.max(0.75, dpr - 0.25); resize(true); }
      }
    }
  };
  const run = on => {
    if (on === running) return; running = on;
    if (on) { last = 0; raf = requestAnimationFrame(frame); } else cancelAnimationFrame(raf);
  };

  const lost = e => { e.preventDefault(); run(false); onLost(); };
  canvas.addEventListener('webglcontextlost', lost);
  apply(0, 0); R.render(scene, cam);

  return {
    /** @param {number} p */ setProgress: p => { target = p; if (!running) { prog = p; apply(p, 0); R.render(scene, cam); } },
    run,
    stats: () => ({ dpr, quality }),
    dispose() {
      run(false); ro.disconnect(); window.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('webglcontextlost', lost);
      geo.dispose(); mat.dispose(); R.dispose();
    },
  };
}
