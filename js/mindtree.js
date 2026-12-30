// Mind trees — per-topic research notebooks (e.g. Tendon, Muscles) with three modes:
//  • Map tree — an infinite, zoomable knowledge graph (pan, unlimited zoom, Fit, Find, collapse branches). Typed nodes
//    (question · study · finding · gap · theory · personal view · mystery · division · note), draggable, with labelled
//    "why connected" links. Click a study node for a floating reader where highlights / ?-! marks / comments work.
//  • PICOS — pulls everything already mapped for a topic in Map ▸ PICOS (Findings/limits/future, interventions,
//    outcomes, untested intervention→outcome gaps) straight into the tree as nodes. Real scanned records only, no AI.
//  • Chat — jot questions/findings; turn any message into a node; an AI *organizer* that only restructures YOUR words.
// Everything is on-device (localStorage). No AI writes study content; real study facts come only from real sources.
import { h, toast, uid, store, download } from './util.js';
import { icon } from './icons.js';
import { online, user } from './backend.js';

const view = document.getElementById('view');
const KEY = 'evd:trees';

// Node types: [id, emoji, label, color]
export const NTYPES = [
  ['question', '❓', 'Question', '#ffb780'],
  ['study', '📄', 'Study', '#8cc8ff'],
  ['finding', '✅', 'Finding', '#8fe6a6'],
  ['gap', '🕳️', 'Gap', '#ff9fb0'],
  ['theory', '💡', 'Theory', '#ffd868'],
  ['view', '👁️', 'Personal view', '#d6a8ff'],
  ['mystery', '🔮', 'Mystery', '#b9c2ff'],
  ['division', '🗂️', 'Division / branch', '#9fe0d6'],
  ['note', '📝', 'Note', '#c6e7a1'],
];
const tMeta = t => NTYPES.find(x => x[0] === t) || NTYPES[NTYPES.length - 1];
const tEmoji = t => tMeta(t)[1];
const tLabel = t => tMeta(t)[2];
// A tree's own emoji if the person chose one; the app's defaults (and the two starter trees') show the line icon instead.
const APP_EMOJI = new Set(['🌳', '🦵', '💪']);
const treeTok = (e, size = 20) => e && !APP_EMOJI.has(e) ? e : icon('tree', size);
const tColor = t => tMeta(t)[3];

// ---------- storage ----------
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Array.isArray(v.notebooks) ? v : { version: 1, notebooks: [] }; } catch { return { version: 1, notebooks: [] }; } };
const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); return true; } catch { toast('This device is out of storage for mind trees'); return false; } };
const listNbs = () => read().notebooks;
const getNb = id => read().notebooks.find(n => n.id === id) || null;
function saveNb(nb) { const v = read(); const i = v.notebooks.findIndex(n => n.id === nb.id); nb.updated = Date.now(); if (i < 0) v.notebooks.unshift(nb); else v.notebooks[i] = nb; write(v); }
function deleteNb(id) { const v = read(); v.notebooks = v.notebooks.filter(n => n.id !== id); write(v); }
function newNb(title, emoji = '🌳') { return { id: uid(), title: title || 'Untitled tree', emoji, created: Date.now(), updated: Date.now(), nodes: [], edges: [], chat: [], view: null, picosQuery: '' }; }
const node = (type, title, body, x, y) => ({ id: uid(), type, title: title || '', body: body || '', color: tColor(type), x: x ?? 1600, y: y ?? 1100, studyKey: null, studyMeta: null, docs: [], at: Date.now() });
const edge = (from, to, label) => ({ id: uid(), from, to, label: label || '' });

// ---------- external resources (media) → tree ----------------------------------
// Public helpers for the "Watch & listen" hub to drop a video/audio clip into a mind tree.
// A clip lands as a 'note' node (its link in the node's docs), never a 'study' node — media is
// never treated as a peer-reviewed study or an evidence source. On-device only, like every tree.
export function listTreesBrief() {
  return listNbs().map(n => ({ id: n.id, title: n.title, emoji: n.emoji || '🌳', nodes: n.nodes.length }));
}
export function createTree(title, emoji = '🌳') {
  const nb = newNb((title || '').trim() || 'Untitled tree', (emoji || '🌳').slice(0, 3));
  const root = node('division', nb.title, '', 1800, 1200); nb.nodes.push(root); saveNb(nb);
  return nb.id;
}
// Clip notes live HERE, in the one tree store — a clip note is a mind-tree 'note' node carrying the
// user's note (media.note), a slim clip snapshot (media.rec) to list/replay it, and the clip link.
function slimRec(rec) {
  const k = ['id', 'source', 'kind', 'title', 'creator', 'published', 'duration', 'thumb', 'topics', 'url', 'embed', 'stream', 'file', 'rehostable', 'license', 'attribution'];
  const o = {}; k.forEach(f => { if (rec && rec[f] !== undefined) o[f] = rec[f]; }); return o;
}
function mediaMetaLine(rec) {
  const kindLabel = rec && rec.kind === 'audio' ? 'audio' : 'video';
  const licName = (rec && rec.license && rec.license.name) ? rec.license.name : '';
  return ['' + kindLabel, (rec && rec.creator) || '', licName].filter(Boolean).join(' · ');
}
function applyMediaNode(n, rec, noteText) {
  const note = String(noteText || '').trim();
  n.type = 'note';
  n.title = String(rec.title || 'Media').slice(0, 160);
  n.body = (note ? note + '\n\n' : '') + mediaMetaLine(rec);
  n.docs = [{ url: rec.url, label: (rec.kind === 'audio' ? '▶ Listen at source' : '▶ Watch at source') + (rec.creator ? ' — ' + rec.creator : '') }];
  n.media = { source: rec.source, kind: rec.kind, url: rec.url, license: (rec.license && rec.license.code) || '', note, rec: slimRec(rec) };
}
// Upsert a clip note into a tree (reuses the clip's existing node for this url, so re-noting edits in place).
export function addMediaNodeToTree(nbId, rec, noteText = '') {
  const nb = getNb(nbId); if (!nb || !rec || !rec.url) return null;
  let n = (nb.nodes || []).find(x => x.media && x.media.url === rec.url);
  if (!n) {
    const root = nb.nodes.find(x => x.type === 'division') || nb.nodes[0];
    const p = root
      ? { x: Math.round((root.x || 1800) + (Math.random() - 0.5) * 520), y: Math.round((root.y || 1200) + 340 + Math.random() * 300) }
      : { x: 1700, y: 1200 };
    n = node('note', '', '', p.x, p.y); nb.nodes.push(n);
    if (root) nb.edges.push(edge(root.id, n.id, 'media'));
  }
  applyMediaNode(n, rec, noteText);
  saveNb(nb);
  return { id: nb.id, title: nb.title, nodeId: n.id };
}
// Find a clip's note node across every tree (by its url).
export function findMediaNote(url) {
  for (const nb of listNbs()) { const n = (nb.nodes || []).find(x => x.media && x.media.url === url); if (n) return { nbId: nb.id, nbTitle: nb.title, node: n }; }
  return null;
}
// Every saved clip across all trees, newest first: [{ nbId, nbTitle, nodeId, rec, text, url, at }].
export function listMediaNotes() {
  const out = [];
  for (const nb of listNbs()) for (const n of (nb.nodes || [])) if (n.media && n.media.url) out.push({ nbId: nb.id, nbTitle: nb.title, nodeId: n.id, rec: n.media.rec || null, text: n.media.note || '', url: n.media.url, at: n.at || 0 });
  return out.sort((a, b) => b.at - a.at);
}
export function removeMediaNote(nbId, nodeId) {
  const nb = getNb(nbId); if (!nb) return false;
  nb.nodes = nb.nodes.filter(x => x.id !== nodeId);
  nb.edges = nb.edges.filter(e => e.from !== nodeId && e.to !== nodeId);
  saveNb(nb); return true;
}

// ---------- seed: Tendon + Muscles (scaffolding + open questions only — no invented study facts) ----------
function seedIfEmpty() {
  if (listNbs().length) return;
  seedTopic('Tendon', '🦵', [
    ['Types & structure', ['What are the main tendons, and how do they differ in structure?', 'Which tendons are most prone to injury, and why?']],
    ['Loading & adaptability', ['How does mechanical loading change tendon adaptation?', 'How much load can a healthy tendon bear before it fails?']],
    ['Training response', ['How does a trained tendon differ from an untrained one?', 'What loading patterns best build tendon capacity?']],
    ['Theories', ['What is the current theory of tendon mechanotransduction?']],
    ['Supporting studies', []],
    ['Gaps & mysteries', ['What is still unknown about tendon healing?']],
  ]);
  seedTopic('Muscles', '💪', [
    ['Types', ['How do skeletal, smooth and cardiac muscle differ?', 'What distinguishes slow- vs fast-twitch fibres?']],
    ['Strength vs endurance', ['Which fibre types favour strength, and which favour endurance?']],
    ['Hypertrophy & adaptation', ['What drives muscle hypertrophy?', 'How does a normal vs a loaded muscle adapt over time?']],
    ['Loading / training', ['How much load and volume best build muscle?']],
    ['Theories', ['What is the current theory of muscle protein synthesis signalling?']],
    ['Supporting studies', []],
    ['Gaps & mysteries', ['What is still unknown about muscle fibre-type switching?']],
  ]);
}
function seedTopic(title, emoji, branches) {
  const nb = newNb(title, emoji);
  const cx = 1800, cy = 1200;
  const root = node('division', title, '', cx, cy); nb.nodes.push(root);
  const n = branches.length;
  branches.forEach(([bTitle, qs], i) => {
    const ang = (i / n) * Math.PI * 2 - Math.PI / 2; const bx = cx + Math.cos(ang) * 460, by = cy + Math.sin(ang) * 360;
    const b = node('division', bTitle, '', Math.round(bx), Math.round(by)); nb.nodes.push(b);
    nb.edges.push(edge(root.id, b.id, ''));
    qs.forEach((q, j) => {
      const qx = bx + Math.cos(ang) * (190 + j * 30), qy = by + Math.sin(ang) * (160 + j * 100) + (j - qs.length / 2) * 80;
      const qn = node('question', q, '', Math.round(qx), Math.round(qy)); nb.nodes.push(qn);
      nb.edges.push(edge(b.id, qn.id, ''));
    });
  });
  saveNb(nb);
}

// ---------- page ----------
export async function treesPage([id, mode]) {
  seedIfEmpty();
  if (!id) return listView();
  const nb = getNb(id);
  if (!nb) { location.hash = '#trees'; return; }
  workspace(nb, mode || nb.view || 'map');
}

// Study-guide hub: list the topics scanned on this device, each one tap to its readable guide,
// plus quick links to scan a new topic. #guide/<query> deep-links straight into that topic's guide.
export async function guidePage(rest = []) {
  const P = await import('./picosmap.js');
  const q = (Array.isArray(rest) ? rest.join('/') : (rest || '')).trim();
  if (q) { P.openStudyGuide(decodeURIComponent(q)); return; }
  view.replaceChildren(h('section', { class: 'section mt-guidehub' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading your scanned topics…')));
  let topics = []; try { topics = await P.listTopics(); } catch {}
  const tissues = ['tendon', 'tendinopathy', 'tendon healing', 'Achilles tendon rupture', 'rotator cuff tendinopathy', 'muscle', 'muscle hypertrophy', 'hamstring muscle injury', 'muscle atrophy', 'sarcopenia', 'ligament', 'anterior cruciate ligament', 'medial collateral ligament injury'];
  const section = h('section', { class: 'section mt-guidehub mt-hub' });
  const gridWrap = h('div', {});
  const paint = () => {
    if (!topics.length) { gridWrap.replaceChildren(h('div', { class: 'empty' }, 'No topic has been scanned on this device yet. Pick one above — it opens the evidence map, scans the literature, and then one tap builds the guide.')); return; }
    const list = sortItems(topics, hubSort(), t => t.query, t => t.at || 0, t => t.n || 0);
    gridWrap.replaceChildren(
      hubToolbar(`${list.length} topic${list.length === 1 ? '' : 's'}`, paint),
      h('div', { class: 'mt-grid', 'data-view': hubView() }, ...list.map((t, i) => {
        const nc = countUserNotesFor(t.query);
        return h('div', { class: 'card mt-card', style: `--pc:${hubHue(t.query)};--d:${i}` },
          h('span', { class: 'mt-tok' }, icon('book', 20)),
          h('div', { class: 'mt-card-main' },
            h('h3', {}, t.query),
            h('div', { class: 'mt-stats' }, mtStat(t.n, 'studies'),
              nc ? h('button', { class: 'mt-stat as-btn', type: 'button', title: 'Open your notes & saved clips for this topic', onclick: e => { e.preventDefault(); e.stopPropagation(); openTopicNotes(t.query); } }, '', h('b', {}, String(nc)), ` note${nc === 1 ? '' : 's'}`) : null),
            h('div', { class: 'meta mt-when' }, 'Scanned ' + new Date(t.at).toLocaleDateString()),
            h('div', { class: 'row mt-actions', style: 'gap:8px;margin-top:10px' },
              h('button', { class: 'btn small', type: 'button', onclick: () => P.openStudyGuide(t.query) }, 'Open study guide'),
              h('a', { class: 'btn small ghost', href: `#picos/${encodeURIComponent(t.query)}` }, 'Map'))));
      })));
  };
  paint();
  section.replaceChildren(
    h('div', { class: 'kicker' }, 'Learn'), 
    h('h2', {}, 'Study guides'),
    h('p', { class: 'sub' }, 'A readable, start-to-finish study guide for any topic — built from a real evidence scan and ordered from the settled basics to the open frontier, with a plain-English study-design legend, a learning path, verbatim findings and flagged agreements and disagreements. Scan a topic once in the evidence map, then open its guide here. Real studies only; quotes verbatim; nothing is AI-generated.'),
    h('div', { class: 'mt-gh-scan' },
      h('b', {}, 'Scan a new topic'),
      h('div', { class: 'chips' }, ...tissues.map(x => h('a', { class: 'chip pick', href: `#picos/${encodeURIComponent(x)}` }, x))),
      h('p', { class: 'meta' }, 'Opens the evidence map and scans it live. When it finishes, press “Open study guide” — or come back here.')),
    h('b', { class: 'mt-gh-h' }, 'Your scanned topics'),
    gridWrap);
  view.replaceChildren(section);
}

// ---- shared hub chrome: view toggle (grid/list) + sort, persisted across both hubs ----
const HUB_SORTS = [['recent', 'Recent'], ['name', 'A–Z'], ['size', 'Largest']];
const hubHue = s => { let x = 0; for (const c of String(s || '')) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
const hubView = () => store.get('mtHubView', 'grid');
const hubSort = () => store.get('mtHubSort', 'recent');
const mtStat = (n, l) => h('span', { class: 'mt-stat' }, h('b', {}, Number(n).toLocaleString()), ' ', l);
function sortItems(arr, by, name, time, size) {
  const a = [...arr];
  if (by === 'name') a.sort((x, y) => String(name(x)).toLowerCase().localeCompare(String(name(y)).toLowerCase()));
  else if (by === 'size') a.sort((x, y) => size(y) - size(x));
  else a.sort((x, y) => time(y) - time(x));
  return a;
}
function hubToolbar(countText, onChange) {
  const vm = hubView(), sb = hubSort();
  const viewSeg = h('div', { class: 'mt-view' },
    h('button', { type: 'button', class: 'mt-vbtn' + (vm === 'grid' ? ' on' : ''), 'aria-pressed': String(vm === 'grid'), title: 'Grid view', onclick: () => { store.set('mtHubView', 'grid'); onChange(); } }, '▦'),
    h('button', { type: 'button', class: 'mt-vbtn' + (vm === 'list' ? ' on' : ''), 'aria-pressed': String(vm === 'list'), title: 'List view', onclick: () => { store.set('mtHubView', 'list'); onChange(); } }, '☰'));
  const sorter = h('div', { class: 'mt-sort seg small' }, ...HUB_SORTS.map(([v, l]) =>
    h('button', { type: 'button', class: v === sb ? 'on' : '', onclick: () => { store.set('mtHubSort', v); onChange(); } }, l)));
  return h('div', { class: 'mt-toolbar' },
    h('span', { class: 'mt-count' }, countText),
    h('div', { class: 'mt-toolbar-r' }, h('span', { class: 'mt-sort-lbl meta' }, 'Sort'), sorter, viewSeg));
}

// Backup and restore: trees live only in this browser, so a file copy is the only protection against clearing it.
export function backupTrees() { const v = read(); download(`evidara-mind-trees-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ kind: 'evidara-mind-trees', ...v }, null, 1), 'application/json'); return v.notebooks.length; }
export function restoreTrees(text) {
  let d; try { d = JSON.parse(text); } catch { throw new Error('That file is not JSON'); }
  const incoming = (Array.isArray(d) ? d : d?.notebooks || []).filter(nb => nb && typeof nb.id === 'string' && typeof nb.title === 'string' && Array.isArray(nb.nodes));
  if (!incoming.length) throw new Error('No mind trees found in that file');
  const v = read(), byId = new Map(v.notebooks.map(nb => [nb.id, nb])); let added = 0, updated = 0;
  for (const nb of incoming) { const cur = byId.get(nb.id); if (!cur) { byId.set(nb.id, nb); added++; } else if ((nb.updated || 0) > (cur.updated || 0)) { byId.set(nb.id, nb); updated++; } }
  if (!write({ ...v, notebooks: [...byId.values()] })) throw new Error('This device is out of storage for mind trees');
  return { added, updated, kept: incoming.length - added - updated };
}
function listView() {
  const section = h('section', { class: 'section mt-hub' });
  const paint = () => {
    const nbs = sortItems(listNbs(), hubSort(), nb => nb.title, nb => nb.updated || 0, nb => nb.nodes.length);
    const grid = h('div', { class: 'mt-grid', 'data-view': hubView() },
      ...nbs.map((nb, i) => {
        const q = nb.nodes.filter(n => n.type === 'question').length, s = nb.nodes.filter(n => n.type === 'study').length;
        return h('a', { class: 'card mt-card', href: `#trees/${nb.id}`, style: `--pc:${hubHue(nb.title)};--d:${i}` },
          h('span', { class: 'mt-tok' }, treeTok(nb.emoji)),
          h('div', { class: 'mt-card-main' },
            h('h3', {}, nb.title),
            h('div', { class: 'mt-stats' }, mtStat(nb.nodes.length, 'nodes'), mtStat(q, 'questions'), s ? mtStat(s, 'studies') : null),
            h('div', { class: 'meta mt-when' }, 'Updated ' + new Date(nb.updated).toLocaleDateString())),
          h('span', { class: 'mt-go', 'aria-hidden': 'true' }, '→'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: e => { e.preventDefault(); e.stopPropagation(); if (confirm(`Delete the “${nb.title}” tree?`)) { deleteNb(nb.id); paint(); } } }, 'Delete'));
      }),
      h('button', { class: 'card mt-card mt-new', type: 'button', onclick: newTreePrompt, style: `--d:${nbs.length}` }, h('span', { class: 'mt-tok' }, '＋'), h('div', { class: 'mt-card-main' }, h('h3', {}, 'New mind tree'), h('div', { class: 'meta' }, 'Start a fresh living map'))));
    section.replaceChildren(
      h('div', { class: 'kicker' }, 'Research tools'), 
      h('h2', {}, 'Mind trees'),
      h('p', { class: 'sub' }, 'Build a living map of a topic — your questions, the studies that answer them, findings, gaps, theories, personal views and the connections between them. Infinite zoomable canvas, a PICOS pull from the evidence map, and a chat mode. Everything stays on this device. No AI writes study facts — real studies come from real sources.'),
      hubToolbar(`${nbs.length} tree${nbs.length === 1 ? '' : 's'}`, paint),
      (() => { const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => { try { const r = restoreTrees(await file.files[0].text()); toast(`Restored: ${r.added} new, ${r.updated} updated${r.kept ? `, ${r.kept} already newer here` : ''}`); paint(); } catch (e) { toast(e.message); } file.value = ''; } });
        return h('div', { class: 'row mt-backup' }, h('button', { class: 'btn ghost small', type: 'button', title: 'Trees are kept only in this browser; keep a copy', onclick: () => { const n = backupTrees(); toast(`Backed up ${n} tree${n === 1 ? '' : 's'}`); } }, 'Back up all (.json)'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => file.click() }, 'Restore from backup'), file); })(),
      grid);
  };
  paint();
  view.replaceChildren(section);
}
function newTreePrompt() {
  const emoji = (prompt('An emoji for this tree (optional — leave it blank for the standard icon):', '') || '').trim().slice(0, 3);
  const title = prompt('Name this mind tree (e.g. Tendon, ACL, Running economy):', '');
  if (title === null) return;
  const nb = newNb(title.trim() || 'Untitled tree', emoji);
  const root = node('division', nb.title, '', 1800, 1200); nb.nodes.push(root); saveNb(nb);
  location.hash = `#trees/${nb.id}`;
}

// ---------- workspace shell (full-bleed) ----------
function workspace(nb, mode) {
  const title = h('input', { class: 'mt-title', value: nb.title, 'aria-label': 'Tree name', onchange: () => { nb.title = title.value.trim() || 'Untitled tree'; saveNb(nb); } });
  const body = h('div', { class: 'mt-body' });
  const seg = h('div', { class: 'seg small' },
    h('button', { type: 'button', 'data-m': 'guide', class: mode === 'guide' ? 'on' : '', onclick: () => go('guide') }, 'Study guide'),
    h('button', { type: 'button', 'data-m': 'map', class: mode === 'map' ? 'on' : '', onclick: () => go('map') }, 'Map tree'),
    h('button', { type: 'button', 'data-m': 'outline', class: mode === 'outline' ? 'on' : '', onclick: () => go('outline') }, 'Questions & studies'),
    h('button', { type: 'button', 'data-m': 'picos', class: mode === 'picos' ? 'on' : '', onclick: () => go('picos') }, 'PICOS'),
    h('button', { type: 'button', 'data-m': 'chat', class: mode === 'chat' ? 'on' : '', onclick: () => go('chat') }, 'Chat'));
  const go = m => { seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === m)); nb.view = m; saveNb(nb); location.replace(`#trees/${nb.id}/${m}`); render(m); };
  const render = m => { body.replaceChildren(m === 'guide' ? guideView(nb) : m === 'chat' ? chatView(nb) : m === 'picos' ? picosView(nb) : m === 'outline' ? outlineView(nb) : mapView(nb)); };
  view.replaceChildren(h('section', { class: 'section mt-section', 'data-mode': mode },
    h('div', { class: 'mt-head' },
      h('a', { class: 'btn ghost small', href: '#trees' }, '← Trees'),
      h('span', { class: 'mt-emoji' }, treeTok(nb.emoji, 18)), title, h('span', { class: 'spacer' }), seg),
    body));
  render(mode);
}

// =========================================================================
// MAP TREE VIEW — infinite, zoomable canvas
// =========================================================================
function mapView(nb) {
  currentNbId = nb.id;
  const wrap = h('div', { class: 'mt-wrap' });
  const viewport = h('div', { class: 'mt-viewport' });
  const world = h('div', { class: 'mt-world' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'mt-edges');
  world.append(svg); viewport.append(world);
  const collapsed = new Set(JSON.parse(sessionStorage.getItem('mt:collapsed:' + nb.id) || '[]'));
  const saveCollapsed = () => sessionStorage.setItem('mt:collapsed:' + nb.id, JSON.stringify([...collapsed]));
  let pan = { x: 80, y: 80 }, zoom = 0.8, linkFrom = null, filter = '', selectMode = false;
  const selectedSet = new Set(); let selectedId = null;
  let zoomLabel = null;
  const nodeEls = new Map();
  // --- performance: cached footprints + rAF batching + viewport culling + level-of-detail ---
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sizes = new Map();              // node id -> {w,h} rendered footprint (measured once per paint → reflow-free edges)
  const CULL_MARGIN = 700;              // world px kept rendered beyond the viewport, so panning doesn't pop in
  const CULL_FLOOR = 260;              // below this many visible nodes, render them all (no cull overhead / pop-in)
  const LOD_COMPACT = 0.5, LOD_DOT = 0.22;  // zoom thresholds: full cards ≥.5, compact .22–.5, dots <.22
  let edgeRaf = 0, cullRaf = 0, lastDot = null;
  const scheduleEdges = () => { if (!edgeRaf) edgeRaf = requestAnimationFrame(() => { edgeRaf = 0; drawEdges(); }); };
  const scheduleCull = () => { if (!cullRaf) cullRaf = requestAnimationFrame(() => { cullRaf = 0; recull(); }); };
  const findNode = id => nb.nodes.find(n => n.id === id);
  const childrenOf = id => nb.edges.filter(e => e.from === id).map(e => e.to);
  const neighborsOf = id => nb.edges.filter(e => e.from === id || e.to === id).map(e => e.from === id ? e.to : e.from);
  const studyNeighbors = id => neighborsOf(id).map(findNode).filter(o => o && o.type === 'study');

  // ---- which nodes are hidden under a collapsed division ----
  function hiddenSet() {
    const hidden = new Set();
    for (const cid of collapsed) { const stack = [...childrenOf(cid)]; while (stack.length) { const x = stack.pop(); if (hidden.has(x)) continue; hidden.add(x); if (!collapsed.has(x)) stack.push(...childrenOf(x)); } }
    return hidden;
  }
  const visibleNodes = () => { const hid = hiddenSet(); return nb.nodes.filter(n => !hid.has(n.id)); };

  // ---- transform ----
  const applyTransform = () => { world.style.transform = `translate(${pan.x}px,${pan.y}px) scale(${zoom})`; if (zoomLabel) zoomLabel.textContent = Math.round(zoom * 100) + '%'; };

  // ---- edges ----
  // Endpoints come from node coordinates + a cached footprint (measured once per paint), NOT per-edge offsetLeft/offsetTop
  // reads — reading layout per edge forced a synchronous reflow for every one of thousands of edges on each repaint/drag.
  const centerOf = n => { const s = sizes.get(n.id); return { x: n.x + (s ? s.w : 210) / 2, y: n.y + (s ? s.h : 92) / 2 }; };
  const EDGE_FLOOR = 400;               // below this many edges, draw them all (no cull overhead / pop-in)
  function drawEdges() {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const hid = hiddenSet();
    let maxX = 1200, maxY = 900; const pos = new Map();
    for (const n of nb.nodes) if (!hid.has(n.id)) { maxX = Math.max(maxX, n.x + 260); maxY = Math.max(maxY, n.y + 220); pos.set(n.id, centerOf(n)); }
    svg.setAttribute('width', maxX); svg.setAttribute('height', maxY);
    // Large graph: draw only edges that touch a currently-rendered node (nodeEls is already viewport-culled), so the
    // number of SVG paths tracks what's on screen, not the whole tree. At dot LOD the labels/hit targets are too small
    // to read or click, so skip them — that drops the per-edge element count (path + text + circle) to just the path.
    const cull = nb.edges.length > EDGE_FLOOR;
    const dots = lastDot;
    const frag = document.createDocumentFragment();
    for (const e of nb.edges) {
      if (hid.has(e.from) || hid.has(e.to)) continue;
      if (cull && !nodeEls.has(e.from) && !nodeEls.has(e.to)) continue;
      const a = pos.get(e.from), b = pos.get(e.to); if (!a || !b) continue;
      const ax = a.x, ay = a.y, bx = b.x, by = b.y, mx = (ax + bx) / 2, my = (ay + by) / 2;
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('d', `M${ax},${ay} C${mx},${ay} ${mx},${by} ${bx},${by}`);
      path.setAttribute('class', 'mt-edge'); frag.append(path);
      if (dots) continue;
      if (e.label) { const t = document.createElementNS(SVGNS, 'text'); t.setAttribute('x', mx); t.setAttribute('y', my - 4); t.setAttribute('class', 'mt-edge-label'); t.textContent = e.label; frag.append(t); }
      const hit = document.createElementNS(SVGNS, 'circle');
      hit.setAttribute('cx', mx); hit.setAttribute('cy', my); hit.setAttribute('r', 10); hit.setAttribute('class', 'mt-edge-hit');
      hit.addEventListener('click', ev => { ev.stopPropagation(); editEdge(e); }); frag.append(hit);
    }
    svg.append(frag);
  }
  function editEdge(e) {
    const v = prompt('Why are these connected? (label the link — blank to keep, type DELETE to remove)', e.label || '');
    if (v === null) return;
    if (v.trim().toUpperCase() === 'DELETE') nb.edges = nb.edges.filter(x => x.id !== e.id); else e.label = v.trim();
    saveNb(nb); drawEdges();
  }

  // ---- node cards ----
  function nodeCard(n) {
    const kids = childrenOf(n.id).length;
    const isColl = collapsed.has(n.id);
    const card = h('div', { class: 'mt-node t-' + n.type + (selectedSet.has(n.id) ? ' sel' : '') + (linkFrom === n.id ? ' linking' : '') + (filter && !(n.title + ' ' + n.body).toLowerCase().includes(filter) ? ' dim' : ''), style: `left:${n.x}px;top:${n.y}px;--c:${n.color || tColor(n.type)}` });
    card.dataset.id = n.id;
    const head = h('div', { class: 'mt-node-head' },
      kids ? h('button', { class: 'mt-collapse', type: 'button', title: isColl ? 'Expand' : 'Collapse', onclick: ev => { ev.stopPropagation(); if (isColl) collapsed.delete(n.id); else collapsed.add(n.id); saveCollapsed(); paint(); } }, isColl ? '▸' : '▾') : null,
      h('span', { class: 'mt-node-emoji' }, tEmoji(n.type)), h('span', { class: 'mt-node-type' }, tLabel(n.type)),
      kids && isColl ? h('span', { class: 'mt-node-badge' }, '+' + kids) : null);
    const titleEl = h('div', { class: 'mt-node-title' }, n.title || h('span', { class: 'meta' }, '(untitled — click to edit)'));
    card.append(head, titleEl);
    if (n.body) card.append(h('div', { class: 'mt-node-body' }, n.body.length > 150 ? n.body.slice(0, 150) + '…' : n.body));
    if (n.type === 'study' && n.studyKey) card.append(h('div', { class: 'mt-node-study' }, '', (n.studyMeta?.title || n.studyKey).slice(0, 60)));
    else { const sup = studyNeighbors(n.id).length; if (sup) card.append(h('div', { class: 'mt-node-support', title: 'Linked study nodes support this' }, `${sup} supporting stud${sup === 1 ? 'y' : 'ies'}`)); }
    const tools = h('div', { class: 'mt-node-tools' },
      h('button', { class: 'linkbtn', type: 'button', onclick: ev => { ev.stopPropagation(); openEditor(n); } }, 'Edit'),
      h('button', { class: 'linkbtn', type: 'button', onclick: ev => { ev.stopPropagation(); startLink(n.id); } }, '↔ Link'),
      n.type === 'study' && n.studyKey ? h('button', { class: 'linkbtn', type: 'button', onclick: ev => { ev.stopPropagation(); openStudyPreview(n); } }, 'Read') : null);
    card.append(tools);
    card.addEventListener('click', ev => {
      if (ev.target.closest('.linkbtn') || ev.target.closest('.mt-collapse')) return;
      if (linkFrom && linkFrom !== n.id) { completeLink(n.id); return; }
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) { if (selectedSet.has(n.id)) selectedSet.delete(n.id); else selectedSet.add(n.id); }
      else { selectedSet.clear(); selectedSet.add(n.id); }
      selectedId = n.id; paint();
    });
    head.addEventListener('pointerdown', ev => startDrag(ev, n, card));
    nodeEls.set(n.id, card);
    return card;
  }
  function startDrag(ev, n, card) {
    if (ev.target.closest('.mt-collapse')) return;
    ev.preventDefault(); ev.stopPropagation();
    // if this node isn't in the selection, select it (keep the set when shift-dragging); then drag the whole selection
    if (!selectedSet.has(n.id)) { if (!(ev.shiftKey || ev.ctrlKey || ev.metaKey)) selectedSet.clear(); selectedSet.add(n.id); selectedId = n.id; nodeEls.forEach((el, id) => el.classList.toggle('sel', selectedSet.has(id))); }
    const movers = (selectedSet.size > 1 ? [...selectedSet].map(findNode).filter(Boolean) : [n]).map(m => ({ m, ox: m.x, oy: m.y }));
    const sx = ev.clientX, sy = ev.clientY;
    const move = e => { const dx = (e.clientX - sx) / zoom, dy = (e.clientY - sy) / zoom; movers.forEach(({ m, ox, oy }) => { m.x = Math.max(0, ox + dx); m.y = Math.max(0, oy + dy); const el = nodeEls.get(m.id); if (el) { el.style.left = m.x + 'px'; el.style.top = m.y + 'px'; } }); scheduleEdges(); };
    const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); saveNb(nb); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
  }
  function startLink(id) { linkFrom = id; toast('Now click another node to connect it'); paint(); }
  function completeLink(toId) {
    const from = linkFrom; linkFrom = null;
    if (!from || from === toId) { paint(); return; }
    if (!nb.edges.some(e => (e.from === from && e.to === toId) || (e.from === toId && e.to === from))) { const label = prompt('Why are these connected? (optional)', '') || ''; nb.edges.push(edge(from, toId, label.trim())); saveNb(nb); }
    paint();
  }

  // A dot is the lowest level-of-detail: a tiny coloured marker (no text/tools/backdrop) so a few thousand nodes stay
  // light when zoomed right out. Click it to select and zoom back in.
  function dotCard(n) {
    const d = h('div', { class: 'mt-dot t-' + n.type + (selectedSet.has(n.id) ? ' sel' : ''), style: `left:${n.x}px;top:${n.y}px;--c:${n.color || tColor(n.type)}`, title: n.title || tLabel(n.type) });
    d.dataset.id = n.id;
    d.addEventListener('click', () => { selectedSet.clear(); selectedSet.add(n.id); selectedId = n.id; zoom = Math.max(zoom, 0.7); focusNode(n); paint(); });
    nodeEls.set(n.id, d);
    return d;
  }
  function worldBounds() {
    const r = viewport.getBoundingClientRect();
    return { x0: (-pan.x) / zoom - CULL_MARGIN, y0: (-pan.y) / zoom - CULL_MARGIN,
             x1: (r.width - pan.x) / zoom + CULL_MARGIN, y1: (r.height - pan.y) / zoom + CULL_MARGIN };
  }
  // Only the nodes near the viewport are in the DOM. Small maps render whole (no pop-in); big ones are culled to the
  // visible rectangle + a margin, so navigation stays smooth no matter how many nodes the tree holds.
  function nodesToRender(vis) {
    if (vis.length <= CULL_FLOOR) return vis;
    const b = worldBounds();
    return vis.filter(n => n.x <= b.x1 && n.x + 230 >= b.x0 && n.y <= b.y1 && n.y + 150 >= b.y0);
  }
  function measureSizes(cards) { for (const el of cards) { const id = el.dataset.id; if (id) sizes.set(id, { w: el.offsetWidth, h: el.offsetHeight }); } }
  function paint() {
    nodeEls.clear();
    world.querySelectorAll('.mt-node, .mt-dot').forEach(el => el.remove());
    const vis = visibleNodes();
    const dot = zoom < LOD_DOT && vis.length > CULL_FLOOR; lastDot = dot;
    world.classList.toggle('mt-world--compact', zoom < LOD_COMPACT && !dot);
    const frag = document.createDocumentFragment(); const cards = [];
    for (const n of nodesToRender(vis)) { const el = dot ? dotCard(n) : nodeCard(n); frag.append(el); if (!dot) cards.push(el); }
    world.append(frag);
    if (cards.length) measureSizes(cards);          // one batched read → cached footprints for reflow-free edges
    applyTransform(); drawEdges(); drawSide();
  }
  // Pan/zoom re-render: add/remove only the cards entering or leaving the viewport (no full rebuild). A change of
  // level-of-detail tier (cards⇄dots) falls back to a full paint so every node swaps representation at once.
  function recull() {
    const vis = visibleNodes();
    const dot = zoom < LOD_DOT && vis.length > CULL_FLOOR;
    if (dot !== lastDot) { paint(); return; }
    world.classList.toggle('mt-world--compact', zoom < LOD_COMPACT && !dot);
    const want = new Set(nodesToRender(vis).map(n => n.id));
    for (const [id, el] of [...nodeEls]) if (!want.has(id)) { el.remove(); nodeEls.delete(id); }
    const frag = document.createDocumentFragment(); const cards = [];
    for (const n of vis) if (want.has(n.id) && !nodeEls.has(n.id)) { const el = dot ? dotCard(n) : nodeCard(n); frag.append(el); if (!dot) cards.push(el); }
    if (frag.childNodes.length) { world.append(frag); if (cards.length) measureSizes(cards); drawEdges(); }
  }

  // ---- zoom / pan ----
  viewport.addEventListener('wheel', e => { e.preventDefault(); const r = viewport.getBoundingClientRect(); const cx = e.clientX - r.left, cy = e.clientY - r.top; const wx = (cx - pan.x) / zoom, wy = (cy - pan.y) / zoom; zoom = Math.min(4, Math.max(0.05, zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); pan.x = cx - wx * zoom; pan.y = cy - wy * zoom; applyTransform(); scheduleCull(); }, { passive: false });
  viewport.addEventListener('pointerdown', e => {
    if (e.target.closest('.mt-node') || e.target.closest('.mt-edge-hit')) return;
    const r = viewport.getBoundingClientRect();
    if (selectMode || e.shiftKey) { // marquee select
      const sx = e.clientX, sy = e.clientY; const box = h('div', { class: 'mt-marquee' }); viewport.append(box);
      const add = e.shiftKey && !selectMode ? true : e.shiftKey; if (!add) { selectedSet.clear(); nodeEls.forEach(el => el.classList.remove('sel')); }
      const mv = ev => { const x1 = Math.min(sx, ev.clientX) - r.left, y1 = Math.min(sy, ev.clientY) - r.top, w = Math.abs(ev.clientX - sx), hh = Math.abs(ev.clientY - sy); box.style.cssText = `left:${x1}px;top:${y1}px;width:${w}px;height:${hh}px`; };
      const up = ev => {
        document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); box.remove();
        const wxA = (Math.min(sx, ev.clientX) - r.left - pan.x) / zoom, wxB = (Math.max(sx, ev.clientX) - r.left - pan.x) / zoom;
        const wyA = (Math.min(sy, ev.clientY) - r.top - pan.y) / zoom, wyB = (Math.max(sy, ev.clientY) - r.top - pan.y) / zoom;
        for (const n of visibleNodes()) { const cx = n.x + 105, cy = n.y + 55; if (cx >= wxA && cx <= wxB && cy >= wyA && cy <= wyB) selectedSet.add(n.id); }
        paint();
      };
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up); return;
    }
    const sx = e.clientX, sy = e.clientY, ox = pan.x, oy = pan.y; viewport.classList.add('panning');
    const mv = ev => { pan.x = ox + (ev.clientX - sx); pan.y = oy + (ev.clientY - sy); applyTransform(); scheduleCull(); };
    const up = () => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); viewport.classList.remove('panning'); scheduleCull(); };
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  });
  const zoomBy = f => { const r = viewport.getBoundingClientRect(); const cx = r.width / 2, cy = r.height / 2; const wx = (cx - pan.x) / zoom, wy = (cy - pan.y) / zoom; zoom = Math.min(4, Math.max(0.05, zoom * f)); pan.x = cx - wx * zoom; pan.y = cy - wy * zoom; applyTransform(); scheduleCull(); };
  function fit() {
    const vis = visibleNodes(); if (!vis.length) return;
    // loop min/max (spread overflows the call stack on very large maps)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of vis) { if (n.x < minX) minX = n.x; if (n.y < minY) minY = n.y; if (n.x > maxX) maxX = n.x; if (n.y > maxY) maxY = n.y; }
    minX -= 40; minY -= 40; maxX += 240; maxY += 160;
    const cw = maxX - minX, ch = maxY - minY; const r = viewport.getBoundingClientRect();
    if (!r.width || !r.height) return;
    zoom = Math.min(1.6, Math.max(0.05, Math.min(r.width / cw, r.height / ch)));
    pan.x = (r.width - cw * zoom) / 2 - minX * zoom; pan.y = (r.height - ch * zoom) / 2 - minY * zoom; applyTransform(); recull();
  }
  function focusNode(n) { const r = viewport.getBoundingClientRect(); zoom = Math.max(zoom, 0.9); pan.x = r.width / 2 - (n.x + 100) * zoom; pan.y = r.height / 2 - (n.y + 60) * zoom; applyTransform(); recull(); const el = nodeEls.get(n.id); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1200); }

  // ---- add / arrange ----
  function addNode(type) { const r = viewport.getBoundingClientRect(); const cx = (r.width / 2 - pan.x) / zoom - 100, cy = (r.height / 2 - pan.y) / zoom - 60; const n = node(type, '', '', Math.round(cx), Math.round(cy)); nb.nodes.push(n); saveNb(nb); paint(); openEditor(n); }
  // Build a spanning hierarchy (one parent per node, breadth-first from the divisions) so layouts never overlap.
  function buildHierarchy() {
    const kids = new Map(); const seen = new Set(); const roots = [];
    const start = startId => { if (seen.has(startId)) return; seen.add(startId); roots.push(startId); const q = [startId];
      while (q.length) { const id = q.shift(); for (const x of neighborsOf(id)) { if (!seen.has(x)) { seen.add(x); if (!kids.has(id)) kids.set(id, []); kids.get(id).push(x); q.push(x); } } } };
    // divisions with no division parent are the natural roots; start with the first, then any leftovers
    const primary = nb.nodes.find(n => n.type === 'division' && !nb.edges.some(e => e.to === n.id && findNode(e.from)?.type === 'division')) || nb.nodes.find(n => n.type === 'division') || nb.nodes[0];
    if (primary) start(primary.id);
    for (const n of nb.nodes) if (!seen.has(n.id)) start(n.id);
    return { roots, kids: id => kids.get(id) || [] };
  }
  // Tidy tree: each leaf gets its own lane; parents centre over their children. No overlaps, clean rows/columns.
  function tidy(orient) {
    const { roots, kids } = buildHierarchy();
    const depthGap = orient === 'ltr' ? 360 : 230, laneGap = orient === 'ltr' ? 160 : 250;
    const pos = new Map(); const seen = new Set(); let lane = 0;
    const place = (id, depth) => {
      if (seen.has(id)) return; seen.add(id);
      const ch = kids(id).filter(c => !seen.has(c));
      let a; if (!ch.length) { a = lane++; } else { ch.forEach(c => place(c, depth + 1)); a = (pos.get(ch[0]).a + pos.get(ch[ch.length - 1]).a) / 2; }
      pos.set(id, { d: depth, a });
    };
    roots.forEach(r => place(r, 0));
    for (const [id, p] of pos) { const n = findNode(id); if (!n) continue;
      if (orient === 'ltr') { n.x = Math.round(300 + p.d * depthGap); n.y = Math.round(200 + p.a * laneGap); }
      else { n.x = Math.round(200 + p.a * laneGap); n.y = Math.round(200 + p.d * depthGap); } }
  }
  // Radial tree: root in the centre, each depth a ring; angle by leaf order so outer rings don't collide.
  function radial() {
    const { roots, kids } = buildHierarchy();
    const ring = 340, cx = 1900, cy = 1500; const pos = new Map(); const seen = new Set(); let leaf = 0;
    const walk = (id, depth) => { if (seen.has(id)) return; seen.add(id); const ch = kids(id).filter(c => !seen.has(c));
      let a; if (!ch.length) { a = leaf++; } else { ch.forEach(c => walk(c, depth + 1)); a = (pos.get(ch[0]).a + pos.get(ch[ch.length - 1]).a) / 2; } pos.set(id, { depth, a }); };
    roots.forEach(r => walk(r, 0));
    const total = Math.max(1, leaf);
    for (const [id, p] of pos) { const n = findNode(id); if (!n) continue; const ang = (p.a / total) * Math.PI * 2 - Math.PI / 2; const r = p.depth * ring; n.x = Math.round(cx + Math.cos(ang) * r); n.y = Math.round(cy + Math.sin(ang) * r); }
  }
  // By type: a block per node type, wrapped into sub-columns so a big type stays compact, not a tall strip.
  function byType() {
    const types = NTYPES.map(([t]) => t).filter(t => nb.nodes.some(n => n.type === t));
    let biggest = 1; types.forEach(t => { const c = nb.nodes.filter(n => n.type === t).length; if (c > biggest) biggest = c; });
    const maxRows = Math.max(6, Math.ceil(Math.sqrt(biggest * 1.6)));
    const subColGap = 240, rowGap = 235, bandGap = 120; let x = 200;
    types.forEach(t => {
      const list = nb.nodes.filter(n => n.type === t);
      const sub = Math.max(1, Math.ceil(list.length / maxRows));
      const perCol = Math.ceil(list.length / sub);
      list.forEach((n, i) => { n.x = x + Math.floor(i / perCol) * subColGap; n.y = 160 + (i % perCol) * rowGap; });
      x += sub * subColGap + bandGap;
    });
  }
  // Classified (layered): role bands left→right — topics ▸ questions ▸ findings/notes/gaps/theories ▸ studies.
  // Within each band nodes are ordered by connection (barycenter) so linked nodes line up, then WRAPPED into
  // several sub-columns so a band with many nodes stays compact (roughly square) instead of one very tall,
  // unreachable strip. Edges still flow cleanly left→right across the bands.
  function classified() {
    const ROLE = { division: 0, question: 1, finding: 2, theory: 2, gap: 2, mystery: 2, view: 2, note: 2, study: 3 };
    const roleOf = t => (t in ROLE ? ROLE[t] : 2);
    const { roots, kids } = buildHierarchy();
    const order = []; const seen = new Set();
    const dfs = id => { if (seen.has(id)) return; seen.add(id); order.push(id); kids(id).forEach(dfs); };
    roots.forEach(dfs); for (const n of nb.nodes) if (!seen.has(n.id)) { seen.add(n.id); order.push(n.id); }
    const cols = {};
    order.forEach(id => { const n = findNode(id); if (!n) return; const c = roleOf(n.type); (cols[c] || (cols[c] = [])).push(id); });
    const colIdxs = Object.keys(cols).map(Number).sort((a, b) => a - b);
    // order nodes within each role by connection (barycenter) so linked nodes stay near each other
    const rank = new Map(); colIdxs.forEach(c => cols[c].forEach((id, i) => rank.set(id, i)));
    for (let pass = 0; pass < 8; pass++) { const dir = pass % 2 ? [...colIdxs].reverse() : colIdxs; for (const c of dir) { const bc = new Map(); cols[c].forEach(id => { const ns = neighborsOf(id).filter(x => rank.has(x)); bc.set(id, ns.length ? ns.reduce((s, x) => s + rank.get(x), 0) / ns.length : rank.get(id)); }); cols[c].sort((a, b) => bc.get(a) - bc.get(b)); cols[c].forEach((id, i) => rank.set(id, i)); } }
    // wrap long bands: cap each sub-column's height so the whole map stays near-square and fits the screen
    let biggest = 1; colIdxs.forEach(c => { if (cols[c].length > biggest) biggest = cols[c].length; });
    const maxRows = Math.max(6, Math.ceil(Math.sqrt(biggest * 1.6)));
    const subColGap = 250, rowGap = 235, bandGap = 130;
    let x = 300;
    colIdxs.forEach(c => {
      const list = cols[c];
      const sub = Math.max(1, Math.ceil(list.length / maxRows));
      const perCol = Math.ceil(list.length / sub);
      list.forEach((id, i) => {
        const sc = Math.floor(i / perCol), row = i % perCol;
        const colCount = Math.min(perCol, list.length - sc * perCol);
        const off = (maxRows - colCount) / 2; // vertically centre short sub-columns within the band
        const n = findNode(id); if (!n) return;
        n.x = x + sc * subColGap;
        n.y = Math.round(200 + (off + row) * rowGap);
      });
      x += sub * subColGap + bandGap;
    });
  }
  // Layered DAG: column = distance from the root (root → sectors → categories → studies), each long column wrapped into
  // sub-columns like classified. Best for deep hierarchies such as the auto-categorised full library.
  function layered() {
    const { roots, kids } = buildHierarchy();
    const depth = new Map(); const q = [...roots]; roots.forEach(r => depth.set(r, 0));
    while (q.length) { const id = q.shift(); for (const ch of kids(id)) if (!depth.has(ch)) { depth.set(ch, depth.get(id) + 1); q.push(ch); } }
    for (const n of nb.nodes) if (!depth.has(n.id)) depth.set(n.id, 0);
    const cols = {}; nb.nodes.forEach(n => { const d = depth.get(n.id); (cols[d] || (cols[d] = [])).push(n.id); });
    const colIdxs = Object.keys(cols).map(Number).sort((a, b) => a - b);
    const rank = new Map(); colIdxs.forEach(c => cols[c].forEach((id, i) => rank.set(id, i)));
    for (let pass = 0; pass < 8; pass++) { const dir = pass % 2 ? [...colIdxs].reverse() : colIdxs; for (const c of dir) { const bc = new Map(); cols[c].forEach(id => { const ns = neighborsOf(id).filter(x => rank.has(x)); bc.set(id, ns.length ? ns.reduce((s, x) => s + rank.get(x), 0) / ns.length : rank.get(id)); }); cols[c].sort((a, b) => bc.get(a) - bc.get(b)); cols[c].forEach((id, i) => rank.set(id, i)); } }
    let biggest = 1; colIdxs.forEach(c => { if (cols[c].length > biggest) biggest = cols[c].length; });
    const maxRows = Math.max(6, Math.ceil(Math.sqrt(biggest * 1.6)));
    const subColGap = 250, rowGap = 235, bandGap = 150; let x = 300;
    colIdxs.forEach(c => {
      const list = cols[c]; const sub = Math.max(1, Math.ceil(list.length / maxRows)); const perCol = Math.ceil(list.length / sub);
      list.forEach((id, i) => { const sc = Math.floor(i / perCol), row = i % perCol; const colCount = Math.min(perCol, list.length - sc * perCol); const off = (maxRows - colCount) / 2; const n = findNode(id); if (!n) return; n.x = x + sc * subColGap; n.y = Math.round(200 + (off + row) * rowGap); });
      x += sub * subColGap + bandGap;
    });
  }
  function arrange(kind) {
    if (kind === 'radial') radial(); else if (kind === 'type') byType(); else if (kind === 'classified') classified(); else if (kind === 'layered') layered(); else tidy(kind === 'ltr' ? 'ltr' : 'ttb');
    saveNb(nb); paint(); setTimeout(fit, 30);
  }
  // ---- delete the selected node(s) and their links ----
  function deleteSelected() {
    if (!selectedSet.size) { toast('Select node(s) first — click one, or use ⬚ Select / Shift-drag a box.'); return; }
    const ids = new Set(selectedSet); const n = ids.size;
    if (!confirm(`Delete ${n} selected node${n > 1 ? 's' : ''} and ${n > 1 ? 'their' : 'its'} links?`)) return;
    nb.nodes = nb.nodes.filter(x => !ids.has(x.id));
    nb.edges = nb.edges.filter(e => !ids.has(e.from) && !ids.has(e.to));
    selectedSet.clear(); selectedId = null;
    if (linkFrom && ids.has(linkFrom)) linkFrom = null;
    saveNb(nb); paint(); toast(`Deleted ${n} node${n > 1 ? 's' : ''}`);
  }
  // Delete / Backspace removes the selection (ignored while typing in a field or an open drawer/preview)
  if (mtKeyHandler) document.removeEventListener('keydown', mtKeyHandler);
  mtKeyHandler = e => {
    if (currentNbId !== nb.id) return;
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    const t = e.target;
    if (t && (t.closest('input, textarea, select, [contenteditable="true"], .mt-drawer, .mt-preview'))) return;
    if (!selectedSet.size) return;
    e.preventDefault(); deleteSelected();
  };
  document.addEventListener('keydown', mtKeyHandler);

  // ---- toolbar (floating, minimalistic) ----
  const findIn = h('input', { type: 'search', class: 'mt-find', placeholder: 'Find…', oninput: () => { filter = findIn.value.trim().toLowerCase(); paint(); }, onkeydown: e => { if (e.key === 'Enter') { const m = visibleNodes().find(n => (n.title + ' ' + n.body).toLowerCase().includes(filter)); if (m) { selectedSet.clear(); selectedSet.add(m.id); selectedId = m.id; paint(); focusNode(m); } } } });
  zoomLabel = h('span', { class: 'mt-zoom' }, '80%');
  const selectBtn = h('button', { class: 'mt-tbtn', type: 'button', title: 'Select mode: drag a box to pick nodes, then drag them together (or Shift-drag anytime)', onclick: () => { selectMode = !selectMode; selectBtn.classList.toggle('on', selectMode); viewport.classList.toggle('selecting', selectMode); } }, '⬚');
  const delBtn = h('button', { class: 'mt-tbtn danger', type: 'button', title: 'Delete the selected node(s) and their links (or press Delete)', onclick: deleteSelected }, icon('trash', 16));
  const toolbar = h('div', { class: 'mt-toolbar' },
    findIn,
    h('div', { class: 'mt-zoomctl' }, h('button', { class: 'mt-tbtn', type: 'button', title: 'Zoom out', onclick: () => zoomBy(1 / 1.2) }, '−'), zoomLabel, h('button', { class: 'mt-tbtn', type: 'button', title: 'Zoom in', onclick: () => zoomBy(1.2) }, '＋')),
    h('button', { class: 'mt-tbtn wide', type: 'button', title: 'Fit everything to the screen', onclick: fit }, '⤢ Fit'),
    h('select', { class: 'mt-arrange', title: 'Arrange the map', onchange: e => { const v = e.target.value; if (v) { arrange(v); e.target.value = ''; } } },
      h('option', { value: '' }, 'Arrange…'),
      h('option', { value: 'classified' }, 'Classified (topics▸studies)'),
      h('option', { value: 'layered' }, 'Layered (sectors▸categories▸studies)'),
      h('option', { value: 'ttb' }, 'Tidy tree ↓'),
      h('option', { value: 'ltr' }, 'Tidy tree →'),
      h('option', { value: 'radial' }, 'Radial'),
      h('option', { value: 'type' }, 'By type')),
    selectBtn, delBtn,
    h('button', { class: 'mt-tbtn', type: 'button', title: 'Collapse every branch', onclick: () => { nb.nodes.filter(n => childrenOf(n.id).length).forEach(n => collapsed.add(n.id)); saveCollapsed(); paint(); setTimeout(fit, 20); } }, '⊟'),
    h('button', { class: 'mt-tbtn', type: 'button', title: 'Expand everything', onclick: () => { collapsed.clear(); saveCollapsed(); paint(); } }, '⊞'));

  // ---- left sidebar ----
  const side = h('div', { class: 'mt-side' });
  function drawSide() {
    const groups = NTYPES.map(([t]) => [t, visibleNodes().filter(n => n.type === t)]).filter(([, l]) => l.length);
    side.replaceChildren(
      h('div', { class: 'mt-add' }, h('div', { class: 'meta' }, 'Add to the tree'),
        h('div', { class: 'mt-add-grid' }, ...NTYPES.map(([t, em, lb]) => h('button', { class: 'mt-add-btn', type: 'button', title: lb, onclick: () => addNode(t) }, em, h('span', {}, lb))))),
      linkFrom ? h('div', { class: 'note', style: 'margin:8px 0' }, 'Linking… click a node to connect, or ', h('button', { class: 'linkbtn', type: 'button', onclick: () => { linkFrom = null; paint(); } }, 'cancel')) : null,
      ...groups.map(([t, list]) => h('details', { class: 'mt-group', open: t === 'question' },
        h('summary', {}, `${tEmoji(t)} ${tLabel(t)} (${list.length})`),
        h('div', { class: 'mt-group-list' }, ...list.map(n => h('button', { class: 'mt-side-item', type: 'button', onclick: () => { selectedSet.clear(); selectedSet.add(n.id); selectedId = n.id; paint(); focusNode(n); } },
          h('b', {}, (n.title || '(untitled)').slice(0, 70)), n.type === 'study' && n.studyMeta?.title ? h('span', { class: 'meta' }, n.studyMeta.title.slice(0, 50)) : null))))),
      h('div', { class: 'mt-side-foot' }, h('a', { class: 'btn ghost small', href: `#trees/${nb.id}/picos` }, 'Pull PICOS data')));
  }

  // ---- node editor (right drawer) ----
  function openEditor(n) {
    const typeSel = h('select', { onchange: () => { n.type = typeSel.value; n.color = tColor(n.type); saveNb(nb); paint(); } }, ...NTYPES.map(([t, em, lb]) => h('option', { value: t, selected: t === n.type }, `${em} ${lb}`)));
    const titleIn = h('input', { type: 'text', value: n.title, placeholder: n.type === 'question' ? 'Your question…' : 'Title…' });
    const bodyTa = h('textarea', { rows: 4, placeholder: 'Your words — reasoning, justification, doubts…' }); bodyTa.value = n.body || '';
    const docsBox = h('div', { class: 'mt-docs' });
    const drawDocs = () => docsBox.replaceChildren(...(n.docs || []).map((d, i) => h('div', { class: 'row' }, h('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer' }, d.label || d.url), h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { n.docs.splice(i, 1); saveNb(nb); drawDocs(); } }, '×'))));
    drawDocs();
    const studyBox = h('div', {});
    const studyIn = h('input', { type: 'text', placeholder: 'PMCID / DOI / search term' });
    const drawStudy = () => { if (n.type !== 'study') { studyBox.replaceChildren(); return; } studyBox.replaceChildren(
      n.studyKey ? h('div', { class: 'row' }, h('b', {}, '' + (n.studyMeta?.title || n.studyKey).slice(0, 60)), h('button', { class: 'linkbtn', type: 'button', onclick: () => openStudyPreview(n) }, 'Read'), h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { n.studyKey = null; n.studyMeta = null; saveNb(nb); drawStudy(); paint(); } }, 'Detach')) : null,
      h('div', { class: 'row' }, studyIn, h('button', { class: 'btn small', type: 'button', onclick: attachStudy }, 'Attach'))); };
    async function attachStudy() {
      const q = studyIn.value.trim(); if (!q) return; studyIn.disabled = true;
      try { const A = await import('./api.js'); let key = null, meta = null;
        if (/^PMC\d+$/i.test(q) || /^10\.\d{4,}\//.test(q) || /^\d+$/.test(q)) { const a = await A.getArticle(/^PMC/i.test(q) ? q.toUpperCase() : q); key = A.keyOf(a); meta = { title: a.title, year: a.year, journal: a.journal }; }
        else { const r = await A.searchArticles({ query: q, pageSize: 1, openOnly: false }); const a = (r.items || [])[0]; if (a) { key = a.pmcid || a.doi || a.id; meta = { title: a.title, year: a.year, journal: a.journal }; } }
        if (!key) toast('No study found for that.'); else { n.studyKey = key; n.studyMeta = meta; if (!n.title) { n.title = meta?.title || key; titleIn.value = n.title; } saveNb(nb); drawStudy(); paint(); toast('Study attached'); }
      } catch (e) { toast('Could not attach: ' + e.message); } studyIn.disabled = false;
    }
    drawStudy();
    const linksBox = h('div', { class: 'mt-links' });
    const drawLinks = () => { const es = nb.edges.filter(e => e.from === n.id || e.to === n.id); linksBox.replaceChildren(es.length ? h('ul', { class: 'mt-link-list' }, ...es.map(e => { const other = findNode(e.from === n.id ? e.to : e.from); return h('li', {}, h('span', {}, `↔ ${tEmoji(other?.type)} ${(other?.title || 'node').slice(0, 42)}`), e.label ? h('span', { class: 'meta' }, ' — ' + e.label) : null, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { nb.edges = nb.edges.filter(x => x.id !== e.id); saveNb(nb); drawLinks(); paint(); } }, 'remove')); })) : h('p', { class: 'meta' }, 'No links yet. Use ↔ Link on a node to connect ideas.')); };
    drawLinks();
    const supBox = h('div', { class: 'mt-support-box' });
    const drawSup = () => { if (n.type === 'study') { supBox.replaceChildren(); return; } const studies = studyNeighbors(n.id); supBox.replaceChildren(
      h('label', { class: 'meta' }, `Supporting studies (${studies.length})`),
      studies.length ? h('ul', { class: 'mt-link-list' }, ...studies.map(o => h('li', {}, h('span', {}, (o.studyMeta?.title || o.title || o.studyKey || 'study').slice(0, 46)), o.studyKey ? h('button', { class: 'linkbtn', type: 'button', onclick: () => openStudyPreview(o) }, 'Read') : null))) : h('p', { class: 'meta' }, 'Link study nodes to this conclusion (↔ Link), or pull them from PICOS.')); };
    drawSup();
    const save = () => { n.title = titleIn.value.trim(); n.body = bodyTa.value.trim(); saveNb(nb); paint(); };
    const drawer = h('div', { class: 'mt-drawer' },
      h('div', { class: 'mt-drawer-head' }, h('b', {}, `${tEmoji(n.type)} Edit node`), h('button', { class: 'iconbtn sm', type: 'button', onclick: () => drawer.remove() }, icon('close', 18))),
      h('label', { class: 'meta' }, 'Type'), typeSel,
      h('label', { class: 'meta' }, 'Title'), titleIn,
      h('label', { class: 'meta' }, 'Your notes'), bodyTa,
      studyBox,
      n.type === 'question' ? h('button', { class: 'btn ghost small', type: 'button', style: 'margin:6px 0', onclick: async ev => { const btn = ev.currentTarget; btn.disabled = true; const old = btn.textContent; btn.textContent = 'Searching…'; try { const added = await pullStudiesForQuestion(nb, n); if (added != null) { paint(); drawSup(); toast(`Added ${added} stud${added === 1 ? 'y' : 'ies'}`); } } catch (e) { toast('Search failed: ' + e.message); } btn.disabled = false; btn.textContent = old; } }, '⤓ Pull studies for this question') : null,
      h('label', { class: 'meta' }, 'Links / documents'),
      h('div', { class: 'row' }, h('button', { class: 'linkbtn', type: 'button', onclick: () => { const url = prompt('Link URL (https://… or #paper/…):', ''); if (url) { const label = prompt('Label (optional):', '') || url; (n.docs = n.docs || []).push({ url: url.trim(), label: label.trim() }); saveNb(nb); drawDocs(); } } }, '＋ Add link / document')),
      docsBox,
      supBox,
      h('label', { class: 'meta' }, 'Connections'), linksBox,
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:10px' },
        h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (confirm('Delete this node and its links?')) { nb.nodes = nb.nodes.filter(x => x.id !== n.id); nb.edges = nb.edges.filter(e => e.from !== n.id && e.to !== n.id); saveNb(nb); drawer.remove(); paint(); } } }, 'Delete node'),
        h('button', { class: 'btn small', type: 'button', onclick: () => { save(); drawer.remove(); } }, 'Save')));
    titleIn.addEventListener('change', save); bodyTa.addEventListener('change', save);
    wrap.querySelectorAll('.mt-drawer').forEach(d => d.remove()); wrap.append(drawer);
  }

  wrap.append(side, viewport, toolbar);
  paint();
  requestAnimationFrame(() => setTimeout(() => { const want = sessionStorage.getItem('mt:arrange:' + nb.id); if (want) { sessionStorage.removeItem('mt:arrange:' + nb.id); arrange(want); } else fit(); }, 40));
  return wrap;
}

// =========================================================================
// SHARED: load a study's text into a .reader element and mount the highlighter
// =========================================================================
async function mountStudyReader(readerEl, studyKey) {
  try {
    const A = await import('./api.js'); const a = await A.getArticle(studyKey);
    const abs = A.abstractSections(a.abstractHtml); let full = null;
    if (a.pmcid && a.hasFullText) { try { full = await A.getFullText(a.pmcid); } catch { /* abstract only */ } }
    readerEl.replaceChildren();
    if (abs.length) readerEl.append(h('section', {}, h('h2', {}, 'Abstract'), ...abs.map(s => h('p', {}, (s.title && s.title !== 'Abstract' ? s.title + ': ' : '') + s.text))));
    (full?.sections || []).forEach(s => readerEl.append(h('section', {}, h('h2', {}, s.title), ...(s.paras && s.paras.length ? s.paras : [s.text]).map(p => h('p', {}, p)))));
    if (!readerEl.childElementCount) readerEl.append(h('p', { class: 'meta' }, 'No readable text for this record. Open the full page.'));
    import('./notes.js').then(N => readerEl.prepend(N.enableNotes(readerEl, { key: A.keyOf(a), title: a.title, journal: a.journal, year: a.year, doi: a.doi, href: `#paper/${encodeURIComponent(studyKey)}/read` }))).catch(() => {});
  } catch (e) { readerEl.replaceChildren(h('div', { class: 'warn' }, 'Could not load this study: ' + e.message)); }
}

// Pull real studies that answer a question: searches the literature and attaches the top results as study nodes
// (deduped by study key) linked to the question with "answers". Real search records only — no AI invents anything.
async function pullStudiesForQuestion(nb, q, place) {
  const A = await import('./api.js');
  const query = (q.title || '').replace(/\?+\s*$/, '').trim();
  if (!query) { toast('Give the question a title first'); return null; }
  const r = await A.searchArticles({ query, pageSize: 25, openOnly: false });
  const items = r.items || []; let added = 0;
  for (const a of items) {
    let key; try { key = A.keyOf(a); } catch { key = a.pmcid || a.doi || ''; }
    if (!key) continue;
    let sn = nb.nodes.find(n => n.type === 'study' && n.studyKey === key);
    if (!sn) { const p = place ? place() : { x: Math.round((q.x || 1800) + (Math.random() - 0.5) * 500), y: Math.round((q.y || 1200) + 320 + Math.random() * 320) }; sn = node('study', (a.title || key).slice(0, 160), '', p.x, p.y); sn.studyKey = key; sn.studyMeta = { title: a.title, year: a.year, journal: a.journal }; nb.nodes.push(sn); added++; }
    if (!nb.edges.some(e => (e.from === q.id && e.to === sn.id) || (e.from === sn.id && e.to === q.id))) nb.edges.push(edge(q.id, sn.id, 'answers'));
  }
  saveNb(nb); return added;
}

// =========================================================================
// FLOATING STUDY PREVIEW (reuses the reader + notes.js highlighter)
// =========================================================================
let currentNbId = null;
let mtKeyHandler = null; // delete-selected keyboard shortcut for the map (removed/re-added per render so it never stacks)
let mtPreviewEsc = null; // Esc-to-close for the expanded study view
async function openStudyPreview(n, opts = {}) {
  closeStudyPreview();
  const readerEl = h('article', { class: 'reader' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading the study…'));
  const quoteBtn = h('button', { class: 'btn small ghost', type: 'button', title: 'Add the selected text to this node', onclick: pullQuote }, '＋ Quote → node');
  // auto background blur: a dimmed, blurred backdrop so the opened study stands alone, in focus
  const backdrop = h('div', { class: 'mt-backdrop', onclick: closeStudyPreview });
  const expandBtn = h('button', { class: 'iconbtn sm', type: 'button', title: 'Expand / shrink', onclick: () => { const ex = panel.classList.toggle('expanded'); backdrop.style.display = ex ? '' : 'none'; expandBtn.textContent = ex ? '⤡' : '⤢'; } }, '⤢');
  const panel = h('div', { class: 'mt-preview expanded', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Study' },
    h('div', { class: 'mt-preview-head' }, h('b', {}, '' + (n.studyMeta?.title || n.studyKey).slice(0, 110)), h('span', { class: 'spacer' }), quoteBtn,
      h('a', { class: 'btn small ghost', href: `#paper/${encodeURIComponent(n.studyKey)}/read`, target: '_blank' }, 'Full page ↗'),
      expandBtn,
      h('button', { class: 'iconbtn sm', type: 'button', title: 'Close (Esc)', onclick: closeStudyPreview }, icon('close', 18))),
    readerEl);
  document.body.append(backdrop, panel);
  if (mtPreviewEsc) document.removeEventListener('keydown', mtPreviewEsc);
  mtPreviewEsc = e => { if (e.key === 'Escape') closeStudyPreview(); };
  document.addEventListener('keydown', mtPreviewEsc);
  function pullQuote() { const t = (window.getSelection()?.toString() || '').replace(/\s+/g, ' ').trim(); if (!t) { toast('Select some text in the study first'); return; } const nb = getNb(currentNbId); if (!nb) return; const nn = nb.nodes.find(x => x.id === n.id); if (!nn) return; nn.body = (nn.body ? nn.body + '\n\n' : '') + '“' + t + '”'; saveNb(nb); toast('Quote added to this node'); }
  mountStudyReader(readerEl, n.studyKey);
}
function closeStudyPreview() {
  document.querySelectorAll('.mt-preview, .mt-backdrop').forEach(el => el.remove());
  if (mtPreviewEsc) { document.removeEventListener('keydown', mtPreviewEsc); mtPreviewEsc = null; }
}

// =========================================================================
// STUDY GUIDE VIEW — a readable, scratch→advanced study document built from
// the real scan (topicCurriculum). Paragraphs, plain-English study-design
// notes, a learning path and per-heading evidence. Quotes are verbatim;
// nothing here is AI-generated.
// =========================================================================
const G_ASPECT_DESC = {
  structure: 'The physical make-up — the parts a structure is built from and how they fit together. Usually the first thing described and the easiest to agree on.',
  composition: 'What it is made of at the molecular and cellular level — the building blocks and their proportions.',
  architecture: 'How those parts are organised in space — layers, fibre direction, geometry — and why the arrangement matters for how it works.',
  development: 'How it forms and changes across the life course — growth, maturation and ageing.',
  mechanism: 'How it works: the physiological and molecular processes that let it do its job.',
  load: 'How it responds to force, stress and use — the mechanics and its adaptation to loading.',
  injury: 'How it fails or is damaged — the patterns, causes and risk factors for injury or disease.',
  healing: 'How it repairs — the biology of recovery and remodelling, and what helps or hinders it.',
  nutrition: 'The dietary and metabolic inputs that support or impair it.',
  treatment: 'What has been tried to protect, repair or improve it — the interventions and their evidence.',
  outcome: 'What those interventions and exposures actually change — the measured results that matter.',
  intercorrelation: 'How it connects to other tissues and systems — the relationships that cross specialty lines.',
  more: 'Further headings from the scan that did not fall under one spine aspect above.'
};
const G_LEVELS = [
  ['basic', '🟢 Start here — established', 'Well-settled ground. Read these first: they are the shared foundation the rest builds on.'],
  ['intermediate', '🟡 Build on it — actively researched', 'Being worked on now, with trials or a review underway. Solid but still moving.'],
  ['advanced', '🔴 Frontier — emerging, contested or barely tested', 'The edge: new, disputed or thinly studied. Read with the caveats in mind.']
];
const G_CONSENSUS = {
  strong: 'Strong — backed by two or more systematic reviews',
  moderate: 'Moderate — one systematic review',
  trials: 'Tested in randomised trials, not yet reviewed together',
  limited: 'Limited — few or lower-tier studies so far'
};
const G_DESIGNS = [
  ['Systematic review / meta-analysis', 'Gathers and critically appraises every study on a question; a meta-analysis also combines their results statistically. Top of the hierarchy because it summarises the whole evidence base, not one sample.'],
  ['Randomised controlled trial (RCT)', 'Participants are assigned to the intervention or a comparison by chance. That randomisation is what lets a trial support a cause-and-effect claim.'],
  ['Cohort study', 'Follows groups over time to see who develops the outcome. Observational — it shows association and can be confounded by other differences between the groups.'],
  ['Case–control study', 'Starts from people with and without the outcome and looks back at their exposures. Efficient for rare outcomes; prone to recall and selection bias.'],
  ['Case series / report', 'Describes one or a few cases. Good for raising signals and documenting rare events, not for general conclusions.'],
  ['Narrative review / expert opinion', 'Experience and reasoning without a systematic method. Often the starting point when little firmer evidence exists yet.']
];
function openGuideStudy(st) { if (st && st.key) openStudyPreview({ id: 'guide', studyKey: st.key, studyMeta: { title: st.title, year: st.year, journal: st.journal } }); }
function gQuote(f) {
  const cite = f.key
    ? h('cite', {}, '— ', h('a', { href: '#', onclick: e => { e.preventDefault(); openGuideStudy(f); } }, (f.title || 'source').slice(0, 90)))
    : (f.title ? h('cite', {}, '— ' + f.title.slice(0, 90)) : null);
  return h('blockquote', { class: 'g-quote' }, '“' + f.s + '”', cite);
}
function gStudyRow(st) {
  return h('div', { class: 'g-study' },
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => openGuideStudy(st) }, 'Read'),
    h('span', { class: 'g-study-t' }, (st.title || st.key).slice(0, 150)),
    h('span', { class: 'g-study-m' }, [st.rct ? 'RCT' : null, st.sr ? 'review' : null, st.year || null, st.journal || null].filter(Boolean).join(' · ')));
}
function gCard(cat) {
  const badge = h('span', { class: 'g-pill c-' + cat.consensus }, G_CONSENSUS[cat.consensus] || cat.consensus);
  const body = [
    h('div', { class: 'g-card-head' }, h('b', {}, cat.name), badge),
    h('p', { class: 'g-stat' }, `${cat.n.toLocaleString()} ${cat.n === 1 ? 'study' : 'studies'} · ${cat.rct} randomised trial${cat.rct === 1 ? '' : 's'} · ${cat.sr} review${cat.sr === 1 ? '' : 's'} · in ${cat.secName}`)
  ];
  (cat.findings || []).filter(f => f && f.s).forEach(f => body.push(gQuote(f)));
  if (cat.conflict) {
    body.push(h('div', { class: 'g-conflict' },
      h('div', { class: 'g-conflict-h' }, 'Studies disagree here'),
      h('div', { class: 'g-conflict-side pos' }, h('span', { class: 'g-lbl' }, 'Supports'), ...cat.conflict.pos.map(x => gQuote(x))),
      h('div', { class: 'g-conflict-side neg' }, h('span', { class: 'g-lbl' }, 'Against'), ...cat.conflict.neg.map(x => gQuote(x)))));
  }
  if (cat.studies && cat.studies.length) body.push(h('details', { class: 'g-studies' }, h('summary', {}, `Key studies (${cat.studies.length})`), ...cat.studies.map(gStudyRow)));
  return h('div', { class: 'g-card lvl-' + cat.level }, ...body);
}
// The user's OWN mind-tree notes for this topic — note/view/theory/mystery/finding/gap nodes they wrote
// (and clips they saved from Watch & listen), excluding the auto-generated scan nodes (picos/lib/curr) and
// the structural division/study nodes. Shown in the guide beside the evidence; these are their words, not findings.
const NOTE_KEEP = new Set(['note', 'view', 'theory', 'mystery', 'finding', 'gap']);
// The user's OWN notes in a notebook (hand-written + saved clips), excluding auto scan nodes and structure.
function userNoteNodes(nb) {
  const AUTO = n => n.picos || n.lib || n.curr;
  return (nb.nodes || [])
    .filter(n => !AUTO(n) && NOTE_KEEP.has(n.type) && (String(n.title || '').trim() || String(n.body || '').trim()))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}
// Count of the user's notes for a topic query (matched to a notebook the same way openStudyGuide does).
function notebookForTopic(query) {
  const low = String(query || '').toLowerCase();
  return listNbs().find(n => (n.picosQuery || '').toLowerCase() === low) || listNbs().find(n => (n.title || '').toLowerCase() === low) || null;
}
function countUserNotesFor(query) {
  const nb = notebookForTopic(query);
  return nb ? userNoteNodes(nb).length : 0;
}
// Open the topic's single study-guide view (studies + your notes & saved clips in one page), scrolled to the notes.
function openTopicNotes(query) {
  const nb = notebookForTopic(query);
  if (!nb) { import('./picosmap.js').then(P => P.openStudyGuide(query)).catch(() => {}); return; }
  sessionStorage.setItem('mt:guidescroll:' + nb.id, 'g-notes');
  location.hash = `#trees/${nb.id}/guide`;
}
function guideNotes(nb) {
  const mine = userNoteNodes(nb);
  const card = n => {
    const mediaUrl = n.media && n.media.url;
    const docs = (n.docs || []).filter(d => d && d.url && (!mediaUrl || d.url !== mediaUrl));
    return h('div', { class: 'g-note t-' + n.type, style: `--c:${n.color || tColor(n.type)}` },
      h('div', { class: 'g-note-head' },
        h('span', { class: 'g-note-emoji' }, tEmoji(n.type)),
        h('span', { class: 'g-note-type' }, tLabel(n.type)),
        n.media ? h('span', { class: 'g-note-media' }, n.media.kind === 'audio' ? 'saved clip' : 'saved clip') : null),
      n.title ? h('b', { class: 'g-note-title' }, n.title) : null,
      n.body ? h('p', { class: 'g-note-body' }, n.body) : null,
      (mediaUrl || docs.length) ? h('div', { class: 'g-note-links' },
        mediaUrl ? h('a', { href: n.media.url, target: '_blank', rel: 'noopener noreferrer' }, n.media.kind === 'audio' ? '▶ Listen at source' : '▶ Watch at source') : null,
        ...docs.map(d => h('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer' }, (d.label || d.url).slice(0, 60)))) : null);
  };
  return h('section', { class: 'g-aspect g-notes', id: 'g-notes' },
    h('h3', {}, `Your notes & saved clips${mine.length ? ` (${mine.length})` : ''}`),
    h('p', { class: 'g-desc' }, 'Your own notes, views, theories and the clips you saved to this tree — kept on this device, shown here beside the evidence. These are your words, not study findings.'),
    mine.length
      ? h('div', { class: 'g-notegrid' }, ...mine.map(card))
      : h('p', { class: 'meta' }, 'No notes yet. Add a note, view or theory in the Map tree or Chat — they’ll appear here.'));
}
// Figures section — the real figures from the open-access studies already in this scan, each with its own caption
// (the authors' figure legend — the accurate, labelled description) and a link to its source study. Images come from
// the PMC Open Access cloud archive via figures.js, under each study's open-access licence. No new image source, no
// web-image scraping, nothing AI-generated. Studies are quality-first (trials/reviews first) from across the learning
// framework; loading is deferred until the section scrolls near view and bounded so it never blocks or floods the network.
function guideFigures(c) {
  const sec = h('section', { class: 'g-aspect g-figs', id: 'g-figs' },
    h('h3', {}, 'Figures from the open-access studies'),
    h('p', { class: 'g-desc' }, 'Figures from the open-access studies in this scan, each shown with its own caption from the paper and a link to its source. These are the authors’ own figures, under each study’s open-access licence — not web images, and not AI-generated. They illustrate the topic; they are not evidence on their own.'));
  const grid = h('div', { class: 'g-figgrid' }, h('div', { class: 'g-fig-loading empty' }, h('span', { class: 'spinner' }), ' Finding figures in the open-access studies…'));
  sec.append(grid);

  // collect open-access study keys (PMCIDs) across the learning-framework aspects, quality-ordered, deduped
  const seen = new Set(); const studies = [];
  for (const a of (c.aspects || [])) for (const cat of (a.cats || [])) for (const s of (cat.studies || [])) {
    if (!/^PMC\d+$/i.test(s.key || '') || seen.has(s.key)) continue;
    seen.add(s.key); studies.push({ key: s.key, title: s.title, year: s.year, journal: s.journal, aspect: a.label });
    if (studies.length >= 16) break;
  }
  if (!studies.length) { grid.replaceChildren(h('p', { class: 'meta' }, 'No open-access studies with figures in this scan yet — open a study from the library to see its figures.')); return sec; }

  let started = false;
  const load = async () => {
    if (started) return; started = true;
    let api, figmod;
    try { [api, figmod] = await Promise.all([import('./api.js'), import('./figures.js')]); }
    catch { grid.replaceChildren(h('p', { class: 'meta' }, 'Could not load the figure viewer.')); return; }
    const MAX_FIGS = 12, PER_STUDY = 4, MAX_STUDIES = 8;
    const pick = studies.slice(0, MAX_STUDIES);
    // Fetch the studies' open-access full text in parallel, each with its own short timeout: one slow study can't
    // stall the gallery, and the whole strip fills in about the time of the slowest responder rather than the sum.
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), ms))]);
    const results = await Promise.all(pick.map(s =>
      withTimeout(api.getFullText(s.key), 15000).then(full => ({ s, full })).catch(() => ({ s, full: null }))));
    const cards = [];
    for (const { s, full } of results) {
      if (cards.length >= MAX_FIGS) break;
      const figs = (full?.figures || []).filter(f => f.href).slice(0, PER_STUDY);
      for (const f of figs) {
        if (cards.length >= MAX_FIGS) break;
        cards.push(h('figure', { class: 'g-fig' },
          figmod.figImg(s.key, f, 'g-fig-img'),
          h('figcaption', { class: 'g-fig-cap' },
            h('span', { class: 'g-fig-aspect' }, s.aspect || ''),
            h('b', { class: 'g-fig-label' }, f.label || 'Figure'),
            f.caption ? h('span', { class: 'g-fig-text' }, ' ' + f.caption) : null,
            h('span', { class: 'g-fig-src' }, ' — ',
              h('a', { href: `#paper/${encodeURIComponent(s.key)}`, title: 'Open this study' }, (s.title || s.key).slice(0, 90)),
              s.year ? ` (${s.year})` : '', s.journal ? ` · ${s.journal}` : ''))));
      }
    }
    if (!cards.length) { grid.replaceChildren(h('p', { class: 'meta' }, 'The open-access studies in this scan don’t list figure files yet. You can still open any study to read it.')); return; }
    grid.replaceChildren(...cards);
  };

  // Load shortly after the guide paints — bounded (few studies, a dozen figures) so the network stays polite, but not
  // gated on scroll: the section sits near the top and figures are wanted here, so a scroll-observer only risked never
  // firing.
  setTimeout(load, 150);
  return sec;
}
function guideDoc(c, nb) {
  const date = c.at ? new Date(c.at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const scrollTo = id => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const chip = (lbl, val) => h('span', { class: 'g-chip' }, h('b', {}, val), ' ' + lbl);

  // header + provenance
  const header = h('header', { class: 'g-head' },
    h('h1', {}, '' + c.query),
    h('p', { class: 'g-sub' }, 'A study guide built from the evidence scan — read top to bottom to go from the settled basics to the open frontier.'),
    h('div', { class: 'g-chips' },
      chip('studies', (c.counts.studies || c.total).toLocaleString()),
      chip('randomised trials', (c.counts.rct || 0).toLocaleString()),
      chip('reviews', (c.counts.reviews || 0).toLocaleString()),
      chip('aspects', String(c.aspects.length))),
    h('p', { class: 'g-prov' }, `Built from ${(c.total).toLocaleString()} real records${date ? ', scanned ' + date : ''}. Every quotation is verbatim from a study abstract; the study-design notes below are standard research methodology, not conclusions about this topic. Agreement and disagreement are flagged from what the studies themselves say — not an AI verdict. Nothing here is AI-generated.`));

  // how to read — study-design legend
  const legend = h('details', { class: 'g-legend', open: true },
    h('summary', {}, 'How to read the evidence (study designs, strongest first)'),
    h('p', { class: 'g-legend-intro' }, 'Not all evidence carries the same weight. From strongest to weakest:'),
    h('ol', { class: 'g-designs' }, ...G_DESIGNS.map(([t, d]) => h('li', {}, h('b', {}, t), ' — ' + d))),
    h('p', { class: 'g-legend-note' }, 'In each heading below you will see how many randomised trials and reviews back it, and a consensus label from that mix. 🟢/🟡/🔴 mark how settled the heading is.'));

  // learning path
  const path = h('nav', { class: 'g-path' },
    h('h2', {}, 'Learning path'),
    h('p', { class: 'meta' }, 'Superficial → deep. Click any step to jump to it.'),
    h('ol', {},
      h('li', {}, h('a', { href: '#', onclick: e => { e.preventDefault(); scrollTo('g-notes')(); } }, 'Your notes & saved clips')),
      h('li', {}, h('a', { href: '#', onclick: e => { e.preventDefault(); scrollTo('g-figs')(); } }, 'Figures from the studies')),
      ...c.aspects.map((a, i) => h('li', {},
      h('a', { href: '#', onclick: e => { e.preventDefault(); scrollTo('g-asp-' + a.key)(); } }, a.label),
      h('span', { class: 'g-path-n' }, ` ${a.cats.length} heading${a.cats.length === 1 ? '' : 's'}`)))));

  // aspect sections
  const sections = c.aspects.map((a, i) => {
    const byLevel = G_LEVELS.map(([lv, lbl, blurb]) => {
      const cats = a.cats.filter(cat => cat.level === lv);
      if (!cats.length) return null;
      return h('div', { class: 'g-level lvl-' + lv },
        h('h4', {}, lbl),
        h('p', { class: 'g-level-blurb' }, blurb),
        ...cats.map(gCard));
    }).filter(Boolean);
    return h('section', { class: 'g-aspect', id: 'g-asp-' + a.key },
      h('h3', {}, `${i + 1}. ${a.label}`),
      h('p', { class: 'g-desc' }, G_ASPECT_DESC[a.key] || ''),
      ...byLevel);
  });

  // mixed evidence (headings whose studies disagree)
  const conflicts = [];
  c.aspects.forEach(a => a.cats.forEach(cat => { if (cat.conflict) conflicts.push(cat); }));
  const extra = [];
  if (conflicts.length) extra.push(h('section', { class: 'g-aspect g-mixed', id: 'g-mixed' },
    h('h3', {}, 'Where the evidence disagrees'),
    h('p', { class: 'g-desc' }, 'Headings where some studies found a benefit and others did not. Disagreement is normal in a live field — these are the questions worth reading both sides of.'),
    ...conflicts.map(gCard)));

  if (c.common && c.common.length) extra.push(h('section', { class: 'g-aspect', id: 'g-common' },
    h('h3', {}, 'Common theory — what every specialty returns to'),
    h('p', { class: 'g-desc' }, 'The headings that appear across the most studies. These are the shared ideas the whole field is built around.'),
    h('ul', { class: 'g-list' }, ...c.common.map(x => h('li', {}, h('b', {}, x.name), ` — ${x.n.toLocaleString()} studies · ${x.sec}`)))));

  if (c.specialties && c.specialties.length) extra.push(h('section', { class: 'g-aspect', id: 'g-spec' },
    h('h3', {}, 'Specialties mapping this topic'),
    h('p', { class: 'g-desc' }, 'The same topic seen through different disciplines — each brings its own headings. This is how one subject pulls in many specialties.'),
    h('div', { class: 'g-spec-grid' }, ...c.specialties.map(s => h('div', { class: 'g-spec-card' },
      h('b', {}, s.name),
      h('div', { class: 'meta' }, s.cats.slice(0, 6).map(x => `${x.name} (${x.n})`).join(' · ')))))));

  if (c.crossover && c.crossover.length) extra.push(h('section', { class: 'g-aspect', id: 'g-cross' },
    h('h3', {}, 'Cross-cutting studies (span three or more specialties)'),
    h('p', { class: 'g-desc' }, 'The studies that join several specialties at once — usually the most integrative work, and a good way into the advanced material.'),
    ...c.crossover.map(gStudyRow)));

  if (c.gaps && c.gaps.length) extra.push(h('section', { class: 'g-aspect', id: 'g-gaps' },
    h('h3', {}, 'Gaps — pairs no study has tested'),
    h('p', { class: 'g-desc' }, 'Interventions and outcomes that appear separately in the scan but have never been studied together. Open questions, straight from the data.'),
    h('ul', { class: 'g-list' }, ...c.gaps.map(g => h('li', {}, h('b', {}, g.i), ' → ', g.o)))));

  if (c.linking && c.linking.length) extra.push(h('section', { class: 'g-aspect', id: 'g-next' },
    h('h3', {}, 'Study next — what the authors say is still open'),
    h('p', { class: 'g-desc' }, 'Future-research directions quoted verbatim from the studies, plus the untested pairs above phrased as questions.'),
    ...c.linking.map(l => l.from === 'future'
      ? gQuote({ s: l.q, title: l.title, key: l.key })
      : h('p', { class: 'g-q' }, '• ' + l.q))));

  // footer actions
  const footer = h('footer', { class: 'g-foot' },
    h('p', { class: 'meta' }, 'Want this as a map you can rearrange, or the full study library?'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
      h('a', { class: 'btn', href: `#trees/${nb.id}/picos` }, 'Build it on the map →'),
      h('a', { class: 'btn ghost', href: `#picos/${encodeURIComponent(c.query)}`, target: '_blank' }, 'Open the evidence map ↗')));

  const doc = h('article', { class: 'mt-guide-doc' }, header, legend, path, guideNotes(nb), guideFigures(c), ...sections, ...extra, footer);
  // Take the guide away: print / PDF (only the guide is printed) and Markdown for notes apps.
  const slug = String(c.query || 'guide').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'guide';
  header.append(h('div', { class: 'g-actions' },
    h('button', { class: 'btn small', type: 'button', onclick: () => { document.body.classList.add('printing-guide'); const done = () => { document.body.classList.remove('printing-guide'); removeEventListener('afterprint', done); }; addEventListener('afterprint', done); window.print(); setTimeout(done, 1500); } }, 'Print / save as PDF'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`evidara-study-guide-${slug}.md`, guideMarkdown(doc), 'text/markdown') }, 'Download Markdown')));
  return doc;
}
// Grounded "talking area": answers a question ONLY from the studies in this scan and cites them.
// Online + signed in → the free askAI engine summarises the matching sources (never Meridian, never invented
// facts). Offline → it shows the matching verbatim findings. Kept per-notebook in nb.ask.
const G_STOP = new Set('the and for are was were with that this from have has had not but their them they then than into over under also such been being which who whom whose what when where why how its it is as at by of on in to a an or if we our you your can may might will study studies patient patients group groups effect effects result results using used use between among more most less least high low'.split(' '));
function guideAsk(nb, query) {
  if (!Array.isArray(nb.ask)) nb.ask = [];
  let recs = null, loadP = null;
  const keyOf = r => r.pmcid || (r.pmid ? 'MED:' + r.pmid : (r.href || r.doi || r.uid || ''));
  const loadRecs = () => loadP || (loadP = (async () => { try { const P = await import('./picosmap.js'); const t = await P.loadTopic(query); recs = (t && t.recs) || []; } catch { recs = []; } return recs; })());
  const TOK = s => (String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []);
  const retrieve = (q, n = 8) => {
    const qt = [...new Set(TOK(q))].filter(w => !G_STOP.has(w));
    if (!qt.length || !recs) return [];
    return recs.map(r => { const low = ((r.title || '') + ' ' + ((r.q?.findings) || []).join(' ') + ' ' + ((r.q?.limits) || []).join(' ')).toLowerCase(); let s = 0; for (const w of qt) if (low.includes(w)) s++; if ((r.q?.findings || []).length) s += 0.5; return { r, s }; })
      .filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.r);
  };
  const log = h('div', { class: 'mt-ask-log' });
  const input = h('textarea', { class: 'mt-ask-input', rows: 2, placeholder: `Ask anything about ${query}…` });
  const drawMsg = m => h('div', { class: 'mt-ask-msg ' + m.role },
    h('div', { class: 'mt-ask-text' }, m.text),
    m.sources && m.sources.length ? h('div', { class: 'mt-ask-src' }, h('span', { class: 'meta' }, 'From: '),
      ...m.sources.map(s => h('button', { class: 'chip', type: 'button', onclick: () => openGuideStudy(s) }, '' + (s.title || s.key).slice(0, 56)))) : null);
  const draw = () => { log.replaceChildren(...(nb.ask.length ? nb.ask.map(drawMsg) : [h('div', { class: 'empty' }, `Ask about ${query}. Every answer is drawn from the studies in this scan and cites them.`)])); log.scrollTop = log.scrollHeight; };
  async function ask(preset) {
    const q = (preset || input.value).trim(); if (!q) return; input.value = '';
    nb.ask.push({ role: 'me', text: q, at: Date.now() }); saveNb(nb); draw();
    const pend = h('div', { class: 'mt-ask-msg ai' }, h('span', { class: 'spinner' }), ' Reading the studies…'); log.append(pend); log.scrollTop = log.scrollHeight;
    await loadRecs();
    const hits = retrieve(q);
    const sources = hits.map(r => ({ key: keyOf(r), title: r.title || '', text: (((r.q?.findings) || []).join(' ') || r.title || '').slice(0, 1200) })).filter(s => s.text);
    try {
      if (online() && user() && sources.length) {
        const A = await import('./api.js');
        const r = await A.askAI(q, sources.map(s => ({ title: s.title, text: s.text })), 'standard', 'intermediate', { mode: 'answer', engine: 'free' });
        const ans = (r.answer || '').trim();
        nb.ask.push({ role: 'ai', text: ans || 'The studies in this scan do not answer that directly.', sources: sources.slice(0, 6).map(s => ({ key: s.key, title: s.title })), at: Date.now() });
      } else {
        const quotes = []; const seen = new Set();
        for (const r of hits) for (const s of (r.q?.findings || [])) { const k = s.slice(0, 60); if (seen.has(k)) continue; seen.add(k); quotes.push({ s, key: keyOf(r), title: r.title || '' }); if (quotes.length >= 6) break; }
        nb.ask.push({ role: 'ai',
          text: quotes.length ? 'From the studies in this scan:\n\n' + quotes.map(x => '“' + x.s + '”').join('\n\n') : 'No study in this scan has a finding that matches that. Try different words, or widen the scan in the Map.',
          sources: [...new Map(quotes.map(x => [x.key, { key: x.key, title: x.title }])).values()], at: Date.now() });
        if (!online() || !user()) nb.ask.push({ role: 'ai', text: 'Sign in (free) to get a written answer that summarises these studies. Offline, I show the matching verbatim findings only.', at: Date.now() });
      }
    } catch (e) { nb.ask.push({ role: 'ai', text: 'The AI is unavailable right now (' + e.message + '). The matching studies are in the guide beside this panel.', at: Date.now() }); }
    pend.remove(); saveNb(nb); draw();
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } });
  const sugg = ['What is the strongest evidence?', 'What helps — treatments and training?', 'What are the risks or complications?', 'What is still uncertain or debated?'];
  const panel = h('aside', { class: 'mt-guide-ask' },
    h('div', { class: 'mt-ask-head' }, h('b', {}, 'Ask about this topic'),
      h('button', { class: 'iconbtn sm', type: 'button', title: 'Hide the panel', onclick: () => document.querySelector('.mt-guide')?.classList.add('ask-collapsed') }, icon('close', 18))),
    h('p', { class: 'mt-ask-note' }, 'Answers are drawn only from the studies in this scan and cite them. The AI summarises those sources — it never adds facts. Not medical advice.'),
    log,
    h('div', { class: 'mt-ask-sugg' }, ...sugg.map(s => h('button', { class: 'chip', type: 'button', onclick: () => ask(s) }, s))),
    h('div', { class: 'mt-ask-bar' }, input, h('button', { class: 'btn small', type: 'button', onclick: () => ask() }, 'Ask')));
  draw();
  return panel;
}
function guideView(nb) {
  currentNbId = nb.id;
  const query = nb.picosQuery || nb.title;
  const main = h('div', { class: 'mt-guide-main' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Building the study guide from the scan…'));
  const reopen = h('button', { class: 'mt-ask-reopen', type: 'button', title: 'Ask about this topic', onclick: () => wrap.classList.remove('ask-collapsed') }, 'Ask');
  const wrap = h('div', { class: 'mt-guide' }, main, guideAsk(nb, query), reopen);
  (async () => {
    let P, c;
    try { P = await import('./picosmap.js'); c = await P.topicCurriculum(query, { includeAuto: true }); }
    catch (e) { main.replaceChildren(h('div', { class: 'empty' }, 'Could not build the guide: ' + (e?.message || e))); return; }
    if (!c.found) {
      main.replaceChildren(h('div', { class: 'empty' }, 'No scan found for “' + query + '” on this device. Open ',
        h('a', { href: `#picos/${encodeURIComponent(query)}`, target: '_blank' }, 'the evidence map'),
        ', scan the topic once, then come back here.'),
        guideNotes(nb));
      scrollWanted();
      return;
    }
    main.replaceChildren(guideDoc(c, nb));
    scrollWanted();
  })();
  // If we were sent here to read the notes (from the Study-guides hub note count), jump to that section.
  function scrollWanted() {
    const to = sessionStorage.getItem('mt:guidescroll:' + nb.id);
    if (!to) return;
    sessionStorage.removeItem('mt:guidescroll:' + nb.id);
    setTimeout(() => document.getElementById(to)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  }
  return wrap;
}

// =========================================================================
// PICOS VIEW — pull the evidence map's data into the tree
// =========================================================================
function picosView(nb) {
  currentNbId = nb.id;
  const wrap = h('div', { class: 'mt-picos' });
  const body = h('div', { class: 'mt-picos-body' });
  const picker = h('div', { class: 'mt-picos-pick' });
  wrap.append(picker, body);

  const rootDivision = () => nb.nodes.find(n => n.type === 'division') || nb.nodes[0];
  const placeNear = c => { const r = c || rootDivision(); return { x: Math.round((r?.x || 1800) + (Math.random() - 0.5) * 600), y: Math.round((r?.y || 1200) + 320 + Math.random() * 420) }; };
  const findStudyNode = key => nb.nodes.find(n => n.type === 'study' && n.studyKey === key);
  // Add a typed node from PICOS. If `source` has a usable study key, also drop a study node (deduped) and link
  // the conclusion to it with "source", so the finding carries its supporting study onto the map.
  function addPicosNode(type, title, bodyText, source) {
    const root = rootDivision(); const p = placeNear(root);
    const n = node(type, String(title).slice(0, 160), bodyText || '', p.x, p.y);
    nb.nodes.push(n); if (root) nb.edges.push(edge(root.id, n.id, 'from PICOS'));
    let addedStudy = false;
    if (source && source.key) {
      let sn = findStudyNode(source.key);
      if (!sn) { const sp = placeNear(n); sn = node('study', (source.meta?.title || source.key).slice(0, 160), '', sp.x, sp.y); sn.studyKey = source.key; sn.studyMeta = source.meta || null; nb.nodes.push(sn); addedStudy = true; }
      nb.edges.push(edge(n.id, sn.id, 'source'));
    }
    saveNb(nb); toast(addedStudy ? `${tLabel(type)} + its study added to the map` : `${tLabel(type)} added to the map`);
  }

  const srcKey = it => it.pmcid || (it.href && /^PMC/i.test(it.href) ? it.href : '');
  // Build a whole classified tree on the map from a loaded PICOS summary: root → section branches → items (+ studies).
  function buildTreeFromPicos(s) {
    if (!confirm(`Build a classified tree for “${s.query}” on the map?\nIt adds section branches (Interventions, Outcomes, Findings, Limitations, Future, Gaps, Population, Topography) with their items and source studies. Any PICOS branches previously built for this topic are replaced.`)) return;
    const query = s.query;
    // clear previously built structural nodes for this query, then drop any now-orphaned PICOS studies
    const removeIds = new Set(nb.nodes.filter(n => n.picos === query && n.type !== 'study').map(n => n.id));
    nb.nodes = nb.nodes.filter(n => !removeIds.has(n.id));
    nb.edges = nb.edges.filter(e => !removeIds.has(e.from) && !removeIds.has(e.to));
    const connected = new Set(nb.edges.flatMap(e => [e.from, e.to]));
    nb.nodes = nb.nodes.filter(n => !(n.picos === query && n.type === 'study' && !connected.has(n.id)));
    let root = rootDivision();
    if (!root) { root = node('division', nb.title, '', 1800, 1200); nb.nodes.push(root); }
    const cx = root.x, cy = root.y;
    const secDefs = [
      ['💉', 'Interventions', s.interventions, it => ({ type: 'question', title: it.name, body: `${it.n} studies · ${it.rct} RCT (PICOS scan)` })],
      ['🎯', 'Outcomes', s.outcomes, it => ({ type: 'question', title: it.name, body: `${it.n} studies · ${it.rct} RCT (PICOS scan)` })],
      ['✅', 'Findings', s.findings, it => ({ type: 'finding', title: (it.title || it.s).slice(0, 90), body: '“' + it.s + '”', source: srcKey(it), meta: { title: it.title, year: it.year, journal: it.journal } })],
      ['⚠️', 'Limitations', s.limits, it => ({ type: 'note', title: (it.title || it.s).slice(0, 90), body: '“' + it.s + '”', source: srcKey(it), meta: { title: it.title, year: it.year, journal: it.journal } })],
      ['🔭', 'Future directions', s.future, it => ({ type: 'question', title: (it.title || it.s).slice(0, 90), body: '“' + it.s + '”', source: srcKey(it), meta: { title: it.title, year: it.year, journal: it.journal } })],
      ['🕳️', 'Gaps', s.gaps, g => ({ type: 'gap', title: `${g.i} → ${g.o}`, body: 'No study in the scan pairs this intervention with this outcome.' })],
      ['👥', 'Population', s.population, it => ({ type: 'division', title: it.name, body: `${it.n} studies` })],
      ['🦴', 'Topography', s.topography, it => ({ type: 'division', title: it.name, body: `${it.n} studies` })],
    ].filter(d => (d[2] || []).length);
    const nSec = secDefs.length || 1; const R1 = 620;
    let built = 0;
    secDefs.forEach(([em, label, items, mk], si) => {
      const ang = (si / nSec) * Math.PI * 2 - Math.PI / 2;
      const sec = node('division', `${label} (${items.length})`, '', Math.round(cx + Math.cos(ang) * R1), Math.round(cy + Math.sin(ang) * R1));
      sec.picos = query; nb.nodes.push(sec); nb.edges.push(edge(root.id, sec.id, ''));
      const show = items.slice(0, 12); const spread = 1.0;
      show.forEach((it, ci) => {
        const t = show.length > 1 ? (ci / (show.length - 1) - 0.5) * spread : 0; const a2 = ang + t; const r2 = R1 + 340 + (ci % 2) * 150;
        const spec = mk(it);
        const n = node(spec.type, spec.title, spec.body || '', Math.round(cx + Math.cos(a2) * r2), Math.round(cy + Math.sin(a2) * r2));
        n.picos = query; n.color = tColor(spec.type); nb.nodes.push(n); nb.edges.push(edge(sec.id, n.id, '')); built++;
        if (spec.source) {
          let sn = nb.nodes.find(x => x.type === 'study' && x.studyKey === spec.source);
          if (!sn) { sn = node('study', (spec.meta?.title || spec.source).slice(0, 160), '', Math.round(cx + Math.cos(a2) * (r2 + 170)), Math.round(cy + Math.sin(a2) * (r2 + 170))); sn.studyKey = spec.source; sn.studyMeta = spec.meta || null; sn.picos = query; nb.nodes.push(sn); }
          nb.edges.push(edge(n.id, sn.id, 'source'));
        }
      });
    });
    saveNb(nb); sessionStorage.setItem('mt:arrange:' + nb.id, 'classified'); toast(`Built a classified tree — ${built} nodes across ${secDefs.length} branches`);
    location.hash = `#trees/${nb.id}/map`;
  }

  // Build the WHOLE scanned library onto the map, auto-categorised: root → sector divisions → category divisions →
  // every study (deduped by key, so one study links to all its categories). mode 'hq' keeps only the high-quality
  // few per category; 'all' keeps every article (1,000+ supported). Real scanned records only — nothing invented.
  async function buildLibraryFromPicos(mode) {
    const query = nb.picosQuery || nb.title;
    toast('Assembling the library…');
    const P = await import('./picosmap.js');
    const lib = await P.topicLibrary(query, { includeAuto: true });
    if (!lib.found) { toast('Scan this topic in Map ▸ PICOS first'); return; }
    const hq = mode === 'hq';
    const catsPerSector = hq ? 10 : 24, perCat = hq ? 8 : Infinity;
    const plan = lib.sectors.map(s => ({ ...s, cats: s.cats.slice(0, catsPerSector).map(c => ({ ...c, studies: c.studies.slice(0, perCat) })) }));
    const seenKeys = new Set(); let catCount = 0;
    plan.forEach(s => s.cats.forEach(c => { catCount++; c.studies.forEach(st => st.key && seenKeys.add(st.key)); }));
    const uniqueStudies = seenKeys.size, totalNodes = 1 + plan.length + catCount + uniqueStudies;
    if (!confirm(`Build the ${hq ? 'high-quality ' : 'full '}auto-categorised library for “${query}”?\n\n• ${plan.length} sectors\n• ${catCount} categories\n• ${uniqueStudies.toLocaleString()} unique studies\n• ~${totalNodes.toLocaleString()} nodes total${totalNodes > 1500 ? '\n\nThis is a large map — laying it out may take a moment.' : ''}\n\nAny library previously built for this topic is replaced.`)) return;
    // clear a previous library for this query, then drop now-orphaned library studies
    const rm = new Set(nb.nodes.filter(n => n.lib === query && n.type !== 'study').map(n => n.id));
    nb.nodes = nb.nodes.filter(n => !rm.has(n.id));
    nb.edges = nb.edges.filter(e => !rm.has(e.from) && !rm.has(e.to));
    const conn = new Set(nb.edges.flatMap(e => [e.from, e.to]));
    nb.nodes = nb.nodes.filter(n => !(n.lib === query && n.type === 'study' && !conn.has(n.id)));
    let root = rootDivision();
    if (!root) { root = node('division', nb.title, '', 1800, 1200); nb.nodes.push(root); }
    const studyByKey = new Map(nb.nodes.filter(n => n.type === 'study' && n.studyKey).map(n => [n.studyKey, n]));
    let nStudies = 0, nCats = 0;
    for (const s of plan) {
      const secNode = node('division', s.name, '', 0, 0); secNode.lib = query; nb.nodes.push(secNode); nb.edges.push(edge(root.id, secNode.id, ''));
      for (const c of s.cats) {
        const catNode = node('division', c.name, `${c.n} studies · ${c.rct} RCT${c.sr ? ' · ' + c.sr + ' review' : ''}`, 0, 0); catNode.lib = query; nb.nodes.push(catNode); nb.edges.push(edge(secNode.id, catNode.id, '')); nCats++;
        for (const st of c.studies) {
          if (!st.key) continue;
          let sn = studyByKey.get(st.key);
          if (!sn) { sn = node('study', (st.title || st.key).slice(0, 160), '', 0, 0); sn.studyKey = st.key; sn.studyMeta = { title: st.title, year: st.year, journal: st.journal }; sn.lib = query; nb.nodes.push(sn); studyByKey.set(st.key, sn); nStudies++; }
          if (!nb.edges.some(e => e.from === catNode.id && e.to === sn.id)) nb.edges.push(edge(catNode.id, sn.id, ''));
        }
      }
    }
    saveNb(nb); sessionStorage.setItem('mt:arrange:' + nb.id, 'layered');
    toast(`Built ${nStudies.toLocaleString()} studies across ${nCats} categories`);
    location.hash = `#trees/${nb.id}/map`;
  }

  // Topic Study Builder: a scratch→advanced curriculum — superficial→deep aspect spine, each heading ordered
  // Basic→Advanced by evidence maturity, plus specialties, multi-specialty crossovers, consensus/conflict flags,
  // gaps, common theory and linking questions. All from the real scan; nothing invented.
  const LEVEL_TAG = { basic: '🟢 Basic', intermediate: '🟡 Intermediate', advanced: '🔴 Advanced' };
  async function buildCurriculumFromPicos() {
    const query = nb.picosQuery || nb.title;
    toast('Building the study curriculum…');
    const P = await import('./picosmap.js');
    const c = await P.topicCurriculum(query, { includeAuto: true });
    if (!c.found) { toast('Scan this topic in Map ▸ PICOS first'); return; }
    const catCount = c.aspects.reduce((a, x) => a + x.cats.length, 0);
    if (!confirm(`Build a scratch→advanced study curriculum for “${query}”?\n\n• ${c.aspects.length} aspects (superficial→deep)\n• ${catCount} headings, each tagged Basic→Advanced\n• ${c.specialties.length} specialties + ${c.crossover.length} crossover studies\n• ${c.gaps.length} gaps · ${c.linking.length} linking questions\n\nReal scanned records only. Any curriculum previously built for this topic is replaced.`)) return;
    const rm = new Set(nb.nodes.filter(n => n.curr === query && n.type !== 'study').map(n => n.id));
    nb.nodes = nb.nodes.filter(n => !rm.has(n.id));
    nb.edges = nb.edges.filter(e => !rm.has(e.from) && !rm.has(e.to));
    const conn = new Set(nb.edges.flatMap(e => [e.from, e.to]));
    nb.nodes = nb.nodes.filter(n => !(n.curr === query && n.type === 'study' && !conn.has(n.id)));
    let root = rootDivision();
    if (!root) { root = node('division', nb.title, '', 1800, 1200); nb.nodes.push(root); }
    const studyByKey = new Map(nb.nodes.filter(n => n.type === 'study' && n.studyKey).map(n => [n.studyKey, n]));
    const mk = (type, title, body) => { const n = node(type, String(title).slice(0, 160), body || '', 0, 0); n.curr = query; nb.nodes.push(n); return n; };
    const addStudy = st => { if (!st || !st.key) return null; let sn = studyByKey.get(st.key); if (!sn) { sn = node('study', (st.title || st.key).slice(0, 160), '', 0, 0); sn.studyKey = st.key; sn.studyMeta = { title: st.title, year: st.year, journal: st.journal }; sn.curr = query; nb.nodes.push(sn); studyByKey.set(st.key, sn); } return sn; };
    const link = (a, b, lbl) => { if (a && b && !nb.edges.some(e => e.from === a.id && e.to === b.id)) nb.edges.push(edge(a.id, b.id, lbl || '')); };
    // superficial → deep aspect spine
    c.aspects.forEach(a => {
      const asp = mk('division', a.label, ''); link(root, asp);
      a.cats.forEach(cat => {
        const cn = mk('division', cat.name, `${LEVEL_TAG[cat.level]} · consensus: ${cat.consensus} · ${cat.n} studies · ${cat.rct} RCT${cat.sr ? ` · ${cat.sr} rev` : ''} · [${cat.secName}]`);
        link(asp, cn, cat.level);
        cat.studies.forEach(st => link(cn, addStudy(st)));
        if (cat.conflict) {
          const cf = mk('mystery', `Mixed evidence: ${cat.name}`.slice(0, 120), `Supports: “${cat.conflict.pos.map(x => x.s).join('” · “')}”\n\nAgainst: “${cat.conflict.neg.map(x => x.s).join('” · “')}”`);
          link(cn, cf, 'agreement / disagreement');
          [...cat.conflict.pos, ...cat.conflict.neg].forEach(x => link(cf, addStudy(x)));
        }
      });
    });
    // specialty / domain bands
    const specHub = mk('division', 'Specialties / domains', `${c.specialties.length} specialties mapping this topic`); link(root, specHub);
    c.specialties.forEach(s => link(specHub, mk('division', s.name, s.cats.slice(0, 6).map(x => `${x.name} (${x.n})`).join(' · '))));
    // multi-combined specialty crossover studies
    if (c.crossover.length) {
      const xHub = mk('division', `Multi-combined specialty (${c.crossover.length})`, 'Studies spanning three or more specialties — the cross-cutting work.'); link(root, xHub);
      c.crossover.forEach(st => link(xHub, addStudy(st), st.specialties.join('+')));
    }
    // common theory looped
    if (c.common.length) {
      const th = mk('division', 'Common theory (shared across specialties)', 'Headings nearly every specialty returns to.'); link(root, th);
      c.common.forEach(x => link(th, mk('theory', x.name, `${x.n} studies · ${x.sec}`)));
    }
    // gaps to test
    if (c.gaps.length) {
      const gh = mk('division', `Gaps to test (${c.gaps.length})`, 'Intervention → outcome pairs no study has paired yet.'); link(root, gh);
      c.gaps.forEach(g => link(gh, mk('gap', `${g.i} → ${g.o}`, 'No study in the scan pairs these.')));
    }
    // linking questions (study next)
    if (c.linking.length) {
      const lh = mk('division', `Study next (${c.linking.length})`, 'What authors say still needs answering, plus the untested pairs.'); link(root, lh);
      c.linking.forEach(l => { const qn = mk('question', l.q.slice(0, 120), l.from === 'future' ? '“' + l.q + '”' : l.q); if (l.key) link(qn, addStudy({ key: l.key, title: l.title }), 'source'); link(lh, qn); });
    }
    saveNb(nb); sessionStorage.setItem('mt:arrange:' + nb.id, 'layered');
    toast(`Built the curriculum — ${c.aspects.length} aspects, ${catCount} headings`);
    location.hash = `#trees/${nb.id}/map`;
  }

  async function loadPicker() {
    picker.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Looking for scanned topics…'));
    try {
      const P = await import('./picosmap.js'); const topics = await P.listTopics();
      const current = nb.picosQuery || nb.title;
      const sel = h('select', { class: 'mt-picos-select' },
        h('option', { value: '' }, topics.length ? 'Choose a scanned topic…' : 'No topics scanned yet'),
        ...topics.map(t => h('option', { value: t.query, selected: t.query.toLowerCase() === current.toLowerCase() }, `${t.query} — ${t.total.toLocaleString()} studies`)));
      picker.replaceChildren(
        h('div', { class: 'mt-picos-head' },
          h('div', {}, h('b', {}, 'Pull from the evidence map'), h('div', { class: 'meta' }, 'Everything you already mapped in Map ▸ PICOS — findings, limitations, future directions, interventions, outcomes and the untested intervention→outcome gaps — ready to drop into this tree. Real scanned records only; nothing is invented.')),
          h('span', { class: 'spacer' }),
          h('a', { class: 'btn ghost small', href: `#picos/${encodeURIComponent(current)}`, target: '_blank' }, 'Open / scan in Map ↗')),
        h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, sel, h('button', { class: 'btn small', type: 'button', onclick: () => load(sel.value) }, 'Load')));
      const pre = topics.find(t => t.query.toLowerCase() === current.toLowerCase());
      if (pre) load(pre.query);
      else if (!topics.length) body.replaceChildren(h('div', { class: 'empty' }, 'No topic has been scanned on this device yet. Open ', h('a', { href: `#picos/${encodeURIComponent(current)}`, target: '_blank' }, `the evidence map for “${current}”`), ', build it once, then come back here to pull it in.'));
      else body.replaceChildren(h('div', { class: 'empty' }, 'Pick a scanned topic above and press Load.'));
    } catch (e) { picker.replaceChildren(h('div', { class: 'warn' }, 'Could not read scanned topics: ' + e.message)); }
  }

  async function load(query) {
    if (!query) return;
    nb.picosQuery = query; saveNb(nb);
    body.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Reading the mapped records…'));
    try {
      const P = await import('./picosmap.js'); const s = await P.topicSummary(query);
      if (!s) { body.replaceChildren(h('div', { class: 'empty' }, 'That topic is not on this device. Open and build it in the Map first.')); return; }
      const stat = (v, l) => h('div', { class: 'mt-stat' }, h('b', {}, (v ?? 0).toLocaleString()), h('span', {}, l));
      const quoteCard = (item, type, addLabel) => h('div', { class: 'mt-pc', style: `--c:${tColor(type)}` },
        h('p', { class: 'mt-pc-q' }, '“' + item.s + '”'),
        h('div', { class: 'mt-pc-foot' }, h('span', { class: 'meta' }, [item.title, item.journal, item.year].filter(Boolean).join(' · ').slice(0, 90)),
          h('button', { class: 'linkbtn', type: 'button', title: 'Add this conclusion and its source study to the map', onclick: () => { const key = item.pmcid || (item.href && /^PMC/i.test(item.href) ? item.href : ''); addPicosNode(type, item.title || item.s.slice(0, 80), '“' + item.s + '”', key ? { key, meta: { title: item.title, year: item.year, journal: item.journal } } : null); } }, addLabel)));
      const chipList = (items, type) => h('div', { class: 'mt-pchips' }, ...items.map(it => h('button', { class: 'chip', type: 'button', title: `Add as ${tLabel(type)}`, onclick: () => addPicosNode(type, it.name, `${it.n} studies · ${it.rct} RCT${it.sr ? ' · ' + it.sr + ' review' : ''} (from the PICOS scan)`) }, `${tEmoji(type)} ${it.name} · ${it.n}`)));
      body.replaceChildren(
        h('div', { class: 'mt-picos-stats' }, stat(s.counts.total, 'studies'), stat(s.counts.rct, 'RCTs'), stat(s.counts.reviews, 'reviews'), s.since ? stat(s.since, 'since') : null),
        h('div', { class: 'mt-picos-build mt-picos-hero' },
          h('div', {}, h('b', {}, 'Build the study curriculum — scratch → advanced'), h('div', { class: 'meta' }, 'Learn the whole topic superficial→deep: an aspect spine (Structure · Composition · Architecture · Development · Mechanism · Load · Injury · Healing · Nutrition · Treatment · Outcomes · Intercorrelation), each heading tagged 🟢 Basic → 🟡 Intermediate → 🔴 Advanced by evidence maturity, with specialty bands, multi-specialty crossover studies, consensus & agreement/disagreement flags, gaps, common theory and linking questions. All from the real scan — nothing invented.')),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn', type: 'button', onclick: () => buildCurriculumFromPicos() }, 'Build curriculum →')),
        h('div', { class: 'mt-picos-build' },
          h('div', {}, h('b', {}, 'Build the whole topic as a classified tree'), h('div', { class: 'meta' }, 'Lays the root → PICOS branches (Interventions · Outcomes · Findings · Limitations · Future · Gaps · Population · Topography) → their items and source studies onto the map, expanded and classified. Or add items one at a time below.')),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn', type: 'button', onclick: () => buildTreeFromPicos(s) }, 'Build classified tree →')),
        h('div', { class: 'mt-picos-build' },
          h('div', {}, h('b', {}, `Build the full library — all ${(s.counts.studies || s.counts.total || 0).toLocaleString()} studies, auto-categorised`), h('div', { class: 'meta' }, 'Drops every scanned study onto the map, grouped into sector → category divisions by its MeSH headings (one study links to all its categories), quality-sorted. Choose the whole library, or just the high-quality few per category.')),
          h('span', { class: 'spacer' }),
          h('div', { class: 'row', style: 'gap:8px' },
            h('button', { class: 'btn ghost', type: 'button', title: 'High-quality only: up to 8 best (RCTs/reviews/recent) per category', onclick: () => buildLibraryFromPicos('hq') }, 'High-quality'),
            h('button', { class: 'btn', type: 'button', title: 'Every scanned study, auto-categorised (1,000+ supported)', onclick: () => buildLibraryFromPicos('all') }, 'Build full library →'))),
        section('What has been found', 'Conclusion & result sentences, quoted verbatim.', s.findings.map(it => quoteCard(it, 'finding', '＋ Finding'))),
        section('Limitations the authors state', 'What weakens the current evidence.', s.limits.map(it => quoteCard(it, 'note', '＋ Note'))),
        section('What still needs to be found', 'Future research the authors call for.', s.future.map(it => quoteCard(it, 'question', '＋ Question'))),
        section('Interventions', 'Tap to add as a question.', [chipList(s.interventions, 'question')]),
        section('Outcomes', 'Tap to add as a question.', [chipList(s.outcomes, 'question')]),
        section('Untested intervention → outcome gaps', 'No study in the scanned records has both — a gap to test.', [h('div', { class: 'mt-pchips' }, ...s.gaps.map(g => h('button', { class: 'chip', type: 'button', title: 'Add as Gap', onclick: () => addPicosNode('gap', `${g.i} → ${g.o}`, 'No study in the scanned records pairs this intervention with this outcome.') }, `${g.i} → ${g.o}`)))]));
    } catch (e) { body.replaceChildren(h('div', { class: 'warn' }, 'Could not read that topic: ' + e.message)); }
  }
  function section(title, sub, children) {
    const kids = (children || []).filter(Boolean);
    return h('div', { class: 'mt-psec' }, h('h3', {}, title), h('p', { class: 'meta' }, sub), kids.length ? h('div', { class: 'mt-psec-body' }, ...kids) : h('p', { class: 'meta' }, 'Nothing here in the scanned records.'));
  }
  loadPicker();
  return wrap;
}

// =========================================================================
// OUTLINE VIEW — three columns: topics ▸ question cards (with pulled studies) ▸ study expansion
// =========================================================================
function outlineView(nb) {
  currentNbId = nb.id;
  const byId = id => nb.nodes.find(n => n.id === id);
  const neighborsOf = id => nb.edges.filter(e => e.from === id || e.to === id).map(e => e.from === id ? e.to : e.from);
  const ofType = (id, t) => neighborsOf(id).map(byId).filter(o => o && o.type === t);
  const studyNeighbors = id => ofType(id, 'study');
  const divisions = () => nb.nodes.filter(n => n.type === 'division');
  const childQuestions = id => ofType(id, 'question');
  const parentDivision = qid => nb.edges.filter(e => e.to === qid).map(e => byId(e.from)).find(o => o && o.type === 'division');
  const placeFor = q => ({ x: Math.round((q.x || 1800) + (Math.random() - 0.5) * 500), y: Math.round((q.y || 1200) + 320 + Math.random() * 320) });

  const left = h('div', { class: 'mt-ol-left' });
  const mid = h('div', { class: 'mt-ol-mid' });
  const right = h('div', { class: 'mt-ol-right' });
  const wrap = h('div', { class: 'mt-outline' }, left, mid, right);
  resetRight();

  function resetRight() { right.replaceChildren(h('div', { class: 'mt-ol-rtitle' }, 'Preview of one study'), h('div', { class: 'empty mt-ol-rempty' }, 'Open a study from a question to read it here — highlight, add documents and see its connecting topics.')); }

  function drawLeft() {
    left.replaceChildren(h('div', { class: 'mt-ol-lhead' }, 'Topics & sub-topics'),
      ...divisions().map(d => h('button', { class: 'mt-ol-litem', type: 'button', onclick: () => { const el = mid.querySelector(`[data-div="${d.id}"]`); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1000); } },
        h('b', {}, (d.title || '(untitled)').slice(0, 40)), h('span', { class: 'meta' }, childQuestions(d.id).length + ' questions'))),
      h('button', { class: 'linkbtn', type: 'button', style: 'margin-top:10px', onclick: () => { const t = prompt('New topic / division name:', ''); if (t) { const n = node('division', t.trim(), '', 1800, 1200 + Math.random() * 300); nb.nodes.push(n); const root = divisions()[0]; if (root && root.id !== n.id) nb.edges.push(edge(root.id, n.id, '')); saveNb(nb); drawAll(); } } }, '＋ Topic'));
  }

  async function pull(q, cardBody) {
    const btn = cardBody.querySelector('.mt-ol-pull'); if (btn) { btn.disabled = true; btn.textContent = 'Searching the literature…'; }
    try { const added = await pullStudiesForQuestion(nb, q, () => placeFor(q)); if (added == null) { if (btn) { btn.disabled = false; btn.textContent = '⤓ Pull studies'; } return; } toast(`Added ${added} stud${added === 1 ? 'y' : 'ies'} for this question`); drawMid(); }
    catch (e) { toast('Search failed: ' + e.message); if (btn) { btn.disabled = false; btn.textContent = '⤓ Pull studies'; } }
  }

  function questionCard(q) {
    const studies = studyNeighbors(q.id);
    const subQs = ofType(q.id, 'question');
    const divs = ofType(q.id, 'division');
    const body = h('div', { class: 'mt-ol-q' },
      h('div', { class: 'mt-ol-qhead' },
        h('span', { class: 'mt-ol-qtitle' }, '' + (q.title || '(untitled question)')),
        h('div', { class: 'mt-ol-qtools' },
          h('button', { class: 'linkbtn mt-ol-pull', type: 'button', onclick: () => pull(q, body) }, '⤓ Pull studies'),
          h('a', { class: 'linkbtn', href: `#trees/${nb.id}/map`, title: 'See on the map' }, 'Map'))),
      q.body ? h('p', { class: 'mt-ol-qbody' }, q.body) : null,
      h('div', { class: 'mt-ol-studies' },
        h('div', { class: 'meta' }, `Supporting studies (${studies.length})`),
        ...studies.map(s => h('button', { class: 'mt-ol-study', type: 'button', onclick: () => openRight(s) },
          h('b', {}, (s.studyMeta?.title || s.title || s.studyKey).slice(0, 96)),
          h('span', { class: 'meta' }, [s.studyMeta?.journal, s.studyMeta?.year].filter(Boolean).join(' · ')))),
        studies.length ? null : h('p', { class: 'meta' }, 'No studies yet — press “Pull studies” to search real literature for this question.')),
      divs.length || subQs.length ? h('div', { class: 'mt-ol-conn' },
        ...divs.map(d => h('span', { class: 'chip' }, '' + (d.title || '').slice(0, 28))),
        ...subQs.map(s => h('span', { class: 'chip' }, '' + (s.title || '').slice(0, 28)))) : null);
    return body;
  }

  function drawMid() {
    const groups = divisions().map(d => [d, childQuestions(d.id)]).filter(([, qs]) => qs.length);
    const orphan = nb.nodes.filter(n => n.type === 'question' && !parentDivision(n.id));
    mid.replaceChildren(
      h('div', { class: 'mt-ol-mhead' }, h('b', {}, nb.title), h('span', { class: 'meta' }, `${nb.nodes.filter(n => n.type === 'question').length} questions · ${nb.nodes.filter(n => n.type === 'study').length} studies`)),
      ...groups.map(([d, qs]) => h('div', { class: 'mt-ol-group', 'data-div': d.id }, h('h3', { class: 'mt-ol-gtitle' }, '' + d.title), ...qs.map(questionCard))),
      orphan.length ? h('div', { class: 'mt-ol-group' }, h('h3', { class: 'mt-ol-gtitle' }, 'Other questions'), ...orphan.map(questionCard)) : null,
      h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:14px', onclick: () => { const t = prompt('New question:', ''); if (t) { const n = node('question', t.trim(), '', 1800, 1200 + Math.random() * 300); nb.nodes.push(n); const d = divisions()[0]; if (d) nb.edges.push(edge(d.id, n.id, '')); saveNb(nb); drawAll(); } } }, '＋ Add a question'));
  }

  async function openRight(s) {
    const conn = neighborsOf(s.id).map(byId).filter(Boolean);
    const readerEl = h('article', { class: 'reader' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading…'));
    const docsBox = h('div', { class: 'mt-ol-docs' });
    const drawDocs = () => docsBox.replaceChildren(h('div', { class: 'meta' }, 'Documents, images & links'),
      ...(s.docs || []).map((d, i) => h('div', { class: 'row' }, /\.(png|jpe?g|gif|webp|svg)$/i.test(d.url) ? h('img', { src: d.url, class: 'mt-ol-img', alt: d.label || '' }) : h('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer' }, d.label || d.url), h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { s.docs.splice(i, 1); saveNb(nb); drawDocs(); } }, '×'))),
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { const url = prompt('Add a document / image / link URL:', ''); if (url) { const label = prompt('Label (optional):', '') || url; (s.docs = s.docs || []).push({ url: url.trim(), label: label.trim() }); saveNb(nb); drawDocs(); } } }, '＋ Add document / image / link'));
    drawDocs();
    right.replaceChildren(
      h('div', { class: 'mt-ol-rhead' }, h('b', {}, '' + (s.studyMeta?.title || s.title || s.studyKey).slice(0, 80)),
        s.studyKey ? h('a', { class: 'btn ghost small', href: `#paper/${encodeURIComponent(s.studyKey)}/read`, target: '_blank' }, 'Full page ↗') : null),
      readerEl, docsBox,
      h('div', { class: 'mt-ol-conn-box' }, h('div', { class: 'meta' }, 'Connecting topics & divisions'),
        h('div', { class: 'mt-ol-conn' }, ...(conn.length ? conn.map(o => h('span', { class: 'chip' }, tEmoji(o.type) + ' ' + (o.title || '').slice(0, 34))) : [h('span', { class: 'meta' }, '—')]))));
    if (s.studyKey) mountStudyReader(readerEl, s.studyKey); else readerEl.replaceChildren(h('p', { class: 'meta' }, 'This study node has no linked article. Add documents below, or attach one on the map.'));
  }

  const drawAll = () => { drawLeft(); drawMid(); };
  drawAll();
  return wrap;
}

// =========================================================================
// CHAT VIEW — jot it out; turn messages into nodes; optional AI organiser
// =========================================================================
function chatView(nb) {
  currentNbId = nb.id;
  const log = h('div', { class: 'mt-chat-log' });
  const input = h('textarea', { class: 'mt-chat-input', rows: 2, placeholder: 'Type a question, finding, doubt, idea… (Enter to send, Shift+Enter for a new line)' });
  const draw = () => {
    log.replaceChildren(...(nb.chat.length ? nb.chat.map(m => h('div', { class: 'mt-msg ' + m.role },
      h('div', { class: 'mt-msg-text' }, m.text),
      m.role === 'me' ? h('div', { class: 'mt-msg-tools' },
        h('button', { class: 'linkbtn', type: 'button', onclick: () => makeNode('question', m.text) }, '→ Question'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => chooseType(m.text) }, '→ Node')) :
        (m.suggestions ? h('div', { class: 'mt-suggest' }, ...m.suggestions.map(s => h('button', { class: 'chip', type: 'button', onclick: () => makeNode(s.type, s.title) }, `${tEmoji(s.type)} + ${s.title.slice(0, 40)}`))) : null))) :
      [h('div', { class: 'empty' }, 'Start jotting. Each message can become a node. When you have a few, “Organize with AI” proposes how to split them into questions, findings and gaps — from your words only.')]));
    log.scrollTop = log.scrollHeight;
  };
  function send() { const t = input.value.trim(); if (!t) return; nb.chat.push({ role: 'me', text: t, at: Date.now() }); input.value = ''; saveNb(nb); draw(); }
  function makeNode(type, text) { const n = node(type, text.slice(0, 120), text.length > 120 ? text : '', 1700 + Math.round((Math.random() - 0.5) * 400), 1150 + Math.round((Math.random() - 0.5) * 400)); nb.nodes.push(n); saveNb(nb); toast(`${tLabel(type)} added to the map`); }
  function chooseType(text) {
    const m = h('div', { class: 'modal', onclick: e => { if (e.target === m) m.remove(); } }, h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, 'Add as…'), h('button', { class: 'iconbtn sm', type: 'button', onclick: () => m.remove() }, icon('close', 18))), h('div', { class: 'mt-add-grid' }, ...NTYPES.map(([t, em, lb]) => h('button', { class: 'mt-add-btn', type: 'button', onclick: () => { makeNode(t, text); m.remove(); } }, em, h('span', {}, lb))))));
    document.body.append(m);
  }
  async function organize() {
    if (!nb.chat.length) { toast('Write a few notes first'); return; }
    if (!online() || !user()) { toast('Sign in to use the AI organiser (free). You can still make nodes by hand.'); return; }
    orgBtn.disabled = true; const old = orgBtn.textContent; orgBtn.textContent = 'Organising…';
    const mine = nb.chat.filter(m => m.role === 'me').map(m => m.text).join('\n');
    const prompt = 'You are organising a researcher\'s OWN notes into a mind map. Do NOT add any facts, studies, or claims that are not in their notes. Only re-express THEIR text as short node titles. Return STRICT JSON: an array of {"type","title"} where type is one of question, finding, gap, theory, view, mystery, note. Keep each title under 90 characters and in their words.';
    try {
      const A = await import('./api.js'); const r = await A.askAI(prompt, [{ title: 'My notes', text: mine.slice(0, 6000) }], 'standard', 'intermediate', { mode: 'answer', engine: 'free' });
      let suggestions = []; try { const m = (r.answer || '').match(/\[[\s\S]*\]/); suggestions = JSON.parse(m ? m[0] : r.answer).filter(s => s && s.title && NTYPES.some(t => t[0] === s.type)).slice(0, 20); } catch { suggestions = []; }
      if (!suggestions.length) nb.chat.push({ role: 'ai', text: 'I could not structure that cleanly. Try a few clearer notes, or add nodes by hand.', at: Date.now() });
      else nb.chat.push({ role: 'ai', text: `Here is how your notes could split (${suggestions.length}). Tap any to add it — your words, nothing invented:`, suggestions, at: Date.now() });
      saveNb(nb); draw();
    } catch (e) { toast('AI organiser unavailable: ' + e.message); }
    orgBtn.disabled = false; orgBtn.textContent = old;
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  const orgBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: organize }, 'Organize with AI');
  const wrap = h('div', { class: 'mt-chat' }, log,
    h('div', { class: 'mt-chat-bar' }, input, h('div', { class: 'row', style: 'gap:8px' }, orgBtn, h('button', { class: 'btn small', type: 'button', onclick: send }, 'Send'))),
    h('p', { class: 'note' }, 'Your notes stay on this device. The AI organiser only restructures your own words into node types — it never adds studies, numbers or conclusions. Attach real studies in Map tree mode, or pull them from PICOS.'));
  draw();
  return wrap;
}

// Plain Markdown from the rendered guide: headings, paragraphs, list items and links, skipping buttons and controls.
function guideMarkdown(root) {
  const out = []; const abs = u => { try { return new URL(u, location.href).href; } catch { return u; } };
  const inline = el => [...el.childNodes].map(n => n.nodeType === 3 ? n.textContent : n.nodeType !== 1 || n.matches('button,svg,script,style,.g-actions') ? '' : n.tagName === 'A' && n.getAttribute('href') ? `[${n.textContent.trim()}](${abs(n.getAttribute('href'))})` : /^(B|STRONG)$/.test(n.tagName) ? `**${n.textContent.trim()}**` : inline(n)).join('').replace(/\s+/g, ' ').trim();
  const walk = el => { for (const n of el.children) {
    if (n.matches('button,svg,script,style,.g-actions,input,select,textarea')) continue;
    if (n.matches('.g-chips, .chips')) { const t = [...n.children].map(inline).filter(Boolean).join(' · '); if (t) out.push(t, ''); continue; }
    const m = /^H([1-6])$/.exec(n.tagName);
    if (m) { out.push('', '#'.repeat(+m[1]) + ' ' + inline(n), ''); continue; }
    if (n.tagName === 'P' || n.tagName === 'FIGCAPTION') { const t = inline(n); if (t) out.push(t, ''); continue; }
    if (n.tagName === 'LI') { const t = inline(n); if (t) out.push('- ' + t); continue; }
    if (n.tagName === 'IMG') continue;
    const block = [...n.children].some(c => /^(P|DIV|H[1-6]|UL|OL|LI|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|FIGCAPTION|TABLE|NAV|ASIDE|DETAILS|SUMMARY)$/.test(c.tagName));
    if (block) walk(n); else { const t = inline(n); if (t) out.push(t, ''); }
  } };
  walk(root);
  out.push('', '---', `Study guide from Evidara (${location.origin}), built from an automatic evidence scan; check the linked studies before relying on it.`);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
