// Follow a topic: save a search and see how many new open-access papers appeared since you last looked.
// Counts come from Europe PMC (title/abstract match, open access, first published after your last visit).
// Kept on this device only.
import { h, toast } from './util.js';

// Own key: 'evd:follows' belongs to the older journal/author Follow button (an object, not a list).
const K = 'evd:topics';
(() => { // one-time repair: topic follows briefly shared 'evd:follows'; move a list found there to 'evd:topics'
  try {
    const old = JSON.parse(localStorage.getItem('evd:follows') || 'null');
    if (Array.isArray(old)) {
      const mine = JSON.parse(localStorage.getItem(K) || '[]');
      const topics = old.filter(f => f && typeof f.q === 'string');
      if (!localStorage.getItem(K) || !mine.length) localStorage.setItem(K, JSON.stringify(topics));
      localStorage.setItem('evd:follows', '{}');
    }
  } catch { /* storage blocked */ }
})();
const read = () => { try { const v = JSON.parse(localStorage.getItem(K) || '[]'); return Array.isArray(v) ? v.filter(f => f && typeof f.q === 'string') : []; } catch { return []; } };
const write = v => { try { localStorage.setItem(K, JSON.stringify(v)); } catch { /* full */ } };
const today = () => new Date().toISOString().slice(0, 10);
const norm = q => String(q || '').trim().replace(/\s+/g, ' ');

export const follows = read;
export const isFollowing = q => read().some(f => f.q.toLowerCase() === norm(q).toLowerCase());
export function follow(q) {
  q = norm(q); if (q.length < 3) { toast('Search for a topic first'); return false; }
  if (isFollowing(q)) return true;
  const list = read(); list.unshift({ q, since: today(), at: Date.now(), newCount: 0, checked: 0 }); write(list.slice(0, 40));
  import('./stats.js').then(S => S.track('feature', 'followed a topic')).catch(() => {});
  toast(`Following "${q}". New papers will show in Explore.`); return true;
}
export function unfollow(q) { write(read().filter(f => f.q.toLowerCase() !== norm(q).toLowerCase())); }
// Mark a topic as seen: new papers are counted from today.
export function markSeen(q) { const list = read(); const f = list.find(x => x.q.toLowerCase() === norm(q).toLowerCase()); if (f) { f.seenFrom = f.since; f.since = today(); f.newCount = 0; write(list); } }

// A Follow / Following toggle for a search box. getQ() returns the current query.
export function followButton(getQ) {
  const b = h('button', { class: 'btn ghost small followbtn', type: 'button' });
  const paint = () => { const on = isFollowing(getQ()); b.textContent = on ? '✓ Following' : '+ Follow topic'; b.classList.toggle('on', on); b.title = on ? 'Stop following this topic' : 'Get a count of new papers on this topic every time you open Evidara'; };
  b.addEventListener('click', () => { const q = getQ(); if (isFollowing(q)) { unfollow(q); toast('Unfollowed'); } else follow(q); paint(); });
  b.repaint = paint; paint();
  return b;
}

// Check every followed topic for new papers (at most once an hour per topic).
export async function checkAll({ force = false } = {}) {
  const list = read(); if (!list.length) return list;
  const A = await import('./api.js');
  await Promise.all(list.map(async f => {
    if (!force && f.checked && Date.now() - f.checked < 3600e3) return;
    // OpenAlex answers in about a second (Europe PMC can take a minute); Europe PMC is the fallback.
    try {
      const r = await fetch(A.oaUrl(`https://api.openalex.org/works?search=${encodeURIComponent(f.q)}&filter=is_oa:true,from_publication_date:${f.since},to_publication_date:${today()}&per-page=1&select=id`)).then(x => { if (!x.ok) throw new Error(x.status); return x.json(); });
      f.newCount = r.meta?.count || 0; f.checked = Date.now(); f.via = 'OpenAlex';
    } catch {
      try {
        const days = Math.max(1, Math.ceil((Date.now() - new Date(f.since + 'T00:00:00Z').getTime()) / 864e5));
        const r = await A.searchArticles({ query: f.q, days, pageSize: 1 });
        f.newCount = r.hitCount || 0; f.checked = Date.now(); f.via = 'Europe PMC';
      } catch { /* keep the old count */ }
    }
  }));
  write(list);
  return list;
}

// Rail card for Explore: topics you follow with new-paper counts.
export function followCard() {
  const box = h('div', { class: 'rcard followcard' });
  const draw = list => {
    box.replaceChildren(h('div', { class: 'rhead' }, h('b', {}, 'Topics you follow'), h('a', { href: '#history/following' }, 'Manage')),
      list.length ? h('div', { class: 'follows' }, ...list.slice(0, 8).map(f => h('a', { class: 'follow', href: `#feed?q=${encodeURIComponent(f.q)}`, onclick: () => markSeen(f.q) },
        h('span', { title: f.q }, f.q), f.newCount ? h('b', { class: 'newbadge', title: `New open-access papers since ${f.since}` }, `${f.newCount.toLocaleString()} new`) : h('span', { class: 'meta' }, f.checked ? 'up to date' : '…'))))
        : h('p', { class: 'meta' }, 'Search for a topic, then tap "+ Follow topic". Each time you open Evidara you will see how many new papers it has.'));
  };
  draw(read());
  checkAll().then(draw).catch(() => {});
  return box;
}

// History tab
export function followingPanel(body) {
  const draw = () => {
    const list = read();
    body.replaceChildren(list.length ? h('div', { class: 'histconvos' }, ...list.map(f => h('div', { class: 'card histconvo' },
      h('div', { class: 'rhead' }, h('div', {}, h('div', { class: 'meta' }, `Following since ${new Date(f.at).toLocaleDateString()} · new papers counted from ${f.since}`), h('h3', {}, f.q)),
        h('div', { class: 'row' }, f.newCount ? h('span', { class: 'newbadge' }, `${f.newCount.toLocaleString()} new`) : null,
          h('a', { class: 'btn small', href: `#feed?q=${encodeURIComponent(f.q)}`, onclick: () => markSeen(f.q) }, 'Open'),
          h('a', { class: 'btn ghost small', href: `#hub?q=${encodeURIComponent(f.q)}` }, 'Analyse in hub'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { unfollow(f.q); draw(); } }, 'Unfollow'))))))
      : h('div', { class: 'empty' }, 'You are not following any topics yet. Search in Explore, then tap "+ Follow topic".'));
  };
  draw();
  checkAll({ force: true }).then(() => { if (document.body.contains(body)) draw(); }).catch(() => {});
}
