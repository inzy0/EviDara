// Evidara credits: a record of real, valuable learning and contribution on Evidara. Credits are earned for genuine
// engagement — reading a study in full, a substantive discussion with a study or Evidara AI (quality checked by the
// free open-source AI), a valuable post or comment, research-hub analysis, podcasts/reels with a check, a study path,
// and posts the community values (likes). They are NOT accredited CME/CPD. Awarding and validation happen on the
// server; the client only reports the action, and each action is credited once.
import { h, toast, store } from './util.js';
import { icon } from './icons.js';
import { online, user, api, openSignIn } from './backend.js';
import { leaderboardWidget } from './reflect.js';

const view = document.getElementById('view');

// Kinds: label, one-line "how", icon, points hint.
const KINDS = {
  read: ['Read a study in full', 'Open a paper and read to the end (90%+).', 'pdf', '+2'],
  discuss: ['Discuss a study or Evidara AI', 'Ask real, on-topic questions and engage — the AI checks it is a genuine learning exchange.', 'chat', '+1–3'],
  contribute: ['Post or comment with value', 'Share a synthesis, critique, suggestion or question that adds something — quality checked.', 'studio', '+1–3'],
  research: ['Analyse in the Research hub', 'Gather studies and run the combined analysis on a topic.', 'search', '+2'],
  listen: ['Listen to a podcast', 'Finish an audio overview and answer its one-question check.', 'podcast', '+1'],
  watch: ['Watch a reel or video', 'Finish it and answer its one-question check.', 'reels', '+1'],
  study: ['Build a study path', 'Link two or more related papers and write your own review (40+ words).', 'check', '+3 and up'],
  reflect: ['Reflect on a study', 'Pass the quick check and publish your own reflection (typed or audio). Credits scale with your score and effort.', 'chat', '+1–12'],
  liked: ['A post the community valued', 'When a post of yours reaches five likes from other members.', 'heart', '+2'],
};
const KORDER = ['read', 'reflect', 'discuss', 'contribute', 'research', 'listen', 'watch', 'study', 'liked'];
const label = k => (KINDS[k] || [k])[0];
const tier = n => n >= 500 ? ['Luminary', 5] : n >= 200 ? ['Scholar', 4] : n >= 80 ? ['Contributor', 3] : n >= 25 ? ['Reader', 2] : n >= 1 ? ['Starter', 1] : ['New', 0];

// Report an earned action. The server validates and dedupes (each kind+key once); a repeat is a silent no-op.
// A per-browser guard avoids re-POSTing the same action in a session.
const doneKey = (kind, key) => `evd:cr:${kind}:${key}`;
export async function awardCredit(kind, key, opts = {}) {
  if (!online() || !user() || !key) return null;
  try { if (sessionStorage.getItem(doneKey(kind, key))) return null; } catch { /* ignore */ }
  try {
    const r = await api('/credits', { method: 'POST', body: { kind, key, ...opts } });
    try { sessionStorage.setItem(doneKey(kind, key), '1'); } catch { /* ignore */ }
    if (r && r.awarded > 0) toast(`+${r.awarded} credit${r.awarded > 1 ? 's' : ''} earned · ${r.total} total`);
    return r;
  } catch { return null; }
}

export async function creditsPage() {
  view.replaceChildren(h('section', { class: 'section wide page-fill' }, h('div', { class: 'kicker' }, 'Your account'), h('h2', {}, 'Credits'), h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading your credits…')));
  if (!online() || !user()) {
    view.replaceChildren(h('section', { class: 'section wide page-fill' }, h('div', { class: 'kicker' }, 'Your account'), h('h2', {}, 'Credits'),
      h('div', { class: 'card' }, h('p', {}, 'Sign in to earn and keep Evidara credits across your devices.'), h('button', { class: 'btn', type: 'button', onclick: openSignIn }, 'Sign in')),
      leaderboardWidget(), waysCard()));
    return;
  }
  let data = { credits: [], total: 0 };
  try { data = await api('/me/credits'); } catch (e) { view.replaceChildren(h('section', { class: 'section wide page-fill' }, h('div', { class: 'kicker' }, 'Your account'), h('h2', {}, 'Credits'), h('div', { class: 'empty' }, 'Could not load your credits: ' + e.message))); return; }
  const total = data.total || 0; const [tierName, lvl] = tier(total);
  // group by kind
  const byKind = new Map();
  for (const c of data.credits) { const g = byKind.get(c.kind) || { n: 0, pts: 0 }; g.n++; g.pts += c.points; byKind.set(c.kind, g); }
  const summary = h('div', { class: 'card creditsum' },
    h('div', { class: 'creditbig' }, h('b', {}, String(total)), h('span', {}, `credit${total === 1 ? '' : 's'}`)),
    h('div', {}, h('div', { class: 'row', style: 'gap:6px;align-items:center' }, h('span', { class: 'chip ok' }, tierName), h('span', { class: 'meta' }, `${'★'.repeat(lvl)}${'☆'.repeat(5 - lvl)}`)),
      h('p', { class: 'meta' }, 'A record of your real learning and contribution on Evidara. Not accredited CME/CPD.')));
  const breakdown = byKind.size ? h('div', { class: 'card' }, h('h3', {}, 'Where your credits came from'),
    h('div', { class: 'chips' }, ...KORDER.filter(k => byKind.has(k)).map(k => h('span', { class: 'chip' }, `${label(k)} · ${byKind.get(k).pts}`)))) : null;
  const ledger = data.credits.length ? h('div', { class: 'card' }, h('h3', {}, 'Recent credits'),
    h('ul', { class: 'creditledger' }, ...data.credits.slice(0, 60).map(c => h('li', {},
      h('span', { class: 'ico' }, icon((KINDS[c.kind] || [, , 'check'])[2] || 'check', 16)),
      h('div', {}, h('b', {}, label(c.kind)), c.title ? h('div', { class: 'meta' }, c.title) : (c.detail?.topic ? h('div', { class: 'meta' }, c.detail.topic) : null)),
      h('span', { class: 'chip ok' }, `+${c.points}`),
      h('span', { class: 'meta' }, new Date(c.at).toLocaleDateString()))))) : h('div', { class: 'card' }, h('p', { class: 'meta' }, 'No credits yet — start with any of the ways below.'));
  view.replaceChildren(h('section', { class: 'section wide page-fill' }, h('div', { class: 'kicker' }, 'Your account'), h('h2', {}, 'Credits'),
    h('p', { class: 'sub' }, 'Earn credits for genuine learning and valuable contribution. Quality is checked — on-topic engagement counts, filler does not.'),
    summary, leaderboardWidget(), waysCard(), breakdown, ledger));
}

function waysCard() {
  return h('div', { class: 'card' }, h('h3', {}, 'Ways to earn'),
    h('div', { class: 'creditways' }, ...KORDER.map(k => { const [name, how, ic, pts] = KINDS[k];
      return h('div', { class: 'creditway' }, h('span', { class: 'ico' }, icon(ic, 20)),
        h('div', {}, h('b', {}, name), ' ', h('span', { class: 'chip sm ok' }, pts), h('div', { class: 'meta' }, how))); })),
    h('p', { class: 'note' }, 'Each action is credited once, and discussions, posts and comments are checked by Evidara’s open-source AI (or valued by other members through likes) so only genuine, on-topic contribution earns credit — not empty or off-topic text. A daily cap keeps it fair.'));
}
