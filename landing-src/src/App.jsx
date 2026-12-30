import { useEffect, useRef, useState } from 'react';
import {
  Search, Orbit, FlaskConical, Clapperboard, BookOpenCheck, ArrowRight, Menu, X, Database, Lock, Scale,
  Upload, Send, CheckCircle2, Loader2, Github, Map, FileCheck2, ArrowUpRight, MessagesSquare, BookOpen,
  Table2, Image, Mic, Video, Link2, FileText, QrCode,
} from 'lucide-react';
import { RingStory } from './Ring.jsx';
import { motionOff, setMotion, onMotion } from './motion.js';
import { Orbit as Planet } from './Orbit.jsx';

/* Evidara landing. Design direction and passes follow unslop by Damir Sokolovsky (@heydamir), CC BY 4.0,
   https://github.com/heydamir/unslop. Pattern and accessibility rules informed by ui-ux-pro-max-skill (MIT).
   The one rich moment is the Evidence Atlas (../js/atlas3d.js): real MeSH headings and Europe PMC counts in 3D. */

// This page is the site root (index.html), so every path is relative to it.
const APP = './app.html';
const here = p => new URL(p, window.location.href).href;
const API = 'https://evidara-api.evidara-health.workers.dev';
const fmt = n => (n ?? 0).toLocaleString('en-US');

/* ---------------------------------------------------------------- logo */
function Mark({ size = 22 }) {
  return (
    <span className="app-ico" style={{ width: size + 6, height: size + 6 }} aria-hidden="true">
      <svg width={size - 4} height={size - 4} viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="7.5" fill="none" stroke="#140d08" strokeWidth="2.4" />
        <circle cx="17.6" cy="6.4" r="2.8" fill="#4ade80" />
      </svg>
    </span>
  );
}
// vt: the header's logo carries a view-transition name, so it glides into the app's logo on navigation (index.css).
function Logo({ vt = false }) {
  return <a href="#ring" className={'flex items-center gap-2' + (vt ? ' evd-brand' : '')} aria-label="Evidara, back to top"><Mark /><span className="text-[17px] font-medium">Evidara</span></a>;
}

/* ---------------------------------------------------------------- navbar */
const NAV = [['Try it', '#try'], ['Atlas', '#top'], ['Features', '#features'], ['Share', '#share']];
function Navbar() {
  const [open, setOpen] = useState(false);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; }, [open]);
  return (
    <>
      <header className="ov">
        <div className="ov-frame" aria-hidden="true" />
        <nav className="ov-side l" aria-label="Main">
          {NAV.slice(0, 4).map(([l, h]) => <a key={h} href={h} className="ov-pill">{l}</a>)}
        </nav>
        <a href="#ring" className="ov-notch evd-brand" aria-label="Evidara, back to top"><Mark /><span>Evidara</span><span className="ov-live" aria-hidden="true"><i />live</span></a>
        <div className="ov-side r">
          <Clock />
          <a href={`${APP}#feed`} className="ov-pill ov-cta">Open Evidara <b aria-hidden="true"><ArrowUpRight size={16} strokeWidth={2} /></b></a>
          <button type="button" onClick={() => setOpen(true)} className="ov-pill ov-menu" aria-label="Open menu"><Menu size={18} strokeWidth={1.75} /></button>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-page px-6 pb-8 pt-4 rise lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="flex h-12 items-center justify-between"><Logo /><button type="button" onClick={() => setOpen(false)} className="btn btn-quiet btn-sm w-9 justify-center px-0" aria-label="Close menu"><X size={18} strokeWidth={1.5} /></button></div>
          <ul className="mt-10">
            {NAV.map(([l, h]) => <li key={h}><a href={h} onClick={() => setOpen(false)} className="block py-3 text-2xl">{l}</a></li>)}
          </ul>
          <a href={`${APP}#feed`} className="btn btn-primary mt-auto justify-center">Open Evidara</a>
        </div>
      )}
    </>
  );
}

// The menu bar's date and time, as on a desktop. Updates once a minute.
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  const d = now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const t = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return <span className="ov-pill ov-clock num" aria-hidden="true">{d}&nbsp;&nbsp;{t}</span>;
}

/* ---------------------------------------------------------------- hero + atlas story (the fourth axis) */
function useAtlas() {
  const host = useRef(null);
  const [atlas, setAtlas] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let ctl, off = false;
    // Start once the browser is idle, after the hero ring has built its shaders: two scenes compiling at once queue
    // behind each other in the GPU driver and freeze the page.
    const idle = () => new Promise(r => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 300)));
    idle().then(() => off ? null : import(/* @vite-ignore */ here('./js/atlas3d.js')))
      .then(M => M && !off ? M.mountAtlas(host.current, { compact: window.innerWidth < 1024, globe: '#140d09', spin: .2, tilt: .25, resumeMs: 2000 }) : null)
      .then(c => c || Promise.reject(new Error('cancelled')))
      .then(c => { if (off) c.destroy(); else { ctl = c; setAtlas(c); } })
      .catch(() => !off && setFailed(true));
    return () => { off = true; ctl?.destroy(); };
  }, []);
  return [host, atlas, failed];
}

function HeroCopy({ id }) {
  return (
    <div className="rise">
      <p className="src">Free · open sources · no patient data</p>
      <h2 id={id} className="mt-5 max-w-[14ch] text-[clamp(2.4rem,5.2vw,4.5rem)] font-medium leading-[1.04] tracking-[-0.03em]">Read the research. <Em>Check every claim.</Em></h2>
      <p className="mt-6 max-w-[34rem] text-lg leading-[28px] text-tx-2">
        Evidara searches 24 open research services at once, checks reference lists against the record and maps every disease heading by how much it has been studied. Built for students, clinicians and researchers, India to global.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <a href={`${APP}#feed`} className="btn btn-primary">Start exploring <ArrowRight size={18} strokeWidth={1.5} /></a>
        <a href={`${APP}#refcheck`} className="btn btn-quiet">Check a reference list</a>
      </div>
    </div>
  );
}

function Story() {
  const [host, atlas, failed] = useAtlas();
  const [active, setActive] = useState(0);
  const chapters = useRef([]);
  const st = atlas?.stats;
  const lep = atlas?.info('Leprosy');
  const per = atlas?.info('Periodontitis');

  useEffect(() => {
    const els = chapters.current.filter(Boolean);
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setActive(+e.target.dataset.ch); }), { rootMargin: window.matchMedia('(min-width: 1024px)').matches ? '-45% 0px -45% 0px' : '-72% 0px -18% 0px' });
    els.forEach(el => io.observe(el));
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!atlas) return;
    if (active <= 1) { atlas.clear(); atlas.selectBand(-1); atlas.lensTo(0); }
    else if (active === 2) { atlas.clear(); atlas.selectBand(-1); atlas.lensTo(1); }
    else if (active === 3) { atlas.lensTo(1); atlas.find('Leprosy'); }
    else if (active === 4) { atlas.clear(); atlas.lensTo(0); }
  }, [active, atlas]);

  const ch = (i, children) => (
    <div key={i} data-ch={i} ref={el => (chapters.current[i] = el)} className={`chapter flex min-h-[60vh] items-center py-8 lg:min-h-[100dvh] lg:py-0 ${active === i ? 'on' : ''}`}>
      <div className="w-full">{children}</div>
    </div>
  );

  return (
    <section id="top" aria-label="Evidence Atlas" className="relative overflow-x-clip">
      {/* small screens: the headline comes before the globe. Wider than 1440px, the globe's column runs to the window edge so its band list sits in the margin, clear of the globe */}
      <div className="px-6 pb-10 pt-28 lg:hidden"><HeroCopy id="atlas-m" /></div>
      <div className="relative mx-auto max-w-[1440px] lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="atlas-col sticky top-16 z-20 h-[50vh] bg-page shadow-[0_1px_0_rgba(255,255,255,.08)] lg:top-0 lg:z-0 lg:col-start-2 lg:row-start-1 lg:mr-[min(0px,calc((1440px_-_100vw)/2))] lg:h-[100dvh] lg:bg-transparent lg:pt-16 lg:shadow-none">
          <div ref={host} className="h-full w-full" />
          {failed && <p className="src absolute inset-x-6 top-1/2">The atlas could not load here. It lives in the app under MATRIX.</p>}
        </div>
        <div className="relative z-10 px-6 pb-24 md:px-8 lg:col-start-1 lg:row-start-1 lg:pb-0 lg:pl-8 lg:pr-0">
          <div data-ch={0} ref={el => (chapters.current[0] = el)} className="hidden min-h-[100dvh] items-center pt-16 lg:flex"><HeroCopy id="atlas-h" /></div>
          {ch(1, <>
            <p className="src">01 · The globe</p>
            <h2 className="mt-3 text-[clamp(1.6rem,2.6vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.02em]">Every disease heading, sized by <Em>how much it is studied</Em></h2>
            <p className="mt-4 max-w-[32rem] text-[16px] leading-[26px] text-tx-2">Each point is one of {st ? fmt(st.count) : '5,190'} MeSH 2026 disease headings<Cite n={2} />. It rises by the number of papers Europe PMC indexed under it from 2016 to 2026<Cite n={1} />, and each band of the globe is one body system. Drag it, or search for a condition.</p>
            <p className="src mt-4">{st ? `${fmt(st.wSum)} heading tags${st.snapshot ? ' (saved snapshot)' : ''} · a paper under three headings counts three times` : 'Loading the atlas'}</p>
          </>)}
          {ch(2, <>
            <p className="src">02 · The fourth axis</p>
            <h2 className="mt-3 text-[clamp(1.6rem,2.6vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.02em]">Turn the lens from the world <Em>to India</Em></h2>
            <p className="mt-4 max-w-[32rem] text-[16px] leading-[26px] text-tx-2">The same headings, measured only by papers with an Indian affiliation. The landscape re-forms: what the world studies most is not always what India studies most. Scrub the lens under the globe to move between them.</p>
            <p className="src mt-4">{st ? `India: ${fmt(st.iSum)} tags, ${(st.avgShare * 100).toFixed(1)}% of the world's${st.snapshot ? ' (saved snapshot)' : ''}` : '\u00a0'}</p>
          </>)}
          {ch(3, <>
            <p className="src">03 · Where India looks harder</p>
            <h2 className="mt-3 text-[clamp(1.6rem,2.6vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.02em]">Coral marks what India studies at <Em>twice its share</Em> or more</h2>
            <p className="mt-4 max-w-[32rem] text-[16px] leading-[26px] text-tx-2">
              {st ? `${fmt(st.hot)} headings qualify${st.snapshot ? ' in the saved snapshot' : ''}. ` : ''}
              {lep ? `Leprosy is one: ${fmt(lep.india)} of its ${fmt(lep.world)} papers have an Indian affiliation, ${lep.ratio.toFixed(1)} times India's average share. ` : ''}
              {per ? `Oral health leads by volume, with periodontitis at ${fmt(per.india)} papers.` : ''}
            </p>
            <p className="src mt-4">Counts measure research attention, not disease burden</p>
          </>)}
          {ch(4, <>
            <p className="src">04 · Go deeper</p>
            <h2 className="mt-3 text-[clamp(1.6rem,2.6vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.02em]">Open any heading as <Em>its own orbit</Em></h2>
            <p className="mt-4 max-w-[32rem] text-[16px] leading-[26px] text-tx-2">In MATRIX the same data becomes the Conditions ring. Open one condition to see linked conditions, drugs by trial stage, genes and the newest studies, each with its evidence grade<Cite n={[10, 11]} />.</p>
            <a href={`${APP}#matrix/conditions`} className="btn btn-quiet mt-6">Open MATRIX <ArrowUpRight size={18} strokeWidth={1.5} /></a>
          </>)}
        </div>
      </div>
    </section>
  );
}

// The 24 open research services Evidara searches together (js/api.js ALL_SOURCES, distinct services).
const SERVICES = ['Europe PMC', 'PubMed', 'OpenAlex', 'OpenAIRE', 'DOAJ', 'PLOS', 'Crossref', 'Zenodo', 'SportRxiv', 'medRxiv', 'ClinicalTrials.gov', 'Figshare',
  'Semantic Scholar', 'DataCite', 'Dryad', 'J-STAGE', 'HAL', 'arXiv', 'CORE', 'ERIC', 'NCBI Bookshelf', 'EU Open Data Portal', 'openFDA', 'NIH RePORTER'];
function Sources() {
  const half = Math.ceil(SERVICES.length / 2);
  const row = (list, rev) => (
    <div className="marquee" aria-hidden="true">
      <div className={'marquee-track' + (rev ? ' rev' : '')}>{[...list, ...list].map((s, i) => <span key={i} className="mq-chip">{s}</span>)}</div>
    </div>
  );
  return (
    <section aria-label="Searched together" className="border-y border-tx/[.08] bg-page-0">
      <div className="mx-auto max-w-[1440px] px-6 py-7 md:px-8">
        <p className="src mb-4"><span className="num">{SERVICES.length}</span> open research services, searched together</p>
        <ul className="sr-only">{SERVICES.map(s => <li key={s}>{s}</li>)}</ul>
        {row(SERVICES.slice(0, half), false)}
        {row(SERVICES.slice(half), true)}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- photography (Pexels License; record in index.html) */
const img = n => here(`./assets/landing/${n}.webp`);
// A full-bleed photo with a slow zoom, a scroll parallax and a dark scrim, so white text reads on any image and in
// both light and dark mode.
function PhotoBand({ src, k, title, em, sub, children, id, align = 'left' }) {
  return (
    <section id={id} className="band relative isolate overflow-hidden">
      <div className="band-media" data-parallax aria-hidden="true"><img src={img(src)} alt="" loading="lazy" decoding="async" /></div>
      <div className={'band-scrim ' + (align === 'right' ? 'to-l' : '')} aria-hidden="true" />
      <div className={`relative mx-auto flex max-w-[1440px] px-6 py-28 md:px-8 md:py-40 ${align === 'right' ? 'justify-end text-right' : ''}`}>
        <div className="max-w-[40rem] text-white">
          <p className="band-k">{k}</p>
          <h2 className="mt-4 text-[clamp(2rem,4vw,3.4rem)] font-medium leading-[1.06] tracking-[-0.025em]">{title} <Em>{em}</Em></h2>
          {sub && <p className="mt-5 text-lg leading-[28px] text-white/80">{sub}</p>}
          {children}
        </div>
      </div>
    </section>
  );
}

// What Evidara covers, as a photo mosaic: each tile opens that part of the app.
const TILES = [
  ['feature-dna', 'MATRIX', 'Conditions, genes and drugs by trial stage, with an evidence grade on every link', '#matrix', 'big'],
  ['bento-library', 'Research hub', '24 open services in one search, combined into a cited chapter', '#hub', ''],
  ['bento-data', 'Statistics workbench', 'Effect sizes, forest plots and an automatic meta-analysis on every paper', '#feed', ''],
  ['hero-scope', 'Reference checker', 'Fabricated, mismatched and retracted citations, flagged', '#refcheck', 'tall'],
  ['bento-specimen', 'Experiment Lab', 'Turn an idea into a study plan backed by evidence', '#lab', ''],
  ['bento-physio', 'Physiotherapy & rehab', '35 rehab journals and the movement-science literature', '#hub', ''],
  ['hero-run', 'Sports medicine', 'SportRxiv, sports journals and grey literature, side by side', '#reels', 'tall'],
];
function Mosaic() {
  return (
    <section id="covers" aria-labelledby="covers-h" className="mx-auto max-w-[1440px] px-6 py-24 md:px-8 md:py-32">
      <Head k="One place" title="The whole of health research," em="from bench to bedside" sub="Every tile is a working part of Evidara. Open one to try it." />
      <div className="mosaic mt-12">
        {TILES.map(([src, t, d, r, size]) => (
          <a key={t} href={`${APP}${r}`} className={`tile spot ${size}`}>
            <img src={img(src)} alt="" loading="lazy" decoding="async" />
            <span className="tile-cap"><b>{t}</b><span>{d}</span></span>
            <ArrowUpRight className="tile-go" size={18} strokeWidth={1.75} aria-hidden="true" />
          </a>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- motion: count-up, spotlight, parallax, progress */
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
// A number that counts up from zero the first time it scrolls into view.
function Ticker({ value }) {
  const ref = useRef(null);
  const [v, setV] = useState(reduceMotion() ? value : 0);
  useEffect(() => {
    if (reduceMotion() || !ref.current) { setV(value); return; }
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return; io.disconnect();
      const t0 = performance.now(), D = 1400;
      const step = t => { const p = Math.min(1, (t - t0) / D); setV(Math.round(value * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
      raf = requestAnimationFrame(step);
    }, { threshold: 0.4 });
    io.observe(ref.current);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [value]);
  return <span ref={ref}>{fmt(v)}</span>;
}
// Page-wide effects: the scroll progress bar, photo parallax and the cursor spotlight on cards.
function usePageMotion() {
  useEffect(() => {
    const bar = document.getElementById('progress');
    let raf = 0;
    const frame = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - innerHeight;
      if (bar) bar.style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
      if (reduceMotion()) return;
      for (const el of document.querySelectorAll('[data-parallax]')) {
        const r = el.parentElement.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) continue;
        const p = (r.top + r.height / 2 - innerHeight / 2) / (innerHeight + r.height);   // -0.5 .. 0.5
        el.style.transform = `translate3d(0, ${(p * -18).toFixed(2)}%, 0)`;
      }
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const spot = e => { const c = e.target.closest?.('.spot, .win'); if (!c) return; const r = c.getBoundingClientRect(); c.style.setProperty('--mx', `${e.clientX - r.left}px`); c.style.setProperty('--my', `${e.clientY - r.top}px`); };
    addEventListener('scroll', on, { passive: true }); addEventListener('resize', on); document.addEventListener('pointermove', spot, { passive: true });
    frame();
    return () => { removeEventListener('scroll', on); removeEventListener('resize', on); document.removeEventListener('pointermove', spot); cancelAnimationFrame(raf); };
  }, []);
}

/* ---------------------------------------------------------------- what it does */
/* ---------------------------------------------------------------- references (each one checked: DOIs against Crossref, links opened) */
const REFS = [
  ['Rosonovski S, Levchenko M, Bhatnagar R, et al. Europe PMC in 2023. Nucleic Acids Res. 2023.', 'https://doi.org/10.1093/nar/gkad1085', 'doi:10.1093/nar/gkad1085'],
  ['U.S. National Library of Medicine. Medical Subject Headings (MeSH).', 'https://www.nlm.nih.gov/mesh/meshhome.html', 'nlm.nih.gov/mesh'],
  ['Priem J, Piwowar H, Orr R. OpenAlex: a fully-open index of scholarly works, authors, venues, institutions, and concepts. arXiv:2205.01833. 2022.', 'https://arxiv.org/abs/2205.01833', 'arXiv:2205.01833'],
  ['Crossref. REST API documentation.', 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/', 'crossref.org'],
  ['Crossref. Retraction Watch data in Crossref.', 'https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/', 'crossref.org'],
  ['The Editors of The Lancet. Retraction: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. Lancet. 2010.', 'https://doi.org/10.1016/S0140-6736(10)60175-4', 'doi:10.1016/S0140-6736(10)60175-4'],
  ['Schulz KF, Altman DG, Moher D; CONSORT Group. CONSORT 2010 Statement: updated guidelines for reporting parallel group randomised trials. BMJ. 2010;340:c332.', 'https://doi.org/10.1136/bmj.c332', 'doi:10.1136/bmj.c332'],
  ['von Elm E, Altman DG, Egger M, et al. The Strengthening the Reporting of Observational Studies in Epidemiology (STROBE) statement. Lancet. 2007;370(9596):1453-7.', 'https://doi.org/10.1016/S0140-6736(07)61602-X', 'doi:10.1016/S0140-6736(07)61602-X'],
  ['Page MJ, McKenzie JE, Bossuyt PM, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ. 2021;372:n71.', 'https://doi.org/10.1136/bmj.n71', 'doi:10.1136/bmj.n71'],
  ['Buniello A, Suveges D, Cruz-Castillo C, et al. Open Targets Platform: facilitating therapeutic hypotheses building in drug discovery. Nucleic Acids Res. 2024.', 'https://doi.org/10.1093/nar/gkae1128', 'doi:10.1093/nar/gkae1128'],
  ['U.S. National Library of Medicine. ClinicalTrials.gov data API.', 'https://clinicaltrials.gov/data-api/api', 'clinicaltrials.gov'],
  ['U.S. National Library of Medicine. Samples of formatted references for authors of journal articles (ICMJE, Vancouver style).', 'https://www.nlm.nih.gov/bsd/uniform_requirements.html', 'nlm.nih.gov'],
];
// An in-text citation: <Cite n={[7, 8, 9]} /> reads [7, 8, 9] and jumps to the list
function Cite({ n }) {
  const ns = [].concat(n);
  const open = () => { const d = document.getElementById('references'); if (d) d.open = true; };
  return <sup className="cite">[{ns.map((k, i) => <span key={k}>{i ? ', ' : ''}<a href={`#ref-${k}`} onClick={open} aria-label={`Reference ${k}`}>{k}</a></span>)}]</sup>;
}

/* Window chrome (Studio glass, the Mac-style look shared with the app): three decorative window controls and a title bar */
function Dots() { return <span className="win-dots" aria-hidden="true"><i /><i /><i /></span>; }
function Win({ title, icon: Icon, right, className = '', bodyClass = 'p-6 md:p-8', as: Tag = 'article', beam = false, children, ...rest }) {
  return (
    <Tag className={'win ' + className} {...rest}>
      {beam && <span className="beam" aria-hidden="true" />}
      <div className="win-bar"><Dots /><span className="win-title">{Icon && <Icon size={14} strokeWidth={1.75} />}{title}</span><span className="src win-right">{right}</span></div>
      <div className={bodyClass}>{children}</div>
    </Tag>
  );
}
/* The serif accent: one phrase per headline in Instrument Serif italic (OFL 1.1, Rodrigo Fuenzalida & Jordan Egstad) */
function Em({ children }) { return <em className="accent">{children}</em>; }
function Head({ k, title, em, sub }) {
  return (
    <div className="max-w-[40rem]">
      <p className="src">{k}</p>
      <h2 className="mt-3 text-[clamp(1.9rem,3.4vw,2.75rem)] font-medium leading-[1.1] tracking-[-0.02em]">{title}{em && <> <Em>{em}</Em></>}</h2>
      {sub && <p className="mt-4 text-lg leading-[28px] text-tx-2">{sub}</p>}
    </div>
  );
}
// Verdicts the Reference checker really returns
const VERDICTS = [
  ['Verified', 'Found in OpenAlex, title match 100%', 'pos'],
  ['Retracted', 'Wakefield 1998, listed by Retraction Watch', 'bad', 6],
  ['DOI is another paper', 'The correct record is suggested', 'bad'],
  ['DOI does not exist', 'Not in Crossref or DataCite', 'bad'],
  ['Check details', 'Published 2003, cited as 2004', 'warn'],
];
const dot = { pos: 'bg-pos', bad: 'bg-bad', warn: 'bg-warn' };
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
const agoText = m => m == null ? '' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;

function Features() {
  const loop = useLoopStatus();
  return (
    <section id="features" className="mx-auto max-w-[1440px] px-6 py-24 md:px-8 md:py-32">
      <Head k="What it does" title="The checks a database leaves" em="to you" sub="Built on open scholarly infrastructure. AI helps you read; it never writes the science." />
      <div className="mt-12 grid gap-4 lg:grid-cols-12">
        <Win beam title="Reference checker" icon={BookOpenCheck} right="5 verdicts" className="min-w-0 lg:col-span-7">
          <h3 className="text-2xl font-medium leading-tight">Every citation, looked up</h3>
          <p className="mt-3 max-w-[34rem] text-[15px] leading-[24px] text-tx-2">Paste a reference list or drop a manuscript. Fabricated DOIs, wrong papers, retractions and mis-copied years are flagged<Cite n={[3, 4, 5]} />, with a corrected Vancouver list<Cite n={12} />.</p>
          <ul className="mt-6 overflow-hidden rounded-xl bg-page-0 hair" aria-label="Example verdicts">
            {VERDICTS.map(([t, s, k, ref]) => (
              <li key={t} className="flex items-center gap-3 border-b border-tx/[.06] px-4 py-3 last:border-0">
                <span className={`h-2 w-2 shrink-0 rounded-full ${dot[k]}`} />
                <span className="w-32 shrink-0 text-sm sm:w-44">{t}</span>
                <span className="src min-w-0 truncate">{s}{ref && <Cite n={ref} />}</span>
              </li>
            ))}
          </ul>
          <a href={`${APP}#refcheck`} className="mt-6 inline-flex items-center gap-1.5 text-sm text-tx transition-colors hover:text-accent-ink">Check a list <ArrowRight size={16} strokeWidth={1.5} /></a>
        </Win>
        <div className="grid min-w-0 gap-4 lg:col-span-5">
          <Win title="Research loop" icon={Orbit} right={loop.state === 'live' ? 'live' : ''}>
            <h3 className="text-2xl font-medium leading-tight">It keeps reading between visits</h3>
            <p className="mt-3 text-[15px] leading-[24px] text-tx-2">Every two hours Evidara sweeps Europe PMC for new reviews and trials and links each to the conditions it names, labelled automatic.</p>
            <div className="mt-6 flex items-end justify-between gap-4 border-t border-tx/[.08] pt-5">
              <div>
                <div className="num text-[32px] font-medium leading-none">{loop.state === 'live' ? fmt(loop.total) : '—'}</div>
                <p className="mt-2 text-sm text-tx-2">studies linked so far</p>
              </div>
              <p className="src text-right">{loop.state === 'live' ? <>live<br />last sweep {agoText(loop.ago)}</> : loop.state === 'down' ? 'status unavailable' : 'checking'}</p>
            </div>
          </Win>
          <Win title="Journal club" icon={BookOpen}>
            <h3 className="text-2xl font-medium leading-tight">From papers to a handout</h3>
            <p className="mt-3 text-[15px] leading-[24px] text-tx-2">Add up to 20 papers and get an evidence table quoted from their abstracts, with retractions flagged and appraisal questions for each design. Export to Word, PDF or CSV.</p>
            <a href={`${APP}#jclub`} className="mt-5 inline-flex items-center gap-1.5 text-sm text-tx transition-colors hover:text-accent-ink">Start a session <ArrowRight size={16} strokeWidth={1.5} /></a>
          </Win>
        </div>
      </div>
    </section>
  );
}

function References() {
  return (
    <details id="references" className="refs mx-auto max-w-[1440px] px-6 md:px-8">
      <summary className="refs-sum">References <span className="src">· {REFS.length} sources behind the figures and checks on this page, every DOI looked up in Crossref</span></summary>
      <ol className="grid gap-x-10 gap-y-3 pb-10 pt-4 md:grid-cols-2">
        {REFS.map(([text, url, label], i) => (
          <li key={i} id={`ref-${i + 1}`} className="ref grid grid-cols-[28px_1fr] gap-2 text-[14px] leading-[22px] text-tx-2">
            <span className="src pt-0.5">{i + 1}.</span>
            <span>{text} <a href={url} target="_blank" rel="noopener noreferrer" className="break-all text-accent-ink underline underline-offset-4 hover:text-tx">{label}</a></span>
          </li>
        ))}
      </ol>
    </details>
  );
}


/* ---------------------------------------------------------------- figures */
function Figures() {
  const [n, setN] = useState(null);
  useEffect(() => { fetch(here('./data/atlas.json')).then(r => r.json()).then(d => setN(d.n.length)).catch(() => {}); }, []);
  const F = [
    [SERVICES.length, 'open research services', 'searched together, each one named in the results'],
    [n || 5190, 'disease headings mapped', 'MeSH 2026, India to global'],
    [0, 'patient records stored', 'no paywall, no ads, nothing about patients'],
  ];
  return (
    <section aria-label="Evidara in numbers" className="border-y border-tx/[.08] bg-page-0">
      <div className="mx-auto grid max-w-[1440px] md:grid-cols-3">
        {F.map(([v, t, s], i) => (
          <div key={t} className={`px-6 py-10 md:px-8 md:py-12 ${i ? 'border-t border-tx/[.08] md:border-l md:border-t-0' : ''}`}>
            <div className="num text-[clamp(2.5rem,4vw,3.25rem)] font-medium leading-none tracking-[-0.03em]"><Ticker key={v} value={v} /></div>
            <p className="mt-4 text-[15px]">{t}</p>
            <p className="src mt-1">{s}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- finale: the planet forms behind this (src/Orbit.jsx) */
function Finale() {
  return (
    <section id="finale" className="fin" aria-labelledby="fin-h">
      <div className="fin-stick">
        <div className="fin-copy">
          <p className="src">Free to read · no account needed</p>
          <h2 id="fin-h" className="mt-4 text-[clamp(2.6rem,6.4vw,5.6rem)] leading-[.95]">Start with <Em>a question</Em></h2>
          <p className="mx-auto mt-5 max-w-[34rem] text-lg leading-[28px] text-tx-2">Sign in only to save, post or join the community. Everything else is open.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3"><a href={`${APP}#feed`} className="btn btn-primary">Open Evidara <ArrowRight size={18} strokeWidth={1.5} /></a><a href={`${APP}#about`} className="btn btn-quiet">About and sources</a></div>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- share (the mark is a QR code) */
function Share() {
  const host = useRef(null);
  useEffect(() => {
    let off = false;
    import(/* @vite-ignore */ here('./js/sharecard.js')).then(M => { if (!off && host.current && !host.current.childElementCount) M.mountShare(host.current, { target: 'home', theme: localStorage.getItem('evd:shareTheme') || 'mono' }); }).catch(() => {});
    return () => { off = true; };
  }, []);
  return (
    <section id="share" className="border-t border-tx/[.08] bg-page-0">
      <div className="mx-auto grid max-w-[1440px] items-center gap-12 px-6 py-24 md:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <Head k="Share Evidara" title="The Evidara mark is" em="a QR code" sub="Scan it with any phone camera to open Evidara. Pick where it leads and its colours, then share it or download it for slides, posters, clinics and classrooms." />
          <ul className="mt-8 space-y-3 text-[15px] leading-[24px] text-tx-2">
            <li className="flex gap-3"><QrCode size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" /> Turn the card to see what Evidara is</li>
            <li className="flex gap-3"><Upload size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 rotate-180" /> Download a 1080 × 1350 share image or the QR mark as SVG</li>
            <li className="flex gap-3"><Send size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" /> Share straight to apps on your phone, or copy the link</li>
          </ul>
        </div>
        <div ref={host} className="flex min-h-[420px] justify-center" aria-label="Interactive Evidara share card" />
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- footer */
function Footer() {
  const s = useLoopStatus();
  const cols = [
    ['Product', [['Explore papers', `${APP}#feed`], ['Research hub', `${APP}#hub`], ['MATRIX', `${APP}#matrix`], ['Reference checker', `${APP}#refcheck`], ['Journal club', `${APP}#jclub`]]],
    ['Community', [['Reels', `${APP}#reels`], ['Podcasts', `${APP}#podcasts`], ['People', `${APP}#people`], ['Publish with us', `${APP}#publish-with-us`]]],
    ['Open', [['References', '#references'], ['Roadmap', 'https://github.com/inzy0/EviDara/blob/main/docs/ROADMAP.md'], ['Feedback', 'https://github.com/inzy0/EviDara/issues'], ['Data sources', `${APP}#about`]]],
  ];
  return (
    <footer className="relative border-t border-tx/[.08] bg-page">
      <References />
      <div className="mx-auto grid max-w-[1440px] gap-12 px-6 py-16 md:grid-cols-[1.4fr_repeat(3,1fr)] md:px-8">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-[22px] text-tx-2">Free, honest healthcare research for students, clinicians and researchers, India to global.</p>
          <p className="mt-6 flex items-center gap-2 text-sm text-tx-2" role="status">
            <span className={`h-2 w-2 rounded-full ${s.state === 'live' ? 'bg-pos' : s.state === 'down' ? 'bg-tx-3' : 'bg-warn'}`} />
            {s.state === 'live' ? <span>Research loop live · <span className="num">{fmt(s.total)}</span> studies linked{s.ago != null ? ` · last sweep ${agoText(s.ago)}` : ''}</span>
              : s.state === 'down' ? <span>Research loop status unavailable</span> : <span>Checking the research loop</span>}
          </p>
        </div>
        {cols.map(([t, links]) => (
          <div key={t}>
            <p className="text-sm text-tx-3">{t}</p>
            <ul className="mt-4 space-y-3">{links.map(([l, h]) => <li key={l}><a href={h} className="text-sm text-tx-2 transition-colors hover:text-tx" {...(h.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{l}</a></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="mx-auto flex max-w-[1440px] flex-col items-start justify-between gap-3 border-t border-tx/[.06] px-6 py-6 text-sm text-tx-3 md:flex-row md:items-center md:px-8">
        <p>© {new Date().getFullYear()} Evidara · Educational reference, not individual medical advice · Photography via <a href="https://www.pexels.com/license/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-tx">Pexels</a> (Pexels License)</p>
        <div className="flex flex-wrap gap-5"><a href="#/privacy" className="hover:text-tx">Privacy</a><a href="#/terms" className="hover:text-tx">Terms</a><a href="https://github.com/heydamir/unslop" target="_blank" rel="noopener noreferrer" className="hover:text-tx">Design method: unslop by @heydamir</a></div>
      </div>
    </footer>
  );
}

/* ---------------------------------------------------------------- pause motion (WCAG 2.2.2: moving content can be paused) */
function MotionToggle() {
  const [off, setOff] = useState(motionOff());
  useEffect(() => onMotion(() => setOff(motionOff())), []);
  return (
    <button type="button" aria-pressed={off} onClick={() => setMotion(off)}
      className="fixed bottom-4 right-4 z-[60] min-h-11 rounded-full bg-page-1/80 px-4 text-xs text-tx-2 shadow-[0_0_0_1px_rgba(239,233,222,.1)] backdrop-blur transition-colors hover:text-tx focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
      {off ? '▶ Play motion' : '❚❚ Pause motion'}
    </button>
  );
}

/* ---------------------------------------------------------------- page + legal */
export default function App() {
  usePageMotion();
  return (
    <div className="relative">
      <div id="progress" className="progress" aria-hidden="true" />
      <a href="#top" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-lg focus:bg-page-1 focus:px-4 focus:py-2">Skip to the atlas</a>
      <Navbar />
      <main>
        <RingStory />
        <Story />
        <Sources />
        <Features />
        <Mosaic />
        <Figures />
        <Share />
        <Finale />
      </main>
      <Planet />
      <Footer />
      <MotionToggle />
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
        <a href="#/" className="inline-flex items-center gap-2 text-sm text-tx-2 hover:text-tx"><ArrowRight size={16} strokeWidth={1.5} className="rotate-180" /> Back</a>
        <p className="src mt-12">Evidara</p>
        <h1 className="mt-3 text-5xl font-medium tracking-[-0.03em]">{t}</h1>
        <div className="mt-10 space-y-8">{items.map(([h, p]) => <section key={h}><h2 className="text-xl font-medium">{h}</h2><p className="mt-2 leading-[26px] text-tx-2">{p}</p></section>)}</div>
        <p className="mt-12 text-sm text-tx-2">The full terms live in the app: <a className="text-accent-ink underline underline-offset-4" href={`${APP}#terms`}>Evidara terms</a></p>
      </div>
    </div>
  );
}
