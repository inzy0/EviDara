// "Atlas field" look (the Reading room's default): a quiet 3D backdrop behind every app page that echoes the
// Evidence Atlas on the home page, a sphere of points with fine spikes, so the home page and the app read as one
// place. It turns slowly, rolls a little with scrolling, gives a short spin on each page change, and leans toward
// the pointer. Decorative only (aria-hidden): the points are evenly spread, not data.
// Plain WebGL, no three.js, so it costs a few KB; capped at 30 fps, paused when the tab is hidden, and drawn once
// (still) when the viewer asks for reduced motion or turns motion off.

let S = null;

const VS = `
attribute vec3 p; attribute float a;
uniform mat3 R; uniform vec2 off; uniform float scale, aspect, ps;
varying float v;
void main() {
  vec3 q = R * p;
  float k = 3.4 / (3.4 - q.z);
  gl_Position = vec4(q.x * k * scale / aspect + off.x, q.y * k * scale + off.y, 0.0, 1.0);
  gl_PointSize = ps * k;
  v = a * (0.25 + 0.75 * (q.z + 1.0) * 0.5);
}`;
const FS = `
precision mediump float;
uniform vec3 col; uniform float pt, alpha;
varying float v;
void main() {
  float m = 1.0;
  if (pt > 0.5) { vec2 d = gl_PointCoord - 0.5; m = smoothstep(0.5, 0.3, length(d)); }
  gl_FragColor = vec4(col, v * m * alpha);
}`;

function rgb(expr) {   // resolve a CSS colour (e.g. var(--text)) to [r, g, b] in 0..1
  const el = document.createElement('i'); el.style.color = expr; el.style.display = 'none'; document.body.appendChild(el);
  const m = getComputedStyle(el).color.match(/[\d.]+/g) || [200, 200, 200]; el.remove();
  return [m[0] / 255, m[1] / 255, m[2] / 255];
}

function build(n) {
  // A Fibonacci sphere of points (the surface), and from about half of them a spike outward to a tip point; spike
  // lengths vary, with a few long ones, like the atlas. A few tips take the accent colour.
  const pts = [], tips = [], acc = [], lines = [], g = Math.PI * (3 - Math.sqrt(5));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), t = g * i;
    const x = Math.cos(t) * r, z = Math.sin(t) * r;
    pts.push(x, y, z, 0.55);
    if (rnd() < 0.5) {
      const len = 1.04 + 0.7 * Math.pow(rnd(), 2.6);
      const tip = [x * len, y * len, z * len];
      (rnd() < 0.03 ? acc : tips).push(...tip, 1);
      lines.push(x, y, z, 0.25, ...tip, 0.7);
    }
  }
  return { pts: new Float32Array(pts), tips: new Float32Array(tips), acc: new Float32Array(acc), lines: new Float32Array(lines) };
}

export function startField({ still = false } = {}) {
  if (S) { S.still = still; S.kick(); return; }
  const canvas = document.createElement('canvas'); canvas.className = 'field3d'; canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false, powerPreference: 'low-power' });
  if (!gl) return;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  const U = n => gl.getUniformLocation(prog, n), aP = gl.getAttribLocation(prog, 'p'), aA = gl.getAttribLocation(prog, 'a');
  const mobile = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  const data = build(mobile ? 700 : 1500);
  const buf = arr => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); return { b, n: arr.length / 4 }; };
  const B = { pts: buf(data.pts), tips: buf(data.tips), acc: buf(data.acc), lines: buf(data.lines) };
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  document.body.prepend(canvas);

  let text = rgb('var(--text, #efe9de)'), accent = rgb('var(--accent, #e8573b)');
  let W = 0, H = 0, dpr = 1;
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, mobile ? 1.5 : 1.75);
    W = innerWidth; H = innerHeight; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height); S?.kick();
  };
  // Pose: rotation from the clock, the scroll position, page-change spins and the pointer, each eased.
  let rotY = 0.6, spin = 0, spinV = 0, scroll = 0, scrollT = 0, tiltX = 0, tiltT = 0, tiltY = 0, tiltYT = 0;
  let last = 0, raf = 0, running = false;
  const draw = () => {
    const wide = W > 760;
    // The sphere sits to the right on wide screens (behind the page's right half), near the top on phones; the
    // surface spans about half the screen height, the longest spikes about 85%.
    const sc = wide ? 0.5 : 0.42 * Math.min(1, W / H * 2.2);
    gl.uniform2f(U('off'), wide ? 0.42 : 0.3, wide ? 0.0 : 0.52);
    gl.uniform1f(U('scale'), sc); gl.uniform1f(U('aspect'), W / H);
    const ay = rotY + spin + scroll * 0.0009 + tiltY, ax = 0.32 + tiltX;
    const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
    // R = Rx(ax) * Ry(ay), column-major
    gl.uniformMatrix3fv(U('R'), false, new Float32Array([cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]));
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const pass = (b, mode, col, alpha, ps, pt) => {
      if (!b.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, b.b);
      gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(aA); gl.vertexAttribPointer(aA, 1, gl.FLOAT, false, 16, 12);
      gl.uniform3fv(U('col'), col); gl.uniform1f(U('alpha'), alpha); gl.uniform1f(U('ps'), ps * dpr); gl.uniform1f(U('pt'), pt);
      gl.drawArrays(mode, 0, b.n);
    };
    pass(B.lines, gl.LINES, text, 0.9, 1, 0);
    pass(B.pts, gl.POINTS, text, 0.8, wide ? 2.2 : 1.9, 1);
    pass(B.tips, gl.POINTS, text, 1, wide ? 3 : 2.5, 1);
    pass(B.acc, gl.POINTS, accent, 1, wide ? 4.4 : 3.6, 1);
  };
  const frame = now => {
    raf = 0;
    if (!running) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    if (now - last < 32) { raf = requestAnimationFrame(frame); return; }   // ~30 fps
    last = now;
    rotY += dt * 0.045;
    spinV *= Math.pow(0.04, dt); spin += spinV * dt;
    scroll += (scrollT - scroll) * Math.min(1, dt * 4);
    tiltX += (tiltT - tiltX) * Math.min(1, dt * 2.5); tiltY += (tiltYT - tiltY) * Math.min(1, dt * 2.5);
    draw();
    raf = requestAnimationFrame(frame);
  };
  const play = () => { if (S.still || document.hidden) { running = false; draw(); return; } if (!running) { running = true; last = 0; raf = requestAnimationFrame(frame); } };
  const onScroll = () => { scrollT = scrollY; if (S.still) draw(); };
  const onHash = () => { if (!S.still) spinV += 1.1; };
  const onMove = e => { tiltT = (e.clientY / H - 0.5) * 0.12; tiltYT = (e.clientX / W - 0.5) * 0.16; };
  const onVis = () => play();
  const onTheme = () => { text = rgb('var(--text, #efe9de)'); accent = rgb('var(--accent, #e8573b)'); draw(); };
  addEventListener('resize', resize); addEventListener('scroll', onScroll, { passive: true }); addEventListener('hashchange', onHash);
  addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('visibilitychange', onVis);
  const mo = new MutationObserver(onTheme); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-mode', 'class'] });
  S = {
    still, kick: () => play(),
    stop() {
      running = false; cancelAnimationFrame(raf); mo.disconnect();
      removeEventListener('resize', resize); removeEventListener('scroll', onScroll); removeEventListener('hashchange', onHash);
      removeEventListener('pointermove', onMove); document.removeEventListener('visibilitychange', onVis);
      gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.remove();
    },
  };
  resize(); scrollT = scroll = scrollY; play();
}

export function stopField() { if (S) { S.stop(); S = null; } }
