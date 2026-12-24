// "Publish with us" landing, About page, and first-visit onboarding.
import { h, store } from './util.js';
import { icon } from './icons.js';
import { DOMAINS } from './ids.js';
import { THEMES, applyTheme, profile } from './core.js';
import { COMPLETED_TYPES } from './publish.js';
import { loadPosts } from './feed.js';
import { directoryPanel } from './directory.js';

const view = document.getElementById('view');

// Every external source Evidara reads, grouped, with what it supplies. Keep in step with the feeds in feed.js.
const SOURCES = [
  ['Research papers', [
    ['Europe PMC', 'open-access papers and full text (includes PubMed and PubMed Central)', 'https://europepmc.org'],
    ['OpenAlex', 'CC0 index of 250M+ works: open-access feed, researchers, institutions, India map', 'https://openalex.org'],
    ['DOAJ', 'Directory of Open Access Journals — every article fully open access', 'https://doaj.org'],
    ['Zenodo (CERN)', 'open repository: open-access publications, theses and reports', 'https://zenodo.org'],
    ['OpenAIRE Graph', 'EU open-science graph: open-access publications from repositories, journals and publishers (CC BY)', 'https://graph.openaire.eu'],
    ['PLOS', 'PLOS One, PLOS Medicine and the other PLOS journals — every article CC BY', 'https://plos.org'],
    ['Crossref', 'journal articles registered with a CC BY 4.0 licence (metadata, open)', 'https://www.crossref.org'],
    ['PMC Open Access archive (AWS Open Data)', 'figures from open-access papers', 'https://registry.opendata.aws/ncbi-pmc/'],
  ]],
  ['Sports science, sports medicine & physiotherapy', [
    ['17 open-access sports journals', 'BMJ Open Sport & Exercise Medicine, Sports Medicine – Open, Frontiers in Sports and Active Living, Journal of Sport and Health Science, Orthopaedic Journal of Sports Medicine, European Journal of Sport Science and more (via OpenAlex)', 'https://openalex.org'],
    ['9 open-access physiotherapy journals', 'International Journal of Sports Physical Therapy, Journal of Physiotherapy, Archives of Physiotherapy and more (via OpenAlex)', 'https://openalex.org'],
    ['17 sports physiotherapy journals', 'IJSPT, JOSPT, Physical Therapy in Sport, Sports Health, Journal of Sport Rehabilitation, Journal of Athletic Training, BJSM, Clinical Biomechanics, Gait & Posture and more (via OpenAlex) — injury prevention, rehabilitation, return-to-sport and clinical sports biomechanics', 'https://openalex.org'],
    ['Grey literature (sports science)', 'theses & dissertations, preprints and reports in sports medicine, sports physiotherapy, sports biomechanics and strength & conditioning + performance (via OpenAlex, CC0 metadata) — real and citable, but not peer-reviewed', 'https://openalex.org'],
    ['SportRxiv', 'sports-science preprints, CC BY (the full archive, 2017 onwards)', 'https://sportrxiv.org'],
    ['medRxiv', 'preprints in sports medicine, rehabilitation & physical therapy, and orthopedics', 'https://www.medrxiv.org'],
    ['ClinicalTrials.gov', 'registered trials, including those still recruiting (US National Library of Medicine, public domain)', 'https://clinicaltrials.gov'],
  ]],
  ['AI', [
    ['Evidara AI', 'powers "Ask Evidara AI" in the Research hub: free, open-weight language models answer only from the articles you select, with numbered citations; analysis and reports themselves use no AI', '#hub'],
  ]],
  ['Maps & tools', [
    ['OpenStreetMap', 'map tiles, © OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
    ['pdf.js and Leaflet', 'PDF reading (Apache-2.0) and maps (BSD-2-Clause)', 'https://github.com/mozilla/pdf.js'],
  ]],
];

export async function publishWithUs() {
  view.replaceChildren(h('section', { class: 'section wide pwu' },
    h('div', { class: 'pwu-hero glass', style: 'text-align:center;justify-content:center' },
      h('div', {}, h('div', { class: 'kicker' }, 'PUBLISH WITH EVIDARA'), h('h1', {}, 'Coming soon'),
        h('p', { class: 'sub' }, 'Free publication for completed health research — an Evidara Article ID, a citable article page, author verification and audio for every accepted study. We are putting the finishing touches on it.'),
        h('div', { class: 'row', style: 'justify-content:center' }, h('a', { class: 'btn', href: '#feed' }, 'Explore research'), h('a', { class: 'btn ghost', href: '#feed?tab=c-thought' }, 'Share an idea in Community'))))));
  return;
  // eslint-disable-next-line no-unreachable
  const posts = await loadPosts();
  const released = posts.filter(p => p.articleId).length;
  const step = (n, t, d) => h('li', { class: 'pstep glass' }, h('span', { class: 'pn' }, n), h('div', {}, h('b', {}, t), h('p', { class: 'meta' }, d)));
  view.replaceChildren(h('section', { class: 'section wide pwu' },
    h('div', { class: 'pwu-hero glass' },
      h('div', {}, h('div', { class: 'kicker' }, 'PUBLISH WITH EVIDARA'), h('h1', {}, 'Your completed study,', h('br'), 'verified and seen.'),
        h('p', { class: 'sub' }, 'Free publication for completed health research. Every accepted study gets an Evidara Article ID, its own article page, and an audio track, video and reel made from its own words. It appears in your field\'s feeds and on the map.'),
        h('div', { class: 'row' }, h('a', { class: 'btn', href: '#publish/new/evidara' }, 'Start a submission'), h('a', { class: 'btn ghost', href: '#feed' }, 'See Community studies'),
          h('span', { class: 'meta' }, `${released} stud${released === 1 ? 'y' : 'ies'} released so far`))),
      h('div', { class: 'pwu-badge' }, h('div', { class: 'ring' }, 'EVD'), h('div', { class: 'meta' }, 'Article ID format', h('br'), h('b', {}, 'EVD-2026-00001')))),
    h('div', { class: 'grid pwu-grid' },
      h('div', { class: 'card' }, h('h3', {}, 'What we accept'), h('ul', {}, ...COMPLETED_TYPES.map(t => h('li', {}, t))),
        h('p', { class: 'meta' }, 'Completed studies only: data collection and analysis finished, results reported.')),
      h('div', { class: 'card' }, h('h3', {}, 'What we don\'t accept'), h('ul', {}, h('li', {}, 'Plans or protocols without results (post them in Community instead)'), h('li', {}, 'Anything with patient-identifiable information'),
        h('li', {}, 'Work already published in a journal (preprints are fine, declared)'), h('li', {}, 'Claims without data, or promotional content'))),
      h('div', { class: 'card' }, h('h3', {}, 'What you get'), h('ul', {}, h('li', {}, 'Evidara Article ID and a citable article page'), h('li', {}, 'Audio track (Short, Briefing, Long) and a video, from your own text'),
        h('li', {}, 'A reel and a place in your field\'s feeds'), h('li', {}, 'Verified author badges linked to Evidara IDs and ORCID'), h('li', {}, 'A verification report shown with the article')))),
    h('h2', { class: 'h3x', style: 'margin-top:30px' }, 'The pathway'),
    h('ol', { class: 'psteps' },
      step('1', 'Prepare', 'Full paper, structured abstract, figures, references with DOIs, declarations, and ORCID for every author.'),
      step('2', 'Submit', 'Write it in Publish (Evidara track). Automated checks run as you type. Download the submission package and send it to the editor.'),
      step('3', 'Screening', 'Scope, completeness and a patient-identifier screen. Incomplete or out-of-scope work is returned with reasons.'),
      step('4', 'Verification', 'Author identities (Evidara ID, ORCID), ethics approval, consent, registration ID, references (existence and retractions).'),
      step('5', 'Review', 'At least one verified member in the field reviews the study. Questions go back to the authors.'),
      step('6', 'Decision', 'Accept, revise or decline, with reasons.'),
      step('7', 'Release', 'Article ID issued; article page, audio, video and reel go live in feeds, Reels, Podcasts and the map.')),
    h('div', { class: 'grid pwu-grid' },
      h('div', { class: 'card' }, h('h3', {}, 'Rights, licence & commercial use'),
        h('p', {}, 'Authors keep copyright. You choose the licence: CC BY 4.0 (anyone may reuse, including commercially, with credit) or CC BY-NC 4.0 (non-commercial reuse only).'),
        h('p', { class: 'meta' }, 'Publishing on Evidara is free. Evidara does not sell your article.')),
      h('div', { class: 'card' }, h('h3', {}, 'Claiming your work'),
        h('p', {}, 'Each author is linked by Evidara ID and ORCID (check digit verified). Verified members appear as confirmed authors; others can claim authorship after verification.')),
      h('div', { class: 'card' }, h('h3', {}, 'Not yet available'),
        h('p', {}, 'DOIs, PubMed or Scopus indexing, and journal impact metrics need Evidara to register as a publisher (for example with Crossref). That is a future step and is not offered today.'),
        h('p', { class: 'meta' }, 'Corrections and retractions are published openly on the article page.')))));
}

export function about() {
  const block = (t, ...kids) => h('div', { class: 'card' }, h('h3', {}, t), ...kids);
  view.replaceChildren(h('section', { class: 'section wide about' },
    h('div', { class: 'pwu-hero glass' }, h('div', {}, h('div', { class: 'kicker' }, 'ABOUT EVIDARA'), h('h1', {}, 'Read. Verify.', h('br'), 'Create. Share.'),
      h('p', { class: 'sub' }, 'A free home for healthcare professionals and researchers: millions of open-access papers with a verification card, audio, video and reels made from the papers\' own words, a studio, publishing, a map of who works where, and a verified community.'),
      h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', type: 'button', onclick: () => welcomeTour() }, 'New here? Take the tour'), h('a', { class: 'btn ghost', href: '#hub' }, 'Try the Research hub')))),
    h('div', { class: 'grid' },
      block('How a paper reaches you', h('ol', {}, h('li', {}, 'Europe PMC supplies the open-access record and full text.'), h('li', {}, 'Evidara runs the verification card: retraction, corrections, design, licence, declarations, registration.'),
        h('li', {}, 'If the licence allows, audio, video and a reel are made from the paper\'s own sentences and figures.'), h('li', {}, 'You read, listen, cite, save and discuss.'))),
      block('What "verified" means', h('p', {}, 'A passed check means the record shows it, for example "not marked retracted". It does not mean the findings are correct. Members are verified by the admin against registration and documents.')),
      block('No invented content', h('p', {}, 'Audio, video and reels never add claims. Signposts like "What did they find?" carry no facts; every content line is a sentence from the source.')),
      block('Patient privacy', h('p', {}, 'No patient data, ever. Every text box, upload and document is screened for identifiers, and anything flagged is refused. The screen is a safety net, not a guarantee.')),
      block('Our databases', h('p', {}, 'Evidara connects you to 35+ research databases and journal sources. We always credit each one as the source of its records, and every article is governed by its own licence.'),
        h('p', { class: 'meta' }, 'Open databases are searched inside Evidara; others open on their own site. Nothing is copied from a paywalled source — its title, abstract and a credited link appear, and reading it needs the publisher. Preprints are labelled as not yet peer reviewed.'),
        h('p', {}, h('a', { href: '#attribution' }, 'Sources, licences & credits →'), ' every platform we build on, the licence its content carries, and how we stay within its terms.')),
      block('Free to read, listen and watch', h('p', {}, 'Reading, listening and watching are free and unlimited. Generating AI images has a daily limit per member that refreshes every day at 05:30 IST.')),
      block('Your data', h('p', {}, 'Your account keeps your profile, library and learning credits in sync across devices. Studio documents stay in your browser. Nothing is sold or shared. Rules and terms are on the Terms page.')))));
}

// First visit: pick your fields and a theme (skippable).
// A plain-language "what it is" + where-everything-is guide, for new people. Shown on first visit and re-openable
// any time (About page, the command palette). Keep in step with the sidebar (NAV in app.js).
const GUIDE = [
  ['explore', 'Explore', 'Your home feed of the newest open-access studies, plus doors to Thoughts & Ideas, Posts, Reels and the community — all as plain-language cards.', '#feed'],
  ['search', 'Research hub', 'Search every database at once, pick the studies that matter, and analyse them together — charts, statistics and AI Q&A answered only from your chosen sources.', '#hub'],
  ['studio', 'Idea builder', 'Push a question; get sharper, answerable research questions — each from a different angle — then turn one into a study plan (PICOS). Clearly-labelled proposals, not findings.', '#builder'],
  ['chat', 'Thoughts & Ideas', 'A new daily exploration — one idea that starts from a real finding and takes deliberate turns. Labelled opinion, made to make you think.', '#feed'],
  ['check', 'Validator', 'Check a study against the right reporting guideline (CONSORT, STROBE, PRISMA and more) — an honest-scope signal to read with, not a verdict.', '#validate'],
  ['pdf', 'Any study', 'Open a paper to read it at Easy / Intermediate / Advanced, talk to the study, run its statistics workbench, and check its verification card.'],
  ['reels', 'Reels & Podcasts', 'Short videos and audio overviews built from a paper’s own words — listen, watch, and join the conversation.'],
  ['book', 'Study guide & Mind trees', 'Read a start-to-finish guide on a topic — settled basics to the open frontier — or build your own living knowledge map in Mind trees.', '#guide'],
  ['globe', 'Map', 'See who researches what, and where, around the world.', '#map'],
  ['people', 'People & Community', 'A verified community of healthcare and sports-science professionals — posts, messages and shared ideas.', '#people'],
  ['library', 'Library & History', 'Save studies, and revisit everything you’ve read, searched and discussed.'],
];
export function navGuide() {
  return h('div', { class: 'navguide' }, ...GUIDE.map(([ic, name, desc, href]) =>
    h('div', { class: 'navguide-row' }, h('span', { class: 'ico' }, icon(ic, 20)),
      h('div', {}, href ? h('a', { class: 'navguide-link', href, onclick: () => document.querySelectorAll('.modal').forEach(m => m.remove()) }, name) : h('b', {}, name), h('div', { class: 'meta' }, desc)))));
}

// Re-openable welcome tour: what Evidara is + how to get around.
export function welcomeTour() {
  const close = () => { modal.classList.add('out'); setTimeout(() => modal.remove(), 300); document.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'What is Evidara', onclick: e => { if (e.target === modal) close(); } },
    h('div', { class: 'modal-card glass tourcard' },
      h('div', { class: 'kicker' }, 'WELCOME'), h('h2', {}, 'What is Evidara?'),
      h('p', { class: 'meta' }, 'A free home for healthcare and sports-science professionals and researchers: millions of open-access studies you can read, verify, discuss and learn from — with audio, video, a world map and a verified community. Everything you read is quoted from the source; AI only helps you search and discuss, it never writes the science.'),
      h('h3', { class: 'navguide-h' }, 'Find your way around'), navGuide(),
      h('div', { class: 'row tourfoot' },
        h('a', { class: 'btn ghost', href: '#about', onclick: close }, 'More about Evidara'),
        h('div', { class: 'row' }, h('a', { class: 'btn ghost', href: '#hub', onclick: close }, 'Try the Research hub'), h('button', { class: 'btn', type: 'button', onclick: close }, 'Got it')))));
  document.body.append(modal); document.addEventListener('keydown', esc);
}

const whatIsEvidara = () => h('p', { class: 'meta' }, 'A free home for healthcare and sports-science professionals: read, verify, discuss and learn from millions of open-access studies. Everything is quoted from the source — AI only helps you search and discuss, it never writes the science.');

// Shown on app load. "Don't show this again" (onbHidden) hides it for good; otherwise the quick map of
// Evidara appears every visit (signed in or not). The very first visit gets the full welcome + personalize.
export async function onboarding() {
  if (store.get('onbHidden', false)) return;                 // user chose "Don't show this again"
  // Signed-in accounts have already onboarded — skip the first-run welcome and the recurring quick-map modal for
  // them. Await loadMe() so auth is known before we decide (onboarding() runs before /me resolves at startup),
  // which also prevents the modal flashing up and then disappearing once sign-in loads.
  const { online, user, token, loadMe } = await import('./backend.js');
  if (online() && token()) { try { await loadMe(); } catch { /* ignore */ } if (user()) return; }
  if (store.get('onboarded', false)) return navBrief();      // after the first run: the recurring quick map
  return firstRunOnboarding();
}

// The recurring, dismissible "what Evidara is + what each part does" brief.
async function navBrief() {
  const { online, user, openSignIn } = await import('./backend.js');
  const close = () => { modal.classList.add('out'); setTimeout(() => modal.remove(), 300); document.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') close(); };
  const signedOut = online() && !user();
  const signRow = signedOut ? h('div', { class: 'nb-signrow' },
    h('span', { class: 'meta' }, 'Sign in to sync your library, likes and credits across devices — or keep using Evidara freely, no account needed.'),
    h('button', { class: 'btn small', type: 'button', onclick: () => { modal.hidden = true; openSignIn({ onClose: () => { modal.hidden = false; } }); } }, 'Sign in')) : null;
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'What is Evidara', onclick: e => { if (e.target === modal) close(); } },
    h('div', { class: 'modal-card glass tourcard' },
      h('div', { class: 'kicker' }, 'EVIDARA · A QUICK MAP'),
      h('h2', {}, 'What Evidara does, and where'),
      whatIsEvidara(),
      h('h3', { class: 'navguide-h' }, 'Find your way around'), navGuide(),
      signRow,
      h('div', { class: 'row tourfoot nb-foot' },
        h('button', { class: 'btn ghost nb-dontask', type: 'button', onclick: () => { store.set('onbHidden', true); close(); } }, 'Don’t show this again'),
        h('button', { class: 'btn', type: 'button', onclick: close }, 'Got it'))));
  document.body.append(modal); document.addEventListener('keydown', esc);
}

async function firstRunOnboarding() {
  const pr = profile();
  let picks = [pr.domain];
  const close = () => { store.set('onboarded', true); modal.classList.add('out'); setTimeout(() => modal.remove(), 350); };
  const card = h('div', { class: 'modal-card glass' });
  const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Welcome to Evidara' }, card);
  const whatItIs = () => h('p', { class: 'meta' }, 'A free home for healthcare and sports-science professionals: read, verify, discuss and learn from millions of open-access studies. Everything is quoted from the source — AI only helps you search and discuss.');

  // Step 2: personalize (fields + theme) with the collapsible tour.
  function renderPersonalize() {
    const chips = h('div', { class: 'chips' });
    const draw = () => chips.replaceChildren(...DOMAINS.map(([c, l]) => h('button', { type: 'button', class: 'chip pick' + (picks.includes(c) ? ' on' : ''), onclick: () => { picks = picks.includes(c) ? picks.filter(x => x !== c) : [...picks, c]; if (!picks.length) picks = [c]; draw(); } }, l)));
    draw();
    const themes = h('div', { class: 'row' }, ...THEMES.map(([id, name, , sw]) => h('button', { type: 'button', class: 'themechip', style: `background:${sw}`, title: name, onclick: () => applyTheme(id) }, name)));
    card.replaceChildren(
      h('div', { class: 'kicker' }, 'WELCOME'), h('h2', {}, 'Welcome to Evidara'),
      whatItIs(),
      h('details', { class: 'onb-tour' }, h('summary', {}, 'New here? A 20-second tour of what’s where'), navGuide()),
      h('div', { class: 'meta', style: 'margin:16px 0 6px' }, h('b', {}, 'Make it yours.'), ' Pick the fields you follow — your feed, reels, podcasts and map start there. Change it any time in Profile.'),
      chips, h('div', { class: 'meta', style: 'margin:14px 0 6px' }, 'Theme'), themes,
      h('div', { class: 'row', style: 'margin-top:18px;justify-content:flex-end' },
        h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Skip'),
        h('button', { class: 'btn', type: 'button', onclick: () => {
          const ex = store.get('explore', {}); ex.feeds = picks; store.set('explore', ex);
          store.set('profile', { ...profile(), domain: picks[0] }); close(); dispatchEvent(new HashChangeEvent('hashchange'));
        } }, 'Start exploring')));
  }

  // Step 1: sign in / create account, or carry on for now. Then the tour (personalize) step.
  const { online, user, openSignIn } = await import('./backend.js');
  if (!(online() && !user())) { renderPersonalize(); document.body.append(modal); return; }
  card.replaceChildren(
    h('div', { class: 'kicker' }, 'WELCOME'), h('h2', {}, 'Welcome to Evidara'),
    whatItIs(),
    h('p', { class: 'meta' }, 'Sign in or create a free account to sync your library, likes and learning credits across every device — or carry on for now and do it whenever you like.'),
    h('div', { class: 'row', style: 'margin-top:18px;gap:10px;flex-wrap:wrap' },
      h('button', { class: 'btn', type: 'button', onclick: () => { modal.hidden = true; openSignIn({ onClose: () => { modal.hidden = false; renderPersonalize(); } }); } }, 'Sign in or create account'),
      h('button', { class: 'btn ghost', type: 'button', onclick: renderPersonalize }, 'Maybe later')));
  document.body.append(modal);
}
