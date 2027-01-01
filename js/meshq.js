// MeSH-aware search concepts for the Research hub. A plain query ("ankle sprain AND stages to return to sports AND
// basketball") is split into its concepts at AND. Inside each concept the longest phrases that are MeSH terms are
// found with the National Library of Medicine's MeSH lookup (public domain, CORS-enabled), and every entry term of the
// same MeSH concept is added as a synonym: "return to sports" also finds "return to play". Only synonyms of the SAME
// concept are used, never the broader heading, so "ankle sprains" does not widen to every ankle injury.
// Each mapped phrase is then REQUIRED (in any of its synonym forms); left-over words of a concept ("stages") rank
// results higher instead of removing them. So every added concept narrows the results, and every added detail
// re-orders them. Queries written with OR, NOT, brackets or quotes are expert searches and are used exactly as typed.
import * as B from './boolq.js';

const LOOK = 'https://id.nlm.nih.gov/mesh/lookup/term', SPARQL = 'https://id.nlm.nih.gov/mesh/sparql';
const KEY = 'evidara.meshq.v1';
const STOPW = new Set('a an the of to in on for and or with by at from into as is are was were be vs versus among during after before between within about than that this these those their its using use based via per how what which who whom why when where do does patients people adults study studies'.split(' '));
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
let MEM = null;
const mem = () => (MEM ||= load());
const save = () => { try { const e = Object.entries(mem()); localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(e.slice(-600)))); } catch { } };
const sig = s => [...new Set(B.words(s))].sort().join(' ');
const tokens = s => String(s).replace(/[^\p{L}\p{N}'\- ]+/gu, ' ').split(/\s+/).filter(Boolean);
const content = w => w.length > 1 && !STOPW.has(w.toLowerCase());

export function isPlain(q) { return !!q && !/[()"“”]|\bOR\b|\bNOT\b|\bNOR\b|(^|\s)-[\w"]/.test(q); }
const chunksOf = q => q.split(/\s+AND\s+|\s*[,;+&]\s*/i).map(s => s.trim()).filter(s => tokens(s).some(content));

async function withTimeout(pr, ms) { let t; try { return await Promise.race([pr, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]); } finally { clearTimeout(t); } }

// Exact MeSH terms for a phrase, ignoring case, word order and plurals: [{t: term id, label}]
async function lookSpan(span) {
  const k = 'l:' + sig(span); const c = mem(); if (k in c) return c[k];
  const probe = tokens(span).map(w => w.length > 3 ? w.replace(/s$/i, '') : w).join(' ');
  const r = await fetch(`${LOOK}?label=${encodeURIComponent(probe)}&match=contains&limit=50`);
  if (!r.ok) throw new Error('MeSH lookup ' + r.status);
  const want = sig(span);
  const hits = (await r.json()).filter(x => sig(x.label) === want).slice(0, 2).map(x => ({ t: String(x.resource).split('/').pop(), label: x.label }));
  c[k] = hits; save(); return hits;
}
// Every entry term of each term's own MeSH concept, plus the heading it sits under.
async function conceptsOf(ids) {
  const c = mem(), need = ids.filter(t => !(('c:' + t) in c));
  if (need.length) {
    const q = `PREFIX meshv: <http://id.nlm.nih.gov/mesh/vocab#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX mesh: <http://id.nlm.nih.gov/mesh/>
SELECT ?t ?c ?el ?dl ?pc WHERE { VALUES ?t { ${need.map(t => 'mesh:' + t).join(' ')} }
  ?c meshv:preferredTerm|meshv:term ?t . ?c (meshv:preferredTerm|meshv:term)/meshv:prefLabel ?el .
  ?d meshv:preferredConcept|meshv:concept ?c . ?d a meshv:TopicalDescriptor ; rdfs:label ?dl . OPTIONAL { ?d meshv:preferredConcept ?pc } }`;
    const r = await fetch(`${SPARQL}?format=JSON&query=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error('MeSH concepts ' + r.status);
    const rows = (await r.json()).results?.bindings || [];
    for (const t of need) {
      const mine = rows.filter(b => b.t.value.endsWith('/' + t));
      const heading = mine[0]?.dl?.value || null, preferred = mine.some(b => b.pc && b.pc.value === b.c.value);
      const terms = [...new Set(mine.map(b => b.el.value))];
      c['c:' + t] = { heading, preferred, terms };
    }
    save();
  }
  return Object.fromEntries(ids.map(t => [t, c['c:' + t] || { heading: null, preferred: false, terms: [] }]));
}

const quote = s => `"${String(s).replace(/"/g, '')}"`;
// Build the concepts for a query, or null when it is an expert boolean query / MeSH is unreachable.
export async function expand(q, { timeout = 9000 } = {}) {
  q = String(q || '').trim();
  if (!isPlain(q)) return null;
  const k = 'x:' + q.toLowerCase().replace(/\s+/g, ' '); if (mem()[k]) return build(mem()[k]);
  try { return await withTimeout(expandNow(q, k), timeout); } catch { return null; }
}
async function expandNow(q, key) {
  const chunks = chunksOf(q).slice(0, 8);
  const plans = chunks.map(text => {
    const tk = tokens(text), spans = [];
    for (let i = 0; i < tk.length; i++) for (let j = Math.min(tk.length - 1, i + 4); j >= i; j--)
      if (content(tk[i]) && content(tk[j])) spans.push({ i, j, text: tk.slice(i, j + 1).join(' ') });
    spans.sort((a, b) => (b.j - b.i) - (a.j - a.i));
    return { text, tk, spans: spans.slice(0, 10) };
  });
  const all = plans.flatMap(p => p.spans).slice(0, 24);
  const found = new Map();
  for (let i = 0; i < all.length; i += 24) await Promise.all(all.slice(i, i + 24).map(async s => { try { const h = await lookSpan(s.text); if (h.length) found.set(s, h[0]); } catch { } }));
  const picked = [];
  for (const p of plans) {
    const used = new Set(); p.hits = [];
    for (const s of p.spans) { const f = found.get(s); if (!f) continue; let free = true; for (let x = s.i; x <= s.j; x++) if (used.has(x)) free = false; if (!free) continue;
      for (let x = s.i; x <= s.j; x++) used.add(x); p.hits.push({ ...s, term: f }); picked.push(f.t); }
    p.left = p.tk.filter((w, x) => !used.has(x) && content(w));
  }
  const info = picked.length ? await conceptsOf([...new Set(picked)]) : {};
  const raw = { q, chunks: plans.map(p => ({ text: p.text, hits: p.hits.sort((a, b) => a.i - b.i).map(hh => ({ text: hh.text, label: hh.term.label, ...info[hh.term.t] })), left: p.left })) };
  if (!raw.chunks.some(c => c.hits.length)) return null;       // nothing in MeSH: plain matching, as before
  mem()[key] = raw; save();
  return build(raw);
}

function build(raw) {
  const concepts = [], soft = [];
  for (const ch of raw.chunks) {
    if (!ch.hits.length) { concepts.push({ text: ch.text, label: null, heading: null, syn: [] }); continue; }
    for (const hh of ch.hits) {
      const seen = new Set([sig(hh.text)]);
      const syn = [hh.label, ...(hh.terms || [])].filter(t => { const s = sig(t); if (!s || seen.has(s) || t.split(/\s+/).length > 6) return false; seen.add(s); return true; }).slice(0, 12);
      if (hh.preferred && hh.heading && !seen.has(sig(hh.heading))) syn.push(hh.heading);
      concepts.push({ text: hh.text, label: hh.label, heading: hh.heading, syn });
    }
    soft.push(...ch.left);
  }
  for (const c of concepts) c.alts = [B.words(c.text), ...c.syn.map(B.words)].filter(a => a.length);
  const softW = [...new Set(soft.flatMap(w => B.words(w)))];
  const has = (alt, t) => alt.every(w => t.includes(w));
  const hit = (c, t) => c.alts.some(a => has(a, t));
  const dbQuery = concepts.map(c => {
    const own = B.words(c.text).length > 1 ? `(${tokens(c.text).filter(content).join(' AND ')})` : tokens(c.text).filter(content)[0] || c.text;
    return c.syn.length ? `(${[own, ...c.syn.map(quote)].join(' OR ')})` : own;
  }).join(' AND ');
  return {
    q: raw.q, concepts, soft: [...new Set(soft)], dbQuery,
    test: text => { const t = String(text || '').toLowerCase(); return concepts.every(c => hit(c, t)); },
    score: it => {
      const ti = String(it.title || '').toLowerCase(), ab = String(it.abstract || '').toLowerCase();
      let s = 0;
      for (const c of concepts) s += hit(c, ti) ? 3 : 0;
      if (concepts.every(c => hit(c, ti))) s += 2;
      for (const w of softW) s += ti.includes(w) ? 2 : ab.includes(w) ? 1 : 0;
      return s;
    },
    explain: () => concepts.map(c => c.label ? `${c.text} [MeSH: ${c.label}${c.syn.filter(x => x !== c.label).length ? '; also ' + c.syn.filter(x => x !== c.label).slice(0, 4).join(', ') : ''}]` : c.text).join(' AND ') + (soft.length ? ` · ranked higher when they mention: ${[...new Set(soft)].join(', ')}` : ''),
  };
}
