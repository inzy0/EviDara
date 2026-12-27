// Home-first entry: opening the app with no page (bare app.html) sends you to the
// Home landing. An explicit route (app.html#feed, #trees, #hub, …) stays in the app,
// so the landing's "Open Evidara / Explore" buttons (which point at app.html#feed) and
// every deep link still work. Classic head script (CSP 'self'); runs before paint.
(function () {
  if (!location.hash || location.hash.length <= 1) { location.replace('index.html'); return; }
  // Start the app: the bundle in js/build/ (built by tools/build-app.mjs; app.html preloads it). If the bundle is
  // missing or fails to load, fall back to the source modules so the app still opens. Injected after the DOM is
  // parsed because a script added from JS runs as soon as it arrives and app.js needs #view and #snav.
  // The full stylesheet (every rule, in source order) goes at the END of <head>, after critical.css, so the final
  // cascade is exactly the original one. app.html preloads it, so the download has already started. Pages other
  // than Explore wait for window.__evdCss before drawing. If it fails, load the source stylesheets instead.
  function addCss() {
    window.__evdCss = new Promise(function (done) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/build/full.css';
      l.onload = function () { done(); };
      l.onerror = function () {
        var left = 4;
        ['themes', 'app', 'room.gen', 'room'].forEach(function (n) { var x = document.createElement('link'); x.rel = 'stylesheet'; x.href = 'css/' + n + '.css'; x.onload = x.onerror = function () { if (!--left) done(); }; document.head.appendChild(x); });
      };
      document.head.appendChild(l);
    });
  }
  function start() {
    addCss();
    var s = document.createElement('script'); s.type = 'module'; s.src = 'js/build/app.js';
    s.onerror = function () { var f = document.createElement('script'); f.type = 'module'; f.src = 'js/app.js'; document.head.appendChild(f); };
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
