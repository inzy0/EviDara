// Grey-literature paper page: gives a published grey-lit item the same rich, tabbed experience as a Europe PMC
// paper (Overview · Read · Talk · Analysis · Figures · Author statements · Peer & AI review · Reflect · Discuss ·
// Read next) — but built entirely from the author's own uploaded document (the extracted article text, tables and
// figures), never from a journal record. Honesty is enforced throughout: the rail shows a reporting-completeness
// SIGNAL and an author-declared verification card, clearly labelled "grey literature · not peer reviewed" — never
// a journal/peer-review stamp or a verdict on the findings. The AI editorial review and the human community review
// are the two review layers, both labelled. No Meridian; Evidara AI (Workers AI) only, same as the rest of the site.
import { h, copyText, splitSentences } from './util.js';
import { icon } from './icons.js';
import { user } from './backend.js';
import { authorChips, share, saveToLibrary, toggleLike, likes, refreshLikeCounts } from './feed.js';
import { reflectionCard } from './reflect.js';
import { commentSection } from './paper.js';
import { richPara } from './readerfmt.js';
import { verifyGreylit, postMedia, adminDeletePost, abstractNodes, attachmentsCard } from './publish.js';
import { domainByCode, validOrcid } from './ids.js';

const view = document.getElementById('view');

const TABS = [['overview', 'Overview'], ['read', 'Read article'], ['talk', 'Talk to this study'], ['analysis', 'Analysis'],
  ['figures', 'Figures'], ['authors', 'Author statements'], ['review', 'Peer & AI review'], ['reflect', 'Reflect & earn'],
  ['discuss', 'Discuss'], ['next', 'Read next']];

// ---- content helpers (all read the author's own extracted article; nothing invented or rounded) ----
const paras = t => String(t || '').split(/\n{2,}/).map(x => x.trim()).filter(Boolean);
function absText(p) {
  const a = p.article || {};
  if (a.abstract) return a.abstract;
  if (typeof p.abstract === 'string') return p.abstract;
  return p.abstract?.summary || Object.values(p.abstract || {}).filter(t => typeof t === 'string' && t.trim()).join('\n\n');
}
function bodySections(p) { return (p.article?.body || []).filter(s => (s.text || '').trim() || (s.heading || '').trim()); }
function figures(p) { return (p.article?.figures || []).filter(f => f.url); }
function tables(p) { return (p.article?.tables || []).filter(t => t.html); }
function supplementary(p) { return (p.article?.supplementary || []).filter(s => (s.text || '').trim() || (s.title || '').trim()); }
// Render stored table HTML safely (text cells only — no attributes, no scripts).
function tableNode(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const srcT = doc.querySelector('table'); if (!srcT) return null;
  srcT.querySelectorAll('script,style,template').forEach(n => n.remove());
  const out = document.createElement('table');
  for (const tr of srcT.querySelectorAll('tr')) {
    const row = document.createElement('tr');
    for (const cell of tr.querySelectorAll('th,td')) { const c = document.createElement(cell.tagName.toLowerCase() === 'th' ? 'th' : 'td'); c.textContent = (cell.textContent || '').replace(/\s+/g, ' ').trim(); row.appendChild(c); }
    if (row.children.length) out.appendChild(row);
  }
  return out.rows.length ? out : null;
}
function tableText(html) { const n = tableNode(html); if (!n) return ''; return [...n.rows].map(r => [...r.cells].map(c => c.textContent).join(' | ')).join('\n'); }
const docIsPdf = d => (d?.mime || '').includes('pdf') || /\.pdf(\?|$)/i.test(d?.url || '') || !d?.mime;
// Whole-article text the AI reads in "Talk to this study" — the author's own words, tables as text.
function articleText(p) {
  const a = p.article || {}; const parts = [p.title];
  if (absText(p)) parts.push('Abstract: ' + absText(p));
  for (const s of bodySections(p)) parts.push(`## ${s.heading || 'Section'}\n${s.text || ''}`);
  for (const t of tables(p)) { const txt = tableText(t.html); if (txt) parts.push(`## ${t.caption || 'Table'}\n${txt}`); }
  for (const s of supplementary(p)) parts.push(`## ${s.title || 'Supplementary'}\n${s.text || ''}`);
  return parts.join('\n\n');
}
function allSentences(p) { return splitSentences([absText(p), ...bodySections(p).map(s => s.text)].filter(Boolean).join(' ')); }

// A synthetic "article" so the shared cards (comments, reflect, videos, author chips) work — keyed EVGL:<id>,
// which is unique to this post and never collides with a Europe PMC record.
function synthArticle(p) {
  return {
    title: p.title || 'Untitled', source: 'EVGL', id: p.id, pmcid: null, pmid: null, doi: null,
    authors: (p.authors || []).map(x => ({ name: x.name, last: (x.name || '').split(/\s+/).slice(-1)[0] || '', orcid: x.orcid && validOrcid(x.orcid) ? x.orcid : '', memberId: x.memberId, affiliation: x.affiliation })),
    journal: (p.institution ? p.institution + ' · ' : '') + 'Grey literature', year: String(p.year || (p.publishedAt ? new Date(p.publishedAt).getFullYear() : '') || ''),
    date: String(p.year || ''), track: 'greylit', articleId: p.articleId,
    // Shared helpers (studyDesign, statlab) expect a publication-type list and an abstract string.
    pubTypes: [p.type || 'Grey literature'], abstract: absText(p),
  };
}

// ---------------------------------------------------------------- page
export async function greylitPaper(target, p) {
  const host = target || view;
  const a = synthArticle(p);
  const ctx = { a, post: p, full: null };
  const key = `EVGL:${p.id}`;
  let tab = TABS.some(t => t[0] === tabFromHash()) ? tabFromHash() : 'overview';

  const body = h('div', { class: 'ptab' });
  const tabsEl = h('div', { class: 'seg wide', role: 'tablist' }, ...TABS.map(([id, l]) => h('button', { type: 'button', role: 'tab', class: id === tab ? 'on' : '' }, l)));
  tabsEl.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => { tab = TABS[i][0]; history.replaceState(null, '', `#post/${encodeURIComponent(p.id)}${tab === 'overview' ? '' : '/' + tab}`); tabsEl.querySelectorAll('button').forEach((x, j) => x.classList.toggle('on', j === i)); draw(); }));

  const likeB = h('button', { class: 'act' + (likes.has(key) ? ' on' : ''), type: 'button', 'aria-label': 'Like', dataset: { like: key }, onclick: () => toggleLike(key, likeB) }, icon('heart', 18), h('span', {}, 'Like'));
  setTimeout(() => refreshLikeCounts(host), 0);

  const header = h('header', { class: 'phead' },
    p.articleId ? h('div', { class: 'potd-tag' }, icon('check', 14), ` Published with Evidara · ${p.articleId}`) : null,
    (user()?.admin) ? h('div', { class: 'row admin-del' }, h('span', { class: 'chip warn' }, 'Admin'), h('span', { class: 'meta' }, `ID ${p.articleId || p.id}`),
      h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => adminDeletePost(p) }, 'Delete this item')) : null,
    h('div', { class: 'chips' }, h('span', { class: 'chip warn' }, 'Grey literature · not peer reviewed'), h('span', { class: 'chip' }, p.type || 'Document'),
      h('span', { class: 'chip' }, domainByCode(p.domain)?.[1] || ''), h('span', { class: 'chip' }, p.decl?.licence || p.article?.licence || ''), a.year ? h('span', { class: 'chip' }, a.year) : null),
    h('h1', { class: 'ptitle-xl' }, a.title),
    authorChips(a, 12),
    h('div', { class: 'actions' }, likeB,
      h('button', { class: 'act', type: 'button', onclick: () => saveToLibrary(a) }, icon('bookmark', 18), h('span', {}, 'Save')),
      h('button', { class: 'act', type: 'button', onclick: () => share(a) }, icon('share', 18), h('span', {}, 'Share')),
      p.doc?.url ? h('a', { class: 'act', href: p.doc.url, target: '_blank', rel: 'noopener noreferrer' }, icon('pdf', 18), h('span', {}, docIsPdf(p.doc) ? 'Open PDF' : 'Open document')) : null,
      p.doc?.link && /^https?:\/\//.test(p.doc.link) ? h('a', { class: 'act', href: p.doc.link, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 16), h('span', {}, 'External link / DOI')) : null),
    tabsEl);

  const rail = h('aside', { class: 'rail' }, reportingCard(p), verificationCard(p), citeCard(p, a));
  host.replaceChildren(h('div', { class: 'cols paper' }, h('div', { class: 'center wide' }, header, body), rail));

  function draw() {
    body.replaceChildren();
    ({ overview, read, talk, analysis, figures: figuresTab, authors, review, reflect, discuss, next: readnext })[tab](body, ctx);
  }
  draw();
}

function tabFromHash() { return decodeURIComponent((location.hash.split('/')[2] || location.hash.split('/')[1] || '')).trim(); }

// ---------------------------------------------------------------- rail cards (honest)
function reportingCard(p) {
  const sc = p.greylitScore;
  const concl = (p.abstract?.conclusion || '').trim() || splitSentences(absText(p)).slice(-2).join(' ');
  return h('div', { class: 'rcard' }, h('div', { class: 'rhead' }, h('b', {}, 'Reporting signal'), h('span', { class: 'chip warn' }, 'Not peer reviewed'),),
    concl ? h('p', {}, concl) : null,
    sc ? h('div', { class: 'row', style: 'align-items:center;gap:10px;flex-wrap:wrap;margin-top:6px' }, h('span', { class: `chip ${sc.tone || ''}` }, `${sc.pct}%`), h('b', {}, sc.band || ''), sc.type ? h('span', { class: 'meta' }, `against ${sc.type}`) : null) : null,
    sc && (sc.dims || []).length ? h('div', { class: 'chips', style: 'margin-top:6px' }, ...sc.dims.map(d => h('span', { class: 'chip' }, `${d.name}: ${d.score == null ? '—' : d.score + '%'}`))) : null,
    h('p', { class: 'note' }, 'A deterministic check of how fully this work is reported against its guideline family — a signal of reporting completeness, not peer review and not a verdict on whether the findings are correct.'));
}
function verificationCard(p) {
  const v = verifyGreylit(p);
  return h('div', { class: 'rcard' }, h('div', { class: 'rhead' }, h('b', {}, 'Verification card'), h('span', { class: 'chip warn' }, 'Author-declared')),
    ...v.items.map(r => h('div', { class: 'vrow' }, h('span', { class: `chip ${r.state === 'info' ? '' : r.state}` }, r.label), h('div', { class: 'meta' }, r.detail))),
    h('p', { class: 'note' }, 'Grey literature is not peer reviewed. These are automated screens and the author\u2019s own declarations — a checklist, not a journal\u2019s verification.'));
}
function citeCard(p, a) {
  const by = (p.authors || []).map(x => x.name).filter(Boolean).join(', ') || 'Author unknown';
  const yr = a.year || (p.publishedAt ? new Date(p.publishedAt).getFullYear() : '');
  const url = `${location.origin}${location.pathname}#post/${p.id}`;
  const cite = `${by}. ${p.title}. ${p.institution ? p.institution + '. ' : ''}Evidara (grey literature). ${yr}.${p.articleId ? ' Article ' + p.articleId + '.' : ''} ${url}`;
  const out = h('pre', { class: 'mono cite-out' }, cite);
  return h('div', { class: 'rcard' }, h('b', {}, 'How to cite'), out,
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => copyText(cite) }, 'Copy'),
      p.doc?.link && /^https?:\/\//.test(p.doc.link) ? h('a', { class: 'btn small ghost', href: p.doc.link, target: '_blank', rel: 'noopener noreferrer' }, 'External link') : null));
}

// ---------------------------------------------------------------- tabs
function overview(box, ctx) {
  const p = ctx.post;
  const abs = absText(p);
  const partsAbs = Array.isArray(p.abstract?.parts) && p.abstract.parts.some(x => String(x?.text || '').trim());
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Abstract'), partsAbs ? h('div', { class: 'abstract' }, ...abstractNodes(p)) : abs ? h('div', { class: 'abstract' }, ...paras(abs).map(x => h('p', {}, x))) : h('p', { class: 'meta' }, 'No abstract was provided for this item.')));
  { // Results at a glance: the study's headline numbers as an editable chart + key-figure tiles
    const slot = h('div', {}); box.append(slot);
    const charts = (p.article?.figures || []).filter(f => f.data?.series?.length).map(f => ({ ...f.data, label: f.caption }));
    import('./glance.js').then(({ glanceCard }) => { const c = glanceCard(articleText(p), { charts, primary: absText(p), onOpen: () => [...document.querySelectorAll('.seg.wide button')].find(b => /^Analysis$/.test(b.textContent.trim()))?.click() }); if (c) slot.replaceWith(c); else slot.remove(); }).catch(() => slot.remove());
  }
  try { const m = postMedia(p); if (m) box.append(m); } catch { /* media optional */ }
  { const att = attachmentsCard(p); if (att) box.append(att); }
  const figs = figures(p);
  if (figs.length) box.append(h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, 'Key figures'), h('button', { class: 'linkbtn', type: 'button', onclick: () => document.querySelectorAll('.seg.wide button')[4]?.click() }, 'All figures ›')),
    h('div', { class: 'gl-figgrid' }, ...figs.slice(0, 4).map((f, i) => h('figure', { class: 'gl-fig' }, h('img', { src: f.url, alt: f.caption || `Figure ${i + 1}`, loading: 'lazy' }), h('figcaption', {}, h('b', {}, `Figure ${i + 1}.`), ' ', f.caption || ''))))));
  const rv = p.article?.review, ov = rv && rv.overall;
  if (ov) box.append(h('div', { class: 'card greylit-review' }, h('div', { class: 'rhead' }, h('h3', {}, 'Editorial review (summary)'), h('span', { class: 'chip warn' }, 'Automated · not peer review')),
    ov.recommendation ? h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap' }, h('b', {}, 'Assessment:'), h('span', { class: 'chip' }, ov.recommendation)) : null,
    ov.assessment ? h('p', {}, ov.assessment) : null,
    h('button', { class: 'linkbtn', type: 'button', onclick: () => document.querySelectorAll('.seg.wide button')[6]?.click() }, 'Full review & community reviews ›')));
  box.append(commentSection(ctx, { heading: 'Comments', intro: 'Suggestions, learning thoughts and doubts from the community — reply to others, @mention a member, and mark the reply that answers a question. The same thread appears under “Discuss”. Grey literature is not peer reviewed.' }));
}

function read(box, ctx) {
  const p = ctx.post;
  const secs = bodySections(p);
  const abs = absText(p);
  const toc = h('nav', { class: 'toc', 'aria-label': 'Sections' }, h('b', {}, 'Contents'));
  const doc = h('article', { class: 'reader greylit-reader' });
  const sid = i => `gsec-${i}`;
  if (abs) { toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#gsec-abs')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Abstract'));
    doc.append(h('section', { id: 'gsec-abs' }, h('h2', {}, 'Abstract'), ...paras(abs).map(x => richPara(x, doc)))); }
  const figs = figures(p), tbls = tables(p);
  secs.forEach((s, i) => {
    const title = s.heading || `Section ${i + 1}`;
    toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#' + sid(i))?.scrollIntoView({ behavior: 'smooth' }); } }, title));
    doc.append(h('section', { id: sid(i) }, s.heading ? h('h2', {}, s.heading) : null, ...paras(s.text).map(x => richPara(x, doc))));
  });
  if (figs.length) { toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#gsec-figs')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Figures'));
    doc.append(h('section', { id: 'gsec-figs' }, h('h2', {}, 'Figures'), h('div', { class: 'gl-figgrid' }, ...figs.map((f, i) => h('figure', { class: 'gl-fig' }, h('img', { src: f.url, alt: f.caption || `Figure ${i + 1}`, loading: 'lazy' }), h('figcaption', {}, h('b', {}, `Figure ${i + 1}.`), ' ', f.caption || '')))))); }
  if (tbls.length) { toc.append(h('a', { href: '#', onclick: e => { e.preventDefault(); doc.querySelector('#gsec-tbls')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Tables'));
    doc.append(h('section', { id: 'gsec-tbls' }, h('h2', {}, 'Tables'), ...tbls.map((t, i) => { const node = tableNode(t.html); return node ? h('figure', { class: 'gl-table' }, h('figcaption', {}, h('b', {}, `Table ${i + 1}.`), ' ', t.caption || ''), h('div', { class: 'tbl-scroll' }, node)) : null; }))); }
  const supp = supplementary(p);
  if (supp.length) doc.append(h('section', {}, h('h2', {}, 'Supplementary resources'), h('p', { class: 'meta' }, 'References, appendices and supporting material kept alongside the document.'),
    ...supp.map(s => h('details', {}, h('summary', {}, s.title || (s.kind === 'references' ? 'References' : 'Appendix')), ...paras(s.text).map(x => h('p', {}, x))))));
  doc.append(h('p', { class: 'note' }, 'Extracted from the author\u2019s uploaded document and shown as written — nothing summarised or changed. The original file is below.'));
  box.append(h('div', { class: 'readwrap' }, toc, doc));
  // The original file (PDF embed / Word download) stays attached and verifiable.
  if (p.doc?.url) box.append(h('div', { class: 'card greylit-doc' }, h('h3', {}, 'Source document'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center' },
      h('a', { class: 'btn', href: p.doc.url, target: '_blank', rel: 'noopener noreferrer' }, icon('pdf', 16), docIsPdf(p.doc) ? ' Open PDF' : ' Open document'),
      h('a', { class: 'btn ghost', href: p.doc.url, download: p.doc.name || 'document' }, 'Download'),
      p.doc.size ? h('span', { class: 'meta' }, `${(p.doc.size / 1048576).toFixed(1)} MB ${docIsPdf(p.doc) ? 'PDF' : 'Word document'}`) : null),
    docIsPdf(p.doc) ? h('iframe', { class: 'pdf-embed', src: p.doc.url, title: 'Source document', loading: 'lazy' }) : h('p', { class: 'meta' }, 'Word document — download to open. The extracted text above is the readable version.')));
  { const att = attachmentsCard(p); if (att) box.append(att); }
  try { import('./reader.js').then(R => box.querySelector('.readwrap')?.before(R.readerBar(doc, { key: `EVGL:${p.id}`, title: p.title, href: `#post/${encodeURIComponent(p.id)}/read` }))).catch(() => {}); } catch {}
}

async function talk(box, ctx) {
  const p = ctx.post;
  const text = articleText(p);
  if (!text.trim()) { box.append(h('div', { class: 'empty' }, 'This item has no extracted text the AI can read.')); return; }
  if (!ctx.talkEl) {
    const { talkPanel } = await import('./talk.js');
    const key = `EVGL:${p.id}`;
    ctx.talkEl = talkPanel({ mode: 'study', key, subject: p.title,
      sources: [{ id: key, inside: key, title: p.title, journal: 'Grey literature', year: synthArticle(p).year, doi: null, text }],
      title: 'Talk to this study',
      intro: 'Ask this grey-literature document anything. It answers from the author\u2019s own extracted text (abstract, sections, tables) and says so when something is not reported. This is grey literature — not peer reviewed — and the answer is Evidara AI, not the author.',
      starters: ['What did this report find, in plain words?', 'Walk me through the methods and participants.', 'What do the main numbers and tables show?', 'What are the limitations?', 'How should a clinician or coach apply this?', 'What is missing or unclear in the reporting?'] });
  }
  box.append(ctx.talkEl);
}

function analysis(box, ctx) {
  const p = ctx.post;
  box.append(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Building the analysis workbench from the extracted text…'));
  const full = { sections: bodySections(p).map(s => ({ title: s.heading || 'Section', text: s.text || '' })), tables: [], figures: [], abstract: absText(p) ? [{ title: 'Abstract', text: absText(p) }] : [] };
  const opts = { key: 'EVGL:' + p.id, tables: (p.article?.tables || []).filter(t => t.html).map((t, i) => { const c = String(t.caption || ''); const m = c.match(/^\s*(table\s*[\dIVX]+)\s*[:.\-–]?\s*(.*)$/i); return { html: t.html, caption: m ? m[2] : c, label: m ? m[1].replace(/^t/, 'T') : `Table ${i + 1}` }; }),
    charts: (p.article?.figures || []).filter(f => f.data?.series?.length).map((f, i) => ({ ...f.data, label: `Figure ${i + 1}`, caption: f.caption || '' })),
    figures: (p.article?.figures || []).map((f, i) => ({ label: `Figure ${i + 1}`, caption: f.caption || '', url: f.url })) };
  import('./statlab.js').then(({ analysisLab }) => { if (document.body.contains(box)) box.replaceChildren(analysisLab(ctx.a, full, opts), h('p', { class: 'note' }, 'Numbers are read from the author\u2019s extracted text. Grey literature is not peer reviewed; treat these as the author\u2019s reported figures, not a verdict.')); })
    .catch(e => box.replaceChildren(h('div', { class: 'empty' }, 'Could not load the analysis workbench: ' + e.message)));
}

function figuresTab(box, ctx) {
  const p = ctx.post; const figs = figures(p), tbls = tables(p);
  if (!figs.length && !tbls.length) { box.append(h('div', { class: 'empty' }, 'No figures or tables were extracted from this document.')); return; }
  if (figs.length) { box.append(h('p', { class: 'meta' }, `${figs.length} figure${figs.length === 1 ? '' : 's'}. Each caption is the author\u2019s own.`));
    box.append(h('div', { class: 'gl-figgrid' }, ...figs.map((f, i) => h('figure', { class: 'gl-fig card' }, h('img', { src: f.url, alt: f.caption || `Figure ${i + 1}`, loading: 'lazy' }), h('figcaption', {}, h('b', {}, `Figure ${i + 1}.`), ' ', f.caption || ''))))); }
  if (tbls.length) { box.append(h('h3', { style: 'margin-top:18px' }, `Tables (${tbls.length})`));
    tbls.forEach((t, i) => { const node = tableNode(t.html); if (node) box.append(h('figure', { class: 'gl-table card' }, h('figcaption', {}, h('b', {}, `Table ${i + 1}.`), ' ', t.caption || ''), h('div', { class: 'tbl-scroll' }, node))); }); }
}

function authors(box, ctx) {
  const p = ctx.post; const a = ctx.a;
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Authors'), authorChips(a, 50),
    h('div', { class: 'achips', style: 'margin-top:8px' }, ...(p.authors || []).map(x => h('span', { class: 'achip' }, h('span', { class: 'av' }, (x.name || '?').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase()), x.name || 'Author',
      x.memberId ? h('span', { class: 'idbadge sm' }, x.memberId) : null, x.orcid && validOrcid(x.orcid) ? h('a', { class: 'orcid', href: `https://orcid.org/${x.orcid}`, target: '_blank', rel: 'noopener noreferrer', title: 'ORCID' }, icon('check', 12)) : null, x.affiliation ? h('span', { class: 'meta' }, ` · ${x.affiliation}`) : null)))));
  const d = p.decl || {};
  const rows = [['Producing body / institution', p.institution], ['Right to share', d.rights ? 'Declared: author has the right to share this document' : ''], ['Licence', d.licence || p.article?.licence],
    ['Ethics', d.ethics === 'not-required' ? 'Not required' : d.ethicsId], ['Consent', d.consent], ['Registration', d.registry],
    ['Funding', d.funding], ['Conflicts of interest', d.coi], ['Data availability', d.data], ['AI-use declaration', d.ai], ['External link / DOI', p.doc?.link]].filter(([, t]) => t && String(t).trim());
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Statements & declarations'),
    rows.length ? rows.map(([l, t]) => h('p', {}, h('b', {}, l + ': '), String(t))) : h('p', { class: 'meta' }, 'No declarations were provided.'),
    h('p', { class: 'note' }, 'These are the author\u2019s own declarations, shown as given. Grey literature is not peer reviewed.')));
  if ((p.keywords || []).length) box.append(h('div', { class: 'card' }, h('h3', {}, 'Keywords'), h('div', { class: 'chips' }, ...p.keywords.map(k => h('span', { class: 'chip' }, k)))));
}

function review(box, ctx) {
  const p = ctx.post; const rv = p.article?.review, ov = rv && rv.overall;
  if (ov) {
    box.append(h('div', { class: 'card greylit-review' }, h('div', { class: 'rhead' }, h('h3', {}, 'AI editorial review'), h('span', { class: 'chip warn' }, 'Automated · not peer review')),
      h('p', { class: 'meta' }, 'An automated, section-by-section editorial and reporting review by Evidara\u2019s AI — a signal to help readers judge how the work is written up. It is not journal peer review and not a verdict on whether the findings are correct. Corrections, where applied, change wording only and never numbers, claims or results.'),
      ov.recommendation ? h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0' }, h('b', {}, 'Assessment:'), h('span', { class: 'chip' }, ov.recommendation)) : null,
      ov.assessment ? h('p', {}, ov.assessment) : null,
      (ov.strengths || []).length ? h('div', {}, h('h4', {}, 'Strengths'), h('ul', {}, ...ov.strengths.map(x => h('li', {}, x)))) : null,
      (ov.concerns || []).length ? h('div', {}, h('h4', {}, 'Concerns to address'), h('ul', {}, ...ov.concerns.map(x => h('li', {}, x)))) : null,
      (rv.sections || []).some(s => (s.findings || []).length || (s.suggestions || []).length) ? h('details', {}, h('summary', {}, 'Section-by-section notes'),
        ...rv.sections.filter(s => (s.findings || []).length || (s.suggestions || []).length).map(s => h('div', { class: 'gl-sec' }, h('b', {}, s.heading || 'Section'),
          (s.findings || []).length ? h('ul', {}, ...s.findings.map(x => h('li', {}, x))) : null,
          (s.suggestions || []).length ? h('ul', { class: 'meta' }, ...s.suggestions.map(x => h('li', {}, 'Suggestion: ' + x))) : null))) : null));
  } else {
    box.append(h('div', { class: 'card' }, h('h3', {}, 'AI editorial review'), h('p', { class: 'meta' }, 'No automated editorial review has been run on this item yet.')));
  }
  // Human community review overlay (structured peer review by verified members).
  const mount = h('div', { class: 'glreviews-mount' });
  box.append(mount);
  import('./greylit_reviews.js').then(m => m.mountGreylitReviews(mount, p)).catch(() => { mount.replaceChildren(h('p', { class: 'meta' }, 'Community review is unavailable right now.')); });
}

function reflect(box, ctx) {
  if (!ctx.reflectEl) ctx.reflectEl = reflectionCard(ctx.a, () => allSentences(ctx.post));
  box.append(ctx.reflectEl);
}

function discuss(box, ctx) { box.append(commentSection(ctx)); }

// Read next: related work by this item's keywords/title, from Europe PMC (free public API). Opens inside Evidara.
function readnext(box, ctx) {
  const p = ctx.post;
  if (ctx.readNextEl) { box.append(ctx.readNextEl); return; }
  const wrap = h('div', { class: 'card readnext' }, h('h3', {}, 'Read next'), h('div', { class: 'meta' }, 'Finding related studies…'));
  // The audio briefing (summary, aim, where the topic is heading, agreeing/differing studies, impact, future and
  // alternative vision), the same card the peer-reviewed paper pages carry. Related studies are found by title.
  const disc = h('div', {});
  import('./aidiscuss.js').then(({ discussCard }) => disc.replaceChildren(discussCard(ctx.a, () => ({ sections: bodySections(p).map(s => ({ title: s.heading || 'Section', text: s.text || '' })) })))).catch(() => {});
  ctx.readNextEl = h('div', {}, disc, wrap); box.append(ctx.readNextEl);
  const terms = (p.keywords || []).slice(0, 5);
  const q = terms.length ? terms.map(t => `"${t}"`).join(' OR ') : (p.title || '').split(/\s+/).slice(0, 8).join(' ');
  if (!q.trim()) { wrap.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, 'Add keywords to this item to see related studies.')); return; }
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&pageSize=8&resultType=lite`;
  fetch(url, { signal: AbortSignal.timeout(8000) }).then(r => r.json()).then(j => {
    const rs = (j?.resultList?.result || []).filter(w => w.title);
    if (!rs.length) { wrap.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, 'No related studies found yet.')); return; }
    wrap.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, 'Related peer-reviewed studies from Europe PMC, chosen by this item\u2019s keywords. Each opens inside Evidara.'),
      h('ol', { class: 'readlist' }, ...rs.slice(0, 8).map(w => { const k = w.pmcid || (w.pmid ? 'MED:' + w.pmid : (w.doi ? null : null)); const href = k ? `#paper/${encodeURIComponent(k)}` : (w.doi ? `#article/${encodeURIComponent('doi:' + w.doi.toLowerCase())}` : null);
        return h('li', {}, href ? h('a', { href }, w.title) : h('span', {}, w.title), h('span', { class: 'meta' }, ` · ${[w.journalTitle, w.pubYear].filter(Boolean).join(' ')}`)); })));
  }).catch(() => wrap.replaceChildren(h('h3', {}, 'Read next'), h('p', { class: 'meta' }, 'Could not load related studies right now.')));
}
