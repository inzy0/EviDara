// Automatic translation into English for studies published in other languages.
// Detection: the record's own language field when present, otherwise script + common-word counts.
// Translation: Evidara backend -> free open-weight model on Cloudflare Workers AI, with Meta M2M100 as fallback (cached server-side and on this device).
import { h } from './util.js';

const NAMES = { es: 'Spanish', pt: 'Portuguese', fr: 'French', de: 'German', it: 'Italian', nl: 'Dutch', pl: 'Polish', tr: 'Turkish', ru: 'Russian', uk: 'Ukrainian',
  zh: 'Chinese', ja: 'Japanese', ko: 'Korean', ar: 'Arabic', fa: 'Persian', he: 'Hebrew', hi: 'Hindi', cs: 'Czech', sv: 'Swedish', da: 'Danish', no: 'Norwegian', fi: 'Finnish',
  hu: 'Hungarian', ro: 'Romanian', el: 'Greek', id: 'Indonesian', ms: 'Malay', th: 'Thai', vi: 'Vietnamese', hr: 'Croatian', sr: 'Serbian', sk: 'Slovak', sl: 'Slovenian', bg: 'Bulgarian', lt: 'Lithuanian', ca: 'Catalan' };
export const langName = c => NAMES[c] || c;
// Europe PMC uses 3-letter codes.
const ISO3 = { eng: 'en', spa: 'es', por: 'pt', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', dut: 'nl', nld: 'nl', pol: 'pl', tur: 'tr', rus: 'ru', ukr: 'uk', chi: 'zh', zho: 'zh',
  jpn: 'ja', kor: 'ko', ara: 'ar', per: 'fa', fas: 'fa', heb: 'he', hin: 'hi', cze: 'cs', ces: 'cs', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', hun: 'hu', rum: 'ro', ron: 'ro', gre: 'el', ell: 'el',
  ind: 'id', may: 'ms', tha: 'th', vie: 'vi', hrv: 'hr', srp: 'sr', slo: 'sk', slk: 'sk', slv: 'sl', bul: 'bg', lit: 'lt', cat: 'ca' };
export function normLang(code) {
  const c = String(code || '').toLowerCase().trim();
  if (!c) return '';
  if (c.length === 2) return c;
  return ISO3[c] || '';
}

const WORDS = {
  en: ['the', 'and', 'of', 'with', 'in', 'to', 'was', 'were', 'for', 'patients', 'this', 'that', 'study', 'is', 'are'],
  es: ['el', 'la', 'los', 'las', 'de', 'del', 'y', 'en', 'con', 'para', 'por', 'una', 'que', 'pacientes', 'estudio', 'se'],
  pt: ['o', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'e', 'em', 'com', 'para', 'uma', 'que', 'pacientes', 'estudo', 'não', 'são'],
  fr: ['le', 'la', 'les', 'des', 'du', 'et', 'en', 'dans', 'avec', 'pour', 'une', 'est', 'sont', 'patients', 'étude', 'que'],
  de: ['der', 'die', 'das', 'und', 'mit', 'von', 'bei', 'ist', 'wurden', 'eine', 'für', 'nicht', 'patienten', 'studie', 'den'],
  it: ['il', 'lo', 'la', 'gli', 'le', 'di', 'del', 'della', 'e', 'con', 'per', 'una', 'che', 'pazienti', 'studio', 'sono'],
  nl: ['de', 'het', 'een', 'en', 'van', 'met', 'voor', 'bij', 'zijn', 'werd', 'patiënten', 'onderzoek', 'niet'],
  pl: ['i', 'w', 'z', 'na', 'się', 'do', 'że', 'jest', 'pacjentów', 'badania', 'oraz', 'u'],
  tr: ['ve', 'bir', 'bu', 'ile', 'için', 'olan', 'hastalarda', 'çalışma', 'olarak', 'da', 'de'],
  id: ['dan', 'yang', 'dengan', 'pada', 'untuk', 'dari', 'ini', 'pasien', 'penelitian', 'adalah'],
  cs: ['a', 'v', 'se', 'na', 'je', 's', 'pacientů', 'studie', 'u', 'byla'],
};
// Returns a 2-letter code, or 'en' when the text looks English (or is too short to tell).
export function detectLang(text) {
  const t = String(text || '').slice(0, 2000);
  if (t.replace(/\s/g, '').length < 12) return 'en';
  const count = re => (t.match(re) || []).length;
  const letters = count(/\p{L}/gu) || 1;
  if (count(/[぀-ヿ]/g) / letters > 0.05) return 'ja';
  if (count(/[가-힯]/g) / letters > 0.2) return 'ko';
  if (count(/[一-鿿]/g) / letters > 0.2) return 'zh';
  if (count(/[؀-ۿ]/g) / letters > 0.3) return /[پچژگ]/.test(t) ? 'fa' : 'ar';
  if (count(/[֐-׿]/g) / letters > 0.3) return 'he';
  if (count(/[ऀ-ॿ]/g) / letters > 0.3) return 'hi';
  if (count(/[฀-๿]/g) / letters > 0.3) return 'th';
  if (count(/[Ͱ-Ͽ]/g) / letters > 0.3) return 'el';
  if (count(/[Ѐ-ӿ]/g) / letters > 0.3) return /[ієїґ]/i.test(t) ? 'uk' : /[ъ]/.test(t) && !/[ы]/.test(t) ? 'bg' : 'ru';
  const words = t.toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 4) return 'en';
  const score = {};
  for (const [lang, list] of Object.entries(WORDS)) { const set = new Set(list); score[lang] = words.filter(w => set.has(w)).length / words.length; }
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  if (!best || best[0] === 'en' || best[1] < 0.06 || best[1] < (score.en || 0) * 1.3) return 'en';
  if (best[0] === 'es' && /[ãõç]|\b(não|são|uma|dos|das)\b/i.test(t) && !/ñ/.test(t)) return 'pt';
  return best[0];
}
// The text decides whether to translate (records are often tagged with the paper's language while their title and
// abstract are in English); the declared language only settles which non-English language it is.
export const languageOf = (text, declared) => { const det = detectLang(text); if (det === 'en') return 'en'; const d = normLang(declared); return d && d !== 'en' ? d : det; };

const CK = 'evd:tr2:';
const memo = new Map();
const keyFor = (from, t) => { let x = 0; for (let i = 0; i < t.length; i++) x = (x * 31 + t.charCodeAt(i)) | 0; return CK + from + ':' + t.length + ':' + x; };
const getC = k => { if (memo.has(k)) return memo.get(k); try { return localStorage.getItem(k); } catch { return null; } };
const setC = (k, v) => { memo.set(k, v); try { localStorage.setItem(k, v); } catch { /* full */ } };

// Translate several strings from one language into English. Returns an array the same length.
export async function translate(texts, from) {
  from = normLang(from);
  if (!from || from === 'en') return texts;
  const out = texts.map(t => (t ? getC(keyFor(from, t)) : ''));
  const need = texts.map((t, i) => (t && out[i] == null ? i : -1)).filter(i => i >= 0);
  if (!need.length) return out;
  const { api, online } = await import('./backend.js');
  if (!online()) throw new Error('Translation needs the Evidara backend');
  for (let i = 0; i < need.length; i += 6) {
    const batch = need.slice(i, i + 6);
    const r = await api('/translate', { method: 'POST', body: { from, texts: batch.map(j => texts[j]) } });
    batch.forEach((j, n) => { out[j] = r.texts?.[n] || texts[j]; setC(keyFor(from, texts[j]), out[j]); });
  }
  import('./stats.js').then(S => S.track('translate', from)).catch(() => {});
  return out;
}

// A small notice with "Show original" / "Show English" that swaps the given elements' text.
// pairs: [{el, original}] — the element's text is replaced by the translation once it arrives.
export function autoTranslate(pairs, from, { label = 'this study' } = {}) {
  pairs = pairs.filter(p => p.el && p.original && p.original.trim());
  const note = h('div', { class: 'trnote' }, h('span', { class: 'spinner' }), ` Translating ${label} from ${langName(from)} into English…`);
  if (!pairs.length) return note;
  translate(pairs.map(p => p.original), from).then(en => {
    let showing = 'en';
    pairs.forEach((p, i) => { p.en = en[i]; p.el.textContent = en[i]; });
    const btn = h('button', { class: 'linkbtn', type: 'button', onclick: () => { showing = showing === 'en' ? 'orig' : 'en'; pairs.forEach(p => { p.el.textContent = showing === 'en' ? p.en : p.original; }); btn.textContent = showing === 'en' ? 'Show original' : 'Show English'; } }, 'Show original');
    note.replaceChildren(`Machine-translated from ${langName(from)} into English (Evidara AI translator). Check key numbers against the original. `, btn);
  }).catch(e => { note.replaceChildren(`This text is in ${langName(from)}. Automatic translation is unavailable right now (${e.message}).`); });
  return note;
}

// Feed and hub cards: translate non-English titles as cards appear (original kept as a tooltip).
export function watchTitles(container) {
  let pending = new Map(), t = null;
  const scan = root => {
    for (const el of root.querySelectorAll ? root.querySelectorAll('.ptitle:not([data-tr])') : []) {
      el.dataset.tr = '1';
      const txt = el.textContent.trim();
      const lang = detectLang(txt);
      if (lang === 'en') continue;
      if (!pending.has(lang)) pending.set(lang, []);
      pending.get(lang).push([el, txt]);
    }
    if (pending.size && !t) t = setTimeout(run, 400);
  };
  const run = async () => {
    t = null; const jobs = pending; pending = new Map();
    for (const [lang, items] of jobs) {
      try {
        const en = await translate(items.map(x => x[1]), lang);
        items.forEach(([el, orig], i) => { if (!en[i] || en[i] === orig) return; el.textContent = en[i]; el.title = `Original (${langName(lang)}): ${orig}`; el.after(h('span', { class: 'trtag' }, `Translated from ${langName(lang)}`)); });
      } catch { /* leave the original */ }
    }
  };
  scan(container);
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => n.nodeType === 1 && scan(n)))).observe(container, { childList: true, subtree: true });
}
