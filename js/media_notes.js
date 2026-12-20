// Clip notes — ONE store with mind-tree notes. A note on a Watch & listen clip is a mind-tree 'note'
// node (see mindtree.addMediaNodeToTree): the clip's link, your note, and a slim snapshot all live on
// that node, so there is no separate media-notes store. This module is just the UI — the note editor
// (with a tree picker) and the saved-clips helpers. On-device only, no AI, no network.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { listTreesBrief, createTree, addMediaNodeToTree, findMediaNote, listMediaNotes, removeMediaNote } from './mindtree.js';

const LAST_TREE = 'evd:media:lasttree';

// Is this clip saved as a note in any tree?
export function clipSaved(rec) { return !!(rec && rec.url && findMediaNote(rec.url)); }
// Every saved clip across all trees (for the hub "My clip notes" list).
export function listClipNotes() { return listMediaNotes(); }
export function removeClipNote(nbId, nodeId) { return removeMediaNote(nbId, nodeId); }

// Ensure a home tree for clip notes when the user doesn't pick one.
function ensureWatchTree() {
  const t = listTreesBrief().find(x => (x.title || '').toLowerCase() === 'watch & listen');
  return t ? t.id : createTree('Watch & listen', '📺');
}

// ---- modal shell (stacks above the media player, z 1190/1191) ----
let mnEsc = null;
export function closeMediaNote() {
  document.querySelectorAll('.mn-modal, .mn-backdrop').forEach(e => e.remove());
  if (mnEsc) { document.removeEventListener('keydown', mnEsc); mnEsc = null; }
}
function modalShell(titleEl, ...body) {
  const backdrop = h('div', { class: 'mn-backdrop', onclick: closeMediaNote });
  const modal = h('div', { class: 'mn-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Clip note' },
    h('div', { class: 'mn-head' }, titleEl,
      h('button', { class: 'iconbtn sm', type: 'button', title: 'Close (Esc)', onclick: closeMediaNote }, icon('close', 18))),
    ...body);
  document.body.append(backdrop, modal);
  if (mnEsc) document.removeEventListener('keydown', mnEsc);
  mnEsc = e => { if (e.key === 'Escape') closeMediaNote(); };
  document.addEventListener('keydown', mnEsc);
  return modal;
}

// ---- the one note editor: write a note + choose the tree it saves into ----
export function openClipNote(rec, { onChange } = {}) {
  closeMediaNote();
  const existing = findMediaNote(rec.url); // {nbId, nbTitle, node} | null
  const ta = h('textarea', { class: 'mn-ta', rows: 6, placeholder: 'Your own notes on this clip — what to check, a timestamp, a claim to verify against the research…' });
  ta.value = existing ? (existing.node.media.note || '') : '';

  const trees = listTreesBrief();
  const defId = existing ? existing.nbId : (localStorage.getItem(LAST_TREE) || (trees[0] && trees[0].id) || '');
  const sel = h('select', { class: 'mn-treesel' },
    h('option', { value: '' }, trees.length ? 'New “📺 Watch & listen” tree' : 'Creates a “📺 Watch & listen” tree'),
    ...trees.map(t => h('option', { value: t.id, selected: t.id === defId }, `${t.emoji} ${t.title}`)));
  const newIn = h('input', { type: 'text', class: 'mn-newtree', placeholder: '…or type a new tree name' });

  function save() {
    let id = newIn.value.trim() ? createTree(newIn.value) : (sel.value || ensureWatchTree());
    const r = addMediaNodeToTree(id, rec, ta.value);
    if (!r) { toast('Could not save that'); return; }
    try { localStorage.setItem(LAST_TREE, id); } catch { /* storage full */ }
    closeMediaNote();
    success(r);
    if (onChange) onChange(true);
  }
  function del() {
    if (existing) removeMediaNote(existing.nbId, existing.node.id);
    closeMediaNote(); toast('Note removed'); if (onChange) onChange(false);
  }
  function success(r) {
    modalShell(h('b', {}, '✓ Saved to a Mind tree'),
      h('p', {}, 'This clip is a note in ', h('b', {}, '“' + r.title + '”'), ' — it shows in your notes and in that topic’s study guide.'),
      h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
        h('a', { class: 'btn small', href: '#trees/' + r.id + '/map', onclick: closeMediaNote }, 'Open the tree ↗'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: closeMediaNote }, 'Done')));
  }

  modalShell(
    h('b', {}, '📝 Note — ', h('span', { class: 'mn-clip' }, String(rec.title || '').slice(0, 80))),
    h('p', { class: 'meta' }, existing ? `In your “${existing.nbTitle}” tree. Private to this device — check any claim with “Find the research”.` : 'Saved into a Mind tree (one place for all your notes). Private to this device — check any claim with “Find the research”.'),
    ta,
    h('label', { class: 'meta', style: 'margin-top:6px' }, 'Save into'),
    h('div', { class: 'mn-newrow' }, sel, newIn),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:12px' },
      h('button', { class: 'btn small', type: 'button', onclick: save }, existing ? 'Save changes' : 'Save note'),
      existing ? h('button', { class: 'linkbtn danger', type: 'button', onclick: del }, 'Remove from tree') : null));
  setTimeout(() => ta.focus(), 40);
}
