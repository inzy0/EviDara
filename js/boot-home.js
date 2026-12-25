// Home-first entry: opening the app with no page (bare app.html) sends you to the
// Home landing. An explicit route (app.html#feed, #trees, #hub, …) stays in the app,
// so the landing's "Open Evidara / Explore" buttons (which point at app.html#feed) and
// every deep link still work. Classic head script (CSP 'self'); runs before paint.
(function () {
  if (!location.hash || location.hash.length <= 1) location.replace('index.html');
})();
