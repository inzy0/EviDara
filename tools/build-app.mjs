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
// It also builds the app's CSS into css/build/ (same reason: app.css alone was ~100 KB gzip, render-blocking):
//   css/build/critical.css  the rules whose classes the shell + Explore can produce (classes/ids found as
//                           strings in app.html, boot-home.js and the core chunk) — the only CSS that blocks paint
//   css/build/full.css      every rule of css/themes.css, app.css, room.gen.css, room.css, minified, in order
// boot-home.js adds full.css right after first paint; because it holds every rule in source order and comes
// last, the final cascade is exactly the original one. Pages other than Explore wait for it before drawing.
//
// Usage (from the site folder):
//   node tools/build-app.mjs            rebuild js/build/ and css/build/ — run after ANY change to js/*.js,
//                                       css/*.css or app.html, before committing (the pre-commit hook does it)
//   node tools/build-app.mjs --check    exit 1 if the build is older than the sources (a fingerprint of js/*.js,
//                                       css/*.css and app.html is stored in js/build/sources.sha256)
// A stale build would keep serving the old code, so always commit js/build/ and css/build/ with the change.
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
const CSS_OUT = path.resolve(ROOT, arg('--css-out', 'css/build'));
const CSS_FILES = ['themes.css', 'app.css', 'room.gen.css', 'room.css'];   // the order app.html used to load them
// Fingerprint of the sources: js/*.js and css/*.css (not the build folders) and app.html, line endings normalised.
const fingerprint = root => {
  const hsh = createHash('sha256');
  const add = f => hsh.update(path.relative(root, f) + '\0' + (existsSync(f) ? readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : '') + '\0');
  for (const d of ['js', 'css']) for (const f of readdirSync(path.join(root, d)).filter(f => /\.(js|css)$/.test(f)).sort()) add(path.join(root, d, f));
  add(path.join(root, 'app.html'));
  return hsh.digest('hex');
};
const FP = path.join(OUT, 'sources.sha256');
if (process.argv.includes('--check')) {
  const want = fingerprint(SRC), have = existsSync(FP) ? readFileSync(FP, 'utf8').trim() : '';
  if (want === have) { console.log('build-app: js/build is up to date'); process.exit(0); }
  console.error('build-app: js/build / css/build are STALE — run: node tools/build-app.mjs'); process.exit(1);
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
writeFileSync(FP, fingerprint(SRC) + '\n');
const kb = n => (n / 1024).toFixed(0) + ' KB';
const chunks = output.filter(o => o.type === 'chunk');
const first = new Set(); const walk = f => { if (first.has(f)) return; first.add(f); chunks.find(c => c.fileName === f)?.imports.forEach(walk); }; walk('app.js');
console.log(`build-app: ${chunks.length} files in ${path.relative(ROOT, OUT)}; first paint loads ${first.size} (${kb([...first].reduce((s, f) => s + chunks.find(c => c.fileName === f).code.length, 0))} minified)`);

// ---- CSS: full.css (everything, minified, in order) + critical.css (what the shell + Explore can use) ----
const postcss = req('postcss');
const cssText = CSS_FILES.map(f => readFileSync(path.join(SRC, 'css', f), 'utf8')).join('\n');
const minCss = code => esbuild.transform(code, { loader: 'css', minify: true, legalComments: 'none' }).then(r => r.code);
const usedText = [readFileSync(path.join(SRC, 'app.html'), 'utf8'), readFileSync(path.join(SRC, 'js', 'boot-home.js'), 'utf8'),
  ...chunks.filter(c => first.has(c.fileName)).map(c => c.code)].join('\n');
const seen = new Map();
const isUsed = t => {   // the class/id appears as a whole token, or a dash-prefix of it is built in code ('comm-' + x)
  if (seen.has(t)) return seen.get(t);
  let ok = new RegExp('(^|[^A-Za-z0-9_-])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^A-Za-z0-9_-])').test(usedText);
  for (let p = t.indexOf('-'); !ok && p > 0; p = t.indexOf('-', p + 1)) { const pre = t.slice(0, p + 1); ok = ["'", '"', '`'].some(q => usedText.includes(q + pre)); }
  seen.set(t, ok); return ok;
};
// A selector can match if every class/id it requires is used. :is()/:where()/:has() hold lists where one match
// is enough, so those selectors are kept as they are; classes inside :not() are not required.
const canMatch = sel => /:(is|where|has)\(/.test(sel) || sel.split(/,(?![^(]*\))/).some(one => [...one.replace(/:not\([^)]*\)/g, '').matchAll(/[.#]([A-Za-z_][A-Za-z0-9_-]*)/g)].every(m => isUsed(m[1])));
const tree = postcss.parse(cssText);
let keep = 0, drop = 0;
tree.walkRules(r => { if (r.parent?.type === 'atrule' && /keyframes/i.test(r.parent.name)) return; if (canMatch(r.selector)) keep++; else { drop++; r.remove(); } });
tree.walkAtRules(a => { if (/^(media|supports|container|layer)$/.test(a.name) && a.nodes && !a.nodes.length) a.remove(); });
rmSync(CSS_OUT, { recursive: true, force: true }); mkdirSync(CSS_OUT, { recursive: true });
const head = '/* Built by tools/build-app.mjs from css/' + CSS_FILES.join(', css/') + ' — edit those, not this file. */\n';
const [critCss, fullCss] = await Promise.all([minCss(tree.toString()), minCss(cssText)]);
writeFileSync(path.join(CSS_OUT, 'critical.css'), head + critCss);
writeFileSync(path.join(CSS_OUT, 'full.css'), head + fullCss);
console.log(`build-app: css/build critical.css ${kb(critCss.length)} (${keep} rules) + full.css ${kb(fullCss.length)} (${drop} rules only in full)`);
