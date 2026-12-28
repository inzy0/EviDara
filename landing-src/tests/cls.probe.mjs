// Load-only layout-shift probe: node tests/cls.probe.mjs <url> [w h]
import { chromium } from '@playwright/test';
const [url, w = 1440, h = 900] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' }); const p = await (await b.newContext({ viewport: { width: +w, height: +h } })).newPage();
await p.addInitScript(() => { window.__s = []; new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__s.push([+e.value.toFixed(4), (e.sources || []).map(s => s.node ? (s.node.id || String(s.node.className).slice(0, 24) || s.node.tagName) : '?').join('+'), Math.round(e.startTime)]); }).observe({ type: 'layout-shift', buffered: true }); });
await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(4000);
const s = await p.evaluate(() => window.__s); console.log(url, w, 'CLS', s.reduce((a, x) => a + x[0], 0).toFixed(4), JSON.stringify(s.slice(0, 6)));
await b.close();
