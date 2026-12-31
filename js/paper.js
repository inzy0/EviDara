// Paper page (alphaXiv /abs style, landscape): Overview · Read paper · Figures · Author statements · Discuss.
import { influenceCard } from './icite.js';
import { h, store, toast, copyText, download, spinner, splitSentences, uid } from './util.js';
import { icon } from './icons.js';
import { getArticle, getFullText, abstractSections, keyOf, relatedPapers, articleKeyFromWork, openAccessLink } from './api.js';
import { checks, score, studyDesign, reuse } from './verify.js';
import { STYLES as CITE } from './cite.js';
import { figImg, pdfUrl, figCandidates } from './figures.js';
import { videoPlayer, paperSlides } from './vplayer.js';
import { idb } from './idb.js';
import { completed, finishReadingCard } from './learning.js';
import { richPara } from './readerfmt.js';
import { tableBlock, figureBlock, aiPanel } from './visuals.js';
import { setPaper } from './figai.js';
// What the AI figure mode may read for this paper: the abstract and the paragraphs that cite each item.
const regPaper = ctx => { const { a, full } = ctx; setPaper(keyOf(a), { title: a.title, journal: a.journal, year: a.year, doi: a.doi, pmcid: a.pmcid, abstract: (ctx.abs || []).map(x => x.text).join(' '), sections: full?.sections || [] }); };
import { buildPrompt, coverDataUrl, aiReady, generateAI, aiImages, removeAI, coverChoice, adminCover, ensureAdminCovers, readFigureRef } from './imagegen.js';
import { openSpotlight } from './spotlight.js';
import { discussCard as aiDiscussCard } from './aidiscuss.js';
import { reflectionCard } from './reflect.js';
import { conclusionReel } from './reels.js';
import * as Audio from './audio.js';
import * as Pod from './podcast.js';
import * as Vid from './video.js';
import * as Lib from './library.js';
import { theme, updateQuotaLine, profile, bloomSVG } from './core.js';
import { authorChips, likes, share, saveToLibrary, toggleLike, refreshLikeCounts } from './feed.js';
import { online, user, api, requireVerified } from './backend.js';

const view = document.getElementById('view');
const TABS = [['overview', 'Overview'], ['read', 'Read paper'], ['talk', 'Talk to this study'], ['analysis', 'Analysis'], ['figures', 'Figures'], ['authors', 'Author statements'], ['reflect', 'Reflect & earn'], ['discuss', 'Discuss'], ['next', 'Read next']];

// Open the same paper as an Evidara article page built from OpenAlex (used when Europe PMC has no record or is down).
// Returns true if it redirected. Works for a PMC id, a PubMed id, or a bare DOI.
async function openFromOpenAlex(key) {
  let q = null;
  if (/^PMC\d+$/i.test(key)) q = `pmcid:${key.toUpperCase()}`;
  else if (/^MED:\d+$/i.test(key)) q = `pmid:${key.split(':')[1]}`;
  else if (/^\d+$/.test(key)) q = `pmid:${key}`;
  else if (/^10\.\d{4,}\//.test(key)) q = `doi:${key}`;
  if (!q) return false;
  try {
    const { oaUrl } = await import('./api.js'); const { articleHref } = await import('./art.js');
    const w = await (await fetch(oaUrl(`https://api.openalex.org/works/${encodeURIComponent(q)}?select=id,display_name,doi,publication_year,primary_location,authorships`), { signal: AbortSignal.timeout(6000) })).json();
    if (w?.display_name) {
      const d = w.doi ? w.doi.replace('https://doi.org/', '') : null;
      location.replace(articleHref({ id: d ? 'doi:' + d.toLowerCase() : 'oa:' + String(w.id).split('/').pop(), doi: d, title: w.display_name, year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', authors: (w.authorships || []).map(x => x.author?.display_name).filter(Boolean), dbs: ['OpenAlex'] }));
      return true;
    }
  } catch { /* caller shows a message */ }
  return false;
}

export async function paper([key, tabArg]) {
  if (!key) { view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('p', {}, 'No paper was chosen. Open one from a search or the feed.'), h('div', { class: 'row', style: 'justify-content:center' }, h('a', { class: 'btn small', href: '#feed' }, 'Explore papers'))))); return; }
  const loadEl = spinner('Loading paper');
  view.replaceChildren(loadEl);
  // Sweet spot: show the paper fast. Europe PMC can be slow (up to ~90 s on a cold record), so we race it against a
  // 7 s deadline and, if it is slow, open the same paper from OpenAlex instead of waiting. The Europe PMC request
  // keeps running and warms the cache for next time. A short message tells the reader we are switching sources.
  const slowMsg = setTimeout(() => { if (loadEl.isConnected) loadEl.append(h('div', { class: 'meta', style: 'margin-top:8px' }, 'Europe PMC is taking a moment — opening it from another source…')); }, 3500);
  const SLOW = Symbol('slow');
  const got = getArticle(key); got.catch(() => {}); // stay handled if the deadline wins first
  let a;
  try {
    const r = await Promise.race([got, new Promise(res => setTimeout(() => res(SLOW), 7000))]);
    if (r === SLOW) { clearTimeout(slowMsg); if (await openFromOpenAlex(key)) return; a = await got; }
    else a = r;
  } catch (e) {
    clearTimeout(slowMsg);
    // Europe PMC down or too slow: open the same paper as an Evidara article page built from OpenAlex.
    if (await openFromOpenAlex(key)) { toast('Europe PMC is not answering right now, so this paper opens from OpenAlex.'); return; }
    view.replaceChildren(h('div', { class: 'empty' }, `Could not load this paper: ${e.message}. `, h('button', { class: 'btn small', type: 'button', onclick: () => paper([key, tabArg]) }, 'Retry'))); return;
  }
  clearTimeout(slowMsg);
  // Europe PMC answered but has no such record: fall back to OpenAlex before giving up, so shared / direct links still open.
  if (!a) { if (await openFromOpenAlex(key)) return; view.replaceChildren(h('div', { class: 'empty' }, 'This paper is not in Europe PMC or OpenAlex. ', h('a', { class: 'btn small ghost', href: `https://www.ncbi.nlm.nih.gov/pmc/articles/${encodeURIComponent(key)}/`, target: '_blank', rel: 'noopener noreferrer' }, 'Try PubMed Central ↗'))); return; }
  const k = keyOf(a);
  let tab = TABS.some(t => t[0] === tabArg) ? tabArg : 'overview';
  import('./stats.js').then(S => S.track('open', 'Europe PMC')).catch(() => {});
  const ctx = { a, full: null, fullErr: null, abs: abstractSections(a.abstractHtml) };
  // Studies in another language are translated into English automatically (title, abstract, then the full text).
  const TR = await import('./translate.js');
  ctx.lang = TR.languageOf(`${a.title} ${ctx.abs.map(x => x.text).join(' ')}`.slice(0, 2000), a.language);
  let trNote = null;
  if (ctx.lang !== 'en') {
    view.replaceChildren(spinner(`Translating this study from ${TR.langName(ctx.lang)} into English`));
    try {
      const src = [a.title, ...ctx.abs.flatMap(x => [x.title || '', x.text])];
      const en = await TR.translate(src, ctx.lang);
      ctx.original = { title: a.title, abs: ctx.abs.map(x => ({ ...x })) };
      a.title = en[0] || a.title;
      ctx.abs = ctx.abs.map((x, i) => ({ ...x, title: en[1 + i * 2] || x.title, text: en[2 + i * 2] || x.text }));
      trNote = h('details', { class: 'trnote' }, h('summary', {}, `Machine-translated from ${TR.langName(ctx.lang)} into English (Evidara AI translator). Check key numbers against the original. Show the original`),
        h('p', {}, h('b', {}, ctx.original.title)), ...ctx.original.abs.map(x => h('p', {}, x.title ? h('b', {}, x.title + ': ') : null, x.text)));
      import('./stats.js').then(S => S.track('feature', 'translated paper')).catch(() => {});
    } catch (e) { trNote = h('div', { class: 'trnote' }, `This study is in ${TR.langName(ctx.lang)}. Automatic translation is unavailable right now (${e.message}).`); }
  }
  const body = h('div', { class: 'ptab' });
  const railCard = h('div', { class: 'rcard' });
  const tabsEl = h('div', { class: 'seg wide', role: 'tablist' }, ...TABS.map(([id, l]) => h('button', { type: 'button', role: 'tab', class: id === tab ? 'on' : '', onclick: () => {
    tab = id; history.replaceState(null, '', `#paper/${encodeURIComponent(k)}${id === 'overview' ? '' : '/' + id}`);
    tabsEl.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === l)); draw(); } }, l)));

  const links = [a.doi && ['DOI', `https://doi.org/${a.doi}`], a.pmcid && ['Europe PMC', `https://europepmc.org/article/PMC/${a.pmcid}`], a.pmid && ['PubMed', `https://pubmed.ncbi.nlm.nih.gov/${a.pmid}/`]].filter(Boolean);
  const likeB = h('button', { class: 'act' + (likes.has(k) ? ' on' : ''), type: 'button', 'aria-label': 'Like', dataset: { like: k }, onclick: () => toggleLike(k, likeB) }, icon('heart', 18), h('span', {}, 'Like'));
  setTimeout(() => refreshLikeCounts(view), 0);
  const wall = adminCover(k) || coverDataUrl(a, { w: 1600, h: 520, withText: false });
  ensureAdminCovers().then(() => { const c = adminCover(k); const img = view.querySelector('.pwall img'); if (c && img) img.src = c; }).catch(() => {});
  const header = h('header', { class: 'phead paper-head', 'data-doi': a.doi || undefined },
    wall ? h('div', { class: 'pwall', 'aria-hidden': 'true' }, h('img', { src: wall, alt: '' })) : null,
    h('div', { class: 'chips' }, h('span', { class: 'chip' }, studyDesign(a)), h('span', { class: 'chip' }, a.journal), h('span', { class: 'chip' }, a.date), h('span', { class: 'chip' }, reuse(a).label), a.source === 'PPR' ? h('span', { class: 'chip warn' }, 'Preprint') : null),
    h('h1', { class: 'ptitle-xl' }, a.title),
    integrityBanner(a),
    trNote,
    authorChips(a, 8),
    h('div', { class: 'actions' }, likeB,
      h('button', { class: 'act', type: 'button', onclick: () => saveToLibrary(a) }, icon('bookmark', 18), h('span', {}, 'Save')),
      h('button', { class: 'act', type: 'button', onclick: () => share(a) }, icon('share', 18), h('span', {}, 'Share')),
      h('button', { class: 'act', type: 'button', title: 'A shareable research-spotlight image built from this study', onclick: () => openSpotlight(a, ctx.full) }, icon('studio', 18), h('span', {}, 'Spotlight')),
      h('button', { class: 'act', type: 'button', title: 'Add this paper to your journal club evidence table and handout', onclick: async () => (await import('./jclub.js')).addKey(k) }, icon('book', 18), h('span', {}, 'Journal club')),
      h('a', { class: 'act', href: `#validate/${encodeURIComponent(k)}`, title: 'Appraise this study against reporting guidelines (CONSORT, STROBE, PRISMA…)' }, icon('check', 18), h('span', {}, 'Validate')),
      reuse(a).derivatives ? h('button', { class: 'act', type: 'button', onclick: () => Pod.enqueue(a, 'long', { playNow: true }) }, icon('headphones', 18), h('span', {}, 'Play audio')) : null,
      reuse(a).derivatives ? h('a', { class: 'act', href: `#reels/${encodeURIComponent(k)}` }, icon('reels', 18), h('span', {}, 'Reel')) : null,
      reuse(a).derivatives ? h('a', { class: 'act', href: `#studio?paper=${encodeURIComponent(k)}`, title: 'Make a video, voice-over and post from this paper in Studio (its licence allows adaptations)' }, icon('studio', 18), h('span', {}, 'Make a video')) : null,
      a.pmcid ? h('a', { class: 'act', href: pdfUrl(a.pmcid), target: '_blank', rel: 'noopener noreferrer' }, icon('pdf', 18), h('span', {}, 'PDF')) : null,
      ...links.map(([l, u]) => h('a', { class: 'act', href: u, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 16), h('span', {}, l)))),
    tabsEl);

  const citeOut = h('pre', { class: 'mono cite-out' }, CITE.Vancouver(a));
  const citeTabs = h('div', { class: 'seg small' }, ...Object.keys(CITE).map((s, i) => h('button', { type: 'button', class: i === 0 ? 'on' : '', onclick: e => {
    citeOut.textContent = CITE[s](a); citeTabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, s)));
  const concCard = h('div', { class: 'rcard concwrap' });
  const drawConc = () => concCard.replaceChildren(
    h('div', { class: 'rhead' }, h('b', {}, 'Conclusion reel'), h('span', { class: 'meta' }, 'Evidara score')),
    conclusionReel(a, ctx.full),
    h('p', { class: 'note' }, 'The authors’ conclusion in their own words, with Evidara’s evidence-strength signal (from design & reporting, not a verdict on the findings).'));
  drawConc();
  const rail = h('aside', { class: 'rail' }, concCard, railCard,
    h('div', { class: 'rcard' }, h('b', {}, 'Cite'), citeTabs, citeOut, h('div', { class: 'row' },
      h('button', { class: 'btn small', type: 'button', onclick: () => copyText(citeOut.textContent) }, 'Copy'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`${(a.authors[0]?.last || 'ref').replace(/\W/g, '')}${a.year}.bib`, CITE.BibTeX(a)) }, '.bib'))));
  view.replaceChildren(h('div', { class: 'cols paper' }, h('div', { class: 'center wide' }, header, body), rail));

  const drawRail = () => {
    const cs = checks(a, ctx.full); const sc = score(cs);
    railCard.replaceChildren(h('div', { class: 'rhead' }, h('b', {}, 'Verification card'), h('span', { class: `chip ${sc.cls}` }, sc.label)),
      ...cs.map(c => h('div', { class: 'vrow' }, h('span', { class: `chip ${c.state === 'info' ? '' : c.state}` }, c.label), h('div', {}, c.detail), h('div', { class: 'meta' }, c.source))),
      h('p', { class: 'note' }, 'A passed check means the record shows it, not that the findings are correct.'));
  };
  const draw = () => {
    body.replaceChildren();
    ({ overview, read, talk, analysis, figures, authors, discuss, next: readnext, reflect })[tab](body, ctx);
  };
  drawRail();
  ctx.loadFull = async () => {
    ctx.fullErr = null; ctx.full = null;
    try { ctx.full = await getFullText(a.pmcid); } catch (e) { ctx.fullErr = e.message; }
    try { if (ctx.full) drawConc(); } catch { /* keep abstract reel */ }
    if (ctx.full && !ctx.full._en) { const sample = (ctx.full.sections || []).slice(0, 3).map(x => x.text).join(' ').slice(0, 2000); ctx.fullLang = TR.languageOf(sample, a.language); }
    if (ctx.full && ctx.fullLang && ctx.fullLang !== 'en' && !ctx.full._en) translateFull(ctx).then(() => { if (document.body.contains(body) && tab === 'read') draw(); }).catch(() => {});
    if (!ctx.abs.length && ctx.full?.abstract?.length) ctx.abs = ctx.full.abstract;
    if (document.body.contains(body)) {
      drawRail();
      // Once the reader has used the Analysis tab (a customised analysis, an automatic meta-analysis, edited numbers),
      // a late full text must not wipe that work: offer to redo it with the full text instead.
      if (tab === 'analysis' && ctx.analysisTouched) {
        if (ctx.full && !body.querySelector('.fulltext-ready')) body.prepend(h('div', { class: 'note fulltext-ready row' }, 'The full text has loaded. The analysis below still uses the abstract. ',
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { ctx.analysisTouched = false; draw(); } }, 'Redo with the full text')));
      } else if (tab !== 'discuss' && tab !== 'next' && tab !== 'reflect' && !(tab === 'talk' && ctx.talkEl)) draw();
    }
  };
  if (a.pmcid && a.hasFullText) { draw(); await ctx.loadFull(); }
  else { ctx.fullErr = 'This record has no open full text in Europe PMC.'; draw(); }
}

// Translate the full text in place (section titles, paragraphs, sub-sections, table captions) once it has loaded.
async function translateFull(ctx) {
  const TR = await import('./translate.js');
  const f = ctx.full; const strs = []; const set = [];
  const add = (get, put) => { const v = get(); if (v && v.trim()) { strs.push(v); set.push(put); } };
  for (const sec of f.sections || []) {
    add(() => sec.title, v => { sec.title = v; });
    (sec.paras || []).forEach((p, i) => add(() => p, v => { sec.paras[i] = v; }));
    for (const sub of sec.subs || []) { add(() => sub.title, v => { sub.title = v; }); (sub.paras || []).forEach((p, i) => add(() => p, v => { sub.paras[i] = v; })); }
    for (const t of sec.tables || []) add(() => t.caption, v => { t.caption = v; });
    for (const g of sec.figs || []) add(() => g.caption, v => { g.caption = v; });
  }
  for (const x of f.abstract || []) { add(() => x.title, v => { x.title = v; }); add(() => x.text, v => { x.text = v; }); }
  const en = await TR.translate(strs.slice(0, 400), ctx.fullLang);
  en.forEach((v, i) => set[i](v));
  for (const sec of f.sections || []) sec.text = [...(sec.paras || []), ...(sec.subs || []).flatMap(x => x.paras || [])].join(' ');
  f._en = true;
}

const waitFull = (box, ctx) => {
  if (ctx.full) return false;
  box.append(ctx.fullErr ? h('div', { class: 'empty' }, `${ctx.fullErr}. `, ctx.loadFull ? h('button', { class: 'btn small', type: 'button', onclick: () => { box.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading full text…')); ctx.loadFull(); } }, 'Retry') : null)
    : h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading full text… (Europe PMC can be slow; large papers take up to a minute)'));
  return true;
};

// ---------- Visuals: AI illustrations + Evidara design cover + official figures ----------
function visualsCard(ctx) {
  const { a } = ctx; const key = keyOf(a);
  const stage = h('div', { class: 'vis-stage' });
  const thumbs = h('div', { class: 'vis-thumbs' });
  const label = h('div', { class: 'vis-label' });
  const how = h('details', { class: 'vis-how' });
  const genBtn = h('button', { class: 'btn', type: 'button' }, icon('studio', 16), ' Generate AI illustration');
  const switchBtn = h('button', { class: 'btn ghost', type: 'button', title: 'Pick a different design, palette and style for the next illustration' }, 'Switch design');
  const left = h('span', { class: 'meta' });
  let items = [], cur = 0, variant = 0;
  const figs = () => (ctx.full?.figures || []).filter(f => f.href);
  async function collect() {
    const ai = await aiImages(key);
    const design = coverDataUrl(a, { w: 1280, h: 720 });
    items = [
      ...ai.map((x, i) => ({ kind: 'ai', src: x.src, idx: i, prompt: x.prompt, model: x.model, look: x.look })),
      { kind: 'design', src: design },
      ...figs().map(f => ({ kind: 'figure', fig: f })),
    ];
  }
  function show(i) {
    cur = Math.max(0, Math.min(items.length - 1, i));
    const it = items[cur];
    const media = it.kind === 'figure' ? figImg(a.pmcid, it.fig, 'vis-img') : h('img', { class: 'vis-img' + (it.kind === 'figure' ? '' : ' kb'), src: it.src, alt: it.kind === 'ai' ? 'AI illustration of the study topic' : 'Evidara design cover' });
    stage.replaceChildren(media,
      h('button', { class: 'vis-nav prev', type: 'button', 'aria-label': 'Previous image', onclick: () => show(cur - 1) }, '‹'),
      h('button', { class: 'vis-nav next', type: 'button', 'aria-label': 'Next image', onclick: () => show(cur + 1) }, '›'));
    label.replaceChildren(
      it.kind === 'ai' ? h('span', { class: 'chip warn' }, `AI illustration · not from the paper · ${it.model}${it.look ? ' · ' + it.look : ''}`) : it.kind === 'design' ? h('span', { class: 'chip' }, 'Design cover · made by Evidara from the title and study type') : h('span', { class: 'chip ok' }, `${it.fig.label || 'Figure'} · from the paper`),
      it.kind === 'figure' ? h('span', { class: 'meta vis-cap' }, (it.fig.caption || '').slice(0, 260)) : null,
      h('span', { class: 'row' },
        it.kind !== 'figure' ? h('a', { class: 'btn small ghost', href: it.src, download: `evidara-${it.kind}-${(a.authors[0]?.last || 'paper').replace(/\W/g, '')}${a.year}.jpg` }, 'Download') : null,
        it.kind !== 'figure' ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { coverChoice.set(key, it.kind === 'ai' ? { ai: it.idx } : 'design'); toast('Set as this paper\'s cover in feeds and reels'); } }, 'Use as cover') : null,
        it.kind === 'ai' ? h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { await removeAI(key, it.idx); await collect(); drawThumbs(); show(0); } }, 'Remove') : null,
        it.kind === 'figure' && aiReady() ? (() => { const fb = h('button', { class: 'btn small', type: 'button', title: 'Generate an original illustration inspired by this figure (photos/micrographs only, never charts or patient photos)', onclick: () => illustrateFromFigure(it.fig, fb) }, 'Illustrate from this figure'); return fb; })() : null));
    thumbs.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === cur));
  }
  function drawThumbs() {
    thumbs.replaceChildren(...items.map((it, j) => h('button', { type: 'button', class: 'vis-thumb ' + it.kind, 'aria-label': `Image ${j + 1}`, onclick: () => show(j) },
      it.kind === 'figure' ? figImg(a.pmcid, it.fig) : h('img', { src: it.src, alt: '' }), h('span', {}, it.kind === 'ai' ? 'AI' : it.kind === 'design' ? 'Cover' : (it.fig.label || 'Fig')))));
  }
  const drawHow = () => {
    const p = buildPrompt(a, ctx.full, variant);
    how.replaceChildren(h('summary', {}, 'How the AI illustration is made'),
      h('p', { class: 'meta' }, `Built around this study: the subject is ${p.subject}, from the title “${p.topic}”${p.concepts.length ? `, featuring the study's own concepts: ${p.concepts.join(', ')}` : ''}. Each study gets its own treatment, seeded from the record so no two studies match; "Switch design" rotates it — next: ${p.look.name}, palette ${p.palette}.`),
      h('pre', { class: 'mono vis-prompt' }, p.prompt));
  };
  async function gen() {
    if (!aiReady()) { toast('AI images switch on once the Evidara AI service is connected. The design cover and official figures are ready now.'); return; }
    genBtn.disabled = true; switchBtn.disabled = true; const old = genBtn.lastChild.textContent; genBtn.lastChild.textContent = ' Generating…';
    try { const p = buildPrompt(a, ctx.full, variant++); const it = await generateAI(key, p.prompt, { look: p.look.name, palette: p.palette }); left.textContent = it.left != null ? `${it.left} left today` : ''; await collect(); drawThumbs(); show(0); drawHow(); }
    catch (e) { toast(e.message); }
    genBtn.disabled = false; switchBtn.disabled = false; genBtn.lastChild.textContent = old;
  }
  // Make an illustration inspired by one of the paper's OWN figures. The figure is read by the vision model (photo vs
  // chart, and whether it shows a person); only a non-identifiable photo/micrograph/scan is used, and only its
  // de-identified subject + style feed a fresh generation — the figure's pixels are never reused.
  async function illustrateFromFigure(fig, btn) {
    if (!aiReady()) { toast('AI illustrations switch on once the Evidara AI service is connected.'); return; }
    const cands = figCandidates(a.pmcid, fig.href);
    if (!cands.length) { toast('This figure image is not available to read.'); return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Reading the figure…';
    try {
      const ref = await readFigureRef(cands);
      if (ref.person) { toast('That figure shows a person or patient, so Evidara won’t use it as a reference. Pick a non-identifiable scientific image — a micrograph, culture, gel or scan.'); return; }
      if (ref.kind !== 'photo') { toast(`That looks like a ${ref.kind === 'diagram' ? 'diagram' : 'chart or graph'} — pick a photo, micrograph or scan to base an illustration on.`); return; }
      if (!ref.subject) { toast('Could not read a usable subject from that figure. Try another figure.'); return; }
      btn.textContent = 'Illustrating…';
      const p = buildPrompt(a, ctx.full, variant++, { subject: ref.subject, style: ref.style });
      const it = await generateAI(key, p.prompt, { look: 'inspired by ' + (fig.label || 'a figure'), palette: p.palette });
      left.textContent = it.left != null ? `${it.left} left today` : '';
      await collect(); drawThumbs(); show(0); drawHow();
      toast(`Made an illustration inspired by ${fig.label || 'the figure'} (not the figure itself).`);
    } catch (e) { toast(e.message); }
    btn.disabled = false; btn.textContent = old;
  }
  genBtn.addEventListener('click', gen);
  // Switch design: advance to a different look/palette, then generate it straight away.
  switchBtn.addEventListener('click', () => { variant++; gen(); });
  const box = h('div', { class: 'card visuals' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Visuals'), h('div', { class: 'row' }, genBtn, aiReady() ? switchBtn : null, left)),
    aiReady() ? null : h('p', { class: 'note' }, 'AI illustrations are not connected yet. The Evidara design cover and the paper\'s own figures are shown.'),
    stage, label, thumbs, how);
  (async () => { await collect(); drawThumbs(); show(0); drawHow(); })();
  return box;
}

// ---------- Overview ----------
function overview(box, ctx) {
  const { a } = ctx;
  box.append(visualsCard(ctx));
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Abstract'),
    ctx.abs.length ? h('div', { class: 'abstract' }, ...ctx.abs.map(s => [h('h4', {}, s.title), h('p', {}, s.text)])) : h('p', { class: 'meta' }, ctx.full || ctx.fullErr ? 'No abstract in this record.' : 'Loading abstract from full text…')));
  { const slot = h('div', {}); box.append(slot);
    const txt = [...ctx.abs.map(s => s.text), ...((ctx.full?.sections) || []).map(s => s.text || '')].join('\n') || String(a.abstract || '');
    import('./glance.js').then(({ glanceCard }) => { const c = glanceCard(txt, { primary: ctx.abs.map(s => s.text).join('\n'), onOpen: () => [...document.querySelectorAll('.seg.wide button')].find(b => /^Analysis$/.test(b.textContent))?.click() }); if (c) slot.replaceWith(c); else slot.remove(); }).catch(() => slot.remove()); }
  if (a.mesh?.length) { const slot = h('div', {}); box.append(slot); import('./meshdefs.js').then(M => { const c = M.meshCard(a); c ? slot.replaceWith(c) : slot.remove(); }).catch(() => slot.remove()); }
  box.append(podcastCard(ctx));
  if (reuse(a).derivatives) box.append(videoCard(ctx));
  if (online()) box.append(sharedVideos(ctx));
  box.append(myVideos(ctx));
  if (ctx.full?.figures?.some(f => f.href)) {
    box.append(h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Key figures'), h('button', { class: 'linkbtn', type: 'button', onclick: () => document.querySelectorAll('.seg.wide button')[2].click() }, 'All figures ›')),
      h('div', { class: 'figstrip' }, ...ctx.full.figures.filter(f => f.href).slice(0, 4).map(f => h('figure', {}, figImg(a.pmcid, f), h('figcaption', {}, f.label || 'Figure'))))));
  }
  if (a.source === 'PPR') { const slot = h('div', {}); box.prepend(slot); import('./preprint.js').then(P => slot.replaceWith(P.preprintCard(a))).catch(() => {}); }
  if (a.pmid) box.append(influenceCard(a.pmid));
  { const ids = (() => { const t = [a.title, a.abstract, a.abstractHtml, ...ctx.abs.map(x => x.text), ...((ctx.full?.sections) || []).slice(0, 40).map(x => x.text || '')].join(' '); return [...new Set((t.match(/\bNCT\s?0*\d{8}\b/gi) || []).map(x => 'NCT' + x.replace(/\D/g, '').slice(-8)))]; })();
    if (ids.length && navigator.onLine !== false) { const slot = h('div', {}); box.append(slot); import('./trialrecord.js').then(T => slot.replaceWith(T.trialRecordCard(ids))).catch(() => slot.remove()); }
    const regs = otherRegistrations([a.title, a.abstract, a.abstractHtml, ...ctx.abs.map(x => x.text), ...((ctx.full?.sections) || []).slice(0, 40).map(x => x.text || '')].join(' '));
    if (regs.length) box.append(registrationsCard(regs)); }
  const rel = h('div', { class: 'card' }, h('h3', {}, 'Related papers'), h('div', { class: 'meta' }, a.doi ? 'Loading…' : 'Needs a DOI.'));
  box.append(rel);
  if (a.doi) relatedPapers(a.doi).then(list => {
    rel.replaceChildren(h('h3', {}, 'Related papers'), ...(list.length ? list.map(w => {
      const key = articleKeyFromWork(w);
      return h('div', { class: 'relrow' }, key ? h('a', { href: `#paper/${encodeURIComponent(key)}` }, w.title) : h('span', {}, w.title), h('div', { class: 'meta' }, `${w.venue} · ${w.year} · cited ${w.cites}`));
    }) : [h('div', { class: 'meta' }, 'No related papers listed by OpenAlex.')]), h('div', { class: 'meta' }, 'Source: OpenAlex related works'));
  }).catch(e => rel.replaceChildren(h('h3', {}, 'Related papers'), h('div', { class: 'meta' }, `Could not load: ${e.message}`)));
  // Comment section at the end of every article: suggestions, learning thoughts, doubts — threaded, with @mentions and
  // mark-as-answered. Same shared thread as the Discuss tab.
  box.append(commentSection(ctx, { heading: 'Comments', intro: 'Suggestions, learning thoughts and doubts from the community — reply to others, @mention a member, and mark the reply that answers a question. The same thread appears under “Discuss”.' }));
}

function podcastCard(ctx) {
  const { a } = ctx;
  const r = reuse(a);
  if (!r.derivatives) return h('div', { class: 'card' }, h('h3', {}, 'Audio'), h('p', { class: 'note' }, `Audio is off for this paper. ${r.allows}`));
  let format = Audio.fmtId(store.get('podFormat', 'short'));
  let parts = store.get('podParts', ['background', 'results', 'conclusion', 'limitations']);
  let length = store.get('podLength', 'normal');
  const desc = h('p', { class: 'meta' });
  const custom = h('div', { class: 'custombox' });
  const drawCustom = () => {
    custom.hidden = format !== 'custom';
    custom.replaceChildren(
      h('div', { class: 'chips' }, ...Audio.CUSTOM_PARTS.map(([id, l]) => h('button', { type: 'button', class: 'chip pick' + (parts.includes(id) ? ' on' : ''), onclick: () => {
        parts = parts.includes(id) ? parts.filter(x => x !== id) : [...parts, id]; if (!parts.length) parts = ['results']; store.set('podParts', parts); drawCustom(); } }, l))),
      h('div', { class: 'seg small' }, ...Object.entries(Audio.LENGTHS).map(([id, l]) => h('button', { type: 'button', class: id === length ? 'on' : '', onclick: () => { length = id; store.set('podLength', id); drawCustom(); } }, `${l.name} depth`))));
  };
  const fmtSeg = h('div', { class: 'seg' });
  const drawFmt = () => {
    fmtSeg.replaceChildren(...Object.entries(Audio.FORMATS).map(([id, f]) => h('button', { type: 'button', class: id === format ? 'on' : '', onclick: () => { format = id; store.set('podFormat', id); drawFmt(); } }, f.name)));
    desc.textContent = Audio.FORMATS[format].desc; drawCustom();
  };
  drawFmt();
  const opts = () => ({ length, parts: format === 'custom' ? parts : null });
  const fig = ctx.full?.figures?.find(f => f.href);
  const coverBox = h('div', { class: 'cover lg' }, fig ? figImg(a.pmcid, fig) : bloomSVG(), h('span', { class: 'cover-tag' }, 'Evidara audio'));
  const eq = h('div', { class: 'eq', 'aria-hidden': 'true' }, ...Array.from({ length: 24 }, (_, i) => h('i', { style: `animation-delay:${(i % 8) * 0.11}s` })));
  const off = Pod.onChange(s => { if (!document.body.contains(eq)) { off(); return; } eq.classList.toggle('on', !!(s.playing && s.queue[s.idx]?.key === keyOf(a))); });
  return h('div', { class: 'card podcard' },
    coverBox,
    h('div', { class: 'podbody' },
      h('div', { class: 'meta' }, 'AUDIO TRACK'),
      h('h3', {}, 'Listen to this paper'),
      fmtSeg, desc, custom,
      h('div', { class: 'row' },
        h('button', { class: 'playbig', type: 'button', 'aria-label': 'Play', onclick: () => Pod.enqueue(a, format, { playNow: true, ...opts() }) }, icon('play', 26)),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => Pod.enqueue(a, format, opts()) }, '+ Queue'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { Lib.add({ kind: 'audio', title: `${Audio.FORMATS[format].name}: ${a.title}`, source: keyOf(a), status: 'made' }); toast('Saved to Library'); } }, 'Save'), eq),
      h('p', { class: 'meta' }, 'Every spoken line is the paper\'s own sentence. Plays in the bar below while you browse.')));
}

function videoCard(ctx) {
  const { a } = ctx;
  const secs = [...ctx.abs, ...(ctx.full?.sections || [])];
  const res = secs.filter(s => /result|finding|conclusion/i.test(s.title)).flatMap(s => splitSentences(s.text));
  const lim = secs.flatMap(s => splitSentences(s.text)).find(t => /\blimitation/i.test(t));
  const fig = ctx.full?.figures?.find(f => f.href);
  const slides = paperSlides(a, { finding: res[0], limitation: lim, fig, figUrls: fig ? figCandidates(a.pmcid, fig.href) : null, design: studyDesign(a) });
  slides[0].img = [coverDataUrl(a, { w: 1280, h: 720, withText: false })];
  aiImages(keyOf(a)).then(ai => { if (ai[0]) slides[0].img = [ai[0].src]; });
  const player = videoPlayer({ title: a.title, slides, aspect: '16:9', downloadName: `evidara-${(a.authors[0]?.last || 'paper').replace(/\W/g, '')}${a.year}.webm`,
    onComplete: () => completed({ kind: 'watch', key: keyOf(a), title: a.title, design: studyDesign(a), sentences: [...ctx.abs.flatMap(s => splitSentences(s.text)), ...slides.map(s => s.say).filter(Boolean)], progress: 100 }) });
  return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Video'), h('a', { href: `#reels/${encodeURIComponent(keyOf(a))}` }, 'Open as reel ›')),
    player, h('p', { class: 'meta' }, 'Animated from the paper itself. Narration uses your device\'s voice. Keys: space play, ←/→ slides, C captions, M narration, F fullscreen.'));
}

// Your own videos for an article (as many as you like). Stored in this browser; sharing them publicly goes through Publish.
function myVideos(ctx) {
  const key = 'vid:' + keyOf(ctx.a) + ':';
  const list = h('div', { class: 'myvids' });
  const draw = async () => {
    const ks = await idb.keys(key);
    if (!ks.length) { list.replaceChildren(h('div', { class: 'meta' }, 'No videos yet. Add explainer clips, talks or lab demos (no patients).')); return; }
    const items = await Promise.all(ks.map(async k => ({ k, v: await idb.get(k) })));
    list.replaceChildren(...items.filter(x => x.v).map(({ k, v }) => {
      const url = URL.createObjectURL(v.blob);
      return h('figure', { class: 'myvid' }, h('video', { src: url, controls: true, preload: 'metadata', playsinline: true }),
        h('figcaption', {}, h('b', {}, v.name), h('span', { class: 'meta' }, ` · ${(v.blob.size / 1048576).toFixed(1)} MB · ${new Date(v.at).toLocaleDateString()}`),
          h('button', { class: 'linkbtn', type: 'button', onclick: async () => { await idb.del(k); URL.revokeObjectURL(url); draw(); } }, ' Remove')));
    }));
  };
  const input = h('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime', multiple: true, hidden: true, onchange: async () => {
    let added = 0;
    for (const f of input.files) {
      if (f.size > 500 * 1048576) { toast(`${f.name} is over 500 MB`); continue; }
      if (await idb.set(key + Date.now() + '-' + Math.random().toString(36).slice(2, 6), { name: f.name, blob: f, at: Date.now() })) added++;
    }
    toast(added ? `Added ${added} video${added > 1 ? 's' : ''}` : 'Could not store the video (browser storage full or blocked)'); input.value = ''; draw();
  } });
  draw();
  return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Your videos for this article'),
    h('button', { class: 'btn small', type: 'button', onclick: () => input.click() }, '+ Upload videos')), input,
    h('p', { class: 'note' }, 'Saved privately in this browser. Never upload videos that show patients or identifiable people without consent. To share publicly, attach them in Publish.'), list);
}

// ---------- Read paper ----------
function read(box, ctx) {
  const { a, full } = ctx;
  if (!full && ctx.fullErr && (a.doi || a.pmid)) {
    const alt = h('div', { class: 'card' }, h('h3', {}, 'Free full text elsewhere'), h('div', { class: 'meta' }, 'Looking for a legal open-access copy (OpenAlex)…'));
    box.append(alt);
    openAccessLink(a.doi).then(o => alt.replaceChildren(h('h3', {}, 'Free full text elsewhere'), o && (o.pdf || o.landing)
      ? h('div', { class: 'row' }, o.pdf ? h('a', { class: 'btn', href: o.pdf, target: '_blank', rel: 'noopener noreferrer' }, 'Open free PDF ↗') : null,
          o.landing ? h('a', { class: 'btn ghost', href: o.landing, target: '_blank', rel: 'noopener noreferrer' }, `Read at ${o.host || 'the publisher'} ↗`) : null,
          h('span', { class: 'meta' }, `${o.status ? 'Open access: ' + o.status : ''}${o.license ? ' · ' + o.license.toUpperCase() : ''}`))
      : h('div', { class: 'row' },
          a.pmid ? h('a', { class: 'btn ghost', href: `https://pubmed.ncbi.nlm.nih.gov/${a.pmid}/`, target: '_blank', rel: 'noopener noreferrer' }, 'Open on PubMed ↗') : null,
          a.doi ? h('a', { class: 'btn ghost', href: `https://doi.org/${a.doi}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open at publisher ↗') : null,
          h('span', { class: 'meta' }, 'No legal open-access copy is listed. The abstract below is from the Europe PMC record.')))).catch(() => alt.replaceChildren(h('h3', {}, 'Free full text elsewhere'), h('p', { class: 'meta' }, 'Could not check right now.')));
  }
  // No open full text (closed-access or a transient fetch failure) — but Europe PMC still gives us the abstract.
  // Render it as the readable content so "Read paper" always shows the authors' own words, verbatim.
  if (!full) {
    if (!ctx.fullErr) { // still loading an OA full text
      box.append(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading full text… (Europe PMC can be slow; large papers take up to a minute)'));
      return;
    }
    const failedLoad = a.pmcid && a.hasFullText; // valid OA record but the fetch did not come back
    if (ctx.abs && ctx.abs.length) {
      const doc = h('article', { class: 'reader' });
      doc.append(h('section', { id: 'sec-abs' }, h('h2', {}, 'Abstract'), ...ctx.abs.map(s => [s.title && s.title !== 'Abstract' ? h('h4', {}, s.title) : null, richPara(s.text, doc)])));
      doc.append(h('p', { class: 'note' }, failedLoad
        ? 'The open-access full text did not load this time (Europe PMC may be busy). The abstract above is verbatim from the Europe PMC record — press Retry for the full text.'
        : 'This record has no open-access full text in Europe PMC, so the abstract above — the authors’ own words, verbatim from the Europe PMC record — is what can be shown here. Use the links above to read the rest at the publisher.'));
      if (failedLoad && ctx.loadFull) doc.append(h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { box.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading full text…')); ctx.loadFull(); } }, 'Retry full text')));
      box.append(h('div', { class: 'readwrap' }, h('nav', { class: 'toc', 'aria-label': 'Sections' }, h('b', {}, 'Contents'), h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#sec-abs')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Abstract')), doc));
      import('./reader.js').then(R => box.querySelector('.readwrap')?.before(R.readerBar(doc, { key: keyOf(a), title: a.title, href: `#paper/${encodeURIComponent(keyOf(a))}/read` }))).catch(() => {});
      import('./understanding.js').then(U => box.querySelector('.readwrap')?.before(U.readModeSwitch(doc, { key: keyOf(a), title: a.title, journal: a.journal, year: a.year, doi: a.doi, href: `#paper/${encodeURIComponent(keyOf(a))}/read` }))).catch(() => {});
      try { box.append(finishReadingCard({ key: keyOf(a), title: a.title, design: studyDesign(a), href: `#paper/${encodeURIComponent(keyOf(a))}/read`, getSentences: () => ctx.abs.flatMap(s => splitSentences(s.text)) })); } catch {}
      return;
    }
    box.append(h('div', { class: 'empty' }, `${ctx.fullErr} `, failedLoad && ctx.loadFull ? h('button', { class: 'btn small', type: 'button', onclick: () => { box.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading full text…')); ctx.loadFull(); } }, 'Retry') : null));
    return;
  }
  const toc = h('nav', { class: 'toc', 'aria-label': 'Sections' }, h('b', {}, 'Contents'));
  const doc = h('article', { class: 'reader' });
  const sid = i => `sec-${i}`;
  if (ctx.abs.length) { toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#sec-abs')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Abstract'));
    doc.append(h('section', { id: 'sec-abs' }, h('h2', {}, 'Abstract'), ...ctx.abs.map(s => [s.title !== 'Abstract' ? h('h4', {}, s.title) : null, richPara(s.text, doc)]))); }
  const placed = new Set();
  regPaper(ctx);
  { const ap = aiPanel(full, keyOf(a)); if (ap) { ap.open = false; ap.id = 'sec-aifig'; doc.append(ap); toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#sec-aifig')?.scrollIntoView({ behavior: 'smooth' }); } }, '✦ AI: figures & tables')); } }
  full.sections.forEach((s, i) => {
    toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#' + sid(i))?.scrollIntoView({ behavior: 'smooth' }); } }, s.title));
    const tbls = (s.tables || []).filter(t => { const k = t.id || t.label + t.caption; if (placed.has(k)) return false; placed.add(k); return true; });
    doc.append(h('section', { id: sid(i) }, h('h2', {}, s.title), ...s.paras.map(p => richPara(p, doc)),
      ...s.subs.map(ss => [ss.title ? h('h3', {}, ss.title) : null, ...ss.paras.map(p => richPara(p, doc))]),
      ...tbls.map(t => tableBlock(t, { pmcid: a.pmcid, key: keyOf(a) })),
      ...s.figs.filter(f => f.href).map(f => figureBlock(f, { pmcid: a.pmcid, key: keyOf(a) }))));
  });
  const orphans = full.tables.filter(t => !placed.has(t.id || t.label + t.caption));
  if (orphans.length) { toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#sec-tables')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Tables'));
    doc.append(h('section', { id: 'sec-tables' }, h('h2', {}, 'Tables'), ...orphans.map(t => tableBlock(t, { pmcid: a.pmcid, key: keyOf(a) })))); }
  doc.append(h('p', { class: 'note' }, `Full text from Europe PMC under ${reuse(a).label}. Shown as written; nothing summarised or changed.`));
  box.append(h('div', { class: 'readwrap' }, toc, doc));
  import('./reader.js').then(R => box.querySelector('.readwrap')?.before(R.readerBar(doc, { key: keyOf(a), title: a.title, href: `#paper/${encodeURIComponent(keyOf(a))}/read` }))).catch(() => {});
  import('./understanding.js').then(U => box.querySelector('.readwrap')?.before(U.readModeSwitch(doc, { key: keyOf(a), title: a.title, journal: a.journal, year: a.year, doi: a.doi, href: `#paper/${encodeURIComponent(keyOf(a))}/read` }))).catch(() => {});
  try {
    box.append(finishReadingCard({ key: keyOf(a), title: a.title, design: studyDesign(a), href: `#paper/${encodeURIComponent(keyOf(a))}/read`,
      getSentences: () => [...ctx.abs, ...(ctx.full?.sections || [])].flatMap(s => splitSentences(s.text)) }));
  } catch {}
}


// ---------- Talk to this study (whole paper when the full text is available) ----------
function paperText(ctx) {
  const { a, full } = ctx;
  const parts = [a.title, ...ctx.abs.map(s => `${s.title}: ${s.text}`)];
  if (full) {
    // Results and discussion first so the most useful text fits; then methods, then the rest; tables as text.
    const rank = t => /result|finding/i.test(t) ? 0 : /discussion|conclu|limitation/i.test(t) ? 1 : /method|material|design|participant|statistic/i.test(t) ? 2 : 3;
    const secs = full.sections.slice().sort((x, y) => rank(x.title) - rank(y.title));
    for (const s of secs) parts.push(`## ${s.title}\n${s.text}`);
    for (const t of full.tables) { if (!t.rows.length) continue;
      const rows = [...t.head, ...t.rows].slice(0, 25).map(r => r.map(c => c.t).join(' | ')).join('\n');
      parts.push(`## ${t.label} ${t.caption}\n${rows}`); }
  }
  return parts.join('\n\n');
}
async function talk(box, ctx) {
  const { a } = ctx;
  if (!ctx.full && !ctx.fullErr) { box.append(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading the full text so the study can answer from all of it… (Europe PMC can take up to a minute)')); return; }
  if (!ctx.talkEl) {
    const { talkPanel } = await import('./talk.js');
    const k = keyOf(a);
    ctx.talkEl = talkPanel({ mode: 'study', key: k,
      sources: [{ id: k, inside: k, title: a.title, journal: a.journal, year: a.year, doi: a.doi, text: paperText(ctx) }],
      title: 'Talk to this study',
      intro: ctx.full ? 'Ask the paper anything. It answers on behalf of its authors from the whole paper you can read in "Read paper" (methods, results, discussion and tables), and says so when something is not reported.'
        : 'Ask the paper anything. It answers on behalf of its authors from the abstract (the full text is not available for this record).',
      starters: ['What did you find, in plain words?', 'Walk me through your methods and participants.', 'What do the main numbers and tables show?', 'What are your limitations and risks of bias?', 'How should a clinician or coach apply this?', 'What should researchers study next?'] });
  }
  box.append(ctx.talkEl);
}

// ---------- Reflect & earn: comprehension check + a published reflection, same on #paper and #article ----------
function reflect(box, ctx) {
  if (!ctx.reflectEl) ctx.reflectEl = reflectionCard(ctx.a, () => splitSentences([...(ctx.abs || []).map(x => x.text), ...((ctx.full?.sections) || []).map(s => s.text)].filter(Boolean).join(' ')));
  box.append(ctx.reflectEl);
}

// ---------- Read next (Discuss this study + related studies), same as the #article page ----------
function readnext(box, ctx) {
  const { a } = ctx;
  if (!ctx.readNextTab) {
    const discussCard = aiDiscussCard(a, () => ctx.full);
    const list = h('div', { class: 'card readnext' }, h('h3', {}, 'Read next'), h('div', { class: 'meta' }, 'Finding related studies…'));
    const none = msg => list.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, msg));
    if (a.doi) relatedPapers(a.doi).then(rs => {
      if (!rs?.length) { none('No related studies found for this paper yet.'); return; }
      list.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, 'Related studies to keep building your understanding. Each opens here in Evidara.'),
        h('ol', { class: 'readlist' }, ...rs.slice(0, 8).map(w => { const key = w.pmcid || (w.pmid ? 'MED:' + w.pmid : null);
          const href = key ? `#paper/${encodeURIComponent(key)}` : (w.doi ? `#article/${encodeURIComponent('doi:' + w.doi.toLowerCase())}` : '#');
          return h('li', {}, h('a', { href }, w.title), h('span', { class: 'meta' }, ` · ${[w.venue, w.year].filter(Boolean).join(' ')}`)); })));
    }).catch(() => none('Could not load related studies right now.'));
    else none('Related studies need a DOI, which this record does not have.');
    ctx.readNextTab = h('div', {}, discussCard, list);
  }
  box.append(ctx.readNextTab);
}

// ---------- Figures ----------
function analysis(box, ctx) {
  ctx.analysisTouched = false;
  for (const t of ['click', 'input']) box.addEventListener(t, () => { ctx.analysisTouched = true; }, { once: true });
  box.append(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Building the analysis workbench…'));
  import('./statlab.js').then(({ analysisLab }) => { if (document.body.contains(box)) box.replaceChildren(analysisLab(ctx.a, ctx.full)); })
    .catch(e => box.replaceChildren(h('div', { class: 'empty' }, 'Could not load the analysis workbench: ' + e.message)));
}

function figures(box, ctx) {
  if (waitFull(box, ctx)) return;
  const figs = ctx.full.figures.filter(f => f.href);
  regPaper(ctx);
  { const ap = aiPanel(ctx.full, keyOf(ctx.a)); if (ap) box.append(ap); }
  box.append(h('p', { class: 'meta' }, `${figs.length} figure${figs.length === 1 ? '' : 's'}. The explanation under each is the authors' own caption; ✦ AI explain adds an automatic estimate, labelled as such.`));
  if (!figs.length) { box.append(h('div', { class: 'empty' }, 'No figures in this paper\'s full text.')); return; }
  box.append(h('div', { class: 'figgrid' }, ...figs.map(f => { const el = figureBlock(f, { pmcid: ctx.a.pmcid, key: keyOf(ctx.a) }); el.classList.add('card'); el.removeAttribute('id'); return el; })));
}

// ---------- Author statements ----------
function authors(box, ctx) {
  const { a, full } = ctx;
  const sec = (title, text, empty = 'Not found in the full text.') => h('div', { class: 'card' }, h('h3', {}, title), text ? h('p', {}, text) : h('p', { class: 'meta' }, empty));
  box.append(h('div', { class: 'card authmedia' }, h('h3', {}, 'From the authors: video, image and audio'),
    h('p', {}, 'When an author claims this paper, they can post their own video explanation, explainer image and audio note here, with their reasoning and justification.'),
    h('p', { class: 'meta' }, 'Posting opens with verified accounts (next release). Until then this tab shows what the authors wrote in the paper itself.')));
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Authors'), authorChips(a, 50), full?.affs?.length ? h('ul', { class: 'affs' }, ...full.affs.map(x => h('li', {}, x))) : null));
  if (waitFull(box, ctx)) return;
  const lims = [...ctx.abs, ...full.sections].flatMap(s => splitSentences(s.text).filter(t => /\blimitation|\bcaveat|should be interpreted with caution|cannot exclude|may not be generali[sz]/i.test(t)).map(t => ({ t, src: s.title })));
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Limitations the authors state'),
    lims.length ? h('ul', {}, ...lims.slice(0, 12).map(l => h('li', {}, l.t, h('span', { class: 'src' }, ` (${l.src})`)))) : h('p', { class: 'meta' }, 'No explicit limitation statements found.')));
  box.append(sec('Author contributions', full.contrib), sec('Funding', full.funding), sec('Conflicts of interest', full.coi), sec('Data availability', full.dataAvail), sec('Ethics and consent', full.ethics));
  if (full.keywords.length) box.append(h('div', { class: 'card' }, h('h3', {}, 'Keywords'), h('div', { class: 'chips' }, ...full.keywords.map(k => h('span', { class: 'chip' }, k)))));
}

// ---------- Comments & discussion (threaded) ----------
// One comment section used by the Discuss tab AND pinned at the bottom of every article. Online = shared with all
// members (server, verified members post); offline/signed-out = kept on this device until sign-in. Threaded one level,
// with comment kinds, @mentions (linked and notified), and mark-as-answered set only by the person who asked.
const PATIENT = [/\b\d{4}\s?\d{4}\s?\d{4}\b/, /\b(MRN|UHID|IP ?No|OPD ?No)\b/i, /\b(DOB|date of birth)\b/i, /\b\d{2}[\/-]\d{2}[\/-](19|20)\d{2}\b/, /\b[6-9]\d{9}\b/, /\b(mr|mrs|ms)\.?\s+[A-Z][a-z]+\s+(aged|age)\b/i];
const KINDS = { comment: 'Comment', suggestion: 'Suggestion', doubt: 'Doubt', question: 'Question', insight: 'Learning thought', issue: 'Issue', gap: 'Unresolved gap' };
const MENTION_RE = /@([A-Z]{2,5}-[0-9A-Z]{4,10})/g;
// Turn plain comment text into nodes, linking any @MEMBER-ID mention to that member's page.
function renderText(text) {
  const out = []; let last = 0, m; MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h('a', { class: 'mention', href: `#member/${encodeURIComponent(m[1])}` }, '@' + m[1]));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length ? out : [text];
}

export function commentSection(ctx, { heading = 'Discuss with the authors & community', intro } = {}) {
  const live = online();
  const key = keyOf(ctx.a);
  const lk = 'thread:' + key;
  const me = profile();
  const card = h('div', { class: 'card chat comments' });
  const thread = h('div', { class: 'thread', 'aria-live': 'polite' });
  const replyBar = h('div', { class: 'replybar', hidden: true });
  const ta = h('textarea', { placeholder: 'Share a thought, a suggestion or a doubt… (no patient details)', 'aria-label': 'Comment', maxlength: 4000 });
  const kind = h('select', { 'aria-label': 'Type' }, ...Object.entries(KINDS).map(([v, l]) => h('option', { value: v }, l)));
  const toA = h('input', { type: 'checkbox', 'aria-label': 'Address to the authors' });
  let replyTo = null;

  const setReply = (id, name) => {
    replyTo = id; replyBar.hidden = !id;
    if (id) { replyBar.replaceChildren('Replying to ', h('b', {}, name || 'comment'), ' ', h('button', { class: 'linkbtn', type: 'button', onclick: () => setReply(null) }, 'cancel')); ta.focus(); }
  };
  const mention = mid => { if (!mid) return; ta.value = (ta.value ? ta.value.replace(/\s*$/, ' ') : '') + '@' + mid + ' '; ta.focus(); };
  const localMsgs = () => store.get(lk, []);

  const bubble = (m, isReply, root) => h('div', { class: 'bubble' + (isReply ? ' reply' : '') + (m.mine ? ' mine' : '') + (m.answered ? ' answered' : '') },
    h('div', { class: 'bhead' },
      h('span', { class: 'av' }, (m.name || (m.mine ? 'Me' : '?')).split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase()),
      m.memberId ? h('a', { href: `#member/${encodeURIComponent(m.memberId)}` }, h('b', {}, m.name || 'Member')) : h('b', {}, m.name || (m.mine ? 'You' : 'Member')),
      m.memberId ? h('span', { class: 'idbadge sm' }, m.memberId) : null,
      m.verified ? h('span', { class: 'chip ok sm' }, 'Verified') : null,
      h('span', { class: `chip kind-${m.kind}` }, KINDS[m.kind] || 'Comment'),
      m.toAuthors ? h('span', { class: 'chip sm' }, '→ authors') : null,
      m.answered ? h('span', { class: 'chip ok sm' }, isReply ? '✓ Answer' : '✓ Answered') : null,
      h('span', { class: 'meta' }, new Date(m.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))),
    h('div', { class: 'btext' }, ...renderText(m.text)),
    h('div', { class: 'brow' },
      h('button', { class: 'linkbtn', type: 'button', onclick: () => setReply(isReply ? root.id : m.id, m.name) }, 'Reply'),
      m.memberId ? h('button', { class: 'linkbtn', type: 'button', onclick: () => mention(m.memberId) }, 'Mention') : null,
      (isReply && root && root.mine) ? h('button', { class: 'linkbtn', type: 'button', onclick: () => toggleAnswer(m) }, m.answered ? 'Unmark answer' : 'Mark as answer') : null,
      (m.mine || (live && user()?.admin)) ? h('button', { class: 'linkbtn', type: 'button', onclick: () => del(m) }, 'Delete') : null));

  const renderThread = all => {
    if (!all.length) { thread.replaceChildren(h('div', { class: 'empty' }, 'No comments yet. Share a thought, a suggestion or a doubt — or ask the authors a question.')); return; }
    const roots = all.filter(c => !c.parent);
    thread.replaceChildren(...roots.map(r => {
      const replies = all.filter(x => x.parent === r.id).sort((a, b) => ((b.answered ? 1 : 0) - (a.answered ? 1 : 0)) || (new Date(a.at) - new Date(b.at)));
      const rootView = { ...r, answered: r.answered || replies.some(x => x.answered) };
      return h('div', { class: 'cthread' }, bubble(rootView, false, r), ...replies.map(x => bubble(x, true, r)));
    }));
  };

  async function load() {
    if (!live) { renderThread(localMsgs()); return; }
    try { renderThread((await api('/threads/' + encodeURIComponent(key))).comments || []); }
    catch (e) { thread.replaceChildren(h('div', { class: 'empty' }, `Could not load the discussion: ${e.message}`)); }
  }
  async function toggleAnswer(m) {
    if (!live) { const msgs = localMsgs().map(x => x.id === m.id ? { ...x, answered: x.answered ? 0 : 1 } : x); store.set(lk, msgs); renderThread(msgs); return; }
    try { await api('/comments/' + m.id + '/answer', { method: 'POST' }); load(); } catch (e) { toast(e.message); }
  }
  async function del(m) {
    if (!live) { store.set(lk, localMsgs().filter(x => x.id !== m.id && x.parent !== m.id)); renderThread(localMsgs()); return; }
    try { await api('/comments/' + m.id, { method: 'DELETE' }); load(); } catch (e) { toast(e.message); }
  }
  async function send() {
    const text = ta.value.trim(); if (!text) return;
    if (PATIENT.some(re => re.test(text))) { toast('Looks like patient details (ID, phone, date of birth). Remove them before posting.'); return; }
    if (live) {
      if (!requireVerified('join the discussion')) return;
      try { await api('/threads/' + encodeURIComponent(key), { method: 'POST', body: { text, kind: kind.value, toAuthors: toA.checked, parent: replyTo } }); }
      catch (e) { toast(e.message); return; }
    } else {
      const msgs = localMsgs(); msgs.push({ id: uid(), parent: replyTo, kind: kind.value, toAuthors: toA.checked, text, at: new Date().toISOString(), name: me.name || 'You', memberId: me.id || '', mine: true, answered: 0 });
      store.set(lk, msgs);
    }
    ta.value = ''; setReply(null); await load();
    thread.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); });

  const canPost = !live || user()?.verified || user()?.admin;
  card.append(
    h('div', { class: 'rhead' }, h('h3', {}, heading), live ? h('span', { class: 'chip ok' }, 'Live · shared') : h('span', { class: 'chip warn' }, 'On this device')),
    h('p', { class: 'meta' }, intro || (live
      ? (canPost ? 'Post a comment, suggestion or doubt; reply to others; @mention a member; and mark the reply that answers a question. Never post patient-identifiable information.'
        : 'Anyone can read. Verified healthcare members can post. Never post patient-identifiable information.')
      : 'Kept on this device until you sign in — then your comments move with you. Never post patient-identifiable information.')),
    thread, replyBar,
    h('div', { class: 'composer' }, ta, h('div', { class: 'row' }, kind,
      h('label', { class: 'row', style: 'gap:6px' }, toA, 'To the authors'),
      h('span', { class: 'meta' }, 'Ctrl+Enter'), h('button', { class: 'btn', type: 'button', onclick: send }, 'Post'))));
  load();
  return card;
}

function discuss(box, ctx) { box.append(commentSection(ctx)); }

// Shared videos for an article (server, verified uploaders) shown above the private ones.
export function sharedVideos(ctx) {
  const key = keyOf(ctx.a);
  const list = h('div', { class: 'myvids' });
  const draw = async () => {
    try {
      const vs = (await api('/videos/' + encodeURIComponent(key))).videos || [];
      list.replaceChildren(...(vs.length ? vs.map(v => h('figure', { class: 'myvid' }, h('video', { src: v.url, controls: true, preload: 'metadata', playsinline: true }),
        h('figcaption', {}, h('b', {}, v.name), h('span', { class: 'meta' }, ` · ${v.byName || 'Member'}${v.memberId ? ' (' + v.memberId + ')' : ''} · ${(v.size / 1048576).toFixed(1)} MB`),
          v.mine || user()?.admin ? h('button', { class: 'linkbtn', type: 'button', onclick: async () => { try { await api('/videos/id/' + v.id, { method: 'DELETE' }); draw(); } catch (e) { toast(e.message); } } }, ' Remove') : null)))
        : [h('div', { class: 'meta' }, 'No shared videos yet.')]));
    } catch (e) { list.replaceChildren(h('div', { class: 'meta' }, `Could not load videos: ${e.message}`)); }
  };
  const input = h('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime', multiple: true, hidden: true, onchange: async () => {
    for (const f of input.files) {
      if (f.size > 95 * 1048576) { toast(`${f.name} is over 95 MB`); continue; }
      try { toast(`Uploading ${f.name}…`); await api(`/videos/${encodeURIComponent(key)}?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f, headers: { 'Content-Type': f.type || 'video/mp4' } }); } catch (e) { toast(e.message); }
    }
    input.value = ''; draw();
  } });
  draw();
  return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Videos shared by members'),
    h('button', { class: 'btn small', type: 'button', onclick: () => { if (requireVerified('share videos')) input.click(); } }, '+ Share a video')), input,
    h('p', { class: 'note' }, 'Visible to everyone. Only verified members can share. Never upload videos showing patients or identifiable people without consent.'), list);
}

// Integrity notice under the title. Europe PMC carries retraction, expression-of-concern and correction links
// (commentCorrectionList) and the "Retracted Publication" type; a reader must see these before anything else.
const corrLink = c => c.source === 'MED' && c.id ? 'https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(c.id) + '/' : c.id && c.source ? 'https://europepmc.org/article/' + encodeURIComponent(c.source) + '/' + encodeURIComponent(c.id) : null;
function integrityBanner(a) {
  const pt = (a.pubTypes || []).map(x => String(x).toLowerCase());
  const cs = a.corrections || [];
  const of = re => cs.filter(c => re.test(String(c.type || '')));
  const retr = of(/retraction in/i), eoc = of(/expression of concern in/i), corr = of(/erratum in|correction in|corrected and republished in/i);
  const retracted = pt.includes('retracted publication') || retr.length;
  if (!retracted && !eoc.length && !corr.length) return null;
  const refs = list => list.slice(0, 3).map(c => { const u = corrLink(c); const t = String(c.reference || c.type || 'Notice').slice(0, 140); return u ? h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, t) : h('span', {}, t); });
  const line = (cls, head, text, list) => h('div', { class: 'pflag ' + cls, role: cls === 'bad' ? 'alert' : 'note' },
    h('strong', {}, head), ' ', text, list.length ? h('span', { class: 'pflag-refs' }, ...refs(list).flatMap((e, i) => i ? [' · ', e] : [e])) : null);
  return h('div', { class: 'pflags' },
    retracted ? line('bad', 'Retracted.', 'This paper has been retracted. Do not rely on its findings; read the retraction notice.', retr) : null,
    eoc.length ? line('warn', 'Expression of concern.', 'The journal has raised concerns about this paper.', eoc) : null,
    corr.length && !retracted ? line('info', 'Corrected.', 'A correction has been published; check it before citing numbers.', corr) : null);
}

// Trial and review registrations other than ClinicalTrials.gov (that one has its own card). Each opens the
// public record: WHO ICTRP for trial registries (it indexes CTRI, ISRCTN, ANZCTR, ChiCTR, DRKS and more),
// the EU register for EudraCT numbers, PROSPERO for systematic-review protocols.
const REGS = [
  ['CTRI', /\bCTRI\/\d{4}\/\d{2,3}\/\d{6}\b/g, id => 'https://trialsearch.who.int/Trial2.aspx?TrialID=' + encodeURIComponent(id), 'Clinical Trials Registry – India'],
  ['ISRCTN', /\bISRCTN\s?\d{8}\b/g, id => 'https://trialsearch.who.int/Trial2.aspx?TrialID=' + id.replace(/\s/g, ''), 'ISRCTN registry'],
  ['ANZCTR', /\bACTRN\s?\d{14}\b/g, id => 'https://trialsearch.who.int/Trial2.aspx?TrialID=' + id.replace(/\s/g, ''), 'Australian New Zealand Clinical Trials Registry'],
  ['ChiCTR', /\bChiCTR-?(?:[A-Z]{2,4}-)?\d{8,10}\b/g, id => 'https://trialsearch.who.int/Trial2.aspx?TrialID=' + encodeURIComponent(id), 'Chinese Clinical Trial Registry'],
  ['DRKS', /\bDRKS\d{8}\b/g, id => 'https://trialsearch.who.int/Trial2.aspx?TrialID=' + id, 'German Clinical Trials Register'],
  ['EudraCT', /\b(?:19|20)\d{2}-\d{6}-\d{2}\b/g, id => 'https://www.clinicaltrialsregister.eu/ctr-search/search?query=' + id, 'EU Clinical Trials Register (EudraCT)'],
  ['PROSPERO', /\bCRD\s?4\d{10}\b/g, id => 'https://www.crd.york.ac.uk/PROSPERO/view/' + id.replace(/\s/g, ''), 'PROSPERO review protocol'],
];
export function otherRegistrations(text) {
  const out = []; const seen = new Set();
  for (const [reg, re, url, name] of REGS) for (const m of String(text || '').match(re) || []) {
    const id = m.replace(/\s/g, ''); if (seen.has(id)) continue; seen.add(id);
    // A bare EudraCT-shaped number is only trusted when the text names EudraCT.
    if (reg === 'EudraCT' && !/eudract/i.test(text)) continue;
    out.push({ reg, id, url: url(id), name });
  }
  return out.slice(0, 8);
}
function registrationsCard(regs) {
  return h('div', { class: 'card' }, h('h3', {}, 'Registered protocol'),
    h('p', { class: 'meta' }, 'This paper names a registration. Compare what was planned (outcomes, sample size, dates) with what was reported.'),
    h('ul', { class: 'reglist' }, ...regs.map(r => h('li', {}, h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.id), h('span', { class: 'meta' }, ' · ' + r.name)))));
}
