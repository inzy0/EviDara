// Explore: live, infinite feed of open-access papers (Europe PMC), alphaXiv/Instagram style.
import { h, store, toast, copyText, splitSentences } from './util.js';
import { icon } from './icons.js';
import { DOMAINS, domainByCode } from './ids.js';
import { followCard } from './follow.js';
import { searchArticles, getArticle, getFullText, abstractSections, keyOf, openAccessTotal } from './api.js';
import { checks, score, studyDesign, reuse } from './verify.js';
import { STYLES as CITE } from './cite.js';
import { figImg } from './figures.js';
import { coverDataUrl, coverUrlAsync, aiImages, coverChoice, adminCover, ensureAdminCovers } from './imagegen.js';
import { articleHref } from './artstore.js';
// The podcast player loads on first use (the queue starts empty on every page load, so nothing to show before).
let PodMod = null;
const Pod = () => import('./podcast.js').then(m => (PodMod = m));
import * as Lib from './library.js';
import { profile, bloomSVG } from './core.js';
import { countUp } from './anim.js';
import { online, user, api, requireSignedIn, requireVerified } from './backend.js';

const pmcNorm = u => { const n = String(u || '').split('/').filter(Boolean).pop() || ''; return /^\d+$/.test(n) ? 'PMC' + n : n.toUpperCase(); };
const view = document.getElementById('view');

// ---------- small shared pieces ----------
export const likes = {
  has: k => !!store.get('likes', {})[k],
  toggle(k) { const m = store.get('likes', {}); m[k] ? delete m[k] : (m[k] = 1); store.set('likes', m); return !!m[k]; },
  set(k, on) { const m = store.get('likes', {}); on ? (m[k] = 1) : delete m[k]; store.set('likes', m); },
};
// Like button behaviour shared by cards, paper pages and reels. Online: server toggle with a live count.
export async function toggleLike(k, btn) {
  if (online()) {
    if (!requireSignedIn('like papers')) return;
    try { const r = await api('/likes/' + encodeURIComponent(k), { method: 'POST' }); likes.set(k, r.liked); paintLike(btn, r.liked, r.count); } catch (e) { toast(e.message); }
    return;
  }
  paintLike(btn, likes.toggle(k));
}
export function paintLike(btn, on, count) {
  if (!btn) return;
  btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  if (count != null) { let c = btn.querySelector('.lc'); if (!c) { c = h('span', { class: 'lc' }); btn.append(c); } c.textContent = count ? String(count) : ''; }
}
// Fetch like counts for everything with data-like on the page.
export async function refreshLikeCounts(root = document) {
  if (!online()) return;
  const btns = [...root.querySelectorAll('[data-like]')]; if (!btns.length) return;
  const keys = [...new Set(btns.map(b => b.dataset.like))].slice(0, 60);
  try { const r = await api('/likes?keys=' + keys.map(encodeURIComponent).join(',')); btns.forEach(b => { const k = b.dataset.like; const mine = r.mine.includes(k); likes.set(k, mine); paintLike(b, mine, r.counts[k] || 0); }); } catch { /* ignore */ }
}
export const follows = { has: k => !!store.get('follows', {})[k], toggle(k, name) { const m = store.get('follows', {}); m[k] ? delete m[k] : (m[k] = name || k); store.set('follows', m); if (online() && user()) api('/follows/' + encodeURIComponent(k), { method: 'POST', body: { name } }).catch(() => {}); return !!m[k]; }, all: () => store.get('follows', {}) };

export async function share(a) {
  const url = `${location.origin}${location.pathname}#paper/${encodeURIComponent(keyOf(a))}`;
  try { if (navigator.share) { await navigator.share({ title: a.title, url }); return; } } catch { return; }
  copyText(url);
}
// Save an article to the Library, choosing a folder. Similar items auto-pile; you can pick a folder or make a new one.
export function saveToLibrary(a) {
  const key = keyOf(a);
  const existing = Lib.readings().find(x => x.source === key);
  const design = a.design || (a.pubTypes || []).find(t => /review|trial|guideline/i.test(t)) || '';
  const suggested = Lib.autoFolder({ design, domainLabel: a.journal ? '' : '' });
  const picker = h('div', { class: 'savepop' });
  const close = () => picker.remove();
  const doSave = folder => {
    if (existing) Lib.moveToFolder(existing.id, folder); else Lib.add({ kind: 'reading', title: a.title, source: key, folder, design });
    Lib.addFolder(folder); toast(existing ? `Moved to “${folder}”` : `Saved to “${folder}”`); close();
  };
  const list = h('div', { class: 'savepop-list' });
  const drawList = () => {
    const fs = [...new Set([suggested, ...Lib.folders()])];
    list.replaceChildren(...fs.map(f => h('button', { type: 'button', class: 'savepop-f', onclick: () => doSave(f) }, f, f === suggested ? h('span', { class: 'meta' }, ' · suggested') : null)));
  };
  drawList();
  const nf = h('input', { type: 'text', placeholder: 'New folder…', maxlength: 60 });
  nf.addEventListener('keydown', e => { if (e.key === 'Enter' && nf.value.trim()) doSave(nf.value.trim()); });
  picker.append(h('div', { class: 'savepop-card glass' }, h('div', { class: 'rhead' }, h('b', {}, existing ? 'Move to folder' : 'Save to folder'), h('button', { class: 'iconbtn sm', type: 'button', onclick: close }, '✕')),
    existing ? h('p', { class: 'meta' }, `Already in “${existing.folder || 'Saved articles'}”. Pick a new folder:`) : null,
    list, h('div', { class: 'row' }, nf, h('button', { class: 'btn small', type: 'button', onclick: () => nf.value.trim() && doSave(nf.value.trim()) }, 'Create & save'))));
  picker.addEventListener('click', e => { if (e.target === picker) close(); });
  document.body.append(picker);
}

export function blurb(a, n = 2) {
  const abs = abstractSections(a.abstractHtml);
  const pref = abs.find(s => /result|finding|conclusion/i.test(s.title)) || abs[0];
  return pref ? splitSentences(pref.text).slice(0, n).join(' ') : '';
}

export function authorChips(a, max = 4) {
  const list = a.authors.slice(0, max).map(x => h('span', { class: 'achip', title: x.orcid ? `ORCID ${x.orcid}` : '' },
    h('span', { class: 'av' }, (x.name || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase()), x.name,
    x.orcid ? h('span', { class: 'orcid', title: 'Has ORCID' }, icon('check', 12)) : null));
  if (a.authors.length > max) list.push(h('span', { class: 'achip more' }, `+${a.authors.length - max}`));
  if (!a.authors.length && a.authorString) list.push(h('span', { class: 'achip' }, a.authorString.split(',').slice(0, 3).join(',')));
  return h('div', { class: 'achips' }, ...list);
}

function actionBtn(name, label, onclick, on = false, text = '') {
  return h('button', { class: 'act' + (on ? ' on' : ''), type: 'button', 'aria-label': label, title: label, 'aria-pressed': on ? 'true' : 'false', onclick }, icon(name, 18), text ? h('span', {}, text) : null);
}

// Lazy figure loader: fetch full text only when the card scrolls near the viewport (max 3 at a time).
const lazyQ = []; let lazyActive = 0;
function pumpLazy() {
  while (lazyActive < 3 && lazyQ.length) {
    const job = lazyQ.shift(); lazyActive++;
    job().finally(() => { lazyActive--; pumpLazy(); });
  }
}
// Near the viewport: draw the wallpaper at once (instant, in-browser), then queue the slower figure upgrade,
// so a slow full-text download never leaves a card without its cover.
const io = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) {
    io.unobserve(e.target);
    const t = e.target;
    Promise.resolve(t._cover?.()).then(pinned => { if (!pinned && t._load) { lazyQ.push(t._load); pumpLazy(); } });
  }
}, { rootMargin: '1200px 0px' }) : null;

function mediaFor(a, tall = false) {
  const box = h('div', { class: 'media' + (tall ? ' tall' : '') }, h('div', { class: 'media-ph' }, bloomSVG(), h('span', {}, studyDesign(a))));
  const k = keyOf(a);
  const cover = async () => {
    const choice = coverChoice.get(k);
    if (choice?.ai != null) { const ai = await aiImages(k); if (ai[choice.ai]) { box.replaceChildren(h('img', { class: 'media-img cover-img kb', src: ai[choice.ai].src, alt: 'AI illustration of the study topic' }), h('div', { class: 'media-cap' }, h('b', {}, 'AI illustration'), ' · not from the paper')); return true; } }
    await ensureAdminCovers(); const admin = adminCover(k);
    if (admin && choice?.ai == null) { box.replaceChildren(h('img', { class: 'media-img cover-img', src: admin, alt: `${studyDesign(a)} cover` })); return true; }
    // Drawn at the size the card is shown (capped at 960 px), not always full size.
    const px = Math.round(Math.min(960, Math.max(360, (box.clientWidth || 640) * Math.min(2, devicePixelRatio || 1))) / 8) * 8, sm = Math.round(px * 9 / 16);
    const src = await coverUrlAsync(a, tall ? { w: sm, h: px } : { w: px, h: sm });
    if (src && box.isConnected) box.replaceChildren(h('img', { class: 'media-img cover-img', src, alt: `${studyDesign(a)} cover`, decoding: 'async' }));
    return choice === 'design';
  };
  box._cover = cover;
  box._load = async () => {
    if (!a.pmcid || !a.hasFullText) return;
    try {
      const full = await getFullText(a.pmcid);
      const fig = full.figures.find(f => f.href);
      if (!fig) return;
      box.replaceChildren(figImg(a.pmcid, fig, 'media-img'),
        h('div', { class: 'media-cap' }, h('b', {}, fig.label || 'Figure'), ' ', (fig.caption || '').slice(0, 180) + ((fig.caption || '').length > 180 ? '…' : '')));
    } catch { /* keep placeholder */ }
  };
  if (io) io.observe(box); else { cover().then(p => { if (!p) { lazyQ.push(box._load); pumpLazy(); } }); }
  return box;
}

export function paperCard(a) {
  const key = keyOf(a);
  const sc = score(checks(a));
  const r = reuse(a);
  const href = `#paper/${encodeURIComponent(key)}`;
  const likeBtn = actionBtn('heart', 'Like', () => toggleLike(key, likeBtn), likes.has(key));
  likeBtn.dataset.like = key;
  return h('article', { class: 'pcard', 'data-doi': a.doi || null, 'data-ppr': a.source === 'PPR' && a.id ? a.id : null },
    h('a', { class: 'ptitle', href }, a.title),
    authorChips(a),
    h('div', { class: 'pmeta' }, `${a.journal || 'Journal'} · ${a.date} · ${studyDesign(a)}`),
    h('div', { class: 'chips' }, integrityChip(a, sc), h('span', { class: `chip ${sc.cls}` }, sc.label), a.source === 'PPR' ? h('span', { class: 'chip warn' }, 'Preprint') : null, h('span', { class: 'chip' }, r.label)),
    blurb(a) ? h('p', { class: 'pblurb' }, blurb(a), h('span', { class: 'src-tag' }, ' (from the abstract)')) : null,
    h('a', { href, class: 'media-link', 'aria-label': 'Open paper' }, mediaFor(a)),
    h('div', { class: 'actions' },
      likeBtn,
      actionBtn('bookmark', 'Save to library', () => saveToLibrary(a)),
      actionBtn('share', 'Share', () => share(a)),
      r.derivatives ? actionBtn('headphones', 'Listen (The Brief)', () => Pod().then(P => P.enqueue(a, 'brief', { playNow: true })), false, 'Listen') : null,
      r.derivatives ? h('a', { class: 'act', href: `#reels/${encodeURIComponent(key)}`, title: 'Watch as reel' }, icon('reels', 18), h('span', {}, 'Reel')) : null,
      h('a', { class: 'act', href: `${href}/discuss`, title: 'Discuss' }, icon('chat', 18), h('span', {}, 'Discuss')),
      h('span', { class: 'act-meta' }, `cited ${a.citedBy}`),
      actionBtn('external', 'Copy citation (Vancouver)', () => copyText(CITE.Vancouver(a)))));
}

// ---------- Explore ----------
const DESIGN_Q = { any: '', rct: ' AND PUB_TYPE:"Randomized Controlled Trial"', sr: ' AND (PUB_TYPE:"Systematic Review" OR PUB_TYPE:"Meta-Analysis")', review: ' AND PUB_TYPE:"Review"', case: ' AND PUB_TYPE:"Case Reports"', guide: ' AND PUB_TYPE:"Practice Guideline"' };
const HIGH = '(PUB_TYPE:"Randomized Controlled Trial" OR PUB_TYPE:"Systematic Review" OR PUB_TYPE:"Meta-Analysis" OR PUB_TYPE:"Practice Guideline")';
const isoAgo = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

// Each feed states exactly how it is built (shown under the tabs). No hidden ranking.
export const FEEDS = [
  { id: 'foryou', name: 'For you', how: 'Your domains, newest first' },
  { id: 'all', name: 'All fields', how: 'Every field of health research, newest first' },
  { id: 'trending', name: 'Trending', how: 'Your domains, most cited in the last 90 days' },
  { id: 'mustread', name: 'Must-read', how: 'Guidelines, systematic reviews, meta-analyses and randomised trials in your domains from the last year, most cited first' },
  { id: 'gems', name: 'Underrated gems', how: 'High-evidence designs (trials, reviews, guidelines) from 1–3 years ago with 3 citations or fewer' },
  { id: 'preprints', name: 'Preprints', how: 'Not yet peer reviewed: newest preprints in your domains' },
  { id: 'india', name: 'India focus', how: 'Papers with an Indian affiliation in your domains, newest first' },
  { id: 'top', name: 'Top liked', how: 'Most liked by Evidara members in the last 7 days' },
  { id: 'liked', name: 'Liked', how: 'Papers you liked' },
  { id: 'everything', name: 'All databases', how: 'One search across every open database (Europe PMC, PubMed, OpenAlex, OpenAIRE, DOAJ, PLOS, Crossref CC BY, Zenodo, SportRxiv, medRxiv), merged with duplicates removed, newest first' },
  { id: 'pubmed', name: 'PubMed', how: 'PubMed: every MEDLINE record (medicine, surgery, nursing, allied and paramedical health), newest first, with abstracts. Free full text opens inside Evidara; otherwise Evidara looks for a legal free copy, and the publisher link may ask for a subscription' },
  { id: 'physioall', name: 'Physio & rehab · all journals', how: '35 physiotherapy, rehabilitation and sports-medicine journals, open AND subscription (JOSPT, PTJ, BJSM, Physiotherapy, Clinical Rehabilitation, Archives of PM&R, Journal of Physiotherapy and more), newest first. Titles and abstracts are public metadata shown with full credit; full text opens free when a legal open copy exists, otherwise at the publisher (may need a subscription). Evidara never bypasses paywalls' },
  { id: 'books', name: 'Free textbooks', how: 'NCBI Bookshelf: free textbooks, chapters and reports (StatPearls, GeneReviews, NICE and AHRQ reports and more), read free on NCBI' },
  { id: 'media', name: 'Images & videos', how: 'Openly licensed medical images and videos from Wikimedia Commons, many of them figures and supplementary videos from open-access studies. Each shows its author and licence (public domain, CC0, CC BY or CC BY-SA only)' },
  { id: 'oa', name: 'Open access · all sources', how: 'OpenAlex open-access index (DOAJ journals, repositories, publishers, PubMed Central and preprints) for your domains, newest first' },
  { id: 'sportsj', name: 'Sports journals', how: 'Newest articles from 27 open-access sports science and sports medicine journals (BMJ Open Sport & Exercise Medicine, Sports Medicine – Open, Frontiers in Sports and Active Living, Journal of Sport and Health Science, Orthopaedic Journal of Sports Medicine, European Journal of Sport Science and more)' },
  { id: 'physioj', name: 'Physio journals', how: 'Newest articles from 9 open-access physiotherapy journals (International Journal of Sports Physical Therapy, Journal of Physiotherapy, Archives of Physiotherapy, South African and Hong Kong physiotherapy journals and more)' },
  { id: 'sportspt', name: 'Sports physiotherapy', how: 'Newest articles from 27 sports physiotherapy, rehabilitation and clinical sports-biomechanics journals (IJSPT, JOSPT, Physical Therapy in Sport, Sports Health, Journal of Sport Rehabilitation, Journal of Athletic Training, BJSM, Journal of Science and Medicine in Sport, American Journal of Sports Medicine, Knee Surgery Sports Traumatology Arthroscopy, Clinical Biomechanics, Gait & Posture, Manual Therapy and more). Titles and abstracts shown with full credit; full text opens free where a legal open copy exists, otherwise at the publisher' },
  { id: 'movesci', name: 'Physio & movement science', how: 'Every journal, open and subscription, by OpenAlex\u2019s own topic classification: physical therapy, sports therapy & rehabilitation, orthopaedics & sports medicine, and manual therapy (about 4 million works), newest first. Subscription papers show title, authors and abstract with credit; full text opens free only where a legal open copy exists' },
  { id: 'biomech', name: 'Biomechanics', how: 'Biomechanics across every journal (lower-extremity, sports and general biomechanics topics in OpenAlex), newest first. Subscription papers show title, authors and abstract with credit; full text opens free only where a legal open copy exists' },
  { id: 'greylit', name: 'Grey literature · sports', how: 'Theses & dissertations, preprints and reports in sports medicine, sports physiotherapy, sports biomechanics and strength & conditioning + performance (OpenAlex), newest first. Grey literature is real and citable but not peer-reviewed journal articles — weigh it accordingly' },
  { id: 'greylitpt', name: 'Grey literature · physiotherapy', how: 'Theses & dissertations, preprints and reports across every physiotherapy field — musculoskeletal, neurological, cardiorespiratory, paediatric, geriatric, women\u2019s/pelvic health, oncology rehabilitation, vestibular, manual therapy and sports physiotherapy (OpenAlex), newest first. Grey literature is real and citable but not peer-reviewed journal articles — weigh it accordingly' },
  { id: 'pharmaj', name: 'Pharma & medicine journals', how: 'Newest articles from 14 pharmacology and general-medicine journals (NEJM, The Lancet, BMJ, British J. Pharmacology, Pharmacological Reviews, Nature Reviews Drug Discovery and more). Mostly subscription: titles and abstracts shown with credit, full text free where a legal open copy exists, else at the publisher' },
  { id: 'medrxiv', name: 'medRxiv sports & rehab', how: 'medRxiv preprints in sports medicine, rehabilitation & physical therapy, and orthopedics, newest first. Preprints are not yet peer reviewed' },
  { id: 'sportrxiv', name: 'SportRxiv preprints', how: 'SportRxiv: open sports-science preprints (training, physiology, coaching, injury, rehabilitation), newest first. Preprints are not yet peer reviewed' },
  { id: 'trials', name: 'Trials registry', how: 'ClinicalTrials.gov: registered trials in your domains (physiotherapy, rehabilitation, sports medicine and more), recently updated first. Includes trials still recruiting' },
  { id: 'zenodo', name: 'Zenodo repository', how: 'Zenodo (CERN): open-access publications, theses and reports, newest first, each with its licence' },
  { id: 'openaire', name: 'OpenAIRE', how: 'OpenAIRE Graph (EU open science): open-access publications from repositories, journals and publishers worldwide, newest first' },
  { id: 'plos', name: 'PLOS', how: 'PLOS journals (PLOS One, PLOS Medicine and more): every article CC BY, newest first' },
  { id: 'crossref', name: 'Crossref CC BY', how: 'Crossref journal articles published under CC BY 4.0 (so every one is open), newest first' },
  { id: 'doaj', name: 'Open journals (DOAJ)', how: 'Directory of Open Access Journals — every article fully open access; newest first. Great for physiotherapy, sports physiotherapy and sports science journals' },
  { id: 'evcom', name: 'Evidara Com', how: 'Every study published with Evidara (articles and grey literature), each followed by open-access papers from the databases that share its MeSH terms or keywords. Community work is labelled; grey literature is not peer reviewed' },
  { id: 'c-exp', name: 'Experiments', how: 'Experiments from verified members: ideas run with evidence, data, reasoning and a time frame. Experimental, not peer reviewed' },
  { id: 'c-post', name: 'Posts', how: 'Community posts: photos, PDFs and documents shared by verified members' },
  { id: 'c-reel', name: 'Reels', how: 'Community reels: short videos from verified members' },
  { id: 'c-thought', name: 'Thoughts & ideas', how: 'Community thoughts and ideas: questions, hypotheses and reflections from verified members' },
  { id: 'members', name: 'Members', how: 'Latest posts, reels, thoughts and study reviews from verified members' },
  { id: 'community', name: 'Community', how: 'Posts published on Evidara after admin verification' },
  { id: 'evgreylit', name: 'Grey literature', how: 'Reports, theses, guidelines and preprints contributed by verified members and published on Evidara — not peer reviewed' },
];

function feedQuery(st, domains) {
  const doms = domains.map(c => domainByCode(c)).filter(Boolean);
  // Every domain selected: one broad health query is faster than OR-ing 40+ domain queries and finds the same papers.
  const allOn = doms.length >= DOMAINS.length;
  let base = allOn ? 'medicine OR health OR clinical OR disease OR patients OR nursing OR physiotherapy OR sport OR exercise OR "public health" OR rehabilitation' : doms.length ? doms.map(d => `(${d[2]})`).join(' OR ') : 'medicine OR health OR clinical OR disease OR patients';
  if (st.q) base = `(${base}) AND (${st.q})`;
  const f = st.tab;
  if (f === 'all') return { query: st.q || 'medicine OR health OR clinical OR disease OR patients OR nursing OR "public health"', days: st.days, sort: 'date' };
  if (f === 'trending') return { query: base, days: Math.max(st.days || 90, 90), sort: 'cited' };
  if (f === 'mustread') return { query: base, raw: ` AND ${HIGH}`, days: 365, sort: 'cited' };
  if (f === 'gems') return { query: base, raw: ` AND ${HIGH} AND CITED:[0 TO 3] AND FIRST_PDATE:[${isoAgo(1095)} TO ${isoAgo(365)}]`, days: 0, sort: 'date' };
  if (f === 'preprints') return { query: base, raw: ' AND SRC:PPR', days: st.days || 30, sort: 'date', openOnly: false };
  if (f === 'india') return { query: base, raw: ' AND AFF:"India"', days: st.days || 90, sort: 'date' };
  return { query: base, days: st.days, sort: 'date' };
}

export async function explore() {
  const pr = profile();
  const st = store.get('explore', {});
  { const sp = new URLSearchParams(location.hash.split('?')[1] || ''); const qp = sp.get('q'); if (qp) st.q = qp; const tp = sp.get('tab'); if (tp && FEEDS.some(f => f.id === tp)) { st.tab = tp; store.set('explore', { ...store.get('explore', {}), tab: tp }); } }
  Object.assign(st, { tab: st.tab || 'foryou', design: st.design || 'any', preprints: st.preprints ?? true, days: st.days ?? 30, feeds: st.feeds?.length ? st.feeds : [pr.domain] });
  // The standalone Daily-briefs door was removed; its surface is retired from nav (briefs still flow into Posts),
  // so any lingering b-* tab now falls back to the default feed. The Thoughts & Ideas (x-) surface stays.
  if (!FEEDS.some(f => f.id === st.tab) && !st.tab.startsWith('x-')) st.tab = 'foryou';
  const save = () => store.set('explore', st);
  const center = h('div', { class: 'center' }), rail = h('aside', { class: 'rail' });
  view.replaceChildren(h('div', { class: 'cols' }, center, rail));

  const q = h('input', { type: 'search', class: 'bigsearch', placeholder: 'Search millions of open-access papers, e.g. "sepsis biomarkers in children"', 'aria-label': 'Search papers', value: st.q || '' });
  const doSearch = () => { st.q = q.value.trim(); if (st.q) { import('./history.js').then(H => H.addSearch(st.q, 'explore')); import('./stats.js').then(S => S.track('search', st.q)).catch(() => {}); } save(); load(true); drawFoundIn(); };
  q.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  const { attachSuggestions } = await import('./history.js');
  const F = await import('./follow.js');
  const followB = F.followButton(() => q.value.trim() || st.q || '');
  q.addEventListener('input', () => followB.repaint());
  const searchRow = h('div', { class: 'searchrow' }, q, h('button', { class: 'aibtn', type: 'button', title: 'Ask Evidara AI: gathers articles from every database and answers from them, with citations', onclick: () => { const t = q.value.trim(); if (t.length < 3) { toast('Type a question or topic first'); return; } location.hash = `#hub?q=${encodeURIComponent(t)}&ask=1`; } }, 'Ask AI'), h('button', { class: 'searchbtn', type: 'button', 'aria-label': 'Search', onclick: doSearch }, icon('search', 20)), attachSuggestions(q, 'explore'));

  const stories = h('div', { class: 'stories', role: 'list', 'aria-label': 'Domains' });
  const tabs = h('div', { class: 'seg feeds', role: 'tablist' });
  const how = h('div', { class: 'how' });
  const drawStories = () => stories.replaceChildren(
    h('a', { class: 'story reelstory', href: '#reels', role: 'listitem' }, h('span', { class: 'ring2' }, icon('reels', 26)), h('span', { class: 'st-l' }, 'Reels')),
    h('button', { class: 'story evcomstory' + (st.tab === 'evcom' ? ' on' : ''), type: 'button', role: 'listitem', title: 'Evidara community studies, blended with similar papers by MeSH', onclick: () => { if (!isSpecial(st.tab) && st.tab !== 'evcom') lastPaperTab = st.tab; st.tab = 'evcom'; save(); drawTabs(); drawStories(); load(true); list.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('span', { class: 'ring2' }, h('b', {}, 'EV')), h('span', { class: 'st-l' }, 'Evidara Com')),
    h('button', { class: 'story' + (st.tab === 'foryou' && st.feeds.length >= DOMAINS.length ? ' on' : ''), type: 'button', role: 'listitem', title: 'All domains together', onclick: () => setFeeds(DOMAINS.map(d => d[0])) },
      h('span', { class: 'ring2' }, h('b', {}, 'ALL')), h('span', { class: 'st-l' }, 'All domains')),
    st.feeds.length > 1 && st.feeds.length < DOMAINS.length ? h('button', { class: 'story' + (st.tab === 'foryou' ? ' on' : ''), type: 'button', role: 'listitem', title: 'Your combined selection: ' + st.feeds.map(c => domainByCode(c)?.[1]).join(', '), onclick: () => setFeeds(st.feeds) },
      h('span', { class: 'ring2' }, h('b', {}, '+' + st.feeds.length)), h('span', { class: 'st-l' }, 'Combined')) : null,
    ...[...new Set([...st.feeds, ...DOMAINS.map(d => d[0])])].slice(0, 18).map(c => {
      const d = domainByCode(c); const on = st.tab === 'foryou' && st.feeds.length === 1 && st.feeds[0] === c;
      return h('button', { class: 'story' + (on ? ' on' : ''), type: 'button', role: 'listitem', title: d[1], onclick: () => { st.feeds = [c]; st.tab = 'foryou'; save(); drawTabs(); drawStories(); load(true); paperOfTheDay(potd, st.feeds); } },
        h('span', { class: 'ring2' }, h('b', {}, c)), h('span', { class: 'st-l' }, d[1].split(/[ &/]/)[0]));
    }));
  const drawTabs = () => {
    tabs.replaceChildren(...FEEDS.map(f => h('button', { type: 'button', role: 'tab', class: f.id === st.tab ? 'on' : '', onclick: () => { st.tab = f.id; save(); drawTabs(); drawStories(); load(true); } }, f.name)));
    const cur = FEEDS.find(f => f.id === st.tab);
    how.textContent = cur ? cur.how + (st.design !== 'any' && !['mustread', 'gems', 'liked', 'community'].includes(st.tab) ? ' · design filter on' : '') : '';
  };
  const filt = h('div', { class: 'filterbox', hidden: true });
  const design = h('select', { 'aria-label': 'Study design' }, ...[['any', 'Any design'], ['rct', 'Randomised trials'], ['sr', 'Systematic reviews / meta-analyses'], ['review', 'Reviews'], ['case', 'Case reports'], ['guide', 'Guidelines']].map(([v, l]) => h('option', { value: v, selected: v === st.design }, l)));
  const days = h('select', { 'aria-label': 'Time window' }, ...[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year'], [0, 'Any time']].map(([v, l]) => h('option', { value: v, selected: v === st.days }, l)));
  const pp = h('input', { type: 'checkbox', checked: st.preprints, 'aria-label': 'Include preprints' });
  const feedsBox = h('div', { class: 'chips' });
  const feedsInfo = h('span', { class: 'meta' });
  // Select one domain, combine any number, or take all of them; the feed reloads straight away.
  function setFeeds(list) { st.feeds = list.length ? [...new Set(list)] : [pr.domain]; st.tab = ['foryou', 'trending', 'mustread', 'gems', 'preprints', 'india'].includes(st.tab) ? st.tab : 'foryou'; save(); drawTabs(); drawFeeds(); drawStories(); load(true); paperOfTheDay(potd, st.feeds); }
  const drawFeeds = () => {
    feedsInfo.textContent = st.feeds.length >= DOMAINS.length ? `All ${DOMAINS.length} domains selected` : st.feeds.length === 1 ? `1 domain selected: ${domainByCode(st.feeds[0])?.[1] || st.feeds[0]}` : `${st.feeds.length} domains combined`;
    feedsBox.replaceChildren(...DOMAINS.map(([c, l]) => h('button', { type: 'button', class: 'chip pick' + (st.feeds.includes(c) ? ' on' : ''), 'aria-pressed': String(st.feeds.includes(c)), onclick: () => {
      setFeeds(st.feeds.includes(c) ? st.feeds.filter(x => x !== c) : [...st.feeds, c]); } }, l)));
  };
  const feedsTools = h('div', { class: 'row feedtools' },
    h('button', { class: 'btn small', type: 'button', onclick: () => setFeeds(DOMAINS.map(d => d[0])) }, 'Select all'),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => setFeeds([pr.domain]) }, 'Only my domain'),
    h('button', { class: 'btn ghost small', type: 'button', title: 'Clear, then tap the domains you want to combine', onclick: () => { st.feeds = []; feedsInfo.textContent = 'Tap the domains to combine'; feedsBox.querySelectorAll('.chip').forEach(b => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); }); st.feeds = []; } }, 'Clear'),
    feedsInfo);
  filt.append(h('div', { class: 'row' }, design, days, h('label', { class: 'row', style: 'gap:6px' }, pp, 'Include preprints'),
    h('button', { class: 'btn small', type: 'button', onclick: () => { st.design = design.value; st.days = +days.value; st.preprints = pp.checked; save(); filt.hidden = true; drawTabs(); load(true); } }, 'Apply')),
    h('div', { class: 'meta', style: 'margin:12px 0 6px' }, 'Your domains (used by For you, Trending, Must-read, Underrated gems, Preprints and India focus). Tap one, combine several, or select all:'), feedsTools, feedsBox);
  const toolbar = h('div', { class: 'toolbar' },
    h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Filters and domains', title: 'Filters and domains', onclick: () => (filt.hidden = !filt.hidden) }, icon('filter', 18)),
    tabs);

  const status = h('div', { class: 'meta', style: 'margin:6px 2px 10px' });
  // Shuffle: fresh, random articles from the selected database — the same domains, a random domain (from the reader's
  // selection when several are picked, else any), or a random domain AND database. It never changes the selection.
  const SHUF_TABS = ['foryou', 'trending', 'mustread', 'gems', 'preprints', 'oa', 'sportsj', 'physioj', 'sportspt', 'movesci', 'biomech', 'pharmaj', 'greylit', 'greylitpt', 'doaj', 'zenodo', 'plos', 'crossref', 'openaire'];
  const tabName = id => FEEDS.find(f => f.id === id)?.name || id;
  const shufMode = h('select', { class: 'shuf-mode', 'aria-label': 'What to shuffle', onchange: e => store.set('shufMode', e.target.value) },
    ...[['keep', 'Same domains & database'], ['domain', 'Random domain'], ['both', 'Random domain & database']].map(([v, l]) => h('option', { value: v }, l)));
  shufMode.value = store.get('shufMode', 'keep');
  const shufNote = h('span', { class: 'shuf-note', 'aria-live': 'polite' });
  const shufBtn = h('button', { class: 'shuf-btn', type: 'button', title: 'Show a fresh random set of articles', onclick: () => doShuffle() }, icon('shuffle', 16), h('span', {}, 'Shuffle'));
  const shufBox = h('div', { class: 'shuf', role: 'group', 'aria-label': 'Shuffle articles' }, shufNote, shufMode, shufBtn);
  const feedRow = h('div', { class: 'feedrow' }, status, shufBox);
  const pickOne = (arr, not) => { const c = arr.filter(x => x !== not); const pool = c.length ? c : arr; return pool[Math.floor(Math.random() * pool.length)]; };
  function doShuffle() {
    const mode = shufMode.value;
    if (!SHUF_TABS.includes(st.tab) && mode !== 'both') { st.tab = 'foryou'; save(); drawTabs(); }
    if (mode === 'keep') shuffleFeeds = null;
    else {
      // 'Student' is a member role in the list (its search is medical education), so it is left out of random picks.
      const sel = st.feeds.length > 1 && st.feeds.length < DOMAINS.length ? st.feeds : DOMAINS.map(d => d[0]).filter(c => c !== 'STUD');
      shuffleFeeds = [pickOne(sel, shuffleFeeds?.[0])];
      if (mode === 'both') { st.tab = pickOne(SHUF_TABS, st.tab); save(); drawTabs(); }
    }
    const dn = shuffleFeeds ? (domainByCode(shuffleFeeds[0])?.[1] || shuffleFeeds[0]) : (st.feeds.length >= DOMAINS.length ? 'All domains' : st.feeds.length === 1 ? (domainByCode(st.feeds[0])?.[1] || st.feeds[0]) : `${st.feeds.length} domains`);
    shufNote.textContent = `${dn} \u00b7 ${tabName(st.tab)}`;
    shufBtn.classList.remove('spin'); void shufBtn.offsetWidth; shufBtn.classList.add('spin');
    pendingShuffle = true; load(true);
    list.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const shuffleArr = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // Any other feed: put what loaded into a random order (cards only; reel strips stay where they are).
  const shuffleListDom = () => { const cards = [...list.children].filter(el => !el.matches('.reelstrip, .empty, .skeleton')); shuffleArr(cards).forEach(el => list.append(el)); };
  const newPill = h('button', { class: 'newpill', type: 'button', hidden: true, onclick: () => { newPill.hidden = true; load(true); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
  const list = h('div', { class: 'plist' });
  import('./translate.js').then(T => T.watchTitles(list)).catch(() => {});
  const sentinel = h('div', { class: 'sentinel' }, h('span', { class: 'spinner' }));
  const hero = compactHero();
  const potd = h('div', {});
  drawStories(); drawTabs(); drawFeeds();
  const foundIn = h('div', { class: 'foundin', hidden: true });
  let foundGen = 0;
  const drawFoundIn = async () => {
    const my = ++foundGen;
    if (!st.q) { foundIn.hidden = true; return; }
    const { DATABASES, databaseCounts } = await import('./api.js');
    const chips = new Map();
    foundIn.hidden = false;
    followB.repaint();
    const A0 = await import('./api.js');
    const allB = h('button', { type: 'button', class: 'fchip allchip' + (st.tab === 'everything' ? ' on' : ''), title: 'One merged list from every database at once, the same study shown only once', onclick: () => { st.tab = 'everything'; save(); drawTabs(); drawStories(); load(true); list.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      ` All databases · all journals (${A0.ALL_SOURCES.length} together)`);
    foundIn.replaceChildren(followB, h('span', { class: 'meta' }, `"${st.q}" found in:`), ...DATABASES.map(db => {
      const c = h('button', { type: 'button', class: 'fchip', onclick: () => { st.tab = db.feed; save(); drawTabs(); drawStories(); load(true); } }, h('b', {}, '…'), ` ${db.name}`);
      if (db.dormant) c.hidden = true;   // owner-keyed source (CORE): hidden until a real count arrives (i.e. once keyed)
      chips.set(db.id, c); return c;
    }), allB);
    databaseCounts(st.q, (db, n) => {
      if (my !== foundGen) return;
      const c = chips.get(db.id); if (!c) return;
      const has = n !== null && n !== undefined;
      if (db.dormant) c.hidden = !has;   // CORE's chip appears only once it returns a count (key set)
      c.firstChild.textContent = has ? Number(n).toLocaleString() : '–';
      c.classList.toggle('zero', !n); c.classList.toggle('on', db.feed === st.tab);
    });
  };
  addEventListener('evd:feedtab', e => { if (!document.body.contains(list)) return; st.tab = e.detail; save(); drawTabs(); drawStories(); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  // Doors: research papers (every database), the daily Briefs surface, and the three community areas.
  const isSpecial = t => t.startsWith('c-') || t.startsWith('b-') || t.startsWith('x-');
  const tabFor = k => k === 'papers' ? (lastPaperTab || 'foryou') : k === 'brief' ? 'b-all' : k === 'ideas' ? 'x-today' : 'c-' + k;
  const tileOn = k => k === 'papers' ? !isSpecial(st.tab) : k === 'brief' ? st.tab.startsWith('b-') : k === 'ideas' ? st.tab.startsWith('x-') : st.tab === 'c-' + k;
  let lastPaperTab = isSpecial(st.tab) ? 'foryou' : st.tab;
  const commStrip = h('div', { class: 'comm-strip has-brief', role: 'navigation', 'aria-label': 'Explore sections' }, ...[['papers', 'search', 'Explore papers', 'Studies from every database'], ['exp', 'flask', 'Experiments', 'Ideas run with evidence'], ['ideas', 'chat', 'Thoughts & Ideas', 'Evidara\u2019s daily exploration'], ['post', 'clip', 'Posts', 'Photos, PDFs & documents'], ['reel', 'reels', 'Reels', 'Short videos']].map(([k, ic, n, d]) =>
    h('button', { type: 'button', class: 'comm-tile comm-' + k + (tileOn(k) ? ' on' : ''), onclick: e => { const me = e.currentTarget; if (!isSpecial(st.tab) && st.tab !== 'evcom') lastPaperTab = st.tab; st.tab = tabFor(k); save(); drawTabs(); drawStories(); load(true); commStrip.querySelectorAll('.comm-tile').forEach(b => b.classList.toggle('on', b === me)); list.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('span', { class: 'comm-ic' }, icon(ic, 20)), h('span', { class: 'comm-txt' }, h('b', {}, n), h('small', {}, d)), h('span', { class: 'comm-go' }, '›'))));
  center.append(searchRow, commStrip, stories, toolbar, how, foundIn, filt, newPill, hero.el, potd, feedRow, list, sentinel);
  drawFoundIn();
  paperOfTheDay(potd, st.feeds);

  let cursor = '*', busy = false, done = false, topId = null, gen = 0, count = 0, reelBuf = [], page = 0, pool = [], deep = 1, emptyPages = 0;
  let pendingShuffle = false, shuffleOn = false, shuffleFeeds = null, shuffledHere = false;
  const feedsNow = () => shuffleFeeds || st.feeds;   // a shuffle's random domain, without touching the reader's selection
  const addReelStrip = () => {
    const items = reelBuf.splice(0, 8);
    if (items.length < 3) { reelBuf.unshift(...items); return; }
    list.append(h('section', { class: 'reelstrip' }, h('div', { class: 'rhead' }, h('b', {}, 'Reels from your feed'), h('a', { href: '#reels' }, 'Watch all ›')),
      h('div', { class: 'hscroll reels-h' }, ...items.map(a => h('a', { class: 'minireel', href: `#reels/${encodeURIComponent(keyOf(a))}` }, mediaFor(a, true), h('span', { class: 'mr-t' }, a.title))))));
  };
  async function load(reset) {
    if (busy && !reset) return;
    const my = ++gen;
    if (reset) { shuffleOn = pendingShuffle; pendingShuffle = false; shuffledHere = false; if (!shuffleOn) { shuffleFeeds = null; shufNote.textContent = ''; } }
    if (reset) { cursor = '*'; done = false; count = 0; reelBuf = []; page = 0; pool = []; list.replaceChildren(...[1, 2, 3].map(() => h('div', { class: 'pcard skeleton' }))); }
    busy = true; sentinel.hidden = false;
    try {
      { const comm = st.tab.startsWith('c-'); const brief = st.tab.startsWith('b-'); const expl = st.tab.startsWith('x-'); const full = brief || expl; const special = comm || full;
        // Briefs and the Thoughts & Ideas exploration get a full-window surface: hide the paper search/stories/tabs and the rail, keep the doors.
        hero.el.hidden = special || st.tab === 'evcom'; potd.hidden = special || st.tab === 'evcom'; foundIn.hidden = special || !st.q; shufBox.hidden = special;
        stories.hidden = full; toolbar.hidden = full; how.hidden = full; searchRow.hidden = full; filt.hidden = filt.hidden || full; newPill.hidden = newPill.hidden || full;
        document.querySelector('.cols')?.classList.toggle('briefs-full', full);
        commStrip.querySelectorAll('.comm-tile').forEach(b => b.classList.toggle('on', expl ? b.classList.contains('comm-ideas') : brief ? b.classList.contains('comm-brief') : comm ? b.classList.contains('comm-' + st.tab.slice(2)) : b.classList.contains('comm-papers'))); }
      if (st.tab.startsWith('x-')) { await loadExplorations(my); return; }
      if (st.tab.startsWith('b-')) { await loadBriefs(st.tab.slice(2), my); return; }
      if (st.tab === 'evcom') { await loadEvcom(my); return; }
      if (st.tab === 'c-exp') { done = true; const X = await import('./experiment.js'); const r = await X.exploreExperiments(); if (my !== gen) return; status.textContent = `${r.count} experiment${r.count === 1 ? '' : 's'} published on Evidara · experimental, not peer reviewed`; list.replaceChildren(...r.nodes); return; }
      if (st.tab.startsWith('c-')) { await loadCommunity(st.tab.slice(2), my); return; }
      if (['pubmed', 'books', 'media', 'everything', 'physioall'].includes(st.tab)) { await loadPaged(st.tab, reset, my); return; }
      if (['liked', 'community', 'evgreylit', 'top', 'members', 'oa', 'doaj', 'sportrxiv', 'trials', 'zenodo', 'medrxiv', 'sportsj', 'physioj', 'sportspt', 'movesci', 'biomech', 'greylit', 'greylitpt', 'pharmaj', 'openaire', 'plos', 'crossref'].includes(st.tab)) { await loadLocal(st.tab, my); return; }
      const fq = feedQuery(st, feedsNow());
      let raw = fq.raw || '';
      if (!['mustread', 'gems'].includes(st.tab)) raw += DESIGN_Q[st.design] || '';
      if (!st.preprints && st.tab !== 'preprints') raw += ' NOT SRC:PPR';
      let days = fq.days;
      if (shuffleOn && st.tab !== 'gems') {   // gems already has its own fixed window; its order is shuffled below
        const back = 14 + Math.floor(Math.random() * (st.tab === 'preprints' ? 720 : 1800)), span = ['trending', 'mustread'].includes(st.tab) ? 180 : 75;
        raw += ` AND FIRST_PDATE:[${isoAgo(back + span)} TO ${isoAgo(back)}]`; days = 0;
      }
      const r0 = await searchArticles({ query: fq.query, raw, days, cursor, sort: fq.sort, pageSize: 12, openOnly: fq.openOnly !== false });
      const r = shuffleOn ? { ...r0, results: shuffleArr(r0.results) } : r0;
      if (shuffleOn) shuffledHere = true;
      if (my !== gen) return;
      if (reset) { list.replaceChildren(); topId = r.results[0]?.id || null; hero.set(r.results.slice(0, 6)); }
      status.textContent = shuffleOn ? `${r.hitCount.toLocaleString()} papers in this shuffled window \u00b7 shuffled order` : `${r.hitCount.toLocaleString()} papers in this feed`;
      for (const a of r.results) {
        list.append(paperCard(a)); count++;
        if (reuse(a).derivatives) reelBuf.push(a);
        if (count % 6 === 0) addReelStrip();
      }
      refreshLikeCounts(list);
      if (!r.results.length && reset) list.append(h('div', { class: 'empty' }, 'Nothing here yet. Widen the time window or add domains.'));
      done = !r.next || r.next === cursor || r.results.length < 12;
      cursor = r.next;
    } catch (e) {
      if (my !== gen) return;
      // Europe PMC down or too slow: show the same domains from OpenAlex instead of an error.
      if (reset && !['liked', 'community', 'top', 'members'].includes(st.tab)) {
        try { await loadLocal('oa', my); if (my === gen) status.textContent = `Europe PMC is not answering right now, so this feed comes from OpenAlex (open access, last 12 months). ${status.textContent}`; return; } catch { /* fall through to the error */ }
      }
      const retry = h('button', { class: 'btn small', type: 'button', onclick: () => { err.remove(); load(reset); } }, 'Retry');
      const err = h('div', { class: 'empty' }, `Could not load papers: ${e.message}. `, retry);
      if (reset) list.replaceChildren(err); else list.append(err);
    } finally { if (my === gen) { busy = false; sentinel.hidden = done; if (reset && shuffleOn && !shuffledHere) shuffleListDom(); } }
  }
  // Feeds that keep loading as you scroll: PubMed, Bookshelf and Commons fetch the next page; "All databases" shows
  // its merged list as soon as the first database answers, then reveals 24 more each time you near the end.
  const domQuery = () => { const doms = feedsNow().map(c => domainByCode(c)).filter(Boolean); return st.q || (doms.length ? doms.slice(0, 3).map(d => `(${d[2]})`).join(' OR ') : 'medicine'); };
  const plainDom = () => { const doms = feedsNow().map(c => domainByCode(c)).filter(Boolean); return st.q || doms.slice(0, 2).map(d => d[1].replace(/[&/()]/g, ' ')).join(' ') || 'medicine'; };
  // Sources for the merged feed: the databases ticked in the rail's "By database" list (all of them if none saved).
  // Extra merged-only sources not listed in the rail (Figshare, Semantic Scholar, OpenAlex-all) join only when every listed one is ticked.
  const pickedSources = A => {
    const p = store.get('dbSel', {}) || {}, all = A.ALL_SOURCES.map(x => x[0]), listed = new Set(A.DATABASES.map(d => d.id));
    const mine = all.filter(id => listed.has(id) && p[id] !== false), full = all.filter(id => listed.has(id)).every(id => p[id] !== false);
    const ids = full ? all : mine; return ids.length ? ids : all;
  };
  async function loadPaged(kind, reset, my) {
    const A = await import('./api.js'), M = await import('./moresrc.js');
    if (kind === 'everything') {
      if (reset) {
        const query = st.q || feedsNow().map(c => domainByCode(c)).filter(Boolean).slice(0, 3).map(d => `"${d[1]}"`).join(' OR ') || 'physiotherapy';
        const answered = new Map(); let shown = 0, timer = null;
        const paint = (items) => {
          pool = items; if (my !== gen) return; clearTimeout(timer);
          timer = setTimeout(() => { if (my !== gen) return; const first = pool.slice(0, Math.max(24, shown)); shown = first.length; if (first.length) list.replaceChildren(...first.map(allCard)); }, shown ? 600 : 0);
        };
        status.textContent = 'Searching every database…';
        const srcs = pickedSources(A);
        const items = await A.searchAll(query, { sources: srcs, onItems: paint, onSource: (id, n, err) => { answered.set(id, err ? 'unavailable' : n); if (my === gen) status.textContent = `${pool.length.toLocaleString()} articles so far · ${answered.size} of ${srcs.length} databases answered…`; } });
        if (my !== gen) return;
        clearTimeout(timer); pool = items;
        const failed = [...answered].filter(([, v]) => v === 'unavailable').map(([k]) => A.ALL_SOURCES.find(s => s[0] === k)[1]);
        status.textContent = `${items.length.toLocaleString()} unique articles for ${query} from ${answered.size - failed.length}${srcs.length < A.ALL_SOURCES.length ? ` of your ${srcs.length} selected` : ''} databases${failed.length ? ` (${failed.join(', ')} did not answer)` : ''} · duplicates merged`;
        const first = items.slice(0, Math.max(24, shown));
        list.replaceChildren(...(first.length ? first.map(allCard) : [h('div', { class: 'empty' }, 'Nothing found. Try another search.')]));
        page = first.length; deep = 1; emptyPages = 0; done = false; return;
      }
      if (page < pool.length) { const more = pool.slice(page, page + 24); page += more.length; list.append(...more.map(allCard)); return; }
      // Pool shown: go one page deeper in every database that can page, and add only studies not already listed.
      const query = st.q || feedsNow().map(c => domainByCode(c)).filter(Boolean).slice(0, 3).map(d => `"${d[1]}"`).join(' OR ') || 'physiotherapy';
      deep++; status.textContent = `Loading page ${deep} from ${A.PAGED_SOURCES.length} databases…`;
      const seen = new Set(pool.map(x => (x.doi ? 'd' + x.doi.toLowerCase() : 's' + A.studyKey(x.title))));
      const next = await A.searchAll(query, { page: deep, sources: pickedSources(A) });
      if (my !== gen) return;
      const fresh = next.filter(x => { const k = x.doi ? 'd' + x.doi.toLowerCase() : 's' + A.studyKey(x.title); const k2 = 's' + A.studyKey(x.title); if (seen.has(k) || seen.has(k2)) return false; seen.add(k); seen.add(k2); return true; });
      pool = pool.concat(fresh); list.append(...fresh.map(allCard)); page = pool.length;
      status.textContent = `${pool.length.toLocaleString()} unique articles loaded for ${query} · page ${deep} added ${fresh.length} new · keep scrolling for more`;
      emptyPages = fresh.length ? 0 : emptyPages + 1; done = emptyPages >= 2 || deep >= 40; return;
    }
    let r;
    if (kind === 'physioall') {
      try {
        const j = await A.physioAllWorks(st.q || '', { page: page + 1, perPage: 25 });
        if (my !== gen) return;
        if (page === 0) list.replaceChildren();
        // one card per study: skip anything already shown (same DOI or same title)
        const seen = new Set([...list.querySelectorAll('[data-sk]')].map(e => e.dataset.sk));
        const fresh = (j.results || []).filter(w => { const k = A.studyKey(w.display_name); if (seen.has(k)) return false; seen.add(k); return true; });
        status.textContent = `${Number(j.meta?.count || 0).toLocaleString()} articles in 35 physio & rehab journals${st.q ? ` for "${st.q}"` : ''} · open and subscription · duplicates removed`;
        list.append(...fresh.map(w => { const c = physioCard(w); c.dataset.sk = A.studyKey(w.display_name); return c; }));
        page++; done = page * 25 >= (j.meta?.count || 0) || !(j.results || []).length; return;
      } catch (e) { if (my !== gen) return; list.append(h('div', { class: 'empty' }, `Could not load the journals: ${e.message}`)); done = true; return; }
    }
    try {
      if (kind === 'pubmed') r = await M.searchPubMed(domQuery(), { page, size: 20, sort: st.q ? 'relevance' : 'date' });
      else if (kind === 'books') r = await M.searchBooks(domQuery(), { page, size: 30 });
      else r = await M.searchMedia(plainDom(), { kind: st.mediaKind || 'image', page, size: 24 });
    } catch (e) {
      if (my !== gen) return;
      const retry = h('button', { class: 'btn small', type: 'button', onclick: () => { err.remove(); done = false; load(false); } }, 'Retry');
      const err = h('div', { class: 'empty' }, `${e.message}. `, retry);
      if (reset) list.replaceChildren(err); else list.append(err);
      done = true; return;
    }
    if (my !== gen) return;
    const label = { pubmed: 'PubMed records', books: 'Bookshelf results', media: st.mediaKind === 'video' ? 'videos' : 'images' }[kind];
    if (kind === 'media') {
      const sw = h('div', { class: 'seg mediakind' }, ...[['image', 'Images'], ['video', 'Videos']].map(([k, n]) => h('button', { type: 'button', class: (st.mediaKind || 'image') === k ? 'on' : '', onclick: () => { st.mediaKind = k; save(); load(true); } }, n)));
      status.replaceChildren(sw, ` Openly licensed ${label} for "${plainDom()}" from Wikimedia Commons · author and licence on each`);
    } else status.textContent = `${Number(r.total || 0).toLocaleString()} ${label} for ${st.q ? `"${st.q}"` : 'your domains'}`;
    const card = kind === 'pubmed' ? pubmedCard : kind === 'books' ? bookCard : mediaCard;
    const els = r.items.map(card);
    if (page === 0) list.replaceChildren();
    if (page === 0 && !els.length) { list.append(h('div', { class: 'empty' }, 'Nothing found. Try another search or domain.')); done = true; return; }
    if (kind === 'media') { let g = list.querySelector('.mediagrid'); if (!g) { g = h('div', { class: 'mediagrid' }); list.append(g); } g.append(...els); }
    else list.append(...els);
    page++;
    done = kind === 'media' ? !r.more : (page * (kind === 'books' ? 30 : 20) >= r.total || !r.items.length);
    if (kind === 'pubmed') refreshLikeCounts(list);
  }
  // Daily briefs surface inside Explore: Post / Thought / Idea lenses, rendered full-window.
  async function loadBriefs(which, my) {
    done = true; status.textContent = '';
    const { renderBriefsInto } = await import('./briefs.js');
    if (my !== gen) return;
    await renderBriefsInto(list, which, next => { st.tab = 'b-' + next; save(); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  }
  // The owner's generate/delete actions bust the brief cache and fire this so the surface refreshes.
  const onBriefsChanged = () => { if (document.body.contains(list) && st.tab.startsWith('b-')) load(true); };
  addEventListener('evd:briefs-changed', onBriefsChanged);
  // Thoughts & Ideas surface: Evidara's standalone daily exploration, rendered full-window.
  async function loadExplorations(my) {
    done = true; status.textContent = '';
    const { renderExplorationsInto } = await import('./explore_arc.js');
    if (my !== gen) return;
    await renderExplorationsInto(list);
  }
  const onExplorationsChanged = () => { if (document.body.contains(list) && st.tab.startsWith('x-')) load(true); };
  addEventListener('evd:explorations-changed', onExplorationsChanged);
  // Community areas. Posts and Thoughts & ideas are living domains: Evidara's daily briefs flow in
  // (digests -> Posts, takes & open questions -> Thoughts & ideas), with member uploads beneath.
  const COMM = {
    post: { kind: 'image', icon: 'book', title: 'Posts', sub: 'Today\u2019s evidence, quoted \u2014 plus photos, PDFs, slides and documents from verified members', cta: '+ Create a post', layout: 'grid' },
    reel: { kind: 'reel', icon: 'reels', title: 'Reels', sub: 'Short videos: techniques, explainers, case-free teaching', cta: '+ Create a reel', layout: 'reelpaper' },
    thought: { kind: 'thought', icon: 'chat', title: 'Community ideas', sub: 'Members\u2019 questions, hypotheses and reflections. (Evidara\u2019s own daily thinking now lives in the Thoughts & Ideas exploration.)', cta: '+ Share a thought or idea', layout: 'text' },
  };
  // The strip of daily-brief content that opens the Posts / Thoughts & ideas domains.
  function briefStrip(which, cards) {
    const copy = ['Today\u2019s evidence, quoted', 'Fresh digests from Evidara\u2019s daily briefs \u2014 every claim pulled straight from a real study and linked to its source. Not opinion.'];
    return h('section', { class: 'comm-briefstrip reveal-on' },
      h('div', { class: 'cbs-head' },
        h('div', { class: 'cbs-h' }, h('b', {}, copy[0]), h('p', { class: 'meta' }, copy[1])),
        h('a', { class: 'cbs-all', href: '#feed', onclick: e => { e.preventDefault(); st.tab = 'b-post'; save(); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, 'Explore new today ', icon('external', 13))),
      h('div', { class: 'brf-grid brf-grid-post' }, ...cards));
  }
  const memberHead = (which, meta) => h('div', { class: 'comm-memhead' },
    h('b', {}, 'From the community'), meta ? h('span', { class: 'meta' }, meta) : null);
  // Evidara Com: every study published with Evidara, each followed by similar open papers matched on its MeSH terms / keywords.
  async function loadEvcom(my) {
    done = true; status.textContent = 'Loading Evidara community studies…';
    const [posts, grey] = await Promise.all([loadPosts(), loadGreylit()]);
    if (my !== gen) return;
    const seen = new Set(), all = [...posts, ...grey].filter(p => p && p.id && p.track !== 'experiment' && !seen.has(p.id) && seen.add(p.id))
      .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
    const head = h('div', { class: 'comm-head comm-evcom' }, h('span', { class: 'comm-ic' }, 'EV'),
      h('div', {}, h('h2', {}, 'Evidara Com'), h('p', { class: 'meta' }, 'Studies published with Evidara, blended with similar open papers that share their MeSH terms / keywords.')),
      h('a', { class: 'btn', href: '#publish-with-us' }, 'Publish with us'));
    if (!all.length) { status.textContent = ''; list.replaceChildren(head, h('div', { class: 'empty' }, 'No community studies published yet. Be the first: Publish with us.')); return; }
    status.textContent = `${all.length} Evidara stud${all.length === 1 ? 'y' : 'ies'} · finding similar papers by MeSH…`;
    const slots = all.map(p => ({ p, rel: h('div', { class: 'evc-rel' }) }));
    list.replaceChildren(head, ...slots.flatMap(({ p, rel }) => [h('div', { class: 'evc-item' }, postCard(p), rel)]));
    refreshLikeCounts(list);
    const shown = new Set();
    const termsOf = p => {
      const kw = (p.keywords || p.mesh || []).map(t => String(t).trim()).filter(t => t.length > 2);
      if (kw.length) return kw.slice(0, 4);
      return String(p.title || '').replace(/\(.*?\)/g, ' ').split(/[^A-Za-z-]+/).filter(w => w.length > 5).slice(0, 4);
    };
    let found = 0;
    for (const { p, rel } of slots) {
      const terms = termsOf(p); if (!terms.length) continue;
      // Strictest first: all of the study's MeSH/keyword terms together, then each pair of them. Never a single loose term:
      // better to show nothing than a paper that only shares one generic word.
      const qt = t => `"${t.replace(/"/g, '')}"`;
      const tries = [terms.length > 2 ? terms.map(qt).join(' AND ') : null];
      for (let x = 0; x < terms.length; x++) for (let y = x + 1; y < terms.length; y++) tries.push(qt(terms[x]) + ' AND ' + qt(terms[y]));
      if (terms.length === 1) tries.push(qt(terms[0]));
      let res = [];
      for (const q of tries.filter(Boolean).slice(0, 6)) {
        try { res = (await searchArticles({ query: q, days: 0, pageSize: 8, sort: 'cited' })).results.filter(a => !shown.has(keyOf(a))); } catch { res = []; }
        if (my !== gen) return;
        if (res.length) break;
      }
      if (my !== gen) return;
      const pick = res.filter(a => { const k = keyOf(a); if (shown.has(k)) return false; shown.add(k); return true; }).slice(0, 4);
      if (!pick.length) continue;
      found += pick.length;
      rel.replaceChildren(h('div', { class: 'evc-relhead' }, h('span', {}, 'Similar by MeSH'), ...terms.slice(0, 3).map(t => h('span', { class: 'chip sm' }, t))), ...pick.map(paperCard));
    }
    if (my === gen) status.textContent = `${all.length} Evidara stud${all.length === 1 ? 'y' : 'ies'} · ${found} similar open paper${found === 1 ? '' : 's'} blended in by MeSH`;
  }
  async function loadCommunity(which, my) {
    done = true; status.textContent = '';
    const c = COMM[which];
    const { createPost, memberPostCard, reelPaperCard } = await import('./profiledash.js');
    const head = h('div', { class: 'comm-head comm-' + which }, h('span', { class: 'comm-ic' }, icon(c.icon, 20)), h('div', {}, h('h2', {}, c.title), h('p', { class: 'meta' }, c.sub)),
      h('button', { class: 'btn', type: 'button', onclick: () => { if (!online()) { toast('Posting needs Evidara accounts'); return; } createPost(() => load(true), c.kind); } }, c.cta));
    const sections = [head];
    // The daily cited posts flow into the Posts domain. Evidara's daily thinking is no longer mixed into
    // the community "ideas" domain — it has its own Thoughts & Ideas exploration surface (a link sits below).
    if (which === 'post') {
      try {
        const B = await import('./briefs.js');
        const briefs = await B.fetchBriefs();
        if (my !== gen) return;
        const cards = briefs.map(B.briefPostCard).filter(Boolean);
        if (cards.length) sections.push(briefStrip(which, cards));
      } catch { /* briefs are optional here */ }
    } else if (which === 'thought') {
      sections.push(h('section', { class: 'comm-briefstrip reveal-on' },
        h('div', { class: 'cbs-head' },
          h('div', { class: 'cbs-h' }, h('b', {}, 'Evidara\u2019s daily exploration'), h('p', { class: 'meta' }, 'A new thought-journey every day \u2014 a reality of the field, a paradigm shift, a cross-domain parallel and where it expands. Labelled opinion, made to make you think.')),
          h('a', { class: 'cbs-all', href: '#feed', onclick: e => { e.preventDefault(); st.tab = 'x-today'; save(); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, 'Open Thoughts & Ideas ', icon('external', 13)))));
    }
    const memberWrap = h('div', { class: 'comm-members' });
    sections.push(memberWrap);
    list.replaceChildren(...sections);
    if (!online()) { memberWrap.replaceChildren(memberHead(which, 'sign in to add yours'), h('div', { class: 'empty' }, `Member ${c.title.toLowerCase()} appear here when you sign in to Evidara.`)); return; }
    let ps = [];
    try { ps = (await api(`/mposts/feed?limit=48&kind=${c.kind}`)).posts || []; } catch (e) { if (my !== gen) return; memberWrap.replaceChildren(memberHead(which, ''), h('div', { class: 'empty' }, `Could not load member posts: ${e.message}`)); return; }
    if (my !== gen) return;
    memberWrap.replaceChildren(memberHead(which, `${ps.length} recent`),
      ps.length ? h('div', { class: 'comm-list comm-' + c.layout }, ...ps.map(x => x.kind === 'reel' ? reelPaperCard(x) : memberPostCard(x))) : h('div', { class: 'empty' }, `No member ${c.title.toLowerCase()} yet. Be the first: ${c.cta.replace('+ ', '')}.`));
    refreshLikeCounts(list);
  }
  async function loadLocal(kind, my) {
    done = true;
    if (kind === 'oa') {
      const { getSubfield, oaUrl } = await import('./api.js');
      const doms = feedsNow().map(c => domainByCode(c)).filter(Boolean);
      const sfs = (await Promise.all(doms.slice(0, 3).map(d => getSubfield(d[1]).catch(() => null)))).filter(Boolean);
      const topic = sfs.length ? `topics.subfield.id:${sfs.map(s => s.id).join('|')}` : 'topics.domain.id:4';
      const qs = st.q ? `&search=${encodeURIComponent(st.q)}` : '';
      const r = await fetch(oaUrl(`https://api.openalex.org/works?filter=is_oa:true,${topic},from_publication_date:${new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10)}${qs}&sort=publication_date:desc&per-page=30&select=id,display_name,doi,ids,publication_year,publication_date,primary_location,best_oa_location,open_access,authorships,cited_by_count,type`)).then(x => x.json());
      if (my !== gen) return;
      const ws = r.results || [];
      status.textContent = `${(r.meta?.count || 0).toLocaleString()} open-access works in OpenAlex for this feed (last 12 months)`;
      list.replaceChildren(...(ws.length ? ws.map(oaCard) : [h('div', { class: 'empty' }, 'No open-access works found. Try All fields or another domain.')]));
    } else if (kind === 'everything') {
      const A = await import('./api.js');
      const doms = feedsNow().map(c => domainByCode(c)).filter(Boolean);
      const query = st.q || doms.slice(0, 3).map(d => `"${d[1]}"`).join(' OR ') || 'physiotherapy';
      const done = new Map();
      status.textContent = 'Searching every database…';
      const items = await A.searchAll(query, { onSource: (id, n, err) => { done.set(id, err ? 'unavailable' : n); if (my === gen) status.textContent = `Searching every database… ${done.size} of ${A.ALL_SOURCES.length} answered`; } });
      if (my !== gen) return;
      const failed = [...done].filter(([, v]) => v === 'unavailable').map(([k]) => A.ALL_SOURCES.find(s => s[0] === k)[1]);
      status.textContent = `${items.length.toLocaleString()} unique articles for ${query} from ${done.size - failed.length} databases${failed.length ? ` (${failed.join(', ')} did not answer)` : ''} · duplicates merged`;
      list.replaceChildren(...(items.length ? items.slice(0, 60).map(allCard) : [h('div', { class: 'empty' }, 'Nothing found. Try another search.')]));
    } else if (kind === 'sportsj' || kind === 'physioj' || kind === 'pharmaj' || kind === 'sportspt') {
      const A = await import('./api.js');
      const listJ = kind === 'sportsj' ? A.SPORTS_JOURNALS : kind === 'physioj' ? A.PHYSIO_JOURNALS : kind === 'sportspt' ? A.SPORTS_PT_JOURNALS : A.PHARMA_JOURNALS;
      const oa = kind !== 'pharmaj' && kind !== 'sportspt';
      const label = kind === 'sportsj' ? 'sports' : kind === 'physioj' ? 'physiotherapy' : kind === 'sportspt' ? 'sports physiotherapy' : 'pharmacology & medicine';
      let r;
      try { r = await A.journalWorks(listJ, st.q || '', { oa, page: shuffleOn ? 1 + Math.floor(Math.random() * 20) : 1 }); if (shuffleOn && !(r.results || []).length) r = await A.journalWorks(listJ, st.q || '', { oa }); if (shuffleOn) { r = { ...r, results: shuffleArr(r.results || []) }; shuffledHere = true; } }
      catch (e) { if (my !== gen) return; status.textContent = ''; list.replaceChildren(h('div', { class: 'empty' }, `Could not load the journals: ${e.message}`)); return; }
      if (my !== gen) return;
      status.replaceChildren(`${(r.meta?.count || 0).toLocaleString()} ${oa ? 'open-access ' : ''}articles in ${listJ.length} ${label} journals${st.q ? ` for "${st.q}"` : ''} · `,
        h('details', { class: 'jlist' }, h('summary', {}, 'see the journals'), h('div', { class: 'chips' }, ...listJ.map(([, n]) => h('span', { class: 'chip sm' }, n)))));
      const card = oa ? oaCard : physioCard;
      list.replaceChildren(...((r.results || []).length ? r.results.map(card) : [h('div', { class: 'empty' }, 'Nothing found. Try another search.')]));
    } else if (kind === 'movesci' || kind === 'biomech') {
      const A = await import('./api.js');
      const field = kind === 'biomech' ? 'biomechanics' : 'physiotherapy & movement science';
      let r;
      try { r = await A.moveSciWorks(kind, st.q || '', { page: shuffleOn ? 1 + Math.floor(Math.random() * 20) : 1 }); if (shuffleOn && !(r.results || []).length) r = await A.moveSciWorks(kind, st.q || ''); if (shuffleOn) { r = { ...r, results: shuffleArr(r.results || []) }; shuffledHere = true; } }
      catch (e) { if (my !== gen) return; status.textContent = ''; list.replaceChildren(h('div', { class: 'empty' }, `Could not load ${field}: ${e.message}`)); return; }
      if (my !== gen) return;
      status.replaceChildren(`${(r.meta?.count || 0).toLocaleString()} works in ${field} across every journal${st.q ? ` for "${st.q}"` : ''} · `,
        h('span', { class: 'chip sm' }, 'open + subscription (abstracts; free full text where legal)'));
      list.replaceChildren(...((r.results || []).length ? r.results.map(physioCard) : [h('div', { class: 'empty' }, 'Nothing found. Try another search.')]));
    } else if (kind === 'greylit' || kind === 'greylitpt') {
      const A = await import('./api.js');
      const scope = kind === 'greylitpt' ? 'physio' : 'sports';
      const field = kind === 'greylitpt' ? 'physiotherapy (every sub-specialty)' : 'sports science';
      let r;
      try { r = await A.searchGreyLit(st.q || '', { scope, page: shuffleOn ? 1 + Math.floor(Math.random() * 20) : 1 }); if (shuffleOn && !(r.results || []).length) r = await A.searchGreyLit(st.q || '', { scope }); if (shuffleOn) { r = { ...r, results: shuffleArr(r.results || []) }; shuffledHere = true; } }
      catch (e) { if (my !== gen) return; status.textContent = ''; list.replaceChildren(h('div', { class: 'empty' }, `Could not load grey literature: ${e.message}`)); return; }
      if (my !== gen) return;
      status.replaceChildren(`${(r.meta?.count || 0).toLocaleString()} theses, preprints & reports in ${field}${st.q ? ` for "${st.q}"` : ''} · `,
        h('span', { class: 'chip sm' }, 'not peer-reviewed'));
      list.replaceChildren(...((r.results || []).length ? r.results.map(oaCard) : [h('div', { class: 'empty' }, 'No grey literature found. Try a search term.')]));
    } else if (['sportrxiv', 'trials', 'zenodo', 'medrxiv', 'openaire', 'plos', 'crossref'].includes(kind)) {
      const A = await import('./api.js');
      const doms = feedsNow().map(c => domainByCode(c)).filter(Boolean);
      const sportsy = feedsNow().some(c => ['PHYS', 'SPRT', 'SPPT', 'SSCI', 'ORTH'].includes(c));
      const query = st.q || (['sportrxiv', 'medrxiv'].includes(kind) ? '' : doms.slice(0, 3).map(d => `"${d[1]}"`).join(' OR ') || (sportsy ? 'physiotherapy' : ''));
      const label = { sportrxiv: 'SportRxiv', trials: 'ClinicalTrials.gov', zenodo: 'Zenodo', medrxiv: 'medRxiv', openaire: 'OpenAIRE', plos: 'PLOS', crossref: 'Crossref' }[kind];
      let r;
      const fn = { sportrxiv: A.searchSportRxiv, medrxiv: A.searchMedrxiv, trials: A.searchTrials, zenodo: A.searchZenodo, openaire: A.searchOpenAIRE, plos: A.searchPLOS, crossref: A.searchCrossrefCC }[kind];
      try { r = await fn(query); }
      catch (e) { if (my !== gen) return; status.textContent = ''; list.replaceChildren(h('div', { class: 'empty' }, `Could not reach ${label}: ${e.message}`)); return; }
      if (my !== gen) return;
      status.textContent = `${Number(r.total || 0).toLocaleString()} ${kind === 'trials' ? 'registered trials' : kind === 'sportrxiv' ? 'SportRxiv preprints' : kind === 'medrxiv' ? 'medRxiv preprints (sports medicine, rehabilitation & physical therapy, orthopedics)' : 'open-access records'}${query ? ` for ${query}` : ''} · ${label}`;
      const card = kind === 'trials' ? trialCard : ['sportrxiv', 'medrxiv'].includes(kind) ? preprintCard : x => zenodoCard(x, label);
      list.replaceChildren(...(r.items.length ? r.items.map(card) : [h('div', { class: 'empty' }, `Nothing found in ${label}. Try a search term.`)]));
    } else if (kind === 'doaj') {
      const { searchDOAJ } = await import('./api.js');
      const doms = feedsNow().map(c => domainByCode(c)).filter(Boolean);
      const query = st.q || doms.slice(0, 3).map(d => `"${d[1]}"`).join(' OR ') || 'physiotherapy';
      let r;
      try { r = await searchDOAJ(query, { pageSize: 30 }); }
      catch (e) { if (my !== gen) return; status.textContent = ''; list.replaceChildren(h('div', { class: 'empty' }, `Could not reach DOAJ: ${e.message}`)); return; }
      if (my !== gen) return;
      status.textContent = `${(r.total || 0).toLocaleString()} open-access articles in DOAJ for "${query}"`;
      list.replaceChildren(...(r.items.length ? r.items.map(doajCard) : [h('div', { class: 'empty' }, 'No DOAJ articles found. Try a search term or another domain.')]));
    } else if (kind === 'members') {
      if (!online()) { list.replaceChildren(h('div', { class: 'empty' }, 'Member posts appear when Evidara accounts are connected.')); status.textContent = ''; return; }
      const { memberPostCard, reelPaperCard } = await import('./profiledash.js');
      const ps = (await api('/mposts/feed?limit=40')).posts || [];
      if (my !== gen) return;
      status.textContent = `${ps.length} recent member posts`;
      list.replaceChildren(...(ps.length ? ps.map(x => x.kind === 'reel' ? reelPaperCard(x) : memberPostCard(x)) : [h('div', { class: 'empty' }, 'No member posts yet. Verified members can post from their profile.')]));
      refreshLikeCounts(list);
    } else if (kind === 'top') {
      if (!online()) { list.replaceChildren(h('div', { class: 'empty' }, 'Community likes appear when Evidara accounts are connected.')); status.textContent = ''; return; }
      const top = ((await api('/likes/top?days=7')).top || []).filter(t => !t.key.startsWith('post:')).slice(0, 20);
      if (my !== gen) return;
      list.replaceChildren(...(top.length ? [] : [h('div', { class: 'empty' }, 'No likes in the last 7 days yet.')]));
      status.textContent = `${top.length} most-liked papers this week`;
      for (const t of top) { try { const a = await getArticle(t.key); if (my !== gen) return; if (a) list.append(paperCard(a)); } catch { /* skip */ } }
      refreshLikeCounts(list);
    } else if (kind === 'liked') {
      let keys = Object.keys(store.get('likes', {}));
      if (online() && user()) { try { keys = (await api('/likes/mine')).keys; } catch { /* local */ } }
      list.replaceChildren(...(keys.length ? [] : [h('div', { class: 'empty' }, 'Papers you like appear here. Tap ♥ on any paper.')]));
      status.textContent = `${keys.length} liked on this device`;
      for (const k of keys.slice(0, 40)) { try { const a = await getArticle(k); if (my !== gen) return; if (a) list.append(paperCard(a)); } catch { /* skip */ } }
    } else if (kind === 'evgreylit') {
      const posts = await loadGreylit();
      if (my !== gen) return;
      status.textContent = `${posts.length} grey-literature document${posts.length === 1 ? '' : 's'} published on Evidara · not peer reviewed`;
      list.replaceChildren(...(posts.length ? posts.map(postCard) : [h('div', { class: 'empty' }, 'No grey literature published yet. Verified members can contribute a document from Publish with us.')]));
    } else {
      const posts = (await loadPosts()).filter(p => p.track !== 'experiment');
      if (my !== gen) return;
      status.textContent = `${posts.length} verified community post${posts.length === 1 ? '' : 's'}`;
      list.replaceChildren(...(posts.length ? posts.map(postCard) : [h('div', { class: 'empty' }, 'No published community posts yet. Write one in Publish; it appears here after admin verification.')]));
    }
  }
  if ('IntersectionObserver' in window) {
    const so = new IntersectionObserver(es => { if (es[0].isIntersecting && !busy && !done && list.children.length) load(false); }, { rootMargin: '1400px 0px' });
    so.observe(sentinel);
  }
  const poll = setInterval(async () => {
    if (!document.body.contains(list)) { clearInterval(poll); return; }
    if (!['foryou', 'all', 'preprints', 'india'].includes(st.tab)) return;
    try {
      const fq = feedQuery(st, feedsNow());
      const r = await searchArticles({ query: fq.query, raw: fq.raw || '', days: 3, pageSize: 5, openOnly: fq.openOnly !== false });
      const idx = r.results.findIndex(x => x.id === topId);
      const fresh = idx < 0 ? r.results.length : idx;
      if (fresh > 0 && topId) { newPill.textContent = `↑ ${fresh}${fresh >= 5 ? '+' : ''} new paper${fresh > 1 ? 's' : ''}`; newPill.hidden = false; }
    } catch { /* ignore */ }
  }, 180000);
  buildRail(rail, list);
  load(true);
}

// Paper of the day: high-evidence open-access papers from your domains (last 30 days) whose licence allows
// audio/video; one is picked per calendar day (the same pick all day for the same domains).
async function paperOfTheDay(box, feeds) {
  const day = new Date().toISOString().slice(0, 10);
  const doms = feeds.map(c => domainByCode(c)).filter(Boolean);
  const query = doms.map(d => `(${d[2]})`).join(' OR ') || 'medicine';
  try {
    const r = await searchArticles({ query, raw: ` AND ${HIGH}`, days: 30, pageSize: 25, sort: 'cited' });
    const pool = r.results.filter(a => reuse(a).derivatives);
    if (!pool.length) { box.replaceChildren(); return; }
    let hsh = 0; for (const c of day + feeds.join()) hsh = (hsh * 31 + c.charCodeAt(0)) >>> 0;
    const a = pool[hsh % Math.min(pool.length, 10)];
    const card = paperCard(a);
    card.classList.add('potd');
    card.prepend(h('div', { class: 'potd-tag' }, icon('studio', 16), ` Paper of the day · ${new Date().toLocaleDateString([], { day: 'numeric', month: 'short' })}`));
    box.replaceChildren(card);
  } catch { box.replaceChildren(); }
}

// A design cover (canvas wallpaper) for any open-access article that has no figure of its own.
function oaCoverEl(obj, href, external) {
  // Placeholder first; the cover is drawn in the shared queue (one at a time, off the critical path).
  const img = h('img', { class: 'media-img cover-img', alt: `${obj.title} cover`, decoding: 'async', style: 'aspect-ratio:16/9;background:var(--surface)' });
  coverUrlAsync({ id: obj.id, title: obj.title, journal: obj.journal, year: obj.year, mesh: obj.keywords || [], pubTypes: [], source: 'OA', abstractHtml: '', corrections: [] }, { w: 640, h: 360 })
    .then(src => { if (src) img.src = src; else img.replaceWith(h('div', { class: 'media-fallback' })); });
  return external
    ? h('a', { class: 'media-link', href: href || '#', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Open article' }, img)
    : h('a', { class: 'media-link', href: href || '#', 'aria-label': 'Open article' }, img);
}
function oaCard(w) {
  const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null, pmid = w.ids?.pmid ? w.ids.pmid.split('/').pop() : null, doi = w.doi ? w.doi.replace('https://doi.org/', '') : null;
  const inside = pmcid || (pmid ? 'MED:' + pmid : null);
  const loc = w.best_oa_location || w.primary_location || {};
  const read = loc.pdf_url || loc.landing_page_url || w.open_access?.oa_url;
  const authors = (w.authorships || []).slice(0, 4).map(a => a.author?.display_name).filter(Boolean);
  const cover = { id: w.id, title: w.display_name, journal: w.primary_location?.source?.display_name, year: w.publication_year, keywords: [] };
  const here = articleHref({ id: doi ? 'doi:' + doi.toLowerCase() : 'oa:' + String(w.id).split('/').pop(), doi, title: w.display_name, authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', abstract: '', url: read || (doi ? `https://doi.org/${doi}` : ''), dbs: ['OpenAlex'], inside, preprint: w.type === 'preprint' });
  return h('article', { class: 'pcard oacard', 'data-doi': doi || null },
    oaCoverEl(cover, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, `Open access · ${w.open_access?.oa_status || 'free'}`), loc.license ? h('span', { class: 'chip' }, String(loc.license).toUpperCase()) : null, w.type ? h('span', { class: 'chip' }, w.type) : null),
    h('a', { class: 'ptitle', href: here }, w.display_name),
    authors.length ? h('div', { class: 'pmeta' }, authors.join(', ') + ((w.authorships || []).length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${w.primary_location?.source?.display_name || 'Open repository'} · ${w.publication_date || w.publication_year} · cited ${w.cited_by_count}`),
    h('div', { class: 'actions' },
      inside ? h('a', { class: 'act', href: `#paper/${encodeURIComponent(inside)}` }, icon('explore', 18), h('span', {}, 'Open in Evidara')) : null,
      read ? h('a', { class: 'act', href: read, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Read free')) : null,
      doi ? h('button', { class: 'act', type: 'button', onclick: () => copyText(`${authors.slice(0, 6).join(', ')}${authors.length ? '. ' : ''}${w.display_name}. ${w.primary_location?.source?.display_name || ''}. ${w.publication_year}. doi:${doi}`) }, icon('pdf', 18), h('span', {}, 'Cite')) : null));
}
function doajCard(a) {
  const inside = a.pmcid || (a.pmid ? 'MED:' + a.pmid : null);
  const here = articleHref({ id: a.doi ? 'doi:' + String(a.doi).toLowerCase() : 'doaj:' + a.id, doi: a.doi, title: a.title, authors: a.authors, year: String(a.year || ''), journal: a.journal, abstract: String(a.abstract || '').replace(/<[^>]+>/g, ' '), url: a.url, dbs: ['DOAJ'], inside });
  return h('article', { class: 'pcard oacard', 'data-doi': a.doi || null },
    oaCoverEl(a, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, 'Open access · DOAJ'), a.doi ? h('span', { class: 'chip' }, 'DOI') : null),
    h('a', { class: 'ptitle', href: here }, a.title),
    a.authors.length ? h('div', { class: 'pmeta' }, a.authors.slice(0, 4).join(', ') + (a.authors.length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${a.journal || 'Open-access journal'}${a.year ? ' · ' + a.year : ''}`),
    a.abstract ? h('p', { class: 'pdesc' }, a.abstract.replace(/<[^>]+>/g, '').slice(0, 220) + (a.abstract.length > 220 ? '…' : '')) : null,
    h('div', { class: 'actions' },
      inside ? h('a', { class: 'act', href: `#paper/${encodeURIComponent(inside)}` }, icon('explore', 18), h('span', {}, 'Open in Evidara')) : null,
      a.url ? h('a', { class: 'act', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Read free')) : null,
      a.doi ? h('button', { class: 'act', type: 'button', onclick: () => copyText(`${a.authors.slice(0, 6).join(', ')}${a.authors.length ? '. ' : ''}${a.title}. ${a.journal || ''}. ${a.year}. doi:${a.doi}`) }, icon('pdf', 18), h('span', {}, 'Cite')) : null));
}

const cleanText = t => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const clipText = (t, n = 240) => { t = cleanText(t); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t; };
function trialCard(t) {
  const url = `https://clinicaltrials.gov/study/${t.id}`;
  const live = /recruiting|enrolling|active/i.test(t.status) && !/not yet|completed|terminated|withdrawn/i.test(t.status);
  const here = articleHref({ id: 'nct:' + t.id, title: t.title, authors: t.sponsor ? [t.sponsor] : [], year: (t.start || '').slice(0, 4), journal: 'ClinicalTrials.gov', abstract: [t.summary, t.conditions.length ? 'Conditions: ' + t.conditions.join(', ') + '.' : '', t.interventions.length ? 'Interventions: ' + t.interventions.join(', ') + '.' : ''].filter(Boolean).join(' '), url, dbs: ['ClinicalTrials.gov'], design: 'Registered trial', trial: { status: t.status, phase: t.phase, start: t.start, sponsor: t.sponsor } });
  return h('article', { class: 'pcard oacard trialcard' },
    oaCoverEl({ id: t.id, title: `${t.title} ${t.conditions.join(' ')}`, journal: 'ClinicalTrials.gov', year: (t.start || '').slice(0, 4), keywords: t.conditions }, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, 'Trial registry'), t.status ? h('span', { class: `chip ${live ? 'ok' : ''}` }, t.status) : null, t.phase ? h('span', { class: 'chip' }, t.phase) : null, t.type ? h('span', { class: 'chip' }, t.type) : null),
    h('a', { class: 'ptitle', href: here }, t.title),
    h('div', { class: 'pmeta' }, [t.id, t.sponsor, t.start ? `start ${t.start}` : '', t.enrolment ? `${t.enrolment} participants` : ''].filter(Boolean).join(' · ')),
    t.conditions.length ? h('div', { class: 'chips' }, ...t.conditions.slice(0, 4).map(c => h('span', { class: 'chip sm' }, c))) : null,
    t.interventions.length ? h('div', { class: 'pmeta' }, 'Intervention: ' + t.interventions.slice(0, 3).join(', ')) : null,
    t.summary ? h('p', { class: 'pdesc' }, clipText(t.summary)) : null,
    t.countries.length ? h('div', { class: 'pmeta' }, t.countries.slice(0, 5).join(', ')) : null,
    h('div', { class: 'actions' }, h('a', { class: 'act', href: url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Open record')),
      h('button', { class: 'act', type: 'button', onclick: () => copyText(`${t.title}. ClinicalTrials.gov ${t.id}. ${url}`) }, icon('pdf', 18), h('span', {}, 'Cite'))));
}
function preprintCard(a) {
  const here = articleHref({ id: a.doi ? 'doi:' + String(a.doi).toLowerCase() : 'pre:' + a.id, doi: a.doi, title: a.title, authors: a.authors, year: String(a.year || ''), journal: a.journal, abstract: a.abstract, url: a.url, dbs: [String(a.journal || 'Preprint').split(' \u00b7 ')[0]], preprint: true });
  return h('article', { class: 'pcard oacard', 'data-doi': a.doi || null },
    oaCoverEl({ id: a.id, title: a.title, journal: a.journal, year: a.year, keywords: a.tags }, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, `Open preprint · ${String(a.journal || 'preprint').split(' · ')[0].replace(' (OSF archive)', '')}`), h('span', { class: 'chip warn' }, 'Not yet peer reviewed'), a.license ? h('span', { class: 'chip' }, a.license) : null, a.published_doi ? h('span', { class: 'chip ok' }, 'Later published') : null),
    h('a', { class: 'ptitle', href: here }, a.title),
    a.authors.length ? h('div', { class: 'pmeta' }, a.authors.slice(0, 4).join(', ') + (a.authors.length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${a.journal || 'Preprint'}${a.date ? ' · ' + a.date : ''}`),
    a.abstract ? h('p', { class: 'pdesc' }, clipText(a.abstract)) : null,
    a.tags.length ? h('div', { class: 'chips' }, ...a.tags.slice(0, 5).map(c => h('span', { class: 'chip sm' }, c))) : null,
    h('div', { class: 'actions' }, a.url ? h('a', { class: 'act', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Read free')) : null,
      a.published_doi ? h('a', { class: 'act', href: `https://doi.org/${a.published_doi.replace(/^https?:\/\/doi\.org\//, '')}`, target: '_blank', rel: 'noopener noreferrer' }, icon('explore', 18), h('span', {}, 'Published version')) : null,
      a.doi ? h('button', { class: 'act', type: 'button', onclick: () => copyText(`${a.authors.slice(0, 6).join(', ')}${a.authors.length ? '. ' : ''}${a.title}. ${String(a.journal || 'Preprint').split(' · ')[0]}. ${a.year}. doi:${a.doi}`) }, icon('pdf', 18), h('span', {}, 'Cite')) : null));
}
function zenodoCard(a, label = 'Zenodo') {
  const here = articleHref({ id: a.doi ? 'doi:' + String(a.doi).toLowerCase() : label.toLowerCase() + ':' + a.id, doi: a.doi, title: a.title, authors: a.authors, year: String(a.year || ''), journal: a.journal, abstract: a.abstract, url: a.url, dbs: [label] });
  return h('article', { class: 'pcard oacard', 'data-doi': a.doi || null },
    oaCoverEl({ id: a.id, title: a.title, journal: a.journal, year: a.year, keywords: a.keywords }, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, `Open access · ${label}`), a.license ? h('span', { class: 'chip' }, String(a.license).toUpperCase()) : null),
    h('a', { class: 'ptitle', href: here }, a.title),
    a.authors.length ? h('div', { class: 'pmeta' }, a.authors.slice(0, 4).join(', ') + (a.authors.length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${a.journal}${a.year ? ' · ' + a.year : ''}`),
    a.abstract ? h('p', { class: 'pdesc' }, clipText(a.abstract)) : null,
    h('div', { class: 'actions' }, a.url ? h('a', { class: 'act', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Read free')) : null,
      a.doi ? h('button', { class: 'act', type: 'button', onclick: () => copyText(`${a.authors.slice(0, 6).join(', ')}${a.authors.length ? '. ' : ''}${a.title}. ${a.journal}. ${a.year}. doi:${a.doi}`) }, icon('pdf', 18), h('span', {}, 'Cite')) : null));
}

// PubMed record. The abstract is free; full text opens from PubMed Central when free, else Evidara looks for a legal
// open-access copy (OpenAlex). Without one, the publisher's page is linked and labelled as possibly needing a subscription.
function pubmedCard(a) {
  const inside = a.pmcid || 'MED:' + a.pmid;
  const here = `#paper/${encodeURIComponent(inside)}`;
  const types = a.pubTypes.filter(t => !/^(Journal Article|English Abstract)$/i.test(t)).slice(0, 2);
  const free = h('span', { class: 'freeslot' });
  const findBtn = !a.pmcid && a.doi ? h('button', { class: 'act', type: 'button', title: 'Look for a legal free copy (author manuscript, repository or open-access version)', onclick: async () => {
    findBtn.disabled = true; findBtn.lastChild.textContent = 'Looking…';
    try {
      const { oaWork } = await import('./api.js');
      const w = await oaWork(a.doi);
      const link = w && w.isOa ? (w.pdfUrl || w.landingUrl) : null;
      free.replaceChildren(link ? h('a', { class: 'act', href: link, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, `Free copy${w.oaStatus ? ' (' + w.oaStatus + ')' : ''}`))
        : h('a', { class: 'act', href: `https://doi.org/${a.doi}`, target: '_blank', rel: 'noopener noreferrer', title: 'No legal free copy found; the publisher may ask for a subscription' }, icon('external', 18), h('span', {}, 'Publisher (may need subscription)')));
      findBtn.remove();
    } catch { findBtn.disabled = false; findBtn.lastChild.textContent = 'Find free copy'; toast('Could not check right now'); }
  } }, icon('search', 18), h('span', {}, 'Find free copy')) : null;
  return h('article', { class: 'pcard oacard', 'data-doi': a.doi || null },
    oaCoverEl({ id: 'pm' + a.pmid, title: a.title, journal: a.journal, year: a.year, keywords: a.mesh }, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, a.pmcid ? 'PubMed · free full text' : 'PubMed · abstract'), ...types.map(t => h('span', { class: 'chip' }, t)), h('span', { class: 'chip sm' }, 'PMID ' + a.pmid)),
    h('a', { class: 'ptitle', href: here }, a.title),
    a.authors.length ? h('div', { class: 'pmeta' }, a.authors.slice(0, 4).join(', ') + (a.authors.length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${a.journal || 'Journal'}${a.year ? ' · ' + a.year : ''}`),
    a.abstract ? h('p', { class: 'pdesc' }, clipText(a.abstract)) : h('p', { class: 'pdesc meta' }, 'No abstract in PubMed.'),
    a.mesh.length ? h('div', { class: 'chips' }, ...a.mesh.slice(0, 4).map(m => h('span', { class: 'chip sm' }, m))) : null,
    h('div', { class: 'actions' }, h('a', { class: 'act', href: here }, icon('explore', 18), h('span', {}, a.pmcid ? 'Read in Evidara' : 'Open in Evidara')),
      h('a', { class: 'act', href: a.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'PubMed')),
      findBtn, free,
      h('button', { class: 'act', type: 'button', onclick: () => copyText(`${a.authors.slice(0, 6).join(', ')}${a.authors.length ? '. ' : ''}${a.title} ${a.journal || ''}. ${a.year}.${a.doi ? ' doi:' + a.doi + '.' : ''} PMID: ${a.pmid}.`) }, icon('pdf', 18), h('span', {}, 'Cite'))));
}
// Any journal (open or subscription): credit, abstract, and the legal way to read it.
function physioCard(w) {
  const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null, doi = w.doi ? w.doi.replace('https://doi.org/', '') : null;
  const oa = !!w.open_access?.is_oa, loc = w.best_oa_location || {};
  const authors = (w.authorships || []).map(a => a.author?.display_name).filter(Boolean);
  const journal = w.primary_location?.source?.display_name || 'Journal';
  const abs = (() => { const x = w.abstract_inverted_index; if (!x) return ''; const o = []; for (const [k, ps] of Object.entries(x)) for (const p of ps) o[p] = k; return o.filter(Boolean).join(' '); })();
  const here = articleHref({ id: doi ? 'doi:' + doi.toLowerCase() : 'oa:' + String(w.id).split('/').pop(), doi, title: w.display_name, authors, year: String(w.publication_year || ''), journal, abstract: abs, url: oa ? (loc.pdf_url || loc.landing_page_url) : (doi ? `https://doi.org/${doi}` : ''), dbs: ['OpenAlex'], inside: pmcid });
  const card = h('article', { class: 'pcard oacard', 'data-doi': doi || null },
    oaCoverEl({ id: w.id, title: w.display_name, journal, year: w.publication_year, keywords: [] }, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, oa ? `Open access · ${w.open_access?.oa_status || 'free'}` : 'Subscription journal'), h('span', { class: 'chip' }, journal), w.type === 'review' ? h('span', { class: 'chip sm' }, 'Review') : null),
    h('a', { class: 'ptitle', href: here }, w.display_name),
    authors.length ? h('div', { class: 'pmeta' }, authors.slice(0, 4).join(', ') + (authors.length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${journal} · ${w.publication_date || w.publication_year} · cited ${w.cited_by_count || 0}`),
    abs ? h('p', { class: 'pdesc' }, clipText(abs)) : h('p', { class: 'pdesc meta' }, 'No abstract deposited by the publisher.'),
    h('div', { class: 'actions' },
      h('a', { class: 'act', href: here }, icon('explore', 18), h('span', {}, 'Open in Evidara')),
      oa && (loc.pdf_url || loc.landing_page_url) ? h('a', { class: 'act', href: loc.pdf_url || loc.landing_page_url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Read free')) : null,
      !oa && doi ? h('a', { class: 'act', href: `https://doi.org/${doi}`, target: '_blank', rel: 'noopener noreferrer', title: 'Publisher page; may need a subscription or your library access' }, icon('external', 18), h('span', {}, 'Publisher (credit)')) : null,
      doi ? h('button', { class: 'act', type: 'button', onclick: () => copyText(`${authors.slice(0, 6).join(', ')}${authors.length ? '. ' : ''}${w.display_name}. ${journal}. ${w.publication_year}. doi:${doi}`) }, icon('pdf', 18), h('span', {}, 'Cite')) : null));
  return card;
}
function bookCard(b) {
  return h('article', { class: 'pcard oacard' },
    oaCoverEl({ id: b.id, title: `${b.title} ${b.book}`, journal: b.book, year: b.year, keywords: [] }, b.url, true),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, 'Free textbook · NCBI Bookshelf'), h('span', { class: 'chip' }, b.book), b.type && b.type !== 'chapter' ? h('span', { class: 'chip sm' }, b.type) : null),
    h('a', { class: 'ptitle', href: b.url, target: '_blank', rel: 'noopener noreferrer' }, b.title),
    b.part ? h('div', { class: 'pmeta' }, 'Matched: ' + b.part) : null,
    h('div', { class: 'pmeta' }, [b.publisher, b.acc].filter(Boolean).join(' · ')),
    h('div', { class: 'actions' }, h('a', { class: 'act', href: b.url, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', {}, 'Read free')),
      h('button', { class: 'act', type: 'button', onclick: () => copyText(`${b.title}. In: ${b.book}. ${b.publisher}. ${b.url}`) }, icon('pdf', 18), h('span', {}, 'Cite'))));
}
function mediaCard(m) {
  const media = m.video
    ? h('video', { class: 'mg-media', controls: true, preload: 'none', playsinline: true, poster: m.thumb, src: m.play })
    : h('a', { href: m.page, target: '_blank', rel: 'noopener noreferrer' }, h('img', { class: 'mg-media', src: m.thumb, alt: m.title, loading: 'lazy', decoding: 'async' }));
  return h('figure', { class: 'mgcard' }, media,
    h('figcaption', {}, h('b', {}, m.title.slice(0, 140)), m.desc ? h('span', { class: 'mg-desc' }, m.desc.slice(0, 220) + (m.desc.length > 220 ? '…' : '')) : null,
      h('span', { class: 'mg-lic' }, [m.author, m.date].filter(Boolean).join(' · '), ' · ', h('a', { href: m.licenceUrl || m.page, target: '_blank', rel: 'noopener noreferrer' }, m.licence), ' · ', h('a', { href: m.page, target: '_blank', rel: 'noopener noreferrer' }, 'file page'))));
}

function allCard(x) {
  const here = articleHref(x);
  const link = h('a', { class: 'ptitle', href: here }, x.title);
  return h('article', { class: 'pcard oacard', 'data-doi': x.doi || null },
    oaCoverEl({ id: x.id, title: x.title, journal: x.journal, year: x.year, keywords: [] }, here, false),
    h('div', { class: 'chips' }, h('span', { class: 'oachip' }, x.preprint ? 'Open preprint' : x.open === false ? 'Subscription journal · abstract' : 'Open access'), h('span', { class: 'chip' }, x.design), x.unchecked ? h('span', { class: 'chip', title: 'This record has no abstract, so it could not be checked against your search; it is shown because the database itself matched it' }, 'No abstract \u00b7 matched by database') : null, ...x.dbs.slice(0, 4).map(d => h('span', { class: 'chip sm' }, d))),
    link,
    x.authors.length ? h('div', { class: 'pmeta' }, x.authors.slice(0, 4).join(', ') + (x.authors.length > 4 ? ' et al.' : '')) : null,
    h('div', { class: 'pmeta' }, `${x.journal || ''}${x.year ? ' \u00b7 ' + x.year : ''}${x.dbs.length > 1 ? ` \u00b7 in ${x.dbs.length} databases` : ''}`),
    x.abstract ? h('p', { class: 'pdesc' }, clipText(x.abstract)) : null,
    h('div', { class: 'actions' }, x.inside ? h('a', { class: 'act', href: x.url }, icon('explore', 18), h('span', {}, 'Open in Evidara')) : null,
      x.url && !x.inside ? h('a', { class: 'act', href: x.url, target: '_blank', rel: 'noopener noreferrer', title: x.open === false ? 'Publisher page; may need a subscription' : 'Open copy' }, icon('external', 18), h('span', {}, x.open === false ? 'Publisher (credit)' : 'Read free')) : null,
      x.doi ? h('button', { class: 'act', type: 'button', onclick: () => copyText(`${x.authors.slice(0, 6).join(', ')}${x.authors.length ? '. ' : ''}${x.title}. ${x.journal}. ${x.year}. doi:${x.doi}`) }, icon('pdf', 18), h('span', {}, 'Cite')) : null));
}

let postsCache = null;
export function resetPosts() { postsCache = null; }
export async function loadPosts() {
  if (postsCache) return postsCache;
  try { const r = await fetch('data/posts.json', { cache: 'no-cache' }); postsCache = r.ok ? await r.json() : []; } catch { postsCache = []; }
  if (!Array.isArray(postsCache)) postsCache = [];
  if (online()) { try { const srv = (await api('/posts?limit=100')).posts || []; const ids = new Set(srv.map(p => p.id)); postsCache = [...srv, ...postsCache.filter(p => !ids.has(p.id))]; } catch { /* static list only */ } }
  // On the admin's own device, approved-but-not-yet-exported posts show too (marked as local preview).
  try { const { idb } = await import('./idb.js'); const local = await idb.get('adm:posts'); if (Array.isArray(local)) { const ids = new Set(postsCache.map(p => p.id)); local.forEach(p => { if (!ids.has(p.id)) postsCache.push({ ...p, localPreview: true }); }); } } catch { /* none */ }
  return postsCache;
}
// Grey literature published on Evidara (track 'greylit'). Server-only (no static fallback yet).
let greylitCache = null;
export function resetGreylit() { greylitCache = null; }
export async function loadGreylit() {
  if (greylitCache) return greylitCache;
  if (!online()) return (greylitCache = []);
  try { greylitCache = (await api('/posts?track=greylit&limit=100')).posts || []; } catch { greylitCache = []; }
  if (!Array.isArray(greylitCache)) greylitCache = [];
  return greylitCache;
}
const absText = p => typeof p.abstract === 'string' ? p.abstract : Object.values(p.abstract || {}).filter(t => typeof t === 'string').join(' ');
export function postCard(p) {
  return h('article', { class: 'pcard pubcard' },
    h('div', { class: 'potd-tag' }, icon('check', 14), p.articleId ? ` Published with Evidara · ${p.articleId}` : ' Verified community post', p.localPreview ? ' · local preview (not exported yet)' : ''),
    p.images?.[0] ? h('a', { href: `#post/${encodeURIComponent(p.id)}`, class: 'media-link' }, h('div', { class: 'media' }, h('img', { class: 'media-img', src: p.images[0].src, alt: p.images[0].alt || '' }))) : null,
    h('a', { class: 'ptitle', href: `#post/${encodeURIComponent(p.id)}` }, p.title),
    h('div', { class: 'achips' }, ...(p.authors || []).map(x => h('span', { class: 'achip' }, h('span', { class: 'av' }, (x.name || '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase()), x.name, x.memberId ? h('span', { class: 'idbadge sm' }, x.memberId) : null))),
    h('div', { class: 'pmeta' }, `${p.type || 'Article'} · ${p.publishedAt ? new Date(p.publishedAt).toLocaleDateString() : ''}`),
    absText(p) ? h('p', { class: 'pblurb' }, absText(p).slice(0, 320) + (absText(p).length > 320 ? '…' : '')) : null,
    h('div', { class: 'chips' }, p.track === 'greylit' ? h('span', { class: 'chip warn' }, 'Grey literature · not peer reviewed') : null,
      p.track === 'greylit' && p.doc ? h('span', { class: 'chip' }, 'PDF') : null,
      ...(p.keywords || []).slice(0, 6).map(k => h('span', { class: 'chip' }, k))));
}

function compactHero() {
  const ring = h('div', { class: 'ring' }, '01'), ghost = h('div', { class: 'ghost' }, '02');
  const copy = h('div', { class: 'hero-copy' }, 'Loading…');
  let items = [], i = 0;
  const show = () => {
    if (!items.length) return;
    const a = items[i];
    ring.textContent = String(i + 1).padStart(2, '0'); ghost.textContent = items.length > 1 ? String(((i + 1) % items.length) + 1).padStart(2, '0') : '';
    copy.replaceChildren(h('a', { href: `#paper/${encodeURIComponent(keyOf(a))}` }, a.title), h('span', {}, `${a.journal} · ${studyDesign(a)}`));
  };
  const el = h('section', { class: 'hero compact' },
    h('div', { class: 'bloom' }, bloomSVG()),
    h('div', { class: 'hero-left' }, h('div', { class: 'kicker' }, new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })),
      h('h1', {}, 'Daily', h('br'), 'Evidence'),
      h('div', { class: 'arrows' },
        h('button', { class: 'circle-btn', type: 'button', 'aria-label': 'Previous paper', onclick: () => { if (items.length) { i = (i - 1 + items.length) % items.length; show(); } } }, '←'),
        h('button', { class: 'circle-btn', type: 'button', 'aria-label': 'Next paper', onclick: () => { if (items.length) { i = (i + 1) % items.length; show(); } } }, '→'))),
    h('div', { class: 'hero-right' }, h('div', { class: 'numeral' }, ring, ghost), copy));
  // When the current window has no papers (e.g. a niche followed topic with nothing recent), hide the hero
  // entirely rather than showing an empty "Daily Evidence" block — the feed below shows its own state.
  return { el, set(list) { items = list; i = 0; if (items.length) { el.hidden = false; show(); } else { el.hidden = true; } } };
}

function buildRail(rail, list) {
  const total = h('b', {}, '…');
  const dbList = h('div', { class: 'dblist' });
  const dbCount = h('span', {});
  // Pick databases for the merged "All databases" feed. Saved as { id: true|false }; an id not saved yet counts as picked.
  const picks = store.get('dbSel', {}) || {};
  const boxes = new Map();
  const isPicked = id => picks[id] !== false;
  const selNote = h('span', { class: 'dbsel-n' });
  const goSel = h('button', { type: 'button', class: 'dbsel-go', onclick: () => { store.set('dbSel', picks); dispatchEvent(new CustomEvent('evd:feedtab', { detail: 'everything' })); } }, 'Show articles');
  const setAll = on => { boxes.forEach((b, id) => { b.checked = on; picks[id] = on; }); syncSel(); };   // hidden (unkeyed) rows too, so Clear really clears
  function syncSel() {
    const live = [...boxes].filter(([, b]) => !b.closest('.dbrow').hidden), on = live.filter(([, b]) => b.checked).length;
    selNote.textContent = `${on} of ${live.length} selected`;
    goSel.disabled = !on; goSel.textContent = on === live.length ? 'Show articles from all databases' : `Show articles from ${on} database${on === 1 ? '' : 's'}`;
    store.set('dbSel', picks);
  }
  // Quick groups: tick just the databases related to one kind of study.
  const GROUPS = [
    ['Medicine', ['epmc', 'pubmed', 'openalex', 'openaire', 'doaj', 'crossref', 'plos', 'trials', 'reviews', 'jstage']],
    ['Physio & sport', ['epmc', 'pubmed', 'physioj', 'sportspt', 'sportsj', 'movesci', 'biomech', 'sportrxiv', 'medrxiv', 'greylit', 'greylitpt']],
    ['Preprints & grey lit', ['medrxiv', 'sportrxiv', 'preprints', 'arxiv', 'greylit', 'greylitpt', 'zenodo', 'hal']],
    ['Datasets', ['datacite', 'dryad', 'zenodo']],
  ];
  const setGroup = ids => { boxes.forEach((b, id) => { b.checked = ids.includes(id); picks[id] = b.checked; }); syncSel(); };
  const selBar = h('div', { class: 'dbsel' },
    h('div', { class: 'dbsel-row dbsel-groups', role: 'group', 'aria-label': 'Select a group of related databases' },
      ...GROUPS.map(([label, ids]) => h('button', { type: 'button', class: 'dbsel-btn grp', title: `Tick only: ${label}`, onclick: () => setGroup(ids) }, label))),
    h('div', { class: 'dbsel-row' }, h('button', { type: 'button', class: 'dbsel-btn', onclick: () => setAll(true) }, 'Select all'),
      h('button', { type: 'button', class: 'dbsel-btn', onclick: () => setAll(false) }, 'Clear'), selNote),
    goSel, h('div', { class: 'meta dbsel-hint' }, 'Ticked databases are searched together for your topic or search, with duplicates merged. Tap a name to open that database on its own.'));
  let mergeIds = new Set();
  import('./api.js').then(({ DATABASES, databaseCounts, ALL_SOURCES }) => {
    mergeIds = new Set(ALL_SOURCES.map(s => s[0]));
    const rows = new Map(); let sum = 0, answered = 0;
    dbList.replaceChildren(...DATABASES.map(db => {
      const n = h('b', {}, '…');
      // Databases the merged search can query get a tick box; the name still opens that database's own feed.
      const can = mergeIds.has(db.id);
      const box = h('input', { type: 'checkbox', class: 'dbchk', 'aria-label': `Include ${db.name} in the merged feed`, disabled: !can,
        title: can ? 'Include in the merged feed' : 'Has its own feed only (not part of the merged search)', onchange: () => { picks[db.id] = box.checked; syncSel(); } });
      if (can) { box.checked = isPicked(db.id); boxes.set(db.id, box); }
      const row = h('div', { class: 'dbrow' + (db.sum ? '' : ' sub') + (can ? '' : ' solo') }, box,
        h('button', { type: 'button', class: 'dbname', title: `Open the ${db.name} feed`, onclick: () => dispatchEvent(new CustomEvent('evd:feedtab', { detail: db.feed })) }, db.name), n);
      if (db.dormant) row.hidden = true;   // owner-keyed source (CORE): hidden until keyed
      rows.set(db.id, { n, row }); return row;
    }));
    syncSel();
    dbCount.textContent = `${DATABASES.filter(d => d.sum).length} open databases`;
    databaseCounts('', (db, n) => {
      const r = rows.get(db.id); if (!r) return;
      const has = n !== null && n !== undefined;
      if (db.dormant) r.row.hidden = !has;
      r.n.textContent = has ? Number(n).toLocaleString() : '–';
      if (db.sum && n) { sum += Number(n); answered++; countUp(total, sum); }
    }).then(() => { if (!answered) total.textContent = 'Millions'; });
  }).catch(() => (total.textContent = 'Millions'));
  const people = h('div', {});
  const drawPeople = () => {
    const seen = new Map();
    list.querySelectorAll('.achip[title^="ORCID"]').forEach(ch => {
      const orcid = ch.title.replace('ORCID ', ''); const name = ch.childNodes[1]?.textContent || '';
      if (!seen.has(orcid) && seen.size < 5) seen.set(orcid, name);
    });
    if (!seen.size) { people.replaceChildren(h('div', { class: 'meta' }, 'Authors with an ORCID appear here as the feed loads.')); return; }
    people.replaceChildren(...[...seen].map(([orcid, name]) => {
      const fb = h('button', { class: 'follow' + (follows.has(orcid) ? ' on' : ''), type: 'button', onclick: () => { const on = follows.toggle(orcid, name); fb.classList.toggle('on', on); fb.textContent = on ? 'Following' : '+ Follow'; } }, follows.has(orcid) ? 'Following' : '+ Follow');
      return h('div', { class: 'person' }, h('span', { class: 'av lg' }, name.split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase()),
        h('a', { href: `#researcher/${encodeURIComponent('orcid:' + orcid)}` }, h('b', {}, name), h('div', { class: 'meta' }, `ORCID ${orcid}`)), fb);
    }));
  };
  if ('MutationObserver' in window) new MutationObserver(() => drawPeople()).observe(list, { childList: true });
  drawPeople();
  rail.append(
    (() => { try { return followCard(); } catch (e) { console.warn('follow card', e); return null; } })(),
    h('div', { class: 'rcard searchable' }, h('div', { class: 'meta' }, 'Searchable right now'), h('div', { class: 'bignum' }, total),
      h('div', { class: 'meta' }, 'records across ', dbCount, ', counted live. Each database counts its own records, so one paper can be counted in more than one.'),
      h('details', { class: 'dbdetails' }, h('summary', {}, 'By database'), selBar, dbList)),
    h('div', { class: 'rcard' }, h('div', { class: 'rhead' }, h('b', {}, 'Researchers in your feed'), h('a', { href: '#people' }, 'See all')), people,
      h('div', { class: 'meta', style: 'margin-top:10px' }, 'Are you a researcher? ', h('a', { href: '#profile' }, 'Create your profile →'))),
    h('div', { class: 'rcard' }, h('div', { class: 'rhead' }, h('b', {}, 'Explore more')),
      h('a', { class: 'rlink', href: '#reels' }, icon('reels', 18), ' Reels: papers as short videos'),
      (() => { const n = PodMod ? PodMod.state().queue.length : 0; return h('a', { class: 'rlink', href: '#podcasts' }, icon('podcast', 18), ` Podcasts${n ? ` · ${n} queued` : ''}`); })(),
      h('a', { class: 'rlink', href: '#studio' }, icon('studio', 18), ' Studio: prompts for images, video, audio')),
    h('div', { class: 'rfoot' }, 'Data: Europe PMC, OpenAlex, OpenAIRE, DOAJ, Zenodo, Crossref, PLOS, ClinicalTrials.gov, medRxiv, SportRxiv. ', h('a', { href: '#about' }, 'All sources'), '. Each article\'s licence applies. No patient data, ever.'));
}

// Retraction / expression-of-concern marker on a result card, from the record Europe PMC already returned.
function integrityChip(a, sc) {
  const pt = (a.pubTypes || []).map(x => String(x).toLowerCase()); const ct = (a.corrections || []).map(c => String(c.type || ''));
  if ((pt.includes('retracted publication') || ct.some(t => /retraction in/i.test(t))) && !/retract/i.test(sc?.label || '')) return h('span', { class: 'chip bad', title: 'This paper has been retracted' }, 'Retracted');
  if (ct.some(t => /expression of concern in/i.test(t))) return h('span', { class: 'chip warn', title: 'The journal has published an expression of concern' }, 'Expression of concern');
  return null;
}
