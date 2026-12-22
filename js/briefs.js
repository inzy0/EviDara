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

// The four lenses shown as a filter inside Explore's Briefs door.
export const BRIEF_LENSES = [
  ['all', 'All', 'explore'],
  ['post', 'Posts', 'book'],
  ['thought', 'Thoughts', 'chat'],
  ['idea', 'Ideas', 'search'],
];

// ---- data (cached for the session; a manual refresh busts it) ----
let briefsCache = null;
export function resetBriefs() { briefsCache = null; }
export async function fetchBriefs() {
  if (briefsCache) return briefsCache;
  if (!apiBase()) return (briefsCache = []);
  try {
    const r = await fetch(apiBase() + '/briefs?limit=60', { cache: 'no-cache' });
    const d = r.ok ? await r.json() : null;
    briefsCache = (d && Array.isArray(d.briefs)) ? d.briefs : [];
  } catch { briefsCache = []; }
  return briefsCache;
}

// ---- shared pieces ----
function refList(papers) {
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
function typeTag(kind) {
  const map = { post: ['book', 'Post'], thought: ['chat', 'Thought'], idea: ['search', 'Idea'] };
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

// ---- lens cards (also exported so Explore's Posts / Thoughts & ideas domains can show brief content) ----
export function briefPostCard(b) { return postCard(b); }
export function briefOpinionCard(b, kind) { return opinionCard(b, kind); }
function postCard(b) {
  return h('article', { class: 'brf-card brf-post' },
    media(b, 'post'),
    h('div', { class: 'brf-body' },
      cardTop(b, 'post'),
      h('h3', { class: 'brf-title' }, b.title),
      b.dek ? h('p', { class: 'brf-dek' }, b.dek) : null,
      h('div', { class: 'brf-sec-l' }, 'What the recent studies report'),
      refList(b.papers),
      moreRow(b)),
    ownerTools(b));
}
function opinionCard(b, kind) {
  const text = kind === 'thought' ? b.take : b.idea;
  if (!text) return null;
  const label = kind === 'thought'
    ? 'Evidara\u2019s take \u2014 opinion, not a research finding'
    : 'Evidara\u2019s idea \u2014 an open question for the field, not a finding';
  return h('article', { class: 'brf-card brf-' + kind },
    h('div', { class: 'brf-body' },
      cardTop(b, kind),
      h('div', { class: 'brf-lab' }, icon(kind === 'thought' ? 'chat' : 'search', 13), ' ', label),
      h('p', { class: 'brf-op-text' }, text),
      h('div', { class: 'brf-ctx' }, 'On \u201c', h('a', { href: apiBase() ? briefUrl(b) : '#feed?q=' + topicQuery(b), target: apiBase() ? '_blank' : null, rel: 'noopener' }, b.title), '\u201d'),
      srcChips(b.papers),
      kind === 'idea' ? h('div', { class: 'brf-more' }, h('a', { class: 'brf-more-link', href: '#hub?q=' + topicQuery(b) + '&ask=1' }, icon('studio', 14), ' Explore this question with Evidara AI')) : null),
    ownerTools(b));
}
// "All" lens: one brief, all three lenses together — the Post, then the Thought and Idea panels.
function bundle(b) {
  const panels = [];
  const panel = (kind) => {
    const text = kind === 'thought' ? b.take : b.idea;
    if (!text) return null;
    const label = kind === 'thought'
      ? 'Evidara\u2019s take \u2014 opinion, not a research finding'
      : 'Evidara\u2019s idea \u2014 an open question for the field, not a finding';
    return h('div', { class: 'brf-panel brf-panel-' + kind },
      h('div', { class: 'brf-lab' }, icon(kind === 'thought' ? 'chat' : 'search', 13), ' ', label),
      h('p', { class: 'brf-op-text' }, text));
  };
  if (b.take) panels.push(panel('thought'));
  if (b.idea) panels.push(panel('idea'));
  return h('article', { class: 'brf-card brf-bundle' },
    media(b, 'post'),
    h('div', { class: 'brf-body' },
      cardTop(b, 'post'),
      h('h3', { class: 'brf-title' }, b.title),
      b.dek ? h('p', { class: 'brf-dek' }, b.dek) : null,
      h('div', { class: 'brf-sec-l' }, 'What the recent studies report'),
      refList(b.papers),
      panels.length ? h('div', { class: 'brf-panels' }, ...panels) : null,
      srcChips(b.papers),
      moreRow(b)),
    ownerTools(b));
}

// Owner-only: remove a brief (per card). The generate/refresh control sits in the header bar.
function ownerTools(b) {
  if (!canManage()) return null;
  return h('div', { class: 'brf-admin' },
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

// ---- the Explore surface ----
// host: the container to render into (Explore's list element). which: lens id. go(next): switch lens.
export async function renderBriefsInto(host, which, go) {
  which = BRIEF_LENSES.some(l => l[0] === which) ? which : 'all';
  const head = h('div', { class: 'brf-head' },
    h('span', { class: 'brf-kicker' }, icon('book', 15), ' Daily research briefs \u00b7 new every morning'),
    h('h1', { class: 'brf-h1' }, 'The evidence, the take, and the question no one\u2019s asking yet'),
    h('p', { class: 'brf-sub' }, 'One topic a day, read for you from the newest peer-reviewed science \u2014 every claim quoted and linked to its source. Each brief hands you three things: a ',
      h('b', {}, 'Post'), ' (what the studies actually found), a ', h('b', {}, 'Thought'), ' (where that leaves us), and an ', h('b', {}, 'Idea'), ' \u2014 the open question worth chasing next. Read it. Then push back.'));
  const note = h('p', { class: 'brf-disclaimer' },
    'Every finding is quoted from a study\u2019s own abstract on Europe PMC and links to the source \u2014 nothing is paraphrased or invented by AI. ',
    h('b', {}, '\u201cEvidara\u2019s take\u201d'), ' and ', h('b', {}, '\u201cEvidara\u2019s idea\u201d'), ' are clearly-labelled editorial opinion from a free open-weight model, not research findings. For education; not medical advice.');

  const filter = h('div', { class: 'brf-filter', role: 'tablist', 'aria-label': 'Brief lenses' },
    ...BRIEF_LENSES.map(([k, n, ic]) => h('button', { type: 'button', role: 'tab', class: 'brf-fbtn' + (k === which ? ' on' : ''), 'aria-selected': String(k === which), onclick: () => go(k) }, icon(ic, 15), h('span', {}, n))));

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

  const grid = h('div', { class: 'brf-grid brf-grid-' + which }, h('div', { class: 'brf-loading' }, 'Loading the latest briefs\u2026'));
  host.replaceChildren(h('div', { class: 'brf-surface' }, head, note, ownerBar, filter, grid));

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
  let cards;
  if (which === 'post') cards = briefs.map(postCard);
  else if (which === 'thought') cards = briefs.filter(b => b.take).map(b => opinionCard(b, 'thought'));
  else if (which === 'idea') cards = briefs.filter(b => b.idea).map(b => opinionCard(b, 'idea'));
  else cards = briefs.map(bundle);
  cards = cards.filter(Boolean);
  grid.replaceChildren(...(cards.length ? cards : [h('div', { class: 'empty' }, which === 'idea' ? 'No ideas yet \u2014 they appear as new briefs are generated.' : which === 'thought' ? 'No thoughts yet \u2014 they appear as new briefs are generated.' : 'No briefs yet.')]));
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
