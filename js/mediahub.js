// Media pipeline — P3: the "Watch & listen" hub (#media). A live surface over the keyless adapters
// (Wikimedia Commons, Internet Archive, PMC open access). Video + audio across the six fields.
// Every item carries a source + licence badge; playback is via the source's own player (YouTube IFrame /
// IA embed) or the publisher stream — we re-host nothing here. No keys, no backend.

import { h, toast } from './util.js';
import { icon } from './icons.js';
import { TOPICS, loadAllowlist } from './media.js';
import { searchMedia, searchYouTubeChannel } from './media_adapters.js';
import { openMediaNote, openAddToTree, hasNote, listNotes, setNote } from './media_notes.js';

// Set by mediaPage so a note saved from any card/player refreshes the "My clip notes" list live.
let refreshNotes = null;
// A compact "📝 Note" button that flags when a private note exists for this clip; onChange keeps the dot in step.
function noteBtn(rec, extra = {}) {
  const b = h('button', { class: 'btn small ghost mn-notebtn' + (hasNote(rec.id) ? ' has-note' : ''), type: 'button', title: 'Your private note on this clip (on this device)', onclick: () => openMediaNote(rec, { onChange: has => { b.classList.toggle('has-note', has); if (refreshNotes) refreshNotes(); } }) }, '📝 Note');
  return b;
}
function treeBtn(rec) {
  return h('button', { class: 'btn small ghost', type: 'button', title: 'Add this clip to a Mind tree notebook', onclick: () => openAddToTree(rec, {}) }, '🌳 Mind tree');
}

const view = document.getElementById('view');
const SRC_BADGE = { wikimedia: 'Wikimedia Commons', archive: 'Internet Archive', pmc: 'PMC open access', youtube: 'YouTube', youtube_cc: 'YouTube (CC-BY)', podcast: 'Podcast', zenodo: 'Zenodo', gov: 'Public-domain gov' };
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
        noteBtn(rec), treeBtn(rec),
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
        noteBtn(rec), treeBtn(rec),
        h('a', { class: 'btn small ghost', href: rec.url, target: '_blank', rel: 'noopener noreferrer' }, 'Source ↗'))));
}

export async function mediaPage(rest = []) {
  const q0 = decodeURIComponent((Array.isArray(rest) ? rest.join('/') : (rest || '')).trim());
  const input = h('input', { type: 'search', class: 'bigsearch', placeholder: 'Search video & audio — e.g. ACL rehab, tendon loading, hamstring injury, squat technique', value: q0 });
  const grid = h('div', { class: 'media-grid' });
  const status = h('div', { class: 'meta media-status' });
  const picked = new Set();
  const topicRow = h('div', { class: 'chips media-topics' }, ...TOPICS.map(([id, label]) => {
    const b = h('button', { type: 'button', class: 'chip pick', onclick: () => { b.classList.toggle('on'); b.classList.contains('on') ? picked.add(id) : picked.delete(id); } }, label);
    return b;
  }));

  async function run(q) {
    q = (q || input.value).trim(); if (q.length < 2) { toast('Type something to search'); return; }
    location.replace(`#media/${encodeURIComponent(q)}`);
    grid.replaceChildren(); status.replaceChildren(h('span', { class: 'spinner' }), ` Searching open video & audio for “${q}”…`);
    try {
      const recs = await searchMedia(q, { topics: [...picked], limit: 24 });
      if (!recs.length) { status.textContent = `No media found for “${q}” yet. Try different words.`; return; }
      const srcs = new Set(recs.map(r => r.source));
      const present = [...srcs].map(s => SRC_BADGE[s] || s);
      const keyed = srcs.has('youtube') || srcs.has('youtube_cc') || srcs.has('podcast');
      status.textContent = `${recs.length} item${recs.length === 1 ? '' : 's'} — from ${present.join(', ')}.`
        + (keyed ? '' : ' Curated YouTube and podcasts appear here once their API keys are set.');
      grid.replaceChildren(...recs.map(r => mediaCardEl(r, { researchQ: q })));
    } catch (e) {
      status.textContent = 'Could not reach the media sources right now: ' + (e?.message || e);
    }
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });

  // ---- My clip notes (on-device) ----
  const recUrlFromId = id => id.slice(id.indexOf(':') + 1);
  const fallbackRec = (id, title) => ({ id, source: id.slice(0, id.indexOf(':')), kind: 'video', title, url: recUrlFromId(id), license: { code: 'unknown', name: 'Licence not verified', verified: false } });
  const notesWrap = h('div', { class: 'media-notes-sec' });
  function noteRow(n) {
    const rec = n.rec;
    const title = (rec && rec.title) || recUrlFromId(n.id);
    return h('article', { class: 'media-note' },
      rec && rec.thumb
        ? h('img', { class: 'media-note-thumb', src: rec.thumb, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
        : h('div', { class: 'media-note-thumb ph' }, icon(rec && rec.kind === 'audio' ? 'headphones' : 'reels', 20)),
      h('div', { class: 'media-note-main' },
        h('b', { class: 'media-note-title' }, title),
        h('div', { class: 'chips' },
          rec ? h('span', { class: 'chip sm' }, SRC_BADGE[rec.source] || rec.source) : null,
          rec && rec.license ? h('span', { class: 'chip sm' + (rec.license.verified ? ' ok' : '') }, rec.license.name) : null),
        h('p', { class: 'media-note-text' }, n.text),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          rec ? h('button', { class: 'btn small', type: 'button', onclick: () => openMediaPlayer(rec) }, rec.kind === 'audio' ? '▶ Listen' : '▶ Watch')
              : h('a', { class: 'btn small', href: recUrlFromId(n.id), target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => openMediaNote(rec || fallbackRec(n.id, title), { onChange: () => drawNotes() }) }, '✏ Edit'),
          rec ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => openAddToTree(rec, { note: n.text }) }, '🌳 Mind tree') : null,
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (confirm('Remove this note from this device?')) { setNote(n.id, ''); drawNotes(); } } }, 'Remove'))));
  }
  function drawNotes() {
    const notes = listNotes();
    if (!notes.length) { notesWrap.replaceChildren(); return; }
    notesWrap.replaceChildren(h('details', { class: 'media-fold', open: true },
      h('summary', {}, `📝 My clip notes (${notes.length})`),
      h('p', { class: 'meta' }, 'Private to this device — your own notes on clips you’ve saved. Open to watch/listen, edit the note, or add it to a Mind tree.'),
      h('div', { class: 'media-notelist' }, ...notes.map(noteRow))));
  }
  refreshNotes = drawNotes;

  // ---- Curated channels — sports & learning ----
  const chWrap = h('div', { class: 'media-ch-sec' });
  async function showChannel(c) {
    input.value = '';
    grid.replaceChildren(); status.replaceChildren(h('span', { class: 'spinner' }), ` Loading recent videos from ${c.name}…`);
    try {
      const recs = await searchYouTubeChannel(c.channelId, { topics: c.topics || [], max: 18 });
      if (!recs.length) {
        status.replaceChildren(document.createTextNode(`Recent videos from ${c.name} play here once the owner’s YouTube key is set. `),
          h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open the channel on YouTube ↗'));
        return;
      }
      status.textContent = `${recs.length} recent video${recs.length === 1 ? '' : 's'} from ${c.name}.`;
      grid.replaceChildren(...recs.map(r => mediaCardEl(r, { researchQ: cleanForSearch(r.title) })));
      grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { status.textContent = `Could not load ${c.name}: ${e?.message || e}`; }
  }
  function channelCard(c) {
    return h('article', { class: 'media-ch' },
      h('b', {}, c.name),
      h('div', { class: 'chips' }, ...(c.topics || []).slice(0, 3).map(t => h('span', { class: 'chip sm' }, TOPIC_LABEL[t] || t))),
      c.note ? h('p', { class: 'meta' }, c.note) : null,
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
        h('button', { class: 'btn small', type: 'button', onclick: () => showChannel(c) }, '▶ Recent videos'),
        h('a', { class: 'btn small ghost', href: c.url, target: '_blank', rel: 'noopener noreferrer' }, 'On YouTube ↗')));
  }
  async function buildChannels() {
    let data = null; try { data = await loadAllowlist(); } catch { /* offline */ }
    const chans = ((data && data.sources) || []).filter(s => s.source === 'youtube' && s.channelId);
    if (!chans.length) { chWrap.replaceChildren(); return; }
    const groups = [['sports', '🏋️ Sports — training, performance & rehab'], ['learning', '🎓 Learning — anatomy, physiology & medicine']];
    chWrap.replaceChildren(h('details', { class: 'media-fold', open: !q0 },
      h('summary', {}, `📺 Curated channels — sports & learning (${chans.length})`),
      h('p', { class: 'meta' }, 'Reputable, evidence-oriented YouTube channels, hand-picked per field. Open any channel on YouTube now; their recent videos play inside the hub (embed-only — ad behaviour is YouTube’s) once the owner’s YouTube key is set. Channels are a starting point — always check a claim with “Find the research”.'),
      ...groups.map(([g, label]) => {
        const list = chans.filter(c => (c.group || '') === g);
        if (!list.length) return null;
        return h('div', { class: 'media-chgroup' }, h('h4', {}, label), h('div', { class: 'media-chgrid' }, ...list.map(channelCard)));
      }).filter(Boolean)));
  }

  view.replaceChildren(h('section', { class: 'section media-hub' },
    h('h2', {}, '📺 Watch & listen'),
    h('p', { class: 'sub' }, 'Open-licensed, ad-free video and audio across strength & conditioning, physiotherapy, sports medicine, surgery, nutrition, recovery and anatomy — from Wikimedia Commons and the Internet Archive, all under a verified open licence (nothing re-hosted otherwise). Each item links to “Find the research”, so you can check any claim against the peer-reviewed evidence rather than take a video’s word for it. Curated YouTube channels (sports & learning) and podcasts turn on once their API keys are set. Not medical advice.'),
    h('div', { class: 'row media-searchrow' }, input, h('button', { class: 'btn', type: 'button', onclick: () => run() }, 'Search')),
    h('div', { class: 'media-filterlbl meta' }, 'Filter by field (optional):'),
    topicRow,
    status,
    grid,
    notesWrap,
    chWrap,
    h('p', { class: 'meta media-credits' }, 'Every clip is shown under its own licence, with its creator credited and a link back to the source. ',
      h('a', { href: '#attribution' }, 'Sources, licences & credits →'))));

  drawNotes();
  buildChannels();
  if (q0) run(q0);
  else status.textContent = 'Search above to pull open video & audio for any topic — or browse the curated channels and your saved notes below.';
}
