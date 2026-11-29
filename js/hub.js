// Research hub: pick a topic or several umbrella topics, gather open-access articles from every database at once,
// select articles, analyse them together (charts, designs, concepts, verbatim key findings), download a report,
// and ask Evidara AI (Claude, via the backend) a question answered only from the selected articles.
// Analysis is deterministic and quotes the sources; only the "Ask Evidara AI" box uses a language model.
import { h, toast } from './util.js';
import { online, user } from './backend.js';

const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Umbrella topics for the whole sports fraternity. Each is a search expression sent to every database.
export const UMBRELLAS = [
  ['Sports fraternity', [
    ['Olympic & elite athletes', '"Olympic" OR "elite athletes" OR "world-class athletes"'],
    ['Paralympic & para-sport', '"Paralympic" OR "para athletes" OR "para-sport" OR "wheelchair sport" OR "adaptive sport"'],
    ['Extreme & adventure sports', '"extreme sports" OR "adventure sports" OR mountaineering OR skydiving OR "big wave surfing"'],
    ['Endurance sports', 'marathon OR ultramarathon OR triathlon OR "endurance athletes"'],
    ['Team sports', 'soccer OR football OR rugby OR basketball OR cricket OR hockey'],
    ['Combat sports', 'boxing OR "mixed martial arts" OR judo OR wrestling OR taekwondo'],
    ['Youth athletes', '"youth athletes" OR "adolescent athletes" OR "youth sport"'],
    ['Masters athletes', '"masters athletes" OR "older athletes"'],
    ['Female athletes', '"female athletes" OR "female athlete" OR "women\'s sport"'],
  ]],
  ['Sports healthcare', [
    ['Sports surgery', '"ACL reconstruction" OR arthroscopy OR "sports surgery" OR "orthopaedic sports"'],
    ['Sports medicine', '"sports medicine" OR "sport and exercise medicine"'],
    ['Sports cardiology', '"sports cardiology" OR "athlete\'s heart" OR "sudden cardiac death in athletes"'],
    ['Concussion & brain health', '"sport-related concussion" OR "sports concussion"'],
    ['Sports nutrition', '"sports nutrition" OR "energy availability" OR "ergogenic aid"'],
    ['Sports psychiatry & mental health', '"sports psychiatry" OR "athlete mental health" OR "mental health in athletes"'],
    ['Sport psychology', '"sport psychology" OR "sports psychology" OR "performance anxiety"'],
    ['Anti-doping & pharmacology', '"anti-doping" OR doping'],
    ['Injury prevention', '"injury prevention" OR "injury risk" OR "load management"'],
  ]],
  ['Physiotherapy & its branches', [
    ['Sports physiotherapy', '"sports physiotherapy" OR "sports physical therapy"'],
    ['Musculoskeletal physiotherapy', '"musculoskeletal physiotherapy" OR "musculoskeletal rehabilitation"'],
    ['Manual therapy', '"manual therapy" OR "spinal manipulation" OR "joint mobilisation"'],
    ['Neurological physiotherapy', '"neurological rehabilitation" OR "stroke rehabilitation" OR "neurological physiotherapy"'],
    ['Cardiopulmonary rehabilitation', '"cardiac rehabilitation" OR "pulmonary rehabilitation"'],
    ['Aquatic therapy', '"aquatic therapy" OR hydrotherapy'],
    ['Pelvic health', '"pelvic floor" OR "pelvic health"'],
    ['Paediatric physiotherapy', '"paediatric physiotherapy" OR "pediatric physical therapy"'],
    ['Geriatric physiotherapy', '"geriatric rehabilitation" OR "falls prevention"'],
    ['Vestibular rehabilitation', '"vestibular rehabilitation"'],
    ['Return to sport', '"return to sport" OR "return to play"'],
    ['Strength & conditioning', '"strength and conditioning" OR "resistance training" OR plyometric'],
    ['Biomechanics', '"sports biomechanics" OR "running biomechanics" OR "gait analysis"'],
  ]],
];

// ---------- small analysis helpers (deterministic, from the article text) ----------
const STOP = new Set(('the a an and or of to in on for with by from as at is are was were be been being this that these those it its their our they we have has had not no but if then than so such into over under between within without across about using used use based study studies result results method methods conclusion conclusions background introduction discussion objective objectives aim aims purpose design setting participants patients patient group groups total compared associated effect effects significant significantly however therefore thus while which when what where who there here only very also more most less many much each other both some all one two three four five six seven eight nine ten data analysis among during after before following included including showed found observed reported performed evidence review systematic meta analysis trial randomized randomised controlled cohort cross sectional sample years year week weeks month months level levels high low higher lower increase increased decrease decreased associated outcomes outcome primary secondary may can could would should will however potential important specific different similar further current present new well first second third time times').split(/\s+/));
function concepts(texts, n = 14) {
  const uni = new Map(), bi = new Map();
  for (const tx of texts) {
    const toks = (String(tx).toLowerCase().match(/[a-z][a-z-]+/g) || []);
    const ok = w => w.length > 3 && !STOP.has(w);
    for (let i = 0; i < toks.length; i++) {
      if (ok(toks[i])) uni.set(toks[i], (uni.get(toks[i]) || 0) + 1);
      if (toks[i + 1] && ok(toks[i]) && ok(toks[i + 1])) { const k = toks[i] + ' ' + toks[i + 1]; bi.set(k, (bi.get(k) || 0) + 1); }
    }
  }
  const out = [], used = new Set();
  for (const [k, c] of [...bi.entries()].sort((a, b) => b[1] - a[1])) { if (c < 2 || out.length >= Math.ceil(n * .6)) break; const [x, y] = k.split(' '); if (used.has(x) && used.has(y)) continue; out.push([k, c]); used.add(x); used.add(y); }
  for (const [w, c] of [...uni.entries()].sort((a, b) => b[1] - a[1])) { if (out.length >= n) break; if (c > 1 && !used.has(w)) { out.push([w, c]); used.add(w); } }
  return out;
}
const sentences = t => String(t || '').split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map(s => s.trim()).filter(s => s.length > 40 && s.length < 360);
function keyFinding(a) {
  const ss = sentences(a.abstract);
  const score = s => (/\d/.test(s) ? 2 : 0) + (/conclu|found|showed|demonstrat|significan|improv|reduc|increas|associat|effective|no difference|benefit/i.test(s) ? 3 : 0) - (/^(background|objective|aim|purpose|introduction)/i.test(s) ? 3 : 0);
  return ss.length ? ss.slice().sort((x, y) => score(y) - score(x))[0] : '';
}
const count = (arr, f) => { const m = new Map(); for (const x of arr) { const k = f(x); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]); };
// SVG bar charts as strings (used on the page and in the downloadable report)
function barsH(rows, { title = '', width = 560, max = 10 } = {}) {
  rows = rows.slice(0, max); const top = Math.max(1, ...rows.map(r => r[1])); const rowH = 24, labW = 220, H = rows.length * rowH + 30;
  return `<svg viewBox="0 0 ${width} ${H}" width="100%" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif" font-size="12">` +
    `<text x="0" y="14" font-weight="700" fill="currentColor">${esc(title)}</text>` +
    rows.map(([l, n], i) => { const y = 24 + i * rowH, w = Math.max(2, (width - labW - 50) * n / top);
      return `<text x="0" y="${y + 15}" fill="currentColor">${esc(String(l).slice(0, 34))}</text><rect x="${labW}" y="${y + 3}" width="${w}" height="16" rx="4" fill="#E0563F" opacity=".85"/><text x="${labW + w + 6}" y="${y + 15}" fill="currentColor">${n}</text>`; }).join('') + '</svg>';
}
function barsV(rows, { title = '', width = 560, height = 200 } = {}) {
  const top = Math.max(1, ...rows.map(r => r[1])); const n = rows.length || 1; const bw = Math.max(6, (width - 40) / n - 4);
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif" font-size="11">` +
    `<text x="0" y="14" font-weight="700" fill="currentColor">${esc(title)}</text>` +
    rows.map(([l, v], i) => { const x = 20 + i * (bw + 4), bh = (height - 60) * v / top, y = height - 30 - bh;
      return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="#D174D2" opacity=".9"/><text x="${x + bw / 2}" y="${y - 4}" text-anchor="middle" fill="currentColor">${v}</text>` +
        (n <= 16 || i % Math.ceil(n / 16) === 0 ? `<text x="${x + bw / 2}" y="${height - 14}" text-anchor="middle" fill="currentColor">${esc(l)}</text>` : ''); }).join('') + '</svg>';
}
const svgEl = str => { const d = h('div', { class: 'hubchart' }); d.innerHTML = str; return d; };

// ---------- page ----------
export async function hubPage() {
  const view = document.getElementById('view');
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const A = await import('./api.js');
  const picked = new Set();
  let mode = 'any', items = [], selected = new Set(), aiBox = null, aiSend = null;
  const q = h('input', { type: 'search', class: 'bigsearch', placeholder: 'Your topic, e.g. "hamstring injury" or "concussion in rugby" (or pick umbrella topics below)', value: params.get('q') || '', 'aria-label': 'Topic' });
  const srcBoxes = A.ALL_SOURCES.map(([id, name]) => { const c = h('input', { type: 'checkbox', checked: true, value: id }); return [c, h('label', { class: 'chip pick' }, c, ' ' + name)]; });
  const umb = h('div', { class: 'umbrellas' }, ...UMBRELLAS.map(([group, list]) => h('div', { class: 'umbgroup' }, h('b', {}, group),
    h('div', { class: 'chips' }, ...list.map(([label, expr]) => { const b = h('button', { type: 'button', class: 'chip pick', onclick: () => { picked.has(label) ? picked.delete(label) : picked.add(label); b.classList.toggle('on', picked.has(label)); } }, label); b._expr = expr; return b; })))));
  const modeSeg = h('div', { class: 'seg small' }, ...[['any', 'Any picked topic'], ['all', 'All picked topics']].map(([k, l]) => h('button', { type: 'button', class: k === mode ? 'on' : '', onclick: e => { mode = k; e.currentTarget.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, l)));
  const progress = h('div', { class: 'hubprogress' });
  const results = h('div', { class: 'hubresults' });
  const analysis = h('div', { class: 'hubanalysis' });
  const ai = h('div', { class: 'hubai' });
  const exprFor = () => {
    const parts = UMBRELLAS.flatMap(g => g[1]).filter(([l]) => picked.has(l)).map(([, e]) => `(${e})`);
    const topic = parts.length ? parts.join(mode === 'all' ? ' AND ' : ' OR ') : '';
    const free = q.value.trim();
    return [free && (topic ? `(${free})` : free), topic && (free ? `(${topic})` : topic)].filter(Boolean).join(' AND ');
  };
  async function gather() {
    const expr = exprFor();
    if (!expr) { toast('Type a topic or pick at least one umbrella topic'); return; }
    const srcs = srcBoxes.filter(([c]) => c.checked).map(([c]) => c.value);
    analysis.replaceChildren(); ai.replaceChildren();
    const state = new Map(srcs.map(s => [s, '…']));
    const drawProg = () => progress.replaceChildren(h('span', { class: 'meta' }, 'Searching: '), ...srcs.map(s => h('span', { class: 'chip sm' + (state.get(s) === '…' ? '' : /^\d/.test(state.get(s)) ? ' ok' : ' warn') }, `${A.ALL_SOURCES.find(x => x[0] === s)[1]} ${state.get(s)}`)));
    drawProg(); results.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Gathering open-access articles from every database…'));
    items = await A.searchAll(expr, { sources: srcs, onSource: (id, n, err) => { state.set(id, err ? 'unavailable' : String(n)); drawProg(); } });
    selected = new Set(items.slice(0, 40).map(x => x.id));
    drawResults();
    if (params.get('ask') && items.length >= 2) { selected = new Set(items.filter(x => x.abstract).slice(0, 12).map(x => x.id)); drawList(); analyse(); if (aiBox) { aiBox.value = q.value.trim(); aiSend.click(); ai.scrollIntoView({ behavior: 'smooth' }); } }
  }
  const fDesign = h('select', { 'aria-label': 'Study design' }), fYear = h('select', { 'aria-label': 'From year' }), fPre = h('label', { class: 'row tiny' }, h('input', { type: 'checkbox' }), ' Hide preprints');
  [fDesign, fYear, fPre.querySelector('input')].forEach(el => el.addEventListener('change', () => drawList()));
  const listBox = h('div', { class: 'hublist' });
  const visible = () => items.filter(x => (!fDesign.value || x.design === fDesign.value) && (!fYear.value || (x.year || '0') >= fYear.value) && !(fPre.querySelector('input').checked && x.preprint));
  function drawResults() {
    if (!items.length) { results.replaceChildren(h('div', { class: 'empty' }, 'Nothing found. Try a broader topic or fewer umbrella topics with "All".')); return; }
    fDesign.replaceChildren(h('option', { value: '' }, 'All designs'), ...count(items, x => x.design).map(([d, n]) => h('option', { value: d }, `${d} (${n})`)));
    const years = [...new Set(items.map(x => x.year).filter(Boolean))].sort().reverse();
    fYear.replaceChildren(h('option', { value: '' }, 'Any year'), ...years.slice(0, 30).map(y => h('option', { value: y }, `${y} onwards`)));
    results.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, `${items.length.toLocaleString()} unique articles`), h('span', { class: 'meta' }, 'duplicates across databases are merged')),
      h('div', { class: 'row hubfilters' }, fDesign, fYear, fPre,
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { visible().forEach(x => selected.add(x.id)); drawList(); } }, 'Select shown'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { selected.clear(); drawList(); } }, 'Clear'),
        h('button', { class: 'btn small', type: 'button', onclick: analyse }, 'Analyse selected')),
      listBox);
    drawList();
  }
  function drawList() {
    const vis = visible();
    listBox.replaceChildren(h('div', { class: 'meta' }, `${selected.size} selected · showing ${vis.length}`), ...vis.slice(0, 200).map(x => {
      const cb = h('input', { type: 'checkbox', checked: selected.has(x.id), 'aria-label': 'Select article' });
      cb.addEventListener('change', () => { cb.checked ? selected.add(x.id) : selected.delete(x.id); listBox.firstChild.textContent = `${selected.size} selected · showing ${vis.length}`; });
      const link = x.inside ? h('a', { href: x.url }, x.title) : h('a', { href: x.url || '#', target: '_blank', rel: 'noopener noreferrer' }, x.title);
      return h('div', { class: 'hubitem' }, cb, h('div', {}, h('b', {}, link),
        h('div', { class: 'meta' }, [x.authors.slice(0, 3).join(', ') + (x.authors.length > 3 ? ' et al.' : ''), x.journal, x.year].filter(Boolean).join(' · ')),
        h('div', { class: 'chips' }, h('span', { class: 'chip sm' }, x.design), x.preprint ? h('span', { class: 'chip sm warn' }, 'preprint') : null, ...x.dbs.map(d => h('span', { class: 'chip sm' }, d)))));
    }));
  }
  function analyse() {
    const sel = items.filter(x => selected.has(x.id));
    if (sel.length < 2) { toast('Select at least two articles'); return; }
    const years = count(sel, x => x.year).sort((a, b) => a[0].localeCompare(b[0]));
    const designs = count(sel, x => x.design), journals = count(sel, x => x.journal), dbs = count(sel.flatMap(x => x.dbs.map(d => ({ d }))), x => x.d);
    const cons = concepts(sel.map(x => `${x.title}. ${x.title}. ${x.abstract}`), 16);
    const findings = sel.filter(x => x.abstract).slice(0, 12).map((x, i) => ({ n: i + 1, x, s: keyFinding(x) })).filter(f => f.s);
    const withAbs = sel.filter(x => x.abstract).length, pre = sel.filter(x => x.preprint).length;
    const topic = exprFor();
    const tiles = [[sel.length, 'articles'], [years.length ? `${years[0][0]}–${years.at(-1)[0]}` : '–', 'years'], [journals.length, 'journals'], [dbs.length, 'databases'], [withAbs, 'with abstracts'], [pre, 'preprints']];
    const charts = { years: barsV(years, { title: 'Articles per year' }), designs: barsH(designs, { title: 'Study designs' }), journals: barsH(journals, { title: 'Top journals', max: 8 }), dbs: barsH(dbs, { title: 'Found in databases' }) };
    const hierarchy = ['Systematic review / meta-analysis', 'Randomised trial', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey'].map(d => [d, (designs.find(x => x[0] === d) || [, 0])[1]]);
    analysis.replaceChildren(h('div', { class: 'card' },
      h('div', { class: 'rhead' }, h('h3', {}, 'Combined analysis'), h('button', { class: 'btn small', type: 'button', onclick: () => downloadReport({ topic, sel, tiles, charts, cons, findings, hierarchy }) }, 'Download report')),
      h('p', { class: 'meta' }, 'Built from the selected articles\' titles and abstracts. Counts and quotes come straight from the sources; nothing here is generated by AI.'),
      h('div', { class: 'hubtiles' }, ...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, l)))),
      h('div', { class: 'hubcharts' }, svgEl(charts.years), svgEl(charts.designs), svgEl(charts.journals), svgEl(charts.dbs)),
      h('h4', {}, 'Strength of the evidence base'),
      h('p', { class: 'meta' }, hierarchy.map(([d, n]) => `${d}: ${n}`).join(' · ') + '. Higher-level designs (reviews and randomised trials) give stronger evidence; preprints are not yet peer reviewed.'),
      h('h4', {}, 'Concepts that run through these articles'),
      h('div', { class: 'chips' }, ...cons.map(([c, n]) => h('span', { class: 'chip' }, `${c} · ${n}`))),
      h('h4', {}, 'Key findings, quoted from each abstract'),
      h('ol', { class: 'hubfindings' }, ...findings.map(f => h('li', {}, h('span', {}, `“${f.s}”`), h('div', { class: 'meta' }, `${f.x.title} — ${f.x.journal}${f.x.year ? ', ' + f.x.year : ''}`))))));
    drawAI(sel);
    analysis.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function drawAI(sel) {
    const srcs = sel.filter(x => x.abstract).slice(0, 12);
    const box = h('textarea', { rows: 2, maxlength: 600, placeholder: 'Ask about these articles, e.g. "What does the evidence say about eccentric training for hamstring injury prevention?"' });
    const out = h('div', { class: 'aiout' });
    let depth = 'standard';
    const depthSeg = h('div', { class: 'seg small' }, ...[['standard', 'Standard · Sonnet 5.5'], ['deep', 'Deep analysis · Opus 5.5']].map(([k, l]) => h('button', { type: 'button', class: k === depth ? 'on' : '', onclick: e => { depth = k; e.currentTarget.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, l)));
    const send = h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (!online()) { toast('Evidara AI needs Evidara accounts'); return; }
      if (!user()) { const b = await import('./backend.js'); b.openSignIn(); return; }
      if (box.value.trim().length < 8) { toast('Ask a full question'); return; }
      send.disabled = true; out.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Asking Evidara AI (Claude) about the selected articles…'));
      try {
        const r = await A.askAI(box.value.trim(), srcs.map(x => ({ title: x.title, journal: x.journal, year: x.year, doi: x.doi, text: x.abstract.slice(0, 1400) })), depth);
        out.replaceChildren(renderAnswer(r.answer, srcs), h('div', { class: 'meta' }, `${r.depth === 'deep' ? 'Deep analysis' : 'AI answer'} by Claude (${r.model}) from ${r.sources} selected articles${r.cached ? ' · from cache, no credit used' : ''}. It can make mistakes: check the papers before relying on it.`));
      } catch (e) { out.replaceChildren(h('div', { class: 'note' }, e.message)); }
      send.disabled = false;
    } }, 'Ask Evidara AI');
    aiBox = box; aiSend = send;
    ai.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Ask Evidara AI'), h('span', { class: 'chip' }, 'Claude')),
      h('p', { class: 'meta' }, `Answers only from the ${srcs.length} selected articles that have abstracts, with numbered citations. For professionals; not advice for an individual.`),
      box, h('div', { class: 'row' }, depthSeg, send), h('p', { class: 'meta' }, 'Standard answers suit most questions. Use deep analysis for important questions: it weighs the studies more carefully (3 a day).'), out,
      srcs.length ? h('details', {}, h('summary', {}, 'Sources sent to the AI'), h('ol', {}, ...srcs.map(x => h('li', {}, x.title)))) : null));
  }
  function renderAnswer(text, srcs) {
    const d = h('div', { class: 'aianswer' });
    const html = esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g, (m, nums) => nums.split(/\s*,\s*/).map(n => { const i = Number(n.split(/[–-]/)[0]); const s = srcs[i - 1]; return s ? `<a class="cite" href="${esc(s.url || '#')}" ${s.inside ? '' : 'target="_blank" rel="noopener noreferrer"'} title="${esc(s.title)}">[${esc(n)}]</a>` : `[${esc(n)}]`; }).join(''))
      .split(/\n{2,}/).map(p => /^\s*[-•]\s/m.test(p) ? '<ul>' + p.split('\n').map(l => l.replace(/^\s*[-•]\s*/, '')).filter(Boolean).map(l => `<li>${l}</li>`).join('') + '</ul>' : `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
    d.innerHTML = html; return d;
  }
  function downloadReport({ topic, sel, tiles, charts, cons, findings, hierarchy }) {
    const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Evidara research report</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:15px/1.55 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 20px;color:#1b1424}h1{font-size:28px;margin:0}h2{margin-top:32px;border-bottom:2px solid #E0563F;padding-bottom:4px}.tiles{display:flex;flex-wrap:wrap;gap:12px}.tiles div{border:1px solid #ddd;border-radius:12px;padding:10px 14px}.tiles b{display:block;font-size:22px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.chip{display:inline-block;border:1px solid #ccc;border-radius:999px;padding:2px 10px;margin:2px;font-size:13px}li{margin:8px 0}.meta{color:#666;font-size:13px}@media print{.grid{grid-template-columns:1fr 1fr}}</style></head><body>
<p class="meta">EVIDARA · research report · ${esc(new Date().toLocaleString())}</p><h1>${esc(q.value.trim() || 'Combined topics')}</h1><p class="meta">Search: ${esc(topic)}</p>
<div class="tiles">${tiles.map(([v, l]) => `<div><b>${esc(v)}</b>${esc(l)}</div>`).join('')}</div>
<h2>Charts</h2><div class="grid">${charts.years}${charts.designs}${charts.journals}${charts.dbs}</div>
<h2>Strength of the evidence base</h2><p>${hierarchy.map(([d, n]) => `${esc(d)}: <b>${n}</b>`).join(' · ')}</p><p class="meta">Study designs are classified from titles and abstracts; check each paper. Preprints are not yet peer reviewed.</p>
<h2>Concepts</h2><p>${cons.map(([c, n]) => `<span class="chip">${esc(c)} · ${n}</span>`).join('')}</p>
<h2>Key findings (verbatim)</h2><ol>${findings.map(f => `<li>“${esc(f.s)}”<div class="meta">${esc(f.x.title)} — ${esc(f.x.journal)}${f.x.year ? ', ' + esc(f.x.year) : ''}</div></li>`).join('')}</ol>
<h2>Articles (${sel.length})</h2><ol>${sel.map(x => `<li><a href="${esc(x.inside ? location.origin + location.pathname + x.url : x.url)}">${esc(x.title)}</a><div class="meta">${esc([x.authors.slice(0, 3).join(', '), x.journal, x.year, x.design, x.dbs.join(', ')].filter(Boolean).join(' · '))}${x.doi ? ' · doi:' + esc(x.doi) : ''}</div></li>`).join('')}</ol>
<p class="meta">Made with Evidara. Counts and quotes come from the listed open-access sources; each article's own licence applies.</p></body></html>`;
    const a = h('a', { href: URL.createObjectURL(new Blob([doc], { type: 'text/html' })), download: `evidara-report-${(q.value.trim() || 'topics').replace(/[^\w]+/g, '-').slice(0, 40)}.html` });
    document.body.append(a); a.click(); a.remove(); toast('Report downloaded. Open it to read or print to PDF.');
  }
  q.addEventListener('keydown', e => { if (e.key === 'Enter') gather(); });
  view.replaceChildren(h('section', { class: 'section wide hub' },
    h('div', { class: 'kicker' }, 'RESEARCH HUB'), h('h2', {}, 'Gather, select, analyse, understand'),
    h('p', { class: 'sub' }, 'Search every open database at once, pick the articles that matter, and read them together: charts, study designs, concepts, quoted findings and a downloadable report. Ask Evidara AI questions answered only from the articles you chose.'),
    h('div', { class: 'card' }, h('div', { class: 'searchrow' }, q, h('button', { class: 'searchbtn', type: 'button', 'aria-label': 'Gather', onclick: gather }, '→')),
      h('div', { class: 'row', style: 'margin:8px 0' }, h('span', { class: 'meta' }, 'Combine picked topics:'), modeSeg),
      umb,
      h('details', { class: 'hubsrc' }, h('summary', {}, 'Databases to search'), h('div', { class: 'chips' }, ...srcBoxes.map(b => b[1]))),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: gather }, 'Gather articles'), progress)),
    results, analysis, ai));
  if (params.get('q')) gather();
}
