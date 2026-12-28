import { memo, useEffect, useRef, useState } from 'react';

/* The evidence ring: a scroll story in seven scenes. A ring woven from glowing strands (three.js, the same vendored copy the atlas uses)
   moves through the scenes while each one sets its own background. Every number here is Evidara's real Validator
   rubric (js/validator.js Q_DOMAINS, weights sum to 100). Nothing on this page scores a paper by itself: the
   Validate tab hands the paper to the Validator in the app, which reads it and quotes its evidence. */

const APP = './app.html';
const here = p => new URL(p, window.location.href).href;

// [domain, weight, the question it asks, pattern]
export const DOMAINS = [
  ['Design & internal validity', 28, 'Could bias or confounding explain the result?', 'p-dots'],
  ['Statistical validity', 18, 'Do the analysis and the sample size fit the question?', 'p-grid'],
  ['Reporting completeness', 16, 'Is everything you need to judge it actually written down?', 'p-stripes'],
  ['Transparency & reproducibility', 11, 'Could someone else repeat it: registration, data, code?', 'p-rings'],
  ['Outcome & measurement quality', 9, 'Were the right outcomes chosen, and measured well?', 'p-dots'],
  ['Interpretation & limitations', 8, 'Do the conclusions stay within the data and admit the limits?', 'p-stripes'],
  ['Novelty & contribution', 5, 'What does it add to what we already knew?', 'p-grid'],
  ['Cross-section consistency', 5, 'Do the abstract, results and tables tell the same story?', 'p-rings'],
];

const SCENES = [
  ['Question', '#030806'], ['Read', '#05100c'], ['Open up', '#020504'], ['Appraise', '#030806'],
  ['Learn', '#05100c'], ['Summarise', '#020504'], ['Build', '#05100c'],
];
// Ring pose per scene: x (-1..1 of the half width), y, size, tilt, turn.
const K = [[.12, 0, 1.2, .25, -.55], [0, 0, 1.15, .05, .6], [0, 0, 1.3, .1, 1.15], [.5, -.05, 1.55, .15, -.5], [0, 2.6, .3, 1.2, 0], [.55, 0, 2.2, .2, -.4], [1.6, 1, .4, .4, 1]];

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------- the three.js ring: glowing strands */
async function mountRing(canvas, stage, getPose) {
  const THREE = await import(/* @vite-ignore */ here('./vendor/three/three.module.min.js'));
  const still = reduced();
  const small = window.matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  const R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  R.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 2));
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, .1, 50); cam.position.z = 10;
  const ring = new THREE.Group(); sc.add(ring);

  // A thick ring woven from closed strands. Each strand winds round the tube a whole number of times, so it closes on
  // itself; two families wind opposite ways and cross like a weave. Every strand sits at its own depth in the tube.
  const S = small ? 150 : 300, P = small ? 260 : 380, MAJ = 1.15, TUBE = .36;
  const pos = new Float32Array(S * P * 3), tAt = new Float32Array(S * P), seed = new Float32Array(S * P), idx = new Uint32Array(S * P * 2);
  let rnd = 7; const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  for (let s = 0, v = 0, e = 0; s < S; s++) {
    const fam = s % 2, turns = fam ? 3 : -2, v0 = rand() * 6.2832, depth = TUBE * (.35 + .65 * Math.sqrt(rand())), sd = rand(), wob = .02 + .03 * rand(), wf = 5 + Math.floor(rand() * 6);
    for (let p = 0; p < P; p++, v++) {
      const t = p / P, u = t * 6.2832, a = v0 + turns * u, r = depth * (1 + wob * Math.sin(wf * u + sd * 6.28)), rr = MAJ + r * Math.cos(a);
      pos[v * 3] = rr * Math.cos(u); pos[v * 3 + 1] = rr * Math.sin(u); pos[v * 3 + 2] = r * Math.sin(a);
      tAt[v] = t; seed[v] = sd;
      idx[e++] = v; idx[e++] = s * P + ((p + 1) % P);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aT', new THREE.BufferAttribute(tAt, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const uni = { uTime: { value: 0 }, uReveal: { value: still ? 2 : 0 }, uGain: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float aT; attribute float aSeed; varying float vT; varying float vSeed; varying float vDepth;
      void main(){ vT = aT; vSeed = aSeed; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDepth = clamp((-mv.z - 8.4) / 3.2, 0.0, 1.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; uniform float uReveal; uniform float uGain; varying float vT; varying float vSeed; varying float vDepth;
      void main(){
        float k = vT * .82 + vSeed * .18;                       // where this point falls in the trace-in
        if (k > uReveal) discard;
        float head = smoothstep(.07, 0., uReveal - k) * step(uReveal, 1.05); // the bright drawing tip while tracing
        float p = fract(vT * 3. - uTime * (.05 + .07 * vSeed) + vSeed * 9.);  // pulses running along the strand
        float pulse = smoothstep(0., .015, p) * pow(1. - p, 7.);
        float g = .12 + pulse * 1.5 + head * 1.2;
        vec3 col = mix(vec3(.03, .22, .13), vec3(.2, .83, .52), clamp(g, 0., 1.));
        col = mix(col, vec3(.85, 1., .92), clamp(pulse * pulse * 1.4 + head * .6, 0., 1.));
        float fade = mix(1., .35, vDepth);                       // the far side of the ring is dimmer
        gl_FragColor = vec4(col * g * fade * uGain, 1.);
      }`,
  });
  ring.add(new THREE.LineSegments(geo, mat));

  let mx = 0, my = 0, cur = null, raf = 0, on = false, hidAt = null, t0 = 0;
  const onMove = e => { mx = e.clientX / window.innerWidth - .5; my = e.clientY / window.innerHeight - .5; };
  window.addEventListener('pointermove', onMove, { passive: true });
  const size = () => { const w = stage.clientWidth, h = stage.clientHeight; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  const ro = new ResizeObserver(size); ro.observe(stage); size();
  const GAIN = [1, 1, 1.25, 1.1, 1, 1.15, 1];   // scene 3 ("Look inside it") burns brightest
  const frame = t => {
    if (!t0) t0 = t;
    const { at, f } = getPose();
    const a = K[at], b = K[Math.min(at + 1, K.length - 1)], e = f * f * (3 - 2 * f), v = a.map((n, i) => n + (b[i] - n) * e), half = 2.68;
    if (cam.aspect < .9) { v[0] *= .15; v[2] *= .55 * (at < 4 ? 1 : .8); v[1] += .75; }
    const goal = [v[0] * half * cam.aspect, v[1], v[2], v[3], v[4]];
    cur = cur && !still ? cur.map((n, i) => n + (goal[i] - n) * .08) : goal;
    ring.position.set(cur[0], cur[1], 0); ring.scale.setScalar(cur[2]);
    ring.rotation.set(cur[3] + (still ? 0 : my * .3), cur[4] + (still ? 0 : mx * .5), -.15 + (still ? 0 : (t - t0) * .00004));
    if (!still) { ring.position.y += Math.sin(t * .001) * .05; uni.uTime.value = (t - t0) / 1000; uni.uReveal.value = Math.min(2, (t - t0) / 2600); }
    const sceneNow = Math.round(at + f);
    uni.uGain.value += (GAIN[sceneNow] - uni.uGain.value) * .06;
    // Scenes 5 and 7 fade the canvas out (CSS, .5s): keep the pose moving but stop drawing once it is invisible.
    if (sceneNow === 4 || sceneNow === 6) hidAt ??= t; else hidAt = null;
    if (hidAt === null || t - hidAt < 600) R.render(sc, cam);
    if (on) raf = requestAnimationFrame(frame);
  };
  return {
    run(v) { if (v === on) return; on = v; cancelAnimationFrame(raf); if (on) raf = requestAnimationFrame(frame); },
    destroy() { on = false; cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('pointermove', onMove); geo.dispose(); mat.dispose(); R.dispose(); },
  };
}

/* ---------------------------------------------------------------- laptop demo */
const DESIGNS = [
  ['Does a treatment work?', 'Randomised controlled trial', 'CONSORT', 'Conceal the allocation and register the trial before the first patient is enrolled.'],
  ['Does an exposure raise risk?', 'Cohort or case-control study', 'STROBE', 'A cohort suits a rare exposure; a case-control study suits a rare outcome.'],
  ['How accurate is a test?', 'Diagnostic accuracy study', 'STARD', 'Compare the test with a reference standard, read blind to each other.'],
  ['What do existing studies show?', 'Systematic review', 'PRISMA', 'Register the protocol and set the eligibility criteria before you search.'],
];
const QUIZ = [
  ['What does an intention-to-treat analysis include?', ['Everyone as randomised', 'Only those who finished'], 'It keeps the balance that randomisation created.'],
  ['A 95% CI for a risk ratio includes 1. At the 5% level this is usually:', ['Not statistically significant', 'Proof of no effect'], 'The data stay compatible with no difference, which is not the same as proving it.'],
  ['Which reporting guideline covers systematic reviews?', ['PRISMA', 'STROBE'], 'STROBE is for observational studies.'],
  ['In a meta-analysis, what does I² describe?', ['How much of the variation is between-study difference', 'The size of the pooled effect'], 'I² is about consistency; the pooled estimate and its interval give the size.'],
  ['Why register a trial before it starts?', ['So outcomes cannot be quietly switched later', 'Journals pay for registered trials'], 'Registration fixes the planned outcomes in public, so selective reporting shows.'],
];

// 2D ring of the eight domains; each segment's thickness is its weight.
const RubricRing = memo(function RubricRing() {
  const cv = useRef(null);
  useEffect(() => {
    const c = cv.current, g = c.getContext('2d'), still = reduced();
    // The torus never changes shape, so its points are built once; each frame only rotates them.
    const NU = 160, NV = 14, N = NU * NV;
    const bx = new Float32Array(N), by = new Float32Array(N), bz = new Float32Array(N), bk = new Uint8Array(N);
    const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N), order = Array.from({ length: N }, (_, i) => i);
    for (let i = 0, p = 0, k = 0, acc = DOMAINS[0][1]; i < NU; i++) {
      while (i / NU * 100 >= acc && k < DOMAINS.length - 1) acc += DOMAINS[++k][1];
      const u = i / NU * 6.283, tube = 14 + DOMAINS[k][1] * 1.5, cu = Math.cos(u), su = Math.sin(u);
      for (let j = 0; j < NV; j++, p++) { const v = j / NV * 6.283, r = 180 + tube * Math.cos(v); bx[p] = r * cu; by[p] = r * su; bz[p] = tube * Math.sin(v); bk[p] = k; }
    }
    const byDepth = (a, b) => pz[a] - pz[b];
    let ax = .9, ay = 0, drag = null, raf = 0, vis = false;
    const draw = () => {
      if (!drag && !still) ay += .005;
      const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
      for (let p = 0; p < N; p++) { const x = bx[p], y = by[p], z = bz[p], z1 = z * cy - x * sy; px[p] = x * cy + z * sy; py[p] = y * cx - z1 * sx; pz[p] = y * sx + z1 * cx; }
      order.sort(byDepth);
      g.clearRect(0, 0, 600, 600);
      for (let n = 0; n < N; n++) { const p = order[n], z = pz[p], f = 700 / (700 - z); g.globalAlpha = Math.max(.2, Math.min(1, .6 + z / 400)); g.fillStyle = bk[p] % 2 ? '#2dd4bf' : '#34d386'; g.beginPath(); g.arc(300 + px[p] * f, 300 + py[p] * f, 4.2 * f, 0, 7); g.fill(); }
      if (vis && !still) raf = requestAnimationFrame(draw);
    };
    const io = new IntersectionObserver(([e]) => { vis = e.isIntersecting; cancelAnimationFrame(raf); if (vis) raf = requestAnimationFrame(draw); });
    io.observe(c); draw();
    c.onpointerdown = e => { drag = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); };
    c.onpointermove = e => { if (!drag) return; ay += (e.clientX - drag[0]) * .01; ax += (e.clientY - drag[1]) * .01; drag = [e.clientX, e.clientY]; if (still) draw(); };
    c.onpointerup = c.onpointercancel = () => (drag = null);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, []);
  return <canvas ref={cv} width="600" height="600" className="rs-ringcv" aria-label="A ring of Evidara's eight quality domains; each segment is as thick as its weight. Drag to turn it." role="img" />;
});

// A DOI, PMID, PMCID or OpenAlex id goes straight to the Validator; anything else is a topic for the Research hub.
export function paperLink(raw) {
  const s = raw.trim();
  if (!s) return '';
  const id = /^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test(s) || /^(PMC)?\d{5,9}$/i.test(s) || /^(oa:|openalex:)?W\d{4,}$/i.test(s);
  return id ? `${APP}#validate/${encodeURIComponent(s)}` : `${APP}#hub?q=${encodeURIComponent(s)}`;
}

function Laptop({ tab, setTab }) {
  const mac = useRef(null);
  const [paper, setPaper] = useState('');
  const [q, setQ] = useState(0);
  const [n, setN] = useState(0), [ans, setAns] = useState(null);
  const [pico, setPico] = useState({ p: '', i: '', c: '', o: '' }), [draft, setDraft] = useState(''), [copied, setCopied] = useState('Copy draft');
  const tabs = ['Validate', 'Design', 'Learn', 'Build'];
  useEffect(() => {
    if (reduced() || !window.matchMedia('(min-width: 721px) and (hover: hover)').matches) return;
    const st = mac.current.parentElement, m = mac.current;
    const f = e => { if (e.target.closest('.rs-screen')) return; const r = m.getBoundingClientRect(); m.style.setProperty('--ry', ((e.clientX - r.left) / r.width - .5) * 10 + 'deg'); m.style.setProperty('--rx', (8 - ((e.clientY - r.top) / r.height - .5) * 8) + 'deg'); };
    st.addEventListener('pointermove', f); return () => st.removeEventListener('pointermove', f);
  }, []);
  const go = e => { e.preventDefault(); const u = paperLink(paper); if (u) window.location.href = u; };
  const item = QUIZ[n], opts = item[1].map((t, i) => [t, i === 0]); if (n % 2) opts.reverse();
  const v = (k, d) => pico[k].trim() || `[${d}]`;
  const write = () => { setCopied('Copy draft'); setDraft(`Question: In ${v('p', 'population')}, does ${v('i', 'intervention')}, compared with ${v('c', 'comparison')}, change ${v('o', 'outcome')}?\n\nNext: eligibility criteria, sample size, ethics approval, registration, analysis plan.`); };
  const copy = async () => { try { await navigator.clipboard.writeText(draft); setCopied('Copied'); } catch { setCopied('Select the text and copy it'); } };
  const d = DESIGNS[q];
  return (
    <div className="rs-stagebox">
      <div className="rs-mac" ref={mac}>
        <div className="rs-lid"><div className="rs-screen">
          <div className="rs-bar" role="tablist" aria-label="Try Evidara">
            <span className="rs-lights" aria-hidden="true"><i /><i /><i /></span>
            {tabs.map((t, i) => <button key={t} type="button" role="tab" id={`rs-tab-${i}`} aria-controls={`rs-pane-${i}`} aria-selected={tab === i} tabIndex={tab === i ? 0 : -1} className="rs-tab" onClick={() => setTab(i)}
              onKeyDown={e => { const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (k) { const j = (tab + k + 4) % 4; setTab(j); document.getElementById(`rs-tab-${j}`)?.focus(); } }}>{t}</button>)}
          </div>
          <div className="rs-pane" role="tabpanel" id="rs-pane-0" aria-labelledby="rs-tab-0" hidden={tab !== 0}>
            <div><h3>The rubric, as a ring</h3><RubricRing /></div>
            <form onSubmit={go}>
              <label htmlFor="rs-paper" className="rs-lab">DOI, PMID, PMCID or a title</label>
              <input id="rs-paper" value={paper} onInput={e => setPaper(e.target.value)} placeholder="e.g. 10.1136/bmj.n71 or PMC1234567" autoComplete="off" />
              <button className="rb p-dots" type="submit" disabled={!paper.trim()}>Check this paper</button>
              <p className="rs-note">An id opens the Validator, which reads the open full text and quotes the sentence behind every judgment. A title opens a search first.</p>
              <div className="rs-meters">{DOMAINS.map(([nm, w]) => <div key={nm} className="rs-meter"><span>{nm}</span><b style={{ '--v': `${w / 28 * 100}%` }} /><span>{w}</span></div>)}</div>
              <p className="rs-note">Weights out of 100, as the Validator uses them.</p>
            </form>
          </div>
          <div className="rs-pane" role="tabpanel" id="rs-pane-1" aria-labelledby="rs-tab-1" hidden={tab !== 1}>
            <div><h3>What are you asking?</h3><select value={q} onChange={e => setQ(+e.target.value)} aria-label="Research question">{DESIGNS.map((x, i) => <option key={i} value={i}>{x[0]}</option>)}</select></div>
            <div aria-live="polite"><h3>{d[1]}</h3><p>Report it with <strong>{d[2]}</strong>.</p><p className="mt-2">{d[3]}</p><a className="rb p-stripes mt-5" href={`${APP}#builder`}>Plan it in the Idea builder</a></div>
          </div>
          <div className="rs-pane" role="tabpanel" id="rs-pane-2" aria-labelledby="rs-tab-2" hidden={tab !== 2}>
            <div><p className="rs-lab">Question {n + 1} of {QUIZ.length}</p><h3>{item[0]}</h3><div className="rs-row">{opts.map(([t, ok]) => <button key={t} type="button" className="rb" onClick={() => setAns(ok)}>{t}</button>)}</div></div>
            <div aria-live="polite">{ans !== null && <><p><strong>{ans ? 'Correct.' : 'Not quite.'}</strong> {item[2]}</p><button type="button" className="rb p-grid mt-4" onClick={() => { setN((n + 1) % QUIZ.length); setAns(null); }}>Next question</button></>}
              <a className="rs-link" href={`${APP}#learn`}>More in Learn</a></div>
          </div>
          <div className="rs-pane" role="tabpanel" id="rs-pane-3" aria-labelledby="rs-tab-3" hidden={tab !== 3}>
            <div><h3>Protocol starter</h3>
              {[['p', 'Population, e.g. adult athletes'], ['i', 'Intervention'], ['c', 'Comparison'], ['o', 'Outcome']].map(([k, ph]) => <input key={k} aria-label={ph.split(',')[0]} placeholder={ph} value={pico[k]} onInput={e => setPico({ ...pico, [k]: e.target.value })} />)}
              <button type="button" className="rb p-rings" onClick={write}>Write my question</button></div>
            <div><textarea rows="8" aria-label="Your draft" value={draft} onInput={e => setDraft(e.target.value)} placeholder="Your question appears here" />
              <div className="rs-row"><button type="button" className="rb" onClick={copy} disabled={!draft}>{copied}</button><a className="rs-link" href={`${APP}#builder`}>Continue in the Idea builder</a></div></div>
          </div>
        </div></div>
        <div className="rs-base" aria-hidden="true" />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the story */
export function RingStory() {
  const root = useRef(null), stage = useRef(null), cv = useRef(null);
  const pose = useRef({ at: 0, f: 0 });
  const [scene, setScene] = useState(0), [pick, setPick] = useState(3), [tab, setTab] = useState(0), [gl, setGl] = useState(true);

  useEffect(() => {
    const el = root.current, secs = [...el.querySelectorAll('.rs-s')];
    let last = -1;
    const onScroll = () => {
      const y = -el.getBoundingClientRect().top + 1; let at = 0;
      secs.forEach((s, i) => { if (y >= s.offsetTop) at = i; });
      const f = at < secs.length - 1 ? Math.min(1, Math.max(0, (y - secs[at].offsetTop) / (secs[at + 1].offsetTop - secs[at].offsetTop))) : 0;
      pose.current = { at, f };
      const c = Math.round(at + f);
      if (c !== last) { last = c; setScene(c); }
    };
    window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('resize', onScroll); onScroll();
    let ctl, off = false, vis = false;
    const io = new IntersectionObserver(([e]) => { vis = e.isIntersecting; ctl?.run(vis); });
    io.observe(el);
    mountRing(cv.current, stage.current, () => pose.current)
      .then(c => { if (off) c.destroy(); else { ctl = c; c.run(vis); } })
      .catch(() => !off && setGl(false));
    return () => { off = true; io.disconnect(); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); ctl?.destroy(); };
  }, []);

  const [name, bg] = SCENES[scene];
  const toLaptop = i => { setTab(i); root.current.querySelector('.rs-mac')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' }); };

  return (
    <section id="ring" ref={root} aria-label="How Evidara reads a paper" className="rs" style={{ backgroundColor: bg }}>
      <div ref={stage} className="rs-stage" aria-hidden="true">
        <div className="rs-glow" style={{ opacity: scene === 0 ? 1 : 0 }} />
        {gl && <canvas ref={cv} style={{ opacity: scene === 4 || scene === 6 ? 0 : 1 }} />}
        <span className="rs-where" style={{ opacity: scene === 6 ? 0 : undefined }}>{String(scene + 1).padStart(2, '0')} / 07 · {name}</span>
      </div>

      <div className="rs-s rs-s0"><div className="wrap">
        <div>
          <p className="rs-kicker"><i aria-hidden="true" />Free · 24 open sources · no patient data</p>
          <h1 className="mt-5">Evidara<span className="rs-glowtxt">.</span></h1>
        </div>
        <div className="rs-lead">
          <p>Read the research, check every claim. Search 24 open sources, read any paper against eight quality domains, and trace every number to its record.</p>
          <div className="rs-row mt-6"><a className="rb rb-solid" href={`${APP}#feed`}>Start exploring</a><button type="button" className="rb" onClick={() => toLaptop(0)}>Check a paper</button></div>
        </div>
      </div></div>

      <div className="rs-s"><div className="wrap rs-duo"><h2>Most tools turn a paper into a <span className="rs-glowtxt">score.</span></h2><p>A number alone can’t show what was missing, or why it matters to your patient.</p></div></div>

      <div className="rs-s"><div className="wrap"><h2>Look<br /><span className="rs-glowtxt">inside</span> it.</h2></div></div>

      <div className="rs-s"><div className="wrap"><h2>Your paper, in one view.</h2><div className="rs-big">8</div><p className="rs-p">quality domains, each weighted and each with its reasons, quoted from the paper itself. A picture of the study, not a verdict on it.</p></div></div>

      <div className="rs-s"><div className="wrap">
        <h2 className="text-center"><span className="rs-glowtxt">Eight</span> questions for any study.</h2>
        <div className="rs-arc" role="group" aria-label="The eight domains">
          {DOMAINS.map((d, i) => <button key={d[0]} type="button" className={d[3]} aria-label={d[0]} aria-pressed={pick === i} style={{ '--d': i - pick, '--a': Math.abs(i - pick) }} onClick={() => setPick(i)} onMouseEnter={() => setPick(i)} />)}
        </div>
        <p className="rs-dn">{DOMAINS[pick][0]}</p>
        <p className="rs-dt" aria-live="polite">{DOMAINS[pick][2]} <span className="rs-w">{DOMAINS[pick][1]} of 100 points</span></p>
      </div></div>

      <div className="rs-s"><div className="wrap"><div className="rs-glass">
        <h2>One calm view.</h2>
        <svg viewBox="0 0 300 120" role="img" aria-label="The eight domain weights as bars: 28, 18, 16, 11, 9, 8, 5 and 5">
          {DOMAINS.map(([nm, w], i) => <rect key={nm} x={i * 37.5 + 4} y={116 - w * 4} width="29" height={w * 4} rx="4" fill={i % 2 ? '#2dd4bf' : '#34d386'} />)}
        </svg>
        <p>The real weights, from design to consistency. Strengths, gaps and your next step sit side by side, each with the sentence it came from.</p>
      </div></div></div>

      <div className="rs-s rs-end" id="try"><div className="wrap">
        <h2>Then, <span className="rs-glowtxt">build</span> on it.</h2>
        <div className="rs-row">
          <button type="button" className="rb p-dots" onClick={() => toLaptop(0)}>Check a paper</button>
          <button type="button" className="rb p-stripes" onClick={() => toLaptop(1)}>Design a study</button>
          <button type="button" className="rb p-grid" onClick={() => toLaptop(2)}>Test yourself</button>
          <button type="button" className="rb p-rings" onClick={() => toLaptop(3)}>Build a protocol</button>
        </div>
        <Laptop tab={tab} setTab={setTab} />
      </div></div>
    </section>
  );
}
