// Video player for paper/document videos. Slides are animated live (no pre-render), with:
// play/pause, previous/next, scrub, time, speed, narration (built-in voices) on/off, captions on/off,
// 16:9 / 9:16, fullscreen, keyboard control and WebM download.
import { h, toast, store } from './util.js';
import { icon } from './icons.js';
import * as Vid from './video.js';
import * as Lib from './library.js';
import { updateQuotaLine, bloomSVG } from './core.js';
import { pickVoices, voicePref } from './podcast.js';
import * as Voice from './voice.js';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

// slides: [{ k, t, s, img: [candidate urls] | null, say,
//   optional: bg (artwork, Ken Burns), inset (document page as a floating card), num ('03 / 24'), chips [concepts],
//   stats [[value, label]], points [lines revealed one by one], alt (mirror layout) }]
const wordsIn = x => String(x || '').split(/\s+/).filter(Boolean).length;
// Each scene stays up as long as its text needs to be read (no flat 5 s for a long quote).
export const sceneMs = s => s.lines?.length ? Math.max(6000, wordsIn(s.lines.filter(l => !l.skip).map(l => l.t).join(' ')) * 400) : Math.max(4200, Math.min(11000, 2400 + wordsIn(s.t) * 210 + wordsIn((s.points || []).join(' ')) * 170 + (s.chips?.length || 0) * 120));
export function videoPlayer({ title, slides, aspect = '16:9', baseMs = 5000, downloadName = 'evidara-video.webm', onComplete = null }) {
  let idx = 0, playing = false, timer = null, speed = 1, narr = 'speechSynthesis' in window, caps = true, startedAt = 0, elapsedBefore = 0, ratio = aspect;
  const stage = h('div', { class: 'vp-stage' });
  const capBar = h('div', { class: 'vp-cap' });
  const segs = h('div', { class: 'vp-segs', role: 'slider', 'aria-label': 'Seek', tabindex: 0 });
  const timeEl = h('span', { class: 'vp-time' });
  const playB = h('button', { class: 'vp-btn big', type: 'button', 'aria-label': 'Play' }, icon('play', 22));
  const root = h('div', { class: `vp ratio-${ratio.replace(':', 'x')}`, tabindex: 0, 'aria-label': `Video: ${title}` });
  const timed = slides.some(x => x.bg || x.chips || x.points || x.stats || x.lines);
  const dur = (i = idx) => (timed ? sceneMs(slides[i] || {}) : baseMs) / speed;
  const total = () => slides.reduce((n, _, i) => n + dur(i), 0);

  function draw() {
    const s = slides[idx];
    const bg = h('div', { class: 'vp-bg' }, bloomSVG());
    if (s.bg) bg.replaceChildren(h('img', { src: s.bg, alt: '', class: 'vp-art', style: `transform-origin:${30 + (idx * 37) % 40}% ${30 + (idx * 23) % 40}%` }));
    else if (s.img?.length) {
      let i = 0; const im = h('img', { src: s.img[0], alt: '', referrerpolicy: 'no-referrer', class: 'vp-img' });
      im.addEventListener('error', () => { i++; if (i < s.img.length) im.src = s.img[i]; else im.remove(); });
      bg.replaceChildren(im);
    }
    const d = i => `--d:${i}s`;
    const slideEl = h('div', { class: `vp-slide ${s.cls || ''}${s.inset ? ' has-inset' : ''}` },
      s.num ? h('div', { class: 'vp-num', style: d(0.05) }, h('b', {}, String(s.num).split('/')[0].trim()), String(s.num).includes('/') ? h('span', {}, ' / ' + String(s.num).split('/')[1].trim()) : null) : null,
      h('div', { class: 'vp-k', style: d(0.1) }, s.k), h('div', { class: 'vp-t', style: d(0.2) }, s.t),
      s.stats ? h('div', { class: 'vp-stats' }, ...s.stats.map(([v, l], i) => h('div', { class: 'vp-stat', style: d(0.35 + i * 0.15) }, h('b', {}, v), h('span', {}, l)))) : null,
      s.points ? h('ol', { class: 'vp-points' }, ...s.points.map((pt, i) => h('li', { style: d(0.4 + i * 0.9) }, pt))) : null,
      s.chips ? h('div', { class: 'vp-chips' }, ...s.chips.map((c, i) => h('span', { style: d(0.45 + i * 0.09) }, c))) : null,
      s.s ? h('div', { class: 'vp-s', style: d(0.5) }, s.s) : null);
    stage.classList.toggle('alt', !!s.alt);
    stage.replaceChildren(bg, h('div', { class: 'vp-shade' + (s.bg ? ' deep' : '') }),
      s.inset ? h('div', { class: 'vp-inset' }, h('img', { src: s.inset, alt: '' })) : null,
      slideEl, h('div', { class: 'vp-brand' }, 'EVIDARA'),
      timed ? h('div', { class: 'vp-chap' }, `${idx + 1} / ${slides.length}`) : null);
    capBar.textContent = caps ? (s.say || '') : '';
    capBar.hidden = !(caps && s.say);
    segs.replaceChildren(...slides.map((_, i) => h('button', { type: 'button', class: 'vp-seg' + (i < idx ? ' done' : i === idx ? ' on' : ''), 'aria-label': `Slide ${i + 1}`, onclick: () => go(i) },
      h('i', { style: i === idx && playing && !narr ? `animation-duration:${dur(i)}ms` : '' }))));
    updTime();
  }
  const fmt = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  function updTime() { let el = 0; for (let j = 0; j < idx; j++) el += dur(j); timeEl.textContent = `${fmt(el)} / ${fmt(total())}`; }
  let lastU = null;
  // Narration: a scene can carry a two-host conversation (lines [{who, t}]) or a single line (say).
  // Natural voices for the listener's region, spoken sentence by sentence with natural pauses.
  function speak(text, done, lines = null) {
    let finished = false, started = false;
    const fin = () => { if (finished) return; finished = true; clearTimeout(guard); done(); };
    const guard = setTimeout(() => { if (!started) fin(); }, 6000); // no voice on the device: the slide timer takes over
    const v = pickVoices(); const pref = voicePref();
    const turns = (lines && lines.length ? lines.filter(l => !l.skip) : [{ who: 'A', t: text }])
      .flatMap(l => Voice.chunks(Voice.speakable(l.t), 200).map((t, k, arr) => ({ who: l.who, t, end: k === arr.length - 1 })));
    let i = 0;
    const next = () => {
      if (finished || !playing) return;
      if (i >= turns.length) { fin(); return; }
      const tr = turns[i++];
      const u = new SpeechSynthesisUtterance(tr.t); u.rate = speed * Number(store.get('voiceRate', 1)); u.volume = 1;
      if (lines && caps) { capBar.textContent = tr.t; capBar.hidden = false; }
      const voice = pref === 'device' ? null : pref === 'male' ? v.male : pref === 'female' ? v.female : (tr.who === 'B' ? v.male : v.female);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      if (v.sameVoice && pref === 'both') u.pitch = tr.who === 'B' ? 0.9 : 1.06;
      u.onstart = () => { started = true; };
      const nx = turns[i];
      u.onend = () => setTimeout(next, !nx ? 0 : nx.who !== tr.who ? 380 : tr.end ? 220 : 130);
      u.onerror = e => { if (e.error !== 'interrupted' && e.error !== 'canceled') setTimeout(next, 60); };
      lastU = u; // keep a reference so Chrome keeps firing its events
      try { speechSynthesis.speak(u); } catch { fin(); }
    };
    try { speechSynthesis.cancel(); } catch {}
    setTimeout(() => { try { if (speechSynthesis.paused) speechSynthesis.resume(); } catch {} next(); }, 80); // speak() right after cancel() is dropped in Chrome
  }
  function schedule() {
    clearTimeout(timer);
    if (!playing) return;
    const s = slides[idx];
    const advance = () => { if (!playing) return; if (idx < slides.length - 1) { idx++; draw(); schedule(); } else { pause(); idx = 0; draw(); onComplete?.(); } };
    if (narr && (s.say || s.lines?.length)) speak(s.say, () => { timer = setTimeout(advance, 400); }, s.lines);
    else timer = setTimeout(advance, dur());
  }
  function play() { import('./stats.js').then(S => S.track('video', 'play')).catch(() => {}); playing = true; playB.replaceChildren(icon('pause', 22)); playB.setAttribute('aria-label', 'Pause'); draw(); schedule(); }
  function pause() { playing = false; clearTimeout(timer); try { if (narr) speechSynthesis.cancel(); } catch {} playB.replaceChildren(icon('play', 22)); playB.setAttribute('aria-label', 'Play'); draw(); }
  function go(i) { idx = Math.max(0, Math.min(slides.length - 1, i)); try { if (narr) speechSynthesis.cancel(); } catch {} draw(); if (playing) schedule(); }
  playB.addEventListener('click', () => (playing ? pause() : play()));
  stage.addEventListener('click', () => (playing ? pause() : play()));

  const speedB = h('button', { class: 'vp-btn txt', type: 'button', 'aria-label': 'Speed' }, '1×');
  speedB.addEventListener('click', () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; speedB.textContent = `${speed}×`; draw(); if (playing) schedule(); });
  const narrB = h('button', { class: 'vp-btn', type: 'button', 'aria-label': narr ? 'Narration on' : 'Narration off', title: 'Narration (built-in voice)' }, icon(narr ? 'volume' : 'mute', 20));
  narrB.addEventListener('click', () => { narr = !narr; narrB.replaceChildren(icon(narr ? 'volume' : 'mute', 20)); narrB.setAttribute('aria-label', narr ? 'Narration on' : 'Narration off'); if (!narr) { try { speechSynthesis.cancel(); } catch {} } if (playing) schedule(); });
  const capB = h('button', { class: 'vp-btn txt on', type: 'button', 'aria-label': 'Captions' }, 'CC');
  capB.addEventListener('click', () => { caps = !caps; capB.classList.toggle('on', caps); draw(); });
  const ratioB = h('button', { class: 'vp-btn txt', type: 'button', 'aria-label': 'Aspect ratio' }, ratio);
  ratioB.addEventListener('click', () => { root.classList.remove(`ratio-${ratio.replace(':', 'x')}`); ratio = ratio === '16:9' ? '9:16' : '16:9'; ratioB.textContent = ratio; root.classList.add(`ratio-${ratio.replace(':', 'x')}`); });
  const fsB = h('button', { class: 'vp-btn', type: 'button', 'aria-label': 'Fullscreen' }, icon('external', 18));
  fsB.addEventListener('click', () => { try { document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen(); } catch { toast('Fullscreen is not available here'); } });
  const dlB = h('button', { class: 'vp-btn txt', type: 'button', 'aria-label': 'Download video', disabled: !Vid.canRecord() }, '⤓ WebM');
  dlB.addEventListener('click', async () => {
    if (!Lib.spend('video')) { toast('Daily free video limit reached. It refreshes tomorrow.'); return; }
    updateQuotaLine(); dlB.disabled = true; const old = dlB.textContent; dlB.textContent = 'Rendering…';
    try {
      const canvas = h('canvas', { width: ratio === '9:16' ? 1080 : 1920, height: ratio === '9:16' ? 1920 : 1080 });
      const vs = slides.map(s => ({ kicker: s.k, big: s.t, small: s.s || '', num: s.num, chips: s.chips, stats: s.stats, points: s.points, bg: s.bg, inset: s.inset, cls: s.cls, ms: timed ? sceneMs(s) : 4000 }));
      const blob = await Vid.record(canvas, vs, 4);
      const a = h('a', { href: URL.createObjectURL(blob), download: downloadName }); document.body.append(a); a.click(); a.remove();
      toast('Video downloaded');
    } catch (e) { toast('Rendering failed: ' + e.message); }
    dlB.disabled = false; dlB.textContent = old;
  });
  root.addEventListener('keydown', e => {
    if (e.target !== root) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); playing ? pause() : play(); }
    if (e.key === 'ArrowRight') go(idx + 1); if (e.key === 'ArrowLeft') go(idx - 1);
    if (e.key === 'f') fsB.click(); if (e.key === 'c') capB.click(); if (e.key === 'm') narrB.click();
  });
  root.append(stage, capBar, h('div', { class: 'vp-bar' }, segs,
    h('div', { class: 'vp-ctrl' },
      h('button', { class: 'vp-btn', type: 'button', 'aria-label': 'Previous slide', onclick: () => go(idx - 1) }, icon('prev', 18)),
      playB,
      h('button', { class: 'vp-btn', type: 'button', 'aria-label': 'Next slide', onclick: () => go(idx + 1) }, icon('next', 18)),
      timeEl, h('span', { class: 'vp-sp' }), narrB, capB, speedB, ratioB, dlB, fsB)));
  draw();
  root._stop = pause;
  return root;
}

// Slides for a paper (from the record + full text). Figures use the PMC archive candidates.
export function paperSlides(a, { finding, limitation, fig, figUrls, design }) {
  const cite = `${a.authors[0]?.last || ''}${a.authors.length > 1 ? ' et al.' : ''} · ${a.journalAbbr || a.journal} · ${a.year}`;
  return [
    { k: design, t: a.title, s: cite, say: `${a.title}. ${design}, published in ${a.journal}, ${a.year}.`, cls: 'title' },
    fig ? { k: fig.label || 'Figure', t: (fig.caption || '').slice(0, 240), s: 'Caption written by the authors', img: figUrls, say: (fig.caption || '').slice(0, 400), cls: 'fig' } : null,
    finding ? { k: 'What they found', t: finding, s: 'Verbatim from the paper', say: finding, cls: 'quote' } : null,
    { k: 'Limitation', t: limitation || 'No explicit limitation statement in the text available.', s: limitation ? 'Verbatim from the paper' : '', say: limitation || '', cls: 'quote' },
    { k: 'Source', t: a.doi ? `doi.org/${a.doi}` : (a.pmcid || `PMID ${a.pmid}`), s: 'Read the full paper on Evidara', say: 'Read the full paper before applying anything in practice.', cls: 'cite' },
  ].filter(Boolean);
}
