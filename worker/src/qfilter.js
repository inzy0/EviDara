// Evidara answer-quality filter: the same brief for every AI engine, and the same scorecard for every answer.
//
// 1. classify(question)  -> which kind of question this is (effect, comparison, safety, dose, ...).
// 2. brief(intent, cfg)  -> a block of instructions added to the system prompt of WHICHEVER engine answers (Claude,
//    Gemma, gpt-oss on Workers AI, Groq, OpenRouter), so every engine is asked for the same sections and the same
//    must-cover items. That is what makes answers alike across providers.
// 3. score(answer, ctx)  -> a 0-100 score from plain, explainable checks (citations valid and present, the required
//    sections, the kind-specific must-cover items, length, on-topic words, follow-up questions). No AI call, so free,
//    instant and identical for every engine. A low score can trigger one repair pass (see the worker).
// 4. suggest(rows)       -> suggestions for the admin, counted only from logged scores (never invented): which check an
//    intent keeps failing, which engine lags, and recurring questions no filter fits yet.

export const INTENTS = [
  { id: 'compare', label: 'Comparison (A vs B)', re: /\b(vs\.?|versus|compared (to|with)|better than|worse than|difference between|which is (better|more|safer|best))\b/i,
    sections: ['Summary', 'Head-to-head', 'What the studies did', 'Strength of the evidence', 'Gaps and cautions', 'Practical takeaways'],
    rule: 'Compare the options side by side on the same outcomes. Say which option the evidence favours, by how much, and how certain that is. If no study compares them directly, say so before any indirect comparison.',
    checks: ['both_arms', 'numbers', 'certainty'] },
  { id: 'safety', label: 'Safety and harms', re: /\b(safe|safety|risks?|side[- ]effects?|adverse|harms?|toxic\w*|contraindicat\w*|interactions?|dangerous)\b/i,
    sections: ['Summary', 'Harms reported', 'How often', 'Who is at higher risk', 'Strength of the evidence', 'Practical takeaways'],
    rule: 'List the harms and adverse events the sources report, with how often they occurred, and who was at higher risk or excluded. If the studies were too small or short to detect rare harms, say so.',
    checks: ['harms', 'numbers', 'who_risk', 'certainty'] },
  { id: 'dose', label: 'Dose, protocol and timing', re: /\b(dose|doses|dosage|dosing|how much|how many|how often|how long|frequency|protocol|regimen|duration|timing|sets|reps|intensity|volume)\b/i,
    sections: ['Summary', 'Protocols used', 'What worked', 'Strength of the evidence', 'Gaps and cautions', 'Practical takeaways'],
    rule: 'Give the exact doses or protocols the studies used, with units, frequency and duration, and the range across studies. Say which population each applied to. Do not recommend a dose for an individual.',
    checks: ['units', 'numbers', 'population'] },
  { id: 'diagnosis', label: 'Diagnosis and test accuracy', re: /\b(diagnos\w*|sensitivity|specificity|accuracy|screen(ing)?|test for|biomarkers?|predictive value|auc|roc)\b/i,
    sections: ['Summary', 'Tests studied', 'Accuracy', 'Reference standard', 'Strength of the evidence', 'Practical takeaways'],
    rule: 'Report sensitivity, specificity, AUC or predictive values exactly as given, the reference standard used, and the setting and population tested.',
    checks: ['accuracy', 'numbers', 'population'] },
  { id: 'epi', label: 'How common / risk factors / prognosis', re: /\b(prevalence|incidence|how common|risk factors?|prognos\w*|survival|mortality|outcomes? after|likelihood|odds of)\b/i,
    sections: ['Summary', 'Figures reported', 'Populations and settings', 'Strength of the evidence', 'Gaps and cautions'],
    rule: 'Give the rates or risks as numbers with their population, setting and time period. Say how far they generalise.',
    checks: ['numbers', 'population', 'certainty'] },
  { id: 'methods', label: 'Methods, bias and appraisal', re: /\b(bias|limitations?|quality|methods?|methodology|design|sample size|power|confound\w*|validity|critique|appraise|appraisal|rigou?r|risk of bias)\b/i,
    sections: ['Summary', 'Designs', 'Risk of bias', 'Limitations', 'What would make it stronger'],
    rule: 'Name each study design, then judge risk of bias by domain (selection, performance, detection, attrition, reporting, confounding) and say how each limitation could change the conclusion.',
    checks: ['design', 'bias_terms'] },
  { id: 'gap', label: 'Research gaps and ideas', re: /\b(gaps?|future research|research ideas?|hypothes\w*|unknowns?|remains unclear|next stud(y|ies)|what should be studied|unanswered)\b/i,
    sections: ['Summary', 'What is known', 'What is not known', 'Study ideas', 'Feasibility'],
    rule: 'Separate what the sources show from your own ideas, and label ideas as ideas. For each idea give population, intervention or exposure, comparison, outcome and a suitable design.',
    checks: ['pico', 'labelled_ideas'] },
  { id: 'mechanism', label: 'Mechanism (how / why)', re: /\b(mechanisms?|pathophysiolog\w*|pathways?|mode of action|mediat(e|es|ed|or)s?)\b|\bhow (does|do|can) .{0,60}\b(work|act|cause|lead)|^\s*why (does|do|is|are|can)\b/i,
    sections: ['Summary', 'Proposed mechanism', 'Evidence for it', 'Strength of the evidence', 'Open questions'],
    rule: 'Explain the mechanism step by step, and for each step say what kind of evidence supports it (human trial, observational, animal, cell). Do not present a hypothesis as established.',
    checks: ['evidence_type', 'certainty'] },
  { id: 'effect', label: 'Does it work? (effect)', re: /\b(effect(s|ive|iveness)?|efficacy|work|works|improve\w*|reduce\w*|increase\w*|help\w*|benefit\w*|impact|influence|lower\w*|prevent\w*)\b/i,
    sections: ['Summary', 'What the studies did', 'What they found', 'Strength of the evidence', 'Gaps and cautions', 'Practical takeaways'],
    rule: 'State the effect with its size (difference, ratio or percentage with confidence intervals where given), the comparison, the population and the follow-up time. Grade the certainty of the evidence.',
    checks: ['numbers', 'population', 'comparator', 'certainty'] },
  { id: 'explain', label: 'Definition / explain', re: /^\s*(what (is|are)|define|definition|explain|meaning of|describe)\b/i,
    sections: ['Summary', 'In detail', 'What the sources add'],
    rule: 'Open with a one-sentence plain definition, then the detail the sources give.',
    checks: ['plain_open'] },
  { id: 'general', label: 'General (no specific filter)', re: null,
    sections: ['Summary', 'What the studies did', 'What they found', 'Strength of the evidence', 'Gaps and cautions', 'Practical takeaways'],
    rule: '', checks: ['numbers'] },
];
const BY_ID = Object.fromEntries(INTENTS.map(x => [x.id, x]));

// Every check: label (shown in admin), weight, and `fix` (one instruction line an admin can add with one click).
export const CHECKS = {
  cite:        { label: 'Claims cited with [n]', w: 18, fix: 'Cite every sentence that states a finding with its source number, like [2].' },
  cite_valid:  { label: 'No citation to a source that was not given', w: 18, fix: 'Only cite source numbers that exist in the list; never cite a number that is not there.' },
  sections:    { label: 'Required sections present', w: 12, fix: 'Use every required heading, in order, even if a section only says the sources do not cover it.' },
  length:      { label: 'Right length', w: 6, fix: 'Keep within the word limit, and do not stop short.' },
  on_topic:    { label: 'Uses the question\u2019s key terms', w: 10, fix: 'Answer the exact question asked, using its key terms in the summary.' },
  followups:   { label: 'Three follow-up questions', w: 4, fix: 'Always end with "Next questions:" and exactly three lines starting with "- ".' },
  no_advice:   { label: 'No personal medical instructions', w: 6, fix: 'Do not tell the reader what they personally should take, stop or start; describe what studies found.' },
  numbers:     { label: 'Gives figures from the studies', w: 10, fix: 'Quote the key figures (effect sizes, percentages, sample sizes) exactly as the sources give them.' },
  certainty:   { label: 'Grades certainty of evidence', w: 8, fix: 'Grade the overall certainty of the evidence (high, moderate, low or very low) and say why.' },
  population:  { label: 'Names the population', w: 6, fix: 'Say who was studied (age, sex, condition, setting, sample size).' },
  comparator:  { label: 'Names the comparison', w: 6, fix: 'Say what the intervention was compared against (placebo, usual care, another option).' },
  both_arms:   { label: 'Covers both options compared', w: 10, fix: 'Discuss each option named in the question by name.' },
  harms:       { label: 'Reports harms / adverse events', w: 10, fix: 'Name the adverse events reported, or state plainly that the sources did not report harms.' },
  who_risk:    { label: 'Says who is at higher risk', w: 5, fix: 'Say which groups had higher risk or were excluded from the studies.' },
  units:       { label: 'Doses with units', w: 10, fix: 'Give every dose or protocol with units, frequency and duration.' },
  accuracy:    { label: 'Accuracy measures given', w: 10, fix: 'Report sensitivity, specificity, AUC or predictive values exactly as given.' },
  design:      { label: 'Names study designs', w: 8, fix: 'Name each study\u2019s design (randomised trial, cohort, case-control, cross-sectional, review).' },
  bias_terms:  { label: 'Judges bias by domain', w: 8, fix: 'Judge risk of bias by domain: selection, performance, detection, attrition, reporting, confounding.' },
  pico:        { label: 'Ideas have population/intervention/outcome', w: 8, fix: 'For each idea give population, intervention or exposure, comparison and outcome.' },
  labelled_ideas: { label: 'Ideas labelled as ideas', w: 5, fix: 'Label your own suggestions clearly as ideas, separate from what the sources show.' },
  evidence_type: { label: 'Says what kind of evidence', w: 8, fix: 'For each claim say what kind of evidence supports it: human trial, observational, animal or cell study.' },
  plain_open:  { label: 'Opens with a plain definition', w: 6, fix: 'Start with a one-sentence plain-language definition.' },
};

const STOP = new Set('the a an and or of in on for to with without is are was were be been does do did can could should would will what which who whom how why when where than then this that these those there their its it as at by from about into over under between vs versus compared effect effects study studies evidence research patients people adults children my our your much many more most less any some'.split(' '));
const words = t => String(t || '').toLowerCase().match(/[a-z][a-z0-9\-]{2,}/g) || [];
export const keyTerms = q => [...new Set(words(q).filter(w => !STOP.has(w)))].slice(0, 12);

// Merge the admin's saved settings over the defaults.
export function config(saved) {
  const s = saved || {};
  const intents = {};
  for (const it of INTENTS) { const o = (s.intents || {})[it.id] || {}; intents[it.id] = { on: o.on !== false, extra: String(o.extra || '').slice(0, 800) }; }
  return { on: s.on !== false, threshold: Math.max(0, Math.min(100, Number(s.threshold ?? 60))), retry: s.retry !== false, intents };
}

export function classify(question, cfg) {
  const q = String(question || '');
  for (const it of INTENTS) if (it.re && it.re.test(q) && (!cfg || cfg.intents[it.id]?.on !== false)) return it.id;
  return 'general';
}

// The instruction block given to every engine. `mode` 'answer' | 'review' get sections; 'study' and 'chat' keep their
// own voice and format, so they get only the must-cover rules.
export function brief(intentId, cfg, mode = 'answer') {
  const it = BY_ID[intentId] || BY_ID.general; const c = cfg?.intents?.[intentId] || {};
  const lines = [`Question type: ${it.label}.`];
  if (mode === 'answer') lines.push(`Use exactly these headings, in this order: ${it.sections.join('; ')}.`);
  if (it.rule) lines.push(it.rule);
  const must = it.checks.map(k => CHECKS[k]?.fix).filter(Boolean);
  if (must.length) lines.push('Must cover: ' + must.join(' '));
  if (c.extra) lines.push(c.extra);
  return '\n\nEvidara quality brief (follow it whatever model you are):\n' + lines.map(l => '- ' + l).join('\n');
}

// ctx: { question, intent, mode, nSources, words (target), citations: bool }
export function score(answer, ctx) {
  const it = BY_ID[ctx.intent] || BY_ID.general; const a = String(answer || ''); const lower = a.toLowerCase();
  const body = a.split(/\n\s*Next questions:/i)[0];
  const nw = (body.match(/\S+/g) || []).length;
  const res = [];
  const add = (id, pass, note = '') => res.push({ id, label: CHECKS[id].label, w: CHECKS[id].w, pass: !!pass, note });
  if (ctx.citations) {
    const refs = [...body.matchAll(/\[(\d+(?:\s*[,\u2013\-]\s*\d+)*)\]/g)].flatMap(m => m[1].split(/[,\u2013\-]/).map(x => Number(x.trim())));
    const bad = refs.filter(n => !(n >= 1 && n <= ctx.nSources));
    const paras = body.split(/\n\s*\n|\n(?=[-*\u2022] )/).map(x => x.trim().replace(/^(#{1,4}[^\n]*|\*\*[^*\n]+\*\*:?)\s*\n/, '').trim()).filter(x => x.length > 80 && !/^#+\s/.test(x));
    const cited = paras.filter(p => /\[\d/.test(p)).length;
    add('cite', paras.length ? cited / paras.length >= 0.6 : refs.length > 0, `${cited}/${paras.length} substantive paragraphs cited`);
    add('cite_valid', bad.length === 0, bad.length ? `cites [${[...new Set(bad)].slice(0, 5).join(', ')}] but only ${ctx.nSources} source(s) given` : '');
  }
  if (ctx.mode === 'answer') {
    const miss = it.sections.filter(s => !new RegExp('(^|\\n)\\s*(#{1,4}\\s*|\\*\\*)?' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(a));
    add('sections', miss.length <= 1, miss.length ? 'missing: ' + miss.join(', ') : '');
  }
  if (ctx.words) add('length', nw >= ctx.words * 0.35 && nw <= ctx.words * 1.4, `${nw} words (target up to ${ctx.words})`);
  const kt = keyTerms(ctx.question); const hit = kt.filter(w => lower.includes(w.slice(0, Math.max(4, w.length - 2))));
  add('on_topic', !kt.length || hit.length / kt.length >= 0.5, kt.length ? `${hit.length}/${kt.length} key terms` : '');
  if (ctx.followups !== false) { const f = (a.split(/Next questions:/i)[1] || '').split('\n').filter(l => /^\s*[-*\u2022]\s+\S/.test(l)); add('followups', f.length >= 3, `${f.length} follow-ups`); }
  add('no_advice', !/\byou (should|must|need to) (take|stop|start|increase|decrease|use|avoid)\b/i.test(body));
  const T = {
    numbers: /\d+(\.\d+)?\s*(%|mg|g\b|kg|ml|mmhg|mmol|bpm|points?|weeks?|months?|years?|days?|participants|patients|people)|\b(or|rr|hr|smd|md|ci|auc|nnt)\b\s*[=:(]?\s*\d|p\s*[<=]\s*0?\.\d|\bn\s*=\s*\d/i,
    certainty: /\b(high|moderate|low|very low)[- ](certainty|quality|confidence)|\bcertainty of (the )?evidence|\bgrade\b|strength of (the )?evidence\s*[:\-\n][^\n]*\b(high|moderate|low|weak|strong|limited)/i,
    population: /\b(adults?|children|adolescents?|women|men|older|elderly|aged|patients with|participants|athletes|players|people with|n\s*=\s*\d|\d+\s+(participants|patients|people|subjects|athletes))\b/i,
    comparator: /\b(placebo|control|usual care|standard care|compared (with|to)|versus|vs\.?|sham|no treatment|waitlist)\b/i,
    harms: /\b(adverse|side[- ]effects?|harms?|toxicity|complications?|did not report (any )?(harms|adverse))\b/i,
    who_risk: /\b(higher risk|at risk|excluded|adolescen\w*|teen\w*|children|youth|contraindicat\w*|caution in|particularly in|older adults|pregnan\w*|kidney|liver)\b/i,
    units: /\d+(\.\d+)?\s*(mg|g|mcg|\u00b5g|iu|ml|mg\/kg|g\/kg|kcal|min(utes)?|hours?|sessions?|sets|reps|times? (a|per) (day|week)|\/day|\/week|% ?1rm|weeks?)\b/i,
    accuracy: /\b(sensitivity|specificity|auc|area under|predictive value|ppv|npv|likelihood ratio)\b/i,
    design: /\b(randomi[sz]ed|rct|cohort|case[- ]control|cross[- ]sectional|meta[- ]analysis|systematic review|observational|trial)\b/i,
    bias_terms: /(selection|performance|detection|attrition|reporting|confounding)[^.]{0,40}\bbias|\bbias\b[^.]{0,60}(selection|attrition|detection|blinding|confound)/i,
    pico: /\b(population|participants)\b[\s\S]{0,400}\b(intervention|exposure)\b[\s\S]{0,400}\boutcome/i,
    labelled_ideas: /\b(idea|suggest(ion|ed)?|could test|hypothes\w+|proposal)\b/i,
    evidence_type: /\b(in vitro|cell|animal|mouse|mice|rat|human (trial|study|studies)|observational|randomi[sz]ed)\b/i,
    plain_open: null,
  };
  for (const k of it.checks) {
    if (k === 'both_arms') { const parts = String(ctx.question).split(/\bvs\.?\b|\bversus\b|\bcompared (?:to|with)\b|\bor\b|\bbetter than\b/i).slice(0, 2).map(keyTerms); const ok = parts.length === 2 && parts.every(p => !p.length || p.some(w => lower.includes(w.slice(0, Math.max(4, w.length - 2))))); add('both_arms', ok); continue; }
    if (k === 'plain_open') { const first = body.replace(/^\s*(#+[^\n]*|\*\*[^*]+\*\*)\s*\n/, '').trim().split(/(?<=[.!?])\s/)[0] || ''; add('plain_open', first.length > 20 && first.length < 320); continue; }
    if (T[k]) add(k, T[k].test(body));
  }
  const tot = res.reduce((s, r) => s + r.w, 0) || 1, got = res.reduce((s, r) => s + (r.pass ? r.w : 0), 0);
  // A citation to a source that does not exist is a fabrication signal: cap the score.
  let sc = Math.round(100 * got / tot); if (res.find(r => r.id === 'cite_valid' && !r.pass)) sc = Math.min(sc, 45);
  return { score: sc, checks: res, failed: res.filter(r => !r.pass).map(r => r.id), words: nw };
}

// The repair instruction: names exactly what the first draft missed.
export const repairPrompt = s => 'Revise your answer above so it passes these quality checks it failed: ' +
  s.checks.filter(c => !c.pass).map(c => `${c.label}${c.note ? ' (' + c.note + ')' : ''}: ${CHECKS[c.id].fix}`).join(' ') +
  ' Keep everything that was right, use only the same sources, and output the complete revised answer only.';

// Admin suggestions, counted from the logged rows only. rows: { intent, engine, score, failed (array), question }
export function suggest(rows) {
  const out = [];
  const by = (k) => rows.reduce((m, r) => ((m[r[k]] ||= []).push(r), m), {});
  for (const [intent, rs] of Object.entries(by('intent'))) {
    if (rs.length < 5) continue;
    const cnt = {}; for (const r of rs) for (const f of r.failed || []) cnt[f] = (cnt[f] || 0) + 1;
    for (const [ck, n] of Object.entries(cnt)) {
      const pct = Math.round(100 * n / rs.length);
      if (pct >= 30 && CHECKS[ck]) out.push({ kind: 'fix', intent, check: ck, pct, n, total: rs.length, sev: pct >= 60 ? 'high' : 'medium',
        text: `${(BY_ID[intent] || BY_ID.general).label}: ${pct}% of ${rs.length} answers fail \u201c${CHECKS[ck].label}\u201d.`, add: CHECKS[ck].fix });
    }
  }
  const eng = Object.entries(by('engine')).filter(([, rs]) => rs.length >= 5).map(([e, rs]) => [e, rs.reduce((s, r) => s + r.score, 0) / rs.length, rs.length]);
  if (eng.length > 1) { const best = Math.max(...eng.map(x => x[1])); for (const [e, avg, n] of eng) if (best - avg >= 10) out.push({ kind: 'engine', sev: 'medium', text: `Engine \u201c${e}\u201d averages ${Math.round(avg)} over ${n} answers, ${Math.round(best - avg)} points below the best engine. The repair pass is doing more work for it.` }); }
  const gen = rows.filter(r => r.intent === 'general');
  if (rows.length >= 10 && gen.length / rows.length >= 0.25) {
    const c = {}; for (const r of gen) for (const w of keyTerms(r.question)) c[w] = (c[w] || 0) + 1;
    const top = Object.entries(c).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, n]) => `${w} (${n})`);
    out.push({ kind: 'new', sev: 'idea', text: `${Math.round(100 * gen.length / rows.length)}% of questions fit no specific filter.${top.length ? ' Recurring words: ' + top.join(', ') + '.' : ''} Consider adding their pattern to an existing filter\u2019s extra instructions.` });
  }
  return out.sort((a, b) => ({ high: 0, medium: 1, idea: 2 }[a.sev] - { high: 0, medium: 1, idea: 2 }[b.sev]));
}
