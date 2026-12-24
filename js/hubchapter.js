// Research hub — "Combined study chapter". Composes the SELECTED studies into one full, chaptered document: a title
// and structured abstract, an introduction, a methods chapter (how the set was built), the evidence base with its
// charts, what was studied, the findings (verbatim, grouped by evidence tier), figures from the open-access studies,
// a synthesis, gaps and research directions, what's distinctive, a conclusion, recommendations and a reading pathway,
// and a full reference list — with a table of contents and a Print / Save-PDF action.
//
// HARD RULE (unchanged): this is a DETERMINISTIC assembly, not an authored paper. Every number is counted from the
// selected studies and every quotation is verbatim; the narrative only restates and arranges them. It is a structured
// reading aid, never a peer-reviewed study, and contains no AI-written findings or conclusions. The hub's Talk box is
// the only place a language model speaks.
import { h } from './util.js';
import { articleHref } from './art.js';
import { computeAdvCtx, synthesis, strengths, limitations, gaps, ideas, perspective, uniqueness, figuresSection, references } from './hubadvanced.js';

const cleanTopic = t => String(t || '').replace(/[()"]/g, ' ').replace(/\bAND\b|\bOR\b/g, ' ').replace(/\s+/g, ' ').trim();
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const slug = t => String(t || 'chapter').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'chapter';

// ---- Word (.doc) export. A Word-compatible HTML document: headings, tables, lists, figures and (rasterised) charts.
// No library — Word, LibreOffice and Google Docs all open HTML saved with the msword MIME type. Inline SVG charts are
// turned into PNGs (Word's SVG support is poor); the open-access figure images stay as remote <img> (same as on the
// page). In-app links are made absolute so they work from the saved file.
const WORD_CSS = `
body{font-family:Georgia,'Times New Roman',serif;font-size:11pt;color:#1b1424;line-height:1.5;margin:0}
h1{font-size:22pt;margin:0 0 6px}h2{font-size:15pt;border-bottom:1px solid #999;padding-bottom:3px;margin:22px 0 6px}
h3{font-size:12.5pt;margin:12px 0 4px}h4{font-size:11.5pt;margin:10px 0 3px}p{margin:6px 0}
.ch-kicker{letter-spacing:2px;color:#777;font-size:8pt;margin:0}
.ch-byline,.ch-disclaimer,.meta{color:#666;font-size:9pt}
.ch-disclaimer,.ch-abstract{border:1px solid #ccc;padding:8px 10px;margin:8px 0}
table{border-collapse:collapse;width:100%;font-size:9.5pt;margin:8px 0}
th,td{border:1px solid #bbb;padding:3px 6px;text-align:left}
ul,ol{margin:6px 0;padding-left:22px}li{margin:4px 0}
img{max-width:100%}
.ch-n{background:#E0563F;color:#fff;padding:0 6px;margin-right:6px;font-weight:bold}
.flip-card{height:auto!important}.flip-inner{transform:none!important}
.flip-front,.flip-back{position:static!important;transform:none!important;border:1px solid #ccc;padding:6px;margin:3px 0;display:block}
.adv-card,.adv-banner,.adv-idea{border:1px solid #ccc;padding:8px 10px;margin:8px 0}
.adv-pico span{display:inline-block;margin-right:12px}
.chip,.adv-fig-aspect{border:1px solid #bbb;padding:1px 6px;font-size:8.5pt}
a{color:#1d5db0}`;

function rasterize(svg) {
  return new Promise(resolve => {
    try {
      const clone = svg.cloneNode(true);
      clone.setAttribute('style', (clone.getAttribute('style') || '') + ';color:#1b1424');
      const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      const w = Math.round(vb[2] || svg.clientWidth || 560), ht = Math.round(vb[3] || svg.clientHeight || 220);
      clone.setAttribute('width', w); clone.setAttribute('height', ht);
      const xml = new XMLSerializer().serializeToString(clone);
      const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
      const img = new Image();
      img.onload = () => { try { const c = document.createElement('canvas'); c.width = w * 2; c.height = ht * 2; const g = c.getContext('2d'); g.scale(2, 2); g.fillStyle = '#fff'; g.fillRect(0, 0, w, ht); g.drawImage(img, 0, 0, w, ht); resolve({ url: c.toDataURL('image/png'), w }); } catch { resolve(null); } };
      img.onerror = () => resolve(null);
      img.src = uri;
    } catch { resolve(null); }
  });
}

// Before printing, make every figure load now (they're lazy, and the figures chapter fetches them async). Flip lazy
// images to eager and wait until each has either decoded, been replaced by a "not available" placeholder, or timed out
// — and until the open-access figures fetch has finished — so the PDF reliably contains the figures instead of blanks.
// Make the chapter's figures reliably present before printing. Figures are fetched asynchronously (figuresSection
// runs getFullText, then injects <img loading="lazy">), so flipping lazy->eager once up front misses the images that
// appear later — and a lazy image that is off-screen in print may never load. So on EVERY poll we re-flip any lazy
// image to eager (kicking a load for freshly-injected figures too), and we only resolve once no fetch spinner remains
// and every image has either loaded or been replaced by its .fig-missing fallback. A time cap backstops it so print
// never hangs if a source is slow or offline — figures then degrade gracefully, exactly as they do on the page.
function awaitChapterImages(root, ms = 12000) {
  const start = Date.now();
  return new Promise(resolve => {
    const check = () => {
      root.querySelectorAll('img[loading="lazy"]').forEach(im => { im.loading = 'eager'; });
      const stillFetching = !!root.querySelector('.adv-figloading');
      const imgs = [...root.querySelectorAll('img')];
      const imagesSettled = imgs.every(im => im.complete); // loaded, or errored (figImg swaps failures for a fallback)
      if ((!stillFetching && imagesSettled) || Date.now() - start > ms) resolve();
      else setTimeout(check, 150);
    };
    check();
  });
}

async function downloadWord(docEl, title) {
  const clone = docEl.cloneNode(true);
  // rasterise each inline chart (same-origin SVG → PNG, so Word shows it reliably)
  const liveSvgs = [...docEl.querySelectorAll('.ch-chart svg')];
  const cloneCharts = [...clone.querySelectorAll('.ch-chart')];
  await Promise.all(cloneCharts.map(async (ch, i) => {
    const live = liveSvgs[i]; if (!live) return;
    const r = await rasterize(live);
    if (r) { const im = document.createElement('img'); im.src = r.url; im.setAttribute('style', `width:100%;max-width:${r.w}px`); ch.replaceChildren(im); }
  }));
  clone.querySelectorAll('button').forEach(b => b.remove());
  // make in-app (#…) links absolute so they resolve from the saved file
  const baseHref = location.origin + location.pathname;
  clone.querySelectorAll('a[href^="#"]').forEach(a => a.setAttribute('href', baseHref + a.getAttribute('href')));
  const head = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(title)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]--><style>${WORD_CSS}</style></head><body>`;
  const html = head + clone.innerHTML + '</body></html>';
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const a = h('a', { href: URL.createObjectURL(blob), download: slug(title) + '.doc' });
  document.body.append(a); a.click(); setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href); }, 1000);
}
const chartEl = (str, title) => { const d = h('div', { class: 'ch-chart', role: 'img', 'aria-label': title || 'chart' }); d.innerHTML = str; return d; };
const TIERS = [
  ['Systematic reviews & meta-analyses', /meta-?analysis|systematic/i],
  ['Randomised trials', /random/i],
  ['Cohort & longitudinal studies', /cohort|longitudinal|prospective/i],
  ['Case-control & cross-sectional studies', /case.?control|cross.?section|survey|observational/i],
];
const tierOf = d => { for (const [name, re] of TIERS) if (re.test(d || '')) return name; return 'Other designs'; };

// ------- chapter scaffolding -------
let CH = 0;
const chapter = (id, title, ...body) => h('section', { class: 'ch', id }, h('h2', { class: 'ch-h' }, h('span', { class: 'ch-n' }, String(++CH)), title), ...body.filter(Boolean));

export function studyChapter(ctx) {
  CH = 0;
  const M = { ...ctx, ...computeAdvCtx(ctx) };
  const { sel, designs, years, journals, dbs, cons, findings, strong, hierarchy, interv, outc, topic, charts, tiles, qValue } = M;
  const topicName = cleanTopic(qValue) || cleanTopic(topic) || 'this topic';
  const span = years.length ? `${years[0][0]}\u2013${years.at(-1)[0]}` : 'an unstated period';
  const topDesign = designs[0] ? designs[0][0] : 'mixed designs';
  const topI = interv[0] ? interv[0][0] : null, topO = outc[0] ? outc[0][0] : null;
  const dateStr = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

  // ---- front matter + structured abstract ----
  const title = `${cap(topicName)}: a combined reading of ${sel.length} studies`;
  const abstract = h('div', { class: 'ch-abstract' },
    h('h3', {}, 'Abstract'),
    h('p', {}, h('b', {}, 'Background. '), `${cap(topicName)} is examined here across ${sel.length} studies published over ${span}, drawn from ${journals.length} journal${journals.length === 1 ? '' : 's'}. The recurring themes are ${cons.slice(0, 5).map(c => c[0]).join(', ') || 'varied'}.`),
    h('p', {}, h('b', {}, 'Methods. '), `Open-access records were gathered from ${M.dbSpread} database${M.dbSpread === 1 ? '' : 's'} and ${sel.length} were selected for this chapter. Study designs were classified from titles and abstracts; every count and quotation is drawn verbatim from the sources. No finding was produced by a model.`),
    h('p', {}, h('b', {}, 'Results. '), `The set leans to ${topDesign.toLowerCase()} (${designs[0]?.[1] || 0}/${sel.length}); ${strong} ${strong === 1 ? 'study sits' : 'studies sit'} at the top of the evidence hierarchy. ${topI ? `Interventions centre on “${topI}”` : 'Interventions are mixed'}${topO ? ` and outcomes on “${topO}”` : ''}. ${M.samplesStat ? `Median reported sample size is ${Math.round(M.samplesStat.med).toLocaleString()} (range ${Math.round(M.samplesStat.min).toLocaleString()}\u2013${Math.round(M.samplesStat.max).toLocaleString()}).` : 'Few abstracts state a sample size.'}`),
    h('p', {}, h('b', {}, 'Conclusion. '), `Taken together these studies map ${cap(topicName)} as ${M.concentration ? `a field concentrated on “${M.concentration}”` : 'a spread of lines of enquiry'}, with ${strong ? 'some higher-level evidence to anchor it' : 'mostly lower-tier designs so far'}${M.pre ? ` and ${M.pre} preprint${M.pre === 1 ? '' : 's'} not yet peer reviewed` : ''}. The gaps and directions below mark where the next study could add most. This is a structured reading of what the set reports, not a verdict on whether it is true.`));

  const front = h('header', { class: 'ch-front' },
    h('p', { class: 'ch-kicker' }, 'EVIDARA · COMBINED STUDY CHAPTER'),
    h('h1', { class: 'ch-title' }, title),
    h('p', { class: 'ch-byline' }, `Assembled from ${sel.length} open-access studies · ${dateStr}`),
    h('p', { class: 'ch-disclaimer' }, 'A deterministic synthesis: every figure is counted from the selected studies and every quotation is verbatim. It is a reading aid, not a peer-reviewed study, and contains no AI-written conclusions.'),
    abstract);

  // ---- chapters ----
  const introduction = chapter('ch-intro', 'Introduction',
    h('p', {}, `This chapter brings ${sel.length} studies on ${cap(topicName)} into one place to be read together rather than one at a time. ${cons.length ? `Across their titles and abstracts the same ideas keep returning — ${cons.slice(0, 8).map(c => c[0]).join(', ')} — which frame what the field is currently asking.` : ''}`),
    h('p', {}, `The set spans ${span}. ${M.recentShare >= 0.5 ? `${Math.round(M.recentShare * 100)}% of it is from the last five years, so it reflects current thinking.` : `${Math.round(M.recentShare * 100)}% is from the last five years; some of it is older work that shaped the field.`} The aim here is to see the shape of the whole: where the evidence is strong, what has been studied, what agrees, and what is still open.`),
    h('p', { class: 'meta' }, 'How to read it: the chapters go from the evidence base (what kind of studies, how strong) through what they studied and found, to a synthesis, the open gaps, and a suggested reading order. Every claim links back to a source.'));

  const methods = chapter('ch-methods', 'Methods — how this chapter was built',
    h('ul', { class: 'ch-ul' },
      h('li', {}, h('b', {}, 'Sources. '), `Open-access records were gathered from ${M.dbSpread} database${M.dbSpread === 1 ? '' : 's'} (${[...new Set(sel.flatMap(x => x.dbs || []))].join(', ') || 'multiple indexes'}); duplicates across databases were merged.`),
      h('li', {}, h('b', {}, 'Selection. '), `${sel.length} studies were selected for this chapter; ${M.withAbs} carry a readable abstract.`),
      h('li', {}, h('b', {}, 'Classification. '), 'Study designs, interventions and outcomes were tagged from titles and abstracts with transparent keyword rules — not by a model.'),
      h('li', {}, h('b', {}, 'Synthesis. '), 'Counts, charts and descriptive statistics are computed from the records; findings are quoted verbatim. Nothing is inferred, weighted or concluded by AI.'),
      h('li', {}, h('b', {}, 'Limits of the method. '), 'Reading is at abstract level, so numbers cover only the studies that state them, and tags reflect what the abstract names. This is a reading aid for appraisal, never a replacement for the full papers or a registered review.')));

  const evidenceBase = chapter('ch-evidence', 'The evidence base',
    tiles ? h('div', { class: 'hubtiles' }, ...tiles.map(([v, l]) => h('div', { class: 'stat' }, h('b', {}, String(v)), h('span', {}, l)))) : null,
    charts ? h('div', { class: 'ch-charts' }, chartEl(charts.years, 'Articles per year'), chartEl(charts.designs, 'Study designs'), chartEl(charts.journals, 'Top journals'), chartEl(charts.dbs, 'Found in databases')) : null,
    h('h3', {}, 'Strength of the evidence'),
    hierarchy ? h('p', { class: 'meta' }, hierarchy.map(([d, n]) => `${d}: ${n}`).join(' · ') + '. Higher-level designs (reviews and randomised trials) carry more weight for causal questions; preprints are not yet peer reviewed.') : null);

  // ---- what was studied (grid rebuilt from tags) ----
  const gridInt = M.gridInt || [], gridOut = M.gridOut || [], both = M.both;
  const mx = Math.max(1, ...gridInt.flatMap(i => gridOut.map(o => both(i, o))));
  const whatStudied = chapter('ch-studied', 'What was studied',
    h('p', { class: 'meta' }, 'Each study is tagged by the interventions and outcomes named in its text; a study can carry several tags. The grid shows how many studies link each pair — empty cells are untested combinations.'),
    gridInt.length && gridOut.length ? h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable matrix io-grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Intervention ↓ · Outcome →'), ...gridOut.map(o => h('th', {}, h('span', {}, o))))),
      h('tbody', {}, ...gridInt.map(i => h('tr', {}, h('th', {}, i), ...gridOut.map(o => { const n = both(i, o); return h('td', { class: n ? '' : 'zero', style: n ? `background:rgba(255,106,61,${0.15 + 0.85 * n / mx})` : '' }, n || '0'); })))))) : h('p', { class: 'meta' }, 'Not enough tagged interventions and outcomes to build the grid.'));

  // ---- findings grouped by evidence tier ----
  const byTier = new Map();
  for (const f of findings) { const t = tierOf(f.x.design); if (!byTier.has(t)) byTier.set(t, []); byTier.get(t).push(f); }
  const tierOrder = [...TIERS.map(t => t[0]), 'Other designs'];
  const findingsCh = chapter('ch-findings', 'Findings — in the authors’ words',
    h('p', { class: 'meta' }, 'The key sentence from each study, quoted verbatim, grouped by how strong the design is (strongest first). Nothing is paraphrased or combined into a single claim.'),
    ...tierOrder.filter(t => byTier.has(t)).map(t => h('div', { class: 'ch-tier' },
      h('h3', {}, t, h('span', { class: 'meta' }, ` · ${byTier.get(t).length}`)),
      h('ol', { class: 'hubfindings' }, ...byTier.get(t).map(f => h('li', {}, h('span', {}, '“' + f.s + '”'),
        h('div', { class: 'meta' }, h('a', { href: articleHref(f.x) }, f.x.title), ` \u2014 ${f.x.journal || ''}${f.x.year ? ', ' + f.x.year : ''}`)))))),
    M.samplesStat ? h('p', { class: 'meta' }, `Across the ${M.samplesStat.n} studies that state a sample size, the median is ${Math.round(M.samplesStat.med).toLocaleString()} (range ${Math.round(M.samplesStat.min).toLocaleString()}\u2013${Math.round(M.samplesStat.max).toLocaleString()}).`) : null);

  const figuresCh = chapter('ch-figures', 'Figures from the studies', figuresSection(sel) || h('p', { class: 'meta' }, 'None of the selected studies are open-access with listed figure files. Open any study to view its figures.'));

  const synthesisCh = chapter('ch-synthesis', 'Synthesis & interpretation', synthesis(M), h('div', { class: 'adv-two' }, strengths(M), limitations(M)));

  const directionsCh = chapter('ch-directions', 'Gaps & research directions', gaps(M), ideas(M), perspective(M));

  const distinctiveCh = chapter('ch-distinctive', 'What’s distinctive here', uniqueness(M));

  // ---- conclusion (deterministic restatement) ----
  const conclusionCh = chapter('ch-conclusion', 'Conclusion',
    h('p', {}, `This reading of ${sel.length} studies on ${cap(topicName)} shows ${M.concentration ? `a field clustered on “${M.concentration}”` : 'a spread of lines of enquiry'}, built mostly on ${topDesign.toLowerCase()}${strong ? `, with ${strong} higher-level stud${strong === 1 ? 'y' : 'ies'} to anchor it` : ' with little higher-level evidence so far'}. ${topI && topO ? `The best-studied pairing is ${topI.toLowerCase()} for ${topO.toLowerCase()}; several intervention–outcome combinations remain untested.` : ''}`),
    h('p', {}, `Where the strongest designs and the observational studies point the same way, confidence is higher; where they diverge, those are the questions to read most carefully. ${M.pre ? `Treat the ${M.pre} preprint${M.pre === 1 ? '' : 's'} with extra caution — not yet peer reviewed.` : ''}`),
    h('p', { class: 'meta' }, 'This conclusion restates what the set reports; it is not a judgement on whether the findings are correct. Read the primary papers before acting on anything here.'));

  // ---- recommendations & pathway (reading guidance, not clinical advice) ----
  const ranked = sel.slice().map(x => ({ x, n: (String(`${x.title}. ${x.abstract || ''}`).match(/\b(?:n\s*=\s*|sample of\s+|included\s+|randomi[sz]ed\s+)(\d[\d,]{2,7})\b/i) || [])[1] })).map(o => ({ x: o.x, n: o.n ? +o.n.replace(/,/g, '') : 0 }));
  const tierRank = d => { const i = TIERS.findIndex(t => t[1].test(d || '')); return i === -1 ? 9 : i; };
  ranked.sort((a, b) => tierRank(a.x.design) - tierRank(b.x.design) || b.n - a.n || (+b.x.year || 0) - (+a.x.year || 0));
  const pathway = chapter('ch-pathway', 'Recommendations & reading pathway',
    h('p', { class: 'meta' }, 'A suggested way through this set for a reader or a researcher — guidance for reading and planning, not clinical advice for an individual.'),
    h('h3', {}, '📖 Read these first'),
    h('ol', { class: 'adv-path' }, ...ranked.slice(0, 5).map(o => h('li', {}, h('a', { href: articleHref(o.x) }, (o.x.title || 'Untitled').slice(0, 90)), h('span', { class: 'meta' }, ' — ' + [TIERS.some(t => t[1].test(o.x.design)) ? o.x.design : null, o.n ? `n ≈ ${o.n.toLocaleString()}` : null, o.x.year].filter(Boolean).join(' · '))))),
    h('h3', {}, '🧭 Where to go next'),
    h('ul', { class: 'ch-ul' },
      h('li', {}, 'Carry the untested intervention–outcome pairs above into a focused search or a trial design.'),
      h('li', {}, h('a', { href: '#map/picos/' + encodeURIComponent(topicName) }, 'Map every branch of this topic'), ' to see the full evidence landscape beyond this selection.'),
      h('li', {}, h('a', { href: '#builder?q=' + encodeURIComponent(topicName) }, 'Open the Idea builder'), ' to turn a gap into an answerable research question.'),
      h('li', {}, 'Discuss the set with Evidara AI (the box below the analysis) to pressure-test the synthesis against the abstracts.')));

  const refsCh = chapter('ch-references', 'References', references(sel));

  // ---- table of contents ----
  const chapterList = [front, introduction, methods, evidenceBase, whatStudied, findingsCh, figuresCh, synthesisCh, directionsCh, distinctiveCh, conclusionCh, pathway, refsCh];
  const tocItems = chapterList.filter(c => c.id).map((c, i) => {
    const label = c.querySelector('.ch-h')?.textContent.replace(/^\d+/, '').trim() || c.id;
    return h('li', {}, h('a', { href: '#' + c.id, onclick: e => { e.preventDefault(); document.getElementById(c.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, label));
  });

  const printIt = async () => {
    if (printBtn.disabled) return;
    const old = printBtn.textContent; printBtn.disabled = true; printBtn.textContent = 'Loading figures…';
    await awaitChapterImages(doc, 12000);
    printBtn.textContent = old; printBtn.disabled = false;
    document.body.classList.add('printing-chapter');
    const after = () => { document.body.classList.remove('printing-chapter'); window.removeEventListener('afterprint', after); };
    window.addEventListener('afterprint', after);
    setTimeout(() => window.print(), 120);
  };
  const printBtn = h('button', { class: 'btn small', type: 'button', onclick: printIt }, '🖨 Print / Save as PDF');
  const wordBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { const old = wordBtn.textContent; wordBtn.disabled = true; wordBtn.textContent = 'Preparing…'; try { await downloadWord(doc, title); } catch (e) { alert('Could not build the Word file: ' + e.message); } wordBtn.textContent = old; wordBtn.disabled = false; } }, '📝 Download as Word');
  const actions = h('div', { class: 'ch-actions' },
    printBtn,
    wordBtn,
    typeof ctx.onClose === 'function' ? h('button', { class: 'btn small ghost', type: 'button', onclick: ctx.onClose }, '✕ Close chapter') : null);

  const toc = h('nav', { class: 'ch-toc' }, h('div', { class: 'ch-toc-h' }, 'Chapters'), h('ol', {}, ...tocItems), actions);
  const doc = h('article', { class: 'chapterdoc' }, ...chapterList);
  const root = h('div', { class: 'ch-wrap' }, toc, doc);
  // Expose the exports so a caller (e.g. the Advanced banner's "Save as PDF" / "Download as Word" buttons) can
  // trigger them directly, without the reader having to find the buttons inside the chapter's table of contents.
  root.exportPDF = printIt;
  root.exportWord = async () => { await awaitChapterImages(doc, 12000); return downloadWord(doc, title); };
  return root;
}
