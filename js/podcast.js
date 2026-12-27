// Podcast player: a persistent Spotify-style bar that keeps playing across pages.
// Episodes are built by audio.js from the paper's own sentences (NotebookLM-style formats).
// Speech comes from the device's built-in voices: free, offline, no limits beyond the daily counter.
import { h, toast, store, splitSentences } from './util.js';
import { icon } from './icons.js';
import { getFullText, abstractSections, keyOf } from './api.js';
import { reuse } from './verify.js';
import * as Audio from './audio.js';
import * as Lib from './library.js';
import { figCandidates } from './figures.js';
import { updateQuotaLine } from './core.js';
import { completed } from './learning.js';
import { studyDesign } from './verify.js';
import * as Voice from './voice.js';

const bar = document.getElementById('player');
const S = { queue: [], idx: -1, line: 0, playing: false, rate: store.get('rate', 1), volume: store.get('podVolume', 1), token: 0, showTranscript: false, showQueue: false, expanded: false, u: null, errors: 0 };
// Voices that failed on this device (e.g. an online voice with no connection) are skipped from then on.
const badVoices = new Set(store.get('badVoices', []));
const markBad = v => { if (!v) return; badVoices.add(v.name); store.set('badVoices', [...badVoices].slice(-20)); };
const RATES = [0.8, 1, 1.25, 1.5, 2];
const listeners = new Set();
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));
const emit = () => { render(); listeners.forEach(fn => { try { fn(S); } catch {} }); };
export const state = () => S;
export const refresh = () => emit();

// ---------- voices: the clearest natural female + male voices for the listener's region (js/voice.js) ----------
export const VOICE_PREFS = { both: 'Female + male hosts', female: 'Female voice only', male: 'Male voice only', device: 'Device default' };
export const voicePref = () => store.get('voicePref', 'both');
export function pickVoices() {
  const hs = Voice.hosts(badVoices);
  return { female: hs.A, male: hs.B, indian: hs.region === 'IN', sameVoice: hs.same, region: hs.region, natural: hs.natural };
}
function voicesAB() {
  const pref = voicePref(), v = pickVoices();
  if (pref === 'device') return [null, null, v];
  if (pref === 'female') return [v.female, v.female, v];
  if (pref === 'male') return [v.male, v.male, v];
  return [v.female, v.male, v];
}
const words = t => (t.match(/\S+/g) || []).length;
const lineSecs = l => (words(l.t) / 2.5) / S.rate; // ~150 words per minute at 1x
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const cur = () => S.queue[S.idx];

export async function buildEpisode(a, format = 'short', length = 'normal', parts = null) {
  format = Audio.fmtId(format);
  if (!reuse(a).derivatives) throw new Error('This paper\'s licence does not allow audio versions');
  let full = null;
  if (a.pmcid && a.hasFullText) { try { full = await getFullText(a.pmcid); } catch { /* abstract only */ } }
  const abs = abstractSections(a.abstractHtml);
  const absUse = abs.length ? abs : (full?.abstract || []);
  const script = Audio.buildScript(a, { format, length, abstract: absUse, full, parts });
  const fig = full?.figures?.find(f => f.href);
  // Talk to the podcast: the hosts pause and answer your question from this paper, then continue. Every answer is
  // drawn from the paper's own text (Evidara AI, grounded in the sources) and is labelled as such in the transcript.
  const joinText = [a.title, ...absUse.map(sx => `${sx.title}: ${sx.text}`), ...((full?.sections) || []).map(sx => `## ${sx.title}\n${sx.text}`)].join('\n\n').slice(0, 24000);
  return { key: keyOf(a), design: studyDesign(a), title: a.title, journal: a.journal, year: a.year, format, formatName: Audio.FORMATS[format].name,
    lines: script.lines, basis: script.basis, cover: fig ? figCandidates(a.pmcid, fig.href) : [],
    onJoin: joinText.length > 40 ? (q => joinAnswerPaper(a, joinText, q)) : null };
}

// Answer a listener's question about the paper, as host lines drawn from the paper (Evidara AI, grounded in the text).
async function joinAnswerPaper(a, text, q) {
  const { askAI } = await import('./api.js');
  const r = await askAI(q, [{ title: a.title, journal: a.journal, year: a.year, doi: a.doi, text }], 'standard', 'intermediate', { mode: 'study', engine: 'free' });
  const plain = String(r.answer || '').replace(/\[[^\]]*\]/g, '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();
  const sents = splitSentences(plain).filter(t => t && t.length > 3).slice(0, 6);
  if (!sents.length) throw new Error('The hosts could not answer that from this paper.');
  const lines = [{ who: 'B', t: q, joined: true, src: 'your question' }];
  sents.forEach(t => lines.push({ who: 'A', t, joined: true, src: 'from the paper · Evidara AI' }));
  return lines;
}

export async function enqueue(a, format = 'short', { playNow = false, length = 'normal', parts = null } = {}) {
  try {
    const ep = await buildEpisode(a, format, length, parts);
    if (parts) ep.format += ':' + parts.join(',');
    const existing = S.queue.findIndex(e => e.key === ep.key && e.format === ep.format);
    if (existing >= 0) { if (playNow) playAt(existing); else toast('Already in your queue'); return; }
    S.queue.push(ep);
    if (playNow || S.idx < 0) playAt(S.queue.length - 1); else { toast(`Queued: ${ep.formatName}`); emit(); }
  } catch (e) { toast(e.message); }
}

// Ready-made episode (e.g. from a Studio document).
export function enqueueEpisode(ep, playNow = true) {
  S.queue.push(ep);
  if (playNow || S.idx < 0) playAt(S.queue.length - 1); else emit();
}

export function playAt(i) {
  if (i < 0 || i >= S.queue.length) return;
  // Listening is free and unlimited for everyone.
  S.idx = i; S.line = 0; start();
}

function speak(token) {
  if (token !== S.token || !S.playing) return;
  const ep = cur();
  if (!ep) return;
  // An audio overview still being written: wait for the next chapter instead of ending.
  if (S.line >= ep.lines.length && ep.pending) { setTimeout(() => speak(token), 700); return; }
  if (S.line >= ep.lines.length) {
    completed({ kind: 'listen', key: ep.key, title: ep.title, design: ep.design, sentences: ep.lines.filter(l => l.src && !/^(Record|Publication type|Verification card|Check:|Funding|Conflicts|Document)/.test(l.src)).map(l => l.t), progress: 100 });
    if (S.idx + 1 < S.queue.length) { S.idx++; S.line = 0; emit(); speak(token); }
    else { S.playing = false; S.line = 0; emit(); }
    return;
  }
  const ln = ep.lines[S.line];
  // Lines removed by the source check are shown in the transcript but never spoken.
  if (ln.skip) { S.line++; S.part = 0; emit(); setTimeout(() => speak(token), 0); return; }
  const parts = Voice.chunks(Voice.speakable(ln.t), 200);
  if (!parts.length || !parts[0]) { S.line++; S.part = 0; emit(); setTimeout(() => speak(token), 0); return; }
  const part = Math.min(S.part || 0, parts.length - 1);
  const [va, vb, info] = voicesAB();
  const u = new SpeechSynthesisUtterance(parts[part]);
  const isB = ln.who === 'B';
  if (va || vb) u.voice = isB ? (vb || va) : (va || vb);
  if (u.voice) u.lang = u.voice.lang;
  // Natural delivery: a natural voice keeps its own pitch and pace (bending them is what sounds robotic).
  // Only when the device has a single voice are the two hosts told apart by a gentle pitch difference.
  u.rate = Math.max(0.5, S.rate * Number(store.get('voiceRate', 1)));
  const samePitch = info?.sameVoice && voicePref() === 'both';
  u.pitch = samePitch ? (isB ? 0.9 : 1.06) : 1;
  u.volume = Math.max(0, Math.min(1, S.volume));
  const lastPart = part >= parts.length - 1;
  const next = ep.lines.slice(S.line + 1).find(l => !l.skip);
  // Breathing room: a short beat between sentences, a longer one when the other host takes over.
  const pause = !lastPart ? 150 : !next ? 0 : next.who !== ln.who ? 420 : 240;
  let started = false, watch = null;
  const fail = msg => { S.playing = false; emit(); toast(msg); };
  u.onstart = () => { started = true; S.errors = 0; };
  u.onend = () => { if (token !== S.token) return; clearTimeout(watch); if (lastPart) { S.line++; S.part = 0; emit(); } else S.part = part + 1; setTimeout(() => speak(token), pause); };
  u.onerror = e => {
    if (token !== S.token || e.error === 'interrupted' || e.error === 'canceled') return;
    clearTimeout(watch);
    // A voice that cannot speak (an online voice without connection, a missing voice pack): drop it and retry the line.
    if (u.voice && ['synthesis-failed', 'synthesis-unavailable', 'voice-unavailable', 'network', 'language-unavailable'].includes(e.error)) markBad(u.voice);
    if (++S.errors >= 4) { fail('Your device could not play speech. Check the system volume, or install an English voice (Windows: Settings > Time & language > Speech).'); return; }
    setTimeout(() => speak(token), 150);
  };
  // Some browsers drop an utterance silently; if it has not started within 6 s, retry with another voice.
  watch = setTimeout(() => {
    if (token !== S.token || started || !S.playing) return;
    if (u.voice) markBad(u.voice);
    try { speechSynthesis.cancel(); } catch {}
    if (++S.errors >= 4) { fail('No speech came out. Install an English voice in your system settings, then try again.'); return; }
    setTimeout(() => speak(token), 120);
  }, 6000);
  S.u = u; // keep a reference: Chrome stops firing events for utterances that get garbage collected
  emit();
  try { if (speechSynthesis.paused) speechSynthesis.resume(); } catch {}
  speechSynthesis.speak(u);
}

// Chrome cuts online voices off after ~15 s of continuous speech; a periodic pause/resume keeps them going.
// Only Chrome's Google network voices have this limit; natural Edge/Safari voices are left alone (no hiccups).
setInterval(() => { try { if (S.playing && /^google/i.test(S.u?.voice?.name || '') && speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } } catch {} }, 12000);

async function voicesReady() {
  if (speechSynthesis.getVoices().length) return;
  await new Promise(r => { const t = setTimeout(r, 1500); speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); r(); }, { once: true }); });
}
async function start() {
  if (!('speechSynthesis' in window)) { toast('This browser has no speech voices. Try Chrome, Edge or Safari.'); return; }
  try { speechSynthesis.cancel(); } catch {}
  S.playing = true; S.errors = 0; const token = ++S.token; emit();
  await voicesReady();
  if (token !== S.token) return;
  if (!speechSynthesis.getVoices().length) toast('No speech voices found on this device yet; trying the default voice.');
  mediaSession();
  import('./stats.js').then(S => S.track('listen', cur()?.formatName || 'episode')).catch(() => {});
  setTimeout(() => speak(token), 80); // speaking straight after cancel() is silently dropped in Chrome
}
export function pause() { S.playing = false; S.token++; try { speechSynthesis.cancel(); } catch {} emit(); }
export function toggle() { if (!cur()) return; S.playing ? pause() : start(); }
export function seekLine(n) { const ep = cur(); if (!ep) return; S.line = Math.max(0, Math.min(ep.lines.length - 1, n)); S.part = 0; if (S.playing) start(); else emit(); }
// Interactive mode: insert lines right after the one playing (a listener's question and the hosts' answer).
export function insertAfterCurrent(lines) { const ep = cur(); if (!ep || !lines?.length) return; ep.lines.splice(S.line + 1, 0, ...lines); emit(); }
export function playFromNext() { const ep = cur(); if (!ep) return; S.line = Math.min(ep.lines.length - 1, S.line + 1); S.part = 0; start(); }
function skipSecs(d) {
  const ep = cur(); if (!ep) return;
  let acc = 0, i = S.line;
  if (d > 0) { while (i < ep.lines.length - 1 && acc < d) { acc += lineSecs(ep.lines[i]); i++; } }
  else { while (i > 0 && acc < -d) { i--; acc += lineSecs(ep.lines[i]); } }
  seekLine(i);
}
export function next() { if (S.idx + 1 < S.queue.length) { S.idx++; S.line = 0; S.playing ? start() : emit(); } }
export function prev() { if (S.line > 1) seekLine(0); else if (S.idx > 0) { S.idx--; S.line = 0; S.playing ? start() : emit(); } }
function cycleRate() { S.rate = RATES[(RATES.indexOf(S.rate) + 1) % RATES.length] || 1; store.set('rate', S.rate); if (S.playing) start(); else emit(); }
export function removeAt(i) { if (i === S.idx) { pause(); } S.queue.splice(i, 1); if (S.idx >= i) S.idx = Math.max(S.queue.length ? 0 : -1, S.idx - (i <= S.idx ? 1 : 0)); if (S.idx < 0 && S.queue.length) S.idx = 0; emit(); }

function mediaSession() {
  const ep = cur(); if (!ep || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: ep.title, artist: `${ep.formatName} · ${ep.journal}`, album: 'Evidara podcast' });
    navigator.mediaSession.setActionHandler('play', () => start());
    navigator.mediaSession.setActionHandler('pause', () => pause());
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
    navigator.mediaSession.setActionHandler('previoustrack', () => prev());
    navigator.mediaSession.setActionHandler('seekforward', () => skipSecs(15));
    navigator.mediaSession.setActionHandler('seekbackward', () => skipSecs(-15));
  } catch {}
}

export function coverEl(ep, cls = 'cover') {
  const box = h('div', { class: cls });
  if (ep?.cover?.length) {
    let i = 0;
    const img = h('img', { src: ep.cover[0], alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => { i++; if (i < ep.cover.length) img.src = ep.cover[i]; else img.remove(); });
    box.append(img);
  }
  box.append(h('span', { class: 'cover-tag' }, ep?.formatName || ''));
  return box;
}

function btn(name, label, onclick, extra = '') {
  return h('button', { class: 'pbtn ' + extra, type: 'button', 'aria-label': label, title: label, onclick }, icon(name, 20));
}

// Customised analysis for the study you're listening to: the full workbench (variable explorer, pivot, charts,
// distributions, pooled meta, talk) built from the episode's own sentences, in a modal so playback continues.
async function openEpisodeAnalysis(ep) {
  const text = (ep.lines || []).filter(l => l.t && !l.skip).map(l => l.t).join(' ');
  const pseudo = { id: ep.key, title: ep.title, abstract: text, journal: ep.journal || '', year: ep.year || '', doi: null, design: ep.design || '', source: 'Europe PMC' };
  const close = () => { m.classList.add('out'); setTimeout(() => m.remove(), 250); };
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Customised analysis', onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'modal-card glass analysis-modal' },
      h('div', { class: 'rhead' }, h('h2', {}, 'Customised analysis'), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: close }, icon('close', 18))),
      h('p', { class: 'meta' }, 'Built from this episode’s own sentences (the paper’s text). Variable explorer, charts, distributions and a talk-to-the-analysis — nothing invented.'),
      h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Building the workbench…')));
  document.body.append(m);
  try {
    const { combinedLab } = await import('./statlab.js');
    const card = m.querySelector('.modal-card');
    card.lastChild.replaceWith(combinedLab([pseudo]));
    if (ep.key) card.append(h('div', { class: 'row', style: 'margin-top:10px' }, h('a', { class: 'btn small', href: ep.href || `#paper/${encodeURIComponent(ep.key)}/analysis`, onclick: close }, 'Open the full study analysis')));
  } catch (e) { m.querySelector('.modal-card').lastChild.replaceWith(h('div', { class: 'warn' }, 'Could not build the analysis: ' + e.message)); }
}

// Interactive mode: the listener asks a question; the hosts answer it from the sources, then carry on.
function joinBox(ep) {
  const q = h('textarea', { rows: 2, maxlength: 400, placeholder: 'Type your question for the hosts…', 'aria-label': 'Your question to the hosts' });
  const status = h('span', { class: 'meta joinstatus' });
  const go = async () => {
    const text = q.value.trim(); if (text.length < 4) { q.focus(); return; }
    pause(); status.replaceChildren(h('span', { class: 'spinner' }), ' The hosts are looking it up in your sources…');
    try {
      const lines = await ep.onJoin(text, S.line);
      insertAfterCurrent([{ who: 'L', t: text, joined: true, skip: 'your question (shown, not spoken)' }, ...lines.map(l => ({ ...l, joined: true }))]);
      q.value = ''; status.textContent = ''; S.joinOpen = false; playFromNext();
    } catch (e) { status.textContent = e.message; }
  };
  q.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } });
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = SR ? h('button', { class: 'btn small ghost join-mic', type: 'button', title: 'Speak your question', 'aria-label': 'Speak your question', onclick: () => {
    try {
      const r = new SR(); r.lang = Voice.hosts().A?.lang || 'en-US'; r.interimResults = false;
      r.onresult = e => { q.value = e.results[0][0].transcript; go(); };
      r.onerror = () => { status.textContent = ''; toast('Could not hear you. Type the question instead.'); };
      pause(); r.start(); status.textContent = 'Listening…';
    } catch { toast('Voice input is not available in this browser.'); }
  } }, icon('mic', 18)) : null;
  const box = h('div', { class: 'joinbox' + (S.joinOpen ? ' open' : '') }, h('b', {}, 'Join the conversation'),
    h('div', { class: 'meta' }, 'Pause and ask. The hosts answer from your sources, then continue where they left off.'),
    q,
    h('div', { class: 'joinrow' }, mic, h('button', { class: 'btn small join-ask', type: 'button', onclick: go }, 'Ask')),
    status);
  if (S.joinOpen) setTimeout(() => q.focus(), 50);
  return box;
}

// Voice settings: region (auto-detected), the two hosts, pace, with a sample of each voice.
export async function voiceSheet() {
  await Voice.ready();
  document.querySelector('.voicesheet')?.remove();
  const det = Voice.detectRegion();
  const regSel = h('select', { 'aria-label': 'Region' }, h('option', { value: 'auto' }, `Automatic (${Voice.REGIONS[det] || det})`), ...Object.entries(Voice.REGIONS).map(([k, n]) => h('option', { value: k }, n)));
  regSel.value = store.get('voiceRegion', 'auto');
  const selA = h('select', { 'aria-label': 'Host A voice' }), selB = h('select', { 'aria-label': 'Host B voice' });
  const rate = h('input', { type: 'range', min: 0.85, max: 1.15, step: 0.05, value: store.get('voiceRate', 1), 'aria-label': 'Speaking pace' });
  const info = h('p', { class: 'meta' });
  const label = x => `${x.v.name.replace(/^Microsoft\s+/, '').replace(/\s*-\s*English.*$/, '')} · ${x.v.lang}${x.g === 'F' ? ' · female' : x.g === 'M' ? ' · male' : ''}${x.q >= 60 ? ' · natural' : ''}`;
  const fill = () => {
    const list = Voice.ranked();
    selA.replaceChildren(h('option', { value: '' }, 'Best female voice for the region'), ...list.map(x => h('option', { value: x.v.name }, label(x))));
    selB.replaceChildren(h('option', { value: '' }, 'Best male voice for the region'), ...list.map(x => h('option', { value: x.v.name }, label(x))));
    selA.value = store.get('voiceA', ''); selB.value = store.get('voiceB', '');
    const hs = Voice.hosts(badVoices);
    info.textContent = `Now: Host A ${hs.A ? hs.A.name : 'device default'} · Host B ${hs.B ? hs.B.name : 'device default'}. ` + (hs.natural
      ? 'Natural (neural) voices are in use.'
      : 'This device has no natural voices. Microsoft Edge has the most natural free voices on Windows and Android (named "Online (Natural)"); on iPhone or Mac, download an Enhanced or Premium voice in Settings > Accessibility > Spoken Content.');
  };
  fill();
  let stopSample = null;
  const sample = who => { stopSample?.(); stopSample = Voice.say(who === 'A' ? 'Hi, and welcome in. Today we are going through this research together, one paragraph at a time.' : 'And I will ask the questions you are probably already thinking. So, where do we start?', { who }); };
  regSel.onchange = () => { store.set('voiceRegion', regSel.value); fill(); };
  selA.onchange = () => { store.set('voiceA', selA.value); fill(); };
  selB.onchange = () => { store.set('voiceB', selB.value); fill(); };
  rate.oninput = () => store.set('voiceRate', Number(rate.value));
  const close = () => { stopSample?.(); sheet.remove(); if (S.playing) start(); else render(); };
  const sheet = h('div', { class: 'modal voicesheet', role: 'dialog', 'aria-label': 'Voices', onclick: e => { if (e.target === sheet) close(); } },
    h('div', { class: 'modal-card' },
      h('div', { class: 'rhead' }, h('h3', {}, 'Voices'), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: close }, icon('close', 18))),
      h('p', { class: 'meta' }, 'By default Evidara picks the clearest natural voices on your device for your region: a female host and a male host. Natural voices keep their own pitch and pace, so they sound like people talking.'),
      h('label', { class: 'field' }, h('span', {}, 'Region'), regSel),
      h('div', { class: 'field' }, h('span', {}, 'Host A (leads the conversation)'), h('div', { class: 'row' }, selA, h('button', { class: 'btn small ghost', type: 'button', onclick: () => sample('A') }, '▶ Sample'))),
      h('div', { class: 'field' }, h('span', {}, 'Host B (asks the questions)'), h('div', { class: 'row' }, selB, h('button', { class: 'btn small ghost', type: 'button', onclick: () => sample('B') }, '▶ Sample'))),
      h('label', { class: 'field' }, h('span', {}, 'Speaking pace'), rate),
      info,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: close }, 'Done'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { store.set('voiceRegion', 'auto'); store.set('voiceA', ''); store.set('voiceB', ''); store.set('voiceRate', 1); regSel.value = 'auto'; rate.value = 1; fill(); } }, 'Reset to defaults'))));
  document.body.append(sheet);
}

function render() {
  const ep = cur();
  if (!ep) { bar.hidden = true; document.body.classList.remove('has-player'); return; }
  bar.hidden = false; document.body.classList.add('has-player');
  const total = ep.lines.reduce((s, l) => s + (l.skip ? 0 : lineSecs(l)), 0);
  const done = ep.lines.slice(0, S.line).reduce((s, l) => s + (l.skip ? 0 : lineSecs(l)), 0);
  const href = ep.href || `#paper/${encodeURIComponent(ep.key)}`;
  const names = ep.hosts || { A: 'Host A', B: 'Host B' };
  const prog = h('div', { class: 'prog', role: 'slider', 'aria-label': 'Seek', 'aria-valuemin': 0, 'aria-valuemax': ep.lines.length, 'aria-valuenow': S.line, tabindex: 0,
    onclick: e => { const r = e.currentTarget.getBoundingClientRect(); seekLine(Math.floor(((e.clientX - r.left) / r.width) * ep.lines.length)); },
    onkeydown: e => { if (e.key === 'ArrowRight') skipSecs(15); if (e.key === 'ArrowLeft') skipSecs(-15); } },
    h('div', { class: 'prog-fill', style: `width:${(S.line / Math.max(1, ep.lines.length)) * 100}%` }));
  const panel = S.showQueue ? h('div', { class: 'pl-panel' }, h('div', { class: 'pl-panel-head' }, h('b', {}, 'Queue')),
      ...S.queue.map((e, i) => h('div', { class: 'qrow' + (i === S.idx ? ' on' : '') }, coverEl(e, 'cover xs'),
        h('button', { class: 'qtitle', type: 'button', onclick: () => playAt(i) }, h('b', {}, e.formatName), ' ', e.title),
        btn('close', 'Remove from queue', () => removeAt(i))))) : null;
  const vol = h('input', { type: 'range', class: 'pl-vol', min: 0, max: 1, step: 0.05, value: S.volume, 'aria-label': 'Volume', title: 'Volume',
    onchange: e => { S.volume = +e.target.value; store.set('podVolume', S.volume); if (S.playing) start(); else render(); } });
  const volBox = h('div', { class: 'pl-volbox' }, h('button', { class: 'pbtn', type: 'button', 'aria-label': S.volume ? 'Mute' : 'Unmute', title: 'Mute / unmute',
    onclick: () => { S.volume = S.volume ? 0 : 1; store.set('podVolume', S.volume); if (S.playing) start(); else render(); } }, icon(S.volume ? 'volume' : 'mute', 20)), vol);
  const big = S.expanded ? h('div', { class: 'pl-expanded' },
    h('div', { class: 'pl-x-head' }, h('b', {}, 'Now playing'), h('button', { class: 'pbtn', type: 'button', 'aria-label': 'Collapse player', title: 'Collapse', onclick: () => { S.expanded = false; render(); } }, icon('close', 20))),
    h('div', { class: 'pl-x-body' },
      h('div', { class: 'pl-x-side' }, coverEl(ep, 'cover lg'), h('h3', {}, ep.title), h('div', { class: 'meta' }, `${ep.formatName} · ${ep.journal || ''} ${ep.year || ''}`),
        ep.key ? h('a', { class: 'btn small', href, onclick: () => { S.expanded = false; render(); } }, ep.href ? 'Open the notebook' : 'Open the study') : null,
        ep.key ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => openEpisodeAnalysis(ep) }, 'Analyse this study') : null,
        ep.onJoin ? joinBox(ep) : null,
        h('p', { class: 'meta' }, ep.note || `Script basis: ${ep.basis || 'article'}. Content lines are the paper's own sentences; tap a line to jump to it.`)),
      h('ol', { class: 'pl-x-lines' }, ...ep.lines.map((l, i) => h('li', { class: (i === S.line ? 'on ' : '') + (l.who === 'B' ? 'b' : 'a') + (l.skip ? ' skip' : '') + (l.joined ? ' joined' : '') + (l.chapter ? ' chapstart' : ''), onclick: () => seekLine(i), title: l.skip ? `Not spoken: ${l.skip}` : '' },
        l.chapter ? h('span', { class: 'chap' }, l.chapter) : null,
        h('span', { class: 'who' }, l.who === 'L' ? 'You' : (l.who === 'B' ? names.B : names.A)), ' ', l.t, l.src ? h('span', { class: 'src' }, ` · ${l.src}`) : null, l.skip ? h('span', { class: 'src warn' }, ` · ${l.skip}`) : null))))) : null;
  bar.classList.toggle('expanded', S.expanded);
  bar.replaceChildren(
    big || '',
    panel || '',
    h('div', { class: 'pl-main' },
      h('a', { class: 'pl-info', href }, coverEl(ep, 'cover sm'),
        h('div', { class: 'pl-text' }, h('div', { class: 'pl-title' }, ep.title), h('div', { class: 'pl-sub' }, `${ep.formatName} · ${ep.journal} ${ep.year}`))),
      h('div', { class: 'pl-center' },
        h('div', { class: 'pl-controls' },
          btn('prev', 'Previous', prev), btn('back15', 'Back 15 seconds', () => skipSecs(-15)),
          h('button', { class: 'pbtn big', type: 'button', 'aria-label': S.playing ? 'Pause' : 'Play', onclick: toggle }, icon(S.playing ? 'pause' : 'play', 22)),
          btn('fwd15', 'Forward 15 seconds', () => skipSecs(15)), btn('next', 'Next', next)),
        h('div', { class: 'pl-time' }, h('span', {}, fmt(done)), prog, h('span', {}, fmt(total)))),
      h('div', { class: 'pl-right' },
        h('button', { class: 'pbtn rate', type: 'button', 'aria-label': 'Playback speed', onclick: cycleRate }, `${S.rate}×`),
        ep.onJoin ? h('button', { class: 'pbtn rate joinbtn', type: 'button', title: 'Join the conversation: ask the hosts a question', 'aria-label': 'Join the conversation', onclick: () => { S.expanded = true; S.joinOpen = true; render(); } }, 'Join') : null,
        h('button', { class: 'pbtn rate vbtn', type: 'button', title: 'Voices', 'aria-label': 'Voice settings', onclick: () => voiceSheet() }, 'Voice'),
        volBox,
        btn('queue', 'Queue', () => { S.showQueue = !S.showQueue; render(); }, S.showQueue ? 'on' : ''),
        btn('expand', S.expanded ? 'Collapse player' : 'Expand player', () => { S.expanded = !S.expanded; render(); }, S.expanded ? 'on' : ''),
        btn('close', 'Close player', () => { pause(); S.queue = []; S.idx = -1; emit(); }))));
}

window.addEventListener('beforeunload', () => { try { speechSynthesis.cancel(); } catch {} });
try { speechSynthesis.onvoiceschanged = () => {}; speechSynthesis.getVoices(); } catch {}
