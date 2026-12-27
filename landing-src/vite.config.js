import { defineConfig } from 'vite';
import { createReadStream, statSync } from 'node:fs';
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
const SITE = fileURLToPath(new URL('..', import.meta.url));
const ROOTS = ['js', 'vendor', 'data', 'css', 'assets'].map(d => resolve(SITE, d) + sep);
const FILES = ['app.html'].map(f => resolve(SITE, f));
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.wasm': 'application/wasm', '.txt': 'text/plain', '.html': 'text/html', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
const siteFiles = () => ({
  name: 'evidara-site-files',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      let path;
      try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return next(); }
      if (path === '/sw.js') { res.statusCode = 404; return res.end(); }
      const file = resolve(SITE, '.' + path);
      // Checked after decoding and resolving, so no ../ escape. Anything else falls through to Vite.
      if (!FILES.includes(file) && !ROOTS.some(r => file.startsWith(r))) return next();
      let st; try { st = statSync(file); } catch { st = null; }
      if (!st?.isFile()) { res.statusCode = 404; return res.end(); }   // a real 404, not Vite's HTML fallback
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
