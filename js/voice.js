// Voices: picks the clearest, most natural built-in voices for the listener's region (a female and a male host),
// and prepares text so it is spoken the way a person would say it. Natural (neural) voices are kept at their own
// pitch and pace; bending pitch or speed is what makes speech sound robotic, so it is only done when a device has
// a single voice and the two hosts would otherwise sound identical.
import { store } from './util.js';

export const REGIONS = { IN: 'India', US: 'United States', GB: 'United Kingdom', AU: 'Australia', CA: 'Canada', IE: 'Ireland', NZ: 'New Zealand',
  ZA: 'South Africa', SG: 'Singapore', PH: 'Philippines', NG: 'Nigeria', KE: 'Kenya', HK: 'Hong Kong', TZ: 'Tanzania' };
const TZ = [[/^Asia\/(Kolkata|Calcutta)$/, 'IN'], [/^Europe\/(London|Belfast)$/, 'GB'], [/^Australia\//, 'AU'], [/^Europe\/Dublin$/, 'IE'], [/^Pacific\/Auckland$/, 'NZ'],
  [/^Africa\/Johannesburg$/, 'ZA'], [/^Asia\/Singapore$/, 'SG'], [/^Asia\/Manila$/, 'PH'], [/^Africa\/Lagos$/, 'NG'], [/^Africa\/Nairobi$/, 'KE'], [/^Asia\/Hong_Kong$/, 'HK'],
  [/^Africa\/Dar_es_Salaam$/, 'TZ'], [/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina)$/, 'CA'], [/^(America\/|Pacific\/Honolulu)/, 'US']];

export function detectRegion() {
  const langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en-US']).map(String);
  const fromLang = langs.map(l => (l.match(/^en[-_]([A-Za-z]{2})$/) || [])[1]).find(Boolean)?.toUpperCase();
    // Where the listener is (time zone) decides first; the browser language is the fallback.
  let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch {}
  const t = TZ.find(([re]) => re.test(tz));
  if (t) return t[1];
  if (fromLang && REGIONS[fromLang]) return fromLang;
  if (langs.some(l => /^hi|^bn|^ta|^te|^mr|^gu|^kn|^ml|^pa/i.test(l))) return 'IN';
  return fromLang || 'US';
}
export const region = () => { const r = store.get('voiceRegion', 'auto'); return r !== 'auto' && REGIONS[r] ? r : detectRegion(); };

// Novelty and effect voices are never chosen.
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|junior|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|fred|kathy|grandma|grandpa|eddy|flo|reed|rocko|sandy|shelley/i;
const CHILD = /\b(ana|maisie)\b/i;
const F_NAMES = /female|woman|aria|jenny|michelle|emma|ava|ana\b|sara|nancy|jane|amber|ashley|cora|elizabeth|monica|zira|susan|linda|catherine|hazel|libby|sonia|mia|bella|hollie|natasha|annette|carly|elsie|freya|joanne|kim|tina|clara|emily|molly|leah|luna|rosa|ezinne|asilia|yan|imani|neerja|heera|swara|kalpana|aditi|raveena|priya|veena|isha|samantha|karen|moira|tessa|serena|kate|fiona|victoria|allison|ava|susan|nicky|google us english|uk english female/i;
const M_NAMES = /\bmale\b|\bman\b|guy|davis|tony|jason|christopher|eric|roger|steffan|andrew|brian|ryan|thomas|alfie|elliot|ethan|noah|oliver|william|darren|duncan|ken|neil|tim|liam|connor|mitchell|luke|wayne|james|abeo|chilemba|sam\b|elimu|prabhat|ravi|hemant|madhur|kunal|rishi|daniel|alex|aaron|arthur|gordon|lee|oliver|tom\b|david|mark|george|richard|sean|uk english male/i;
export const genderOf = v => { const n = v.name; if (/uk english male/i.test(n)) return 'M'; if (F_NAMES.test(n) && !/\bmale\b/i.test(n.replace(/female/ig, ''))) return 'F'; if (M_NAMES.test(n)) return 'M'; return '?'; };

// Quality: neural/natural voices first (Edge "Online (Natural)", Safari "Premium/Enhanced"), then Google's network
// voices, then the standard system voices; the listener's own region adds weight, so a natural voice from their
// region wins, then a natural voice from anywhere, then a plain local voice.
export function quality(v, reg = region()) {
  const n = v.name;
  if (NOVELTY.test(n) || CHILD.test(n)) return -1;
  let s = 0;
  if (/natural|neural|premium|enhanced|wavenet|studio|journey|polyglot/i.test(n)) s += 60;
  else if (/^google/i.test(n)) s += 35;
  else if (/samantha|daniel|karen|moira|tessa|rishi|veena|serena|kate|allison|ava|tom\b|susan/i.test(n)) s += 25;
  else if (/microsoft/i.test(n)) s += 5;
  else s += 12;
  const lr = (v.lang || '').replace('_', '-').split('-')[1]?.toUpperCase();
  if (lr === reg) s += 40;
  else if (reg === 'IN' && /india/i.test(n)) s += 40;
  if (/^en/i.test(v.lang)) s += 1; else s -= 100;
  return s;
}

let cacheKey = '', cacheVal = null;
export function allVoices() { try { return speechSynthesis.getVoices(); } catch { return []; } }
export function ranked(reg = region()) {
  return allVoices().filter(v => /^en/i.test(v.lang)).map(v => ({ v, q: quality(v, reg), g: genderOf(v) })).filter(x => x.q >= 0).sort((a, b) => b.q - a.q);
}
// The two hosts: A (female) and B (male). Choices saved in settings win; otherwise the best for the region.
export function hosts(bad = new Set()) {
  const reg = region();
  const key = reg + '|' + allVoices().length + '|' + store.get('voiceA', '') + '|' + store.get('voiceB', '') + '|' + [...bad].join(',');
  if (key === cacheKey && cacheVal) return cacheVal;
  const list = ranked(reg).filter(x => !bad.has(x.v.name));
  const byName = n => list.find(x => x.v.name === n)?.v || null;
  const fem = byName(store.get('voiceA', '')) || list.find(x => x.g === 'F')?.v || null;
  const mal = byName(store.get('voiceB', '')) || list.find(x => x.g === 'M')?.v || null;
  const any = list[0]?.v || null;
  const A = fem || any, B = mal || list.find(x => x.v !== A)?.v || any;
  cacheKey = key;
  cacheVal = { A, B, same: !A || !B || A === B, region: reg, natural: !!(A && /natural|neural|premium|enhanced|wavenet|studio|journey/i.test(A.name)) };
  return cacheVal;
}

// Text as a person would say it: no citation marks or markdown, abbreviations and symbols read out in words.
export function speakable(t) {
  return String(t || '')
    .replace(/\s*\[(?:[PR]\d+(?:\s*[,–-]\s*[PR]?\d+)*|\d+(?:\s*[,–-]\s*\d+)*)\]/g, '')
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/[*_#`]/g, '')
    .replace(/\be\.g\.,?/gi, 'for example,').replace(/\bi\.e\.,?/gi, 'that is,').replace(/\bet al\./gi, 'and colleagues').replace(/\bvs\.?(?=\s)/gi, 'versus')
    .replace(/\bapprox\.?(?=\s)/gi, 'about').replace(/\bca\.(?=\s)/g, 'about')
    .replace(/95\s?%\s?CI/gi, '95% confidence interval').replace(/\bCI\b/g, 'confidence interval')
    .replace(/\bp\s*<\s*/gi, 'p less than ').replace(/\bp\s*>\s*/gi, 'p greater than ').replace(/\bp\s*=\s*/gi, 'p equals ')
    .replace(/\bn\s*=\s*(\d)/g, 'n equals $1')
    .replace(/≤/g, ' less than or equal to ').replace(/≥/g, ' greater than or equal to ').replace(/±/g, ' plus or minus ')
    .replace(/(\d)\s*[–-]\s*(\d)/g, '$1 to $2').replace(/\s[–—]\s/g, ', ').replace(/—/g, ', ')
    .replace(/\s{2,}/g, ' ').trim();
}
// Split a long turn into sentence-sized utterances: natural breathing points, and online voices never time out.
export function chunks(t, max = 230) {
  const sents = String(t).match(/(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+["')\]]*\s*|$)/g) || [String(t)];
  const out = []; let cur = '';
  for (const s of sents) { if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = s; } else cur += s; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// Speak a single line (previews, the reader's "Listen"). Returns a stop function.
export function say(text, { who = 'A', rate = store.get('voiceRate', 1), onend } = {}) {
  const hs = hosts(); const parts = chunks(speakable(text)); let i = 0, stopped = false; let keep = null;
  const next = () => {
    if (stopped) return;
    if (i >= parts.length) { onend?.(); return; }
    const u = new SpeechSynthesisUtterance(parts[i++]);
    const v = who === 'B' ? hs.B : hs.A; if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = rate; if (hs.same) u.pitch = who === 'B' ? 0.9 : 1.06;
    u.onend = () => setTimeout(next, 140); u.onerror = () => setTimeout(next, 60); keep = u;
    speechSynthesis.speak(u);
  };
  try { speechSynthesis.cancel(); } catch {}
  setTimeout(next, 80);
  return () => { stopped = true; keep = null; try { speechSynthesis.cancel(); } catch {} };
}
export async function ready() {
  if (allVoices().length) return;
  await new Promise(r => { const t = setTimeout(r, 1500); try { speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); r(); }, { once: true }); } catch { r(); } });
}
