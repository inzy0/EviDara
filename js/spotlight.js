// Research Spotlight: one standard, branded card for ANY paper in ANY database/topic. It composes the paper's REAL
// content — title, study design, the single best-scoring finding sentence (quoted from the abstract), the concept tags,
// and the citation — over Evidara's generated hero art. No text is invented. Download as PNG or copy to share.
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { designCover, topicOf, conceptsOf, styleFor } from './imagegen.js';
import { keyFinding } from './study.js';

const css = () => getComputedStyle(document.documentElement);
const vcss = n => css().getPropertyValue(n).trim();
function wrap(x, text, maxW, max = 99) { const ws = String(text || '').split(/\s+/); const out = []; let cur = ''; for (const w of ws) { const t = cur ? cur + ' ' + w : w; if (x.measureText(t).width > maxW && cur) { out.push(cur); cur = w; if (out.length >= max) break; } else cur = t; } if (cur && out.length < max) out.push(cur); return out; }
const RM = x => (x || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Build the spotlight on a canvas. a = article; full = full-text object (optional, adds keywords/finding). Portrait 1080x1350.
export function spotlightCanvas(a, full, { w = 1080, h = 1350 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const disp = vcss('--font-display') || 'sans-serif', body = vcss('--font-body') || 'sans-serif';
  const A = vcss('--petal-a') || '#E0563F', B = vcss('--petal-b') || '#D174D2', C = vcss('--petal-c') || '#3F567F';
  const cream = '#fbf5ec', ink = '#241a22';
  const st = styleFor(a);
  const title = topicOf(a) || a.title || 'Research';
  const concepts = conceptsOf(a, full).slice(0, 5);
  const finding = RM(keyFinding(RM(a.abstractHtml) || (a.abstract || '')) || '');
  const cite = `${(a.authors?.[0]?.last || (a.authorString || '').split(',')[0] || a.authors?.[0] || '').toString().trim()}${(a.authors?.length > 1) ? ' et al.' : ''}${a.journal ? ' · ' + a.journal : ''}${a.year ? ' · ' + a.year : ''}`.replace(/^ · /, '');

  // Background: whole-canvas cream
  x.fillStyle = cream; x.fillRect(0, 0, w, h);

  // Hero art band (generated cover, no text) — top ~46%
  const heroH = Math.round(h * 0.46);
  try { const cover = designCover(a, { w, h: heroH, withText: false }); x.drawImage(cover, 0, 0, w, heroH); } catch { x.fillStyle = C; x.fillRect(0, 0, w, heroH); }
  // Scrim at the top of the hero for the brand bar
  const scrim = x.createLinearGradient(0, 0, 0, heroH * 0.5); scrim.addColorStop(0, 'rgba(0,0,0,.45)'); scrim.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = scrim; x.fillRect(0, 0, w, heroH * 0.5);

  const pad = Math.round(w * 0.065);
  // Brand header
  x.fillStyle = '#fff'; x.font = `800 ${Math.round(w * 0.03)}px ${disp}`; x.textBaseline = 'alphabetic';
  x.fillText('EVIDARA', pad, Math.round(h * 0.055));
  x.fillStyle = A; const chipY = Math.round(h * 0.03), chipH = Math.round(w * 0.042);
  x.font = `800 ${Math.round(w * 0.022)}px ${body}`;
  const spot = 'RESEARCH SPOTLIGHT'; const sw = x.measureText(spot).width + w * 0.04;
  if (x.roundRect) { x.beginPath(); x.roundRect(w - pad - sw, chipY, sw, chipH, chipH / 2); x.fill(); } else x.fillRect(w - pad - sw, chipY, sw, chipH);
  x.fillStyle = '#fff'; x.fillText(spot, w - pad - sw + w * 0.02, chipY + chipH * 0.68);

  // Content panel starts under the hero
  let y = heroH + Math.round(h * 0.055);
  // Study-design pill
  const dchip = (st.design || 'Study').toUpperCase();
  x.font = `800 ${Math.round(w * 0.022)}px ${body}`; const dw = x.measureText(dchip).width + w * 0.035;
  x.fillStyle = C; if (x.roundRect) { x.beginPath(); x.roundRect(pad, y - Math.round(w * 0.03), dw, Math.round(w * 0.04), w * 0.02); x.fill(); } else x.fillRect(pad, y - Math.round(w * 0.03), dw, Math.round(w * 0.04));
  x.fillStyle = '#fff'; x.fillText(dchip, pad + w * 0.0175, y);
  y += Math.round(h * 0.03);

  // Title (auto-fit)
  let size = Math.round(w * 0.062); let lines;
  do { x.font = `800 ${size}px ${disp}`; lines = wrap(x, title, w - pad * 2, 4); size -= 2; } while (lines.length > 4 && size > w * 0.032);
  x.fillStyle = ink; lines.slice(0, 4).forEach((ln, i) => x.fillText(ln, pad, y + size + i * size * 1.1));
  y += size + lines.slice(0, 4).length * size * 1.1 + Math.round(h * 0.01);

  // Key finding (quoted sentence)
  if (finding) {
    x.fillStyle = A; x.fillRect(pad, y, Math.round(w * 0.012), Math.round(h * 0.11)); // accent bar
    x.fillStyle = '#4a3f47'; const fs = Math.round(w * 0.03); x.font = `500 ${fs}px ${body}`;
    const flines = wrap(x, '“' + finding + '”', w - pad * 2 - w * 0.03, 4);
    flines.forEach((ln, i) => x.fillText(ln, pad + w * 0.035, y + fs + i * fs * 1.28));
    y += Math.max(Math.round(h * 0.11), fs + flines.length * fs * 1.28) + Math.round(h * 0.02);
  }

  // Concept chips
  if (concepts.length) {
    x.font = `700 ${Math.round(w * 0.0215)}px ${body}`;
    let cxp = pad, cyp = y;
    for (const con of concepts) {
      const label = con.toUpperCase(); const cw = x.measureText(label).width + w * 0.03; const ch = Math.round(w * 0.045);
      if (cxp + cw > w - pad) { cxp = pad; cyp += ch + w * 0.015; }
      x.strokeStyle = 'rgba(63,86,127,.5)'; x.lineWidth = 2; x.fillStyle = 'rgba(63,86,127,.10)';
      if (x.roundRect) { x.beginPath(); x.roundRect(cxp, cyp, cw, ch, ch / 2); x.fill(); x.stroke(); } else { x.fillRect(cxp, cyp, cw, ch); x.strokeRect(cxp, cyp, cw, ch); }
      x.fillStyle = C; x.fillText(label, cxp + w * 0.015, cyp + ch * 0.66);
      cxp += cw + w * 0.015;
    }
    y = cyp + Math.round(w * 0.045) + Math.round(h * 0.02);
  }

  // Footer: citation + divider
  x.strokeStyle = 'rgba(0,0,0,.12)'; x.lineWidth = 1; x.beginPath(); x.moveTo(pad, h - Math.round(h * 0.07)); x.lineTo(w - pad, h - Math.round(h * 0.07)); x.stroke();
  x.fillStyle = '#6a5f67'; x.font = `600 ${Math.round(w * 0.024)}px ${body}`;
  x.fillText(wrap(x, cite, w - pad * 2 - w * 0.22, 1)[0] || cite, pad, h - Math.round(h * 0.04));
  x.fillStyle = C; x.font = `800 ${Math.round(w * 0.024)}px ${disp}`; const ev = 'evidara'; x.fillText(ev, w - pad - x.measureText(ev).width, h - Math.round(h * 0.04));
  return c;
}

// Preview modal with Download PNG + Copy image.
export function openSpotlight(a, full) {
  let canvas;
  try { canvas = spotlightCanvas(a, full); } catch (e) { toast('Could not build the spotlight: ' + e.message); return; }
  const img = h('img', { class: 'spot-img', alt: 'Research spotlight', src: canvas.toDataURL('image/png') });
  const download = () => { const url = canvas.toDataURL('image/png'); const an = h('a', { href: url, download: `evidara-spotlight-${(a.pmcid || a.doi || a.id || 'paper').toString().replace(/[^\w.-]/g, '_')}.png` }); document.body.append(an); an.click(); an.remove(); };
  const copy = async () => {
    try { const blob = await new Promise(r => canvas.toBlob(r, 'image/png')); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Spotlight image copied'); }
    catch { toast('Copy is not supported here — use Download instead'); }
  };
  const close = () => { m.classList.add('out'); setTimeout(() => m.remove(), 250); removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const m = h('div', { class: 'modal spotmodal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Research spotlight', onclick: e => { if (e.target === m) close(); } },
    h('div', { class: 'modal-card glass' },
      h('div', { class: 'rhead' }, h('h3', {}, 'Research spotlight'), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: close }, icon('close', 16))),
      img,
      h('p', { class: 'meta' }, 'A shareable card built from this study’s own title, top finding, concepts and citation. Nothing is invented.'),
      h('div', { class: 'row', style: 'justify-content:flex-end;gap:8px;margin-top:10px' },
        h('button', { class: 'btn small ghost', type: 'button', onclick: copy }, 'Copy image'),
        h('button', { class: 'btn small', type: 'button', onclick: download }, '⬇ Download PNG'))));
  addEventListener('keydown', esc); document.body.append(m);
}
