// Reference-list checker: paste references in any style (or upload a manuscript) and each one is looked up in
// Crossref, OpenAlex and Europe PMC. Flags DOIs that do not exist, DOIs that belong to a different paper, titles no
// index knows, wrong years or first authors, retracted papers, preprints and duplicates. All lookups are free APIs;
// only the reference strings are sent, never the manuscript.
import { h, store, toast, copyText, download, csvSafe } from './util.js';
import { oaUrl, epmcUrl } from './api.js';

const view = document.getElementById('view');
const MAX = 200;
const CR = 'https://api.crossref.org';
const OA = 'https://api.openalex.org';
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';

// ---------- parsing ----------
const norm = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set('the and for with from into over under among between versus after before during their this that than are was were its our not but use using based study trial'.split(' '));
const words = s => norm(s).split(' ').filter(w => w.length > 2 && !STOP.has(w));
const stripRetracted = t => String(t || '').replace(/^\s*(retracted|withdrawn)\s*[:.\-–]\s*/i, '');

export function cleanDoi(d) {
  let x = String(d || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  x = x.replace(/[.,;:\]}>"']+$/, '');
  while (x.endsWith(')') && (x.match(/\(/g) || []).length < (x.match(/\)/g) || []).length) x = x.slice(0, -1).replace(/[.,;:]+$/, '');
  return x.toLowerCase();
}
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;

function bibField(entry, name) {
  const m = entry.match(new RegExp('\\b' + name + '\\s*=\\s*(?:\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\d+))', 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim() : '';
}
function fromBib(text) {
  return text.split(/(?=@\w+\s*\{)/).filter(e => /^@\w+\s*\{/.test(e.trim()) && !/^@(string|comment|preamble)/i.test(e.trim())).map(e => {
    const au = bibField(e, 'author').split(/\s+and\s+/i).map(a => a.includes(',') ? a.split(',')[0].trim() : a.trim().split(' ').pop()).filter(Boolean);
    const doi = bibField(e, 'doi');
    return `${au.slice(0, 6).join(', ')}${au.length > 6 ? ', et al' : ''}. ${bibField(e, 'title')}. ${bibField(e, 'journal') || bibField(e, 'booktitle') || bibField(e, 'publisher')}. ${bibField(e, 'year')}.${doi ? ' doi:' + doi : ''}`;
  });
}
function fromRis(text) {
  return text.split(/^ER\s+-.*$/m).map(b => {
    const f = tag => [...b.matchAll(new RegExp('^' + tag + '\\s+-\\s*(.*)$', 'gm'))].map(m => m[1].trim());
    const au = [...f('AU'), ...f('A1')].map(a => a.split(',')[0]);
    const ti = [...f('TI'), ...f('T1')][0] || '';
    if (!ti) return '';
    const doi = f('DO')[0] || '';
    return `${au.slice(0, 6).join(', ')}${au.length > 6 ? ', et al' : ''}. ${ti}. ${[...f('JO'), ...f('JF'), ...f('T2')][0] || ''}. ${([...f('PY'), ...f('Y1')][0] || '').slice(0, 4)}.${doi ? ' doi:' + doi : ''}`;
  }).filter(Boolean);
}

export function splitRefs(text) {
  text = String(text || '').replace(/\r/g, '').replace(/\u00a0/g, ' ');
  if (/@\w+\s*\{/.test(text)) return fromBib(text);
  if (/^TY\s+-/m.test(text)) return fromRis(text);
  const lines = text.split('\n');
  const start = /^\s*(\[\d{1,3}\]|\d{1,3}[.)]\s|\(\d{1,3}\)\s)/;
  let refs = [];
  if (lines.filter(l => start.test(l)).length >= 2) {
    let cur = '';
    for (const l of lines) { if (start.test(l)) { if (cur.trim()) refs.push(cur); cur = l; } else cur += ' ' + l; }
    if (cur.trim()) refs.push(cur);
  } else if (/\n\s*\n/.test(text.trim())) refs = text.split(/\n\s*\n/);
  else {
    // one per line; a wrapped line (starts lower-case or with a digit, or follows a line with no closing punctuation) joins the one before
    for (const l of lines.map(x => x.trim()).filter(Boolean)) {
      const prev = refs[refs.length - 1];
      if (prev && (/^[a-z0-9(]/.test(l) || !/[.)\]\d]$/.test(prev))) refs[refs.length - 1] = prev + ' ' + l; else refs.push(l);
    }
  }
  return refs.map(r => r.replace(start, '').replace(/\s+/g, ' ').trim()).filter(r => r.length >= 20 && !/^(references|bibliography|works cited)\s*:?$/i.test(r));
}

export function parseRef(raw, i) {
  const dm = raw.match(DOI_RE);
  const pm = raw.match(/\bPMID:?\s*(\d{5,9})\b/i);
  const years = [...raw.matchAll(/\b(1[89]\d\d|20\d\d)\b/g)].map(m => +m[1]);
  const first = (raw.match(/^[\s"“]*([\p{L}'’-]{2,})/u) || [])[1] || '';
  const grey = /\b(report|guideline|guidance|fact ?sheet|white paper|policy|strategy|manual|handbook|press|geneva|ministry|government|who\b|world health organization|isbn|accessed|available (from|at)|retrieved)\b/i.test(raw) || /https?:\/\/(?!(dx\.)?doi\.org)/i.test(raw)
    || /\b(\d+(st|nd|rd|th) ed\b|edition|eds?\.|publishers?|university press|press;)/i.test(raw) || /[A-Z][a-z]+( \([A-Z]{2}\))?: [^.;]{3,60}; (1[89]|20)\d\d/.test(raw);
  return { i, raw, doi: dm ? cleanDoi(dm[1]) : '', pmid: pm ? pm[1] : '', years, first, grey };
}

// title containment: share of the record's title words that appear in the reference text
export function titleMatch(recordTitle, refText) {
  const t = words(stripRetracted(recordTitle)); if (!t.length) return 0;
  const bag = new Set(words(refText));
  return t.filter(w => bag.has(w)).length / t.length;
}

// ---------- lookups ----------
async function getJSON(url, tries = 2) {
  for (let k = 0; k < tries; k++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(14000) });
      if (r.status === 404) return { __404: true };
      if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 1200 * (k + 1))); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (k === tries - 1) throw e; await new Promise(s => setTimeout(s, 800)); }
  }
  return null;
}
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const x = items[i++]; await fn(x); } })); }

const fromOA = w => ({
  doi: cleanDoi(w.doi), title: w.display_name || '', year: w.publication_year || null, retracted: !!w.is_retracted, type: w.type || '',
  authors: (w.authorships || []).map(a => a.author?.display_name || '').filter(Boolean),
  journal: w.primary_location?.source?.display_name || '', vol: w.biblio?.volume || '', issue: w.biblio?.issue || '',
  pages: [w.biblio?.first_page, w.biblio?.last_page].filter(Boolean).join('-'), src: 'OpenAlex',
});
const fromCR = w => ({
  doi: cleanDoi(w.DOI), title: (w.title || [])[0] || '', year: w.issued?.['date-parts']?.[0]?.[0] || null, retracted: /^\s*retracted/i.test((w.title || [])[0] || ''),
  type: w.type || '', authors: (w.author || []).map(a => [a.given, a.family].filter(Boolean).join(' ') || a.name || '').filter(Boolean),
  journal: (w['container-title'] || [])[0] || '', vol: w.volume || '', issue: w.issue || '', pages: w.page || '', src: 'Crossref',
});
const OA_SEL = 'doi,display_name,publication_year,is_retracted,type,authorships,primary_location,biblio';

async function openAlexByDoi(dois) {
  const out = new Map();
  for (let k = 0; k < dois.length; k += 40) {
    const chunk = dois.slice(k, k + 40).filter(d => !/[|,]/.test(d));
    if (!chunk.length) continue;
    const url = `${OA}/works?filter=doi:${chunk.map(encodeURIComponent).join('|')}&select=${OA_SEL}&per_page=50`;
    // through the Evidara relay (keyed, cached); straight to OpenAlex if the relay cannot be reached
    let j = await getJSON(oaUrl(url), 1).catch(() => null);
    if (!j?.results && oaUrl(url) !== url) j = await getJSON(url).catch(() => null);
    for (const w of j?.results || []) out.set(cleanDoi(w.doi), fromOA(w));
  }
  return out;
}
async function crossrefDoi(doi) {
  const j = await getJSON(`${CR}/works/${encodeURIComponent(doi)}`).catch(() => null);
  if (j?.__404) return { missing: true };
  return j?.message ? fromCR(j.message) : null;
}
async function dataciteDoi(doi) {
  const j = await getJSON(`https://api.datacite.org/dois/${encodeURIComponent(doi)}`, 1).catch(() => null);
  const a = j?.data?.attributes; if (!a) return null;
  return { doi, title: a.titles?.[0]?.title || '', year: a.publicationYear || null, retracted: false, type: a.types?.resourceTypeGeneral || '', authors: (a.creators || []).map(c => c.name || ''), journal: a.publisher || '', vol: '', issue: '', pages: '', src: 'DataCite' };
}
// throws when Crossref does not answer, so a failed lookup is never reported as "not found"
async function crossrefSearch(raw) {
  const j = await getJSON(`${CR}/works?query.bibliographic=${encodeURIComponent(raw.slice(0, 320))}&rows=3&select=DOI,title,author,issued,container-title,type,volume,issue,page`, 3);
  if (!j?.message) throw new Error('Crossref did not answer');
  return (j.message.items || []).map(fromCR);
}
// second opinion: OpenAlex full-text search over titles
async function openAlexSearch(raw) {
  const q = raw.replace(DOI_RE, '').replace(/https?:\S+/g, '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 250);
  const url = `${OA}/works?search=${encodeURIComponent(q)}&per_page=5&select=${OA_SEL}`;
  let j = await getJSON(oaUrl(url), 1).catch(() => null);
  if (!j?.results && oaUrl(url) !== url) j = await getJSON(url).catch(() => null);
  if (!j?.results) throw new Error('OpenAlex did not answer');
  return j.results.map(fromOA);
}
async function epmcByPmid(pmids) {
  const out = new Map();
  for (let k = 0; k < pmids.length; k += 50) {
    const q = `EXT_ID:(${pmids.slice(k, k + 50).join(' OR ')}) AND SRC:MED`;
    const j = await getJSON(epmcUrl(`${EPMC}/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=100`)).catch(() => null);
    for (const r of j?.resultList?.result || []) out.set(String(r.pmid), {
      doi: cleanDoi(r.doi || ''), title: r.title || '', year: +r.pubYear || null, retracted: /retracted publication/i.test(JSON.stringify(r.pubTypeList || '')),
      type: '', authors: (r.authorList?.author || []).map(a => a.fullName || [a.firstName, a.lastName].filter(Boolean).join(' ')), journal: r.journalInfo?.journal?.title || r.journalTitle || '',
      vol: r.journalInfo?.volume || '', issue: r.journalInfo?.issue || '', pages: r.pageInfo || '', src: 'Europe PMC' });
  }
  return out;
}

// ---------- judging ----------
const surname = full => { const p = String(full || '').trim().split(/\s+/); return norm(p[p.length - 1] || ''); };
function judge(ref, rec) {
  const notes = [];
  const tm = titleMatch(rec.title, ref.raw);
  if (rec.retracted) notes.push(['bad', 'This paper has been retracted']);
  if (tm < 0.55) notes.push(['bad', `The record's title barely matches the reference (${Math.round(tm * 100)}% of its words)`]);
  else if (tm < 0.8) notes.push(['warn', `Title only partly matches (${Math.round(tm * 100)}% of the record's title words)`]);
  if (rec.year && ref.years.length) {
    if (ref.years.includes(rec.year)) { /* ok */ } else if (ref.years.some(y => Math.abs(y - rec.year) === 1)) notes.push(['info', `Year differs by one (record ${rec.year}; online vs print year is common)`]);
    else notes.push(['warn', `Year does not match (record says ${rec.year})`]);
  }
  if (rec.authors.length && ref.first) {
    const fams = rec.authors.slice(0, 50).map(surname);
    const head = norm(ref.raw.slice(0, 160));
    if (!fams.includes(norm(ref.first)) && !head.split(' ').includes(fams[0])) notes.push(['warn', `First author does not match (record: ${rec.authors[0]})`]);
  }
  if (/preprint|posted-content/i.test(rec.type)) notes.push(['info', 'Preprint: check whether a peer-reviewed version exists']);
  return { tm, notes };
}
const STATUS = {
  retracted: ['bad', 'Retracted'], fakedoi: ['bad', 'DOI does not exist'], wrongdoi: ['bad', 'DOI is another paper'], fakeid: ['bad', 'PMID not found'],
  notfound: ['warn', 'Not found in any index'], check: ['warn', 'Check details'], grey: ['muted', 'Book / report / web'], ok: ['ok', 'Verified'], error: ['muted', 'Lookup failed'],
};

export async function checkRefs(list, onProgress) {
  const refs = list.slice(0, MAX).map(parseRef);
  let done = 0; const tick = () => onProgress?.(++done, refs.length);
  // 1. PMIDs without a DOI → Europe PMC
  const pmidRefs = refs.filter(r => r.pmid);
  const byPmid = pmidRefs.length ? await epmcByPmid(pmidRefs.map(r => r.pmid)) : new Map();
  for (const r of pmidRefs) { const m = byPmid.get(r.pmid); if (m) { r.pmRec = m; if (!r.doi && m.doi) r.doiFromPmid = m.doi; } }
  // 2. references with neither → Crossref bibliographic search
  const searchFor = refs.filter(r => !r.doi && !r.doiFromPmid && !r.pmRec);
  await pool(searchFor, 3, async r => {
    let answered = 0;
    const take = list => { answered++; const c = list.map(c => ({ c, tm: titleMatch(c.title, r.raw) })).filter(x => words(x.c.title).length >= 2).sort((a, b) => b.tm - a.tm)[0]; if (c && (!r.cand || c.tm > r.candTm)) { r.cand = c.c; r.candTm = c.tm; } };
    try { take(await crossrefSearch(r.raw)); } catch { /* try the other index */ }
    if (!r.cand || r.candTm < 0.75) { try { take(await openAlexSearch(r.raw)); } catch { /* counted below */ } }
    if (!answered) r.lookupErr = true;
    tick();
  });
  // 3. every DOI (given, from PMID, or found) → OpenAlex for metadata + retraction flag
  const doiOf = r => r.doi || r.doiFromPmid || (r.cand && r.candTm >= 0.75 ? r.cand.doi : '');
  const all = [...new Set(refs.map(doiOf).filter(Boolean))];
  const oa = await openAlexByDoi(all);
  // 4. given DOIs that OpenAlex lacks → Crossref, then DataCite
  await pool(refs.filter(r => r.doi && !oa.has(r.doi)), 3, async r => {
    const c = await crossrefDoi(r.doi);
    if (c && !c.missing) r.rec = c; else { const d = await dataciteDoi(r.doi); if (d) r.rec = d; else if (c?.missing) r.doiMissing = true; else r.lookupErr = true; }
  });
  // 5. a DOI that points elsewhere → search for the right one
  for (const r of refs) {
    const d = doiOf(r);
    r.rec = r.rec || (d && oa.get(d)) || r.pmRec || (r.cand && r.candTm >= 0.75 ? r.cand : null);
  }
  const wrong = refs.filter(r => r.doi && r.rec && titleMatch(r.rec.title, r.raw) < 0.55);
  const seen = new Map();
  await pool(wrong, 3, async r => {
    try { const c = (await crossrefSearch(r.raw.replace(DOI_RE, ''))).map(x => ({ x, tm: titleMatch(x.title, r.raw) })).sort((a, b) => b.tm - a.tm)[0]; if (c && c.tm >= 0.75 && c.x.doi !== r.doi) r.suggest = c.x; } catch { /* keep going */ }
  });
  for (const r of refs) {
    if (!r.doi && !r.pmid && !searchFor.includes(r)) tick();
    if (r.doi || r.pmid) tick();
    if (r.doiMissing) { r.status = 'fakedoi'; r.notes = [['bad', `${r.doi} is not registered with Crossref, OpenAlex or DataCite`]]; }
    else if (r.pmid && !r.pmRec && !r.rec) { r.status = 'fakeid'; r.notes = [['bad', `PMID ${r.pmid} is not in PubMed / Europe PMC`]]; }
    else if (r.rec) {
      const j = judge(r, r.rec); r.notes = j.notes; r.tm = j.tm;
      if (r.rec.retracted) r.status = 'retracted';
      else if (r.doi && j.tm < 0.55) { r.status = 'wrongdoi'; r.notes = [['bad', `This DOI belongs to a different paper: “${stripRetracted(r.rec.title)}”`]]; }
      else r.status = j.notes.some(n => n[0] !== 'info') ? 'check' : 'ok';
      const key = r.rec.doi || norm(r.rec.title);
      if (key) { if (seen.has(key)) { r.notes.push(['warn', `Duplicate of reference ${seen.get(key) + 1}`]); if (r.status === 'ok') r.status = 'check'; } else seen.set(key, r.i); }
    } else if (r.lookupErr) { r.status = 'error'; r.notes = [['muted', 'A lookup service did not answer; try again']]; }
    else {
      r.status = r.grey ? 'grey' : 'notfound';
      r.notes = r.grey ? [['info', 'Books, reports, guidelines and web pages are often missing from journal indexes; confirm with the publisher, a library catalogue or the link']]
        : [['warn', 'No index has a paper with this title. It may be a book, a non-indexed journal or a typo, or it may not exist']];
      if (!r.grey && r.cand && r.candTm >= 0.45) r.notes.push(['info', `Closest record (${Math.round(r.candTm * 100)}% title match): “${r.cand.title}”`]);
    }
  }
  return refs;
}

// ---------- output helpers ----------
// Family name keeps its lower-case particles: "Nicol van Dyk" -> ["van Dyk", "Nicol"].
const PARTICLE = /^(van|von|der|den|de|del|della|di|da|das|dos|du|la|le|ten|ter|bin|al|el|zu|y)$/;
export function splitName(full) { const p = String(full).trim().split(/\s+/).filter(Boolean); const fam = [p.pop() || '']; while (p.length > 1 && PARTICLE.test(p[p.length - 1])) fam.unshift(p.pop()); return [fam.join(' '), p.join(' ')]; }
const initials = full => { const [fam, giv] = splitName(full); return `${fam} ${giv.split(/[\s-]+/).map(x => x[0] || '').join('').toUpperCase()}`.trim(); };
export function vancouver(rec) {
  const au = rec.authors.slice(0, 6).map(initials).join(', ') + (rec.authors.length > 6 ? ', et al' : '');
  const loc = `${rec.year || 'n.d.'}${rec.vol ? ';' + rec.vol : ''}${rec.issue ? '(' + rec.issue + ')' : ''}${rec.pages ? ':' + rec.pages : ''}`;
  return `${au ? au + '. ' : ''}${stripRetracted(rec.title).replace(/\.$/, '')}. ${rec.journal ? rec.journal + '. ' : ''}${loc}.${rec.doi ? ' doi:' + rec.doi : ''}${rec.retracted ? ' [RETRACTED]' : ''}`;
}
const csvCell = s => `"${csvSafe(s).replace(/"/g, '""')}"`;
// Verified records (or the suggested record when the DOI belonged to another paper) as RIS and BibTeX; references that
// could not be verified are kept with their text as given and marked, so nothing silently drops out of the list.
const recOf = r => r.rec && r.status !== 'wrongdoi' ? r.rec : r.suggest || null;
export function toRIS(res) {
  return res.map(r => { const x = recOf(r);
    if (!x) return ['TY  - GEN', `TI  - ${String(r.raw).replace(/\s+/g, ' ').slice(0, 500)}`, 'N1  - Not verified by the Evidara reference checker', 'ER  - ', ''].join('\r\n');
    const L = ['TY  - JOUR', `TI  - ${stripRetracted(x.title)}`, ...x.authors.slice(0, 40).map(a => { const [fam, giv] = splitName(a); return `AU  - ${fam}${giv ? ', ' + giv : ''}`; })];
    if (x.year) L.push(`PY  - ${x.year}`); if (x.journal) L.push(`JO  - ${x.journal}`); if (x.vol) L.push(`VL  - ${x.vol}`); if (x.issue) L.push(`IS  - ${x.issue}`);
    if (x.pages) { const [sp, ep] = String(x.pages).split(/[-\u2013]/); L.push(`SP  - ${sp}`); if (ep) L.push(`EP  - ${ep}`); }
    if (x.doi) L.push(`DO  - ${x.doi}`, `UR  - https://doi.org/${x.doi}`);
    L.push(`N1  - Checked by Evidara${x.retracted ? '; RETRACTED' : ''}${r.status === 'wrongdoi' ? '; DOI corrected' : ''}`, 'ER  - ', '');
    return L.join('\r\n'); }).join('\r\n');
}
export function toBibTeX(res) {
  const used = new Set(), bs = t => String(t ?? '').replace(/[{}\\]/g, '');
  return res.map((r, i) => { const x = recOf(r);
    if (!x) return `@misc{unverified${i + 1},\n  note = {Not verified by the Evidara reference checker: ${bs(r.raw).replace(/\s+/g, ' ').slice(0, 400)}}\n}`;
    const fam = (splitName(x.authors[0] || 'anon')[0] || 'anon').normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase() || 'anon';
    let key = `${fam}${x.year || ''}`; for (let n = 0; used.has(key); n++) key = `${fam}${x.year || ''}${String.fromCharCode(98 + n)}`; used.add(key);
    const F = [['author', x.authors.slice(0, 40).map(a => { const [f2, g] = splitName(a); return g ? `{${f2}}, ${g}` : f2; }).join(' and ')],
      ['title', stripRetracted(x.title)], ['journal', x.journal], ['year', x.year], ['volume', x.vol], ['number', x.issue], ['pages', x.pages && String(x.pages).replace(/[-\u2013]/, '--')], ['doi', x.doi],
      ['note', x.retracted ? 'RETRACTED' : '']].filter(([, v]) => v);
    return `@article{${key},\n${F.map(([k, v]) => `  ${k} = {${bs(v)}}`).join(',\n')}\n}`; }).join('\n\n');
}

// ---------- page ----------
const EXAMPLE = `1. van Dyk N, Behan FP, Whiteley R. Including the Nordic hamstring exercise in injury prevention programmes halves the rate of hamstring injuries: a systematic review and meta-analysis of 8459 athletes. Br J Sports Med. 2019;53(21):1362-70. doi:10.1136/bjsports-2018-100045
2. Wakefield AJ, Murch SH, Anthony A, et al. Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children. Lancet. 1998;351(9103):637-41.
3. Bliddal H, Bays H, Czernichow S, et al. Once-weekly semaglutide in persons with obesity and knee osteoarthritis. N Engl J Med. 2024. doi:10.1001/jama.2018.0245
4. Sharma R, Iyer P. Effect of daily yoga on knee cartilage regeneration: a randomised controlled trial. N Engl J Med. 2023;388:1120-9. doi:10.1056/NEJMoa2215963
5. World Health Organization. Global tuberculosis report 2023. Geneva: World Health Organization; 2023.`;

export async function refcheckPage() {
  const ta = h('textarea', { rows: 10, maxlength: 300000, class: 'rc-in', 'aria-label': 'Reference list', placeholder: 'Paste a reference list: numbered, APA, Vancouver, Harvard, BibTeX or RIS. One reference per line, numbered, or separated by blank lines.' });
  ta.value = store.get('refcheckDraft', '') || '';
  ta.addEventListener('input', () => store.set('refcheckDraft', ta.value.slice(0, 300000)));
  const count = h('span', { class: 'meta' });
  const recount = () => { const n = splitRefs(ta.value).length; count.textContent = n ? `${n} reference${n === 1 ? '' : 's'} detected${n > MAX ? ` (first ${MAX} will be checked)` : ''}` : ''; };
  ta.addEventListener('input', recount); recount();
  const out = h('div', { class: 'rc-out' });
  const fileIn = h('input', { type: 'file', accept: '.pdf,.docx,.txt,.bib,.ris,.md', hidden: true, onchange: async () => {
    const f = fileIn.files[0]; if (!f) return;
    try {
      if (/\.(pdf|docx)$/i.test(f.name)) {
        toast('Reading the document…');
        const { extractDocument } = await import('./docextract.js');
        const a = await extractDocument(f);
        const refsSec = (a.supplementary || []).filter(s => s.kind === 'references').map(s => s.text).join('\n');
        if (!refsSec.trim()) { toast('No reference section found in that file; paste the list instead'); return; }
        ta.value = refsSec;
      } else ta.value = await f.text();
      store.set('refcheckDraft', ta.value); recount();
    } catch (e) { toast('Could not read that file: ' + e.message); }
    fileIn.value = '';
  } });
  const go = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const list = splitRefs(ta.value);
    if (!list.length) { toast('Paste at least one reference'); return; }
    go.disabled = true;
    const bar = h('div', { class: 'rc-bar' }, h('i')); const lbl = h('span', { class: 'meta' }, 'Looking up references…');
    out.replaceChildren(h('div', { class: 'card' }, lbl, bar));
    try {
      const res = await checkRefs(list, (d, n) => { bar.firstChild.style.width = Math.round(100 * d / n) + '%'; lbl.textContent = `Looking up references… ${Math.min(d, n)} of ${n}`; });
      renderResults(out, res);
    } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, 'The check stopped: ' + e.message)); }
    go.disabled = false;
  } }, 'Check references');

  const DESC = { retracted: 'Withdrawn by the journal (Retraction Watch via OpenAlex, Europe PMC).', fakedoi: 'No such DOI in Crossref or DataCite — a common sign of a made-up citation.',
    wrongdoi: 'The DOI is real but belongs to a different paper; the correct record is suggested.', fakeid: 'The PubMed ID does not exist.',
    notfound: 'No index knows this title — check it by hand; not proof of fabrication.', check: 'Found, but the year, first author, title or a duplicate needs a look.',
    grey: 'Books, reports and web pages: often outside these indexes.', ok: 'Matches an indexed record.' };
  const guide = h('aside', { class: 'card rc-guide' }, h('h3', {}, 'What gets flagged'),
    h('div', { class: 'rc-legend' }, ...Object.entries(DESC).map(([k, d]) => h('div', { class: 'rc-lg rc-' + STATUS[k][0] }, h('b', {}, STATUS[k][1]), h('span', {}, d)))),
    h('p', { class: 'note' }, 'Only the reference strings are sent to Crossref, OpenAlex, Europe PMC and DataCite for the lookup; the manuscript itself stays in this browser. “Not found” is not proof of fabrication — books, reports, regional and non-indexed journals are often missing from these indexes. Retraction flags come from OpenAlex (which includes Retraction Watch data) and Europe PMC.'));
  view.replaceChildren(h('section', { class: 'section refcheck rc-wide' },
    h('div', { class: 'rc-top' }, h('div', { class: 'kicker' }, 'Reference checker'), h('h2', {}, 'Check a reference list'),
      h('p', { class: 'sub' }, 'Each reference is looked up in Crossref, OpenAlex and Europe PMC. Flags a DOI that does not exist, a DOI that belongs to a different paper, a title no index knows, a wrong year or first author, retracted papers, preprints and duplicates — the usual signs of a fabricated or mis-copied citation.'),),
    h('div', { class: 'rc-grid' },
    h('div', { class: 'card' },
      ta,
      h('div', { class: 'row', style: 'margin-top:10px' }, go,
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => fileIn.click() }, 'Upload a file'), fileIn,
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { ta.value = EXAMPLE; store.set('refcheckDraft', ta.value); recount(); } }, 'Try an example'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { ta.value = ''; store.set('refcheckDraft', ''); recount(); out.replaceChildren(); } }, 'Clear'),
        count),
      h('p', { class: 'meta' }, 'Upload: PDF or Word manuscript (its reference section is pulled out), or a .txt, .bib or .ris file.')),
      guide),
    out));
}

function renderResults(out, res) {
  const n = k => res.filter(r => r.status === k).length;
  const problems = res.filter(r => ['retracted', 'fakedoi', 'wrongdoi', 'fakeid', 'notfound', 'check'].includes(r.status));
  let filter = 'all';
  const list = h('div', { class: 'rc-list' });
  const draw = () => list.replaceChildren(...res.filter(r => filter === 'all' || (filter === 'problems' ? problems.includes(r) : r.status === filter)).map(item));
  const chip = (k, label, cnt, cls) => cnt || k === 'all' ? h('button', { type: 'button', class: `chip ${cls || ''}${filter === k ? ' on' : ''}`, onclick: e => { filter = k; e.currentTarget.parentNode.querySelectorAll('.chip').forEach(c => c.classList.remove('on')); e.currentTarget.classList.add('on'); draw(); } }, `${label} · ${cnt}`) : null;
  const bad = n('retracted') + n('fakedoi') + n('wrongdoi') + n('fakeid');
  const corrected = () => res.map((r, i) => `${i + 1}. ${r.rec && r.status !== 'wrongdoi' ? vancouver(r.rec) : r.suggest ? vancouver(r.suggest) + ' [DOI corrected]' : r.raw + (['fakedoi', 'fakeid', 'notfound'].includes(r.status) ? ' [UNVERIFIED]' : '')}`).join('\n');
  const csv = () => [['#', 'Status', 'Reference as given', 'Matched title', 'Year', 'Journal', 'DOI', 'Title match %', 'Notes'].map(csvCell).join(','),
    ...res.map((r, i) => [i + 1, STATUS[r.status][1], r.raw, r.rec?.title, r.rec?.year, r.rec?.journal, r.rec?.doi, r.rec ? Math.round((r.tm || 0) * 100) : '', (r.notes || []).map(x => x[1]).join(' | ')].map(csvCell).join(','))].join('\n');
  out.replaceChildren(
    h('div', { class: 'card rc-sum' },
      h('div', { class: 'rc-big' }, h('b', {}, String(n('ok'))), h('span', {}, `of ${res.length} verified`)),
      h('p', { class: 'meta' }, bad ? `${bad} reference${bad === 1 ? ' has' : 's have'} a serious problem (retracted, a DOI that does not exist or points to another paper, or an unknown PMID).` : 'No retracted references and no broken or mismatched DOIs.',
        n('notfound') ? ` ${n('notfound')} could not be found in any index.` : ''),
      h('div', { class: 'chips' }, chip('all', 'All', res.length), chip('problems', 'Problems', problems.length, 'warn'), chip('retracted', 'Retracted', n('retracted'), 'bad'), chip('wrongdoi', 'Wrong DOI', n('wrongdoi'), 'bad'),
        chip('fakedoi', 'DOI does not exist', n('fakedoi'), 'bad'), chip('fakeid', 'PMID not found', n('fakeid'), 'bad'), chip('notfound', 'Not found', n('notfound'), 'warn'), chip('check', 'Check details', n('check'), 'warn'),
        chip('grey', 'Books / reports / web', n('grey')), chip('ok', 'Verified', n('ok'), 'ok'), chip('error', 'Lookup failed', n('error'))),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => copyText(corrected()) }, 'Copy corrected list (Vancouver)'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => download('reference-check.csv', csv(), 'text/csv') }, 'Download CSV report'),
        h('button', { class: 'btn ghost small', type: 'button', title: 'Checked references for Zotero, EndNote or Mendeley', onclick: () => download('references-checked.ris', toRIS(res), 'application/x-research-info-systems') }, 'RIS'),
        h('button', { class: 'btn ghost small', type: 'button', title: 'Checked references for LaTeX', onclick: () => download('references-checked.bib', toBibTeX(res), 'application/x-bibtex') }, 'BibTeX'))),
    list);
  draw();
}

function item(r) {
  const [cls, label] = STATUS[r.status];
  const rec = r.status === 'wrongdoi' ? null : r.rec;
  return h('div', { class: `card rc-item rc-${cls}` },
    h('div', { class: 'rc-head' }, h('span', { class: 'rc-n' }, String(r.i + 1)), h('span', { class: `chip ${cls}` }, label), rec ? h('span', { class: 'meta' }, `via ${rec.src} · title match ${Math.round((r.tm || 0) * 100)}%`) : null),
    h('p', { class: 'rc-raw' }, r.raw),
    r.notes?.length ? h('ul', { class: 'rc-notes' }, ...r.notes.map(([c, t]) => h('li', { class: 'rc-' + c }, t))) : null,
    rec ? h('div', { class: 'rc-rec' }, h('b', {}, stripRetracted(rec.title)), h('div', { class: 'meta' }, [rec.authors.slice(0, 3).join(', ') + (rec.authors.length > 3 ? ' et al.' : ''), rec.journal, rec.year].filter(Boolean).join(' · '), rec.doi ? [' · ', h('a', { href: 'https://doi.org/' + rec.doi, target: '_blank', rel: 'noopener' }, rec.doi)] : null)) : null,
    r.suggest ? h('div', { class: 'rc-rec' }, h('span', { class: 'meta' }, 'Likely correct record: '), h('b', {}, r.suggest.title), h('div', { class: 'meta' }, [r.suggest.journal, r.suggest.year].filter(Boolean).join(' · '), ' · ', h('a', { href: 'https://doi.org/' + r.suggest.doi, target: '_blank', rel: 'noopener' }, r.suggest.doi))) : null);
}
