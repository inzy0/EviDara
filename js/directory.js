// Directory of research databases for health, sports science, sports medicine and physiotherapy: free and paid.
// Evidara searches the open ones itself; the rest open their own search (with your query where the site supports
// it) and may need a subscription, an institutional login or a free account. Listed so nothing is hidden.
import { h } from './util.js';

const E = encodeURIComponent;
// [name, access, what it covers, url(q) or home]
export const DIRECTORY = [
  ['Open (searched inside Evidara)', [
    ['Europe PMC', 'Free', 'Life-science papers incl. PubMed and PubMed Central', q => `https://europepmc.org/search?query=${E(q)}`],
    ['OpenAlex', 'Free', '250M+ works, all disciplines', q => `https://openalex.org/works?search=${E(q)}`],
    ['OpenAIRE Explore', 'Free', 'EU open-science graph', q => `https://explore.openaire.eu/search/find/research-outcomes?fv0=${E(q)}&f0=q`],
    ['DOAJ', 'Free', 'Open-access journals', q => `https://doaj.org/search/articles?ref=quick-search&source=${E(JSON.stringify({ query: { query_string: { query: q, default_operator: 'AND' } } }))}`],
    ['PLOS', 'Free', 'PLOS journals', q => `https://journals.plos.org/plosone/search?q=${E(q)}`],
    ['Zenodo', 'Free', 'Open repository (CERN)', q => `https://zenodo.org/search?q=${E(q)}`],
    ['SportRxiv', 'Free', 'Sports-science preprints', () => 'https://sportrxiv.org'],
    ['medRxiv', 'Free', 'Health-science preprints', q => `https://www.medrxiv.org/search/${E(q)}`],
    ['ClinicalTrials.gov', 'Free', 'Registered trials', q => `https://clinicaltrials.gov/search?term=${E(q)}`],
  ]],
  ['Free to search on their own site', [
    ['PubMed', 'Free', 'MEDLINE biomedical literature (US NLM)', q => `https://pubmed.ncbi.nlm.nih.gov/?term=${E(q)}`],
    ['Google Scholar', 'Free', 'Broad scholarly search', q => `https://scholar.google.com/scholar?q=${E(q)}`],
    ['Semantic Scholar', 'Free', 'AI-assisted scholarly search', q => `https://www.semanticscholar.org/search?q=${E(q)}`],
    ['PEDro', 'Free', 'Physiotherapy Evidence Database: trials, reviews and guidelines rated for quality', () => 'https://pedro.org.au'],
    ['Cochrane Library', 'Free to search; some reviews need access', 'Cochrane systematic reviews and CENTRAL trials', () => 'https://www.cochranelibrary.com'],
    ['Epistemonikos', 'Free', 'Systematic reviews and their studies', q => `https://www.epistemonikos.org/en/search?q=${E(q)}`],
    ['Trip Database', 'Free (Pro tier paid)', 'Clinical evidence and guidelines', q => `https://www.tripdatabase.com/Searchresult?criteria=${E(q)}`],
    ['CORE', 'Free', 'Open-access papers from repositories', q => `https://core.ac.uk/search?q=${E(q)}`],
    ['BASE', 'Free', 'Bielefeld Academic Search Engine', q => `https://www.base-search.net/Search/Results?lookfor=${E(q)}`],
    ['The Lens', 'Free', 'Scholarly works and patents', q => `https://www.lens.org/lens/search/scholar/list?q=${E(q)}`],
    ['WHO ICTRP', 'Free', 'International trial registries', () => 'https://trialsearch.who.int'],
    ['CTRI (India)', 'Free', 'Clinical Trials Registry of India', () => 'https://ctri.nic.in'],
    ['Olympic World Library', 'Free', 'IOC library: Olympic and sport research', () => 'https://library.olympics.com'],
  ]],
  ['Subscription, institution or account', [
    ['SPORTDiscus (EBSCO)', 'Subscription', 'The main sports-science and sports-medicine database', () => 'https://www.ebsco.com/products/research-databases/sportdiscus'],
    ['CINAHL (EBSCO)', 'Subscription', 'Nursing and allied health, incl. physiotherapy', () => 'https://www.ebsco.com/products/research-databases/cinahl-database'],
    ['Embase (Elsevier)', 'Subscription', 'Biomedical and drug literature', () => 'https://www.embase.com'],
    ['Scopus (Elsevier)', 'Subscription', 'Citation database, all disciplines', q => `https://www.scopus.com/results/results.uri?src=s&s=${E(`TITLE-ABS-KEY(${q})`)}`],
    ['Web of Science (Clarivate)', 'Subscription', 'Citation database, all disciplines', () => 'https://www.webofscience.com'],
    ['Dimensions', 'Free account; full access paid', 'Publications, grants, trials, patents', q => `https://app.dimensions.ai/discover/publication?search_text=${E(q)}`],
    ['ScienceDirect (Elsevier)', 'Subscription for most full text', 'Elsevier journals, e.g. Physical Therapy in Sport, J Sci Med Sport', q => `https://www.sciencedirect.com/search?qs=${E(q)}`],
    ['SpringerLink', 'Subscription for most full text', 'Springer journals, e.g. Sports Medicine', q => `https://link.springer.com/search?query=${E(q)}`],
    ['Wiley Online Library', 'Subscription for most full text', 'Wiley journals, e.g. Scand J Med Sci Sports', q => `https://onlinelibrary.wiley.com/action/doSearch?AllField=${E(q)}`],
    ['Taylor & Francis Online', 'Subscription for most full text', 'e.g. Journal of Sports Sciences', q => `https://www.tandfonline.com/action/doSearch?AllField=${E(q)}`],
    ['SAGE Journals', 'Subscription for most full text', 'e.g. American Journal of Sports Medicine, Sports Health', q => `https://journals.sagepub.com/action/doSearch?AllField=${E(q)}`],
    ['Human Kinetics Journals', 'Subscription', 'e.g. J Sport Rehabilitation, IJSPP, J Athletic Training archive', q => `https://journals.humankinetics.com/search?q=${E(q)}`],
    ['JOSPT', 'Subscription', 'Journal of Orthopaedic & Sports Physical Therapy', q => `https://www.jospt.org/action/doSearch?AllField=${E(q)}`],
    ['BJSM (BMJ)', 'Subscription for most full text', 'British Journal of Sports Medicine', () => 'https://bjsm.bmj.com'],
  ]],
];

export function directoryPanel(query = '') {
  const q = String(query || '').trim();
  return h('div', { class: 'card dirpanel' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Search every other database'), h('span', { class: 'meta' }, q ? `for "${q}"` : '')),
    h('p', { class: 'meta' }, 'Evidara searches the open databases itself. These open in a new tab, with your search where the site allows it. Paid ones need a subscription or an institutional login; nothing is copied from them.'),
    ...DIRECTORY.map(([group, list]) => h('div', { class: 'dirgroup' }, h('b', {}, group),
      h('div', { class: 'dirgrid' }, ...list.map(([name, access, what, url]) => h('a', { class: 'dirrow', href: url(q), target: '_blank', rel: 'noopener noreferrer', title: what },
        h('span', {}, h('b', {}, name), h('span', { class: 'meta' }, what)), h('span', { class: `chip sm ${/^Free$/.test(access) ? 'ok' : /Subscription/.test(access) ? 'warn' : ''}` }, access)))))));
}
