// Anonymous usage counters for the admin analytics page: which pages, searches, AI modes and features are used.
// Sends only event kinds and short labels, batched; no account id, nothing about the person.
import { CONFIG } from './config.js';

const q = [];
let timer = null, sentFirst = false;
export function track(k, l = '') {
  if (!CONFIG.apiUrl) return;
  q.push({ k, l: String(l).slice(0, 80) });
  if (q.length >= 20) flush(); else if (!timer) timer = setTimeout(flush, 4000);
}
export function flush() {
  clearTimeout(timer); timer = null;
  if (!q.length || !CONFIG.apiUrl) return;
  const e = q.splice(0, 25);
  const body = JSON.stringify({ e, ref: sentFirst ? '' : document.referrer || '' });
  sentFirst = true;
  try {
    fetch(CONFIG.apiUrl.replace(/\/$/, '') + '/t', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
  } catch { /* ignore */ }
  if (q.length) timer = setTimeout(flush, 1000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('error', e => track('error', String(e.message || 'error').slice(0, 80)));
