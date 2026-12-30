// My Library: check saved papers for retractions, expressions of concern and corrections (Europe PMC record and its
// linked notices, which carry PubMed's and Retraction Watch-fed flags), and export the library as RIS for Zotero,
// EndNote or Mendeley. Each check stores its result on the saved item, so flags show without checking again.
import * as Lib from './library.js';

const isPaperKey = s => /^(PMC\d+|MED:\d+|PPR:PPR\d+|\d{5,9}|10\.\d{4,9}\/\S+)$/i.test(String(s || '').trim());
export const checkable = () => Lib.readings().filter(r => isPaperKey(r.source));

// Flags from one normalised Europe PMC record.
export function flagsOf(a) {
  const pt = (a.pubTypes || []).map(x => String(x).toLowerCase());
  const ct = (a.corrections || []).map(c => String(c.type || '').toLowerCase());
  const ref = (a.corrections || []).filter(c => /retraction|concern/i.test(c.type || '')).map(c => `${c.type}: ${c.reference || c.id || ''}`.trim()).slice(0, 3);
  return {
    retracted: pt.includes('retracted publication') || ct.some(x => /retraction in/.test(x)),
    concern: ct.some(x => /expression of concern/.test(x)),
    corrected: ct.some(x => /erratum in|correction in|corrected and republished/.test(x)),
    ref,
  };
}

// Looks every saved paper up (4 at a time) and stores { check, meta } on it. onProgress(done, total).
export async function checkLibrary(onProgress = () => {}) {
  const { getArticle } = await import('./api.js');
  const list = checkable(); let done = 0, failed = 0;
  const q = [...list];
  const one = async r => {
    try {
      const a = await getArticle(/^\d+$/.test(r.source) ? 'MED:' + r.source : r.source);
      if (a) Lib.update(r.id, {
        check: { at: new Date().toISOString(), ...flagsOf(a) },
        meta: { au: String(a.authorString || '').slice(0, 400), year: a.year || '', journal: a.journal || '', doi: a.doi || '', pmid: a.pmid || '', pmcid: a.pmcid || '' },
      });
      else failed++;
    } catch { failed++; }
    onProgress(++done, list.length);
  };
  await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => { while (q.length) await one(q.shift()); }));
  const now = Lib.readings();
  return { total: list.length, failed, retracted: now.filter(r => r.check?.retracted), concern: now.filter(r => r.check?.concern && !r.check?.retracted), corrected: now.filter(r => r.check?.corrected && !r.check?.retracted) };
}

// RIS for every saved paper; items without looked-up details still carry their title and identifier.
export function libraryRIS(reads = Lib.readings()) {
  const L = [];
  for (const r of reads) {
    const m = r.meta || {}, src = String(r.source || '');
    if (src.startsWith('#')) continue;
    L.push('TY  - JOUR', `TI  - ${String(r.title || src).replace(/\s+/g, ' ')}`);
    for (const a of String(m.au || '').split(/,\s*/).filter(Boolean).slice(0, 30)) L.push(`AU  - ${a.replace(/\.$/, '')}`);
    const doi = m.doi || (/^10\./.test(src) ? src : ''), pmid = m.pmid || ((src.match(/^MED:(\d+)$/) || [])[1] || '');
    if (m.year) L.push(`PY  - ${m.year}`); if (m.journal) L.push(`JO  - ${m.journal}`); if (doi) L.push(`DO  - ${doi}`);
    if (pmid) L.push(`AN  - ${pmid}`, `UR  - https://pubmed.ncbi.nlm.nih.gov/${pmid}/`); else if (doi) L.push(`UR  - https://doi.org/${doi}`);
    if (r.folder) L.push(`KW  - ${r.folder}`); if (r.design) L.push(`KW  - ${r.design}`);
    const fl = r.check ? [r.check.retracted && 'RETRACTED', r.check.concern && 'expression of concern', r.check.corrected && 'corrected'].filter(Boolean) : [];
    L.push(`N1  - Saved in Evidara${fl.length ? '; ' + fl.join(', ') + ' (checked ' + r.check.at.slice(0, 10) + ')' : ''}`, 'ER  - ', '');
  }
  return L.join('\r\n');
}
