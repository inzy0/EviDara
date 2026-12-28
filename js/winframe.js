// Mac-style app window (desktop, every theme except Reading room): the sidebar and the page sit inside one rounded
// window floating over the wallpaper, with a toolbar on top (back, forward, page title, search, theme) and a dock of
// the main sections below it. css/window.css draws it; phones and Reading room keep the normal page layout.
//
// In the window the page scrolls inside main#view, not the document. Many modules read window.scrollY, call
// window.scrollTo or listen for window 'scroll', so those are pointed at main#view while the window layout is on.
// Code that places something in <body> by page position must use document.scrollingElement.scrollTop instead.
import { h } from './util.js';
import { icon } from './icons.js';

const view = document.getElementById('view');
const wide = matchMedia('(min-width: 761px)');
export const framed = () => !!view && wide.matches && document.documentElement.dataset.theme !== 'room';

if (view) {
  for (const n of ['scrollY', 'pageYOffset']) {
    const d = Object.getOwnPropertyDescriptor(window, n) || Object.getOwnPropertyDescriptor(Window.prototype, n);
    if (!d?.get || !d.configurable) continue;
    try { Object.defineProperty(window, n, { configurable: true, enumerable: d.enumerable, get() { return framed() ? view.scrollTop : d.get.call(window); } }); } catch { /* keep the native one */ }
  }
  const native = { scrollTo: window.scrollTo, scrollBy: window.scrollBy };
  const toView = (fn, args) => { const [x, y] = args; if (x && typeof x === 'object') view[fn](x); else view[fn](+x || 0, +y || 0); };
  window.scrollTo = window.scroll = function (...a) { return framed() ? toView('scrollTo', a) : native.scrollTo.apply(window, a); };
  window.scrollBy = function (...a) { return framed() ? toView('scrollBy', a) : native.scrollBy.apply(window, a); };
  view.addEventListener('scroll', () => { if (framed()) window.dispatchEvent(new Event('scroll')); }, { passive: true });
  // Switching between the window and the page layout (resize across 760px, or to/from Reading room) keeps the place.
  let was = framed();
  const flip = () => { const now = framed(); if (now === was) return; const y = was ? view.scrollTop : document.scrollingElement.scrollTop; was = now;
    requestAnimationFrame(() => { if (now) { document.scrollingElement.scrollTop = 0; view.scrollTop = y; } else { view.scrollTop = 0; document.scrollingElement.scrollTop = y; } }); };
  wide.addEventListener('change', flip);
  new MutationObserver(flip).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

// The dock: the main sections as app icons, each with its own colour. The menu itself stays in the sidebar.
const DOCK = ['feed', 'hub', 'reels', 'podcasts', 'messages', 'validate', 'refcheck', 'jclub', 'atlas', 'map', 'lab', 'library'];
const HUES = { feed: 212, hub: 262, reels: 340, podcasts: 24, messages: 140, validate: 190, refcheck: 48, jclub: 290, atlas: 228, map: 168, lab: 8, library: 200 };

export function mountWindow(nav) {
  const top = document.getElementById('wintop'), dock = document.getElementById('dock');
  const label = new Map(nav.map(([r, l]) => [r, l]));
  if (top) {
    const btn = (ic, title, on) => h('button', { class: 'wt-btn', type: 'button', title, 'aria-label': title, onclick: on }, icon(ic, 18));
    const title = h('div', { class: 'wt-title', id: 'wintitle' }, 'Evidara');
    top.replaceChildren(
      h('div', { class: 'wt-nav' }, btn('back', 'Back', () => history.back()), btn('forward', 'Forward', () => history.forward())),
      title,
      h('div', { class: 'wt-tools' },
        btn('search', 'Search anything (Ctrl K)', () => import('./palette.js').then(P => P.openPalette()).catch(() => {})),
        btn('theme', 'Change theme', e => { e.stopPropagation(); document.getElementById('themeBtn')?.click(); })));
  }
  if (dock) {
    dock.replaceChildren(...DOCK.filter(r => label.has(r)).map(r => {
      const ic = nav.find(n => n[0] === r)[2];
      return h('a', { class: 'dk-item', href: '#' + r, dataset: { nav: r }, 'aria-label': label.get(r), style: `--hue:${HUES[r] ?? 220}` },
        h('span', { class: 'dk-ico' }, icon(ic, 24)), h('span', { class: 'dk-tip', 'aria-hidden': 'true' }, label.get(r)));
    }));
  }
}

// Called by the router on every page: the toolbar title is the page's own name.
const EXTRA = { paper: 'Paper', article: 'Article', researcher: 'Researcher', id: 'Look up an ID', post: 'Post', mp: 'Post', member: 'Member', u: 'Profile', matrix: 'MATRIX', picos: 'Evidence map (PICOS)', read: 'Reader', briefs: 'Briefs', xp: 'Experiment', terms: 'Terms', admin: 'Admin', publish: 'Publish', join: 'Join', studio: 'Studio' };
export function setWindowTitle(name, navKey, nav) {
  const t = document.getElementById('wintitle'); if (!t) return;
  const l = EXTRA[name] || nav.find(n => n[0] === name)?.[1] || nav.find(n => n[0] === navKey)?.[1] || 'Evidara';
  t.textContent = l; document.title = l === 'Explore' ? 'Evidara' : `${l} · Evidara`;
}
