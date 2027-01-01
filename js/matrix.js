// MATRIX — a living, evidence-graded atlas. Every parameter of a field sits on one ring (grouped by domain), every
// link between two parameters is a typed chord inside the ring, and evidence weight is drawn as a radial bar outside.
// The ring keeps growing: the Evidara worker sweeps Europe PMC on a schedule for recent systematic reviews,
// meta-analyses and RCTs per parameter and links each study to every parameter it names ("Research intake (live)").
// Those automatic links are labelled as automatic. The curated links carry their own evidence grade.
import { h, store, toast, copyText } from './util.js';
import { api, online } from './backend.js';
import { searchArticles, keyOf } from './api.js';
import { renderFocus, arrange } from './matrixfocus.js';
import * as MXF from './mxfollow.js';

const LENSES = [{ id: 'health', label: 'Health system', file: 'data/matrix/health.json' }, { id: 'conditions', label: 'Conditions · India → Global', file: 'data/matrix/conditions.json' },
  { id: 'sports', label: 'Sports physio · S&C · biomechanics', file: 'data/matrix/sports.json' }, { id: 'oa', label: 'Osteoarthritis', file: 'data/matrix/oa.json' },
  { id: 'psychiatry', label: 'Psychiatry & mental health', file: 'data/matrix/psychiatry.json' }, { id: 'nutrition', label: 'Sports nutrition', file: 'data/matrix/nutrition.json' },
  { id: 'care', label: 'Healthcare & care', file: 'data/matrix/care.json' },
  { id: 'cardio', label: 'Heart & metabolic', file: 'data/matrix/cardio.json' }, { id: 'women', label: "Women's & maternal health", file: 'data/matrix/women.json' },
  { id: 'infect', label: 'Infectious disease & public health', file: 'data/matrix/infect.json' }, { id: 'child', label: 'Child & adolescent health', file: 'data/matrix/child.json' },
  { id: 'cancer', label: 'Cancer', file: 'data/matrix/cancer.json' }, { id: 'ageing', label: 'Ageing & dementia', file: 'data/matrix/ageing.json' },
  { id: 'lungs', label: 'Lungs & breathing', file: 'data/matrix/lungs.json' }, { id: 'kidliv', label: 'Kidney & liver', file: 'data/matrix/kidliv.json' },
  { id: 'neuro', label: 'Brain & nerves', file: 'data/matrix/neuro.json' }, { id: 'gut', label: 'Gut & digestion', file: 'data/matrix/gut.json' }, { id: 'skin', label: 'Skin & hair', file: 'data/matrix/skin.json' },
  { id: 'eyes', label: 'Eyes & vision', file: 'data/matrix/eyes.json' }, { id: 'bones', label: 'Bones, joints & pain', file: 'data/matrix/bones.json' }, { id: 'emerg', label: 'Emergency & trauma', file: 'data/matrix/emerg.json' },
  { id: 'blood', label: 'Blood & hormones', file: 'data/matrix/blood.json' }, { id: 'teeth', label: 'Teeth & mouth', file: 'data/matrix/teeth.json' },
  { id: 'ent', label: 'Ears, nose, throat & allergy', file: 'data/matrix/ent.json' }, { id: 'meds', label: 'Medicines & antibiotic resistance', file: 'data/matrix/meds.json' },
  { id: 'env', label: 'Environment, heat & work', file: 'data/matrix/env.json' }, { id: 'tech', label: 'New medical technology', file: 'data/matrix/tech.json' },
  { id: 'addict', label: 'Addiction & substance use', file: 'data/matrix/addict.json' }, { id: 'uro', label: 'Urology & men’s health', file: 'data/matrix/uro.json' },
  { id: 'sleep', label: 'Sleep', file: 'data/matrix/sleep.json' }, { id: 'rehab', label: 'Rehabilitation & disability', file: 'data/matrix/rehab.json' },
  { id: 'endo', label: 'Type 1 diabetes & hormones', file: 'data/matrix/endo.json' }, { id: 'sexual', label: 'Sexual health, HIV & STIs', file: 'data/matrix/sexual.json' },
  { id: 'neurodev', label: 'Autism, ADHD & child development', file: 'data/matrix/neurodev.json' }, { id: 'palliat', label: 'Palliative & end-of-life care', file: 'data/matrix/palliat.json' },
  { id: 'surg', label: 'Surgery & anaesthesia', file: 'data/matrix/surg.json' }, { id: 'vacc', label: 'Vaccines & immunisation', file: 'data/matrix/vacc.json' },
  { id: 'food', label: 'Food policy & obesity', file: 'data/matrix/food.json' }, { id: 'lgbtq', label: 'LGBTQ+ health', file: 'data/matrix/lgbtq.json' },
  { id: 'occ', label: 'Work & occupational health', file: 'data/matrix/occ.json' }, { id: 'hum', label: 'Humanitarian & refugee health', file: 'data/matrix/hum.json' },
  { id: 'menmh', label: 'Men’s mental health', file: 'data/matrix/menmh.json' }, { id: 'pgx', label: 'Pharmacogenomics', file: 'data/matrix/pgx.json' },
  { id: 'fert', label: 'Fertility & contraception', file: 'data/matrix/fert.json' },
  { id: 'pain', label: 'Pain medicine', file: 'data/matrix/pain.json' }, { id: 'transp', label: 'Organ transplant & donation', file: 'data/matrix/transp.json' },
  { id: 'allergy', label: 'Allergy & anaphylaxis', file: 'data/matrix/allergy.json' }, { id: 'injury', label: 'Injury prevention', file: 'data/matrix/injury.json' },
  { id: 'genetic', label: 'Genetic testing & screening', file: 'data/matrix/genetic.json' }, { id: 'finance', label: 'Health financing & insurance', file: 'data/matrix/finance.json' },
  { id: 'violence', label: 'Violence & abuse prevention', file: 'data/matrix/violence.json' }];
// Anchor words a node's searches must also contain (e.g. every Osteoarthritis-lens search adds osteoarthritis).
const anchorQ = n => { const a = [].concat(n.anchor || []); return a.length ? ' AND (' + a.map(x => `${n.anchorField || 'TITLE_ABS'}:"${String(x).replace(/"/g, '')}"`).join(' OR ') + ')' : ''; };
// Bar colour in the conditions lens: share of research with an India affiliation (teal = low, saffron = high).
const shareCol = s => { const t = Math.round(16 * Math.min(1, (s || 0) / 0.12)) / 16, a = [158, 216, 207], b = [255, 153, 51]; return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`; };
const fmtN = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : Math.round(v).toLocaleString();
const C = { fg: '#dcdce0', mute: '#8a8a94', dim: '#55555d', line: '#26262b', lilac: '#c8b7ea', teal: '#9ed8cf', rose: '#ec9aa2', amber: '#e8cb8c', bone: '#f2efe8', live: '#b69cff' };
const TYPE_COL = { TARGETS: C.amber, CAUSAL: C.lilac, BIDIR: C.lilac, MEDIATES: C.lilac, MODERATES: C.amber, ASSOC: '#a9a9b2', PROTECTS: C.teal, TREATS: C.teal, MEASURES: '#8fb3e8', HARMS: '#f0a37a', CONFOUND: C.amber, NULL: C.rose, AUTO: C.live };
const GRADE_COL = { A: C.bone, B: C.teal, C: C.amber, D: '#8a8a93', X: C.rose, L: C.live, M: '#b3aacb' };
const GRADE_TXT = { A: 'high', B: 'moderate', C: 'low', D: 'consensus / mechanistic', X: 'tested, not supported', L: 'live study (auto-linked)', M: 'co-studied (research map, not graded)' };
const FILTERS = [['ALL', 'All'], ['CAUSAL', 'Causal'], ['TREATS', 'Treats'], ['PROTECTS', 'Protects'], ['MEASURES', 'Measures'], ['HARMS', 'Harms'], ['NULL', 'Non-linking'], ['AUTO', 'Live links']];
const passF = (e, f) => f === 'ALL' || (f === 'AUTO' ? e.auto : f === 'CAUSAL' ? /^(CAUSAL|BIDIR|MEDIATES)$/.test(e.type) : e.type === f && !e.auto);
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const base = () => new URL('.', location.href).href;
const ease = t => 1 - Math.pow(1 - t, 3);

// Story beats for the tour (the reel's captions), per lens. Each can filter links and/or focus a parameter.
const TOURS = {
  // Any lens without its own script: overview → what works → what does not → the strongest points → live intake.
  generic: D => { const top = [...D.nodes].filter(n => n.grade === 'A').sort((a, b) => (b.w || 0) - (a.w || 0)).slice(0, 3);
    return [{ k: `${D.domains.length} domains · one ring`, t: D.title, s: `${D.nodes.length} parameters, ${D.edges.length} typed, evidence-graded links`, f: 'ALL' },
      { k: 'Filter · treats & protects', t: 'What actually works', s: (D.treatment || []).filter(x => x.g === 'A').slice(0, 4).map(x => x.n).join(' · '), f: 'TREATS' },
      { k: 'Filter · non-linking', t: 'What the evidence says does not work', s: D.edges.filter(e => e.type === 'NULL').slice(0, 3).map(e => e.note).filter(Boolean).join(' · '), f: 'NULL' },
      ...top.map(n => ({ k: `${n.label} · grade A`, t: n.label, s: (n.desc || '').slice(0, 140), n: n.id })),
      { k: 'Research intake · live', t: 'The ring keeps growing', s: 'New reviews and trials are linked to the parameters they name, every few hours', f: 'AUTO' }]; },
  // A condition's full orbit: overview → the most-studied point of each main domain → treatment links → live loop.
  orbit: D => { const top = d => [...D.nodes].filter(n => n.d === d).sort((a, b) => (b.c ?? b.w * 1e5) - (a.c ?? a.w * 1e5))[0];
    return [{ k: `${new Set(D.nodes.map(n => n.d)).size} domains · one orbit`, t: D.title, s: D.sub, f: 'ALL' },
      ...['CA', 'GN', 'EN', 'SX', 'DX', 'TX', 'PV', 'CO'].map(top).filter(Boolean).map(n => ({ k: (D.domains.find(x => x[0] === n.d) || [])[1] || '', t: n.label, s: n.meta || '', n: n.id })),
      { k: 'Links · treats', t: 'Treatments ↔ outcomes', s: 'Parameters studied together in papers on ' + D.title, f: 'TREATS' },
      { k: 'Research loop · live', t: 'The orbit keeps growing', s: 'New reviews and trials link to every parameter they name', f: 'AUTO' }]; },
  health: D => [
    { k: `${D.domains.length} domains · one ring`, t: 'Determinants → risks → burden → care → outcomes', s: `${D.nodes.length} parameters, ${D.edges.length} typed, evidence-graded links`, f: 'ALL' },
    { k: 'Filter · treats & protects', t: 'What actually improves health', s: D.treatment.filter(x => x.g === 'A').slice(0, 4).map(x => x.n).join(' · '), f: 'TREATS' },
    { k: 'Filter · non-linking', t: 'What the evidence says does not work', s: D.edges.filter(e => e.type === 'NULL').slice(0, 3).map(e => e.note).filter(Boolean).join(' · '), f: 'NULL' },
    { k: 'Surgical safety checklist · grade A', t: 'Deaths 1.5% → 0.8%', s: 'Complications 11% → 7% (Haynes 2009, NEJM)', n: 'qsf_check' },
    { k: 'Out-of-pocket spending · every driver lit', t: '39.4% of India’s health spend', s: 'Stock-outs, private dominance, PHC bypass and waits all feed it', n: 'fin_oop' },
    { k: 'High blood pressure · grade A', t: '1.4 billion people, 1 in 5 controlled', s: 'Diet, obesity → BP → CVD, stroke, CKD; CHWs and protocols treat it', n: 'rsk_bp' },
    { k: 'Research intake · live', t: 'The ring keeps growing', s: 'New reviews and trials are linked to the parameters they name, every two hours', f: 'AUTO' },
  ],
  conditions: D => {
    const lead = [...D.nodes].filter(n => n.g > 300).sort((a, b) => b.share - a.share).slice(0, 3);
    return [
      { k: `${D.nodes.length} conditions · ${D.domains.length - 1} systems · one ring`, t: 'Every condition, India to global', s: `${D.edges.length} graded links · bars = research volume 2016–26 · colour = India’s share`, f: 'ALL' },
      { k: 'Filter · causal', t: 'What drives what', s: 'Obesity → diabetes → kidneys, eyes, nerves, heart', f: 'CAUSAL' },
      { k: 'Diabetes, type 2 · most connected', t: 'One condition, a dozen downstream', s: 'Tuberculosis, CKD, retinopathy, stroke, dementia, mucormycosis', n: 'diabetes-mellitus-type-2' },
      { k: 'Tuberculosis · India', t: 'NTEP: the world’s largest TB burden', s: 'Driven by undernutrition, diabetes, HIV, silica and tobacco', n: 'tuberculosis' },
      { k: 'View · India', t: 'Where India leads research', s: lead.map(n => `${n.label} ${(n.share * 100).toFixed(0)}%`).join(' · '), geo: 'in', f: 'ALL' },
      { k: 'Go deeper', t: 'Superficial to deepest', s: 'Open any condition, then “Open as ring” to drill through the full MeSH hierarchy', f: 'ALL', geo: 'world' },
      { k: 'Research intake · live', t: 'The ring keeps growing', s: 'New reviews and trials are linked to the conditions they name', f: 'AUTO' },
    ];
  },
};

export async function matrixPage(rest = []) {
  const view = document.getElementById('view');
  // #matrix, #matrix/<lens>, #matrix/<lens>/<id>, or the older #matrix/<health id>.
  if (rest[0] === 'orbit') { // #matrix/orbit/<ring id | mesh-D… | q-text>: one condition's full orbit
    const root = h('div', { class: 'mx' }, h('div', { class: 'mx-load' }, h('span', { class: 'spinner' }), ' Assembling the orbit…'));
    view.replaceChildren(root);
    try { const condD = await loadCond(); const cond = await condFromKey(decodeURIComponent(rest[1] || ''), condD);
      if (cond) { await openOrbit(cond, [{ label: condD.title, D: condD }]); return; }
      build(root, condD, '');
    } catch (e) { root.replaceChildren(h('div', { class: 'empty' }, 'Could not open the orbit: ' + e.message)); }
    return;
  }
  let lensId = store.get('mxLens', 'health'), deep = rest[0] || '';
  if (LENSES.some(l => l.id === rest[0])) { lensId = rest[0]; deep = rest[1] || ''; }
  else if (deep) lensId = 'health';
  if (!LENSES.some(l => l.id === lensId)) lensId = 'health';
  store.set('mxLens', lensId);
  const lens = LENSES.find(l => l.id === lensId);
  const root = h('div', { class: 'mx' }, h('div', { class: 'mx-load' }, h('span', { class: 'spinner' }), ' Loading the matrix…'));
  view.replaceChildren(root);
  let D;
  try { D = await (await fetch(lens.file, { cache: 'no-cache' })).json(); }
  catch (e) { root.replaceChildren(h('div', { class: 'empty' }, 'Could not load the matrix data: ' + e.message)); return; }
  if (D.metric && store.get('mxRingAll', false)) { root.replaceChildren(h('div', { class: 'mx-load' }, h('span', { class: 'spinner' }), ' Putting every condition on the ring…')); D = await expandAll(D).catch(() => D); }
  build(root, D, deep);
}

// Switch lens (optionally focusing a node there) without leaving the page.
function openLens(id, node) { location.hash = '#matrix/' + id + (node ? '/' + encodeURIComponent(node) : ''); }

// MeSH hierarchy (data/mesh_tree.json, MeSH 2026): loaded once, only when someone goes deeper.
let meshP = null;
function meshTree() {
  meshP ??= fetch('data/mesh_tree.json').then(r => r.json()).then(j => { const byTree = new Map(); for (const [id, [name, trees]] of Object.entries(j.d)) for (const t of trees.split('|')) byTree.set(t, { id, name, tree: t }); return byTree; });
  return meshP;
}
function meshKids(byTree, tree) { const out = [], depth = tree.split('.').length + 1; for (const [t, v] of byTree) if (t.startsWith(tree + '.') && t.split('.').length === depth) out.push(v); return out.sort((a, b) => a.name.localeCompare(b.name)); }
function meshSize(byTree, tree) { let n = 0; for (const t of byTree.keys()) if (t.startsWith(tree + '.')) n++; return n; }
const altTerms = n => { const o = [n]; const m = n.match(/^(.+?), (.+)$/); const inv = m ? `${m[2]} ${m[1]}` : n; if (inv !== n) o.push(inv); if (/Neoplasms$/.test(inv)) o.push(inv.replace(/ Neoplasms$/, ' cancer')); return o; };
// Every MeSH disease heading (C tree + F03 mental disorders) by descriptor id: the Conditions lens can centre any of them.
let disP = null;
function diseaseIndex() {
  disP ??= meshTree().then(byTree => { const m = new Map(); for (const v of byTree.values()) { if (!/^(C|F03)/.test(v.tree)) continue; const e = m.get(v.id) || { id: v.id, name: v.name, trees: [] }; e.trees.push(v.tree); m.set(v.id, e); } return m; });
  return disP;
}
const normT = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// Everyday and rare-disease names → a disease entry (and its MeSH id) via Open Targets' search (EFO/MONDO/Orphanet).
async function otResolve(text) {
  const body = { query: 'query($q:String!){search(queryString:$q,entityNames:["disease"],page:{index:0,size:5}){hits{id name object{... on Disease{dbXRefs synonyms{terms}}}}}}', variables: { q: text } };
  const r = await fetch('https://api.platform.opentargets.org/api/v4/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const hits = (await r.json())?.data?.search?.hits || [];
  // Open Targets search is fuzzy: keep a hit only when its name or a listed synonym really matches the text typed
  const k = normT(text), kw = k.split(' ').filter(w => w.length > 2);
  const fits = t => { const n = normT(t), nw = n.split(' ').filter(w => w.length > 2); return n === k || (kw.length && kw.every(w => nw.includes(w))) || (nw.length && nw.some(w => w.length > 3) && nw.every(w => kw.includes(w))); };
  return hits.filter(x => [x.name, ...(x.object?.synonyms || []).flatMap(s => s.terms || [])].some(fits)).map(x => ({ name: x.name, mesh: (x.object?.dbXRefs || []).filter(d => /^MESH:D\d+$/i.test(d)).map(d => d.split(':')[1].toUpperCase()) }));
}
// A sub-ring for one MeSH branch: its children are the domains, their children the points on the ring.
async function subRing(n, parentD, crumbs, { meshOnly = false } = {}) {
  const byTree = await meshTree();
  if (!meshOnly && /^(C|F03)/.test(n.tree || '')) { const v = byTree.get(n.tree); return openOrbit(await condFromNode({ label: n.label, mesh: v?.name, meshId: v?.id, tree: n.tree }), [...crumbs, { label: parentD.title, D: parentD }]); }
  const kids = meshKids(byTree, n.tree);
  if (!kids.length) { toast('This is already the deepest level in MeSH'); return; }
  const domains = [], nodes = [];
  kids.forEach((k, i) => { const code = 'K' + i; domains.push([code, k.name]); const g = meshKids(byTree, k.tree); const list = g.length ? g : [k];
    for (const x of list) { if (nodes.length >= 320) break; const size = meshSize(byTree, x.tree); nodes.push({ id: x.id + '@' + x.tree, d: code, label: x.name, mesh: x.name, tree: x.tree, terms: altTerms(x.name), grade: size ? 'B' : 'D', w: Math.min(1, 0.15 + Math.log10(1 + size) / 2.4), desc: `MeSH ${x.tree} · ${size} narrower term${size === 1 ? '' : 's'}` }); } });
  const D2 = { lens: 'tree', tree: true, title: n.label, center: n.label.toUpperCase().slice(0, 28), sub: `MeSH ${n.tree} · ${kids.length} branches · ${nodes.length} deeper terms`, domains, nodes, edges: [], sourceNote: 'Hierarchy: MeSH 2026 (U.S. National Library of Medicine). Bar length = number of narrower MeSH terms under each heading.' };
  const root = document.querySelector('#view .mx'); if (root) { build(root, D2, '', [...crumbs, { label: parentD.title, D: parentD }]); root.scrollIntoView({ block: 'start' }); }
}

// ---------- every MeSH disease heading on the Conditions ring (data/matrix/conditions_all.json: same counting rule)
// Category of a heading's MeSH tree → ring body system, used when no ring condition sits above it.
const CAT_DOM = { C01: 'INF', C04: 'NEO', C05: 'MSK', C06: 'DIG', C07: 'ORL', C08: 'RSP', C09: 'ENT', C10: 'NEU', C11: 'EYE', C12: 'REN', C13: 'MAT', C14: 'CVD', C15: 'BLD', C16: 'GEN',
  C17: 'SKN', C18: 'MET', C19: 'MET', C20: 'IMM', C21: 'ENV', C22: 'ENV', C23: 'ENV', C24: 'ENV', C25: 'INJ', C26: 'INJ', F03: 'MEN' };
let allP = null;
async function expandAll(base) {
  allP ??= fetch('data/matrix/conditions_all.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(e => { allP = null; throw e; });
  const [counts, idx] = await Promise.all([allP, diseaseIndex()]);
  const ringMesh = new Set(base.nodes.map(n => n.meshId).filter(Boolean));
  const gmax = Math.max(1, ...base.nodes.map(n => n.g || 0)), imax = Math.max(1, ...base.nodes.map(n => n.in || 0));
  const anchors = base.nodes.filter(n => n.tree && n.d !== 'LIT').sort((a, b) => b.tree.length - a.tree.length);
  const extra = [];
  for (const e of idx.values()) {
    if (ringMesh.has(e.id)) continue;
    const c = counts.d[e.id]; if (!c) continue;
    const [g, inn] = c; let anc = null, tree = e.trees[0];
    for (const a of anchors) { const t = e.trees.find(t => t.startsWith(a.tree + '.')); if (t) { anc = a; tree = t; break; } }
    const d = anc ? anc.d : CAT_DOM[tree.slice(0, 3)] || 'ENV', share = g ? inn / g : 0;
    extra.push({ id: 'mesh-' + e.id, d, label: e.name, mesh: e.name, meshId: e.id, tree, terms: altTerms(e.name), g, in: inn, share, anc, extra: true,
      w: Math.min(1, Math.log10(1 + g) / Math.log10(1 + gmax)), wIn: Math.min(1, Math.log10(1 + inn) / Math.log10(1 + imax)),
      desc: `${g.toLocaleString()} MeSH-indexed papers 2016–2026 · India-affiliated ${inn.toLocaleString()} (${(share * 100).toFixed(1)}%).${anc ? ' Sits under ' + anc.label + ' on the curated ring.' : ''}` });
  }
  // neighbours on the ring = neighbours in MeSH: order each body system by tree number
  const dOrd = Object.fromEntries(base.domains.map(([c], i) => [c, i]));
  const nodes = [...base.nodes, ...extra].sort((a, b) => (dOrd[a.d] ?? 99) - (dOrd[b.d] ?? 99) || String(a.tree || '~').localeCompare(String(b.tree || '~')));
  return { ...base, nodes, all: true, base, center: 'EVERY CONDITION', sub: `${nodes.length.toLocaleString()} conditions · every MeSH 2026 disease heading · ${base.nodes.length} curated with graded links`,
    sourceNote: base.sourceNote + ` All-conditions ring: ${extra.length.toLocaleString()} more MeSH disease headings counted the same way (Europe PMC, built ${counts.built}); only the ${base.nodes.length} curated conditions carry graded links.` };
}

// ---------- full orbit of one condition (matrixorbit.js)
let condP = null;
const loadCond = () => (condP ??= fetch(LENSES[1].file).then(r => r.json()).catch(e => { condP = null; throw e; }));
function ringOf(condD, label, meshId) {
  if (!condD) return null; const k = normT(label);
  return condD.nodes.find(n => (meshId && n.meshId === meshId)) || (k ? condD.nodes.find(n => normT(n.label) === k || normT(n.mesh) === k || (n.terms || []).some(t => normT(t) === k)) : null) || null;
}
function curatedFor(condD, id) {
  const by = Object.fromEntries(condD.nodes.map(n => [n.id, n]));
  return condD.edges.filter(e => e.s === id || e.t === id).map(e => { const o = by[e.s === id ? e.t : e.s]; return o && { id: o.id, label: o.label, mesh: o.mesh, meshId: o.meshId, tree: o.tree, type: e.type, grade: e.grade, note: e.note, dir: e.s === id ? 'out' : 'in' }; }).filter(Boolean);
}
// A node / MeSH heading / typed name → the condition an orbit is built for (ring node first, so curated links come along).
async function condFromNode(n) {
  const condD = await loadCond().catch(() => null);
  const ring = (n.ringId && condD?.nodes.find(x => x.id === n.ringId)) || ringOf(condD, n.label, n.meshId);
  const label = ring?.label || n.label, mesh = ring?.mesh || n.mesh || null, meshId = ring?.meshId || n.meshId || null;
  const terms = [...new Set([...(ring?.terms || []), ...(n.terms || []), label, ...(mesh ? altTerms(mesh) : [])].map(t => String(t).replace(/\(.*?\)/g, '').trim()).filter(t => t.length >= 3))]
    .sort((a, b) => (a.includes(',') ? 1 : 0) - (b.includes(',') ? 1 : 0)).slice(0, 4);
  return { key: ring ? ring.id : meshId ? 'mesh-' + meshId : 'q-' + normT(label).replace(/ /g, '-'), label, mesh, meshId, tree: ring?.tree || n.tree || null, terms, curated: ring ? curatedFor(condD, ring.id) : [] };
}
async function condFromKey(key, condD) {
  if (!key) return null;
  const ring = condD.nodes.find(n => n.id === key); if (ring) return condFromNode(ring);
  if (/^mesh-D\d+$/.test(key)) { const e = (await diseaseIndex()).get(key.slice(5)); return e ? condFromNode({ label: e.name, mesh: e.name, meshId: e.id, tree: e.trees[0] }) : null; }
  if (key.startsWith('q-')) return condFromNode({ label: key.slice(2).replace(/-/g, ' ') });
  return null;
}
async function openOrbit(cond, crumbs, { force = false } = {}) {
  const root = document.querySelector('#view .mx'); if (!root) return;
  root.replaceChildren(h('div', { class: 'mx-load' }, h('span', { class: 'spinner' }), ` Assembling the orbit of ${cond.label}…`));
  root.scrollIntoView({ block: 'start' });
  try {
    const [{ orbitData, ORBIT_COL, orbitPanels }, condD] = await Promise.all([import('./matrixorbit.js'), loadCond().catch(() => null)]);
    const ctx = { meshTree, meshKids, meshSize, ringIndex: (name, meshId) => { const r = ringOf(condD, name, meshId); return r && r.id !== cond.key ? r : null; },
      curatedAmong: list => { if (!condD) return []; const m = new Map(list.map(n => [n.ringId, n.id])); return condD.edges.filter(e => m.has(e.s) && m.has(e.t)).map(e => ({ s: m.get(e.s), t: m.get(e.t), type: e.type, grade: e.grade, note: (e.note ? e.note + ' · ' : '') + 'curated, Conditions lens' })); } };
    const D = await orbitData(cond, ctx, { force }); D.col = ORBIT_COL; D.panelsOf = orbitPanels;
    build(root, D, '', crumbs);
    history.replaceState(null, '', '#matrix/orbit/' + encodeURIComponent(cond.key));
  } catch (e) {
    const back = crumbs[crumbs.length - 1];
    root.replaceChildren(h('div', { class: 'empty' }, 'Could not assemble the orbit: ' + e.message, ' ', back ? h('button', { type: 'button', class: 'mx-b', onclick: () => build(root, back.D, '', crumbs.slice(0, -1)) }, '← ' + back.label) : ''));
  }
}

function build(root, D, deep, crumbs = []) {
  const real = LENSES.some(l => l.id === D.lens);
  const ZMAX = D.nodes.length > 600 ? Math.min(80, D.nodes.length / 70) : 5, big = D.nodes.length > 1500;
  let geo = 'world';
  const bw0 = n => D.metric && n.g != null ? (geo === 'in' ? n.wIn : n.w) : (n.w || 0.4);
  const colOf = n => D.col && D.col[n.d] ? D.col[n.d] : D.metric && n.g != null ? (geo === 'in' ? '#ff9933' : shareCol(n.share)) : (GRADE_COL[n.grade] || C.mute);
  const metaOf = n => D.orbit && n.meta && n.d !== 'LIT' ? n.meta : n.grade === 'L' ? (n.design || 'live study') + ' · auto-linked' : D.metric && n.g != null ? `${n.g.toLocaleString()} papers 2016–26 · India ${(n.share * 100).toFixed(1)}%` : D.tree ? `MeSH ${n.tree}` : 'grade ' + n.grade;
  const sumG = D.metric ? D.nodes.reduce((a, n) => a + (n.g || 0), 0) : 0, sumIn = D.metric ? D.nodes.reduce((a, n) => a + (n.in || 0), 0) : 0;
  // ---------- graph
  const domOrder = D.domains.map(d => d[0]), domName = Object.fromEntries(D.domains);
  let nodes = [], edges = [], byId = {}, lit = [];
  const index = () => {
    nodes = [...D.nodes, ...lit.map(x => x.node)].sort((a, b) => domOrder.indexOf(a.d) - domOrder.indexOf(b.d));
    edges = [...D.edges, ...lit.flatMap(x => x.edges)];
    byId = {}; nodes.forEach((n, i) => { n.i = i; n.out = []; n.inn = []; byId[n.id] = n; });
    edges = edges.filter(e => byId[e.s] && byId[e.t]);
    edges.forEach(e => { e.S = byId[e.s]; e.T = byId[e.t]; e.S.out.push(e); e.T.inn.push(e); if (e.ph == null) e.ph = Math.random(); });
    layout();
  };
  // Angles: domains in order with a small gap between them.
  let doms = [];
  const layout = () => {
    const gap = 0.014, used = new Set(nodes.map(n => n.d)), nd = domOrder.filter(d => used.has(d)).length;
    const step = (Math.PI * 2 - gap * nd) / Math.max(1, nodes.length);
    let a = -Math.PI / 2, cur = null; doms = [];
    for (const n of nodes) {
      if (n.d !== cur) { if (cur) doms[doms.length - 1].a1 = a - step / 2; a += gap; cur = n.d; doms.push({ d: n.d, a0: a - step / 2, n: 0 }); }
      n.a = a; n.step = step; doms[doms.length - 1].n++; a += step;
    }
    if (doms.length) doms[doms.length - 1].a1 = a - step / 2;
  };
  index();

  // ---------- DOM
  const cv = h('canvas', { class: 'mx-cv', 'aria-label': `Radial atlas: ${D.nodes.length} parameters in ${D.domains.length} domains on a ring, typed links as chords inside, evidence weight as bars outside` });
  const tip = h('div', { class: 'mx-tip', hidden: true });
  const cap = h('div', { class: 'mx-cap' });
  const corner = h('div', { class: 'mx-corner' }, 'hover a parameter · click to open · click a domain to zoom · drag / scroll');
  const legend = h('div', { class: 'mx-legend' }, ...[['CAUSAL', 'causal'], ['TREATS', 'treats / protects'], ['MEASURES', 'measures'], ['HARMS', 'harms'], ['NULL', 'tested: no link'], ['AUTO', 'live study link']].map(([t, l]) => h('span', {}, h('i', { style: `background:${TYPE_COL[t]}` }), l)));
  const stat = (id, label) => h('div', { class: 'mx-stat' }, h('small', {}, label), h('b', { id }, '0'), h('div', { class: 'mx-bar' }, h('i')));
  // [id, label, value(), max(), format]
  const STATS = D.metric ? [['mxN', 'Conditions', () => D.nodes.length, () => D.nodes.length], ['mxE', 'Graded links', () => D.edges.length, () => D.edges.length], ['mxD', 'Body systems', () => D.domains.length - 1, () => 30],
      ['mxX', 'Papers 2016–26', () => sumG, () => sumG, fmtN], ['mxA', 'India share', () => sumG ? 100 * sumIn / sumG : 0, () => 20, v => v.toFixed(1) + '%'], ['mxL', 'Live studies', () => liveTotal, () => Math.max(500, liveTotal)]]
    : D.orbit ? [['mxN', 'Parameters', () => D.nodes.length, () => 220], ['mxE', 'Links', () => D.edges.length, () => Math.max(40, D.edges.length)], ['mxD', 'Domains', () => new Set(D.nodes.map(n => n.d)).size, () => 16],
      ['mxX', 'Papers', () => D.total || 0, () => D.total || 1, fmtN], ['mxA', 'Drugs & candidates', () => D.drugCount || 0, () => Math.max(20, D.drugCount || 0)], ['mxL', 'Live studies', () => liveTotal, () => 40]]
    : D.tree ? [['mxN', 'Deeper terms', () => D.nodes.length, () => 320], ['mxD', 'Branches', () => D.domains.length, () => 60]]
    : [['mxN', 'Parameters', () => D.nodes.length, () => D.nodes.length], ['mxE', 'Links', () => D.edges.length, () => D.edges.length], ['mxD', 'Domains', () => D.domains.length, () => 40], ['mxX', 'Non-links', () => D.edges.filter(e => e.type === 'NULL').length, () => 40], ['mxA', 'Grade A', () => D.nodes.filter(n => n.grade === 'A').length, () => D.nodes.length], ['mxL', 'Live studies', () => liveTotal, () => Math.max(500, liveTotal)]];
  const head = h('header', { class: 'mx-head' + (STATS.length < 6 ? ' few' : '') },
    h('div', { class: 'mx-brand' }, h('small', {}, 'Evidara · MATRIX'), h('b', {}, D.title), h('span', {}, D.sub)),
    ...STATS.map(([id, label]) => stat(id, label)));
  if (crumbs.length) head.querySelector('.mx-brand small').textContent = 'Evidara · MATRIX · ' + crumbs.map(c => c.label).join(' › ');
  const q = h('input', { type: 'search', class: 'mx-q', placeholder: 'Find a parameter, e.g. out-of-pocket, ASHA, AMR', list: 'mxList', autocomplete: 'off', 'aria-label': 'Find a parameter' });
  const dl = h('datalist', { id: 'mxList' });
  const fBtns = FILTERS.filter(([f]) => f === 'ALL' || (f === 'AUTO' ? real : D.edges.some(e => passF(e, f)))).map(([f, l]) => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': f === 'ALL' ? 'true' : 'false', dataset: { f }, onclick: () => setFilter(f) }, l));
  const bTour = h('button', { type: 'button', class: 'mx-b', 'aria-pressed': 'false', onclick: () => tour.on ? stopTour() : startTour() }, '▶ Tour');
  const bOrbit = h('button', { type: 'button', class: 'mx-b', 'aria-pressed': reduce() ? 'false' : 'true', onclick: () => { orbit = !orbit; bOrbit.setAttribute('aria-pressed', String(orbit)); } }, 'Orbit');
  const bReset = h('button', { type: 'button', class: 'mx-b', onclick: () => { stopTour(); unlock(); camTo({ zoom: 1, px: 0, py: 0 }); setFilter('ALL'); } }, 'Reset');
  const bFull = h('button', { type: 'button', class: 'mx-b', title: 'Full screen', onclick: () => { const s = stage; document.fullscreenElement ? document.exitFullscreen() : s.requestFullscreen?.().catch(() => {}); } }, '⛶');
  const bShare = h('button', { type: 'button', class: 'mx-b', onclick: () => shareMx(lock) }, 'Share');
  const lensSel = h('select', { class: 'mx-q mx-lens', 'aria-label': 'Lens' }, ...LENSES.map(l => h('option', { value: l.id, selected: l.id === D.lens }, l.label)), D.tree ? h('option', { value: '', selected: true }, 'MeSH · ' + D.title) : D.orbit ? h('option', { value: '', selected: true }, 'Orbit · ' + D.title) : '');
  lensSel.addEventListener('change', () => { if (lensSel.value) openLens(lensSel.value); });
  const geoBtns = D.metric ? [['world', 'World'], ['in', 'India']].map(([g, l]) => h('button', { type: 'button', class: 'mx-b mx-geo', 'aria-pressed': String(g === geo), dataset: { g }, onclick: () => setGeo(g) }, l)) : [];
  const back = crumbs.length ? h('button', { type: 'button', class: 'mx-b', onclick: () => { const c = crumbs[crumbs.length - 1]; build(root, c.D, '', crumbs.slice(0, -1)); if (LENSES.some(l => l.id === c.D.lens)) history.replaceState(null, '', '#matrix/' + c.D.lens); else if (c.D.orbit) history.replaceState(null, '', '#matrix/orbit/' + encodeURIComponent(c.D.key)); } }, '← ' + crumbs[crumbs.length - 1].label.slice(0, 32)) : '';
  const setAll = async on => { store.set('mxRingAll', on); const b0 = D.base || D; if (!on) return build(root, b0, '', crumbs);
    root.replaceChildren(h('div', { class: 'mx-load' }, h('span', { class: 'spinner' }), ' Putting every condition on the ring…'));
    try { build(root, await expandAll(b0), '', crumbs); } catch (e) { toast('Could not load every condition: ' + e.message); build(root, b0, '', crumbs); } };
  const ringBtns = D.metric ? [h('label', {}, 'Ring'), h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(!D.all), title: 'The curated conditions with graded links', onclick: () => D.all && setAll(false) }, `Curated ${(D.base || D).nodes.length}`),
    h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(!!D.all), title: 'Every MeSH 2026 disease heading on one ring', onclick: () => !D.all && setAll(true) }, D.all ? `All ${D.nodes.length.toLocaleString()}` : 'All conditions')] : [];
  const tools = h('div', { class: 'mx-tools', role: 'toolbar', 'aria-label': 'Matrix filters' }, back, h('label', {}, 'Lens'), lensSel, ...ringBtns, ...(geoBtns.length ? [h('label', {}, 'Bars'), ...geoBtns] : []), h('label', {}, 'Find'), q, dl, h('span', { class: 'mx-sep' }), h('label', {}, 'Links'), ...fBtns, h('span', { class: 'mx-sep' }), bTour, bOrbit, bReset, bFull);
  const zoomBtns = h('div', { class: 'mx-zoom' }, h('button', { type: 'button', class: 'mx-b', 'aria-label': 'Zoom in', onclick: () => camTo({ zoom: Math.min(ZMAX, camT.zoom * 1.35) }) }, '+'), h('button', { type: 'button', class: 'mx-b', 'aria-label': 'Zoom out', onclick: () => camTo({ zoom: Math.max(0.7, camT.zoom / 1.35) }) }, '−'));
  const bCentre = h('button', { type: 'button', class: 'mx-b mx-centre', hidden: true, onclick: () => goBoard() }, '◎ Centred dashboard ↓');
  const stage = h('div', { class: 'mx-stage' }, cv, tip, cap, corner, legend, zoomBtns, bCentre);
  const side = h('aside', { class: 'mx-side', 'aria-hidden': 'true', 'aria-label': 'Parameter details' });
  const panels = h('div', { class: 'mx-grid' });
  const focusBox = h('div', { class: 'mx-focus', hidden: true, 'aria-live': 'polite' });
  const bottom = h('div', { class: 'mx-bottom' }, h('span', { class: 'mx-dim' }, 'Share this view'), bShare, h('button', { type: 'button', class: 'mx-b', onclick: async () => { await copyText(base() + 'app.html#matrix/' + (D.orbit ? 'orbit/' + encodeURIComponent(D.key) : real ? D.lens + (lock ? '/' + encodeURIComponent(lock.id) : '') : '')); toast('Link copied'); } }, 'Copy link'));
  const foot = h('p', { class: 'mx-note' }, D.sourceNote, ' Live studies are found and linked automatically by title/abstract terms — read the study before citing. Educational reference, not individual medical advice.');
  root.className = 'mx'; root.replaceChildren(head, tools, stage, focusBox, panels, foot, bottom, side);
  D.nodes.forEach(n => dl.append(h('option', { value: n.label })));
  if (D.metric) q.placeholder = 'Find a condition, e.g. tuberculosis, thalassemia, snake bites';
  else if (D.findHint) q.placeholder = 'Find a parameter, ' + D.findHint;
  if (D.metric) foot.prepend(h('span', { class: 'mx-key' }, h('i', { style: `background:${shareCol(0)}` }), ' low India share ', h('i', { style: `background:${shareCol(0.12)}` }), ' ≥12% of papers India-affiliated · '));

  // ---------- header stats (count-up)
  const setStats = () => {
    for (const [k, , vf, mf, fmt = v => String(Math.round(v))] of STATS) {
      const val = vf(), el = root.querySelector('#' + k), bar = el.parentElement.querySelector('.mx-bar i'), from = +(el.dataset.v || 0);
      el.dataset.v = val;
      let t0 = null; const st = t => { t0 ??= t; const p = reduce() ? 1 : Math.min(1, (t - t0) / 1200); el.textContent = fmt(from + (val - from) * ease(p)); if (p < 1) requestAnimationFrame(st); };
      requestAnimationFrame(st); bar.style.width = (100 * Math.min(1, val / Math.max(1, mf()))).toFixed(1) + '%';
    }
  };
  let liveTotal = 0; setStats();

  // ---------- camera + state
  const cam = { rot: 0, zoom: 1, px: 0, py: 0 }, camT = { ...cam };
  let anim = null; // {from,to,t0,dur}
  const camTo = (to, dur = 900) => { Object.assign(camT, to); anim = reduce() ? null : { from: { ...cam }, to: { ...camT }, t0: performance.now(), dur }; if (!anim) Object.assign(cam, camT); };
  let orbit = !reduce(), filter = 'ALL', hover = null, lock = null, hoverDom = null, W = 0, H = 0, R = 0, L = 46, dpr = 1;
  const born = new Map(); // live node id -> time it appeared (pulse)

  function setGeo(g) { geo = g; root.querySelectorAll('.mx-geo').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === g))); }
  const setFilter = f => { filter = f; fBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === f))); };
  const geom = () => {
    const r = stage.getBoundingClientRect(); dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    // Ring radius so that bars + domain ring + codes always fit; L = longest evidence bar.
    const m = Math.min(W, H); R = Math.max(70, Math.min(m * 0.34, (m / 2 - 46) / 1.38)); L = Math.min(46, R * 0.35);
  };
  const ro = new ResizeObserver(geom); ro.observe(stage); geom();
  let onScreen = true;
  const vis = new IntersectionObserver(es => { onScreen = es[es.length - 1].isIntersecting; }); vis.observe(stage);

  // Focus a parameter: rotate it to face right, zoom in and shift the centre left (the reel's fan view).
  // The node lands at ~58% of the visible width (the side panel covers the right of wide screens), so its name fits.
  const focusPos = (z, withSide) => { const vis = withSide && innerWidth > 900 ? Math.max(W * 0.45, W - 440) : W; return { px: vis * 0.58 - W / 2 - R * z, py: 0 }; };
  const focusNode = (n, { open = true, quiet = false } = {}) => {
    lock = n; hover = null; const z = big ? Math.min(ZMAX, (W < 640 ? 12 : 9) / Math.max(1e-4, n.step * R)) : W < 640 ? 1.9 : 2.3; // dense ring: zoom until neighbours' names fit
    let target = -n.a; while (target - cam.rot > Math.PI) target -= 2 * Math.PI; while (target - cam.rot < -Math.PI) target += 2 * Math.PI;
    camTo({ rot: target, zoom: z, ...focusPos(z, open) }, 1100);
    if (!quiet) showCap(`${n.d === 'LIT' ? 'Live study' : domName[n.d]} · ${metaOf(n)}`, n.label, n.india || n.desc || '');
    if (open) openSide(n);
    if (n.d !== 'LIT' && !D.orbit) { renderFocus(focusBox, n, FX); bCentre.hidden = false; }
    if (real) history.replaceState(null, '', '#matrix/' + D.lens + '/' + encodeURIComponent(n.id));
  };
  const focusDom = d => { const g = doms.find(x => x.d === d); if (!g) return; const mid = (g.a0 + g.a1) / 2, z = W < 640 ? 1.7 : 2;
    let target = -mid; while (target - cam.rot > Math.PI) target -= 2 * Math.PI; while (target - cam.rot < -Math.PI) target += 2 * Math.PI;
    camTo({ rot: target, zoom: z, ...focusPos(z, false) }, 1000); showCap(`${g.n} parameters`, domName[d] || d, ''); };
  const unlock = () => { lock = null; closeSide(); hideCap(); focusBox.hidden = true; focusBox.replaceChildren(); bCentre.hidden = true; if (real && location.hash.startsWith('#matrix/')) history.replaceState(null, '', '#matrix/' + D.lens); };
  // Context for the centred dashboard (matrixfocus.js). Clicking a point there re-centres without the side panel.
  const goBoard = () => { closeSide(); focusBox.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'start' }); };
  const FX = { D, get byId() { return byId; }, domName, get lit() { return lit; }, C, TYPE_COL, GRADE_COL, GRADE_TXT, shareCol, real,
    focus: o => { const t = byId[o.id] || o; if (t.virtual) openVirtual(t); else { focusNode(t, { open: false }); goBoard(); } }, openLens, subRing: x => subRing({ label: x.label, tree: x.tree }, D, crumbs),
    meshTree, meshKids, meshSize, communityFor: t => communityFor(t), LENSES, openOrbit: D.metric ? x => openOrbitOf(x) : null,
    openMesh: D.metric ? id => openMeshId(id) : null };

  async function openOrbitOf(n) { stopTour(); await openOrbit(await condFromNode(n), [...crumbs, { label: D.title, D }]); }
  // ---------- every condition (Conditions lens): any MeSH disease heading, or any name, gets a centred board
  const ringByMesh = {}; for (const n of nodes) if (n.meshId) ringByMesh[n.meshId] = n;
  const virtualOf = e => {
    if (ringByMesh[e.id]) return ringByMesh[e.id];
    let anc = null;
    for (const n of nodes) if (n.tree && n.d !== 'LIT' && e.trees.some(t => t === n.tree || t.startsWith(n.tree + '.')) && (!anc || n.tree.length > anc.tree.length)) anc = n;
    const tree = (anc && e.trees.find(t => t.startsWith(anc.tree + '.'))) || e.trees[0];
    return { id: 'mesh-' + e.id, d: anc?.d || '', label: e.name, mesh: e.name, meshId: e.id, tree, terms: altTerms(e.name), out: [], inn: [], virtual: true, anc,
      desc: `MeSH ${tree}${anc ? ' · under ' + anc.label : ''}` };
  };
  const freeNode = (label, extra = {}) => ({ id: 'q-' + normT(label).replace(/ /g, '-'), d: '', label, terms: [...new Set([label, ...(extra.terms || [])])].slice(0, 4), out: [], inn: [], virtual: true, free: true, desc: 'Not a MeSH heading: counts and evidence come from title search', ...extra });
  function openVirtual(v) {
    if (!v) return;
    if (!v.virtual) { stopTour(); focusNode(v, { open: false }); goBoard(); return; }
    stopTour(); lock = null; closeSide();
    if (v.anc) { const z = W < 640 ? 1.5 : 1.8; let target = -v.anc.a; while (target - cam.rot > Math.PI) target -= 2 * Math.PI; while (target - cam.rot < -Math.PI) target += 2 * Math.PI; camTo({ rot: target, zoom: z, ...focusPos(z, false) }, 1000); }
    showCap(v.anc ? 'Under ' + v.anc.label : v.free ? 'Live board · title search' : 'MeSH heading', v.label, v.via || v.desc || '');
    renderFocus(focusBox, v, FX); bCentre.hidden = false;
    if (real) history.replaceState(null, '', '#matrix/' + D.lens + '/' + encodeURIComponent(v.id));
    goBoard();
  }
  async function openMeshId(id) { try { const e = (await diseaseIndex()).get(id); if (e) openVirtual(virtualOf(e)); else toast('That MeSH heading is not a disease heading'); } catch { toast('Could not load MeSH'); } }
  async function resolveCondition(raw) {
    const v = raw.trim(), k = normT(v); if (k.length < 2) return null;
    const ringHit = f => nodes.find(n => n.d !== 'LIT' && [n.label, ...(n.terms || [])].some(t => f(normT(t))));
    const r1 = ringHit(t => t === k); if (r1) return r1;
    const idx = await diseaseIndex();
    const meshHit = f => { for (const e of idx.values()) if (altTerms(e.name).some(t => f(normT(t)))) return e; return null; };
    const m1 = meshHit(t => t === k); if (m1) return virtualOf(m1);
    const r2 = ringHit(t => t.startsWith(k + ' ') || t.startsWith(k)); if (r2 && k.length >= 4) return r2;
    const m2 = meshHit(t => t.startsWith(k)); if (m2 && k.length >= 4) return virtualOf(m2);
    try {
      const hits = await otResolve(v);
      for (const hit of hits) for (const id of hit.mesh) { const e = idx.get(id); if (e) { const o = virtualOf(e); return o.virtual ? { ...o, via: `“${v}” → ${e.name} (matched by Open Targets)` } : o; } }
      if (hits[0]) return freeNode(hits[0].name, { terms: [hits[0].name, v], via: `Open Targets disease entry “${hits[0].name}” — not a MeSH heading, so counts use title search` });
    } catch { /* Open Targets unreachable: fall back to title search */ }
    const m3 = meshHit(t => t.includes(k)); if (m3 && k.length >= 5) return virtualOf(m3);
    return freeNode(v);
  }
  function buildEvery() {
    const fq = h('input', { type: 'search', class: 'mx-q mx-allq', placeholder: 'Filter 5,000+ conditions, e.g. dengue, sickle, fracture', 'aria-label': 'Filter every condition' });
    const brs = h('div', { class: 'mx-scen mx-allbr' });
    const list = h('div', { class: 'mx-kids mx-all' }, h('p', { class: 'mx-dim' }, 'Loading MeSH 2026…'));
    const stat = h('div', { class: 'mx-foot' });
    let br = '', idx = null, ft = 0;
    const draw = () => {
      if (!idx) return; const k = normT(fq.value);
      const all = [...idx.values()].filter(e => (!br || e.trees.some(t => t === br || t.startsWith(br + '.'))) && (!k || normT(e.name).includes(k))).sort((a, b) => a.name.localeCompare(b.name));
      list.replaceChildren(...all.slice(0, 240).map(e => h('button', { type: 'button', class: 'mx-chip' + (ringByMesh[e.id] ? ' mx-onring' : ''), title: 'MeSH ' + e.trees[0] + (ringByMesh[e.id] ? ' · on the ring' : ''), onclick: () => openVirtual(virtualOf(e)) }, ringByMesh[e.id] ? '● ' + e.name : e.name)));
      stat.textContent = `${all.length.toLocaleString()} heading${all.length === 1 ? '' : 's'}${all.length > 240 ? ' — showing the first 240 A–Z, type to narrow' : ''} · ● = also on the ring`;
    };
    function pick(ev) { br = ev.currentTarget.dataset.v; brs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === br))); draw(); }
    const load = () => diseaseIndex().then(m => {
      idx = m; const cnt = {}, top = {};
      for (const e of m.values()) for (const t of e.trees) { const r = t.split('.')[0]; cnt[r] = (cnt[r] || 0) + 1; if (!t.includes('.')) top[t] = e.name; }
      brs.replaceChildren(h('button', { type: 'button', class: 'mx-b', 'aria-pressed': 'true', dataset: { v: '' }, onclick: pick }, `All · ${m.size.toLocaleString()}`),
        ...Object.keys(top).sort().map(t => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': 'false', dataset: { v: t }, onclick: pick }, `${top[t]} · ${cnt[t]}`)));
      draw();
    }).catch(() => list.replaceChildren(h('p', { class: 'mx-dim' }, 'Could not load MeSH.')));
    fq.addEventListener('input', () => { clearTimeout(ft); ft = setTimeout(draw, 150); });
    const sec = h('section', { class: 'mx-pn mx-wide', dataset: { k: 'every-condition' } }, h('h3', {}, 'Every condition', h('em', {}, 'MeSH 2026 · click any to centre it')), fq, brs, list, stat,
      h('div', { class: 'mx-foot' }, 'Not listed? Type any name in the Find box above (everyday or rare-disease names are matched through Open Targets); anything else still gets a live board from title search.'));
    new IntersectionObserver((es, o) => { if (es.some(x => x.isIntersecting)) { o.disconnect(); load(); } }, { rootMargin: '400px' }).observe(sec);
    return sec;
  }
  if (D.metric) {
    let sugT = 0;
    q.addEventListener('focus', () => { diseaseIndex().catch(() => {}); }, { once: true });
    q.addEventListener('input', () => { clearTimeout(sugT); sugT = setTimeout(async () => {
      const k = normT(q.value); if (k.length < 2) return;
      let idx; try { idx = await diseaseIndex(); } catch { return; }
      const ring = nodes.filter(n => n.d !== 'LIT' && normT(n.label).includes(k)).slice(0, 12).map(n => n.label);
      const starts = [], inside = [];
      for (const e of idx.values()) { const t = normT(e.name); if (ringByMesh[e.id]) continue; if (t.startsWith(k)) starts.push(e.name); else if (t.includes(k)) inside.push(e.name); if (starts.length > 40) break; }
      const opts = [...new Set([...ring, ...starts.sort((a, b) => a.length - b.length), ...inside.sort((a, b) => a.length - b.length)])].slice(0, 40);
      dl.replaceChildren(...opts.map(o => h('option', { value: o })));
      // beyond MeSH: Open Targets disease entries (EFO, MONDO, Orphanet rare diseases, HPO) for the same text
      if (k.length < 3) return; const asked = q.value;
      try {
        const body = { query: 'query($q:String!){search(queryString:$q,entityNames:["disease"],page:{index:0,size:10}){hits{name}}}', variables: { q: asked } };
        const r = await (await fetch('https://api.platform.opentargets.org/api/v4/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) })).json();
        if (q.value !== asked) return;
        const have = new Set(opts.map(normT)), more = (r?.data?.search?.hits || []).map(x => x.name).filter(nm => !have.has(normT(nm)) && normT(nm).includes(k.split(' ')[0]));
        dl.append(...more.slice(0, 10).map(o => h('option', { value: o, label: o + ' · Open Targets' })));
      } catch {}
    }, 160); });
    q.addEventListener('change', async () => {
      const v = q.value.trim(); if (!v) return;
      const o = await resolveCondition(v); if (!o) return;
      if (o.free && !o.via) toast(`“${v}” is not a MeSH heading — built a live board from title search`);
      openVirtual(o);
    });
  }

  // ---------- caption (reel style)
  let capT = 0;
  function showCap(k, t, s) { cap.replaceChildren(h('small', {}, k), h('b', {}, t), s ? h('span', {}, s) : ''); cap.classList.remove('in'); void cap.offsetWidth; cap.classList.add('in'); clearTimeout(capT); }
  function hideCap() { cap.classList.remove('in'); }

  // ---------- tour
  let beats = (TOURS[D.lens] || TOURS.generic)(D);
  const tour = { on: false, i: 0, t: 0 };
  function startTour() { stage.scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'nearest' }); beats = (TOURS[D.lens] || TOURS.generic)(D); tour.on = true; tour.i = -1; bTour.setAttribute('aria-pressed', 'true'); bTour.textContent = '■ Stop'; nextBeat(); }
  function stopTour() { if (!tour.on) return; tour.on = false; clearTimeout(tour.t); bTour.setAttribute('aria-pressed', 'false'); bTour.textContent = '▶ Tour'; }
  function nextBeat() {
    if (!tour.on) return; tour.i++;
    if (tour.i >= beats.length) { stopTour(); camTo({ zoom: 1, px: 0, py: 0 }); setFilter('ALL'); lock = null; hideCap(); return; }
    const b = beats[tour.i];
    setFilter(b.f || 'ALL'); if (b.geo) setGeo(b.geo);
    if (b.n && byId[b.n]) focusNode(byId[b.n], { open: false, quiet: true }); else { lock = null; camTo({ zoom: 1, px: 0, py: 0 }); }
    showCap(b.k, b.t, b.s);
    tour.t = setTimeout(nextBeat, reduce() ? 6000 : 5200);
  }

  // ---------- drawing
  const ctx = cv.getContext('2d');
  const dispFont = (getComputedStyle(document.body).getPropertyValue('--font-display') || '').trim() || 'system-ui, sans-serif';
  const P = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  const ctrl = (e) => { const [x1, y1] = P(e.S.a, R - 3), [x2, y2] = P(e.T.a, R - 3); let d = Math.abs(e.S.a - e.T.a); if (d > Math.PI) d = 2 * Math.PI - d; const k = 0.62 - 0.5 * (d / Math.PI); return [x1, y1, (x1 + x2) / 2 * k, (y1 + y2) / 2 * k, x2, y2]; };
  const qpt = (c, t) => { const u = 1 - t; return [u * u * c[0] + 2 * u * t * c[2] + t * t * c[4], u * u * c[1] + 2 * u * t * c[3] + t * t * c[5]]; };
  let last = performance.now(), raf = 0;
  function frame(now) {
    if (!cv.isConnected) { cancelAnimationFrame(raf); ro.disconnect(); pro.disconnect(); vis.disconnect(); clearInterval(poll); stopTour(); removeEventListener('keydown', onKey); return; }
    raf = requestAnimationFrame(frame);
    if (document.hidden || !onScreen) { last = now; return; }   // scrolled away: nothing to draw
    const dt = Math.min(64, now - last); last = now;
    if (anim) { const p = Math.min(1, (now - anim.t0) / anim.dur), e = ease(p); for (const k of ['rot', 'zoom', 'px', 'py']) cam[k] = anim.from[k] + (anim.to[k] - anim.from[k]) * e; if (p >= 1) anim = null; }
    else if (orbit && !lock && !hover && !drag && !tour.on) { cam.rot += dt * 0.00004; camT.rot = cam.rot; }
    // Draw only when something can have changed: a camera move, the slow orbit (about 30 fps is plenty for it),
    // moving particles on lit links, a new-study pulse, or any input (sig changes). Otherwise the ring costs nothing.
    const busy = anim || drag || born.size || ((lock || hover || filter !== 'ALL') && !reduce());
    const sig = [W, H, cam.rot.toFixed(5), cam.zoom, cam.px, cam.py, filter, hoverDom, hover?.id, lock?.id, geo, nodes.length, edges.length].join('|');
    if (!busy && sig === lastSig) return;
    if (!busy && !anim && now - lastDraw < 33 && sig.split('|').slice(3).join() === lastSig.split('|').slice(3).join()) return;
    for (const [id, t] of born) if (now - t > 4000) born.delete(id);
    lastSig = sig; lastDraw = now;
    draw(now);
  }
  let lastSig = '', lastDraw = 0;
  // The ring without its rotation-dependent text, drawn once into an image and then only rotated while the view is
  // otherwise unchanged (the idle orbit): hundreds of link curves and bars cost one drawImage per frame instead.
  let base = null, baseKey = '';
  const baseCv = document.createElement('canvas'), bctx = baseCv.getContext('2d');
  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const z = cam.zoom, focus = lock || hover;
    // Cache only the calm state (no focus, filter or pulse), where the whole ring fits the image.
    const calm = !focus && filter === 'ALL' && !born.size && !big;
    if (calm) {
      const ext = (R + L + 20) * z, side = Math.ceil(ext * 2 * dpr);
      const key = [W, H, dpr, R, L, z, hoverDom, geo, nodes.length, edges.length].join('|');
      if (key !== baseKey || !base) {
        baseCv.width = side; baseCv.height = side;
        bctx.setTransform(dpr, 0, 0, dpr, 0, 0); bctx.clearRect(0, 0, side, side);
        bctx.save(); bctx.translate(ext, ext); bctx.scale(z, z);
        drawBody(bctx, now, null, null); bctx.restore();
        base = baseCv; baseKey = key;
      }
      ctx.save(); ctx.translate(W / 2 + cam.px, H / 2 + cam.py); ctx.rotate(cam.rot);
      ctx.drawImage(base, -ext, -ext, ext * 2, ext * 2); ctx.restore();
      ctx.save(); ctx.translate(W / 2 + cam.px, H / 2 + cam.py); ctx.scale(z, z); ctx.rotate(cam.rot);
      drawLabels(now, null, null); ctx.restore();
      drawCentre(focus); return;
    }
    ctx.save(); ctx.translate(W / 2 + cam.px, H / 2 + cam.py); ctx.scale(z, z); ctx.rotate(cam.rot);
    const nb = focus ? new Set([focus.id, ...focus.out.map(e => e.t), ...focus.inn.map(e => e.s)]) : null;
    drawBody(ctx, now, focus, nb); drawLabels(now, focus, nb);
    ctx.restore(); drawCentre(focus);
  }
  function drawBody(ctx, now, focus, nb) {
    const z = cam.zoom, lw = 1 / z;
    // domain wedges + ring
    doms.forEach((g, i) => {
      ctx.beginPath(); ctx.arc(0, 0, R + 2, g.a0, g.a1); ctx.arc(0, 0, R + L + 12, g.a1, g.a0, true); ctx.closePath();
      ctx.fillStyle = g.d === hoverDom ? 'rgba(200,183,234,.10)' : g.d === 'LIT' ? 'rgba(182,156,255,.07)' : i % 2 ? 'rgba(255,255,255,.018)' : 'rgba(255,255,255,.035)'; ctx.fill();
      ctx.beginPath(); ctx.arc(0, 0, R + L + 16, g.a0 + 0.004, g.a1 - 0.004); ctx.strokeStyle = g.d === 'LIT' ? C.live : '#3a3a42'; ctx.lineWidth = 2 * lw; ctx.stroke();
    });
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.strokeStyle = '#2c2c33'; ctx.lineWidth = lw; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R * 0.22, 0, Math.PI * 2); ctx.strokeStyle = '#1f1f25'; ctx.stroke();
    // chords
    const hot = [];
    for (const e of edges) {
      const inF = passF(e, filter);
      let a, w;
      if (focus) { if (e.S === focus || e.T === focus) { a = 0.9; w = 1.6; hot.push(e); } else { a = inF ? 0.035 : 0.015; w = 0.6; } }
      else if (filter !== 'ALL') { if (inF) { a = 0.7; w = 1.2; hot.push(e); } else { a = 0.025; w = 0.5; } }
      else { a = e.auto ? 0.22 : ({ A: 0.32, B: 0.24, C: 0.18, D: 0.13, X: 0.3 }[e.grade] || 0.18); w = 0.7; }
      const c = ctrl(e); e.c = c;
      ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.quadraticCurveTo(c[2], c[3], c[4], c[5]);
      ctx.globalAlpha = a; ctx.strokeStyle = TYPE_COL[e.auto ? 'AUTO' : e.type] || '#999'; ctx.lineWidth = w * lw;
      if (e.type === 'NULL') ctx.setLineDash([4 * lw, 4 * lw]); ctx.stroke(); if (e.type === 'NULL') ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
    // flow particles along lit links (direction source → target)
    if (!reduce() && hot.length && hot.length < 260) for (const e of hot) {
      if (e.type === 'NULL') continue; const t = ((now / 1600) + e.ph) % 1, [x, y] = qpt(e.c, t);
      ctx.beginPath(); ctx.arc(x, y, 1.8 * lw, 0, Math.PI * 2); ctx.fillStyle = TYPE_COL[e.auto ? 'AUTO' : e.type]; ctx.fill();
    }
    // radial evidence bars + node dots
    const step = nodes.length ? nodes[0].step : 0.01, bw = Math.max(1, Math.min(6, step * R * 0.62)); let nodesDrawn; const kz = big ? Math.max(1, z / 2) : 1; // dense ring: bars and names keep their on-screen size when zoomed
    if (big) { // thousands of points: one path per colour, dots only when zoomed in
      const bk = new Map(), solo = [];
      for (const n of nodes) {
        if (n === focus || born.has(n.id)) { solo.push(n); continue; }
        if (z > 1.4 && !inView(n)) continue;
        const dim = nb && !nb.has(n.id), k = colOf(n) + (dim ? '|d' : '');
        let a = bk.get(k); if (!a) bk.set(k, a = []); a.push(n);
      }
      ctx.lineWidth = bw / Math.max(1, z * 0.7);
      for (const [k, list] of bk) {
        ctx.globalAlpha = k.endsWith('|d') ? 0.18 : 0.85; ctx.strokeStyle = k.replace('|d', ''); ctx.beginPath();
        for (const n of list) { const len = (6 + bw0(n) * L) / kz, cx = Math.cos(n.a), cy = Math.sin(n.a); ctx.moveTo(cx * (R + 5), cy * (R + 5)); ctx.lineTo(cx * (R + 5 + len), cy * (R + 5 + len)); }
        ctx.stroke();
        if (z > 6) { ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); for (const n of list) { const x = Math.cos(n.a) * R, y = Math.sin(n.a) * R; ctx.moveTo(x + 1.6 * lw, y); ctx.arc(x, y, 1.6 * lw, 0, Math.PI * 2); } ctx.fill(); }
      }
      nodesDrawn = solo;
    } else nodesDrawn = nodes;
    for (const n of nodesDrawn) {
      const dim = nb && !nb.has(n.id), len = (6 + bw0(n) * L) / kz, [cx, cy] = [Math.cos(n.a), Math.sin(n.a)];
      ctx.globalAlpha = dim ? 0.18 : n === focus ? 1 : 0.85; ctx.strokeStyle = colOf(n); ctx.lineWidth = bw * (n === focus ? 1.6 : 1) / Math.max(1, z * 0.7);
      ctx.beginPath(); ctx.moveTo(cx * (R + 5), cy * (R + 5)); ctx.lineTo(cx * (R + 5 + len), cy * (R + 5 + len)); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx * R, cy * R, (n === focus ? 3.2 : 1.6) * lw * Math.min(1.6, z), 0, Math.PI * 2); ctx.fillStyle = n === focus ? '#fff' : colOf(n); ctx.fill();
      const b = born.get(n.id); if (b && now - b < 4000) { const p = (now - b) / 4000; ctx.globalAlpha = 1 - p; ctx.beginPath(); ctx.arc(cx * R, cy * R, (4 + p * 26) * lw, 0, Math.PI * 2); ctx.strokeStyle = C.live; ctx.lineWidth = 1.5 * lw; ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
  }
  function drawLabels(now, focus, nb) {
    const z = cam.zoom, step = nodes.length ? nodes[0].step : 0.01, kz = big ? Math.max(1, z / 2) : 1;
    // labels: domain codes always; parameter names when zoomed in, or for the focus and its neighbours
    ctx.textBaseline = 'middle';
    const lab = (a, r, text, col, size, bold) => {
      ctx.save(); ctx.rotate(a); ctx.translate(r, 0); const flip = Math.cos(a + cam.rot) < 0; if (flip) ctx.rotate(Math.PI);
      ctx.scale(1 / z, 1 / z); // text at its real pixel size (tiny fonts in a zoomed canvas render as specks)
      ctx.font = `${bold ? 600 : 400} ${size}px ui-monospace, Menlo, Consolas, monospace`; ctx.fillStyle = col; ctx.textAlign = flip ? 'right' : 'left'; ctx.fillText(text, 0, 0); ctx.restore();
    };
    for (const g of doms) lab((g.a0 + g.a1) / 2, R + (L + 24) / kz, g.d === 'LIT' ? 'LIVE' : g.d, g.d === hoverDom ? C.bone : g.d === 'LIT' ? C.live : C.mute, 10, true);
    const showAll = z > 2.6 && step * R * z > 8; // only when names have room (the all-conditions ring needs deep zoom)
    for (const n of nodes) {
      const isF = n === focus, isN = nb && nb.has(n.id);
      if (!(isF || isN || showAll)) continue;
      if (!isF && !isN && !inView(n)) continue;
      const t = n.label.length > 42 ? n.label.slice(0, 40) + '…' : n.label;
      lab(n.a, R + (12 + bw0(n) * L + 4) / kz, t, isF ? '#fff' : isN ? C.fg : C.mute, isF ? 12 : 10, isF);
    }
  }
  function drawCentre(focus) {
    // centre text (not rotated)
    if (!focus || cam.zoom < 1.4) {
      ctx.save(); ctx.translate(W / 2 + cam.px, H / 2 + cam.py); ctx.textAlign = 'center'; ctx.fillStyle = C.bone;
      ctx.font = `700 ${Math.max(12, R * 0.07)}px ${dispFont}`; ctx.fillText(D.center || 'THE MATRIX', 0, -4);
      ctx.font = `${Math.max(9, R * 0.034)}px ui-monospace, Menlo, monospace`; ctx.fillStyle = C.mute;
      ctx.fillText(`${nodes.length} PARAMETERS · ${edges.length} LINKS`, 0, Math.max(14, R * 0.07)); ctx.restore();
    }
  }
  const inView = n => { const x = W / 2 + cam.px + Math.cos(n.a + cam.rot) * R * cam.zoom, y = H / 2 + cam.py + Math.sin(n.a + cam.rot) * R * cam.zoom; return x > -40 && x < W + 40 && y > -20 && y < H + 20; };

  // ---------- pointer
  const local = ev => { const r = cv.getBoundingClientRect(); const x = ev.clientX - r.left - W / 2 - cam.px, y = ev.clientY - r.top - H / 2 - cam.py; const rr = Math.hypot(x, y) / cam.zoom; let a = Math.atan2(y, x) - cam.rot; a = ((a + Math.PI / 2) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI / 2; return { rr, a, sx: ev.clientX - r.left, sy: ev.clientY - r.top }; };
  const angDist = (a, b) => { let d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
  const hit = ev => {
    const { rr, a } = local(ev);
    if (rr > R - 24 && rr < R + L + 14) { let best = null, bd = 1e9; for (const n of nodes) { const d = angDist(n.a, a); if (d < bd) { bd = d; best = n; } } if (best && bd < Math.max(best.step * 1.2, 0.02 / cam.zoom)) return { n: best }; }
    if (rr >= R + L + 14 && rr < R + L + 46) { const g = doms.find(g => angDist((g.a0 + g.a1) / 2, a) <= (g.a1 - g.a0) / 2 + 0.002); if (g) return { d: g.d }; }
    return {};
  };
  let drag = null;
  cv.addEventListener('pointerdown', ev => { drag = { x: ev.clientX, y: ev.clientY, a: local(ev).a, rot: cam.rot, px: cam.px, py: cam.py, moved: false, id: ev.pointerId }; });
  cv.addEventListener('pointermove', ev => {
    if (drag) {
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; cv.setPointerCapture?.(drag.id); cv.classList.add('drag'); stopTour(); }
      if (drag.moved) { anim = null; if (cam.zoom < 1.3 && !lock) { const a = local(ev).a; cam.rot += a - drag.a; camT.rot = cam.rot; } else { cam.px = drag.px + dx; cam.py = drag.py + dy; Object.assign(camT, { px: cam.px, py: cam.py }); } }
      return;
    }
    const r = hit(ev); hoverDom = r.d || null;
    const n = r.n || null; if (n !== hover) hover = lock ? null : n;
    cv.style.cursor = r.n || r.d ? 'pointer' : 'grab';
    if (r.n) { const { sx, sy } = local(ev); showTip(r.n, sx, sy); } else tip.hidden = true;
  });
  cv.addEventListener('pointerleave', () => { if (!drag) { hover = null; hoverDom = null; tip.hidden = true; } });
  const endDrag = ev => {
    if (!drag) return; const moved = drag.moved; drag = null; cv.classList.remove('drag');
    if (moved) return;
    const r = hit(ev); stopTour();
    if (r.n) focusNode(r.n); else if (r.d) focusDom(r.d); else if (lock) { unlock(); camTo({ zoom: 1, px: 0, py: 0 }); }
  };
  cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', () => { drag = null; cv.classList.remove('drag'); });
  cv.addEventListener('wheel', ev => {
    ev.preventDefault(); stopTour(); const { sx, sy } = local(ev), z0 = cam.zoom, z1 = Math.max(0.7, Math.min(ZMAX, z0 * Math.exp(-ev.deltaY * 0.0015)));
    const ox = sx - W / 2 - cam.px, oy = sy - H / 2 - cam.py; anim = null;
    cam.px -= ox * (z1 / z0 - 1); cam.py -= oy * (z1 / z0 - 1); cam.zoom = z1; Object.assign(camT, cam);
  }, { passive: false });
  function showTip(n, x, y) {
    const outs = n.out.length + n.inn.length;
    tip.innerHTML = `<h4>${esc(n.label)}</h4><div class="m">${esc(n.d === 'LIT' ? 'Live study' : domName[n.d])} · ${esc(metaOf(n))} · ${outs} link${outs === 1 ? '' : 's'}</div><p>${esc((n.india || n.desc || '').slice(0, 220))}</p>${n.ref ? `<div class="m">${esc(n.ref)}</div>` : ''}`;
    tip.hidden = false; const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(W - tw - 8, x + 16) + 'px'; tip.style.top = Math.min(H - th - 8, Math.max(8, y + 12)) + 'px';
  }
  if (!D.metric) q.addEventListener('change', () => { const v = q.value.trim().toLowerCase(); const n = nodes.find(n => n.label.toLowerCase() === v) || nodes.find(n => n.label.toLowerCase().includes(v)); if (n) { stopTour(); focusNode(n); } else if (v) toast('No parameter matches that'); });
  const onKey = e => { if (e.key === 'Escape' && (lock || side.classList.contains('open'))) { unlock(); camTo({ zoom: 1, px: 0, py: 0 }); } };
  addEventListener('keydown', onKey);

  // ---------- side panel
  function closeSide() { side.classList.remove('open'); side.setAttribute('aria-hidden', 'true'); }
  function openSide(n) {
    side.classList.add('open'); side.setAttribute('aria-hidden', 'false');
    const linkRow = (e, dir) => { const o = dir === 'out' ? e.T : e.S; return h('li', {}, h('span', { class: 'mx-ty', style: `color:${TYPE_COL[e.auto ? 'AUTO' : e.type]}` }, e.auto ? 'STUDY' : e.type), ' ', h('a', { href: '#matrix/' + encodeURIComponent(o.id), onclick: ev => { ev.preventDefault(); focusNode(o); } }, o.label), ' ', h('em', {}, e.auto ? 'auto' : e.grade), e.note ? h('small', {}, ' — ' + e.note) : ''); };
    const grp = (title, list, dir) => list.length ? h('section', {}, h('h4', {}, title, h('em', {}, String(list.length))), h('ul', { class: 'mx-links' }, ...list.slice(0, 60).map(e => linkRow(e, dir)))) : '';
    const curOut = n.out.filter(e => !e.auto), curIn = n.inn.filter(e => !e.auto);
    const liveEv = h('div', { class: 'mx-ev' }, h('p', { class: 'mx-dim' }, 'Loading studies…'));
    const comm = h('div', { class: 'mx-ev' });
    const terms = n.terms && n.terms.length ? n.terms : [n.label.replace(/\(.*?\)/g, '').trim()];
    const deepBox = h('div', { class: 'mx-deep' }, h('p', { class: 'mx-dim' }, 'Loading the hierarchy…'));
    const depthBox = h('div', { class: 'mx-depth' }, h('p', { class: 'mx-dim' }, 'Loading the depth map…'));
    if (real && !D.metric && n.d !== 'LIT') depthOnce().then(M => showDepth(n, depthBox, M));
    const intakeBox = h('div', { class: 'mx-intake' }, h('p', { class: 'mx-dim' }, 'Loading trials and trends…'));
    if (real && !D.metric && n.d !== 'LIT') showIntake(n, intakeBox);
    const canFollow = real && !D.metric && n.d !== 'LIT' && !D.orbit;
    const folB = canFollow ? h('button', { type: 'button', class: 'mx-b mx-follow', 'aria-pressed': String(MXF.has(D.lens, n.id)), title: 'Be told when new trials, papers, guidelines or retractions arrive for this parameter (kept in this browser only)' }, MXF.has(D.lens, n.id) ? '★ Following' : '☆ Follow') : '';
    if (canFollow) { MXF.markSeen(D.lens, n.id); folB.onclick = () => { const on = MXF.toggle(D.lens, n.id, n.label, D.title); folB.textContent = on ? '★ Following' : '☆ Follow'; folB.setAttribute('aria-pressed', String(on)); toast(on ? 'Following ' + n.label + '. New items show when you open Evidara.' : 'Stopped following ' + n.label); srcOnce('digest').then(paintFollowing); }; }
    const evScope = h('div', { class: 'mx-scen' }, ...[['world', 'Worldwide'], ['in', 'India-affiliated']].map(([v, l]) => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(v === 'world'), dataset: { v }, onclick: () => { evScope.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); runEv(v); } }, l)));
    side.replaceChildren(
      h('button', { type: 'button', class: 'mx-b mx-x', 'aria-label': 'Close', onclick: () => { unlock(); camTo({ zoom: 1, px: 0, py: 0 }); } }, '✕'),
      h('div', { class: 'mx-eye' }, n.d === 'LIT' ? 'Research intake · live' : domName[n.d]),
      h('h2', {}, n.label),
      D.metric && n.g != null ? h('div', { class: 'mx-chips' }, h('span', { class: 'mx-g', style: `border-color:${shareCol(n.share)};color:${shareCol(n.share)}` }, `India ${(n.share * 100).toFixed(1)}%`), h('span', { class: 'mx-dim' }, `${n.g.toLocaleString()} papers worldwide · ${n.in.toLocaleString()} India-affiliated (2016–26)`), h('span', { class: 'mx-dim' }, '· MeSH ' + n.tree))
      : D.tree ? h('div', { class: 'mx-chips' }, h('span', { class: 'mx-g' }, 'MeSH ' + n.tree), h('span', { class: 'mx-dim' }, n.desc || ''))
      : D.orbit && n.d !== 'LIT' ? h('div', { class: 'mx-chips' }, h('span', { class: 'mx-g', style: `border-color:${colOf(n)};color:${colOf(n)}` }, n.badge || 'Parameter'), h('span', { class: 'mx-dim' }, n.meta || ''))
      : h('div', { class: 'mx-chips' }, h('span', { class: 'mx-g', style: `border-color:${GRADE_COL[n.grade]};color:${GRADE_COL[n.grade]}` }, n.grade === 'L' ? (n.design || 'Study') : 'Grade ' + n.grade), h('span', { class: 'mx-dim' }, GRADE_TXT[n.grade] || ''), n.mod && n.mod !== 'NA' ? h('span', { class: 'mx-dim' }, '· modifiable: ' + n.mod) : '', n.indep && n.indep !== 'NA' ? h('span', { class: 'mx-dim' }, '· ' + n.indep) : ''),
      n.india ? h('p', { class: 'mx-in' }, h('b', {}, 'India · '), n.india) : '',
      n.desc && !D.metric && !D.tree ? h('p', {}, n.desc) : '', n.ref ? h('p', { class: 'mx-dim' }, 'Source: ' + n.ref) : '',
      n.d !== 'LIT' && !D.orbit ? h('p', {}, h('button', { type: 'button', class: 'mx-b mx-open', onclick: () => goBoard() }, '◎ Open the centred dashboard — every layer, superficial → deepest')) : '',
      D.orbit && n.cond ? h('p', {}, h('button', { type: 'button', class: 'mx-b mx-open', onclick: () => openOrbitOf(n) }, '◎ Open the full orbit of ' + n.label)) : '',
      D.orbit && n.d !== 'LIT' && n.terms?.length && !n.cond ? h('p', {}, h('a', { class: 'mx-b', target: '_blank', rel: 'noopener', href: 'https://europepmc.org/search?query=' + encodeURIComponent('(' + D.cond.terms.slice(0, 3).map(t => `TITLE_ABS:"${t}"`).join(' OR ') + ') AND (' + n.terms.slice(0, 3).map(t => `TITLE_ABS:"${t}"`).join(' OR ') + ')') }, `Papers on ${D.title} + ${n.label} ↗`)) : '',
      n.xref ? h('p', {}, h('button', { type: 'button', class: 'mx-b', onclick: () => openLens('health', n.xref) }, 'See it in the Health-system lens →')) : '',
      n.tree ? h('section', {}, h('h4', {}, 'Go deeper', h('em', {}, 'MeSH 2026 hierarchy')), deepBox) : '',
      folB ? h('p', {}, folB) : '',
      real && !D.metric && n.d !== 'LIT' ? h('section', {}, h('h4', {}, 'Depth map', h('em', {}, 'subtopics, surface → deep · grows every run')), depthBox) : '',
      real && !D.metric && n.d !== 'LIT' ? h('section', {}, h('h4', {}, 'Beyond the papers', h('em', {}, 'trials · funding · guidelines · safety · preprints · trend · automatic')), intakeBox) : '',
      n.d === 'LIT' && n.href ? h('p', {}, h('a', { class: 'mx-b mx-open', href: n.href }, 'Read this study in Evidara →')) : '',
      grp('Drives / acts on →', curOut, 'out'), grp('← Driven / acted on by', curIn, 'in'),
      n.d !== 'LIT' ? h('section', {}, h('h4', {}, 'Live evidence', h('em', {}, 'Europe PMC · reviews & trials, last 5 years')), evScope, liveEv) : grp('Linked parameters', n.out, 'out'),
      n.d !== 'LIT' ? h('section', {}, h('h4', {}, 'On Evidara', h('em', {}, 'community')), comm) : '',
      h('div', { class: 'mx-acts' },
        h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(terms[0])}` }, 'Research hub'),
        h('a', { class: 'mx-b', href: `#feed?q=${encodeURIComponent(terms[0])}` }, 'Explore papers'),
        h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(n.label)}&ask=1` }, 'Ask Evidara AI'),
        h('button', { type: 'button', class: 'mx-b', onclick: async () => { await copyText(base() + 'app.html#matrix/' + (real ? D.lens + '/' + encodeURIComponent(n.id) : '')); toast('Link copied'); } }, 'Copy link'),
        h('button', { type: 'button', class: 'mx-b', onclick: () => shareMx(n) }, 'Share')));
    side.scrollTop = 0;
    if (n.d === 'LIT') return;
    // Stored sweep results for this parameter, then a fresh Europe PMC search.
    const stored = lit.filter(x => x.item.links.includes(n.id)).map(x => x.item);
    const row = a => h('div', { class: 'mx-st' }, h('a', { href: a.href }, a.title), h('div', { class: 'mx-dim' }, [a.design, a.journal, a.year, a.cited ? a.cited + ' citations' : ''].filter(Boolean).join(' · ')));
    const query = terms.slice(0, 4).map(t => `"${t.replace(/"/g, '')}"`).join(' OR ');
    // Terms must be in the TITLE: abstracts of big trials list conditions (e.g. hypertension as a side effect) in passing.
    // Conditions use their MeSH heading instead, which indexers assign only when the paper is about it (Europe PMC: KW:, not MESH:).
    const inTitle = ' AND (' + terms.slice(0, 4).map(t => `TITLE:"${t.replace(/"/g, '')}"`).join(' OR ') + ')';
    const design = ' AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")';
    const runEv = scope => { liveEv.replaceChildren(h('p', { class: 'mx-dim' }, 'Loading studies…')); const aff = scope === 'in' ? ' AND AFF:"India"' : '';
    // KW: drops the stopword "a" (KW:"Hemophilia A" = KW:"Hemophilia"): such headings use the title terms only.
    (n.mesh && !/(^|[\s,])A($|[\s,])/.test(n.mesh) ? searchArticles({ query: `KW:"${n.mesh.replace(/"/g, '')}"`, field: '', raw: inTitle + design + aff, days: 5 * 365, openOnly: false, pageSize: 6, sort: 'cited' })
      : searchArticles({ query, raw: inTitle + anchorQ(n) + design + aff, days: 5 * 365, openOnly: false, pageSize: 6, sort: 'cited' }))
      .then(r => {
        if (!side.classList.contains('open') || lock !== n) return;
        const fresh = r.results.filter(a => !stored.some(s => s.id === keyOf(a))).map(a => ({ title: a.title, href: '#paper/' + encodeURIComponent(keyOf(a)), journal: a.journal, year: a.year, cited: a.citedBy, design: (a.pubTypes || []).find(t => /meta|systematic|random/i.test(t)) || '' }));
        const all = [...(scope === 'in' ? [] : stored.map(s => ({ ...s, design: s.design + ' · linked by sweep' }))), ...fresh];
        liveEv.replaceChildren(...(all.length ? all.slice(0, 10).map(row) : [h('p', { class: 'mx-dim' }, 'No recent reviews or trials matched these terms.')]),
          h('p', { class: 'mx-dim' }, `${r.hitCount.toLocaleString()} matching reviews & trials in Europe PMC.`));
      }).catch(() => liveEv.replaceChildren(...(stored.length ? stored.map(row) : []), h('p', { class: 'mx-dim' }, 'Europe PMC did not answer — try again shortly.'))); };
    runEv('world');
    if (n.tree) showDeep(n, deepBox, n);
    communityFor(terms).then(list => { comm.replaceChildren(...(list.length ? list.map(p => h('div', { class: 'mx-st' }, h('a', { href: '#mp/' + encodeURIComponent(p.id) }, p.title), h('div', { class: 'mx-dim' }, p.kind + (p.by ? ' · ' + p.by : '')))) : [h('p', { class: 'mx-dim' }, online() ? 'No Evidara community posts on this yet — ' : 'Community posts need the Evidara server. ', h('a', { href: '#reels' }, 'post one'))])); });
  }
  // Inline MeSH explorer: children of a heading as chips; a chip opens that level, with its own evidence search.
  async function showDeep(x, box, top, trail = []) {
    let byTree; try { byTree = await meshTree(); } catch { box.replaceChildren(h('p', { class: 'mx-dim' }, 'Could not load MeSH.')); return; }
    const kids = meshKids(byTree, x.tree);
    box.replaceChildren(
      trail.length ? h('div', { class: 'mx-crumb' }, ...[top, ...trail.slice(0, -1)].map((t, i) => h('button', { type: 'button', class: 'mx-chip', onclick: () => showDeep(t, box, top, trail.slice(0, i)) }, t.label || t.name)), h('b', {}, ' › ' + (x.label || x.name))) : '',
      trail.length ? h('p', {}, h('a', { href: `#hub?q=${encodeURIComponent(x.name)}` }, 'Research hub: ' + x.name), ' · ', h('a', { href: `https://europepmc.org/search?query=${encodeURIComponent('KW:"' + x.name + '"')}`, target: '_blank', rel: 'noopener' }, 'Europe PMC ↗')) : '',
      kids.length ? h('div', { class: 'mx-kids' }, ...kids.slice(0, 80).map(k => h('button', { type: 'button', class: 'mx-chip', title: 'MeSH ' + k.tree, onclick: () => showDeep({ ...k, label: k.name }, box, top, [...trail, { ...k, label: k.name }]) }, k.name))) : h('p', { class: 'mx-dim' }, 'Deepest level — no narrower MeSH headings.'),
      h('div', { class: 'mx-scen' }, kids.length ? h('button', { type: 'button', class: 'mx-b', onclick: () => subRing({ label: x.label || x.name, tree: x.tree }, D, crumbs) }, /^(C|F03)/.test(x.tree || '') ? 'Open full orbit ◎' : 'Open as ring ◎') : '', h('span', { class: 'mx-dim' }, `${kids.length} narrower heading${kids.length === 1 ? '' : 's'} · ${meshSize(byTree, x.tree)} in total below`)));
  }
  let commCache = null;
  async function communityFor(terms) {
    if (!online()) return [];
    try { commCache ??= (await api('/mposts/feed?limit=80')).posts || []; } catch { return []; }
    const res = terms.filter(t => t.length >= 4).map(t => new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i'));
    return commCache.filter(p => { const s = [p.caption, p.paperTitle, p.extra?.title, (p.tags || []).join(' ')].join(' '); return res.some(r => r.test(s)); })
      .slice(0, 4).map(p => ({ id: p.id, title: (p.extra?.title || p.paperTitle || (p.caption || '').split('\n')[0] || 'Post').slice(0, 120), kind: p.kind === 'reel' ? 'Reel' : 'Post', by: p.author?.name || '' }));
  }
  function shareMx(n) {
    import('./sharecard.js').then(S => S.openShare({ extra: [{ id: 'matrix', label: n ? 'MATRIX · ' + n.label : 'Evidara MATRIX', line: n ? (n.desc || '').slice(0, 80) : 'Every parameter on one ring, every link evidence-graded', url: base() + 'app.html#matrix' + (n ? '/' + encodeURIComponent(n.id) : '') }], target: 'matrix' })).catch(() => toast('Could not open sharing'));
  }

  // ---------- live intake (network)
  let poll = 0, seen = new Set(), firstLoad = true;
  // Daily full sweep of every parameter (tools/matrix-feed.mjs, run by GitHub Actions). The raw GitHub copy is current as
  // soon as the job commits; the site copy is the fallback.
  let feedP = null;
  const feedOnce = () => feedP ??= fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/' + encodeURIComponent(D.lens) + '.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status)))
    .catch(() => fetch('data/matrix/feed/' + encodeURIComponent(D.lens) + '.json').then(x => x.ok ? x.json() : null)).catch(() => null);
  // Cross-lens blend (same job): studies several lenses found, newest finds everywhere, parameters growing fastest.
  let blendP = null;
  const blendOnce = () => blendP ??= fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/blend.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status)))
    .catch(() => fetch('data/matrix/feed/blend.json').then(x => x.ok ? x.json() : null)).catch(() => null);
  // Rolling depth map (tools/matrix-deep.mjs): subtopics found from index terms, each searched inside its parent.
  var depthP = null;   // var + function: the side panel may ask before this line has run
  function depthOnce() { return depthP ??= fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/deep/' + encodeURIComponent(D.lens) + '.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status)))
    .catch(() => fetch('data/matrix/feed/deep/' + encodeURIComponent(D.lens) + '.json').then(x => x.ok ? x.json() : null)).catch(() => null); }
  // More databases (tools/matrix-intake.mjs): ClinicalTrials.gov trials under way, OpenAlex papers per year,
  // MedlinePlus plain-language pages. Each refreshes on a rolling schedule; every result is labelled automatic.
  var srcP = {};
  function srcOnce(name) { return srcP[name] ??= fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/' + name + '/' + encodeURIComponent(D.lens) + '.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status)))
    .catch(() => fetch('data/matrix/feed/' + name + '/' + encodeURIComponent(D.lens) + '.json').then(x => x.ok ? x.json() : null)).catch(() => null); }
  // Lens-panel copies without per-parameter records (a few KB); the full files load when a parameter is opened.
  var sumP = {};
  function srcSumOnce(name) { return sumP[name] ??= fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/' + name + '/sum/' + encodeURIComponent(D.lens) + '.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status)))
    .catch(() => fetch('data/matrix/feed/' + name + '/sum/' + encodeURIComponent(D.lens) + '.json').then(x => x.ok ? x.json() : Promise.reject(new Error('no sum'))))
    .catch(() => srcOnce(name)); }
  const ST_TXT = { RECRUITING: 'Recruiting', ACTIVE_NOT_RECRUITING: 'Active, not recruiting', NOT_YET_RECRUITING: 'Not yet recruiting', ENROLLING_BY_INVITATION: 'Enrolling by invitation' };
  const trialRow = (t, node) => h('div', { class: 'mx-li' }, h('a', { href: 'https://clinicaltrials.gov/study/' + encodeURIComponent(t.id), target: '_blank', rel: 'noopener' }, t.t || t.id), ' ',
    h('small', { class: 'mx-dim' }, [ST_TXT[t.st] || t.st, t.ph ? 'phase ' + t.ph : '', t.s ? 'start ' + t.s : '', t.en ? fmtN(t.en) + ' people' : '', t.sp].filter(Boolean).join(' · ')),
    node && byId[node] ? h('div', {}, h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[node]); } }, byId[node].label)) : '');
  const preRow = (t, node, kind = 'Preprint') => h('div', { class: 'mx-li' }, h('a', { href: t.doi ? 'https://doi.org/' + t.doi : 'https://europepmc.org/article/' + encodeURIComponent(t.src || 'PPR') + '/' + encodeURIComponent(t.id), target: '_blank', rel: 'noopener' }, t.t || t.id), ' ',
    h('small', { class: 'mx-dim' }, [kind, t.by, t.d].filter(Boolean).join(' · ')),
    node && byId[node] ? h('div', {}, h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[node]); } }, byId[node].label)) : '');
  const usd = v => v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + ' bn' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + ' m' : v >= 1e3 ? '$' + Math.round(v / 1e3) + 'k' : '$' + v;
  const fundRow = (t, node) => h('div', { class: 'mx-li' }, h('a', { href: 'https://reporter.nih.gov/project-details/' + encodeURIComponent(t.id), target: '_blank', rel: 'noopener' }, t.t || t.num), ' ',
    h('small', { class: 'mx-dim' }, [t.ic, t.org, t.s ? 'start ' + t.s : '', t.usd ? usd(t.usd) + ' this award' : ''].filter(Boolean).join(' · ')),
    node && byId[node] ? h('div', {}, h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[node]); } }, byId[node].label)) : '');
  const SAFETY_NOTE = 'FDA adverse-event reports (FAERS) count reports sent in, not proven harm: a report does not show the drug caused the event, and totals rise with how widely a drug is used.';
  // Papers per year as bars; the current year is still filling, so it is drawn hollow and left out of the growth figure.
  function trendSvg(c) {
    const yrs = Object.keys(c).map(Number).sort((a, b) => a - b); if (!yrs.length) return '';
    const now = new Date().getFullYear(), max = Math.max(1, ...yrs.map(y => c[y])), W = 220, H = 48, bw = W / yrs.length;
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H + 12}`); svg.setAttribute('class', 'mx-spark'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Papers per year: ' + yrs.map(y => `${y} ${c[y]}`).join(', '));
    yrs.forEach((y, i) => { const r = document.createElementNS(NS, 'rect'), hh = Math.max(1, H * c[y] / max);
      r.setAttribute('x', (i * bw + 1).toFixed(1)); r.setAttribute('y', (H - hh).toFixed(1)); r.setAttribute('width', (bw - 2).toFixed(1)); r.setAttribute('height', hh.toFixed(1));
      if (y === now) { r.setAttribute('fill', 'none'); r.setAttribute('stroke', 'currentColor'); r.setAttribute('stroke-dasharray', '2 2'); } else r.setAttribute('fill', 'currentColor');
      const tt = document.createElementNS(NS, 'title'); tt.textContent = `${y}${y === now ? ' (so far)' : ''}: ${c[y].toLocaleString()} papers`; r.append(tt); svg.append(r); });
    for (const [y, anchor] of [[yrs[0], 'start'], [yrs[yrs.length - 1], 'end']]) { const t = document.createElementNS(NS, 'text'); t.setAttribute('x', anchor === 'start' ? 0 : W); t.setAttribute('y', H + 11); t.setAttribute('text-anchor', anchor); t.setAttribute('font-size', '9'); t.setAttribute('fill', 'currentColor'); t.textContent = y; svg.append(t); }
    return svg;
  }
  // Monthly page views as small bars (Wikipedia public interest).
  function monthSvg(m) {
    if (!m || !m.length) return '';
    const max = Math.max(1, ...m.map(x => x.v)), W = 220, H = 36, bw = W / m.length, NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'mx-spark'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Monthly page views: ' + m.map(x => `${x.m.slice(0, 4)}-${x.m.slice(4)} ${x.v}`).join(', '));
    m.forEach((x, i) => { const r = document.createElementNS(NS, 'rect'), hh = Math.max(1, H * x.v / max); r.setAttribute('x', (i * bw + 1).toFixed(1)); r.setAttribute('y', (H - hh).toFixed(1)); r.setAttribute('width', (bw - 2).toFixed(1)); r.setAttribute('height', hh.toFixed(1)); r.setAttribute('fill', 'currentColor');
      const tt = document.createElementNS(NS, 'title'); tt.textContent = `${x.m.slice(0, 4)}-${x.m.slice(4)}: ${x.v.toLocaleString()} views`; r.append(tt); svg.append(r); });
    return svg;
  }
  const focusChip = (id, text) => byId[id] ? h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[id]); } }, text || byId[id].label) : '';
  const grantRow = (t, node) => h('div', { class: 'mx-li' }, h('span', {}, t.t), ' ', h('small', { class: 'mx-dim' }, [t.f, t.org, t.s ? t.s + (t.e ? ' → ' + t.e : '') : ''].filter(Boolean).join(' · ')), node ? h('div', {}, focusChip(node)) : '');
  const OT_NOTE = 'Open Targets association scores (0–1) combine genetics, known drugs, animal models and literature; a link is a research lead, not proof of cause.';
  function showIntake(n, box) {
    Promise.all(['trials', 'trend', 'plain', 'preprints', 'guidelines', 'retractions', 'funding', 'safety', 'results', 'interest', 'targets', 'eugrants', 'drugs'].map(srcOnce)).then(([T, Y, P, R, G, X, F, S, RS, WI, OT, EU, DR]) => {
      const tr = T?.nodes?.[n.id], yr = Y?.nodes?.[n.id], pl = P?.nodes?.[n.id], pr = R?.nodes?.[n.id], gl = G?.nodes?.[n.id], rt = X?.nodes?.[n.id], fu = F?.nodes?.[n.id], sf = S?.nodes?.[n.id];
      const rs = RS?.nodes?.[n.id], wi = WI?.nodes?.[n.id], ot = OT?.nodes?.[n.id], eu = EU?.nodes?.[n.id], dr = DR?.nodes?.[n.id];
      const matched = r => h('small', { class: 'mx-dim' }, `· matched on “${r.q}”${r.mode ? ' (broad word match)' : ''} · checked ${r.at}`);
      const later = what => h('p', { class: 'mx-dim' }, what + ': not fetched yet for this parameter; the daily run fills it in.');
      box.replaceChildren(
        h('div', { class: 'mx-foot' }, h('b', {}, 'Trials under way '), h('span', { class: 'mx-dim' }, '· ClinicalTrials.gov: recruiting, active or about to start')),
        tr ? h('div', {}, h('p', {}, h('b', {}, fmtN(tr.n)), ` registered trial${tr.n === 1 ? '' : 's'} `, h('small', { class: 'mx-dim' }, `· matched on “${tr.q}”${tr.mode ? ' (broad word match)' : ''} · checked ${tr.at}`)),
          ...(tr.top || []).map(t => trialRow(t)),
          tr.n > (tr.top || []).length ? h('p', {}, h('a', { href: 'https://clinicaltrials.gov/search?term=' + encodeURIComponent(tr.q.replace(/ \+ .*$/, '').split(' | ')[0]) + '&aggFilters=status:not%20rec%20act', target: '_blank', rel: 'noopener' }, 'See all on ClinicalTrials.gov ↗')) : '') : later('Trials'),
        h('div', { class: 'mx-foot' }, h('b', {}, 'Finished trials with results '), h('span', { class: 'mx-dim' }, '· ClinicalTrials.gov, completed or stopped, results posted · most relevant first')),
        rs ? h('div', {}, h('p', {}, h('b', {}, fmtN(rs.n)), ` trial${rs.n === 1 ? '' : 's'} with posted results `, matched(rs)), ...(rs.top || []).slice(0, 3).map(t => h('div', { class: 'mx-li' }, h('a', { href: 'https://clinicaltrials.gov/study/' + encodeURIComponent(t.id) + '?tab=results', target: '_blank', rel: 'noopener' }, t.t || t.id), ' ', h('small', { class: 'mx-dim' }, [t.ph ? 'phase ' + t.ph : '', t.en ? fmtN(t.en) + ' people' : '', t.r ? 'results posted ' + t.r : '', t.sp].filter(Boolean).join(' · '))))) : later('Trial results'),
        dr && !dr.none ? h('div', { class: 'mx-foot' }, h('b', {}, 'How the drug works '), h('span', { class: 'mx-dim' }, '· ChEMBL (EMBL-EBI) · official label from DailyMed')) : '',
        dr && !dr.none ? h('div', {}, h('p', {}, h('b', {}, dr.drug), dr.moa?.length ? ' · ' + dr.moa.join('; ') : '', dr.phase === 4 ? ' · approved medicine' : dr.phase != null ? ` · highest trial phase ${dr.phase}` : '', dr.approved ? ` · first approved ${dr.approved}` : '', dr.atc ? ` · ATC ${dr.atc}` : ''),
          h('div', { class: 'mx-chips' }, dr.setid ? h('a', { class: 'mx-chip', href: 'https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=' + encodeURIComponent(dr.setid), target: '_blank', rel: 'noopener' }, 'Official US label (DailyMed) ↗') : '', dr.chembl ? h('a', { class: 'mx-chip', href: 'https://www.ebi.ac.uk/chembl/explore/compound/' + encodeURIComponent(dr.chembl), target: '_blank', rel: 'noopener' }, 'ChEMBL ' + dr.chembl + ' ↗') : '')) : '',
        ot && !ot.none ? h('div', { class: 'mx-foot' }, h('b', {}, 'Genes & proteins linked '), h('span', { class: 'mx-dim' }, `· Open Targets, “${ot.name}”`)) : '',
        ot && !ot.none ? h('div', {}, h('p', {}, h('b', {}, fmtN(ot.n)), ' targets with any evidence; strongest:'), h('div', { class: 'mx-chips' }, ...(ot.top || []).map(t => h('a', { class: 'mx-chip', href: 'https://platform.opentargets.org/evidence/' + encodeURIComponent(t.id) + '/' + encodeURIComponent(ot.id), target: '_blank', rel: 'noopener', title: t.name }, `${t.sym} ${t.sc}`))), h('p', { class: 'mx-dim' }, h('small', {}, OT_NOTE))) : '',
        h('div', { class: 'mx-foot' }, h('b', {}, 'Research funding '), h('span', { class: 'mx-dim' }, '· NIH RePORTER, projects in the last two US fiscal years')),
        fu ? h('div', {}, h('p', {}, h('b', {}, fmtN(fu.n)), ` NIH-funded project${fu.n === 1 ? '' : 's'}`, fu.usd ? ` · ${usd(fu.usd)} awarded` : '', (fu.ic || []).length ? ' · mostly ' + fu.ic.map(x => x.k).join(', ') : '', ' ', matched(fu)), ...(fu.top || []).map(t => fundRow(t))) : later('Funding'),
        h('div', { class: 'mx-foot' }, h('b', {}, 'UK & European grants '), h('span', { class: 'mx-dim' }, '· Europe PMC grant index (Wellcome, NIHR, UKRI, ERC and more)')),
        eu ? h('div', {}, h('p', {}, h('b', {}, fmtN(eu.n)), ` grant${eu.n === 1 ? '' : 's'}`, eu.of ? ` · ${eu.live} of the ${eu.of} read still running` : '', ' ', matched(eu)), ...(eu.top || []).map(t => grantRow(t))) : later('Grants'),
        h('div', { class: 'mx-foot' }, h('b', {}, 'Clinical guidelines '), h('span', { class: 'mx-dim' }, '· practice guidelines indexed in Europe PMC, last 10 years')),
        gl ? h('div', {}, h('p', {}, h('b', {}, fmtN(gl.n)), ` guideline${gl.n === 1 ? '' : 's'} `, matched(gl)), ...(gl.top || []).map(t => preRow(t, null, 'Guideline'))) : later('Guidelines'),
        sf && !sf.none ? h('div', { class: 'mx-foot' }, h('b', {}, 'Drug safety reports '), h('span', { class: 'mx-dim' }, '· openFDA FAERS, all years')) : '',
        sf && !sf.none ? h('div', {}, h('p', {}, h('b', {}, fmtN(sf.reports)), ` reports name ${sf.drug}`, sf.kind === 'class' ? ' (drug class)' : '', sf.serious != null ? ` · ${fmtN(sf.serious)} marked serious` : '', h('small', { class: 'mx-dim' }, ` · data to ${sf.upd || '—'} · checked ${sf.at}`)),
          (sf.top || []).length ? h('p', { class: 'mx-dim' }, 'Most-reported reactions: ' + sf.top.map(x => `${x.t} (${fmtN(x.c)})`).join(', ')) : '',
          h('p', { class: 'mx-dim' }, h('small', {}, SAFETY_NOTE))) : '',
        h('div', { class: 'mx-foot' }, h('b', {}, 'Retracted papers '), h('span', { class: 'mx-dim' }, '· Europe PMC, any year · an integrity signal, not a verdict on the field')),
        rt ? (rt.n ? h('div', {}, h('p', {}, h('b', {}, fmtN(rt.n)), ` retracted publication${rt.n === 1 ? '' : 's'} `, matched(rt)), ...(rt.top || []).map(t => preRow(t, null, 'Retracted'))) : h('p', { class: 'mx-dim' }, 'No retracted publications match this parameter.')) : later('Retractions'),
        h('div', { class: 'mx-foot' }, h('b', {}, 'Papers per year '), h('span', { class: 'mx-dim' }, '· OpenAlex, title or abstract, all study types')),
        yr ? h('div', {}, trendSvg(yr.c || {}), h('p', { class: 'mx-dim' }, `${fmtN(yr.total || 0)} papers since ${Math.min(...Object.keys(yr.c || { x: 0 }).map(Number).filter(Boolean)) || '—'}`, yr.g != null ? ` · last two full years ${yr.g >= 0 ? '+' : ''}${Math.round(yr.g * 100)}% on the two before` : '', h('small', {}, ` · search “${yr.q}” · checked ${yr.at}`))) : later('Yearly counts'),
        h('div', { class: 'mx-foot' }, h('b', {}, 'Newest preprints '), h('span', { class: 'mx-dim' }, '· last 12 months · NOT peer reviewed · Europe PMC preprint index')),
        pr ? h('div', {}, h('p', {}, h('b', {}, fmtN(pr.n)), ` preprint${pr.n === 1 ? '' : 's'} `, h('small', { class: 'mx-dim' }, `· matched on “${pr.q}”${pr.mode ? ' (broad word match)' : ''} · checked ${pr.at}`)),
          ...(pr.top || []).map(preRow)) : later('Preprints'),
        wi && !wi.none ? h('div', { class: 'mx-foot' }, h('b', {}, 'Public interest '), h('span', { class: 'mx-dim' }, '· English Wikipedia page views, last 12 months')) : '',
        wi && !wi.none ? h('div', {}, monthSvg(wi.m), h('p', { class: 'mx-dim' }, h('a', { href: wi.url, target: '_blank', rel: 'noopener' }, wi.title + ' ↗'), ` · ${fmtN(wi.total)} views · checked ${wi.at}`)) : '',
        h('div', { class: 'mx-foot' }, h('b', {}, 'Plain-language reading '), h('span', { class: 'mx-dim' }, '· MedlinePlus, US National Library of Medicine')),
        pl ? (pl.l && pl.l.length ? h('div', { class: 'mx-chips' }, ...pl.l.map(x => h('a', { class: 'mx-chip', href: x.u, target: '_blank', rel: 'noopener' }, x.t + ' ↗'))) : h('p', { class: 'mx-dim' }, 'No MedlinePlus page matches this parameter closely.')) : later('Plain-language pages'),
        h('p', { class: 'mx-dim' }, h('small', {}, 'Found automatically by search; not graded or checked by Evidara. A registered trial is a plan, not a result; a preprint has not been peer reviewed; funding shows where research money goes, not what works.')));
    });
  }
  function depthTopic(M, key) {
    const t = M.topics[key]; if (!t) return '';
    const kids = (t.kids || []).filter(k => M.topics[k]);
    const body = h('div', { class: 'mx-dbody' });
    const fill = () => {
      if (body.childElementCount) return;
      body.append(
        ...(t.top || t.ex || []).slice(0, 3).map(a => h('div', { class: 'mx-st' }, h('a', { href: '#paper/' + encodeURIComponent(a.id) }, a.title), h('div', { class: 'mx-dim' }, [a.design, a.year, a.cited ? a.cited + ' citations' : ''].filter(Boolean).join(' · ')))),
        (t.also || []).length ? h('div', { class: 'mx-dim' }, 'Also under ', ...t.also.slice(0, 6).map(x => h('button', { type: 'button', class: 'mx-chip', onclick: () => x.lens === D.lens && byId[x.node] ? focusNode(byId[x.node]) : openLens(x.lens, x.node) }, x.lens === D.lens ? (byId[x.node]?.label || x.node) : (LENSES.find(l => l.id === x.lens)?.label || x.lens)))) : '',
        h('a', { class: 'mx-chip', href: '#feed?q=' + encodeURIComponent(t.label) }, 'Search papers →'),
        ...kids.map(k => depthTopic(M, k)));
    };
    const d = h('details', { class: 'mx-dt', ontoggle: () => d.open && fill() },
      h('summary', {}, h('span', {}, t.label), h('em', {}, t.n != null ? fmtN(t.n) + ' studies' : t.seen + ' of the top studies'), kids.length ? h('small', {}, ' · ' + kids.length + ' deeper') : ''), body);
    return d;
  }
  function showDepth(n, box, M) {
    const root = M?.roots?.[n.id];
    if (!root) { box.replaceChildren(h('p', { class: 'mx-dim' }, M ? 'Not mapped yet: the rolling sweep reaches every parameter within a few runs.' : 'The depth map is not available yet.')); return; }
    box.replaceChildren(
      h('p', { class: 'mx-dim' }, `${fmtN(root.n)} reviews and trials in 10 years · ${root.kids.length} subtopics · mapped ${root.at}. Index terms that recur in the most-cited of them; open one to see its own studies and the next level. Found automatically, not graded.`),
      ...root.kids.map(k => depthTopic(M, k)));
  }
  async function pullLive() {
    if (!real) return;
    const feed = await feedOnce();
    blendOnce().then(b => blendBox.update(b, feed)).catch(() => {});
    let r = null, err = 'Live intake needs the Evidara server.';
    if (online()) { try { r = await api('/matrix/intake?lens=' + encodeURIComponent(D.lens) + '&limit=150'); } catch (e) { err = 'Could not reach the research loop: ' + e.message; } }
    if (!r && !feed) { liveBox.update(null, err); return; }
    const wItems = r?.items || [], wIds = new Set(wItems.map(x => x.id));
    const fItems = (feed?.items || []).filter(x => !wIds.has(x.id));
    liveTotal = (r?.total || 0) + fItems.length;
    const items = [...wItems, ...fItems.slice(0, 400)].filter(it => it.links && it.links.length);
    let fresh = 0;
    for (const it of items.slice().reverse()) {
      if (seen.has(it.id)) continue; seen.add(it.id); fresh++;
      const id = 'lit:' + it.id, href = '#paper/' + encodeURIComponent(it.pmcid || (it.pmid ? 'MED:' + it.pmid : it.id));
      const item = { ...it, href };
      const node = { id, d: 'LIT', label: it.title, desc: [it.design, it.journal, it.year].filter(Boolean).join(' · '), grade: 'L', design: it.design, w: Math.min(1, 0.25 + Math.log10(1 + (it.cited || 0)) / 3), href, terms: [] };
      lit.push({ item, node, edges: it.links.map(t => ({ s: id, t, type: 'ASSOC', grade: 'L', auto: true, note: it.design })) });
      if (!firstLoad) born.set(id, performance.now());
    }
    lit = lit.slice(-120);
    if (fresh) { index(); if (!firstLoad) toast(`MATRIX: ${fresh} new stud${fresh === 1 ? 'y' : 'ies'} linked`); }
    firstLoad = false; setStats(); liveBox.update({ ...(r || {}), total: liveTotal, items: [...wItems, ...fItems], feed, worker: !!r });
  }

  // ---------- panels
  const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const pn = (title, em, ...kids) => h('section', { class: 'mx-pn', dataset: { k: slug(title) } }, h('h3', {}, title, h('em', {}, em)), ...kids);
  // 1 investigation feed
  const feed = h('div', { class: 'mx-feed' });
  const feedRows = () => D.edges.filter(e => e.type !== 'ASSOC').map(e => h('div', { onclick: () => byId[e.s] && focusNode(byId[e.s]) }, h('span', { class: 'mx-ty', style: `color:${TYPE_COL[e.type]}` }, e.type.toLowerCase()), ' ', h('b', {}, byId[e.s]?.label || e.s), ' → ', byId[e.t]?.label || e.t, ' ', h('em', {}, e.grade)));
  const feedIn = h('div', { class: 'mx-feed-in' }, ...feedRows(), ...feedRows());
  feed.append(feedIn);
  // 2 live research loop
  const liveList = h('div', { class: 'mx-livelist' }), liveStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' connecting…');
  const liveBox = {
    update(r, err) {
      if (err) { liveStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' ' + err); return; }
      const ago = r.last?.at ? Math.round((Date.now() - Date.parse(r.last.at)) / 6e4) : null, f = r.feed;
      const fAgo = f?.built ? Math.round((Date.now() - Date.parse(f.built)) / 36e5) : null;
      liveStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` research loop live · ${r.total} studies linked`,
        h('small', {}, !r.worker ? ' · 2-hourly loop offline' : ago == null ? ' · first sweep starting' : ` · last sweep ${ago < 60 ? ago + ' min' : Math.round(ago / 60) + ' h'} ago (${(r.last.nodes || []).map(id => byId[id]?.label || id).slice(0, 3).join(', ')}) · every 2 h`,
          f ? ` · daily full sweep of all ${Object.keys(f.nodes || {}).length} parameters ${fAgo < 24 ? fAgo + ' h' : Math.round(fAgo / 24) + ' d'} ago: ${f.total} reviews & trials, ${f.newToday} new` : ''));
      liveList.replaceChildren(...(r.items || []).slice(0, 14).map(it => h('div', { class: 'mx-li' }, h('a', { href: '#paper/' + encodeURIComponent(it.pmcid || (it.pmid ? 'MED:' + it.pmid : it.id)) }, it.title), h('div', { class: 'mx-dim' }, it.design + ' · ' + (it.year || '') + ' → ', ...it.links.slice(0, 4).map(id => byId[id] ? h('button', { type: 'button', class: 'mx-chip', onclick: () => focusNode(byId[id]) }, byId[id].label) : '')))));
      if (!(r.items || []).length) liveList.replaceChildren(h('p', { class: 'mx-dim' }, 'The first sweep has started — studies appear here within a few minutes.'));
    },
  };
  // 2b blend: what this lens shares with the others, and what the sweeps keep finding that is not a parameter yet
  const lensName = id => (LENSES.find(l => l.id === id)?.label || id);
  const paperHref = it => '#paper/' + encodeURIComponent(it.pmcid || (it.pmid ? 'MED:' + it.pmid : it.id));
  const blendStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' loading the blend…'), blendList = h('div', { class: 'mx-livelist' }), blendMore = h('div', {});
  const blendBox = {
    update(b, f) {
      if (!b) { blendStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' The cross-lens blend is not available yet.'); return; }
      const fi = new Map((f?.items || []).map(x => [x.id, x]));
      const mine = f?.shared ? f.shared.map(x => fi.get(x.id) && { ...fi.get(x.id), lenses: [{ lens: D.lens }, ...x.also] }).filter(Boolean) : (b.cross || []).filter(x => x.lenses.some(l => l.lens === D.lens));
      const ago = b.built ? Math.round((Date.now() - Date.parse(b.built)) / 36e5) : null;
      blendStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` ${b.lenses} lenses blended · ${fmtN(b.unique)} studies · ${fmtN(b.crossTotal)} found by 2+ lenses`, h('small', {}, ago == null ? '' : ` · rebuilt ${ago < 24 ? ago + ' h' : Math.round(ago / 24) + ' d'} ago`));
      blendList.replaceChildren(...(mine.length ? mine.slice(0, 12).map(x => h('div', { class: 'mx-li' }, h('a', { href: paperHref(x) }, x.title),
        h('div', { class: 'mx-dim' }, `${x.design} · ${x.year || ''} · also in `, ...x.lenses.filter(l => l.lens !== D.lens).slice(0, 5).map(l => h('button', { type: 'button', class: 'mx-chip', title: 'Open the ' + lensName(l.lens) + ' lens', onclick: () => openLens(l.lens, l.nodes[0]) }, lensName(l.lens))))))
        : [h('p', { class: 'mx-dim' }, 'No study in this lens has been found by another lens yet.')]));
      const sug = (f?.suggest || []), rise = (b.rising || []).filter(r => r.lens === D.lens).slice(0, 5), riseAll = (b.rising || []).slice(0, 5);
      blendMore.replaceChildren(
        sug.length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Emerging here '), h('span', { class: 'mx-dim' }, '· index terms that keep appearing in this lens\'s newest reviews and trials but are not a parameter yet. Found automatically, not reviewed or graded.'), h('div', {}, ...sug.map(x => h('a', { class: 'mx-chip', href: '#feed?q=' + encodeURIComponent(x.term), title: x.n + ' recent studies' }, x.term, h('small', {}, ' ' + x.n))))) : '',
        (rise.length || riseAll.length) ? h('div', { class: 'mx-foot' }, h('b', {}, rise.length ? 'Growing in this lens ' : 'Growing across all lenses '), h('span', { class: 'mx-dim' }, '· change in matching reviews and trials over about a week'),
          h('div', {}, ...(rise.length ? rise : riseAll).map(r => h('button', { type: 'button', class: 'mx-chip', onclick: () => r.lens === D.lens && byId[r.node] ? focusNode(byId[r.node]) : openLens(r.lens, r.node) }, (r.lens === D.lens ? '' : lensName(r.lens) + ' · ') + r.label, h('small', {}, ` +${r.d} (${r.pct}%)`))))) : '');
    },
  };
  // 2c depth map overview
  const depthStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' loading the depth map…'), depthHubs = h('div', {});
  // Big per-lens files load only when their panel is about to scroll into view (no buffering on opening a lens).
  const whenNear = (el, fn) => { if (!('IntersectionObserver' in window)) return fn(); const o = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { o.disconnect(); fn(); } }, { rootMargin: '600px 0px' }); o.observe(el); };
  // The lens panel reads a few-KB summary; the full map (hundreds of KB for big lenses) waits for a parameter.
  const sumOnce = () => fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/deep/sum/' + encodeURIComponent(D.lens) + '.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status)))
    .catch(() => fetch('data/matrix/feed/deep/sum/' + encodeURIComponent(D.lens) + '.json').then(x => x.ok ? x.json() : null)).catch(() => null);
  if (real && !D.metric) whenNear(depthStat, () => sumOnce().then(Sm => Sm || depthOnce().then(M => M && { ...M, chains: null })).then(M => {
    if (!M) { depthStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' The depth map has not been built for this lens yet.'); return; }
    const st = M.stats || {}, ago = M.built ? Math.round((Date.now() - Date.parse(M.built)) / 36e5) : null;
    depthStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` ${st.params}/${st.of} parameters mapped · ${fmtN(st.topics)} subtopics · ${fmtN(st.expanded)} searched in depth · ${fmtN(st.links)} interconnections`, h('small', {}, ago == null ? '' : ` · grew ${ago < 24 ? ago + ' h' : Math.round(ago / 24) + ' d'} ago, grows daily`));
    // Deepest paths: whole chains from a parameter down to its narrowest searched subtopic (each level nested).
    const ends = M.chains ? [] : Object.entries(M.topics).filter(([, t]) => t.at && t.depth >= 3 && !(t.kids || []).some(k => M.topics[k]?.at));
    const seenNode = new Map();
    const chains = M.chains || ends.sort((a, b) => b[1].depth - a[1].depth || (b[1].n || 0) - (a[1].n || 0)).filter(([, t]) => { const c = seenNode.get(t.node) || 0; seenNode.set(t.node, c + 1); return c < 1; }).slice(0, 8)
      .map(([key]) => { const out = []; for (let k = key; k; k = M.topics[k]?.parent) out.unshift(M.topics[k]); return out; });
    depthHubs.replaceChildren(
      chains.length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Deepest paths '), h('span', { class: 'mx-dim' }, '· surface → deep; each level is searched inside the one above, so the counts narrow')) : '',
      ...chains.map(ch => h('div', { class: 'mx-li mx-chain' }, byId[ch[0].node] ? h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[ch[0].node]); } }, byId[ch[0].node].label) : '',
        ...ch.flatMap((t, i) => [h('span', { class: 'mx-dim' }, ' › '), i === ch.length - 1 ? h('a', { href: '#feed?q=' + encodeURIComponent(ch.map(x => '"' + x.label + '"').join(' AND ')) }, t.label) : h('span', {}, t.label), t.n != null ? h('small', { class: 'mx-dim' }, ' ' + fmtN(t.n)) : '']))),
      h('div', { class: 'mx-foot' }, h('b', {}, 'Hub topics '), h('span', { class: 'mx-dim' }, '· the subtopics shared by the most parameters; click one to open each parameter it ties together')),
      h('div', { class: 'mx-scroll' }, ...(M.hubs || []).map(hb => h('div', { class: 'mx-li' }, h('b', {}, hb.label), h('span', { class: 'mx-dim' }, ` · ${hb.nodes.length} parameters `), h('div', {}, ...hb.nodes.map(id => byId[id] ? h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[id]); } }, byId[id].label) : ''))))));
  }));
  // 2c' growing areas (tools/matrix-grow.mjs): index terms that keep recurring in this lens's newest reviews and
  // trials become areas of their own, searched twice a day, tied to this lens's parameters and to other lenses.
  const growStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' loading growing areas…'), growBody = h('div', {});
  const growIdxOnce = () => fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/grow/index.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status))).catch(() => fetch('data/matrix/feed/grow/index.json').then(x => x.ok ? x.json() : null)).catch(() => null);
  const growLens = D.lens === 'conditions_all' ? 'conditions' : D.lens;
  const growOnce = () => fetch('https://raw.githubusercontent.com/inzy0/EviDara/main/data/matrix/feed/grow/' + encodeURIComponent(growLens) + '.json', { cache: 'no-cache' })
    .then(x => x.ok ? x.json() : Promise.reject(new Error('HTTP ' + x.status))).catch(() => fetch('data/matrix/feed/grow/' + encodeURIComponent(growLens) + '.json').then(x => x.ok ? x.json() : null)).catch(() => null);
  const growPanel = () => { const p = pn('Growing areas', 'new areas from the literature · connected · twice a day', growStat, growBody); p.classList.add('mx-wide'); return p; };
  if (real) whenNear(growStat, () => Promise.all([growOnce(), growIdxOnce()]).then(([G, I]) => {
    if (!G || !(G.areas || []).length) { growStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' No growing areas yet for this lens: a term becomes an area once two sweeps in a row keep finding it.'); return; }
    const ago = G.built ? Math.round((Date.now() - Date.parse(G.built)) / 36e5) : null;
    growStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` ${G.areas.length} growing areas · ${Object.keys(G.watch || {}).length} terms being watched`,
      h('small', {}, ago == null ? '' : ` · updated ${ago < 24 ? ago + ' h' : Math.round(ago / 24) + ' d'} ago · twice a day`));
    const newest = G.areas.map(a => a.added).sort().pop();
    const row = a => h('details', { class: 'mx-li mx-area' },
      h('summary', {}, h('b', {}, a.label), a.added === newest ? h('small', { class: 'mx-kind' }, ' new') : '',
        h('small', { class: 'mx-dim' }, ` · ${a.n == null ? 'searching…' : fmtN(a.n) + ' reviews & trials (5 y)'}${a.week > 0 ? ' · +' + fmtN(a.week) + ' this week' : ''}`)),
      (a.nodes || []).length ? h('div', {}, h('small', { class: 'mx-dim' }, 'Ties to '), ...a.nodes.slice(0, 6).map(x => focusChip(x.node))) : '',
      (a.lenses || []).length ? h('div', {}, h('small', { class: 'mx-dim' }, 'Also reaches '), ...[...new Map(a.lenses.map(x => [x.lens, x])).values()].slice(0, 6).map(x => h('button', { type: 'button', class: 'mx-chip', title: 'Open the ' + lensName(x.lens) + ' lens', onclick: () => openLens(x.lens, x.node) }, lensName(x.lens)))) : '',
      ...(a.top || []).slice(0, 4).map(it => h('div', { class: 'mx-dim' }, h('a', { href: paperHref(it) }, it.title), ` · ${it.design} · ${it.year}`)),
      h('a', { class: 'mx-dim', href: '#hub?q=' + encodeURIComponent(a.term) }, 'Search this area in the Research hub →'));
    const mine = (I?.bridges || []).filter(b => b.a === growLens || b.b === growLens).slice(0, 8);
    growBody.replaceChildren(h('div', { class: 'mx-areas' }, ...G.areas.map(row)),
      mine.length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Bridges '), h('span', { class: 'mx-dim' }, '· lenses this one connects to through the areas they share'),
        h('div', {}, ...mine.map(b => { const o = b.a === growLens ? b.b : b.a; return h('button', { type: 'button', class: 'mx-chip', title: [b.terms.length ? 'Shared areas: ' + b.terms.join(', ') : '', b.studies ? b.studies + ' shared studies' : ''].filter(Boolean).join(' · '), onclick: () => openLens(o) }, lensName(o), b.terms[0] ? h('small', {}, ' · ' + b.terms[0]) : ''); }))) : '',
      h('p', { class: 'mx-foot mx-dim' }, 'Found automatically from the open literature, not reviewed or graded. The hand-built parameters above keep their grades.'));
  }));
  // 2d trials and trends across the lens
  // This week (tools/matrix-digest.mjs): what is new for this lens in the last 7 days, and the
  // parameters you follow. Across lenses: genes and approved drugs this lens shares with others.
  const lensLabel = id => LENSES.find(l => l.id === id)?.label || id;
  const WK_KIND = { retractions: 'Retraction', guidelines: 'Guideline', results: 'Trial results', preprints: 'Preprint', trials: 'Trial', funding: 'NIH project', eugrants: 'Grant' };
  const wkHref = it => it.k === 'trials' || it.k === 'results' ? 'https://clinicaltrials.gov/study/' + encodeURIComponent(it.id)
    : it.k === 'funding' ? 'https://reporter.nih.gov/project-details/' + encodeURIComponent(it.id)
    : it.k === 'eugrants' ? '' : it.doi ? 'https://doi.org/' + it.doi : 'https://europepmc.org/article/' + encodeURIComponent(it.src || 'PPR') + '/' + encodeURIComponent(it.id);
  const wkRow = it => { const u = wkHref(it); return h('div', { class: 'mx-li' + (it.k === 'retractions' ? ' mx-bad' : '') },
    h('small', { class: 'mx-kind' }, WK_KIND[it.k] || it.k), ' ', u ? h('a', { href: u, target: '_blank', rel: 'noopener' }, it.t || it.id) : h('span', {}, it.t || it.id), ' ',
    h('small', { class: 'mx-dim' }, [it.by, it.d].filter(Boolean).join(' · ')),
    h('div', {}, ...(it.nodes || []).slice(0, 3).map(id => focusChip(id)))); };
  const wkStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' loading this week…'), wkFol = h('div', {}), wkBody = h('div', { class: 'mx-scroll' });
  const xStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' loading shared genes and drugs…'), xBody = h('div', {});
  function paintFollowing(W) {
    const mine = Object.values(MXF.all()).filter(f => f.lens === D.lens);
    if (!mine.length) { wkFol.replaceChildren(h('p', { class: 'mx-dim' }, 'Open a parameter and press ☆ Follow to be told when something new arrives for it. Kept in this browser only.')); return; }
    wkFol.replaceChildren(h('div', { class: 'mx-foot' }, h('b', {}, 'You follow '), h('span', { class: 'mx-dim' }, '· new since you last opened each one')),
      h('div', { class: 'mx-chips' }, ...mine.map(f => { const n = (W?.items || []).filter(it => (it.nodes || []).includes(f.node) && it.d > f.since).length;
        return h('button', { type: 'button', class: 'mx-chip' + (n ? ' on' : ''), onclick: () => { if (byId[f.node]) { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[f.node]); } } }, f.label + (n ? ` · ${n} new` : '')); })));
  }
  if (real && !D.metric) {
    whenNear(wkStat, () => srcOnce('digest').then(W => {
      paintFollowing(W);
      if (!W) { wkStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' The weekly digest has not been built for this lens yet.'); return; }
      const parts = Object.entries(W.counts || {}).map(([k, n]) => `${n} ${(WK_KIND[k] || k).toLowerCase()}${n === 1 ? '' : 's'}`);
      wkStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` ${fmtN(W.total || 0)} new, ${W.window.from} to ${W.window.to}` + (parts.length ? ': ' + parts.join(' · ') : ''));
      wkBody.replaceChildren(...(W.items || []).slice(0, 30).map(wkRow),
        h('p', { class: 'mx-dim' }, 'Papers, guidelines, retractions and trial results are dated by their own publication or posting date; trials and grants by the day Evidara first saw them. Found automatically, not graded.'));
    }));
    whenNear(xStat, () => srcOnce('cross').then(X => {
      if (!X || !(X.genes?.length || X.drugs?.length)) { xStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' No genes or drugs shared with other lenses yet.'); return; }
      xStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` ${X.genes.length} genes and ${X.drugs.length} drugs with a known mechanism also appear in other lenses`);
      const also = o => h('div', { class: 'mx-chips' }, h('small', { class: 'mx-dim' }, 'also in '), ...o.other.slice(0, 6).map(x => h('button', { type: 'button', class: 'mx-chip', title: `${x.n} parameter${x.n === 1 ? '' : 's'} there`, onclick: () => openLens(x.l) }, lensLabel(x.l))), o.other.length > 6 ? h('small', { class: 'mx-dim' }, ` +${o.other.length - 6} more`) : '');
      xBody.replaceChildren(
        X.drugs.length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Drugs '), h('span', { class: 'mx-dim' }, '· ChEMBL, matched to parameter names')) : '',
        ...X.drugs.slice(0, 10).map(o => h('div', { class: 'mx-li' }, h('a', { href: 'https://www.ebi.ac.uk/chembl/compound_report_card/' + encodeURIComponent(o.chembl), target: '_blank', rel: 'noopener' }, o.name), ' ', h('small', { class: 'mx-dim' }, (o.moa || []).join('; ')), h('div', {}, ...o.here.slice(0, 3).map(id => focusChip(id))), also(o))),
        X.genes.length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Genes '), h('span', { class: 'mx-dim' }, '· Open Targets top associations')) : '',
        ...X.genes.slice(0, 12).map(o => h('div', { class: 'mx-li' }, h('a', { href: 'https://platform.opentargets.org/target/' + encodeURIComponent(o.id || o.sym), target: '_blank', rel: 'noopener' }, o.sym), ' ', h('small', { class: 'mx-dim' }, o.name), h('div', {}, ...o.here.slice(0, 3).map(id => focusChip(id))), also(o))),
        h('p', { class: 'mx-dim' }, OT_NOTE + ' Shared genes and drugs are research leads that connect lenses, not shared causes.'));
    }));
  }
  const inStat = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse off' }), ' loading trials and trends…'), inBody = h('div', {});
  if (real && !D.metric) whenNear(inStat, () => Promise.all(['trials', 'trend', 'plain', 'preprints', 'guidelines', 'retractions', 'funding', 'safety', 'results', 'interest', 'targets', 'eugrants', 'drugs'].map(srcSumOnce)).then(([T, Y, P, R, G, X, F, S, RS, WI, OT, EU, DR]) => {
    if (!T && !Y) { inStat.replaceChildren(h('span', { class: 'mx-pulse off' }), ' Trials and trends have not been fetched for this lens yet.'); return; }
    const of = D.nodes.filter(n => n.d !== 'LIT').length, ty = Y?.sum?.withTrend ?? Object.keys(Y?.nodes || {}).length, tp = P?.sum?.withPages || 0;
    inStat.replaceChildren(h('span', { class: 'mx-pulse' }), ` ${fmtN(T?.sum?.trials || 0)} trial matches under way (one trial can match several parameters) · ${T?.sum?.withTrials || 0}/${of} parameters with trials · yearly trend for ${ty}/${of} · plain-language pages for ${tp}`, h('small', {}, ' · refreshed on a rolling daily schedule'));
    const rising = (Y?.rising || []).filter(r => byId[r.node]);
    inBody.replaceChildren(
      rising.length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Fastest-growing literature '), h('span', { class: 'mx-dim' }, '· OpenAlex papers, last two full years against the two before')) : '',
      rising.length ? h('div', { class: 'mx-chips' }, ...rising.map(r => h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[r.node]); } }, `${byId[r.node].label} +${r.g}%`))) : '',
      (T?.newest || []).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Newest registered trials '), h('span', { class: 'mx-dim' }, '· by planned start date; a trial is a plan, not a result')) : '',
      h('div', { class: 'mx-scroll' }, ...(T?.newest || []).filter(t => byId[t.node]).slice(0, 10).map(t => trialRow(t, t.node))),
      (R?.newest || []).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Newest preprints '), h('span', { class: 'mx-dim' }, `· ${fmtN(R.sum?.preprints || 0)} matches in the last 12 months · NOT peer reviewed`)) : '',
      h('div', { class: 'mx-scroll' }, ...(R?.newest || []).filter(t => byId[t.node]).slice(0, 8).map(t => preRow(t, t.node))),
      (F?.most || []).filter(r => byId[r.node]).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Most NIH-funded '), h('span', { class: 'mx-dim' }, `· projects in the last two US fiscal years · ${fmtN(F.sum?.projects || 0)} matches across the lens`)) : '',
      h('div', { class: 'mx-chips' }, ...(F?.most || []).filter(r => byId[r.node]).map(r => h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[r.node]); } }, `${byId[r.node].label} · ${fmtN(r.n)}`))),
      (G?.newest || []).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Newest guidelines '), h('span', { class: 'mx-dim' }, `· ${G.sum?.withAny || 0} parameters have practice guidelines from the last 10 years`)) : '',
      h('div', { class: 'mx-scroll' }, ...(G?.newest || []).filter(t => byId[t.node]).slice(0, 8).map(t => preRow(t, t.node, 'Guideline'))),
      (S?.drugs || []).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Drugs in this lens '), h('span', { class: 'mx-dim' }, '· FDA adverse-event reports, all years')) : '',
      (S?.drugs || []).length ? h('div', { class: 'mx-scroll' }, ...S.drugs.map(d => h('div', { class: 'mx-li' }, h('b', {}, d.drug), h('span', { class: 'mx-dim' }, ` · ${fmtN(d.reports)} reports${d.serious != null ? ', ' + fmtN(d.serious) + ' serious' : ''} `), ...d.nodes.filter(id => byId[id]).slice(0, 4).map(id => h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[id]); } }, byId[id].label)))), h('p', { class: 'mx-dim' }, h('small', {}, SAFETY_NOTE))) : '',
      RS?.sum ? h('div', { class: 'mx-foot' }, h('b', {}, 'Trial results '), h('span', { class: 'mx-dim' }, `· ${fmtN(RS.sum.total || 0)} finished trials with posted results match ${RS.sum.withAny || 0} parameters`)) : '',
      (OT?.shared || []).filter(g => g.nodes.some(id => byId[id])).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Shared genes & proteins '), h('span', { class: 'mx-dim' }, '· strongly linked to two or more parameters (Open Targets)')) : '',
      (OT?.shared || []).length ? h('div', { class: 'mx-scroll' }, ...OT.shared.map(g => h('div', { class: 'mx-li' }, h('a', { href: 'https://platform.opentargets.org/target/' + encodeURIComponent(g.id), target: '_blank', rel: 'noopener' }, g.sym), h('span', { class: 'mx-dim' }, ' · ' + (g.diseases || []).join(', ') + ' '), ...[...new Set(g.nodes)].slice(0, 5).map(id => focusChip(id))))) : '',
      (DR?.list || []).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'How the drugs work '), h('span', { class: 'mx-dim' }, '· ChEMBL mechanisms')) : '',
      (DR?.list || []).length ? h('div', { class: 'mx-scroll' }, ...DR.list.map(d => h('div', { class: 'mx-li' }, h('b', {}, d.drug), h('span', { class: 'mx-dim' }, (d.moa || []).length ? ' · ' + d.moa.join('; ') : ''), ' ', ...d.nodes.slice(0, 3).map(id => focusChip(id))))) : '',
      (WI?.most || []).filter(r => byId[r.node]).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Most-read on Wikipedia '), h('span', { class: 'mx-dim' }, '· page views, last 12 months')) : '',
      h('div', { class: 'mx-chips' }, ...(WI?.most || []).filter(r => byId[r.node]).map(r => focusChip(r.node, `${r.title} · ${fmtN(r.total)}`))),
      (EU?.newest || []).filter(t => byId[t.node]).length ? h('div', { class: 'mx-foot' }, h('b', {}, 'Newest UK & European grants '), h('span', { class: 'mx-dim' }, `· ${fmtN(EU.sum?.grants || 0)} grant matches across the lens`)) : '',
      h('div', { class: 'mx-scroll' }, ...(EU?.newest || []).filter(t => byId[t.node]).slice(0, 6).map(t => grantRow(t, t.node))),
      X?.sum ? h('div', { class: 'mx-foot' }, h('b', {}, 'Retractions '), h('span', { class: 'mx-dim' }, `· ${fmtN(X.sum.total || 0)} retracted papers match ${X.sum.withAny || 0} parameters (any year)`)) : '',
      h('div', { class: 'mx-foot' }, 'ClinicalTrials.gov (NLM) · NIH RePORTER · Europe PMC grants · openFDA · ChEMBL (CC BY-SA 3.0) · DailyMed · Open Targets (CC0) · OpenAlex (CC0) · Europe PMC (guidelines, preprints, retractions) · Wikipedia page views · MedlinePlus (NLM). Matched automatically by search words, not graded.'));
  }));
  // 3 determinant × burden field
  const heat = h('canvas', { class: 'mx-pc', height: 300 }), heatRead = h('div', { class: 'mx-foot' }, 'hover a cell · click to open the driver');
  // 4 cascades
  const casc = h('canvas', { class: 'mx-pc', height: 200 }), cascNote = h('div', { class: 'mx-foot' });
  const cNames = Object.keys(D.cascades || {}); let cSel = cNames[0];
  const cBtns = h('div', { class: 'mx-scen' }, ...cNames.map(nm => h('button', { type: 'button', class: 'mx-b', 'aria-pressed': String(nm === cSel), onclick: () => { cSel = nm; cBtns.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.textContent === nm))); drawCasc(); } }, nm)));
  // 5 policy dispatch
  const verdict = g => ({ A: 'USE', B: 'CONSIDER', C: 'SELECTIVE', D: 'SELECTIVE', X: 'AVOID' }[g]);
  const tx = h('table', { class: 'mx-tx' }, h('tr', {}, h('th', {}, 'Intervention'), h('th', {}, 'Verdict'), h('th', {}, 'Effect')), ...(D.treatment || []).map(t => h('tr', { title: t.src }, h('td', {}, t.n), h('td', {}, h('span', { class: 'mx-v v-' + verdict(t.g) }, verdict(t.g))), h('td', {}, t.eff))));
  // 6 evidence index
  const gr = ['A', 'B', 'C', 'D', 'X'];
  const idx = h('div', { class: 'mx-idx' }, h('span', { class: 'h' }, ''), ...gr.map(g => h('span', { class: 'h' }, g)), h('span', { class: 'h' }, 'n'),
    ...D.domains.filter(d => d[0] !== 'LIT').flatMap(([code, name]) => { const ns = D.nodes.filter(n => n.d === code), mx = Math.max(1, ...gr.map(g => ns.filter(n => n.grade === g).length));
      return [h('button', { type: 'button', class: 'mx-ic', title: name, onclick: () => focusDom(code) }, code), ...gr.map(g => { const c = ns.filter(n => n.grade === g).length; return h('span', { class: 'cell', title: `${name}: ${c} × grade ${g}`, style: `background:${c ? GRADE_COL[g] : 'var(--mxl)'};opacity:${c ? 0.25 + 0.75 * c / mx : 1}` }); }), h('span', { class: 'st' }, String(ns.length))]; }));
  // 7 care-continuum levels
  const stg = h('div', { class: 'mx-stg' }), stgBtns = h('div', { class: 'mx-scen' });
  const showStage = i => { stgBtns.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', String(i === j))); stg.replaceChildren(...(D.stageMatrix || []).flatMap(r => [h('span', {}, r[0]), h('b', {}, r[i + 1])])); };
  (D.stages || []).forEach((s, i) => stgBtns.append(h('button', { type: 'button', class: 'mx-b', onclick: () => showStage(i) }, s.split(' ')[0])));
  const stgName = h('em', {}, (D.stages || [''])[1] || '');
  stgBtns.addEventListener('click', e => { const b = e.target.closest('button'); if (b) stgName.textContent = D.stages[[...stgBtns.children].indexOf(b)]; });
  // 8 reality check + pathway
  const qa = h('div', { class: 'mx-qa' }, ...(D.cure || []).map(([qq, a, why, g]) => h('div', {}, h('b', {}, qq), h('div', { class: 'ans ' + (/^No/.test(a) ? 'no' : /^Yes/.test(a) ? 'yes' : 'part') }, a), h('p', {}, why, ' ', h('em', {}, 'Grade ' + g)))));
  const path = h('div', { class: 'mx-path' }, ...(D.pathway || []).map(([n, t, d, who]) => h('div', {}, h('small', {}, `STEP ${n} · ${who}`), h('b', {}, t), h('p', {}, d))));

  let OP = null, orbitApi = null;
  if (D.metric) {
    const focusBtn = n => h('button', { type: 'button', class: 'mx-rowb', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[n.id]); } }, h('span', {}, n.label), h('em', {}, `${(n.share * 100).toFixed(1)}% · ${fmtN(n.g)}`));
    const solid = D.nodes.filter(n => n.g >= 300);
    const leads = [...solid].sort((a, b) => b.share - a.share).slice(0, 12), gaps = [...D.nodes].sort((a, b) => b.g - a.g).slice(0, 60).sort((a, b) => a.share - b.share).slice(0, 12);
    const dv = D.domains.filter(d => d[0] !== 'LIT').map(([c, nm]) => { const ns = D.nodes.filter(n => n.d === c), g = ns.reduce((a, n) => a + n.g, 0), i = ns.reduce((a, n) => a + n.in, 0); return { c, nm, g, s: g ? i / g : 0, k: ns.length }; }).sort((a, b) => b.g - a.g);
    const gmax = Math.max(...dv.map(d => d.g));
    const hubs = [...D.nodes].map(n => ({ n, d: (byId[n.id]?.out.length || 0) + (byId[n.id]?.inn.length || 0) })).sort((a, b) => b.d - a.d).slice(0, 12);
    panels.append(
      pn('Investigation feed', 'graded links · click to trace', feed),
      pn('Research loop', 'network · auto-updating', liveStat, liveList, h('button', { type: 'button', class: 'mx-b', onclick: () => pullLive() }, 'Refresh now')),
      pn('Blend', 'all lenses · auto-updating', blendStat, blendList, blendMore),
      growPanel(),
      pn('Where India leads', 'India-affiliated share of papers', h('div', { class: 'mx-scroll' }, ...leads.map(focusBtn)), h('div', { class: 'mx-foot' }, 'Conditions with ≥300 papers, 2016–26')),
      pn('Biggest India gaps', 'high global attention, low India share', h('div', { class: 'mx-scroll' }, ...gaps.map(focusBtn)), h('div', { class: 'mx-foot' }, 'From the 60 most-researched conditions worldwide')),
      pn('Body systems', 'research volume · India share', h('div', { class: 'mx-scroll' }, ...dv.map(d => h('button', { type: 'button', class: 'mx-dom', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusDom(d.c); } }, h('span', {}, d.nm), h('i', { style: `width:${(100 * d.g / gmax).toFixed(1)}%;background:${shareCol(d.s)}` }), h('em', {}, `${fmtN(d.g)} · India ${(d.s * 100).toFixed(1)}%`))))),
      pn('Most connected', 'links in + out', h('div', { class: 'mx-scroll' }, ...hubs.map(({ n, d }) => h('button', { type: 'button', class: 'mx-rowb', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[n.id]); } }, h('span', {}, n.label), h('em', {}, d + ' links'))))),
      h('section', { class: 'mx-pn mx-wide', dataset: { k: 'how-to-read' } }, h('h3', {}, 'How to read this lens', h('em', {}, 'honest limits')), h('p', { class: 'mx-dim' }, 'Bar length is research attention (MeSH-indexed papers in Europe PMC, 2016–2026), not how many people have the condition. Switch Bars to India to compare India-affiliated research. Colour shows India’s share of the world’s papers. Links are curated textbook relationships with an evidence grade; live studies are added automatically and labelled as such. Open any condition and choose “Open as ring” to go down the MeSH hierarchy to its deepest terms. The ring shows the most-researched conditions; every one of the 5,000+ MeSH disease headings (and any other name you type) opens the same centred dashboard — those off the ring inherit the curated links of the ring condition they sit under, marked as inherited.')));
  } else if (D.orbit) {
    OP = orbitUI();
  } else if (D.tree) {
    panels.append(h('section', { class: 'mx-pn mx-wide', dataset: { k: 'branches' } }, h('h3', {}, 'Branches', h('em', {}, 'click a term to open it')), h('div', { class: 'mx-branches' }, ...D.domains.map(([c, nm]) => h('div', {}, h('b', { onclick: () => focusDom(c) }, nm), h('div', { class: 'mx-kids' }, ...D.nodes.filter(n => n.d === c).slice(0, 40).map(n => h('button', { type: 'button', class: 'mx-chip', onclick: () => { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[n.id]); } }, n.label))))))));
  } else panels.append(
    pn('Investigation feed', 'typed links · click to trace', feed),
    pn('Research loop', 'network · auto-updating', liveStat, liveList, h('button', { type: 'button', class: 'mx-b', onclick: () => pullLive() }, 'Refresh now')),
    pn('Blend', 'all lenses · auto-updating', blendStat, blendList, blendMore),
    pn('Depth map', 'topics → subtopics → deeper · auto-growing', depthStat, depthHubs),
    growPanel(),
    pn('Trials & trends', 'trials · funding · guidelines · drug safety · preprints · auto-updating', inStat, inBody),
    pn('This week', 'new in the last 7 days · parameters you follow', wkStat, wkFol, wkBody),
    pn('Across lenses', 'genes and drugs shared with other lenses', xStat, xBody),
    pn(D.heatTitle || 'Determinant × burden field', D.heatEm || 'link density', heat, heatRead),
    cNames.length ? pn('Care cascades', 'where people are lost', cBtns, casc, cascNote) : '',
    pn(D.txTitle || 'Policy dispatch', D.txEm || 'use · consider · selective · avoid', h('div', { class: 'mx-scroll' }, tx)),
    pn('Evidence index', 'grade × domain · click a code', h('div', { class: 'mx-scroll' }, idx)),
    pn(D.stageTitle || 'Care-continuum levels', D.stageEm || 'what each level does', stgBtns, h('div', { class: 'mx-mute' }, stgName), stg),
    h('section', { class: 'mx-pn mx-wide', dataset: { k: 'solution' } }, h('h3', {}, 'Is there an absolute solution?', h('em', {}, 'stated plainly, with the grade')), qa, path));
  if (!D.metric && !D.tree && (D.stages || []).length) { showStage(1); }
  if (D.metric) panels.append(buildEvery());
  { const lay = arrange(panels, 'mxLayout:' + D.lens, 'Dashboard layout'); panels.before(lay.bar); }

  function drawHeat(hi) {
    const g = heat.getContext('2d'), w = heat.clientWidth, hh = 300, d2 = Math.min(2, devicePixelRatio || 1); heat.width = w * d2; heat.height = hh * d2; g.setTransform(d2, 0, 0, d2, 0, 0);
    const rows = D.drivers || [], cols = D.tops || [], lx = Math.min(130, w * 0.38), top = 60, cw = (w - lx - 4) / Math.max(1, cols.length), ch = (hh - top - 4) / Math.max(1, rows.length);
    g.font = '9px ui-monospace, monospace'; g.textBaseline = 'middle';
    cols.forEach((c, j) => { g.save(); g.translate(lx + cw * (j + 0.5), top - 4); g.rotate(-Math.PI / 3); g.fillStyle = hi && hi[1] === j ? C.bone : C.mute; g.fillText((byId[c]?.label || c).slice(0, 14), 0, 0); g.restore(); });
    rows.forEach((r, i) => { g.fillStyle = hi && hi[0] === i ? C.bone : C.mute; g.fillText((byId[r]?.label || r).slice(0, 20), 0, top + ch * (i + 0.5));
      cols.forEach((c, j) => { const v = D.heat?.[i]?.[j] || 0; g.fillStyle = v ? (hi && hi[0] === i && hi[1] === j ? C.bone : v < 0 ? C.rose : C.lilac) : '#1b1b20'; g.globalAlpha = v ? 0.85 : 1; g.fillRect(lx + cw * j + 1, top + ch * i + 1, cw - 2, ch - 2); g.globalAlpha = 1; }); });
    heat._geo = { lx, top, cw, ch, rows, cols };
  }
  heat.addEventListener('mousemove', e => { const G = heat._geo; if (!G) return; const r = heat.getBoundingClientRect(), j = Math.floor((e.clientX - r.left - G.lx) / G.cw), i = Math.floor((e.clientY - r.top - G.top) / G.ch);
    if (i >= 0 && j >= 0 && i < G.rows.length && j < G.cols.length) { drawHeat([i, j]); const v = D.heat?.[i]?.[j]; heatRead.textContent = `${byId[G.rows[i]]?.label} → ${byId[G.cols[j]]?.label}: ${v < 0 ? 'tested — no link' : v ? 'direct link in the atlas' : 'no direct link'}`; } });
  heat.addEventListener('click', e => { const G = heat._geo; const r = heat.getBoundingClientRect(), i = Math.floor((e.clientY - r.top - G.top) / G.ch); if (G.rows[i] && byId[G.rows[i]]) { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); focusNode(byId[G.rows[i]]); } });
  function drawCasc() {
    const g = casc.getContext('2d'), w = casc.clientWidth, hh = 200, d2 = Math.min(2, devicePixelRatio || 1); casc.width = w * d2; casc.height = hh * d2; g.setTransform(d2, 0, 0, d2, 0, 0);
    const s = D.cascades?.[cSel] || []; const bw = w / Math.max(1, s.length); g.font = '9px ui-monospace, monospace'; g.textAlign = 'center';
    s.forEach(([lab, v], i) => { const x = i * bw + 6, bh = (hh - 46) * v / 100, prev = i ? s[i - 1][1] : v, lost = (hh - 46) * (prev - v) / 100;
      g.fillStyle = C.fg; g.fillRect(x, hh - 28 - bh, bw - 12, bh); if (lost > 0) { g.fillStyle = C.rose; g.globalAlpha = 0.55; g.fillRect(x, hh - 28 - bh - lost, bw - 12, lost); g.globalAlpha = 1; }
      g.fillStyle = C.bone; g.fillText(v + '%', x + (bw - 12) / 2, hh - 34 - bh - Math.max(0, lost)); g.fillStyle = C.mute; let tl = lab; while (tl.length > 3 && g.measureText(tl).width > bw - 10) tl = tl.slice(0, -2); if (tl !== lab) tl = tl.slice(0, -1) + '…'; g.fillText(tl, x + (bw - 12) / 2, hh - 12); });
    cascNote.textContent = D.cascadeNotes?.[cSel] || '';
  }
  const pro = new ResizeObserver(() => { drawHeat(); drawCasc(); }); pro.observe(panels);

  // ---------- orbit: boards, and the live growth (nodes, chords and studies arrive after the ring is shown)
  function orbitUI() {
    const ui = D.panelsOf({ D, pn, byId: () => byId, stage, focusDom, focusNode: n => { stopTour(); focusNode(n); },
      rebuild: force => openOrbit(D.cond, crumbs, { force }), meshRing: () => subRing({ label: D.title, tree: D.cond.tree }, D, crumbs, { meshOnly: true }),
      condBoard: () => { location.hash = '#matrix/conditions/' + encodeURIComponent(D.cond.key); },
      addUp: async v => { const n = await D.addUp(v); if (n && orbitApi) { orbitApi.addNodes([n]); toast(`${v}: ${n.meta}`); } },
      dropUp: v => { D.dropUp(v); if (orbitApi) orbitApi.refresh(); } });
    panels.append(...ui.sections); ui.update();
    const ago = Math.round((Date.now() - D.built) / 6e4);
    if (D.complete) ui.status(`Orbit built ${ago < 2 ? 'just now' : ago < 60 ? ago + ' min ago' : Math.round(ago / 60) + ' h ago'} · ${D.nodes.length} parameters · ${D.edges.length} links · rebuilds after 24 h`, 1);
    return ui;
  }
  function growOrbit() {
    const sub = head.querySelector('.mx-brand span'), alive = () => cv.isConnected;
    const refresh = () => { if (!alive()) return; index(); setStats(); OP.update(); sub.textContent = D.sub; };
    let firstLit = true;
    orbitApi = { alive,
      status: (t, p) => alive() && OP.status(t, p),
      refresh,
      addNodes: list => { if (!alive()) return; list.forEach(n => dl.append(h('option', { value: n.label }))); refresh(); },
      addEdges: es => { if (!es.length) return; D.edges.push(...es); refresh(); },
      addLit: items => {
        if (!alive()) return; let fresh = 0;
        for (const it of items.slice().reverse()) {
          if (seen.has(it.id)) continue; seen.add(it.id); fresh++;
          const id = 'lit:' + it.id;
          const node = { id, d: 'LIT', label: it.title, desc: [it.design, it.journal, it.year].filter(Boolean).join(' · '), grade: 'L', design: it.design, w: Math.min(1, 0.25 + Math.log10(1 + (it.cited || 0)) / 3), href: it.href, terms: [] };
          lit.push({ item: it, node, edges: it.links.map(t => ({ s: id, t, type: 'ASSOC', grade: 'L', auto: true, note: it.design })) });
          if (!firstLit) born.set(id, performance.now());
        }
        lit = lit.slice(-24); liveTotal = lit.length;
        if (fresh && !firstLit) toast(`Orbit: ${fresh} new stud${fresh === 1 ? 'y' : 'ies'} linked`);
        firstLit = false; OP.live(items); refresh();
      } };
    D.grow(orbitApi);
  }

  // ---------- start
  raf = requestAnimationFrame(frame);
  if (D.orbit && OP) growOrbit();
  if (deep && byId[deep]) setTimeout(() => focusNode(byId[deep]), 400);
  else if (D.metric && deep.startsWith('mesh-')) setTimeout(() => openMeshId(deep.slice(5)), 400);
  else if (D.metric && deep.startsWith('q-')) setTimeout(async () => openVirtual(await resolveCondition(deep.slice(2).replace(/-/g, ' '))), 400);
  else if (!store.get('mxToured', false) && !reduce()) { store.set('mxToured', true); setTimeout(() => { if (cv.isConnected && !lock) startTour(); }, 1600); }
  pullLive().then(() => { if (deep && !byId[deep] && deep.startsWith('lit:')) { /* a live study not in the latest 150 */ } else if (deep && byId[deep] && !lock) focusNode(byId[deep]); });
  if (real) poll = setInterval(() => { if (!document.hidden && cv.isConnected) pullLive(); }, 5 * 60e3);
}
