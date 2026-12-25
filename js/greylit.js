// Grey-literature contribution: a verified member submits a document (reports, theses, working papers,
// guidelines, preprints, conference material, white papers, policy briefs…) with full metadata and the
// PDF itself. A deterministic reporting-completeness score is computed and shown as a signal. The
// submission goes to the admin review queue (/posts, track 'greylit'); approved items are published
// through Evidara (an EVD-GL article id) and appear in the Evidara grey-literature collection and the
// community feed. Nothing here is peer reviewed, and that is stated throughout.
import { h, toast, uid } from './util.js';
import { icon } from './icons.js';
import { DOMAINS, domainByCode } from './ids.js';
import { profile } from './core.js';
import { online, api, requireVerified, user, uploadDoc } from './backend.js';
import { verifyGreylit } from './publish.js';

const view = document.getElementById('view');

export const GREYLIT_TYPES = ['Report', 'Thesis / dissertation', 'Working paper', 'Preprint', 'Guideline / recommendation', 'Conference abstract / poster', 'White paper', 'Policy brief', 'Technical / data report', 'Government / NGO publication', 'Other'];
const LICENCES = ['CC BY 4.0', 'CC BY-NC 4.0', 'CC BY-SA 4.0', 'CC BY-NC-SA 4.0', 'CC0 (public domain)', 'Author retains all rights (shared with permission)'];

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
    id: uid(), track: 'greylit', type: GREYLIT_TYPES[0], title: '', year: String(new Date().getFullYear()),
    institution: '', language: 'English', domain: profile().domain || (DOMAINS[0] && DOMAINS[0][0]) || 'CARD',
    keywords: [], summary: '', licence: LICENCES[0], link: '',
    authors: [{ name: profile().name || me.name || '', memberId: profile().id || '', affiliation: '' }],
    doc: null, decl: { licence: LICENCES[0], rights: false, noPatient: false, notPeer: false },
    score: null,
  };

  const field = (label, control, hint) => h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, label), control, hint ? h('span', { class: 'fld-h meta' }, hint) : null);
  const input = (key, attrs = {}) => { const el = h('input', { type: 'text', value: st[key] || '', ...attrs }); el.addEventListener('input', () => { st[key] = el.value; }); return el; };

  const typeSel = h('select', {}, ...GREYLIT_TYPES.map(t => h('option', { value: t, selected: t === st.type }, t)));
  typeSel.addEventListener('change', () => { st.type = typeSel.value; });
  const domSel = h('select', {}, ...DOMAINS.map(d => h('option', { value: d[0], selected: d[0] === st.domain }, d[1])));
  domSel.addEventListener('change', () => { st.domain = domSel.value; });
  const licSel = h('select', {}, ...LICENCES.map(l => h('option', { value: l, selected: l === st.licence }, l)));
  licSel.addEventListener('change', () => { st.licence = licSel.value; st.decl.licence = licSel.value; });

  const summaryTa = h('textarea', { rows: 6, placeholder: 'A plain summary of the document: what it is, what it covers, and its main points. No patient-identifiable details.' }, st.summary);
  summaryTa.addEventListener('input', () => { st.summary = summaryTa.value; });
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

  // Document (PDF)
  const fileInput = h('input', { type: 'file', accept: 'application/pdf,.pdf' });
  const docState = h('div', { class: 'meta' }, 'No document chosen yet.');
  const bar = h('div', { class: 'prog', hidden: true }, h('i'));
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]; if (!f) return;
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { toast('Please choose a PDF file'); return; }
    if (f.size > 25 * 1048576) { toast('That PDF is over 25 MB'); return; }
    bar.hidden = false; const fill = bar.firstChild; fill.style.width = '0%'; docState.textContent = `Uploading ${f.name}…`;
    try {
      const r = await uploadDoc(f, p => { fill.style.width = Math.round(p * 100) + '%'; });
      st.doc = { url: r.url, name: r.name || f.name, size: r.size || f.size, link: st.link };
      docState.replaceChildren(icon('check', 14), ` ${st.doc.name} · ${(st.doc.size / 1048576).toFixed(1)} MB uploaded`);
    } catch (e) { toast(e.message); docState.textContent = 'Upload failed. Try again.'; }
    finally { bar.hidden = true; }
  });

  // Declarations
  const chk = (key, labelText) => { const c = h('input', { type: 'checkbox' }); c.addEventListener('change', () => { st.decl[key] = c.checked; }); return h('label', { class: 'chkline' }, c, h('span', {}, labelText)); };
  const declNoPatient = chk('noPatient', 'This document contains no patient-identifiable information.');
  const declRights = chk('rights', 'I have the right to share this document under the licence I selected.');
  const declNotPeer = chk('notPeer', 'I understand grey literature on Evidara is not peer reviewed and is labelled as such.');

  // Report panel
  const report = h('div', { class: 'card', hidden: true });
  const buildPost = () => ({
    id: st.id, track: 'greylit', type: st.type, title: st.title.trim(), domain: st.domain,
    keywords: st.keywords, institution: st.institution.trim(), year: st.year.trim(), language: st.language.trim(),
    authors: st.authors.filter(a => a.name.trim()).map(a => ({ name: a.name.trim(), memberId: a.memberId.trim(), affiliation: a.affiliation.trim() })),
    abstract: { summary: st.summary.trim() },
    doc: st.doc ? { ...st.doc, link: st.link.trim() } : null,
    decl: { licence: st.licence, rights: st.decl.rights, noPatient: st.decl.noPatient },
    greylitScore: st.score || undefined,
  });

  const runCheck = async () => {
    st.link = linkInput.value.trim();
    const { scoreSubmission } = await import('./validator.js');
    st.score = scoreSubmission({ title: st.title, abstract: st.summary, design: st.type });
    const post = buildPost();
    const v = verifyGreylit({ ...post, greylitScore: st.score });
    report.hidden = false;
    report.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Checks & score'), h('span', { class: `chip ${v.blockers ? 'bad' : v.warnings ? 'warn' : 'ok'}` }, `${v.completeness}% complete · ${v.blockers} blocker(s) · ${v.warnings} warning(s)`)),
      h('div', { class: 'row', style: 'align-items:center;gap:10px;flex-wrap:wrap;margin:6px 0' },
        h('span', { class: `chip ${st.score.tone || ''}` }, `Reporting ${st.score.pct}%`), h('b', {}, st.score.band), h('span', { class: 'meta' }, `against ${st.score.type} — a signal of how fully it is reported, not a verdict`)),
      ...v.items.map(r => h('div', { class: 'vrow' }, h('span', { class: `chip ${r.state}` }, r.label), h('div', { class: 'meta' }, r.detail))),
      v.blockers ? h('p', { class: 'meta warn' }, 'Fix the blocker(s) above before submitting.') : null);
    return v;
  };

  const linkInput = h('input', { type: 'text', placeholder: 'https://doi.org/… or a handle/URL (optional)' });
  linkInput.addEventListener('input', () => { st.link = linkInput.value; if (st.doc) st.doc.link = linkInput.value.trim(); });

  const submit = async () => {
    st.title = titleInput.value.trim();
    if (st.title.length < 10) { toast('Give a title of at least 10 characters'); return; }
    if (!st.doc?.url) { toast('Upload the document PDF first'); return; }
    if (!st.decl.noPatient || !st.decl.rights || !st.decl.notPeer) { toast('Tick all three declarations to submit'); return; }
    const v = await runCheck();
    if (v.blockers) { toast('Fix the blocker(s) shown, then submit'); return; }
    submitBtn.disabled = true; submitBtn.textContent = 'Submitting…';
    try {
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
  const instInput = input('institution', { placeholder: 'University, hospital, society, agency or NGO' });
  const yearInput = input('year', { placeholder: 'Year', style: 'max-width:120px' });
  const langInput = input('language', { placeholder: 'Language', style: 'max-width:200px' });
  const checkBtn = h('button', { class: 'btn ghost', type: 'button', onclick: runCheck }, 'Check & score');
  const submitBtn = h('button', { class: 'btn', type: 'button', onclick: submit }, 'Submit for review');

  view.replaceChildren(h('section', { class: 'section narrow greylit-form' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;flex-wrap:wrap' },
      h('div', {}, h('div', { class: 'kicker' }, 'CONTRIBUTE GREY LITERATURE'), h('h1', {}, 'Share a document with Evidara')),
      h('a', { class: 'btn ghost small', href: '#publish-with-us' }, 'What is grey literature?')),
    h('p', { class: 'sub' }, 'Reports, theses, working papers, guidelines, preprints, conference material, white papers and policy briefs. Not peer reviewed — labelled as such throughout — and screened for patient identifiers before an admin reviews it.'),
    h('div', { class: 'card' }, h('h3', {}, 'The document'),
      field('Title', titleInput),
      h('div', { class: 'grid2' }, field('Type', typeSel), field('Field', domSel)),
      h('div', { class: 'grid2' }, field('Producing body / institution', instInput), field('Year', yearInput)),
      field('Summary / abstract', summaryTa, 'A plain summary. The reporting score is computed from the title and this text.'),
      field('Keywords (comma-separated)', kwInput),
      h('div', { class: 'grid2' }, field('Licence', licSel), field('Language', langInput)),
      field('External link / DOI (optional)', linkInput)),
    h('div', { class: 'card' }, h('h3', {}, 'Authors'), authWrap, addAuthor),
    h('div', { class: 'card' }, h('h3', {}, 'Upload the PDF'),
      h('p', { class: 'meta' }, 'PDF only, up to 25 MB. The document is hosted on Evidara and shown on its page.'),
      fileInput, bar, docState),
    h('div', { class: 'card' }, h('h3', {}, 'Declarations'), declNoPatient, declRights, declNotPeer),
    report,
    h('div', { class: 'row', style: 'gap:10px;margin-top:12px' }, checkBtn, submitBtn)));
}
