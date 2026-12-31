// Topic class export and saved copies. Every format is made from one Markdown text, so a saved copy can be downloaded
// later in any format: PDF (the browser's print dialog, "Save as PDF"), Word (.docx, written here with no library),
// a self-contained web page, Markdown, plain text, or the raw data (JSON, current notes only).
import { h, toast, download } from './util.js';

export const FORMATS = [['pdf', 'PDF'], ['docx', 'Word (.docx)'], ['html', 'Web page (.html)'], ['md', 'Markdown (.md)'], ['txt', 'Plain text (.txt)'], ['json', 'Data (.json)']];

const plain = s => String(s || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1$2').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>').replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2">$2</a>');
const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

// Markdown -> simple blocks: {t:'h1'|'h2'|'h3'|'p'|'li'|'quote', text} and {t:'table', rows}.
export function mdToBlocks(md) {
  const out = []; const lines = String(md || '').replace(/\r/g, '').split('\n'); let para = [];
  const flush = () => { if (para.length) { out.push({ t: 'p', text: para.join(' ') }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*```/.test(l)) { flush(); const body = []; for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]); out.push({ t: 'quote', text: body.join('\n') }); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flush(); const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(cells(lines[i]));
      i--; const n = Math.max(...rows.map(r => r.length)); out.push({ t: 'table', rows: rows.map(r => [...r, ...Array(n - r.length).fill('')]) }); continue;
    }
    let m;
    if ((m = l.match(/^(#{1,6})\s+(.*)/))) { flush(); out.push({ t: m[1].length === 1 ? 'h1' : m[1].length === 2 ? 'h2' : 'h3', text: m[2] }); continue; }
    if ((m = l.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)/))) { flush(); out.push({ t: 'li', text: m[1], num: /^\s*\d/.test(l) ? l.trim().match(/^\d+/)[0] : '' }); continue; }
    if ((m = l.match(/^\s*>\s?(.*)/))) { flush(); out.push({ t: 'quote', text: m[1] }); continue; }
    if (!l.trim()) { flush(); continue; }
    para.push(l.trim());
  }
  flush(); return out;
}

export function mdToHtml(md, title) {
  const B = mdToBlocks(md); let html = '', list = null;
  for (const b of B) {
    const want = b.t === 'li' ? (b.num ? 'ol' : 'ul') : null;
    if (list && list !== want) { html += `</${list}>`; list = null; }
    if (want && !list) { html += `<${want}>`; list = want; }
    if (b.t === 'li') html += `<li>${inline(b.text)}</li>`;
    else if (b.t === 'table') html += `<table><thead><tr>${b.rows[0].map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.slice(1).map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    else if (b.t === 'quote') html += `<blockquote>${inline(b.text).replace(/\n/g, '<br>')}</blockquote>`;
    else html += `<${b.t}>${inline(b.text)}</${b.t}>`;
  }
  if (list) html += `</${list}>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
body{font:15px/1.6 Georgia,'Times New Roman',serif;color:#1d1a17;max-width:860px;margin:2.5rem auto;padding:0 1.2rem}
h1{font:700 1.9rem/1.2 system-ui,sans-serif;margin:0 0 .4rem}h2{font:700 1.3rem/1.3 system-ui,sans-serif;margin:2rem 0 .5rem;padding-top:.6rem;border-top:1px solid #ddd}h3{font:700 1.05rem system-ui,sans-serif;margin:1.2rem 0 .3rem}
table{border-collapse:collapse;width:100%;margin:.8rem 0;font:13px/1.45 system-ui,sans-serif}th,td{border:1px solid #c9c4bd;padding:.35rem .5rem;text-align:left;vertical-align:top}th{background:#f1ece4}
blockquote{margin:.8rem 0;padding:.5rem .9rem;border-left:3px solid #c08a4a;background:#faf6f0;white-space:normal}code{font-size:.9em}a{color:#8a4b12;word-break:break-word}
@media print{body{margin:0;max-width:none}h2{break-after:avoid}table,blockquote{break-inside:avoid}a{color:inherit}}
</style></head><body>${html}</body></html>`;
}

function docxBlocks(md) {
  return mdToBlocks(md).flatMap(b => b.t === 'table' ? [{ t: 'table', rows: b.rows.map(r => r.map(plain)), header: true, size: 16 }, { t: 'sp' }]
    : b.t === 'li' ? [{ t: 'li', text: (b.num ? b.num + '. ' : '') + plain(b.text) }] : b.t === 'quote' ? [{ t: 'quote', text: plain(b.text) }] : [{ t: b.t, text: plain(b.text) }]);
}

// PDF through the browser's own print engine (real, selectable text): a hidden frame holding the clean document.
function printPdf(md, title) {
  const f = document.createElement('iframe'); f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.srcdoc = mdToHtml(md, title); document.body.append(f);
  f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch { toast('Printing was blocked; download the web page and print it instead'); } setTimeout(() => f.remove(), 60000); };
  toast('In the print window, choose "Save as PDF"');
}

export async function exportAs(fmt, md, name, data) {
  const base = String(name || 'evidara-topic').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'evidara-topic';
  const title = (String(md).match(/^#\s+(.+)/m) || [])[1] || name;
  if (fmt === 'pdf') return printPdf(md, title);
  if (fmt === 'docx') { const { downloadDocx } = await import('./docx.js'); return downloadDocx(base + '.docx', docxBlocks(md), { page: 'A4' }); }
  if (fmt === 'html') return download(base + '.html', mdToHtml(md, title), 'text/html');
  if (fmt === 'txt') return download(base + '.txt', mdToBlocks(md).map(b => b.t === 'table' ? b.rows.map(r => r.map(plain).join(' | ')).join('\n') : b.t === 'h1' || b.t === 'h2' ? `\n${plain(b.text).toUpperCase()}\n` : b.t === 'li' ? `  • ${plain(b.text)}` : plain(b.text)).join('\n\n'), 'text/plain');
  if (fmt === 'json') return download(base + '.json', JSON.stringify(data ?? { markdown: md }, null, 1), 'application/json');
  return download(base + '.md', md, 'text/markdown');
}

// The card on a topic page: download now in any format, keep saved copies, update or delete them.
// opts: { setId, topic, md: () => string (current notes), data: () => object, sections: number, notesAt: ISO of the newest section }
export function exportCard(opts) {
  const { setId, topic } = opts;
  const fmt = h('select', { 'aria-label': 'Download format' }, ...FORMATS.map(([v, l]) => h('option', { value: v }, l)));
  try { fmt.value = localStorage.getItem('evd:topicFmt') || 'pdf'; } catch { /* default */ }
  fmt.onchange = () => { try { localStorage.setItem('evd:topicFmt', fmt.value); } catch { /* ignore */ } };
  const list = h('ul', { class: 'tl-saved' });
  const api = async (...a) => (await import('./backend.js')).api(...a);
  const when = s => new Date(s).toLocaleString();
  const draw = saved => {
    list.replaceChildren(...(saved || []).map(it => {
      const stamp = it.updatedAt || it.at; const old = opts.notesAt && opts.notesAt > stamp;
      const dl = h('button', { class: 'linkbtn', type: 'button', onclick: async () => { dl.disabled = true; try { const r = await api(`/records/sets/${setId}/saved/${it.id}`); await exportAs(fmt.value === 'json' ? 'md' : fmt.value, r.md, `${topic} saved ${stamp.slice(0, 10)}`); } catch (e) { toast(e.message); } dl.disabled = false; } }, 'Download');
      const up = h('button', { class: 'linkbtn', type: 'button', onclick: async () => { up.disabled = true; try { draw((await api(`/records/sets/${setId}/saved/${it.id}`, { method: 'PUT', body: { md: opts.md(), sections: opts.sections } })).saved); toast('Saved copy updated to the current notes'); } catch (e) { toast(e.message); up.disabled = false; } } }, 'Update to current notes');
      const del = h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm('Delete this saved copy? The topic and its notes stay.')) return; try { draw((await api(`/records/sets/${setId}/saved/${it.id}`, { method: 'DELETE' })).saved); toast('Saved copy deleted'); } catch (e) { toast(e.message); } } }, 'Delete');
      return h('li', {}, h('span', {}, h('b', {}, it.label || 'Saved copy'), ` · ${it.sections || 0} sections · ${it.updatedAt ? 'updated' : 'saved'} ${when(stamp)} · ${Math.max(1, Math.round((it.bytes || 0) / 1024))} KB`),
        old ? h('span', { class: 'tl-badge rel-lowmod' }, 'Notes changed since') : null, h('span', { class: 'tl-saved-acts' }, dl, ' · ', up, ' · ', del));
    }));
    if (!(saved || []).length) list.append(h('li', { class: 'meta' }, 'No saved copies yet. A saved copy keeps the notes as they are now, even if you rewrite or rescan the topic later.'));
  };
  const save = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
    save.disabled = true;
    try { draw((await api(`/records/sets/${setId}/saved`, { method: 'POST', body: { md: opts.md(), label: `${topic} · ${new Date().toLocaleDateString()}`, sections: opts.sections } })).saved); toast('Saved. Download it any time, in any format'); }
    catch (e) { toast(e.message); } save.disabled = false; } }, 'Save a copy');
  const go = h('button', { class: 'btn small', type: 'button', onclick: async () => { go.disabled = true; try { await exportAs(fmt.value, opts.md(), `${topic} evidara class`, opts.data()); } catch (e) { toast(e.message); } go.disabled = false; } }, 'Download');
  api(`/records/sets/${setId}/saved`).then(r => draw(r.saved)).catch(() => draw([]));
  return h('details', { class: 'tl-export' }, h('summary', {}, 'Download, save and update'),
    h('div', { class: 'row' }, h('label', { class: 'meta' }, 'Format '), fmt, go, save),
    h('p', { class: 'meta' }, 'PDF opens your browser\u2019s print window: choose "Save as PDF". Word, web page, Markdown and text download straight away; Data is the raw notes and charts data.'),
    h('h4', {}, 'Saved copies'), list);
}
