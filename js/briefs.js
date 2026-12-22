// Daily research brief: a cited, auto-generated sports-science digest. The briefs are
// generated and stored by the worker (one per day via a Cron Trigger), which also serves
// each one as a static, SEO-indexable page at {apiUrl}/brief/<slug> (+ a sitemap). This
// in-site view lists them for human discovery and gives the owner a review/delete queue.
// Facts are quoted from real Europe PMC studies; "Evidara's take" is labelled opinion.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { online, user, api } from './backend.js';
import { CONFIG } from './config.js';
import { bloomSVG } from './core.js';

const apiBase = () => (CONFIG.apiUrl || '').replace(/\/$/, '');
const canManage = () => !!(user() && (user().owner || user().admin));
const fmtDate = s => { try { return new Date(s + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return s; } };

export async function briefsPage() {
  const view = document.getElementById('view');
  const wrap = h('div', { class: 'section brief-wrap' });
  view.replaceChildren(wrap);

  const head = h('div', { class: 'brief-hero' },
    h('div', { class: 'brief-bloom' }, bloomSVG ? bloomSVG() : ''),
    h('div', { class: 'brief-hero-in' },
      h('span', { class: 'brief-kicker' }, icon('search', 16), 'Daily research brief'),
      h('h1', {}, 'What\u2019s new in sports physio, performance & technique'),
      h('p', { class: 'brief-sub' }, 'A fresh, cited digest every day \u2014 the most recent peer-reviewed studies on one topic, quoted and linked to their source. Each topic runs for a few days, then the focus shifts. Updated automatically.')));
  wrap.append(head);

  const note = h('p', { class: 'brief-note' },
    'Every finding is quoted from a study\u2019s own abstract on Europe PMC and links to the source \u2014 nothing is paraphrased or invented by AI. Where present, ',
    h('b', {}, '\u201cEvidara\u2019s take\u201d'), ' is clearly-labelled editorial opinion from a free open-weight AI model, not a research finding. For education; not medical advice.');
  wrap.append(note);

  const toolbar = h('div', { class: 'brief-toolbar' });
  wrap.append(toolbar);
  const grid = h('div', { class: 'brief-grid' }, h('div', { class: 'brief-loading meta' }, 'Loading the latest briefs\u2026'));
  wrap.append(grid);

  if (!apiBase()) {
    grid.replaceChildren(h('div', { class: 'empty' }, 'The daily brief is served by the Evidara backend, which isn\u2019t connected in this local/offline view.'));
    return;
  }

  async function load() {
    grid.replaceChildren(h('div', { class: 'brief-loading meta' }, 'Loading\u2026'));
    let data;
    try { data = await (await fetch(apiBase() + '/briefs?limit=60')).json(); } catch { data = null; }
    const briefs = (data && data.briefs) || [];
    if (!briefs.length) {
      grid.replaceChildren(h('div', { class: 'empty' }, 'The first brief is on its way \u2014 a new one is generated automatically each day.'));
      return;
    }
    grid.replaceChildren(...briefs.map(card));
  }

  function card(b) {
    const link = apiBase() + '/brief/' + b.slug;
    const el = h('article', { class: 'brief-card' },
      h('a', { class: 'brief-card-link', href: link, target: '_blank', rel: 'noopener' },
        b.image
          ? h('div', { class: 'brief-thumb', style: `background-image:url('${b.image}')` })
          : h('div', { class: 'brief-thumb brief-thumb-fallback' }, icon('search', 28)),
        h('div', { class: 'brief-card-body' },
          h('div', { class: 'brief-card-top' },
            h('span', { class: 'brief-badge' }, b.div || 'Sports science'),
            h('span', { class: 'brief-date' }, fmtDate(b.date))),
          h('h3', { class: 'brief-card-title' }, b.title),
          h('p', { class: 'brief-card-dek' }, b.dek || ''),
          h('span', { class: 'brief-read' }, 'Read the brief ', icon('external', 14)))));
    if (canManage()) {
      el.append(h('div', { class: 'brief-admin' },
        h('button', {
          class: 'btn small ghost', type: 'button', title: 'Remove this brief',
          onclick: async e => {
            e.preventDefault();
            if (!confirm('Remove the brief \u201c' + b.title + '\u201d (' + fmtDate(b.date) + ')? This hides it from the site and the sitemap.')) return;
            try { await api('/brief/' + encodeURIComponent(b.slug), { method: 'DELETE' }); toast('Brief removed'); load(); }
            catch (err) { toast(err.message || 'Could not remove the brief'); }
          },
        }, icon('close', 14), ' Delete')));
    }
    return el;
  }

  // Owner tools: briefs publish automatically every day; this lets the owner generate (or
  // refresh) today's brief on demand and manage the queue.
  if (canManage()) {
    const genBtn = h('button', { class: 'btn small', type: 'button' }, icon('book', 15), ' Generate / refresh today\u2019s brief');
    genBtn.onclick = async () => {
      genBtn.disabled = true; const old = genBtn.textContent; genBtn.textContent = 'Working\u2026';
      try {
        const res = await api('/brief/run', { method: 'POST', body: { force: true } });
        toast(res && res.error ? res.error : 'Today\u2019s brief is ready'); load();
      } catch (err) { toast(err.message || 'Could not generate the brief'); }
      finally { genBtn.disabled = false; genBtn.textContent = old; }
    };
    toolbar.append(h('span', { class: 'brief-admin-tag' }, icon('check', 14), ' Auto-publishes daily'), genBtn);
  }

  load();
}
