// Notebook tools that use no AI at all: concept map, key terms with every sentence they appear in (word explorer),
// quote cards, PDF page images, the quoted presentation and the quoted audio. Everything here is taken word for
// word from the sources.
import { h, splitSentences } from './util.js';
import { coverDataUrl } from './imagegen.js';

const NB_STOP = new Set(('the a an and or of to in on for with by from as at is are was were be been being this that these those it its their our your they we you have has had not no but if then than so such into over under between within without across about using used use based study studies result results method methods conclusion conclusions background introduction discussion figure table ref also may can could would should will more most less many much per via among during each other both some all one two three four five six seven eight nine ten new high low data analysis group groups significant total compared associated effects effect patients patient participants however therefore thus while which when what where who whom whose there here only very first second third ' +
  'test document paper article describes described describe recorded record measured measure measuring showed show shown found find include included including performed perform reported report given according following followed cent percent every after before since whether either neither same different similar several various common commonly overall respectively usually often still further received taking take taken made make makes need needs needed well like even just because though although yet additional greater lower higher larger smaller increased decreased improved improve improvement reduced reduce year years week weeks month months day days time times number numbers level levels value values rate rates mean median range score scores type types case cases set sets part parts way ways point points end aim aims objective objectives evidence evaluate evaluated assessment assessed assess outcome outcomes primary secondary main et al fig doi http https www org eleven twelve thirteen fourteen fifteen sixteen eighteen twenty thirty forty fifty sixty hundred thousand repeated follow percent').split(/\s+/));
const textOf = s => (s.paras || [s.text || '']).join(' ');

// Key concepts: repeated two-word phrases first ("quadriceps strength"), chained into longer ones, then single terms.
export function topConcepts(text, n = 6) {
  const toks = (String(text).toLowerCase().match(/[a-z][a-z-]+/g) || []);
  const ok = w => w.length > 3 && w.length < 25 && !NB_STOP.has(w);
  const uni = new Map(), bi = new Map();
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i]; if (ok(w)) uni.set(w, (uni.get(w) || 0) + 1);
    const nx = toks[i + 1]; if (nx && ok(w) && ok(nx)) { const k = w + ' ' + nx; bi.set(k, (bi.get(k) || 0) + 1); }
  }
  const phrases = [...bi.entries()].filter(e => e[1] > 1).sort((a, b) => b[1] - a[1]);
  const stem = w => w.replace(/(ies|es|s)$/, '');
  const out = [], used = new Set(); const has = w => used.has(stem(w));
  for (const [k] of phrases) {
    if (out.length >= Math.ceil(n * 0.6)) break;
    const [x, y] = k.split(' ');
    const j = out.findIndex(o => o.split(' ').at(-1) === x && o.split(' ').length < 4);
    if (j >= 0) { out[j] = `${out[j]} ${y}`; used.add(stem(y)); continue; }
    const j2 = out.findIndex(o => o.split(' ')[0] === y && o.split(' ').length < 4);
    if (j2 >= 0) { out[j2] = `${x} ${out[j2]}`; used.add(stem(x)); continue; }
    if (has(x) && has(y)) continue;
    out.push(k); used.add(stem(x)); used.add(stem(y));
  }
  for (const [w] of [...uni.entries()].filter(e => e[1] > 1).sort((a, b) => b[1] - a[1])) { if (out.length >= n) break; if (!has(w)) { out.push(w); used.add(stem(w)); } }
  return out;
}

const MOTIFS = ['bloom', 'streams', 'grid', 'mosaic', 'layers', 'steps', 'rings', 'cells', 'arms'];
export function motifFor(title, i = 0) {
  const t = String(title).toLowerCase();
  if (/abstract|summary|overview|why/.test(t)) return 'rings';
  if (/intro|background|rationale|question|gap/.test(t)) return 'streams';
  if (/method|design|protocol|participant|sample|procedure|measure|statistic|how/.test(t)) return 'grid';
  if (/result|finding|outcome|effect|number/.test(t)) return 'mosaic';
  if (/discussion|interpret|implication|fits|earlier/.test(t)) return 'layers';
  if (/conclusion|recommend|practice|takeaway|means/.test(t)) return 'steps';
  if (/limitation|bias|strength|reliab|disagree|differ/.test(t)) return 'arms';
  return MOTIFS[i % MOTIFS.length];
}
export const art = (title, concepts = [], i = 0, journal = '') => coverDataUrl({ id: title + i, title: `${title} ${concepts.join(' ')}`.trim(), journal, pubTypes: [], mesh: concepts, motif: motifFor(title, i) }, { w: 1280, h: 720, withText: false });

const sentScore = t => (/\d/.test(t) ? 2 : 0) + (/signif|increas|decreas|reduc|improv|associat|conclud|found|showed|demonstrat|effect|higher|lower|risk|benefit|outcome|evidence|recommend/i.test(t) ? 2 : 0) + Math.min(1, t.length / 300);
export function bestSentence(sec) {
  const all = splitSentences(textOf(sec)); const c = all.filter(t => t.length > 55 && t.length < 340);
  return c.length ? c.slice().sort((a, b) => sentScore(b) - sentScore(a))[0] : (all[0] || textOf(sec)).slice(0, 220);
}

export function allSections(docs) { return docs.flatMap(d => d.sections.map(s => ({ title: docs.length > 1 ? `${d.title.slice(0, 40)} · ${s.title}` : s.title, paras: s.paras, doc: d.id }))); }
export function sectionHighlights(docs, max = 40) {
  const all = allSections(docs); const wc = x => (textOf(x).match(/\S+/g) || []).length;
  const totalW = all.reduce((n, x) => n + wc(x), 0) || 1; let run = 0;
  for (const x of all) { x.pos = run / totalW; run += wc(x); }
  const secs = all.filter(s => wc(s) > 25); if (!secs.length) return [];
  const step = secs.length > max ? secs.length / max : 1;
  const picked = step > 1 ? secs.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)) : secs;
  return picked.slice(0, max).map(sec => ({ title: sec.title, sentence: bestSentence(sec), concepts: topConcepts(textOf(sec), 5), pos: sec.pos || 0 }));
}
export function conceptMap(docs) {
  const secs = allSections(docs); const allText = secs.map(textOf).join(' ');
  const ess = secs.filter(s => /result|finding|conclusion|recommend|implication|significance|key/i.test(s.title));
  return { total: secs.length, words: secs.reduce((n, s) => n + (textOf(s).match(/\S+/g) || []).length, 0), docConcepts: topConcepts(allText, 16),
    essentials: (ess.length ? ess : secs).slice(0, 6).map(s => ({ title: s.title, sentence: bestSentence(s) })),
    sections: secs.map(s => ({ title: s.title, words: (textOf(s).match(/\S+/g) || []).length, concepts: topConcepts(textOf(s), 4) })) };
}
export function conceptCard(docs) {
  const cm = conceptMap(docs);
  return h('div', { class: 'nbconcept' },
    h('p', { class: 'meta' }, `${cm.total} sections · ${cm.words.toLocaleString()} words read. Main ideas ranked by how often they appear; each section with its own concepts; essential points quoted word for word. No AI.`),
    h('div', { class: 'cmtop' }, h('b', {}, 'Main concepts across your sources'), h('div', { class: 'chips' }, ...(cm.docConcepts.length ? cm.docConcepts.map(c => h('span', { class: 'chip' }, c)) : [h('span', { class: 'meta' }, 'Not enough repeated terms to rank.')]))),
    h('div', { class: 'cmgrid' }, ...cm.sections.slice(0, 120).map(sx => h('div', { class: 'cmnode' }, h('b', {}, sx.title), h('div', { class: 'meta' }, `${sx.words.toLocaleString()} words`), sx.concepts.length ? h('div', { class: 'chips' }, ...sx.concepts.map(c => h('span', { class: 'chip sm' }, c))) : null))),
    h('div', { class: 'cmess' }, h('b', {}, 'Essential points (quoted)'), ...cm.essentials.map(e => h('div', { class: 'cmessrow' }, h('span', { class: 'chip ok' }, e.title.slice(0, 32)), h('span', {}, e.sentence)))));
}

// Word explorer: key terms; for a term, every sentence it appears in (verbatim, with its place) and the terms it
// appears together with most often (its "interactions").
export function termIndex(passages) {
  const text = passages.map(p => p.text).join(' ');
  const terms = topConcepts(text, 40);
  return terms.map(t => ({ term: t, count: passages.reduce((n, p) => n + (p.text.toLowerCase().split(t).length - 1), 0) })).filter(x => x.count > 0).sort((a, b) => b.count - a.count);
}
export function termDetail(passages, term, terms) {
  const t = term.toLowerCase(); const hits = [];
  for (const p of passages) {
    if (!p.text.toLowerCase().includes(t)) continue;
    for (const s of splitSentences(p.text)) if (s.toLowerCase().includes(t)) hits.push({ s, p });
  }
  const co = new Map();
  for (const p of passages) { const lt = p.text.toLowerCase(); if (!lt.includes(t)) continue; for (const o of terms) if (o.term !== term && lt.includes(o.term)) co.set(o.term, (co.get(o.term) || 0) + 1); }
  return { hits, together: [...co.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12) };
}

// Quote card image (1080×1350) drawn with the current theme.
export function quoteCard(text, title) {
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1350;
  const x = c.getContext('2d'); const css = getComputedStyle(document.documentElement); const v = n => css.getPropertyValue(n).trim();
  const g = x.createLinearGradient(0, 0, 1080, 1350); g.addColorStop(0, v('--accent-3')); g.addColorStop(.65, v('--deep')); g.addColorStop(1, '#140c1c');
  x.fillStyle = g; x.fillRect(0, 0, 1080, 1350);
  x.globalAlpha = .5; const rg = x.createRadialGradient(860, 220, 20, 860, 220, 420); rg.addColorStop(0, v('--petal-b')); rg.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = rg; x.fillRect(0, 0, 1080, 1350); x.globalAlpha = 1;
  const disp = v('--font-display'), body = v('--font-body');
  x.fillStyle = v('--accent'); x.font = `800 150px ${disp}`; x.fillText('“', 80, 250);
  x.fillStyle = '#fff';
  let size = 58; let lines;
  const wrap = (t, w) => { const ws = t.split(/\s+/); const out = []; let cur = ''; for (const wd of ws) { const tt = cur ? cur + ' ' + wd : wd; if (x.measureText(tt).width > w && cur) { out.push(cur); cur = wd; } else cur = tt; } if (cur) out.push(cur); return out; };
  do { x.font = `700 ${size}px ${body}`; lines = wrap(text, 900); size -= 2; } while (lines.length * size * 1.3 > 760 && size > 26);
  lines.forEach((l, i) => x.fillText(l, 90, 340 + i * (size + 2) * 1.3));
  x.fillStyle = 'rgba(255,255,255,.75)'; x.font = `500 30px ${body}`;
  wrap(title, 900).slice(0, 2).forEach((l, i) => x.fillText(l, 90, 1180 + i * 40));
  x.fillStyle = '#fff'; x.font = `800 30px ${disp}`; x.fillText('EVIDARA', 90, 1290);
  x.font = `500 22px ${body}`; x.fillStyle = 'rgba(255,255,255,.6)'; x.fillText('Quoted word for word from the source document', 330, 1290);
  return c;
}
