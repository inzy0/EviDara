// Notebook sources. Every source becomes the same shape: sections of paragraphs, kept exactly as written, so
// the reader, the chat citations and the audio all point back to a real paragraph.
//   doc = { id, kind, name, title, on, meta: {...}, sections: [{ title, paras: [text] }], figures: [], file? }
// Readers: PDF (pdf.js, paragraphs rebuilt from line spacing), Word .docx (no library), HTML / text / Markdown,
// web pages (fetched by the Evidara server, readable text extracted here), papers by PMCID / PMID / DOI
// (Europe PMC full text, else OpenAlex abstract + open-access copy), pasted text, and related studies.
import { splitSentences, uid } from './util.js';
import { CONFIG } from './config.js';
import { getArticle, getFullText, abstractSections, keyOf, designOf, oaWork, oaWorksByIds, oaCiting, oaSearch } from './api.js';
import { reuse } from './verify.js';
import { figCandidates } from './figures.js';

export const PATIENT = [[/\b\d{4}\s?\d{4}\s?\d{4}\b/, 'a 12-digit ID number (Aadhaar-like)'], [/\b(MRN|UHID|IP ?No|OPD ?No|hospital number)\b/i, 'a hospital record number'],
  [/\b(DOB|date of birth)\s*[:\-]/i, 'a date of birth'], [/\b[6-9]\d{9}\b/, 'a phone number'], [/\bpatient name\s*[:\-]/i, 'a patient name field']];
export const HEAD = /^(abstract|summary|background|introduction|aims?|objectives?|methods?|participants?|subjects|population|settings?|recruitment|interventions?|procedures?|protocol|outcomes?( measures)?|measures|statistical analys[ie]s|data analys[ie]s|analys[ie]s|ethics|safety|adverse events|follow-?up|return to (sport|play)|case presentation|case report|clinical implications|practical applications|future (research|directions)|recommendations|key points|acknowledg?ements|materials and methods|methodology|patients and methods|study design|results?|findings|discussion|conclusions?|limitations?|strengths and limitations|implications|chapter \d+.*|part [ivx\d]+.*|references|bibliography)\b[\s:.]*$/i;
const SKIP = /^(references|bibliography|acknowledg|funding|conflicts? of interest|competing interests|author contributions?|supplementary)/i;

export const words = t => (String(t).match(/\S+/g) || []).length;
export const docWords = d => d.sections.reduce((n, s) => n + s.paras.reduce((m, p) => m + words(p), 0), 0);
export const screen = d => { const all = d.sections.map(s => s.paras.join(' ')).join(' '); return PATIENT.filter(([re]) => re.test(all)).map(([, w]) => w); };
const clean = t => String(t || '').replace(/­/g, '').replace(/\s+/g, ' ').trim();

// Old notebook entries stored {title, text}: split those into paragraphs of a few sentences.
export function upgrade(doc) {
  if (!doc || !Array.isArray(doc.sections)) return doc;
  doc.sections = doc.sections.map(s => {
    if (Array.isArray(s.paras)) return s;
    const ss = splitSentences(s.text || ''); const paras = [];
    for (let i = 0; i < ss.length; i += 4) paras.push(ss.slice(i, i + 4).join(' '));
    return { title: s.title, paras: paras.filter(p => p.length > 1) };
  }).filter(s => s.paras.length);
  if (doc.on === undefined) doc.on = true;
  doc.meta = doc.meta || {};
  return doc;
}

// ---------- PDF ----------
let pdfjsP = null;
export function pdfjs() {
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
const median = a => { const b = a.filter(x => x > 0).sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };

// Lines from a page with their position and size, so paragraphs and headings can be rebuilt.
async function pageLines(page) {
  const tc = await page.getTextContent();
  const lines = []; let cur = null;
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    const y = it.transform[5], x = it.transform[4], hgt = Math.abs(it.transform[3]) || it.height || 0;
    if (!cur || Math.abs(cur.y - y) > Math.max(2, hgt * 0.5)) { if (cur && cur.t.trim()) lines.push(cur); cur = { t: '', y, x, h: hgt, x2: x }; }
    cur.t += (cur.t && !cur.t.endsWith(' ') && !it.str.startsWith(' ') && x - cur.x2 > hgt * 0.15 ? ' ' : '') + it.str;
    cur.x2 = x + (it.width || 0); cur.h = Math.max(cur.h, hgt);
    if (it.hasEOL) { if (cur.t.trim()) lines.push(cur); cur = null; }
  }
  if (cur && cur.t.trim()) lines.push(cur);
  return lines.map(l => ({ ...l, t: l.t.replace(/\s+/g, ' ').trim() }));
}

export async function readPdf(file, onProgress) {
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const pages = pdf.numPages, cap = Math.min(pages, 400);
  const all = [];
  for (let i = 1; i <= cap; i++) {
    const ls = await pageLines(await pdf.getPage(i));
    ls.forEach(l => { l.page = i; }); all.push(ls);
    if (i % 5 === 0 || i === cap) { onProgress?.(i, cap, pages); await new Promise(r => setTimeout(r)); }
  }
  // Running headers/footers repeat on many pages: drop them (and bare page numbers).
  const key = t => t.toLowerCase().replace(/\d+/g, '#').trim();
  const freq = new Map(); for (const ls of all) for (const k of new Set(ls.map(l => key(l.t)))) freq.set(k, (freq.get(k) || 0) + 1);
  const repeat = k => cap >= 4 && (freq.get(k) || 0) >= Math.max(3, cap * 0.3) && k.length < 120;
  const bodyH = median(all.flat().map(l => l.h));
  const sections = []; let sec = { title: 'Opening', paras: [] }, para = '', skipping = false, pageOf = new Map();
  const flush = () => { const p = clean(para); if (p.length > 1 && !skipping) { sec.paras.push(p); pageOf.set(p, cur.page); } para = ''; };
  let cur = { page: 1 };
  for (const ls of all) {
    const gaps = []; for (let k = 1; k < ls.length; k++) gaps.push(ls[k - 1].y - ls[k].y);
    const gap = median(gaps.filter(g => g > 0 && g < bodyH * 4)) || bodyH * 1.2;
    const width = Math.max(...ls.map(l => l.x2 - l.x), 1);
    ls.forEach((l, k) => {
      if (/^\d{1,4}$/.test(l.t) || repeat(key(l.t))) return;
      cur = l;
      const plain = l.t.replace(/^\d+(\.\d+)*\.?\s+/, '');
      const big = bodyH && l.h > bodyH * 1.18 && l.t.length < 90 && !/[.,;]$/.test(l.t);
      const isHead = l.t.length < 70 && (HEAD.test(plain) || (big && /[a-z]/i.test(l.t) && words(l.t) <= 12));
      if (isHead) {
        flush();
        if (sec.paras.length) sections.push(sec);
        const title = plain.replace(/[:.]$/, '');
        skipping = SKIP.test(title);
        sec = { title, paras: [] }; return;
      }
      const prev = ls[k - 1];
      const newPara = prev && ((prev.y - l.y) > gap * 1.45 || (l.x - prev.x > bodyH * 1.2 && /[.?!:"”)]$/.test(prev.t)) || ((prev.x2 - prev.x) < width * 0.72 && /[.?!:"”)]$/.test(prev.t)));
      if (newPara) flush();
      if (para.endsWith('-') && /^[a-z]/.test(l.t)) para = para.slice(0, -1) + l.t;
      else para += (para ? ' ' : '') + l.t;
    });
    // A paragraph that ends a page usually continues on the next one; keep it open unless it ends a sentence.
    if (/[.?!:"”)]$/.test(para.trim())) flush();
  }
  flush(); if (sec.paras.length) sections.push(sec);
  const meta = await pdf.getMetadata().catch(() => null);
  // Title: the largest text near the top of page 1 (when the file's own title metadata is missing or junk).
  const p1 = (all[0] || []).slice(0, 12); const maxH = Math.max(0, ...p1.map(l => l.h));
  const bigTitle = maxH > bodyH * 1.3 ? p1.filter(l => l.h >= maxH * 0.9).map(l => l.t).join(' ').replace(/\s+/g, ' ').trim() : '';
  const merged = sections.map(s => ({ title: s.title, paras: s.paras.filter(p => words(p) >= 4 || /[.?!]$/.test(p)), pg: s.paras.map(p => pageOf.get(p) || 1) }));
  const mt = meta?.info?.Title || '';
  return { pages, read: cap, sections: merged.filter(s => s.paras.length), title: mt && !/^(untitled|microsoft word|document\d*)/i.test(mt) && !/\.(docx?|pdf)$/i.test(mt) ? mt : (bigTitle.length >= 10 && bigTitle.length <= 250 ? bigTitle : mt), author: meta?.info?.Author || '' };
}

export async function renderPagesAt(file, nums, scale = 0.9) {
  const lib = await pdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const out = new Map();
  for (const n of [...new Set(nums)].filter(n => n >= 1 && n <= pdf.numPages)) {
    const page = await pdf.getPage(n); const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.set(n, c.toDataURL('image/jpeg', 0.82));
  }
  return out;
}

// ---------- Word (.docx): read word/document.xml from the ZIP with no library ----------
async function unzipEntry(file, want) {
  const buf = new Uint8Array(await file.arrayBuffer()); const dv = new DataView(buf.buffer);
  let eocd = buf.length - 22; while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--; if (eocd < 0) throw new Error('not a valid Word file');
  let off = dv.getUint32(eocd + 16, true); const count = dv.getUint16(eocd + 10, true);
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
    const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nlen)); off += 46 + nlen + elen + clen;
    if (name !== want) continue;
    const dstart = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const comp = buf.subarray(dstart, dstart + csize);
    const bytes = method === 0 ? comp : new Uint8Array(await new Response(new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    return new TextDecoder().decode(bytes);
  }
  throw new Error('no document text inside this Word file');
}
export async function readDocx(file) {
  const xml = new DOMParser().parseFromString(await unzipEntry(file, 'word/document.xml'), 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const sections = []; let sec = { title: 'Opening', paras: [] };
  for (const p of xml.getElementsByTagNameNS(W, 'p')) {
    const style = p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') || p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttribute('w:val') || '';
    const t = clean([...p.getElementsByTagNameNS(W, 't')].map(x => x.textContent).join(''));
    if (!t) continue;
    if (/heading|title/i.test(style) || (t.length < 70 && HEAD.test(t))) { if (sec.paras.length) sections.push(sec); sec = { title: t.replace(/[:.]$/, ''), paras: [] }; continue; }
    sec.paras.push(t);
  }
  if (sec.paras.length) sections.push(sec);
  return { pages: 0, sections: sections.filter(s => !SKIP.test(s.title)), title: '' };
}

// ---------- Excel (.xlsx): read the first worksheet (+ shared strings) from the ZIP with no library ----------
export async function readXlsx(file) {
  let shared = [];
  try { const sd = new DOMParser().parseFromString(await unzipEntry(file, 'xl/sharedStrings.xml'), 'application/xml'); shared = [...sd.getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')); } catch { /* inline strings only */ }
  let xml = null;
  for (const name of ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet01.xml', 'xl/worksheets/Sheet1.xml']) { try { xml = await unzipEntry(file, name); break; } catch { /* try next */ } }
  if (!xml) throw new Error('could not read the spreadsheet (no first worksheet found)');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const colIdx = ref => { const m = String(ref || '').match(/^([A-Z]+)/); if (!m) return 0; let k = 0; for (const ch of m[1]) k = k * 26 + (ch.charCodeAt(0) - 64); return k - 1; };
  const rows = [];
  for (const row of doc.getElementsByTagName('row')) {
    const cells = [];
    for (const c of row.getElementsByTagName('c')) {
      const t = c.getAttribute('t'), vEl = c.getElementsByTagName('v')[0], isEl = c.getElementsByTagName('is')[0];
      let val = '';
      if (t === 's' && vEl) val = shared[+vEl.textContent] || '';
      else if (t === 'inlineStr' && isEl) val = [...isEl.getElementsByTagName('t')].map(x => x.textContent).join('');
      else if (vEl) val = vEl.textContent;
      cells[colIdx(c.getAttribute('r'))] = val;
    }
    rows.push(cells);
  }
  const trimmed = rows.filter(r => r.some(c => (c || '').trim()));
  const paras = trimmed.slice(0, 800).map(r => [...r].map(c => (c || '').trim()).join(' | ')).filter(p => p.replace(/[|\s]/g, ''));
  if (!paras.length) throw new Error('the spreadsheet has no readable cells');
  return { pages: 0, sections: [{ title: 'Spreadsheet data', paras }], title: file.name.replace(/\.xlsx$/i, '') };
}

// ---------- HTML (files and web pages): main content, headings, paragraphs, lists, tables ----------
export function readHtml(html, baseUrl = '') {
  const d = new DOMParser().parseFromString(html, 'text/html');
  const metaC = n => d.querySelector(`meta[name="${n}"], meta[property="${n}"]`)?.getAttribute('content') || '';
  const info = { title: clean(metaC('citation_title') || metaC('og:title') || d.title || ''), doi: metaC('citation_doi') || metaC('dc.identifier').replace(/^doi:/i, '') || '',
    journal: metaC('citation_journal_title'), date: metaC('citation_publication_date') || metaC('article:published_time') || metaC('citation_date') || '',
    author: [...d.querySelectorAll('meta[name="citation_author"]')].map(m => m.content).slice(0, 8).join(', ') || metaC('author'),
    site: metaC('og:site_name'), pdf: metaC('citation_pdf_url') };
  d.querySelectorAll('script, style, noscript, nav, header, footer, aside, form, iframe, svg, button, [role=navigation], [aria-hidden=true], .advert, .ads, .cookie, .sidebar, .menu, .share, .related, .comments').forEach(n => n.remove());
  // the element holding the most paragraph text is the article
  const cands = [...d.querySelectorAll('article, main, [role=main], .article, .content, #content, .post, .entry-content, body')];
  const score = el => [...el.querySelectorAll('p')].reduce((n, p) => n + clean(p.textContent).length, 0);
  const root = cands.sort((a, b) => score(b) - score(a))[0] || d.body;
  const sections = []; let sec = { title: 'Opening', paras: [] };
  const walk = el => {
    for (const n of el.children) {
      const tag = n.tagName.toLowerCase();
      if (/^h[1-4]$/.test(tag)) { const t = clean(n.textContent); if (t) { if (sec.paras.length) sections.push(sec); sec = { title: t.slice(0, 120), paras: [] }; } continue; }
      if (tag === 'p' || tag === 'blockquote' || tag === 'figcaption') { const t = clean(n.textContent); if (t.length > 1) sec.paras.push(t); continue; }
      if (tag === 'ul' || tag === 'ol') { const items = [...n.querySelectorAll(':scope > li')].map(li => clean(li.textContent)).filter(Boolean); if (items.length) sec.paras.push(items.map(t => '• ' + t).join(' ')); continue; }
      if (tag === 'table') { const rows = [...n.querySelectorAll('tr')].slice(0, 40).map(tr => [...tr.children].map(c => clean(c.textContent)).join(' | ')).filter(Boolean); if (rows.length) sec.paras.push('Table: ' + rows.join(' / ')); continue; }
      if (tag === 'pre') { const t = clean(n.textContent); if (t) sec.paras.push(t); continue; }
      if (n.children.length) walk(n); else { const t = clean(n.textContent); if (t.length > 80) sec.paras.push(t); }
    }
  };
  walk(root);
  if (sec.paras.length) sections.push(sec);
  return { pages: 0, sections: sections.filter(s => !SKIP.test(s.title)), title: info.title, info, url: baseUrl };
}

export function readPlain(text) {
  const sections = []; let sec = { title: 'Opening', paras: [] };
  for (const block of String(text).replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean); if (!lines.length) continue;
    const first = lines[0].replace(/^#+\s*/, '');
    // A heading is a markdown heading, or a short line that IS a section name (HEAD is anchored to the whole line, so
    // "Results" matches but "Results showed that…" does not). Accept it even when the paragraph follows on the next
    // line of the same block (common when a study is pasted) — the rest of the block becomes the section's first para.
    const firstIsHead = first.length < 70 && HEAD.test(first.replace(/^\d+(\.\d+)*\.?\s+/, ''));
    if (/^#/.test(lines[0]) || firstIsHead) {
      if (sec.paras.length) sections.push(sec); sec = { title: first.replace(/[:.]$/, ''), paras: [] };
      if (lines.length > 1) sec.paras.push(clean(lines.slice(1).join(' ')));
      continue;
    }
    sec.paras.push(clean(lines.join(' ').replace(/^[-*]\s+/, '• ')));
  }
  if (sec.paras.length) sections.push(sec);
  return { pages: 1, sections: sections.filter(s => !SKIP.test(s.title)), title: '' };
}

export async function readFile(file, onProgress) {
  const n = file.name.toLowerCase();
  if (/\.pdf$/.test(n) || file.type === 'application/pdf') return { kind: 'PDF', ...(await readPdf(file, onProgress)), file };
  if (/\.docx$/.test(n)) return { kind: 'Word', ...(await readDocx(file)) };
  if (/\.doc$/.test(n)) throw new Error('old .doc files cannot be read; save it as .docx or PDF');
  if (/\.html?$/.test(n)) { const r = readHtml(await file.text()); return { kind: 'Web page', ...r }; }
  if (/\.xlsx$/.test(n)) return { kind: 'Spreadsheet', ...(await readXlsx(file)) };
  if (/\.(txt|md|markdown|csv)$/.test(n) || /^text\//.test(file.type)) return { kind: 'Text', ...readPlain(await file.text()) };
  throw new Error('this file type is not supported (use PDF, Word .docx, HTML, Markdown or text)');
}

// ---------- Web pages, through the Evidara server (browsers cannot read other sites directly) ----------
export async function readUrl(url) {
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  let u; try { u = new URL(url); } catch { throw new Error('that is not a web address'); }
  if (/(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname)) throw new Error('video pages are not supported yet; paste the transcript as text instead');
  if (!CONFIG.apiUrl) throw new Error('reading web pages needs the Evidara server');
  const { api } = await import('./backend.js');
  const r = await api('/scrape?url=' + encodeURIComponent(u.href));
  const type = r.headers.get('content-type') || '';
  const final = r.headers.get('x-final-url') || u.href;
  if (/pdf/i.test(type)) {
    const blob = await r.blob();
    const f = new File([blob], (new URL(final).pathname.split('/').pop() || 'page') .replace(/\.pdf$/i, '') + '.pdf', { type: 'application/pdf' });
    return { kind: 'PDF', ...(await readPdf(f)), file: f, url: final };
  }
  const text = await r.text();
  if (/html|xml/i.test(type)) return { kind: 'Web page', ...readHtml(text, final), url: final };
  return { kind: 'Web page', ...readPlain(text), url: final };
}

// ---------- Open full text for any DOI: the server finds the legal open copy (OpenAlex locations, the DOI landing page
// and the PDF it links) and checks it is the article. Works signed out too. Returns null when no open copy exists,
// with the reason, so the page can say so honestly.
const ftMemo = new Map();
export function readOpen(doi, title = '') {
  doi = String(doi || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  if (!/^10\./.test(doi)) return Promise.reject(new Error('no DOI'));
  if (!ftMemo.has(doi)) { const pr = openCopy(doi, title); ftMemo.set(doi, pr); pr.catch(() => ftMemo.delete(doi)); }
  return ftMemo.get(doi);
}
const titleMatch = (title, secs) => {
  const n = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ');
  const tw = [...new Set(n(title).split(' ').filter(x => x.length > 3))]; if (tw.length < 2) return true;
  const t = ' ' + n(secs.slice(0, 6).map(s => (s.title || '') + ' ' + (s.paras || []).join(' ')).join(' ').slice(0, 30000)) + ' ';
  return tw.filter(x => t.includes(' ' + x + ' ')).length / tw.length >= 0.5;
};
async function openCopy(doi, title) {
  if (!CONFIG.apiUrl) throw new Error('reading open copies needs the Evidara server');
  const { api } = await import('./backend.js');
  const r = await api('/fulltext?doi=' + encodeURIComponent(doi) + (title ? '&t=' + encodeURIComponent(String(title).slice(0, 300)) : ''));
  if (!(r instanceof Response)) return { found: false, ...r };
  const kind = r.headers.get('x-fulltext-kind'), url = r.headers.get('x-final-url') || '';
  const info = { found: true, url, licence: r.headers.get('x-licence') || '', oaStatus: r.headers.get('x-oa-status') || '', via: decodeURIComponent(r.headers.get('x-fulltext-via') || '') };
  let out;
  if (kind === 'pdf') {
    const blob = await r.blob();
    const f = new File([blob], (doi.split('/').pop() || 'paper').replace(/[^\w.-]+/g, '_') + '.pdf', { type: 'application/pdf' });
    out = { kind: 'PDF', ...(await readPdf(f)), file: f };
  } else out = { kind: 'Web page', ...readHtml(await r.text(), url) };
  const sections = (out.sections || []).filter(s => (s.paras || []).some(x => x.length > 40));
  const total = sections.reduce((n, s) => n + s.paras.reduce((m, p) => m + words(p), 0), 0);
  if (total < 500) return { found: false, ...info, reason: 'the open copy has too little readable text (it may be a scanned image)' };
  return { ...info, kind: out.kind, sections, pages: out.pages || 0, file: out.file || null, words: total, sameTitle: titleMatch(title, sections) };
}

// ---------- Papers: Europe PMC full text when open, else OpenAlex abstract (+ the open-access copy if signed in) ----------
export async function readPaper(id) {
  id = String(id).trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  let a = null; try { a = await getArticle(id); } catch { /* try OpenAlex */ }
  let w = null; const doi = a?.doi || (/^10\./.test(id) ? id : null);
  if (doi) { try { w = await oaWork(doi); } catch { /* not in OpenAlex */ } }
  if (!a && !w) throw new Error('not found in Europe PMC or OpenAlex');
  const meta = {
    doi, pmcid: a?.pmcid || w?.pmcid || null, pmid: a?.pmid || w?.pmid || null, oa: w?.oa || null,
    journal: a?.journal || w?.journal || '', year: a?.year || w?.year || '', authors: a?.authorString || (w?.authors || []).join(', '),
    licence: a ? reuse(a).label : (w?.license || ''), derivatives: a ? !!reuse(a).derivatives : /cc-by(?!.*nd)|cc0|public/i.test(w?.license || ''),
    pubTypes: a?.pubTypes || [], preprint: a?.source === 'PPR' || w?.type === 'preprint', retracted: !!w?.retracted || (a?.pubTypes || []).some(t => /retracted publication/i.test(t)),
    citedBy: Math.max(a?.citedBy || 0, w?.citedBy || 0), inDoaj: !!w?.inDoaj, isOa: w ? w.isOa : !!a?.isOA, topics: w?.topics || [], key: a ? keyOf(a) : null,
  };
  let sections = [], figures = [], tables = [], basis = 'abstract';
  if (a) {
    sections = abstractSections(a.abstractHtml).map(s => ({ title: s.title === 'Abstract' ? 'Abstract' : `Abstract · ${s.title}`, paras: [s.text] }));
    if (a.pmcid && a.hasFullText) {
      try {
        const f = await getFullText(a.pmcid);
        if (!sections.length && f.abstract.length) sections = f.abstract.map(s => ({ title: 'Abstract', paras: [s.text] }));
        for (const s of f.sections) {
          if (s.paras?.length) sections.push({ title: s.title, paras: s.paras.slice() });
          for (const ss of s.subs || []) if (ss.paras?.length) sections.push({ title: ss.title ? `${s.title} › ${ss.title}` : s.title, paras: ss.paras.slice() });
        }
        figures = (f.figures || []).filter(x => x.href).map(x => ({ label: x.label, caption: x.caption, urls: figCandidates(a.pmcid, x.href) }));
        tables = (f.tables || []).map(t => ({ label: t.label, caption: t.caption, rows: (t.rows || []).slice(0, 30).map(r => r.map(c => c.t)) }));
        if (tables.length) sections.push({ title: 'Tables', paras: tables.map(t => `${t.label} ${t.caption}`.trim() + (t.rows.length ? ': ' + t.rows.map(r => r.join(' | ')).join(' / ') : '')).map(s => s.slice(0, 3000)) });
        for (const [k, label] of [['funding', 'Funding'], ['coi', 'Conflicts of interest'], ['dataAvail', 'Data availability']]) if (f[k]) sections.push({ title: label, paras: [clean(f[k]).slice(0, 3000)] });
        meta.funding = !!f.funding; meta.coi = !!f.coi; basis = 'full text';
      } catch { /* abstract only */ }
    }
  }
  if (!sections.length && w?.abstract) sections = [{ title: 'Abstract', paras: [w.abstract] }];
  // Not in Europe PMC full text: the legal open copy the server finds and checks (works signed out too).
  if (basis === 'abstract' && doi && CONFIG.apiUrl) {
    try {
      const r = await readOpen(doi, a?.title || w?.title || '');
      if (r.found && r.sameTitle && r.words > 800) { sections = [...sections.filter(s => /abstract/i.test(s.title)), ...r.sections]; basis = 'open-access copy'; meta.url = r.url; if (r.licence && !meta.licence) meta.licence = r.licence; }
    } catch { /* abstract only */ }
  }
  if (!sections.length) throw new Error('no abstract or open text is available for this paper');
  meta.design = designOf(`${(meta.pubTypes || []).join(' ')} ${a?.title || w?.title || ''} ${sections.slice(0, 3).map(s => s.paras.join(' ')).join(' ')}`.slice(0, 4000));
  return { kind: meta.preprint ? 'Preprint' : 'Paper', title: a?.title || w?.title, sections, figures, tables, meta, basis, by: meta.authors };
}

// Make a doc object from a reader result.
export function makeDoc(r, extra = {}) {
  const junk = t => !t || t.length < 4 || /^(data:|https?:|file:|microsoft word|untitled|document\d*$)/i.test(t) || /\.(docx?|pdf|txt)$/i.test(t);
  const first = (r.sections[0]?.paras[0] || '').slice(0, 110);
  const title = !junk(r.title) ? r.title : (extra.name && !/^pasted/i.test(extra.name) ? extra.name.replace(/\.[^.]+$/, '') : (splitSentences(first)[0] || 'Untitled source').slice(0, 110));
  return { id: uid(), on: true, kind: r.kind || 'Text', name: extra.name || title, title, sections: r.sections, figures: r.figures || [], tables: r.tables || [],
    pages: r.pages || 0, file: r.file || null, url: r.url || null, basis: r.basis || '', by: r.by || r.author || r.info?.author || '',
    meta: { ...(r.meta || {}), ...(r.info ? { doi: r.info.doi || null, journal: r.info.journal || '', date: r.info.date || '', site: r.info.site || '' } : {}), ...(extra.meta || {}) }, added: Date.now() };
}

// ---------- Related studies: what this paper builds on, what cites it, and close matches ----------
export async function discoverRelated(doc, { max = 12 } = {}) {
  let w = null;
  if (doc.meta?.oa) { try { w = await oaWork(doc.meta.oa); } catch {} }
  if (!w && doc.meta?.doi) { try { w = await oaWork(doc.meta.doi); } catch {} }
  const out = [], seen = new Set([w?.oa].filter(Boolean));
  const add = (list, rel) => { for (const x of list) { if (!x.abstract || x.abstract.length < 200 || seen.has(x.oa)) continue; seen.add(x.oa); out.push({ ...x, rel }); } };
  if (w) {
    if (w.refs.length) add(await oaWorksByIds(w.refs.slice(0, 40)), 'Cited by this source');
    add(await oaCiting(w.oa, 15), 'Cites this source');
    if (w.related.length) add(await oaWorksByIds(w.related.slice(0, 12)), 'Related (OpenAlex)');
  } else {
    const q = doc.title.replace(/[^\w\s-]/g, ' ').split(/\s+/).filter(t => t.length > 3).slice(0, 10).join(' ');
    if (q) add(await oaSearch(q, 15), 'Similar topic');
  }
  // most cited first within each relation, then interleave so every relation is represented
  const groups = {}; for (const x of out) (groups[x.rel] ||= []).push(x);
  Object.values(groups).forEach(g => g.sort((a, b) => b.citedBy - a.citedBy));
  const mixed = []; const keys = Object.keys(groups);
  for (let i = 0; mixed.length < max && keys.some(k => groups[k][i]); i++) for (const k of keys) if (groups[k][i] && mixed.length < max) mixed.push(groups[k][i]);
  return mixed;
}
export function relatedDoc(x) {
  return makeDoc({ kind: x.type === 'preprint' ? 'Preprint' : 'Related study', title: x.title, sections: [{ title: 'Abstract', paras: [x.abstract] }], by: x.authors.slice(0, 6).join(', '),
    meta: { doi: x.doi, oa: x.oa, pmcid: x.pmcid, journal: x.journal, year: x.year, citedBy: x.citedBy, retracted: x.retracted, inDoaj: x.inDoaj, isOa: x.isOa, licence: x.license || '',
      preprint: x.type === 'preprint', relation: x.rel, design: designOf(`${x.title} ${x.abstract}`), derivatives: /cc-by(?!.*nd)|cc0|public/i.test(x.license || '') } });
}

// ---------- Reliability: facts only, each with where it came from. No made-up overall score. ----------
const LADDER = ['Systematic review / meta-analysis', 'Randomised trial', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey', 'Case report / series', 'Qualitative', 'Review', 'Guideline / consensus', 'Protocol', 'Other / not stated'];
export function reliability(doc) {
  const m = doc.meta || {}; const text = doc.sections.map(s => s.paras.join(' ')).join(' ');
  const rows = [];
  const add = (label, value, tone = '', how = '') => rows.push({ label, value, tone, how });
  const isPaper = /paper|preprint|related/i.test(doc.kind);
  if (m.retracted) add('Retraction', 'This work is marked as RETRACTED', 'bad', 'OpenAlex / Europe PMC record');
  if (isPaper) {
    add('Type', m.preprint ? 'Preprint: not peer reviewed' : 'Journal article', m.preprint ? 'warn' : 'ok', 'Record type');
    if (m.design) add('Study design', m.design, /review \/ meta|Randomised/.test(m.design) ? 'ok' : '', 'Detected from the title and abstract wording');
    if (m.design) { const r = LADDER.indexOf(m.design); if (r >= 0 && r <= 6) add('Place in the usual evidence ladder', `${r + 1} of 7 (1 = systematic reviews, 7 = qualitative); the ladder ranks designs, not this study's quality`, '', 'Conventional hierarchy'); }
    if (m.journal) add('Published in', `${m.journal}${m.year ? ', ' + m.year : ''}${m.inDoaj ? ' · journal listed in DOAJ' : ''}`, '', 'Record');
    add('Times cited', `${(m.citedBy || 0).toLocaleString()} (OpenAlex / Europe PMC count)`, '', 'Citation databases');
    if (m.licence) add('Licence', m.licence, '', 'Record');
    if (doc.basis) add('What Evidara read', doc.basis === 'abstract' ? 'Abstract only (no open full text)' : `The ${doc.basis}`, doc.basis === 'abstract' ? 'warn' : 'ok', 'This notebook');
  } else {
    add('Type', doc.kind === 'Web page' ? `Web page${m.site ? ' · ' + m.site : ''}` : `Your ${doc.kind.toLowerCase()} file`, '', 'How it was added');
    if (doc.url) { try { const host = new URL(doc.url).hostname; add('Website', host + (/\.(gov|nhs\.uk|gov\.in|nic\.in|who\.int|europa\.eu|nih\.gov)$/.test(host) ? ' · government or public-health body' : /\.edu$|\.ac\.[a-z]{2}$/.test(host) ? ' · university' : ''), '', 'Address'); } catch {} }
    if (m.date) add('Date', m.date, '', 'Page metadata');
    if (doc.by) add('Author', doc.by, '', 'Document metadata');
    if (m.doi) add('DOI', m.doi, '', 'Page metadata');
  }
  const n = text.match(/\b(?:n\s*=\s*|N\s*=\s*)(\d[\d,]*)|\b(\d[\d,]{1,6})\s+(?:participants|patients|subjects|athletes|players|adults|children|people|individuals|women|men|volunteers)\b/);
  if (n) add('Sample size mentioned', `"${n[0]}"`, '', 'Quoted from the text');
  const lims = splitSentences(text).filter(t => /\blimitation/i.test(t)).length;
  if (isPaper || lims) add('Limitations stated by the authors', lims ? `${lims} sentence${lims === 1 ? '' : 's'}` : 'none found in the text read', lims ? 'ok' : 'warn', 'Counted in the text');
  if (m.funding !== undefined || m.coi !== undefined) add('Declarations', `${m.funding ? 'Funding stated' : 'No funding statement found'} · ${m.coi ? 'conflicts of interest stated' : 'no conflict statement found'}`, m.funding && m.coi ? 'ok' : 'warn', 'Full text');
  const refs = (text.match(/\b(doi\.org|10\.\d{4,9}\/|pubmed|et al\.)/gi) || []).length;
  if (!isPaper) add('References to research', refs ? `${refs} citation-like mentions` : 'none found', refs ? 'ok' : 'warn', 'Counted in the text');
  return rows;
}
