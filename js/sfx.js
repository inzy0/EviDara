// Tiny reel sound effects — generated live with the Web Audio API. Free, no files, a few bytes. Subtle by design.
// Respects a per-device mute toggle (store 'reelSfx') and the OS "reduce motion" preference. Needs a user gesture first
// (reels advance on tap, which provides it); auto-advance tones simply stay silent until the viewer interacts once.
import { store } from './util.js';
let ctx = null;
export const sfxOn = () => { try { return store.get('reelSfx', true) !== false; } catch { return true; } };
const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
function ac() { try { if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); return ctx; } catch { return null; } }
function tone(freq, dur, type = 'sine', gain = 0.04, at = 0) {
  if (!sfxOn() || reduced()) return;
  const c = ac(); if (!c) return;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = freq; o.connect(g); g.connect(c.destination);
  const t = c.currentTime + at;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.start(t); o.stop(t + dur + 0.02);
}
// Soft whoosh when a slide advances.
export const sfxSwipe = () => { tone(480, 0.14, 'sine', 0.03); tone(760, 0.10, 'sine', 0.02, 0.04); };
// Light tick (e.g. a tap).
export const sfxTick = () => tone(900, 0.05, 'triangle', 0.02);
// Rising chime for the Evidara-score reveal.
export const sfxScore = () => { [660, 880, 1175].forEach((f, i) => tone(f, 0.2, 'sine', 0.05, i * 0.09)); };
// Flip the mute toggle; returns the new on/off state.
export const sfxToggle = () => { const v = !sfxOn(); try { store.set('reelSfx', v); } catch {} if (v) sfxTick(); return v; };
