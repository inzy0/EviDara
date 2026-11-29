// Reader formatting: readable references, clickable "Table 2" / "Fig. 1", and proper HTML tables from JATS.
import { h } from './util.js';
import { enlarge } from './art.js';

// "[4,5,6,7,18,19,...,85]" -> "[4–7, 18–85]"; also handles ranges written "4-7" / "4–7".
export function compressRefs(s) {
  return String(s || '').replace(/\[(\s*\d+(?:\s*[,–-]\s*\d+)+\s*)\]/g, (m, inner) => {
    const nums = [];
    for (const part of inner.split(',')) { const [a, b] = part.split(/[–-]/).map(x => parseInt(x, 10)); if (!isNaN(a) && !isNaN(b) && b >= a && b - a < 500) for (let i = a; i <= b; i++) nums.push(i); else if (!isNaN(a)) nums.push(a); }
    const u = [...new Set(nums)].sort((x, y) => x - y); const out = [];
    for (let i = 0; i < u.length;) { let j = i; while (j + 1 < u.length && u[j + 1] === u[j] + 1) j++; out.push(j - i >= 2 ? `${u[i]}–${u[j]}` : j > i ? `${u[i]}, ${u[j]}` : `${u[i]}`); i = j + 1; }
    return `[${out.join(', ')}]`;
  });
}

const anchorOf = (kind, n) => `${kind === 'Table' ? 'tbl' : 'fig'}-${n}`;
// A paragraph with reference chips and links to tables/figures in the same document.
export function richPara(text, scope) {
  const t = compressRefs(text);
  const p = h('p', {});
  const re = /(\[(?:\d+(?:[–-]\d+)?)(?:,\s*\d+(?:[–-]\d+)?)*\])|\b(Tables?|Fig(?:ure)?s?\.?)\s+(S?\d+)([a-z])?\b/g;
  let last = 0, m;
  while ((m = re.exec(t))) {
    if (m.index > last) p.append(t.slice(last, m.index));
    if (m[1]) p.append(h('span', { class: 'refchip', title: 'References in the paper' }, m[1]));
    else {
      const kind = /^Tab/.test(m[2]) ? 'Table' : 'Figure';
      const id = anchorOf(kind, m[3]);
      p.append(h('a', { class: 'xref', href: '#', onclick: e => { e.preventDefault(); const el = (scope || document).querySelector('#' + id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } } }, m[0]));
    }
    last = m.index + m[0].length;
  }
  if (last < t.length) p.append(t.slice(last));
  return p;
}

const numeric = s => /^[-−–+]?\s*[<>≤≥]?\s*\d[\d.,]*\s*(%|\(|±|\[|$)/.test(String(s).trim());
// A JATS table as a real table: caption, header rows, merged cells, numbers aligned, footnote.
export function tableEl(t, imgFn) {
  const n = (t.label.match(/(S?\d+)/) || [])[1] || '';
  const fig = h('figure', { class: 'rtable', id: n ? anchorOf('Table', n) : undefined });
  const expand = h('button', { class: 'texpand', type: 'button', title: 'Open this table full screen', onclick: () => { const c = fig.cloneNode(true); c.querySelector('.texpand')?.remove(); c.removeAttribute('id'); enlarge(c, t.label || 'Table'); } }, '⤢ Expand');
  fig.append(h('figcaption', {}, h('b', {}, t.label || 'Table'), t.caption ? ' ' + t.caption : '', (t.rows.length || t.head.length) ? expand : null));
  if (!t.rows.length && !t.head.length) {
    if (t.href && imgFn) fig.append(imgFn(t)); else fig.append(h('p', { class: 'meta' }, 'This table is published as an image or file; open the full article to view it.'));
  } else {
    const cellEl = (c, tag) => h(tag, { colspan: c.cs > 1 ? c.cs : undefined, rowspan: c.rs > 1 ? c.rs : undefined, class: tag === 'td' && numeric(c.t) ? 'num' : undefined }, compressRefs(c.t));
    const thead = t.head.length ? h('thead', {}, ...t.head.map(r => h('tr', {}, ...r.map(c => cellEl(c, 'th'))))) : null;
    const tbody = h('tbody', {}, ...t.rows.map(r => h('tr', { class: r.length === 1 && r[0].cs > 1 ? 'group' : undefined }, ...r.map(c => cellEl(c, c.h ? 'th' : 'td')))));
    fig.append(h('div', { class: 'tablewrap' }, h('table', {}, thead, tbody)));
  }
  if (t.foot) fig.append(h('p', { class: 'tfoot' }, compressRefs(t.foot)));
  return fig;
}
