// Thoughts & Ideas — Evidara's standalone daily "exploration". Completely separate from the daily
// brief and from member posts. Each day the worker generates ONE short journey of connected beats that
// starts from a real quoted finding and takes deliberate turns — a reality of the field, a paradigm
// shift, a cross-domain parallel, a turn off the path, a planned thought, and how it expands into a
// system — drawn along a visible trajectory the reader follows. Every beat is clearly-labelled editorial
// opinion or an open question, never a research finding; the one factual anchor is a real study quoted
// from its own abstract and linked to its source. Generated/stored by the worker (one per day, Cron).
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { user, api } from './backend.js';
import { CONFIG } from './config.js';

const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const canManage = () => !!(user() && (user().owner || user().admin));
const fmtDate = s => { try { return new Date(s + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return s; } };

// The six beats of an exploration, in order, each with its on-screen label + icon.
const BEAT_META = {
  ground: ['Reality of the field', 'book'],
  turn: ['A paradigm shift', 'studio'],
  cross: ['Across another domain', 'external'],
  wander: ['A turn off the path', 'chat'],
  build: ['A thought that could help', 'search'],
  system: ['Where it expands', 'explore'],
};
const BEAT_ORDER = ['ground', 'turn', 'cross', 'wander', 'build', 'system'];

let cache = null;
export function resetExplorations() { cache = null; }
async function fetchExplorations() {
  if (cache) return cache;
  if (!apiBase()) return (cache = []);
  try {
    const r = await fetch(apiBase() + '/explorations?limit=60', { cache: 'no-cache' });
    const d = r.ok ? await r.json() : null;
    cache = (d && Array.isArray(d.explorations)) ? d.explorations : [];
  } catch { cache = []; }
  return cache;
}

// One real anchor study (quoted finding + link) shown inside the GROUND beat.
function anchorBlock(p) {
  if (!p || (!p.title && !p.finding)) return null;
  const href = p.url || (p.doi ? 'https://doi.org/' + p.doi : (p.pmid ? 'https://europepmc.org/article/MED/' + p.pmid : ''));
  return h('div', { class: 'arc-anchor' },
    h('div', { class: 'arc-anchor-lab' }, icon('check', 12), ' The one real finding this starts from'),
    p.finding ? h('p', { class: 'arc-anchor-find' }, '\u201c', p.finding, '\u201d') : null,
    h('div', { class: 'arc-anchor-src' },
      href ? h('a', { href, target: '_blank', rel: 'noopener' }, p.title || 'source') : h('span', {}, p.title || ''),
      p.authors ? h('span', { class: 'arc-anchor-meta' }, ' \u00b7 ', p.authors) : null,
      p.year ? h('span', { class: 'arc-anchor-meta' }, ' \u00b7 ', String(p.year)) : null,
      p.open ? h('span', { class: 'arc-anchor-oa' }, ' \u00b7 Open access') : null));
}

function beatNode(b, i) {
  const [label, ic] = BEAT_META[b.lens] || [b.label || '', 'explore'];
  return h('div', { class: 'arc-beat arc-beat-' + b.lens },
    h('div', { class: 'arc-node', 'aria-hidden': 'true' }, h('span', { class: 'arc-n' }, String(i + 1))),
    h('div', { class: 'arc-card' },
      h('div', { class: 'arc-lens' }, icon(ic, 14), h('span', {}, label)),
      h('p', { class: 'arc-text' }, b.text || ''),
      b.lens === 'ground' ? anchorBlock(b._anchor) : null));
}

// The signature "trajectory" curve drawn at the top of today's exploration (a moving dot follows the path).
function trajectorySvg() {
  const d = document.createElement('div');
  d.className = 'arc-curve';
  d.setAttribute('aria-hidden', 'true');
  const P = 'M4,52 C70,52 70,14 130,14 C190,14 190,50 250,50 C290,50 300,24 316,16';
  d.innerHTML = '<svg viewBox="0 0 320 64" preserveAspectRatio="none" width="100%" height="64">'
    + '<defs><linearGradient id="arcg" x1="0" y1="0" x2="1" y2="0">'
    + '<stop offset="0" stop-color="var(--accent, #2ec4b6)"/><stop offset="1" stop-color="var(--accent2, #3a7bd5)"/>'
    + '</linearGradient></defs>'
    + '<path d="' + P + '" fill="none" stroke="url(#arcg)" stroke-width="3" stroke-linecap="round"/>'
    + '<circle r="5" fill="var(--accent2, #3a7bd5)"><animateMotion dur="7s" repeatCount="indefinite" path="' + P + '"/></circle>'
    + '</svg>';
  return d;
}

function explorationCard(e, { full = false } = {}) {
  const beats = (e.beats || []).slice().sort((a, b) => BEAT_ORDER.indexOf(a.lens) - BEAT_ORDER.indexOf(b.lens));
  if (beats.length && e.anchor) { const g = beats.find(b => b.lens === 'ground'); if (g) g._anchor = e.anchor; }
  return h('article', { class: 'arc-exp' + (full ? ' arc-exp-full' : '') },
    full ? trajectorySvg() : null,
    h('div', { class: 'arc-exp-head' },
      h('div', { class: 'arc-exp-badges' },
        h('span', { class: 'arc-badge' }, e.div || 'Sports science'),
        e.cross ? h('span', { class: 'arc-badge ghost' }, 'crosses: ' + e.cross) : null,
        h('span', { class: 'arc-exp-date' }, fmtDate(e.date))),
      h('h2', { class: 'arc-exp-title' }, e.theme || e.title || e.topic || 'Today\u2019s exploration'),
      h('p', { class: 'arc-exp-topic' }, 'Seeded by ', h('b', {}, e.topic || ''))),
    h('div', { class: 'arc' }, ...beats.map(beatNode)),
    h('div', { class: 'arc-foot' },
      h('span', { class: 'arc-lab' }, icon('studio', 13), ' A thought \u00b7 Evidara\u2019s editorial opinion & open questions, written by a free open-weight model \u2014 not research findings, not medical advice'),
      canManage() ? h('button', { class: 'arc-del', type: 'button', title: 'Remove this exploration',
        onclick: async () => { if (!confirm('Remove this exploration?')) return; try { await api('/exploration/' + encodeURIComponent(e.date), { method: 'DELETE' }); toast('Removed'); resetExplorations(); window.dispatchEvent(new CustomEvent('evd:explorations-changed')); } catch (err) { toast(err.message || 'Could not remove'); } } }, icon('close', 13), ' Remove') : null));
}

// host: Explore's list element. renderExplorationsInto draws today's exploration as the arc, with past
// explorations as a strip below (click one to swap it into the arc view, no route change).
export async function renderExplorationsInto(host) {
  const head = h('div', { class: 'arc-surface-head' },
    h('span', { class: 'arc-kicker' }, icon('studio', 15), ' Thoughts & Ideas \u00b7 a new exploration every day'),
    h('h1', { class: 'arc-h1' }, 'One idea a day, with somewhere to go'),
    h('p', { class: 'arc-sub' }, 'Not a summary and not a post \u2014 a short daily journey that starts from one real finding and takes deliberate turns: a reality of the field, a paradigm shift, a parallel in another domain, a turn off the path, a thought that could help, and where it expands. Follow the trajectory. Then push back.'));
  const note = h('p', { class: 'arc-disclaimer' },
    'Everything below is clearly-labelled editorial ', h('b', {}, 'opinion and open questions'), ' from a free open-weight AI model \u2014 never research findings. The single quoted finding in each exploration is real, from a study\u2019s own abstract, and links to its source. For education; not medical advice.');

  const ownerBar = h('div', { class: 'arc-ownerbar' });
  if (canManage()) {
    const genBtn = h('button', { class: 'btn small', type: 'button' }, icon('studio', 15), ' Generate / refresh today\u2019s exploration');
    genBtn.onclick = async () => {
      genBtn.disabled = true; const old = genBtn.textContent; genBtn.textContent = 'Working\u2026';
      try { const res = await api('/exploration/run', { method: 'POST', body: { force: true } }); toast(res && res.error ? res.error : 'Today\u2019s exploration is ready'); resetExplorations(); window.dispatchEvent(new CustomEvent('evd:explorations-changed')); }
      catch (err) { toast(err.message || 'Could not generate the exploration'); }
      finally { genBtn.disabled = false; genBtn.textContent = old; }
    };
    ownerBar.append(h('span', { class: 'arc-admin-tag' }, icon('check', 14), ' Auto-publishes daily'), genBtn);
  }

  const stage = h('div', { class: 'arc-stage' }, h('div', { class: 'arc-loading' }, 'Loading today\u2019s exploration\u2026'));
  const pastWrap = h('div', { class: 'arc-past' });
  host.replaceChildren(h('div', { class: 'arc-surface' }, head, note, ownerBar, stage, pastWrap));

  if (!apiBase()) { stage.replaceChildren(h('div', { class: 'empty' }, 'Thoughts & Ideas are served by the Evidara backend, which isn\u2019t connected in this local/offline view.')); return; }

  const all = await fetchExplorations();
  if (!document.body.contains(stage)) return;
  if (!all.length) { stage.replaceChildren(h('div', { class: 'empty' }, 'The first exploration is on its way \u2014 a new one is generated automatically each day.')); return; }

  const show = e => { stage.replaceChildren(explorationCard(e, { full: true })); };
  show(all[0]);
  if (all.length > 1) {
    pastWrap.replaceChildren(
      h('h3', { class: 'arc-past-h' }, 'Earlier explorations'),
      h('div', { class: 'arc-past-list' }, ...all.map((e, i) => h('button', {
        type: 'button', class: 'arc-past-item' + (i === 0 ? ' on' : ''),
        onclick: ev => { pastWrap.querySelectorAll('.arc-past-item').forEach(b => b.classList.remove('on')); ev.currentTarget.classList.add('on'); show(e); window.scrollTo({ top: 0, behavior: 'smooth' }); },
      }, h('span', { class: 'arc-past-date' }, fmtDate(e.date)), h('span', { class: 'arc-past-title' }, e.theme || e.topic || '')))));
  }
}
