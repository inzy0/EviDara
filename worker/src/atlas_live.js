// Evidence Atlas, live: PubMed counts for every MeSH disease heading, links between diseases that are studied together,
// and new conditions (MeSH supplementary disease concepts) added once PubMed shows real papers for them.
//
// Source: NCBI E-utilities (PubMed), from the Cloudflare cron: a small batch every minute off-peak, every 5 minutes
// otherwise (NCBI's guidance for large jobs), at most 3 requests a second. Counts:
//   heading   "<name>"[mh:noexp] AND <from>:3000[dp]            papers indexed with that exact heading, <from> to today
//   India     ... AND India[ad]                                 at least one author affiliation naming India
//   together  "<a>"[mh:noexp] AND "<b>"[mh:noexp] AND ...       papers indexed with both
//   concept   "<name>"[nm] AND ...                              papers tagged with a supplementary disease concept
// A link's lift = together x N / (a x b), N = MEDLINE-indexed papers in the same years: how many times more often the
// two are indexed together than if they were unrelated. Candidate partners come from the MeSH headings of a sample of
// each heading's papers; a pair is shown only after its own PubMed count has been measured. The sample comes from
// Europe PMC (its MEDLINE records carry the exact MeSH heading names, and it does not share NCBI's rate limit): its KW:
// search is broader than a heading (it matches any heading or keyword containing the words), so a sampled paper counts
// only when its own MeSH list holds the exact heading.
// Nothing is estimated or generated: every number is a PubMed hit count with its query recorded above.

export const ATL_FROM = 2016;
const EU = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const UA = { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)' };
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const YEARS = `${ATL_FROM}:3000[dp]`;
const qName = s => '"' + String(s).replace(/["\[\]]/g, ' ').replace(/\s+/g, ' ').trim() + '"';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

let ensured = false;
export async function atlEnsure(env) {
  if (ensured) return; ensured = true;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS atlas_node (id TEXT PRIMARY KEY, name TEXT NOT NULL, grp INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT \'mh\', parent TEXT, tn TEXT, world INTEGER, india INTEGER, counted_at TEXT, added_at TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_node_counted ON atlas_node (counted_at)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_node_added ON atlas_node (added_at)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_node_world ON atlas_node (kind, world, id)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_node_name ON atlas_node (name)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS atlas_link (a TEXT NOT NULL, b TEXT NOT NULL, seen INTEGER, n INTEGER, lift REAL, counted_at TEXT, PRIMARY KEY (a, b))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_link_b ON atlas_link (b)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_link_counted ON atlas_link (counted_at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS atlas_nb (id TEXT PRIMARY KEY, sample INTEGER, done_at TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS atlas_cand (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent TEXT NOT NULL, n INTEGER, tried_at TEXT)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS atlas_cand_tried ON atlas_cand (tried_at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (k TEXT PRIMARY KEY, data TEXT, updated_at TEXT)'),
  ]);
}
const getSet = async (env, k, d) => { const r = await env.DB.prepare('SELECT data FROM app_settings WHERE k = ?').bind(k).first(); try { return r ? JSON.parse(r.data) : d; } catch { return d; } };
const putSet = (env, k, v) => env.DB.prepare('INSERT OR REPLACE INTO app_settings (k, data, updated_at) VALUES (?, ?, ?)').bind(k, JSON.stringify(v), nowIso()).run();

// One E-utilities call, paced under NCBI's 3 requests/second limit (no API key). Cloudflare's outgoing addresses are
// shared, so NCBI sometimes answers 429 even at this pace: wait and retry (1.5 s, then 3 s); a third 429 ends the run.
async function eu(path, params, budget) {
  for (let attempt = 0; ; attempt++) {
    if (budget.left <= 0) throw new Error('budget');
    budget.left--;
    const wait = budget.next - Date.now(); if (wait > 0) await sleep(wait);
    budget.next = Date.now() + 1000;
    const r = await fetch((budget.base || EU) + path + '?' + new URLSearchParams({ tool: 'evidara', ...params }), { headers: UA, signal: AbortSignal.timeout(25000) });
    if (r.status === 429 && attempt < 2) { budget.rate = (budget.rate || 0) + 1; budget.next = Date.now() + 1500 * (attempt + 1); continue; }
    if (r.status === 429) throw new Error('rate');
    if (!r.ok) throw new Error('http ' + r.status);
    return r;
  }
}
// One Europe PMC page (for partner sampling). Counts against the same request budget; not paced by NCBI's limit.
async function epmc(params, budget) {
  for (let attempt = 0; ; attempt++) {
    if (budget.left <= 0) throw new Error('budget');
    budget.left--;
    const r = await fetch((budget.epmc || EPMC) + '?' + new URLSearchParams({ format: 'json', ...params }), { headers: { ...UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if ((r.status === 429 || r.status >= 500) && attempt < 2) { budget.rate = (budget.rate || 0) + 1; await sleep(1500 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error('epmc ' + r.status);
    return r;
  }
}
// MeSH headings of the sampled records that are really indexed with `name`, read with a text scan rather than JSON.parse
// (the free plan allows 10 ms of CPU per cron run; a 100-record page is ~750 KB). descriptorName occurs only inside
// meshHeadingList, so each chunk after a "meshHeadingList" marker holds that record's headings.
export function meshOfSample(txt, name) {
  const seen = new Map(); let papers = 0;
  for (const part of txt.split('"meshHeadingList":').slice(1)) {
    const names = new Set(); for (const m of part.matchAll(/"descriptorName":"((?:[^"\\]|\\.)*)"/g)) names.add(m[1].replace(/\\(.)/g, '$1'));
    if (!names.has(name)) continue;
    papers++; names.delete(name);
    for (const n of names) seen.set(n, (seen.get(n) || 0) + 1);
  }
  return { papers, seen };
}
async function count(term, budget) {
  const j = await (await eu('esearch.fcgi', { db: 'pubmed', retmode: 'json', rettype: 'count', term }, budget)).json();
  const n = Number(j?.esearchresult?.count);
  if (!Number.isFinite(n)) throw new Error('bad count');
  return n;
}
const related = (ta, tb) => { // one heading sits under the other in the MeSH tree (Infections > Bacterial Infections)
  const A = String(ta || '').split('|').filter(Boolean), B = String(tb || '').split('|').filter(Boolean);
  return A.some(x => B.some(y => x === y || x.startsWith(y + '.') || y.startsWith(x + '.')));
};

// One step of the background job, at most `calls` E-utilities requests. On the free plan a Worker invocation may make 50
// subrequests, and every D1 query counts as one (a batch counts once), so this reads settings in one query, does about
// eight more reads, and writes everything in a single batch at the end: about 10 queries + `calls` fetches.
export async function atlasTick(env, calls = 36) {
  await atlEnsure(env);
  const set = Object.fromEntries(((await env.DB.prepare("SELECT k, data FROM app_settings WHERE k IN ('atlas_lock', 'atlas_progress', 'atlas_total', 'atlas_nbcur')").all()).results || []).map(r => { try { return [r.k, JSON.parse(r.data)]; } catch { return [r.k, null]; } }));
  if (set.atlas_lock && Date.now() - set.atlas_lock.at < 4 * 60e3) return { skipped: 'running' };
  await putSet(env, 'atlas_lock', { at: Date.now() });
  const budget = { left: calls, next: 0, base: env.ATLAS_EU || EU, epmc: env.ATLAS_EPMC || EPMC }, did = { counted: 0, nb: 0, links: 0, cand: 0, added: 0, refreshed: 0 }, t = nowIso();
  const prog = set.atlas_progress || {}, W = [];                   // W: every write, committed together at the end
  const bump = (k, d = 1) => { prog[k] = (prog[k] || 0) + d; };
  const setRow = (k, v) => W.push(env.DB.prepare('INSERT OR REPLACE INTO app_settings (k, data, updated_at) VALUES (?, ?, ?)').bind(k, JSON.stringify(v), t));
  const nodeRow = (id, w, i) => W.push(env.DB.prepare('UPDATE atlas_node SET world = ?, india = ?, counted_at = ? WHERE id = ?').bind(w, i, t, id));
  let stop = '', total = set.atlas_total?.n || 0;
  try {
    // N: MEDLINE-indexed papers in the window, refreshed daily (the denominator of every lift)
    if (!set.atlas_total || Date.now() - set.atlas_total.at > 864e5) { total = await count(`medline[sb] AND ${YEARS}`, budget); setRow('atlas_total', { n: total, at: Date.now() }); }
    // 1. headings and added concepts not yet counted (counted_at index; an added concept arrives with its world count)
    const fresh = (await env.DB.prepare('SELECT id, name, kind, world FROM atlas_node WHERE counted_at IS NULL LIMIT ?').bind(Math.floor(budget.left / 2)).all()).results || [];
    for (const r of fresh) {
      if (budget.left < 2) break;
      const f = r.kind === 'scr' ? '[nm]' : '[mh:noexp]';
      const w = r.world != null && r.kind === 'scr' ? r.world : await count(`${qName(r.name)}${f} AND ${YEARS}`, budget);
      const i = await count(`${qName(r.name)}${f} AND ${YEARS} AND India[ad]`, budget);
      nodeRow(r.id, w, i); did.counted++; bump('counted');
    }
    if (!fresh.length) {
      // 2. partners: the other MeSH headings of up to 100 indexed papers per heading (Europe PMC, relevance order; only
      //    papers whose MeSH list holds the exact heading count), largest headings first, 2 headings a run. A cursor on
      //    (world, id) walks the headings without rescanning the table. Fewer than 20 exact papers: PubMed's sample instead. (KW:"Humans" OR KW:"Animals") keeps the sample
      //    to MEDLINE-indexed records, the ones that carry a MeSH list.
      const cur = set.atlas_nbcur || { w: 1e12, id: '' };
      const nb = (await env.DB.prepare("SELECT id, name, tn, world FROM atlas_node WHERE kind = 'mh' AND world >= 30 AND (world < ?1 OR (world = ?1 AND id > ?2)) ORDER BY world DESC, id LIMIT 2").bind(cur.w, cur.id).all()).results || [];
      const sampled = [];
      for (const r of nb) {
        if (budget.left < 12) break;
        let txt; try { txt = await (await epmc({ query: `KW:${qName(r.name)} AND (KW:"Humans" OR KW:"Animals") AND SRC:MED AND FIRST_PDATE:[${ATL_FROM}-01-01 TO ${nowIso().slice(0, 10)}]`, resultType: 'core', pageSize: '100' }, budget)).text(); }
        catch (e) { stop = String(e?.message || e); break; }  // keep what was sampled; this heading is retried next run
        let { papers, seen } = meshOfSample(txt, r.name);
        if (papers < 20) {  // broad headings ("Infections") are swamped by narrower ones in KW:; sample them on PubMed instead
          try {
            const ids = (await (await eu('esearch.fcgi', { db: 'pubmed', retmode: 'json', retmax: '60', sort: 'relevance', term: `${qName(r.name)}[mh:noexp] AND ${YEARS}` }, budget)).json())?.esearchresult?.idlist || [];
            seen = new Map(); papers = ids.length;
            if (ids.length) {
              const xml = await (await eu('efetch.fcgi', { db: 'pubmed', retmode: 'xml', id: ids.join(',') }, budget)).text();
              for (const art of xml.split('</PubmedArticle>')) { const ns = new Set([...art.matchAll(/<DescriptorName UI="D\d+"[^>]*>([^<]+)</g)].map(m => m[1].replace(/&amp;/g, '&'))); ns.delete(r.name); for (const n of ns) seen.set(n, (seen.get(n) || 0) + 1); }
            }
          } catch (e) { stop = String(e?.message || e); break; }
        }
        sampled.push({ r, papers, top: [...seen].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 24) });
      }
      const names = [...new Set(sampled.flatMap(x => x.top.map(([nm]) => nm)))].slice(0, 99);
      const byName = new Map(names.length ? (((await env.DB.prepare(`SELECT id, name, tn FROM atlas_node WHERE kind = 'mh' AND name IN (${names.map(() => '?').join(',')})`).bind(...names).all()).results) || []).map(k => [k.name, k]) : []);
      for (const { r, papers, top } of sampled) {
        const keep = top.map(([nm, c]) => [byName.get(nm), c]).filter(([k]) => k && k.id !== r.id && !related(r.tn, k.tn)).slice(0, 8);
        for (const [k, c] of keep) { const [a, b] = r.id < k.id ? [r.id, k.id] : [k.id, r.id]; W.push(env.DB.prepare('INSERT INTO atlas_link (a, b, seen) VALUES (?, ?, ?) ON CONFLICT(a, b) DO UPDATE SET seen = MAX(COALESCE(seen, 0), excluded.seen)').bind(a, b, c)); }
        W.push(env.DB.prepare('INSERT OR REPLACE INTO atlas_nb (id, sample, done_at) VALUES (?, ?, ?)').bind(r.id, papers, t));
        setRow('atlas_nbcur', { w: r.world, id: r.id });
        did.nb++; bump('nb'); bump('cands', keep.length);
      }
      if (stop) throw new Error(stop);
      // 3. measure candidate pairs (found by earlier runs)
      const pend = (await env.DB.prepare('SELECT l.a, l.b, x.name an, y.name bn, x.world aw, y.world bw FROM atlas_link l JOIN atlas_node x ON x.id = l.a JOIN atlas_node y ON y.id = l.b WHERE l.counted_at IS NULL LIMIT ?').bind(Math.max(0, budget.left - 4)).all()).results || [];
      for (const r of pend) {
        if (budget.left < 4) break;
        const n = await count(`${qName(r.an)}[mh:noexp] AND ${qName(r.bn)}[mh:noexp] AND ${YEARS}`, budget);
        const lift = total && r.aw && r.bw ? Math.round(n * total / (r.aw * r.bw) * 100) / 100 : null;
        W.push(env.DB.prepare('UPDATE atlas_link SET n = ?, lift = ?, counted_at = ? WHERE a = ? AND b = ?').bind(n, lift, t, r.a, r.b));
        did.links++; bump('links');
      }
      // 4. new conditions: supplementary disease concepts with at least 10 papers join the atlas next to their heading
      const cands = (await env.DB.prepare('SELECT c.id, c.name, c.parent, n.grp FROM atlas_cand c JOIN atlas_node n ON n.id = c.parent WHERE c.tried_at IS NULL LIMIT ?').bind(Math.min(6, Math.max(0, budget.left - 1))).all()).results || [];
      for (const r of cands) {
        if (budget.left < 1) break;
        const n = await count(`${qName(r.name)}[nm] AND ${YEARS}`, budget);
        W.push(env.DB.prepare('UPDATE atlas_cand SET n = ?, tried_at = ? WHERE id = ?').bind(n, t, r.id));
        if (n >= 10) { W.push(env.DB.prepare("INSERT OR IGNORE INTO atlas_node (id, name, grp, kind, parent, world, added_at) VALUES (?, ?, ?, 'scr', ?, ?, ?)").bind(r.id, r.name, r.grp, r.parent, n, t)); did.added++; bump('added'); }
        did.cand++; bump('tried');
      }
      // 5. keep it current: recount the oldest headings (older than 30 days)
      if (budget.left >= 2) {
        const old = new Date(Date.now() - 30 * 864e5).toISOString();
        const stale = (await env.DB.prepare('SELECT id, name, kind FROM atlas_node WHERE counted_at < ? ORDER BY counted_at LIMIT ?').bind(old, Math.floor(budget.left / 2)).all()).results || [];
        for (const r of stale) {
          if (budget.left < 2) break;
          const f = r.kind === 'scr' ? '[nm]' : '[mh:noexp]';
          const w = await count(`${qName(r.name)}${f} AND ${YEARS}`, budget), i = await count(`${qName(r.name)}${f} AND ${YEARS} AND India[ad]`, budget);
          nodeRow(r.id, w, i); did.refreshed++;
        }
      }
    }
  } catch (e) { stop = String(e?.message || e); }
  prog.last = t; prog.lastStop = stop || null; prog.lastRetries = budget.rate || 0;
  setRow('atlas_progress', prog);
  W.push(env.DB.prepare('DELETE FROM app_settings WHERE k = ?').bind('atlas_lock'));
  await env.DB.batch(W);
  return { ...did, writes: W.length, callsLeft: budget.left, retried: budget.rate || 0, stop: stop || null };
}

// GET /atlas/live[?since=ISO]: counts measured (since that time), the concepts added, and the job's progress.
export async function atlasLive(env, since) {
  await atlEnsure(env);
  const s = since && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(since) ? since : null;
  const nodes = s
    ? await env.DB.prepare('SELECT id, world, india, counted_at FROM atlas_node WHERE counted_at > ? LIMIT 6000').bind(s).all()
    : await env.DB.prepare('SELECT id, world, india, counted_at FROM atlas_node WHERE counted_at IS NOT NULL').all();
  const extra = s
    ? await env.DB.prepare('SELECT id, name, grp, parent FROM atlas_node WHERE kind = \'scr\' AND added_at > ?').bind(s).all()
    : await env.DB.prepare('SELECT id, name, grp, parent FROM atlas_node WHERE kind = \'scr\'').all();
  const prog = await getSet(env, 'atlas_progress', {}), tot = await getSet(env, 'atlas_total', null);
  return {
    now: nowIso(), from: ATL_FROM, total: tot?.n || null, progress: prog,
    nodes: (nodes.results || []).map(r => [r.id, r.world, r.india, r.counted_at]),
    extra: (extra.results || []).map(r => [r.id, r.name, r.grp, r.parent]),
  };
}

// GET /atlas/links?id=D...: measured partners of one heading, most-studied first.
export async function atlasLinks(env, id) {
  await atlEnsure(env);
  if (!/^[CD]\d{5,10}$/.test(String(id || ''))) return { id, links: [] };
  const r = await env.DB.prepare('SELECT CASE WHEN a = ?1 THEN b ELSE a END other, n, lift, seen FROM atlas_link WHERE (a = ?1 OR b = ?1) AND n IS NOT NULL ORDER BY n DESC LIMIT 12').bind(id).all();
  const pend = await env.DB.prepare('SELECT COUNT(*) c FROM atlas_link WHERE (a = ?1 OR b = ?1) AND n IS NULL').bind(id).first();
  const nb = await env.DB.prepare('SELECT sample, done_at FROM atlas_nb WHERE id = ?').bind(id).first();
  return { id, links: (r.results || []).map(x => [x.other, x.n, x.lift, x.seen]), pending: pend?.c || 0, sampled: nb ? { papers: nb.sample, at: nb.done_at } : null };
}
