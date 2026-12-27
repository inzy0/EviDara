// Home-first entry: opening the app with no page (bare app.html) sends you to the
// Home landing. An explicit route (app.html#feed, #trees, #hub, …) stays in the app,
// so the landing's "Open Evidara / Explore" buttons (which point at app.html#feed) and
// every deep link still work. Classic head script (CSP 'self'); runs before paint.
(function () {
  if (!location.hash || location.hash.length <= 1) { location.replace('index.html'); return; }
  // Start the app: the bundle in js/build/ (built by tools/build-app.mjs; app.html preloads it). If the bundle is
  // missing or fails to load, fall back to the source modules so the app still opens. Injected after the DOM is
  // parsed because a script added from JS runs as soon as it arrives and app.js needs #view and #snav.
  function start() {
    var s = document.createElement('script'); s.type = 'module'; s.src = 'js/build/app.js';
    s.onerror = function () { var f = document.createElement('script'); f.type = 'module'; f.src = 'js/app.js'; document.head.appendChild(f); };
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
