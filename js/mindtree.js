// Mind trees — per-topic research notebooks (e.g. Tendon, Muscles) with two modes:
//  • Chat — jot questions/findings/doubts; turn any message into a node; optional AI *organizer* that only restructures
//    YOUR own words into node types (it never invents study facts or conclusions).
//  • Map tree — a knowledge graph: typed nodes (question · study · finding · gap · theory · personal view · mystery ·
//    division · note), draggable, with labelled "why connected" links. Click a study node for a floating reader where
//    highlights / underlines / ?-! marks / section boxes / ✱ comments all work (reusing notes.js) and can be pulled in.
// Everything is on-device (localStorage). No AI writes study content; real study facts come only from real sources.
import { h, toast, uid, store } from './util.js';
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
const tColor = t => tMeta(t)[3];

// ---------- storage ----------
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Array.isArray(v.notebooks) ? v : { version: 1, notebooks: [] }; } catch { return { version: 1, notebooks: [] }; } };
const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); return true; } catch { toast('This device is out of storage for mind trees'); return false; } };
const listNbs = () => read().notebooks;
const getNb = id => read().notebooks.find(n => n.id === id) || null;
function saveNb(nb) { const v = read(); const i = v.notebooks.findIndex(n => n.id === nb.id); nb.updated = Date.now(); if (i < 0) v.notebooks.unshift(nb); else v.notebooks[i] = nb; write(v); }
function deleteNb(id) { const v = read(); v.notebooks = v.notebooks.filter(n => n.id !== id); write(v); }
function newNb(title, emoji = '🌳') { return { id: uid(), title: title || 'Untitled tree', emoji, created: Date.now(), updated: Date.now(), nodes: [], edges: [], chat: [] }; }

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
    const ang = (i / n) * Math.PI * 2 - Math.PI / 2; const bx = cx + Math.cos(ang) * 420, by = cy + Math.sin(ang) * 320;
    const b = node('division', bTitle, '', Math.round(bx), Math.round(by)); nb.nodes.push(b);
    nb.edges.push(edge(root.id, b.id, ''));
    qs.forEach((q, j) => {
      const qx = bx + Math.cos(ang) * (170 + j * 30), qy = by + Math.sin(ang) * (150 + j * 90) + (j - qs.length / 2) * 70;
      const qn = node('question', q, '', Math.round(qx), Math.round(qy)); nb.nodes.push(qn);
      nb.edges.push(edge(b.id, qn.id, ''));
    });
  });
  saveNb(nb);
}
const node = (type, title, body, x, y) => ({ id: uid(), type, title: title || '', body: body || '', color: tColor(type), x: x ?? 1600, y: y ?? 1100, studyKey: null, studyMeta: null, docs: [], at: Date.now() });
const edge = (from, to, label) => ({ id: uid(), from, to, label: label || '' });

// ---------- page ----------
export async function treesPage([id, mode]) {
  seedIfEmpty();
  if (!id) return listView();
  const nb = getNb(id);
  if (!nb) { location.hash = '#trees'; return; }
  workspace(nb, mode === 'chat' ? 'chat' : 'map');
}

function listView() {
  const nbs = listNbs();
  const grid = h('div', { class: 'mt-grid' },
    ...nbs.map(nb => {
      const q = nb.nodes.filter(n => n.type === 'question').length, s = nb.nodes.filter(n => n.type === 'study').length;
      return h('a', { class: 'card mt-card', href: `#trees/${nb.id}` },
        h('div', { class: 'mt-card-emoji' }, nb.emoji || '🌳'),
        h('h3', {}, nb.title),
        h('div', { class: 'chips' }, h('span', { class: 'chip' }, `${nb.nodes.length} nodes`), h('span', { class: 'chip' }, `${q} questions`), s ? h('span', { class: 'chip' }, `${s} studies`) : null),
        h('div', { class: 'meta' }, 'Updated ' + new Date(nb.updated).toLocaleDateString()),
        h('button', { class: 'linkbtn danger', type: 'button', onclick: e => { e.preventDefault(); e.stopPropagation(); if (confirm(`Delete the “${nb.title}” tree?`)) { deleteNb(nb.id); listView(); } } }, 'Delete'));
    }),
    h('button', { class: 'card mt-card mt-new', type: 'button', onclick: newTreePrompt }, h('div', { class: 'mt-card-emoji' }, '＋'), h('h3', {}, 'New mind tree')));
  view.replaceChildren(h('section', { class: 'section' },
    h('h2', {}, 'Mind trees'),
    h('p', { class: 'sub' }, 'Build a living map of a topic — your questions, the studies that answer them, findings, gaps, theories, personal views and the connections between them. Two modes: chat it out, or lay it as a map tree. Everything stays on this device. No AI writes study facts — real studies come from real sources.'),
    grid));
}
function newTreePrompt() {
  const emoji = (prompt('An emoji for this tree (optional):', '🌳') || '🌳').slice(0, 3);
  const title = prompt('Name this mind tree (e.g. Tendon, ACL, Running economy):', '');
  if (title === null) return;
  const nb = newNb(title.trim() || 'Untitled tree', emoji);
  const root = node('division', nb.title, '', 1800, 1200); nb.nodes.push(root); saveNb(nb);
  location.hash = `#trees/${nb.id}`;
}

// ---------- workspace shell ----------
function workspace(nb, mode) {
  const title = h('input', { class: 'mt-title', value: nb.title, 'aria-label': 'Tree name', onchange: () => { nb.title = title.value.trim() || 'Untitled tree'; saveNb(nb); } });
  const body = h('div', { class: 'mt-body' });
  const seg = h('div', { class: 'seg small' },
    h('button', { type: 'button', 'data-m': 'map', class: mode === 'map' ? 'on' : '', onclick: () => go('map') }, '🕸 Map tree'),
    h('button', { type: 'button', 'data-m': 'chat', class: mode === 'chat' ? 'on' : '', onclick: () => go('chat') }, '💬 Chat'));
  const go = m => { seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === m)); location.replace(`#trees/${nb.id}/${m}`); render(m); };
  const render = m => { body.replaceChildren(m === 'chat' ? chatView(nb) : mapView(nb)); };
  view.replaceChildren(h('section', { class: 'section mt-section' },
    h('div', { class: 'mt-head' },
      h('a', { class: 'btn ghost small', href: '#trees' }, '← Trees'),
      h('span', { class: 'mt-emoji' }, nb.emoji || '🌳'), title, h('span', { class: 'spacer' }), seg),
    body));
  render(mode);
}

// =========================================================================
// MAP TREE VIEW
// =========================================================================
function mapView(nb) {
  const wrap = h('div', { class: 'mt-wrap' });
  const canvas = h('div', { class: 'mt-canvas' });
  const scroller = h('div', { class: 'mt-scroller' }, canvas);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'mt-edges');
  canvas.append(svg);
  let linkFrom = null; // node id when linking
  let selected = null;

  const findNode = id => nb.nodes.find(n => n.id === id);
  const nodeEls = new Map();

  function drawEdges() {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    for (const e of nb.edges) {
      const a = nodeEls.get(e.from), b = nodeEls.get(e.to); if (!a || !b) continue;
      const ax = a.offsetLeft + a.offsetWidth / 2, ay = a.offsetTop + a.offsetHeight / 2;
      const bx = b.offsetLeft + b.offsetWidth / 2, by = b.offsetTop + b.offsetHeight / 2;
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M${ax},${ay} C${mx},${ay} ${mx},${by} ${bx},${by}`);
      path.setAttribute('class', 'mt-edge'); svg.append(path);
      if (e.label) {
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        t.setAttribute('x', mx); t.setAttribute('y', my - 4); t.setAttribute('class', 'mt-edge-label'); t.textContent = e.label;
        svg.append(t);
      }
      const hit = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      hit.setAttribute('cx', mx); hit.setAttribute('cy', my); hit.setAttribute('r', 9); hit.setAttribute('class', 'mt-edge-hit');
      hit.addEventListener('click', () => editEdge(e));
      svg.append(hit);
    }
  }
  function editEdge(e) {
    const v = prompt('Why are these connected? (label the link — blank to keep, type DELETE to remove)', e.label || '');
    if (v === null) return;
    if (v.trim().toUpperCase() === 'DELETE') { nb.edges = nb.edges.filter(x => x.id !== e.id); } else { e.label = v.trim(); }
    saveNb(nb); drawEdges();
  }

  function nodeCard(n) {
    const card = h('div', { class: 'mt-node t-' + n.type + (selected === n.id ? ' sel' : '') + (linkFrom === n.id ? ' linking' : ''), style: `left:${n.x}px;top:${n.y}px;--c:${n.color || tColor(n.type)}` });
    card.dataset.id = n.id;
    const head = h('div', { class: 'mt-node-head' }, h('span', { class: 'mt-node-emoji' }, tEmoji(n.type)), h('span', { class: 'mt-node-type' }, tLabel(n.type)));
    const titleEl = h('div', { class: 'mt-node-title' }, n.title || h('span', { class: 'meta' }, '(untitled — click to edit)'));
    card.append(head, titleEl);
    if (n.body) card.append(h('div', { class: 'mt-node-body' }, n.body.length > 140 ? n.body.slice(0, 140) + '…' : n.body));
    if (n.type === 'study' && n.studyKey) card.append(h('div', { class: 'mt-node-study' }, '📄 ', n.studyMeta?.title ? n.studyMeta.title.slice(0, 60) : n.studyKey));
    const tools = h('div', { class: 'mt-node-tools' },
      h('button', { class: 'linkbtn', type: 'button', title: 'Edit', onclick: ev => { ev.stopPropagation(); openEditor(n); } }, 'Edit'),
      h('button', { class: 'linkbtn', type: 'button', title: 'Link to another node', onclick: ev => { ev.stopPropagation(); startLink(n.id); } }, '↔ Link'),
      n.type === 'study' && n.studyKey ? h('button', { class: 'linkbtn', type: 'button', onclick: ev => { ev.stopPropagation(); openStudyPreview(n); } }, 'Read') : null);
    card.append(tools);
    // click to select / complete a link
    card.addEventListener('click', ev => {
      if (ev.target.closest('.linkbtn')) return;
      if (linkFrom && linkFrom !== n.id) { completeLink(n.id); return; }
      selected = n.id; paint();
    });
    // drag by the head
    head.addEventListener('pointerdown', ev => startDrag(ev, n, card));
    nodeEls.set(n.id, card);
    return card;
  }

  function startDrag(ev, n, card) {
    ev.preventDefault(); card.setPointerCapture?.(ev.pointerId);
    const sx = ev.clientX, sy = ev.clientY, ox = n.x, oy = n.y;
    const move = e => { n.x = Math.max(0, ox + (e.clientX - sx)); n.y = Math.max(0, oy + (e.clientY - sy)); card.style.left = n.x + 'px'; card.style.top = n.y + 'px'; drawEdges(); };
    const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); saveNb(nb); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
  }
  function startLink(id) { linkFrom = id; toast('Now click another node to connect it'); paint(); }
  function completeLink(toId) {
    const from = linkFrom; linkFrom = null;
    if (!from || from === toId) { paint(); return; }
    if (!nb.edges.some(e => (e.from === from && e.to === toId) || (e.from === toId && e.to === from))) {
      const label = prompt('Why are these connected? (optional)', '') || '';
      nb.edges.push(edge(from, toId, label.trim())); saveNb(nb);
    }
    paint();
  }

  function paint() {
    nodeEls.clear();
    // keep svg, replace node cards
    canvas.querySelectorAll('.mt-node').forEach(el => el.remove());
    for (const n of nb.nodes) canvas.append(nodeCard(n));
    // size the canvas / svg to fit all nodes
    const maxX = Math.max(2400, ...nb.nodes.map(n => n.x + 260)), maxY = Math.max(1600, ...nb.nodes.map(n => n.y + 220));
    canvas.style.width = maxX + 'px'; canvas.style.height = maxY + 'px';
    svg.setAttribute('width', maxX); svg.setAttribute('height', maxY); svg.setAttribute('viewBox', `0 0 ${maxX} ${maxY}`);
    drawEdges(); drawSide();
  }

  // ----- add a node -----
  function addNode(type) {
    const cx = scroller.scrollLeft + scroller.clientWidth / 2 - 100, cy = scroller.scrollTop + scroller.clientHeight / 2 - 60;
    const n = node(type, '', '', Math.round(cx), Math.round(cy)); nb.nodes.push(n); saveNb(nb); paint(); openEditor(n);
  }

  // ----- left sidebar -----
  const side = h('div', { class: 'mt-side' });
  function drawSide() {
    const groups = NTYPES.map(([t]) => [t, nb.nodes.filter(n => n.type === t)]).filter(([, l]) => l.length);
    side.replaceChildren(
      h('div', { class: 'mt-add' }, h('div', { class: 'meta' }, 'Add to the tree'),
        h('div', { class: 'mt-add-grid' }, ...NTYPES.map(([t, em, lb]) => h('button', { class: 'mt-add-btn', type: 'button', title: lb, onclick: () => addNode(t) }, em, h('span', {}, lb))))),
      linkFrom ? h('div', { class: 'note', style: 'margin:8px 0' }, 'Linking… click a node to connect, or ', h('button', { class: 'linkbtn', type: 'button', onclick: () => { linkFrom = null; paint(); } }, 'cancel')) : null,
      ...groups.map(([t, list]) => h('details', { class: 'mt-group', open: t === 'question' },
        h('summary', {}, `${tEmoji(t)} ${tLabel(t)} (${list.length})`),
        h('div', { class: 'mt-group-list' }, ...list.map(n => h('button', { class: 'mt-side-item', type: 'button', onclick: () => { selected = n.id; focusNode(n); paint(); } },
          h('b', {}, (n.title || '(untitled)').slice(0, 70)), n.type === 'study' && n.studyMeta?.title ? h('span', { class: 'meta' }, n.studyMeta.title.slice(0, 50)) : null))))),
      h('div', { class: 'mt-side-foot' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { autoArrange(); } }, 'Auto-arrange'),
        h('a', { class: 'btn ghost small', href: `#trees/${nb.id}/chat` }, '💬 Chat mode')));
  }
  function focusNode(n) { const el = nodeEls.get(n.id); if (el) scroller.scrollTo({ left: n.x - scroller.clientWidth / 2 + 100, top: n.y - scroller.clientHeight / 2 + 60, behavior: 'smooth' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1200); }
  function autoArrange() {
    // radial: divisions ring around the first division (root); their children around them.
    const root = nb.nodes.find(n => n.type === 'division') || nb.nodes[0]; if (!root) return;
    root.x = 1800; root.y = 1200;
    const childrenOf = id => nb.edges.filter(e => e.from === id).map(e => findNode(e.to)).filter(Boolean);
    const branches = childrenOf(root.id); const n = branches.length || 1;
    branches.forEach((b, i) => { const a = (i / n) * Math.PI * 2 - Math.PI / 2; b.x = Math.round(1800 + Math.cos(a) * 440); b.y = Math.round(1200 + Math.sin(a) * 340);
      const kids = childrenOf(b.id); kids.forEach((k, j) => { k.x = Math.round(b.x + Math.cos(a) * (170 + j * 20) + (j - kids.length / 2) * 40); k.y = Math.round(b.y + Math.sin(a) * 150 + (j - kids.length / 2) * 80); }); });
    saveNb(nb); paint();
  }

  // ----- node editor (drawer) -----
  function openEditor(n) {
    const typeSel = h('select', { onchange: () => { n.type = typeSel.value; n.color = tColor(n.type); saveNb(nb); paint(); } }, ...NTYPES.map(([t, em, lb]) => h('option', { value: t, selected: t === n.type }, `${em} ${lb}`)));
    const titleIn = h('input', { type: 'text', value: n.title, placeholder: n.type === 'question' ? 'Your question…' : 'Title…' });
    const bodyTa = h('textarea', { rows: 4, placeholder: 'Your words — reasoning, justification, what you think, doubts…' }); bodyTa.value = n.body || '';
    const docsBox = h('div', { class: 'mt-docs' });
    const drawDocs = () => docsBox.replaceChildren(...(n.docs || []).map((d, i) => h('div', { class: 'row' }, h('a', { href: d.url, target: '_blank', rel: 'noopener noreferrer' }, d.label || d.url), h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { n.docs.splice(i, 1); saveNb(nb); drawDocs(); } }, '×'))));
    drawDocs();
    const studyBox = h('div', {});
    const drawStudy = () => {
      if (n.type !== 'study') { studyBox.replaceChildren(); return; }
      studyBox.replaceChildren(
        n.studyKey ? h('div', { class: 'row' }, h('b', {}, '📄 ' + (n.studyMeta?.title || n.studyKey).slice(0, 70)),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => openStudyPreview(n) }, 'Read'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { n.studyKey = null; n.studyMeta = null; saveNb(nb); drawStudy(); paint(); } }, 'Detach')) : null,
        h('div', { class: 'row' }, studyIn, h('button', { class: 'btn small', type: 'button', onclick: attachStudy }, 'Attach')));
    };
    const studyIn = h('input', { type: 'text', placeholder: 'Paste a PMCID (PMC…), DOI (10.…) or search term' });
    async function attachStudy() {
      const q = studyIn.value.trim(); if (!q) return;
      studyIn.disabled = true;
      try {
        const A = await import('./api.js');
        let key = null, meta = null;
        if (/^PMC\d+$/i.test(q) || /^10\.\d{4,}\//.test(q) || /^\d+$/.test(q)) { const a = await A.getArticle(/^PMC/i.test(q) ? q.toUpperCase() : /^10\./.test(q) ? q : q); key = A.keyOf(a); meta = { title: a.title, year: a.year, journal: a.journal }; }
        else { const r = await A.searchArticles({ query: q, pageSize: 1, openOnly: false }); const a = (r.items || [])[0]; if (a) { key = a.pmcid || (a.doi ? a.doi : a.id); meta = { title: a.title, year: a.year, journal: a.journal }; } }
        if (!key) { toast('No study found for that.'); } else { n.studyKey = key; n.studyMeta = meta; if (!n.title) n.title = meta?.title || key; titleIn.value = n.title; saveNb(nb); drawStudy(); paint(); toast('Study attached'); }
      } catch (e) { toast('Could not attach: ' + e.message); }
      studyIn.disabled = false;
    }
    drawStudy();
    const linksBox = h('div', { class: 'mt-links' });
    const drawLinks = () => {
      const es = nb.edges.filter(e => e.from === n.id || e.to === n.id);
      linksBox.replaceChildren(es.length ? h('ul', { class: 'mt-link-list' }, ...es.map(e => { const other = findNode(e.from === n.id ? e.to : e.from); return h('li', {}, h('span', {}, `↔ ${tEmoji(other?.type)} ${(other?.title || 'node').slice(0, 44)}`), e.label ? h('span', { class: 'meta' }, ' — ' + e.label) : null, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { nb.edges = nb.edges.filter(x => x.id !== e.id); saveNb(nb); drawLinks(); paint(); } }, 'remove')); })) : h('p', { class: 'meta' }, 'No links yet. Use ↔ Link on a node to connect ideas.'));
    };
    drawLinks();
    const save = () => { n.title = titleIn.value.trim(); n.body = bodyTa.value.trim(); saveNb(nb); paint(); };
    const drawer = h('div', { class: 'mt-drawer' },
      h('div', { class: 'mt-drawer-head' }, h('b', {}, `${tEmoji(n.type)} Edit node`), h('button', { class: 'iconbtn sm', type: 'button', onclick: () => drawer.remove() }, icon('close', 18))),
      h('label', { class: 'meta' }, 'Type'), typeSel,
      h('label', { class: 'meta' }, 'Title'), titleIn,
      h('label', { class: 'meta' }, 'Your notes'), bodyTa,
      studyBox,
      h('label', { class: 'meta' }, 'Links / documents'),
      h('div', { class: 'row' }, h('button', { class: 'linkbtn', type: 'button', onclick: () => { const url = prompt('Link URL (https://… or #paper/…):', ''); if (url) { const label = prompt('Label (optional):', '') || url; (n.docs = n.docs || []).push({ url: url.trim(), label: label.trim() }); saveNb(nb); drawDocs(); } } }, '＋ Add link / document')),
      docsBox,
      h('label', { class: 'meta' }, 'Connections'), linksBox,
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:10px' },
        h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (confirm('Delete this node and its links?')) { nb.nodes = nb.nodes.filter(x => x.id !== n.id); nb.edges = nb.edges.filter(e => e.from !== n.id && e.to !== n.id); saveNb(nb); drawer.remove(); paint(); } } }, 'Delete node'),
        h('button', { class: 'btn small', type: 'button', onclick: () => { save(); drawer.remove(); } }, 'Save')));
    titleIn.addEventListener('change', save); bodyTa.addEventListener('change', save);
    wrap.querySelectorAll('.mt-drawer').forEach(d => d.remove());
    wrap.append(drawer);
  }

  wrap.append(side, scroller);
  paint();
  // centre on the root at first paint
  setTimeout(() => { const root = nb.nodes[0]; if (root) scroller.scrollTo({ left: root.x - scroller.clientWidth / 2 + 100, top: root.y - scroller.clientHeight / 2 + 60 }); }, 0);
  return wrap;
}

// =========================================================================
// FLOATING STUDY PREVIEW (reuses the reader + notes.js highlighter)
// =========================================================================
async function openStudyPreview(n) {
  document.querySelectorAll('.mt-preview').forEach(p => p.remove());
  const readerEl = h('article', { class: 'reader' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading the study…'));
  const quoteBtn = h('button', { class: 'btn small ghost', type: 'button', title: 'Add the selected text to this node', onclick: pullQuote }, '＋ Quote → node');
  const panel = h('div', { class: 'mt-preview', role: 'dialog', 'aria-label': 'Study preview' },
    h('div', { class: 'mt-preview-head' }, h('b', {}, '📄 ' + (n.studyMeta?.title || n.studyKey).slice(0, 80)),
      h('span', { class: 'spacer' }), quoteBtn,
      h('a', { class: 'btn small ghost', href: `#paper/${encodeURIComponent(n.studyKey)}/read`, target: '_blank' }, 'Full page ↗'),
      h('button', { class: 'iconbtn sm', type: 'button', onclick: () => panel.remove() }, icon('close', 18))),
    readerEl);
  document.body.append(panel);
  function pullQuote() {
    const t = (window.getSelection()?.toString() || '').replace(/\s+/g, ' ').trim();
    if (!t) { toast('Select some text in the study first'); return; }
    const nb = getNb(currentNbId); if (!nb) return; const nn = nb.nodes.find(x => x.id === n.id); if (!nn) return;
    nn.body = (nn.body ? nn.body + '\n\n' : '') + '“' + t + '”'; saveNb(nb); toast('Quote added to this node');
  }
  try {
    const A = await import('./api.js');
    const a = await A.getArticle(n.studyKey);
    const abs = A.abstractSections(a.abstractHtml);
    let full = null; if (a.pmcid && a.hasFullText) { try { full = await A.getFullText(a.pmcid); } catch { /* abstract only */ } }
    readerEl.replaceChildren();
    if (abs.length) readerEl.append(h('section', {}, h('h2', {}, 'Abstract'), ...abs.map(s => h('p', {}, (s.title && s.title !== 'Abstract' ? s.title + ': ' : '') + s.text))));
    (full?.sections || []).forEach(s => readerEl.append(h('section', {}, h('h2', {}, s.title), ...(s.paras && s.paras.length ? s.paras : [s.text]).map(p => h('p', {}, p)))));
    if (!readerEl.childElementCount) readerEl.append(h('p', { class: 'meta' }, 'No readable text for this record. Open the full page.'));
    // mount the same highlighter/notes engine; highlights persist by study key (shared with the full reader)
    import('./notes.js').then(N => readerEl.prepend(N.enableNotes(readerEl, { key: A.keyOf(a), title: a.title, journal: a.journal, year: a.year, doi: a.doi, href: `#paper/${encodeURIComponent(n.studyKey)}/read` }))).catch(() => {});
  } catch (e) { readerEl.replaceChildren(h('div', { class: 'warn' }, 'Could not load this study: ' + e.message)); }
}
let currentNbId = null;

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
        h('button', { class: 'linkbtn', type: 'button', onclick: () => makeNode('question', m.text) }, '❓ → Question'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => chooseType(m.text) }, '→ Node'),
      ) : (m.suggestions ? h('div', { class: 'mt-suggest' }, ...m.suggestions.map(s => h('button', { class: 'chip', type: 'button', onclick: () => makeNode(s.type, s.title) }, `${tEmoji(s.type)} + ${s.title.slice(0, 40)}`))) : null))) :
      [h('div', { class: 'empty' }, 'Start jotting. Each message can become a node. When you have a few, “Organize with AI” proposes how to split them into questions, findings and gaps — from your words only.')]));
    log.scrollTop = log.scrollHeight;
  };
  function send() {
    const t = input.value.trim(); if (!t) return;
    nb.chat.push({ role: 'me', text: t, at: Date.now() }); input.value = ''; saveNb(nb); draw();
  }
  function makeNode(type, text) {
    const n = node(type, text.slice(0, 120), text.length > 120 ? text : '', 1700 + Math.round((Math.random() - 0.5) * 300), 1150 + Math.round((Math.random() - 0.5) * 300));
    nb.nodes.push(n); saveNb(nb); toast(`${tLabel(type)} added to the map`);
  }
  function chooseType(text) {
    const m = h('div', { class: 'modal', onclick: e => { if (e.target === m) m.remove(); } },
      h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, 'Add as…'), h('button', { class: 'iconbtn sm', type: 'button', onclick: () => m.remove() }, icon('close', 18))),
        h('div', { class: 'mt-add-grid' }, ...NTYPES.map(([t, em, lb]) => h('button', { class: 'mt-add-btn', type: 'button', onclick: () => { makeNode(t, text); m.remove(); } }, em, h('span', {}, lb))))));
    document.body.append(m);
  }
  async function organize() {
    if (!nb.chat.length) { toast('Write a few notes first'); return; }
    if (!online() || !user()) { toast('Sign in to use the AI organiser (free). You can still make nodes by hand.'); return; }
    orgBtn.disabled = true; const old = orgBtn.textContent; orgBtn.textContent = 'Organising…';
    const mine = nb.chat.filter(m => m.role === 'me').map(m => m.text).join('\n');
    const prompt = 'You are organising a researcher\'s OWN notes into a mind map. Do NOT add any facts, studies, or claims that are not in their notes. Only re-express THEIR text as short node titles. Return STRICT JSON: an array of {"type","title"} where type is one of question, finding, gap, theory, view, mystery, note. Keep each title under 90 characters and in their words.';
    try {
      const A = await import('./api.js');
      const r = await A.askAI(prompt, [{ title: 'My notes', text: mine.slice(0, 6000) }], 'standard', 'intermediate', { mode: 'answer', engine: 'free' });
      let suggestions = [];
      try { const m = (r.answer || '').match(/\[[\s\S]*\]/); suggestions = JSON.parse(m ? m[0] : r.answer).filter(s => s && s.title && NTYPES.some(t => t[0] === s.type)).slice(0, 20); } catch { suggestions = []; }
      if (!suggestions.length) { nb.chat.push({ role: 'ai', text: 'I could not structure that cleanly. Try a few clearer notes, or add nodes by hand.', at: Date.now() }); }
      else { nb.chat.push({ role: 'ai', text: `Here is how your notes could split (${suggestions.length}). Tap any to add it — your words, nothing invented:`, suggestions, at: Date.now() }); }
      saveNb(nb); draw();
    } catch (e) { toast('AI organiser unavailable: ' + e.message); }
    orgBtn.disabled = false; orgBtn.textContent = old;
  }
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  const orgBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: organize }, '✨ Organize with AI');
  const wrap = h('div', { class: 'mt-chat' }, log,
    h('div', { class: 'mt-chat-bar' }, input, h('div', { class: 'row', style: 'gap:8px' }, orgBtn, h('button', { class: 'btn small', type: 'button', onclick: send }, 'Send'))),
    h('p', { class: 'note' }, 'Your notes stay on this device. The AI organiser only restructures your own words into node types — it never adds studies, numbers or conclusions. Attach real studies in Map tree mode.'));
  draw();
  return wrap;
}
