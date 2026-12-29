// The Cinema backdrop scene, with no page (DOM) access, so it can run in a worker on an OffscreenCanvas
// (js/cinema-worker.js) or on the page (js/cinema3d.js fallback). The page sends size, pointer, scroll,
// page-change kicks and tab visibility; the scene only draws.
import { makeFX, makeEnv, makeBeads } from './fx3d.js';
import { makeStrands, makeSparks, makeHalo } from './strands3d.js';

// A decorative point globe in the atlas style: Fibonacci points with spikes of varying height, ivory with a few warm.
function makeGlobe(THREE, n) {
  const pts = new Float32Array(n * 3), lines = new Float32Array(n * 6), col = new Float32Array(n * 3), lcol = new Float32Array(n * 6);
  const golden = Math.PI * (3 - Math.sqrt(5));
  let s = 3; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    const y = 1 - (i + 0.5) / n * 2, r = Math.sqrt(1 - y * y), th = golden * i, x = Math.cos(th) * r, z = Math.sin(th) * r;
    const h = 1 + 0.55 * Math.pow(rnd(), 3), warm = rnd() < 0.06;
    pts.set([x * h, y * h, z * h], i * 3); lines.set([x, y, z, x * h, y * h, z * h], i * 6);
    const c = warm ? [2.4, 1.5, 0.8] : [0.9, 0.86, 0.8].map(v => v * (0.55 + 0.6 * (h - 1) / 0.55));   // warm tips bloom
    col.set(c, i * 3); lcol.set([0.25, 0.23, 0.21, ...c.map(v => v * 0.5)], i * 6);
  }
  const g1 = new THREE.BufferGeometry(); g1.setAttribute('position', new THREE.BufferAttribute(pts, 3)); g1.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.BufferAttribute(lines, 3)); g2.setAttribute('color', new THREE.BufferAttribute(lcol, 3));
  const m1 = new THREE.PointsMaterial({ size: 0.028, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const m2 = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending });
  // Depth only: hides the far side of the globe without painting a dark disc over the page behind it.
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.985, 48, 32), new THREE.MeshBasicMaterial({ colorWrite: false }));
  const grp = new THREE.Group(); grp.add(core, new THREE.LineSegments(g2, m2), new THREE.Points(g1, m1));
  return { mesh: grp, dispose() { g1.dispose(); g2.dispose(); m1.dispose(); m2.dispose(); core.geometry.dispose(); core.material.dispose(); } };
}

const raf = typeof requestAnimationFrame === 'function' ? f => requestAnimationFrame(f) : f => setTimeout(() => f(performance.now()), 33);
const caf = typeof cancelAnimationFrame === 'function' ? id => cancelAnimationFrame(id) : id => clearTimeout(id);

// Returns null when WebGL is unavailable. motion: 'on' | 'calm' (40% speed) | 'off' (one still frame)
export function createCinema(THREE, canvas, { w, h, mobile: mob = false, motion = 'on' } = {}) {
  let R;
  try { R = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'low-power' }); } catch { return null; }
  R.debug.checkShaderErrors = false;   // the check waits for each shader to finish compiling: a freeze
  R.setPixelRatio(1);
  const fxOK = R.extensions.has('EXT_color_buffer_float') || R.extensions.has('EXT_color_buffer_half_float');
  const fx = fxOK ? makeFX(THREE, R, { small: true, reflect: false }) : null;
  if (fx) { fx.bloom = 0.75; fx.exposure = 0.9; }
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 0.1, 60); cam.position.z = 10;
  const ring = new THREE.Group(), globe = new THREE.Group(); sc.add(ring, globe);
  const halo = makeHalo(THREE, { size: 5.5, alpha: 0.3 }), strands = makeStrands(THREE, mob ? { S: 110, P: 220 } : { S: 200, P: 300 });
  const sparks = makeSparks(THREE, { N: mob ? 180 : 420, px: 1 });
  const env = makeEnv(THREE, R), beads = makeBeads(THREE, { N: mob ? 50 : 120, glow: mob ? 20 : 44, env, seed: 9 });
  ring.add(halo.mesh, strands.mesh, sparks.mesh, beads.mesh);
  const g = makeGlobe(THREE, mob ? 700 : 1400); globe.add(g.mesh);
  const uni = strands.uni; uni.uReveal.value = 0; uni.uGain.value = 0.85;
  const light = new THREE.Vector3();
  let sp = motion === 'off' ? 0 : motion === 'calm' ? 0.4 : 1, clk = 0, kick = 0, last = 0, id = 0, t0 = performance.now(), px = 0, py = 0, tx = 0, ty = 0, scr = 0, hidden = false, ready = false, dead = false;

  function resize(W, H) {
    R.setSize(W, H, false); cam.aspect = W / H; cam.updateProjectionMatrix();
    const narrow = W / H < 0.9, vw = Math.tan(THREE.MathUtils.degToRad(15)) * 10 * cam.aspect;   // half the view width at z=0
    ring.userData.base = narrow ? [0, 2.2, 0.62] : [vw * 0.55, 0.9, 0.95];
    globe.userData.base = narrow ? [0.4, -2.6, 0.55] : [-vw * 0.62, -1.6, 0.62];
    if (!sp) wake();
  }
  resize(w, h);
  function draw(now) {
    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    const [rx, ry, rs] = ring.userData.base, [gx, gy, gs] = globe.userData.base;
    ring.position.set(rx + px * 0.3, ry + scr * 0.8 + Math.sin(clk * 0.6) * 0.06, 0); ring.scale.setScalar(rs);
    ring.rotation.set(-0.5 + py * 0.15 + scr * 0.6, 0.45 + px * 0.2, -0.15 + clk * 0.05 + kick * 1.4);
    globe.position.set(gx - px * 0.25, gy - scr * 0.6, -1); globe.scale.setScalar(gs);
    globe.rotation.set(0.35 + py * 0.1, clk * 0.12 + scr * 2 + kick * 1.2, 0);
    uni.uTime.value = sparks.uni.uTime.value = clk; uni.uReveal.value = sp ? Math.min(2, (now - t0) / 3200) : 2;
    sparks.uni.uGain.value = Math.min(1, uni.uReveal.value) * 0.85; halo.mat.opacity = 0.55 + 0.25 * Math.sin(clk * 1.1);
    beads.update(clk);
    if (fx) { light.set(ring.position.x - 0.3, ring.position.y + 0.35, -3); fx.render(sc, cam, { light, sun: 0.14, rays: 0.3, floorAmt: 0, time: clk }); }
    else R.render(sc, cam);
  }
  function loop(now) {
    id = 0;
    if (hidden || dead) return;
    if (now - last < 32) { id = raf(loop); return; }          // ~30 fps is plenty for a backdrop
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    clk += dt * sp; kick *= 0.94;
    draw(now);
    if (sp) id = raf(loop);
  }
  function wake() { if (ready && !id && !hidden && !dead) id = raf(loop); }
  // First frame only after the shaders are built in the background (no startup freeze).
  const go = () => { ready = true; wake(); };
  if (fx && fx.warm) fx.warm(sc, cam).then(go, go); else if (R.compileAsync) R.compileAsync(sc, cam).then(go, go); else go();
  return {
    resize,
    pointer(x, y) { tx = x; ty = y; },
    scroll(v) { scr = v; if (!sp) wake(); },
    kick() { kick = 1; wake(); },
    setHidden(v) { hidden = v; wake(); },
    setMotion(m) { sp = m === 'off' ? 0 : m === 'calm' ? 0.4 : 1; wake(); },
    dispose() { dead = true; caf(id); strands.dispose(); sparks.dispose(); halo.dispose(); beads.dispose(); env.dispose(); g.dispose(); fx?.dispose(); R.dispose(); },
  };
}
