// "Bring your own storage": large photos and videos go to the member's own Google Drive (15 GB free per Google
// account, owned by them). Evidara stores only the file ID, so platform storage never runs out.
// Scope drive.file: Evidara can only see files it creates. Files are shared "anyone with the link can view" so other
// members can see them; the member can delete them from their Drive at any time.
import { CONFIG } from './config.js';

let token = null, exp = 0, gisP = null, tokenClient = null;
function loadGis() {
  if (gisP) return gisP;
  gisP = new Promise((res, rej) => { if (window.google?.accounts?.oauth2) { res(); return; } const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = res; s.onerror = () => { gisP = null; rej(new Error('Could not load Google')); }; document.head.append(s); });
  return gisP;
}
export const driveReady = () => !!CONFIG.googleClientId;
// Preload the Google script as soon as this module loads, so that when the user clicks "Upload" the OAuth popup can open
// straight from that click (transient user activation) instead of after an awaited network load -- which is what the
// browser's popup blocker catches ("Failed to open popup window").
const POPUP_MSG = 'Your browser blocked the Google sign-in popup. Allow pop-ups for this site (the icon in the address bar), then tap Upload again.';
function ensureClient() { if (!tokenClient && window.google?.accounts?.oauth2) tokenClient = window.google.accounts.oauth2.initTokenClient({ client_id: CONFIG.googleClientId, scope: 'https://www.googleapis.com/auth/drive.file', callback: () => {}, error_callback: () => {} }); return tokenClient; }
// Preload the Google script AND build the token client ahead of time, so the OAuth popup can be opened synchronously from
// the user's click. Any await (even an already-resolved one) between the click and requestAccessToken() makes the browser
// treat the popup as not user-initiated and block it ("Failed to open popup window").
// Started once the page has loaded and the browser is idle, so the 100 KB script never competes with first paint;
// still long before anyone can reach an Upload button.
if (CONFIG.googleClientId) {
  const pre = () => loadGis().then(ensureClient).catch(() => {});
  const idle = () => (window.requestIdleCallback ? requestIdleCallback(pre, { timeout: 6000 }) : setTimeout(pre, 2000));
  if (document.readyState === 'complete') idle(); else addEventListener('load', idle, { once: true });
}
// Resolves the token. MUST be reached from a direct click with no await in front of it when the client is already built
// (the common case, since we preload). Only the very first use before preload finishes awaits loadGis().
function requestToken() {
  return new Promise((resolve, reject) => {
    tokenClient.callback = r => { if (r.error) { reject(new Error(r.error_description || r.error)); return; } token = r.access_token; exp = Date.now() + (r.expires_in - 60) * 1000; resolve(token); };
    tokenClient.error_callback = e => { const t = e?.type || ''; reject(new Error(/popup_failed|popup_closed/.test(t) ? POPUP_MSG : (e?.message || 'Google Drive permission was not given'))); };
    try { tokenClient.requestAccessToken(); }
    catch (e) { reject(new Error(/popup/i.test(e?.message || '') ? POPUP_MSG : (e?.message || 'Could not start Google sign-in'))); }
  });
}
async function getToken() {
  if (token && Date.now() < exp) return token;
  if (!driveReady()) throw new Error('Google Drive is not connected on this site');
  if (!tokenClient) { await loadGis(); ensureClient(); }  // first-use fallback only; preload normally wins the race
  if (!tokenClient) throw new Error('Could not load Google');
  return requestToken();
}
// Call from a direct click (user gesture) before opening the file picker, so the Google popup opens cleanly.
export const prewarmDrive = () => getToken();
async function g(path, opts = {}) {
  const r = await fetch('https://www.googleapis.com' + path, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Google Drive error ${r.status}`);
  return r.json();
}
let folderId = null;
async function folder() {
  if (folderId) return folderId;
  const q = encodeURIComponent("name='Evidara media' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const f = await g(`/drive/v3/files?q=${q}&fields=files(id)`);
  folderId = f.files?.[0]?.id || (await g('/drive/v3/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Evidara media', mimeType: 'application/vnd.google-apps.folder' }) })).id;
  return folderId;
}
// Upload one file; resolves {id, mime, name}. onProgress(0..1) is called for large files.
export async function uploadToDrive(file, onProgress) {
  await getToken();
  const parent = await folder();
  const init = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,mimeType,name', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Upload-Content-Type': file.type || 'application/octet-stream' },
    body: JSON.stringify({ name: file.name, parents: [parent] }) });
  if (!init.ok) throw new Error(`Google Drive error ${init.status}`);
  const loc = init.headers.get('Location');
  const meta = await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open('PUT', loc); x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => (x.status < 300 ? resolve(JSON.parse(x.responseText)) : reject(new Error(`Upload failed (${x.status})`)));
    x.onerror = () => reject(new Error('Upload failed')); x.send(file);
  });
  await g(`/drive/v3/files/${meta.id}/permissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone' }) });
  return { id: meta.id, mime: meta.mimeType || file.type, name: meta.name || file.name };
}
export const driveImage = (id, w = 1600) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${w}`;
export const driveVideoEmbed = id => `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`;
export const driveOpen = id => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
