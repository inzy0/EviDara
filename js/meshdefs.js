// "Key terms, defined" — the paper's own MeSH subject headings with the National Library of Medicine's definition
// (MeSH scope note) for each, fetched in one SPARQL query from id.nlm.nih.gov (public domain, CORS-enabled).
import { h } from './util.js';

const SPARQL = 'https://id.nlm.nih.gov/mesh/sparql';
const KEY = 'evidara.meshdef.v1';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = c => { try { const e = Object.entries(c); localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(e.slice(-800)))); } catch {} };
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// MeSH scope notes write cross-referenced headings in capitals ("degradation of INCRETINS"). Lower-case those runs
// so the definition reads naturally; short all-caps tokens (acronyms such as DNA, NIDDM) are kept.
const KEEP = /^(AIDS|COVID|SARS|MERS|HIV|DNA|RNA|ATP|NADPH?|LDL|HDL|BMI|ECG|EEG|MRI|CT|PET)$/;
const tidy = s => { const t = String(s).replace(/\b[A-Z][A-Z-]{2,}\b/g, w => KEEP.test(w) || (w.match(/[AEIOUY]/g) || []).length < 2 ? w : w.toLowerCase()); return t.charAt(0).toUpperCase() + t.slice(1); };

export async function definitions(labels) {
  const c = load(); const need = [...new Set(labels)].filter(l => !(l in c)).slice(0, 40);
  if (need.length) {
    const q = `PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX meshv: <http://id.nlm.nih.gov/mesh/vocab#>
SELECT DISTINCT ?d ?label ?note WHERE { VALUES ?label { ${need.map(l => `"${esc(l)}"@en`).join(' ')} }
  ?d a meshv:TopicalDescriptor ; rdfs:label ?label ; meshv:preferredConcept ?c . ?c meshv:scopeNote ?note . }`;
    const url = `${SPARQL}?format=JSON&limit=100&query=${encodeURIComponent(q)}`;
    const j = await (await fetch(url)).json();
    const got = {};
    for (const b of j.results?.bindings || []) got[b.label.value] = { ui: b.d.value.split('/').pop(), def: b.note.value.trim() };
    need.forEach(l => { c[l] = got[l] || null; });
    save(c);
  }
  return Object.fromEntries(labels.map(l => [l, c[l]]));
}

// Check-tag style headings (Humans, Male, Adult…) carry no topic meaning for a reader.
const CHECKTAGS = /^(Humans|Animals|Male|Female|Adult|Aged|Aged, 80 and over|Middle Aged|Young Adult|Adolescent|Child|Child, Preschool|Infant|Infant, Newborn|Mice|Rats|Pregnancy)$/;

export function meshCard(a) {
  const terms = [...new Set((a.mesh || []).map(String).filter(t => t && !CHECKTAGS.test(t)))].slice(0, 16);
  if (!terms.length) return null;
  const card = h('div', { class: 'card meshdefs' }, h('h3', {}, 'Key terms, defined'), h('p', { class: 'meta' }, 'Loading definitions from the National Library of Medicine…'));
  definitions(terms).then(d => {
    const rows = terms.filter(t => d[t]);
    if (!rows.length) { card.remove(); return; }
    card.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Key terms, defined'), h('span', { class: 'meta' }, `${rows.length} subject heading${rows.length === 1 ? '' : 's'}`)),
      h('p', { class: 'meta' }, 'The subject headings PubMed indexers gave this paper, with the NLM\u2019s own definition of each. Tap a term to search Evidara for it.'),
      h('dl', { class: 'meshdl' }, ...rows.map(t => h('div', { class: 'meshrow' },
        h('dt', {}, h('a', { href: `#feed?q=${encodeURIComponent(t)}` }, t), h('a', { class: 'meta', href: `https://meshb.nlm.nih.gov/record/ui?ui=${d[t].ui}`, target: '_blank', rel: 'noopener noreferrer', title: 'Open in the MeSH browser' }, ' MeSH ↗')),
        h('dd', {}, tidy(d[t].def))))),
      h('p', { class: 'meta ic-note' }, 'Definitions: Medical Subject Headings (MeSH), U.S. National Library of Medicine (public domain).'));
  }).catch(() => card.replaceChildren(h('h3', {}, 'Key terms, defined'), h('p', { class: 'meta' }, 'The NLM definitions service could not be reached right now.')));
  return card;
}
