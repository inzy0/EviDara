// Shared state: themes, profile, personalisation variables, quota line.
import { h, store } from './util.js';
import { domainByCode } from './ids.js';
import * as P from './prompts.js';
import * as Lib from './library.js';
import { fxSettings, setFx, refreshFx } from './anim.js';

// ---------------- themes ----------------
export const THEMES = [
  ['espresso', 'Espresso', 'The home page look: espresso brown, ivory and champagne, Instrument Sans.', 'linear-gradient(135deg,#0d0907,#3a2618 55%,#e0a86a)'],
  ['glass', 'Studio glass', 'Mac-style desktop: frosted sidebar and windows, a dock on phones, system font.', 'linear-gradient(135deg,#0e1531,#3d8bff 55%,#a78bfa)'],
  ['glasslight', 'Studio glass light', 'The Mac-style desktop in daylight: pale wallpaper, white frosted windows.', 'linear-gradient(135deg,#f4f7fd,#9cc4ff 55%,#c9b8ff)'],
  ['room', 'Reading room', 'Warm ink neutrals and one coral accent. Quiet chrome, Geist type.', 'linear-gradient(135deg,#161513,#262421 62%,#E8573B)'],
  ['bloom', 'Bloom', 'Teal to plum, coral and orchid. Wide display type.', 'linear-gradient(135deg,#3F567F,#412653 60%,#E0563F)'],
  ['midnight', 'Midnight', 'Modern deep indigo, cyan and violet glass.', 'linear-gradient(135deg,#0b1020,#7c8cff 55%,#22d3ee)'],
  ['dawn', 'Dawn', 'Warm modern light: coral, rose and amber.', 'linear-gradient(135deg,#fff7f3,#ff6b5e 55%,#c2487a)'],
  ['ink', 'Ink', 'Editorial paper, serif headlines.', 'linear-gradient(135deg,#f3ede2,#b4442c)'],
  ['pulse', 'Pulse', 'Dark lab, neon mint and violet.', 'linear-gradient(135deg,#0a0e13,#7a5cff 60%,#39ffb6)'],
  ['saffron', 'Saffron', 'Warm Indian palette, Devanagari-ready fonts.', 'linear-gradient(135deg,#fff5e6,#e86a1f 60%,#8c1c3a)'],
  ['clinic', 'Clinic', 'Clean white and teal.', 'linear-gradient(135deg,#ffffff,#0e7c86)'],
];
const PALETTE_NOTE = { espresso: 'espresso brown #0d0907 with ivory text, champagne #e0a86a and a small green light', glasslight: 'pale blue-white with soft blue #1F6FE5, lilac and mint light, white frosted glass', glass: 'deep navy with soft blue #3D8BFF, violet and teal light, frosted glass', room: 'warm ink neutrals with one coral accent #E8573B', bloom: 'teal, plum, coral #E0563F and orchid #D174D2', midnight: 'deep indigo, cyan and violet', dawn: 'coral, rose and amber on warm white', ink: 'cream paper, ink black and brick red', pulse: 'near-black, neon mint and violet', saffron: 'saffron orange, maroon and deep teal', clinic: 'white, teal and navy', custom: 'your own chosen colours' };
const FONT_NOTE = { espresso: 'Instrument Sans, bold and slightly condensed', glasslight: 'the system font (SF Pro on a Mac, Segoe UI on Windows)', glass: 'the system font (SF Pro on a Mac, Segoe UI on Windows)', room: 'Geist with Geist Mono for figures', bloom: 'wide geometric display type (Unbounded) with Red Hat Text', midnight: 'Space Grotesk with Manrope', dawn: 'Sora headlines with Manrope', ink: 'Fraunces serif headlines with Inter Tight', pulse: 'Space Grotesk with JetBrains Mono details', saffron: 'Yatra One display with Mukta', clinic: 'Sora headlines with Manrope', custom: 'your chosen font pairing' };

// ---- custom theme builder ----
const FONT_PAIRS = {
  unbounded: ['"Unbounded", system-ui, sans-serif', '"Red Hat Text", system-ui, sans-serif', 'Unbounded + Red Hat Text'],
  space: ['"Space Grotesk", system-ui, sans-serif', '"Manrope", system-ui, sans-serif', 'Space Grotesk + Manrope'],
  sora: ['"Sora", system-ui, sans-serif', '"Manrope", system-ui, sans-serif', 'Sora + Manrope'],
  fraunces: ['"Fraunces", Georgia, serif', '"Inter Tight", system-ui, sans-serif', 'Fraunces + Inter Tight'],
  yatra: ['"Yatra One", "Mukta", serif', '"Mukta", system-ui, sans-serif', 'Yatra One + Mukta'],
};
export const ACCENT_PRESETS = ['#E0563F', '#7c8cff', '#ff6b5e', '#0e7c86', '#39ffb6', '#e86a1f', '#c2487a', '#22d3ee', '#a855f7', '#f2a541', '#2563eb', '#10b981'];
export const customCfg = () => store.get('customTheme', { mode: 'dark', accent: '#7c8cff', accent2: '#22d3ee', radius: 18, font: 'space' });
const CUSTOM_PROPS = ['--accent', '--accent-2', '--accent-3', '--deep', '--petal-a', '--petal-b', '--petal-c', '--bg', '--bg-grad', '--surface', '--surface-2', '--line', '--text', '--muted', '--frame', '--radius', '--font-display', '--font-body'];
function clearCustomInline() { const s = document.documentElement.style; CUSTOM_PROPS.forEach(p => s.removeProperty(p)); s.colorScheme = ''; delete document.documentElement.dataset.mode; }
export function applyCustom(c = customCfg()) {
  const r = document.documentElement, S = (k, v) => r.style.setProperty(k, v);
  const a = c.accent || '#7c8cff', a2 = c.accent2 || '#22d3ee', dark = c.mode !== 'light';
  r.dataset.mode = dark ? 'dark' : 'light'; r.style.colorScheme = dark ? 'dark' : 'light';
  S('--accent', a); S('--accent-2', a2); S('--accent-3', `color-mix(in srgb, ${a} 55%, ${a2})`);
  S('--petal-a', a); S('--petal-b', a2); S('--petal-c', `color-mix(in srgb, ${a} 50%, ${a2})`);
  if (dark) {
    S('--bg', `color-mix(in srgb, ${a2} 8%, #0e0e16)`);
    S('--bg-grad', `radial-gradient(95% 85% at 0% 0%, color-mix(in srgb, ${a2} 42%, transparent) 0%, transparent 55%), radial-gradient(85% 80% at 100% 100%, color-mix(in srgb, ${a} 36%, transparent) 0%, transparent 60%), linear-gradient(145deg, color-mix(in srgb, ${a2} 16%, #0e0e16) 0%, #0e0e16 100%)`);
    S('--deep', `color-mix(in srgb, ${a2} 40%, #0b0b12)`); S('--frame', 'rgba(255,255,255,.04)');
    S('--surface', 'rgba(255,255,255,.07)'); S('--surface-2', 'rgba(255,255,255,.12)'); S('--line', 'rgba(255,255,255,.2)');
    S('--text', '#ffffff'); S('--muted', 'rgba(255,255,255,.72)');
  } else {
    S('--bg', `color-mix(in srgb, ${a} 5%, #ffffff)`);
    S('--bg-grad', `radial-gradient(72% 62% at 100% 0%, color-mix(in srgb, ${a} 22%, transparent) 0%, transparent 60%), radial-gradient(60% 60% at 0% 100%, color-mix(in srgb, ${a2} 16%, transparent) 0%, transparent 60%), linear-gradient(160deg, #ffffff 0%, color-mix(in srgb, ${a2} 8%, #ffffff) 100%)`);
    S('--deep', `color-mix(in srgb, ${a2} 55%, #2a1420)`); S('--frame', 'rgba(0,0,0,.03)');
    S('--surface', '#ffffff'); S('--surface-2', `color-mix(in srgb, ${a} 8%, #ffffff)`); S('--line', 'rgba(20,20,30,.14)');
    S('--text', '#161620'); S('--muted', '#5b5b6b');
  }
  S('--radius', (Number(c.radius) || 18) + 'px');
  const fp = FONT_PAIRS[c.font] || FONT_PAIRS.space; S('--font-display', fp[0]); S('--font-body', fp[1]);
  store.set('customTheme', c);
}
// 'auto' (the default) is Espresso, the home page's palette (v123); before v123 it followed the device with Studio glass.
const lightMQ = matchMedia('(prefers-color-scheme: light)');
export const resolveTheme = id => id === 'auto' ? 'espresso' : id;
export function applyTheme(id) { const r = resolveTheme(id); document.documentElement.dataset.theme = r; store.set('theme', id); if (r === 'custom') applyCustom(); else clearCustomInline(); refreshFx(); }
// Default for a first visit: Match device. A theme someone picked (or that was saved before) is kept.
applyTheme(store.get('theme', 'auto'));
lightMQ.addEventListener('change', () => { if (store.get('theme', 'auto') === 'auto') { applyTheme('auto'); if (!panel.hidden) renderThemePanel(); } });

const panel = document.getElementById('themesPanel');
const AUTO_THEME = ['auto', 'Default', 'The Evidara default: Espresso, the same colours as the home page.', 'linear-gradient(135deg,#0d0907,#3a2618 55%,#e0a86a)'];
function renderThemePanel() {
  const fx = fxSettings(), cur = theme(), c = customCfg(), saved = store.get('theme', 'auto');
  const seg = (label, key, opts) => h('div', { class: 'fxrow' }, h('span', { class: 'meta' }, label), h('div', { class: 'seg small' }, ...opts.map(([v, l]) => h('button', { type: 'button', class: String(fx[key]) === String(v) ? 'on' : '', onclick: e => { setFx({ [key]: v }); fx[key] = v; e.currentTarget.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, l))));
  const range = (label, key, min, max, step) => { const i = h('input', { type: 'range', min, max, step, value: String(fx[key] ?? 1), 'aria-label': label }); i.addEventListener('input', () => setFx({ [key]: Number(i.value) })); return h('div', { class: 'fxrow' }, h('span', { class: 'meta' }, label), i); };
  // custom builder controls
  const setCustom = patch => { const next = { ...customCfg(), ...patch }; applyCustom(next); if (theme() !== 'custom') applyTheme('custom'); renderThemePanel(); };
  const modeSeg = h('div', { class: 'seg small' }, ...[['dark', 'Dark'], ['light', 'Light']].map(([v, l]) => h('button', { type: 'button', class: (cur === 'custom' && c.mode === v) ? 'on' : '', onclick: () => setCustom({ mode: v }) }, l)));
  const swatches = (which) => h('div', { class: 'tb-swatches' }, ...ACCENT_PRESETS.map(col => h('button', { type: 'button', class: 'tb-sw' + (cur === 'custom' && c[which] === col ? ' on' : ''), style: `background:${col}`, title: col, onclick: () => setCustom({ [which]: col }) })));
  const colorIn = (which) => { const i = h('input', { type: 'color', class: 'tb-color', value: c[which] || '#7c8cff', 'aria-label': which }); i.addEventListener('input', () => setCustom({ [which]: i.value })); return i; };
  const radius = h('input', { type: 'range', min: '0', max: '28', step: '2', value: String(c.radius ?? 18), 'aria-label': 'Corner radius' }); radius.addEventListener('input', () => setCustom({ radius: Number(radius.value) }));
  const fontSel = h('select', {}, ...Object.entries(FONT_PAIRS).map(([k, v]) => h('option', { value: k, selected: c.font === k }, v[2]))); fontSel.addEventListener('change', () => setCustom({ font: fontSel.value }));

  panel.replaceChildren(
    h('div', { class: 'tb-section' }, 'Look'),
    seg('Style', 'look', [['cinema', 'Cinema'], ['field', 'Atlas field'], ['modern', 'Modern 3D'], ['classic', 'Classic']]),
    h('div', { class: 'tb-section' }, 'Theme templates'),
    h('div', { class: 'tb-presets' }, ...[AUTO_THEME, ...THEMES].map(([id, name, desc, sw]) => h('button', { class: 'tb-preset' + ((saved === 'auto' ? id === 'auto' : cur === id) ? ' on' : ''), type: 'button', title: desc, onclick: () => { applyTheme(id); renderThemePanel(); } },
      h('span', { class: 'sw', style: `background:${sw}` }), h('span', {}, h('b', {}, name))))),
    h('div', { class: 'tb-section' }, 'Make your own' + (cur === 'custom' ? ' · active' : '')),
    h('div', { class: 'tb-row' }, h('span', {}, 'Base'), modeSeg),
    h('div', { class: 'tb-row' }, h('span', {}, 'Accent'), colorIn('accent')), swatches('accent'),
    h('div', { class: 'tb-row' }, h('span', {}, 'Secondary'), colorIn('accent2')), swatches('accent2'),
    h('div', { class: 'tb-row' }, h('span', {}, 'Corners'), radius),
    h('div', { class: 'tb-row' }, h('span', {}, 'Fonts'), fontSel),
    h('div', { class: 'tb-section' }, 'Motion & effects'),
    seg('Background', 'style', [['aurora', 'Aurora'], ['waves', 'Waves'], ['beams', 'Beams'], ['orbs', 'Orbs'], ['particles', 'Particles'], ['mesh', 'Mesh']]),
    seg('Motion', 'motion', [['full', 'Full'], ['calm', 'Calm'], ['off', 'Off']]),
    seg('Card entrance', 'reveal', [['rise', 'Rise'], ['zoom', 'Zoom'], ['slide', 'Slide'], ['fade', 'Fade'], ['off', 'Off']]),
    seg('Cursor glow', 'glow', [[true, 'On'], [false, 'Off']]),
    range('Colour intensity', 'intensity', '0.4', '1.6', '0.1'),
    range('Parallax depth', 'parallax', '0', '2.5', '0.1'));
}
document.getElementById('themeBtn').addEventListener('click', () => { panel.hidden = !panel.hidden; if (!panel.hidden) renderThemePanel(); });
document.addEventListener('click', e => { if (!panel.hidden && !panel.contains(e.target) && !e.target.closest('#themeBtn')) panel.hidden = true; });


// ---------------- profile ----------------
export const profile = () => store.get('profile', { name: '', domain: 'CARD', id: '', audience: 'clinicians', platform: 'reel', tone: 'calm', follows: [] });
export const theme = () => document.documentElement.dataset.theme;

export function vars(extra = {}) {
  const pr = profile(); const d = domainByCode(pr.domain);
  return { specialty: d ? d[1] : '', topic: d ? d[1].toLowerCase() : 'health research', audience: P.AUDIENCES[pr.audience], tone: P.TONES[pr.tone],
    platformId: pr.platform, palette: PALETTE_NOTE[theme()], fontNote: FONT_NOTE[theme()], year: new Date().getFullYear(), design: 'study', question: 'what works?', ...extra };
}

export function updateQuotaLine() {
  const q = k => Lib.quota(k).left;
  document.getElementById('quotaLine').textContent = `Listening & watching: unlimited · Creating today: ${q('video')} videos · ${q('image')} images left · ${Lib.resetNote()}`;
}


// ---------------- bloom art (original SVG, drawn in code) ----------------
export function bloomSVG() {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 600 700'); s.setAttribute('aria-hidden', 'true');
  const u = 'b' + Math.random().toString(36).slice(2, 8);
  s.innerHTML = `<defs>
    <radialGradient id="${u}pa" cx="50%" cy="20%" r="80%"><stop offset="0" style="stop-color:var(--petal-b)"/><stop offset=".55" style="stop-color:var(--petal-a)"/><stop offset="1" style="stop-color:var(--petal-c)" stop-opacity=".2"/></radialGradient>
    <radialGradient id="${u}pb" cx="40%" cy="70%" r="80%"><stop offset="0" stop-color="#ffb36b"/><stop offset=".45" style="stop-color:var(--petal-a)"/><stop offset="1" style="stop-color:var(--deep)" stop-opacity=".1"/></radialGradient>
    <radialGradient id="${u}pc" cx="60%" cy="30%" r="80%"><stop offset="0" style="stop-color:var(--petal-b)"/><stop offset="1" style="stop-color:var(--petal-c)" stop-opacity=".3"/></radialGradient>
    <filter id="${u}soft"><feGaussianBlur stdDeviation="1.2"/></filter></defs>
    <g filter="url(#${u}soft)">
      <path d="M300 40 C420 60 520 170 470 300 C440 380 360 360 330 300 C300 230 220 120 300 40Z" fill="url(#${u}pa)"/>
      <path d="M170 260 C250 230 320 300 300 400 C285 480 210 540 150 500 C90 460 90 300 170 260Z" fill="url(#${u}pb)"/>
      <path d="M360 380 C450 360 520 430 500 520 C480 610 400 650 350 600 C300 550 300 400 360 380Z" fill="url(#${u}pc)"/>
      <path d="M300 300 C305 420 290 560 300 700" style="stroke:var(--petal-c)" stroke-width="10" fill="none" opacity=".6"/>
      <path d="M330 420 C340 500 330 600 335 700" style="stroke:var(--petal-c)" stroke-width="7" fill="none" opacity=".45"/>
    </g>`;
  return s;
}

