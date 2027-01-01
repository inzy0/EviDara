// Article page: every article opens inside Evidara first, in our format, then links to the full text.
// Items found anywhere (feeds, hub, search-all) are kept in memory/sessionStorage by id so the page can render
// them; DOIs are enriched from OpenAlex (abstract, citations, topics, related work, legal free copy, PMCID).
import { h, toast, copyText, download, splitSentences } from './util.js';
import { articleHref, recall } from './artstore.js';
export { articleHref };
import { STYLES as CITE, recordFromNames } from './cite.js';
import { icon } from './icons.js';
import { coverDataUrl, adminCover, ensureAdminCovers } from './imagegen.js';
import { sections, numbers, appraisal, keyFinding, LEVEL_NOTE } from './study.js';
import { deepRead, termsIn } from './deepread.js';
import { conclusionReel } from './reels.js';
import { finishReadingCard } from './learning.js';
import { checks, score, reuse } from './verify.js';
import { toggleLike, likes, saveToLibrary, share, refreshLikeCounts } from './feed.js';
import { openSpotlight } from './spotlight.js';
import { pdfUrl } from './figures.js';
import * as V from './visuals.js';
import { setPaper } from './figai.js';
import { discussCard as aiDiscussCard } from './aidiscuss.js';
import { reflectionCard } from './reflect.js';
import { commentSection } from './paper.js';

const pmcNorm = u => { const n = String(u || '').split('/').filter(Boolean).pop() || ''; return /^\d+$/.test(n) ? 'PMC' + n : n.toUpperCase(); };
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const inv = x => { if (!x) return ''; const o = []; for (const [w, ps] of Object.entries(x)) for (const p of ps) o[p] = w; return o.filter(Boolean).join(' '); };

// Click-to-enlarge for any chart (SVG string or element).
export function enlarge(svgOrEl, title = 'Chart') {
  const box = h('div', { class: 'lightbox-body' });
  if (typeof svgOrEl === 'string') box.innerHTML = svgOrEl; else box.append(svgOrEl.cloneNode(true));
  const m = h('div', { class: 'modal lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: e => { if (e.target === m) m.remove(); } },
    h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h3', {}, title), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: () => m.remove() }, icon('close', 16))), box));
  const esc2 = e => { if (e.key === 'Escape') { m.remove(); removeEventListener('keydown', esc2); } };
  addEventListener('keydown', esc2); document.body.append(m);
}

export async function articlePage(parts) {
  // A shared link may carry the DOI with its slashes unencoded (#article/doi:10.1/abc): join the parts back.
  let id = (parts || []).join('/');
  const view = document.getElementById('view');
  const A = await import('./api.js');
  let it = recall(id);
  // Cold load (new tab, shared link, refreshed after storage cleared): rebuild the item from its id so it still opens.
  if (!it) {
    if (/^doi:/i.test(id)) it = { id, doi: id.slice(4), title: '', authors: [], dbs: [] };
    else if (/^PMC\d+$/i.test(id) || /^\d+$/.test(id) || /^MED:\d+$/i.test(id)) { location.replace('#paper/' + encodeURIComponent(id)); return; }
    else if (/^oa:/i.test(id)) {
      view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Opening the article…')));
      try {
        const w = await (await fetch(A.oaUrl(`https://api.openalex.org/works/${encodeURIComponent('W' + id.slice(3).replace(/^W/i, ''))}?select=id,display_name,doi,publication_year,primary_location,authorships`))).json();
        if (w?.display_name) { const d = w.doi ? w.doi.replace('https://doi.org/', '') : null; it = { id, doi: d, title: w.display_name, year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', authors: (w.authorships || []).map(x => x.author?.display_name).filter(Boolean), dbs: ['OpenAlex'] }; }
      } catch { /* fall through to the message */ }
    }
    // Records with no DOI or database ID are keyed by their normalised title ("t:…"). On a cold load, find the
    // same title in OpenAlex; only an exact normalised-title match is accepted, never a "close enough" paper.
    else if (/^t:/i.test(id) && id.length > 12) {
      view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Finding the article…')));
      const want = id.slice(2).trim();
      const norm = t => String(t || '').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120);
      try {
        const j = await (await fetch(A.oaUrl(`https://api.openalex.org/works?filter=title.search:${encodeURIComponent(want.slice(0, 200))}&per-page=10&select=id,display_name,doi,publication_year,primary_location,authorships`))).json();
        const w = (j.results || []).find(x => norm(x.display_name) === want);
        if (w) { const d = w.doi ? w.doi.replace('https://doi.org/', '') : null; it = { id, doi: d, title: w.display_name, year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', authors: (w.authorships || []).map(x => x.author?.display_name).filter(Boolean), dbs: ['OpenAlex'] }; }
      } catch { /* fall through */ }
    }
  }
  if (!it) {
    const words = /^t:/i.test(id || '') ? id.slice(2).trim().slice(0, 160) : '';
    view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' },
      h('p', {}, id ? 'This article could not be reopened from its link. It was found in a search earlier and has no DOI or database ID to look it up again.' : 'No article was chosen.'),
      h('div', { class: 'row', style: 'justify-content:center;gap:8px;flex-wrap:wrap' },
        words ? h('a', { class: 'btn small', href: '#hub?q=' + encodeURIComponent(words) }, 'Search for it in the Research hub') : null,
        h('a', { class: 'btn small ghost', href: '#feed' }, 'Explore papers')))));
    return;
  }
  view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Opening the article in Evidara…')));
  // Enrich from OpenAlex when there is a DOI
  let meta = {};
  if (it.doi) {
    try {
      const w = await (await fetch(A.oaUrl(`https://api.openalex.org/works/doi:${encodeURIComponent(it.doi)}?select=id,display_name,doi,ids,publication_year,primary_location,best_oa_location,open_access,authorships,abstract_inverted_index,cited_by_count,referenced_works_count,topics,related_works,is_retracted,type,biblio,language`))).json();
      if (w && w.display_name) {
        meta = w;
        it = { ...it, title: it.title || w.display_name, authors: it.authors?.length ? it.authors : (w.authorships || []).map(a => a.author?.display_name).filter(Boolean),
          year: it.year || String(w.publication_year || ''), journal: it.journal || w.primary_location?.source?.display_name || '',
          abstract: it.abstract || inv(w.abstract_inverted_index) };
        const pmcid = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null;
        if (pmcid) it.pmcid = pmcid;
      }
    } catch { /* OpenAlex unavailable: show what we have */ }
    // No abstract yet: Europe PMC (all PubMed records), then the publisher's own deposit in Crossref.
    if (!it.abstract) {
      try { const e = await A.getArticle(it.doi); if (e?.abstractHtml) { it.abstract = A.abstractSections(e.abstractHtml).map(s => (s.title && s.title !== 'Abstract' ? s.title + ': ' : '') + s.text).join('\n'); it.dbs = [...new Set([...(it.dbs || []), 'Europe PMC'])]; if (e.pmcid && e.hasFullText) it.pmcid = e.pmcid; } } catch { /* next */ }
    }
    if (!it.abstract) {
      try { const c = await (await fetch(`https://api.crossref.org/works/${encodeURIComponent(it.doi)}`)).json(); const ab = c?.message?.abstract; if (ab) { it.abstract = ab.replace(/<jats:title>[^<]*<\/jats:title>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); it.dbs = [...new Set([...(it.dbs || []), 'Crossref'])]; } } catch { /* none */ }
    }
  }
  import('./stats.js').then(S => S.track('open', (it.dbs || [])[0] || 'article')).catch(() => {});
  it.journal = String(it.journal || '').replace(/[\s.;,]+$/, '');
  // Another language: translate the title and abstract into English before analysing them.
  let trNote = null;
  {
    const TR = await import('./translate.js');
    const lang = TR.languageOf(`${it.title} ${it.abstract || ''}`.slice(0, 2000), meta.language || it.language);
    if (lang !== 'en' && (it.title || it.abstract)) {
      view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ` Translating from ${TR.langName(lang)} into English…`)));
      try {
        const [t, ab] = await TR.translate([it.title || '', it.abstract || ''], lang);
        const orig = { title: it.title, abstract: it.abstract };
        it = { ...it, title: t || it.title, abstract: ab || it.abstract };
        trNote = h('details', { class: 'trnote' }, h('summary', {}, `Machine-translated from ${TR.langName(lang)} into English (Evidara AI translator). Check key numbers against the original. Show the original`),
          h('p', {}, h('b', {}, orig.title || '')), orig.abstract ? h('p', {}, orig.abstract) : null);
      } catch (e) { trNote = h('div', { class: 'trnote' }, `This study is in ${TR.langName(lang)}. Automatic translation is unavailable right now (${e.message}).`); }
    }
  }
  it.design = it.design || A.designOf(`${it.title} ${String(it.abstract || '').slice(0, 600)}`, (it.dbs || []).join(' '), it.title);
  const full = it.pmcid ? `#paper/${it.pmcid}` : null;
  const oa = meta.best_oa_location || {};
  const extUrl = oa.pdf_url || oa.landing_page_url || (it.doi ? `https://doi.org/${it.doi}` : it.url) || '';
  const coverKey = it.pmcid || it.id;
  const wall = adminCover(coverKey) || coverDataUrl({ id: it.id, title: it.title, journal: it.journal, year: it.year, mesh: [], pubTypes: [], source: 'OA', abstractHtml: '', corrections: [] }, { w: 1600, h: 520, withText: false });
  ensureAdminCovers().then(() => { const c = adminCover(coverKey); const img = view.querySelector('.pwall img'); if (c && img) img.src = c; }).catch(() => {});
  // Cite in six styles, with volume/issue/pages from OpenAlex when it has them.
  const bib = meta.biblio || {};
  const rec = recordFromNames({ title: it.title, journal: it.journal, year: it.year, doi: it.doi, authors: it.authors || [], volume: bib.volume, issue: bib.issue, pages: [bib.first_page, bib.last_page].filter(Boolean).join('-') });
  const citeCard = h('div', { class: 'card citecard', hidden: true });
  const toggleCite = () => {
    if (!citeCard.hidden) { citeCard.hidden = true; return; }
    if (!rec.title) { citeCard.replaceChildren(h('p', { class: 'meta' }, 'This record has too few details (no title) to build a citation. Use the DOI link instead.')); citeCard.hidden = false; return; }
    const out = h('pre', { class: 'mono cite-out' }, CITE.APA(rec));
    const tabs = h('div', { class: 'seg small' }, ...Object.keys(CITE).map(s => h('button', { type: 'button', class: s === 'APA' ? 'on' : '', onclick: e => {
      out.textContent = CITE[s](rec); tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, s)));
    citeCard.replaceChildren(h('div', { class: 'rhead' }, h('b', {}, 'Cite this study'), h('button', { class: 'linkbtn', type: 'button', onclick: () => { citeCard.hidden = true; } }, 'Close')),
      tabs, out, h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', onclick: () => copyText(out.textContent) }, 'Copy'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`${(rec.authors[0]?.last || 'ref').replace(/\W/g, '')}${rec.year}.bib`, CITE.BibTeX(rec)) }, '.bib'),
        rec.authors.length ? null : h('span', { class: 'meta' }, 'No author list in the record; add authors before submitting.')));
    citeCard.hidden = false; citeCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const body = h('div', { class: 'artbody' });
  let level = 'easy';
  const levelSeg = h('div', { class: 'seg' }, ...[['easy', 'Easy'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']].map(([k, l]) =>
    h('button', { type: 'button', class: k === level ? 'on' : '', onclick: e => { level = k; e.currentTarget.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw(); } }, l)));
  const S = sections(it.abstract), N = numbers(`${it.title}. ${it.abstract || ''}`), AP = appraisal(`${it.title}. ${it.abstract || ''}`), KF = keyFinding(it.abstract);
  const q = s => h('blockquote', { class: 'quote' }, `“${s}”`);
  const sec = (title, ...kids) => h('div', { class: 'artsec' }, h('h3', {}, title), ...kids.filter(Boolean));
  let readModes = null;
  let tab = 'overview';
  function draw() { drawInner(); body.prepend(abstractBlock(), fullBlock()); readModes?.repaint?.(); if (tab === 'read' && readEl) readEl.replaceChildren(readView()); }
  // The abstract itself, always visible, exactly as the record gives it.
  const absFrom = meta.abstract_inverted_index && !recall(id)?.abstract ? 'OpenAlex' : ((it.dbs || [])[0] || 'the record');
  const abstractBlock = () => it.abstract
    ? h('details', { class: 'artsec absblock', open: true }, h('summary', {}, h('h3', {}, 'Abstract')),
        ...String(it.abstract).split(/\n+|(?=\b(?:Background|Objectives?|Purpose|Aims?|Methods?|Design|Results?|Findings|Conclusions?|Interpretation)\s*:)/).map(x => x.trim()).filter(Boolean).map(x => h('p', {}, x)),
        h('p', { class: 'meta' }, `Abstract as published (via ${absFrom}). © the authors / publisher${oaLic ? ' · licence ' + oaLic.toUpperCase() : ''}.`))
    : h('div', { class: 'note' }, 'This record has no abstract in any open database Evidara checked (Europe PMC, OpenAlex, Crossref).');
  // Full text inside Evidara, for every paper that has a legal open copy: Europe PMC when it holds the paper, otherwise
  // the open copy the server finds (every OpenAlex location, then the DOI's current landing page and the PDF it links),
  // checked to be this article. Loads on its own, signed in or not, and is read paragraph by paragraph.
  const oaLic = String((meta.best_oa_location || {}).license || '').toLowerCase();
  const openLicence = lic => /^(cc|public-domain|pd)/.test(String(lic || '').toLowerCase());
  const oaSrc = (meta.best_oa_location || {}).pdf_url || (meta.best_oa_location || {}).landing_page_url || '';
  let OAFT = null, oaState = 'none', oaErr = '', oaMiss = null;
  async function loadOpenFull() {
    if (!it.doi || oaState === 'loading' || oaState === 'ok') return;
    oaState = 'loading'; draw();
    try {
      const N = await import('./nbsrc.js');
      const r = await N.readOpen(it.doi, it.title);
      if (!r.found) { oaState = 'miss'; oaMiss = r; }
      else {
        OAFT = r;
        const secs = r.sections.map(s => ({ title: s.title, paras: s.paras, subs: [], text: s.paras.join(' ') }));
        if (!FT) { FT = { sections: secs, tables: [], figures: [] }; DR = deepRead(it.abstract, FT); fullState = DR.fromFull ? 'ok' : fullState; }
        oaState = 'ok';
      }
    } catch (e) { oaState = 'fail'; oaErr = e.message; }
    draw();
  }
  const paperState = () => it.pmcid && fullState === 'loading' ? 'loading' : it.pmcid && fullState === 'ok' ? 'pmc' : oaState === 'ok' ? 'oa' : (oaState === 'loading' || (it.pmcid && fullState === 'loading')) ? 'loading' : oaState === 'miss' ? 'miss' : oaState === 'fail' ? 'fail' : 'none';
  const fullBlock = () => {
    const st = paperState();
    const go = h('button', { class: 'btn small', type: 'button', onclick: () => showTab('read') }, 'Read the full paper');
    if (st === 'pmc' || st === 'oa') return h('div', { class: 'note fullnote' }, `The full paper is open${st === 'pmc' ? ' in Europe PMC' : ''}, so you can read all of it here. `, go);
    if (st === 'loading') return h('div', { class: 'note' }, h('span', { class: 'spinner' }), ' Looking for the open full text of this paper…');
    return h('div', { class: 'note' }, 'No open full text could be found for this paper. ', h('button', { class: 'btn small ghost', type: 'button', onclick: () => showTab('read') }, 'Why, and how to read it'));
  };
  const secTree = (sections, openRe = /abstract|introduc|background/i) => sections.map(s => h('details', { class: 'ftsec', open: openRe.test(s.title || '') },
    h('summary', {}, s.title || 'Text'), ...(s.paras || []).map(x => h('p', {}, x)),
    ...(s.subs || []).filter(ss => (ss.paras || []).length).map(ss => h('div', { class: 'ftsub' }, ss.title ? h('h4', {}, ss.title) : null, ...ss.paras.map(x => h('p', {}, x))))));
  let readEl = null;
  const readView = () => {
    const st = paperState();
    const legal = h('div', { class: 'note' }, h('b', {}, 'Legal ways to read it free: '), 'check "Read next" for an author copy; ask the corresponding author (most share a PDF on request); use your institution or hospital library, or an interlibrary loan. Evidara never shows or links unlicensed copies.');
    const pub = extUrl ? h('a', { class: 'btn small ghost', href: extUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open it at the publisher ↗') : null;
    if (st === 'loading') return h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Finding the open full text: Europe PMC, every open copy OpenAlex lists, then the publisher page the DOI points to…');
    if (st === 'pmc') return h('div', { class: 'fullread' },
      h('div', { class: 'rhead' }, h('h2', {}, 'Full paper'), h('a', { class: 'btn small', href: `#paper/${it.pmcid}` }, 'Open in the full reader')),
      h('p', { class: 'meta' }, `From Europe PMC (${it.pmcid}), as published. © the authors. The full reader adds figures, tables, highlights and the PDF.`),
      secTree(FT.sections || []));
    if (st === 'oa') {
      const lic = OAFT.licence || oaLic, open = openLicence(lic);
      const pdfHref = OAFT.file ? URL.createObjectURL(OAFT.file) : null;
      return h('div', { class: 'fullread' },
        h('div', { class: 'rhead' }, h('h2', {}, `Full paper · ${OAFT.sections.length} sections`),
          h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, pdfHref && open ? h('a', { class: 'btn small ghost', href: pdfHref, download: OAFT.file.name }, 'Download PDF') : null,
            h('a', { class: 'btn small ghost', href: OAFT.url, target: '_blank', rel: 'noopener noreferrer' }, 'Original ↗'))),
        h('p', { class: 'meta' }, `Read from the ${OAFT.oaStatus ? OAFT.oaStatus + ' ' : ''}open-access copy (${OAFT.kind === 'PDF' ? 'PDF' + (OAFT.pages ? ', ' + OAFT.pages + ' pages' : '') : 'web page'}, ${OAFT.words.toLocaleString()} words) at ${(() => { try { return new URL(OAFT.url).hostname; } catch { return 'the publisher'; } })()}. `,
          open ? `Licence ${lic.toUpperCase()}. © the authors.` : 'Free to read at the publisher; no reuse licence is stated, so it is shown for reading only. © the authors / publisher.'),
        OAFT.sameTitle ? null : h('div', { class: 'note paywall' }, 'Check this is the right paper: the title was not found in the first pages of the copy.'),
        OAFT.kind === 'PDF' ? h('p', { class: 'meta' }, 'Text taken from the PDF, so headings and tables may be split. The original PDF has the exact layout.') : null,
        secTree(OAFT.sections));
    }
    if (st === 'miss') {
      const m = oaMiss || {};
      return h('div', {},
        h('h2', {}, m.isOa === false ? 'This paper is behind a subscription' : 'No open full text found'),
        h('p', {}, m.isOa === false ? 'No legal open copy of the full paper exists in the open databases Evidara checks. The title and abstract are public; the full text is not.'
          : m.reason ? `An open copy exists, but ${m.reason}.` : 'The databases list this paper as open, but no copy Evidara could reach is the full paper. The publisher may block automated reading; your own browser can still open it.'),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, pub),
        (m.tried || []).length ? h('details', { class: 'artsec' }, h('summary', {}, `What Evidara tried (${m.tried.length})`),
          h('ol', {}, ...m.tried.map(t => h('li', { class: 'meta' }, `${t.why}: ${t.result} — `, h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer' }, (() => { try { return new URL(t.url).hostname; } catch { return 'link'; } })()))))) : null,
        legal);
    }
    if (st === 'fail') return h('div', {}, h('p', {}, `Could not read the open copy here (${oaErr}).`), h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { oaState = 'none'; loadOpenFull(); } }, 'Try again'), pub));
    return h('div', {}, h('p', {}, it.doi ? 'The full text has not been looked up yet.' : 'This record has no DOI, so there is no publisher copy to look up.'), it.doi ? h('button', { class: 'btn small', type: 'button', onclick: loadOpenFull }, 'Find the full text') : pub, legal);
  };
  // Two-host AI discussion of this study (and the studies around it), written by the open-source model from the
  // study's own text, checked line by line in the browser, played with natural voices.
  async function aiDiscussion(btn, opt = {}) {
    const B = await import('./backend.js');
    if (!B.online()) { toast('The AI discussion needs the Evidara server'); return; }
    if (!B.user()) { B.openSignIn(); return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Preparing the discussion…';
    try {
      const N = await import('./nbsrc.js'), St = await import('./nbstudio.js');
      let doc = null;
      if (it.pmcid || it.doi) { try { doc = N.makeDoc(await N.readPaper(it.pmcid || it.doi)); } catch { /* build below */ } }
      if (!doc || !(doc.sections || []).some(s => (s.paras || []).length > 2)) {
        const secs = [{ title: 'Abstract', paras: String(it.abstract || '').split(/\n+/).filter(Boolean) }, ...((OAFT && OAFT.sections) || [])];
        doc = N.makeDoc({ kind: 'Paper', title: it.title, sections: secs }, { name: it.title });
        doc.meta = { doi: it.doi, journal: it.journal, year: it.year, oa: openLicence(oaLic) };
      }
      let docs = [doc];
      const ctx = { included: () => docs.filter(d => d.on !== false), docs: () => docs, addDocs: async more => { docs = docs.concat(more); }, persist: async () => {}, save: async () => {}, title: () => it.title, bookId: () => 'art', openRef: () => {} };
      const ui = { step: t2 => { btn.textContent = t2.slice(0, 70); }, plan: chs => { btn.textContent = `Writing ${chs.length} chapters… it starts playing soon`; }, chapter: () => {}, playing: () => toast('The discussion is playing in the bar below') };
      const out = await St.makeAudio(ctx, { format: 'praise', length: opt.length || 'normal', level: level === 'easy' ? 'easy' : level === 'advanced' ? 'advanced' : 'intermediate', focus: '', related: true, deep: false }, ui);
      btn.textContent = `Done: ${out.chapters.length} chapters`;
    } catch (e) { toast(e.message); btn.textContent = old; }
    btn.disabled = false;
  }
  // Signed-in readers get the open full text automatically.
  // The full paper (Europe PMC) feeds the deeper levels; loaded once in the background, quoted as written.
  let DR = deepRead(it.abstract, null), FT = null, fullState = it.pmcid ? 'loading' : 'none';
  const hasVis = () => !!FT && ((FT.tables || []).some(t => t.rows?.length || t.head?.length || t.href) || (FT.figures || []).some(f => f.href));
  if (it.pmcid) A.getFullText(it.pmcid).then(f => { FT = f; DR = deepRead(it.abstract, f); fullState = DR.fromFull ? 'ok' : 'fail'; if (fullState === 'fail' && it.doi) loadOpenFull(); draw(); })
    .catch(() => { fullState = 'fail'; if (it.doi) loadOpenFull(); else if (level !== 'easy') draw(); });
  // Tables, charts and figures from the paper (or a plain note saying where they are).
  const visuals = (max, open = true, title) => hasVis() ? (setPaper(it.id, { title: it.title, journal: it.journal, year: it.year, doi: it.doi, pmcid: it.pmcid, abstract: it.abstract, sections: FT.sections || [] }), V.visualSection(FT, { pmcid: it.pmcid, key: it.id, max, open, title }))
    : h('details', { class: 'artsec xsec', open }, h('summary', {}, h('h3', {}, title || 'Tables, charts and figures')),
      h('p', { class: 'meta' }, fullState === 'loading' ? [h('span', { class: 'spinner' }), ' Loading the tables and figures from the full paper…']
        : fullState === 'ok' ? 'This paper has no tables or figures in its open full text.'
        : ['The tables and figures are in the full article. Evidara shows them here when Europe PMC has the open full text', extUrl ? [': ', h('a', { href: extUrl, target: '_blank', rel: 'noopener noreferrer' }, 'open the full article ↗')] : '', '.']));
  const qx = x => h('blockquote', { class: 'quote' }, `“${x.s}”`, h('span', { class: 'qfrom' }, x.from === 'Abstract' ? 'Abstract' : `Full paper · ${x.from}`));
  // An expandable section of quotes: shows `max` first, "Show all" for the rest, a plain note when empty.
  const group = (title, list, { open = true, max = 4, empty = '', lead = null } = {}) => {
    const box = h('details', { class: 'artsec xsec', open }, h('summary', {}, h('h3', {}, title), h('span', { class: 'meta' }, list.length ? `${list.length} quoted` : '')));
    if (lead) box.append(lead);
    if (!list.length) { box.append(h('p', { class: 'meta' }, empty || 'Not found in what Evidara could read.')); return box; }
    const shown = h('div', {}, ...list.slice(0, max).map(qx)); box.append(shown);
    if (list.length > max) { const more = h('button', { class: 'linkbtn', type: 'button', onclick: () => { shown.replaceChildren(...list.map(qx)); more.remove(); } }, `Show all ${list.length}`); box.append(more); }
    return box;
  };
  const sourceNote = () => h('div', { class: 'note srcnote' }, fullState === 'ok' ? `Drawn from the abstract and the full paper (Europe PMC), every line quoted as written and labelled with its section.`
    : fullState === 'loading' ? [h('span', { class: 'spinner' }), ' Reading the full paper from Europe PMC… limitations, comparisons and explanations will fill in.']
    : fullState === 'fail' ? 'The full paper could not be loaded right now, so this shows what the abstract says. Try again later or open the full article.'
    : ['Only the abstract is available inside Evidara for this study. Limitations, comparisons with other studies and the authors\' explanations are usually in the full article', extUrl ? [': ', h('a', { href: extUrl, target: '_blank', rel: 'noopener noreferrer' }, 'open it ↗')] : '', '.']);
  const fact = (k, v) => v ? h('div', { class: 'fact' }, h('b', {}, k), typeof v === 'string' ? h('span', {}, v) : v) : null;
  const allAuthors = () => { const a = it.authors || []; if (a.length <= 8) return a.join(', ') || null; const more = h('button', { class: 'linkbtn', type: 'button', onclick: e => { e.currentTarget.parentElement.replaceChildren(a.join(', ')); } }, `+ ${a.length - 8} more`); return h('span', {}, a.slice(0, 8).join(', ') + ', ', more); };
  const facts = () => h('div', { class: 'factgrid' },
    fact('Authors', allAuthors()), fact('Published in', it.journal), fact('Year', it.year),
    fact('Study type', h('span', {}, h('b', {}, it.design), h('br'), h('span', { class: 'meta' }, LEVEL_NOTE[it.design] || ''))),
    fact('Participants', N.sample.length ? N.sample.join(' · ') : 'Not stated in the abstract'),
    fact('Peer review', it.preprint ? 'Preprint: not yet peer reviewed' : 'Published article'),
    fact('Access', meta.open_access ? (meta.open_access.is_oa ? `Open access${meta.open_access.oa_status ? ' (' + meta.open_access.oa_status + ')' : ''}` : 'Subscription') : null),
    fact('Cited by', meta.display_name ? `${Number(meta.cited_by_count || 0).toLocaleString()} works` : null),
    fact('DOI', it.doi ? h('a', { href: `https://doi.org/${it.doi}`, target: '_blank', rel: 'noopener noreferrer' }, it.doi) : null));
  const absBlock = () => h('div', {}, ...['aim', 'methods', 'results', 'conclusion', 'other'].filter(k => S[k].length).map(k => h('div', { class: 'absgroup' }, h('b', {}, { aim: 'Background and aim', methods: 'Methods', results: 'Results', conclusion: 'Conclusion', other: 'Other' }[k]), ...S[k].map(x => h('p', {}, x)))));
  const signals = () => h('p', {}, `${AP.filter(a => a[1]).length} of ${AP.length} quality signals are mentioned in the abstract: `, AP.filter(a => a[1]).map(a => a[0]).join(', ') || 'none', '.');
  const numChips = () => { const rows = [['Sample', N.sample], ['p-values', N.pvalues], ['95% CI', N.ci], ['Effect sizes', N.effects], ['Percentages', N.percents]].filter(r => r[1].length);
    return rows.length ? h('table', { class: 'arttable' }, h('tbody', {}, ...rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v.join(' · ')))))) : h('p', { class: 'meta' }, 'No numbers in the abstract.'); };
  const expandAll = () => h('div', { class: 'row xtools' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => body.querySelectorAll('details.xsec').forEach(d => { d.open = true; }) }, 'Expand all'),
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => body.querySelectorAll('details.xsec').forEach(d => { d.open = false; }) }, 'Collapse all'));
  function drawInner() {
    if (!it.abstract) { body.replaceChildren(h('div', { class: 'factgrid' }), h('div', { class: 'note' }, 'No abstract is available for this record, so it cannot be analysed here. Open the full article.')); body.firstChild.replaceWith(facts()); return; }
    const designLine = h('p', {}, h('b', {}, it.design), ` — ${LEVEL_NOTE[it.design] || ''}`);
    if (level === 'easy') {
      body.replaceChildren(
        h('div', { class: 'artsec' }, h('h3', {}, 'Key details'), facts()),
        h('div', { class: 'artsec plain' }, h('h3', {}, 'In plain words'),
          h('p', {}, `This is a ${it.design.toLowerCase()}${it.journal ? `, published in ${it.journal}` : ''}${it.year ? ` (${it.year})` : ''}. Here is what it says, in its own words:`),
          S.aim[0] ? h('p', {}, h('b', {}, 'What they wanted to know: '), `“${S.aim[0]}”`) : null,
          KF ? h('p', {}, h('b', {}, 'Main finding: '), `“${KF}”`) : null,
          S.conclusion[0] && S.conclusion[0] !== KF ? h('p', {}, h('b', {}, 'Their conclusion: '), `“${S.conclusion[0]}”`) : null,
          h('p', { class: 'meta' }, `How much to trust it: ${LEVEL_NOTE[it.design] || ''} One study rarely settles a question.`)),
        h('details', { class: 'artsec xsec', open: true }, h('summary', {}, h('h3', {}, 'The abstract'), h('span', { class: 'meta' }, 'as published')), absBlock()),
        V.numberPictures(it.abstract),
        hasVis() || fullState === 'loading' ? visuals(2, true, 'Key tables and figures') : null);
    } else if (level === 'intermediate') {
      body.replaceChildren(sourceNote(), expandAll(),
        group('Why they did this study', [...DR.gap, ...DR.background].slice(0, 6), { max: 3, empty: 'The abstract does not say what gap the study fills.' }),
        group('What they wanted to know', DR.aim.length ? DR.aim : S.aim.map(x => ({ s: x, from: 'Abstract' })), { max: 2, empty: 'Not stated separately in the abstract.' }),
        group('Who took part and how', DR.methods, { max: 5, lead: h('div', {}, designLine, N.sample.length ? h('div', { class: 'chips' }, h('span', { class: 'meta' }, 'Sample: '), ...N.sample.map(x => h('span', { class: 'chip' }, x))) : null) }),
        group('What they found', DR.results.length ? DR.results : [KF].filter(Boolean).map(x => ({ s: x, from: 'Abstract' })), { max: 6 }),
        h('details', { class: 'artsec xsec', open: true }, h('summary', {}, h('h3', {}, 'Key numbers')), numChips()),
        V.numberPictures(it.abstract),
        visuals(4, true, 'Tables, charts and figures'),
        group('What they concluded', DR.conclusion.length ? DR.conclusion : S.conclusion.map(x => ({ s: x, from: 'Abstract' })), { max: 3, empty: 'No separate conclusion sentence found.' }),
        group('Limitations', DR.limits, { max: 4, empty: fullState === 'ok' ? 'The paper does not state limitations in words Evidara can find. Read the Discussion.' : 'Not stated in the abstract. Limitations are usually in the full paper\'s Discussion.' }),
        h('details', { class: 'artsec xsec', open: true }, h('summary', {}, h('h3', {}, 'How strong is this evidence')), signals(), h('p', { class: 'meta' }, LEVEL_NOTE[it.design] || '')));
    } else {
      body.replaceChildren(sourceNote(), expandAll(),
        group('The idea and why it was needed', [...DR.background, ...DR.gap, ...DR.aim], { max: 4, empty: 'The background is not available from the abstract.' }),
        group('What is new or unique', DR.novelty, { max: 4, empty: 'The study does not describe itself as new or first in words Evidara can find.' }),
        group('All results', DR.results.length ? DR.results : S.results.map(x => ({ s: x, from: 'Abstract' })), { max: 8 }),
        h('details', { class: 'artsec xsec', open: true }, h('summary', {}, h('h3', {}, 'Numbers reported (abstract)')), numChips()),
        V.numberPictures(it.abstract),
        visuals(99, true, 'All tables, charts and figures'),
        group('Compared with other studies', DR.comparison, { max: 4, empty: fullState === 'ok' ? 'No direct comparison with other studies found.' : 'Comparisons with earlier studies are in the full paper\'s Discussion.' }),
        group('How the authors explain it', DR.explain, { max: 4, open: false, empty: 'No explanation or mechanism sentences found.' }),
        group('Strengths', DR.strengths, { max: 4, open: false, empty: 'No strengths stated in words Evidara can find.' }),
        group('Limitations', DR.limits, { max: 5, empty: 'No limitations found in what Evidara could read. That does not mean there are none.' }),
        group('Conclusion', DR.conclusion.length ? DR.conclusion : S.conclusion.map(x => ({ s: x, from: 'Abstract' })), { max: 4 }),
        group('What it means in practice', DR.implications, { max: 4, open: false, empty: 'No practical implications stated.' }),
        group('What should be studied next', DR.future, { max: 4, open: false, empty: 'No future research stated.' }),
        group('Methods in detail', DR.methods, { max: 6, open: false, lead: designLine }),
        h('details', { class: 'artsec xsec' }, h('summary', {}, h('h3', {}, 'Quality checklist (from the abstract)')), h('ul', { class: 'checklist' }, ...AP.map(([k, v]) => h('li', { class: v ? 'yes' : 'no' }, `${v ? '✓' : '–'} ${k}`))), h('p', { class: 'meta' }, '– means "not mentioned in the abstract", not "absent". Check the full paper.'), designLine),
        meta.display_name ? h('details', { class: 'artsec xsec' }, h('summary', {}, h('h3', {}, 'Impact and context')), h('div', { class: 'chips' },
          h('span', { class: 'chip' }, `Cited ${Number(meta.cited_by_count || 0).toLocaleString()} times`), h('span', { class: 'chip' }, `${meta.referenced_works_count || 0} references`),
          meta.open_access?.oa_status ? h('span', { class: 'chip ok' }, `Open access: ${meta.open_access.oa_status}`) : null, oa.license ? h('span', { class: 'chip' }, String(oa.license).toUpperCase()) : null,
          meta.is_retracted ? h('span', { class: 'chip bad' }, 'RETRACTED') : null, ...(meta.topics || []).slice(0, 4).map(t => h('span', { class: 'chip sm' }, t.display_name)))) : null,
        related);
    }
  }
  // related studies (OpenAlex) for the advanced view
  const related = h('div', { class: 'artsec' });
  if ((meta.related_works || []).length) {
    (async () => {
      try {
        const ids = meta.related_works.slice(0, 6).map(x => String(x).split('/').pop()).join('|');
        const r = await (await fetch(A.oaUrl(`https://api.openalex.org/works?filter=openalex:${ids}&select=id,display_name,doi,publication_year,primary_location&per-page=6`))).json();
        related.replaceChildren(h('h3', {}, 'Related studies'), h('ul', {}, ...(r.results || []).map(w => { const d = w.doi ? w.doi.replace('https://doi.org/', '') : null;
          const href = d ? articleHref({ id: 'doi:' + d.toLowerCase(), doi: d, title: w.display_name, year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', authors: [], dbs: ['OpenAlex'] }) : '#';
          return h('li', {}, h('a', { href }, w.display_name), h('span', { class: 'meta' }, ` · ${w.publication_year || ''}`)); })));
      } catch { /* skip */ }
    })();
  }
  // Talk to this study: it answers for its authors, from its own text
  const { talkPanel } = await import('./talk.js');
  const talk = talkPanel({ mode: 'study', key: it.id, level,
    sources: [{ ...it, url: full || extUrl, text: [it.title, it.abstract].filter(Boolean).join(' ') }],
    title: 'Talk to this study',
    intro: 'Ask the study anything. It answers on behalf of its authors, only from what the paper reports (here: its abstract; papers in Europe PMC are read in full on their page). It says so when the paper does not report something.',
    starters: ['What did you find, in two sentences?', 'Who took part, and how were they selected?', 'What are the limitations of your study?', 'How should a clinician or coach use this?', 'What should be studied next?'] });
  levelSeg.addEventListener('click', () => talk.setLevel(level));
  // Read next: related studies (OpenAlex), each opening in Evidara
  const readNext = h('div', { class: 'card readnext' }, h('h3', {}, 'Read next'), h('div', { class: 'meta' }, 'Finding related studies…'));
  (async () => {
    try {
      let list = [];
      if ((meta.related_works || []).length) {
        const ids = meta.related_works.slice(0, 8).map(x => String(x).split('/').pop()).join('|');
        list = (await (await fetch(A.oaUrl(`https://api.openalex.org/works?filter=openalex:${ids}&select=id,display_name,doi,publication_year,primary_location,ids&per-page=8`))).json()).results || [];
      } else if (it.title) {
        list = ((await (await fetch(A.oaUrl(`https://api.openalex.org/works?search=${encodeURIComponent(it.title.split(/[:.?]/)[0].slice(0, 120))}&filter=is_oa:true&per-page=8&select=id,display_name,doi,publication_year,primary_location,ids`))).json()).results || []).filter(w => w.display_name !== it.title);
      }
      if (!list.length) { readNext.remove(); return; }
      readNext.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, 'Related studies to keep building your understanding. Each opens here in Evidara.'),
        h('ol', { class: 'readlist' }, ...list.map(w => { const d = w.doi ? w.doi.replace('https://doi.org/', '') : null; const pmc = w.ids?.pmcid ? pmcNorm(w.ids.pmcid) : null;
          const href = articleHref({ id: d ? 'doi:' + d.toLowerCase() : 'oa:' + String(w.id).split('/').pop(), doi: d, inside: pmc, title: w.display_name, year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', authors: [], dbs: ['OpenAlex'] });
          return h('li', {}, h('a', { href }, w.display_name), h('span', { class: 'meta' }, ` · ${w.primary_location?.source?.display_name || ''} ${w.publication_year || ''}`)); })));
    } catch { readNext.remove(); }
  })();
  const terms = termsIn(`${it.title} ${it.abstract || ''}`);
  // A paper-shaped object so the shared header, actions, reel, verification card and analysis all work the same as #paper.
  const concA = { id: it.id, title: it.title, abstractHtml: it.abstract || '', abstract: it.abstract || '', journal: it.journal, year: it.year, authors: (it.authors || []).map(n => ({ name: n, last: String(n).split(' ').pop() })), doi: it.doi, pmcid: it.pmcid, pmid: it.pmid, date: it.year ? String(it.year) : '', mesh: [], pubTypes: it.design ? [it.design] : [], source: 'OA', isRetracted: !!meta.is_retracted, license: oaLic || '', corrections: [], grants: [], citedBy: Number(meta.cited_by_count || 0), hasFullText: !!it.pmcid };
  const k = it.pmcid || it.doi || it.id;

  // ---- shared rich action bar (same as #paper) ----
  const der = (() => { try { return reuse(concA).derivatives; } catch { return false; } })();
  const likeB = h('button', { class: 'act' + (likes.has(k) ? ' on' : ''), type: 'button', 'aria-label': 'Like', dataset: { like: k }, onclick: () => toggleLike(k, likeB) }, icon('heart', 18), h('span', {}, 'Like'));
  setTimeout(() => { try { refreshLikeCounts(view); } catch { /* ignore */ } }, 0);
  const audioBtn = h('button', { class: 'act', type: 'button', title: 'Two hosts discuss this study and the studies around it (open-source AI, checked against the text)', onclick: () => aiDiscussion(audioBtn) }, icon('headphones', 18), h('span', {}, 'Play audio'));
  const links = [it.doi && ['DOI', `https://doi.org/${it.doi}`], it.pmcid && ['Europe PMC', `https://europepmc.org/article/PMC/${it.pmcid}`], it.pmid && ['PubMed', `https://pubmed.ncbi.nlm.nih.gov/${it.pmid}/`]].filter(Boolean);
  const actions = h('div', { class: 'actions' }, likeB,
    h('button', { class: 'act', type: 'button', onclick: () => saveToLibrary(concA) }, icon('bookmark', 18), h('span', {}, 'Save')),
    h('button', { class: 'act', type: 'button', onclick: () => share(concA) }, icon('share', 18), h('span', {}, 'Share')),
    h('button', { class: 'act', type: 'button', title: 'A shareable research-spotlight image built from this study', onclick: () => { try { openSpotlight(concA, FT); } catch (e) { toast(e.message); } } }, icon('studio', 18), h('span', {}, 'Spotlight')),
    h('a', { class: 'act', href: `#validate/${encodeURIComponent(it.pmcid || it.doi || k)}`, title: 'Appraise this study against reporting guidelines (CONSORT, STROBE, PRISMA…)' }, icon('check', 18), h('span', {}, 'Validate')),
    audioBtn,
    (der && it.pmcid) ? h('a', { class: 'act', href: `#reels/${encodeURIComponent(it.pmcid)}` }, icon('reels', 18), h('span', {}, 'Reel')) : null,
    (der && it.pmcid) ? h('a', { class: 'act', href: `#studio?paper=${encodeURIComponent(it.pmcid)}`, title: 'Make a video, voice-over and post from this paper in Studio' }, icon('studio', 18), h('span', {}, 'Make a video')) : null,
    full ? h('a', { class: 'act', href: full }, icon('explore', 16), h('span', {}, 'Full text in Evidara')) : null,
    it.pmcid ? h('a', { class: 'act', href: pdfUrl(it.pmcid), target: '_blank', rel: 'noopener noreferrer' }, icon('pdf', 18), h('span', {}, 'PDF')) : null,
    h('button', { class: 'act', type: 'button', onclick: toggleCite }, icon('pdf', 16), h('span', {}, 'Cite')),
    ...links.map(([l, u]) => h('a', { class: 'act', href: u, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 16), h('span', {}, l))),
    extUrl ? h('a', { class: 'act', href: extUrl, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 16), h('span', {}, it.trial ? 'Full trial record' : 'Full article')) : null);

  // ---- tabbed body (same shell as #paper) ----
  const TABS = [['overview', 'Overview'], ['read', 'Read paper'], ['talk', 'Talk to this study'], ['analysis', 'Analysis'], ['figures', 'Figures'], ['reflect', 'Reflect & earn'], ['next', 'Read next']];
  let analysisEl = null, reflectEl = null, commentsEl = null;
  const tabBody = h('div', { class: 'ptab' });
  const overviewHead = h('div', {},
    h('div', { class: 'rhead levelhead' }, h('h2', {}, 'Understand this study'), levelSeg),
    h('p', { class: 'meta' }, 'Easy: key details, the abstract and the main finding. Intermediate: everything you need to read the study (why, who, how, results, conclusion, limitations, strength). Advanced: every result, what is new, comparisons with other studies, explanations, strengths, limitations, implications and future research, from the full paper when Europe PMC has it. Every line is quoted from the source; no AI writes the content.'));
  const discussCard = aiDiscussCard(concA, () => FT);
  const tabsEl = h('div', { class: 'seg wide', role: 'tablist' }, ...TABS.map(([id, l]) => h('button', { type: 'button', role: 'tab', dataset: { tab: id }, class: id === tab ? 'on' : '', onclick: () => showTab(id) }, l)));
  function showTab(t) {
    tab = t; tabsEl.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    if (t === 'overview') {
      if (!commentsEl) commentsEl = commentSection({ a: it }, { heading: 'Comments', intro: 'Suggestions, learning thoughts and doubts from the community — reply to others, @mention a member, and mark the reply that answers a question.' });
      tabBody.replaceChildren(overviewHead, readModes || '', body, commentsEl);
    }
    else if (t === 'read') { if (!readEl) readEl = h('div', { class: 'readpane' }); readEl.replaceChildren(readView()); tabBody.replaceChildren(readEl); if (paperState() === 'none' && it.doi) loadOpenFull(); }
    else if (t === 'talk') tabBody.replaceChildren(talk);
    else if (t === 'analysis') {
      if (!analysisEl) { analysisEl = h('div', {}, h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Building the workbench…'));
        import('./statlab.js').then(({ analysisLab }) => analysisEl.replaceChildren(analysisLab(concA, FT))).catch(e => analysisEl.replaceChildren(h('p', { class: 'meta' }, 'Could not load the analysis workbench: ' + e.message))); }
      tabBody.replaceChildren(analysisEl);
    }
    else if (t === 'figures') tabBody.replaceChildren(visuals(99, true, 'Tables, charts and figures'));
    else if (t === 'reflect') {
      if (!reflectEl) reflectEl = reflectionCard(concA, () => splitSentences([it.abstract, ...(((FT && FT.sections) || []).map(x => x.text))].filter(Boolean).join(' ')));
      tabBody.replaceChildren(reflectEl);
    }
    else if (t === 'next') tabBody.replaceChildren(discussCard, readNext);
  }

  // ---- header (same .phead shell as #paper) ----
  const header = h('header', { class: 'phead' },
    wall ? h('div', { class: 'pwall', 'aria-hidden': 'true' }, h('img', { src: wall, alt: '' })) : null,
    h('div', { class: 'chips' }, h('span', { class: 'chip' }, it.design), it.preprint ? h('span', { class: 'chip warn' }, 'Preprint') : h('span', { class: 'oachip' }, 'Open access'),
      ...(it.dbs || []).map(d => h('span', { class: 'chip sm' }, d)), it.trial ? h('span', { class: 'chip ok' }, 'Registered trial') : null),
    h('h1', { class: 'ptitle-xl' }, it.title || 'Untitled'),
    trNote,
    (it.authors || []).length ? h('div', { class: 'meta' }, it.authors.slice(0, 10).join(', ') + (it.authors.length > 10 ? ' et al.' : '')) : null,
    h('div', { class: 'meta' }, [it.journal, it.year, it.doi ? 'doi:' + it.doi : ''].filter(Boolean).join(' · ')),
    it.trial ? h('div', { class: 'chips' }, ...['status', 'phase', 'start', 'sponsor'].filter(key => it.trial[key]).map(key => h('span', { class: 'chip' }, `${key}: ${it.trial[key]}`))) : null,
    actions, citeCard,
    meta.open_access && meta.open_access.is_oa === false ? h('div', { class: 'note paywall' }, h('b', {}, 'This article is behind a subscription. '),
      'Legal ways to read it free: check the "Read next" list and OpenAlex for an author-accepted copy; ask the corresponding author for a copy; use your institution or hospital library, or an interlibrary loan. Evidara never links unlicensed copies.') : null,
    tabsEl);

  // ---- rail (Conclusion reel + Verification card + Cite + glossary), same as #paper ----
  let concCard = null;
  try { concCard = h('div', { class: 'rcard concwrap' }, h('div', { class: 'rhead' }, h('b', {}, 'Conclusion reel'), h('span', { class: 'meta' }, 'Evidara score')), conclusionReel(concA, null), h('p', { class: 'note' }, 'The authors’ conclusion in short, with Evidara’s evidence-strength signal — from design & reporting, not a verdict.')); } catch { concCard = null; }
  const railCard = h('div', { class: 'rcard' });
  const drawRail = () => { try { const cs = checks(concA, FT); const sc = score(cs);
    railCard.replaceChildren(h('div', { class: 'rhead' }, h('b', {}, 'Verification card'), h('span', { class: `chip ${sc.cls}` }, sc.label)),
      ...cs.map(c => h('div', { class: 'vrow' }, h('span', { class: `chip ${c.state === 'info' ? '' : c.state}` }, c.label), h('div', {}, c.detail), h('div', { class: 'meta' }, c.source))),
      h('p', { class: 'note' }, 'A passed check means the record shows it, not that the findings are correct.'));
  } catch { railCard.replaceChildren(); } };
  const glance = h('div', { class: 'rcard' }, h('b', {}, 'At a glance'), h('div', { class: 'glance' },
    h('div', {}, h('span', { class: 'meta' }, 'Design'), h('b', {}, it.design)), it.year ? h('div', {}, h('span', { class: 'meta' }, 'Year'), h('b', {}, it.year)) : null,
    N.sample.length ? h('div', {}, h('span', { class: 'meta' }, 'Sample'), h('b', {}, N.sample[0])) : null,
    meta.display_name ? h('div', {}, h('span', { class: 'meta' }, 'Cited'), h('b', {}, Number(meta.cited_by_count || 0).toLocaleString())) : null));
  const glossary = terms.length ? h('div', { class: 'rcard' }, h('b', {}, 'Words in this study, explained'), h('dl', { class: 'gloss' }, ...terms.flatMap(t => [h('dt', {}, t.term), h('dd', {}, t.def)])),
    h('p', { class: 'meta' }, 'Standard research definitions, not claims about this study.')) : null;
  const rail = h('aside', { class: 'rail' }, concCard, railCard, glance, glossary);

  view.replaceChildren(h('div', { class: 'cols paper' }, h('div', { class: 'center wide' }, header, tabBody), rail));
  drawRail();
  import('./understanding.js').then(U => { readModes = U.readModeSwitch(body, { key: it.id, title: it.title, journal: it.journal, year: it.year, doi: it.doi, href: location.hash.split('?')[0] }); if (tab === 'overview') showTab('overview'); }).catch(() => {});
  try {
    body.append(finishReadingCard({ key: it.id, title: it.title, design: it.design, href: location.hash.split('?')[0],
      getSentences: () => splitSentences([it.abstract, ...(((typeof FT !== 'undefined' && FT) ? FT.sections : []) || []).map(x => x.text)].filter(Boolean).join(' ')) }));
  } catch {}
  showTab(/[?&]read=1/.test(location.hash) ? 'read' : 'overview');
  draw();
  if (it.doi && !it.pmcid) loadOpenFull();
}
