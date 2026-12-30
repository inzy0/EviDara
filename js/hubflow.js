// Research hub "Search record": a PRISMA 2020-style flow diagram, a per-database search log and a methods
// paragraph built from the hub's own counts, so a search can be reported and repeated.
// Every number comes from this search. The hub cannot know how records were screened by people, so the
// methods text leaves that sentence for the author to complete.
import { h, toast, copyText, download, csvSafe } from './util.js';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n = x => Number(x || 0).toLocaleString('en-GB');

function wrap(text, max) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) {
    if ((line + ' ' + w).trim().length > max && line) { out.push(line); line = w; } else line = (line + ' ' + w).trim();
  }
  if (line) out.push(line);
  return out;
}

// One box: bold first line, then wrapped detail lines.
function box(x, y, w, title, lines, { side = false } = {}) {
  const lh = 15, pad = 12, maxc = Math.floor((w - pad * 2) / 6.4);
  const body = lines.flatMap(l => wrap(l, maxc));
  const ht = pad * 2 + 17 + body.length * lh;
  const svg = `<rect x="${x}" y="${y}" width="${w}" height="${ht}" rx="10" fill="${side ? 'rgba(127,127,127,.07)' : 'rgba(127,127,127,.13)'}" stroke="currentColor" stroke-opacity=".35"/>`
    + `<text x="${x + pad}" y="${y + pad + 12}" font-size="13" font-weight="700" fill="currentColor">${esc(title)}</text>`
    + body.map((l, i) => `<text x="${x + pad}" y="${y + pad + 31 + i * lh}" font-size="12" fill="currentColor" fill-opacity=".85">${esc(l)}</text>`).join('');
  return { svg, ht };
}

export function flowSVG(F) {
  const L = 40, LW = 380, R = 470, RW = 290, gap = 34;
  const parts = []; let y = 20;
  const arrow = (x1, y1, x2, y2) => parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="currentColor" stroke-opacity=".55" stroke-width="1.4" marker-end="url(#hfa)"/>`);
  const phase = (label, y0, y1) => parts.push(`<text transform="translate(18 ${(y0 + y1) / 2}) rotate(-90)" text-anchor="middle" font-size="11" font-weight="700" letter-spacing="1.5" fill="currentColor" fill-opacity=".6">${label}</text>`);
  const row = (main, side) => {
    const a = box(L, y, LW, main[0], main[1]); const b = side ? box(R, y, RW, side[0], side[1], { side: true }) : null;
    const ht = Math.max(a.ht, b ? b.ht : 0);
    parts.push(a.svg); if (b) { parts.push(b.svg); arrow(L + LW, y + a.ht / 2, R - 4, y + a.ht / 2); }
    const top = y; y += ht + gap; return { top, bottom: top + a.ht };
  };
  const r1 = row([`Records identified (n = ${n(F.retrieved)})`, [`From ${F.dbOk} database${F.dbOk === 1 ? '' : 's'} searched on ${F.date}.`, `Up to ${F.depthLabel} record${F.depthLabel === '1' ? '' : 's'} requested from each.`]],
    [`Removed before screening (n = ${n(F.retrieved - F.unique)})`, [
      F.merged != null ? `Duplicates merged across databases: ${n(F.retrieved - F.merged - (F.split || 0))}` : 'Duplicates merged across databases and records not matching the query',
      F.dupChecked ? `${n(F.dupChecked)} of ${n(F.dupSimilar)} similar-title merges checked by you${F.split ? `; ${n(F.split)} kept as ${F.split === 1 ? 'a separate record' : 'separate records'}` : ''}` : null,
      F.merged != null ? `Title/abstract did not match the query: ${n(F.offTopic)}` : null].filter(Boolean)]);
  arrow(L + LW / 2, r1.bottom, L + LW / 2, y - 4);
  const r2 = row([`Records screened (n = ${n(F.unique)})`, ['Unique records listed in the hub.', F.bare ? `${n(F.bare)} ${F.bare === 1 ? 'has' : 'have'} no abstract and ${F.bare === 1 ? 'was' : 'were'} kept on the database's own match.` : null].filter(Boolean)],
    [`Excluded by filters (n = ${n(F.unique - F.visible)})`, F.filters.length ? F.filters : ['No filters applied.']]);
  arrow(L + LW / 2, r2.bottom, L + LW / 2, y - 4);
  const ex = F.excluded || 0;
  let r3;
  if (ex) {
    const ra = row([`Records shown after filters (n = ${n(F.visible)})`, ['Screened by you in the hub.']],
      [`Excluded by you, with reasons (n = ${n(ex)})`, (F.exReasons || []).map(([r, c]) => `${r}: ${n(c)}`)]);
    arrow(L + LW / 2, ra.bottom, L + LW / 2, y - 4);
    r3 = row([`Records remaining (n = ${n(F.visible - ex)})`, ['Not excluded by you.']],
      [`Not selected (n = ${n(F.visible - ex - F.selVisible)})`, ['No decision recorded: not excluded and not ticked for analysis.']]);
    r3.top = ra.top;
  } else {
    r3 = row([`Records shown after filters (n = ${n(F.visible)})`, ['Read and selected by you in the hub.']],
      [`Not selected (n = ${n(F.visible - F.selVisible)})`, ['Shown but not ticked for analysis.']]);
  }
  arrow(L + LW / 2, r3.bottom, L + LW / 2, y - 4);
  const r4 = row([`Selected for analysis (n = ${n(F.selected)})`, [F.selected - F.selVisible > 0 ? `Includes ${n(F.selected - F.selVisible)} selected before the current filters were set.` : 'Included in the combined analysis and report.']]);
  phase('IDENTIFICATION', r1.top, r1.bottom);
  phase('SCREENING', r2.top, r3.bottom);
  phase('INCLUDED', r4.top, r4.bottom);
  const H = y - gap + 20;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 ${H}" width="100%" style="max-width:780px;color:inherit" role="img" aria-label="Search flow diagram: ${n(F.retrieved)} records identified, ${n(F.unique)} screened, ${n(F.selected)} selected">`
    + `<defs><marker id="hfa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="currentColor" fill-opacity=".6"/></marker></defs>${parts.join('')}</svg>`;
}

export function methodsText(F) {
  const dbs = F.rows.filter(r => r.ok).map(r => `${r.name} (${n(r.count)})`);
  const down = F.rows.filter(r => !r.ok && r.status !== 'still searching').map(r => r.name);
  const busy = F.rows.filter(r => r.status === 'still searching').map(r => r.name);
  return [
    `On ${F.date} we searched ${F.dbOk} databases at once using the Evidara Research hub (https://inzy0.github.io/EviDara/app.html#hub) with the query: ${F.expr}.`,
    `Up to ${F.depthLabel} records were requested from each database: ${dbs.join('; ')}.`,
    down.length ? `${down.join(', ')} ${down.length === 1 ? 'was' : 'were'} unavailable at the time of the search.` : '',
    busy.length ? `[${busy.join(', ')} had not finished answering when this record was made; make the record again once the search completes.]` : '',
    `The searches returned ${n(F.retrieved)} records. After duplicates were merged across databases${F.merged != null ? ` (${n(F.retrieved - F.merged - (F.split || 0))} removed)` : ''}${F.merged != null ? ` and ${n(F.offTopic)} records whose title or abstract did not match the query were removed` : ''}, ${n(F.unique)} records remained${F.bare ? `, including ${n(F.bare)} without an abstract that ${F.bare === 1 ? 'was' : 'were'} kept on the database's own match` : ''}.`,
    F.dupChecked ? `Merges based only on similar titles were checked by hand (${n(F.dupChecked)} of ${n(F.dupSimilar)})${F.split ? `, and ${n(F.split)} ${F.split === 1 ? 'was' : 'were'} kept as separate records` : ''}.` : '',
    F.filters.length ? `Filters were applied (${F.filters.join('; ')}), leaving ${n(F.visible)} records.` : '',
    F.excluded ? `${n(F.excluded)} record${F.excluded === 1 ? ' was' : 's were'} excluded with reasons (${F.exReasons.map(([r, c]) => `${r.toLowerCase()}, ${n(c)}`).join('; ')}).` : '',
    `${n(F.selected)} record${F.selected === 1 ? ' was' : 's were'} selected for analysis. [Describe how records were screened, for example by two reviewers working independently, and how disagreements were resolved.]`,
  ].filter(Boolean).join(' ');
}

export function decisionsCSV(F) {
  const q = s => `"${csvSafe(s).replace(/"/g, '""')}"`;
  return ['record_id,title,year,doi,decision,reason', ...(F.decisions || []).map(d => [q(d.id), q(d.title), q(d.year), q(d.doi), d.decision, q(d.reason)].join(','))].join('\n');
}

export function logCSV(F) {
  const q = s => `"${csvSafe(s).replace(/"/g, '""')}"`;
  return ['database,records_retrieved,status', ...F.rows.map(r => [q(r.name), r.ok ? r.count : '', r.ok ? 'searched' : q(r.status)].join(',')),
    '', `query,${q(F.expr)}`, `date,${F.date}`, `requested_per_database,${q(F.depthLabel)}`, `retrieved_total,${F.retrieved}`, `unique_after_merge,${F.merged ?? ''}`,
    `not_matching_query,${F.offTopic ?? ''}`, `kept_separate_after_review,${F.split || 0}`, `screened,${F.unique}`, `after_filters,${F.visible}`, `excluded_with_reasons,${F.excluded || 0}`, `selected,${F.selected}`].join('\n');
}

// F = { expr, date, depthLabel, rows:[{name,count,ok,status}], retrieved, merged, offTopic, unique, bare, visible, selVisible, selected, filters:[] }
export function flowPanel(F) {
  const svg = flowSVG(F);
  const holder = h('div', { class: 'hubrec-svg' }); holder.innerHTML = svg;
  const text = h('textarea', { class: 'hubrec-text', rows: 7, 'aria-label': 'Methods text' }); text.value = methodsText(F);
  const stamp = F.date.replace(/\s+/g, '-');
  return h('div', { class: 'card hubrec' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Search record'), h('span', { class: 'meta' }, 'PRISMA 2020-style flow of this search')),
    h('p', { class: 'meta' }, 'Built from this search\'s own counts, so you can report it and run it again. It records the search, your exclusions with reasons, your duplicate checks and your selection. If more than one reviewer screened, describe that yourself.'),
    holder,
    h('div', { class: 'row hubrec-actions' },
      h('button', { class: 'btn small', type: 'button', onclick: () => download(`evidara-search-flow-${stamp}.svg`, svg.replace('style="max-width:780px;color:inherit"', 'style="color:#1d1d1f;background:#fff;font-family:Arial,Helvetica,sans-serif"'), 'image/svg+xml') }, 'Download diagram (SVG)'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`evidara-search-log-${stamp}.csv`, logCSV(F), 'text/csv') }, 'Download search log (CSV)'),
      F.decisions?.length ? h('button', { class: 'btn small ghost', type: 'button', title: 'Every record you selected or excluded, with the reason', onclick: () => download(`evidara-screening-${stamp}.csv`, decisionsCSV(F), 'text/csv') }, `Screening decisions (${n(F.decisions.length)}, CSV)`) : null),
    h('details', { class: 'hubrec-dbs' }, h('summary', {}, `Databases searched (${F.rows.filter(r => r.ok).length} answered, ${F.rows.filter(r => !r.ok).length} unavailable)`),
      h('table', { class: 'stattable' }, h('thead', {}, h('tr', {}, h('th', {}, 'Database'), h('th', {}, 'Records retrieved'))),
        h('tbody', {}, ...F.rows.map(r => h('tr', {}, h('td', {}, r.name), h('td', {}, r.ok ? n(r.count) : h('span', { class: 'chip sm warn' }, r.status))))))),
    h('h4', {}, 'Methods text'),
    h('p', { class: 'meta' }, 'Edit before use. The bracketed sentence is yours to complete.'),
    text,
    h('div', { class: 'row hubrec-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => { copyText(text.value); toast('Methods text copied'); } }, 'Copy methods text')));
}
