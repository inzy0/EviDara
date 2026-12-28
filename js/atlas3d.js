// Evidence Atlas: every MeSH 2026 disease heading as one point on a globe. Each body system is a band, and a point
// rises off the surface by how much it has been studied (Europe PMC, 2016–2026). The fourth axis is the lens: scrub
// from the world's research to India's and the whole landscape re-forms; in the India lens, coral marks headings India
// studies at least twice as much as its average share. Drag to turn, hover or search to read a heading, pick a band
// to light it. Real data only (data/atlas.json, built from conditions_all.json + mesh_tree.json).
// Three.js r170 (MIT), vendored. Respects reduced motion, pauses off-screen, falls back to a ranked list without WebGL.
import * as THREE from '../vendor/three/three.module.min.js';

const ACCENT = [0.91, 0.341, 0.231];               // #E8573B, Evidara coral
const IVORY = [0.93, 0.91, 0.87];
const R = 1;                                        // globe radius; spikes add up to H
const H = 0.62;
const fmt = n => n.toLocaleString('en-US');
// raw sRGB triplet: these shaders write display colours directly (no output colour-space pass)
const hexVec = hx => { const n = parseInt(hx.replace('#', ''), 16); return new THREE.Vector3((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };

const CSS = `
.atl{position:relative;width:100%;height:100%;min-height:420px;color:#efe9de;font:14px/20px "Geist","Inter",system-ui,sans-serif;-webkit-font-smoothing:antialiased;touch-action:pan-y}
.atl canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab;outline:none}
.atl canvas:active{cursor:grabbing}
.atl-tip{position:absolute;left:0;top:0;z-index:3;pointer-events:none;min-width:200px;max-width:280px;padding:12px 14px;border-radius:12px;background:rgba(22,21,19,.92);box-shadow:0 0 0 1px rgba(239,233,222,.1),0 12px 32px rgba(0,0,0,.35);opacity:0;transform:translate3d(0,6px,0);transition:opacity .16s cubic-bezier(.22,1,.36,1),transform .16s cubic-bezier(.22,1,.36,1)}
.atl-tip.on{opacity:1;transform:translate3d(0,0,0)}
.atl-tip b{display:block;font-weight:500;font-size:15px;line-height:20px;color:#efe9de}
.atl-tip i{display:block;font-style:normal;font-size:12px;line-height:16px;color:#8a847a;margin:2px 0 8px}
.atl-tip dl{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:0;font:12px/16px "Geist Mono","JetBrains Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums}
.atl-tip dt{color:#8a847a}.atl-tip dd{margin:0;text-align:right;color:#efe9de}
.atl-tip dd.hot{color:#f07a62}
.atl-ui{position:absolute;z-index:2;display:flex;flex-direction:column;gap:8px}
.atl-lens{left:24px;bottom:24px;width:min(320px,calc(100% - 48px))}
.atl-lab{display:flex;justify-content:space-between;font-size:12px;line-height:16px;color:#aaa398}
.atl-lab button{all:unset;cursor:pointer;color:#aaa398;transition:color .15s cubic-bezier(.22,1,.36,1)}
.atl-lab button:hover,.atl-lab button.on{color:#efe9de}
.atl-lab button:focus-visible{outline:2px solid #E8573B;outline-offset:3px;border-radius:4px}
.atl-range{-webkit-appearance:none;appearance:none;width:100%;height:24px;background:transparent;margin:0;cursor:pointer}
.atl-range::-webkit-slider-runnable-track{height:2px;border-radius:2px;background:linear-gradient(90deg,#efe9de var(--p,0%),rgba(239,233,222,.16) var(--p,0%))}
.atl-range::-moz-range-track{height:2px;border-radius:2px;background:rgba(239,233,222,.16)}
.atl-range::-moz-range-progress{height:2px;background:#efe9de}
.atl-range::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-7px;border-radius:50%;background:#efe9de;box-shadow:0 0 0 4px rgba(22,21,19,.9)}
.atl-range::-moz-range-thumb{width:16px;height:16px;border:0;border-radius:50%;background:#efe9de}
.atl-range:focus-visible{outline:2px solid #E8573B;outline-offset:4px;border-radius:8px}
.atl-key{font-size:12px;line-height:16px;color:#8a847a;min-height:16px}
.atl-key .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#E8573B;margin-right:6px;vertical-align:0}
.atl-find{right:24px;top:24px;width:min(260px,calc(100% - 48px))}
.atl-find input{all:unset;box-sizing:border-box;width:100%;height:36px;padding:0 12px;border-radius:10px;background:rgba(28,26,24,.86);box-shadow:inset 0 0 0 1px rgba(239,233,222,.1);color:#efe9de;font-size:14px}
.atl-find input::placeholder{color:#8a847a}
.atl-find input:focus-visible{box-shadow:inset 0 0 0 1px rgba(232,87,59,.9)}
.atl-hits{display:flex;flex-direction:column;border-radius:10px;overflow:hidden;background:rgba(28,26,24,.94);box-shadow:inset 0 0 0 1px rgba(239,233,222,.08)}
.atl-hits:empty{display:none}
.atl-hits button{all:unset;cursor:pointer;display:flex;justify-content:space-between;gap:12px;height:32px;padding:0 12px;align-items:center;font-size:13px;color:#d6cfc3}
.atl-hits button span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#8a847a;font-variant-numeric:tabular-nums}
.atl-hits button:hover,.atl-hits button:focus-visible{background:rgba(239,233,222,.06);color:#efe9de}
.atl-bands{right:24px;bottom:24px;width:min(240px,calc(100% - 48px));gap:0;max-height:calc(100% - 120px);overflow:auto;scrollbar-width:thin}
.atl-bands button{all:unset;cursor:pointer;display:flex;justify-content:space-between;gap:12px;height:28px;align-items:center;font-size:13px;color:#aaa398;padding:0 8px;border-radius:6px;transition:color .15s cubic-bezier(.22,1,.36,1),background-color .15s cubic-bezier(.22,1,.36,1)}
.atl-bands button span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#7b7266;font-variant-numeric:tabular-nums}
.atl-bands button:hover{color:#efe9de;background:rgba(239,233,222,.05)}
.atl-bands button.on{color:#efe9de;background:rgba(239,233,222,.08)}
.atl-bands button:focus-visible{outline:2px solid #E8573B;outline-offset:-2px}
.atl-src{position:absolute;left:24px;top:24px;z-index:2;font:12px/16px "Geist Mono","JetBrains Mono",monospace;color:#7b7266;font-variant-numeric:tabular-nums;max-width:calc(100% - 340px)}
.atl.compact .atl-bands{display:none}
.atl.compact .atl-src{display:none}
@media (max-width:760px){.atl-bands{display:none}.atl-src{display:none}.atl-find{left:16px;right:16px;top:16px;width:auto}.atl-lens{left:16px;bottom:16px;width:calc(100% - 32px)}}
.atl-fallback{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;gap:6px;padding:32px;max-width:520px}
.atl-fallback p{margin:0 0 8px;color:#aaa398}
.atl-fallback div{display:grid;grid-template-columns:1fr auto;gap:12px;font-size:13px;color:#d6cfc3}
.atl-fallback div span:last-child{font:12px "Geist Mono","JetBrains Mono",monospace;color:#8a847a}
`;

let cssDone = false;
const injectCss = () => { if (cssDone) return; cssDone = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); };
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else e.setAttribute(k, v); } e.append(...kids.filter(k => k != null)); return e; };

let dataP;
export const loadAtlas = () => (dataP ??= fetch(new URL('data/atlas.json', document.baseURI)) /* both pages that load the atlas sit at the site root; import.meta.url would point into js/build in the app */.then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(e => { dataP = null; throw e; }));

// Deterministic per-heading jitter so a band's big headings spread around it instead of bunching.
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };

export async function mountAtlas(root, opts = {}) {
  injectCss();
  root.classList.add('atl');
  if (opts.compact) root.classList.add('compact');
  const D = await loadAtlas();
  const N = D.n.length;
  const reduceQ = matchMedia('(prefers-reduced-motion: reduce)');
  let reduce = reduceQ.matches; reduceQ.addEventListener?.('change', e => { reduce = e.matches; });
  const mobile = matchMedia('(max-width: 760px), (pointer: coarse)').matches;

  const wMax = Math.max(...D.w), iMax = Math.max(...D.i);
  const wSum = D.w.reduce((a, b) => a + b, 0), iSum = D.i.reduce((a, b) => a + b, 0);
  const avgShare = iSum / wSum;
  const groupCount = D.groups.map((_, gi) => D.g.filter(x => x === gi).length);

  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: !mobile, alpha: true, powerPreference: 'high-performance' }); }
  catch { return fallback(); }

  // ---------- layout: a Fibonacci sphere walked in group order, so each body system is one band ----------
  const order = [...Array(N).keys()].sort((a, b) => D.g[a] - D.g[b] || hash(D.id[a]) - hash(D.id[b]));
  const dir = new Float32Array(N * 3), hW = new Float32Array(N), hI = new Float32Array(N), share = new Float32Array(N), grp = new Float32Array(N), idx = new Float32Array(N);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const bandMid = D.groups.map(() => new THREE.Vector3());
  order.forEach((k, j) => {
    const y = 1 - (j + 0.5) / N * 2, r = Math.sqrt(1 - y * y), th = golden * j;
    dir[k * 3] = Math.cos(th) * r; dir[k * 3 + 1] = y; dir[k * 3 + 2] = Math.sin(th) * r;
    hW[k] = Math.log10(1 + D.w[k]) / Math.log10(1 + wMax);
    hI[k] = Math.log10(1 + D.i[k]) / Math.log10(1 + iMax);
    share[k] = D.w[k] >= 20 ? (D.i[k] / D.w[k]) / avgShare : 0;     // tiny counts make ratios meaningless
    grp[k] = D.g[k]; idx[k] = k;
  });
  // band centre = mean latitude, facing the camera at longitude 0
  D.groups.forEach((_, gi) => { let s = 0, c = 0; order.forEach((k, j) => { if (D.g[k] === gi) { s += 1 - (j + 0.5) / N * 2; c++; } }); const y = c ? s / c : 0; bandMid[gi].set(0, y, Math.sqrt(Math.max(0, 1 - y * y))).normalize(); });

  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement; canvas.tabIndex = 0; canvas.setAttribute('aria-label', `Evidence Atlas: ${fmt(N)} disease headings on a globe. Use the search box or the band list to read them.`);
  root.prepend(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(0, 0, 5.4);
  const globe = new THREE.Group(); scene.add(globe);
  globe.quaternion.setFromEuler(new THREE.Euler(0.35, -0.6, 0));

  const uni = { uMix: { value: 0 }, uSel: { value: -1 }, uFocus: { value: -1 }, uGrow: { value: reduce ? 1 : 0 }, uPx: { value: 1 }, uAcc: { value: new THREE.Vector3(...ACCENT) }, uIvo: { value: new THREE.Vector3(...IVORY) } };
  const shared = `
    uniform float uMix, uSel, uFocus, uGrow, uPx; uniform vec3 uAcc, uIvo;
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
    uniforms: { uCol: { value: hexVec(opts.globe || '#1c1a18') } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uCol; varying vec3 vN; varying vec3 vV; void main(){ float rim = pow(1.0 - max(dot(vN, vV), 0.0), 3.0); gl_FragColor = vec4(uCol + vec3(0.07, 0.065, 0.06) * rim, 1.0); }'
  }));
  globe.add(occ);

  // band hairlines: latitude circles where one body system hands over to the next
  { const pts = []; let prev = -1; order.forEach((k, j) => { if (D.g[k] !== prev && j) { const y = 1 - j / N * 2, r = Math.sqrt(1 - y * y); for (let s = 0; s < 96; s++) { const a = s / 96 * Math.PI * 2, b = (s + 1) / 96 * Math.PI * 2; pts.push(Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(b) * r, y, Math.sin(b) * r); } } prev = D.g[k]; });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    globe.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xefe9de, transparent: true, opacity: 0.07, depthWrite: false }))); }

  // stems: a thin line from the surface to each point, for headings with real volume
  { const keep = [...Array(N).keys()].filter(k => D.w[k] >= 150);
    const pos = new Float32Array(keep.length * 6), tip = new Float32Array(keep.length * 2); const a = n => new Float32Array(keep.length * 2 * n);
    const aHW = a(1), aHI = a(1), aSh = a(1), aG = a(1), aIx = a(1);
    keep.forEach((k, j) => { for (let e = 0; e < 2; e++) { const o = j * 2 + e; pos.set([dir[k * 3], dir[k * 3 + 1], dir[k * 3 + 2]], o * 3); tip[o] = e; aHW[o] = hW[k]; aHI[o] = hI[k]; aSh[o] = share[k]; aG[o] = grp[k]; aIx[o] = k; } });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aTip', new THREE.BufferAttribute(tip, 1));
    g.setAttribute('aHW', new THREE.BufferAttribute(aHW, 1)); g.setAttribute('aHI', new THREE.BufferAttribute(aHI, 1)); g.setAttribute('aShare', new THREE.BufferAttribute(aSh, 1)); g.setAttribute('aGroup', new THREE.BufferAttribute(aG, 1)); g.setAttribute('aIdx', new THREE.BufferAttribute(aIx, 1));
    globe.add(new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false,
      vertexShader: shared + `attribute float aTip; varying vec4 vC;
        void main(){ float h = heightNow(); vec3 p = position * (${R.toFixed(2)} + aTip * h * ${H.toFixed(2)} * uGrow);
          vC = vec4(tone(h), (0.10 + 0.32 * aTip) * (1.0 - 0.85 * dimmed()) * (0.4 + 0.6 * h));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
      fragmentShader: 'varying vec4 vC; void main(){ gl_FragColor = vC; }' }))); }

  // points: one per heading
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(dir, 3));
  [['aHW', hW], ['aHI', hI], ['aShare', share], ['aGroup', grp], ['aIdx', idx]].forEach(([n, v]) => pg.setAttribute(n, new THREE.BufferAttribute(v, 1)));
  const points = new THREE.Points(pg, new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false,
    vertexShader: shared + `varying vec4 vC;
      void main(){ float h = heightNow(); vec3 p = position * (${R.toFixed(2)} + h * ${H.toFixed(2)} * uGrow);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float f = abs(aIdx - uFocus) < 0.5 ? 1.0 : 0.0;
        float d = dimmed();
        vC = vec4(mix(tone(h) * (1.0 - 0.6 * d), vec3(1.0), f), mix((0.35 + 0.65 * h) * (1.0 - 0.8 * d), 1.0, f));
        gl_PointSize = uPx * (1.6 + 4.2 * h + 7.0 * f) * (5.4 / -mv.z);
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: 'varying vec4 vC; void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q); float a = smoothstep(0.5, 0.36, r); if (a <= 0.0) discard; gl_FragColor = vec4(vC.rgb, vC.a * a); }' }));
  globe.add(points);

  // ---------- overlay UI ----------
  const tip = el('div', { class: 'atl-tip', role: 'status', 'aria-live': 'polite' });
  const range = el('input', { class: 'atl-range', type: 'range', min: '0', max: '100', value: '0', 'aria-label': 'Lens: world research to India research' });
  const bW = el('button', { type: 'button', class: 'on', onclick: () => lensTo(0) }, 'World');
  const bI = el('button', { type: 'button', onclick: () => lensTo(1) }, 'India');
  const key = el('div', { class: 'atl-key' });
  const lens = el('div', { class: 'atl-ui atl-lens' }, el('div', { class: 'atl-lab' }, bW, bI), range, key);
  const input = el('input', { type: 'search', placeholder: 'Find a condition', 'aria-label': 'Find a condition on the atlas', autocomplete: 'off', spellcheck: 'false' });
  const hits = el('div', { class: 'atl-hits', role: 'listbox' });
  const find = el('div', { class: 'atl-ui atl-find' }, input, hits);
  const bands = el('div', { class: 'atl-ui atl-bands', role: 'group', 'aria-label': 'Body systems' },
    ...D.groups.map((name, gi) => el('button', { type: 'button', 'data-g': gi, onclick: () => selectBand(uni.uSel.value === gi ? -1 : gi) }, el('span', {}, name), el('span', {}, fmt(groupCount[gi])))));
  const src = el('div', { class: 'atl-src' }, `${fmt(N)} disease headings · MeSH 2026 · papers 2016–2026, Europe PMC`);
  root.append(tip, src, find, lens, bands);

  const setKey = () => {
    const m = uni.uMix.value;
    key.innerHTML = '';
    if (m > 0.5) key.append(el('span', { class: 'dot' }), `India studies it at least twice its average share (${(avgShare * 100).toFixed(1)}%)`);
    else key.append(`Height: papers worldwide, ${fmt(wSum)} heading-tags in all`);
    bW.classList.toggle('on', m <= 0.5); bI.classList.toggle('on', m > 0.5);
    range.style.setProperty('--p', Math.round(m * 100) + '%');
  };

  // ---------- state ----------
  let mixTarget = 0, focus = -1, pinned = false, visible = true, raf = 0, last = performance.now(), idleAt = 0;
  const spin = new THREE.Vector2(reduce ? 0 : 0.05, 0);          // rad/s around world Y, X
  // Idle auto-rotation: opts.spin rad/s about world Y, tipped by opts.tilt about X, so the globe turns at a constant
  // speed round a slanted axis (3D, not a flat turntable). The app page keeps the slow default; the landing page asks for more.
  const autoY = opts.spin ?? 0.05, autoX = autoY * (opts.tilt ?? 0);
  let faceQ = null;                                              // quaternion we are easing towards
  const lensTo = v => { mixTarget = v; range.value = String(Math.round(v * 100)); if (reduce) uni.uMix.value = v; setKey(); kick(); opts.onLens?.(v); };
  range.addEventListener('input', () => { mixTarget = +range.value / 100; uni.uMix.value = mixTarget; setKey(); kick(); });

  const posOf = (k, out = new THREE.Vector3()) => { const h = hW[k] + (hI[k] - hW[k]) * uni.uMix.value; return out.set(dir[k * 3], dir[k * 3 + 1], dir[k * 3 + 2]).multiplyScalar(R + h * H * uni.uGrow.value); };
  const faceDir = d => { const target = new THREE.Quaternion().setFromUnitVectors(d.clone().normalize(), new THREE.Vector3(0.18, 0.12, 1).normalize()); faceQ = target; idleAt = performance.now(); kick(); };
  function selectBand(gi) {
    uni.uSel.value = gi;
    if (gi >= 0 && focus >= 0) { showTip(-1); input.value = ''; }
    [...bands.children].forEach(b => b.classList.toggle('on', +b.dataset.g === gi));
    if (gi >= 0) faceDir(bandMid[gi]);
    kick();
  }
  function showTip(k, pin) {
    focus = k; pinned = !!pin; uni.uFocus.value = k;
    if (k < 0) { tip.classList.remove('on'); kick(); return; }
    const s = D.w[k] ? D.i[k] / D.w[k] : 0;
    tip.innerHTML = '';
    tip.append(el('b', {}, D.n[k]), el('i', {}, D.groups[D.g[k]]),
      el('dl', {}, el('dt', {}, 'Papers, world'), el('dd', {}, fmt(D.w[k])), el('dt', {}, 'Papers, India'), el('dd', {}, fmt(D.i[k])),
        el('dt', {}, 'India share'), el('dd', { class: share[k] >= 2 ? 'hot' : '' }, D.w[k] ? (s * 100).toFixed(1) + '%' : '—')));
    tip.classList.add('on'); placeTip(); kick();
  }
  const v3 = new THREE.Vector3(), camDir = new THREE.Vector3();
  function placeTip() {
    if (focus < 0) return;
    const p = posOf(focus, v3).applyMatrix4(globe.matrixWorld);
    camDir.copy(camera.position).sub(p);
    const front = p.clone().normalize().dot(camDir.normalize()) > -0.05;
    p.project(camera);
    const w = root.clientWidth, h = root.clientHeight;
    const x = (p.x + 1) / 2 * w, y = (1 - p.y) / 2 * h;
    const tw = tip.offsetWidth || 220, th = tip.offsetHeight || 100;
    const left = Math.min(w - tw - 12, Math.max(12, x + 16)), top = Math.min(h - th - 12, Math.max(12, y - th - 16));
    tip.style.left = left + 'px'; tip.style.top = top + 'px';
    tip.style.visibility = front ? 'visible' : 'hidden';
  }

  // search
  let hitList = [];
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase(); hits.innerHTML = ''; hitList = [];
    if (q.length < 2) return;
    const starts = [], has = [];
    for (let k = 0; k < N; k++) { const n = D.n[k].toLowerCase(); if (n.startsWith(q)) starts.push(k); else if (n.includes(q)) has.push(k); }
    hitList = [...starts.sort((a, b) => D.w[b] - D.w[a]), ...has.sort((a, b) => D.w[b] - D.w[a])].slice(0, 6);
    hits.append(...hitList.map(k => el('button', { type: 'button', role: 'option', onclick: () => pick(k) }, el('span', {}, D.n[k]), el('span', {}, fmt(D.w[k])))));
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && hitList[0] != null) { e.preventDefault(); pick(hitList[0]); } if (e.key === 'Escape') { input.value = ''; hits.innerHTML = ''; showTip(-1); } });
  function pick(k) { hits.innerHTML = ''; input.value = D.n[k]; selectBand(-1); faceDir(new THREE.Vector3(dir[k * 3], dir[k * 3 + 1], dir[k * 3 + 2])); showTip(k, true); opts.onPick?.(D.n[k], D.id[k]); }

  // ---------- pointer: drag to turn, hover to read ----------
  let drag = null; const vel = new THREE.Vector2();
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); faceQ = null; spin.set(0, 0); idleAt = performance.now(); kick(); });
  canvas.addEventListener('pointermove', e => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      turn(dx * 0.006, dy * 0.006); vel.set(dx * 0.006, dy * 0.006); idleAt = performance.now(); kick();
      if (e.pointerType !== 'mouse') return;
    }
    if (pinned && !drag) return;
    hover(e);
  });
  const endDrag = e => { if (!drag) return; const wasTap = drag.moved < 6; drag = null; if (wasTap) { const k = nearest(e); if (k >= 0) { showTip(k, true); opts.onPick?.(D.n[k], D.id[k]); } else { showTip(-1); opts.onPick?.(null, null); } } };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', () => { if (!pinned) showTip(-1); });
  const qa = new THREE.Quaternion(), ax = new THREE.Vector3();
  function turn(dx, dy) { qa.setFromAxisAngle(ax.set(0, 1, 0), dx); globe.quaternion.premultiply(qa); qa.setFromAxisAngle(ax.set(1, 0, 0), dy); globe.quaternion.premultiply(qa); }
  const tmp = new THREE.Vector3();
  function nearest(e) {
    const b = canvas.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
    globe.updateMatrixWorld();
    let best = -1, bd = (mobile ? 22 : 14) ** 2;
    for (let k = 0; k < N; k++) {
      posOf(k, tmp).applyMatrix4(globe.matrixWorld);
      if (tmp.z < 0.05) continue;                                     // far side
      tmp.project(camera);
      const x = (tmp.x + 1) / 2 * b.width, y = (1 - tmp.y) / 2 * b.height, d = (x - mx) ** 2 + (y - my) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    if (best >= 0 && uni.uSel.value >= 0 && D.g[best] !== uni.uSel.value) return -1;
    return best;
  }
  let hoverT = 0;
  function hover(e) { const now = performance.now(); if (now - hoverT < 30) return; hoverT = now; const k = nearest(e); if (k !== focus) showTip(k, false); }
  canvas.addEventListener('keydown', e => {
    const s = 0.12; let used = true;
    if (e.key === 'ArrowLeft') turn(-s, 0); else if (e.key === 'ArrowRight') turn(s, 0); else if (e.key === 'ArrowUp') turn(0, -s); else if (e.key === 'ArrowDown') turn(0, s); else used = false;
    if (used) { e.preventDefault(); spin.set(0, 0); faceQ = null; idleAt = performance.now(); kick(); }
  });

  // ---------- frame loop ----------
  const resize = () => { const w = root.clientWidth, h = root.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); // with the band list showing on the right, draw the globe a little smaller and left of centre so the list stays clear
    // With the list showing, centre the globe in the space left of it and pull the camera back until the spikes fit there.
    const bandsOn = !root.classList.contains('compact') && w > 760;
    const reserve = bandsOn ? (bands.offsetWidth || 240) + 24 + 32 : 0, shift = Math.round(reserve / 2);
    const fitR = bandsOn ? Math.max(120, Math.min((w - reserve) / 2, h / 2 - 48)) : 0; // px the globe may reach from its centre
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.aspect = w / h; camera.position.z = w / h < 0.9 ? 6.8 : bandsOn ? Math.max(5.4, (h / 2) * (R + H * 0.7) / (fitR * tan)) : 5.4;
    if (shift) camera.setViewOffset(w, h, shift, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix(); uni.uPx.value = renderer.getPixelRatio() * Math.min(1.25, Math.max(0.75, Math.min(w, h) / 640)); kick(); };
  const ro = new ResizeObserver(resize); ro.observe(root); resize();
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) kick(); }, { rootMargin: '80px' }); io.observe(root);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });

  const t0 = performance.now();
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    let busy = false;
    if (uni.uGrow.value < 1) { const g = Math.min(1, (now - t0) / 1400); uni.uGrow.value = 1 - Math.pow(1 - g, 3); busy = true; }
    if (Math.abs(uni.uMix.value - mixTarget) > 0.001) { uni.uMix.value += (mixTarget - uni.uMix.value) * Math.min(1, dt * 3.2); setKey(); busy = true; } else uni.uMix.value = mixTarget;
    if (faceQ) { globe.quaternion.slerp(faceQ, Math.min(1, dt * 3)); if (globe.quaternion.angleTo(faceQ) < 0.002) faceQ = null; busy = true; }
    else if (!drag && (Math.abs(vel.x) + Math.abs(vel.y)) > 0.0004) { turn(vel.x, vel.y); vel.multiplyScalar(0.92); busy = true; }
    else if (!drag && !reduce && !pinned && now - idleAt > (opts.resumeMs ?? 4000)) { turn(autoY * dt, autoX * dt); busy = true; }
    renderer.render(scene, camera);
    if (focus >= 0) placeTip();
    if (visible && !document.hidden && (busy || drag)) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  setKey(); kick();
  opts.onReady?.({ count: N });

  const stats = { count: N, wSum, iSum, avgShare, hot: [...Array(N).keys()].filter(k => share[k] >= 2).length };
  const info = name => { const k = D.n.findIndex(n => n.toLowerCase() === String(name).toLowerCase()); return k < 0 ? null : { name: D.n[k], group: D.groups[D.g[k]], world: D.w[k], india: D.i[k], ratio: D.w[k] ? D.i[k] / D.w[k] / avgShare : 0 }; };
  return {
    count: N, stats, info, lensTo, selectBand, pick, clear: () => { showTip(-1); input.value = ''; hits.innerHTML = ''; },
    find: name => { const k = D.n.findIndex(n => n.toLowerCase() === String(name).toLowerCase()); if (k >= 0) pick(k); return k; },
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); renderer.dispose(); root.innerHTML = ''; root.classList.remove('atl', 'compact'); }
  };

  function fallback() {
    const top = [...Array(N).keys()].sort((a, b) => D.w[b] - D.w[a]).slice(0, 12);
    root.append(el('div', { class: 'atl-fallback' }, el('p', {}, `The 3D atlas needs WebGL. The most-studied of ${fmt(N)} disease headings, 2016–2026:`),
      ...top.map(k => el('div', {}, el('span', {}, D.n[k]), el('span', {}, fmt(D.w[k]))))));
    opts.onReady?.({ count: N, fallback: true });
    return { count: N, stats: { count: N, wSum, iSum, avgShare, hot: 0 }, info: () => null, lensTo() {}, selectBand() {}, pick() {}, clear() {}, find() { return -1; }, destroy() { root.innerHTML = ''; } };
  }
}
