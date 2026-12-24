// Persistent in-site Spotify mini-player. ONE Spotify embed iframe docked at the bottom of Evidara; any Spotify card
// swaps its show/episode/playlist into it — so you play everything here without leaving the site, it keeps playing
// while you move around, and the Channels page renders ONE iframe instead of one per card (far less lag). Uses a plain
// embed iframe (allowed by the page CSP's frame-src) whose src we swap — no third-party script, no API key. Playback,
// licensing and ads are Spotify's: the embed plays full podcast episodes free with no login; music tracks play full/
// ad-free only when the viewer is signed into their own Spotify (Premium = no ads). We never strip ads or bypass that.
import { h } from './util.js';
import { CONFIG } from './config.js';

const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');

let el = null, titleEl = null, openEl = null, frame = null;
const normKind = k => (k === 'episode' ? 'episode' : k === 'playlist' ? 'playlist' : k === 'track' ? 'track' : 'show');
const embedUrl = (kind, id) => `https://open.spotify.com/embed/${normKind(kind)}/${id}?utm_source=evidara`;
const pageUrl = (kind, id) => `https://open.spotify.com/${normKind(kind)}/${id}`;

function ensure() {
  if (el) return;
  frame = h('iframe', { class: 'sp-embed-frame', title: 'Spotify player', frameborder: '0', loading: 'eager', allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true });
  titleEl = h('div', { class: 'sp-mini-title' }, 'Spotify');
  openEl = h('a', { class: 'sp-mini-open', target: '_blank', rel: 'noopener noreferrer', title: 'See all episodes on Spotify' }, '↗');
  const min = h('button', { class: 'sp-mini-min', type: 'button', title: 'Minimise', 'aria-label': 'Minimise', onclick: () => el.classList.toggle('sp-collapsed') }, '▾');
  const close = h('button', { class: 'sp-mini-x', type: 'button', 'aria-label': 'Close the player', onclick: hide }, '✕');
  el = h('div', { class: 'sp-mini', role: 'region', 'aria-label': 'Spotify mini player' },
    h('div', { class: 'sp-mini-head' }, h('span', { class: 'sp-mini-dot' }), titleEl, h('span', { class: 'sp-mini-grow' }), openEl, min, close),
    frame);
  document.body.appendChild(el);
  // Only one in-site player visible at a time: if the podcast audio player (or anything else) starts, close this.
  window.addEventListener('evd:media-play', e => { if (e.detail !== 'spotify') hide(); });
}

// Play a Spotify show / episode / playlist / track inside the docked mini-player.
export function playSpotify({ kind, id, title }) {
  if (!id) return;
  ensure();
  window.dispatchEvent(new CustomEvent('evd:media-play', { detail: 'spotify' }));
  el.classList.add('on'); el.classList.remove('sp-collapsed');
  frame.src = embedUrl(kind, id);
  openEl.href = pageUrl(kind, id);
  titleEl.textContent = title || 'Loading…';
  if (!title) oembedTitle(kind, id).then(t => { titleEl.textContent = t || ('Spotify ' + normKind(kind)); });
}

function hide() { if (!el) return; el.classList.remove('on'); if (frame) frame.src = 'about:blank'; }   // blank stops playback

// Best-effort title/cover from Spotify's public oEmbed (keyless JSON). Cached; degrades silently if blocked/offline.
const oembedCache = new Map();
export function oembed(kind, id) {
  const key = normKind(kind) + ':' + id;
  if (oembedCache.has(key)) return oembedCache.get(key);
  const p = fetch(`https://open.spotify.com/oembed?url=https://open.spotify.com/${normKind(kind)}/${id}`).then(r => r.ok ? r.json() : null).catch(() => null);
  oembedCache.set(key, p); return p;
}
function oembedTitle(kind, id) { return oembed(kind, id).then(j => (j && j.title) || null); }

// Real SHOW name + cover + (when Apple has it) its RSS feed, from the worker. Spotify's oEmbed for a show returns the
// LATEST EPISODE's title, not the show name, so matching a show to its feed by oEmbed found the wrong podcast — the
// worker reads the show page's og:title instead. Keyless; cached; null when the backend is offline or can't read it.
const metaCache = new Map();
export function showMeta(id) {
  if (!id) return Promise.resolve(null);
  if (metaCache.has(id)) return metaCache.get(id);
  const p = (async () => {
    const base = apiBase(); if (!base) return null;
    try { const r = await fetch(base + '/media/spotitle?id=' + encodeURIComponent(id)); if (!r.ok) return null; const j = await r.json(); return j && j.title ? j : null; }
    catch { return null; }
  })();
  metaCache.set(id, p); return p;
}
