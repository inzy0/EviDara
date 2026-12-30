// Experiment Lab: a structured place to run an experimental idea — a case review, a guideline tested in practice, an
// N-of-1, a PDSA cycle, a pilot protocol or your own format — with the evidence, data, reasoning and time frame
// around it. Everything is editable and saved in this browser (IndexedDB) as you type; nothing leaves the device until
// the author submits it for review. A submitted experiment is screened by an admin and then published in Explore →
// Experiments with an EVD-EX ID. It is labelled "experimental · not peer reviewed" everywhere, and AI help is
// always shown as an AI suggestion the author accepts or discards — AI never writes the experiment by itself.
import { h, store, toast, uid, download } from './util.js';
import { icon } from './icons.js';
import { mdToolbar } from './richtext.js';

const view = document.getElementById('view');

// ---------- formats ----------
export const KINDS = {
  hypo: { name: 'Hypothesis test', ic: '🧪', blurb: 'An idea you want to put to the test with data.', sections: [['idea', 'Idea & rationale'], ['hyp', 'Hypothesis & prediction'], ['method', 'Method & setup'], ['data', 'Data & observations'], ['results', 'Results'], ['interp', 'Interpretation'], ['limits', 'Limitations & bias'], ['next', 'Next steps']] },
  case: { name: 'Patient / case review', ic: '🩺', blurb: 'A de-identified case, your reasoning and what it teaches.', sections: [['present', 'Presentation (de-identified)'], ['assess', 'Assessment & findings'], ['reason', 'Clinical reasoning'], ['interv', 'Intervention / management'], ['outcome', 'Outcome & follow-up'], ['evid', 'What the evidence says'], ['learn', 'Reflection & learning']] },
  guideline: { name: 'Guideline in practice', ic: '📘', blurb: 'Test an evidence-based recommendation in your own setting.', sections: [['rec', 'Recommendation under test'], ['source', 'Source guideline & grade'], ['appraise', 'Evidence appraisal'], ['apply', 'Local application'], ['audit', 'Outcome audit'], ['verdict', 'Verdict & adaptation']] },
  nof1: { name: 'N-of-1 / self-experiment', ic: '🔁', blurb: 'Alternate phases on one person and measure each one.', sections: [['q', 'Question'], ['baseline', 'Baseline phase'], ['phases', 'Intervention phases'], ['measures', 'Measures & schedule'], ['results', 'Results'], ['interp', 'Interpretation']] },
  qi: { name: 'Quality improvement (PDSA)', ic: '♻️', blurb: 'Plan – Do – Study – Act cycles to improve a process.', sections: [['plan', 'Plan'], ['do', 'Do'], ['study', 'Study'], ['act', 'Act']] },
  protocol: { name: 'Pilot protocol idea', ic: '🧭', blurb: 'Sketch a study before running it, and get feedback.', sections: [['bg', 'Background & gap'], ['aim', 'Aim & objectives'], ['design', 'Design'], ['people', 'Participants & setting'], ['measures', 'Outcomes & measures'], ['analysis', 'Analysis plan'], ['ethics', 'Ethics & safety'], ['plan', 'Timeline & resources']] },
  custom: { name: 'Your own format', ic: '✳️', blurb: 'Start blank and build the sections you need.', sections: [['s1', 'Overview']] },
};
const HINT = {
  idea: 'What sparked this idea? What do you already know, and what is the gap?', hyp: 'State the prediction before you look at the data: “If …, then … will …”.',
  method: 'What will you do, to whom or what, how often, and how will you measure it?', data: 'Raw observations, measurements, tables. Add them as evidence below.',
  results: 'What happened? Numbers first, interpretation later.', interp: 'What do the results mean — and what else could explain them?',
  limits: 'Bias, confounders, small numbers, measurement error, what you could not control.', next: 'What would you change or test next?',
  present: 'Age band, sex, presenting problem, history — never names, dates of birth, IDs or anything identifying.', assess: 'Examination, tests and findings.',
  reason: 'Your differential and how you narrowed it down.', interv: 'What was done and why.', outcome: 'What changed, when, and how you know.',
  evid: 'Which studies or guidelines support or challenge what was done?', learn: 'What would you do the same or differently?',
  rec: 'Quote the recommendation exactly.', source: 'Guideline, body, year, strength of recommendation and certainty of evidence.',
  appraise: 'How good is the evidence behind it? Does it fit your population?', apply: 'How you applied it locally, and any adaptations.',
  audit: 'What you measured before and after.', verdict: 'Keep, adapt or drop — and why.',
  q: 'One clear question for one person.', baseline: 'What did you measure before any change, and for how long?', phases: 'A/B phases, order, washout.',
  measures: 'What, when, how — keep it the same across phases.', plan: 'What you will change and what you predict will happen.', do: 'What you actually did, and any surprises.',
  study: 'Compare the results with your prediction.', act: 'Adopt, adapt or abandon — and the next cycle.',
  bg: 'What is known and what is missing.', aim: 'Primary aim and secondary objectives.', design: 'Design, comparator, randomisation, blinding.',
  people: 'Who, where, inclusion and exclusion.', analysis: 'Primary analysis, sample size reasoning.', ethics: 'Risks, consent, approvals, data protection.',
};
const WHY = [['just', 'Justification', 'Why does this belong here? What supports it?'], ['reason', 'Reasoning', 'The logical steps from the evidence to your claim.'],
  ['thought', 'Thoughts', 'Doubts, hunches and alternatives you weighed.'], ['explain', 'Explanation', 'Say it plainly, as you would to a patient or a student.'],
  ['journey', 'How I came to it', 'The path: what you read, saw or tried that led here.']];
const HL = [['', 'None'], ['key', 'Key point'], ['idea', 'New idea'], ['doubt', 'Uncertain'], ['evidence', 'Needs evidence'], ['ok', 'Confirmed']];
const STATUS = [['draft', 'Draft'], ['testing', 'Testing'], ['supported', 'Supported'], ['refuted', 'Not supported'], ['revised', 'Revised']];
const STANCE = [['context', 'Context'], ['supports', 'Supports'], ['contradicts', 'Contradicts']];
const RIGOR = [['question', 'The question is clear and answerable'], ['compare', 'There is a comparator, control or baseline'], ['prestated', 'The prediction was written before the data'],
  ['measure', 'Measures are valid and the same each time'], ['bias', 'Bias and confounders are considered'], ['size', 'Sample size or precision is discussed'],
  ['ethics', 'Consent, ethics and de-identification are handled'], ['limits', 'Limitations are stated honestly']];
const ETYPES = [['table', 'Table / chart', '▦'], ['image', 'Image', '🖼'], ['audio', 'Audio', '🎙'], ['video', 'Video', '🎬'], ['doc', 'Document', '📄'], ['link', 'Link', '🔗'], ['note', 'Note', '✎']];
const PATIENT = [[/\b\d{4}\s?\d{4}\s?\d{4}\b/, 'a 12-digit ID number'], [/\b(MRN|UHID|IP ?No|OPD ?No|hospital number)\b/i, 'a hospital record number'],
  [/\b(DOB|date of birth)\s*[:\-]/i, 'a date of birth'], [/\b[6-9]\d{9}\b/, 'a phone number'], [/\bpatient name\s*[:\-]/i, 'a patient name field'], [/\b(mr|mrs|ms)\.?\s+[A-Z][a-z]+\s+(aged|age)\b/, 'a named patient']];

// ---------- storage (IndexedDB; media kept as in-memory Blobs, never live File handles) ----------
let dbp = null;
const idbOpen = () => dbp || (dbp = new Promise((res, rej) => {
  const r = indexedDB.open('evidara-xp', 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('xp')) r.result.createObjectStore('xp', { keyPath: 'id' }); };
  r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error || new Error('Storage is not available in this browser')); };
}));
const tx = async (mode, fn) => { const db = await idbOpen(); return new Promise((res, rej) => { const t = db.transaction('xp', mode); const o = fn(t.objectStore('xp')); t.oncomplete = () => res(o instanceof IDBRequest ? o.result : o); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Not saved (storage full?)')); }); };
export const putXp = x => tx('readwrite', s => s.put(x));
export const getXp = id => tx('readonly', s => s.get(id));
export const delXp = id => tx('readwrite', s => s.delete(id));
export const listXp = async () => ((await tx('readonly', s => s.getAll())) || []).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));

// ---------- account sync (signed-in members): text + structure to the worker, media via /pubsupp ----------
async function cloudB() { try { const B = await import('./backend.js'); if (!B.online()) return null; const me = B.user() || (B.token() ? await B.loadMe() : null); return me ? B : null; } catch { return null; } }
export async function cloudList() { const B = await cloudB(); if (!B) return null; try { return (await B.api('/xpdrafts')).drafts || []; } catch { return null; } }
export async function cloudGet(id) { const B = await cloudB(); if (!B) return null; try { const r = await B.api('/xpdrafts/' + id); return r.draft ? { ...r.draft, savedAt: r.savedAt || r.draft.savedAt } : null; } catch { return null; } }
export async function cloudDel(id) { const B = await cloudB(); if (!B) return; try { await B.api('/xpdrafts/' + id, { method: 'DELETE' }); } catch { /* offline */ } }
// Merge a copy from the account into the local record, keeping this device's media files for items that match.
function mergeCloud(local, remote) {
  const blobs = new Map(); (local?.sections || []).forEach(s => (s.items || []).forEach(it => { if (it.blob) blobs.set(it.id, it.blob); }));
  remote.sections.forEach(s => (s.items || []).forEach(it => { if (blobs.has(it.id)) it.blob = blobs.get(it.id); }));
  return remote;
}
let pushing = null;
export async function cloudPush(x, onState = () => {}) {
  const B = await cloudB(); if (!B) { onState('off'); return; }
  if (pushing) { pushing.again = x; return; }
  pushing = { again: null };
  try {
    onState('busy');
    const me = B.user(), canUpload = !!(me?.verified || me?.admin);
    for (const s of x.sections) for (const it of s.items) {
      if (it.blob && !it.url && canUpload) {
        try { const f = new File([it.blob], it.name || `${it.type}-${it.id}`, { type: it.mime || it.blob.type || 'application/octet-stream' }); it.url = (await B.uploadSupp(f)).url; delete it.onDevice; await putXp(x); } catch { it.onDevice = true; }
      } else if (it.blob && !it.url) it.onDevice = true;
    }
    const copy = { ...x, sections: x.sections.map(s => ({ ...s, items: s.items.map(({ blob, ...r }) => r) })) };
    await B.api('/xpdrafts/' + x.id, { method: 'PUT', body: { draft: copy } });
    x.syncedAt = x.savedAt; await putXp(x);
    onState(x.sections.some(s => s.items.some(it => it.onDevice)) ? 'partial' : 'ok');
  } catch (e) { onState('err', e.message); }
  const again = pushing.again; pushing = null;
  if (again) cloudPush(again, onState);
}

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const newSection = (key, title) => ({ id: uid(), key, title, body: '', hl: '', status: 'draft', why: {}, items: [] });
export function newXp(kind = 'hypo') {
  const k = KINDS[kind] ? kind : 'hypo';
  return { id: uid(), v: 1, kind: k, title: '', question: '', hypothesis: '', summary: '', tags: [], sections: KINDS[k].sections.map(([key, t]) => newSection(key, t)),
    tests: [], time: { start: today(), end: addDays(today(), 42), milestones: [] }, log: [], refs: [], rigor: {}, decl: {}, ai: {}, createdAt: new Date().toISOString(), savedAt: new Date().toISOString() };
}

// ---------- small helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const urls = new WeakMap();
const blobUrl = b => { if (!(b instanceof Blob)) return ''; if (!urls.has(b)) urls.set(b, URL.createObjectURL(b)); return urls.get(b); };
// File sources: only https (uploaded files) or blob (this device). A published experiment is other people's data,
// so a crafted javascript:/data: URL must never become a link or media source.
const safeSrc = u => /^(https:|blob:)/i.test(String(u || '').trim()) ? String(u).trim() : '';
const srcOf = it => safeSrc(it.url) || blobUrl(it.blob);
const kb = n => !n ? '' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const fmtD = d => { const x = new Date(d); return isNaN(x) ? '' : x.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };
const autoGrow = t => { t.style.height = 'auto'; t.style.height = Math.min(900, t.scrollHeight + 2) + 'px'; };
function ta(val, ph, on, { rows = 3, cls = '' } = {}) {
  const t = h('textarea', { rows, placeholder: ph, class: cls }); t.value = val || '';
  t.addEventListener('input', () => { on(t.value); autoGrow(t); }); requestAnimationFrame(() => autoGrow(t)); return t;
}
function inp(val, ph, on, type = 'text', attrs = {}) { const i = h('input', { type, placeholder: ph, ...attrs }); i.value = val ?? ''; i.addEventListener('input', () => on(i.value)); return i; }
function sel(opts, val, on, label) { const s = h('select', { 'aria-label': label }, ...opts.map(([v, l]) => h('option', { value: v }, l))); s.value = val ?? opts[0][0]; s.addEventListener('change', () => on(s.value)); return s; }
const ring = (pct, label, cls = '') => h('div', { class: 'xring ' + cls, style: `--p:${Math.round(pct)}` }, h('b', {}, Math.round(pct) + '%'), label ? h('small', {}, label) : null);

// Minimal safe markdown: **bold**, _italic_, __underline__, ==highlight==, # heading, - lists, 1. lists, links.
export function md(text) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/__(.+?)__/g, '<u>$1</u>').replace(/(^|\W)_(.+?)_(?=\W|$)/g, '$1<i>$2</i>')
    .replace(/==(.+?)==/g, '<mark>$1</mark>').replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:)])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  const out = []; let list = null, ord = false;
  const flush = () => { if (list) { out.push(`<${ord ? 'ol' : 'ul'}>${list.join('')}</${ord ? 'ol' : 'ul'}>`); list = null; } };
  for (const raw of String(text || '').split('\n')) {
    const l = raw.trimEnd(); let m;
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (!list || ord) { flush(); list = []; ord = false; } list.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (!list || !ord) { flush(); list = []; ord = true; } list.push(`<li>${inline(m[1])}</li>`); continue; }
    flush();
    if (!l.trim()) continue;
    if ((m = l.match(/^\s*#{1,4}\s+(.*)/))) out.push(`<h4>${inline(m[1])}</h4>`); else out.push(`<p>${inline(l)}</p>`);
  }
  flush(); const d = h('div', { class: 'xmd' }); d.innerHTML = out.join(''); return d;
}
function wrapSel(t, a, b = a) {
  const s = t.selectionStart, e = t.selectionEnd, v = t.value, mid = v.slice(s, e) || 'text';
  t.value = v.slice(0, s) + a + mid + b + v.slice(e); t.focus(); t.setSelectionRange(s + a.length, s + a.length + mid.length); t.dispatchEvent(new Event('input'));
}

// ---------- voice typing (Web Speech API) ----------
let activeRec = null;
export function micBtn(target, { small = true } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const b = h('button', { class: 'xmic' + (small ? ' sm' : ''), type: 'button', title: SR ? 'Talk to write: speak and your words are typed here' : 'Voice typing needs Chrome, Edge or Safari', 'aria-label': 'Voice typing' }, icon('mic', 18));
  if (!SR) { b.disabled = true; return b; }
  b.addEventListener('click', () => {
    if (activeRec && activeRec.btn === b) { activeRec.stop(); return; }
    if (activeRec) activeRec.stop();
    const t = typeof target === 'function' ? target() : target;
    const rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = store.get('xpLang', navigator.language || 'en-US'); rec.btn = b;
    const ghost = h('span', { class: 'xmic-ghost' }); b.after(ghost);
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { const said = r[0].transcript.trim(); if (said) { const v = t.value; t.value = v + (v && !/\s$/.test(v) ? ' ' : '') + said.charAt(0).toUpperCase() + said.slice(1) + (/[.?!]$/.test(said) ? '' : '.'); t.dispatchEvent(new Event('input')); } }
        else interim += r[0].transcript;
      }
      ghost.textContent = interim ? '“' + interim + '…”' : '';
    };
    const end = () => { b.classList.remove('on'); ghost.remove(); if (activeRec === rec) activeRec = null; };
    rec.onend = end; rec.onerror = ev => { if (ev.error === 'not-allowed') toast('Allow the microphone to use voice typing'); end(); };
    try { rec.start(); activeRec = rec; b.classList.add('on'); toast('Listening… tap the mic again to stop'); } catch (err) { toast('Voice typing could not start: ' + err.message); end(); }
  });
  return b;
}

// ---------- AI (signed in: Evidara's free cloud model; otherwise the open-source model on this device) ----------
async function aiAsk(question, text, title, onProgress) {
  const src = [{ title: title || 'My experiment', text: String(text).slice(0, 60000) }];
  const B = await import('./backend.js');
  let r;
  if (B.online() && B.user()) { const A = await import('./api.js'); r = await A.askAI(question, src, 'standard', 'intermediate', { mode: 'answer', engine: 'free' }); }
  else { const L = await import('./localai.js'); r = await L.ask({ question, sources: src, mode: 'study', level: 'intermediate', onProgress }); }
  return { answer: String(r.answer || '').replace(/\s?\[\d+(?:\s*[,–-]\s*\d+)*\]/g, '').trim(), model: r.model || 'open-source AI', at: Date.now() };
}
const AIQ = {
  clarify: 'Rewrite the text in the source so it is clear, well structured and easy to read for a healthcare professional. Keep every fact, number, claim and uncertainty exactly as written. Do not add facts, references, results or conclusions that are not in the text. Keep the author\'s voice and first person. Use short paragraphs, and bullet points where they help. Return only the rewritten text.',
  plain: 'Explain the text in the source in plain language that a patient or a first-year student would understand. Keep every fact and number as written, add nothing new, and return only the explanation.',
  probe: 'Act as a constructive peer reviewer. Ask 3 to 5 sharp, specific questions that would make this section stronger — about evidence, reasoning, bias, measurement or alternative explanations. Do not answer them and do not invent facts. Return a bulleted list of questions only.',
  summary: 'Write a plain-language summary of this experiment in about 120 words using ONLY what is written in the source. Say what was tested, how, what was found so far, and what remains uncertain. Do not add facts. Return only the summary.',
  critique: 'Act as a careful, constructive reviewer of this experimental write-up. Using ONLY the source, write a review with these headings: ## Strengths; ## Weaknesses and possible bias; ## Is the test fair? (comparator, measurement, prediction stated in advance); ## Missing evidence or data; ## Alternative explanations; ## Concrete suggestions; ## Readiness to share (one line). Be specific, quote the author\'s own words where useful, never invent data or citations.',
};

// ---------- statistics for the Tests tab (pure) ----------
const nums = s => (String(s || '').match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
function desc(a) {
  const n = a.length; if (!n) return { n: 0 };
  const mean = a.reduce((x, y) => x + y, 0) / n, sd = n > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / (n - 1)) : 0;
  const s = [...a].sort((x, y) => x - y), median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  return { n, mean, sd, se: sd / Math.sqrt(n), min: s[0], max: s[n - 1], median };
}
const frac = s => { const m = String(s || '').match(/(\d+)\s*(?:\/|of|out of)\s*(\d+)/i); return m ? { ev: +m[1], n: +m[2] } : null; };
export async function runTest(t) {
  const K = await import('./statkit.js'), D = await import('./statdeep.js');
  const alpha = Number(t.alpha) || 0.05, f = K.fmt, fp = p => { const v = K.fmtP(p); return /^[<>]/.test(v) ? v : '= ' + v; };
  const dirOk = diff => t.dir === 'higher' ? diff > 0 : t.dir === 'lower' ? diff < 0 : diff !== 0;
  const verdict = (p, diff) => !Number.isFinite(p) ? null : p < alpha && dirOk(diff) ? { tone: 'ok', text: `Consistent with the prediction (p ${fp(p)}, below α = ${alpha})` }
    : p < alpha ? { tone: 'warn', text: `A difference, but in the opposite direction to the prediction (p ${fp(p)})` } : { tone: 'muted', text: `Not enough evidence for the prediction at α = ${alpha} (p ${fp(p)}). Absence of evidence is not evidence of absence.` };
  if (t.design === 'prop') {
    const a = frac(t.a), b = frac(t.b);
    if (!a || !b || a.n <= 0 || b.n <= 0 || a.ev > a.n || b.ev > b.n) return { ok: false, error: 'Enter each group as events/total, e.g. 12/30.' };
    const p1 = a.ev / a.n, p2 = b.ev / b.n, pp = (a.ev + b.ev) / (a.n + b.n), se0 = Math.sqrt(pp * (1 - pp) * (1 / a.n + 1 / b.n)), se = Math.sqrt(p1 * (1 - p1) / a.n + p2 * (1 - p2) / b.n);
    const z = se0 ? (p1 - p2) / se0 : 0, p = K.pFromZ(z), diff = p1 - p2, zc = K.zCrit(0.95);
    return { ok: true, p, diff, verdict: verdict(p, diff), groups: [], lines: [[t.aLabel || 'Group A', `${a.ev}/${a.n} = ${f(p1 * 100, 1)}%`], [t.bLabel || 'Group B', `${b.ev}/${b.n} = ${f(p2 * 100, 1)}%`],
      ['Difference', `${f(diff * 100, 1)} percentage points (95% CI ${f((diff - zc * se) * 100, 1)} to ${f((diff + zc * se) * 100, 1)})`], ['Risk ratio', p2 ? f(p1 / p2) : '—'], ['Two-proportion z', `z = ${f(z)}, p ${fp(p)}`]] };
  }
  const A = nums(t.a), B = nums(t.b), da = desc(A), dbb = desc(B);
  const line = (l, d) => [l, d.n ? `n = ${d.n}, mean ${f(d.mean)} (SD ${f(d.sd)}), median ${f(d.median)}, range ${f(d.min)}–${f(d.max)}` : 'no numbers yet'];
  if (t.design === 'one') {
    const mu = Number(t.mu) || 0; if (da.n < 2) return { ok: false, error: 'Enter at least 2 numbers.' };
    const tt = da.se ? (da.mean - mu) / da.se : 0, p = K.pFromT(tt, da.n - 1), dz = da.sd ? (da.mean - mu) / da.sd : 0;
    return { ok: true, p, diff: da.mean - mu, d: dz, verdict: verdict(p, da.mean - mu), groups: [{ name: t.aLabel || 'Values', vals: A }], ref: mu,
      lines: [line(t.aLabel || 'Values', da), ['Compared with', f(mu)], ['One-sample t', `t(${da.n - 1}) = ${f(tt)}, p ${fp(p)}`], ['Effect size', `d = ${f(dz)} (${K.dBand(dz)})`]] };
  }
  if (t.design === 'paired') {
    if (A.length !== B.length || A.length < 2) return { ok: false, error: 'Paired data need the same number of values in both lists (at least 2), in the same order.' };
    const dif = A.map((x, i) => x - B[i]), dd = desc(dif), tt = dd.se ? dd.mean / dd.se : 0, p = K.pFromT(tt, dd.n - 1), dz = dd.sd ? dd.mean / dd.sd : 0;
    const need = D.nPerGroup(dz);
    return { ok: true, p, diff: dd.mean, d: dz, verdict: verdict(p, dd.mean), groups: [{ name: t.aLabel || 'A', vals: A }, { name: t.bLabel || 'B', vals: B }],
      lines: [line(t.aLabel || 'A', da), line(t.bLabel || 'B', dbb), ['Mean difference (A − B)', `${f(dd.mean)} (SD ${f(dd.sd)})`], ['Paired t', `t(${dd.n - 1}) = ${f(tt)}, p ${fp(p)}`], ['Effect size', `dz = ${f(dz)} (${K.dBand(dz)})`],
        Number.isFinite(need) && need >= 3 ? ['Planning', `To detect an effect this size with 80% power you would need about ${need} pairs (rough guide).`] : null].filter(Boolean) };
  }
  if (da.n < 2 || dbb.n < 2) return { ok: false, error: 'Enter at least 2 numbers in each group.' };
  const r = K.twoMeans({ mean: da.mean, sd: da.sd, n: da.n }, { mean: dbb.mean, sd: dbb.sd, n: dbb.n });
  if (!r.ok) return { ok: false, error: r.error };
  const dv = r.d.est, need = D.nPerGroup(dv);
  return { ok: true, p: r.MD.p, diff: da.mean - dbb.mean, d: dv, verdict: verdict(r.MD.p, da.mean - dbb.mean), groups: [{ name: t.aLabel || 'A', vals: A }, { name: t.bLabel || 'B', vals: B }],
    lines: [line(t.aLabel || 'A', da), line(t.bLabel || 'B', dbb), ['Mean difference (A − B)', `${f(da.mean - dbb.mean)} (95% CI ${f(r.MD.lo)} to ${f(r.MD.hi)})`], ['Two-sample t', `t(${r.df}) = ${f(r.MD.t)}, p ${fp(r.MD.p)}`],
      ['Effect size', `d = ${f(dv)} (${K.dBand(dv)})`], Number.isFinite(need) && need >= 3 ? ['Planning', `To detect an effect this size with 80% power you would need about ${need} per group (rough guide).`] : null].filter(Boolean) };
}
function stripSVG(groups, ref) {
  const all = groups.flatMap(g => g.vals); if (!all.length) return '';
  let lo = Math.min(...all, ref ?? Infinity), hi = Math.max(...all, ref ?? -Infinity); if (lo === hi) { lo -= 1; hi += 1; }
  const W = 640, L = 120, R = 24, rowH = 54, H = groups.length * rowH + 34, x = v => L + (v - lo) / (hi - lo) * (W - L - R);
  const cols = ['var(--accent)', 'var(--accent-2)'];
  let s = `<svg viewBox="0 0 ${W} ${H}" class="xstrip" role="img" aria-label="Dot plot of the values"><line x1="${L}" x2="${W - R}" y1="${H - 24}" y2="${H - 24}" stroke="currentColor" opacity=".25"/>`;
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; s += `<text x="${x(v)}" y="${H - 8}" font-size="11" text-anchor="middle" fill="currentColor" opacity=".6">${+v.toFixed(2)}</text>`; }
  if (Number.isFinite(ref)) s += `<line x1="${x(ref)}" x2="${x(ref)}" y1="6" y2="${H - 24}" stroke="currentColor" stroke-dasharray="4 4" opacity=".5"/>`;
  groups.forEach((g, i) => {
    const cy = 10 + i * rowH + rowH / 2 - 6, d = desc(g.vals), c = cols[i % 2];
    s += `<text x="${L - 10}" y="${cy + 4}" font-size="12" text-anchor="end" fill="currentColor">${esc(String(g.name).slice(0, 16))}</text>`;
    g.vals.forEach((v, j) => { s += `<circle cx="${x(v)}" cy="${cy + ((j * 7919) % 17) - 8}" r="4.5" fill="${c}" opacity=".7"/>`; });
    if (d.n) { s += `<line x1="${x(d.mean)}" x2="${x(d.mean)}" y1="${cy - 16}" y2="${cy + 16}" stroke="${c}" stroke-width="3"/>`; if (d.n > 1) s += `<line x1="${x(d.mean - 1.96 * d.se)}" x2="${x(d.mean + 1.96 * d.se)}" y1="${cy + 18}" y2="${cy + 18}" stroke="${c}" stroke-width="2"/>`; }
  });
  return s + '</svg>';
}

// ---------- filling index ----------
const has = (s, n = 1) => String(s || '').trim().length >= n;
export function fillIndex(x) {
  const secs = x.sections || [];
  const per = new Map(secs.map(s => {
    const why = WHY.filter(([k]) => has(s.why?.[k], 8)).length;
    return [s.id, Math.round((has(s.body, 60) ? 50 : has(s.body, 10) ? 25 : 0) + Math.min(why, 2) * 12.5 + (s.items?.length ? 25 : 0))];
  }));
  const secAvg = secs.length ? [...per.values()].reduce((a, b) => a + b, 0) / secs.length : 0;
  const testable = ['hypo', 'nof1', 'qi', 'guideline'].includes(x.kind);
  const testDone = (x.tests || []).some(t => has(t.a) && (t.design === 'one' || has(t.b)));
  const parts = [
    ['Title', has(x.title, 10), 6], ['Question', has(x.question, 12), 8], [x.kind === 'case' ? 'Learning aim' : 'Hypothesis or aim', has(x.hypothesis, 12), 8],
    ['Plain summary', has(x.summary, 40), 6], ['Time frame', !!(x.time?.start && x.time?.end), 4], ['Sections written', secAvg >= 60, 38, secAvg / 100],
    ['A test with data', testDone, testable ? 10 : 4], ['Sources', (x.refs || []).length > 0, 8], ['Rigor checklist', Object.values(x.rigor || {}).filter(r => r?.on).length >= 5, 8, Object.values(x.rigor || {}).filter(r => r?.on).length / 8],
  ];
  const tot = parts.reduce((a, p) => a + p[2], 0), got = parts.reduce((a, [, ok, w, partial]) => a + w * (ok ? 1 : Math.max(0, Math.min(1, partial || 0))), 0);
  const whyCount = secs.reduce((a, s) => a + WHY.filter(([k]) => has(s.why?.[k], 8)).length, 0);
  const items = secs.reduce((a, s) => a + (s.items?.length || 0), 0);
  const next = [];
  if (!has(x.title, 10)) next.push('Give it a clear title (10+ characters).');
  if (!has(x.question, 12)) next.push('Write the question you are trying to answer.');
  if (!has(x.hypothesis, 12)) next.push(x.kind === 'case' ? 'Say what you want this case to teach.' : 'State your prediction before looking at results.');
  const thin = secs.find(s => (per.get(s.id) || 0) < 50); if (thin) next.push(`Develop “${thin.title}” — write it out, add your reasoning or evidence.`);
  if (testable && !testDone) next.push('Add a test with your numbers in the Tests tab.');
  if (!(x.refs || []).length) next.push('Add at least one source in Sources.');
  if (whyCount < secs.length) next.push('Explain your reasoning: open “Reasoning & justification” under a section.');
  if (!has(x.summary, 40)) next.push('Write a short plain summary (or ask AI to draft one).');
  return { pct: tot ? got / tot * 100 : 0, reason: secs.length ? Math.min(100, whyCount / (secs.length * 2) * 100) : 0, evidence: secs.length ? Math.min(100, items / secs.length * 100) : 0, per, parts, next, items, whyCount };
}

// ---------- Lab home ----------
export async function labPage(rest = []) {
  if (rest[0]) return editor(rest[0], rest[1]);
  const mine = h('div', { class: 'xl-mine' }, h('div', { class: 'meta' }, 'Loading your experiments…'));
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => { const f = fileIn.files[0]; if (!f) return; try { const x = await importJson(f); await putXp(x); location.hash = '#lab/' + x.id; } catch (e) { toast('Could not import: ' + e.message); } } });
  const start = async kind => { const x = newXp(kind); await putXp(x); location.hash = '#lab/' + x.id; };
  view.replaceChildren(h('section', { class: 'section wide xlab-home' },
    h('div', { class: 'xl-hero glass' },
      h('div', { class: 'xl-hero-c' }, h('div', { class: 'kicker' }, 'Experiment Lab'), h('h1', {}, 'Test an idea.', h('br'), h('span', { class: 'grad' }, 'Show your reasoning.')),
        h('p', { class: 'sub' }, 'Not a finished study: an experimental idea you run with evidence, data and honest reasoning. Build it in sections, attach tables, images, audio, video, links and documents, test it with real numbers, keep a time frame, and talk to write. When it is ready, submit it for review and it can be published in Explore → Experiments, labelled experimental and not peer reviewed.'),
        h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('button', { class: 'btn', type: 'button', onclick: () => document.getElementById('xl-kinds')?.scrollIntoView({ behavior: 'smooth' }) }, 'Start an experiment'),
          h('a', { class: 'btn ghost', href: '#feed?tab=c-exp', onclick: () => { const s = store.get('explore', {}); s.tab = 'c-exp'; store.set('explore', s); } }, 'See published experiments'),
          h('a', { class: 'btn ghost', href: '#vroom', title: 'Video calls to check a study’s data live, with a written validation record' }, 'Validation calls'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => fileIn.click() }, 'Import (.json)'), fileIn)),
      h('div', { class: 'xl-orbit', 'aria-hidden': 'true' }, h('div', { class: 'xo-core' }, icon('flask', 22)), ...['Frame', 'Evidence', 'Test', 'Reason', 'Review'].map((t, i) => h('span', { class: 'xo-node', style: `--i:${i}` }, t)))),
    h('h2', { class: 'h3x', id: 'xl-kinds' }, 'Choose a format'),
    h('div', { class: 'xl-kinds' }, ...Object.entries(KINDS).map(([k, v]) => h('button', { class: 'xl-kind', type: 'button', onclick: () => start(k) },
      h('span', { class: 'xk-ic' }, v.ic), h('b', {}, v.name), h('span', { class: 'meta' }, v.blurb), h('span', { class: 'xk-secs' }, v.sections.map(s => s[1]).slice(0, 4).join(' · ') + (v.sections.length > 4 ? ' …' : ''))))),
    h('div', { class: 'card xl-minecard' }, h('div', { class: 'rhead' }, h('h3', {}, 'Your experiments'), h('span', { class: 'meta xl-mine-note' }, 'Saved in this browser as you type; signed in, also synced to your account')), mine),
    h('div', { class: 'xl-how' }, ...[['1', 'Frame', 'Question, prediction, format and time frame.'], ['2', 'Build', 'Sections with text, voice typing, highlights and the reasoning behind each one.'], ['3', 'Evidence & test', 'Tables and charts, media, links and documents; run tests on your numbers.'], ['4', 'Review & publish', 'Rigor checklist, optional AI review, then submit. An admin screens it before it appears in Explore.']]
      .map(([n, t, d]) => h('div', { class: 'xl-step' }, h('span', { class: 'pn' }, n), h('b', {}, t), h('p', { class: 'meta' }, d))))));
  let list = []; try { list = await listXp(); } catch { /* storage off */ }
  let subs = [];
  try { const B = await import('./backend.js'); if (B.online() && B.user()) subs = ((await B.api('/posts/mine')).posts || []).filter(p => p.track === 'experiment'); } catch { /* signed out */ }
  const subOf = id => subs.find(s => s.id === id);
  const cl = await cloudList();
  const inCloud = id => !!cl?.some(c => c.id === id);
  const remoteOnly = () => (cl || []).filter(c => !list.some(x => x.id === c.id));
  const draw = () => mine.replaceChildren(...remoteOnly().map(c => h('div', { class: 'xl-row remote' }, h('span', { class: 'xl-cloud' }, '☁'),
    h('div', { class: 'xl-row-main' }, h('a', { class: 'xl-row-t', href: '#lab/' + c.id }, c.title || 'Untitled experiment'),
      h('div', { class: 'xl-row-m' }, h('span', { class: 'chip' }, (KINDS[c.kind] || KINDS.custom).name), h('span', { class: 'chip ok' }, 'On your account · not on this device yet'), h('span', { class: 'meta' }, 'saved ' + fmtD(c.savedAt)))),
    h('div', { class: 'xl-row-a' }, h('a', { class: 'btn small', href: '#lab/' + c.id }, 'Open here'),
      h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm(`Delete “${c.title || 'Untitled experiment'}” from your account?`)) return; await cloudDel(c.id); cl.splice(cl.indexOf(c), 1); draw(); } }, 'Delete')))),
    ...(list.length || remoteOnly().length ? list.map(x => {
    const fi = fillIndex(x), s = subOf(x.id), k = KINDS[x.kind] || KINDS.custom;
    const st = s ? (s.status === 'published' ? ['ok', 'Published'] : s.status === 'submitted' ? ['', 'In review'] : ['bad', 'Returned']) : ['warn', 'Draft'];
    return h('div', { class: 'xl-row' }, ring(fi.pct, '', 'sm'),
      h('div', { class: 'xl-row-main' }, h('a', { class: 'xl-row-t', href: '#lab/' + x.id }, x.title || 'Untitled experiment'),
        h('div', { class: 'xl-row-m' }, h('span', { class: 'chip' }, k.name), h('span', { class: 'chip ' + st[0] }, st[1]), s?.article_id ? h('span', { class: 'idbadge sm' }, s.article_id) : null, cl ? h('span', { class: 'chip ' + (inCloud(x.id) ? 'ok' : '') }, inCloud(x.id) ? 'On your account' : 'This device only') : null,
          h('span', { class: 'meta' }, `${x.sections.length} sections · ${fi.items} evidence · saved ${fmtD(x.savedAt)}`)),
        s?.note ? h('div', { class: 'meta' }, 'Editor note: ' + s.note) : null),
      h('div', { class: 'xl-row-a' }, h('a', { class: 'btn small', href: '#lab/' + x.id }, 'Open'), s?.status === 'published' ? h('a', { class: 'btn ghost small', href: '#xp/' + x.id }, 'View') : null,
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { const c = structuredClone(x); c.id = uid(); c.title = (x.title || 'Untitled') + ' (copy)'; c.savedAt = new Date().toISOString(); delete c.submittedAt; await putXp(c); list.unshift(c); draw(); } }, 'Duplicate'),
        h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm(`Delete “${x.title || 'Untitled experiment'}”${inCloud(x.id) ? ' from this browser and your account' : ' from this browser'}? A submitted copy on Evidara is not affected.`)) return; await delXp(x.id); if (inCloud(x.id)) { await cloudDel(x.id); cl.splice(cl.findIndex(c => c.id === x.id), 1); } list = list.filter(y => y.id !== x.id); draw(); } }, 'Delete')));
  }) : [h('div', { class: 'xl-empty' }, h('span', {}, icon('flask', 22)), h('p', {}, 'No experiments yet. Pick a format above — it saves as you go.'))]));
  draw();
}

// ---------- Editor ----------
async function editor(id, tabArg) {
  let x = await getXp(id).catch(() => null);
  const remote = await cloudGet(id);
  if (remote && (!x || String(remote.savedAt) > String(x.savedAt))) { x = mergeCloud(x, remote); x.syncedAt = x.savedAt; await putXp(x).catch(() => {}); if (x) setTimeout(() => toast('Opened the newest copy from your account'), 300); }
  if (!x) { view.replaceChildren(h('div', { class: 'empty' }, 'That experiment is not in this browser. ', h('a', { href: '#lab' }, 'Back to the Lab'))); return; }
  // defaults for older records
  Object.assign(x, { tests: x.tests || [], time: x.time || { start: today(), end: addDays(today(), 42), milestones: [] }, log: x.log || [], refs: x.refs || [], rigor: x.rigor || {}, decl: x.decl || {}, ai: x.ai || {}, tags: x.tags || [] });
  let tab = ['build', 'tests', 'time', 'notebook', 'sources', 'validate', 'review', 'preview'].includes(tabArg) ? tabArg : 'build';
  let timer = null, saving = false;
  const saveLbl = h('span', { class: 'xl-save' }, 'Saved');
  const syncLbl = h('span', { class: 'xl-sync', title: 'Account sync' });
  const syncState = (st, msg) => { syncLbl.dataset.st = st; syncLbl.textContent = { off: 'This device only — sign in to sync', busy: 'Syncing…', ok: 'Synced to your account', partial: 'Synced · some media only on this device', err: 'Not synced: ' + (msg || 'offline') }[st] || ''; syncLbl.title = st === 'partial' ? 'Verified members’ media uploads with the experiment; until then files stay on the device where they were added.' : 'Account sync'; };
  let syncTimer = null;
  const syncSoon = () => { clearTimeout(syncTimer); syncTimer = setTimeout(() => cloudPush(x, syncState), 4000); };
  const save = async () => { saving = true; x.savedAt = new Date().toISOString(); try { await putXp(x); saveLbl.textContent = 'Saved · ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); saveLbl.classList.remove('dirty'); syncSoon(); } catch (e) { saveLbl.textContent = 'Not saved: ' + e.message; } saving = false; };
  const touch = (light = true) => { saveLbl.textContent = 'Saving…'; saveLbl.classList.add('dirty'); clearTimeout(timer); timer = setTimeout(save, 600); if (light) refreshIndex(); };
  addEventListener('hashchange', () => { if (timer) { clearTimeout(timer); save().then(() => { clearTimeout(syncTimer); cloudPush(x, () => {}); }); } else if (syncTimer) { clearTimeout(syncTimer); cloudPush(x, () => {}); } }, { once: true });

  const titleIn = inp(x.title, 'Name your experiment', v => { x.title = v; touch(); }, 'text', { class: 'xl-title', 'aria-label': 'Experiment title' });
  const kindSel = sel(Object.entries(KINDS).map(([k, v]) => [k, v.ic + ' ' + v.name]), x.kind, v => { x.kind = v; touch(); render(); }, 'Format');
  const tabsEl = h('div', { class: 'xl-tabs', role: 'tablist' });
  const outline = h('aside', { class: 'xl-outline' });
  const main = h('div', { class: 'xl-main' });
  const index = h('aside', { class: 'xl-index' });
  const TABS = [['build', 'Build', '✎'], ['tests', 'Tests', 'Σ'], ['time', 'Time frame', '◷'], ['notebook', 'Notebook', '☰'], ['sources', 'Sources', '❝'], ['validate', 'Validation calls', '◎'], ['review', 'Review & publish', '✓'], ['preview', 'Preview', '◉']];
  const drawTabs = () => tabsEl.replaceChildren(...TABS.map(([k, l, ic]) => h('button', { class: 'xl-tab' + (tab === k ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; history.replaceState(null, '', `#lab/${x.id}/${k}`); drawTabs(); render(); } }, h('span', { class: 'xt-ic' }, ic), l)));

  view.replaceChildren(h('section', { class: 'section wide xlab' },
    h('div', { class: 'xl-top' },
      h('a', { class: 'xl-back', href: '#lab', title: 'Back to the Lab' }, icon('back', 18), h('span', {}, 'Lab')),
      h('div', { class: 'xl-top-main' }, titleIn, h('div', { class: 'xl-top-meta' }, kindSel, h('span', { class: 'chip warn' }, 'Experimental · not peer reviewed'), saveLbl, syncLbl)),
      h('div', { class: 'xl-top-act' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => exportMenu() }, 'Export'),
        h('button', { class: 'btn small', type: 'button', onclick: () => { tab = 'review'; drawTabs(); render(); } }, 'Submit for review'))),
    tabsEl, h('div', { class: 'xl-body' }, outline, main, index)));

  function exportMenu() {
    const m = modal('Export', h('div', { class: 'xl-export' },
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => { download(`${slug(x.title)}.json`, JSON.stringify(await exportJson(x)), 'application/json'); toast('Saved the full experiment, media included'); } }, '⬇ Full backup (.json, re-importable)'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { download(`${slug(x.title)}.md`, toMarkdown(x), 'text/markdown'); } }, '⬇ Markdown (.md)'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { m.remove(); tab = 'preview'; drawTabs(); render(); setTimeout(() => print(), 400); } }, 'Print / save as PDF'),
      h('p', { class: 'meta' }, 'Backups include your media files, so they can be large. Nothing is uploaded.')));
  }

  // --- right rail: filling index ---
  function refreshIndex() {
    const fi = fillIndex(x);
    index.replaceChildren(h('div', { class: 'xi-card' },
      h('div', { class: 'xi-h' }, 'Filling index'),
      h('div', { class: 'xi-rings' }, ring(fi.pct, 'Overall', 'lg'), h('div', { class: 'xi-mini' }, ring(fi.reason, 'Reasoning', 'sm'), ring(fi.evidence, 'Evidence', 'sm'))),
      h('ul', { class: 'xi-parts' }, ...fi.parts.map(([l, ok]) => h('li', { class: ok ? 'ok' : '' }, h('span', { class: 'xi-dot' }), l))),
      fi.next.length ? h('div', { class: 'xi-next' }, h('b', {}, 'Next best step'), h('p', {}, fi.next[0]), fi.next.length > 1 ? h('details', {}, h('summary', {}, `${fi.next.length - 1} more`), h('ul', {}, ...fi.next.slice(1).map(n => h('li', {}, n)))) : null) : h('div', { class: 'xi-next done' }, h('b', {}, 'Ready to share'), h('p', {}, 'Every part is filled. Review it, then submit.')),
      timeMini()));
    outline.querySelectorAll('[data-sec]').forEach(a => { const p = fi.per.get(a.dataset.sec) || 0; a.style.setProperty('--p', p); a.querySelector('.xo-pct').textContent = p + '%'; });
  }
  function timeMini() {
    const t = x.time; if (!t.start || !t.end) return null;
    const s = new Date(t.start), e = new Date(t.end), n = new Date(), span = Math.max(1, e - s), el = Math.max(0, Math.min(1, (n - s) / span));
    const left = Math.ceil((e - n) / 864e5);
    return h('div', { class: 'xi-time' }, h('div', { class: 'xi-h' }, 'Time frame'), h('div', { class: 'xt-mini' }, h('i', { style: `width:${el * 100}%` })),
      h('div', { class: 'meta' }, `${fmtD(t.start)} → ${fmtD(t.end)} · ${left > 0 ? left + ' days left' : left === 0 ? 'ends today' : 'ended ' + -left + ' days ago'}`),
      h('div', { class: 'meta' }, `${t.milestones.filter(m => m.done).length}/${t.milestones.length} milestones done`));
  }
  function drawOutline() {
    outline.replaceChildren(h('div', { class: 'xo-h' }, 'Sections'),
      h('nav', { class: 'xo-list' }, h('a', { class: 'xo-item frame', href: '#', onclick: e => { e.preventDefault(); tab = 'build'; drawTabs(); render(); setTimeout(() => document.getElementById('xf-frame')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); } }, h('span', { class: 'xo-n' }, '◎'), h('span', { class: 'xo-t' }, 'Frame'), h('span', { class: 'xo-pct' }, '')),
        ...x.sections.map((s, i) => h('a', { class: 'xo-item' + (s.hl ? ' hl-' + s.hl : ''), href: '#', dataset: { sec: s.id }, onclick: e => { e.preventDefault(); if (tab !== 'build') { tab = 'build'; drawTabs(); render(); } setTimeout(() => { const el = document.getElementById('sec-' + s.id); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 1200); }, 30); } },
          h('span', { class: 'xo-n' }, String(i + 1)), h('span', { class: 'xo-t' }, s.title || 'Untitled'), h('span', { class: 'xo-pct' }, ''), h('span', { class: 'xo-bar' })))),
      h('button', { class: 'btn ghost small xo-add', type: 'button', onclick: () => addSection() }, '+ Add section'),
      h('div', { class: 'xo-legend' }, ...HL.slice(1).map(([k, l]) => h('span', { class: 'xo-lg hl-' + k }, l))));
  }
  function addSection(after) {
    const used = new Set(x.sections.map(s => s.title));
    const sugg = [...new Set(Object.values(KINDS).flatMap(k => k.sections.map(s => s[1])))].filter(t => !used.has(t)).slice(0, 14);
    const name = inp('', 'Section name', () => {});
    const m = modal('Add a section', h('div', {}, h('label', { class: 'f' }, 'Name', name),
      h('div', { class: 'chips', style: 'margin:10px 0' }, ...sugg.map(t => h('button', { class: 'chip pick', type: 'button', onclick: () => { name.value = t; } }, t))),
      h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px' }, h('button', { class: 'btn', type: 'button', onclick: () => {
        const s = newSection('custom', name.value.trim() || 'New section'); const i = after == null ? x.sections.length : after + 1; x.sections.splice(i, 0, s); m.remove(); touch(); render(); setTimeout(() => document.getElementById('sec-' + s.id)?.scrollIntoView({ behavior: 'smooth' }), 50); } }, 'Add'))));
    setTimeout(() => name.focus(), 30);
  }

  // --- Build tab ---
  function frameCard() {
    const tagIn = inp((x.tags || []).join(', '), 'e.g. ACL, return to sport, adolescents', v => { x.tags = v.split(',').map(s => s.trim()).filter(Boolean).slice(0, 12); touch(); });
    const field = (label, key, ph, rows = 2) => { const t = ta(x[key], ph, v => { x[key] = v; touch(); }, { rows }); return h('label', { class: 'f xf' }, h('span', { class: 'xf-l' }, label, micBtn(t)), t); };
    const sumT = ta(x.summary, 'Two or three sentences anyone can follow.', v => { x.summary = v; touch(); }, { rows: 3 });
    const aiSum = h('button', { class: 'linkbtn', type: 'button', onclick: async () => {
      aiSum.disabled = true; aiSum.textContent = 'AI is drafting…';
      try { const r = await aiAsk(AIQ.summary, toText(x), x.title, p => { aiSum.textContent = `Preparing on-device AI ${Math.round(p * 100)}%`; }); if (!x.summary || confirm('Replace your summary with the AI draft?\n\n' + r.answer)) { x.summary = r.answer; sumT.value = r.answer; autoGrow(sumT); touch(); toast('AI draft added — read and edit it before you submit'); } }
      catch (e) { toast('AI could not run: ' + e.message); }
      aiSum.disabled = false; aiSum.textContent = 'Draft with AI';
    } }, 'Draft with AI');
    return h('div', { class: 'card xf-card', id: 'xf-frame' },
      h('div', { class: 'rhead' }, h('h3', {}, '◎ Frame'), h('span', { class: 'meta' }, KINDS[x.kind]?.blurb || '')),
      field('Question', 'question', 'What exactly do you want to find out?'),
      field(x.kind === 'case' ? 'What this case should teach' : x.kind === 'protocol' ? 'Aim' : 'Hypothesis / prediction', 'hypothesis', x.kind === 'case' ? 'The learning point or question this case raises.' : 'If …, then … (write it before you look at results).'),
      h('label', { class: 'f xf' }, h('span', { class: 'xf-l' }, 'Plain summary', micBtn(sumT), aiSum), sumT),
      h('label', { class: 'f xf' }, h('span', { class: 'xf-l' }, 'Keywords'), tagIn));
  }
  function sectionCard(s, i) {
    const card = h('div', { class: 'xs-card' + (s.hl ? ' hl-' + s.hl : ''), id: 'sec-' + s.id });
    const body = ta(s.body, HINT[s.key] || 'Write what you did, saw or think. Use the mic button to talk instead of typing.', v => { s.body = v; touch(); }, { rows: 5, cls: 'xs-body' });
    const tbar = mdToolbar(body);
    tbar.append(h('button', { class: 'md-b', type: 'button', title: 'Highlight (==text==)', onmousedown: e => { e.preventDefault(); wrapSel(body, '=='); } }, h('mark', {}, 'H')), micBtn(body));
    const aiBox = h('div', { class: 'xs-ai', hidden: true });
    const ai = (mode, label) => h('button', { class: 'xs-aib', type: 'button', onclick: async () => {
      if (!s.body.trim()) { toast('Write something first — AI works on your own text'); return; }
      aiBox.hidden = false; aiBox.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ` ${label}…`));
      try {
        const r = await aiAsk(AIQ[mode], s.body, `${x.title || 'Experiment'} — ${s.title}`, p => { aiBox.firstChild.textContent = ` Preparing the on-device AI (first time only): ${Math.round(p * 100)}%`; });
        const out = mode === 'probe' ? md(r.answer) : h('div', { class: 'xs-ai-text' }, md(r.answer));
        aiBox.replaceChildren(h('div', { class: 'xs-ai-h' }, h('span', { class: 'chip warn' }, 'AI suggestion · check before using'), h('span', { class: 'meta' }, r.model)), out,
          h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
            mode !== 'probe' ? h('button', { class: 'btn small', type: 'button', onclick: () => { s.body = r.answer; body.value = r.answer; autoGrow(body); aiBox.hidden = true; touch(); toast('Replaced with the AI version. Undo with Ctrl+Z inside the box.'); } }, 'Use this') : null,
            mode !== 'probe' ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => { s.body += '\n\n' + r.answer; body.value = s.body; autoGrow(body); aiBox.hidden = true; touch(); } }, 'Add below mine') : h('button', { class: 'btn ghost small', type: 'button', onclick: () => { s.why.thought = ((s.why.thought || '') + '\n' + r.answer).trim(); aiBox.hidden = true; touch(); render(); } }, 'Keep as questions in Thoughts'),
            h('button', { class: 'linkbtn', type: 'button', onclick: () => { aiBox.hidden = true; } }, 'Discard')));
      } catch (e) { aiBox.replaceChildren(h('p', { class: 'warn' }, 'AI could not run: ' + e.message)); }
    } }, label);
    const whyN = WHY.filter(([k]) => has(s.why?.[k], 8)).length;
    const why = h('details', { class: 'xs-why', open: whyN > 0 || undefined },
      h('summary', {}, h('span', {}, 'Reasoning & justification'), h('span', { class: 'xs-why-n' }, `${whyN}/5`)),
      h('div', { class: 'xs-why-grid' }, ...WHY.map(([k, l, ph]) => { const t = ta(s.why?.[k], ph, v => { s.why[k] = v; touch(); }, { rows: 2 }); return h('label', { class: 'f xw-' + k }, h('span', { class: 'xf-l' }, l, micBtn(t)), t); })));
    const items = h('div', { class: 'xe-list' }, ...s.items.map((it, j) => evidenceEdit(s, it, j)));
    const addBar = h('div', { class: 'xe-add' }, h('span', { class: 'meta' }, 'Add evidence:'), ...ETYPES.map(([k, l, ic]) => h('button', { class: 'xe-addb', type: 'button', onclick: () => addEvidence(s, k) }, h('span', {}, ic), l)),
      h('button', { class: 'xe-addb rec', type: 'button', onclick: () => record(s, 'audio') }, h('span', {}, '⏺'), 'Record audio'),
      h('button', { class: 'xe-addb rec', type: 'button', onclick: () => record(s, 'video') }, h('span', {}, '⏺'), 'Record video'));
    const move = d => { const j = i + d; if (j < 0 || j >= x.sections.length) return; [x.sections[i], x.sections[j]] = [x.sections[j], x.sections[i]]; touch(); render(); setTimeout(() => document.getElementById('sec-' + s.id)?.scrollIntoView({ block: 'center' }), 20); };
    const hlSw = h('div', { class: 'xs-hl', role: 'radiogroup', 'aria-label': 'Highlight this section' }, ...HL.map(([k, l]) => h('button', { class: 'xs-sw hl-' + (k || 'none') + (s.hl === k ? ' on' : ''), type: 'button', title: l, 'aria-label': l, onclick: () => { s.hl = k; card.className = 'xs-card' + (k ? ' hl-' + k : ''); hlSw.querySelectorAll('.xs-sw').forEach(b => b.classList.toggle('on', b.title === l)); drawOutline(); touch(); } })));
    card.append(
      h('div', { class: 'xs-head' }, h('span', { class: 'xs-num' }, String(i + 1).padStart(2, '0')),
        inp(s.title, 'Section title', v => { s.title = v; touch(); const a = outline.querySelector(`[data-sec="${s.id}"] .xo-t`); if (a) a.textContent = v || 'Untitled'; }, 'text', { class: 'xs-title', 'aria-label': 'Section title' }),
        sel(STATUS, s.status, v => { s.status = v; touch(); }, 'Section status'), hlSw,
        h('div', { class: 'xs-acts' },
          h('button', { class: 'xs-ib', type: 'button', title: 'Move up', onclick: () => move(-1) }, '↑'), h('button', { class: 'xs-ib', type: 'button', title: 'Move down', onclick: () => move(1) }, '↓'),
          h('button', { class: 'xs-ib', type: 'button', title: 'Duplicate', onclick: () => { const c = structuredClone(s); c.id = uid(); c.title += ' (copy)'; x.sections.splice(i + 1, 0, c); touch(); render(); } }, '⧉'),
          h('button', { class: 'xs-ib', type: 'button', title: 'Add a section below', onclick: () => addSection(i) }, '+'),
          h('button', { class: 'xs-ib danger', type: 'button', title: 'Delete section', onclick: () => { if ((s.body || s.items.length) && !confirm(`Delete “${s.title}” and its evidence?`)) return; x.sections.splice(i, 1); touch(); render(); } }, '✕'))),
      h('div', { class: 'xs-tools' }, tbar, h('div', { class: 'xs-aibar' }, ai('clarify', 'Make it clearer'), ai('plain', 'Explain simply'), ai('probe', 'Question me'))),
      body, aiBox, why, items, addBar);
    return card;
  }
  async function pickFiles(accept, multiple = true) {
    return new Promise(res => { const i = h('input', { type: 'file', accept, multiple: multiple || undefined, hidden: true }); i.addEventListener('change', () => { res([...i.files]); i.remove(); }); document.body.append(i); i.click(); });
  }
  async function fileItem(type, f) {
    if (f.size > 25 * 1048576) { toast(`${f.name} is over 25 MB`); return null; }
    const blob = new Blob([await f.arrayBuffer()], { type: f.type || 'application/octet-stream' });
    return { id: uid(), type, name: f.name, mime: f.type || '', size: f.size, blob, caption: f.name.replace(/\.[^.]+$/, ''), note: '', stance: 'context' };
  }
  async function addEvidence(s, k) {
    const ACC = { image: 'image/*', audio: 'audio/*', video: 'video/*', doc: '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.tsv,.odt,.ods,.zip,.json,.md,.rtf' };
    if (ACC[k]) {
      const fs = await pickFiles(ACC[k]);
      for (const f of fs) { const it = await fileItem(k, f); if (it) s.items.push(it); }
      if (fs.length) { touch(); render(); }
      return;
    }
    if (k === 'table') s.items.push({ id: uid(), type: 'table', caption: '', note: '', stance: 'context', spec: { type: 'column', title: '', cats: ['Baseline', 'Week 2', 'Week 4'], series: [{ name: 'Measure', values: [null, null, null] }] } });
    if (k === 'link') s.items.push({ id: uid(), type: 'link', url: '', caption: '', note: '', stance: 'context' });
    if (k === 'note') s.items.push({ id: uid(), type: 'note', text: '', caption: '', note: '', stance: 'context' });
    touch(); render(); setTimeout(() => { const el = document.getElementById('sec-' + s.id)?.querySelector('.xe-item:last-child'); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); el?.querySelector('input,textarea')?.focus(); }, 40);
  }
  async function record(s, kind) {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia(kind === 'video' ? { audio: true, video: { width: 1280, height: 720 } } : { audio: true }); }
    catch { toast(`Allow the ${kind === 'video' ? 'camera and microphone' : 'microphone'} to record`); return; }
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(m => (kind === 'video') === m.startsWith('video') && window.MediaRecorder?.isTypeSupported?.(m)) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), chunks = [];
    const prev = kind === 'video' ? h('video', { class: 'xr-prev', muted: true, autoplay: true, playsinline: true }) : h('div', { class: 'xr-wave' }, ...Array.from({ length: 24 }, (_, i) => h('i', { style: `--d:${(i * 37) % 10 / 10}s` })));
    if (kind === 'video') prev.srcObject = stream;
    const clock = h('b', { class: 'xr-clock' }, '0:00'); let secs = 0; const tick = setInterval(() => { secs++; clock.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`; }, 1000);
    // Live transcript alongside an audio recording, where the browser supports it.
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition; let sr = null, transcript = '';
    const tline = h('p', { class: 'meta xr-tr' });
    if (SR && kind === 'audio') { try { sr = new SR(); sr.continuous = true; sr.interimResults = true; sr.lang = navigator.language || 'en-US'; sr.onresult = e => { let it = ''; for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) transcript += e.results[i][0].transcript.trim() + '. '; else it += e.results[i][0].transcript; } tline.textContent = (transcript + it).slice(-300); }; sr.start(); } catch { sr = null; } }
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const stop = () => new Promise(r => { rec.onstop = r; try { rec.stop(); } catch { r(); } });
    const m = modal(kind === 'video' ? 'Recording video' : 'Recording audio', h('div', { class: 'xr' }, prev, h('div', { class: 'xr-row' }, h('span', { class: 'xr-dot' }), clock), tline,
      h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end' },
        h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await stop(); done(false); } }, 'Cancel'),
        h('button', { class: 'btn', type: 'button', onclick: async () => { await stop(); done(true); } }, '■ Stop & add'))), () => { if (rec.state !== 'inactive') { stop().then(() => done(false)); } });
    const done = keep => {
      clearInterval(tick); stream.getTracks().forEach(t => t.stop()); try { sr?.stop(); } catch {} m.remove();
      if (!keep || !chunks.length) return;
      const type = rec.mimeType || (kind === 'video' ? 'video/webm' : 'audio/webm'), blob = new Blob(chunks, { type });
      const ext = type.includes('mp4') ? 'm4a' : 'webm', name = `${kind}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`;
      s.items.push({ id: uid(), type: kind, name, mime: type.split(';')[0], size: blob.size, blob, caption: `${kind === 'video' ? 'Video' : 'Voice'} note · ${secs}s`, note: transcript.trim(), stance: 'context', recorded: true });
      touch(); render(); toast(transcript ? 'Recording added, with its transcript in “Why it matters”' : 'Recording added');
    };
    rec.start(1000);
  }
  function evidenceEdit(s, it, j) {
    const et = ETYPES.find(e => e[0] === it.type) || ETYPES[6];
    let content;
    if (it.type === 'table') {
      content = h('div', { class: 'xe-table' });
      const draw = async () => { const C = await import('./chartstudio.js'); content.replaceChildren(C.chartStudio(it.spec, { openEditor: !it.spec.series?.some(se => se.values?.some(v => v != null)), compact: true, onChange: sp => { it.spec = sp; touch(); } }),
        h('details', { class: 'xe-paste' }, h('summary', {}, 'Paste from a spreadsheet'), (() => { const t = h('textarea', { rows: 4, placeholder: 'Paste rows copied from Excel / Sheets / CSV. First row = headers, first column = labels.' });
          return h('div', {}, t, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { const sp = parseGrid(t.value); if (!sp) { toast('Could not read that table'); return; } it.spec = { ...sp, type: it.spec.type || 'column' }; touch(); draw(); } }, 'Use these rows')); })())); };
      draw();
    } else if (['image', 'audio', 'video', 'doc'].includes(it.type) && !srcOf(it)) content = h('p', { class: 'meta xe-away' }, `${it.name || 'This file'} is on the device where it was added. It appears here once that device syncs it (media sync needs a verified account).`);
    else if (it.type === 'image') content = h('img', { class: 'xe-img', src: srcOf(it), alt: it.caption || '' });
    else if (it.type === 'audio') content = h('audio', { controls: true, src: srcOf(it), preload: 'metadata' });
    else if (it.type === 'video') content = h('video', { controls: true, src: srcOf(it), preload: 'metadata', playsinline: true, class: 'xe-vid' });
    else if (it.type === 'doc') content = h('a', { class: 'xe-doc', href: srcOf(it), download: it.name, target: '_blank' }, h('span', {}, icon('pdf', 18)), h('b', {}, it.name), h('span', { class: 'meta' }, kb(it.size)));
    else if (it.type === 'link') { const pv = h('div', {}); const u = inp(it.url, 'https://… (article, dataset, video, guideline)', v => { it.url = v.trim(); touch(); linkPrev(pv, it.url); }, 'url'); linkPrev(pv, it.url); content = h('div', { class: 'xe-link' }, u, pv); }
    else content = ta(it.text, 'A quick note, observation or quote (say where it came from).', v => { it.text = v; touch(); }, { rows: 3 });
    const mv = d => { const k = j + d; if (k < 0 || k >= s.items.length) return; [s.items[j], s.items[k]] = [s.items[k], s.items[j]]; touch(); render(); };
    const noteT = ta(it.note, 'Why it matters — what this shows, and how you got it.', v => { it.note = v; touch(); }, { rows: 1 });
    return h('div', { class: 'xe-item stance-' + (it.stance || 'context') },
      h('div', { class: 'xe-h' }, h('span', { class: 'xe-type' }, et[2] + ' ' + et[1]), inp(it.caption, 'Caption', v => { it.caption = v; touch(); }, 'text', { class: 'xe-cap', 'aria-label': 'Caption' }),
        sel(STANCE, it.stance || 'context', v => { it.stance = v; touch(); render(); }, 'How this evidence relates'),
        h('div', { class: 'xs-acts' }, h('button', { class: 'xs-ib', type: 'button', title: 'Move up', onclick: () => mv(-1) }, '↑'), h('button', { class: 'xs-ib', type: 'button', title: 'Move down', onclick: () => mv(1) }, '↓'),
          it.type !== 'table' && it.blob ? h('button', { class: 'xs-ib', type: 'button', title: 'Replace file', onclick: async () => { const [f] = await pickFiles(it.type === 'doc' ? '*/*' : it.type + '/*', false); if (!f) return; const n = await fileItem(it.type, f); if (!n) return; Object.assign(it, { blob: n.blob, name: n.name, mime: n.mime, size: n.size, url: undefined }); touch(); render(); } }, '⟲') : null,
          h('button', { class: 'xs-ib danger', type: 'button', title: 'Remove', onclick: () => { s.items.splice(j, 1); touch(); render(); } }, '✕'))),
      content, h('label', { class: 'f xe-note' }, h('span', { class: 'xf-l' }, 'Why it matters', micBtn(noteT)), noteT));
  }

  // --- Tests tab ---
  function testsPanel() {
    const wrap = h('div', { class: 'xt-wrap' });
    const add = design => { x.tests.push({ id: uid(), name: '', design, dir: 'higher', alpha: 0.05, aLabel: design === 'paired' ? 'After' : design === 'one' ? 'Values' : 'Group A', bLabel: design === 'paired' ? 'Before' : 'Group B', a: '', b: '', mu: '', prediction: '', notes: '' }); touch(); render(); };
    wrap.append(h('div', { class: 'card soft' }, h('h3', {}, 'Σ Tests'), h('p', { class: 'meta' }, 'Put your prediction to a test with your own numbers. Results update as you type. A single small test is a signal, not proof — say so in your interpretation.'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('button', { class: 'btn small', type: 'button', onclick: () => add('two') }, '+ Two groups'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => add('paired') }, '+ Before / after (paired)'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => add('one') }, '+ One group vs a value'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => add('prop') }, '+ Two proportions'))));
    if (!x.tests.length) wrap.append(h('div', { class: 'xl-empty' }, h('span', {}, 'Σ'), h('p', {}, 'No tests yet. Add one above — for example, pain scores before and after an exercise programme.')));
    x.tests.forEach((t, i) => {
      const out = h('div', { class: 'xt-out' });
      const run = async () => { const r = await runTest(t); t.result = r.ok ? { p: r.p, diff: r.diff, d: r.d, verdict: r.verdict, lines: r.lines } : null;
        out.replaceChildren(...(!r.ok ? [h('p', { class: 'meta' }, r.error)] : [
          r.verdict ? h('div', { class: 'xt-verdict ' + r.verdict.tone }, r.verdict.text) : null,
          h('table', { class: 'stattable' }, h('tbody', {}, ...r.lines.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))))),
          r.groups?.length ? (() => { const d = h('div', { class: 'xt-plot' }); d.innerHTML = stripSVG(r.groups, r.ref); return d; })() : null])); };
      const D = t.design, lab = D === 'prop' ? 'events / total, e.g. 12/30' : 'numbers separated by spaces, commas or new lines';
      const onIn = fn => v => { fn(v); touch(); run(); };
      wrap.append(h('div', { class: 'card xt-card' },
        h('div', { class: 'xs-head' }, h('span', { class: 'xs-num' }, 'T' + (i + 1)), inp(t.name, 'Name this test', v => { t.name = v; touch(); }, 'text', { class: 'xs-title' }),
          h('span', { class: 'chip' }, { two: 'Two groups', paired: 'Paired', one: 'One group', prop: 'Proportions' }[D]),
          h('button', { class: 'xs-ib danger', type: 'button', title: 'Delete test', onclick: () => { if (!confirm('Delete this test?')) return; x.tests.splice(i, 1); touch(); render(); } }, '✕')),
        h('label', { class: 'f' }, 'Prediction (write it before the data)', ta(t.prediction, 'e.g. Pain will be lower after 6 weeks of loading than before.', v => { t.prediction = v; touch(); }, { rows: 1 })),
        h('div', { class: 'xt-grid' },
          h('div', {}, inp(t.aLabel, 'Label', onIn(v => { t.aLabel = v; })), ta(t.a, lab, onIn(v => { t.a = v; }), { rows: 3, cls: 'mono' })),
          D !== 'one' ? h('div', {}, inp(t.bLabel, 'Label', onIn(v => { t.bLabel = v; })), ta(t.b, lab, onIn(v => { t.b = v; }), { rows: 3, cls: 'mono' })) :
            h('div', {}, h('label', { class: 'f' }, 'Compare with (reference value)', inp(t.mu, 'e.g. 0 or a normal value', onIn(v => { t.mu = v; }), 'number')))),
        h('div', { class: 'row', style: 'gap:12px;flex-wrap:wrap' },
          h('label', { class: 'f' }, 'Predicted direction', sel([['higher', `${t.aLabel || 'A'} higher`], ['lower', `${t.aLabel || 'A'} lower`], ['different', 'Any difference']], t.dir, onIn(v => { t.dir = v; }), 'Direction')),
          h('label', { class: 'f' }, 'Significance level α', sel([['0.05', '0.05'], ['0.01', '0.01'], ['0.1', '0.10']], String(t.alpha), onIn(v => { t.alpha = Number(v); }), 'Alpha'))),
        out, h('label', { class: 'f' }, 'What this means to you', ta(t.notes, 'Interpretation, caveats, next test…', v => { t.notes = v; touch(); }, { rows: 2 }))));
      run();
    });
    return wrap;
  }

  // --- Time frame tab ---
  function timePanel() {
    const T = x.time, g = h('div', { class: 'xg' });
    const drawG = () => {
      const s = new Date(T.start), e = new Date(T.end), span = Math.max(864e5, e - s), pos = d => Math.max(0, Math.min(100, (new Date(d) - s) / span * 100));
      const nowP = pos(new Date());
      const months = []; for (let d = new Date(s.getFullYear(), s.getMonth(), 1); d <= e; d.setMonth(d.getMonth() + 1)) if (d >= s) months.push(new Date(d));
      g.replaceChildren(h('div', { class: 'xg-scale' }, ...months.map(m => h('span', { style: `left:${pos(m)}%` }, m.toLocaleDateString([], { month: 'short' })))),
        h('div', { class: 'xg-row whole' }, h('span', { class: 'xg-l' }, x.title || 'Experiment'), h('div', { class: 'xg-track' }, h('i', { class: 'xg-bar', style: 'left:0;width:100%' }), h('i', { class: 'xg-now', style: `left:${nowP}%`, title: 'Today' }))),
        ...T.milestones.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).map(m => h('div', { class: 'xg-row' + (m.done ? ' done' : '') }, h('span', { class: 'xg-l' }, m.label || 'Milestone'),
          h('div', { class: 'xg-track' }, m.to ? h('i', { class: 'xg-bar ph', style: `left:${pos(m.date)}%;width:${Math.max(1, pos(m.to) - pos(m.date))}%` }) : h('i', { class: 'xg-dot', style: `left:${pos(m.date)}%` }), h('i', { class: 'xg-now', style: `left:${nowP}%` })))));
    };
    const list = h('div', { class: 'xm-list' });
    const drawL = () => list.replaceChildren(...T.milestones.map((m, i) => h('div', { class: 'xm-row' },
      (() => { const c = h('input', { type: 'checkbox', 'aria-label': 'Done' }); c.checked = !!m.done; c.addEventListener('change', () => { m.done = c.checked; touch(); drawG(); }); return c; })(),
      inp(m.label, 'Milestone or phase', v => { m.label = v; touch(); drawG(); }), inp(m.date, '', v => { m.date = v; touch(); drawG(); }, 'date', { 'aria-label': 'Date / start' }),
      inp(m.to, '', v => { m.to = v; touch(); drawG(); }, 'date', { 'aria-label': 'End (optional, makes it a phase)', title: 'End date (optional — makes it a phase)' }),
      h('button', { class: 'xs-ib danger', type: 'button', title: 'Remove', onclick: () => { T.milestones.splice(i, 1); touch(); drawL(); drawG(); } }, '✕'))));
    drawG(); drawL();
    const preset = n => { T.milestones = (n === 'pdsa' ? ['Plan', 'Do', 'Study', 'Act'] : n === 'nof1' ? ['Baseline (A)', 'Intervention (B)', 'Washout', 'Intervention (A)', 'Review'] : ['Set-up', 'Data collection', 'Analysis', 'Write-up & review'])
      .map((label, i, arr) => { const s = new Date(T.start), e = new Date(T.end), step = (e - s) / arr.length; return { id: uid(), label, date: new Date(+s + step * i).toISOString().slice(0, 10), to: new Date(+s + step * (i + 1) - 864e5).toISOString().slice(0, 10), done: false }; }); touch(); drawL(); drawG(); };
    return h('div', {}, h('div', { class: 'card' }, h('h3', {}, '◷ Time frame'),
      h('div', { class: 'row', style: 'gap:12px;flex-wrap:wrap' }, h('label', { class: 'f' }, 'Start', inp(T.start, '', v => { T.start = v; touch(); drawG(); }, 'date')), h('label', { class: 'f' }, 'End', inp(T.end, '', v => { T.end = v; touch(); drawG(); }, 'date')),
        h('div', { class: 'f' }, h('span', {}, 'Quick plan'), h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => preset('std') }, '4 phases'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => preset('pdsa') }, 'PDSA'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => preset('nof1') }, 'N-of-1 A-B-A')))),
      g), h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Milestones & phases'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => { T.milestones.push({ id: uid(), label: '', date: today(), to: '', done: false }); touch(); drawL(); drawG(); } }, '+ Add')),
      h('p', { class: 'meta' }, 'A milestone has one date; give it an end date too and it becomes a phase bar.'), list));
  }

  // --- Notebook tab ---
  // Validation calls for this experiment (js/vroom.js): schedule one, see past records as proof and a clarity check.
  function validatePanel() {
    const list = h('div', { class: 'xv-list' }, h('div', { class: 'meta' }, 'Loading validation calls…'));
    const sched = () => { location.hash = '#vroom?xp=' + encodeURIComponent(x.id) + '&title=' + encodeURIComponent('Data validation: ' + (x.title || 'experiment')); };
    (async () => {
      try {
        const B = await import('./backend.js');
        if (!B.online() || !B.user()) { list.replaceChildren(h('p', { class: 'meta' }, 'Sign in to schedule validation calls and see their records.')); return; }
        const ms = (await B.api('/vmeets?xp=' + encodeURIComponent(x.id))).meetings || [];
        list.replaceChildren(...(ms.length ? ms.map(m => h('a', { class: 'xl-row', href: '#vroom/' + m.id }, h('div', { class: 'xl-row-main' }, h('b', {}, m.title),
          h('div', { class: 'meta' }, new Date(m.startsAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + ' · ' + (m.status === 'ended' ? 'record ready' : m.status) + ' · ' + (m.visibility === 'public' ? 'public' : 'private'))))) : [h('p', { class: 'meta' }, 'No validation calls for this experiment yet.')]));
      } catch (e) { list.replaceChildren(h('p', { class: 'meta' }, /not found|404/i.test(e.message) ? 'Validation calls need the latest Evidara server update.' : 'Could not load: ' + e.message)); }
    })();
    return h('div', { class: 'card xe-validate' }, h('h3', {}, 'Validation calls'),
      h('p', { class: 'meta' }, 'Show this experiment’s data live to your team, invited reviewers and Evidara admins: how it was collected, entered, tested and reported. Each check is marked verified, queried or failed, data files are fingerprinted on your device, and the call leaves a validation record you can attach here as proof.'),
      h('div', { class: 'row', style: 'gap:10px;margin:10px 0' }, h('button', { class: 'btn', type: 'button', onclick: sched }, 'Schedule a validation call'), h('a', { class: 'btn ghost', href: '#vroom' }, 'All validation calls')),
      list);
  }
  function notebookPanel() {
    const TAGS = [['observation', 'Observation'], ['decision', 'Decision'], ['problem', 'Problem'], ['idea', 'Idea'], ['data', 'Data']];
    let tag = 'observation';
    const t = ta('', 'What happened today? Talk or type — it is timestamped.', () => {}, { rows: 3 });
    const tagSel = sel(TAGS, tag, v => { tag = v; }, 'Entry type');
    const list = h('div', { class: 'xn-list' });
    const draw = () => list.replaceChildren(...(x.log.length ? x.log.map((e, i) => h('div', { class: 'xn-e t-' + e.tag }, h('div', { class: 'xn-h' }, h('span', { class: 'chip' }, TAGS.find(a => a[0] === e.tag)?.[1] || 'Note'), h('span', { class: 'meta' }, new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
      h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (!confirm('Delete this entry?')) return; x.log.splice(i, 1); touch(); draw(); } }, 'Delete')), ta(e.text, '', v => { e.text = v; touch(); }, { rows: 1 }))) : [h('div', { class: 'xl-empty' }, h('span', {}, '☰'), h('p', {}, 'Your lab notebook: dated entries as the experiment runs.'))]));
    draw();
    return h('div', {}, h('div', { class: 'card' }, h('h3', {}, 'Lab notebook'), h('div', { class: 'xn-new' }, t,
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, tagSel, micBtn(t, { small: false }), h('button', { class: 'btn small', type: 'button', onclick: () => { if (!t.value.trim()) return; x.log.unshift({ id: uid(), at: new Date().toISOString(), tag, text: t.value.trim() }); t.value = ''; touch(); draw(); } }, 'Add entry')))), list);
  }

  // --- Sources tab ---
  function sourcesPanel() {
    const list = h('div', { class: 'xr-list' });
    const draw = () => list.replaceChildren(...(x.refs.length ? x.refs.map((r, i) => {
      const doi = (String(r.value).match(/10\.\d{4,9}\/\S+/) || [])[0];
      const look = h('button', { class: 'linkbtn', type: 'button', hidden: !doi, onclick: async () => { look.textContent = 'Looking up…'; try { const j = await (await fetch('https://api.crossref.org/works/' + encodeURIComponent(doi))).json(); const m = j.message; r.title = `${(m.author || []).slice(0, 3).map(a => a.family).join(', ')}${(m.author || []).length > 3 ? ' et al.' : ''}. ${m.title?.[0] || ''}. ${m['container-title']?.[0] || ''}${m.issued?.['date-parts']?.[0]?.[0] ? ', ' + m.issued['date-parts'][0][0] : ''}.`; touch(); draw(); } catch { look.textContent = 'Not found'; } } }, 'Fill details from DOI');
      return h('div', { class: 'xr-item stance-' + (r.stance || 'context') },
        h('div', { class: 'xr-h' }, h('span', { class: 'xs-num' }, String(i + 1)), inp(r.value, 'DOI, PubMed ID, URL or full reference', v => { r.value = v; touch(); }, 'text', { class: 'grow' }), sel(STANCE, r.stance || 'context', v => { r.stance = v; touch(); draw(); }, 'Stance'),
          h('button', { class: 'xs-ib danger', type: 'button', title: 'Remove', onclick: () => { x.refs.splice(i, 1); touch(); draw(); } }, '✕')),
        inp(r.title, 'Title / citation', v => { r.title = v; touch(); }), h('div', { class: 'row', style: 'gap:10px' }, look, doi ? h('a', { class: 'linkbtn', href: 'https://doi.org/' + doi, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗') : null),
        ta(r.note, 'What it says, and how it bears on your experiment.', v => { r.note = v; touch(); }, { rows: 1 }));
    }) : [h('div', { class: 'xl-empty' }, h('span', {}, '❝'), h('p', {}, 'Link the studies, guidelines and data your idea stands on — and the ones that disagree.'))]));
    draw();
    return h('div', {}, h('div', { class: 'card soft' }, h('div', { class: 'rhead' }, h('h3', {}, '❝ Sources'), h('button', { class: 'btn small', type: 'button', onclick: () => { x.refs.push({ id: uid(), value: '', title: '', stance: 'supports', note: '' }); touch(); draw(); } }, '+ Add source')),
      h('p', { class: 'meta' }, 'Mark each as supporting, contradicting or context. Contradicting evidence makes an experiment stronger, not weaker.')), list);
  }

  // --- Review & publish tab ---
  function reviewPanel() {
    const rig = h('div', { class: 'xrg' }, ...RIGOR.map(([k, l]) => { const r = x.rigor[k] || (x.rigor[k] = { on: false, note: '' }); const c = h('input', { type: 'checkbox' }); c.checked = !!r.on; c.addEventListener('change', () => { r.on = c.checked; touch(); });
      return h('div', { class: 'xrg-row' }, h('label', { class: 'xrg-l' }, c, h('span', {}, l)), inp(r.note, 'How (optional)', v => { r.note = v; touch(); })); }));
    const critOut = h('div', {});
    const showCrit = r => critOut.replaceChildren(h('div', { class: 'card soft' }, h('div', { class: 'rhead' }, h('h3', {}, 'AI review'), h('span', { class: 'chip warn' }, 'AI · a second opinion, not a verdict')), md(r.answer), h('p', { class: 'meta' }, `${r.model} · ${new Date(r.at).toLocaleString()} · kept in this browser only, never published.`)));
    if (x.ai.critique) showCrit(x.ai.critique);
    const critBtn = h('button', { class: 'btn ghost', type: 'button', onclick: async () => { critBtn.disabled = true; critOut.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Evidara AI is reviewing your experiment…'));
      try { const r = await aiAsk(AIQ.critique, toText(x), x.title, p => { critOut.firstChild.lastChild.textContent = ` Preparing the on-device AI (first time only): ${Math.round(p * 100)}%`; }); x.ai.critique = r; touch(); showCrit(r); } catch (e) { critOut.replaceChildren(h('p', { class: 'warn' }, 'AI could not run: ' + e.message)); }
      critBtn.disabled = false; } }, x.ai.critique ? 'Review again with AI' : 'Get an AI review');
    const D = [['deid', 'Everything is de-identified: no names, dates of birth, ID numbers, faces or anything that could identify a patient.'], ['rights', 'I have the right to share every file, image, audio and video attached, and consent where people appear.'],
      ['exp', 'I understand this is published as an experiment — not peer reviewed — and readers are told so.']];
    const decl = h('div', { class: 'xdecl' }, ...D.map(([k, l]) => { const c = h('input', { type: 'checkbox' }); c.checked = !!x.decl[k]; c.addEventListener('change', () => { x.decl[k] = c.checked; touch(); }); return h('label', { class: 'xdecl-r' }, c, h('span', {}, l)); }));
    const status = h('div', { class: 'xsub-status' });
    const subBtn = h('button', { class: 'btn', type: 'button', onclick: () => submit(status, subBtn) }, x.submittedAt ? 'Send the updated version' : 'Submit for review');
    if (x.submittedAt) status.append(h('p', { class: 'meta' }, `Last submitted ${new Date(x.submittedAt).toLocaleString()}. Re-submitting replaces that version while it is in review.`));
    return h('div', {},
      h('div', { class: 'card' }, h('h3', {}, '✓ Rigor checklist'), h('p', { class: 'meta' }, 'Honest answers make the experiment more useful to readers. Ticked items show on the published page.'), rig),
      h('div', { class: 'card' }, h('h3', {}, 'Get feedback before you share'), h('p', { class: 'meta' }, 'An AI reviewer reads only what you wrote and points out gaps, bias and alternative explanations. It does not change your text.'), critBtn, critOut),
      h('div', { class: 'card xsub' }, h('h3', {}, 'Submit for review'),
        h('p', { class: 'meta' }, 'Verified members can submit. An Evidara admin screens it (scope and patient privacy); once approved it is published in Explore → Experiments with an Evidara experiment ID (EVD-EX-…), and other verified members can add a community review. Media files are uploaded when you submit.'),
        decl, h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, subBtn, h('button', { class: 'btn ghost', type: 'button', onclick: () => { tab = 'preview'; drawTabs(); render(); } }, 'Preview the public page')), status));
  }
  async function submit(status, btn) {
    const fi = fillIndex(x);
    const errs = [];
    if (!has(x.title, 10)) errs.push('a title of at least 10 characters'); if (!has(x.question, 12)) errs.push('the question');
    if (x.sections.filter(s => has(s.body, 40)).length < 2) errs.push('at least two written sections');
    if (!(x.decl.deid && x.decl.rights && x.decl.exp)) errs.push('all three declarations');
    if (errs.length) { status.replaceChildren(h('p', { class: 'warn' }, 'Before submitting, add: ' + errs.join(', ') + '.')); return; }
    const flags = PATIENT.filter(([re]) => re.test(toText(x))).map(([, w]) => w);
    if (flags.length) { status.replaceChildren(h('p', { class: 'warn' }, `This looks like it may contain ${flags.join(', ')}. Remove it and try again.`)); return; }
    const B = await import('./backend.js');
    if (!B.online()) { status.replaceChildren(h('p', { class: 'warn' }, 'Evidara accounts are not connected on this site, so experiments cannot be submitted from here.')); return; }
    if (!B.requireVerified('submit an experiment')) return;
    btn.disabled = true;
    const media = x.sections.flatMap(s => s.items.filter(it => it.blob && !it.url));
    try {
      let k = 0;
      for (const it of media) {
        k++; status.replaceChildren(h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ` Uploading ${k}/${media.length}: ${it.name}…`));
        const f = new File([it.blob], it.name || `${it.type}-${it.id}`, { type: it.mime || it.blob.type || 'application/octet-stream' });
        const r = await B.uploadSupp(f, p => { status.firstChild.lastChild.textContent = ` Uploading ${k}/${media.length}: ${it.name} · ${Math.round(p * 100)}%`; });
        it.url = r.url; await putXp(x);
      }
      status.replaceChildren(h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ' Sending…'));
      const me = B.user();
      const post = { id: x.id, track: 'experiment', type: (KINDS[x.kind] || KINDS.custom).name, title: x.title.trim(), keywords: x.tags, abstract: { summary: x.summary || x.question },
        authors: [{ name: me?.name || '', memberId: me?.profile?.member_id || '' }], experiment: { ...publicCopy(x), index: Math.round(fi.pct) } };
      const r = await B.api('/posts', { method: 'POST', body: { post, report: { index: Math.round(fi.pct), sections: x.sections.length, evidence: fi.items, tests: x.tests.length } } });
      x.submittedAt = new Date().toISOString(); x.postId = r.id; await putXp(x);
      status.replaceChildren(h('div', { class: 'xsub-ok' }, h('b', {}, '✓ Submitted for review'), h('p', { class: 'meta' }, 'An admin will screen it. You can keep editing here and send an updated version while it is in review. Status shows in the Lab and on Publish with us.')));
      btn.textContent = 'Send the updated version';
    } catch (e) { status.replaceChildren(h('p', { class: 'warn' }, 'Not submitted: ' + e.message)); }
    btn.disabled = false;
  }

  function buildPanel() {
    return h('div', { class: 'xb' }, frameCard(), ...x.sections.map(sectionCard),
      h('button', { class: 'xb-add', type: 'button', onclick: () => addSection() }, '+ Add a section'));
  }
  function render() {
    const y = scrollY;
    drawOutline();
    main.replaceChildren(tab === 'build' ? buildPanel() : tab === 'tests' ? testsPanel() : tab === 'time' ? timePanel() : tab === 'notebook' ? notebookPanel() : tab === 'sources' ? sourcesPanel() : tab === 'validate' ? validatePanel() : tab === 'review' ? reviewPanel() : renderXp(x, { local: true }));
    document.querySelector('.xlab')?.classList.toggle('previewing', tab === 'preview');
    refreshIndex();
    requestAnimationFrame(() => scrollTo(0, y));
  }
  drawTabs(); render();
  cloudB().then(B => { if (!B) syncState('off'); else if (!x.syncedAt || x.syncedAt !== x.savedAt) cloudPush(x, syncState); else syncState(x.sections.some(s => s.items.some(it => it.onDevice)) ? 'partial' : 'ok'); });
}

// ---------- serialising ----------
function publicCopy(x) {
  const strip = it => { const { blob, ...rest } = it; return rest; };
  return { kind: x.kind, question: x.question, hypothesis: x.hypothesis, summary: x.summary, tags: x.tags, time: x.time,
    sections: x.sections.map(s => ({ ...s, items: s.items.filter(it => !it.blob || it.url).map(strip) })),
    tests: x.tests.map(({ result, ...t }) => t), refs: x.refs, rigor: x.rigor, log: x.log };
}
async function exportJson(x) {
  const c = structuredClone({ ...x, sections: x.sections.map(s => ({ ...s, items: s.items.map(({ blob, ...r }) => r) })) });
  for (let i = 0; i < x.sections.length; i++) for (let j = 0; j < x.sections[i].items.length; j++) {
    const b = x.sections[i].items[j].blob; if (b) c.sections[i].items[j].data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
  }
  return { evidaraExperiment: 1, ...c };
}
async function importJson(f) {
  const j = JSON.parse(await f.text());
  if (!j.evidaraExperiment || !Array.isArray(j.sections)) throw new Error('not an Evidara experiment file');
  delete j.evidaraExperiment; j.id = uid(); delete j.submittedAt; delete j.postId; j.savedAt = new Date().toISOString();
  // Embedded files only: a shared file must not make this browser fetch some other address.
  for (const s of j.sections) for (const it of s.items || []) {
    if (it.data) { if (typeof it.data === 'string' && it.data.startsWith('data:')) { try { it.blob = await (await fetch(it.data)).blob(); } catch { it.onDevice = true; } } delete it.data; delete it.url; }
    else if (it.url && !(it.type === 'link' ? /^https?:\/\//i : /^https:/i).test(String(it.url))) delete it.url;
  }
  return j;
}
const slug = s => String(s || 'experiment').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'experiment';
export function toText(x) {
  const L = [`# ${x.title || 'Untitled experiment'}`, `Format: ${(KINDS[x.kind] || KINDS.custom).name}`, `Question: ${x.question || ''}`, `Hypothesis / aim: ${x.hypothesis || ''}`, x.summary ? `Summary: ${x.summary}` : ''];
  for (const s of x.sections || []) {
    L.push(`\n## ${s.title} [${s.status || 'draft'}${s.hl ? ', ' + s.hl : ''}]`, s.body || '');
    for (const [k, l] of WHY) if (s.why?.[k]) L.push(`${l}: ${s.why[k]}`);
    for (const it of s.items || []) {
      const data = it.type === 'table' && it.spec ? ' — ' + (it.spec.cats || []).map((c, i) => `${c}: ${(it.spec.series || []).map(se => `${se.name} ${se.values?.[i] ?? '–'}`).join(', ')}`).join('; ') : it.type === 'link' ? ' ' + (it.url || '') : it.type === 'note' ? ' ' + (it.text || '') : '';
      L.push(`Evidence (${it.type}, ${it.stance || 'context'}): ${it.caption || it.name || ''}${data}${it.note ? ' — why it matters: ' + it.note : ''}`);
    }
  }
  for (const t of x.tests || []) L.push(`\nTest ${t.name || ''} (${t.design}): prediction “${t.prediction || ''}”; ${t.aLabel}: ${t.a}; ${t.design !== 'one' ? `${t.bLabel}: ${t.b}` : `reference ${t.mu}`}${t.result?.lines ? '; result: ' + t.result.lines.map(([k, v]) => `${k} ${v}`).join('; ') : ''}${t.notes ? '; notes: ' + t.notes : ''}`);
  if ((x.refs || []).length) L.push('\nSources:', ...x.refs.map(r => `- (${r.stance}) ${r.title || r.value}${r.note ? ' — ' + r.note : ''}`));
  const rg = RIGOR.filter(([k]) => x.rigor?.[k]?.on).map(([, l]) => l); if (rg.length) L.push('\nRigor checklist ticked: ' + rg.join('; '));
  return L.filter(v => v !== '').join('\n');
}
function toMarkdown(x) { return toText(x) + `\n\n---\nExperimental · not peer reviewed · made with the Evidara Experiment Lab`; }
function parseGrid(text) {
  const rows = String(text).trim().split(/\r?\n/).map(r => r.split(r.includes('\t') ? '\t' : ',').map(c => c.trim().replace(/^"|"$/g, '')));
  if (rows.length < 2 || rows[0].length < 2) return null;
  const head = rows[0], body = rows.slice(1).filter(r => r.some(Boolean));
  return { title: '', cats: body.map(r => r[0]), series: head.slice(1).map((n, j) => ({ name: n || `Series ${j + 1}`, values: body.map(r => { const v = parseFloat(String(r[j + 1] || '').replace(/[^0-9.eE+-]/g, '')); return Number.isFinite(v) ? v : null; }) })) };
}
function linkPrev(el, u) {
  let url; try { url = new URL(u); } catch { el.replaceChildren(); return; }
  if (!/^https?:$/.test(url.protocol)) { el.replaceChildren(); return; }
  const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/);
  el.replaceChildren(yt ? h('div', { class: 'xe-yt' }, h('iframe', { src: `https://www.youtube-nocookie.com/embed/${yt[1]}`, title: 'Video', allow: 'encrypted-media; picture-in-picture', allowfullscreen: true, loading: 'lazy' }))
    : h('a', { class: 'xe-lk', href: url.href, target: '_blank', rel: 'noopener noreferrer' }, h('span', { class: 'xe-fav' }, url.hostname.replace(/^www\./, '').charAt(0).toUpperCase()), h('span', {}, h('b', {}, url.hostname.replace(/^www\./, '')), h('small', {}, url.pathname.length > 1 ? decodeURIComponent(url.pathname).slice(0, 80) : '')), h('span', { class: 'meta' }, '↗')));
}
function modal(title, body, onClose) {
  const close = () => { m.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'modal-card glass xmodal' }, h('div', { class: 'rhead' }, h('h3', {}, title), h('button', { class: 'xs-ib', type: 'button', 'aria-label': 'Close', onclick: close }, '✕')), body));
  document.body.append(m); document.addEventListener('keydown', esc);
  const rm = m.remove.bind(m); m.remove = () => { document.removeEventListener('keydown', esc); rm(); };
  return m;
}

// ---------- read-only page (preview in the editor, and the published page) ----------
export function renderXp(src, { local = false, post = null } = {}) {
  const x = src, k = KINDS[x.kind] || KINDS.custom, fi = fillIndex({ ...x, title: post?.title || x.title });
  const title = post?.title || x.title || 'Untitled experiment';
  const authors = post?.authors || [];
  const stIc = { draft: '○', testing: '◐', supported: '●', refuted: '⊘', revised: '↻' };
  const ev = it => {
    const src2 = local ? srcOf(it) : safeSrc(it.url);
    const c = it.type === 'table' ? (() => { const d = h('div', {}); import('./chartstudio.js').then(C => d.append(C.chartStudio(it.spec, { compact: true, note: local ? '' : 'You can change the chart type or numbers here to explore; nothing is saved.' }))); return d; })()
      : it.type === 'image' && src2 ? h('img', { class: 'xe-img', src: src2, alt: it.caption || '', loading: 'lazy' })
      : it.type === 'audio' && src2 ? h('audio', { controls: true, src: src2, preload: 'none' })
      : it.type === 'video' && src2 ? h('video', { controls: true, src: src2, preload: 'metadata', playsinline: true, class: 'xe-vid' })
      : it.type === 'doc' && src2 ? h('a', { class: 'xe-doc', href: src2, target: '_blank', rel: 'noopener noreferrer', download: it.name }, h('span', {}, icon('pdf', 18)), h('b', {}, it.name), h('span', { class: 'meta' }, kb(it.size)))
      : it.type === 'link' ? (() => { const d = h('div', {}); linkPrev(d, it.url); return d; })()
      : it.type === 'note' ? md(it.text) : h('p', { class: 'meta' }, it.onDevice ? `${it.name || 'File'} is kept on the device where it was added.` : 'File not available');
    return h('figure', { class: 'xv-ev stance-' + (it.stance || 'context') }, h('div', { class: 'xv-ev-h' }, h('span', { class: 'xe-type' }, (ETYPES.find(e => e[0] === it.type) || ETYPES[6])[2]), h('b', {}, it.caption || it.name || ''), h('span', { class: 'chip st-' + (it.stance || 'context') }, (STANCE.find(s => s[0] === it.stance) || STANCE[0])[1])),
      c, it.note ? h('figcaption', {}, h('span', { class: 'meta' }, 'Why it matters · '), it.note) : null);
  };
  const testsEl = (x.tests || []).length ? h('section', { class: 'xv-block', id: 'xv-tests' }, h('h2', {}, 'Σ Tests'), ...(x.tests || []).map((t, i) => {
    const out = h('div', { class: 'xt-out' }); runTest(t).then(r => { if (!r.ok) { out.textContent = r.error; return; } out.replaceChildren(r.verdict ? h('div', { class: 'xt-verdict ' + r.verdict.tone }, r.verdict.text) : '', h('table', { class: 'stattable' }, h('tbody', {}, ...r.lines.map(([a, b]) => h('tr', {}, h('th', {}, a), h('td', {}, b))))), (() => { const d = h('div', { class: 'xt-plot' }); d.innerHTML = stripSVG(r.groups || [], r.ref); return d; })()); });
    return h('div', { class: 'card xt-card' }, h('h3', {}, `T${i + 1} · ${t.name || 'Test'}`), t.prediction ? h('p', {}, h('b', {}, 'Prediction: '), t.prediction) : null, out, t.notes ? h('p', { class: 'meta' }, t.notes) : null);
  })) : null;
  const T = x.time || {};
  const timeEl = T.start && T.end ? h('section', { class: 'xv-block' }, h('h2', {}, '◷ Time frame'), h('p', { class: 'meta' }, `${fmtD(T.start)} → ${fmtD(T.end)}`),
    h('ol', { class: 'xv-tl' }, ...(T.milestones || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).map(m => h('li', { class: m.done ? 'done' : '' }, h('b', {}, m.label || 'Milestone'), h('span', { class: 'meta' }, fmtD(m.date) + (m.to ? ' → ' + fmtD(m.to) : '') + (m.done ? ' · done' : '')))))) : null;
  const rg = RIGOR.filter(([kk]) => x.rigor?.[kk]?.on);
  const listen = h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
    if (speechSynthesis.speaking) { speechSynthesis.cancel(); listen.textContent = '▶ Listen'; return; }
    const V = await import('./voice.js'); listen.textContent = '■ Stop';
    const text = [title, x.question && 'The question: ' + x.question, x.hypothesis && 'The prediction: ' + x.hypothesis, x.summary, ...(x.sections || []).map(s => `${s.title}. ${String(s.body || '').replace(/[=*_#`]/g, '')}`)].filter(Boolean).join('\n\n');
    const parts = V.chunks(V.speakable(text)); let i = 0; const next = () => { if (i >= parts.length) { listen.textContent = '▶ Listen'; return; } V.say(parts[i++], { onend: next }); }; next();
  } }, '▶ Listen');
  return h('article', { class: 'xv' },
    h('header', { class: 'xv-hero glass' },
      h('div', { class: 'xv-hero-c' },
        h('div', { class: 'xv-tags' }, h('span', { class: 'chip' }, k.name), h('span', { class: 'chip warn' }, 'Experimental · not peer reviewed'), post?.articleId ? h('span', { class: 'idbadge' }, post.articleId) : local ? h('span', { class: 'chip' }, 'Preview') : null),
        h('h1', {}, title),
        authors.length ? h('div', { class: 'achips' }, ...authors.map(a => h('a', { class: 'achip', href: a.memberId ? '#u/' + encodeURIComponent(a.memberId) : undefined }, h('span', { class: 'av' }, (a.name || '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase()), a.name, a.memberId ? h('span', { class: 'idbadge sm' }, a.memberId) : null))) : null,
        x.question ? h('div', { class: 'xv-q' }, h('span', {}, 'Question'), h('p', {}, x.question)) : null,
        x.hypothesis ? h('div', { class: 'xv-q alt' }, h('span', {}, x.kind === 'case' ? 'Learning aim' : 'Prediction'), h('p', {}, x.hypothesis)) : null,
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:12px' }, listen, (x.tags || []).length ? h('div', { class: 'chips' }, ...x.tags.map(t => h('span', { class: 'chip' }, '#' + t))) : null,
          post?.publishedAt ? h('span', { class: 'meta' }, 'Published ' + fmtD(post.publishedAt)) : null)),
      h('div', { class: 'xv-hero-idx' }, ring(post?.experiment?.index ?? fi.pct, 'Filling index', 'lg'), h('div', { class: 'xi-mini' }, ring(fi.reason, 'Reasoning', 'sm'), ring(fi.evidence, 'Evidence', 'sm')))),
    x.summary ? h('section', { class: 'xv-block xv-sum' }, h('h2', {}, 'In brief'), md(x.summary)) : null,
    h('nav', { class: 'xv-toc' }, ...(x.sections || []).map((s, i) => h('a', { href: '#', onclick: e => { e.preventDefault(); document.getElementById('xv-' + s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, h('span', {}, String(i + 1).padStart(2, '0')), s.title))),
    ...(x.sections || []).map((s, i) => h('section', { class: 'xv-sec' + (s.hl ? ' hl-' + s.hl : ''), id: 'xv-' + s.id },
      h('div', { class: 'xv-sec-h' }, h('span', { class: 'xs-num' }, String(i + 1).padStart(2, '0')), h('h2', {}, s.title), h('span', { class: 'chip st-' + s.status }, (stIc[s.status] || '○') + ' ' + (STATUS.find(a => a[0] === s.status)?.[1] || 'Draft')), s.hl ? h('span', { class: 'chip hlc-' + s.hl }, HL.find(a => a[0] === s.hl)?.[1]) : null),
      s.body ? md(s.body) : h('p', { class: 'meta' }, 'Not written yet.'),
      WHY.some(([kk]) => has(s.why?.[kk])) ? h('details', { class: 'xv-why' }, h('summary', {}, 'Reasoning & justification'), h('dl', {}, ...WHY.filter(([kk]) => has(s.why?.[kk])).flatMap(([kk, l]) => [h('dt', {}, l), h('dd', {}, md(s.why[kk]))]))) : null,
      (s.items || []).length ? h('div', { class: 'xv-evs' }, ...s.items.map(ev)) : null)),
    testsEl, timeEl,
    (x.refs || []).length ? h('section', { class: 'xv-block' }, h('h2', {}, '❝ Sources'), h('ol', { class: 'xv-refs' }, ...x.refs.map(r => { const doi = (String(r.value).match(/10\.\d{4,9}\/\S+/) || [])[0]; const href = doi ? 'https://doi.org/' + doi : /^https?:\/\//.test(r.value) ? r.value : null;
      return h('li', { class: 'stance-' + r.stance }, h('span', { class: 'chip st-' + r.stance }, (STANCE.find(s => s[0] === r.stance) || STANCE[0])[1]), ' ', href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, r.title || r.value) : (r.title || r.value), r.note ? h('div', { class: 'meta' }, r.note) : null); }))) : null,
    rg.length ? h('section', { class: 'xv-block' }, h('h2', {}, '✓ Rigor checklist'), h('ul', { class: 'xv-rig' }, ...RIGOR.map(([kk, l]) => h('li', { class: x.rigor?.[kk]?.on ? 'on' : '' }, h('span', {}, x.rigor?.[kk]?.on ? '✓' : '–'), l, x.rigor?.[kk]?.note ? h('small', { class: 'meta' }, ' — ' + x.rigor[kk].note) : null)))) : null,
    (x.log || []).length ? h('details', { class: 'xv-block xv-log' }, h('summary', {}, h('h2', {}, `Lab notebook (${x.log.length})`)), ...x.log.map(e => h('div', { class: 'xn-e t-' + e.tag }, h('span', { class: 'meta' }, new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + ' · ' + e.tag), md(e.text)))) : null,
    h('p', { class: 'meta xv-foot' }, 'An experiment shared on Evidara: an idea run with the evidence shown, not a peer-reviewed study. Read it as a signal, check the sources, and weigh the stated limitations.'),
    post?.id ? h('div', { class: 'xv-reviews' }) : null);
}
export async function xpPage([id]) {
  view.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Opening the experiment…'));
  const B = await import('./backend.js');
  let p = null;
  if (B.online() && id) { try { p = (await B.api('/posts/' + encodeURIComponent(id))).post; } catch { /* not found */ } }
  if (!p || !p.experiment) {
    const local = id ? await getXp(id).catch(() => null) : null;
    if (local) { view.replaceChildren(h('section', { class: 'section wide xlab-view' }, h('a', { class: 'xl-back', href: '#lab/' + id }, icon('back', 18), h('span', {}, 'Back to editing')), renderXp(local, { local: true }))); return; }
    view.replaceChildren(h('div', { class: 'empty' }, 'Experiment not found. ', h('a', { href: '#feed?tab=c-exp' }, 'See all experiments'))); return;
  }
  return renderPublic(view, p);
}
export async function renderPublic(el, p) {
  const page = renderXp(p.experiment || {}, { post: p });
  el.replaceChildren(h('section', { class: 'section wide xlab-view' }, h('a', { class: 'xl-back', href: '#feed?tab=c-exp', onclick: () => { const s = store.get('explore', {}); s.tab = 'c-exp'; store.set('explore', s); } }, icon('back', 18), h('span', {}, 'Experiments')),
    p.status && p.status !== 'published' ? h('div', { class: 'note warn' }, `Not published yet (${p.status}). Only you and Evidara editors can see this page.`) : null, page));
  const rv = page.querySelector('.xv-reviews');
  if (rv && p.status === 'published') { try { const R = await import('./greylit_reviews.js'); await R.mountGreylitReviews(rv, p); } catch { /* reviews optional */ } }
}

// ---------- Explore → Experiments ----------
let xpCache = null;
export async function loadExperiments(force = false) {
  if (xpCache && !force) return xpCache;
  const B = await import('./backend.js');
  if (!B.online()) return (xpCache = []);
  try { xpCache = (await B.api('/posts?track=experiment&limit=100')).posts || []; } catch { xpCache = []; }
  return xpCache;
}
export function xpCard(p) {
  const x = p.experiment || {}, k = KINDS[x.kind] || KINDS.custom, fi = fillIndex({ ...x, title: p.title });
  const ev = (x.sections || []).flatMap(s => s.items || []);
  const cnt = t => ev.filter(e => e.type === t).length;
  const img = ev.find(e => e.type === 'image' && e.url);
  return h('article', { class: 'pcard xcard' },
    h('a', { class: 'xcard-top', href: '#xp/' + encodeURIComponent(p.id) },
      img ? h('img', { src: img.url, alt: img.caption || '', loading: 'lazy' }) : h('div', { class: 'xcard-art' }, h('span', {}, k.ic)),
      h('div', { class: 'xcard-ring' }, ring(x.index ?? fi.pct, '', 'sm'))),
    h('div', { class: 'xcard-b' },
      h('div', { class: 'xv-tags' }, h('span', { class: 'chip' }, k.name), h('span', { class: 'chip warn' }, 'Experimental'), p.articleId ? h('span', { class: 'idbadge sm' }, p.articleId) : null),
      h('a', { class: 'ptitle', href: '#xp/' + encodeURIComponent(p.id) }, p.title),
      x.question ? h('p', { class: 'xcard-q' }, h('b', {}, 'Q · '), x.question.slice(0, 220)) : null,
      h('div', { class: 'xcard-stats' }, h('span', {}, `${(x.sections || []).length} sections`), cnt('table') ? h('span', {}, `${cnt('table')} table${cnt('table') > 1 ? 's' : ''}`) : null, cnt('image') ? h('span', {}, `${cnt('image')} image${cnt('image') > 1 ? 's' : ''}`) : null,
        cnt('audio') + cnt('video') ? h('span', {}, `${cnt('audio') + cnt('video')} recording${cnt('audio') + cnt('video') > 1 ? 's' : ''}`) : null, (x.tests || []).length ? h('span', {}, `${(x.tests || []).length} test${x.tests.length > 1 ? 's' : ''}`) : null, (x.refs || []).length ? h('span', {}, `${x.refs.length} reference${x.refs.length > 1 ? 's' : ''}`) : null),
      h('div', { class: 'achips' }, ...(p.authors || []).map(a => h('span', { class: 'achip' }, h('span', { class: 'av' }, (a.name || '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase()), a.name)),
        p.publishedAt ? h('span', { class: 'meta' }, fmtD(p.publishedAt)) : null)));
}
export async function exploreExperiments() {
  const posts = await loadExperiments();
  const lead = h('div', { class: 'xexp-lead' },
    h('div', {}, h('div', { class: 'kicker' }, 'Experiments'), h('h2', {}, 'Ideas run with the evidence shown'),
      h('p', { class: 'meta' }, 'Case reviews, guidelines tested in practice, N-of-1s, PDSA cycles and pilot ideas from verified members — each with its reasoning, data and time frame. Experimental and not peer reviewed: read them as signals and check the sources.')),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('a', { class: 'btn', href: '#lab' }, 'Start an experiment'), h('a', { class: 'btn ghost', href: '#lab' }, 'My Lab')));
  return { count: posts.length, nodes: [lead, ...(posts.length ? [h('div', { class: 'xcards' }, ...posts.map(xpCard))] : [h('div', { class: 'xl-empty big' }, h('span', {}, icon('flask', 26)), h('p', {}, 'No experiments published yet. Be the first: open the Lab, run your idea with the evidence, and submit it for review.'), h('a', { class: 'btn', href: '#lab' }, 'Open the Experiment Lab'))])] };
}
