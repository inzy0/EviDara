// Builds the app bundle in js/build/ from the source modules in js/.
//
// Why: the app is ~120 small ES modules. On a cold load the browser had to fetch ~70 of them before the
// first paint, and on some networks a few GitHub Pages requests stall for 20-30 s, which held up the whole
// page. The bundle cuts the first paint to three requests:
//   js/build/app.js        tiny entry (stable name; the service worker revalidates it)
//   js/build/core-HASH.js  the shell + Explore + the modules app.js starts at boot
//   js/build/p-NAME-HASH.js one chunk per on-demand page, plus shared-HASH.js for code those pages share
// Hashed chunks never change once written, so the service worker can serve them straight from its cache.
//
// Usage (from the site folder):
//   node tools/build-app.mjs            rebuild js/build/ — run after ANY change to js/*.js, before committing
//   node tools/build-app.mjs --check    exit 1 if js/build/ is older than the sources (a fingerprint of js/*.js
//                                       is stored in js/build/sources.sha256)
// A stale bundle would keep serving the old code, so always commit js/build/ together with the js/*.js change.
// Build tools come from landing-src/node_modules (rollup + esbuild).
import { createRequire } from 'node:module';
import { rmSync, mkdirSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SRC = path.resolve(arg('--src', ROOT));
const OUT = path.resolve(ROOT, arg('--out', 'js/build'));
// Fingerprint of the sources: every js/*.js (not js/build), sorted by name, line endings normalised.
const fingerprint = dir => { const hsh = createHash('sha256'); for (const f of readdirSync(dir).filter(f => f.endsWith('.js')).sort()) hsh.update(f + '\0' + readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n') + '\0'); return hsh.digest('hex'); };
const FP = path.join(OUT, 'sources.sha256');
if (process.argv.includes('--check')) {
  const want = fingerprint(path.join(SRC, 'js')), have = existsSync(FP) ? readFileSync(FP, 'utf8').trim() : '';
  if (want === have) { console.log('build-app: js/build is up to date'); process.exit(0); }
  console.error('build-app: js/build is STALE — run: node tools/build-app.mjs'); process.exit(1);
}
const req = createRequire(path.join(ROOT, 'landing-src', 'package.json'));
const { rollup } = await import(pathToFileURL(req.resolve('rollup')).href);
const esbuild = req('esbuild');

const ENTRY = path.join(SRC, 'js', 'app.js');
// Modules app.js imports dynamically at boot on every page load (chat.js: the unread badge), plus
// history.js, which Explore's search box awaits while it renders: bundle them with the core.
const BOOT = ['navedit.js', 'palette.js', 'bgsearch.js', 'stats.js', 'chat.js', 'history.js'].map(f => path.join(SRC, 'js', f));
if (!existsSync(ENTRY)) { console.error('build-app: no entry at', ENTRY); process.exit(1); }

let plan = null;
function makePlan(getModuleInfo, getModuleIds) {
  const ids = [...getModuleIds()];
  const closure = (start, into = new Set(), stop = null) => {
    const walk = id => { if (into.has(id) || (stop && stop.has(id))) return; const m = getModuleInfo(id); if (!m || m.isExternal) return; into.add(id); m.importedIds.forEach(walk); };
    walk(start); return into;
  };
  const core = closure(ENTRY);
  for (const b of BOOT) if (getModuleInfo(b)) closure(b, core);
  const owners = new Map();
  const dyn = new Set(ids.flatMap(id => getModuleInfo(id)?.dynamicallyImportedIds || []).filter(id => !core.has(id)));
  for (const d of dyn) for (const id of closure(d, new Set(), core)) { if (!owners.has(id)) owners.set(id, new Set()); owners.get(id).add(d); }
  // Code used by one on-demand page goes with that page; code used by several pages goes into one 'shared'
  // chunk. (Splitting 'shared' by which pages use it was tried: 11-17 requests per page and circular chunks,
  // worse on networks where requests stall. Few, larger files win here.)
  const name = new Map();
  for (const id of core) name.set(id, 'core');
  for (const [id, os] of owners) name.set(id, os.size === 1 ? 'p-' + path.basename([...os][0], '.js') : 'shared');
  return name;
}

const bundle = await rollup({
  input: ENTRY,
  external: ['three'],
  onwarn(w, warn) { if (w.code === 'CIRCULAR_DEPENDENCY' || w.code === 'EVAL') return; warn(w); },
  plugins: [{ name: 'minify', async renderChunk(code) { const r = await esbuild.transform(code, { minify: true, format: 'esm', target: 'es2022', legalComments: 'none' }); return { code: r.code, map: null }; } }],
});
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const { output } = await bundle.write({
  dir: OUT, format: 'es', entryFileNames: 'app.js', chunkFileNames: '[name]-[hash].js', hoistTransitiveImports: false,
  manualChunks(id, { getModuleInfo, getModuleIds }) { if (id === ENTRY) return undefined; plan ??= makePlan(getModuleInfo, getModuleIds); return plan.get(id); },
});
await bundle.close();
writeFileSync(FP, fingerprint(path.join(SRC, 'js')) + '\n');
const kb = n => (n / 1024).toFixed(0) + ' KB';
const chunks = output.filter(o => o.type === 'chunk');
const first = new Set(); const walk = f => { if (first.has(f)) return; first.add(f); chunks.find(c => c.fileName === f)?.imports.forEach(walk); }; walk('app.js');
console.log(`build-app: ${chunks.length} files in ${path.relative(ROOT, OUT)}; first paint loads ${first.size} (${kb([...first].reduce((s, f) => s + chunks.find(c => c.fileName === f).code.length, 0))} minified)`);
