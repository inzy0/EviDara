// Public "understanding" layer for a study/article: see how individuals read and understood it, right on the text.
// Everyone can publish their own highlights, underlines, questions (?), commitments (!), notes, links and whole-
// section comments, anchored to a quote/section. A study page has two modes — Clean (just the paper, no editing) and
// Understanding (everyone's shared annotations, with a toolbar to add your own). Hover a mark to see who wrote it and
// what they thought; click a name to see just that person's understanding. A short screen-recorded walkthrough (you
// explaining the study, stored free and public) can be attached too. No AI writes any of this — entirely members' words.
import { h, toast, uid } from './util.js';
import { icon } from './icons.js';
import { online, user, api, openSignIn } from './backend.js';

// Patient-detail screen (mirrors the server) so nothing identifying is sent.
const PATIENT = [/\b\d{4}\s?\d{4}\s?\d{4}\b/, /\b(MRN|UHID|IP ?No|OPD ?No)\b/i, /\b(DOB|date of birth)\b/i, /\b\d{2}[\/-]\d{2}[\/-](19|20)\d{2}\b/, /\b[6-9]\d{9}\b/];
const screen = t => PATIENT.some(re => re.test(String(t || '')));
const blobToDataUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });

// Annotation kinds: [id, glyph, label, defaultColor]
export const KINDS = [
  ['highlight', '🖍', 'Highlight', '#ffd868'],
  ['underline', '＿', 'Underline', '#8cc8ff'],
  ['question', '?', 'Question — why?', '#ffb780'],
  ['commitment', '!', 'Commitment — I will…', '#8fe6a6'],
  ['note', '✎', 'Note', '#d6a8ff'],
  ['link', '🔗', 'Link', '#b9c2ff'],
];
const kindMeta = k => KINDS.find(x => x[0] === k) || KINDS[0];
// A stable colour per author so each person's marks read as "theirs".
const PALETTE = ['#ffd868', '#8cc8ff', '#8fe6a6', '#d6a8ff', '#ffb780', '#ff9fb0', '#b9c2ff', '#9fe0d6', '#f6c6ea', '#c6e7a1'];
function authorColor(id) { let x = 0; const s = String(id || ''); for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return PALETTE[x % PALETTE.length]; }
const initials = n => String(n || 'M').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || 'M';

// Wrap the first clean occurrence of `quote` inside `root` with a marker element. Skips text already inside a mark.
function markQuote(root, quote, attrs, klass) {
  const q = String(quote).replace(/\s+/g, ' ').trim(); if (q.length < 3) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest('mark.uann, .refchip, button, a')) continue;
    const t = node.nodeValue.replace(/\s+/g, ' '); const i = t.indexOf(q);
    if (i < 0 || node.nodeValue.length !== t.length) continue;
    const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + q.length);
    const m = document.createElement('mark'); m.className = klass;
    for (const [k, v] of Object.entries(attrs)) { if (k === 'style') m.setAttribute('style', v); else m.dataset[k] = v; }
    try { range.surroundContents(m); return m; } catch { return null; }
  }
  // Fallback: mark the whole paragraph that contains the quote.
  for (const p of root.querySelectorAll('p, td, li, h4')) {
    if (p.closest('mark.uann') || p.classList.contains('uann-para')) continue;
    if (p.textContent.replace(/\s+/g, ' ').includes(q)) {
      p.classList.add('uann-para', ...klass.split(/\s+/).filter(c => c && c !== 'uann'));
      for (const [k, v] of Object.entries(attrs)) { if (k === 'style') p.setAttribute('style', (p.getAttribute('style') || '') + ';' + v); else p.dataset[k] = v; }
      return p;
    }
  }
  return null;
}

function sectionTitleOf(node) { const el = node?.nodeType === 1 ? node : node?.parentElement; const sec = el?.closest('section'); return sec?.querySelector('h2, h3, h4')?.textContent?.trim() || ''; }

// ---------------------------------------------------------------------------
// Two reading modes for a study/article, shared by #paper and #article: Clean (just the text, no editing), My private
// notes (this device), and Public understanding (everyone's shared annotations, on the text). Clean is the default.
// Only one layer is live at a time; switching fully detaches the previous one so Clean is truly clean. Returns the
// switch + layer host as one element to place wherever the page wants it (above the reader `doc`).
export function readModeSwitch(doc, nctx) {
  const host = h('div', { class: 'readlayer' });
  let notesPanel = null, uPanel = null, mode = 'clean';
  const modes = [['clean', 'Clean reading'], ['notes', 'My private notes'], ['understand', 'Public understanding']];
  const seg = h('div', { class: 'seg small readmodes' }, ...modes.map(([m, l]) =>
    h('button', { type: 'button', 'data-m': m, class: m === mode ? 'on' : '', onclick: () => setMode(m) }, l)));
  const teardown = () => {
    if (notesPanel) { try { notesPanel.teardown?.(); } catch {} notesPanel.remove(); notesPanel = null; }
    if (uPanel) { try { uPanel.deactivate?.(); } catch {} uPanel.remove(); uPanel = null; }
    host.replaceChildren();
  };
  function setMode(m) {
    mode = m; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    teardown();
    if (m === 'notes') import('./notes.js').then(N => { if (mode !== 'notes') return; notesPanel = N.enableNotes(doc, nctx); host.append(notesPanel); }).catch(() => {});
    else if (m === 'understand') { uPanel = understandingPanel(doc, { key: nctx.key, title: nctx.title, href: nctx.href }); host.append(uPanel); uPanel.activate(); }
  }
  const wrap = h('div', { class: 'readmode-wrap' }, h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' }, h('span', { class: 'meta' }, 'Reading'), seg), host);
  // Re-apply the active layer's marks after the reader re-renders its text (e.g. the article level toggle).
  wrap.repaint = () => { if (uPanel) uPanel.repaint?.(); else if (notesPanel) notesPanel.apply?.(); };
  return wrap;
}

// ---------------------------------------------------------------------------
// The understanding panel. Mounts on a rendered reader `doc`. ctx = { key, title, href }.
// Returns a card element plus .activate()/.deactivate() to switch the on-text layer on and off.
export function understandingPanel(doc, ctx) {
  const card = h('div', { class: 'card understanding' });
  let data = [], editing = false, onlyUser = null, active = false;

  // shared hover tooltip
  const tip = h('div', { class: 'uann-tip', hidden: true });
  document.body.append(tip);
  const showTip = (el, an) => {
    const m = kindMeta(an.kind);
    tip.replaceChildren(
      h('div', { class: 'uann-tip-by' }, h('span', { class: 'av sm', style: `--c:${authorColor(an.userId)}` }, initials(an.name)),
        h('b', {}, an.name), an.verified ? h('span', { class: 'chip ok sm' }, 'Pro') : null, h('span', { class: 'uann-kind' }, m[1] + ' ' + m[2])),
      an.note ? h('div', { class: 'uann-tip-note' }, an.note) : null,
      an.href ? h('a', { class: 'linkbtn', href: an.href, target: /^https?:/.test(an.href) ? '_blank' : '', rel: 'noopener' }, an.href.slice(0, 60) + ' ↗') : null);
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    tip.style.top = `${r.bottom + document.scrollingElement.scrollTop + 6}px`;
    tip.style.left = `${Math.max(10, Math.min(window.innerWidth - tip.offsetWidth - 10, r.left + window.scrollX))}px`;
  };
  const hideTip = () => { tip.hidden = true; };

  // paint all annotations (or just one author's) onto the doc
  const clearMarks = () => {
    doc.querySelectorAll('mark.uann').forEach(m => m.replaceWith(...m.childNodes));
    doc.querySelectorAll('.uann-para').forEach(p => { p.classList.remove('uann-para', 'k-highlight', 'k-underline', 'k-question', 'k-commitment', 'k-note', 'k-link', 'mine'); p.removeAttribute('data-annot'); p.removeAttribute('data-by'); p.style.removeProperty('--hlc'); });
    doc.querySelectorAll('.uann-sec').forEach(s => s.remove());
    doc.normalize?.();
  };
  const paint = () => {
    clearMarks();
    const show = onlyUser ? data.filter(a => a.userId === onlyUser) : data;
    for (const an of show) {
      if (an.kind === 'section') { markSection(an); continue; }
      const col = an.color || authorColor(an.userId);
      const klass = 'uann k-' + an.kind + (an.mine ? ' mine' : '');
      markQuote(doc, an.quote, { annot: an.id, by: an.userId, style: `--hlc:${col}` }, klass);
    }
    // count badge per author shown
  };
  const markSection = an => {
    // attach a small comment chip under the matching section heading
    const heads = [...doc.querySelectorAll('section > h2, section > h3')];
    const head = heads.find(hh => hh.textContent.trim() === (an.section || '').trim()) || heads[0];
    if (!head) return;
    const chip = h('div', { class: 'uann-sec', 'data-annot': an.id, 'data-by': an.userId },
      h('span', { class: 'av sm', style: `--c:${authorColor(an.userId)}` }, initials(an.name)),
      h('b', {}, an.name), an.verified ? h('span', { class: 'chip ok sm' }, 'Pro') : null,
      h('span', {}, ' on this section: '), h('span', { class: 'uann-sec-note' }, an.note),
      an.mine ? h('button', { class: 'iconbtn xs', title: 'Remove', onclick: () => removeAnnot(an.id) }, icon('close', 12)) : null);
    head.after(chip);
  };

  // hover + click wiring on the doc (installed once)
  const onOver = e => { const el = e.target.closest('[data-annot]'); if (el && doc.contains(el)) { const an = data.find(a => a.id === el.dataset.annot); if (an) showTip(el, an); } };
  const onOut = e => { if (!e.relatedTarget || !tip.contains(e.relatedTarget)) hideTip(); };
  const onClick = e => {
    const el = e.target.closest('mark.uann, .uann-para'); if (!el || !doc.contains(el)) return;
    const an = data.find(a => a.id === el.dataset.annot); if (!an) return;
    onlyUser = onlyUser === an.userId ? null : an.userId; paint(); drawPanel();
  };

  // ---- add-annotation toolbar on selection (only in edit mode) ----
  const tipbar = h('div', { class: 'uann-bar', hidden: true, role: 'toolbar' });
  document.body.append(tipbar);
  let sel = null;
  const hideBar = () => { tipbar.hidden = true; sel = null; };
  async function addAnnot(kind) {
    if (!sel) return; const s = sel; hideBar(); window.getSelection()?.removeAllRanges();
    let note = '', href = '';
    if (kind === 'link') { const r = await composer({ title: 'Link this to a study or URL', noteLabel: 'Why it connects (optional)', askHref: true }); if (!r) return; note = r.note; href = r.href; }
    else if (kind !== 'highlight' && kind !== 'underline') { const r = await composer({ title: kindMeta(kind)[2], noteLabel: kind === 'question' ? 'What do you want to know — and why?' : kind === 'commitment' ? 'What will you do with this?' : 'Your note' }); if (!r || !r.note) return; note = r.note; }
    await publish({ kind, quote: s.text, section: s.section, note, href, color: kindMeta(kind)[3] });
  }
  const barBtns = () => KINDS.map(([id, glyph, label]) => h('button', { type: 'button', title: label, onmousedown: e => e.preventDefault(), onclick: () => addAnnot(id) }, glyph));
  tipbar.append(...barBtns());
  const onUp = () => setTimeout(() => {
    if (!editing) return hideBar();
    const s = window.getSelection(); const text = s && !s.isCollapsed ? s.toString().replace(/\s+/g, ' ').trim() : '';
    if (!text || text.length < 3 || text.length > 1500 || !doc.contains(s.anchorNode)) { hideBar(); return; }
    const r = s.getRangeAt(0).getBoundingClientRect();
    sel = { text, section: sectionTitleOf(s.anchorNode) };
    tipbar.hidden = false;
    tipbar.style.top = `${Math.max(8, r.top + document.scrollingElement.scrollTop - 46)}px`;
    tipbar.style.left = `${Math.min(window.innerWidth - 260, Math.max(8, r.left + window.scrollX + r.width / 2 - 130))}px`;
  }, 0);

  // ---- composer (Evidara's own, never window.prompt) ----
  function composer({ title = 'Add a note', noteLabel = 'Your note', value = '', askHref = false } = {}) {
    return new Promise(resolve => {
      let done = false; const finish = v => { if (done) return; done = true; m.remove(); resolve(v); };
      const ta = h('textarea', { rows: 3, maxlength: 3000, placeholder: noteLabel }); ta.value = value;
      const hrefIn = askHref ? h('input', { type: 'text', maxlength: 600, placeholder: 'https://… or paste a study link (#paper/… or #article/…)' }) : null;
      const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', onclick: e => { if (e.target === m) finish(null); } },
        h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, title), h('button', { class: 'iconbtn sm', type: 'button', onclick: () => finish(null) }, icon('close', 18))),
          askHref ? hrefIn : null, ta,
          h('p', { class: 'note' }, 'Published for everyone under this study. Your words only — no patient details.'),
          h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px' },
            h('button', { class: 'linkbtn', type: 'button', onclick: () => finish(null) }, 'Cancel'),
            h('button', { class: 'btn small', type: 'button', onclick: () => finish({ note: ta.value.trim(), href: hrefIn ? hrefIn.value.trim() : '' }) }, 'Publish'))));
      document.body.append(m); setTimeout(() => ta.focus(), 0);
    });
  }

  async function publish(an) {
    if (!online() || !user()) { openSignIn?.(); toast('Sign in to share your understanding'); return; }
    if (screen(an.quote) || screen(an.note)) { toast('Looks like patient details — remove them first.'); return; }
    try {
      const r = await api('/annotations', { method: 'POST', body: { key: ctx.key, title: ctx.title, ...an } });
      toast(r.awarded ? `Shared · +${r.awarded} credit${r.awarded > 1 ? 's' : ''}` : 'Shared');
      await load();
    } catch (e) { toast(e.message); }
  }
  async function removeAnnot(id) {
    if (!confirm('Remove your note?')) return;
    try { await api('/annotations/delete', { method: 'POST', body: { id } }); await load(); } catch (e) { toast(e.message); }
  }
  async function sectionComment() {
    const secs = [...doc.querySelectorAll('section > h2, section > h3')].map(hh => hh.textContent.trim()).filter(Boolean);
    const r = await composer({ title: 'Comment on a section', noteLabel: 'Your thoughts on a section — pick it below' });
    if (!r || !r.note) return;
    // let the member pick which section via a tiny follow-up
    const pick = await pickSection(secs); if (pick === null) return;
    await publish({ kind: 'section', quote: '', section: pick, note: r.note, color: '' });
  }
  function pickSection(secs) {
    return new Promise(resolve => {
      let done = false; const finish = v => { if (done) return; done = true; m.remove(); resolve(v); };
      const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', onclick: e => { if (e.target === m) finish(null); } },
        h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, 'Which section?'), h('button', { class: 'iconbtn sm', type: 'button', onclick: () => finish(null) }, icon('close', 18))),
          h('div', { class: 'col', style: 'gap:6px;max-height:50vh;overflow:auto' }, ...(secs.length ? secs : ['Abstract']).map(s => h('button', { class: 'btn ghost small', type: 'button', onclick: () => finish(s) }, s)))));
      document.body.append(m);
    });
  }

  // ---- load + render ----
  async function load() {
    if (!online()) { data = []; paint(); drawPanel(); return; }
    try { data = (await api('/annotations?key=' + encodeURIComponent(ctx.key))).annotations || []; }
    catch { data = []; }
    if (active) paint();
    drawPanel();
  }

  // Build the walkthrough recorder once so an in-progress recording survives panel redraws.
  const walkEl = walkthroughs(ctx);
  // people filter + grouped list + walkthroughs
  function drawPanel() {
    const byUser = new Map();
    for (const a of data) { const g = byUser.get(a.userId) || { name: a.name, verified: a.verified, n: 0, userId: a.userId }; g.n++; byUser.set(a.userId, g); }
    const people = [...byUser.values()].sort((x, y) => y.n - x.n);
    const chips = h('div', { class: 'uann-people' },
      h('button', { type: 'button', class: 'uann-chip' + (onlyUser ? '' : ' on'), onclick: () => { onlyUser = null; paint(); drawPanel(); } }, `Everyone (${data.length})`),
      ...people.map(pp => h('button', { type: 'button', class: 'uann-chip' + (onlyUser === pp.userId ? ' on' : ''), onclick: () => { onlyUser = onlyUser === pp.userId ? null : pp.userId; paint(); drawPanel(); } },
        h('span', { class: 'av sm', style: `--c:${authorColor(pp.userId)}` }, initials(pp.name)), pp.name, pp.verified ? h('span', { class: 'chip ok sm' }, 'Pro') : null, h('span', { class: 'meta' }, ` ${pp.n}`))));

    const shown = onlyUser ? data.filter(a => a.userId === onlyUser) : data;
    const list = shown.length ? h('ul', { class: 'uann-list' }, ...shown.slice(0, 400).map(a => {
      const m = kindMeta(a.kind);
      return h('li', { class: 'uann-row', onmouseenter: () => { const el = doc.querySelector(`[data-annot="${a.id}"]`); if (el) el.classList.add('flash'); }, onmouseleave: () => doc.querySelector(`[data-annot="${a.id}"]`)?.classList.remove('flash') },
        h('span', { class: 'uann-glyph', style: `--hlc:${a.color || authorColor(a.userId)}`, title: m[2] }, m[1]),
        h('div', { style: 'min-width:0' },
          h('div', { class: 'meta' }, a.name, a.verified ? ' · Verified pro' : '', a.section ? ' · ' + a.section : ''),
          a.quote ? h('blockquote', { class: 'quote', onclick: () => { const el = doc.querySelector(`[data-annot="${a.id}"]`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1500); } }, '“' + a.quote.slice(0, 160) + '”') : null,
          a.note ? h('div', {}, a.note) : null,
          a.href ? h('a', { class: 'linkbtn', href: a.href, target: /^https?:/.test(a.href) ? '_blank' : '', rel: 'noopener' }, a.href.slice(0, 60) + ' ↗') : null),
        a.mine ? h('button', { class: 'linkbtn danger', type: 'button', onclick: () => removeAnnot(a.id) }, 'Remove') : null);
    })) : h('div', { class: 'empty' }, onlyUser ? 'Nothing from this member yet.' : 'No shared understanding yet. Switch on “Add my understanding” and highlight the text.');

    const editToggle = h('button', { class: 'btn small' + (editing ? '' : ' ghost'), type: 'button', onclick: () => {
      if (!user()) { openSignIn?.(); toast('Sign in to add your understanding'); return; }
      editing = !editing; doc.classList.toggle('uann-editing', editing); drawPanel(); if (!editing) hideBar();
    } }, editing ? '✓ Adding — select text to annotate' : '✎ Add my understanding');

    card.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'How people understood this'), h('span', { class: 'meta' }, 'Individual perspectives · not peer-reviewed')),
      h('p', { class: 'meta' }, 'See how others read this study — highlights, questions, commitments and notes, right on the text. Hover a mark to read a person’s thinking; click it (or a name) to see just theirs. Add your own with the toolbar.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, editToggle,
        editing ? h('button', { class: 'btn small ghost', type: 'button', onclick: sectionComment }, 'Comment on a section') : null),
      editing ? h('p', { class: 'note' }, 'Select any text in the paper, then pick Highlight · Underline · ? (why) · ! (commitment) · Note · Link. Everything you add is public, under your name, and screened for patient details.') : null,
      chips, walkEl, list);
  }

  // activate/deactivate the on-text layer
  const activate = () => { active = true; paint(); doc.addEventListener('mouseover', onOver); doc.addEventListener('mouseout', onOut); doc.addEventListener('click', onClick); doc.addEventListener('mouseup', onUp); doc.addEventListener('touchend', onUp); };
  const deactivate = () => { active = false; editing = false; doc.classList.remove('uann-editing'); clearMarks(); hideBar(); hideTip(); doc.removeEventListener('mouseover', onOver); doc.removeEventListener('mouseout', onOut); doc.removeEventListener('click', onClick); doc.removeEventListener('mouseup', onUp); doc.removeEventListener('touchend', onUp); };
  document.addEventListener('mousedown', e => { if (!tipbar.contains(e.target)) { if (tipbar.hidden === false && !window.getSelection()?.toString()) hideBar(); } });

  // clean up tooltip/bar if the reader leaves the DOM
  const mo = new MutationObserver(() => { if (!document.body.contains(doc)) { tip.remove(); tipbar.remove(); mo.disconnect(); } });
  mo.observe(document.getElementById('view') || document.body, { childList: true, subtree: true });

  card.activate = activate; card.deactivate = deactivate; card.repaint = () => { if (active) paint(); };
  drawPanel(); load();
  return card;
}

// ---------------------------------------------------------------------------
// Walkthroughs: a short screen recording (you explaining the study), stored free in R2 and public.
function walkthroughs(ctx) {
  const wrap = h('div', { class: 'uann-walk' }, h('div', { class: 'rhead' }, h('h4', {}, 'Walkthroughs'), h('span', { class: 'meta' }, 'Members explaining this study')));
  const listEl = h('div', { class: 'uann-walk-list' }, h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading…'));
  const recWrap = h('div', {});
  wrap.append(recWrap, listEl);

  let rec = null, chunks = [], stream = null, blob = null, blobUrl = null, secs = 0, timer = null, mime = 'video/webm';
  const pickMime = () => ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || 'video/webm';
  const stopTracks = () => { try { stream?.getTracks().forEach(t => t.stop()); } catch {} stream = null; };
  const clearBlob = () => { if (blobUrl) URL.revokeObjectURL(blobUrl); blob = null; blobUrl = null; };

  async function start() {
    if (!user()) { openSignIn?.(); toast('Sign in to record a walkthrough'); return; }
    if (!navigator.mediaDevices?.getDisplayMedia) { toast('Screen recording is not supported in this browser.'); return; }
    try {
      const disp = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: true });
      let mic = null; try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {}
      const tracks = [...disp.getVideoTracks(), ...disp.getAudioTracks(), ...(mic ? mic.getAudioTracks() : [])];
      stream = new MediaStream(tracks);
      disp.getVideoTracks()[0].addEventListener('ended', stop); // user hits the browser "Stop sharing"
      mime = pickMime(); clearBlob(); chunks = []; secs = 0;
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_000_000 });
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => { stopTracks(); clearInterval(timer); blob = new Blob(chunks, { type: mime }); blobUrl = URL.createObjectURL(blob); draw(); };
      rec.start(1000);
      timer = setInterval(() => { secs++; if (secs >= 300 || (blobSize() > 58e6)) stop(); else draw(); }, 1000);
      draw();
    } catch (e) { toast('Could not start screen recording: ' + (e.message || e.name)); }
  }
  const blobSize = () => chunks.reduce((n, c) => n + (c.size || 0), 0);
  function stop() { try { if (rec && rec.state !== 'inactive') rec.stop(); } catch {} }

  async function publish() {
    if (!blob) return;
    if (blob.size > 60e6) { toast('Recording too large (~60 MB max). Record a shorter clip.'); return; }
    const title = (recWrap.querySelector('input')?.value || '').trim();
    if (screen(title)) { toast('Remove patient details from the title.'); return; }
    const btn = recWrap.querySelector('.pubwalk'); if (btn) { btn.disabled = true; btn.textContent = 'Uploading…'; }
    try {
      const video = await blobToDataUrl(blob);
      const r = await api('/walkthrough', { method: 'POST', body: { key: ctx.key, title, secs, video } });
      toast(r.awarded ? `Published · +${r.awarded} credits` : 'Published');
      clearBlob(); draw(); await loadList();
    } catch (e) { toast(e.message); if (btn) { btn.disabled = false; btn.textContent = 'Publish walkthrough'; } }
  }

  function draw() {
    const recording = !!rec && rec.state === 'recording';
    recWrap.replaceChildren(
      recording
        ? h('div', { class: 'row' }, h('span', { class: 'rec-dot' }), h('span', { class: 'meta' }, `Recording your screen… ${secs}s`), h('button', { class: 'btn small', type: 'button', onclick: stop }, '■ Stop'))
        : blobUrl
          ? h('div', { class: 'col', style: 'gap:8px' }, h('video', { src: blobUrl, controls: true, class: 'uann-video' }),
              h('input', { type: 'text', maxlength: 300, placeholder: 'Title (optional) — what you explain' }),
              h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn small pubwalk', type: 'button', onclick: publish }, 'Publish walkthrough'),
                h('button', { class: 'linkbtn', type: 'button', onclick: () => { clearBlob(); draw(); } }, 'Discard')))
          : h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: start }, 'Record a walkthrough'),
              h('span', { class: 'meta' }, 'Share your screen + mic and explain the study (up to 5 min). Public & free.')));
  }

  async function loadList() {
    if (!online()) { listEl.replaceChildren(h('p', { class: 'meta' }, 'Walkthroughs appear once the Evidara server is connected.')); return; }
    try {
      const ws = (await api('/walkthroughs?key=' + encodeURIComponent(ctx.key))).walkthroughs || [];
      listEl.replaceChildren(...(ws.length ? ws.map(w => h('div', { class: 'uann-walk-item card' },
        h('div', { class: 'reflect-by' }, h('span', { class: 'av sm', style: `--c:${authorColor(w.id)}` }, initials(w.name)), h('b', {}, w.name),
          w.verified ? h('span', { class: 'chip ok sm' }, 'Verified pro') : h('span', { class: 'chip sm' }, 'Member'),
          w.secs ? h('span', { class: 'meta' }, `${Math.floor(w.secs / 60)}:${String(w.secs % 60).padStart(2, '0')}`) : null,
          h('span', { class: 'meta' }, new Date(w.at).toLocaleDateString())),
        w.title ? h('div', { class: 'uann-walk-title' }, w.title) : null,
        h('video', { src: w.url, controls: true, preload: 'none', class: 'uann-video' }),
        w.mine ? h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm('Remove your walkthrough?')) return; try { await api('/walkthrough/delete', { method: 'POST', body: { id: w.id } }); await loadList(); } catch (e) { toast(e.message); } } }, 'Remove') : null))
        : [h('div', { class: 'empty' }, 'No walkthroughs yet. Record one to explain this study in your own words.')]));
    } catch (e) { listEl.replaceChildren(h('p', { class: 'meta' }, 'Could not load walkthroughs: ' + e.message)); }
  }

  draw(); loadList();
  return wrap;
}
