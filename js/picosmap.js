// Evidence map (PICOS): a circular, time-aware map of everything researched about one condition.
// Centre = the condition. Ring 1 = nine branches: the PICOS core (Population, Intervention, Comparison, Outcome,
// Study design) plus Topography (body), Methods & assessment, Context & settings, Linked conditions. Ring 2 = the
// subjects inside each branch, sized by number of studies and coloured by a computed status.
// HOW IT IS BUILT (no AI writes anything):
//  - the most relevant PubMed records for the condition (up to 500), with the MeSH headings NLM indexers assigned;
//  - each heading is placed in a branch by its MeSH tree (MeSH 2026, U.S. National Library of Medicine);
//  - counts, years, designs and the intervention x outcome gap matrix are counted from those records;
//  - exact whole-PubMed counts are fetched for any node you open;
//  - findings, limitations and future-research items are sentences quoted verbatim from the abstracts, with PMIDs.
// Status labels are computed signals from the shown rules, never claims about effectiveness.
import { h, toast, store, download } from './util.js';

const EU = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const NOW = new Date().getFullYear();
const SECTORS = [
  { id: 'P', name: 'Population', color: '#7aa2f7', core: true },
  { id: 'I', name: 'Intervention', color: '#ff7a59', core: true },
  { id: 'C', name: 'Comparison', color: '#e0af68', core: true },
  { id: 'O', name: 'Outcome', color: '#9ece6a', core: true },
  { id: 'S', name: 'Study design', color: '#bb9af7', core: true },
  { id: 'T', name: 'Topography (body)', color: '#73daca' },
  { id: 'M', name: 'Methods & assessment', color: '#7dcfff' },
  { id: 'X', name: 'Context & settings', color: '#f7768e' },
  { id: 'L', name: 'Linked conditions', color: '#c0caf5' },
];
const PER = { P: 9, I: 14, C: 7, O: 14, S: 9, T: 9, M: 9, X: 7, L: 9 };
const STATUS = {
  established: { name: 'Established', color: '#2ec27e', rule: 'At least 1 systematic review or meta-analysis and 8+ studies' },
  emerging: { name: 'Emerging', color: '#ff9f1c', rule: 'Half or more of its studies are from the last 3 years' },
  synth: { name: 'Needs synthesis', color: '#3a86ff', rule: '2+ randomised trials but no systematic review yet' },
  test: { name: 'Needs testing', color: '#e5383b', rule: 'Intervention studied 3+ times but never in a randomised trial' },
  growing: { name: 'Growing', color: '#8d99ae', rule: 'Studied, none of the above signals' },
  sparse: { name: 'Sparse', color: '#495057', rule: '1-2 studies only' },
};
const DESIGN_PT = { 'Randomized Controlled Trial': 'Randomised controlled trial', 'Systematic Review': 'Systematic review', 'Meta-Analysis': 'Meta-analysis', 'Clinical Trial': 'Clinical trial', 'Controlled Clinical Trial': 'Controlled clinical trial',
  'Observational Study': 'Observational study', 'Case Reports': 'Case report', 'Review': 'Review', 'Practice Guideline': 'Guideline', 'Guideline': 'Guideline', 'Comparative Study': 'Comparative study', 'Multicenter Study': 'Multicentre study', 'Clinical Trial Protocol': 'Trial protocol', 'Validation Study': 'Validation study', 'Evaluation Study': 'Evaluation study' };
const OUT_NAMES = new Set(['Treatment Outcome', 'Quality of Life', 'Recurrence', 'Return to Sport', 'Patient Satisfaction', 'Pain Measurement', 'Range of Motion, Articular', 'Muscle Strength', 'Recovery of Function', 'Disability Evaluation', 'Patient Reported Outcome Measures', 'Reinjury', 'Treatment Failure', 'Postoperative Complications', 'Survival Rate', 'Mortality', 'Incidence', 'Prevalence', 'Risk Factors', 'Length of Stay']);
const CMP_NAMES = new Set(['Placebos', 'Placebo Effect', 'Sham', 'Standard of Care', 'Watchful Waiting', 'Usual Care']);
const GENERIC = new Set(['Time Factors', 'Follow-Up Studies', 'Reproducibility of Results', 'Contrast Media', 'Sensitivity and Specificity', 'Surveys and Questionnaires', 'Data Collection', 'Pilot Projects', 'Feasibility Studies', 'Research Design']);
const SKIP = new Set(['Humans', 'Animals', 'Female', 'Male', 'Adult', 'Middle Aged', 'Aged', 'Young Adult', 'Adolescent', 'Child', 'Aged, 80 and over', 'Infant', 'Child, Preschool']);
const POP_CHECK = new Set(['Female', 'Male', 'Adult', 'Middle Aged', 'Aged', 'Young Adult', 'Adolescent', 'Child', 'Aged, 80 and over', 'Infant', 'Child, Preschool', 'Animals']);
let CATS = null;
async function cats() { if (!CATS) CATS = (await (await fetch('data/mesh_cats.json')).json()).cats; return CATS; }

function sectorOf(ui, name) {
  if (POP_CHECK.has(name)) return 'P';
  if (CMP_NAMES.has(name)) return 'C';
  if (OUT_NAMES.has(name)) return 'O';
  const t = (CATS[ui] || '').split('|'); const has = p => t.some(x => x.startsWith(p));
  if (GENERIC.has(name)) return null;
  if (has('E05.318') || has('N05.715') || has('V')) return 'S';
  if (has('I03')) return 'X'; // sports and activities: the context a study is set in
  if (has('M01')) return 'P';
  if (has('E02') || has('E04') || has('E03') || has('D27') || has('D26') || has('E07')) return 'I';
  if (has('G') || has('C23') || has('F01') || has('F02') || has('E01.789') || has('N06')) return 'O';
  if (has('E01') || has('E05') || has('L01')) return 'M';
  if (has('A')) return 'T';
  if (has('I0') || has('N02') || has('N03') || has('Z01') || has('N04')) return 'X';
  if (has('C')) return 'L';
  return null;
}

// --------------------------------------------------------------------------------------------- data --
async function fetchRecords(query, onStep) {
  const { euFetch } = await import('./moresrc.js');
  const term = encodeURIComponent(query);
  const cnt = async extra => +((await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=0&term=${encodeURIComponent(`(${query})${extra}`)}`)).json()).esearchresult?.count || 0);
  onStep('Counting all PubMed studies on this condition…');
  const s = await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=500&sort=relevance&term=${term}`)).json();
  const total = +(s.esearchresult?.count || 0), ids = s.esearchresult?.idlist || [];
  const exact = { total, rct: await cnt(' AND randomized controlled trial[pt]'), sr: await cnt(' AND (systematic review[pt] OR meta-analysis[pt])'), recent: await cnt(` AND ${NOW - 2}:${NOW}[dp]`) };
  const recs = [];
  for (let i = 0; i < ids.length; i += 100) {
    onStep(`Reading study records ${i + 1}-${Math.min(ids.length, i + 100)} of ${ids.length}…`);
    const xml = await (await euFetch(`${EU}/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.slice(i, i + 100).join(',')}`, 40000)).text();
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    for (const pa of doc.querySelectorAll('PubmedArticle')) {
      const t = sel => pa.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() || '';
      const year = +(t('Article Journal JournalIssue PubDate Year') || (t('Article Journal JournalIssue PubDate MedlineDate').match(/\d{4}/) || [0])[0]) || 0;
      const abs = [...pa.querySelectorAll('Abstract AbstractText')].map(a => ({ label: a.getAttribute('Label') || a.getAttribute('NlmCategory') || '', text: a.textContent.replace(/\s+/g, ' ').trim() }));
      recs.push({ pmid: t('MedlineCitation > PMID'), title: t('ArticleTitle'), journal: t('Journal ISOAbbreviation') || t('Journal Title'), year,
        pt: [...pa.querySelectorAll('PublicationType')].map(x => x.textContent.trim()),
        mesh: [...pa.querySelectorAll('MeshHeading > DescriptorName')].map(d => ({ ui: d.getAttribute('UI'), name: d.textContent.trim(), major: d.getAttribute('MajorTopicYN') === 'Y' })), abs });
    }
  }
  return { exact, recs };
}

function build(query, recs, yearCap = 9999) {
  const R = recs.filter(r => !r.year || r.year <= yearCap);
  const isRct = r => r.pt.includes('Randomized Controlled Trial');
  const isSr = r => r.pt.includes('Systematic Review') || r.pt.includes('Meta-Analysis');
  // the condition itself: the most frequent major disease heading, plus any heading named in the query
  const qWords = query.toLowerCase().split(/\W+/).filter(w => w.length > 3);
  const majorC = {}; for (const r of R) for (const m of r.mesh) if (m.major && sectorOf(m.ui, m.name) === 'L') majorC[m.name] = (majorC[m.name] || 0) + 1;
  const core = new Set(Object.entries(majorC).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]));
  const nodes = new Map();
  const add = (sec, key, name, r) => {
    const k = sec + '|' + key; let n = nodes.get(k);
    if (!n) { n = { sec, key, name, recs: [], years: {} }; nodes.set(k, n); }
    if (n.recs.at(-1) !== r) { n.recs.push(r); if (r.year) n.years[r.year] = (n.years[r.year] || 0) + 1; }
  };
  for (const r of R) {
    for (const p of r.pt) if (DESIGN_PT[p]) add('S', 'pt:' + p, DESIGN_PT[p], r);
    for (const m of r.mesh) {
      if (core.has(m.name) || qWords.some(w => m.name.toLowerCase() === w)) continue;
      const sec = sectorOf(m.ui, m.name); if (!sec) continue;
      if (sec !== 'P' && SKIP.has(m.name)) continue;
      add(sec, m.ui || m.name, m.name, r);
    }
  }
  // Comparison branch: placebo / sham headings + interventions compared head-to-head inside randomised trials
  const topI = [...nodes.values()].filter(n => n.sec === 'I').sort((a, b) => b.recs.length - a.recs.length).slice(0, 25);
  const pairs = {};
  for (const r of R.filter(isRct)) { const inR = topI.filter(n => n.recs.includes(r)).map(n => n.name).sort(); for (let i = 0; i < inR.length; i++) for (let j = i + 1; j < inR.length; j++) { const k = inR[i] + ' vs ' + inR[j]; (pairs[k] ||= []).push(r); } }
  for (const [k, list] of Object.entries(pairs)) if (list.length >= 2) for (const r of list) add('C', 'vs:' + k, k, r);
  for (const n of nodes.values()) {
    const N = n.recs.length; n.n = N; n.rct = n.recs.filter(isRct).length; n.sr = n.recs.filter(isSr).length; n.recent = n.recs.filter(r => r.year >= NOW - 2).length;
    const testable = ['I', 'O', 'C', 'M', 'T'].includes(n.sec);
    n.status = N <= 2 ? 'sparse' : n.sec === 'I' && n.rct === 0 ? 'test' : testable && n.rct >= 2 && n.sr === 0 ? 'synth' : n.recent / N >= 0.5 ? 'emerging' : n.sr >= 1 && N >= 8 ? 'established' : 'growing';
  }
  const bySec = Object.fromEntries(SECTORS.map(s => [s.id, [...nodes.values()].filter(n => n.sec === s.id).sort((a, b) => b.n - a.n)]));
  return { R, core: [...core], bySec, nodes, isRct, isSr };
}

// verbatim sentences by cue, each with its record
const CUE = {
  findings: /\b(conclusion|we found|results (show|suggest|indicate)|was associated with|were associated with|significantly (improved|reduced|increased|decreased|lower|higher)|is effective|was effective|evidence (suggests|supports|indicates))/i,
  limits: /\b(limitation|limited by|small sample|interpret(ed)? with caution|risk of bias|low (quality|certainty)|heterogeneity|lack of (high-quality|randomi[sz]ed|controlled)|few (studies|trials))/i,
  future: /\b(future (research|studies|trials)|further (research|studies|investigation|trials)|warrant|needed to (confirm|determine|establish|clarify)|should (investigate|examine|explore|be investigated)|more (research|studies|high-quality))/i,
};
function quotes(recs, kind, max = 12) {
  const out = []; const seen = new Set();
  for (const r of recs) {
    for (const a of r.abs) {
      if (kind === 'findings' && !/conclu|result|finding|interpret/i.test(a.label) && a.label) continue;
      for (const s of a.text.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
        if (s.length < 40 || s.length > 420 || !CUE[kind].test(s)) continue;
        const k = s.slice(0, 80).toLowerCase(); if (seen.has(k)) continue; seen.add(k);
        out.push({ s, r }); if (out.length >= max) return out;
      }
    }
  }
  return out;
}

// ----------------------------------------------------------------------------------------------- view --
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export async function picosMap(stage, hint, initial = '') {
  hint.textContent = 'Type a condition. Evidara maps every branch of its research: PICOS, body, methods, settings and linked conditions, with study counts, gaps and what is emerging.';
  const q = h('input', { type: 'search', class: 'bigsearch', placeholder: 'A condition, e.g. hamstring strain, knee osteoarthritis, low back pain, stroke rehabilitation', value: initial || store.get('picosQ', '') });
  const go = h('button', { class: 'btn', type: 'button' }, 'Build the map');
  const status = h('div', { class: 'meta pm-status' });
  const body = h('div', { class: 'pm-body' });
  stage.replaceChildren(h('div', { class: 'pm' },
    h('div', { class: 'pm-top glass' }, h('div', { class: 'row' }, q, go),
      h('div', { class: 'chips' }, ...['hamstring strain injury', 'knee osteoarthritis', 'low back pain', 'anterior cruciate ligament reconstruction', 'stroke rehabilitation', 'rotator cuff tendinopathy', 'type 2 diabetes exercise'].map(x => h('button', { type: 'button', class: 'chip pick', onclick: () => { q.value = x; run(); } }, x))),
      status),
    body));
  let data = null, S = null, view = 'map', yearCap = NOW, rot = 0, zoom = 1, tilt = false, focus = null;
  const run = async () => {
    const query = q.value.trim(); if (query.length < 3) { toast('Type a condition'); return; }
    store.set('picosQ', query); history.replaceState(null, '', `#map/picos/${encodeURIComponent(query)}`);
    go.disabled = true; body.replaceChildren(h('div', { class: 'pm-loading' }, h('span', { class: 'spinner' }), ' Building the evidence map…'));
    try {
      await cats();
      data = await fetchRecords(query, t => { status.textContent = t; });
      data.query = query; yearCap = NOW; focus = null;
      const years = data.recs.map(r => r.year).filter(Boolean); data.minYear = Math.max(1970, Math.min(...years)); data.maxYear = Math.max(...years, NOW);
      S = build(query, data.recs, yearCap);
      status.textContent = `${data.exact.total.toLocaleString()} PubMed studies on "${query}" · ${data.exact.rct.toLocaleString()} randomised trials · ${data.exact.sr.toLocaleString()} systematic reviews / meta-analyses · ${data.exact.recent.toLocaleString()} since ${NOW - 2}. Map built from the ${data.recs.length} most relevant records.`;
      draw();
    } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, `Could not build the map: ${e.message}`)); }
    go.disabled = false;
  };
  go.onclick = run; q.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });

  function draw() {
    const tabs = h('div', { class: 'seg' }, ...[['map', '◎ Circle map'], ['gaps', '▦ Gap matrix'], ['insights', '✦ Insights'], ['quotes', '❝ Findings, limits, future'], ['time', '📈 Timeline']].map(([k, l]) => h('button', { type: 'button', class: k === view ? 'on' : '', onclick: () => { view = k; draw(); } }, l)));
    const legend = h('div', { class: 'pm-legend' }, ...Object.entries(STATUS).map(([k, s]) => h('span', { class: 'pm-lg', title: s.rule }, h('i', { style: `background:${s.color}` }), s.name)), h('span', { class: 'meta' }, '· hover a colour for its rule'));
    const pane = h('div', { class: 'pm-pane' });
    body.replaceChildren(h('div', { class: 'pm-bar' }, tabs, legend), pane);
    if (view !== 'map' && yearCap !== data.maxYear) { yearCap = data.maxYear; S = build(data.query, data.recs, yearCap); }
    if (view === 'map') mapView(pane); else if (view === 'gaps') gapView(pane); else if (view === 'insights') insightView(pane); else if (view === 'quotes') quoteView(pane); else timeView(pane);
    body.append(h('p', { class: 'meta pm-credit' }, 'Built from PubMed records and their MeSH headings (MeSH 2026, U.S. National Library of Medicine; no endorsement implied). Counts are from the records shown; open a node for exact whole-PubMed counts. Status colours are computed from the rules in the legend, not judgements of effectiveness. Quotes are verbatim from abstracts.'));
  }

  // ---- circle map with time, rotation, zoom and tilt ----
  function mapView(pane) {
    const W = 1000, C = 500, R1 = 175, R2 = 340;
    const svg = h('div', { class: 'pm-svgwrap' + (tilt ? ' tilt' : '') });
    const side = h('div', { class: 'pm-side' });
    const slider = h('input', { type: 'range', min: data.minYear, max: data.maxYear, value: yearCap, step: 1 });
    const yl = h('b', {}, String(yearCap));
    const play = h('button', { class: 'btn small', type: 'button' }, '▶ Play through time');
    const ctrls = h('div', { class: 'pm-ctrls' }, h('span', {}, 'Up to '), yl, slider, play,
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { tilt = !tilt; svg.classList.toggle('tilt', tilt); } }, '⬭ Tilt 3D'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { rot = 0; zoom = 1; paint(); } }, '⌖ Reset view'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`evidence-map-${data.query.replace(/\W+/g, '-')}.svg`, svg.innerHTML, 'image/svg+xml') }, '⤓ SVG'));
    pane.replaceChildren(ctrls, h('div', { class: 'pm-grid' }, svg, side));
    const paint = () => {
      const secs = SECTORS; const span = (Math.PI * 2) / secs.length;
      let g = `<defs><radialGradient id="pmglow"><stop offset="0" stop-color="#ffffff" stop-opacity=".18"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>`;
      g += `<circle cx="${C}" cy="${C}" r="${R2 + 120}" fill="url(#pmglow)"/>`;
      g += `<g transform="translate(${C} ${C}) scale(${zoom}) rotate(${rot}) translate(${-C} ${-C})">`;
      for (const r of [R1, R2]) g += `<circle cx="${C}" cy="${C}" r="${r}" class="pm-ring"/>`;
      secs.forEach((sc, i) => {
        const a0 = i * span - Math.PI / 2, a1 = a0 + span, am = (a0 + a1) / 2;
        const pt = (r, a) => `${(C + r * Math.cos(a)).toFixed(1)} ${(C + r * Math.sin(a)).toFixed(1)}`;
        const Ro = R1 + 34, Ri = R1 - 34, b0 = a0 + 0.02, b1 = a1 - 0.02;
        g += `<path d="M ${pt(Ro, b0)} A ${Ro} ${Ro} 0 0 1 ${pt(Ro, b1)} L ${pt(Ri, b1)} A ${Ri} ${Ri} 0 0 0 ${pt(Ri, b0)} Z" fill="${sc.color}" opacity="${sc.core ? 0.9 : 0.55}" class="pm-sector" data-sec="${sc.id}"/>`;
        const tx = C + R1 * Math.cos(am), ty = C + R1 * Math.sin(am);
        const total = S.bySec[sc.id].reduce((a, n) => a + n.n, 0);
        g += `<text x="${tx}" y="${ty - 4}" class="pm-sl" text-anchor="middle" transform="rotate(${-rot} ${tx} ${ty})">${esc(sc.name)}</text><text x="${tx}" y="${ty + 12}" class="pm-sn" text-anchor="middle" transform="rotate(${-rot} ${tx} ${ty})">${S.bySec[sc.id].length} subjects</text>`;
        const list = S.bySec[sc.id].slice(0, PER[sc.id]);
        const mx = Math.max(1, ...S.bySec[sc.id].map(n => n.n));
        list.forEach((n, k) => {
          const a = a0 + span * ((k + 0.5) / list.length);
          const rr = R2 + (k % 2 ? 26 : -16);
          const x = C + rr * Math.cos(a), y = C + rr * Math.sin(a);
          const sx = C + (R1 + 34) * Math.cos(am), sy = C + (R1 + 34) * Math.sin(am);
          const rad = 5 + 17 * Math.sqrt(n.n / mx);
          g += `<path d="M ${sx} ${sy} Q ${C + (R1 + 110) * Math.cos(a)} ${C + (R1 + 110) * Math.sin(a)} ${x} ${y}" class="pm-link" stroke="${sc.color}"/>`;
          g += `<g class="pm-node${focus === n ? ' on' : ''}" data-k="${esc(n.sec + '|' + n.key)}"><circle cx="${x}" cy="${y}" r="${rad.toFixed(1)}" fill="${STATUS[n.status].color}" stroke="${sc.color}"/><text x="${x}" y="${y + 3.5}" class="pm-nn" text-anchor="middle" transform="rotate(${-rot} ${x} ${y})">${n.n}</text>`;
          const lx = C + (rr + rad + 10) * Math.cos(a), ly = C + (rr + rad + 10) * Math.sin(a);
          const adeg = (a * 180) / Math.PI; const flip = Math.cos(((adeg + rot) * Math.PI) / 180) < 0;
          g += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="pm-nl" text-anchor="${flip ? 'end' : 'start'}" dominant-baseline="middle" transform="rotate(${flip ? adeg + 180 : adeg} ${lx.toFixed(1)} ${ly.toFixed(1)})">${esc(n.name.length > 30 ? n.name.slice(0, 29) + '…' : n.name)}</text></g>`;
        });
      });
      g += `<circle cx="${C}" cy="${C}" r="${R1 - 46}" class="pm-core"/></g>`;
      g += `<text x="${C}" y="${C - 18}" class="pm-ct" text-anchor="middle">${esc(data.query.length > 26 ? data.query.slice(0, 25) + '…' : data.query)}</text>`;
      g += `<text x="${C}" y="${C + 6}" class="pm-cn" text-anchor="middle">${S.R.length} studies to ${yearCap}</text>`;
      g += `<text x="${C}" y="${C + 26}" class="pm-cs" text-anchor="middle">${S.R.filter(S.isRct).length} RCTs · ${S.R.filter(S.isSr).length} reviews</text>`;
      svg.innerHTML = `<svg viewBox="0 0 ${W} ${W}" class="pm-svg" role="img" aria-label="Evidence map of ${esc(data.query)}">${g}</svg>`;
      svg.querySelectorAll('.pm-node').forEach(el => el.addEventListener('click', () => { focus = S.nodes.get(el.dataset.k); paint(); showNode(side, focus); }));
      svg.querySelectorAll('.pm-sector').forEach(el => el.addEventListener('click', () => showSector(side, el.dataset.sec)));
    };
    // drag to rotate, wheel to zoom
    let drag = null;
    svg.addEventListener('pointerdown', e => { if (e.target.closest('.pm-node,.pm-sector')) return; const b = svg.getBoundingClientRect(); drag = { cx: b.left + b.width / 2, cy: b.top + b.height / 2, a: Math.atan2(e.clientY - (b.top + b.height / 2), e.clientX - (b.left + b.width / 2)), rot }; svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove', e => { if (!drag) return; const a = Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx); rot = drag.rot + ((a - drag.a) * 180) / Math.PI; paint(); });
    svg.addEventListener('pointerup', () => { drag = null; });
    svg.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.6, Math.min(2.6, zoom * (e.deltaY < 0 ? 1.1 : 0.9))); paint(); }, { passive: false });
    const setYear = y => { yearCap = +y; yl.textContent = String(yearCap); slider.value = yearCap; S = build(data.query, data.recs, yearCap); if (focus) focus = S.nodes.get(focus.sec + '|' + focus.key) || null; paint(); };
    slider.addEventListener('input', () => setYear(slider.value));
    let timer = null;
    play.onclick = () => {
      if (timer) { clearInterval(timer); timer = null; play.textContent = '▶ Play through time'; return; }
      play.textContent = '⏸ Pause'; let y = data.minYear; setYear(y);
      timer = setInterval(() => { y += Math.max(1, Math.round((data.maxYear - data.minYear) / 40)); if (y >= data.maxYear) { setYear(data.maxYear); clearInterval(timer); timer = null; play.textContent = '▶ Play through time'; } else setYear(y); }, 450);
    };
    paint(); showOverview(side);
  }

  const studyLink = r => h('li', {}, h('a', { href: `#paper/MED:${r.pmid}` }, r.title || 'Untitled'), h('span', { class: 'meta' }, ` · ${r.journal} ${r.year || ''}${r.pt.includes('Randomized Controlled Trial') ? ' · RCT' : ''}${r.pt.includes('Systematic Review') || r.pt.includes('Meta-Analysis') ? ' · review' : ''}`));
  function spark(years) {
    const ys = Object.keys(years).map(Number); if (!ys.length) return '';
    const a = Math.min(...ys), b = Math.max(...ys), mx = Math.max(...Object.values(years)); const w = 260, hh = 46;
    const bars = []; for (let y = a; y <= b; y++) { const v = years[y] || 0; const x = ((y - a) / Math.max(1, b - a)) * (w - 6); bars.push(`<rect x="${x.toFixed(1)}" y="${(hh - 4 - (v / mx) * (hh - 10)).toFixed(1)}" width="5" height="${((v / mx) * (hh - 10)).toFixed(1)}" rx="1.5"/>`); }
    return `<svg viewBox="0 0 ${w} ${hh}" class="pm-spark">${bars.join('')}<text x="0" y="${hh}" >${a}</text><text x="${w}" y="${hh}" text-anchor="end">${b}</text></svg>`;
  }
  function showOverview(side) {
    const ins = insights();
    side.replaceChildren(h('h3', {}, 'At a glance'), h('p', { class: 'meta' }, 'Tap a branch (inner ring) or a subject (outer ring). Drag to rotate, scroll to zoom, play to watch the field grow.'),
      ...ins.slice(0, 6).map(x => h('div', { class: 'pm-ins' }, h('b', {}, x.title), h('span', {}, x.items.slice(0, 4).map(n => n.name || n).join(' · ') || 'none'))));
  }
  function showSector(side, id) {
    const sc = SECTORS.find(s => s.id === id), list = S.bySec[id];
    side.replaceChildren(h('h3', { style: `color:${sc.color}` }, sc.name), h('p', { class: 'meta' }, `${list.length} subjects in ${S.R.length} records. Sorted by number of studies.`),
      h('ol', { class: 'pm-list' }, ...list.slice(0, 40).map(n => h('li', {}, h('button', { type: 'button', class: 'linkbtn', onclick: () => { focus = n; showNode(side, n); } }, n.name), h('span', { class: 'meta' }, ` ${n.n} · ${n.rct} RCT · ${n.sr} reviews · `), h('span', { class: 'pm-tag', style: `background:${STATUS[n.status].color}` }, STATUS[n.status].name)))));
  }
  async function showNode(side, n) {
    if (!n) return;
    const sc = SECTORS.find(s => s.id === n.sec);
    const exactBox = h('div', { class: 'meta' }, n.key.startsWith('pt:') || n.key.startsWith('vs:') ? '' : 'Exact whole-PubMed counts: loading…');
    side.replaceChildren(h('div', { class: 'meta', style: `color:${sc.color}` }, sc.name), h('h3', {}, n.name),
      h('div', { class: 'pm-stats' }, ...[['studies', n.n], ['RCTs', n.rct], ['reviews', n.sr], [`since ${NOW - 2}`, n.recent]].map(([l, v]) => h('div', {}, h('b', {}, String(v)), h('span', {}, l)))),
      h('p', {}, h('span', { class: 'pm-tag', style: `background:${STATUS[n.status].color}` }, STATUS[n.status].name), ' ', h('span', { class: 'meta' }, STATUS[n.status].rule)),
      exactBox, (() => { const d = h('div'); d.innerHTML = spark(n.years); return d; })(),
      h('h4', {}, 'Studies'), h('ol', { class: 'pm-list' }, ...n.recs.slice(0, 25).map(studyLink)),
      h('div', { class: 'row' }, h('a', { class: 'btn small', href: `#feed?q=${encodeURIComponent(`${data.query} ${n.name.replace(/ vs .*/, '')}`)}` }, 'Search this in Explore'), h('a', { class: 'btn small ghost', href: `#hub?q=${encodeURIComponent(`${data.query} ${n.name}`)}&ask=1` }, 'Ask AI about it')));
    if (!n.key.startsWith('pt:') && !n.key.startsWith('vs:')) {
      try {
        const { euFetch } = await import('./moresrc.js');
        const cnt = async extra => +((await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=0&term=${encodeURIComponent(`(${data.query}) AND "${n.name}"[MeSH Terms]${extra}`)}`)).json()).esearchresult?.count || 0);
        const [all, rct, sr] = [await cnt(''), await cnt(' AND randomized controlled trial[pt]'), await cnt(' AND (systematic review[pt] OR meta-analysis[pt])')];
        exactBox.textContent = `Exact whole-PubMed counts for "${data.query}" + ${n.name}: ${all.toLocaleString()} studies · ${rct.toLocaleString()} RCTs · ${sr.toLocaleString()} systematic reviews / meta-analyses.`;
      } catch { exactBox.textContent = 'Exact counts unavailable right now.'; }
    }
  }

  function insights() {
    const all = [...S.nodes.values()];
    const by = (f, sort, max = 10) => all.filter(f).sort(sort).slice(0, max);
    const I = S.bySec.I.slice(0, 12), O = S.bySec.O.slice(0, 10);
    const untested = []; for (const i of I) for (const o of O) if (!i.recs.some(r => o.recs.includes(r))) untested.push(`${i.name} → ${o.name}`);
    return [
      { title: 'Emerging (growing fastest)', items: by(n => n.status === 'emerging' && n.n >= 3, (a, b) => b.recent / b.n - a.recent / a.n) },
      { title: 'Established (reviewed)', items: by(n => n.status === 'established', (a, b) => b.n - a.n) },
      { title: 'Needs synthesis (trials, no review)', items: by(n => n.status === 'synth', (a, b) => b.rct - a.rct) },
      { title: 'Needs testing (no randomised trial)', items: by(n => n.status === 'test', (a, b) => b.n - a.n) },
      { title: 'Untested intervention → outcome pairs', items: untested.slice(0, 12) },
      { title: 'Most studied interventions', items: S.bySec.I.slice(0, 10) },
      { title: 'Most measured outcomes', items: S.bySec.O.slice(0, 10) },
      { title: 'Populations studied', items: S.bySec.P.slice(0, 10) },
      { title: 'Body regions (topography)', items: S.bySec.T.slice(0, 10) },
      { title: 'Methods & assessments used', items: S.bySec.M.slice(0, 10) },
      { title: 'Head-to-head comparisons in trials', items: S.bySec.C.slice(0, 10) },
      { title: 'Sparse areas (1-2 studies) to explore', items: by(n => n.status === 'sparse' && ['I', 'O', 'P'].includes(n.sec), (a, b) => b.recent - a.recent, 14) },
    ];
  }
  function insightView(pane) {
    pane.replaceChildren(h('div', { class: 'pm-insgrid' }, ...insights().map(x => h('div', { class: 'card pm-inscard' }, h('h4', {}, x.title),
      x.items.length ? h('ul', {}, ...x.items.map(n => typeof n === 'string' ? h('li', {}, n) : h('li', {}, h('b', {}, n.name), h('span', { class: 'meta' }, ` ${n.n} studies · ${n.rct} RCT · ${n.sr} reviews`)))) : h('p', { class: 'meta' }, 'None in these records.')))));
  }
  function gapView(pane) {
    const I = S.bySec.I.slice(0, 14), O = S.bySec.O.slice(0, 12);
    const cell = (i, o) => i.recs.filter(r => o.recs.includes(r));
    const mx = Math.max(1, ...I.flatMap(i => O.map(o => cell(i, o).length)));
    const out = h('div', { class: 'pm-gapout' });
    const table = h('table', { class: 'pm-gap' }, h('thead', {}, h('tr', {}, h('th', {}, 'Intervention ↓ · Outcome →'), ...O.map(o => h('th', { title: o.name }, h('span', {}, o.name))))),
      h('tbody', {}, ...I.map(i => h('tr', {}, h('th', {}, i.name), ...O.map(o => { const c = cell(i, o); const rc = c.filter(S.isRct).length;
        return h('td', { class: c.length ? '' : 'zero', style: c.length ? `background:rgba(255,122,89,${0.15 + 0.85 * c.length / mx})` : '', title: `${i.name} × ${o.name}: ${c.length} studies, ${rc} RCTs`, onclick: () => out.replaceChildren(h('h4', {}, `${i.name} × ${o.name}`), c.length ? h('ol', { class: 'pm-list' }, ...c.slice(0, 25).map(studyLink)) : h('p', {}, 'No study in these records measured this outcome for this intervention: a candidate question to test.')) },
          c.length ? String(c.length) : '0', rc ? h('sup', {}, `${rc}R`) : null); })))));
    pane.replaceChildren(h('p', { class: 'meta' }, 'Each cell = studies that have both the intervention and the outcome. Superscript R = randomised trials. 0 = no study in these records: a gap to test. Click a cell for its studies.'), h('div', { class: 'pm-gapwrap' }, table), out);
  }
  function quoteView(pane) {
    const pri = [...S.R].sort((a, b) => (S.isSr(b) - S.isSr(a)) || (S.isRct(b) - S.isRct(a)) || (b.year - a.year));
    const sec = (title, kind, note) => h('div', { class: 'card pm-qs' }, h('h4', {}, title), h('p', { class: 'meta' }, note),
      h('ul', {}, ...quotes(pri, kind).map(x => h('li', {}, h('blockquote', {}, `“${x.s}”`), h('a', { class: 'meta', href: `#paper/MED:${x.r.pmid}` }, `${x.r.title.slice(0, 90)} · ${x.r.journal} ${x.r.year}${S.isSr(x.r) ? ' · review' : S.isRct(x.r) ? ' · RCT' : ''}`)))));
    pane.replaceChildren(h('div', { class: 'pm-insgrid' }, sec('What has been found', 'findings', 'Conclusion and result sentences, systematic reviews and trials first.'), sec('Limitations the authors state', 'limits', 'What weakens the current evidence.'), sec('What still needs to be found', 'future', 'Future research the authors call for.')));
  }
  function timeView(pane) {
    const ys = {}; for (const r of S.R) if (r.year) { const y = ys[r.year] ||= { all: 0, rct: 0, sr: 0 }; y.all++; if (S.isRct(r)) y.rct++; if (S.isSr(r)) y.sr++; }
    const keys = Object.keys(ys).map(Number).sort(), a = keys[0], b = keys.at(-1), mx = Math.max(...Object.values(ys).map(v => v.all));
    const W = 900, H = 260; let g = '';
    for (let y = a; y <= b; y++) { const v = ys[y] || { all: 0, rct: 0, sr: 0 }; const x = 40 + ((y - a) / Math.max(1, b - a)) * (W - 60); const bh = v.all / mx * (H - 50);
      g += `<rect x="${x}" y="${H - 30 - bh}" width="${Math.max(3, (W - 60) / (b - a + 1) - 2)}" height="${bh}" fill="#8d99ae"><title>${y}: ${v.all} studies, ${v.rct} RCTs, ${v.sr} reviews</title></rect>`;
      g += `<rect x="${x}" y="${H - 30 - v.rct / mx * (H - 50)}" width="${Math.max(3, (W - 60) / (b - a + 1) - 2)}" height="${v.rct / mx * (H - 50)}" fill="#ff7a59"/>`;
      g += `<rect x="${x}" y="${H - 30 - v.sr / mx * (H - 50)}" width="${Math.max(3, (W - 60) / (b - a + 1) - 2)}" height="${v.sr / mx * (H - 50)}" fill="#2ec27e"/>`; }
    g += `<text x="40" y="${H - 10}" class="pm-ax">${a}</text><text x="${W - 20}" y="${H - 10}" class="pm-ax" text-anchor="end">${b}</text>`;
    pane.replaceChildren(h('p', { class: 'meta' }, 'Studies per year in these records: grey all, orange randomised trials, green systematic reviews / meta-analyses.'), (() => { const d = h('div', { class: 'pm-time' }); d.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}</svg>`; return d; })());
  }
  if (q.value.trim() && initial) run();
}
