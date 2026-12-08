// Reading comfort for the paper reader: text size, spacing, font, width and page colour (kept on this device),
// a reading-progress bar, reading time, "continue where you left off", focus mode and reader keys.
import { h, toast } from './util.js';

const K = 'evd:reader', PK = 'evd:readpos';
const SIZES = [14, 15.5, 17, 19, 21.5, 24];
const SPACE = { compact: 1.5, comfort: 1.75, airy: 2.05 };
const FONTS = {
  sans: { label: 'Sans', css: '' },
  serif: { label: 'Serif', css: 'Georgia, "Iowan Old Style", "Times New Roman", serif' },
  readable: { label: 'Easy-read', css: 'Verdana, "Segoe UI", Tahoma, sans-serif' },
};
const WIDTHS = { full: { label: 'Full', css: 'none' }, normal: { label: 'Medium', css: '78ch' }, narrow: { label: 'Narrow', css: '62ch' } };
const PAPERS = { default: 'Default', sepia: 'Sepia', contrast: 'High contrast' };
const DEF = { size: 2, space: 'comfort', font: 'sans', width: 'full', paper: 'default' };

const readObj = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : d; } catch { return d; } };
const writeObj = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } };

export function prefs() {
  const p = { ...DEF, ...readObj(K, {}) };
  if (!(p.size >= 0 && p.size < SIZES.length)) p.size = DEF.size;
  for (const [k, set] of [['space', SPACE], ['font', FONTS], ['width', WIDTHS], ['paper', PAPERS]]) if (!(p[k] in set)) p[k] = DEF[k];
  return p;
}
export function applyPrefs(p = prefs()) {
  const r = document.documentElement.style;
  r.setProperty('--rd-size', SIZES[p.size] + 'px');
  r.setProperty('--rd-lh', String(SPACE[p.space]));
  if (FONTS[p.font].css) r.setProperty('--rd-font', FONTS[p.font].css); else r.removeProperty('--rd-font');
  r.setProperty('--rd-maxw', WIDTHS[p.width].css);
  document.documentElement.dataset.rpaper = p.paper;
}
const setPref = (k, v) => { const p = prefs(); p[k] = v; writeObj(K, p); applyPrefs(p); return p; };

// ---------- reading positions ----------
export const positions = () => Object.entries(readObj(PK, {})).map(([key, v]) => ({ key, ...v }))
  .filter(x => typeof x.frac === 'number' && x.title).sort((a, b) => b.at - a.at);
export const unfinished = () => positions().filter(x => x.frac > 0.03 && x.frac < 0.97);
function savePos(key, v) {
  const all = readObj(PK, {}); all[key] = { ...all[key], ...v, at: Date.now() };
  const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 60);
  writeObj(PK, Object.fromEntries(keep));
}
export function forgetPos(key) { const all = readObj(PK, {}); delete all[key]; writeObj(PK, all); }

// ---------- focus mode ----------
export function setFocus(on) {
  document.body.classList.toggle('focusread', on);
  document.querySelectorAll('.rd-focusbtn').forEach(b => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
}
window.addEventListener('hashchange', () => { if (!/^#paper\//.test(location.hash)) setFocus(false); });

const seg = (opts, cur, on) => {
  const box = h('div', { class: 'seg small' });
  for (const [v, l] of opts) box.append(h('button', { type: 'button', class: v === cur ? 'on' : '', onclick: e => { box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); on(v); } }, l));
  return box;
};

// The bar above the reader. ctx = { key, title, href }
export function readerBar(doc, ctx) {
  applyPrefs();
  const words = (doc.textContent || '').trim().split(/\s+/).length;
  const mins = Math.max(1, Math.round(words / 230));
  const pct = h('span', { class: 'meta rd-pct' }, '');
  const prog = h('div', { class: 'rd-progress', 'aria-hidden': 'true' }, h('i', {}));
  document.body.append(prog);

  // Settings popover
  const sizeLbl = h('span', { class: 'meta' });
  const paintSize = () => { sizeLbl.textContent = `${SIZES[prefs().size]}px`; };
  const bump = d => { const p = prefs(); const n = Math.min(SIZES.length - 1, Math.max(0, p.size + d)); if (n !== p.size) setPref('size', n); paintSize(); };
  const p0 = prefs();
  const panel = h('div', { class: 'card rd-panel', hidden: true, role: 'dialog', 'aria-label': 'Reading settings' },
    h('div', { class: 'rd-row' }, h('b', {}, 'Text size'), h('div', { class: 'row' },
      h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Smaller text', onclick: () => bump(-1) }, 'A−'), sizeLbl,
      h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Larger text', onclick: () => bump(1) }, 'A+'))),
    h('div', { class: 'rd-row' }, h('b', {}, 'Line spacing'), seg([['compact', 'Compact'], ['comfort', 'Comfort'], ['airy', 'Airy']], p0.space, v => setPref('space', v))),
    h('div', { class: 'rd-row' }, h('b', {}, 'Font'), seg(Object.entries(FONTS).map(([k, f]) => [k, f.label]), p0.font, v => setPref('font', v))),
    h('div', { class: 'rd-row' }, h('b', {}, 'Line width'), seg(Object.entries(WIDTHS).map(([k, w]) => [k, w.label]), p0.width, v => setPref('width', v))),
    h('div', { class: 'rd-row' }, h('b', {}, 'Page'), seg(Object.entries(PAPERS), p0.paper, v => setPref('paper', v))),
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('span', { class: 'meta' }, 'Kept on this device for every paper.'),
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { writeObj(K, DEF); applyPrefs(DEF); panel.hidden = true; toast('Reading settings reset'); } }, 'Reset')));
  paintSize();
  const aaBtn = h('button', { class: 'btn ghost small', type: 'button', 'aria-expanded': 'false', title: 'Text size, spacing, font, width and page colour', onclick: () => { panel.hidden = !panel.hidden; aaBtn.setAttribute('aria-expanded', String(!panel.hidden)); } }, 'Aa  Reading settings');
  const focusBtn = h('button', { class: 'btn ghost small rd-focusbtn', type: 'button', 'aria-pressed': 'false', title: 'Hide the menus and side panels (F)', onclick: () => setFocus(!document.body.classList.contains('focusread')) }, '⤢ Focus mode');

  const bar = h('div', { class: 'rd-bar' }, h('div', { class: 'row' }, aaBtn, focusBtn, h('span', { class: 'meta' }, `About ${mins} min read · ${words.toLocaleString()} words`), pct), panel);

  // Paragraph-anchored position: survives a different text size or window width.
  const paras = () => [...doc.querySelectorAll('p, h2, h3, table, figure')];
  const fracNow = () => { const r = doc.getBoundingClientRect(); return r.height ? Math.min(1, Math.max(0, (innerHeight * 0.35 - r.top) / r.height)) : 0; };
  const paraNow = () => { const list = paras(); const y = innerHeight * 0.3; let i = 0; for (; i < list.length; i++) if (list[i].getBoundingClientRect().bottom > y) break; return Math.min(i, list.length - 1); };
  let tSave = 0, readAwarded = false;
  const onScroll = () => {
    if (!document.body.contains(doc)) return;
    const f = fracNow();
    prog.firstChild.style.width = (f * 100).toFixed(1) + '%';
    pct.textContent = f > 0.01 ? `· ${Math.round(f * 100)}% read` : '';
    const now = Date.now();
    if (now - tSave > 1500 && ctx.key && f >= 0.02) { tSave = now; savePos(ctx.key, { frac: f, para: paraNow(), title: ctx.title || '', href: ctx.href || location.hash }); }
    // Reaching the end reveals the "Finish reading" comprehension check (wired by the reader page); the reading
    // credit is earned by passing that check (70%+), not by scrolling. We just flag arrival at the end here.
    if (!readAwarded && f >= 0.9 && ctx.key) { readAwarded = true; document.querySelector('.finishread')?.classList.add('ready'); }
  };
  document.addEventListener('scroll', onScroll, { passive: true, capture: true });

  // Continue where you left off
  const saved = readObj(PK, {})[ctx.key];
  if (saved && saved.frac > 0.03 && saved.frac < 0.97) {
    const resume = h('div', { class: 'note rd-resume' }, `You read ${Math.round(saved.frac * 100)}% of this paper ${ago(saved.at)}. `,
      h('button', { class: 'btn small', type: 'button', onclick: () => { const el = paras()[saved.para || 0]; el?.scrollIntoView({ block: 'start' }); resume.remove(); } }, 'Continue where I left off'), ' ',
      h('button', { class: 'linkbtn', type: 'button', onclick: () => resume.remove() }, 'Start from the top'));
    bar.append(resume);
  }

  // Reader keys: J/K next/previous section, F focus, +/- size, Esc leaves focus mode.
  const onKey = e => {
    if (!document.body.contains(doc)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || /input|textarea|select/i.test(e.target.tagName) || e.target.isContentEditable) return;
    const heads = [...doc.querySelectorAll('section > h2')];
    const go = d => { const y = 80; const i = heads.findIndex(x => x.getBoundingClientRect().top > y + 4); const cur = i < 0 ? heads.length : i; const t = heads[Math.min(heads.length - 1, Math.max(0, d > 0 ? cur : cur - 2))]; t?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    if (e.key === 'j') { go(1); e.preventDefault(); } else if (e.key === 'k') { go(-1); e.preventDefault(); }
    else if (e.key === 'f') { setFocus(!document.body.classList.contains('focusread')); e.preventDefault(); }
    else if (e.key === '+' || e.key === '=') { bump(1); e.preventDefault(); } else if (e.key === '-') { bump(-1); e.preventDefault(); }
    else if (e.key === 'Escape' && document.body.classList.contains('focusread')) setFocus(false);
  };
  document.addEventListener('keydown', onKey);
  // Clean up when the reader leaves the page.
  const mo = new MutationObserver(() => { if (!document.body.contains(doc)) { prog.remove(); document.removeEventListener('scroll', onScroll, true); document.removeEventListener('keydown', onKey); mo.disconnect(); } });
  mo.observe(document.getElementById('view') || document.body, { childList: true, subtree: true });
  requestAnimationFrame(onScroll);
  return bar;
}

export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 90) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400); return d === 1 ? 'yesterday' : `${d} days ago`;
}

applyPrefs();
