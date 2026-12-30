// Open web search in the Research hub: deep links to Google, Google Scholar, DuckDuckGo and Bing (open in a new tab,
// since Google has no free, CORS-open search API), plus in-page results Evidara can fetch directly — DuckDuckGo's
// Instant Answer API and a Wikipedia overview — and an evidence-quality score (out of 5) computed from the real
// literature on the topic (Europe PMC counts of systematic reviews, trials and total studies). Nothing is invented;
// the score is a transparent signal, and the result can be saved to your Library.
import { h, toast, store } from './util.js';
import { icon } from './icons.js';

const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const enc = encodeURIComponent;
// Deep links that work without an API key.
export const webLinks = q => [
  ['Google', `https://www.google.com/search?q=${enc(q)}`],
  ['Google Scholar', `https://scholar.google.com/scholar?q=${enc(q)}`],
  ['DuckDuckGo', `https://duckduckgo.com/?q=${enc(q)}`],
  ['Bing', `https://www.bing.com/search?q=${enc(q)}`],
  ['PubMed', `https://pubmed.ncbi.nlm.nih.gov/?term=${enc(q)}`],
];

async function ddg(q) {
  try {
    const j = await (await fetch(`https://api.duckduckgo.com/?q=${enc(q)}&format=json&no_html=1&t=evidara`)).json();
    const out = [];
    if (j.AbstractText) out.push({ title: j.Heading || q, text: j.AbstractText, url: j.AbstractURL, src: j.AbstractSource || 'DuckDuckGo' });
    for (const t of (j.RelatedTopics || []).flatMap(t => t.Topics || [t])) if (t.Text && t.FirstURL) out.push({ title: t.Text.split(' - ')[0], text: t.Text, url: t.FirstURL, src: 'DuckDuckGo' });
    return out.slice(0, 8);
  } catch { return []; }
}
async function wiki(q) {
  try {
    const s = await (await fetch(`https://en.wikipedia.org/w/api.php?action=opensearch&limit=1&format=json&origin=*&search=${enc(q)}`)).json();
    const title = s[1]?.[0]; if (!title) return null;
    const p = await (await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${enc(title)}`)).json();
    return p.extract ? { title: p.title, text: p.extract, url: p.content_urls?.desktop?.page } : null;
  } catch { return null; }
}
async function epmc(query) {
  const c = async extra => +((await (await fetch(`${EPMC}/search?query=${enc(`(${query})${extra}`)}&format=json&resultType=idlist&pageSize=1`)).json()).hitCount || 0);
  const [total, sr, rct, guide] = await Promise.all([c(''), c(' AND (SYST_REV:y OR PUB_TYPE:"Meta-Analysis")'), c(' AND PUB_TYPE:"Randomized Controlled Trial"'), c(' AND PUB_TYPE:"Guideline"')]);
  return { total, sr, rct, guide };
}
// Transparent 1–5 evidence-availability score: how much high-level evidence exists on the topic. It is a signal about
// the amount and type of evidence, not a judgement of any single finding.
export function evidenceScore({ total, sr, rct, guide }) {
  let s = 0;
  if (total >= 50) s++; if (total >= 500) s++;
  if (rct >= 5) s++;
  if (sr >= 1) s++;
  if (sr >= 10 || guide >= 1) s++;
  return Math.max(1, Math.min(5, s || (total ? 1 : 1)));
}

export function webExploreSection() {
  const q = h('input', { type: 'search', class: 'bigsearch', 'aria-label': 'Search the open web', placeholder: 'Search the open web and gauge the evidence, e.g. "blood flow restriction training"' });
  const out = h('div', { class: 'wx-out' });
  const links = h('div', { class: 'wx-links' });
  const run = async () => {
    const term = q.value.trim(); if (term.length < 3) { toast('Type a topic'); return; }
    store.set('wxLast', term);
    import('./history.js').then(H => H.addSearch(term, 'hub')).catch(() => {});
    links.replaceChildren(h('span', { class: 'meta' }, 'Open in a new tab: '), ...webLinks(term).map(([n, u]) => h('a', { class: 'chip pick', href: u, target: '_blank', rel: 'noopener noreferrer' }, n, ' ↗')));
    out.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Reading the open web and weighing the evidence…'));
    const [dd, wk, counts] = await Promise.all([ddg(term), wiki(term), epmc(term).catch(() => null)]);
    const score = counts ? evidenceScore(counts) : null;
    const card = [];
    if (score) {
      const stars = '★'.repeat(score) + '☆'.repeat(5 - score);
      card.push(h('div', { class: 'wx-score card' },
        h('div', { class: 'wx-stars', title: 'Evidence availability, not a verdict on any finding' }, stars, h('b', {}, ` ${score}/5`)),
        h('div', { class: 'meta' }, `${counts.total.toLocaleString()} studies · ${counts.sr.toLocaleString()} systematic reviews/meta-analyses · ${counts.rct.toLocaleString()} randomised trials · ${counts.guide.toLocaleString()} guidelines (Europe PMC).`),
        h('div', { class: 'row' },
          h('a', { class: 'btn small', href: `#hub?q=${enc(term)}` }, 'Gather these in Evidara'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const L = await import('./library.js'); L.add({ kind: 'reading', title: `Web search: ${term} (evidence ${score}/5)`, source: `#hub?q=${enc(term)}`, folder: 'Web searches', design: '' }); L.addFolder('Web searches'); toast('Saved to Library · Web searches'); } }, icon('bookmark', 16), ' Save')),
        h('p', { class: 'wx-note meta' }, 'Score = how much high-level evidence exists on this topic (total, reviews, trials, guidelines). It does not say whether the evidence is positive or negative.')));
    }
    if (wk) card.push(h('div', { class: 'wx-item card' }, h('b', {}, '' + wk.title), h('p', {}, wk.text), wk.url ? h('a', { href: wk.url, target: '_blank', rel: 'noopener noreferrer', class: 'meta' }, 'Wikipedia ↗') : null));
    if (dd.length) card.push(h('div', { class: 'wx-item card' }, h('b', {}, 'From DuckDuckGo'), ...dd.map(r => h('div', { class: 'wx-dd' }, h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, r.title), h('span', { class: 'meta' }, ' ' + r.text.slice(0, 160))))));
    if (!wk && !dd.length && !score) card.push(h('div', { class: 'empty' }, 'No open-web results. Use the search-engine links above, which open the full results in a new tab.'));
    out.replaceChildren(...card);
  };
  q.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
  const last = store.get('wxLast', ''); if (last) q.value = last;
  return h('details', { class: 'card wx', open: false }, h('summary', {}, h('b', {}, 'Open web search'), ' — Google, DuckDuckGo and an evidence score'),
    h('p', { class: 'meta' }, 'Search the wider web for a topic, see a quick overview and how much research exists, then gather the studies inside Evidara. Google opens in a new tab; DuckDuckGo and the evidence score load here.'),
    h('div', { class: 'searchrow' }, q, h('button', { class: 'searchbtn', type: 'button', 'aria-label': 'Search the web', onclick: run }, '→')), links, out);
}
