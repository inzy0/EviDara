// MATRIX focus — one condition (or parameter) at the centre, everything around it connected, layer by layer:
// L1 snapshot → L2 connections → L3 research volume, study types and trend → L4 evidence by question (burden, causes,
// diagnosis, treatment, prevention, prognosis, mechanisms) → L5 treatments and drug pipeline → L6 trials → L7 genes
// → L8 strength, gaps and limits. Sources are called live from the browser: Europe PMC (counts + studies),
// ClinicalTrials.gov v2, Open Targets Platform, MeSH 2026, and Evidara's own community and research sweep.
// Counts are cached for 12 hours per node; the other tiles fetch fresh every time the node is opened.
import { h, store, toast } from './util.js';
import { searchArticles, keyOf } from './api.js';

const EP = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?';
const CTG = 'https://clinicaltrials.gov/api/v2/studies?';
const OT = 'https://api.platform.opentargets.org/api/v4/graphql';
const FROM = 2016, NOW_Y = new Date().getFullYear();
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = v => v == null ? '—' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : v.toLocaleString();
const pct = v => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%';
const today = () => new Date().toISOString().slice(0, 10);

// A small queue so a node's ~40 count requests do not hit Europe PMC all at once.
let running = 0; const waiting = [];
const slot = () => new Promise(r => { if (running < 6) { running++; r(); } else waiting.push(r); });
const free = () => { const n = waiting.shift(); n ? n() : running--; };
async function epCount(q) {
  await slot();
  try { for (let k = 0; k < 3; k++) { try { const r = await fetch(EP + new URLSearchParams({ query: q, format: 'json', pageSize: '1', resultType: 'idlist' })); if (r.ok) return (await r.json()).hitCount; } catch {} await new Promise(r => setTimeout(r, 900 * (k + 1))); } return null; }
  finally { free(); }
}
const ot = (query, variables) => fetch(OT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) }).then(r => r.ok ? r.json() : Promise.reject(new Error('Open Targets ' + r.status))).then(j => { if (j.errors) throw new Error(j.errors[0].message); return j.data; });

// Europe PMC expression for "papers about this node".
// Counts: the MeSH heading OR the name in the title (tuberculosis since 2016: 65.6k by heading, 56.8k by title, 76.3k
// either). Study lists: the name must be in the
// title, because a heading search also returns loosely indexed papers (an eye-imaging review under "Tuberculosis").
// Every clause in its own brackets: Europe PMC misreads (KW:"x" OR TITLE:"x") without them (457k hits instead of 68k).
// KW: holds MeSH headings + author keywords and matches any containing the words, so it is broader than one heading
// (Obesity also takes Pediatric Obesity). Europe PMC has no exact-heading search; its MESH: field finds few papers
// (tuberculosis since 2016: 12.9k by MESH:, 65.6k by KW:, 24.6k with the exact heading on PubMed).
const tClauses = n => (n.terms?.length ? n.terms : [n.label.replace(/\(.*?\)/g, '').trim()]).slice(0, 4).map(t => `(TITLE:"${t.replace(/"/g, '')}")`);
// Lens anchors (e.g. "osteoarthritis" for every Osteoarthritis-lens point) keep generic labels like "Age" on topic.
const anchorQ = n => { const a = [].concat(n.anchor || []); return a.length ? ' AND (' + a.map(x => `(${n.anchorField || 'TITLE_ABS'}:"${String(x).replace(/"/g, '')}")`).join(' OR ') + ')' : ''; };
const titleQ = n => '(' + tClauses(n).join(' OR ') + ')' + anchorQ(n);
// KW: matches any heading or keyword containing the words, and drops stopwords (KW:"Hemophilia A" = KW:"Hemophilia"),
// so headings with a standalone "A" count by title only.
const baseQ = n => n.mesh && !/(^|[\s,])A($|[\s,])/.test(n.mesh) ? '(' + [`(KW:"${n.mesh.replace(/"/g, '')}")`, ...tClauses(n)].join(' OR ') + ')' : '(' + titleQ(n) + ')';
const dates = (a = `${FROM}-01-01`, b = today()) => ` AND FIRST_PDATE:[${a} TO ${b}]`;
const IN = ' AND AFF:"India"';
const TYPES = [['Systematic reviews', 'PUB_TYPE:"systematic review"'], ['Meta-analyses', 'PUB_TYPE:"meta-analysis"'], ['Randomised trials', 'PUB_TYPE:"randomized controlled trial"'], ['All clinical trials', 'PUB_TYPE:"clinical trial"'],
  ['Observational studies', 'PUB_TYPE:"observational study"'], ['Guidelines', '(PUB_TYPE:"practice guideline" OR PUB_TYPE:"guideline")'], ['Case reports', 'PUB_TYPE:"case reports"'], ['Reviews (any)', 'PUB_TYPE:"review"']];
// Superficial → deepest: the questions a reader asks, in order.
const ANGLES = [
  ['Overview', 'reviews', '', 'R'],
  ['Burden', 'how many, where, who', 'TITLE:(prevalence OR incidence OR burden OR epidemiology OR epidemiological OR mortality OR trends)', 'R'],
  ['Causes & risk', 'what drives it', 'TITLE:(risk OR "risk factors" OR aetiology OR etiology OR causes OR determinants OR association)', 'R'],
  ['Diagnosis', 'how it is found', 'TITLE:(diagnosis OR diagnostic OR screening OR detection OR accuracy OR test OR testing)', 'R'],
  ['Treatment', 'what works', 'TITLE:(treatment OR therapy OR therapies OR management OR drug OR drugs OR intervention OR interventions OR surgery OR surgical)', 'T'],
  ['Prevention', 'stopping it early', 'TITLE:(prevention OR preventive OR prevent OR vaccine OR vaccines OR vaccination OR prophylaxis OR control)', 'T'],
  ['Prognosis', 'what happens next', 'TITLE:(prognosis OR prognostic OR outcome OR outcomes OR survival OR recurrence OR "quality of life")', 'R'],
  ['Mechanisms', 'deepest: biology', 'TITLE:(mechanism OR mechanisms OR pathogenesis OR pathophysiology OR molecular OR genetic OR genetics OR genomic OR immune)', 'V'],
];
const DESIGN = { R: ' AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"review")', T: ' AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")', V: ' AND PUB_TYPE:"review"' };
const STAGE = { APPROVAL: 'Approved', PHASE_4: 'Phase 4', PHASE_3: 'Phase 3', PHASE_2: 'Phase 2', PHASE_1: 'Phase 1', EARLY_PHASE_1: 'Early phase 1' };
const STAGE_ORD = Object.keys(STAGE);

// ---------------------------------------------------------------------------------------------- layout manager
// Tiles (children with data-k) can be reordered by drag or ↑↓, resized wide/narrow, hidden, shuffled, reset, or the
// whole board switched off. Saved per board in localStorage.
export function arrange(grid, key, label = 'Layout') {
  const tiles = () => [...grid.children].filter(t => t.dataset.k);
  const def = tiles().map(t => [t.dataset.k, t.classList.contains('mx-wide')]);
  let st = store.get(key, null) || {};
  const save = () => store.set(key, st);
  const bar = h('div', { class: 'mx-arr', role: 'toolbar', 'aria-label': label + ' controls' });
  const bEdit = h('button', { type: 'button', class: 'mx-b', 'aria-pressed': 'false', onclick: () => setEdit(!grid.classList.contains('mx-edit')) }, '✎ Edit');
  const bShuf = h('button', { type: 'button', class: 'mx-b', title: 'Shuffle the order', onclick: () => { const k = tiles().map(t => t.dataset.k); for (let i = k.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [k[i], k[j]] = [k[j], k[i]]; } st.order = k; save(); apply(true); } }, '⤨ Shuffle');
  const bReset = h('button', { type: 'button', class: 'mx-b', onclick: () => { st = {}; store.set(key, null); apply(true); toast(label + ' reset'); } }, '↺ Reset');
  const bOff = h('button', { type: 'button', class: 'mx-b', 'aria-pressed': 'true', onclick: () => { st.off = !st.off; save(); apply(); } }, 'On');
  const hiddenNote = h('span', { class: 'mx-dim' });
  bar.append(h('label', {}, label), bEdit, bShuf, bReset, bOff, hiddenNote);
  function setEdit(on) { grid.classList.toggle('mx-edit', on); bEdit.setAttribute('aria-pressed', String(on)); bEdit.textContent = on ? '✓ Done' : '✎ Edit'; apply(); }
  function ctl(t) {
    const k = t.dataset.k, move = d => { const ks = tiles().map(x => x.dataset.k), i = ks.indexOf(k), j = i + d; if (j < 0 || j >= ks.length) return; [ks[i], ks[j]] = [ks[j], ks[i]]; st.order = ks; save(); apply(true); };
    return h('div', { class: 'mx-ctl' },
      h('span', { class: 'mx-grip', title: 'Drag to move' }, '⠿'),
      h('button', { type: 'button', class: 'mx-b', 'aria-label': 'Move earlier', onclick: () => move(-1) }, '↑'),
      h('button', { type: 'button', class: 'mx-b', 'aria-label': 'Move later', onclick: () => move(1) }, '↓'),
      h('button', { type: 'button', class: 'mx-b', title: 'Wide / narrow', onclick: () => { st.wide = { ...(st.wide || {}), [k]: !t.classList.contains('mx-wide') }; save(); apply(true); } }, '⤢'),
      h('button', { type: 'button', class: 'mx-b', onclick: () => { const hs = new Set(st.hidden || []); hs.has(k) ? hs.delete(k) : hs.add(k); st.hidden = [...hs]; save(); apply(); } }, (st.hidden || []).includes(k) ? 'Show' : 'Hide'));
  }
  let drag = null;
  grid.addEventListener('dragstart', e => { const t = e.target.closest?.('[data-k]'); if (!t || !grid.classList.contains('mx-edit')) return; drag = t; t.classList.add('mx-dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.dataset.k); });
  grid.addEventListener('dragover', e => { if (!drag) return; e.preventDefault(); const t = e.target.closest('[data-k]'); if (!t || t === drag) return; const r = t.getBoundingClientRect(), after = (e.clientY - r.top) / r.height > 0.5 || (e.clientX - r.left) / r.width > 0.5 && Math.abs(e.clientY - (r.top + r.height / 2)) < r.height / 3; t.parentNode.insertBefore(drag, after ? t.nextSibling : t); });
  grid.addEventListener('dragend', () => { if (!drag) return; drag.classList.remove('mx-dragging'); drag = null; st.order = tiles().map(t => t.dataset.k); save(); });
  function apply(anim) {
    const order = st.order || def.map(d => d[0]), ts = tiles(), byK = Object.fromEntries(ts.map(t => [t.dataset.k, t]));
    const first = anim && !reduce() ? new Map(ts.map(t => [t, t.getBoundingClientRect()])) : null;
    [...order.filter(k => byK[k]), ...def.map(d => d[0]).filter(k => byK[k] && !order.includes(k))].forEach(k => grid.append(byK[k]));
    const hs = new Set(st.hidden || []), edit = grid.classList.contains('mx-edit');
    for (const t of ts) {
      const k = t.dataset.k, w = st.wide && k in st.wide ? st.wide[k] : (def.find(d => d[0] === k) || [])[1];
      t.classList.toggle('mx-wide', !!w); t.classList.toggle('mx-off', hs.has(k)); t.hidden = hs.has(k) && !edit; t.draggable = edit;
      t.querySelector(':scope > .mx-ctl')?.remove(); if (edit) t.prepend(ctl(t));
    }
    grid.hidden = !!st.off; bOff.textContent = st.off ? 'Off' : 'On'; bOff.setAttribute('aria-pressed', String(!st.off));
    hiddenNote.textContent = hs.size && !edit ? ` ${hs.size} hidden · Edit to show` : '';
    if (first) for (const t of ts) { const a = first.get(t), b = t.getBoundingClientRect(); if (a && (a.left !== b.left || a.top !== b.top)) t.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.7,.1,1)' }); }
    grid.dispatchEvent(new Event('mx-arranged'));
  }
  apply();
  return { bar, apply };
}

// Every lens file, loaded once per page when a board first needs them.
let lensP = null;
function lensIndex(LENSES) { lensP ??= Promise.all(LENSES.map(l => fetch(l.file).then(r => r.json()).then(D => ({ l, D })).catch(() => null))); return lensP; }

// ---------------------------------------------------------------------------------------------- focus board
let curTok = 0;
export function renderFocus(box, n, X) {
  // X: { D, byId, domName, lit, focus(node), openLens, subRing(n), meshTree, meshKids, meshSize, communityFor, C, TYPE_COL, GRADE_COL, GRADE_TXT, shareCol, real }
  const tok = ++curTok, alive = () => tok === curTok && box.isConnected;
  const { D, byId, domName, C } = X;
  const tile = (k, title, em, ...kids) => h('section', { class: 'mx-pn mx-ft', dataset: { k } }, h('h3', {}, title, h('em', {}, em)), ...kids);
  const loading = t => h('p', { class: 'mx-dim' }, h('span', { class: 'spinner' }), ' ' + (t || 'Loading…'));
  const curated = [...n.out.filter(e => !e.auto).map(e => ({ e, o: e.T, dir: 'out' })), ...n.inn.filter(e => !e.auto).map(e => ({ e, o: e.S, dir: 'in' }))];
  const studies = X.lit.filter(x => x.item.links.includes(n.id)).map(x => x.item);
  const updated = h('span', { class: 'mx-dim' }, 'connecting to sources…');
  let scope = 'world';

  // L1 snapshot
  const snap = h('div', { class: 'mx-snap' }, loading('Counting papers…'));
  // L2 connections + centre canvas
  const egoCv = h('canvas', { class: 'mx-ego', 'aria-label': `${n.label} at the centre with its linked conditions around it` });
  const egoTip = h('div', { class: 'mx-tip', hidden: true });
  const egoWrap = h('div', { class: 'mx-egow' }, egoCv, egoTip);
  const conn = h('div', { class: 'mx-conn' });
  const cross = h('div', { class: 'mx-conn' }, loading('Matching the other lenses…'));
  // L3 research
  const types = h('div', { class: 'mx-types' }, loading());
  const trend = h('div', { class: 'mx-trend' }, loading());
  // L4 evidence by question
  const scopeBtns = h('div', { class: 'mx-scen' }, ...[['world', 'Worldwide'], ['in', 'India-affiliated']].map(([v, l]) => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(v === scope), dataset: { v }, onclick: () => { scope = v; scopeBtns.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); runAngle(angle); } }, l)));
  let angle = 0;
  const angBtns = h('div', { class: 'mx-ang' }, ...ANGLES.map(([t, s], i) => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(i === 0), title: s, onclick: () => runAngle(i) }, h('small', {}, String(i + 1)), ' ' + t)));
  const angOut = h('div', { class: 'mx-ev' });
  // L5 treatment
  const treat = h('div', {}, loading('Asking Open Targets…'));
  // L6 trials
  const trials = h('div', {}, loading('Asking ClinicalTrials.gov…'));
  // L7 genes
  const genes = h('div', {}, loading());
  // L8 strength / gaps / limits
  const gaps = h('div', { class: 'mx-gaps' }, loading('Waiting for the counts…'));
  // Evidara
  const evd = h('div', { class: 'mx-ev' }, loading());

  const deepTile = n.tree ? h('div', { class: 'mx-deep2' }, loading('Loading MeSH…')) : null;
  const grid = h('div', { class: 'mx-grid mx-fgrid' },
    tile('centre', 'Centred', `${curated.length} curated link${curated.length === 1 ? '' : 's'} · ${studies.length} live studies · click a point to re-centre`, egoWrap),
    tile('snap', 'L1 · Snapshot', 'research attention, India → global', snap),
    tile('conn', 'L2 · Connections', 'by body system · type · grade', conn),
    tile('cross', 'L2 · Across Evidara lenses', 'same subject in other atlases', cross),
    tile('types', 'L3 · Study types', `papers ${FROM}–${NOW_Y} · world vs India`, types),
    tile('trend', 'L3 · Trend', 'papers per year · India share', trend),
    tile('ladder', 'L4 · Evidence, superficial → deepest', 'Europe PMC · most-cited, last 10 years', angBtns, scopeBtns, angOut),
    tile('treat', 'L5 · Treatments & pipeline', 'Open Targets · ChEMBL indications', treat),
    tile('trials', 'L6 · Clinical trials', 'ClinicalTrials.gov · live', trials),
    tile('genes', 'L7 · Genes & targets', 'Open Targets association score', genes),
    deepTile ? tile('mesh', 'L7 · Narrower terms', 'MeSH 2026 hierarchy', deepTile) : '',
    tile('gaps', 'L8 · Strength, gaps & limits', 'computed from the numbers above', gaps),
    tile('evd', 'On Evidara', 'community · research loop · tools', evd));
  grid.querySelector('[data-k="centre"]').classList.add('mx-wide');
  grid.querySelector('[data-k="ladder"]').classList.add('mx-wide');
  const jump = h('div', { class: 'mx-jump' }, ...[['centre', 'Centre'], ['snap', 'L1 Snapshot'], ['conn', 'L2 Links'], ['cross', 'L2 Other lenses'], ['types', 'L3 Research'], ['ladder', 'L4 Evidence'], ['treat', 'L5 Treatment'], ['trials', 'L6 Trials'], ['genes', 'L7 Genes'], ['gaps', 'L8 Gaps']].map(([k, l]) => h('button', { type: 'button', class: 'mx-chip', onclick: () => { const t = grid.querySelector(`[data-k="${k}"]`); if (t && !t.hidden) { t.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'center' }); t.classList.remove('mx-flash'); void t.offsetWidth; t.classList.add('mx-flash'); } else toast('That tile is hidden — use Edit to show it'); } }, l)));
  const lay = arrange(grid, 'mxFocusLayout', 'Focus layout');
  box.replaceChildren(
    h('div', { class: 'mx-fhead' },
      h('div', {}, h('small', {}, `Centred · ${n.d === 'LIT' ? 'live study' : domName[n.d] || (n.free ? 'any condition · title search' : n.virtual ? 'MeSH disease heading · off the ring' : '')}${n.tree ? ' · MeSH ' + n.tree : ''}`), h('b', {}, n.label), n.india ? h('span', { class: 'mx-in' }, h('b', {}, 'India · '), n.india) : n.desc && !D.metric ? h('span', { class: 'mx-dim' }, n.desc) : ''),
      h('div', { class: 'mx-fact' }, updated, X.openOrbit && n.d !== 'LIT' ? h('button', { type: 'button', class: 'mx-b mx-open', title: 'Every angle on this condition on one ring: biology, genes, environment, symptoms, systems, tests, treatment, prevention, outcomes, studies', onclick: () => X.openOrbit(n) }, '◎ Full orbit') : '', h('button', { type: 'button', class: 'mx-b', onclick: () => { store.set(ckey, null); renderFocus(box, n, X); } }, '⟳ Refresh'))),
    jump, lay.bar, grid);
  box.hidden = false;

  // ---- centre canvas
  ego(egoCv, egoTip, n, curated, studies, X, alive);
  // ---- connections, grouped by body system
  {
    const byDom = new Map(); for (const c of curated) { const d = c.o.d; if (!byDom.has(d)) byDom.set(d, []); byDom.get(d).push(c); }
    const doms = [...byDom.entries()].sort((a, b) => b[1].length - a[1].length);
    const inh = n.anc ? [...n.anc.out.filter(e => !e.auto).map(e => ({ e, o: e.T })), ...n.anc.inn.filter(e => !e.auto).map(e => ({ e, o: e.S }))] : [];
    conn.replaceChildren(
      n.via ? h('p', { class: 'mx-dim' }, n.via) : '',
      n.anc ? h('p', {}, h('span', { class: 'mx-dim' }, 'Sits under '), h('button', { type: 'button', class: 'mx-chip', onclick: () => X.focus(n.anc) }, '◎ ' + n.anc.label), h('span', { class: 'mx-dim' }, ' on the ring (' + (domName[n.anc.d] || '') + ').')) : '',
      inh.length ? h('div', { class: 'mx-cg' }, h('b', {}, 'Inherited from ' + n.anc.label, h('em', {}, ' ' + inh.length + ' · apply to the broader heading')), h('div', { class: 'mx-kids' }, ...inh.slice(0, 30).map(({ e, o }) => h('button', { type: 'button', class: 'mx-chip mx-inh', title: `${e.type.toLowerCase()} · grade ${e.grade}${e.note ? ' — ' + e.note : ''}`, onclick: () => X.focus(o) }, o.label, h('em', {}, ' ' + e.grade))))) : '',
      n.anc && !curated.length ? '' : curated.length ? h('p', { class: 'mx-dim' }, `${curated.length} links reach ${doms.length} body system${doms.length === 1 ? '' : 's'}${n.xref ? ' and the health system' : ''}.`) : h('p', { class: 'mx-dim' }, 'No curated links yet for this point — live studies and the evidence ladder still connect it.'),
      ...doms.map(([d, list]) => h('div', { class: 'mx-cg' }, h('b', {}, domName[d] || d, h('em', {}, ' ' + list.length)), h('div', { class: 'mx-kids' }, ...list.map(({ e, o, dir }) => h('button', { type: 'button', class: 'mx-chip', title: `${dir === 'out' ? n.label + ' → ' + o.label : o.label + ' → ' + n.label}: ${e.type.toLowerCase()} · grade ${e.grade}${e.note ? ' — ' + e.note : ''}`, style: `border-color:${X.TYPE_COL[e.type] || C.mute}`, onclick: () => X.focus(o) }, h('i', { style: `color:${X.TYPE_COL[e.type] || C.mute}` }, dir === 'out' ? '→ ' : '← '), o.label, h('em', {}, ' ' + e.grade)))))),
      n.xref ? h('p', {}, h('button', { type: 'button', class: 'mx-b', onclick: () => X.openLens('health', n.xref) }, 'Health-system lens: ' + (n.xref.replace(/^[a-z]+_/, '').replace(/_/g, ' ')) + ' →')) : '');
  }

  // ---- across lenses: the same subject in the other atlases (labels/terms matched as whole words), plus a lens whose
  // whole topic this point is (e.g. Osteoarthritis in the Conditions lens → the Osteoarthritis atlas).
  lensIndex(X.LENSES || []).then(all => {
    if (!alive()) return;
    const mine = [...new Set([n.label, ...(n.terms || [])].map(t => t.replace(/\(.*?\)/g, '').trim().toLowerCase()).filter(t => t.length >= 4))];
    const wb = t => new RegExp('(^|[^a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)');
    const res = mine.map(wb);
    const groups = all.filter(x => x && x.l.id !== D.lens).map(({ l, D: O }) => {
      const whole = (O.topic || []).some(t => res.some(r => r.test(t.toLowerCase())) || mine.some(m => wb(t.toLowerCase()).test(m)));
      const hits = [];
      for (const o of O.nodes) { if (o.d === 'LIT') continue; const ts = [o.label, ...(o.terms || [])].map(t => t.toLowerCase());
        const exact = ts.some(t => mine.includes(t)), part = !exact && (ts.some(t => res.some(r => r.test(t))) || mine.some(m => ts.some(t => t.length >= 5 && wb(t).test(m))));
        if (exact || part) hits.push({ o, exact }); }
      hits.sort((a, b) => b.exact - a.exact);
      return { l, O, whole, hits: hits.slice(0, 10), more: Math.max(0, hits.length - 10) };
    }).filter(g => g.whole || g.hits.length);
    cross.replaceChildren(...(groups.length ? groups.map(g => h('div', { class: 'mx-cg' }, h('b', {}, g.l.label, h('em', {}, ` ${g.hits.length}${g.more ? '+' + g.more : ''}`)),
      g.whole ? h('p', {}, h('button', { type: 'button', class: 'mx-b mx-open', onclick: () => X.openLens(g.l.id) }, `Open the whole ${g.O.title || g.l.label} →`)) : '',
      h('div', { class: 'mx-kids' }, ...g.hits.map(({ o, exact }) => h('button', { type: 'button', class: 'mx-chip', title: (o.desc || '').slice(0, 160), onclick: () => X.openLens(g.l.id, o.id) }, o.label, exact ? '' : h('em', {}, ' ~')))))) : [h('p', { class: 'mx-dim' }, 'No other lens names this subject yet.')]),
      h('p', { class: 'mx-dim' }, 'Matched on names and search terms; “~” = partial match. Opening one switches lens and centres it.'));
  });

  // ---- counts (cached 12 h)
  const ckey = `mxf4:${D.lens}:${n.id}`;
  const bq = baseQ(n);
  const counts = (async () => {
    const c = store.get(ckey, null);
    if (c && Date.now() - c.at < 12 * 3600e3) return c;
    const yrs = []; for (let y = FROM; y <= NOW_Y; y++) yrs.push(y);
    const all = await Promise.all([
      epCount(bq + dates()), epCount(bq + dates() + IN),
      ...TYPES.flatMap(([, t]) => [epCount(bq + ' AND ' + t + dates()), epCount(bq + ' AND ' + t + dates() + IN)]),
      ...yrs.flatMap(y => [epCount(bq + dates(`${y}-01-01`, `${y}-12-31`)), epCount(bq + dates(`${y}-01-01`, `${y}-12-31`) + IN)])]);
    let i = 0; const out = { at: Date.now(), g: all[i++], in: all[i++], types: TYPES.map(([l]) => ({ l, g: all[i++], in: all[i++] })), years: yrs.map(y => ({ y, g: all[i++], in: all[i++] })) };
    if (out.g != null) store.set(ckey, out);
    return out;
  })();
  counts.then(c => {
    if (!alive()) return;
    const mins = Math.round((Date.now() - c.at) / 6e4);
    updated.textContent = `Counts ${mins < 2 ? 'just now' : mins < 60 ? mins + ' min ago' : Math.round(mins / 60) + ' h ago'} · Europe PMC · ClinicalTrials.gov · Open Targets · MeSH · Evidara`;
    drawSnap(c); drawTypes(c); drawTrend(c);
  }).catch(e => { if (alive()) snap.replaceChildren(h('p', { class: 'mx-dim' }, 'Europe PMC did not answer: ' + e.message)); });

  function drawSnap(c) {
    const share = c.g ? c.in / c.g : null;
    const peers = D.metric ? D.nodes.filter(x => x.g != null) : [];
    const avg = peers.length ? peers.reduce((a, x) => a + x.in, 0) / Math.max(1, peers.reduce((a, x) => a + x.g, 0)) : null;
    const rankG = peers.length && n.g != null ? 1 + peers.filter(x => x.g > n.g).length : null, rankS = peers.length && n.g != null ? 1 + peers.filter(x => x.share > n.share).length : null;
    const big = (v, l, s) => h('div', { class: 'mx-big' }, h('b', {}, v), h('small', {}, l), s ? h('span', { class: 'mx-dim' }, s) : '');
    snap.replaceChildren(
      big(fmt(c.g), 'papers worldwide', `${FROM}–${NOW_Y} · ${n.mesh ? 'MeSH heading or title' : 'name in title' + ([].concat(n.anchor || []).length ? ' + ' + [].concat(n.anchor)[0] : '')}${n.g != null ? ` (ring bar: heading only, ${fmt(n.g)})` : ''}`),
      big(fmt(c.in), 'India-affiliated', share != null ? `${pct(share)} of the world’s papers` : ''),
      avg == null ? big(String(Object.keys(curated.reduce((m, c) => (m[c.o.d] = 1, m), {})).length), 'body systems / domains linked', '') : big(pct(avg), 'lens average India share', share != null && avg != null ? (share >= avg ? 'this point is above average' : 'this point is below average') : ''),
      n.virtual ? big(n.tree ? 'Level ' + n.tree.split('.').length : 'Live', n.tree ? 'depth in the MeSH tree' : 'not a MeSH heading · built from title search', n.anc ? 'under ' + n.anc.label + ' on the ring' : n.via || '')
      : rankG ? big('#' + rankG, `of ${peers.length} by research volume`, `#${rankS} by India share`) : big(n.grade ? 'Grade ' + n.grade : '—', 'evidence grade of this point', X.GRADE_TXT?.[n.grade] || ''),
      big(String(studies.length), 'studies linked by the sweep', 'refreshed every 2 h'),
      big(String(curated.length), 'curated links', [...new Set(curated.map(x => x.o.d))].length + ' body systems'));
  }
  function drawTypes(c) {
    const mx = Math.max(1, ...c.types.map(t => t.g || 0));
    types.replaceChildren(...c.types.map(t => h('div', { class: 'mx-ty2' }, h('span', {}, t.l),
      h('div', { class: 'mx-tb' }, h('i', { class: 'w', style: `width:${(100 * Math.sqrt((t.g || 0) / mx)).toFixed(1)}%` }), h('i', { class: 'n', style: `width:${(100 * Math.sqrt((t.in || 0) / mx)).toFixed(1)}%` })),
      h('em', {}, `${fmt(t.g)} · `, h('b', {}, fmt(t.in)), t.g ? ` (${pct((t.in || 0) / t.g)})` : ''))),
      h('div', { class: 'mx-foot' }, h('i', { class: 'mx-sw w' }), ' world ', h('i', { class: 'mx-sw n' }), ' India-affiliated · bar length is √count so small numbers stay visible'));
  }
  function drawTrend(c) {
    const ys = c.years, mx = Math.max(1, ...ys.map(y => y.g || 0)), W = 320, H = 130, pad = 22, bw = (W - pad * 2) / ys.length;
    const sh = ys.map(y => y.g ? (y.in || 0) / y.g : 0), smax = Math.max(0.02, ...sh);
    const pts = ys.map((y, i) => `${pad + bw * (i + 0.5)},${H - 18 - (H - 36) * sh[i] / smax}`).join(' ');
    trend.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Papers per year and India share">
      ${ys.map((y, i) => { const bh = (H - 36) * (y.g || 0) / mx; return `<rect x="${pad + bw * i + 2}" y="${H - 18 - bh}" width="${bw - 4}" height="${bh}" fill="#55555d"><title>${y.y}${y.y === NOW_Y ? ' (so far)' : ''}: ${(y.g || 0).toLocaleString()} papers · India ${(y.in || 0).toLocaleString()} (${pct(sh[i])})</title></rect><text x="${pad + bw * (i + 0.5)}" y="${H - 5}" font-size="8" text-anchor="middle" fill="#8a8a94">${String(y.y).slice(2)}</text>`; }).join('')}
      <polyline points="${pts}" fill="none" stroke="#ff9933" stroke-width="1.6"/>
      ${ys.map((y, i) => `<circle cx="${pad + bw * (i + 0.5)}" cy="${H - 18 - (H - 36) * sh[i] / smax}" r="2.2" fill="#ff9933"/>`).join('')}
      <text x="${pad}" y="10" font-size="8" fill="#8a8a94">bars: papers/year (peak ${fmt(mx)})</text><text x="${W - pad}" y="10" font-size="8" text-anchor="end" fill="#ff9933">line: India share (peak ${pct(smax)})</text></svg>`;
    const full = ys.filter(y => y.y < NOW_Y), a = full.slice(-3).reduce((s, y) => s + (y.g || 0), 0), b = full.slice(-6, -3).reduce((s, y) => s + (y.g || 0), 0);
    trend.append(h('div', { class: 'mx-foot' }, b ? `Last 3 full years vs the 3 before: ${a >= b ? '+' : ''}${Math.round(100 * (a - b) / b)}% papers. ${NOW_Y} is partial.` : ''));
  }

  // ---- L4 evidence ladder
  function runAngle(i) {
    angle = i; angBtns.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
    const [, , t, d] = ANGLES[i]; angOut.replaceChildren(loading('Searching Europe PMC…'));
    searchArticles({ query: titleQ(n), field: '', raw: (t ? ' AND ' + t : '') + DESIGN[d] + (scope === 'in' ? IN : ''), days: 10 * 365, openOnly: false, pageSize: 6, sort: 'cited' })
      .then(r => { if (!alive() || angle !== i) return;
        angOut.replaceChildren(...(r.results.length ? r.results.map(a => h('div', { class: 'mx-st' }, h('a', { href: '#paper/' + encodeURIComponent(keyOf(a)) }, a.title), h('div', { class: 'mx-dim' }, [(a.pubTypes || []).find(x => /meta|systematic|random|guideline/i.test(x)) || 'Review', a.journal, a.year, a.citedBy ? a.citedBy + ' citations' : ''].filter(Boolean).join(' · ')))) : [h('p', { class: 'mx-dim' }, scope === 'in' ? 'No India-affiliated reviews or trials found for this question — a research gap worth noting.' : 'Nothing matched this question.')]),
          h('p', { class: 'mx-dim' }, `${r.hitCount.toLocaleString()} matching ${d === 'T' ? 'reviews & trials' : 'reviews'} in 10 years · `, h('a', { href: `#hub?q=${encodeURIComponent(n.label + ' ' + ANGLES[i][0].toLowerCase())}` }, 'open in Research hub')));
      }).catch(() => { if (alive()) angOut.replaceChildren(h('p', { class: 'mx-dim' }, 'Europe PMC did not answer — try again shortly.')); });
  }
  runAngle(0);

  // ---- L5 + L7 Open Targets
  let otVia = '';
  const otFind = async (q, loose) => {
    const s = await ot('query($q:String!){ search(queryString:$q, entityNames:["disease"], page:{index:0,size:5}){ hits { id name } } }', { q });
    const hits = s.search?.hits || [], want = q.toLowerCase(), wb = w => new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
    return hits.find(x => x.name.toLowerCase() === want) || (loose ? hits.find(x => wb(x.name.toLowerCase()).test(want) || wb(want.split(',')[0]).test(x.name.toLowerCase())) : null) || null;
  };
  const otP = (async () => {
    // A MeSH condition may match loosely; other points (e.g. "Age" in the Osteoarthritis lens) only by exact name,
    // otherwise the lens's own disease is shown, and said so.
    let hit = await otFind(n.mesh || n.label.replace(/\(.*?\)/g, '').trim(), !!n.mesh);
    if (!hit && D.topic?.length) { hit = await otFind(D.topic[0], false); if (hit) otVia = D.topic[0]; }
    if (!hit) return null;
    const d = await ot('query($id:String!){ disease(efoId:$id){ id name drugAndClinicalCandidates { count rows { maxClinicalStage drug { id name drugType mechanismsOfAction { rows { mechanismOfAction } } } } } associatedTargets(page:{index:0,size:10}){ count rows { score target { id approvedSymbol approvedName } } } } }', { id: hit.id });
    return d.disease;
  })();
  otP.then(d => {
    if (!alive()) return;
    if (!d) { const none = h('p', { class: 'mx-dim' }, 'Open Targets has no disease entry matching this name (it covers diseases, not every MeSH heading or health-system parameter).'); treat.replaceChildren(none, txLinks()); genes.replaceChildren(none.cloneNode(true)); return; }
    const rows = (d.drugAndClinicalCandidates?.rows || []).filter(r => STAGE[r.maxClinicalStage]).sort((a, b) => STAGE_ORD.indexOf(a.maxClinicalStage) - STAGE_ORD.indexOf(b.maxClinicalStage));
    const appr = rows.filter(r => r.maxClinicalStage === 'APPROVAL' || r.maxClinicalStage === 'PHASE_4').length;
    const byStage = STAGE_ORD.map(s => [STAGE[s], rows.filter(r => r.maxClinicalStage === s).length]).filter(x => x[1]);
    treat.replaceChildren(
      h('div', { class: 'mx-stagebar' }, ...byStage.map(([l, k]) => h('span', { style: `flex:${k}` }, h('b', {}, k), ' ' + l))),
      otVia ? h('p', { class: 'mx-in' }, `“${n.label}” is not a disease entry in Open Targets, so this shows the lens topic: ${d.name}.`) : '',
      h('p', { class: 'mx-dim' }, `${rows.length} drugs or candidates linked to “${d.name}” · ${appr} approved or post-approval for an indication here.`),
      h('div', { class: 'mx-scroll mx-drugs' }, ...rows.slice(0, 30).map(r => h('div', { class: 'mx-drug' }, h('b', {}, r.drug.name.toLowerCase()), h('span', { class: 'mx-g' }, STAGE[r.maxClinicalStage]), h('small', { class: 'mx-dim' }, [r.drug.drugType, r.drug.mechanismsOfAction?.rows?.[0]?.mechanismOfAction].filter(Boolean).join(' · '))))),
      ...curated.filter(c => /TREATS|PROTECTS/.test(c.e.type)).length ? [h('p', {}, h('b', {}, 'Curated in this atlas: '), ...curated.filter(c => /TREATS|PROTECTS/.test(c.e.type)).map(c => h('button', { type: 'button', class: 'mx-chip', onclick: () => X.focus(c.o) }, c.o.label + ' · ' + c.e.grade)))] : [],
      h('p', { class: 'mx-dim' }, 'A listing is not a recommendation: it means a drug reached that stage for this indication somewhere. Check guidelines (L4 → Treatment) before any clinical use.'), txLinks(d.id));
    const tg = d.associatedTargets?.rows || [];
    genes.replaceChildren(tg.length ? h('div', { class: 'mx-genes' }, ...tg.map(r => h('a', { class: 'mx-gene', href: `https://platform.opentargets.org/evidence/${encodeURIComponent(r.target.id)}/${encodeURIComponent(d.id)}`, target: '_blank', rel: 'noopener', title: r.target.approvedName }, h('b', {}, r.target.approvedSymbol), h('i', { style: `width:${(100 * r.score).toFixed(0)}%` }), h('small', {}, r.score.toFixed(2) + ' · ' + r.target.approvedName.slice(0, 40))))) : h('p', { class: 'mx-dim' }, 'No associated targets listed.'),
      h('p', { class: 'mx-dim' }, `${(d.associatedTargets?.count || 0).toLocaleString()} targets in total · score 0–1 combines genetics, literature, animal models and known drugs. `, h('a', { href: `https://platform.opentargets.org/disease/${encodeURIComponent(d.id)}`, target: '_blank', rel: 'noopener' }, 'Open Targets ↗')));
  }).catch(e => { if (alive()) { const m = h('p', { class: 'mx-dim' }, 'Open Targets did not answer: ' + e.message); treat.replaceChildren(m, txLinks()); genes.replaceChildren(m.cloneNode(true)); } });
  function txLinks(id) { return h('div', { class: 'mx-scen' }, h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(n.label + ' treatment')}` }, 'Treatment research'), h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(n.label + ' guideline')}` }, 'Guidelines'), id ? h('a', { class: 'mx-b', href: `https://platform.opentargets.org/disease/${encodeURIComponent(id)}`, target: '_blank', rel: 'noopener' }, 'Open Targets ↗') : ''); }

  // ---- L6 trials
  // Conditions: the MeSH name. Lenses about one disease (ctCond, e.g. osteoarthritis): that disease + this point. Others: the point itself.
  const cond = n.mesh || D.ctCond || n.terms?.[0] || n.label.replace(/\(.*?\)/g, '').trim();
  const ctTerm = !n.mesh && D.ctCond ? (n.terms?.[0] || n.label) : '';
  const ctq = extra => fetch(CTG + new URLSearchParams({ 'query.cond': cond, ...(ctTerm ? { 'query.term': ctTerm } : {}), countTotal: 'true', ...extra })).then(r => r.ok ? r.json() : Promise.reject(new Error('ClinicalTrials.gov ' + r.status)));
  const trP = Promise.all([
    ctq({ 'filter.overallStatus': 'RECRUITING', pageSize: '1', fields: 'NCTId' }),
    ctq({ 'filter.overallStatus': 'RECRUITING', 'query.locn': 'India', pageSize: '6', fields: 'NCTId,BriefTitle,Phase,LeadSponsorName,OverallStatus,StartDate', sort: 'StartDate:desc' }),
    ctq({ pageSize: '1', fields: 'NCTId' }), ctq({ 'query.locn': 'India', pageSize: '1', fields: 'NCTId' })]);
  trP.then(([rw, ri, aw, ai]) => {
    if (!alive()) return;
    const row = s => { const p = s.protocolSection || {}; return h('div', { class: 'mx-st' }, h('a', { href: `https://clinicaltrials.gov/study/${p.identificationModule?.nctId}`, target: '_blank', rel: 'noopener' }, p.identificationModule?.briefTitle || p.identificationModule?.nctId), h('div', { class: 'mx-dim' }, [p.identificationModule?.nctId, (p.designModule?.phases || []).join('/').replace(/PHASE/g, 'Phase ').replace('NA', 'n/a'), p.sponsorCollaboratorsModule?.leadSponsor?.name, p.statusModule?.startDateStruct?.date && 'started ' + p.statusModule.startDateStruct.date].filter(Boolean).join(' · '))); };
    const big = (v, l) => h('div', { class: 'mx-big' }, h('b', {}, fmt(v)), h('small', {}, l));
    trials.replaceChildren(h('div', { class: 'mx-snap s4' }, big(rw.totalCount, 'recruiting worldwide'), big(ri.totalCount, 'recruiting with an Indian site'), big(aw.totalCount, 'registered ever'), big(ai.totalCount, 'ever with an Indian site')),
      ...(ri.studies || []).length ? [h('h4', {}, 'Recruiting in India, newest first'), ...ri.studies.map(row)] : [h('p', { class: 'mx-dim' }, 'No trial with an Indian site is recruiting for this right now on ClinicalTrials.gov.')],
      h('p', { class: 'mx-dim' }, 'Many Indian trials are registered only on ', h('a', { href: 'https://ctri.nic.in/', target: '_blank', rel: 'noopener' }, 'CTRI ↗'), ', so these India numbers are a floor. ', h('a', { href: `https://clinicaltrials.gov/search?cond=${encodeURIComponent(cond)}${ctTerm ? '&term=' + encodeURIComponent(ctTerm) : ''}&locStr=India&country=India`, target: '_blank', rel: 'noopener' }, 'All on ClinicalTrials.gov ↗')),
      ctTerm ? h('p', { class: 'mx-dim' }, `Searched “${cond}” trials mentioning “${ctTerm}”.`) : '');
    return { rw: rw.totalCount, ri: ri.totalCount };
  }).catch(e => { if (alive()) trials.replaceChildren(h('p', { class: 'mx-dim' }, 'ClinicalTrials.gov did not answer: ' + e.message)); });

  // ---- MeSH narrower terms
  if (deepTile) (async () => {
    try { const bt = await X.meshTree(); if (!alive()) return; const kids = X.meshKids(bt, n.tree);
      const parts = n.tree.split('.'), line = parts.slice(0, -1).map((_, i) => bt.get(parts.slice(0, i + 1).join('.'))).filter(Boolean);
      const open = k => X.openMesh ? h('button', { type: 'button', class: 'mx-chip', title: 'MeSH ' + k.tree + ' · centre it', onclick: () => X.openMesh(k.id) }, k.name) : h('a', { class: 'mx-chip', href: `#hub?q=${encodeURIComponent(k.name)}`, title: 'MeSH ' + k.tree }, k.name);
      deepTile.replaceChildren(line.length ? h('div', { class: 'mx-lineage' }, h('span', { class: 'mx-dim' }, 'Broader: '), ...line.flatMap((k, i) => [i ? h('span', { class: 'mx-dim' }, ' › ') : '', open(k)])) : '',
        kids.length ? h('div', { class: 'mx-kids' }, ...kids.slice(0, 80).map(open)) : h('p', { class: 'mx-dim' }, 'Deepest level — no narrower headings.'),
        h('div', { class: 'mx-scen' }, kids.length ? h('button', { type: 'button', class: 'mx-b', onclick: () => X.subRing(n) }, /^(C|F03)/.test(n.tree || '') ? 'Open full orbit ◎' : 'Open as ring ◎') : '', h('span', { class: 'mx-dim' }, `${kids.length} directly below · ${X.meshSize(bt, n.tree)} in total`)));
    } catch { deepTile.replaceChildren(h('p', { class: 'mx-dim' }, 'Could not load MeSH.')); }
  })();

  // ---- L8 strength, gaps, limits (needs counts + trials)
  Promise.all([counts, trP.catch(() => null)]).then(([c, tr]) => {
    if (!alive()) return;
    const t = Object.fromEntries(c.types.map(x => [x.l, x])), synth = (t['Systematic reviews']?.g || 0) + (t['Meta-analyses']?.g || 0);
    const peers = D.metric ? D.nodes.filter(x => x.g != null) : [], avg = peers.length ? peers.reduce((a, x) => a + x.in, 0) / peers.reduce((a, x) => a + x.g, 0) : null;
    const share = c.g ? c.in / c.g : 0, rct = t['Randomised trials'] || {}, gl = t['Guidelines'] || {};
    const full = c.years.filter(y => y.y < NOW_Y), a = full.slice(-3).reduce((s, y) => s + (y.g || 0), 0), b = full.slice(-6, -3).reduce((s, y) => s + (y.g || 0), 0);
    const grades = curated.reduce((m, x) => (m[x.e.grade] = (m[x.e.grade] || 0) + 1, m), {});
    const S = [], G = [];
    S.push([synth >= 50 ? 'strong' : synth >= 10 ? 'some' : 'thin', `Evidence synthesis: ${fmt(synth)} systematic reviews / meta-analyses since ${FROM}.`]);
    S.push([(rct.g || 0) >= 100 ? 'strong' : (rct.g || 0) >= 15 ? 'some' : 'thin', `Randomised trials: ${fmt(rct.g)} worldwide, ${fmt(rct.in)} India-affiliated.`]);
    if (curated.length) S.push([grades.A ? 'strong' : grades.B ? 'some' : 'thin', `Curated links in this atlas: ${['A', 'B', 'C', 'D', 'X'].filter(g => grades[g]).map(g => `${grades[g]}× grade ${g}`).join(', ')}.`]);
    if (b) S.push([a >= b ? 'strong' : 'thin', `Research is ${a >= b ? 'growing' : 'shrinking'}: ${a >= b ? '+' : ''}${Math.round(100 * (a - b) / b)}% papers in the last 3 full years vs the 3 before.`]);
    if (avg != null && share < avg * 0.75) G.push(`India’s share here is ${pct(share)}, below the ${pct(avg)} average across all conditions in this lens.`);
    if (avg != null && share > avg * 1.5) G.push(`India leads relative to its average here (${pct(share)} vs ${pct(avg)}) — a strength to build on.`);
    if ((rct.g || 0) >= 20 && (rct.in || 0) < Math.max(3, rct.g * 0.03)) G.push(`Few India-affiliated randomised trials: ${fmt(rct.in)} of ${fmt(rct.g)} (${pct((rct.in || 0) / rct.g)}).`);
    if ((t['Systematic reviews']?.g || 0) >= 20 && (t['Systematic reviews']?.in || 0) === 0) G.push('No India-affiliated systematic review found since ' + FROM + '.');
    if ((gl.g || 0) === 0) G.push(`No guideline-type papers matched since ${FROM} (guidelines may sit under a broader ${n.mesh ? 'heading' : 'topic'}).`);
    else if ((gl.in || 0) === 0) G.push(`Guidelines exist (${fmt(gl.g)}) but none India-affiliated in this index.`);
    if (tr && tr.rw > 0 && tr.ri === 0) G.push(`${fmt(tr.rw)} trials recruiting worldwide, none with an Indian site on ClinicalTrials.gov (check CTRI).`);
    if (c.g != null && c.g < 200) G.push(`Small literature overall (${fmt(c.g)} papers since ${FROM}): conclusions rest on few studies.`);
    if (!curated.length) G.push('Not yet linked to other conditions in this atlas.');
    gaps.replaceChildren(
      h('h4', {}, 'Strength'), h('ul', { class: 'mx-sg' }, ...S.map(([k, s]) => h('li', { class: k }, s))),
      h('h4', {}, 'Gaps'), G.length ? h('ul', { class: 'mx-sg' }, ...G.map(s => h('li', { class: 'gap' }, s))) : h('p', { class: 'mx-dim' }, 'No gap passes the thresholds used here — that does not mean the evidence answers every question.'),
      h('h4', {}, 'Limits of these numbers'),
      h('ul', { class: 'mx-sg lim' }, h('li', {}, 'Counts measure research attention, not how many people are affected.'), h('li', {}, n.mesh ? `Counts are papers indexed under “${n.mesh}” or naming it in the title; papers that only use narrower terms or other wording are missed, and Europe PMC’s MeSH indexing is incomplete.` : 'Counts match title words, so they miss papers that use other wording.'),
        h('li', {}, 'India-affiliated means at least one author lists an Indian institution, not that the study was done in India.'), h('li', {}, 'Publication-type tags are assigned by indexers and lag new papers by weeks to months.'), h('li', {}, 'Strength/gap rules are simple fixed thresholds, shown so you can judge them — not a formal evidence appraisal (e.g. GRADE).')));
  });

  // ---- Evidara
  X.communityFor(n.terms?.length ? n.terms : [n.label]).then(list => {
    if (!alive()) return;
    evd.replaceChildren(
      h('h4', {}, 'Linked by the research loop', h('em', {}, ' ' + studies.length)),
      ...(studies.length ? studies.slice(0, 6).map(s => h('div', { class: 'mx-st' }, h('a', { href: s.href }, s.title), h('div', { class: 'mx-dim' }, [s.design, s.journal, s.year].filter(Boolean).join(' · ')))) : [h('p', { class: 'mx-dim' }, 'None yet — the sweep visits every point in turn, every 2 hours.')]),
      h('h4', {}, 'Community'),
      ...(list.length ? list.map(p => h('div', { class: 'mx-st' }, h('a', { href: '#mp/' + encodeURIComponent(p.id) }, p.title), h('div', { class: 'mx-dim' }, p.kind + (p.by ? ' · ' + p.by : '')))) : [h('p', { class: 'mx-dim' }, 'No posts on this yet — ', h('a', { href: '#reels' }, 'post one'))]),
      h('div', { class: 'mx-acts' }, h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(n.label)}` }, 'Research hub'), h('a', { class: 'mx-b', href: `#feed?q=${encodeURIComponent(n.label)}` }, 'Explore papers'), h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(n.label)}&ask=1` }, 'Ask Evidara AI')));
  });
}

// ---------------------------------------------------------------------------------------------- centre canvas
// The selected point in the middle; curated neighbours on the first ring (grouped by body system), their own
// neighbours faint on the second ring, live studies as violet dots between. Click any point to re-centre.
function ego(cv, tip, n, curated, studies, X, alive) {
  const { C, TYPE_COL, domName } = X;
  const first = [], seen = new Set([n.id]);
  for (const c of curated) if (!seen.has(c.o.id)) { seen.add(c.o.id); first.push(c); }
  first.sort((a, b) => (a.o.d > b.o.d ? 1 : a.o.d < b.o.d ? -1 : 0));
  const second = [];
  for (const c of first) for (const e of [...c.o.out, ...c.o.inn]) { if (e.auto) continue; const o = e.S === c.o ? e.T : e.S; if (seen.has(o.id) || second.length >= 48) continue; seen.add(o.id); second.push({ o, via: c.o, e }); }
  const lit = studies.slice(0, 18);
  const dot = o => X.D.metric && o.g != null ? X.shareCol(o.share) : X.GRADE_COL[o.grade] || C.mute;
  let W = 0, H = 0, dpr = 1, pts = [], hov = null, t0 = performance.now();
  const geom = () => { const r = cv.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); };
  const ro = new ResizeObserver(geom); ro.observe(cv); geom();
  const place = rot => {
    const cx = W / 2, cy = H / 2, m = Math.min(W, H), r1 = m * 0.27, r2 = m * 0.43, rl = m * 0.15; pts = [{ o: n, x: cx, y: cy, r: 10, lvl: 0 }];
    first.forEach((c, i) => { const a = rot - Math.PI / 2 + 2 * Math.PI * i / Math.max(1, first.length); c.a = a; pts.push({ o: c.o, c, x: cx + Math.cos(a) * r1, y: cy + Math.sin(a) * r1, r: 5.5, lvl: 1, a }); });
    second.forEach((s, i) => { const p = first.find(c => c.o === s.via), k = second.filter(z => z.via === s.via), j = k.indexOf(s), spread = 0.5 * 2 * Math.PI / Math.max(3, first.length);
      const a = (p ? p.a : 0) + (k.length > 1 ? (j / (k.length - 1) - 0.5) * spread : 0); pts.push({ o: s.o, s, x: cx + Math.cos(a) * r2, y: cy + Math.sin(a) * r2, r: 3, lvl: 2, a }); });
    lit.forEach((s, i) => { const a = rot * -1.6 + 2 * Math.PI * i / Math.max(1, lit.length); pts.push({ lit: s, x: cx + Math.cos(a) * rl, y: cy + Math.sin(a) * rl, r: 2.6, lvl: 3, a }); });
  };
  const g = cv.getContext('2d');
  function frame(now) {
    if (!alive() || !cv.isConnected) { ro.disconnect(); return; }
    const t = (now - t0) / 1000, rot = reduce() ? 0 : t * 0.02;
    place(rot);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const c0 = pts[0], m = Math.min(W, H);
    g.strokeStyle = C.line; g.lineWidth = 1; [0.15, 0.27, 0.43].forEach(f => { g.beginPath(); g.arc(c0.x, c0.y, m * f, 0, 7); g.stroke(); });
    // domain arcs on the first ring
    let i = 0; while (i < first.length) { let j = i; while (j + 1 < first.length && first[j + 1].o.d === first[i].o.d) j++; const st = 2 * Math.PI / Math.max(1, first.length);
      const a0 = first[i].a - st * 0.45, a1 = first[j].a + st * 0.45; g.strokeStyle = 'rgba(200,183,234,.35)'; g.lineWidth = 3; g.beginPath(); g.arc(c0.x, c0.y, m * 0.27 + 14, a0, a1); g.stroke();
      if (first.length < 26) { const am = (a0 + a1) / 2; g.save(); g.fillStyle = C.mute; g.font = '9px ui-monospace,monospace'; g.textAlign = 'center'; g.fillText((domName[first[i].o.d] || '').split(/[ ,&]/)[0].toUpperCase(), c0.x + Math.cos(am) * (m * 0.27 + 26), c0.y + Math.sin(am) * (m * 0.27 + 26) + 3); g.restore(); }
      i = j + 1; }
    // links
    for (const p of pts) {
      if (p.lvl === 1) { const e = p.c.e, w = { A: 2.6, B: 1.9, C: 1.3, D: 1, X: 1 }[e.grade] || 1; g.strokeStyle = TYPE_COL[e.type] || C.mute; g.globalAlpha = hov && hov !== p ? 0.35 : 0.9; g.lineWidth = w; g.setLineDash(e.type === 'NULL' || e.grade === 'X' ? [4, 4] : []); g.beginPath(); g.moveTo(c0.x, c0.y); g.lineTo(p.x, p.y); g.stroke();
        if (!reduce()) { const f = (t * 0.35 + (p.a || 0)) % 1, out = p.c.dir === 'out', q = out ? f : 1 - f; g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(c0.x + (p.x - c0.x) * q, c0.y + (p.y - c0.y) * q, 1.8, 0, 7); g.fill(); } }
      else if (p.lvl === 2) { const par = pts.find(z => z.lvl === 1 && z.o === p.s.via); if (par) { g.setLineDash([]); g.strokeStyle = C.dim; g.globalAlpha = hov === p || hov === par ? 0.9 : 0.35; g.lineWidth = 0.8; g.beginPath(); g.moveTo(par.x, par.y); g.lineTo(p.x, p.y); g.stroke(); } }
      else if (p.lvl === 3) { g.setLineDash([2, 3]); g.strokeStyle = C.live; g.globalAlpha = 0.35; g.lineWidth = 0.8; g.beginPath(); g.moveTo(c0.x, c0.y); g.lineTo(p.x, p.y); g.stroke(); }
    }
    g.setLineDash([]); g.globalAlpha = 1;
    // points + labels
    for (const p of pts) {
      g.fillStyle = p.lvl === 3 ? C.live : p.lvl === 0 ? C.bone : dot(p.o); g.globalAlpha = p.lvl === 2 && hov !== p ? 0.7 : 1;
      g.beginPath(); g.arc(p.x, p.y, p.r + (hov === p ? 2 : 0), 0, 7); g.fill(); g.globalAlpha = 1;
      if (p.lvl === 0) { const pulse = reduce() ? 0 : (t % 2) / 2; g.strokeStyle = C.bone; g.globalAlpha = 1 - pulse; g.beginPath(); g.arc(p.x, p.y, 10 + pulse * 22, 0, 7); g.stroke(); g.globalAlpha = 1; }
      if (p.lvl === 1 && (first.length <= (W < 600 ? 12 : 28) || hov === p)) { const right = Math.cos(p.a) >= 0, room = right ? W - p.x - 12 : p.x - 12; g.fillStyle = hov === p ? C.bone : C.fg; g.font = '10px ui-monospace,monospace'; g.textAlign = right ? 'left' : 'right';
        let s = p.o.label; while (s.length > 4 && g.measureText(s).width > room) s = s.slice(0, -2); if (s !== p.o.label) s = s.slice(0, -1) + '…'; g.fillText(s, p.x + (right ? 9 : -9), p.y + 3); }
    }
    g.fillStyle = C.bone; g.font = '600 12px ui-monospace,monospace'; g.textAlign = 'center'; let s = n.label; if (s.length > 30) s = s.slice(0, 29) + '…'; g.fillText(s, c0.x, c0.y + 26);
    if (!first.length) { g.fillStyle = C.mute; g.font = '10px ui-monospace,monospace'; g.fillText('no curated links yet · violet = live studies', c0.x, c0.y + 42); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const hit = ev => { const r = cv.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top; let best = null, bd = 14; for (const p of pts) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } } return { best, x, y }; };
  cv.addEventListener('mousemove', ev => { const { best, x, y } = hit(ev); hov = best; cv.style.cursor = best && best.lvl ? 'pointer' : 'default';
    if (!best) { tip.hidden = true; return; }
    const txt = best.lvl === 3 ? `<h4>${esc(best.lit.title)}</h4><div class="m">Live study · ${esc(best.lit.design || '')} ${esc(best.lit.year || '')}</div>` :
      best.lvl === 0 ? `<h4>${esc(n.label)}</h4><div class="m">centre</div>` :
      best.lvl === 1 ? `<h4>${esc(best.o.label)}</h4><div class="m">${esc(domName[best.o.d] || '')} · ${esc(best.c.e.type.toLowerCase())} · grade ${esc(best.c.e.grade)} · ${best.c.dir === 'out' ? esc(n.label) + ' → this' : 'this → ' + esc(n.label)}</div>${best.c.e.note ? `<p>${esc(best.c.e.note)}</p>` : ''}` :
      `<h4>${esc(best.o.label)}</h4><div class="m">2nd degree · via ${esc(best.s.via.label)} (${esc(best.s.e.type.toLowerCase())}, ${esc(best.s.e.grade)})</div>`;
    tip.innerHTML = txt; tip.hidden = false; tip.style.left = Math.min(W - tip.offsetWidth - 6, x + 14) + 'px'; tip.style.top = Math.min(H - tip.offsetHeight - 6, y + 10) + 'px'; });
  cv.addEventListener('mouseleave', () => { hov = null; tip.hidden = true; });
  cv.addEventListener('click', ev => { const { best } = hit(ev); if (!best || !best.lvl) return; if (best.lvl === 3) location.hash = best.lit.href; else X.focus(best.o); });
}
