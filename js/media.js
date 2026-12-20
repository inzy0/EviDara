// Media layer — P1 foundation: the license-aware schema, source matrix and topic taxonomy.
// No network here. The P2 adapters (YouTube / Podcast Index / PMC / Wikimedia / Internet Archive …)
// import these to turn whatever they fetch into one normalised, license-tagged record.
//
// Guiding rule (see docs/MEDIA_PIPELINE_PLAN.md): we INDEX everything we may, EMBED or STREAM from the
// source where that is the permitted mode, and DOWNLOAD / re-host ONLY genuinely open-licensed media
// (CC BY / public domain) verified at the primary source. normalizeRecord() is deliberately conservative:
// it never upgrades an item to embed/download unless both the source AND a verified licence allow it.

// ---- Licences ---------------------------------------------------------------
export const LICENSES = {
  'cc-by':        { name: 'CC BY 4.0',            url: 'https://creativecommons.org/licenses/by/4.0/',    reuse: true },
  'cc-by-sa':     { name: 'CC BY-SA 4.0',         url: 'https://creativecommons.org/licenses/by-sa/4.0/', reuse: true },
  'cc-by-nc':     { name: 'CC BY-NC 4.0',         url: 'https://creativecommons.org/licenses/by-nc/4.0/', reuse: true, noncommercial: true },
  'cc0':          { name: 'CC0 (public domain)',  url: 'https://creativecommons.org/publicdomain/zero/1.0/', reuse: true },
  'pd':           { name: 'Public domain',        url: '',                                                 reuse: true },
  'youtube-std':  { name: 'YouTube Standard Licence', url: 'https://www.youtube.com/t/terms',             reuse: false, embedOnly: true },
  'podcast-feed': { name: 'Publisher podcast feed',   url: '',                                            reuse: false, streamOrLink: true },
  'unknown':      { name: 'Licence not verified',     url: '',                                            reuse: false },
};

// ---- Actions ----------------------------------------------------------------
export const ACTIONS = { EMBED: 'embed', LINK: 'link', STREAM: 'stream', DOWNLOAD: 'download' };

// ---- Sources & what each may do by default ----------------------------------
// canRehost: true (always, for open-by-design sources) | 'if-verified' (only once the licence is verified
// CC/PD on that item) | false (never). defaultAction applies when re-host is not permitted.
export const SOURCES = {
  youtube:    { label: 'YouTube',             kind: 'video', api: 'YouTube Data API v3', key: true,       defaultAction: ACTIONS.EMBED,  defaultLicense: 'youtube-std',  canRehost: false,         canStream: false },
  youtube_cc: { label: 'YouTube (CC-BY)',     kind: 'video', api: 'YouTube Data API v3', key: true,       defaultAction: ACTIONS.EMBED,  defaultLicense: 'cc-by',        canRehost: false,         canStream: false },
  podcast:    { label: 'Podcast',             kind: 'audio', api: 'Podcast Index / RSS', key: 'optional', defaultAction: ACTIONS.LINK,   defaultLicense: 'podcast-feed', canRehost: false,         canStream: true },
  pmc:        { label: 'PMC open access',      kind: 'video', api: 'Europe PMC / PMC OA', key: false,      defaultAction: ACTIONS.LINK,   defaultLicense: 'cc-by',        canRehost: true,          canStream: false },
  wikimedia:  { label: 'Wikimedia Commons',   kind: 'video', api: 'Commons API',         key: false,      defaultAction: ACTIONS.LINK,   defaultLicense: 'cc-by-sa',     canRehost: true,          canStream: false },
  archive:    { label: 'Internet Archive',    kind: 'video', api: 'Internet Archive API', key: false,     defaultAction: ACTIONS.LINK,   defaultLicense: 'unknown',      canRehost: 'if-verified', canStream: false },
  zenodo:     { label: 'Zenodo',              kind: 'video', api: 'Zenodo API',          key: false,      defaultAction: ACTIONS.LINK,   defaultLicense: 'unknown',      canRehost: 'if-verified', canStream: false },
  gov:        { label: 'Public-domain gov',   kind: 'video', api: 'direct',              key: false,      defaultAction: ACTIONS.LINK,   defaultLicense: 'pd',           canRehost: true,          canStream: false },
};

// ---- Topic taxonomy (the six fields + anatomy/recovery) ----------------------
export const TOPICS = [
  ['sc',        '🏋️ Strength & conditioning'],
  ['physio',    '🧑‍⚕️ Physiotherapy & rehab'],
  ['sportsmed', '🩺 Sports medicine'],
  ['surgery',   '🔪 Sports & orthopaedic surgery'],
  ['nutrition', '🥗 Sports nutrition'],
  ['recovery',  '😴 Recovery & load management'],
  ['anatomy',   '🦴 Anatomy & physiology'],
];
const TOPIC_IDS = new Set(TOPICS.map(t => t[0]));

// ---- Resolution --------------------------------------------------------------
/** The single allowed action for a source + licence. Conservative: download only when permitted AND the
 *  licence is reusable (and verified, for 'if-verified' sources); otherwise the source's default mode. */
export function actionFor(source, licenseCode = 'unknown', { verified = false } = {}) {
  const s = SOURCES[source]; if (!s) return ACTIONS.LINK;
  const lic = LICENSES[licenseCode] || LICENSES.unknown;
  if (s.canRehost === true && lic.reuse) return ACTIONS.DOWNLOAD;
  if (s.canRehost === 'if-verified' && lic.reuse && verified) return ACTIONS.DOWNLOAD;
  return s.defaultAction;
}
export function canRehost(source, licenseCode = 'unknown', opts = {}) {
  return actionFor(source, licenseCode, opts) === ACTIONS.DOWNLOAD;
}
export function licenseInfo(code) { return LICENSES[code] || LICENSES.unknown; }

/**
 * @typedef {Object} MediaRecord
 * @property {string} id            source:url
 * @property {string} source        key of SOURCES
 * @property {'video'|'audio'} kind
 * @property {string} title
 * @property {string} creator       channel / show / authors
 * @property {string} published     ISO date (may be '')
 * @property {number} duration      seconds (0 if unknown)
 * @property {string} thumb
 * @property {string[]} topics      subset of TOPICS ids
 * @property {string} url           canonical page
 * @property {?string} embed        official-player iframe src (YouTube IFrame / IA embed) — playback, not re-host
 * @property {?string} stream       publisher stream url (podcast enclosure) — playback, not re-host
 * @property {?string} file         original media file — ONLY present when rehostable (verified CC/PD on a re-host source)
 * @property {boolean} rehostable   may be downloaded + re-hosted (the legally-sensitive flag)
 * @property {{code:string,name:string,url:string,verified:boolean}} license
 * @property {'embed'|'link'|'stream'|'download'} action  recommended primary interaction
 * @property {{available:boolean,source?:string,url?:string,text?:string}} transcript
 * @property {string} attribution
 * @property {string} provenance
 * @property {number} at
 */

// Which sources have an official embeddable player (embedding is playback via the source, never re-host).
const EMBED_OK = new Set(['youtube', 'youtube_cc', 'archive']);
const STREAM_OK = new Set(['podcast']);

/** Validate + fill a partial into a normalised, license-tagged MediaRecord. Throws on missing essentials.
 *  Never invents a licence (absent → source default, which is conservative) and keeps the re-host `file`
 *  ONLY when the item is actually rehostable. embed/stream point back at the source, so they are kept freely. */
export function normalizeRecord(p = {}) {
  const s = SOURCES[p.source];
  if (!s) throw new Error('media: unknown or missing source');
  if (!p.url) throw new Error('media: missing url');
  if (!p.title) throw new Error('media: missing title');
  const code = (p.license && p.license.code) || s.defaultLicense || 'unknown';
  const verified = !!(p.license && p.license.verified);
  const lic = LICENSES[code] || LICENSES.unknown;
  const rehostable = canRehost(p.source, code, { verified });
  const action = actionFor(p.source, code, { verified });
  const tr = p.transcript && p.transcript.available
    ? { available: true, source: p.transcript.source || '', url: p.transcript.url || '', text: p.transcript.text || '' }
    : { available: false };
  return {
    id: p.id || `${p.source}:${p.url}`,
    source: p.source,
    kind: p.kind || s.kind,
    title: String(p.title).slice(0, 300),
    creator: p.creator || '',
    published: p.published || '',
    duration: Number(p.duration) || 0,
    thumb: p.thumb || '',
    topics: Array.isArray(p.topics) ? p.topics.filter(t => TOPIC_IDS.has(t)) : [],
    url: p.url,
    embed: EMBED_OK.has(p.source) ? (p.embed || null) : null,
    stream: STREAM_OK.has(p.source) ? (p.stream || null) : null,
    file: rehostable ? (p.file || null) : null,
    rehostable,
    license: { code, name: lic.name, url: lic.url || '', verified },
    action,
    transcript: tr,
    attribution: p.attribution || p.creator || '',
    provenance: p.provenance || s.api,
    at: p.at || Date.now(),
  };
}

// ---- Curated allowlist loader (data/media/allowlist.json) --------------------
let _allow = null;
export async function loadAllowlist() {
  if (_allow) return _allow;
  try { _allow = await (await fetch('data/media/allowlist.json', { cache: 'no-cache' })).json(); }
  catch { _allow = { version: 0, sources: [] }; }
  return _allow;
}
