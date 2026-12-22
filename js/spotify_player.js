// Persistent in-site Spotify mini-player. ONE Spotify embed iframe docked at the bottom of Evidara; any Spotify card
// swaps its show/episode/playlist into it — so you play everything here without leaving the site, it keeps playing
// while you move around, and the Channels page renders ONE iframe instead of one per card (far less lag). Uses a plain
// embed iframe (allowed by the page CSP's frame-src) whose src we swap — no third-party script, no API key. Playback,
// licensing and ads are Spotify's: the embed plays full podcast episodes free with no login; music tracks play full/
// ad-free only when the viewer is signed into their own Spotify (Premium = no ads). We never strip ads or bypass that.
import { h } from './util.js';

let el = null, titleEl = null, openEl = null, frame = null, expBtn = null;
let expanded = false, userSetExpand = false;   // show/playlist default to the episode list; the user's toggle then sticks
const normKind = k => (k === 'episode' ? 'episode' : k === 'playlist' ? 'playlist' : k === 'track' ? 'track' : 'show');
const embedUrl = (kind, id) => `https://open.spotify.com/embed/${normKind(kind)}/${id}?utm_source=evidara`;
const pageUrl = (kind, id) => `https://open.spotify.com/${normKind(kind)}/${id}`;

function ensure() {
  if (el) return;
  frame = h('iframe', { class: 'sp-embed-frame', title: 'Spotify player', frameborder: '0', loading: 'eager', allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true });
  titleEl = h('div', { class: 'sp-mini-title' }, 'Spotify');
  openEl = h('a', { class: 'sp-mini-open', target: '_blank', rel: 'noopener noreferrer', title: 'Open in Spotify' }, '↗');
  expBtn = h('button', { class: 'sp-mini-exp', type: 'button', title: 'Episodes', 'aria-label': 'Show the episode list', onclick: toggleExpand }, '☰');
  const min = h('button', { class: 'sp-mini-min', type: 'button', title: 'Minimise', 'aria-label': 'Minimise', onclick: () => el.classList.toggle('sp-collapsed') }, '▾');
  const close = h('button', { class: 'sp-mini-x', type: 'button', 'aria-label': 'Close the player', onclick: hide }, '✕');
  el = h('div', { class: 'sp-mini', role: 'region', 'aria-label': 'Spotify mini player' },
    h('div', { class: 'sp-mini-head' }, h('span', { class: 'sp-mini-dot' }), titleEl, h('span', { class: 'sp-mini-grow' }), expBtn, openEl, min, close),
    frame);
  document.body.appendChild(el);
}

// Expand the player to reveal the show's episode list (so you can see and pick other episodes), or collapse it to the
// compact now-playing bar. Spotify renders the scrollable episode list itself once the embed is tall enough.
function applyExpand() {
  if (!el) return;
  el.classList.toggle('sp-expanded', expanded);
  if (expBtn) { expBtn.textContent = expanded ? '▭' : '☰'; expBtn.title = expanded ? 'Compact player' : 'Episodes'; expBtn.setAttribute('aria-label', expanded ? 'Collapse to the compact player' : 'Show the episode list'); }
}
function toggleExpand() { expanded = !expanded; userSetExpand = true; el && el.classList.remove('sp-collapsed'); applyExpand(); }

// Play a Spotify show / episode / playlist / track inside the docked mini-player.
export function playSpotify({ kind, id, title }) {
  if (!id) return;
  ensure();
  el.classList.add('on'); el.classList.remove('sp-collapsed');
  // A show/playlist opens on its episode list; a single episode/track opens compact — until the user toggles, then keep their choice.
  if (!userSetExpand) { expanded = (normKind(kind) === 'show' || normKind(kind) === 'playlist'); }
  applyExpand();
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
