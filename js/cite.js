// Citation styles built from the Europe PMC record. Formats follow the published style rules for journal articles.

function authorsVancouver(a, max = 6) {
  const list = a.authors.length ? a.authors.map(x => x.last ? `${x.last} ${x.initials}`.trim() : x.name) : (a.authorString ? a.authorString.replace(/\.$/, '').split(', ') : []);
  if (!list.length) return '';
  return list.length > max ? list.slice(0, max).join(', ') + ', et al.' : list.join(', ') + '.';
}

function authorsAPA(a) {
  const list = a.authors.map(x => x.last ? `${x.last}, ${(x.initials || '').split('').map(c => c + '.').join(' ')}`.trim() : x.name);
  if (!list.length) return a.authorString || '';
  if (list.length === 1) return list[0];
  if (list.length <= 20) return list.slice(0, -1).join(', ') + ', & ' + list[list.length - 1];
  return list.slice(0, 19).join(', ') + ', ... ' + list[list.length - 1];
}

const vip = a => [a.volume, a.issue ? `(${a.issue})` : ''].join('') + (a.pages ? `:${a.pages}` : '');
// Title with exactly one closing mark: "Title." / "Does it work?" (never "Title.." or "work?.").
const ttl = a => { const t = String(a.title || '').trim().replace(/\.+$/, ''); return /[?!]$/.test(t) ? t : t + '.'; };
const bare = a => ttl(a).replace(/\.$/, '');

export function vancouver(a) {
  return `${authorsVancouver(a)} ${ttl(a)} ${a.journalAbbr || a.journal}. ${a.year}${a.volume ? ';' + vip(a) : ''}.` +
    (a.doi ? ` doi:${a.doi}` : '') + (a.pmid ? ` PMID: ${a.pmid}.` : '');
}

export function ama(a) {
  return `${authorsVancouver(a).replace(/\.$/, '')}. ${ttl(a)} ${a.journalAbbr || a.journal}. ${a.year}${a.volume ? ';' + vip(a) : ''}.` +
    (a.doi ? ` doi:${a.doi}` : '');
}

export function apa(a) {
  return `${authorsAPA(a)} (${a.year}). ${ttl(a)} ${a.journal}${a.volume ? `, ${a.volume}` : ''}${a.issue ? `(${a.issue})` : ''}${a.pages ? `, ${a.pages}` : ''}.` +
    (a.doi ? ` https://doi.org/${a.doi}` : '');
}

export function bibtex(a) {
  const key = ((a.authors[0]?.last || 'anon') + a.year).replace(/[^A-Za-z0-9]/g, '');
  const esc = s => String(s || '').replace(/[{}]/g, '');
  const f = [
    `  title = {${esc(a.title)}}`,
    `  author = {${a.authors.map(x => x.last ? `${esc(x.last)}, ${esc(x.initials)}` : esc(x.name)).join(' and ')}}`,
    `  journal = {${esc(a.journal)}}`, `  year = {${a.year}}`,
    a.volume && `  volume = {${a.volume}}`, a.issue && `  number = {${a.issue}}`, a.pages && `  pages = {${a.pages}}`,
    a.doi && `  doi = {${a.doi}}`, a.pmid && `  pmid = {${a.pmid}}`,
  ].filter(Boolean);
  return `@article{${key},\n${f.join(',\n')}\n}`;
}

// Harvard (Cite Them Right): Smith, J.A., Lee, K. and Wong, B. (2024) 'Title', Journal, 12(3), pp. 45-67. doi.
export function harvard(a) {
  const list = a.authors.map(x => x.last ? `${x.last}, ${(x.initials || '').split('').map(c => c + '.').join('')}` : x.name).filter(Boolean);
  const au = !list.length ? (a.authorString || '').replace(/\.$/, '') : list.length === 1 ? list[0] : list.length <= 3 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0] + ' et al.';
  return `${au} (${a.year}) '${bare(a)}', ${a.journal}${a.volume ? `, ${a.volume}` : ''}${a.issue ? `(${a.issue})` : ''}${a.pages ? `, pp. ${a.pages}` : ''}.` +
    (a.doi ? ` doi:${a.doi}.` : '');
}

// MLA 9: Smith, Jane A., et al. "Title." Journal, vol. 12, no. 3, 2024, pp. 45-67, https://doi.org/...
export function mla(a) {
  const nm = x => x.last ? (x.first ? `${x.last}, ${x.first}` : `${x.last}, ${x.initials || ''}`.replace(/,\s*$/, '')) : x.name;
  const fwd = x => x.last && x.first ? `${x.first} ${x.last}` : x.name;
  const n = a.authors.length;
  const au = !n ? (a.authorString || '').replace(/\.$/, '') : n === 1 ? nm(a.authors[0]) : n === 2 ? `${nm(a.authors[0])}, and ${fwd(a.authors[1])}` : `${nm(a.authors[0])}, et al`;
  const parts = [a.journal, a.volume && `vol. ${a.volume}`, a.issue && `no. ${a.issue}`, a.year, a.pages && `pp. ${a.pages}`, a.doi && `https://doi.org/${a.doi}`].filter(Boolean);
  return `${au ? au.replace(/\.$/, '') + '. ' : ''}"${ttl(a)}" ${parts.join(', ')}.`;
}

export const STYLES = { Vancouver: vancouver, AMA: ama, APA: apa, Harvard: harvard, MLA: mla, BibTeX: bibtex };

// Build a cite record from plain author names ("Jane A. Smith") for pages that do not have Europe PMC's structured authors.
export function recordFromNames({ title, journal, year, doi, authors = [], volume, issue, pages }) {
  return {
    title: title || '', journal: journal || '', journalAbbr: '', year: year || 'n.d.', doi: doi || '', volume: volume || '', issue: issue || '', pages: pages || '',
    authors: authors.filter(Boolean).map(name => {
      const p = String(name).trim().split(/\s+/); const last = p.length > 1 ? p.pop() : p[0];
      const first = p.join(' ');
      return { name, last, first, initials: p.map(w => w.replace(/[^A-Za-zÀ-ÿ]/g, '')[0] || '').join('').toUpperCase() };
    }),
  };
}
