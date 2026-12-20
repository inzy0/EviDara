// Sources, licences & credits (#attribution). One honest place that credits every platform Evidara reads,
// states the licence/terms its content is governed by, and shows how Evidara stays inside those terms — plus a
// plain legal-safety section. Nothing here is legal advice; it records what Evidara actually does. Keep the
// media rows in step with js/media.js (SOURCES) and js/media_adapters.js, and the research rows with js/about.js.
import { h } from './util.js';
import { icon } from './icons.js';

const view = document.getElementById('view');

// A contributing platform: what it gives us, the licence its content carries, how we credit it, and the concrete
// steps we take to stay within its terms. `live` false = wired but switched off until its key/stage is set.
const GROUPS = [
  ['Video — “Watch & listen”', 'A YouTube learning hub: education-first channels and videos across strength & conditioning, performance, physiotherapy, sports medicine, surgery, nutrition, recovery and anatomy — chosen for teaching value, not brand or product promotion, and not endorsements. Everything plays in YouTube’s own player (embed-and-link only; nothing is downloaded or re-hosted).', [
    {
      name: 'YouTube', url: 'https://www.youtube.com', live: true,
      supplies: 'Curated, education-first channels and search across the fields — plus Creative-Commons talks where a creator marks them.',
      licence: 'YouTube Standard Licence, or CC BY where the creator marks it',
      credit: 'Creator name, channel link and the video’s own licence; played only through YouTube’s official embedded player. Channels are listed for teaching value, not as endorsements.',
      comply: 'Embed-and-link only — never downloaded or re-hosted, ads and the creator’s branding left intact, no claim of endorsement, channels chosen for learning not promotion. Curated channels link out today; in-hub search and a channel’s recent videos turn on once the site owner sets a YouTube Data API key, under the YouTube API Services Terms.',
      terms: ['API Services Terms', 'https://developers.google.com/youtube/terms/api-services-terms-of-service'],
    },
    {
      name: 'Wikimedia Commons', url: 'https://commons.wikimedia.org', live: false, badge: 'Not shown',
      supplies: 'Freely-licensed medical, anatomy and movement video and animation.',
      licence: 'Per file — CC BY-SA, CC BY, CC0 or public domain',
      credit: 'If shown, each clip would carry its uploader/author, the exact licence and a link back to the file page.',
      comply: 'Not currently shown — Watch & listen is YouTube-only. The open-licence adapter is kept in the code for a future open-media stage, where authorship and licence (including CC BY-SA share-alike) travel with every item and a file is re-hosted only under a verified free licence.',
      terms: ['Terms of Use', 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use'],
    },
    {
      name: 'Internet Archive', url: 'https://archive.org', live: false, badge: 'Not shown',
      supplies: 'Open lectures, educational film and public-domain footage.',
      licence: 'Per item — often public domain or CC; otherwise all-rights-reserved',
      credit: 'If shown, each item would carry the contributor, its stated licence and a link to the archive.org details page.',
      comply: 'Not currently shown — Watch & listen is YouTube-only. The adapter is kept for a future open-media stage (embed-and-link via the Archive’s own player; re-host only verified CC/public-domain items).',
      terms: ['Terms of Use', 'https://archive.org/about/terms.php'],
    },
    {
      name: 'Europe PMC / PMC open access', url: 'https://europepmc.org', live: false, badge: 'Future stage',
      supplies: 'Supplementary video attached to open-access papers.',
      licence: 'The paper’s own CC licence (CC BY / CC BY-NC / CC0)',
      credit: 'If shown, each clip would carry the paper’s authors, licence and a link to the article.',
      comply: 'From the open-access subset only, under each article’s declared licence. Returns in the server-side open-access-package stage (the browser full-text route omits the media).',
      terms: ['Copyright & licences', 'https://europepmc.org/Copyright'],
    },
    {
      name: 'Podcast Index / publisher feeds', url: 'https://podcastindex.org', live: false, badge: 'Not shown',
      supplies: 'Health, sports-science and clinical podcasts.',
      licence: 'Publisher’s own feed — stream or link',
      credit: 'If shown, the show, episode and publisher would be named and linked, and played from the publisher’s own feed.',
      comply: 'Not currently shown — Watch & listen is YouTube-only. If re-enabled, audio would stream or link from the publisher’s feed with no audio re-hosted, and would need the owner’s Podcast Index key.',
      terms: ['Podcast Index', 'https://podcastindex.org'],
    },
  ]],
  ['Research databases & open-access literature', 'Where Evidara’s papers, abstracts and full text come from. Open databases are searched inside Evidara; others open on their own site. Nothing is copied from a paywalled source — its title, abstract and a credited link appear, and reading it needs the publisher.', [
    { name: 'Europe PMC', url: 'https://europepmc.org', live: true, supplies: 'Open-access papers and full text (includes PubMed and PubMed Central).', licence: 'Each article’s own licence', credit: 'Named as the record source; every article governed by its own licence.', comply: 'Full text shown only for the open-access subset, under the article’s declared licence.', terms: ['Terms', 'https://europepmc.org/Copyright'] },
    { name: 'OpenAlex', url: 'https://openalex.org', live: true, supplies: 'CC0 index of 250M+ works: open-access feed, authors, institutions.', licence: 'CC0 (metadata)', credit: 'Credited as the index behind the feed, authors and map.', comply: 'Uses the open metadata as published; links out to each work.', terms: ['Terms', 'https://docs.openalex.org/additional-help/terms'] },
    { name: 'DOAJ', url: 'https://doaj.org', live: true, supplies: 'Directory of Open Access Journals — fully open-access articles.', licence: 'Each journal’s open licence', credit: 'Named as the directory source.', comply: 'Links to the article under its own open licence.', terms: ['About', 'https://doaj.org/about/'] },
    { name: 'Zenodo (CERN)', url: 'https://zenodo.org', live: true, supplies: 'Open repository: publications, theses and reports.', licence: 'Per record (often CC)', credit: 'Named with each record and its licence.', comply: 'Links to the record under its stated licence.', terms: ['Terms', 'https://about.zenodo.org/terms/'] },
    { name: 'OpenAIRE Graph', url: 'https://graph.openaire.eu', live: true, supplies: 'EU open-science graph of open-access publications.', licence: 'CC BY', credit: 'Named as the open-science graph source.', comply: 'Uses the open graph as published.', terms: ['Terms', 'https://www.openaire.eu/terms'] },
    { name: 'PLOS', url: 'https://plos.org', live: true, supplies: 'PLOS One, PLOS Medicine and the other PLOS journals.', licence: 'CC BY', credit: 'Named as publisher; articles CC BY.', comply: 'Reuse with attribution, as CC BY allows.', terms: ['Licence', 'https://plos.org/license/'] },
    { name: 'Crossref', url: 'https://www.crossref.org', live: true, supplies: 'Registered journal-article metadata.', licence: 'Open metadata', credit: 'Credited as the metadata registry.', comply: 'Uses open metadata; links to the work.', terms: ['Terms', 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/'] },
    { name: 'SportRxiv', url: 'https://sportrxiv.org', live: true, supplies: 'Sports-science preprints (2017–), CC BY.', licence: 'CC BY', credit: 'Named; labelled “preprint — not yet peer reviewed”.', comply: 'Reuse with attribution; preprint status shown.', terms: ['About', 'https://sportrxiv.org'] },
    { name: 'medRxiv', url: 'https://www.medrxiv.org', live: true, supplies: 'Preprints in sports medicine, rehab and orthopedics.', licence: 'Per preprint', credit: 'Named; labelled as a preprint.', comply: 'Links to the preprint; peer-review status shown.', terms: ['Terms', 'https://www.medrxiv.org/content/about-medrxiv'] },
    { name: 'ClinicalTrials.gov', url: 'https://clinicaltrials.gov', live: true, supplies: 'Registered trials, including those recruiting.', licence: 'Public domain (US NLM)', credit: 'Named as the registry source.', comply: 'Public-domain data, linked to the registry.', terms: ['Terms', 'https://clinicaltrials.gov/about-site/terms-conditions'] },
    { name: 'PMC Open Access (AWS Open Data)', url: 'https://registry.opendata.aws/ncbi-pmc/', live: true, supplies: 'Figures from open-access papers.', licence: 'Each paper’s CC licence', credit: 'Shown with the paper and its licence.', comply: 'Open-access subset only, under each article’s licence.', terms: ['PMC OA', 'https://www.ncbi.nlm.nih.gov/pmc/tools/openftlist/'] },
  ]],
  ['Maps, reading & interface', 'The open tools and tiles the interface is built on.', [
    { name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/copyright', live: true, supplies: 'Map tiles for the world map.', licence: '© OpenStreetMap contributors (ODbL)', credit: 'Attribution shown on every map.', comply: 'Attribution kept on the map, per the ODbL.', terms: ['Copyright', 'https://www.openstreetmap.org/copyright'] },
    { name: 'pdf.js', url: 'https://github.com/mozilla/pdf.js', live: true, supplies: 'In-browser PDF reading.', licence: 'Apache-2.0', credit: 'Credited here as an open-source library.', comply: 'Used under Apache-2.0.', terms: ['Licence', 'https://github.com/mozilla/pdf.js/blob/master/LICENSE'] },
    { name: 'Leaflet', url: 'https://leafletjs.com', live: true, supplies: 'Interactive maps.', licence: 'BSD-2-Clause', credit: 'Credited here as an open-source library.', comply: 'Used under BSD-2-Clause.', terms: ['Licence', 'https://github.com/Leaflet/Leaflet/blob/main/LICENSE'] },
  ]],
  ['AI', 'What the AI does, and what it never does.', [
    { name: 'Evidara AI (free, open-weight models)', url: '#hub', live: true, supplies: 'Helps you search and discuss the studies you select, with numbered citations.', licence: 'Open-weight models', credit: 'Answers only from the sources you choose; every claim carries a citation.', comply: 'The AI never writes the science and never adds facts: analysis, reports, audio, video and reels are built only from the source’s own words. It is separate from any clinical model.', terms: ['How a paper reaches you', '#about'] },
  ]],
];

// How Evidara uses other people's work — the five principles the whole site runs on.
const PRINCIPLES = [
  ['We index and link', 'Evidara is a finder, not a copy. We point you to the source and open it there.'],
  ['We embed or stream from the source', 'Video and audio play through the source’s own player or feed — the creator keeps their views, branding and any ads.'],
  ['We re-host only verified free licences', 'A file is copied onto Evidara only when that item carries a verified Creative-Commons or public-domain licence that allows it. Everything else stays embed-and-link.'],
  ['We credit every source', 'Each item shows who made it, under what licence, with a link back. Share-alike licences keep their licence.'],
  ['Nothing paywalled is copied', 'For a closed-access work, only its title, abstract and a credited link appear; reading it needs the publisher.'],
];

// Plain legal-safety section — factual record of what Evidara does, not legal advice.
const SAFETY = [
  ['Not medical advice', 'Everything on Evidara is for education and professional discussion. It is not a diagnosis, a treatment plan or a substitute for clinical judgement, local guidelines or a qualified professional.'],
  ['We don’t own others’ content', 'Third-party papers, videos, audio, trademarks and names belong to their owners. Showing them here under their licence is not a claim of ownership and not an endorsement, by or of anyone.'],
  ['Licences and terms are honoured', 'Each item is used under its own licence and each provider’s API terms — attribution kept, share-alike preserved, re-hosting only where the licence allows, no paywalled content copied.'],
  ['No patient data', 'No patient-identifiable information is allowed anywhere on Evidara. Every text box and upload is screened and anything flagged is refused. The screen is a safety net, not a guarantee.'],
  ['Accuracy and “verified”', 'A passed verification check means the record shows it (for example “not marked retracted”) — not that the findings are correct. Real, unrounded numbers are shown as reported. Evidara makes no warranty that any content is accurate, current or fit for a particular use.'],
  ['Your use, your responsibility', 'You are responsible for what you post and for how you use anything you find here, including checking a source’s own terms before you reuse it.'],
  ['Report or take-down', 'If something here infringes a right, misattributes a work, or should not be shown, tell us through Report & help and we will review and act.'],
];

function sourceCard(s) {
  return h('div', { class: 'attr-card card' + (s.live ? '' : ' attr-off') },
    h('div', { class: 'attr-head' },
      h('a', { class: 'attr-name', href: s.url, target: s.url.startsWith('#') ? '' : '_blank', rel: 'noopener' }, s.name),
      h('span', { class: 'chip sm' + (s.live ? ' ok' : '') }, s.live ? 'Live' : (s.badge || 'Coming soon'))),
    h('p', { class: 'attr-supplies' }, s.supplies),
    h('div', { class: 'attr-rows' },
      h('div', { class: 'attr-row' }, h('span', { class: 'attr-k' }, 'Licence'), h('span', {}, s.licence)),
      h('div', { class: 'attr-row' }, h('span', { class: 'attr-k' }, 'How we credit it'), h('span', {}, s.credit)),
      h('div', { class: 'attr-row' }, h('span', { class: 'attr-k' }, 'How we stay within its terms'), h('span', {}, s.comply)),
      s.terms ? h('div', { class: 'attr-row' }, h('span', { class: 'attr-k' }, 'Terms'), h('a', { href: s.terms[1], target: s.terms[1].startsWith('#') ? '' : '_blank', rel: 'noopener' }, s.terms[0] + ' ↗')) : null));
}

export function attributionPage() {
  view.replaceChildren(h('section', { class: 'section wide attribution' },
    h('div', { class: 'kicker' }, 'SOURCES, LICENCES & CREDITS'),
    h('h2', {}, 'Who we build on, and how we stay within the rules'),
    h('p', { class: 'sub' }, 'Evidara is made of other people’s open work. This page credits every platform we read, the licence its content carries, how we credit it, and the exact steps we take to stay inside its terms — so the people and projects that make this possible are named, and so our use of them is clear.'),

    h('div', { class: 'card attr-principles' }, h('h3', {}, 'How we use other people’s work'),
      h('div', { class: 'attr-pgrid' }, ...PRINCIPLES.map(([t, d]) =>
        h('div', { class: 'attr-p' }, h('span', { class: 'ico' }, icon('check', 18)), h('div', {}, h('b', {}, t), h('div', { class: 'meta' }, d)))))),

    ...GROUPS.map(([title, intro, items]) => h('div', { class: 'attr-group' },
      h('h3', {}, title), h('p', { class: 'meta attr-intro' }, intro),
      h('div', { class: 'attr-grid' }, ...items.map(sourceCard)))),

    h('div', { class: 'card attr-safety' }, h('h3', {}, 'Legal & safety'),
      h('p', { class: 'meta' }, 'A plain record of what Evidara does to stay safe and fair. This is not legal advice.'),
      h('ol', { class: 'terms' }, ...SAFETY.map(([t, d]) => h('li', {}, h('b', {}, t), h('span', {}, ' ' + d))))),

    h('p', { class: 'meta' }, 'See also the ', h('a', { href: '#terms' }, 'rules, regulations and terms'), ' and ',
      h('a', { href: '#report' }, 'Report & help'), '. A source missing or miscredited? Tell us and we’ll fix it.')));
}
