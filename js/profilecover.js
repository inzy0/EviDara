// Profile cover: an image or a short looping video behind the profile header. Two fits:
//  - Fill: the media covers the whole header (cropped), with a focus point the owner chooses.
//  - Fit: the whole picture is shown, centred, over a blurred, enlarged copy of itself, so there are never empty bars.
// A darkening layer keeps the name and buttons readable on any picture. Video plays muted and looped, and only when
// the reader has not asked for reduced motion.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { api, uploadMedia } from './backend.js';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function media(c, cls, fit) {
  const style = `object-fit:${fit};object-position:${c.x ?? 50}% ${c.y ?? 50}%`;
  if (c.kind === 'video') {
    // Reduced motion: no playback, and '#t=0.1' makes the browser paint the first frame instead of a black box.
    const v = h('video', { class: cls, src: still() ? c.src + '#t=0.1' : c.src, muted: true, loop: true, playsinline: true, preload: 'metadata', style, 'aria-hidden': 'true', tabindex: '-1' });
    v.muted = true; v.defaultMuted = true;
    if (!still()) { v.autoplay = true; v.addEventListener('canplay', () => { if (v.paused) v.play?.().catch(() => {}); }); }
    return v;
  }
  return h('img', { class: cls, src: c.src, alt: '', decoding: 'async', style, 'aria-hidden': 'true' });
}

export function coverLayer(c) {
  if (!c?.src) return h('div', { class: 'pcover empty', 'aria-hidden': 'true' });
  const dim = Math.max(0, Math.min(85, c.dim ?? 45)) / 100;
  return h('div', { class: `pcover fit-${c.fit === 'contain' ? 'contain' : 'cover'}`, 'aria-hidden': 'true' },
    c.fit === 'contain' ? media(c, 'pcover-blur', 'cover') : null,
    media(c, 'pcover-media', c.fit === 'contain' ? 'contain' : 'cover'),
    h('div', { class: 'pcover-shade', style: `--dim:${dim}` }));
}

// The owner's editor: choose a file, pick Fill or Fit, move the focus, set the darkening, see it live, save.
export function openCoverEditor(current, wrap, sheet, onSaved) {
  const S = { kind: 'image', fit: 'cover', x: 50, y: 50, dim: 45, ...(current || {}) };
  const original = current ? { ...current } : null;
  const live = () => { const old = wrap.querySelector(':scope > .pcover'); const next = coverLayer(S.src ? S : null); old ? old.replaceWith(next) : wrap.prepend(next); wrap.classList.toggle('has-cover', !!S.src); };
  const status = h('p', { class: 'meta', 'aria-live': 'polite' }, S.src ? 'Adjust the cover below; the profile shows a live preview.' : 'Choose an image or a short video (up to 50 MB). Wide pictures (about 3:1) fit best.');
  const file = h('input', { type: 'file', accept: 'image/*,video/mp4,video/webm,video/quicktime', hidden: true, onchange: async () => {
    const f = file.files?.[0]; if (!f) return;
    if (!/^(image|video)\//.test(f.type)) { toast('Choose an image or a video'); return; }
    if (f.size > 50 * 1048576) { toast('That file is over 50 MB. Use a shorter or smaller video.'); return; }
    pick.disabled = true;
    try {
      const r = await uploadMedia(f, p => { status.textContent = `Uploading… ${Math.round(p * 100)}%`; });
      Object.assign(S, { src: r.src, kind: r.type === 'video' ? 'video' : 'image' }); live(); sync();
      status.textContent = `${S.kind === 'video' ? 'Video' : 'Image'} uploaded. Adjust the fit, then save.`;
    } catch (e) { status.textContent = e.message; toast(e.message); }
    pick.disabled = false; file.value = '';
  } });
  const pick = h('button', { class: 'btn small', type: 'button', onclick: () => file.click() }, icon('studio', 15), ' Choose image or video');
  const fitBtn = (v, label, hint) => h('button', { type: 'button', class: 'chip pick', 'aria-pressed': 'false', 'data-fit': v, title: hint, onclick: () => { S.fit = v; live(); sync(); } }, label);
  const fits = h('div', { class: 'chips', role: 'group', 'aria-label': 'How the cover fits' },
    fitBtn('cover', 'Fill (crop to fit)', 'Covers the whole header; parts outside the frame are cropped'),
    fitBtn('contain', 'Fit (show whole)', 'Shows the whole picture over a soft blurred fill'));
  const slider = (key, label, min, max) => {
    const out = h('output', {}, String(S[key]));
    const inp = h('input', { type: 'range', min, max, step: 1, value: S[key], 'aria-label': label, oninput: () => { S[key] = Number(inp.value); out.textContent = inp.value; live(); } });
    return h('label', { class: 'pcover-ctl' }, h('span', {}, label), inp, out);
  };
  const ctls = h('div', { class: 'pcover-ctls' }, slider('x', 'Focus left ↔ right (%)', 0, 100), slider('y', 'Focus top ↕ bottom (%)', 0, 100), slider('dim', 'Darken for readable text (%)', 0, 85));
  const sync = () => { fits.querySelectorAll('[data-fit]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fit === S.fit))); [fits, ctls, save, remove].forEach(el => { el.hidden = !S.src; }); };
  let saved = false;
  const save = h('button', { class: 'btn', type: 'button', onclick: async () => {
    save.disabled = true;
    try { const r = await api('/me/cover', { method: 'PUT', body: { cover: { src: S.src, kind: S.kind, fit: S.fit, x: S.x, y: S.y, dim: S.dim } } }); saved = true; onSaved?.(r.cover); toast('Cover saved'); close(); }
    catch (e) { toast(e.message); save.disabled = false; }
  } }, 'Save cover');
  const remove = h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => {
    if (!confirm('Remove the cover from your profile?')) return;
    try { await api('/me/cover', { method: 'PUT', body: { cover: null } }); saved = true; S.src = ''; live(); onSaved?.(null); toast('Cover removed'); close(); } catch (e) { toast(e.message); }
  } }, 'Remove cover');
  const close = sheet('Profile cover', h('div', { class: 'pcover-editor' }, status, h('div', { class: 'row' }, pick, file), fits, ctls,
    h('div', { class: 'row', style: 'justify-content:space-between;margin-top:10px' }, remove, save)));
  // Closing without saving puts the old cover back.
  close.el.__guard = () => { if (!saved) { Object.keys(S).forEach(k => delete S[k]); Object.assign(S, original || {}); live(); } return true; };
  sync();
}
