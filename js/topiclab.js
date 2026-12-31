// Records lab — topic dossier. Give a topic; Evidara searches its own posts, the literature databases and ClinicalTrials.gov,
// turns every study and trial into a record (vectors + tags, same pipeline as member records), then writes a cited dossier
// section by section: overview and classification, timeline, what has been done, what is ongoing and planned, views and
// debates, gaps, what Evidara members say, and key takeaways. Charts, tables and diagrams come straight from the counts
// (no AI), the prose from the records only. Everything is found automatically and labelled so: nothing here is appraised.
import { h, toast } from './util.js';
import { exportCard } from './topicexport.js';

const SOURCES = ['epmc', 'pubmed', 'openalex', 'oaall', 'reviews', 'preprints'];
// [key, title, group]. Groups make the class: the evidence first, then the body, daily life, mind and society, angles, learning.
export const SECTIONS = [
  ['takeaways', 'Key takeaways', 'Start here'], ['learn', 'Learning path and quiz', 'Start here'],
  ['overview', 'Overview and classification', 'The evidence'], ['history', 'Research timeline: past to present', 'The evidence'],
  ['evidence', 'What has been done', 'The evidence'], ['ongoing', 'What is ongoing and planned', 'The evidence'],
  ['systems', 'Body systems and how they interact', 'The human body'], ['responses', 'How the body responds to factors and conditions', 'The human body'],
  ['nutrition', 'Nutrition, food and markers', 'The human body'],
  ['lifestyle', 'Daily life, habits and lifestyle', 'Life and practice'], ['practice', 'From idea to practice', 'Life and practice'],
  ['mind', 'Psychology, mindset and community', 'Mind and society'], ['evidara', 'On Evidara', 'Mind and society'],
  ['views', 'Views, debates and consensus', 'Angles and directions'], ['perspectives', 'Viewpoints and parallel angles', 'Angles and directions'],
  ['gems', 'Hidden gems and new directions', 'Angles and directions'], ['gaps', 'Gaps and future directions', 'Angles and directions'],
];
const CORE = ['overview', 'history', 'evidence', 'ongoing', 'views', 'gaps', 'evidara', 'takeaways'];
const FULL = ['overview', 'history', 'evidence', 'ongoing', 'systems', 'responses', 'nutrition', 'lifestyle', 'practice', 'mind', 'evidara', 'views', 'perspectives', 'gems', 'gaps', 'learn', 'takeaways'];
// How far a record can be trusted, from its design alone (not an appraisal of the study itself).
export function reliability(r = {}) {
  const d = r.design || '';
  if (r.kind === 'trial') return ['plan', 'Registered trial: plan and status, results not included'];
  if (r.kind === 'evidara') return ['community', 'Evidara community post: not peer reviewed'];
  if (/Systematic review|Guideline/.test(d)) return ['high', 'High: systematic synthesis or guideline'];
  if (/Randomised/.test(d)) return ['high', 'High to moderate: randomised trial'];
  if (/Cohort|Case-control|Quasi|Diagnostic/.test(d)) return ['mod', 'Moderate: controlled or longitudinal observational'];
  if (/Cross-sectional|Observational|Qualitative/.test(d)) return ['lowmod', 'Low to moderate: cross-sectional or descriptive'];
  if (/Protocol/.test(d)) return ['plan', 'Protocol: planned study'];
  return ['low', 'Low: narrative review, case report, opinion or design not stated'];
}
const ONGOING = /recruiting|active|enrolling|not yet/i;
const isSR = d => /Systematic review/.test(d), isRCT = d => /Randomised trial/.test(d), isRev = d => /Review|Guideline|Editorial/.test(d), isProt = d => /Protocol/.test(d);
const terms = t => String(t).toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g)?.filter(w => !/^(the|and|for|with|from|into|that|this|what|how|are|was|were|its|their|effect|effects)$/.test(w)) || [];
const strip = t => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// ---- 1. gather -------------------------------------------------------------------------------------------------------
async function gather(topic, step) {
  const want = terms(topic);
  const [posts, studies, trials, media, background] = await Promise.all([
    (async () => { step('evidara', 'run'); try { const F = await import('./feed.js'); const all = await F.loadPosts();
      const hit = all.filter(p => { const t = `${p.title} ${p.dek || ''} ${p.summary || ''} ${p.abstract || ''} ${strip(p.body || p.html || '').slice(0, 3000)}`.toLowerCase(); const n = want.filter(w => t.includes(w)).length; return want.length && n >= Math.ceil(want.length * 0.6); }).slice(0, 30);
      step('evidara', 'done', `${hit.length} Evidara post${hit.length === 1 ? '' : 's'}`); return hit; } catch (e) { step('evidara', 'fail', e.message); return []; } })(),
    (async () => { step('lit', 'run'); const A = await import('./api.js'); const seen = {};
      try { const r = await A.searchAll(topic, { sources: SOURCES, want: 120, onSource: (id, n, err) => { seen[id] = err ? 'failed' : n; step('lit', 'run', Object.entries(seen).map(([k, v]) => `${k} ${v}`).join(' · ')); } });
        step('lit', 'done', `${r.length} unique studies after merging duplicates`); return r; } catch (e) { step('lit', 'fail', e.message); return []; } })(),
    (async () => { step('trials', 'run'); const A = await import('./api.js');
      try { const r = await A.searchTrials(topic, { pageSize: 80 }); step('trials', 'done', `${r.items.length} registered trials (of ${r.total})`); return r.items; } catch (e) { step('trials', 'fail', e.message); return []; } })(),
    (async () => { step('media', 'run'); try { const M = await import('./moresrc.js');
      // The full topic is often too specific for Commons: fall back to its two main terms, then the first one.
      const qs = [...new Set([topic, want.slice(0, 2).join(' '), want[0]].filter(Boolean))];
      const grab = async (kind, n, size) => { const out = [], ids = new Set(); for (const [qi, q] of qs.entries()) { if (out.length >= n) break; const r = await M.searchMedia(q, { kind, size }).catch(() => ({ items: [] }));
        // Broader fallback searches only keep items whose own title or description names at least two topic words.
        for (const x of r.items) { if (ids.has(x.id)) continue; const t = `${x.title} ${x.desc}`.toLowerCase(); if (qi > 0 && want.filter(w => t.includes(w)).length < Math.min(2, want.length)) continue; ids.add(x.id); out.push(x); } } return { items: out }; };
      const [im, vi] = await Promise.all([grab('image', 12, 30), grab('video', 6, 12)]);
      const pick = x => ({ title: x.title, desc: x.desc, author: x.author, licence: x.licence, licenceUrl: x.licenceUrl, thumb: x.thumb, play: x.play, page: x.page, video: !!x.video });
      const out = [...im.items.slice(0, 12), ...vi.items.slice(0, 6)].map(pick); step('media', 'done', `${im.items.slice(0, 12).length} images, ${vi.items.slice(0, 6).length} videos (openly licensed)`); return out; } catch (e) { step('media', 'fail', e.message); return []; } })(),
    (async () => { try { const s = await (await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=1&format=json&origin=*`)).json(); const t = s.query?.search?.[0]?.title; if (!t) return null;
      const j = await (await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, '_'))}`)).json(); return j.extract ? { title: j.title, extract: j.extract.slice(0, 1200), url: j.content_urls?.desktop?.page || '' } : null; } catch { return null; } })(),
  ]);
  return { posts, studies, trials, media, background };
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
    systems: [], responses: [], nutrition: [], lifestyle: [], mind: [], gems: [],
    practice: uniq([...take(st.filter(r => isProt(r.design)), 4), ...take(newest(st.filter(r => isRCT(r.design))), 8)]),
    perspectives: uniq([...take(newest(st.filter(r => isRev(r.design) || isSR(r.design))), 10)]),
    learn: uniq([...take(newest(st.filter(r => isSR(r.design) || /Guideline/.test(r.design))), 8), ...take(newest(st.filter(r => isRev(r.design))), 6)]),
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
export async function buildTopic({ topic, engine, depth = 'full', onStep, onSet, setId }) {
  const { api } = await import('./backend.js');
  const step = (k, state, note = '') => onStep(k, state, note);
  const quota = await api('/records/quota').catch(() => null);
  const own = engine === 'own', cr = quota?.credits;
  if (own) { const B = await import('./byok.js'); if (!B.getByok()) throw new Error('Set up your own AI key first: open “Your own AI key” below the topic builder.'); }
  if (engine === 'credits' && cr) {
    if (!cr.on || !cr.claude || !cr.poolOpen) { step('claude', 'fail', !cr.on ? 'Claude for Evidara credits is switched off. Writing with the free engine instead.' : !cr.claude ? 'Claude is unavailable right now. Writing with the free engine instead; no credits are used.' : 'This month\u2019s Claude pool is used up. Writing with the free engine instead.'); engine = 'free'; }
    else if (cr.available < cr.perSection) throw new Error(`Claude sections cost ${cr.perSection} credits each and you have ${cr.available}. Pick the free engine or your own key; your build count was not used.`);
    else { const can = Math.min(Math.floor(cr.available / cr.perSection), cr.leftToday); step('claude', 'run', `Claude writes up to ${can} section${can === 1 ? '' : 's'} today with your credits (${cr.perSection} each, ${cr.available} available). The rest wait for Continue building.`); }
  }
  if (quota && quota.sections === 0 && !own) throw new Error(quota.mine === 0 ? 'You have written today\u2019s topic sections. They refresh at 05:30 IST; your build count was not used.' : 'Evidara\u2019s shared AI allowance for topic notes is used up for today, so a build could not write anything. It refreshes at 05:30 IST; your build count was not used.');
  if (quota && !quota.left) throw new Error(`You have used today's ${quota.builds} topic builds. They refresh at 05:30 IST; you can still finish missing sections and chat with your topics.`);
  if (engine === 'best' && quota && !quota.claude) { step('claude', 'fail', `Claude is unavailable${quota.claudeNote ? ': ' + quota.claudeNote : ''}. Writing with the free engine instead.`); engine = 'free'; }
  const raw = await gather(topic, step);
  const recs = shape(raw);
  if (recs.length < 3) throw new Error('Too little was found for this topic. Try broader or different words (for example the condition name rather than a full question).');
  step('import', 'run', `${recs.length} records to index`);
  let set;
  if (setId) { // rescan: same set, fresh records and notes (the server clears the old ones)
    await api(`/records/sets/${setId}`, { method: 'PATCH', body: { topic } });
    await api(`/records/sets/${setId}/items?rescan=1`, { method: 'DELETE' }); set = { id: setId, name: topic };
  } else { set = await api('/records/sets', { method: 'POST', body: { name: topic.slice(0, 120), kind: 'topic', topic } }); onSet?.(set); }
  const idx = {}; let total = 0, skipped = 0;
  for (let i = 0; i < recs.length; i += 60) {
    const chunk = recs.slice(i, i + 60);
    const r = await api(`/records/sets/${set.id}/items`, { method: 'POST', body: { raw: JSON.stringify(chunk.map(c => c.rec)), format: 'json' } });
    const sk = new Set(r.skipped); let next = r.first || total + 1; chunk.forEach((c, j) => { if (sk.has(j + 1)) { skipped++; return; } idx[next++] = c.ref; total++; });
    step('import', 'run', `${total} of ${recs.length} indexed`);
  }
  step('import', 'done', `${total} records indexed for meaning search${skipped ? `; ${skipped} skipped by the identifier screen` : ''}`);
  const refs = Object.assign(Object.values(idx), { idx });
  const stats = statsOf(refs, raw); stats.topic = topic; stats.engine = engine; stats.depth = depth; stats.media = raw.media; stats.background = raw.background;
  await api(`/records/sets/${set.id}/meta`, { method: 'PUT', body: { stats } });
  const pk = picks(idx);
  if (!own && quota?.sections != null && quota.sections < (depth === 'core' ? CORE : FULL).length) step('cap', 'run', `Only about ${quota.sections} sections can be written today (Evidara shares its free AI allowance between everyone). The rest can be written after 05:30 IST with Continue building.`);
  const order = (depth === 'core' ? CORE : FULL).filter(sec => { if (sec === 'evidara' && !pk.evidara.length) { step('s:' + sec, 'done', 'On Evidara: no Evidara posts on this topic yet'); return false; } return true; });
  const res = await writeSections(set.id, order, engine, pk, step);    // takeaways is last in the order, so it can draw on the rest
  return Object.assign(set, { written: res.done, missing: res.failed + Math.max(0, order.length - res.done - res.failed), stopped: res.stopped });
}
// Write sections one at a time (the free engines limit tokens per minute). A busy engine is waited out and retried
// (30 s, 60 s, 120 s); a daily cap stops the run. Whatever is written is saved, so a stopped build can be continued later.
const sleep = ms => new Promise(r => setTimeout(r, ms));
// While a build runs, keep the tab from being reloaded (a new site version waits until it ends) or closed by mistake.
const warnLeave = e => { e.preventDefault(); e.returnValue = ''; };
export function busy(on) {
  window.__evdBusy = Math.max(0, (window.__evdBusy || 0) + (on ? 1 : -1));
  if (on) addEventListener('beforeunload', warnLeave); else if (!window.__evdBusy) { removeEventListener('beforeunload', warnLeave); if (window.__evdReloadPending) setTimeout(() => location.reload(), 4000); }
}
// One section with the chosen engine. "own" = the member's own AI key: Evidara prepares the prompt and records, the browser
// sends them to the member's provider, and the section that comes back is saved (see byok.js; the key never leaves the browser).
export const CRED_FALLBACK = /credits and you have|enough credits|Claude is unavailable|pool is used up|switched off|Claude writes/i;
async function writeOne(setId, sec, engine, pick, fresh = false, onText) {
  const { api } = await import('./backend.js'), url = `/records/sets/${setId}/notes`;
  if (engine === 'credits') {   // Claude with credits; when Claude is down, the pool is used up or credits run out, the free engine writes it
    try { return await api(url, { method: 'POST', body: { section: sec, engine, pick, fresh } }); }
    catch (e) { if (!CRED_FALLBACK.test(e.message)) throw e; const r = await api(url, { method: 'POST', body: { section: sec, engine: 'free', pick, fresh } }); r.note = 'written with the free engine (' + e.message.split('. ')[0].replace(/\.$/, '') + ')'; return r; }
  }
  if (engine !== 'own') return api(url, { method: 'POST', body: { section: sec, engine, pick, fresh } });
  const B = await import('./byok.js'), cfg = B.getByok(); if (!cfg) throw new Error('Set up your own AI key first (your key): open “Your own AI key” below the topic builder.');
  const prep = await api(url, { method: 'POST', body: { section: sec, engine: 'free', pick, byok: 'prepare' } });
  const answer = await B.callByok(prep.prompt, { onText });
  return api(url, { method: 'POST', body: { section: sec, engine: 'free', pick, byok: 'save', answer, model: cfg.model } });
}
export async function writeSections(setId, secs, engine, pk, step) {
  let done = 0, failed = 0, inARow = 0;
  for (const sec of secs) {
    const label = SECTIONS.find(s => s[0] === sec)[1]; step('s:' + sec, 'run', label);
    for (let attempt = 0; ; attempt++) {
      try { let n = 0; const r = await writeOne(setId, sec, engine, pk[sec] || [], false, engine === 'own' ? t => { n += t.length; if (n % 400 < t.length) step('s:' + sec, 'run', `${label}: about ${Math.round(n / 6)} words so far`); } : undefined);
        step('s:' + sec, 'done', label + (r?.note && !/credits used/.test(r.note) ? ': ' + r.note : '')); done++; inARow = 0; break; }
      catch (e) {
        if (/today|refresh(es)? at|allowance|budget|credits|pool is used|your key|switched off/i.test(e.message)) { step('s:' + sec, 'fail', `${label}: ${e.message}`); return { done, failed: failed + 1, stopped: e.message }; }
        const busy = /busy|rate limit|429|too large|try again/i.test(e.message);
        if (!busy || attempt >= 3) { step('s:' + sec, 'fail', `${label}: ${e.message}`); failed++; inARow++; break; }
        const wait = [30, 60, 120][attempt] + Math.floor(Math.random() * 20);   // spread out, so many builders do not all retry at once
        for (let t = wait; t > 0; t--) { step('s:' + sec, 'run', `${label}: the AI engine is busy, retrying in ${t} s`); await sleep(1000); }
      }
    }
    if (inARow >= 2) { const msg = 'The AI engines are not answering right now. The build stopped here; open the topic later and press "Continue building" to write the rest.'; step('stop', 'fail', msg); return { done, failed, stopped: msg }; }
  }
  return { done, failed };
}
export async function rebuildSection(setId, sec, engine, stats, fresh = false) {
  return writeOne(setId, sec, engine, picks(stats.refs || {})[sec] || [], fresh);
}

// ---- the dossier view ----------------------------------------------------------------------------------------------------
const svgBox = svg => { const d = h('div', { class: 'tl-svg' }); d.innerHTML = svg; return d; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Pull the machine-readable blocks (loops, quiz) out of a section, leaving the prose.
function splitBlocks(text) {
  const blocks = {}; const prose = String(text || '').replace(/```(loops|quiz)\s*\n([\s\S]*?)```/g, (_, k, body) => { blocks[k] = body.trim(); return ''; });
  return { prose, blocks };
}
function parseLoops(body) {
  const edges = [];
  for (const line of String(body || '').split('\n')) {
    const m = line.match(/^\s*[-*]?\s*(.+?)\s*->\s*(.+?)\s*:\s*(increases|decreases|modulates|reduces|raises|improves|worsens)\b\s*(.*)$/i); if (!m) continue;
    const eff = /decreas|reduc|worsen/i.test(m[3]) ? 'decreases' : /modulat/i.test(m[3]) ? 'modulates' : 'increases';
    edges.push({ a: m[1].replace(/\*\*/g, '').slice(0, 40), b: m[2].replace(/\*\*/g, '').slice(0, 40), eff, cite: (m[4].match(/\[[\d,\s–-]+\]/g) || []).join(' ') });
  }
  return edges.slice(0, 20);
}
// Interactive cause-and-effect network: click a node to light up what it drives and what drives it; loops are listed.
function loopNetwork(edges, onCite) {
  const nodes = [...new Set(edges.flatMap(e => [e.a, e.b]))]; if (nodes.length < 2) return null;
  const W = 640, H = 460, cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) / 2 - 70;
  const pos = Object.fromEntries(nodes.map((n, i) => { const t = -Math.PI / 2 + (i * 2 * Math.PI) / nodes.length; return [n, [cx + R * Math.cos(t), cy + R * Math.sin(t)]]; }));
  const col = { increases: '#2e8b57', decreases: '#d33', modulates: '#7b8494' };
  const parts = [`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cause and effect network" font-family="Segoe UI, Arial, sans-serif"><rect width="${W}" height="${H}" fill="#fff"/>`,
    '<defs>' + Object.entries(col).map(([k, c]) => `<marker id="tl-ar-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`).join('') + '</defs>'];
  edges.forEach((e, i) => { const [x1, y1] = pos[e.a], [x2, y2] = pos[e.b]; const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
    const mx = (x1 + x2) / 2 - uy * 26, my = (y1 + y2) / 2 + ux * 26;   // curved, so A->B and B->A don't overlap
    parts.push(`<path class="tl-e" data-i="${i}" data-a="${esc(e.a)}" data-b="${esc(e.b)}" d="M${x1 + ux * 34},${y1 + uy * 20} Q${mx},${my} ${x2 - ux * 40},${y2 - uy * 24}" fill="none" stroke="${col[e.eff]}" stroke-width="2.2" marker-end="url(#tl-ar-${e.eff})"><title>${esc(`${e.a} ${e.eff} ${e.b} ${e.cite}`)}</title></path>`); });
  nodes.forEach(n => { const [x, y] = pos[n]; const lines = n.match(/.{1,16}(\s|$)/g) || [n];
    parts.push(`<g class="tl-n" data-n="${esc(n)}" tabindex="0" role="button" aria-label="${esc(n)}"><rect x="${x - 62}" y="${y - 22}" width="124" height="44" rx="12" fill="#1d2433"/>${lines.slice(0, 2).map((l, i) => `<text x="${x}" y="${y + (lines.length > 1 ? -4 + i * 15 : 5)}" text-anchor="middle" font-size="12" font-weight="600" fill="#fff">${esc(l.trim())}</text>`).join('')}</g>`); });
  parts.push('</svg>');
  const box = svgBox(parts.join('')); box.classList.add('tl-net');
  const info = h('div', { class: 'tl-netinfo meta' }, 'Click a box to see what it drives and what drives it.');
  const show = n => { box.querySelectorAll('.tl-e').forEach(p => p.classList.toggle('dim', n && p.dataset.a !== n && p.dataset.b !== n)); box.querySelectorAll('.tl-n').forEach(g => g.classList.toggle('on', g.dataset.n === n));
    if (!n) return; const out = edges.filter(e => e.a === n), inn = edges.filter(e => e.b === n);
    info.replaceChildren(h('b', {}, n), h('div', {}, 'Drives: ', out.length ? out.map(e => `${e.b} (${e.eff}) ${e.cite}`).join('; ') : 'nothing listed'), h('div', {}, 'Driven by: ', inn.length ? inn.map(e => `${e.a} (${e.eff}) ${e.cite}`).join('; ') : 'nothing listed')); };
  box.addEventListener('click', e => { const g = e.target.closest('.tl-n'); show(g ? g.dataset.n : null); });
  box.addEventListener('keydown', e => { const g = e.target.closest('.tl-n'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); show(g.dataset.n); } });
  // Feedback loops: cycles in the graph (short ones first)
  const adj = {}; edges.forEach(e => (adj[e.a] ||= []).push(e)); const loops = [], seen = new Set();
  const dfs = (start, cur, path, effs) => { if (path.length > 6) return; for (const e of adj[cur] || []) { if (e.b === start && path.length > 1) { const key = [...path].sort().join('|'); if (!seen.has(key)) { seen.add(key); loops.push({ path: [...path, start], effs: [...effs, e.eff] }); } } else if (!path.includes(e.b)) dfs(start, e.b, [...path, e.b], [...effs, e.eff]); } };
  nodes.forEach(n => dfs(n, n, [n], []));
  const neg = l => l.effs.filter(x => x === 'decreases').length % 2 === 1;
  return h('div', { class: 'card tl-chart' }, h('h3', {}, 'Cause-and-effect map'), box, info,
    h('p', { class: 'tl-legend meta' }, h('span', { class: 'k inc' }), ' increases ', h('span', { class: 'k dec' }), ' decreases ', h('span', { class: 'k mod' }), ' modulates. Links come from the section above and carry its citations.'),
    loops.length ? h('div', {}, h('h4', {}, `Feedback loops found (${loops.length})`), h('ul', {}, ...loops.slice(0, 8).map(l => h('li', {}, l.path.join(' → '), h('span', { class: 'meta' }, neg(l) ? ' · balancing loop (tends to settle)' : ' · reinforcing loop (tends to amplify)'))))) : h('p', { class: 'meta' }, 'No closed loops among these links.'));
}
function parseQuiz(body) {
  return String(body || '').split(/\n(?=\s*Q:)/).map(b => { const q = b.match(/Q:\s*(.+)/)?.[1]; const opts = [...b.matchAll(/^\s*([A-E])\)\s*(.+)$/gm)].map(m => [m[1], m[2]]); const ans = b.match(/Answer:\s*([A-E])\s*\|?\s*(.*)/);
    return q && opts.length >= 2 && ans ? { q, opts, a: ans[1], why: ans[2] } : null; }).filter(Boolean).slice(0, 8);
}
function quizCard(items) {
  if (!items.length) return null; let score = 0, done = 0;
  const tally = h('p', { class: 'meta' }, `0 of ${items.length} answered`);
  return h('div', { class: 'card tl-quiz' }, h('h3', {}, 'Self-check quiz'), ...items.map((it, i) => { const fb = h('p', { class: 'tl-fb', 'aria-live': 'polite' });
    const btns = it.opts.map(([k, t]) => h('button', { class: 'tl-opt', type: 'button', onclick: () => { if (btns.some(b => b.disabled)) return; btns.forEach(b => { b.disabled = true; if (b.dataset.k === it.a) b.classList.add('right'); }); const ok = k === it.a; if (!ok) btns.find(b => b.dataset.k === k).classList.add('wrong'); score += ok; done++; fb.textContent = (ok ? 'Correct. ' : `Not quite: the answer is ${it.a}. `) + it.why; tally.textContent = `${done} of ${items.length} answered · ${score} correct`; }, 'data-k': k }, `${k}) ${t}`));
    return h('div', { class: 'tl-q' }, h('p', {}, h('b', {}, `${i + 1}. ${it.q}`)), h('div', { class: 'tl-opts' }, ...btns), fb); }), tally);
}
// Body systems discussed together in the same records (counts, not correlations); click a cell to ask about the link.
function systemMap(pairs, onAsk, topic) {
  if (!pairs?.length) return null;
  const labs = [...new Set(pairs.flatMap(p => [p.la, p.lb]))].slice(0, 10); const max = Math.max(...pairs.map(p => p.n));
  const val = (a, b) => pairs.find(p => (p.la === a && p.lb === b) || (p.la === b && p.lb === a))?.n || 0;
  const t = h('table', { class: 'tl-heat' }); t.append(h('thead', {}, h('tr', {}, h('th', {}), ...labs.map(l => h('th', { scope: 'col' }, h('span', {}, l))))),
    h('tbody', {}, ...labs.map(a => h('tr', {}, h('th', { scope: 'row' }, a), ...labs.map(b => { const v = a === b ? 0 : val(a, b);
      return h('td', {}, a === b ? '' : h('button', { type: 'button', style: `--v:${v / max}`, title: `${a} and ${b}: discussed together in ${v} records. Click to ask how they interact.`, disabled: !v, onclick: () => onAsk?.(`How do the ${a.toLowerCase()} and ${b.toLowerCase()} systems interact in ${topic}, and what are the benefits and harms of that interaction?`) }, v || '')); })))));
  return h('div', { class: 'card tl-chart' }, h('h3', {}, 'How body systems connect in this topic'), h('div', { class: 'rl-tablewrap' }, t),
    h('p', { class: 'meta' }, 'Each number counts the records that discuss both systems together: a sign of connection, not a measured correlation. Click a number to ask how the two systems interact; the answer appears in the chat below.'));
}

export async function renderDossier(meta, { setId, engine: engineOpt, renderWithTables, onRebuilt, onAsk, profile }) {
  const eng = () => typeof engineOpt === 'function' ? engineOpt() : engineOpt;
  const C = await import('./charts.js');
  const S = meta.stats || {}, notes = meta.notes || {}, refs = S.refs || {}, n = S.counts || {};
  const wrap = h('div', { class: 'tl-dossier' });
  const pair = (rows, k = 10) => ({ cats: rows.slice(0, k).map(r => r[0]), values: rows.slice(0, k).map(r => r[1]) });
  const chart = (title, type, rows, k) => { if (!rows?.length) return null; const p = pair(rows, k); return h('div', { class: 'card tl-chart' }, svgBox(C.chartSVG({ title, type, cats: p.cats, series: [{ name: title, values: p.values }] }, { width: 640, height: 360 }))); };
  const go = id => e => { e.preventDefault(); wrap.querySelector('#' + id)?.scrollIntoView({ behavior: 'smooth' }); };
  const groups = [...new Set(SECTIONS.map(s => s[2]))];
  const relCount = {}; for (const r of Object.values(refs)) { const [k] = reliability(r); relCount[k] = (relCount[k] || 0) + 1; }
  const REL = { high: 'High', mod: 'Moderate', lowmod: 'Low to moderate', low: 'Low', plan: 'Plans and protocols', community: 'Community' };

  wrap.append(h('div', { class: 'card tl-head' },
    h('p', { class: 'meta' }, 'Topic class'), h('h2', {}, meta.topic),
    h('div', { class: 'tl-kpis' }, ...[[n.studies, 'studies read'], [n.trials, 'registered trials'], [n.evidara, 'Evidara posts'], [S.firstYear && S.lastYear ? `${S.firstYear}–${S.lastYear}` : '—', 'years covered'], [Object.keys(notes).length, 'sections written'], [(S.media || []).length, 'images and videos']].map(([v, l]) => h('div', { class: 'tl-kpi' }, h('b', {}, String(v ?? 0)), h('span', {}, l)))),
    h('div', { class: 'tl-rel' }, h('span', { class: 'meta' }, 'Reliability of the records, by design: '), ...Object.entries(REL).filter(([k]) => relCount[k]).map(([k, l]) => h('span', { class: 'tl-badge rel-' + k }, `${l} ${relCount[k]}`))),
    h('p', { class: 'meta' }, `Built automatically from database searches (Europe PMC, PubMed, OpenAlex, reviews, preprints, ClinicalTrials.gov, Evidara, Wikimedia Commons) on ${new Date(meta.statsAt || meta.at).toLocaleString()}. ${n.found || 0} unique studies and ${n.trialsFound || 0} trials were found; the most relevant were read. Reliability is judged from study design only; records were not appraised. Check each citation before relying on it.`),
    h('nav', { class: 'tl-toc', 'aria-label': 'Contents' }, ...groups.map(g => { const items = SECTIONS.filter(s => s[2] === g && notes[s[0]]); return items.length ? h('div', {}, h('b', {}, g), ...items.map(([k, l]) => h('a', { href: '#', onclick: go('tl-' + k) }, l))) : null; }),
      h('div', {}, h('b', {}, 'Explore'), h('a', { href: '#', onclick: go('tl-charts') }, 'Charts, maps and diagrams'), (S.media || []).length ? h('a', { href: '#', onclick: go('tl-media') }, 'Images and videos') : null, h('a', { href: '#', onclick: go('tl-tables') }, 'Study and trial tables'))),
    exportCard({ setId, topic: meta.topic, md: () => toMarkdown(meta), data: () => ({ topic: meta.topic, builtAt: meta.statsAt || meta.at, notes: meta.notes, stats: meta.stats }),
      sections: Object.keys(notes).length, notesAt: Object.values(notes).map(s => s.at || '').sort().pop() || '' })));

  if (S.background) wrap.append(h('div', { class: 'card tl-bg' }, h('h3', {}, 'Background'), h('p', {}, S.background.extract),
    h('p', { class: 'meta' }, 'From ', h('a', { href: S.background.url, target: '_blank', rel: 'noopener noreferrer' }, `Wikipedia: ${S.background.title}`), ' (CC BY-SA 4.0). An encyclopedia summary for orientation, not evidence; the cited notes below are built from the studies.')));

  const refList = (recs, id) => h('details', { class: 'tl-src' }, h('summary', {}, `Records this section read (${recs.length})`),
    h('ol', {}, ...recs.map((rn, i) => { const r = refs[rn] || {}; const [rk, rl] = reliability(r); return h('li', { id: `${id}-r${i + 1}` }, r.url ? h('a', { href: r.url, target: r.url.startsWith('#') ? null : '_blank', rel: 'noopener noreferrer' }, r.title || `Record #${rn}`) : (r.title || `Record #${rn}`),
      h('span', { class: 'meta' }, ` · ${[r.year, r.kind === 'trial' ? `${r.id || 'trial'} (${r.status || 'status not stated'})` : r.design].filter(Boolean).join(' · ')} `), h('span', { class: 'tl-badge rel-' + rk, title: rl }, REL[rk])); })));
  let groupShown = '';
  for (const [k, label, group] of SECTIONS) {
    const s = notes[k]; if (!s) continue;
    if (group !== groupShown) { wrap.append(h('h2', { class: 'tl-group' }, group)); groupShown = group; }
    const recs = s.recs || [], id = 'tl-' + k;
    const fake = recs.map(rn => ({ n: rn, text: refs[rn]?.title || '' }));
    const src = refList(recs, id);
    const cite = i => { src.open = true; const li = src.querySelector(`#${id}-r${i}`); if (li) { li.scrollIntoView({ behavior: 'smooth', block: 'center' }); li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1400); } };
    const { prose, blocks } = splitBlocks(s.answer);
    const body = await renderWithTables(prose, fake, cite);
    const again = h('button', { class: 'linkbtn', type: 'button', onclick: async () => { again.disabled = true; again.textContent = 'Rewriting…'; try { await rebuildSection(setId, k, eng(), S, true); onRebuilt(); } catch (e) { toast(e.message); again.disabled = false; again.textContent = 'Rewrite this section'; } } }, 'Rewrite this section');
    wrap.append(h('section', { class: 'card tl-sec', id }, h('h2', {}, label), body,
      blocks.loops ? loopNetwork(parseLoops(blocks.loops), cite) : null, blocks.quiz ? quizCard(parseQuiz(blocks.quiz)) : null,
      k === 'systems' ? systemMap(profile?.pairs, onAsk, meta.topic) : null,
      src, h('p', { class: 'meta' }, `${s.engine || 'Evidara AI'} · ${new Date(s.at).toLocaleString()} · `, again)));
  }
  const missing = SECTIONS.filter(([k]) => !notes[k] && k !== 'evidara');
  const planned = missing.filter(([k]) => (S.depth === 'core' ? CORE : FULL).includes(k));   // what this build was meant to write
  const cont = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    cont.disabled = true; busy(true); const log = h('ol', { class: 'tl-steps', 'aria-live': 'polite' }); cont.after(log); const rows = {};
    const step = (k, state, note) => { const row = rows[k] ||= log.appendChild(h('li', {}, h('span', { class: 'tl-dot' }), h('span', {}))); row.className = 'tl-' + state; row.children[1].textContent = note; };
    const order = [...planned.map(([k]) => k).filter(k => k !== 'takeaways'), ...planned.some(([k]) => k === 'takeaways') ? ['takeaways'] : []];
    const r = await writeSections(setId, order, eng(), picks(refs), step).finally(() => busy(false)); toast(`Wrote ${r.done} section${r.done === 1 ? '' : 's'}${r.failed ? `; ${r.failed} still missing` : ''}`); onRebuilt(); } }, `Continue building: write the ${planned.length} missing section${planned.length === 1 ? '' : 's'}`);
  if (missing.length) wrap.append(h('div', { class: 'card' }, h('h3', {}, 'Add more to this class'), h('p', { class: 'meta' }, 'These sections are not written yet. Continue the build to write them one after another (busy AI engines are waited out automatically), or pick one.'), planned.length ? cont : null,
    h('div', { class: 'chips' }, ...missing.map(([k, l]) => { const b = h('button', { class: 'chip pick', type: 'button', onclick: async () => { b.disabled = true; b.textContent = `Writing ${l}…`; try { await rebuildSection(setId, k, eng(), S); onRebuilt(); } catch (e) { toast(e.message); b.disabled = false; b.textContent = '+ ' + l; } } }, '+ ' + l); return b; }))));

  // Charts, maps and diagrams (counts only, no AI)
  const decadeSteps = (S.decades || []).map(([d, c]) => `${d}: ${c} stud${c === 1 ? 'y' : 'ies'}`);
  const dg = { 'Reviews & guidelines': 0, 'Trials (RCTs)': 0, 'Observational': 0, 'Other designs': 0 };
  for (const [d, c] of S.designs || []) dg[isSR(d) || isRev(d) ? 'Reviews & guidelines' : isRCT(d) ? 'Trials (RCTs)' : /Cohort|Case|Cross|Observational/.test(d) ? 'Observational' : 'Other designs'] += c;
  const ongoing = (S.status || []).filter(([s]) => ONGOING.test(s)).reduce((a, [, c]) => a + c, 0);
  wrap.append(h('div', { id: 'tl-charts' }, h('h2', { class: 'tl-group' }, 'Charts, maps and diagrams'),
    h('div', { class: 'tl-grid' },
      chart('Studies per year', 'column', S.years, 40), chart('Study designs', 'bar', S.designs, 10),
      chart('Reliability of the records (by design)', 'doughnut', Object.entries(REL).filter(([k]) => relCount[k]).map(([k, l]) => [l, relCount[k]]), 6),
      chart('Registered trials by status', 'doughnut', S.status, 8), chart('Trial phases', 'column', S.phases, 8), chart('Countries in registered trials', 'bar', S.countries, 10),
      profile?.systems?.length ? chart('Body systems in the records', 'bar', profile.systems.map(x => [x.label, x.n]), 12) : null, chart('Where the studies were found', 'bar', S.dbs, 8)),
    h('div', { class: 'tl-grid' },
      notes.systems ? null : systemMap(profile?.pairs, onAsk, meta.topic),
      decadeSteps.length ? h('div', { class: 'card tl-chart' }, svgBox(C.diagramSVG({ kind: 'process', title: 'Research timeline by decade', items: decadeSteps }, { width: 640 }))) : null,
      h('div', { class: 'card tl-chart' }, svgBox(C.diagramSVG({ kind: 'hierarchy', title: 'Evidence map', items: [{ text: meta.topic.slice(0, 60), level: 0 }, ...Object.entries(dg).filter(([, c]) => c).map(([g, c]) => ({ text: `${g}: ${c}`, level: 1 })), { text: `Registered trials: ${n.trials || 0} (${ongoing} ongoing or planned)`, level: 1 }, n.evidara ? { text: `Evidara posts: ${n.evidara}`, level: 1 } : null].filter(Boolean) }, { width: 640 }))),
      h('div', { class: 'card tl-chart' }, svgBox(C.diagramSVG({ kind: 'hierarchy', title: 'From micro to macro', items: [{ text: meta.topic.slice(0, 60), level: 0 }, ...['Molecules and cells', 'Tissues and organs', 'Body systems', 'The whole person', 'Family and community'].map(t => ({ text: t, level: 1 }))] }, { width: 640 })),
        h('p', { class: 'meta' }, notes.systems ? 'Each level is explained, with citations, in "Body systems and how they interact".' : 'Write "Body systems and how they interact" to fill in each level.')))));

  // Images and videos (Wikimedia Commons, openly licensed)
  const media = S.media || [];
  if (media.length) wrap.append(h('div', { id: 'tl-media' }, h('h2', { class: 'tl-group' }, 'Images and videos'),
    h('p', { class: 'meta' }, 'Openly licensed media from Wikimedia Commons, matched to the topic by search. They illustrate; they are not evidence. Credits under each item.'),
    h('div', { class: 'tl-media' }, ...media.map(m => h('figure', { class: 'card' },
      m.video ? h('video', { src: m.play, poster: m.thumb, controls: true, preload: 'none' }) : h('a', { href: m.page, target: '_blank', rel: 'noopener noreferrer' }, h('img', { src: m.thumb, alt: m.desc || m.title, loading: 'lazy' })),
      h('figcaption', {}, h('b', {}, m.title), h('span', { class: 'meta' }, ` ${m.author ? 'by ' + m.author + ' · ' : ''}`, m.licenceUrl ? h('a', { href: m.licenceUrl, target: '_blank', rel: 'noopener noreferrer' }, m.licence) : m.licence, ' · ', h('a', { href: m.page, target: '_blank', rel: 'noopener noreferrer' }, 'Commons'))))))));

  // Tables
  const all = Object.entries(refs).map(([k, r]) => ({ n: Number(k), ...r }));
  const studies = all.filter(r => r.kind === 'study').sort((a, b) => String(b.year).localeCompare(String(a.year)));
  const trials = all.filter(r => r.kind === 'trial');
  const table = (head, rows) => { const t = h('table', { class: 'rl-table' }); t.append(h('thead', {}, h('tr', {}, ...head.map(x => h('th', {}, x)))), h('tbody', {}, ...rows)); return h('div', { class: 'rl-tablewrap' }, t); };
  const link = r => r.url ? h('a', { href: r.url, target: r.url.startsWith('#') ? null : '_blank', rel: 'noopener noreferrer' }, r.title) : r.title;
  const designFilter = h('select', { 'aria-label': 'Filter studies by design' }, h('option', { value: '' }, 'All designs'), ...(S.designs || []).map(([d, c]) => h('option', { value: d }, `${d} (${c})`)));
  const stBox = h('div');
  const drawSt = () => stBox.replaceChildren(table(['Year', 'Study', 'Design', 'Reliability', 'Journal'], studies.filter(r => !designFilter.value || r.design === designFilter.value).slice(0, 200).map(r => { const [rk, rl] = reliability(r); return h('tr', {}, h('td', {}, r.year || '—'), h('td', {}, link(r)), h('td', {}, r.design || ''), h('td', {}, h('span', { class: 'tl-badge rel-' + rk, title: rl }, REL[rk])), h('td', {}, r.journal || '')); })));
  designFilter.onchange = drawSt; drawSt();
  wrap.append(h('div', { id: 'tl-tables' }, h('h2', { class: 'tl-group' }, 'Study and trial tables'),
    h('details', { class: 'card', open: true }, h('summary', {}, h('b', {}, `Studies read (${studies.length})`)), h('div', { class: 'row' }, designFilter), stBox),
    trials.length ? h('details', { class: 'card' }, h('summary', {}, h('b', {}, `Registered trials (${trials.length})`)),
      table(['Trial', 'Title', 'Status', 'Phase', 'Start'], trials.map(r => h('tr', { class: ONGOING.test(r.status || '') ? 'tl-live' : '' }, h('td', {}, r.id || ''), h('td', {}, link(r)), h('td', {}, r.status || ''), h('td', {}, r.phase || ''), h('td', {}, r.year || ''))))) : null));
  return wrap;
}

export function toMarkdown(meta) {
  const S = meta.stats || {}, refs = S.refs || {}, notes = meta.notes || {};
  const out = [`# ${meta.topic}`, '', `Evidara topic class, built ${new Date(meta.statsAt || meta.at).toISOString().slice(0, 10)}. Found automatically by database searches; not appraised or graded.`, ''];
  for (const [k, label] of SECTIONS) {
    const s = notes[k]; if (!s) continue;
    const { prose, blocks } = splitBlocks(s.answer);
    out.push(`## ${label}`, '', prose.trim(), '');
    const loops = parseLoops(blocks.loops); if (loops.length) out.push('**How the factors drive each other**', '', ...loops.map(e => `- ${e.a} ${e.eff} ${e.b}${e.cite ? ' ' + e.cite : ''}`), '');
    const quiz = parseQuiz(blocks.quiz); if (quiz.length) out.push('**Self-check quiz**', '', ...quiz.flatMap((q, i) => [`${i + 1}. ${q.q}`, ...q.opts.map(([k, t]) => `   - ${k}) ${t}`), `   - Answer: ${q.a}${q.why ? '. ' + q.why : ''}`]), '');
    out.push(`*${s.engine || 'Evidara AI'}, ${new Date(s.at).toISOString().slice(0, 10)}*`, '', '**Records cited in this section**', '');
    (s.recs || []).forEach((rn, i) => { const r = refs[rn] || {}; out.push(`${i + 1}. ${r.title || 'Record #' + rn}${r.year ? ` (${r.year})` : ''}${r.design ? `. ${r.design}` : ''}${r.url && !r.url.startsWith('#') ? `. ${r.url}` : ''}`); });
    out.push('');
  }
  return out.join('\n');
}
