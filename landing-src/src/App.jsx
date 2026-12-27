import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  Search, ShieldCheck, Orbit, FlaskConical, Clapperboard, BookOpenCheck, ArrowRight, Menu, X, Sparkles, Database, Lock, Scale,
  Upload, Send, CheckCircle2, Loader2, Github, Map, Microscope, FileCheck2, Radio, ArrowUpRight,
} from 'lucide-react';

gsap.registerPlugin(ScrollTrigger);

const APP = '../app.html';
const API = 'https://evidara-api.evidara-health.workers.dev';
const img = (id, w = 1600) => `https://images.unsplash.com/photo-${id}?w=${w}&q=70&auto=format&fit=crop`;
const IMG = { hero: '1576086213369-97a306d36557', lab: '1532187863486-abf9dbad1b69', brain: '1559757175-5700dde675bc', team: '1581093450021-4a7360e9a6b5', clinic: '1576091160550-2173dba999ef' };

/* ---------------------------------------------------------------- logo */
function Logo({ small }) {
  return (
    <a href="#top" className="flex items-center gap-2.5 group" aria-label="Evidara, back to top">
      <span className={`grid place-items-center rounded-xl bg-coral font-display font-extrabold text-white shadow-[0_8px_30px_-8px_rgba(232,87,59,.8)] ${small ? 'h-8 w-8 text-[11px]' : 'h-10 w-10 text-[13px]'}`}>EV</span>
      <span className={`font-display font-extrabold tracking-tight ${small ? 'text-base' : 'text-lg'}`}>Evidara</span>
    </a>
  );
}

/* ---------------------------------------------------------------- 1 navbar */
const NAV = [['Features', '#features'], ['How it works', '#protocol'], ['Tools', '#services'], ['Trust', '#trust'], ['Contact', '#contact']];
function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const f = () => setScrolled(window.scrollY > 40); f(); window.addEventListener('scroll', f, { passive: true }); return () => window.removeEventListener('scroll', f); }, []);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; }, [open]);
  return (
    <>
      <header className="fixed inset-x-0 top-4 z-50 flex justify-center px-4">
        <nav className={`flex w-full max-w-5xl items-center justify-between rounded-full px-4 py-2.5 transition-all duration-500 ${scrolled ? 'glass-strong shadow-[0_20px_60px_-20px_rgba(0,0,0,.8)]' : 'border border-transparent'}`} aria-label="Main">
          <Logo small />
          <ul className="hidden items-center gap-1 md:flex">
            {NAV.map(([l, h]) => <li key={h}><a href={h} className="rounded-full px-3.5 py-2 text-sm text-mute transition hover:bg-white/5 hover:text-bone">{l}</a></li>)}
          </ul>
          <div className="flex items-center gap-2">
            <a href={`${APP}#feed`} className="magnetic-btn hidden rounded-full bg-coral px-5 py-2.5 text-sm font-semibold text-white sm:inline-flex items-center gap-1.5">Open Evidara <ArrowUpRight size={15} /></a>
            <button type="button" onClick={() => setOpen(true)} className="grid h-10 w-10 place-items-center rounded-full glass md:hidden" aria-label="Open menu"><Menu size={18} /></button>
          </div>
        </nav>
      </header>
      {open && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-ink/95 px-6 pb-10 pt-6 backdrop-blur-xl fade-in md:hidden" role="dialog" aria-label="Menu">
          <div className="flex items-center justify-between"><Logo small /><button type="button" onClick={() => setOpen(false)} className="grid h-10 w-10 place-items-center rounded-full glass" aria-label="Close menu"><X size={18} /></button></div>
          <ul className="mt-14 space-y-2">
            {NAV.map(([l, h], i) => <li key={h} className="fade-in" style={{ animationDelay: `${i * 60}ms` }}><a href={h} onClick={() => setOpen(false)} className="block py-3 font-display text-3xl font-semibold">{l}</a></li>)}
          </ul>
          <a href={`${APP}#feed`} className="magnetic-btn mt-auto inline-flex items-center justify-center gap-2 rounded-full bg-coral px-6 py-4 font-semibold text-white">Open Evidara <ArrowUpRight size={17} /></a>
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- 2 hero */
function Hero() {
  const root = useRef(null);
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.from('[data-hero]', { y: 40, opacity: 0, duration: 1.1, ease: 'power3.out', stagger: 0.12, delay: 0.15 });
      gsap.from('[data-hero-img]', { scale: 1.12, duration: 2.4, ease: 'power2.out' });
    }, root);
    return () => ctx.revert();
  }, []);
  return (
    <section id="top" ref={root} className="relative flex min-h-[100dvh] items-end overflow-hidden noise">
      <img data-hero-img src={img(IMG.hero, 2000)} alt="Fluorescence microscopy of cells — the scale research works at" className="absolute inset-0 h-full w-full object-cover opacity-70" />
      <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/70 to-ink/20" />
      <div className="absolute inset-0 bg-gradient-to-r from-ink via-ink/40 to-transparent" />
      <div className="absolute inset-0 grid-bg grid-fade opacity-60" />
      <Particles />
      <div className="relative z-10 mx-auto w-full max-w-7xl px-6 pb-20 pt-36 md:px-10 md:pb-28">
        <p data-hero className="label text-coral-soft">Free · open sources · no patient data</p>
        <h1 data-hero className="mt-5 max-w-4xl font-display text-[clamp(2.6rem,7vw,6rem)] font-extrabold leading-[.92] tracking-tight">
          Read the evidence.<br /><span className="flourish text-gradient font-normal">Check</span> every claim.
        </h1>
        <p data-hero className="mt-7 max-w-xl text-lg leading-relaxed text-mute">
          Evidara searches 18 open research databases at once, verifies reference lists, puts every condition on one evidence ring and turns papers into reels — for students, clinicians and researchers, India to global.
        </p>
        <div data-hero className="mt-9 flex flex-wrap items-center gap-3">
          <a href={`${APP}#feed`} className="magnetic-btn inline-flex items-center gap-2 rounded-full bg-coral px-7 py-4 font-semibold text-white">Start exploring <ArrowRight size={18} /></a>
          <a href={`${APP}#refcheck`} className="inline-flex items-center gap-2 rounded-full glass px-7 py-4 font-semibold transition hover:bg-white/10"><FileCheck2 size={18} /> Check a reference list</a>
        </div>
        <div data-hero className="mt-14 flex flex-wrap gap-x-8 gap-y-2 label text-[10px] text-mute/80">
          {['Europe PMC', 'OpenAlex', 'Crossref', 'ClinicalTrials.gov', 'Open Targets', 'MeSH 2026', 'DOAJ', 'Zenodo'].map(s => <span key={s}>{s}</span>)}
        </div>
      </div>
    </section>
  );
}
// floating evidence nodes (top-right), the hero's themed particles
function Particles() {
  const dots = Array.from({ length: 18 }, (_, i) => ({ x: 55 + ((i * 37) % 42), y: 8 + ((i * 53) % 46), s: 4 + (i % 4) * 3, d: (i % 7) * 0.8, c: i % 3 ? 'var(--violet-soft)' : 'var(--coral-soft)' }));
  return (
    <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden="true">
      <svg className="absolute right-[-12%] top-[6%] h-[70vmin] w-[70vmin] spin-slow opacity-40" viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="88" fill="none" stroke="rgba(182,156,255,.5)" strokeWidth=".4" strokeDasharray="1 3" />
        <circle cx="100" cy="100" r="70" fill="none" stroke="rgba(232,87,59,.35)" strokeWidth=".3" />
        {Array.from({ length: 64 }, (_, i) => { const a = (i / 64) * Math.PI * 2, l = 4 + ((i * 29) % 13); return <line key={i} x1={100 + Math.cos(a) * 88} y1={100 + Math.sin(a) * 88} x2={100 + Math.cos(a) * (88 + l)} y2={100 + Math.sin(a) * (88 + l)} stroke={i % 5 ? 'rgba(182,156,255,.55)' : 'rgba(255,138,107,.8)'} strokeWidth="1.2" />; })}
      </svg>
      {dots.map((p, i) => <span key={i} className="float-y absolute rounded-full" style={{ left: `${p.x}%`, top: `${p.y}%`, width: p.s, height: p.s, background: p.c, animationDelay: `${p.d}s`, boxShadow: `0 0 14px ${p.c}` }} />)}
    </div>
  );
}

/* ---------------------------------------------------------------- 3 features */
function useReveal(sel = '[data-reveal]') {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.utils.toArray(sel).forEach(el => gsap.from(el, { y: 50, opacity: 0, duration: 0.9, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 85%' } }));
    }, ref);
    return () => ctx.revert();
  }, [sel]);
  return ref;
}
function SectionHead({ k, title, flourish, sub }) {
  return (
    <div data-reveal className="mx-auto mb-14 max-w-3xl text-center">
      <p className="label text-coral-soft">{k}</p>
      <h2 className="mt-4 font-display text-[clamp(2rem,4.4vw,3.4rem)] font-extrabold leading-[1.02] tracking-tight">{title} {flourish && <span className="flourish text-gradient font-normal">{flourish}</span>}</h2>
      {sub && <p className="mx-auto mt-5 max-w-2xl text-lg text-mute">{sub}</p>}
    </div>
  );
}
function Features() {
  const ref = useReveal();
  return (
    <section id="features" ref={ref} className="relative mx-auto max-w-7xl px-6 py-28 md:px-10">
      <SectionHead k="What it does" title="Three things no single database" flourish="does for you" sub="Built on open scholarly infrastructure, with AI kept to helping — never writing the science." />
      <div className="grid gap-5 md:grid-cols-3">
        <ShufflerCard />
        <RingCard />
        <LoopCard />
      </div>
    </section>
  );
}
function FeatureShell({ icon: Icon, k, title, body, href, children }) {
  return (
    <article data-reveal className="card-hover group relative flex flex-col overflow-hidden rounded-4xl glass p-7">
      <div className="mb-6 h-56 overflow-hidden rounded-3xl border border-white/5 bg-ink-2/80">{children}</div>
      <p className="label flex items-center gap-2 text-violet-soft"><Icon size={14} /> {k}</p>
      <h3 className="mt-3 font-display text-xl font-semibold leading-tight">{title}</h3>
      <p className="mt-3 text-[15px] leading-relaxed text-mute">{body}</p>
      <a href={href} className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-coral-soft transition group-hover:gap-2.5">Try it <ArrowRight size={15} /></a>
    </article>
  );
}
// stacked shuffler: real verdicts the Reference checker gives
const VERDICTS = [
  ['Verified', 'via OpenAlex · title match 100%', 'border-emerald-300/40 text-emerald-200'],
  ['Retracted', 'Wakefield 1998 · Retraction Watch', 'border-coral/60 text-coral-soft'],
  ['DOI is another paper', 'correct record suggested', 'border-coral/60 text-coral-soft'],
  ['DOI does not exist', 'not in Crossref or DataCite', 'border-coral/60 text-coral-soft'],
  ['Check details', 'published 2003, cited as 2004', 'border-amber-300/50 text-amber-200'],
];
function ShufflerCard() {
  const [order, setOrder] = useState(VERDICTS.map((_, i) => i));
  useEffect(() => { const t = setInterval(() => setOrder(o => [...o.slice(1), o[0]]), 2600); return () => clearInterval(t); }, []);
  return (
    <FeatureShell icon={BookOpenCheck} k="Reference checker" title="Every citation, looked up" body="Paste a reference list or drop a manuscript. Fabricated DOIs, wrong papers, retractions and mis-copied years are flagged in seconds." href={`${APP}#refcheck`}>
      <div className="relative flex h-full items-center justify-center p-6">
        {order.slice(0, 3).reverse().map((vi, j, arr) => { const depth = arr.length - 1 - j; const [t, s, cls] = VERDICTS[vi];
          return (
            <div key={vi} className="absolute w-[86%] rounded-2xl border border-white/10 bg-ink-3 p-4 shadow-2xl transition-all duration-700 ease-[cubic-bezier(.2,.8,.2,1)]" style={{ transform: `translateY(${depth * -16}px) scale(${1 - depth * 0.06})`, opacity: 1 - depth * 0.28, zIndex: 10 - depth }}>
              <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{t}</span>
              <p className="mt-2 font-mono text-[11px] text-mute">{s}</p>
              <div className="mt-3 space-y-1.5"><div className="h-1.5 w-11/12 rounded bg-white/10" /><div className="h-1.5 w-8/12 rounded bg-white/10" /></div>
            </div>
          ); })}
      </div>
    </FeatureShell>
  );
}
// signature: evidence nodes falling onto the MATRIX ring, rippling as they land
function RingCard() {
  const drops = Array.from({ length: 9 }, (_, i) => ({ x: 10 + i * 10, dur: 2.2 + (i % 4) * 0.45, delay: (i * 0.53) % 2.6, c: i % 3 === 0 ? 'var(--coral-soft)' : 'var(--violet-soft)' }));
  const arcY = x => 150 + 0.012 * (x - 50) * (x - 50) * 1.1; // landing height (px) on the arc, x in %
  return (
    <FeatureShell icon={Orbit} k="MATRIX" title="Every condition on one ring" body="5,201 conditions, each with research volume, India's share, linked conditions, drugs by trial stage, genes and live studies — open any one as its own orbit." href={`${APP}#matrix/conditions`}>
      <div className="relative h-full w-full">
        <svg className="absolute inset-x-0 bottom-0 h-28 w-full" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 40 Q50 -8 100 40" fill="none" stroke="rgba(182,156,255,.55)" strokeWidth=".5" />
          {Array.from({ length: 40 }, (_, i) => { const x = (i + 0.5) * 2.5, y = 40 - (1 - ((x - 50) / 50) ** 2) * 24; const l = 2 + ((i * 7) % 6); return <line key={i} x1={x} y1={y} x2={x} y2={y + l} stroke={i % 6 ? 'rgba(158,216,207,.7)' : 'rgba(255,153,51,.9)'} strokeWidth=".9" />; })}
        </svg>
        {drops.map((d, i) => (
          <div key={i} className="absolute top-0" style={{ left: `${d.x}%` }} aria-hidden="true">
            <span className="drop-node -ml-1 block h-2 w-2 rounded-full" style={{ background: d.c, boxShadow: `0 0 12px ${d.c}`, '--dur': `${d.dur}s`, '--delay': `${d.delay}s`, '--drop': `${arcY(d.x) - 8}px` }} />
            <span className="drop-ripple" style={{ top: `${arcY(d.x)}px`, left: 0, '--dur': `${d.dur}s`, '--rdelay': `${d.delay + d.dur * 0.78}s` }} />
          </div>
        ))}
        <p className="absolute left-4 top-4 font-mono text-[10px] text-mute">5,201 conditions · MeSH 2026</p>
      </div>
    </FeatureShell>
  );
}
// scheduler: the research loop sweeping every two hours, with a cursor ticking slots
function LoopCard() {
  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'], slots = 12;
  const [cell, setCell] = useState(0);
  const [done, setDone] = useState(() => new Set());
  useEffect(() => { const t = setInterval(() => setCell(c => { const n = (c + 5) % (days.length * slots); setDone(s => { const z = new Set(s); if (z.size > 50) z.clear(); z.add(n); return z; }); return n; }), 900); return () => clearInterval(t); }, []);
  const col = cell % slots, row = Math.floor(cell / slots);
  return (
    <FeatureShell icon={Radio} k="Research loop" title="It keeps reading while you sleep" body="Every two hours Evidara sweeps Europe PMC for new reviews and trials and links each one to the parameters it names — labelled as automatic, never passed off as curated." href={`${APP}#matrix`}>
      <div className="relative h-full p-5">
        <div className="mb-2 flex justify-between font-mono text-[9px] text-mute"><span>00h</span><span>12h</span><span>22h</span></div>
        <div className="relative grid gap-1" style={{ gridTemplateColumns: `14px repeat(${slots}, 1fr)` }}>
          {days.map((d, r) => [<span key={'d' + r} className="font-mono text-[9px] leading-[18px] text-mute">{d}</span>,
            ...Array.from({ length: slots }, (_, c) => { const k = r * slots + c, on = done.has(k), now = k === cell;
              return <span key={k} className={`h-[18px] rounded-[5px] transition-colors duration-500 ${now ? 'bg-coral' : on ? 'bg-violet/60' : 'bg-white/[.06]'}`} />; })])}
          <svg className="pointer-events-none absolute h-5 w-5 transition-all duration-700 ease-[cubic-bezier(.2,.8,.2,1)]" style={{ left: `calc(14px + ${(col + 0.6) / slots} * (100% - 14px))`, top: `${row * 22 + 8}px` }} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 2l7 19 2.5-7.5L20 11z" fill="#fff" stroke="#0B0A12" strokeWidth="1.2" />
          </svg>
        </div>
        <p className="mt-3 font-mono text-[10px] text-mute">sweep → link → label <span className="caret">▍</span></p>
      </div>
    </FeatureShell>
  );
}

/* ---------------------------------------------------------------- 4 pillars (count-up) */
function CountUp({ to, suffix = '', duration = 1800 }) {
  const ref = useRef(null); const [v, setV] = useState(0);
  useEffect(() => {
    const el = ref.current; let raf = 0, started = false;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting || started) return; started = true; const t0 = performance.now();
      const step = t => { const p = Math.min(1, (t - t0) / duration); setV(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
      raf = requestAnimationFrame(step);
    }, { threshold: 0.4 });
    io.observe(el); return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [to, duration]);
  return <span ref={ref}>{v.toLocaleString('en-IN')}{suffix}</span>;
}
function Pillars() {
  const ref = useReveal();
  const P = [[18, '', 'open research databases', 'searched together, each counted live'], [5201, '', 'conditions on one ring', 'every MeSH 2026 disease heading, India → global'], [100, '%', 'free, no patient data', 'no paywall, no ads, nothing about patients stored']];
  return (
    <section ref={ref} className="relative border-y border-white/5 bg-ink-2/60">
      <div className="mx-auto grid max-w-7xl gap-px overflow-hidden px-0 md:grid-cols-3">
        {P.map(([n, s, t, sub]) => (
          <div key={t} data-reveal className="px-8 py-14 text-center md:px-10">
            <div className="font-display text-[clamp(3rem,6vw,4.75rem)] font-extrabold leading-none text-gradient"><CountUp to={n} suffix={s} /></div>
            <p className="mt-4 font-display text-lg font-semibold">{t}</p>
            <p className="mt-1.5 text-sm text-mute">{sub}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 5 protocol (sticky stack, scrubbed) */
const STEPS = [
  { n: '01', k: 'Ask', title: 'One question, every open database', body: 'Search Europe PMC, OpenAlex, Crossref, DOAJ, ClinicalTrials.gov and more at once — or let the Research hub combine them into a cited chapter you can read and question.', img: IMG.lab, icon: Search, href: `${APP}#hub` },
  { n: '02', k: 'Check', title: 'Test it before you trust it', body: 'The Validator scores reporting against CONSORT, STROBE and PRISMA; the Reference checker catches fabricated, wrong and retracted citations; every claim keeps its evidence grade.', img: IMG.clinic, icon: ShieldCheck, href: `${APP}#validate` },
  { n: '03', k: 'Connect', title: 'See where it sits — and share it', body: 'Open any condition in MATRIX to see its biology, environment, tests, treatments and gaps on one orbit. Then turn the paper into a reel or a podcast in its own words.', img: IMG.brain, icon: Orbit, href: `${APP}#matrix` },
];
function Protocol() {
  const root = useRef(null);
  useLayoutEffect(() => {
    const mm = gsap.matchMedia();
    mm.add('(min-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
      const cards = gsap.utils.toArray('[data-step]', root.current);
      cards.forEach((card, i) => {
        if (i === cards.length - 1) return;
        gsap.to(card, { scale: 0.92, opacity: 0.4, filter: 'blur(4px)', ease: 'none', scrollTrigger: { trigger: cards[i + 1], start: 'top 55%', end: 'top 15%', scrub: true } });
      });
    });
    return () => mm.revert();
  }, []);
  return (
    <section id="protocol" ref={root} className="relative mx-auto max-w-6xl px-6 py-28 md:px-10">
      <SectionHead k="How it works" title="Ask. Check." flourish="Connect." sub="Three steps from a question to evidence you can stand behind." />
      <div className="space-y-8">
        {STEPS.map(s => (
          <article key={s.n} data-step className="sticky top-24 grid overflow-hidden rounded-5xl border border-white/10 bg-ink-2 shadow-[0_40px_120px_-40px_rgba(0,0,0,.9)] md:grid-cols-2" style={{ transformOrigin: 'top center' }}>
            <div className="flex flex-col justify-between p-9 md:p-12">
              <div>
                <p className="label flex items-center gap-3 text-violet-soft"><span className="font-display text-4xl font-extrabold tracking-normal text-white/15">{s.n}</span> {s.k}</p>
                <h3 className="mt-6 font-display text-[clamp(1.6rem,3vw,2.4rem)] font-extrabold leading-[1.05]">{s.title}</h3>
                <p className="mt-5 text-[16px] leading-relaxed text-mute">{s.body}</p>
              </div>
              <a href={s.href} className="magnetic-btn mt-9 inline-flex w-max items-center gap-2 rounded-full border border-white/15 px-5 py-3 text-sm font-semibold hover:bg-white/5"><s.icon size={16} /> Open {s.k.toLowerCase() === 'ask' ? 'the Research hub' : s.k.toLowerCase() === 'check' ? 'the Validator' : 'MATRIX'}</a>
            </div>
            <div className="relative min-h-[260px]">
              <img src={img(s.img, 1200)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-r from-ink-2 via-ink-2/30 to-transparent md:via-transparent" />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 6 services grid */
const SERVICES = [
  [Search, 'Explore papers', 'Millions of open-access records from 18 databases, in one feed you can filter by field, design and India focus.', 'feed'],
  [Sparkles, 'Research hub', 'Ask a question; get a cited, combined answer drawn only from the papers it found.', 'hub'],
  [Orbit, 'MATRIX', 'Health system, conditions, sports physio and osteoarthritis atlases — typed, evidence-graded links.', 'matrix'],
  [FileCheck2, 'Reference checker', 'Fabricated DOIs, wrong papers and retractions flagged; a corrected Vancouver list in one click.', 'refcheck'],
  [FlaskConical, 'Experiment Lab', 'Run an idea with evidence, data, a time frame and visible reasoning — then publish it for review.', 'lab'],
  [Clapperboard, 'Reels & podcasts', 'Short video and audio made from a paper’s own words, posted by verified members.', 'reels'],
];
function ServicesGrid() {
  const ref = useReveal();
  return (
    <section id="services" ref={ref} className="relative mx-auto max-w-7xl px-6 py-28 md:px-10">
      <SectionHead k="The toolkit" title="Everything you need to" flourish="read well" />
      <div data-reveal className="grid gap-px overflow-hidden rounded-4xl border border-white/10 bg-white/10 sm:grid-cols-2 lg:grid-cols-3">
        {SERVICES.map(([Icon, t, d, r]) => (
          <a key={t} href={`${APP}#${r}`} className="group relative flex flex-col bg-ink p-8 transition-colors duration-300 hover:bg-ink-3 md:p-10">
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/5 text-coral-soft transition group-hover:border-coral/50 group-hover:bg-coral/10"><Icon size={22} /></span>
            <h3 className="mt-7 font-display text-lg font-semibold">{t}</h3>
            <p className="mt-2.5 text-[15px] leading-relaxed text-mute">{d}</p>
            <ArrowUpRight size={18} className="absolute right-7 top-8 text-mute opacity-0 transition group-hover:opacity-100 group-hover:text-coral-soft" />
          </a>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 7 trust signals */
function TrustSignals() {
  const root = useRef(null);
  useLayoutEffect(() => {
    const ctx = gsap.context(() => gsap.from('[data-badge]', { y: 40, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.15, scrollTrigger: { trigger: root.current, start: 'top 80%' } }), root);
    return () => ctx.revert();
  }, []);
  const B = [
    [Database, 'Open sources only', 'Europe PMC, OpenAlex, Crossref, ClinicalTrials.gov, Open Targets, MeSH and more. Every number links back to where it came from.'],
    [Lock, 'No patient data, ever', 'Evidara stores no patient information. Manuscripts you check stay in your browser — only reference strings are looked up.'],
    [Scale, 'Honest about limits', '“Not found” is not proof of fabrication; co-studied is not causal; automatic links are labelled automatic. We say so, every time.'],
  ];
  return (
    <section id="trust" ref={root} className="relative overflow-hidden py-28">
      <div className="absolute inset-0 grid-bg grid-fade opacity-40" />
      <div className="relative mx-auto max-w-7xl px-6 md:px-10">
        <SectionHead k="Why trust it" title="Built to be" flourish="checked" />
        <div className="grid gap-5 md:grid-cols-3">
          {B.map(([Icon, t, d]) => (
            <div key={t} data-badge className="rounded-4xl glass p-8">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-coral to-violet text-white shadow-[0_10px_40px_-10px_rgba(124,92,255,.8)]"><Icon size={24} /></span>
              <h3 className="mt-6 font-display text-lg font-semibold">{t}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-mute">{d}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 8 contact */
// The message becomes a public GitHub issue (Evidara's feedback channel) — nothing is sent anywhere else.
// A dropped reference list goes straight into the Reference checker on this device (same site, same storage).
function ContactForm() {
  const ref = useReveal();
  const [f, setF] = useState({ name: '', role: 'Student', country: '', topic: 'Feature idea', message: '' });
  const [state, setState] = useState('idle');
  const [file, setFile] = useState(null);
  const [drag, setDrag] = useState(false);
  const set = k => e => setF(s => ({ ...s, [k]: e.target.value }));
  const takeFile = async fl => {
    if (!fl) return;
    if (fl.size > 2e6) { setFile({ name: fl.name, err: 'Over 2 MB — upload PDFs and Word files inside the Reference checker instead.' }); return; }
    if (!/\.(txt|bib|ris|md|csv)$/i.test(fl.name) && !fl.type.startsWith('text')) { setFile({ name: fl.name, err: 'Text, .bib or .ris here; PDFs and Word files go straight into the Reference checker.' }); return; }
    const text = await fl.text();
    try { localStorage.setItem('evd:refcheckDraft', JSON.stringify(text)); } catch {}
    setFile({ name: fl.name, lines: text.split(/\n/).filter(l => l.trim()).length });
  };
  const submit = e => {
    e.preventDefault();
    if (f.message.trim().length < 10) return;
    setState('sending');
    const title = `[${f.topic}] ${f.message.trim().split('\n')[0].slice(0, 70)}`;
    const body = `${f.message.trim()}\n\n---\nFrom: ${f.name || 'anonymous'} · ${f.role}${f.country ? ' · ' + f.country : ''}\nSent via the Evidara landing page`;
    window.open(`https://github.com/inzy0/EviDara/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
    setTimeout(() => setState('sent'), 900);
  };
  const field = 'w-full rounded-2xl border border-white/10 bg-white/[.04] px-4 py-3.5 text-[15px] outline-none transition placeholder:text-mute/60 focus:border-coral/60 focus:bg-white/[.07]';
  return (
    <section id="contact" ref={ref} className="relative mx-auto max-w-7xl px-6 py-28 md:px-10">
      <div className="grid gap-10 lg:grid-cols-[1fr_1.15fr]">
        <div data-reveal>
          <p className="label text-coral-soft">Get involved</p>
          <h2 className="mt-4 font-display text-[clamp(2rem,4.4vw,3.4rem)] font-extrabold leading-[1.02]">Tell us what to <span className="flourish text-gradient font-normal">build next</span></h2>
          <p className="mt-6 max-w-md text-lg text-mute">Evidara grows from what its readers ask for. Ideas, missing data sources, bugs and partnerships all start here.</p>
          <ul className="mt-9 space-y-4 text-[15px] text-mute">
            <li className="flex gap-3"><Github size={19} className="mt-0.5 shrink-0 text-violet-soft" /> Your message opens as a public GitHub issue — keep private details out of it.</li>
            <li className="flex gap-3"><FileCheck2 size={19} className="mt-0.5 shrink-0 text-violet-soft" /> Drop a reference list and it is waiting in the Reference checker, on this device only.</li>
            <li className="flex gap-3"><Map size={19} className="mt-0.5 shrink-0 text-violet-soft" /> India to global: tell us your country so regional sources get priority.</li>
          </ul>
        </div>
        <form data-reveal onSubmit={submit} className="rounded-5xl glass p-7 md:p-9" noValidate>
          {state === 'sent' ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center text-center fade-in">
              <CheckCircle2 size={54} className="text-emerald-300" />
              <h3 className="mt-5 font-display text-2xl font-semibold">Opened on GitHub</h3>
              <p className="mt-3 max-w-sm text-mute">Your message is pre-filled in a new tab — press “Submit new issue” there to send it. (Allow pop-ups if nothing opened.)</p>
              <button type="button" onClick={() => { setState('idle'); setF(s => ({ ...s, message: '' })); }} className="mt-7 rounded-full glass px-6 py-3 text-sm font-semibold hover:bg-white/10">Write another</button>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className="label mb-2 block text-[10px] text-mute">Name (optional)</span><input className={field} value={f.name} onChange={set('name')} placeholder="How should we credit you?" autoComplete="name" /></label>
              <label className="block"><span className="label mb-2 block text-[10px] text-mute">Country</span><input className={field} value={f.country} onChange={set('country')} placeholder="e.g. India" autoComplete="country-name" /></label>
              <label className="block"><span className="label mb-2 block text-[10px] text-mute">I am a</span>
                <select className={field} value={f.role} onChange={set('role')}>{['Student', 'Clinician', 'Physiotherapist', 'Researcher', 'Educator', 'Creator', 'Other'].map(o => <option key={o} className="bg-ink">{o}</option>)}</select></label>
              <label className="block"><span className="label mb-2 block text-[10px] text-mute">About</span>
                <select className={field} value={f.topic} onChange={set('topic')}>{['Feature idea', 'Missing data source', 'Bug', 'Partnership', 'Other'].map(o => <option key={o} className="bg-ink">{o}</option>)}</select></label>
              <label className="block sm:col-span-2"><span className="label mb-2 block text-[10px] text-mute">Message</span>
                <textarea className={`${field} min-h-[130px] resize-y`} value={f.message} onChange={set('message')} placeholder="What should Evidara do better?" required minLength={10} /></label>
              <div className={`sm:col-span-2 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-6 text-center transition ${drag ? 'border-coral bg-coral/10' : 'border-white/15 hover:border-white/30'}`}
                onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); takeFile(e.dataTransfer.files[0]); }}
                onClick={() => document.getElementById('refFile').click()} role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') document.getElementById('refFile').click(); }}>
                <input id="refFile" type="file" accept=".txt,.bib,.ris,.md,.csv,text/plain" className="hidden" onChange={e => takeFile(e.target.files[0])} />
                <Upload size={20} className="text-violet-soft" />
                {file ? (file.err ? <p className="mt-2 text-sm text-amber-200">{file.name}: {file.err}</p>
                  : <p className="mt-2 text-sm"><b>{file.name}</b> · {file.lines} lines ready — <a href={`${APP}#refcheck`} className="font-semibold text-coral-soft underline" onClick={e => e.stopPropagation()}>check them now →</a></p>)
                  : <p className="mt-2 text-sm text-mute">Drop a reference list (.txt, .bib, .ris) to check it — optional</p>}
              </div>
              <button type="submit" disabled={state === 'sending' || f.message.trim().length < 10} className="magnetic-btn sm:col-span-2 mt-1 inline-flex items-center justify-center gap-2 rounded-full bg-coral px-7 py-4 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
                {state === 'sending' ? <><Loader2 size={18} className="animate-spin" /> Opening GitHub…</> : <><Send size={17} /> Send as a GitHub issue</>}
              </button>
              {f.message && f.message.trim().length < 10 && <p className="sm:col-span-2 -mt-1 text-center text-xs text-mute">A few more words, please (10+ characters).</p>}
            </div>
          )}
        </form>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 9 footer */
function useLoopStatus() {
  const [s, setS] = useState({ state: 'checking' });
  useEffect(() => {
    let off = false;
    fetch(`${API}/matrix/intake?lens=conditions&limit=1`, { signal: AbortSignal.timeout(8000) }).then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(j => { if (off) return; const ago = j.last?.at ? Math.round((Date.now() - Date.parse(j.last.at)) / 6e4) : null; setS({ state: 'live', total: j.total || 0, ago }); })
      .catch(() => !off && setS({ state: 'down' }));
    return () => { off = true; };
  }, []);
  return s;
}
function Footer() {
  const s = useLoopStatus();
  const cols = [
    ['Product', [['Explore papers', `${APP}#feed`], ['Research hub', `${APP}#hub`], ['MATRIX', `${APP}#matrix`], ['Reference checker', `${APP}#refcheck`], ['Experiment Lab', `${APP}#lab`]]],
    ['Community', [['Reels', `${APP}#reels`], ['Podcasts', `${APP}#podcasts`], ['People', `${APP}#people`], ['Publish with us', `${APP}#publish-with-us`]]],
    ['Open', [['Roadmap', 'https://github.com/inzy0/EviDara/blob/main/docs/ROADMAP.md'], ['Feedback', 'https://github.com/inzy0/EviDara/issues'], ['Data sources', `${APP}#about`]]],
  ];
  return (
    <footer className="relative border-t border-white/10 bg-ink-2/70">
      <div className="mx-auto grid max-w-7xl gap-12 px-6 py-16 md:grid-cols-[1.4fr_repeat(3,1fr)] md:px-10">
        <div>
          <Logo />
          <p className="mt-5 max-w-xs text-sm leading-relaxed text-mute">Free, honest healthcare research for students, clinicians and researchers — India to global.</p>
          <div className="mt-6 inline-flex items-center gap-2.5 rounded-full glass px-4 py-2 text-xs">
            <span className={`h-2 w-2 rounded-full ${s.state === 'live' ? 'bg-emerald-300 pulse-dot' : s.state === 'down' ? 'bg-mute' : 'bg-amber-300'}`} />
            {s.state === 'live' ? <span>Research loop live · {s.total.toLocaleString('en-IN')} studies linked{s.ago != null ? ` · last sweep ${s.ago < 60 ? s.ago + ' min' : Math.round(s.ago / 60) + ' h'} ago` : ''}</span>
              : s.state === 'down' ? <span className="text-mute">Research loop status unavailable</span> : <span className="text-mute">Checking the research loop…</span>}
          </div>
        </div>
        {cols.map(([t, links]) => (
          <div key={t}>
            <p className="label text-[10px] text-mute">{t}</p>
            <ul className="mt-5 space-y-3">{links.map(([l, h]) => <li key={l}><a href={h} className="text-sm text-bone/80 transition hover:text-coral-soft" {...(h.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{l}</a></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-3 border-t border-white/5 px-6 py-6 text-xs text-mute md:flex-row md:items-center md:px-10">
        <p>© {new Date().getFullYear()} Evidara · Educational reference, not individual medical advice.</p>
        <div className="flex gap-5"><Link to="/privacy" className="hover:text-bone">Privacy</Link><Link to="/terms" className="hover:text-bone">Terms</Link><a href={`${APP}#feed`} className="hover:text-bone">Open the app</a></div>
      </div>
    </footer>
  );
}

/* ---------------------------------------------------------------- page + legal */
function Marquee() {
  const items = ['Systematic reviews', 'Randomised trials', 'Retraction checks', 'MeSH 2026', 'India share', 'Open Targets drugs', 'ClinicalTrials.gov', 'Evidence grades', 'Live research loop', 'Reels from papers'];
  return (
    <div className="relative overflow-hidden border-y border-white/5 py-5" aria-hidden="true">
      <div className="marquee flex w-max gap-12 whitespace-nowrap font-display text-sm font-semibold uppercase tracking-[.2em] text-white/25">
        {[...items, ...items].map((t, i) => <span key={i} className="flex items-center gap-12">{t}<Microscope size={14} className="text-coral/60" /></span>)}
      </div>
    </div>
  );
}
export default function App() {
  useEffect(() => { ScrollTrigger.refresh(); }, []);
  return (
    <div className="relative">
      <Navbar />
      <main>
        <Hero />
        <Marquee />
        <Features />
        <Pillars />
        <Protocol />
        <ServicesGrid />
        <TrustSignals />
        <ContactForm />
      </main>
      <Footer />
    </div>
  );
}

const LEGAL = {
  privacy: ['Privacy', [
    ['What we store', 'Evidara stores no patient data. If you create an account, we keep your name, email and what you choose to post. Your settings, drafts and layout choices stay in your own browser.'],
    ['What tools send', 'Searches go to open research services (Europe PMC, OpenAlex, Crossref, ClinicalTrials.gov, Open Targets and others). The Reference checker sends only the reference strings, never the manuscript.'],
    ['This page', 'The contact form opens a public GitHub issue in your browser; nothing is sent by this page itself. A reference file you drop is kept in your browser for the Reference checker.'],
  ]],
  terms: ['Terms', [
    ['Educational use', 'Evidara is an educational research reference. It is not medical advice for any individual and does not replace a qualified professional.'],
    ['Sources and licences', 'Papers and data belong to their authors and publishers; each record’s own licence applies. Evidara links to open sources and does not bypass paywalls.'],
    ['Honest limits', 'Counts measure research attention, not effect size. Automatic links are labelled automatic. Read the original study before citing it.'],
  ]],
};
export function Legal({ kind }) {
  const [t, items] = LEGAL[kind];
  useEffect(() => { window.scrollTo(0, 0); }, [kind]);
  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-3xl px-6 py-16">
        <Link to="/" className="inline-flex items-center gap-2 text-sm text-mute hover:text-bone">← Back</Link>
        <p className="label mt-12 text-coral-soft">Evidara</p>
        <h1 className="mt-3 font-display text-5xl font-extrabold">{t}</h1>
        <div className="mt-10 space-y-8">{items.map(([h, p]) => <section key={h}><h2 className="font-display text-xl font-semibold">{h}</h2><p className="mt-2 leading-relaxed text-mute">{p}</p></section>)}</div>
        <p className="mt-12 text-sm text-mute">The full terms live in the app: <a className="text-coral-soft underline" href={`${APP}#terms`}>Evidara terms</a>.</p>
      </div>
    </div>
  );
}
