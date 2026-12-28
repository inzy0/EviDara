// @ts-check
/* Sunset to sunrise: every colour, timing and line of text for the scroll section lives here.
   One progress value p (0 at the top of the section, 1 at the bottom) drives everything; each keyframe list
   below is sampled at p with smooth interpolation, so editing a stop moves only its own stretch of the shot.

   How to edit
   - Length: LENGTH_VH (desktop / phone). The section is that tall; the stage stays pinned for all but one screen.
   - Colours: PALETTE stops (hex). Sunrise is its own set of stops, not the sunset reversed.
   - Sun and moon paths: SUN / MOON stops. x is a fraction of half the screen width (-1 left edge, 1 right edge);
     y is the height above the horizon in screen heights.
   - Text: MOMENTS. `at` is [start, fully in, start leaving, gone] in progress units.
   The horizon pulse is a decorative rhythm, not a reading of anything. */

/** @typedef {{ p: number, zenith: string, horizon: string, glow: string, water: string, cloudLit: string, cloudShade: string, line: string }} PaletteStop */
/** @typedef {{ p: number, stars: number, starEdge: number, mist: number, cloud: number, pulseAmp: number, pulseRate: number, lineGlow: number, rise: number }} ScalarStop */
/** @typedef {{ p: number, x: number, y: number }} PathStop */
/** @typedef {{ p: number, x: number, y: number, a: number }} MoonStop */
/** @typedef {{ id: string, eyebrow: string, lines: string[], body: string, align: 'left' | 'right', at: [number, number, number, number] }} Moment */

/** Section length in viewport heights. */
export const LENGTH_VH = { desktop: 450, phone: 320 };
/** ScrollTrigger scrub smoothing, in seconds. */
export const SCRUB = 0.8;
/** Horizon height: screen-height units below the centre (0 = middle of the screen). */
export const HORIZON = { desktop: -0.1, phone: -0.04 };

/** @type {PaletteStop[]} */
export const PALETTE = [
  // golden hour: low sun on the left, amber and coral, long glints
  { p: 0.00, zenith: '#46669a', horizon: '#f5b46e', glow: '#ffd08a', water: '#5e4436', cloudLit: '#ffd7a2', cloudShade: '#8c6c7a', line: '#ffe0b0' },
  { p: 0.10, zenith: '#34477c', horizon: '#f29d5e', glow: '#ffb870', water: '#553a30', cloudLit: '#ffc08c', cloudShade: '#7c5872', line: '#ffd29a' },
  // sunset: crimson to violet, the first stars
  { p: 0.18, zenith: '#29356a', horizon: '#ea7c4e', glow: '#ff9c5c', water: '#48302e', cloudLit: '#ffa07c', cloudShade: '#6a4666', line: '#ffc08a' },
  { p: 0.27, zenith: '#262b5e', horizon: '#c84c4c', glow: '#ff6e4c', water: '#38222e', cloudLit: '#f27e6c', cloudShade: '#4c3258', line: '#ff9e7c' },
  { p: 0.35, zenith: '#1c1f4c', horizon: '#7c3c6c', glow: '#b6526c', water: '#24182c', cloudLit: '#a2526c', cloudShade: '#2c2242', line: '#e88aa0' },
  // night: deep indigo, never pure black
  { p: 0.48, zenith: '#0f1332', horizon: '#20264f', glow: '#2c315c', water: '#0d1126', cloudLit: '#3c4272', cloudShade: '#151a38', line: '#8f9ad0' },
  { p: 0.62, zenith: '#0e1232', horizon: '#232b5a', glow: '#2c3462', water: '#0d1128', cloudLit: '#3c4474', cloudShade: '#161b3a', line: '#8f9ad0' },
  // first light: a thin cool-blue band, then rose
  { p: 0.70, zenith: '#18224c', horizon: '#5f88b8', glow: '#92b6d8', water: '#1e2c46', cloudLit: '#8ca8ca', cloudShade: '#2c3658', line: '#c8dcf2' },
  { p: 0.76, zenith: '#26366c', horizon: '#e2a4aa', glow: '#f4baaa', water: '#3c3c56', cloudLit: '#f2b6b2', cloudShade: '#4c4c6c', line: '#ffd2c4' },
  // sunrise on the right: peach, pale gold, clear blue
  { p: 0.82, zenith: '#3e5e96', horizon: '#f7c6a2', glow: '#ffe2b2', water: '#5c6c86', cloudLit: '#ffe4c6', cloudShade: '#7c7c98', line: '#fff0d6' },
  { p: 0.91, zenith: '#6292c8', horizon: '#fadcb8', glow: '#fff0cc', water: '#7c98b6', cloudLit: '#fff4de', cloudShade: '#a2acc2', line: '#fff6e2' },
  { p: 1.00, zenith: '#80b2e2', horizon: '#f5e7cd', glow: '#fff6dc', water: '#9ab8d2', cloudLit: '#ffffff', cloudShade: '#bac6d8', line: '#fffaf0' },
];

/** Scalars: star amount; starEdge = height (0 horizon … 1 top) below which stars have faded; mist; cloud cover;
    horizon pulse amplitude (screen heights) and rate (beats per second); line glow; rise = the peak the sun lifts out of.
    @type {ScalarStop[]} */
export const SCALARS = [
  { p: 0.00, stars: 0.00, starEdge: 0.0, mist: 0.04, cloud: 0.75, pulseAmp: 0.018, pulseRate: 1.10, lineGlow: 0.90, rise: 0 },
  { p: 0.18, stars: 0.00, starEdge: 0.0, mist: 0.08, cloud: 0.80, pulseAmp: 0.020, pulseRate: 1.00, lineGlow: 0.90, rise: 0 },
  { p: 0.27, stars: 0.18, starEdge: 0.0, mist: 0.14, cloud: 0.70, pulseAmp: 0.015, pulseRate: 0.80, lineGlow: 0.80, rise: 0 },
  { p: 0.35, stars: 0.55, starEdge: 0.0, mist: 0.24, cloud: 0.55, pulseAmp: 0.009, pulseRate: 0.55, lineGlow: 0.65, rise: 0 },
  { p: 0.48, stars: 1.00, starEdge: 0.0, mist: 0.50, cloud: 0.40, pulseAmp: 0.0025, pulseRate: 0.25, lineGlow: 0.40, rise: 0 },
  { p: 0.62, stars: 1.00, starEdge: 0.0, mist: 0.55, cloud: 0.42, pulseAmp: 0.0022, pulseRate: 0.25, lineGlow: 0.40, rise: 0 },
  { p: 0.70, stars: 0.75, starEdge: 0.35, mist: 0.48, cloud: 0.50, pulseAmp: 0.006, pulseRate: 0.50, lineGlow: 0.60, rise: 0 },
  { p: 0.76, stars: 0.35, starEdge: 0.65, mist: 0.40, cloud: 0.58, pulseAmp: 0.010, pulseRate: 0.75, lineGlow: 0.80, rise: 0.15 },
  { p: 0.82, stars: 0.06, starEdge: 0.92, mist: 0.32, cloud: 0.62, pulseAmp: 0.014, pulseRate: 0.95, lineGlow: 0.95, rise: 1 },
  { p: 0.90, stars: 0.00, starEdge: 1.0, mist: 0.22, cloud: 0.55, pulseAmp: 0.013, pulseRate: 1.00, lineGlow: 0.75, rise: 0.3 },
  { p: 1.00, stars: 0.00, starEdge: 1.0, mist: 0.12, cloud: 0.45, pulseAmp: 0.012, pulseRate: 1.00, lineGlow: 0.60, rise: 0 },
];

/** Sun: sets on the left, rises on the right. Below the horizon its position only steers the sky glow.
    @type {PathStop[]} */
export const SUN = [
  { p: 0.00, x: -0.56, y: 0.20 },
  { p: 0.18, x: -0.50, y: 0.075 },
  { p: 0.30, x: -0.47, y: 0.0 },
  { p: 0.36, x: -0.46, y: -0.07 },
  { p: 0.48, x: -0.2, y: -0.3 },
  { p: 0.62, x: 0.48, y: -0.16 },
  { p: 0.74, x: 0.52, y: -0.06 },
  { p: 0.83, x: 0.54, y: 0.0 },
  { p: 0.91, x: 0.55, y: 0.075 },
  { p: 1.00, x: 0.56, y: 0.18 },
];
/** Sun radius in screen heights. */
export const SUN_R = 0.045;

/** Moon: a soft disc that crosses the night sky. a = visibility.
    @type {MoonStop[]} */
export const MOON = [
  { p: 0.30, x: 0.42, y: 0.05, a: 0 },
  { p: 0.40, x: 0.30, y: 0.2, a: 1 },
  { p: 0.52, x: 0.05, y: 0.32, a: 1 },
  { p: 0.66, x: -0.22, y: 0.26, a: 0.85 },
  { p: 0.76, x: -0.34, y: 0.2, a: 0 },
];

/** The four moments. Real Evidara copy (from the landing page and app), no invented figures.
    @type {Moment[]} */
export const MOMENTS = [
  { id: 'dusk', eyebrow: 'Dusk', lines: ['A question,', 'at the end of the day.'],
    body: 'Ask it in plain words. Evidara searches 24 open sources for the studies that answer it.',
    align: 'right', at: [0.0, 0.0, 0.17, 0.23] },
  { id: 'night', eyebrow: 'Night', lines: ['It keeps reading', 'while you are away.'],
    body: 'Every two hours Evidara sweeps Europe PMC for new reviews and trials, and links each to the conditions it names.',
    align: 'left', at: [0.37, 0.42, 0.55, 0.61] },
  { id: 'first-light', eyebrow: 'First light', lines: ['Every citation,', 'looked up.'],
    body: 'Fabricated DOIs, wrong papers, retractions and mis-copied years are flagged before you rely on them.',
    align: 'left', at: [0.64, 0.68, 0.75, 0.8] },
  { id: 'sunrise', eyebrow: 'Sunrise', lines: ['The evidence,', 'ready when you are.'],
    body: 'Each paper read against eight quality domains, every number traced to its record.',
    align: 'left', at: [0.84, 0.88, 1.01, 1.02] },
];

/** Rendering budget. */
export const PERF = { maxDprDesktop: 1.5, maxDprWeak: 1.0, slowFrameMs: 22, sampleFrames: 45 };

/* ---------------------------------------------------------------- sampling helpers */
const smooth = t => t * t * (3 - 2 * t);
/** @param {string} h */
export const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
/** Find the two stops around p and the eased mix between them.
    @template {{p:number}} T @param {T[]} stops @param {number} p @returns {[T, T, number]} */
export function around(stops, p) {
  if (p <= stops[0].p) return [stops[0], stops[0], 0];
  for (let i = 1; i < stops.length; i++) if (p <= stops[i].p) {
    const a = stops[i - 1], b = stops[i];
    return [a, b, smooth((p - a.p) / Math.max(1e-6, b.p - a.p))];
  }
  const z = stops[stops.length - 1]; return [z, z, 0];
}
/** Palette at p, as [r,g,b] 0..1 per key. @param {number} p */
export function paletteAt(p) {
  const [a, b, t] = around(PALETTE, p), out = /** @type {Record<string, number[]>} */ ({});
  for (const k of ['zenith', 'horizon', 'glow', 'water', 'cloudLit', 'cloudShade', 'line']) {
    const x = hexRgb(/** @type {any} */ (a)[k]), y = hexRgb(/** @type {any} */ (b)[k]);
    out[k] = x.map((v, i) => v + (y[i] - v) * t);
  }
  return out;
}
/** Numeric stops at p. @template {{p:number}} T @param {T[]} stops @param {number} p @returns {T} */
export function numAt(stops, p) {
  const [a, b, t] = around(stops, p), out = /** @type {any} */ ({});
  for (const k of Object.keys(a)) out[k] = /** @type {any} */ (a)[k] + (/** @type {any} */ (b)[k] - /** @type {any} */ (a)[k]) * t;
  return out;
}
/** WCAG relative luminance of an [r,g,b] 0..1 colour. @param {number[]} c */
export const luminance = c => { const l = c.map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
/** @param {number} a @param {number} b */
export const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export const INK_LIGHT = '#fbf6ee', INK_DARK = '#17110c';
