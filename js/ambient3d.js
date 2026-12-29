// "Modern" look: a light 3D backdrop behind every app page. Glossy glass shapes fall and stack in columns along the
// bottom with gaps between them; moving the mouse squeezes the columns together (the gaps close) and tilts the
// camera toward the pointer; statistics glyphs (p < .05, 95% CI, HR 0.82 …) drift down behind. Scrolling a page
// rolls the camera on a spiral (zooms in, then out); each page change gives the scene a spiral spin. When the stack
// is full it swirls up and away and rebuilds. Lighter than the landing stage: clear-coat gloss instead of glass
// transmission, capped frame rate, low pixel ratio, paused when the tab is hidden. Three.js r170 (MIT, vendored).
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

let S = null;
const mobile = () => matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const cssVar = (k, f) => (getComputedStyle(document.documentElement).getPropertyValue(k) || '').trim() || f;

export function startAmbient() {
  if (S) return;
  const canvas = document.createElement('canvas'); canvas.className = 'amb3d'; canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'low-power' }); } catch { return; }
  renderer.debug.checkShaderErrors = false;   // the check waits for each shader to finish compiling: a freeze
  document.body.prepend(canvas);
  const mob = mobile();
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mob ? 1 : 1.25));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(6, 10, 8); scene.add(key);
  const rim = new THREE.PointLight(0xffffff, 40, 40); rim.position.set(-6, 3, 6); scene.add(rim);
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));

  // Shapes: a handful of geometries shared by all pieces; colours follow the active theme's accents.
  const geos = [new THREE.IcosahedronGeometry(0.62, 0), new THREE.TorusGeometry(0.46, 0.2, 14, 32), new THREE.BoxGeometry(0.9, 0.9, 0.9),
    new THREE.OctahedronGeometry(0.66, 0), new THREE.CapsuleGeometry(0.32, 0.5, 6, 14), new THREE.ConeGeometry(0.52, 0.95, 24), new THREE.DodecahedronGeometry(0.58, 0)];
  const mats = [];
  const mkMat = () => new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.15, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, iridescence: 0.7, iridescenceIOR: 1.4, transparent: true, opacity: 0.62, envMapIntensity: 1.3 });
  for (let i = 0; i < 4; i++) mats.push(mkMat());
  const recolor = () => {
    const a = new THREE.Color(cssVar('--accent', '#7c8cff')), b = new THREE.Color(cssVar('--accent-2', '#22d3ee'));
    mats[0].color.copy(a); mats[1].color.copy(b); mats[2].color.copy(a).lerp(b, 0.5); mats[3].color.set(0xffffff).lerp(a, 0.15);
    rim.color.copy(b);
  };
  recolor();
  const mo = new MutationObserver(() => setTimeout(recolor, 30)); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });

  // Columns along the floor. x positions spread out with gaps; the mouse squeezes them together.
  const COLS = mob ? 7 : 11, MAXN = mob ? 22 : 38, FLOOR = -4.2, GAP = 1.55;
  const cols = Array.from({ length: COLS }, (_, i) => ({ x0: (i - (COLS - 1) / 2) * GAP, h: 0, items: [] }));
  const pieces = [];
  const group = new THREE.Group(); scene.add(group);
  const drop = () => {
    const c = cols[Math.floor(Math.random() * COLS)], g = Math.floor(Math.random() * geos.length);
    const m = new THREE.Mesh(geos[g], mats[Math.floor(Math.random() * mats.length)]);
    const s = 0.55 + Math.random() * 0.55; m.scale.setScalar(s);
    m.position.set(c.x0, 9 + Math.random() * 4, (Math.random() - 0.5) * 1.2);
    m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    const p = { m, c, s, vy: 0, spin: new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2), land: c.h + s * 0.5, rest: false, swirl: 0 };
    c.h += s * 0.95; c.items.push(p); pieces.push(p); group.add(m);
  };
  let swirling = 0;
  const reset = () => { for (const p of pieces) { group.remove(p.m); } pieces.length = 0; cols.forEach(c => { c.h = 0; c.items = []; }); swirling = 0; };

  // Statistics glyphs drifting down behind the stack.
  const GLYPHS = ['p < .05', '95% CI', 'HR 0.82', 'n = 1,204', 'I² 31%', 'OR 1.4', 'RR 0.76', 'NNT 12', 'SMD −0.4', '0.95', 'Σ', 'μ', 'σ²', 'β 0.31', 'AUC .88', '3.7%'];
  const texFor = t => { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d'); g.font = '600 34px ui-monospace, Menlo, monospace'; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 128, 34); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return tx; };
  const glyphMats = GLYPHS.map(t => new THREE.SpriteMaterial({ map: texFor(t), transparent: true, opacity: 0.15, depthWrite: false }));
  const rain = Array.from({ length: mob ? 14 : 26 }, () => { const sp = new THREE.Sprite(glyphMats[Math.floor(Math.random() * glyphMats.length)]); sp.scale.set(2.4, 0.6, 1); sp.position.set((Math.random() - 0.5) * 26, Math.random() * 18 - 6, -6 - Math.random() * 8); sp.userData.v = 0.4 + Math.random() * 0.8; scene.add(sp); return sp; });

  // Input: pointer (squeeze + tilt), page scroll (spiral camera), page change (spin kick).
  let mx = 0, my = 0, act = 0, kickT = -9;
  const onMove = e => { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; act = Math.min(1, act + 0.08); };
  addEventListener('pointermove', onMove, { passive: true });
  const onHash = () => { kickT = performance.now(); };
  addEventListener('hashchange', onHash);
  const size = () => { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  addEventListener('resize', size); size();

  let raf = 0, last = performance.now(), acc = 0, dropT = 0, squeeze = 0, camA = 0;
  const FRAME = 1000 / (mob ? 30 : 45);
  const loop = now => {
    raf = requestAnimationFrame(loop);
    if (document.hidden) { last = now; return; }
    acc += now - last; last = now; if (acc < FRAME) return;
    const dt = Math.min(0.06, acc / 1000); acc = 0; const t = now / 1000;
    // gravity + landing
    dropT -= dt; if (!swirling && dropT <= 0 && pieces.length < MAXN) { drop(); dropT = 0.55 + Math.random() * 0.6; }
    if (!swirling && pieces.length >= MAXN && pieces.every(p => p.rest)) swirling = 0.001;
    act = Math.max(0, act - dt * 0.35); squeeze += ((act > 0.05 ? 0.42 : 0) - squeeze) * Math.min(1, dt * 2.2);
    for (const p of pieces) {
      const tx = p.c.x0 * (1 - squeeze) + mx * 0.6 * squeeze;
      if (swirling) { p.swirl += dt; const r = 2 + p.swirl * 3, a = p.swirl * 3 + p.c.x0; p.m.position.x += (Math.cos(a) * r - p.m.position.x) * dt * 2; p.m.position.z += (Math.sin(a) * r - p.m.position.z) * dt * 2; p.m.position.y += dt * (3 + p.swirl * 4); p.m.rotation.x += dt * 3; continue; }
      if (!p.rest) { p.vy -= 18 * dt; p.m.position.y += p.vy * dt; p.m.rotation.x += p.spin.x * dt; p.m.rotation.y += p.spin.y * dt; const floorY = FLOOR + p.land; if (p.m.position.y <= floorY) { p.m.position.y = floorY; if (Math.abs(p.vy) > 2) p.vy = -p.vy * 0.25; else { p.vy = 0; p.rest = true; } } }
      p.m.position.x += (tx - p.m.position.x) * Math.min(1, dt * 3);
      if (p.rest) p.m.rotation.y += dt * 0.15;
    }
    if (swirling) { swirling += dt; if (swirling > 3.2) reset(); }
    for (const sp of rain) { sp.position.y -= sp.userData.v * dt; if (sp.position.y < -8) { sp.position.y = 12; sp.position.x = (Math.random() - 0.5) * 26; } }
    // camera: spiral roll with page scroll, tilt toward the pointer, spin kick on page change
    const doc = document.documentElement, sp = Math.max(0, Math.min(1, scrollY / Math.max(1, doc.scrollHeight - innerHeight)));
    const k = Math.max(0, 1 - (now - kickT) / 1300), kick = Math.sin(k * Math.PI) * (k > 0 ? 1 : 0);
    camA += ((sp * Math.PI * 0.55 + mx * 0.12 + kick * 0.9) - camA) * Math.min(1, dt * 3);
    const rad = 15 - Math.sin(sp * Math.PI) * 4 - kick * 4;
    camera.position.set(Math.sin(camA) * rad, 1.2 - my * 0.8 + sp * 2, Math.cos(camA) * rad);
    camera.lookAt(0, -1.5 + sp * 1.2, 0); camera.rotateZ(Math.sin(sp * Math.PI * 2) * 0.05 + kick * 0.08);
    key.position.set(6 + mx * 6, 10, 8 - my * 4);
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);

  // Glossy glass cards: tilt toward the pointer with a moving glare (Modern look only, CSS does the rest).
  const onCard = e => { const el = e.target.closest?.('.pcard, .card, .rcard, .rpcard, .person, .pubcard'); if (!el) return; const r = el.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; el.style.setProperty('--rx', ((0.5 - y) * 5).toFixed(2) + 'deg'); el.style.setProperty('--ry', ((x - 0.5) * 6).toFixed(2) + 'deg'); el.style.setProperty('--gx', (x * 100).toFixed(1) + '%'); el.style.setProperty('--gy', (y * 100).toFixed(1) + '%'); };
  document.addEventListener('pointermove', onCard, { passive: true });

  S = { stop() { cancelAnimationFrame(raf); mo.disconnect(); removeEventListener('pointermove', onMove); removeEventListener('hashchange', onHash); removeEventListener('resize', size); document.removeEventListener('pointermove', onCard); renderer.dispose(); canvas.remove(); } };
}
export function stopAmbient() { if (S) { S.stop(); S = null; } }
