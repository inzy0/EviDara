# Evidara site — notes for coding sessions

## The app runs from a bundle: rebuild after editing js/*.js
app.html loads `js/build/app.js`, built from the source modules in `js/` by `tools/build-app.mjs`
(rollup + esbuild from `landing-src/node_modules`). Editing `js/*.js` alone changes nothing on the live
site until the bundle is rebuilt.

- A pre-commit hook (`tools/hooks/pre-commit`, installed in `.git/hooks/`) does this automatically: when a
  commit stages `js/*.js`, `css/*.css` or `app.html`, it rebuilds from the staged files and stages
  `js/build/` and `css/build/`. A build error stops the commit.
  On a fresh clone, install it with `cp tools/hooks/pre-commit .git/hooks/pre-commit`.
- Without the hook: after any change to `js/*.js`, run `node tools/build-app.mjs` and commit `js/build/` with it.
- Check before committing: `node tools/build-app.mjs --check` (exit 1 = stale).
- After a change to `css/*.css` only, `node tools/build-app.mjs --css-only` rebuilds just `css/build/` (about 1 s);
  it does a full build instead if `js/*.js` or `app.html` changed since the last full build.
- If `js/build/app.js` fails to load, `js/boot-home.js` falls back to `js/app.js` (the unbundled sources).

## CSS is built too
The same build turns `css/themes.css`, `css/app.css`, `css/room.gen.css`, `css/room.css`, `css/glass.css` and `css/window.css` into
`css/build/critical.css` (rules Explore and the shell can use; the only CSS that blocks the first paint) and
`css/build/full.css` (every rule, in order; added by `js/boot-home.js` after first paint). Edit the source files
in `css/`, never `css/build/`. The hook also rebuilds when `css/*.css` or `app.html` is staged. Other pages wait
for `full.css` before drawing (`window.__evdCss` in `js/app.js`).
- Pages outside Explore are loaded on demand from `js/app.js` routes; keep new pages lazy
  (`lazy(() => import('./x.js'), 'fn')`) so the first paint stays small.

## The home page (index.html) is built from landing-src/
`index.html` and `landing/assets/` are written by `cd landing-src && npm run build`; edit `landing-src/`, then
rebuild and commit the output. The code uses React's API but is built with Preact (aliases in
`landing-src/vite.config.js` send react/react-dom to `preact/compat`; React itself is not a dependency), which keeps the script about 23 KB gzipped instead of 84 KB.
Stick to what preact/compat supports (hooks, refs, portals, controlled inputs); React-only packages may not work.
`npm run dev` (in `landing-src/`) also serves `app.html` and the site root's `js/`, `vendor/`, `data/`, `css/` and
`assets/` as plain files, so the 3D atlas, the share card and links into the app all work there. `sw.js` is not
served in dev (a worker would cache Vite's modules). The app runs from `js/build/`; the dev server reruns
`tools/build-app.mjs` when `js/*.js`, `css/*.css` or `app.html` change (about 3-5 s) and reloads open pages (a
CSS-only change runs `--css-only`, about 2 s, and swaps the stylesheets in place, keeping scroll and page state), and a
failed build shows in Vite's error overlay. This writes `js/build/` and `css/build/`, as the commit hook does.
In dev, `app.html` loads the readable `css/*.css` files instead of `css/build/` (and `full.css` is served empty), so
DevTools shows real file names and lines and a CSS edit appears at once; the built CSS gives the same result.
