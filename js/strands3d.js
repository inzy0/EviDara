/* The glowing-strand ring, shared by the hero story (Ring.jsx) and the closing planet (Orbit.jsx).
   Palette from the reference film: warm titanium strands on espresso, a champagne sheen, and green light that runs
   along the strands like the sensor light on a ring. All additive, one draw call per layer. */

// A thick ring woven from closed strands. Each strand winds round the tube a whole number of times so it closes on
// itself; two families wind opposite ways and cross like a weave. Every strand sits at its own depth in the tube.
export function makeStrands(THREE, { S = 300, P = 380, maj = 1.15, tube = .36, seed = 7 } = {}) {
  const pos = new Float32Array(S * P * 3), tAt = new Float32Array(S * P), sd = new Float32Array(S * P), idx = new Uint32Array(S * P * 2);
  let rnd = seed; const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  for (let s = 0, v = 0, e = 0; s < S; s++) {
    const turns = s % 2 ? 3 : -2, v0 = rand() * 6.2832, depth = tube * (.35 + .65 * Math.sqrt(rand())), q = rand(), wob = .02 + .03 * rand(), wf = 5 + Math.floor(rand() * 6);
    for (let p = 0; p < P; p++, v++) {
      const t = p / P, u = t * 6.2832, a = v0 + turns * u, r = depth * (1 + wob * Math.sin(wf * u + q * 6.28)), rr = maj + r * Math.cos(a);
      pos[v * 3] = rr * Math.cos(u); pos[v * 3 + 1] = rr * Math.sin(u); pos[v * 3 + 2] = r * Math.sin(a);
      tAt[v] = t; sd[v] = q;
      idx[e++] = v; idx[e++] = s * P + ((p + 1) % P);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aT', new THREE.BufferAttribute(tAt, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  // uHit/uHitAmt: where the pointer or finger touches the ring (local space) and how strongly; uPulse/uPulseT: a tap's
  // ripple origin and its age in seconds (large = no ripple). Defaults leave the ring untouched (the closing planet).
  const uni = { uTime: { value: 0 }, uReveal: { value: 2 }, uGain: { value: 1 }, uHit: { value: new THREE.Vector3(9, 9, 9) }, uHitAmt: { value: 0 }, uPulse: { value: new THREE.Vector3(9, 9, 9) }, uPulseT: { value: 9 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float aT; attribute float aSeed; uniform vec3 uHit; uniform float uHitAmt; uniform vec3 uPulse; uniform float uPulseT;
      varying float vT; varying float vSeed; varying float vDepth; varying float vAng; varying float vNear; varying float vWave;
      void main(){ vT = aT; vSeed = aSeed; vAng = atan(position.y, position.x);
        vec3 p = position, nrm = normalize(p - vec3(normalize(p.xy) * ${maj.toFixed(3)}, 0.));   // away from the tube's core
        float d = distance(p, uHit); vNear = exp(-d * d * 7.) * uHitAmt;                    // strands near the pointer lift and glow
        float w = uPulseT * 1.9, dp = distance(p, uPulse);                                   // a tap ripple spreading out
        vWave = exp(-pow((dp - w) * 7., 2.)) * clamp(1. - uPulseT / 1.6, 0., 1.);
        p += nrm * (vNear * (.10 + .05 * aSeed) + vWave * .09);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); vDepth = clamp((-mv.z - 8.4) / 3.2, 0.0, 1.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; uniform float uReveal; uniform float uGain; varying float vT; varying float vSeed; varying float vDepth; varying float vAng; varying float vNear; varying float vWave;
      void main(){
        float k = vT * .82 + vSeed * .18;                                   // where this point falls in the trace-in
        if (k > uReveal) discard;
        float head = smoothstep(.07, 0., uReveal - k) * step(uReveal, 1.05);
        float p1 = fract(vT * 4. - uTime * (.06 + .09 * vSeed) + vSeed * 9.);   // fast green runners
        float p2 = fract(vT * 2. + uTime * (.03 + .05 * vSeed) + vSeed * 5.);   // slower ones the other way
        float run = smoothstep(0., .012, p1) * pow(1. - p1, 24.);
        float run2 = smoothstep(0., .02, p2) * pow(1. - p2, 12.) * .6;
        float shine = pow(.5 + .5 * cos(vAng - uTime * .7), 28.);           // a sheen sweeping round the ring
        vec3 titanium = vec3(.42, .36, .30), champagne = vec3(1., .86, .66), led = vec3(.30, .95, .55);
        vec3 col = titanium * (.46 + .22 * sin(vAng * 3. + vSeed * 6.)) + champagne * shine * .8 + led * (run * 2.4 + run2 * 1.1) + vec3(1.) * (head * 1.1 + run * run * 1.2)
          + led * vNear * (.9 + 1.6 * run + .5 * sin(uTime * 6. + vSeed * 30.)) + champagne * vWave * 1.5;
        gl_FragColor = vec4(col * mix(1., .35, vDepth) * uGain, 1.);
      }`,
  });
  const mesh = new THREE.LineSegments(geo, mat);
  return { mesh, uni, dispose() { geo.dispose(); mat.dispose(); } };
}

// Sparks drifting along the ring's surface: champagne and green, twinkling.
export function makeSparks(THREE, { N = 700, maj = 1.15, tube = .36, seed = 11, px = 1 } = {}) {
  const a = new Float32Array(N * 4), pos = new Float32Array(N * 3);
  let rnd = seed; const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < N; i++) a.set([rand() * 6.2832, rand() * 6.2832, .55 + .65 * rand(), rand()], i * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aP', new THREE.BufferAttribute(a, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), maj + tube * 2);
  const uni = { uTime: { value: 0 }, uGain: { value: 1 }, uPx: { value: px } };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 aP; uniform float uTime; uniform float uPx; varying float vS; varying float vTw;
      void main(){ float u = aP.x + uTime * (.05 + .12 * aP.w), v = aP.y + uTime * (.4 + .6 * aP.w) * (aP.w > .5 ? 1. : -1.);
        float r = ${tube.toFixed(3)} * aP.z, rr = ${maj.toFixed(3)} + r * cos(v);
        vec4 mv = modelViewMatrix * vec4(rr * cos(u), rr * sin(u), r * sin(v), 1.);
        vS = aP.w; vTw = .55 + .45 * sin(uTime * 3. + aP.w * 40.);
        gl_PointSize = (2. + 5. * aP.w) * uPx * (10. / -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uGain; varying float vS; varying float vTw;
      void main(){ float d = length(gl_PointCoord - .5); float f = smoothstep(.5, 0., d); f *= f;
        vec3 col = mix(vec3(1., .84, .62), vec3(.35, 1., .6), step(.62, vS));
        gl_FragColor = vec4(col * f * vTw * uGain * .9, 1.); }`,
  });
  return { mesh: new THREE.Points(geo, mat), uni, dispose() { geo.dispose(); mat.dispose(); } };
}

// A soft warm halo behind an object (a sprite, so it always faces the camera).
export function makeHalo(THREE, { size = 5.5, color = '224,168,106', alpha = .38 } = {}) {
  const c = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(256, 256); c.width = c.height = 256;   // OffscreenCanvas when running in a worker
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, `rgba(${color},${alpha})`); gr.addColorStop(.45, `rgba(${color},${alpha * .35})`); gr.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const sp = new THREE.Sprite(mat); sp.scale.setScalar(size);
  return { mesh: sp, mat, dispose() { tex.dispose(); mat.dispose(); } };
}
