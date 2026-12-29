// AI mode for a paper's figures, charts and tables (the figure viewer and the visual sections).
// For each item it gives an estimated reading under fixed headings: in one sentence, what it shows, what it means,
// the idea behind it, the authors' mindset, what makes it distinctive, and how to read it carefully. It reads the
// image itself when the Evidara server's vision route is available (/ai/figure); otherwise it works from the caption,
// the table's own cells and the paragraphs of the paper that cite the item, and says so. Every reading is labelled
// as AI, never as part of the paper, and is kept on this device.
// "Build my understanding" pulls every reading of the paper together with the reader's own notes into one picture.
import { h } from './util.js';
import { CONFIG } from './config.js';
import { figCandidates } from './figures.js';

const KEY = 'evidara.figai.v1', MAX = 600;
const papers = new Map();                                  // key -> { title, journal, year, doi, pmcid, abstract, paras: [] }
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- what the AI may read ----------
export function setPaper(key, info) {
  if (!key || !info) return;
  const paras = [];
  for (const s of info.sections || []) {
    for (const p of s.paras || []) paras.push({ sec: s.title, text: strip(p) });
    for (const ss of s.subs || []) for (const p of ss.paras || []) paras.push({ sec: ss.title || s.title, text: strip(p) });
  }
  papers.set(key, { title: info.title || '', journal: info.journal || '', year: String(info.year || ''), doi: info.doi || '', pmcid: info.pmcid || '', abstract: strip(info.abstract), paras });
}
export const paperOf = key => papers.get(key) || null;

// Paragraphs that cite this item ("Figure 4", "Fig. 4B", "Figures 3 and 4", "Table 2").
function citing(P, label, kind) {
  if (!P) return [];
  const num = (String(label).match(/(S?\d+)/) || [])[1];
  if (!num) return [];
  const word = kind === 'table' ? 'tables?' : '(?:fig(?:ure)?s?)';
  const re = new RegExp(`\\b${word}\\.?\\s*((?:S?\\d+[A-Za-z]?\\s*(?:,|and|&|–|-|to)?\\s*)+)`, 'gi');
  const hits = [];
  for (const p of P.paras) {
    let m, yes = false; re.lastIndex = 0;
    while ((m = re.exec(p.text))) {
      const nums = m[1].match(/S?\d+/g) || [];
      if (nums.includes(num)) yes = true;
      const rng = m[1].match(/(\d+)\s*(?:–|-|to)\s*(\d+)/);           // "Figures 2–5"
      if (rng && +num >= +rng[1] && +num <= +rng[2]) yes = true;
    }
    if (yes) hits.push(p);
  }
  return hits.slice(0, 8);
}
const tableText = t => {
  if (!t) return '';
  const rows = [...(t.head || []), ...(t.rows || [])].map(r => (r || []).map(c => strip(c && typeof c === 'object' ? c.t ?? c.text ?? '' : c)).join(' | '));
  return rows.join('\n').slice(0, 20000);
};

// ---------- cache (this device only) ----------
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = m => { try { const e = Object.entries(m); localStorage.setItem(KEY, JSON.stringify(e.length > MAX ? Object.fromEntries(e.sort((a, b) => b[1].at - a[1].at).slice(0, MAX)) : m)); } catch { /* storage off */ } };
export const cached = itemKey => load()[itemKey] || null;
export const readingsOf = paperKey => Object.entries(load()).filter(([k, v]) => v.paper === paperKey && !v.synth).map(([k, v]) => ({ itemKey: k, ...v }));
export const synthesisOf = paperKey => load()['synth|' + paperKey] || null;

// ---------- the call ----------
async function server(body) {
  if (!CONFIG.apiUrl) throw new Error('Evidara AI needs the Evidara server');
  const { api, token } = await import('./backend.js');
  if (!token()) throw new Error('Sign in to use Evidara AI (free, with a daily allowance).');
  try { return await api('/ai/figure', { method: 'POST', body }); }
  catch (e) {
    if (!/^Not found$/i.test(e.message)) throw e;
    // The vision route is not on the server yet: explain from the text, through the existing study chat.
    const { askAI } = await import('./api.js');
    const q = body.task === 'synthesis'
      ? 'Build an overall understanding of this paper from its figures and tables. In the third person, use these "## " headings: The story the figures tell together; How they connect; The central idea; The authors\' mindset; What makes this paper distinctive; What stays uncertain.' + (body.labels ? ' Readings so far: ' + body.labels.slice(0, 300) + '.' : '')
      : `Explain ${body.label} in the third person. Use these "## " headings: In one sentence; What it shows; What it means; The idea behind it; The mindset (why it is shown this way); What makes it distinctive; How to read it carefully. Quote numbers exactly.`;
    const text = [body.task === 'item' ? `${body.kind === 'table' ? 'TABLE' : 'FIGURE'} ${body.label}\nCaption: ${body.caption || '(none)'}` : '', body.table ? 'Table cells:\n' + body.table : '', body.context].filter(Boolean).join('\n\n');
    const r = await askAI(q, [{ title: body.title, journal: body.journal, year: body.year, doi: body.doi, text }], 'standard', 'intermediate', { mode: 'study', engine: 'gemma' });
    return { text: r.answer, basis: body.kind === 'table' && body.table ? 'table' : 'text', model: r.model, fallback: true };
  }
}

// item: { label, caption, href, kind: 'figure'|'table', table }
export async function analyse(paperKey, itemKey, item, { force = false } = {}) {
  const c = cached(itemKey);
  if (c && !force) return c;
  const P = paperOf(paperKey);
  const cites = citing(P, item.label, /^\s*table/i.test(item.label || '') ? 'table' : item.kind);
  const context = [P?.abstract ? 'Abstract: ' + P.abstract.slice(0, 3000) : '', cites.length ? 'Paragraphs that cite it:\n' + cites.map(p => `(${p.sec}) ${p.text}`).join('\n\n').slice(0, 12000) : 'No paragraph in the loaded text cites it by number.'].filter(Boolean).join('\n\n');
  const images = item.kind === 'figure' && P?.pmcid && item.href ? figCandidates(P.pmcid, item.href) : [];
  const r = await server({ task: 'item', label: item.label || (item.kind === 'table' ? 'Table' : 'Figure'), kind: item.kind, caption: strip(item.caption).slice(0, 4000), table: item.kind === 'table' ? tableText(item.table) : '', images,
    title: P?.title, journal: P?.journal, year: P?.year, doi: P?.doi, context });
  const out = { paper: paperKey, label: item.label, kind: item.kind, text: r.text, basis: r.basis || 'text', cites: cites.length, at: Date.now() };
  const m = load(); m[itemKey] = out; save(m);
  return out;
}

// Everything read so far for this paper, plus the reader's own explanations, into one picture.
export async function synthesise(paperKey, notesOf = () => '') {
  const R = readingsOf(paperKey);
  if (!R.length) throw new Error('Explain at least one figure or table first.');
  const P = paperOf(paperKey);
  const context = [P?.abstract ? 'Abstract: ' + P.abstract.slice(0, 3000) : '',
    ...R.map(x => `=== ${x.label} (AI reading, from ${BASIS[x.basis] || x.basis}) ===\n${x.text}` + (notesOf(x.itemKey) ? `\nThe reader's own note: ${notesOf(x.itemKey)}` : ''))].join('\n\n').slice(0, 58000);
  const r = await server({ task: 'synthesis', label: 'all', labels: R.map(x => x.label).join(', '), kind: 'figure', title: P?.title, journal: P?.journal, year: P?.year, doi: P?.doi, context });
  const out = { paper: paperKey, synth: true, text: r.text, n: R.length, labels: R.map(x => x.label), at: Date.now() };
  const m = load(); m['synth|' + paperKey] = out; save(m);
  return out;
}

// ---------- display ----------
export const BASIS = { image: 'the image itself, its caption and the text that cites it', table: 'the table\'s own cells, its caption and the text that cites it', text: 'the caption and the text that cites it (the picture itself was not read)' };
export function render(text) {
  const box = h('div', { class: 'figai-body' });
  let ul = null;
  for (const raw of String(text || '').split(/\n+/)) {
    const line = raw.trim(); if (!line) continue;
    const hd = line.match(/^#{1,4}\s*(.+)$/) || line.match(/^\*\*(.+?)\*\*:?$/);
    if (hd) { ul = null; box.append(h('h4', {}, hd[1].replace(/\*\*/g, ''))); continue; }
    const li = line.match(/^[-*•]\s+(.+)$/);
    if (li) { if (!ul) { ul = h('ul', {}); box.append(ul); } ul.append(h('li', {}, li[1].replace(/\*\*/g, ''))); continue; }
    ul = null; box.append(h('p', {}, line.replace(/\*\*/g, '')));
  }
  return box;
}
export const basisLine = r => h('p', { class: 'figai-basis' }, h('b', {}, 'AI estimate'), ` · read from ${BASIS[r.basis] || r.basis}. Not part of the paper and not graded: check it against the figure and the text.`);

// One item's AI card. auto: start reading straight away. onAdd(sentence): copy the one-sentence reading into the reader's note.
export function aiCard(paperKey, itemKey, item, { auto = false, onAdd } = {}) {
  const box = h('div', { class: 'figai', 'aria-live': 'polite' });
  const head = h('div', { class: 'figai-head' }, h('b', {}, '✦ AI explain'), h('span', { class: 'meta' }, ` · ${item.label || (item.kind === 'table' ? 'Table' : 'Figure')}`));
  const show = r => {
    const one = (String(r.text).match(/#+\s*In one sentence\s*\n+([^\n#]+)/i) || [])[1]?.trim();
    box.replaceChildren(head, basisLine(r), render(r.text), h('div', { class: 'row figai-acts' },
      onAdd && one ? h('button', { class: 'btn small ghost', type: 'button', onclick: e => { onAdd(one); e.currentTarget.textContent = 'Added ✓'; e.currentTarget.disabled = true; } }, 'Add the one-sentence reading to my explanation') : null,
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => run(true) }, 'Read again')));
  };
  const run = async force => {
    box.replaceChildren(head, h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ` Reading ${item.label || 'this item'}: the ${item.kind === 'table' ? 'table cells' : 'image'}, its caption and the paragraphs that cite it…`));
    try { show(await analyse(paperKey, itemKey, item, { force })); }
    catch (e) { box.replaceChildren(head, h('p', { class: 'meta' }, e.message || 'Could not read it right now.'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => run(false) }, 'Try again')); }
  };
  const c = cached(itemKey);
  if (c) show(c);
  else if (auto) run(false);
  else box.replaceChildren(head, h('p', { class: 'meta' }, 'An estimated reading of this item: what it shows, what it means, the idea and mindset behind it, and what makes it distinctive.'),
    h('button', { class: 'btn small', type: 'button', onclick: () => run(false) }, '✦ Explain with AI'));
  return box;
}

// The paper-level panel: explain every figure and table one after another, then build one understanding of the whole paper.
// items: [{ k, item }]. notesOf(k): the reader's own explanation for that item.
export function paperPanel(paperKey, items, notesOf = () => '', { onItem } = {}) {
  const box = h('details', { class: 'figai-paper card', open: true });
  const status = h('p', { class: 'meta' });
  const synthBox = h('div', { class: 'figai-synth' });
  let busy = false;
  const count = () => items.filter(x => cached(x.k)).length;
  const paint = () => { status.textContent = `${count()} of ${items.length} figure${items.length === 1 ? '' : 's'} and table${items.length === 1 ? '' : 's'} explained so far (kept on this device).`; };
  const showSynth = s => synthBox.replaceChildren(h('h4', {}, 'What I understand of this paper so far'),
    h('p', { class: 'figai-basis' }, h('b', {}, 'AI estimate'), ` · built from ${s.n} reading${s.n === 1 ? '' : 's'} (${(s.labels || []).join(', ')}) and your own explanations. Not part of the paper and not graded.`), render(s.text));
  const all = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    if (busy) return; busy = true; all.disabled = true;
    let i = 0, failed = 0;
    for (const x of items) {
      i++;
      if (cached(x.k)) continue;
      status.textContent = `Reading ${x.item.label || 'item ' + i} (${i} of ${items.length})…`;
      try { await analyse(paperKey, x.k, x.item); onItem?.(x.k); }
      catch (e) { failed++; if (/sign in|limit|allowance|not switched on/i.test(e.message)) { status.textContent = e.message; busy = false; all.disabled = false; return; } }
    }
    busy = false; all.disabled = false; paint();
    if (failed) status.textContent += ` ${failed} could not be read this time; press again to retry them.`;
  } }, `✦ Explain every figure & table (${items.length})`);
  const build = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
    if (busy) return; busy = true; build.disabled = true;
    synthBox.replaceChildren(h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ' Pulling every reading and your explanations together…'));
    try { showSynth(await synthesise(paperKey, notesOf)); } catch (e) { synthBox.replaceChildren(h('p', { class: 'meta' }, e.message)); }
    busy = false; build.disabled = false;
  } }, 'Build my understanding of the whole paper');
  box.append(h('summary', {}, h('h3', {}, '✦ AI mode for figures, charts and tables'), status),
    h('p', { class: 'meta' }, 'Evidara AI explains each item in plain sentences: what it shows, what it means, the idea behind it, the authors\' mindset in showing it this way, and what makes it distinctive. Then it builds up one understanding of the whole paper from those readings and your own notes. It reads the image itself where the server can; otherwise it works from the caption, the table cells and the paragraphs that cite the item, and says which. Every reading is an automatic estimate: check it against the paper.'),
    h('div', { class: 'row' }, all, build), synthBox);
  paint();
  const s = synthesisOf(paperKey); if (s) showSynth(s);
  return box;
}
