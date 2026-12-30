// Records lab: pipe your own de-identified records (case notes, retrospective data, outcome tables) into Evidara, turn
// them into searchable vectors grouped by physiological system and clinical finding, then ask questions. A similarity
// search pulls the exact records first; the AI answers only from them and cites each one ([3] = record shown below).
// Engines: open models on Evidara's server (free), an open model running on this device (nothing leaves the browser
// after retrieval), and for admins "Best": several models draft and Claude checks every claim against the records.
// Nothing here is advice for an individual patient: records must be de-identified and are refused if they look otherwise.
import { h, toast } from './util.js';
import { barList } from './analytics.js';

const OUTC = { improved: 'ok', unchanged: 'warn', worsened: 'bad', unknown: '' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Answer with markdown tables: table blocks become real tables, everything else goes through Evidara's answer renderer.
async function renderWithTables(text, records, onCite) {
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
  const setsBar = h('div', { class: 'row rl-sets' });
  const main = h('div', { class: 'rl-main' });
  box.append(hero, setsBar, main);

  const drawSets = () => setsBar.replaceChildren(
    ...meta.sets.map(s => h('button', { class: 'chip pick' + (s.id === cur ? ' on' : ''), type: 'button', 'aria-pressed': String(s.id === cur), onclick: () => { cur = s.id; history.replaceState(null, '', '#records/' + s.id); drawSets(); drawSet(); } }, `${s.name} (${s.n})`)),
    h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const name = prompt('Name the new record set (no patient details):', 'My records'); if (name === null) return; try { const r = await api('/records/sets', { method: 'POST', body: { name } }); meta.sets.unshift({ id: r.id, name: r.name, n: 0 }); cur = r.id; drawSets(); drawSet(); } catch (e) { toast(e.message); } } }, '+ New set'));

  async function drawSet() {
    if (!cur) { main.replaceChildren(h('div', { class: 'empty' }, 'Create a record set to begin.')); return; }
    const set = meta.sets.find(s => s.id === cur);
    main.replaceChildren(h('p', { class: 'meta' }, 'Loading the set…'));
    let prof; try { prof = await api(`/records/sets/${cur}/profile`); } catch (e) { main.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
    set.n = prof.set.n;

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
    const importCard = h('details', { class: 'card rl-import', open: !set.n }, h('summary', {}, h('b', {}, 'Add records'), h('span', { class: 'meta' }, ` · ${set.n} in this set (up to 3000)`)),
      ta, h('div', { class: 'row' }, fmt, file, add),
      h('p', { class: 'meta' }, 'Each record is screened, tagged by physiological system, measured parameters (BP, HbA1c, VO2max, pain score…) and outcome (improved, unchanged, worsened), and indexed for similarity search.'));

    // ---- profile charts
    const P = prof.profile;
    const charts = set.n ? h('div', {},
      h('div', { class: 'grid two' }, chartCard('Records by physiological system', P.systems.map(x => ({ label: x.label, n: x.n }))), h('div', { class: 'card acard' }, h('h3', {}, 'Outcomes by system'), outcomeBars(P.outcomeBySystem))),
      h('div', { class: 'grid two' }, chartCard('Outcomes', P.outcomes), chartCard('Measured parameters', P.params, { empty: 'No measured values found yet' }))) : null;

    // ---- ask
    const q = h('textarea', { rows: 2, maxlength: 800, placeholder: 'Ask about your records, e.g. Which rehab protocols were followed by return to sport, and what measures differed?' });
    const sys = h('select', { 'aria-label': 'Physiological system' }, h('option', { value: '' }, 'All systems'), ...meta.systems.map(x => h('option', { value: x.key }, x.label)));
    const k = h('select', { 'aria-label': 'Records to retrieve' }, ...[6, 12, 18, 24].map(n => h('option', { value: n, selected: n === 12 }, `${n} records`)));
    const eng = h('select', { 'aria-label': 'Engine' }, h('option', { value: 'free' }, 'Evidara AI (open models)'), h('option', { value: 'device' }, 'On this device (private)'), meta.best ? h('option', { value: 'best', selected: true }, 'Best: Claude + all models (admin)') : null);
    const out = h('div', { class: 'rl-out', 'aria-live': 'polite' });
    const go = h('button', { class: 'btn', type: 'button', onclick: () => ask() }, 'Ask');
    q.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ask(); });

    async function ask(text) {
      const question = (text || q.value).trim(); if (question.length < 8) { toast('Ask a full question'); return; }
      if (!set.n) { toast('Add records to this set first'); return; }
      q.value = question; go.disabled = true; out.replaceChildren(h('p', { class: 'meta' }, eng.value === 'best' ? 'Retrieving records, drafting with the open models, then Claude checks every claim… this can take a minute.' : 'Retrieving the closest records and writing a cited answer…'));
      try {
        let r;
        if (eng.value === 'device') {
          const s = await api('/records/search', { method: 'POST', body: { set: cur, question, system: sys.value, k: Number(k.value) } });
          const L = await import('./localai.js');
          const a = await L.ask({ question, sources: s.records.map(x => ({ title: `Record #${x.n}`, text: x.text })), mode: 'answer', level: 'advanced', onProgress: m => { out.firstChild && (out.firstChild.textContent = m); } });
          r = { answer: a.answer, followups: a.followups || [], records: s.records, profile: s.profile, engineLabel: a.model };
        } else r = await api('/records/ask', { method: 'POST', body: { set: cur, question, system: sys.value, k: Number(k.value), engine: eng.value } });
        const list = h('div', { class: 'rl-recs' }, ...r.records.map((x, i) => h('div', { class: 'rl-rec', id: 'rl-r' + (i + 1) },
          h('div', { class: 'row' }, h('b', {}, `[${i + 1}] Record #${x.n}`), h('span', { class: 'chip' }, meta.systems.find(s => s.key === x.system)?.label || 'Other'), x.outcome !== 'unknown' ? h('span', { class: 'chip ' + OUTC[x.outcome] }, x.outcome) : null,
            h('span', { class: 'meta' }, 'match ' + Math.round(x.score * 100) + '%'), h('span', { class: 'rl-sim' }, h('i', { style: `width:${Math.max(4, Math.round(x.score * 100))}%` }))),
          h('p', {}, x.text), x.params.length ? h('p', { class: 'meta' }, 'Measures: ' + x.params.join(' · ')) : null)));
        const answerEl = await renderWithTables(r.answer, r.records, n => { const el = list.querySelector('#rl-r' + n); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); } });
        out.replaceChildren(
          h('div', { class: 'card' }, h('h3', {}, 'Answer'), answerEl,
            h('p', { class: 'meta' }, [r.engineLabel || r.model || (r.engine ? 'Engine: ' + r.engine : 'Evidara AI'), r.quality ? `quality ${r.quality.score}/100${r.quality.drafts?.length ? ' · drafts ' + r.quality.drafts.map(d => `${d.name} ${d.score}`).join(', ') : ''} (admins only)` : '', 'Retrospective, de-identified data: associations, not causes. Check each citation against the record.'].filter(Boolean).join(' · ')),
            r.followups?.length ? h('div', { class: 'chips followups' }, h('span', { class: 'meta' }, 'Ask next:'), ...r.followups.map(f => h('button', { type: 'button', class: 'chip pick', onclick: () => ask(f) }, f))) : null),
          h('div', { class: 'grid two' }, chartCard('Retrieved records by system', r.profile.systems.map(x => ({ label: x.label, n: x.n }))), h('div', { class: 'card acard' }, h('h3', {}, 'Outcomes in retrieved records'), outcomeBars(r.profile.outcomeBySystem))),
          h('div', { class: 'card' }, h('h3', {}, `Records used (${r.records.length})`), list));
      } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, e.message)); }
      finally { go.disabled = false; }
    }

    const del = h('button', { class: 'linkbtn', type: 'button', onclick: async () => { if (!confirm(`Delete the set “${set.name}” and its ${set.n} records? This cannot be undone.`)) return; try { await api(`/records/sets/${cur}`, { method: 'DELETE' }); meta.sets = meta.sets.filter(s => s.id !== cur); cur = meta.sets[0]?.id || null; drawSets(); drawSet(); } catch (e) { toast(e.message); } } }, 'Delete this set');
    main.replaceChildren(importCard,
      set.n ? h('div', { class: 'card rl-ask' }, h('h3', {}, 'Ask your records'), q, h('div', { class: 'row' }, sys, k, eng, go), h('p', { class: 'meta' }, 'Ctrl+Enter to ask. The closest records are found by meaning, not just words, then the AI answers only from them.')) : null,
      out, charts, h('p', { class: 'meta' }, del));
  }
  drawSets(); drawSet();
}
