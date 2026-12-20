// Minimal headless-Chromium CDP driver for the client-side verification suites.
// No dependencies beyond Node 18+ (global fetch + WebSocket). Launches its own headless
// Chromium, connects over the DevTools protocol, and exposes a tiny evaluate() helper.
//
// Config via env:
//   CHROME     path to a Chromium/Chrome binary (required if the default path is absent)
//   CDP_PORT   remote-debugging port (default 9393)
//   PROFILE    user-data-dir (default: a temp dir next to this file)
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_CHROME = 'C:/Users/inzam/AppData/Local/ms-playwright/chromium-1217/chrome-win64/chrome.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch({ chrome = process.env.CHROME || DEFAULT_CHROME, port = Number(process.env.CDP_PORT) || 9393 } = {}) {
  const dir = process.env.PROFILE || mkdtempSync(join(tmpdir(), 'evd-cdp-'));
  const proc = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--window-size=1400,1000', `--user-data-dir=${dir}`], { stdio: 'ignore' });

  let ws = null;
  for (let i = 0; i < 60; i++) {
    try { const j = await (await fetch(`http://localhost:${port}/json/list`)).json(); const p = j.find(t => t.type === 'page'); if (p?.webSocketDebuggerUrl) { ws = p.webSocketDebuggerUrl; break; } } catch {}
    await sleep(250);
  }
  if (!ws) { proc.kill(); throw new Error('Chromium did not start — set CHROME to a valid binary path'); }

  const sock = new WebSocket(ws);
  let id = 0; const waits = new Map(); const events = [];
  sock.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } if (m.method) events.push(m); });
  await new Promise(res => sock.addEventListener('open', res));
  const send = (method, params = {}) => new Promise(res => { const i = ++id; waits.set(i, res); sock.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');

  // Auto-accept any window.confirm/alert so headless never stalls on a dialog.
  send('Page.javascriptDialogOpening', {});
  (async function pump() { for (;;) { const d = events.find(e => e.method === 'Page.javascriptDialogOpening'); if (d) { events.splice(events.indexOf(d), 1); await send('Page.handleJavaScriptDialog', { accept: true }); } await sleep(120); } })();

  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) return { __exc: JSON.stringify(r.result.exceptionDetails).slice(0, 500) };
    return r.result?.result?.value;
  };
  const navigate = async (url, settle = 1800) => { await send('Page.navigate', { url }); await sleep(settle); };
  const pageErrors = () => events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => (e.params?.exceptionDetails?.exception?.description || e.params?.exceptionDetails?.text || '').slice(0, 180));
  const close = () => { try { sock.close(); } catch {} proc.kill(); };

  return { ev, navigate, send, events, pageErrors, close, sleep };
}
