// Shell + router. Audio keeps playing across pages (the player lives outside the view).
import { h } from './util.js';
import { icon } from './icons.js';
import { updateQuotaLine } from './core.js';
import { transition, startReveal, startBackground, startTilt, startPills } from './anim.js';
import { explore } from './feed.js';
import { termsPage } from './terms.js';
import { loadMe, mountAccount, onAuth } from './backend.js';
import { user, online } from './backend.js';
import { syncLibrary } from './library.js';

const view = document.getElementById('view');
const NAV = [
  ['feed', 'Explore', 'explore'], ['hub', 'Research hub', 'search'], ['pile', 'Evidence pile', 'chart'], ['builder', 'Idea builder', 'studio'], ['reels', 'Reels', 'reels'], ['podcasts', 'Podcasts', 'podcast'], ['messages', 'Messages', 'chat'], ['learn', 'Learn', 'cap'], ['validate', 'Validator', 'shield'], ['refcheck', 'Reference checker', 'refs'], ['jclub', 'Journal club', 'book'], ['atlas', 'Evidence atlas', 'atlas'], ['map', 'Map', 'globe'],
  ['publish-with-us', 'Publish with us', 'pdf'], ['lab', 'Experiment Lab', 'flask'], ['share', 'Share Evidara', 'share'], ['people', 'People', 'people'], ['trees', 'Mind trees', 'tree'], ['guide', 'Study guide', 'book'], ['library', 'My Library', 'library'], ['history', 'History', 'clock'], ['profile', 'Profile', 'profile'], ['report', 'Report & help', 'flag'], ['about', 'About', 'info'], ['credits', 'Credits', 'medal'], ['attribution', 'Sources & credits', 'quote'],
];
document.getElementById('snav').append(...NAV.map(([r, label, ic]) =>
  h('a', { class: 'snav-item', href: `#${r}`, dataset: { nav: r } }, h('span', { class: 'ico' }, icon(ic, 22)), h('span', { class: 'lbl' }, label))));
import('./navedit.js').then(N => N.installNavEditor(document.getElementById('snav'))).catch(() => {}); // your own menu order / hidden items
document.getElementById('themeIco').append(icon('theme', 22));
// Command palette: Ctrl/Cmd+K or "/" anywhere, plus a button in the sidebar.
import('./palette.js').then(P => {
  P.installPalette();
  document.getElementById('ovpSearch')?.addEventListener('click', () => P.openPalette());
  document.querySelector('.side-foot')?.prepend(h('button', { class: 'snav-item', type: 'button', title: 'Search anything (Ctrl K)', onclick: () => P.openPalette() }, h('span', { class: 'ico' }, icon('search', 22)), h('span', { class: 'lbl' }, 'Quick search ', h('kbd', {}, 'Ctrl K'))));
}).catch(() => {});

// Pages outside Explore load their code on first visit (keeps the first paint small; see tools/build-app.mjs).
const lazy = (load, fn) => async r => (await load())[fn](r);
const V = () => import('./views.js'), PD = () => import('./profiledash.js');
const P = () => import('./publish.js'), AB = () => import('./about.js'), CH = () => import('./chat.js');
const routes = { feed: explore, home: explore, paper: lazy(() => import('./paper.js'), 'paper'), reels: lazy(() => import('./reels.js'), 'reels'), podcasts: lazy(() => import('./podpage.js'), 'podcasts'), people: lazy(V, 'people'), join: lazy(V, 'joinPage'), researcher: lazy(V, 'researcher'), studio: () => { location.hash = '#feed'; }, library: lazy(V, 'library'), id: lazy(V, 'idLookup'), publish: lazy(P, 'publish'), post: lazy(P, 'postPage'), admin: lazy(() => import('./admin.js'), 'admin'), map: lazy(() => import('./map.js'), 'mapPage'), 'publish-with-us': lazy(AB, 'publishWithUs'), about: lazy(AB, 'about'), messages: lazy(CH, 'messages'), member: lazy(CH, 'memberPage'), u: async ([id]) => (await PD()).dashboard(id), mp: lazy(PD, 'postRoute'), learn: lazy(() => import('./learning.js'), 'learnPage'), terms: termsPage, report: lazy(() => import('./help.js'), 'helpPage'), hub: lazy(() => import('./hub.js'), 'hubPage'), article: lazy(() => import('./art.js'), 'articlePage'), validate: async r => (await import('./validator.js')).validatePage(r), credits: async () => (await import('./credits.js')).creditsPage(), attribution: async () => (await import('./attribution.js')).attributionPage(), trees: async r => (await import('./mindtree.js')).treesPage(r), guide: async r => (await import('./mindtree.js')).guidePage(r), history: async r => (await import('./history.js')).historyPage(r),
  lab: async r => (await import('./experiment.js')).labPage(r),
  vroom: async r => (await import('./vroom.js')).vroomPage(r),
  pile: async r => (await import('./pile.js')).pilePage(r),
  matrix: async r => (await import('./matrix.js')).matrixPage(r),
  atlas: async () => (await import('./atlaspage.js')).atlasPage(),
  // The PICOS evidence map now lives beside the 3D atlas and MATRIX (the Evidence atlas switch); #map/picos/... sends here.
  picos: async ([q]) => {
    const stage = h('div', { class: 'mapstage' }), hint = h('span', { class: 'meta maphint' });
    view.replaceChildren(h('section', { class: 'mapwrap' }, h('div', { class: 'maphead glass' }, h('h2', {}, 'Evidence map (PICOS)'), hint), stage));
    return (await import('./picosmap.js')).picosMap(stage, hint, q || '');
  },
  refcheck: async () => (await import('./refcheck.js')).refcheckPage(),
  jclub: async r => (await import('./jclub.js')).jclubPage(r),
  share: async () => { const S = await import('./sharecard.js'); const host = h('div', { class: 'share-host' }); view.replaceChildren(h('section', { class: 'section narrow share-page' }, h('div', { class: 'kicker' }, 'Community'), h('h1', {}, 'Share Evidara'), h('p', { class: 'meta' }, 'The Evidara mark is a QR code. Choose where it leads and its colours, turn the card to see the details, then share it or download it.'), host)); S.mountShare(host, { extra: [{ id: 'profile', label: 'Evidara for professionals', line: 'Join a verified research community', url: S.TARGETS()[0].url + 'app.html#join' }] }); },
  xp: async r => (await import('./experiment.js')).xpPage(r),
  greylit: async r => (await import('./greylit.js')).greylitSubmit(r || []),
  // Daily briefs now live inside Explore as Posts / Thoughts / Ideas; #briefs (and any old link) opens that door.
  briefs: async r => (await import('./briefs.js')).briefsPage(r),
  read: async r => (await import('./libread.js')).readPage(r),
  builder: async r => (await import('./builder.js')).builder(r),
  profile: async ([sub]) => {
    const me = user();
    if (online() && me?.profile?.member_id && sub !== 'edit' && sub !== 'settings') return (await PD()).dashboard(me.profile.member_id);
    (await V()).profilePage();
    if (online() && me) { const cards = await (await PD()).editProfileCards(); const sec = document.querySelector('#view .section'); if (sec) sec.prepend(...cards); }
  } };
const parent = { vroom: 'lab', pile: 'hub', matrix: 'atlas', picos: 'atlas', paper: 'feed', researcher: 'people', id: 'people', home: 'feed', post: 'feed', article: 'feed', publish: 'publish-with-us', member: 'people', u: 'people', mp: 'feed', briefs: 'feed', read: 'library', xp: 'feed' };
let first = true;

// Evidence atlas: the 3D atlas, MATRIX and the PICOS evidence map are one menu item with a switch on top.
// Each view keeps its own route (deep links still work); the switch is put back first in the page whenever a view redraws.
const EVX = [['atlas', '3D atlas', 'atlas', '#atlas'], ['matrix', 'MATRIX', 'matrix', '#matrix'], ['picos', 'Evidence map (PICOS)', 'chart', '#picos', 'PICOS map']];
let evxObs = null;
function evidenceSwitch(name) {
  evxObs?.disconnect(); evxObs = null;
  if (!EVX.some(([k]) => k === name)) return;
  const bar = h('nav', { class: 'evx', 'aria-label': 'Evidence atlas views' }, ...EVX.map(([k, l, ic, href, short]) =>
    h('a', { href, class: 'evx-tab' + (k === name ? ' on' : ''), 'aria-current': k === name ? 'page' : null }, icon(ic, 16), h('span', { class: short ? 'evx-long' : null }, l), short ? h('span', { class: 'evx-short', 'aria-hidden': 'true' }, short) : null)));
  const put = () => { if (view.firstChild !== bar) view.prepend(bar); };
  put(); evxObs = new MutationObserver(put); evxObs.observe(view, { childList: true });
}

// Navigation generations: a slow page that finishes after a newer page has drawn would paint over it, so when that
// happens the current page is drawn again.
let navGen = 0, drawnGen = 0;
function route() {
  const [name, ...rest] = (location.hash.slice(1).split('?')[0] || 'feed').split('/');
  const fn = routes[name] || explore;
  import('./stats.js').then(S => S.track('view', name in routes ? name : 'feed')).catch(() => {});
  const navKey = name === 'u' && rest[0] && rest[0] === user()?.profile?.member_id ? 'profile' : (parent[name] || name);
  const run = () => {
    const g = ++navGen;
    document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === navKey));
    document.body.dataset.route = name in routes ? name : 'feed';
    view.replaceChildren();
    // Explore is fully styled by critical.css; other pages wait (at most 5 s) for the full stylesheet so they never flash unstyled.
    const css = fn === explore || !window.__evdCss ? null : Promise.race([window.__evdCss, new Promise(r => setTimeout(r, 5000))]);
    evidenceSwitch(name in routes ? name : '');
    Promise.resolve(css).then(() => fn(rest.map(s => { try { return decodeURIComponent(s); } catch { return s; } })))
      .then(() => { if (g === navGen) drawnGen = g; else if (drawnGen === navGen) { drawnGen = 0; route(); } }, e => { if (g !== navGen) { if (drawnGen === navGen) { drawnGen = 0; route(); } return; } throw e; })
      .catch(err => view.replaceChildren(h('div', { class: 'empty' }, `Something went wrong: ${err.message}. `, h('button', { class: 'btn small', type: 'button', onclick: route }, 'Retry'))));
    updateQuotaLine();
    if (name !== 'paper' || !rest[1]) window.scrollTo(0, 0);
  };
  if (first) { first = false; run(); } else transition(run);
}
window.addEventListener('hashchange', route);
// Remember where the person was before opening Report & help, so a report names the page it is about.
window.addEventListener('hashchange', e => { try { const o = new URL(e.oldURL).hash; if (o && !o.startsWith('#report') && !o.startsWith('#help')) sessionStorage.setItem('evd.from', o.slice(0, 200)); } catch {} });
// Overhead panel: the clock, and which quick link is the current page
{
  const clock = document.getElementById('ovpClock');
  const clockT = document.getElementById('ovpClockT') || clock;
  const tick = () => { if (clockT) clockT.textContent = new Date().toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  const mark = () => { const r = (location.hash.slice(1).split(/[/?]/)[0] || 'feed').replace(/^home$/, 'feed'); document.querySelectorAll('[data-ovp]').forEach(a => { const on = a.dataset.ovp === r; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }); };
  tick(); setInterval(tick, 30000); mark(); window.addEventListener('hashchange', mark);
  // Move & Mind health companion behind the clock (loaded on demand; starts by itself only if the member turned it on)
  clock?.addEventListener('click', () => import('./wellbeing.js').then(m => m.openPanel()).catch(() => {}));
  try { const w = JSON.parse(localStorage.getItem('evd:well') || 'null'); if (w && (w.on || w.breakEnd || w.breakLeft || w.walkStart)) (window.requestIdleCallback || setTimeout)(() => import('./wellbeing.js').then(m => m.boot()).catch(() => {})); } catch {}
  // Menu: on desktop and tablet the sidebar is gone; its pages, sign-in and Theme open as a sheet under the panel
  const mb = document.getElementById('ovpMenu'), body = document.body;
  const setOpen = open => { body.classList.toggle('ovp-open', open); mb?.setAttribute('aria-expanded', String(open)); };
  mb?.addEventListener('click', e => { e.stopPropagation(); const open = !body.classList.contains('ovp-open'); setOpen(open); if (open) document.querySelector('#sideNav .snav-item')?.focus(); });
  document.addEventListener('click', e => { if (body.classList.contains('ovp-open') && !e.target.closest('#sideNav, #ovpMenu, .themes-panel')) setOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && body.classList.contains('ovp-open')) { setOpen(false); mb?.focus(); } });
  window.addEventListener('hashchange', () => setOpen(false));
}
window.addEventListener('unhandledrejection', e => { console.warn('Unhandled:', e.reason); });
mountAccount(document.getElementById('acct'));
import('./bgsearch.js').then(B => B.mountSearchIndicator()).catch(() => {});
// Offline: say so plainly; pages then use the copies this device saved (sw.js reading cache).
{ const pill = h('div', { class: 'offline-pill', role: 'status', hidden: true }, 'Offline · showing copies saved on this device'); document.body.append(pill); const upd = () => { pill.hidden = navigator.onLine; }; addEventListener('online', upd); addEventListener('offline', upd); upd(); }
// Retraction warnings on any card with a DOI, checked in idle time.
(window.requestIdleCallback || (f => setTimeout(f, 1500)))(() => { import('./retracted.js').then(R => R.watch()).catch(() => {}); import('./mxfollow.js').then(F => F.notify()).catch(() => {}); import('./qfollow.js').then(Q => Q.notify()).catch(() => {}); import('./preprint.js').then(P => P.watch()).catch(() => {}); }, { timeout: 4000 });
CH().then(C => C.startUnreadBadge()).catch(() => {});   // after first paint: not needed to draw the page
loadMe().then(u => { if (u) syncLibrary(); });
let lastUid = null;
onAuth(u => { const id = u?.id || null; if (id !== lastUid) { lastUid = id; if (u) syncLibrary(); const r = location.hash.split('/')[0]; if (['#profile', '#admin', '#publish', '#messages', '#member', '#u', '#report', '#lab'].includes(r)) route(); } });
startBackground();
startReveal();
startTilt();
startPills();
route();
window.__evdBooted?.();   // boot-home.js: the app has started, so Explore can now fetch the full stylesheet
// about.js onboarding() is a no-op (the tour is manual-only), so it is no longer loaded at startup.

// Always-fresh loads: a network-first service worker means a new deploy is applied automatically, so no manual
// hard refresh. On a later visit, when a new worker takes over, reload once to apply it.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded || !hadController) return; reloaded = true; location.reload(); });
  // updateViaCache:'none' forces the browser to fetch sw.js from the network on every update check instead of its
  // ~10-minute HTTP cache, so a fresh deploy is detected on the very next reload (the HTTP-cached worker script was
  // why a plain reload kept the old worker, which kept serving old hub.js — the Advanced banner missing is exactly
  // that: an old cached hub.js from before the banner commit).
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    // A long-open tab keeps running the JS it loaded when the tab was opened; the browser only checks for a new
    // service worker on navigation or once a day, so a fresh deploy (e.g. the hub's Advanced layer) did not appear
    // in an already-open tab until a manual refresh — opening a NEW tab worked, the old tab did not. Check for an
    // update now, whenever the tab regains focus, and every few minutes. The worker uses skipWaiting + clients.claim,
    // so a found update activates immediately and the controllerchange handler above reloads the page once.
    const check = () => { try { reg.update(); } catch { /* ignore */ } };
    check();
    setInterval(check, 4 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  }).catch(() => { /* SW optional; site works without it */ });
}

// Weekly cache safety net: if this browser has not refreshed its cached build in over 7 days, drop the caches once
// and reload on the latest code — so nobody is ever left stuck on a stale version, even if the update checks above
// never fired. Runs only at page load (never mid-session), sets the timestamp before reloading to avoid any loop,
// and leaves localStorage (library, profile, drafts) untouched. The "Clear cache & reload" button in Profile does
// the same on demand.
(async () => {
  try {
    const KEY = 'evd:cacheRefresh', WEEK = 7 * 24 * 60 * 60 * 1000, now = Date.now();
    const last = +(localStorage.getItem(KEY) || 0);
    if (!last) { localStorage.setItem(KEY, String(now)); return; }   // first ever load: set the baseline, do not reload
    if (now - last > WEEK) {
      localStorage.setItem(KEY, String(now));
      if ('caches' in self) { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); }
      location.reload();
    }
  } catch { /* ignore */ }
})();
