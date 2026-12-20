// Media pipeline — "Watch & listen" (#media): a YouTube learning hub. Curated, education-first channels
// across strength & conditioning, performance, physiotherapy, sports medicine, surgery, nutrition,
// recovery and anatomy — chosen for teaching value, not brand or product promotion — plus YouTube search
// (via the owner-keyed Worker; embed-and-link only, never re-hosted). A note on any clip is a mind-tree
// note (one store with Mind trees), so it also shows in that topic's study guide.

import { h, toast } from './util.js';
import { icon } from './icons.js';
import { TOPICS, loadAllowlist } from './media.js';
import { searchYouTube, searchYouTubeChannel, channelUploadsEmbed, channelFeed } from './media_adapters.js';
import { openClipNote, clipSaved, listClipNotes, removeClipNote } from './media_notes.js';

// Set by mediaPage so a note saved from any card/player refreshes the "My clip notes" list live.
let refreshNotes = null;
// A compact "📝 Note" button that flags when the clip is saved as a note; onChange keeps the dot in step.
function noteBtn(rec) {
  const b = h('button', { class: 'btn small ghost mn-notebtn' + (clipSaved(rec) ? ' has-note' : ''), type: 'button', title: 'Note this clip into a Mind tree (on this device)', onclick: () => openClipNote(rec, { onChange: saved => { b.classList.toggle('has-note', saved); if (refreshNotes) refreshNotes(); } }) }, '📝 Note');
  return b;
}

const view = document.getElementById('view');
const SRC_BADGE = { youtube: 'YouTube', youtube_cc: 'YouTube (CC-BY)' };
const TOPIC_LABEL = Object.fromEntries(TOPICS.map(t => [t[0], t[1]]));

function fmtDur(sec) {
  sec = Number(sec) || 0; if (!sec) return '';
  const h2 = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h2 ? `${h2}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

let mediaEsc = null;
export function closeMediaPlayer() {
  document.querySelectorAll('.media-modal, .media-backdrop').forEach(el => el.remove());
  if (mediaEsc) { document.removeEventListener('keydown', mediaEsc); mediaEsc = null; }
}
const cleanForSearch = s => String(s || '').replace(/[-_]+/g, ' ').replace(/\b\d{3,}\b/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
export function openMediaPlayer(rec, { researchQ = '' } = {}) {
  closeMediaPlayer();
  const rq = (researchQ || cleanForSearch(rec.title)).trim();
  let stage;
  if (rec.embed) stage = h('div', { class: 'media-stage' }, h('iframe', { src: rec.embed, allow: 'fullscreen; encrypted-media', allowfullscreen: 'true', loading: 'lazy', referrerpolicy: 'no-referrer', title: rec.title }));
  else if (rec.stream) stage = h('div', { class: 'media-stage audio' }, rec.thumb ? h('img', { src: rec.thumb, alt: '' }) : icon('headphones', 48), h('audio', { controls: 'true', src: rec.stream, preload: 'none' }));
  else stage = h('div', { class: 'media-stage link' }, icon(rec.kind === 'audio' ? 'headphones' : 'reels', 40), h('p', {}, 'This item plays at its source.'), h('a', { class: 'btn', href: rec.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open at source ↗'));
  const backdrop = h('div', { class: 'media-backdrop', onclick: closeMediaPlayer });
  const modal = h('div', { class: 'media-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': rec.title },
    h('div', { class: 'media-modal-head' }, h('b', {}, rec.title),
      h('button', { class: 'iconbtn sm', type: 'button', title: 'Close (Esc)', onclick: closeMediaPlayer }, icon('close', 18))),
    stage,
    h('div', { class: 'media-modal-foot' },
      h('div', { class: 'chips' }, h('span', { class: 'chip sm' }, SRC_BADGE[rec.source] || rec.source),
        h('span', { class: 'chip sm' + (rec.license.verified ? ' ok' : '') }, rec.license.name),
        rec.rehostable ? h('span', { class: 'chip sm' }, 'Re-usable') : null),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        rq ? h('a', { class: 'btn small', href: `#hub?q=${encodeURIComponent(rq)}`, onclick: closeMediaPlayer, title: 'Gather the peer-reviewed research on this topic to compare against the video' }, '🔎 Find the research') : null,
        rq ? h('a', { class: 'btn small ghost', href: `#guide/${encodeURIComponent(rq)}`, onclick: closeMediaPlayer, title: 'Open the evidence study guide for this topic' }, '📖 Study guide') : null,
        noteBtn(rec),
        h('a', { class: 'btn small ghost', href: rec.url, target: '_blank', rel: 'noopener noreferrer' }, 'Source ↗')),
      h('div', { class: 'meta' }, rec.attribution ? `By ${rec.attribution}. ` : '', rec.license.url ? h('a', { href: rec.license.url, target: '_blank', rel: 'noopener' }, 'Licence') : '', ' · This is the creator\'s content, shown via the source. Evidence is what counts — use “Find the research” to check any claim against peer-reviewed studies.'),
      rec.transcript && rec.transcript.available && (rec.transcript.text || rec.transcript.url)
        ? h('details', { class: 'media-transcript' }, h('summary', {}, 'Transcript (from the publisher)'), rec.transcript.text ? h('p', {}, rec.transcript.text) : h('a', { href: rec.transcript.url, target: '_blank', rel: 'noopener' }, 'Open transcript ↗')) : null));
  document.body.append(backdrop, modal);
  mediaEsc = e => { if (e.key === 'Escape') closeMediaPlayer(); };
  document.addEventListener('keydown', mediaEsc);
}

export function mediaCardEl(rec, { researchQ = '' } = {}) {
  const playLbl = rec.kind === 'audio' ? '▶ Listen' : '▶ Watch';
  const rq = (researchQ || cleanForSearch(rec.title)).trim();
  return h('article', { class: 'media-card' },
    h('button', { class: 'media-thumb', type: 'button', onclick: () => openMediaPlayer(rec, { researchQ }), 'aria-label': playLbl },
      rec.thumb ? h('img', { src: rec.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('div', { class: 'media-thumb-ph' }, icon(rec.kind === 'audio' ? 'headphones' : 'reels', 30)),
      h('span', { class: 'media-kind' }, playLbl),
      rec.duration ? h('span', { class: 'media-dur' }, fmtDur(rec.duration)) : null),
    h('div', { class: 'media-body' },
      h('h3', { class: 'media-ctitle' }, rec.title),
      rec.creator ? h('div', { class: 'media-meta' }, [rec.creator, rec.published].filter(Boolean).join(' · ')) : null,
      h('div', { class: 'chips' },
        h('span', { class: 'chip sm' }, SRC_BADGE[rec.source] || rec.source),
        h('span', { class: 'chip sm' + (rec.license.verified ? ' ok' : '') }, rec.license.name),
        ...(rec.topics || []).slice(0, 2).map(t => h('span', { class: 'chip sm' }, (TOPIC_LABEL[t] || t)))),
      h('div', { class: 'row', style: 'gap:8px;margin-top:8px;flex-wrap:wrap' },
        h('button', { class: 'btn small', type: 'button', onclick: () => openMediaPlayer(rec, { researchQ }) }, playLbl),
        rq ? h('a', { class: 'btn small ghost', href: `#hub?q=${encodeURIComponent(rq)}`, title: 'Find the peer-reviewed research on this topic' }, '🔎 Research') : null,
        noteBtn(rec),
        h('a', { class: 'btn small ghost', href: rec.url, target: '_blank', rel: 'noopener noreferrer' }, 'Source ↗'))));
}

export async function mediaPage(rest = []) {
  const q0 = decodeURIComponent((Array.isArray(rest) ? rest.join('/') : (rest || '')).trim());
  const input = h('input', { type: 'search', class: 'bigsearch', placeholder: 'Search YouTube learning — e.g. ACL rehab, tendon loading, hamstring injury, squat technique', value: q0 });
  const grid = h('div', { class: 'media-grid' });
  const player = h('div', { class: 'media-player-slot' });
  const status = h('div', { class: 'meta media-status' });
  const picked = new Set();
  const topicRow = h('div', { class: 'chips media-topics' }, ...TOPICS.map(([id, label]) => {
    const b = h('button', { type: 'button', class: 'chip pick', onclick: () => { b.classList.toggle('on'); b.classList.contains('on') ? picked.add(id) : picked.delete(id); } }, label);
    return b;
  }));

  async function run(q) {
    q = (q || input.value).trim(); if (q.length < 2) { toast('Type something to search'); return; }
    location.replace(`#media/${encodeURIComponent(q)}`);
    grid.replaceChildren(); status.replaceChildren(h('span', { class: 'spinner' }), ` Searching YouTube learning for “${q}”…`);
    try {
      const recs = await searchYouTube(q, { topics: [...picked], max: 24 });
      if (!recs.length) {
        status.replaceChildren(document.createTextNode(`YouTube search turns on once the owner’s YouTube key is set. Meanwhile, browse the curated channels below, or `),
          h('a', { href: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, target: '_blank', rel: 'noopener noreferrer' }, `search “${q}” on YouTube ↗`));
        return;
      }
      status.textContent = `${recs.length} video${recs.length === 1 ? '' : 's'} for “${q}” — safe-search on, education-first.`;
      grid.replaceChildren(...recs.map(r => mediaCardEl(r, { researchQ: q })));
    } catch (e) {
      status.textContent = 'Could not reach YouTube right now: ' + (e?.message || e);
    }
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });

  // ---- My clip notes (read from the one Mind-tree store) ----
  const notesWrap = h('div', { class: 'media-notes-sec' });
  function noteRow(n) {
    const rec = n.rec;
    const title = (rec && rec.title) || n.url;
    return h('article', { class: 'media-note' },
      rec && rec.thumb
        ? h('img', { class: 'media-note-thumb', src: rec.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
        : h('div', { class: 'media-note-thumb ph' }, icon(rec && rec.kind === 'audio' ? 'headphones' : 'reels', 20)),
      h('div', { class: 'media-note-main' },
        h('b', { class: 'media-note-title' }, title),
        h('div', { class: 'chips' },
          rec ? h('span', { class: 'chip sm' }, SRC_BADGE[rec.source] || rec.source) : null,
          rec && rec.license ? h('span', { class: 'chip sm' + (rec.license.verified ? ' ok' : '') }, rec.license.name) : null,
          h('a', { class: 'chip sm linkchip', href: `#trees/${n.nbId}/guide`, title: 'Open this clip’s Mind tree & study guide' }, `🌳 ${n.nbTitle}`)),
        n.text ? h('p', { class: 'media-note-text' }, n.text) : null,
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          rec ? h('button', { class: 'btn small', type: 'button', onclick: () => openMediaPlayer(rec) }, rec.kind === 'audio' ? '▶ Listen' : '▶ Watch')
              : h('a', { class: 'btn small', href: n.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗'),
          rec ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => openClipNote(rec, { onChange: () => drawNotes() }) }, '✏ Edit') : null,
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (confirm('Remove this clip note from its Mind tree?')) { removeClipNote(n.nbId, n.nodeId); drawNotes(); } } }, 'Remove'))));
  }
  function drawNotes() {
    const notes = listClipNotes();
    if (!notes.length) { notesWrap.replaceChildren(); return; }
    notesWrap.replaceChildren(h('details', { class: 'media-fold', open: true },
      h('summary', {}, `📝 My clip notes (${notes.length})`),
      h('p', { class: 'meta' }, 'Your saved clips — kept with your Mind-tree notes on this device, and shown in each topic’s study guide. Open to watch, edit the note, or jump to its tree.'),
      h('div', { class: 'media-notelist' }, ...notes.map(noteRow))));
  }
  refreshNotes = drawNotes;

  // ---- Curated channels — sports & learning ----
  const chWrap = h('div', { class: 'media-ch-sec' });
  async function showChannel(c) {
    input.value = '';
    // Tier 1 — keyless, works now: the channel's latest uploads play IN-SITE immediately (uploads-playlist embed).
    const embed = channelUploadsEmbed(c.channelId);
    player.replaceChildren(h('div', { class: 'media-chplayer' },
      h('div', { class: 'row media-chplayer-head' },
        h('b', {}, '▶ ' + c.name + ' — latest, playing in Evidara'),
        h('button', { class: 'iconbtn sm', type: 'button', title: 'Close player', onclick: () => player.replaceChildren() }, icon('close', 18))),
      embed ? h('div', { class: 'media-stage' }, h('iframe', { src: embed, allow: 'fullscreen; encrypted-media', allowfullscreen: 'true', loading: 'lazy', referrerpolicy: 'no-referrer', title: 'Latest uploads from ' + c.name }))
            : h('p', { class: 'meta' }, 'This channel could not be embedded. Open it on YouTube below.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        h('a', { class: 'btn small ghost', href: c.url, target: '_blank', rel: 'noopener noreferrer' }, 'On YouTube ↗')),
      h('p', { class: 'meta media-credits' }, 'Plays in YouTube’s own privacy player — nothing is re-hosted. An education-first pick, not an endorsement. Check any claim with “Find the research” on a video below.')));
    player.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Tier 2 — keyless via the Worker RSS reader (or keyed search if a key is set): individual, noteable videos.
    grid.replaceChildren(); status.replaceChildren(h('span', { class: 'spinner' }), ` Loading recent videos from ${c.name}…`);
    try {
      let recs = await channelFeed(c.channelId, { topics: c.topics || [], max: 15 });
      if (!recs.length) recs = await searchYouTubeChannel(c.channelId, { topics: c.topics || [], max: 18 });
      if (!recs.length) {
        status.replaceChildren(document.createTextNode(`Individual, noteable videos from ${c.name} list here once the Evidara API is deployed — the player above already plays the latest now. `),
          h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the channel on YouTube ↗'));
        return;
      }
      status.textContent = `${recs.length} recent video${recs.length === 1 ? '' : 's'} from ${c.name} — play any below, note it, or find the research.`;
      grid.replaceChildren(...recs.map(r => mediaCardEl(r, { researchQ: cleanForSearch(r.title) })));
    } catch (e) { status.textContent = `Could not load more from ${c.name}: ${e?.message || e}`; }
  }
  function channelCard(c) {
    return h('article', { class: 'media-ch' },
      h('b', {}, c.name),
      h('div', { class: 'chips' }, ...(c.topics || []).slice(0, 3).map(t => h('span', { class: 'chip sm' }, TOPIC_LABEL[t] || t))),
      c.note ? h('p', { class: 'meta' }, c.note) : null,
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
        h('button', { class: 'btn small', type: 'button', onclick: () => showChannel(c) }, '▶ Play in Evidara'),
        h('a', { class: 'btn small ghost', href: c.url, target: '_blank', rel: 'noopener noreferrer' }, 'On YouTube ↗')));
  }
  async function buildChannels() {
    let data = null; try { data = await loadAllowlist(); } catch { /* offline */ }
    const chans = ((data && data.sources) || []).filter(s => s.source === 'youtube' && s.channelId);
    if (!chans.length) { chWrap.replaceChildren(); return; }
    const groups = [['sports', '🏋️ Sport & performance — S&C, performance, physio & nutrition'], ['learning', '🎓 Learning — anatomy, physiology, medicine & surgery']];
    chWrap.replaceChildren(h('details', { class: 'media-fold', open: !q0 },
      h('summary', {}, `📺 Curated channels — sport & learning (${chans.length})`),
      h('p', { class: 'meta' }, 'Free, education-first YouTube channels across strength & conditioning, performance, physiotherapy, sports medicine, surgery and nutrition — chosen for teaching value, not brand or product promotion, and not endorsements. Press “Play in Evidara” and the channel’s latest uploads play right here, inside the hub (embed-only — ad behaviour is YouTube’s). Channels are a starting point — always check a claim with “Find the research”.'),
      ...groups.map(([g, label]) => {
        const list = chans.filter(c => (c.group || '') === g);
        if (!list.length) return null;
        return h('div', { class: 'media-chgroup' }, h('h4', {}, label), h('div', { class: 'media-chgrid' }, ...list.map(channelCard)));
      }).filter(Boolean)));
  }

  view.replaceChildren(h('section', { class: 'section media-hub' },
    h('h2', {}, '📺 Watch & listen'),
    h('p', { class: 'sub' }, 'A built-in YouTube learning hub — free, education-first channels across strength & conditioning, performance, physiotherapy, sports medicine, surgery, nutrition, recovery and anatomy, chosen for teaching value, not brand or product promotion. Pick a channel below and its latest videos play right here, in YouTube’s own privacy player (embed-and-link only; nothing re-hosted). Every video links to “Find the research”, so you can check any claim against the peer-reviewed evidence rather than take a video’s word for it. Free-text YouTube search is an optional extra the owner can switch on. Not medical advice.'),
    h('div', { class: 'row media-searchrow' }, input, h('button', { class: 'btn', type: 'button', onclick: () => run() }, 'Search')),
    h('div', { class: 'media-filterlbl meta' }, 'Filter by field (optional):'),
    topicRow,
    player,
    status,
    grid,
    notesWrap,
    chWrap,
    h('p', { class: 'meta media-credits' }, 'Videos play in YouTube’s own player, with the channel credited and a link back. Channels are picked for teaching, not promotion. ',
      h('a', { href: '#attribution' }, 'Sources, licences & credits →'))));

  drawNotes();
  buildChannels();
  if (q0) run(q0);
  else status.textContent = 'Pick a curated channel below and it plays right here — or search (if the owner has switched it on). Your saved notes are below too.';
}
