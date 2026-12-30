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
import { DOMAINS } from './ids.js';
import { loadCountryList, fetchCountryContext } from './countrydata.js';

const view = document.getElementById('view');
const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const SEED_KEY = 'builderSeed';
const LABEL = 'AI-generated proposals \u2014 ideas to explore, not findings or advice. The studies cited are real; the designs and justifications are machine-drafted and must be verified before use.';
const ROLES = [['support', 'Supports'], ['gap', 'Shows a gap'], ['neutral', 'Neutral']];
// Map a free-text lens label to a stable key (for colour) and a clean display label.
function lensKey(l) {
  const s = String(l || '').toLowerCase();
  if (/limit/.test(s)) return 'limitation';
  if (/gap/.test(s)) return 'gap';
  if (/support/.test(s)) return 'support';
  if (/angle|view|perspective/.test(s)) return 'angle';
  if (/method|design|measur/.test(s)) return 'method';
  if (/popul|context|setting/.test(s)) return 'population';
  if (/mechan/.test(s)) return 'mechanism';
  if (/long|term|follow/.test(s)) return 'longterm';
  return 'other';
}
const lensLabel = l => String(l || 'Question').replace(/\s+/g, ' ').trim();
// Study links come from Europe PMC, the AI tagger or the member: only http(s) ever becomes a link.
const safeUrl = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '';
const studyLink = s => safeUrl(s.url) ? h('a', { href: safeUrl(s.url), target: '_blank', rel: 'noopener' }, s.title || 'Untitled study') : (s.title || 'Untitled study');
// The page opens blank (owner's choice); the last session is kept on this device so it can be restored on request.
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const LAST_KEY = 'evd:builder:last';
const readLast = () => { try { const v = JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); return v && typeof v === 'object' && v.seed ? v : null; } catch { return null; } };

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
  // The Idea builder opens BLANK by default (no default/seeded question). A seed is used ONLY when arriving
  // via seedBuilder() with a matching #builder/<slug> — and it is consumed (cleared) so a refresh or a plain
  // #builder visit is always empty. This also wipes any stale seed left by an older build-from-idea button.
  const saved = store.get(SEED_KEY, null);
  const seedData = (saved && slug && saved.slug === slug) ? saved : null;
  if (saved) store.set(SEED_KEY, null);

  const state = {
    seed: seedData?.seed || '', title: seedData?.title || '', div: seedData?.div || '',
    studies: (seedData?.papers || []).map((p, i) => ({ ...p, role: 'neutral', _id: 'p' + Date.now() + i })),
    variations: [], chosen: null, picos: null,
    specialties: [], country: null, // scope: up to 2 specialties (combine = intersection) + a country of implementation
  };

  // ---------- study rows (the supporting-vs-gap filters) ----------
  const studyBox = h('div', { class: 'rb-studies' });
  function drawStudies() {
    if (!state.studies.length) { studyBox.replaceChildren(h('p', { class: 'meta' }, 'No studies attached. Add the real studies this idea rests on \u2014 tag each as supporting the premise or showing a gap.')); return; }
    studyBox.replaceChildren(...state.studies.map(s => h('div', { class: 'rb-study' },
      h('div', { class: 'rb-study-main' },
        h('b', {}, studyLink(s)),
        s.finding ? h('p', { class: 'rb-study-f' }, '\u201c' + s.finding + '\u201d') : null,
        h('div', { class: 'meta' }, [s.authors, s.year].filter(Boolean).join(' \u00b7 ')),
        s.why ? h('div', { class: 'rb-why' }, icon('studio', 11), ' ', h('b', {}, s.role === 'support' ? 'Supports' : s.role === 'gap' ? 'Gap' : 'Suggested'), ': ', s.why) : null),
      h('div', { class: 'rb-roles' }, ...ROLES.map(([v, l]) => h('button', { type: 'button', class: 'rb-role' + (s.role === v ? ' on role-' + v : ''), 'aria-pressed': String(s.role === v), 'aria-label': `${l}: ${s.title || 'study'}`, onclick: () => { s.role = v; drawStudies(); } }, l)),
        h('button', { class: 'rb-study-x', type: 'button', title: 'Remove', 'aria-label': `Remove ${s.title || 'study'}`, onclick: () => { state.studies = state.studies.filter(x => x !== s); drawStudies(); } }, '\u2715')))));
    persist();
  }
  drawStudies();
  const addStudy = () => {
    const tI = h('input', { type: 'text', placeholder: 'Study title' });
    const fI = h('textarea', { rows: 2, placeholder: 'Quoted finding (from its abstract) \u2014 optional' });
    const aI = h('input', { type: 'text', placeholder: 'Authors' }); const yI = h('input', { type: 'text', placeholder: 'Year', inputmode: 'numeric', maxlength: 4 });
    const dI = h('input', { type: 'text', placeholder: '10.xxxx/… or https://…' });
    const close = sheet('Add a study', h('p', { class: 'meta' }, 'Add a real study. Quote the finding from its own abstract \u2014 don\u2019t paraphrase.'),
      h('label', { class: 'rb-f' }, h('span', {}, 'Title'), tI), h('label', { class: 'rb-f' }, h('span', {}, 'Finding'), fI),
      h('div', { class: 'row', style: 'gap:8px' }, h('label', { class: 'rb-f', style: 'flex:2' }, h('span', {}, 'Authors'), aI), h('label', { class: 'rb-f', style: 'flex:1' }, h('span', {}, 'Year'), yI)),
      h('label', { class: 'rb-f' }, h('span', {}, 'DOI or link (optional)'), dI),
      h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end' }, h('button', { class: 'btn small', type: 'button', onclick: () => {
        if (!tI.value.trim() && !fI.value.trim()) { toast('Add a title or finding'); return; }
        const y = yI.value.trim(); if (y && !/^(19|20)\d\d$/.test(y)) { toast('Year should look like 2021'); return; }
        const raw = dI.value.trim(); const doi = (raw.match(/\b10\.\d{4,9}\/\S+/) || [''])[0].replace(/[.,;]+$/, '');
        const url = doi ? 'https://doi.org/' + doi : safeUrl(raw);
        if (raw && !url) { toast('Use a DOI (10.…) or a link starting with https://'); return; }
        state.studies.push({ title: tI.value.trim(), finding: fI.value.trim(), authors: aI.value.trim(), year: y, doi: doi || undefined, url: url || undefined, role: 'neutral', _id: 'p' + Date.now() }); drawStudies(); close(); } }, 'Add')));
    setTimeout(() => tI.focus(), 30);
  };

  // ---------- auto-pull real studies from Europe PMC and tag them support/gap ----------
  const pullStatus = h('span', { class: 'rb-pullstatus meta' });
  const pullBtn = h('button', { class: 'btn small', type: 'button' }, icon('search', 14), ' Auto-pull supporting & gap studies');
  async function autoPull(manual) {
    const seed = (seedI.value.trim() || state.seed);
    if (seed.length < 8) { if (manual) toast('Write the idea or question first'); return; }
    if (!online()) { if (manual) toast('Auto-pull needs Evidara AI (sign in).'); return; }
    state.seed = seed;
    pullBtn.disabled = true; pullBtn.replaceChildren(h('span', { class: 'spinner' }), ' Searching Europe PMC\u2026'); pullStatus.textContent = '';
    try {
      const have = state.studies.map(s => (s.doi || s.pmid || s.title || '').toLowerCase()).filter(Boolean);
      const r = await api('/builder/studies', { method: 'POST', body: { seed, topic: state.title || state.div || '', have } });
      const got = r.studies || []; let added = 0;
      for (const s of got) {
        const key = (s.doi || s.pmid || s.title || '').toLowerCase();
        if (state.studies.some(x => (x.doi || x.pmid || x.title || '').toLowerCase() === key)) continue;
        state.studies.push({ ...s, _id: 'p' + Date.now() + (added++) });
      }
      drawStudies();
      const sup = got.filter(s => s.role === 'support').length, gap = got.filter(s => s.role === 'gap').length;
      pullStatus.textContent = added ? `Added ${added} \u00b7 ${sup} supporting, ${gap} gap (tags are AI suggestions \u2014 change any)` : (r.note || 'No new studies matched \u2014 refine the question.');
    } catch (e) { pullStatus.textContent = e.message || 'Could not pull studies'; }
    finally { pullBtn.disabled = false; pullBtn.replaceChildren(icon('search', 14), ' Auto-pull supporting & gap studies'); }
  }
  pullBtn.onclick = () => autoPull(true);

  // ---------- seed ----------
  const seedI = h('textarea', { class: 'rb-seed', rows: 3, maxlength: 1200, 'aria-label': 'Your research question', placeholder: 'The open question to build from \u2014 e.g. an Idea from a daily brief, or your own research question.' }, state.seed || '');
  const genBtn = h('button', { class: 'btn', type: 'button' }, icon('studio', 16), ' Suggest questions');
  const countSel = h('select', { 'aria-label': 'How many', class: 'rb-count' }, ...[4, 5, 6, 7, 8, 9, 10].map(n => h('option', { value: String(n), selected: n === 6 }, n + ' questions')));

  // ---------- scope: specialty filter (combine up to 2) + country of implementation + random ----------
  const specChips = h('div', { class: 'rb-specchips' });
  const specSel = h('select', { class: 'rb-specsel', 'aria-label': 'Add a specialty' },
    h('option', { value: '' }, '+ Add a specialty\u2026'),
    ...DOMAINS.map(([c, l]) => h('option', { value: c }, l)));
  function drawSpecChips() {
    specChips.replaceChildren(...state.specialties.map(s => h('span', { class: 'rb-specchip' }, s.label,
      h('button', { type: 'button', 'aria-label': 'Remove', title: 'Remove', onclick: () => { state.specialties = state.specialties.filter(x => x !== s); drawSpecChips(); } }, '\u2715'))),
      state.specialties.length === 2 ? h('span', { class: 'rb-combine' }, icon('info', 11), ' combined \u2014 questions at the intersection') : null);
    specSel.disabled = state.specialties.length >= 2;
    specSel.querySelector('option').textContent = state.specialties.length >= 2 ? 'Two specialties (max)' : (state.specialties.length === 1 ? '+ Combine with another\u2026' : '+ Add a specialty\u2026');
  }
  specSel.onchange = () => {
    const code = specSel.value; specSel.value = '';
    if (!code || state.specialties.length >= 2 || state.specialties.some(s => s.code === code)) return;
    const d = DOMAINS.find(x => x[0] === code); if (d) { state.specialties.push({ code: d[0], label: d[1] }); drawSpecChips(); }
  };
  drawSpecChips();

  const countrySel = h('select', { class: 'rb-countrysel', 'aria-label': 'Country of implementation' }, h('option', { value: '' }, '\uD83C\uDF0D Any country'));
  const countryFacts = h('div', { class: 'rb-countryfacts' });
  loadCountryList().then(list => { for (const c of list) countrySel.append(h('option', { value: c.code, 'data-region': c.region || '' }, c.name)); if (state.country?.code) countrySel.value = state.country.code; }).catch(() => {});
  countrySel.onchange = async () => {
    const code = countrySel.value;
    if (!code) { state.country = null; countryFacts.replaceChildren(); return; }
    const c = { code, name: countrySel.selectedOptions[0]?.textContent || code, region: countrySel.selectedOptions[0]?.dataset.region || '' };
    countryFacts.replaceChildren(h('span', { class: 'meta' }, h('span', { class: 'spinner' }), ' Pulling live data for ', c.name, '\u2026'));
    try {
      const ctx = await fetchCountryContext(c);
      state.country = ctx;
      countryFacts.replaceChildren(h('div', { class: 'rb-cfacts' },
        h('div', { class: 'rb-cfacts-h' }, icon('globe', 12), ' Live context for ', h('b', {}, ctx.name), ' \u00b7 World Bank + REST Countries'),
        ...(ctx.rows.length ? ctx.rows.map(r => h('span', { class: 'rb-cfact' }, h('b', {}, r.label + ': '), r.value)) : [h('span', { class: 'meta' }, 'No open indicators returned \u2014 the question will still be scoped to the country.')])));
    } catch { state.country = { name: c.name, code, facts: '', rows: [] }; countryFacts.replaceChildren(h('span', { class: 'meta' }, 'Could not pull live data \u2014 scoping to ' + c.name + ' by name only.')); }
  };

  const randomBtn = h('button', { class: 'btn small ghost', type: 'button', title: 'Pick a random specialty (sometimes two) and generate', onclick: () => randomScope() }, '\uD83C\uDFB2 Random');
  async function randomScope() {
    // Pick 1 specialty, ~40% of the time a 2nd to combine. Seed a short prompt and generate.
    const pool = [...DOMAINS];
    const pick = () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    const a = pick(); const two = Math.random() < 0.4;
    state.specialties = [{ code: a[0], label: a[1] }, ...(two ? [(() => { const b = pick(); return { code: b[0], label: b[1] }; })()] : [])];
    drawSpecChips();
    if (!seedI.value.trim()) { const s = state.specialties.map(x => x.label).join(' and '); seedI.value = state.seed = `What is an important open research question in ${s}${state.country ? ' for ' + state.country.name : ''}?`; seedI.dispatchEvent(new Event('input')); }
    toast('Random scope: ' + state.specialties.map(s => s.label).join(' + '));
    await generate();
  }
  const scopeBox = h('div', { class: 'rb-scope' },
    h('div', { class: 'rb-scope-h' }, icon('filter', 13), ' Scope ', h('span', { class: 'meta' }, 'optional \u2014 focus the questions on a specialty (combine two), and on a country\u2019s real conditions')),
    h('div', { class: 'rb-scope-row' },
      h('label', { class: 'rb-scope-f' }, h('span', {}, 'Specialty'), specSel),
      h('label', { class: 'rb-scope-f' }, h('span', {}, 'Country of implementation'), countrySel),
      randomBtn),
    specChips, countryFacts);

  // ---------- variations ----------
  const varBox = h('div', { class: 'rb-vars' });
  const studiesPayload = () => state.studies.map(s => ({ title: s.title, finding: s.finding, authors: s.authors, year: s.year, role: s.role }));
  const scopePayload = () => ({ specialties: state.specialties.map(s => s.label), country: state.country ? { name: state.country.name, facts: state.country.facts } : null });
  async function generate() {
    state.seed = seedI.value.trim();
    if (state.seed.length < 8) { toast('Write the idea or question first'); return; }
    if (!online()) { toast('The research builder needs Evidara AI (sign in).'); return; }
    genBtn.disabled = true; const old = genBtn.textContent; genBtn.replaceChildren(h('span', { class: 'spinner' }), ' Thinking\u2026');
    varBox.replaceChildren(h('div', { class: 'rb-loading' }, h('span', { class: 'spinner' }), ' Suggesting questions from limitations, gaps, support needs and angles\u2026'));
    try {
      const r = await api('/builder/variations', { method: 'POST', body: { seed: state.seed, studies: studiesPayload(), count: Number(countSel.value), ...scopePayload() } });
      state.variations = (r.variations || []).map((v, i) => ({ ...v, _id: 'v' + i }));
      drawVariations();
    } catch (e) { varBox.replaceChildren(h('div', { class: 'empty' }, (e.message || 'Could not generate') + ' ', h('button', { class: 'btn small', type: 'button', onclick: generate }, 'Try again'))); }
    finally { genBtn.disabled = false; genBtn.textContent = old; genBtn.prepend(icon('studio', 16), ' '); }
  }
  genBtn.onclick = generate;

  function drawVariations() {
    if (!state.variations.length) { varBox.replaceChildren(); return; }
    const newSet = h('button', { class: 'btn small ghost', type: 'button', title: 'Suggest a fresh set of questions', onclick: generate }, '\u21BB New set');
    varBox.replaceChildren(h('div', { class: 'rb-vars-head' }, h('b', {}, state.variations.length + ' suggested questions'),
      h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap' }, newSet, h('span', { class: 'rb-lab' }, icon('info', 12), ' ', LABEL))),
      ...state.variations.map(v => variationCard(v)));
    drawPlanIdle();
    persist();
  }
  function variationCard(v) {
    // `once`: the question can be refreshed a single time (owner request); the "comes from" line is unlimited.
    const field = (key, cls, once) => {
      const txt = h('div', { class: 'rb-field-t ' + cls }, v[key] || '\u2014');
      const regen = h('button', { class: 'rb-regen', type: 'button', title: once ? 'Refresh this question once' : 'Regenerate', 'aria-label': 'Regenerate', onclick: async () => {
        if (regen.dataset.used) return;
        regen.disabled = true; regen.textContent = '\u2026';
        try {
          const r = await api('/builder/section', { method: 'POST', body: { seed: state.seed, studies: studiesPayload(), lens: v.lens, question: v.question, section: key, ...scopePayload() } });
          v[key] = r.text; txt.textContent = r.text;
          if (once) { regen.dataset.used = '1'; regen.classList.add('rb-regen-used'); regen.title = 'Already refreshed once'; regen.textContent = '\u21BB'; return; } // stays disabled
        } catch (e) { toast(e.message || 'Could not regenerate'); }
        regen.disabled = false; regen.textContent = '\u21BB';
      } }, '\u21BB');
      txt.contentEditable = 'true'; txt.spellcheck = false; txt.setAttribute('role', 'textbox'); txt.setAttribute('aria-label', key === 'question' ? 'Suggested question (editable)' : 'Where it comes from (editable)');
      txt.addEventListener('blur', () => { v[key] = txt.textContent.trim(); persist(); });
      return { txt, regen };
    };
    const qf = field('question', 'rb-q', true); const wf = field('why', 'rb-wline', false);
    return h('article', { class: 'rb-var' },
      h('div', { class: 'rb-var-top' }, h('span', { class: 'rb-lens rb-lens-' + lensKey(v.lens) }, lensLabel(v.lens)),
        h('div', { class: 'row', style: 'gap:6px' }, qf.regen,
          h('button', { class: 'rb-mini', type: 'button', title: 'Turn this question into a study plan', onclick: () => buildPlan(v) }, 'Make a plan \u2192'))),
      qf.txt,
      h('div', { class: 'rb-why-row' }, h('span', { class: 'rb-why-l' }, 'comes from'), wf.txt, wf.regen));
  }

  // Keep the working session on this device (nothing is sent anywhere). Empty sessions are not stored, so an
  // untouched visit never overwrites a real one.
  function persist() {
    let seed = state.seed || ''; try { seed = seedI.value || seed; } catch { /* first draw runs before the box exists */ } seed = seed.trim();
    if (!seed && !state.studies.length) return;
    if (!state.variations.length && !state.studies.length && !state.picos) return;
    const L = { seed, title: state.title, div: state.div, at: Date.now(),
      studies: state.studies.map(({ _id, ...s }) => s), variations: state.variations.map(({ _id, ...v }) => v),
      chosenIdx: state.chosen ? state.variations.indexOf(state.chosen) : -1, picos: state.picos, specialties: state.specialties,
      country: state.country ? { code: state.country.code, name: state.country.name, facts: state.country.facts || '' } : null };
    try { localStorage.setItem(LAST_KEY, JSON.stringify(L)); } catch { /* storage full: the session simply isn't kept */ }
  }

  // ---------- PICOS plan ----------
  const planBox = h('div', { class: 'rb-plan' });
  // Idle state for section 4 so it never looks empty/broken: if no plan is built yet, let the user pick
  // one of the suggested questions right here (as well as via each card's "Make a plan").
  function drawPlanIdle() {
    if (state.chosen && state.picos) { drawPlan(); return; }
    if (!state.variations.length) { planBox.replaceChildren(h('p', { class: 'meta' }, 'Suggest some questions in step 2 first, then pick one here to turn it into a PICOS study plan.')); return; }
    planBox.replaceChildren(
      h('p', { class: 'rb-note' }, icon('info', 12), ' Pick a question to draft a PICOS plan (population, intervention, comparison, outcome, design, timeframe, measures) with your supporting & gap studies \u2014 then export to Word, Markdown or JSON.'),
      h('div', { class: 'rb-planpick' }, ...state.variations.map(v => h('button', { class: 'rb-pickq', type: 'button', onclick: () => buildPlan(v) },
        h('span', { class: 'rb-lens rb-lens-' + lensKey(v.lens) }, lensLabel(v.lens)),
        h('span', { class: 'rb-pickq-t' }, v.question || 'Question'),
        h('span', { class: 'rb-pickq-go' }, 'Make a plan \u2192')))));
  }
  async function buildPlan(v) {
    state.chosen = v;
    const det = planBox.closest('details'); if (det) det.open = true;
    planBox.replaceChildren(h('div', { class: 'rb-loading' }, h('span', { class: 'spinner' }), ' Drafting a PICOS study plan\u2026'));
    planBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const r = await api('/builder/picos', { method: 'POST', body: { seed: state.seed, question: v.question, type: v.lens, studies: studiesPayload(), ...scopePayload() } });
      state.picos = r.picos; drawPlan();
    } catch (e) { planBox.replaceChildren(h('div', { class: 'empty' }, (e.message || 'Could not draft the plan') + ' ', h('button', { class: 'btn small', type: 'button', onclick: () => buildPlan(v) }, 'Try again'))); }
  }
  const PICOS = [['population', 'Population / participants'], ['intervention', 'Intervention or exposure'], ['comparison', 'Comparison / control'], ['outcome', 'Primary outcome(s)'], ['design', 'Study design & method'], ['timeframe', 'Timeframe / follow-up'], ['measures', 'Outcome measures'], ['rationale', 'Rationale']];
  function drawPlan() {
    const v = state.chosen, pc = state.picos; if (!v || !pc) { planBox.replaceChildren(); return; }
    const support = state.studies.filter(s => s.role === 'support');
    const gaps = state.studies.filter(s => s.role === 'gap');
    const fields = PICOS.map(([k, l]) => { const ta = h('textarea', { class: 'rb-pf', rows: 2 }, pc[k] || ''); ta.addEventListener('blur', () => { pc[k] = ta.value.trim(); persist(); }); return h('label', { class: 'rb-f' }, h('span', {}, l), ta); });
    persist();
    planBox.replaceChildren(h('div', { class: 'rb-plan-card' },
      h('div', { class: 'rb-plan-head' }, h('div', {}, h('span', { class: 'rb-lens rb-lens-' + lensKey(v.lens) }, lensLabel(v.lens)), h('h3', {}, v.question || 'Study plan')),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          h('button', { class: 'btn small', type: 'button', onclick: exportDocx }, 'Word'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: exportMd }, 'Markdown'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: exportJson }, 'JSON'))),
      h('div', { class: 'rb-plan-grid' }, ...fields),
      h('div', { class: 'rb-plan-ev' },
        h('div', { class: 'rb-plan-col' }, h('div', { class: 'rb-plan-l rb-l-support' }, 'Supporting studies (' + support.length + ')'),
          support.length ? h('ul', {}, ...support.map(s => h('li', {}, studyLink(s), s.finding ? h('p', { class: 'rb-study-f' }, '\u201c' + s.finding + '\u201d') : null))) : h('p', { class: 'meta' }, 'Tag studies above as \u201cSupports\u201d to list them here.')),
        h('div', { class: 'rb-plan-col' }, h('div', { class: 'rb-plan-l rb-l-gap' }, 'Gaps & limitations (' + gaps.length + ')'),
          gaps.length ? h('ul', {}, ...gaps.map(s => h('li', {}, studyLink(s), s.finding ? h('p', { class: 'rb-study-f' }, '\u201c' + s.finding + '\u201d') : null))) : h('p', { class: 'meta' }, 'Tag studies above as \u201cShows a gap\u201d to list them here.'))),
      h('p', { class: 'rb-lab' }, icon('info', 12), ' ', 'Evidara research proposal \u2014 an AI-drafted scaffold, not peer-reviewed. Verify every design choice and claim before use.')));
  }

  // ---------- exports ----------
  const planBlocks = () => {
    const v = state.chosen, pc = state.picos || {};
    const support = state.studies.filter(s => s.role === 'support'), gaps = state.studies.filter(s => s.role === 'gap');
    const bl = [{ t: 'h1', text: v.question || 'Research proposal' }, { t: 'p', text: 'Lens: ' + lensLabel(v.lens) }];
    if (v.why) bl.push({ t: 'p', text: 'Comes from: ' + v.why });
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
    let md = `# ${v.question || 'Research proposal'}\n\n**Lens:** ${lensLabel(v.lens)}\n${v.why ? '**Comes from:** ' + v.why + '\n' : ''}\n## PICOS plan\n`;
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
  const seededNote = seedData ? h('p', { class: 'rb-seeded' }, icon('info', 13), ' Seeded from the brief \u201c', h('b', {}, state.title || 'Idea'), '\u201d \u2014 edit the question, then generate.') : null;
  const last = seedData ? null : readLast();
  const restoreNote = last ? h('p', { class: 'rb-seeded rb-restore' }, icon('info', 13), ' Your last session on this device: \u201c', h('b', {}, String(last.seed).slice(0, 90) + (String(last.seed).length > 90 ? '\u2026' : '')), '\u201d',
    ` (${plural((last.variations || []).length, 'question')}${last.picos ? ', a plan' : ''}, ${plural((last.studies || []).length, 'study', 'studies')}) `,
    h('button', { class: 'btn small', type: 'button', onclick: () => restore(last) }, 'Restore'), ' ',
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => { try { localStorage.removeItem(LAST_KEY); } catch {} restoreNote.remove(); } }, 'Discard')) : null;
  function restore(L) {
    Object.assign(state, { seed: String(L.seed || ''), title: L.title || '', div: L.div || '',
      studies: (Array.isArray(L.studies) ? L.studies : []).map((s, i) => ({ ...s, _id: 'p' + Date.now() + i })),
      variations: (Array.isArray(L.variations) ? L.variations : []).map((v, i) => ({ ...v, _id: 'v' + i })),
      specialties: Array.isArray(L.specialties) ? L.specialties.slice(0, 2) : [], country: L.country || null, picos: L.picos || null, chosen: null });
    if (Number.isInteger(L.chosenIdx) && state.variations[L.chosenIdx]) state.chosen = state.variations[L.chosenIdx];
    seedI.value = state.seed; drawSpecChips(); drawStudies(); drawVariations(); drawPlanIdle();
    if (state.country) { if (countrySel.querySelector(`option[value="${CSS.escape(state.country.code || '')}"]`)) countrySel.value = state.country.code; countryFacts.replaceChildren(h('span', { class: 'meta' }, 'Scoped to ', h('b', {}, state.country.name), ' (restored).')); }
    restoreNote?.remove(); toast('Last session restored');
  }
  view.replaceChildren(h('div', { class: 'section rb-wrap' },
    h('div', { class: 'rb-head' },
      h('div', { class: 'kicker' }, 'Research tools'),
      h('h1', {}, 'Idea builder'),
      h('p', { class: 'rb-sub' }, 'Push a question and it suggests sharper, answerable research questions \u2014 each from a different angle: a limitation, an evidence gap, a point that needs supporting evidence, a different viewpoint, a new method, population or mechanism, and more. Edit or regenerate any one.'),
      h('p', { class: 'rb-disclaimer' }, icon('info', 13), ' ', LABEL)),
    seededNote, restoreNote,
    h('div', { class: 'rb-seedbox' },
      h('div', { class: 'rb-seg-h' }, h('b', {}, '1 \u00b7 Your question'), h('span', { class: 'meta' }, 'push the idea here')),
      seedI,
      scopeBox,
      h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap' }, genBtn, countSel)),
    h('div', { class: 'rb-seg' }, h('div', { class: 'rb-seg-h' }, h('b', {}, '2 \u00b7 Suggested questions'), h('span', { class: 'meta' }, 'from limitations, gaps, support needs & angles \u00b7 edit or \u21BB regenerate')), varBox),
    h('details', { class: 'rb-seg rb-optional' },
      h('summary', {}, h('b', {}, '3 \u00b7 Supporting & gap studies'), h('span', { class: 'meta' }, ' optional \u2014 real evidence behind the questions')),
      h('p', { class: 'rb-note' }, icon('info', 12), ' Auto-pull real studies and tag them supporting vs gap (AI-suggested, editable), or add your own. They sharpen the questions and feed the plan.'),
      h('div', { class: 'rb-pullrow' }, pullBtn, h('button', { class: 'btn small ghost', type: 'button', onclick: addStudy }, '+ Add a study'), pullStatus),
      studyBox),
    h('details', { class: 'rb-seg rb-optional' },
      h('summary', {}, h('b', {}, '4 \u00b7 Turn a question into a study plan'), h('span', { class: 'meta' }, ' optional \u2014 PICOS + export')),
      planBox)));

  drawPlanIdle();
  seedI.addEventListener('change', () => { state.seed = seedI.value.trim(); persist(); });
  const flush = () => persist(true);
  addEventListener('pagehide', flush); addEventListener('hashchange', () => { flush(); removeEventListener('pagehide', flush); }, { once: true });
  if (!apiBase()) varBox.replaceChildren(h('div', { class: 'empty' }, 'The research builder needs the Evidara backend, which isn\u2019t connected in this local/offline view.'));

  // Seeded from an Idea: auto-pull supporting & gap studies once per seed (so it feels automatic),
  // guarded by a session flag so navigating in and out doesn't repeatedly spend the free AI budget.
  if (seedData && state.seed && online()) {
    const flag = 'evd:pulled:' + (slug || 'idea');
    if (!sessionStorage.getItem(flag)) { sessionStorage.setItem(flag, '1'); autoPull(false); }
  }
}

// tiny modal (self-contained so builder doesn't depend on profiledash)
function sheet(title, ...content) {
  const close = () => { m.classList.add('out'); setTimeout(() => m.remove(), 200); removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const back = document.activeElement;
  const m = h('div', { class: 'savepop', onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'savepop-card glass', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: 'width:min(520px,94vw);display:grid;gap:10px' },
      h('div', { class: 'rhead' }, h('b', {}, title), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: close }, '\u2715')), ...content));
  addEventListener('keydown', esc); document.body.append(m);
  const close0 = close;
  return () => { close0(); try { back?.focus?.(); } catch {} };
}
