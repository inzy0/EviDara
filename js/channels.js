// Owner-managed media channels on the Podcasts page. Paste a Spotify show or a YouTube channel / @handle / video
// link and it is pulled in and listed, playable here: Spotify shows via Spotify's own embed player (every episode),
// YouTube channels via the keyless worker feed (youtube-nocookie playback), plus an Evidara channel for the site's
// own Daily Evidence podcast. Embed + link only — nothing downloaded or re-hosted. Channels are grouped by domain
// (Sports, Physiotherapy, Healthcare, More) and carry admin-set badges (Recommended, Essentials, Unique, New). The
// admin (owner/admin, or the owner's own device on a static load) can add, remove, re-badge, re-order and drag a
// channel between domains; everyone else sees the curated result. Stored in this browser (per-device, same keyless
// model as before) — a server-shared list would need a channels endpoint on the Evidara worker.
import { h, store, toast } from './util.js';
import { icon } from './icons.js';
import { online, user, api } from './backend.js';
import { bloomSVG } from './core.js';

const KEY = 'podChannels';
// Domains the channels divide into (shown in this order). Admin assigns each channel to one.
const CATEGORIES = [
  { id: 'sports', name: 'Sports & performance' },
  { id: 'physio', name: 'Physiotherapy & rehab' },
  { id: 'healthcare', name: 'Healthcare & medicine' },
  { id: 'general', name: 'More channels' },
];
const CAT_IDS = CATEGORIES.map(c => c.id);
const catName = id => (CATEGORIES.find(c => c.id === id) || CATEGORIES[CATEGORIES.length - 1]).name;
// Admin-only badges. Colours live in css (.ch-tag-<id>).
const BADGES = [
  { id: 'recommended', name: 'Recommended' },
  { id: 'essentials', name: 'Essentials' },
  { id: 'unique', name: 'Unique' },
  { id: 'new', name: 'New' },
];
const badgeName = id => (BADGES.find(b => b.id === id) || {}).name || id;

// Default channels, seeded so the section is never empty. Each is removable, and more can be added. The YouTube
// ids were resolved from each channel's own page and verified against its feed (free medical-education channels).
// The seed Spotify show (033daz9…) is "Spacodidact", a general-science podcast — categorised accordingly, not medical.
const SEED = [
  { type: 'evidara', id: 'daily', title: 'Daily Evidence', cat: 'general', badges: ['unique'] },
  { type: 'spotify', kind: 'show', id: '033daz9Cubx62F0sLj51tb', title: '', cat: 'general', badges: [] },
  { type: 'youtube', id: 'UCNI0qOojpkhsUtaQ4_2NUhQ', title: 'Osmosis from Elsevier', cat: 'healthcare', badges: ['essentials'] },
  { type: 'youtube', id: 'UC6QYFutt9cluQ3uSM963_KQ', title: 'Ninja Nerd', cat: 'healthcare', badges: ['essentials'] },
  { type: 'youtube', id: 'UCesNt4_Z-Pm41RzpAClfVcg', title: 'Armando Hasudungan', cat: 'healthcare', badges: [] },
  { type: 'youtube', id: 'UCgBg0aacyJnw4qUnb1FlfEQ', title: 'Institute of Human Anatomy', cat: 'healthcare', badges: ['unique'] },
  { type: 'youtube', id: 'UCwZEjeak8ychtv2Unng5W2A', title: 'Zero To Finals', cat: 'healthcare', badges: ['recommended'] },
  { type: 'youtube', id: 'UCkjnrEHQ8bQQmlfNdAQC_5w', title: 'Geeky Medics', cat: 'healthcare', badges: [] },
  { type: 'youtube', id: 'UCPHpx55tgrbm8FrYYCflAHw', title: 'Dr. Najeeb Lectures', cat: 'healthcare', badges: ['recommended'] },
];
// Back-compat: fill domain/badges on any channel stored before these existed.
const norm = c => ({ ...c, cat: CAT_IDS.includes(c.cat) ? c.cat : 'general', badges: Array.isArray(c.badges) ? c.badges.filter(b => BADGES.some(x => x.id === b)) : [] });
const getChannels = () => { const c = store.get(KEY, null); return (Array.isArray(c) ? c : SEED).map(norm); };
// Shared curation: the admin's list lives on the worker (GET /media/channels is public; PUT is admin-only), so every
// visitor sees the same curated domains/order/badges. localStorage mirrors it for offline + instant paint, and is the
// fallback when the server (or this route) isn't reachable yet — nothing breaks before the worker is redeployed.
let canPush = false;
// 'checking' | 'shared' (worker route live → saved for all visitors) | 'local' (fallback → this browser only).
let shareMode = 'checking', shareEl = null;
const setChannels = l => { store.set(KEY, l); if (canPush && online()) pushRemote(l); };
async function pushRemote(l) {
  try { await api('/media/channels', { method: 'PUT', body: { channels: l } }); shareMode = 'shared'; flashSaved(); }
  catch (e) { shareMode = 'local'; renderShare(); }   // kept locally; server optional / route not deployed yet
}
async function loadRemote() {
  if (!online()) { shareMode = 'local'; renderShare(); return false; }
  try { const r = await api('/media/channels'); shareMode = 'shared'; renderShare(); if (r && Array.isArray(r.channels)) { store.set(KEY, r.channels); return true; } }
  catch (e) { shareMode = 'local'; renderShare(); }   // route 404 / unreachable → fall back to local/SEED
  return false;
}
// Admin indicator: are edits saved for everyone (worker /media/channels live) or just this device?
function renderShare() {
  if (!shareEl) return;
  const M = {
    checking: ['', 'Checking shared list…', 'Looking for the shared curation on the Evidara server.'],
    shared: ['ok', 'Saved for all visitors', 'Changes are stored on the Evidara server — every visitor sees this curation.'],
    local: ['warn', 'Saved on this device', 'The shared server list isn\'t connected yet (deploy the worker /media/channels route). Changes are saved in this browser only.'],
  };
  const [cls, label, tip] = M[shareMode] || M.checking;
  shareEl.className = 'ch-share ' + cls; shareEl.title = tip;
  shareEl.replaceChildren(h('span', { class: 'ch-dot' }), label);
}
function flashSaved() {
  if (!shareEl) { return; }
  shareEl.className = 'ch-share ok ch-saved-flash';
  shareEl.replaceChildren(h('span', { class: 'ch-dot' }), 'Saved for all visitors ✓');
  setTimeout(renderShare, 1700);
}
const keyOf = c => c.type + ':' + c.id;
const gkey = c => (c.type === 'youtube' ? 'yt' : 'tile');   // render group within a domain (tiles vs. the YouTube list)

function parseSpotify(u) { const m = u.match(/open\.spotify\.com\/(show|episode|playlist)\/([A-Za-z0-9]+)/); return m ? { type: 'spotify', kind: m[1], id: m[2] } : null; }
function isYouTube(u) { return /youtube\.com|youtu\.be/.test(u) || /^@[\w.\-]+$/.test(u) || /^UC[\w-]{20,24}$/.test(u); }

// ---- mutations (all persist, then the caller redraws)
function removeChannel(c) { setChannels(getChannels().filter(x => keyOf(x) !== keyOf(c))); }
function setCat(c, cat) { const l = getChannels(); const i = l.findIndex(x => keyOf(x) === keyOf(c)); if (i >= 0) { l[i].cat = cat; setChannels(l); } }
function toggleBadge(c, bid) { const l = getChannels(); const i = l.findIndex(x => keyOf(x) === keyOf(c)); if (i < 0) return; const b = l[i].badges; const j = b.indexOf(bid); if (j >= 0) b.splice(j, 1); else b.push(bid); setChannels(l); }
function moveWithinGroup(c, dir) {   // up/down among same-domain, same-render-group peers
  const l = getChannels(); const peers = l.filter(x => x.cat === c.cat && gkey(x) === gkey(c));
  const pi = peers.findIndex(x => keyOf(x) === keyOf(c)); const swap = peers[pi + dir]; if (!swap) return;
  const i1 = l.findIndex(x => keyOf(x) === keyOf(c)), i2 = l.findIndex(x => keyOf(x) === keyOf(swap));
  [l[i1], l[i2]] = [l[i2], l[i1]]; setChannels(l);
}
function moveChannel(dragK, beforeK, catId) {   // drag-drop: pull dragK out, set its domain, insert before beforeK (or append)
  const l = getChannels(); const di = l.findIndex(c => keyOf(c) === dragK); if (di < 0) return;
  const [moved] = l.splice(di, 1); if (catId) moved.cat = catId;
  if (beforeK) { const bi = l.findIndex(c => keyOf(c) === beforeK); l.splice(bi < 0 ? l.length : bi, 0, moved); } else l.push(moved);
  setChannels(l);
}

// ---- drag-and-drop wiring (handle is draggable; cards and empty domain zones are drop targets)
let dragKey = null;
function headCtrls(c, canManage, redraw, card) {
  if (!canManage) return [];
  const handle = h('span', { class: 'ch-drag', draggable: 'true', title: 'Drag to reorder, or onto another domain', 'aria-label': 'Drag ' + (c.title || 'channel'),
    ondragstart: e => { dragKey = keyOf(c); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', keyOf(c)); } catch (_) { } card.classList.add('ch-dragging'); },
    ondragend: () => { dragKey = null; card.classList.remove('ch-dragging'); document.querySelectorAll('.ch-dragover,.ch-zoneover').forEach(x => x.classList.remove('ch-dragover', 'ch-zoneover')); } }, '⠿');
  const gear = h('button', { class: 'linkbtn ch-gear', type: 'button', title: 'Manage this channel', 'aria-label': 'Manage ' + (c.title || 'channel'), onclick: () => card.classList.toggle('ch-managing') }, '⚙');
  return [handle, gear];
}
function makeDrop(card, c, redraw) {
  card.addEventListener('dragover', e => { if (dragKey && dragKey !== keyOf(c)) { e.preventDefault(); card.classList.add('ch-dragover'); } });
  card.addEventListener('dragleave', () => card.classList.remove('ch-dragover'));
  card.addEventListener('drop', e => { if (!dragKey) return; e.preventDefault(); e.stopPropagation(); card.classList.remove('ch-dragover'); if (dragKey !== keyOf(c)) { moveChannel(dragKey, keyOf(c), c.cat); redraw(); } });
}
function makeZoneDrop(zone, catId, redraw) {
  zone.addEventListener('dragover', e => { if (dragKey) { e.preventDefault(); zone.classList.add('ch-zoneover'); } });
  zone.addEventListener('dragleave', e => { if (e.target === zone) zone.classList.remove('ch-zoneover'); });
  zone.addEventListener('drop', e => { if (!dragKey) return; e.preventDefault(); zone.classList.remove('ch-zoneover'); moveChannel(dragKey, null, catId); redraw(); });
}

// ---- small shared bits
function badgeChips(c) { return (c.badges && c.badges.length) ? h('span', { class: 'ch-badges' }, ...c.badges.map(b => h('span', { class: 'ch-tag ch-tag-' + b }, badgeName(b)))) : null; }
function adminPanel(c, canManage, redraw) {
  if (!canManage) return null;
  return h('div', { class: 'ch-admin' },
    h('label', { class: 'ch-admin-f' }, h('span', {}, 'Domain'),
      h('select', { 'aria-label': 'Domain', onchange: e => { setCat(c, e.target.value); redraw(); } }, ...CATEGORIES.map(x => h('option', { value: x.id, selected: x.id === c.cat ? true : false }, x.name)))),
    h('div', { class: 'ch-admin-f' }, h('span', {}, 'Badges'),
      h('div', { class: 'ch-badgepick' }, ...BADGES.map(b => h('label', { class: 'ch-badgepick-i' },
        h('input', { type: 'checkbox', checked: (c.badges || []).includes(b.id) ? true : false, onchange: () => { toggleBadge(c, b.id); redraw(); } }), b.name)))),
    h('div', { class: 'ch-admin-row' },
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { moveWithinGroup(c, -1); redraw(); } }, '↑ Up'),
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { moveWithinGroup(c, 1); redraw(); } }, '↓ Down'),
      h('span', { class: 'ch-grow' }),
      h('button', { class: 'linkbtn danger', type: 'button', onclick: e => { const card = e.target.closest('.ch-card'); if (card) card.classList.add('ch-removing'); setTimeout(() => { removeChannel(c); redraw(); }, 180); } }, 'Remove')));
}

// A domain section: Spotify/Evidara tiles in a horizontal rail, then the YouTube list. The whole section is a drop
// zone so a dragged channel can be moved into this domain.
function categorySection(cat, items, canManage, redraw) {
  const tiles = items.filter(c => c.type !== 'youtube'), yts = items.filter(c => c.type === 'youtube');
  const mk = (c, i) => { const el = channelCard(c, canManage, redraw); el.style.setProperty('--i', i % 8); return el; };   // stagger the entrance
  const parts = [];
  if (tiles.length) parts.push(h('div', { class: 'ch-rail ch-sp-rail' }, ...tiles.map(mk)));
  if (yts.length) parts.push(h('div', { class: 'ch-list' }, ...yts.map(mk)));
  const zone = h('div', { class: 'ch-cat', dataset: { cat: cat.id } },
    h('div', { class: 'ch-cathead' }, h('h3', {}, cat.name), h('span', { class: 'meta' }, `${items.length} channel${items.length === 1 ? '' : 's'}`)),
    ...(parts.length ? parts : [h('div', { class: 'ch-empty meta' }, canManage ? 'Empty — add a channel to this domain, or drag one here.' : '')]));
  if (canManage) makeZoneDrop(zone, cat.id, redraw);
  return zone;
}

export function channelsSection() {
  const canManage = !online() || !!(user() && (user().owner || user().admin));
  canPush = canManage;
  const wrap = h('div', {});
  const cats = h('div', { class: 'ch-cats ch-animate' });
  const draw = () => {
    const chans = getChannels();
    const shown = canManage ? CATEGORIES : CATEGORIES.filter(cat => chans.some(c => c.cat === cat.id));
    const kids = shown.map(cat => categorySection(cat, chans.filter(c => c.cat === cat.id), canManage, draw));
    cats.replaceChildren(...(kids.length ? kids : [h('div', { class: 'meta' }, 'No channels yet — add a Spotify show or YouTube channel above.')]));
    cats.querySelectorAll('.ch-rail').forEach(enableSwipe);   // drag-to-swipe the tile rails (mouse; touch scrolls natively)
  };
  const input = h('input', { type: 'text', placeholder: 'Paste a Spotify show or YouTube channel / @handle / video link', 'aria-label': 'Channel link', style: 'flex:1;min-width:200px' });
  const catSel = h('select', { class: 'ch-addcat', 'aria-label': 'Domain for the new channel', title: 'Domain for the new channel' }, ...CATEGORIES.map(x => h('option', { value: x.id }, x.name)));
  const add = async () => {
    const v = input.value.trim(); if (!v) return;
    const sp = parseSpotify(v);
    if (sp) { const l = getChannels(); if (l.some(x => x.type === sp.type && x.id === sp.id)) { toast('Already added.'); return; } l.unshift({ ...sp, title: '', cat: catSel.value, badges: [] }); setChannels(l); input.value = ''; draw(); toast('Spotify added to ' + catName(catSel.value) + '.'); return; }
    if (isYouTube(v)) {
      if (!online()) { toast('YouTube channels need the Evidara server connected. Spotify shows work offline.'); return; }
      input.disabled = true;
      try {
        const r = await api('/media/ytresolve?url=' + encodeURIComponent(v));
        if (!r || r.error || !r.channelId) { toast((r && r.error) || 'Could not find that YouTube channel.'); return; }
        const l = getChannels(); if (l.some(x => x.type === 'youtube' && x.id === r.channelId)) { toast('Already added.'); return; }
        l.unshift({ type: 'youtube', id: r.channelId, title: r.title || '', cat: catSel.value, badges: [] }); setChannels(l); input.value = ''; draw(); toast('YouTube channel added to ' + catName(catSel.value) + '.');
      } catch (e) { toast('Could not reach the server: ' + e.message); }
      finally { input.disabled = false; }
      return;
    }
    toast('Paste a Spotify show link, or a YouTube channel / @handle / video link.');
  };
  const addEvidara = () => { const l = getChannels(); if (l.some(x => x.type === 'evidara' && x.id === 'daily')) { toast('The Evidara podcast is already in your channels.'); return; } l.unshift({ type: 'evidara', id: 'daily', title: 'Daily Evidence', cat: catSel.value, badges: ['unique'] }); setChannels(l); draw(); toast('Evidara podcast added to ' + catName(catSel.value) + '.'); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  shareEl = canManage ? h('span', { class: 'ch-share' }) : null;
  shareMode = online() ? 'checking' : 'local';
  if (shareEl) renderShare();
  wrap.append(h('section', { class: 'podrow ch-section' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Channels'), h('span', { class: 'meta' }, 'Spotify shows, YouTube channels & the Evidara podcast — by domain, playable here')),
    canManage
      ? h('div', { class: 'row ch-add' }, input, catSel, h('button', { class: 'btn small', type: 'button', onclick: add }, '+ Add channel'), h('button', { class: 'btn small ghost', type: 'button', onclick: addEvidara }, '+ Evidara podcast'), shareEl)
      : h('p', { class: 'meta' }, 'Curated by the Evidara team.'),
    cats));
  draw();
  // Pull the shared curated list (admin's server-saved domains/order/badges) and repaint; then stop the entrance
  // animation so later edits don't re-animate the whole grid.
  loadRemote().then(changed => { if (changed) draw(); });
  setTimeout(() => cats.classList.remove('ch-animate'), 1400);
  return wrap;
}

// Mouse drag-to-swipe for the horizontal tile rails (touch devices scroll natively). Ignores drags that start on an
// iframe, link, button, input, select or the drag handle, so those keep working; adds light momentum on release.
function enableSwipe(rail) {
  if (rail.__swipe) return; rail.__swipe = true;
  let down = false, sx = 0, sl = 0, moved = false, vx = 0, lx = 0, lt = 0, raf = 0;
  rail.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    if (e.target.closest('iframe, a, button, input, select, textarea, .ch-drag')) return;
    down = true; moved = false; sx = e.clientX; sl = rail.scrollLeft; lx = e.clientX; lt = performance.now(); vx = 0; cancelAnimationFrame(raf);
  });
  rail.addEventListener('pointermove', e => {
    if (!down) return; const dx = e.clientX - sx;
    if (Math.abs(dx) > 4) { moved = true; rail.classList.add('ch-grabbing'); }
    rail.scrollLeft = sl - dx;
    const t = performance.now(); if (t > lt) { vx = (e.clientX - lx) / (t - lt); lx = e.clientX; lt = t; }
  });
  const end = () => {
    if (!down) return; down = false; rail.classList.remove('ch-grabbing');
    let v = vx * 16; const step = () => { if (Math.abs(v) < 0.5) return; rail.scrollLeft -= v; v *= 0.92; raf = requestAnimationFrame(step); };
    if (Math.abs(v) > 1) step();
  };
  rail.addEventListener('pointerup', end); rail.addEventListener('pointercancel', end); rail.addEventListener('pointerleave', end);
  rail.addEventListener('click', e => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
}

function channelCard(c, canManage, redraw) {
  if (c.type === 'spotify') return spotifyCard(c, canManage, redraw);
  if (c.type === 'evidara') return evidaraCard(c, canManage, redraw);
  return youtubeCard(c, canManage, redraw);
}

function spotifyCard(c, canManage, redraw) {
  const path = (c.kind === 'episode' ? 'episode' : c.kind === 'playlist' ? 'playlist' : 'show') + '/' + c.id;
  const card = h('div', { class: 'ch-card ch-spotify' });
  card.append(
    h('div', { class: 'ch-head' }, ...headCtrls(c, canManage, redraw, card), h('span', { class: 'ch-badge sp' }, 'Spotify'), badgeChips(c), h('span', { class: 'ch-grow' }),
      h('a', { class: 'meta', href: 'https://open.spotify.com/' + path, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗')),
    h('iframe', { class: 'spotify-embed', src: `https://open.spotify.com/embed/${path}?utm_source=evidara`, width: '100%', height: c.kind === 'episode' ? '232' : '352', frameborder: '0', loading: 'lazy', title: 'Spotify player', allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true, style: 'border:0;border-radius:14px;display:block' }),
    adminPanel(c, canManage, redraw));
  if (canManage) makeDrop(card, c, redraw);
  return card;
}

// Evidara's own podcast, styled as a tile. Plays the Daily Evidence hero on this page; when the server is connected
// it also lists the newest member/admin episodes published to Evidara (opened in the post viewer).
function evidaraCard(c, canManage, redraw) {
  const card = h('div', { class: 'ch-card ch-evidara' });
  const openHero = () => { const hero = document.querySelector('.podhero'); if (hero) hero.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const eps = h('div', { class: 'ev-eps' });
  card.append(
    h('div', { class: 'ch-head' }, ...headCtrls(c, canManage, redraw, card), h('span', { class: 'ch-badge ev' }, 'Evidara'), badgeChips(c), h('span', { class: 'ch-grow' })),
    h('div', { class: 'ev-tile' },
      h('div', { class: 'cover md ev-cover' }, bloomSVG(), h('span', { class: 'cover-tag' }, '🎧'),
        h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Open the Daily Evidence player', onclick: openHero }, icon('play', 22))),
      h('div', { class: 'ev-meta' }, h('b', {}, 'Daily Evidence'),
        h('div', { class: 'meta' }, 'Today\'s open-access papers, read in the paper\'s own words — your custom format, on this page.'),
        h('button', { class: 'btn small', type: 'button', onclick: openHero }, '▶ Open player'))),
    eps, adminPanel(c, canManage, redraw));
  (async () => {
    try {
      if (!online()) return;
      const pods = ((await api('/mposts/feed?kind=podcast&limit=3')) || {}).posts || [];
      if (!pods.length) return;
      const { openPost } = await import('./profiledash.js');
      eps.replaceChildren(h('div', { class: 'meta ev-epshead' }, 'Latest on Evidara'),
        ...pods.map(p => h('button', { class: 'ev-ep', type: 'button', onclick: () => openPost(p.id) }, icon('play', 14), h('span', {}, (p.caption || 'Podcast').slice(0, 54)))));
    } catch (_) { /* community episodes optional */ }
  })();
  if (canManage) makeDrop(card, c, redraw);
  return card;
}

function youtubeCard(c, canManage, redraw) {
  const card = h('div', { class: 'ch-card ch-youtube' });
  const scroll = h('div', { class: 'hscroll' });
  const vids = h('div', { class: 'ch-vids' }, h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading videos…'));
  // Filter the videos this channel's feed returned (its latest uploads). Whole-channel search needs a YouTube key.
  const filter = h('input', { type: 'search', class: 'ch-filter', placeholder: 'Filter videos…', 'aria-label': 'Filter ' + (c.title || 'channel') + ' videos', title: "Filters this channel's latest videos", disabled: true });
  const count = h('span', { class: 'meta ch-count' });
  let all = [];
  const render = () => {
    const q = filter.value.trim().toLowerCase();
    const sub = q ? all.filter(v => (v.title || '').toLowerCase().includes(q)) : all;
    count.textContent = q ? `${sub.length}/${all.length}` : `${all.length}`;
    scroll.replaceChildren(...(sub.length ? sub.map(videoTile) : [h('div', { class: 'meta', style: 'padding:14px 2px' }, `No videos match “${filter.value.trim()}”.`)]));
  };
  filter.addEventListener('input', render);
  card.append(h('div', { class: 'ch-head' }, ...headCtrls(c, canManage, redraw, card), h('span', { class: 'ch-badge yt' }, 'YouTube'), h('b', { class: 'ch-title' }, c.title || 'Channel'), badgeChips(c), h('span', { class: 'ch-grow' }), filter, count,
    h('a', { class: 'meta', href: 'https://www.youtube.com/channel/' + c.id, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗')), vids, adminPanel(c, canManage, redraw));
  if (canManage) makeDrop(card, c, redraw);
  (async () => {
    if (!online()) { vids.replaceChildren(h('div', { class: 'meta' }, 'Connect the Evidara server to list this channel\'s videos. ', h('a', { href: 'https://www.youtube.com/channel/' + c.id, target: '_blank', rel: 'noopener noreferrer' }, 'Open on YouTube ↗'))); return; }
    try {
      const r = await api('/media/ytfeed?channel=' + encodeURIComponent(c.id) + '&max=15');
      all = (r && r.items) || [];
      if (!all.length) { vids.replaceChildren(h('div', { class: 'meta' }, (r && r.error) || 'No recent videos found for this channel.')); return; }
      filter.disabled = false;
      vids.replaceChildren(scroll);
      render();
    } catch (e) { vids.replaceChildren(h('div', { class: 'meta' }, 'Could not load videos: ' + e.message)); }
  })();
  return card;
}

function videoTile(v) {
  const tile = h('div', { class: 'ep ch-vid' });
  const play = () => tile.replaceChildren(h('iframe', { class: 'yt-embed', src: v.embed + '?rel=0&autoplay=1', width: '100%', height: '170', frameborder: '0', loading: 'lazy', title: v.title, allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen', allowfullscreen: true, style: 'border:0;border-radius:12px;display:block' }));
  tile.append(
    h('div', { class: 'cover md', style: 'position:relative' }, v.thumb ? h('img', { src: v.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', style: 'width:100%;height:100%;object-fit:cover;border-radius:12px' }) : null,
      h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Play ' + (v.title || 'video'), onclick: play }, icon('play', 22))),
    h('a', { class: 'ep-title', href: v.url, target: '_blank', rel: 'noopener noreferrer' }, v.title || 'Untitled'),
    h('div', { class: 'meta' }, v.attribution || 'YouTube'));
  return tile;
}
