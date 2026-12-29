/* Cinematic rendering for the home page's 3D scenes (the evidence ring and the closing planet), on core three.js only:
   no add-ons and nothing new downloaded, so the page's Content-Security-Policy stays as it is.

     scene ─► HDR buffer (half float, MSAA) ─┬─► emissive bloom: soft-knee bright pass + dual-filter mip chain
                                            ├─► volumetric light: screen-space radial scattering from a light behind
                                            └─► grade: ACES-style curve, split-tone, saturation, vignette, dither ─► canvas
     planar reflection: the scene drawn again from a camera mirrored in the floor plane, sampled by a floor with
     procedural PBR maps (normal, roughness, albedo), blurred by roughness through the mip chain and weighted by Fresnel.
     instancing: polished metal beads and emissive beads, placed procedurally round a torus, one draw call per kind.

   The canvas stays transparent, so the CSS backgrounds behind each scene still show: light comes out premultiplied.
   A frame-time governor sheds reflection, then rays, then resolution if a GPU can't hold ~45 fps. */

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

export function makeFX(THREE, R, { small = false, reflect = !small, rays = true, levels = small ? 4 : 5 } = {}) {
  const HF = THREE.HalfFloatType, LIN = THREE.LinearFilter;
  const rt = (o = {}) => new THREE.WebGLRenderTarget(1, 1, { type: HF, minFilter: LIN, magFilter: LIN, depthBuffer: false, ...o });
  const sceneRT = rt({ depthBuffer: true, samples: small ? 0 : 4 });
  const down = Array.from({ length: levels }, () => rt()), up = Array.from({ length: levels }, () => rt()), raysRT = rt();
  const reflRT = rt({ depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });

  // one full-screen triangle
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
  const quad = new THREE.Mesh(tri); quad.frustumCulled = false;
  const fs = new THREE.Scene(); fs.add(quad); const ocam = new THREE.Camera();
  const mats = [];
  const mat = (frag, uniforms) => { const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending }); mats.push(m); return m; };
  const pass = (m, target) => { quad.material = m; R.setRenderTarget(target); R.render(fs, ocam); };

  const mPre = mat(`uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThresh, uKnee; varying vec2 vUv;
    void main(){ vec2 h = uTexel * .5;
      vec3 s = (texture2D(tSrc, vUv + vec2(-h.x, -h.y)).rgb + texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb + texture2D(tSrc, vUv + vec2(-h.x, h.y)).rgb + texture2D(tSrc, vUv + h).rgb) * .25;
      float br = max(s.r, max(s.g, s.b)), rq = clamp(br - uThresh + uKnee, 0., 2. * uKnee); rq = rq * rq / (4. * uKnee + 1e-4);
      gl_FragColor = vec4(s * max(rq, br - uThresh) / max(br, 1e-4), 1.); }`,
  { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThresh: { value: .62 }, uKnee: { value: .35 } });
  const mDown = mat(`uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
    void main(){ vec2 h = uTexel * .5; vec3 s = texture2D(tSrc, vUv).rgb * 4. + texture2D(tSrc, vUv - h).rgb + texture2D(tSrc, vUv + h).rgb
      + texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb + texture2D(tSrc, vUv - vec2(h.x, -h.y)).rgb; gl_FragColor = vec4(s / 8., 1.); }`,
  { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const mUp = mat(`uniform sampler2D tSrc; uniform sampler2D tAdd; uniform vec2 uTexel; varying vec2 vUv;
    void main(){ vec2 h = uTexel * .5;
      vec3 s = texture2D(tSrc, vUv + vec2(-h.x * 2., 0.)).rgb + texture2D(tSrc, vUv + vec2(-h.x, h.y)).rgb * 2. + texture2D(tSrc, vUv + vec2(0., h.y * 2.)).rgb
        + texture2D(tSrc, vUv + h).rgb * 2. + texture2D(tSrc, vUv + vec2(h.x * 2., 0.)).rgb + texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb * 2.
        + texture2D(tSrc, vUv + vec2(0., -h.y * 2.)).rgb + texture2D(tSrc, vUv - h).rgb * 2.;
      gl_FragColor = vec4(s / 12. + texture2D(tAdd, vUv).rgb, 1.); }`,
  { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const RS = small ? 28 : 44;
  const mRays = mat(`uniform sampler2D tSrc; uniform vec2 uLight; uniform float uAspect, uSun, uDensity, uDecay, uWeight; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){ vec2 d = (vUv - uLight) * uDensity / ${RS}.; vec2 uv = vUv - d * hash(vUv * 917.); float il = 1.; vec3 acc = vec3(0.);
      for (int i = 0; i < ${RS}; i++) { uv -= d; vec2 q = (uv - uLight) * vec2(uAspect, 1.);
        vec3 s = texture2D(tSrc, uv).rgb + vec3(1., .78, .55) * uSun * exp(-dot(q, q) * 60.);
        acc += s * il * uWeight; il *= uDecay; }
      gl_FragColor = vec4(acc, 1.); }`,
  { tSrc: { value: null }, uLight: { value: new THREE.Vector2(.5, .5) }, uAspect: { value: 1 }, uSun: { value: .3 }, uDensity: { value: .82 }, uDecay: { value: .955 }, uWeight: { value: .085 } });
  const mOut = mat(`uniform sampler2D tScene, tBloom, tRays; uniform float uBloom, uRays, uExposure, uSat, uTime, uVig; uniform vec2 uRes; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
    void main(){ vec4 sc = texture2D(tScene, vUv);
      vec3 c = (sc.rgb + texture2D(tBloom, vUv).rgb * uBloom + texture2D(tRays, vUv).rgb * uRays) * uExposure;
      c = aces(c);                                                                 // filmic roll-off: highlights don't clip
      float l = dot(c, vec3(.2126, .7152, .0722));
      c *= mix(vec3(.93, 1., 1.05), vec3(1.), smoothstep(0., .32, l));             // split-tone: a cool breath in the shadows
      c *= mix(vec3(1.), vec3(1.06, 1., .9), smoothstep(.42, 1., l) * .7);         // warm champagne highlights
      c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, uSat);
      vec2 v = (vUv - .5) * vec2(uRes.x / uRes.y, 1.); c *= mix(1. - uVig, 1., smoothstep(1.05, .3, length(v)));
      c += (hash(vUv * uRes + uTime) - .5) / 255.;                                // dither: no banding in the glow
      c = max(c, 0.); gl_FragColor = vec4(c, clamp(max(sc.a, max(c.r, max(c.g, c.b))), 0., 1.)); }`,
  { tScene: { value: sceneRT.texture }, tBloom: { value: null }, tRays: { value: raysRT.texture }, uBloom: { value: .9 }, uRays: { value: .55 }, uExposure: { value: 1.05 }, uSat: { value: 1.08 }, uTime: { value: 0 }, uVig: { value: .22 }, uRes: { value: new THREE.Vector2(1, 1) } });

  // ---------- planar reflection floor with procedural PBR maps ----------
  const pbr = makePBRTexture(THREE);
  const texMat = new THREE.Matrix4(), mirror = new THREE.Matrix4(), bias = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);
  const vcam = new THREE.PerspectiveCamera(); vcam.matrixAutoUpdate = false; vcam.matrixWorldAutoUpdate = false;
  const floorU = { tRefl: { value: reflRT.texture }, tPbr: { value: pbr }, uTexMat: { value: texMat }, uAmt: { value: 0 }, uC: { value: new THREE.Vector2() }, uTime: { value: 0 } };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 9), new THREE.ShaderMaterial({
    uniforms: floorU, transparent: true, depthWrite: false,
    vertexShader: `uniform mat4 uTexMat; varying vec2 vUv; varying vec4 vRef; varying vec3 vW;
      void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vRef = uTexMat * w; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D tRefl, tPbr; uniform float uAmt; uniform vec2 uC; varying vec2 vUv; varying vec4 vRef; varying vec3 vW;
      void main(){
        vec4 m = texture2D(tPbr, vUv * vec2(6., 3.));                        // r,g: normal xy · b: roughness · a: albedo
        vec2 nxy = (m.rg * 2. - 1.) * .45; vec3 N = normalize(vec3(nxy.x, 1., nxy.y));
        float rough = mix(.06, .5, m.b);
        vec3 V = normalize(cameraPosition - vW); float F = .04 + .96 * pow(1. - max(dot(N, V), 0.), 5.);   // Schlick Fresnel
        vec2 ruv = vRef.xy / vRef.w + nxy * .035;
        vec3 refl = texture2D(tRefl, ruv, rough * 6.).rgb * (1. - rough * .55);
        vec2 dc = vW.xz - uC; float pool = exp(-dot(dc, dc) * .28);         // the ring's light pooled on the stone
        vec3 base = vec3(.032, .024, .018) * (.65 + .7 * m.a) * (.5 + pool * 1.6);
        vec3 col = base + refl * mix(.25, 1., F) + vec3(.9, .62, .38) * pool * .035;
        float e = smoothstep(0., .3, vUv.x) * smoothstep(1., .7, vUv.x) * smoothstep(0., .45, vUv.y) * smoothstep(1., .55, vUv.y);
        float a = e * uAmt * (.55 + .45 * pool);
        gl_FragColor = vec4(col, a); }`,
  }));
  floor.rotation.x = -Math.PI / 2; floor.renderOrder = -1; floor.visible = false;

  let W = 0, H = 0, level = 0, ema = 16, slow = 0, lastT = 0;
  const lightV = new THREE.Vector3();
  function setSize() {
    const s = R.getDrawingBufferSize(new THREE.Vector2()); if (s.x === W && s.y === H) return; W = s.x; H = s.y;
    sceneRT.setSize(W, H); reflRT.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
    for (let i = 0; i < levels; i++) { const w = Math.max(1, W >> (i + 1)), h = Math.max(1, H >> (i + 1)); down[i].setSize(w, h); up[i].setSize(w, h); }
    raysRT.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2)); mOut.uniforms.uRes.value.set(W, H);
  }
  // opts: light (world Vector3 behind the subject), sun (0..1), floorY, floorX, floorAmt (0..1), time (s)
  function render(scene, camera, o = {}) {
    setSize();
    const now = performance.now();                                         // governor
    if (lastT) { ema += (Math.min(100, now - lastT) - ema) * .05; if (ema > 22) { if (++slow > 90 && level < 3) { level++; slow = 0; ema = 16; if (level === 3) { R.setPixelRatio(1); setSize(); } } } else slow = Math.max(0, slow - 1); }
    lastT = now;
    R.setClearColor(0x000000, 0);
    const useRefl = reflect && level < 1 && (o.floorAmt || 0) > .01;
    floor.visible = useRefl;
    if (useRefl) {
      const y = o.floorY ?? -2;
      floor.position.set(o.floorX ?? 0, y, 0); floorU.uAmt.value = o.floorAmt; floorU.uC.value.set(o.floorX ?? 0, 0);
      mirror.set(1, 0, 0, 0, 0, -1, 0, 2 * y, 0, 0, 1, 0, 0, 0, 0, 1);
      camera.updateMatrixWorld();
      vcam.projectionMatrix.copy(camera.projectionMatrix); vcam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      vcam.matrixWorld.multiplyMatrices(mirror, camera.matrixWorld); vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert();
      texMat.copy(bias).multiply(camera.projectionMatrix).multiply(vcam.matrixWorldInverse);
      floor.visible = false; R.setRenderTarget(reflRT); R.render(scene, vcam); floor.visible = true;
    }
    R.setRenderTarget(sceneRT); R.render(scene, camera);
    // bloom
    mPre.uniforms.tSrc.value = sceneRT.texture; mPre.uniforms.uTexel.value.set(1 / W, 1 / H); pass(mPre, down[0]);
    for (let i = 1; i < levels; i++) { mDown.uniforms.tSrc.value = down[i - 1].texture; mDown.uniforms.uTexel.value.set(1 / down[i - 1].width, 1 / down[i - 1].height); pass(mDown, down[i]); }
    let src = down[levels - 1];
    for (let i = levels - 2; i >= 0; i--) { mUp.uniforms.tSrc.value = src.texture; mUp.uniforms.tAdd.value = down[i].texture; mUp.uniforms.uTexel.value.set(1 / src.width, 1 / src.height); pass(mUp, up[i]); src = up[i]; }
    mOut.uniforms.tBloom.value = up[0].texture;
    // volumetric light
    const doRays = rays && level < 2 && o.light;
    if (doRays) {
      lightV.copy(o.light).project(camera);
      const on = lightV.z < 1;
      mRays.uniforms.tSrc.value = down[1].texture; mRays.uniforms.uLight.value.set(lightV.x * .5 + .5, lightV.y * .5 + .5);
      mRays.uniforms.uAspect.value = W / H; mRays.uniforms.uSun.value = on ? (o.sun ?? .3) : 0;
      pass(mRays, raysRT);
    }
    mOut.uniforms.uRays.value = doRays ? (o.rays ?? .55) : 0;
    mOut.uniforms.uTime.value = (o.time || 0) % 100;
    pass(mOut, null);
  }
  // Compile every shader before the first frame without blocking the page: compileAsync lets the GPU driver build
  // programs in parallel (KHR_parallel_shader_compile) instead of one long freeze on the first render.
  async function warm(scene, camera) {
    if (!R.compileAsync) return;
    try {
      if (scene && camera) { const had = floor.parent; if (!had) scene.add(floor); await R.compileAsync(scene, camera); if (!had) scene.remove(floor); }
      for (const m of mats) { quad.material = m; await R.compileAsync(fs, ocam); }
    } catch {}
  }
  return { warm,
    floor, render, setSize, get level() { return level; },
    set bloom(v) { mOut.uniforms.uBloom.value = v; }, set exposure(v) { mOut.uniforms.uExposure.value = v; },
    dispose() { [sceneRT, reflRT, raysRT, ...down, ...up].forEach(t => t.dispose()); [mPre, mDown, mUp, mRays, mOut, floor.material].forEach(m => m.dispose()); tri.dispose(); floor.geometry.dispose(); pbr.dispose(); },
  };
}

// Procedural, tileable PBR map for polished espresso stone: normal xy from an fBm height field, roughness, albedo.
export function makePBRTexture(THREE, n = 256) {
  const P = 32, g = new Float32Array(P * P); let s = 9; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < P * P; i++) g[i] = rnd();
  // value noise with period f lattice cells across the tile (f divides the tile, so it wraps seamlessly)
  const vn = (x, y, f, o) => { const X = x * f, Y = y * f, xi = Math.floor(X), yi = Math.floor(Y), u = X - xi, v = Y - yi, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    const at = (i, j) => g[(((j % f) + o * 7) % P) * P + (i % f)];
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv; };
  const fbm = (x, y, o) => { let v = 0, a = .5; for (let k = 0; k < 4; k++) { v += a * vn(x, y, 4 << k, o); a *= .5; } return v; };
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = fbm(x / n, y / n, 0);
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, dx = h[y * n + (x + 1) % n] - h[y * n + (x - 1 + n) % n], dy = h[((y + 1) % n) * n + x] - h[((y - 1 + n) % n) * n + x];
    const r = fbm(x / n, y / n, 1), vein = Math.pow(1 - Math.abs(Math.sin((x / n + h[i] * .9) * Math.PI * 6)), 18);
    data.set([128 + Math.max(-127, Math.min(127, dx * 700)), 128 + Math.max(-127, Math.min(127, dy * 700)), Math.min(255, (r * .9 + vein * .25) * 255), Math.min(255, (h[i] * .8 + vein * .6) * 255)], i * 4);
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// A procedural studio for image-based lighting: warm softbox, cool rim and a green strip, in a dark room (no files).
export function makeEnv(THREE, R) {
  const s = new THREE.Scene(), geo = new THREE.BoxGeometry(1, 1, 1);
  s.add(new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(.025, .018, .014), side: THREE.BackSide })));
  const panel = (c, p, sc) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(...c) })); m.position.set(...p); m.scale.set(...sc); m.lookAt(0, 0, 0); s.add(m); };
  panel([6, 4.2, 2.8], [-4, 5, 6], [6, 3, .1]);      // warm key softbox
  panel([1.2, 1.6, 2.4], [7, 1, -5], [2, 7, .1]);    // cool rim
  panel([.6, 2.4, 1.2], [0, -6, 2], [9, .4, .1]);    // green floor strip, echoing the running light
  const pm = new THREE.PMREMGenerator(R), tex = pm.fromScene(s, .04).texture;
  pm.dispose(); geo.dispose(); s.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  return tex;
}

// Procedurally placed instanced beads round a torus (in the ring's own space): polished metal, plus a few emissive
// ones bright enough to bloom. Each bead drifts round the ring and tumbles; update(t) refreshes the instance matrices.
export function makeBeads(THREE, { N = 260, glow = 90, maj = 1.15, tube = .36, seed = 5, env = null, size = 1, green = true } = {}) {
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const metal = new THREE.MeshStandardMaterial({ color: new THREE.Color(.62, .5, .4), metalness: .95, roughness: .28, flatShading: true, envMap: env, envMapIntensity: 1.1 });
  // The scene renders into a linear float buffer and the grade treats it as display light, so encode PBR output here.
  metal.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <colorspace_fragment>', 'gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.), vec3(1. / 2.2));'); };
  const lit = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const A = new THREE.InstancedMesh(geo, metal, N), B = new THREE.InstancedMesh(geo, lit, glow);
  const mk = (n, out) => Array.from({ length: n }, () => ({ u: rnd() * 6.2832, v: rnd() * 6.2832, r: tube + .06 + .3 * Math.pow(rnd(), 1.6), sp: (.03 + .08 * rnd()) * (rnd() > .5 ? 1 : -1), vs: .2 + .5 * rnd(), size: (out ? .012 : .016) + .024 * Math.pow(rnd(), 2), ax: new THREE.Vector3(rnd() - .5, rnd() - .5, rnd() - .5).normalize(), tw: rnd() * 6.28 }));
  const a = mk(N, false), b = mk(glow, true), col = new THREE.Color();
  b.forEach((p, i) => { const g = i % 3 === 0; B.setColorAt(i, g && green ? col.setRGB(.9, 3.2, 1.6) : col.setRGB(3.2, 2.4, 1.5)); });   // HDR: these bloom
  const o = new THREE.Object3D();
  const place = (M, list, t, twinkle) => {
    list.forEach((p, i) => {
      const u = p.u + t * p.sp, v = p.v + t * p.vs * Math.sign(p.sp), rr = maj + p.r * Math.cos(v);
      o.position.set(rr * Math.cos(u), rr * Math.sin(u), p.r * Math.sin(v));
      o.quaternion.setFromAxisAngle(p.ax, t * (.6 + p.vs) + p.tw);
      o.scale.setScalar(size * p.size * (twinkle ? .7 + .45 * Math.sin(t * 2.4 + p.tw * 5) : 1));
      o.updateMatrix(); M.setMatrixAt(i, o.matrix);
    });
    M.instanceMatrix.needsUpdate = true;
  };
  const group = new THREE.Group(); group.add(A, B);
  const update = t => { place(A, a, t, false); place(B, b, t, true); };
  update(0);
  A.frustumCulled = B.frustumCulled = false;
  return { mesh: group, update, dispose() { geo.dispose(); metal.dispose(); lit.dispose(); A.dispose(); B.dispose(); } };
}
