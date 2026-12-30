// Reels: vertical, swipeable paper videos. Each reel is animated live from the paper itself:
// title → figure with the authors' caption → a verbatim finding → a verbatim limitation → citation.
// Only papers whose licence allows adaptations are shown. Tap the sound button to hear it (built-in voices).
import { h, store, splitSentences } from './util.js';
import { icon } from './icons.js';
import { searchArticles, getArticle, getFullText, abstractSections, keyOf } from './api.js';
import { studyDesign, reuse } from './verify.js';
import { domainByCode } from './ids.js';
import { figImg } from './figures.js';
import { coverDataUrl, adminCover, ensureAdminCovers } from './imagegen.js';
import { evidaraScore, scoreStars } from './score.js';
import { sfxSwipe, sfxScore, sfxToggle, sfxOn } from './sfx.js';
import * as Pod from './podcast.js';
import { profile, bloomSVG } from './core.js';
import { likes, share, saveToLibrary, loadPosts, toggleLike } from './feed.js';
import { postSections, postEpisode } from './publish.js';
// Shorten text at a word boundary with an ellipsis (never mid-word). Text under the limit is unchanged.
const clipWords = (t, n) => { t = String(t || '').trim(); if (t.length <= n) return t; const c = t.slice(0, n); const sp = c.lastIndexOf(' '); return (sp > n * 0.6 ? c.slice(0, sp) : c).replace(/[\s,;:.\u2013\u2014-]+$/, '') + '\u2026'; };

const view = document.getElementById('view');
const SLIDE_MS = 4200;

function pickLines(a, full) {
  const abs = abstractSections(a.abstractHtml);
  const secs = [...(abs.length ? abs : (full?.abstract || [])), ...(full?.sections || [])];
  const res = secs.filter(s => /result|finding|conclusion/i.test(s.title)).flatMap(s => splitSentences(s.text));
  const lim = secs.flatMap(s => splitSentences(s.text)).find(t => /\blimitation/i.test(t));
  const concSecs = secs.filter(s => /conclusion|implication|interpretation|take[- ]?home|summary/i.test(s.title)).flatMap(s => splitSentences(s.text));
  let conclusion = concSecs.filter(t => t.length > 30).slice(0, 3);
  if (!conclusion.length) conclusion = res.filter(t => t.length > 30).slice(-2);
  return { finding: res[0] || splitSentences(secs[0]?.text || '')[0] || '', limitation: lim || '', conclusion };
}

function reelEl(a) {
  const key = keyOf(a);
  const slides = h('div', { class: 'rslides' });
  const bars = h('div', { class: 'rbars' });
  const bgImg = h('img', { class: 'rfig cover-img kb', src: adminCover(key) || coverDataUrl(a, { w: 540, h: 960, withText: false }), alt: '' });
  const bg = h('div', { class: 'rbg' }, bgImg);
  ensureAdminCovers().then(() => { const c = adminCover(key); if (c) bgImg.src = c; }).catch(() => {});
  const el = h('section', { class: 'reel', dataset: { key } }, bg, h('div', { class: 'rshade' }), bars, slides);
  const scoreBadge = h('a', { class: 'rscore', href: `#paper/${encodeURIComponent(key)}`, title: 'Evidara evidence score — a signal from design & reporting, not a verdict' }); el.append(scoreBadge);
  let data = { finding: '', limitation: '', fig: null }, built = false, timer = null, idx = 0;

  const slideDefs = () => [
    { k: studyDesign(a), t: a.title, s: `${a.journal} · ${a.year}`, cls: 'title' },
    data.fig ? { k: data.fig.label || 'Figure', t: clipWords(data.fig.caption, 220), s: 'Caption written by the authors', cls: 'fig' } : null,
    data.finding ? { k: 'What they found', t: data.finding, s: 'Read word for word from the paper', cls: 'quote' } : null,
    (data.conclusion && data.conclusion.length) ? { k: 'Bottom line', t: clipWords(data.conclusion.join(' '), 320), s: 'The authors’ conclusion, word for word', cls: 'quote concl' } : null,
    { k: 'Limitation', t: data.limitation || 'No explicit limitation statement in the text available.', s: data.limitation ? 'Read word for word from the paper' : '', cls: 'quote' },
    data.sc ? { k: 'Evidara evidence score', t: `${scoreStars(data.sc)} ${data.sc.score}/100`, s: `${data.sc.band} · ${data.sc.met}/${data.sc.total} reporting checks · ${data.sc.design}. A transparent signal from design & reporting — not a verdict on the findings.`, cls: 'score' } : null,
    { k: 'Source', t: a.doi ? `doi.org/${a.doi}` : (a.pmcid || `PMID ${a.pmid}`), s: `Licence ${reuse(a).label} · open the paper to read it all`, cls: 'cite' },
  ].filter(Boolean);

  async function build() {
    if (built) return; built = true;
    let full = null;
    if (a.pmcid && a.hasFullText) { try { full = await getFullText(a.pmcid); } catch { /* abstract only */ } }
    Object.assign(data, pickLines(a, full));
    try { data.sc = evidaraScore(a, full); } catch { data.sc = null; }
    data.fig = full?.figures?.find(f => f.href) || null;
    if (data.fig) { const img = figImg(a.pmcid, data.fig, 'rfig'); bg.replaceChildren(img); }
    render();
  }
  function render() {
    const defs = slideDefs();
    slides.replaceChildren(...defs.map((d, i) => h('div', { class: `rslide ${d.cls}` + (i === idx ? ' on' : '') },
      h('div', { class: 'rk' }, d.k), h('div', { class: 'rt' }, d.t), d.s ? h('div', { class: 'rs' }, d.s) : null)));
    bars.replaceChildren(...defs.map((_, i) => h('span', { class: i < idx ? 'done' : i === idx ? 'run' : '' }, h('i', { style: i === idx ? `animation-duration:${SLIDE_MS}ms` : '' }))));
    if (data.sc && !scoreBadge.childNodes.length) scoreBadge.replaceChildren(h('span', { class: 'rscore-stars' }, scoreStars(data.sc)), h('b', {}, String(data.sc.score)), h('span', { class: 'rscore-lbl' }, 'Evidara'));
  }
  function step() { const defs = slideDefs(); idx = (idx + 1) % defs.length; render(); if (/score/.test(defs[idx]?.cls || '')) sfxScore(); else sfxSwipe(); if (data.sc) scoreBadge.replaceChildren(h('span', { class: 'rscore-stars' }, scoreStars(data.sc)), h('b', {}, String(data.sc.score)), h('span', { class: 'rscore-lbl' }, 'Evidara')); }
  el._play = async () => { await build(); if (timer) return; render(); timer = setInterval(step, SLIDE_MS); };
  el._stop = () => { clearInterval(timer); timer = null; };
  el.addEventListener('click', e => { if (e.target.closest('.rside, a, button')) return; step(); el._stop(); el._play(); });

  const likeB = h('button', { class: 'rbtn' + (likes.has(key) ? ' on' : ''), type: 'button', 'aria-label': 'Like', dataset: { like: key }, onclick: () => toggleLike(key, likeB) }, icon('heart', 26), h('span', {}, 'Like'));
  el.append(h('div', { class: 'rside' }, likeB,
    h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Listen', onclick: () => Pod.enqueue(a, 'brief', { playNow: true }) }, icon('volume', 26), h('span', {}, 'Listen')),
    (() => { const b = h('button', { class: 'rbtn sfx' + (sfxOn() ? ' on' : ''), type: 'button', 'aria-label': 'Sound effects', title: 'Reel sound effects', onclick: () => b.classList.toggle('on', sfxToggle()) }, icon('reels', 24), h('span', {}, 'SFX')); return b; })(),
    h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Save', onclick: () => saveToLibrary(a) }, icon('bookmark', 26), h('span', {}, 'Save')),
    h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Share', onclick: () => share(a) }, icon('share', 26), h('span', {}, 'Share')),
    h('a', { class: 'rbtn', href: `#paper/${encodeURIComponent(key)}/discuss`, 'aria-label': 'Discuss' }, icon('chat', 26), h('span', {}, 'Discuss'))),
    h('a', { class: 'rinfo', href: `#paper/${encodeURIComponent(key)}` }, h('b', {}, (a.authors[0]?.name || a.authorString.split(',')[0] || '') + (a.authors.length > 1 ? ' et al.' : '')), h('span', {}, ' · open paper ›')));
  render();
  return el;
}

function postReel(p) {
  const secs = postSections(p);
  const sents = secs.flatMap(s => splitSentences(s.text).map(t => ({ t, src: s.title }))).filter(x => x.t.length > 40);
  const defs = [{ k: p.articleId ? 'Published with Evidara' : 'Evidara community', t: p.title, s: (p.authors || []).map(a => a.name).join(', '), cls: 'title' },
    ...sents.filter(x => /result|conclusion/i.test(x.src)).slice(0, 2).map(x => ({ k: x.src, t: x.t, s: 'From the article', cls: 'quote' })),
    { k: 'Read it', t: p.articleId || 'Community article', s: 'Open the article on Evidara', cls: 'cite' }];
  let idx = 0, timer = null;
  const slides = h('div', { class: 'rslides' }), bars = h('div', { class: 'rbars' });
  const bg = h('div', { class: 'rbg' }, p.images?.[0] ? h('img', { class: 'rfig', src: p.images[0].src, alt: '' }) : bloomSVG());
  const render = () => {
    slides.replaceChildren(...defs.map((d2, i) => h('div', { class: `rslide ${d2.cls}` + (i === idx ? ' on' : '') }, h('div', { class: 'rk' }, d2.k), h('div', { class: 'rt' }, d2.t), h('div', { class: 'rs' }, d2.s))));
    bars.replaceChildren(...defs.map((_, i) => h('span', { class: i < idx ? 'done' : i === idx ? 'run' : '' }, h('i', { style: i === idx ? `animation-duration:${SLIDE_MS}ms` : '' }))));
  };
  const el = h('section', { class: 'reel' }, bg, h('div', { class: 'rshade' }), bars, slides,
    h('div', { class: 'rside' }, h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Listen', onclick: () => Pod.enqueueEpisode(postEpisode(p, 'short')) }, icon('volume', 26), h('span', {}, 'Listen')),
      h('a', { class: 'rbtn', href: `#post/${encodeURIComponent(p.id)}` }, icon('external', 24), h('span', {}, 'Open'))),
    h('a', { class: 'rinfo', href: `#post/${encodeURIComponent(p.id)}` }, h('b', {}, (p.authors?.[0]?.name || 'Evidara') + ((p.authors || []).length > 1 ? ' et al.' : '')), h('span', {}, ' · open article ›')));
  el._play = () => { if (timer) return; render(); timer = setInterval(() => { idx = (idx + 1) % defs.length; render(); }, SLIDE_MS); };
  el._stop = () => { clearInterval(timer); timer = null; };
  render();
  return el;
}

// A member's video reel (posted to Evidara) as a full-height reel in the same stream. Video plays muted while in view;
// Sound unmutes it. Drive-hosted videos use Drive's own player (tap to play).
const MIX = [['all', 'All'], ['research', 'Research'], ['community', 'Community']];
const mTitle = x => (x.extra?.title || String(x.caption || '').split('\n').find(l => l.trim()) || 'Community reel').replace(/[#*_>`]/g, '').trim();
function memberReel(x) {
  const a = x.author || {};
  const vid = (x.media || []).find(m => m.type === 'video' || m.type === 'youtube' || (m.type === 'drive' && /^video\//.test(m.mime || '')));
  let player = null, muteB = null;
  const bg = h('div', { class: 'rbg mr-bg' });
  if (vid?.type === 'video') {
    player = h('video', { class: 'mr-video', src: vid.src || vid.dataUrl, playsinline: true, muted: true, loop: true, preload: 'metadata' });
    player.muted = true; bg.append(player);
    player.addEventListener('click', e => { e.stopPropagation(); el._userPlayed = true; player.paused ? player.play().catch(() => {}) : player.pause(); });
    muteB = h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Sound', onclick: e => { e.stopPropagation(); player.muted = !player.muted; muteB.classList.toggle('on', !player.muted); muteB.lastChild.textContent = player.muted ? 'Sound' : 'Mute'; if (!player.muted) player.play().catch(() => {}); } }, icon('volume', 26), h('span', {}, 'Sound'));
  } else if (vid) {
    bg.append(h('div', { class: 'mr-frame' })); // filled below (mediaEl lives in profiledash.js)
    import('./profiledash.js').then(P => bg.querySelector('.mr-frame')?.replaceChildren(P.mediaEl(vid, { thumb: false }))).catch(() => {});
  } else bg.append(bloomSVG());
  const likeB = h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Like', dataset: { like: 'mp:' + x.id }, onclick: e => { e.stopPropagation(); toggleLike('mp:' + x.id, likeB); } }, icon('heart', 26), h('span', {}, 'Like'));
  if (likes.get?.('mp:' + x.id)) likeB.classList.add('on');
  const link = `${location.origin}${location.pathname}#mp/${x.id}`;
  const el = h('section', { class: 'reel mreel', dataset: { mp: x.id } }, bg, h('div', { class: 'rshade mr-shade' }),
    h('span', { class: 'mr-badge' }, '\ud83c\udfac Community reel'),
    h('div', { class: 'rside' }, likeB, muteB,
      h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Comment', onclick: async e => { e.stopPropagation(); (await import('./profiledash.js')).openPost(x.id); } }, icon('chat', 24), h('span', {}, 'Comment')),
      h('button', { class: 'rbtn', type: 'button', 'aria-label': 'Share', onclick: async e => { e.stopPropagation(); const S = await import('./sharecard.js'); S.openShare({ target: 'reel', extra: [{ id: 'reel', label: mTitle(x).slice(0, 48), line: `A reel by ${a.name || 'an Evidara member'}`, url: link }] }); } }, icon('share', 24), h('span', {}, 'Share')),
      h('a', { class: 'rbtn', href: `#mp/${encodeURIComponent(x.id)}`, onclick: e => e.stopPropagation() }, icon('external', 24), h('span', {}, 'Open'))),
    h('div', { class: 'mr-text' }, h('div', { class: 'mr-title' }, clipWords(mTitle(x), 110)),
      x.tags?.length ? h('div', { class: 'mr-tags' }, x.tags.slice(0, 4).map(t => '#' + t).join(' ')) : null),
    h('a', { class: 'rinfo', href: `#u/${encodeURIComponent(a.id || '')}`, onclick: e => e.stopPropagation() }, h('b', {}, a.name || 'Evidara member'), a.verified ? ' \u2713' : '', h('span', {}, ' \u00b7 community reel \u203a')));
  el._play = () => { if (calm() && !el._userPlayed) return; player?.play().catch(() => {}); };
  el._stop = () => { player?.pause(); };
  return el;
}

export async function reels([startKey]) {
  const pr = profile(); const d = domainByCode(pr.domain);
  const feed = h('div', { class: 'reels', tabindex: 0, 'aria-label': 'Reels: scroll or use arrow keys' });
  const side = h('aside', { class: 'reels-side' },
    h('h2', {}, 'Reels'),
    h('p', { class: 'meta' }, `Open-access papers in ${d ? d[1] : 'medicine'}, each animated from its own title, figure, finding, limitation and citation. Nothing is invented. Only papers whose licence allows adaptations appear.`),
    h('p', { class: 'meta' }, 'Scroll, swipe or press ↑/↓. Tap a reel to skip ahead. Listen plays it as a podcast.'),
    h('a', { class: 'btn small ghost', href: '#profile' }, 'Change domain'));
  const mix = MIX.some(m => m[0] === store.get('reelMix', 'all')) ? store.get('reelMix', 'all') : 'all';
  const mixBar = cls => h('div', { class: 'reels-mix ' + cls, role: 'group', 'aria-label': 'Which reels to show' },
    ...MIX.map(([k, l]) => h('button', { type: 'button', class: 'chip sm' + (k === mix ? ' on' : ''), 'aria-pressed': String(k === mix), onclick: () => { if (k === mix) return; store.set('reelMix', k); feed.querySelectorAll('.reel').forEach(r => r._stop?.()); reels([]); } }, l)));
  const commBox = h('div', { class: 'reels-comm' }, h('div', { class: 'meta' }, 'Loading community reels\u2026'));
  side.append(h('div', { class: 'reels-mixwrap' }, h('div', { class: 'meta' }, 'Show'), mixBar('rmix-side')), commBox);
  view.replaceChildren(h('div', { class: 'reels-wrap' }, h('div', { class: 'reels-col' }, mixBar('rmix-top'), feed), side));
  let cursor = '*', busy = false, done = false;
  const seen = new Set();
  const io = new IntersectionObserver(es => es.forEach(e => (e.isIntersecting && e.intersectionRatio > 0.6 ? e.target._play?.() : e.target._stop?.())), { threshold: [0, 0.6, 1] });
  let comm = [], ci = 0, nRes = 0;
  const shown = new Set();
  const addMember = x => { if (shown.has(x.id)) return null; shown.add(x.id); const el = memberReel(x); feed.append(el); io.observe(el); return el; };
  const nextMember = () => { while (ci < comm.length) { const el = addMember(comm[ci++]); if (el) return el; } return null; };
  const add = a => { if (mix === 'community') return; const k = keyOf(a); if (seen.has(k) || !reuse(a).derivatives) return; seen.add(k); const el = reelEl(a); feed.append(el); io.observe(el); nRes++; if (mix === 'all' && nRes % 3 === 1) nextMember(); };
  async function more() {
    if (mix === 'community') return;
    if (busy || done) return; busy = true;
    try {
      const r = await searchArticles({ query: d ? d[2] : 'medicine', days: 60, cursor, pageSize: 15 });
      r.results.forEach(add);
      done = !r.next || r.next === cursor; cursor = r.next;
      if (!feed.children.length && !done) { busy = false; return more(); }
    } catch (e) {
      feed.append(h('div', { class: 'reel empty-reel' }, h('p', {}, `Could not load reels: ${e.message}`), h('button', { class: 'btn small', type: 'button', onclick: e2 => { e2.currentTarget.parentElement.remove(); busy = false; more(); } }, 'Retry')));
    } finally { busy = false; }
  }
  feed.addEventListener('scroll', () => { if (feed.scrollTop + feed.clientHeight * 3 > feed.scrollHeight) more(); }, { passive: true });
  feed.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); feed.scrollBy({ top: (e.key === 'ArrowDown' ? 1 : -1) * feed.clientHeight, behavior: calm() ? 'auto' : 'smooth' }); }
  });
  // Community reels (members' videos), newest first. Signed-out visitors see them too (public feed).
  try { const { online, api } = await import('./backend.js'); if (online()) comm = ((await api('/mposts/feed?kind=reel&limit=40')).posts || []).filter(x => x.kind === 'reel' && !x.scheduled); } catch { /* optional */ }
  commBox.replaceChildren(h('div', { class: 'reels-comm-h' }, h('b', {}, 'Community reels'), h('span', { class: 'meta' }, comm.length ? ` ${comm.length}` : '')),
    comm.length ? h('div', { class: 'reels-comm-list' }, ...comm.slice(0, 12).map(x => h('button', { type: 'button', class: 'reels-comm-item', onclick: () => {
      let el = feed.querySelector(`.mreel[data-mp="${CSS.escape(x.id)}"]`);
      if (!el) { el = memberReel(x); shown.add(x.id); const cur = [...feed.children].find(r => r.getBoundingClientRect().top >= -10); cur?.nextSibling ? feed.insertBefore(el, cur.nextSibling) : feed.append(el); io.observe(el); }
      el.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'center' }); } },
      h('span', { class: 'rci-t' }, clipWords(mTitle(x), 60)), h('span', { class: 'meta' }, x.author?.name || 'Member')))) : h('p', { class: 'meta' }, 'No member reels yet. Verified members can post short teaching videos here.'),
    h('button', { class: 'btn small', type: 'button', onclick: async () => { const B = await import('./backend.js'); if (!B.requireVerified('post a reel')) return; const P = await import('./profiledash.js'); P.createPost(() => reels([]), 'reel'); } }, '+ Post a reel'));
  if (startKey?.startsWith('mp:')) { const id = startKey.slice(3); const x = comm.find(c => c.id === id); if (x) addMember(x); }
  if (mix === 'community') {
    for (const x of comm) addMember(x);
    if (!feed.children.length) feed.append(h('div', { class: 'reel empty-reel' }, h('p', {}, 'No community reels yet.'), h('button', { class: 'btn small', type: 'button', onclick: () => { store.set('reelMix', 'all'); reels([]); } }, 'Show research reels')));
  }
  if (startKey?.startsWith('post:')) { const p = (await loadPosts()).find(x => x.id === startKey.slice(5)); if (p) { const el = postReel(p); feed.append(el); io.observe(el); } }
  else if (startKey && !startKey.startsWith('mp:')) { try { const a = await getArticle(startKey); if (a) { const before = feed.children.length; add(a); if (feed.children.length === before) feed.append(h('div', { class: 'reel empty-reel' }, h('p', {}, 'This paper’s licence does not allow an adapted reel. Here are reels from your field instead.'), h('a', { class: 'btn small', href: `#paper/${encodeURIComponent(keyOf(a))}` }, 'Open the paper'))); } } catch { /* continue with feed */ } }
  if (mix !== 'community') for (const p of (await loadPosts()).filter(x => !d || x.domain === d[0]).slice(0, 5)) { if (startKey === 'post:' + p.id) continue; const el = postReel(p); feed.append(el); io.observe(el); }
  await more();
  feed.focus({ preventScroll: true });
  const stopAll = () => { if (!document.body.contains(feed)) { feed.querySelectorAll('.reel').forEach(r => r._stop?.()); io.disconnect(); window.removeEventListener('hashchange', stopAll); } };
  window.addEventListener('hashchange', stopAll);
}

// Compact, auto-playing "conclusion reel" for an article page: title -> the authors' conclusion (a few sentences) ->
// Evidara evidence score -> source. Built from real content only. Used on the paper page.
// People who ask the system for less motion get no auto-advance, no autoplay and no smooth scrolling.
const calm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
export function conclusionReel(a, full) {
  const key = keyOf(a);
  const { conclusion, finding } = pickLines(a, full);
  const sc = (() => { try { return evidaraScore(a, full); } catch { return null; } })();
  const lines = clipWords((conclusion && conclusion.length ? conclusion : (finding ? [finding] : [])).join(' '), 320);
  const defs = [
    { k: studyDesign(a), t: 'In conclusion', s: `${a.journal || ''}${a.year ? ' · ' + a.year : ''}`, cls: 'title' },
    lines ? { k: 'Bottom line', t: lines, s: 'The authors’ own words', cls: 'quote concl' } : null,
    sc ? { k: 'Evidara evidence score', t: `${scoreStars(sc)} ${sc.score}/100`, s: `${sc.band} · ${sc.met}/${sc.total} reporting checks. A signal from design & reporting, not a verdict.`, cls: 'score' } : null,
    { k: 'Source', t: a.doi ? `doi.org/${a.doi}` : (a.pmcid || `PMID ${a.pmid}`), s: 'Open the paper to read it all', cls: 'cite' },
  ].filter(Boolean);
  const slides = h('div', { class: 'rslides' }), bars = h('div', { class: 'rbars' });
  const bgImg = h('img', { class: 'rfig cover-img kb', src: adminCover(key) || coverDataUrl(a, { w: 400, h: 500, withText: false }), alt: '' });
  const bg = h('div', { class: 'rbg' }, bgImg);
  ensureAdminCovers().then(() => { const c = adminCover(key); if (c) bgImg.src = c; }).catch(() => {});
  let idx = 0, timer = null;
  const render = () => {
    slides.replaceChildren(...defs.map((d, i) => h('div', { class: `rslide ${d.cls}` + (i === idx ? ' on' : '') }, h('div', { class: 'rk' }, d.k), h('div', { class: 'rt' }, d.t), d.s ? h('div', { class: 'rs' }, d.s) : null)));
    bars.replaceChildren(...defs.map((_, i) => h('span', { class: i < idx ? 'done' : i === idx ? 'run' : '' }, h('i', { style: i === idx ? `animation-duration:${SLIDE_MS}ms` : '' }))));
  };
  const el = h('div', { class: 'concreel', dataset: { key } }, bg, h('div', { class: 'rshade' }), bars, slides,
    sc ? h('a', { class: 'rscore', href: `#paper/${encodeURIComponent(key)}` }, h('span', { class: 'rscore-stars' }, scoreStars(sc)), h('b', {}, String(sc.score)), h('span', { class: 'rscore-lbl' }, 'Evidara')) : null);
  const step = () => { idx = (idx + 1) % defs.length; render(); if (/score/.test(defs[idx]?.cls || '')) sfxScore(); else sfxSwipe(); };
  // WCAG 2.2.2: anything that moves on its own for more than 5 s needs a pause. Hover/focus also hold it.
  let paused = calm(), held = false, visible = false;
  const sync = () => { const run = visible && !paused && !held; if (run && !timer) timer = setInterval(step, SLIDE_MS); if (!run && timer) { clearInterval(timer); timer = null; } el.classList.toggle('paused', !run); pb.setAttribute('aria-label', paused ? 'Play slides' : 'Pause slides'); pb.textContent = paused ? '▶' : '❚❚'; };
  const pb = h('button', { class: 'rpause', type: 'button', onclick: e => { e.stopPropagation(); paused = !paused; sync(); } });
  el.append(pb);
  el.tabIndex = 0; el.setAttribute('role', 'group'); el.setAttribute('aria-roledescription', 'slides'); el.setAttribute('aria-label', 'Conclusion in brief. Press Enter or the right arrow for the next slide.');
  el.addEventListener('keydown', e => { if (e.target !== el) return; if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); step(); } if (e.key === 'ArrowLeft') { e.preventDefault(); idx = (idx - 2 + defs.length) % defs.length; step(); } });
  el.addEventListener('mouseenter', () => { held = true; sync(); }); el.addEventListener('mouseleave', () => { held = false; sync(); });
  el.addEventListener('focusin', () => { held = true; sync(); }); el.addEventListener('focusout', () => { held = false; sync(); });
  el.addEventListener('click', () => { step(); });
  render();
  // auto-advance while on screen (unless paused or reduced motion)
  const io = new IntersectionObserver(es => es.forEach(e => { visible = e.isIntersecting; sync(); }), { threshold: 0.4 });
  io.observe(el);
  return el;
}
