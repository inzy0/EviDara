// Studio pipeline: one brief -> script -> one combined prompt pack -> generated images, voice and a finished video.
//   1 Brief     topic or a paper (its own sentences become the only allowed facts), format, audience, tone, style,
//               hook formula, voice, music, reference images.
//   2 Script    Evidara Studio AI (Claude when switched on, else Llama 3.3 on Workers AI, free) writes hooks and scenes;
//               without the backend a built-in template planner writes them. Every number is checked against the source.
//   3 Prompts   hooks + per-scene narration, on-screen text, image prompt, video (camera) prompt and sound, plus voice
//               direction, music prompt, caption and hashtags, in ONE pack (copy, .md, .json, or per tool).
//   4 Make      images (FLUX.1 schnell, or HD Leonardo Lucid Origin; your reference's look is read by a vision model), voice (Deepgram Aura-2, MP3), and a finished
//               video rendered in this browser: images with camera moves, captions, hook card, end card, narration and
//               a built-in ambient music bed, recorded to WebM.
//   5 Keep      download everything, add to Library.
// Prompt presets are written by hand for Evidara (original, not copied from any paid pack). AI imagery is labelled.
import { h, store, toast, copyText, download } from './util.js';
import { CONFIG } from './config.js';
import * as P from './prompts.js';

// ------------------------------------------------------------------------------------------------ presets --
export const FORMATS = {
  reel: { name: 'Reel / Short', aspect: '9:16', seconds: 45, scenes: 6, note: 'Vertical, 30-60 s, captions on' },
  story: { name: 'Story (15 s)', aspect: '9:16', seconds: 15, scenes: 3, note: 'Three quick beats' },
  explainer: { name: 'Explainer video', aspect: '16:9', seconds: 90, scenes: 8, note: 'Landscape, 60-120 s' },
  deep: { name: 'Long explainer', aspect: '16:9', seconds: 240, scenes: 12, note: 'Landscape, 3-5 min' },
  carousel: { name: 'Carousel / post', aspect: '4:5', seconds: 35, scenes: 7, note: 'Seven slides; export stills' },
  square: { name: 'Square post', aspect: '1:1', seconds: 30, scenes: 5, note: 'Feed video or stills' },
  podcast: { name: 'Audio short', aspect: '1:1', seconds: 90, scenes: 6, note: 'Voice + music, cover art' },
};
const NEG = 'no text, no letters, no watermark, no logo, no real or identifiable people, no patients, no gore, no blood, no deformed anatomy';
export const STYLES = [
  { id: 'cine3d', name: 'Cinematic medical 3D', p: 'photorealistic 3D medical visualisation, subsurface scattering, volumetric god rays, 100mm macro lens, shallow depth of field, rim light, ultra-detailed, deep navy and electric teal palette, cinematic colour grade' },
  { id: 'editorial', name: 'Editorial illustration', p: 'premium editorial illustration, bold conceptual metaphor, flat shapes with subtle grain, generous negative space, limited palette of coral, ink blue and cream, magazine-cover quality' },
  { id: 'clay', name: 'Soft clay 3D', p: 'soft 3D clay render, rounded friendly forms, pastel gradients, studio softbox lighting, tiny surface fingerprints, clean seamless background, playful but precise' },
  { id: 'journal', name: 'Journal cover art', p: 'scientific journal cover artwork, dramatic dark background, glowing molecular and cellular forms, precise scientific detail, high contrast, prestigious and elegant' },
  { id: 'micro', name: 'Bioluminescent micro-world', p: 'cinematic microscopy-inspired artwork at cellular scale, bioluminescent cyan and magenta glow, floating particles, extreme depth of field, dark background, awe-inspiring' },
  { id: 'iso', name: 'Isometric infographic', p: 'crisp isometric vector infographic scene, clean geometry, soft long shadows, consistent 30-degree grid, bright clinical palette of teal, white and warm yellow, icon-like clarity' },
  { id: 'watercolour', name: 'Gentle watercolour', p: 'gentle watercolour illustration, soft bleeding edges, warm reassuring mood, paper texture, muted sage, peach and sky blue, lots of white space, patient-education friendly' },
  { id: 'blueprint', name: 'Anatomy blueprint', p: 'technical blueprint drawing, fine white line art on deep cobalt grid paper, exploded-view layout, engineering precision, subtle glow on key structures' },
  { id: 'paper', name: 'Paper-cut diorama', p: 'layered paper-cut diorama, handcrafted depth, soft shadows between layers, tactile paper fibres, warm side light, harmonious complementary colours' },
  { id: 'glass', name: 'Glass and light', p: 'translucent glass 3D forms, refractive caustics, iridescent edges, soft gradient studio background, product-photography lighting, premium and calm' },
  { id: 'doc', name: 'Documentary still (no people)', p: 'documentary photograph, natural window light, 35mm lens, realistic textures of clinical equipment and spaces with no people present, quiet and honest mood, subtle film grain' },
  { id: 'anime', name: 'Original anime-style', p: 'original anime-inspired background art, painterly clouds and light, vivid but soft colours, cinematic wide composition, no characters\' faces, sense of wonder' },
  { id: 'riso', name: 'Risograph poster', p: 'risograph print poster, two-colour overprint in fluorescent pink and teal, visible grain and misregistration, bold geometric shapes, Swiss-grid layout' },
  { id: 'neon', name: 'Neon data world', p: 'dark futuristic data landscape, glowing abstract charts and flowing particle streams without numbers or text, neon cyan and violet, depth haze, high-tech mood' },
  { id: 'madhubani', name: 'Madhubani-inspired', p: 'Madhubani-inspired folk art, intricate double-line borders, natural pigment colours, decorative fish, leaf and sun motifs, respectful and celebratory' },
  { id: 'bloom', name: 'Evidara Bloom', p: 'large surreal glowing flower-like organic form, petals in coral-to-violet gradients, deep teal-to-plum background, editorial hero composition with calm empty space for a title' },
];
export const HOOK_FORMULAS = [
  { id: 'curiosity', name: 'Curiosity gap', f: 'Open with the question most people never ask about the topic, then promise the answer.' },
  { id: 'myth', name: 'Myth vs evidence', f: 'State a common belief as a question, then: here is what the evidence actually says.' },
  { id: 'pov', name: 'POV', f: 'POV: you are a [audience] and you just found out ... (true, from the source).' },
  { id: 'mistake', name: 'Mistake to avoid', f: 'The one mistake people make with the topic, and what to do instead (no outcome promises).' },
  { id: 'three', name: '3 things', f: 'Three things about the topic you can explain to anyone after this video.' },
  { id: 'stakes', name: 'Why it matters', f: 'Start with who this affects and why it matters today.' },
  { id: 'contrast', name: 'Surprising contrast', f: 'Two things that look alike but are not, explained in 30 seconds.' },
  { id: 'story', name: 'Story open', f: 'Start mid-scene with a short, anonymous, generic scenario (no real patient), then the science.' },
  { id: 'number', name: 'Number first', f: 'Lead with one number from the source, read exactly as written, then what it means.' },
  { id: 'challenge', name: 'Quick quiz', f: 'Ask the viewer to guess before revealing the answer from the evidence.' },
  { id: 'behind', name: 'Behind the study', f: 'How did researchers actually find this out? Open on the method.' },
  { id: 'simple', name: 'Explain like I am 12', f: 'Promise the simplest clear explanation of the topic, then deliver it.' },
];
export const AUDIENCES = ['the general public', 'students (medical and allied health)', 'clinicians', 'physiotherapists and sports professionals', 'nurses and paramedics', 'researchers', 'coaches and athletes', 'policy makers'];
export const TONES = ['calm expert', 'warm and friendly', 'bold and energetic', 'story-led', 'playful but accurate', 'documentary', 'academic'];
export const VOICES = [['thalia', 'Thalia (female, clear, confident)'], ['luna', 'Luna (female, friendly)'], ['athena', 'Athena (female, calm, professional)'], ['asteria', 'Asteria (female, warm)'], ['helena', 'Helena (female, caring)'], ['orion', 'Orion (male, approachable)'], ['apollo', 'Apollo (male, confident)'], ['arcas', 'Arcas (male, natural)'], ['zeus', 'Zeus (male, deep)'], ['hermes', 'Hermes (male, expressive)']];
export const MUSIC = { none: 'No music', calm: 'Calm ambient', focus: 'Focus (lo-fi pulse)', uplift: 'Uplifting', cinematic: 'Cinematic swell' };
const CAMERA = ['push-in', 'pull-out', 'pan-left', 'pan-right', 'tilt-up', 'static'];
const SIZE = { '9:16': [720, 1280], '16:9': [1280, 720], '4:5': [864, 1080], '1:1': [1080, 1080] };

// -------------------------------------------------------------------------------------------- the state --
const KEY = 'studioPipe';
const fresh = () => ({ brief: { topic: '', angle: '', format: 'reel', audience: AUDIENCES[0], tone: TONES[0], language: 'English', style: 'cine3d', hook: 'curiosity', voice: 'ai', music: 'calm', strength: 0.6 }, source: '', sourceLabel: '', plan: null, model: '' });
let S = Object.assign(fresh(), store.get(KEY, {}));
const save = () => { try { store.set(KEY, { brief: S.brief, source: S.source, sourceLabel: S.sourceLabel, plan: S.plan, model: S.model }); } catch { /* storage full */ } };
// Big things live in memory only (images as data URLs, voice as blobs, reference images).
const MEDIA = { images: {}, audio: {}, refs: [] };

const clientId = () => { let id = store.get('clientId', null); if (!id) { id = crypto.getRandomValues(new Uint32Array(4)).join('-'); store.set('clientId', id); } return id; };
async function call(path, body) {
  if (!CONFIG.apiUrl) throw new Error('The Evidara AI backend is not connected');
  const { api } = await import('./backend.js');
  return api(path, { method: 'POST', body, headers: { 'X-Evidara-Client': clientId() } });
}
const styleOf = id => STYLES.find(s => s.id === id) || STYLES[0];
const fmtOf = id => FORMATS[id] || FORMATS.reel;

// Facts check: every number in narration / on-screen text must appear in the source (exact digits).
const nums = t => (String(t || '').match(/\d+(?:[.,]\d+)*/g) || []).map(n => n.replace(/,/g, ''));
function badNumbers(text) {
  if (!S.source) return nums(text);
  const have = new Set(nums(S.source));
  return nums(text).filter(n => !have.has(n));
}

// Offline / no-backend planner: builds a full plan from the hand-written formats and hook formulas.
function templatePlan() {
  const b = S.brief, f = fmtOf(b.format), topic = b.topic || 'this topic';
  const sents = String(S.source || '').split(/(?<=[.!?])\s+/).filter(s => s.length > 40 && s.length < 260).slice(0, f.scenes - 2);
  const beats = [`Why ${topic} matters`, ...sents.map((s, i) => `Point ${i + 1}`), 'What to take away'];
  while (beats.length < f.scenes) beats.splice(beats.length - 1, 0, `Key idea ${beats.length}`);
  const per = Math.max(3, Math.round(f.seconds / f.scenes));
  const scenes = beats.slice(0, f.scenes).map((beat, i) => ({
    secs: per, narration: i === 0 ? `Here is what you need to know about ${topic}.` : sents[i - 1] || (i === f.scenes - 1 ? `Read the full evidence before acting on ${topic}.` : `${beat} about ${topic}.`),
    on_screen: beat, image_prompt: `${beat.toLowerCase()} — visual metaphor for ${topic}`, video_prompt: `Slow ${CAMERA[i % 5]} across a scene showing ${beat.toLowerCase()} for ${topic}, ${per} seconds, smooth cross-dissolve`, camera: CAMERA[i % 5], sfx: i === 0 ? 'soft whoosh' : 'subtle tick',
  }));
  const hook = HOOK_FORMULAS.find(x => x.id === b.hook) || HOOK_FORMULAS[0];
  return { title: topic, hooks: [P.fill(P.HOOKS[1], { topic }), P.fill(P.HOOKS[4], { topic }), `${hook.name}: ${topic}`], scenes,
    voice_direction: `${b.tone}, clear, unhurried, smiling voice; pause briefly between scenes`, music_prompt: `${MUSIC[b.music] || 'calm ambient'}, 80 BPM, soft pads and piano, no vocals`,
    caption: `${topic}: the evidence, explained.`, hashtags: ['Evidara', 'EvidenceBased', 'HealthScience'], cta: 'Read the full paper on Evidara' };
}

// ------------------------------------------------------------------------------------------ prompt pack --
function fullImagePrompt(sc) {
  const st = styleOf(S.brief.style);
  const ref = S.brief.useRef && S.brief.refStyle ? ` Match this reference look: ${S.brief.refStyle}.` : '';
  // Image models ignore 'no people' lists, so the rule is stated positively: any person is a faceless figure.
  const person = /(person|people|man|woman|men|women|athlete|patient|doctor|nurse|player|runner|child|boy|girl|human|figure|someone|surgeon|therapist|coach)s?/i.test(sc.image_prompt)
    ? ' Any human figure is a faceless smooth mannequin or a silhouette seen from behind, face not visible.' : '';
  return `${sc.image_prompt}.${person} Style: ${st.p}.${ref} Composition for ${fmtOf(S.brief.format).aspect} frame. Avoid: ${NEG}.`;
}
function fullVideoPrompt(sc) {
  return `${sc.video_prompt}. Camera: ${sc.camera || 'push-in'}. Look: ${styleOf(S.brief.style).p}. Aspect ${fmtOf(S.brief.format).aspect}, ${sc.secs || 5} s, 24 fps, smooth motion, no text on screen, ${NEG}.`;
}
export function promptPack(tool = 'all') {
  const p = S.plan; if (!p) return '';
  const f = fmtOf(S.brief.format), ar = f.aspect;
  const L = [`# ${p.title}`, `Format: ${f.name} · ${ar} · ~${p.scenes.reduce((a, s) => a + (+s.secs || 0), 0)} s · ${S.brief.audience} · ${S.brief.tone}`, S.sourceLabel ? `Source: ${S.sourceLabel}` : 'Source: none (general explainer, no specific claims)', '',
    '## Hooks', ...p.hooks.map((x, i) => `${i + 1}. ${x}`), ''];
  p.scenes.forEach((sc, i) => {
    L.push(`## Scene ${i + 1} · ${sc.secs || 5} s · camera ${sc.camera || 'push-in'}`, `Narration: ${sc.narration}`, `On screen: ${sc.on_screen}`);
    if (tool === 'all' || tool === 'image') L.push(`Image prompt: ${fullImagePrompt(sc)}${tool === 'image' ? ` --ar ${ar}` : ''}`);
    if (tool === 'all' || tool === 'video') L.push(`Video prompt: ${fullVideoPrompt(sc)}`);
    if (sc.sfx) L.push(`Sound: ${sc.sfx}`);
    L.push('');
  });
  L.push('## Audio', `Voice direction: ${p.voice_direction}`, `Music prompt: ${p.music_prompt}`, '', '## Post', `Caption: ${p.caption}`, `Hashtags: ${(p.hashtags || []).map(x => '#' + String(x).replace(/^#/, '')).join(' ')}`, `Call to action: ${p.cta}`,
    '', 'Rules: AI imagery is an illustration (label it); facts only from the source; no real patients; no outcome promises. Made with Evidara Studio.');
  return L.join('\n');
}

// --------------------------------------------------------------------------------------- generation --
// The free models are sometimes briefly busy: one automatic retry after a short pause.
async function retry(fn) { try { return await fn(); } catch (e) { if (!/busy|try again|cannot reach/i.test(e.message)) throw e; await new Promise(r => setTimeout(r, 1800)); return fn(); } }
async function genImage(i) {
  const sc = S.plan.scenes[i];
  const body = { prompt: fullImagePrompt(sc).slice(0, 1950), key: 'studio:' + i, quality: S.brief.quality || 'standard', aspect: fmtOf(S.brief.format).aspect };
  const j = await retry(() => call('/image', body));
  MEDIA.images[i] = `data:${j.mime || 'image/jpeg'};base64,${j.image}`;
  return j;
}
async function genVoice(i) {
  const sc = S.plan.scenes[i];
  const j = await retry(() => call('/tts', { text: sc.narration, voice: S.brief.speaker || 'thalia' }));
  const bin = atob(j.audio); const u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
  MEDIA.audio[i] = new Blob([u8], { type: j.mime || 'audio/mpeg' });
  return j;
}

// A gentle ambient music bed made in the browser (original, procedural: chords of sine/triangle pads + soft pulse).
function musicBed(ac, dest, mood, dur) {
  if (!mood || mood === 'none') return;
  const out = ac.createGain(); out.gain.value = 0; out.connect(dest);
  out.gain.linearRampToValueAtTime(0.11, ac.currentTime + 2); out.gain.setValueAtTime(0.11, ac.currentTime + Math.max(2.1, dur - 2.5)); out.gain.linearRampToValueAtTime(0, ac.currentTime + dur);
  const prog = { calm: [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 329.6]], focus: [[146.8, 174.6, 220], [130.8, 164.8, 196], [146.8, 174.6, 220], [110, 130.8, 164.8]],
    uplift: [[261.6, 329.6, 392], [293.7, 370, 440], [220, 277.2, 329.6], [246.9, 311.1, 370]], cinematic: [[110, 164.8, 220], [98, 146.8, 196], [87.3, 130.8, 174.6], [98, 146.8, 196]] }[mood] || [[220, 277.2, 329.6]];
  const bar = mood === 'focus' ? 3.2 : 4.8;
  for (let t = 0, k = 0; t < dur; t += bar, k++) {
    for (const f of prog[k % prog.length]) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = mood === 'cinematic' ? 'sawtooth' : 'triangle'; o.frequency.value = f; o.detune.value = (Math.random() - 0.5) * 8;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = mood === 'cinematic' ? 900 : 1400;
      o.connect(lp); lp.connect(g); g.connect(out);
      const st = ac.currentTime + t; g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(0.18, st + bar * 0.35); g.gain.linearRampToValueAtTime(0, st + bar * 1.05);
      o.start(st); o.stop(st + bar * 1.1);
    }
    if (mood === 'focus' || mood === 'uplift') for (let b = 0; b < 4; b++) {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = 55 * (mood === 'uplift' ? 2 : 1);
      o.connect(g); g.connect(out); const st = ac.currentTime + t + b * bar / 4;
      g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(0.35, st + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, st + 0.25); o.start(st); o.stop(st + 0.3);
    }
  }
}

function loadImg(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; }); }
function wrapLines(ctx, text, maxW) { const w = String(text || '').split(/\s+/); const L = []; let c = ''; for (const x of w) { const t = c ? c + ' ' + x : x; if (ctx.measureText(t).width > maxW && c) { L.push(c); c = x; } else c = t; } if (c) L.push(c); return L; }

// Renders the plan to a canvas in real time and records it (video + mixed audio) to WebM.
export async function renderVideo(canvas, { onProgress, preview = false } = {}) {
  const p = S.plan, f = fmtOf(S.brief.format);
  const [W, H] = SIZE[f.aspect] || SIZE['9:16']; canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const AC = window.AudioContext || window.webkitAudioContext; const ac = new AC();
  const dest = ac.createMediaStreamDestination();
  const voiceBus = ac.createGain(); voiceBus.gain.value = 1; voiceBus.connect(dest); if (preview) voiceBus.connect(ac.destination);
  const musicBus = ac.createGain(); musicBus.connect(dest); if (preview) musicBus.connect(ac.destination);
  // timings: each scene lasts its narration (plus breath) or its planned seconds, whichever is longer
  const bufs = [];
  for (let i = 0; i < p.scenes.length; i++) bufs[i] = MEDIA.audio[i] ? await ac.decodeAudioData(await MEDIA.audio[i].arrayBuffer()).catch(() => null) : null;
  const HOOK = 1.8, END = 3.2;
  const durs = p.scenes.map((sc, i) => Math.max(+sc.secs || 4, bufs[i] ? bufs[i].duration + 0.6 : 0, 2.5));
  const starts = []; let acc = HOOK; durs.forEach(d => { starts.push(acc); acc += d; });
  const total = acc + END;
  const { coverDataUrl } = await import('./imagegen.js');
  const imgs = await Promise.all(p.scenes.map(async (sc, i) => { try { return await loadImg(MEDIA.images[i] || coverDataUrl({ id: 'st' + i, title: `${p.title} ${sc.on_screen}`, journal: 'Evidara Studio', year: '', mesh: [], pubTypes: [], source: 'OA', abstractHtml: '', corrections: [] }, { w: W, h: H })); } catch { return null; } }));
  const t0 = ac.currentTime + 0.25;
  bufs.forEach((b, i) => { if (!b) return; const s = ac.createBufferSource(); s.buffer = b; s.connect(voiceBus); s.start(t0 + starts[i] + 0.25); });
  musicBed(ac, musicBus, S.brief.music, total + 0.3);
  const stream = canvas.captureStream(30);
  dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 5e6 } : {});
  const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(r => (rec.onstop = r));
  const css = getComputedStyle(document.documentElement);
  const accent = css.getPropertyValue('--accent').trim() || '#ff6a3d';
  const font = '"Inter", "Segoe UI", system-ui, sans-serif';
  const M = Math.round(W * 0.07);
  const drawText = (txt, y, size, weight = 800, color = '#fff', maxW = W - 2 * M, align = 'left') => {
    ctx.font = `${weight} ${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align;
    const L = wrapLines(ctx, txt, maxW); L.forEach((l, k) => ctx.fillText(l, align === 'center' ? W / 2 : M, y + k * size * 1.18)); return L.length * size * 1.18;
  };
  const frame = (t) => {
    ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, W, H);
    if (t < HOOK) { // hook card
      const im = imgs[0]; if (im) { ctx.globalAlpha = 0.35; ctx.drawImage(im, 0, 0, W, H); ctx.globalAlpha = 1; }
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(11,18,32,.3)'); g.addColorStop(1, 'rgba(11,18,32,.9)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const a = Math.min(1, t / 0.4); ctx.globalAlpha = a;
      drawText(p.hooks[S.hookPick || 0] || p.title, H * 0.42, Math.round(W * 0.075), 900, '#fff', W - 2 * M, 'center');
      ctx.globalAlpha = 1; return;
    }
    let i = starts.findIndex((s, k) => t >= s && t < s + durs[k]);
    if (i < 0 && t >= acc) { // end card
      const u = t - acc;
      const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#16233b'); g.addColorStop(1, '#3a1f4d'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = Math.min(1, u / 0.4);
      let y = H * 0.36; y += drawText(p.cta || 'Read the evidence on Evidara', y, Math.round(W * 0.062), 900, '#fff', W - 2 * M, 'center') + 20;
      if (S.sourceLabel) y += drawText(S.sourceLabel, y, Math.round(W * 0.03), 500, '#cfd8e6', W - 2 * M, 'center') + 16;
      drawText('Made with Evidara Studio · images are AI illustrations', H - M * 1.4, Math.round(W * 0.026), 600, accent, W - 2 * M, 'center');
      ctx.globalAlpha = 1; return;
    }
    if (i < 0) i = p.scenes.length - 1;
    const sc = p.scenes[i], u = (t - starts[i]) / durs[i], im = imgs[i];
    if (im) {
      const cam = sc.camera || 'push-in';
      const z = cam === 'push-in' ? 1.06 + u * 0.12 : cam === 'pull-out' ? 1.18 - u * 0.12 : 1.14;
      const sc0 = Math.max(W / im.width, H / im.height) * z, iw = im.width * sc0, ih = im.height * sc0;
      let dx = (W - iw) / 2, dy = (H - ih) / 2;
      if (cam === 'pan-left') dx += (0.5 - u) * (iw - W); if (cam === 'pan-right') dx -= (0.5 - u) * (iw - W); if (cam === 'tilt-up') dy -= (0.5 - u) * (ih - H) * 0.8;
      ctx.drawImage(im, dx, dy, iw, ih);
    }
    const fadeIn = Math.min(1, (t - starts[i]) / 0.35); if (fadeIn < 1) { ctx.fillStyle = `rgba(11,18,32,${1 - fadeIn})`; ctx.fillRect(0, 0, W, H); }
    const g = ctx.createLinearGradient(0, H * 0.45, 0, H); g.addColorStop(0, 'rgba(11,18,32,0)'); g.addColorStop(1, 'rgba(11,18,32,.88)'); ctx.fillStyle = g; ctx.fillRect(0, H * 0.45, W, H * 0.55);
    // on-screen title, top
    ctx.fillStyle = 'rgba(11,18,32,.55)'; ctx.fillRect(0, 0, W, M * 1.9);
    drawText(String(sc.on_screen || '').toUpperCase(), M * 1.15, Math.round(W * 0.045), 900, '#fff');
    // captions: the narration in short phrases, timed across the scene
    const words = String(sc.narration || '').split(/\s+/).filter(Boolean);
    const per = Math.max(3, Math.min(7, Math.round(words.length / Math.max(1, Math.round(durs[i] / 1.6)))));
    const groups = []; for (let k = 0; k < words.length; k += per) groups.push(words.slice(k, k + per).join(' '));
    const gi = Math.min(groups.length - 1, Math.floor(u * groups.length));
    if (groups[gi]) {
      ctx.font = `800 ${Math.round(W * 0.052)}px ${font}`;
      const L = wrapLines(ctx, groups[gi], W - 2 * M); const lh = Math.round(W * 0.052) * 1.2; let y = H - M * 1.6 - L.length * lh;
      for (const l of L) { const w = ctx.measureText(l).width; ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect((W - w) / 2 - 14, y - lh * 0.85, w + 28, lh * 1.05); ctx.fillStyle = '#ffe66d'; ctx.textAlign = 'center'; ctx.fillText(l, W / 2, y); y += lh; }
    }
    // progress bar + label
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(0, H - 6, W, 6); ctx.fillStyle = accent; ctx.fillRect(0, H - 6, W * (t / total), 6);
    ctx.textAlign = 'left'; ctx.font = `600 ${Math.round(W * 0.022)}px ${font}`; ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillText(MEDIA.images[i] ? 'AI illustration' : 'Evidara design', M, H - M * 0.6);
  };
  frame(0);
  rec.start(250);
  await new Promise(res => {
    const tick = () => {
      const t = ac.currentTime - t0;
      if (t >= total) { frame(total - 0.01); res(); return; }
      frame(Math.max(0, t)); onProgress?.(Math.max(0, t) / total);
      requestAnimationFrame(tick);
    };
    // rAF pauses in background tabs; a timer keeps recording going
    const iv = setInterval(() => { if (document.hidden) { const t = ac.currentTime - t0; if (t >= total) { clearInterval(iv); } else frame(Math.max(0, t)); } }, 40);
    requestAnimationFrame(tick);
    setTimeout(() => clearInterval(iv), (total + 2) * 1000);
  });
  rec.stop(); await done; ac.close();
  return { blob: new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] }), seconds: total };
}

// ----------------------------------------------------------------------------------------------- the UI --
const sel = (opts, val, on) => { const s = h('select', {}, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l))); s.addEventListener('change', () => on(s.value)); return s; };
const field = (label, el, hint) => h('label', { class: 'sp-field' }, h('span', { class: 'sp-l' }, label), el, hint ? h('span', { class: 'meta' }, hint) : null);

export function mountPipeline(root) {
  const steps = [['brief', '1 · Brief'], ['script', '2 · Script'], ['pack', '3 · Prompt pack'], ['make', '4 · Make'], ['keep', '5 · Keep']];
  let step = S.plan ? 'script' : 'brief';
  const bar = h('div', { class: 'sp-steps' });
  const body = h('div', { class: 'sp-body' });
  const drawBar = () => bar.replaceChildren(...steps.map(([k, l], i) => h('button', { type: 'button', class: 'sp-step' + (k === step ? ' on' : '') + (steps.findIndex(x => x[0] === step) > i ? ' done' : ''), disabled: !S.plan && i > 1, onclick: () => go(k) }, l)));
  const go = k => { step = k; drawBar(); draw(); root.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  function briefView() {
    const b = S.brief, f = fmtOf(b.format);
    const topic = h('input', { type: 'text', value: b.topic, placeholder: 'e.g. How ACL rehab rebuilds quadriceps strength', 'aria-label': 'Topic' });
    topic.addEventListener('input', () => { b.topic = topic.value; save(); });
    const angle = h('input', { type: 'text', value: b.angle, placeholder: 'Optional: what to stress, who it is for, what to avoid', 'aria-label': 'Angle' });
    angle.addEventListener('input', () => { b.angle = angle.value; save(); });
    const src = h('textarea', { rows: 5, placeholder: 'Optional but recommended: paste the abstract, key sentences or your notes. When given, these are the ONLY facts the script may use, and every number is checked against them.' }, S.source);
    src.addEventListener('input', () => { S.source = src.value; if (!S.sourceLabel && src.value) S.sourceLabel = 'Your pasted source'; save(); });
    const paperId = h('input', { type: 'text', placeholder: 'PMCID, PMID or DOI', 'aria-label': 'Paper id', style: 'max-width:220px' });
    const srcLabel = h('span', { class: 'meta' }, S.sourceLabel || '');
    const loadPaper = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const id = paperId.value.trim(); if (!id) return;
      loadPaper.disabled = true; loadPaper.textContent = 'Loading…';
      try {
        const A = await import('./api.js');
        const key = /^pmc\d+$/i.test(id) ? id.toUpperCase() : /^\d+$/.test(id) ? 'MED:' + id : id.replace(/^https?:\/\/doi\.org\//, '');
        const a = await A.getArticle(key); if (!a) throw new Error('Paper not found');
        const abs = A.abstractSections(a.abstractHtml).map(s => s.text).join(' ');
        S.source = `${a.title}. ${abs}`.slice(0, 12000); src.value = S.source;
        S.sourceLabel = `${(a.authors[0]?.last || a.authorString.split(',')[0] || '')}${a.authors.length > 1 ? ' et al.' : ''} (${a.year}) ${a.title}. ${a.journal}.${a.doi ? ' doi:' + a.doi : ''}`;
        srcLabel.textContent = S.sourceLabel; if (!b.topic) { b.topic = a.title; topic.value = a.title; }
        save(); toast('Paper loaded: its abstract is now the source');
      } catch (e) { toast(e.message); } finally { loadPaper.disabled = false; loadPaper.textContent = 'Use paper'; }
    } }, 'Use paper');
    const refBox = h('div', { class: 'sp-refs' });
    const drawRefs = () => refBox.replaceChildren(...MEDIA.refs.map((r, i) => h('div', { class: 'sp-ref' }, h('img', { src: r, alt: 'reference ' + (i + 1) }), h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove', onclick: () => { MEDIA.refs.splice(i, 1); drawRefs(); } }, '×'))));
    const refIn = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
      for (const file of [...refIn.files].slice(0, 4)) {
        const im = await loadImg(URL.createObjectURL(file)); const c = document.createElement('canvas'); const k = Math.min(1, 768 / Math.max(im.width, im.height));
        c.width = Math.round(im.width * k / 8) * 8; c.height = Math.round(im.height * k / 8) * 8; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        MEDIA.refs.push(c.toDataURL('image/jpeg', 0.85));
      }
      b.useRef = MEDIA.refs.length > 0; useRef.checked = b.useRef; drawRefs(); save();
      if (MEDIA.refs.length) {
        refStyle.value = 'Reading the look of your reference…';
        try { const j = await call('/ai/refstyle', { image: MEDIA.refs[MEDIA.refs.length - 1] }); b.refStyle = j.style; refStyle.value = j.style; save(); }
        catch (e) { refStyle.value = b.refStyle || ''; toast('Could not read the reference: ' + e.message + '. Describe its look yourself below.'); }
      }
    } });
    const refStyle = h('textarea', { rows: 2, placeholder: 'The look of your reference (filled in automatically, or type it): medium, palette, lighting, composition' }, b.refStyle || '');
    refStyle.addEventListener('input', () => { b.refStyle = refStyle.value; save(); });
    const useRef = h('input', { type: 'checkbox', checked: !!b.useRef }); useRef.addEventListener('change', () => { b.useRef = useRef.checked; save(); });
    drawRefs();
    const styleGrid = h('div', { class: 'sp-styles' }, ...STYLES.map(s => h('button', { type: 'button', class: 'sp-style' + (s.id === b.style ? ' on' : ''), title: s.p, onclick: e => { b.style = s.id; save(); styleGrid.querySelectorAll('.sp-style').forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, h('b', {}, s.name), h('span', {}, s.p.split(',').slice(0, 3).join(',')))));
    const hookGrid = h('div', { class: 'sp-styles hooks' }, ...HOOK_FORMULAS.map(x => h('button', { type: 'button', class: 'sp-style' + (x.id === b.hook ? ' on' : ''), onclick: e => { b.hook = x.id; save(); hookGrid.querySelectorAll('.sp-style').forEach(y => y.classList.toggle('on', y === e.currentTarget)); } }, h('b', {}, x.name), h('span', {}, x.f))));
    const write = h('button', { class: 'btn', type: 'button', onclick: async () => {
      if ((b.topic || '').trim().length < 3) { toast('Give the piece a topic'); topic.focus(); return; }
      write.disabled = true; write.textContent = 'Writing the script…';
      try {
        const f2 = fmtOf(b.format), st = styleOf(b.style), hk = HOOK_FORMULAS.find(x => x.id === b.hook);
        const j = await call('/ai/studio', { brief: { topic: b.topic, angle: b.angle, format: f2.name, aspect: f2.aspect, seconds: f2.seconds, scenes: f2.scenes, audience: b.audience, tone: b.tone, language: b.language, style: st.p, hook: hk?.f, refnote: b.useRef && b.refStyle ? b.refStyle : '' }, source: S.source });
        S.plan = j.plan; S.model = j.model + (j.cached ? ' (cached)' : '');
      } catch (e) {
        S.plan = templatePlan(); S.model = 'Evidara template planner (AI unavailable: ' + e.message + ')';
        toast('AI unavailable, so the built-in planner wrote the draft. Edit it freely.');
      } finally { write.disabled = false; write.textContent = '✨ Write script'; }
      for (const sc of S.plan.scenes) { if (!CAMERA.includes(sc.camera)) sc.camera = 'push-in'; sc.secs = +sc.secs || 5; }
      S.plan.hooks = (S.plan.hooks || []).slice(0, 3); S.hookPick = 0;
      MEDIA.images = {}; MEDIA.audio = {}; save(); go('script');
    } }, '✨ Write script');
    return [
      h('div', { class: 'sp-grid' },
        field('Topic', topic), field('Angle', angle),
        field('Format', sel(Object.entries(FORMATS).map(([k, v]) => [k, `${v.name} · ${v.aspect} · ~${v.seconds}s`]), b.format, v => { b.format = v; save(); }), f.note),
        field('Audience', sel(AUDIENCES.map(x => [x, x]), b.audience, v => { b.audience = v; save(); })),
        field('Tone', sel(TONES.map(x => [x, x]), b.tone, v => { b.tone = v; save(); })),
        field('Language', sel(['English', 'Hindi', 'Spanish', 'French', 'Portuguese', 'Arabic', 'Chinese', 'Japanese', 'Korean'].map(x => [x, x]), b.language, v => { b.language = v; save(); }), 'Script language. The AI voice speaks English.'),
        field('Voice', sel([['ai', 'AI voice (Deepgram Aura-2, downloadable)'], ['none', 'No voice (music + captions)']], b.voice, v => { b.voice = v; save(); })),
        field('Narrator', sel(VOICES.map(([k, l]) => [k, l]), b.speaker || 'thalia', v => { b.speaker = v; save(); })),
        field('Music', sel(Object.entries(MUSIC), b.music, v => { b.music = v; save(); }), 'Built-in ambient bed, made in your browser'),
        field('Image quality', sel([['standard', 'Standard (FLUX.1 schnell, fast)'], ['hd', 'HD (Leonardo Lucid Origin, format-shaped, 8 a day)']], b.quality || 'standard', v => { b.quality = v; save(); }))),
      h('h3', {}, 'Source (facts)'), h('div', { class: 'row' }, paperId, loadPaper, srcLabel), src,
      h('h3', {}, 'Visual style'), styleGrid,
      h('h3', {}, 'Hook formula'), hookGrid,
      h('h3', {}, 'Reference images'), h('p', { class: 'meta' }, 'Upload your own pictures (no patients or identifiable people). A vision model reads their look (medium, palette, lighting, composition) and, with "match references" on, every image prompt asks for that look. You can also place a reference straight into any scene in step 4.'),
      h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => refIn.click() }, '+ Add references'), refIn, h('label', { class: 'row', style: 'gap:6px' }, useRef, 'match references')), refBox, refStyle,
      h('div', { class: 'row sp-go' }, write, h('span', { class: 'meta' }, CONFIG.apiUrl ? 'Claude writes when switched on; otherwise the free Llama 3.3 model. Your source text is the only allowed facts.' : 'Backend not connected here: the built-in planner writes the draft.')),
    ];
  }

  function scriptView() {
    const p = S.plan; if (!p) return [h('p', {}, 'Write a script first.')];
    const ed = (obj, k, rows = 2) => { const t = h('textarea', { rows }, obj[k] || ''); t.addEventListener('input', () => { obj[k] = t.value; save(); flag(); }); return t; };
    const warn = h('div', {});
    const flag = () => {
      const bad = p.scenes.map((sc, i) => [i, badNumbers(`${sc.narration} ${sc.on_screen}`), P.lint(`${sc.narration} ${sc.on_screen}`)]).filter(([, n, l]) => n.length || l.length);
      warn.replaceChildren(...bad.map(([i, n, l]) => h('div', { class: 'sp-warn' }, `Scene ${i + 1}: `, n.length ? `number${n.length > 1 ? 's' : ''} ${n.join(', ')} not found in the source${S.source ? '' : ' (there is no source, so remove numbers)'}. ` : '', l.join(' '))));
    };
    const hooks = h('div', { class: 'sp-hooks' }, ...p.hooks.map((x, i) => h('label', { class: 'sp-hook' }, h('input', { type: 'radio', name: 'sphook', checked: (S.hookPick || 0) === i, onchange: () => { S.hookPick = i; save(); } }), ed(p.hooks, i, 1))));
    const scenes = p.scenes.map((sc, i) => h('div', { class: 'sp-scene' },
      h('div', { class: 'sp-sh' }, h('b', {}, `Scene ${i + 1}`), sel(CAMERA.map(c => [c, 'camera: ' + c]), sc.camera, v => { sc.camera = v; save(); }),
        (() => { const n = h('input', { type: 'number', min: 2, max: 60, value: sc.secs, style: 'width:70px' }); n.addEventListener('input', () => { sc.secs = +n.value || 5; save(); }); return h('label', { class: 'row', style: 'gap:4px' }, n, 's'); })(),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { p.scenes.splice(i, 1); save(); draw(); } }, 'Remove')),
      field('Narration', ed(sc, 'narration', 3)), field('On screen', ed(sc, 'on_screen', 1)), field('Image prompt', ed(sc, 'image_prompt', 2)), field('Video prompt', ed(sc, 'video_prompt', 2)), field('Sound', ed(sc, 'sfx', 1))));
    flag();
    return [h('p', { class: 'meta' }, `Written by ${S.model}. Edit anything; checks update as you type.`), warn,
      h('h3', {}, 'Hooks (pick the opener)'), hooks, h('h3', {}, 'Scenes'), ...scenes,
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { p.scenes.push({ secs: 5, narration: '', on_screen: '', image_prompt: '', video_prompt: '', camera: 'push-in', sfx: '' }); save(); draw(); } }, '+ Add scene'),
      h('h3', {}, 'Audio and post'), field('Voice direction', ed(p, 'voice_direction')), field('Music prompt', ed(p, 'music_prompt')), field('Caption', ed(p, 'caption')), field('Call to action', ed(p, 'cta', 1)),
      h('div', { class: 'row sp-go' }, h('button', { class: 'btn', type: 'button', onclick: () => go('pack') }, 'Next: prompt pack →'), h('button', { class: 'btn ghost', type: 'button', onclick: () => go('make') }, 'Skip to Make →'))];
  }

  function packView() {
    let tool = 'all';
    const pre = h('pre', { class: 'mono sp-pack' }, promptPack(tool));
    const tools = h('div', { class: 'seg' }, ...[['all', 'Everything'], ['image', 'Images only (Midjourney / Flux / SDXL)'], ['video', 'Video only (Runway / Kling / Veo / Sora / Pika)']].map(([k, l]) => h('button', { type: 'button', class: k === tool ? 'on' : '', onclick: e => { tool = k; pre.textContent = promptPack(k); tools.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, l)));
    return [h('p', { class: 'meta' }, 'One pack with hooks, every scene\'s narration, on-screen text, image prompt, video prompt and sound, the voice direction, music prompt (works in Suno, Udio or Stable Audio), caption and hashtags. Style and safety negatives are added to every visual prompt.'),
      tools, pre,
      h('div', { class: 'row sp-go' }, h('button', { class: 'btn', type: 'button', onclick: () => { copyText(pre.textContent); } }, 'Copy pack'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => download(`evidara-studio-${Date.now()}.md`, promptPack('all'), 'text/markdown') }, 'Download .md'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => download(`evidara-studio-${Date.now()}.json`, JSON.stringify({ brief: S.brief, source: S.sourceLabel, plan: S.plan, image_prompts: S.plan.scenes.map(fullImagePrompt), video_prompts: S.plan.scenes.map(fullVideoPrompt) }, null, 2), 'application/json') }, 'Download .json'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => go('make') }, 'Next: make it →'))];
  }

  function makeView() {
    const p = S.plan;
    const status = h('div', { class: 'meta' });
    const grid = h('div', { class: 'sp-shots' });
    const drawShots = () => grid.replaceChildren(...p.scenes.map((sc, i) => {
      const up = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { const fr = new FileReader(); fr.onload = () => { MEDIA.images[i] = fr.result; drawShots(); }; fr.readAsDataURL(up.files[0]); } });
      return h('div', { class: 'sp-shot' },
        MEDIA.images[i] ? h('img', { src: MEDIA.images[i], alt: `Scene ${i + 1}` }) : h('div', { class: 'sp-ph' }, `Scene ${i + 1}`),
        h('div', { class: 'meta' }, sc.on_screen || ''),
        MEDIA.audio[i] ? h('audio', { controls: true, src: URL.createObjectURL(MEDIA.audio[i]) }) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: async e => { e.target.disabled = true; try { const j = await genImage(i); status.textContent = `Image ${i + 1}: ${j.model} · ${j.left} left today`; drawShots(); } catch (er) { toast(er.message); e.target.disabled = false; } } }, MEDIA.images[i] ? '↻ Image' : 'Image'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => up.click() }, 'Upload'), up,
          MEDIA.refs.length ? h('button', { class: 'btn small ghost', type: 'button', title: 'Use your first reference image in this scene', onclick: () => { MEDIA.images[i] = MEDIA.refs[0]; drawShots(); } }, 'Use ref') : null,
          S.brief.voice === 'ai' ? h('button', { class: 'btn small ghost', type: 'button', onclick: async e => { e.target.disabled = true; try { await genVoice(i); drawShots(); } catch (er) { toast(er.message); e.target.disabled = false; } } }, MEDIA.audio[i] ? '↻ Voice' : 'Voice') : null));
    }));
    drawShots();
    const all = h('button', { class: 'btn', type: 'button', onclick: async () => {
      all.disabled = true;
      for (let i = 0; i < p.scenes.length; i++) {
        if (!MEDIA.images[i]) { status.textContent = `Making image ${i + 1} of ${p.scenes.length}…`; try { await genImage(i); } catch (e) { status.textContent = `Image ${i + 1}: ${e.message}`; } drawShots(); }
        if (S.brief.voice === 'ai' && !MEDIA.audio[i]) { status.textContent = `Recording voice ${i + 1} of ${p.scenes.length}…`; try { await genVoice(i); } catch (e) { status.textContent = `Voice ${i + 1}: ${e.message}`; } drawShots(); }
      }
      status.textContent = `Done: ${Object.keys(MEDIA.images).length} images, ${Object.keys(MEDIA.audio).length} voice clips. Scenes without an image use the Evidara design.`; all.disabled = false;
    } }, '⚡ Make all images' + (S.brief.voice === 'ai' ? ' + voice' : ''));
    const canvas = h('canvas', { class: 'sp-canvas' });
    const prog = h('progress', { max: 1, value: 0, hidden: true });
    const out = h('div', {});
    const render = h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) { toast('This browser cannot record video; try Chrome, Edge or Firefox'); return; }
      render.disabled = true; prog.hidden = false; out.replaceChildren(h('p', { class: 'meta' }, 'Rendering in real time: keep this tab open. You can watch and listen.'));
      try {
        const { blob, seconds } = await renderVideo(canvas, { preview: true, onProgress: v => (prog.value = v) });
        const url = URL.createObjectURL(blob); S.lastVideo = blob;
        out.replaceChildren(h('video', { class: 'sp-out', controls: true, src: url }),
          h('div', { class: 'row' }, h('a', { class: 'btn', href: url, download: `evidara-${(p.title || 'studio').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.webm` }, `Download video (${(blob.size / 1e6).toFixed(1)} MB, ${Math.round(seconds)} s)`),
            h('button', { class: 'btn ghost', type: 'button', onclick: () => go('keep') }, 'Next: keep →')));
      } catch (e) { out.replaceChildren(h('p', { class: 'sp-warn' }, 'Render failed: ' + e.message)); }
      finally { render.disabled = false; prog.hidden = true; }
    } }, '🎬 Render video');
    return [h('p', { class: 'meta' }, 'Free models: FLUX.1 schnell or HD Leonardo Lucid Origin for images and Deepgram Aura-2 for the voice, on Cloudflare Workers AI with a daily allowance. The video is assembled and recorded in your browser, free and unlimited.'),
      h('div', { class: 'row sp-go' }, all, status), grid, h('h3', {}, 'Video'), h('div', { class: 'row' }, render, prog), canvas, out];
  }

  function keepView() {
    const p = S.plan;
    const stills = h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
      const f = fmtOf(S.brief.format); const [W, H] = SIZE[f.aspect];
      for (let i = 0; i < p.scenes.length; i++) {
        const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
        x.fillStyle = '#0b1220'; x.fillRect(0, 0, W, H);
        if (MEDIA.images[i]) { const im = await loadImg(MEDIA.images[i]); const k = Math.max(W / im.width, H / im.height); x.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k); }
        const g = x.createLinearGradient(0, H * 0.5, 0, H); g.addColorStop(0, 'rgba(11,18,32,0)'); g.addColorStop(1, 'rgba(11,18,32,.92)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
        x.fillStyle = '#fff'; x.font = `900 ${Math.round(W * 0.06)}px Inter, system-ui, sans-serif`; let y = H * 0.72;
        for (const l of wrapLines(x, p.scenes[i].on_screen || '', W * 0.86)) { x.fillText(l, W * 0.07, y); y += W * 0.07; }
        x.font = `500 ${Math.round(W * 0.03)}px Inter, system-ui, sans-serif`; x.fillStyle = '#cfd8e6';
        for (const l of wrapLines(x, p.scenes[i].narration || '', W * 0.86).slice(0, 4)) { x.fillText(l, W * 0.07, y); y += W * 0.042; }
        await new Promise(r => c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `evidara-slide-${i + 1}.png`; a.click(); r(); }, 'image/png'));
      }
    } }, 'Download slides (PNG)');
    const voices = h('button', { class: 'btn ghost', type: 'button', onclick: () => { Object.entries(MEDIA.audio).forEach(([i, b]) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `evidara-voice-scene-${+i + 1}.mp3`; a.click(); }); if (!Object.keys(MEDIA.audio).length) toast('No voice clips yet'); } }, 'Download voice clips (MP3)');
    const lib = h('button', { class: 'btn', type: 'button', onclick: async () => {
      const Lib = await import('./library.js');
      Lib.add({ kind: 'video', title: p.title, prompt: promptPack('all'), script: p.scenes.map(s => s.narration).join('\n'), platform: S.brief.format === 'reel' || S.brief.format === 'story' ? 'reel' : S.brief.format === 'podcast' ? 'podcast' : 'video' });
      toast('Saved to Library (script and prompt pack)');
    } }, 'Save to Library');
    return [h('p', { class: 'meta' }, 'Keep what you made. The rendered video downloads from the Make step. Post with the caption and hashtags from your pack, and label AI images as illustrations.'),
      h('div', { class: 'row sp-go' }, lib, stills, voices, h('button', { class: 'btn ghost', type: 'button', onclick: () => download(`evidara-studio-${Date.now()}.md`, promptPack('all'), 'text/markdown') }, 'Prompt pack (.md)'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (!confirm('Start a new piece? The current script is cleared (download it first if you want it).')) return; S = fresh(); MEDIA.images = {}; MEDIA.audio = {}; save(); go('brief'); } }, 'New piece'))];
  }

  function draw() {
    const v = { brief: briefView, script: scriptView, pack: packView, make: makeView, keep: keepView }[step]();
    body.replaceChildren(...v.filter(Boolean));
  }
  root.replaceChildren(h('div', { class: 'sp' }, h('p', { class: 'note' }, 'Create: one brief becomes hooks, a script, a combined image + video + audio prompt pack, AI images, an AI voice and a finished video. Facts come only from the source you give; AI images are labelled as illustrations.'), bar, body));
  drawBar(); draw();
}
