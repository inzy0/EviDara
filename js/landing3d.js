// Landing 3D stage: glossy glass shapes fall and stack at the bottom with gaps; numbers and statistics glyphs rain
// behind them; moving the mouse squeezes the stack together (the gaps close), tilts the camera and steers a light;
// clicking drops a burst of shapes. Scrolling through the stage flies the camera on a spiral roll — in close through
// the glass, then an extra zoom-out while the stack unwinds into a 3D spiral. When the stack is full it swirls away
// and rebuilds, like a looping video. Three.js r170 (MIT), vendored in /vendor/three. Respects reduced motion,
// pauses off-screen, and falls back to a still background when WebGL is unavailable.
import * as THREE from 'three';
import { RoomEnvironment } from '../vendor/three/RoomEnvironment.js';

const stage = document.getElementById('top'), sticky = stage?.querySelector('.st-sticky'), canvas = document.getElementById('gl');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const { smoothstep, lerp, clamp } = THREE.MathUtils;

// Look: Classic (set in the app's Theme panel or the footer switch) shows the still hero instead of the 3D stage.
const classic = (() => { try { return JSON.parse(localStorage.getItem('evd:fx') || '{}').look === 'classic'; } catch { return false; } })();
let renderer;
if (classic) stage?.classList.add('no-gl');
else try { renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' }); }
catch { stage?.classList.add('no-gl'); }
if (renderer) { renderer.debug.checkShaderErrors = false; run(); }

function run() {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);

  // ---- living backdrop: drifting colour fields over a faint graph-paper grid (also what the glass refracts) ----
  const bgU = { t: { value: 0 }, mx: { value: new THREE.Vector2() } };
  // a sky-sphere so the backdrop never shows an edge while the camera spirals a full turn
  const bg = new THREE.Mesh(new THREE.SphereGeometry(95, 48, 32), new THREE.ShaderMaterial({ uniforms: bgU, depthWrite: false, toneMapped: false, side: THREE.BackSide,
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vD; uniform float t; uniform vec2 mx;
      float blob(vec3 d, float az, float el, float r){ vec3 c = normalize(vec3(cos(el)*sin(az), sin(el), cos(el)*cos(az))); return smoothstep(r, 0.0, distance(d, c)); }
      void main(){
        vec3 d = normalize(vD);
        vec3 col = vec3(0.027, 0.024, 0.043);
        col += vec3(0.88, 0.34, 0.25) * 0.50 * blob(d, 3.14 + 0.5*sin(t*0.13) + mx.x*0.15, 0.25 + 0.12*cos(t*0.11), 0.85);
        col += vec3(0.66, 0.33, 0.97) * 0.46 * blob(d, 2.0 + 0.4*cos(t*0.09), 0.05 + 0.15*sin(t*0.12) + mx.y*0.1, 0.9);
        col += vec3(0.18, 0.83, 0.75) * 0.38 * blob(d, 4.3 + 0.5*sin(t*0.07 + 1.0), -0.15 + 0.1*cos(t*0.15), 0.8);
        col += vec3(0.98, 0.55, 0.35) * 0.34 * blob(d, 0.6 + 0.4*sin(t*0.08), 0.3, 0.85);
        col += vec3(0.40, 0.45, 0.98) * 0.36 * blob(d, 5.4 + 0.3*cos(t*0.1), 0.55, 0.8);
        float az = atan(d.x, d.z) / 6.28318 + 0.5, el = asin(clamp(d.y, -1.0, 1.0)) / 3.14159 + 0.5;
        vec2 g = abs(fract(vec2(az * 160.0, el * 80.0)) - 0.5);
        col += vec3(1.0) * smoothstep(0.47, 0.5, max(g.x, g.y)) * 0.03 * smoothstep(0.0, 0.35, 1.0 - abs(d.y));
        gl_FragColor = vec4(col, 1.0);
      }` }));
  bg.renderOrder = -1; scene.add(bg);

  // ---- lights: soft room + key + two coloured shine lights (one follows the mouse) ----
  scene.add(new THREE.HemisphereLight(0xbfb8ff, 0x1a1020, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(6, 12, 9); scene.add(key);
  const pA = new THREE.PointLight(0xff7a59, 60, 40, 1.6), pB = new THREE.PointLight(0x2dd4bf, 45, 40, 1.6), pC = new THREE.PointLight(0xa855f7, 40, 40, 1.6);
  scene.add(pA, pB, pC);

  // ---- reflective floor that fades at the edges ----
  const FLOOR = -6.2;
  const fade = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const gr = g.createRadialGradient(128, 128, 10, 128, 128, 128); gr.addColorStop(0, '#fff'); gr.addColorStop(0.55, '#888'); gr.addColorStop(1, '#000'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); return new THREE.CanvasTexture(c); })();
  const floor = new THREE.Mesh(new THREE.CircleGeometry(26, 64), new THREE.MeshBasicMaterial({ color: 0x050409, transparent: true, alphaMap: fade, opacity: 0.88, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR - 0.01; scene.add(floor);

  // ---- falling numbers & statistics glyphs ----
  const GLYPHS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'p < .05', '95% CI', 'n = 128', 'd = 0.8', 'r = .42', 'χ²', 'σ', 'μ', 'Σ', 'β', 'OR 1.6', 'α', 'I²', 'RR 0.7', '∫', 'k = 12'];
  const glyphTex = GLYPHS.map(s => { const c = document.createElement('canvas'), w = 64 + s.length * 34; c.width = w; c.height = 96; const g = c.getContext('2d');
    g.font = '600 64px "JetBrains Mono", ui-monospace, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(255,255,255,.9)'; g.shadowBlur = 14; g.fillStyle = '#fff'; g.fillText(s, w / 2, 50);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return { t, aspect: w / 96 }; });
  const RAINC = [0xff9a7a, 0xc4a1ff, 0x67e8d9, 0xffffff];
  const rain = [];
  const NR = reduce ? 40 : mobile ? 55 : 130;
  for (let i = 0; i < NR; i++) {
    const gi = Math.random() < 0.62 ? Math.floor(Math.random() * 10) : 10 + Math.floor(Math.random() * (GLYPHS.length - 10)), G = glyphTex[gi];
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: G.t, color: RAINC[i % RAINC.length], transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    const z = -6 - Math.random() * 20, s = 0.45 + Math.random() * 0.5 + (-z) * 0.02;
    sp.scale.set(s * G.aspect, s, 1); sp.position.set(0, 0, z);
    rain.push({ sp, speed: 1.2 + Math.random() * 3.2, base: 0.18 + Math.random() * 0.5, tw: Math.random() * 6 });
    scene.add(sp);
  }

  // ---- glass shapes ----
  const GEOS = [
    ['ico', new THREE.IcosahedronGeometry(0.62, 0)], ['oct', new THREE.OctahedronGeometry(0.66, 0)], ['dod', new THREE.DodecahedronGeometry(0.6, 0)],
    ['box', new THREE.BoxGeometry(0.95, 0.95, 0.95)], ['tor', new THREE.TorusGeometry(0.46, 0.19, 24, 56)], ['knot', new THREE.TorusKnotGeometry(0.34, 0.12, 110, 16)],
    ['cap', new THREE.CapsuleGeometry(0.3, 0.55, 8, 18)], ['pyr', new THREE.ConeGeometry(0.58, 1.0, 6)], ['cyl', new THREE.CylinderGeometry(0.46, 0.46, 0.66, 40)],
    ['sph', new THREE.SphereGeometry(0.55, 40, 20)], ['tet', new THREE.TetrahedronGeometry(0.74, 0)],
  ];
  const TILT = { tor: new THREE.Euler(Math.PI / 2, 0, 0), knot: new THREE.Euler(Math.PI / 2, 0, 0), tet: new THREE.Euler(-0.62, 0, 0.78), oct: new THREE.Euler(0, 0, 0) };
  const dims = GEOS.map(([k, g]) => { const c = g.clone(); if (TILT[k]) c.applyQuaternion(new THREE.Quaternion().setFromEuler(TILT[k])); c.computeBoundingBox(); const b = c.boundingBox; return { h: b.max.y - b.min.y, w: Math.max(b.max.x - b.min.x, b.max.z - b.min.z), cy: (b.max.y + b.min.y) / 2 }; });
  const TINTS = [0xff8a6b, 0xb98cff, 0x5eead4, 0x7dd3fc, 0xfbbf24, 0xf472b6, 0xffffff, 0xa5b4fc];
  const mats = TINTS.map(c => new THREE.MeshPhysicalMaterial({ color: c, metalness: 0, roughness: 0.05, transmission: mobile ? 0 : 1, thickness: 1.2, ior: 1.5,
    clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 0.6, iridescenceIOR: 1.3, envMapIntensity: 1.5, attenuationColor: new THREE.Color(c), attenuationDistance: 2.4,
    specularIntensity: 1, transparent: mobile, opacity: mobile ? 0.86 : 1 }));

  // stacking grid
  const ROWS = mobile ? 2 : 3;
  let COLS = 9, halfW = 10, cellW = 2;
  const cells = [];
  const layout = () => {
    const vh = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 24;
    halfW = vh * camera.aspect;
    const want = clamp(Math.round(halfW * 2 * 0.8 / 1.7), 4, 11);
    if (!cells.length) { COLS = want; for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) cells.push({ c, r, items: [] }); }
    cellW = (halfW * 2 * 0.8) / COLS;
    cells.forEach(cl => { cl.x = -halfW * 0.8 + cellW * (cl.c + 0.5); cl.z = (cl.r - (ROWS - 1) / 2) * 2.1 - 0.4; });
  };
  const STACK_TOP = FLOOR + (mobile ? 5.8 : 6.6);
  const MAX = reduce ? 36 : mobile ? 30 : 72;
  const items = [];
  let gap = 0.6, comp = 0, compTarget = 0;   // compaction 0..1: 1 = gaps fully closed
  const cellHeight = cl => cl.items.reduce((y, it) => y + it.h + gap, FLOOR);
  function spawn(atX = null, burst = false) {
    if (items.length >= MAX + (burst ? 10 : 0)) return null;
    let open = cells.filter(cl => cellHeight(cl) < STACK_TOP);
    if (!open.length) return null;
    if (atX !== null) open.sort((a, b) => Math.abs(a.x - atX) - Math.abs(b.x - atX)), open = open.slice(0, 3);
    else { open.sort((a, b) => cellHeight(a) - cellHeight(b)); open = open.slice(0, Math.max(3, Math.ceil(open.length * 0.45))); }
    const cl = open[Math.floor(Math.random() * open.length)];
    const gi = Math.floor(Math.random() * GEOS.length), d = dims[gi];
    const s = Math.min(0.78 + Math.random() * 0.5, (cellW * 0.86) / d.w);
    const mesh = new THREE.Mesh(GEOS[gi][1], mats[Math.floor(Math.random() * mats.length)]);
    const restQ = new THREE.Quaternion().setFromEuler(new THREE.Euler((TILT[GEOS[gi][0]]?.x) || 0, Math.random() * Math.PI * 2, (TILT[GEOS[gi][0]]?.z) || 0, 'YXZ'));
    const it = { mesh, cell: cl, h: d.h * s, cy: d.cy * s, s, restQ, state: 'fall', vy: -2 - Math.random() * 2, squash: 0, idx: items.length, hover: 0,
      pos: new THREE.Vector3(cl.x + (Math.random() - 0.5) * 0.6, 9.5 + Math.random() * 4, cl.z), spin: new THREE.Vector3(Math.random() * 4 - 2, Math.random() * 4 - 2, Math.random() * 4 - 2), born: clock };
    mesh.quaternion.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    mesh.scale.setScalar(s); cl.items.push(it); items.push(it); scene.add(mesh);
    return it;
  }
  const targetY = it => { let y = FLOOR; for (const o of it.cell.items) { if (o === it) return y + it.h / 2 - it.cy; y += o.h + gap; } return y; };

  // swirl-away cycle when the stack is full
  let phase = 'build', phaseT = 0;
  function swirl() { phase = 'swirl'; phaseT = 0; items.forEach((it, i) => { it.state = 'swirl'; it.sw = { a: Math.atan2(it.pos.z, it.pos.x), r: Math.hypot(it.pos.x, it.pos.z), y: it.pos.y, d: (i % 12) * 0.05 }; }); }

  // ---- input ----
  let mx = 0, my = 0, tmx = 0, tmy = 0, lastMove = 0;
  const onMove = (x, y) => { const r = sticky.getBoundingClientRect(); const nx = ((x - r.left) / r.width) * 2 - 1, ny = ((y - r.top) / r.height) * 2 - 1;
    const sp = Math.hypot(nx - tmx, ny - tmy); compTarget = clamp(compTarget + sp * 1.6, 0, 1); tmx = nx; tmy = ny; lastMove = clock; };
  sticky.addEventListener('pointermove', e => onMove(e.clientX, e.clientY), { passive: true });
  sticky.addEventListener('pointerdown', e => {
    if (e.target.closest('a,button')) return;
    onMove(e.clientX, e.clientY);
    const wx = tmx * halfW * 0.8; for (let k = 0; k < 4; k++) setTimeout(() => spawn(wx, true), k * 90);
  });

  // ---- camera choreography (scroll through the stage) ----
  const KF = [ // p, radius, angle, height, roll, lookY
    [0.00, 24, 0.00, 1.4, 0.00, 1.2], [0.20, 15, 0.85, -1.2, 0.12, -2.4], [0.38, 7.6, 2.0, -3.6, -0.2, -3.4], [0.52, 5.2, 2.9, -2.2, 0.26, -2.6],
    [0.74, 40, 4.7, 10, -0.1, 0.2], [1.00, 29, 6.283, 3.5, 0.0, 0.0]];
  const camAt = p => { let i = 0; while (i < KF.length - 2 && p > KF[i + 1][0]) i++; const a = KF[i], b = KF[i + 1], t = smoothstep(p, a[0], b[0]); return a.map((v, k) => lerp(v, b[k], t)); };
  let prog = 0, progS = 0;
  const readScroll = () => { const r = stage.getBoundingClientRect(), span = r.height - innerHeight; prog = span > 0 ? clamp(-r.top / span, 0, 1) : 0; };
  addEventListener('scroll', readScroll, { passive: true });
  const L1 = stage.querySelector('.st-l1'), L2 = stage.querySelector('.st-l2'), L3 = stage.querySelector('.st-l3'), hint = stage.querySelector('.st-hint'), cue = stage.querySelector('.scrolldown');
  const band = (p, a, b, f = 0.06) => smoothstep(p, a - f, a) * (1 - smoothstep(p, b, b + f));
  function overlays(p) {
    const o1 = 1 - smoothstep(p, 0.04, 0.17); L1.style.opacity = o1; L1.style.transform = p > 0.004 ? `scale(${1 + p * 2.2})` : ''; L1.style.filter = p > 0.004 ? `blur(${Math.min(p, 0.2) * 30}px)` : ''; L1.style.pointerEvents = o1 > 0.4 ? '' : 'none';
    const o2 = band(p, 0.26, 0.46); L2.style.opacity = o2; L2.style.transform = `translate(-50%,-50%) translateY(${(1 - o2) * 30}px) scale(${0.94 + o2 * 0.06})`;
    const o3 = band(p, 0.66, 0.95); L3.style.opacity = o3; L3.style.transform = `translate(-50%,-50%) translateY(${(1 - o3) * 30}px) scale(${0.94 + o3 * 0.06})`; L3.style.pointerEvents = o3 > 0.5 ? 'auto' : 'none';
    if (hint) hint.style.opacity = 1 - smoothstep(p, 0.02, 0.1); if (cue) cue.style.opacity = (1 - smoothstep(p, 0.02, 0.1)) * 0.6;
  }

  // ---- size ----
  const resize = () => { const w = sticky.clientWidth, h = sticky.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = camera.aspect < 0.8 ? 52 : 38; camera.updateProjectionMatrix(); layout(); };
  addEventListener('resize', resize, { passive: true });

  // ---- loop ----
  let clock = 0, last = performance.now(), visible = true, spawnAcc = 0, raf = 0, live = false;
  const kick = () => { if (live && !raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  new IntersectionObserver(es => { visible = es[0].isIntersecting; kick(); }).observe(sticky);
  document.addEventListener('visibilitychange', kick);
  const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), helix = new THREE.Vector3();
  function step(dt) {
    clock += dt;
    mx += (tmx - mx) * Math.min(1, dt * 4); my += (tmy - my) * Math.min(1, dt * 4);
    if (clock - lastMove > 0.5) compTarget = Math.max(0, compTarget - dt * 0.35);
    comp += (compTarget - comp) * Math.min(1, dt * 3);
    gap = 0.04 + 0.62 * (1 - comp);
    progS += (prog - progS) * Math.min(1, dt * 6);
    const form = smoothstep(progS, 0.5, 0.74);

    // build / swirl cycle
    if (phase === 'build') {
      spawnAcc += dt;
      const every = mobile ? 0.42 : 0.26;
      while (spawnAcc > every) { spawnAcc -= every; if (!spawn()) break; }
      const full = items.length >= MAX || cells.every(cl => cellHeight(cl) >= STACK_TOP);
      if (full && items.every(it => it.state === 'rest')) { phaseT += dt; if (phaseT > 3.6 && form < 0.05 && !reduce) swirl(); } else phaseT = 0;
    } else {
      phaseT += dt;
      if (phaseT > 3.2) { items.forEach(it => scene.remove(it.mesh)); items.length = 0; cells.forEach(cl => { cl.items.length = 0; }); phase = 'build'; phaseT = 0; spawnAcc = 0; }
    }

    const mWorldX = mx * halfW * 0.8;
    const pull = comp * 0.34;
    items.forEach((it, i) => {
      const cl = it.cell, homeX = lerp(cl.x, mWorldX * 0.25, pull), homeZ = cl.z * (1 - pull * 0.6);
      if (it.state === 'fall') {
        it.vy -= 24 * dt; it.pos.y += it.vy * dt;
        it.pos.x += (homeX - it.pos.x) * Math.min(1, dt * 3); it.pos.z += (homeZ - it.pos.z) * Math.min(1, dt * 3);
        tmpQ.setFromEuler(new THREE.Euler(it.spin.x * dt, it.spin.y * dt, it.spin.z * dt)); it.mesh.quaternion.multiply(tmpQ);
        const ty = targetY(it);
        if (it.pos.y <= ty) { it.pos.y = ty; if (it.vy < -3.2) { it.vy = -it.vy * 0.3; it.squash = Math.min(1, -it.vy / 6); it.spin.multiplyScalar(0.4); } else { it.state = 'rest'; it.vy = 0; } }
      } else if (it.state === 'rest') {
        const ty = targetY(it);
        it.pos.y += (ty - it.pos.y) * Math.min(1, dt * 7);
        it.pos.x += (homeX - it.pos.x) * Math.min(1, dt * 5); it.pos.z += (homeZ - it.pos.z) * Math.min(1, dt * 5);
        it.mesh.quaternion.slerp(it.restQ, Math.min(1, dt * 5));
        const near = Math.exp(-((it.pos.x - mWorldX) ** 2) / 3) * (clock - lastMove < 0.6 ? 1 : 0);
        it.hover += (near - it.hover) * Math.min(1, dt * 6);
      } else if (it.state === 'swirl') {
        const t = clamp((phaseT - it.sw.d) / 2.6, 0, 1), e = t * t * (3 - 2 * t);
        it.sw.a += dt * (1.5 + e * 6);
        const r = it.sw.r * (1 - e * 0.85) + e * 1.2;
        it.pos.set(Math.cos(it.sw.a) * r, lerp(it.sw.y, 14, e * e), Math.sin(it.sw.a) * r);
        tmpQ.setFromEuler(new THREE.Euler(dt * 3, dt * 5, 0)); it.mesh.quaternion.multiply(tmpQ);
        it.mesh.scale.setScalar(it.s * (1 - e));
      }
      it.squash = Math.max(0, it.squash - dt * 3.5);
      // spiral formation while scrolling through the zoom-out
      const n = Math.max(1, items.length - 1), u = i / n;
      const ang = u * Math.PI * 9 + clock * 0.35;
      helix.set(Math.cos(ang) * (2.2 + u * 9), -8 + u * 18 + Math.sin(clock + i) * 0.15, Math.sin(ang) * (2.2 + u * 9));
      tmpV.copy(it.pos).lerp(helix, form);
      tmpV.y += it.hover * 0.22 + Math.sin(clock * 2 + i) * 0.02 * it.hover;
      it.mesh.position.copy(tmpV);
      if (form > 0.01 && it.state !== 'swirl') { tmpQ.setFromEuler(new THREE.Euler(dt * form * 1.2, dt * form * 1.8, 0)); it.mesh.quaternion.multiply(tmpQ); }
      if (it.state !== 'swirl') { const sq = it.squash; it.mesh.scale.set(it.s * (1 + sq * 0.12), it.s * (1 - sq * 0.22), it.s * (1 + sq * 0.12)); }
    });

    // rain
    const top = 13, bot = -11;
    rain.forEach(r => {
      if (!reduce) r.sp.position.y -= r.speed * dt * (1 + comp * 0.8);
      if (r.sp.position.y < bot) { r.sp.position.y = top + Math.random() * 8; r.sp.position.x = (Math.random() * 2 - 1) * (halfW * 1.9 + 6); }
      r.sp.material.opacity = r.base * (0.65 + 0.35 * Math.sin(clock * 2 + r.tw)) * (0.6 + form * 0.6);
    });

    // camera
    const [, rad, a, cy, roll, ly] = camAt(progS);
    const par = clamp(rad / 24, 0.25, 1.4);
    camera.position.set(Math.sin(a) * rad + mx * 1.4 * par, cy - my * 0.9 * par, Math.cos(a) * rad);
    camera.lookAt(0, ly + (camera.aspect < 0.8 ? 3.6 * (1 - smoothstep(progS, 0, 0.2)) : 0), 0); camera.rotateZ(roll + mx * 0.03);
    bgU.t.value = clock; bgU.mx.value.set(mx, my);
    pA.position.set(mWorldX, -my * 6 + 1, 6); pB.position.set(Math.cos(clock * 0.4) * 12, 4 + Math.sin(clock * 0.3) * 3, Math.sin(clock * 0.4) * 12); pC.position.set(-Math.cos(clock * 0.27) * 10, -2, -Math.sin(clock * 0.27) * 10 + 2);
    pA.intensity = 45 + comp * 60;
    overlays(progS);
  }
  // adaptive quality: weak GPUs drop refraction, then resolution, so motion stays smooth
  let q = 0, fts = [];
  function adapt(dt) {
    if (q >= 2 || reduce) return;
    fts.push(dt); if (fts.length < 50) return;
    const med = fts.sort((a, b) => a - b)[25]; fts = [];
    if (med < 0.03) return;
    q++; stage.dataset.q = q;
    if (q === 1) mats.forEach(m => { m.transmission = 0; m.transparent = true; m.opacity = 0.86; m.needsUpdate = true; });
    renderer.setPixelRatio(q === 1 ? 1 : 0.75); renderer.setSize(sticky.clientWidth, sticky.clientHeight, false);
  }
  function tick(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    step(dt); renderer.render(scene, camera);
    if (dt > 0) adapt(dt);
    raf = requestAnimationFrame(tick);
  }

  resize(); readScroll();
  rain.forEach(r => r.sp.position.set((Math.random() * 2 - 1) * (halfW * 1.9 + 6), Math.random() * 24 - 11, r.sp.position.z));
  if (reduce) {   // a settled, still composition: no motion, no scroll choreography
    for (let i = 0; i < MAX; i++) { const it = spawn(); if (!it) break; }
    items.forEach(it => { it.state = 'rest'; it.pos.y = targetY(it); it.mesh.quaternion.copy(it.restQ); });
    step(0.016); renderer.render(scene, camera);
    addEventListener('resize', () => { step(0.016); renderer.render(scene, camera); });
    return;
  }
  stage.classList.add('gl-on');
  live = true; kick();
}
