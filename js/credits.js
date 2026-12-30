// Evidara credits: a record of real, valuable learning and contribution on Evidara. Credits are earned for genuine
// engagement — reading a study in full, a substantive discussion with a study or Evidara AI (quality checked by the
// free open-source AI), a valuable post or comment, research-hub analysis, podcasts/reels with a check, a study path,
// and posts the community values (likes). They are NOT accredited CME/CPD. Awarding and validation happen on the
// server; the client only reports the action, and each action is credited once.
import { h, toast, store, download } from './util.js';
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
  const ledgerList = h('ul', { class: 'creditledger' });
  const ledgerRow = c => h('li', {},
      h('span', { class: 'ico' }, icon((KINDS[c.kind] || [, , 'check'])[2] || 'check', 16)),
      h('div', {}, h('b', {}, label(c.kind)), c.title ? h('div', { class: 'meta' }, c.title) : (c.detail?.topic ? h('div', { class: 'meta' }, c.detail.topic) : null)),
      h('span', { class: 'chip ok' }, `+${c.points}`),
      h('span', { class: 'meta' }, new Date(c.at).toLocaleDateString()));
  let showAll = false;
  const moreBtn = data.credits.length > 60 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { showAll = !showAll; drawLedger(); } }) : null;
  const drawLedger = () => { ledgerList.replaceChildren(...data.credits.slice(0, showAll ? data.credits.length : 60).map(ledgerRow)); if (moreBtn) moreBtn.textContent = showAll ? 'Show recent only' : `Show all ${data.credits.length}`; };
  drawLedger();
  const ledger = data.credits.length ? h('div', { class: 'card' }, h('h3', {}, 'Recent credits'), ledgerList, moreBtn) : h('div', { class: 'card' }, h('p', { class: 'meta' }, 'No credits yet — start with any of the ways below.'));
  view.replaceChildren(h('section', { class: 'section wide page-fill' }, h('div', { class: 'kicker' }, 'Your account'), h('h2', {}, 'Credits'),
    h('p', { class: 'sub' }, 'Earn credits for genuine learning and valuable contribution. Quality is checked — on-topic engagement counts, filler does not.'),
    summary, data.credits.length ? recordCard(data.credits) : null, leaderboardWidget(), waysCard(), breakdown, ledger));
}

// Learning record: the member's own credited activity for a date range, as CSV or a printable page, for a
// personal learning log or portfolio. It is a record of activity on Evidara, never accredited CPD/CME.
const studyLink = k => { const base = location.origin + location.pathname; const id = String(k || '').replace(/^(read|listen|watch|understand|walk):/, '');
  if (/^PMC\d+$/i.test(id) || /^MED:\d+$/i.test(id) || /^[A-Z]{2,4}:[\w.-]+$/.test(id)) return base + '#paper/' + encodeURIComponent(id);
  if (/^hub:/.test(id)) return base + '#hub?q=' + encodeURIComponent(id.slice(4).replace(/-/g, ' '));
  return ''; };
const csvCell = v => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const escH = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function recordCard(all) {
  const day = d => new Date(d).toISOString().slice(0, 10);
  const first = day(all[all.length - 1].at), last = day(all[0].at);
  const from = h('input', { type: 'date', value: first, min: first, max: last, 'aria-label': 'From date' });
  const to = h('input', { type: 'date', value: last, min: first, max: last, 'aria-label': 'To date' });
  const sum = h('p', { class: 'meta', role: 'status' });
  const pick = () => all.filter(c => { const d = day(c.at); return (!from.value || d >= from.value) && (!to.value || d <= to.value); }).slice().reverse();
  const upd = () => { const p = pick(); sum.textContent = `${p.length} activit${p.length === 1 ? 'y' : 'ies'} · ${p.reduce((a, c) => a + c.points, 0)} credits in this range.`; };
  from.addEventListener('change', upd); to.addEventListener('change', upd); upd();
  const rows = () => pick().map(c => ({ date: day(c.at), activity: label(c.kind), title: c.title || c.detail?.topic || '', link: studyLink(c.key), credits: c.points }));
  const csv = () => {
    const r = rows(); if (!r.length) { toast('Nothing in this date range'); return; }
    const out = ['Date,Activity,Title,Link,Evidara credits', ...r.map(x => [x.date, x.activity, x.title, x.link, x.credits].map(csvCell).join(','))].join('\r\n');
    download(`evidara-learning-record-${from.value}-to-${to.value}.csv`, '\ufeff' + out, 'text/csv');
  };
  const printIt = () => {
    const r = rows(); if (!r.length) { toast('Nothing in this date range'); return; }
    const name = user()?.profile?.name || user()?.name || '';
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Evidara learning record</title><style>body{font:13px/1.45 system-ui,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}p{margin:2px 0 10px;color:#444}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f2f2f2}td.n{text-align:right}a{color:#114}</style></head><body>
<h1>Learning record</h1><p>${escH(name)}${name ? ' · ' : ''}${escH(from.value)} to ${escH(to.value)} · ${r.length} activities · ${r.reduce((a, x) => a + x.credits, 0)} Evidara credits</p>
<p><b>A record of activity on Evidara, generated by the member.</b> Evidara credits are not accredited CPD/CME points; check what your regulator or college accepts.</p>
<table><thead><tr><th>Date</th><th>Activity</th><th>Title</th><th>Credits</th></tr></thead><tbody>${r.map(x => `<tr><td>${escH(x.date)}</td><td>${escH(x.activity)}</td><td>${x.link ? `<a href="${escH(x.link)}">${escH(x.title || x.link)}</a>` : escH(x.title)}</td><td class="n">${x.credits}</td></tr>`).join('')}</tbody></table>
<p style="margin-top:14px">Generated ${escH(new Date().toISOString().slice(0, 10))} from ${escH(location.origin)}</p></body></html>`;
    const fr = h('iframe', { title: 'Learning record (print)', style: 'position:fixed;right:0;bottom:0;width:0;height:0;border:0', sandbox: 'allow-modals allow-same-origin' });
    fr.srcdoc = html; document.body.append(fr);
    fr.addEventListener('load', () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { toast('Printing is blocked in this browser; use the CSV instead'); } setTimeout(() => fr.remove(), 60000); }, { once: true });
  };
  return h('div', { class: 'card' }, h('h3', {}, 'Your learning record'),
    h('p', { class: 'meta' }, 'Export your credited activity for a learning log or portfolio. It records what you did on Evidara; it is not accredited CPD/CME.'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:end' },
      h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'From'), from), h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'To'), to),
      h('button', { class: 'btn small', type: 'button', onclick: csv }, 'Download CSV'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: printIt }, 'Print / save as PDF')), sum);
}


function waysCard() {
  return h('div', { class: 'card' }, h('h3', {}, 'Ways to earn'),
    h('div', { class: 'creditways' }, ...KORDER.map(k => { const [name, how, ic, pts] = KINDS[k];
      return h('div', { class: 'creditway' }, h('span', { class: 'ico' }, icon(ic, 20)),
        h('div', {}, h('b', {}, name), ' ', h('span', { class: 'chip sm ok' }, pts), h('div', { class: 'meta' }, how))); })),
    h('p', { class: 'note' }, 'Each action is credited once, and discussions, posts and comments are checked by Evidara’s open-source AI (or valued by other members through likes) so only genuine, on-topic contribution earns credit — not empty or off-topic text. A daily cap keeps it fair.'));
}
