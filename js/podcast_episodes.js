// In-site podcast episodes. A Spotify show card can open its full episode list WITHOUT leaving Evidara and without
// Spotify's "latest episode only" embed: we match the show to its public podcast RSS feed and play each episode's own
// audio enclosure in a docked HTML5 player — full-length, no login, no ads injected by us. KEYLESS end to end:
//   1. the BROWSER resolves the feed via Apple's free iTunes Search API (it sends CORS *, and the visitor's own IP
//      isn't rate-limited the way our shared Cloudflare egress IP is);
//   2. the WORKER (/media/podrss?feed=) fetches + parses the RSS (feeds usually lack CORS) and returns clean episodes.
// An admin can pin an exact feed per show (channel.feed) to correct a wrong name-match.
import { h, toast, store } from './util.js';
import { icon } from './icons.js';
import { online } from './backend.js';
import { CONFIG } from './config.js';
import { oembed as spotifyOembed } from './spotify_player.js';

const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const esc = s => String(s || '');
const fmtDur = s => { s = Math.round(+s || 0); if (!s) return ''; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
const fmtDate = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); };

// ---- Feed resolution (browser-side iTunes Search, keyless, CORS) -----------------------------------------------
// The match must be the show the visitor clicked — NOT merely iTunes' first result for the name (that is how a
// channel ended up showing an unrelated podcast's episodes). So we rank every candidate feed by how closely its
// title matches the requested show name and use the best, keeping the ordered list for the admin feed picker.
const normTitle = s => String(s || '').toLowerCase()
  .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(the|a|an|with|and|podcast|podcasts|show|radio|network|networks|official|series|episodes?)\b/g, ' ')
  .replace(/\s+/g, ' ').trim();
function matchScore(term, title) {
  const a = normTitle(term), b = normTitle(title);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = a.split(' ').filter(Boolean), tb = b.split(' ').filter(Boolean);
  const sa = new Set(ta), sb = new Set(tb);
  let inter = 0; sa.forEach(t => { if (sb.has(t)) inter++; });
  const jacc = inter / (new Set([...ta, ...tb]).size || 1);
  let s = jacc * 0.7;
  if (b.startsWith(a) || a.startsWith(b)) s = Math.max(s, 0.88);
  else if (b.includes(a) || a.includes(b)) s = Math.max(s, 0.8);
  return s;
}
const rankCands = (term, cands) => cands
  .map(c => ({ c, s: matchScore(term, c.title) }))
  .sort((x, y) => y.s - x.s);

const feedCache = new Map();   // showTitle -> { feedUrl, title, image, candidates:[...] }
async function resolveFeed(term) {
  const key = term.toLowerCase();
  if (feedCache.has(key)) return feedCache.get(key);
  const p = (async () => {
    try {
      const r = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ media: 'podcast', entity: 'podcast', limit: '12', term }));
      if (!r.ok) return { error: r.status === 403 || r.status === 429 ? 'Apple is busy — try again shortly' : ('Lookup failed (' + r.status + ')') };
      const j = await r.json();
      const cands = (j.results || []).filter(x => x.feedUrl).map(x => ({ feedUrl: x.feedUrl, title: x.collectionName || term, image: x.artworkUrl600 || x.artworkUrl100 || '', author: x.artistName || '' }));
      if (!cands.length) return { error: 'No matching podcast feed found' };
      const ranked = rankCands(term, cands);
      // best match first; keep the rest ordered by score so the admin picker lists the closest first
      return { ...ranked[0].c, score: ranked[0].s, candidates: ranked.map(r => r.c) };
    } catch (e) { return { error: 'Could not reach Apple (' + String(e.message || e).slice(0, 40) + ')' }; }
  })();
  feedCache.set(key, p); return p;
}

async function fetchEpisodes(feedUrl, term) {
  const qs = feedUrl ? 'feed=' + encodeURIComponent(feedUrl) : 'q=' + encodeURIComponent(term);
  const r = await fetch(apiBase() + '/media/podrss?max=200&' + qs);
  if (!r.ok) throw new Error('Feed fetch failed (' + r.status + ')');
  return r.json();
}

// Cheap show-level probe (title, cover, episode count) for painting a generic podcast card. Cached by the worker.
export async function podcastInfo(feed) {
  try { const r = await fetch(apiBase() + '/media/podrss?max=1&feed=' + encodeURIComponent(feed)); if (!r.ok) return null; const j = await r.json(); return j.show ? { ...j.show, count: j.count } : null; }
  catch { return null; }
}

// ---- Docked HTML5 audio player ---------------------------------------------------------------------------------
let aEl = null, aAudio = null, aTitle = null, aSub = null, aLink = null, aArt = null;
function ensureAudio() {
  if (aEl) return;
  aAudio = h('audio', { class: 'pod-audio-el', controls: true, preload: 'none' });
  aAudio.addEventListener('play', () => window.dispatchEvent(new CustomEvent('evd:media-play', { detail: 'audio' })));
  aArt = h('div', { class: 'pod-audio-art' });
  aTitle = h('div', { class: 'pod-audio-title' }, 'Podcast');
  aSub = h('div', { class: 'pod-audio-sub' }, '');
  aLink = h('a', { class: 'pod-audio-open', target: '_blank', rel: 'noopener noreferrer', title: 'Open the episode page' }, '↗');
  const min = h('button', { class: 'pod-audio-min', type: 'button', title: 'Minimise', 'aria-label': 'Minimise', onclick: () => aEl.classList.toggle('pod-collapsed') }, '▾');
  const close = h('button', { class: 'pod-audio-x', type: 'button', 'aria-label': 'Close the player', onclick: stopAudio }, '✕');
  aEl = h('div', { class: 'pod-audio', role: 'region', 'aria-label': 'Podcast episode player' },
    h('div', { class: 'pod-audio-head' }, aArt, h('div', { class: 'pod-audio-meta' }, aTitle, aSub), h('span', { class: 'pod-audio-grow' }), aLink, min, close),
    aAudio);
  document.body.appendChild(aEl);
  // Only one in-site audio source at a time: if the Spotify embed (or any other) starts, stop + hide this.
  window.addEventListener('evd:media-play', e => { if (e.detail !== 'audio') stopAudio(); });
}

// Play a podcast's newest episode straight away (used by a generic podcast card's play button).
export function playLatest(feed, title) {
  if (!feed) return;
  toast('Loading latest episode…');
  fetchEpisodes(feed, title || '').then(d => {
    const e = (d.episodes || [])[0];
    if (e) playEpisode(e, d.show || { title });
    else toast(d.error || 'No episodes found for this podcast');
  }).catch(() => toast('Could not load this podcast'));
}

export function playEpisode(ep, show) {
  if (!ep || !ep.audio) { toast('This episode has no playable audio'); return; }
  ensureAudio();
  aEl.classList.add('on'); aEl.classList.remove('pod-collapsed');
  aArt.style.backgroundImage = (ep.image || (show && show.image)) ? `url("${esc(ep.image || show.image)}")` : '';
  aTitle.textContent = ep.title || 'Episode';
  aSub.textContent = [show && show.title, fmtDate(ep.date), fmtDur(ep.duration)].filter(Boolean).join(' · ');
  if (ep.link) { aLink.href = ep.link; aLink.style.display = ''; } else aLink.style.display = 'none';
  aAudio.src = ep.audio;
  aAudio.play().catch(() => {/* user can press play; some browsers block autoplay */});
}
export function stopAudio() { if (!aEl) return; aEl.classList.remove('on'); try { aAudio.pause(); aAudio.removeAttribute('src'); aAudio.load(); } catch {} }

// ---- Episode-list overlay --------------------------------------------------------------------------------------
let panel = null;
function closePanel() { if (panel) { panel.remove(); panel = null; document.removeEventListener('keydown', onKey); } }
function onKey(e) { if (e.key === 'Escape') closePanel(); }

// opts: { term (show title), feed (pinned feed url, optional), onPinFeed(url) (admin only, optional) }
const isPlaceholder = t => !t || /^spotify (show|episode|playlist|track)$/i.test(t) || /^loading/i.test(t);

export function openEpisodes(opts = {}) {
  closePanel();
  let term = (opts.term || '').trim();
  const list = h('div', { class: 'pod-eps-list' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Finding episodes…'));
  const head = h('div', { class: 'pod-eps-head' },
    h('div', { class: 'pod-eps-art' }),
    h('div', { class: 'pod-eps-htext' }, h('div', { class: 'pod-eps-title' }, term || 'Podcast'), h('div', { class: 'pod-eps-sub' }, 'episodes')),
    h('span', { class: 'pod-audio-grow' }),
    h('button', { class: 'pod-eps-x', type: 'button', 'aria-label': 'Close', onclick: closePanel }, '✕'));
  const toolbar = h('div', { class: 'pod-eps-toolbar' });
  const card = h('div', { class: 'pod-eps-card', role: 'dialog', 'aria-label': 'Podcast episodes', onclick: e => e.stopPropagation() }, head, toolbar, list);
  panel = h('div', { class: 'pod-eps-overlay', onclick: closePanel }, card);
  document.body.appendChild(panel);
  document.addEventListener('keydown', onKey);

  if (!online()) { list.replaceChildren(h('div', { class: 'empty' }, 'Episode browsing needs the Evidara backend (it’s offline here).')); return; }

  const render = (data, pickedTitle) => {
    const show = data.show || { title: pickedTitle || term };
    head.querySelector('.pod-eps-title').textContent = show.title || term;
    if (show.image) head.querySelector('.pod-eps-art').style.backgroundImage = `url("${esc(show.image)}")`;
    const eps = data.episodes || [];
    head.querySelector('.pod-eps-sub').textContent = eps.length ? `${eps.length} episode${eps.length > 1 ? 's' : ''}` : 'episodes';
    if (!eps.length) { list.replaceChildren(h('div', { class: 'empty' }, data.error || 'No episodes found in this feed.')); return; }
    list.replaceChildren(...eps.map(ep => h('button', { class: 'pod-ep', type: 'button', onclick: () => playEpisode(ep, show) },
      h('span', { class: 'pod-ep-play' }, icon('play')),
      h('span', { class: 'pod-ep-body' },
        h('span', { class: 'pod-ep-title' }, ep.title || 'Untitled'),
        h('span', { class: 'pod-ep-meta' }, [fmtDate(ep.date), fmtDur(ep.duration)].filter(Boolean).join(' · '))))));
  };
  const busy = () => list.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading episodes…'));
  const err = m => list.replaceChildren(h('div', { class: 'empty' }, m));

  // Pinned feed → straight to the worker.
  const byFeed = () => { busy(); fetchEpisodes(opts.feed, term).then(render).catch(e => err(String(e.message || e))); };
  // Otherwise resolve candidate feeds in the browser (keyless iTunes, CORS, un-throttled), then fetch the RSS.
  const byName = () => resolveFeed(term).then(res => {
    if (res.error) { // fall back to the worker's own iTunes resolve (works when Apple isn't throttling our shared IP)
      fetchEpisodes('', term).then(d => d.error ? err(res.error) : render(d)).catch(() => err(res.error));
      return;
    }
    const load = c => { busy(); fetchEpisodes(c.feedUrl, term).then(d => render({ ...d, show: d.show && d.show.title ? d.show : { title: c.title, image: c.image } }, c.title)).catch(e => err(String(e.message || e))); };
    // Admins can switch to a different matched feed and pin the right one for everyone (visitors just get the
    // owner's curated/auto match — no clutter). Only shown when there's more than one candidate.
    if (opts.onPinFeed && res.candidates && res.candidates.length > 1) {
      const sel = h('select', { class: 'pod-eps-pick', onchange: () => load(res.candidates[+sel.value]) },
        ...res.candidates.map((c, i) => h('option', { value: String(i) }, (c.title || 'Feed') + (c.author ? ' — ' + c.author : ''))));
      toolbar.replaceChildren(h('label', { class: 'pod-eps-picklab' }, 'Match: ', sel),
        h('button', { class: 'pod-eps-pin', type: 'button', title: 'Save this feed for everyone', onclick: () => { opts.onPinFeed(res.candidates[+sel.value].feedUrl); toast('Feed pinned'); } }, 'Pin this feed'));
    }
    load(res);
  });

  // The card's title may still be the "Spotify Show" placeholder at click time (oEmbed not resolved yet), so
  // resolve the real show name from Spotify's keyless oEmbed before matching. A pinned feed skips name resolution.
  if (opts.feed) { byFeed(); return; }
  if (isPlaceholder(term) && opts.sp && opts.sp.id) {
    busy();
    spotifyOembed(opts.sp.kind, opts.sp.id).then(j => {
      if (j && j.title) { term = j.title.trim(); head.querySelector('.pod-eps-title').textContent = term; }
      if (isPlaceholder(term)) { err('Could not read this show’s name to find its episodes. Add its RSS feed in the channel’s admin panel.'); return; }
      byName();
    });
  } else byName();
}
