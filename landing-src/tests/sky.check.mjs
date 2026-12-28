// Playwright check for the sunset-to-sunrise section (src/sky/). Uses the installed Google Chrome (channel 'chrome'),
// so `npx playwright install` is not needed. Serve the site first, e.g. from the repo root:
//   python -m http.server 8765 --bind 127.0.0.1
// then:  node tests/sky.check.mjs <outDir> [baseURL]
// Writes screenshots plus boxes.json (text boxes and ink per shot, for the contrast measurement) to outDir.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const [outDir = 'sky-shots', base = 'http://127.0.0.1:8765/'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const STOPS = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 1];
const boxes = [], report = [];
const log = (...a) => { const s = a.join(' '); report.push(s); console.log(s); };

async function open(browser, { w, h, mobile = false, reduced = false }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage(); const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  await page.addInitScript(() => {
    window.__cls = 0; window.__long = []; window.__shifts = [];
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; const n = e.sources?.[0]?.node; window.__shifts.push([+e.value.toFixed(4), n ? (n.id || n.className || n.tagName) + '' : '?', Math.round(e.startTime)]); } }).observe({ type: 'layout-shift', buffered: true }); } catch {}
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch {}
  });
  await page.goto(base + 'index.html', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  return { ctx, page, errors };
}
// scroll to the section's start so the lazy load runs, then wait for the hook
async function arm(page) {
  await page.evaluate(() => { const s = document.getElementById('sky'); scrollTo(0, s.getBoundingClientRect().top + scrollY - innerHeight); });
  await page.waitForFunction(() => window.__sky && window.__sky.end && window.__sky.end() > 0, null, { timeout: 30000 });
}
const goTo = async (page, p, settle = 1600) => {
  await page.evaluate(p => { const s = window.__sky.start(), e = window.__sky.end(); scrollTo(0, s + (e - s) * p); }, p);
  await page.waitForTimeout(settle);
};
async function capture(page, tag) {
  for (const p of STOPS) {
    await goTo(page, p);
    const name = `${tag}_${String(Math.round(p * 100)).padStart(3, '0')}`;
    await page.screenshot({ path: `${outDir}/${name}.png` });
    const info = await page.evaluate(() => {
      const st = document.querySelector('.sky-stage'), ink = getComputedStyle(st).getPropertyValue('--sky-ink').trim();
      const vis = [...document.querySelectorAll('.sky-stage .sky-m')].map(m => {
        const spans = [...m.querySelectorAll('.sky-ln > span')].filter(s => +getComputedStyle(s).opacity > 0.9);
        return spans.map(s => { const r = s.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }).filter(b => b[2] > 4 && b[1] > 0 && b[1] < innerHeight);
      }).flat();
      return { ink, vis, prog: window.__sky.progress(), stats: window.__sky.stats(), sky: document.documentElement.dataset.sky || '' };
    });
    boxes.push({ name, dpr: page.viewportSize().width < 500 ? 2 : 1, ...info });
    log(`${name}: progress ${info.prog?.toFixed(3)} ink ${info.ink} lines visible ${info.vis.length} nav ${info.sky || 'dark'} dpr ${info.stats?.dpr} q ${info.stats?.quality}`);
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  // 1. the seven stops at desktop and phone
  for (const [tag, w, h, mobile] of [['d', 1440, 900, false], ['m', 390, 844, true]]) {
    const { ctx, page, errors } = await open(browser, { w, h, mobile });
    await arm(page);
    log(`${tag}: renderer`, await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const x = g?.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'n/a'; }));
    await capture(page, tag);
    if (tag === 'd') {
      // 2. scrolling backwards: progress must follow down again
      await goTo(page, 0.85); await goTo(page, 0.3, 2000);
      log('backwards to 0.30: progress', (await page.evaluate(() => window.__sky.progress())).toFixed(3));
      await page.screenshot({ path: `${outDir}/d_back_030.png` });
      // 3. frame timing while wheel-scrolling through the whole section
      await goTo(page, 0, 800);
      const frames = page.evaluate(() => new Promise(res => { const t = []; let l = performance.now(); const f = n => { t.push(n - l); l = n; if (t.length < 360) requestAnimationFrame(f); else res(t); }; requestAnimationFrame(f); }));
      for (let i = 0; i < 70; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(16); }
      const t = (await frames).slice(5).sort((a, b) => a - b), q = k => t[Math.floor(t.length * k)].toFixed(1);
      log(`frame interval ms: p50 ${q(0.5)} p95 ${q(0.95)} max ${t[t.length - 1].toFixed(1)} (over ${t.length} frames)`);
      // 4. resize mid-section
      await goTo(page, 0.5); await page.setViewportSize({ width: 1000, height: 700 }); await page.waitForTimeout(900);
      await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(1500);
      log('after resize: progress', (await page.evaluate(() => window.__sky.progress())).toFixed(3), 'canvas', await page.evaluate(() => { const c = document.querySelector('.sky-cv'); return c.width + 'x' + c.height; }));
      // 5. refresh at 50%
      await goTo(page, 0.5); await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.__sky && window.__sky.end && window.__sky.end() > 0, null, { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2500);
      log('after refresh at 0.5: progress', await page.evaluate(() => window.__sky?.progress()?.toFixed(3) ?? 'not armed'));
      await page.screenshot({ path: `${outDir}/d_refresh_050.png` });
    }
    log(`${tag}: CLS ${(await page.evaluate(() => window.__cls)).toFixed(4)} top shifts ${JSON.stringify(await page.evaluate(() => window.__shifts.sort((a, b) => b[0] - a[0]).slice(0, 4)))}, long tasks ${JSON.stringify(await page.evaluate(() => window.__long.slice(-12)))}`);
    log(`${tag}: console errors: ${errors.length ? errors.join(' | ') : 'none'}`);
    await ctx.close();
  }
  // 6. reduced motion: static scenes, no canvas, no pin
  {
    const { ctx, page, errors } = await open(browser, { w: 1440, h: 900, reduced: true });
    await page.evaluate(() => document.getElementById('sky').scrollIntoView()); await page.waitForTimeout(1200);
    const r = await page.evaluate(() => ({ mode: document.getElementById('sky').dataset.mode, scenes: document.querySelectorAll('.sky-scene').length, canvas: !!document.querySelector('.sky-cv'), h: Math.round(document.getElementById('sky').getBoundingClientRect().height / innerHeight * 100) }));
    log('reduced motion:', JSON.stringify(r), 'errors', errors.length);
    for (const [i, el] of (await page.$$('.sky-scene')).entries()) await el.screenshot({ path: `${outDir}/rm_${i}.png` });
    await ctx.close();
  }
  // 7. WebGL off: same static scenes
  {
    const b2 = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-webgl', '--disable-3d-apis'] });
    const ctx = await b2.newContext({ viewport: { width: 1440, height: 900 } }); const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(base + 'index.html', { waitUntil: 'load' }); await page.waitForTimeout(2500);
    await page.evaluate(() => document.getElementById('sky').scrollIntoView()); await page.waitForTimeout(1200);
    log('webgl off:', JSON.stringify(await page.evaluate(() => ({ mode: document.getElementById('sky').dataset.mode, scenes: document.querySelectorAll('.sky-scene').length }))), 'page errors', errors.length ? errors.join(' | ') : 'none');
    await page.screenshot({ path: `${outDir}/nogl.png` });
    await b2.close();
  }
} finally {
  await browser.close();
  writeFileSync(`${outDir}/boxes.json`, JSON.stringify(boxes, null, 1));
  writeFileSync(`${outDir}/report.txt`, report.join('\n'));
}
