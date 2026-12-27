// Home-first entry: opening the app with no page (bare app.html) sends you to the
// Home landing. An explicit route (app.html#feed, #trees, #hub, …) stays in the app,
// so the landing's "Open Evidara / Explore" buttons (which point at app.html#feed) and
// every deep link still work. Classic head script (CSP 'self'); runs before paint.
(function () {
  if (!location.hash || location.hash.length <= 1) { location.replace('index.html'); return; }
  // Start the app: the bundle in js/build/ (built by tools/build-app.mjs; app.html modulepreloads its entry). If the bundle is
  // missing or fails to load, fall back to the source modules so the app still opens. Injected after the DOM is
  // parsed because a script added from JS runs as soon as it arrives and app.js needs #view and #snav.
  // The full stylesheet (every rule, in source order) goes at the END of <head>, after critical.css, so the final
  // cascade is exactly the original one. Explore is fully styled by critical.css, so there it is fetched only after
  // the app has drawn (on a slow link it would otherwise compete with the app code); every other page waits for it
  // (window.__evdCss), so for those it starts at once. If it fails, the source stylesheets load instead.
  var cssDone, cssStarted = false;
  window.__evdCss = new Promise(function (r) { cssDone = r; });
  function addCss() {
    if (cssStarted) return; cssStarted = true;
    var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/build/full.css';
    l.onload = function () { cssDone(); };
    l.onerror = function () {
      var left = 4;
      ['themes', 'app', 'room.gen', 'room'].forEach(function (n) { var x = document.createElement('link'); x.rel = 'stylesheet'; x.href = 'css/' + n + '.css'; x.onload = x.onerror = function () { if (!--left) cssDone(); }; document.head.appendChild(x); });
    };
    document.head.appendChild(l);
  }
  var route = (location.hash.slice(1).split(/[/?]/)[0] || 'feed');
  var explore = route === 'feed' || route === 'home';
  // Leaving Explore before the stylesheet was requested: request it now.
  window.addEventListener('hashchange', addCss);
  function start() {
    if (!explore) addCss();
    var s = document.createElement('script'); s.type = 'module'; s.src = 'js/build/app.js';
    s.onload = function () { setTimeout(addCss, 0); };
    s.onerror = function () { var f = document.createElement('script'); f.type = 'module'; f.src = 'js/app.js'; f.onload = f.onerror = function () { setTimeout(addCss, 0); }; document.head.appendChild(f); addCss(); };
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
