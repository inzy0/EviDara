// Data proofing for validation calls, all on the participant's own device (files are never uploaded):
// reading a CSV/TSV export, a reproducible random sample of rows for source-data verification, and a
// comparison of two versions of a dataset. Only counts, row numbers and fingerprints go into the record.

export const sha256hex = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');

// RFC 4180-style parser: quoted fields, doubled quotes, newlines inside quotes; comma, tab or semicolon.
export function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const line1 = text.slice(0, 20000).split(/\r?\n/)[0] || '';
  const d = [',', '\t', ';'].map(c => [c, line1.split(c).length]).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0, n = text.length; i < n; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"' && f === '') q = true;
    else if (c === d) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  while (rows.length && rows[rows.length - 1].every(x => x === '')) rows.pop();
  return { delimiter: d, rows };
}

export async function readTable(file) {
  if (!/\.(csv|tsv|txt)$/i.test(file.name) && !/^text\//.test(file.type)) throw new Error('Use a CSV or TSV export of the data (in Excel: File > Save a copy > CSV).');
  if (file.size > 150 * 1048576) throw new Error('Files over 150 MB are too large to read in the browser');
  const buf = await file.arrayBuffer();
  const sha256 = await sha256hex(buf);
  const { rows, delimiter } = parseCSV(new TextDecoder().decode(buf));
  if (rows.length < 2) throw new Error('The file needs a header row and at least one data row');
  const header = rows[0].map((x, i) => x.trim() || `column ${i + 1}`);
  return { name: file.name.slice(0, 200), size: file.size, sha256, delimiter, header, rows: rows.slice(1) };
}

// Seeded generator: the seed is the SHA-256 of "<meeting>|<file fingerprint>|<draw number>", so anyone with the
// same file can repeat the draw and get the same rows.
function mulberry32(a) { return () => { a |= 0; a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export async function sampleRows(total, n, seedText) {
  const h = await sha256hex(new TextEncoder().encode(seedText));
  const rand = mulberry32(parseInt(h.slice(0, 8), 16));
  n = Math.max(1, Math.min(total, n));
  const swap = new Map(), out = [];   // partial Fisher-Yates without an array of every index
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rand() * (total - i));
    const vi = swap.has(i) ? swap.get(i) : i, vj = swap.has(j) ? swap.get(j) : j;
    swap.set(j, vi); out.push(vj);
  }
  return { seedHash: h, picked: out.map(x => x + 1).sort((a, b) => a - b) };   // 1-based data row numbers
}

// Compare two versions. With a key column, rows are matched by key; otherwise by position.
export function diffTables(A, B, key) {
  const norm = v => String(v ?? '').trim();
  const common = A.header.filter(c => B.header.includes(c));
  const colsRemoved = A.header.filter(c => !B.header.includes(c)), colsAdded = B.header.filter(c => !A.header.includes(c));
  const ia = Object.fromEntries(A.header.map((c, i) => [c, i])), ib = Object.fromEntries(B.header.map((c, i) => [c, i]));
  const colChanges = Object.fromEntries(common.map(c => [c, 0]));
  const examples = [];
  let changed = 0, same = 0, onlyA = 0, onlyB = 0, dupA = 0, dupB = 0;
  const cmp = (ra, rb, label) => {
    let diff = false;
    for (const c of common) {
      const x = norm(ra[ia[c]]), y = norm(rb[ib[c]]);
      if (x !== y) { diff = true; colChanges[c]++; if (examples.length < 40) examples.push({ row: label, col: c, a: x, b: y }); }
    }
    if (diff) changed++; else same++;
  };
  const onlyAEx = [], onlyBEx = [];
  if (key && key in ia && key in ib) {
    const mapB = new Map();
    for (const r of B.rows) { const k = norm(r[ib[key]]); if (mapB.has(k)) dupB++; else mapB.set(k, r); }
    const seenA = new Set();
    for (const r of A.rows) {
      const k = norm(r[ia[key]]); if (seenA.has(k)) { dupA++; continue; } seenA.add(k);
      const rb = mapB.get(k); if (!rb) { onlyA++; if (onlyAEx.length < 15) onlyAEx.push(k); continue; }
      cmp(r, rb, `${key} = ${k}`);
    }
    for (const k of mapB.keys()) if (!seenA.has(k)) { onlyB++; if (onlyBEx.length < 15) onlyBEx.push(k); }
  } else {
    key = '';
    const n = Math.min(A.rows.length, B.rows.length);
    for (let i = 0; i < n; i++) cmp(A.rows[i], B.rows[i], `row ${i + 1}`);
    onlyA = Math.max(0, A.rows.length - n); onlyB = Math.max(0, B.rows.length - n);
  }
  return { key, rowsA: A.rows.length, rowsB: B.rows.length, same, changed, onlyA, onlyB, dupA, dupB, colsAdded, colsRemoved, colChanges, examples, onlyAEx, onlyBEx, identical: A.sha256 === B.sha256 };
}

// Columns whose values are all present and unique in both files: good keys to match rows by.
export function keyCandidates(A, B) {
  const ok = c => [A, B].every(T => { const i = T.header.indexOf(c); if (i < 0) return false; const s = new Set(); for (const r of T.rows) { const v = String(r[i] ?? '').trim(); if (!v || s.has(v)) return false; s.add(v); } return true; });
  return A.header.filter(c => B.header.includes(c)).filter(ok).slice(0, 12);
}
