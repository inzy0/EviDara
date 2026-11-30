// Article page: every article opens inside Evidara first, in our format, then links to the full text.
// Items found anywhere (feeds, hub, search-all) are kept in memory/sessionStorage by id so the page can render
// them; DOIs are enriched from OpenAlex (abstract, citations, topics, related work, legal free copy, PMCID).
import { h, toast, copyText, download } from './util.js';
import { STYLES as CITE, recordFromNames } from './cite.js';
import { icon } from './icons.js';
import { coverDataUrl } from './imagegen.js';
import { sections, numbers, appraisal, keyFinding, LEVEL_NOTE } from './study.js';

const MEM = new Map();
const SKEY = 'evd:arts';
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Remember an item and return its in-Evidara link. Items that are in Europe PMC go to the full reader (#paper).
export function articleHref(it) {
  if (it.inside) return `#paper/${encodeURIComponent(it.inside)}`;
  const id = it.id || (it.doi ? 'doi:' + String(it.doi).toLowerCase() : 't:' + String(it.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 100));
  const item = { ...it, id };
  MEM.set(id, item);
  try { const o = JSON.parse(sessionStorage.getItem(SKEY) || '{}'); o[id] = item; const ks = Object.keys(o); while (ks.length > 300) delete o[ks.shift()]; sessionStorage.setItem(SKEY, JSON.stringify(o)); } catch { /* storage full or blocked */ }
  return `#article/${encodeURIComponent(id)}`;
}
function recall(id) {
  if (MEM.has(id)) return MEM.get(id);
  try { const o = JSON.parse(sessionStorage.getItem(SKEY) || '{}'); if (o[id]) return o[id]; } catch { /* ignore */ }
  return null;
}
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

export async function articlePage([id]) {
  const view = document.getElementById('view');
  let it = recall(id) || (id.startsWith('doi:') ? { id, doi: id.slice(4), title: '', authors: [], dbs: [] } : null);
  if (!it) { view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, 'This article is no longer in this session. Search for it again in Explore or the Research hub.'))); return; }
  const A = await import('./api.js');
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
        const pmcid = w.ids?.pmcid ? String(w.ids.pmcid).split('/').pop() : null;
        if (pmcid) it.pmcid = pmcid;
      }
    } catch { /* OpenAlex unavailable: show what we have */ }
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
  it.design = it.design || A.designOf(`${it.title} ${String(it.abstract || '').slice(0, 600)}`);
  const full = it.pmcid ? `#paper/${it.pmcid}` : null;
  const oa = meta.best_oa_location || {};
  const extUrl = oa.pdf_url || oa.landing_page_url || (it.doi ? `https://doi.org/${it.doi}` : it.url) || '';
  const wall = coverDataUrl({ id: it.id, title: it.title, journal: it.journal, year: it.year, mesh: [], pubTypes: [], source: 'OA', abstractHtml: '', corrections: [] }, { w: 1600, h: 520, withText: false });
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
  let notesApi = null;
  function draw() { drawInner(); notesApi?.apply(); }
  function drawInner() {
    if (!it.abstract) { body.replaceChildren(h('div', { class: 'note' }, 'No abstract is available for this record, so it cannot be analysed here. Open the full article below.')); return; }
    const designLine = h('p', {}, h('b', {}, it.design), ` — ${LEVEL_NOTE[it.design] || ''}`);
    if (level === 'easy') {
      body.replaceChildren(sec('In plain words',
        h('p', {}, `This is a ${it.design.toLowerCase()}${it.journal ? `, published in ${it.journal}` : ''}${it.year ? ` (${it.year})` : ''}. Here is what it says, in its own words:`),
        S.aim[0] ? h('p', {}, h('b', {}, 'What they wanted to know: '), `“${S.aim[0]}”`) : null,
        KF ? h('p', {}, h('b', {}, 'Main finding: '), `“${KF}”`) : null,
        S.conclusion[0] && S.conclusion[0] !== KF ? h('p', {}, h('b', {}, 'Their conclusion: '), `“${S.conclusion[0]}”`) : null,
        h('p', { class: 'meta' }, `How much to trust it: ${LEVEL_NOTE[it.design] || ''} One study rarely settles a question.`)));
    } else if (level === 'intermediate') {
      body.replaceChildren(
        sec('What they wanted to know', ...(S.aim.length ? S.aim.slice(0, 2).map(q) : [h('p', { class: 'meta' }, 'Not stated separately in the abstract.')])),
        sec('How they studied it', designLine, ...(S.methods.slice(0, 3).map(q)), N.sample.length ? h('div', { class: 'chips' }, h('span', { class: 'meta' }, 'Sample: '), ...N.sample.map(x => h('span', { class: 'chip' }, x))) : null),
        sec('What they found', ...((S.results.length ? S.results : [KF].filter(Boolean)).slice(0, 4).map(q))),
        sec('What they concluded', ...(S.conclusion.length ? S.conclusion.slice(0, 2).map(q) : [h('p', { class: 'meta' }, 'No separate conclusion sentence in the abstract.')])),
        sec('How strong is this evidence', h('p', {}, `${AP.filter(a => a[1]).length} of ${AP.length} quality signals are mentioned in the abstract: `, AP.filter(a => a[1]).map(a => a[0]).join(', ') || 'none', '.'), h('p', { class: 'meta' }, LEVEL_NOTE[it.design] || '')));
    } else {
      const tbl = rows => h('table', { class: 'arttable' }, h('tbody', {}, ...rows.filter(r => r[1].length).map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v.join(' · '))))));
      body.replaceChildren(
        sec('The whole abstract, sorted', ...['aim', 'methods', 'results', 'conclusion', 'other'].filter(k => S[k].length).map(k => h('div', { class: 'absgroup' }, h('b', {}, { aim: 'Aim', methods: 'Methods', results: 'Results', conclusion: 'Conclusion', other: 'Other' }[k]), ...S[k].map(s => h('p', {}, s))))),
        sec('Numbers reported', tbl([['Sample', N.sample], ['p-values', N.pvalues], ['95% CI', N.ci], ['Effect sizes', N.effects], ['Percentages', N.percents]]) , !Object.values(N).some(a => a.length) ? h('p', { class: 'meta' }, 'No numbers in the abstract.') : null),
        sec('Quality checklist (from the abstract)', h('ul', { class: 'checklist' }, ...AP.map(([k, v]) => h('li', { class: v ? 'yes' : 'no' }, `${v ? '✓' : '–'} ${k}`))), h('p', { class: 'meta' }, '– means "not mentioned in the abstract", not "absent". Check the full paper.'), designLine),
        meta.display_name ? sec('Impact and context', h('div', { class: 'chips' },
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
        h('ol', { class: 'readlist' }, ...list.map(w => { const d = w.doi ? w.doi.replace('https://doi.org/', '') : null; const pmc = w.ids?.pmcid ? String(w.ids.pmcid).split('/').pop() : null;
          const href = articleHref({ id: d ? 'doi:' + d.toLowerCase() : 'oa:' + String(w.id).split('/').pop(), doi: d, inside: pmc, title: w.display_name, year: String(w.publication_year || ''), journal: w.primary_location?.source?.display_name || '', authors: [], dbs: ['OpenAlex'] });
          return h('li', {}, h('a', { href }, w.display_name), h('span', { class: 'meta' }, ` · ${w.primary_location?.source?.display_name || ''} ${w.publication_year || ''}`)); })));
    } catch { readNext.remove(); }
  })();
  view.replaceChildren(h('article', { class: 'section narrow artpage' },
    wall ? h('div', { class: 'pwall', 'aria-hidden': 'true' }, h('img', { src: wall, alt: '' })) : null,
    h('div', { class: 'chips' }, h('span', { class: 'chip' }, it.design), it.preprint ? h('span', { class: 'chip warn' }, 'Preprint: not yet peer reviewed') : h('span', { class: 'oachip' }, 'Open access'),
      ...(it.dbs || []).map(d => h('span', { class: 'chip sm' }, d)), it.trial ? h('span', { class: 'chip ok' }, 'Registered trial') : null),
    h('h1', { class: 'ptitle-xl' }, it.title || 'Untitled'),
    trNote,
    (it.authors || []).length ? h('div', { class: 'meta' }, it.authors.slice(0, 10).join(', ') + (it.authors.length > 10 ? ' et al.' : '')) : null,
    h('div', { class: 'meta' }, [it.journal, it.year, it.doi ? 'doi:' + it.doi : ''].filter(Boolean).join(' · ')),
    it.trial ? h('div', { class: 'chips' }, ...['status', 'phase', 'start', 'sponsor'].filter(k => it.trial[k]).map(k => h('span', { class: 'chip' }, `${k}: ${it.trial[k]}`))) : null,
    h('div', { class: 'actions artactions' },
      full ? h('a', { class: 'btn', href: full }, icon('explore', 16), ' Read the full text in Evidara') : null,
      extUrl ? h('a', { class: full ? 'btn ghost' : 'btn', href: extUrl, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 16), it.trial ? ' Full trial record' : ' Full article') : null,
      h('button', { class: 'btn ghost', type: 'button', onclick: toggleCite }, icon('pdf', 16), ' Cite'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => copyText(location.href) }, icon('share', 16), ' Share')),
    citeCard,
    meta.open_access && meta.open_access.is_oa === false ? h('div', { class: 'note paywall' }, h('b', {}, 'This article is behind a subscription. '),
      'Legal ways to read it free: check the "Read next" list and OpenAlex for an author-accepted copy; ask the corresponding author for a copy (authors may share their own papers); use your institution or hospital library, or an interlibrary loan; many national libraries give free access to members. Evidara never links unlicensed copies.') : null,
    h('div', { class: 'rhead', style: 'margin-top:18px' }, h('h2', {}, 'Understand this study'), levelSeg),
    h('p', { class: 'meta' }, 'Easy is one paragraph; Intermediate walks through aim, methods, findings and strength; Advanced lays out the whole abstract with numbers, a quality checklist, impact and related studies. All quoted from the source, no AI.'),
    body, talk, readNext));
  draw();
  import('./notes.js').then(N => { notesApi = N.enableNotes(body, { key: it.id, title: it.title, journal: it.journal, year: it.year, doi: it.doi, href: location.hash.split('?')[0] }); body.before(notesApi); }).catch(() => {});
}
