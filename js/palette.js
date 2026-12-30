// Command palette (Ctrl+K / Cmd+K, or "/" outside a text box): jump to any page, rerun a recent search,
// reopen a conversation or followed topic, or send what you typed to Explore, the Research hub or Evidara AI.
import { h } from './util.js';

const PAGES = [['feed', 'Explore'], ['hub', 'Research hub'], ['pile', 'Evidence pile: follow topics, trends and gaps'], ['history/conversations', 'History: AI conversations'], ['history/searches', 'History: searches'], ['history/following', 'Topics I follow'],
  ['history/notes', 'Highlights & notes'], ['reels', 'Reels'], ['podcasts', 'Podcasts'], ['messages', 'Messages'], ['learn', 'Learn'], ['map', 'Map'], ['trees', 'Mind trees'], ['guide', 'Study guide'], ['studio', 'Studio'], ['publish-with-us', 'Publish with us'],
  ['tour', 'What is Evidara — take the tour'], ['shortcuts', 'Keyboard shortcuts'], ['people', 'People'], ['library', 'My Library'], ['profile', 'Profile'], ['report', 'Report & help'], ['about', 'About & sources'], ['attribution', 'Sources, licences & credits'], ['admin', 'Admin portal']];
let open = null;

async function items(q) {
  const H = await import('./history.js'); const F = await import('./follow.js'); const N = await import('./notes.js'); const R = await import('./reader.js');
  const t = q.trim(), low = t.toLowerCase();
  const match = s => !low || s.toLowerCase().includes(low);
  const out = [];
  // A typed/pasted Evidara member ID (e.g. CARD-J0XSG6): jump straight to that member or verify the ID.
  if (/^[A-Za-z]{3,5}-?[0-9A-Za-z]{4,8}$/.test(t)) {
    try { const P = await import('./ids.js'); const r = P.parseId(t); if (r.ok) out.push(
      { group: 'Evidara ID', label: `Open member ${r.id}`, hint: r.domain, href: `#u/${encodeURIComponent(r.id)}` },
      { group: 'Evidara ID', label: `Verify ID ${r.id}`, hint: 'format & check character', href: `#id/${encodeURIComponent(r.id)}` }); }
    catch { /* ids.js unavailable — skip */ }
  }
  const pages = PAGES.filter(([, l]) => match(l)).map(([r, l]) => r === 'shortcuts' ? { group: 'Go to', label: l, hint: '?', run: () => shortcutSheet() } : r === 'tour' ? { group: 'Go to', label: l, run: () => import('./about.js').then(A => A.welcomeTour()) } : { group: 'Go to', label: l, href: '#' + r });
  if (low && pages.length) out.push(...pages); // a page name typed: jump there first
  if (t.length >= 2) out.push(
    { group: 'Search', label: `Search papers for “${t}”`, href: `#feed?q=${encodeURIComponent(t)}`, run: () => H.addSearch(t, 'explore') },
    { group: 'Search', label: `Gather from every database in the Research hub: “${t}”`, href: `#hub?q=${encodeURIComponent(t)}` },
    { group: 'Search', label: `Ask Evidara AI: “${t}”`, href: `#hub?q=${encodeURIComponent(t)}&ask=1` },
    { group: 'Search', label: `Follow “${t}” as an evidence pile (trends, changes and gaps)`, href: `#pile?new=1&q=${encodeURIComponent(t)}` });
  if (!(low && pages.length)) out.push(...pages);
  out.push(...R.unfinished().filter(x => match(x.title)).slice(0, 4).map(x => ({ group: 'Continue reading', label: x.title, hint: `${Math.round(x.frac * 100)}% read · ${R.ago(x.at)}`, href: x.href })));
  out.push(...F.follows().filter(f => match(f.q)).slice(0, 5).map(f => ({ group: 'Topics you follow', label: f.q, hint: f.newCount ? `${f.newCount} new` : '', href: `#feed?q=${encodeURIComponent(f.q)}`, run: () => F.markSeen(f.q) })));
  out.push(...[...new Map(H.searches().filter(s => match(s.q)).map(s => [s.q.toLowerCase() + s.where, s])).values()].slice(0, 6).map(s => ({ group: 'Recent searches', label: s.q, hint: s.where === 'hub' ? 'Research hub' : 'Explore', href: s.where === 'hub' ? `#hub?q=${encodeURIComponent(s.q)}` : `#feed?q=${encodeURIComponent(s.q)}` })));
  out.push(...H.conversations().filter(c => match(`${c.subject} ${c.title} ${c.first}`)).slice(0, 5).map(c => ({ group: 'Conversations', label: c.subject || c.title, hint: `${c.n} messages`, href: c.mode === 'study' && c.href ? c.href : `#history/conversations/${encodeURIComponent(c.id)}` })));
  out.push(...N.allNotes().map(n => ({ ...n, _c: (n.comments || []).map(c => c.text).join(' ') })).filter(n => match(`${n.quote} ${n._c} ${n.title}`)).slice(0, 4).map(n => ({ group: 'Notes', label: n._c || n.quote, hint: n.title?.slice(0, 50), href: n.href || `#paper/${encodeURIComponent(n.key)}/read` })));
  return out.slice(0, 40);
}

export function openPalette(initial = '') {
  if (open) { open.input.focus(); return; }
  const input = h('input', { type: 'search', class: 'pal-in', placeholder: 'Search papers, jump to a page, reopen a conversation…', 'aria-label': 'Command palette', autocomplete: 'off', value: initial });
  const list = h('div', { class: 'pal-list', role: 'listbox' });
  let cur = [], idx = 0;
  const close = () => { m.remove(); open = null; document.removeEventListener('keydown', onKey, true); };
  const go = it => { if (!it) return; close(); it.run?.(); if (it.href) location.hash = it.href; };
  const draw = async () => {
    const q = input.value; cur = await items(q); if (input.value !== q) return; idx = Math.min(idx, Math.max(0, cur.length - 1));
    let last = '';
    list.replaceChildren(...(cur.length ? cur.flatMap((it, i) => {
      const head = it.group !== last ? h('div', { class: 'pal-group' }, it.group) : null; last = it.group;
      return [head, h('button', { type: 'button', role: 'option', class: 'pal-item' + (i === idx ? ' on' : ''), 'aria-selected': String(i === idx), onmousemove: () => { if (idx !== i) { idx = i; mark(); } }, onclick: () => go(it) },
        h('span', {}, it.label), it.hint ? h('span', { class: 'meta' }, it.hint) : null)];
    }).filter(Boolean) : [h('div', { class: 'empty' }, 'Nothing matches. Type at least two letters to search papers.')]));
  };
  const mark = () => list.querySelectorAll('.pal-item').forEach((b, i) => { b.classList.toggle('on', i === idx); b.setAttribute('aria-selected', String(i === idx)); if (i === idx) b.scrollIntoView({ block: 'nearest' }); });
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(cur.length - 1, idx + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); mark(); }
    else if (e.key === 'Enter' && document.activeElement === input) { e.preventDefault(); go(cur[idx]); }
  };
  input.addEventListener('input', () => { idx = 0; draw(); });
  const m = h('div', { class: 'modal palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette', onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'pal-card glass' }, input, list, h('div', { class: 'pal-foot meta' }, '↑ ↓ to move · Enter to open · Esc to close · Ctrl K anywhere')));
  document.body.append(m); document.addEventListener('keydown', onKey, true);
  open = { input }; input.focus(); draw();
  import('./stats.js').then(S => S.track('feature', 'command palette')).catch(() => {});
}

// "?" anywhere: every keyboard shortcut on one sheet.
export function shortcutSheet() {
  if (document.querySelector('.kbd-sheet')) return;
  const k = (...keys) => h('td', {}, ...keys.map(x => h('kbd', {}, x)));
  const row = (keys, what) => h('tr', {}, k(...keys), h('td', {}, what));
  const close = () => { m.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); close(); } };
  const m = h('div', { class: 'kbd-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts', onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'card kbd-card' }, h('div', { class: 'rhead' }, h('h2', {}, 'Keyboard shortcuts'), h('button', { class: 'linkbtn', type: 'button', onclick: () => close() }, 'Close')),
      h('h3', {}, 'Anywhere'), h('table', {}, h('tbody', {}, row(['Ctrl', 'K'], 'Quick search: pages, papers, Evidara AI, recent searches, notes, continue reading'), row(['/'], 'Quick search (when you are not typing)'), row(['?'], 'Show or hide this sheet'), row(['Esc'], 'Close a dialog'))),
      h('h3', {}, 'Paper reader'), h('table', {}, h('tbody', {}, row(['J'], 'Next section'), row(['K'], 'Previous section'), row(['F'], 'Focus mode: hide menus and side panels'), row(['+'], 'Larger text'), row(['−'], 'Smaller text'), row(['Esc'], 'Leave focus mode'))),
      h('h3', {}, 'Quick search'), h('table', {}, h('tbody', {}, row(['↑', '↓'], 'Move'), row(['Enter'], 'Open'))),
      h('p', { class: 'meta' }, 'On a Mac, use ⌘ instead of Ctrl.')));
  document.body.append(m); document.addEventListener('keydown', onKey, true);
  m.querySelector('button')?.focus();
  import('./stats.js').then(S => S.track('feature', 'keyboard shortcuts')).catch(() => {});
}

export function installPalette() {
  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openPalette(); }
    else if (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('.palette')) { e.preventDefault(); shortcutSheet(); }
  });
}
