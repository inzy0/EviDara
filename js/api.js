// Europe PMC (articles, full text) and OpenAlex (researchers). Both are free, keyless and allow browser calls.
import * as B from './boolq.js';
import { plain } from './util.js';
import { CONFIG } from './config.js';

const pmcNorm = u => { const n = String(u || '').split('/').filter(Boolean).pop() || ''; return /^\d+$/.test(n) ? 'PMC' + n : n.toUpperCase(); };
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const cache = new Map();

// OpenAlex calls go through the Evidara backend relay (/oa/...) when accounts are connected: the backend adds the
// owner's private key (a Cloudflare secret), caches results and keeps the key out of public code. Without the
// backend, calls go straight to OpenAlex (keyless shared budget, or a key in config for local use).
const OA_HOST = 'https://api.openalex.org';
export function oaUrl(url) {
  if (!url.startsWith(OA_HOST)) return url;
  if (CONFIG.apiUrl) return CONFIG.apiUrl.replace(/\/$/, '') + '/oa' + url.slice(OA_HOST.length);
  if (CONFIG.openAlexKey) return url + (url.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(CONFIG.openAlexKey);
  return url;
}
// Europe PMC through the backend's shared cache when the backend is on (falls back to Europe PMC directly).
export function epmcUrl(url) {
  if (!CONFIG.apiUrl || !url.startsWith(EPMC)) return url;
  return CONFIG.apiUrl.replace(/\/$/, '') + '/epmc' + url.slice(EPMC.length);
}
// WHO Global Health Observatory: the GHO data API (ghoapi.azureedge.net) sends no CORS header, so a browser cannot
// call it directly — requests MUST go through the Evidara relay (/who/...). Returns null when no relay is configured,
// so the WHO burden feature degrades to "unavailable" rather than throwing a CORS error.
const GHO_HOST = 'https://ghoapi.azureedge.net/api';
export function whoUrl(url) {
  if (!url.startsWith(GHO_HOST)) return url;
  if (CONFIG.apiUrl) return CONFIG.apiUrl.replace(/\/$/, '') + '/who' + url.slice(GHO_HOST.length);
  return null;
}
const withKey = url => epmcUrl(oaUrl(url));
// Fetch with a timeout; when the relay cannot be reached or is rate-limited, try the original host directly.
// OpenAlex goes through the keyed relay first (deep pulls included); if the relay refuses (its site-wide deep-pull
// allowance or the key budget is used up, 429) or fails, the browser continues on its own keyless OpenAlex
// allowance. After a refusal the relay is skipped for OpenAlex for 10 minutes so a deep pull doesn't double every page.
let oaRelayRestUntil = 0;
async function fetchVia(url, ms) {
  const isOA = url.startsWith(OA_HOST);
  const relayed = withKey(url);
  const tries = isOA && relayed !== url && Date.now() < oaRelayRestUntil ? [url]
    : [...new Set([relayed, url.startsWith(EPMC) || isOA ? url : relayed])];
  let last;
  for (const u of tries) {
    const isLast = u === tries.at(-1);
    // The shared relay gets 25 s; then the browser asks Europe PMC itself (the relay keeps caching for the next reader).
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), isLast ? ms : Math.min(ms, 25000));
    try {
      const r = await fetch(u, { signal: ctl.signal });
      // A relay rate limit or relay/upstream server error: try the direct route. A 4xx (not found) would just repeat.
      if (isLast || (r.status !== 429 && r.status < 500)) return r;
      if (isOA && r.status === 429) oaRelayRestUntil = Date.now() + 600000;
      last = new Error(`HTTP ${r.status}`);
    } catch (e) { last = e; if (isLast) throw e; }
    finally { clearTimeout(timer); }
  }
  throw last || new Error('unreachable');
}
class BudgetError extends Error {}
// Whether OpenAlex calls run on a key (relay with a server secret, or a local config key). Learned once from /health.
let relayKey = null;
export async function hasOpenAlexKey() {
  if (CONFIG.openAlexKey) return true;
  if (!CONFIG.apiUrl) return false;
  if (relayKey === null) { try { relayKey = !!(await (await fetch(CONFIG.apiUrl.replace(/\/$/, '') + '/health')).json()).openalex; } catch { relayKey = false; } }
  return relayKey;
}
async function getJSON(url) {
  if (cache.has(url)) return cache.get(url);
  // Deep-pull pages (big pages, or cursor pages after the first) are never re-requested and can be several MB each:
  // keep them out of the in-memory cache so a 50,000-record pull does not hold hundreds of MB.
  const big = /[?&](?:pageSize|per-page)=(\d+)/.exec(url);
  const noCache = (big && +big[1] >= 500) || /[?&]cursor(?:Mark)?=(?!\*|%2A)/i.test(url);
  const slow = url.startsWith(EPMC) ? 90000 : 60000;
  let r;
  try {
    r = await fetchVia(url, slow);
    // OpenAlex sometimes times out (504) on a cold query and answers the same query in ~1 s right after: retry once.
    if (r.status >= 500 && url.startsWith(OA_HOST)) { await new Promise(res => setTimeout(res, 800)); r = await fetchVia(url, slow); }
  }
  catch (e) { throw new Error(e.name === 'AbortError' ? `${new URL(url).host} took over ${slow / 1000} s to answer` : `cannot reach ${new URL(url).host}`); }
  if (!r.ok) {
    if ((r.status === 401 || r.status === 429 || r.status === 403) && url.startsWith('https://api.openalex.org') && !CONFIG.openAlexKey)
      throw new BudgetError("OpenAlex's free budget for this network is used up for now. Try again shortly, or the owner can add a free OpenAlex key in config.");
    throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
  }
  const j = await r.json();
  if (!noCache) {
    if (cache.size > 300) cache.delete(cache.keys().next().value); // cap memory on long sessions
    cache.set(url, j);
  }
  return j;
}

function isoDaysAgo(n) { const d = new Date(Date.now() - n * 864e5); return d.toISOString().slice(0, 10); }

export async function searchArticles({ query, raw = '', days = 30, openOnly = true, pageSize = 24, cursor = '*', sort = 'date', field = 'TITLE_ABS' }) {
  // Title + abstract only: full-text matching pulls in papers that merely mention a term. field: '' = query is already
  // a full Europe PMC expression (e.g. KW:"…" for a MeSH heading).
  let q = field ? `${field}:(${query})${raw}` : `(${query})${raw}`;
  if (openOnly) q += ' AND OPEN_ACCESS:y';
  if (days) q += ` AND FIRST_PDATE:[${isoDaysAgo(days)} TO ${isoDaysAgo(0)}]`;
  // sort 'relevance' leaves the order to Europe PMC's own relevance ranking (no sort parameter).
  const sortParam = sort === 'relevance' ? '' : sort === 'cited' ? 'CITED desc' : 'FIRST_PDATE_D desc';
  const url = `${EPMC}/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=${pageSize}` +
    `&cursorMark=${encodeURIComponent(cursor)}` + (sortParam ? `&sort=${encodeURIComponent(sortParam)}` : '');
  const j = await getJSON(url);
  return { hitCount: j.hitCount, next: j.nextCursorMark, results: (j.resultList?.result || []).map(normalize) };
}

// How many Europe PMC records match a full query expression (cheap: one id-list row).
export async function epmcCount(q) {
  const j = await getJSON(`${EPMC}/search?query=${encodeURIComponent(q)}&format=json&pageSize=1&resultType=idlist`);
  return j.hitCount || 0;
}

export async function getArticle(key) {
  // key: PMC123, MED:12345 or PPR:PPR123
  let q;
  if (/^PMC\d+$/i.test(key)) q = `PMCID:${key.toUpperCase()}`;
  else if (/^MED:\d+$/i.test(key)) q = `EXT_ID:${key.split(':')[1]} AND SRC:MED`;
  else if (/^PPR:/i.test(key)) q = `EXT_ID:${key.split(':')[1]} AND SRC:PPR`;
  else if (/^\d+$/.test(key)) q = `EXT_ID:${key} AND SRC:MED`;
  else q = `DOI:"${key}"`;
  const epmc = getJSON(`${EPMC}/search?query=${encodeURIComponent(q)}&format=json&resultType=core&pageSize=1`).then(j => { const r = j.resultList?.result?.[0]; return r ? normalize(r) : null; });
  // PubMed records: if Europe PMC has not answered within 6 s (or fails), open the record from PubMed itself; Europe PMC
  // keeps loading in the background and its cached copy is used next time.
  const pmid = (key.match(/^(?:MED:)?(\d+)$/i) || [])[1];
  if (!pmid) return epmc;
  const fallback = () => import('./moresrc.js').then(M => M.pubmedArticle(pmid));
  return new Promise((resolve, reject) => {
    let settled = false;
    const t = setTimeout(() => { if (!settled) fallback().then(a => { if (!settled && a) { settled = true; resolve(a); } }).catch(() => {}); }, 6000);
    epmc.then(a => { if (!settled) { settled = true; clearTimeout(t); resolve(a); } })
      .catch(e => { clearTimeout(t); if (settled) return; fallback().then(a => { if (!settled) { settled = true; a ? resolve(a) : reject(e); } }).catch(() => { if (!settled) { settled = true; reject(e); } }); });
  });
}

export function keyOf(a) { return a.pmcid || (a.source === 'MED' ? `MED:${a.pmid}` : `${a.source}:${a.id}`); }

function normalize(r) {
  const ji = r.journalInfo || {};
  const authors = (r.authorList?.author || []).map(a => ({
    name: a.fullName || [a.firstName, a.lastName].filter(Boolean).join(' ') || a.collectiveName || '',
    last: a.lastName || a.collectiveName || '', first: a.firstName || '', initials: a.initials || '',
    orcid: a.authorId?.type === 'ORCID' ? a.authorId.value : null,
  }));
  return {
    id: r.id, source: r.source, pmid: r.pmid || null, pmcid: r.pmcid || null, doi: r.doi || null,
    title: plain(r.title).replace(/\.$/, ''),
    authorString: r.authorString || '', authors,
    journal: ji.journal?.title || r.bookOrReportDetails?.publisher || (r.source === 'PPR' ? 'Preprint' : ''),
    journalAbbr: ji.journal?.isoabbreviation || ji.journal?.medlineAbbreviation || ji.journal?.title || '',
    volume: ji.volume || '', issue: ji.issue || '', pages: r.pageInfo || '',
    year: r.pubYear || (r.firstPublicationDate || r.electronicPublicationDate || '').slice(0, 4), date: r.firstPublicationDate || '',
    abstractHtml: r.abstractText || '',
    pubTypes: r.pubTypeList?.pubType || [],
    isOA: r.isOpenAccess === 'Y', license: (r.license || '').toLowerCase(),
    citedBy: r.citedByCount ?? 0, hasFullText: !!(r.pmcid && r.inEPMC === 'Y'),
    corrections: r.commentCorrectionList?.commentCorrection || [],
    mesh: (r.meshHeadingList?.meshHeading || []).map(m => m.descriptorName),
    keywords: r.keywordList?.keyword || [],
    grants: r.grantsList?.grant || [],
    language: r.language || '',
  };
}

// Full text JATS XML (open access only). Structured for the reader, figures, author statements and audio.
const XLINK = 'http://www.w3.org/1999/xlink';
const inflight = new Map();
export function getFullText(pmcid) {
  const id = String(pmcid || '').toUpperCase().trim();
  // Europe PMC only serves JATS full text for PMC-indexed open-access records. Guard here so a missing/invalid
  // PMCID (closed-access MED/PMID records) rejects cleanly instead of 400-ing the endpoint.
  if (!/^PMC\d+$/.test(id)) return Promise.reject(new Error('This record has no open-access full text in Europe PMC (abstract only).'));
  const url = `${EPMC}/${id}/fullTextXML`;
  if (cache.has(url)) return Promise.resolve(cache.get(url));
  if (inflight.has(url)) return inflight.get(url);
  const p = (async () => {
    let r;
    try { r = await fetchVia(url, 120000); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'Europe PMC took over 2 minutes to send the full text' : 'Full text not available yet'); }
    if (!r.ok) throw new Error(`Full text not available (HTTP ${r.status})`);
    const xml = new DOMParser().parseFromString(await r.text(), 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('Full text could not be read');
    const out = parseJats(xml);
    cache.set(url, out);
    return out;
  })();
  inflight.set(url, p);
  p.then(() => inflight.delete(url), () => inflight.delete(url));
  return p;
}

// The study's reference list from OpenAlex (free). Europe PMC's full-text XML often omits the bibliography — brand-new
// records in particular return only the body (or 500 on fullTextXML) — so the References card has nothing to pull. This
// resolves the paper by PMCID/PMID/DOI, reads its `referenced_works`, and expands them to real titles, years, DOIs and
// retraction flags. Advisory triangulation only; it never feeds the deterministic Validity Index. Capped for speed.
export async function openAlexReferences({ pmcid, pmid, doi } = {}, cap = 120) {
  const sel = 'id,display_name,publication_year,doi,is_retracted';
  let q = null;
  if (pmcid) q = `pmcid:${pmcNorm(pmcid)}`;
  else if (doi) q = `doi:${String(doi).replace(/^https?:\/\/doi\.org\//i, '')}`;
  else if (pmid) q = `pmid:${String(pmid).split('/').pop()}`;
  if (!q) return { count: 0, refs: [] };
  let work;
  try { work = await (await fetch(oaUrl(`${OA_HOST}/works/${encodeURIComponent(q)}?select=referenced_works,referenced_works_count,doi`), { signal: AbortSignal.timeout(9000) })).json(); }
  catch { return { count: 0, refs: [] }; }
  const ids = (work?.referenced_works || []).map(u => String(u).split('/').pop()).filter(Boolean);
  const count = work?.referenced_works_count || ids.length;
  const refs = [];
  for (let i = 0; i < Math.min(ids.length, cap); i += 50) {
    const chunk = ids.slice(i, i + 50).join('|');
    try {
      const j = await (await fetch(oaUrl(`${OA_HOST}/works?filter=openalex_id:${chunk}&select=${sel}&per-page=50`), { signal: AbortSignal.timeout(9000) })).json();
      for (const w of (j.results || [])) refs.push({ oaId: String(w.id || '').split('/').pop(), title: w.display_name || '', year: w.publication_year || null, doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, retracted: !!w.is_retracted });
    } catch { /* keep whatever resolved */ }
  }
  // Order by year (newest first) so the list reads sensibly; unknown years last.
  refs.sort((a, b) => (b.year || 0) - (a.year || 0));
  return { count, refs };
}

function parseJats(xml) {
  const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const kids = (el, tag) => Array.from(el?.children || []).filter(c => c.tagName === tag);
  const figOf = f => {
    const g = f.querySelector('graphic');
    return { id: f.getAttribute('id') || '', label: text(f.querySelector('label')), caption: text(f.querySelector('caption')),
      href: g ? (g.getAttributeNS(XLINK, 'href') || g.getAttribute('xlink:href') || '') : '' };
  };
  // Paragraph text without floating objects (some journals put tables and figures inside <p>).
  const ptext = p => { const c = p.cloneNode(true); c.querySelectorAll('table-wrap, fig, disp-formula, table, graphic').forEach(n => n.remove()); return text(c); };
  // A table as rows of cells, keeping header rows and merged cells; tables published as images keep their graphic.
  const tableOf = tw => {
    // Line breaks inside a cell are kept as line breaks ("Defenders: 4 / Midfielders: 2" stays on separate lines).
    const cell = c => ({ t: (c.querySelectorAll('break').forEach(b => b.replaceWith('¶¶')), text(c).replace(/\s*¶¶\s*/g, '\n').trim()), h: c.tagName === 'th', cs: Number(c.getAttribute('colspan')) || 1, rs: Number(c.getAttribute('rowspan')) || 1 });
    const tbl = tw.querySelector('table');
    const head = tbl ? Array.from(tbl.querySelectorAll('thead > tr')).map(r => Array.from(r.children).filter(c => /^t[hd]$/.test(c.tagName)).map(cell)) : [];
    const bodyRows = tbl ? Array.from(tbl.querySelectorAll('tbody > tr')) : [];
    const rows = (bodyRows.length ? bodyRows : (tbl ? Array.from(tbl.querySelectorAll('tr')).filter(r => !r.closest('thead')) : [])).map(r => Array.from(r.children).filter(c => /^t[hd]$/.test(c.tagName)).map(cell));
    const g = tw.querySelector(':scope > graphic, graphic');
    return { id: tw.getAttribute('id') || '', label: text(tw.querySelector('label')), caption: text(tw.querySelector('caption')),
      foot: text(tw.querySelector('table-wrap-foot')), head, rows,
      href: !tbl && g ? (g.getAttributeNS(XLINK, 'href') || g.getAttribute('xlink:href') || '') : '' };
  };
  const parasOf = el => kids(el, 'p').map(ptext).filter(Boolean);
  const secs = root => {
    const out = [];
    if (!root) return out;
    const top = kids(root, 'sec');
    if (!top.length) {
      const paras = Array.from(root.querySelectorAll('p')).filter(p => !p.closest('table-wrap, fig')).map(ptext).filter(Boolean);
      if (paras.length) out.push({ title: 'Text', paras, subs: [], figs: Array.from(root.querySelectorAll('fig')).map(figOf), tables: Array.from(root.querySelectorAll('table-wrap')).map(tableOf), text: paras.join(' ') });
      return out;
    }
    for (const s of top) {
      const title = text(s.querySelector(':scope > title')) || 'Section';
      const paras = parasOf(s);
      const subs = kids(s, 'sec').map(ss => ({ title: text(ss.querySelector(':scope > title')), paras: Array.from(ss.querySelectorAll('p')).filter(p => !p.closest('table-wrap, fig')).map(ptext).filter(Boolean) })).filter(x => x.paras.length);
      const figs = Array.from(s.querySelectorAll('fig')).map(figOf);
      const tables = Array.from(s.querySelectorAll('table-wrap')).map(tableOf);
      const all = [...paras, ...subs.flatMap(x => x.paras)];
      if (all.length || figs.length || tables.length) out.push({ title, paras, subs, figs, tables, text: all.join(' ') });
    }
    return out;
  };
  const absEl = xml.querySelector('article-meta > abstract:not([abstract-type])') || xml.querySelector('article-meta > abstract');
  const byType = sel => Array.from(xml.querySelectorAll(sel)).map(text).filter(Boolean).join(' ');
  const body = secs(xml.querySelector('body'));
  const backSecs = secs(xml.querySelector('back')).filter(s => !/^references?$/i.test(s.title));
  // Statements often sit as sub-sections (e.g. Declarations > Funding) in the body or back matter.
  const allSecs = [...body, ...backSecs];
  const pick = re => allSecs.flatMap(s => re.test(s.title) ? [s.text] : s.subs.filter(ss => re.test(ss.title || '')).map(ss => ss.paras.join(' '))).filter(Boolean).join(' ');
  return {
    abstract: absEl ? secs(absEl).map(s => ({ title: s.title === 'Text' ? 'Abstract' : s.title, text: s.text })) : [],
    sections: body,
    figures: Array.from(xml.querySelectorAll('fig')).map(figOf),
    tables: Array.from(xml.querySelectorAll('table-wrap')).map(tableOf),
    affs: Array.from(xml.querySelectorAll('article-meta aff')).map(a => text(a).replace(/^\d+\s*/, '')).filter(Boolean),
    keywords: Array.from(xml.querySelectorAll('article-meta kwd')).map(text).filter(Boolean),
    funding: text(xml.querySelector('funding-group')) || pick(/funding|financial support/i),
    coi: byType('fn[fn-type="COI-statement"], fn[fn-type="conflict"], sec[sec-type="COI-statement"]') || pick(/conflicts? of interest|competing interest|declaration of interest|disclosure|disclosures/i),
    dataAvail: byType('sec[sec-type="data-availability"], sec[sec-type="data-availability-statement"], notes[notes-type="data-availability"], fn[fn-type="data-availability"]') || pick(/data availability|availability of data|data sharing/i),
    contrib: byType('fn[fn-type="con"], sec[sec-type="author-contributions"]') || pick(/author contribution|contributions/i),
    ethics: byType('sec[sec-type="ethics-statement"]') || pick(/ethic|consent/i),
    acknowledgements: text(xml.querySelector('back > ack')),
  };
}

// Abstract sections from Europe PMC abstractText (uses <h4> headings when structured).
export function abstractSections(html) {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const out = []; let cur = { title: 'Abstract', text: '' };
  for (const node of Array.from(doc.body.childNodes)) {
    if (node.nodeName === 'H4') { if (cur.text.trim()) out.push(cur); cur = { title: node.textContent.trim().replace(/:$/, ''), text: '' }; }
    else cur.text += ' ' + (node.textContent || '');
  }
  if (cur.text.trim()) out.push(cur);
  return out.map(s => ({ title: s.title, text: s.text.replace(/\s+/g, ' ').trim() }));
}

// ---------- OpenAlex researchers ----------
const OA = 'https://api.openalex.org';
export async function searchResearchers(q) {
  const j = await getJSON(`${OA}/authors?search=${encodeURIComponent(q)}&per-page=20`);
  return (j.results || []).map(a => ({
    id: a.id?.split('/').pop(), name: a.display_name, orcid: a.orcid ? a.orcid.split('/').pop() : null,
    works: a.works_count, cites: a.cited_by_count, h: a.summary_stats?.h_index ?? null, i10: a.summary_stats?.i10_index ?? null,
    inst: (a.last_known_institutions || [])[0]?.display_name || '', country: (a.last_known_institutions || [])[0]?.country_code || '',
    topics: (a.topics || []).slice(0, 4).map(t => t.display_name),
  }));
}

export async function getResearcher(id) {
  // Accept an OpenAlex author ID (A…) or an ORCID iD, bare or as a link: people share ORCIDs.
  const raw = String(id || '').trim().replace(/^https?:\/\/(www\.)?orcid\.org\//i, '').replace(/^orcid:/i, '');
  const key = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(raw) ? 'orcid:' + raw.toUpperCase() : raw;
  let a;
  try { a = await getJSON(`${OA}/authors/${key.startsWith('orcid:') ? key : encodeURIComponent(key)}`); }
  catch (e) { if (/404/.test(e.message || '')) throw new Error(key.startsWith('orcid:') ? 'No public research profile was found for this ORCID iD yet.' : 'No researcher was found with this ID. Check the link, or search by name in People.'); throw e; }
  const oid = (a.id || '').split('/').pop();
  const works = await getJSON(`${OA}/works?filter=author.id:${oid}&sort=cited_by_count:desc&per-page=12`);
  const recent = await getJSON(`${OA}/works?filter=author.id:${oid}&sort=publication_date:desc&per-page=12`);
  const mapW = w => ({ title: w.display_name || w.title || '(untitled)', year: w.publication_year, cites: w.cited_by_count,
    doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, pmid: w.ids?.pmid ? w.ids.pmid.split('/').pop() : null,
    pmcid: w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null, retracted: !!w.is_retracted, type: w.type,
    venue: w.primary_location?.source?.display_name || '' });
  return {
    id: oid, name: a.display_name, orcid: a.orcid ? a.orcid.split('/').pop() : null, works: a.works_count, cites: a.cited_by_count,
    h: a.summary_stats?.h_index, i10: a.summary_stats?.i10_index,
    inst: (a.last_known_institutions || []).map(i => i.display_name), topics: (a.topics || []).slice(0, 8).map(t => t.display_name),
    perYear: (a.counts_by_year || []).map(c => ({ year: c.year, cites: c.cited_by_count, works: c.works_count })).sort((x, y) => x.year - y.year),
    top: (works.results || []).map(mapW), recent: (recent.results || []).map(mapW),
  };
}

// Related papers (OpenAlex related_works for a DOI).
export async function relatedPapers(doi) {
  if (!doi) return [];
  const w = await getJSON(`${OA}/works/doi:${encodeURIComponent(doi)}?select=related_works`);
  const ids = (w.related_works || []).slice(0, 8).map(u => u.split('/').pop());
  if (!ids.length) return [];
  const j = await getJSON(`${OA}/works?filter=openalex:${ids.join('|')}&select=id,display_name,doi,ids,publication_year,primary_location,cited_by_count&per-page=8`);
  return (j.results || []).map(x => ({ title: x.display_name, year: x.publication_year, cites: x.cited_by_count,
    doi: x.doi ? x.doi.replace('https://doi.org/', '') : null, pmcid: x.ids?.pmcid ? pmcNorm(x.ids.pmcid) : null,
    pmid: x.ids?.pmid ? x.ids.pmid.split('/').pop() : null, venue: x.primary_location?.source?.display_name || '' }));
}

// Total open-access papers in Europe PMC (a real, live count).
export async function openAccessTotal() {
  const j = await getJSON(`${EPMC}/search?query=${encodeURIComponent('OPEN_ACCESS:y')}&format=json&pageSize=1&resultType=idlist`);
  return j.hitCount;
}

export function articleKeyFromWork(w) { return w.pmcid || (w.pmid ? `MED:${w.pmid}` : w.doi); }

// Best legal open-access copy of a paper (OpenAlex best_oa_location), for papers without Europe PMC full text.
export async function openAccessLink(doi) {
  const w = await getJSON(`${OA}/works/doi:${encodeURIComponent(doi)}?select=open_access,best_oa_location,is_retracted`);
  const loc = w.best_oa_location || {};
  return { pdf: loc.pdf_url || null, landing: loc.landing_page_url || w.open_access?.oa_url || null, license: loc.license || '', status: w.open_access?.oa_status || '',
    host: loc.source?.display_name || '', retracted: !!w.is_retracted };
}

// Reference check for Publish: does this DOI exist, what is it, and is it retracted? (OpenAlex)
export async function checkDoi(doi) {
  try {
    const w = await getJSON(`${OA}/works/doi:${encodeURIComponent(doi)}?select=display_name,publication_year,is_retracted,doi`);
    return { ok: true, title: w.display_name, year: w.publication_year, retracted: !!w.is_retracted };
  } catch (e) { return { ok: false, error: /404/.test(e.message) ? 'DOI not found' : e.message }; }
}

// Auto-listed researchers for a domain: OpenAlex subfield matched by name, top by citations, optional country.
const subfieldCache = new Map();
const tf = id => id === 'ALL' ? 'topics.domain.id:4' : `topics.subfield.id:${id}`;
// Specialties whose OpenAlex subfield name differs from ours (checked against OpenAlex /subfields, 2026-11-27).
const SUBFIELD_MAP = { 'Physiotherapy & Rehabilitation': { id: '3612|2742', name: 'Physical Therapy, Sports Therapy and Rehabilitation + Rehabilitation' },
  'Sports physiotherapy': { id: '3612|2732', name: 'Physical Therapy, Sports Therapy and Rehabilitation + Orthopedics and Sports Medicine' },
  'Sports science': { id: '3612|2732|2737', name: 'Sports therapy, Sports medicine and Physiology (medical)' },
  'Sports & Exercise medicine': { id: '2732', name: 'Orthopedics and Sports Medicine' } };
export async function domainResearchers(label, country = '') {
  let sf = label === 'All fields' ? { id: 'ALL', name: 'Health Sciences (all fields)' } : SUBFIELD_MAP[label] || subfieldCache.get(label);
  if (sf === undefined) {
    const j = await getJSON(`${OA}/subfields?search=${encodeURIComponent(label.split(/[(&/]/)[0].trim())}&select=id,display_name&per-page=1`);
    sf = j.results?.[0] ? { id: j.results[0].id.split('/').pop(), name: j.results[0].display_name } : null;
    subfieldCache.set(label, sf);
  }
  if (!sf) return { subfield: null, list: [] };
  const f = tf(sf.id) + (country ? `,last_known_institutions.country_code:${country}` : '');
  const j = await getJSON(`${OA}/authors?filter=${f}&sort=cited_by_count:desc&per-page=24&select=id,display_name,orcid,works_count,cited_by_count,summary_stats,last_known_institutions,topics`);
  return { subfield: sf, total: j.meta?.count || 0, list: (j.results || []).map(a => ({ id: a.id.split('/').pop(), name: a.display_name, orcid: a.orcid ? a.orcid.split('/').pop() : null,
    works: a.works_count, cites: a.cited_by_count, h: a.summary_stats?.h_index, inst: a.last_known_institutions?.[0]?.display_name || '', country: a.last_known_institutions?.[0]?.country_code || '',
    topics: (a.topics || []).slice(0, 3).map(t => t.display_name) })) };
}

// ---------- map data (OpenAlex) ----------
export async function getSubfield(label) {
  if (label === 'All fields') return { id: 'ALL', name: 'Health Sciences (all fields)' };
  if (SUBFIELD_MAP[label]) return SUBFIELD_MAP[label];
  let sf = subfieldCache.get(label);
  if (sf === undefined) {
    const j = await getJSON(`${OA}/subfields?search=${encodeURIComponent(label.split(/[(&/]/)[0].trim())}&select=id,display_name&per-page=1`);
    sf = j.results?.[0] ? { id: j.results[0].id.split('/').pop(), name: j.results[0].display_name } : null;
    subfieldCache.set(label, sf);
  }
  return sf;
}
// DOAJ: Directory of Open Access Journals. Everything indexed is open access by definition. Public, CORS-enabled.
const DOAJ = 'https://doaj.org/api/v3';
export async function searchDOAJ(query, { page = 1, pageSize = 30 } = {}) {
  const q = (query && query.trim()) || 'physiotherapy OR "sports science" OR rehabilitation';
  const j = await getJSON(`${DOAJ}/search/articles/${encodeURIComponent(q)}?page=${page}&pageSize=${pageSize}&sort=created_date:desc`);
  const items = (j.results || []).map(r => {
    const b = r.bibjson || {};
    const ids = b.identifier || [];
    const doi = (ids.find(i => i.type === 'doi') || {}).id || null;
    const link = (b.link || []).find(l => l.type === 'fulltext') || (b.link || [])[0] || {};
    return { id: r.id, title: b.title || 'Untitled', journal: b.journal?.title || '', year: b.year || '',
      authors: (b.author || []).map(a => a.name).filter(Boolean), abstract: b.abstract || '',
      keywords: b.keywords || [], doi, url: link.url || (doi ? `https://doi.org/${doi}` : ''),
      pmcid: (ids.find(i => i.type === 'pmcid') || {}).id || null, pmid: (ids.find(i => i.type === 'pmid') || {}).id || null };
  });
  return { total: j.total || 0, page: j.page || page, items };
}
// ClinicalTrials.gov (US National Library of Medicine registry, public domain, CORS-enabled): trials in progress
// and completed, e.g. physiotherapy, rehabilitation and sports-medicine interventions.
export async function searchTrials(query, { pageSize = 25 } = {}) {
  const q = (query && query.trim()) || 'physiotherapy OR rehabilitation OR "sports medicine"';
  const f = 'NCTId,BriefTitle,OverallStatus,Phase,StudyType,Condition,InterventionName,StartDate,LeadSponsorName,BriefSummary,EnrollmentCount,LocationCountry';
  const j = await getJSON(`https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(q)}&pageSize=${pageSize}&sort=LastUpdatePostDate:desc&countTotal=true&fields=${f}`);
  const items = (j.studies || []).map(st => {
    const p = st.protocolSection || {};
    return { id: p.identificationModule?.nctId, title: p.identificationModule?.briefTitle || 'Untitled trial', status: (p.statusModule?.overallStatus || '').replace(/_/g, ' ').toLowerCase(),
      start: p.statusModule?.startDateStruct?.date || '', phase: (p.designModule?.phases || []).join(', ').replace(/_/g, ' '), type: (p.designModule?.studyType || '').toLowerCase(),
      enrolment: p.designModule?.enrollmentInfo?.count || null, conditions: p.conditionsModule?.conditions || [],
      interventions: (p.armsInterventionsModule?.interventions || []).map(x => x.name).filter(Boolean),
      sponsor: p.sponsorCollaboratorsModule?.leadSponsor?.name || '', summary: p.descriptionModule?.briefSummary || '',
      countries: [...new Set((p.contactsLocationsModule?.locations || []).map(l => l.country).filter(Boolean))] };
  });
  return { total: j.totalCount || items.length, items };
}
// Zenodo (CERN open repository): open-access publications only (access_right:open), each with its licence.
// Zenodo treats words as OR by default (a 6-word query matched 2.3 million records); require every
// meaningful word unless the query already uses operators or quotes.
const ZSTOP = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'and', 'or', 'with', 'by', 'at', 'from', 'is', 'are', 'vs', 'versus']);
export function zenodoQ(q) {
  q = String(q || '').trim();
  if (!q || /["()]|\b(AND|OR|NOT)\b|[+:]/.test(q)) return q;
  const w = q.split(/\s+/).filter(x => x.length > 1 && !ZSTOP.has(x.toLowerCase())).map(x => '+' + x.replace(/[^\p{L}\p{N}-]/gu, '')).filter(x => x.length > 1);
  return w.length ? w.join(' ') : q;
}
export async function searchZenodo(query, { size = 25, page = 1 } = {}) {
  const q = (query && query.trim()) || 'physiotherapy OR "sports science" OR rehabilitation';
  // Zenodo (InvenioRDM) rejects size > 25 for unauthenticated requests with HTTP 400; clamp and page for more.
  const j = await getJSON(`https://zenodo.org/api/records?q=${encodeURIComponent(`(${zenodoQ(q)}) AND access_right:open`)}&size=${Math.min(25, size)}&page=${page}&type=publication&sort=mostrecent`);
  const items = (j.hits?.hits || []).map(r => {
    const m = r.metadata || {};
    return { id: String(r.id), title: m.title || 'Untitled', authors: (m.creators || []).map(c => c.name).filter(Boolean), year: (m.publication_date || '').slice(0, 4),
      journal: m.journal?.title || `Zenodo · ${m.resource_type?.title || 'publication'}`, abstract: (m.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      keywords: m.keywords || [], doi: r.doi || null, url: r.links?.self_html || '', license: m.license?.id || '' };
  });
  return { total: j.hits?.total || items.length, items };
}
// medRxiv preprints in sports medicine, rehabilitation & physical therapy, and orthopedics (local copy in the backend).
export async function searchMedrxiv(query, { page = 1 } = {}) {
  if (!CONFIG.apiUrl) throw new Error('medRxiv needs the Evidara backend');
  return getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/medrxiv?q=${encodeURIComponent((query || '').trim())}&page=${page}`);
}
// Curated open-access journals (each checked in OpenAlex as open access; most also listed in DOAJ).
export const SPORTS_JOURNALS = [
  ['S2764939095', 'BMJ Open Sport & Exercise Medicine'], ['S2736513330', 'Sports Medicine – Open'], ['S4210180255', 'Frontiers in Sports and Active Living'],
  ['S2485047394', 'Journal of Sport and Health Science'], ['S2755168269', 'Orthopaedic Journal of Sports Medicine'], ['S4210191135', 'BMC Sports Science, Medicine and Rehabilitation'],
  ['S3207227496', 'Journal of the International Society of Sports Nutrition'], ['S48088588', 'Biology of Sport'], ['S2737250551', 'Journal of Functional Morphology and Kinesiology'],
  ['S67319095', 'Journal of Exercise Science & Fitness'], ['S4210198904', 'Translational Sports Medicine'], ['S18135458', 'European Journal of Sport Science'],
  ['S2764675490', 'Open Access Journal of Sports Medicine'], ['S4210193185', 'Sports Medicine and Health Science'], ['S2764899391', 'International Journal of Exercise Science'],
  ['S10326139', 'Journal of Human Sport and Exercise'], ['S143305869', 'Journal of Athletic Training'],
  ['S14544163', 'Medicine & Science in Sports & Exercise'], ['S95965737', 'Journal of Sports Sciences'], ['S205145379', 'European Journal of Applied Physiology'],
  ['S26699211', 'International Journal of Sports Medicine'], ['S2502187214', 'Int. Journal of Sports Physiology & Performance'], ['S199863227', 'Scand. Journal of Medicine & Science in Sports'],
  ['S101036573', 'Exercise and Sport Sciences Reviews'], ['S4210211542', 'German Journal of Exercise and Sport Research'], ['S22368165', 'J. Sports Medicine and Physical Fitness'], ['S65425268', 'Journal of Electromyography and Kinesiology'],
  // Strength & conditioning, performance, biomechanics and sports-medicine journals (OpenAlex source IDs, verified).
  ['S150708336', 'Journal of Strength and Conditioning Research'], ['S108806340', 'Strength and Conditioning Journal'],
  ['S150894996', 'Journal of Science and Medicine in Sport'], ['S137994755', 'Sports Medicine'], ['S154904565', 'American Journal of Sports Medicine'],
  ['S51654951', 'Knee Surgery, Sports Traumatology, Arthroscopy'], ['S33049603', 'Int. Journal of Sports Science & Coaching'],
  ['S62595639', 'Sports Biomechanics'], ['S19745436', 'Journal of Applied Biomechanics'], ['S96031117', 'Isokinetics and Exercise Science'],
  ['S127321891', 'Journal of Sports Science and Medicine'], ['S138433285', 'Journal of Sport Rehabilitation'], ['S128968821', 'Research Quarterly for Exercise and Sport'],
  ['S86871763', 'Sports Health'], ['S19541889', 'Clinical Journal of Sport Medicine'], ['S52732750', 'Frontiers in Physiology'],
  // Kinesiology, exercise physiology and sport-psychology journals (OpenAlex source IDs, verified).
  ['S128560994', 'Journal of Human Kinetics'], ['S131954271', 'Psychology of Sport and Exercise'], ['S83692137', 'Pediatric Exercise Science'],
  ['S25740861', 'Research in Sports Medicine'], ['S4210208891', 'Journal of Science in Sport and Exercise'], ['S14216896', 'Sport Sciences for Health'],
  ['S173941543', 'Applied Physiology, Nutrition, and Metabolism'], ['S25288619', 'Journal of Sport and Exercise Psychology'], ['S49185410', 'Journal of Aging and Physical Activity'],
];
export const PHYSIO_JOURNALS = [
  ['S2764559620', 'International Journal of Sports Physical Therapy'], ['S99546260', 'Journal of Physiotherapy'], ['S4210231741', 'Archives of Physiotherapy'],
  ['S2764528145', 'South African Journal of Physiotherapy'], ['S7991734', 'Hong Kong Physiotherapy Journal'], ['S4210211889', 'Physiotherapy Quarterly'],
  ['S2764837154', 'Journal of Exercise Rehabilitation'], ['S194730835', 'Chiropractic & Manual Therapies'], ['S125166392', 'Journal of Physical Therapy Science'],
];
// Subscription and open physiotherapy / rehabilitation journals: titles and abstracts are public metadata (OpenAlex,
// from the publishers' own deposits); Evidara shows them with full credit and links to the publisher, and looks for a
// legal free copy. It never bypasses a paywall.
export const PHYSIO_PLUS = [
  ['S7609525', 'Journal of Orthopaedic & Sports Physical Therapy (JOSPT)'], ['S4210185354', 'Physical Therapy (PTJ)'], ['S111121700', 'Physiotherapy'],
  ['S177614173', 'Physiotherapy Theory and Practice'], ['S4210206556', 'Musculoskeletal Science and Practice'], ['S126555207', 'Clinical Rehabilitation'],
  ['S110924429', 'Archives of Physical Medicine and Rehabilitation'], ['S12843020', 'Disability and Rehabilitation'], ['S136578784', 'British Journal of Sports Medicine'],
  ['S27861859', 'Physical Therapy in Sport'], ['S27091128', 'Journal of Hand Therapy'], ['S4210232398', 'Journal of Neurologic Physical Therapy'],
  ['S78230319', 'Pediatric Physical Therapy'], ['S25660060', 'Brazilian Journal of Physical Therapy'], ['S4210192541', 'Physiotherapy Canada'],
  ['S59840410', 'European Journal of Physical and Rehabilitation Medicine'], ['S188577799', 'Journal of Rehabilitation Medicine'], ['S137284937', 'American Journal of Physical Medicine & Rehabilitation'],
  ['S46247591', 'PM&R'], ['S190625828', 'Journal of Manual & Manipulative Therapy'], ['S99985186', 'Journal of Bodywork and Movement Therapies'],
  ['S172146955', 'Physiotherapy Research International'], ['S74384676', 'Clinical Biomechanics'], ['S156006901', 'Gait & Posture'], ['S4873485', 'Neurorehabilitation and Neural Repair'], ['S159316321', 'Manual Therapy'],
];
// Every physio / rehab / sports journal above (open and subscription), newest first, with abstracts. page: 1-based.
// OpenAlex paging: page numbers stop at 10,000 records; a cursor (deep pulls) has no ceiling.
const oaPg = (page, cursor) => cursor ? `&cursor=${encodeURIComponent(cursor)}` : `&page=${page}`;
export function physioAllWorks(query = '', { page = 1, perPage = 25, cursor = '' } = {}) {
  const ids = [...PHYSIO_JOURNALS, ...PHYSIO_PLUS].map(x => x[0]).join('|');
  const qs = query ? `&search=${encodeURIComponent(query)}` : '';
  return getJSON(`${OA_HOST}/works?filter=primary_location.source.id:${ids},type:article|review${qs}&sort=publication_date:desc&per-page=${perPage}${oaPg(page, cursor)}&select=id,display_name,doi,ids,publication_year,publication_date,primary_location,best_oa_location,open_access,authorships,cited_by_count,type,abstract_inverted_index`);
}
// Physiotherapy & movement science across ALL journals (open + subscription), by OpenAlex's own topic classification
// rather than a journal list: any topic in the subfields Physical Therapy, Sports Therapy & Rehabilitation (3612),
// Orthopedics & Sports Medicine (2732) and Complementary & Manual Therapy (3603) — ~4.1M works — and, separately, the
// biomechanics topics (lower-extremity, sports, and general biomechanics; ~0.5M). Subscription records show public
// metadata + abstract with credit; full text opens free only where a legal open copy exists (never bypassed).
export const MOVE_SCOPES = { movesci: 'topics.subfield.id:3612|2732|3603', biomech: 'topics.id:T11018|T12677|T13752' };
export function moveSciWorks(scope, query = '', { page = 1, perPage = 25, cursor = '' } = {}) {
  const qs = query ? `&search=${encodeURIComponent(query)}` : '';
  return getJSON(`${OA_HOST}/works?filter=${MOVE_SCOPES[scope] || MOVE_SCOPES.movesci}${qs}&sort=publication_date:desc&per-page=${perPage}${oaPg(page, cursor)}&select=id,display_name,doi,ids,publication_year,publication_date,primary_location,best_oa_location,open_access,authorships,cited_by_count,type,abstract_inverted_index`);
}
// Pharmacology & general-medicine journals. These are mostly subscription (NEJM, Lancet, BMJ): titles and abstracts
// are public metadata shown with credit; full text opens free where a legal open copy exists, else at the publisher.
export const PHARMA_JOURNALS = [
  ['S132108250', 'Frontiers in Pharmacology'], ['S161680845', 'Pharmacological Reviews'], ['S83493678', 'Pharmacology & Therapeutics'], ['S55107261', 'British Journal of Pharmacology'],
  ['S13842274', 'British Journal of Clinical Pharmacology'], ['S102125482', 'J. Pharmacology & Experimental Therapeutics'], ['S145039780', 'Drug Metabolism and Disposition'], ['S186543748', 'Nature Reviews Drug Discovery'],
  ['S2736993989', 'Acta Pharmaceutica Sinica B'], ['S62468778', 'New England Journal of Medicine'], ['S49861241', 'The Lancet'], ['S4393917726', 'BMJ'], ['S79054089', 'BMJ Open'], ['S197939330', 'PLoS Medicine'],
];
export async function journalWorks(list, query = '', { perPage = 30, oa = true, page = 1, cursor = '' } = {}) {
  const ids = list.map(x => x[0]).join('|');
  const qs = query ? `&search=${encodeURIComponent(query)}` : '';
  return getJSON(`${OA_HOST}/works?filter=primary_location.source.id:${ids}${oa ? ',is_oa:true' : ',type:article|review'}${qs}&sort=publication_date:desc&per-page=${perPage}${oaPg(page, cursor)}&select=id,display_name,doi,ids,publication_year,publication_date,primary_location,best_oa_location,open_access,authorships,cited_by_count,type,abstract_inverted_index`);
}
// Sports physiotherapy & rehabilitation: the journals that publish sports-injury prevention, rehab, return-to-sport,
// manual therapy and clinical sports-biomechanics work (OpenAlex source IDs, each already verified in the lists above).
export const SPORTS_PT_JOURNALS = [
  ['S2764559620', 'International Journal of Sports Physical Therapy'], ['S7609525', 'Journal of Orthopaedic & Sports Physical Therapy (JOSPT)'],
  ['S27861859', 'Physical Therapy in Sport'], ['S86871763', 'Sports Health'], ['S138433285', 'Journal of Sport Rehabilitation'],
  ['S143305869', 'Journal of Athletic Training'], ['S4210206556', 'Musculoskeletal Science and Practice'], ['S190625828', 'Journal of Manual & Manipulative Therapy'],
  ['S2764939095', 'BMJ Open Sport & Exercise Medicine'], ['S4210191135', 'BMC Sports Science, Medicine and Rehabilitation'], ['S2764837154', 'Journal of Exercise Rehabilitation'],
  ['S136578784', 'British Journal of Sports Medicine'], ['S19541889', 'Clinical Journal of Sport Medicine'], ['S4210198904', 'Translational Sports Medicine'],
  ['S74384676', 'Clinical Biomechanics'], ['S156006901', 'Gait & Posture'], ['S4210185354', 'Physical Therapy (PTJ)'],
  // More sports-physiotherapy, rehabilitation and clinical-biomechanics journals (OpenAlex IDs already verified in the lists above).
  ['S150894996', 'Journal of Science and Medicine in Sport'], ['S199863227', 'Scand. Journal of Medicine & Science in Sports'],
  ['S154904565', 'American Journal of Sports Medicine'], ['S51654951', 'Knee Surgery, Sports Traumatology, Arthroscopy'],
  ['S25740861', 'Research in Sports Medicine'], ['S65425268', 'Journal of Electromyography and Kinesiology'],
  ['S99985186', 'Journal of Bodywork and Movement Therapies'], ['S159316321', 'Manual Therapy'],
  ['S172146955', 'Physiotherapy Research International'], ['S110924429', 'Archives of Physical Medicine and Rehabilitation'],
];
// Grey literature: theses & dissertations, preprints and reports — work that is real and citable but not
// peer-reviewed journal articles (OpenAlex, type-filtered, CC0 metadata). Each scope sets the default query
// (used when no user search is given). Scopes let one feed cover sports and another cover every physiotherapy field.
const SPORTS_GREY_Q = '"sports medicine" OR "sports physiotherapy" OR "sports physical therapy" OR "sports biomechanics" OR "strength and conditioning" OR "athletic performance" OR "exercise rehabilitation" OR "sports injury"';
// Every physiotherapy sub-specialty: musculoskeletal, neurological, cardiorespiratory, paediatric, geriatric,
// women's/pelvic health, oncology rehab, vestibular, manual therapy and sports physiotherapy.
const PHYSIO_GREY_Q = '"physiotherapy" OR "physical therapy" OR "musculoskeletal physiotherapy" OR "neurological physiotherapy" OR "neurorehabilitation" OR "cardiorespiratory physiotherapy" OR "pulmonary rehabilitation" OR "paediatric physiotherapy" OR "pediatric physical therapy" OR "geriatric physiotherapy" OR "pelvic floor" OR "women\'s health physiotherapy" OR "vestibular rehabilitation" OR "sports physiotherapy" OR "manual therapy" OR "rehabilitation"';
export const GREY_SCOPES = { sports: SPORTS_GREY_Q, physio: PHYSIO_GREY_Q };
export async function searchGreyLit(query = '', { perPage = 30, page = 1, scope = 'sports', cursor = '' } = {}) {
  const q = (query && query.trim()) || GREY_SCOPES[scope] || SPORTS_GREY_Q;
  return getJSON(`${OA_HOST}/works?search=${encodeURIComponent(q)}&filter=type:dissertation|preprint|report&sort=publication_date:desc&per-page=${perPage}${oaPg(page, cursor)}&select=id,display_name,doi,ids,publication_year,publication_date,primary_location,best_oa_location,open_access,authorships,cited_by_count,type,abstract_inverted_index`);
}
// ---------- More open databases ----------
const stripTags = t => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const ccBy = 'http://creativecommons.org/licenses/by/4.0/';
const DEFAULT_Q = 'physiotherapy OR "sports medicine" OR rehabilitation';
// OpenAIRE Graph (EU open-science graph, CC BY), Graph API v2: open-access publications only. Fast (~1 s).
const OAIRE = 'https://api.openaire.eu/graph/v2/researchProducts';
export async function searchOpenAIRE(query, { size = 25 } = {}) {
  const q = (query && query.trim()) || DEFAULT_Q;
  const j = await getJSON(`${OAIRE}?search=${encodeURIComponent(q)}&type=publication&bestOpenAccessRightLabel=OPEN&pageSize=${size}&sortBy=${encodeURIComponent('publicationDate DESC')}`);
  const items = (j.results || []).map(r => {
    const doi = ((r.pids || []).find(p => p.scheme === 'doi') || {}).value || null;
    const inst = (r.instances || []).flatMap(i => i.urls || []);
    return { id: doi || r.id, doi, title: stripTags(r.mainTitle || 'Untitled'), authors: (r.authors || []).map(a => a.fullName).filter(Boolean),
      year: String(r.publicationDate || '').slice(0, 4), date: r.publicationDate || '', journal: r.container?.name || r.publisher || 'OpenAIRE',
      abstract: stripTags((r.descriptions || []).join(' ')), keywords: (r.subjects || []).map(x => x.subject?.value).filter(Boolean).slice(0, 6),
      url: doi ? `https://doi.org/${doi}` : (inst[0] || '') };
  });
  return { total: j.header?.numFound || items.length, items };
}
// PLOS (every article CC BY).
export async function searchPLOS(query, { rows = 25, start = 0 } = {}) {
  const q = (query && query.trim()) || 'physiotherapy OR "sports medicine" OR "exercise"';
  const j = await getJSON(`https://api.plos.org/search?q=${encodeURIComponent(`everything:(${q.replace(/[\\:]/g, ' ')})`)}&fq=doc_type:full&rows=${rows}&start=${start}&sort=${encodeURIComponent('publication_date desc')}&fl=id,title_display,journal,publication_date,author_display,abstract,article_type`);
  const items = (j.response?.docs || []).map(d => ({ id: d.id, doi: d.id, title: stripTags(d.title_display), journal: d.journal || 'PLOS', year: String(d.publication_date || '').slice(0, 4), date: String(d.publication_date || '').slice(0, 10),
    authors: d.author_display || [], abstract: stripTags((d.abstract || []).join(' ')), keywords: d.article_type ? [d.article_type] : [], url: `https://doi.org/${d.id}`, license: 'CC BY' }));
  return { total: j.response?.numFound || 0, items };
}
// Crossref, limited to journal articles published under CC BY 4.0 (so every one is open).
export async function searchCrossrefCC(query, { rows = 25, offset = 0 } = {}) {
  const q = (query && query.trim()) || 'physiotherapy sports medicine rehabilitation';
  const j = await getJSON(`https://api.crossref.org/works?query=${encodeURIComponent(q)}&filter=license.url:${encodeURIComponent(ccBy)},type:journal-article&rows=${rows}&offset=${offset}&sort=published&order=desc&select=DOI,title,container-title,published,author,abstract,URL`);
  const items = (j.message?.items || []).map(w => ({ id: w.DOI, doi: w.DOI, title: stripTags((w.title || [])[0] || 'Untitled'), journal: (w['container-title'] || [])[0] || 'Crossref',
    year: String((w.published?.['date-parts'] || [[]])[0][0] || ''), date: (w.published?.['date-parts'] || [[]])[0].join('-'), authors: (w.author || []).map(a => [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean),
    abstract: stripTags(w.abstract), keywords: [], url: `https://doi.org/${w.DOI}`, license: 'CC BY 4.0' }));
  return { total: j.message?.['total-results'] || 0, items };
}

// ---------- Research-data repositories (datasets) ----------
// Harvard Dataverse was removed from the search list: its WAF blocks all datacenter egress (the direct browser
// call AND the Cloudflare Worker both get 301 -> support.../status -> 403 Access Denied), so no proxy can fetch
// it. Its datasets (DOI prefix 10.7910/DVN, publisher "Harvard Dataverse") remain searchable via the DataCite feed.
// Figshare — public search API, CORS-enabled (open datasets, figures and supplementary files with a DOI).
export async function searchFigshare(query, { perPage = 50, page = 1 } = {}) {
  const q = (query && query.trim()) || 'physiotherapy rehabilitation sports';
  const r = await fetch('https://api.figshare.com/v2/articles/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ search_for: q, page, page_size: perPage, order: 'published_date', order_direction: 'desc' }) });
  const arr = await r.json().catch(() => []);
  const items = (Array.isArray(arr) ? arr : []).map(d => ({ id: d.doi || String(d.id), title: d.title || 'Dataset', authors: [], year: String(d.published_date || '').slice(0, 4),
    journal: 'Figshare', abstract: '', doi: d.doi || null, url: d.url_public_html || d.url || (d.doi ? `https://doi.org/${d.doi}` : ''), dataset: true }));
  return { total: items.length, items };
}
// Dryad — research-data repository, proxied through the Evidara backend (Dryad sends no CORS header).
export async function searchDryad(query, { page = 1 } = {}) {
  if (!CONFIG.apiUrl) throw new Error('Dryad needs the Evidara backend');
  const j = await getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/dryad?q=${encodeURIComponent((query || '').trim())}&page=${page}`);
  return { items: (j.items || []).map(x => ({ ...x, dataset: true })) };
}
// Semantic Scholar — proxied through the backend with the owner's S2 key (free). Returns nothing until the key is set.
export async function searchS2(query, { size = 50, page = 1 } = {}) {
  if (!CONFIG.apiUrl) return { items: [] };
  const j = await getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/s2?q=${encodeURIComponent((query || '').trim())}&size=${size}&offset=${(page - 1) * size}`);
  return { items: j.items || [] };
}
// DataCite — research datasets (CC0 metadata). Public API, keyless, CORS-enabled. publisher can be a string or {name}.
export async function searchDataCite(query, { page = 1, size = 50 } = {}) {
  const q = (query && query.trim()) || 'rehabilitation';
  const j = await getJSON(`https://api.datacite.org/dois?query=${encodeURIComponent(q)}&page%5Bnumber%5D=${page}&page%5Bsize%5D=${size}`);
  const items = (j.data || []).map(d => { const a = d.attributes || {}; const doi = String(a.doi || d.id || '').toLowerCase();
    const title = (a.titles && a.titles[0] && a.titles[0].title) || 'Dataset';
    const desc = (a.descriptions && a.descriptions[0] && a.descriptions[0].description) || '';
    const pub = a.publisher && typeof a.publisher === 'object' ? (a.publisher.name || '') : (a.publisher || '');
    return { id: doi || d.id, title: String(title).replace(/\s+/g, ' ').trim(), authors: (a.creators || []).map(c => c.name || [c.givenName, c.familyName].filter(Boolean).join(' ')).filter(Boolean),
      year: String(a.publicationYear || '').slice(0, 4), journal: pub || 'DataCite', abstract: String(desc).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      doi: doi || null, url: doi ? `https://doi.org/${doi}` : (a.url || ''), dataset: true }; });
  return { total: j.meta?.total || items.length, items };
}
// EU Open Data Portal (data.europa.eu) — CKAN search, keyless, CORS-enabled. Title/notes can be plain strings or
// multilingual objects. Open government/research datasets (health, research, environment…).
export async function searchEuOpenData(query, { page = 1, size = 50 } = {}) {
  const q = (query && query.trim()) || 'health';
  const j = await getJSON(`https://data.europa.eu/api/hub/search/ckan/package_search?q=${encodeURIComponent(q)}&rows=${size}&start=${(page - 1) * size}`);
  const pickLang = v => typeof v === 'string' ? v : (v && (v.en || v[Object.keys(v)[0]])) || '';
  const items = (j.result?.results || []).map(d => {
    const title = pickLang(d.title) || 'Dataset'; const notes = pickLang(d.notes);
    const org = d.organization ? (pickLang(d.organization.title) || d.organization.name || '') : '';
    return { id: d.id || d.name, title: String(title).replace(/\s+/g, ' ').trim(), authors: org ? [org] : [], year: String(d.metadata_created || '').slice(0, 4),
      journal: 'EU Open Data Portal', abstract: String(notes).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), doi: null,
      url: d.id ? `https://data.europa.eu/data/datasets/${encodeURIComponent(d.id)}?locale=en` : (d.url || ''), dataset: true }; });
  return { total: j.result?.count || items.length, items };
}
// J-STAGE (Japan Science & Technology Agency) — proxied through the backend (no CORS). Articles, free with attribution.
export async function searchJStage(query, { page = 1 } = {}) {
  if (!CONFIG.apiUrl) throw new Error('J-STAGE needs the Evidara backend');
  const j = await getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/jstage?q=${encodeURIComponent((query || '').trim())}&page=${page}`);
  return { items: j.items || [] };
}
// HAL (Hyper Articles en Ligne) — France's national open archive: articles, theses, proceedings, preprints, book
// chapters. Keyless Solr API, CORS-enabled. title_s/abstract_s are arrays; docType_s maps to a kind label.
export async function searchHAL(query, { rows = 30, page = 1 } = {}) {
  const q = (query && query.trim()) || 'rehabilitation';
  const fl = 'title_s,authFullName_s,producedDateY_i,uri_s,doiId_s,journalTitle_s,abstract_s,docType_s';
  const j = await getJSON(`https://api.archives-ouvertes.fr/search/?q=${encodeURIComponent(q)}&rows=${rows}&start=${(page - 1) * rows}&sort=${encodeURIComponent('producedDateY_i desc')}&fl=${encodeURIComponent(fl)}&wt=json`);
  const first = v => Array.isArray(v) ? v[0] : v;
  const kind = { THESE: 'Thesis', HDR: 'Thesis', COMM: 'Conference paper', POSTER: 'Poster', OUV: 'Book', COUV: 'Book chapter', REPORT: 'Report', MEM: 'Dissertation' };
  const r = j.response || {};
  const items = (r.docs || []).map(d => { const doi = (d.doiId_s || '').toLowerCase() || null;
    return { id: doi || d.uri_s, title: first(d.title_s) || 'Untitled', authors: (d.authFullName_s || []).slice(0, 12),
      year: String(d.producedDateY_i || ''), journal: first(d.journalTitle_s) || kind[d.docType_s] || 'HAL',
      abstract: String(first(d.abstract_s) || '').replace(/\s+/g, ' ').trim(), doi, url: doi ? `https://doi.org/${doi}` : (d.uri_s || '') }; });
  return { total: r.numFound || items.length, items };
}
// arXiv e-prints — proxied through the backend (arXiv's export API sends no CORS header). Preprints.
export async function searchArxiv(query, { page = 1 } = {}) {
  if (!CONFIG.apiUrl) throw new Error('arXiv needs the Evidara backend');
  const j = await getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/arxiv?q=${encodeURIComponent((query || '').trim())}&page=${page}`);
  return { items: j.items || [] };
}
// ERIC (Education Resources Information Center, US Dept of Education) — 2.1M+ education-research records (journal
// articles EJ… and reports/documents ED…). Keyless public API, CORS-enabled; many records link out to a free full text.
export async function searchERIC(query, { rows = 50, page = 1 } = {}) {
  const q = (query && query.trim()) || 'education';
  const first = v => Array.isArray(v) ? v[0] : v;
  const j = await getJSON(`https://api.ies.ed.gov/eric/?search=${encodeURIComponent(q)}&format=json&rows=${rows}&start=${(page - 1) * rows}&fields=${encodeURIComponent('id,title,author,source,publicationdateyear,description,url')}`);
  const r = j.response || {};
  const items = (r.docs || []).map(d => ({ id: String(d.id || ''), title: first(d.title) || 'Untitled',
    authors: Array.isArray(d.author) ? d.author.slice(0, 12) : (d.author ? [d.author] : []), year: String(d.publicationdateyear || ''),
    journal: first(d.source) || 'ERIC', abstract: String(first(d.description) || '').replace(/\s+/g, ' ').trim(),
    doi: null, url: d.url || `https://eric.ed.gov/?id=${encodeURIComponent(d.id)}` }));
  return { total: r.numFound || items.length, items };
}
// CORE (core.ac.uk) — the largest open-access aggregator (290M+ works). api.core.ac.uk needs a Bearer key and sends
// no CORS header, so it is proxied through the backend with the owner's free CORE_API_KEY. DORMANT (returns nothing)
// until that key is set on the worker — exactly like Semantic Scholar. Set it with: wrangler secret put CORE_API_KEY
export async function searchCORE(query, { size = 50, page = 1 } = {}) {
  if (!CONFIG.apiUrl) return { items: [] };
  const j = await getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/core?q=${encodeURIComponent((query || '').trim())}&size=${size}&offset=${(page - 1) * size}`);
  return { items: j.items || [] };
}

// ---------- Search all databases at once (merged, de-duplicated) ----------
// Study design from title + abstract, so items from every source can be grouped the same way.
// `src` = the database(s) a record came from: a ClinicalTrials.gov record is a registration, not a results paper.
// When the title names its own design ("…: a prospective cohort study"), that wins over words in the abstract.
const TITLE_DESIGN = [
  [/meta-?analys|systematic (and \w+ )?review|umbrella review/, 'Systematic review / meta-analysis'],
  [/scoping review|narrative review|literature review|critical review/, 'Review'],
  [/consensus statement|position statement|clinical practice guidelines?|delphi consensus|^guidelines? (for|on)\b|: (a |an )?(clinical |evidence-based )?guideline\b|recommendations (from|of) (the|an?) /, 'Guideline / consensus'],
  [/study protocol|trial protocol|review protocol|protocol for (a|an|the) (randomi[sz]ed|prospective|multi|systematic|scoping|cluster|pilot|feasibility|mixed|qualitative|cohort|longitudinal|controlled|clinical|observational|study|trial)|: (a |the )?(study |trial )?protocol$/, 'Protocol'],
  [/randomi[sz]ed|\brct\b/, 'Randomised trial'],
  [/case[-–\s]?control/, 'Case-control'],
  [/cohort|longitudinal study/, 'Cohort / longitudinal'],
  [/cross[-–\s]?sectional(?! area)/, 'Cross-sectional / survey'],
  [/case report|case series/, 'Case report / series'],
  [/\ba review\b|: review$|current concepts/, 'Review'],
  [/qualitative/, 'Qualitative'],
];
export function designOf(text, src = '', title = '') {
  const tt = String(title || '').toLowerCase();
  if (tt && !/clinicaltrials\.gov/i.test(src) && !/^\s*(editorial|commentary|comment on|letter|reply|response to|correspondence)\b/.test(tt)) for (const [re, d] of TITLE_DESIGN) if (re.test(tt)) return d;
  const raw = String(text || ''), t = raw.toLowerCase();
  const head = t.slice(0, 160);
  if (/clinicaltrials\.gov/i.test(src)) return 'Trial registration';
  if (/^\s*(editorial|commentary|editorial commentary|invited commentary|letter to the editor|letter:|reply\b|response to|correspondence|comment on|erratum|correction to)\b/.test(head)) return 'Editorial / commentary';
  if (/meta-?analys|systematic review|umbrella review/.test(t)) return 'Systematic review / meta-analysis';
  if (/randomi[sz]ed|randomly (assigned|allocated|divided|distributed)|random (number table|allocation|assignment)|controlled trial\b|\brct\b/.test(t)) return 'Randomised trial';
  if (/case[-–]?control/.test(t)) return 'Case-control';
  if (/cohort|longitudinal|prospective|retrospective|follow-?up study/.test(t)) return 'Cohort / longitudinal';
  if (/cross[-–]?sectional(?! area)|survey|questionnaire/.test(t)) return 'Cross-sectional / survey';
  if (/case report|case series|\bwe (present|report|describe) (a|an|the|two|three) (rare |unusual |unique )?(case|patient)|\ba case of\b|\ba case is (reported|presented|described)/.test(t)) return 'Case report / series';
  if (/scoping review|narrative review|\breview\b|current concepts|an update\b|update article|state of the art|overview of/.test(t)) return 'Review';
  if (/protocol/.test(t)) return 'Protocol';
  if (/guideline|consensus|position statement/.test(t)) return 'Guideline / consensus';
  if (/qualitative|interview|focus group/.test(t)) return 'Qualitative';
  if (/quasi-?experimental|non-?randomi[sz]ed|(control|comparison) group|(experimental|intervention|treatment|training|observation) group|divided into (two|three|four|2|3|4) groups|cross-?over (design|trial|study)|pre-? ?(and|\/|-)? ?post-?(test|intervention)|before and after|pilot (study|trial)|feasibility (study|trial)|single-?arm/.test(t)) return 'Quasi-experimental / controlled study';
  if (/(diagnostic|predictive) (accuracy|value|performance)|sensitivity and specificity|\bauc\b|area under the (roc )?curve|reliability|reproducibility|validity|validation of|psychometric|inter-?rater|intra-?rater|agreement between/.test(t)) return 'Diagnostic / measurement study';
  if (/cadaver|in vitro|\bmice\b|\bmouse\b|\brats?\b|rabbit|porcine|ovine|animal model|biomechanical (study|testing|analysis)|finite element|musculoskeletal model|computer simulation|simulation (study|model)|laborator|(healthy|male|female|recreationally (active|trained)) (volunteers|participants|adults|subjects) (underwent|performed|completed)|\b(volunteers|participants) (underwent|performed|completed) (two|three|four|\d) (testing |experimental )?(sessions|conditions|trials)/.test(t)) return 'Laboratory / experimental';
  if (/incidence|prevalence|epidemiolog|risk factors?|injury surveillance|seasons?\b.*\binjur|registry data|database (study|analysis)|associated with|association between|correlat/.test(t)) return 'Observational (other)';
  if (/\btechnique\b/.test(head.slice(0, 120)) && !/\b(effect|effects|versus|vs\.?|compar)/.test(head.slice(0, 120)) || /surgical technique|technical note|technique (paper|article)|we describe (a|our) (technique|approach)|step-by-step/.test(t)) return 'Technique description';
  if (/^\s*(analysis code|r scripts?|data(set)? (for|from)|supplementary|source data|raw data)/.test(head) || /\bdataset\b.*\b(contains|includes)/.test(t)) return 'Dataset / code';
  return 'Other / not stated';
}
const invAbstract = inv => { if (!inv) return ''; const out = []; for (const [w, pos] of Object.entries(inv)) for (const i of pos) out[i] = w; return out.filter(Boolean).join(' '); };
const normTitle = t => String(t || '').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120);
const STOPW = new Set('a an the of in on for and or to with by at from as is are was were vs versus its their this that'.split(' '));
// Fuzzy identity of a study: its first 12 significant title words (catches the same study in several databases,
// and a preprint with its later published version when the title is unchanged).
export const studyKey = t => normTitle(t).split(' ').filter(w => w && !STOPW.has(w)).slice(0, 12).join(' ');
const decodeEnt = t => String(t || '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
// Relevance gate: the topic expression as a small boolean test. Every top-level AND group needs at least one of its
// OR alternatives in the title or abstract; an alternative matches when all its words appear (plural-tolerant).
// AND / OR / NOT / brackets / "phrases": the merged results are filtered by the whole query, NOT included (boolq.js).
export function relevanceTest(expr) { return B.matcher(expr); }
export function exclusionTest(expr) { return B.excluder(expr); }
// Databases whose own search understands AND, OR, NOT and brackets get the query as written; the others get the
// wanted terms only, so an excluded word is never searched for, and the filter above enforces the rest.
const NATIVE_BOOL = new Set(['epmc', 'pubmed', 'openalex', 'oaall', 'sportsj', 'physioj', 'sportspt', 'movesci', 'biomech', 'greylit', 'greylitpt', 'doaj', 'plos', 'trials', 'zenodo', 'hal', 'reviews', 'preprints']);
export function queryFor(id, q) {
  if (!B.hasOperators(q)) return q;
  const neg = /\bNOT\b|\bNOR\b|(^|[\s(])-[\w"(]/.test(q);
  if (NATIVE_BOOL.has(id)) return /\bNOR\b|(^|[\s(])-[\w"(]/.test(q) ? B.toQuery(B.parse(q)) : q;
  return neg ? (B.positiveQuery(q) || q) : q;
}
export function relevanceTestOld(expr) {
  const groups = String(expr || '').split(/\)\s+AND\s+\(|\s+AND\s+/).map(g => g.replace(/[()]/g, ' ').split(/\s+OR\s+/)
    .map(a => a.replace(/"/g, ' ').toLowerCase().split(/[^a-z0-9'-]+/).filter(w => w.length > 2 && !['and', 'not', 'the'].includes(w)).map(w => w.replace(/(ies|es|s|y)$/, '')))
    .filter(a => a.length)).filter(g => g.length);
  if (!groups.length) return () => true;
  return text => { const t = String(text || '').toLowerCase(); return groups.every(alts => alts.some(words => words.every(w => t.includes(w)))); };
}
export const ALL_SOURCES = [
  ['epmc', 'Europe PMC'], ['pubmed', 'PubMed'], ['openalex', 'OpenAlex'], ['openaire', 'OpenAIRE'], ['doaj', 'DOAJ'], ['plos', 'PLOS'],
  ['crossref', 'Crossref CC BY'], ['zenodo', 'Zenodo'], ['sportrxiv', 'SportRxiv'], ['medrxiv', 'medRxiv'],
  ['sportsj', 'Sports & conditioning journals'], ['physioj', 'Physiotherapy & rehab journals'], ['sportspt', 'Sports physiotherapy journals'], ['movesci', 'Physiotherapy & movement science (all journals)'], ['biomech', 'Biomechanics (all journals)'], ['greylit', 'Grey literature (sports science)'], ['greylitpt', 'Grey literature (physiotherapy)'], ['trials', 'ClinicalTrials.gov'],
  ['figshare', 'Figshare (datasets)'], ['s2', 'Semantic Scholar'],
  ['datacite', 'DataCite (datasets)'], ['dryad', 'Dryad (datasets)'], ['jstage', 'J-STAGE'],
  ['hal', 'HAL (France open archive)'], ['arxiv', 'arXiv e-prints'], ['core', 'CORE (290M open access)'],
  ['reviews', 'Systematic reviews & meta-analyses'], ['preprints', 'Preprints (all servers)'], ['eric', 'ERIC (education)'],
  ['oaall', 'OpenAlex (all journals, incl. subscription)'],
  ['books', 'NCBI Bookshelf'], ['physioall', '35 physio & rehab journals'], ['pharmaj', 'Pharmacology & medicine journals'],
  ['euopendata', 'EU Open Data Portal'], ['openfda', 'openFDA drug labels'], ['reporter', 'NIH RePORTER projects'],
];
// Sources without boolean search get a plain form: free text (Crossref, OpenAIRE), or for the local copies (all words
// must match) the first alternative of the expression, e.g. '"Paralympic" OR "para athletes"' -> 'Paralympic'.
const plainQ = q => q.replace(/\b(AND|OR|NOT)\b/g, ' ').replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim();
const firstAlt = q => plainQ(String(q).split(/\)\s+AND\s+\(/)[0].split(/\s+OR\s+/)[0]);
// Sources that can page deeper when the reader keeps scrolling the merged list.
export const PAGED_SOURCES = ['pubmed', 'openalex', 'oaall', 'doaj', 'preprints', 'eric', 'core'];
// Largest number of records to pull from one database in a single request, and whether the source can page deeper.
const SRC_MAX = { books: 50, physioall: 200, pharmaj: 200, openfda: 50, reporter: 25, epmc: 1000, openalex: 200, oaall: 200, pubmed: 100, doaj: 100, plos: 100, crossref: 100, openaire: 100, zenodo: 25, sportrxiv: 50, medrxiv: 50, sportsj: 200, physioj: 200, sportspt: 200, movesci: 200, biomech: 200, greylit: 200, greylitpt: 200, trials: 100, figshare: 100, s2: 100, datacite: 50, euopendata: 50, dryad: 50, jstage: 20, hal: 100, arxiv: 20, reviews: 100, preprints: 200, eric: 50, core: 100 };
const SRC_PAGEABLE = new Set(['books', 'physioall', 'pharmaj', 'openfda', 'reporter', 'epmc', 'openalex', 'oaall', 'pubmed', 'doaj', 'plos', 'crossref', 'zenodo', 'sportrxiv', 'medrxiv', 'sportsj', 'physioj', 'sportspt', 'movesci', 'biomech', 'greylit', 'greylitpt', 'figshare', 's2', 'datacite', 'euopendata', 'dryad', 'jstage', 'hal', 'arxiv', 'reviews', 'preprints', 'eric', 'core']);
// One page from a database. Returns { items, next } — `next` (cursor) is used by Europe PMC and, for deep pulls,
// by OpenAlex (useCursor removes OpenAlex's 10,000-record page ceiling so "all available" really means all).
async function fetchSourcePage(id, q, page, size, cursor, one, useCursor) {
  switch (id) {
    case 'epmc': {
      const r = await searchArticles({ query: q, days: 0, pageSize: size, sort: 'date', cursor: cursor || '*' });
      return { items: r.results.map(a => one({ title: a.title, authors: (a.authorString || '').split(/,\s*/).filter(Boolean), year: a.year, journal: a.journal, abstract: a.abstractHtml, doi: a.doi, pmid: a.pmid },
        { inside: keyOf(a), url: `#paper/${encodeURIComponent(keyOf(a))}`, preprint: a.source === 'PPR', retracted: (a.pubTypes || []).some(t => /retracted publication/i.test(t)) || (a.corrections || []).some(c => /retraction in/i.test(c.type || '')) })), next: r.next };
    }
    case 'openalex': {
      const pg = useCursor ? `&cursor=${encodeURIComponent(cursor || '*')}` : `&page=${page}`;
      const j = await getJSON(`${OA_HOST}/works?search=${encodeURIComponent(q)}&filter=is_oa:true&per-page=${size}${pg}&select=id,display_name,doi,ids,publication_year,primary_location,authorships,abstract_inverted_index,type,is_retracted`);
      return { items: (j.results || []).map(w => { const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null;
        return one({ title: w.display_name, authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), year: w.publication_year, journal: w.primary_location?.source?.display_name,
          abstract: invAbstract(w.abstract_inverted_index), doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, pmid: w.ids?.pmid?.split('/').pop() }, { ...(pmcid ? { inside: pmcid, url: `#paper/${pmcid}` } : { preprint: w.type === 'preprint' }), ...(w.is_retracted ? { retracted: true } : {}) }); }), next: useCursor ? j.meta?.next_cursor : null };
    }
    case 'pubmed': {
      const { searchPubMed } = await import('./moresrc.js');
      return { items: (await searchPubMed(q, { size, page: page - 1 })).items.map(x => one(x, x.pmcid ? { inside: x.pmcid, url: `#paper/${x.pmcid}` } : { inside: 'MED:' + x.pmid, url: `#paper/MED:${x.pmid}` })) };
    }
    case 'oaall': {
      // Every journal, open or subscription: title + abstract as public metadata, with a legal free copy when one exists.
      const pg = useCursor ? `&cursor=${encodeURIComponent(cursor || '*')}` : `&page=${page}`;
      const j = await getJSON(`${OA_HOST}/works?search=${encodeURIComponent(q)}&filter=type:article|review&per-page=${size}${pg}&select=id,display_name,doi,ids,publication_year,primary_location,best_oa_location,open_access,authorships,abstract_inverted_index,type`);
      return { items: (j.results || []).map(w => { const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null; const oa = !!w.open_access?.is_oa; const loc = w.best_oa_location || {};
        return one({ title: w.display_name, authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), year: w.publication_year, journal: w.primary_location?.source?.display_name,
          abstract: invAbstract(w.abstract_inverted_index), doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, url: oa ? (loc.pdf_url || loc.landing_page_url || w.doi) : w.doi, pmid: w.ids?.pmid?.split('/').pop() },
          { open: oa, ...(pmcid ? { inside: pmcid, url: `#paper/${pmcid}` } : {}) }); }), next: useCursor ? j.meta?.next_cursor : null };
    }
    case 'openaire': return { items: (await searchOpenAIRE(q.includes(' OR ') ? firstAlt(q) : plainQ(q), { size })).items.map(x => one(x)) };
    case 'doaj': return { items: (await searchDOAJ(q, { pageSize: size, page })).items.map(x => one(x)) };
    case 'plos': return { items: (await searchPLOS(q, { rows: size, start: (page - 1) * size })).items.map(x => one(x)) };
    case 'crossref': return { items: (await searchCrossrefCC(q.includes(' OR ') ? firstAlt(q) : plainQ(q), { rows: size, offset: (page - 1) * size })).items.map(x => one(x)) };
    case 'zenodo': return { items: (await searchZenodo(q, { size, page })).items.map(x => one(x)) };
    case 'sportrxiv': return { items: ((await searchSportRxiv(firstAlt(q), { page })).items || []).map(x => one(x, { preprint: true })) };
    case 'medrxiv': return { items: ((await searchMedrxiv(firstAlt(q), { page })).items || []).map(x => one(x, { preprint: true })) };
    case 'sportsj': case 'physioj': case 'sportspt': case 'movesci': case 'biomech': case 'physioall': case 'pharmaj': {
      // A curated set of OpenAlex journals (sports/strength & conditioning/performance, physiotherapy/rehab, or sports physiotherapy).
      const cur = useCursor ? (cursor || '*') : '';
      const j = (id === 'movesci' || id === 'biomech') ? await moveSciWorks(id, q, { perPage: size, page, cursor: cur })
        : id === 'sportsj' ? await journalWorks(SPORTS_JOURNALS, q, { perPage: size, oa: false, page, cursor: cur })
        : id === 'sportspt' ? await journalWorks(SPORTS_PT_JOURNALS, q, { perPage: size, oa: false, page, cursor: cur })
        : id === 'pharmaj' ? await journalWorks(PHARMA_JOURNALS, q, { perPage: size, oa: false, page, cursor: cur })
        : await physioAllWorks(q, { perPage: size, page, cursor: cur });
      return { items: (j.results || []).map(w => { const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null; const oa = !!w.open_access?.is_oa; const loc = w.best_oa_location || {};
        return one({ title: w.display_name, authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), year: w.publication_year, journal: w.primary_location?.source?.display_name,
          abstract: invAbstract(w.abstract_inverted_index), doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, url: oa ? (loc.pdf_url || loc.landing_page_url || w.doi) : w.doi, pmid: w.ids?.pmid?.split('/').pop() },
          { open: oa, ...(pmcid ? { inside: pmcid, url: `#paper/${pmcid}` } : {}) }); }), next: useCursor ? j.meta?.next_cursor : null };
    }
    case 'greylit': case 'greylitpt': {
      // Grey literature (theses, preprints, reports) — real, citable, not peer-reviewed. Sports or all-physiotherapy scope.
      const j = await searchGreyLit(q, { perPage: size, page, scope: id === 'greylitpt' ? 'physio' : 'sports', cursor: useCursor ? (cursor || '*') : '' });
      const kind = { dissertation: 'Thesis / dissertation', preprint: 'Preprint', report: 'Report' };
      return { items: (j.results || []).map(w => { const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null; const oa = !!w.open_access?.is_oa; const loc = w.best_oa_location || {};
        return one({ title: w.display_name, authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), year: w.publication_year, journal: w.primary_location?.source?.display_name || kind[w.type] || 'Grey literature',
          abstract: invAbstract(w.abstract_inverted_index), doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, url: oa ? (loc.pdf_url || loc.landing_page_url || w.doi) : w.doi, pmid: w.ids?.pmid?.split('/').pop() },
          { open: oa, preprint: w.type === 'preprint', ...(pmcid ? { inside: pmcid, url: `#paper/${pmcid}` } : {}) }); }), next: useCursor ? j.meta?.next_cursor : null };
    }
    case 'trials': {
      // Registered clinical trials (sports, rehab, strength & conditioning interventions) from ClinicalTrials.gov.
      const r = await searchTrials(q, { pageSize: size });
      return { items: (r.items || []).map(t => one({ title: t.title, authors: t.sponsor ? [t.sponsor] : [], year: String(t.start || '').slice(0, 4),
        journal: 'ClinicalTrials.gov', abstract: t.summary, doi: null, url: `https://clinicaltrials.gov/study/${t.id}` },
        { open: true, trial: { status: t.status, phase: t.phase, start: t.start, sponsor: t.sponsor } })) };
    }
    case 'books': {
      // NCBI Bookshelf: free textbook chapters and reports (link out to the chapter on NCBI).
      const { searchBooks } = await import('./moresrc.js');
      return { items: (await searchBooks(q, { size, page: page - 1 })).items.map(b => one({ title: b.part ? `${b.title}: ${b.part}` : b.title, authors: b.publisher ? [b.publisher] : [], year: b.year, journal: `NCBI Bookshelf · ${b.book}`, abstract: '', doi: null, url: b.url }, { open: true, book: true })) };
    }
    case 'openfda': {
      // openFDA drug labels (US prescribing information) — a regulatory record, not a study; link to DailyMed.
      const words = firstAlt(q).split(' ').filter(w => w.length > 2).slice(0, 4); if (!words.length) return { items: [] };
      const j = await getJSON(`https://api.fda.gov/drug/label.json?search=${words.map(w => encodeURIComponent(w)).join('+AND+')}&limit=${Math.min(size, 100)}&skip=${(page - 1) * Math.min(size, 100)}`).catch(e => (/404/.test(String(e?.message)) ? { results: [] } : Promise.reject(e)));
      return { items: (j.results || []).map(l => { const f = l.openfda || {}; const name = [f.brand_name?.[0], f.generic_name?.[0]].filter(Boolean).join(' · ') || 'Drug label';
        return one({ title: `Drug label: ${name}`, authors: f.manufacturer_name ? [f.manufacturer_name[0]] : [], year: String(l.effective_time || '').slice(0, 4), journal: 'openFDA · US drug label',
          abstract: String((l.indications_and_usage || l.purpose || [''])[0]).slice(0, 1500), doi: null, url: l.set_id ? `https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=${l.set_id}` : 'https://open.fda.gov/' }, { open: true, regulatory: true }); }) };
    }
    case 'reporter': {
      // NIH RePORTER funded projects (through the Evidara worker) — grants, not publications.
      const api = CONFIG.apiUrl ? CONFIG.apiUrl.replace(/\/$/, '') : ''; const term = plainQ(q).split(' ').slice(0, 6).join(' ');
      if (!api || !term) return { items: [] };
      const j = await getJSON(`${api}/ext/reporter?q=${encodeURIComponent(term)}&page=${page}`);
      return { items: (j.items || []).map(x => one({ ...x, url: x.url || (x.id ? `https://reporter.nih.gov/project-details/${x.id}` : 'https://reporter.nih.gov/') }, { open: true, project: true })) };
    }
    case 'figshare': return { items: (await searchFigshare(q, { perPage: size, page })).items.map(x => one(x, { open: true, dataset: true })) };
    case 's2': return { items: (await searchS2(q, { size, page })).items.map(x => one(x, x.pmcid ? { inside: x.pmcid, url: `#paper/${x.pmcid}` } : {})) };
    case 'core': return { items: (await searchCORE(q, { size, page })).items.map(x => one(x, { open: true })) };
    case 'datacite': return { items: (await searchDataCite(plainQ(q), { page, size })).items.map(x => one(x, { open: true, dataset: true })) };
    case 'euopendata': return { items: (await searchEuOpenData(plainQ(q), { page, size })).items.map(x => one(x, { open: true, dataset: true })) };
    case 'dryad': return { items: (await searchDryad(plainQ(q), { page })).items.map(x => one(x, { open: true, dataset: true })) };
    case 'jstage': return { items: (await searchJStage(firstAlt(q), { page })).items.map(x => one(x)) };
    case 'hal': return { items: (await searchHAL(q, { rows: size, page })).items.map(x => one(x, { open: true })) };
    case 'arxiv': return { items: (await searchArxiv(firstAlt(q), { page })).items.map(x => one(x, { open: true, preprint: true })) };
    case 'eric': return { items: (await searchERIC(plainQ(q), { rows: size, page })).items.map(x => one(x, { open: true })) };
    case 'reviews': {
      // Systematic reviews & meta-analyses — Europe PMC, filtered by publication type (open access, like the epmc feed).
      const r = await searchArticles({ query: q, raw: ' AND (PUB_TYPE:"systematic-review" OR PUB_TYPE:"meta-analysis")', days: 0, pageSize: size, sort: 'date', cursor: cursor || '*' });
      return { items: r.results.map(a => one({ title: a.title, authors: (a.authorString || '').split(/,\s*/).filter(Boolean), year: a.year, journal: a.journal, abstract: a.abstractHtml, doi: a.doi, pmid: a.pmid },
        { inside: keyOf(a), url: `#paper/${encodeURIComponent(keyOf(a))}`, open: true })), next: r.next };
    }
    case 'preprints': {
      // Preprints from every server OpenAlex indexes (bioRxiv, ChemRxiv, Research Square, SSRN, Preprints.org…), all domains.
      const pg = useCursor ? `&cursor=${encodeURIComponent(cursor || '*')}` : `&page=${page}`;
      const j = await getJSON(`${OA_HOST}/works?search=${encodeURIComponent(q)}&filter=type:preprint&per-page=${size}${pg}&select=id,display_name,doi,ids,publication_year,primary_location,best_oa_location,authorships,abstract_inverted_index,type`);
      return { items: (j.results || []).map(w => { const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null; const loc = w.best_oa_location || {};
        return one({ title: w.display_name, authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), year: w.publication_year, journal: w.primary_location?.source?.display_name || 'Preprint',
          abstract: invAbstract(w.abstract_inverted_index), doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, url: loc.pdf_url || loc.landing_page_url || w.doi },
          { open: true, preprint: true, ...(pmcid ? { inside: pmcid, url: `#paper/${pmcid}` } : {}) }); }), next: useCursor ? j.meta?.next_cursor : null };
    }
  }
  return { items: [] };
}
// Sources that page by a cursor token rather than a page number: Europe PMC always; OpenAlex only on a deep first pull
// (removes its 10,000-record page ceiling). `onPage` reports progress as each page of a deep pull lands.
const CURSOR_SOURCES = new Set(['physioall', 'pharmaj', 'epmc', 'openalex', 'oaall', 'reviews', 'preprints', 'sportsj', 'physioj', 'sportspt', 'movesci', 'biomech', 'greylit', 'greylitpt']);
const HARD_PAGE_CAP = 1000;                // safety net for "all available" so one database can never loop forever
// Pull `want` records from one database (want = Infinity means every record available), paging internally where the
// source supports it. 1000 is the smallest the hub asks for; "all available" pages until the database is exhausted.
// `into` is filled as pages arrive, so a caller that gives up at its time limit still keeps what was gathered;
// `deadline` (ms timestamp) stops paging cleanly and returns what we have.
async function fetchSource(id, q, { page = 1, want = 25, onPage, into, deadline = Infinity } = {}) {
  q = queryFor(id, q);
  const base = { books: 'NCBI Bookshelf', physioall: '35 physio & rehab journals', pharmaj: 'Pharmacology & medicine journals', openfda: 'openFDA', reporter: 'NIH RePORTER', euopendata: 'EU Open Data Portal', movesci: 'Physio & movement science', biomech: 'Biomechanics', oaall: 'OpenAlex (all)', epmc: 'Europe PMC', pubmed: 'PubMed', openalex: 'OpenAlex', openaire: 'OpenAIRE', doaj: 'DOAJ', plos: 'PLOS', crossref: 'Crossref CC BY', zenodo: 'Zenodo', sportrxiv: 'SportRxiv', medrxiv: 'medRxiv', sportsj: 'Sports & conditioning journals', physioj: 'Physiotherapy & rehab journals', sportspt: 'Sports physiotherapy journals', greylit: 'Grey literature (sports science)', greylitpt: 'Grey literature (physiotherapy)', trials: 'ClinicalTrials.gov', figshare: 'Figshare', dryad: 'Dryad', s2: 'Semantic Scholar', datacite: 'DataCite', euopendata: 'EU Open Data Portal', jstage: 'J-STAGE', hal: 'HAL', arxiv: 'arXiv', reviews: 'Systematic reviews & meta-analyses', preprints: 'Preprints', eric: 'ERIC', core: 'CORE' }[id];
  const one = (x, extra = {}) => ({ id: x.doi ? 'doi:' + String(x.doi).toLowerCase() : 't:' + normTitle(x.title), title: decodeEnt(x.title || 'Untitled'), authors: (x.authors || []).map(a => decodeEnt(String(a ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()).filter(Boolean), year: String(x.year || '').slice(0, 4),
    journal: x.journal || base, abstract: decodeEnt(String(x.abstract || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(), doi: x.doi || null, url: x.url || (x.doi ? `https://doi.org/${x.doi}` : ''), dbs: [base], preprint: false, pmid: /^\d+$/.test(String(x.pmid || '')) ? String(x.pmid) : null, ...extra });
  const all = want === Infinity || want === 0 || want === 'all';
  want = all ? Infinity : Math.max(1, Number(want) || 25);
  const size = SRC_MAX[id] || 50;
  const maxPages = all ? HARD_PAGE_CAP : Math.min(HARD_PAGE_CAP, Math.ceil(want / size) + 2);
  const useCursor = CURSOR_SOURCES.has(id) && page === 1;   // cursor only on an initial deep pull, not on scroll paging
  const acc = into || []; const seen = new Set();
  let cursor = '*', prevCursor = '';
  for (let p = page, guard = 0; acc.length < want && guard < maxPages && Date.now() < deadline; p++, guard++) {
    let res;
    try { res = await fetchSourcePage(id, q, p, Math.min(size, all ? size : want), cursor, one, useCursor); }
    catch (e) { if (!acc.length) throw e; break; }     // a mid-pull failure keeps what we already have
    const items = res.items || [];
    for (const it of items) { if (seen.has(it.id)) continue; seen.add(it.id); acc.push(it); }
    onPage?.(acc.length);
    if (useCursor) { if (!res.next || res.next === prevCursor) break; prevCursor = cursor; cursor = res.next; if (!items.length) break; continue; }
    if (!items.length || items.length < size) break;   // short page = last page of this database
    if (!SRC_PAGEABLE.has(id)) break;                  // single-call source
  }
  return all ? acc : acc.slice(0, want);
}
// onSource(id, n, error) fires as each database answers. Returns merged items (duplicates folded together,
// with every database that had them listed in .dbs) sorted newest first.
export async function searchAll(query, { sources = ALL_SOURCES.map(s => s[0]), onSource, onItems, page = 1, want = 100 } = {}) {
  if (page > 1) sources = sources.filter(x => PAGED_SOURCES.includes(x));
  const q = String(query || '').trim(); if (!q) return [];
  const allWant = want === Infinity || want === 0 || want === 'all';
  want = allWant ? Infinity : Math.max(25, Number(want) || 100);
  const perWant = page > 1 ? 60 : want;                       // scroll fetches a page; first search honours the depth
  // Deeper pulls get more time (up to 30 min for "all"; they run as a background job). At the deadline a database
  // stops paging and KEEPS what it gathered — previously a timed-out database lost every record it had fetched.
  const timeout = perWant === Infinity ? 1800000 : Math.min(1800000, 30000 + perWant * 30);
  const map = new Map();
  // Plain queries are matched by concept, with MeSH synonyms (meshq.js); boolean queries exactly as written.
  let X = null; try { X = await (await import('./meshq.js')).expand(q); } catch { X = null; }
  const test = X ? X.test : relevanceTest(q), excluded = exclusionTest(q);
  // A record with a usable abstract must match the query in its title/abstract. A record with NO abstract can't be
  // checked, so it is kept on the database's own match (still honouring every NOT term against its title), flagged
  // `unchecked`, and ranked below confirmed matches.
  const keep = it => { const ok = test(`${it.title} ${it.abstract}`); const bare = (it.abstract || '').length < 80;
    it.unchecked = !ok && bare && !excluded(it.title); return ok || it.unchecked; };
  // The merged, ranked list so far: shown as soon as the first database answers, refined as the others arrive.
  const ranked = () => {
    const merged = [...new Set(map.values())];
    const uniq = merged.filter(keep);
    for (const it of uniq) { it.design ||= designOf(`${it.title} ${it.abstract.slice(0, 600)}`, it.dbs.join(' '), it.title); it.score = (X ? X.score(it) : (test(it.title) ? 4 : 0)) + Math.min(3, it.dbs.length - 1) + (it.abstract ? 1 : 0) - (it.unchecked ? 10 : 0); }
    const out = uniq.sort((a, b) => b.score - a.score || (b.year || '').localeCompare(a.year || ''));
    // Counts for the hub's search record (PRISMA-style flow): unique records after merging duplicates, and how many
    // of those were dropped because their title/abstract did not match the query.
    out.flow = { merged: merged.length, offTopic: merged.length - uniq.length };
    if (X) out.concepts = { explain: X.explain(), dbQuery: X.dbQuery };
    return out;
  };
  await Promise.all(sources.map(async id => {
    try {
      const got = []; const deadline = Date.now() + timeout;
      const items = await Promise.race([fetchSource(id, X && NATIVE_BOOL.has(id) ? X.dbQuery : q, { page, want: perWant, onPage: n => onSource?.(id, n, null), into: got, deadline }),
        new Promise((res, rej) => setTimeout(() => got.length ? res(got.slice()) : rej(new Error('took too long')), timeout + 60000))]);
      for (const it of items) {
        if (it.open === undefined) it.open = true;
        const k = it.doi ? 'doi:' + it.doi.toLowerCase() : 't:' + normTitle(it.title);
        const sk = 's:' + studyKey(it.title);
        const byId = map.get(k), byT = byId ? null : map.get('t:' + normTitle(it.title));
        const cur = byId || byT || (sk.length > 14 ? map.get(sk) : null);
        // How each duplicate was found, for the hub's duplicate review: DOI and identical-title merges are safe;
        // merges on a similar title alone are kept (with what they added) so the reader can check and undo them.
        if (cur) {
          const how = cur === it ? 'repeat' : byId ? (k.startsWith('doi:') ? 'doi' : 'title') : byT ? 'title' : 'similar';
          (cur.mergeHow ||= { doi: 0, title: 0, similar: 0, repeat: 0 })[how]++;
          if (how === 'similar') (cur.similar ||= []).push({ rec: it, gaveAbs: !cur.abstract && !!it.abstract, gaveDoi: !cur.doi && !!it.doi, gavePmid: !cur.pmid && !!it.pmid, newDbs: it.dbs.filter(d => !cur.dbs.includes(d)) });
        }
        if (cur) { if (it.retracted) cur.retracted = true; for (const d of it.dbs) if (!cur.dbs.includes(d)) cur.dbs.push(d); if (!cur.abstract && it.abstract) cur.abstract = it.abstract; if (!cur.doi && it.doi) cur.doi = it.doi; if (!cur.pmid && it.pmid) cur.pmid = it.pmid; if (it.open && !cur.open) { cur.open = true; if (!cur.inside) cur.url = it.url; } if (!cur.inside && it.inside) { cur.inside = it.inside; cur.url = it.url; } if (cur.preprint && !it.preprint) cur.preprint = false; }
        else { map.set(k, it); map.set('t:' + normTitle(it.title), it); if (sk.length > 14) map.set(sk, it); }
      }
      onSource?.(id, items.length, null);
      if (onItems) onItems(ranked());
    } catch (e) { onSource?.(id, 0, e.message); import('./stats.js').then(S => S.track('dbfail', id)).catch(() => {}); }
  }));
  return ranked();
}
// Evidara AI (free open-weight model, through the backend). sources: [{title, journal, year, doi, text}]
export async function askAI(question, sources, depth = 'standard', level = 'intermediate', { mode = 'answer', history = [], engine = 'free' } = {}) {
  if (!CONFIG.apiUrl) throw new Error('Evidara AI needs the Evidara backend');
  const { api } = await import('./backend.js');
  return api('/ai/ask', { method: 'POST', body: { question, sources, depth, level, mode, history, engine } });
}

// Live record counts per database, for "Searchable right now" (no query) and "Found in" (with a query).
// Each count is that database's own number; a paper can sit in several, so the sum is records, not unique papers.
export const DATABASES = [
  { id: 'epmc', name: 'Europe PMC (open access)', feed: 'all', sum: true },
  { id: 'pubmed', name: 'PubMed (all MEDLINE)', feed: 'pubmed', sum: true },
  { id: 'books', name: 'NCBI Bookshelf (free books)', feed: 'books', sum: true },
  { id: 'openalex', name: 'OpenAlex (open access)', feed: 'oa', sum: true },
  { id: 'physioall', name: '35 physio & rehab journals (open + subscription)', feed: 'physioall', sum: false },
  { id: 'openaire', name: 'OpenAIRE (open access)', feed: 'openaire', sum: true },
  { id: 'doaj', name: 'DOAJ journals', feed: 'doaj', sum: true },
  { id: 'zenodo', name: 'Zenodo (open)', feed: 'zenodo', sum: true },
  { id: 'crossref', name: 'Crossref (CC BY 4.0)', feed: 'crossref', sum: true },
  { id: 'plos', name: 'PLOS', feed: 'plos', sum: true },
  { id: 'trials', name: 'ClinicalTrials.gov', feed: 'trials', sum: true },
  { id: 'medrxiv', name: 'medRxiv sports & rehab', feed: 'medrxiv', sum: true },
  { id: 'sportrxiv', name: 'SportRxiv', feed: 'sportrxiv', sum: true },
  { id: 'sportsj', name: `${SPORTS_JOURNALS.length} sports, S&C & performance journals (OpenAlex)`, feed: 'sportsj', sum: false },
  { id: 'sportspt', name: `${SPORTS_PT_JOURNALS.length} sports physiotherapy journals (OpenAlex)`, feed: 'sportspt', sum: false },
  { id: 'movesci', name: 'Physiotherapy & movement science · all journals (OpenAlex topics: PT & rehab, orthopaedics & sports medicine, manual therapy)', feed: 'movesci', sum: false },
  { id: 'biomech', name: 'Biomechanics · all journals (OpenAlex topics)', feed: 'biomech', sum: false },
  { id: 'greylit', name: 'Grey literature · sports (theses, preprints, reports)', feed: 'greylit', sum: true },
  { id: 'greylitpt', name: 'Grey literature · physiotherapy (all fields: theses, preprints, reports)', feed: 'greylitpt', sum: true },
  { id: 'physioj', name: '9 physio journals (in OpenAlex)', feed: 'physioj', sum: false },
  { id: 'pharmaj', name: '14 pharmacology & medicine journals', feed: 'pharmaj', sum: false },
  // Open research-data & registry sources (datasets/registries). Counted but kept out of the summed grand total
  // (sum:false) — these are datasets/records in a different universe to the article databases above, and the big
  // corpora (DataCite, EU Open Data) overlap Zenodo/Crossref. Verified keyless/CORS or worker-proxied, link-out only.
  { id: 'datacite', name: 'DataCite (research datasets, CC0 metadata)', feed: 'datacite', sum: false },
  { id: 'euopendata', name: 'EU Open Data Portal (datasets)', feed: 'euopendata', sum: false },
  { id: 'dryad', name: 'Dryad (research data, CC0)', feed: 'dryad', sum: false },
  { id: 'jstage', name: 'J-STAGE (Japan science & medicine)', feed: 'jstage', sum: true },
  { id: 'hal', name: 'HAL (France open archive)', feed: 'hal', sum: true },
  { id: 'arxiv', name: 'arXiv e-prints (q-bio, stats, robotics)', feed: 'arxiv', sum: true },
  { id: 'eric', name: 'ERIC (education research)', feed: 'eric', sum: true },
  // Cross-cutting views over Europe PMC / OpenAlex (literature reviews; all-server preprints). Counted but sum:false —
  // they're filtered subsets of databases already summed above, so they'd double-count the grand total.
  { id: 'reviews', name: 'Systematic reviews & meta-analyses (Europe PMC)', feed: 'reviews', sum: false },
  { id: 'preprints', name: 'Preprints · all servers & domains (OpenAlex)', feed: 'preprints', sum: false },
  // CORE — 290M+ OA aggregator, owner-keyed (dormant until CORE_API_KEY is set): shows a count once keyed, blank
  // meanwhile. sum:false because it overlaps (aggregates) the article databases already summed above.
  { id: 'core', name: 'CORE (290M open-access aggregator)', feed: 'core', sum: false, dormant: true },
  // Count-only signals: a different record universe (US drug labels & safety reports; federally funded research
  // projects), kept out of the merged paper search and out of the summed total. Idle total shown; queried count live.
  { id: 'openfda', name: 'openFDA (US drug labels & safety)', feed: 'openfda', sum: false },
  { id: 'reporter', name: 'NIH RePORTER (funded research projects)', feed: 'reporter', sum: false },
];
async function countOne(id, q) {
  const enc = encodeURIComponent;
  const api = CONFIG.apiUrl ? CONFIG.apiUrl.replace(/\/$/, '') : '';
  switch (id) {
    case 'epmc': return (await getJSON(`${EPMC}/search?query=${enc(q ? `(${q}) AND OPEN_ACCESS:y` : 'OPEN_ACCESS:y')}&format=json&pageSize=1&resultType=idlist`)).hitCount;
    case 'pubmed': { const M = await import('./moresrc.js'); return M.countPubMed(q); }
    case 'physioall': return (await physioAllWorks(q, { perPage: 1 })).meta.count;
    case 'books': { const M = await import('./moresrc.js'); return (await M.searchBooks(q || 'medicine', { size: 1 })).total; }
    case 'openalex': return (await getJSON(`${OA_HOST}/works?filter=is_oa:true${q ? '&search=' + enc(q) : ''}&per-page=1&select=id`)).meta.count;
    case 'openaire': return (await getJSON(`${OAIRE}?type=publication&bestOpenAccessRightLabel=OPEN&pageSize=1${q ? '&search=' + enc(q) : ''}`)).header.numFound;
    case 'doaj': return (await getJSON(`${DOAJ}/search/articles/${enc(q || '*')}?pageSize=1`)).total;
    case 'zenodo': return (await getJSON(`https://zenodo.org/api/records?q=${enc(q ? `(${zenodoQ(q)}) AND access_right:open` : 'access_right:open')}&type=publication&size=1`)).hits.total;
    case 'crossref': return (await getJSON(`https://api.crossref.org/works?filter=license.url:${enc(ccBy)},type:journal-article${q ? '&query=' + enc(q) : ''}&rows=0`)).message['total-results'];
    case 'plos': return (await getJSON(`https://api.plos.org/search?q=${enc(q ? `everything:(${q.replace(/[\\:]/g, ' ')})` : '*:*')}&fq=doc_type:full&rows=0`)).response.numFound;
    case 'trials': return (await getJSON(`https://clinicaltrials.gov/api/v2/studies?pageSize=1&countTotal=true&fields=NCTId${q ? '&query.term=' + enc(q) : ''}`)).totalCount;
    case 'medrxiv': if (!api) return null; return (await getJSON(`${api}/ext/medrxiv?q=${enc(q || '')}`)).total;
    case 'sportrxiv': if (!api) return null; return (await getJSON(`${api}/ext/sportrxiv?q=${enc(q || '')}`)).total;
    case 'sportsj': return (await journalWorks(SPORTS_JOURNALS, q, { perPage: 1 })).meta.count;
    case 'sportspt': return (await journalWorks(SPORTS_PT_JOURNALS, q, { perPage: 1, oa: false })).meta.count;
    case 'movesci': case 'biomech': return (await moveSciWorks(id, q, { perPage: 1 })).meta.count;
    case 'greylit': return (await searchGreyLit(q, { perPage: 1 })).meta.count;
    case 'greylitpt': return (await searchGreyLit(q, { perPage: 1, scope: 'physio' })).meta.count;
    case 'physioj': return (await journalWorks(PHYSIO_JOURNALS, q, { perPage: 1 })).meta.count;
    case 'pharmaj': return (await journalWorks(PHARMA_JOURNALS, q, { perPage: 1, oa: false })).meta.count;
    // DataCite: keyless, CORS. page[size]=0 returns only meta.total (no records). No query → whole corpus.
    case 'datacite': return (await getJSON(`https://api.datacite.org/dois?page%5Bsize%5D=0${q ? '&query=' + enc(q) : ''}`)).meta.total;
    // EU Open Data Portal (data.europa.eu CKAN): keyless, CORS. rows=0 → result.count only.
    case 'euopendata': return (await getJSON(`https://data.europa.eu/api/hub/search/ckan/package_search?rows=0${q ? '&q=' + enc(q) : ''}`)).result.count;
    // Dryad & J-STAGE send no CORS header → counted through the Evidara worker (returns a bare { total }).
    case 'dryad': if (!api) return null; return (await getJSON(`${api}/ext/dryad?count=1${q ? '&q=' + enc(q) : ''}`)).total;
    case 'jstage': if (!api) return null; return (await getJSON(`${api}/ext/jstage?count=1${q ? '&q=' + enc(q) : ''}`)).total;
    // HAL: keyless Solr, CORS. rows=0 → response.numFound only. No query → whole archive.
    case 'hal': return (await getJSON(`https://api.archives-ouvertes.fr/search/?q=${enc(q || '*:*')}&rows=0&wt=json`)).response.numFound;
    // openFDA: keyless, CORS. limit=1 → meta.results.total. No query → all drug labels (openFDA 404s on zero hits → null).
    case 'openfda': return (await getJSON(`https://api.fda.gov/drug/label.json?limit=1${q ? '&search=' + enc(q) : ''}`)).meta.results.total;
    // arXiv & NIH RePORTER send no CORS header → counted through the worker (bare { total }); both need a query (idle → null).
    case 'arxiv': if (!api || !q) return null; return (await getJSON(`${api}/ext/arxiv?count=1&q=${enc(q)}`)).total;
    case 'reporter': if (!api || !q) return null; return (await getJSON(`${api}/ext/reporter?count=1&q=${enc(q)}`)).total;
    // ERIC: keyless, CORS. rows=1 → response.numFound. No query → whole corpus.
    case 'eric': return (await getJSON(`https://api.ies.ed.gov/eric/?search=${enc(q || '*')}&format=json&rows=1`)).response.numFound;
    // Systematic reviews & meta-analyses: Europe PMC filtered by publication type (open access, like the epmc count).
    case 'reviews': { const pt = '(PUB_TYPE:"systematic-review" OR PUB_TYPE:"meta-analysis") AND OPEN_ACCESS:y'; return (await getJSON(`${EPMC}/search?query=${enc(q ? `(${q}) AND ${pt}` : pt)}&format=json&pageSize=1&resultType=idlist`)).hitCount; }
    // Preprints across all servers OpenAlex indexes (all domains).
    case 'preprints': return (await getJSON(`${OA_HOST}/works?filter=type:preprint${q ? '&search=' + enc(q) : ''}&per-page=1&select=id`)).meta.count;
    // CORE: worker-proxied (owner-keyed). Dormant worker returns { disabled:true } (no total) → null; keyed → totalHits.
    case 'core': { if (!api || !q) return null; const j = await getJSON(`${api}/ext/core?count=1&q=${enc(q)}`); return typeof j.total === 'number' ? j.total : null; }
  }
  return null;
}
// onEach(db, count) is called as each database answers. Global totals are cached for 6 hours.
export async function databaseCounts(query = '', onEach) {
  const q = (query || '').trim();
  const key = 'evd:dbcounts';
  let cache = {};
  if (!q) { try { cache = JSON.parse(localStorage.getItem(key) || '{}'); } catch { cache = {}; } }
  const fresh = !q && cache.at && Date.now() - cache.at < 6 * 3600e3;
  const out = {};
  await Promise.all(DATABASES.map(async db => {
    let n = fresh ? cache.n?.[db.id] : undefined;
    if (n === undefined || n === null) {
      try { n = await Promise.race([countOne(db.id, q), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 25000))]); } catch { n = null; }
    }
    out[db.id] = n; onEach?.(db, n);
  }));
  if (!q && !fresh) { try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), n: out })); } catch { /* ignore */ } }
  return out;
}

// SportRxiv: sports-science preprints, fetched through the Evidara backend (OSF has no CORS header).
export async function searchSportRxiv(query, { page = 1 } = {}) {
  if (!CONFIG.apiUrl) throw new Error('SportRxiv needs the Evidara backend');
  return getJSON(`${CONFIG.apiUrl.replace(/\/$/, '')}/ext/sportrxiv?q=${encodeURIComponent((query || '').trim())}&page=${page}`);
}
const shortId = u => String(u || '').split('/').pop();
export async function institutionsGeo(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const j = await getJSON(`${OA}/institutions?filter=openalex:${chunk.join('|')}&per-page=50&select=id,display_name,geo,country_code,type,homepage_url,works_count,cited_by_count,summary_stats`);
    for (const r of j.results || []) if (r.geo?.latitude != null) out.push(instOut(r));
  }
  return out;
}
// One institution record with its real public OpenAlex metrics (no invented numbers).
function instOut(r) {
  const ss = r.summary_stats || {};
  return { id: shortId(r.id), name: r.display_name, type: r.type, lat: r.geo.latitude, lng: r.geo.longitude,
    city: r.geo.city || '', region: r.geo.region || '', country: r.geo.country || '', cc: r.country_code || '', url: r.homepage_url || '',
    works: r.works_count || 0, cites: r.cited_by_count || 0, h: ss.h_index || 0, i10: ss.i10_index || 0, impact: ss['2yr_mean_citedness'] || 0 };
}
// Complete India scan: every Indian institution OpenAlex knows, with a location, newest-strongest first.
// `type` optionally limits to education / healthcare / facility / company / government / nonprofit / archive.
export async function indiaScanAll({ type = '', max = 800, onProgress } = {}) {
  const sel = 'id,display_name,geo,country_code,type,homepage_url,works_count,cited_by_count,summary_stats';
  const tf2 = type ? `,type:${encodeURIComponent(type)}` : '';
  const out = []; let cursor = '*', total = 0, budget = false;
  while (cursor && out.length < max) {
    let j;
    try { j = await getJSON(`${OA}/institutions?filter=country_code:IN${tf2}&per-page=200&cursor=${encodeURIComponent(cursor)}&sort=works_count:desc&select=${sel}`); }
    catch (e) { if (e instanceof BudgetError) { budget = true; break; } if (out.length) break; throw e; }
    total = j.meta?.count || total; cursor = j.meta?.next_cursor || null;
    for (const r of j.results || []) if (r.geo?.latitude != null) out.push(instOut(r));
    onProgress?.(out.length, total);
    if (!(j.results || []).length) break;
  }
  return { total, list: out, scanned: out.length, budget, more: !!cursor && out.length >= max };
}
// Institutions OpenAlex knows, optionally limited to one country and/or one type (education, healthcare, …),
// strongest-first, each with a real location and its real public OpenAlex metrics (CC0, no invented numbers).
// Powers the global "Universities & academies" lens (type:education across the world, or one country).
export async function scanInstitutions({ country = '', type = 'education', max = 500, onProgress } = {}) {
  const sel = 'id,display_name,geo,country_code,type,homepage_url,works_count,cited_by_count,summary_stats';
  const f = [country ? `country_code:${country}` : '', type ? `type:${encodeURIComponent(type)}` : ''].filter(Boolean).join(',') || 'type:education';
  const out = []; let cursor = '*', total = 0, budget = false;
  while (cursor && out.length < max) {
    let j;
    try { j = await getJSON(`${OA}/institutions?filter=${f}&per-page=200&cursor=${encodeURIComponent(cursor)}&sort=works_count:desc&select=${sel}`); }
    catch (e) { if (e instanceof BudgetError) { budget = true; break; } if (out.length) break; throw e; }
    total = j.meta?.count || total; cursor = j.meta?.next_cursor || null;
    for (const r of j.results || []) if (r.geo?.latitude != null) out.push(instOut(r));
    onProgress?.(out.length, total);
    if (!(j.results || []).length) break;
  }
  return { total, list: out, scanned: out.length, budget, more: !!cursor && out.length >= max };
}
// India's deemed-to-be universities, from Wikidata (CC0). Category Q3520135 ("deemed university", India) encodes the
// official UGC designation; this returns the ones Wikidata has tagged, with coordinates where it has them — a real,
// verifiable set (not the full UGC list). Cached for the session; the browser can read Wikidata directly (CORS open).
let _deemed = null;
export async function deemedUniversitiesIndia() {
  if (_deemed) return _deemed;
  const q = 'SELECT ?item ?itemLabel ?lat ?lon ?cityLabel WHERE { ?item wdt:P31 wd:Q3520135. OPTIONAL { ?item p:P625/psv:P625 ?cn. ?cn wikibase:geoLatitude ?lat; wikibase:geoLongitude ?lon. } OPTIONAL { ?item wdt:P131 ?city. } SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }';
  const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } });
  if (!r.ok) throw new Error('Wikidata ' + r.status);
  const d = await r.json();
  const map = new Map();
  for (const b of (d.results?.bindings || [])) {
    if (!b.lat) continue;
    const id = b.item.value.split('/').pop();
    if (!map.has(id)) map.set(id, { name: b.itemLabel?.value || 'University', lat: +b.lat.value, lng: +b.lon.value, city: b.cityLabel?.value || '', wd: id });
  }
  _deemed = [...map.values()];
  return _deemed;
}
// Indian institutions ranked by their output in one field (real study counts from a works group-by),
// enriched with each institution's overall public metrics for the score.
export async function indiaFieldInstitutions(sfId, { days = 0 } = {}) {
  const date = days ? `,from_publication_date:${sinceISO(days)}` : '';
  const j = await getJSON(`${OA}/works?filter=${tf(sfId)},authorships.countries:IN${date}&group_by=authorships.institutions.id&per-page=200`);
  const groups = (j.group_by || []).filter(g => g.key && g.key !== 'unknown');
  const counts = new Map(groups.map(g => [shortId(g.key), g.count]));
  const geo = await institutionsGeo([...counts.keys()]);
  return { total: j.meta?.count || 0, list: geo.map(g => ({ ...g, fieldWorks: counts.get(g.id) || 0 })).sort((a, b) => b.fieldWorks - a.fieldWorks) };
}
const sinceISO = days => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
export async function domainInstitutions(sfId, country = '', days = 365) {
  const f = `${tf(sfId)},from_publication_date:${sinceISO(days)}` + (country ? `,authorships.countries:${country}` : '');
  const j = await getJSON(`${OA}/works?filter=${f}&group_by=authorships.institutions.id&per-page=200`);
  const groups = (j.group_by || []).filter(g => g.key && g.key !== 'unknown');
  const counts = new Map(groups.map(g => [shortId(g.key), g.count]));
  const geo = await institutionsGeo([...counts.keys()]);
  return { total: j.meta?.count || 0, list: geo.map(g => ({ ...g, count: counts.get(g.id) || 0 })) };
}
// India panel (any field): top cited authors and works for one institution.
export async function institutionTopAuthors(instId) {
  const j = await getJSON(`${OA}/authors?filter=last_known_institutions.id:${instId}&sort=cited_by_count:desc&per-page=10&select=id,display_name,orcid,works_count,cited_by_count,summary_stats`);
  return (j.results || []).map(a => ({ id: shortId(a.id), name: a.display_name, orcid: a.orcid ? shortId(a.orcid) : null, works: a.works_count, cites: a.cited_by_count, h: a.summary_stats?.h_index }));
}
export async function institutionTopWorks(instId) {
  const j = await getJSON(`${OA}/works?filter=authorships.institutions.id:${instId}&sort=cited_by_count:desc&per-page=10&select=id,display_name,doi,ids,publication_year,cited_by_count,open_access`);
  return (j.results || []).map(w => ({ title: w.display_name, year: w.publication_year, cites: w.cited_by_count, oa: !!w.open_access?.is_oa,
    doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, pmcid: w.ids?.pmcid ? shortId(w.ids.pmcid) : null, pmid: w.ids?.pmid ? shortId(w.ids.pmid) : null }));
}
export async function institutionPeople(instId, sfId) {
  const j = await getJSON(`${OA}/authors?filter=last_known_institutions.id:${instId},${tf(sfId)}&sort=cited_by_count:desc&per-page=10&select=id,display_name,orcid,works_count,cited_by_count,summary_stats`);
  return (j.results || []).map(a => ({ id: shortId(a.id), name: a.display_name, orcid: a.orcid ? shortId(a.orcid) : null, works: a.works_count, cites: a.cited_by_count, h: a.summary_stats?.h_index }));
}
export async function institutionWorks(instId, sfId) {
  const j = await getJSON(`${OA}/works?filter=authorships.institutions.id:${instId},${tf(sfId)}&sort=publication_date:desc&per-page=10&select=id,display_name,doi,ids,publication_year,cited_by_count,open_access`);
  return (j.results || []).map(w => ({ title: w.display_name, year: w.publication_year, cites: w.cited_by_count, oa: !!w.open_access?.is_oa,
    doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, pmcid: w.ids?.pmcid ? shortId(w.ids.pmcid) : null, pmid: w.ids?.pmid ? shortId(w.ids.pmid) : null }));
}
export async function institutionCollabs(instId, sfId) {
  const j = await getJSON(`${OA}/works?filter=authorships.institutions.id:${instId},${tf(sfId)},from_publication_date:${sinceISO(730)}&group_by=authorships.institutions.id&per-page=30`);
  return (j.group_by || []).map(g => ({ id: shortId(g.key), name: g.key_display_name, count: g.count })).filter(g => g.id && g.id !== instId).slice(0, 20);
}
export async function workPlaces(doi) {
  const w = await getJSON(`${OA}/works/doi:${encodeURIComponent(doi)}?select=display_name,doi,publication_year,authorships`);
  const authors = (w.authorships || []).map(a => ({ name: a.author?.display_name || '', orcid: a.author?.orcid ? shortId(a.author.orcid) : null, insts: (a.institutions || []).map(i => shortId(i.id)).filter(Boolean) }));
  const ids = [...new Set(authors.flatMap(a => a.insts))];
  const geo = ids.length ? await institutionsGeo(ids) : [];
  return { title: w.display_name, year: w.publication_year, doi, authors, places: geo };
}
export async function recentDomainWorks(sfId) {
  const j = await getJSON(`${OA}/works?filter=${tf(sfId)},is_oa:true,from_publication_date:${sinceISO(60)}&sort=cited_by_count:desc&per-page=12&select=display_name,doi,publication_year`);
  return (j.results || []).filter(w => w.doi).map(w => ({ title: w.display_name, doi: w.doi.replace('https://doi.org/', ''), year: w.publication_year }));
}

// ---------- Notebook: OpenAlex works with abstracts and the facts used for a source's reliability card ----------
export const abstractFromInverted = inv => invAbstract(inv);
const oaNorm = w => ({
  oa: String(w.id || '').split('/').pop(), title: w.display_name || w.title || '', year: w.publication_year || '',
  doi: w.doi ? w.doi.replace('https://doi.org/', '') : null, pmcid: w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null, pmid: w.ids?.pmid ? String(w.ids.pmid).split('/').pop() : null,
  journal: w.primary_location?.source?.display_name || '', inDoaj: !!w.primary_location?.source?.is_in_doaj, type: w.type || '', retracted: !!w.is_retracted,
  citedBy: w.cited_by_count || 0, oaStatus: w.open_access?.oa_status || '', isOa: !!w.open_access?.is_oa,
  pdfUrl: w.best_oa_location?.pdf_url || null, landingUrl: w.best_oa_location?.landing_page_url || w.open_access?.oa_url || null,
  license: w.best_oa_location?.license || w.primary_location?.license || null, abstract: invAbstract(w.abstract_inverted_index),
  authors: (w.authorships || []).map(a => a.author?.display_name).filter(Boolean), refs: (w.referenced_works || []).map(u => u.split('/').pop()),
  related: (w.related_works || []).map(u => u.split('/').pop()), topics: (w.topics || []).slice(0, 4).map(t => t.display_name) });
export async function oaWork(idOrDoi) {
  const raw = String(idOrDoi).trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:/i, '');
  const id = /^W\d+$/i.test(raw) ? raw.toUpperCase() : 'doi:' + raw;
  return oaNorm(await getJSON(`${OA_HOST}/works/${encodeURIComponent(id)}`));
}
export async function oaWorksByIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 25) {
    const part = ids.slice(i, i + 25); if (!part.length) break;
    const j = await getJSON(`${OA_HOST}/works?filter=openalex:${part.join('|')}&per-page=25`);
    out.push(...(j.results || []).map(oaNorm));
  }
  return out;
}
export async function oaCiting(oaId, n = 12) {
  const j = await getJSON(`${OA_HOST}/works?filter=cites:${oaId},has_abstract:true&sort=cited_by_count:desc&per-page=${n}`);
  return (j.results || []).map(oaNorm);
}
export async function oaSearch(q, n = 10) {
  const j = await getJSON(`${OA_HOST}/works?search=${encodeURIComponent(q)}&filter=has_abstract:true&sort=relevance_score:desc&per-page=${n}`);
  return (j.results || []).map(oaNorm);
}
