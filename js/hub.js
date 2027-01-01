// Research hub: pick a topic or several umbrella topics, gather open-access articles from every database at once,
// select articles, analyse them together (charts, designs, concepts, verbatim key findings), download a report,
// and ask Evidara AI (free open-weight model, via the backend) a question answered only from the selected articles.
// Analysis is deterministic and quotes the sources; only the "Ask Evidara AI" box uses a language model.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { online, user } from './backend.js';
import { articleHref, enlarge } from './art.js';
import { sections as absSections, numbers as absNumbers, appraisal as absAppraisal, LEVEL_NOTE } from './study.js';
import { directoryPanel } from './directory.js';
import { talkPanel } from './talk.js';
import { advancedSynthesis } from './hubadvanced.js';
import * as BQ from './boolq.js';
import * as HS from './hubscreen.js';

const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Leading+trailing throttle so streaming results repaint smoothly without thrashing the DOM.
function throttle(fn, ms) { let last = 0, timer = 0; return (...a) => { const now = Date.now(), wait = ms - (now - last); if (wait <= 0) { clearTimeout(timer); timer = 0; last = now; fn(...a); } else if (!timer) { timer = setTimeout(() => { last = Date.now(); timer = 0; fn(...a); }, wait); } }; }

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
    ['Physical therapy (PT)', '"physical therapy" OR physiotherapy OR "physical therapist" OR physiotherapist'],
    ['Kinesiology', 'kinesiology OR "human movement science" OR "movement science"'],
    ['Kinesiotherapy', 'kinesiotherapy OR "movement therapy" OR "therapeutic movement"'],
    ['Exercise therapy', '"exercise therapy" OR "therapeutic exercise" OR "exercise rehabilitation" OR "exercise prescription"'],
    ['Advanced physiotherapy practice', '"advanced practice physiotherapy" OR "advanced physiotherapy practitioner" OR "first contact physiotherapy" OR "extended scope physiotherapy" OR "advanced practice physical therapy"'],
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
    ['Biomechanics', 'biomechanics OR biomechanical OR "gait analysis" OR kinematics OR kinetics OR "motion analysis"'],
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
const svgEl = (str, title = 'Chart') => { const d = h('div', { class: 'hubchart', title: 'Click to enlarge', role: 'button', tabindex: 0, onclick: () => enlarge(str, title), onkeydown: e => { if (e.key === 'Enter') enlarge(str, title); } }); d.innerHTML = str; return d; };

// Render an AI answer: headings (##), bullets (* or -), bold, and [n] citations linking to the article in Evidara.
export function renderAnswer(text, srcs) {
  const d = h('div', { class: 'aianswer' });
  const cite = nums => nums.split(/\s*,\s*/).map(n => { const i = Number(n.split(/[–-]/)[0]); const x = srcs[i - 1];
    return x ? `<a class="cite" href="${esc(x.inside || x.id || x.doi ? articleHref(x) : (x.url || '#'))}" title="${esc(x.title)}">[${esc(n)}]</a>` : `[${esc(n)}]`; }).join('');
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g, (m, n) => cite(n));
  const out = []; let list = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*[-*•]\s+/.test(line)) { if (!list) { list = []; } list.push(`<li>${inline(line.replace(/^\s*[-*•]\s+/, ''))}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (!line.trim()) continue;
    const hd = line.match(/^\s*#{1,4}\s+(.*)$/) || line.match(/^\s*\*\*([^*]{2,60})\*\*\s*:?\s*$/);
    out.push(hd ? `<h4>${inline(hd[1])}</h4>` : `<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  d.innerHTML = out.join(''); return d;
}

// ---------- page ----------
export async function hubPage() {
  const view = document.getElementById('view');
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const A = await import('./api.js');
  const picked = new Set();
  let mode = 'any', items = [], selected = new Set(), aiPanel = null;
  let depth = localStorage.getItem('evd:hubDepth') || '1000';
  if (!['1000', '2500', '5000', '10000', '20000', '50000', 'all'].includes(depth)) depth = '1000';
  const depthSel = h('select', { class: 'btn small ghost', 'aria-label': 'Results per database',
    onchange: e => { depth = e.target.value; localStorage.setItem('evd:hubDepth', depth); } },
    ...[['1000', '1000 per database (minimum)'], ['2500', '2,500 per database'], ['5000', '5,000 per database'], ['10000', '10,000 per database'], ['20000', '20,000 per database'], ['50000', '50,000 per database (deep pull)'], ['all', 'All available (load everything)']].map(([v, l]) => h('option', { value: v, selected: v === depth }, l)));
  const q = h('input', { type: 'search', class: 'bigsearch', placeholder: 'Your topic, e.g. "hamstring injury" or "concussion in rugby" (or pick umbrella topics below)', value: params.get('q') || '', 'aria-label': 'Topic' });
  const srcBoxes = A.ALL_SOURCES.map(([id, name]) => { const c = h('input', { type: 'checkbox', checked: true, value: id }); return [c, h('label', { class: 'chip pick' }, c, ' ' + name)]; });
  const umb = h('div', { class: 'umbrellas' }, ...UMBRELLAS.map(([group, list]) => h('div', { class: 'umbgroup' }, h('b', {}, group),
    h('div', { class: 'chips' }, ...list.map(([label, expr]) => { const b = h('button', { type: 'button', class: 'chip pick', onclick: () => { picked.has(label) ? picked.delete(label) : picked.add(label); b.classList.toggle('on', picked.has(label)); } }, label); b._expr = expr; return b; })))));
  const modeSeg = h('div', { class: 'seg small' }, ...[['any', 'Any picked topic'], ['all', 'All picked topics']].map(([k, l]) => h('button', { type: 'button', class: k === mode ? 'on' : '', onclick: e => { mode = k; e.currentTarget.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, l)));
  const progress = h('div', { class: 'hubprogress' });
  const results = h('div', { class: 'hubresults' });
  import('./translate.js').then(T => T.watchTitles(results)).catch(() => {});
  const analysis = h('div', { class: 'hubanalysis' });
  const ai = h('div', { class: 'hubai' });
  const exprFor = () => {
    const parts = UMBRELLAS.flatMap(g => g[1]).filter(([l]) => picked.has(l)).map(([, e]) => `(${e})`);
    const topic = parts.length ? parts.join(mode === 'all' ? ' AND ' : ' OR ') : '';
    const free = q.value.trim();
    return [free && (topic ? `(${free})` : free), topic && (free ? `(${topic})` : topic)].filter(Boolean).join(' AND ');
  };
  let bgUnsub = null, curJob = null, askFired = false, lastLabel = params.get('q') || '';
  // Screening state for the current search (hubscreen.js): exclusion reasons and duplicate decisions, remembered
  // per query; plus, for a saved search, which records are new since its last run.
  let skey = '', scr = { ex: {}, split: [], same: [] }, fresh = null;
  const dupBox = h('div', {});
  const exOf = id => scr.ex[id] || '';
  // Sort: the database relevance order (default), year, or NIH iCite influence (Relative Citation Ratio) for records
  // with a PubMed ID. iCite is fetched on demand, 200 IDs per request, and cached on the records.
  const fSort = h('select', { 'aria-label': 'Sort results' }, h('option', { value: '' }, 'Sort: best match'), h('option', { value: 'new' }, 'Sort: newest'), h('option', { value: 'old' }, 'Sort: oldest'),
    h('option', { value: 'rcr' }, 'Sort: most influential (NIH iCite)'), h('option', { value: 'cites' }, 'Sort: most cited (NIH iCite)'));
  let icBusy = false, icFailed = false;
  async function loadIcite(list) {
    const need = list.filter(x => x.pmid && !('ic' in x)).slice(0, 5000);
    if (!need.length || icBusy) return;
    icBusy = true; const t0 = need.length;
    listBox.firstChild && (listBox.firstChild.textContent = `Fetching citation influence from NIH iCite for ${t0.toLocaleString()} record${t0 === 1 ? '' : 's'} with a PubMed ID…`);
    try {
      const IC = await import('./icite.js');
      const got = await IC.iciteMany(need.map(x => x.pmid));
      for (const x of need) { const r = got.get(String(x.pmid)); x.ic = r ? { rcr: r.rcr, prov: !!r.rcrIsProvisional, cites: r.citedByPmidCount ?? 0, pct: r.nihRcrPercentile } : null; }
      import('./stats.js').then(S => S.track('feature', 'hub iCite sort')).catch(() => {});
    } catch { icFailed = true; toast('NIH iCite did not answer; choose the sort again in a moment to retry'); }
    icBusy = false;
  }
  fSort.addEventListener('change', async () => { listLimit = 200; icFailed = false; if (/rcr|cites/.test(fSort.value)) { await loadIcite(visible()); } drawList(); });
  const icChip = x => x.ic ? h('span', { class: 'chip sm icchip', title: 'NIH iCite. Relative Citation Ratio (RCR): citations per year compared with papers in the same field; 1.0 is the median NIH-funded paper.' + (x.ic.prov ? ' Provisional: the paper is recent, so the ratio may change.' : '') + ' An attention signal, not a quality grade.' },
    `${x.ic.rcr != null ? 'RCR ' + Number(x.ic.rcr).toFixed(2) + (x.ic.prov ? '*' : '') + ' · ' : ''}${x.ic.cites.toLocaleString()} citation${x.ic.cites === 1 ? '' : 's'}`) : null;
  const sorted = list => {
    const v = fSort.value; if (!v) return list;
    const yr = x => +(x.year || 0);
    const key = v === 'new' ? x => yr(x) : v === 'old' ? x => -yr(x) || -9999 : v === 'rcr' ? x => x.ic?.rcr ?? -1 : x => x.ic ? x.ic.cites : -1;
    return [...list].sort((a, b) => key(b) - key(a));
  };
  const fNew = h('label', { class: 'row tiny', title: 'Not in the results of your last run of this saved search: newly published, or returned this time by a database that answered differently' }, h('input', { type: 'checkbox' }), ' Only records not in last run');
  fNew.querySelector('input').addEventListener('change', () => { listLimit = 200; drawList(); });
  // Undo a similar-title merge: the second record goes back into the list as its own entry.
  function splitDup(cur, sim, persist = true) {
    if (sim.done) return;
    sim.done = 'split';
    if (sim.gaveAbs && cur.abstract === sim.rec.abstract) cur.abstract = '';
    if (sim.gaveDoi && cur.doi === sim.rec.doi) cur.doi = '';
    if (sim.gavePmid && cur.pmid === sim.rec.pmid) { cur.pmid = null; delete cur.ic; }
    if (sim.newDbs.length) cur.dbs = cur.dbs.filter(d => !sim.newDbs.includes(d));
    const rec = sim.rec;
    rec.design ||= A.designOf(`${rec.title} ${(rec.abstract || '').slice(0, 600)}`, (rec.dbs || []).join(' '), rec.title);
    if (!items.includes(rec)) items.push(rec);
    if (persist) { if (!scr.split.includes(rec.id)) scr.split.push(rec.id); HS.saveScreen(skey, scr); }
  }
  function sameDup(cur, sim) { sim.done = 'same'; if (!scr.same.includes(sim.rec.id)) scr.same.push(sim.rec.id); HS.saveScreen(skey, scr); }
  const dupCounts = () => items.reduce((c, x) => { const m = x.mergeHow; if (m) { c.doi += m.doi; c.title += m.title; c.similar += m.similar; c.repeat += m.repeat || 0; } for (const s2 of x.similar || []) { if (s2.done) c.checked++; if (s2.done === 'split') c.split++; } return c; }, { doi: 0, title: 0, similar: 0, repeat: 0, checked: 0, split: 0 });
  const dupPending = () => items.reduce((t, x) => t + (x.similar || []).filter(s2 => !s2.done).length, 0);
  function openDups() {
    if (!curJob?.done) { toast('Wait for the search to finish, then review duplicates'); return; }
    dupBox.replaceChildren(HS.dupPanel(items, { counts: dupCounts(), onSplit: (c, sm) => { splitDup(c, sm); drawResults(false); }, onSame: (c, sm) => { sameDup(c, sm); paintDupBtn(); } }));
    dupBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const dupBtn = h('button', { class: 'btn small ghost', type: 'button', title: 'Check records that were merged only because their titles were similar', onclick: openDups });
  const paintDupBtn = () => { const n = curJob?.done ? dupPending() : 0; dupBtn.textContent = n ? `Duplicates (${n} to check)` : 'Duplicates'; };
  // Apply remembered decisions to a finished job (once per job), and mark what is new for a saved search.
  function applyScreen(job) {
    if (job._screened === skey) { if ('_fresh' in job && HS.getSaved(skey)) { fresh = job._fresh; paintSaved(); } return; }
    job._screened = skey;
    const split = new Set(scr.split), same = new Set(scr.same);
    for (const cur of [...items]) for (const sm of cur.similar || []) { if (split.has(sm.rec.id)) splitDup(cur, sm, false); else if (same.has(sm.rec.id)) sm.done = 'same'; }
    if (HS.getSaved(skey)) {
      if (!('_fresh' in job)) { job._fresh = HS.noteRun(skey, items); const sv = HS.getSaved(skey); if (sv?.free) import('./follow.js').then(Fo => Fo.markSeen(sv.free)).catch(() => {}); }
      fresh = job._fresh; paintSaved();
    }
  }
  const saveBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => toggleSave() });
  const paintSaveBtn = () => { const on = !!(skey && HS.getSaved(skey)); saveBtn.textContent = on ? '\u2713 Saved search' : 'Save search'; saveBtn.title = on ? 'Remove this saved search' : 'Save this whole search (topic, umbrella topics, databases, depth) to run again; records not in the previous run are marked next time'; };
  async function toggleSave() {
    const expr = exprFor(); if (!expr) { toast('Type a topic or pick umbrella topics first'); return; }
    const id = HS.searchKey(expr);
    if (HS.getSaved(id)) { HS.removeSaved(id); toast('Saved search removed'); }
    else {
      const free = q.value.trim();
      const ok = HS.saveSearch({ id, label: free || expr.replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90), free, picked: [...picked], mode,
        srcs: srcBoxes.filter(([c]) => c.checked).map(([c]) => c.value), depth });
      if (!ok) return;
      if (curJob?.done && HS.searchKey(curJob.expr || '') === id) { curJob._fresh = HS.noteRun(id, items); }
      if (free) { const Fo = await import('./follow.js'); if (!Fo.isFollowing(free)) Fo.follow(free); hubFollow?.repaint?.(); }
      toast(free ? 'Search saved. Run it again from Saved searches; Evidara also counts new papers on this topic each time you open it.' : 'Search saved. Run it again from Saved searches; records not in this run are marked next time.');
      import('./stats.js').then(S => S.track('feature', 'saved hub search')).catch(() => {});
    }
    paintSaveBtn(); paintSaved();
  }
  const savedStrip = h('div', { class: 'hubsaved' });
  function restore(sv) {
    q.value = sv.free || '';
    picked.clear(); (sv.picked || []).forEach(l => picked.add(l));
    umb.querySelectorAll('button.chip').forEach(b => b.classList.toggle('on', picked.has(b.textContent)));
    mode = sv.mode === 'all' ? 'all' : 'any';
    modeSeg.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 1) === (mode === 'all')));
    if (Array.isArray(sv.srcs) && sv.srcs.length) srcBoxes.forEach(([c]) => { c.checked = sv.srcs.includes(c.value); });
    if (sv.depth) { depth = String(sv.depth); depthSel.value = depth; }
    q.dispatchEvent(new Event('input'));
  }
  function paintSaved() {
    const list = HS.savedAll();
    savedStrip.replaceChildren(...(list.length ? [h('span', { class: 'meta' }, 'Saved searches:'),
      ...list.map(sv => h('span', { class: 'chip hubsaved-item' + (sv.id === skey ? ' on' : '') },
        h('button', { class: 'linkbtn', type: 'button', title: sv.lastRun ? `Last run ${new Date(sv.lastRun).toLocaleDateString('en-GB')}. Run again; records not in that run are marked.` : 'Run this saved search', onclick: () => { restore(sv); gather(); } }, sv.label.length > 48 ? sv.label.slice(0, 47) + '\u2026' : sv.label),
        sv.id === skey && fresh ? h('b', { class: 'newbadge', title: 'Not in the results of your last run of this saved search: newly published, or returned this time by a database that answered differently' }, `${fresh.size.toLocaleString()} not in last run`) : null,
        h('button', { class: 'linkbtn', type: 'button', 'aria-label': 'Remove saved search ' + sv.label, onclick: () => { HS.removeSaved(sv.id); paintSaved(); paintSaveBtn(); } }, '\u00d7')))] : []));
  }
  const srcName = id => A.ALL_SOURCES.find(x => x[0] === id)?.[1] || id;
  const paint = throttle(() => { if (items.length) drawResults(false); }, 600);
  // Render the hub from a background-search job (live or already finished/cached).
  function renderJob(job) {
    curJob = job; items = job.items;
    const srcs = [...job.sources.keys()];
    if (job.done) {
      progress.replaceChildren();
      applyScreen(job);
      if (!selected.size) selected = new Set(items.slice(0, 40).map(x => x.id));
      drawResults(true);
      if (!askFired && params.get('ask') && items.length >= 2) { askFired = true; selected = new Set(items.filter(x => x.abstract).slice(0, 12).map(x => x.id)); drawList(); analyse(); if (aiPanel) { aiPanel.ask(q.value.trim()); ai.scrollIntoView({ behavior: 'smooth' }); } }
    } else {
      progress.replaceChildren(h('span', { class: 'meta' }, 'Searching: '), ...(srcs.length ? srcs : []).map(s => h('span', { class: 'chip sm' + (job.sources.get(s) === '…' ? '' : /^\d/.test(job.sources.get(s)) ? ' ok' : ' warn') }, `${srcName(s)} ${job.sources.get(s)}`)));
      if (items.length) paint(); else results.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Gathering open-access articles from every database… you can keep using Evidara; we’ll tell you when it’s ready.'));
    }
  }
  async function gather() {
    const expr = exprFor();
    if (!expr) { toast('Type a topic or pick at least one umbrella topic'); return; }
    const srcs = srcBoxes.filter(([c]) => c.checked).map(([c]) => c.value);
    import('./history.js').then(H => H.addSearch(q.value.trim() || expr.slice(0, 200), 'hub'));
    import('./stats.js').then(S => S.track('search', q.value.trim() || expr.slice(0, 80))).catch(() => {});
    analysis.replaceChildren(); ai.replaceChildren(); dupBox.replaceChildren(); flowBox.replaceChildren(); selected = new Set(); listLimit = 200;
    skey = HS.searchKey(expr); scr = HS.screen(skey); fresh = null; fNew.querySelector('input').checked = false; paintSaveBtn(); paintSaved();
    const want = depth === 'all' ? Infinity : Number(depth);
    const label = q.value.trim() || expr.replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    lastLabel = label;   // remember the topic of this search, so the combined chapter can name it even if the box is later cleared
    const BG = await import('./bgsearch.js');
    const job = BG.startSearch({ where: 'hub', key: `${expr}|${srcs.join(',')}|${want}`, q: q.value.trim(), label,
      href: `#hub?q=${encodeURIComponent(q.value.trim())}`,
      runner: ({ onSource, onItems }) => A.searchAll(expr, { sources: srcs, want, onSource, onItems }) });
    job.expr = expr;
    if (bgUnsub) bgUnsub();
    bgUnsub = BG.subscribe(job.id, j => renderJob(j));
  }
  const fDesign = h('select', { 'aria-label': 'Study design' }), fYear = h('select', { 'aria-label': 'From year' }), fPre = h('label', { class: 'row tiny' }, h('input', { type: 'checkbox' }), ' Hide preprints'),
    fBare = h('label', { class: 'row tiny', title: 'Records with no abstract are kept on the database\u2019s own match because they can\u2019t be checked against your query' }, h('input', { type: 'checkbox' }), ' Hide records without an abstract');
  [fDesign, fYear, fPre.querySelector('input'), fBare.querySelector('input')].forEach(el => el.addEventListener('change', () => { listLimit = 200; drawList(); }));
  const listBox = h('div', { class: 'hublist' });
  let listLimit = 200;   // rows drawn at once; "Show more" adds 200 (deep pulls can return 50,000+)
  const cmpBox = h('div', {});
  const flowBox = h('div', {});
  // PRISMA 2020-style search record, from this search's own counts (hubflow.js).
  async function searchRecord() {
    if (!curJob || !items.length) { toast('Gather articles first'); return; }
    if (!curJob.done) toast('Some databases are still answering; the record shows the counts so far');
    flowBox.replaceChildren(h('div', { class: 'card' }, h('span', { class: 'spinner' }), ' Building the search record…'));
    flowBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const rows = [...curJob.sources.entries()].map(([id, v]) => ({ name: srcName(id), ok: /^\d+$/.test(v), count: /^\d+$/.test(v) ? +v : 0, status: /^\d+$/.test(v) ? 'searched' : (v === '…' ? 'still searching' : v) }))
      .sort((a, b) => b.ok - a.ok || b.count - a.count);
    const vis = visible(); const visIds = new Set(vis.map(x => x.id));
    const filters = [fNew.querySelector('input').checked && 'only records not in the previous run of this saved search', fDesign.value && `design: ${fDesign.value}`, fYear.value && `published ${fYear.value} or later`, fPre.querySelector('input').checked && 'preprints hidden', fBare.querySelector('input').checked && 'records without an abstract hidden'].filter(Boolean);
    const fl = items.flow || {};
    const F = { expr: exprFor(), date: new Date(curJob.startedAt || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
      depthLabel: depth === 'all' ? 'all available' : Number(depth).toLocaleString('en-GB'), rows, dbOk: rows.filter(r => r.ok).length,
      retrieved: rows.reduce((t, r) => t + r.count, 0), merged: fl.merged ?? null, offTopic: fl.offTopic ?? null, unique: items.length,
      bare: items.filter(x => x.unchecked).length, visible: vis.length, selVisible: [...selected].filter(id => visIds.has(id)).length, selected: selected.size, filters };
    const dc = dupCounts(); F.split = dc.split; F.dupSimilar = dc.similar; F.dupChecked = dc.checked;
    const exVis = vis.filter(x => exOf(x.id));
    F.excluded = exVis.length;
    F.exReasons = count(exVis, x => HS.reasonName(exOf(x.id)));
    F.decisions = items.filter(x => exOf(x.id) || selected.has(x.id)).map(x => ({ id: x.id, title: x.title, year: x.year, doi: x.doi || '', decision: exOf(x.id) ? 'excluded' : 'selected', reason: exOf(x.id) ? HS.reasonName(exOf(x.id)) : '' }));
    flowBox.replaceChildren((await import('./hubflow.js')).flowPanel(F));
    import('./stats.js').then(S => S.track('feature', 'hub search record')).catch(() => {});
    flowBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function compareSel() {
    const sel = items.filter(x => selected.has(x.id));
    if (sel.length < 2) { toast('Select at least 2 studies to compare'); return; }
    if (sel.length > 50) toast('Comparing the first 50 selected; use the filter to focus');
    cmpBox.replaceChildren((await import('./compare.js')).compareTable(sel, { limit: 50 }));
    import('./stats.js').then(S => S.track('feature', 'compared studies')).catch(() => {});
    cmpBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const visible = () => items.filter(x => (!fNew.querySelector('input').checked || !fresh || fresh.has(x.id)) && (!fDesign.value || x.design === fDesign.value) && (!fYear.value || (x.year || '0') >= fYear.value) && !(fPre.querySelector('input').checked && x.preprint) && !(fBare.querySelector('input').checked && x.unchecked));
  // Rebuild a filter <select> WITHOUT losing the user's choice. The results panel re-renders repeatedly while the
  // background search streams in more articles; naively replacing the options reset the dropdown to its first entry
  // every time ("renders back to all"). Here: if the set of values is unchanged we only refresh the counts in the
  // labels and keep the selection; if it changed we rebuild and then restore the previously-selected value when it
  // still exists. Either way the user's filter persists across every re-render.
  function syncSelect(sel, pairs, firstLabel, labelFn) {
    const sig = pairs.map(p => p[0]).join('|');
    const prev = sel.value;
    if (sel.__sig === sig && sel.options.length) {
      const by = new Map(pairs);
      [...sel.options].forEach(o => { if (o.value) o.textContent = labelFn(o.value, by.get(o.value)); });
    } else {
      sel.replaceChildren(h('option', { value: '' }, firstLabel), ...pairs.map(p => h('option', { value: p[0] }, labelFn(p[0], p[1]))));
      sel.__sig = sig;
    }
    sel.value = (prev && [...sel.options].some(o => o.value === prev)) ? prev : '';
  }
  function drawResults(withDirectory = true) {
    if (!items.length) { results.replaceChildren(h('div', { class: 'empty' }, 'Nothing found. Try a broader topic or fewer umbrella topics with "All".')); return; }
    const years = [...new Set(items.map(x => x.year).filter(Boolean))].sort().reverse();
    syncSelect(fDesign, count(items, x => x.design), 'All designs', (d, n) => `${d} (${n ?? 0})`);
    syncSelect(fYear, years.slice(0, 30).map(y => [y]), 'Any year', y => `${y} onwards`);
    results.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, `${items.length.toLocaleString()} unique articles`), h('span', { class: 'meta' }, 'duplicates across databases are merged')),
      h('div', { class: 'row hubfilters' }, fDesign, fYear, fSort, fPre, fBare,
        fresh && fresh.size ? fNew : null,
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { visible().forEach(x => { if (!exOf(x.id)) selected.add(x.id); }); drawList(); } }, 'Select shown'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { selected.clear(); drawList(); } }, 'Clear'),
        h('button', { class: 'btn small', type: 'button', onclick: analyse }, 'Analyse selected'),
        h('button', { class: 'btn small ghost', type: 'button', title: 'Put 2 to 6 selected studies side by side', onclick: compareSel }, 'Compare selected'),
        h('button', { class: 'btn small ghost', type: 'button', title: 'PRISMA-style flow diagram, search log and methods text for this search', onclick: searchRecord }, 'Search record'),
        curJob?.done ? dupBtn : null, saveBtn,
        h('select', { class: 'btn small ghost', 'aria-label': 'Export citations', onchange: async e => { const f = e.target.value; e.target.value = ''; if (!f) return; (await import('./compare.js')).exportCitations(items.filter(x => selected.has(x.id)), f); } },
          h('option', { value: '' }, 'Export citations…'), h('option', { value: 'ris' }, 'RIS (Zotero, Mendeley, EndNote)'), h('option', { value: 'bib' }, 'BibTeX'))),
      flowBox, dupBox, cmpBox, listBox, withDirectory ? directoryPanel(q.value.trim() || exprFor().replace(/[()"]/g, ' ').replace(/\s+/g, ' ').slice(0, 120)) : null);
    paintDupBtn(); paintSaveBtn();
    drawList();
  }
  function drawList() {
    const icSort = /rcr|cites/.test(fSort.value);
    // Records that arrived after the sort was chosen: fetch their iCite data too, then redraw (once; a failure stops it).
    if (icSort && !icBusy && !icFailed && visible().some(x => x.pmid && !('ic' in x))) { loadIcite(visible()).then(() => drawList()); }
    const vis = sorted(visible());
    const shown = Math.min(vis.length, listLimit);
    const exN = vis.filter(x => exOf(x.id)).length;
    const icN = icSort ? vis.filter(x => x.ic).length : 0;
    const headTxt = () => `${selected.size} selected · ${exN ? exN.toLocaleString() + ' excluded · ' : ''}${vis.length.toLocaleString()} found · showing ${shown.toLocaleString()}${icSort ? ` · NIH iCite data for ${icN.toLocaleString()} (records with a PubMed ID); the rest follow` : ''}`;
    listBox.replaceChildren(h('div', { class: 'meta' }, headTxt()), ...vis.slice(0, listLimit).map(x => {
      const ex = exOf(x.id);
      const cb = h('input', { type: 'checkbox', checked: selected.has(x.id), disabled: !!ex, 'aria-label': 'Select article' });
      cb.addEventListener('change', () => { cb.checked ? selected.add(x.id) : selected.delete(x.id); listBox.firstChild.textContent = headTxt(); });
      const exCtl = HS.excludeControl(ex, r => { if (r) { scr.ex[x.id] = r; selected.delete(x.id); } else delete scr.ex[x.id]; HS.saveScreen(skey, scr); drawList(); });
      const link = h('a', { href: articleHref(x) }, x.title);
      return h('div', { class: 'hubitem' + (ex ? ' ex' : '') }, cb, h('div', {}, h('b', {}, link),
        h('div', { class: 'meta' }, [x.authors.slice(0, 3).join(', ') + (x.authors.length > 3 ? ' et al.' : ''), x.journal, x.year].filter(Boolean).join(' · ')),
        h('div', { class: 'chips' }, x.retracted ? h('span', { class: 'chip sm bad', title: 'Retracted: flagged by Europe PMC or OpenAlex. Do not rely on its findings.' }, 'Retracted') : null, fresh?.has(x.id) ? h('span', { class: 'chip sm ok', title: 'Not in the results of your last run of this saved search: newly published, or returned this time by a database that answered differently' }, 'Not in last run') : null, h('span', { class: 'chip sm' }, x.design), icChip(x), x.preprint ? h('span', { class: 'chip sm warn' }, 'preprint') : null, x.unchecked ? h('span', { class: 'chip sm', title: 'This record has no abstract, so it could not be checked against your query; it is shown because the database itself matched it' }, 'No abstract \u00b7 matched by database') : null, ...x.dbs.map(d => h('span', { class: 'chip sm' }, d)), exCtl)));
    }));
    if (vis.length > listLimit) listBox.append(h('div', { class: 'row', style: 'justify-content:center;margin:12px 0' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { listLimit += 200; drawList(); } }, `Show more (${(vis.length - listLimit).toLocaleString()} more)`),
      vis.length - listLimit > 200 ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => { listLimit += 1000; drawList(); } }, '+1,000') : null));
  }
  let level = 'intermediate';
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
    const strong = hierarchy[0][1] + hierarchy[1][1];
    const levelSeg = h('div', { class: 'seg' }, ...[['easy', 'Easy'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']].map(([k, l]) =>
      h('button', { type: 'button', class: k === level ? 'on' : '', onclick: () => { level = k; analyse(); } }, l)));
    const head = h('div', { class: 'rhead' }, h('h3', {}, 'Combined analysis'), h('div', { class: 'row' }, levelSeg, h('button', { class: 'btn small', type: 'button', onclick: () => downloadReport({ topic, sel, tiles, charts, cons, findings, hierarchy }) }, 'Download report')));
    const note = h('p', { class: 'meta' }, 'Built from the selected articles\' titles and abstracts. Counts and quotes come straight from the sources; nothing here is generated by AI. Click a chart to enlarge it.');
    const tilesEl = h('div', { class: 'hubtiles' }, ...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, l))));
    const chartsEl = h('div', { class: 'hubcharts' }, svgEl(charts.years, 'Articles per year'), svgEl(charts.designs, 'Study designs'), svgEl(charts.journals, 'Top journals'), svgEl(charts.dbs, 'Found in databases'));
    let content;
    let chapterHost = null;   // holds the full "combined study chapter" document when the reader builds it
    if (level === 'easy') {
      const topDesign = designs[0] ? designs[0][0].toLowerCase() : 'mixed';
      content = [h('div', { class: 'easysum' },
        h('p', {}, `You selected ${sel.length} articles${years.length ? `, published ${years[0][0]}\u2013${years.at(-1)[0]}` : ''}, from ${journals.length} journals. Most are ${topDesign} studies; ${strong} ${strong === 1 ? 'is a' : 'are'} systematic review${strong === 1 ? '' : 's'} or randomised trial${strong === 1 ? '' : 's'}, the strongest kinds of evidence${pre ? `, and ${pre} ${pre === 1 ? 'is a preprint' : 'are preprints'} not yet peer reviewed` : ''}.`),
        cons.length ? h('p', {}, `The ideas that come up most: ${cons.slice(0, 6).map(c => c[0]).join(', ')}.`) : null,
        h('p', {}, h('b', {}, 'Three findings, in the authors\u2019 words:')),
        h('ol', { class: 'hubfindings' }, ...findings.slice(0, 3).map(f => h('li', {}, `“${f.s}”`, h('div', { class: 'meta' }, h('a', { href: articleHref(f.x) }, f.x.title))))),
        h('p', { class: 'meta' }, 'Want more? Switch to Intermediate for charts and every key finding, or Advanced for a study-by-study breakdown.')), tilesEl];
    } else {
      content = [tilesEl, chartsEl,
        h('h4', {}, 'Strength of the evidence base'),
        h('p', { class: 'meta' }, hierarchy.map(([d, n]) => `${d}: ${n}`).join(' · ') + '. Higher-level designs (reviews and randomised trials) give stronger evidence; preprints are not yet peer reviewed.'),
        h('h4', {}, 'Concepts that run through these articles'),
        h('div', { class: 'chips' }, ...cons.map(([c, n]) => h('span', { class: 'chip' }, `${c} · ${n}`))),
        h('h4', {}, 'Key findings, quoted from each abstract'),
        h('ol', { class: 'hubfindings' }, ...findings.map(f => h('li', {}, h('span', {}, `“${f.s}”`), h('div', { class: 'meta' }, h('a', { href: articleHref(f.x) }, f.x.title), ` \u2014 ${f.x.journal}${f.x.year ? ', ' + f.x.year : ''}`))))];
      if (level === 'advanced') {
        const rows = sel.map(x => { const txt = `${x.title}. ${x.abstract}`; const N = absNumbers(txt); const AP = absAppraisal(txt); const S = absSections(x.abstract);
          return { x, N, AP, S, score: AP.filter(a => a[1]).length }; });
        const order = d => ['Systematic review / meta-analysis', 'Randomised trial', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey'].indexOf(d) === -1 ? 9 : ['Systematic review / meta-analysis', 'Randomised trial', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey'].indexOf(d);
        rows.sort((a, b) => order(a.x.design) - order(b.x.design) || b.score - a.score);
        const matrixYears = [...new Set(sel.map(x => x.year).filter(Boolean))].sort();
        const matrixDesigns = designs.map(d => d[0]);
        content.push(
          h('h4', {}, 'Evidence matrix: design \u00d7 year'),
          h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable matrix' }, h('thead', {}, h('tr', {}, h('th', {}, 'Design'), ...matrixYears.map(y => h('th', {}, y)))),
            h('tbody', {}, ...matrixDesigns.map(d => h('tr', {}, h('th', {}, d), ...matrixYears.map(y => { const n = sel.filter(x => x.design === d && x.year === y).length; return h('td', { class: n ? 'on' : '' }, n || ''); })))))),
          h('h4', {}, 'Study by study (strongest designs first)'),
          h('p', { class: 'meta' }, 'Quality signals are what each abstract mentions (randomised, blinded, control, registered, sample of 100+, follow-up, effect size, limitations). Click a title for the full single-study analysis.'),
          ...rows.map(({ x, N, AP, S, score }) => h('details', { class: 'studycard' },
            h('summary', {}, h('b', {}, x.title), h('span', { class: 'meta' }, ` \u2014 ${x.design} · ${x.year || ''} · ${score}/${AP.length} quality signals${N.sample[0] ? ' · ' + N.sample[0] : ''}`)),
            h('p', { class: 'meta' }, LEVEL_NOTE[x.design] || ''),
            S.aim[0] ? h('p', {}, h('b', {}, 'Aim: '), S.aim[0]) : null,
            S.methods[0] ? h('p', {}, h('b', {}, 'Methods: '), S.methods.slice(0, 2).join(' ')) : null,
            (S.results[0] || keyFinding(x)) ? h('p', {}, h('b', {}, 'Results: '), (S.results.length ? S.results.slice(0, 3).join(' ') : keyFinding(x))) : null,
            S.conclusion[0] ? h('p', {}, h('b', {}, 'Conclusion: '), S.conclusion[0]) : null,
            h('div', { class: 'chips' }, ...[...N.sample, ...N.effects, ...N.ci, ...N.pvalues].slice(0, 8).map(v => h('span', { class: 'chip sm' }, v))),
            h('ul', { class: 'checklist inline' }, ...AP.map(([k, v]) => h('li', { class: v ? 'yes' : 'no' }, `${v ? '\u2713' : '\u2013'} ${k}`))),
            h('a', { class: 'btn small ghost', href: articleHref(x) }, 'Open the full analysis of this study'))));
      }
    }
    if (level !== 'easy') {
      // Classify each selected study by intervention and outcome, from words in its title + abstract (transparent, no AI).
      const INTERV = [['Exercise / strength', /\b(exercise|training|strengthen|resistance|eccentric|plyometric|stretch|conditioning|rehabilitation|physiotherap|physical therapy)/i], ['Surgery', /\b(surg|operat|arthroscop|reconstruction|repair|graft|implant)/i], ['Drug / pharmacolog', /\b(drug|dose|medication|pharmacolog|anti-inflammatory|nsaid|cortico|injection|analgesi|placebo-controlled)/i], ['Manual / physical therapy', /\b(manual therapy|manipulation|mobilis|massage|dry needling|taping|orthos|brace)/i], ['Device / technology', /\b(device|ultrasound|laser|stimulation|wearable|sensor|robotic|cryotherapy|shockwave)/i], ['Education / behaviour', /\b(education|advice|counsel|behaviou?r|lifestyle|self-manage|psycholog)/i], ['Nutrition / supplement', /\b(nutrition|diet|supplement|protein|vitamin|omega)/i]];
      const OUTCOME = [['Pain', /\bpain|vas\b|analges/i], ['Function / disability', /\bfunction|disabilit|activities of daily|rom\b|range of motion|mobility/i], ['Strength / performance', /\bstrength|power|performance|sprint|jump|endurance|velocity/i], ['Injury / recurrence', /\binjur|re-?injur|recurrence|relapse/i], ['Return to sport/work', /\breturn to (sport|play|work|activity)/i], ['Quality of life', /\bquality of life|qol\b|wellbeing|satisfaction/i], ['Adverse events / safety', /\badverse|safety|complication|side effect|mortality/i], ['Recovery / healing', /\brecover|healing|time to/i]];
      const classify = (map) => { const c = new Map(); for (const x of sel) { const t = `${x.title}. ${x.abstract || ''}`; for (const [label, re] of map) if (re.test(t)) c.set(label, (c.get(label) || 0) + 1); } return [...c.entries()].sort((a, b) => b[1] - a[1]); };
      const interv = classify(INTERV), outc = classify(OUTCOME);
      // intervention x outcome grid: how many selected studies mention both
      const gridInt = interv.slice(0, 6).map(i => i[0]), gridOut = outc.slice(0, 6).map(o => o[0]);
      const both = (iLabel, oLabel) => { const ire = INTERV.find(m => m[0] === iLabel)[1], ore = OUTCOME.find(m => m[0] === oLabel)[1]; return sel.filter(x => { const t = `${x.title}. ${x.abstract || ''}`; return ire.test(t) && ore.test(t); }).length; };
      const mx = Math.max(1, ...gridInt.flatMap(i => gridOut.map(o => both(i, o))));
      const ioSection = h('div', { class: 'io-sec' },
        h('h4', {}, 'What was studied: interventions & outcomes'),
        h('p', { class: 'meta' }, 'Each study is tagged by the interventions and outcomes named in its title and abstract. A study can carry several tags; counts are of studies, not studies-each-once.'),
        h('div', { class: 'hubcharts' }, interv.length ? svgEl(barsH(interv, { title: 'Interventions' }), 'Interventions') : null, outc.length ? svgEl(barsH(outc, { title: 'Outcomes' }), 'Outcomes') : null),
        gridInt.length && gridOut.length ? h('div', {}, h('h4', {}, 'Intervention × outcome'), h('p', { class: 'meta' }, 'Studies linking each intervention to each outcome. Empty cells are gaps worth exploring.'),
          h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable matrix io-grid' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Intervention ↓ · Outcome →'), ...gridOut.map(o => h('th', {}, h('span', {}, o))))),
            h('tbody', {}, ...gridInt.map(i => h('tr', {}, h('th', {}, i), ...gridOut.map(o => { const n = both(i, o); return h('td', { class: n ? '' : 'zero', style: n ? `background:rgba(255,106,61,${0.15 + 0.85 * n / mx})` : '' }, n || '0'); }))))))) : null);
      content.push(ioSection);

      // ---- Statistical analysis of the selected studies (descriptives, percentiles, completeness, CV, radar) ----
      const parseN = x => { const m = (absNumbers(`${x.title}. ${x.abstract || ''}`).sample || []).join(' ').match(/\b(\d[\d,]{1,6})\b/); return m ? +m[1].replace(/,/g, '') : null; };
      const samples = sel.map(parseN).filter(n => n && n >= 3 && n <= 5e6);
      const yrs = sel.map(x => +x.year).filter(Boolean);
      const stat = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const sum = a.reduce((x, y) => x + y, 0); const mean = sum / a.length; const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; const sd = Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / a.length); return { n: a.length, mean, med, min: s[0], max: s.at(-1), sd, cv: mean ? (sd / mean) * 100 : 0 }; };
      const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };
      const sS = stat(samples), fmt = n => n == null ? '–' : (n >= 1000 ? Math.round(n).toLocaleString() : (Math.round(n * 10) / 10));
      const withAbs2 = sel.filter(x => x.abstract).length, withDoi = sel.filter(x => x.doi).length, withYear = yrs.length, withN = samples.length;
      const rctShare = (designs.find(d => /randomi/i.test(d[0]))?.[1] || 0) / sel.length, revShare = (designs.find(d => /review|meta/i.test(d[0]))?.[1] || 0) / sel.length;
      const recentShare = sel.filter(x => +x.year >= new Date().getFullYear() - 5).length / sel.length;
      const statTable = (title, s, unit = '') => s ? h('tr', {}, h('th', {}, title), h('td', {}, String(s.n)), h('td', {}, fmt(s.mean) + unit), h('td', {}, fmt(s.med) + unit), h('td', {}, fmt(s.min) + '–' + fmt(s.max)), h('td', {}, fmt(s.sd)), h('td', {}, Math.round(s.cv) + '%')) : null;
      // radar: 5 dimensions of the evidence base, each 0–1
      const radar = [['Volume', Math.min(1, Math.log10(sel.length + 1) / 2)], ['RCTs', rctShare], ['Reviews', revShare], ['Recency', recentShare], ['Reporting n', withN / sel.length]];
      const RW = 300, RC = 150, RR = 110;
      const pt = (i, r) => { const a = (i / radar.length) * Math.PI * 2 - Math.PI / 2; return `${(RC + r * RR * Math.cos(a)).toFixed(1)},${(RC + r * RR * Math.sin(a)).toFixed(1)}`; };
      let radarSvg = `<svg viewBox="0 0 ${RW} ${RW}" width="100%" style="max-width:320px">`;
      for (const g of [0.25, 0.5, 0.75, 1]) radarSvg += `<polygon points="${radar.map((_, i) => pt(i, g)).join(' ')}" fill="none" stroke="rgba(127,127,127,.3)"/>`;
      radar.forEach((d, i) => { radarSvg += `<line x1="${RC}" y1="${RC}" x2="${pt(i, 1).split(',')[0]}" y2="${pt(i, 1).split(',')[1]}" stroke="rgba(127,127,127,.3)"/>`; const [lx, ly] = pt(i, 1.18).split(','); radarSvg += `<text x="${lx}" y="${ly}" font-size="11" fill="currentColor" text-anchor="middle">${d[0]}</text>`; });
      radarSvg += `<polygon points="${radar.map((d, i) => pt(i, Math.max(0.02, d[1]))).join(' ')}" fill="rgba(255,106,61,.35)" stroke="#ff6a3d" stroke-width="2"/></svg>`;
      content.push(h('div', { class: 'stats-sec' },
        h('h4', {}, 'Statistical analysis of these studies'),
        h('p', { class: 'meta' }, 'Descriptive statistics computed from the selected studies’ own metadata and the numbers reported in their abstracts. Sample sizes are read from abstract text, so they cover only the studies that state one.'),
        h('div', { class: 'statgrid' },
          h('div', {}, h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Measure'), h('th', {}, 'k'), h('th', {}, 'Mean'), h('th', {}, 'Median'), h('th', {}, 'Range'), h('th', {}, 'SD'), h('th', {}, 'CV'))),
            h('tbody', {}, statTable('Sample size (n)', sS), yrs.length ? statTable('Year', stat(yrs)) : null))),
            sS ? h('p', { class: 'meta' }, `Sample size percentiles: 25th ${fmt(pct(samples, 25))} · 50th ${fmt(pct(samples, 50))} · 75th ${fmt(pct(samples, 75))} · 90th ${fmt(pct(samples, 90))}. Coefficient of variation ${Math.round(sS.cv)}% shows how spread out the sizes are.`) : h('p', { class: 'meta' }, 'No sample sizes were stated in these abstracts.'),
            h('h4', {}, 'Data completeness'),
            h('div', { class: 'chips' }, ...[['abstract', withAbs2], ['DOI', withDoi], ['year', withYear], ['sample size', withN]].map(([k, v]) => h('span', { class: 'chip sm' + (v === sel.length ? ' ok' : v === 0 ? ' warn' : '') }, `${k}: ${Math.round(v / sel.length * 100)}%`)))),
          h('div', { class: 'radar-box' }, h('div', { class: 'meta' }, 'Evidence-base profile'), (() => { const d = h('div', { class: 'hubchart' }); d.innerHTML = radarSvg; return d; })(),
            h('p', { class: 'meta' }, 'Each axis 0–1: study count, share randomised, share reviews, share from the last 5 years, share reporting a sample size.')))));
      // Advanced-only: the deep synthesis layer (executive summary, strengths, limitations, gaps, research ideas, a
      // fresh angle, what's distinctive, open-access figures, references, and a learning layer). Deterministic — AI only
      // speaks in the discussion box below. Pushed here so it can reuse the intervention/outcome tags and grid above.
      if (level === 'advanced') {
        chapterHost = h('div', { class: 'chapterhost' });
        const chapCtx = { sel, designs, years, journals, dbs, cons, findings, strong, hierarchy, interv, outc, gridInt, gridOut, both, topic, charts, tiles, qValue: q.value.trim() || lastLabel, intervMap: INTERV, outcMap: OUTCOME };
        let chapEl = null;   // the built chapter element, cached so exports reuse it instead of rebuilding
        // Build the chapter if it is not already on screen, then optionally run an export ('pdf' | 'word'). Exports
        // call it too, so the reader can go straight from Advanced to a PDF or Word file without a separate "build"
        // step — the chapter renders (fetching its open-access figures) and the file is produced when it is ready.
        const buildChapter = async (action) => {
          if (!chapEl || !chapterHost.contains(chapEl)) {
            chapterHost.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Composing the combined study chapter… (fetching figures — this can take a few seconds)'));
            try {
              const { studyChapter } = await import('./hubchapter.js');
              // Let the chapter fill the whole window: the hub section is capped at 1400px and centred, which leaves a
              // wide empty band on large screens. While a chapter is open, lift that cap on the hub section so the
              // document fits the viewport; restore it on close.
              const hubSection = analysis.closest('.section.hub');
              chapCtx.onClose = () => { if (hubSection) hubSection.classList.remove('ch-open'); chapterHost.replaceChildren(); chapEl = null; analysis.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
              chapEl = studyChapter(chapCtx);
              if (hubSection) hubSection.classList.add('ch-open');
              chapterHost.replaceChildren(chapEl);
              import('./stats.js').then(S => S.track('feature', 'combined study chapter')).catch(() => {});
            } catch (e) { chapterHost.replaceChildren(h('p', { class: 'warn' }, 'Could not build the chapter: ' + e.message)); chapEl = null; return; }
          }
          chapterHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
          try {
            if (action === 'pdf' && chapEl.exportPDF) await chapEl.exportPDF();
            else if (action === 'word' && chapEl.exportWord) await chapEl.exportWord();
            else if (action === 'library' && chapEl.saveToLibrary) await chapEl.saveToLibrary();
          } catch (e) { toast('Could not export: ' + e.message); }
        };
        // A button that shows a busy label while it builds/exports, so a slow figure fetch is visible, not silent.
        const busyBtn = (label, busyLabel, cls, action) => { const b = h('button', { class: cls, type: 'button', onclick: async () => { if (b.disabled) return; const old = b.textContent; b.disabled = true; b.textContent = busyLabel; try { await buildChapter(action); } finally { b.textContent = old; b.disabled = false; } } }, label); return b; };
        content.push(...advancedSynthesis({ ...chapCtx, onChapter: buildChapter }));
        // The Advanced extras (deep synthesis + the combined study chapter) render far below the shared
        // Intermediate content, so switching to Advanced looked like "nothing changed". Put a prominent banner at
        // the very TOP of the analysis — announcing what Advanced adds, with the chapter + export buttons right
        // there (PDF and Word are produced straight from here), so they are visible the moment Advanced is selected.
        content.unshift(h('div', { class: 'adv-top' },
          h('div', { class: 'adv-top-txt' },
            h('b', {}, 'Advanced view'),
            h('span', {}, ' adds a deep synthesis layer below — executive summary, strengths & limitations, evidence gaps, research ideas, a fresh angle, open-access figures and a learning layer — plus a full, chaptered combined study you can read, save as a PDF or download as a Word document.')),
          h('div', { class: 'adv-top-actions' },
            busyBtn('Build the combined study chapter', 'Composing…', 'btn', null),
            busyBtn('Save as PDF', 'Preparing PDF…', 'btn', 'pdf'),
            busyBtn('Download as Word', 'Preparing Word…', 'btn', 'word'),
            busyBtn('Save to My Library', 'Saving…', 'btn', 'library'),
            h('button', { class: 'btn ghost', type: 'button', onclick: () => { const t = analysis.querySelector('.adv-banner, .adv-synth'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 'Jump to the deep synthesis ↓'))));
      }
    }
    let workbench = null;
    if (level !== 'easy') {
      workbench = h('details', { class: 'card hub-workbench' }, h('summary', {}, h('b', {}, 'Full statistical workbench'), h('span', { class: 'meta' }, ' — each study’s reported effect, a pooled meta-analysis, and the spread of sample sizes and p-values, all editable')));
      let built = false;
      workbench.addEventListener('toggle', async () => { if (workbench.open && !built) { built = true; const slot = h('div', { class: 'meta' }, 'Building the workbench…'); workbench.append(slot); try { const { combinedLab } = await import('./statlab.js'); slot.replaceWith(combinedLab(sel)); } catch (e) { slot.textContent = 'Could not build the workbench: ' + e.message; } } });
    }
    analysis.replaceChildren(...[h('div', { class: 'card' }, head, note, ...content), workbench, chapterHost].filter(Boolean));
    drawAI(sel);
    analysis.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Credit a real research-hub analysis (once per topic).
    { const topicKey = (q.value.trim() || topic).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 120); if (topicKey) import('./credits.js').then(C => C.awardCredit('research', 'hub:' + topicKey, { topic: q.value.trim() || 'selected studies', studies: sel.length })).catch(() => {}); }
  }
  function drawAI(sel) {
    const srcs = sel.filter(x => x.abstract).slice(0, 12).map(x => ({ ...x, text: x.abstract.slice(0, 1800) }));
    const topic = (q.value.trim() || 'the selected studies').slice(0, 80);
    aiPanel = talkPanel({ mode: 'review', sources: srcs, key: srcs.map(x => x.id).join('|').slice(0, 300), level, postable: true,
      title: 'Discuss these studies with Evidara AI',
      intro: `A systematic-review style conversation over the ${srcs.length} selected studies that have abstracts. It cites them as [1], [2]. Ask, challenge, compare, then post your synthesis or idea to Evidara for others to discuss. For professionals; not advice for an individual.`,
      starters: [`Summarise what these studies show about ${topic}, like a systematic review`, 'Critique the methods: which studies are strongest and weakest, and why?', 'What are the main limitations and risks of bias?', 'Where are the gaps in this evidence?', 'Build a testable research idea from these gaps (population, intervention, comparison, outcome, design)'] });
    ai.replaceChildren(aiPanel, srcs.length ? h('details', { class: 'card' }, h('summary', {}, `The ${srcs.length} studies in this discussion`), h('ol', {}, ...srcs.map(x => h('li', {}, h('a', { href: articleHref(x) }, x.title))))) : null);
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
  const histDl = (await import('./history.js')).attachSuggestions(q, 'hub');
  const hubFollow = (await import('./follow.js')).followButton(() => q.value.trim());
  q.addEventListener('input', () => hubFollow.repaint());
  // AND / OR / NOT helper: buttons insert an operator at the cursor; the line under shows how the search is read.
  const boolRead = h('span', { class: 'bq-read' });
  const paintBool = () => {
    const v = q.value.trim();
    if (v && BQ.hasOperators(v)) boolRead.replaceChildren(h('span', { class: 'bq-lab' }, 'Reads as'), h('code', {}, BQ.explain(v)),
      BQ.usesNor(v) ? h('span', { class: 'bq-note' }, 'NOR is read as NOT: leave those out') : null);
    else boolRead.replaceChildren(h('span', { class: 'bq-tip' }, 'Combine words with AND, OR, NOT, brackets and "quoted phrases", e.g. hamstring AND (sprint OR football) NOT surgery'));
    // Plain searches: show how each concept was matched to MeSH, with the synonyms that will also be found.
    clearTimeout(meshT); const my = ++meshSeq;
    if (v && !BQ.hasOperators(v) && v.split(/\s+/).length >= 2) meshT = setTimeout(async () => {
      try { const M = await import('./meshq.js'); const x = await M.expand(v); if (my !== meshSeq || !x) return;
        boolRead.replaceChildren(h('span', { class: 'bq-lab' }, 'Matched as'), h('code', {}, x.explain()), h('span', { class: 'bq-note' }, 'Each concept must appear (in any of its MeSH forms); extra words rank results higher.'));
      } catch { /* MeSH unreachable: plain matching */ }
    }, 700);
  };
  let meshT = 0, meshSeq = 0;
  const insertOp = op => {
    const a = q.selectionStart ?? q.value.length, b = q.selectionEnd ?? a, sel = q.value.slice(a, b);
    const ins = op === '()' ? `(${sel})` : op === '""' ? `"${sel}"` : ` ${op} `;
    const before = q.value.slice(0, a), after = q.value.slice(b);
    q.value = (before + ins + after).replace(/\s{2,}/g, ' ');
    const caret = (before + ins).replace(/\s{2,}/g, ' ').length - (op === '()' || op === '""' ? (sel ? 0 : 1) : 0);
    q.focus(); q.setSelectionRange(caret, caret); paintBool(); hubFollow.repaint();
  };
  const boolBar = h('div', { class: 'bq-bar', role: 'group', 'aria-label': 'Search operators' },
    ...[['AND', 'Both words must appear'], ['OR', 'Either word'], ['NOT', 'Leave out results with this word'], ['()', 'Group words in brackets'], ['""', 'Exact phrase']]
      .map(([op, t]) => h('button', { type: 'button', class: 'bq-op', title: t, onmousedown: e => e.preventDefault(), onclick: () => insertOp(op) }, op === '()' ? '( )' : op === '""' ? '" "' : op)),
    boolRead);
  q.addEventListener('input', paintBool); paintBool();
  view.replaceChildren(h('section', { class: 'section wide hub' },
    h('div', { class: 'kicker' }, 'Research hub'), h('h2', {}, 'Gather, select, analyse, understand'),
    h('p', { class: 'sub' }, 'Search every open database at once, pick the articles that matter, and read them together: charts, study designs, concepts, quoted findings and a downloadable report. Ask Evidara AI questions answered only from the articles you chose.'),
    h('a', { class: 'hub-pile', href: '#pile', title: 'Follow the words in the search box as an evidence pile', onclick: e => { const v = q.value.trim(); if (v) { e.preventDefault(); location.hash = '#pile?new=1&q=' + encodeURIComponent(v); } } }, 'Evidence pile: follow this search over time, with trends, changes and gaps \u2192'),
    h('div', { class: 'card' }, h('div', { class: 'searchrow' }, q, histDl, h('button', { class: 'searchbtn', type: 'button', 'aria-label': 'Gather', onclick: gather }, '→'), hubFollow), boolBar,
      h('div', { class: 'row', style: 'margin:8px 0' }, h('span', { class: 'meta' }, 'Combine picked topics:'), modeSeg),
      umb, savedStrip,
      h('details', { class: 'hubsrc' }, h('summary', {}, 'Databases to search'), h('div', { class: 'chips' }, ...srcBoxes.map(b => b[1]))),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: gather }, 'Gather articles'),
        h('span', { class: 'meta' }, 'Depth:'), depthSel,
        h('span', { class: 'meta tiny' }, 'Minimum 1,000 records per database. 20,000 / 50,000 / “All available” page each database deeply (the sports-physio, physio, Europe PMC and OpenAlex sources go past 10,000) and run in the background — it can take several minutes; each database keeps what it gathered even if it runs out of time. Europe PMC has no daily limit. OpenAlex-based sources (including the sports-physio and physio journals) run on Evidara’s OpenAlex key with a shared daily deep-pull allowance, then continue on your own free allowance, so a very large pull late in the day may stop early there.'), progress)),
    (await import('./webexplore.js')).webExploreSection(),
    // Before the first search: the four stages the page promises. Hidden by CSS once results arrive.
    h('ol', { class: 'hubflow', 'aria-label': 'How the Research hub works' },
      ...[['search', 'Gather', 'Every open database you tick is searched at once, and duplicates are merged.'],
        ['check', 'Select', 'Tick the articles that matter for your question. Only those go forward.'],
        ['chart', 'Analyse', 'Charts, study designs, concepts and quoted findings across the articles you picked.'],
        ['book', 'Understand', 'Ask Evidara AI, answered only from your articles, and download the report.']]
        .map(([ic, t, d], i) => h('li', { class: 'hubflow-step', style: `--i:${i}` }, h('span', { class: 'hubflow-ico' }, icon(ic, 20)), h('span', { class: 'hubflow-n' }, String(i + 1).padStart(2, '0')), h('b', {}, t), h('span', { class: 'meta' }, d)))),
    results, analysis, ai));
  // When the hub view is navigated away, stop watching the job (it keeps running in the background and will pop up
  // when done); re-subscribe automatically if the hub is reopened.
  const mo = new MutationObserver(() => { if (!document.body.contains(results)) { if (bgUnsub) { bgUnsub(); bgUnsub = null; } mo.disconnect(); } });
  mo.observe(document.getElementById('view') || document.body, { childList: true, subtree: true });
  paintSaved();
  const sv0 = params.get('saved') && HS.getSaved(params.get('saved'));
  if (sv0) { restore(sv0); gather(); } else if (params.get('q')) gather();
}
