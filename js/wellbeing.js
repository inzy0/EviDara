// Move & Mind: a small health companion behind the header clock. Everything stays on this device (localStorage);
// nothing is sent anywhere. Opt-in: reminders only run after the member turns the companion on.
//  - Break timer (any length; 30 min default) that ends with a movement drill, a walk or a mood selfie
//  - Walk goal for the day (30/45/60/90 min) with a walk stopwatch, and an evening reminder if the goal is short
//  - Water reminders and a glass counter; daily-life nudges (posture, eyes, daylight, breathe…)
//  - "Are you there?" after a stretch with no activity on the page: vibrates where the device can, then a quick
//    thinking question with a reaction time, to check alertness
// These are general wellbeing prompts, not medical advice: every drill says to stop if anything hurts.
import { h, toast } from './util.js';

const K = 'evd:well', LK = 'evd:well:log';
const DEF = { on: false, breakMin: 30, breakEnd: 0, breakLeft: 0, waterMin: 45, waterNext: 0, waterGoal: 8, idleOn: true, idleMin: 15,
  nudgeOn: true, nudgeMin: 60, nudgeNext: 0, walkGoal: 30, walkStart: 0, walkRemind: '17:30', walkReminded: '', quiet: true, sound: true, vibrate: true, notify: false };
const S = () => { try { return { ...DEF, ...(JSON.parse(localStorage.getItem(K) || '{}') || {}) }; } catch { return { ...DEF }; } };
const save = patch => { const v = { ...S(), ...patch }; try { localStorage.setItem(K, JSON.stringify(v)); } catch {} return v; };
const dayKey = (d = new Date()) => d.toLocaleDateString('en-CA');
const LOG = () => { try { const v = JSON.parse(localStorage.getItem(LK) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const today = () => ({ breaks: 0, drills: [], water: 0, walk: 0, mood: [], checks: [], challenge: false, ...(LOG()[dayKey()] || {}) });
function logToday(fn) {
  const all = LOG(), k = dayKey(); const d = { breaks: 0, drills: [], water: 0, walk: 0, mood: [], checks: [], challenge: false, ...(all[k] || {}) };
  fn(d); all[k] = d;
  const keys = Object.keys(all).sort(); while (keys.length > 60) delete all[keys.shift()];   // keep two months
  try { localStorage.setItem(LK, JSON.stringify(all)); } catch {}
  refreshPanel();
}
function streak() {
  const all = LOG(); let n = 0; const d = new Date();
  for (;;) { const x = all[dayKey(d)]; if (x && ((x.breaks || 0) + (x.drills || []).length + (x.walk || 0) > 0)) { n++; d.setDate(d.getDate() - 1); } else break; }
  return n;
}
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// Time actively using Evidara today (counted by the app shell: only while this tab is visible and focused).
const activeMs = () => (window.__evdActive ? window.__evdActive() : 0);
const hm = ms => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- illustrations: one stick figure, animated per drill (CSS), plus a few special scenes ----------
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, a = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) el.setAttribute(k, v); el.append(...kids); return el; };
function figure(anim) {
  const svg = sv('svg', { viewBox: '0 0 120 120', class: 'wb-fig wb-a-' + anim, 'aria-hidden': 'true' });
  svg.append(sv('ellipse', { cx: 60, cy: 108, rx: 30, ry: 4, class: 'wb-shadow' }));
  if (anim === 'pushup' || anim === 'plank') {
    const up = sv('g', { class: 'wb-up' },
      sv('circle', { cx: 26, cy: 66, r: 8, class: 'wb-head' }), sv('line', { x1: 33, y1: 70, x2: 96, y2: 88, class: 'wb-limb' }),
      sv('line', { x1: 40, y1: 72, x2: 40, y2: 100, class: 'wb-limb' }));
    svg.append(up, sv('line', { x1: 96, y1: 88, x2: 104, y2: 101, class: 'wb-limb' }), sv('line', { x1: 20, y1: 101, x2: 108, y2: 101, class: 'wb-floor' }));
    return svg;
  }
  if (anim === 'breathe') { svg.append(sv('circle', { cx: 60, cy: 58, r: 34, class: 'wb-breath' }), sv('circle', { cx: 60, cy: 58, r: 46, class: 'wb-breath2' })); return svg; }
  if (anim === 'eye') {
    svg.append(sv('path', { d: 'M18 58 Q60 22 102 58 Q60 94 18 58Z', class: 'wb-eyeball' }), sv('g', { class: 'wb-pupil' }, sv('circle', { cx: 60, cy: 58, r: 13, class: 'wb-iris' }), sv('circle', { cx: 64, cy: 54, r: 4, class: 'wb-glint' })));
    return svg;
  }
  if (anim === 'selfie') {
    svg.append(sv('rect', { x: 34, y: 18, width: 52, height: 86, rx: 10, class: 'wb-phone' }), sv('circle', { cx: 60, cy: 54, r: 16, class: 'wb-face' }),
      sv('circle', { cx: 54, cy: 50, r: 2.2, class: 'wb-dot' }), sv('circle', { cx: 66, cy: 50, r: 2.2, class: 'wb-dot' }), sv('path', { d: 'M51 58 Q60 67 69 58', class: 'wb-smile' }),
      sv('g', { class: 'wb-spark' }, sv('path', { d: 'M96 22 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3z', class: 'wb-star' })));
    return svg;
  }
  const up = sv('g', { class: 'wb-up' },
    sv('circle', { cx: 60, cy: 26, r: 9, class: 'wb-head' }),
    sv('line', { x1: 60, y1: 35, x2: 60, y2: 70, class: 'wb-limb' }),
    sv('g', { class: 'wb-arm wb-al' }, sv('line', { x1: 60, y1: 44, x2: 44, y2: 62, class: 'wb-limb' })),
    sv('g', { class: 'wb-arm wb-ar' }, sv('line', { x1: 60, y1: 44, x2: 76, y2: 62, class: 'wb-limb' })));
  const legs = sv('g', { class: 'wb-legs' },
    sv('g', { class: 'wb-leg wb-ll' }, sv('line', { x1: 60, y1: 70, x2: 50, y2: 104, class: 'wb-limb' })),
    sv('g', { class: 'wb-leg wb-lr' }, sv('line', { x1: 60, y1: 70, x2: 70, y2: 104, class: 'wb-limb' })));
  if (anim === 'walk' || anim === 'stairs') svg.append(sv('g', { class: 'wb-ground' }, ...[0, 1, 2, 3].map(i => sv('line', { x1: 10 + i * 34, y1: 108, x2: 26 + i * 34, y2: 108, class: 'wb-dash' }))));
  svg.append(sv('g', { class: 'wb-body' }, legs, up));
  return svg;
}
function glass(fill) {
  const id = 'wbg' + Math.random().toString(36).slice(2, 7);
  const svg = sv('svg', { viewBox: '0 0 120 120', class: 'wb-glass', 'aria-hidden': 'true', style: `--fill:${Math.max(0.06, Math.min(1, fill))}` });
  svg.append(sv('defs', {}, sv('clipPath', { id }, sv('path', { d: 'M34 18 H86 L80 104 Q60 110 40 104Z' }))),
    sv('g', { 'clip-path': `url(#${id})` }, sv('rect', { x: 20, y: 18, width: 80, height: 92, class: 'wb-water' }), sv('path', { d: 'M10 0 Q25 -6 40 0 T70 0 T100 0 T130 0 V8 H10Z', class: 'wb-wave' })),
    sv('path', { d: 'M34 18 H86 L80 104 Q60 110 40 104Z', class: 'wb-glass-o' }),
    ...[0, 1, 2].map(i => sv('circle', { cx: 50 + i * 9, cy: 96, r: 2 + (i % 2), class: 'wb-bub', style: `animation-delay:${i * .6}s` })));
  return svg;
}

// ---------- drills (instructions only; no outcome claims) ----------
const DRILLS = [
  { id: 'squats', name: 'Chair squats', emoji: '🪑', anim: 'squat', reps: 10, how: 'Stand in front of your chair, feet hip-width. Sit back until you just touch the seat, then stand up tall.' },
  { id: 'wallpush', name: 'Wall push-ups', emoji: '🧱', anim: 'pushup', reps: 12, how: 'Hands on a wall at shoulder height. Lower your chest toward the wall, then push back.' },
  { id: 'pushup', name: 'Push-ups', emoji: '💪', anim: 'pushup', reps: 8, how: 'On the floor, from your toes or your knees. Keep a straight line from head to heels.' },
  { id: 'plank', name: 'Plank hold', emoji: '🧘', anim: 'plank', secs: 30, how: 'Forearms on the floor, body in one straight line. Breathe steadily.' },
  { id: 'jacks', name: 'Star jumps or step-jacks', emoji: '⭐', anim: 'jacks', secs: 30, how: 'Jump feet out as arms go up, or step one foot out at a time for a quieter version.' },
  { id: 'march', name: 'March on the spot', emoji: '🥁', anim: 'march', secs: 60, how: 'Lift your knees and swing your arms. Speed up for the last 10 seconds.' },
  { id: 'calf', name: 'Calf raises', emoji: '🦶', anim: 'calf', reps: 15, how: 'Hold the desk lightly, rise onto your toes, pause, lower slowly.' },
  { id: 'balance', name: 'One-leg balance', emoji: '🦩', anim: 'balance', secs: 30, how: '15 seconds on each leg. Hold the desk if you need to.' },
  { id: 'neck', name: 'Gentle neck turns', emoji: '🙆', anim: 'neck', secs: 30, how: 'Slowly look over one shoulder, then the other. Small, easy movements; never force it.' },
  { id: 'shoulders', name: 'Shoulder rolls', emoji: '🔄', anim: 'arms', secs: 20, how: 'Roll your shoulders up, back and down. Then circle your arms.' },
  { id: 'wrists', name: 'Wrist & finger stretch', emoji: '🖐️', anim: 'wrist', secs: 30, how: 'Arm out, palm up, gently pull the fingers back. Then make fists and spread your fingers wide.' },
  { id: 'eyes', name: '20-20-20 eye break', emoji: '👀', anim: 'eye', secs: 20, how: 'Look at something about 20 feet (6 m) away for 20 seconds. Blink slowly.' },
  { id: 'breathe', name: 'Box breathing', emoji: '🫁', anim: 'breathe', secs: 64, how: 'In for 4, hold for 4, out for 4, hold for 4. Follow the circle.' },
  { id: 'stairs', name: 'Stair climb', emoji: '🪜', anim: 'stairs', secs: 120, how: 'Find some stairs and climb up and down at an easy pace. Hold the rail.' },
  { id: 'dance', name: 'One-song dance break', emoji: '💃', anim: 'dance', secs: 180, how: 'Put on one song you love and move however you like.' },
  { id: 'power', name: 'Stretch tall & smile', emoji: '🙌', anim: 'power', secs: 60, how: 'Stand tall, reach both arms up and out, smile, and take five slow breaths.' },
  { id: 'walk', name: 'Walk & talk', emoji: '🚶', anim: 'walk', walk: true, how: 'Take a call, a podcast or just your thoughts for a walk. Starts the walk timer.' },
  { id: 'selfie', name: 'Selfie mood booster', emoji: '🤳', anim: 'selfie', selfie: true, how: 'Pull your best smile (or silliest face) for a selfie. It stays on this device.' },
];
const DRILL = id => DRILLS.find(d => d.id === id);
const MOVE = DRILLS.filter(d => !d.selfie);
const dayChallenge = () => { const k = dayKey(); let n = 0; for (const c of k) n = (n * 31 + c.charCodeAt(0)) >>> 0; const d = MOVE.filter(x => !x.walk)[n % (MOVE.length - 1)]; return { d, sets: 3 }; };

const NUDGES = [
  ['🪑', 'Posture check', 'Feet flat, shoulders down and back, screen at eye level.'],
  ['😬', 'Unclench', 'Relax your jaw, drop your shoulders, soften your forehead.'],
  ['🌳', 'Look far away', 'Find the furthest thing you can see and look at it for 20 seconds.'],
  ['☀️', 'Daylight', 'Step outside or to a window for a minute of daylight.'],
  ['🌬️', 'Three slow breaths', 'In through the nose, long breath out. Three times.'],
  ['💬', 'Say hello', 'Send a kind message to someone you have not spoken to in a while.'],
  ['🧹', 'One-minute tidy', 'Clear one thing off your desk.'],
  ['🙏', 'One good thing', 'Name one thing that went well today.'],
  ['🖐️', 'Hands & wrists', 'Spread your fingers wide, make a fist, repeat five times.'],
  ['🦶', 'Toe wiggle', 'Take your shoes off for a moment and wiggle your toes.'],
  ['🍎', 'Fuel check', 'When did you last eat? A proper meal or a snack might help.'],
  ['🎯', 'Top task', 'What is the one task that matters most for the rest of today?'],
  ['🚪', 'Door-to-door', 'Walk to the furthest door in your building and back.'],
  ['📵', 'Phone down', 'Put your phone face down for the next 20 minutes.'],
  ['😄', 'Smile break', 'Smile at yourself in a mirror or a window for ten seconds.'],
  ['🎵', 'Song break', 'Listen to one song with your eyes closed.'],
  ['🧍', 'Stand for the next call', 'Take your next call or meeting standing up.'],
  ['🪟', 'Fresh air', 'Open a window for a few minutes.'],
];
const MOODS = [['😫', 'Drained'], ['😕', 'Low'], ['😐', 'Okay'], ['🙂', 'Good'], ['😄', 'Great']];

// ---------- sound, vibration, notifications ----------
let ac = null;
function chime() {
  if (!S().sound) return;
  try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume().catch(() => {});
    const t = ac.currentTime; [[660, 0], [880, .16], [990, .32]].forEach(([f, d]) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.12, t + d + .02); g.gain.exponentialRampToValueAtTime(.0001, t + d + .5); o.connect(g).connect(ac.destination); o.start(t + d); o.stop(t + d + .55); });
  } catch { /* no audio */ }
}
const buzz = p => { if (S().vibrate && navigator.vibrate) try { navigator.vibrate(p); } catch {} };
let titleBase = '', titleT = 0;
function flagTitle(text) {
  if (document.visibilityState === 'visible') return;
  if (!titleBase) titleBase = document.title;
  clearInterval(titleT); let on = false; titleT = setInterval(() => { on = !on; document.title = on ? text : titleBase; }, 1200);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && titleBase) { clearInterval(titleT); document.title = titleBase; titleBase = ''; } });
function notifyOS(title, body) {
  if (document.visibilityState === 'visible' || !S().notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { const n = new Notification(title, { body, tag: 'evd-well', silent: !S().sound }); n.onclick = () => { focus(); n.close(); }; } catch {}
}

// ---------- confetti ----------
function confetti(host) {
  if (calm()) return;
  const box = h('div', { class: 'wb-confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < 28; i++) box.append(h('i', { style: `--x:${rand(-160, 160)}px;--y:${rand(-190, -70)}px;--r:${rand(-300, 300)}deg;--d:${rand(0, 160)}ms;--c:${pick(['#f3d3a8', '#e0a86a', '#4ade80', '#60a5fa', '#f472b6', '#facc15'])}` }));
  (host || document.body).append(box); setTimeout(() => box.remove(), 1600);
}

// ---------- popups (one at a time) ----------
let popEl = null;
function pop({ kind, title, art, body = [], actions = [], sticky = false, onClose }) {
  closePop();
  const close = () => { if (!popEl) return; const el = popEl; popEl = null; el.classList.add('wb-out'); setTimeout(() => el.remove(), 220); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = e => { if (e.key === 'Escape' && !sticky) close(); };
  const card = h('div', { class: 'wb-pop-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    sticky ? null : h('button', { class: 'wb-x', type: 'button', 'aria-label': 'Close', onclick: close }, '✕'),
    art ? h('div', { class: 'wb-art' }, art) : null,
    h('h2', { class: 'wb-pop-t' }, title), ...body,
    actions.length ? h('div', { class: 'wb-acts' }, ...actions.map(a => h('button', { class: 'btn small ' + (a.ghost ? 'ghost' : ''), type: 'button', onclick: () => a.run(close) }, a.label))) : null);
  popEl = h('div', { class: 'wb-pop wb-k-' + kind, onclick: e => { if (e.target === popEl && !sticky) close(); } }, card);
  document.body.append(popEl); document.addEventListener('keydown', esc);
  setTimeout(() => card.querySelector('.wb-acts .btn, .wb-opt, .btn')?.focus(), 60);
  return { close, card };
}
function closePop() { if (popEl) { popEl.remove(); popEl = null; } }
const busy = () => !!popEl || !!document.querySelector('.wb-run-drill, .wb-selfie');
function alertKind(kind, title, body) { chime(); buzz(kind === 'idle' ? [300, 150, 300, 150, 300] : [180, 90, 180]); flagTitle('⏰ ' + title); notifyOS(title, body); }

// ---------- break ----------
function breakPop() {
  const s = S(); let d = pick(MOVE);
  const art = h('div', {}), info = h('div', {});
  const show = () => { art.replaceChildren(figure(d.anim)); info.replaceChildren(h('p', { class: 'wb-drill-n' }, `${d.emoji} ${d.name}`), h('p', { class: 'meta' }, d.how)); };
  show(); alertKind('break', 'Time to move', `You have been at it for ${s.breakMin} minutes.`);
  pop({ kind: 'break', title: `${s.breakMin} minutes up: time to move!`, art,
    body: [h('p', { class: 'wb-lead' }, 'Stand up, shake it out, and try this:'), info, h('p', { class: 'wb-safe' }, 'Skip anything that hurts. General wellbeing prompts, not medical advice.')],
    actions: [
      { label: 'Start drill', run: c => { c(); runDrill(d, true); } },
      { label: '🔀 Another', ghost: true, run: () => { d = pick(MOVE.filter(x => x !== d)); show(); } },
      { label: '🚶 Walk instead', ghost: true, run: c => { c(); startWalk(); logToday(x => { x.breaks++; }); startBreak(); } },
      { label: '🤳 Selfie boost', ghost: true, run: c => { c(); selfie(); logToday(x => { x.breaks++; }); startBreak(); } },
      { label: 'Snooze 5 min', ghost: true, run: c => { c(); save({ breakEnd: Date.now() + 5 * 60000, breakLeft: 0 }); } },
    ], onClose: () => { if (!S().breakEnd) startBreak(); } });
}
function startBreak(min) { const m = Math.max(1, Math.min(240, Number(min) || S().breakMin)); save({ breakMin: m, breakEnd: Date.now() + m * 60000, breakLeft: 0, autoPaused: false }); paintPill(); refreshPanel(); }
function pauseBreak() { const s = S(); if (s.breakEnd) save({ breakLeft: Math.max(0, s.breakEnd - Date.now()), breakEnd: 0, autoPaused: false }); else if (s.breakLeft) save({ breakEnd: Date.now() + s.breakLeft, breakLeft: 0, autoPaused: false }); paintPill(); refreshPanel(); }
function resetBreak() { save({ breakEnd: 0, breakLeft: 0, autoPaused: false }); paintPill(); refreshPanel(); }

// ---------- guided drill ----------
function runDrill(d, fromBreak = false) {
  if (d.walk) { startWalk(); if (fromBreak) { logToday(x => { x.breaks++; }); startBreak(); } return; }
  if (d.selfie) { selfie(); return; }
  const total = d.secs || Math.max(20, (d.reps || 10) * 3);
  let left = total, phase = 0, t = 0, paused = false;
  const num = h('div', { class: 'wb-count', 'aria-live': 'polite' }, d.reps ? `${d.reps} reps` : mmss(left * 1000));
  const sub = h('div', { class: 'wb-sub' }, d.reps ? 'Go at your own pace: about 3 seconds each' : 'Keep going');
  const ring = h('div', { class: 'wb-ring', style: '--p:0' }, num);
  const box = h('div', { class: 'wb-pop wb-run-drill' }, h('div', { class: 'wb-pop-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': d.name },
    h('div', { class: 'wb-art big' }, figure(d.anim)), h('h2', { class: 'wb-pop-t' }, `${d.emoji} ${d.name}`), h('p', { class: 'meta' }, d.how), ring, sub,
    h('div', { class: 'wb-acts' },
      h('button', { class: 'btn small', type: 'button', onclick: () => finish(true) }, 'Done ✓'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: e => { paused = !paused; e.currentTarget.textContent = paused ? 'Resume' : 'Pause'; } }, 'Pause'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => finish(false) }, 'Stop')),
    h('p', { class: 'wb-safe' }, 'Stop if anything hurts.')));
  document.body.append(box);
  const breathWords = ['Breathe in', 'Hold', 'Breathe out', 'Hold'];
  t = setInterval(() => {
    if (paused) return;
    left--; ring.style.setProperty('--p', String(1 - left / total));
    if (d.anim === 'breathe') { phase = Math.floor((total - left) / 4) % 4; sub.textContent = breathWords[phase]; box.querySelector('.wb-fig')?.setAttribute('data-ph', String(phase)); }
    if (!d.reps) num.textContent = mmss(left * 1000);
    if (d.id === 'balance' && left === Math.floor(total / 2)) { sub.textContent = 'Switch legs'; buzz(120); }
    if (left <= 3 && left > 0) buzz(40);
    if (left <= 0) finish(true);
  }, 1000);
  function finish(done) {
    clearInterval(t); box.remove();
    if (!done) return;
    const ch = dayChallenge();
    logToday(x => { x.drills.push(d.id); if (fromBreak) x.breaks++; if (ch.d.id === d.id && x.drills.filter(i => i === d.id).length >= ch.sets) x.challenge = true; });
    confetti(); chime();
    toast(`${pick(['Nice work!', 'Great move!', 'Body says thanks!', 'Done and dusted!', 'Look at you go!'])} ${d.emoji}`);
    if (fromBreak) startBreak();
  }
}

// ---------- walk ----------
function startWalk() { if (!S().walkStart) save({ walkStart: Date.now() }); paintPill(); refreshPanel(); toast('🚶 Walk timer started. Tap the clock to finish.'); }
function endWalk() {
  const s = S(); if (!s.walkStart) return;
  const min = Math.round((Date.now() - s.walkStart) / 60000); save({ walkStart: 0 });
  if (min >= 1) { logToday(x => { x.walk += min; }); confetti(); toast(`Logged a ${min}-minute walk 🎉`); } else toast('Walk under a minute: not logged');
  paintPill(); refreshPanel();
}

// ---------- water ----------
function waterPop() {
  const d = today(), s = S();
  alertKind('water', 'Water break', `${d.water} of ${s.waterGoal} glasses today.`);
  pop({ kind: 'water', title: 'Water break 💧', art: glass(d.water / s.waterGoal),
    body: [h('p', { class: 'wb-lead' }, `${d.water} of ${s.waterGoal} glasses so far today.`), h('p', { class: 'meta' }, 'Your goal is yours to set: needs vary with heat, activity and health.')],
    actions: [{ label: '+1 glass', run: c => { logToday(x => { x.water++; }); c(); toast('💧 Logged. Cheers!'); } }, { label: 'Snooze 10 min', ghost: true, run: c => { save({ waterNext: Date.now() + 10 * 60000 }); c(); } }] });
}

// ---------- nudges ----------
function nudgePop() {
  const [e, t, b] = pick(NUDGES);
  alertKind('nudge', t, b);
  pop({ kind: 'nudge', title: t, art: h('div', { class: 'wb-emoji' }, e), body: [h('p', { class: 'wb-lead' }, b)],
    actions: [{ label: 'Done 👍', run: c => { c(); confetti(); } }, { label: 'Later', ghost: true, run: c => c() }] });
}
function walkRemindPop() {
  const d = today(), s = S(), short = s.walkGoal - d.walk;
  alertKind('walk', 'Walk goal', `${short} minutes to go.`);
  pop({ kind: 'walk', title: `${short} minutes to your walk goal`, art: figure('walk'),
    body: [h('p', { class: 'wb-lead' }, `You have walked ${d.walk} of ${s.walkGoal} minutes today. A short walk now?`)],
    actions: [{ label: '🚶 Start walk', run: c => { c(); startWalk(); } }, { label: 'Not today', ghost: true, run: c => c() }] });
}

// ---------- alertness check ----------
function question() {
  const t = rand(0, 4);
  if (t === 0) {
    const a = rand(12, 49), b = rand(3, 29), plus = Math.random() < .5, ans = plus ? a + b : a - b; const o = new Set([ans]);
    while (o.size < 4) o.add(ans + pick([-10, -3, -2, -1, 1, 2, 3, 10]));
    return { kind: 'Quick maths', prompt: h('div', { class: 'wb-q-big' }, `${a} ${plus ? '+' : '−'} ${b} = ?`), ans: String(ans), opts: shuffle([...o].map(String)) };
  }
  if (t === 1) {
    const C = [['Red', '#ef4444'], ['Blue', '#3b82f6'], ['Green', '#22c55e'], ['Yellow', '#eab308']]; const w = pick(C); const ink = pick(C.filter(c => c !== w));
    return { kind: 'Colour clash', prompt: h('div', {}, h('p', { class: 'meta' }, 'Tap the colour of the ink, not the word'), h('div', { class: 'wb-q-big wb-stroop', style: `color:${ink[1]}` }, w[0].toUpperCase())), ans: ink[0], opts: shuffle(C.map(c => c[0])) };
  }
  if (t === 2) {
    const geo = Math.random() < .4, s0 = rand(2, 9), k = geo ? 2 : rand(3, 9); const seq = [s0]; for (let i = 0; i < 4; i++) seq.push(geo ? seq[i] * k : seq[i] + k);
    const ans = seq.pop(); const o = new Set([ans]); while (o.size < 4) o.add(ans + pick([-k, k, -1, 1, 2 * k]));
    return { kind: 'What comes next?', prompt: h('div', { class: 'wb-q-big' }, seq.join(', ') + ', ?'), ans: String(ans), opts: shuffle([...o].map(String)) };
  }
  if (t === 3) {
    const [a, b] = pick([['🍎', '🍅'], ['🐱', '🐯'], ['⭐', '🌟'], ['🔵', '🟦'], ['😀', '😃'], ['🌲', '🌳'], ['🍋', '🍌']]); const odd = rand(0, 8);
    return { kind: 'Spot the odd one', prompt: h('p', { class: 'meta' }, 'Tap the one that is different'), grid: true, ans: String(odd), opts: Array.from({ length: 9 }, (_, i) => ({ v: String(i), l: i === odd ? b : a })) };
  }
  const n = String(rand(10000, 99999)); const o = new Set([n]);
  while (o.size < 4) { const i = rand(0, 4); o.add(n.slice(0, i) + String((+n[i] + rand(1, 8)) % 10) + n.slice(i + 1)); }
  return { kind: 'Memory', memo: n, ans: n, opts: shuffle([...o]) };
}
function alertCheck(fromIdle = false, idleMs = 0) {
  const q = question();
  const body = h('div', { class: 'wb-q' });
  const result = h('div', { class: 'wb-q-res', 'aria-live': 'polite' });
  let t0 = 0, done = false;
  const opts = h('div', { class: 'wb-opts' + (q.grid ? ' grid' : '') }, ...q.opts.map(o => { const v = typeof o === 'object' ? o.v : o, l = typeof o === 'object' ? o.l : o;
    return h('button', { class: 'wb-opt', type: 'button', onclick: e => answer(v, e.currentTarget) }, l); }));
  const start = () => { body.replaceChildren(h('p', { class: 'wb-qkind' }, q.kind), q.prompt || h('div', {}), opts); t0 = performance.now(); };
  if (q.memo) { body.replaceChildren(h('p', { class: 'wb-qkind' }, 'Memory: remember this number'), h('div', { class: 'wb-q-big wb-memo' }, q.memo)); setTimeout(() => { if (!done) { q.prompt = h('p', { class: 'meta' }, 'Which number did you just see?'); start(); } }, 2500); }
  else start();
  function answer(v, btn) {
    if (done) return; done = true;
    const ms = Math.round(performance.now() - t0), ok = v === q.ans;
    btn.classList.add(ok ? 'ok' : 'bad'); opts.querySelectorAll('.wb-opt').forEach(b => { b.disabled = true; });
    if (!ok) [...opts.children].find(b => (q.grid ? q.opts[[...opts.children].indexOf(b)].v : b.textContent) === q.ans)?.classList.add('ok');
    logToday(x => { x.checks.push({ ok, ms, at: Date.now() }); x.checks = x.checks.slice(-30); });
    const s = (ms / 1000).toFixed(1);
    const verdict = !ok ? 'Not quite. Maybe time for a stretch and a glass of water?' : ms < 2500 ? 'Sharp as a tack! ⚡' : ms < 5000 ? 'Good, nicely done 👍' : 'Correct: warming up. A quick move might wake you up.';
    result.replaceChildren(h('b', {}, `${ok ? '✓ Correct' : '✗ Missed'} · ${s} s`), h('span', {}, ' ' + verdict));
    if (ok && ms < 2500) confetti();
  }
  return pop({ kind: 'check', title: fromIdle ? 'Welcome back! Quick brain check' : 'Alertness check 🧠', art: null,
    body: [fromIdle && idleMs ? h('p', { class: 'meta' }, `No activity for ${Math.round(idleMs / 60000)} minutes.`) : null, body, result].filter(Boolean),
    actions: [{ label: 'Another question', ghost: true, run: c => { c(); alertCheck(); } }, { label: 'Close', run: c => c() }] });
}
let idleShown = false;
function idlePop(ms) {
  idleShown = true; alertKind('idle', 'Are you there?', 'Tap yes to carry on.');
  const since = h('p', { class: 'meta' }, `No movement on the page for ${Math.round(ms / 60000)} minutes.`);
  pop({ kind: 'idle', sticky: true, title: 'Are you there?', art: h('div', { class: 'wb-pulse' }, h('span', {}, '👋')), body: [since],
    actions: [
      { label: 'Yes, I’m here', run: c => { c(); idleShown = false; lastAct = Date.now(); const s = S(); if (s.breakEnd || s.breakLeft) startBreak(); alertCheck(true, ms); } },
      { label: 'No, stepping away', ghost: true, run: c => { c(); idleShown = false; if (S().breakEnd) pauseBreak(); awayPaused = true; toast('Enjoy your break. Timers paused until you come back.'); } },
    ] });
}

// ---------- selfie mood booster (camera stays on this device) ----------
async function selfie() {
  const wrap = h('div', { class: 'wb-pop wb-selfie' });
  const vid = h('video', { autoplay: true, playsinline: true, muted: true, class: 'wb-cam' });
  const out = h('div', { class: 'wb-shot' });
  const cnt = h('div', { class: 'wb-cnt', 'aria-live': 'assertive' });
  let stream = null, mood = '😄';
  const stop = () => { try { stream?.getTracks().forEach(t => t.stop()); } catch {} };
  const close = () => { stop(); wrap.remove(); document.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const moodRow = h('div', { class: 'wb-moods' }, ...MOODS.map(([e, l]) => h('button', { class: 'wb-mood' + (e === mood ? ' on' : ''), type: 'button', 'aria-label': l, 'aria-pressed': String(e === mood), onclick: ev => { mood = e; moodRow.querySelectorAll('.wb-mood').forEach(b => { const on = b === ev.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); } }, e)));
  const snapBtn = h('button', { class: 'btn small', type: 'button', onclick: snap }, '📸 Take it (3, 2, 1)');
  const card = h('div', { class: 'wb-pop-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Selfie mood booster' },
    h('button', { class: 'wb-x', type: 'button', 'aria-label': 'Close', onclick: close }, '✕'),
    h('h2', { class: 'wb-pop-t' }, 'Selfie mood booster 🤳'),
    h('p', { class: 'meta' }, 'Pull your best smile or your silliest face. The photo stays on this device; nothing is uploaded.'),
    h('div', { class: 'wb-camwrap' }, vid, cnt), out, h('p', { class: 'meta' }, 'How do you feel?'), moodRow, h('div', { class: 'wb-acts' }, snapBtn));
  wrap.append(card); document.body.append(wrap); document.addEventListener('keydown', esc);
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 } }, audio: false }); vid.srcObject = stream; }
  catch { card.querySelector('.wb-camwrap').replaceWith(h('div', { class: 'wb-art' }, figure('selfie'))); snapBtn.textContent = 'Log my mood'; snapBtn.onclick = () => { logToday(x => { x.mood.push({ v: mood, at: Date.now() }); }); confetti(); toast(`Mood ${mood} logged. Smile at a mirror for 10 seconds anyway 🙂`); close(); }; out.replaceChildren(h('p', { class: 'meta' }, 'No camera here (or it was blocked), so no selfie this time.')); return; }
  async function snap() {
    snapBtn.disabled = true;
    for (const n of [3, 2, 1]) { cnt.textContent = n; cnt.classList.remove('go'); void cnt.offsetWidth; cnt.classList.add('go'); buzz(30); await new Promise(r => setTimeout(r, 800)); }
    cnt.textContent = ''; card.classList.add('wb-flash'); setTimeout(() => card.classList.remove('wb-flash'), 400);
    const w = vid.videoWidth || 640, hh = vid.videoHeight || 480, c = document.createElement('canvas'); c.width = w; c.height = hh + 90;
    const g = c.getContext('2d'); g.fillStyle = '#140d08'; g.fillRect(0, 0, c.width, c.height);
    g.save(); g.translate(w, 0); g.scale(-1, 1); g.drawImage(vid, 0, 0, w, hh); g.restore();
    g.font = '600 34px system-ui, sans-serif'; g.fillStyle = '#f3d3a8'; g.fillText(`${mood}  Break taken · ${new Date().toLocaleDateString()}`, 24, hh + 58);
    g.font = '30px system-ui'; ['✨', '⭐', '💛'].forEach((s, i) => g.fillText(s, w - 60 - i * 44, 46));
    const url = c.toDataURL('image/png');
    out.replaceChildren(h('img', { src: url, alt: 'Your selfie', class: 'wb-shot-img' }),
      h('div', { class: 'wb-acts' }, h('a', { class: 'btn small', href: url, download: `evidara-mood-${dayKey()}.png` }, 'Save to device'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => { out.replaceChildren(); snapBtn.disabled = false; } }, 'Retake')));
    logToday(x => { x.mood.push({ v: mood, at: Date.now() }); x.drills.push('selfie'); }); confetti(card); snapBtn.disabled = false; stop(); vid.replaceWith(h('div', { class: 'wb-cam done' }, '📸'));
    snapBtn.remove();
  }
}

// ---------- scheduler ----------
let lastAct = Date.now(), awayPaused = false, booted = false, tickT = 0;
const inQuiet = () => { if (!S().quiet) return false; const hr = new Date().getHours(); return hr >= 22 || hr < 7; };
const onCall = () => /^#vroom/.test(location.hash);
function activity() {
  lastAct = Date.now();
  if (awayPaused) { awayPaused = false; const s = S(); if (s.breakLeft) { save({ breakEnd: Date.now() + s.breakMin * 60000, breakLeft: 0 }); toast('Welcome back! Your time away counts as a break; the timer restarted.'); } }
}
function tick() {
  const s = S(), now = Date.now();
  paintPill(s);
  if (busy() || onCall()) return;
  const vis = document.visibilityState === 'visible';
  if (s.breakEnd && now >= s.breakEnd) { save({ breakEnd: 0, breakLeft: 0 }); breakPop(); return; }
  if (!s.on) return;
  if (s.idleOn && vis && !idleShown && !awayPaused && now - lastAct >= s.idleMin * 60000) { idlePop(now - lastAct); return; }
  if (inQuiet()) return;
  if (s.waterMin > 0) { if (!s.waterNext) save({ waterNext: now + s.waterMin * 60000 }); else if (now >= s.waterNext) { save({ waterNext: now + s.waterMin * 60000 }); waterPop(); return; } }
  if (s.nudgeOn && s.nudgeMin > 0) { if (!s.nudgeNext) save({ nudgeNext: now + s.nudgeMin * 60000 }); else if (now >= s.nudgeNext) { save({ nudgeNext: now + s.nudgeMin * 60000 }); nudgePop(); return; } }
  if (s.walkGoal && s.walkRemind && s.walkReminded !== dayKey() && !s.walkStart) {
    const [hh, mm] = s.walkRemind.split(':').map(Number); const at = new Date(); at.setHours(hh || 17, mm || 0, 0, 0);
    // within three hours after the chosen time, and not straight after switching the companion on
    if (now >= +at && now < +at + 3 * 3600000 && now - (s.onAt || 0) > 10 * 60000) { save({ walkReminded: dayKey() }); if (today().walk < s.walkGoal) { walkRemindPop(); return; } }
  }
}
export function boot() {
  if (booted) return; booted = true;
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) addEventListener(ev, activity, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lastAct = Date.now(); });
  addEventListener('storage', e => { if (e.key === K || e.key === LK) { paintPill(); refreshPanel(); } });
  // The break timer counts time spent using Evidara: it pauses itself when you switch tab or window and carries on
  // when you come back. A pause you chose yourself stays paused.
  addEventListener('evd:active', e => {
    const st = S(), t = Date.now();
    if (!e.detail?.active && st.breakEnd) save({ breakLeft: Math.max(1000, st.breakEnd - t), breakEnd: 0, autoPaused: true });
    else if (e.detail?.active && st.autoPaused && st.breakLeft) save({ breakEnd: t + st.breakLeft, breakLeft: 0, autoPaused: false });
    paintPill(); refreshPanel();
  });
  if (window.__evdActiveOn && !window.__evdActiveOn()) dispatchEvent(new CustomEvent('evd:active', { detail: { active: false } }));
  tick(); tickT = setInterval(tick, 1000);
}

// ---------- header pill ----------
function paintPill(s = S()) {
  const pill = document.getElementById('ovpClock'); if (!pill) return;
  let left = pill.querySelector('.wb-left'); if (!left) { left = h('span', { class: 'wb-left' }); pill.append(left); }
  const now = Date.now();
  if (s.walkStart) { pill.classList.add('wb-on', 'wb-walking'); left.hidden = false; left.textContent = '🚶 ' + mmss(now - s.walkStart); pill.style.setProperty('--wbp', '1'); }
  else if (s.breakEnd || s.breakLeft) {
    const rem = s.breakEnd ? s.breakEnd - now : s.breakLeft; pill.classList.add('wb-on'); pill.classList.remove('wb-walking');
    left.hidden = false; left.textContent = (s.breakLeft ? '⏸ ' : '') + mmss(rem); pill.style.setProperty('--wbp', String(Math.max(0, Math.min(1, 1 - rem / (s.breakMin * 60000)))));
  } else { pill.classList.remove('wb-on', 'wb-walking'); left.hidden = true; left.textContent = ''; pill.style.removeProperty('--wbp'); }
  pill.classList.toggle('wb-enabled', !!s.on);
}

// ---------- panel ----------
let panelEl = null, panelTab = 'today';
const refreshPanel = () => { if (panelEl) drawPanel(); };
export function openPanel() {
  boot();
  if (panelEl) { closePanel(); return; }
  panelEl = h('div', { class: 'wb-panel', role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Move & Mind health companion' });
  document.body.append(panelEl); drawPanel();
  document.getElementById('ovpClock')?.setAttribute('aria-expanded', 'true');
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escP); }, 0);
  panelEl.querySelector('button')?.focus();
}
function closePanel() {
  if (!panelEl) return; const el = panelEl; panelEl = null; el.classList.add('wb-out'); setTimeout(() => el.remove(), 200);
  document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escP);
  const pill = document.getElementById('ovpClock'); pill?.setAttribute('aria-expanded', 'false');
}
const outside = e => { if (panelEl && !panelEl.contains(e.target) && !e.target.closest('#ovpClock, .wb-pop')) closePanel(); };
const escP = e => { if (e.key === 'Escape' && !popEl) { closePanel(); document.getElementById('ovpClock')?.focus(); } };

function ringEl(frac, label, sub, cls = '') { return h('div', { class: 'wb-ring ' + cls, style: `--p:${Math.max(0, Math.min(1, frac))}` }, h('div', { class: 'wb-ring-in' }, h('b', {}, label), sub ? h('small', {}, sub) : null)); }
function sw(label, on, fn, hint) { return h('label', { class: 'wb-sw' }, h('input', { type: 'checkbox', checked: on, onchange: e => fn(e.target.checked) }), h('span', { class: 'wb-sw-ui', 'aria-hidden': 'true' }), h('span', {}, label, hint ? h('small', { class: 'meta' }, ' ' + hint) : null)); }
function selN(label, val, opts, fn) { return h('label', { class: 'wb-f' }, h('span', {}, label), h('select', { onchange: e => { const n = Number(e.target.value); fn(Number.isNaN(n) ? e.target.value : n); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val) }, l)))); }

function drawPanel() {
  if (!panelEl) return;
  const s = S(), d = today(), now = Date.now();
  const tabs = [['today', 'Today'], ['timer', 'Timer'], ['drills', 'Drills'], ['mind', 'Mind'], ['set', 'Settings']];
  const head = h('div', { class: 'wb-head' },
    h('div', {}, h('div', { class: 'kicker' }, 'Health companion'), h('h2', {}, 'Move & Mind')),
    h('button', { class: 'wb-x', type: 'button', 'aria-label': 'Close', onclick: closePanel }, '✕'));
  const tabBar = h('div', { class: 'wb-tabs', role: 'tablist' }, ...tabs.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(panelTab === k), class: panelTab === k ? 'on' : '', onclick: () => { panelTab = k; drawPanel(); } }, l)));
  let body;
  if (!s.on && panelTab === 'today') {
    body = h('div', { class: 'wb-hero' }, h('div', { class: 'wb-hero-art' }, figure('jacks'), figure('walk'), glass(.6)),
      h('p', { class: 'wb-lead' }, 'A friendly nudge to move, drink water and stay sharp while you work.'),
      h('ul', { class: 'wb-list' }, h('li', {}, `⏱ Break every ${s.breakMin} min with a fun drill`), h('li', {}, `💧 Water reminder every ${s.waterMin} min`), h('li', {}, `🚶 ${s.walkGoal}-minute daily walk goal`),
        h('li', {}, `👋 “Are you there?” check after ${s.idleMin} min without activity, with a quick brain teaser`), h('li', {}, '🌿 Little daily-life nudges, quiet at night')),
      h('button', { class: 'btn', type: 'button', onclick: () => { save({ on: true, onAt: Date.now(), waterNext: Date.now() + S().waterMin * 60000, nudgeNext: Date.now() + S().nudgeMin * 60000 }); startBreak(); confetti(panelEl); toast('Health companion on 💪'); } }, 'Turn on'),
      h('p', { class: 'wb-safe' }, 'Everything stays on this device. General wellbeing prompts, not medical advice.'));
  } else if (panelTab === 'today') {
    const ch = dayChallenge(), chDone = d.drills.filter(i => i === ch.d.id).length;
    const checks = d.checks.filter(c => c.ok); const avg = checks.length ? (checks.reduce((a, c) => a + c.ms, 0) / checks.length / 1000).toFixed(1) : null;
    body = h('div', {},
      h('div', { class: 'wb-rings' },
        ringEl(d.walk / s.walkGoal, `${d.walk}`, `of ${s.walkGoal} min walk`, 'walk'),
        ringEl(d.water / s.waterGoal, `${d.water}`, `of ${s.waterGoal} glasses`, 'water'),
        ringEl(Math.min(1, d.drills.length / 6), `${d.drills.length}`, 'drills', 'drill')),
      h('div', { class: 'wb-active' }, h('span', { class: 'wb-active-dot' + (window.__evdActiveOn?.() ? ' on' : '') }), h('span', {}, 'Active on Evidara today: ', h('b', {}, hm(activeMs()))), h('small', { class: 'meta' }, 'Counts only while you are using Evidara; stops when you switch tab or window.')),
      h('div', { class: 'wb-chips' }, h('span', { class: 'chip' }, `☕ ${d.breaks} break${d.breaks === 1 ? '' : 's'}`), h('span', { class: 'chip' }, `🔥 ${streak()}-day streak`),
        avg ? h('span', { class: 'chip' }, `🧠 ${avg} s avg answer`) : null, d.mood.length ? h('span', { class: 'chip' }, `Mood ${d.mood[d.mood.length - 1].v}`) : null),
      h('div', { class: 'wb-card wb-chal' + (d.challenge ? ' done' : '') }, h('div', { class: 'wb-chal-art' }, figure(ch.d.anim)),
        h('div', {}, h('div', { class: 'kicker' }, 'Today’s challenge'), h('b', {}, `${ch.sets} rounds of ${ch.d.name.toLowerCase()} ${ch.d.emoji}`),
          h('div', { class: 'wb-dots' }, ...Array.from({ length: ch.sets }, (_, i) => h('i', { class: i < chDone ? 'on' : '' }))),
          d.challenge ? h('p', { class: 'meta' }, '🏅 Challenge complete!') : h('button', { class: 'btn small', type: 'button', onclick: () => runDrill(ch.d) }, `Do round ${Math.min(chDone + 1, ch.sets)}`))),
      h('div', { class: 'wb-quick' },
        s.walkStart ? h('button', { class: 'btn small', type: 'button', onclick: endWalk }, `🏁 Finish walk (${mmss(now - s.walkStart)})`) : h('button', { class: 'btn small', type: 'button', onclick: startWalk }, '🚶 Start a walk'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { logToday(x => { x.water++; }); toast('💧 +1 glass'); } }, '💧 +1 glass'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => mystery() }, '🎁 Mystery drill'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => alertCheck() }, '🧠 Brain check')),
      week());
  } else if (panelTab === 'timer') {
    const run = !!s.breakEnd, paused = !!s.breakLeft, rem = run ? s.breakEnd - now : paused ? s.breakLeft : s.breakMin * 60000;
    const custom = h('input', { type: 'number', min: 1, max: 240, value: s.breakMin, 'aria-label': 'Custom minutes', class: 'wb-num' });
    body = h('div', { class: 'wb-timer' },
      ringEl(run || paused ? 1 - rem / (s.breakMin * 60000) : 0, mmss(rem), run ? 'until your break' : paused ? (s.autoPaused ? 'paused while you are away' : 'paused') : 'ready', 'big' + (run ? ' live' : '')),
      h('p', { class: 'meta' }, 'The timer counts time spent using Evidara: it pauses when you switch to another tab or window and carries on when you come back.'),
      h('div', { class: 'wb-presets' }, ...[20, 30, 45, 60, 90].map(m => h('button', { type: 'button', class: 'wb-pre' + (s.breakMin === m ? ' on' : ''), 'aria-pressed': String(s.breakMin === m), onclick: () => startBreak(m) }, `${m} min`))),
      h('div', { class: 'row', style: 'gap:8px;justify-content:center;align-items:center;flex-wrap:wrap' }, h('span', { class: 'meta' }, 'Custom'), custom, h('span', { class: 'meta' }, 'min'),
        h('button', { class: 'btn small', type: 'button', onclick: () => { const m = Math.round(Number(custom.value)); if (!(m >= 1 && m <= 240)) { toast('Choose 1 to 240 minutes'); return; } startBreak(m); } }, 'Start')),
      h('div', { class: 'wb-acts' },
        run || paused ? h('button', { class: 'btn small ghost', type: 'button', onclick: pauseBreak }, paused ? '▶ Resume' : '⏸ Pause') : h('button', { class: 'btn small', type: 'button', onclick: () => startBreak() }, `▶ Start ${s.breakMin} min`),
        run || paused ? h('button', { class: 'btn small ghost', type: 'button', onclick: resetBreak }, '↺ Reset') : null,
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { save({ breakEnd: 0, breakLeft: 0 }); breakPop(); } }, 'Break now')),
      h('div', { class: 'wb-card' }, h('b', {}, '🚶 Walk'), h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px' },
        selN('Daily goal', s.walkGoal, [[30, '30 min'], [45, '45 min'], [60, '60 min'], [90, '90 min']], v => { save({ walkGoal: v }); refreshPanel(); }),
        s.walkStart ? h('button', { class: 'btn small', type: 'button', onclick: endWalk }, `🏁 Finish (${mmss(now - s.walkStart)})`) : h('button', { class: 'btn small', type: 'button', onclick: startWalk }, 'Start walk'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { logToday(x => { x.walk += 10; }); toast('+10 min walk logged'); } }, '+10 min'))));
  } else if (panelTab === 'drills') {
    body = h('div', {}, h('div', { class: 'row', style: 'gap:8px;margin-bottom:10px;flex-wrap:wrap' }, h('button', { class: 'btn small', type: 'button', onclick: mystery }, '🎁 Mystery drill'), h('span', { class: 'meta' }, 'Tap any card to start. Stop if anything hurts.')),
      h('div', { class: 'wb-grid' }, ...DRILLS.map(x => h('button', { class: 'wb-dcard', type: 'button', onclick: () => { closePanel(); runDrill(x); } },
        figure(x.anim), h('b', {}, `${x.emoji} ${x.name}`), h('small', { class: 'meta' }, x.reps ? `${x.reps} reps` : x.secs ? `${x.secs >= 60 ? Math.round(x.secs / 60) + ' min' : x.secs + ' s'}` : x.walk ? 'walk timer' : 'camera')))));
  } else if (panelTab === 'mind') {
    const recent = d.checks.slice(-6).reverse();
    body = h('div', {},
      h('div', { class: 'wb-card' }, h('b', {}, 'How are you feeling?'), h('div', { class: 'wb-moods' }, ...MOODS.map(([e, l]) => h('button', { class: 'wb-mood', type: 'button', 'aria-label': l, title: l, onclick: () => { logToday(x => { x.mood.push({ v: e, at: Date.now() }); }); toast(`Mood ${e} logged`); if (MOODS.findIndex(m => m[0] === e) <= 1) setTimeout(() => nudgePop(), 300); } }, e))),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { closePanel(); selfie(); } }, '🤳 Selfie mood booster')),
      h('div', { class: 'wb-card' }, h('b', {}, '🧠 Alertness check'), h('p', { class: 'meta' }, 'Five kinds of quick question: maths, colour clash, sequences, spot-the-odd-one and memory.'),
        h('button', { class: 'btn small', type: 'button', onclick: () => alertCheck() }, 'Start a check'),
        recent.length ? h('ul', { class: 'wb-hist' }, ...recent.map(c => h('li', {}, `${c.ok ? '✓' : '✗'} ${(c.ms / 1000).toFixed(1)} s · ${new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`))) : null),
      h('div', { class: 'wb-card' }, h('b', {}, '🌿 A nudge right now'), h('button', { class: 'btn small ghost', type: 'button', onclick: nudgePop }, 'Give me one')));
  } else {
    body = h('div', { class: 'wb-set' },
      sw('Health companion on', s.on, v => { save({ on: v, onAt: Date.now() }); if (v && !S().breakEnd) startBreak(); refreshPanel(); }, '(reminders below)'),
      selN('Water reminder', s.waterMin, [[0, 'Off'], [30, 'Every 30 min'], [45, 'Every 45 min'], [60, 'Every 60 min'], [90, 'Every 90 min']], v => save({ waterMin: v, waterNext: v ? Date.now() + v * 60000 : 0 })),
      selN('Water goal', s.waterGoal, [6, 7, 8, 9, 10, 12].map(n => [n, `${n} glasses`]), v => { save({ waterGoal: v }); refreshPanel(); }),
      sw('“Are you there?” check', s.idleOn, v => save({ idleOn: v })),
      selN('…after no activity for', s.idleMin, [[5, '5 min'], [10, '10 min'], [15, '15 min'], [20, '20 min'], [30, '30 min']], v => save({ idleMin: v })),
      sw('Daily-life nudges', s.nudgeOn, v => save({ nudgeOn: v, nudgeNext: v ? Date.now() + S().nudgeMin * 60000 : 0 })),
      selN('Nudge every', s.nudgeMin, [[30, '30 min'], [60, '60 min'], [90, '90 min'], [120, '2 hours']], v => save({ nudgeMin: v, nudgeNext: Date.now() + v * 60000 })),
      h('label', { class: 'wb-f' }, h('span', {}, 'Walk-goal reminder at'), h('input', { type: 'time', value: s.walkRemind, onchange: e => save({ walkRemind: e.target.value, walkReminded: '' }) })),
      sw('Quiet at night (10 pm – 7 am)', s.quiet, v => save({ quiet: v })),
      sw('Sound', s.sound, v => save({ sound: v })), sw('Vibrate (phones)', s.vibrate, v => { save({ vibrate: v }); if (v) buzz(120); }),
      'Notification' in window ? sw('Notify me when this tab is in the background', s.notify && Notification.permission === 'granted', async v => {
        if (v && Notification.permission !== 'granted') { const p = await Notification.requestPermission().catch(() => 'denied'); if (p !== 'granted') { toast('Notifications are blocked in this browser'); refreshPanel(); return; } }
        save({ notify: v }); }) : null,
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:8px' },
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { if (confirm('Clear your Move & Mind history on this device?')) { localStorage.removeItem(LK); refreshPanel(); } } }, 'Clear history')),
      h('p', { class: 'wb-safe' }, 'Stored only on this device. These are general wellbeing prompts, not medical advice; talk to a clinician about exercise if you have a health condition.'));
  }
  panelEl.replaceChildren(h('div', { class: 'wb-panel-card' }, head, tabBar, h('div', { class: 'wb-body' }, body)));
}
function week() {
  const all = LOG(), days = [];
  for (let i = 6; i >= 0; i--) { const dt = new Date(); dt.setDate(dt.getDate() - i); const x = all[dayKey(dt)] || {}; days.push({ l: dt.toLocaleDateString([], { weekday: 'narrow' }), walk: x.walk || 0, n: (x.drills || []).length, mood: (x.mood || []).slice(-1)[0]?.v || '' }); }
  const max = Math.max(S().walkGoal, ...days.map(d => d.walk));
  return h('div', { class: 'wb-week', 'aria-label': 'Last 7 days: walking minutes and moods' },
    ...days.map(d => h('div', { class: 'wb-day', title: `${d.walk} min walk · ${d.n} drills` }, h('span', { class: 'wb-mood-s' }, d.mood), h('div', { class: 'wb-bar' }, h('i', { style: `height:${Math.round(100 * d.walk / max)}%` })), h('small', {}, d.l))));
}
function mystery() {
  const d = pick(DRILLS);
  const flip = h('div', { class: 'wb-flip' }, h('div', { class: 'wb-flip-in' }, h('div', { class: 'wb-face-f' }, '🎁'), h('div', { class: 'wb-face-b' }, figure(d.anim), h('b', {}, `${d.emoji} ${d.name}`))));
  pop({ kind: 'mystery', title: 'Mystery drill!', art: flip, body: [h('p', { class: 'meta' }, d.how)],
    actions: [{ label: 'Let’s go', run: c => { c(); closePanel(); runDrill(d); } }, { label: 'Another', ghost: true, run: c => { c(); mystery(); } }] });
  setTimeout(() => flip.classList.add('on'), calm() ? 0 : 500);
}

// test hook (used by the local browser tests only)
export const __t = { breakPop, waterPop, nudgePop, idlePop, alertCheck, walkRemindPop, question, S, save, today };
