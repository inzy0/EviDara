// Member reviews of a study: one structured review per signed-in member (five domain ratings, an overall verdict,
// a summary, strengths, concerns and a conflict-of-interest declaration), shown beside Evidara's automatic score.
// Verified healthcare members are marked. This is community review, not journal peer review, and says so.
import { h, toast } from './util.js';

const DOMAINS = [
  ['question', 'Research question', 'Clear, relevant and answerable'],
  ['methods', 'Methods & design', 'Design fits the question; bias controlled'],
  ['analysis', 'Analysis', 'Appropriate statistics, correctly applied'],
  ['reporting', 'Reporting & transparency', 'Complete, registered, data available'],
  ['conclusions', 'Conclusions', 'Supported by the results, not overstated'],
];
const VERDICTS = [['sound', 'Sound'], ['sound with caveats', 'Sound with caveats'], ['serious concerns', 'Serious concerns'], ['unreliable', 'Unreliable']];
const vCls = v => v === 'sound' ? 'ok' : v === 'unreliable' || v === 'serious concerns' ? 'warn' : '';
const lines = s => String(s || '').split('\n').map(x => x.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);

export function reviewsCard({ key, title, design, autoQ }) {
  const el = h('div', { class: 'card revcard' });
  const head = h('div', {}, h('h3', {}, 'Member reviews'),
    h('p', { class: 'meta' }, 'Structured reviews by Evidara members who read the full paper, with their declared conflicts of interest. Community review, not journal peer review. Verified healthcare members are marked ✓.'));
  if (!key) { el.append(head, h('p', { class: 'meta' }, 'Reviews are kept for studies that have a PMCID, PMID or DOI. Uploaded manuscripts are never stored on Evidara, so they cannot be reviewed here.')); return el; }
  const sumBox = h('div', {}), listBox = h('div', {}), formBox = h('div', {});
  el.append(head, sumBox, formBox, listBox);
  let B = null, data = null;

  const bar = (v) => h('div', { class: 'valbar' }, h('i', { style: `width:${v == null ? 0 : v / 5 * 100}%` }));
  function drawSummary() {
    const s = data.summary;
    if (!s.n) { sumBox.replaceChildren(h('p', { class: 'meta' }, 'No member reviews yet. Be the first to review this study.'), autoQ != null ? h('p', { class: 'meta' }, `Evidara's automatic Validity Index for comparison: ${autoQ}/100.`) : null); return; }
    sumBox.replaceChildren(h('div', { class: 'revsum' },
      h('div', { class: 'revsum-n' }, h('b', {}, String(s.n)), h('span', { class: 'meta' }, ` review${s.n === 1 ? '' : 's'} · ${s.verified} verified`)),
      h('div', { class: 'chips' }, ...VERDICTS.filter(([v]) => s.verdicts[v]).map(([v, l]) => h('span', { class: 'chip ' + vCls(v) }, `${l}: ${s.verdicts[v]}`))),
      h('div', { class: 'revdoms' }, ...DOMAINS.map(([d, l]) => h('div', { class: 'revdom' }, h('div', { class: 'valdim-top' }, h('span', {}, l), h('b', {}, s.means[d] == null ? '—' : `${s.means[d]} / 5`)), bar(s.means[d])))),
      autoQ != null ? h('p', { class: 'meta' }, `Evidara's automatic Validity Index: ${autoQ}/100. Members' ratings and the automatic checks are shown side by side and never averaged together.`) : null));
  }
  function reviewEl(r) {
    const helpful = h('button', { class: 'btn small ghost' + (r.votedHelpful ? ' on' : ''), type: 'button', disabled: r.mine, onclick: () => act(r, 'helpful') }, `👍 Helpful · ${r.helpful}`);
    return h('article', { class: 'revitem' + (r.mine ? ' mine' : '') },
      h('div', { class: 'revitem-head' }, h('b', {}, r.name || 'Member'), r.verified ? h('span', { class: 'chip ok', title: 'Verified healthcare member' }, '✓ verified') : null,
        r.roleTitle ? h('span', { class: 'meta' }, ' · ' + r.roleTitle) : null, r.memberId ? h('span', { class: 'meta' }, ' · ' + r.memberId) : null,
        h('span', { class: 'meta' }, ` · ${String(r.updated || r.at).slice(0, 10)}`), h('span', { class: 'chip ' + vCls(r.verdict) }, (VERDICTS.find(v => v[0] === r.verdict) || [, r.verdict])[1])),
      h('div', { class: 'chips revscores' }, ...DOMAINS.map(([d, l]) => h('span', { class: 'chip', title: l }, `${l.split(' ')[0]} ${r.scores[d] || '—'}/5`))),
      h('p', {}, r.summary),
      r.strengths.length ? h('div', {}, h('b', {}, 'Strengths'), h('ul', { class: 'gaplist' }, ...r.strengths.map(x => h('li', {}, x)))) : null,
      r.concerns.length ? h('div', {}, h('b', {}, 'Concerns'), h('ul', { class: 'gaplist' }, ...r.concerns.map(x => h('li', {}, x)))) : null,
      h('p', { class: 'meta' }, `Conflicts of interest: ${r.coi}`),
      h('div', { class: 'row revacts' }, helpful,
        r.mine ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => drawForm(r, true) }, 'Edit my review') : h('button', { class: 'btn small ghost', type: 'button', onclick: () => { if (confirm('Report this review to the moderators (abusive, off-topic, identifying a patient, or not a real review)?')) act(r, 'report'); } }, 'Report'),
        r.mine ? h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { if (!confirm('Delete your review?')) return; try { await B.api('/study-reviews?key=' + encodeURIComponent(key), { method: 'DELETE' }); toast('Review deleted'); load(); } catch (e) { toast(e.message); } } }, 'Delete') : null,
        B.user()?.admin || (B.user()?.perms || []).includes('moderate') ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => act(r, 'hide') }, 'Hide (moderator)') : null));
  }
  async function act(r, what) {
    if (!B.user()) { toast('Sign in first'); return; }
    try { await B.api(`/study-reviews/id/${encodeURIComponent(r.id)}/${what}`, { method: 'POST', body: what === 'hide' ? { hidden: true } : {} }); if (what === 'report') toast('Reported to the moderators. Thank you.'); load(); }
    catch (e) { toast(e.message); }
  }
  function drawForm(mine, open = false) {
    if (!B.user()) { formBox.replaceChildren(h('p', {}, h('button', { class: 'btn small', type: 'button', onclick: () => B.openSignIn() }, 'Sign in to review this study'), h('span', { class: 'meta' }, ' Free. Verified healthcare members get a ✓.'))); return; }
    const sc = { ...(mine?.scores || {}) };
    const err = h('p', { class: 'warn', hidden: true });
    const verdict = h('select', {}, h('option', { value: '' }, 'Choose…'), ...VERDICTS.map(([v, l]) => h('option', { value: v, selected: mine?.verdict === v }, l)));
    const summary = h('textarea', { rows: 4, maxlength: 4000, placeholder: 'Your overall assessment: what the study shows, how far its methods support it, and what a reader should keep in mind (at least 40 characters).' }, mine?.summary || '');
    const strengths = h('textarea', { rows: 3, maxlength: 4000, placeholder: 'One strength per line' }, (mine?.strengths || []).join('\n'));
    const concerns = h('textarea', { rows: 3, maxlength: 6000, placeholder: 'One concern per line' }, (mine?.concerns || []).join('\n'));
    const coi = h('input', { type: 'text', maxlength: 600, placeholder: 'e.g. None, or "I co-authored a related trial"', value: mine?.coi || '' });
    const readFull = h('input', { type: 'checkbox', checked: !!mine });
    const rate = DOMAINS.map(([d, l, hint]) => h('div', { class: 'revrate' }, h('div', {}, h('b', {}, l), h('div', { class: 'meta' }, hint)),
      h('div', { class: 'seg small', role: 'radiogroup', 'aria-label': l }, ...[1, 2, 3, 4, 5].map(n => h('button', { type: 'button', role: 'radio', 'aria-checked': String(sc[d] === n), class: sc[d] === n ? 'on' : '', title: ['', 'Very poor', 'Poor', 'Adequate', 'Good', 'Excellent'][n],
        onclick: e => { sc[d] = n; [...e.currentTarget.parentElement.children].forEach((b, i) => { b.classList.toggle('on', i + 1 === n); b.setAttribute('aria-checked', String(i + 1 === n)); }); } }, String(n))))));
    const submit = h('button', { class: 'btn', type: 'button', onclick: async () => {
      err.hidden = true;
      const miss = DOMAINS.filter(([d]) => !sc[d]).map(x => x[1]);
      const problem = miss.length ? `Rate: ${miss.join(', ')}.` : !verdict.value ? 'Choose an overall verdict.' : summary.value.trim().length < 40 ? 'Write a summary of at least 40 characters.' : !coi.value.trim() ? 'Declare conflicts of interest (write "None" if none).' : !readFull.checked ? 'Confirm that you read the full paper.' : '';
      if (problem) { err.textContent = problem; err.hidden = false; return; }
      submit.disabled = true;
      try { await B.api('/study-reviews?key=' + encodeURIComponent(key), { method: 'POST', body: { scores: sc, verdict: verdict.value, summary: summary.value, strengths: lines(strengths.value), concerns: lines(concerns.value), coi: coi.value, readFull: true } }); toast('Review published'); load(); }
      catch (e) { err.textContent = e.message; err.hidden = false; submit.disabled = false; }
    } }, mine ? 'Update my review' : 'Publish review');
    formBox.replaceChildren(h('details', { class: 'revform', open: open || undefined }, h('summary', {}, h('b', {}, mine ? 'Edit your review' : '✎ Write a review of this study')),
      h('p', { class: 'meta' }, `Reviewing: ${title}${design ? ' · ' + design : ''}. Rate each domain from 1 (very poor) to 5 (excellent). Do not include anything that could identify a patient.`),
      ...rate,
      h('label', { class: 'revfield' }, h('b', {}, 'Overall verdict'), verdict),
      h('label', { class: 'revfield' }, h('b', {}, 'Summary'), summary),
      h('div', { class: 'revtwo' }, h('label', { class: 'revfield' }, h('b', {}, 'Strengths'), strengths), h('label', { class: 'revfield' }, h('b', {}, 'Concerns'), concerns)),
      h('label', { class: 'revfield' }, h('b', {}, 'Conflicts of interest'), coi),
      h('label', { class: 'revcheck' }, readFull, ' I have read the full paper, and this review is my own assessment.'),
      err, h('div', { class: 'row' }, submit)));
  }
  async function load() {
    listBox.replaceChildren(h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading reviews…'));
    try {
      B = B || await import('./backend.js');
      if (!B.online()) { sumBox.replaceChildren(); listBox.replaceChildren(h('p', { class: 'meta' }, 'Member reviews need the Evidara server, which is not connected here.')); return; }
      data = await B.api('/study-reviews?key=' + encodeURIComponent(key));
      drawSummary();
      const mine = data.reviews.find(r => r.mine);
      drawForm(mine);
      listBox.replaceChildren(...data.reviews.map(reviewEl));
    } catch (e) {
      sumBox.replaceChildren();
      listBox.replaceChildren(h('p', { class: 'meta' }, /not found/i.test(e.message) ? 'Member reviews switch on when the Evidara server is updated (the owner deploys it).' : 'Could not load reviews: ' + e.message));
      if (B) drawForm(null);
    }
  }
  load();
  return el;
}
