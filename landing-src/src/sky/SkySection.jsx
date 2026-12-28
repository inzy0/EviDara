// @ts-check
import { useEffect, useRef, useState } from 'react';
import { HORIZON, LENGTH_VH, MOMENTS, SCRUB, SUN, numAt, paletteAt } from './config.js';

/* Sunset to sunrise. One tall section; its stage sticks to the screen (native scrolling, no scroll-jacking) while a
   scrubbed GSAP ScrollTrigger timeline turns scroll into one progress value. That value goes to the WebGL sky
   (src/sky/mountSky.js) and to the text tweens; nothing re-renders per frame.
   - Reduced motion, no WebGL, or a lost WebGL context: four calm static scenes in CSS gradients, same text.
   - GSAP and three.js load only when the section is about a screen and a half away. */

const here = p => new URL(p, window.location.href).href;
const rgba = (c, a = 1) => `rgba(${c.map(v => Math.round(v * 255)).join(',')},${a})`;

/** A static CSS picture of the sky at progress p (fallback and pre-load backdrop). @param {number} p */
export function sceneCss(p, phone = false) {
  const pal = paletteAt(p), sun = numAt(SUN, p), hz = 50 - (phone ? HORIZON.phone : HORIZON.desktop) * 100;
  const layers = [];
  if (sun.y > -0.03) {
    const sx = 50 + sun.x * 50, sy = hz - sun.y * 100, core = pal.glow.map(v => v * 0.45 + 0.55);
    layers.push(`radial-gradient(circle at ${sx}% ${sy}%, ${rgba(core)} 0 4.2vh, ${rgba(pal.glow, 0.5)} 4.8vh, ${rgba(pal.glow, 0)} 38vh)`);
  }
  layers.push(`linear-gradient(to bottom, ${rgba(pal.zenith)} 0%, ${rgba(pal.horizon)} ${hz}%, ${rgba(pal.water)} ${hz}%, ${rgba(pal.water.map(v => v * 0.55))} 100%)`);
  return { backgroundImage: layers.join(','), '--sky-hz': hz + '%', '--sky-line': rgba(pal.line) };
}

/** Ink for a static scene: light text unless the upper sky is bright. @param {number} p */
const staticTone = p => { const pal = paletteAt(p); const l = pal.zenith.map((z, i) => z * 0.6 + pal.horizon[i] * 0.4); return (0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]) > 0.42 ? 'light' : 'dark'; };

function Moment({ m }) {
  return (
    <article className={`sky-m sky-${m.align}`} data-id={m.id} aria-labelledby={`sky-${m.id}`}>
      <p className="sky-eye"><span className="sky-ln"><span>{m.eyebrow}</span></span></p>
      <h3 id={`sky-${m.id}`} className="sky-h">{m.lines.map(l => <span key={l} className="sky-ln"><span>{l}</span></span>)}</h3>
      <p className="sky-body"><span className="sky-ln"><span>{m.body}</span></span></p>
    </article>
  );
}

export function SkySection() {
  const [mode, setMode] = useState(/** @type {'anim'|'static'} */ ('anim'));
  const sec = useRef(/** @type {HTMLElement|null} */ (null)), stage = useRef(/** @type {HTMLDivElement|null} */ (null)), cv = useRef(/** @type {HTMLCanvasElement|null} */ (null));

  // choose the mode: reduced motion or no WebGL -> static scenes
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const gl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
    const pick = () => setMode(mq.matches || !gl ? 'static' : 'anim');
    pick(); mq.addEventListener('change', pick);
    return () => mq.removeEventListener('change', pick);
  }, []);

  useEffect(() => {
    if (mode !== 'anim') return;
    const el = sec.current, st = stage.current, canvas = cv.current;
    if (!el || !st || !canvas) return;
    let dead = false, ctx = null, sky = null, ST = null, main = null, roDoc = null, active = false, onScreen = false, light = false;
    const html = document.documentElement;
    const weak = (navigator.hardwareConcurrency || 8) <= 4 || matchMedia('(pointer: coarse)').matches || window.innerWidth < 760;
    const runNow = () => sky?.run(onScreen && !document.hidden);
    const onVis = () => runNow();
    const navTone = () => { if (active && light) html.dataset.sky = 'light'; else delete html.dataset.sky; };

    const start = async () => {
      const [{ gsap }, { ScrollTrigger }, THREE] = await Promise.all([
        import('gsap'), import('gsap/ScrollTrigger'), import(/* @vite-ignore */ here('./vendor/three/three.module.min.js'))]);
      if (dead) return;
      gsap.registerPlugin(ScrollTrigger); ST = ScrollTrigger;
      sky = mountSky(THREE, canvas, {
        weak,
        onTone: (ink, isLight) => { st.style.setProperty('--sky-ink', ink); st.dataset.tone = isLight ? 'light' : 'dark'; light = isLight; navTone(); },
        onLost: () => { if (!dead) setMode('static'); },
      });
      st.classList.add('is-live');
      ctx = gsap.context(() => {
        const state = { p: 0 };
        const tl = gsap.timeline({ defaults: { ease: 'none' }, scrollTrigger: {
          trigger: el, start: 'top top', end: 'bottom bottom', scrub: SCRUB,  // values are absolute: no invalidateOnRefresh (it would drop the hidden start state of later lines)
         
          onToggle: self => { active = self.isActive; navTone(); },
        } });
        main = tl.scrollTrigger;
        tl.to(state, { p: 1, duration: 1, onUpdate: () => sky.setProgress(state.p) }, 0);
        // each moment: lines rise in, hold, then leave upwards
        for (const m of MOMENTS) {
          const lines = st.querySelectorAll(`[data-id="${m.id}"] .sky-ln > span`);
          const [a, b, c, d] = m.at;
          if (b > a) tl.fromTo(lines, { yPercent: 110, opacity: 0 }, { yPercent: 0, opacity: 1, duration: (b - a) * 0.6, stagger: { amount: (b - a) * 0.4 }, ease: 'power2.out' }, a);
          if (c < 1) tl.to(lines, { yPercent: -45, opacity: 0, duration: (d - c) * 0.7, stagger: { amount: (d - c) * 0.3 }, ease: 'power1.in' }, c);
        }
        tl.fromTo(st.querySelector('.sky-fade'), { opacity: 0 }, { opacity: 1, duration: 0.03 }, 0.97);
        // render only while the section is on screen
        ScrollTrigger.create({ trigger: el, start: 'top bottom', end: 'bottom top', onToggle: self => { onScreen = self.isActive; runNow(); } });
      }, el);
      // content above can change height after load (atlas, images): keep trigger positions true
      let tmo = 0; let lastH = document.documentElement.scrollHeight;
      roDoc = new ResizeObserver(() => { const H = document.documentElement.scrollHeight; if (Math.abs(H - lastH) < 2) return; lastH = H; clearTimeout(tmo); tmo = setTimeout(() => ScrollTrigger.refresh(), 150); });
      roDoc.observe(document.body);
      document.addEventListener('visibilitychange', onVis);
      // read-only hook for the Playwright check (tests/sky.check.mjs)
      window.__sky = { stats: () => sky?.stats(), progress: () => main?.progress, start: () => main?.start, end: () => main?.end };
    };

    let mountSky;
    const io = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return;
      io.disconnect();
      import('./mountSky.js').then(M => { mountSky = M.mountSky; return start(); }).catch(err => { console.warn('sky', err); if (!dead) setMode('static'); });
    }, { rootMargin: '150% 0px' });
    io.observe(el);

    return () => {
      dead = true; io.disconnect(); roDoc?.disconnect(); document.removeEventListener('visibilitychange', onVis);
      ctx?.revert(); sky?.dispose(); delete html.dataset.sky; delete window.__sky; st.classList.remove('is-live');
      if (ST) ST.refresh();
    };
  }, [mode]);

  // static scenes: tell the overhead panel when a bright scene is under it
  useEffect(() => {
    if (mode !== 'static') return;
    const html = document.documentElement;
    const check = () => {
      const under = [...document.querySelectorAll('.sky-scene')].find(e => { const r = e.getBoundingClientRect(); return r.top <= 40 && r.bottom > 40; });
      if (under && under.getAttribute('data-tone') === 'light') html.dataset.sky = 'light'; else delete html.dataset.sky;
    };
    check(); window.addEventListener('scroll', check, { passive: true });
    return () => { window.removeEventListener('scroll', check); delete html.dataset.sky; };
  }, [mode]);

  const lenVars = { '--sky-len-d': LENGTH_VH.desktop + 'vh', '--sky-len-p': LENGTH_VH.phone + 'vh' };

  if (mode === 'static') {
    return (
      <section id="sky" className="sky" data-mode="static" aria-labelledby="sky-title">
        <h2 id="sky-title" className="sr-only">From dusk to sunrise</h2>
        {MOMENTS.map(m => { const p = Math.min(1, (m.at[1] + m.at[2]) / 2); return (
          <div key={m.id} className="sky-scene" data-tone={staticTone(p)} style={sceneCss(p)}>
            <span className="sky-hline" aria-hidden="true" />
            <Moment m={m} />
          </div>); })}
      </section>
    );
  }

  return (
    <section id="sky" ref={sec} className="sky" data-mode="anim" style={lenVars} aria-labelledby="sky-title">
      <h2 id="sky-title" className="sr-only">From dusk to sunrise</h2>
      <div ref={stage} className="sky-stage" data-tone={staticTone(0)} style={{ '--sky-ink': staticTone(0) === 'light' ? '#17110c' : '#fbf6ee' }}>
        <div className="sky-backdrop" style={sceneCss(0)} aria-hidden="true"><span className="sky-hline" /></div>
        <canvas ref={cv} className="sky-cv" aria-hidden="true" />
        {MOMENTS.map(m => <Moment key={m.id} m={m} />)}
        <div className="sky-fade" aria-hidden="true" />
      </div>
    </section>
  );
}

