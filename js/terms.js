// Evidara rules, regulations and terms. Shown in the sign-in sheet (accept before the Google button appears),
// again whenever the version changes, and in full at #terms. The version must match TERMS_VERSION in the worker.
import { h, toast } from './util.js';

export const TERMS_VERSION = '2026-11-27';

export const RULES = [
  ['Who can join', 'You must be 18 or older and use your real identity. Evidara is for healthcare professionals, students and researchers. One account per person; do not share your sign-in.'],
  ['Verification and face check', 'To be verified you give your registration details, proof documents and a live face photo taken with your camera. An Evidara admin compares the photo with your ID by eye. Nothing is matched by software, and the photo is deleted as soon as the decision is made.'],
  ['Patient privacy', 'Never share anything that could identify a patient: names, faces, initials with dates, ID or record numbers, phone numbers, addresses or identifiable images. This follows the Digital Personal Data Protection Act, 2023 and your professional duty of confidentiality. Evidara screens every text, but you are responsible for what you post.'],
  ['Not medical advice', 'Content on Evidara is for education and professional discussion. It does not replace clinical judgement, local guidelines or a consultation. Do not give or ask for personal medical advice here.'],
  ['Professional conduct', 'Be respectful. No harassment, hate, threats, spam, impersonation, misleading health claims, undisclosed conflicts of interest, or promotion of prescription medicines to the public.'],
  ['Content and copyright', 'Post only what you made or have the right to share. Follow each open-access licence and credit the source. You keep ownership of your work; you let Evidara display and share it on the platform.'],
  ['Your own words', 'Reviews, quiz answers and study-path reflections must be your own. AI-written reviews are not allowed. AI images are labelled and limited per day.'],
  ['Learning credits', 'Evidara credits record your own learning. They are not accredited CME or CPD points.'],
  ['Your data', 'We store your account, profile, posts, messages and learning history. Files you post through Google Drive stay in your Drive. Your location is saved only if you choose to share it, with the visibility you pick. You can ask us to delete your account at any time from Report & help.'],
  ['Moderation and enforcement', 'Admins can remove content, restrict some or all features for a period, or delete an account when these rules are broken. You will always be told the reason, and you can appeal from Report & help.'],
  ['Changes', 'When these terms change you will be asked to read and accept them again before you can post, comment or message.'],
];

export function termsList({ compact = false } = {}) {
  return h('ol', { class: 'terms' + (compact ? ' compact' : '') }, ...RULES.map(([t, d]) => h('li', {}, h('b', {}, t), h('span', {}, ' ' + d))));
}

export function termsPage() {
  document.getElementById('view').replaceChildren(h('section', { class: 'section narrow' },
    h('div', { class: 'kicker' }, `RULES, REGULATIONS AND TERMS · VERSION ${TERMS_VERSION}`), h('h2', {}, 'Evidara terms'),
    h('p', { class: 'sub' }, 'Everyone accepts these when they sign in. They keep patients safe, keep discussion professional and explain what happens when the rules are broken.'),
    h('div', { class: 'card' }, termsList()),
    h('p', { class: 'meta' }, 'How we credit the platforms we build on and stay within their licences: ', h('a', { href: '#attribution' }, 'Sources, licences & credits'), '.'),
    h('p', { class: 'meta' }, 'Questions or an appeal? Use ', h('a', { href: '#report' }, 'Report & help'), '.')));
}

// Blocking dialog for a signed-in member who has not accepted the current version.
let open = false;
export function ensureTerms({ api, signOut, onDone }) {
  if (open) return; open = true;
  const agree = h('input', { type: 'checkbox' });
  const go = h('button', { class: 'btn', type: 'button', disabled: true, onclick: async () => {
    try { await api('/me/terms', { method: 'POST', body: { version: TERMS_VERSION, agree: true } }); m.remove(); open = false; toast('Thank you. Terms accepted.'); onDone?.(); } catch (e) { toast(e.message); }
  } }, 'Accept and continue');
  agree.addEventListener('change', () => (go.disabled = !agree.checked));
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Accept the Evidara terms' },
    h('div', { class: 'modal-card glass signin termsmodal' }, h('div', { class: 'kicker' }, `VERSION ${TERMS_VERSION}`), h('h2', {}, 'Rules, regulations and terms'),
      h('p', { class: 'meta' }, 'Please read and accept these before you continue. Reading stays open either way.'),
      h('div', { class: 'termsscroll' }, termsList({ compact: true })),
      h('label', { class: 'row agree' }, agree, 'I have read and accept the Evidara rules, regulations and terms'),
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:12px' }, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { m.remove(); open = false; await signOut(); } }, 'Sign out'), go)));
  document.body.append(m);
}

// Messages from Evidara admins: restrictions, removed content, replies, admin access, general messages.
const KIND = { restricted: 'Account restricted', restored: 'Restriction lifted', deleted: 'Account removed', content: 'Content removed', reply: 'Reply from Evidara', admin: 'Admin access', message: 'Message from Evidara' };
export function showNotices(notices, { api }) {
  if (!notices?.length || document.querySelector('.noticemodal')) return;
  const m = h('div', { class: 'modal noticemodal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Messages from Evidara' },
    h('div', { class: 'modal-card glass signin' }, h('div', { class: 'kicker' }, 'FROM EVIDARA'), h('h2', {}, notices.length > 1 ? `${notices.length} messages` : 'A message for you'),
      ...notices.map(n => h('div', { class: `notice n-${n.kind}` }, h('b', {}, KIND[n.kind] || 'Notice'), h('p', {}, n.text), h('div', { class: 'meta' }, new Date(n.at).toLocaleString()))),
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:12px' }, h('a', { class: 'btn ghost', href: '#report', onclick: () => close() }, 'Reply or appeal'),
        h('button', { class: 'btn', type: 'button', onclick: () => close() }, 'OK'))));
  const close = () => { m.remove(); notices.forEach(n => api('/me/notices/' + n.id, { method: 'POST' }).catch(() => {})); };
  document.body.append(m);
}

// Banner shown on every page while an account is restricted.
export function restrictionBanner(r) {
  document.getElementById('restrbar')?.remove();
  if (!r) return;
  const what = r.scope.includes('all') ? 'everything except reading and appeals' : r.scope.join(', ');
  document.body.prepend(h('div', { id: 'restrbar', class: 'restrbar', role: 'status' }, `Your account is restricted from ${what}${r.until ? ' until ' + new Date(r.until).toLocaleDateString() : ''}. Reason: ${r.reason || 'not given'}. `, h('a', { href: '#report' }, 'Appeal')));
}
