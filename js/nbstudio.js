// Notebook Studio: audio overview (two hosts, up to ~30 minutes, joinable), video overview, mind map, reports,
// flashcards, quiz, images, and the no-AI tools. Every AI output is built from numbered passages of the member's
// sources and checked in the browser (citations, numbers, quotations) before it is shown or spoken.
import { h, toast, download, copyText, uid } from './util.js';
import * as Pod from './podcast.js';
import * as Lib from './library.js';
import * as Audio from './audio.js';
import * as P from './prompts.js';
import { vars, updateQuotaLine } from './core.js';
import { videoPlayer } from './vplayer.js';
import { passagesOf, pack, ask, check, quoteFound, parseDialogue, parseOutline, parseCards, parseQuiz, parseStance, renderCited, checkBadge, rank, citesIn } from './nbai.js';
import { reliability, discoverRelated, relatedDoc, renderPagesAt } from './nbsrc.js';
import { art, conceptCard, sectionHighlights, quoteCard, topConcepts } from './nbclassic.js';

export const FORMATS = {
  deep: { name: 'Deep Dive', desc: 'Two hosts unpack the sources in a lively, detailed conversation.' },
  brief: { name: 'Brief', desc: 'One host, the core ideas in a few minutes.' },
  critique: { name: 'Critique', desc: 'An expert review: strengths, weaknesses, and how the evidence could be stronger.' },
  debate: { name: 'Debate', desc: 'Two hosts argue the case for and the sceptical case, then settle where the evidence stands.' },
  vision: { name: 'Vision & direction briefing', desc: 'Two hosts summarise the study, what it is looking for, where the topic is heading, which studies agree or differ, its impact, the future direction, their reflections and an alternative vision.' },
  praise: { name: 'Appreciative discussion', desc: 'Two hosts explore the study and the studies around it, and highlight what is genuinely well done in its design, measurement and results.' },
};
export const LENGTHS = { short: { name: 'Shorter', mins: '~6 min', brief: '~3 min' }, normal: { name: 'Default', mins: '~15 min', brief: '~5 min' }, long: { name: 'Longer', mins: '~30 min', brief: '~9 min' } };
const HOSTS = { A: 'Host A', B: 'Host B' };

// Reliability facts become a passage of their own, so the hosts can discuss them and cite them like any source.
function factPassages(docs) {
  return docs.filter(d => !d.meta?.relation).map(d => {
    const rows = reliability(d).filter(r => r.label !== 'Place in the usual evidence ladder');
    return { doc: d.id, di: -1, s: -1, p: -1, kind: 'facts', src: `Evidara reliability card · ${d.title.slice(0, 40)}`, text: `Reliability facts for "${d.title}", from its record and text: ` + rows.map(r => `${r.label}: ${r.value}`).join('; ') + '.' };
  });
}
// Passages with related-study labels attached (supports / contradicts …), only when the label passed its check.
function allPassages(docs) {
  const P = passagesOf(docs);
  const byId = Object.fromEntries(docs.map(d => [d.id, d]));
  for (const p of P) { const d = byId[p.doc]; if (d?.meta?.relation) { p.related = true; p.stance = d.meta.stance?.ok ? d.meta.stance.stance : ''; p.src = `Related study (${d.meta.relation.toLowerCase()}${p.stance ? ', ' + p.stance : ''}): ${d.title.slice(0, 60)}${d.meta.year ? ' (' + d.meta.year + ')' : ''}`; } }
  return P;
}
// A spread of passages across everything, for whole-notebook outputs (mind map, reports, cards, quiz).
export function overview(P, budget = 32000) {
  const pri = { abstract: 0, conclusion: 1, results: 2, discussion: 3, limits: 4, methods: 5, intro: 6, tables: 7, other: 8, facts: 9, declarations: 10 };
  const docs = [...new Set(P.map(p => p.doc))];
  const per = Math.max(2500, Math.floor(budget / Math.max(1, docs.length)));
  const out = [];
  for (const d of docs) {
    const list = P.filter(p => p.doc === d).sort((a, b) => (pri[a.kind] ?? 8) - (pri[b.kind] ?? 8) || a.pos - b.pos);
    let used = 0; for (const p of list) { if (used + p.text.length > per && used) continue; used += p.text.length; out.push(p); }
  }
  return out.sort((a, b) => a.di - b.di || a.pos - b.pos);
}

// ---------- audio overview: plan the chapters ----------
export function planChapters(P, { format, length }) {
  const total = format === 'brief' ? { short: 450, normal: 750, long: 1350 }[length] : { short: 900, normal: 2250, long: 4500 }[length];
  const per = format === 'brief' ? 250 : 320;
  const n = Math.max(2, Math.min(16, Math.round(total / per)));
  const main = P.filter(p => !p.related && p.kind !== 'facts' && p.kind !== 'declarations'), rel = P.filter(p => p.related), facts = P.filter(p => p.kind === 'facts');
  const by = k => main.filter(p => p.kind === k);
  const parts = (arr, k) => Array.from({ length: k }, (_, i) => arr.slice(Math.floor(i * arr.length / k), Math.floor((i + 1) * arr.length / k)));
  const structured = ['abstract', 'intro', 'methods', 'results', 'discussion', 'conclusion'].filter(k => by(k).length).length >= 3;
  let G;
  if (structured) {
    const [m1, m2] = parts(by('methods'), 2), [r1, r2, r3] = parts([...by('results'), ...by('tables')], 3), [d1, d2] = parts(by('discussion'), 2);
    const opening = [...by('abstract'), ...by('conclusion').slice(0, 2)];
    G = [
      { pri: 10, title: 'Why this matters', goal: 'Hook the listener with the most striking finding, explain the problem in everyday terms and why it matters, and say what the conversation will cover.', ps: opening.length ? opening : main.slice(0, 6) },
      { pri: 5, title: 'The question and the gap', goal: 'What was already known, what was missing, and the exact aim or hypothesis.', ps: by('intro') },
      { pri: 8, title: 'How it was done', goal: 'The design, setting and procedures, explained so a listener can picture it, and what makes this design strong or weak.', ps: m1 },
      { pri: 4, title: 'Who took part and what was measured', goal: 'Participants, measurements, outcomes and the analysis, so the listener knows what each result number means.', ps: m2 },
      { pri: 9, title: 'The main results', goal: 'The headline results with their exact numbers, in plain words: what changed, by how much, and how certain it is.', ps: r1 },
      { pri: 6, title: 'Digging into the numbers', goal: 'Secondary results and the tables: what the numbers show, what is precise and what is uncertain.', ps: r2 },
      { pri: 3, title: 'Findings that stand out', goal: 'Results that were surprising, subgroup or sensitivity findings, and what did not change.', ps: r3 },
      { pri: 7, title: 'What the authors make of it', goal: "The authors' own interpretation and proposed explanations; keep what was shown apart from what is suggested.", ps: d1 },
      { pri: 4, title: 'How it fits earlier research', goal: 'How the findings compare with earlier studies the authors discuss: agreement, disagreement, and why.', ps: d2 },
      { pri: 6, title: 'Studies that back it up', goal: 'Go through the related studies labelled as supporting: what each found, how, and how far it strengthens the main findings.', ps: rel.filter(p => /^supports/.test(p.stance)) },
      { pri: 6, title: 'Studies that disagree or differ', goal: 'Go through the related studies that contradict, partly support or ask a different question: what they found and possible reasons for the difference (population, design, measures).', ps: rel.filter(p => !/^supports/.test(p.stance)) },
      { pri: 8, title: 'How far can we trust this?', goal: "Reliability, fairly and specifically: the design, the sample, the authors' stated limitations, declarations, and the reliability facts provided.", ps: [...by('limits'), ...facts, ...main.filter(p => /limitation/i.test(p.text) && p.kind !== 'limits')] },
      { pri: 7, title: 'What it means in practice', goal: 'Practical implications for professionals and learners, and what the evidence does NOT justify yet.', ps: [...by('conclusion'), ...by('discussion').filter(p => /practic|clinic|implicat|recommend|coach|should/i.test(p.text))] },
      { pri: 10, title: 'Open questions and takeaways', goal: 'The key takeaways in plain words, the open questions and the future research the sources call for, then a natural sign-off.', ps: [...by('conclusion'), ...main.filter(p => /future|further (research|stud)|warrant|needed to/i.test(p.text))] },
    ];
  } else {
    // Books, web pages, notes: walk the documents in order, paragraph by paragraph.
    const body = Math.max(1, n - (rel.length ? 3 : 2));
    const chunks = parts(main, body).filter(c => c.length);
    const label = c => { const ts = [...new Set(c.map(p => p.sec))]; return ts.length > 1 ? `${ts[0]} to ${ts.at(-1)}` : ts[0]; };
    G = [
      { pri: 10, title: 'What this is about', goal: 'Hook the listener with the most interesting idea in these passages, say what the sources are and what the conversation will cover.', ps: main.slice(0, 8) },
      ...chunks.map((c, i) => ({ pri: 7, title: label(c).slice(0, 60) || `Part ${i + 1}`, goal: 'Go through these paragraphs in order: what each one says, what it means, how it connects to what came before, with everyday examples.', ps: c })),
      { pri: 6, title: 'What other research says', goal: 'Go through the related studies: what each found and whether it supports, contradicts or differs from the main source.', ps: rel },
      { pri: 7, title: 'How reliable are these sources?', goal: 'Talk about reliability, fairly: what kind of sources these are and the reliability facts provided.', ps: facts },
      { pri: 10, title: 'Takeaways', goal: 'The key takeaways in plain words, open questions, then a natural sign-off.', ps: main.slice(-8) },
    ];
  }
  if (format === 'vision') {
    const all = main.length ? main : P;
    const pick = re => all.filter(p => re.test(p.text));
    const head = [...by('abstract'), ...by('conclusion').slice(0, 2)];
    G = [
      { pri: 10, title: 'The read-next summary', goal: 'Open with a short, vivid summary of the study: the problem, what was done and the headline finding, and say this briefing will look at where the topic is going.', ps: head.length ? head : all.slice(0, 6) },
      { pri: 9, title: 'What the study is looking for', goal: 'The exact aim, question or hypothesis, the gap it fills and why it was worth asking.', ps: [...by('intro'), ...pick(/\b(aim|objective|purpose|hypothes|we sought|this study)/i)].slice(0, 14) },
      { pri: 8, title: 'Where the topic pulls through', goal: 'The threads of earlier work this study continues, and what the main results add to them, with the exact numbers.', ps: [...by('results'), ...by('discussion')].slice(0, 16) },
      { pri: 8, title: 'Which studies agree, and which differ', goal: 'The related studies labelled as supporting (complying with) the findings, then those that contradict or ask a different question, and plausible reasons for differences.', ps: rel.length ? rel : by('discussion').filter(p => /consistent|in line|agree|contrast|differ|previous|earlier|similar/i.test(p.text)) },
      { pri: 7, title: 'Views in the field', goal: 'The different perspectives and interpretations the sources mention: clinicians, coaches, researchers, the authors themselves. Keep what is shown apart from what is argued.', ps: [...by('discussion'), ...pick(/\b(suggest|argue|propose|interpret|may|might|could)\b/i)].slice(0, 14) },
      { pri: 8, title: 'Impact', goal: 'The impact this work could have on practice, training, education and policy, and how far the evidence supports that impact today. Mention reliability facts and limitations fairly.', ps: [...pick(/practic|clinic|implicat|coach|training|apply|application|impact/i), ...facts, ...by('limits')].slice(0, 16) },
      { pri: 9, title: 'Direction and future vision', goal: 'The future research and developments the sources call for, the direction the field is heading, and what a convincing next study would look like.', ps: [...pick(/future|further (research|stud)|warrant|needed|next step|longitudinal|larger sample/i), ...by('conclusion')].slice(0, 14) },
      { pri: 7, title: 'Our thoughts, and an alternative vision', goal: 'The hosts share brief reflections, clearly marked as their own thinking and not findings, then offer an alternative vision: another reasonable way to read the evidence or extend the work, grounded in the passages, then sign off naturally.', ps: [...by('limits'), ...by('conclusion'), ...all.slice(-6)].slice(0, 14) },
    ];
  }
  G = G.filter(g => g.ps.length);
  while (G.length > n) { let k = -1; G.forEach((g, i) => { if (g.pri < 10 && (k < 0 || g.pri < G[k].pri)) k = i; }); if (k < 0) break; G.splice(k, 1); }
  while (G.length < n) {
    let k = -1; G.forEach((g, i) => { if (g.ps.length >= 6 && g.pri < 10 && (k < 0 || g.ps.length > G[k].ps.length)) k = i; });
    if (k < 0) break;
    const g = G[k], mid = Math.ceil(g.ps.length / 2);
    G.splice(k, 1, { ...g, ps: g.ps.slice(0, mid) }, { ...g, title: g.title + ', continued', goal: g.goal + ' Continue from the earlier part with the next paragraphs; do not repeat it.', ps: g.ps.slice(mid) });
  }
  return G.map((g, i) => ({ ...g, n: i + 1, of: G.length, words: Math.round(total / G.length) }));
}

// ---------- audio overview: write, check, play ----------
const refOf = (id, p) => ({ id, doc: p.doc, s: p.s, p: p.p, src: p.src });
function checkLines(lines, map, single) {
  return lines.map(l => {
    const c = check(l.t, map);
    const skip = c.badCites.length ? 'removed: it cited a passage that does not exist' : c.badNums.length ? `removed: ${c.badNums.join(', ')} not found in the cited source` : '';
    return { who: single ? 'A' : l.who, t: l.t, refs: c.cites.map(id => refOf(id, map.get(id))), ...(skip ? { skip } : {}) };
  });
}
// Classify related studies against the main source (supports / contradicts …). A label is kept only when its
// quotation is found word for word in that study's abstract.
export async function classifyRelated(docs, onStep) {
  const main = docs.filter(d => !d.meta?.relation), rel = docs.filter(d => d.meta?.relation && !d.meta?.stance);
  if (!main.length || !rel.length) return 0;
  onStep?.(`Comparing ${rel.length} related stud${rel.length === 1 ? 'y' : 'ies'} with your main source…`);
  const P = passagesOf(main).filter(p => /abstract|conclusion|results/.test(p.kind));
  const a = pack(P.length ? P : passagesOf(main), 14000, 'P');
  const r = pack(rel.map(d => ({ ...passagesOf([d])[0], text: d.sections.map(s => s.paras.join(' ')).join(' ').slice(0, 2400), src: d.title, relDoc: d })), 26000, 'R');
  const res = await ask('stance', { passages: [...a.sent, ...r.sent] });
  let n = 0;
  for (const x of parseStance(res.text)) {
    const p = r.map.get(x.id); if (!p) continue;
    const d = p.relDoc; const ok = quoteFound(x.quote, d.sections.map(s => s.paras.join(' ')).join(' '));
    const stance = /contradict/.test(x.stance) ? 'contradicts' : /partly/.test(x.stance) ? 'partly supports' : /support/.test(x.stance) ? 'supports' : 'different question';
    d.meta.stance = { stance: ok ? stance : 'unclear', ok, quote: x.quote, why: x.why, model: res.model };
    n++;
  }
  return n;
}

export async function makeAudio(ctx, opt, ui) {
  const docsIn = ctx.included();
  const blocked = docsIn.filter(d => d.meta?.derivatives === false && !d.meta?.relation);
  let docs = docsIn.filter(d => !blocked.includes(d));
  if (!docs.length) throw new Error(blocked.length ? 'The selected papers have licences that do not allow adapted versions (audio). Add other sources or your own documents.' : 'Select at least one source');
  // Bring in related studies (supporting and contradicting) for papers, when asked.
  if (opt.related) {
    const papers = docs.filter(d => !d.meta?.relation && (d.meta?.doi || d.meta?.oa || d.meta?.findRelated));
    const have = ctx.docs().filter(d => d.meta?.relation);
    if (papers.length && !have.length) {
      ui.step('Finding studies that cite, are cited by, or are close to your paper…');
      try { const found = await discoverRelated(papers[0], { max: 6 }); if (found.length) { await ctx.addDocs(found.map(relatedDoc)); ui.step(`Added ${found.length} related studies to your sources.`); } } catch (e) { ui.step('Related studies could not be fetched: ' + e.message); }
    }
    docs = ctx.included().filter(d => !blocked.includes(d));
    try { if (await classifyRelated(docs, ui.step)) await ctx.persist(); } catch (e) { ui.step('Related studies were not compared: ' + e.message); }
  }
  const P = [...allPassages(docs), ...factPassages(docs)];
  const chapters = planChapters(P, opt);
  ui.plan(chapters);
  const single = opt.format === 'brief';
  const title = ctx.title();
  const ep = { key: 'nb:' + ctx.bookId() + ':' + uid(), href: '#studio', title, journal: 'Notebook audio overview', year: '', format: 'nb-' + opt.format, formatName: FORMATS[opt.format].name,
    lines: [], basis: 'your sources', cover: [], hosts: HOSTS, pending: true,
    note: 'Written by Evidara AI from your sources and checked in your browser: every number must appear in the passage it cites, or the line is removed (shown struck through). Tap a line to jump to it.' };
  ep.onJoin = (q, at) => joinAnswer(ctx, P, q, ep, at);
  const out = { id: ep.key, kind: 'audio', at: Date.now(), title, format: opt.format, length: opt.length, level: opt.level, focus: opt.focus || '', chapters: [], model: '' };
  const covered = []; let started = false;
  for (const ch of chapters) {
    ui.chapter(ch.n, 'writing');
    const { sent, map } = pack(ch.ps, 9000);
    const last = ep.lines.filter(l => !l.skip).slice(-3).map(l => `${l.who}: ${l.t.replace(/\s*\[[^\]]+\]/g, '')}`).join('\n');
    let res;
    try { res = await ask('dialogue', { passages: sent, params: { format: opt.format, level: opt.level, focus: opt.focus || '', words: ch.words, segment: { n: ch.n, of: ch.of, title: ch.title, goal: ch.goal }, covered, lastLines: last, depth: opt.depth } }); }
    catch (e) { ui.chapter(ch.n, 'failed: ' + e.message); if (/sign in|allowance|budget|limit/i.test(e.message)) { ep.pending = false; throw e; } continue; }
    const d = parseDialogue(res.text, single);
    const lines = checkLines(d.lines, map, single);
    const points = d.points.map(t => ({ t: t.replace(/\s*\[[^\]]+\]/g, '').trim(), ok: check(t, map).ok, refs: check(t, map).cites.map(id => refOf(id, map.get(id))) })).filter(x => x.ok && x.t);
    const chTitle = d.title || ch.title;
    if (lines.length) lines[0].chapter = `${ch.n}. ${chTitle}`;
    out.chapters.push({ n: ch.n, title: chTitle, points, lines, cached: !!res.cached });
    out.model = res.model || out.model;
    ep.lines.push(...lines.map(l => ({ ...l, src: l.refs.length ? l.refs.map(r => r.src).slice(0, 2).join(' · ') : null })));
    covered.push(chTitle);
    const removed = lines.filter(l => l.skip).length;
    ui.chapter(ch.n, `ready · ${lines.length - removed} lines${removed ? ` · ${removed} removed by the source check` : ''}`, chTitle);
    if (!started && ep.lines.length) { started = true; Pod.enqueueEpisode(ep, true); ui.playing(); }
    else Pod.refresh?.();
  }
  ep.pending = false; Pod.refresh?.();
  if (!ep.lines.length) throw new Error('No conversation could be written from these sources');
  out.engine = out.model;
  ctx.save('audio', out);
  Lib.add({ kind: 'audio', title: `${FORMATS[opt.format].name}: ${title}`, status: 'made', script: ep.lines.filter(l => !l.skip).map(l => `${l.who === 'B' ? 'Host B' : 'Host A'}: ${l.t}`).join('\n') });
  return out;
}

async function joinAnswer(ctx, P, q, ep, at) {
  const near = ep.lines.slice(Math.max(0, at - 4), at + 1).map(l => l.t).join(' ');
  const picked = rank(P, q + ' ' + near.slice(0, 300), 16);
  const { sent, map } = pack(picked.length ? picked : P.slice(0, 16), 16000);
  const res = await ask('join', { passages: sent, question: q, params: { level: 'intermediate' } });
  const lines = checkLines(parseDialogue(res.text).lines, map, false);
  if (!lines.some(l => !l.skip)) throw new Error('The hosts could not answer that from your sources.');
  return lines.map(l => ({ ...l, src: l.refs.map(r => r.src).slice(0, 2).join(' · ') || null }));
}

// Re-open a saved audio overview in the player.
export function playSaved(ctx, out) {
  const P = [...allPassages(ctx.included()), ...factPassages(ctx.included())];
  const ep = { key: out.id, href: '#studio', title: out.title, journal: 'Notebook audio overview', year: '', format: 'nb-' + out.format, formatName: FORMATS[out.format]?.name || 'Audio overview', cover: [], hosts: HOSTS,
    basis: 'your sources', note: 'Written by Evidara AI from your sources and checked in your browser; removed lines are shown struck through.',
    lines: out.chapters.flatMap(c => c.lines.map(l => ({ ...l, src: (l.refs || []).map(r => r.src).slice(0, 2).join(' · ') || null }))) };
  ep.onJoin = (q, at) => joinAnswer(ctx, P, q, ep, at);
  Pod.enqueueEpisode(ep, true);
}

export function transcriptView(ctx, out) {
  const all = out.chapters.flatMap(c => c.lines); const removed = all.filter(l => l.skip).length;
  const md = () => `# ${out.title}\n\n${FORMATS[out.format]?.name || ''} audio overview · made ${new Date(out.at).toLocaleString()} · ${out.model || ''}\n\n` + out.chapters.map(c => `## ${c.n}. ${c.title}\n\n` + c.lines.map(l => `${l.skip ? '~~' : ''}**${l.who === 'B' ? 'Host B' : 'Host A'}:** ${l.t}${l.skip ? '~~ _(' + l.skip + ')_' : ''}${(l.refs || []).length ? `  \n  _Sources: ${l.refs.map(r => r.src).join('; ')}_` : ''}`).join('\n\n')).join('\n\n');
  return h('div', { class: 'nbtranscript' },
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => playSaved(ctx, out) }, '▶ Play'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => download('evidara-audio-overview.md', md(), 'text/markdown') }, 'Download transcript'),
      h('span', { class: 'meta' }, `${all.length - removed} lines spoken${removed ? ` · ${removed} removed by the source check` : ' · every line passed the source check'}`)),
    ...out.chapters.map(c => h('div', { class: 'nbchap' }, h('h4', {}, `${c.n}. ${c.title}`),
      c.points?.length ? h('ul', { class: 'meta' }, ...c.points.map(p => h('li', {}, p.t))) : null,
      ...c.lines.map(l => h('p', { class: 'nbline ' + (l.who === 'B' ? 'b' : 'a') + (l.skip ? ' skip' : ''), title: l.skip || '' }, h('b', {}, l.who === 'B' ? 'Host B: ' : 'Host A: '), l.t.replace(/\s*\[[^\]]+\]/g, ''),
        ...(l.refs || []).map((r, k) => h('button', { type: 'button', class: 'cite nbcite', title: r.src, onclick: () => ctx.openRef(r) }, String(k + 1))),
        l.skip ? h('span', { class: 'meta warn' }, ` (${l.skip})`) : null)))));
}

// ---------- video overview: slides from an audio overview's chapters, narrated by the same hosts ----------
export async function videoFrom(ctx, out, { full = false } = {}) {
  const docs = ctx.included(); const pdfDoc = docs.find(d => d.file);
  const cs = topConcepts(docs.map(d => d.sections.map(s => s.paras.join(' ')).join(' ')).join(' '), 8);
  let pageAt = new Map();
  if (pdfDoc) {
    const want = out.chapters.map(c => { const r = c.lines.flatMap(l => l.refs || []).find(r => r.doc === pdfDoc.id); return r ? pdfDoc.sections[r.s]?.pg?.[r.p] : 0; }).filter(Boolean);
    try { pageAt = await renderPagesAt(pdfDoc.file, [1, ...want].slice(0, 16), 0.9); } catch { /* artwork only */ }
  }
  const pad = n => String(n).padStart(2, '0');
  const slides = [
    { k: 'Video overview', t: out.title, s: `${FORMATS[out.format]?.name || ''} · from ${docs.length} source${docs.length === 1 ? '' : 's'}`, cls: 'title', bg: art(out.title, cs.slice(0, 4)), inset: pageAt.get(1) || null,
      stats: [[out.chapters.length, 'chapters'], [docs.length, 'sources'], [out.chapters.reduce((n, c) => n + c.lines.filter(l => !l.skip).length, 0), 'checked lines']],
      lines: [{ who: 'A', t: `${out.title}. Here is a ${out.chapters.length}-chapter overview of your sources.` }] },
    cs.length ? { k: 'Key ideas', t: 'The ideas that run through your sources', chips: cs, s: 'Ranked by how often each appears in the sources', cls: 'concepts', bg: art('concept map ' + out.title, cs.slice(0, 5)), alt: true, lines: [{ who: 'B', t: `The ideas that come up most: ${cs.slice(0, 6).join(', ')}.` }] } : null,
    ...out.chapters.map((c, i) => {
      const r = c.lines.flatMap(l => l.refs || []).find(r => pdfDoc && r.doc === pdfDoc.id);
      const pg = r ? pageAt.get(pdfDoc.sections[r.s]?.pg?.[r.p]) : null;
      const pts = (c.points || []).map(p => p.t).slice(0, 4);
      const spoken = c.lines.filter(l => !l.skip);
      return { num: `${pad(i + 1)} / ${pad(out.chapters.length)}`, k: `Chapter ${c.n}`, t: c.title, points: pts.length ? pts : undefined, chips: pts.length ? undefined : topConcepts(spoken.map(l => l.t).join(' '), 5),
        s: pg ? `Sources: ${[...new Set(c.lines.flatMap(l => (l.refs || []).map(x => x.src.split(' · ')[0])))].slice(0, 2).join(' · ')} · page ${pdfDoc.sections[r.s].pg[r.p]}` : 'Written from your sources, checked line by line',
        cls: pts.length ? 'points' : 'quote', bg: art(c.title, topConcepts(spoken.map(l => l.t).join(' '), 4), i), inset: pg || null, alt: i % 3 === 1,
        lines: full ? spoken : (pts.length ? [{ who: i % 2 ? 'B' : 'A', t: `${c.title}. ${pts.join('. ')}.` }] : spoken.slice(0, 3)) };
    }),
    { k: 'Sources', t: docs.map(d => d.title).join(' · ').slice(0, 220), s: 'Made with Evidara Notebook · AI-written from your sources and checked against them', cls: 'cite', bg: art('sources ' + out.title), lines: [{ who: 'A', t: 'Read the sources themselves before applying anything in practice.' }] },
  ].filter(Boolean);
  return videoPlayer({ title: out.title, slides, aspect: '16:9', downloadName: 'evidara-video-overview.webm' });
}

// ---------- mind map ----------
export function mindMapView(ctx, node, map, onAsk) {
  const label = t => t.replace(/\s*\[[^\]]+\]/g, '').trim();
  const make = (n, depth) => {
    const c = check(n.label, map); const kids = n.kids || [];
    const li = h('li', { class: 'mmnode d' + Math.min(depth, 3) + (c.badNums.length ? ' bad' : '') });
    const lab = h('button', { type: 'button', class: 'mmlabel', title: 'Ask about this in the chat', onclick: () => onAsk(label(n.label)) }, label(n.label));
    const chips = c.cites.slice(0, 3).map(id => h('button', { type: 'button', class: 'cite nbcite', title: map.get(id).src, onclick: () => ctx.openRef(map.get(id)) }, id.replace(/^P/, '')));
    if (c.cites.length > 3) chips.push(h('span', { class: 'cite more', title: c.cites.slice(3).map(id => map.get(id).src).join(' | ') }, `+${c.cites.length - 3}`));
    let open = depth < 2;
    const sub = kids.length ? h('ul', { class: 'mmkids' }, ...kids.map(k => make(k, depth + 1))) : null;
    const tog = kids.length ? h('button', { type: 'button', class: 'mmtog', 'aria-label': 'Expand or collapse', onclick: () => { open = !open; sub.hidden = !open; tog.textContent = open ? '−' : '+'; } }, open ? '−' : '+') : null;
    if (sub) sub.hidden = !open;
    li.append(h('div', { class: 'mmrow' }, tog, lab, ...chips, c.badNums.length ? h('span', { class: 'nbflag', title: 'Number not found in the cited source' }, '⚠') : null), ...(sub ? [sub] : []));
    return li;
  };
  return h('div', { class: 'mindmap' }, h('p', { class: 'meta' }, 'Tap a topic to ask about it in the chat; numbers open the paragraph it comes from. + and − expand or collapse.'), h('ul', { class: 'mmroot' }, make(node, 0)));
}

// ---------- flashcards and quiz ----------
export function cardsView(ctx, cards, map) {
  const ok = cards.map(c => ({ ...c, chk: check(c.a, map) })).filter(c => c.chk.ok);
  let i = 0, flip = false;
  const box = h('div', { class: 'flashwrap' });
  const draw = () => {
    const c = ok[i]; if (!c) { box.replaceChildren(h('div', { class: 'empty' }, 'No cards passed the source check.')); return; }
    box.replaceChildren(
      h('button', { type: 'button', class: 'flashcard' + (flip ? ' flip' : ''), onclick: () => { flip = !flip; draw(); } },
        h('span', { class: 'meta' }, flip ? 'Answer' : `Card ${i + 1} of ${ok.length} · tap to turn`), h('b', {}, flip ? c.a.replace(/\s*\[[^\]]+\]/g, '') : c.q)),
      h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', disabled: i === 0, onclick: () => { i--; flip = false; draw(); } }, '← Previous'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { ok.sort(() => Math.random() - 0.5); i = 0; flip = false; draw(); } }, 'Shuffle'),
        h('button', { class: 'btn small', type: 'button', disabled: i >= ok.length - 1, onclick: () => { i++; flip = false; draw(); } }, 'Next →'),
        ...c.chk.cites.slice(0, 2).map(id => h('button', { type: 'button', class: 'cite nbcite', title: map.get(id).src, onclick: () => ctx.openRef(map.get(id)) }, 'source'))),
      cards.length > ok.length ? h('p', { class: 'meta' }, `${cards.length - ok.length} card${cards.length - ok.length === 1 ? '' : 's'} removed: a number did not match the source.`) : null);
  };
  draw(); return box;
}
export function quizView(ctx, qs, map) {
  const ok = qs.filter(q => check(q.options[q.answer] + ' ' + q.why + ' ' + (q.cite || ''), map).ok);
  const picks = new Array(ok.length).fill(-1); let shown = false;
  const box = h('div', { class: 'quiz' });
  const draw = () => box.replaceChildren(...ok.map((q, i) => {
    const cites = [...new Set(citesIn((q.cite || '') + ' ' + q.why))].filter(id => map.has(id));
    return h('div', { class: 'quizq' }, h('b', {}, `${i + 1}. ${q.q}`),
      ...q.options.map((o, k) => h('label', { class: 'quizopt' + (shown ? (k === q.answer ? ' right' : picks[i] === k ? ' wrong' : '') : '') },
        h('input', { type: 'radio', name: 'q' + i, checked: picks[i] === k, disabled: shown, onchange: () => { picks[i] = k; } }), ' ', 'ABCD'[k] + ') ' + o)),
      shown ? h('p', { class: 'meta' }, q.why.replace(/\s*\[[^\]]+\]/g, ''), ...cites.map(id => h('button', { type: 'button', class: 'cite nbcite', title: map.get(id).src, onclick: () => ctx.openRef(map.get(id)) }, id.replace(/^P/, '')))) : null);
  }), h('div', { class: 'row' }, shown ? h('b', {}, `Score: ${picks.filter((p, i) => p === ok[i].answer).length} of ${ok.length}`) : h('button', { class: 'btn', type: 'button', onclick: () => { shown = true; draw(); } }, 'Check my answers'),
    shown ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => { shown = false; picks.fill(-1); draw(); } }, 'Try again') : null),
    qs.length > ok.length ? h('p', { class: 'meta' }, `${qs.length - ok.length} question${qs.length - ok.length === 1 ? '' : 's'} removed: a number did not match the source.`) : null);
  draw(); return box;
}

// ---------- images: the papers' own figures, quote cards, PDF pages, and a tailored image prompt per section ----------
export async function imagesView(ctx) {
  const docs = ctx.included(); const grid = h('div', { class: 'imggrid' });
  for (const d of docs) for (const f of (d.figures || []).slice(0, 12)) {
    let k = 0; const img = h('img', { src: f.urls[0], alt: f.label || 'Figure', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => { k++; if (k < f.urls.length) img.src = f.urls[k]; else img.closest('figure')?.remove(); });
    grid.append(h('figure', { class: 'imgcard fig' }, img, h('figcaption', {}, h('b', {}, f.label || 'Figure'), h('span', { class: 'meta' }, ` ${(f.caption || '').slice(0, 160)} · from "${d.title.slice(0, 50)}"`))));
  }
  const hl = sectionHighlights(docs, 12);
  for (const x of hl) {
    const c = quoteCard(x.sentence, `${ctx.title()} — ${x.title}`.slice(0, 120));
    grid.append(h('figure', { class: 'imgcard' }, c, h('figcaption', {}, h('span', { class: 'meta' }, x.title.slice(0, 40)), h('button', { class: 'btn small', type: 'button', onclick: () => {
      if (!Lib.spend('image')) { toast('Daily free image limit reached. It refreshes tomorrow.'); return; }
      updateQuotaLine(); c.toBlob(b => { const a = h('a', { href: URL.createObjectURL(b), download: 'evidara-quote.png' }); document.body.append(a); a.click(); a.remove(); }, 'image/png');
    } }, 'Download PNG'))));
  }
  const pdfDoc = docs.find(d => d.file);
  if (pdfDoc) { try { const pages = await renderPagesAt(pdfDoc.file, [1, 2, 3, 4, 5, 6], 0.8); for (const [n, u] of pages) grid.append(h('figure', { class: 'imgcard page' }, h('img', { src: u, alt: `Page ${n}` }), h('figcaption', {}, h('a', { class: 'btn small ghost', href: u, download: `page-${n}.jpg` }, `Page ${n}`)))); } catch {} }
  const prompts = hl.slice(0, 8).map((x, i) => { const st = P.IMAGE_STYLES[i % P.IMAGE_STYLES.length]; return { label: x.title, text: P.fill(st.p, vars({ topic: (x.concepts.join(', ') || x.title).slice(0, 90) })) }; });
  grid.append(h('div', { class: 'imgcard prompts' }, h('b', {}, 'Image prompts, one per section'), h('p', { class: 'meta' }, "Tailored to each section's concepts. Label any generated picture as an illustration."),
    ...prompts.map(pr => h('div', { class: 'secprompt' }, h('span', { class: 'chip' }, pr.label.slice(0, 40)), h('pre', { class: 'mono', style: 'white-space:pre-wrap' }, pr.text), h('button', { class: 'linkbtn', type: 'button', onclick: () => copyText(pr.text) }, 'Copy')))));
  return grid;
}

// ---------- quoted audio and presentation (no AI: the sources' own sentences) ----------
export function quotedAudio(ctx, fmt) {
  const docs = ctx.included();
  const secs = docs.flatMap(d => d.sections.map(s => ({ title: docs.length > 1 ? `${d.title.slice(0, 40)} · ${s.title}` : s.title, text: s.paras.join(' ') })));
  const s = Audio.buildDocScript({ title: ctx.title(), by: docs[0]?.by || '', source: docs.map(x => x.kind).join(', ') }, secs, fmt);
  if (s.lines.length < 3) { toast('Not enough text to make audio'); return; }
  Pod.enqueueEpisode({ key: 'doc:' + docs.map(d => d.id).join('+'), href: '#studio', title: ctx.title(), journal: 'Quoted audio (no AI)', year: '', format: fmt, formatName: Audio.FORMATS[fmt].name, lines: s.lines, basis: s.basis, cover: [] });
}
export function quotedVideo(ctx) {
  const docs = ctx.included(); const hl = sectionHighlights(docs, 28); const title = ctx.title();
  const cm = topConcepts(docs.map(d => d.sections.map(s => s.paras.join(' ')).join(' ')).join(' '), 12);
  const pad = n => String(n).padStart(2, '0');
  const slides = [{ k: 'Quoted presentation', t: title, s: docs.map(d => d.kind).join(' · '), cls: 'title', bg: art(title, cm.slice(0, 4)), say: `${title}. A walk through the sources in their own words.` },
    cm.length ? { k: 'Concept map', t: 'The ideas that run through the sources', chips: cm, s: 'Ranked by how often each appears', cls: 'concepts', bg: art('concepts ' + title, cm.slice(0, 5)), alt: true, say: `The ideas that run through the sources: ${cm.slice(0, 8).join(', ')}.` } : null,
    ...hl.map((x, i) => ({ num: `${pad(i + 1)} / ${pad(hl.length)}`, k: x.title.slice(0, 48), t: x.sentence, chips: x.concepts, s: 'Quoted from the source', cls: 'quote', bg: art(x.title, x.concepts, i), alt: i % 4 === 2, say: `${x.title}. ${x.sentence}` })),
    { k: 'Sources', t: docs.map(d => d.title).join(' · ').slice(0, 220), s: 'Every line quoted from the source', cls: 'cite', bg: art('sources ' + title), say: 'Read the full sources before applying anything in practice.' }].filter(Boolean);
  return videoPlayer({ title, slides, aspect: '16:9', downloadName: 'evidara-quoted-presentation.webm' });
}

export { renderCited, checkBadge, parseOutline, parseCards, parseQuiz, conceptCard, allPassages };
