// Owner-managed media channels on the Podcasts page. Paste a Spotify show/playlist/episode or a YouTube channel /
// @handle / video link and it is pulled in and listed, playable here: Spotify via Spotify's own embed player, YouTube
// channels via the keyless worker feed (youtube-nocookie playback), plus an Evidara channel for the site's own Daily
// Evidence podcast. Embed + link only — nothing downloaded or re-hosted. Channels are grouped into divisions that the
// admin fully controls: the four seeded divisions (Sports, Physiotherapy, Healthcare, More) can be renamed, reordered
// and removed, and new divisions can be added — so Spotify shows can be split into any domains the owner wants. Each
// channel carries admin-set badges (Recommended, Essentials, Unique, New). The admin (owner/admin, or the owner's own
// device on a static load) can add, remove, re-badge, re-order and drag a channel between divisions, and manage the
// divisions themselves; everyone else sees the curated result. The whole curation (channels + divisions) is shared via
// the worker (GET /media/channels public, PUT admin-only); localStorage mirrors it for offline + instant paint.
import { h, store, toast } from './util.js';
import { icon } from './icons.js';
import { online, user, api } from './backend.js';
import { bloomSVG } from './core.js';
import { playSpotify, oembed, showMeta } from './spotify_player.js';
import { openEpisodes, playLatest, podcastInfo } from './podcast_episodes.js';

const KEY = 'podChannels';
const CKEY = 'podCats';
// Divisions seeded so the page is never empty. 'general' is the permanent fallback (never removed); the rest are fully
// editable. Admin can rename, reorder, remove and add divisions — see the Divisions manager.
const DEFAULT_CATS = [
  { id: 'sports', name: 'Sports & performance' },
  { id: 'physio', name: 'Physiotherapy & rehab' },
  { id: 'healthcare', name: 'Healthcare & medicine' },
  { id: 'general', name: 'More channels' },
];
const FALLBACK = 'general';
const slugify = s => (String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || ('d' + Math.random().toString(36).slice(2, 7)));
// Divisions persist alongside the channels; always guarantee the fallback division exists.
const getCats = () => {
  let c = store.get(CKEY, null);
  if (!Array.isArray(c) || !c.length) c = DEFAULT_CATS.slice();
  c = c.filter(x => x && x.id).map(x => ({ id: String(x.id).slice(0, 24), name: String(x.name || x.id).slice(0, 40) }));
  if (!c.some(x => x.id === FALLBACK)) c.push({ id: FALLBACK, name: 'More channels' });
  return c;
};
const catIds = () => getCats().map(c => c.id);
const catName = id => (getCats().find(c => c.id === id) || { name: id }).name;
// Admin-only badges. Colours live in css (.ch-tag-<id>).
const BADGES = [
  { id: 'recommended', name: 'Recommended' },
  { id: 'essentials', name: 'Essentials' },
  { id: 'unique', name: 'Unique' },
  { id: 'new', name: 'New' },
];
const badgeName = id => (BADGES.find(b => b.id === id) || {}).name || id;

// Default channels, seeded so the section is never empty. Each is removable, and more can be added. The YouTube ids
// were resolved from each channel's own page and verified against its feed (free medical-education channels). The seed
// Spotify show (033daz9…) is the owner's own "PFS Networks : The Physio Edge" — a physiotherapy & rehabilitation show
// (space/microgravity rehab) — so it sits in the Physiotherapy & rehab division.
// The seed podcasts are reputable, evidence/education-focused shows; each `feed` is the show's own public RSS feed,
// resolved from Apple's directory and verified to return real episodes (played from source, nothing re-hosted). Images
// are Apple's public cover art. Remove or re-badge any from the admin panel.
const POD = (title, feed, image, cat, badges = []) => ({ type: 'podcast', id: feed, feed, title, image, source: 'apple', cat, badges });
const SEED = [
  { type: 'evidara', id: 'daily', title: 'Daily Evidence', cat: 'general', badges: ['unique'] },
  // Sports & performance
  POD('BJSM Podcast', 'https://feed.podbean.com/bjsmbmj/feed.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts112/v4/cd/91/2f/cd912f15-062e-83f0-b537-c2231aec1333/mza_5210872038498185007.jpg/600x600bb.jpg', 'sports', ['recommended']),
  POD('Pacey Performance Podcast', 'https://feed.podbean.com/paceyperformancepodcast/feed.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts115/v4/c4/21/2f/c4212fa2-853a-3a98-927d-ebe04dc03715/mza_6282234358656511154.jpg/600x600bb.jpg', 'sports', ['essentials']),
  POD('Sigma Nutrition Radio', 'https://rss.libsyn.com/shows/53224/destinations/192888.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/7d/ed/21/7ded21c8-f97e-982f-dcae-cff69d126da2/mza_7834073134319015021.png/600x600bb.jpg', 'sports', []),
  POD('Perform with Dr. Andy Galpin', 'https://feeds.megaphone.fm/perform', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/fa/8e/0c/fa8e0c81-040f-a523-719c-0c9893b2083e/mza_9959941207293586544.jpeg/600x600bb.jpg', 'sports', ['recommended']),
  POD('Iron Culture presented by MASS', 'https://rss.libsyn.com/shows/161750/destinations/1065920.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/96/06/c7/9606c73b-0757-f035-3dd2-415206362971/mza_15088277259888836892.png/600x600bb.jpg', 'sports', []),
  POD('Just Fly Performance Podcast', 'https://feeds.podcastmirror.com/just-fly-performance', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts116/v4/bf/31/2a/bf312a79-6f03-6b36-101c-b39a3624ae7b/mza_17594812248167925708.jpeg/600x600bb.jpg', 'sports', []),
  // Physiotherapy & rehab
  { type: 'spotify', kind: 'show', id: '033daz9Cubx62F0sLj51tb', title: 'PFS Networks : The Physio Edge', cat: 'physio', badges: ['new'] },
  POD('JOSPT Insights', 'https://feeds.resonaterecordings.com/jospt', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts115/v4/8f/4e/d6/8f4ed62c-1738-5d7c-4706-d83b4bce1d03/mza_9917775407812767881.png/600x600bb.jpg', 'physio', ['essentials']),
  POD('Physio Edge podcast with David Pope', 'https://rss.libsyn.com/shows/32718/destinations/72110.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts113/v4/1c/5d/3e/1c5d3ed9-ee60-9014-1938-79d39b8950ca/mza_9310986860155658048.jpg/600x600bb.jpg', 'physio', ['recommended']),
  POD('The Physio Matters Podcast', 'https://anchor.fm/s/809cf38/podcast/rss', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts115/v4/c9/ba/1a/c9ba1a89-c4b9-c718-85ef-867d557b19b4/mza_13078924403146765983.jpg/600x600bb.jpg', 'physio', []),
  POD('The Ask Mike Reinold Show', 'https://rss.buzzsprout.com/1949381.rss', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/e2/7c/99/e27c9915-99d8-c739-de57-a1115a94973d/mza_5538844899027355042.jpg/600x600bb.jpg', 'physio', ['recommended']),
  POD('PT Pintcast - Physical Therapy', 'https://feeds.blubrry.com/feeds/ptpintcast.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts112/v4/9f/01/ca/9f01cad0-039e-455d-9a6b-8955c0419f8a/mza_16436116785843147382.jpg/600x600bb.jpg', 'physio', []),
  POD('Physio Network', 'https://rss.buzzsprout.com/1368397.rss', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/19/f4/ee/19f4eee1-e40e-9e82-abd3-a6436ef5f095/mza_3872197710825896893.jpg/600x600bb.jpg', 'physio', ['essentials']),
  // Healthcare & medicine
  POD('Medicine and Science from The BMJ', 'https://feed.podbean.com/thebmjpodcast/feed.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/cc/67/f9/cc67f99c-671a-2873-f66b-3521a65fcf8a/mza_1423856671720485380.jpg/600x600bb.jpg', 'healthcare', ['recommended']),
  POD('JAMA Clinical Reviews', 'https://rss.libsyn.com/shows/67329/destinations/274040.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts115/v4/79/b6/85/79b68546-564f-d6d9-93e6-d9574daaec0f/mza_10829031461214547384.png/600x600bb.jpg', 'healthcare', ['essentials']),
  POD('NEJM This Week', 'https://feeds.feedburner.com/nejm-this-week-audio-summaries', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts116/v4/97/4d/3d/974d3d41-a31f-0f5b-9a76-628009310cda/mza_7057191623385073970.jpg/600x600bb.jpg', 'healthcare', []),
  POD('The Lancet Voice', 'https://feed.podbean.com/lancetvoice/feed.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/85/9f/14/859f1498-2eb2-3b31-6089-2031ded5b02a/mza_10712083407189444506.jpg/600x600bb.jpg', 'healthcare', []),
  POD('The Curbsiders Internal Medicine Podcast', 'https://audioboom.com/channels/5034728.rss', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts124/v4/67/a3/c1/67a3c113-5d9f-a445-1b9b-80d0fd869d3b/mza_15213153371716337046.jpg/600x600bb.jpg', 'healthcare', []),
  POD('Core IM | Internal Medicine Podcast', 'https://feeds.redcircle.com/2c03e755-c428-4b8e-9150-95ef1ed2492b', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts211/v4/26/62/fe/2662feb4-1e48-c4f3-4658-aebc31b80f0e/mza_12417740052598745487.jpg/600x600bb.jpg', 'healthcare', ['recommended']),
  POD('Annals of Internal Medicine Podcast', 'https://media.acponline.org/feeds/annals.xml', 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts115/v4/0c/a3/86/0ca3869b-48cc-a186-0ab6-132f13f0d7c8/mza_954569224586082784.jpg/600x600bb.jpg', 'healthcare', []),
  // Medical-education video channels (YouTube ids resolved from each channel's own page)
  { type: 'youtube', id: 'UCNI0qOojpkhsUtaQ4_2NUhQ', title: 'Osmosis from Elsevier', cat: 'healthcare', badges: ['essentials'] },
  { type: 'youtube', id: 'UC6QYFutt9cluQ3uSM963_KQ', title: 'Ninja Nerd', cat: 'healthcare', badges: ['essentials'] },
  { type: 'youtube', id: 'UCesNt4_Z-Pm41RzpAClfVcg', title: 'Armando Hasudungan', cat: 'healthcare', badges: [] },
  { type: 'youtube', id: 'UCgBg0aacyJnw4qUnb1FlfEQ', title: 'Institute of Human Anatomy', cat: 'healthcare', badges: ['unique'] },
  { type: 'youtube', id: 'UCwZEjeak8ychtv2Unng5W2A', title: 'Zero To Finals', cat: 'healthcare', badges: ['recommended'] },
  { type: 'youtube', id: 'UCkjnrEHQ8bQQmlfNdAQC_5w', title: 'Geeky Medics', cat: 'healthcare', badges: [] },
  { type: 'youtube', id: 'UCPHpx55tgrbm8FrYYCflAHw', title: 'Dr. Najeeb Lectures', cat: 'healthcare', badges: ['recommended'] },
];
// Back-compat: fill division/badges on any channel stored before these existed; snap unknown divisions to the fallback.
const norm = c => ({ ...c, cat: catIds().includes(c.cat) ? c.cat : FALLBACK, badges: Array.isArray(c.badges) ? c.badges.filter(b => BADGES.some(x => x.id === b)) : [] });
const getChannels = () => { const c = store.get(KEY, null); return (Array.isArray(c) ? c : SEED).map(norm); };

// Shared curation: the admin's channels AND divisions live on the worker (GET /media/channels is public; PUT is
// admin-only), so every visitor sees the same curated domains/order/badges. localStorage mirrors it for offline +
// instant paint, and is the fallback when the server (or this route) isn't reachable yet — nothing breaks before the
// worker is redeployed.
let canPush = false;
// 'checking' | 'shared' (worker route live → saved for all visitors) | 'local' (fallback → this browser only).
let shareMode = 'checking', shareEl = null;
const persist = () => { if (canPush && online()) pushRemote(); };
const setChannels = l => { store.set(KEY, l); persist(); };
const setCats = l => { store.set(CKEY, l); persist(); };
async function pushRemote() {
  try { await api('/media/channels', { method: 'PUT', body: { channels: getChannels(), categories: getCats() } }); shareMode = 'shared'; flashSaved(); }
  catch (e) { shareMode = 'local'; renderShare(); }   // kept locally; server optional / route not deployed yet
}
async function loadRemote() {
  if (!online()) { shareMode = 'local'; renderShare(); return { changed: false, hadData: false }; }
  try {
    const r = await api('/media/channels'); shareMode = 'shared'; renderShare(); let changed = false;
    const hadData = !!(r && Array.isArray(r.channels));
    if (r && Array.isArray(r.categories) && r.categories.length) { store.set(CKEY, r.categories); changed = true; }
    if (hadData) { store.set(KEY, r.channels); changed = true; }
    return { changed, hadData };
  }
  catch (e) { shareMode = 'local'; renderShare(); }   // route 404 / unreachable → fall back to local/SEED
  return { changed: false, hadData: false, err: true };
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
const gkey = c => (c.type === 'youtube' ? 'yt' : 'tile');   // render group within a division (tiles vs. the YouTube list)

function parseSpotify(u) { const m = u.match(/open\.spotify\.com\/(show|episode|playlist)\/([A-Za-z0-9]+)/); return m ? { type: 'spotify', kind: m[1], id: m[2] } : null; }
function isYouTube(u) { return /youtube\.com|youtu\.be/.test(u) || /^@[\w.\-]+$/.test(u) || /^UC[\w-]{20,24}$/.test(u); }
const appleId = u => (u.match(/(?:podcasts|itunes)\.apple\.com\/[^\s]*?\/id(\d{3,12})/i) || [])[1];
const looksFeed = u => /^https?:\/\//i.test(u) && (/\.(xml|rss)(\?|#|$)/i.test(u) || /\/(feed|rss)(\/|\?|#|$)/i.test(u) || /^https?:\/\/feeds?\./i.test(u));
const isUrl = u => /^https?:\/\//i.test(u);

// Browser-side keyless resolvers (iTunes sends CORS and isn't IP-throttled for a real visitor, unlike our worker).
async function itunesLookup(id) { try { const r = await fetch('https://itunes.apple.com/lookup?id=' + encodeURIComponent(id)); const j = await r.json(); return (j.results || [])[0] || null; } catch { return null; } }
async function itunesSearch(term) { try { const r = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ media: 'podcast', entity: 'podcast', limit: '1', term })); const j = await r.json(); return (j.results || [])[0] || null; } catch { return null; } }

// Turn any podcast input (Apple link, RSS feed URL, another app's share link, or a plain show name) into a generic
// podcast channel backed by its public RSS feed. Returns { channel } or { error }. KEYLESS throughout.
async function resolvePodcast(v) {
  const mk = (feed, title, image, source) => ({ channel: { type: 'podcast', id: feed, feed, title: title || '', image: image || '', source: source || 'rss' } });
  const aId = appleId(v);
  if (aId) { const r = await itunesLookup(aId); if (r && r.feedUrl) return mk(r.feedUrl, r.collectionName, r.artworkUrl600 || r.artworkUrl100, 'apple'); /* fall through to worker */ }
  if (looksFeed(v)) { const info = online() ? await podcastInfo(v).catch(() => null) : null; return mk(v, info && info.title, info && info.image, 'rss'); }
  if (isUrl(v)) {   // another podcast app / show page — let the worker scrape it for a feed (handles no-CORS pages)
    if (!online()) return { error: 'That link needs the Evidara server connected.' };
    try { const r = await api('/media/podresolve?url=' + encodeURIComponent(v)); if (r && r.feed) return mk(r.feed, r.title, r.image, r.source); return { error: (r && r.error) || 'Could not find a podcast feed on that link.' }; }
    catch (e) { return { error: 'Could not reach the server: ' + e.message }; }
  }
  // Plain text → treat as a show name and match it on Apple's directory.
  const r = await itunesSearch(v); if (r && r.feedUrl) return mk(r.feedUrl, r.collectionName, r.artworkUrl600 || r.artworkUrl100, 'apple');
  return { error: 'No podcast matched “' + v + '”. Paste an Apple Podcasts link or the show’s RSS feed URL.' };
}

// ---- mutations (all persist, then the caller redraws)
function removeChannel(c) { setChannels(getChannels().filter(x => keyOf(x) !== keyOf(c))); }
function setCat(c, cat) { const l = getChannels(); const i = l.findIndex(x => keyOf(x) === keyOf(c)); if (i >= 0) { l[i].cat = cat; setChannels(l); } }
function toggleBadge(c, bid) { const l = getChannels(); const i = l.findIndex(x => keyOf(x) === keyOf(c)); if (i < 0) return; const b = l[i].badges; const j = b.indexOf(bid); if (j >= 0) b.splice(j, 1); else b.push(bid); setChannels(l); }
function setFeed(c, url) { const l = getChannels(); const i = l.findIndex(x => keyOf(x) === keyOf(c)); if (i < 0) return; if (url) l[i].feed = url; else delete l[i].feed; c.feed = url || undefined; setChannels(l); }
function moveWithinGroup(c, dir) {   // up/down among same-division, same-render-group peers
  const l = getChannels(); const peers = l.filter(x => x.cat === c.cat && gkey(x) === gkey(c));
  const pi = peers.findIndex(x => keyOf(x) === keyOf(c)); const swap = peers[pi + dir]; if (!swap) return;
  const i1 = l.findIndex(x => keyOf(x) === keyOf(c)), i2 = l.findIndex(x => keyOf(x) === keyOf(swap));
  [l[i1], l[i2]] = [l[i2], l[i1]]; setChannels(l);
}
function moveChannel(dragK, beforeK, catId) {   // drag-drop: pull dragK out, set its division, insert before beforeK (or append)
  const l = getChannels(); const di = l.findIndex(c => keyOf(c) === dragK); if (di < 0) return;
  const [moved] = l.splice(di, 1); if (catId) moved.cat = catId;
  if (beforeK) { const bi = l.findIndex(c => keyOf(c) === beforeK); l.splice(bi < 0 ? l.length : bi, 0, moved); } else l.push(moved);
  setChannels(l);
}

// ---- division mutations
function addCat(name) {
  const l = getCats(); let id = slugify(name); while (l.some(c => c.id === id)) id += '-2';
  l.splice(l.length - 1, 0, { id, name: String(name).slice(0, 40) || id });   // keep the fallback 'More' last
  setCats(l); return id;
}
function renameCat(id, name) { const l = getCats(); const c = l.find(x => x.id === id); if (c) { c.name = String(name).slice(0, 40) || c.id; setCats(l); } }
function removeCat(id) {
  if (id === FALLBACK) return;
  const chans = getChannels(); let moved = false;
  chans.forEach(c => { if (c.cat === id) { c.cat = FALLBACK; moved = true; } });
  if (moved) store.set(KEY, chans);
  setChannels(getChannels());   // persist channels (reassigned)
  setCats(getCats().filter(c => c.id !== id));   // then drop the division (also persists)
}
function moveCat(id, dir) {
  const l = getCats(); const i = l.findIndex(c => c.id === id); const j = i + dir;
  if (i < 0 || j < 0 || j >= l.length) return;
  if (l[i].id === FALLBACK || l[j].id === FALLBACK) return;   // keep fallback pinned last
  [l[i], l[j]] = [l[j], l[i]]; setCats(l);
}

// ---- drag-and-drop wiring (handle is draggable; cards and empty division zones are drop targets)
let dragKey = null;
function headCtrls(c, canManage, redraw, card) {
  if (!canManage) return [];
  const handle = h('span', { class: 'ch-drag', draggable: 'true', title: 'Drag to reorder, or onto another division', 'aria-label': 'Drag ' + (c.title || 'channel'),
    ondragstart: e => { dragKey = keyOf(c); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', keyOf(c)); } catch (_) { } card.classList.add('ch-dragging'); },
    ondragend: () => { dragKey = null; card.classList.remove('ch-dragging'); document.querySelectorAll('.ch-dragover,.ch-zoneover').forEach(x => x.classList.remove('ch-dragover', 'ch-zoneover')); } }, '⠿');
  const gear = h('button', { class: 'linkbtn ch-gear', type: 'button', title: 'Manage this channel', 'aria-label': 'Manage ' + (c.title || 'channel'), onclick: () => card.classList.toggle('ch-managing') }, '⚙');
  // One subtle toolbar (fades in on card hover) instead of two loose glyphs crowding the header.
  return [h('span', { class: 'ch-ctrls' }, handle, gear)];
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
    h('label', { class: 'ch-admin-f' }, h('span', {}, 'Division'),
      h('select', { 'aria-label': 'Division', onchange: e => { setCat(c, e.target.value); redraw(); } }, ...getCats().map(x => h('option', { value: x.id, selected: x.id === c.cat ? true : false }, x.name)))),
    h('div', { class: 'ch-admin-f' }, h('span', {}, 'Badges'),
      h('div', { class: 'ch-badgepick' }, ...BADGES.map(b => h('label', { class: 'ch-badgepick-i' },
        h('input', { type: 'checkbox', checked: (c.badges || []).includes(b.id) ? true : false, onchange: () => { toggleBadge(c, b.id); redraw(); } }), b.name)))),
    // For a Spotify SHOW: optionally pin its podcast RSS feed so the in-site episode list uses the exact feed
    // (overrides the auto name-match). Paste the feed URL, or clear it to go back to auto-matching.
    (c.type === 'spotify' && (c.kind || 'show') === 'show')
      ? h('label', { class: 'ch-admin-f' }, h('span', {}, 'Episode feed'),
          h('input', { type: 'url', class: 'ch-feed', placeholder: 'Auto-matched — paste an RSS URL to pin', value: c.feed || '',
            title: 'Public podcast RSS feed for the in-site episode list (optional)',
            onchange: e => { const v = e.target.value.trim(); if (v && !/^https:\/\//i.test(v)) { toast('Feed URL must start with https://'); return; } setFeed(c, v); persist(); } }))
      : null,
    h('div', { class: 'ch-admin-row' },
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { moveWithinGroup(c, -1); redraw(); } }, '↑ Up'),
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { moveWithinGroup(c, 1); redraw(); } }, '↓ Down'),
      h('span', { class: 'ch-grow' }),
      h('button', { class: 'linkbtn danger', type: 'button', onclick: e => { const card = e.target.closest('.ch-card'); if (card) card.classList.add('ch-removing'); setTimeout(() => { removeChannel(c); redraw(); }, 180); } }, 'Remove')));
}

// A division section: Spotify/Evidara tiles in a horizontal rail (with scroll arrows), then the YouTube list. The whole
// section is a drop zone so a dragged channel can be moved into this division.
function categorySection(cat, items, canManage, redraw) {
  const tiles = items.filter(c => c.type !== 'youtube'), yts = items.filter(c => c.type === 'youtube');
  const mk = (c, i) => { const el = channelCard(c, canManage, redraw); el.style.setProperty('--i', i % 8); return el; };   // stagger the entrance
  const parts = [];
  if (tiles.length) { const rail = h('div', { class: 'ch-rail ch-sp-rail' }, ...tiles.map(mk)); parts.push(railScroller(rail)); }
  if (yts.length) parts.push(h('div', { class: 'ch-list' }, ...yts.map(mk)));
  const zone = h('div', { class: 'ch-cat', dataset: { cat: cat.id } },
    h('div', { class: 'ch-cathead' }, h('h3', {}, cat.name), h('span', { class: 'meta' }, `${items.length} channel${items.length === 1 ? '' : 's'}`)),
    ...(parts.length ? parts : [h('div', { class: 'ch-empty meta' }, canManage ? 'Empty — add a channel to this division, or drag one here.' : '')]));
  if (canManage) makeZoneDrop(zone, cat.id, redraw);
  return zone;
}

// ---- Divisions manager (admin only): add / rename / reorder / remove the Spotify (and all) divisions.
function divisionsManager(redraw) {
  const box = h('div', { class: 'ch-divmgr' });
  const draw = () => {
    const cats = getCats();
    const rows = cats.map((c, i) => {
      const name = h('input', { type: 'text', value: c.name, 'aria-label': 'Division name', class: 'ch-div-name',
        onchange: e => { renameCat(c.id, e.target.value.trim() || c.name); redraw(); } });
      const n = getChannels().filter(x => x.cat === c.id).length;
      const isFb = c.id === FALLBACK;
      return h('div', { class: 'ch-div-row' }, name, h('span', { class: 'meta ch-div-n' }, `${n}`),
        h('button', { class: 'linkbtn', type: 'button', title: 'Move up', disabled: i === 0 || isFb, onclick: () => { moveCat(c.id, -1); draw(); redraw(); } }, '↑'),
        h('button', { class: 'linkbtn', type: 'button', title: 'Move down', disabled: i >= cats.length - 2, onclick: () => { moveCat(c.id, 1); draw(); redraw(); } }, '↓'),
        isFb ? h('span', { class: 'meta ch-div-fb', title: 'The fallback division — always present' }, 'default')
          : h('button', { class: 'linkbtn danger', type: 'button', title: 'Remove (its channels move to “' + catName(FALLBACK) + '”)', onclick: () => { removeCat(c.id); draw(); redraw(); } }, '✕'));
    });
    const nameIn = h('input', { type: 'text', class: 'ch-div-add', placeholder: 'New division name (e.g. Nutrition, Cardiology, Running)', 'aria-label': 'New division name' });
    const addIt = () => { const v = nameIn.value.trim(); if (!v) return; addCat(v); nameIn.value = ''; draw(); redraw(); toast('Division “' + v + '” added.'); };
    nameIn.addEventListener('keydown', e => { if (e.key === 'Enter') addIt(); });
    box.replaceChildren(
      h('div', { class: 'ch-div-head' }, h('b', {}, 'Divisions'), h('span', { class: 'meta' }, 'Rename, reorder, remove, or add your own')),
      ...rows,
      h('div', { class: 'ch-div-addrow' }, nameIn, h('button', { class: 'btn small', type: 'button', onclick: addIt }, '+ Add division')));
  };
  draw();
  const details = h('details', { class: 'ch-divwrap' }, h('summary', {}, '⚙ Manage divisions'), box);
  return details;
}

export function channelsSection() {
  const canManage = !online() || !!(user() && (user().owner || user().admin));
  canPush = canManage;
  const wrap = h('div', {});
  const cats = h('div', { class: 'ch-cats ch-animate' });
  const toolbar = h('div', { class: 'ch-toolbar' });
  const draw = () => {
    const chans = getChannels();
    const all = getCats();
    const shown = canManage ? all : all.filter(cat => chans.some(c => c.cat === cat.id));
    const kids = shown.map(cat => categorySection(cat, chans.filter(c => c.cat === cat.id), canManage, draw));
    cats.replaceChildren(...(kids.length ? kids : [h('div', { class: 'meta' }, 'No channels yet — add a Spotify show or YouTube channel above.')]));
    if (canManage) { catSel.replaceChildren(...getCats().map(x => h('option', { value: x.id }, x.name))); toolbar.replaceChildren(divisionsManager(draw)); }
  };
  const input = h('input', { type: 'text', placeholder: 'Paste a Spotify / Apple Podcasts / RSS link, a YouTube channel, or a podcast name', 'aria-label': 'Channel link, podcast feed, or name', style: 'flex:1;min-width:200px' });
  const catSel = h('select', { class: 'ch-addcat', 'aria-label': 'Division for the new channel', title: 'Division for the new channel' }, ...getCats().map(x => h('option', { value: x.id }, x.name)));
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
    // Everything else → a generic podcast (Apple Podcasts link, an RSS feed URL, another app's share link, or a show
    // name). Resolved to its public RSS feed and played in-site like the Spotify shows.
    input.disabled = true; toast('Finding that podcast…');
    try {
      const res = await resolvePodcast(v);
      if (res.error) { toast(res.error); return; }
      const ch = res.channel;
      const l = getChannels(); if (l.some(x => x.type === 'podcast' && x.feed === ch.feed)) { toast('Already added.'); return; }
      l.unshift({ ...ch, cat: catSel.value, badges: [] }); setChannels(l); input.value = ''; draw();
      toast((ch.source === 'apple' ? 'Apple Podcast' : 'Podcast') + ' added to ' + catName(catSel.value) + '.');
    } catch (e) { toast('Could not add that: ' + (e.message || e)); }
    finally { input.disabled = false; }
  };
  const addEvidara = () => { const l = getChannels(); if (l.some(x => x.type === 'evidara' && x.id === 'daily')) { toast('The Evidara podcast is already in your channels.'); return; } l.unshift({ type: 'evidara', id: 'daily', title: 'Daily Evidence', cat: catSel.value, badges: ['unique'] }); setChannels(l); draw(); toast('Evidara podcast added to ' + catName(catSel.value) + '.'); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  shareEl = canManage ? h('span', { class: 'ch-share' }) : null;
  shareMode = online() ? 'checking' : 'local';
  if (shareEl) renderShare();
  wrap.append(h('section', { class: 'podrow ch-section' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Channels'), h('span', { class: 'meta' }, 'Spotify, Apple Podcasts & any RSS podcast, YouTube channels & the Evidara podcast — split into your own divisions, played here')),
    canManage
      ? h('div', { class: 'row ch-add' }, input, catSel, h('button', { class: 'btn small', type: 'button', onclick: add }, '+ Add channel'), h('button', { class: 'btn small ghost', type: 'button', onclick: addEvidara }, '+ Evidara podcast'), shareEl)
      : h('p', { class: 'meta' }, 'Curated by the Evidara team.'),
    toolbar,
    cats));
  draw();
  // Pull the shared curated list (admin's server-saved divisions/order/badges) and repaint; then stop the entrance
  // animation so later edits don't re-animate the whole grid. If the shared list is still empty but this is the admin,
  // seed it once from this device so the owner's current curation goes live for everyone without a manual edit.
  loadRemote().then(res => {
    if (res.changed) draw();
    else if (!res.err && canPush && online() && !res.hadData) pushRemote();
  });
  setTimeout(() => cats.classList.remove('ch-animate'), 1400);
  return wrap;
}

// ---- Horizontal rail scroller used by every podcast rail. Wraps a rail in a relative container with ‹ › arrow
// buttons (shown only when the rail overflows, and only on hover-capable pointers), translates a vertical mouse wheel
// into horizontal scroll while the rail can still move that way, and keeps the mouse drag-to-swipe. This fixes the
// "can't scroll" feel on rails whose tiles are Spotify/YouTube iframes (which otherwise swallow the drag) — the arrows
// always work. Touch devices scroll/swipe natively, so the arrows stay hidden there.
export function railScroller(rail) {
  rail.classList.add('ch-scroller');
  const prev = h('button', { class: 'ch-arrow prev', type: 'button', 'aria-label': 'Scroll left', tabindex: '-1' }, '‹');
  const next = h('button', { class: 'ch-arrow next', type: 'button', 'aria-label': 'Scroll right', tabindex: '-1' }, '›');
  const wrap = h('div', { class: 'ch-railwrap' }, prev, rail, next);
  const page = dir => rail.scrollBy({ left: dir * Math.max(240, Math.round(rail.clientWidth * 0.85)), behavior: 'smooth' });
  prev.addEventListener('click', () => page(-1));
  next.addEventListener('click', () => page(1));
  const upd = () => {
    const max = rail.scrollWidth - rail.clientWidth - 2;
    prev.classList.toggle('on', max > 0 && rail.scrollLeft > 2);
    next.classList.toggle('on', max > 0 && rail.scrollLeft < max);
  };
  rail.addEventListener('scroll', upd, { passive: true });
  rail.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    const dom = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!dom) return;
    const max = rail.scrollWidth - rail.clientWidth; if (max <= 0) return;
    const atStart = rail.scrollLeft <= 0, atEnd = rail.scrollLeft >= max - 1;
    if ((dom < 0 && atStart) || (dom > 0 && atEnd)) return;   // let the page scroll at the ends
    e.preventDefault(); rail.scrollLeft += dom;
  }, { passive: false });
  enableSwipe(rail);
  requestAnimationFrame(upd); setTimeout(upd, 300); setTimeout(upd, 1200);   // re-check after iframes/thumbs lay out
  if (window.ResizeObserver) { try { new ResizeObserver(upd).observe(rail); } catch (_) { } }
  return wrap;
}

// Mouse drag-to-swipe for the horizontal rails (touch devices scroll natively). Ignores drags that start on an iframe,
// link, button, input, select or the drag handle, so those keep working; adds light momentum on release.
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
  if (c.type === 'podcast') return podcastCard(c, canManage, redraw);
  if (c.type === 'evidara') return evidaraCard(c, canManage, redraw);
  return youtubeCard(c, canManage, redraw);
}

// Generic podcast poster (Apple Podcasts / any RSS feed / another app's share link — all backed by the public RSS
// feed). Same lightweight tile as a Spotify show, but it plays the episode's OWN audio in the docked HTML5 player:
// the big play button starts the latest episode, "Episodes" opens the full in-site list. Keyless, full length, no ads
// from us. Cover + title come from the stored feed metadata, or a cheap one-time probe when they're missing.
function podcastCard(c, canManage, redraw) {
  const srcName = c.source === 'apple' ? 'Apple' : 'Podcast';
  const card = h('div', { class: 'ch-card ch-podcast' });
  const bg = h('div', { class: 'sp-poster-bg' }, c.image ? h('img', { src: c.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', class: 'sp-poster-img' }) : bloomSVG());
  const art = h('div', { class: 'sp-poster-art' }, bg, h('span', { class: 'sp-poster-play' }, icon('play', 24)));
  const titleEl = h('b', { class: 'sp-poster-title' }, c.title || 'Podcast');
  const poster = h('button', { class: 'sp-poster', type: 'button', 'aria-label': 'Play the latest episode of ' + (c.title || 'this podcast'),
    onclick: () => playLatest(c.feed, c.title) },
    art, h('span', { class: 'sp-poster-meta' }, titleEl, h('span', { class: 'meta sp-poster-sub' }, 'Latest episode · plays here')));
  // Fill a missing cover/title once, when the card scrolls into view (cheap probe, worker-cached).
  if ((!c.image || !c.title) && online() && window.IntersectionObserver) {
    const io = new IntersectionObserver(ents => { ents.forEach(e => { if (e.isIntersecting) { io.disconnect(); podcastInfo(c.feed).then(info => { if (!info) return; if (info.image && !c.image) bg.replaceChildren(h('img', { src: info.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', class: 'sp-poster-img' })); if (info.title && !c.title) titleEl.textContent = info.title; }); } }); }, { rootMargin: '300px' });
    io.observe(card);
  }
  const epBtn = h('button', { class: 'ch-epbtn', type: 'button', title: 'Browse and play all episodes in Evidara',
    onclick: () => openEpisodes({ term: c.title || '', feed: c.feed, onPinFeed: canManage ? (url => { setFeed(c, url); persist(); }) : null }) },
    icon('headphones', 14), ' Episodes');
  card.append(
    h('div', { class: 'ch-head' }, ...headCtrls(c, canManage, redraw, card), h('span', { class: 'ch-badge pod' }, srcName), badgeChips(c), h('span', { class: 'ch-grow' }),
      epBtn,
      h('a', { class: 'ch-ext meta', href: c.feed, target: '_blank', rel: 'noopener noreferrer', title: 'Open the RSS feed' }, '↗')),
    poster,
    adminPanel(c, canManage, redraw));
  if (canManage) makeDrop(card, c, redraw);
  return card;
}

// Lightweight Spotify poster — cover art + title + a play button that loads the show/episode into the ONE docked
// mini-player (spotify_player.js), instead of a heavy per-card iframe. This keeps playback in-site, lets it keep
// playing while you browse, and renders the whole rail fast (one iframe total, not one per card). Cover + title are
// pulled lazily from Spotify's keyless oEmbed when the card scrolls into view; it degrades to a styled placeholder.
function spotifyCard(c, canManage, redraw) {
  const kind = c.kind === 'episode' ? 'episode' : c.kind === 'playlist' ? 'playlist' : c.kind === 'track' ? 'track' : 'show';
  const path = kind + '/' + c.id;
  const kindLabel = kind === 'episode' ? 'Episode' : kind === 'playlist' ? 'Playlist' : kind === 'track' ? 'Track' : 'Show';
  const card = h('div', { class: 'ch-card ch-spotify' });
  const bg = h('div', { class: 'sp-poster-bg' }, bloomSVG());
  const art = h('div', { class: 'sp-poster-art' }, bg, h('span', { class: 'sp-poster-play' }, icon('play', 24)));
  const titleEl = h('b', { class: 'sp-poster-title' }, c.title || ('Spotify ' + kindLabel));
  const poster = h('button', { class: 'sp-poster', type: 'button', 'aria-label': 'Play ' + (c.title || 'Spotify ' + kindLabel) + ' in the mini player',
    onclick: () => playSpotify({ kind, id: c.id, title: c.title || '' }) },
    art, h('span', { class: 'sp-poster-meta' }, titleEl, h('span', { class: 'meta sp-poster-sub' }, 'Play here · stays in Evidara')));
  // A SHOW gets its real name + cover from the worker (og:title); oEmbed would show the latest episode's title. Other
  // kinds (episode/playlist/track) keep oEmbed, whose title is correct for them.
  if (kind === 'show') loadShowMeta(card, bg, c.id, c.title, titleEl);
  else lazyArt(card, bg, kind, c.id, c.title, titleEl);
  // Shows: browse ALL episodes in-site (Spotify's embed only shows the latest). We match the show to its public RSS
  // feed and play each episode's own audio here — full length, no login, no ads from us. Episodes/playlists/tracks
  // don't have a show feed, so the button is shown only for shows.
  const epBtn = kind === 'show'
    ? h('button', { class: 'ch-epbtn', type: 'button', title: 'Browse and play all episodes in Evidara',
        onclick: () => openEpisodes({ term: (titleEl.textContent || c.title || '').trim(), sp: { kind, id: c.id }, feed: c.feed || '', onPinFeed: canManage ? (url => { setFeed(c, url); persist(); }) : null }) },
        icon('headphones', 14), ' Episodes')
    : null;
  card.append(
    h('div', { class: 'ch-head' }, ...headCtrls(c, canManage, redraw, card), h('span', { class: 'ch-badge sp' }, 'Spotify'), kind === 'show' ? null : h('span', { class: 'meta ch-kind' }, kindLabel), badgeChips(c), h('span', { class: 'ch-grow' }),
      epBtn,
      h('a', { class: 'ch-ext meta', href: 'https://open.spotify.com/' + path, target: '_blank', rel: 'noopener noreferrer', title: 'Open on Spotify' }, '↗')),
    poster,
    adminPanel(c, canManage, redraw));
  if (canManage) makeDrop(card, c, redraw);
  return card;
}

// For a SHOW: real name + cover from the worker's og:title reader (Spotify oEmbed returns the latest EPISODE's title,
// which would mislabel the card). Loads when near the viewport; falls back to oEmbed art if the backend can't answer.
function loadShowMeta(card, bg, id, adminTitle, titleEl) {
  let done = false;
  const go = async () => {
    if (done) return; done = true;
    const m = await showMeta(id);
    if (m) {
      if (m.image) bg.replaceChildren(h('img', { src: m.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', class: 'sp-poster-img' }));
      if (m.title && !adminTitle) titleEl.textContent = m.title;
      return;
    }
    oembed('show', id).then(j => { if (j && j.thumbnail_url) bg.replaceChildren(h('img', { src: j.thumbnail_url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', class: 'sp-poster-img' })); }).catch(() => {});
  };
  if (window.IntersectionObserver) {
    const io = new IntersectionObserver(ents => { ents.forEach(e => { if (e.isIntersecting) { io.disconnect(); go(); } }); }, { rootMargin: '300px' });
    io.observe(card);
  } else go();
}

// Pull the real cover + title from Spotify's keyless oEmbed when the poster is first near the viewport (so an off-screen
// rail costs nothing). Silent fallback (keeps the placeholder) if oEmbed is blocked by CORS or offline.
function lazyArt(card, bg, kind, id, adminTitle, titleEl) {
  let done = false;
  const go = () => {
    if (done) return; done = true;
    oembed(kind, id).then(j => {
      if (!j) return;
      if (j.thumbnail_url) bg.replaceChildren(h('img', { src: j.thumbnail_url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', class: 'sp-poster-img' }));
      if (j.title && !adminTitle) titleEl.textContent = j.title;
    }).catch(() => {});
  };
  if (window.IntersectionObserver) {
    const io = new IntersectionObserver((ents) => { ents.forEach(e => { if (e.isIntersecting) { io.disconnect(); go(); } }); }, { rootMargin: '300px' });
    io.observe(card);
  } else go();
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
      const pods = (((await api('/mposts/feed?kind=podcast&limit=3')) || {}).posts || []).filter(p => p.kind === 'podcast');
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
  card.append(h('div', { class: 'ch-head' }, ...headCtrls(c, canManage, redraw, card), h('span', { class: 'ch-badge yt' }, 'YouTube'), h('b', { class: 'ch-chtitle' }, c.title || 'Channel'), badgeChips(c), h('span', { class: 'ch-grow' }),
    h('a', { class: 'ch-ext meta', href: 'https://www.youtube.com/channel/' + c.id, target: '_blank', rel: 'noopener noreferrer', title: 'Open on YouTube' }, '↗')),
    h('div', { class: 'ch-ytbar' }, filter, count),
    vids, adminPanel(c, canManage, redraw));
  if (canManage) makeDrop(card, c, redraw);
  (async () => {
    if (!online()) { vids.replaceChildren(h('div', { class: 'meta' }, 'Connect the Evidara server to list this channel\'s videos. ', h('a', { href: 'https://www.youtube.com/channel/' + c.id, target: '_blank', rel: 'noopener noreferrer' }, 'Open on YouTube ↗'))); return; }
    try {
      const r = await api('/media/ytfeed?channel=' + encodeURIComponent(c.id) + '&max=15');
      all = (r && r.items) || [];
      if (!all.length) { vids.replaceChildren(h('div', { class: 'meta' }, (r && r.error) || 'No recent videos found for this channel.')); return; }
      filter.disabled = false;
      vids.replaceChildren(railScroller(scroll));   // the video strip gets the same arrows + wheel + swipe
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
