// Small, XSS-safe markdown for member posts: renders a limited, trusted subset to real DOM nodes
// (never innerHTML), and a tiny toolbar that inserts the markers into a textarea.
//
// Supported: # / ## / ### headings, - or * bullet lists, 1. numbered lists, blank-line paragraphs,
// and inline **bold**, __underline__, _italic_ / *italic*, `code`, #hashtags and http(s) links.
// Links are only created for text that matches a http(s) URL, so nothing arbitrary becomes an href.
import { h } from './util.js';

const INLINE = /(\*\*([^*]+)\*\*)|(__([^_]+)__)|(\*([^*\s][^*]*?)\*)|(_([^_\s][^_]*?)_)|(`([^`]+)`)|(https?:\/\/[^\s<>"]+)/;

// Parse inline markers inside one line of text into `parent` (recursive for nesting).
function inlineInto(parent, text) {
  let rest = String(text || '');
  let guard = 0;
  while (rest && guard++ < 500) {
    const m = INLINE.exec(rest);
    if (!m) { appendPlain(parent, rest); break; }
    if (m.index > 0) appendPlain(parent, rest.slice(0, m.index));
    if (m[1]) { const e = h('strong'); inlineInto(e, m[2]); parent.append(e); }
    else if (m[3]) { const e = h('u'); inlineInto(e, m[4]); parent.append(e); }
    else if (m[5]) { const e = h('em'); inlineInto(e, m[6]); parent.append(e); }
    else if (m[7]) { const e = h('em'); inlineInto(e, m[8]); parent.append(e); }
    else if (m[9]) { parent.append(h('code', {}, m[10])); }
    else if (m[11]) { parent.append(h('a', { href: m[11], target: '_blank', rel: 'noopener noreferrer nofollow' }, m[11].length > 60 ? m[11].slice(0, 57) + '\u2026' : m[11])); }
    rest = rest.slice(m.index + m[0].length);
  }
}
// Plain text that may still contain #hashtags (styled, but not markdown).
function appendPlain(parent, text) {
  String(text).split(/(#[\w-]{2,40})/g).forEach((t, i) => parent.append(i % 2 ? h('span', { class: 'hashtag' }, t) : document.createTextNode(t)));
}

// Render markdown-lite text to an array of block DOM nodes (safe to append anywhere).
export function formatCaption(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const blocks = [];
  let i = 0;
  const isBullet = l => /^\s*[-*]\s+/.test(l);
  const isNum = l => /^\s*\d+\.\s+/.test(l);
  const isHead = l => /^#{1,3}\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const hm = line.match(/^(#{1,3})\s+(.*)$/);
    if (hm) { const el = h(hm[1].length === 1 ? 'h3' : hm[1].length === 2 ? 'h4' : 'h5', { class: 'cap-h' }); inlineInto(el, hm[2]); blocks.push(el); i++; continue; }
    if (isBullet(line)) {
      const ul = h('ul', { class: 'cap-list' });
      while (i < lines.length && isBullet(lines[i])) { const li = h('li'); inlineInto(li, lines[i].replace(/^\s*[-*]\s+/, '')); ul.append(li); i++; }
      blocks.push(ul); continue;
    }
    if (isNum(line)) {
      const ol = h('ol', { class: 'cap-list' });
      while (i < lines.length && isNum(lines[i])) { const li = h('li'); inlineInto(li, lines[i].replace(/^\s*\d+\.\s+/, '')); ol.append(li); i++; }
      blocks.push(ol); continue;
    }
    const p = h('p', { class: 'cap-p' });
    let first = true;
    while (i < lines.length && lines[i].trim() && !isHead(lines[i]) && !isBullet(lines[i]) && !isNum(lines[i])) {
      if (!first) p.append(h('br'));
      inlineInto(p, lines[i]); first = false; i++;
    }
    blocks.push(p);
  }
  return blocks;
}

// A wrapper that renders formatted caption text, optionally truncated to `max` characters.
export function captionEl(text, { max = 0, cls = 'cap' } = {}) {
  let t = String(text || '');
  if (max && t.length > max) t = t.slice(0, max).replace(/\s+\S*$/, '') + '\u2026';
  return h('div', { class: cls }, ...formatCaption(t));
}

// ---- editor toolbar ----
function wrapSel(ta, before, after = before, placeholder = 'text') {
  const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
  const sel = v.slice(s, e) || placeholder;
  ta.value = v.slice(0, s) + before + sel + after + v.slice(e);
  ta.focus();
  ta.selectionStart = s + before.length; ta.selectionEnd = s + before.length + sel.length;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function linePrefix(ta, prefix) {
  const s = ta.selectionStart, v = ta.value;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  // toggle: remove the prefix if it's already there
  if (v.slice(ls).startsWith(prefix)) ta.value = v.slice(0, ls) + v.slice(ls + prefix.length);
  else ta.value = v.slice(0, ls) + prefix + v.slice(ls);
  ta.focus();
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
// A formatting toolbar bound to a textarea. onmousedown + preventDefault keeps the textarea selection.
export function mdToolbar(ta) {
  const b = (label, title, fn, aria) => h('button', { class: 'md-b', type: 'button', title, 'aria-label': aria || title, onmousedown: e => { e.preventDefault(); fn(); } }, label);
  return h('div', { class: 'md-toolbar' },
    b(h('b', {}, 'B'), 'Bold (**text**)', () => wrapSel(ta, '**')),
    b(h('i', {}, 'I'), 'Italic (_text_)', () => wrapSel(ta, '_')),
    b(h('u', {}, 'U'), 'Underline (__text__)', () => wrapSel(ta, '__')),
    h('span', { class: 'md-sep' }),
    b('H', 'Heading (# )', () => linePrefix(ta, '# ')),
    b('\u2022', 'Bulleted list (- )', () => linePrefix(ta, '- '), 'Bulleted list'),
    b('1.', 'Numbered list', () => linePrefix(ta, '1. '), 'Numbered list'),
    b(h('span', {}, '\u201c\u201d'), 'Quote the text', () => wrapSel(ta, '\u201c', '\u201d')),
    b('</>', 'Inline code (`code`)', () => wrapSel(ta, '`'), 'Inline code'));
}
