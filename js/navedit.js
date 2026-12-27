// Sidebar menu: your own order and which items show. "Edit menu" turns every item into a row you can drag (mouse or
// touch), move with ↑ ↓, or hide with the eye; Done saves, Reset restores the default. Saved on this device.
import { h, store, toast } from './util.js';
import { icon } from './icons.js';

const KEY = 'navLayout';
const items = nav => [...nav.querySelectorAll(':scope > .snav-item')];

export function applyNavLayout(nav) {
  const lay = store.get(KEY, null); if (!lay) return;
  const by = Object.fromEntries(items(nav).map(a => [a.dataset.nav, a]));
  for (const id of lay.order || []) if (by[id]) nav.append(by[id]);   // listed first, in your order
  for (const a of items(nav)) if (!(lay.order || []).includes(a.dataset.nav)) nav.append(a); // new pages keep showing, at the end
  for (const a of items(nav)) a.classList.toggle('nav-hidden', (lay.hidden || []).includes(a.dataset.nav));
}

export function installNavEditor(nav) {
  const defaults = items(nav).map(a => a.dataset.nav);
  applyNavLayout(nav);
  let editing = false;
  const narrow = () => matchMedia('(max-width: 1100px)').matches; // icon rail: no room in place, edit in a panel
  const btn = h('button', { type: 'button', class: 'nav-edit-btn', title: 'Rearrange or hide menu items', 'aria-pressed': 'false', onclick: () => narrow() ? sheet() : editing ? done() : start() }, h('span', { class: 'ico' }, '✎'), h('span', { class: 'lbl' }, ' Edit menu'));
  const bar = h('div', { class: 'nav-edit-bar', hidden: true },
    h('span', {}, 'Drag ⠿ or use ↑ ↓ · the eye hides'),
    h('div', {}, h('button', { type: 'button', class: 'nav-eb', onclick: () => { for (const id of defaults) { const a = nav.querySelector(`:scope > [data-nav="${id}"]`); if (a) nav.append(a); } items(nav).forEach(a => a.classList.remove('nav-hidden')); save(); toast('Menu reset to the default'); } }, 'Reset'),
      h('button', { type: 'button', class: 'nav-eb on', onclick: () => done() }, 'Done')));
  nav.before(bar);
  nav.after(btn);

  const save = () => store.set(KEY, { order: items(nav).map(a => a.dataset.nav), hidden: items(nav).filter(a => a.classList.contains('nav-hidden')).map(a => a.dataset.nav) });
  const block = e => { if (editing && !e.target.closest('.nav-ctl')) e.preventDefault(); };
  nav.addEventListener('click', block, true);

  function start() {
    editing = true; nav.classList.add('editing'); bar.hidden = false; btn.lastChild.textContent = ' Done editing'; btn.setAttribute('aria-pressed', 'true');
    for (const a of items(nav)) {
      a.setAttribute('draggable', 'false');
      a.append(h('span', { class: 'nav-ctl' },
        h('button', { type: 'button', class: 'nav-c', 'aria-label': 'Move up', onclick: e => { e.preventDefault(); const p = a.previousElementSibling; if (p) { nav.insertBefore(a, p); save(); a.querySelector('.nav-c')?.focus(); } } }, '↑'),
        h('button', { type: 'button', class: 'nav-c', 'aria-label': 'Move down', onclick: e => { e.preventDefault(); const n = a.nextElementSibling; if (n) { nav.insertBefore(n, a); save(); } } }, '↓'),
        h('button', { type: 'button', class: 'nav-c nav-eye', 'aria-label': 'Show or hide', title: 'Show / hide', onclick: e => { e.preventDefault(); a.classList.toggle('nav-hidden'); save(); } }, icon('eye', 16)),
        h('span', { class: 'nav-grip', title: 'Drag to move', onpointerdown: e => drag(e, a) }, '⠿')));
    }
  }
  function done() {
    editing = false; nav.classList.remove('editing'); bar.hidden = true; btn.lastChild.textContent = ' Edit menu'; btn.setAttribute('aria-pressed', 'false');
    nav.querySelectorAll('.nav-ctl').forEach(c => c.remove()); save();
    const hid = items(nav).filter(a => a.classList.contains('nav-hidden')).length;
    toast(hid ? `Menu saved · ${hid} hidden (Edit menu shows them again)` : 'Menu saved');
  }
  // Panel editor (narrow screens): the same order / hide controls as a list.
  function sheet() {
    const list = h('div', { class: 'nav-sheet-list' });
    const draw = () => list.replaceChildren(...items(nav).map(a => { const hid = a.classList.contains('nav-hidden');
      return h('div', { class: 'nav-sheet-row' + (hid ? ' off' : '') }, h('span', { class: 'ico' }, a.querySelector('.ico')?.cloneNode(true) || ''), h('span', { class: 'nm' }, a.querySelector('.lbl')?.textContent || a.dataset.nav),
        h('button', { type: 'button', class: 'nav-c', 'aria-label': 'Move up', onclick: () => { const p = a.previousElementSibling; if (p) { nav.insertBefore(a, p); save(); draw(); } } }, '↑'),
        h('button', { type: 'button', class: 'nav-c', 'aria-label': 'Move down', onclick: () => { const n = a.nextElementSibling; if (n) { nav.insertBefore(n, a); save(); draw(); } } }, '↓'),
        h('button', { type: 'button', class: 'nav-c', 'aria-label': hid ? 'Show' : 'Hide', onclick: () => { a.classList.toggle('nav-hidden'); save(); draw(); } }, hid ? 'Show' : 'Hide')); }));
    const close = () => { wrap.remove(); toast('Menu saved'); };
    const wrap = h('div', { class: 'nav-sheet-bg', onclick: e => { if (e.target === wrap) close(); } },
      h('div', { class: 'nav-sheet', role: 'dialog', 'aria-label': 'Edit menu' }, h('h3', {}, 'Edit menu'), h('p', { class: 'meta' }, 'Move items up or down, or hide the ones you do not use. Saved on this device.'), list,
        h('div', { class: 'nav-sheet-acts' }, h('button', { type: 'button', class: 'btn', onclick: () => { for (const id of defaults) { const x = nav.querySelector(`:scope > [data-nav="${id}"]`); if (x) nav.append(x); } items(nav).forEach(x => x.classList.remove('nav-hidden')); save(); draw(); } }, 'Reset'), h('button', { type: 'button', class: 'btn primary', onclick: close }, 'Done'))));
    draw(); document.body.append(wrap);
  }
  // Pointer drag (mouse, pen and touch): the row follows the pointer; it drops between the rows it passes.
  function drag(e, a) {
    e.preventDefault(); a.classList.add('nav-drag'); a.setPointerCapture?.(e.pointerId);
    const move = ev => {
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.snav-item');
      if (!over || over === a || over.parentElement !== nav) return;
      const r = over.getBoundingClientRect(), before = nav.classList.contains('row') ? ev.clientX < r.left + r.width / 2 : ev.clientY < r.top + r.height / 2;
      nav.insertBefore(a, before ? over : over.nextElementSibling);
    };
    const up = () => { a.classList.remove('nav-drag'); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); save(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
}
