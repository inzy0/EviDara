// Influence & translation — NIH iCite (https://icite.od.nih.gov, public API, CORS-enabled, no key).
// Field-normalised citation influence (Relative Citation Ratio), citations from clinical articles, NIH's
// "approximate potential to translate" estimate and the human / animal / molecular position of the work.
// These are attention and translation signals from a public NIH dataset. They are not a quality grade.
import { h } from './util.js';

const API = 'https://icite.od.nih.gov/api/pubs';
const mem = new Map();

async function fetchPubs(pmids) {
  const ids = [...new Set(pmids.map(String).filter(p => /^\d+$/.test(p)))];
  const need = ids.filter(p => !mem.has(p));
  for (let i = 0; i < need.length; i += 200) {
    const chunk = need.slice(i, i + 200);
    const r = await fetch(`${API}?pmids=${chunk.join(',')}&legacy=false`);
    if (!r.ok) throw new Error('iCite ' + r.status);
    const j = await r.json();
    const got = new Map((j.data || []).map(d => [String(d.pmid), d]));
    chunk.forEach(p => mem.set(p, got.get(p) || null));
  }
  return ids.map(p => mem.get(p)).filter(Boolean);
}

// Many records at once (200 per request); returns Map pmid -> record (missing ones absent).
export async function iciteMany(pmids) { const recs = await fetchPubs(pmids); return new Map(recs.map(r => [String(r.pmid), r])); }
export async function icite(pmid) { return (await fetchPubs([pmid]))[0] || null; }

const fmt = (n, d = 2) => n == null || !isFinite(n) ? '—' : Number(n).toFixed(d);
const pct = n => Math.round(n * 100);

function byYear(rec) {
  const m = {};
  (rec.citedByPmidsByYear || []).forEach(o => { const y = Object.values(o)[0]; if (y) m[y] = (m[y] || 0) + 1; });
  return m;
}

function sparkline(rec) {
  const m = byYear(rec); const now = new Date().getFullYear();
  const from = Math.max(rec.pubYear || now, now - 14); const years = []; for (let y = from; y <= now; y++) years.push(y);
  if (!years.length) return null;
  const max = Math.max(1, ...years.map(y => m[y] || 0));
  const W = 320, H = 70, bw = W / years.length;
  const NS = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H + 14}`); svg.setAttribute('class', 'ic-spark'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Citations per year: ' + years.map(y => `${y} ${m[y] || 0}`).join(', '));
  years.forEach((y, i) => {
    const v = m[y] || 0, bh = v ? Math.max(2, (v / max) * H) : 0;
    const r = document.createElementNS(NS, 'rect'); r.setAttribute('x', i * bw + 1); r.setAttribute('y', H - bh); r.setAttribute('width', Math.max(1, bw - 2)); r.setAttribute('height', bh); r.setAttribute('rx', 2);
    const t = document.createElementNS(NS, 'title'); t.textContent = `${y}: ${v} citation${v === 1 ? '' : 's'}`; r.append(t); svg.append(r);
  });
  [years[0], years[years.length - 1]].forEach((y, k) => { const t = document.createElementNS(NS, 'text'); t.setAttribute('x', k ? W : 0); t.setAttribute('y', H + 12); t.setAttribute('text-anchor', k ? 'end' : 'start'); t.textContent = y; svg.append(t); });
  return svg;
}

// Triangle of biomedicine (Weber 2013, used by iCite): Human at top, Animal bottom-right, Molecular/Cellular bottom-left.
function triangle(rec) {
  const NS = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(NS, 'svg');
  const S = 60, cx = 90, cy = 80; const P = (x, y) => [cx + x * S, cy - y * S];
  svg.setAttribute('viewBox', '0 0 180 140'); svg.setAttribute('class', 'ic-tri'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Human ${pct(rec.human)}%, animal ${pct(rec.animal)}%, molecular/cellular ${pct(rec.molCell)}%`);
  const v = [P(0, 1), P(0.866, -0.5), P(-0.866, -0.5)];
  const poly = document.createElementNS(NS, 'polygon'); poly.setAttribute('points', v.map(p => p.join(',')).join(' ')); svg.append(poly);
  [['Human', v[0], 'middle', -6], ['Animal', v[1], 'end', 16], ['Mol/Cell', v[2], 'start', 16]].forEach(([l, p, a, dy]) => {
    const t = document.createElementNS(NS, 'text'); t.setAttribute('x', a === 'end' ? p[0] + 8 : a === 'start' ? p[0] - 8 : p[0]); t.setAttribute('y', p[1] + dy); t.setAttribute('text-anchor', a); t.textContent = l; svg.append(t); });
  if (rec.human + rec.animal + rec.molCell > 0) {
    const [x, y] = P(rec.xCoord || 0, rec.yCoord || 0);
    const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', 6); svg.append(c);
  }
  return svg;
}

export function influenceCard(pmid, { compact = false } = {}) {
  const card = h('div', { class: 'card icite' }, h('h3', {}, 'Influence & translation'), h('p', { class: 'meta' }, pmid ? 'Loading NIH iCite record…' : 'Needs a PubMed ID.'));
  if (!pmid) return card;
  (async () => {
    let rec; try { rec = await icite(pmid); } catch (e) { card.replaceChildren(h('h3', {}, 'Influence & translation'), h('p', { class: 'meta' }, 'NIH iCite could not be reached right now.')); return; }
    if (!rec) { card.replaceChildren(h('h3', {}, 'Influence & translation'), h('p', { class: 'meta' }, 'NIH iCite has no record for this paper yet. New PubMed papers usually appear within a few weeks.')); return; }
    const cites = rec.citedByPmidCount || 0, clin = (rec.citingClinicalPmids || []).length;
    const rcr = rec.rcr, prov = rec.rcrIsProvisional;
    const rcrLine = !cites ? 'No PubMed-indexed paper has cited it yet, so there is nothing to compare. New papers often take a year or more to be cited.' : rcr == null ? 'Not computed yet (needs at least one full year of citations).'
      : `${fmt(rcr)} — ${rcr >= 1 ? 'cited more' : 'cited less'} than the typical NIH-funded paper in its field (1.0)${rec.nihRcrPercentile == null ? '' : rec.nihRcrPercentile >= 99 ? '; in the top 1% of NIH-funded papers' : `; higher than ${fmt(rec.nihRcrPercentile, 0)}% of NIH-funded papers`}${prov ? '. Provisional: the paper is too new for a stable value.' : '.'}`;
    const stat = (k, v, s) => h('div', { class: 'ic-stat' }, h('b', {}, v), h('span', {}, k), s ? h('small', {}, s) : null);
    const body = [
      h('div', { class: 'rhead' }, h('h3', {}, 'Influence & translation'), h('a', { class: 'meta', href: `https://icite.od.nih.gov/analysis?pmids=${rec.pmid}`, target: '_blank', rel: 'noopener noreferrer' }, 'NIH iCite ↗')),
      h('div', { class: 'ic-stats' },
        stat('citations', String(cites), rec.pubYear ? `since ${rec.pubYear}` : null),
        stat('Relative Citation Ratio', fmt(rcr), prov ? 'provisional' : 'field-normalised'),
        stat('cited by clinical articles', String(clin), clin ? 'trials, guidelines, clinical studies' : null),
        stat('chance of clinical citation', rec.apt != null ? `~${pct(rec.apt)}%` : '—', 'NIH model estimate')),
      h('p', { class: 'meta' }, h('b', {}, 'Relative Citation Ratio: '), rcrLine),
    ];
    if (!compact) {
      body.push(h('div', { class: 'ic-viz' },
        h('figure', {}, sparkline(rec), h('figcaption', {}, 'Citations per year (PubMed-indexed citing papers)')),
        h('figure', {}, triangle(rec), h('figcaption', {}, `Where the work sits: human ${pct(rec.human)}% · animal ${pct(rec.animal)}% · molecular/cellular ${pct(rec.molCell)}%`))));
    }
    if (rec.isClinicalArticle) body.push(h('p', { class: 'meta' }, '✓ NIH classes this paper itself as a clinical article.'));
    const list = h('div', { class: 'ic-clin' }); body.push(list);
    if (clin) {
      list.append(h('p', { class: 'meta' }, 'Loading the most recent clinical articles that cite it…'));
      const ids = [...rec.citingClinicalPmids].sort((x, y) => y - x).slice(0, 6);
      fetchPubs(ids).then(rs => {
        rs.sort((x, y) => (y.pubYear || 0) - (x.pubYear || 0));
        list.replaceChildren(h('h4', {}, `Clinical articles citing this (${clin})`),
          h('ol', { class: 'readlist' }, ...rs.map(r => h('li', {}, h('a', { href: `#paper/MED:${r.pmid}` }, String(r.title || '').replace(/<[^>]+>/g, '')), h('span', { class: 'meta' }, ` · ${[r.journalNameIso, r.pubYear].filter(Boolean).join(' ')}`)))));
      }).catch(() => list.replaceChildren());
    }
    body.push(h('p', { class: 'meta ic-note' }, 'Citation counts and RCR measure attention within research, not whether a study is right or well done. A citation can be critical. Source: NIH Office of Portfolio Analysis, iCite (public domain).'));
    card.replaceChildren(...body);
  })();
  return card;
}
