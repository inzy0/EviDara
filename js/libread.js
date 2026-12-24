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
  const toc = h('nav', { class: 'lr-toc', 'aria-label': 'Contents', hidden: true });
  if (isHtml) {
    frame = h('iframe', { class: 'lr-frame', title: it.title || 'Chapter', sandbox: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals', referrerpolicy: 'no-referrer' });
    frame.srcdoc = await v.blob.text();
    const fit = () => { try { const d = frame.contentDocument; if (!d) return; d.querySelectorAll('a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; }); frame.style.height = Math.max(600, d.documentElement.scrollHeight + 24) + 'px'; } catch {} };
    frame.addEventListener('load', () => { fit(); try { new ResizeObserver(fit).observe(frame.contentDocument.body); } catch {} setTimeout(fit, 800); buildToc(frame, toc); });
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
  box.append(bar, h('div', { class: 'lr-body' }, toc, h('div', { class: 'lr-stage' }, stage)));
  addEventListener('hashchange', () => URL.revokeObjectURL(url), { once: true });
}

// Contents sidebar for a chapter page: its sections (h2) with their sub-parts (h3) opening under the section being
// read. Click scrolls the page to the heading; the current section is highlighted as you scroll.
function buildToc(frame, toc) {
  let d; try { d = frame.contentDocument; } catch { return; }
  if (!d) return;
  const text = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
  let tops = [...d.querySelectorAll('h2')];
  let subSel = 'h3';
  if (tops.length < 2) { tops = [...d.querySelectorAll('h3')]; subSel = null; }
  if (tops.length < 2) { toc.hidden = true; toc.closest('.lr-body')?.classList.remove('has-toc'); return; }
  const goTo = el => { const y = frame.getBoundingClientRect().top + scrollY + el.getBoundingClientRect().top - 70; scrollTo({ top: y, behavior: 'smooth' }); };
  const link = (el, cls) => h('a', { class: cls, href: '#', title: text(el), onclick: e => { e.preventDefault(); goTo(el); } }, text(el).slice(0, 90));
  const entries = tops.map((el, i) => {
    const end = tops[i + 1];
    const subs = subSel ? [...d.querySelectorAll(subSel)].filter(x => (el.compareDocumentPosition(x) & 4) && (!end || (end.compareDocumentPosition(x) & 2))) : [];
    const li = h('li', {}, link(el, 'lr-toc-a'), subs.length ? h('ol', { class: 'lr-toc-sub' }, ...subs.slice(0, 40).map(x => h('li', {}, link(x, 'lr-toc-s')))) : null);
    return { el, li };
  });
  const title = d.querySelector('h1');
  toc.replaceChildren(h('div', { class: 'lr-toc-h' }, 'Contents'), title ? h('a', { class: 'lr-toc-t', href: '#', onclick: e => { e.preventDefault(); scrollTo({ top: 0, behavior: 'smooth' }); } }, text(title).slice(0, 80)) : null, h('ol', {}, ...entries.map(x => x.li)));
  toc.hidden = false; toc.closest('.lr-body')?.classList.add('has-toc');
  let cur = -1;
  const spy = () => {
    if (!frame.isConnected) { removeEventListener('scroll', spy); return; }
    const off = frame.getBoundingClientRect().top;
    let k = 0; entries.forEach((x, i) => { if (off + x.el.getBoundingClientRect().top < 120) k = i; });
    if (k === cur) return; cur = k;
    entries.forEach((x, i) => x.li.classList.toggle('on', i === k));
    const a = entries[k].li.querySelector('.lr-toc-a'); const r = a.getBoundingClientRect(), t = toc.getBoundingClientRect();
    if (r.top < t.top || r.bottom > t.bottom) a.scrollIntoView({ block: 'nearest' });
  };
  addEventListener('scroll', spy, { passive: true }); spy();
}
