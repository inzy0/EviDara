// Grey-literature contribution: a verified member uploads a document (reports, theses, working papers,
// guidelines, preprints, conference material, white papers, policy briefs…). The document (PDF or Word
// .docx) is extracted into an editable Evidara article — ordered text sections, tables, figures, with
// references and appendices moved to supplementary resources. The author edits it here, sees a live
// reporting-completeness score and can run a (clearly-labelled, automated) editorial review before
// submitting. The submission goes to the admin review queue (/posts, track 'greylit'); approved items are
// published through Evidara (an EVD-GL article id) and appear in the grey-literature collection and the
// community feed. Nothing here is journal peer review, and that is stated throughout.
import { h, toast, uid, store } from './util.js';
import { icon } from './icons.js';
import { DOMAINS } from './ids.js';
import { profile } from './core.js';
import { online, api, requireVerified, user, uploadDoc, uploadFig, uploadSupp, openSignIn, signOut } from './backend.js';
import { verifyGreylit } from './publish.js';
import { putDraft, getDraft, deleteDraft, draftChecklist, cloudPush, cloudGet, cloudDel, mergeCloud } from './drafts.js';
import { chartSVG, diagramSVG, svgToPng, CHART_TYPES, DIAGRAM_KINDS, parseChartTable, chartTableText, parseItems, itemsText } from './charts.js';
import { extractDocument, figuresFromPages, pdfPageCount, articleText, articleWordCount, tableToNode } from './docextract.js';

const view = document.getElementById('view');

export const GREYLIT_TYPES = ['Report', 'Thesis / dissertation', 'Working paper', 'Preprint', 'Guideline / recommendation', 'Conference abstract / poster', 'White paper', 'Policy brief', 'Technical / data report', 'Government / NGO publication', 'Other'];
const LICENCES = ['CC BY 4.0', 'CC BY-NC 4.0', 'CC BY-SA 4.0', 'CC BY-NC-SA 4.0', 'CC0 (public domain)', 'Author retains all rights (shared with permission)'];

const ABS_PARTS = ['Background', 'Objective', 'Methods', 'Results', 'Conclusion'];
// Drafts store file *bytes*, not the picked File: Chrome refuses to put a disk-backed File into IndexedDB
// ("Failed to write blobs (InvalidBlob)") when it can no longer re-read it, e.g. the .docx is still open in Word or
// changed after it was chosen. Bytes are read once per file and cached; a file that cannot be read is left out
// of the draft (everything else still saves) and the reason is shown.
const fileBytes = new WeakMap();
const packFile = async f => {
  if (!f) return null;
  if (f.__packed) return f.__packed;
  if (!fileBytes.has(f)) fileBytes.set(f, f.arrayBuffer().catch(() => null));
  const bytes = await fileBytes.get(f);
  return bytes ? { __file: true, name: f.name, type: f.type || '', lastModified: f.lastModified || Date.now(), bytes } : null;
};
const unpackFile = x => (x && x.__file && x.bytes ? new File([x.bytes], x.name, { type: x.type, lastModified: x.lastModified }) : x instanceof Blob ? x : null);
// Programs and scripts are refused as attachments (the worker refuses them too).
const BLOCKED_EXT = ['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'vbe', 'js', 'mjs', 'jse', 'wsf', 'wsh', 'hta', 'jar', 'apk', 'app', 'dll', 'sys', 'cpl', 'lnk', 'reg', 'sh', 'msp', 'gadget', 'pif', 'iso', 'dmg'];
const extOf = n => ((String(n || '').match(/\.([A-Za-z0-9]{1,10})$/) || [, ''])[1]).toLowerCase();
const mb = n => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
let scorer = null;
async function getScorer() { if (!scorer) scorer = (await import('./validator.js')).scoreSubmission; return scorer; }

export async function greylitSubmit([draftId] = []) {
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
    // Abstract, written in Details: plain text, or structured into labelled parts.
    abs: { mode: 'plain', text: '', parts: ABS_PARTS.map(label => ({ label, text: '' })) },
    attachments: [],            // [{ id, label, note, file, url, name, size, mime, state: 'idle'|'up'|'done'|'error', err }]
    score: null,
  };

  // Continue a saved draft (#greylit/<draft id>): everything typed, the chosen file, the extracted article and attachments.
  let restored = null;
  if (draftId) {
    const did = decodeURIComponent(draftId);
    try { restored = await getDraft(did); } catch { restored = null; }
    // A newer copy in the member's account (saved on another device) wins; this device's files are kept.
    const remote = /^[a-f0-9]{16,32}$/.test(did) ? await cloudGet(did) : null;
    if (remote?.st && (!restored?.st || String(remote.savedAt) > String(restored.savedAt))) {
      if (restored?.st) toast('Opened the newer copy of this draft from your account.');
      restored = mergeCloud(restored, remote);
      try { await putDraft(restored); } catch { /* still usable in memory */ }
    }
    if (restored?.st) {
      Object.assign(st, restored.st, { score: null });
      st.file = unpackFile(st.file);
      st.attachments = (st.attachments || []).map(a => ({ ...a, file: unpackFile(a.file) }));
      st.abs ||= { mode: 'plain', text: '', parts: ABS_PARTS.map(label => ({ label, text: '' })) };
      st.attachments = (st.attachments || []).map(a => a.away && !a.file && !a.url ? { ...a, state: 'error', err: 'This file was added on another device and is not uploaded yet. Remove it and add it again here.' } : a.state === 'up' || a.state === 'idle' ? { ...a, state: 'error', err: 'The upload was interrupted. Retry it.' } : a);
      if (st.fileAway && !st.file && !st.doc?.url) toast(`Your document "${st.fileAway}" was chosen on another device. Choose it again here to upload it.`);
    } else toast('That draft is not saved in this browser or your account. Starting a new document.');
  }
  const field = (label, control, hint) => h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, label), control, hint ? h('span', { class: 'fld-h meta' }, hint) : null);
  const input = (key, attrs = {}) => { const el = h('input', { type: 'text', value: st[key] || '', ...attrs }); el.addEventListener('input', () => { st[key] = el.value; }); return el; };

  const typeSel = h('select', {}, ...GREYLIT_TYPES.map(t => h('option', { value: t, selected: t === st.type }, t)));
  typeSel.addEventListener('change', () => { st.type = typeSel.value; rescore(); });
  const domSel = h('select', {}, ...DOMAINS.map(d => h('option', { value: d[0], selected: d[0] === st.domain }, d[1])));
  domSel.addEventListener('change', () => { st.domain = domSel.value; });
  const licSel = h('select', {}, ...LICENCES.map(l => h('option', { value: l, selected: l === st.licence }, l)));
  licSel.addEventListener('change', () => { st.licence = licSel.value; });

  const kwInput = h('input', { type: 'text', placeholder: 'e.g. ACL rehabilitation, return to sport, criteria', value: (st.keywords || []).join(', ') });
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

  // Why an upload failed, in words, with the action that fixes it.
  const upFail = (e, retry) => {
    const s = e?.status, kids = [h('b', {}, 'The document did not upload. '), h('span', {}, e?.message || 'Unknown error.')];
    const act = [];
    if (s === 401) act.push(h('button', { class: 'btn small', type: 'button', onclick: () => openSignIn({ onClose: retry }) }, 'Sign in again'));
    else if (s === 428) act.push(h('button', { class: 'btn small', type: 'button', onclick: async () => { const { ensureTerms } = await import('./terms.js'); ensureTerms({ api, signOut, onDone: retry }); } }, 'Read & accept the terms'));
    else if (s === 403) act.push(h('a', { class: 'btn small', href: '#u/me' }, 'Open my Profile'));
    if (s !== 403 && s !== 413 && s !== 415) act.push(h('button', { class: 'btn ghost small', type: 'button', onclick: retry }, 'Try again'));
    docState.replaceChildren(h('div', { class: 'gl-upfail' }, h('div', {}, ...kids), act.length ? h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, ...act) : null));
  };
  async function uploadOriginal(f, isPdf) {
    const fill = bar.firstChild;
    for (let attempt = 0; attempt < 2; attempt++) {
      bar.hidden = false; fill.style.width = '0%'; docState.textContent = attempt ? `Retrying ${f.name}…` : `Uploading ${f.name}…`;
      try {
        const r = await uploadDoc(f, p => { fill.style.width = Math.round(p * 100) + '%'; });
        st.doc = { url: r.url, name: r.name || f.name, size: r.size || f.size, mime: r.mime || (isPdf ? 'application/pdf' : ''), link: st.link };
        docState.replaceChildren(icon('check', 14), ` ${st.doc.name} · ${(st.doc.size / 1048576).toFixed(1)} MB uploaded`);
        bar.hidden = true; markDirty(); return true;
      } catch (e) {
        bar.hidden = true;
        // network blips and server errors get one automatic retry; account problems need the reader
        if (attempt === 0 && (!e.status || e.status >= 500)) { await new Promise(r => setTimeout(r, 1500)); continue; }
        upFail(e, () => uploadOriginal(f, isPdf)); return false;
      }
    }
    return false;
  }
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]; if (!f) return;
    const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const isDocx = /\.docx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (!isPdf && !isDocx) { toast('Please choose a PDF or Word (.docx) file'); return; }
    if (f.size > 25 * 1048576) { toast('That file is over 25 MB'); return; }
    st.file = f; st.doc = null; packFile(f);
    // 1) upload the original to Evidara (hosted + downloadable; PDF also embeds on the page). If it fails, extraction
    //    still runs so nothing typed is lost; the reason and a fix are shown, and submit uploads it again.
    await uploadOriginal(f, isPdf);
    // 2) extract into an editable article
    exState.textContent = 'Reading the document…';
    try {
      const art = await extractDocument(f, (stage) => { exState.textContent = stage; });
      st.article = art;
      // prefill empty metadata from the extraction
      if (!st.title && art.title) { st.title = art.title; titleInput.value = art.title; }
      if (art.author && st.authors.length === 1 && !st.authors[0].name) { st.authors[0].name = art.author; drawAuthors(); }
      if (!absText() && art.abstract) { st.abs.mode = 'plain'; st.abs.text = art.abstract; drawAbs(); absChanged(); }
      art.abstract = absText() || art.abstract || '';
      exState.replaceChildren(icon('check', 14), ` Extracted ${art.body.length} section(s), ${art.tables.length} table(s), ${art.figures.length} figure(s)${art.supplementary.length ? `, ${art.supplementary.length} supplementary item(s)` : ''}.`);
      if (art.patientFlags?.length) exState.append(h('div', { class: 'note bad', style: 'margin-top:6px' }, 'Possible patient identifiers detected: ' + art.patientFlags.join(', ') + '. Remove them from the text before submitting.'));
      drawEditor(); rescore(); markDirty();
    } catch (e) {
      exState.replaceChildren(h('span', { class: 'warn' }, 'Could not extract editable text (' + e.message + '). The document is kept as-is; you can write the abstract under Details.'));
    }
  });

  // ---------- Charts & diagrams (builder dialog) ----------
  // A figure made here keeps its data (f.chart / f.diagram) so it stays editable; the published figure is the PNG.
  async function setGfx(f, kind, spec) {
    const svg = kind === 'chart' ? chartSVG(spec) : diagramSVG(spec);
    f.dataUrl = await svgToPng(svg); delete f.url;
    if (kind === 'chart') { f.chart = spec; delete f.diagram; } else { f.diagram = spec; delete f.chart; }
    if (!f.caption) f.caption = spec.title ? `${kind === 'chart' ? 'Chart' : 'Diagram'}: ${spec.title}` : '';
  }
  function openGfx(kind, spec, onDone) {
    const isChart = kind === 'chart';
    const cur = spec ? JSON.parse(JSON.stringify(spec)) : isChart
      ? { type: 'column', title: '', cats: ['Baseline', '6 weeks', '12 weeks'], series: [{ name: 'Intervention', values: [42, 55, 63] }, { name: 'Control', values: [41, 46, 49] }] }
      : { kind: 'process', title: '', items: [{ text: 'Screening', level: 0 }, { text: 'Baseline assessment', level: 0 }, { text: 'Intervention', level: 0 }, { text: 'Follow-up', level: 0 }] };
    const preview = h('div', { class: 'gfx-preview' });
    const title = h('input', { type: 'text', placeholder: isChart ? 'Chart title' : 'Diagram title (optional)', value: cur.title || '' });
    const typeSel = h('select', { 'aria-label': isChart ? 'Chart type' : 'Diagram layout' }, ...(isChart ? CHART_TYPES : DIAGRAM_KINDS).map(([v, l]) => h('option', { value: v, selected: v === (isChart ? cur.type : cur.kind) }, l)));
    const data = h('textarea', { rows: 9, spellcheck: 'false', class: 'gfx-data' }, isChart ? chartTableText(cur) : itemsText(cur.items));
    const err = h('div', { class: 'meta gfx-err' });
    const build = () => isChart ? { type: typeSel.value, title: title.value.trim(), ...parseChartTable(data.value) } : { kind: typeSel.value, title: title.value.trim(), items: parseItems(data.value) };
    const draw = () => {
      const sp = build(); const ok = isChart ? sp.series.length && sp.cats.length : sp.items.length;
      err.textContent = ok ? '' : isChart ? 'Add a header row (blank, then series names) and at least one row: category, value(s).' : 'Add at least one item, one per line.';
      preview.innerHTML = '';   // the SVG below is generated from escaped text by charts.js, not from the document's markup
      const img = h('img', { alt: 'Preview', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(isChart ? chartSVG(sp) : diagramSVG(sp)) }); preview.append(img);
      return ok ? sp : null;
    };
    [title, typeSel, data].forEach(el => el.addEventListener('input', draw)); typeSel.addEventListener('change', draw);
    const dlg = h('dialog', { class: 'gfx-dialog' },
      h('div', { class: 'rhead' }, h('h3', {}, isChart ? (spec ? 'Edit chart' : 'Add a chart or graph') : (spec ? 'Edit diagram' : 'Add a diagram')), h('button', { class: 'linkbtn', type: 'button', onclick: () => dlg.close() }, 'Close')),
      h('div', { class: 'gfx-body' },
        h('div', { class: 'gfx-form' },
          h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, isChart ? 'Type' : 'Layout'), typeSel),
          h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, 'Title'), title),
          h('label', { class: 'fld' }, h('span', { class: 'fld-l' }, isChart ? 'Data' : 'Items'), data,
            h('span', { class: 'fld-h meta' }, isChart ? 'First row: a blank cell, then series names. Then one row per category: label, value(s). Separate with commas or tabs; you can paste straight from Excel. For a scatter chart, the first column holds the x values.'
              : 'One item per line. Indent with two spaces (or start with "-") to place an item under the one above, which builds a hierarchy.')),
          err),
        preview),
      h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end;margin-top:12px' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
        h('button', { class: 'btn', type: 'button', onclick: async () => { const sp = draw(); if (!sp) return; try { await onDone(sp); dlg.close(); } catch (e) { toast(e.message); } } }, spec ? 'Update figure' : 'Add to figures')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); draw();
  }

  // ---------- Editor ----------
  const txtArea = (val, rows, oninput) => { const t = h('textarea', { rows: rows || 4 }, val || ''); t.addEventListener('input', () => oninput(t.value)); return t; };

  const drawEditor = () => {
    const a = st.article; if (!a) { editorCard.hidden = true; return; }
    editorCard.hidden = false;
    const kids = [h('div', { class: 'rhead' }, h('h3', {}, 'Edit the extracted article'),
      h('span', { class: 'meta' }, `${articleWordCount(a)} words · ${a.kind === 'pdf' ? 'from PDF' : 'from Word'}${a.pages ? ' · ' + a.pages + ' pages' : ''}`))];
    kids.push(h('p', { class: 'meta' }, 'This is the text Evidara extracted from your file — edit anything that came through imperfectly. The original file stays attached and downloadable. References and appendices are kept as supplementary resources.'));

    // Abstract / summary
    kids.push(h('p', { class: 'meta gl-absnote' }, 'The abstract is edited under Details below (plain or structured). The reporting score uses the title, the abstract and the body text.'));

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
      const kindTag = f.chart ? 'Chart' : f.diagram ? 'Diagram' : '';
      return h('figure', { class: 'gl-fig' + (kindTag ? ' gfx' : '') }, kindTag ? h('span', { class: 'gl-fig-kind' }, kindTag) : null, h('img', { src: f.dataUrl || f.url, alt: f.caption || 'Figure', loading: 'lazy' }),
        h('div', { class: 'row', style: 'gap:6px;align-items:center' }, cap,
          kindTag ? h('button', { class: 'linkbtn', type: 'button', onclick: () => openGfx(f.chart ? 'chart' : 'diagram', f.chart || f.diagram, async spec => { await setGfx(f, f.chart ? 'chart' : 'diagram', spec); drawFigs(); markDirty(); }) }, 'Edit') : null,
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { a.figures.splice(i, 1); drawFigs(); markDirty(); } }, 'Remove')));
    }));
    drawFigs();
    const addGfx = kind => openGfx(kind, null, async spec => { const f = { id: uid(), caption: '' }; await setGfx(f, kind, spec); a.figures.push(f); drawFigs(); drawEditor(); markDirty(); });
    const figTools = [h('span', { class: 'fld-l' }, `Figures, charts & diagrams (${a.figures.length})`),
      h('div', { class: 'row gl-gfx-tools' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => addGfx('chart') }, '+ Chart or graph'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => addGfx('diagram') }, '+ Diagram (SmartArt style)'),
        h('span', { class: 'meta' }, 'Charts and SmartArt in a Word file are redrawn here automatically; edit their data any time.'))];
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
    st.score = sc({ title: st.title || titleInput.value, abstract: absText(), text, design: st.type });
    scoreChip.className = `chip ${st.score.tone || ''}`;
    scoreChip.textContent = `Reporting ${st.score.pct}% · ${st.score.band}`;
  };

  const report = h('div', { class: 'card', hidden: true });
  const buildPost = () => ({
    id: st.id, track: 'greylit', type: st.type, title: st.title.trim(), domain: st.domain,
    keywords: st.keywords, institution: st.institution.trim(), year: st.year.trim(), language: st.language.trim(),
    authors: st.authors.filter(a => a.name.trim()).map(a => ({ name: a.name.trim(), memberId: a.memberId.trim(), affiliation: a.affiliation.trim() })),
    abstract: { summary: absText(), parts: st.abs.mode === 'structured' ? st.abs.parts.filter(x => x.text.trim()).map(x => ({ label: x.label.trim() || 'Section', text: x.text.trim() })) : [] },
    attachments: st.attachments.filter(x => x.state === 'done').map(x => ({ url: x.url, label: x.label.trim() || x.name, name: x.name, size: x.size, mime: x.mime, note: x.note.trim() })),
    doc: st.doc ? { ...st.doc, link: st.link.trim() } : null,
    article: st.article ? {
      abstract: absText() || st.article.abstract, body: st.article.body.map(s => ({ heading: s.heading, text: s.text })),
      figures: st.article.figures.map(f => ({ url: f.url || '', caption: f.caption || '', data: f.chart ? { type: f.chart.type, title: f.chart.title, cats: f.chart.cats, series: f.chart.series } : undefined })),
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

  const linkInput = h('input', { type: 'text', placeholder: 'https://doi.org/… or a handle/URL (optional)', value: st.link || '' });
  linkInput.addEventListener('input', () => { st.link = linkInput.value; if (st.doc) st.doc.link = linkInput.value.trim(); });

  const submit = async () => {
    st.title = titleInput.value.trim();
    if (st.title.length < 10) { toast('Give a title of at least 10 characters'); return; }
    if (!st.doc?.url && st.file) { const isPdf = /\.pdf$/i.test(st.file.name) || st.file.type === 'application/pdf'; if (!(await uploadOriginal(st.file, isPdf))) { toast('The document has not uploaded yet: see the message under Upload'); docState.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; } }
    if (!st.doc?.url) { toast('Upload the document first'); return; }
    if (st.attachments.some(x => x.state === 'up')) { toast('Wait for the attachments to finish uploading'); return; }
    const badAtt = st.attachments.find(x => x.file && x.state !== 'done');
    if (badAtt) { toast(`Attachment “${badAtt.label || badAtt.name}” did not upload. Retry or remove it.`); return; }
    const noName = st.attachments.find(x => x.state === 'done' && !x.label.trim());
    if (noName) { toast('Give every supplementary attachment a name'); return; }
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
      try { await deleteDraft(st.id); } catch { /* not saved locally */ }
      dirty = false; clearTimeout(saveTimer); clearTimeout(syncTimer); lastRec = null; cloudDel(st.id);
      toast('Submitted for review. You will see it here once an admin approves it.');
      view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'card' },
        h('h2', {}, 'Thank you — your document is in review'),
        h('p', {}, 'An Evidara admin will review it for scope and a patient-identifier screen. If approved it is published with an Evidara grey-literature ID and appears in the grey-literature collection and the community feed.'),
        h('p', { class: 'meta' }, `Reference: ${r.id}`),
        h('div', { class: 'row' }, h('a', { class: 'btn', href: '#feed?tab=evgreylit' }, 'See the grey-literature collection'), h('a', { class: 'btn ghost', href: '#u/me' }, 'My submissions')))));
    } catch (e) { toast(e.message); submitBtn.disabled = false; submitBtn.textContent = 'Submit for review'; }
  };

  // ---------- Abstract (Details) ----------
  function absText() {
    const a = st.abs;
    if (a.mode === 'structured') return a.parts.filter(x => x.text.trim()).map(x => `${(x.label || 'Section').trim()}: ${x.text.trim()}`).join('\n\n');
    return a.text.trim();
  }
  const absWords = h('span', { class: 'meta gl-abswc' });
  const absBody = h('div', { class: 'gl-abs' });
  const absChanged = () => { if (st.article) st.article.abstract = absText(); const n = absText().split(/\s+/).filter(Boolean).length; absWords.textContent = `${n} word${n === 1 ? '' : 's'}${n > 400 ? ' · most abstracts are 150–350 words' : ''}`; rescore(); };
  const modeBtns = h('div', { class: 'gl-seg', role: 'group', 'aria-label': 'Abstract style' });
  function drawAbs() {
    const a = st.abs;
    modeBtns.replaceChildren(...[['plain', 'Plain'], ['structured', 'Structured']].map(([m, l]) => h('button', { type: 'button', class: a.mode === m ? 'on' : '', 'aria-pressed': String(a.mode === m), onclick: () => {
      if (a.mode === m) return;
      if (m === 'structured' && a.text.trim() && !a.parts.some(x => x.text.trim())) a.parts[0].text = a.text.trim();   // carry plain text into the first part
      if (m === 'plain' && !a.text.trim()) a.text = a.parts.filter(x => x.text.trim()).map(x => `${x.label}: ${x.text.trim()}`).join('\n\n');
      a.mode = m; drawAbs(); absChanged();
    } }, l)));
    if (a.mode === 'plain') {
      const t = h('textarea', { rows: 7, placeholder: 'A short summary of the document: why it was done, what was done, what was found and what it means.' }, a.text);
      t.addEventListener('input', () => { a.text = t.value; absChanged(); });
      absBody.replaceChildren(t);
    } else {
      absBody.replaceChildren(...a.parts.map((part, i) => {
        const lab = h('input', { type: 'text', class: 'gl-abs-lab', value: part.label, placeholder: 'Heading', 'aria-label': 'Abstract section heading' });
        lab.addEventListener('input', () => { part.label = lab.value; absChanged(); });
        const t = h('textarea', { rows: 3, placeholder: `${part.label || 'Section'} …` }, part.text);
        t.addEventListener('input', () => { part.text = t.value; absChanged(); });
        return h('div', { class: 'gl-abs-part' }, h('div', { class: 'row gl-abs-head' }, lab,
          i > 0 ? h('button', { class: 'linkbtn', type: 'button', title: 'Move up', onclick: () => { a.parts.splice(i - 1, 0, a.parts.splice(i, 1)[0]); drawAbs(); absChanged(); } }, '↑') : null,
          a.parts.length > 1 ? h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { a.parts.splice(i, 1); drawAbs(); absChanged(); } }, 'Remove') : null), t);
      }),
      h('div', { class: 'row gl-abs-add' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { a.parts.push({ label: '', text: '' }); drawAbs(); absBody.querySelector('.gl-abs-part:last-of-type .gl-abs-lab')?.focus(); } }, '+ Add section'),
        ...['Aim', 'Participants', 'Interventions', 'Outcomes', 'Limitations', 'Implications', 'Funding'].filter(x => !a.parts.some(p => p.label.toLowerCase() === x.toLowerCase())).slice(0, 5)
          .map(x => h('button', { class: 'chip gl-abs-sugg', type: 'button', onclick: () => { a.parts.push({ label: x, text: '' }); drawAbs(); } }, '+ ' + x))));
    }
  }
  drawAbs();

  // ---------- Supplementary attachments ----------
  const attList = h('div', { class: 'gl-att-list' });
  const startAtt = async att => {
    const ext = extOf(att.file.name);
    if (BLOCKED_EXT.includes(ext)) { att.state = 'error'; att.err = `.${ext} files (programs and scripts) cannot be attached.`; drawAtt(); return; }
    if (att.file.size > 25 * 1048576) { att.state = 'error'; att.err = 'This file is over 25 MB.'; drawAtt(); return; }
    if (!att.file.size) { att.state = 'error'; att.err = 'This file is empty.'; drawAtt(); return; }
    att.state = 'up'; att.pct = 0; att.err = ''; drawAtt();
    try {
      const r = await uploadSupp(att.file, p => { att.pct = Math.round(p * 100); const bar2 = attList.querySelector(`[data-att="${att.id}"] .prog i`); if (bar2) bar2.style.width = att.pct + '%'; });
      Object.assign(att, { state: 'done', url: r.url, name: r.name || att.file.name, size: r.size || att.file.size, mime: r.mime || att.file.type || '' }); markDirty();
    } catch (e) { att.state = 'error'; att.err = e.message + (e.status === 401 ? ' Sign in again, then retry.' : e.status === 428 ? ' Accept the terms, then retry.' : ''); }
    drawAtt();
  };
  const addFiles = files => {
    for (const f of files) {
      if (st.attachments.length >= 20) { toast('Up to 20 attachments'); break; }
      packFile(f);
      const att = { id: uid(), label: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim(), note: '', file: f, name: f.name, size: f.size, mime: f.type, state: 'idle' };
      st.attachments.push(att); startAtt(att);
    }
    drawAtt();
  };
  const attPick = h('input', { type: 'file', multiple: true, hidden: true });
  attPick.addEventListener('change', () => { addFiles([...attPick.files]); attPick.value = ''; });
  function drawAtt() {
    attList.replaceChildren(...st.attachments.map((att, i) => {
      const lab = h('input', { type: 'text', value: att.label, placeholder: 'Name of this attachment, e.g. Supplementary Table S1: baseline data', 'aria-label': 'Attachment name' });
      lab.addEventListener('input', () => { att.label = lab.value; });
      const note = h('input', { type: 'text', value: att.note, placeholder: 'Short description (optional)', 'aria-label': 'Attachment description' });
      note.addEventListener('input', () => { att.note = note.value; });
      const ext = extOf(att.name) || 'file';
      const status = att.state === 'done' ? h('span', { class: 'gl-att-ok' }, icon('check', 13), ' Uploaded')
        : att.state === 'up' ? h('div', { class: 'prog' }, h('i', { style: `width:${att.pct || 0}%` }))
        : att.state === 'error' ? h('span', { class: 'gl-att-err' }, att.err || 'Upload failed') : null;
      return h('div', { class: 'gl-att' + (att.state === 'error' ? ' bad' : ''), 'data-att': att.id },
        h('span', { class: 'gl-att-ext' }, ext.slice(0, 5).toUpperCase()),
        h('div', { class: 'gl-att-main' }, h('div', { class: 'gl-att-label' }, h('span', { class: 'fld-l' }, `Attachment ${i + 1}`), lab), note,
          h('div', { class: 'gl-att-meta meta' }, h('span', {}, `${att.name} · ${mb(att.size || 0)}`), status)),
        h('div', { class: 'gl-att-act' },
          att.state === 'error' && att.file && !BLOCKED_EXT.includes(extOf(att.file.name)) ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => startAtt(att) }, 'Retry') : null,
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { st.attachments.splice(i, 1); drawAtt(); } }, 'Remove')));
    }));
    if (!st.attachments.length) attList.append(h('div', { class: 'gl-att-empty meta' }, 'No attachments yet. Add datasets, questionnaires, spreadsheets, slides, audio, video, images, code or archives: any format except programs and scripts, up to 25 MB each.'));
  }
  const attDrop = h('div', { class: 'gl-att-drop', tabindex: '0', role: 'button', onclick: () => attPick.click(), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); attPick.click(); } } },
    icon('pdf', 20), h('b', {}, 'Add supplementary files'), h('span', { class: 'meta' }, 'Choose or drop one or more files'));
  attDrop.addEventListener('dragover', e => { e.preventDefault(); attDrop.classList.add('over'); });
  attDrop.addEventListener('dragleave', () => attDrop.classList.remove('over'));
  attDrop.addEventListener('drop', e => { e.preventDefault(); attDrop.classList.remove('over'); addFiles([...(e.dataTransfer?.files || [])]); });
  drawAtt();

  // ---------- Drafts: Save + autosave (this browser) ----------
  const draftNote = h('span', { class: 'gl-draft-note meta' }, restored ? `Draft restored · saved ${new Date(restored.savedAt).toLocaleString()}` : 'Not saved yet');
  const draftChip = h('span', { class: 'chip' });
  const syncNote = h('span', { class: 'gl-sync meta', title: 'Account copy: lets you continue this draft on another device. Local files stay on this device until uploaded.' });
  let syncTimer = 0, lastRec = null;
  const syncNow = async () => {
    if (!lastRec) return;
    syncNote.textContent = '☁ Syncing…'; syncNote.dataset.s = 'busy';
    const r = await cloudPush(lastRec);
    const t = { off: ['', 'off'], ok: ['☁ Synced to your account', 'ok'], stale: ['☁ A newer copy is in your account (reopen to load it)', 'partial'], big: ['☁ Too large to sync · saved on this device', 'partial'], err: ['☁ Not synced: ' + (r.msg || 'offline'), 'err'] }[r.state] || ['', 'off'];
    syncNote.textContent = t[0]; syncNote.dataset.s = t[1];
  };
  const syncSoon = () => { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 4000); };
  let dirty = false, saveTimer = 0, saving = false;
  const autoOn = () => store.get('glAutosave', true);
  const drawChip = () => { const c = draftChecklist(st); draftChip.className = 'chip ' + (c.complete ? 'ok' : 'warn'); draftChip.textContent = c.complete ? 'Complete · ready to submit' : `Incomplete · ${c.done}/${c.total}`; draftChip.title = c.complete ? '' : 'Still needed: ' + c.missing.join(', '); };
  async function saveDraft(manual = false) {
    if (saving) return; saving = true;
    st.title = titleInput.value; st.link = linkInput.value;
    const lost = [];
    const mainFile = await packFile(st.file); if (st.file && !mainFile) lost.push(st.file.name);
    const atts = await Promise.all(st.attachments.map(async x => { const f = x.file ? await packFile(x.file) : null; if (x.file && !f && x.state !== 'done') lost.push(x.name); return { ...x, file: f }; }));
    const snap = { ...st, score: null, file: mainFile, attachments: atts };
    const c = draftChecklist(st);
    try {
      const rec = { id: st.id, savedAt: new Date().toISOString(), title: st.title.trim() || st.file?.name || 'Untitled document', type: st.type, fileName: st.file?.name || st.doc?.name || '', complete: c.complete, pct: c.pct, missing: c.missing, st: snap };
      lastRec = rec; syncSoon();
      try { await putDraft(rec); }
      catch (e1) {
        // last resort: keep every field and leave the file bytes out, so the writing is never lost
        if (st.file) lost.push(st.file.name);
        await putDraft({ ...rec, st: { ...snap, file: null, attachments: atts.map(x => ({ ...x, file: null })) } });
      }
      dirty = false; draftNote.textContent = `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${autoOn() ? ' · autosave on' : ''}${lost.length ? ` · ${lost.length === 1 ? 'one file' : lost.length + ' files'} could not be read and ${lost.length === 1 ? 'was' : 'were'} not kept in the draft (close it in Word, then choose it again)${st.doc?.url ? '; your uploaded document is safe' : ''}` : ''}`;
      if (manual) toast('Draft saved in this browser. Find it under Publish with us → Your documents.');
      if (!location.hash.includes(st.id)) history.replaceState(null, '', '#greylit/' + st.id);
    } catch (e) { draftNote.textContent = 'Not saved: ' + e.message; if (manual) toast('Could not save the draft: ' + e.message); }
    finally { saving = false; drawChip(); }
  }
  function markDirty() { dirty = true; drawChip(); draftNote.textContent = autoOn() ? 'Unsaved changes · saving…' : 'Unsaved changes'; clearTimeout(saveTimer); if (autoOn()) saveTimer = setTimeout(() => { if (dirty && view.contains(draftBar)) saveDraft(); }, 2500); }
  const autoBox = h('input', { type: 'checkbox', checked: autoOn() });
  autoBox.addEventListener('change', () => { store.set('glAutosave', autoBox.checked); if (autoBox.checked && dirty) markDirty(); else draftNote.textContent = autoBox.checked ? draftNote.textContent : 'Autosave off'; });
  const draftBar = h('div', { class: 'gl-draftbar' },
    h('button', { class: 'btn small', type: 'button', onclick: () => saveDraft(true) }, icon('check', 14), ' Save draft'),
    h('label', { class: 'gl-auto' }, autoBox, h('span', {}, 'Autosave')), draftChip, draftNote, syncNote,
    h('a', { class: 'linkbtn', href: '#publish-with-us' }, 'Your documents'));
  const leaveSave = () => { if (dirty && view.contains(draftBar)) saveDraft(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) leaveSave(); });
  addEventListener('hashchange', leaveSave, { once: true });

  const titleInput = input('title', { placeholder: 'Document title (at least 10 characters)' });
  titleInput.addEventListener('input', () => rescore());
  const instInput = input('institution', { placeholder: 'University, hospital, society, agency or NGO' });
  const yearInput = input('year', { placeholder: 'Year', style: 'max-width:120px' });
  const langInput = input('language', { placeholder: 'Language', style: 'max-width:200px' });
  const checkBtn = h('button', { class: 'btn ghost', type: 'button', onclick: runCheck }, 'Check & score');
  const submitBtn = h('button', { class: 'btn', type: 'button', onclick: submit }, 'Submit for review');

  // Declarations
  const chk = (key, labelText) => { const c = h('input', { type: 'checkbox', checked: !!st.decl[key] }); c.addEventListener('change', () => { st.decl[key] = c.checked; }); return h('label', { class: 'chkline' }, c, h('span', {}, labelText)); };

  view.replaceChildren(h('section', { class: 'section greylit-form' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;flex-wrap:wrap' },
      h('div', {}, h('div', { class: 'kicker' }, 'CONTRIBUTE GREY LITERATURE'), h('h1', {}, 'Share a document with Evidara')),
      h('a', { class: 'btn ghost small', href: '#publish-with-us' }, 'What is grey literature?')),
    h('p', { class: 'sub' }, 'Reports, theses, working papers, guidelines, preprints, conference material, white papers and policy briefs. Not peer reviewed — labelled as such throughout — and screened for patient identifiers before an admin reviews it.'),
    draftBar,
    h('div', { class: 'card' }, h('h3', {}, 'Upload the document'),
      h('p', { class: 'meta' }, 'PDF or Word (.docx), up to 25 MB. We extract the text, tables and figures into an editable article you can tidy up here. The original file stays attached.'),
      fileInput, bar, docState, exState),
    editorCard,
    h('div', { class: 'card' }, h('h3', {}, 'Details'),
      field('Title', titleInput),
      h('div', { class: 'grid2' }, field('Type', typeSel), field('Field', domSel)),
      h('div', { class: 'grid2' }, field('Producing body / institution', instInput), field('Year', yearInput)),
      h('div', { class: 'fld gl-absfld' }, h('div', { class: 'row gl-abs-top' }, h('span', { class: 'fld-l' }, 'Abstract'), modeBtns, absWords), absBody,
        h('span', { class: 'fld-h meta' }, 'Plain: one paragraph. Structured: labelled parts (Background, Objective, Methods, Results, Conclusion). Add, rename or remove parts as you like.')),
      field('Keywords (comma-separated)', kwInput),
      h('div', { class: 'grid2' }, field('Licence', licSel), field('Language', langInput)),
      field('External link / DOI (optional)', linkInput)),
    h('div', { class: 'card' }, h('h3', {}, 'Authors'), authWrap, addAuthor),
    h('div', { class: 'card gl-attcard' }, h('div', { class: 'rhead' }, h('h3', {}, 'Supplementary attachments'), h('span', { class: 'meta' }, 'Optional · up to 20')),
      h('p', { class: 'meta' }, 'Name each file so readers know what it is. Readers download them from your published page.'), attList, attDrop, attPick),
    h('div', { class: 'card' }, h('h3', {}, 'Declarations'),
      chk('noPatient', 'This document contains no patient-identifiable information.'),
      chk('rights', 'I have the right to share this document under the licence I selected.'),
      chk('notPeer', 'I understand grey literature on Evidara is not peer reviewed and is labelled as such.')),
    reviewCard,
    report,
    h('div', { class: 'row', style: 'gap:10px;margin-top:12px;align-items:center;flex-wrap:wrap' }, checkBtn, reviewBtn, submitBtn, scoreChip)));
  // Any typing or choice in the form counts as a change for autosave.
  const formEl = view.querySelector('.greylit-form');
  formEl.addEventListener('input', e => { if (!e.target.closest('.gl-draftbar, dialog')) markDirty(); });
  formEl.addEventListener('change', e => { if (!e.target.closest('.gl-draftbar, dialog') && e.target.type !== 'file') markDirty(); });
  // Restored draft: show its uploaded document, extracted article and attachments again.
  if (restored?.st) {
    if (st.doc?.url) docState.replaceChildren(icon('check', 14), ` ${st.doc.name} · ${(st.doc.size / 1048576).toFixed(1)} MB uploaded`);
    else if (st.file) docState.replaceChildren(h('div', { class: 'gl-upfail' }, h('div', {}, h('b', {}, `${st.file.name} is saved in this draft but not uploaded yet.`)),
      h('div', { class: 'row', style: 'gap:8px;margin-top:8px' }, h('button', { class: 'btn small', type: 'button', onclick: () => uploadOriginal(st.file, /\.pdf$/i.test(st.file.name)).then(ok => ok && markDirty()) }, 'Upload it now'))));
    if (st.article) { exState.replaceChildren(icon('check', 14), ' Extracted article restored from your draft.'); drawEditor(); }
    drawAtt(); rescore();
  }
  drawChip();
}
