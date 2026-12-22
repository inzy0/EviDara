// Owner-managed media channels on the Podcasts page. Paste a Spotify show or a YouTube channel / @handle / video
// link and it is pulled in and listed, playable here: Spotify shows via Spotify's own embed player (every episode),
// YouTube channels via the keyless worker feed (youtube-nocookie playback). Embed + link only — nothing downloaded
// or re-hosted. Add/remove is owner/admin only (or on a static, backend-less load — the owner's own device).
import { h, store, toast } from './util.js';
import { icon } from './icons.js';
import { online, user, api } from './backend.js';

const KEY = 'podChannels';
// Default channels, seeded so the section is never empty. Each is removable, and more can be added. The YouTube
// ids were resolved from each channel's own page and verified against its feed (free medical-education channels).
const SEED = [
  { type: 'spotify', kind: 'show', id: '033daz9Cubx62F0sLj51tb', title: '' },
  { type: 'youtube', id: 'UCNI0qOojpkhsUtaQ4_2NUhQ', title: 'Osmosis from Elsevier' },
  { type: 'youtube', id: 'UC6QYFutt9cluQ3uSM963_KQ', title: 'Ninja Nerd' },
  { type: 'youtube', id: 'UCesNt4_Z-Pm41RzpAClfVcg', title: 'Armando Hasudungan' },
  { type: 'youtube', id: 'UCgBg0aacyJnw4qUnb1FlfEQ', title: 'Institute of Human Anatomy' },
  { type: 'youtube', id: 'UCwZEjeak8ychtv2Unng5W2A', title: 'Zero To Finals' },
  { type: 'youtube', id: 'UCkjnrEHQ8bQQmlfNdAQC_5w', title: 'Geeky Medics' },
  { type: 'youtube', id: 'UCPHpx55tgrbm8FrYYCflAHw', title: 'Dr. Najeeb Lectures' },
];
const getChannels = () => { const c = store.get(KEY, null); return Array.isArray(c) ? c : SEED.slice(); };
const setChannels = l => store.set(KEY, l);

function parseSpotify(u) { const m = u.match(/open\.spotify\.com\/(show|episode|playlist)\/([A-Za-z0-9]+)/); return m ? { type: 'spotify', kind: m[1], id: m[2] } : null; }
function isYouTube(u) { return /youtube\.com|youtu\.be/.test(u) || /^@[\w.\-]+$/.test(u) || /^UC[\w-]{20,24}$/.test(u); }

// A platform group: all of one provider's channels together, under their own badge. Spotify shows sit in a
// horizontal rail of fixed-width tiles (fit and aligned, scroll sideways); YouTube channels stack, each with its
// own horizontal rail of videos.
function platformGroup(label, cls, items, canManage, redraw) {
  const noun = cls === 'sp' ? 'show' : 'channel';
  const body = cls === 'sp'
    ? h('div', { class: 'ch-rail ch-sp-rail' }, ...items.map(c => channelCard(c, canManage, redraw)))
    : h('div', { class: 'ch-list' }, ...items.map(c => channelCard(c, canManage, redraw)));
  return h('div', { class: 'ch-group ch-group-' + cls },
    h('div', { class: 'ch-grouphead' }, h('span', { class: 'ch-badge ' + cls }, label),
      h('span', { class: 'meta' }, `${items.length} ${noun}${items.length === 1 ? '' : 's'}`)),
    body);
}

export function channelsSection() {
  const canManage = !online() || !!(user() && (user().owner || user().admin));
  const wrap = h('div', {});
  const groups = h('div', { class: 'ch-groups' });
  const draw = () => {
    const chans = getChannels();
    const sp = chans.filter(c => c.type === 'spotify'), yt = chans.filter(c => c.type === 'youtube');
    const kids = [];
    if (sp.length) kids.push(platformGroup('Spotify', 'sp', sp, canManage, draw));
    if (yt.length) kids.push(platformGroup('YouTube', 'yt', yt, canManage, draw));
    groups.replaceChildren(...(kids.length ? kids : [h('div', { class: 'meta' }, 'No channels yet — add a Spotify show or YouTube channel above.')]));
  };
  const input = h('input', { type: 'text', placeholder: 'Paste a Spotify show or YouTube channel / @handle / video link', 'aria-label': 'Channel link', style: 'flex:1;min-width:220px' });
  const add = async () => {
    const v = input.value.trim(); if (!v) return;
    const sp = parseSpotify(v);
    if (sp) { const l = getChannels(); if (l.some(x => x.type === sp.type && x.id === sp.id)) { toast('Already added.'); return; } l.unshift({ ...sp, title: '' }); setChannels(l); input.value = ''; draw(); toast('Spotify added.'); return; }
    if (isYouTube(v)) {
      if (!online()) { toast('YouTube channels need the Evidara server connected. Spotify shows work offline.'); return; }
      input.disabled = true;
      try {
        const r = await api('/media/ytresolve?url=' + encodeURIComponent(v));
        if (!r || r.error || !r.channelId) { toast((r && r.error) || 'Could not find that YouTube channel.'); return; }
        const l = getChannels(); if (l.some(x => x.type === 'youtube' && x.id === r.channelId)) { toast('Already added.'); return; }
        l.unshift({ type: 'youtube', id: r.channelId, title: r.title || '' }); setChannels(l); input.value = ''; draw(); toast('YouTube channel added.');
      } catch (e) { toast('Could not reach the server: ' + e.message); }
      finally { input.disabled = false; }
      return;
    }
    toast('Paste a Spotify show link, or a YouTube channel / @handle / video link.');
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  wrap.append(h('section', { class: 'podrow ch-section' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Channels'), h('span', { class: 'meta' }, 'Spotify shows & YouTube channels — playable here')),
    canManage ? h('div', { class: 'row ch-add' }, input, h('button', { class: 'btn small', type: 'button', onclick: add }, '+ Add channel')) : h('p', { class: 'meta' }, 'Curated by the Evidara team.'),
    groups));
  draw();
  return wrap;
}

function channelCard(c, canManage, redraw) {
  const remove = () => { setChannels(getChannels().filter(x => !(x.type === c.type && x.id === c.id))); redraw(); };
  if (c.type === 'spotify') {
    const path = (c.kind === 'episode' ? 'episode' : c.kind === 'playlist' ? 'playlist' : 'show') + '/' + c.id;
    return h('div', { class: 'ch-card ch-spotify' },
      h('div', { class: 'ch-head' }, h('span', { class: 'ch-badge sp' }, 'Spotify'), h('span', { class: 'ch-grow' }),
        h('a', { class: 'meta', href: 'https://open.spotify.com/' + path, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗'),
        canManage ? h('button', { class: 'linkbtn danger', type: 'button', onclick: remove }, 'Remove') : null),
      h('iframe', { class: 'spotify-embed', src: `https://open.spotify.com/embed/${path}?utm_source=evidara`, width: '100%', height: c.kind === 'episode' ? '232' : '352', frameborder: '0', loading: 'lazy', title: 'Spotify player', allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true, style: 'border:0;border-radius:14px;display:block' }));
  }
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
  card.append(h('div', { class: 'ch-head' }, h('span', { class: 'ch-badge yt' }, 'YouTube'), h('b', { class: 'ch-title' }, c.title || 'Channel'), h('span', { class: 'ch-grow' }), filter, count,
    h('a', { class: 'meta', href: 'https://www.youtube.com/channel/' + c.id, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗'),
    canManage ? h('button', { class: 'linkbtn danger', type: 'button', onclick: remove }, 'Remove') : null), vids);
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
