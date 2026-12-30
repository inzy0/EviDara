// Human review overlay for a published grey-literature article. Verified members (other than the author) can
// add a structured review that sits ALONGSIDE the automated AI editorial review, shown separately and clearly
// labelled as a community/human review — still not journal peer review. "If a human review isn't there, the AI
// review stands; a human can then look over it and add theirs." Nothing here changes the article itself.
import { h, toast } from './util.js';
import { online, api, user, requireVerified } from './backend.js';

const RECS = [
  ['endorse', 'Endorse'],
  ['endorse with revisions', 'Endorse with revisions'],
  ['needs major revision', 'Needs major revision'],
  ['do not endorse', 'Do not endorse'],
];
const recTone = r => r === 'endorse' ? 'ok' : r === 'do not endorse' ? 'bad' : 'warn';

export async function mountGreylitReviews(mount, post) {
  if (!online()) return;
  const card = h('div', { class: 'card greylit-humanreviews' }, h('div', { class: 'rhead' }, h('h3', {}, 'Community review'), h('span', { class: 'chip' }, 'Human · not journal peer review')));
  const body = h('div', {});
  card.append(body);
  mount.replaceChildren(card);

  const me = user();
  const isAuthor = !!me && (post.authors || []).some(a => a.memberId && me.profile?.member_id && a.memberId === me.profile.member_id);

  const draw = (reviews) => {
    body.replaceChildren();
    if (!reviews.length) {
      body.append(h('p', { class: 'meta' }, 'No community reviews yet. The automated editorial review above stands on its own; a verified member can add a human review here.'));
    } else {
      body.append(h('p', { class: 'meta' }, `${reviews.length} community review${reviews.length > 1 ? 's' : ''} by verified members. These are opinions of individual reviewers, shown separately from the AI review.`));
      for (const r of reviews) {
        body.append(h('div', { class: 'gl-hr' },
          h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap' },
            h('b', {}, r.name || 'Member'), r.mine ? h('span', { class: 'chip sm' }, 'Your review') : null, r.memberId ? h('span', { class: 'idbadge sm' }, r.memberId) : null,
            r.verified ? h('span', { class: 'chip ok' }, 'Verified') : null,
            r.recommendation ? h('span', { class: `chip ${recTone(r.recommendation)}` }, r.recommendation) : null,
            r.rating ? h('span', { class: 'meta' }, `${r.rating}/5`) : null,
            h('span', { class: 'meta', style: 'margin-left:auto' }, new Date(r.at).toLocaleDateString())),
          r.summary ? h('p', {}, r.summary) : null,
          (r.strengths || []).length ? h('div', {}, h('b', { class: 'meta' }, 'Strengths'), h('ul', {}, ...r.strengths.map(x => h('li', {}, x)))) : null,
          (r.concerns || []).length ? h('div', {}, h('b', { class: 'meta' }, 'Concerns'), h('ul', {}, ...r.concerns.map(x => h('li', {}, x)))) : null));
      }
    }
    // the form (verified, non-author)
    if (me && !isAuthor) body.append(reviewForm(reviews.find(r => r.mine)));
    else if (!me) body.append(h('p', { class: 'meta' }, h('a', { href: '#u/me' }, 'Sign in as a verified member'), ' to add a community review.'));
    else if (isAuthor) body.append(h('p', { class: 'meta' }, 'You are an author of this contribution, so you cannot review it.'));
  };

  const reviewForm = (mine) => {
    const st = mine ? { recommendation: mine.recommendation || 'endorse with revisions', summary: mine.summary || '', strengths: (mine.strengths || []).join('\n'), concerns: (mine.concerns || []).join('\n'), rating: mine.rating || 0 }
      : { recommendation: 'endorse with revisions', summary: '', strengths: '', concerns: '', rating: 0 };
    const recSel = h('select', { 'aria-label': 'Recommendation' }, ...RECS.map(([v, l]) => h('option', { value: v, selected: v === st.recommendation }, l)));
    recSel.addEventListener('change', () => { st.recommendation = recSel.value; });
    const sum = h('textarea', { rows: 4, 'aria-label': 'Review summary', placeholder: 'Your overall assessment of how this work is reported (not patient details).' });
    sum.value = st.summary; sum.addEventListener('input', () => { st.summary = sum.value; });
    const str = h('textarea', { rows: 2, 'aria-label': 'Strengths, one per line', placeholder: 'Strengths — one per line' });
    str.value = st.strengths; str.addEventListener('input', () => { st.strengths = str.value; });
    const con = h('textarea', { rows: 2, 'aria-label': 'Concerns or suggestions, one per line', placeholder: 'Concerns / suggestions — one per line' });
    con.value = st.concerns; con.addEventListener('input', () => { st.concerns = con.value; });
    const rate = h('select', { 'aria-label': 'Rating' }, h('option', { value: '0' }, 'No rating'), ...[1, 2, 3, 4, 5].map(n => h('option', { value: String(n), selected: n === st.rating }, `${n}/5`)));
    rate.addEventListener('change', () => { st.rating = Number(rate.value) || 0; });
    const btn = h('button', { class: 'btn', type: 'button' }, mine ? 'Update your review' : 'Post review');
    btn.addEventListener('click', async () => {
      if (!requireVerified('review grey literature')) return;
      if (st.summary.trim().length < 20) { toast('Write at least a short summary (20+ characters)'); return; }
      btn.disabled = true; btn.textContent = 'Posting…';
      try {
        await api(`/greylit/${encodeURIComponent(post.id)}/review`, { method: 'POST', body: {
          recommendation: st.recommendation, summary: st.summary.trim(),
          strengths: st.strengths.split('\n').map(s => s.trim()).filter(Boolean),
          concerns: st.concerns.split('\n').map(s => s.trim()).filter(Boolean),
          rating: st.rating } });
        toast(mine ? 'Your review was updated' : 'Your review was posted');
        load();
      } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = 'Post review'; }
    });
    return h('details', { class: 'gl-hr-form', open: false }, h('summary', {}, mine ? 'Edit your community review' : 'Write a community review'),
      h('p', { class: 'meta' }, 'A structured, constructive review of how the work is written up. It is shown publicly next to your name. Not journal peer review.'),
      h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Recommendation'), recSel),
      h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Summary'), sum),
      h('div', { class: 'grid2' }, h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Strengths'), str), h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Concerns'), con)),
      h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Optional rating'), rate),
      h('div', { class: 'row', style: 'margin-top:8px' }, btn));
  };

  const load = async () => {
    try { const r = await api(`/greylit/${encodeURIComponent(post.id)}/reviews`); draw(r.reviews || []); }
    catch { body.replaceChildren(h('p', { class: 'meta' }, 'Community reviews could not be loaded right now.')); }
  };
  load();
}
