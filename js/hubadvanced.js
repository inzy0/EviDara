// Research hub — Advanced synthesis layer. A deterministic, complementary read of the SELECTED studies that goes
// beyond the charts: an executive synthesis, strengths, limitations, evidence gaps, templated research ideas, a fresh
// angle, what's distinctive, figures from the open-access studies, a formatted reference list, and a learning layer
// (flip-card takeaways + a "read these first" path). HARD RULE (same as the rest of the hub): nothing here is AI-
// generated. Every line restates counts, metadata or verbatim text from the selected studies — it is a map of the set,
// not an interpretation, and never the authors' conclusions. The only language model in the hub is the Talk box.
import { h } from './util.js';
import { articleHref } from './art.js';

const pct = (part, whole) => whole ? Math.round((part / whole) * 100) : 0;
const authorsLine = x => {
  const a = x.authors || [];
  if (!a.length) return '';
  return a.slice(0, 3).join(', ') + (a.length > 3 ? ', et al.' : '');
};
const sampleOf = x => {
  const m = String(`${x.title}. ${x.abstract || ''}`).match(/\b(?:n\s*=\s*|sample of\s+|enrol+ed\s+|included\s+|randomi[sz]ed\s+|total of\s+)(\d[\d,]{2,7})\b/i);
  return m ? +m[1].replace(/,/g, '') : null;
};
const DESIGN_RANK = ['Systematic review / meta-analysis', 'Randomised trial', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey'];
const rankOf = d => { const i = DESIGN_RANK.indexOf(d); return i === -1 ? 9 : i; };
const cleanTopic = t => String(t || '').replace(/[()"]/g, ' ').replace(/\bAND\b|\bOR\b/g, ' ').replace(/\s+/g, ' ').trim();

// A small titled card wrapper used throughout the advanced layer.
const advCard = (icon, title, lead, ...kids) => h('section', { class: 'adv-card' },
  h('h4', { class: 'adv-h' }, h('span', { class: 'adv-ic' }, icon), title),
  lead ? h('p', { class: 'adv-lead' }, lead) : null, ...kids);

// Derived metrics shared by the advanced layer and the combined-study chapter (so nothing is counted twice).
export function computeAdvCtx({ sel, cons }) {
  const pre = sel.filter(x => x.preprint).length;
  const withAbs = sel.filter(x => x.abstract).length;
  const samples = sel.map(sampleOf).filter(n => n && n >= 3 && n <= 5e6);
  const samplesStat = samples.length ? (() => { const s = [...samples].sort((a, b) => a - b); const mean = samples.reduce((x, y) => x + y, 0) / samples.length; const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; return { n: samples.length, mean, med, min: s[0], max: s.at(-1) }; })() : null;
  const recentShare = sel.filter(x => +x.year >= new Date().getFullYear() - 5).length / sel.length;
  const dbSpread = new Set(sel.flatMap(x => x.dbs || [])).size;
  const concentration = cons[0] && cons[0][1] >= Math.max(3, sel.length * 0.5) ? cons[0][0] : null;
  const qsignalGaps = {
    registered: sel.filter(x => !/regist/i.test(`${x.title}. ${x.abstract || ''}`)).length,
    blinded: sel.filter(x => !/blind|mask/i.test(`${x.title}. ${x.abstract || ''}`) && /randomi/i.test(x.design || '')).length,
  };
  return { pre, withAbs, samples, samplesStat, recentShare, dbSpread, concentration, qsignalGaps };
}

// ---- Executive synthesis: a readable paragraph assembled from the counts (restating, not interpreting) ----
export function synthesis({ sel, designs, years, journals, strong, cons, interv, outc, pre, withAbs }) {
  const span = years.length ? `${years[0][0]}–${years.at(-1)[0]}` : 'an unstated span';
  const topDesign = designs[0] ? designs[0][0] : 'mixed designs';
  const topI = interv[0] ? interv[0][0] : null, topO = outc[0] ? outc[0][0] : null;
  const lines = [
    `This set holds ${sel.length} selected studies published across ${span}, drawn from ${journals.length} journal${journals.length === 1 ? '' : 's'}. ${withAbs} carry a readable abstract.`,
    `The design mix leans to ${topDesign.toLowerCase()} (${designs[0]?.[1] || 0} of ${sel.length}). ${strong} ${strong === 1 ? 'study is' : 'studies are'} at the top of the evidence hierarchy (a systematic review/meta-analysis or a randomised trial)${pre ? `, and ${pre} ${pre === 1 ? 'is a preprint not yet peer reviewed' : 'are preprints not yet peer reviewed'}` : ''}.`,
    (topI || topO) ? `Most work centres on ${topI ? `the “${topI}” family of interventions` : 'a mix of interventions'}${topO ? ` and the “${topO}” outcome` : ''}; the recurring ideas are ${cons.slice(0, 5).map(c => c[0]).join(', ')}.` : null,
  ].filter(Boolean);
  return advCard('🧭', 'Executive synthesis', 'Assembled from the figures above — a map of this evidence set, in plain words. Every number is counted from the selected studies; nothing is inferred by AI.',
    ...lines.map(l => h('p', {}, l)));
}

// ---- Strengths: each bullet pinned to a number ----
export function strengths({ sel, designs, strong, recentShare, samplesStat, dbSpread, withAbs }) {
  const b = [];
  if (strong) b.push(`${strong} higher-level stud${strong === 1 ? 'y (review or randomised trial)' : 'ies (reviews or randomised trials)'} anchor the set — the strongest designs for causal questions.`);
  if (recentShare >= 0.4) b.push(`${Math.round(recentShare * 100)}% were published in the last five years, so the picture is current.`);
  if (samplesStat && samplesStat.med >= 100) b.push(`Median reported sample size is ${Math.round(samplesStat.med).toLocaleString()} — several studies are reasonably powered.`);
  if (dbSpread >= 3) b.push(`Evidence is confirmed across ${dbSpread} databases, so the set is not tied to one index.`);
  if (pct(withAbs, sel.length) >= 80) b.push(`${pct(withAbs, sel.length)}% have an abstract to read, so this synthesis sees most of the set.`);
  const multiDb = sel.filter(x => (x.dbs || []).length >= 2).length;
  if (multiDb) b.push(`${multiDb} stud${multiDb === 1 ? 'y was' : 'ies were'} found in two or more databases independently.`);
  if (!b.length) b.push('No standout structural strengths — treat this as an early or narrow evidence base and read each study on its own merits.');
  return advCard('💪', 'Strengths of this evidence base', null, h('ul', { class: 'adv-list good' }, ...b.map(x => h('li', {}, x))));
}

// ---- Limitations: honest caveats, each from a count ----
export function limitations({ sel, designs, pre, samples, samplesStat, qsignalGaps, recentShare, concentration }) {
  const b = [];
  if (pre) b.push(`${pre} of ${sel.length} ${pre === 1 ? 'is a preprint' : 'are preprints'} — not yet peer reviewed; weigh them cautiously.`);
  const smallN = samples.filter(n => n < 50).length;
  if (smallN) b.push(`${smallN} stud${smallN === 1 ? 'y reports' : 'ies report'} a sample under 50 — small studies are less precise and more prone to chance findings.`);
  if (samplesStat && samplesStat.n < sel.length) b.push(`${sel.length - samplesStat.n} stud${sel.length - samplesStat.n === 1 ? 'y does' : 'ies do'} not state a sample size in the abstract, so power can't be judged for ${sel.length - samplesStat.n} of ${sel.length}.`);
  if (designs.length === 1) b.push(`Every study shares one design (${designs[0][0]}), so the set can't be triangulated across design types.`);
  else if (designs[0] && pct(designs[0][1], sel.length) >= 70) b.push(`${pct(designs[0][1], sel.length)}% are ${designs[0][0].toLowerCase()} — one design dominates, which limits cross-design triangulation.`);
  if (qsignalGaps.registered) b.push(`${qsignalGaps.registered} stud${qsignalGaps.registered === 1 ? 'y does' : 'ies do'} not mention trial registration in the abstract (it may still be registered — check the paper).`);
  if (qsignalGaps.blinded) b.push(`Blinding is not mentioned in ${qsignalGaps.blinded} abstract${qsignalGaps.blinded === 1 ? '' : 's'} — a possible source of bias to verify in the methods.`);
  if (recentShare < 0.3) b.push(`Only ${Math.round(recentShare * 100)}% are from the last five years, so some findings may be dated.`);
  if (concentration) b.push(`The ideas cluster tightly around “${concentration}”, so this set may under-represent competing framings.`);
  b.push('Everything here is read from titles and abstracts, not full texts — a signal for appraisal, never a substitute for reading the papers.');
  return advCard('⚠️', 'Limitations & caveats', null, h('ul', { class: 'adv-list warn' }, ...b.map(x => h('li', {}, x))));
}

// ---- Evidence gaps: intervention×outcome empty cells + unpaired tags ----
export function gaps({ gridInt, gridOut, both, interv, outc }) {
  const empties = [];
  for (const i of gridInt) for (const o of gridOut) if (both(i, o) === 0) empties.push([i, o]);
  const thinO = outc.filter(([, n]) => n === 1).map(x => x[0]);
  const items = [];
  empties.slice(0, 10).forEach(([i, o]) => items.push(h('li', {}, 'No selected study links ', h('b', {}, i), ' with ', h('b', {}, o), '.')));
  if (thinO.length) items.push(h('li', {}, 'Rarely measured outcome', thinO.length === 1 ? '' : 's', ': ', h('b', {}, thinO.join(', ')), ' — appears in only one study each.'));
  if (!items.length) items.push(h('li', {}, 'No obvious intervention × outcome gap in this set — the common pairs are all covered. Widen the selection to surface new gaps.'));
  return advCard('🕳️', 'Evidence gaps', 'Intervention–outcome pairs that no selected study tests, and outcomes barely measured. Straight from the tags — real openings, not predictions.',
    h('ul', { class: 'adv-list' }, ...items));
}

// ---- Research ideas: templated PICO questions from the top gaps (clearly prompts, not findings) ----
export function ideas({ gridInt, gridOut, both, topic, interv, outc, designs }) {
  const pop = cleanTopic(topic) || 'the population studied here';
  const hardToRandomise = i => /surg|operat|device/i.test(i);
  const empties = [];
  for (const i of gridInt) for (const o of gridOut) if (both(i, o) === 0) empties.push([i, o]);
  // if no empty cells, seed from the single most common intervention × a thin outcome
  const seeds = empties.length ? empties.slice(0, 4)
    : (interv.slice(0, 2).flatMap(i => outc.slice(-2).map(o => [i[0], o[0]])));
  const cards = seeds.slice(0, 4).map(([i, o], k) => {
    const design = hardToRandomise(i) ? 'a prospective cohort or pragmatic trial' : 'a randomised controlled trial';
    const comp = /education|advice|nutrition/i.test(i) ? 'usual care' : 'an active comparator or usual care';
    return h('div', { class: 'adv-idea' },
      h('div', { class: 'adv-idea-q' }, h('span', { class: 'adv-idea-n' }, 'Q' + (k + 1)),
        `In ${pop}, does `, h('b', {}, i.toLowerCase()), ` improve `, h('b', {}, o.toLowerCase()), ` compared with ${comp}?`),
      h('div', { class: 'adv-pico' },
        h('span', {}, h('b', {}, 'P '), pop),
        h('span', {}, h('b', {}, 'I '), i),
        h('span', {}, h('b', {}, 'C '), comp),
        h('span', {}, h('b', {}, 'O '), o),
        h('span', {}, h('b', {}, 'Design '), design)),
      h('div', { class: 'adv-idea-go' },
        h('a', { class: 'btn small ghost', href: '#builder?q=' + encodeURIComponent(`${i} for ${o} in ${pop}`) }, 'Open in Idea builder →'),
        h('a', { class: 'btn small ghost', href: '#map/picos/' + encodeURIComponent(cleanTopic(topic) || i) }, 'Map the evidence ↗')));
  });
  return advCard('💡', 'Research ideas from the gaps', 'Question templates built mechanically from the empty pairs above — starting points to refine, not claims. Each is a PICO scaffold you can carry into the Idea builder or a Mind tree.',
    h('div', { class: 'adv-ideas' }, ...cards));
}

// ---- A fresh angle: momentum + concentration + a reframe suggestion ----
export function perspective({ years, sel, designs, interv, outc, journals, concentration }) {
  const byYear = new Map(); years.forEach(([y, n]) => byYear.set(+y, n));
  const yrs = [...byYear.keys()].sort((a, b) => a - b);
  let momentum = null;
  if (yrs.length >= 4) {
    const mid = yrs[Math.floor(yrs.length / 2)];
    const early = yrs.filter(y => y < mid).reduce((s, y) => s + byYear.get(y), 0);
    const late = yrs.filter(y => y >= mid).reduce((s, y) => s + byYear.get(y), 0);
    momentum = late > early * 1.3 ? 'growing — more of this work is recent than historic'
      : early > late * 1.3 ? 'cooling — output was higher earlier than lately'
        : 'steady — output is fairly even across the span';
  }
  const b = [];
  if (momentum) b.push(`Momentum looks ${momentum}.`);
  if (concentration) b.push(`The field clusters on “${concentration}”. A complementary move: deliberately read the few studies that sit outside that cluster — they often carry the newest angle.`);
  if (designs.length >= 2 && designs[0]) b.push(`Try re-reading the set grouped by outcome instead of intervention (the “What was studied” grid flips this view) — gaps look different from the outcome side.`);
  const soloJournals = journals.filter(([, n]) => n === 1).length;
  if (soloJournals >= Math.max(3, journals.length * 0.6)) b.push(`${soloJournals} journals contribute a single study each — the conversation is spread wide, not concentrated in a few venues.`);
  b.push('Triangulate: where the strongest designs and the observational studies agree, confidence rises; where they diverge, that disagreement is the most interesting place to read next.');
  return advCard('🔭', 'A fresh angle', 'Complementary ways to look at the same set — not a conclusion, a prompt for the next read.',
    h('ul', { class: 'adv-list' }, ...b.map(x => h('li', {}, x))));
}

// ---- What's distinctive: outliers that make this set its own ----
export function uniqueness({ sel, designs, journals }) {
  const withN = sel.map(x => ({ x, n: sampleOf(x) })).filter(o => o.n);
  const biggest = withN.sort((a, b) => b.n - a.n)[0];
  const withYear = sel.filter(x => +x.year);
  const newest = withYear.slice().sort((a, b) => +b.year - +a.year)[0];
  const oldest = withYear.slice().sort((a, b) => +a.year - +b.year)[0];
  const rareDesign = [...designs].sort((a, b) => a[1] - b[1])[0];
  const rareStudy = rareDesign && rareDesign[1] <= 2 ? sel.find(x => x.design === rareDesign[0]) : null;
  const row = (label, x, extra) => x ? h('li', {}, h('b', {}, label + ': '), h('a', { href: articleHref(x) }, (x.title || 'Untitled').slice(0, 90)), extra ? h('span', { class: 'meta' }, ' — ' + extra) : null) : null;
  const items = [
    biggest ? row('Largest study', biggest.x, `n ≈ ${biggest.n.toLocaleString()}`) : null,
    newest ? row('Most recent', newest, newest.year) : null,
    oldest && oldest !== newest ? row('Earliest', oldest, oldest.year) : null,
    rareStudy ? row('Rarest design here', rareStudy, rareDesign[0] + ` · only ${rareDesign[1]} in the set`) : null,
  ].filter(Boolean);
  const multiDb = sel.filter(x => (x.dbs || []).length >= 2);
  if (multiDb.length) items.push(h('li', {}, h('b', {}, 'Cross-indexed: '), `${multiDb.length} stud${multiDb.length === 1 ? 'y appears' : 'ies appear'} in several databases at once — the best-indexed work here.`));
  if (!items.length) items.push(h('li', {}, 'No strong outliers — the set is fairly uniform in size, age and design.'));
  return advCard('✨', 'What’s distinctive here', 'The outliers that give this set its character — the biggest, newest, oldest and rarest, each a quick way in.',
    h('ul', { class: 'adv-list' }, ...items));
}

// ---- Figures from the open-access studies (same PMC OA pipeline the paper page uses; no web-scrape, no AI) ----
export function figuresSection(sel) {
  const seen = new Set(); const studies = [];
  for (const x of sel) {
    const key = /^PMC\d+$/i.test(x.inside || '') ? x.inside : null;
    if (!key || seen.has(key)) continue;
    seen.add(key); studies.push({ key, title: x.title, year: x.year, journal: x.journal });
    if (studies.length >= 12) break;
  }
  if (!studies.length) return null;
  const grid = h('div', { class: 'adv-figgrid' }, h('div', { class: 'adv-figloading meta' }, h('span', { class: 'spinner' }), ' Pulling figures from the open-access studies…'));
  const sec = advCard('📷', 'Figures from the open-access studies', 'Figures from the open-access studies in this selection, each with its own caption from the paper and a link to its source — the authors’ figures under each study’s open-access licence, not web images and not AI-generated.', grid);
  (async () => {
    let api, figmod;
    try { [api, figmod] = await Promise.all([import('./api.js'), import('./figures.js')]); }
    catch { grid.replaceChildren(h('p', { class: 'meta' }, 'Could not load the figure viewer.')); return; }
    const MAX_FIGS = 9, PER_STUDY = 3, MAX_STUDIES = 8;
    const pick = studies.slice(0, MAX_STUDIES);
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), ms))]);
    const results = await Promise.all(pick.map(s => withTimeout(api.getFullText(s.key), 15000).then(full => ({ s, full })).catch(() => ({ s, full: null }))));
    const cards = [];
    for (const { s, full } of results) {
      if (cards.length >= MAX_FIGS) break;
      for (const f of (full?.figures || []).filter(f => f.href).slice(0, PER_STUDY)) {
        if (cards.length >= MAX_FIGS) break;
        cards.push(h('figure', { class: 'adv-fig' }, figmod.figImg(s.key, f, 'adv-fig-img'),
          h('figcaption', { class: 'adv-fig-cap' },
            h('b', { class: 'adv-fig-label' }, f.label || 'Figure'),
            f.caption ? h('span', {}, ' ' + f.caption) : null,
            h('span', { class: 'adv-fig-src' }, ' — ', h('a', { href: '#paper/' + encodeURIComponent(s.key) }, (s.title || s.key).slice(0, 80)), s.year ? ` (${s.year})` : ''))));
      }
    }
    grid.replaceChildren(cards.length ? h('div', { class: 'adv-figrow' }, ...cards)
      : h('p', { class: 'meta' }, 'The open-access studies in this selection don’t list figure files yet — open any study to read it.'));
  })();
  return sec;
}

// ---- References: a formatted, numbered list of every selected study ----
export function references(sel) {
  const list = h('ol', { class: 'adv-refs' }, ...sel.map(x => {
    const bits = [authorsLine(x), x.year ? `(${x.year})` : '', x.title, x.journal].filter(Boolean);
    const cite = bits.join('. ').replace(/\.\./g, '.');
    return h('li', {}, h('span', {}, cite + '.'), ' ',
      x.doi ? h('a', { href: 'https://doi.org/' + x.doi, target: '_blank', rel: 'noopener noreferrer' }, 'doi:' + x.doi) : null,
      ' ', h('a', { class: 'adv-ref-open', href: articleHref(x) }, 'open in Evidara →'));
  }));
  return h('details', { class: 'adv-card adv-refs-wrap' }, h('summary', {}, h('span', { class: 'adv-ic' }, '📚'), `References (${sel.length})`), list);
}

// ---- Learning layer: flip-card takeaways + a "read these first" path (the "learning" hook) ----
export function learning({ sel, findings, strong, cons, years, designs }) {
  // Flip cards: front = a study's design+year prompt, back = its verbatim key finding + source. Click/Enter to flip.
  const cards = findings.slice(0, 6).map(f => {
    const front = h('div', { class: 'flip-front' }, h('span', { class: 'flip-kic' }, f.x.design || 'Study'), h('b', {}, (f.x.title || '').slice(0, 90)), h('span', { class: 'meta' }, f.x.year || ''), h('span', { class: 'flip-hint' }, 'Tap to reveal the finding'));
    const back = h('div', { class: 'flip-back' }, h('p', {}, '“' + f.s + '”'), h('a', { class: 'meta', href: articleHref(f.x) }, f.x.journal || 'source'));
    const card = h('div', { class: 'flip-card', tabindex: 0, role: 'button', 'aria-label': 'Flip card', onclick: () => card.classList.toggle('flipped'), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.classList.toggle('flipped'); } } }, h('div', { class: 'flip-inner' }, front, back));
    return card;
  });
  // Read-these-first: strongest design → largest sample → newest.
  const ranked = sel.slice().map(x => ({ x, n: sampleOf(x) || 0 })).sort((a, b) =>
    rankOf(a.x.design) - rankOf(b.x.design) || b.n - a.n || (+b.x.year || 0) - (+a.x.year || 0)).slice(0, 5);
  const why = o => [DESIGN_RANK.includes(o.x.design) ? o.x.design : null, o.n ? `n ≈ ${o.n.toLocaleString()}` : null, o.x.year].filter(Boolean).join(' · ');
  const path = h('ol', { class: 'adv-path' }, ...ranked.map(o => h('li', {}, h('a', { href: articleHref(o.x) }, (o.x.title || 'Untitled').slice(0, 90)), h('span', { class: 'meta' }, ' — ' + why(o)))));
  return advCard('🎓', 'Learn this set', 'Make it stick: flip each card to test yourself on a study’s headline finding, then follow the suggested reading order (strongest and best-powered first).',
    h('div', { class: 'adv-numline' },
      h('span', { class: 'adv-num' }, h('b', {}, String(sel.length)), 'studies'),
      h('span', { class: 'adv-num' }, h('b', {}, String(strong)), 'top-tier'),
      years.length ? h('span', { class: 'adv-num' }, h('b', {}, `${years[0][0]}–${years.at(-1)[0]}`), 'span') : null,
      cons[0] ? h('span', { class: 'adv-num' }, h('b', {}, cons[0][0]), 'lead idea') : null),
    cards.length ? h('div', { class: 'adv-flips' }, ...cards) : null,
    h('h5', { class: 'adv-sub' }, '📖 Read these first'),
    path);
}

// Entry point: build the whole advanced layer. Expects everything already computed by the hub so nothing is recounted.
export function advancedSynthesis(ctx) {
  const M = { ...ctx, ...computeAdvCtx(ctx) };
  const openChapter = typeof ctx.onChapter === 'function' ? h('button', { class: 'btn', type: 'button', onclick: ctx.onChapter }, '📖 Build the combined study chapter →') : null;
  return [
    h('div', { class: 'adv-banner' }, h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap' },
      h('div', {}, h('h3', {}, '🔬 Advanced synthesis'),
        h('p', { class: 'meta' }, 'A deeper, complementary read of the selected studies — synthesis, strengths, limitations, gaps, research ideas, a fresh angle, figures and references. Deterministic: every line restates the studies’ own numbers or words. The AI discussion below is the only place a model speaks.')),
      openChapter)),
    synthesis(M),
    h('div', { class: 'adv-two' }, strengths(M), limitations(M)),
    gaps(M),
    ideas(M),
    h('div', { class: 'adv-two' }, perspective(M), uniqueness(M)),
    figuresSection(M.sel),
    learning(M),
    references(M.sel),
  ].filter(Boolean);
}
