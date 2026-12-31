// Records lab — topic dossier. Give a topic; Evidara searches its own posts, the literature databases and ClinicalTrials.gov,
// turns every study and trial into a record (vectors + tags, same pipeline as member records), then writes a cited dossier
// section by section: overview and classification, timeline, what has been done, what is ongoing and planned, views and
// debates, gaps, what Evidara members say, and key takeaways. Charts, tables and diagrams come straight from the counts
// (no AI), the prose from the records only. Everything is found automatically and labelled so: nothing here is appraised.
import { h, toast, download } from './util.js';

const SOURCES = ['epmc', 'pubmed', 'openalex', 'oaall', 'reviews', 'preprints'];
export const SECTIONS = [
  ['takeaways', 'Key takeaways'], ['overview', 'Overview and classification'], ['history', 'Research timeline: past to present'],
  ['evidence', 'What has been done'], ['ongoing', 'What is ongoing and planned'], ['views', 'Views, debates and consensus'],
  ['gaps', 'Gaps and future directions'], ['evidara', 'On Evidara'],
];
const BUILD_ORDER = ['overview', 'history', 'evidence', 'ongoing', 'views', 'gaps', 'evidara', 'takeaways'];
const ONGOING = /recruiting|active|enrolling|not yet/i;
const isSR = d => /Systematic review/.test(d), isRCT = d => /Randomised trial/.test(d), isRev = d => /Review|Guideline|Editorial/.test(d), isProt = d => /Protocol/.test(d);
const terms = t => String(t).toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g)?.filter(w => !/^(the|and|for|with|from|into|that|this|what|how|are|was|were|its|their|effect|effects)$/.test(w)) || [];
const strip = t => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// ---- 1. gather -------------------------------------------------------------------------------------------------------
async function gather(topic, step) {
  const want = terms(topic);
  const [posts, studies, trials] = await Promise.all([
    (async () => { step('evidara', 'run'); try { const F = await import('./feed.js'); const all = await F.loadPosts();
      const hit = all.filter(p => { const t = `${p.title} ${p.dek || ''} ${p.summary || ''} ${p.abstract || ''} ${strip(p.body || p.html || '').slice(0, 3000)}`.toLowerCase(); const n = want.filter(w => t.includes(w)).length; return want.length && n >= Math.ceil(want.length * 0.6); }).slice(0, 30);
      step('evidara', 'done', `${hit.length} Evidara post${hit.length === 1 ? '' : 's'}`); return hit; } catch (e) { step('evidara', 'fail', e.message); return []; } })(),
    (async () => { step('lit', 'run'); const A = await import('./api.js'); const seen = {};
      try { const r = await A.searchAll(topic, { sources: SOURCES, want: 120, onSource: (id, n, err) => { seen[id] = err ? 'failed' : n; step('lit', 'run', Object.entries(seen).map(([k, v]) => `${k} ${v}`).join(' · ')); } });
        step('lit', 'done', `${r.length} unique studies after merging duplicates`); return r; } catch (e) { step('lit', 'fail', e.message); return []; } })(),
    (async () => { step('trials', 'run'); const A = await import('./api.js');
      try { const r = await A.searchTrials(topic, { pageSize: 80 }); step('trials', 'done', `${r.items.length} registered trials (of ${r.total})`); return r.items; } catch (e) { step('trials', 'fail', e.message); return []; } })(),
  ]);
  return { posts, studies, trials };
}

// ---- 2. choose and shape records -------------------------------------------------------------------------------------
function shape({ posts, studies, trials }) {
  const ranked = studies.filter(s => !s.retracted).sort((a, b) => (b.score || 0) - (a.score || 0));
  const keep = ranked.slice(0, 170);
  const early = [...ranked].filter(s => /^\d{4}$/.test(s.year)).sort((a, b) => a.year.localeCompare(b.year)).slice(0, 15);
  for (const e of early) if (!keep.includes(e)) keep.push(e);
  const recs = [];
  for (const s of keep) recs.push({ ref: { kind: 'study', title: s.title, year: s.year, design: s.design, journal: s.journal, url: s.url || (s.doi ? 'https://doi.org/' + s.doi : s.pmid ? 'https://pubmed.ncbi.nlm.nih.gov/' + s.pmid + '/' : '') },
    rec: { title: s.title, year: s.year || 'not stated', kind: 'published study', design: s.design, journal: s.journal, databases: (s.dbs || []).join(', '), abstract: strip(s.abstract).slice(0, 1400) || 'no abstract available', url: s.url || (s.doi ? 'https://doi.org/' + s.doi : '') } });
  for (const t of trials.slice(0, 80)) recs.push({ ref: { kind: 'trial', title: t.title, year: (t.start || '').slice(0, 4), design: 'Trial registration', status: t.status, phase: t.phase, id: t.id, url: t.id ? 'https://clinicaltrials.gov/study/' + t.id : '' },
    rec: { title: t.title, kind: 'registered trial', trial_id: t.id, status: t.status || 'not stated', phase: t.phase || 'not stated', study_type: t.type, start: t.start || 'not stated', enrolment: t.enrolment ?? 'not stated', sponsor: t.sponsor, conditions: t.conditions.join(', '), interventions: t.interventions.join(', '), countries: t.countries.slice(0, 8).join(', '), summary: strip(t.summary).slice(0, 1000), url: t.id ? 'https://clinicaltrials.gov/study/' + t.id : '' } });
  for (const p of posts) recs.push({ ref: { kind: 'evidara', title: p.title, year: String(p.publishedAt || p.date || '').slice(0, 4), design: 'Evidara post', url: p.id ? '#post/' + p.id : '' },
    rec: { title: p.title, kind: 'Evidara community post', track: p.track || '', summary: strip(p.dek || p.summary || p.abstract || p.body || p.html || '').slice(0, 1400), url: p.id ? '#post/' + p.id : '' } });
  return recs;
}

// ---- 3. counts for charts and tables (no AI) ---------------------------------------------------------------------------
const tally = (arr, f) => { const m = {}; for (const x of arr) for (const k of [].concat(f(x) || [])) if (k) m[k] = (m[k] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]); };
function statsOf(refs, raw) {
  const studies = refs.filter(r => r.kind === 'study'), trials = refs.filter(r => r.kind === 'trial');
  const years = tally(studies.filter(s => /^\d{4}$/.test(s.year)), s => s.year).sort((a, b) => a[0].localeCompare(b[0]));
  const decades = tally(studies.filter(s => /^\d{4}$/.test(s.year)), s => s.year.slice(0, 3) + '0s').sort((a, b) => a[0].localeCompare(b[0]));
  return {
    counts: { studies: studies.length, trials: trials.length, evidara: refs.filter(r => r.kind === 'evidara').length, found: raw.studies.length, trialsFound: raw.trials.length },
    years, decades, designs: tally(studies, s => s.design), status: tally(trials, t => t.status || 'not stated'), phases: tally(trials, t => t.phase || 'not stated'),
    countries: tally(raw.trials, t => t.countries).slice(0, 12), journals: tally(raw.studies, s => s.journal).slice(0, 10), dbs: tally(raw.studies, s => s.dbs).slice(0, 10),
    firstYear: years[0]?.[0] || '', lastYear: years[years.length - 1]?.[0] || '',
    refs: Object.fromEntries(Object.entries(refs.idx).map(([n, r]) => [n, r])),
  };
}

// ---- 4. which records each section reads ------------------------------------------------------------------------------
function picks(refs) {
  const all = Object.entries(refs).map(([n, r]) => ({ n: Number(n), ...r }));
  const st = all.filter(r => r.kind === 'study'), tr = all.filter(r => r.kind === 'trial'), ev = all.filter(r => r.kind === 'evidara');
  const newest = a => [...a].sort((x, y) => String(y.year).localeCompare(String(x.year)));
  const take = (a, k) => a.slice(0, k).map(r => r.n);
  const dated = [...st].filter(r => /^\d{4}$/.test(r.year)).sort((a, b) => a.year.localeCompare(b.year));
  const spread = []; if (dated.length) { spread.push(...dated.slice(0, 8)); const rest = dated.slice(8); for (let i = 0; i < 14 && rest.length; i++) spread.push(rest[Math.floor(i * rest.length / 14)]); }
  const uniq = a => [...new Set(a)].slice(0, 24);
  return {
    overview: uniq([...take(newest(st.filter(r => isSR(r.design) || isRev(r.design))), 14), ...take(st, 8)]),
    history: uniq(spread.map(r => r.n)),
    evidence: uniq([...take(newest(st.filter(r => isSR(r.design))), 8), ...take(newest(st.filter(r => isRCT(r.design))), 12), ...take(st.filter(r => /Cohort/.test(r.design)), 4)]),
    ongoing: uniq([...take(tr.filter(r => ONGOING.test(r.status)), 20), ...take(st.filter(r => isProt(r.design)), 4), ...take(tr, 6)]),
    views: uniq([...take(newest(st.filter(r => /Guideline|Editorial/.test(r.design))), 8), ...take(newest(st.filter(r => isRev(r.design) || isSR(r.design))), 14)]),
    gaps: uniq([...take(st.filter(r => isProt(r.design)), 6), ...take(tr.filter(r => /not yet/i.test(r.status)), 6), ...take(newest(st), 10), ...take(newest(st.filter(r => isSR(r.design))), 4)]),
    evidara: uniq(take(ev, 20)),
    takeaways: uniq([...take(newest(st.filter(r => isSR(r.design))), 8), ...take(newest(st.filter(r => isRCT(r.design))), 6), ...take(st.filter(r => /Guideline/.test(r.design)), 4), ...take(tr.filter(r => ONGOING.test(r.status)), 4)]),
  };
}

// ---- the build ---------------------------------------------------------------------------------------------------------
export async function buildTopic({ topic, engine, onStep, onSet }) {
  const { api } = await import('./backend.js');
  const step = (k, state, note = '') => onStep(k, state, note);
  const raw = await gather(topic, step);
  const recs = shape(raw);
  if (recs.length < 3) throw new Error('Too little was found for this topic. Try broader or different words (for example the condition name rather than a full question).');
  step('import', 'run', `${recs.length} records to index`);
  const set = await api('/records/sets', { method: 'POST', body: { name: topic.slice(0, 120), kind: 'topic', topic } }); onSet?.(set);
  const idx = {}; let total = 0, skipped = 0;
  for (let i = 0; i < recs.length; i += 60) {
    const chunk = recs.slice(i, i + 60);
    const r = await api(`/records/sets/${set.id}/items`, { method: 'POST', body: { raw: JSON.stringify(chunk.map(c => c.rec)), format: 'json' } });
    const sk = new Set(r.skipped); chunk.forEach((c, j) => { if (sk.has(j + 1)) { skipped++; return; } idx[++total] = c.ref; });
    step('import', 'run', `${total} of ${recs.length} indexed`);
  }
  step('import', 'done', `${total} records indexed for meaning search${skipped ? `; ${skipped} skipped by the identifier screen` : ''}`);
  const refs = Object.assign(Object.values(idx), { idx });
  const stats = statsOf(refs, raw); stats.topic = topic; stats.engine = engine;
  await api(`/records/sets/${set.id}/meta`, { method: 'PUT', body: { stats } });
  const pk = picks(idx);
  for (const sec of BUILD_ORDER) {
    const label = SECTIONS.find(s => s[0] === sec)[1];
    if (sec === 'evidara' && !pk.evidara.length) { step('s:' + sec, 'done', 'No Evidara posts on this topic yet'); continue; }
    step('s:' + sec, 'run', label);
    try { await api(`/records/sets/${set.id}/notes`, { method: 'POST', body: { section: sec, engine, pick: pk[sec] } }); step('s:' + sec, 'done', label); }
    catch (e) { step('s:' + sec, 'fail', `${label}: ${e.message}`); if (/429|limit|budget/i.test(e.message)) break; }
  }
  return set;
}
export async function rebuildSection(setId, sec, engine, stats) {
  const { api } = await import('./backend.js');
  return api(`/records/sets/${setId}/notes`, { method: 'POST', body: { section: sec, engine, pick: picks(stats.refs || {})[sec] || [] } });
}

// ---- the dossier view ----------------------------------------------------------------------------------------------------
const svgBox = svg => { const d = h('div', { class: 'tl-svg' }); d.innerHTML = svg; return d; };
export async function renderDossier(meta, { setId, engine, renderWithTables, onRebuilt }) {
  const C = await import('./charts.js');
  const S = meta.stats || {}, notes = meta.notes || {}, refs = S.refs || {}, n = S.counts || {};
  const wrap = h('div', { class: 'tl-dossier' });
  const pair = (rows, k = 10) => ({ cats: rows.slice(0, k).map(r => r[0]), values: rows.slice(0, k).map(r => r[1]) });
  const chart = (title, type, rows, k) => { if (!rows?.length) return null; const p = pair(rows, k); return h('div', { class: 'card tl-chart' }, svgBox(C.chartSVG({ title, type, cats: p.cats, series: [{ name: title, values: p.values }] }, { width: 640, height: 360 }))); };

  wrap.append(h('div', { class: 'card tl-head' },
    h('p', { class: 'meta' }, 'Topic dossier'), h('h2', {}, meta.topic),
    h('div', { class: 'tl-kpis' }, ...[[n.studies, 'studies read'], [n.trials, 'registered trials'], [n.evidara, 'Evidara posts'], [S.firstYear && S.lastYear ? `${S.firstYear}–${S.lastYear}` : '—', 'years covered']].map(([v, l]) => h('div', { class: 'tl-kpi' }, h('b', {}, String(v ?? 0)), h('span', {}, l)))),
    h('p', { class: 'meta' }, `Built automatically from database searches (Europe PMC, PubMed, OpenAlex, reviews, preprints, ClinicalTrials.gov, Evidara) on ${new Date(meta.statsAt || meta.at).toLocaleString()}. ${n.found || 0} unique studies and ${n.trialsFound || 0} trials were found; the most relevant were read. Records were not appraised or graded: check each citation before relying on it.`),
    h('nav', { class: 'tl-toc' }, ...SECTIONS.filter(([k]) => notes[k]).map(([k, l]) => h('a', { href: '#', onclick: e => { e.preventDefault(); wrap.querySelector('#tl-' + k)?.scrollIntoView({ behavior: 'smooth' }); } }, l)),
      h('a', { href: '#', onclick: e => { e.preventDefault(); wrap.querySelector('#tl-charts')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Charts and diagrams'),
      h('a', { href: '#', onclick: e => { e.preventDefault(); wrap.querySelector('#tl-tables')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Study and trial tables')),
    h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`${meta.topic.replace(/[^\w]+/g, '-').slice(0, 60)}-evidara-dossier.md`, toMarkdown(meta), 'text/markdown') }, 'Download notes (Markdown)'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => window.print() }, 'Print / save as PDF'))));

  // Sections
  const refList = (recs, id) => h('details', { class: 'tl-src' }, h('summary', {}, `Records this section read (${recs.length})`),
    h('ol', {}, ...recs.map((rn, i) => { const r = refs[rn] || {}; return h('li', { id: `${id}-r${i + 1}` }, r.url ? h('a', { href: r.url, target: r.url.startsWith('#') ? null : '_blank', rel: 'noopener noreferrer' }, r.title || `Record #${rn}`) : (r.title || `Record #${rn}`),
      h('span', { class: 'meta' }, ` · ${[r.year, r.kind === 'trial' ? `${r.id || 'trial'} (${r.status || 'status not stated'})` : r.design].filter(Boolean).join(' · ')}`)); })));
  for (const [k, label] of SECTIONS) {
    const s = notes[k]; if (!s) continue;
    const recs = s.recs || [], id = 'tl-' + k;
    const fake = recs.map(rn => ({ n: rn, text: refs[rn]?.title || '' }));
    const src = refList(recs, id);
    const body = await renderWithTables(s.answer, fake, i => { src.open = true; const li = src.querySelector(`#${id}-r${i}`); if (li) { li.scrollIntoView({ behavior: 'smooth', block: 'center' }); li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1400); } });
    const again = h('button', { class: 'linkbtn', type: 'button', onclick: async () => { again.disabled = true; again.textContent = 'Rewriting…'; try { await rebuildSection(setId, k, engine, S); onRebuilt(); } catch (e) { toast(e.message); again.disabled = false; again.textContent = 'Rewrite this section'; } } }, 'Rewrite this section');
    wrap.append(h('section', { class: 'card tl-sec', id }, h('h2', {}, label), body, src, h('p', { class: 'meta' }, `${s.engine || 'Evidara AI'} · ${new Date(s.at).toLocaleString()} · `, again)));
    if (k === 'takeaways') wrap.append(chartsBlock());
  }
  if (!notes.takeaways) wrap.append(chartsBlock());

  function chartsBlock() {
    const decadeSteps = (S.decades || []).map(([d, c]) => `${d}: ${c} stud${c === 1 ? 'y' : 'ies'}`);
    const groups = { 'Reviews & guidelines': 0, 'Trials (RCTs)': 0, 'Observational': 0, 'Other designs': 0 };
    for (const [d, c] of S.designs || []) groups[isSR(d) || isRev(d) ? 'Reviews & guidelines' : isRCT(d) ? 'Trials (RCTs)' : /Cohort|Case|Cross|Observational/.test(d) ? 'Observational' : 'Other designs'] += c;
    const ongoing = (S.status || []).filter(([s]) => ONGOING.test(s)).reduce((a, [, c]) => a + c, 0);
    return h('div', { id: 'tl-charts' }, h('h2', { class: 'tl-h' }, 'Charts and diagrams'),
      h('div', { class: 'tl-grid' },
        chart('Studies per year', 'column', S.years, 40), chart('Study designs', 'bar', S.designs, 10), chart('Registered trials by status', 'doughnut', S.status, 8),
        chart('Trial phases', 'column', S.phases, 8), chart('Countries in registered trials', 'bar', S.countries, 10), chart('Where the studies were found', 'bar', S.dbs, 8)),
      h('div', { class: 'tl-grid' },
        decadeSteps.length ? h('div', { class: 'card tl-chart' }, svgBox(C.diagramSVG({ kind: 'process', title: 'Research timeline by decade', items: decadeSteps }, { width: 640 }))) : null,
        h('div', { class: 'card tl-chart' }, svgBox(C.diagramSVG({ kind: 'hierarchy', title: 'Evidence map', items: [{ text: meta.topic.slice(0, 60), level: 0 }, ...Object.entries(groups).filter(([, c]) => c).map(([g, c]) => ({ text: `${g}: ${c}`, level: 1 })), { text: `Registered trials: ${n.trials || 0} (${ongoing} ongoing or planned)`, level: 1 }, n.evidara ? { text: `Evidara posts: ${n.evidara}`, level: 1 } : null].filter(Boolean) }, { width: 640 })))));
  }

  // Tables
  const all = Object.entries(refs).map(([k, r]) => ({ n: Number(k), ...r }));
  const studies = all.filter(r => r.kind === 'study').sort((a, b) => String(b.year).localeCompare(String(a.year)));
  const trials = all.filter(r => r.kind === 'trial');
  const table = (head, rows) => { const t = h('table', { class: 'rl-table' }); t.append(h('thead', {}, h('tr', {}, ...head.map(x => h('th', {}, x)))), h('tbody', {}, ...rows)); return h('div', { class: 'rl-tablewrap' }, t); };
  const link = r => r.url ? h('a', { href: r.url, target: r.url.startsWith('#') ? null : '_blank', rel: 'noopener noreferrer' }, r.title) : r.title;
  const designFilter = h('select', { 'aria-label': 'Filter studies by design' }, h('option', { value: '' }, 'All designs'), ...(S.designs || []).map(([d, c]) => h('option', { value: d }, `${d} (${c})`)));
  const stBox = h('div');
  const drawSt = () => stBox.replaceChildren(table(['Year', 'Study', 'Design', 'Journal'], studies.filter(r => !designFilter.value || r.design === designFilter.value).slice(0, 200).map(r => h('tr', {}, h('td', {}, r.year || '—'), h('td', {}, link(r)), h('td', {}, r.design || ''), h('td', {}, r.journal || '')))));
  designFilter.onchange = drawSt; drawSt();
  wrap.append(h('div', { id: 'tl-tables' }, h('h2', { class: 'tl-h' }, 'Study and trial tables'),
    h('details', { class: 'card', open: true }, h('summary', {}, h('b', {}, `Studies read (${studies.length})`)), h('div', { class: 'row' }, designFilter), stBox),
    trials.length ? h('details', { class: 'card' }, h('summary', {}, h('b', {}, `Registered trials (${trials.length})`)),
      table(['Trial', 'Title', 'Status', 'Phase', 'Start'], trials.map(r => h('tr', { class: ONGOING.test(r.status || '') ? 'tl-live' : '' }, h('td', {}, r.id || ''), h('td', {}, link(r)), h('td', {}, r.status || ''), h('td', {}, r.phase || ''), h('td', {}, r.year || ''))))) : null));
  return wrap;
}

export function toMarkdown(meta) {
  const S = meta.stats || {}, refs = S.refs || {}, notes = meta.notes || {};
  const out = [`# ${meta.topic}`, '', `Evidara topic dossier, built ${new Date(meta.statsAt || meta.at).toISOString().slice(0, 10)}. Found automatically by database searches; not appraised or graded.`, ''];
  for (const [k, label] of SECTIONS) {
    const s = notes[k]; if (!s) continue;
    out.push(`## ${label}`, '', s.answer, '', '**Records cited in this section**', '');
    (s.recs || []).forEach((rn, i) => { const r = refs[rn] || {}; out.push(`${i + 1}. ${r.title || 'Record #' + rn}${r.year ? ` (${r.year})` : ''}${r.design ? `. ${r.design}` : ''}${r.url && !r.url.startsWith('#') ? `. ${r.url}` : ''}`); });
    out.push('');
  }
  return out.join('\n');
}
