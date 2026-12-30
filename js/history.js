// History: every search and every AI conversation, kept on this device (localStorage), with delete and save.
// Searches: [{q, where, at}] newest first. Conversations: an index {id -> meta}; the messages live under their own key.
import { h, toast, download } from './util.js';

const SK = 'evd:hist:search', CK = 'evd:hist:convos';
const MAX_SEARCH = 200, MAX_CONVOS = 120;
// Returns the default when the stored value has the wrong shape (list vs object), so one bad key never breaks a page.
const read = (k, d) => {
  try {
    const v = JSON.parse(localStorage.getItem(k) || 'null');
    if (v === null || v === undefined) return d;
    if (Array.isArray(d) !== Array.isArray(v) || typeof v !== 'object') return d;
    return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : v;
  } catch { return d; }
};
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

// ---------- searches ----------
export function addSearch(q, where = 'explore') {
  q = String(q || '').trim().slice(0, 300);
  if (q.length < 2) return;
  const list = searches().filter(x => !(x.q.toLowerCase() === q.toLowerCase() && x.where === where));
  list.unshift({ q, where, at: Date.now() });
  write(SK, list.slice(0, MAX_SEARCH));
}
export const searches = () => read(SK, []).filter(x => typeof x.q === 'string');
export function removeSearch(at) { write(SK, read(SK, []).filter(x => x.at !== at)); }
export function clearSearches() { write(SK, []); }
// Recent searches as a native suggestion list under a search box.
export function attachSuggestions(input, where) {
  const id = 'hist-' + where + '-' + Math.random().toString(36).slice(2, 7);
  const dl = h('datalist', { id }, ...[...new Set(searches().filter(x => !where || x.where === where).map(x => x.q))].slice(0, 15).map(q => h('option', { value: q })));
  input.setAttribute('list', id); input.setAttribute('autocomplete', 'off');
  return dl;
}
const searchHref = x => x.where === 'hub' ? `#hub?q=${encodeURIComponent(x.q)}` : `#feed?q=${encodeURIComponent(x.q)}`;

// ---------- conversations ----------
const msgKey = id => `evd:talk:${id}`;
export function convoId(mode, key) { return `${mode}:${key}`; }
export function loadMessages(id) {
  const m = read(msgKey(id), []);
  if (m.length) return m;
  try { const old = JSON.parse(sessionStorage.getItem(msgKey(id)) || 'null'); if (old) return old; } catch { /* none */ }
  return [];
}
export function saveConversation(id, messages, meta) {
  const idx = read(CK, {});
  if (!messages.length) { delete idx[id]; localStorage.removeItem(msgKey(id)); write(CK, idx); return; }
  const prev = idx[id] || {};
  const firstQ = messages.find(m => m.role === 'user')?.content || '';
  idx[id] = { id, mode: meta.mode, title: prev.title || meta.title || firstQ.slice(0, 120), subject: meta.subject || prev.subject || '', href: meta.href || prev.href || '',
    sources: meta.mode === 'review' ? (meta.sources || prev.sources || []).map(s => ({ id: s.id, title: s.title, journal: s.journal, year: s.year, doi: s.doi, text: String(s.text || '').slice(0, 1800), inside: s.inside, dbs: s.dbs })) : undefined,
    saved: !!prev.saved, created: prev.created || Date.now(), updated: Date.now(), n: messages.length, first: firstQ.slice(0, 200) };
  // Keep the newest; never drop a saved conversation.
  const ids = Object.values(idx).sort((a, b) => b.updated - a.updated);
  for (const c of ids.slice(MAX_CONVOS)) if (!c.saved) { delete idx[c.id]; localStorage.removeItem(msgKey(c.id)); }
  if (!write(msgKey(id), messages) || !write(CK, idx)) toast('This device is out of storage for history; delete some old conversations.');
}
export const conversations = () => Object.values(read(CK, {})).sort((a, b) => (b.saved - a.saved) || (b.updated - a.updated));
export const conversation = id => read(CK, {})[id] || null;
export function deleteConversation(id) {
  const idx = read(CK, {}); delete idx[id]; write(CK, idx);
  localStorage.removeItem(msgKey(id)); try { sessionStorage.removeItem(msgKey(id)); } catch { /* none */ }
}
export function setSaved(id, saved) { const idx = read(CK, {}); if (idx[id]) { idx[id].saved = saved; write(CK, idx); } }

// A conversation as a readable Markdown file.
export function toMarkdown(meta, messages) {
  const lines = [`# ${meta.title || 'Evidara conversation'}`, '', `Evidara AI · ${meta.mode === 'study' ? 'Talk to a study' : 'Discussion of studies'} · ${new Date(meta.updated || Date.now()).toLocaleString()}`];
  if (meta.subject) lines.push('', `Study: ${meta.subject}`);
  for (const m of messages) lines.push('', m.role === 'user' ? `## You\n\n${m.content}` : `## Evidara AI\n\n${m.content}${m.meta ? `\n\n_${m.meta}_` : ''}`);
  if (meta.sources?.length) lines.push('', '## Sources', '', ...meta.sources.map((s, i) => `[${i + 1}] ${s.title}${s.journal ? ` — ${s.journal}` : ''}${s.year ? ` (${s.year})` : ''}${s.doi ? ` https://doi.org/${s.doi}` : ''}`));
  lines.push('', '_AI answers can be wrong; check them against the papers._');
  return lines.join('\n');
}
export function exportConversation(id) {
  const meta = conversation(id); const msgs = loadMessages(id);
  if (!meta || !msgs.length) { toast('Nothing to save yet'); return; }
  setSaved(id, true);
  import('./stats.js').then(S => S.track('feature', 'saved conversation')).catch(() => {});
  download(`evidara-conversation-${(meta.title || 'chat').replace(/[^\w]+/g, '-').slice(0, 50)}.md`, toMarkdown(meta, msgs), 'text/markdown');
}

// ---------- page ----------
const when = t => { const d = (Date.now() - t) / 1000; return d < 60 ? 'just now' : d < 3600 ? `${Math.floor(d / 60)} min ago` : d < 86400 ? `${Math.floor(d / 3600)} h ago` : new Date(t).toLocaleDateString(); };

export async function historyPage([tab, openId]) {
  const view = document.getElementById('view');
  tab = ['searches', 'conversations', 'following', 'notes'].includes(tab) ? tab : 'conversations';
  const body = h('div', {});
  const seg = h('div', { class: 'seg' }, ...[['conversations', 'AI conversations'], ['searches', 'Searches'], ['following', 'Topics I follow'], ['notes', 'Highlights & notes']].map(([k, l]) => h('a', { class: k === tab ? 'on' : '', href: `#history/${k}` }, l)));
  view.replaceChildren(h('div', { class: 'section wide page-fill' }, h('div', { class: 'kicker' }, 'Your reading'), h('h1', {}, 'History'),
    h('p', { class: 'meta' }, 'Your searches, AI conversations, followed topics and reading notes, kept only on this device. Delete any of them, or save a conversation to keep it pinned and download it.'), seg, body));

  if (tab === 'following') { (await import('./follow.js')).followingPanel(body); return; }
  if (tab === 'notes') { (await import('./notes.js')).notesPanel(body); return; }
  if (tab === 'searches') {
    const q = h('input', { type: 'search', class: 'hist-q', placeholder: 'Filter searches…', 'aria-label': 'Filter searches' });
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      const list = searches().filter(x => !term || x.q.toLowerCase().includes(term));
      body.replaceChildren(
        h('div', { class: 'row', style: 'gap:8px;margin:10px 0;flex-wrap:wrap' }, q,
          searches().length ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => download('evidara-searches.json', JSON.stringify(searches(), null, 2), 'application/json') }, 'Export') : null,
          searches().length ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => { if (confirm('Delete all search history on this device?')) { clearSearches(); draw(); } } }, 'Delete all') : null),
        list.length ? h('ul', { class: 'histlist' }, ...list.map(x => h('li', {},
          h('a', { href: searchHref(x) }, x.q), h('span', { class: 'meta' }, ` · ${x.where === 'hub' ? 'Research hub' : 'Explore'} · ${when(x.at)}`),
          h('button', { class: 'linkbtn', type: 'button', 'aria-label': `Delete search ${x.q}`, onclick: () => { removeSearch(x.at); draw(); } }, 'Delete'))))
          : h('div', { class: 'empty' }, searches().length ? 'No searches match that filter.' : 'No searches yet. Searches you run in Explore and the Research hub appear here.'));
    };
    q.addEventListener('input', draw); draw(); return;
  }

  if (openId) {
    const meta = conversation(openId);
    if (!meta) { body.replaceChildren(h('div', { class: 'empty' }, 'This conversation was deleted.')); return; }
    if (meta.mode === 'study' && meta.href) { location.hash = meta.href; return; }
    const { talkPanel } = await import('./talk.js');
    body.replaceChildren(h('p', {}, h('a', { href: '#history/conversations' }, '‹ All conversations')),
      talkPanel({ mode: meta.mode, sources: meta.sources || [], key: openId.slice(meta.mode.length + 1), title: meta.title, postable: meta.mode === 'review' }));
    return;
  }
  const q = h('input', { type: 'search', class: 'hist-q', placeholder: 'Filter conversations…', 'aria-label': 'Filter conversations' });
  const draw = () => {
    const term = q.value.trim().toLowerCase();
    const all = conversations();
    const list = all.filter(c => !term || `${c.subject || ''} ${c.title || ''} ${c.first || ''}`.toLowerCase().includes(term));
    body.replaceChildren(
      h('div', { class: 'row', style: 'gap:8px;margin:10px 0;flex-wrap:wrap' }, q,
        all.length ? h('button', { class: 'btn ghost small', type: 'button', title: 'Download every conversation on this device as one Markdown file', onclick: () => { const md = all.map(c => toMarkdown(c, loadMessages(c.id))).join('\n\n---\n\n'); download('evidara-conversations.md', md, 'text/markdown'); } }, 'Export all') : null,
        all.some(c => !c.saved) ? h('button', { class: 'btn ghost small', type: 'button', title: 'Delete every conversation you have not saved (pinned ones stay)', onclick: () => { const un = all.filter(c => !c.saved); if (confirm(`Delete ${un.length} unsaved conversation${un.length === 1 ? '' : 's'} on this device? Saved (pinned) ones stay. This cannot be undone.`)) { un.forEach(c => deleteConversation(c.id)); draw(); } } }, 'Delete unsaved') : null),
      list.length ? h('div', { class: 'histconvos' }, ...list.map(c => h('div', { class: 'card histconvo' + (c.saved ? ' saved' : '') },
      h('div', { class: 'rhead' }, h('div', {},
        h('div', { class: 'meta' }, `${c.mode === 'study' ? 'Talk to a study' : c.mode === 'review' ? `Discussion of ${c.sources?.length || 0} studies` : 'Question'} · ${c.n} messages · ${when(c.updated)}${c.saved ? ' · saved' : ''}`),
        h('h3', {}, c.subject || c.title)),
        h('div', { class: 'row' },
          h('a', { class: 'btn small', href: c.mode === 'study' && c.href ? c.href : `#history/conversations/${encodeURIComponent(c.id)}` }, 'Open'),
          h('button', { class: 'btn ghost small', type: 'button', title: 'Pin it and download it as a Markdown file', onclick: () => { exportConversation(c.id); draw(); } }, 'Save'),
          c.saved ? h('button', { class: 'linkbtn', type: 'button', 'aria-label': `Unpin conversation ${c.subject || c.title}`, onclick: () => { setSaved(c.id, false); draw(); } }, 'Unpin') : null,
          h('button', { class: 'linkbtn danger', type: 'button', 'aria-label': `Delete conversation ${c.subject || c.title}`, onclick: () => { if (confirm('Delete this conversation? This cannot be undone.')) { deleteConversation(c.id); draw(); } } }, 'Delete'))),
      c.first ? h('p', { class: 'meta' }, `You asked: ${c.first}`) : null)))
      : h('div', { class: 'empty' }, all.length ? 'No conversations match that filter.' : 'No conversations yet. Talk to a study on any article page, or discuss several studies in the Research hub.'));
  };
  q.addEventListener('input', draw); draw();
}
