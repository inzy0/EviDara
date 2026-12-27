// Minimal .docx writer with no library: a ZIP (store method) wrapping a WordprocessingML document built from simple
// blocks ({t:'h1'|'h2'|'h3'|'p'|'li'|'sp'|'small'|'quote'|'line'|'pb', text} and {t:'table'}). Used by the Research Validator
// (Word report) and the Journal club page (handout + evidence table).
const CRCT = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRCT[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
const enc = s => new TextEncoder().encode(s);
const u16 = n => [n & 255, (n >> 8) & 255];
const u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

function zipStore(files) {
  const parts = []; const central = []; let offset = 0;
  for (const f of files) {
    const name = enc(f.name), data = f.data, crc = crc32(data);
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    parts.push(lh, name, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += lh.length + name.length + data.length;
  }
  const centralStart = offset; let centralSize = 0; for (const c of central) centralSize += c.length;
  const eocd = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(centralSize), ...u32(centralStart), ...u16(0)]);
  return new Blob([...parts, ...central, eocd], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function para(text, { bold, size, style } = {}) {
  const rpr = bold || size ? `<w:rPr>${bold ? '<w:b/>' : ''}${size ? `<w:sz w:val="${size}"/>` : ''}</w:rPr>` : '';
  const ppr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${ppr}<w:r>${rpr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
}

// Text with line breaks kept (each \n becomes a Word line break inside the same paragraph).
function runs(text, rpr) {
  return String(text ?? '').split('\n').map((line, i) => `<w:r>${rpr}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`).join('');
}
// {t:'table', cols:[relative widths], rows:[[cell text…]…], header:true, size:16} — a bordered, fixed-layout table whose
// first row repeats on every page; cell text keeps its line breaks.
function table(b, textWidth) {
  const cols = b.cols || b.rows[0].map(() => 1); const sum = cols.reduce((x, y) => x + y, 0);
  const w = cols.map(c => Math.round(textWidth * c / sum)); const sz = b.size || 16;
  const bd = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(k => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('');
  const row = (cells, head) => `<w:tr>${head ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : ''}${cells.map((c, i) => `<w:tc><w:tcPr><w:tcW w:w="${w[i]}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="EDE9F7"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr>${runs(c, `<w:rPr>${head ? '<w:b/>' : ''}<w:sz w:val="${sz}"/></w:rPr>`)}</w:p></w:tc>`).join('')}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${textWidth}" w:type="dxa"/><w:tblBorders>${bd}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map(x => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>${b.rows.map((r, i) => row(r, b.header && i === 0)).join('')}</w:tbl><w:p/>`;
}

// opts.landscape / opts.page ('A4') switch on an explicit page size with 2 cm margins (needed for tables); without
// options the document keeps Word's default section, as the Validator report always has.
export function buildDocx(blocks, opts = {}) {
  const sized = opts.landscape || opts.page;
  const [pw, ph] = opts.landscape ? [16838, 11906] : [11906, 16838]; const M = 1134; const textWidth = (sized ? pw : 11906) - 2 * M;
  const sect = sized ? `<w:sectPr><w:pgSz w:w="${pw}" w:h="${ph}"${opts.landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${M}" w:right="${M}" w:bottom="${M}" w:left="${M}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>` : '<w:sectPr/>';
  const body = blocks.map(b => b.t === 'h1' ? para(b.text, { bold: true, size: 36 }) : b.t === 'h2' ? para(b.text, { bold: true, size: 28 }) : b.t === 'h3' ? para(b.text, { bold: true, size: 23 })
    : b.t === 'li' ? para('• ' + b.text) : b.t === 'sp' ? '<w:p/>' : b.t === 'table' ? table(b, textWidth)
    : b.t === 'small' ? `<w:p>${runs(b.text, '<w:rPr><w:i/><w:color w:val="666666"/><w:sz w:val="17"/></w:rPr>')}</w:p>`
    : b.t === 'quote' ? `<w:p><w:pPr><w:ind w:left="360"/></w:pPr>${b.label ? runs(b.label + ': ', '<w:rPr><w:b/></w:rPr>') : ''}${runs(b.text, '')}</w:p>`
    : b.t === 'line' ? `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="BFBFBF"/></w:pBdr></w:pPr></w:p>`
    : b.t === 'pb' ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
    : para(b.text, b.bold ? { bold: true } : {})).join('');
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}${sect}</w:body></w:document>`;
  const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipStore([{ name: '[Content_Types].xml', data: enc(ct) }, { name: '_rels/.rels', data: enc(rels) }, { name: 'word/document.xml', data: enc(docXml) }]);
}

export function downloadDocx(name, blocks, opts) {
  const url = URL.createObjectURL(buildDocx(blocks, opts));
  const a = document.createElement('a'); a.href = url; a.download = name.endsWith('.docx') ? name : name + '.docx';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
