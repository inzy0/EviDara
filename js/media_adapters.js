// Media pipeline — P2 keyless adapters (no API keys, no backend). Each runs in the browser against a
// public, CORS-friendly API (same pattern as picosmap's Europe PMC / OpenAlex calls) and returns
// normalised, licence-tagged MediaRecords via media.js. The pure map*() functions are split from the
// fetchers so they can be unit-tested offline. Licence is read from the source's own metadata — never
// guessed; anything we can't verify falls back to link-only (normalizeRecord enforces this).
//
// Sources here: Wikimedia Commons (CC/PD video), Internet Archive (movies; re-host only CC/PD),
// PMC open access (CC-BY supplementary video parsed from the article's full-text XML).

import { normalizeRecord } from './media.js';
import { CONFIG } from './config.js';

const stripHtml = s => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const vidExt = /\.(mp4|mov|avi|webm|m4v|ogv|mkv)(["'?)\s]|$)/i;

// ---------------------------------------------------------------------------
// Licence mapping (from each source's own metadata → our LICENSES codes)
// ---------------------------------------------------------------------------
export function mapCcString(raw) {
  const s = String(raw || '').toLowerCase();
  if (!s) return { code: 'unknown', verified: false };
  if (s.includes('cc0') || s.includes('zero')) return { code: 'cc0', verified: true };
  if (s.includes('publicdomain') || s.includes('public domain') || s.includes('/mark/') || s === 'pd' || s.includes('pdm')) return { code: 'pd', verified: true };
  if (s.includes('by-sa')) return { code: 'cc-by-sa', verified: true };
  if (s.includes('by-nc')) return { code: 'cc-by-nc', verified: true };
  if (s.includes('by')) return { code: 'cc-by', verified: true };
  return { code: 'unknown', verified: false };
}

// ---------------------------------------------------------------------------
// Wikimedia Commons  (MediaWiki API, CORS via origin=*)
// ---------------------------------------------------------------------------
export function mapWikimedia(json, topics = []) {
  const pages = (json && json.query && json.query.pages) || {};
  const out = [];
  for (const p of Object.values(pages)) {
    const ii = (p.imageinfo || [])[0]; if (!ii) continue;
    if (!/^video\//i.test(ii.mime || '') && !vidExt.test(ii.url || '')) continue;
    const ext = ii.extmetadata || {};
    const lic = mapCcString((ext.License && ext.License.value) || (ext.LicenseShortName && ext.LicenseShortName.value) || '');
    const artist = stripHtml(ext.Artist && ext.Artist.value);
    try {
      out.push(normalizeRecord({
        source: 'wikimedia', kind: 'video',
        title: String(p.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, ''),
        creator: artist, url: ii.descriptionurl || ii.url, file: ii.url, thumb: ii.thumburl || '',
        topics, license: lic, attribution: artist || 'Wikimedia Commons', provenance: 'Wikimedia Commons',
      }));
    } catch { /* skip malformed */ }
  }
  return out;
}
export async function searchWikimedia(query, { topics = [], limit = 20 } = {}) {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*`
    + `&generator=search&gsrsearch=${encodeURIComponent('filetype:video ' + query)}&gsrnamespace=6&gsrlimit=${limit}`
    + `&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=360`;
  const j = await (await fetch(u)).json();
  return mapWikimedia(j, topics);
}

// ---------------------------------------------------------------------------
// Internet Archive  (advancedsearch, CORS)
// ---------------------------------------------------------------------------
export function mapArchive(json, topics = []) {
  const docs = (json && json.response && json.response.docs) || [];
  const out = [];
  for (const d of docs) {
    if (!d.identifier) continue;
    const lic = mapCcString(d.licenseurl || '');
    try {
      out.push(normalizeRecord({
        source: 'archive', kind: 'video',
        title: Array.isArray(d.title) ? d.title[0] : (d.title || d.identifier),
        creator: Array.isArray(d.creator) ? d.creator.join(', ') : (d.creator || ''),
        published: d.year ? String(d.year) : (d.publicdate || ''),
        url: `https://archive.org/details/${d.identifier}`,
        embed: `https://archive.org/embed/${d.identifier}`,
        file: lic.code !== 'unknown' ? `https://archive.org/download/${d.identifier}` : null,
        thumb: `https://archive.org/services/img/${d.identifier}`,
        topics, license: lic, attribution: 'Internet Archive', provenance: 'Internet Archive',
      }));
    } catch { /* skip */ }
  }
  return out;
}
export async function searchArchive(query, { topics = [], limit = 20 } = {}) {
  const q = `mediatype:(movies) AND (${query})`;
  const u = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}`
    + `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&fl[]=publicdate&fl[]=licenseurl`
    + `&sort[]=downloads+desc&rows=${limit}&page=1&output=json`;
  const j = await (await fetch(u)).json();
  return mapArchive(j, topics);
}

// ---------------------------------------------------------------------------
// PMC open access  (Europe PMC search → per-article full-text XML → supplementary video)
// ---------------------------------------------------------------------------
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
// Pull <media>/<supplementary-material> video hrefs out of a PMC full-text XML string (regex, so it
// runs the same in the browser and in node tests — no DOMParser dependency).
export function pmcVideoHrefs(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<media\b[^>]*>/gi)) {
    const tag = m[0];
    const href = (tag.match(/xlink:href="([^"]+)"/i) || [])[1];
    if (!href) continue;
    if (/mimetype="video"/i.test(tag) || vidExt.test(href)) out.push(href.replace(/^.*\//, ''));
  }
  return [...new Set(out)];
}
export function mapPmcXml(xml, meta = {}, topics = []) {
  const hrefs = pmcVideoHrefs(xml);
  if (!hrefs.length || !meta.pmcid) return [];
  const lic = mapCcString(meta.license || '');
  return hrefs.map((href, i) => {
    try {
      return normalizeRecord({
        source: 'pmc', kind: 'video',
        title: (meta.title || meta.pmcid) + (hrefs.length > 1 ? ` — video ${i + 1}` : ''),
        creator: meta.authors || '', published: meta.year || '',
        url: `https://europepmc.org/article/PMC/${meta.pmcid.replace(/^PMC/i, '')}`,
        file: `https://www.ncbi.nlm.nih.gov/pmc/articles/${meta.pmcid}/bin/${href}`,
        thumb: '', topics, license: lic, attribution: meta.authors || 'PMC open access', provenance: 'PMC open access',
      });
    } catch { return null; }
  }).filter(Boolean);
}
// NOTE (verified live 2026-12-20): Europe PMC's fullTextXML strips <supplementary-material>/<media>, so
// there is no video href to extract this way — searchPmcVideo returns nothing in practice. Real PMC
// supplementary video lives in the NCBI OA package (tar.gz), which must be fetched + unpacked server-side
// (a P4 ingest job), not in the browser. The mapPmcXml/pmcVideoHrefs parsers are kept for that P4 use.
// Left here (not called by searchKeyless) so the keyless browser search stays fast and only returns
// sources that actually deliver.
export async function searchPmcVideo(query, { topics = [], limit = 10 } = {}) {
  const su = `${EPMC}/search?query=${encodeURIComponent(`(${query}) AND OPEN_ACCESS:y AND IN_EPMC:y`)}`
    + `&resultType=core&format=json&pageSize=${limit}`;
  const sj = await (await fetch(su)).json();
  const results = (sj.resultList && sj.resultList.result) || [];
  const out = [];
  await Promise.all(results.filter(r => r.pmcid).map(async r => {
    try {
      const xml = await (await fetch(`${EPMC}/PMC/${r.pmcid}/fullTextXML`)).text();
      const recs = mapPmcXml(xml, { pmcid: r.pmcid, title: r.title, authors: r.authorString, year: r.pubYear, license: r.license }, topics);
      out.push(...recs);
    } catch { /* article without accessible XML */ }
  }));
  return out;
}

// ---------------------------------------------------------------------------
// Keyed sources (P2) — the keys live in the Cloudflare Worker, never in the browser.
// Each adapter calls the Worker's /media/<source> endpoint, gets PARTIALS, and finalises them through the
// SAME normalizeRecord() as the keyless sources (one place decides embed/stream/re-host). When CONFIG.apiUrl
// is unset (this-device mode) or the owner's key is not set yet, the Worker answers {disabled:true} and these
// return [] — the hub then simply shows the keyless sources. YouTube/podcasts are never re-hosted: the Worker
// returns only the official player URL (youtube-nocookie) / the publisher's own page.
const apiBase = () => String(CONFIG.apiUrl || '').replace(/\/$/, '');
async function fetchKeyed(path) {
  if (!apiBase()) return { items: [], disabled: true };
  try {
    const r = await fetch(apiBase() + path, { headers: { Accept: 'application/json' } });
    const j = await r.json().catch(() => ({}));
    return { items: Array.isArray(j.items) ? j.items : [], disabled: !!j.disabled, error: j.error };
  } catch { return { items: [], error: 'unreachable' }; }
}
// Map a Worker partial → a normalised MediaRecord (skips anything malformed, same as the keyless mappers).
function mapKeyed(items, topics = []) {
  const out = [];
  for (const p of (Array.isArray(items) ? items : [])) {
    try { out.push(normalizeRecord({ ...p, topics: p.topics && p.topics.length ? p.topics : topics })); } catch { /* skip */ }
  }
  return out;
}
export async function searchYouTube(query, { topics = [], max = 18, order = 'relevance', cc = false, channel = '' } = {}) {
  const qs = new URLSearchParams({ q: query, topics: topics.join(','), max: String(max), order });
  if (cc) qs.set('cc', '1');
  if (channel) qs.set('channel', channel);
  const { items } = await fetchKeyed('/media/youtube?' + qs);
  return mapKeyed(items, topics);
}
// A curated channel's own recent uploads (no search term) — embed-and-link only, same as searchYouTube.
// Needs the owner's YouTube Data API key on the Worker; returns [] until then.
export async function searchYouTubeChannel(channelId, { topics = [], max = 12 } = {}) {
  if (!channelId) return [];
  return searchYouTube('', { topics, max, order: 'date', channel: channelId });
}
// KEYLESS in-built playback. A channel's uploads play IN-SITE with NO API key: the uploads playlist (UU…,
// derived from the channel's UC… id) embedded in YouTube's privacy player. Works on the static site today —
// nothing downloaded or re-hosted; YouTube serves the player. Returns '' for a malformed id.
export function channelUploadsEmbed(channelId) {
  if (!/^UC[\w-]{20,24}$/.test(channelId || '')) return '';
  return 'https://www.youtube-nocookie.com/embed/videoseries?list=UU' + channelId.slice(2) + '&rel=0&modestbranding=1';
}
// A curated educational playlist embedded in the privacy player (keyless), for owner-pinned learning playlists.
export function playlistEmbed(listId) {
  if (!/^[\w-]{12,40}$/.test(listId || '')) return '';
  return 'https://www.youtube-nocookie.com/embed/videoseries?list=' + listId + '&rel=0&modestbranding=1';
}
// KEYLESS individual recent videos from a curated channel, via the Worker's public-RSS reader (/media/ytfeed —
// no YouTube Data API key, just a deployed Worker). Each is a normalised, embed-and-link record the hub can play
// in-site and let the reader note. Returns [] when the Worker route isn't deployed yet.
export async function channelFeed(channelId, { topics = [], max = 15 } = {}) {
  if (!/^UC[\w-]{20,24}$/.test(channelId || '')) return [];
  const qs = new URLSearchParams({ channel: channelId, max: String(max) });
  if (topics.length) qs.set('topics', topics.join(','));
  const { items } = await fetchKeyed('/media/ytfeed?' + qs);
  return mapKeyed(items, topics);
}
export async function searchPodcasts(query, { topics = [], max = 12 } = {}) {
  const qs = new URLSearchParams({ q: query, topics: topics.join(','), max: String(max) });
  const { items } = await fetchKeyed('/media/podcasts?' + qs);
  return mapKeyed(items, topics);
}

// ---------------------------------------------------------------------------
// Combined searches
// ---------------------------------------------------------------------------
export function dedupe(records) {
  const seen = new Map();
  for (const r of records) { const k = (r.file || r.url || r.id).toLowerCase(); if (!seen.has(k)) seen.set(k, r); }
  return [...seen.values()];
}
export async function searchKeyless(query, { topics = [], limit = 20 } = {}) {
  // Wikimedia Commons + Internet Archive both verified live to return CC/PD video via CORS.
  // PMC supplementary video is deferred to the P4 server-side ingest (see searchPmcVideo note).
  const results = await Promise.allSettled([
    searchWikimedia(query, { topics, limit }),
    searchArchive(query, { topics, limit }),
  ]);
  const all = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  return dedupe(all);
}
// Everything we can reach for this query: keyless (always) + keyed (when their keys are set). Keyed sources that
// are off or unreachable contribute nothing and never break the search. Keyless results come first.
export async function searchMedia(query, { topics = [], limit = 20, youtube = true, podcasts = true } = {}) {
  const jobs = [searchKeyless(query, { topics, limit })];
  if (youtube) jobs.push(searchYouTube(query, { topics, max: Math.min(25, limit) }));
  if (podcasts) jobs.push(searchPodcasts(query, { topics, max: Math.min(20, limit) }));
  const settled = await Promise.allSettled(jobs);
  return dedupe(settled.flatMap(r => r.status === 'fulfilled' ? r.value : []));
}
