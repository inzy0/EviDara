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

// Upload a grey-literature document (PDF or Word .docx) straight to R2 via the worker, with progress.
// Returns { url, name, size, mime }.
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export function uploadDoc(file, onProgress) {
  if (!online()) return Promise.reject(new Error('Evidara accounts are not connected'));
  const t = token();
  const isDocx = /\.docx$/i.test(file.name || '') || file.type === DOCX_MIME;
  const ctype = isDocx ? DOCX_MIME : 'application/pdf';
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', base() + '/pubdoc?name=' + encodeURIComponent(file.name || (isDocx ? 'document.docx' : 'document.pdf')));
    if (t) x.setRequestHeader('Authorization', 'Bearer ' + t);
    x.setRequestHeader('Content-Type', ctype);
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText || '{}'); } catch {} if (x.status >= 200 && x.status < 300 && j.url) resolve(j); else reject(upErr(j.error || `Upload failed (${x.status})`, x.status)); };
    x.onerror = () => reject(upErr('The upload could not reach Evidara. Check your connection and try again.', 0));
    x.send(file);
  });
}
const upErr = (msg, status) => Object.assign(new Error(msg), { status });

// Upload one supplementary attachment (any format except programs/scripts) for a grey-literature submission.
// Returns { url, name, size, mime, ext }. Errors carry .status (0 = network).
export function uploadSupp(file, onProgress) {
  if (!online()) return Promise.reject(upErr('Evidara accounts are not connected', 0));
  const t = token();
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', base() + '/pubsupp?name=' + encodeURIComponent(file.name || 'attachment'));
    if (t) x.setRequestHeader('Authorization', 'Bearer ' + t);
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText || '{}'); } catch {} if (x.status >= 200 && x.status < 300 && j.url) resolve(j); else reject(upErr(j.error || `Upload failed (${x.status})`, x.status)); };
    x.onerror = () => reject(upErr('The upload could not reach Evidara. Check your connection and try again.', 0));
    x.send(file);
  });
}

// Upload one extracted figure image (data URL) to R2 via the worker. Returns { url }.
export async function uploadFig(dataUrl) {
  if (!online()) throw new Error('Evidara accounts are not connected');
  const m = /^data:([\w/+.-]+);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('bad figure data');
  const bin = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0));
  const r = await fetch(base() + '/pubfig', { method: 'POST', headers: { ...(token() ? { Authorization: 'Bearer ' + token() } : {}), 'Content-Type': m[1] }, body: bin });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.url) throw new Error(j.error || `Figure upload failed (${r.status})`);
  return j;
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
// Email + password accounts (free, stored on the Evidara server). Password recovery uses a one-time code shown at
// sign-up — no email server needed. Each returns after signing the user in; signup/reset also return a new recovery code.
export async function emailSignup({ email, name, password, acceptTerms }) { const res = await api('/auth/signup', { method: 'POST', body: { email, name, password, acceptTerms } }); await finishLogin(res); return res.recoveryCode; }
export async function emailLogin({ email, password, acceptTerms }) { await finishLogin(await api('/auth/login', { method: 'POST', body: { email, password, acceptTerms } })); }
// Set or change this member's password (Google members can then sign in with their Evidara ID or email).
export async function setPassword({ password, current }) { return api('/me/password', { method: 'POST', body: { password, current } }); }
export async function passwordState() { return api('/me/password'); }
export async function emailReset({ email, recoveryCode, newPassword }) { const res = await api('/auth/reset', { method: 'POST', body: { email, recoveryCode, newPassword } }); await finishLogin(res); return res.recoveryCode; }
export async function devSignIn(email, name, acceptTerms = TERMS_VERSION) { await finishLogin(await api('/auth/dev', { method: 'POST', body: { email, name, acceptTerms } })); }
// Shared computers (wards, libraries): sign out and remove everything Evidara kept in this browser, i.e. library,
// notes, history, AI conversations, drafts and settings. Server-side account data is untouched.
export async function signOutAndClear() {
  await signOut();
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  try { const dbs = (await indexedDB.databases?.()) || []; await Promise.all(dbs.map(d => d.name && new Promise(r => { const q = indexedDB.deleteDatabase(d.name); q.onsuccess = q.onerror = q.onblocked = () => r(); }))); } catch {}
  location.replace(location.pathname + '#feed'); location.reload();
}
export async function signOut() { try { await api('/auth/logout', { method: 'POST' }); } catch {} store.set('session', null); me = null; emit(); restrictionBanner(null); toast('Signed out'); }

let gisP = null;
function loadGis() {
  if (gisP) return gisP;
  gisP = new Promise((res, rej) => { if (window.google?.accounts?.id) { res(); return; } const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = res; s.onerror = () => { gisP = null; rej(new Error('Could not load Google sign-in')); }; document.head.append(s); });
  return gisP;
}

// Sign-in sheet: Google button (production) or the local test form (only when the server allows dev logins).
export async function openSignIn({ onClose } = {}) {
  const close = () => { modal.classList.add('out'); setTimeout(() => modal.remove(), 300);  if (typeof onClose === 'function') try { onClose(); } catch {} };
  const gbox = h('div', { class: 'gbtn', hidden: true });
  const err = h('p', { class: 'note bad', hidden: true });
  const showErr = m => { err.textContent = m; err.hidden = false; };
  const agree = h('input', { type: 'checkbox', 'aria-label': 'Accept the Evidara terms' });
  const gate = h('p', { class: 'meta gatehint' }, 'Tick the box above to show the sign-in button.');
  agree.addEventListener('change', () => { gbox.hidden = !agree.checked; gate.hidden = agree.checked; modal.querySelectorAll('.devlogin button').forEach(b => (b.disabled = !agree.checked)); emailSubmit.disabled = !agree.checked; });
  const devForm = CONFIG.devLogin ? (() => {
    const em = h('input', { type: 'text', placeholder: 'email for local testing', 'aria-label': 'Email' }), nm = h('input', { type: 'text', placeholder: 'name', 'aria-label': 'Name' });
    return h('div', { class: 'devlogin' }, h('div', { class: 'meta' }, 'Local test sign-in (only works on a server with DEV_LOGIN on)'), em, nm,
      h('button', { class: 'btn', type: 'button', disabled: true, onclick: async () => { try { await devSignIn(em.value.trim(), nm.value.trim(), TERMS_VERSION); close(); } catch (e) { showErr(e.message); } } }, 'Sign in (test)'));
  })() : null;
  // Email + password sign-in / create account / forgot-password (recovery code), all on the free Evidara server.
  let emode = 'login';
  const efEmail = h('input', { type: 'text', placeholder: 'Email or Evidara ID', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Email or Evidara ID' });
  const efName = h('input', { type: 'text', placeholder: 'Your name', autocomplete: 'name', 'aria-label': 'Name' });
  const efPw = h('input', { type: 'password', placeholder: 'Password (8+ characters)', autocomplete: 'current-password', 'aria-label': 'Password' });
  const efCode = h('input', { type: 'text', placeholder: 'Recovery code (XXXX-XXXX-XXXX-XXXX)', 'aria-label': 'Recovery code' });
  const efNew = h('input', { type: 'password', placeholder: 'New password (8+ characters)', 'aria-label': 'New password' });
  const emailBox = h('div', { class: 'emailauth' });
  const emailSubmit = h('button', { class: 'btn', type: 'button', disabled: true, onclick: runEmail }, 'Sign in');
  for (const i of [efEmail, efPw, efNew, efCode]) i.addEventListener('keydown', e => { if (e.key === 'Enter' && !emailSubmit.disabled) { e.preventDefault(); runEmail(); } });
  async function runEmail() {
    if (!agree.checked) { showErr('Please accept the terms first'); return; }
    const email = efEmail.value.trim(); err.hidden = true;
    try {
      emailSubmit.disabled = true; emailSubmit.textContent = 'Please wait…';
      if (emode === 'login') { await emailLogin({ email, password: efPw.value, acceptTerms: TERMS_VERSION }); close(); }
      else if (emode === 'signup') { const code = await emailSignup({ email, name: efName.value.trim(), password: efPw.value, acceptTerms: TERMS_VERSION }); showRecovery(code, 'Account created'); }
      else { const code = await emailReset({ email, recoveryCode: efCode.value.trim(), newPassword: efNew.value }); showRecovery(code, 'Password reset'); }
    } catch (e) { showErr(e.message); emailSubmit.disabled = !agree.checked; drawEmail(); }
  }
  const tabBtn = (m, l) => h('button', { type: 'button', class: 'segb' + (emode === m ? ' on' : ''), onclick: () => { emode = m; err.hidden = true; drawEmail(); } }, l);
  function drawEmail() {
    emailSubmit.textContent = emode === 'login' ? 'Sign in' : emode === 'signup' ? 'Create account' : 'Reset password';
    emailSubmit.disabled = !agree.checked;
    // Sign in and reset accept an email or an Evidara ID; creating an account needs a real email.
    efEmail.type = emode === 'signup' ? 'email' : 'text';
    efEmail.placeholder = emode === 'signup' ? 'Email' : 'Email or Evidara ID (e.g. PHYS-913Z6W)';
    efEmail.setAttribute('aria-label', emode === 'signup' ? 'Email' : 'Email or Evidara ID');
    emailBox.replaceChildren(
      h('div', { class: 'seg small authtabs' }, tabBtn('login', 'Sign in'), tabBtn('signup', 'Create account'), tabBtn('reset', 'Forgot?')),
      emode === 'signup' ? efName : null,
      efEmail,
      emode === 'reset' ? efCode : null,
      emode === 'reset' ? efNew : efPw,
      emode === 'reset' ? h('p', { class: 'meta' }, 'Enter the recovery code you saved when you created the account (or set your password).') : null,
      emode === 'login' ? h('p', { class: 'meta' }, 'Joined with Google? Sign in with Google once, then set a password under Profile → Your data to use your Evidara ID.') : null,
      emailSubmit);
  }
  function showRecovery(code, title) {
    const card = modal.querySelector('.modal-card');
    card.replaceChildren(
      h('div', { class: 'kicker' }, 'Evidara account'), h('h2', {}, title),
      h('p', { class: 'note' }, 'Save this recovery code somewhere safe. It is the ONLY way to reset your password if you forget it — no email is used, and you will not see it again.'),
      h('div', { class: 'reccode' }, code),
      h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end;margin-top:14px' },
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { try { navigator.clipboard.writeText(code); toast('Recovery code copied'); } catch { toast('Copy it manually'); } } }, 'Copy code'),
        h('button', { class: 'btn', type: 'button', onclick: close }, 'Done — I saved it')));
  }
  drawEmail();
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sign in' },
    h('div', { class: 'modal-card glass signin' },
      h('div', { class: 'kicker' }, 'Evidara account'), h('h2', {}, 'Sign in'),
      h('p', { class: 'meta' }, 'Sign in to like, follow, sync your library and request verification. Verified healthcare members can publish, discuss with authors and share videos.'),
      !online() ? h('p', { class: 'note' }, 'Accounts are not connected on this site yet. Everything still works on this device.') : null,
      online() ? h('div', { class: 'signterms' }, h('b', {}, 'Rules, regulations and terms'), h('div', { class: 'termsscroll' }, termsList({ compact: true })),
        h('label', { class: 'row agree' }, agree, h('span', {}, 'I am 18 or older and I accept the Evidara rules, regulations and terms (', h('a', { href: '#terms', target: '_blank' }, 'full page'), ')')), gate) : null,
      err,
      online() ? emailBox : null,
      online() && CONFIG.googleClientId ? h('div', { class: 'authdiv' }, h('span', {}, 'or')) : null,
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
      me.admin ? h('a', { class: 'adminbtn', href: '#admin', title: 'Admin portal', 'aria-label': 'Admin portal', dataset: { nav: 'admin' } }, icon('check', 18), h('span', {}, 'Admin')) : null),
      h('button', { class: 'snav-item signout', type: 'button', title: 'Sign out of Evidara on this device', onclick: async () => { if (!confirm('Sign out of Evidara on this device?')) return; await signOut(); if (location.hash.startsWith('#admin') || location.hash.startsWith('#profile')) location.hash = '#feed'; } },
        h('span', { class: 'ico' }, icon('external', 20)), h('span', { class: 'lbl' }, 'Sign out')));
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
