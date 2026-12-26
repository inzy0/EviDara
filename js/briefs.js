// Daily research briefs — now a surface *inside* Explore (not a separate page). Each brief
// is shown through three lenses: a Post (the cited digest + reference links + more supporting
// articles), a Thought ("Evidara's take" — labelled opinion) and an Idea ("Evidara's idea" —
// a forward-looking open research question). Facts are quoted from real Europe PMC studies and
// link to the source; the take and idea are clearly-labelled AI opinion, never research findings.
//
// The briefs themselves are generated and stored by the worker (one per day via a Cron Trigger),
// which also serves each as a static, SEO-indexable page at {apiUrl}/brief/<slug> (+ a sitemap).
// renderBriefsInto() is called by the Explore feed (feed.js) for the Briefs door.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { online, user, api } from './backend.js';
import { CONFIG } from './config.js';

const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const canManage = () => !!(user() && (user().owner || user().admin));
const fmtDate = s => { try { return new Date(s + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return s; } };
const briefUrl = b => apiBase() + '/brief/' + b.slug;
const topicQuery = b => encodeURIComponent(b.topic || b.title || '');

// The Briefs door is now the cited post only. Evidara's editorial voice (the old "Thoughts" and
// "Ideas" lenses) moved to its own daily surface, "Thoughts & Ideas" (explore_arc.js) — fully
// decoupled from any post. One lens remains so feed.js's existing b-<lens> routing still resolves.
export const BRIEF_LENSES = [
  ['post', 'Posts', 'book'],
];

// ---- data (cached for the session; a manual refresh busts it) ----
let briefsCache = null;
export function resetBriefs() { briefsCache = null; }
// Only the newest day's brief(s) open highlighted; older ones start folded to their headline, with a down/up toggle.
let newestDate = '';
const opened = new Map();   // slug -> open/closed chosen by the reader in this session
const isDaily = b => !!b.date && String(b.date) === newestDate;
function foldable(card, b, longParts) {
  const n = (b.papers || []).length;
  const inner = h('div', { class: 'brf-fold-in' }, ...longParts.filter(Boolean));
  const fold = h('div', { class: 'brf-fold' }, inner);
  const label = h('span', {});
  const btn = h('button', { class: 'brf-toggle', type: 'button' }, label, h('span', { class: 'brf-chev', 'aria-hidden': 'true' }, '▾'));
  const set = (open, user) => {
    card.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open));
    label.textContent = open ? 'Show less' : `Show ${n ? n + ' stud' + (n === 1 ? 'y' : 'ies') : 'the evidence'}`;
    if (user) opened.set(b.slug, open);
  };
  btn.addEventListener('click', e => { e.preventDefault(); const open = !card.classList.contains('open'); set(open, true); if (!open) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  const daily = isDaily(b);
  if (daily) { card.classList.add('brf-daily'); card.prepend(h('span', { class: 'brf-dailytag' }, '★ Today’s brief')); }
  card.classList.add('brf-foldable');
  set(opened.has(b.slug) ? opened.get(b.slug) : daily, false);
  return [btn, fold];
}
export async function fetchBriefs() {
  if (briefsCache) return briefsCache;
  if (!apiBase()) return (briefsCache = []);
  try {
    const r = await fetch(apiBase() + '/briefs?limit=60', { cache: 'no-cache' });
    const d = r.ok ? await r.json() : null;
    briefsCache = (d && Array.isArray(d.briefs)) ? d.briefs : [];
  } catch { briefsCache = []; }
  newestDate = briefsCache.reduce((m, b) => (String(b.date || '') > m ? String(b.date) : m), '');
  return briefsCache;
}

// ---- shared pieces ----
export function refList(papers) {
  return h('ol', { class: 'brf-refs' }, ...(papers || []).map((p, i) => h('li', { class: 'brf-ref' },
    h('span', { class: 'brf-ref-n' }, String(i + 1)),
    h('div', { class: 'brf-ref-main' },
      h('a', { class: 'brf-ref-t', href: p.url || '#', target: '_blank', rel: 'noopener' }, p.title || 'Study'),
      h('div', { class: 'brf-ref-m' }, [p.authors, p.journal, p.year].filter(Boolean).join(' \u00b7 '),
        p.open ? h('span', { class: 'brf-oa' }, ' \u00b7 Open access') : null),
      p.finding ? h('p', { class: 'brf-ref-f' }, '\u201c' + p.finding + '\u201d') : null,
      h('div', { class: 'brf-ref-l' },
        p.doi ? h('a', { href: 'https://doi.org/' + p.doi, target: '_blank', rel: 'noopener' }, 'doi.org/' + p.doi) : null,
        p.pmid ? h('a', { href: 'https://europepmc.org/article/MED/' + p.pmid, target: '_blank', rel: 'noopener' }, 'Europe PMC') : null)))));
}
// "References" above are the studies quoted in the brief; this points to more supporting reading.
function moreRow(b) {
  return h('div', { class: 'brf-more' },
    h('a', { class: 'brf-more-link', href: '#feed?q=' + topicQuery(b) }, icon('search', 14), ' More studies on ', h('b', {}, b.topic || b.title)),
    h('a', { class: 'brf-more-link', href: '#hub?q=' + topicQuery(b) + '&ask=1' }, icon('studio', 14), ' Ask Evidara AI about this'),
    apiBase() ? h('a', { class: 'brf-more-link', href: briefUrl(b), target: '_blank', rel: 'noopener' }, icon('external', 14), ' Open the full brief') : null);
}
function srcChips(papers) {
  if (!(papers || []).length) return null;
  return h('div', { class: 'brf-srcs' }, h('span', { class: 'brf-srcs-l' }, 'Grounded in:'),
    ...papers.map((p, i) => h('a', { class: 'brf-src', href: p.url || '#', target: '_blank', rel: 'noopener', title: p.title || '' }, '[' + (i + 1) + ']')));
}
// Each lens has its own voice. Post = emerging evidence; Thought = a quiet reflection; Idea = a bold "what if".
function typeTag(kind) {
  const map = { post: ['book', 'Emerging evidence'], thought: ['chat', 'A thought'], idea: ['studio', 'What if\u2026'] };
  const [ic, label] = map[kind];
  return h('span', { class: 'brf-type brf-type-' + kind }, icon(ic, 12), ' ', label);
}
function cardTop(b, kind) {
  return h('div', { class: 'brf-ctop' },
    h('span', { class: 'brf-badge' }, b.div || 'Sports science'),
    typeTag(kind),
    h('span', { class: 'brf-date' }, fmtDate(b.date)));
}
function media(b, kind) {
  if (!b.image) return null;
  return h('a', { class: 'brf-media', href: apiBase() ? briefUrl(b) : '#feed?q=' + topicQuery(b), target: apiBase() ? '_blank' : null, rel: 'noopener', 'aria-label': 'Open the brief', style: `background-image:url('${b.image}')` },
    h('span', { class: 'brf-media-tag' }, typeTag(kind)));
}
const ctxLink = (b, lead) => h('div', { class: 'brf-ctx' }, lead, ' \u201c',
  h('a', { href: apiBase() ? briefUrl(b) : '#feed?q=' + topicQuery(b), target: apiBase() ? '_blank' : null, rel: 'noopener' }, b.title), '\u201d');
export function angleCallout(b) {
  if (!b.angle) return null;
  return h('div', { class: 'brf-angle' }, h('span', { class: 'brf-angle-l' }, icon('profile', 12), ' Editor\u2019s angle'), h('p', {}, b.angle));
}
// A labelled opinion panel (a thought) or an open-question panel (an idea) — reused by member posts.
export function opinionPanel(kind, text, lead) {
  if (!text) return null;
  const isIdea = kind === 'idea';
  return h('div', { class: 'brf-panel brf-panel-' + (isIdea ? 'idea' : 'thought') },
    h('div', { class: 'brf-panel-l' }, icon(isIdea ? 'studio' : 'chat', 13), ' ', lead || (isIdea ? 'What if\u2026 \u00b7 an open question, not a finding' : 'A thought \u00b7 opinion, not a finding')),
    h('p', {}, text));
}
// Switch Explore to a community domain (Posts / Thoughts & ideas) — used by the "promote the domain" CTAs.
const goDomain = tab => async e => {
  e.preventDefault();
  const { store } = await import('./util.js');
  const st = store.get('explore', {}); st.tab = tab; store.set('explore', st);
  if (location.hash !== '#feed') location.hash = '#feed'; else { const F = await import('./feed.js'); F.explore(); }
};
function promoteRow(b) {
  return h('div', { class: 'brf-promote' },
    h('span', { class: 'brf-promote-t' }, 'Working in ', h('b', {}, b.div || 'this field'), '? Put your evidence next to this.'),
    h('a', { class: 'brf-promote-cta', href: '#feed', onclick: goDomain('c-post') }, '+ Add a post'));
}

// ---- lens cards (also exported so Explore's Posts / Thoughts & ideas domains can show brief content) ----
export function briefPostCard(b) { return postCard(b); }
export function briefOpinionCard(b, kind) { return opinionCard(b, kind); }

// POST — the evidence, forward-facing, made to promote work in its domain. Editable by the owner.
function postCard(b) {
  const card = h('article', { class: 'brf-card brf-post' });
  const [btn, fold] = foldable(card, b, [angleCallout(b), h('div', { class: 'brf-sec-l' }, 'What the recent studies report'), refList(b.papers), promoteRow(b), moreRow(b)]);
  card.append(media(b, 'post'),
    h('div', { class: 'brf-body' },
      cardTop(b, 'post'),
      h('h3', { class: 'brf-title' }, b.title),
      b.dek ? h('p', { class: 'brf-dek' }, b.dek) : null,
      fold, btn),
    ownerTools(b, 'post') || '');
  return card;
}
// THOUGHT — a quiet reflection. No image, a pull-quote, understated. Just a thought.
function thoughtCard(b) {
  if (!b.take) return null;
  return h('article', { class: 'brf-card brf-thought' },
    h('div', { class: 'brf-body' },
      h('div', { class: 'brf-th-top' }, typeTag('thought'), h('span', { class: 'brf-badge ghost' }, b.div || ''), h('span', { class: 'brf-date' }, fmtDate(b.date))),
      h('div', { class: 'brf-quote' }, '\u201C'),
      h('p', { class: 'brf-th-text' }, b.take),
      h('div', { class: 'brf-th-foot' },
        h('span', { class: 'brf-lab brf-lab-th' }, 'Evidara\u2019s take \u00b7 opinion, not a finding'),
        ctxLink(b, 'on'), srcChips(b.papers))),
    ownerTools(b, 'thought'));
}
// IDEA — bold, aspirational, confident. The spark the evidence throws off. "What if…"
function ideaCard(b) {
  if (!b.idea) return null;
  return h('article', { class: 'brf-card brf-idea' },
    h('span', { class: 'brf-idea-glow', 'aria-hidden': 'true' }),
    h('div', { class: 'brf-body' },
      h('div', { class: 'brf-idea-kicker' }, icon('studio', 16), h('span', {}, 'WHAT IF\u2026'), h('span', { class: 'brf-badge ghost' }, b.div || '')),
      h('p', { class: 'brf-idea-text' }, b.idea),
      h('div', { class: 'brf-idea-foot' },
        h('span', { class: 'brf-lab brf-lab-idea' }, 'Evidara\u2019s idea \u00b7 an open question, not a finding'),
        ctxLink(b, 'sparked by'), srcChips(b.papers),
        h('a', { class: 'brf-chase', href: '#hub?q=' + topicQuery(b) + '&ask=1' }, 'Chase this ', icon('external', 14)))),
    ownerTools(b, 'idea'));
}
function opinionCard(b, kind) { return kind === 'idea' ? ideaCard(b) : thoughtCard(b); }

// "All" lens: one brief, all three voices together — the Post, then a Thought panel and an Idea panel.
function bundle(b) {
  const panels = [];
  if (b.take) panels.push(h('div', { class: 'brf-panel brf-panel-thought' },
    h('div', { class: 'brf-panel-l' }, icon('chat', 13), ' A thought \u00b7 opinion, not a finding'),
    h('p', { class: 'brf-op-text' }, b.take)));
  if (b.idea) panels.push(h('div', { class: 'brf-panel brf-panel-idea' },
    h('div', { class: 'brf-panel-l' }, icon('studio', 13), ' What if\u2026 \u00b7 an open question, not a finding'),
    h('p', { class: 'brf-op-text' }, b.idea),
    h('a', { class: 'brf-chase sm', href: '#hub?q=' + topicQuery(b) + '&ask=1' }, 'Chase this ', icon('external', 12))));
  const card = h('article', { class: 'brf-card brf-bundle' });
  const [btn, fold] = foldable(card, b, [angleCallout(b), h('div', { class: 'brf-sec-l' }, 'What the recent studies report'), refList(b.papers),
    panels.length ? h('div', { class: 'brf-panels' }, ...panels) : null, promoteRow(b), moreRow(b)]);
  card.append(media(b, 'post'),
    h('div', { class: 'brf-body' },
      cardTop(b, 'post'),
      h('h3', { class: 'brf-title' }, b.title),
      b.dek ? h('p', { class: 'brf-dek' }, b.dek) : null,
      fold, btn),
    ownerTools(b, 'post') || '');
  return card;
}

// Owner-only per-card tools: edit the brief's framing (Post lens) and remove it.
function ownerTools(b, kind) {
  if (!canManage()) return null;
  return h('div', { class: 'brf-admin' },
    (kind === 'post') ? h('button', { class: 'btn small ghost', type: 'button', title: 'Edit this post\u2019s framing', onclick: e => { e.preventDefault(); openBriefEdit(b); } }, '\u270E Edit') : null,
    h('button', {
      class: 'btn small ghost', type: 'button', title: 'Remove this brief',
      onclick: async e => {
        e.preventDefault();
        if (!confirm('Remove the brief \u201c' + b.title + '\u201d (' + fmtDate(b.date) + ')? This hides it from the site and the sitemap.')) return;
        try { await api('/brief/' + encodeURIComponent(b.slug), { method: 'DELETE' }); toast('Brief removed'); resetBriefs(); window.dispatchEvent(new CustomEvent('evd:briefs-changed')); }
        catch (err) { toast(err.message || 'Could not remove the brief'); }
      },
    }, icon('close', 14), ' Delete'));
}
// Owner edit: title, summary, editorial "angle", the labelled take & idea, and the references —
// the owner can add as many real studies as they like. Nothing is AI-generated here; each study is
// one the owner supplies and quotes from its own abstract (human-curated, the allowed path). The take
// and idea stay clearly-labelled opinion.
export function studyRow(p = {}) {
  const f = (ph, key, val) => h('input', { type: 'text', class: 'brf-sf brf-sf-' + key, placeholder: ph, value: val || '' });
  const findingI = h('textarea', { class: 'brf-sf-finding', rows: 2, maxlength: 900, placeholder: 'Quoted finding \u2014 copy a sentence from the study\u2019s own abstract (not your paraphrase)' }, p.finding || '');
  const row = h('div', { class: 'brf-study' },
    h('div', { class: 'brf-study-main' },
      f('Study title', 'title', p.title),
      findingI,
      h('div', { class: 'brf-study-meta' },
        f('Authors (e.g. Smith et al.)', 'authors', p.authors),
        f('Journal', 'journal', p.journal),
        f('Year', 'year', p.year)),
      h('div', { class: 'brf-study-meta' },
        f('DOI (optional)', 'doi', p.doi),
        f('PMID (optional)', 'pmid', p.pmid),
        f('Link (optional \u2014 auto from DOI/PMID)', 'url', p.url))),
    h('button', { class: 'brf-study-x', type: 'button', title: 'Remove this study', 'aria-label': 'Remove study', onclick: () => row.remove() }, '\u2715'));
  row._read = () => ({
    title: row.querySelector('.brf-sf-title').value.trim(),
    finding: findingI.value.trim(),
    authors: row.querySelector('.brf-sf-authors').value.trim(),
    journal: row.querySelector('.brf-sf-journal').value.trim(),
    year: row.querySelector('.brf-sf-year').value.trim(),
    doi: row.querySelector('.brf-sf-doi').value.trim(),
    pmid: row.querySelector('.brf-sf-pmid').value.trim(),
    url: row.querySelector('.brf-sf-url').value.trim(),
    open: !!p.open,
  });
  return row;
}
function openBriefEdit(b) {
  const titleI = h('input', { type: 'text', value: b.title || '', maxlength: 300 });
  const dekI = h('textarea', { rows: 2, maxlength: 600 }, b.dek || '');
  const angleI = h('textarea', { rows: 3, maxlength: 1200, placeholder: 'Your editorial angle on this brief (optional) \u2014 the voice and framing.' }, b.angle || '');
  const takeI = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'Evidara\u2019s take \u2014 labelled opinion, not a finding.' }, b.take || '');
  const ideaI = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'Evidara\u2019s idea \u2014 an open research question the evidence points to next.' }, b.idea || '');
  const studyList = h('div', { class: 'brf-studies' }, ...(b.papers || []).map(studyRow));
  const addBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { const r = studyRow({}); studyList.append(r); r.querySelector('.brf-sf-title').focus(); } }, '+ Add a study');

  const pop = h('div', { class: 'savepop' });
  const close = () => pop.remove();
  const saveBtn = h('button', { class: 'btn small', type: 'button' }, 'Save changes');
  saveBtn.onclick = async () => {
    const papers = [...studyList.querySelectorAll('.brf-study')].map(r => r._read()).filter(p => p.title || p.finding);
    saveBtn.disabled = true; saveBtn.textContent = 'Saving\u2026';
    try {
      await api('/brief/' + encodeURIComponent(b.slug), { method: 'PUT', body: { title: titleI.value.trim(), dek: dekI.value.trim(), angle: angleI.value.trim(), take: takeI.value.trim(), idea: ideaI.value.trim(), papers } });
      toast('Post updated'); resetBriefs(); window.dispatchEvent(new CustomEvent('evd:briefs-changed')); close();
    } catch (err) { toast(err.message || 'Could not save'); saveBtn.disabled = false; saveBtn.textContent = 'Save changes'; }
  };
  pop.append(h('div', { class: 'savepop-card glass brf-editcard' },
    h('div', { class: 'rhead' }, h('b', {}, 'Edit this post'), h('button', { class: 'iconbtn sm', type: 'button', onclick: close }, '\u2715')),
    h('div', { class: 'brf-edit-body' },
      h('label', { class: 'brf-edit-f' }, h('span', {}, 'Title'), titleI),
      h('label', { class: 'brf-edit-f' }, h('span', {}, 'Summary'), dekI),
      h('label', { class: 'brf-edit-f' }, h('span', {}, 'Editor\u2019s angle (shown on the post)'), angleI),
      h('div', { class: 'brf-edit-sec' },
        h('div', { class: 'brf-edit-h' }, h('b', {}, 'References \u2014 the studies'), h('span', { class: 'meta' }, (b.papers || []).length + ' now \u00b7 add as many as you like')),
        h('p', { class: 'brf-edit-note' }, icon('info', 13), ' Add only real studies, and ', h('b', {}, 'quote the finding from the study\u2019s own abstract'), ' \u2014 word for word, not a paraphrase. Nothing here is AI-generated; this is your curation.'),
        studyList, addBtn),
      h('label', { class: 'brf-edit-f' }, h('span', {}, 'Evidara\u2019s take (a thought \u2014 labelled opinion)'), takeI),
      h('label', { class: 'brf-edit-f' }, h('span', {}, 'Evidara\u2019s idea (what if\u2026 \u2014 an open question)'), ideaI)),
    h('div', { class: 'brf-edit-foot' }, h('button', { class: 'btn small ghost', type: 'button', onclick: close }, 'Cancel'), saveBtn)));
  pop.addEventListener('click', e => { if (e.target === pop) close(); });
  document.body.append(pop);
}

// ---- the Explore surface ----
// host: the container to render into (Explore's list element). which: lens id. go(next): switch lens.
export async function renderBriefsInto(host, which, go) {
  const head = h('div', { class: 'brf-head' },
    h('span', { class: 'brf-kicker' }, icon('book', 15), ' Daily research briefs \u00b7 new every morning'),
    h('h1', { class: 'brf-h1' }, 'The newest science, quoted and linked'),
    h('p', { class: 'brf-sub' }, 'One topic a day, read for you from the newest peer-reviewed research \u2014 every claim quoted straight from a study\u2019s own abstract and linked to its source. Nothing here is paraphrased or invented. ',
      h('a', { href: '#feed', onclick: async e => { e.preventDefault(); const { store } = await import('./util.js'); const st = store.get('explore', {}); st.tab = 'x-today'; store.set('explore', st); (await import('./feed.js')).explore(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, 'Looking for Evidara\u2019s take? It now lives in Thoughts & Ideas \u2192')));
  const note = h('p', { class: 'brf-disclaimer' },
    'Every finding is quoted from a study\u2019s own abstract on Europe PMC and links to the source \u2014 nothing is paraphrased or invented by AI. For education; not medical advice.');

  const ownerBar = h('div', { class: 'brf-ownerbar' });
  if (canManage()) {
    const genBtn = h('button', { class: 'btn small', type: 'button' }, icon('book', 15), ' Generate / refresh today\u2019s brief');
    genBtn.onclick = async () => {
      genBtn.disabled = true; const old = genBtn.textContent; genBtn.textContent = 'Working\u2026';
      try { const res = await api('/brief/run', { method: 'POST', body: { force: true } }); toast(res && res.error ? res.error : 'Today\u2019s brief is ready'); resetBriefs(); window.dispatchEvent(new CustomEvent('evd:briefs-changed')); }
      catch (err) { toast(err.message || 'Could not generate the brief'); }
      finally { genBtn.disabled = false; genBtn.textContent = old; }
    };
    ownerBar.append(h('span', { class: 'brf-admin-tag' }, icon('check', 14), ' Auto-publishes daily'), genBtn);
  }

  const grid = h('div', { class: 'brf-grid brf-grid-post' }, h('div', { class: 'brf-loading' }, 'Loading the latest briefs\u2026'));
  host.replaceChildren(h('div', { class: 'brf-surface' }, head, note, ownerBar, grid));

  if (!apiBase()) {
    grid.replaceChildren(h('div', { class: 'empty' }, 'The daily briefs are served by the Evidara backend, which isn\u2019t connected in this local/offline view.'));
    return;
  }

  const briefs = await fetchBriefs();
  if (!document.body.contains(grid)) return; // navigated away
  if (!briefs.length) {
    grid.replaceChildren(h('div', { class: 'empty' }, 'The first brief is on its way \u2014 a new one is generated automatically each day.'));
    return;
  }
  const cards = briefs.map(postCard).filter(Boolean);
  grid.replaceChildren(...(cards.length ? cards : [h('div', { class: 'empty' }, 'No briefs yet.')]));
}

// Back-compat entry point: the old #briefs route and any external link open Explore's Briefs door.
export async function briefsPage() {
  const { store } = await import('./util.js');
  const st = store.get('explore', {});
  st.tab = 'b-all';
  store.set('explore', st);
  if (location.hash !== '#feed') location.hash = '#feed';   // router -> explore() reads the b-all tab
  else { const F = await import('./feed.js'); F.explore(); }
}
