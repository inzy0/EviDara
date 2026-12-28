import { useEffect, useRef, useState } from 'react';
import {
  Search, Orbit, FlaskConical, Clapperboard, BookOpenCheck, ArrowRight, Menu, X, Database, Lock, Scale,
  Upload, Send, CheckCircle2, Loader2, Github, Map, FileCheck2, ArrowUpRight, MessagesSquare, BookOpen,
  Table2, Image, Mic, Video, Link2, FileText, QrCode,
} from 'lucide-react';
import { RingStory } from './Ring.jsx';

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
        <circle cx="12" cy="12" r="7.5" fill="none" stroke="#fff" strokeWidth="2" />
        <circle cx="17.6" cy="6.4" r="2.8" fill="#ffd27a" />
      </svg>
    </span>
  );
}
// vt: the header's logo carries a view-transition name, so it glides into the app's logo on navigation (index.css).
function Logo({ vt = false }) {
  return <a href="#top" className={'flex items-center gap-2' + (vt ? ' evd-brand' : '')} aria-label="Evidara, back to top"><Mark /><span className="text-[17px] font-medium">Evidara</span></a>;
}

/* ---------------------------------------------------------------- navbar */
const NAV = [['Try it', '#try'], ['The atlas', '#top'], ['What it does', '#features'], ['How it works', '#how'], ['Experiments', '#experiments'], ['Share', '#share'], ['Contact', '#contact']];
function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const f = () => setScrolled(window.scrollY > 24); f(); window.addEventListener('scroll', f, { passive: true }); return () => window.removeEventListener('scroll', f); }, []);
  useEffect(() => { document.body.style.overflow = open ? 'hidden' : ''; }, [open]);
  return (
    <>
      <header className={`menubar fixed inset-x-0 top-0 z-50 transition-shadow duration-200 ease-out ${scrolled ? 'shadow-[0_8px_30px_-12px_rgba(0,0,0,.6)]' : ''}`}>
        <nav className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-6 md:px-8" aria-label="Main">
          <Logo vt />
          <ul className="hidden items-center gap-1 lg:flex">
            {NAV.map(([l, h]) => <li key={h}><a href={h} className="rounded-lg px-3 py-2 text-sm text-tx-2 transition-colors duration-150 hover:text-tx">{l}</a></li>)}
          </ul>
          <div className="flex items-center gap-2">
            <Clock />
            <a href={`${APP}#feed`} className="btn btn-primary btn-sm hidden sm:inline-flex">Open Evidara</a>
            <button type="button" onClick={() => setOpen(true)} className="btn btn-quiet btn-sm w-9 justify-center px-0 lg:hidden" aria-label="Open menu"><Menu size={18} strokeWidth={1.5} /></button>
          </div>
        </nav>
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
  return <span className="mr-2 hidden text-[13px] font-medium text-tx-2 num xl:inline" aria-hidden="true">{d}&nbsp;&nbsp;{t}</span>;
}

/* ---------------------------------------------------------------- hero + atlas story (the fourth axis) */
function useAtlas() {
  const host = useRef(null);
  const [atlas, setAtlas] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let ctl, off = false;
    import(/* @vite-ignore */ here('./js/atlas3d.js'))
      .then(M => M.mountAtlas(host.current, { compact: window.innerWidth < 1024, globe: '#141a38' }))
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
            <p className="src mt-4">{st ? `${fmt(st.wSum)} heading tags · a paper under three headings counts three times` : 'Loading the atlas'}</p>
          </>)}
          {ch(2, <>
            <p className="src">02 · The fourth axis</p>
            <h2 className="mt-3 text-[clamp(1.6rem,2.6vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.02em]">Turn the lens from the world <Em>to India</Em></h2>
            <p className="mt-4 max-w-[32rem] text-[16px] leading-[26px] text-tx-2">The same headings, measured only by papers with an Indian affiliation. The landscape re-forms: what the world studies most is not always what India studies most. Scrub the lens under the globe to move between them.</p>
            <p className="src mt-4">{st ? `India: ${fmt(st.iSum)} tags, ${(st.avgShare * 100).toFixed(1)}% of the world's` : '\u00a0'}</p>
          </>)}
          {ch(3, <>
            <p className="src">03 · Where India looks harder</p>
            <h2 className="mt-3 text-[clamp(1.6rem,2.6vw,2.25rem)] font-medium leading-[1.15] tracking-[-0.02em]">Coral marks what India studies at <Em>twice its share</Em> or more</h2>
            <p className="mt-4 max-w-[32rem] text-[16px] leading-[26px] text-tx-2">
              {st ? `${fmt(st.hot)} headings qualify. ` : ''}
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
  return <sup className="cite">[{ns.map((k, i) => <span key={k}>{i ? ', ' : ''}<a href={`#ref-${k}`} aria-label={`Reference ${k}`}>{k}</a></span>)}]</sup>;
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

/* ---------------------------------------------------------------- inside the app (real screenshots of Evidara) */
const SHOTS = [
  ['hub', 'Research hub', 'The Research hub: a topic search across every open database, with umbrella topics to pick from'],
  ['refcheck', 'Reference checker', 'The Reference checker: paste a reference list; each reference is looked up and flagged'],
  ['matrix', 'MATRIX', 'MATRIX: the healthcare system atlas, a ring of 245 parameters and 352 typed links'],
  ['podcasts', 'Podcasts', 'Podcasts: daily episodes made from open-access papers, in their own words'],
];
function Gallery() {
  return (
    <section id="inside" className="mx-auto max-w-[1440px] px-6 pb-24 md:px-8 md:pb-32">
      <Head k="Inside Evidara" title="What you will" em="see" sub="Screenshots of the app itself, in the Studio glass look. Open any of them to try it." />
      <div className="mt-12 grid gap-5 md:grid-cols-2">
        {SHOTS.map(([r, t, alt]) => (
          <Win key={r} as="a" href={`${APP}#${r}`} title={t} right="open ↗" className="shot block min-w-0" bodyClass="p-0">
            <img src={here(`./assets/landing/app-${r}.webp`)} width="1440" height="900" loading="lazy" decoding="async" alt={alt} className="block h-auto w-full rounded-b-[14px]" />
          </Win>
        ))}
      </div>
    </section>
  );
}

function References() {
  return (
    <section id="references" className="border-t border-tx/[.08]">
      <div className="mx-auto max-w-[1440px] px-6 py-24 md:px-8 md:py-28">
        <Head k="References" title="Where the numbers and checks" em="come from" sub="The sources behind the figures and checks on this page. Every DOI was looked up in Crossref." />
        <ol className="mt-10 grid gap-x-10 gap-y-3 md:grid-cols-2">
          {REFS.map(([text, url, label], i) => (
            <li key={i} id={`ref-${i + 1}`} className="ref grid grid-cols-[28px_1fr] gap-2 text-[14px] leading-[22px] text-tx-2">
              <span className="src pt-0.5">{i + 1}.</span>
              <span>{text} <a href={url} target="_blank" rel="noopener noreferrer" className="break-all text-accent-ink underline underline-offset-4 hover:text-tx">{label}</a></span>
            </li>
          ))}
        </ol>
      </div>
    </section>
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

/* ---------------------------------------------------------------- how it works */
const STEPS = [
  ['01', 'Ask', 'One question, every open database', 'Search Europe PMC, OpenAlex, Crossref, DOAJ, ClinicalTrials.gov and more at once, or let the Research hub combine what it finds into a cited chapter you can question.', 'hub', 'Open the Research hub', [1, 3, 4, 11]],
  ['02', 'Check', 'Test it before you trust it', 'The Validator scores reporting against CONSORT, STROBE and PRISMA. The Reference checker catches fabricated, wrong and retracted citations. Every claim keeps its evidence grade.', 'validate', 'Open the Validator', [7, 8, 9]],
  ['03', 'Connect', 'See where it sits, then share it', 'Open any condition in MATRIX to see biology, environment, tests, treatments and gaps on one orbit. Turn the paper into a reel or a podcast in its own words.', 'matrix', 'Open MATRIX'],
];
function How() {
  return (
    <section id="how" className="mx-auto max-w-[1440px] px-6 py-24 md:px-8 md:py-32">
      <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="lg:sticky lg:top-28 lg:self-start"><Head k="How it works" title="Ask, check," em="connect" sub="Three steps from a question to evidence you can stand behind." /></div>
        <ol className="border-t border-tx/[.08]">
          {STEPS.map(([n, k, t, b, r, cta, refs]) => (
            <li key={n} className="grid gap-4 border-b border-tx/[.08] py-8 md:grid-cols-[64px_1fr]">
              <span className="src pt-1">{n}</span>
              <div>
                <p className="text-sm text-tx-3">{k}</p>
                <h3 className="mt-1 text-2xl font-medium leading-tight">{t}</h3>
                <p className="mt-3 max-w-[36rem] text-[15px] leading-[24px] text-tx-2">{b}{refs && <Cite n={refs} />}</p>
                <a href={`${APP}#${r}`} className="mt-4 inline-flex items-center gap-1.5 text-sm text-tx transition-colors hover:text-accent-ink">{cta} <ArrowRight size={16} strokeWidth={1.5} /></a>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- experiment lab (product preview) */
const XSTEPS = [
  ['Frame it', 'Question, prediction and a time frame, written before the data.'],
  ['Build in sections', 'Each section carries its justification, its reasoning and how you got there.'],
  ['Attach the evidence', 'Tables and charts, images, audio, video, links and documents. Talk to write.'],
  ['Test it', 'Live statistics on your own numbers, with an honest verdict.'],
  ['Review and publish', 'Filling index, rigour checklist and an optional AI review, then Explore → Experiments.'],
];
// example data, shown as an example
const BEFORE = [6.2, 7.0, 5.8, 7.5, 6.6], AFTER = [3.0, 3.8, 2.6, 4.4, 3.4];
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
function Experiments() {
  const [step, setStep] = useState(0);
  const Row = ({ k, v }) => <div className="grid grid-cols-[120px_1fr] gap-4 border-b border-tx/[.06] py-3 last:border-0"><span className="text-sm text-tx-3">{k}</span><span className="text-[15px]">{v}</span></div>;
  const panels = [
    <div key="0">
      <Row k="Question" v="Does eccentric loading reduce tendon pain in recreational runners?" />
      <Row k="Prediction" v="Pain (0 to 10) will be lower after 6 weeks than at baseline" />
      <Row k="Time frame" v="6 weeks · baseline, week 3, week 6" />
    </div>,
    <ol key="1" className="space-y-2">
      {[['01', 'Idea and rationale', 'Justification · Reasoning'], ['02', 'Hypothesis', 'Prediction stated first'], ['03', 'Method', 'Protocol · Measures'], ['04', 'Data', '5 runners · pain 0 to 10'], ['05', 'Interpretation', 'Limits stated']].map(([n, t, m], i) => (
        <li key={n} className={`flex items-center justify-between gap-4 rounded-lg px-4 py-3 ${i < 2 ? 'bg-page-2' : 'bg-page-0'} hair`}><span className="flex gap-3"><span className="src">{n}</span><span className="text-[15px]">{t}</span></span><span className="src hidden sm:inline">{m}</span></li>))}
    </ol>,
    <div key="2">
      <table className="w-full text-left text-sm">
        <thead><tr className="text-tx-3"><th className="py-2 font-normal">Runner</th><th className="py-2 text-right font-normal">Baseline</th><th className="py-2 text-right font-normal">Week 6</th></tr></thead>
        <tbody className="num">{BEFORE.map((b, i) => <tr key={i} className="border-t border-tx/[.06]"><td className="py-2">R{i + 1}</td><td className="py-2 text-right">{b.toFixed(1)}</td><td className="py-2 text-right">{AFTER[i].toFixed(1)}</td></tr>)}</tbody>
      </table>
      <div className="mt-4 flex flex-wrap gap-2">{[[Table2, 'Table'], [Image, 'Image'], [Mic, 'Voice note'], [Video, 'Video'], [Link2, 'Link'], [FileText, 'PDF']].map(([I, t]) => <span key={t} className="inline-flex items-center gap-1.5 rounded-md bg-page-0 px-2.5 py-1 text-sm text-tx-2 hair"><I size={16} strokeWidth={1.5} />{t}</span>)}</div>
    </div>,
    <div key="3">
      {[['Baseline', BEFORE], ['Week 6', AFTER]].map(([t, a]) => (
        <div key={t} className="grid grid-cols-[88px_1fr_48px] items-center gap-3 py-3">
          <span className="text-sm text-tx-3">{t}</span>
          <div className="relative h-6 rounded bg-page-0 hair">{a.map((v, i) => <span key={i} className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${t === 'Week 6' ? 'bg-accent' : 'bg-tx-2'}`} style={{ left: `${v * 10}%` }} />)}</div>
          <span className="num text-right text-sm">{mean(a).toFixed(1)}</span>
        </div>))}
      <div className="src mt-1 flex justify-between pl-[100px] pr-[60px]"><span>0</span><span>5</span><span>10</span></div>
      <p className="mt-4 rounded-lg bg-page-0 px-4 py-3 text-sm text-tx-2 hair">Example result: mean pain fell from {mean(BEFORE).toFixed(1)} to {mean(AFTER).toFixed(1)}, consistent with the prediction. Five runners, no control group.</p>
    </div>,
    <div key="4">
      <ul className="grid gap-2 sm:grid-cols-2">{['Clear question', 'Baseline recorded', 'Prediction stated first', 'Limits stated'].map(t => <li key={t} className="flex items-center gap-2 text-[15px]"><CheckCircle2 size={16} strokeWidth={1.5} className="text-pos" />{t}</li>)}</ul>
      <div className="mt-5 rounded-lg bg-page-0 px-4 py-3 hair"><p className="text-[15px]">Submitted for review</p><p className="src mt-1">Published in Explore → Experiments once approved · not peer reviewed</p></div>
    </div>,
  ];
  return (
    <section id="experiments" className="border-t border-tx/[.08] bg-page-0">
      <div className="mx-auto grid max-w-[1440px] gap-12 px-6 py-24 md:px-8 md:py-32 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center">
        <div>
          <Head k="Experiment Lab" title="Not a study yet? Run it as" em="an experiment" sub="A case review, a guideline tried in your clinic, an N-of-1 or an idea of your own, built with the evidence, the data and the reasoning in view." />
          <ol className="mt-8 border-t border-tx/[.08]" aria-label="Steps">
            {XSTEPS.map(([t, d], i) => (
              <li key={t} className="border-b border-tx/[.08]">
                <button type="button" onClick={() => setStep(i)} aria-pressed={step === i} className={`grid w-full grid-cols-[32px_1fr] gap-2 py-4 text-left transition-colors duration-150 ${step === i ? 'text-tx' : 'text-tx-3 hover:text-tx-2'}`}>
                  <span className="src pt-0.5">{String(i + 1).padStart(2, '0')}</span>
                  <span><span className="block text-[15px]">{t}</span>{step === i && <span className="mt-1 block text-sm leading-[22px] text-tx-2">{d}</span>}</span>
                </button>
              </li>))}
          </ol>
          <div className="mt-8 flex flex-wrap gap-3"><a href={`${APP}#lab`} className="btn btn-primary">Open the Experiment Lab</a><a href={`${APP}#feed?tab=c-exp`} className="btn btn-quiet">Browse experiments</a></div>
        </div>
        <Win as="div" title="Experiment Lab" icon={FlaskConical} right={`Example · step ${step + 1} of 5`} className="min-w-0" bodyClass="min-h-[340px] p-5 md:p-6">
          <div className="rise" key={step}>{panels[step]}</div>
        </Win>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- closing call to action */
function Start() {
  return (
    <PhotoBand id="start" src="band-library" k="Free to read · no account needed" title="Start with" em="a question" sub="Sign in only to save, post or join the community. Everything else is open.">
      <div className="mt-8 flex flex-wrap gap-3"><a href={`${APP}#feed`} className="btn btn-primary">Open Evidara <ArrowRight size={18} strokeWidth={1.5} /></a><a href={`${APP}#about`} className="btn btn-glass">About and sources</a></div>
    </PhotoBand>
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

/* ---------------------------------------------------------------- toolkit */
const TOOLS = [
  [Search, 'Explore papers', 'Millions of open-access records from 24 research services in one feed, filtered by field, design and India focus.', 'feed'],
  [MessagesSquare, 'Research hub', 'Ask a question and get a combined answer drawn only from the papers it found, each one cited.', 'hub'],
  [Orbit, 'MATRIX', 'Health system, conditions, sports physio and osteoarthritis atlases with typed, evidence-graded links.', 'matrix'],
  [FileCheck2, 'Reference checker', 'Fabricated DOIs, wrong papers and retractions flagged, and a corrected Vancouver list in one click.', 'refcheck'],
  [FlaskConical, 'Experiment Lab', 'Run an idea with evidence, data, a time frame and visible reasoning, then publish it for review.', 'lab'],
  [Clapperboard, 'Reels and podcasts', 'Short video and audio made from a paper’s own words, posted by verified members.', 'reels'],
];
function Toolkit() {
  return (
    <section id="tools" className="mx-auto max-w-[1440px] px-6 pb-24 md:px-8 md:pb-32">
      <Head k="The toolkit" title="Everything in one place" em="to read well" />
      <div className="win mt-12 grid gap-px overflow-hidden bg-tx/[.08] sm:grid-cols-2 lg:grid-cols-3">
        {TOOLS.map(([Icon, t, d, r]) => (
          <a key={t} href={`${APP}#${r}`} className="tool-tile group flex flex-col p-6 transition-colors duration-150 ease-out md:p-8">
            <div className="flex items-center justify-between text-tx-2"><span className={`app-ico app-ico-${r}`} aria-hidden="true"><Icon size={20} strokeWidth={1.75} /></span><ArrowUpRight size={16} strokeWidth={1.5} className="text-tx-3 transition-colors group-hover:text-tx" /></div>
            <h3 className="mt-6 text-lg font-medium">{t}</h3>
            <p className="mt-2 text-[15px] leading-[24px] text-tx-2">{d}</p>
          </a>
        ))}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- trust */
function Trust() {
  const B = [
    [Database, 'Open sources only', 'Europe PMC, OpenAlex, Crossref, ClinicalTrials.gov, Open Targets, MeSH and more. Every number links back to where it came from.', [1, 2, 3, 4, 10, 11]],
    [Lock, 'No patient data', 'Evidara stores no patient information. Manuscripts you check stay in your browser; only reference strings are looked up.'],
    [Scale, 'Honest about limits', '“Not found” is not proof of fabrication, co-studied is not causal, and automatic links are labelled automatic.'],
  ];
  return (
    <section id="trust" className="border-t border-tx/[.08]">
      <div className="mx-auto max-w-[1440px] px-6 py-24 md:px-8 md:py-32">
        <Head k="Why trust it" title="Built to be" em="checked" />
        <div className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
          {B.map(([Icon, t, d, refs]) => (
            <div key={t}>
              <Icon size={18} strokeWidth={1.5} className="text-tx-2" />
              <h3 className="mt-4 text-lg font-medium">{t}</h3>
              <p className="mt-2 text-[15px] leading-[24px] text-tx-2">{d}{refs && <Cite n={refs} />}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- contact */
// The message becomes a public GitHub issue (Evidara's feedback channel); nothing is sent anywhere else.
// A dropped reference list goes straight into the Reference checker on this device (same site, same storage).
function ContactForm() {
  const [f, setF] = useState({ name: '', role: 'Student', country: '', topic: 'Feature idea', message: '' });
  const [state, setState] = useState('idle');
  const [file, setFile] = useState(null);
  const [drag, setDrag] = useState(false);
  const set = k => e => setF(s => ({ ...s, [k]: e.target.value }));
  const takeFile = async fl => {
    if (!fl) return;
    if (fl.size > 2e6) { setFile({ name: fl.name, err: 'Over 2 MB. Upload PDFs and Word files inside the Reference checker instead.' }); return; }
    if (!/\.(txt|bib|ris|md|csv)$/i.test(fl.name) && !fl.type.startsWith('text')) { setFile({ name: fl.name, err: 'Text, .bib or .ris here. PDFs and Word files go straight into the Reference checker.' }); return; }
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
  const lab = 'mb-2 block text-sm text-tx-2';
  return (
    <section id="contact" className="border-t border-tx/[.08] bg-page-0">
      <div className="mx-auto grid max-w-[1440px] gap-12 px-6 py-24 md:px-8 md:py-32 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <Head k="Get involved" title="Tell us what to build" em="next" sub="Evidara grows from what its readers ask for. Ideas, missing data sources, bugs and partnerships all start here." />
          <ul className="mt-8 space-y-4 text-[15px] leading-[24px] text-tx-2">
            <li className="flex gap-3"><Github size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" /> Your message opens as a public GitHub issue, so keep private details out of it.</li>
            <li className="flex gap-3"><FileCheck2 size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" /> Drop a reference list and it waits in the Reference checker, on this device only.</li>
            <li className="flex gap-3"><Map size={18} strokeWidth={1.5} className="mt-0.5 shrink-0" /> Tell us your country so regional sources get priority.</li>
          </ul>
        </div>
        <Win as="form" onSubmit={submit} noValidate title="New message" icon={Send} right="opens on GitHub">
          {state === 'sent' ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center text-center rise">
              <CheckCircle2 size={32} strokeWidth={1.5} className="text-pos" />
              <h3 className="mt-4 text-2xl font-medium">Opened on GitHub</h3>
              <p className="mt-3 max-w-sm text-tx-2">Your message is filled in on a new tab. Press “Submit new issue” there to send it, and allow pop-ups if nothing opened.</p>
              <button type="button" onClick={() => { setState('idle'); setF(s => ({ ...s, message: '' })); }} className="btn btn-quiet mt-6">Write another</button>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className={lab}>Name, optional</span><input className="field" value={f.name} onChange={set('name')} placeholder="How to credit you" autoComplete="name" /></label>
              <label className="block"><span className={lab}>Country</span><input className="field" value={f.country} onChange={set('country')} placeholder="India" autoComplete="country-name" /></label>
              <label className="block"><span className={lab}>I am a</span>
                <select className="field" value={f.role} onChange={set('role')}>{['Student', 'Clinician', 'Physiotherapist', 'Researcher', 'Educator', 'Creator', 'Other'].map(o => <option key={o} className="bg-page-1">{o}</option>)}</select></label>
              <label className="block"><span className={lab}>About</span>
                <select className="field" value={f.topic} onChange={set('topic')}>{['Feature idea', 'Missing data source', 'Bug', 'Partnership', 'Other'].map(o => <option key={o} className="bg-page-1">{o}</option>)}</select></label>
              <label className="block sm:col-span-2"><span className={lab}>Message</span>
                <textarea className="field min-h-[132px] resize-y" value={f.message} onChange={set('message')} placeholder="What should Evidara do better" required minLength={10} /></label>
              <div className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl px-4 py-6 text-center transition-colors duration-150 sm:col-span-2 ${drag ? 'bg-accent/10 shadow-[inset_0_0_0_1px_rgba(61,139,255,.7)]' : 'bg-page-0 hair hover:bg-page-2'}`}
                onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); takeFile(e.dataTransfer.files[0]); }}
                onClick={() => document.getElementById('refFile').click()} role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') document.getElementById('refFile').click(); }}>
                <input id="refFile" type="file" accept=".txt,.bib,.ris,.md,.csv,text/plain" className="hidden" onChange={e => takeFile(e.target.files[0])} />
                <Upload size={18} strokeWidth={1.5} className="text-tx-2" />
                {file ? (file.err ? <p className="text-sm text-warn">{file.name}: {file.err}</p>
                  : <p className="text-sm">{file.name} · {file.lines} lines ready · <a href={`${APP}#refcheck`} className="text-accent-ink underline underline-offset-4" onClick={e => e.stopPropagation()}>check them now</a></p>)
                  : <p className="text-sm text-tx-2">Drop a reference list to check it (.txt, .bib, .ris), optional</p>}
              </div>
              <button type="submit" disabled={state === 'sending' || f.message.trim().length < 10} className="btn btn-primary justify-center disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2">
                {state === 'sending' ? <><Loader2 size={18} strokeWidth={1.5} className="spin" /> Opening GitHub</> : <><Send size={16} strokeWidth={1.5} /> Send as a GitHub issue</>}
              </button>
              {f.message && f.message.trim().length < 10 && <p className="text-center text-sm text-tx-3 sm:col-span-2">A few more words, at least 10 characters</p>}
            </div>
          )}
        </Win>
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
    <footer className="border-t border-tx/[.08]">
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
        <PhotoBand src="band-lab" k="From the bench" title="Evidence you can" em="trace to its source" sub="Every number links back to the open record it came from: the study, the trial registration, the retraction notice. Nothing is invented, and AI never writes the science." />
        <Features />
        <Mosaic />
        <Gallery />
        <Figures />
        <How />
        <Experiments />
        <Toolkit />
        <Trust />
        <References />
        <Start />
        <Share />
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
        <a href="#/" className="inline-flex items-center gap-2 text-sm text-tx-2 hover:text-tx"><ArrowRight size={16} strokeWidth={1.5} className="rotate-180" /> Back</a>
        <p className="src mt-12">Evidara</p>
        <h1 className="mt-3 text-5xl font-medium tracking-[-0.03em]">{t}</h1>
        <div className="mt-10 space-y-8">{items.map(([h, p]) => <section key={h}><h2 className="text-xl font-medium">{h}</h2><p className="mt-2 leading-[26px] text-tx-2">{p}</p></section>)}</div>
        <p className="mt-12 text-sm text-tx-2">The full terms live in the app: <a className="text-accent-ink underline underline-offset-4" href={`${APP}#terms`}>Evidara terms</a></p>
      </div>
    </div>
  );
}
