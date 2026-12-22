// Research builder — turns an open question (an "Idea" from a daily brief, or one you type) into
// multiple research-question variations by study type, each justified (why essential / the gap it
// fills / how the study covers it / its contribution), then combines a chosen question with the real
// studies (tagged supporting vs gap) into a PICOS study plan you can export.
//
// EVERYTHING the AI produces here is a clearly-labelled PROPOSAL — never a finding, never training
// data. The studies cited are the real ones you attach; the designs and justifications are machine-
// drafted scaffolding to verify before use. Uses Evidara's own free Workers AI (not Meridian).
import { h, store, toast, copyText, download } from './util.js';
import { icon } from './icons.js';
import { online, user, api } from './backend.js';
import { CONFIG } from './config.js';

const view = document.getElementById('view');
const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const SEED_KEY = 'builderSeed';
const LABEL = 'AI-generated proposals \u2014 ideas to explore, not findings or advice. The studies cited are real; the designs and justifications are machine-drafted and must be verified before use.';
const ROLES = [['support', 'Supports'], ['gap', 'Shows a gap'], ['neutral', 'Neutral']];

// Called by the Idea card ("Build into research") to seed the builder with a brief, then navigate.
export function seedBuilder(b) {
  store.set(SEED_KEY, {
    slug: b.slug || 'idea', seed: b.idea || b.title || '', title: b.title || '', div: b.div || '',
    papers: (b.papers || []).map(p => ({ title: p.title, finding: p.finding, authors: p.authors, year: p.year, doi: p.doi, pmid: p.pmid, url: p.url })),
  });
  location.hash = '#builder/' + encodeURIComponent(b.slug || 'idea');
}

export async function builder(rest) {
  const slug = rest && rest[0] ? rest[0] : '';
  const saved = store.get(SEED_KEY, null);
  const seedData = (saved && (saved.slug === slug || slug === 'idea' || !slug)) ? saved : null;

  const state = {
    seed: seedData?.seed || '', title: seedData?.title || '', div: seedData?.div || '',
    studies: (seedData?.papers || []).map((p, i) => ({ ...p, role: 'neutral', _id: 'p' + Date.now() + i })),
    variations: [], chosen: null, picos: null,
  };

  // ---------- study rows (the supporting-vs-gap filters) ----------
  const studyBox = h('div', { class: 'rb-studies' });
  function drawStudies() {
    if (!state.studies.length) { studyBox.replaceChildren(h('p', { class: 'meta' }, 'No studies attached. Add the real studies this idea rests on \u2014 tag each as supporting the premise or showing a gap.')); return; }
    studyBox.replaceChildren(...state.studies.map(s => h('div', { class: 'rb-study' },
      h('div', { class: 'rb-study-main' },
        h('b', {}, s.title || 'Untitled study'),
        s.finding ? h('p', { class: 'rb-study-f' }, '\u201c' + s.finding + '\u201d') : null,
        h('div', { class: 'meta' }, [s.authors, s.year].filter(Boolean).join(' \u00b7 '))),
      h('div', { class: 'rb-roles' }, ...ROLES.map(([v, l]) => h('button', { type: 'button', class: 'rb-role' + (s.role === v ? ' on role-' + v : ''), onclick: () => { s.role = v; drawStudies(); } }, l)),
        h('button', { class: 'rb-study-x', type: 'button', title: 'Remove', onclick: () => { state.studies = state.studies.filter(x => x !== s); drawStudies(); } }, '\u2715')))));
  }
  drawStudies();
  const addStudy = () => {
    const tI = h('input', { type: 'text', placeholder: 'Study title' });
    const fI = h('textarea', { rows: 2, placeholder: 'Quoted finding (from its abstract) \u2014 optional' });
    const aI = h('input', { type: 'text', placeholder: 'Authors' }); const yI = h('input', { type: 'text', placeholder: 'Year' });
    const close = sheet('Add a study', h('p', { class: 'meta' }, 'Add a real study. Quote the finding from its own abstract \u2014 don\u2019t paraphrase.'),
      h('label', { class: 'rb-f' }, h('span', {}, 'Title'), tI), h('label', { class: 'rb-f' }, h('span', {}, 'Finding'), fI),
      h('div', { class: 'row', style: 'gap:8px' }, h('label', { class: 'rb-f', style: 'flex:2' }, h('span', {}, 'Authors'), aI), h('label', { class: 'rb-f', style: 'flex:1' }, h('span', {}, 'Year'), yI)),
      h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end' }, h('button', { class: 'btn small', type: 'button', onclick: () => { if (!tI.value.trim() && !fI.value.trim()) { toast('Add a title or finding'); return; } state.studies.push({ title: tI.value.trim(), finding: fI.value.trim(), authors: aI.value.trim(), year: yI.value.trim(), role: 'neutral', _id: 'p' + Date.now() }); drawStudies(); close(); } }, 'Add')));
  };

  // ---------- seed ----------
  const seedI = h('textarea', { class: 'rb-seed', rows: 3, maxlength: 1200, placeholder: 'The open question to build from \u2014 e.g. an Idea from a daily brief, or your own research question.' }, state.seed || '');
  const genBtn = h('button', { class: 'btn', type: 'button' }, icon('studio', 16), ' Generate variations');
  const countSel = h('select', { 'aria-label': 'How many', class: 'rb-count' }, ...[3, 4, 5, 6].map(n => h('option', { value: String(n), selected: n === 5 }, n + ' variations')));

  // ---------- variations ----------
  const varBox = h('div', { class: 'rb-vars' });
  const studiesPayload = () => state.studies.map(s => ({ title: s.title, finding: s.finding, authors: s.authors, year: s.year, role: s.role }));
  async function generate() {
    state.seed = seedI.value.trim();
    if (state.seed.length < 8) { toast('Write the idea or question first'); return; }
    if (!online()) { toast('The research builder needs Evidara AI (sign in).'); return; }
    genBtn.disabled = true; const old = genBtn.textContent; genBtn.replaceChildren(h('span', { class: 'spinner' }), ' Thinking\u2026');
    varBox.replaceChildren(h('div', { class: 'rb-loading' }, h('span', { class: 'spinner' }), ' Drafting research angles from your idea and the studies\u2026'));
    try {
      const r = await api('/builder/variations', { method: 'POST', body: { seed: state.seed, studies: studiesPayload(), count: Number(countSel.value) } });
      state.variations = (r.variations || []).map((v, i) => ({ ...v, _id: 'v' + i }));
      drawVariations();
    } catch (e) { varBox.replaceChildren(h('div', { class: 'empty' }, (e.message || 'Could not generate') + ' ', h('button', { class: 'btn small', type: 'button', onclick: generate }, 'Try again'))); }
    finally { genBtn.disabled = false; genBtn.textContent = old; genBtn.prepend(icon('studio', 16), ' '); }
  }
  genBtn.onclick = generate;

  const SECTIONS = [['question', 'Research question'], ['essential', 'Why it\u2019s essential'], ['gap', 'The gap it fills'], ['coverage', 'How this study covers it'], ['contribution', 'Expected contribution']];
  function drawVariations() {
    if (!state.variations.length) { varBox.replaceChildren(); return; }
    varBox.replaceChildren(h('div', { class: 'rb-vars-head' }, h('b', {}, state.variations.length + ' research angles'), h('span', { class: 'rb-lab' }, icon('info', 12), ' ', LABEL)),
      ...state.variations.map(v => variationCard(v)));
  }
  function variationCard(v) {
    const card = h('article', { class: 'rb-var' });
    const field = (key, label) => {
      const txt = h('div', { class: 'rb-field-t' }, v[key] || '\u2014');
      const regen = h('button', { class: 'rb-regen', type: 'button', title: 'Regenerate this', 'aria-label': 'Regenerate ' + label, onclick: async () => {
        regen.disabled = true; regen.textContent = '\u2026';
        try { const r = await api('/builder/section', { method: 'POST', body: { seed: state.seed, studies: studiesPayload(), type: v.type, question: v.question, section: key } }); v[key] = r.text; txt.textContent = r.text; }
        catch (e) { toast(e.message || 'Could not regenerate'); }
        finally { regen.disabled = false; regen.textContent = '\u21BB'; }
      } }, '\u21BB');
      txt.contentEditable = 'true'; txt.spellcheck = false;
      txt.addEventListener('blur', () => { v[key] = txt.textContent.trim(); });
      return h('div', { class: 'rb-field rb-field-' + key }, h('div', { class: 'rb-field-h' }, h('span', { class: 'rb-field-l' }, label), regen), txt);
    };
    card.append(
      h('div', { class: 'rb-var-top' }, h('span', { class: 'rb-type' }, icon('search', 12), ' ', v.type || 'Study'),
        h('button', { class: 'btn small', type: 'button', onclick: () => buildPlan(v) }, 'Build a study plan \u2192')),
      ...SECTIONS.map(([k, l]) => field(k, l)));
    return card;
  }

  // ---------- PICOS plan ----------
  const planBox = h('div', { class: 'rb-plan' });
  async function buildPlan(v) {
    state.chosen = v;
    planBox.replaceChildren(h('div', { class: 'rb-loading' }, h('span', { class: 'spinner' }), ' Drafting a PICOS study plan\u2026'));
    planBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const r = await api('/builder/picos', { method: 'POST', body: { seed: state.seed, question: v.question, type: v.type, studies: studiesPayload() } });
      state.picos = r.picos; drawPlan();
    } catch (e) { planBox.replaceChildren(h('div', { class: 'empty' }, (e.message || 'Could not draft the plan') + ' ', h('button', { class: 'btn small', type: 'button', onclick: () => buildPlan(v) }, 'Try again'))); }
  }
  const PICOS = [['population', 'Population / participants'], ['intervention', 'Intervention or exposure'], ['comparison', 'Comparison / control'], ['outcome', 'Primary outcome(s)'], ['design', 'Study design & method'], ['timeframe', 'Timeframe / follow-up'], ['measures', 'Outcome measures'], ['rationale', 'Rationale']];
  function drawPlan() {
    const v = state.chosen, pc = state.picos; if (!v || !pc) { planBox.replaceChildren(); return; }
    const support = state.studies.filter(s => s.role === 'support');
    const gaps = state.studies.filter(s => s.role === 'gap');
    const fields = PICOS.map(([k, l]) => { const ta = h('textarea', { class: 'rb-pf', rows: 2 }, pc[k] || ''); ta.addEventListener('blur', () => { pc[k] = ta.value.trim(); }); return h('label', { class: 'rb-f' }, h('span', {}, l), ta); });
    planBox.replaceChildren(h('div', { class: 'rb-plan-card' },
      h('div', { class: 'rb-plan-head' }, h('div', {}, h('span', { class: 'rb-type' }, v.type || 'Study'), h('h3', {}, v.question || 'Study plan')),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          h('button', { class: 'btn small', type: 'button', onclick: exportDocx }, 'Word'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: exportMd }, 'Markdown'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: exportJson }, 'JSON'))),
      h('div', { class: 'rb-plan-grid' }, ...fields),
      h('div', { class: 'rb-plan-ev' },
        h('div', { class: 'rb-plan-col' }, h('div', { class: 'rb-plan-l rb-l-support' }, 'Supporting studies (' + support.length + ')'),
          support.length ? h('ul', {}, ...support.map(s => h('li', {}, s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title) : s.title, s.finding ? h('p', { class: 'rb-study-f' }, '\u201c' + s.finding + '\u201d') : null))) : h('p', { class: 'meta' }, 'Tag studies above as \u201cSupports\u201d to list them here.')),
        h('div', { class: 'rb-plan-col' }, h('div', { class: 'rb-plan-l rb-l-gap' }, 'Gaps & limitations (' + gaps.length + ')'),
          gaps.length ? h('ul', {}, ...gaps.map(s => h('li', {}, s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title) : s.title, s.finding ? h('p', { class: 'rb-study-f' }, '\u201c' + s.finding + '\u201d') : null))) : h('p', { class: 'meta' }, 'Tag studies above as \u201cShows a gap\u201d to list them here.'))),
      h('p', { class: 'rb-lab' }, icon('info', 12), ' ', 'Evidara research proposal \u2014 an AI-drafted scaffold, not peer-reviewed. Verify every design choice and claim before use.')));
  }

  // ---------- exports ----------
  const planBlocks = () => {
    const v = state.chosen, pc = state.picos || {};
    const support = state.studies.filter(s => s.role === 'support'), gaps = state.studies.filter(s => s.role === 'gap');
    const bl = [{ t: 'h1', text: v.question || 'Research proposal' }, { t: 'p', text: 'Study design: ' + (v.type || '\u2014') }, { t: 'sp' }];
    bl.push({ t: 'h2', text: 'Why & gap' });
    for (const [k, l] of SECTIONS) if (k !== 'question' && v[k]) bl.push({ t: 'p', text: l + ': ' + v[k] });
    bl.push({ t: 'sp' }, { t: 'h2', text: 'PICOS plan' });
    for (const [k, l] of PICOS) if (pc[k]) bl.push({ t: 'p', text: l + ': ' + pc[k] });
    if (support.length) { bl.push({ t: 'sp' }, { t: 'h2', text: 'Supporting studies' }); support.forEach(s => bl.push({ t: 'li', text: [s.title, s.authors, s.year].filter(Boolean).join(' \u00b7 ') + (s.finding ? ' \u2014 \u201c' + s.finding + '\u201d' : '') + (s.url ? ' (' + s.url + ')' : '') })); }
    if (gaps.length) { bl.push({ t: 'sp' }, { t: 'h2', text: 'Gaps & limitations' }); gaps.forEach(s => bl.push({ t: 'li', text: [s.title, s.authors, s.year].filter(Boolean).join(' \u00b7 ') + (s.finding ? ' \u2014 \u201c' + s.finding + '\u201d' : '') + (s.url ? ' (' + s.url + ')' : '') })); }
    bl.push({ t: 'sp' }, { t: 'p', text: 'Seed idea: ' + state.seed }, { t: 'p', text: 'Generated by Evidara AI \u2014 a proposal/scaffold, not a finding and not peer-reviewed. Verify before use.' });
    return bl;
  };
  const fname = () => 'evidara-research-' + String(state.chosen?.question || 'plan').replace(/[^\w]+/g, '-').slice(0, 48).replace(/-+$/, '');
  async function exportDocx() { try { const { downloadDocx } = await import('./docx.js'); downloadDocx(fname(), planBlocks()); } catch (e) { toast('Could not build Word: ' + e.message); } }
  function exportMd() {
    const v = state.chosen, pc = state.picos || {};
    const support = state.studies.filter(s => s.role === 'support'), gaps = state.studies.filter(s => s.role === 'gap');
    let md = `# ${v.question || 'Research proposal'}\n\n**Study design:** ${v.type || '\u2014'}\n\n## Why & gap\n`;
    for (const [k, l] of SECTIONS) if (k !== 'question' && v[k]) md += `- **${l}:** ${v[k]}\n`;
    md += `\n## PICOS plan\n`;
    for (const [k, l] of PICOS) if (pc[k]) md += `- **${l}:** ${pc[k]}\n`;
    if (support.length) { md += `\n## Supporting studies\n`; support.forEach(s => md += `- ${[s.title, s.authors, s.year].filter(Boolean).join(' \u00b7 ')}${s.finding ? ' \u2014 \u201c' + s.finding + '\u201d' : ''}${s.url ? ' (' + s.url + ')' : ''}\n`); }
    if (gaps.length) { md += `\n## Gaps & limitations\n`; gaps.forEach(s => md += `- ${[s.title, s.authors, s.year].filter(Boolean).join(' \u00b7 ')}${s.finding ? ' \u2014 \u201c' + s.finding + '\u201d' : ''}${s.url ? ' (' + s.url + ')' : ''}\n`); }
    md += `\n---\n_Seed idea: ${state.seed}_\n\n_Generated by Evidara AI \u2014 a proposal/scaffold, not a finding and not peer-reviewed. Verify before use._\n`;
    download(fname() + '.md', md, 'text/markdown');
  }
  function exportJson() {
    download(fname() + '.json', JSON.stringify({ seed: state.seed, chosen: state.chosen, picos: state.picos, studies: state.studies.map(({ _id, ...s }) => s), label: LABEL, generatedBy: 'Evidara AI (proposal, not a finding; not peer-reviewed)' }, null, 2), 'application/json');
  }

  // ---------- page ----------
  const seededNote = seedData ? h('p', { class: 'rb-seeded' }, icon('info', 13), ' Seeded from the brief \u201c', h('b', {}, state.title || 'Idea'), '\u201d. Edit the question or the studies, then generate.') : null;
  view.replaceChildren(h('div', { class: 'section rb-wrap' },
    h('div', { class: 'rb-head' },
      h('span', { class: 'rb-kicker' }, icon('studio', 15), ' Idea \u2192 research'),
      h('h1', {}, 'Research builder'),
      h('p', { class: 'rb-sub' }, 'Turn an open question into real research: multiple question variations by study design, each justified \u2014 why it matters, the gap it fills, how a study would cover it \u2014 then combine your chosen question with the studies into a PICOS plan you can export.'),
      h('p', { class: 'rb-disclaimer' }, icon('info', 13), ' ', LABEL)),
    seededNote,
    h('div', { class: 'rb-seedbox' },
      h('div', { class: 'rb-seg-h' }, h('b', {}, '1 \u00b7 The idea or question'), h('span', { class: 'meta' }, 'the seed')),
      seedI,
      h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap' }, genBtn, countSel)),
    h('div', { class: 'rb-seedbox' },
      h('div', { class: 'rb-seg-h' }, h('b', {}, '2 \u00b7 Supporting & gap studies'), h('span', { class: 'meta' }, 'these become the filters for the plan')),
      h('p', { class: 'rb-note' }, icon('info', 12), ' Tag each real study as supporting the premise or showing a gap/limitation. The plan pulls supporting studies as evidence and gap studies as what the research must address.'),
      studyBox,
      h('button', { class: 'btn small ghost', type: 'button', onclick: addStudy }, '+ Add a study')),
    h('div', { class: 'rb-seg' }, h('div', { class: 'rb-seg-h' }, h('b', {}, '3 \u00b7 Research angles'), h('span', { class: 'meta' }, 'edit any text \u00b7 \u21BB regenerates one part')), varBox),
    h('div', { class: 'rb-seg' }, h('div', { class: 'rb-seg-h' }, h('b', {}, '4 \u00b7 Study plan'), h('span', { class: 'meta' }, 'PICOS + export')), planBox)));

  if (!apiBase()) varBox.replaceChildren(h('div', { class: 'empty' }, 'The research builder needs the Evidara backend, which isn\u2019t connected in this local/offline view.'));
}

// tiny modal (self-contained so builder doesn't depend on profiledash)
function sheet(title, ...content) {
  const close = () => { m.classList.add('out'); setTimeout(() => m.remove(), 200); removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const m = h('div', { class: 'savepop', onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'savepop-card glass', style: 'width:min(520px,94vw);display:grid;gap:10px' },
      h('div', { class: 'rhead' }, h('b', {}, title), h('button', { class: 'iconbtn sm', type: 'button', onclick: close }, '\u2715')), ...content));
  addEventListener('keydown', esc); document.body.append(m);
  return close;
}
