// Admin: website analytics. Aggregated, anonymous counters (see /t in the backend): visitors, pages, searches,
// AI use, listening, articles opened, translations, features, database failures, devices, countries, referrers,
// plus sign-ups, AI engines and content totals from the database. No individual person is tracked.
import { h, toast, download } from './util.js';
import { enlarge } from './art.js';

const fmt = n => Number(n || 0).toLocaleString();
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—');

function lineChart(rows, series, { w = 860, h: H = 240 } = {}) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${w} ${H}`); svg.setAttribute('class', 'achart'); svg.setAttribute('role', 'img');
  const pad = { l: 44, r: 12, t: 14, b: 28 };
  const max = Math.max(1, ...rows.flatMap(r => series.map(s => Number(r[s.key] || 0))));
  const x = i => pad.l + (rows.length <= 1 ? (w - pad.l - pad.r) / 2 : (i / (rows.length - 1)) * (w - pad.l - pad.r));
  const y = v => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const el = (tag, at, txt) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); if (txt != null) e.textContent = txt; svg.append(e); return e; };
  for (let g = 0; g <= 4; g++) { const v = (max * g) / 4; el('line', { x1: pad.l, x2: w - pad.r, y1: y(v), y2: y(v), class: 'grid' }); el('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, fmt(Math.round(v))); }
  rows.forEach((r, i) => { if (rows.length <= 14 || i % Math.ceil(rows.length / 10) === 0) el('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'tick' }, r.day.slice(5)); });
  series.forEach(s => {
    if (!rows.length) return;
    el('path', { d: rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(r[s.key] || 0)).toFixed(1)}`).join(' '), class: 'ln', stroke: s.color });
    rows.forEach((r, i) => { const c = el('circle', { cx: x(i), cy: y(Number(r[s.key] || 0)), r: 3, fill: s.color }); const t = document.createElementNS(NS, 'title'); t.textContent = `${r.day} · ${s.label}: ${fmt(r[s.key])}`; c.append(t); });
  });
  return svg;
}
export function barList(rows, { label = 'label', value = 'n', max = 12, empty = 'No data yet' } = {}) {
  const top = rows.slice(0, max); const m = Math.max(1, ...top.map(r => Number(r[value] || 0)));
  if (!top.length) return h('p', { class: 'meta' }, empty);
  return h('div', { class: 'abars' }, ...top.map(r => h('div', { class: 'abar' }, h('span', { class: 'al' }, String(r[label] ?? '—')), h('span', { class: 'at' }, h('i', { style: `width:${(Number(r[value] || 0) / m) * 100}%` })), h('b', {}, fmt(r[value])))));
}
const card = (title, ...kids) => h('div', { class: 'card acard' }, h('h3', {}, title), ...kids);
export const PAGE = { feed: 'Explore', hub: 'Research hub', paper: 'Paper reader', article: 'Article page', reels: 'Reels', podcasts: 'Podcasts', studio: 'Studio', messages: 'Messages', learn: 'Learn', map: 'Map', people: 'People', library: 'My Library', history: 'History', profile: 'Profile', about: 'About', admin: 'Admin', u: 'Member profiles', mp: 'Member posts', report: 'Report & help', 'publish-with-us': 'Publish with us' };

export async function analyticsPanel(box) {
  const { api } = await import('./backend.js');
  let days = 30;
  const seg = h('div', { class: 'seg small' }, ...[[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days']].map(([d, l]) => h('button', { type: 'button', class: d === days ? 'on' : '', onclick: e => { days = d; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); load(); } }, l)));
  const out = h('div', {});
  box.replaceChildren(h('div', { class: 'rhead' }, h('h2', {}, 'Website analytics'), h('div', { class: 'row' }, seg, h('button', { class: 'btn ghost small', type: 'button', onclick: () => load() }, 'Refresh'))),
    h('p', { class: 'meta' }, 'Anonymous, aggregated counts only: no account, name or IP is stored with any of these numbers. A visitor is counted once per day per network and browser.'), out);
  let data = null;
  async function load() {
    out.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading analytics…'));
    try { data = await api(`/admin/analytics?days=${days}`); } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, `Could not load analytics: ${e.message}`)); return; }
    draw(data);
  }
  function draw(d) {
    const t = d.totals || {};
    const signups = (d.signups || []).reduce((s, r) => s + r.n, 0);
    const tiles = [['Visitors', d.visitors], ['Page views', t.view], ['Searches', t.search], ['AI questions', t.ai], ['Articles opened', t.open], ['Podcast plays', t.listen], ['Video plays', t.video], ['Translations', t.translate], ['New sign-ups', signups]];
    const chart = lineChart(d.daily || [], [{ key: 'views', label: 'Page views', color: 'var(--accent)' }, { key: 'visitors', label: 'Visitors', color: '#7dd3fc' }, { key: 'searches', label: 'Searches', color: '#fcd34d' }, { key: 'ai', label: 'AI questions', color: '#c4b5fd' }]);
    chart.addEventListener('click', () => enlarge(chart, 'Daily activity'));
    // Utility: what the numbers say about how Evidara is used
    const views = t.view || 0, vis = d.visitors || 0;
    const topPage = (d.pages || [])[0], topFeat = (d.features || [])[0], topFail = (d.dbfail || [])[0];
    const insights = [
      vis ? `Each visitor views ${(views / vis).toFixed(1)} pages on average.` : null,
      vis ? `${pct(t.search || 0, vis)} of visits include a search (${fmt(t.search)} searches); ${pct(t.ai || 0, t.search || 0)} of searches lead on to an AI question.` : null,
      topPage ? `Most used part of the site: ${PAGE[topPage.label] || topPage.label} (${fmt(topPage.n)} views, ${pct(topPage.n, views)} of all views).` : null,
      t.open ? `${fmt(t.open)} articles were opened inside Evidara; ${fmt(t.listen || 0)} podcast plays and ${fmt(t.video || 0)} video plays.` : null,
      topFeat ? `Most used feature: ${topFeat.label} (${fmt(topFeat.n)}).` : null,
      topFail ? `Least reliable database in this period: ${topFail.label} (failed ${fmt(topFail.n)} times during searches).` : 'No database failures were recorded in this period.',
      (d.errors || []).length ? `${fmt((d.errors || []).reduce((s, r) => s + r.n, 0))} browser errors were reported; the most common is listed under Errors.` : 'No browser errors were reported.',
    ].filter(Boolean);
    const csv = () => {
      const lines = [['day', 'visitors', 'views', 'searches', 'ai', 'listens', 'opens'].join(','), ...(d.daily || []).map(r => [r.day, r.visitors, r.views, r.searches, r.ai, r.listens, r.opens].join(','))];
      download(`evidara-analytics-${d.since}-${days}d.csv`, lines.join('\n'), 'text/csv');
    };
    const C = d.content || {};
    out.replaceChildren(
      h('div', { class: 'grid statgrid' }, ...tiles.map(([l, n]) => h('div', { class: 'rcard stat' }, h('div', { class: 'meta' }, l), h('div', { class: 'bignum' }, fmt(n))))),
      card('Daily activity', h('div', { class: 'alegend' }, ...[['Page views', 'var(--accent)'], ['Visitors', '#7dd3fc'], ['Searches', '#fcd34d'], ['AI questions', '#c4b5fd']].map(([l, c]) => h('span', {}, h('i', { style: `background:${c}` }), l))),
        (d.daily || []).length ? chart : h('p', { class: 'meta' }, 'No visits recorded in this period yet. Counting started with this update.'),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: csv }, 'Download CSV'), h('span', { class: 'meta' }, 'Tap the chart to enlarge it.'))),
      card('What this tells you', h('ul', { class: 'insights' }, ...insights.map(x => h('li', {}, x)))),
      h('div', { class: 'agrid' },
        card('Pages used', barList((d.pages || []).map(r => ({ ...r, label: PAGE[r.label] || r.label })), { max: 15 })),
        card('What people search for', barList(d.searches || [], { max: 20, empty: 'No searches yet' })),
        card('Evidara AI use', barList(d.ai || [], { empty: 'No AI questions yet' }), h('h4', {}, 'Engines (answers generated)'),
          (d.aiEngines || []).length ? h('table', { class: 'atable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Model'), h('th', {}, 'Answers'), h('th', {}, 'Tokens in'), h('th', {}, 'Tokens out'))),
            h('tbody', {}, ...d.aiEngines.map(r => h('tr', {}, h('td', {}, r.model || '—'), h('td', { class: 'num' }, fmt(r.n)), h('td', { class: 'num' }, fmt(r.tin)), h('td', { class: 'num' }, fmt(r.tout)))))) : h('p', { class: 'meta' }, 'No answers generated in this period.')),
        card('Features used', barList(d.features || [], { empty: 'No feature events yet' })),
        card('Articles opened (by database)', barList(d.opens || [])),
        card('Database failures during search', barList(d.dbfail || [], { empty: 'None: every database answered' })),
        card('Translations (by language)', barList(d.translate || [], { empty: 'No translations yet' })),
        card('Devices', barList(d.devices || [])), card('Browsers', barList(d.browsers || [])),
        card('Countries', barList(d.countries || [], { max: 20 })), card('Where visitors came from', barList(d.refs || [])),
        card('Errors reported by browsers', barList(d.errors || [], { empty: 'No errors reported' })),
        card('Sign-ups per day', barList((d.signups || []).map(r => ({ label: r.day, n: r.n })), { max: 30, empty: 'No sign-ups in this period' })),
        card('Content on Evidara (all time)', h('table', { class: 'atable' }, h('tbody', {}, ...[['Accounts', C.users], ['Verified members', C.verified], ['Member posts', C.memberPosts], ['Posts from AI discussions', C.aiPosts], ['Comments', C.comments], ['Messages', C.messages], ['AI answers stored', C.aiAnswers], ['Translations cached', C.translations], ['Preprints harvested', C.preprints]]
          .map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', { class: 'num' }, fmt(v))))))),
        card("Today's shared allowances", (d.limits || []).length ? h('table', { class: 'atable' }, h('tbody', {}, ...d.limits.map(r => h('tr', {}, h('th', {}, r.who), h('td', { class: 'num' }, fmt(r.n)))))) : h('p', { class: 'meta' }, 'Nothing used yet today.'))));
  }
  load();
}
