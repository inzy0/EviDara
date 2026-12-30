// Report & help: report an issue or bug, review Evidara, report content or a person, ask about your account or
// appeal a decision, suggest an idea. Admins with the "reports" permission answer in the Admin portal; replies
// arrive as a message from Evidara and appear in the list here.
import { h, toast } from './util.js';
import { online, user, api, requireSignedIn } from './backend.js';

const KINDS = [
  ['issue', 'Issue or bug', 'Something is broken, slow or confusing'],
  ['review', 'Review Evidara', 'Tell us what works and what does not'],
  ['content', 'Report content or a person', 'A post, comment, video, message or member that breaks the rules'],
  ['account', 'Account and data', 'Questions about your account, data or deletion'],
  ['appeal', 'Appeal a decision', 'A restriction, removed content or a verification result'],
  ['idea', 'Idea', 'A feature you would like'],
];

function form({ kind = 'issue', target = '' } = {}, onSent) {
  const st = { kind, rating: 0 };
  const seg = h('div', { class: 'seg wide' });
  const desc = h('p', { class: 'meta' });
  const subject = h('input', { type: 'text', maxlength: 160, placeholder: 'Short title', 'aria-label': 'Title' });
  const text = h('textarea', { rows: 5, maxlength: 4000, placeholder: 'What happened? Where? What did you expect? (No patient details.)' });
  const tgt = h('input', { type: 'text', maxlength: 300, value: target, placeholder: 'Link, post ID or Evidara ID (optional)' });
  const stars = h('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Rating' });
  const drawStars = () => stars.replaceChildren(...[1, 2, 3, 4, 5].map(n => h('button', { type: 'button', class: 'star' + (n <= st.rating ? ' on' : ''), 'aria-label': `${n} star${n > 1 ? 's' : ''}`, onclick: () => { st.rating = n; drawStars(); } }, n <= st.rating ? '★' : '☆')));
  const tgtRow = h('label', { class: 'f' }, 'What are you reporting?', tgt), starRow = h('div', { class: 'f' }, 'Your rating', stars);
  const draw = () => {
    seg.replaceChildren(...KINDS.map(([k, l]) => h('button', { type: 'button', class: k === st.kind ? 'on' : '', onclick: () => { st.kind = k; draw(); } }, l)));
    desc.textContent = KINDS.find(k => k[0] === st.kind)[2];
    tgtRow.hidden = !['content', 'appeal'].includes(st.kind); starRow.hidden = st.kind !== 'review'; drawStars();
    // Without an account, bugs and ideas can still reach the team as a public GitHub issue (never reports about people).
    ghBox.hidden = (online() && user()) || !['issue', 'idea'].includes(st.kind);
  };
  const ghBox = h('div', { class: 'helpgh', hidden: true },
    h('p', { class: 'meta' }, 'Not signed in? You can post a bug or idea publicly on GitHub instead (a free GitHub account is needed). It is public, so leave out your name, email and any patient details.'),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => {
      if (text.value.trim().length < 10) { toast('Please describe it in a sentence or two first'); return; }
      const body = `${text.value.trim()}\n\n---\nPage: ${fromPage().slice(0, 120)}\nEvidara version: ${(document.querySelector('meta[name="evd-version"]')?.content) || 'web'}\nBrowser: ${navigator.userAgent.slice(0, 160)}`;
      const u = `https://github.com/inzy0/EviDara/issues/new?title=${encodeURIComponent(((st.kind === 'idea' ? 'Idea: ' : 'Bug: ') + (subject.value.trim() || text.value.trim().slice(0, 60))).slice(0, 120))}&body=${encodeURIComponent(body.slice(0, 3500))}&labels=${st.kind === 'idea' ? 'enhancement' : 'bug'}`;
      window.open(u, '_blank', 'noopener');
    } }, 'Post on GitHub instead'));
  draw();
  const send = h('button', { class: 'btn', type: 'button', onclick: async () => {
    if (!requireSignedIn('send a report')) return;
    if (text.value.trim().length < 10) { toast('Please describe it in a sentence or two'); return; }
    if (st.kind === 'review' && !st.rating) { toast('Choose a star rating'); return; }
    send.disabled = true;
    try {
      await api('/tickets', { method: 'POST', body: { kind: st.kind, subject: subject.value.trim(), text: text.value.trim(), target: tgt.value.trim(), rating: st.rating, page: fromPage() } });
      toast('Sent. Thank you, an admin will look at it.'); subject.value = ''; text.value = ''; onSent?.();
    } catch (e) { toast(e.message); } finally { send.disabled = false; }
  } }, 'Send');
  return h('div', { class: 'card helpform' }, seg, desc, h('label', { class: 'f' }, 'Title', subject), tgtRow, starRow, h('label', { class: 'f' }, 'Details', text), h('div', { class: 'row' }, send), ghBox);
}

// Small sheet used by Report buttons on posts and profiles.
export function openReport(opts) {
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Report' });
  const close = () => m.remove();
  m.append(h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h2', {}, 'Report'), h('button', { class: 'btn ghost small', type: 'button', onclick: close }, 'Close')), form(opts, close)));
  m.addEventListener('click', e => { if (e.target === m) close(); });
  document.body.append(m);
}

// The page a report is about: the one open before Report & help, else the current hash.
function fromPage() { let f = ''; try { f = sessionStorage.getItem('evd.from') || ''; } catch {} return (f || location.hash || '#').slice(0, 200); }
export async function helpPage() {
  const view = document.getElementById('view');
  const mine = h('div', {});
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const drawMine = async () => {
    if (!online() || !user()) { mine.replaceChildren(h('div', { class: 'empty' }, 'Sign in to see your reports and replies.')); return; }
    try {
      const ts = (await api('/tickets/mine')).tickets || [];
      mine.replaceChildren(h('h3', {}, 'Your reports'), ...(ts.length ? ts.map(t => h('div', { class: 'card ticket' },
        h('div', { class: 'row' }, h('span', { class: 'chip' }, KINDS.find(k => k[0] === t.kind)?.[1] || t.kind), h('span', { class: `chip ${t.status === 'open' ? 'warn' : 'ok'}` }, t.status === 'open' ? 'Open' : 'Answered'), t.rating ? h('span', { class: 'chip' }, '★'.repeat(t.rating)) : null, h('span', { class: 'meta' }, new Date(t.created_at).toLocaleString())),
        t.subject ? h('b', {}, t.subject) : null, h('p', {}, t.text), t.target ? h('div', { class: 'meta' }, 'About: ' + t.target) : null,
        t.reply ? h('div', { class: 'reply' }, h('b', {}, 'Evidara: '), t.reply, h('div', { class: 'meta' }, new Date(t.replied_at).toLocaleString())) : null)) : [h('div', { class: 'empty' }, 'Nothing sent yet.')]));
    } catch (e) { mine.replaceChildren(h('div', { class: 'empty' }, e.message)); }
  };
  view.replaceChildren(h('section', { class: 'section wide page-fill report-page' }, h('div', { class: 'kicker' }, 'Report & help'), h('h2', {}, 'Tell us what is wrong, or what is good'),
    h('p', { class: 'sub' }, 'Report a problem, review Evidara, report content or a person, or appeal a decision. Admins read every report and reply here.'),
    !online() ? h('div', { class: 'note' }, 'Accounts are not connected on this site yet.') : form({ kind: params.get('kind') || 'issue', target: params.get('target') || '' }, drawMine),
    mine, h('p', { class: 'meta' }, 'Read the ', h('a', { href: '#terms' }, 'rules, regulations and terms'), '.')));
  drawMine();
}
