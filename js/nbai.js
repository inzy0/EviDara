// Notebook AI layer: finds the right paragraphs (BM25 over every paragraph), sends them as numbered passages
// [P1]…[Pn], and checks what comes back. Checks (no AI involved, done here in the browser):
//   - every citation must point to a passage that was actually sent;
//   - every number in an AI sentence must appear in the passage(s) it cites (or, uncited, in the passages sent);
//   - every quotation must appear word for word in its source.
// Anything that fails is marked; the audio removes failed lines instead of speaking them.
import { h } from './util.js';
import { CONFIG } from './config.js';

// ---------- passages ----------
export function passagesOf(docs) {
  const out = [];
  docs.forEach((d, di) => d.sections.forEach((s, si) => s.paras.forEach((p, pi) => {
    out.push({ doc: d.id, di, s: si, p: pi, text: p, sec: s.title, kind: kindOf(s.title), src: `${short(d.title)} · ${s.title} ¶${pi + 1}`, pos: 0 });
  })));
  // position of each paragraph inside its own document (0..1), for "paragraph by paragraph" coverage
  const byDoc = {}; for (const x of out) (byDoc[x.doc] ||= []).push(x);
  for (const list of Object.values(byDoc)) list.forEach((x, i) => { x.pos = i / Math.max(1, list.length); x.n = i; });
  return out;
}
const short = t => { t = String(t || ''); return t.length > 48 ? t.slice(0, 46).replace(/\s+\S*$/, '') + '…' : t; };
export const kindOf = t => /abstract/i.test(t) ? 'abstract' : /introduc|background|rationale|opening/i.test(t) ? 'intro'
  : /method|material|participant|design|procedure|statistic|protocol|setting|measure|intervention|population/i.test(t) ? 'methods'
  : /result|finding|outcome/i.test(t) ? 'results' : /limitation|strength/i.test(t) ? 'limits' : /conclu/i.test(t) ? 'conclusion'
  : /discussion|interpretation|implication|practical|application|perspective|recommend/i.test(t) ? 'discussion' : /table/i.test(t) ? 'tables'
  : /funding|conflict|data availability/i.test(t) ? 'declarations' : 'other';

// ---------- retrieval (BM25) ----------
const STOP = new Set('the a an and or of to in on for with by from as at is are was were be been being this that these those it its their our your they we you have has had not no but if then than so such into over under between within without across about using used use also may can could would should will more most less many much per via among during each other both some all one which when what where who whom whose there here only very however therefore thus while did does do how why'.split(' '));
const stem = w => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '');
export const toks = t => (String(t).toLowerCase().match(/[a-z0-9][a-z0-9-]+/g) || []).filter(w => w.length > 2 && !STOP.has(w)).map(stem);
export function rank(passages, query, k = 20) {
  const q = [...new Set(toks(query))]; if (!q.length) return passages.slice(0, k);
  const N = passages.length; const df = new Map(); const tf = passages.map(p => { const m = new Map(); for (const w of toks((p.sec || '') + ' ' + p.text)) m.set(w, (m.get(w) || 0) + 1); return m; });
  const want = new Set(Object.entries({ results: /result|find|found|outcome|effect|number|show/, limits: /limit|weak|bias|caveat/, methods: /method|design|how (was|were|did)|participant|sample|measur|procedure/, conclusion: /conclu|takeaway|mean|implicat/, intro: /background|why|aim|gap|purpose/, discussion: /discuss|interpret|compare|earlier|previous/ }).filter(([, re]) => re.test(String(query).toLowerCase())).map(([k]) => k));
  for (const m of tf) for (const w of q) if (m.has(w)) df.set(w, (df.get(w) || 0) + 1);
  const avg = passages.reduce((n, p) => n + p.text.length, 0) / Math.max(1, N);
  const scored = passages.map((p, i) => {
    let s = 0;
    for (const w of q) { const f = tf[i].get(w) || 0; if (!f) continue; const idf = Math.log(1 + (N - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5)); s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * p.text.length / avg)); }
    if (/abstract|conclusion/.test(p.kind)) s *= 1.08;
    if (want.has(p.kind)) s = s * 1.6 + 1.2;
    return { p, s };
  });
  return scored.filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, k).map(x => x.p);
}

// Number the passages for one request, within a character budget. Returns what to send and how to map ids back.
export function pack(list, budget = 34000, prefix = 'P') {
  const sent = [], map = new Map(); let used = 0;
  for (const p of list) {
    const text = p.text.length > 3500 ? p.text.slice(0, 3500) : p.text;
    if (used + text.length > budget && sent.length) break;
    const id = prefix + (sent.length + 1); used += text.length;
    sent.push({ id, src: p.src, text }); map.set(id, p);
  }
  return { sent, map };
}

// ---------- the call ----------
export async function ask(task, { passages, params = {}, question = '', history = [] }) {
  if (!CONFIG.apiUrl) throw new Error('Notebook AI needs the Evidara server');
  const { api, token } = await import('./backend.js');
  if (!token()) throw new Error('Sign in to use Notebook AI (free, with a daily allowance)');
  return api('/ai/nb', { method: 'POST', body: { task, passages, params, question, history } });
}

// ---------- checks ----------
const normNum = n => { let x = n.replace(/[−–]/g, '-').replace(/·/g, '.').replace(/\s/g, ''); if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(x)) x = x.replace(/,/g, ''); x = x.replace(/,/g, '.'); if (/^\.\d/.test(x)) x = '0' + x; if (/^-\.\d/.test(x)) x = '-0' + x.slice(1); return x.replace(/%$/, ''); };
const NUM = /(?<![\w.])[-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:[.·]\d+)?(?:\s?%)?|(?<![\w\d])[.·]\d+/g;
const UNITS = { eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const SMALL = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
// Numbers written as words ("sixty athletes", "thirty-five") count too; one to ten are skipped as too common.
export function wordNumbers(t) {
  const w = String(t).toLowerCase().match(/[a-z]+/g) || []; const out = [];
  for (let i = 0; i < w.length; i++) {
    let v = null;
    if (TENS[w[i]] !== undefined) { v = TENS[w[i]]; if (SMALL[w[i + 1]] !== undefined) { v += SMALL[w[i + 1]]; i++; } }
    else if (UNITS[w[i]] !== undefined) v = UNITS[w[i]];
    if (v !== null) { if (w[i + 1] === 'hundred') { v *= 100; i++; } out.push(String(v)); }
  }
  return out;
}
export function numbersIn(t) {
  const clean = String(t).replace(/\[[PR]\d+(?:\s*[,–-]\s*[PR]?\d+)*\]/g, ' ');
  return [...new Set([...(clean.match(NUM) || []).filter(n => { const v = normNum(n); return /[.%]/.test(n) || Math.abs(parseFloat(v)) > 10 || /^0\d/.test(v); }).map(normNum), ...wordNumbers(clean)])];
}
const numSet = t => new Set([...(String(t).match(NUM) || []).map(normNum), ...wordNumbers(t)]);
export const citesIn = t => [...String(t).matchAll(/\[([PR]\d+(?:\s*[,–-]\s*[PR]?\d+)*)\]/g)].flatMap(m => m[1].split(/\s*[,–-]\s*/).map(x => /^[PR]/.test(x) ? x : m[1][0] + x));
export function check(t, map) {
  const ids = citesIn(t); const good = ids.filter(id => map.has(id)); const badCites = ids.filter(id => !map.has(id));
  const pool = good.length ? good.map(id => map.get(id).text).join(' ') : [...map.values()].map(p => p.text).join(' ');
  const have = numSet(pool);
  const badNums = numbersIn(t).filter(n => !have.has(n) && !have.has(n.replace(/\.0+$/, '')) && !have.has(String(parseFloat(n))));
  return { cites: [...new Set(good)], badCites, badNums, ok: !badCites.length && !badNums.length };
}
const normQ = t => String(t).toLowerCase().replace(/[“”"‘’'`]/g, '').replace(/[‐-―−-]/g, '-').replace(/\s+/g, ' ').replace(/\s([.,;:])/g, '$1').trim();
export const quoteFound = (q, text) => { const a = normQ(q).replace(/[.…]+$/, ''); return a.length >= 12 && normQ(text).includes(a); };

// ---------- parsers (plain line formats are more reliable than JSON across engines) ----------
export function parseDialogue(text, single = false) {
  const out = { title: '', points: [], lines: [] };
  for (const raw of String(text).split('\n')) {
    const ln = raw.trim().replace(/^\*\*(.+?)\*\*/, '$1'); if (!ln) continue;
    let m;
    if ((m = ln.match(/^TITLE\s*:\s*(.+)$/i))) { out.title = m[1].replace(/[*"]/g, '').trim(); continue; }
    if (/^POINTS\s*:?$/i.test(ln)) continue;
    if ((m = ln.match(/^[-•*]\s+(.+)$/)) && !out.lines.length) { out.points.push(m[1].trim()); continue; }
    if ((m = ln.match(/^(?:Host\s*)?([AB])\s*[:：]\s*(.+)$/i))) { out.lines.push({ who: single ? 'A' : m[1].toUpperCase(), t: m[2].trim() }); continue; }
    if (out.lines.length && !/^(TITLE|POINTS|NOTE)/i.test(ln)) out.lines[out.lines.length - 1].t += ' ' + ln; // wrapped line
  }
  out.lines = out.lines.filter(l => l.t.replace(/\[[^\]]*\]/g, '').trim().length > 1);
  return out;
}
export function parseExplain(text) {
  const m = new Map();
  for (const raw of String(text).split('\n')) { const r = raw.trim().match(/^[-•*]?\s*\[?(P\d+)\]?\s*[:.)\-–]?\s*(.+)$/); if (r) m.set(r[1], (m.get(r[1]) ? m.get(r[1]) + ' ' : '') + r[2].trim()); }
  return m;
}
export function parseGuide(text) {
  const g = { summary: '', topics: [], questions: [] }; let mode = '';
  for (const raw of String(text).split('\n')) {
    const ln = raw.trim(); if (!ln) continue; let m;
    if ((m = ln.match(/^SUMMARY\s*:\s*(.*)$/i))) { g.summary = m[1]; mode = 's'; continue; }
    if ((m = ln.match(/^TOPICS\s*:\s*(.*)$/i))) { g.topics = m[1].split(/\s*[;,]\s*/).map(t => t.replace(/[.*]/g, '').trim()).filter(Boolean).slice(0, 10); mode = 't'; continue; }
    if (/^QUESTIONS\s*:?/i.test(ln)) { mode = 'q'; continue; }
    if (mode === 'q' && (m = ln.match(/^[-•*\d.)\s]+(.+\?)\s*$/))) { g.questions.push(m[1].trim()); continue; }
    if (mode === 's') g.summary += ' ' + ln;
  }
  return g;
}
export function parseOutline(text) {
  const root = { label: '', kids: [] }; const stack = [{ n: -1, node: root }];
  for (const raw of String(text).split('\n')) {
    if (!raw.trim() || !/^\s*[-•*]\s+/.test(raw)) continue;
    const ind = raw.match(/^\s*/)[0].replace(/\t/g, '  ').length;
    const label = raw.replace(/^\s*[-•*]\s+/, '').replace(/\*\*/g, '').trim();
    const node = { label, kids: [] };
    while (stack.length > 1 && stack[stack.length - 1].n >= ind) stack.pop();
    stack[stack.length - 1].node.kids.push(node); stack.push({ n: ind, node });
  }
  return root.kids.length === 1 ? root.kids[0] : { label: 'Your sources', kids: root.kids };
}
export function parseCards(text) {
  const out = [];
  for (const raw of String(text).split('\n')) { const m = raw.trim().match(/^[-•*\d.)\s]*Q\s*[:：]\s*(.+?)\s*\|\|?\s*A\s*[:：]\s*(.+)$/i); if (m) out.push({ q: m[1].trim(), a: m[2].trim() }); }
  return out;
}
export function parseQuiz(text) {
  const out = []; let cur = null;
  for (const raw of String(text).split('\n')) {
    const ln = raw.trim(); if (!ln) continue; let m;
    if ((m = ln.match(/^(?:Q\d*|Question\s*\d*|\d+)[:.)]\s*(.+)$/i)) && !/^[A-D][).]/.test(ln)) { if (cur) out.push(cur); cur = { q: m[1].trim(), options: [], answer: -1, why: '' }; continue; }
    if (cur && (m = ln.match(/^\(?([A-D])[).:]\s*(.+)$/))) { cur.options['ABCD'.indexOf(m[1])] = m[2].trim(); continue; }
    if (cur && (m = ln.match(/^(?:Answer|Correct)\s*[:：]\s*\(?([A-D])\)?(.*)$/i))) { cur.answer = 'ABCD'.indexOf(m[1].toUpperCase()); cur.cite = m[2].trim(); continue; }
    if (cur && (m = ln.match(/^(?:Why|Explanation)\s*[:：]\s*(.+)$/i))) { cur.why = m[1].trim(); continue; }
  }
  if (cur) out.push(cur);
  return out.filter(q => q.options.filter(Boolean).length === 4 && q.answer >= 0);
}
export function parseStance(text) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const parts = raw.split('|').map(s => s.trim()); if (parts.length < 4) continue;
    const id = (parts[0].match(/R\d+/) || [])[0]; if (!id) continue;
    out.push({ id, stance: parts[1].toLowerCase().replace(/[^a-z ]/g, '').trim(), quote: parts[2].replace(/^["“]|["”]$/g, '').trim(), why: parts.slice(3).join(' | ').trim() });
  }
  return out;
}

// ---------- rendering an answer with clickable citations and check marks ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function renderCited(text, map, onCite) {
  const box = h('div', { class: 'nbans' });
  const out = []; let list = null; let flagged = 0, cited = 0, sentences = 0;
  const inline = t => {
    // check sentence by sentence so a flag sits next to the claim it concerns
    return (t.match(/(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+(?:\s*\[[^\]]+\])*|$)\s*/g) || [t]).map(sn => {
      if (!sn.trim()) return '';
      sentences++;
      const c = check(sn, map); if (c.cites.length) cited++;
      let html = esc(sn).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([PR]\d+(?:\s*[,–-]\s*[PR]?\d+)*)\]/g, (m, ids) => { const all = ids.split(/\s*[,–-]\s*/).map(id => /^[PR]/.test(id) ? id : ids[0] + id); const chip = id => { const p = map.get(id); return p ? `<button type="button" class="cite nbcite" data-id="${esc(id)}" title="${esc(p.src)}">${esc(id.replace(/^P/, ''))}</button>` : `<span class="cite bad" title="This citation does not match a passage that was sent">?</span>`; };
        return all.length > 3 ? all.slice(0, 3).map(chip).join('') + `<span class="cite more" title="${esc(all.slice(3).map(id => map.get(id)?.src || id).join(' | '))}">+${all.length - 3}</span>` : all.map(chip).join(''); });
      if (c.badNums.length) { flagged++; html = `<span class="nbflag" title="Not found in the cited source: ${esc(c.badNums.join(', '))}. Check before relying on it.">${html}<sup>⚠</sup></span>`; }
      return html;
    }).join('');
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*(Next questions:|Suggested questions:)/i.test(line)) break;
    if (/^\s*[-*•]\s+/.test(line)) { (list ||= []).push(`<li>${inline(line.replace(/^\s*[-*•]\s+/, ''))}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (!line.trim()) continue;
    const hd = line.match(/^\s*#{1,4}\s+(.*)$/) || line.match(/^\s*\*\*([^*]{2,70})\*\*\s*:?\s*$/);
    out.push(hd ? `<h4>${esc(hd[1])}</h4>` : `<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  box.innerHTML = out.join('');
  box.addEventListener('click', e => { const b = e.target.closest('.nbcite'); if (b) onCite?.(map.get(b.dataset.id), b.dataset.id); });
  box.stats = { flagged, cited, sentences };
  return box;
}
export function checkBadge(stats) {
  const { flagged = 0, cited = 0, sentences = 0 } = stats || {};
  return h('div', { class: 'nbcheck ' + (flagged ? 'warn' : 'ok'), title: 'Checked in your browser against the passages the AI was given' },
    flagged ? `⚠ ${flagged} sentence${flagged === 1 ? '' : 's'} with a number not found in the cited source · ${cited} of ${sentences} sentences cited`
      : `✓ Source check: every number matches its cited passage · ${cited} of ${sentences} sentences cited`);
}
export const splitFollow = t => { const m = String(t).split(/\n\s*(?:Next questions|Suggested questions)\s*:\s*\n?/i); return { body: m[0], follow: (m[1] || '').split('\n').map(x => x.replace(/^[-•*\d.)\s]+/, '').trim()).filter(x => x.length > 5).slice(0, 3) }; };
