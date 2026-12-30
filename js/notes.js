// Highlights and notes while reading: select text in the paper reader, highlight it (choose a colour), and add your
// own notes in Evidara's own composer (never the browser's prompt). Each highlight can hold several comments, and can
// be interlinked to other highlights/notes to build a topic map you can see as a tree. Saved on this device, shown
// again every time you open the paper, exportable as Markdown. No AI writes any of this — it is entirely your words.
import { h, toast, download, uid } from './util.js';
import { icon } from './icons.js';

const K = 'evd:notes';
// Highlight colours. [id, swatch, label]. The first is the default.
export const COLORS = [['y', '#ffd868', 'Yellow'], ['g', '#8fe6a6', 'Green'], ['b', '#8cc8ff', 'Blue'], ['p', '#d6a8ff', 'Purple'], ['r', '#ff9fb0', 'Pink'], ['o', '#ffb780', 'Orange']];
const colorSwatch = id => (COLORS.find(c => c[0] === id) || COLORS[0])[1];
const colorLabel = id => (COLORS.find(c => c[0] === id) || COLORS[0])[2];
// Mark styles. [id, glyph, label, markClass]. highlight fills, underline underlines, strike strikes through,
// question flags a doubt (?), important flags a key point (!).
export const STYLES = [['highlight', '🖍', 'Highlight', ''], ['underline', '＿', 'Underline', 'ul'], ['strike', '🚫', 'Strikethrough', 'st'], ['question', '❓', 'Question / doubt', 'q'], ['important', '❗', 'Important', 'imp']];
const STYLE_CLASSES = ['ul', 'st', 'q', 'imp'];
const styleClass = s => (STYLES.find(x => x[0] === s) || STYLES[0])[3];
const styleLabel = s => (STYLES.find(x => x[0] === s) || STYLES[0])[2];
let defColor = (() => { try { return localStorage.getItem('evd:notecolor') || 'y'; } catch { return 'y'; } })();
const setDefColor = c => { defColor = c; try { localStorage.setItem('evd:notecolor', c); } catch {} };

const read = () => { try { const v = JSON.parse(localStorage.getItem(K) || '[]'); return Array.isArray(v) ? v.filter(n => n && typeof n.quote === 'string').map(migrate) : []; } catch { return []; } };
const write = v => { try { localStorage.setItem(K, JSON.stringify(v)); return true; } catch { toast('This device is out of storage for notes'); return false; } };
// Old notes had a single `note` string; new notes keep a `comments` array and a `color`/`links`.
function migrate(n) {
  if (!n.comments) n.comments = n.note ? [{ id: uid(), text: n.note, at: n.edited || n.at }] : [];
  if (!n.color) n.color = 'y';
  if (!n.style) n.style = 'highlight';
  if (!Array.isArray(n.links)) n.links = [];
  return n;
}
export const allNotes = () => read();
export const notesFor = key => read().filter(n => n.key === key);
export const noteById = id => read().find(n => n.id === id);

export function addNote(n) {
  const list = read();
  const x = { id: uid(), at: Date.now(), color: defColor, style: 'highlight', comments: [], links: [], ...n };
  list.unshift(x); write(list.slice(0, 4000));
  import('./stats.js').then(S => S.track('feature', x.comments.length ? 'added a note' : 'highlighted text')).catch(() => {});
  return x;
}
export function deleteNote(id) {
  const list = read().filter(n => n.id !== id);
  for (const n of list) if (n.links?.includes(id)) n.links = n.links.filter(l => l !== id);
  write(list);
}
export function setColor(id, color) { const list = read(); const x = list.find(n => n.id === id); if (x) { x.color = color; write(list); } }
export function setStyle(id, style) { const list = read(); const x = list.find(n => n.id === id); if (x) { x.style = style; write(list); } }
export function addComment(id, text) { const t = String(text || '').trim(); if (!t) return null; const list = read(); const x = list.find(n => n.id === id); if (!x) return null; const c = { id: uid(), text: t, at: Date.now() }; x.comments.push(c); write(list); return c; }
export function updateComment(noteId, commentId, text) { const list = read(); const x = list.find(n => n.id === noteId); const c = x?.comments.find(c => c.id === commentId); if (c) { c.text = String(text || '').trim(); c.edited = Date.now(); write(list); } }
export function deleteComment(noteId, commentId) { const list = read(); const x = list.find(n => n.id === noteId); if (x) { x.comments = x.comments.filter(c => c.id !== commentId); write(list); } }
// Interlink two notes (bidirectional).
export function linkNotes(a, b) { if (a === b) return; const list = read(); const x = list.find(n => n.id === a), y = list.find(n => n.id === b); if (!x || !y) return; if (!x.links.includes(b)) x.links.push(b); if (!y.links.includes(a)) y.links.push(a); write(list); }
export function unlinkNotes(a, b) { const list = read(); const x = list.find(n => n.id === a), y = list.find(n => n.id === b); if (x) x.links = x.links.filter(l => l !== b); if (y) y.links = y.links.filter(l => l !== a); write(list); }

function buildMarkdown(list) {
  const by = new Map(); for (const n of list) { if (!by.has(n.key)) by.set(n.key, []); by.get(n.key).push(n); }
  const titleOf = id => { const x = list.find(n => n.id === id); return x ? `“${x.quote.slice(0, 60)}”` : null; };
  const out = ['# My Evidara highlights and notes', '', `Exported ${new Date().toLocaleString()}`];
  for (const [key, ns] of by) {
    const n0 = ns[0];
    out.push('', `## ${n0.title || key}`, `${[n0.journal, n0.year, n0.doi ? 'https://doi.org/' + n0.doi : ''].filter(Boolean).join(' · ')}`);
    for (const n of ns.slice().reverse()) {
      out.push('', `> ${n.quote}`);
      if (n.section) out.push(`_${n.section}_`);
      for (const c of n.comments) out.push(`- ${c.text}`);
      const links = (n.links || []).map(titleOf).filter(Boolean);
      if (links.length) out.push(`↔ Linked to: ${links.join('; ')}`);
    }
  }
  return out.join('\n');
}
export const toMarkdown = buildMarkdown;
export const exportNotes = (list, name = 'evidara-notes') => download(`${name}.md`, buildMarkdown(list), 'text/markdown');

// Wrap the first occurrence of `quote` inside `root` in a <mark>, when it sits inside one text node.
function markText(root, quote, id, color, style = 'highlight') {
  const q = String(quote).replace(/\s+/g, ' ').trim(); if (q.length < 3) return false;
  const sc = styleClass(style);
  const paint = el => { el.dataset.note = id; el.style.setProperty('--hlc', colorSwatch(color)); el.classList.remove(...STYLE_CLASSES); if (sc) el.classList.add(sc); };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest('mark.hl, .refchip, button')) continue;
    const t = node.nodeValue.replace(/\s+/g, ' '); const i = t.indexOf(q);
    if (i < 0 || node.nodeValue.length !== t.length) continue;
    const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + q.length);
    const m = document.createElement('mark'); m.className = 'hl' + (sc ? ' ' + sc : ''); paint(m);
    try { range.surroundContents(m); return m; } catch { return false; }
  }
  for (const p of root.querySelectorAll('p, td, li')) if (p.textContent.replace(/\s+/g, ' ').includes(q)) { p.classList.add('hl-para'); paint(p); return p; }
  return false;
}
function recolor(doc, id, color) { doc.querySelectorAll(`[data-note="${id}"]`).forEach(el => el.style.setProperty('--hlc', colorSwatch(color))); }
function restyle(doc, id, style) { const sc = styleClass(style); doc.querySelectorAll(`[data-note="${id}"]`).forEach(el => { el.classList.remove(...STYLE_CLASSES); if (sc) el.classList.add(sc); }); }
function unmark(doc, id) { doc.querySelectorAll(`[data-note="${id}"]`).forEach(el => { if (el.tagName === 'MARK') el.replaceWith(...el.childNodes); else if (el.classList.contains('pinmark')) el.remove(); else { el.classList.remove('hl-para', ...STYLE_CLASSES); delete el.dataset.note; el.style.removeProperty('--hlc'); } }); }

// ---------- floating colour picker (shared) ----------
function colorRow(current, onPick) {
  const row = h('div', { class: 'notecolors', role: 'radiogroup', 'aria-label': 'Highlight colour' },
    ...COLORS.map(([id, sw, label]) => h('button', { type: 'button', class: 'noteswatch' + (id === current ? ' on' : ''), style: `--sw:${sw}`, title: label, 'aria-label': label, 'aria-checked': String(id === current), 'data-c': id, onclick: () => { row.querySelectorAll('.noteswatch').forEach(b => b.classList.toggle('on', b.dataset.c === id)); onPick(id); } })));
  return row;
}
// ---------- style picker (highlight / underline / strikethrough) ----------
function styleRow(current, onPick) {
  const row = h('div', { class: 'notestyles seg small', role: 'radiogroup', 'aria-label': 'Mark style' },
    ...STYLES.map(([id, glyph, label]) => h('button', { type: 'button', class: id === current ? 'on' : '', title: label, 'aria-label': label, 'aria-checked': String(id === current), 'data-s': id, onclick: () => { row.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === id)); onPick(id); } }, glyph + ' ' + label)));
  return row;
}

// ---------- the Evidara note composer (replaces the browser prompt) ----------
// Returns a promise of { text, color } or null if cancelled. Anchored near a rect when given.
function composer({ rect, color = defColor, style = 'highlight', value = '', title = 'Add a note', confirm = 'Save note', withStyle = true, placeholder = 'Write your note — your words, kept on this device…' } = {}) {
  return new Promise(resolve => {
    let picked = color, pickedStyle = style, done = false;
    const finish = v => { if (done) return; done = true; document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown, true); box.remove(); resolve(v); };
    const ta = h('textarea', { rows: placeholder.length > 60 ? 4 : 3, maxlength: 4000, placeholder }); ta.value = value;
    const cRow = colorRow(picked, id => { picked = id; setDefColor(id); });
    const sRow = withStyle ? styleRow(pickedStyle, s => { pickedStyle = s; }) : null;
    const box = h('div', { class: 'card notecomposer', role: 'dialog', 'aria-label': title },
      h('div', { class: 'notecomp-head' }, h('b', {}, title), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: () => finish(null) }, icon('close', 16))),
      h('div', { class: 'meta' }, 'Colour'), cRow, withStyle ? h('div', { class: 'meta' }, 'Style') : null, sRow, ta,
      h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px' },
        h('button', { class: 'linkbtn', type: 'button', onclick: () => finish(null) }, 'Cancel'),
        h('button', { class: 'btn small', type: 'button', onclick: () => finish({ text: ta.value.trim(), color: picked, style: pickedStyle }) }, confirm)));
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finish({ text: ta.value.trim(), color: picked, style: pickedStyle }); } };
    const onDown = e => { if (!box.contains(e.target)) finish(null); };
    document.body.append(box);
    if (rect) { box.style.top = `${Math.max(window.scrollY + 12, Math.min(window.scrollY + window.innerHeight - box.offsetHeight - 12, rect.bottom + window.scrollY + 8))}px`; box.style.left = `${Math.max(12, Math.min(window.innerWidth - box.offsetWidth - 12, rect.left + window.scrollX))}px`; }
    else box.classList.add('centred');
    setTimeout(() => { document.addEventListener('keydown', onKey, true); document.addEventListener('mousedown', onDown, true); ta.focus(); }, 0);
  });
}

// ---------- link picker ----------
function linkPicker(fromId) {
  return new Promise(resolve => {
    const others = read().filter(n => n.id !== fromId);
    let done = false; const finish = v => { if (done) return; done = true; m.remove(); resolve(v); };
    const q = h('input', { type: 'search', placeholder: 'Search your highlights to link…', 'aria-label': 'Search highlights' });
    const listEl = h('div', { class: 'linklist' });
    const draw = () => { const term = q.value.trim().toLowerCase();
      const rows = others.filter(n => !term || n.quote.toLowerCase().includes(term) || (n.title || '').toLowerCase().includes(term) || n.comments.some(c => c.text.toLowerCase().includes(term)));
      listEl.replaceChildren(...(rows.length ? rows.slice(0, 60).map(n => h('button', { type: 'button', class: 'linkrow', onclick: () => finish(n.id) },
        h('span', { class: 'swatchdot', style: `--sw:${colorSwatch(n.color)}` }), h('span', {}, h('b', {}, `“${n.quote.slice(0, 80)}”`), h('span', { class: 'meta' }, ` · ${n.title || n.key}`)))) : [h('div', { class: 'meta', style: 'padding:10px' }, 'No other highlights yet. Make highlights on this or other papers, then link them.')])); };
    q.addEventListener('input', draw); draw();
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Link to another note', onclick: e => { if (e.target === m) finish(null); } },
      h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, 'Link this to another highlight'), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: () => finish(null) }, icon('close', 18))),
        h('p', { class: 'meta' }, 'Connect related ideas across papers. Linked highlights show up together in your topic tree.'), q, listEl));
    document.body.append(m); setTimeout(() => q.focus(), 0);
  });
}

// ---------- turn a rendered reader into a highlightable one ----------
// ctx = { key, title, journal, year, doi, href }
export function enableNotes(doc, ctx) {
  const panel = h('details', { class: 'card notespanel' });
  const tip = h('div', { class: 'hltip', hidden: true, role: 'toolbar', 'aria-label': 'Highlight' });
  document.body.append(tip);
  const sectionOf = node => { const el = node?.nodeType === 1 ? node : node?.parentElement; const sec = el?.closest('section, .artsec'); return sec?.querySelector('h2, h3')?.textContent || ''; };
  const apply = () => {
    for (const n of notesFor(ctx.key)) {
      if (doc.querySelector(`[data-note="${n.id}"]`)) continue;
      if (n.kind === 'section') continue;
      if (n.kind === 'pin') placePin(n);
      else markText(doc, n.quote, n.id, n.color, n.style);
    }
    renderSectionZones();
  };
  const flash = el => { if (!el) return; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); };

  // ---- "✱ Comment anywhere": drop a floating personal comment at any point in the text ----
  // A persistent floating button is always on the reader; turn it on, then click anywhere in the whole paper to drop
  // a comment. Comments stay put until you change or delete them.
  let pinMode = false;
  const fab = h('button', { class: 'notefab', type: 'button', title: 'Drop a comment anywhere in this paper', 'aria-pressed': 'false' }, '✱ Comment');
  fab.addEventListener('click', () => { if (eraser) setEraser(false); setPinMode(!pinMode); });
  document.body.append(fab);
  const setPinMode = on => {
    pinMode = on; doc.classList.toggle('pinning', on);
    fab.classList.toggle('on', on); fab.setAttribute('aria-pressed', String(on)); fab.textContent = on ? '✱ Click in the text · Esc to stop' : '✱ Comment';
    drawPanel(); if (on) toast('Click anywhere in the text to drop a comment');
  };
  const onEscPin = e => { if (e.key === 'Escape' && pinMode) { e.stopPropagation(); setPinMode(false); } };
  document.addEventListener('keydown', onEscPin, true);
  const pinEl = n => { const el = document.createElement('span'); el.className = 'pinmark'; el.dataset.note = n.id; el.textContent = '✱'; el.title = 'Your comment'; el.style.setProperty('--hlc', colorSwatch(n.color)); return el; };
  function placePin(n) {
    if (doc.querySelector(`[data-note="${n.id}"]`)) return;
    if (n.quote && n.quote.length >= 3) {
      const target = n.quote.replace(/\s+/g, ' ');
      const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT); let node;
      while ((node = walker.nextNode())) {
        if (node.parentElement?.closest('mark.hl, .pinmark, button, .secnote-zone')) continue;
        const i = node.nodeValue.replace(/\s+/g, ' ').indexOf(target);
        if (i < 0) continue;
        try { const r = document.createRange(); r.setStart(node, Math.min(i + target.length, node.nodeValue.length)); r.collapse(true); r.insertNode(pinEl(n)); return true; } catch { /* try next */ }
      }
    }
    const blocks = Array.from(doc.querySelectorAll('p, li, h2, h3, h4, td, blockquote')).filter(b => !b.closest('.secnote-zone'));
    const b = n.block ? blocks.find(x => x.textContent.replace(/\s+/g, ' ').trim().slice(0, 48) === n.block) : null;
    (b || doc).append(pinEl(n));
    return true;
  }
  async function placePinFromClick(e) {
    if (!pinMode) return;
    if (e.target.closest('[data-note]')) return;                 // clicking an existing pin opens it
    const selc = window.getSelection(); if (selc && !selc.isCollapsed) return; // text selected → selection toolbar handles it
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
    else if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(e.clientX, e.clientY); if (c) { range = document.createRange(); range.setStart(c.offsetNode, c.offset); } }
    if (!range || !doc.contains(range.startContainer)) return;
    const node = range.startContainer, off = range.startOffset;
    const block = (node.nodeType === 1 ? node : node.parentElement)?.closest('p, li, h2, h3, h4, td, blockquote');
    const snippet = node.nodeType === 3 ? node.nodeValue.slice(Math.max(0, off - 28), off).replace(/\s+/g, ' ').trim() : '';
    const blockKey = (block?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48);
    e.preventDefault();
    const res = await composer({ title: 'Comment anywhere — your personal view', confirm: 'Add comment', withStyle: false, placeholder: 'Your personal view — a floating comment dropped right here. Your words, kept on this device.' });
    if (!res || !res.text) return;
    const n = addNote({ key: ctx.key, title: ctx.title, journal: ctx.journal, year: ctx.year, doi: ctx.doi, href: ctx.href || '', kind: 'pin', quote: snippet, block: blockKey, section: sectionOf(node), color: res.color, style: 'highlight', comments: [{ id: uid(), text: res.text, at: Date.now() }] });
    placePin(n); drawPanel(); toast('Comment added');
  }
  doc.addEventListener('click', placePinFromClick);

  // ---- per-section comment boxes: your understanding / review / questions on a whole section ----
  const sectionEls = () => Array.from(doc.querySelectorAll('section, .artsec')).filter(s => s.querySelector('h2, h3, h4') && !s.closest('.secnote-zone'));
  const anchorOf = s => s.id || (s.querySelector('h2, h3, h4')?.textContent || '').trim();
  const titleOf = s => (s.querySelector('h2, h3, h4')?.textContent || '').trim();
  const sectionNotesFor = (anchor, title) => notesFor(ctx.key).filter(n => n.kind === 'section' && ((n.anchor && n.anchor === anchor) || (n.section && n.section === title)));
  function renderSectionZones() {
    doc.querySelectorAll('.secnote-zone').forEach(z => z.remove());
    for (const s of sectionEls()) {
      const anchor = anchorOf(s), title = titleOf(s);
      const mine = sectionNotesFor(anchor, title);
      const zone = h('div', { class: 'secnote-zone' },
        ...mine.map(n => sectionCard(n)),
        h('button', { class: 'secnote-add', type: 'button', onclick: () => addSectionNote(title, anchor) }, `＋ Your understanding of “${(title || 'this section').slice(0, 42)}”`));
      s.append(zone);
    }
  }
  function sectionCard(n) {
    const sc = styleClass(n.style); const glyph = (STYLES.find(x => x[0] === n.style) || [])[1] || '';
    const card = h('div', { class: 'secnote' + (sc ? ' ' + sc : ''), style: `--hlc:${colorSwatch(n.color)}`, 'data-note': n.id });
    const links = (n.links || []).map(noteById).filter(Boolean);
    card.replaceChildren(
      h('div', { class: 'secnote-head' }, h('span', { class: 'secnote-glyph' }, glyph || '💬'),
        h('b', {}, n.style && n.style !== 'highlight' ? styleLabel(n.style) : 'Understanding'),
        h('span', { class: 'spacer' }), h('span', { class: 'meta' }, new Date(n.at).toLocaleDateString())),
      ...(n.comments.length ? n.comments.map(c => h('p', { class: 'secnote-text' }, c.text)) : [h('p', { class: 'meta' }, 'No text yet.')]),
      links.length ? h('div', { class: 'secnote-links' }, h('span', { class: 'meta' }, '↔ '), ...links.map(l => l.key === ctx.key
        ? h('button', { class: 'linkbtn', type: 'button', onclick: () => { const el = doc.querySelector(`[data-note="${l.id}"]`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash(el); } }, `“${(l.quote || l.comments?.[0]?.text || 'note').slice(0, 36)}”`)
        : h('a', { class: 'linkbtn', href: l.href || `#paper/${encodeURIComponent(l.key)}/read` }, `“${(l.quote || 'note').slice(0, 36)}” ↗`))) : null,
      h('div', { class: 'row secnote-tools' },
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { const r = await composer({ title: 'Add to your understanding', confirm: 'Add', color: n.color, style: n.style }); if (r && r.text) { addComment(n.id, r.text); if (r.color !== n.color) setColor(n.id, r.color); if (r.style !== n.style) setStyle(n.id, r.style); renderSectionZones(); drawPanel(); } } }, '＋ Add'),
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { const other = await linkPicker(n.id); if (other) { linkNotes(n.id, other); renderSectionZones(); drawPanel(); toast('Linked'); } } }, '↔ Link'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { const cur = noteById(n.id); const order = STYLES.map(x => x[0]); const next = order[(order.indexOf(cur.style) + 1) % order.length]; setStyle(n.id, next); renderSectionZones(); toast(styleLabel(next)); } }, '⇄ Mark'),
        h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { deleteNote(n.id); renderSectionZones(); drawPanel(); } }, 'Delete')));
    return card;
  }
  async function addSectionNote(title, anchor) {
    const r = await composer({ title: `Your understanding of “${(title || 'this section').slice(0, 42)}”`, confirm: 'Save', placeholder: 'Your understanding, review, reasoning and justification — questions and doubts too. Your words, kept on this device.' });
    if (!r || !r.text) return;
    addNote({ key: ctx.key, title: ctx.title, journal: ctx.journal, year: ctx.year, doi: ctx.doi, href: ctx.href || '', kind: 'section', section: title, anchor, quote: '', color: r.color, style: r.style || 'highlight', comments: [{ id: uid(), text: r.text, at: Date.now() }] });
    renderSectionZones(); drawPanel(); toast('Added to this section');
  }

  // Lightweight hover message: show a highlight's first comment when the reader hovers the mark.
  const hover = h('div', { class: 'notehover', hidden: true }); document.body.append(hover);
  const showHover = el => { const n = noteById(el.dataset.note); if (!n) return; const txt = (n.comments[0]?.text) || ''; if (!txt && !n.links?.length) { hover.hidden = true; return; }
    hover.replaceChildren(h('span', { class: 'swatchdot', style: `--sw:${colorSwatch(n.color)}` }), h('span', {}, txt || `${n.links.length} linked idea${n.links.length > 1 ? 's' : ''}`), n.comments.length > 1 ? h('span', { class: 'meta' }, ` +${n.comments.length - 1} more` ) : null);
    hover.hidden = false; const r = el.getBoundingClientRect(); hover.style.top = `${r.bottom + window.scrollY + 6}px`; hover.style.left = `${Math.max(8, Math.min(window.innerWidth - hover.offsetWidth - 8, r.left + window.scrollX))}px`; };
  const hideHover = () => { hover.hidden = true; };
  doc.addEventListener('mouseover', e => { const el = e.target.closest('[data-note]'); if (el && doc.contains(el) && !eraser) showHover(el); });
  doc.addEventListener('mouseout', e => { if (!e.relatedTarget || !hover.contains(e.relatedTarget)) hideHover(); });

  // Eraser tool: when on, clicking a highlight rubs it out (and its notes/links).
  let eraser = false;
  const setEraser = on => { eraser = on; doc.classList.toggle('erasing', on); drawPanel(); };
  const eraseNote = id => { deleteNote(id); unmark(doc, id); drawPanel(); toast('Erased'); };

  // Floating comment bubble shown when a highlight is clicked.
  let bubble = null, bubbleDown = null;
  const closeBubble = () => { bubble?.remove(); bubble = null; if (bubbleDown) { document.removeEventListener('mousedown', bubbleDown, true); bubbleDown = null; } };
  function openBubble(id, atEl) {
    closeBubble();
    const n0 = noteById(id); if (!n0) return;
    const draw = () => {
      const cur = noteById(id); if (!cur) { closeBubble(); return; }
      const links = (cur.links || []).map(noteById).filter(Boolean);
      bubble.replaceChildren(
        h('div', { class: 'notebub-head' }, colorRow(cur.color, c => { setColor(id, c); recolor(doc, id, c); }),
          h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: closeBubble }, icon('close', 16))),
        cur.kind === 'pin' ? null : styleRow(cur.style || 'highlight', s => { setStyle(id, s); restyle(doc, id, s); }),
        cur.kind === 'pin' ? h('div', { class: 'meta' }, '✱ Comment' + (cur.section ? ' · ' + cur.section : '')) : cur.quote ? h('blockquote', { class: 'quote' }, `“${cur.quote}”`) : (cur.section ? h('div', { class: 'meta' }, `${cur.section}`) : null),
        h('div', { class: 'notebub-comments' }, ...(cur.comments.length ? cur.comments.map(c =>
          h('div', { class: 'cmt' }, h('div', { class: 'cmt-text' }, c.text), h('div', { class: 'cmt-tools' },
            h('button', { class: 'linkbtn', type: 'button', onclick: async () => { const r = await composer({ value: c.text, color: cur.color, title: 'Edit comment', confirm: 'Save', withStyle: false }); if (r) { updateComment(id, c.id, r.text); draw(); drawPanel(); } } }, 'Edit'),
            h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { deleteComment(id, c.id); draw(); drawPanel(); } }, 'Delete')))) : [h('div', { class: 'meta' }, 'No comments yet — add one below.')])),
        links.length ? h('div', { class: 'notebub-links' }, h('div', { class: 'meta' }, 'Linked ideas'),
          ...links.map(l => h('span', { class: 'linkchip' }, h('span', { class: 'swatchdot', style: `--sw:${colorSwatch(l.color)}` }),
            l.key === ctx.key ? h('button', { class: 'linkbtn', type: 'button', onclick: () => { const el = doc.querySelector(`[data-note="${l.id}"]`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash(el); openBubble(l.id); } }, `“${l.quote.slice(0, 40)}”`)
              : h('a', { class: 'linkbtn', href: l.href || `#paper/${encodeURIComponent(l.key)}/read` }, `“${l.quote.slice(0, 40)}” ↗`),
            h('button', { class: 'iconbtn xs', type: 'button', 'aria-label': 'Remove link', title: 'Remove link', onclick: () => { unlinkNotes(id, l.id); draw(); drawPanel(); } }, icon('close', 12))))) : null,
        h('div', { class: 'row notebub-foot' },
          h('button', { class: 'btn small', type: 'button', onclick: async () => { const cur2 = noteById(id); const r = await composer({ color: cur2.color, title: 'Add a comment', confirm: 'Add comment', withStyle: false }); if (r && r.text) { addComment(id, r.text); if (r.color !== cur2.color) { setColor(id, r.color); recolor(doc, id, r.color); } draw(); drawPanel(); } } }, '+ Add comment'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const other = await linkPicker(id); if (other) { linkNotes(id, other); draw(); drawPanel(); toast('Linked'); } } }, '↔ Link'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { deleteNote(id); unmark(doc, id); closeBubble(); drawPanel(); } }, 'Delete')));
    };
    bubble = h('div', { class: 'card notebubble', role: 'dialog', 'aria-label': 'Highlight note' });
    document.body.append(bubble); draw();
    const r = (atEl || doc.querySelector(`[data-note="${id}"]`))?.getBoundingClientRect();
    if (r) { bubble.style.top = `${r.bottom + window.scrollY + 8}px`; bubble.style.left = `${Math.max(12, Math.min(window.innerWidth - bubble.offsetWidth - 12, r.left + window.scrollX))}px`; }
    bubbleDown = e => { if (bubble && !bubble.contains(e.target) && !e.target.closest('[data-note]') && !e.target.closest('.notecomposer, .modal')) closeBubble(); };
    setTimeout(() => document.addEventListener('mousedown', bubbleDown, true), 0);
  }
  doc.addEventListener('click', e => { const el = e.target.closest('[data-note]'); if (el && doc.contains(el)) { e.preventDefault(); if (eraser) eraseNote(el.dataset.note); else openBubble(el.dataset.note, el); } });

  // Side panel: all highlights for this paper.
  const drawPanel = () => {
    const ns = notesFor(ctx.key);
    panel.replaceChildren(h('summary', {}, `Your highlights & notes (${ns.length})`),
      h('p', { class: 'meta', style: 'margin:2px 0 6px' }, 'Select any text for the toolbar: 🖍 Highlight · ＿ Underline · 🚫 Strike · ❓ Question/doubt · ❗ Important · ✎ Note. Use ✱ Comment anywhere to drop a floating personal view at any point. At the end of every section, “＋ Your understanding” opens a box for your review, reasoning, questions and links. Click a mark to change colour/style, add comments or ↔ link ideas; hover to read it. Everything stays on this device.'),
      h('div', { class: 'row noteptools' },
        h('button', { class: 'btn ghost small' + (pinMode ? ' on' : ''), type: 'button', 'aria-pressed': String(pinMode), title: 'Drop a comment anywhere: turn on, then click in the text', onclick: () => { if (eraser) setEraser(false); setPinMode(!pinMode); } }, pinMode ? '✱ Click in the text to comment' : '✱ Comment anywhere'),
        h('button', { class: 'btn ghost small eraserbtn' + (eraser ? ' on' : ''), type: 'button', 'aria-pressed': String(eraser), title: 'Eraser: click a highlight to rub it out', onclick: () => { if (pinMode) setPinMode(false); setEraser(!eraser); } }, eraser ? 'Eraser on — click a highlight' : 'Eraser'),
        eraser ? h('span', { class: 'meta' }, 'Click any highlight to erase it. Turn off when done.') : pinMode ? h('span', { class: 'meta' }, 'Click anywhere in the text to drop your comment. Turn off when done.') : null),
      ns.length ? h('ol', { class: 'notelist' }, ...ns.map(n => h('li', {},
        h('div', { class: 'row', style: 'align-items:flex-start;gap:8px' }, h('span', { class: 'swatchdot', style: `--sw:${colorSwatch(n.color)}` }),
          n.kind === 'section'
            ? h('div', { class: 'quote', style: 'flex:1;cursor:pointer', onclick: () => { const t = n.anchor && doc.querySelector('#' + CSS.escape(n.anchor)); const el = t || [...doc.querySelectorAll('section')].find(s => s.querySelector('h2,h3,h4')?.textContent?.trim() === n.section); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, h('b', {}, `${n.section || 'Section'}: `), (n.comments[0]?.text || '').slice(0, 120))
            : n.kind === 'pin'
            ? h('div', { class: 'quote', style: 'flex:1;cursor:pointer', onclick: () => { const el = doc.querySelector(`[data-note="${n.id}"]`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash(el); } openBubble(n.id); } }, h('b', {}, '✱ '), (n.comments[0]?.text || '').slice(0, 120))
            : h('blockquote', { class: 'quote', style: 'flex:1', onclick: () => { const el = doc.querySelector(`[data-note="${n.id}"]`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); flash(el); } openBubble(n.id); } }, `“${n.quote}”`)),
        (n.section && n.kind !== 'section') ? h('div', { class: 'meta' }, n.section) : null,
        n.comments.length ? h('ul', { class: 'cmtmini' }, ...n.comments.map(c => h('li', {}, c.text))) : null,
        n.links?.length ? h('div', { class: 'meta' }, `↔ ${n.links.length} link${n.links.length > 1 ? 's' : ''}`) : null,
        h('div', { class: 'row' },
          h('button', { class: 'linkbtn', type: 'button', onclick: () => openBubble(n.id) }, n.comments.length ? 'Open' : '+ Comment'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { deleteNote(n.id); unmark(doc, n.id); drawPanel(); } }, 'Delete')))))
        : h('p', { class: 'meta' }, 'Select any text in the paper to highlight it or add a note in Evidara\'s own composer. Highlights stay on this device and come back whenever you open this paper. Click a highlight to add more comments or link it to related ideas.'),
      h('div', { class: 'row' },
        ns.length ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => exportNotes(ns, `evidara-notes-${String(ctx.key).replace(/[^\w]+/g, '-')}`) }, 'Export as Markdown') : null,
        h('a', { class: 'linkbtn', href: '#history/notes' }, 'All my notes & tree')));
  };

  // Selection toolbar: Highlight / Underline / Strike (default colour) or Add note (opens composer).
  let sel = null;
  const hideTip = () => { tip.hidden = true; sel = null; };
  const markWith = style => { if (!sel) return; const n = addNote({ key: ctx.key, title: ctx.title, journal: ctx.journal, year: ctx.year, doi: ctx.doi, href: ctx.href || '', quote: sel.text, section: sel.section || '', color: defColor, style }); window.getSelection()?.removeAllRanges(); markText(doc, n.quote, n.id, n.color, n.style); drawPanel(); hideTip(); toast(styleLabel(style) + ' added'); };
  const addWithNote = async () => {
    if (!sel) return; const s = sel; const r = s.rect; hideTip(); window.getSelection()?.removeAllRanges();
    const res = await composer({ rect: r });
    if (!res) return;
    const n = addNote({ key: ctx.key, title: ctx.title, journal: ctx.journal, year: ctx.year, doi: ctx.doi, href: ctx.href || '', quote: s.text, section: s.section || '', color: res.color, style: res.style || 'highlight', comments: res.text ? [{ id: uid(), text: res.text, at: Date.now() }] : [] });
    markText(doc, n.quote, n.id, n.color, n.style); drawPanel(); toast(res.text ? 'Note saved' : 'Highlighted');
  };
  tip.append(
    ...STYLES.map(([id, glyph, label]) => h('button', { type: 'button', title: label, 'aria-label': label, onmousedown: e => e.preventDefault(), onclick: () => markWith(id) }, glyph)),
    h('button', { type: 'button', onmousedown: e => e.preventDefault(), onclick: addWithNote }, '✎ Note'));
  const onUp = () => setTimeout(() => {
    const s = window.getSelection(); const text = s && !s.isCollapsed ? s.toString().replace(/\s+/g, ' ').trim() : '';
    if (!text || text.length < 3 || text.length > 1500 || !doc.contains(s.anchorNode)) { hideTip(); return; }
    const r = s.getRangeAt(0).getBoundingClientRect();
    sel = { text, section: sectionOf(s.anchorNode), rect: r };
    tip.hidden = false;
    tip.style.top = `${Math.max(8, r.top + window.scrollY - 46)}px`;
    tip.style.left = `${Math.min(window.innerWidth - 220, Math.max(8, r.left + window.scrollX + r.width / 2 - 100))}px`;
  }, 0);
  const onDocDown = e => { if (!tip.contains(e.target)) hideTip(); };
  doc.addEventListener('mouseup', onUp); doc.addEventListener('keyup', onUp); doc.addEventListener('touchend', onUp);
  document.addEventListener('mousedown', onDocDown);
  const mo = new MutationObserver(() => { if (!document.body.contains(doc)) { tip.remove(); hover.remove(); fab.remove(); try { document.removeEventListener('keydown', onEscPin, true); } catch {} closeBubble(); mo.disconnect(); } });
  mo.observe(document.getElementById('view') || document.body, { childList: true, subtree: true });
  apply(); drawPanel();
  panel.open = true; // show the highlights/notes panel by default so its tools are visible
  panel.apply = apply;
  // Fully detach this private-notes layer (used when a page switches reading modes): remove its marks, toolbars and
  // listeners so Clean mode is truly clean.
  panel.teardown = () => {
    try { doc.removeEventListener('mouseup', onUp); doc.removeEventListener('keyup', onUp); doc.removeEventListener('touchend', onUp); doc.removeEventListener('click', placePinFromClick); } catch {}
    try { document.removeEventListener('mousedown', onDocDown); document.removeEventListener('keydown', onEscPin, true); } catch {}
    pinMode = false; doc.classList.remove('pinning');
    hideTip(); hideHover(); tip.remove(); hover.remove(); fab.remove(); closeBubble();
    doc.querySelectorAll('.secnote-zone').forEach(z => z.remove());
    for (const n of notesFor(ctx.key)) unmark(doc, n.id);
    try { mo.disconnect(); } catch {}
  };
  return panel;
}

// ---------- History tab: list + interlink tree ----------
export function notesPanel(body) {
  let mode = 'list';
  const head = h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;margin:10px 0' });
  const content = h('div', {});
  const q = h('input', { type: 'search', class: 'hist-q', placeholder: 'Search highlights, comments and titles…', 'aria-label': 'Search highlights' });
  q.addEventListener('input', () => { if (mode === 'list') drawList(); });
  const drawList = () => {
    const term = q.value.trim().toLowerCase();
    const list = read().filter(n => !term || `${n.quote || ''} ${(n.comments || []).map(c => c.text).join(' ')} ${n.title || ''} ${n.journal || ''}`.toLowerCase().includes(term));
    const by = new Map(); for (const n of list) { if (!by.has(n.key)) by.set(n.key, []); by.get(n.key).push(n); }
    content.replaceChildren(list.length ? h('div', { class: 'histconvos' }, ...[...by].map(([key, ns]) => h('div', { class: 'card histconvo' },
      h('div', { class: 'rhead' }, h('div', {}, h('div', { class: 'meta' }, `${ns.length} highlight${ns.length > 1 ? 's' : ''} · ${[ns[0].journal, ns[0].year].filter(Boolean).join(' · ')}`), h('h3', {}, ns[0].title || key)),
        h('a', { class: 'btn small', href: ns[0].href || `#paper/${encodeURIComponent(key)}/read` }, ns[0].href ? 'Open article' : 'Open in reader')),
      h('ul', { class: 'notelist' }, ...ns.map(n => h('li', {},
        h('div', { class: 'row', style: 'gap:8px;align-items:flex-start' }, h('span', { class: 'swatchdot', style: `--sw:${colorSwatch(n.color)}` }), h('blockquote', { class: 'quote', style: 'flex:1' }, `“${n.quote}”`)),
        ...(n.comments || []).map(c => h('p', {}, h('b', {}, '• '), c.text)),
        n.links?.length ? h('div', { class: 'meta' }, `↔ linked to ${n.links.length}`) : null,
        h('button', { class: 'linkbtn danger', type: 'button', 'aria-label': `Delete highlight ${String(n.quote || '').slice(0, 40)}`, onclick: () => { if ((n.comments || []).length && !confirm(`Delete this highlight and its ${n.comments.length} comment${n.comments.length > 1 ? 's' : ''}? This cannot be undone.`)) return; deleteNote(n.id); drawList(); } }, 'Delete'))))))) : term ? h('div', { class: 'empty' }, 'No highlights match that search.') : h('div', { class: 'empty' }, 'No highlights yet. Open any paper in the reader ("Read paper"), select text, and tap Highlight or Add note.'));
  };
  // Tree: cluster the linked highlights and show each cluster as an expandable branch.
  const drawTree = () => {
    const list = read();
    const byId = new Map(list.map(n => [n.id, n]));
    const linked = list.filter(n => n.links?.length);
    if (!linked.length) { content.replaceChildren(h('div', { class: 'empty' }, 'No links yet. Open a highlight (click it in the reader) and use ↔ Link to connect it to related ideas on this or other papers. Your connected topics appear here as a tree you can expand.')); return; }
    const seen = new Set(); const comps = [];
    for (const n of linked) { if (seen.has(n.id)) continue; const comp = []; const stack = [n.id];
      while (stack.length) { const id = stack.pop(); if (seen.has(id)) continue; seen.add(id); const x = byId.get(id); if (!x) continue; comp.push(x); for (const l of x.links || []) if (!seen.has(l)) stack.push(l); }
      comps.push(comp); }
    const branch = (n, shown) => {
      const kids = (n.links || []).map(id => byId.get(id)).filter(x => x && !shown.has(x.id));
      kids.forEach(k => shown.add(k.id));
      const node = h('div', { class: 'treenode' },
        h('div', { class: 'treeself' }, h('span', { class: 'swatchdot', style: `--sw:${colorSwatch(n.color)}` }),
          h('a', { href: n.href || `#paper/${encodeURIComponent(n.key)}/read`, title: n.title || n.key }, `“${String(n.quote || '').slice(0, 70)}”`),
          h('span', { class: 'meta' }, ` · ${n.title || n.key}`)),
        (n.comments || []).length ? h('div', { class: 'treecmt meta' }, n.comments.map(c => c.text).join(' · ')) : null);
      if (kids.length) node.append(h('div', { class: 'treekids' }, ...kids.map(k => branch(k, shown))));
      return node;
    };
    content.replaceChildren(h('p', { class: 'meta', style: 'margin:0 0 10px' }, `${comps.length} topic cluster${comps.length > 1 ? 's' : ''} from your linked highlights.`),
      ...comps.map(comp => { const shown = new Set([comp[0].id]); return h('div', { class: 'card treecard' }, branch(comp[0], shown)); }));
  };
  const seg = h('div', { class: 'seg small' },
    h('button', { type: 'button', class: 'on', 'aria-pressed': 'true', onclick: e => { mode = 'list'; setSeg(e); q.hidden = false; drawList(); } }, 'List'),
    h('button', { type: 'button', 'aria-pressed': 'false', onclick: e => { mode = 'tree'; setSeg(e); q.hidden = true; drawTree(); } }, 'Topic tree'));
  const setSeg = e => seg.querySelectorAll('button').forEach(b => { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const total = read().length;
  head.replaceChildren(seg, total ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => exportNotes(read()) }, `Export all ${total} as Markdown`) : h('span', {}));
  body.replaceChildren(head, total ? q : null, content);
  drawList();
}
