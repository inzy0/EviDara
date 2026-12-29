// Study visuals.
//  1. Design covers: drawn in the browser for every paper, styled by study type and topic. Free, instant, offline.
//  2. AI illustrations: a prompt built from the paper's title, MeSH terms/keywords and study type, sent to the
//     Evidara AI Worker (Cloudflare Workers AI, FLUX.1 schnell) when the owner has deployed it. Always labelled
//     "AI illustration, not from the paper"; prompts forbid text, numbers, faces and patients.
//  3. Official figures come from the article itself (figures.js) and are shown alongside, never replaced.
import { idb } from './idb.js';
import { CONFIG } from './config.js';
import { studyDesign } from './verify.js';
import { store } from './util.js';
import { online, api } from './backend.js';

// ---------- topic + concepts from the record ----------
const GENERIC_MESH = /^(humans?|male|female|adult|aged|middle aged|young adult|adolescent|child|infant|animals?|mice|rats|retrospective studies|prospective studies|cohort studies|cross-sectional studies|risk factors|treatment outcome|follow-up studies|time factors|surveys and questionnaires|incidence|prevalence)$/i;
export function topicOf(a) {
  return (a.title || '').replace(/\b(a|an)\s+(systematic review|meta-analysis|randomi[sz]ed controlled trial|cohort study|cross-sectional study|case report|retrospective study|prospective study)[^:]*$/i, '')
    .replace(/[:;].*$/, m => m.length > 60 ? '' : m).replace(/\s+/g, ' ').trim().slice(0, 140);
}
export function conceptsOf(a, full) {
  const mesh = (a.mesh || []).filter(m => !GENERIC_MESH.test(m));
  const kw = full?.keywords || [];
  return [...new Set([...mesh, ...kw].map(s => s.replace(/\s*\(.*?\)\s*/g, '').trim()).filter(Boolean))].slice(0, 6);
}

// ---------- style by study type ----------
export const STYLE = {
  'Randomised controlled trial': { name: 'Trial', art: 'clean premium editorial 3D render; two balanced groups of glowing translucent spheres facing each other, symbolising a fair comparison', motif: 'arms' },
  'Systematic review / meta-analysis': { name: 'Synthesis', art: 'elegant data-art mosaic: many small translucent glass tiles flowing and converging into one luminous central form', motif: 'mosaic' },
  'Observational study': { name: 'Cohort', art: 'flowing streams of soft light particles moving through time like a population, abstract and calm', motif: 'streams' },
  'Case report': { name: 'Case', art: 'refined anatomical medical illustration in the style of a modern textbook plate, precise and beautiful', motif: 'rings' },
  'Guideline': { name: 'Guideline', art: 'minimal isometric iconography with a clear stepping-stone pathway, calm and trustworthy', motif: 'steps' },
  'Review': { name: 'Review', art: 'layered paper-cut concept illustration with depth and soft shadows', motif: 'layers' },
  'Preprint': { name: 'Preprint', art: 'modern conceptual illustration with a light blueprint-sketch feel, signalling early findings', motif: 'grid' },
};
const LAB = /cell|molecul|gene|protein|mice|mouse|in vitro|microb|bacteri|virus|immun|receptor|mitochond/i;
export function styleFor(a) {
  const d = studyDesign(a);
  if (STYLE[d]) return { design: d, ...STYLE[d] };
  if (/clinical trial/i.test(d)) return { design: d, ...STYLE['Randomised controlled trial'] };
  if (LAB.test(a.title + ' ' + (a.mesh || []).join(' '))) return { design: d, name: 'Lab', art: 'macro microscopy-style artwork of glowing bioluminescent cellular structures, shallow depth of field', motif: 'cells' };
  return { design: d, name: 'Concept', art: 'modern premium conceptual 3D illustration, soft glass materials', motif: 'bloom' };
}

// Distinct visual treatments (rendering techniques). The study's design type no longer dictates the look — instead
// a treatment, palette, composition and lighting are chosen per study (seeded from its id) and rotated on every
// generation, so no two studies share a look and "Switch design" gives a genuinely different image each press.
const LOOKS = [
  { name: 'Layered paper-cut', art: 'layered paper-cut concept illustration with deep stacked cardstock layers and soft drop shadows' },
  { name: 'Frosted-glass 3D', art: 'premium 3D render in soft frosted glass and translucent resin, subsurface scattering, clean studio product lighting' },
  { name: 'Risograph print', art: 'two-colour risograph print with visible grain, halftone dots and slight mis-registration, retro poster feel' },
  { name: 'Isometric low-poly', art: 'clean isometric low-poly 3D scene, faceted geometric forms, matte toy-like materials' },
  { name: 'Ink & watercolour', art: 'loose watercolour and ink-wash illustration, bleeding pigments, textured cotton paper, hand-painted' },
  { name: 'Line engraving', art: 'fine antique line-engraving and etching, dense cross-hatching, old scientific-plate aesthetic, one spot colour' },
  { name: 'Bauhaus collage', art: 'bold Bauhaus geometric collage, primary shapes, hard edges, constructivist poster composition' },
  { name: 'Bioluminescent macro', art: 'dark macro photograph of glowing bioluminescent organic structures, shallow depth of field, dramatic rim light' },
  { name: 'Clay diorama', art: 'handmade claymation diorama, soft plasticine forms, tilt-shift miniature, warm set lighting' },
  { name: 'Stained glass', art: 'luminous stained-glass panel, lead-lined coloured segments, backlit cathedral glow' },
  { name: 'Blueprint schematic', art: 'elegant blueprint schematic on deep indigo, fine white technical linework, exploded-diagram feel' },
  { name: 'Gouache poster', art: 'mid-century gouache science poster, flat matte shapes, textured brushwork, limited palette' },
  { name: 'Duotone screenprint', art: 'high-contrast duotone screenprint, bold silhouettes, grainy ink texture, gig-poster energy' },
  { name: 'Origami forms', art: 'folded origami paper sculpture, crisp creases and facets, soft gradient studio backdrop' },
  { name: 'Liquid metal', art: 'flowing liquid chrome and iridescent metal forms, reflective and sleek, futuristic 3D render' },
  { name: 'Embroidered textile', art: 'embroidered felt and stitched textile artwork, tactile threads, craft-paper background' },
  { name: 'Neon synthwave', art: 'retro synthwave scene with neon grid, glowing outlines and a hazy gradient sky' },
  { name: 'Botanical plate', art: 'vintage botanical / zoological study plate, precise naturalist painting on aged paper' },
];
const PALETTES = [
  'emerald green, gold and charcoal', 'crimson, slate grey and bone white', 'amber, teal and deep navy',
  'coral, cream and burnt sienna', 'violet, lime and ink black', 'cobalt blue, warm orange and sand',
  'forest green, rust and oat', 'magenta and cyan duotone on off-white', 'mustard, aubergine and sage',
  'terracotta, dusty pink and olive', 'ultramarine, pale gold and graphite', 'teal, blush and midnight blue',
  'ochre, moss and deep brown', 'electric purple, mint and dark teal', 'oxblood, ivory and brass',
  'steel blue, apricot and cool grey', 'deep teal, plum and orchid', 'sepia and warm monochrome with one red accent',
];
const COMPS = ['centred hero composition with generous negative space', 'wide cinematic composition, subject on the right third', 'close-up macro composition with strong depth of field', 'top-down flat-lay composition with symmetrical balance', 'diagonal dynamic composition flowing corner to corner', 'soft-vignette framing with a spotlit subject'];
const LIGHTS = ['soft diffused studio light', 'dramatic low-key rim lighting', 'bright airy high-key light', 'warm golden directional light', 'cool moonlit backlight', 'even gallery lighting'];
// Stable per-study seed from the record id (falls back to doi/title).
function lookSeed(a) { const s = String(a.id || a.doi || a.title || 'x'); let x = 2166136261; for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0; }

// Domain anchor: a CONCRETE thing to depict, inferred from the study's OWN title + MeSH (its own words,
// no invented facts). This is what makes the image recognisably about the research instead of vague
// abstract art — it gives the model a literal subject to render, grounded in what the study is about.
// Leading word-boundary only (\bstem), so prefixes match their inflections (neuro→Neuronal, hippocamp→Hippocampal);
// order matters — more specific domains first, so a hippocampus study is "neural", not "hip" musculoskeletal.
const DOMAIN = [
  [/\b(brain|neuro|cortex|cortical|cognit|neural|synap|dopamin|axon|hippocamp|cerebell|glia)/i, 'the relevant neural / brain structures, anatomically faithful'],
  [/\b(heart|cardiac|myocard|vascular|artery|arterial|vein|venous|coronary|aort|blood pressure|circulat)/i, 'the relevant cardiovascular anatomy, anatomically faithful'],
  [/\b(lung|pulmon|respir|airway|bronch|alveol)/i, 'the relevant respiratory anatomy, anatomically faithful'],
  [/\b(joint|ligament|tendon|muscle|bone|cartilage|spine|spinal|knee|shoulder|\bhip\b|ankle|elbow|wrist|skelet|rotator cuff|acl|meniscus|patell|femur|tibia)/i, 'the relevant musculoskeletal anatomy, anatomically faithful'],
  [/\b(gait|posture|kinematic|kinetic|biomechan|locomot|movement|\bjump|sprint|lifting|squat|running)/i, 'the relevant human movement / biomechanics, an anatomically faithful body in motion'],
  [/\b(mri|ct scan|computed tomography|ultrasound|radiograph|x-?ray|\bimaging|tomograph|pet scan|sonograph)/i, 'a clean, stylised medical-imaging view of the relevant anatomy'],
  [/\b(diet|nutrition|nutrient|protein intake|supplement|vitamin|mineral|macronutrient|carbohydrate|\bfood|dietary)/i, 'the relevant foods and nutrients, clearly recognisable'],
  [/\b(cell|cellular|molecul|gene|genom|genetic|protein|receptor|enzyme|mitochond|signall?ing|pathway|in vitro|\bdna|\brna|antibod|immun|cytokine|microb|bacteri|virus|microbiome)/i, 'the relevant cells and molecular structures in close detail'],
  [/\b(surg|operat|arthroscop|implant|graft|prosthe|resection|transplant)/i, 'the relevant anatomical structures in a clean surgical context'],
];
function domainAnchor(a) {
  const hay = (a.title || '') + ' ' + (a.mesh || []).join(' ');
  for (const [re, phrase] of DOMAIN) if (re.test(hay)) return phrase;
  return 'a clear, literal depiction of the study topic';
}

// Each dimension advances with variant by a stride co-prime with its length, so switching never lands on the same
// combo twice in a row and each study starts from its own unique point. The prompt leads with a CONCRETE,
// study-grounded subject (title theme + the study's own MeSH/keyword concepts + a domain anchor) so the image is
// well-defined and about the research; the artistic treatment (look/palette) is applied to that subject, not instead of it.
export function buildPrompt(a, full, variant = 0, ref = null) {
  const st = styleFor(a);
  const topic = topicOf(a);
  const concepts = conceptsOf(a, full);
  const seed = lookSeed(a);
  const look = LOOKS[(seed + variant) % LOOKS.length];
  const palette = PALETTES[(seed * 7 + variant * 3) % PALETTES.length];
  const comp = COMPS[(seed * 3 + variant * 5) % COMPS.length];
  const light = LIGHTS[(seed * 5 + variant * 2) % LIGHTS.length];
  // When a figure reference is given, the illustration is grounded in the figure's own (de-identified) subject and
  // echoes its look — but it is still an original generation in the study's unique treatment, never the figure's pixels.
  const subject = ref?.subject ? ref.subject : domainAnchor(a);
  const refEcho = ref?.style ? ` Echo the look of the source figure: ${ref.style}.` : '';
  const prompt = `A clear, well-defined scientific editorial illustration about ${topic}. ` +
    `Main subject: ${subject}.` +
    (concepts.length ? ` Feature these key concepts from the study, clearly and literally: ${concepts.join(', ')}.` : '') +
    ` Rendered as ${look.art}.${refEcho} ${comp}. ${light}. Colour palette: ${palette}. ` +
    'Recognisable, literal forms that depict the actual research subject — not vague or empty abstract shapes. ' +
    'Highly detailed, ultra sharp, magazine-cover quality, rich full-frame composition. ' +
    'Strictly no text, no letters, no numbers, no charts, no graphs, no data plots, no logos, no watermarks, no real people, no faces, no patients, no blood or gore.';
  return { prompt: prompt.slice(0, 2000), style: st, look, palette, comp, light, topic, concepts, subject, ref: !!ref };
}

// ---------- reference figures: read one of the paper's OWN figures (photo/micrograph, never a chart) to inspire an
// illustration. The figure pixels are fetched through the worker's figproxy (the PMC OA archive has no CORS), shrunk,
// and sent to the vision route, which returns a de-identified {kind, person, subject, style}. The pixels are NOT reused
// in any generated image. ----------
async function figureToDataUrl(cands) {
  if (!online() || !cands || !cands.length) return null;
  const base = CONFIG.apiUrl.replace(/\/$/, '');
  for (const u of cands) {
    try {
      const r = await fetch(base + '/figproxy?src=' + encodeURIComponent(u), { signal: AbortSignal.timeout(20000) });
      if (!r.ok) continue;
      const blob = await r.blob();
      if (!blob || blob.size < 200 || !/^image\//.test(blob.type)) continue;
      const bmp = await createImageBitmap(blob);
      // 512px is plenty for the vision model to tell a photo from a chart and read a de-identified subject, and it
      // uses far fewer Neurons than a larger image — stretching the shared free daily AI allowance.
      const k = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.max(8, Math.round(bmp.width * k)); c.height = Math.max(8, Math.round(bmp.height * k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      try { bmp.close(); } catch { /* ignore */ }
      return c.toDataURL('image/jpeg', 0.82);
    } catch { /* try next candidate */ }
  }
  return null;
}
// Returns { kind: 'photo'|'chart'|'diagram', person: bool, subject, style } or throws.
export async function readFigureRef(cands) {
  if (!aiReady()) throw new Error('AI is not connected yet');
  const image = await figureToDataUrl(cands);
  if (!image) throw new Error('This figure image could not be loaded');
  if (online()) return api('/ai/figref', { method: 'POST', body: { image }, headers: { 'X-Evidara-Client': clientId() } });
  const r = await fetch(CONFIG.aiWorkerUrl.replace(/\/$/, '') + '/ai/figref', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Evidara-Client': clientId() }, body: JSON.stringify({ image }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `AI service error ${r.status}`);
  return j;
}

// ---------- deterministic design covers (canvas) ----------
function rng(seedStr) { let x = 2166136261; for (const c of seedStr) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; }; }
const hueOf = s => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
function wrap(x, text, maxW) { const ws = String(text).split(/\s+/); const out = []; let cur = ''; for (const w of ws) { const t = cur ? cur + ' ' + w : w; if (x.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; } if (cur) out.push(cur); return out; }

// ---------- signature minimalistic filler: a library of small abstract graphic elements ----------
// Memphis / retro-futurist decorations (sparkles, stars, grids, hatching, triangles, half-moons, zigzags, wireframe
// spheres, bursts, dots, concentric rings, chevrons, diamonds…). Scattered subtly, clear of the title, seeded per
// article so every cover is unique but stable. A recurring Evidara motif used across all generated images.
const DECO = [
  // 4-point sparkle (filled)
  (x, p, q, s, c) => { x.fillStyle = c; x.beginPath(); x.moveTo(p, q - s); x.quadraticCurveTo(p, q, p + s, q); x.quadraticCurveTo(p, q, p, q + s); x.quadraticCurveTo(p, q, p - s, q); x.quadraticCurveTo(p, q, p, q - s); x.fill(); },
  // burst / asterisk
  (x, p, q, s, c, r) => { const n = 6 + Math.floor(r() * 3); x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.1); x.lineCap = 'round'; for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; x.beginPath(); x.moveTo(p, q); x.lineTo(p + Math.cos(a) * s, q + Math.sin(a) * s); x.stroke(); } },
  // concentric circles
  (x, p, q, s, c, r) => { x.strokeStyle = c; x.lineWidth = Math.max(1.3, s * 0.07); const n = 2 + Math.floor(r() * 2); for (let i = 1; i <= n; i++) { x.beginPath(); x.arc(p, q, s * i / n, 0, Math.PI * 2); x.stroke(); } },
  // small grid square
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = 1.2; const n = 4, st = s * 2 / n; for (let i = 0; i <= n; i++) { x.beginPath(); x.moveTo(p - s + i * st, q - s); x.lineTo(p - s + i * st, q + s); x.stroke(); x.beginPath(); x.moveTo(p - s, q - s + i * st); x.lineTo(p + s, q - s + i * st); x.stroke(); } },
  // diagonal hatch box
  (x, p, q, s, c) => { x.save(); x.beginPath(); x.rect(p - s, q - s, s * 2, s * 2); x.clip(); x.strokeStyle = c; x.lineWidth = 1.4; for (let o = -s * 2; o < s * 2; o += s * 0.36) { x.beginPath(); x.moveTo(p - s + o, q + s); x.lineTo(p - s + o + s * 2, q - s); x.stroke(); } x.restore(); },
  // triangle outline
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.1); x.beginPath(); x.moveTo(p, q - s); x.lineTo(p + s, q + s); x.lineTo(p - s, q + s); x.closePath(); x.stroke(); },
  // half-moon (filled)
  (x, p, q, s, c, r) => { x.fillStyle = c; x.beginPath(); const a0 = r() * Math.PI; x.arc(p, q, s, a0, a0 + Math.PI); x.fill(); },
  // zigzag
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.12); x.lineJoin = 'round'; x.beginPath(); const n = 4; for (let i = 0; i <= n; i++) { const xx = p - s + i / n * s * 2, yy = q + (i % 2 ? -s * 0.5 : s * 0.5); i ? x.lineTo(xx, yy) : x.moveTo(xx, yy); } x.stroke(); },
  // squiggle wave
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.1); x.beginPath(); for (let i = 0; i <= 20; i++) { const xx = p - s + i / 20 * s * 2, yy = q + Math.sin(i / 20 * Math.PI * 3) * s * 0.4; i ? x.lineTo(xx, yy) : x.moveTo(xx, yy); } x.stroke(); },
  // wireframe sphere
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = 1.3; x.beginPath(); x.arc(p, q, s, 0, Math.PI * 2); x.stroke(); for (const k of [0.45, 0.8]) { x.beginPath(); x.ellipse(p, q, s * k, s, 0, 0, Math.PI * 2); x.stroke(); } x.beginPath(); x.ellipse(p, q, s, s * 0.4, 0, 0, Math.PI * 2); x.stroke(); },
  // chevrons
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.14); x.lineCap = 'round'; for (let i = 0; i < 3; i++) { const ox = p + i * s * 0.7 - s * 0.6; x.beginPath(); x.moveTo(ox - s * 0.4, q - s * 0.5); x.lineTo(ox + s * 0.2, q); x.lineTo(ox - s * 0.4, q + s * 0.5); x.stroke(); } },
  // diamond outline
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.1); x.beginPath(); x.moveTo(p, q - s); x.lineTo(p + s, q); x.lineTo(p, q + s); x.lineTo(p - s, q); x.closePath(); x.stroke(); },
  // 5-point star outline
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.4, s * 0.1); x.beginPath(); for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * Math.PI * 2 / 5; const xx = p + Math.cos(a) * s, yy = q + Math.sin(a) * s; i ? x.lineTo(xx, yy) : x.moveTo(xx, yy); } x.closePath(); x.stroke(); },
  // dot grid (halftone)
  (x, p, q, s, c) => { x.fillStyle = c; const n = 3, st = s * 2 / (n - 1); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { x.beginPath(); x.arc(p - s + i * st, q - s + j * st, s * 0.14, 0, Math.PI * 2); x.fill(); } },
  // plus mark
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.6, s * 0.16); x.lineCap = 'round'; x.beginPath(); x.moveTo(p - s, q); x.lineTo(p + s, q); x.moveTo(p, q - s); x.lineTo(p, q + s); x.stroke(); },
  // dot row
  (x, p, q, s, c) => { x.fillStyle = c; for (let i = 0; i < 3; i++) { x.beginPath(); x.arc(p - s + i * s, q, s * 0.18, 0, Math.PI * 2); x.fill(); } },
  // thin ellipse ring
  (x, p, q, s, c) => { x.strokeStyle = c; x.lineWidth = Math.max(1.3, s * 0.07); x.beginPath(); x.ellipse(p, q, s, s * 0.78, 0, 0, Math.PI * 2); x.stroke(); },
];
// Scatter a seeded, non-overlapping-ish set of elements in the areas away from the left-side title.
function decoFiller(x, w, h, r, accents, kw) {
  const S = Math.min(w, h);
  const palette = ['#ffffff', '#ffffff', ...accents];
  // Candidate zones: right band, top strip, and a small area above the title on the left.
  const zones = [[0.60, 0.95, 0.10, 0.88], [0.58, 0.92, 0.04, 0.14], [0.05, 0.30, 0.17, 0.26], [0.35, 0.88, 0.82, 0.94], [0.60, 0.95, 0.88, 0.97]];
  const placed = [];
  const n = 8 + Math.floor(r() * 5); // 8–12 elements: present, varied, not cluttered
  let guard = 0;
  while (placed.length < n && guard++ < 120) {
    const z = zones[Math.floor(r() * zones.length)];
    const px = w * (z[0] + r() * (z[1] - z[0])), py = h * (z[2] + r() * (z[3] - z[2]));
    const s = S * (0.016 + r() * 0.032);
    if (placed.some(pp => Math.hypot(pp.px - px, pp.py - py) < (pp.s + s) * 1.7)) continue;
    placed.push({ px, py, s });
    const fn = DECO[Math.floor(r() * DECO.length)], col = palette[Math.floor(r() * palette.length)];
    x.save(); x.globalAlpha = 0.42 + r() * 0.43; x.translate(px, py); x.rotate((r() - 0.5) * 0.6); fn(x, 0, 0, s, col, r); x.restore();
  }
  x.globalAlpha = 1;
  // A minimal outlined topic tag, top-right (subtle white).
  if (kw) {
    const label = String(kw).toUpperCase().slice(0, 16);
    x.font = `700 ${Math.round(h * 0.026)}px ${(getComputedStyle(document.documentElement).getPropertyValue('--font-body') || 'sans-serif').trim()}`;
    const tw = x.measureText(label).width, padx = h * 0.02, tagW = tw + padx * 2, tagH = h * 0.055, tx = w - h * 0.06 - tagW, ty = h * 0.085;
    x.globalAlpha = 0.85; x.strokeStyle = 'rgba(255,255,255,0.85)'; x.lineWidth = Math.max(1.4, S * 0.004); x.beginPath(); if (x.roundRect) x.roundRect(tx, ty, tagW, tagH, tagH / 2); else x.rect(tx, ty, tagW, tagH); x.stroke();
    x.fillStyle = 'rgba(255,255,255,0.9)'; x.fillText(label, tx + padx, ty + tagH * 0.68); x.globalAlpha = 1;
  }
}

export function designCover(a, { w = 1280, h = 720, withText = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const st0 = styleFor(a); const st = a.motif ? { ...st0, motif: a.motif } : st0; const r = rng((a.id || a.title || 'x') + st.motif);
  const css = getComputedStyle(document.documentElement); const v = n => css.getPropertyValue(n).trim();
  const H = hueOf((a.journal || '') + st.name);
  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${H} 55% 22%)`); g.addColorStop(.55, v('--deep') || '#412653'); g.addColorStop(1, `hsl(${(H + 40) % 360} 60% 14%)`);
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  const glow = (cx, cy, rad, col, a2 = .55) => { const rg = x.createRadialGradient(cx, cy, 0, cx, cy, rad); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)'); x.globalAlpha = a2; x.fillStyle = rg; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2); x.globalAlpha = 1; };
  const A = v('--petal-a') || '#E0563F', B = v('--petal-b') || '#D174D2', C = v('--petal-c') || '#3F567F';
  glow(w * .78, h * .25, h * .7, B, .45); glow(w * .62, h * .85, h * .6, A, .35);
  const cx = w * .72, cy = h * .5, S = Math.min(w, h);
  x.save();
  if (st.motif === 'arms') {
    for (const side of [-1, 1]) for (let i = 0; i < 26; i++) { const rr = S * (.02 + r() * .05); const px = cx + side * S * (.14 + r() * .12), py = cy + (r() - .5) * S * .55; glow(px, py, rr * 2.4, side < 0 ? A : B, .9); }
    x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 2; x.beginPath(); x.moveTo(cx, cy - S * .3); x.lineTo(cx, cy + S * .3); x.stroke();
  } else if (st.motif === 'mosaic') {
    for (let i = 0; i < 140; i++) { const ang = r() * Math.PI * 2, dist = Math.pow(r(), .6) * S * .42; const px = cx + Math.cos(ang) * dist, py = cy + Math.sin(ang) * dist; const s = S * (.012 + (1 - dist / (S * .42)) * .03);
      x.globalAlpha = .25 + (1 - dist / (S * .42)) * .6; x.fillStyle = [A, B, C, '#fff'][i % 4]; x.fillRect(px - s / 2, py - s / 2, s, s); }
    x.globalAlpha = 1; glow(cx, cy, S * .14, '#fff', .55);
  } else if (st.motif === 'streams') {
    for (let k = 0; k < 9; k++) { x.beginPath(); const y0 = h * (.15 + k * .08); x.moveTo(w * .35, y0); for (let i = 0; i <= 20; i++) { const px = w * .35 + (w * .65) * i / 20; x.lineTo(px, y0 + Math.sin(i / 3 + k) * S * .05 + (i / 20) * (cy - y0) * .4); }
      x.strokeStyle = [A, B, C][k % 3]; x.globalAlpha = .55; x.lineWidth = 2 + r() * 4; x.stroke(); }
    x.globalAlpha = 1;
  } else if (st.motif === 'rings') {
    for (let i = 9; i > 0; i--) { x.beginPath(); x.ellipse(cx, cy, S * .045 * i, S * .032 * i, r() * .4, 0, Math.PI * 2); x.strokeStyle = i % 2 ? A : B; x.globalAlpha = .18 + i * .05; x.lineWidth = 2; x.stroke(); }
    x.globalAlpha = 1; glow(cx, cy, S * .1, '#fff', .6);
  } else if (st.motif === 'steps') {
    for (let i = 0; i < 6; i++) { const px = w * .5 + i * S * .09, py = h * .78 - i * S * .09; x.fillStyle = [A, B, C][i % 3]; x.globalAlpha = .85; x.beginPath(); x.moveTo(px, py); x.lineTo(px + S * .08, py - S * .04); x.lineTo(px + S * .16, py); x.lineTo(px + S * .08, py + S * .04); x.closePath(); x.fill(); }
    x.globalAlpha = 1;
  } else if (st.motif === 'layers') {
    for (let i = 0; i < 6; i++) { x.beginPath(); x.moveTo(w * .4, h); for (let j = 0; j <= 12; j++) x.lineTo(w * .4 + (w * .6) * j / 12, h * (.35 + i * .1) + Math.sin(j + i) * S * .03); x.lineTo(w, h); x.closePath();
      x.fillStyle = [C, B, A][i % 3]; x.globalAlpha = .28 + i * .1; x.shadowColor = 'rgba(0,0,0,.4)'; x.shadowBlur = 20; x.fill(); }
    x.shadowBlur = 0; x.globalAlpha = 1;
  } else if (st.motif === 'cells') {
    for (let i = 0; i < 18; i++) { const px = w * .45 + r() * w * .55, py = r() * h, rad = S * (.03 + r() * .09); glow(px, py, rad, [A, B, '#7fffd4'][i % 3], .7); x.beginPath(); x.arc(px, py, rad * .55, 0, Math.PI * 2); x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 1.5; x.stroke(); }
  } else if (st.motif === 'grid') {
    x.strokeStyle = 'rgba(255,255,255,.12)'; x.lineWidth = 1; for (let i = 0; i < w; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, h); x.stroke(); } for (let j = 0; j < h; j += 32) { x.beginPath(); x.moveTo(0, j); x.lineTo(w, j); x.stroke(); }
    x.strokeStyle = B; x.lineWidth = 3; x.beginPath(); x.arc(cx, cy, S * .22, 0, Math.PI * 2); x.stroke(); x.beginPath(); x.arc(cx, cy, S * .12, 0, Math.PI * 2); x.strokeStyle = A; x.stroke();
  } else {
    for (let i = 0; i < 6; i++) { x.save(); x.translate(cx, cy); x.rotate(i * Math.PI / 3 + r()); const pg = x.createRadialGradient(0, -S * .18, 5, 0, -S * .18, S * .26); pg.addColorStop(0, [A, B, C][i % 3]); pg.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = pg; x.globalAlpha = .7; x.beginPath(); x.ellipse(0, -S * .18, S * .09, S * .2, 0, 0, Math.PI * 2); x.fill(); x.restore(); }
    x.globalAlpha = 1;
  }
  x.restore();
  // Signature minimalistic filler: small abstract graphic elements (unique per article). Drawn before the title so
  // the title stays crisp; coloured from the cover's own accents plus white.
  try { const kw = (topicOf(a) || a.title || '').split(/\s+/).find(wd => wd.replace(/[^A-Za-z]/g, '').length > 3) || ''; decoFiller(x, w, h, r, [A, B, C], withText ? kw : ''); } catch { /* decoration only */ }
  if (withText) {
    const shade = x.createLinearGradient(0, 0, w * .75, 0); shade.addColorStop(0, 'rgba(0,0,0,.55)'); shade.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = shade; x.fillRect(0, 0, w, h);
    const disp = v('--font-display') || 'sans-serif', body = v('--font-body') || 'sans-serif';
    const pad = w * .06;
    x.font = `700 ${Math.round(h * .032)}px ${body}`; const chip = st.design.toUpperCase(); const cw = x.measureText(chip).width + h * .05;
    x.fillStyle = A; x.beginPath(); x.roundRect?.(pad, h * .1, cw, h * .065, h * .033); x.fill?.(); if (!x.roundRect) x.fillRect(pad, h * .1, cw, h * .065);
    x.fillStyle = '#fff'; x.fillText(chip, pad + h * .025, h * .1 + h * .045);
    let size = Math.round(h * .085); let lines;
    do { x.font = `800 ${size}px ${disp}`; lines = wrap(x, topicOf(a) || a.title, w * .58); size -= 2; } while (lines.length > 4 && size > h * .04);
    x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.4)'; x.shadowBlur = 12;
    lines.slice(0, 4).forEach((ln, i) => x.fillText(ln, pad, h * .3 + size + i * size * 1.12));
    x.shadowBlur = 0; x.fillStyle = 'rgba(255,255,255,.8)'; x.font = `500 ${Math.round(h * .03)}px ${body}`;
    x.fillText(`${a.journal || 'Evidara'}${a.year ? ' · ' + a.year : ''}`.slice(0, 70), pad, h * .88);
    x.font = `800 ${Math.round(h * .028)}px ${disp}`; x.fillStyle = '#fff'; x.fillText('EVIDARA', w - pad - x.measureText('EVIDARA').width, h * .88);
  }
  return c;
}
export function coverDataUrl(a, opts) { try { return designCover(a, opts).toDataURL('image/jpeg', 0.86); } catch { return ''; } }
// Feed covers without jank: one at a time, the browser gets a turn between them, the JPEG encode runs off the main
// thread (toBlob), and finished covers are kept for the session so scrolling back or returning costs nothing.
const coverCache = new Map(); let coverChain = Promise.resolve();
const yieldNow = () => new Promise(r => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 120 }) : setTimeout(r, 16)));
export function coverUrlAsync(a, opts = {}) {
  const key = (a.id || a.title || 'x') + '|' + opts.w + 'x' + opts.h + '|' + (opts.withText !== false);
  if (coverCache.has(key)) return coverCache.get(key);
  const job = coverChain.then(yieldNow).then(() => new Promise(res => {
    try { designCover(a, opts).toBlob(b => res(b ? URL.createObjectURL(b) : ''), 'image/jpeg', 0.84); } catch { res(''); }
  }));
  coverChain = job.catch(() => '');
  coverCache.set(key, job);
  if (coverCache.size > 400) coverCache.delete(coverCache.keys().next().value);   // the blob stays valid for cards still showing it
  return job;
}

// ---------- AI illustrations through the Evidara AI Worker ----------
export const aiReady = () => online() || !!CONFIG.aiWorkerUrl;
function clientId() { let id = store.get('clientId', null); if (!id) { id = crypto.getRandomValues(new Uint32Array(4)).join('-'); store.set('clientId', id); } return id; }
export async function generateAI(key, prompt, meta = {}) {
  if (!aiReady()) throw new Error('AI image generation is not connected yet (the site owner needs to deploy the Evidara API)');
  let j;
  if (online()) j = await api('/image', { method: 'POST', body: { prompt, key }, headers: { 'X-Evidara-Client': clientId() } });
  else {
  const r = await fetch(CONFIG.aiWorkerUrl.replace(/\/$/, '') + '/image', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Evidara-Client': clientId() }, body: JSON.stringify({ prompt, key }) });
  j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `AI service error ${r.status}`);
  }
  const item = { src: `data:${j.mime || 'image/jpeg'};base64,${j.image}`, prompt, model: j.model || 'FLUX.1 schnell', look: meta.look || '', palette: meta.palette || '', at: Date.now(), left: j.left };
  const list = (await idb.get('aiimg:' + key)) || [];
  list.unshift(item); await idb.set('aiimg:' + key, list.slice(0, 8));
  return item;
}
export async function aiImages(key) { return (await idb.get('aiimg:' + key)) || []; }
export async function removeAI(key, idx) { const l = await aiImages(key); l.splice(idx, 1); await idb.set('aiimg:' + key, l); }
// Chosen cover per paper (an AI illustration index, 'design', or 'figure').
export const coverChoice = { get: k => store.get('cover:' + k, null), set: (k, v) => store.set('cover:' + k, v) };

// Server-wide admin covers: one image per paper key, set by an admin, shown to everyone in feeds, reels and headers.
// Loaded once and cached in memory; a sync lookup lets reels/feed set an <img> src immediately.
export const adminCovers = new Map();
let _coversP = null;
export function ensureAdminCovers() {
  if (_coversP) return _coversP;
  _coversP = (online() ? api('/covers').then(r => { for (const [k, v] of Object.entries(r.covers || {})) if (v) adminCovers.set(k, v); return adminCovers; }).catch(() => adminCovers) : Promise.resolve(adminCovers));
  return _coversP;
}
export const adminCover = k => adminCovers.get(k) || null;
export function refreshAdminCovers() { _coversP = null; return ensureAdminCovers(); }
try { ensureAdminCovers(); } catch { /* loads on first use instead */ }
