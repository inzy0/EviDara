// Grey-literature document extraction. Turns an uploaded .pdf or .docx into an editable Evidara article:
// ordered text sections (plain text, so they can be edited and reviewed word-by-word), tables, figures,
// and a supplementary bucket (references + appendices + the original file). Nothing is invented here — the
// text is exactly what the reader-engine in nbsrc.js pulls out of the file; this module only classifies,
// cleans boilerplate, and reshapes it. Cover pages, certificates, declarations and tables/lists of
// contents are moved to a "dropped" list (shown to the author, restorable) so only the scholarly content
// forms the article — "use only research/article related content". Appendices + references → supplementary.
import { chartSVG, diagramSVG, svgToPng, parseDocxChart, parseSmartArt } from './charts.js';
import { readPdf, pdfjs, renderPagesAt, screen, words, HEAD } from './nbsrc.js';
import { uid } from './util.js';

// ---- section classification ----
const RE_ABSTRACT = /^(abstract|summary|structured abstract|synopsis)\b/i;
const RE_REFS = /^(references|bibliography|reference list|works cited)\b/i;
const RE_APPENDIX = /^(appendix|appendices|annexures?|annex|supplementary|supporting information|supplemental)\b/i;
// Front/back matter that is not the research itself — dropped from the article body (restorable).
const RE_BOILER = /^(certificate|certification|declaration|candidate.?s? declaration|bonafide|bona fide|undertaking|approval|plagiarism|anti-?plagiarism|dedication|acknowledge?ments?|preface|table of contents|contents|list of (tables|figures|abbreviations|symbols|contents)|abbreviations|index|title page|cover|copyright)\b/i;

function classify(title) {
  const t = (title || '').trim();
  if (RE_ABSTRACT.test(t)) return 'abstract';
  if (RE_REFS.test(t)) return 'references';
  if (RE_APPENDIX.test(t)) return 'appendix';
  if (RE_BOILER.test(t)) return 'boiler';
  return 'body';
}

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- minimal ZIP reader (DOCX is a ZIP): list + read one entry as text or bytes. Self-contained so the
// proven notebook reader in nbsrc.js is left untouched. Handles stored (0) and deflate-raw (8). ----
async function zipEntries(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let eocd = buf.length - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a valid .docx (zip) file');
  let off = dv.getUint32(eocd + 16, true);
  const count = dv.getUint16(eocd + 10, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
    const nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
    const lho = dv.getUint32(off + 42, true);
    const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nlen));
    off += 46 + nlen + elen + clen;
    entries.set(name, { method, csize, lho });
  }
  const read = async name => {
    const e = entries.get(name); if (!e) return null;
    const dstart = e.lho + 30 + dv.getUint16(e.lho + 26, true) + dv.getUint16(e.lho + 28, true);
    const comp = buf.subarray(dstart, dstart + e.csize);
    if (e.method === 0) return comp;
    return new Uint8Array(await new Response(new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  };
  return { names: [...entries.keys()], readBytes: read, readText: async n => { const b = await read(n); return b ? new TextDecoder().decode(b) : null; } };
}

const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/x-emf': 'emf', 'image/x-wmf': 'wmf' };
const bytesToDataUrl = (bytes, mime) => {
  let bin = ''; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return `data:${mime};base64,${btoa(bin)}`;
};

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';

function tableHtmlFromTbl(tbl) {
  const rows = [];
  for (const tr of tbl.getElementsByTagNameNS(W_NS, 'tr')) {
    const cells = [];
    for (const tc of tr.getElementsByTagNameNS(W_NS, 'tc')) {
      cells.push([...tc.getElementsByTagNameNS(W_NS, 'p')].map(p => [...p.getElementsByTagNameNS(W_NS, 't')].map(t => t.textContent).join('')).join(' ').replace(/\s+/g, ' ').trim());
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length || rows.every(r => r.every(c => !c))) return null;
  const head = rows[0], body = rows.slice(1);
  return `<table><thead><tr>${head.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

// Parse a .docx fully, in document order: text sections (with heading detection but NO SKIP filtering, so
// references/acknowledgements survive and can be routed to supplementary), tables, and embedded images.
async function parseDocx(file) {
  const zip = await zipEntries(file);
  const xml = await zip.readText('word/document.xml');
  if (!xml) throw new Error('no document text inside this Word file');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const bodyEl = doc.getElementsByTagNameNS(W_NS, 'body')[0] || doc.documentElement;
  const clean = t => String(t || '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();

  // image relationships
  const rels = {}, allRels = {};
  const relsXml = await zip.readText('word/_rels/document.xml.rels');
  if (relsXml) {
    const rd = new DOMParser().parseFromString(relsXml, 'application/xml');
    for (const rel of rd.getElementsByTagName('Relationship')) {
      const id = rel.getAttribute('Id'), target = rel.getAttribute('Target') || '';
      if (id) allRels[id] = target.replace(/^\/+/, '').replace(/^word\//, '');
      if (id && /media\//i.test(target)) rels[id] = target.replace(/^\/+/, '').replace(/^word\//, '');
    }
  }
  // Charts and SmartArt: redrawn from their data (Word keeps no picture of them), kept as figures you can edit.
  const seenGfx = new Set(), C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart', DG_NS = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
  const rAttr = (el, name) => el.getAttributeNS(R_NS, name) || el.getAttribute('r:' + name);
  const grabGraphics = async (el) => {
    for (const ch of el.getElementsByTagNameNS(C_NS, 'chart')) {
      const rid = rAttr(ch, 'id'); if (!rid || seenGfx.has(rid) || !allRels[rid]) continue; seenGfx.add(rid);
      try {
        const xmlc = await zip.readText('word/' + allRels[rid]); const spec = xmlc && parseDocxChart(xmlc); if (!spec) continue;
        figures.push({ id: uid(), caption: spec.title ? `Chart: ${spec.title}` : 'Chart', dataUrl: await svgToPng(chartSVG(spec)), chart: spec });
      } catch { /* unreadable chart: the source file keeps it */ }
    }
    for (const ri of el.getElementsByTagNameNS(DG_NS, 'relIds')) {
      const dm = rAttr(ri, 'dm'), lo = rAttr(ri, 'lo'); if (!dm || seenGfx.has(dm) || !allRels[dm]) continue; seenGfx.add(dm);
      try {
        const dataXml = await zip.readText('word/' + allRels[dm]); if (!dataXml) continue;
        const loXml = lo && allRels[lo] ? await zip.readText('word/' + allRels[lo]) : '';
        const hint = loXml ? ((loXml.match(/uniqueId="([^"]+)"/) || [])[1] || '') + ' ' + ((loXml.match(/<dgm:title[^>]*val="([^"]*)"/) || [])[1] || '') : '';
        const spec = parseSmartArt(dataXml, hint); if (!spec) continue;
        figures.push({ id: uid(), caption: 'Diagram', dataUrl: await svgToPng(diagramSVG(spec)), diagram: spec });
      } catch { /* unreadable SmartArt: the source file keeps it */ }
    }
  };
  const figures = [], seenImg = new Set();
  const grabImages = async (el) => {
    for (const blip of el.getElementsByTagNameNS(A_NS, 'blip')) {
      const embed = blip.getAttributeNS(R_NS, 'embed') || blip.getAttribute('r:embed');
      if (!embed || seenImg.has(embed)) continue; seenImg.add(embed);
      const rel = rels[embed]; if (!rel) continue;
      const bytes = await zip.readBytes('word/' + rel); if (!bytes) continue;
      const ext = (rel.match(/\.(\w+)$/) || [, 'png'])[1].toLowerCase();
      if (ext === 'emf' || ext === 'wmf') continue; // vector formats browsers can't render; source file keeps them
      const mime = Object.keys(MIME_EXT).find(m => MIME_EXT[m] === ext) || 'image/png';
      figures.push({ id: uid(), caption: '', dataUrl: bytesToDataUrl(bytes, mime) });
    }
  };

  const tables = [], sections = [];
  let sec = { title: 'Opening', paras: [] }, title = '';
  const pushSec = () => { if (sec.paras.length) sections.push(sec); };
  for (const node of [...bodyEl.children]) {
    const ln = node.localName;
    if (ln === 'tbl') { const html = tableHtmlFromTbl(node); if (html) tables.push({ id: uid(), caption: '', html }); continue; }
    if (ln !== 'p') continue;
    await grabImages(node);
    await grabGraphics(node);
    const styleEl = node.getElementsByTagNameNS(W_NS, 'pStyle')[0];
    const style = (styleEl && (styleEl.getAttributeNS(W_NS, 'val') || styleEl.getAttribute('w:val'))) || '';
    const t = clean([...node.getElementsByTagNameNS(W_NS, 't')].map(x => x.textContent).join(''));
    if (/^title$/i.test(style) && t && !title) { title = t; continue; }
    if (!t) continue;
    if (/heading|title/i.test(style) || (t.length < 70 && HEAD.test(t))) { pushSec(); sec = { title: t.replace(/[:.]$/, ''), paras: [] }; continue; }
    sec.paras.push(t);
  }
  pushSec();
  return { sections, tables, figures, title, author: '' };
}

// Normalize the raw reader output ({sections:[{title,paras[]}], title, author}) into the editable article.
function normalize(raw) {
  const body = [], supplementary = [], dropped = [];
  let abstract = '';
  for (const s of raw.sections || []) {
    const kind = classify(s.title);
    const text = (s.paras || []).join('\n\n').trim();
    if (!text && kind !== 'body') continue;
    if (kind === 'abstract') { abstract = text; continue; }
    if (kind === 'references') { supplementary.push({ id: uid(), title: s.title || 'References', kind: 'references', text }); continue; }
    if (kind === 'appendix') { supplementary.push({ id: uid(), title: s.title || 'Appendix', kind: 'appendix', text }); continue; }
    if (kind === 'boiler') { dropped.push({ id: uid(), title: s.title || 'Front matter', text }); continue; }
    body.push({ id: uid(), heading: s.title === 'Opening' ? '' : (s.title || ''), kind: 'body', text });
  }
  return { abstract, body, supplementary, dropped };
}

// Main entry: extract an editable article from a File. onProgress(stage, pct?) for UI.
export async function extractDocument(file, onProgress) {
  const name = file.name || 'document';
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(name);
  const isDocx = /\.docx$/i.test(name) || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (!isPdf && !isDocx) throw new Error('Upload a PDF or a Word (.docx) document');

  let raw, tables = [], figures = [], kind;
  if (isPdf) {
    kind = 'pdf';
    onProgress?.('Reading the PDF…');
    raw = await readPdf(file, (i, cap, pages) => onProgress?.(`Reading page ${i} of ${cap}${pages > cap ? ' (of ' + pages + ')' : ''}…`, cap ? i / cap : 0));
  } else {
    kind = 'docx';
    onProgress?.('Reading the Word document…');
    const d = await parseDocx(file);
    raw = { sections: d.sections, title: d.title, author: d.author, pages: 0 };
    tables = d.tables; figures = d.figures;
  }

  const norm = normalize(raw);
  const article = {
    title: (raw.title || '').trim(),
    author: (raw.author || '').trim(),
    abstract: norm.abstract,
    body: norm.body,
    tables, figures,
    supplementary: norm.supplementary,
    dropped: norm.dropped,
    kind, pages: raw.pages || 0,
  };
  // patient-identifier screen over everything extracted (same engine as the notebook)
  article.patientFlags = screen({ sections: [{ paras: [article.abstract, ...article.body.map(b => b.text), ...article.supplementary.map(s => s.text || '')] }] });
  return article;
}

// Render one or more PDF pages to figure images (for the "add figure from page N" tool).
export async function figuresFromPages(file, pageNums, scale = 1.4) {
  const map = await renderPagesAt(file, pageNums, scale);
  return [...map.entries()].map(([n, dataUrl]) => ({ id: uid(), caption: `Page ${n}`, dataUrl, page: n }));
}

export async function pdfPageCount(file) {
  try { const lib = await pdfjs(); const pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise; return pdf.numPages; } catch { return 0; }
}

// Full plain text of the article body (for the validator + the AI review).
export function articleText(a) {
  return [a.abstract, ...a.body.map(b => (b.heading ? b.heading + '\n' : '') + b.text)].filter(Boolean).join('\n\n');
}

export function articleWordCount(a) {
  return words(articleText(a));
}

// Build a safe <table> element from stored table HTML: text cells only, no attributes, no scripts.
// Used by both the editor and the public article renderer, so untrusted table HTML never hits innerHTML.
export function tableToNode(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const src = doc.querySelector('table');
  if (!src) return null;
  src.querySelectorAll('script,style,template').forEach(n => n.remove());   // their text must not leak into cells
  const out = document.createElement('table');
  for (const tr of src.querySelectorAll('tr')) {
    const row = document.createElement('tr');
    for (const cell of tr.querySelectorAll('th,td')) {
      const c = document.createElement(cell.tagName.toLowerCase() === 'th' ? 'th' : 'td');
      c.textContent = (cell.textContent || '').replace(/\s+/g, ' ').trim();
      row.appendChild(c);
    }
    if (row.children.length) out.appendChild(row);
  }
  return out.rows.length ? out : null;
}
