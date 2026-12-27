// "Publish with us" landing, About page, and the (on-demand only) welcome tour.
import { h } from './util.js';
import { icon } from './icons.js';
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

// "Your documents": drafts saved in this browser (complete / incomplete) and submissions sent to Evidara.
function yourDocuments() {
  const list = h('div', { class: 'ydocs-list' }, h('div', { class: 'meta' }, 'Loading your documents…'));
  const card = h('div', { class: 'card ydocs' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Your documents'), h('a', { class: 'btn small', href: '#greylit' }, '+ New document')),
    h('p', { class: 'meta' }, 'Drafts save in this browser as you go and, when you are signed in, to your account too, so you can continue on another device. Complete drafts are ready to submit; incomplete ones show what is still needed.'), list);
  const ago = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  (async () => {
    const [D, B] = await Promise.all([import('./drafts.js'), import('./backend.js')]);
    let drafts = [], subs = [];
    try { drafts = await D.listDrafts(); } catch { /* storage unavailable */ }
    let remote = []; try { remote = ((await D.cloudList()) || []).filter(r => !drafts.some(d => d.id === r.id)); } catch { /* signed out */ }
    let xps = [], X = null;
    try { X = await import('./experiment.js'); xps = await X.listXp(); } catch { /* storage unavailable */ }
    try { if (B.online() && B.user()) subs = ((await B.api('/posts/mine')).posts || []).filter(p => !p.track || p.track === 'greylit' || p.track === 'experiment'); } catch { /* signed out or offline */ }
    const draw = () => {
      const rows = [
        ...drafts.map(d => h('div', { class: 'ydoc' },
          h('span', { class: 'ydoc-ring', style: `--p:${d.pct || 0}` }, h('b', {}, `${d.pct || 0}%`)),
          h('div', { class: 'ydoc-main' },
            h('a', { class: 'ydoc-title', href: `#greylit/${encodeURIComponent(d.id)}` }, d.title || 'Untitled document'),
            h('div', { class: 'ydoc-meta' }, h('span', { class: 'chip ' + (d.complete ? 'ok' : 'warn') }, d.complete ? 'Complete · ready to submit' : 'Incomplete'), h('span', { class: 'chip' }, 'Draft'),
              h('span', { class: 'meta' }, [d.type, d.fileName, 'saved ' + ago(d.savedAt)].filter(Boolean).join(' · '))),
            !d.complete && d.missing?.length ? h('div', { class: 'meta ydoc-miss' }, 'Still needed: ' + d.missing.join(', ')) : null),
          h('div', { class: 'ydoc-act' }, h('a', { class: 'btn small', href: `#greylit/${encodeURIComponent(d.id)}` }, d.complete ? 'Review & submit' : 'Continue'),
            h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm(`Delete the draft "${d.title || 'Untitled'}" from this browser and your account?`)) return; try { await D.deleteDraft(d.id); D.cloudDel(d.id); drafts = drafts.filter(x => x.id !== d.id); draw(); } catch (e) { alert(e.message); } } }, 'Delete')))),
        ...remote.filter(r => !subs.some(p => p.id === r.id)).map(r => h('div', { class: 'ydoc' },
          h('span', { class: 'ydoc-ring', style: '--p:0' }, h('b', {}, '☁')),
          h('div', { class: 'ydoc-main' },
            h('a', { class: 'ydoc-title', href: `#greylit/${encodeURIComponent(r.id)}` }, r.title || 'Untitled document'),
            h('div', { class: 'ydoc-meta' }, h('span', { class: 'chip' }, 'Draft · in your account'), h('span', { class: 'meta' }, [r.kind, 'saved ' + ago(r.savedAt) + ' on another device'].filter(Boolean).join(' · ')))),
          h('div', { class: 'ydoc-act' }, h('a', { class: 'btn small', href: `#greylit/${encodeURIComponent(r.id)}` }, 'Continue here'),
            h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm(`Delete the draft "${r.title || 'Untitled'}" from your account?`)) return; await D.cloudDel(r.id); remote = remote.filter(x => x.id !== r.id); draw(); } }, 'Delete')))),
        ...xps.filter(x => !subs.some(p => p.id === x.id)).map(x => { const pct = Math.round(X.fillIndex(x).pct); return h('div', { class: 'ydoc' },
          h('span', { class: 'ydoc-ring', style: `--p:${pct}` }, h('b', {}, `${pct}%`)),
          h('div', { class: 'ydoc-main' }, h('a', { class: 'ydoc-title', href: `#lab/${x.id}` }, x.title || 'Untitled experiment'),
            h('div', { class: 'ydoc-meta' }, h('span', { class: 'chip warn' }, 'Experiment · draft'), h('span', { class: 'meta' }, `${(X.KINDS[x.kind] || X.KINDS.custom).name} · filling index ${pct}% · saved ${ago(x.savedAt)}`))),
          h('div', { class: 'ydoc-act' }, h('a', { class: 'btn small', href: `#lab/${x.id}` }, 'Continue'))); }),
        ...subs.map(p => h('div', { class: 'ydoc' },
          h('span', { class: 'ydoc-ring sent', style: '--p:100' }, icon('check', 16)),
          h('div', { class: 'ydoc-main' },
            h('a', { class: 'ydoc-title', href: p.track === 'experiment' ? `#lab/${encodeURIComponent(p.id)}` : `#post/${encodeURIComponent(p.id)}` }, p.title || 'Untitled document'),
            h('div', { class: 'ydoc-meta' }, h('span', { class: 'chip ' + (p.status === 'published' ? 'ok' : p.status === 'rejected' || p.status === 'returned' ? 'bad' : '') }, p.status === 'published' ? 'Published' : p.status === 'submitted' ? 'Submitted · in review' : String(p.status || '').replace(/^./, c => c.toUpperCase())),
              p.track === 'experiment' ? h('span', { class: 'chip' }, 'Experiment') : null, p.article_id ? h('span', { class: 'idbadge sm' }, p.article_id) : null, h('span', { class: 'meta' }, 'sent ' + ago(p.created_at))),
            p.note ? h('div', { class: 'meta ydoc-miss' }, 'Editor note: ' + p.note) : null))),
      ];
      list.replaceChildren(...(rows.length ? rows : [h('div', { class: 'ydocs-empty meta' }, 'No documents yet. Start one with “New document”; it saves as you go.')]));
    };
    draw();
  })();
  return card;
}

export async function publishWithUs() {
  const released = (await loadPosts().catch(() => [])).filter(p => p.track === 'greylit').length;
  const step = (n, t, d) => h('li', { class: 'pstep glass' }, h('span', { class: 'pn' }, n), h('div', {}, h('b', {}, t), h('p', { class: 'meta' }, d)));
  const GTYPES = ['Reports', 'Theses & dissertations', 'Working papers', 'Preprints', 'Guidelines & recommendations', 'Conference abstracts & posters', 'White papers', 'Policy briefs', 'Technical & data reports', 'Government / NGO publications'];
  view.replaceChildren(h('section', { class: 'section wide pwu' },
    h('div', { class: 'pwu-hero glass' },
      h('div', {}, h('div', { class: 'kicker' }, 'Contribute to Evidara'), h('h1', {}, 'Grey literature,', h('br'), 'shared and searchable.'),
        h('p', { class: 'sub' }, 'Grey literature is research that lives outside journals — reports, theses, working papers, guidelines, preprints, conference material, white papers and policy briefs. Verified members can contribute these to Evidara: the full PDF is hosted here, with a reporting-completeness score, and — once an admin approves it — an Evidara grey-literature ID and a citable page. It is not peer reviewed, and we label it so.'),
        h('div', { class: 'row' }, h('a', { class: 'btn', href: '#greylit' }, 'Contribute a document'), h('a', { class: 'btn ghost', href: '#feed?tab=evgreylit' }, 'See the collection'),
          h('span', { class: 'meta' }, `${released} document${released === 1 ? '' : 's'} published so far`),
          h('a', { class: 'pwu-xp', href: '#lab' }, h('span', { class: 'pwu-xp-ic' }, icon('flask', 20)), h('span', { class: 'pwu-xp-t' }, h('b', {}, 'Contribute an experiment'), h('small', {}, 'Case review · guideline test · N-of-1 · PDSA · pilot idea')), h('span', { class: 'pwu-new' }, 'New')))),
      h('div', { class: 'pwu-badge' }, h('div', { class: 'ring' }, 'EVD'), h('div', { class: 'meta' }, 'Grey-lit ID format', h('br'), h('b', {}, 'EVD-GL-2026-00001')))),
    yourDocuments(),
    h('div', { class: 'pwu-lab glass' },
      h('div', { class: 'pwu-lab-c' }, h('div', { class: 'kicker' }, 'New · Experiment Lab'), h('h2', {}, 'Not a study yet? Run it as an experiment.'),
        h('p', { class: 'sub' }, 'A patient review, an evidence-based guideline tried in your setting, a self-experiment, a quality-improvement cycle or an idea of your own. Build it in sections with the reasoning behind each one, attach tables, images, audio, video, links and documents, test it on your numbers, keep a time frame, talk to write, and let AI make it clearer. Submit it for review to publish it in Explore → Experiments.'),
        h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('a', { class: 'btn', href: '#lab' }, 'Open the Experiment Lab'), h('a', { class: 'btn ghost', href: '#feed?tab=c-exp' }, 'Browse experiments'))),
      h('div', { class: 'pwu-lab-f' }, ...[['◎', 'Frame', 'Question, prediction, time frame'], ['✎', 'Sections', 'Highlights, status, reasoning'], ['▦', 'Evidence', 'Tables, media, links, docs'], ['Σ', 'Tests', 'Live statistics on your data'], ['🎙', 'Talk to write', 'Voice typing & voice notes'], ['✦', 'AI assist', 'Clearer text, reviewer questions']]
        .map(([i, t, d]) => h('div', { class: 'pwu-lab-i' }, h('span', {}, i), h('b', {}, t), h('small', {}, d))))),
    h('div', { class: 'grid pwu-grid' },
      h('div', { class: 'card' }, h('h3', {}, 'What we accept'), h('ul', {}, ...GTYPES.map(t => h('li', {}, t))),
        h('p', { class: 'meta' }, 'Health, research and allied-field documents you have the right to share.')),
      h('div', { class: 'card' }, h('h3', {}, 'What we don\'t accept'), h('ul', {},
        h('li', {}, 'Anything with patient-identifiable information (every submission is screened)'),
        h('li', {}, 'Work you do not have the right to share'),
        h('li', {}, 'Promotional content or claims without a document behind them'),
        h('li', {}, 'Files that are not a readable PDF or Word (.docx) document'))),
      h('div', { class: 'card' }, h('h3', {}, 'What you get'), h('ul', {},
        h('li', {}, 'The full PDF hosted on Evidara, viewable and downloadable'),
        h('li', {}, 'A deterministic reporting-completeness score shown as a signal'),
        h('li', {}, 'An Evidara grey-literature ID and a citable page once approved'),
        h('li', {}, 'A place in the grey-literature collection and your field\'s community feed'),
        h('li', {}, 'Verified-author attribution linked to Evidara IDs')))),
    h('h2', { class: 'h3x', style: 'margin-top:30px' }, 'How it works'),
    h('ol', { class: 'psteps' },
      step('1', 'Prepare', 'Your document as a PDF or Word file (up to 25 MB), a plain or structured abstract, authors, the producing body, field, licence and keywords. Remove any patient-identifiable details.'),
      step('2', 'Submit', 'Fill the short form and upload the document (save a draft any time; it autosaves). A reporting-completeness score and automated checks run before you send it — verified members only.'),
      step('3', 'Screening', 'An Evidara admin reviews scope and runs a patient-identifier screen. Limited and selective: not everything is accepted.'),
      step('4', 'Decision', 'Approve or return with reasons. Approved documents are published through Evidara.'),
      step('5', 'Published', 'An Evidara grey-literature ID is issued; the page, the hosted PDF and the score go live in the collection and the community feed.')),
    h('div', { class: 'grid pwu-grid' },
      h('div', { class: 'card' }, h('h3', {}, 'Not peer reviewed'),
        h('p', {}, 'Grey literature has not been through journal peer review. Evidara labels every grey-literature item as such, and the reporting score is a signal of how fully the work is reported — not a verdict on whether its findings are correct.')),
      h('div', { class: 'card' }, h('h3', {}, 'Rights & licence'),
        h('p', {}, 'You keep copyright and choose the licence (CC BY, CC BY-NC, CC0 or author-retained). You confirm you have the right to share the document. Evidara does not sell it.')),
      h('div', { class: 'card' }, h('h3', {}, 'Completed research instead?'),
        h('p', {}, 'Full completed studies for peer-style verification and an Evidara Article ID are a separate pathway, opening later. For now, finished studies can be shared as a preprint here, declared as not peer reviewed.')))));
}

export function about() {
  const block = (t, ...kids) => h('div', { class: 'card' }, h('h3', {}, t), ...kids);
  view.replaceChildren(h('section', { class: 'section wide about' },
    h('div', { class: 'pwu-hero glass' }, h('div', {}, h('div', { class: 'kicker' }, 'About Evidara'), h('h1', {}, 'Read. Verify.', h('br'), 'Create. Share.'),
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
  ['shield', 'Validator', 'Check a study against the right reporting guideline (CONSORT, STROBE, PRISMA and more) — an honest-scope signal to read with, not a verdict.', '#validate'],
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
      h('div', { class: 'kicker' }, 'Welcome'), h('h2', {}, 'What is Evidara?'),
      h('p', { class: 'meta' }, 'A free home for healthcare and sports-science professionals and researchers: millions of open-access studies you can read, verify, discuss and learn from — with audio, video, a world map and a verified community. Everything you read is quoted from the source; AI only helps you search and discuss, it never writes the science.'),
      h('h3', { class: 'navguide-h' }, 'Find your way around'), navGuide(),
      h('div', { class: 'row tourfoot' },
        h('a', { class: 'btn ghost', href: '#about', onclick: close }, 'More about Evidara'),
        h('div', { class: 'row' }, h('a', { class: 'btn ghost', href: '#hub', onclick: close }, 'Try the Research hub'), h('button', { class: 'btn', type: 'button', onclick: close }, 'Got it')))));
  document.body.append(modal); document.addEventListener('keydown', esc);
}

// Auto-onboarding is disabled: no welcome or quick-map modal pops up on load, for signed-out or signed-in
// visitors alike. The same content stays available on demand — the "New here? Take the tour" button on the
// About page, and the "What is Evidara — take the tour" command-palette entry, both open welcomeTour().
export async function onboarding() { /* no auto modal; the tour is manual-only via welcomeTour() */ }
