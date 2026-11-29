// Video abstract maker: renders slides on a canvas in the browser and records them to WebM.
// Free and unlimited (runs on the viewer's device). Text on slides comes from the paper record and its own sentences.

export function slidesFor(a, { finding, limitation, design, theme }) {
  const cite = `${a.authors[0]?.last || ''}${a.authors.length > 1 ? ' et al.' : ''} · ${a.journalAbbr || a.journal} · ${a.year}`;
  return [
    { kicker: design, big: a.title, small: cite },
    { kicker: 'What they found', big: finding || '(no result sentence found)', small: 'Read verbatim from the paper' },
    { kicker: 'Limitation the authors state', big: limitation || 'No explicit limitation statement in the text we can read.', small: 'Read verbatim from the paper' },
    { kicker: 'Source', big: a.doi ? `doi.org/${a.doi}` : (a.pmcid || `PMID ${a.pmid}`), small: `Licence ${a.license.toUpperCase() || 'none'} · made with Evidara` },
  ].map(s => ({ ...s, theme }));
}

function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur); return lines;
}

function fitText(ctx, text, maxW, maxH, font, start) {
  for (let size = start; size >= 22; size -= 2) {
    ctx.font = `800 ${size}px ${font}`;
    const lines = wrap(ctx, text, maxW);
    if (lines.length * size * 1.15 <= maxH) return { size, lines };
  }
  ctx.font = `800 22px ${font}`; return { size: 22, lines: wrap(ctx, text, maxW).slice(0, 14) };
}

export function drawSlide(ctx, s, idx, total, t = 1) {
  const W = ctx.canvas.width, H = ctx.canvas.height, css = getComputedStyle(document.documentElement);
  const v = n => css.getPropertyValue(n).trim();
  const ease = x => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
  const appear = (delay, len = .12) => ease((t - delay) / len);
  const portrait = H > W, M = portrait ? 70 : 90;
  const pill = (x, y, w, hh, r) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, hh, r); else ctx.rect(x, y, w, hh); };
  // background: artwork with Ken Burns, else the theme gradient with bloom petals
  if (s._bg) {
    const k = 1.04 + t * 0.1, iw = s._bg.width, ih = s._bg.height, sc = Math.max(W / iw, H / ih) * k;
    const dx = (W - iw * sc) / 2 - t * W * 0.025 * (idx % 2 ? 1 : -1), dy = (H - ih * sc) / 2 - t * H * 0.02;
    ctx.drawImage(s._bg, dx, dy, iw * sc, ih * sc);
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, v('--accent-3') || '#3F567F'); g.addColorStop(.6, v('--deep') || '#412653'); g.addColorStop(1, '#1a1020');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const cols = [v('--petal-a'), v('--petal-b'), v('--petal-c')];
    ctx.save(); ctx.translate(W * .78, H * .18); ctx.rotate((idx * 0.5) + t * 0.15);
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3); ctx.globalAlpha = .55;
      const pg = ctx.createRadialGradient(0, -120, 10, 0, -120, 200); pg.addColorStop(0, cols[i % 3]); pg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.ellipse(0, -130, 90, 190, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  // legibility shade
  const sh = ctx.createLinearGradient(0, 0, 0, H);
  sh.addColorStop(0, 'rgba(0,0,0,.45)'); sh.addColorStop(.35, 'rgba(0,0,0,.15)'); sh.addColorStop(1, 'rgba(0,0,0,.88)');
  ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
  const side = ctx.createLinearGradient(0, 0, W * .7, 0); side.addColorStop(0, 'rgba(0,0,0,.55)'); side.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = side; ctx.fillRect(0, 0, W, H);
  const disp = v('--font-display') || 'sans-serif', body = v('--font-body') || 'sans-serif';
  const accent = v('--accent') || '#E0563F';
  // document page as a floating, tilted card on the right
  const textW = s._inset && !portrait ? W * .56 : W - 2 * M;
  if (s._inset && !portrait) {
    const a = appear(.08, .18), cw = W * .27, ch = Math.min(H * .7, cw * (s._inset.height / s._inset.width));
    ctx.save(); ctx.globalAlpha = a; ctx.translate(W * .8, H * .47 + (1 - a) * 60 + Math.sin(t * Math.PI) * 10); ctx.rotate(-0.06 + t * 0.03);
    ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 50; ctx.fillStyle = '#fff'; ctx.fillRect(-cw / 2 - 10, -ch / 2 - 10, cw + 20, ch + 20);
    ctx.shadowBlur = 0; ctx.drawImage(s._inset, -cw / 2, -ch / 2, cw, ch); ctx.restore(); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.font = `800 30px ${disp}`; ctx.fillText('EVIDARA', M, 100);
  ctx.textAlign = 'right'; ctx.font = `600 28px ${body}`; ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillText(`${idx + 1} / ${total}`, W - M, 100); ctx.textAlign = 'left';
  let y = portrait ? H * .38 : H * .24;
  if (s.num) { ctx.globalAlpha = appear(.02) * .22; ctx.fillStyle = '#fff'; ctx.font = `800 ${portrait ? 150 : 170}px ${disp}`; ctx.fillText(String(s.num).split(' ')[0], M - 6, y + 20); ctx.globalAlpha = 1; y += 50; }
  // kicker pill
  ctx.globalAlpha = appear(.05); ctx.font = `700 30px ${body}`;
  const kt = String(s.kicker || '').toUpperCase().slice(0, 60), kw = ctx.measureText(kt).width + 44;
  ctx.fillStyle = accent; pill(M, y, kw, 52, 26); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(kt, M + 22, y + 36); ctx.globalAlpha = 1; y += 90;
  // main line, rising in
  const big = String(s.big || ''), long = big.length > 140;
  const fit = fitText(ctx, big, textW, (s.points || s.chips || s.stats) ? H * .26 : H * .42, disp, long ? 56 : 76);
  const a2 = appear(.1, .16); ctx.globalAlpha = a2; ctx.fillStyle = '#fff'; ctx.font = `${long ? 600 : 800} ${fit.size}px ${long ? body : disp}`;
  fit.lines.forEach((ln, i) => ctx.fillText(ln, M, y + fit.size + i * fit.size * 1.18 + (1 - a2) * 30)); ctx.globalAlpha = 1;
  y += fit.size * 1.18 * fit.lines.length + 50;
  // stats: big numbers
  if (s.stats) {
    let x = M;
    s.stats.forEach(([val, lab], i) => {
      const a = appear(.2 + i * .07); ctx.globalAlpha = a;
      ctx.fillStyle = '#fff'; ctx.font = `800 84px ${disp}`; ctx.fillText(String(val), x, y + 80 + (1 - a) * 20);
      const w1 = ctx.measureText(String(val)).width; ctx.font = `500 28px ${body}`; ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillText(lab, x, y + 125);
      x += Math.max(w1, ctx.measureText(lab).width) + 90; ctx.globalAlpha = 1;
    });
    y += 170;
  }
  // points: revealed one by one
  if (s.points) {
    s.points.forEach((pt, i) => {
      const a = appear(.12 + i * (0.7 / s.points.length)); if (a <= 0) return; ctx.globalAlpha = a;
      ctx.font = `600 34px ${body}`; const ls = wrap(ctx, pt, textW - 70).slice(0, 3);
      ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(M + 18, y + 22, 18, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `800 22px ${body}`; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), M + 18, y + 30); ctx.textAlign = 'left';
      ctx.font = `600 34px ${body}`; ls.forEach((ln, j) => ctx.fillText(ln, M + 60, y + 34 + j * 44)); y += ls.length * 44 + 26; ctx.globalAlpha = 1;
    });
  }
  // chips: concepts popping in
  if (s.chips) {
    let x = M, row = 0; ctx.font = `600 30px ${body}`;
    s.chips.forEach((c, i) => {
      const w = ctx.measureText(c).width + 44; if (x + w > M + textW) { x = M; row++; } if (row > 2) return;
      const a = appear(.22 + i * .04); ctx.globalAlpha = a; const yy = y + row * 66 + (1 - a) * 14;
      ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 2;
      pill(x, yy, w, 50, 25); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText(c, x + 22, yy + 35); x += w + 14; ctx.globalAlpha = 1;
    });
  }
  ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.font = `500 28px ${body}`;
  ctx.globalAlpha = appear(.3); wrap(ctx, s.small || '', W - 2 * M).slice(0, 2).forEach((ln, i) => ctx.fillText(ln, M, H - 150 + i * 38)); ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(M, H - 80, W - 2 * M, 5);
  ctx.fillStyle = accent; ctx.fillRect(M, H - 80, (W - 2 * M) * ((idx + t) / total), 5);
}

const loadImg = src => new Promise(r => { if (!src) { r(null); return; } const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; });

export function canRecord() { return typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream; }

export async function record(canvas, slides, secsPerSlide = 4) {
  const ctx = canvas.getContext('2d');
  for (const sl of slides) { sl._bg = await loadImg(sl.bg); sl._inset = await loadImg(sl.inset); }
  const stream = canvas.captureStream(30);
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6e6 } : {});
  const chunks = []; rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise(r => { rec.onstop = r; });
  rec.start(250);
  // per-scene durations (scenes may carry their own reading time) on a cumulative timeline
  const ms = slides.map(sl => sl.ms || secsPerSlide * 1000);
  const ends = []; let acc = 0; for (const m of ms) { acc += m; ends.push(acc); }
  const total = slides.length, t0 = performance.now(), dur = acc;
  await new Promise(resolve => {
    const frame = () => {
      const el = performance.now() - t0;
      if (el >= dur) { drawSlide(ctx, slides[total - 1], total - 1, total, 1); resolve(); return; }
      const idx = ends.findIndex(e => el < e), start = idx ? ends[idx - 1] : 0;
      drawSlide(ctx, slides[idx], idx, total, (el - start) / ms[idx]);
      requestAnimationFrame(frame);
    };
    frame();
  });
  rec.stop(); await done;
  for (const sl of slides) { delete sl._bg; delete sl._inset; }
  return new Blob(chunks, { type: 'video/webm' });
}
