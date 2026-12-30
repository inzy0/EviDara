// Evidara share card: the Evidara mark with a scannable QR code built into it, on a turnable two-sided card.
// Standalone (no app imports) so the landing page and the app both use it. QR encoding: qrcode-generator (MIT).
import qrcode from '../vendor/qrcode/qrcode.mjs';

const THEMES = {
  aurora: { name: 'Aurora', ui: ['#10b981', '#0ea5e9', '#8b5cf6'], ink: ['#047857', '#4c1d95'] },
  ember: { name: 'Ember', ui: ['#fb923c', '#e11d48', '#a855f7'], ink: ['#c2410c', '#6b21a8'] },
  ocean: { name: 'Ocean', ui: ['#22d3ee', '#2563eb', '#14b8a6'], ink: ['#0369a1', '#1e3a8a'] },
  mono: { name: 'Mono', ui: ['#e4e4e7', '#71717a', '#a1a1aa'], ink: ['#111827', '#3f3f46'], dark: true },
};
const base = () => location.origin + location.pathname.replace(/[^/]*$/, '');
export const TARGETS = () => [
  { id: 'home', label: 'Evidara home', line: 'Read the evidence. Feel the research.', url: base() },
  { id: 'feed', label: 'Explore papers', line: 'Millions of open-access studies, free', url: base() + 'app.html#feed' },
  { id: 'evcom', label: 'Evidara Com', line: 'Studies published with Evidara', url: base() + 'app.html#feed?tab=evcom' },
  { id: 'lab', label: 'Experiment Lab', line: 'Run an idea with evidence', url: base() + 'app.html#lab' },
  { id: 'pwu', label: 'Publish with us', line: 'Share your grey literature', url: base() + 'app.html#publish-with-us' },
];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let gid = 0;

// The Evidara mark: a gradient tile holding an "E" built from three stacked bars of evidence.
export function markSVG(theme = 'aurora', size = 40) {
  const t = THEMES[theme] || THEMES.aurora, g = 'em' + (++gid);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.ui[0]}"/><stop offset=".55" stop-color="${t.ui[1]}"/><stop offset="1" stop-color="${t.ui[2]}"/></linearGradient></defs>`
    + `<rect width="40" height="40" rx="11" fill="url(#${g})"/><g fill="#fff"><rect x="11" y="10" width="18" height="4.6" rx="2.3"/><rect x="11" y="17.7" width="13" height="4.6" rx="2.3"/><rect x="11" y="25.4" width="18" height="4.6" rx="2.3"/></g></svg>`;
}

// QR code drawn as the logo: rounded dot modules in the theme gradient, rounded finder "eyes", the mark in the centre.
// Error correction H, and the cleared centre stays well inside what H can recover.
export function qrLogoSVG(url, { theme = 'aurora', anim = false, eyeR = 1.5, dotR = 0.46, quiet = 3, badge = true, shape = 'rs' } = {}) {
  const t = THEMES[theme] || THEMES.aurora;
  const q = qrcode(0, 'H'); q.addData(url); q.make();
  const n = q.getModuleCount(), m = quiet, W = n + m * 2, mid = (n - 1) / 2, hole = Math.ceil(n * 0.12);
  const finder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const g = 'qg' + (++gid);
  let dots = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!q.isDark(r, c) || finder(r, c) || (badge && Math.abs(r - mid) <= hole && Math.abs(c - mid) <= hole)) continue;
    const d = Math.hypot(r - mid, c - mid) / n;
    const st = anim ? ` style="animation-delay:${(d * 900).toFixed(0)}ms"` : '';
    dots += shape === 'dot' ? `<circle cx="${c + m + 0.5}" cy="${r + m + 0.5}" r="${dotR}"${st}/>` : `<rect x="${c + m + 0.5 - dotR}" y="${r + m + 0.5 - dotR}" width="${dotR * 2}" height="${dotR * 2}" rx="${dotR * 0.45}"${st}/>`;
  }
  const eye = (r, c) => `<rect x="${c + m + 0.5}" y="${r + m + 0.5}" width="6" height="6" rx="${eyeR}" fill="none" stroke="url(#${g})" stroke-width="1"/><rect x="${c + m + 2}" y="${r + m + 2}" width="3" height="3" rx="${eyeR * 0.5}" fill="url(#${g})"/>`;
  const bs = hole * 2 + 1.2, bx = mid + m + 0.5 - bs / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${W}" class="evq-svg" role="img" aria-label="QR code: ${esc(url)}">`
    + `<defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.ink[0]}"/><stop offset="1" stop-color="${t.ink[1]}"/></linearGradient></defs>`
    + `<rect width="${W}" height="${W}" rx="${W * 0.08}" fill="#fff"/>`
    + `<g fill="url(#${g})" class="evq-dots">${dots}</g>${eye(0, 0)}${eye(0, n - 7)}${eye(n - 7, 0)}`
    + (!badge ? '' : `<g transform="translate(${bx} ${bx}) scale(${bs / 40})"><rect x="-3" y="-3" width="46" height="46" rx="13" fill="#fff"/>${markSVG(theme, 40).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</g>`) + '</svg>';
}

const CSS = `
.evs{--a:#10b981;--b:#0ea5e9;--c:#8b5cf6;font-family:Inter,system-ui,sans-serif;color:#f5f3ff}
.evs-stage{perspective:1400px;display:grid;place-items:center;padding:8px 0 4px}
.evs-card{color:#f5f3ff;position:relative;width:min(340px,86vw);aspect-ratio:7/10;transform-style:preserve-3d;transition:transform .9s cubic-bezier(.2,.8,.2,1);cursor:grab;touch-action:pan-y;outline:none}
.evs-card.drag{transition:none;cursor:grabbing}
.evs-card:focus-visible{filter:drop-shadow(0 0 0 2px var(--b))}
.evs-face{position:absolute;inset:0;border-radius:26px;backface-visibility:hidden;-webkit-backface-visibility:hidden;overflow:hidden;padding:22px;display:flex;flex-direction:column;
  background:radial-gradient(120% 80% at 10% 0%,color-mix(in srgb,var(--a) 34%,transparent),transparent 55%),radial-gradient(120% 90% at 100% 100%,color-mix(in srgb,var(--c) 38%,transparent),transparent 60%),#0d0b14;
  box-shadow:0 30px 80px -30px rgba(0,0,0,.8),inset 0 1px 0 rgba(255,255,255,.12)}
.evs-face::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;background:conic-gradient(from var(--ang,0deg),var(--a),var(--b),var(--c),var(--a));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;animation:evsSpin 8s linear infinite;pointer-events:none}
@property --ang{syntax:'<angle>';inherits:false;initial-value:0deg}
@keyframes evsSpin{to{--ang:360deg}}
.evs-face::after{content:"";position:absolute;inset:0;pointer-events:none;background:radial-gradient(40% 30% at var(--gx,50%) var(--gy,0%),rgba(255,255,255,.18),transparent 70%);mix-blend-mode:screen}
.evs-back{transform:rotateY(180deg)}
.evs-top{display:flex;align-items:center;gap:10px;position:relative;z-index:1}
.evs-top b{font-family:"Instrument Serif",Georgia,serif;font-size:26px;font-weight:400;letter-spacing:-.01em}
.evs-chip{margin-left:auto;font-size:10px;letter-spacing:.14em;text-transform:uppercase;padding:5px 9px;border-radius:99px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06)}
.evs-qr{position:relative;z-index:1;margin:18px auto 0;width:78%;border-radius:20px;padding:0;box-shadow:0 18px 50px -18px color-mix(in srgb,var(--b) 70%,transparent);transform:translateZ(40px)}
.evs-qr svg{display:block;width:100%;height:auto;border-radius:20px}
.evs-qr.build .evq-dots>*{animation:evsDot .6s cubic-bezier(.2,.8,.2,1) both;transform-box:fill-box;transform-origin:center}
@keyframes evsDot{from{opacity:0;transform:scale(.1)}}
.evs-cap{position:relative;z-index:1;text-align:center;margin-top:auto}
.evs-cap h3{margin:0;font-size:18px;font-weight:650;letter-spacing:-.01em}
.evs-cap p{margin:5px 0 0;font-size:12.5px;color:#cbc6dc}
.evs-url{margin-top:9px;font:500 11.5px ui-monospace,monospace;color:#a9a3bd;word-break:break-all}
.evs-back h3{margin:14px 0 4px;font-family:"Instrument Serif",Georgia,serif;font-weight:400;font-size:28px;line-height:1.05;position:relative;z-index:1}
.evs-back .evs-sub{font-size:12.5px;color:#cbc6dc;margin:0 0 12px;position:relative;z-index:1}
.evs-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;position:relative;z-index:1}
.evs-stats div{padding:9px 10px;border-radius:13px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1)}
.evs-stats b{display:block;font-size:19px;background:linear-gradient(100deg,var(--a),var(--b),var(--c));-webkit-background-clip:text;background-clip:text;color:transparent}
.evs-stats span{font-size:10.5px;color:#bdb7cf}
.evs-feat{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:5px;font-size:12px;color:#ddd8ea;position:relative;z-index:1}
.evs-feat li::before{content:"";display:inline-block;width:6px;height:6px;border-radius:2px;margin-right:8px;background:linear-gradient(135deg,var(--a),var(--c));vertical-align:1px}
.evs-foot{margin-top:auto;display:flex;align-items:center;gap:10px;font-size:10.5px;color:#a9a3bd;position:relative;z-index:1}
.evs-foot .mini{width:46px;flex:none}.evs-foot .mini svg{width:100%;display:block;border-radius:8px}
.evs-ctl{display:grid;gap:12px;margin-top:16px}
.evs-row{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center}
.evs-sel{appearance:none;background:rgba(255,255,255,.07);color:inherit;border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:9px 12px;font:inherit;font-size:13px}
.evs-sel option{color:#111}
.evs-sw{width:26px;height:26px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}
.evs-sw.on{border-color:#fff;box-shadow:0 0 0 3px rgba(255,255,255,.18)}
.evs-btn{display:inline-flex;align-items:center;gap:7px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:inherit;border-radius:12px;padding:9px 13px;font:inherit;font-size:13px;font-weight:550;cursor:pointer;transition:background .2s,transform .15s}
.evs-btn:hover{background:rgba(255,255,255,.13)}.evs-btn:active{transform:scale(.96)}
.evs-btn.pri{background:linear-gradient(120deg,var(--a),var(--b));border-color:transparent;color:#06121a}
.evs-hint{text-align:center;font-size:11.5px;color:#a9a3bd;min-height:1em}
.evs-modal{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(6,5,10,.72);backdrop-filter:blur(10px);padding:20px;overflow:auto;animation:evsIn .35s ease}
.evs-modal .evs{width:min(520px,100%);background:rgba(20,17,30,.82);border:1px solid rgba(255,255,255,.12);border-radius:26px;padding:20px 18px 18px;position:relative}
.evs-x{position:absolute;top:10px;right:12px;background:none;border:0;color:#cbc6dc;font-size:24px;cursor:pointer;line-height:1}
.evs-title{text-align:center;margin:0 0 6px;font-size:15px;font-weight:650;letter-spacing:.02em}
@keyframes evsIn{from{opacity:0}}
@media(prefers-reduced-motion:reduce){.evs-card{transition:none}.evs-face::before{animation:none}.evs-qr.build .evq-dots>*{animation:none}}
`;
function css() { if (document.getElementById('evs-css')) return; const s = document.createElement('style'); s.id = 'evs-css'; s.textContent = CSS; document.head.append(s); }
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

// Mount the interactive card (with its controls) into `host`. opts: { extra: [{id,label,line,url}], target, theme, compact }
export function mountShare(host, opts = {}) {
  css();
  const targets = [...(opts.extra || []), ...TARGETS()];
  let tgt = targets.find(t => t.id === opts.target) || targets[0], theme = opts.theme || localStorage.getItem('evd:shareTheme') || 'aurora';
  if (!THEMES[theme]) theme = 'aurora';
  const root = el(`<div class="evs"><div class="evs-stage"><div class="evs-card" tabindex="0" role="button" aria-label="Evidara share card. Press Enter to turn it over."></div></div>
    <div class="evs-ctl"><div class="evs-row"><select class="evs-sel" aria-label="What the QR code opens"></select><span class="evs-sws"></span></div>
    <div class="evs-row"><button class="evs-btn pri" data-a="share" type="button">Share</button><button class="evs-btn" data-a="copy" type="button">Copy link</button><button class="evs-btn" data-a="png" type="button">Download card</button><button class="evs-btn" data-a="svg" type="button">QR logo (SVG)</button><button class="evs-btn" data-a="flip" type="button">Turn ⟲</button></div>
    <div class="evs-hint" aria-live="polite">Drag or tap the card to turn it · scan the code with any phone camera</div></div></div>`);
  const card = root.querySelector('.evs-card'), sel = root.querySelector('.evs-sel'), sws = root.querySelector('.evs-sws'), hint = root.querySelector('.evs-hint');
  targets.forEach(t => sel.append(new Option(t.label, t.id, false, t === tgt)));
  Object.entries(THEMES).forEach(([k, t]) => { const b = el(`<button type="button" class="evs-sw" title="${t.name}" aria-label="${t.name} colours" style="background:linear-gradient(135deg,${t.ui[0]},${t.ui[1]},${t.ui[2]})"></button>`); b.dataset.k = k; sws.append(b); });
  const say = m => { hint.textContent = m; };
  const draw = (build) => {
    const t = THEMES[theme];
    root.style.setProperty('--a', t.ui[0]); root.style.setProperty('--b', t.ui[1]); root.style.setProperty('--c', t.ui[2]);
    sws.querySelectorAll('.evs-sw').forEach(b => b.classList.toggle('on', b.dataset.k === theme));
    const short = tgt.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    card.innerHTML = `<div class="evs-face evs-front"><div class="evs-top">${markSVG(theme, 34)}<b>Evidara</b><span class="evs-chip">Free · open</span></div>
      <div class="evs-qr${build ? ' build' : ''}">${qrLogoSVG(tgt.url, { theme, anim: build })}</div>
      <div class="evs-cap"><h3>${esc(tgt.label)}</h3><p>${esc(tgt.line)}</p><div class="evs-url">${esc(short)}</div></div></div>
      <div class="evs-face evs-back"><div class="evs-top">${markSVG(theme, 30)}<b>Evidara</b><span class="evs-chip">Scan · share</span></div>
      <h3>A living home for research.</h3><p class="evs-sub">Read, verify, discuss and learn from open-access health and sports-science studies. AI helps you search; it never writes the science.</p>
      <div class="evs-stats"><div><b>49M+</b><span>records searchable</span></div><div><b>8.5M+</b><span>open-access papers</span></div><div><b>0</b><span>fees to use</span></div><div><b>Free</b><span>for everyone</span></div></div>
      <ul class="evs-feat"><li>Explore papers, reels &amp; podcasts</li><li>Experiment Lab: ideas run with evidence</li><li>Publish grey literature with an Evidara ID</li><li>Evidara Com: community studies</li></ul>
      <div class="evs-foot"><span class="mini">${qrLogoSVG(tgt.url, { theme })}</span><span>${esc(tgt.label)}<br>${esc(short)}</span></div></div>`;
  };
  // turning: drag with the pointer (snaps to the nearest side), tap / Enter / button to flip, tilt + glare on hover
  let rot = 0, dragX = null, startRot = 0, moved = false, tiltX = 0, tiltY = 0;
  const apply = () => { card.style.transform = `rotateX(${tiltX}deg) rotateY(${rot + tiltY}deg)`; };
  const flip = () => { rot = Math.round(rot / 180) * 180 + 180; apply(); };
  card.addEventListener('pointerdown', e => { dragX = e.clientX; startRot = rot; moved = false; card.setPointerCapture(e.pointerId); card.classList.add('drag'); });
  card.addEventListener('pointermove', e => {
    const r = card.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    card.querySelectorAll('.evs-face').forEach(f => { f.style.setProperty('--gx', px * 100 + '%'); f.style.setProperty('--gy', py * 100 + '%'); });
    if (dragX === null) { tiltX = (0.5 - py) * 10; tiltY = (px - 0.5) * 12; apply(); return; }
    const dx = e.clientX - dragX; if (Math.abs(dx) > 4) moved = true; rot = startRot + dx * 0.6; apply();
  });
  const end = () => { if (dragX === null) return; dragX = null; card.classList.remove('drag'); if (!moved) flip(); else { rot = Math.round(rot / 180) * 180; apply(); } };
  card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
  card.addEventListener('pointerleave', () => { if (dragX === null) { tiltX = tiltY = 0; apply(); } });
  card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
  sel.addEventListener('change', () => { tgt = targets.find(t => t.id === sel.value) || tgt; draw(true); });
  sws.addEventListener('click', e => { const k = e.target.closest('.evs-sw')?.dataset.k; if (!k) return; theme = k; try { localStorage.setItem('evd:shareTheme', k); } catch { /* private mode */ } draw(false); });
  root.querySelector('.evs-row:nth-child(2)').addEventListener('click', async e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    try {
      if (a === 'flip') flip();
      if (a === 'copy') { await navigator.clipboard.writeText(tgt.url); say('Link copied'); }
      if (a === 'svg') { save(new Blob([qrLogoSVG(tgt.url, { theme })], { type: 'image/svg+xml' }), `evidara-qr-${tgt.id}.svg`); say('QR logo downloaded (SVG, any size)'); }
      if (a === 'png') { save(await cardPNG(tgt, theme), `evidara-card-${tgt.id}.png`); say('Share card downloaded (1080 × 1350)'); }
      if (a === 'share') {
        const blob = await cardPNG(tgt, theme), file = new File([blob], `evidara-${tgt.id}.png`, { type: 'image/png' });
        const data = { title: 'Evidara · ' + tgt.label, text: `${tgt.line} — Evidara`, url: tgt.url };
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ ...data, files: [file] });
        else if (navigator.share) await navigator.share(data);
        else { await navigator.clipboard.writeText(tgt.url); say('Sharing is not available here, so the link was copied'); }
      }
    } catch (err) { if (err?.name !== 'AbortError') say('Could not do that: ' + (err?.message || err)); }
  });
  draw(true); host.append(root);
  return root;
}

export function openShare(opts = {}) {
  css();
  const wrap = el(`<div class="evs-modal" role="dialog" aria-modal="true" aria-label="Share Evidara"></div>`);
  const close = () => { wrap.remove(); removeEventListener('keydown', esc2); };
  const esc2 = e => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
  addEventListener('keydown', esc2);
  document.body.append(wrap);
  const root = mountShare(wrap, opts);
  root.prepend(el(`<h2 class="evs-title">Share Evidara</h2>`));
  const x = el(`<button class="evs-x" type="button" aria-label="Close">×</button>`); x.onclick = close; root.prepend(x);
  root.querySelector('.evs-card').focus();
  return close;
}

function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
const svgImg = svg => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not draw the QR code')); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });

// A 1080×1350 share image (social-portrait): the QR logo plus title, line, link and the key numbers.
export async function cardPNG(tgt, theme = 'aurora') {
  const t = THEMES[theme] || THEMES.aurora, W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#0d0b14'; g.fillRect(0, 0, W, H);
  const blob = (x, y, r, col) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col + (t.dark ? '44' : '88')); gr.addColorStop(1, col + '00'); g.fillStyle = gr; g.fillRect(0, 0, W, H); };
  blob(120, 60, 760, t.ui[0]); blob(W - 60, H - 80, 820, t.ui[2]); blob(W * 0.7, H * 0.35, 420, t.ui[1]);
  const [mark, qr] = await Promise.all([svgImg(markSVG(theme, 96)), svgImg(qrLogoSVG(tgt.url, { theme }))]);
  g.drawImage(mark, 80, 76, 96, 96);
  g.fillStyle = '#f5f3ff'; g.font = '400 76px "Instrument Serif", Georgia, serif'; g.textBaseline = 'middle'; g.fillText('Evidara', 200, 128);
  g.font = '600 24px Inter, system-ui, sans-serif'; g.textAlign = 'right'; g.fillStyle = '#d9d4e8'; g.fillText('FREE · OPEN SCIENCE', W - 80, 128); g.textAlign = 'left';
  const qs = 640, qx = (W - qs) / 2, qy = 230;
  g.save(); g.shadowColor = t.dark ? 'rgba(0,0,0,.7)' : t.ui[1] + 'aa'; g.shadowBlur = 80; g.shadowOffsetY = 24; g.drawImage(qr, qx, qy, qs, qs); g.restore();
  g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.font = '700 50px Inter, system-ui, sans-serif'; g.fillText(tgt.label, W / 2, qy + qs + 78);
  g.fillStyle = '#cbc6dc'; g.font = '400 30px Inter, system-ui, sans-serif'; g.fillText(tgt.line, W / 2, qy + qs + 132);
  g.fillStyle = '#a9a3bd'; g.font = '500 24px ui-monospace, monospace'; g.fillText(tgt.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), W / 2, qy + qs + 180);
  // Europe PMC counts measured 30 Dec 2026: 49.5M records, 8.55M open access (query OPEN_ACCESS:y).
  const stats = [['49M+', 'records searchable'], ['8.5M+', 'open-access papers'], ['0', 'fees to use']], sw = 280, sx = (W - sw * 3 - 40) / 2, sy = H - 170;
  stats.forEach(([n, l], i) => {
    const x = sx + i * (sw + 20);
    g.fillStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.roundRect(x, sy, sw, 110, 22); g.fill();
    const tg = g.createLinearGradient(x, 0, x + sw, 0); tg.addColorStop(0, t.ui[0]); tg.addColorStop(1, t.ui[2]);
    g.fillStyle = tg; g.font = '700 44px Inter, system-ui, sans-serif'; g.fillText(n, x + sw / 2, sy + 44);
    g.fillStyle = '#bdb7cf'; g.font = '400 21px Inter, system-ui, sans-serif'; g.fillText(l, x + sw / 2, sy + 84);
  });
  return new Promise(r => c.toBlob(r, 'image/png'));
}
