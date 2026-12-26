// Library media store: keep any MP3, MP4, image, audio, video or document. Files live in this browser (IndexedDB,
// typically gigabytes) or in the member's own Google Drive. Preview in a mini-player, then post now or schedule,
// with a caption and an attached music track.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { idb } from './idb.js';
import * as Lib from './library.js';
import { online, api, requireVerified } from './backend.js';
import { driveReady, uploadToDrive } from './gdrive.js';
import { sheet } from './profiledash.js';

const kindOf = t => /^image\//.test(t) ? 'image' : /^video\//.test(t) ? 'video' : /^audio\//.test(t) ? 'audio' : t === 'application/pdf' ? 'pdf' : 'document';
const ICON = { image: '🖼', video: '🎬', audio: '🎵', pdf: '📄', document: '📎' };
const size = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

async function compress(blob, max = 1600) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let d = c.toDataURL('image/webp', 0.85); if (d.length * 0.75 > 1.8e6) d = c.toDataURL('image/webp', 0.6);
    return d;
  } finally { URL.revokeObjectURL(url); }
}

export function mediaStore() {
  const grid = h('div', { class: 'mediagrid' });
  const usage = h('span', { class: 'meta' });
  const input = h('input', { type: 'file', multiple: true, hidden: true, accept: 'image/*,video/*,audio/*,application/pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.md', onchange: async () => {
    let n = 0;
    for (const f of input.files) {
      const key = 'libfile:' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
      if (await idb.set(key, { name: f.name, blob: f, at: Date.now() })) {
        const k = kindOf(f.type);
        Lib.add({ kind: k, title: f.name, status: 'made', storage: 'this browser', link: `${f.name} · ${size(f.size)}`, fileKey: key, mime: f.type, size: f.size, platform: k === 'video' ? 'reel' : k === 'audio' ? 'podcast' : 'post' });
        n++;
      } else toast(`Could not store ${f.name} (browser storage full or blocked)`);
    }
    input.value = ''; toast(n ? `Saved ${n} file${n > 1 ? 's' : ''} to your Library` : 'Nothing saved'); draw();
  } });
  async function draw() {
    const items = Lib.all().filter(x => x.fileKey);
    grid.replaceChildren(...(items.length ? items.map(card) : [h('div', { class: 'empty' }, 'Add photos, videos, audio, music or documents. Preview them here, then post or schedule them.')]));
    try { const e = await navigator.storage?.estimate?.(); if (e) usage.textContent = `Browser storage: ${size(e.usage || 0)} used of about ${size(e.quota || 0)} available`; } catch { /* unknown */ }
  }
  function card(it) {
    const k = it.mime ? kindOf(it.mime) : it.kind;
    const thumb = h('div', { class: 'mthumb' }, ICON[k] || '📎');
    if (k === 'image' || k === 'video') idb.get(it.fileKey).then(v => { if (!v) return; const u = URL.createObjectURL(v.blob); thumb.replaceChildren(k === 'image' ? h('img', { src: u, alt: '' }) : h('video', { src: u, muted: true, preload: 'metadata' })); });
    return h('button', { type: 'button', class: 'mcard', onclick: () => preview(it) }, thumb, h('span', { class: 'mtag' }, it.scheduledAt ? 'scheduled' : k),
      h('div', { class: 'mmeta' }, h('b', {}, it.title), h('span', { class: 'meta' }, it.link || '')));
  }
  const preview = it => postSheet(it, draw);
  draw();
  return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Media'), h('div', { class: 'row' }, usage, h('button', { class: 'btn small', type: 'button', onclick: () => input.click() }, '+ Add files'), input)),
    h('p', { class: 'meta' }, 'MP3, MP4, images, audio, video and documents. Stored privately in this browser; when you post a video, audio or document it goes to your own Google Drive, so there is no Evidara storage limit.'), grid);
}

// Post the ORIGINAL file to Evidara (or schedule it): images go up compressed, video/audio/documents through the
// member's Google Drive, then /mposts. Used by the media grid and by Push on any My Library card that has a file.
export async function postSheet(it, after = () => {}) {
  const v = await idb.get(it.fileKey);
  if (!v) { toast('File not found in this browser'); return; }
  const url = URL.createObjectURL(v.blob); const k = kindOf(v.blob.type || it.mime || '');
  const stage = h('div', { class: 'mini-stage' },
    k === 'image' ? h('img', { src: url, alt: it.title }) : k === 'video' ? h('video', { src: url, controls: true, playsinline: true, autoplay: true }) : k === 'audio' ? h('audio', { src: url, controls: true, autoplay: true })
      : k === 'pdf' ? h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Open PDF ↗') : /html/.test(v.blob.type) ? h('a', { class: 'btn', href: `#read/${encodeURIComponent(it.id)}`, onclick: () => document.querySelector('.modal')?.remove() }, 'Open as a page') : h('a', { class: 'btn', href: url, download: v.name }, `Download ${v.name}`));
  const caption = h('textarea', { rows: 3, maxlength: 2200, placeholder: 'Caption: your idea or what this shows. Add #tags. (No patient details.)' });
  const music = h('input', { type: 'url', placeholder: 'Audio track: Spotify, YouTube or SoundCloud link (optional)' });
  const when = h('input', { type: 'datetime-local', 'aria-label': 'Schedule time' });
  caption.value = it.caption || it.title || '';
  if (it.scheduledAt) { const d = new Date(it.scheduledAt); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); when.value = d.toISOString().slice(0, 16); }
  const consent = h('input', { type: 'checkbox' });
  const status = h('div', { class: 'meta' });
  const post = async (schedule) => {
    if (!online()) { toast('Posting needs Evidara accounts'); return; }
    if (!requireVerified('post')) return;
    if (!consent.checked) { toast('Confirm that no patient can be identified'); return; }
    let media;
    try {
      if (k === 'image') media = [{ type: 'image', dataUrl: await compress(v.blob) }];
      else if (driveReady()) { status.textContent = 'Uploading to your Google Drive…'; const r = await uploadToDrive(new File([v.blob], v.name, { type: v.blob.type }), p => (status.textContent = `Uploading: ${Math.round(p * 100)}%`)); media = [{ type: 'drive', id: r.id, mime: r.mime, name: r.name }]; }
      else { toast('Videos, audio and documents are posted through your Google Drive, which is not connected here'); return; }
      const publishAt = schedule && when.value ? new Date(when.value).toISOString() : undefined;
      const r = await api('/mposts', { method: 'POST', body: { kind: k === 'video' ? 'reel' : k === 'image' ? 'image' : 'thought', caption: caption.value.trim() || it.title, media, music: music.value.trim() ? { url: music.value.trim() } : null, tags: (caption.value.match(/#[\w-]{2,40}/g) || []).map(t => t.slice(1)), publishAt, noPatients: true } });
      Lib.update(it.id, { status: r.scheduled ? 'scheduled' : 'posted', scheduledAt: r.scheduled ? r.at : '', postId: r.id });
      toast(r.scheduled ? `Scheduled for ${new Date(r.at).toLocaleString()}` : 'Posted to your profile'); close(); after();
    } catch (e) { toast(e.message); status.textContent = ''; }
  };
  const close = sheet(it.title, h('div', { class: 'mini' }, stage,
    h('div', { class: 'meta' }, `${k} · ${size(v.blob.size)} · saved ${new Date(v.at).toLocaleString()} · stored in this browser`),
    h('h3', {}, 'Post or schedule'), caption, music,
    h('div', { class: 'row' }, h('label', { class: 'f' }, 'Schedule (optional)', when)),
    h('label', { class: 'row', style: 'gap:8px' }, consent, 'No patient can be identified in this file or caption'),
    status,
    h('div', { class: 'row', style: 'justify-content:space-between' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (!confirm('Remove this file from your Library?')) return; await idb.del(it.fileKey); Lib.remove(it.id); close(); after(); } }, 'Delete file'),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => post(true) }, 'Schedule'), h('button', { class: 'btn', type: 'button', onclick: () => post(false) }, 'Post now')))));
}
