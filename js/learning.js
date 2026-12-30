// Learning: listening/watching history, one-question checks, Evidara learning credits, and study paths.
// Questions are built from the paper itself (its study design, or a word/number blanked out of one of its own
// sentences). No AI writes questions or answers. Credits are a record of completed learning on Evidara; they are not
// accredited CME/CPD.
import { h, store, toast, splitSentences } from './util.js';
import { icon } from './icons.js';
import { getArticle, abstractSections, keyOf, relatedPapers, articleKeyFromWork } from './api.js';
import { studyDesign } from './verify.js';
import { online, user, api, requireSignedIn } from './backend.js';

const view = document.getElementById('view');
const DESIGNS = ['Randomised controlled trial', 'Systematic review / meta-analysis', 'Observational study', 'Case report', 'Guideline', 'Review', 'Clinical trial', 'Preprint'];
const STOP = new Set('the and for with that this from were was have has had been which their there these those into over under between among after before about would could should because while where when than then them they other such more most less least also both each many much some very only same however therefore patients study studies results using used group groups significant compared total data analysis'.split(' '));
const shuffle = (arr, seed) => { const a = [...arr]; let x = seed || 7; for (let i = a.length - 1; i > 0; i--) { x = (x * 9301 + 49297) % 233280; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Blank out the whole token only (so "2" never matches inside "12" or "2.5").
const escRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const blank = (s, w) => s.replace(new RegExp(`(^|[^\\w.])${escRe(w)}(?![\\w.])`), (m, pre) => pre + '_____');
const hash = s => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };

// ---------- question from the source ----------
export function makeQuestion({ key, title, design, sentences }) {
  const seed = hash(key + title);
  const sents = (sentences || []).filter(t => t && t.length > 50 && t.length < 320);
  // 1) cloze with a number (most memorable for clinicians)
  const numRe = /\b\d+(?:\.\d+)?\s?%?/g;
  const allNums = [...new Set(sents.flatMap(t => t.match(numRe) || []).map(n => n.trim()).filter(n => !/^(19|20)\d\d$/.test(n) && n.length <= 7))];
  const withNum = sents.filter(t => (t.match(numRe) || []).some(n => allNums.includes(n.trim()) && !/^(19|20)\d\d$/.test(n.trim())));
  if (withNum.length && allNums.length >= 4) {
    const s = withNum[seed % withNum.length]; const ans = (s.match(numRe) || []).map(n => n.trim()).find(n => allNums.includes(n));
    const opts = shuffle([ans, ...shuffle(allNums.filter(n => n !== ans), seed).slice(0, 3)], seed + 1);
    return { type: 'cloze', prompt: 'Fill the blank, from what you just heard:', text: blank(s, ans), options: opts, answer: ans, source: s };
  }
  // 2) cloze with a key word
  const words = [...new Set(sents.flatMap(t => t.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).map(w => w.toLowerCase()).filter(w => !STOP.has(w)))];
  const withWord = sents.filter(t => (t.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).some(w => words.includes(w.toLowerCase())));
  if (withWord.length && words.length >= 6) {
    const s = withWord[seed % withWord.length]; const cand = (s.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).filter(w => words.includes(w.toLowerCase()));
    const ans = cand[seed % cand.length];
    const opts = shuffle([ans.toLowerCase(), ...shuffle(words.filter(w => w !== ans.toLowerCase()), seed).slice(0, 3)], seed + 2);
    return { type: 'cloze', prompt: 'Fill the blank, from what you just heard:', text: blank(s, ans), options: opts, answer: ans.toLowerCase(), source: s };
  }
  // 3) study design
  if (design && DESIGNS.includes(design)) {
    const opts = shuffle([design, ...shuffle(DESIGNS.filter(d => d !== design), seed).slice(0, 3)], seed + 3);
    return { type: 'design', prompt: 'What kind of study was this?', text: title, options: opts, answer: design, source: `Publication type: ${design}` };
  }
  return null;
}

// Several distinct questions from the paper itself (number-cloze, word-cloze, then study design). No AI.
// `salt` rotates which sentences/answers are drawn so each attempt asks different questions (still verbatim-grounded).
export function makeQuiz({ key, title, design, sentences }, n = 5, salt = 0) {
  const seed = hash(key + title) + (salt | 0) * 100003;
  const sents = (sentences || []).filter(t => t && t.length > 50 && t.length < 320);
  const qs = []; const usedSent = new Set();
  const numRe = /\b\d+(?:\.\d+)?\s?%?/g;
  const allNums = [...new Set(sents.flatMap(t => t.match(numRe) || []).map(x => x.trim()).filter(x => !/^(19|20)\d\d$/.test(x) && x.length <= 7))];
  if (allNums.length >= 4) {
    const withNum = shuffle(sents.filter(t => (t.match(numRe) || []).some(x => allNums.includes(x.trim()) && !/^(19|20)\d\d$/.test(x.trim()))), seed);
    for (const s of withNum) {
      if (qs.length >= n) break; if (usedSent.has(s)) continue;
      const ans = (s.match(numRe) || []).map(x => x.trim()).find(x => allNums.includes(x)); if (!ans) continue;
      const distract = shuffle(allNums.filter(x => x !== ans), seed + qs.length).slice(0, 3); if (distract.length < 3) continue;
      usedSent.add(s);
      qs.push({ type: 'cloze', prompt: 'Fill the blank, from the study:', text: blank(s, ans), options: shuffle([ans, ...distract], seed + qs.length + 1), answer: ans, source: s });
    }
  }
  const words = [...new Set(sents.flatMap(t => t.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).map(w => w.toLowerCase()).filter(w => !STOP.has(w)))];
  if (words.length >= 6) {
    const withWord = shuffle(sents.filter(t => (t.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).some(w => words.includes(w.toLowerCase()))), seed + 99);
    for (const s of withWord) {
      if (qs.length >= n) break; if (usedSent.has(s)) continue;
      const cand = (s.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).filter(w => words.includes(w.toLowerCase())); if (!cand.length) continue;
      const ansRaw = cand[(seed + qs.length) % cand.length]; const ans = ansRaw.toLowerCase();
      const distract = shuffle(words.filter(w => w !== ans), seed + qs.length).slice(0, 3); if (distract.length < 3) continue;
      usedSent.add(s);
      qs.push({ type: 'cloze', prompt: 'Fill the blank, from the study:', text: blank(s, ansRaw), options: shuffle([ans, ...distract], seed + qs.length + 2), answer: ans, source: s });
    }
  }
  if (qs.length < n && design && DESIGNS.includes(design)) {
    qs.push({ type: 'design', prompt: 'What kind of study was this?', text: title, options: shuffle([design, ...shuffle(DESIGNS.filter(d => d !== design), seed).slice(0, 3)], seed + 3), answer: design, source: `Publication type: ${design}` });
  }
  return qs.slice(0, n);
}

// Run a multi-question comprehension check; resolves { correct, total, passed }. Default pass mark 70%.
export function runQuiz(questions, { title, pass = 0.7 } = {}) {
  return new Promise(resolve => {
    let i = 0, correct = 0, done = false;
    const close = () => { if (done) return; done = true; m.classList.add('out'); setTimeout(() => m.remove(), 250); resolve({ correct, total: questions.length, passed: questions.length ? correct / questions.length >= pass : false }); };
    const prog = h('div', { class: 'meta' }); const body = h('div', {});
    const render = () => {
      if (i >= questions.length) {
        const ratio = questions.length ? correct / questions.length : 0; const passed = ratio >= pass; prog.textContent = '';
        body.replaceChildren(h('div', { class: 'quizdone' }, h('div', { class: 'quizscore ' + (passed ? 'ok' : 'no') }, `${correct}/${questions.length}`),
          h('p', {}, passed ? `${Math.round(ratio * 100)}% — you’ve shown you took it in.` : `${Math.round(ratio * 100)}%. You need 70% to earn the credit. Re-read and try the check again.`),
          h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', type: 'button', onclick: close }, passed ? 'Claim credit' : 'Close'))));
        return;
      }
      const q = questions[i]; prog.textContent = `Question ${i + 1} of ${questions.length}`;
      const fb = h('div', { class: 'qfb' });
      const opts = h('div', { class: 'qopts' }, ...q.options.map(o => h('button', { type: 'button', class: 'qopt', onclick: e => {
        if (fb.textContent || fb.children.length) return;
        const ok = String(o).toLowerCase() === String(q.answer).toLowerCase(); if (ok) correct++;
        opts.querySelectorAll('button').forEach(b => { b.disabled = true; if (b.textContent.toLowerCase() === String(q.answer).toLowerCase()) b.classList.add('right'); });
        if (!ok) e.currentTarget.classList.add('wrong');
        fb.replaceChildren(h('b', {}, ok ? '✓ Correct' : '✗ Not quite'), h('p', { class: 'meta' }, 'From the study: ', h('i', {}, q.source)),
          h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', type: 'button', onclick: () => { i++; render(); } }, i + 1 < questions.length ? 'Next question' : 'See my score')));
      } }, o)));
      body.replaceChildren(h('p', { class: 'meta' }, q.prompt), h('p', { class: 'qtext' }, q.text), opts, fb);
    };
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Comprehension check' },
      h('div', { class: 'modal-card glass quiz' }, h('div', { class: 'kicker' }, 'Finish reading · Comprehension check'), h('h2', {}, title ? title.slice(0, 110) : 'Comprehension check'),
        prog, body, h('div', { class: 'row', style: 'justify-content:space-between;margin-top:10px' }, h('span', { class: 'meta' }, 'Built from the study’s own text · no AI · 70% to earn the credit'), h('button', { class: 'linkbtn', type: 'button', onclick: close }, 'Close'))));
    document.body.append(m); render();
  });
}

// Finish-reading flow: build a quiz from the study, run it, and award the reading credit on a pass (70%+).
export async function finishReading({ key, title, design, sentences, href }) {
  const qs = makeQuiz({ key, title, design, sentences }, 5);
  if (qs.length >= 3) {
    const res = await runQuiz(qs, { title });
    if (res.passed) await award({ kind: 'read', key, title, href, progress: 100, question: `comprehension ${res.correct}/${res.total}`, correct: res.correct, total: res.total });
    else toast(`You scored ${res.correct}/${res.total}. Reach 70% to earn the credit — re-read and try the check again.`);
    return res;
  }
  const q = qs[0] || makeQuestion({ key, title, design, sentences });
  if (!q) { toast('Not enough text in this study to build a check.'); return null; }
  const ok = await askQuestion(q, { title, reward: 'reading credit' });
  if (ok) { await award({ kind: 'read', key, title, href, progress: 100, question: q.text }); return { correct: 1, total: 1, passed: true }; }
  toast('Give it another read and try the check again.');
  return { correct: 0, total: 1, passed: false };
}

// A card shown at the end of the reader: take the comprehension check to earn the reading credit.
// getSentences() is called at click time so full text that loads later is included.
export function finishReadingCard({ key, title, design, getSentences, href }) {
  const card = h('div', { class: 'card finishread' });
  const credited = () => store.get('credits', []).some(c => c.kind === 'read' && c.key === key);
  const draw = () => {
    const already = credited();
    card.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, already ? 'You’ve completed this study' : 'Finished reading?'), already ? h('span', { class: 'chip ok' }, '✓ Credit earned') : null),
      h('p', { class: 'meta' }, already
        ? 'You passed the comprehension check for this study. Credits are an Evidara learning record, not accredited CME/CPD.'
        : 'Take a quick comprehension check built from the study’s own text. Score 70% or more to earn your reading credit — no AI writes the questions.'),
      already ? null : h('button', { class: 'btn', type: 'button', onclick: async () => {
        const sentences = (typeof getSentences === 'function' ? getSentences() : []).filter(Boolean);
        const res = await finishReading({ key, title, design, sentences, href });
        if (res && res.passed) draw();
      } }, 'Finish reading & take the check'));
  };
  draw();
  return card;
}

// One question; resolves true/false. One attempt.
export function askQuestion(q, { title, reward = 'Evidara learning credit' } = {}) {
  return new Promise(resolve => {
    let done = false;
    const close = ok => { if (done) return; done = true; m.classList.add('out'); setTimeout(() => m.remove(), 250); resolve(ok); };
    const fb = h('div', { class: 'qfb' });
    const opts = h('div', { class: 'qopts' }, ...q.options.map(o => h('button', { type: 'button', class: 'qopt', onclick: e => {
      if (fb.textContent) return;
      const ok = String(o).toLowerCase() === String(q.answer).toLowerCase();
      opts.querySelectorAll('button').forEach(b => { b.disabled = true; if (b.textContent.toLowerCase() === String(q.answer).toLowerCase()) b.classList.add('right'); });
      if (!ok) e.currentTarget.classList.add('wrong');
      m.querySelector('.qskip')?.remove();
      fb.replaceChildren(h('b', {}, ok ? '✓ Correct' : '✗ Not quite'), h('p', { class: 'meta' }, 'From the source: ', h('i', {}, q.source)),
        h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn', type: 'button', onclick: () => close(ok) }, ok ? `Claim ${reward}` : 'Close')));
    } }, o)));
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quick check' },
      h('div', { class: 'modal-card glass quiz' }, h('div', { class: 'kicker' }, 'One quick check'), h('h2', {}, title ? title.slice(0, 110) : 'Quick check'),
        h('p', { class: 'meta' }, q.prompt), h('p', { class: 'qtext' }, q.text), opts, fb,
        h('div', { class: 'row qskip', style: 'justify-content:space-between;margin-top:10px' }, h('span', { class: 'meta' }, 'Built from the paper\'s own text · no AI'), h('button', { class: 'linkbtn', type: 'button', onclick: () => close(false) }, 'Skip'))));
    document.body.append(m);
  });
}

// ---------- history + credits ----------
export function addHistory(item) {
  const list = store.get('history', []).filter(x => !(x.key === item.key && x.kind === item.kind));
  list.unshift({ ...item, at: new Date().toISOString() });
  store.set('history', list.slice(0, 300));
}
export const history = () => store.get('history', []);
export async function award({ kind, key, title, progress = 100, question = '', review, papers, overlap, correct, total, href }) {
  const local = store.get('credits', []);
  const already = local.some(c => c.kind === kind && c.key === key);
  if (online() && user()) {
    try { const r = await api('/credits', { method: 'POST', body: { kind, key, title, progress, question, passed: true, review, papers, overlap, correct, total } });
      if (!already) { local.unshift({ kind, key, title, points: r.awarded || 1, at: new Date().toISOString() }); store.set('credits', local.slice(0, 500)); }
      toast(r.already ? 'Already credited for this one' : `+${r.awarded} Evidara credit${r.awarded > 1 ? 's' : ''} · total ${r.total}`); return r; } catch (e) { toast(e.message); return null; }
  }
  if (already) { toast('Already credited for this one'); return null; }
  const pts = kind === 'study' ? (papers?.length || 2) + 2 : 1;
  local.unshift({ kind, key, title, points: pts, at: new Date().toISOString() }); store.set('credits', local.slice(0, 500));
  toast(`+${pts} credit${pts > 1 ? 's' : ''} saved on this device${online() ? ' (sign in to keep them on your profile)' : ''}`);
  return { awarded: pts };
}
export const creditsTotal = () => store.get('credits', []).reduce((a, c) => a + (c.points || 1), 0);

// After a full listen / watch: save history, ask one question, award a credit when correct.
export async function completed({ kind, key, title, design, sentences, progress }) {
  addHistory({ kind: kind === 'listen' ? 'listened' : 'watched', key, title, progress });
  if (progress < 80) return;
  if (store.get('credits', []).some(c => c.kind === kind && c.key === key)) return;
  const q = makeQuestion({ key, title, design, sentences });
  if (!q) return;
  const ok = await askQuestion(q, { title });
  if (ok) await award({ kind, key, title, progress, question: q.text });
}

// ---------- Study paths ----------
function overlapRatio(text, sources) {
  const norm = t => t.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const w = norm(text); if (w.length < 8) return 0;
  const grams = new Set(); const src = norm(sources.join(' '));
  for (let i = 0; i + 6 <= src.length; i++) grams.add(src.slice(i, i + 6).join(' '));
  let hit = 0, tot = 0; for (let i = 0; i + 6 <= w.length; i++) { tot++; if (grams.has(w.slice(i, i + 6).join(' '))) hit++; }
  return tot ? hit / tot : 0;
}
export async function learnPage([seedKey]) {
  if (!seedKey) {
    const hist = history().filter(x => x.key && !String(x.key).startsWith('doc:') && !String(x.key).startsWith('post:')).slice(0, 12);
    const inp = h('input', { type: 'text', 'aria-label': 'Paper to start from (PMCID, DOI or PMID)', placeholder: 'Start from a paper: PMCID, DOI or PMID' });
    const freeBox = h('div', { style: 'margin-top:24px' });
    import('./freelearn.js').then(F => freeBox.replaceChildren(F.freeLearningSection())).catch(() => {});
    view.replaceChildren(h('section', { class: 'section wide' }, h('div', { class: 'kicker' }, 'Learn'), h('h2', {}, 'Study paths'),
      h('p', { class: 'sub' }, 'Pick a paper. Evidara gathers similar studies; read them one by one, pass a quick check on each, then write your own review. You earn learning credits. No AI writes anything for you.'),
      h('div', { class: 'row' }, inp, h('button', { class: 'btn', type: 'button', onclick: () => inp.value.trim() && (location.hash = `#learn/${encodeURIComponent(inp.value.trim())}`) }, 'Start path')),
      creditsCard(),
      freeBox,
      h('h3', { class: 'h3x', style: 'margin-top:24px' }, 'Continue from what you heard or watched'),
      h('div', { class: 'grid' }, ...(hist.length ? hist.map(x => h('a', { class: 'card', href: `#learn/${encodeURIComponent(x.key)}` }, h('div', { class: 'meta' }, `${x.kind} · ${new Date(x.at).toLocaleDateString()}`), h('b', {}, x.title))) : [h('div', { class: 'empty' }, 'Listen to a paper or watch a video first, or start from any paper above.')]))));
    return;
  }
  view.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Gathering similar studies…'));
  let seed;
  try { seed = await getArticle(seedKey); } catch (e) { view.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  if (!seed) { view.replaceChildren(h('div', { class: 'empty' }, 'Paper not found.')); return; }
  const pathKey = 'path:' + keyOf(seed);
  const saved = store.get(pathKey, { done: {}, review: '' });
  let rel = [];
  try { rel = (await relatedPapers(seed.doi)).map(w => ({ key: articleKeyFromWork(w), title: w.title, year: w.year })).filter(w => w.key).slice(0, 4); } catch { /* seed only */ }
  const items = [{ key: keyOf(seed), title: seed.title, year: seed.year, article: seed }, ...rel];
  const abstracts = {};
  const list = h('div', { class: 'pathlist' });
  const reviewTa = h('textarea', { rows: 6, placeholder: 'Your own review: what did these studies show together, how strong is the evidence, what would you do or study next? (at least 40 words, in your words)' });
  reviewTa.value = saved.review || '';
  const wc = h('span', { class: 'meta' });
  const upd = () => { const n = (reviewTa.value.match(/\S+/g) || []).length; wc.textContent = `${n} words`; saved.review = reviewTa.value; store.set(pathKey, saved); };
  reviewTa.addEventListener('input', upd); upd();
  const draw = () => list.replaceChildren(...items.map((it, i) => {
    const ok = !!saved.done[it.key];
    return h('div', { class: 'pathitem' + (ok ? ' done' : '') }, h('span', { class: 'pn' }, ok ? '✓' : String(i + 1)),
      h('div', {}, h('a', { href: `#paper/${encodeURIComponent(it.key)}` }, it.title), h('div', { class: 'meta' }, `${it.year || ''}${i === 0 ? ' · starting paper' : ' · similar study'}`)),
      ok ? h('span', { class: 'chip ok' }, 'Checked') : h('button', { class: 'btn small', type: 'button', onclick: async () => {
        try {
          const a = it.article || await getArticle(it.key); it.article = a;
          const secs = abstractSections(a.abstractHtml); abstracts[it.key] = secs.map(s => s.text).join(' ');
          if (!secs.length) { toast('No abstract to check for this one; mark it after reading'); saved.done[it.key] = true; store.set(pathKey, saved); draw(); return; }
          const q = makeQuestion({ key: it.key, title: a.title, design: studyDesign(a), sentences: secs.flatMap(s => splitSentences(s.text)) });
          if (!q) { saved.done[it.key] = true; store.set(pathKey, saved); draw(); return; }
          const okq = await askQuestion(q, { title: a.title, reward: 'this step' });
          if (okq) { saved.done[it.key] = true; store.set(pathKey, saved); draw(); } else toast('Read the abstract again and retry');
        } catch (e) { toast(e.message); }
      } }, 'Read, then check'));
  }));
  draw();
  const finish = h('button', { class: 'btn', type: 'button', onclick: async () => {
    if (!requireSignedIn('earn credits')) return;
    const doneN = items.filter(it => saved.done[it.key]).length;
    if (doneN < Math.min(items.length, 2)) { toast('Check at least two papers first'); return; }
    const words = (reviewTa.value.match(/\S+/g) || []).length;
    if (words < 40) { toast('Write at least 40 words in your own review'); return; }
    for (const it of items) if (!abstracts[it.key] && it.article) abstracts[it.key] = abstractSections(it.article.abstractHtml).map(s => s.text).join(' ');
    const ov = overlapRatio(reviewTa.value, Object.values(abstracts));
    if (ov > 0.35) { toast(`Your review copies the abstracts too closely (${Math.round(ov * 100)}%). Please write it in your own words.`); return; }
    await award({ kind: 'study', key: pathKey, title: `Study path: ${seed.title}`, question: 'study path', review: reviewTa.value.trim(), papers: items.filter(it => saved.done[it.key]).map(it => it.key), overlap: Math.round(ov * 100) });
  } }, 'Complete path & claim credits');
  view.replaceChildren(h('section', { class: 'section wide' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Study path'), h('a', { class: 'btn small ghost', href: '#learn' }, 'All paths')),
    h('p', { class: 'sub' }, `Starting from "${seed.title}". Read each study (open it, listen or read the abstract), pass its quick check, then write your own review.`),
    list,
    h('div', { class: 'card' }, h('h3', {}, 'Your review'), reviewTa, h('div', { class: 'row', style: 'justify-content:space-between' }, wc, finish),
      h('p', { class: 'note' }, 'Reviews are yours: no AI writing. Text copied from the abstracts is not accepted. Credits are an Evidara learning record, not accredited CME/CPD.'))));
}

export function creditsCard() {
  const local = store.get('credits', []);
  const box = h('div', { class: 'card creditscard' }, h('div', { class: 'rhead' }, h('h3', {}, 'Your Evidara credits'), h('span', { class: 'bignum' }, String(creditsTotal()))),
    h('div', { class: 'meta' }, `${local.length} completed item${local.length === 1 ? '' : 's'} · listen (1) · watch (1) · study path (papers + 2)`));
  if (online() && user()) api('/me/credits').then(r => { box.querySelector('.bignum').textContent = String(r.total); box.querySelector('.meta').textContent = `${r.credits.length} completed item${r.credits.length === 1 ? '' : 's'} on your account · listen (1) · watch (1) · study path (papers + 2)`; }).catch(() => {});
  return box;
}
export function historyCard() {
  const hs = history().slice(0, 20);
  return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'History'), h('a', { class: 'btn small ghost', href: '#learn' }, 'Study paths')),
    ...(hs.length ? hs.map(x => h('div', { class: 'vrow' }, h('a', { href: String(x.key).startsWith('post:') ? `#post/${encodeURIComponent(x.key.slice(5))}` : String(x.key).startsWith('doc:') ? '#studio' : `#paper/${encodeURIComponent(x.key)}` }, x.title),
      h('div', { class: 'meta' }, `${x.kind} · ${x.progress ?? 100}% · ${new Date(x.at).toLocaleString()}`))) : [h('div', { class: 'meta' }, 'What you listen to and watch appears here.')]));
}
