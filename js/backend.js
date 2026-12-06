// Evidara backend client. When CONFIG.apiUrl is set, accounts, profiles, verification, publishing, discussion,
// likes, follows, library sync, shared videos and AI images go through the Evidara API (worker/).
// Without it, the site keeps working in "this device" mode.
import { h, store, toast } from './util.js';
import { icon } from './icons.js';
import { CONFIG } from './config.js';
import { TERMS_VERSION, termsList, ensureTerms, showNotices, restrictionBanner } from './terms.js';

export const online = () => !!CONFIG.apiUrl;
const base = () => CONFIG.apiUrl.replace(/\/$/, '');
let me = null, meLoaded = false;
const subs = new Set();
export const onAuth = fn => { subs.add(fn); return () => subs.delete(fn); };
const emit = () => subs.forEach(fn => { try { fn(me); } catch {} });
export const user = () => me;
export const token = () => store.get('session', null)?.token || null;

export async function api(path, { method = 'GET', body, raw, headers = {} } = {}) {
  if (!online()) throw new Error('Evidara accounts are not connected yet');
  const t = token();
  let r;
  try {
    r = await fetch(base() + path, { method, headers: { ...(t ? { Authorization: 'Bearer ' + t } : {}), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw || (body ? JSON.stringify(body) : undefined) });
  } catch { throw new Error('Cannot reach the Evidara server'); }
  const j = (r.headers.get('content-type') || '').includes('json') ? await r.json().catch(() => ({})) : null;
  if (r.status === 401 && t && path !== '/auth/logout') { store.set('session', null); me = null; emit(); }
  if (r.status === 428) ensureTerms({ api, signOut, onDone: () => loadMe(true) });
  if (!r.ok) throw new Error(j?.error || `Server error ${r.status}`);
  return j ?? r;
}

// Upload one media file (image/video/audio) straight to R2 via the worker, with progress. Returns {type, src, mime, name, size}.
// This replaces sending large base64 inside a post body (which made big posts hang).
export function uploadMedia(file, onProgress) {
  if (!online()) return Promise.reject(new Error('Evidara accounts are not connected'));
  const t = token();
  const qs = '?name=' + encodeURIComponent(file.name || 'file');
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', base() + '/mupload' + qs);
    if (t) x.setRequestHeader('Authorization', 'Bearer ' + t);
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText || '{}'); } catch {} if (x.status >= 200 && x.status < 300 && j.src) resolve(j); else reject(new Error(j.error || `Upload failed (${x.status})`)); };
    x.onerror = () => reject(new Error('Upload failed — check your connection'));
    x.send(file);
  });
}

export async function loadMe(force = false) {
  if (!online()) return null;
  if (meLoaded && !force) return me;
  let notices = [];
  try { if (token()) { const r = await api('/me'); me = r.user; notices = r.notices || []; } else me = null; } catch { me = null; }
  meLoaded = true; emit();
  restrictionBanner(me?.restriction || null);
  if (me && !me.termsOk) ensureTerms({ api, signOut, onDone: () => loadMe(true) });
  if (me) showNotices(notices, { api });
  return me;
}
async function finishLogin(res) { store.set('session', { token: res.token, expires: res.expires }); await loadMe(true); toast(`Signed in${me?.name ? ' as ' + me.name : ''}`); }
export async function devSignIn(email, name, acceptTerms = TERMS_VERSION) { await finishLogin(await api('/auth/dev', { method: 'POST', body: { email, name, acceptTerms } })); }
export async function signOut() { try { await api('/auth/logout', { method: 'POST' }); } catch {} store.set('session', null); me = null; emit(); restrictionBanner(null); toast('Signed out'); }

let gisP = null;
function loadGis() {
  if (gisP) return gisP;
  gisP = new Promise((res, rej) => { if (window.google?.accounts?.id) { res(); return; } const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = res; s.onerror = () => { gisP = null; rej(new Error('Could not load Google sign-in')); }; document.head.append(s); });
  return gisP;
}

// Sign-in sheet: Google button (production) or the local test form (only when the server allows dev logins).
export async function openSignIn() {
  const close = () => { modal.classList.add('out'); setTimeout(() => modal.remove(), 300); };
  const gbox = h('div', { class: 'gbtn', hidden: true });
  const err = h('p', { class: 'note bad', hidden: true });
  const showErr = m => { err.textContent = m; err.hidden = false; };
  const agree = h('input', { type: 'checkbox', 'aria-label': 'Accept the Evidara terms' });
  const gate = h('p', { class: 'meta gatehint' }, 'Tick the box above to show the sign-in button.');
  agree.addEventListener('change', () => { gbox.hidden = !agree.checked; gate.hidden = agree.checked; modal.querySelectorAll('.devlogin button').forEach(b => (b.disabled = !agree.checked)); });
  const devForm = CONFIG.devLogin ? (() => {
    const em = h('input', { type: 'text', placeholder: 'email for local testing', 'aria-label': 'Email' }), nm = h('input', { type: 'text', placeholder: 'name', 'aria-label': 'Name' });
    return h('div', { class: 'devlogin' }, h('div', { class: 'meta' }, 'Local test sign-in (only works on a server with DEV_LOGIN on)'), em, nm,
      h('button', { class: 'btn', type: 'button', disabled: true, onclick: async () => { try { await devSignIn(em.value.trim(), nm.value.trim(), TERMS_VERSION); close(); } catch (e) { showErr(e.message); } } }, 'Sign in (test)'));
  })() : null;
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sign in' },
    h('div', { class: 'modal-card glass signin' },
      h('div', { class: 'kicker' }, 'EVIDARA ACCOUNT'), h('h2', {}, 'Sign in'),
      h('p', { class: 'meta' }, 'Sign in to like, follow, sync your library and request verification. Verified healthcare members can publish, discuss with authors and share videos.'),
      !online() ? h('p', { class: 'note' }, 'Accounts are not connected on this site yet. Everything still works on this device.') : null,
      online() ? h('div', { class: 'signterms' }, h('b', {}, 'Rules, regulations and terms'), h('div', { class: 'termsscroll' }, termsList({ compact: true })),
        h('label', { class: 'row agree' }, agree, h('span', {}, 'I am 18 or older and I accept the Evidara rules, regulations and terms (', h('a', { href: '#terms', target: '_blank' }, 'full page'), ')')), gate) : null,
      err,
      online() && CONFIG.googleClientId ? gbox : null,
      online() && !CONFIG.googleClientId && !CONFIG.devLogin ? h('p', { class: 'note' }, 'Google sign-in is not configured yet.') : null,
      online() ? devForm : null,
      h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Close'))));
  document.body.append(modal);
  if (online() && CONFIG.googleClientId) {
    try {
      await loadGis();
      window.google.accounts.id.initialize({ client_id: CONFIG.googleClientId, callback: async resp => { if (!agree.checked) { showErr('Accept the terms first'); return; } try { await finishLogin(await api('/auth/google', { method: 'POST', body: { credential: resp.credential, acceptTerms: TERMS_VERSION } })); close(); } catch (e) { showErr(e.message); } } });
      window.google.accounts.id.renderButton(gbox, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with' });
    } catch (e) { gbox.textContent = e.message; }
  }
}

// Account chip in the sidebar.
export function mountAccount(slot) {
  const draw = () => {
    if (!online()) { slot.replaceChildren(h('button', { class: 'snav-item acct', type: 'button', onclick: openSignIn }, h('span', { class: 'ico' }, icon('profile', 22)), h('span', { class: 'lbl' }, 'This device'))); return; }
    if (!me) { slot.replaceChildren(h('button', { class: 'snav-item acct', type: 'button', onclick: openSignIn }, h('span', { class: 'ico' }, icon('profile', 22)), h('span', { class: 'lbl' }, 'Sign in'))); return; }
    const initials = (me.name || me.email).split(/[\s@]+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
    slot.replaceChildren(h('div', { class: 'acctrow' }, h('a', { class: 'snav-item acct on-acct', href: '#profile', title: me.email },
      h('span', { class: 'ico' }, me.picture ? h('img', { class: 'acct-pic', src: me.picture, alt: '', referrerpolicy: 'no-referrer' }) : h('span', { class: 'av' }, initials)),
      h('span', { class: 'lbl' }, h('b', {}, me.name || me.email), h('small', {}, me.admin ? 'Admin' : me.verified ? `Verified · ${me.profile?.member_id || ''}` : (me.profile?.member_id || 'Member')))),
      me.admin ? h('a', { class: 'adminbtn', href: '#admin', title: 'Admin portal', 'aria-label': 'Admin portal', dataset: { nav: 'admin' } }, icon('check', 18), h('span', {}, 'Admin')) : null));
  };
  onAuth(draw); draw();
}

// Guard for healthcare-only actions. Returns true when allowed; otherwise explains and returns false.
export function requireVerified(action = 'do this') {
  if (!online()) return true;
  if (!me) { toast(`Sign in to ${action}`); openSignIn(); return false; }
  if (!me.verified && !me.admin) { toast(`Only verified healthcare members can ${action}. Request verification in your Profile.`); return false; }
  return true;
}
export function requireSignedIn(action = 'do this') {
  if (!online()) return true;
  if (!me) { toast(`Sign in to ${action}`); openSignIn(); return false; }
  return true;
}
