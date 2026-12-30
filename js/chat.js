// Private chat between verified members (with permission), member profile pages, and privacy settings.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { domainByCode } from './ids.js';
import { online, user, api, openSignIn, onAuth, token } from './backend.js';
import { linkify } from './util.js';
import { driveReady, uploadToDrive, driveImage, driveOpen } from './gdrive.js';
import { CONFIG } from './config.js';

const view = document.getElementById('view');
const initials = n => String(n || '?').split(/[\s@]+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
const PATIENT = [/\b\d{4}\s?\d{4}\s?\d{4}\b/, /\b(MRN|UHID|IP ?No|OPD ?No)\b/i, /\b(DOB|date of birth)\b/i, /\b\d{2}[\/-]\d{2}[\/-](19|20)\d{2}\b/, /\b[6-9]\d{9}\b/];
const notReady = () => view.replaceChildren(h('section', { class: 'section narrow msg-gate' }, h('div', { class: 'kicker' }, 'Community'), h('h2', {}, 'Messages'),
  h('div', { class: 'card msg-gate-card' },
    h('span', { class: 'msg-gate-ico' }, icon('chat', 26)),
    h('h3', {}, online() ? 'Private messages between members' : 'Messages are not connected here'),
    h('p', { class: 'meta' }, online() ? 'Sign in to talk one-to-one with verified healthcare members and the Evidara admins.' : 'Private messages need Evidara accounts, which are not connected on this site.'),
    online() ? h('ul', { class: 'msg-gate-list' },
      h('li', {}, h('b', {}, 'With permission'), ' A chat opens after the other person accepts your request, or straight away if they allow direct messages.'),
      h('li', {}, h('b', {}, 'Private'), ' Admins do not read members\u2019 chats. You can report a conversation, which shares it with them.'),
      h('li', {}, h('b', {}, 'Patient-safe'), ' Messages are screened for patient identifiers before they are sent.')) : null,
    online() ? h('div', { class: 'row msg-gate-cta' }, h('button', { class: 'btn', type: 'button', onclick: openSignIn }, 'Sign in'), h('a', { class: 'btn ghost', href: '#people' }, 'Find people')) : null)));

// ---------- unread badge ----------
let badgeTimer = 0;
export function startUnreadBadge() {
  const paint = n => document.querySelectorAll('[data-nav="messages"]').forEach(a => { let b = a.querySelector('.nbadge'); if (!b) { b = h('span', { class: 'nbadge' }); a.append(b); } b.textContent = n > 99 ? '99+' : String(n || ''); b.hidden = !n; });
  const tick = async () => {
    if (!online() || !user()) { paint(0); return; }
    try { const [c, r] = await Promise.all([api('/chats'), api('/connections')]); paint((c.unread || 0) + (r.incoming?.length || 0)); } catch { /* ignore */ }
  };
  clearInterval(badgeTimer); badgeTimer = setInterval(tick, 45000); tick();
  onAuth(tick);
  return tick;
}

// ---------- Messages page ----------
// Same avatar colour as People (FNV-1a hash, golden-angle hue) so a person looks the same everywhere.
const avHue = n => { let x = 2166136261; for (const c of String(n || '')) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; } return Math.round((x % 1000) * 137.508) % 360; };
const av = (name, cls = '') => h('span', { class: 'av lg ppl-av ' + cls, style: `--h:${avHue(name)}` }, initials(name));
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const dayLabel = d => { const now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1); return sameDay(d, now) ? 'Today' : sameDay(d, y) ? 'Yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }); };
const hhmm = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const shortWhen = iso => { if (!iso) return ''; const d = new Date(iso); return sameDay(d, new Date()) ? hhmm(d) : (Date.now() - d) < 6 * 864e5 ? d.toLocaleDateString([], { weekday: 'short' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };

export async function messages([withId]) {
  if (!online() || !user()) return notReady();
  const listBox = h('div', { class: 'chatlist' });
  const threadBox = h('section', { class: 'chatthread glass' });
  const tabs = h('div', { class: 'msg-tabs', role: 'tablist' });
  const q = h('input', { type: 'search', placeholder: 'Search conversations', 'aria-label': 'Search conversations' });
  let tab = 'chats', conn = { incoming: [], outgoing: [], connected: [], blocked: [] }, chats = [];
  // phone: list OR thread, never both stacked
  const wrap = h('div', { class: 'chatwrap' + (withId ? ' has-thread' : '') },
    h('aside', { class: 'chatside glass' },
      h('div', { class: 'msg-head' }, h('div', {}, h('div', { class: 'kicker' }, 'Community'), h('h2', {}, 'Messages')), h('a', { class: 'btn small ghost', href: '#messages/admin', title: 'Message the Evidara admins' }, icon('shield', 15), ' Admin')),
      h('label', { class: 'msg-search' }, icon('search', 16), q), tabs, listBox,
      h('p', { class: 'msg-privacy meta' }, icon('shield', 13), ' Private between members. Screened for patient details before sending.')),
    threadBox);
  view.replaceChildren(wrap);
  q.addEventListener('input', () => drawList());
  const loadLists = async () => {
    try { [chats, conn] = await Promise.all([api('/chats').then(r => r.chats), api('/connections')]); } catch (e) { toast(e.message); }
    drawTabs(); drawList();
  };
  const unreadN = () => chats.reduce((s, c) => s + (c.unread || 0), 0);
  const drawTabs = () => tabs.replaceChildren(...[['chats', 'Chats', unreadN()], ['requests', 'Requests', conn.incoming.length], ['people', 'Connections', conn.connected.length]].map(([k, l, n]) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : '', onclick: () => { tab = k; drawTabs(); drawList(); } }, l, n ? h('span', { class: 'msg-count' + (k === 'people' ? ' soft' : '') }, String(n)) : null)));
  const match = (...xs) => { const t = q.value.trim().toLowerCase(); return !t || xs.some(x => String(x || '').toLowerCase().includes(t)); };
  const row = (id, name, sub, when, unread, tag) => h('a', { class: 'chatrow' + (id === withId ? ' on' : '') + (unread ? ' unread' : ''), href: `#messages/${encodeURIComponent(id)}` },
    av(name), h('span', { class: 'cr-txt' }, h('span', { class: 'cr-top' }, h('b', {}, name), tag ? h('span', { class: 'chip tiny' }, tag) : null, h('span', { class: 'cr-when' }, when || '')),
      h('span', { class: 'cr-sub' }, h('span', { class: 'cr-last' }, sub || ''), unread ? h('span', { class: 'nbadge' }, String(unread)) : null)));
  const emptyCard = (ico, title, text, cta) => h('div', { class: 'msg-empty' }, h('span', { class: 'msg-gate-ico sm' }, icon(ico, 20)), h('b', {}, title), h('p', { class: 'meta' }, text), cta || null);
  function drawList() {
    if (tab === 'chats') {
      const list = chats.filter(c => match(c.name, c.last));
      listBox.replaceChildren(...(list.length ? list.map(c => row(c.with, c.name, c.last, shortWhen(c.lastAt), c.unread, c.admin ? 'Admin' : ''))
        : [chats.length ? h('p', { class: 'meta', style: 'padding:10px' }, 'No conversations match.') : emptyCard('chat', 'No conversations yet', 'Open a verified member’s profile and send a chat request, or message the admins.', h('a', { class: 'btn small', href: '#people' }, 'Find people'))]));
    } else if (tab === 'requests') {
      const act = async (id, a) => { try { await api(`/connections/${id}/${a}`, { method: 'POST' }); toast(a === 'accept' ? 'Accepted. You can chat now.' : a === 'decline' ? 'Declined' : a === 'block' ? 'Blocked' : a === 'unblock' ? 'Unblocked. They can send you a new request.' : 'Withdrawn'); loadLists(); startUnreadBadge(); } catch (e) { toast(e.message); } };
      const inc = conn.incoming.filter(r => match(r.name, r.note)), out = conn.outgoing.filter(r => match(r.name));
      listBox.replaceChildren(h('div', { class: 'msg-sub' }, 'Asking to chat with you'),
        ...(inc.length ? inc.map(r => h('div', { class: 'reqcard' }, h('a', { class: 'req-who', href: `#member/${r.memberId}` }, av(r.name), h('span', {}, h('b', {}, r.name), h('span', { class: 'meta' }, `${r.memberId}${r.at ? ' · ' + shortWhen(r.at) : ''}`))),
          r.note ? h('p', { class: 'reqnote' }, '“' + r.note + '”') : null,
          h('div', { class: 'req-act' }, h('button', { class: 'btn small', type: 'button', onclick: () => act(r.id, 'accept') }, 'Accept'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => act(r.id, 'decline') }, 'Decline'), h('button', { class: 'linkbtn danger', type: 'button', onclick: () => act(r.id, 'block') }, 'Block'))))
          : [h('p', { class: 'meta', style: 'padding:4px 10px' }, 'No requests waiting.')]),
        h('div', { class: 'msg-sub' }, 'You asked'),
        ...(out.length ? out.map(r => h('div', { class: 'chatrow static' }, av(r.name), h('span', { class: 'cr-txt' }, h('span', { class: 'cr-top' }, h('b', {}, r.name)), h('span', { class: 'cr-sub' }, h('span', { class: 'cr-last' }, r.status === 'declined' ? 'Declined' : 'Waiting for a reply'),
          r.status === 'pending' ? h('button', { class: 'linkbtn', type: 'button', onclick: () => act(r.id, 'withdraw') }, 'Withdraw') : null)))) : [h('p', { class: 'meta', style: 'padding:4px 10px' }, 'None.')]),
        ...((conn.blocked || []).length ? [h('div', { class: 'msg-sub' }, 'Blocked by you'), ...conn.blocked.filter(r => match(r.name)).map(r => h('div', { class: 'chatrow static' }, av(r.name), h('span', { class: 'cr-txt' }, h('span', { class: 'cr-top' }, h('b', {}, r.name)), h('span', { class: 'cr-sub' }, h('span', { class: 'cr-last' }, 'Cannot message you'),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => { if (confirm(`Unblock ${r.name}? They will be able to send you a new chat request.`)) act(r.id, 'unblock'); } }, 'Unblock')))))] : []));
    } else {
      const list = conn.connected.filter(c => match(c.name, c.memberId));
      listBox.replaceChildren(...(list.length ? list.map(c => row(c.memberId, c.name, c.memberId, '', 0, '')) : [emptyCard('people', 'No connections yet', 'People you connect with appear here, ready to message.', h('a', { class: 'btn small', href: '#people' }, 'Find people'))]));
    }
  }
  let pollT = 0, lastAt = '', lastDay = null, lastSender = null;
  async function openThread(id) {
    clearInterval(pollT); lastAt = ''; lastDay = null; lastSender = null;
    if (!id) { threadBox.replaceChildren(h('div', { class: 'chatempty' }, emptyCard('chat', 'Your messages', 'Choose a conversation on the left, or accept a request to start chatting. Chats are private between you two.'))); return; }
    let person;
    threadBox.replaceChildren(h('div', { class: 'chatempty' }, h('span', { class: 'spinner' })));
    try { person = await api('/people/' + encodeURIComponent(id)); } catch (e) { threadBox.replaceChildren(h('div', { class: 'chatempty' }, emptyCard('info', 'Could not open this chat', e.message, h('a', { class: 'btn small ghost', href: '#messages' }, 'Back to messages')))); return; }
    const m = person.member, rel = person.relation;
    const msgs = h('div', { class: 'msgs', 'aria-live': 'polite' });
    const ta = h('textarea', { placeholder: rel.canMessage ? 'Write a message…' : 'Chat opens after they accept your request', disabled: !rel.canMessage, maxlength: 4000, rows: 1, 'aria-label': 'Message' });
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; };
    ta.addEventListener('input', grow);
    const markSeen = () => { const mine = msgs.querySelectorAll('.bub.mine'); mine.forEach((b, i) => { const s = b.querySelector('.bub-state'); if (s) s.hidden = i !== mine.length - 1; }); };
    const add = list => {
      if (!list.length) return;
      if (!lastAt) msgs.replaceChildren();
      for (const x of list) {
        const d = new Date(x.at);
        if (!lastDay || !sameDay(d, lastDay)) { msgs.append(h('div', { class: 'daysep' }, h('span', {}, dayLabel(d)))); lastSender = null; }
        const cont = lastSender === (x.mine ? 'me' : 'them');
        const del = x.mine ? h('button', { class: 'bub-del', type: 'button', title: 'Delete for both of you', 'aria-label': 'Delete message', onclick: async e => { if (!confirm('Delete this message for both of you?')) return; try { await api('/messages/' + x.id, { method: 'DELETE' }); e.target.closest('.bub').remove(); markSeen(); } catch (er) { toast(er.message); } } }, icon('close', 12)) : null;
        msgs.append(h('div', { class: 'bub' + (x.mine ? ' mine' : '') + (cont ? ' cont' : '') },
          x.text ? h('div', { class: 'bub-text' }, linkify(x.text)) : null, ...(x.attachments || []).map(attEl),
          h('div', { class: 'bub-meta' }, hhmm(d), x.mine ? h('span', { class: 'bub-state' }, x.read ? ' · Seen' : ' · Sent') : null), del));
        lastDay = d; lastSender = x.mine ? 'me' : 'them'; lastAt = x.at;
      }
      markSeen();
      msgs.scrollTop = msgs.scrollHeight;
    };
    const pull = async () => { try { const r = await api(`/chats/${encodeURIComponent(id)}?after=${encodeURIComponent(lastAt)}`); add(r.messages); } catch { /* not open yet */ } };
    const pending = [];
    const pendBox = h('div', { class: 'pend' });
    const drawPend = () => { pendBox.hidden = !pending.length; pendBox.replaceChildren(...pending.map((a, i) => h('span', { class: 'chip pick on' }, a.kind === 'image' ? '' : a.kind === 'drive' ? '' : '', a.name, h('button', { class: 'linkbtn', type: 'button', 'aria-label': 'Remove', onclick: () => { pending.splice(i, 1); drawPend(); } }, ' ×')))); };
    drawPend();
    const fileIn = h('input', { type: 'file', multiple: true, hidden: true, accept: 'image/*,application/pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv', onchange: async () => {
      for (const f of fileIn.files) {
        try {
          if (f.type.startsWith('image/')) pending.push({ kind: 'image', name: f.name, dataUrl: await shrink(f) });
          else if (f.size <= 1.8e6) pending.push({ kind: 'file', name: f.name, dataUrl: await asDataUrl(f) });
          else if (driveReady()) { toast(`Uploading ${f.name} to your Google Drive…`); const r = await uploadToDrive(f); pending.push({ kind: 'drive', name: r.name, id: r.id, mime: r.mime }); }
          else toast(`${f.name} is over 1.8 MB`);
        } catch (e) { toast(e.message); }
      }
      fileIn.value = ''; drawPend();
    } });
    const sendB = h('button', { class: 'btn send-btn', type: 'button', disabled: !rel.canMessage, 'aria-label': 'Send', title: 'Send (Enter). New line: Shift + Enter', onclick: () => send() }, icon('send', 18));
    const send = async () => {
      const text = ta.value.trim(); if (!text && !pending.length) return;
      if (PATIENT.some(re => re.test(text))) { toast('Looks like patient details (ID, phone, date of birth). Remove them before sending.'); return; }
      const links = (text.match(/https?:\/\/[^\s<>"]+/g) || []).slice(0, 3).map(url => ({ kind: 'link', url }));
      sendB.disabled = true;
      try { await api('/chats/' + encodeURIComponent(id), { method: 'POST', body: { text, attachments: [...pending, ...links] } }); ta.value = ''; grow(); pending.length = 0; drawPend(); await pull(); loadLists(); } catch (e) { toast(e.message); }
      sendB.disabled = false; ta.focus();
    };
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    const report = async () => { const reason = prompt('Report this conversation to the Evidara admin. What happened? (The admin will be able to read this conversation.)'); if (reason === null) return; try { await api(`/chats/${encodeURIComponent(id)}/report`, { method: 'POST', body: { reason } }); toast('Reported to the admin'); } catch (e) { toast(e.message); } };
    const block = async () => { if (!confirm(`Block ${m.name}? They will not be able to message you.`)) return; try { await api(`/connections/${rel.connId}/block`, { method: 'POST' }); toast('Blocked'); openThread(id); } catch (e) { toast(e.message); } };
    threadBox.replaceChildren(
      h('header', { class: 'chathead' },
        h('a', { class: 'iconbtn chat-back', href: '#messages', 'aria-label': 'Back to conversations' }, icon('back', 20)),
        h('a', { class: 'chat-who', href: m.admin ? '#messages/admin' : `#member/${m.id}` }, av(m.name),
          h('span', { class: 'chat-who-txt' }, h('b', {}, m.name, m.verified ? h('span', { class: 'chat-ver', title: 'Verified healthcare member' }, icon('check', 12)) : null),
            h('span', { class: 'meta' }, [m.admin ? 'Evidara admin' : m.role, m.id !== 'admin' ? m.id : ''].filter(Boolean).join(' · ')))),
        h('div', { class: 'chat-acts' },
          h('button', { class: 'iconbtn', type: 'button', title: 'Report this conversation', 'aria-label': 'Report this conversation', onclick: report }, icon('flag', 17)),
          rel.connId && !m.admin ? h('button', { class: 'iconbtn', type: 'button', title: `Block ${m.name}`, 'aria-label': `Block ${m.name}`, onclick: block }, icon('block', 17)) : null)),
      ...(rel.canMessage ? [] : [h('div', { class: 'note chat-note' }, relText(rel, m))]),
      msgs,
      pendBox,
      h('div', { class: 'chatcomposer2' + (rel.canMessage ? '' : ' off') },
        h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Attach images or files', title: 'Attach images, PDFs, documents (large files go to your Google Drive)', disabled: !rel.canMessage, onclick: () => fileIn.click() }, icon('clip', 19)), fileIn,
        ta, sendB),
      h('p', { class: 'chat-hint meta' }, 'Enter to send · Shift + Enter for a new line · never share patient details'));
    msgs.replaceChildren(h('div', { class: 'chat-hello' }, av(m.name, 'xl'), h('b', {}, m.name), h('span', { class: 'meta' }, rel.canMessage ? 'Say hello. Messages are private between you two.' : relText(rel, m))));
    await pull(); startUnreadBadge();
    if (rel.canMessage && matchMedia('(pointer:fine)').matches) ta.focus();
    pollT = setInterval(() => { if (!document.body.contains(msgs)) { clearInterval(pollT); return; } pull(); }, 5000);
  }
  await loadLists();
  openThread(withId);
}
function relText(rel, m) {
  return { requested: `Waiting for ${m.name} to accept your chat request.`, incoming: `${m.name} asked to chat. Accept it under Requests.`, closed: `${m.name} is not accepting chat requests.`,
    blocked: 'Chat is blocked.', declined: `${m.name} declined your request.`, none: `Send ${m.name} a chat request from their profile.`, 'signed-out': 'Sign in to chat.' }[rel.state] || '';
}

// ---------- member profile page ----------
export async function memberPage([id]) {
  if (!online()) { view.replaceChildren(h('div', { class: 'empty' }, 'Member profiles need Evidara accounts, which are not connected on this site.')); return; }
  view.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading profile…'));
  let r;
  try { r = await api('/people/' + encodeURIComponent(id)); } catch (e) { view.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const m = r.member, rel = r.relation;
  const note = h('textarea', { placeholder: `A short note to ${m.name}: who you are and why you'd like to chat (optional)`, rows: 3, maxlength: 500 });
  const action = () => {
    if (rel.state === 'signed-out') return h('button', { class: 'btn', type: 'button', onclick: openSignIn }, 'Sign in to chat');
    if (rel.state === 'self') return h('a', { class: 'btn ghost', href: '#profile' }, 'Edit your profile & privacy');
    if (rel.canMessage) return h('a', { class: 'btn', href: `#messages/${encodeURIComponent(m.id)}` }, icon('chat', 16), ' Message');
    if (rel.state === 'incoming') return h('a', { class: 'btn', href: '#messages' }, 'They asked to chat: answer in Messages');
    if (rel.state === 'requested') return h('span', { class: 'chip warn' }, 'Request sent · waiting for them to accept');
    if (rel.state === 'closed') return h('span', { class: 'chip' }, 'Not accepting chat requests');
    if (rel.state === 'blocked') return h('span', { class: 'chip bad' }, 'Chat unavailable');
    if (!user()?.verified && !user()?.admin) return h('span', { class: 'chip warn' }, 'Get verified to send chat requests');
    return h('div', { class: 'reqbox' }, note, h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (PATIENT.some(re => re.test(note.value))) { toast('Remove patient details from your note'); return; }
      try { const x = await api('/connections/' + encodeURIComponent(m.id), { method: 'POST', body: { note: note.value.trim() } }); toast(x.state === 'connected' || x.state === 'open' ? 'You can chat now' : 'Chat request sent'); memberPage([id]); } catch (e) { toast(e.message); }
    } }, 'Request to chat'));
  };
  const contactRows = Object.entries(r.contact || {});
  const label = { email: 'Email', phone: 'Phone', website: 'Website', linkedin: 'LinkedIn', other: 'Other' };
  const linkFor = (k, v) => k === 'email' ? `mailto:${v}` : k === 'phone' ? `tel:${v.replace(/[^\d+]/g, '')}` : /^https?:\/\//.test(v) ? v : null;
  view.replaceChildren(h('section', { class: 'section narrow memberpage' },
    h('div', { class: 'card memberhero glass' }, h('span', { class: 'av xl' }, initials(m.name)),
      h('div', {}, h('h2', {}, m.name), h('div', { class: 'meta' }, [m.role, m.institution].filter(Boolean).join(' · ')),
        h('div', { class: 'chips', style: 'margin-top:8px' }, m.admin ? h('span', { class: 'chip ok' }, 'Evidara admin') : null, m.verified ? h('span', { class: 'chip ok' }, 'Verified member') : null,
          m.id !== 'admin' ? h('span', { class: 'idbadge sm' }, m.id) : null, m.domain ? h('span', { class: 'chip' }, domainByCode(m.domain)?.[1] || m.domain) : null,
          m.orcid ? h('a', { class: 'chip', href: `https://orcid.org/${m.orcid}`, target: '_blank', rel: 'noopener noreferrer' }, 'ORCID ↗') : null))),
    h('div', { class: 'card' }, h('h3', {}, 'Chat'), action(),
      h('p', { class: 'meta', style: 'margin-top:10px' }, m.dmPolicy === 'open' ? 'Accepts messages from any verified member.' : m.dmPolicy === 'closed' ? 'Not accepting chat requests.' : 'Chat opens after they accept your request.')),
    h('div', { class: 'card' }, h('h3', {}, 'Contact details'),
      contactRows.length ? h('div', { class: 'contacts' }, ...contactRows.map(([k, v]) => { const href = linkFor(k, v); return h('div', { class: 'vrow' }, h('span', { class: 'chip' }, label[k] || k), href ? h('a', { href, target: k === 'website' || k === 'linkedin' ? '_blank' : null, rel: 'noopener noreferrer' }, v) : h('span', {}, v)); }))
        : h('p', { class: 'meta' }, rel.state === 'signed-out' ? 'Sign in to see contact details this member shares.' : 'No contact details shared with you.'))));
}

// ---------- privacy settings card (Profile) ----------
export function privacyCard() {
  if (!online() || !user()) return null;
  const box = h('div', { class: 'card privacy' }, h('h3', {}, 'Messages & contact privacy'), h('div', { class: 'meta' }, 'Loading…'));
  (async () => {
    let pv = { dm: 'request', contact: {} };
    try { pv = await api('/me/privacy'); } catch { /* defaults */ }
    const dm = h('select', { 'aria-label': 'Who can message me' }, ...[['request', 'Verified members, after I accept their request (recommended)'], ['open', 'Any verified member, without a request'], ['closed', 'Nobody (admin can still reach me)']].map(([v, l]) => h('option', { value: v, selected: v === pv.dm }, l)));
    const fields = [['email', 'Email', 'name@hospital.org'], ['phone', 'Phone', '+91 …'], ['website', 'Website', 'https://…'], ['linkedin', 'LinkedIn', 'https://linkedin.com/in/…'], ['other', 'Other', 'e.g. clinic address or handle']];
    const rows = fields.map(([k, l, ph]) => {
      const cur = pv.contact[k] || {};
      const inp = h('input', { type: 'text', placeholder: ph, value: cur.value || '', 'aria-label': l });
      const vis = h('select', { 'aria-label': `${l} visibility` }, ...[['members', 'All members'], ['connections', 'Only people I accepted'], ['private', 'Only me (and admin)']].map(([v, t]) => h('option', { value: v, selected: v === (cur.vis || 'connections') }, t)));
      return { k, l, inp, vis };
    });
    box.replaceChildren(h('h3', {}, 'Messages & contact privacy'),
      h('label', { class: 'f' }, 'Who can message me', dm),
      h('div', { class: 'meta', style: 'margin:12px 0 6px' }, 'Contact details: choose who sees each one'),
      ...rows.map(r => h('div', { class: 'ctrow' }, h('span', { class: 'ctl' }, r.l), r.inp, r.vis)),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        const contact = {}; rows.forEach(r => { if (r.inp.value.trim()) contact[r.k] = { value: r.inp.value.trim(), vis: r.vis.value }; });
        try { await api('/me/privacy', { method: 'PUT', body: { dm: dm.value, contact } }); toast('Privacy saved'); } catch (e) { toast(e.message); }
      } }, 'Save privacy'), h('span', { class: 'meta' }, 'The Evidara admin can always message you and see your contact details.')));
  })();
  return box;
}

// ---------- attachment helpers ----------
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.82);
  } finally { URL.revokeObjectURL(url); }
}
const asDataUrl = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
// Private attachments need the session token, so they are fetched and shown as blob URLs.
// A blob URL runs with this site's origin, so only types a browser shows without running script keep their type; anything else downloads.
const SAFE_BLOB = /^(image\/(png|jpe?g|webp|gif)|application\/pdf|text\/(plain|csv))$/i;
async function authBlob(url) { const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token() } }); if (!r.ok) throw new Error('Attachment unavailable'); const b = await r.blob(); return URL.createObjectURL(SAFE_BLOB.test(b.type) ? b : new Blob([b], { type: 'application/octet-stream' })); }
function attEl(a) {
  if (a.kind === 'link') return h('a', { class: 'attlink', href: a.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, '', a.name.replace(/^https?:\/\//, '').slice(0, 60));
  if (a.kind === 'drive') return /^image\//.test(a.mime) ? h('a', { href: driveOpen(a.id), target: '_blank', rel: 'noopener noreferrer' }, h('img', { class: 'attimg', src: driveImage(a.id, 800), alt: a.name, referrerpolicy: 'no-referrer' }))
    : h('a', { class: 'attfile', href: driveOpen(a.id), target: '_blank', rel: 'noopener noreferrer' }, '', a.name, ' (Google Drive) ↗');
  if (a.kind === 'image') { const img = h('img', { class: 'attimg', alt: a.name || 'image' }); authBlob(a.url).then(u => (img.src = u)).catch(() => img.replaceWith(h('span', { class: 'meta' }, 'Image unavailable'))); return img; }
  return h('button', { class: 'attfile', type: 'button', onclick: async () => { try { window.open(await authBlob(a.url), '_blank', 'noopener'); } catch (e) { toast(e.message); } } }, '', a.name || 'file');
}
