// Podcasts: Spotify-style home for paper audio. One customisable format — the listener picks the sections, their order
// and the depth; episodes are today's open-access papers, read in the paper's own words. Members can post their own.
import { h, store } from './util.js';
import { icon } from './icons.js';
import { searchArticles, keyOf } from './api.js';
import { studyDesign, reuse } from './verify.js';
import { DOMAINS, domainByCode } from './ids.js';
import * as Audio from './audio.js';
import * as Pod from './podcast.js';
import { profile, bloomSVG } from './core.js';
import { loadPosts } from './feed.js';
import { postEpisode } from './publish.js';
import { channelsSection, railScroller } from './channels.js';

const view = document.getElementById('view');

// The listener's custom recipe (persists). parts is an ordered list so "order you want" is honoured by click order.
const DEFAULT_CUSTOM = { parts: ['background', 'results', 'conclusion'], length: 'normal' };
const getCustom = () => { const c = store.get('podCustom', null); return c && Array.isArray(c.parts) && c.parts.length ? { length: c.length || 'normal', parts: c.parts } : { parts: DEFAULT_CUSTOM.parts.slice(), length: 'normal' }; };
const setCustom = c => store.set('podCustom', c);

async function newPodcast() { const { createPost } = await import('./profiledash.js'); createPost(() => podcasts(), 'podcast'); }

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

  // ---- Episode controls: pick domains, shuffle for a fresh mix, show all or just a shelf ----
  let selected = [pr.domain].filter(Boolean); if (!selected.length && DOMAINS[0]) selected = [DOMAINS[0][0]];
  let showAll = false;
  const shuffle = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const selLabel = () => selected.length >= DOMAINS.length ? 'all domains' : selected.length === 1 ? (domainByCode(selected[0])?.[1] || selected[0]) : `${selected.length} domains`;

  const domChips = h('div', { class: 'pod-doms' });
  const drawDoms = () => domChips.replaceChildren(...DOMAINS.map(([c, l]) => h('button', { type: 'button', class: 'chip pick' + (selected.includes(c) ? ' on' : ''), 'aria-pressed': String(selected.includes(c)),
    onclick: () => { selected = selected.includes(c) ? selected.filter(x => x !== c) : [...selected, c]; if (!selected.length) selected = [pr.domain].filter(Boolean); drawDoms(); loadEpisodes(); } }, l)));
  drawDoms();
  const epCount = h('span', { class: 'meta' });
  const shuffleBtn = h('button', { class: 'btn small', type: 'button', title: 'Reshuffle for a different set of episodes and angles', onclick: () => { papers = shuffle(papers); renderEpisodes(); } }, '\u21BB Shuffle');
  const allBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { showAll = !showAll; allBtn.textContent = showAll ? 'Show a shelf' : 'Show all'; renderEpisodes(); } }, 'Show all');
  const allBtnWrap = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, shuffleBtn, allBtn, epCount);
  const domToggle = h('details', { class: 'pod-dombox' },
    h('summary', {}, icon('filter', 15), ' Filter by domain \u00b7 ', h('b', {}, h('span', { class: 'pod-sell' }, selLabel()))),
    h('div', { class: 'row', style: 'gap:8px;margin:8px 0' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { selected = DOMAINS.map(x => x[0]); drawDoms(); loadEpisodes(); } }, 'All domains'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { selected = [pr.domain].filter(Boolean); drawDoms(); loadEpisodes(); } }, 'Just mine')),
    domChips);
  const toolbar = h('section', { class: 'pod-toolbar' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Episodes'), h('span', { class: 'meta' }, 'Pick domains, shuffle for fresh angles, or show them all')),
    domToggle, allBtnWrap);

  const epBox = h('div', {});
  const commBox = h('div', {});
  rows.append(toolbar, epBox);

  function renderEpisodes() {
    domToggle.querySelector('.pod-sell').textContent = selLabel();
    epCount.textContent = papers.length ? `${papers.length} ready \u00b7 ${selLabel()}` : '';
    if (!papers.length) { epBox.replaceChildren(h('div', { class: 'empty' }, `No audio-friendly episodes in the last 30 days for ${selLabel()}. Try adding a domain, or Shuffle.`)); return; }
    const items = showAll ? papers : papers.slice(0, 14);
    epBox.replaceChildren(showAll
      ? h('div', { class: 'pod-grid' }, ...items.map(episodeCard))
      : railScroller(h('div', { class: 'hscroll' }, ...items.map(episodeCard))));
  }
  async function loadEpisodes() {
    epBox.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading episodes\u2026'));
    try {
      const doms = selected.map(domainByCode).filter(Boolean);
      const query = doms.slice(0, 6).map(x => `(${x[2]})`).join(' OR ') || 'medicine';
      const r = await searchArticles({ query, days: 30, pageSize: 40 });
      papers = r.results.filter(a => reuse(a).derivatives);
      renderEpisodes();
    } catch (e) { epBox.replaceChildren(h('div', { class: 'empty' }, `Could not load episodes: ${e.message}. `, h('button', { class: 'btn small', type: 'button', onclick: loadEpisodes }, 'Retry'))); }
  }

  view.replaceChildren(h('div', { class: 'cols' },
    h('div', { class: 'center wide' },
      h('section', { class: 'podhero' }, h('div', { class: 'cover xl' }, bloomSVG(), h('span', { class: 'cover-tag' }, 'Daily')),
        h('div', {}, h('div', { class: 'meta' }, 'PODCAST'), h('h1', {}, 'Daily Evidence'),
          h('p', { class: 'meta' }, `Today's open-access papers, read your way. Two hosts, the paper's own words, with the source of every line in the transcript. Pick your domains and shuffle for new angles.`),
          h('div', { class: 'row' },
            h('button', { class: 'playbig', type: 'button', 'aria-label': 'Play all', onclick: playAll }, icon('play', 28)), h('span', { class: 'meta' }, 'Play all'),
            h('button', { class: 'btn small', type: 'button', onclick: newPodcast }, '🎙 New podcast')))),
      commBox,
      rows,
      channelsSection()),
    h('aside', { class: 'rail' }, queueBox, customBox,
      h('div', { class: 'rcard' }, h('b', {}, 'Your podcast'), h('p', { class: 'meta' }, 'Record or upload your own episode — your audio is stored in your own Google Drive.'),
        h('button', { class: 'btn small', type: 'button', onclick: newPodcast }, '🎙 New podcast')),
      h('div', { class: 'rfoot' }, 'Voices are your device\'s built-in voices: free, offline and private. Downloadable MP3 arrives with the cloud voice step.'))));

  await loadEpisodes();

  // Member & admin podcasts posted to Evidara (audio uploaded to the poster's Google Drive).
  try {
    const { online, api } = await import('./backend.js');
    if (online()) {
      const pods = ((await api('/mposts/feed?kind=podcast&limit=24')).posts || []).filter(p => p.kind === 'podcast');
      if (pods.length) {
        const { openPost } = await import('./profiledash.js');
        commBox.append(h('section', { class: 'podrow' }, h('div', { class: 'rhead' }, h('h2', {}, 'Podcasts from the community'), h('span', { class: 'meta' }, 'Uploaded by Evidara members and admins')),
          railScroller(h('div', { class: 'hscroll' }, ...pods.map(p => { const cover = (p.media || []).find(m => /^image\//.test(m.mime)); return h('div', { class: 'ep' },
            h('div', { class: 'cover md' }, cover ? h('img', { src: cover.src || `https://drive.google.com/thumbnail?id=${cover.id}&sz=w600`, alt: '', referrerpolicy: 'no-referrer' }) : bloomSVG(), h('span', { class: 'cover-tag' }, '🎧'),
              h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Open', onclick: () => openPost(p.id) }, icon('play', 22))),
            h('button', { class: 'ep-title linkbtn', type: 'button', onclick: () => openPost(p.id) }, p.caption?.slice(0, 60) || 'Podcast'), h('div', { class: 'meta' }, p.author?.name || 'Member')); })))));
      }
    }
  } catch { /* community podcasts optional */ }

  try {
    const posts = await loadPosts();
    if (posts.length) commBox.append(h('section', { class: 'podrow' }, h('div', { class: 'rhead' }, h('h2', {}, 'Evidara community studies'), h('span', { class: 'meta' }, 'Published on Evidara, read in the authors\' own words')),
      railScroller(h('div', { class: 'hscroll' }, ...posts.slice(0, 12).map(p => { const c = getCustom(); return h('div', { class: 'ep' },
        h('div', { class: 'cover md' }, p.images?.[0] ? h('img', { src: p.images[0].src, alt: '' }) : bloomSVG(), h('span', { class: 'cover-tag' }, p.articleId || 'Community'),
          h('button', { class: 'ep-play', type: 'button', 'aria-label': 'Play', onclick: () => Pod.enqueueEpisode(postEpisode(p, c.length === 'short' ? 'short' : 'long')) }, icon('play', 22))),
        h('a', { class: 'ep-title', href: `#post/${encodeURIComponent(p.id)}` }, plainTitle(p.title)), h('div', { class: 'meta' }, p.type)); })))));
  } catch { /* community studies optional */ }
}

// Titles from Europe PMC can carry inline markup (<sup>, <i>, &amp;): show them as plain text, never as raw tags.
const plainTitle = t => (new DOMParser().parseFromString(String(t || ''), 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();
function episodeCard(a) {
  return h('div', { class: 'ep' },
    h('div', { class: 'cover md' }, bloomSVG(), h('span', { class: 'cover-tag' }, studyDesign(a)),
      h('button', { class: 'ep-play', type: 'button', 'aria-label': `Play your customised episode: ${plainTitle(a.title)}`, onclick: () => { const c = getCustom(); Pod.enqueue(a, 'custom', { parts: c.parts, length: c.length, playNow: true }); } }, icon('play', 22))),
    h('a', { class: 'ep-title', href: `#paper/${encodeURIComponent(keyOf(a))}`, title: plainTitle(a.title) }, plainTitle(a.title)),
    h('div', { class: 'meta' }, [a.journal, a.year].filter(Boolean).join(' \u00b7 ')));
}
