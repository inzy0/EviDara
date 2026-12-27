# Evidara site — notes for coding sessions

## The app runs from a bundle: rebuild after editing js/*.js
app.html loads `js/build/app.js`, built from the source modules in `js/` by `tools/build-app.mjs`
(rollup + esbuild from `landing-src/node_modules`). Editing `js/*.js` alone changes nothing on the live
site until the bundle is rebuilt.

- A pre-commit hook (`tools/hooks/pre-commit`, installed in `.git/hooks/`) does this automatically: when a
  commit stages `js/*.js`, it rebuilds from the staged files and stages `js/build/`. A build error stops the commit.
  On a fresh clone, install it with `cp tools/hooks/pre-commit .git/hooks/pre-commit`.
- Without the hook: after any change to `js/*.js`, run `node tools/build-app.mjs` and commit `js/build/` with it.
- Check before committing: `node tools/build-app.mjs --check` (exit 1 = stale).
- If `js/build/app.js` fails to load, `js/boot-home.js` falls back to `js/app.js` (the unbundled sources).
- Pages outside Explore are loaded on demand from `js/app.js` routes; keep new pages lazy
  (`lazy(() => import('./x.js'), 'fn')`) so the first paint stays small.
