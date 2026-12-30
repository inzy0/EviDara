// Small helpers. All user/remote text goes in via textContent, never innerHTML.

// Native DOM insertion turns null/undefined/false into the text "null"/"undefined"/"false". Every view builds
// optional parts as `cond ? el : null`, so empty slots are dropped site-wide instead of printed.
(() => {
  const keep = x => x !== null && x !== undefined && x !== false;
  for (const P of [Element.prototype, DocumentFragment.prototype, Document.prototype])
    for (const m of ['append', 'prepend', 'replaceChildren']) { const f = P[m]; if (f && !f.__evd) { const g = function (...a) { return f.apply(this, a.filter(keep)); }; g.__evd = true; P[m] = g; } }
  for (const m of ['before', 'after', 'replaceWith']) { const f = Element.prototype[m]; if (f && !f.__evd) { const g = function (...a) { return f.apply(this, a.filter(keep)); }; g.__evd = true; Element.prototype[m] = g; } }
})();

const URL_ATTR = /^(href|src|action|formaction|xlink:href|poster|data)$/i;
const BAD_URL = /^[\s\u0000-\u001f]*(javascript|vbscript)\s*:|^[\s]*data:(text\/html|application\/(x?html|xml|javascript))/i;
const NAV_ATTR = /^(href|action|formaction|xlink:href|data)$/i, BAD_NAV = /^[\s]*data:image\/svg/i;   // an SVG in <img> cannot run script; opened as a page it can
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (URL_ATTR.test(k) && (BAD_URL.test(String(v)) || (NAV_ATTR.test(k) && BAD_NAV.test(String(v))))) el.setAttribute(k, '#');   // never a script URL, whatever the data says
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('evd:' + key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('evd:' + key, JSON.stringify(value)); return true; } catch { return false; }
  },
};

let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { toast('Copy failed: select the text and copy it by hand'); }
}

// Drop every service-worker cache and unregister the worker, then reload on the freshest code. This is the escape
// hatch for a browser stuck on a stale build (a feature that will not load, old styling). It deliberately does NOT
// touch localStorage, so the user's library, saved profile, drafts and settings are all kept.
export async function clearSiteCache() {
  try { if ('caches' in self) { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); } } catch { /* ignore */ }
  try { if ('serviceWorker' in navigator) { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.unregister())); } } catch { /* ignore */ }
  try { localStorage.setItem('evd:cacheRefresh', String(Date.now())); } catch { /* ignore */ }
  try { location.reload(); } catch { location.href = location.pathname + location.search + location.hash; }
}

export function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function uid() {
  const b = new Uint8Array(8); crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

// Strip tags from Europe PMC HTML-ish strings safely (parsed in an inert document, text only).
export function plain(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

// A full stop ends a sentence only when a space or the end follows it, so decimals ("59.5%", "p=0.001") stay inside their sentence.
export function splitSentences(text) {
  return (text || '').replace(/\s+/g, ' ').match(/(?:[^.!?]|[.!?](?=\S))+(?:[.!?]+(?=\s|$)|$)/g)?.map(s => s.trim()).filter(s => s.length > 1) || [];
}

export function spinner(label = 'Loading') { return h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' ', label); }

// Plain text -> links (http/https) and #hashtags, safe DOM nodes only. Lives here so chat does not pull in the profile dashboard.
export function linkify(text) {
  const frag = document.createDocumentFragment();
  String(text || '').split(/(https?:\/\/[^\s<>"]+)/g).forEach((part, i) => {
    if (i % 2) frag.append(h('a', { href: part, target: '_blank', rel: 'noopener noreferrer nofollow' }, part.length > 60 ? part.slice(0, 57) + '…' : part));
    else part.split(/(#[\w-]{2,40})/g).forEach((t, j) => frag.append(j % 2 ? h('span', { class: 'hashtag' }, t) : document.createTextNode(t)));
  });
  return frag;
}

// CSV cells: text starting with = + - @ (or a tab/CR) runs as a formula when the file is opened in Excel or Sheets, so it
// gets a leading apostrophe. Plain numbers (including negatives such as -0.32 or -12%) are left alone so they stay numbers.
export const csvSafe = v => { const t = String(v ?? ''); return /^[=+\-@\t\r]/.test(t) && !/^[-+]?\d[\d.,]*(?:e[-+]?\d+)?%?$/i.test(t) ? "'" + t : t; };
export const csvField = v => { const t = csvSafe(v); return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
