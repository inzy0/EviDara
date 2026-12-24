// Read a saved My Library file as a page inside Evidara (#read/<itemId>) instead of downloading it: hub chapters and
// other HTML open in a sandboxed frame (no scripts run), PDFs in the browser's viewer, images/video/audio inline.
// The file itself stays in this browser (IndexedDB); Download is still offered as a secondary action.
import { h, toast } from './util.js';
import { idb } from './idb.js';
import * as Lib from './library.js';

const view = document.getElementById('view');

export async function readPage([id] = []) {
  const it = Lib.all().find(x => x.id === id);
  const back = h('a', { class: 'btn small ghost', href: '#library' }, '← My Library');
  const box = h('section', { class: 'section wide lr-page' });
  view.append(box);
  if (!it) { box.append(back, h('div', { class: 'empty' }, 'This Library item was not found.')); return; }
  const v = it.fileKey ? await idb.get(it.fileKey) : null;
  if (!v) { box.append(back, h('div', { class: 'empty' }, 'The file for this item is not stored in this browser. It stays in the browser where it was saved.', it.link && /^#/.test(it.link) ? h('p', {}, h('a', { class: 'btn small', href: it.link }, 'Rebuild it in the Research hub')) : null)); return; }
  const type = v.blob.type || it.mime || '';
  const isHtml = /html/.test(type) || /\.html?$/i.test(v.name || '');
  const url = URL.createObjectURL(v.blob);
  let frame = null, stage;
  if (isHtml) {
    frame = h('iframe', { class: 'lr-frame', title: it.title || 'Chapter', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals', referrerpolicy: 'no-referrer' });
    frame.srcdoc = await v.blob.text();
    const fit = () => { try { const d = frame.contentDocument; if (!d) return; d.querySelectorAll('a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; }); frame.style.height = Math.max(600, d.documentElement.scrollHeight + 24) + 'px'; } catch {} };
    frame.addEventListener('load', () => { fit(); try { new ResizeObserver(fit).observe(frame.contentDocument.body); } catch {} setTimeout(fit, 800); });
    stage = frame;
  } else if (type === 'application/pdf') stage = h('iframe', { class: 'lr-frame lr-pdf', title: it.title || 'PDF', src: url });
  else if (/^image\//.test(type)) stage = h('img', { class: 'lr-media', src: url, alt: it.title || '' });
  else if (/^video\//.test(type)) stage = h('video', { class: 'lr-media', src: url, controls: true, playsinline: true });
  else if (/^audio\//.test(type)) stage = h('audio', { src: url, controls: true });
  else stage = h('div', { class: 'empty' }, 'This file type cannot be shown as a page. Use Download to open it in another app.');
  const bar = h('div', { class: 'lr-bar' }, back,
    h('div', { class: 'lr-title' }, h('strong', {}, it.title || v.name || 'Library file'), h('span', { class: 'meta' }, ` · ${it.kind || 'file'} · stored in this browser`)),
    h('div', { class: 'row' },
      frame ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { toast('Printing is not available here'); } } }, 'Print / Save PDF') : null,
      it.status !== 'posted' ? h('button', { class: 'btn small', type: 'button', onclick: async () => { const { postSheet } = await import('./mediastore.js'); postSheet(it); } }, 'Push to Evidara') : null,
      h('a', { class: 'btn small ghost', href: url, download: v.name || 'file' }, 'Download')));
  box.append(bar, h('div', { class: 'lr-stage' }, stage));
  addEventListener('hashchange', () => URL.revokeObjectURL(url), { once: true });
}
