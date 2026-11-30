// Podcast player: a persistent Spotify-style bar that keeps playing across pages.
// Episodes are built by audio.js from the paper's own sentences (NotebookLM-style formats).
// Speech comes from the device's built-in voices: free, offline, no limits beyond the daily counter.
import { h, toast, store } from './util.js';
import { icon } from './icons.js';
import { getFullText, abstractSections, keyOf } from './api.js';
import { reuse } from './verify.js';
import * as Audio from './audio.js';
import * as Lib from './library.js';
import { figCandidates } from './figures.js';
import { updateQuotaLine } from './core.js';
import { completed } from './learning.js';
import { studyDesign } from './verify.js';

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

// ---------- voices: Indian English first, female + male hosts ----------
// Uses the device's built-in voices (instant, free, offline). Windows: Heera / Neerja / Ravi / Prabhat (en-IN);
// Android / Chrome: "English (India)". Falls back to the best English voice when no Indian voice is installed.
const FEMALE = /heera|neerja|swara|kalpana|veena|isha|aditi|raveena|priya|female|woman|zira|aria|jenny|samantha|google.*(uk english female|us english)/i;
const MALE = /ravi|prabhat|hemant|madhur|kunal|male|man\b|david|guy|ryan|george|google uk english male/i;
export const VOICE_PREFS = { both: 'Indian · female + male', female: 'Indian · female', male: 'Indian · male', device: 'Device default' };
export const voicePref = () => store.get('voicePref', 'both');
export function pickVoices() {
  let vs = []; try { vs = speechSynthesis.getVoices().filter(v => !badVoices.has(v.name)); } catch {}
  const en = vs.filter(v => /^en/i.test(v.lang));
  const india = en.filter(v => /en[-_]IN/i.test(v.lang) || /india/i.test(v.name));
  const pool = india.length ? india : en;
  const natural = v => (/natural|neural|online/i.test(v.name) ? 2 : 0) + (v.localService ? 0 : 1); // prefer the smoother neural voices
  const sorted = [...pool].sort((x, y) => natural(y) - natural(x));
  const fem = sorted.find(v => FEMALE.test(v.name)), mal = sorted.find(v => MALE.test(v.name));
  const any = sorted[0] || en[0] || vs[0] || null;
  return { female: fem || any, male: mal || sorted.find(v => v !== (fem || any)) || any, indian: india.length > 0, sameVoice: !(fem && mal) };
}
function voicesAB() {
  const pref = voicePref(), v = pickVoices();
  if (pref === 'device') return [null, null, v];
  if (pref === 'female') return [v.female, v.female, v];
  if (pref === 'male') return [v.male, v.male, v];
  return [v.female, v.male, v];
}
const words = t => (t.match(/\S+/g) || []).length;
const lineSecs = l => (words(l.t) / 2.6) / S.rate; // ~156 words per minute at 1x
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
  return { key: keyOf(a), design: studyDesign(a), title: a.title, journal: a.journal, year: a.year, format, formatName: Audio.FORMATS[format].name,
    lines: script.lines, basis: script.basis, cover: fig ? figCandidates(a.pmcid, fig.href) : [] };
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
  if (S.line >= ep.lines.length) {
    completed({ kind: 'listen', key: ep.key, title: ep.title, design: ep.design, sentences: ep.lines.filter(l => l.src && !/^(Record|Publication type|Verification card|Check:|Funding|Conflicts|Document)/.test(l.src)).map(l => l.t), progress: 100 });
    if (S.idx + 1 < S.queue.length) { S.idx++; S.line = 0; emit(); speak(token); }
    else { S.playing = false; S.line = 0; emit(); }
    return;
  }
  const ln = ep.lines[S.line];
  const [va, vb, info] = voicesAB();
  const u = new SpeechSynthesisUtterance(ln.t);
  const isB = ln.who === 'B';
  if (va || vb) u.voice = isB ? (vb || va) : (va || vb);
  if (u.voice) u.lang = u.voice.lang;
  // Humanised delivery: a warmer, slightly slower pace; findings and conclusions land a touch slower;
  // a tiny natural variation line to line; if only one voice exists, pitch separates the two hosts.
  const key = /result|finding|conclusion|limitation/i.test(ln.src || '');
  const vary = ((S.line * 37) % 7 - 3) / 100;
  u.rate = Math.max(0.5, S.rate * (key ? 0.9 : 0.96) * (1 + vary / 2));
  const samePitch = info?.sameVoice && voicePref() === 'both';
  u.pitch = Math.max(0.6, Math.min(1.4, (isB ? (samePitch ? 0.86 : 0.98) : (samePitch ? 1.12 : 1.04)) + vary));
  u.volume = Math.max(0, Math.min(1, S.volume));
  const next = ep.lines[S.line + 1];
  const pause = !next ? 0 : next.who !== ln.who ? 520 : /[.?!]$/.test(ln.t) ? 260 : 120;
  let started = false, watch = null;
  const fail = msg => { S.playing = false; emit(); toast(msg); };
  u.onstart = () => { started = true; S.errors = 0; };
  u.onend = () => { if (token !== S.token) return; clearTimeout(watch); S.line++; emit(); setTimeout(() => speak(token), pause); };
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
setInterval(() => { try { if (S.playing && speechSynthesis.speaking && !speechSynthesis.paused) { speechSynthesis.pause(); speechSynthesis.resume(); } } catch {} }, 12000);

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
export function seekLine(n) { const ep = cur(); if (!ep) return; S.line = Math.max(0, Math.min(ep.lines.length - 1, n)); if (S.playing) start(); else emit(); }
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

function render() {
  const ep = cur();
  if (!ep) { bar.hidden = true; document.body.classList.remove('has-player'); return; }
  bar.hidden = false; document.body.classList.add('has-player');
  const total = ep.lines.reduce((s, l) => s + lineSecs(l), 0);
  const done = ep.lines.slice(0, S.line).reduce((s, l) => s + lineSecs(l), 0);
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
        ep.key ? h('a', { class: 'btn small', href: `#paper/${encodeURIComponent(ep.key)}`, onclick: () => { S.expanded = false; render(); } }, 'Open the study') : null,
        h('p', { class: 'meta' }, `Script basis: ${ep.basis || 'article'}. Content lines are the paper's own sentences; tap a line to jump to it.`)),
      h('ol', { class: 'pl-x-lines' }, ...ep.lines.map((l, i) => h('li', { class: (i === S.line ? 'on ' : '') + (l.who === 'B' ? 'b' : 'a'), onclick: () => seekLine(i) },
        h('span', { class: 'who' }, l.who === 'B' ? 'Host B' : 'Host A'), ' ', l.t, l.src ? h('span', { class: 'src' }, ` · ${l.src}`) : null))))) : null;
  bar.classList.toggle('expanded', S.expanded);
  bar.replaceChildren(
    big || '',
    panel || '',
    h('div', { class: 'pl-main' },
      h('a', { class: 'pl-info', href: `#paper/${encodeURIComponent(ep.key)}` }, coverEl(ep, 'cover sm'),
        h('div', { class: 'pl-text' }, h('div', { class: 'pl-title' }, ep.title), h('div', { class: 'pl-sub' }, `${ep.formatName} · ${ep.journal} ${ep.year}`))),
      h('div', { class: 'pl-center' },
        h('div', { class: 'pl-controls' },
          btn('prev', 'Previous', prev), btn('back15', 'Back 15 seconds', () => skipSecs(-15)),
          h('button', { class: 'pbtn big', type: 'button', 'aria-label': S.playing ? 'Pause' : 'Play', onclick: toggle }, icon(S.playing ? 'pause' : 'play', 22)),
          btn('fwd15', 'Forward 15 seconds', () => skipSecs(15)), btn('next', 'Next', next)),
        h('div', { class: 'pl-time' }, h('span', {}, fmt(done)), prog, h('span', {}, fmt(total)))),
      h('div', { class: 'pl-right' },
        h('button', { class: 'pbtn rate', type: 'button', 'aria-label': 'Playback speed', onclick: cycleRate }, `${S.rate}×`),
        h('button', { class: 'pbtn rate vbtn', type: 'button', title: 'Voice', 'aria-label': 'Voice', onclick: () => { const ks = Object.keys(VOICE_PREFS); const nx = ks[(ks.indexOf(voicePref()) + 1) % ks.length]; store.set('voicePref', nx); toast(`Voice: ${VOICE_PREFS[nx]}${pickVoices().indian || nx === 'device' ? '' : ' (no Indian voice on this device; using the closest English voice)'}`); if (S.playing) start(); else render(); } }, voicePref() === 'device' ? '🔊' : voicePref() === 'female' ? '🇮🇳 F' : voicePref() === 'male' ? '🇮🇳 M' : '🇮🇳 F+M'),
        volBox,
        btn('queue', 'Queue', () => { S.showQueue = !S.showQueue; render(); }, S.showQueue ? 'on' : ''),
        btn('expand', S.expanded ? 'Collapse player' : 'Expand player', () => { S.expanded = !S.expanded; render(); }, S.expanded ? 'on' : ''),
        btn('close', 'Close player', () => { pause(); S.queue = []; S.idx = -1; emit(); }))));
}

window.addEventListener('beforeunload', () => { try { speechSynthesis.cancel(); } catch {} });
try { speechSynthesis.onvoiceschanged = () => {}; speechSynthesis.getVoices(); } catch {}
