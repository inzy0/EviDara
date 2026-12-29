// Evidence Atlas: the drawing half (no page/DOM access). It runs in a worker on an OffscreenCanvas
// (js/atlas-worker.js) or, where that is not possible, on the page (js/atlas3d.js). The page owns the data, the
// overlay UI and live polling; it sends layout, heights, lens, band, focus, links and pointer input here, and this
// side answers with hover and tap picks, the tooltip's screen position and the lens value while it eases.
//   createAtlasScene(THREE, canvas, init, post) -> { handle(msg) }
import { makeFX, makeEnv, makeBeads } from './fx3d.js';

const ACCENT = [0.91, 0.341, 0.231];               // #E8573B, Evidara coral
const IVORY = [0.93, 0.91, 0.87];
const R = 1, H = 0.62;                             // globe radius; spikes add up to H
const raf = typeof requestAnimationFrame === 'function' ? f => requestAnimationFrame(f) : f => setTimeout(() => f(performance.now()), 16);
const caf = typeof cancelAnimationFrame === 'function' ? id => cancelAnimationFrame(id) : id => clearTimeout(id);

export function createAtlasScene(THREE, canvas, init, post) {
  const o = init.opts;
  const hexVec = hx => { const n = parseInt(String(hx).replace('#', ''), 16); return new THREE.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !o.mobile, alpha: true, powerPreference: 'high-performance' });
  renderer.debug.checkShaderErrors = false;   // the check waits for each shader to finish compiling: a freeze
  renderer.setPixelRatio(o.dpr);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const CAP = init.cap;
  const dir = init.dir;                                            // Float32Array CAP*3, filled by the page
  const hW = new Float32Array(CAP), hI = new Float32Array(CAP), share = new Float32Array(CAP), grp = new Float32Array(CAP), idx = new Float32Array(CAP), pulse = new Float32Array(CAP);
  let wv = new Float32Array(CAP), N = 0, wMax = 1;
  const bandMid = init.bandMid.map(([x, y, z]) => new THREE.Vector3(x, y, z));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50); camera.position.set(0, 0, 5.4);
  const globe = new THREE.Group(); scene.add(globe);
  const fxOK = o.cinema !== false && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
  const fx = fxOK ? makeFX(THREE, renderer, { small: o.mobile }) : null;
  let env = null, beads = null;
  const lightW = new THREE.Vector3(-0.4, 0.5, -3);
  if (fx) {
    fx.bloom = 0.6; scene.add(fx.floor);
    env = makeEnv(THREE, renderer);
    beads = makeBeads(THREE, { N: o.mobile ? 70 : 150, glow: o.mobile ? 26 : 54, maj: 1.15, tube: 0.14, env, seed: 11, size: 0.38, green: false });
    beads.mesh.scale.setScalar(1.3); beads.mesh.rotation.set(1.05, 0.22, 0); scene.add(beads.mesh);
  }
  globe.quaternion.setFromEuler(new THREE.Euler(0.35, -0.6, 0));

  let reduce = !!o.reduce, paused = !!o.paused;
  const uni = { uMix: { value: 0 }, uSel: { value: -1 }, uFocus: { value: -1 }, uGrow: { value: reduce ? 1 : 0 }, uPx: { value: 1 }, uTime: { value: 0 }, uAcc: { value: new THREE.Vector3(...ACCENT) }, uIvo: { value: new THREE.Vector3(...IVORY) }, uGreen: { value: new THREE.Vector3(0.29, 0.87, 0.5) } };
  const shared = `
    uniform float uMix, uSel, uFocus, uGrow, uPx, uTime; uniform vec3 uAcc, uIvo, uGreen;
    attribute float aHW, aHI, aShare, aGroup, aIdx;
    float heightNow(){ return mix(aHW, aHI, uMix); }
    vec3 tone(float h){
      vec3 base = uIvo * (0.32 + 0.68 * h);
      float hot = step(2.0, aShare) * smoothstep(0.25, 0.75, uMix);
      return mix(base, uAcc, hot * (0.55 + 0.45 * h));
    }
    float dimmed(){ return (uSel >= 0.0 && abs(aGroup - uSel) > 0.5) ? 1.0 : 0.0; }`;

  // occluder: a sphere in the page colour hides the far side so the globe reads as solid
  const occ = new THREE.Mesh(new THREE.SphereGeometry(R * 0.995, 64, 48), new THREE.ShaderMaterial({
    uniforms: { uCol: { value: hexVec(o.globe || '#1c1a18') } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uCol; varying vec3 vN; varying vec3 vV; void main(){ float rim = pow(1.0 - max(dot(vN, vV), 0.0), 3.0); gl_FragColor = vec4(uCol + vec3(0.07, 0.065, 0.06) * rim, 1.0); }'
  }));
  globe.add(occ);
  // band hairlines (positions computed by the page)
  { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(init.hair, 3));
    globe.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xefe9de, transparent: true, opacity: 0.07, depthWrite: false }))); }

  // stems: a thin line from the surface to each point, for headings with real volume (rebuilt when counts change)
  const stemMat = new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false,
    vertexShader: shared + `attribute float aTip; varying vec4 vC;
      void main(){ float h = heightNow(); vec3 p = position * (${R.toFixed(2)} + aTip * h * ${H.toFixed(2)} * uGrow);
        vC = vec4(tone(h), (0.10 + 0.32 * aTip) * (1.0 - 0.85 * dimmed()) * (0.4 + 0.6 * h));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor = vC; }' });
  let stems = null;
  function buildStems() {
    if (stems) { globe.remove(stems); stems.geometry.dispose(); }
    const cut = Math.max(20, wMax * 0.0015);
    const keep = []; for (let k = 0; k < N; k++) if (wv[k] >= cut) keep.push(k);
    const pos = new Float32Array(keep.length * 6), tip = new Float32Array(keep.length * 2); const a = () => new Float32Array(keep.length * 2);
    const aHW = a(), aHI = a(), aSh = a(), aG = a(), aIx = a();
    keep.forEach((k, j) => { for (let e = 0; e < 2; e++) { const q = j * 2 + e; pos.set([dir[k * 3], dir[k * 3 + 1], dir[k * 3 + 2]], q * 3); tip[q] = e; aHW[q] = hW[k]; aHI[q] = hI[k]; aSh[q] = share[k]; aG[q] = grp[k]; aIx[q] = k; } });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aTip', new THREE.BufferAttribute(tip, 1));
    g.setAttribute('aHW', new THREE.BufferAttribute(aHW, 1)); g.setAttribute('aHI', new THREE.BufferAttribute(aHI, 1)); g.setAttribute('aShare', new THREE.BufferAttribute(aSh, 1)); g.setAttribute('aGroup', new THREE.BufferAttribute(aG, 1)); g.setAttribute('aIdx', new THREE.BufferAttribute(aIx, 1));
    stems = new THREE.LineSegments(g, stemMat); globe.add(stems);
  }

  // points: one per heading. aPulse = when its count last changed (seconds on uTime): it flares green, then settles.
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(dir, 3));
  [['aHW', hW], ['aHI', hI], ['aShare', share], ['aGroup', grp], ['aIdx', idx], ['aPulse', pulse]].forEach(([n, v]) => pg.setAttribute(n, new THREE.BufferAttribute(v, 1)));
  pg.setDrawRange(0, 0);
  pg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R + H + 0.1);
  const points = new THREE.Points(pg, new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false,
    vertexShader: shared + `attribute float aPulse; varying vec4 vC;
      void main(){ float h = heightNow(); vec3 p = position * (${R.toFixed(2)} + h * ${H.toFixed(2)} * uGrow);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float f = abs(aIdx - uFocus) < 0.5 ? 1.0 : 0.0;
        float d = dimmed();
        float pz = aPulse > 0.0 ? exp(-max(uTime - aPulse, 0.0) * 0.8) : 0.0;
        vec3 c = mix(tone(h) * (1.0 - 0.6 * d), vec3(1.0), f);
        vC = vec4(mix(c, uGreen, pz * 0.85), max(mix((0.35 + 0.65 * h) * (1.0 - 0.8 * d), 1.0, f), pz));
        gl_PointSize = uPx * (1.6 + 4.2 * h + 7.0 * f + 6.0 * pz) * (5.4 / -mv.z);
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: 'varying vec4 vC; void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q); float a = smoothstep(0.5, 0.36, r); if (a <= 0.0) discard; gl_FragColor = vec4(vC.rgb, vC.a * a); }' }));
  globe.add(points);
  const touch = () => { for (const n of ['position', 'aHW', 'aHI', 'aShare', 'aGroup', 'aIdx', 'aPulse']) pg.getAttribute(n).needsUpdate = true; pg.setDrawRange(0, N); };

  // links: arcs from the picked heading to the headings most often indexed with it
  const linkMat = new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float uTime; attribute float aT, aW; varying float vT, vW; void main(){ vT = aT; vW = aW; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime; uniform vec3 uAcc, uGreen; varying float vT, vW;
      void main(){ float run = pow(0.5 + 0.5 * sin(vT * 18.0 - uTime * 3.0), 6.0);
        gl_FragColor = vec4(mix(uAcc, uGreen, run * 0.7), (0.22 + 0.5 * vW) * (0.55 + 0.45 * run) * smoothstep(0.0, 0.08, vT) * smoothstep(1.0, 0.92, vT)); }` });
  let linkObj = null, linkFor = -1, linkList = [], linkMix = -1;
  const posOf = (k, out = new THREE.Vector3()) => { const h = hW[k] + (hI[k] - hW[k]) * uni.uMix.value; return out.set(dir[k * 3], dir[k * 3 + 1], dir[k * 3 + 2]).multiplyScalar(R + h * H * uni.uGrow.value); };
  function drawLinks() {
    if (linkObj) { globe.remove(linkObj); linkObj.geometry.dispose(); linkObj = null; }
    if (linkFor < 0 || !linkList.length) return;
    const SEG = 40, pos = [], aT = [], aW = [], A = new THREE.Vector3(), B = new THREE.Vector3(), P = new THREE.Vector3();
    const wMaxL = Math.max(...linkList.map(l => Math.log10(1 + l.n)));
    for (const l of linkList) {
      posOf(linkFor, A); posOf(l.k, B);
      const ra = A.length(), rb = B.length(), an = A.clone().normalize(), bn = B.clone().normalize(), ang = an.angleTo(bn);
      const w = wMaxL ? Math.log10(1 + l.n) / wMaxL : 1;
      let prev = null;
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG;
        P.copy(an).lerp(bn, t); if (P.lengthSq() < 1e-6) P.set(0, 1, 0); P.normalize().multiplyScalar(ra + (rb - ra) * t + Math.sin(Math.PI * t) * (0.12 + 0.35 * ang / Math.PI));
        if (prev) { pos.push(prev.x, prev.y, prev.z, P.x, P.y, P.z); aT.push((s - 1) / SEG, t); aW.push(w, w); }
        prev = P.clone();
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1)); g.setAttribute('aW', new THREE.Float32BufferAttribute(aW, 1));
    linkObj = new THREE.LineSegments(g, linkMat); globe.add(linkObj);
  }

  // ---------- state ----------
  let mixTarget = 0, focus = -1, pinned = false, visible = true, hidden = false, id = 0, last = performance.now(), idleAt = 0, lastPulse = -1e9, faceQ = null, dead = false;
  let W = 1, Hh = 1, warmed = false, lastTip = '', mixSent = -1;
  const autoY = o.spin ?? 0.05, autoX = autoY * (o.tilt ?? 0), resumeMs = o.resumeMs ?? 4000;
  const t0 = performance.now();
  const qa = new THREE.Quaternion(), ax = new THREE.Vector3(), vel = new THREE.Vector2();
  function turn(dx, dy) { qa.setFromAxisAngle(ax.set(0, 1, 0), dx); globe.quaternion.premultiply(qa); qa.setFromAxisAngle(ax.set(1, 0, 0), dy); globe.quaternion.premultiply(qa); }
  const faceDir = d => { faceQ = new THREE.Quaternion().setFromUnitVectors(d.clone().normalize(), new THREE.Vector3(0.18, 0.12, 1).normalize()); idleAt = performance.now(); kick(); };
  const tmp = new THREE.Vector3();
  function nearest(mx, my) {
    globe.updateMatrixWorld();
    let best = -1, bd = (o.mobile ? 22 : 14) ** 2;
    for (let k = 0; k < N; k++) {
      posOf(k, tmp).applyMatrix4(globe.matrixWorld);
      if (tmp.z < 0.05) continue;                                     // far side
      tmp.project(camera);
      const x = (tmp.x + 1) / 2 * W, y = (1 - tmp.y) / 2 * Hh, d = (x - mx) ** 2 + (y - my) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    if (best >= 0 && uni.uSel.value >= 0 && grp[best] !== uni.uSel.value) return -1;
    return best;
  }
  const v3 = new THREE.Vector3(), camDir = new THREE.Vector3();
  function tipPos() {
    if (focus < 0) return;
    globe.updateMatrixWorld();
    const p = posOf(focus, v3).applyMatrix4(globe.matrixWorld);
    camDir.copy(camera.position).sub(p);
    const front = p.clone().normalize().dot(camDir.normalize()) > -0.05;
    p.project(camera);
    const x = Math.round((p.x + 1) / 2 * W), y = Math.round((1 - p.y) / 2 * Hh), sig = x + ',' + y + ',' + front;
    if (sig !== lastTip) { lastTip = sig; post({ t: 'tip', x, y, front }); }
  }

  let beadT = 0;
  function frame(now) {
    id = 0; if (dead) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    uni.uTime.value = (now - t0) / 1000;
    let busy = false;
    if (uni.uGrow.value < 1) { const g = Math.min(1, (now - t0) / 1400); uni.uGrow.value = 1 - Math.pow(1 - g, 3); busy = true; }
    if (Math.abs(uni.uMix.value - mixTarget) > 0.001) { uni.uMix.value += (mixTarget - uni.uMix.value) * Math.min(1, dt * 3.2); busy = true; } else uni.uMix.value = mixTarget;
    if (Math.abs(uni.uMix.value - mixSent) > 0.004 || (uni.uMix.value === mixTarget && mixSent !== mixTarget)) { mixSent = uni.uMix.value; post({ t: 'mix', v: mixSent }); }
    if (faceQ) { globe.quaternion.slerp(faceQ, Math.min(1, dt * 3)); if (globe.quaternion.angleTo(faceQ) < 0.002) faceQ = null; busy = true; }
    else if (!drag && (Math.abs(vel.x) + Math.abs(vel.y)) > 0.0004) { turn(vel.x, vel.y); vel.multiplyScalar(0.92); busy = true; }
    // Keep the loop alive through the resume wait, so the globe never freezes after a hover or band pick.
    else if (!drag && !paused && !pinned) { if (now - idleAt > resumeMs) { const k = reduce ? 0.4 : 1; turn(autoY * dt * k, autoX * dt * k); } busy = true; }
    if (linkObj && (linkMix !== uni.uMix.value || uni.uGrow.value < 1)) { linkMix = uni.uMix.value; drawLinks(); }
    if (linkObj && !reduce) busy = true;
    if (uni.uTime.value - lastPulse < 5) busy = true;
    if (fx) {
      if (!paused) { beadT += dt * (reduce ? 0.4 : 1); busy = true; }
      beads.update(beadT);
      fx.render(scene, camera, { light: lightW, sun: 0.18, rays: 0.38, floorAmt: 0.75, floorY: -(R + H) - 0.3, floorX: 0, time: uni.uTime.value });
    } else renderer.render(scene, camera);
    if (focus >= 0) tipPos();
    if (visible && !hidden && (busy || drag)) id = raf(frame);
  }
  function kick() { if (warmed && !id && visible && !hidden && !dead) { last = performance.now(); id = raf(frame); } }

  // ---------- input from the page (canvas-relative CSS pixels) ----------
  let drag = null, hoverT = 0, hoverSent = -2;
  function hover(x, y) { const now = performance.now(); if (now - hoverT < 30) return; hoverT = now; const k = nearest(x, y); if (k !== hoverSent) { hoverSent = k; post({ t: 'hover', k }); } }

  function resize(m) {
    W = m.w; Hh = m.h; renderer.setSize(W, Hh, false);
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), shift = Math.round(m.reserve / 2);
    const fitR = m.bandsOn ? Math.max(120, Math.min((W - m.reserve) / 2, Hh / 2 - 48)) : 0;
    camera.aspect = W / Hh; camera.position.z = W / Hh < 0.9 ? 6.8 : m.bandsOn ? Math.max(5.4, (Hh / 2) * (R + H * 0.7) / (fitR * tan)) : 5.4;
    if (shift) camera.setViewOffset(W, Hh, shift, 0, W, Hh); else camera.clearViewOffset();
    camera.updateProjectionMatrix(); uni.uPx.value = renderer.getPixelRatio() * Math.min(1.25, Math.max(0.75, Math.min(W, Hh) / 640)); kick();
  }

  function handle(m) {
    switch (m.t) {
      case 'data': {
        N = m.N; wMax = m.wMax; wv = m.w; hW.set(m.hW); hI.set(m.hI); share.set(m.share); grp.set(m.grp);
        for (let k = 0; k < N; k++) idx[k] = k;
        if (m.dir) dir.set(m.dir);
        const now = uni.uTime.value; for (const k of m.changed || []) pulse[k] = now; if ((m.changed || []).length) lastPulse = now;
        touch(); buildStems(); if (linkObj) drawLinks(); kick(); break;
      }
      case 'size': resize(m); break;
      case 'mix': mixTarget = m.v; if (m.snap) uni.uMix.value = m.v; kick(); break;
      case 'sel': uni.uSel.value = m.g; if (m.g >= 0) faceDir(bandMid[m.g]); kick(); break;
      case 'focus': focus = m.k; pinned = !!m.pinned; uni.uFocus.value = m.k; hoverSent = m.k; lastTip = ''; if (m.k < 0) { linkFor = -1; linkList = []; drawLinks(); } kick(); break;
      case 'face': faceDir(new THREE.Vector3(dir[m.k * 3], dir[m.k * 3 + 1], dir[m.k * 3 + 2])); break;
      case 'links': linkFor = m.k; linkList = m.list || []; drawLinks(); kick(); break;
      case 'motion': paused = !!m.paused; reduce = !!m.reduce; idleAt = 0; kick(); break;
      case 'vis': visible = m.visible; hidden = m.hidden; kick(); break;
      case 'pdown': drag = { x: m.x, y: m.y, moved: 0 }; faceQ = null; idleAt = performance.now(); kick(); break;
      case 'pmove':
        if (drag) {
          const dx = m.x - drag.x, dy = m.y - drag.y; drag.x = m.x; drag.y = m.y; drag.moved += Math.abs(dx) + Math.abs(dy);
          turn(dx * 0.006, dy * 0.006); vel.set(dx * 0.006, dy * 0.006); idleAt = performance.now(); kick();
          if (m.mouse !== true) break;
        }
        if (pinned && !drag) break;
        hover(m.x, m.y); break;
      case 'pup': { if (!drag) break; const tap = drag.moved < 6; drag = null; if (tap) post({ t: 'tap', k: nearest(m.x, m.y) }); break; }
      case 'pcancel': drag = null; break;
      case 'key': { const s = 0.12; if (m.key === 'ArrowLeft') turn(-s, 0); else if (m.key === 'ArrowRight') turn(s, 0); else if (m.key === 'ArrowUp') turn(0, -s); else if (m.key === 'ArrowDown') turn(0, s); vel.set(0, 0); faceQ = null; idleAt = performance.now(); kick(); break; }
      case 'stop': dead = true; caf(id); fx?.dispose(); beads?.dispose(); env?.dispose?.(); renderer.dispose(); break;
    }
  }
  // First frame only once the shaders are compiled in the background (no freeze while the GPU driver builds them).
  const go = () => { warmed = true; post({ t: 'ready' }); kick(); };
  if (fx?.warm) fx.warm(scene, camera).then(go, go); else if (renderer.compileAsync) renderer.compileAsync(scene, camera).then(go, go); else go();
  return { handle };
}
