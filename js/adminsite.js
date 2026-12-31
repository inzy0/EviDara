// Admin: "Focus & insights" (what is used, what needs attention, where to add) and "Site control" (hide pages,
// premium-only pages, premium members). Every number comes from Evidara's own anonymous counters and database
// (/admin/analytics, /admin/stats); nothing is estimated. Page rules are stored on the server (/admin/pages).
import { h, toast } from './util.js';
import { barList, PAGE } from './analytics.js';

const fmt = n => Number(n || 0).toLocaleString();
const LOCKED = new Set(['feed', 'home', 'admin', 'help', 'report', 'profile', 'u', 'member', 'terms', 'privacy', 'about', 'signin']);
// Every page in the menu (key + label), read from the live navigation so new pages appear here by themselves.
function sitePages() {
  const seen = new Map();
  document.querySelectorAll('#snav [data-nav], [data-ovp]').forEach(a => { const k = a.dataset.nav || a.dataset.ovp; if (!k || seen.has(k)) return; seen.set(k, (a.querySelector('.lbl')?.textContent || a.textContent || k).replace('⭐', '').trim()); });
  for (const [k, l] of Object.entries(PAGE)) if (!seen.has(k)) seen.set(k, l);
  return [...seen].map(([k, l]) => ({ k, l }));
}
const labelOf = k => sitePages().find(p => p.k === k)?.l || PAGE[k] || k;

// ---------- Focus & insights ----------
export async function insightsPanel(box, { goTab } = {}) {
  const { api } = await import('./backend.js');
  box.replaceChildren(h('p', { class: 'meta' }, 'Reading the last 60 days…'));
  let a, st, rules;
  try { [a, st, rules] = await Promise.all([api('/admin/analytics?days=60'), api('/admin/stats'), api('/config/pages').catch(() => ({ hidden: [], premium: [] }))]); }
  catch (e) { box.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const daily = a.daily || [];
  const cut = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  const sum = (rows, k) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);
  const now30 = daily.filter(r => r.day >= cut), prev30 = daily.filter(r => r.day < cut);
  const trend = k => { const n = sum(now30, k), p = sum(prev30, k); return { n, p, d: p ? Math.round(((n - p) / p) * 100) : null }; };
  const sign = (a.signups || []).reduce((acc, r) => { (r.day >= cut ? acc.n += r.n : acc.p += r.n); return acc; }, { n: 0, p: 0 });
  const kpi = (label, t) => h('div', { class: 'rcard stat' }, h('div', { class: 'meta' }, label), h('div', { class: 'bignum' }, fmt(t.n)),
    h('div', { class: 'meta ins-d ' + (t.d == null ? '' : t.d >= 0 ? 'up' : 'down') }, t.d == null ? 'no earlier data' : `${t.d >= 0 ? '▲' : '▼'} ${Math.abs(t.d)}% vs the 30 days before`));

  // Attention list: rules over real counts. Severity: 1 act now, 2 improve, 3 idea.
  const items = [];
  const add = (sev, title, detail, act) => items.push({ sev, title, detail, act });
  const open = (st.openReports || 0) + (st.openTickets || 0);
  if (st.pendingVerifications) add(1, `${st.pendingVerifications} verification request${st.pendingVerifications > 1 ? 's' : ''} waiting`, 'Members cannot publish until they are verified.', goTab ? ['Open Verifications', () => goTab('verif')] : null);
  if (st.pendingPosts) add(1, `${st.pendingPosts} submission${st.pendingPosts > 1 ? 's' : ''} waiting for review`, 'Authors are waiting for a decision.', goTab ? ['Open Submissions', () => goTab('posts')] : null);
  if (open) add(1, `${open} open report${open > 1 ? 's' : ''} or help request${open > 1 ? 's' : ''}`, 'Answer these first: they come from members who need something.', goTab ? ['Open help desk', () => goTab('help')] : null);
  const errs = (a.errors || []).reduce((s, r) => s + r.n, 0);
  if (errs) add(errs > 50 ? 1 : 2, `${fmt(errs)} browser errors in 60 days`, `Most common: “${String(a.errors[0].label).slice(0, 120)}” (${fmt(a.errors[0].n)}).`, goTab ? ['See analytics', () => goTab('analytics')] : null);
  for (const f of (a.dbfail || []).slice(0, 3)) if (f.n >= 5) add(2, `${f.label} failed ${fmt(f.n)} times during searches`, 'Results from this database were missing for those searches. Check its status or lower its priority.');
  for (const l of a.limits || []) add(3, `Today's AI use: ${l.who} at ${fmt(l.n)}`, 'Free AI budgets reset daily. If this is often near its cap, raise the cap or add caching for repeated questions.');
  // Page use: rarely visited pages are candidates to improve, feature or hide; busy ones deserve the most polish.
  const views = new Map((a.pages || []).map(r => [r.label, r.n])); const totalViews = sum(daily, 'views') || 1;
  const pages = sitePages().filter(p => !LOCKED.has(p.k));
  const quiet = pages.filter(p => (views.get(p.k) || 0) / totalViews < 0.003 && !(rules.hidden || []).includes(p.k));
  if (quiet.length) add(2, `${quiet.length} pages are rarely opened (under 0.3% of views)`, quiet.slice(0, 12).map(p => `${p.l} (${fmt(views.get(p.k) || 0)})`).join(', ') + '. Improve them, link to them from busier pages, make them premium, or hide them.', ['Open Site control', () => goTab?.('site')]);
  const busy = [...views].filter(([k]) => k !== 'feed').sort((x, y) => y[1] - x[1]).slice(0, 3);
  if (busy.length) add(3, 'Where to polish first', `Your busiest pages after Explore: ${busy.map(([k, n]) => `${labelOf(k)} (${fmt(n)})`).join(', ')}. Improvements here reach the most people.`);
  const topQ = (a.searches || []).slice(0, 8).map(r => r.label).filter(Boolean);
  if (topQ.length) add(3, 'What people search for', `${topQ.join(', ')}. Good topics for briefs, study guides, reels or a featured collection.`);
  const dev = a.devices || []; const devTot = dev.reduce((s, r) => s + r.n, 0); const mob = dev.filter(r => /mobile|phone|tablet/i.test(r.label)).reduce((s, r) => s + r.n, 0);
  if (devTot && mob / devTot > 0.5) add(3, `${Math.round((mob / devTot) * 100)}% of visits are on phones or tablets`, 'Check new features on a phone first.');
  const vt = trend('visitors');
  if (vt.d != null && vt.d <= -20) add(2, `Visitors are down ${Math.abs(vt.d)}% on the 30 days before`, 'Look at where visitors come from (referrers) and what changed recently.');
  if (sign.p && sign.n < sign.p) add(2, `Sign-ups fell from ${sign.p} to ${sign.n}`, 'Make the sign-in benefits clearer on busy pages.');
  const feats = new Map((a.features || []).map(r => [r.label, r.n]));
  if (feats.size) add(3, 'Most-used tools', [...feats].slice(0, 6).map(([k, n]) => `${k} (${fmt(n)})`).join(', ') + '.');
  if (!items.length) add(3, 'Nothing needs attention right now', 'No waiting requests, no errors, no failing databases.');
  items.sort((x, y) => x.sev - y.sev);

  const SEV = { 1: ['Act now', 'bad'], 2: ['Improve', 'warn'], 3: ['Idea', 'ok'] };
  const pageRows = pages.map(p => ({ label: `${p.l}${(rules.hidden || []).includes(p.k) ? ' (hidden)' : (rules.premium || []).includes(p.k) ? ' ⭐' : ''}`, n: views.get(p.k) || 0 })).sort((x, y) => y.n - x.n);
  box.replaceChildren(
    h('div', { class: 'rhead' }, h('h2', {}, 'Focus & insights'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => insightsPanel(box, { goTab }) }, 'Refresh')),
    h('p', { class: 'meta' }, 'Last 30 days compared with the 30 before, from Evidara’s own anonymous counters. Rules below point at what to fix, improve or build next.'),
    h('div', { class: 'grid statgrid' }, kpi('Visitors', vt), kpi('Page views', trend('views')), kpi('Searches', trend('searches')), kpi('AI questions', trend('ai')),
      kpi('Sign-ups', { n: sign.n, p: sign.p, d: sign.p ? Math.round(((sign.n - sign.p) / sign.p) * 100) : null })),
    h('div', { class: 'card ins-list' }, h('h3', {}, 'Where to focus'),
      ...items.map(it => h('div', { class: 'ins-item sev' + it.sev }, h('span', { class: 'chip ' + SEV[it.sev][1] }, SEV[it.sev][0]),
        h('div', { class: 'ins-txt' }, h('b', {}, it.title), h('p', { class: 'meta' }, it.detail)),
        it.act ? h('button', { class: 'btn small ghost', type: 'button', onclick: it.act[1] }, it.act[0]) : null))),
    trackingCard(api, a.trackingFrom, () => insightsPanel(box, { goTab })),
    h('div', { class: 'grid two' },
      h('div', { class: 'card acard' }, h('h3', {}, 'Every page, by views (60 days)'), barList(pageRows, { max: 60, empty: 'No page views yet' })),
      h('div', { class: 'card acard' }, h('h3', {}, 'Top searches (60 days)'), barList(a.searches || [], { max: 20, empty: 'No searches yet' }))));
}

// ---------- Monthly tracking: counters start fresh each month; each finished month is saved as a report ----------
function trackingCard(api, from, refresh) {
  const list = h('div', { class: 'aiq-low' }, h('p', { class: 'meta' }, 'Loading saved months…'));
  const dl = (name, obj) => { const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' })), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
  api('/admin/analytics/saves').then(r => {
    const saves = r.saves || [];
    list.replaceChildren(...(saves.length ? saves.map(sv => h('div', { class: 'aiq-lrow' }, h('span', { class: 'chip' }, sv.label),
      h('div', {}, h('p', { class: 'meta' }, `${sv.fromDay} to ${sv.toDay} · saved ${new Date(sv.at).toLocaleString()}${sv.byWho === 'auto' ? ' (monthly)' : ' by ' + sv.byWho}`),
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { try { const d = await api('/admin/analytics/saves/' + encodeURIComponent(sv.id)); const t = d.totals || {};
          toast(`${sv.label}: ${fmt(d.visitors)} visitors, ${fmt(t.view)} page views, ${fmt(t.search)} searches, ${fmt(t.ai)} AI questions`); dl('evidara-tracking-' + sv.label.replace(/[^\w-]+/g, '_') + '.json', d); } catch (e) { toast(e.message); } } }, 'Download report'))))
      : [h('p', { class: 'meta' }, 'No saved months yet.')]));
  }).catch(() => list.replaceChildren(h('p', { class: 'meta' }, 'Saved months appear after the next server update.')));
  return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Monthly tracking'),
      h('button', { class: 'btn small', type: 'button', onclick: async () => {
        if (!confirm('Save this period’s activity report, then reset the tracking counters to zero? Members, posts and AI answers are not affected.')) return;
        try { const r = await api('/admin/analytics/reset', { method: 'POST' }); toast(r.saved ? `Saved “${r.label}” (${fmt(r.views)} page views, ${fmt(r.visitors)} visitors). Tracking starts fresh now.` : 'Nothing tracked yet; tracking starts now.'); refresh(); } catch (e) { toast(e.message); }
      } }, 'Save & reset now')),
    h('p', { class: 'meta' }, (from ? `Counting since ${from}. ` : '') + 'On the 1st of each month the activity counters (visitors, page views, searches, AI questions, devices, countries) are saved as a report below and start again from zero. Members, posts and AI answers are real records and are never reset.'),
    list);
}

// ---------- Site control ----------
export async function siteControlPanel(box) {
  const { api } = await import('./backend.js');
  box.replaceChildren(h('p', { class: 'meta' }, 'Loading…'));
  let rules, prem, views = new Map();
  try {
    [rules, prem] = await Promise.all([api('/config/pages'), api('/admin/premium')]);
    try { const a = await api('/admin/analytics?days=30'); views = new Map((a.pages || []).map(r => [r.label, r.n])); } catch {}
  } catch (e) { box.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const state = new Map(sitePages().map(p => [p.k, (rules.hidden || []).includes(p.k) ? 'hidden' : (rules.premium || []).includes(p.k) ? 'premium' : 'on']));
  let filter = '';
  const msg = h('textarea', { rows: 2, maxlength: 300, placeholder: 'Optional note shown on hidden and premium pages, e.g. “Coming back soon” or how to get premium' }, rules.message || '');
  const table = h('div', { class: 'sc-pages' });
  const counts = h('p', { class: 'meta' });
  function draw() {
    const rows = sitePages().filter(p => !filter || `${p.k} ${p.l}`.toLowerCase().includes(filter));
    const c = { on: 0, premium: 0, hidden: 0 }; for (const v of state.values()) c[v]++;
    counts.textContent = `${c.on} visible · ${c.premium} premium only · ${c.hidden} hidden`;
    table.replaceChildren(...rows.map(p => {
      const locked = LOCKED.has(p.k), cur = state.get(p.k) || 'on';
      return h('div', { class: 'sc-row' + (cur !== 'on' ? ' ' + cur : '') },
        h('div', { class: 'sc-name' }, h('b', {}, p.l), h('span', { class: 'meta' }, ` #${p.k} · ${fmt(views.get(p.k) || 0)} views in 30 days`), locked ? h('span', { class: 'chip sm' }, 'always on') : null),
        h('div', { class: 'seg small', role: 'radiogroup', 'aria-label': `${p.l} visibility` }, ...[['on', 'Visible'], ['premium', '⭐ Premium'], ['hidden', 'Hidden']].map(([v, l]) =>
          h('button', { type: 'button', role: 'radio', 'aria-checked': String(cur === v), class: cur === v ? 'on' : '', disabled: locked && v !== 'on', onclick: () => { state.set(p.k, v); draw(); } }, l))));
    }));
  }
  const q = h('input', { type: 'search', placeholder: 'Filter pages…', 'aria-label': 'Filter pages', oninput: e => { filter = e.target.value.trim().toLowerCase(); draw(); } });
  const saveBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    saveBtn.disabled = true;
    const hidden = [...state].filter(([, v]) => v === 'hidden').map(([k]) => k), premium = [...state].filter(([, v]) => v === 'premium').map(([k]) => k);
    try { const r = await api('/admin/pages', { method: 'PUT', body: { hidden, premium, message: msg.value.trim() } });
      window.dispatchEvent(new CustomEvent('evd:pages', { detail: { hidden: r.hidden, premium: r.premium, message: r.message } }));
      toast(`Saved: ${r.hidden.length} hidden, ${r.premium.length} premium only. Visitors get it on their next page load.`); }
    catch (e) { toast(e.message); }
    saveBtn.disabled = false;
  } }, 'Save page rules');
  const bulk = (v, l) => h('button', { class: 'btn small ghost', type: 'button', onclick: () => { for (const k of state.keys()) if (!LOCKED.has(k)) state.set(k, v); draw(); } }, l);

  // premium members
  const pmList = h('div', { class: 'sc-prem' });
  const who = h('input', { type: 'text', placeholder: 'Evidara ID (e.g. CARD-7K3QX7) or email', 'aria-label': 'Member to make premium' });
  const drawPrem = list => pmList.replaceChildren(...(list.length ? list.map(m => h('div', { class: 'sc-pm' }, h('span', {}, '⭐ ', h('b', {}, m.name || m.mid || 'Member'), m.mid ? h('span', { class: 'meta' }, ' · ' + m.mid) : null, h('span', { class: 'meta' }, ` · since ${String(m.at || '').slice(0, 10)}`)),
    h('button', { class: 'linkbtn danger', type: 'button', 'aria-label': `Remove premium from ${m.name || m.mid}`, onclick: async () => { if (!confirm(`Remove premium from ${m.name || m.mid}?`)) return; try { const r = await api('/admin/premium', { method: 'POST', body: { who: m.mid || m.id, on: false } }); drawPrem(r.members); toast('Premium removed'); } catch (e) { toast(e.message); } } }, 'Remove'))) : [h('p', { class: 'meta' }, 'No premium members yet.')]));
  drawPrem(prem.members || []);
  const addBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => { const v = who.value.trim(); if (!v) { toast('Enter an Evidara ID or email'); return; } addBtn.disabled = true;
    try { const r = await api('/admin/premium', { method: 'POST', body: { who: v, on: true } }); who.value = ''; drawPrem(r.members); toast('Premium given'); } catch (e) { toast(e.message); } addBtn.disabled = false; } }, 'Give premium');
  who.addEventListener('keydown', e => { if (e.key === 'Enter') addBtn.click(); });

  // Claude for Evidara credits: members spend the credits they earned on Claude-written Records lab sections and answers,
  // paid from the owner's Anthropic account up to a monthly cap. Cost is counted from the tokens each reply used.
  const ac = h('div', {}, h('p', { class: 'meta' }, 'Loading…'));
  const drawAc = async () => {
    let c; try { c = await api('/admin/ai-credits'); } catch (e) { ac.replaceChildren(h('p', { class: 'meta' }, e.message)); return; }
    const on = h('input', { type: 'checkbox', checked: !!c.on }), num = (v, step, min, max, label) => h('label', { class: 'f' }, label, h('input', { type: 'number', value: v, step, min, max }));
    const usd = num(c.monthlyUsd, 1, 0, 5000, 'Monthly cap (US$)'), ps = num(c.perSection, 1, 1, 500, 'Credits per topic section'), pa = num(c.perAnswer, 1, 1, 500, 'Credits per chat answer'), pd = num(c.perDay, 1, 0, 200, 'Claude writes per member per day');
    const val = l => Number(l.querySelector('input').value);
    const pct = c.monthlyUsd ? Math.min(100, Math.round(c.used.usd / c.monthlyUsd * 100)) : 0;
    const save = h('button', { class: 'btn small', type: 'button', onclick: async () => { save.disabled = true; try { await api('/admin/ai-credits', { method: 'PUT', body: { on: on.checked, monthlyUsd: val(usd), perSection: val(ps), perAnswer: val(pa), perDay: val(pd) } }); toast(on.checked ? 'Claude credits are on' : 'Claude credits are off'); drawAc(); } catch (e) { toast(e.message); save.disabled = false; } } }, 'Save');
    ac.replaceChildren(
      !c.key ? h('p', { class: 'warn' }, 'No Anthropic API key is set on the server, so Claude cannot run.') : !c.claude ? h('p', { class: 'warn' }, 'Claude is unavailable right now' + (c.claudeNote ? ': ' + c.claudeNote : '') + '. Members are not charged while it is down.') : null,
      h('label', { class: 'row', style: 'gap:8px;align-items:center' }, on, h('b', {}, 'Let members spend credits on Claude')),
      h('div', { class: 'grid two' }, usd, ps, pa, pd), h('div', { class: 'row' }, save),
      h('p', {}, h('b', {}, `This month (${c.month}): US$${c.used.usd.toFixed(2)} of US$${Number(c.monthlyUsd).toFixed(2)}`), ` · ${c.used.writes} Claude writes by ${c.used.people} member${c.used.people === 1 ? '' : 's'} · ${c.used.credits} credits spent`),
      h('div', { class: 'rl-sim', style: 'height:8px' }, h('i', { style: `width:${Math.max(2, pct)}%` })),
      h('p', { class: 'meta' }, 'Members use Claude Sonnet (the open models draft first, Claude checks every claim against the records). Cost is worked out from the tokens each reply used at Anthropic\u2019s list prices, so it can differ slightly from your Anthropic invoice. When the cap is reached, Claude stops for members until the 1st; the free engine keeps working. Credits are refunded whenever Claude does not write the reply. Your Anthropic account must have credit for any of this to run.'));
  };
  drawAc();

  box.dataset.keepLinks = '1';   // page links in this panel stay visible even when a page is hidden
  box.replaceChildren(
    h('div', { class: 'rhead' }, h('h2', {}, 'Site control')),
    h('div', { class: 'card' }, h('h3', {}, 'Pages'),
      h('p', { class: 'meta' }, 'Choose who can open each page. Hidden pages leave every menu, the overview strip and every link or card that points to them, for admins too, and show “not available” to members who open them by address; premium pages are open to premium members and admins only. Explore, Admin, Help, Profile and the legal pages are always on, so nobody is locked out.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' }, q, bulk('on', 'All visible'), counts),
      table, h('label', { class: 'f' }, 'Note for visitors', msg), h('div', { class: 'row' }, saveBtn),
      h('label', { class: 'row', style: 'gap:8px;align-items:center' }, h('input', { type: 'checkbox', checked: localStorage.getItem('evd:seeHidden') === '1', onchange: e => { if (e.target.checked) localStorage.setItem('evd:seeHidden', '1'); else localStorage.removeItem('evd:seeHidden'); window.dispatchEvent(new CustomEvent('evd:pages')); } }),
        h('span', {}, 'Keep hidden pages in my own menu (admin preview). Off: you see the menus exactly as members do; you can still open a hidden page by its address.')),
      h('p', { class: 'meta' }, 'This controls what the site shows. The open research data behind a page is not secret, so do not rely on hiding a page to protect private information.')),
    h('div', { class: 'card' }, h('h3', {}, 'Premium members'), h('p', { class: 'meta' }, 'Premium members can open premium-only pages. They see a ⭐ next to those pages in the menu.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, who, addBtn), pmList),
    h('div', { class: 'card' }, h('h3', {}, 'Claude for Evidara credits'), h('p', { class: 'meta' }, 'Members can spend the credits they earned on Claude-written Records lab sections and chat answers. You pay Anthropic for it, up to the monthly cap you set here. Members who prefer can also use their own AI key, which costs you nothing.'), ac));
  draw();
}
