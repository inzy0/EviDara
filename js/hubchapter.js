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
import { h, toast } from './util.js';
import { articleHref } from './art.js';
import { sections, numbers, appraisal, keyFinding, LEVEL_NOTE } from './study.js';
import { computeAdvCtx, synthesis, strengths, limitations, gaps, ideas, perspective, uniqueness, references, reportingProfile, outcomeProfiles, landscape } from './hubadvanced.js';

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
.ch-study{border-top:1px solid #ccc;padding-top:10px;margin-top:14px;page-break-inside:avoid}
.ch-cite{color:#555;font-size:9.5pt;margin:2px 0}
.ch-tags,.ch-quality,.ch-nums{font-size:10pt;margin:4px 0}
.ch-combo{border:1px solid #ccc;background:#f7f7f9;padding:7px 11px;margin:7px 0}
.ch-conv{font-size:9pt;font-weight:bold;border:1px solid #bbb;padding:0 7px;border-radius:9px}
.ch-caveat{border-left:3px solid #b26a00;background:#fbf3e6;padding:7px 11px;margin:9px 0;font-size:10pt}
.ch-expand{border-left:3px solid #E0563F;background:#faf2f0;padding:8px 12px;margin:10px 0}
.ch-exp-h{font-size:9.5pt;letter-spacing:.5px;text-transform:uppercase;color:#b23a26;margin:0 0 4px}
.checklist{list-style:none;padding:0;margin:4px 0}
.checklist li{display:inline-block;margin:1px 10px 1px 0;font-size:9pt}
.ch-fig-label{font-weight:bold;font-size:9.5pt;margin:6px 0 2px}
.adv-fig{display:inline-block;vertical-align:top;width:48%;margin:4px 1% 8px;page-break-inside:avoid}
.adv-fig-cap{font-size:8.5pt;color:#555}
.adv-numline{margin:6px 0}
.adv-num{display:inline-block;border:1px solid #ccc;padding:3px 8px;margin:2px 4px 2px 0;font-size:8.5pt;color:#555}
.adv-num b{display:block;font-size:12pt;color:#1b1424}
.adv-signals{margin:6px 0}
.adv-signal{display:block;font-size:9.5pt;margin:2px 0}
.adv-sig-l{font-weight:bold}.adv-sig-bar{display:none}.adv-sig-n{color:#555}
.adv-dir{display:none}.adv-dir-key{font-size:9pt;color:#555;margin:2px 0}
.adv-years,.adv-ylabels{display:none}
.adv-outcome{border-top:1px solid #ccc;padding:5px 0;font-size:9.5pt}
.adv-out-name{font-weight:bold}.adv-out-meta{color:#555}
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

// Build a self-contained document from the live chapter: inline charts rasterised to PNG, buttons stripped, in-app
// (#…) links made absolute. `forWord` picks the Word (.doc) head; otherwise a plain HTML5 document for viewing.
async function composeChapterHTML(docEl, title, forWord) {
  const clone = docEl.cloneNode(true);
  const liveSvgs = [...docEl.querySelectorAll('.ch-chart svg')];
  const cloneCharts = [...clone.querySelectorAll('.ch-chart')];
  await Promise.all(cloneCharts.map(async (ch, i) => {
    const live = liveSvgs[i]; if (!live) return;
    const r = await rasterize(live);
    if (r) { const im = document.createElement('img'); im.src = r.url; im.setAttribute('style', `width:100%;max-width:${r.w}px`); ch.replaceChildren(im); }
  }));
  clone.querySelectorAll('button').forEach(b => b.remove());
  const baseHref = location.origin + location.pathname;
  clone.querySelectorAll('a[href^="#"]').forEach(a => a.setAttribute('href', baseHref + a.getAttribute('href')));
  const head = forWord
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(title)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]--><style>${WORD_CSS}</style></head><body>`
    : `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${WORD_CSS}\nbody{margin:28px auto;max-width:900px;padding:0 20px;background:#fff;color:#1b1424}</style></head><body>`;
  return head + clone.innerHTML + '</body></html>';
}

async function downloadWord(docEl, title) {
  const html = await composeChapterHTML(docEl, title, true);
  const blob = new Blob(['\ufeff', html], { type: 'application/msword' });
  const a = h('a', { href: URL.createObjectURL(blob), download: slug(title) + '.doc' });
  document.body.append(a); a.click(); setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href); }, 1000);
}

// Save the chapter into My Library: a standalone HTML copy (figures + rasterised charts) stored in IndexedDB,
// referenced by a library item that reopens it ("Open") and links back to the hub to rebuild it. When the reader is
// signed in, the item syncs to their account (the HTML blob itself stays in this browser, like other library files).
async function saveChapterToLibrary(docEl, title, reopenLink) {
  const html = await composeChapterHTML(docEl, title, false);
  const blob = new Blob([html], { type: 'text/html' });
  const [{ idb }, Lib] = await Promise.all([import('./idb.js'), import('./library.js')]);
  const key = 'chap-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const stored = await idb.set(key, { name: slug(title) + '.html', blob, at: Date.now() });
  const item = Lib.add({ kind: 'chapter', title, status: 'made', platform: 'post', storage: 'this browser', link: reopenLink || '', fileKey: stored ? key : undefined });
  return { item, stored };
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
  // Name the topic from the search box, else the search expression, else the studies' own most common concepts —
  // never the bare "this topic" placeholder (which showed when the search box had been cleared before building).
  const topicName = cleanTopic(qValue) || cleanTopic(topic) || cons.slice(0, 2).map(c => c[0]).join(' & ') || 'these studies';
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
    hierarchy ? h('p', { class: 'meta' }, hierarchy.map(([d, n]) => `${d}: ${n}`).join(' · ') + '. Higher-level designs (reviews and randomised trials) carry more weight for causal questions; preprints are not yet peer reviewed.') : null,
    reportingProfile(M),
    landscape(M));

  // ---- what was studied (grid rebuilt from tags) ----
  const gridInt = M.gridInt || [], gridOut = M.gridOut || [], both = M.both;
  const mx = Math.max(1, ...gridInt.flatMap(i => gridOut.map(o => both(i, o))));
  const whatStudied = chapter('ch-studied', 'What was studied',
    h('p', { class: 'meta' }, 'Each study is tagged by the interventions and outcomes named in its text; a study can carry several tags. The grid shows how many studies link each pair — empty cells are untested combinations.'),
    gridInt.length && gridOut.length ? h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable matrix io-grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Intervention ↓ · Outcome →'), ...gridOut.map(o => h('th', {}, h('span', {}, o))))),
      h('tbody', {}, ...gridInt.map(i => h('tr', {}, h('th', {}, i), ...gridOut.map(o => { const n = both(i, o); return h('td', { class: n ? '' : 'zero', style: n ? `background:rgba(255,106,61,${0.15 + 0.85 * n / mx})` : '' }, n || '0'); })))))) : h('p', { class: 'meta' }, 'Not enough tagged interventions and outcomes to build the grid.'),
    outcomeProfiles(M));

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

  // ---- order every study: strongest designs first, then larger samples, then more recent ----
  const sampleN = x => { const m = (numbers(`${x.title}. ${x.abstract || ''}`).sample || []).join(' ').match(/\d[\d,]{1,6}/); return m ? +m[0].replace(/,/g, '') : 0; };
  const tierRank = d => { const i = TIERS.findIndex(t => t[1].test(d || '')); return i === -1 ? 9 : i; };
  const ranked = sel.slice().map(x => ({ x, n: sampleN(x) }));
  ranked.sort((a, b) => tierRank(a.x.design) - tierRank(b.x.design) || b.n - a.n || (+b.x.year || 0) - (+a.x.year || 0));

  // ---- a one-row-per-study characteristics table ----
  const tagsFor = (x, map) => (map || []).filter(([, re]) => re.test(`${x.title}. ${x.abstract || ''}`)).map(([l]) => l);
  const charTable = chapter('ch-table', 'Study characteristics at a glance',
    h('p', { class: 'meta' }, 'One row per study, in the same order as the profiles below: design, the sample size stated in the abstract, journal and year, and the interventions and outcomes tagged from its text.'),
    h('div', { class: 'matrixwrap' }, h('table', { class: 'arttable ch-chartable' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Study'), h('th', {}, 'Year'), h('th', {}, 'Design'), h('th', {}, 'n'), h('th', {}, 'Journal'), h('th', {}, 'Interventions'), h('th', {}, 'Outcomes'))),
      h('tbody', {}, ...ranked.map((o, i) => { const x = o.x, ti = tagsFor(x, M.intervMap).join(', '), to = tagsFor(x, M.outcMap).join(', ');
        return h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, h('a', { href: articleHref(x) }, (x.title || 'Untitled').slice(0, 72))), h('td', {}, x.year || '\u2013'), h('td', {}, x.design || '\u2013'), h('td', {}, o.n ? o.n.toLocaleString() : '\u2013'), h('td', {}, (x.journal || '\u2013').slice(0, 38)), h('td', {}, ti || '\u2013'), h('td', {}, to || '\u2013')); })))));

  // ---- per-study set statistics (for the "why it stands apart" comparison) ----
  const nAll = ranked.map(o => o.n).filter(n => n > 0).sort((a, b) => a - b);
  const yrAll = ranked.map(o => +o.x.year || 0).filter(Boolean);
  const stats = {
    total: sel.length,
    medianN: nAll.length ? nAll[Math.floor((nAll.length - 1) / 2)] : 0,
    maxN: nAll.length ? nAll[nAll.length - 1] : 0,
    minN: nAll.length ? nAll[0] : 0,
    nCount: nAll.length,
    maxYr: yrAll.length ? Math.max(...yrAll) : 0,
    minYr: yrAll.length ? Math.min(...yrAll) : 0,
    designCount: ranked.reduce((m, o) => { const d = o.x.design || 'Other / not stated'; m[d] = (m[d] || 0) + 1; return m; }, {}),
    bestTier: ranked.length ? Math.min(...ranked.map(o => tierRank(o.x.design))) : 9,
  };

  // ---- the ways a study differs from the rest of the selection (shared by the per-study "why it stands apart"
  // paragraph and the chapter-level distinctive map). Each item is measured against the set, never asserted. ----
  function distinctionsOf(x, tagsI, tagsO, AP) {
    const design = x.design || 'Other / not stated';
    const dl = design.toLowerCase();
    const myTier = tierRank(design);
    const n = sampleN(x);
    // Ordered most-individuating first (so the single-line distinct map leads with what is genuinely rare for this
    // study), with the "shares the top design tier" note LAST — it is a commonality when several studies share it.
    const d = [];
    if (stats.designCount[design] === 1) d.push(`it is the only ${dl} in the selection`);
    if (n && n === stats.maxN && stats.maxN > 0) d.push(`it reports the largest sample in the set (n=${n.toLocaleString()})`);
    else if (n && n === stats.minN && stats.nCount > 2) d.push(`it has the smallest stated sample here (n=${n.toLocaleString()})`);
    else if (n && stats.medianN && n >= 2 * stats.medianN) d.push(`its sample (n=${n.toLocaleString()}) is well above the set median of ${stats.medianN.toLocaleString()}`);
    if (+x.year && +x.year === stats.maxYr && stats.maxYr) d.push(`it is the most recent study in the set (${x.year})`);
    else if (+x.year && +x.year === stats.minYr && stats.maxYr !== stats.minYr) d.push(`it is the earliest here (${x.year}), part of the groundwork later work builds on`);
    const uniquePairs = [];
    for (const i of tagsI) for (const o of tagsO) { if (uniquePairs.length < 2 && M.both(i, o) === 1) uniquePairs.push(`${i} \u00d7 ${o}`); }
    if (uniquePairs.length) d.push(`it is the only study here to join ${uniquePairs.join(' and ')}`);
    if (AP.find(a => a[0] === 'Registered or pre-registered' && a[1])) d.push('it names a registration or pre-registration, which most abstracts here do not');
    if (AP.find(a => a[0] === 'Blinded' && a[1])) d.push('it reports blinding');
    if ((x.dbs || []).length >= 2) d.push(`it is indexed across ${x.dbs.length} databases (${x.dbs.join(', ')})`);
    if (x.preprint) d.push('it is a preprint \u2014 early, and not yet peer reviewed');
    if (stats.designCount[design] !== 1 && myTier === stats.bestTier && myTier <= 1) d.push(`it sits at the strongest design level present here (one of ${stats.designCount[design]} studies at this level)`);
    return d;
  }

  // ---- per-study narrative expansion (DETERMINISTIC). What the study contributes, why it stands apart in THIS set,
  // what a reader takes from it, and what it means for learning and (research / appraisal) execution. Every clause is
  // assembled from the study's own classified fields and its measured position among the selected studies — no claim
  // is invented, every quotable datum is its own, and nothing here is a clinical instruction (hard project rule). ----
  function studyExpansion(x, idx, S, N, AP, score, tagsI, tagsO) {
    const design = x.design || 'Other / not stated';
    const dl = design.toLowerCase();
    const myTier = tierRank(design);
    const n = sampleN(x);
    const lvl = LEVEL_NOTE[design] || 'Its design is not clear from the abstract, so read the full paper before relying on it.';

    const numBits = [...N.effects, ...N.ci, ...N.pvalues].slice(0, 5);
    const numClause = numBits.length
      ? `It backs its results with reported statistics (${numBits.join(', ')}), so a reader can weigh the size and precision of the effect, not just its direction.`
      : N.percents.length
        ? `It reports percentage results (${N.percents.slice(0, 3).join(', ')}) but no effect sizes or confidence intervals, so the magnitude is visible while its precision is not.`
        : 'The abstract gives no effect sizes, confidence intervals or p-values, so its results can be read for direction but not for magnitude or certainty.';

    const tagClause = (tagsI.length || tagsO.length)
      ? `It adds a study of ${tagsI.length ? tagsI.slice(0, 3).join(', ') : 'the topic'}${tagsO.length ? ` measured against ${tagsO.slice(0, 3).join(', ')}` : ''}.`
      : 'Its interventions and outcomes were not clearly tagged from the abstract, so its themes are best read from the full text.';
    const scoreClause = `On the eight reporting signals checked it shows ${score}/8${score >= 6 ? ', comparatively well reported for an abstract' : score <= 2 ? ', thin on the signals that mark a robust study' : ''}.`;
    const contribute = h('p', {}, h('b', {}, 'What it contributes. '), `Within this set of ${stats.total} studies, this ${dl} contributes ${myTier === 0 ? 'pooled, top-tier evidence' : myTier === 1 ? 'experimental, cause-and-effect evidence' : myTier === 2 ? 'evidence from people followed over time' : myTier <= 4 ? 'observational, snapshot-level evidence' : 'descriptive or lower-tier evidence'}. ${tagClause} ${numClause} ${scoreClause}`);

    const d = distinctionsOf(x, tagsI, tagsO, AP);
    const distinct = d.length
      ? h('p', {}, h('b', {}, 'Why it stands apart. '), `Against the other ${stats.total - 1} ${stats.total - 1 === 1 ? 'study' : 'studies'}, ${d.join('; ')}. Those are the specific reasons this record earns its own place in the set rather than reading as one of the crowd.`)
      : h('p', {}, h('b', {}, 'Why it stands apart. '), `It sits with the main body of the set rather than standing out on design, size or recency \u2014 it shares the dominant ${String(topDesign).toLowerCase()} approach and the common themes. Its value here is corroborative: it adds weight to what several studies report rather than opening a new line.`);

    const missing = AP.filter(a => !a[1]).map(a => a[0]).slice(0, 3);
    const take = h('p', {}, h('b', {}, 'What we take from it. '), `${lvl} ${missing.length ? `The abstract does not state ${missing.join(', ').toLowerCase()}, so treat those as unknowns to check in the full text rather than as faults.` : 'The abstract touches every reporting signal checked here.'} ${score <= 2 ? 'Given how little the abstract reports, lean on it lightly and read the paper before trusting the result.' : myTier >= 3 ? 'Read it for what it describes and the questions it raises, not as proof of cause and effect.' : 'At its tier it is a usable piece of evidence \u2014 the caveats are about certainty, not credibility.'}`);

    const earlyRead = idx <= Math.max(1, Math.ceil(stats.total * 0.25));
    const roleClause = earlyRead
      ? 'this is one to read early \u2014 a strong-design anchor the rest of the set can be weighed against'
      : myTier >= 3
        ? 'this is context rather than a cornerstone \u2014 read it after the reviews and trials, for its detail and the gaps it exposes'
        : 'this belongs in the middle of the reading order, after the pooled and experimental work and before the purely descriptive studies';
    const useClause = myTier <= 1
      ? 'Its design and reporting are concrete enough to cite and to model a further study on.'
      : 'Its design or reporting is limited enough that it works best as a pointer \u2014 a reason to look further \u2014 rather than a result to build on by itself.';
    const mean = h('p', {}, h('b', {}, 'What it means for learning and execution. '), `For learning the topic, ${roleClause}. It shows how ${tagsI.length ? tagsI[0] : 'this line of work'} has been studied${tagsO.length ? ` against ${tagsO[0]}` : ''}, and reading it alongside the others is where the understanding compounds. ${useClause} Because this is an abstract-level reading of ${dl} evidence, it informs understanding, appraisal and study planning \u2014 not clinical decisions; any application to care needs the full paper and professional judgement.`);

    return h('div', { class: 'ch-expand' }, h('h4', { class: 'ch-exp-h' }, 'In depth \u2014 what this study adds'), contribute, distinct, take, mean);
  }

  // ---- a full profile for each study: citation, design note, tags, quality checklist, structured abstract
  // (aim/methods/results/conclusion verbatim), reported numbers, the in-depth narrative, and the study's figures ----
  function studyProfile(x, idx) {
    const txt = `${x.title}. ${x.abstract || ''}`;
    const S = sections(x.abstract), N = numbers(txt), AP = appraisal(txt), score = AP.filter(a => a[1]).length;
    const key = /^PMC\d+$/i.test(x.inside || '') ? x.inside : null;
    const authors = (x.authors || []).filter(Boolean);
    const cite = [authors.slice(0, 3).join(', ') + (authors.length > 3 ? ' et al.' : ''), x.journal, x.year].filter(Boolean).join(' \u00b7 ');
    const tagsI = tagsFor(x, M.intervMap), tagsO = tagsFor(x, M.outcMap);
    const chips = [...N.sample, ...N.effects, ...N.ci, ...N.pvalues, ...N.percents].slice(0, 12);
    const figHost = h('div', { class: 'ch-study-figs' });
    if (key) figHost.append(h('div', { class: 'adv-figloading meta' }, h('span', { class: 'spinner' }), ' Loading this study\u2019s figures\u2026'));
    const prof = h('section', { class: 'ch-study', id: 'study-' + idx },
      h('h3', {}, `${idx}. `, h('a', { href: articleHref(x) }, x.title || 'Untitled')),
      cite ? h('p', { class: 'ch-cite' }, cite, x.doi ? h('span', { class: 'meta' }, ` \u00b7 doi:${x.doi}`) : null, (x.dbs && x.dbs.length) ? h('span', { class: 'meta' }, ` \u00b7 ${x.dbs.join(', ')}`) : null) : null,
      h('p', { class: 'meta' }, h('b', {}, x.design || 'Design not stated'), x.preprint ? ' \u00b7 preprint (not peer reviewed)' : '', ' \u2014 ', LEVEL_NOTE[x.design] || 'Design not classified from the abstract.'),
      (tagsI.length || tagsO.length) ? h('p', { class: 'ch-tags' }, tagsI.length ? h('span', {}, h('b', {}, 'Interventions: '), tagsI.join(', ')) : null, (tagsI.length && tagsO.length) ? ' \u00b7 ' : '', tagsO.length ? h('span', {}, h('b', {}, 'Outcomes: '), tagsO.join(', ')) : null) : null,
      h('div', { class: 'ch-quality' }, h('b', {}, `Quality signals ${score}/${AP.length}: `), h('ul', { class: 'checklist inline' }, ...AP.map(([k, v]) => h('li', { class: v ? 'yes' : 'no' }, `${v ? '\u2713' : '\u2013'} ${k}`)))),
      S.aim.length ? h('p', {}, h('b', {}, 'Aim. '), S.aim.slice(0, 2).join(' ')) : null,
      S.methods.length ? h('p', {}, h('b', {}, 'Methods. '), S.methods.slice(0, 3).join(' ')) : null,
      (S.results.length || keyFinding(x.abstract)) ? h('p', {}, h('b', {}, 'Results. '), S.results.length ? S.results.slice(0, 4).join(' ') : keyFinding(x.abstract)) : null,
      S.conclusion.length ? h('p', {}, h('b', {}, 'Conclusion. '), S.conclusion.slice(0, 2).join(' ')) : null,
      (!x.abstract) ? h('p', { class: 'meta' }, 'No abstract is available for this study \u2014 open the source to read it.') : null,
      chips.length ? h('p', { class: 'ch-nums' }, h('b', {}, 'Reported numbers: '), ...chips.map(v => h('span', { class: 'chip sm' }, v))) : null,
      studyExpansion(x, idx, S, N, AP, score, tagsI, tagsO),
      figHost);
    return { x, prof, figHost, key };
  }
  const profiles = ranked.map((o, i) => studyProfile(o.x, i + 1));
  const profilesCh = chapter('ch-profiles', 'Study-by-study profiles',
    h('p', { class: 'meta' }, 'Every selected study in full, strongest designs first. Each profile gives the citation, what kind of study it is and how far that design can be trusted, the interventions and outcomes it names, its quality signals, its aim / methods / results / conclusion quoted from the abstract, the numbers it reports, and \u2014 where the study is open access \u2014 its own figures.'),
    ...profiles.map(p => p.prof));

  // ---- figures gallery (overview), filled from the SAME fetch as the per-study figures ----
  const galleryGrid = h('div', { class: 'adv-figgrid' });
  const oa = profiles.filter(p => p.key);
  if (oa.length) galleryGrid.append(h('div', { class: 'adv-figloading meta' }, h('span', { class: 'spinner' }), ' Pulling figures from the open-access studies\u2026'));
  const figuresCh = chapter('ch-figures', 'Figures from the studies',
    h('p', { class: 'meta' }, 'A gallery of the authors\u2019 own figures from the open-access studies in this selection \u2014 each under the study\u2019s licence, with its caption and a link to the source. The same figures also sit inside each study\u2019s profile above. Not web images, not AI-generated.'),
    galleryGrid);
  (async () => {
    if (!oa.length) { galleryGrid.replaceChildren(h('p', { class: 'meta' }, 'None of the selected studies are open access with listed figure files. Open any study to view its figures.')); return; }
    let api, figmod;
    try { [api, figmod] = await Promise.all([import('./api.js'), import('./figures.js')]); }
    catch { oa.forEach(p => p.figHost.replaceChildren(h('p', { class: 'meta' }, 'Could not load the figure viewer.'))); galleryGrid.replaceChildren(); return; }
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('slow')), ms))]);
    const FETCH_CAP = 24, GAL_MAX = 12;
    const toFetch = oa.slice(0, FETCH_CAP);
    oa.slice(FETCH_CAP).forEach(p => p.figHost.replaceChildren(h('p', { class: 'meta' }, 'Open this study to view its figures.')));
    const results = await Promise.all(toFetch.map(p => withTimeout(api.getFullText(p.key), 15000).then(full => ({ p, full })).catch(() => ({ p, full: null }))));
    const galleryCards = [];
    for (const { p, full } of results) {
      const figs = (full?.figures || []).filter(f => f.href);
      if (!figs.length) { p.figHost.replaceChildren(h('p', { class: 'meta' }, full ? 'No figure files are listed for this open-access study.' : 'This study\u2019s full text could not be fetched just now.')); continue; }
      const cards = figs.slice(0, 4).map(f => h('figure', { class: 'adv-fig' }, figmod.figImg(p.key, f, 'adv-fig-img'),
        h('figcaption', { class: 'adv-fig-cap' }, h('b', { class: 'adv-fig-label' }, f.label || 'Figure'), f.caption ? h('span', {}, ' ' + f.caption) : null)));
      p.figHost.replaceChildren(h('div', { class: 'ch-fig-label meta' }, `Figures from this study (${figs.length})`), h('div', { class: 'adv-figrow' }, ...cards));
      for (const f of figs.slice(0, 2)) { if (galleryCards.length >= GAL_MAX) break;
        galleryCards.push(h('figure', { class: 'adv-fig' }, figmod.figImg(p.key, f, 'adv-fig-img'),
          h('figcaption', { class: 'adv-fig-cap' }, h('b', { class: 'adv-fig-label' }, f.label || 'Figure'), f.caption ? h('span', {}, ' ' + f.caption.slice(0, 160)) : null,
            h('span', { class: 'adv-fig-src' }, ' \u2014 ', h('a', { href: '#paper/' + encodeURIComponent(p.key) }, (p.x.title || p.key).slice(0, 70)), p.x.year ? ` (${p.x.year})` : '')))); }
    }
    galleryGrid.replaceChildren(galleryCards.length ? h('div', { class: 'adv-figrow' }, ...galleryCards) : h('p', { class: 'meta' }, 'The open-access studies don\u2019t list figure files yet \u2014 open any study to read it.'));
  })();

  const synthesisCh = chapter('ch-synthesis', 'Synthesis & interpretation', synthesis(M), h('div', { class: 'adv-two' }, strengths(M), limitations(M)));

  const directionsCh = chapter('ch-directions', 'Gaps & research directions', gaps(M), ideas(M), perspective(M));

  // Direction of a study's single headline sentence (verbatim keyword read; shared by the common-ground tally and the
  // combined-effects convergence counting). 'pos' = states benefit/improvement, 'nul' = states no clear difference,
  // 'other' = descriptive or too mixed to call. A tally aid, never a statistic.
  const DIR_POS = /\b(improv|reduc|benefit|effective|efficac|favou?r|\bbetter\b|greater (?:improvement|gain|increase)|increase[sd]?\b[^.]{0,30}\b(?:strength|function|performance|range|mobility)|decreas[^.]{0,30}\b(?:pain|symptom|risk|disability))/i;
  const DIR_NUL = /\b(no (?:significant |statistically )?(?:difference|effect|change|benefit|association)|not (?:statistically )?significant|did not (?:differ|improve|change|reduce)|similar (?:between|across|in both)|no clear)/i;
  const dirOf = x => { const s = keyFinding(x.abstract) || ''; return DIR_NUL.test(s) ? 'nul' : DIR_POS.test(s) ? 'pos' : 'other'; };

  // ---- what the studies COMMONLY state: shared themes, the interventions/outcomes that recur, the direction their
  // headline sentences point, and the reporting gaps they share. A tally of what the abstracts say — NOT a pooled
  // statistical effect (deterministic; keyword reading of verbatim headline sentences, clearly labelled as such). ----
  const commonGroundCh = (() => {
    const total = sel.length;
    let pos = 0, nul = 0, other = 0;
    const tierPos = {}, tierTot = {};
    let reg = 0, bl = 0, es = 0;
    for (const o of ranked) {
      const dir = dirOf(o.x);
      const t = tierOf(o.x.design);
      tierTot[t] = (tierTot[t] || 0) + 1;
      if (dir === 'nul') nul++;
      else if (dir === 'pos') { pos++; tierPos[t] = (tierPos[t] || 0) + 1; }
      else other++;
      const ap = appraisal(`${o.x.title}. ${o.x.abstract || ''}`);
      if (ap.find(a => a[0] === 'Registered or pre-registered' && a[1])) reg++;
      if (ap.find(a => a[0] === 'Blinded' && a[1])) bl++;
      if (ap.find(a => a[0] === 'Effect size or confidence interval' && a[1])) es++;
    }
    const stated = pos + nul;
    const strongTiers = ['Systematic reviews & meta-analyses', 'Randomised trials'];
    const sTot = strongTiers.reduce((a, t) => a + (tierTot[t] || 0), 0);
    const sPos = strongTiers.reduce((a, t) => a + (tierPos[t] || 0), 0);
    return chapter('ch-common', 'What the studies commonly state',
      h('p', { class: 'meta' }, 'The common ground across the whole selection: the themes they share, the interventions and outcomes that recur, the direction their headline sentences point, and the reporting gaps they have in common. This counts what the abstracts say \u2014 it is not a pooled statistical effect.'),
      h('h3', {}, 'Shared themes'),
      cons.length ? h('p', {}, `The idea that returns most across the ${total} studies is \u201c${cons[0][0]}\u201d (${cons[0][1]} stud${cons[0][1] === 1 ? 'y' : 'ies'})${cons[1] ? `, then ${cons.slice(1, 5).map(c => `\u201c${c[0]}\u201d (${c[1]})`).join(', ')}` : ''}. These are the words the abstracts keep using, so they mark what this set is mostly about.`) : h('p', { class: 'meta' }, 'No single theme recurs across enough abstracts to stand out.'),
      h('h3', {}, 'Interventions and outcomes in common'),
      h('p', {}, `${interv.length ? `The interventions studied most often are ${interv.slice(0, 3).map(i => `${String(i[0]).toLowerCase()} (${i[1]})`).join(', ')}.` : 'No one intervention dominates the set.'} ${outc.length ? `The outcomes measured most often are ${outc.slice(0, 3).map(oo => `${String(oo[0]).toLowerCase()} (${oo[1]})`).join(', ')}.` : 'Outcomes are spread thinly.'} ${topI && topO ? `The pairing the set returns to most is ${String(topI).toLowerCase()} measured against ${String(topO).toLowerCase()}.` : ''}`),
      h('h3', {}, 'Which way the headline findings point'),
      h('p', {}, `Reading the single headline sentence of each study: ${pos} of ${total} report a beneficial or positive direction, ${nul} report no clear difference, and ${other} are descriptive or too mixed to call. ${stated ? `Of the ${stated} that state a clear direction, ${Math.round(100 * pos / stated)}% lean positive` : 'Few state a direction clearly enough to tally'}${sTot ? `; among the ${sTot} systematic review${sTot === 1 ? '' : 's'} and randomised trial${sTot === 1 ? '' : 's'} here, ${sPos} point positive \u2014 ${sPos === sTot && sTot > 0 ? 'a consistent signal at the top of the hierarchy' : sPos * 2 >= sTot ? 'a mostly positive but not unanimous signal' : 'a notably mixed picture even among the strongest designs'}` : ''}.`),
      h('p', { class: 'meta' }, 'This is a keyword reading of each abstract\u2019s main sentence \u2014 a tally of the directions stated, not a meta-analysis. A study counted \u201cpositive\u201d may still carry caveats in its full text, and \u201cno clear difference\u201d is not the same as \u201cno effect\u201d.'),
      h('h3', {}, 'What they share \u2014 and what they commonly leave out'),
      h('p', {}, `Across the set, ${reg}/${total} abstracts mention a registration or pre-registration, ${bl}/${total} mention blinding, and ${es}/${total} report an effect size or confidence interval. ${es * 2 < total ? 'So the most common missing piece is a stated effect size \u2014 most abstracts give a direction without its magnitude or precision.' : 'Effect sizes are reported more often than registration or blinding across this set.'} ${M.samplesStat ? `The typical study is mid-sized: the median stated sample is ${Math.round(M.samplesStat.med).toLocaleString()} (range ${Math.round(M.samplesStat.min).toLocaleString()}\u2013${Math.round(M.samplesStat.max).toLocaleString()}).` : ''}`));
  })();

  // ---- COMBINING the studies: what subsets say together, each cited by profile number (#1, #2 …). Deterministic
  // vote-counting across the intervention→outcome pairs and design tiers the studies share — the combined stated
  // sample and how far they agree, NOT a pooled effect size or a meta-analysis (hard rule: no fabricated statistics). ----
  const combinedCh = (() => {
    const tagged = ranked.map((o, i) => ({ x: o.x, idx: i + 1, n: o.n, I: tagsFor(o.x, M.intervMap), O: tagsFor(o.x, M.outcMap), dir: dirOf(o.x) }));
    const cite = ms => ms.map((t, k) => h('span', {}, k ? ', ' : '', h('a', { href: '#study-' + t.idx, onclick: e => { e.preventDefault(); document.getElementById('study-' + t.idx)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, '#' + t.idx)));
    const convergence = members => {
      const stated = members.filter(m => m.dir !== 'other');
      const pos = stated.filter(m => m.dir === 'pos').length, nul = stated.filter(m => m.dir === 'nul').length;
      const agree = stated.length ? Math.max(pos, nul) / stated.length : 0;
      if (!stated.length) return { label: 'descriptive', cls: '', lead: 'the studies describe rather than state a clear direction' };
      if (pos > nul && agree >= 0.8 && members.length >= 3) return { label: 'strong convergence \u2014 benefit', cls: 'ok', lead: `${pos} of the ${stated.length} that state a direction point to benefit` };
      if (pos > nul && members.length >= 2) return { label: 'moderate convergence \u2014 benefit', cls: 'ok', lead: `${pos} of ${stated.length} point to benefit` };
      if (nul > pos) return { label: 'convergence \u2014 no clear effect', cls: '', lead: `${nul} of ${stated.length} report no clear difference` };
      return { label: 'divided', cls: 'warn', lead: `the direction is split (${pos} benefit, ${nul} no clear difference)` };
    };
    const combos = [];
    for (const i of gridInt) for (const o of gridOut) {
      const members = tagged.filter(t => t.I.includes(i) && t.O.includes(o));
      if (members.length >= 2) combos.push({ i, o, members, strong: members.filter(m => tierRank(m.x.design) <= 1).length, conv: convergence(members) });
    }
    combos.sort((a, b) => b.members.length - a.members.length || b.strong - a.strong);
    const top = combos.slice(0, 8);
    const strongSet = tagged.filter(t => tierRank(t.x.design) <= 1);
    const strongConv = convergence(strongSet);
    // If almost every abstract that states a direction states a positive one, "convergence" reflects how review and
    // trial abstracts are written (benefit is the usual framed result) at least as much as a real effect — say so.
    const allStated = tagged.filter(t => t.dir !== 'other');
    const allPos = allStated.filter(t => t.dir === 'pos').length;
    const positivityCaveat = allStated.length >= 4 && allPos / allStated.length >= 0.85;
    return chapter('ch-combined', 'Combining the studies \u2014 what they say together',
      h('p', { class: 'meta' }, 'What the selected studies say when read together rather than one at a time: grouped by the intervention and outcome they share, then by design tier. Each grouping cites its studies by profile number (#1, #2 \u2026 \u2014 click to jump) and says how many are systematic reviews or randomised trials and how far they agree. This is convergence counting across the abstracts \u2014 not a pooled statistical effect or a meta-analysis; sample sizes are not summed, because the set mixes reviews (which report study counts) with primary studies.'),
      positivityCaveat ? h('p', { class: 'ch-caveat' }, h('b', {}, 'Read the agreement with care. '), `Across this selection, ${allPos} of the ${allStated.length} studies that state a direction state a positive one. When nearly every headline is positive, \u201cconvergence\u201d reflects how trial and review abstracts are written \u2014 benefit is usually the framed result \u2014 at least as much as a true effect. It means the abstracts agree, not that the effect is large or certain.`) : null,
      h('h3', {}, 'The strongest-studied combinations'),
      top.length ? h('div', { class: 'ch-combos' }, ...top.map(c => h('div', { class: 'ch-combo' },
        h('p', {}, h('b', {}, `${cap(c.i)} \u2192 ${c.o}. `),
          'Combining ', h('b', {}, String(c.members.length)), ' studies (', ...cite(c.members), ')',
          c.strong ? `, of which ${c.strong} ${c.strong === 1 ? 'is a review or randomised trial' : 'are reviews or randomised trials'}` : '',
          ': ', c.conv.lead, ' \u2014 ', h('span', { class: 'ch-conv ' + c.conv.cls }, c.conv.label), '.'))))
        : h('p', { class: 'meta' }, 'No intervention\u2013outcome pairing is shared by two or more studies in this selection, so there is nothing to combine beyond the whole-set reading above.'),
      h('h3', {}, 'Combining by evidence tier'),
      strongSet.length >= 2
        ? h('p', {}, `Read together, the ${strongSet.length} strongest-design studies (systematic reviews and randomised trials: `, ...cite(strongSet), `) give ${strongConv.lead} \u2014 `, h('span', { class: 'ch-conv ' + strongConv.cls }, strongConv.label), '. That is the most weight-bearing combination in the set, because its studies sit highest in the evidence hierarchy.')
        : h('p', { class: 'meta' }, 'There are fewer than two top-tier (review or randomised) studies here, so the most weight-bearing layer is thin \u2014 read the strongest single studies in the pathway below.'),
      h('h3', {}, 'Other combinations you can read'),
      h('p', {}, `Any subset of these ${sel.length} studies can be read together the same way \u2014 pick an intervention or outcome from the grid in \u201cWhat was studied\u201d, or a design tier, and the studies tagged with it form a combination. ${combos.length > top.length ? `${combos.length - top.length} further shared pairing${combos.length - top.length === 1 ? '' : 's'} sit below the top ${top.length} shown here.` : ''} The more studies a combination holds, the more of them are reviews or trials, and the more they agree, the more weight it carries.`),
      h('p', { class: 'meta' }, 'How to read \u201cimpact\u201d here: it is how many studies a grouping holds, how many are higher-tier designs, and how consistently their headline sentences point the same way \u2014 not an effect size. Vote-counting can mislead when studies differ in quality or size, so weigh each combination by the designs shown, and read the primary papers before drawing a conclusion.'));
  })();

  // ---- distinctive: the outliers of the whole set, then a one-line "what sets it apart" for every study ----
  const distinctMap = h('div', { class: 'ch-distinct-map' },
    h('h3', {}, 'What makes each study distinct'),
    h('p', { class: 'meta' }, 'One line per study \u2014 its single most distinguishing feature against the rest of the selection. The full reasoning sits in each study\u2019s profile above.'),
    h('ol', { class: 'ch-ul' }, ...ranked.map(o => {
      const x = o.x, ap = appraisal(`${x.title}. ${x.abstract || ''}`), ti = tagsFor(x, M.intervMap), to = tagsFor(x, M.outcMap);
      const dd = distinctionsOf(x, ti, to, ap);
      return h('li', {}, h('a', { href: articleHref(x) }, (x.title || 'Untitled').slice(0, 80)), h('span', { class: 'meta' }, ' \u2014 ' + (dd[0] ? cap(dd[0]) : 'sits with the main body of the set; corroborative rather than distinctive')));
    })));
  const distinctiveCh = chapter('ch-distinctive', 'What’s distinctive here',
    h('p', {}, 'Two readings of distinctiveness: the outliers of the whole set first, then a line for every study saying what sets it apart. \u201cDistinct\u201d here means measured against this selection \u2014 a different design, a larger or smaller sample, a newer or older date, the only study to join a given intervention and outcome, or a reporting signal the others lack.'),
    uniqueness(M),
    distinctMap);

  // ---- conclusion (deterministic restatement) ----
  const conclusionCh = chapter('ch-conclusion', 'Conclusion',
    h('p', {}, `This reading of ${sel.length} studies on ${cap(topicName)} shows ${M.concentration ? `a field clustered on “${M.concentration}”` : 'a spread of lines of enquiry'}, built mostly on ${topDesign.toLowerCase()}${strong ? `, with ${strong} higher-level stud${strong === 1 ? 'y' : 'ies'} to anchor it` : ' with little higher-level evidence so far'}. ${topI && topO ? `The best-studied pairing is ${topI.toLowerCase()} for ${topO.toLowerCase()}; several intervention–outcome combinations remain untested.` : ''}`),
    h('p', {}, `Where the strongest designs and the observational studies point the same way, confidence is higher; where they diverge, those are the questions to read most carefully. ${M.pre ? `Treat the ${M.pre} preprint${M.pre === 1 ? '' : 's'} with extra caution — not yet peer reviewed.` : ''}`),
    h('p', { class: 'meta' }, 'This conclusion restates what the set reports; it is not a judgement on whether the findings are correct. Read the primary papers before acting on anything here.'));

  // ---- recommendations & pathway (reading guidance, not clinical advice); reuses the ranked order above ----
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
  const chapterList = [front, introduction, methods, evidenceBase, charTable, whatStudied, findingsCh, commonGroundCh, combinedCh, profilesCh, figuresCh, synthesisCh, directionsCh, distinctiveCh, conclusionCh, pathway, refsCh];
  // Chapters are created in a different order than they are displayed (the table and profiles are built late because
  // they reuse the ranking), so renumber the badges to match the reading order.
  chapterList.filter(c => c.id).forEach((c, i) => { const n = c.querySelector('.ch-n'); if (n) n.textContent = String(i + 1); });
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
  const reopenLink = '#hub?q=' + encodeURIComponent(topicName);
  const saveIt = async () => { await awaitChapterImages(doc, 12000); return saveChapterToLibrary(doc, title, reopenLink); };
  const libBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
    const old = libBtn.textContent; libBtn.disabled = true; libBtn.textContent = 'Saving…';
    try { const { stored } = await saveIt(); libBtn.textContent = stored ? '✓ Saved to My Library' : '✓ Saved'; toast('Saved this chapter to My Library'); setTimeout(() => { libBtn.textContent = old; libBtn.disabled = false; }, 2600); }
    catch (e) { alert('Could not save to Library: ' + e.message); libBtn.textContent = old; libBtn.disabled = false; }
  } }, '⭐ Save to My Library');
  const actions = h('div', { class: 'ch-actions' },
    printBtn,
    wordBtn,
    libBtn,
    typeof ctx.onClose === 'function' ? h('button', { class: 'btn small ghost', type: 'button', onclick: ctx.onClose }, '✕ Close chapter') : null);

  const toc = h('nav', { class: 'ch-toc' }, h('div', { class: 'ch-toc-h' }, 'Chapters'), h('ol', {}, ...tocItems), actions);
  const doc = h('article', { class: 'chapterdoc' }, ...chapterList);
  const root = h('div', { class: 'ch-wrap' }, toc, doc);
  // Expose the exports so a caller (e.g. the Advanced banner's "Save as PDF" / "Download as Word" buttons) can
  // trigger them directly, without the reader having to find the buttons inside the chapter's table of contents.
  root.exportPDF = printIt;
  root.exportWord = async () => { await awaitChapterImages(doc, 12000); return downloadWord(doc, title); };
  root.saveToLibrary = saveIt;
  return root;
}
