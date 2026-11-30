// Evidara Notebook: add sources (PDF, Word, web pages, papers, pasted text, related studies), read them paragraph by
// paragraph with plain-words explanations, chat with clickable citations, explore their words, and make an audio
// overview (two hosts, up to ~30 minutes, joinable), a video overview, a mind map, reports, flashcards and a quiz.
// Files are read in your browser. AI steps send only the passages needed, and every AI sentence is checked against
// the passage it cites before it is shown or spoken.
import { h, toast, store, uid, download, copyText } from './util.js';
import { icon } from './icons.js';
import { idb } from './idb.js';
import * as S from './nbsrc.js';
import * as AI from './nbai.js';
import * as St from './nbstudio.js';
import * as Classic from './nbclassic.js';
import * as Voice from './voice.js';
import * as Audio from './audio.js';
import { termsIn } from './deepread.js';
import { notebookLmCard } from './notebooklm.js';

const K = { books: 'nb:books', idx: b => `nb:b:${b}:index`, out: b => `nb:b:${b}:out`, doc: id => 'nb:doc:' + id, exp: id => 'nb:exp:' + id };

export function mountNotebook(root) {
  let books = [], bookId = null, docs = [], outs = { chat: [], notes: [], items: [], guides: {} };
  let midTab = store.get('nbMid', 'chat'), readerDoc = null, mobile = store.get('nbPane', 'mid');
  const busyMsg = h('div', { class: 'nbbusy', 'aria-live': 'polite' });

  // ---------- storage ----------
  async function loadBooks() {
    books = (await idb.get(K.books)) || [];
    if (!books.length) {
      const old = (await idb.get('nb:index')) || []; // the earlier single notebook
      books = [{ id: uid(), name: 'My notebook', at: Date.now() }];
      await idb.set(K.books, books); await idb.set(K.idx(books[0].id), old);
    }
    bookId = books.find(b => b.id === store.get('nbBook', ''))?.id || books[0].id;
    await openBook(bookId);
  }
  async function openBook(id) {
    bookId = id; store.set('nbBook', id);
    const ids = (await idb.get(K.idx(id))) || [];
    docs = (await Promise.all(ids.map(x => idb.get(K.doc(x))))).filter(Boolean).map(S.upgrade);
    outs = Object.assign({ chat: [], notes: [], items: [], guides: {} }, (await idb.get(K.out(id))) || {});
    readerDoc = docs[0]?.id || null;
    drawAll();
  }
  const persist = async () => { await idb.set(K.idx(bookId), docs.map(d => d.id)); for (const d of docs) await idb.set(K.doc(d.id), d); };
  const saveOuts = () => idb.set(K.out(bookId), outs);
  const book = () => books.find(b => b.id === bookId) || { name: 'Notebook' };

  // ---------- context shared with the Studio ----------
  const included = () => docs.filter(d => d.on !== false);
  const ctx = {
    docs: () => docs, included, bookId: () => bookId, persist,
    title: () => { const inc = included(); const main = inc.filter(d => !d.meta?.relation); const d = main[0] || inc[0]; return !d ? book().name : main.length > 1 ? `${d.title} and ${main.length - 1} more source${main.length > 2 ? 's' : ''}` : d.title; },
    addDocs: async list => { for (const d of list) { const hits = S.screen(d); if (hits.length) { toast(`${d.title.slice(0, 40)}: looks like patient information (${hits.join(', ')}); not added`); continue; } docs.push(d); } await persist(); drawSources(); },
    save: (kind, item) => { outs.items.unshift({ ...item, kind }); outs.items = outs.items.slice(0, 60); saveOuts(); drawStudio(); },
    openRef: ref => { if (!ref) return; if (ref.s < 0) { toast('That comes from the reliability card of the source.'); return; } readerDoc = ref.doc; setMid('read'); requestAnimationFrame(() => readerGoto(ref.s, ref.p)); },
    show: (title, node) => showOutput(title, node),
  };

  // ---------- layout ----------
  const head = h('div', { class: 'nbtop' });
  const colSrc = h('section', { class: 'nbcol nbsrccol', 'aria-label': 'Sources' });
  const colMid = h('section', { class: 'nbcol nbmidcol', 'aria-label': 'Chat and reader' });
  const colStu = h('section', { class: 'nbcol nbstucol', 'aria-label': 'Studio' });
  const panes = h('div', { class: 'seg nbpanes' }, ...[['src', 'Sources'], ['mid', 'Chat & read'], ['stu', 'Studio']].map(([k, l]) => h('button', { type: 'button', 'data-k': k, onclick: () => { mobile = k; store.set('nbPane', k); app.dataset.pane = k; panes.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); } }, l)));
  const app = h('div', { class: 'nbapp', 'data-pane': mobile }, head, panes, h('div', { class: 'nbcols' }, colSrc, colMid, colStu));
  panes.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === mobile));
  root.append(app, notebookLmCard(() => included().map(d => ({ ...d, sections: d.sections.map(s => ({ title: s.title, text: s.paras.join('\n\n') })) }))));

  function drawAll() { drawHead(); drawSources(); drawMid(); drawStudio(); }

  function drawHead() {
    const sel = h('select', { 'aria-label': 'Notebook', onchange: e => openBook(e.target.value) }, ...books.map(b => h('option', { value: b.id, selected: b.id === bookId }, b.name)));
    const signed = (() => { try { return !!store.get('session', null)?.token; } catch { return false; } })();
    head.replaceChildren(
      h('div', { class: 'nbtitle' }, h('span', { class: 'chip ok' }, 'Notebook'), sel,
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { const n = prompt('Rename notebook', book().name); if (!n) return; book().name = n.slice(0, 80); await idb.set(K.books, books); drawHead(); } }, 'Rename'),
        h('button', { class: 'linkbtn', type: 'button', onclick: async () => { const n = prompt('Name of the new notebook', 'New notebook'); if (!n) return; const b = { id: uid(), name: n.slice(0, 80), at: Date.now() }; books.push(b); await idb.set(K.books, books); await idb.set(K.idx(b.id), []); openBook(b.id); } }, '+ New notebook'),
        books.length > 1 ? h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm(`Delete the notebook "${book().name}" with its sources, chat and outputs? This cannot be undone.`)) return; for (const d of docs) { await idb.del(K.doc(d.id)); await idb.del(K.exp(d.id)); } await idb.del(K.idx(bookId)); await idb.del(K.out(bookId)); books = books.filter(b => b.id !== bookId); await idb.set(K.books, books); openBook(books[0].id); } }, 'Delete') : null),
      h('div', { class: 'meta' }, 'Files are read in your browser. AI steps send only the passages they need, and every AI sentence is checked against the passage it cites.', signed ? '' : ' Sign in to use the AI features (free daily allowance); the reader, words, concept map and quoted audio work without signing in.'),
      busyMsg);
  }

  // ---------- sources ----------
  const fileIn = h('input', { type: 'file', multiple: true, accept: '.pdf,.docx,.txt,.md,.markdown,.html,.htm,.csv,application/pdf,text/plain,text/markdown,text/html', hidden: true });
  fileIn.addEventListener('change', () => { addFiles([...fileIn.files]); fileIn.value = ''; });
  const busy = (t) => { busyMsg.replaceChildren(...(t ? [h('span', { class: 'spinner' }), ' ', t] : [])); };
  async function addResult(r, extra = {}) {
    if (!r.sections.length) throw new Error('no readable text (a scanned PDF needs OCR, which is not built in)');
    const d = S.makeDoc(r, extra);
    const hits = S.screen(d); if (hits.length) throw new Error(`it seems to contain patient information (${hits.join(', ')}). Remove it and try again`);
    docs.push(d); readerDoc = readerDoc || d.id; await persist(); drawSources(); drawMid(); drawStudio();
    toast(`Added: ${d.title.slice(0, 60)} · ${S.docWords(d).toLocaleString()} words, ${d.sections.reduce((n, s) => n + s.paras.length, 0)} paragraphs`);
    return d;
  }
  async function addFiles(files) {
    for (const f of files) {
      if (f.size > 60 * 1048576) { toast(`${f.name} is over 60 MB`); continue; }
      try { busy(`Reading ${f.name}…`); await addResult(await S.readFile(f, (i, cap, total) => busy(`Reading ${f.name}… page ${i} of ${total > cap ? cap + ' (of ' + total + ')' : total}`)), { name: f.name }); }
      catch (e) { toast(`${f.name}: ${e.message}`); }
    }
    busy('');
  }
  async function addUrl(v) { try { busy('Reading the web page…'); await addResult(await S.readUrl(v), {}); } catch (e) { toast(`Could not read that page: ${e.message}`); } busy(''); }
  async function addPaper(v) { try { busy('Fetching the paper (full text when it is open access)…'); await addResult(await S.readPaper(v), {}); } catch (e) { toast(`Could not add: ${e.message}`); } busy(''); }
  async function addPaste(t, title) { if (t.trim().length < 80) { toast('Paste at least a paragraph'); return false; } try { await addResult({ kind: 'Text', ...S.readPlain(t), title: title || '' }, { name: title || 'Pasted text' }); return true; } catch (e) { toast(e.message); return false; } }

  let addOpen = !docs.length, addMode = 'file';
  function addPanel() {
    const modes = [['file', 'Files'], ['url', 'Website'], ['paper', 'Paper'], ['paste', 'Paste'], ['discover', 'Discover']];
    const seg = h('div', { class: 'seg small nbaddseg' }, ...modes.map(([k, l]) => h('button', { type: 'button', class: k === addMode ? 'on' : '', onclick: () => { addMode = k; drawSources(); } }, l)));
    let body;
    if (addMode === 'file') body = h('div', { class: 'dropzone', tabindex: 0, role: 'button', 'aria-label': 'Add files', onclick: () => fileIn.click(),
      onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } },
      ondragover: e => { e.preventDefault(); e.currentTarget.classList.add('over'); }, ondragleave: e => e.currentTarget.classList.remove('over'),
      ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('over'); addFiles([...e.dataTransfer.files]); } },
      icon('pdf', 28), h('b', {}, 'Drop PDF, Word, HTML, Markdown or text files'), h('span', { class: 'meta' }, 'Up to 60 MB and 400 pages each, read in full, paragraph by paragraph. Read in your browser.'));
    else if (addMode === 'url') { const i = h('input', { type: 'url', placeholder: 'https://… a web page, article or PDF link', 'aria-label': 'Web address' }); body = h('div', {}, h('div', { class: 'row' }, i, h('button', { class: 'btn small', type: 'button', onclick: () => i.value.trim() && addUrl(i.value.trim()) }, 'Add')), h('p', { class: 'meta' }, 'The Evidara server fetches the page for you (sign-in needed) and Evidara keeps its main text: headings, paragraphs, lists and tables. Some sites block automated reading; save those as PDF and add the file.')); }
    else if (addMode === 'paper') { const i = h('input', { type: 'text', placeholder: 'PMCID, PMID or DOI, e.g. PMC13789448 or 10.1038/…', 'aria-label': 'Paper ID' }); body = h('div', {}, h('div', { class: 'row' }, i, h('button', { class: 'btn small', type: 'button', onclick: () => i.value.trim() && addPaper(i.value.trim()) }, 'Add')), h('p', { class: 'meta' }, 'Open-access papers come in full (every section, table, figure and declaration) from Europe PMC; otherwise the abstract, plus the legal open-access copy when one exists.')); }
    else if (addMode === 'paste') { const t = h('input', { type: 'text', placeholder: 'Title (optional)', 'aria-label': 'Title' }); const ta = h('textarea', { rows: 6, placeholder: 'Paste notes, a protocol, an abstract, a transcript…', 'aria-label': 'Pasted text' }); body = h('div', {}, t, ta, h('button', { class: 'btn small', type: 'button', onclick: async () => { if (await addPaste(ta.value, t.value.trim())) { ta.value = ''; t.value = ''; } } }, 'Add text')); }
    else body = discoverPanel();
    return h('div', { class: 'nbadd' }, seg, body, fileIn);
  }
  function discoverPanel() {
    const papers = docs.filter(d => !d.meta?.relation && (d.meta?.doi || d.meta?.oa || /paper|preprint/i.test(d.kind)));
    const res = h('div', { class: 'nbdisc' });
    const q = h('input', { type: 'search', placeholder: 'Or search a topic for studies with abstracts', 'aria-label': 'Topic' });
    const show = list => {
      const picked = new Set(list.map((_, i) => i));
      res.replaceChildren(...(list.length ? [
        ...list.map((x, i) => h('label', { class: 'nbdiscrow' }, h('input', { type: 'checkbox', checked: true, onchange: e => e.target.checked ? picked.add(i) : picked.delete(i) }),
          h('div', {}, h('b', {}, x.title), h('div', { class: 'meta' }, [x.rel, x.journal, x.year, `${(x.citedBy || 0).toLocaleString()} citations`, x.retracted ? 'RETRACTED' : ''].filter(Boolean).join(' · ')), h('div', { class: 'meta clamp2' }, x.abstract.slice(0, 260) + '…')))),
        h('button', { class: 'btn small', type: 'button', onclick: async () => { const ds = list.filter((_, i) => picked.has(i)).map(S.relatedDoc); await ctx.addDocs(ds); toast(`Added ${ds.length} stud${ds.length === 1 ? 'y' : 'ies'}`); res.replaceChildren(); drawMid(); drawStudio(); } }, 'Add selected as sources')]
        : [h('div', { class: 'empty' }, 'Nothing with an abstract was found.')]));
    };
    const run = async fn => { res.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Searching OpenAlex…')); try { show(await fn()); } catch (e) { res.replaceChildren(h('div', { class: 'empty' }, e.message)); } };
    return h('div', {},
      h('p', { class: 'meta' }, 'Studies connected to your paper: what it cites, what cites it, and close matches (OpenAlex). Each comes in with its abstract; the audio overview compares them with your paper and keeps a "supports / contradicts" label only when its quotation is found word for word in that study.'),
      papers.length ? h('div', { class: 'chips' }, ...papers.map(d => h('button', { type: 'button', class: 'chip pick', onclick: () => run(() => S.discoverRelated(d, { max: 12 })) }, `Related to: ${d.title.slice(0, 50)}`))) : h('p', { class: 'meta' }, 'Add a paper first, or search a topic.'),
      h('div', { class: 'row' }, q, h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { if (!q.value.trim()) return; const { oaSearch } = await import('./api.js'); run(async () => (await oaSearch(q.value.trim(), 12)).map(x => ({ ...x, rel: 'Topic search' }))); } }, 'Search')), res);
  }
  const openInfo = new Map();
  function drawSources() {
    const total = included().reduce((n, d) => n + S.docWords(d), 0);
    const allOn = docs.length && docs.every(d => d.on !== false);
    colSrc.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Sources'), h('button', { class: 'btn small', type: 'button', onclick: () => { addOpen = !addOpen; drawSources(); } }, addOpen ? 'Close' : '+ Add')),
      addOpen ? addPanel() : null,
      docs.length ? h('label', { class: 'nbselall meta' }, h('input', { type: 'checkbox', checked: allOn, onchange: async e => { docs.forEach(d => { d.on = e.target.checked; }); await persist(); drawSources(); drawStudio(); } }), ` Use all sources · ${included().length} of ${docs.length} selected · ${total.toLocaleString()} words`) : h('div', { class: 'empty' }, 'Add PDFs, Word files, web pages, papers or text. Everything you make here comes only from these sources.'),
      ...docs.map(d => {
        const info = openInfo.get(d.id);
        const rel = d.meta?.relation;
        return h('div', { class: 'nbsrc' + (d.on === false ? ' off' : '') + (d.meta?.retracted ? ' retracted' : '') },
          h('div', { class: 'nbsrcrow' },
            h('input', { type: 'checkbox', checked: d.on !== false, 'aria-label': 'Use this source', onchange: async e => { d.on = e.target.checked; await persist(); drawSources(); drawStudio(); } }),
            h('div', { class: 'nbsrcmain' },
              h('button', { type: 'button', class: 'nbsrctitle', onclick: () => { readerDoc = d.id; setMid('read'); } }, d.title),
              h('div', { class: 'meta' }, h('span', { class: 'chip sm' }, d.kind), ' ', [rel, d.meta?.stance ? (d.meta.stance.ok ? d.meta.stance.stance : 'comparison not verified') : '', d.meta?.retracted ? 'RETRACTED' : '', `${S.docWords(d).toLocaleString()} words`, `${d.sections.reduce((n, s) => n + s.paras.length, 0)} paragraphs`].filter(Boolean).join(' · '))),
            h('div', { class: 'nbsrcbtns' },
              h('button', { class: 'linkbtn', type: 'button', onclick: () => { openInfo.set(d.id, info === 'guide' ? null : 'guide'); drawSources(); } }, 'Guide'),
              h('button', { class: 'linkbtn', type: 'button', onclick: () => { openInfo.set(d.id, info === 'rel' ? null : 'rel'); drawSources(); } }, 'Reliability'),
              h('button', { class: 'linkbtn danger', type: 'button', 'aria-label': 'Remove source', onclick: async () => { if (!confirm(`Remove "${d.title.slice(0, 60)}" from this notebook?`)) return; docs = docs.filter(x => x !== d); await idb.del(K.doc(d.id)); await idb.del(K.exp(d.id)); delete outs.guides[d.id]; await persist(); saveOuts(); drawAll(); } }, '✕'))),
          info === 'rel' ? reliabilityCard(d) : info === 'guide' ? guideCard(d) : null);
      }));
  }
  function reliabilityCard(d) {
    const rows = S.reliability(d);
    return h('div', { class: 'nbrel' }, h('b', {}, 'Reliability: the facts'),
      h('p', { class: 'meta' }, 'Taken from the record and the text, each with where it came from. Evidara does not invent an overall score: weigh these yourself.'),
      h('table', { class: 'nbreltab' }, ...rows.map(r => h('tr', { class: r.tone }, h('th', {}, r.label), h('td', {}, r.value, h('div', { class: 'meta' }, r.how))))),
      d.meta?.stance ? h('div', { class: 'nbstance' }, h('b', {}, `Compared with your main source: ${d.meta.stance.ok ? d.meta.stance.stance : 'not verified'}`),
        d.meta.stance.ok ? h('blockquote', {}, `"${d.meta.stance.quote}"`) : h('p', { class: 'meta' }, 'The AI\'s supporting quotation was not found word for word in this study\'s abstract, so its label was not kept.'),
        h('p', { class: 'meta' }, d.meta.stance.why || '')) : null,
      d.meta?.doi ? h('a', { class: 'linkbtn', href: 'https://doi.org/' + d.meta.doi, target: '_blank', rel: 'noopener' }, 'Open the publisher page ↗') : d.url ? h('a', { class: 'linkbtn', href: d.url, target: '_blank', rel: 'noopener' }, 'Open the web page ↗') : null);
  }
  function guideCard(d) {
    const g = outs.guides[d.id]; const box = h('div', { class: 'nbguide' });
    const sections = h('div', { class: 'meta' }, `Sections: ${d.sections.map(s => s.title).slice(0, 14).join(' · ')}${d.sections.length > 14 ? ' …' : ''}`);
    const terms = h('div', { class: 'chips' }, ...Classic.topConcepts(d.sections.map(s => s.paras.join(' ')).join(' '), 8).map(t => h('span', { class: 'chip sm' }, t)));
    if (g) {
      const map = new Map(g.refs.map(r => [r.id, r]));
      const sum = AI.renderCited(g.summary, map, ctx.openRef);
      box.append(h('b', {}, 'Source guide'), sum, AI.checkBadge(sum.stats), h('div', { class: 'chips' }, ...g.topics.map(t => h('button', { type: 'button', class: 'chip pick', onclick: () => chatAsk(`Tell me about "${t}" in ${d.title.slice(0, 60)}`) }, t))),
        h('div', { class: 'nbqs' }, ...g.questions.map(q => h('button', { type: 'button', class: 'linkbtn', onclick: () => chatAsk(q) }, '→ ' + q))), h('div', { class: 'meta' }, `Written by ${g.model || 'Evidara AI'}`));
    } else {
      const b = h('button', { class: 'btn small', type: 'button', onclick: async () => {
        b.disabled = true; b.replaceChildren(h('span', { class: 'spinner' }), ' Reading the source…');
        try {
          const P = AI.passagesOf([d]); const { sent, map } = AI.pack(St.overview(P, 26000), 26000);
          const res = await AI.ask('guide', { passages: sent });
          const pg = AI.parseGuide(res.text);
          outs.guides[d.id] = { summary: pg.summary || res.text, topics: pg.topics, questions: pg.questions, model: res.model, refs: [...map].map(([id, p]) => ({ id, doc: p.doc, s: p.s, p: p.p, src: p.src, text: p.text })) };
          saveOuts(); drawSources();
        } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Write the source guide'; }
      } }, 'Write the source guide (AI)');
      box.append(h('b', {}, 'Source guide'), h('p', { class: 'meta' }, 'A short cited summary, the key topics and questions to ask.'), b);
    }
    box.append(h('div', { class: 'nbguidefacts' }, h('b', {}, 'Key terms (no AI)'), terms, sections));
    return box;
  }

  // ---------- middle column: chat, reader, words, notes, studio output ----------
  let outputView = null;
  function setMid(t) { midTab = t; store.set('nbMid', t); outputView = null; drawMid(); if (window.innerWidth < 1100) { mobile = 'mid'; app.dataset.pane = 'mid'; panes.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === 'mid')); } }
  function showOutput(title, node) { outputView = { title, node }; drawMid(); if (window.innerWidth < 1100) { mobile = 'mid'; app.dataset.pane = 'mid'; panes.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === 'mid')); } colMid.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  function drawMid() {
    const tabs = h('div', { class: 'tabs nbtabs' }, ...[['chat', 'Chat'], ['read', 'Read'], ['words', 'Words'], ['notes', `Notes${outs.notes.length ? ' · ' + outs.notes.length : ''}`]].map(([k, l]) => h('button', { type: 'button', class: 'tab' + (k === midTab && !outputView ? ' on' : ''), onclick: () => setMid(k) }, l)));
    let body;
    if (outputView) body = h('div', { class: 'nbout' }, h('div', { class: 'rhead' }, h('button', { class: 'linkbtn', type: 'button', onclick: () => { outputView = null; drawMid(); } }, '← Back'), h('h3', {}, outputView.title)), outputView.node);
    else if (!docs.length) body = h('div', { class: 'empty' }, 'Add a source to start.');
    else body = midTab === 'read' ? readerView() : midTab === 'words' ? wordsView() : midTab === 'notes' ? notesView() : chatView();
    colMid.replaceChildren(tabs, body);
  }

  // Chat
  let chatBusy = false; let chatLog = null; let chatInput = null;
  function chatAsk(q) { setMid('chat'); requestAnimationFrame(() => { if (chatInput) { chatInput.value = q; sendChat(); } }); }
  async function sendChat() {
    const q = chatInput.value.trim(); if (!q || chatBusy) return;
    chatBusy = true; chatInput.value = '';
    outs.chat.push({ role: 'user', content: q }); drawChatLog(); chatLog.append(h('div', { class: 'bubble ai' }, h('span', { class: 'spinner' }), ' Reading your sources…'));
    try {
      const P = AI.passagesOf(included());
      const last = outs.chat.filter(m => m.role === 'user').slice(-2).map(m => m.content).join(' ');
      let picked = AI.rank(P, last, 22); if (picked.length < 6) picked = [...picked, ...St.overview(P, 12000).filter(p => !picked.includes(p))];
      const { sent, map } = AI.pack(picked, 30000);
      const history = outs.chat.slice(0, -1).slice(-6).map(m => ({ role: m.role, content: m.content }));
      const res = await AI.ask('chat', { passages: sent, question: q, history });
      const sp = AI.splitFollow(res.text);
      outs.chat.push({ role: 'assistant', content: sp.body, follow: sp.follow, model: res.model, refs: [...map].map(([id, p]) => ({ id, doc: p.doc, s: p.s, p: p.p, src: p.src, text: p.text })) });
    } catch (e) { outs.chat.push({ role: 'assistant', content: e.message, error: true }); }
    outs.chat = outs.chat.slice(-60); saveOuts(); chatBusy = false; drawChatLog();
  }
  function drawChatLog() {
    if (!chatLog) return;
    chatLog.replaceChildren(...outs.chat.map((m, i) => {
      if (m.role === 'user') return h('div', { class: 'bubble me' }, m.content);
      if (m.error) return h('div', { class: 'bubble ai err' }, m.content);
      const map = new Map((m.refs || []).map(r => [r.id, r]));
      const body = AI.renderCited(m.content, map, ctx.openRef);
      return h('div', { class: 'bubble ai' }, body, AI.checkBadge(body.stats),
        h('div', { class: 'row nbmsgbtns' }, h('span', { class: 'meta' }, m.model || ''),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => { outs.notes.unshift({ id: uid(), at: Date.now(), title: outs.chat[i - 1]?.content.slice(0, 80) || 'Chat answer', text: m.content, refs: m.refs, from: 'chat' }); saveOuts(); toast('Saved to notes'); drawMid(); } }, 'Save to note'),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => Voice.say(m.content) }, '▶ Listen'),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => copyText(m.content) }, 'Copy')),
        i === outs.chat.length - 1 && m.follow?.length ? h('div', { class: 'chips followups' }, ...m.follow.map(f => h('button', { type: 'button', class: 'chip pick', onclick: () => chatAsk(f) }, f))) : null);
    }));
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  function chatView() {
    chatLog = h('div', { class: 'talklog nbchat', 'aria-live': 'polite' });
    chatInput = h('textarea', { rows: 2, maxlength: 1200, placeholder: 'Ask your sources anything: methods, numbers, how two studies compare, what a paragraph means…' });
    chatInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } });
    const qs = [...new Set(Object.values(outs.guides).flatMap(g => g.questions || []))].slice(0, 4);
    const starters = qs.length ? qs : ['Summarise the main findings with their numbers', 'What are the limitations, and how much do they matter?', 'Explain the methods in plain words', 'Where do these sources agree and disagree?'];
    drawChatLog();
    return h('div', { class: 'nbchatwrap' },
      outs.chat.length ? null : h('div', { class: 'nbwelcome' }, h('b', {}, `Chat with ${included().length} source${included().length === 1 ? '' : 's'}`), h('p', { class: 'meta' }, 'Answers come only from your sources. Each numbered chip opens the paragraph it came from; a ⚠ marks a number that was not found in the cited paragraph.')),
      chatLog,
      h('div', { class: 'chips' }, ...starters.map(s => h('button', { type: 'button', class: 'chip pick', onclick: () => chatAsk(s) }, s))),
      h('div', { class: 'talkin' }, chatInput, h('button', { class: 'btn', type: 'button', onclick: sendChat }, 'Send')),
      outs.chat.length ? h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (!confirm('Clear this chat?')) return; outs.chat = []; saveOuts(); drawMid(); } }, 'Clear chat') : null);
  }

  // Reader: paragraph by paragraph, with explanations
  let readerGoto = () => {};
  function readerView() {
    const d = docs.find(x => x.id === readerDoc) || docs[0]; readerDoc = d.id;
    const sel = h('select', { 'aria-label': 'Source', onchange: e => { readerDoc = e.target.value; drawMid(); } }, ...docs.map(x => h('option', { value: x.id, selected: x.id === d.id }, x.title.slice(0, 90))));
    const find = h('input', { type: 'search', placeholder: 'Find in this source', 'aria-label': 'Find in this source' });
    const level = h('select', { 'aria-label': 'Explanation level' }, ...[['easy', 'Easy'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']].map(([k, l]) => h('option', { value: k, selected: k === store.get('nbLevel', 'intermediate') }, l)));
    level.onchange = () => store.set('nbLevel', level.value);
    const toc = h('nav', { class: 'nbtoc' }, ...d.sections.map((s, si) => h('button', { type: 'button', class: 'linkbtn', onclick: () => readerGoto(si, 0) }, `${s.title} · ${s.paras.length}`)));
    const body = h('div', { class: 'nbread' });
    let exp = {}; let stop = false; let speakStop = null;
    const progress = h('span', { class: 'meta' });
    const paraEls = [];
    idb.get(K.exp(d.id)).then(e => { exp = e || {}; paint(); });
    const expEl = (si, pi) => {
      const e = exp[`${si}.${pi}`]; if (!e) return null;
      const c = AI.check(e.t, new Map([['P1', { text: d.sections[si].paras[pi] }]]));
      return h('div', { class: 'nbexp' + (c.badNums.length ? ' warn' : '') }, h('span', { class: 'chip sm' }, 'Explained by AI'), ' ', e.t.replace(/\s*\[P\d+\]/g, ''),
        c.badNums.length ? h('span', { class: 'nbflag', title: 'Not in the paragraph: ' + c.badNums.join(', ') }, ' ⚠ check: ' + c.badNums.join(', ') + ' is not in the paragraph') : null);
    };
    async function explain(list) {
      const lv = level.value;
      const todo = list.filter(([si, pi]) => !exp[`${si}.${pi}`] && S.words(d.sections[si].paras[pi]) >= 8);
      if (!todo.length) { toast('Already explained'); return; }
      stop = false;
      for (let i = 0; i < todo.length && !stop; i += 10) {
        const chunk = todo.slice(i, i + 10);
        progress.replaceChildren(h('span', { class: 'spinner' }), ` Explaining paragraphs ${i + 1}–${Math.min(todo.length, i + 10)} of ${todo.length}… `, h('button', { class: 'linkbtn', type: 'button', onclick: () => { stop = true; } }, 'Stop'));
        const sent = chunk.map(([si, pi], k) => ({ id: 'P' + (k + 1), src: `${d.sections[si].title} ¶${pi + 1}`, text: d.sections[si].paras[pi].slice(0, 3500) }));
        try {
          const res = await AI.ask('explain', { passages: sent, params: { level: lv } });
          const m = AI.parseExplain(res.text);
          chunk.forEach(([si, pi], k) => { const t = m.get('P' + (k + 1)); if (t) exp[`${si}.${pi}`] = { t, at: Date.now(), level: lv }; });
          await idb.set(K.exp(d.id), exp); paint();
        } catch (e) { toast(e.message); break; }
      }
      progress.textContent = stop ? 'Stopped.' : '';
    }
    function paint() {
      const f = find.value.trim().toLowerCase();
      paraEls.length = 0;
      body.replaceChildren(...d.sections.map((s, si) => h('section', { class: 'nbrsec', id: `nbs-${si}` },
        h('div', { class: 'rhead' }, h('h4', {}, s.title), h('button', { class: 'linkbtn', type: 'button', onclick: () => explain(s.paras.map((_, pi) => [si, pi])) }, 'Explain this section')),
        ...s.paras.map((p, pi) => {
          if (f && !p.toLowerCase().includes(f)) return null;
          const el = h('div', { class: 'nbpara', id: `nbp-${si}-${pi}` },
            h('div', { class: 'nbpnum' }, `¶${pi + 1}${s.pg ? ' · p.' + s.pg[pi] : ''}`),
            h('p', {}, p),
            expEl(si, pi),
            h('div', { class: 'nbpbtns' },
              exp[`${si}.${pi}`] ? null : h('button', { class: 'linkbtn', type: 'button', onclick: () => explain([[si, pi]]) }, 'Explain'),
              h('button', { class: 'linkbtn', type: 'button', onclick: () => { speakStop?.(); const e = exp[`${si}.${pi}`]; speakStop = Voice.say(p, { who: 'A', onend: () => { if (e) speakStop = Voice.say(e.t, { who: 'B' }); } }); } }, '▶ Listen'),
              h('button', { class: 'linkbtn', type: 'button', onclick: () => chatAsk(`What does this paragraph mean, and how does it fit the rest of "${d.title.slice(0, 60)}"? Paragraph: "${p.slice(0, 400)}"`) }, 'Ask about it'),
              h('button', { class: 'linkbtn', type: 'button', onclick: () => { outs.notes.unshift({ id: uid(), at: Date.now(), title: `${s.title} ¶${pi + 1}`, text: p, quote: true, refs: [{ id: 'P1', doc: d.id, s: si, p: pi, src: `${d.title.slice(0, 40)} · ${s.title} ¶${pi + 1}`, text: p }] }); saveOuts(); toast('Saved to notes'); } }, 'Save quote')));
          paraEls.push(el); return el;
        }))));
      if (target) requestAnimationFrame(go);
    }
    let target = null;
    const go = () => { if (!target) return; const [si, pi] = target; const el = body.querySelector(`#nbp-${si}-${pi}`) || body.querySelector(`#nbs-${si}`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => { el.classList.remove('flash'); }, 2600); } };
    readerGoto = (si, pi) => { target = [si, pi]; if (find.value) { find.value = ''; paint(); } go(); setTimeout(() => { target = null; }, 1500); };
    find.addEventListener('input', () => paint());
    paint();
    const nPara = d.sections.reduce((n, s) => n + s.paras.length, 0);
    return h('div', { class: 'nbreader' },
      h('div', { class: 'row nbreadbar' }, sel, find, level,
        h('button', { class: 'btn small ghost', type: 'button', title: 'Explain every paragraph, in order', onclick: () => { if (nPara > 60 && !confirm(`Explain all ${nPara} paragraphs? This takes about ${Math.ceil(nPara / 10)} AI steps of your daily allowance.`)) return; explain(d.sections.flatMap((s, si) => s.paras.map((_, pi) => [si, pi]))); } }, 'Explain every paragraph'),
        progress),
      h('div', { class: 'meta' }, `${d.kind} · ${S.docWords(d).toLocaleString()} words · ${nPara} paragraphs${d.basis ? ' · read: ' + d.basis : ''}. Paragraphs are shown exactly as written; explanations are labelled and checked: a number that is not in the paragraph is flagged.`),
      h('div', { class: 'nbreadgrid' }, toc, body));
  }

  // Words: key terms, every sentence they appear in, the terms they appear with, plain definitions
  function wordsView() {
    const P = AI.passagesOf(included());
    const terms = Classic.termIndex(P);
    const detail = h('div', { class: 'nbworddetail' }, h('div', { class: 'empty' }, 'Pick a term to see every sentence it appears in and the terms it appears with.'));
    const pick = t => {
      const r = Classic.termDetail(P, t, terms); const defs = termsIn(t);
      detail.replaceChildren(h('h4', {}, t),
        defs.length ? h('div', { class: 'nbdef' }, ...defs.map(x => h('p', {}, h('b', {}, x.term + ': '), x.def, h('span', { class: 'meta' }, ' (standard definition)')))) : null,
        r.together.length ? h('div', {}, h('b', {}, 'Appears together with'), h('div', { class: 'chips' }, ...r.together.map(([w, n]) => h('button', { type: 'button', class: 'chip pick', onclick: () => pick(w) }, `${w} · ${n}`)))) : null,
        h('b', {}, `In ${r.hits.length} sentence${r.hits.length === 1 ? '' : 's'}`),
        h('ol', { class: 'nbkwic' }, ...r.hits.slice(0, 200).map(x => h('li', {}, h('span', {}, ...hl(x.s, t)), ' ', h('button', { type: 'button', class: 'cite nbcite', title: x.p.src, onclick: () => ctx.openRef(x.p) }, '¶')))),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => chatAsk(`Explain "${t}" as it is used in my sources, and how it connects to the other main ideas.`) }, `Ask the chat about "${t}" →`));
    };
    const hl = (s, t) => { const i = s.toLowerCase().indexOf(t); return i < 0 ? [s] : [s.slice(0, i), h('mark', {}, s.slice(i, i + t.length)), s.slice(i + t.length)]; };
    return h('div', { class: 'nbwords' },
      h('p', { class: 'meta' }, 'Key terms in the selected sources, counted in the text (no AI). Pick one to read every sentence it appears in, word for word, and see which ideas it interacts with.'),
      h('div', { class: 'chips nbtermlist' }, ...terms.map(x => h('button', { type: 'button', class: 'chip pick', onclick: () => pick(x.term) }, `${x.term} · ${x.count}`))),
      detail);
  }

  // Notes
  function notesView() {
    const ta = h('textarea', { rows: 3, placeholder: 'Write a note…' });
    return h('div', { class: 'nbnotes' },
      h('div', { class: 'talkin' }, ta, h('button', { class: 'btn small', type: 'button', onclick: () => { if (!ta.value.trim()) return; outs.notes.unshift({ id: uid(), at: Date.now(), title: ta.value.trim().slice(0, 60), text: ta.value.trim(), own: true }); saveOuts(); drawMid(); } }, 'Add note')),
      outs.notes.length ? null : h('div', { class: 'empty' }, 'Save chat answers, quotes and your own thoughts here. A note can become a source.'),
      ...outs.notes.map(n => {
        const map = new Map((n.refs || []).map(r => [r.id, r]));
        return h('div', { class: 'card nbnote' }, h('div', { class: 'rhead' }, h('b', {}, n.title), h('span', { class: 'meta' }, `${n.own ? 'Your note' : n.quote ? 'Quote' : 'Saved answer'} · ${new Date(n.at).toLocaleDateString()}`)),
          n.own || n.quote ? h('p', {}, n.text) : AI.renderCited(n.text, map, ctx.openRef),
          h('div', { class: 'row' },
            h('button', { class: 'linkbtn', type: 'button', onclick: async () => { await addResult({ kind: 'Note', ...S.readPlain(n.text), title: n.title }, { name: n.title }); toast('The note is now a source'); } }, 'Use as a source'),
            h('button', { class: 'linkbtn', type: 'button', onclick: () => copyText(n.text) }, 'Copy'),
            h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { outs.notes = outs.notes.filter(x => x !== n); saveOuts(); drawMid(); } }, 'Delete')));
      }),
      outs.notes.length ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => download('evidara-notes.md', outs.notes.map(n => `## ${n.title}\n\n${n.text}`).join('\n\n'), 'text/markdown') }, 'Download all notes') : null);
  }

  // ---------- Studio column ----------
  let audioOpt = Object.assign({ format: 'deep', length: 'normal', level: 'intermediate', focus: '', related: true, depth: 'standard' }, store.get('nbAudioOpt', {}));
  const audioProgress = h('div', { class: 'nbprog' }); let audioBusy = false;
  function drawStudio() {
    const none = !included().length;
    const segOf = (obj, key, list) => h('div', { class: 'seg small' }, ...Object.entries(list).map(([k, v]) => h('button', { type: 'button', class: audioOpt[key] === k ? 'on' : '', title: v.desc || '', onclick: () => { audioOpt[key] = k; store.set('nbAudioOpt', audioOpt); drawStudio(); } }, typeof v === 'string' ? v : v.name)));
    const focus = h('textarea', { rows: 2, maxlength: 400, placeholder: 'What should the hosts focus on? e.g. "the methods, for physiotherapy students" (optional)', value: audioOpt.focus });
    focus.oninput = () => { audioOpt.focus = focus.value; store.set('nbAudioOpt', audioOpt); };
    // The progress panel lives outside the redraw, so it survives the Studio panel being drawn again.
    const progress = audioProgress;
    const genB = h('button', { class: 'btn', type: 'button', disabled: none || audioBusy, onclick: async () => {
      audioBusy = true; genB.disabled = true;
      const steps = h('div', { class: 'meta' }); const list = h('ol', { class: 'nbchaps' });
      progress.replaceChildren(steps, list);
      const ui = {
        step: t => { steps.textContent = t; },
        plan: chs => { steps.textContent = `Writing ${chs.length} chapters. It starts playing as soon as the first is ready.`; list.replaceChildren(...chs.map(c => h('li', { id: 'nbch-' + c.n }, h('b', {}, c.title), ' ', h('span', { class: 'meta' }, 'waiting')))); },
        chapter: (n, st, title) => { const li = list.querySelector('#nbch-' + n); if (li) li.replaceChildren(h('b', {}, title || li.querySelector('b')?.textContent || ''), ' ', h('span', { class: 'meta' }, st === 'writing' ? '' : st), st === 'writing' ? h('span', { class: 'spinner' }) : null); },
        playing: () => toast('Your audio overview is playing in the bar below'),
      };
      try { const out = await St.makeAudio(ctx, audioOpt, ui); steps.textContent = `Done: ${out.chapters.length} chapters. Saved below.`; }
      catch (e) { steps.textContent = e.message; }
      audioBusy = false; drawSources(); drawStudio();
    } }, audioBusy ? 'Writing the audio overview…' : 'Generate audio overview');
    const items = outs.items;
    const itemRow = it => h('div', { class: 'nbitem' },
      h('button', { type: 'button', class: 'nbitemmain', onclick: () => openItem(it) }, h('span', { class: 'chip sm' }, { audio: '🎧 Audio', video: '🎬 Video', mindmap: '🧠 Mind map', report: '📄 Report', cards: '🃏 Flashcards', quiz: '✅ Quiz' }[it.kind] || it.kind), ' ', h('b', {}, it.label || it.title), h('div', { class: 'meta' }, `${new Date(it.at).toLocaleString()}${it.chapters ? ' · ' + it.chapters.length + ' chapters' : ''}`)),
      it.kind === 'audio' ? h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Play', onclick: () => St.playSaved(ctx, it) }, icon('play', 16)) : null,
      h('button', { class: 'linkbtn danger', type: 'button', 'aria-label': 'Delete', onclick: () => { outs.items = outs.items.filter(x => x !== it); saveOuts(); drawStudio(); } }, '✕'));
    const tool = (emoji, name, desc, fn) => h('button', { type: 'button', class: 'nbtool', disabled: none, onclick: fn }, h('span', { class: 'nbtoolic' }, emoji), h('b', {}, name), h('span', { class: 'meta' }, desc));
    colStu.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Studio'), h('button', { class: 'linkbtn', type: 'button', onclick: () => import('./podcast.js').then(m => m.voiceSheet()) }, '🎙 Voices')),
      h('div', { class: 'card nbaudio' },
        h('div', { class: 'rhead' }, h('b', {}, '🎧 Audio overview'), h('span', { class: 'meta' }, FORMATS_DESC())),
        segOf(audioOpt, 'format', St.FORMATS),
        h('div', { class: 'seg small' }, ...Object.entries(St.LENGTHS).map(([k, v]) => h('button', { type: 'button', class: audioOpt.length === k ? 'on' : '', onclick: () => { audioOpt.length = k; store.set('nbAudioOpt', audioOpt); drawStudio(); } }, `${v.name} ${audioOpt.format === 'brief' ? v.brief : v.mins}`))),
        segOf(audioOpt, 'level', { easy: 'Easy', intermediate: 'Intermediate', advanced: 'Advanced' }),
        focus,
        h('label', { class: 'meta nbopt' }, h('input', { type: 'checkbox', checked: audioOpt.related, onchange: e => { audioOpt.related = e.target.checked; store.set('nbAudioOpt', audioOpt); } }), ' Bring in related studies that support or contradict (papers)'),
        h('label', { class: 'meta nbopt' }, h('input', { type: 'checkbox', checked: audioOpt.depth === 'deep', onchange: e => { audioOpt.depth = e.target.checked ? 'deep' : 'standard'; store.set('nbAudioOpt', audioOpt); } }), ' Deep analysis (strongest model when available)'),
        genB, progress,
        h('p', { class: 'meta' }, 'Natural female and male voices for your region. While it plays, press ✋ Join in the player to ask the hosts a question.')),
      h('div', { class: 'nbtools' },
        tool('🎬', 'Video overview', 'Narrated slides from your latest audio overview', () => openVideo()),
        tool('🧠', 'Mind map', 'Topics and sub-points, each cited', () => makeSimple('mindmap')),
        tool('📄', 'Briefing doc', 'Themes, quotes, numbers, disagreements', () => makeSimple('report', 'briefing')),
        tool('🎓', 'Study guide', 'Quiz, answer key, essay questions, glossary', () => makeSimple('report', 'studyguide')),
        tool('❓', 'FAQ', 'The questions a reader would ask', () => makeSimple('report', 'faq')),
        tool('🗓', 'Timeline', 'Events, dates and who is who', () => makeSimple('report', 'timeline')),
        tool('🗣', 'Plain explainer', 'For the public, no jargon', () => makeSimple('report', 'explainer')),
        tool('🃏', 'Flashcards', 'Turn-over cards, checked', () => makeSimple('cards')),
        tool('✅', 'Quiz', 'Multiple choice with explanations', () => makeSimple('quiz')),
        tool('🗺', 'Concept map', 'No AI: ideas and sections', () => showOutput('Concept map', Classic.conceptCard(included()))),
        tool('🖼', 'Images', 'Figures, quote cards, pages, prompts', async () => { showOutput('Images', h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Preparing…')); showOutput('Images', await St.imagesView(ctx)); }),
        tool('📜', 'Quoted audio & video', 'No AI: the sources\' own sentences', () => showOutput('Quoted audio and presentation (no AI)', quotedPanel()))),
      h('div', { class: 'rhead' }, h('h4', {}, 'Made in this notebook'), h('span', { class: 'meta' }, items.length ? `${items.length}` : '')),
      items.length ? h('div', { class: 'nbitems' }, ...items.map(itemRow)) : h('div', { class: 'empty' }, 'Your audio overviews, videos, maps and reports appear here.'));
  }
  const FORMATS_DESC = () => St.FORMATS[audioOpt.format]?.desc || '';
  function quotedPanel() {
    return h('div', {}, h('p', { class: 'meta' }, 'These use no AI at all: every spoken or shown line is a sentence from your sources.'),
      h('div', { class: 'chips' }, ...Object.entries(Audio.FORMATS).map(([k, f]) => h('button', { type: 'button', class: 'chip pick', onclick: () => St.quotedAudio(ctx, k) }, `▶ ${f.name} audio`))),
      St.quotedVideo(ctx));
  }

  async function makeSimple(task, kind) {
    const name = { mindmap: 'Mind map', cards: 'Flashcards', quiz: 'Quiz', report: { briefing: 'Briefing doc', studyguide: 'Study guide', faq: 'FAQ', timeline: 'Timeline', explainer: 'Plain explainer' }[kind] }[task];
    showOutput(name, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ` Writing the ${name.toLowerCase()} from your sources…`));
    try {
      const P = St.allPassages(included());
      const { sent, map } = AI.pack(St.overview(P, 32000), 32000);
      const res = await AI.ask(task, { passages: sent, params: { kind, level: store.get('nbLevel', 'intermediate'), count: 10 } });
      const it = { id: uid(), at: Date.now(), label: name, sub: kind, text: res.text, model: res.model, refs: [...map].map(([id, p]) => ({ id, doc: p.doc, s: p.s, p: p.p, src: p.src, text: p.text })) };
      ctx.save(task, it); openItem({ ...it, kind: task });
    } catch (e) { showOutput(name, h('div', { class: 'empty' }, e.message)); }
  }
  function openItem(it) {
    const map = new Map((it.refs || []).map(r => [r.id, r]));
    const foot = h('p', { class: 'meta' }, `Written by ${it.model || 'Evidara AI'} from your sources · ${new Date(it.at).toLocaleString()}`);
    if (it.kind === 'audio') return showOutput(`Audio overview · ${St.FORMATS[it.format]?.name || ''}`, St.transcriptView(ctx, it));
    if (it.kind === 'video') return openVideo(it.src);
    if (it.kind === 'mindmap') return showOutput('Mind map', h('div', {}, St.mindMapView(ctx, AI.parseOutline(it.text), map, q => chatAsk(`Tell me about "${q}" in my sources`)), foot));
    if (it.kind === 'cards') return showOutput('Flashcards', h('div', {}, St.cardsView(ctx, AI.parseCards(it.text), map), foot));
    if (it.kind === 'quiz') return showOutput('Quiz', h('div', {}, St.quizView(ctx, AI.parseQuiz(it.text), map), foot));
    const body = AI.renderCited(it.text, map, ctx.openRef);
    // quotations in the report must be word for word in a source
    const srcText = [...map.values()].map(p => p.text).join(' ');
    const quotes = [...it.text.matchAll(/(?:^|[\s(:])[“"]([^”"\n]{20,400})[”"]/gm)].map(m => m[1]).filter(q => !/\[P\d|^\s/.test(q)); const badQ = quotes.filter(q => !AI.quoteFound(q, srcText));
    return showOutput(it.label, h('div', { class: 'nbreport' }, AI.checkBadge(body.stats),
      quotes.length ? h('div', { class: 'nbcheck ' + (badQ.length ? 'warn' : 'ok') }, badQ.length ? `⚠ ${badQ.length} of ${quotes.length} quotations not found word for word in the sources: ${badQ.map(q => '"' + q.slice(0, 60) + '…"').join('; ')}` : `✓ All ${quotes.length} quotations found word for word in the sources`) : null,
      body, foot,
      h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`evidara-${(it.sub || it.kind)}.md`, `# ${it.label}\n\n${it.text}\n\n---\nSources:\n${[...map.values()].map(r => `[${r.id}] ${r.src}`).join('\n')}`, 'text/markdown') }, 'Download'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => copyText(it.text) }, 'Copy'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { outs.notes.unshift({ id: uid(), at: Date.now(), title: it.label, text: it.text, refs: it.refs }); saveOuts(); toast('Saved to notes'); } }, 'Save to notes'))));
  }
  async function openVideo(srcId) {
    const audio = outs.items.find(x => x.kind === 'audio' && (!srcId || x.id === srcId));
    if (!audio) { showOutput('Video overview', h('div', {}, h('p', {}, 'The video overview is built from an audio overview: the same chapters, as narrated slides with slide points, artwork and the pages they come from.'), h('p', { class: 'meta' }, 'Generate an audio overview first (Studio, top right). Or watch the quoted presentation, which needs no AI:'), St.quotedVideo(ctx))); return; }
    let full = false;
    const holder = h('div', {});
    const draw = async () => { holder.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Composing the video…')); holder.replaceChildren(await St.videoFrom(ctx, audio, { full })); };
    const seg = h('div', { class: 'seg small' }, ...[[false, 'Summary narration (shorter)'], [true, 'Full conversation']].map(([k, l]) => h('button', { type: 'button', class: k === full ? 'on' : '', onclick: e => { full = k; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw(); } }, l)));
    showOutput('Video overview', h('div', {}, h('p', { class: 'meta' }, `From "${audio.title}" (${audio.chapters.length} chapters). Turn on the speaker for two-voice narration; ⤓ saves a WebM (visuals; browsers cannot record their own voices).`), seg, holder));
    if (!outs.items.some(x => x.kind === 'video' && x.src === audio.id)) ctx.save('video', { id: uid(), at: Date.now(), label: 'Video overview', src: audio.id, title: audio.title });
    draw();
  }

  loadBooks();
}
