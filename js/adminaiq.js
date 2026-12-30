// Admin: "AI quality". Every Evidara AI answer is given the same quality brief whichever engine answers (Claude, Gemma,
// gpt-oss, Groq, OpenRouter) and scored by the same plain checks (worker/src/qfilter.js). This tab shows those scores,
// where answers fall short, suggestions counted from the logs, the filter settings, and a checker for any answer.
// Scores are rule-based checks, not a judgement of medical truth: a high score means complete and well-cited, and a
// person still has to read the answer.
import { h, toast, csvField } from './util.js';

// Downloads: the whole log as JSON, or its rows as a spreadsheet (CSV).
const dl = (name, text, type) => { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
const toCsv = rows => ['at,route,mode,intent,engine,score,score_before_repair,repaired,failed_checks,words,question', ...rows.map(r => [r.at, r.route, r.mode, r.intent, r.engine, r.score, r.score0, r.retried ? 'yes' : 'no', (r.failed || []).join(' '), r.words, r.question].map(csvField).join(','))].join('\r\n');
const saveFiles = (d, base) => { dl(base + '.json', JSON.stringify(d, null, 1), 'application/json'); dl(base + '.csv', '\ufeff' + toCsv(d.rows || []), 'text/csv'); };
import { barList } from './analytics.js';

const fmt = n => Number(n || 0).toLocaleString();
const tone = s => s == null ? '' : s >= 80 ? 'ok' : s >= 60 ? 'warn' : 'bad';
const scoreChip = s => h('span', { class: 'chip aiq-score ' + tone(s) }, s == null ? '—' : String(s));

export async function aiqPanel(box) {
  const { api } = await import('./backend.js');
  let days = 30, d;
  const load = async () => {
    box.replaceChildren(h('p', { class: 'meta' }, 'Reading answer scores…'));
    try { d = await api('/admin/aiq?days=' + days); d.saves = (await api('/admin/aiq/saves').catch(() => ({ saves: [] }))).saves; } catch (e) { box.replaceChildren(h('div', { class: 'empty' }, e.message.includes('404') || /not found/i.test(e.message) ? 'The AI quality service is not on the server yet. It arrives with the next server update.' : e.message)); return; }
    draw();
  };
  const label = id => d.intents.find(x => x.id === id)?.label || id;

  function draw() {
    const cfg = structuredClone(d.config);
    const kpi = (t, v, sub, cls = '') => h('div', { class: 'rcard stat' }, h('div', { class: 'meta' }, t), h('div', { class: 'bignum ' + cls }, v), sub ? h('div', { class: 'meta' }, sub) : null);
    const SEV = { high: ['Act now', 'bad'], medium: ['Improve', 'warn'], idea: ['Idea', 'ok'] };

    // ---- settings (applied to every engine)
    const thr = h('input', { type: 'number', min: 0, max: 100, value: cfg.threshold, class: 'aiq-thr', 'aria-label': 'Repair threshold' });
    const onT = h('input', { type: 'checkbox', checked: cfg.on }), retryT = h('input', { type: 'checkbox', checked: cfg.retry });
    const extras = {};
    const intentRows = d.intents.map(it => {
      const st = cfg.intents[it.id] || { on: true, extra: '' };
      const on = h('input', { type: 'checkbox', checked: st.on !== false, disabled: it.id === 'general' });
      const ta = h('textarea', { rows: 2, maxlength: 800, placeholder: 'Extra instructions for this kind of question (optional)' }, st.extra || '');
      extras[it.id] = { on, ta };
      const stat = d.byIntent.find(x => x.key === it.id);
      return h('details', { class: 'aiq-intent' },
        h('summary', {}, h('b', {}, it.label), ' ', stat ? h('span', { class: 'meta' }, `${fmt(stat.n)} answers · avg `) : h('span', { class: 'meta' }, 'no answers yet'), stat ? scoreChip(stat.avg) : null),
        h('div', { class: 'aiq-ibody' },
          it.id !== 'general' ? h('label', { class: 'aiq-chk' }, on, ' Use this filter') : null,
          it.pattern ? h('p', { class: 'meta' }, 'Detected by words such as: ', h('code', {}, it.pattern.replace(/\\b|\\s\*|\\w\*|\(\?:|[()^$?]/g, '').split('|').slice(0, 10).join(', '))) : h('p', { class: 'meta' }, 'Used when no other filter fits.'),
          h('p', { class: 'meta' }, h('b', {}, 'Sections: '), it.sections.join(' · ')),
          it.rule ? h('p', { class: 'meta' }, h('b', {}, 'Rule: '), it.rule) : null,
          h('p', { class: 'meta' }, h('b', {}, 'Must cover: '), it.checks.map(c => c.label).join(' · ')),
          ta));
    });
    const save = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const body = { on: onT.checked, retry: retryT.checked, threshold: Number(thr.value), intents: {} };
      for (const [id, x] of Object.entries(extras)) body.intents[id] = { on: x.on.checked, extra: x.ta.value.trim() };
      save.disabled = true;
      try { const r = await api('/admin/aiq/config', { method: 'PUT', body }); d.config = r.config; toast('AI quality filter saved. It applies to the next answer from every engine.'); }
      catch (e) { toast(e.message); } finally { save.disabled = false; }
    } }, 'Save filter settings');

    // ---- suggestions: one click adds the fix line to that filter's extra instructions (then Save)
    const sugg = d.suggestions.length ? d.suggestions.map(s => h('div', { class: 'ins-item' }, h('span', { class: 'chip ' + SEV[s.sev][1] }, SEV[s.sev][0]),
      h('div', { class: 'ins-txt' }, h('b', {}, s.text), s.add ? h('p', { class: 'meta' }, 'Suggested instruction: ', h('i', {}, s.add)) : null),
      s.add && extras[s.intent] ? h('button', { class: 'btn small ghost', type: 'button', onclick: e => {
        const ta = extras[s.intent].ta; if (!ta.value.includes(s.add)) ta.value = (ta.value.trim() + ' ' + s.add).trim();
        ta.closest('details').open = true; e.target.textContent = 'Added: save below'; e.target.disabled = true;
      } }, 'Add to filter') : null))
      : [h('p', { class: 'meta' }, d.n < 5 ? 'Suggestions appear once at least 5 answers of a kind have been scored.' : 'No weak spots found in this period.')];

    // ---- checker: paste a question (and optionally any answer, from any model) to see the brief and the score
    const cq = h('input', { type: 'text', placeholder: 'A question, e.g. Does creatine improve sprint performance in footballers?', maxlength: 800 });
    const ca = h('textarea', { rows: 6, placeholder: 'Optional: paste an answer from any AI model or person to score it' });
    const cmode = h('select', {}, ...[['answer', 'Evidence answer (sections)'], ['review', 'Review discussion'], ['study', 'Single-study chat'], ['chat', 'Notebook chat']].map(([v, t]) => h('option', { value: v }, t)));
    const csrc = h('input', { type: 'number', min: 0, max: 50, value: 5, class: 'aiq-thr', 'aria-label': 'Number of sources given' });
    const cwords = h('input', { type: 'number', min: 0, max: 3000, value: 450, class: 'aiq-thr', 'aria-label': 'Word target' });
    const cout = h('div', { class: 'aiq-out', 'aria-live': 'polite' });
    const check = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      check.disabled = true; cout.replaceChildren(h('p', { class: 'meta' }, 'Checking…'));
      try {
        const r = await api('/admin/aiq/check', { method: 'POST', body: { question: cq.value, answer: ca.value, mode: cmode.value, sources: Number(csrc.value), words: Number(cwords.value), citations: cmode.value !== 'study' && cmode.value !== 'chat' && Number(csrc.value) > 0 } });
        cout.replaceChildren(
          h('p', {}, 'Detected type: ', h('b', {}, label(r.intent)), r.keyTerms.length ? h('span', { class: 'meta' }, ' · key terms: ' + r.keyTerms.join(', ')) : null),
          h('details', {}, h('summary', {}, 'The brief every engine receives'), h('pre', { class: 'aiq-pre' }, r.brief)),
          r.score ? h('div', {}, h('p', {}, 'Score ', scoreChip(r.score.score), h('span', { class: 'meta' }, ` · ${r.score.words} words`)),
            h('ul', { class: 'aiq-checks' }, ...r.score.checks.map(c => h('li', { class: c.pass ? 'pass' : 'fail' }, c.pass ? '✓ ' : '✗ ', c.label, c.note ? h('span', { class: 'meta' }, ' · ' + c.note) : null)))) : null);
      } catch (e) { cout.replaceChildren(h('p', { class: 'meta' }, e.message)); } finally { check.disabled = false; }
    } }, 'Check');

    const range = h('select', { 'aria-label': 'Period', onchange: e => { days = Number(e.target.value); load(); } }, ...[7, 30, 90].map(n => h('option', { value: n, selected: n === days }, `Last ${n} days`)));
    box.replaceChildren(
      h('div', { class: 'rhead' }, h('h2', {}, 'AI quality'), h('div', { class: 'row' }, range, h('button', { class: 'btn ghost small', type: 'button', onclick: load }, 'Refresh'))),
      h('p', { class: 'meta' }, 'Every AI answer gets the same brief for its kind of question, whichever engine answers, and the same scorecard. Scores come from plain checks (valid citations, required sections, must-cover items, length, on-topic). They measure completeness and citation hygiene, not medical truth.'),
      h('div', { class: 'grid statgrid' },
        kpi('Answers scored', fmt(d.n)), kpi('Average score', d.avg ?? '—', null, tone(d.avg)), kpi('Below 60', fmt(d.low), d.n ? Math.round(100 * d.low / d.n) + '% of answers' : null),
        kpi('Repaired', fmt(d.retried.n), d.retried.n ? `${d.retried.improved} improved · avg +${d.retried.gain} points` : 'none yet')),
      h('div', { class: 'card ins-list' }, h('h3', {}, 'Suggestions from the scores'), ...sugg),
      h('div', { class: 'grid two' },
        h('div', { class: 'card acard' }, h('h3', {}, 'Average score by engine'), barList(d.byEngine.map(x => ({ label: `${x.key || 'unknown'} (${x.n})`, n: x.avg })), { empty: 'No answers yet' })),
        h('div', { class: 'card acard' }, h('h3', {}, 'Average score by question type'), barList(d.byIntent.map(x => ({ label: `${label(x.key)} (${x.n})`, n: x.avg })), { empty: 'No answers yet' }))),
      h('div', { class: 'grid two' },
        h('div', { class: 'card acard' }, h('h3', {}, 'Checks failed most'), barList(d.fails.map(x => ({ label: `${x.label} · ${x.pct}%`, n: x.n })), { empty: 'No failed checks' })),
        h('div', { class: 'card acard' }, h('h3', {}, 'Daily average'), barList(d.byDay.slice(-14).reverse().map(x => ({ label: `${x.d} (${x.n})`, n: x.avg })), { max: 14, empty: 'No answers yet' }))),
      h('div', { class: 'card' }, h('h3', {}, 'Lowest-scoring answers'),
        d.lowest.length ? h('div', { class: 'aiq-low' }, ...d.lowest.map(r => h('div', { class: 'aiq-lrow' }, scoreChip(r.score),
          h('div', {}, h('b', {}, r.question || '(no question text)'), h('p', { class: 'meta' }, `${label(r.intent)} · ${r.engine || 'engine unknown'} · ${new Date(r.at).toLocaleString()}${r.retried ? ` · repaired from ${r.score0}` : ''}`),
            h('p', { class: 'meta' }, 'Missed: ' + (r.failed.map(f => d.checks.find(c => c.id === f)?.label || f).join(' · ') || 'nothing')))))) : h('p', { class: 'meta' }, 'No answers under 70 in this period.')),
      h('div', { class: 'card' }, h('h3', {}, 'Filter settings'),
        h('div', { class: 'aiq-set' }, h('label', { class: 'aiq-chk' }, onT, ' Give every engine the quality brief'), h('label', { class: 'aiq-chk' }, retryT, ' Repair answers that score below '), thr,
          h('span', { class: 'meta' }, '(one extra pass on the free engine, from the same daily budget)')),
        h('div', { class: 'aiq-intents' }, ...intentRows), h('div', { class: 'row' }, save)),
      h('div', { class: 'card' }, h('h3', {}, 'Quality checker'), h('p', { class: 'meta' }, 'See which filter a question gets and the exact brief sent to every engine. Paste an answer from any AI model to score it the same way.'),
        cq, h('div', { class: 'aiq-set' }, cmode, h('label', { class: 'meta' }, 'Sources given ', csrc), h('label', { class: 'meta' }, 'Word target ', cwords)), ca, h('div', { class: 'row' }, check), cout),
      h('div', { class: 'card' }, h('h3', {}, 'Saved logs'),
        h('p', { class: 'meta' }, 'The score log runs one calendar month at a time. On the 1st, last month is saved here and the log starts fresh. Saved copies keep every score and question but no member ids. Settings are never reset.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { try { saveFiles(await api('/admin/aiq/export'), 'evidara-ai-quality-current-' + new Date().toISOString().slice(0, 10)); } catch (e) { toast(e.message); } } }, 'Download current log'),
          h('button', { class: 'btn small', type: 'button', onclick: async () => { if (!confirm('Save the current score log, then start a fresh one? The saved copy stays below.')) return; try { const r = await api('/admin/aiq/reset', { method: 'POST' }); toast(r.saved ? `Saved ${r.n} scores as “${r.label}” and started a fresh log` : 'The log was already empty; nothing to save'); load(); } catch (e) { toast(e.message); } } }, 'Save & reset now')),
        d.saves.length ? h('div', { class: 'aiq-low' }, ...d.saves.map(sv => h('div', { class: 'aiq-lrow' }, scoreChip(sv.avg),
          h('div', {}, h('b', {}, sv.label), h('p', { class: 'meta' }, `${fmt(sv.n)} answers · ${sv.firstAt.slice(0, 10)} to ${sv.lastAt.slice(0, 10)} · saved ${new Date(sv.at).toLocaleString()}${sv.byWho === 'auto' ? ' (monthly)' : ' by ' + sv.byWho} · ${sv.summary?.low ?? 0} below 60 · ${sv.summary?.retried ?? 0} repaired`),
            h('button', { class: 'linkbtn', type: 'button', onclick: async () => { try { saveFiles(await api('/admin/aiq/saves/' + encodeURIComponent(sv.id)), 'evidara-ai-quality-' + sv.label.replace(/[^\w-]+/g, '_')); } catch (e) { toast(e.message); } } }, 'Download (JSON + CSV)')))))
          : h('p', { class: 'meta' }, 'No saved logs yet.')));
  }
  load();
}
