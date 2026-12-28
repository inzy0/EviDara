// Home-first entry: opening the app with no page (bare app.html) sends you to the
// Home landing. An explicit route (app.html#feed, #trees, #hub, …) stays in the app,
// so the landing's "Open Evidara / Explore" buttons (which point at app.html#feed) and
// every deep link still work. Classic head script (CSP 'self'); runs before paint.
(function () {
  if (!location.hash || location.hash.length <= 1) { location.replace('index.html'); return; }
  // The saved theme goes on <html> now, so the first paint is already in it (core.js applies it again later).
  try { var th = JSON.parse(localStorage.getItem('evd:theme') || '"auto"'); if (th === 'auto') th = matchMedia('(prefers-color-scheme: light)').matches ? 'glasslight' : 'glass'; if (typeof th === 'string' && /^[a-z]+$/.test(th)) document.documentElement.dataset.theme = th; } catch (e) {}
  // Web fonts: a script-inserted stylesheet does not block rendering, so text paints at once in the fallback font
  // and swaps (display=swap) when the fonts arrive. Only @font-face rules, so its place in the cascade is irrelevant.
  var fonts = document.createElement('link'); fonts.rel = 'stylesheet';
  fonts.href = 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&family=Unbounded:wght@400;600;800&family=Red+Hat+Text:wght@400;500;700&family=Fraunces:opsz,wght@9..144,400;9..144,700;9..144,900&family=Inter+Tight:wght@400;600&family=Space+Grotesk:wght@400;600;700&family=JetBrains+Mono:wght@400;600&family=Yatra+One&family=Mukta:wght@400;600;700&family=Sora:wght@400;600;800&family=Manrope:wght@400;600;700&family=Instrument+Serif:ital@0;1&display=swap';
  document.head.appendChild(fonts);
  var ready = function (fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); };

  // App code: app.html loads the bundle (js/build/app.js, built by tools/build-app.mjs) with a plain module tag, so
  // it and its core chunk download in parallel with the CSS. If the bundle fails to load, start the source modules.
  var fellBack = false;
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (fellBack || !t || t.tagName !== 'SCRIPT' || !/js\/build\/app\.js$/.test(t.src || '')) return;
    fellBack = true;
    ready(function () { var f = document.createElement('script'); f.type = 'module'; f.src = 'js/app.js'; document.head.appendChild(f); addCss(); });
  }, true);

  // Full stylesheet (every rule, in source order). It must sit at the END of <head>, after critical.css, so the final
  // cascade is exactly the original one: it is attached once the HTML is parsed. Explore is fully styled by
  // critical.css, so there it is requested only after the app has started (js/app.js calls __evdBooted); on a slow
  // link it would otherwise compete with the app code. Every other page waits for it (window.__evdCss), so for those
  // the download starts at once with a preload. If it fails, the source stylesheets load instead.
  var cssDone, cssStarted = false;
  window.__evdCss = new Promise(function (r) { cssDone = r; });
  function addCss() {
    if (cssStarted) return; cssStarted = true;
    ready(function () {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/build/full.css';
      l.onload = function () { cssDone(); };
      l.onerror = function () {
        var left = 5;
        ['themes', 'app', 'room.gen', 'room', 'glass'].forEach(function (n) { var x = document.createElement('link'); x.rel = 'stylesheet'; x.href = 'css/' + n + '.css'; x.onload = x.onerror = function () { if (!--left) cssDone(); }; document.head.appendChild(x); });
      };
      document.head.appendChild(l);
    });
  }
  window.__evdBooted = function () { setTimeout(addCss, 0); };
  window.addEventListener('hashchange', addCss);          // leaving Explore before it was requested
  window.addEventListener('load', addCss);                // safety net
  var route = location.hash.slice(1).split(/[/?]/)[0] || 'feed';
  if (route !== 'feed' && route !== 'home') {
    var p = document.createElement('link'); p.rel = 'preload'; p.as = 'style'; p.href = 'css/build/full.css'; document.head.appendChild(p);
    addCss();
  }
})();
