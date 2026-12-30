// Research hub screening tools, kept in this browser only:
//  - exclusion reasons per record (PRISMA-style), remembered per search so a re-run keeps your decisions;
//  - the duplicate review: pairs merged only because their titles were similar, which you can confirm or split;
//  - saved searches: the whole hub search (topic, umbrella topics, databases, depth) to run again, with the
//    records that are new since your last run marked.
// Nothing here is sent anywhere.
import { h, toast } from './util.js';

const SCREEN = 'evidara.hubscreen.v1', SAVED = 'evidara.hubsaved.v1', MAX_SCREENS = 40, MAX_SAVED = 15, MAX_SEEN = 3000;
const read = k => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { return {}; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

// Short stable hash (FNV-1a, 32-bit) used for search keys and the "seen" record list.
export function hash(s) {
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
  return x.toString(36);
}
export const searchKey = expr => hash(String(expr || '').toLowerCase().replace(/\s+/g, ' ').trim());

export const REASONS = [
  ['population', 'Wrong population'],
  ['intervention', 'Wrong intervention or exposure'],
  ['comparator', 'Wrong comparison'],
  ['outcome', 'Wrong outcome'],
  ['design', 'Wrong study design'],
  ['notprimary', 'Not primary research'],
  ['duplicate', 'Duplicate publication'],
  ['language', 'Language we cannot read'],
  ['nofull', 'Full text not available'],
  ['other', 'Other reason'],
];
export const reasonName = id => (REASONS.find(r => r[0] === id) || [, 'Other reason'])[1];

// --- Screening decisions (per search) ---
// { [searchKey]: { ex: { itemId: reasonId }, split: [recId], same: [recId], at } }
export function screen(skey) {
  const all = read(SCREEN); const s = all[skey] || {};
  return { ex: s.ex || {}, split: s.split || [], same: s.same || [] };
}
export function saveScreen(skey, s) {
  const all = read(SCREEN);
  all[skey] = { ex: s.ex, split: s.split, same: s.same, at: Date.now() };
  const keys = Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0));
  for (const k of keys.slice(MAX_SCREENS)) delete all[k];
  if (!write(SCREEN, all)) toast('Your browser storage is full, so this decision is kept only until you leave the page');
}

// --- Saved searches ---
// { id, label, free, picked:[label], mode, srcs:[id], depth, savedAt, lastRun, seen:[hash] }
export const savedAll = () => Object.values(read(SAVED)).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
export const getSaved = id => read(SAVED)[id] || null;
export function saveSearch(spec) {
  const all = read(SAVED);
  if (!all[spec.id] && Object.keys(all).length >= MAX_SAVED) { toast(`You can save up to ${MAX_SAVED} hub searches; remove one first`); return false; }
  all[spec.id] = { ...(all[spec.id] || {}), ...spec, savedAt: all[spec.id]?.savedAt || Date.now() };
  return write(SAVED, all);
}
export function removeSaved(id) { const all = read(SAVED); delete all[id]; write(SAVED, all); }
// Call once when a run of a saved search finishes. Returns the set of item ids not seen in earlier runs
// (null on the first run, when everything would be "new"), and remembers this run's records.
export function noteRun(id, items) {
  const all = read(SAVED); const s = all[id]; if (!s) return null;
  const prev = new Set(s.seen || []);
  const first = !s.lastRun;
  const fresh = first ? null : new Set(items.filter(x => !prev.has(hash(x.id))).map(x => x.id));
  // Keep earlier records first so a long-lived search doesn't forget them, then add this run's, up to the cap.
  const merged = [...prev]; for (const x of items) { if (merged.length >= MAX_SEEN) break; const k = hash(x.id); if (!prev.has(k)) merged.push(k); }
  s.prevRun = s.lastRun || null; s.lastRun = Date.now(); s.seen = merged.slice(0, MAX_SEEN);
  write(SAVED, all);
  return fresh;
}

// The duplicate review panel. pairs: [{ cur, sim }] where sim = { rec, ... } from api.js searchAll.
// onSplit(cur, sim) / onSame(cur, sim) apply a decision; the panel redraws itself.
export function dupPanel(items, { onSplit, onSame, counts }) {
  const box = h('div', { class: 'card hubdup' });
  const draw = () => {
    const pairs = items.flatMap(cur => (cur.similar || []).filter(s => !s.done).map(sim => ({ cur, sim })));
    const done = items.reduce((t, x) => t + (x.similar || []).filter(s => s.done).length, 0) + (counts.split || 0);
    box.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Duplicate review'), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: () => box.remove() }, '×')),
      h('p', { class: 'meta' }, `Records found in more than one database are merged into one. Among the records listed, ${counts.doi.toLocaleString()} merges matched on the same DOI and ${counts.title.toLocaleString()} on an identical title; those are safe.${counts.repeat ? ` ${counts.repeat.toLocaleString()} ${counts.repeat === 1 ? 'was a record' : 'were records'} returned twice by the same database.` : ''} ${counts.similar.toLocaleString()} matched only because the titles were very similar, so they are listed here for you to check.`),
      pairs.length ? h('p', { class: 'meta' }, `${pairs.length} to check${done ? ` · ${done} checked` : ''}. "Keep separate" puts the second record back into the list as its own entry.`)
        : h('p', {}, done ? `All ${done} similar-title merges have been checked.` : 'No merges here relied on similar titles alone.'),
      ...pairs.slice(0, 60).map(({ cur, sim }) => {
        const rec = sim.rec;
        const side = (x, lab) => h('div', { class: 'hubdup-rec' }, h('span', { class: 'meta tiny' }, lab), h('b', {}, x.title),
          h('div', { class: 'meta' }, [x.year, x.journal, (x.dbs || []).join(', '), x.doi ? 'DOI ' + x.doi : 'no DOI'].filter(Boolean).join(' · ')));
        return h('div', { class: 'hubdup-pair' }, side(cur, 'Kept'), side(rec, 'Merged into it'),
          h('div', { class: 'row hubdup-act' },
            h('button', { class: 'btn small ghost', type: 'button', onclick: () => { onSame(cur, sim); draw(); } }, 'Same study'),
            h('button', { class: 'btn small', type: 'button', onclick: () => { onSplit(cur, sim); draw(); } }, 'Keep separate')));
      }),
      pairs.length > 60 ? h('p', { class: 'meta' }, `${pairs.length - 60} more appear as you check these.`) : null);
  };
  draw();
  return box;
}

// Per-record "Exclude…" control; current = reason id or ''. onPick(reasonId or '').
export function excludeControl(current, onPick) {
  if (current) return h('span', { class: 'chip sm warn hubex-on' }, 'Excluded: ' + reasonName(current),
    h('button', { class: 'linkbtn', type: 'button', 'aria-label': 'Undo exclusion', onclick: () => onPick('') }, ' undo'));
  return h('select', { class: 'hubex', 'aria-label': 'Exclude this record, with a reason', onchange: e => { const v = e.target.value; if (v) onPick(v); } },
    h('option', { value: '' }, 'Exclude…'), ...REASONS.map(([id, l]) => h('option', { value: id }, l)));
}
