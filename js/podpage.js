// Podcasts: Spotify-style home for paper audio. One customisable format — the listener picks the sections, their order
// and the depth; episodes are today's open-access papers, read in the paper's own words. Members can post their own.
import { h, store } from './util.js';
import { icon } from './icons.js';
import { searchArticles, keyOf } from './api.js';
import { studyDesign, reuse } from './verify.js';
import { domainByCode } from './ids.js';
import * as Audio from './audio.js';
import * as Pod from './podcast.js';
import { profile, bloomSVG } from './core.js';
import { loadPosts } from './feed.js';
import { postEpisode } from './publish.js';

const view = document.getElementById('view');

// The listener's custom recipe (persists). parts is an ordered list so "order you want" is honoured by click order.
const DEFAULT_CUSTOM = { parts: ['background', 'results', 'conclusion'], length: 'normal' };
const getCustom = () => { const c = store.get('podCustom', null); return c && Array.isArray(c.parts) && c.parts.length ? { length: c.length || 'normal', parts: c.parts } : { parts: DEFAULT_CUSTOM.parts.slice(), length: 'normal' }; };
const setCustom = c => store.set('podCustom', c);

async function newPodcast() { const { createPost } = await import('./profiledash.js'); createPost(() => podcasts(), 'podcast'); }

// Featured show, streamed straight from Spotify's own embed player — every episode, playable here.
// No scraping and no key: Spotify serves and licenses the audio; we embed and link, nothing is re-hosted.
const SPOTIFY_SHOW = '033daz9Cubx62F0sLj51tb';
function featuredShow() {
  return h('section', { class: 'podrow pod-spotify' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Featured show'),
      h('a', { class: 'meta', href: `https://open.spotify.com/show/${SPOTIFY_SHOW}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Spotify ↗')),
    h('p', { class: 'meta' }, 'Streamed directly from Spotify — every episode, playable right here. Playback and licensing are handled by Spotify.'),
    h('iframe', { class: 'spotify-embed', src: `https://open.spotify.com/embed/show/${SPOTIFY_SHOW}?utm_source=evidara`,
      width: '100%', height: '480', frameborder: '0', loading: 'lazy', title: 'Spotify podcast player',
      allow: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture', allowfullscreen: true,
      style: 'border:0;border-radius:14px;display:block' }));
}

export async function podcasts() {
  const pr = profile(); const d = domainByCode(pr.domain);
  const rows = h('div', {});
  const queueBox = h('div', { class: 'rcard' });
  const drawQueue = () => {
    const s = Pod.state();
    queueBox.replaceChildren(h('div', { class: 'rhead' }, h('b', {}, 'Your queue'), h('span', { class: 'meta' }, `${s.queue.length} episode${s.queue.length === 1 ? '' : 's'}`)),
      ...(s.queue.length ? s.queue.map((e, i) => h('button', { class: 'qrow2' + (i === s.idx ? ' on' : ''), type: 'button', onclick: () => Pod.playAt(i) }, Pod.coverEl(e, 'cover xs'),
        h('span', {}, h('b', {}, e.formatName), h('br'), e.title))) : [h('div', { class: 'meta' }, 'Press play on any episode. It keeps playing while you browse.')]));
  };
  const off = Pod.onChange(() => { if (!document.body.contains(queueBox)) { off(); return; } drawQueue(); });
  drawQueue();

  // ---- Customiser: pick the sections (ordered by the order you tick them), and the depth. Voice/pace live in Voice.
  const customBox = h('div', { class: 'rcard' });
  const drawCustom = () => {
    const c = getCustom();
    const chip = ([key, label]) => {
      const i = c.parts.indexOf(key); const on = i >= 0;
      return h('button', { class: 'cust-chip' + (on ? ' on' : ''), type: 'button', 'aria-pressed': on,
        onclick: () => { const cur = getCustom(); const j = cur.parts.indexOf(key); if (j >= 0) cur.parts.splice(j, 1); else cur.parts.push(key); setCustom(cur); drawCustom(); } },
        on ? h('span', { class: 'cust-n' }, String(i + 1)) : null, label);
    };
    const depth = h('select', { 'aria-label': 'Depth',
      onchange: e => { const cur = getCustom(); cur.length = e.target.value; setCustom(cur); } },
      ...Object.entries(Audio.LENGTHS).map(([k, v]) => h('option', { value: k, selected: k === c.length }, v.name)));
    customBox.replaceChildren(
      h('div', { class: 'rhead' }, h('b', {}, 'Your format'), h('span', { class: 'meta' }, 'Customised')),
      h('p', { class: 'meta' }, 'Pick the sections and the order (the number shows where it plays), then the depth. Every episode below uses this.'),
      h('div', { class: 'cust-chips' }, ...Audio.CUSTOM_PARTS.map(chip)),
      h('label', { class: 'field' }, h('span', {}, 'Depth'), depth),
      h('div', { class: 'row', style: 'gap:8px;margin-top:6px' },
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { setCustom({ parts: DEFAULT_CUSTOM.parts.slice(), length: 'normal' }); drawCustom(); } }, 'Reset'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => Pod.voiceSheet && Pod.voiceSheet() }, 'Voice & pace')));
  };
  drawCustom();

  let papers = [];
  const playAll = async () => { const c = getCustom(); for (const [i, a] of papers.slice(0, 8).entries()) await Pod.enqueue(a, 'custom', { parts: c.parts, length: c.length, playNow: i === 0 }); };

  view.replaceChildren(h('div', { class: 'cols' },
    h('div', { class: 'center wide' },
      h('section', { class: 'podhero' }, h('div', { class: 'cover xl' }, bloomSVG(), h('span', { class: 'cover-tag' }, 'Daily')),
        h('div', {}, h('div', { class: 'meta' }, 'PODCAST'), h('h1', {}, 'Daily Evidence'),
          h('p', { class: 'meta' }, `Today's open-access papers in ${d ? d[1] : 'medicine'}, read your way. Two hosts, the paper's own words, with the source of every line in the transcript.`),
          h('div', { class: 'row' },
            h('button', { class: 'playbig', type: 'button', 'aria-label': 'Play all', onclick: playAll }, icon('play', 28)), h('span', { class: 'meta' }, 'Play all'),
            h('button', { class: 'btn small', type: 'button', onclick: newPodcast }, '🎙 New podcast')))),
      featuredShow(),
      rows),
    h('aside', { class: 'rail' }, queueBox, customBox,
      h('div', { class: 'rcard' }, h('b', {}, 'Your podcast'), h('p', { class: 'meta' }, 'Record or upload your own episode — your audio is stored in your own Google Drive.'),
        h('button', { class: 'btn small', type: 'button', onclick: newPodcast }, '🎙 New podcast')),
      h('div', { class: 'rfoot' }, 'Voices are your device\'s built-in voices: free, offline and private. Downloadable MP3 arrives with the cloud voice step.'))));

  rows.append(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading episodes…'));
  try {
    const r = await searchArticles({ query: d ? d[2] : 'medicine', days: 30, pageSize: 30 });
    papers = r.results.filter(a => reuse(a).derivatives);
    rows.replaceChildren(papers.length
      ? h('section', { class: 'podrow' }, h('div', { class: 'rhead' }, h('h2', {}, 'Episodes'), h('span', { class: 'meta' }, 'Your customised format — adjust it on the right')),
          h('div', { class: 'hscroll' }, ...papers.slice(0, 14).map(episodeCard)))
      : h('div', { class: 'empty' }, 'No papers with an audio-friendly licence in the last 30 days for this domain.'));

    // Member & admin podcasts posted to Evidara (audio uploaded to the poster's Google Drive).
    try {
      const { online, api } = await import('./backend.js');
      if (online()) {
        const pods = (await api('/mposts/feed?kind=podcast&limit=24')).posts || [];
        if (pods.length) {
          const { openPost } = await import('./profiledash.js');
          rows.prepend(h('section', { class: 'podrow' }, h('div', { class: 'rhead' }, h('h2', {}, 'Podcasts from the community'), h('span', { class: 'meta' }, 'Uploaded by Evidara members and admins')),
            h('div', { class: 'hscroll' }, ...pods.map(p => { const cover = (p.media || []).find(m => /^image\//.test(m.mime)); return h('div', { class: 'ep' },
              h('div', { class: 'cover md' }, cover ? h('img', { src: cover.src || `https://drive.google.com/thumbnail?id=${cover.id}&sz=w600`, alt: '', referrerpolicy: 'no-referrer' }) : bloomSVG(), h('span', { class: 'cover-tag' }, '🎧'),
                h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Open', onclick: () => openPost(p.id) }, icon('play', 22))),
              h('button', { class: 'ep-title linkbtn', type: 'button', onclick: () => openPost(p.id) }, p.caption?.slice(0, 60) || 'Podcast'), h('div', { class: 'meta' }, p.author?.name || 'Member')); }))));
        }
      }
    } catch { /* community podcasts optional */ }

    const posts = await loadPosts();
    if (posts.length) rows.prepend(h('section', { class: 'podrow' }, h('div', { class: 'rhead' }, h('h2', {}, 'Evidara community studies'), h('span', { class: 'meta' }, 'Published on Evidara, read in the authors\' own words')),
      h('div', { class: 'hscroll' }, ...posts.slice(0, 12).map(p => { const c = getCustom(); return h('div', { class: 'ep' },
        h('div', { class: 'cover md' }, p.images?.[0] ? h('img', { src: p.images[0].src, alt: '' }) : bloomSVG(), h('span', { class: 'cover-tag' }, p.articleId || 'Community'),
          h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Play', onclick: () => Pod.enqueueEpisode(postEpisode(p, c.length === 'short' ? 'short' : 'long')) }, icon('play', 22))),
        h('a', { class: 'ep-title', href: `#post/${encodeURIComponent(p.id)}` }, p.title), h('div', { class: 'meta' }, p.type)); }))));
  } catch (e) {
    rows.replaceChildren(h('div', { class: 'empty' }, `Could not load episodes: ${e.message}. `, h('button', { class: 'btn small', type: 'button', onclick: () => podcasts() }, 'Retry')));
  }
}

function episodeCard(a) {
  return h('div', { class: 'ep' },
    h('div', { class: 'cover md' }, bloomSVG(), h('span', { class: 'cover-tag' }, 'Customised'),
      h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Play your customised episode', onclick: () => { const c = getCustom(); Pod.enqueue(a, 'custom', { parts: c.parts, length: c.length, playNow: true }); } }, icon('play', 22))),
    h('a', { class: 'ep-title', href: `#paper/${encodeURIComponent(keyOf(a))}` }, a.title),
    h('div', { class: 'meta' }, `${studyDesign(a)} · ${a.journal}`));
}
