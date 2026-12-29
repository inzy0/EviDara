// The home page's evidence ring (landing-src/src/Ring.jsx), with no page (DOM) access, so it can run in a worker
// on an OffscreenCanvas (js/ring-worker.js) or on the page as a fallback. The page sends the scroll-story pose,
// scroll position, viewport and stage rectangle, pointer moves, taps and the motion setting; the scene only draws.
import { makeFX, makeEnv, makeBeads } from './fx3d.js';
import { makeStrands, makeSparks, makeHalo } from './strands3d.js';

// Ring pose per scene: x (-1..1 of the half width), y, size, tilt, turn.
const K = [[.12, 0, 1.2, .25, -.55], [0, 0, 1.15, .05, .6], [0, 0, 1.3, .1, 1.15], [.5, -.05, 1.55, .15, -.5], [0, 2.6, .3, 1.2, 0], [.55, 0, 2.2, .2, -.4], [1.6, 1, .4, .4, 1]];
const GAIN = [1, 1, 1.25, 1.1, 1, 1.15, 1];   // scene 3 ("Look inside it") burns brightest
const FLOOR = [1, .9, .75, .55, 0, .35, 0];
const raf = typeof requestAnimationFrame === 'function' ? f => requestAnimationFrame(f) : f => setTimeout(() => f(performance.now()), 16);
const caf = typeof cancelAnimationFrame === 'function' ? id => cancelAnimationFrame(id) : id => clearTimeout(id);

export function createRing(THREE, canvas, { w, h, dpr = 1, small = false, still: still0 = false, sp: sp0 = 1 } = {}) {
  let still = still0, sp = sp0;
  const R = new THREE.WebGLRenderer({ canvas, antialias: !small, alpha: true, powerPreference: 'high-performance' });
  R.debug.checkShaderErrors = false;   // the check waits for each shader to finish compiling: a freeze
  R.setPixelRatio(dpr);
  // Cinematic pass (js/fx3d.js): bloom, volumetric light, grade, mirror floor. Needs float render targets.
  const fxOK = R.extensions.has('EXT_color_buffer_float') || R.extensions.has('EXT_color_buffer_half_float');
  const fx = fxOK ? makeFX(THREE, R, { small }) : null;
  if (fx) { fx.bloom = .55; fx.exposure = .95; }   // keep the hero copy readable over the glow
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, .1, 50); cam.position.z = 10;
  const ring = new THREE.Group(); sc.add(ring);
  const halo = makeHalo(THREE, { size: 6 }), strands = makeStrands(THREE, small ? { S: 150, P: 260 } : { S: 300, P: 380 });
  const sparks = makeSparks(THREE, { N: small ? 260 : 700, px: R.getPixelRatio() });
  ring.add(halo.mesh, strands.mesh, sparks.mesh);
  const env = makeEnv(THREE, R), beads = makeBeads(THREE, small ? { N: 90, glow: 40, env } : { N: 260, glow: 90, env });
  const core = new THREE.PointLight(0xffc89a, 4, 0, 2); ring.add(beads.mesh, core);
  if (fx) sc.add(fx.floor);
  const lightW = new THREE.Vector3();
  let floorAmt = 0, clk = 0, lastF = 0;
  const uni = strands.uni; uni.uReveal.value = still ? 2 : 0;

  // Inputs from the page.
  let pose = { at: 0, f: 0 }, scrollY = 0, lastScroll = 0, vw = w || 1, vh = h || 1, rect = { left: 0, top: 0, width: w || 1, height: h || 1 };
  let mx = 0, my = 0, sx = 0, sy = 0, vx = 0, vy = 0, ax = 0, ay = 0, az = 0, lx = null, ly = null, moveAt = -1e9, hitAmt = 0;
  let cur = null, id = 0, on = false, hidAt = null, t0 = 0, px = -1, py = -1, last = 0, dead = false;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), inv = new THREE.Matrix4(), hitV = new THREE.Vector3();
  const hitAt = (x, y, into) => {                       // where a screen point meets the ring's own plane, in ring space
    const r = rect; if (x < r.left || x > r.left + r.width || y < r.top || y > r.top + r.height) return false;
    ndc.set((x - r.left) / r.width * 2 - 1, -(y - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, cam);
    ring.updateMatrixWorld(); const o = ray.ray.applyMatrix4(inv.copy(ring.matrixWorld).invert());
    if (Math.abs(o.direction.z) < 1e-3) return false;
    const k = -o.origin.z / o.direction.z; if (k < 0) return false;
    into.copy(o.direction).multiplyScalar(k).add(o.origin); return true;
  };

  function resize(W, H) { R.setSize(W, H, false); cam.aspect = W / H; cam.updateProjectionMatrix(); }
  resize(w, h);
  const frame = t => {
    id = 0; if (dead) return;
    if (!t0) t0 = t;
    const rdt = lastF ? Math.min(.1, (t - lastF) / 1000) : 0; lastF = t;
    if (!still) clk += rdt * sp;                                       // the scene's own clock: calm runs it at 40%
    const { at, f } = pose;
    const a = K[at] || K[0], b = K[Math.min(at + 1, K.length - 1)], e = f * f * (3 - 2 * f), v = a.map((n, i) => n + (b[i] - n) * e), half = 2.68;
    if (cam.aspect < .9) { v[0] *= .15; v[2] *= .55 * (at < 4 ? 1 : .8); v[1] += .75; }
    const goal = [v[0] * half * cam.aspect, v[1], v[2], v[3], v[4]];
    cur = cur && !still ? cur.map((n, i) => n + (goal[i] - n) * .08) : goal;
    ring.position.set(cur[0], cur[1], 0); ring.scale.setScalar(cur[2]);
    if (!still) {
      const dt = Math.min(3, last ? (t - last) / 16.7 : 1);    // frames at 60 Hz, so speed does not depend on refresh rate
      const sd = scrollY - lastScroll; lastScroll = scrollY;
      sx += (mx - sx) * .06 * dt; sy += (my - sy) * .06 * dt;
      ax += vx * dt; ay += vy * dt; az += sd * .0009 * (sp < 1 ? 0 : 1);   // calm: no scroll-driven spin
      const damp = Math.pow(.93, dt), back = Math.pow(.975, dt);
      vx *= damp; vy *= damp; ax *= back; ay *= Math.pow(.988, dt); az *= back;
      const live = t - moveAt < 1400 && px >= 0 && hitAt(px, py, hitV);   // glow follows the pointer, fades when it rests
      if (live) uni.uHit.value.lerp(hitV, uni.uHitAmt.value < .05 ? 1 : .25);
      hitAmt += ((live ? 1 : 0) - hitAmt) * (live ? .12 : .04) * dt; uni.uHitAmt.value = hitAmt;
      if (uni.uPulseT.value < 9) uni.uPulseT.value += dt / 60;
    }
    last = t;
    ring.rotation.set(cur[3] + (still ? 0 : sy * .45 + ax), cur[4] + (still ? 0 : sx * .7 + ay), -.15 + clk * .05 + (still ? 0 : az));
    if (!still) { ring.position.y += Math.sin(clk) * .05; uni.uTime.value = sparks.uni.uTime.value = clk; uni.uReveal.value = Math.min(2, (t - t0) / 2600); beads.update(clk); }
    sparks.uni.uGain.value = Math.min(1, uni.uReveal.value) * uni.uGain.value; halo.mat.opacity = still ? .8 : .6 + .4 * Math.sin(clk * 1.2);
    const sceneNow = Math.round(at + f);
    uni.uGain.value += ((GAIN[sceneNow] ?? 1) - uni.uGain.value) * .06;
    // Scenes 5 and 7 fade the canvas out (CSS, .5s): keep the pose moving but stop drawing once it is invisible.
    if (sceneNow === 4 || sceneNow === 6) hidAt ??= t; else hidAt = null;
    floorAmt += ((FLOOR[sceneNow] ?? 0) - floorAmt) * .05;
    if (hidAt === null || t - hidAt < 600) {
      if (fx) {
        lightW.set(ring.position.x - .3 * cur[2], ring.position.y + .35 * cur[2], -3);   // a warm light just behind the ring
        fx.render(sc, cam, { light: lightW, sun: .16, rays: .32, floorAmt, floorY: ring.position.y - cur[2] * 1.8, floorX: ring.position.x, time: clk });
      } else R.render(sc, cam);
    }
    if (on) id = raf(frame);
  };
  // Shaders compile in the background first (compileAsync): no long freeze on the first frame.
  const ready = fx?.warm ? fx.warm(sc, cam) : R.compileAsync ? R.compileAsync(sc, cam).catch(() => {}) : Promise.resolve();
  return {
    ready,
    resize,
    state(s) { if (s.pose) pose = s.pose; if (s.scrollY != null) { if (!lastScroll && !scrollY) lastScroll = s.scrollY; scrollY = s.scrollY; } if (s.vw) { vw = s.vw; vh = s.vh; } if (s.rect) rect = s.rect; },
    point(x, y) {
      if (still) return;
      mx = x / vw - .5; my = y / vh - .5;
      // Spin builds up over ~14 frames (velocity decays .93 a frame), so a full-width flick turns it about .4 rad.
      if (lx !== null) { vy += (x - lx) / vw * .05; vx += (y - ly) / vh * .035; }
      vx = Math.max(-.02, Math.min(.02, vx)); vy = Math.max(-.03, Math.min(.03, vy));
      lx = x; ly = y; px = x; py = y; moveAt = performance.now();
    },
    touchEnd() { lx = ly = null; },
    click(x, y) {
      if (still) return;
      if (hitAt(x, y, hitV) && Math.abs(Math.hypot(hitV.x, hitV.y) - 1.15) < .9) { uni.uPulse.value.copy(hitV); uni.uPulseT.value = 0; vy += .012 * Math.sign(hitV.x || 1); }
    },
    motion(s, speed) { still = s; sp = speed; if (still) uni.uReveal.value = 2; if (on && !id) id = raf(frame); },
    run(v) { if (v === on) return; on = v; caf(id); id = 0; if (on) ready.then(() => { if (on && !dead) { caf(id); id = raf(frame); } }); },
    destroy() { on = false; dead = true; caf(id); strands.dispose(); sparks.dispose(); halo.dispose(); beads.dispose(); env.dispose(); fx?.dispose(); R.dispose(); },
  };
}
