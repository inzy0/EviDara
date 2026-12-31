// Records lab: pipe your own de-identified records (case notes, retrospective data, outcome tables) into Evidara, turn
// them into searchable vectors grouped by physiological system and clinical finding, then ask questions. A similarity
// search pulls the exact records first; the AI answers only from them and cites each one ([3] = record shown below).
// Engines: open models on Evidara's server (free), an open model running on this device (nothing leaves the browser
// after retrieval), and for admins "Best": several models draft and Claude checks every claim against the records.
// Nothing here is advice for an individual patient: records must be de-identified and are refused if they look otherwise.
import { h, toast } from './util.js';
import { barList } from './analytics.js';
import { byokCard, getByok, callByok, splitFollowups as splitFU, PROVIDERS } from './byok.js';

const OUTC = { improved: 'ok', unchanged: 'warn', worsened: 'bad', unknown: '' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Answer with markdown tables: table blocks become real tables, everything else goes through Evidara's answer renderer.
export async function renderWithTables(text, records, onCite) {
  const { renderAnswer } = await import('./hub.js');
  const srcs = records.map(r => ({ title: `Record #${r.n}: ${r.text.slice(0, 120)}`, url: '#' }));
  const box = h('div', { class: 'rl-answer aianswer' }); let buf = [], tbl = [];
  const flushText = () => { if (!buf.join('').trim()) { buf = []; return; } const el = renderAnswer(buf.join('\n'), srcs); el.classList?.contains('aianswer') ? box.append(...el.childNodes) : box.append(el); buf = []; };
  const flushTbl = () => {
    if (!tbl.length) return;
    const cells = l => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
    const rows = tbl.filter(l => !/^\s*\|?\s*:?-{2,}/.test(l)).map(cells); tbl = [];
    const cite = t => esc(t).replace(/\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g, m => `<a class="cite" href="#">${m}</a>`).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const t = h('table', { class: 'rl-table' }); t.innerHTML = `<thead><tr>${rows[0].map(c => `<th>${cite(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(r => `<tr>${r.map(c => `<td>${cite(c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    box.append(h('div', { class: 'rl-tablewrap' }, t));
  };
  for (const line of String(text || '').split('\n')) { if (/^\s*\|.*\|\s*$/.test(line)) { flushText(); tbl.push(line); } else { flushTbl(); buf.push(line); } }
  flushTbl(); flushText();
  box.addEventListener('click', e => { const a = e.target.closest('a.cite'); if (!a) return; e.preventDefault(); const n = Number((a.textContent.match(/\d+/) || [])[0]); if (n) onCite(n); });
  return box;
}

const chartCard = (title, rows, opts) => h('div', { class: 'card acard' }, h('h3', {}, title), barList(rows, opts));
function outcomeBars(list) {
  if (!list?.length) return h('p', { class: 'meta' }, 'No outcomes recorded yet.');
  return h('div', { class: 'rl-stack' }, ...list.slice(0, 10).map(r => h('div', { class: 'rl-srow' }, h('span', { class: 'rl-sl' }, `${r.label} (${r.n})`),
    h('span', { class: 'rl-sbar' }, ...['improved', 'unchanged', 'worsened', 'unknown'].filter(k => r[k]).map(k => h('i', { class: 'rl-seg ' + k, style: `flex:${r[k]}`, title: `${k}: ${r[k]}` }))))),
    h('div', { class: 'rl-legend meta' }, ...['improved', 'unchanged', 'worsened', 'unknown'].map(k => h('span', {}, h('i', { class: 'rl-seg ' + k }), ' ' + k))));
}

export async function recordsPage(rest = []) {
  const view = document.getElementById('view');
  const box = h('section', { class: 'section wide records' }); view.replaceChildren(box);
  const B = await import('./backend.js');
  if (B.online() && B.token() && !B.user()) { try { await B.loadMe(); } catch {} }
  if (!B.online() || !B.user()) {
    const off = B.onAuth(() => { off(); if (location.hash.startsWith('#records')) recordsPage(rest); });
    box.append(h('div', { class: 'card gate-card' }, h('div', { class: 'gate-ico' }, '🩺'), h('h2', {}, 'Records lab'), h('p', {}, 'Sign in to analyse your own de-identified records with Evidara AI.'), h('button', { class: 'btn', type: 'button', onclick: () => B.openSignIn() }, 'Sign in'))); return; }
  const { api } = B;
  let meta; try { meta = await api('/records/sets'); } catch (e) { box.append(h('div', { class: 'empty' }, /not found|404/i.test(e.message) ? 'The Records lab arrives with the next server update.' : e.message)); return; }
  let cur = rest[0] && meta.sets.find(s => s.id === rest[0]) ? rest[0] : meta.sets[0]?.id || null;

  const hero = h('div', { class: 'card rl-hero' }, h('h2', {}, 'Records lab'),
    h('p', {}, 'Bring your own de-identified records: case notes, retrospective data, outcome tables. Evidara turns each record into a searchable vector, groups it by physiological system and measured findings, and answers questions only from the records it retrieves, citing each one.'),
    h('p', { class: 'meta' }, 'Records stay inside Evidara and are private to you. Any record that looks like it holds patient identifiers (IDs, dates of birth, phone numbers) is refused. Findings describe associations in your records, not advice for an individual.'));
  // ---- topic dossier builder
  const tInput = h('input', { type: 'text', maxlength: 200, placeholder: 'A topic, e.g. ACL injury prevention in female athletes', 'aria-label': 'Topic' });
  // Engines: free open models; Claude paid from the member's Evidara credits (when the owner switches the pool on); the member's
  // own AI key (byok.js); and for admins the combined "Best". The choice is remembered in this browser.
  const ENG_KEY = 'evd:recEngine';
  const engOpts = () => [h('option', { value: 'free' }, 'Evidara AI (open models, free)'), h('option', { value: 'credits', hidden: true }, 'Claude, with your Evidara credits'),
    h('option', { value: 'own' }, getByok() ? `Your own AI key (${getByok().model})` : 'Your own AI key (set up below)'), meta.best ? h('option', { value: 'best' }, 'Best: Claude + all models (admin)') : null];
  const tEng = h('select', { 'aria-label': 'Engine for the notes' }, ...engOpts());
  const keepEng = sel => { const v = localStorage.getItem(ENG_KEY) || (meta.best ? 'best' : 'free'); if ([...sel.options].some(o => o.value === v && !o.hidden)) sel.value = v; sel.addEventListener('change', () => { localStorage.setItem(ENG_KEY, sel.value); if (sel.value === 'own' && !getByok()) { keyCard.open = true; keyCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }); };
  keepEng(tEng);
  let credInfo = null;   // from /records/quota: the member's credits and the pool's state
  const tDepth = h('select', { 'aria-label': 'How much to build' }, h('option', { value: 'full', selected: true }, 'Full class: 17 sections (5 to 10 min)'), h('option', { value: 'core' }, 'Core notes: 8 sections (2 to 4 min)'));
  const tSteps = h('ol', { class: 'tl-steps', 'aria-live': 'polite' });
  const tQuota = h('p', { class: 'meta tl-quota' });
  const STEP_LABELS = { evidara: 'Searching Evidara posts', lit: 'Searching the literature (Europe PMC, PubMed, OpenAlex, reviews, preprints)', trials: 'Searching registered trials (ClinicalTrials.gov)', media: 'Finding openly licensed images and videos (Wikimedia Commons)', claude: 'Claude', cap: 'Today\u2019s AI allowance', stop: 'Build paused', import: 'Turning studies into records (vectors + tags)' };
  let rescanId = null;
  const tCancel = h('button', { class: 'linkbtn', type: 'button', hidden: true, onclick: () => setRescan(null) }, 'Cancel rescan');
  const tTitle = h('h3', {}, 'Build notes on a topic');
  function setRescan(id, topic) { rescanId = id; tTitle.textContent = id ? 'Rescan this topic' : 'Build notes on a topic'; tGo.textContent = id ? 'Rescan now' : 'Build notes'; tCancel.hidden = !id; if (id) { tInput.value = topic || ''; topicCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); tInput.focus(); } }
  const tGo = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const topic = tInput.value.trim(); if (topic.length < 3) { toast('Type a topic'); return; }
    if (rescanId && !confirm('Rescan replaces this topic\u2019s records and notes with a fresh search and new notes. Continue?')) return;
    tGo.disabled = true; tGo.textContent = 'Building…'; tSteps.replaceChildren(); const rows = {}; const t0 = Date.now();
    const timer = h('p', { class: 'meta' }); const tick = setInterval(() => { timer.textContent = `${Math.round((Date.now() - t0) / 1000)} s · keep this tab open; it usually takes 2 to 10 minutes`; }, 1000); tSteps.after(timer);
    const onStep = (k, state, note) => { const sec = k.startsWith('s:'); const label = STEP_LABELS[k] || (sec ? (state === 'run' ? 'Writing: ' : state === 'done' ? 'Written: ' : 'Could not write: ') + String(note).replace(/:.*/, '') : '');
      const row = rows[k] ||= tSteps.appendChild(h('li', {}, h('span', { class: 'tl-dot' }), h('b', {}), h('span', { class: 'meta' })));
      row.className = 'tl-' + state; row.children[1].textContent = label || k; row.children[2].textContent = note && !sec ? ' · ' + note : sec && note.includes(':') ? ' · ' + note.replace(/^[^:]*:\s*/, '') : ''; };
    const TL = await import('./topiclab.js'); TL.busy(true);
    try { const { buildTopic } = TL; const set = await buildTopic({ topic, engine: tEng.value, depth: tDepth.value, setId: rescanId || undefined, onStep, onSet: st => { meta.sets.unshift({ id: st.id, name: st.name, n: 0, kind: 'topic' }); cur = st.id; drawSets(); } });
      const was = meta.sets.find(x => x.id === set.id); if (was) was.name = topic.slice(0, 120); if (rescanId) await api(`/records/sets/${set.id}`, { method: 'PATCH', body: { name: topic.slice(0, 120) } }).catch(() => {});
      history.replaceState(null, '', '#records/' + set.id); cur = set.id; toast(set.missing ? `${set.written} section${set.written === 1 ? '' : 's'} written, ${set.missing} still missing: open the topic later and press Continue building` : rescanId ? 'Topic rescanned' : 'Topic notes ready'); setRescan(null); drawSets(); drawSet(); }
    catch (e) { toast(e.message); } finally { TL.busy(false); clearInterval(tick); timer.remove(); showQuota(); tGo.disabled = false; tGo.textContent = rescanId ? 'Rescan now' : 'Build notes'; }
  } }, 'Build notes');
  tInput.addEventListener('keydown', e => { if (e.key === 'Enter') tGo.click(); });
  const topicCard = h('div', { class: 'card tl-build' }, tTitle,
    h('p', {}, 'Evidara searches its own posts, the research databases and ClinicalTrials.gov, reads the most relevant studies from the earliest to the latest, and builds a cited class on it: classification, timeline, what has been done and what is ongoing, body systems and how they interact from cells to community, responses to factors and conditions, nutrition and markers, daily habits with pros and cons, psychology and community, viewpoints and parallel angles, idea-to-practice roadmap, hidden gems, gaps, a learning path and quiz, with charts, interactive maps, diagrams, images and videos. Then you can chat with the topic.'),
    h('div', { class: 'row' }, tInput, tDepth, tEng, tGo, tCancel), tSteps,
    tQuota, h('p', { class: 'meta tl-cred', hidden: true }), h('p', { class: 'meta' }, 'Everything is found automatically and labelled as such: studies are not appraised or graded. The notes stay in your Records lab. Sections are written one after another; if an AI engine is busy, the build waits and retries, and a stopped build can be continued from the topic page.'));
  const keyCard = byokCard(() => { for (const sel of box.querySelectorAll('select[data-eng]')) { const o = [...sel.options].find(x => x.value === 'own'); if (o) o.textContent = getByok() ? `Your own AI key (${getByok().model})` : 'Your own AI key (set up below)'; } showQuota(); });
  tEng.dataset.eng = '1';
  async function showQuota() { try { const q = await api('/records/quota'); credInfo = q.credits || null;
    const c = credInfo, line = topicCard.querySelector('.tl-cred');
    for (const sel of box.querySelectorAll('select[data-eng]')) { const o = [...sel.options].find(x => x.value === 'credits'); if (o) { o.hidden = !c?.on; o.textContent = c?.on ? `Claude, with your Evidara credits (${c.perSection} a section, ${c.perAnswer} an answer)` : o.textContent; } if (sel.value === 'credits' && !c?.on) sel.value = 'free'; const v = localStorage.getItem(ENG_KEY); if (v === 'credits' && c?.on && sel.value !== 'credits') sel.value = 'credits'; }
    if (line) { line.hidden = !c?.on; if (c?.on) line.textContent = `Your Evidara credits: ${c.available} available (${c.earned} earned, ${c.spent} spent on Claude). ${c.leftToday} Claude writes left today.${!c.claude ? ' Claude is unavailable right now; no credits are used while it is down.' : !c.poolOpen ? ' This month\u2019s Claude pool is used up; it refills on the 1st.' : ''}`; }
    tQuota.textContent = `Topic builds left today: ${q.left} of ${q.builds} (rescans count as builds; resets 05:30 IST).${q.sections != null ? ` Sections you can still write today: ${Math.min(q.sections, 999)}${q.pool < 60 ? ` (Evidara\u2019s shared allowance is running low: ${q.pool} left for everyone)` : ''}.` : ''}${meta.best && !q.claude ? ' Claude is unavailable' + (q.claudeNote ? ': ' + q.claudeNote : '') + '; builds use the free engine.' : ''}`; } catch {} }
  showQuota();
  const setsBar = h('div', { class: 'row rl-sets' });
  const main = h('div', { class: 'rl-main' });
  box.append(hero, topicCard, keyCard, setsBar, main);

  const drawSets = () => setsBar.replaceChildren(
    ...meta.sets.map(s => h('button', { class: 'chip pick' + (s.id === cur ? ' on' : ''), type: 'button', 'aria-pressed': String(s.id === cur), onclick: () => { cur = s.id; history.replaceState(null, '', '#records/' + s.id); drawSets(); drawSet(); } }, `${s.kind === 'topic' ? 'Topic: ' : ''}${s.name} (${s.n})`)),
    h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const name = prompt('Name the new record set (no patient details):', 'My records'); if (name === null) return; try { const r = await api('/records/sets', { method: 'POST', body: { name } }); meta.sets.unshift({ id: r.id, name: r.name, n: 0 }); cur = r.id; drawSets(); drawSet(); } catch (e) { toast(e.message); } } }, '+ New set'));

  async function drawSet() {
    if (!cur) { main.replaceChildren(h('div', { class: 'empty' }, 'Create a record set to begin.')); return; }
    const set = meta.sets.find(s => s.id === cur);
    main.replaceChildren(h('p', { class: 'meta' }, 'Loading the set…'));
    let prof; try { prof = await api(`/records/sets/${cur}/profile`); } catch (e) { main.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
    if (set.n !== prof.set.n) { set.n = prof.set.n; drawSets(); } const isTopic = prof.set.kind === 'topic';

    // ---- import
    const ta = h('textarea', { rows: 6, placeholder: 'Paste records: a CSV with a header row, a JSON array, or one record per paragraph.\nExample CSV:\ncase,age_group,system,intervention,measures,outcome\n1,40-49,knee,ACL rehab 12 wk,ROM 120; pain score 2,returned to sport' });
    const fmt = h('select', { 'aria-label': 'Format' }, ...[['auto', 'Detect format'], ['csv', 'CSV'], ['json', 'JSON'], ['text', 'Text (one per paragraph)']].map(([v, t]) => h('option', { value: v }, t)));
    const file = h('input', { type: 'file', accept: '.csv,.json,.txt,.md,text/plain,text/csv,application/json', onchange: async e => { const f = e.target.files[0]; if (!f) return; if (f.size > 1.8e6) { toast('Files up to 1.8 MB; split larger ones'); return; } ta.value = await f.text(); if (/\.csv$/i.test(f.name)) fmt.value = 'csv'; else if (/\.json$/i.test(f.name)) fmt.value = 'json'; } });
    const add = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      if (!ta.value.trim()) { toast('Paste or choose records first'); return; }
      add.disabled = true; add.textContent = 'Reading and indexing…';
      try { const r = await api(`/records/sets/${cur}/items`, { method: 'POST', body: { raw: ta.value, format: fmt.value } }); toast(`Added ${r.added} record${r.added === 1 ? '' : 's'}${r.skipped.length ? `; skipped ${r.skipped.length} that looked identifying (rows ${r.skipped.slice(0, 8).join(', ')})` : ''}${r.unindexed ? `. ${r.unindexed} are searchable by keywords for now; meaning search fills in on your next import` : ''}`); ta.value = ''; drawSet(); drawSets(); }
      catch (e) { toast(e.message); } finally { add.disabled = false; add.textContent = 'Add to set'; }
    } }, 'Add to set');
    const importCard = h('details', { class: 'card rl-import', open: !set.n }, h('summary', {}, h('b', {}, 'Add records'), h('span', { class: 'meta' }, ' · ', h('span', { class: 'rl-count' }, String(set.n)), ' in this set (up to 3000)')),
      ta, h('div', { class: 'row' }, fmt, file, add),
      h('p', { class: 'meta' }, 'Each record is screened, tagged by physiological system, measured parameters (BP, HbA1c, VO2max, pain score…) and outcome (improved, unchanged, worsened), and indexed for similarity search.'));

    // ---- profile charts
    const P = prof.profile;
    const charts = set.n ? h('div', {},
      h('div', { class: 'grid two' }, chartCard('Records by physiological system', P.systems.map(x => ({ label: x.label, n: x.n }))), h('div', { class: 'card acard' }, h('h3', {}, 'Outcomes by system'), outcomeBars(P.outcomeBySystem))),
      h('div', { class: 'grid two' }, chartCard('Outcomes', P.outcomes), chartCard('Measured parameters', P.params, { empty: 'No measured values found yet' }))) : null;

    // ---- ask
    const q = h('textarea', { rows: 2, maxlength: 800, placeholder: isTopic ? 'Chat with this topic, e.g. Which interventions have the strongest evidence, and what are the trials testing now?' : 'Ask about your records, e.g. Which rehab protocols were followed by return to sport, and what measures differed?' });
    const sys = h('select', { 'aria-label': 'Physiological system' }, h('option', { value: '' }, 'All systems'), ...meta.systems.map(x => h('option', { value: x.key }, x.label)));
    const k = h('select', { 'aria-label': 'Records to retrieve' }, ...[6, 12, 18, 24].map(n => h('option', { value: n, selected: n === 12 }, `${n} records`)));
    const eng = h('select', { 'aria-label': 'Engine', 'data-eng': '1' }, ...engOpts(), h('option', { value: 'device' }, 'On this device (private)'));
    keepEng(eng); { const o = [...eng.options].find(x => x.value === 'credits'); if (o && credInfo?.on) { o.hidden = false; o.textContent = `Claude, with your Evidara credits (${credInfo.perSection} a section, ${credInfo.perAnswer} an answer)`; const v = localStorage.getItem(ENG_KEY); if (v === 'credits') eng.value = 'credits'; } }
    const out = h('div', { class: 'rl-out', 'aria-live': 'polite' });
    const go = h('button', { class: 'btn', type: 'button', onclick: () => ask() }, 'Ask');
    q.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ask(); });

    async function ask(text) {
      const question = (text || q.value).trim(); if (question.length < 8) { toast('Ask a full question'); return; }
      if (!set.n) { toast('Add records to this set first'); return; }
      q.value = question; go.disabled = true; out.replaceChildren(h('p', { class: 'meta' }, eng.value === 'own' ? `Retrieving records, then ${getByok() ? getByok().model : 'your model'} writes the answer with your own key…` : eng.value === 'credits' ? 'Retrieving records, drafting with the open models, then Claude checks every claim… this can take a minute.' : eng.value === 'best' ? 'Retrieving records, drafting with the open models, then Claude checks every claim… this can take a minute.' : 'Retrieving the closest records and writing a cited answer…'));
      try {
        let r;
        if (eng.value === 'device') {
          const s = await api('/records/search', { method: 'POST', body: { set: cur, question, system: sys.value, k: Number(k.value) } });
          const L = await import('./localai.js');
          const a = await L.ask({ question, sources: s.records.map(x => ({ title: `Record #${x.n}`, text: x.text })), mode: 'answer', level: 'advanced', onProgress: m => { out.firstChild && (out.firstChild.textContent = m); } });
          r = { answer: a.answer, followups: a.followups || [], records: s.records, profile: s.profile, engineLabel: a.model };
        } else if (eng.value === 'own') {
          const cfg = getByok(); if (!cfg) { keyCard.open = true; keyCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); throw new Error('Set up your own AI key first (the card “Your own AI key” is now open).'); }
          const s = await api('/records/ask', { method: 'POST', body: { set: cur, question, system: sys.value, k: Number(k.value), byok: 'prepare' } });
          let n = 0; const text = await callByok(s.prompt, { maxTokens: 6000, onText: t => { n += t.length; if (out.firstChild) out.firstChild.textContent = `${cfg.model} is writing… about ${Math.round(n / 6)} words`; } });
          const sp = splitFU(text); r = { answer: sp.answer, followups: sp.followups, records: s.records, profile: s.profile, engineLabel: `Your key · ${PROVIDERS[cfg.provider].label} · ${cfg.model}` };
        } else {
          const body = { set: cur, question, system: sys.value, k: Number(k.value), engine: eng.value };
          try { r = await api('/records/ask', { method: 'POST', body }); }
          catch (e) { if (eng.value !== 'credits' || !/credits and you have|enough credits|Claude is unavailable|pool is used up|switched off|Claude writes/i.test(e.message)) throw e;
            r = await api('/records/ask', { method: 'POST', body: { ...body, engine: 'free' } }); r.note = e.message.split('. ')[0] + '. The free engine answered instead.'; }
          if (r.note) toast(r.note); if (eng.value === 'credits') showQuota(); }
        const list = h('div', { class: 'rl-recs' }, ...r.records.map((x, i) => h('div', { class: 'rl-rec', id: 'rl-r' + (i + 1) },
          h('div', { class: 'row' }, h('b', {}, `[${i + 1}] Record #${x.n}`), h('span', { class: 'chip' }, meta.systems.find(s => s.key === x.system)?.label || 'Other'), x.outcome !== 'unknown' ? h('span', { class: 'chip ' + OUTC[x.outcome] }, x.outcome) : null,
            h('span', { class: 'meta' }, 'match ' + Math.round(x.score * 100) + '%'), h('span', { class: 'rl-sim' }, h('i', { style: `width:${Math.max(4, Math.round(x.score * 100))}%` }))),
          x.fields?.url ? h('p', {}, h('a', { href: x.fields.url, target: x.fields.url.startsWith('#') ? null : '_blank', rel: 'noopener noreferrer' }, x.fields.title || 'Open')) : null,
          h('p', {}, isTopic ? x.text.slice(0, 600) + (x.text.length > 600 ? '…' : '') : x.text), x.params.length ? h('p', { class: 'meta' }, 'Measures: ' + x.params.join(' · ')) : null)));
        const answerEl = await renderWithTables(r.answer, r.records, n => { const el = list.querySelector('#rl-r' + n); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); } });
        out.replaceChildren(
          h('div', { class: 'card' }, h('h3', {}, 'Answer'), answerEl,
            h('p', { class: 'meta' }, [r.engineLabel || r.model || (r.engine ? 'Engine: ' + r.engine : 'Evidara AI'), r.quality ? `quality ${r.quality.score}/100${r.quality.drafts?.length ? ' · drafts ' + r.quality.drafts.map(d => `${d.name} ${d.score}`).join(', ') : ''} (admins only)` : '', isTopic ? 'Found automatically, not appraised: check each citation.' : 'Retrospective, de-identified data: associations, not causes. Check each citation against the record.'].filter(Boolean).join(' · ')),
            r.followups?.length ? h('div', { class: 'chips followups' }, h('span', { class: 'meta' }, 'Ask next:'), ...r.followups.map(f => h('button', { type: 'button', class: 'chip pick', onclick: () => ask(f) }, f))) : null),
          isTopic ? null : h('div', { class: 'grid two' }, chartCard('Retrieved records by system', r.profile.systems.map(x => ({ label: x.label, n: x.n }))), h('div', { class: 'card acard' }, h('h3', {}, 'Outcomes in retrieved records'), outcomeBars(r.profile.outcomeBySystem))),
          h('div', { class: 'card' }, h('h3', {}, `Records used (${r.records.length})`), list));
      } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, e.message)); }
      finally { go.disabled = false; }
    }

    const del = h('button', { class: 'btn small ghost danger', type: 'button', onclick: async () => { if (!confirm(`Delete the set “${set.name}” and its ${set.n} records? This cannot be undone.`)) return; try { await api(`/records/sets/${cur}`, { method: 'DELETE' }); meta.sets = meta.sets.filter(s => s.id !== cur); cur = meta.sets[0]?.id || null; drawSets(); drawSet(); } catch (e) { toast(e.message); } } }, 'Delete set');
    // ---- set toolbar: rename, rescan (topics), manage records, delete
    const rename = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
      const name = prompt('Rename this set (no patient details):', set.name); if (name === null || !name.trim() || name.trim() === set.name) return;
      try { const r = await api(`/records/sets/${cur}`, { method: 'PATCH', body: { name: name.trim() } }); set.name = r.name; drawSets(); drawSet(); toast('Renamed'); } catch (e) { toast(e.message); } } }, 'Rename');
    const rescan = isTopic ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => setRescan(cur, prof.set.meta?.topic || set.name) }, 'Edit topic and rescan') : null;
    const recBox = h('div');
    const manage = h('details', { class: 'card rl-manage' }, h('summary', {}, h('b', {}, isTopic ? 'Browse the records in this topic' : 'Manage records'), h('span', { class: 'meta' }, ' · ', h('span', { class: 'rl-count' }, String(set.n)), ' records')), recBox);
    manage.addEventListener('toggle', () => { if (manage.open && !recBox.childNodes.length) drawRecords(); });
    let rOff = 0, rQ = '';
    async function drawRecords() {
      recBox.replaceChildren(h('p', { class: 'meta' }, 'Loading…'));
      let r; try { r = await api(`/records/sets/${cur}/items?offset=${rOff}&limit=25&q=${encodeURIComponent(rQ)}`); } catch (e) { recBox.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
      const search = h('input', { type: 'search', value: rQ, placeholder: 'Find records by words', 'aria-label': 'Find records' }); search.addEventListener('keydown', e => { if (e.key === 'Enter') { rQ = search.value.trim(); rOff = 0; drawRecords(); } });
      const clearAll = h('button', { class: 'btn small ghost danger', type: 'button', onclick: async () => { if (!confirm(`Remove all ${set.n} records from “${set.name}”?${isTopic ? ' Its notes are cleared too.' : ''} The set itself stays.`)) return; try { await api(`/records/sets/${cur}/items`, { method: 'DELETE' }); toast('All records removed'); drawSet(); drawSets(); } catch (e) { toast(e.message); } } }, 'Remove all records');
      const rows = r.items.map(it => {
        const view = h('p', {}, it.text.length > 400 ? it.text.slice(0, 400) + '…' : it.text);
        const row = h('div', { class: 'rl-rec' }, h('div', { class: 'row' }, h('b', {}, `Record #${it.n}`), h('span', { class: 'chip' }, meta.systems.find(x => x.key === it.system)?.label || 'Other'), it.outcome !== 'unknown' ? h('span', { class: 'chip ' + OUTC[it.outcome] }, it.outcome) : null, it.indexed ? null : h('span', { class: 'meta' }, 'keywords only'),
          isTopic ? null : h('button', { class: 'linkbtn', type: 'button', onclick: () => edit() }, 'Edit'),
          h('button', { class: 'linkbtn', type: 'button', onclick: async () => { if (!confirm(`Delete record #${it.n}?`)) return; try { await api(`/records/sets/${cur}/items/${it.n}`, { method: 'DELETE' }); set.n--; row.remove(); toast('Record deleted'); drawSets(); main.querySelectorAll('.rl-count').forEach(x => { x.textContent = String(set.n); }); } catch (e) { toast(e.message); } } }, 'Delete')), view);
        function edit() { const ta = h('textarea', { rows: 4 }, it.text); ta.value = it.text;
          const save = h('button', { class: 'btn small', type: 'button', onclick: async () => { save.disabled = true; try { const res = await api(`/records/sets/${cur}/items/${it.n}`, { method: 'PUT', body: { text: ta.value } }); Object.assign(it, res.record); toast('Saved and re-indexed'); drawRecords(); } catch (e) { toast(e.message); save.disabled = false; } } }, 'Save');
          view.replaceWith(h('div', { class: 'rl-edit' }, ta, h('div', { class: 'row' }, save, h('button', { class: 'linkbtn', type: 'button', onclick: () => drawRecords() }, 'Cancel')), h('p', { class: 'meta' }, 'Saving screens the record again, re-tags it and rebuilds its vector.'))); }
        return row; });
      const pager = h('div', { class: 'row' }, h('span', { class: 'meta' }, r.total ? `${rOff + 1}–${Math.min(rOff + 25, r.total)} of ${r.total}` : 'No records match'),
        rOff > 0 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { rOff = Math.max(0, rOff - 25); drawRecords(); } }, 'Previous') : null,
        rOff + 25 < r.total ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { rOff += 25; drawRecords(); } }, 'Next') : null);
      recBox.replaceChildren(h('div', { class: 'row' }, search, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { rQ = search.value.trim(); rOff = 0; drawRecords(); } }, 'Find'), set.n ? clearAll : null), h('div', { class: 'rl-recs' }, ...rows), pager);
    }
    const toolbar = h('div', { class: 'card rl-toolbar' }, h('div', {}, h('p', { class: 'meta' }, isTopic ? 'Topic set' : 'Record set'), h('h3', {}, set.name)), h('div', { class: 'row' }, rename, rescan, del));

    if (isTopic) {
      const T = await import('./topiclab.js');
      const dossier = prof.set.meta?.stats ? await T.renderDossier(prof.set.meta, { setId: cur, engine: () => tEng.value, renderWithTables, onRebuilt: () => drawSet(), profile: prof.profile, onAsk: text => { q.value = text; q.closest('.rl-ask')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); ask(text); } })
        : h('div', { class: 'empty' }, 'This topic is still being built, or the build stopped early. Build it again from the box above.');
      main.replaceChildren(toolbar, dossier, h('div', { class: 'card rl-ask' }, h('h3', {}, 'Chat with this topic'), q, h('div', { class: 'row' }, k, eng, go), h('p', { class: 'meta' }, `Answers come only from the ${set.n} studies, trials and posts in this topic, with citations. Ctrl+Enter to ask.`)), out, manage);
      return;
    }
    main.replaceChildren(toolbar, importCard, set.n ? manage : null,
      set.n ? h('div', { class: 'card rl-ask' }, h('h3', {}, 'Ask your records'), q, h('div', { class: 'row' }, sys, k, eng, go), h('p', { class: 'meta' }, 'Ctrl+Enter to ask. The closest records are found by meaning, not just words, then the AI answers only from them.')) : null,
      out, charts);
  }
  drawSets(); drawSet();
}
