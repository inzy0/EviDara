// More free, legal databases, called straight from the browser (each allows it with CORS, no key needed):
//  - PubMed (NCBI E-utilities): every MEDLINE record - medicine, surgery, nursing, allied health, paramedical. The
//    abstract is shown; the full text opens from PubMed Central when it is free, from a legal open-access copy found
//    by OpenAlex when one exists, and otherwise from the publisher (which may ask for a subscription - Evidara never
//    bypasses that).
//  - NCBI Bookshelf: free textbooks and chapters (StatPearls, GeneReviews, NICE/AHRQ reports and more).
//  - Wikimedia Commons: openly licensed medical images and videos, many of them figures and supplementary videos
//    from open-access studies. Only public-domain / CC0 / CC BY / CC BY-SA files are kept; author, licence and the
//    file page are shown with each one.
const EU = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const mem = new Map();

// NCBI asks keyless clients to stay under 3 requests per second: one shared, spaced queue.
let euChain = Promise.resolve();
export function euFetch(url, ms = 20000) {
  const run = euChain.then(() => new Promise(r => setTimeout(r, 360))).then(async () => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try {
      let r = await fetch(url, { signal: ctl.signal });
      if (r.status === 429) { await new Promise(res => setTimeout(res, 1200)); r = await fetch(url, { signal: ctl.signal }); }
      if (!r.ok) throw new Error(`HTTP ${r.status} from NCBI`);
      return r;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'NCBI took too long to answer' : e.message); }
    finally { clearTimeout(t); }
  });
  euChain = run.catch(() => {});
  return run;
}
async function cached(key, fn) {
  if (mem.has(key)) return mem.get(key);
  const p = fn(); mem.set(key, p);
  try { return await p; } catch (e) { mem.delete(key); throw e; }
}
// Evidara expressions use OR/AND/NOT and quotes, which PubMed and Bookshelf understand as they are.
const euTerm = q => String(q || '').replace(/\s+/g, ' ').trim();

const txt = (el, sel) => el?.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() || '';
function parsePubmed(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return [...doc.querySelectorAll('PubmedArticle')].map(pa => {
    const art = pa.querySelector('MedlineCitation > Article');
    const pmid = txt(pa, 'MedlineCitation > PMID');
    const ids = Object.fromEntries([...pa.querySelectorAll('PubmedData ArticleIdList ArticleId')].map(x => [x.getAttribute('IdType'), x.textContent.trim()]));
    const abs = [...(art?.querySelectorAll('Abstract AbstractText') || [])].map(a => (a.getAttribute('Label') ? a.getAttribute('Label') + ': ' : '') + a.textContent.replace(/\s+/g, ' ').trim()).join(' ');
    const authors = [...(art?.querySelectorAll('AuthorList Author') || [])].map(a => txt(a, 'CollectiveName') || [txt(a, 'LastName'), txt(a, 'Initials')].filter(Boolean).join(' ')).filter(Boolean);
    const year = txt(art, 'Journal JournalIssue PubDate Year') || (txt(art, 'Journal JournalIssue PubDate MedlineDate').match(/\d{4}/) || [''])[0];
    const pubTypes = [...(art?.querySelectorAll('PublicationTypeList PublicationType') || [])].map(x => x.textContent.trim());
    const mesh = [...pa.querySelectorAll('MeshHeadingList MeshHeading DescriptorName')].map(x => x.textContent.trim()).slice(0, 8);
    return { id: pmid, pmid, pmcid: ids.pmc || null, doi: ids.doi || null, title: txt(art, 'ArticleTitle') || 'Untitled', authors, year, journal: txt(art, 'Journal Title') || txt(art, 'Journal ISOAbbreviation'),
      abstract: abs, pubTypes, mesh, url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` };
  });
}
// page: 0-based. sort: 'date' (newest) or 'relevance'.
export function searchPubMed(query, { page = 0, size = 20, sort = 'date', freeOnly = false } = {}) {
  const term = euTerm(query) + (freeOnly ? ' AND free full text[sb]' : '');
  return cached(`pm|${term}|${page}|${size}|${sort}`, async () => {
    const s = await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=${size}&retstart=${page * size}&sort=${sort === 'date' ? 'pub_date' : 'relevance'}&term=${encodeURIComponent(term)}`)).json();
    const ids = s.esearchresult?.idlist || [];
    const total = +(s.esearchresult?.count || 0);
    if (!ids.length) return { total, items: [] };
    const xml = await (await euFetch(`${EU}/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(',')}`)).text();
    const byId = new Map(parsePubmed(xml).map(x => [x.pmid, x]));
    return { total, items: ids.map(i => byId.get(i)).filter(Boolean) };
  });
}
// One PubMed record shaped like Evidara's Europe PMC article object, so the paper page can open from PubMed when
// Europe PMC is slow or down. Abstract sections keep their labels as <h4> headings, the way Europe PMC sends them.
export async function pubmedArticle(pmid) {
  return cached(`pa|${pmid}`, async () => {
    const xml = await (await euFetch(`${EU}/efetch.fcgi?db=pubmed&retmode=xml&id=${encodeURIComponent(pmid)}`, 15000)).text();
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const pa = doc.querySelector('PubmedArticle'); if (!pa) return null;
    const x = parsePubmed(xml)[0];
    const art = pa.querySelector('MedlineCitation > Article');
    const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const abstractHtml = [...(art?.querySelectorAll('Abstract AbstractText') || [])].map(a => (a.getAttribute('Label') ? `<h4>${esc(a.getAttribute('Label'))}</h4>` : '') + `<p>${esc(a.textContent.replace(/\s+/g, ' ').trim())}</p>`).join('');
    const authors = [...(art?.querySelectorAll('AuthorList Author') || [])].map(a => ({ name: txt(a, 'CollectiveName') || [txt(a, 'ForeName'), txt(a, 'LastName')].filter(Boolean).join(' '),
      last: txt(a, 'LastName') || txt(a, 'CollectiveName'), first: txt(a, 'ForeName'), initials: txt(a, 'Initials'), orcid: (a.querySelector('Identifier[Source="ORCID"]')?.textContent || '').replace(/^https?:\/\/orcid\.org\//, '') || null }));
    return { id: x.pmid, source: 'MED', pmid: x.pmid, pmcid: x.pmcid, doi: x.doi, title: x.title.replace(/\.$/, ''), authorString: x.authors.join(', '), authors,
      journal: x.journal, journalAbbr: txt(art, 'Journal ISOAbbreviation') || x.journal, volume: txt(art, 'JournalIssue Volume'), issue: txt(art, 'JournalIssue Issue'), pages: txt(art, 'Pagination MedlinePgn'),
      year: x.year, date: '', abstractHtml, pubTypes: x.pubTypes, isOA: false, license: '', citedBy: 0, hasFullText: false, corrections: [], mesh: x.mesh, grants: [], language: txt(art, 'Language'), fromPubMed: true };
  });
}
export async function countPubMed(query) {
  const s = await (await euFetch(`${EU}/esearch.fcgi?db=pubmed&retmode=json&retmax=0&term=${encodeURIComponent(euTerm(query) || 'all[sb]')}`)).json();
  return +(s.esearchresult?.count || 0);
}

// NCBI Bookshelf: chapters of free books. Tables/figures inside chapters are folded into their chapter.
export function searchBooks(query, { page = 0, size = 30 } = {}) {
  const term = euTerm(query);
  return cached(`bk|${term}|${page}|${size}`, async () => {
    const s = await (await euFetch(`${EU}/esearch.fcgi?db=books&sort=relevance&retmode=json&retmax=${size}&retstart=${page * size}&term=${encodeURIComponent(`(${term}) AND chapter[rtype]`)}`)).json();
    const ids = s.esearchresult?.idlist || [];
    const total = +(s.esearchresult?.count || 0);
    if (!ids.length) return { total, items: [] };
    const j = await (await euFetch(`${EU}/esummary.fcgi?db=books&retmode=json&id=${ids.join(',')}`)).json();
    const seen = new Set(), items = [];
    for (const id of ids) {
      const r = j.result?.[id]; if (!r || /^(ref-list|appendix|fm|bibliography)$/.test(r.rtype)) continue;
      const info = new DOMParser().parseFromString(r.bookinfo || '<Info/>', 'text/xml');
      const book = info.querySelector('Parent[type="book"] > Title')?.textContent || r.book || 'NCBI Bookshelf';
      const chapter = info.querySelector('Parent[type="chapter"] > Title')?.textContent || (r.rtype === 'chapter' || r.rtype === 'book' ? r.title : '');
      const acc = r.chapteraccessionid || r.accessionid || r.bookaccessionid;
      const key = acc || r.title; if (seen.has(key)) continue; seen.add(key);
      const publisher = info.querySelector('PublicationStatement')?.textContent || '';
      items.push({ id: 'nbk:' + acc, acc, book, title: chapter || r.title, part: chapter && r.title !== chapter ? r.title : '', type: r.rtype, year: (r.pubdate || '').slice(0, 4), publisher,
        url: acc ? `https://www.ncbi.nlm.nih.gov/books/${acc}/` : 'https://www.ncbi.nlm.nih.gov/books/' });
    }
    return { total, items };
  });
}

// Wikimedia Commons images and videos. kind: 'image' | 'video'. Returns only openly licensed files.
const OPEN_LIC = /^(public domain|pd|cc0|cc[ -]by(?:[ -]sa)?(?:[ -]\d(?:\.\d)?)?(?: [a-z]+)?)$/i;
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
export function searchMedia(query, { kind = 'image', page = 0, size = 24 } = {}) {
  const q = `${euTerm(query).replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim()} ${kind === 'video' ? 'filetype:video' : 'filetype:bitmap|drawing'}`;
  return cached(`cm|${q}|${page}`, async () => {
    // Videos come with their web-playable copies (WebM made by Commons from the original .ogv), images with a 640 px thumb.
    const props = kind === 'video' ? 'prop=videoinfo&viprop=url|mime|size|extmetadata|derivatives&viurlwidth=640' : 'prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=640';
    const url = `${COMMONS}?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=${size}&gsroffset=${page * size}&gsrsearch=${encodeURIComponent(q)}&${props}`;
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    let j;
    try { j = await (await fetch(url, { signal: ctl.signal })).json(); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'Wikimedia Commons took too long to answer' : 'cannot reach Wikimedia Commons'); }
    finally { clearTimeout(t); }
    const pages = Object.values(j.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
    const items = [];
    for (const p of pages) {
      const ii = (p.videoinfo || p.imageinfo)?.[0]; if (!ii) continue;
      const m = ii.extmetadata || {};
      const lic = strip(m.LicenseShortName?.value);
      if (!OPEN_LIC.test(lic)) continue;
      const isVid = /^video\//.test(ii.mime) || /\.(webm|ogv)$/i.test(ii.url) || ii.mime === 'application/ogg';
      if (kind === 'video' ? !isVid : isVid) continue;
      const webm = (ii.derivatives || []).filter(d => /webm/.test(d.type)).sort((x, y) => Math.abs((x.height || 0) - 480) - Math.abs((y.height || 0) - 480))[0];
      if (isVid && !webm && !/webm|mp4/.test(ii.mime)) continue; // nothing a browser can play
      items.push({ id: 'cm:' + p.pageid, play: webm?.src || ii.url, title: strip(m.ObjectName?.value) || p.title.replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]/g, ' '),
        desc: strip(m.ImageDescription?.value).slice(0, 400), author: strip(m.Artist?.value).slice(0, 160), licence: lic, licenceUrl: m.LicenseUrl?.value || '',
        thumb: ii.thumburl || ii.url, src: ii.url, mime: ii.mime, page: ii.descriptionurl, date: strip(m.DateTimeOriginal?.value || m.DateTime?.value).slice(0, 10), video: isVid });
    }
    return { total: j.continue ? (page + 2) * size : page * size + items.length, more: !!j.continue, items };
  });
}
