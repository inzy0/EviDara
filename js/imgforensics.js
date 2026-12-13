// In-browser image forensics for the Evidara validator. Every computation runs locally on images the user adds —
// nothing is uploaded or sent anywhere. These are screening indicators, NOT proof: a flagged region needs an expert.
// Full text/image similarity against the published literature needs a licensed service (iThenticate/Proofig-type);
// this screens the figures you give it: error-level analysis, copy-move/clone detection, perceptual-hash duplicate
// matching across figures, and editing-software metadata.

function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return { c, x: c.getContext('2d', { willReadFrequently: true }) }; }
export function loadImageFile(file) { return new Promise((res, rej) => { const img = new Image(); const url = URL.createObjectURL(file); img.onload = () => { URL.revokeObjectURL(url); res(img); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('cannot read image')); }; img.src = url; }); }
function loadBlob(blob) { return new Promise((res, rej) => { const img = new Image(); const url = URL.createObjectURL(blob); img.onload = () => { URL.revokeObjectURL(url); res(img); }; img.onerror = () => rej(new Error('reencode failed')); img.src = url; }); }
function draw(img, w, h) { const { c, x } = mkCanvas(w, h); x.drawImage(img, 0, 0, w, h); return { c, x }; }
const dims = img => ({ W: img.naturalWidth || img.width || 1, H: img.naturalHeight || img.height || 1 });

// 64-bit dHash (difference hash) as a bit string — robust perceptual fingerprint for cross-figure duplicate matching.
export function dHash(img) {
  const { x } = draw(img, 9, 8); const d = x.getImageData(0, 0, 9, 8).data; const g = [];
  for (let i = 0; i < 72; i++) g.push(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
  let bits = ''; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) bits += g[r * 9 + c] > g[r * 9 + c + 1] ? '1' : '0';
  return bits;
}
export const hamming = (a, b) => { let d = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) d++; return d; };

// Error-level analysis: re-encode as JPEG, amplify the per-pixel difference. Regions that compress differently from
// the rest (e.g. a pasted area) stand out brighter. Returns a heatmap canvas and a mean score.
export async function ela(img, quality = 0.9, amp = 18) {
  const { W: ow, H: oh } = dims(img); const W = Math.min(ow, 800), H = Math.max(1, Math.round(oh * W / ow));
  const { c: c0, x: x0 } = draw(img, W, H);
  const blob = await new Promise(r => c0.toBlob(r, 'image/jpeg', quality)); if (!blob) return null;
  const re = await loadBlob(blob); const { x: x1 } = draw(re, W, H);
  const a = x0.getImageData(0, 0, W, H).data, b = x1.getImageData(0, 0, W, H).data;
  const { c: cc, x: xc } = mkCanvas(W, H); const out = xc.createImageData(W, H); let sum = 0, mx = 0;
  for (let i = 0; i < a.length; i += 4) { let m = 0; for (let k = 0; k < 3; k++) { const v = Math.min(255, Math.abs(a[i + k] - b[i + k]) * amp); out.data[i + k] = v; sum += v; if (v > m) m = v; } out.data[i + 3] = 255; if (m > mx) mx = m; }
  xc.putImageData(out, 0, 0);
  return { canvas: cc, score: +(sum / (W * H * 3)).toFixed(2), max: mx, W, H };
}

// Copy-move / clone detection: hash overlapping textured blocks; blocks with a matching signature that sit far apart
// are likely duplicated content (e.g. a repeated western-blot band). Flat/background blocks are skipped. Draws red
// boxes on the duplicated blocks. Returns the overlay canvas and the number of flagged blocks.
export function copyMove(img, { block = 16, step = 8, minDist = 24, maxBlocks = 60000 } = {}) {
  const { W: ow, H: oh } = dims(img); const W = Math.min(ow, 700), H = Math.max(1, Math.round(oh * W / ow));
  const { c, x } = draw(img, W, H); const data = x.getImageData(0, 0, W, H).data;
  const gray = (px, py) => { const i = (py * W + px) * 4; return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; };
  const sub = block / 4; const map = new Map(); let count = 0;
  for (let by = 0; by + block <= H && count < maxBlocks; by += step) for (let bx = 0; bx + block <= W; bx += step) {
    const sig = []; const vals = []; let mean = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) { let s = 0; for (let yy = 0; yy < sub; yy++) for (let xx = 0; xx < sub; xx++) s += gray(bx + sx * sub + xx, by + sy * sub + yy); const avg = s / (sub * sub); sig.push(Math.round(avg / 8)); vals.push(avg); mean += avg; }
    mean /= 16; const varc = vals.reduce((a, v) => a + (v - mean) ** 2, 0) / 16;
    if (varc < 60) continue; // skip flat/background blocks (white space duplicates everywhere)
    const key = sig.join(','); if (!map.has(key)) map.set(key, []); map.get(key).push({ bx, by }); count++;
  }
  const flagged = new Set();
  for (const arr of map.values()) {
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) { if (Math.hypot(arr[i].bx - arr[j].bx, arr[i].by - arr[j].by) >= minDist) { flagged.add(arr[i].bx + ',' + arr[i].by); flagged.add(arr[j].bx + ',' + arr[j].by); } }
  }
  x.lineWidth = 2; x.strokeStyle = '#e5484d';
  for (const k of flagged) { const [bx, by] = k.split(',').map(Number); x.strokeRect(bx, by, block, block); }
  return { canvas: c, count: flagged.size, W, H };
}

// Editing-software and metadata scan (first 128 KB): editor signatures and whether EXIF is present.
export async function readMeta(file) {
  const buf = new Uint8Array(await file.slice(0, 131072).arrayBuffer());
  let s = ''; for (let i = 0; i < buf.length; i++) { const c = buf[i]; s += (c >= 32 && c < 127) ? String.fromCharCode(c) : ' '; }
  const editors = ['Adobe Photoshop', 'Photoshop', 'GIMP', 'Illustrator', 'CorelDRAW', 'ImageJ', 'Figma', 'Affinity', 'Paint.NET', 'PaintShop', 'Pixelmator', 'Microsoft Office'];
  const found = [...new Set(editors.filter(e => s.includes(e)))];
  const type = buf[0] === 0xFF && buf[1] === 0xD8 ? 'JPEG' : (buf[0] === 0x89 && buf[1] === 0x50 ? 'PNG' : 'other');
  return { editors: found, hasExif: type === 'JPEG' && s.includes('Exif'), type };
}
