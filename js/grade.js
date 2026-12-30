// GRADE certainty worksheet: the group's own judgement of a body of evidence, one outcome at a time.
// Follows the GRADE Handbook (Schünemann, Brożek, Guyatt, Oxman, eds., updated October 2013): randomised trials start
// at high certainty and observational studies at low; five domains can rate down (−1 serious, −2 very serious) and
// three can rate up. Evidara does the arithmetic and lays it out; the judgements are the group's, never automatic.
import { h } from './util.js';

export const DOWN = [
  ['rob', 'Risk of bias', 'Limitations in design or conduct (allocation, blinding, missing data, selective reporting).'],
  ['inc', 'Inconsistency', 'Results differ across studies more than chance would explain.'],
  ['ind', 'Indirectness', 'Population, intervention, comparator or outcome differ from the question.'],
  ['imp', 'Imprecision', 'Few participants or events; the confidence interval includes important benefit and harm.'],
  ['pub', 'Publication bias', 'Small or industry-funded studies missing, or a funnel that suggests it.'],
];
export const UP = [
  ['large', 'Large effect', 'A large or very large effect (e.g. relative risk above 2 or below 0.5).', 2],
  ['dose', 'Dose–response', 'A dose–response gradient.', 1],
  ['conf', 'Plausible confounding', 'All plausible confounding would reduce the effect shown, or suggest a spurious one.', 1],
];
export const LEVELS = ['', 'Very low', 'Low', 'Moderate', 'High'];
const MEANING = ['', 'The true effect is likely to be substantially different from the estimate.', 'The true effect may be substantially different from the estimate.', 'The true effect is likely to be close to the estimate, but may be substantially different.', 'The true effect is very likely close to the estimate.'];
export const symbols = n => '\u2295'.repeat(n) + '\u25ef'.repeat(4 - n);
const RCT = /randomi[sz]ed|\bRCT\b|controlled trial/i;

// Starting level from the studies chosen for the outcome: high when they are randomised trials (or reviews of them).
export function autoStart(designs) {
  if (!designs.length) return 4;
  return designs.some(d => RCT.test(d) || /systematic review|meta-analys/i.test(d)) ? 4 : 2;
}
export function certainty(o, designs = []) {
  const start = o.start === 'high' ? 4 : o.start === 'low' ? 2 : autoStart(designs);
  const down = DOWN.reduce((s, [k]) => s + (Number(o.down?.[k]) || 0), 0);
  const up = UP.reduce((s, [k]) => s + (Number(o.up?.[k]) || 0), 0);
  const level = Math.max(1, Math.min(4, start - down + up));
  const why = [
    ...DOWN.filter(([k]) => Number(o.down?.[k])).map(([k, l]) => `${l} ${o.down[k] === 2 || o.down[k] === '2' ? '\u22122' : '\u22121'}`),
    ...UP.filter(([k]) => Number(o.up?.[k])).map(([k, l]) => `${l} +${o.up[k]}`),
  ];
  return { start, down, up, level, label: LEVELS[level], meaning: MEANING[level], why };
}
export const blankOutcome = () => ({ name: '', keys: [], start: 'auto', down: {}, up: {}, note: '' });

// Rows for the handout / CSV: Outcome · Studies · Start · Rated down · Rated up · Certainty.
export function gradeRows(outcomes, recOf) {
  return outcomes.filter(o => o.name || o.keys.length).map(o => {
    const recs = o.keys.map(recOf).filter(Boolean), c = certainty(o, recs.map(r => r.design || ''));
    return [o.name || '(unnamed outcome)', `${recs.length} ${recs.length === 1 ? 'study' : 'studies'}${recs.length ? ': ' + recs.map(r => r.short).join('; ') : ''}`,
      LEVELS[c.start], DOWN.filter(([k]) => Number(o.down?.[k])).map(([k, l]) => `${l} (\u2212${o.down[k]})`).join('; ') || 'None',
      UP.filter(([k]) => Number(o.up?.[k])).map(([k, l]) => `${l} (+${o.up[k]})`).join('; ') || 'None', `${symbols(c.level)} ${c.label}`, o.note || ''];
  });
}
export const GRADE_HEAD = ['Outcome', 'Studies', 'Starts at', 'Rated down', 'Rated up', 'Certainty', 'Group notes'];
export const GRADE_CREDIT = 'Certainty ratings are the group\u2019s own judgements, laid out with the GRADE approach (GRADE Handbook, Sch\u00fcnemann, Bro\u017cek, Guyatt and Oxman, eds., updated October 2013). Evidara does not grade the evidence.';

// The worksheet. papers: [{ key, short, design }]; outcomes is mutated in place and onChange() saves.
export function gradeWorksheet(outcomes, papers, onChange) {
  const box = h('div', { class: 'gr-box' });
  const sel = (val, opts, label, on) => { const s = h('select', { 'aria-label': label }, ...opts.map(([v, l]) => h('option', { value: v }, l))); s.value = String(val ?? opts[0][0]); s.onchange = () => on(s.value); return s; };
  function draw() {
    const cards = outcomes.map((o, i) => {
      const designs = o.keys.map(k => papers.find(p => p.key === k)?.design || '');
      const c = certainty(o, designs);
      const name = h('input', { type: 'text', maxlength: 140, placeholder: 'Outcome, e.g. Pain at 3 months', 'aria-label': 'Outcome name' }); name.value = o.name;
      name.oninput = () => { o.name = name.value; onChange(); };
      const note = h('textarea', { rows: 2, maxlength: 600, placeholder: 'Why the group rated it this way (footnotes for the table)', 'aria-label': 'Notes' }); note.value = o.note || '';
      note.oninput = () => { o.note = note.value; onChange(); };
      const set = (grp, k, v) => { o[grp] = { ...o[grp], [k]: Number(v) }; onChange(); draw(); };
      return h('div', { class: 'gr-out card' },
        h('div', { class: 'gr-top' }, name, h('div', { class: 'gr-res gr-l' + c.level, title: c.meaning }, h('b', { 'aria-hidden': 'true' }, symbols(c.level)), h('span', {}, c.label)),
          h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Remove this outcome', onclick: () => { outcomes.splice(i, 1); onChange(); draw(); } }, 'Remove')),
        h('p', { class: 'meta tiny' }, c.meaning),
        papers.length ? h('fieldset', { class: 'gr-papers' }, h('legend', {}, 'Studies that measured it'),
          ...papers.map(p => { const cb = h('input', { type: 'checkbox', checked: o.keys.includes(p.key) }); cb.onchange = () => { o.keys = cb.checked ? [...o.keys, p.key] : o.keys.filter(k => k !== p.key); onChange(); draw(); };
            return h('label', { class: 'gr-paper' }, cb, ` ${p.short}`, h('span', { class: 'meta tiny' }, ` \u00b7 ${p.design || 'design not stated'}`)); }))
          : h('p', { class: 'meta' }, 'Add papers to the session to choose which ones measured this outcome.'),
        h('div', { class: 'gr-grid' },
          h('label', { class: 'gr-f' }, h('span', {}, 'Starts at'), sel(o.start, [['auto', `Automatic: ${LEVELS[autoStart(designs)]}`], ['high', 'High (randomised trials)'], ['low', 'Low (observational studies)']], 'Starting certainty', v => { o.start = v; onChange(); draw(); })),
          ...DOWN.map(([k, l, d]) => h('label', { class: 'gr-f', title: d }, h('span', {}, l), sel(o.down?.[k] || 0, [['0', 'Not serious'], ['1', 'Serious (\u22121)'], ['2', 'Very serious (\u22122)']], l, v => set('down', k, v)))),
          ...UP.map(([k, l, d, max]) => h('label', { class: 'gr-f', title: d }, h('span', {}, l), sel(o.up?.[k] || 0, [['0', 'No'], ['1', 'Yes (+1)'], ...(max > 1 ? [['2', 'Very large (+2)']] : [])], l, v => set('up', k, v))))),
        c.up && c.start === 4 ? h('p', { class: 'meta tiny' }, 'GRADE usually rates up only observational evidence; trials that start high rarely move up.') : null,
        note);
    });
    box.replaceChildren(
      h('p', { class: 'meta' }, 'For each outcome the group discusses, pick the studies that measured it and rate the five reasons to trust it less and the three to trust it more. Hover a heading for what it means.'),
      ...cards,
      h('button', { class: 'btn small', type: 'button', onclick: () => { outcomes.push(blankOutcome()); onChange(); draw(); } }, '+ Add an outcome'),
      h('p', { class: 'meta tiny' }, GRADE_CREDIT));
  }
  draw();
  return box;
}
