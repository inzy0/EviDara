// Grey-literature contribution: a verified member uploads a document (reports, theses, working papers,
// guidelines, preprints, conference material, white papers, policy briefs…). The document (PDF or Word
// .docx) is extracted into an editable Evidara article — ordered text sections, tables, figures, with
// references and appendices moved to supplementary resources. The author edits it here, sees a live
// reporting-completeness score and can run a (clearly-labelled, automated) editorial review before
// submitting. The submission goes to the admin review queue (/posts, track 'greylit'); approved items are
// published through Evidara (an EVD-GL article id) and appear in the grey-literature collection and the
// community feed. Nothing here is journal peer review, and that is stated throughout.
import { h, toast, uid } from './util.js';
import { icon } from './icons.js';
import { DOMAINS } from './ids.js';
import { profile } from './core.js';
import { online, api, requireVerified, user, uploadDoc, uploadFig } from './backend.js';
import { verifyGreylit } from './publish.js';
import { extractDocument, figuresFromPages, pdfPageCount, articleText, articleWordCount, tableToNode } from './docextract.js';

const view = document.getElementById('view');

export const GREYLIT_TYPES = ['Report', 'Thesis / dissertation', 'Working paper', 'Preprint', 'Guideline / recommendation', 'Conference abstract / poster', 'White paper', 'Policy brief', 'Technical / data report', 'Government / NGO publication', 'Other'];
const LICENCES = ['CC BY 4.0', 'CC BY-NC 4.0', 'CC BY-SA 4.0', 'CC BY-NC-SA 4.0', 'CC0 (public domain)', 'Author retains all rights (shared with permission)'];

let scorer = null;
async function getScorer() { if (!scorer) scorer = (await import('./validator.js')).scoreSubmission; return scorer; }

export async function greylitSubmit() {
  if (!requireVerified('contribute grey literature')) {
    view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'card' },
      h('h2', {}, 'Verified members only'),
      h('p', {}, 'Grey-literature contributions come from verified healthcare and research members, so readers know who stands behind each document. Request verification in your Profile, then come back here.'),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: '#u/me' }, 'Go to Profile'), h('a', { class: 'btn ghost', href: '#publish-with-us' }, 'About contributing')))));
    return;
  }
  const me = user() || {};
  const st = {
    id: uid(), type: GREYLIT_TYPES[0], title: '', year: String(new Date().getFullYear()),
    institution: '', language: 'English', domain: profile().domain || (DOMAINS[0] && DOMAINS[0][0]) || 'CARD',
    keywords: [], licence: LICENCES[0], link: '',
    authors: [{ name: profile().name || me.name || '', memberId: profile().id || '', affiliation: '' }],
    doc: null, file: null,
    article: null,              // { abstract, body[], tables[], figures[], supplementary[], dropped[], kind, pages }
    decl: { rights: false, noPatient: false, notPeer: false },
    score: null,
  };

  const field = (label, control, hint) => h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, label), control, hint ? h('span', { class: 'fld-h meta' }, hint) : null);
  const input = (key, attrs = {}) => { const el = h('input', { type: 'text', value: st[key] || '', ...attrs }); el.addEventListener('input', () => { st[key] = el.value; }); return el; };

  const typeSel = h('select', {}, ...GREYLIT_TYPES.map(t => h('option', { value: t, selected: t === st.type }, t)));
  typeSel.addEventListener('change', () => { st.type = typeSel.value; rescore(); });
  const domSel = h('select', {}, ...DOMAINS.map(d => h('option', { value: d[0], selected: d[0] === st.domain }, d[1])));
  domSel.addEventListener('change', () => { st.domain = domSel.value; });
  const licSel = h('select', {}, ...LICENCES.map(l => h('option', { value: l, selected: l === st.licence }, l)));
  licSel.addEventListener('change', () => { st.licence = licSel.value; });

  const kwInput = h('input', { type: 'text', placeholder: 'e.g. ACL rehabilitation, return to sport, criteria' });
  kwInput.addEventListener('input', () => { st.keywords = kwInput.value.split(',').map(s => s.trim()).filter(Boolean).slice(0, 10); });

  // Authors (repeatable)
  const authWrap = h('div', { class: 'authrows' });
  const drawAuthors = () => authWrap.replaceChildren(...st.authors.map((a, i) => {
    const nm = h('input', { type: 'text', placeholder: 'Full name', value: a.name });
    nm.addEventListener('input', () => { a.name = nm.value; });
    const mid = h('input', { type: 'text', placeholder: 'Evidara ID (optional)', value: a.memberId });
    mid.addEventListener('input', () => { a.memberId = mid.value.trim(); });
    const aff = h('input', { type: 'text', placeholder: 'Affiliation (optional)', value: a.affiliation });
    aff.addEventListener('input', () => { a.affiliation = aff.value; });
    return h('div', { class: 'authrow row', style: 'gap:6px;flex-wrap:wrap;align-items:center' }, nm, mid, aff,
      st.authors.length > 1 ? h('button', { class: 'linkbtn', type: 'button', onclick: () => { st.authors.splice(i, 1); drawAuthors(); } }, 'Remove') : null);
  }));
  drawAuthors();
  const addAuthor = h('button', { class: 'btn ghost small', type: 'button', onclick: () => { st.authors.push({ name: '', memberId: '', affiliation: '' }); drawAuthors(); } }, '+ Add author');

  // ---------- Document upload + extraction ----------
  const fileInput = h('input', { type: 'file', accept: '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const docState = h('div', { class: 'meta' }, 'No document chosen yet.');
  const exState = h('div', { class: 'meta' });
  const bar = h('div', { class: 'prog', hidden: true }, h('i'));
  const editorCard = h('div', { class: 'card', hidden: true });

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]; if (!f) return;
    const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const isDocx = /\.docx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (!isPdf && !isDocx) { toast('Please choose a PDF or Word (.docx) file'); return; }
    if (f.size > 25 * 1048576) { toast('That file is over 25 MB'); return; }
    st.file = f;
    // 1) upload the original to Evidara (hosted + downloadable; PDF also embeds on the page)
    bar.hidden = false; const fill = bar.firstChild; fill.style.width = '0%'; docState.textContent = `Uploading ${f.name}…`;
    try {
      const r = await uploadDoc(f, p => { fill.style.width = Math.round(p * 100) + '%'; });
      st.doc = { url: r.url, name: r.name || f.name, size: r.size || f.size, mime: r.mime || (isPdf ? 'application/pdf' : ''), link: st.link };
      docState.replaceChildren(icon('check', 14), ` ${st.doc.name} · ${(st.doc.size / 1048576).toFixed(1)} MB uploaded`);
    } catch (e) { toast(e.message); docState.textContent = 'Upload failed. Try again.'; bar.hidden = true; return; }
    finally { bar.hidden = true; }
    // 2) extract into an editable article
    exState.textContent = 'Reading the document…';
    try {
      const art = await extractDocument(f, (stage) => { exState.textContent = stage; });
      st.article = art;
      // prefill empty metadata from the extraction
      if (!st.title && art.title) { st.title = art.title; titleInput.value = art.title; }
      if (art.author && st.authors.length === 1 && !st.authors[0].name) { st.authors[0].name = art.author; drawAuthors(); }
      exState.replaceChildren(icon('check', 14), ` Extracted ${art.body.length} section(s), ${art.tables.length} table(s), ${art.figures.length} figure(s)${art.supplementary.length ? `, ${art.supplementary.length} supplementary item(s)` : ''}.`);
      if (art.patientFlags?.length) exState.append(h('div', { class: 'note bad', style: 'margin-top:6px' }, 'Possible patient identifiers detected: ' + art.patientFlags.join(', ') + '. Remove them from the text before submitting.'));
      drawEditor(); rescore();
    } catch (e) {
      exState.replaceChildren(h('span', { class: 'warn' }, 'Could not extract editable text (' + e.message + '). The document is still uploaded and will be shown as-is; you can add a summary below.'));
    }
  });

  // ---------- Editor ----------
  const txtArea = (val, rows, oninput) => { const t = h('textarea', { rows: rows || 4 }, val || ''); t.addEventListener('input', () => oninput(t.value)); return t; };

  const drawEditor = () => {
    const a = st.article; if (!a) { editorCard.hidden = true; return; }
    editorCard.hidden = false;
    const kids = [h('div', { class: 'rhead' }, h('h3', {}, 'Edit the extracted article'),
      h('span', { class: 'meta' }, `${articleWordCount(a)} words · ${a.kind === 'pdf' ? 'from PDF' : 'from Word'}${a.pages ? ' · ' + a.pages + ' pages' : ''}`))];
    kids.push(h('p', { class: 'meta' }, 'This is the text Evidara extracted from your file — edit anything that came through imperfectly. The original file stays attached and downloadable. References and appendices are kept as supplementary resources.'));

    // Abstract / summary
    kids.push(h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Summary / abstract'),
      txtArea(a.abstract, 5, v => { a.abstract = v; rescore(); }),
      h('span', { class: 'fld-h meta' }, 'The reporting score is computed from the title, this summary and the body text.')));

    // Body sections
    const bodyWrap = h('div', { class: 'gl-sections' });
    const drawBody = () => bodyWrap.replaceChildren(...a.body.map((s, i) => {
      const head = h('input', { type: 'text', class: 'gl-head', placeholder: 'Section heading (optional)', value: s.heading || '' });
      head.addEventListener('input', () => { s.heading = head.value; });
      const ta = txtArea(s.text, Math.min(14, Math.max(4, Math.round((s.text || '').length / 90))), v => { s.text = v; rescore(); });
      return h('div', { class: 'gl-sec' },
        h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap' }, head,
          i > 0 ? h('button', { class: 'linkbtn', type: 'button', title: 'Move up', onclick: () => { [a.body[i - 1], a.body[i]] = [a.body[i], a.body[i - 1]]; drawBody(); } }, '↑') : null,
          i < a.body.length - 1 ? h('button', { class: 'linkbtn', type: 'button', title: 'Move down', onclick: () => { [a.body[i + 1], a.body[i]] = [a.body[i], a.body[i + 1]]; drawBody(); } }, '↓') : null,
          h('button', { class: 'linkbtn', type: 'button', onclick: () => { a.supplementary.push({ id: uid(), title: s.heading || 'Section', kind: 'appendix', text: s.text }); a.body.splice(i, 1); drawBody(); drawSupp(); rescore(); } }, 'To supplementary'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { a.body.splice(i, 1); drawBody(); rescore(); } }, 'Remove')),
        ta);
    }));
    drawBody();
    kids.push(h('div', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Body'), bodyWrap,
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { a.body.push({ id: uid(), heading: '', text: '' }); drawBody(); } }, '+ Add section')));

    // Tables
    if (a.tables.length) {
      const tWrap = h('div', { class: 'gl-tables' });
      const drawTables = () => tWrap.replaceChildren(...a.tables.map((t, i) => {
        const node = tableToNode(t.html);
        const cap = h('input', { type: 'text', placeholder: 'Table caption (optional)', value: t.caption || '' });
        cap.addEventListener('input', () => { t.caption = cap.value; });
        return h('figure', { class: 'gl-table' }, h('div', { class: 'tbl-scroll' }, node || h('div', { class: 'meta' }, 'Empty table')),
          h('div', { class: 'row', style: 'gap:6px;align-items:center' }, cap, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { a.tables.splice(i, 1); drawTables(); } }, 'Remove')));
      }));
      drawTables();
      kids.push(h('div', { class: 'fld' }, h('span', { class: 'fld-l' }, `Tables (${a.tables.length})`), tWrap));
    }

    // Figures
    const figWrap = h('div', { class: 'gl-figs' });
    const drawFigs = () => figWrap.replaceChildren(...a.figures.map((f, i) => {
      const cap = h('input', { type: 'text', placeholder: 'Figure caption (optional)', value: f.caption || '' });
      cap.addEventListener('input', () => { f.caption = cap.value; });
      return h('figure', { class: 'gl-fig' }, h('img', { src: f.dataUrl || f.url, alt: f.caption || 'Figure', loading: 'lazy' }),
        h('div', { class: 'row', style: 'gap:6px;align-items:center' }, cap, h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { a.figures.splice(i, 1); drawFigs(); } }, 'Remove')));
    }));
    drawFigs();
    const figTools = [h('span', { class: 'fld-l' }, `Figures (${a.figures.length})`)];
    if (a.kind === 'pdf') {
      const pg = h('input', { type: 'number', min: '1', placeholder: 'page #', style: 'max-width:110px' });
      figTools.push(h('div', { class: 'row', style: 'gap:6px;align-items:center;margin:6px 0' },
        h('span', { class: 'meta' }, 'Add a figure from a page:'), pg,
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          const n = parseInt(pg.value, 10); if (!n) { toast('Enter a page number'); return; }
          try { const figs = await figuresFromPages(st.file, [n]); a.figures.push(...figs); drawFigs(); drawEditor(); } catch (e) { toast('Could not render that page: ' + e.message); }
        } }, 'Add page image')));
    }
    kids.push(h('div', { class: 'fld' }, ...figTools, figWrap));

    // Supplementary
    const suppWrap = h('div', {});
    const drawSupp = () => suppWrap.replaceChildren(...a.supplementary.map((s, i) => {
      const title = h('input', { type: 'text', value: s.title || '', placeholder: 'Title' });
      title.addEventListener('input', () => { s.title = title.value; });
      const ta = txtArea(s.text, 4, v => { s.text = v; });
      return h('div', { class: 'gl-sec' }, h('div', { class: 'row', style: 'gap:6px;align-items:center' }, title,
        h('span', { class: 'chip' }, s.kind || 'appendix'),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => { a.body.push({ id: uid(), heading: s.title, text: s.text }); a.supplementary.splice(i, 1); drawBody(); drawSupp(); rescore(); } }, 'To body'),
        h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { a.supplementary.splice(i, 1); drawSupp(); } }, 'Remove')), ta);
    }));
    drawSupp();
    kids.push(h('div', { class: 'fld' }, h('span', { class: 'fld-l' }, `Supplementary resources (${a.supplementary.length})`),
      h('span', { class: 'fld-h meta' }, 'References, appendices and anything that supports the document rather than being the main text.'), suppWrap));

    // Dropped (boilerplate), restorable
    if (a.dropped.length) {
      kids.push(h('details', { class: 'gl-dropped' }, h('summary', {}, `Removed from the article (${a.dropped.length}) — cover page, declarations, contents…`),
        h('p', { class: 'meta' }, 'Only research/article content is kept. These were set aside; restore any you want.'),
        ...a.dropped.map((d, i) => h('div', { class: 'row', style: 'gap:8px;align-items:center;justify-content:space-between' },
          h('span', {}, d.title || 'Front matter'),
          h('span', { class: 'row', style: 'gap:6px' },
            h('button', { class: 'linkbtn', type: 'button', onclick: () => { a.body.push({ id: uid(), heading: d.title, text: d.text }); a.dropped.splice(i, 1); drawBody(); drawEditor(); rescore(); } }, 'Restore to body'),
            h('button', { class: 'linkbtn', type: 'button', onclick: () => { a.supplementary.push({ id: uid(), title: d.title, kind: 'appendix', text: d.text }); a.dropped.splice(i, 1); drawSupp(); drawEditor(); } }, 'To supplementary'))))));
    }

    editorCard.replaceChildren(...kids);
  };

  // ---------- Live score + checks ----------
  const scoreChip = h('span', { class: 'chip' }, 'Reporting —');
  const rescore = async () => {
    const sc = await getScorer();
    const text = st.article ? articleText(st.article) : '';
    st.score = sc({ title: st.title || titleInput.value, abstract: st.article?.abstract || '', text, design: st.type });
    scoreChip.className = `chip ${st.score.tone || ''}`;
    scoreChip.textContent = `Reporting ${st.score.pct}% · ${st.score.band}`;
  };

  const report = h('div', { class: 'card', hidden: true });
  const buildPost = () => ({
    id: st.id, track: 'greylit', type: st.type, title: st.title.trim(), domain: st.domain,
    keywords: st.keywords, institution: st.institution.trim(), year: st.year.trim(), language: st.language.trim(),
    authors: st.authors.filter(a => a.name.trim()).map(a => ({ name: a.name.trim(), memberId: a.memberId.trim(), affiliation: a.affiliation.trim() })),
    abstract: { summary: (st.article?.abstract || '').trim() },
    doc: st.doc ? { ...st.doc, link: st.link.trim() } : null,
    article: st.article ? {
      abstract: st.article.abstract, body: st.article.body.map(s => ({ heading: s.heading, text: s.text })),
      figures: st.article.figures.map(f => ({ url: f.url || '', caption: f.caption || '' })),
      tables: st.article.tables.map(t => ({ html: t.html, caption: t.caption || '' })),
      supplementary: st.article.supplementary.map(s => ({ title: s.title, kind: s.kind, text: s.text })),
      review: st.article.review || undefined, kind: st.article.kind, pages: st.article.pages,
    } : undefined,
    decl: { licence: st.licence, rights: st.decl.rights, noPatient: st.decl.noPatient },
    greylitScore: st.score || undefined,
  });

  const runCheck = async () => {
    st.title = titleInput.value.trim(); st.link = linkInput.value.trim();
    await rescore();
    const v = verifyGreylit({ ...buildPost(), greylitScore: st.score });
    report.hidden = false;
    report.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Checks & score'), h('span', { class: `chip ${v.blockers ? 'bad' : v.warnings ? 'warn' : 'ok'}` }, `${v.completeness}% complete · ${v.blockers} blocker(s) · ${v.warnings} warning(s)`)),
      h('div', { class: 'row', style: 'align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0' },
        h('span', { class: `chip ${st.score.tone || ''}` }, `Reporting ${st.score.pct}%`), h('b', {}, st.score.band), h('span', { class: 'meta' }, `against ${st.score.type} — a signal of how fully it is reported, not a verdict`)),
      ...v.items.map(r => h('div', { class: 'vrow' }, h('span', { class: `chip ${r.state}` }, r.label), h('div', { class: 'meta' }, r.detail))),
      v.blockers ? h('p', { class: 'meta warn' }, 'Fix the blocker(s) above before submitting.') : null);
    return v;
  };

  // ---------- AI editorial review (Stage 2): strict, section-by-section, wording-only auto-corrections ----------
  const reviewCard = h('div', { class: 'card', hidden: true });
  const drawReview = (r) => {
    const rv = r.review || {}; const ov = rv.overall || {};
    reviewCard.hidden = false;
    reviewCard.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'AI editorial review'), h('span', { class: 'chip warn' }, 'Automated · not peer review')),
      h('p', { class: 'meta' }, 'A strict, section-by-section editorial and reporting review by Evidara\u2019s AI. A signal to improve the write-up — not journal peer review, and not a judgement on whether the findings are correct.'),
      ov.recommendation ? h('div', { class: 'row', style: 'gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0' }, h('b', {}, 'Assessment:'), h('span', { class: 'chip' }, ov.recommendation)) : null,
      ov.assessment ? h('p', {}, ov.assessment) : null,
      ov.strengths?.length ? h('div', {}, h('h4', {}, 'Strengths'), h('ul', {}, ...ov.strengths.map(x => h('li', {}, x)))) : null,
      ov.concerns?.length ? h('div', {}, h('h4', {}, 'Concerns to address'), h('ul', {}, ...ov.concerns.map(x => h('li', {}, x)))) : null,
      (rv.sections || []).some(s => s.findings?.length || s.suggestions?.length) ? h('div', {}, h('h4', {}, 'Section notes'),
        ...rv.sections.filter(s => s.findings?.length || s.suggestions?.length).map(s => h('div', { class: 'gl-sec' },
          h('b', {}, s.heading || 'Section'),
          s.findings?.length ? h('ul', {}, ...s.findings.map(x => h('li', {}, x))) : null,
          s.suggestions?.length ? h('ul', { class: 'meta' }, ...s.suggestions.map(x => h('li', {}, 'Suggestion: ' + x))) : null))) : null,
      (r.log || []).length ? h('details', { open: true }, h('summary', {}, `Wording corrections applied (${r.log.length}) — numbers, results and claims are never changed`),
        ...r.log.map(e => h('div', { class: 'vrow' }, h('span', { class: 'chip' }, e.kind), h('div', { class: 'meta' }, h('del', {}, e.find), ' \u2192 ', h('b', {}, e.replace), e.reason ? ' — ' + e.reason : ''))),
        h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', onclick: () => { if (st.article?._preReview) { st.article.body = st.article._preReview.map(s => ({ ...s })); delete st.article._preReview; drawEditor(); rescore(); toast('Reverted the wording corrections'); } } }, 'Undo all corrections'))
        : h('p', { class: 'meta' }, 'No safe wording corrections were needed.'));
  };
  const runReview = async () => {
    if (!st.article) { toast('Upload a document first'); return; }
    st.title = titleInput.value.trim();
    reviewBtn.disabled = true; reviewBtn.textContent = 'Reviewing…';
    try {
      const r = await api('/greylit/review', { method: 'POST', body: { title: st.title, type: st.type, article: { abstract: st.article.abstract, body: st.article.body.map(s => ({ heading: s.heading, text: s.text })) } } });
      st.article._preReview = st.article.body.map(s => ({ ...s }));           // keep original for Undo
      const corrected = r.body || [];
      st.article.body = st.article.body.map((s, i) => corrected[i] ? { ...s, text: corrected[i].text } : s);
      st.article.review = r.review;
      drawEditor(); rescore(); drawReview(r);
      reviewCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      toast(`Editorial review done · ${r.review.editsApplied} wording fix(es) applied`);
    } catch (e) { toast(e.message); }
    finally { reviewBtn.disabled = false; reviewBtn.textContent = 'Run editorial review'; }
  };
  const reviewBtn = h('button', { class: 'btn ghost', type: 'button', onclick: runReview }, 'Run editorial review');

  const linkInput = h('input', { type: 'text', placeholder: 'https://doi.org/… or a handle/URL (optional)' });
  linkInput.addEventListener('input', () => { st.link = linkInput.value; if (st.doc) st.doc.link = linkInput.value.trim(); });

  const submit = async () => {
    st.title = titleInput.value.trim();
    if (st.title.length < 10) { toast('Give a title of at least 10 characters'); return; }
    if (!st.doc?.url) { toast('Upload the document first'); return; }
    if (!st.decl.noPatient || !st.decl.rights || !st.decl.notPeer) { toast('Tick all three declarations to submit'); return; }
    const v = await runCheck();
    if (v.blockers) { toast('Fix the blocker(s) shown, then submit'); return; }
    submitBtn.disabled = true; submitBtn.textContent = 'Uploading figures…';
    try {
      // upload any figures still held as data URLs
      if (st.article) {
        for (const f of st.article.figures) {
          if (!f.url && f.dataUrl) { const r = await uploadFig(f.dataUrl); f.url = r.url; delete f.dataUrl; }
        }
      }
      submitBtn.textContent = 'Submitting…';
      const post = buildPost();
      const r = await api('/posts', { method: 'POST', body: { post, report: { kind: 'greylit', completeness: v.completeness, blockers: v.blockers, warnings: v.warnings, score: st.score } } });
      toast('Submitted for review. You will see it here once an admin approves it.');
      view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'card' },
        h('h2', {}, 'Thank you — your document is in review'),
        h('p', {}, 'An Evidara admin will review it for scope and a patient-identifier screen. If approved it is published with an Evidara grey-literature ID and appears in the grey-literature collection and the community feed.'),
        h('p', { class: 'meta' }, `Reference: ${r.id}`),
        h('div', { class: 'row' }, h('a', { class: 'btn', href: '#feed?tab=evgreylit' }, 'See the grey-literature collection'), h('a', { class: 'btn ghost', href: '#u/me' }, 'My submissions')))));
    } catch (e) { toast(e.message); submitBtn.disabled = false; submitBtn.textContent = 'Submit for review'; }
  };

  const titleInput = input('title', { placeholder: 'Document title (at least 10 characters)' });
  titleInput.addEventListener('input', () => rescore());
  const instInput = input('institution', { placeholder: 'University, hospital, society, agency or NGO' });
  const yearInput = input('year', { placeholder: 'Year', style: 'max-width:120px' });
  const langInput = input('language', { placeholder: 'Language', style: 'max-width:200px' });
  const checkBtn = h('button', { class: 'btn ghost', type: 'button', onclick: runCheck }, 'Check & score');
  const submitBtn = h('button', { class: 'btn', type: 'button', onclick: submit }, 'Submit for review');

  // Declarations
  const chk = (key, labelText) => { const c = h('input', { type: 'checkbox' }); c.addEventListener('change', () => { st.decl[key] = c.checked; }); return h('label', { class: 'chkline' }, c, h('span', {}, labelText)); };

  view.replaceChildren(h('section', { class: 'section greylit-form' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;flex-wrap:wrap' },
      h('div', {}, h('div', { class: 'kicker' }, 'CONTRIBUTE GREY LITERATURE'), h('h1', {}, 'Share a document with Evidara')),
      h('a', { class: 'btn ghost small', href: '#publish-with-us' }, 'What is grey literature?')),
    h('p', { class: 'sub' }, 'Reports, theses, working papers, guidelines, preprints, conference material, white papers and policy briefs. Not peer reviewed — labelled as such throughout — and screened for patient identifiers before an admin reviews it.'),
    h('div', { class: 'card' }, h('h3', {}, 'Upload the document'),
      h('p', { class: 'meta' }, 'PDF or Word (.docx), up to 25 MB. We extract the text, tables and figures into an editable article you can tidy up here. The original file stays attached.'),
      fileInput, bar, docState, exState),
    editorCard,
    h('div', { class: 'card' }, h('h3', {}, 'Details'),
      field('Title', titleInput),
      h('div', { class: 'grid2' }, field('Type', typeSel), field('Field', domSel)),
      h('div', { class: 'grid2' }, field('Producing body / institution', instInput), field('Year', yearInput)),
      field('Keywords (comma-separated)', kwInput),
      h('div', { class: 'grid2' }, field('Licence', licSel), field('Language', langInput)),
      field('External link / DOI (optional)', linkInput)),
    h('div', { class: 'card' }, h('h3', {}, 'Authors'), authWrap, addAuthor),
    h('div', { class: 'card' }, h('h3', {}, 'Declarations'),
      chk('noPatient', 'This document contains no patient-identifiable information.'),
      chk('rights', 'I have the right to share this document under the licence I selected.'),
      chk('notPeer', 'I understand grey literature on Evidara is not peer reviewed and is labelled as such.')),
    reviewCard,
    report,
    h('div', { class: 'row', style: 'gap:10px;margin-top:12px;align-items:center;flex-wrap:wrap' }, checkBtn, reviewBtn, submitBtn, scoreChip)));
}
