import { defineConfig } from 'vite';
import { createReadStream, readdirSync, readFileSync, statSync, watch } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { extname, resolve, sep } from 'node:path';
// The page is Evidara's home: index.html is written to the site root and its assets to /landing/assets
// (GitHub Pages serves the root at /EviDara/). The rest of the site root is left alone (emptyOutDir: false);
// clean.mjs clears only the old /landing/assets bundle first.
// The code is written against React's API but built with Preact (preact/compat): the same components and hooks in
// about a tenth of react-dom's size. esbuild compiles the JSX for Preact, and the aliases below send every React
// import (ours and lucide-react's) to preact/compat. No plugin is needed; in dev an edit reloads the page.
const compat = {
  'react-dom/client': 'preact/compat/client',
  'react-dom': 'preact/compat',
  'react/jsx-runtime': 'preact/jsx-runtime',
  'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
  react: 'preact/compat',
};
// Dev only: the page loads the Evidence Atlas and the share card from the site root (js/, vendor/, data/), and its
// links open the app (app.html, which also needs css/ and assets/). Those sit outside landing-src, so serve them as
// plain files, untransformed, as GitHub Pages does. Not used by build. sw.js is deliberately not served: a service
// worker on the dev origin would cache Vite's dev modules and serve stale code; both pages run fine without it.
// The app runs from its bundle (js/build, css/build), so this also rebuilds it with tools/build-app.mjs whenever
// js/*.js, css/*.css or app.html change, and reloads open pages; app.html gets Vite's client for that (and for the
// error overlay when a build fails). When only CSS changed, the page is not reloaded: APP_DEV swaps in the
// stylesheets, keeping scroll position and page state.
// CSS in dev: app.html loads the readable source files (css/themes.css, app.css, room.gen.css, room.css, the order
// the build joins them in) instead of css/build/critical.css, so DevTools shows real file names and lines, and
// css/build/full.css (which boot-home.js still adds) is served empty so its minified copies of the same rules do not
// override them. The cascade is the same: the build only splits and minifies these files.
const DEV_CSS = ['themes.css', 'app.css', 'room.gen.css', 'room.css'];
const SITE = fileURLToPath(new URL('..', import.meta.url));
const ROOTS = ['js', 'vendor', 'data', 'css', 'assets'].map(d => resolve(SITE, d) + sep);
const FILES = ['app.html'].map(f => resolve(SITE, f));
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm', '.txt': 'text/plain', '.html': 'text/html', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
const APP_DEV = `// Dev only (served by vite.config.js): live CSS updates for app.html.
import { createHotContext } from '/@vite/client';
const hot = createHotContext('/@evidara/app-dev.js');
hot.on('evidara:css', ({ t }) => {
  for (const old of document.querySelectorAll('link[rel="stylesheet"]')) {
    const u = new URL(old.href, location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith('/css/')) continue;
    u.searchParams.set('t', t);
    // Add the fresh copy right after the old one (same cascade position) and drop the old one once it has loaded,
    // so the page is never unstyled in between.
    const fresh = old.cloneNode(); fresh.href = u.href;
    fresh.onload = fresh.onerror = () => old.remove();
    old.after(fresh);
  }
  console.debug('[evidara] app CSS updated');
});
`;
const siteFiles = () => ({
  name: 'evidara-site-files',
  apply: 'serve',
  configureServer(server) {
    const log = server.config.logger;
    let running = false, again = false, timer = null, failed = false, pending = new Set();
    const build = (why, args = []) => {
      if (running) { again = true; return; }
      running = true; again = false;
      const batch = [...pending]; pending = new Set();
      if (batch.length) why = batch.join(', ');
      // CSS-only changes: rebuild css/build only (build-app falls back to a full build if js/build is not current).
      const cssBatch = batch.length > 0 && batch.every(n => n.startsWith('css/')) && !failed;
      if (!args.length && cssBatch) args = ['--css-only'];
      const t0 = Date.now(); let out = '';
      const p = spawn(process.execPath, ['tools/build-app.mjs', ...args], { cwd: SITE });
      p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
      p.on('close', code => {
        running = false;
        if (args[0] === '--check') { if (code) build('app bundle out of date'); return; }
        if (code === 0) {
          // CSS-only changes swap the stylesheets in place; anything else (a full build, or clearing a failed build's
          // overlay) reloads.
          const cssOnly = cssBatch && !/doing a full build/.test(out);
          log.info(`app rebuilt in ${((Date.now() - t0) / 1000).toFixed(1)} s (${why})${cssOnly ? ', CSS updated in place' : ''}`, { timestamp: true });
          if (cssOnly) server.ws.send('evidara:css', { t: Date.now() });
          else server.ws.send({ type: 'full-reload', path: '*' });
          failed = false;
        } else {
          failed = true;
          // Keep the error message, up to its stack trace (rollup then dumps its whole error object).
          const lines = out.trim().split(/\r?\n/), head = lines.findIndex(l => /^[\w$]*Error\b/.test(l));   // a line that starts with the error's name
          const at = head >= 0 ? head : Math.max(0, lines.findIndex(l => /Error\b/.test(l)));
          const end = lines.findIndex((l, i) => i > at && /^\s+at /.test(l));
          const msg = lines.slice(at, end > at ? Math.min(end, at + 8) : at + 8).join('\n');
          log.error(`app build failed (${why}):\n${msg}`, { timestamp: true });
          server.ws.send({ type: 'error', err: { message: `tools/build-app.mjs failed (${why})\n\n${msg}`, stack: '' } });
        }
        if (again) build('more changes');
      });
    };
    // On Windows the watcher also fires when a file is only read (the build reads every source), so act only when a
    // file's modified time or size actually changed (or it appeared or went away).
    const seen = new Map();
    const sig = name => { try { const t = statSync(resolve(SITE, name)); return `${t.mtimeMs}:${t.size}`; } catch { return 'gone'; } };
    let cssTimer = null;
    const changed = name => {
      const now = sig(name); if (seen.get(name) === now) return; seen.set(name, now);
      // The page reads css/*.css directly, so show a CSS edit at once; the build below still runs to keep css/build
      // current and to report syntax errors.
      if (name.startsWith('css/')) { clearTimeout(cssTimer); cssTimer = setTimeout(() => server.ws.send('evidara:css', { t: Date.now() }), 50); }
      pending.add(name); clearTimeout(timer); timer = setTimeout(() => build(name), 200);
    };
    for (const [dir, ext] of [['js', '.js'], ['css', '.css']])
      for (const f of readdirSync(resolve(SITE, dir))) if (f.endsWith(ext)) seen.set(`${dir}/${f}`, sig(`${dir}/${f}`));
    seen.set('app.html', sig('app.html'));
    const watchDir = (dir, ext) => watch(resolve(SITE, dir), (_, f) => { if (f && !/[\\/]/.test(f) && f.endsWith(ext)) changed(`${dir}/${f}`); });
    const watchers = [watchDir('js', '.js'), watchDir('css', '.css'),
      watch(SITE, (_, f) => { if (f === 'app.html') changed('app.html'); })];
    server.httpServer?.once('close', () => watchers.forEach(w => w.close()));
    build('start', ['--check']);

    server.middlewares.use((req, res, next) => {
      let path;
      try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return next(); }
      if (path === '/sw.js') { res.statusCode = 404; return res.end(); }
      if (path === '/css/build/full.css') {   // see DEV_CSS above
        res.setHeader('Content-Type', 'text/css'); res.setHeader('Cache-Control', 'no-cache');
        return res.end('/* Dev server: the app loads the source stylesheets (css/*.css) instead of this file. */\n');
      }
      if (path === '/@evidara/app-dev.js') { res.setHeader('Content-Type', 'text/javascript'); res.setHeader('Cache-Control', 'no-cache'); return res.end(APP_DEV); }
      const file = resolve(SITE, '.' + path);
      // Checked after decoding and resolving, so no ../ escape. Anything else falls through to Vite.
      if (!FILES.includes(file) && !ROOTS.some(r => file.startsWith(r))) return next();
      let st; try { st = statSync(file); } catch { st = null; }
      if (!st?.isFile()) { res.statusCode = 404; return res.end(); }   // a real 404, not Vite's HTML fallback
      if (file === FILES[0]) {   // app.html: add APP_DEV, which loads Vite's client (same origin, so CSP allows it)
        const html = readFileSync(file, 'utf8').replace('<script type="module" src="js/build/app.js"></script>',
          m => m + '\n<script type="module" src="/@evidara/app-dev.js"></script>')
          .replace('<link rel="stylesheet" href="css/build/critical.css">',
            () => DEV_CSS.map(f => `<link rel="stylesheet" href="css/${f}">`).join('\n'));
        res.setHeader('Content-Type', 'text/html'); res.setHeader('Cache-Control', 'no-cache');
        return res.end(html);
      }
      res.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] || 'application/octet-stream');
      res.setHeader('Content-Length', st.size);
      res.setHeader('Cache-Control', 'no-cache');
      createReadStream(file).pipe(res);
    });
  },
});
export default defineConfig({
  base: './',
  plugins: [siteFiles()],
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  resolve: { alias: Object.entries(compat).map(([find, replacement]) => ({ find: new RegExp(`^${find}$`), replacement })) },
  optimizeDeps: { include: ['preact/compat', 'preact/compat/client', 'lucide-react'] },
  build: { outDir: '..', emptyOutDir: false, assetsDir: 'landing/assets' },
  server: { port: 5173, open: false },
});
