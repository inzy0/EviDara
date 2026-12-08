// Background searches: a Research-hub search keeps running even if you move around Evidara. When it finishes, a
// small popup tells you it's done with a link to open the results, and the results are cached in memory so opening
// them again doesn't restart the search. A floating chip shows searches still running.
import { h } from './util.js';

const jobs = new Map();        // id -> job
const subs = new Map();        // id -> Set(cb) : live viewers of a job
const listeners = new Set();   // global listeners (floating indicator)
let seq = 0;

export const list = () => [...jobs.values()];
export const getJob = id => jobs.get(id);
export const onJobs = fn => (listeners.add(fn), fn(list()), () => listeners.delete(fn));
const emit = () => listeners.forEach(fn => { try { fn(list()); } catch {} });
const notify = id => subs.get(id)?.forEach(cb => { try { cb(jobs.get(id)); } catch {} });
const jobForKey = key => [...jobs.values()].find(j => j.key === key);

// Subscribe a view to a job; the callback fires immediately with the current job, and on every update.
// While at least one viewer is subscribed the job is "watched" and no done-popup is shown.
export function subscribe(id, cb) {
  if (!subs.has(id)) subs.set(id, new Set());
  subs.get(id).add(cb);
  const j = jobs.get(id); if (j) { j.viewers++; cb(j); }
  return () => { subs.get(id)?.delete(cb); const jj = jobs.get(id); if (jj) jj.viewers = Math.max(0, jj.viewers - 1); };
}

// Start (or reuse) a search job. runner({ onSource, onItems }) must resolve to the final items array.
export function startSearch({ where = 'hub', key, q, label, href, runner }) {
  const k = key || String(q || '').trim().toLowerCase();
  const existing = jobForKey(k);
  if (existing && (!existing.done || Date.now() - (existing.doneAt || 0) < 10 * 60 * 1000)) return existing;
  const id = 'bg' + (++seq) + Date.now().toString(36);
  const job = { id, where, key: k, q: q || '', label: label || q || 'search', href, items: [], sources: new Map(), done: false, error: null, viewers: 0, startedAt: Date.now(), doneAt: 0 };
  jobs.set(id, job); emit();
  (async () => {
    try {
      const items = await runner({
        onSource: (sid, n, err) => { job.sources.set(sid, err ? 'unavailable' : String(n)); notify(id); emit(); },
        onItems: ranked => { job.items = ranked; notify(id); },
      });
      job.items = items || job.items;
    } catch (e) { job.error = e?.message || 'Search failed'; }
    job.done = true; job.doneAt = Date.now(); notify(id); emit();
    if (job.viewers === 0) announce(job);  // user moved away → tell them it's ready
  })();
  return job;
}

// "It's done — have a look" popup with a link to open the results.
function announce(job) {
  const existing = document.querySelector(`.bgdone[data-job="${job.id}"]`); if (existing) return;
  const open = () => { location.hash = job.href || `#hub?q=${encodeURIComponent(job.q)}`; pop.remove(); };
  const pop = h('div', { class: 'bgdone', 'data-job': job.id, role: 'status' },
    h('div', { class: 'bgdone-ico' }, job.error ? '!' : '✓'),
    h('div', { class: 'bgdone-body' }, h('b', {}, job.error ? 'Search couldn’t finish' : 'Your search is ready'),
      h('div', { class: 'meta' }, job.error ? job.error.slice(0, 60) : `${job.items.length.toLocaleString()} result${job.items.length === 1 ? '' : 's'} · ${String(job.label).slice(0, 52)}`)),
    h('div', { class: 'bgdone-act' },
      job.error ? null : h('button', { class: 'btn small', type: 'button', onclick: open }, 'Open'),
      h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Dismiss', onclick: () => pop.remove() }, '×')));
  document.body.append(pop);
  requestAnimationFrame(() => pop.classList.add('in'));
  setTimeout(() => { if (pop.isConnected) { pop.classList.add('out'); setTimeout(() => pop.remove(), 400); } }, 18000);
}

// Floating chip listing searches still running; mounted once at startup.
export function mountSearchIndicator() {
  if (document.getElementById('bgsearchbar')) return;
  const bar = h('div', { id: 'bgsearchbar', class: 'bgbar', hidden: true });
  document.body.append(bar);
  onJobs(all => {
    const running = all.filter(j => !j.done);
    bar.hidden = !running.length;
    bar.replaceChildren(...running.map(j => h('button', { class: 'bgchip', type: 'button', title: 'Open this search when it is ready',
      onclick: () => { location.hash = j.href || `#hub?q=${encodeURIComponent(j.q)}`; } },
      h('span', { class: 'bgspin', 'aria-hidden': 'true' }), h('span', {}, `Searching · ${String(j.label).slice(0, 28)}`),
      j.items.length ? h('span', { class: 'bgcount' }, j.items.length.toLocaleString()) : null)));
  });
}
