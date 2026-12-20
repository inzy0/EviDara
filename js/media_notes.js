// Media per-item notes + "add to Mind tree" — on-device only (localStorage), no AI, no network.
// A note is the viewer's own words about one clip (what to check, a timestamp, a claim to verify).
// "Add to Mind tree" drops the clip into a chosen mind-tree notebook as a 'note' node, its link in
// the node's docs — so a research notebook can hold video/audio beside its studies. A clip is never
// treated as a study or an evidence source; it lands as a note, and the user's note is their words only.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { listTreesBrief, createTree, addMediaNodeToTree } from './mindtree.js';

const KEY = 'evd:media:notes';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const write = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); return true; } catch { toast('This device is out of storage for notes'); return false; } };

export function getNote(id) { return ((read()[id]) || {}).text || ''; }
export function hasNote(id) { const t = ((read()[id]) || {}).text; return !!(t && t.trim()); }
// A slim snapshot of the clip so "My clip notes" can list and replay it without a fresh search.
function slim(rec) {
  if (!rec) return null;
  const k = ['id', 'source', 'kind', 'title', 'creator', 'published', 'duration', 'thumb', 'topics', 'url', 'embed', 'stream', 'file', 'rehostable', 'license', 'attribution'];
  const o = {}; k.forEach(f => { if (rec[f] !== undefined) o[f] = rec[f]; }); return o;
}
export function setNote(id, text, rec) {
  const o = read(); const t = String(text || '').trim();
  if (t) o[id] = { text: t, at: Date.now(), rec: slim(rec) || (o[id] && o[id].rec) || null };
  else delete o[id];
  return write(o);
}
// Every noted clip, newest first: [{ id, text, at, rec }]. rec may be null for notes saved before snapshots.
export function listNotes() {
  return Object.entries(read())
    .map(([id, v]) => ({ id, text: (v && v.text) || '', at: (v && v.at) || 0, rec: (v && v.rec) || null }))
    .filter(n => n.text.trim())
    .sort((a, b) => b.at - a.at);
}

// ---- shared modal shell (stacks above the media player, z 1190/1191) ----
let mnEsc = null;
export function closeMediaNote() {
  document.querySelectorAll('.mn-modal, .mn-backdrop').forEach(e => e.remove());
  if (mnEsc) { document.removeEventListener('keydown', mnEsc); mnEsc = null; }
}
function modalShell(titleEl, ...body) {
  const backdrop = h('div', { class: 'mn-backdrop', onclick: closeMediaNote });
  const modal = h('div', { class: 'mn-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Media note' },
    h('div', { class: 'mn-head' }, titleEl,
      h('button', { class: 'iconbtn sm', type: 'button', title: 'Close (Esc)', onclick: closeMediaNote }, icon('close', 18))),
    ...body);
  document.body.append(backdrop, modal);
  if (mnEsc) document.removeEventListener('keydown', mnEsc);
  mnEsc = e => { if (e.key === 'Escape') closeMediaNote(); };
  document.addEventListener('keydown', mnEsc);
  return modal;
}

// ---- per-item note editor ----
export function openMediaNote(rec, { onChange } = {}) {
  closeMediaNote();
  const ta = h('textarea', { class: 'mn-ta', rows: 7, placeholder: 'Your own notes on this clip — what to check, a timestamp, a claim to verify against the research…' });
  ta.value = getNote(rec.id);
  const persist = (announce) => { setNote(rec.id, ta.value, rec); if (announce) toast(ta.value.trim() ? 'Note saved on this device' : 'Note cleared'); if (onChange) onChange(hasNote(rec.id)); };
  modalShell(
    h('b', {}, '📝 Note — ', h('span', { class: 'mn-clip' }, String(rec.title || '').slice(0, 80))),
    h('p', { class: 'meta' }, 'Private to this device. Not medical advice — check any claim with “Find the research”.'),
    ta,
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:12px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => { persist(true); closeMediaNote(); } }, 'Save note'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { persist(false); openAddToTree(rec, { note: ta.value, onChange }); } }, '🌳 Add to Mind tree'),
      hasNote(rec.id) ? h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { ta.value = ''; persist(true); closeMediaNote(); } }, 'Delete note') : null));
  setTimeout(() => ta.focus(), 40);
}

// ---- "add to Mind tree" picker ----
export function openAddToTree(rec, { note = '', onChange } = {}) {
  closeMediaNote();
  const list = h('div', { class: 'mn-trees' });
  const draw = () => {
    const ts = listTreesBrief();
    list.replaceChildren(...(ts.length
      ? ts.map(t => h('button', { class: 'mn-tree', type: 'button', onclick: () => add(t.id) },
          h('span', { class: 'mn-tree-emoji' }, t.emoji),
          h('b', {}, (t.title || 'Untitled tree').slice(0, 48)),
          h('span', { class: 'meta' }, `${t.nodes} node${t.nodes === 1 ? '' : 's'}`)))
      : [h('p', { class: 'meta' }, 'No mind trees on this device yet — name one below to create it and add this clip.')]));
  };
  function add(id) {
    const r = addMediaNodeToTree(id, rec, note);
    if (!r) { toast('Could not add to that tree'); return; }
    success(r);
  }
  function success(r) {
    closeMediaNote();
    modalShell(h('b', {}, '✓ Added to a Mind tree'),
      h('p', {}, 'This clip is now a note in ', h('b', {}, '“' + r.title + '”'), '. It lands as a note, with its link and your words — media is never treated as a study.'),
      h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
        h('a', { class: 'btn small', href: '#trees/' + r.id + '/map', onclick: closeMediaNote }, 'Open the tree ↗'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: closeMediaNote }, 'Done')));
  }
  const nameIn = h('input', { type: 'text', class: 'mn-newtree', placeholder: 'New tree name (e.g. ACL rehab, Tendon loading)…', onkeydown: e => { if (e.key === 'Enter' && nameIn.value.trim()) add(createTree(nameIn.value)); } });
  modalShell(
    h('b', {}, '🌳 Add to a Mind tree'),
    h('p', { class: 'meta' }, 'Drops this clip into a research notebook as a note — its link and your note travel with it. Media is never treated as a study or an evidence source.'),
    list,
    h('div', { class: 'mn-newrow' }, nameIn,
      h('button', { class: 'btn small', type: 'button', onclick: () => { if (!nameIn.value.trim()) { toast('Name the new tree first'); nameIn.focus(); return; } add(createTree(nameIn.value)); } }, '＋ New tree & add')));
  draw();
}
