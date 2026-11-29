// Studio notebook (NotebookLM-style): add documents → get one audio track, one video and images.
// NotebookLM has no public API, so the same idea runs here, entirely in your browser: files are read locally
// (PDF via pdf.js, Apache-2.0, served from this site), nothing is uploaded anywhere.
import { h, toast, splitSentences, uid, download } from './util.js';
import { icon } from './icons.js';
import { idb } from './idb.js';
import { getArticle, getFullText, abstractSections, keyOf } from './api.js';
import { reuse } from './verify.js';
import * as Audio from './audio.js';
import * as Pod from './podcast.js';
import * as Lib from './library.js';
import * as P from './prompts.js';
import { videoPlayer } from './vplayer.js';
import { updateQuotaLine, vars } from './core.js';
import { notebookLmCard } from './notebooklm.js';
import { coverDataUrl } from './imagegen.js';

const PATIENT = [[/\b\d{4}\s?\d{4}\s?\d{4}\b/, 'a 12-digit ID number (Aadhaar-like)'], [/\b(MRN|UHID|IP ?No|OPD ?No|hospital number)\b/i, 'a hospital record number'],
  [/\b(DOB|date of birth)\s*[:\-]/i, 'a date of birth'], [/\b[6-9]\d{9}\b/, 'a phone number'], [/\bpatient name\s*[:\-]/i, 'a patient name field']];
const HEAD = /^(abstract|summary|background|introduction|aims?|objectives?|methods?|participants?|subjects|population|settings?|recruitment|interventions?|procedures?|protocol|outcomes?( measures)?|measures|statistical analys[ie]s|data analys[ie]s|analys[ie]s|ethics|safety|adverse events|follow-?up|return to (sport|play)|case presentation|case report|clinical implications|practical applications|future (research|directions)|recommendations|key points|acknowledg?ements|materials and methods|methodology|patients and methods|study design|results?|findings|discussion|conclusions?|limitations?|strengths and limitations|implications|recommendations)\b[\s:.]*$/i;

let pdfjsP = null;
function pdfjs() {
  if (pdfjsP) return pdfjsP;
  pdfjsP = new Promise((resolve, reject) => {
    if (window.pdfjsLib) { resolve(window.pdfjsLib); return; }
    const s = document.createElement('script'); s.src = 'vendor/pdfjs/pdf.min.js';
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js'; resolve(window.pdfjsLib); };
    s.onerror = () => { pdfjsP = null; reject(new Error('Could not load the PDF reader')); };
    document.head.append(s);
  });
  return pdfjsP;
}

function toSections(lines) {
  const out = []; let cur = { title: 'Opening', text: '' };
  for (const raw of lines) {
    const ln = raw.replace(/\s+/g, ' ').trim(); if (!ln) continue;
    const plainHead = ln.replace(/^\d+(\.\d+)*\.?\s+/, '');
    if (/^(references|bibliography|acknowledg)/i.test(plainHead) && ln.length < 40) break;
    if (ln.length < 60 && HEAD.test(plainHead)) { if (cur.text.trim()) out.push(cur); cur = { title: plainHead.replace(/[:.]$/, ''), text: '' }; continue; }
    cur.text += (cur.text && !/[-‐]$/.test(cur.text) ? ' ' : '') + ln.replace(/[-‐]$/, '');
  }
  if (cur.text.trim()) out.push(cur);
  return out.map(s => ({ title: s.title, text: s.text.replace(/\s+/g, ' ').trim() })).filter(s => s.text.length > 20);
}

async function readPdf(file, onProgress) {
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const lines = []; const pages = pdf.numPages; const cap = Math.min(pages, 400);
  for (let i = 1; i <= cap; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    let line = '';
    for (const it of tc.items) { line += it.str; if (it.hasEOL) { lines.push(line); line = ''; } else if (it.str && !it.str.endsWith(' ')) line += ' '; }
    if (line) lines.push(line);
    if (i % 5 === 0 || i === cap) { onProgress?.(i, cap, pages); await new Promise(r => setTimeout(r)); }
  }
  const meta = await pdf.getMetadata().catch(() => null);
  return { pages, read: cap, sections: toSections(lines), title: meta?.info?.Title || '' };
}

// Frequency-based key concepts from real text (no invented content).
const NB_STOP = new Set(('the a an and or of to in on for with by from as at is are was were be been being this that these those it its their our your they we you have has had not no but if then than so such into over under between within without across about using used use based study studies result results method methods conclusion conclusions background introduction discussion figure table ref also may can could would should will more most less many much per via among during each other both some all one two three four five six seven eight nine ten new high low data analysis group groups significant total compared associated effects effect patients patient participants however therefore thus while which when what where who whom whose there here only very first second third ' +
  'test document paper article describes described describe recorded record recorded measured measure measuring showed show shown found find include included including performed perform reported report given given using according following followed per cent percent every across after before since between within whether either neither same different similar several various common commonly overall respectively usually often still further including received taking take taken made make makes need needs needed well like even just because though although yet also additional greater lower higher larger smaller increased decreased improved improve improvement reduced reduce year years week weeks month months day days time times number numbers level levels value values rate rates mean median range score scores type types case cases set sets part parts way ways point points end aim aims objective objectives evidence evaluate evaluated assessment assessed assess outcome outcomes primary secondary main total').split(/\s+/));
// Key concepts from real text: repeated two-word phrases first ("quadriceps strength", "return sport"), then single terms.
function topConcepts(text, n = 6) {
  const toks = (String(text).toLowerCase().match(/[a-z][a-z-]+/g) || []);
  const ok = w => w.length > 3 && w.length < 25 && !NB_STOP.has(w);
  const uni = new Map(), bi = new Map();
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i];
    if (ok(w)) uni.set(w, (uni.get(w) || 0) + 1);
    const nx = toks[i + 1];
    if (nx && ok(w) && ok(nx)) { const k = w + ' ' + nx; bi.set(k, (bi.get(k) || 0) + 1); }
  }
  const phrases = [...bi.entries()].filter(e => e[1] > 1).sort((a, b) => b[1] - a[1]);
  const stem = w => w.replace(/(ies|es|s)$/, '');
  const out = [], used = new Set();
  const has = w => used.has(stem(w));
  for (const [k] of phrases) {
    if (out.length >= Math.ceil(n * 0.6)) break;
    const [x, y] = k.split(' ');
    // chain "anterior cruciate" + "cruciate ligament" into "anterior cruciate ligament"
    const j = out.findIndex(o => o.split(' ').at(-1) === x && o.split(' ').length < 4);
    if (j >= 0) { out[j] = `${out[j]} ${y}`; used.add(stem(y)); continue; }
    const j2 = out.findIndex(o => o.split(' ')[0] === y && o.split(' ').length < 4);
    if (j2 >= 0) { out[j2] = `${x} ${out[j2]}`; used.add(stem(x)); continue; }
    if (has(x) && has(y)) continue;
    out.push(k); used.add(stem(x)); used.add(stem(y));
  }
  for (const [w] of [...uni.entries()].filter(e => e[1] > 1).sort((a, b) => b[1] - a[1])) { if (out.length >= n) break; if (!has(w)) { out.push(w); used.add(stem(w)); } }
  return out;
}
// Artwork motif per section, so scenes look different and fit their part of the document.
const MOTIFS = ['bloom', 'streams', 'grid', 'mosaic', 'layers', 'steps', 'rings', 'cells', 'arms'];
function motifFor(title, i = 0) {
  const t = String(title).toLowerCase();
  if (/abstract|summary|overview/.test(t)) return 'rings';
  if (/intro|background|rationale/.test(t)) return 'streams';
  if (/method|design|protocol|participant|sample|procedure|measure|statistic/.test(t)) return 'grid';
  if (/result|finding|outcome|effect/.test(t)) return 'mosaic';
  if (/discussion|interpret|implication/.test(t)) return 'layers';
  if (/conclusion|recommend|practice|takeaway/.test(t)) return 'steps';
  if (/limitation|bias|strength/.test(t)) return 'arms';
  return MOTIFS[i % MOTIFS.length];
}
const sentScore = t => (/\d/.test(t) ? 2 : 0) + (/signif|increas|decreas|reduc|improv|associat|conclud|found|showed|demonstrat|effect|higher|lower|risk|benefit|outcome|evidence|recommend/i.test(t) ? 2 : 0) + Math.min(1, t.length / 300);
function bestSentence(sec) {
  const cands = splitSentences(sec.text).filter(t => t.length > 55 && t.length < 340);
  if (!cands.length) return (splitSentences(sec.text)[0] || sec.text).slice(0, 220);
  return cands.slice().sort((a, b) => sentScore(b) - sentScore(a))[0];
}

async function renderPages(file, max = 8, scale = 1.1) {
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const urls = [];
  for (let i = 1; i <= Math.min(pdf.numPages, max); i++) {
    const page = await pdf.getPage(i);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    if (blob) urls.push(URL.createObjectURL(blob));
  }
  return urls;
}

async function renderPagesAt(file, nums, scale = 0.9) {
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const out = new Map();
  for (const n of [...new Set(nums)].filter(n => n >= 1 && n <= pdf.numPages)) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.set(n, c.toDataURL('image/jpeg', 0.82));
  }
  return out;
}

async function readText(file) {
  const text = await file.text();
  const isHtml = /\.html?$/i.test(file.name);
  const plain = isHtml ? (new DOMParser().parseFromString(text, 'text/html').body.textContent || '') : text;
  const lines = plain.split(/\r?\n/).map(l => l.replace(/^#+\s*/, ''));
  return { pages: 1, sections: toSections(lines), title: '' };
}

function screen(sections) {
  const all = sections.map(s => s.text).join(' ');
  return PATIENT.filter(([re]) => re.test(all)).map(([, what]) => what);
}

// Quote card image (1080×1350) drawn with the current theme.
function quoteCard(text, title) {
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1350;
  const x = c.getContext('2d'); const css = getComputedStyle(document.documentElement); const v = n => css.getPropertyValue(n).trim();
  const g = x.createLinearGradient(0, 0, 1080, 1350); g.addColorStop(0, v('--accent-3')); g.addColorStop(.65, v('--deep')); g.addColorStop(1, '#140c1c');
  x.fillStyle = g; x.fillRect(0, 0, 1080, 1350);
  x.globalAlpha = .5; const rg = x.createRadialGradient(860, 220, 20, 860, 220, 420); rg.addColorStop(0, v('--petal-b')); rg.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = rg; x.fillRect(0, 0, 1080, 1350); x.globalAlpha = 1;
  const disp = v('--font-display'), body = v('--font-body');
  x.fillStyle = v('--accent'); x.font = `800 150px ${disp}`; x.fillText('“', 80, 250);
  x.fillStyle = '#fff';
  let size = 58; let lines;
  const wrap = (t, w) => { const ws = t.split(/\s+/); const out = []; let cur = ''; for (const wd of ws) { const tt = cur ? cur + ' ' + wd : wd; if (x.measureText(tt).width > w && cur) { out.push(cur); cur = wd; } else cur = tt; } if (cur) out.push(cur); return out; };
  do { x.font = `700 ${size}px ${body}`; lines = wrap(text, 900); size -= 2; } while (lines.length * size * 1.3 > 760 && size > 26);
  lines.forEach((l, i) => x.fillText(l, 90, 340 + i * (size + 2) * 1.3));
  x.fillStyle = 'rgba(255,255,255,.75)'; x.font = `500 30px ${body}`;
  wrap(title, 900).slice(0, 2).forEach((l, i) => x.fillText(l, 90, 1180 + i * 40));
  x.fillStyle = '#fff'; x.font = `800 30px ${disp}`; x.fillText('EVIDARA', 90, 1290);
  x.font = `500 22px ${body}`; x.fillStyle = 'rgba(255,255,255,.6)'; x.fillText('Quoted word for word from the source document', 330, 1290);
  return c;
}

export function mountNotebook(root) {
  let docs = [];      // {id, name, kind, pages, sections, title, file?, article?}
  let activeFmt = 'short';
  const srcList = h('div', { class: 'nbsrcs' });
  const out = h('div', { class: 'nbout' });
  const input = h('input', { type: 'file', multiple: true, accept: '.pdf,.txt,.md,.html,.htm,application/pdf,text/plain,text/markdown,text/html', hidden: true });
  const paperId = h('input', { type: 'text', placeholder: 'Or add a paper by PMCID / DOI / PMID, e.g. PMC13789448', 'aria-label': 'Paper ID' });
  const paste = h('textarea', { placeholder: 'Or paste text (notes, a protocol, an abstract)…', 'aria-label': 'Pasted text' });

  const persist = async () => {
    await idb.set('nb:index', docs.map(d => d.id));
    for (const d of docs) await idb.set('nb:doc:' + d.id, { ...d, urls: undefined });
  };
  const restore = async () => {
    const ids = (await idb.get('nb:index')) || [];
    docs = (await Promise.all(ids.map(id => idb.get('nb:doc:' + id)))).filter(Boolean);
    drawSources(); drawOut();
  };

  async function addFiles(files) {
    for (const f of files) {
      if (f.size > 60 * 1048576) { toast(`${f.name} is over 60 MB`); continue; }
      const busy = h('div', { class: 'nbsrc' }, h('span', { class: 'spinner' }), ` Reading ${f.name}…`); srcList.append(busy);
      try {
        const isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
        const r = isPdf ? await readPdf(f, (i, cap, total) => { busy.replaceChildren(h('span', { class: 'spinner' }), ` Reading ${f.name}… page ${i} of ${total > cap ? cap + ' of ' + total : total}`); }) : await readText(f);
        if (!r.sections.length) throw new Error('no readable text (scanned PDFs need OCR, which is not built in yet)');
        const hits = screen(r.sections);
        if (hits.length) throw new Error(`it seems to contain patient information (${hits.join(', ')}). Remove it and try again`);
        const junk = !r.title || r.title.length < 4 || /^(data:|https?:|file:|microsoft word|untitled|document\d*$)/i.test(r.title) || /\.(docx?|pdf|txt)$/i.test(r.title);
        const firstLine = (r.sections[0]?.title !== 'Opening' ? '' : (splitSentences(r.sections[0].text)[0] || '')).slice(0, 100);
        docs.push({ id: uid(), name: f.name, kind: isPdf ? 'PDF' : 'Text', pages: r.pages, sections: r.sections, title: junk ? (firstLine.length > 8 ? firstLine : f.name.replace(/\.[^.]+$/, '')) : r.title, file: isPdf ? f : null });
      } catch (e) { toast(`${f.name}: ${e.message}`); }
      busy.remove();
    }
    await persist(); drawSources(); drawOut();
  }
  async function addPaper() {
    const id = paperId.value.trim(); if (!id) return;
    try {
      const a = await getArticle(id); if (!a) throw new Error('not found');
      if (!reuse(a).derivatives) throw new Error(`its licence (${reuse(a).label || 'none'}) does not allow adapted versions`);
      let secs = abstractSections(a.abstractHtml);
      if (a.pmcid && a.hasFullText) { try { const f = await getFullText(a.pmcid); secs = [...(secs.length ? secs : f.abstract), ...f.sections.map(s => ({ title: s.title, text: s.text }))]; } catch { /* abstract only */ } }
      docs.push({ id: uid(), name: a.title, kind: 'Paper', pages: 0, sections: secs, title: a.title, article: keyOf(a), by: a.authorString });
      paperId.value = ''; await persist(); drawSources(); drawOut();
    } catch (e) { toast(`Could not add: ${e.message}`); }
  }
  async function addPaste() {
    const t = paste.value.trim(); if (t.length < 80) { toast('Paste at least a paragraph'); return; }
    const sections = toSections(t.split(/\r?\n/));
    const hits = screen(sections); if (hits.length) { toast(`Looks like patient information (${hits.join(', ')}). Remove it first.`); return; }
    docs.push({ id: uid(), name: 'Pasted text', kind: 'Text', pages: 1, sections, title: splitSentences(t)[0]?.slice(0, 90) || 'Pasted text' });
    paste.value = ''; await persist(); drawSources(); drawOut();
  }
  input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });

  function drawSources() {
    srcList.replaceChildren(...(docs.length ? docs.map(d => h('div', { class: 'nbsrc' },
      h('span', { class: 'chip' }, d.kind), h('b', {}, d.title),
      h('div', { class: 'meta' }, `${d.pages ? d.pages + ' pages · ' : ''}${d.sections.reduce((n, s) => n + (s.text.match(/\S+/g) || []).length, 0).toLocaleString()} words · ${d.sections.length} section${d.sections.length === 1 ? '' : 's'}: ${d.sections.map(s => s.title).slice(0, 6).join(', ')}`),
      h('button', { class: 'linkbtn', type: 'button', onclick: async () => { docs = docs.filter(x => x !== d); await idb.del('nb:doc:' + d.id); await persist(); drawSources(); drawOut(); } }, 'Remove')))
      : [h('div', { class: 'empty' }, 'Add one or more sources: PDFs, text or Markdown files, a paper from Evidara, or pasted text.')]));
  }

  function meta() {
    const d = docs[0];
    return { title: docs.length > 1 ? `${d.title} and ${docs.length - 1} more source${docs.length > 2 ? 's' : ''}` : d.title, by: d.by || '', source: docs.map(x => x.kind).join(', ') };
  }
  const allSections = () => docs.flatMap(d => d.sections.map(s => ({ title: docs.length > 1 ? `${d.title.slice(0, 40)} · ${s.title}` : s.title, text: s.text })));
  // One strong line per section, spread across the WHOLE document (not just the first pages), capped for huge docs.
  const sectionHighlights = (max = 40) => {
    const all = allSections(); const wc = x => (x.text.match(/\S+/g) || []).length;
    const totalW = all.reduce((n, x) => n + wc(x), 0) || 1; let run = 0;
    for (const x of all) { x.pos = run / totalW; run += wc(x); }
    const secs = all.filter(s => wc(s) > 25);
    if (!secs.length) return [];
    const step = secs.length > max ? secs.length / max : 1;
    const picked = step > 1 ? secs.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)) : secs;
    return picked.slice(0, max).map(sec => ({ title: sec.title, sentence: bestSentence(sec), concepts: topConcepts(sec.text, 5), pos: sec.pos || 0 }));
  };
  const keySentences = () => sectionHighlights(8).map(h => h.sentence);
  // A conceptual map of the whole document: structure, per-section concepts, and the essential/unique points.
  const conceptMap = () => {
    const secs = allSections();
    const allText = secs.map(s => s.text).join(' ');
    const docConcepts = topConcepts(allText, 16);
    const words = secs.reduce((n, s) => n + (s.text.match(/\S+/g) || []).length, 0);
    const ess = secs.filter(s => /result|finding|conclusion|recommend|implication|significance|key/i.test(s.title));
    return { total: secs.length, words,
      docConcepts,
      essentials: (ess.length ? ess : secs).slice(0, 6).map(s => ({ title: s.title, sentence: bestSentence(s) })),
      sections: secs.map(s => ({ title: s.title, words: (s.text.match(/\S+/g) || []).length, concepts: topConcepts(s.text, 4) })) };
  };

  function drawOut() {
    if (!docs.length) { out.replaceChildren(); return; }
    const fmtSeg = h('div', { class: 'seg' });
    const drawFmt = () => fmtSeg.replaceChildren(...Object.entries(Audio.FORMATS).map(([id, f]) => h('button', { type: 'button', class: id === activeFmt ? 'on' : '', onclick: () => { activeFmt = id; drawFmt(); } }, f.name)));
    drawFmt();
    const audioCard = h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, '1 · Audio track'), h('span', { class: 'meta' }, 'Two hosts, the whole document in its own words')),
      fmtSeg,
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'playbig', type: 'button', 'aria-label': 'Generate and play audio', onclick: () => {
          const s = Audio.buildDocScript(meta(), allSections(), activeFmt);
          if (s.lines.length < 3) { toast('Not enough text to make audio'); return; }
          Pod.enqueueEpisode({ key: 'doc:' + docs.map(d => d.id).join('+'), title: meta().title, journal: 'Studio notebook', year: '', format: activeFmt, formatName: Audio.FORMATS[activeFmt].name, lines: s.lines, basis: s.basis, cover: [] });
          Lib.add({ kind: 'audio', title: `${Audio.FORMATS[activeFmt].name}: ${meta().title}`, status: 'made', script: s.lines.map(l => l.t).join('\n') });
        } }, icon('play', 26)),
        h('span', { class: 'meta' }, 'Generates instantly and plays in the bar below. Added to your Library.')));

    const vbox = h('div', {});
    const videoCard = h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, '2 · Video'), h('span', { class: 'meta' }, 'A full section-by-section walk through the whole document, narrated')), vbox);
    const buildVideo = async () => {
      vbox.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Composing a full presentation of the whole document\u2026'));
      await new Promise(r => setTimeout(r, 30));
      const hl = sectionHighlights(28);
      const cm = conceptMap();
      const title = meta().title;
      const pdfDoc = docs.find(d => d.file);
      const pages = pdfDoc ? Math.min(pdfDoc.pages || 1, 400) : 0;
      // artwork per scene: an abstract cover from that section's own title and concepts (drawn in the browser)
      const art = (t, concepts = [], i = 0) => coverDataUrl({ id: t + i, title: `${t} ${concepts.join(' ')}`.trim(), journal: title, pubTypes: [], mesh: concepts, motif: motifFor(t, i) }, { w: 1280, h: 720, withText: false });
      // a document page for every other chapter, taken from where that section sits in the PDF
      let pageAt = new Map();
      const want = pdfDoc ? hl.map((x, i) => i % 2 === 0 ? Math.max(1, Math.min(pages, 1 + Math.floor(x.pos * pages))) : 0).filter(Boolean).slice(0, 14) : [];
      if (pdfDoc) { try { pageAt = await renderPagesAt(pdfDoc.file, [1, ...want], 0.9); } catch { /* artwork only */ } }
      const pad = n => String(n).padStart(2, '0');
      const short = t => (t.length > 150 ? t.slice(0, 147).replace(/\s+\S*$/, '') + '\u2026' : t);
      const slides = [
        { k: 'Studio presentation', t: title, s: docs.map(d => d.kind).join(' \u00b7 '), cls: 'title', bg: art(title, cm.docConcepts.slice(0, 4)), inset: pageAt.get(1) || null,
          stats: [[pages ? pages.toLocaleString() : docs.length, pages ? 'pages read' : 'sources'], [cm.total, 'sections'], [cm.words.toLocaleString(), 'words']],
          say: `${title}. A walk through the whole document: ${cm.total} sections.` },
        cm.docConcepts.length ? { k: 'Concept map', t: 'The ideas that run through the whole document', chips: cm.docConcepts.slice(0, 12), s: 'Ranked by how often each idea appears in the source', cls: 'concepts', bg: art('concept map ' + title, cm.docConcepts.slice(0, 5)), alt: true,
          say: `The ideas that run through this document: ${cm.docConcepts.slice(0, 8).join(', ')}.` } : null,
        ...hl.map((x, i) => {
          const pg = i % 2 === 0 && pdfDoc ? pageAt.get(Math.max(1, Math.min(pages, 1 + Math.floor(x.pos * pages)))) : null;
          return { num: `${pad(i + 1)} / ${pad(hl.length)}`, k: x.title.slice(0, 48), t: x.sentence, chips: x.concepts.slice(0, 5), s: pg ? `Quoted from the source \u00b7 around page ${Math.max(1, 1 + Math.floor(x.pos * pages))}` : 'Quoted from the source',
            cls: 'quote', bg: art(x.title, x.concepts, i), inset: pg || null, alt: i % 4 === 2, say: `Chapter ${i + 1}: ${x.title}. ${x.sentence}` };
        }),
        cm.essentials.length ? { k: 'Essential points', t: 'What matters most', points: cm.essentials.slice(0, 4).map(e => short(e.sentence)), s: 'Verbatim from the results and conclusions', cls: 'points', bg: art('essential ' + title, cm.docConcepts.slice(0, 3)),
          say: `What matters most. ${cm.essentials.slice(0, 4).map(e => e.sentence).join(' ')}` } : null,
        { k: 'Sources', t: docs.map(d => d.title).join(' \u00b7 ').slice(0, 220), s: 'Made with Evidara Studio \u00b7 every line quoted from the source', say: 'Made with Evidara Studio. Read the full source before applying anything in practice.', cls: 'cite', bg: art('sources ' + title) },
      ].filter(Boolean);
      vbox.replaceChildren(videoPlayer({ title, slides, aspect: '16:9', downloadName: 'evidara-presentation.webm' }),
        h('p', { class: 'meta', style: 'margin-top:8px' }, `${slides.length} scenes: title, concept map, ${hl.length} chapters across the whole document, essential points and sources. Turn on narration (speaker icon) for a voice-over; \u2913 WebM downloads it as a video.`));
    };
    buildVideo();

    const imgGrid = h('div', { class: 'imggrid' });
    const imagesCard = h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, '3 · Images'), h('span', { class: 'meta' }, 'A quote card for each section, page images, and a tailored AI prompt per section')), imgGrid);
    const buildImages = async () => {
      const hl = sectionHighlights(12);
      const cards = hl.map(x => {
        const c = quoteCard(x.sentence, `${meta().title} — ${x.title}`.slice(0, 120));
        return h('figure', { class: 'imgcard' }, c, h('figcaption', {}, h('span', { class: 'meta' }, x.title.slice(0, 40)), h('button', { class: 'btn small', type: 'button', onclick: () => {
          if (!Lib.spend('image')) { toast('Daily free image limit reached. It refreshes tomorrow.'); return; }
          updateQuotaLine(); c.toBlob(b => { const a = h('a', { href: URL.createObjectURL(b), download: 'evidara-quote.png' }); document.body.append(a); a.click(); a.remove(); }, 'image/png');
        } }, 'Download PNG')));
      });
      imgGrid.replaceChildren(...cards);
      const pdfDoc = docs.find(d => d.file);
      if (pdfDoc) {
        try {
          const urls = await renderPages(pdfDoc.file, 6, 0.8);
          urls.forEach((u, i) => imgGrid.append(h('figure', { class: 'imgcard page' }, h('img', { src: u, alt: `Page ${i + 1}` }), h('figcaption', {}, h('a', { class: 'btn small ghost', href: u, download: `page-${i + 1}.png` }, `Page ${i + 1} PNG`)))));
        } catch { /* skip */ }
      }
      const prompts = hl.slice(0, 8).map((x, i) => { const st = P.IMAGE_STYLES[i % P.IMAGE_STYLES.length]; return { label: x.title, text: P.fill(st.p, vars({ topic: (x.concepts.join(', ') || x.title).slice(0, 90) })) }; });
      imgGrid.append(h('div', { class: 'imgcard prompts' }, h('b', {}, 'AI image prompts, one per section'), h('p', { class: 'meta' }, 'Each is tailored to that section\'s concepts. Paste into any image generator (admins can generate unlimited images in the feed). Label the results as illustrations.'),
        ...prompts.map(pr => h('div', { class: 'secprompt' }, h('span', { class: 'chip' }, pr.label.slice(0, 40)), h('pre', { class: 'mono', style: 'white-space:pre-wrap' }, pr.text)))));
    };
    buildImages();
    const cm = conceptMap();
    const conceptCard = h('div', { class: 'card nbconcept' },
      h('div', { class: 'rhead' }, h('h3', {}, '0 · Concept map'), h('span', { class: 'meta' }, `${cm.total} sections · ${cm.words.toLocaleString()} words read`)),
      h('p', { class: 'meta' }, 'The whole document, mapped: its main ideas, each section with its own concepts, and the essential points — all taken from the source text, nothing invented.'),
      h('div', { class: 'cmtop' }, h('b', {}, 'Main concepts across the document'), h('div', { class: 'chips' }, ...(cm.docConcepts.length ? cm.docConcepts.map(c => h('span', { class: 'chip' }, c)) : [h('span', { class: 'meta' }, 'Not enough repeated terms to rank.')]))),
      h('div', { class: 'cmgrid' }, ...cm.sections.map(sx => h('div', { class: 'cmnode' }, h('b', {}, sx.title), h('div', { class: 'meta' }, `${sx.words.toLocaleString()} words`), sx.concepts.length ? h('div', { class: 'chips' }, ...sx.concepts.map(c => h('span', { class: 'chip sm' }, c))) : null))),
      h('div', { class: 'cmess' }, h('b', {}, 'Essential points'), ...cm.essentials.map(e => h('div', { class: 'cmessrow' }, h('span', { class: 'chip ok' }, e.title.slice(0, 32)), h('span', {}, e.sentence)))));
    out.replaceChildren(conceptCard, audioCard, videoCard, imagesCard);
  }

  root.append(
    h('div', { class: 'card nbhead' },
      h('div', { class: 'rhead' }, h('h3', {}, 'Notebook'), h('span', { class: 'chip ok' }, 'Runs in your browser · nothing uploaded')),
      h('p', { class: 'meta' }, 'Add documents — even a 300-page PDF, read in full, paragraph by paragraph. Studio maps the whole thing, then builds a concept map, a complete section-by-section video, a full audio track and an image set, choosing what fits each part. Every spoken and quoted line comes from your sources; documents with patient information are refused.'),
      h('div', { class: 'dropzone', tabindex: 0, role: 'button', 'aria-label': 'Add files', onclick: () => input.click(),
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } },
        ondragover: e => { e.preventDefault(); e.currentTarget.classList.add('over'); }, ondragleave: e => e.currentTarget.classList.remove('over'),
        ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('over'); addFiles([...e.dataTransfer.files]); } },
        icon('pdf', 30), h('b', {}, 'Drop PDFs, .txt, .md or .html here'), h('span', { class: 'meta' }, 'or click to choose files · up to 60 MB and ~400 pages each, read in full')), input,
      h('div', { class: 'row', style: 'margin-top:10px' }, paperId, h('button', { class: 'btn small', type: 'button', onclick: addPaper }, 'Add paper')),
      h('div', { style: 'margin-top:10px' }, paste), h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: addPaste }, 'Add pasted text'))),
    h('div', { class: 'card' }, h('h3', {}, 'Sources'), srcList),
    out,
    notebookLmCard(() => docs));
  restore();
}
