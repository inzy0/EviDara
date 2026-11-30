// Highlights and notes while reading: select text in the paper reader, highlight it, add your own note.
// Saved on this device, shown again every time you open the paper, exportable as Markdown.
import { h, toast, download, uid } from './util.js';

const K = 'evd:notes';
const read = () => { try { const v = JSON.parse(localStorage.getItem(K) || '[]'); return Array.isArray(v) ? v.filter(n => n && typeof n.quote === 'string') : []; } catch { return []; } };
const write = v => { try { localStorage.setItem(K, JSON.stringify(v)); return true; } catch { toast('This device is out of storage for notes'); return false; } };
export const allNotes = read;
export const notesFor = key => read().filter(n => n.key === key);
export function addNote(n) { const list = read(); const x = { id: uid(), at: Date.now(), ...n }; list.unshift(x); write(list.slice(0, 2000)); import('./stats.js').then(S => S.track('feature', n.note ? 'added a note' : 'highlighted text')).catch(() => {}); return x; }
export function updateNote(id, note) { const list = read(); const x = list.find(n => n.id === id); if (x) { x.note = note; x.edited = Date.now(); write(list); } }
export function deleteNote(id) { write(read().filter(n => n.id !== id)); }

export function toMarkdown(list) {
  const by = new Map(); for (const n of list) { if (!by.has(n.key)) by.set(n.key, []); by.get(n.key).push(n); }
  const out = ['# My Evidara highlights and notes', '', `Exported ${new Date().toLocaleString()}`];
  for (const [key, ns] of by) {
    const n0 = ns[0];
    out.push('', `## ${n0.title || key}`, `${[n0.journal, n0.year, n0.doi ? 'https://doi.org/' + n0.doi : ''].filter(Boolean).join(' · ')}`);
    for (const n of ns.slice().reverse()) out.push('', `> ${n.quote}`, n.section ? `_${n.section}_` : '', n.note ? `\n**My note:** ${n.note}` : '');
  }
  return out.join('\n');
}
export const exportNotes = (list, name = 'evidara-notes') => download(`${name}.md`, toMarkdown(list), 'text/markdown');

// Wrap the first occurrence of `quote` inside `root` in a <mark>, when it sits inside one text node.
function markText(root, quote, id) {
  const q = quote.replace(/\s+/g, ' ').trim(); if (q.length < 3) return false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest('mark.hl, .refchip, button')) continue;
    const t = node.nodeValue.replace(/\s+/g, ' '); const i = t.indexOf(q);
    if (i < 0 || node.nodeValue.length !== t.length) { if (i >= 0) { /* whitespace differs: fall through to paragraph mark */ } continue; }
    const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + q.length);
    const m = document.createElement('mark'); m.className = 'hl'; m.dataset.note = id;
    try { range.surroundContents(m); return m; } catch { return false; }
  }
  // Spans several elements: mark the whole paragraph instead.
  for (const p of root.querySelectorAll('p, td, li')) if (p.textContent.replace(/\s+/g, ' ').includes(q)) { p.classList.add('hl-para'); p.dataset.note = id; return p; }
  return false;
}

// Turn a rendered reader into a highlightable one. ctx = { key, title, journal, year, doi }
export function enableNotes(doc, ctx) {
  const panel = h('details', { class: 'card notespanel' });
  const tip = h('div', { class: 'hltip', hidden: true, role: 'toolbar', 'aria-label': 'Highlight' });
  document.body.append(tip);
  const sectionOf = node => { const el = node.nodeType === 1 ? node : node.parentElement; const sec = el?.closest('section, .artsec'); return sec?.querySelector('h2, h3')?.textContent || ''; };
  const apply = () => { for (const n of notesFor(ctx.key)) if (!doc.querySelector(`[data-note="${n.id}"]`)) markText(doc, n.quote, n.id); };
  const drawPanel = () => {
    const ns = notesFor(ctx.key);
    panel.replaceChildren(h('summary', {}, `Your highlights and notes (${ns.length})`),
      ns.length ? h('ol', { class: 'notelist' }, ...ns.map(n => {
        const ta = h('textarea', { rows: 2, maxlength: 2000, placeholder: 'Add a note…' }); ta.value = n.note || '';
        ta.addEventListener('change', () => { updateNote(n.id, ta.value.trim()); toast('Note saved'); });
        return h('li', {}, h('blockquote', { class: 'quote', onclick: () => { const el = doc.querySelector(`[data-note="${n.id}"]`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } } }, `“${n.quote}”`),
          n.section ? h('div', { class: 'meta' }, n.section) : null, ta,
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { deleteNote(n.id); doc.querySelectorAll(`[data-note="${n.id}"]`).forEach(el => { if (el.tagName === 'MARK') el.replaceWith(...el.childNodes); else { el.classList.remove('hl-para'); delete el.dataset.note; } }); drawPanel(); } }, 'Delete'));
      })) : h('p', { class: 'meta' }, 'Select any text in the paper to highlight it or add a note. Highlights stay on this device and come back whenever you open this paper.'),
      ns.length ? h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => exportNotes(ns, `evidara-notes-${String(ctx.key).replace(/[^\w]+/g, '-')}`) }, 'Export as Markdown'), h('a', { class: 'linkbtn', href: '#history/notes' }, 'All my notes')) : null);
  };
  let sel = null;
  const hideTip = () => { tip.hidden = true; sel = null; };
  const save = withNote => {
    if (!sel) return;
    let note = '';
    if (withNote) { note = prompt('Your note on this passage:', '') ?? null; if (note === null) { hideTip(); return; } }
    const n = addNote({ key: ctx.key, title: ctx.title, journal: ctx.journal, year: ctx.year, doi: ctx.doi, href: ctx.href || '', quote: sel.text, section: sel.section || '', note: note.trim() });
    window.getSelection()?.removeAllRanges();
    markText(doc, n.quote, n.id); drawPanel(); hideTip(); toast(withNote ? 'Note saved' : 'Highlighted');
  };
  tip.append(h('button', { type: 'button', onmousedown: e => e.preventDefault(), onclick: () => save(false) }, '🖍 Highlight'), h('button', { type: 'button', onmousedown: e => e.preventDefault(), onclick: () => save(true) }, '✎ Add note'));
  const onUp = () => setTimeout(() => {
    const s = window.getSelection(); const text = s && !s.isCollapsed ? s.toString().replace(/\s+/g, ' ').trim() : '';
    if (!text || text.length < 3 || text.length > 1500 || !doc.contains(s.anchorNode)) { hideTip(); return; }
    const r = s.getRangeAt(0).getBoundingClientRect();
    sel = { text, section: sectionOf(s.anchorNode) };
    tip.hidden = false;
    tip.style.top = `${Math.max(8, r.top + window.scrollY - 46)}px`;
    tip.style.left = `${Math.min(window.innerWidth - 220, Math.max(8, r.left + window.scrollX + r.width / 2 - 100))}px`;
  }, 0);
  doc.addEventListener('mouseup', onUp); doc.addEventListener('keyup', onUp); doc.addEventListener('touchend', onUp);
  document.addEventListener('mousedown', e => { if (!tip.contains(e.target)) hideTip(); });
  // Clean up the floating toolbar when the reader leaves the page.
  const mo = new MutationObserver(() => { if (!document.body.contains(doc)) { tip.remove(); mo.disconnect(); } });
  mo.observe(document.getElementById('view') || document.body, { childList: true, subtree: true });
  apply(); drawPanel();
  panel.apply = apply;
  return panel;
}

// History tab: every note, grouped by paper.
export function notesPanel(body) {
  const draw = () => {
    const list = read();
    const by = new Map(); for (const n of list) { if (!by.has(n.key)) by.set(n.key, []); by.get(n.key).push(n); }
    body.replaceChildren(list.length ? h('div', {}, h('div', { class: 'row', style: 'justify-content:flex-end;margin:10px 0' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => exportNotes(list) }, `Export all ${list.length} as Markdown`)),
      h('div', { class: 'histconvos' }, ...[...by].map(([key, ns]) => h('div', { class: 'card histconvo' },
        h('div', { class: 'rhead' }, h('div', {}, h('div', { class: 'meta' }, `${ns.length} highlight${ns.length > 1 ? 's' : ''} · ${[ns[0].journal, ns[0].year].filter(Boolean).join(' · ')}`), h('h3', {}, ns[0].title || key)),
          h('a', { class: 'btn small', href: ns[0].href || `#paper/${encodeURIComponent(key)}/read` }, ns[0].href ? 'Open article' : 'Open in reader')),
        h('ul', { class: 'notelist' }, ...ns.map(n => h('li', {}, h('blockquote', { class: 'quote' }, `“${n.quote}”`), n.note ? h('p', {}, h('b', {}, 'Note: '), n.note) : null,
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { deleteNote(n.id); draw(); } }, 'Delete'))))))))
      : h('div', { class: 'empty' }, 'No highlights yet. Open any paper in the reader ("Read paper"), select text, and tap Highlight or Add note.'));
  };
  draw();
}
