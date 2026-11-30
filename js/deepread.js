// Deep read: sort every sentence of the abstract and (when available) the full paper into reading categories.
// Every item is a sentence quoted verbatim, tagged with the section it came from. No AI writes anything here.
import { sections, sentences } from './study.js';

const SECTION_KIND = t => /introduc|background|rationale/i.test(t) ? 'intro'
  : /method|material|participant|design|procedure|statistic|protocol|setting|measure/i.test(t) ? 'methods'
  : /result|finding/i.test(t) ? 'results'
  : /limitation|strength/i.test(t) ? 'limits'
  : /conclu/i.test(t) ? 'conclusion'
  : /discussion|interpretation|implication|practical|application|perspective/i.test(t) ? 'discussion' : 'other';

const CUES = {
  gap: /\b(however|little is known|remains? (unclear|unknown|controversial|debated|poorly understood)|gap|lack of (evidence|data|research|studies)|few (studies|trials)|limited (evidence|data|research|information)|no (previous |prior )?stud(y|ies) ha(s|ve)|is (still )?(unclear|unknown|debated|controversial)|has not been (studied|investigated|examined)|not (yet )?(been )?(well )?(established|understood))\b/i,
  aim: /\b(the aim|aims? (of|to|was|were)|objectives? (of|was|were)|purpose (of|was)|we (hypothesi[sz]ed|sought|aimed|investigated|examined)|this study (examined|investigated|evaluated|assessed|aimed)|hypothes[ie]s)\b/i,
  novelty: /\b(first (study|trial|to|time|report|investigation)|for the first time|novel|unique|to (the best of )?our knowledge|has not (yet )?been|new (insight|evidence|approach|finding))/i,
  comparison: /\b(consistent with|in line with|in agreement|agree(s|d)? with|similar to (those|previous|earlier|what|the findings)|in contrast|contrast(s|ed|ing)? (with|to)|unlike|previous(ly)? (stud|report|research|work|trial|literature|finding)|prior (stud|research|work)|other (stud|author|research)|earlier (stud|work|report)|confirm(s|ed)? (the )?(previous|earlier|prior)|corroborat|differ(s|ed)? from|compar(ed|able) (with|to) (previous|other|earlier))/i,
  explain: /\b(may be (explained|due|attributed|related)|could be (explained|due|attributed|related)|might be (explained|due|attributed)|possible (explanation|mechanism|reason)|plausible|likely (due|because|reflects|explained)|mechanism|this (may|might|could) (reflect|indicate|suggest|be)|one explanation|attributed to)/i,
  limits: /\b(limitation|limited by|interpreted with caution|small sample|cannot (rule out|establish|determine|exclude)|not possible to|lack of (a )?(control|randomi)|selection bias|recall bias|confound|generali[sz]ab|underpowered|self-reported)/i,
  strengths: /\b(strengths? (of|include)|a (major |key )?strength|is strengthened|robust (design|method))/i,
  implications: /\b(practical (application|implication|relevance)|clinical (implication|practice|relevance|application)|practitioners|clinicians|coaches|physiotherapists|should (consider|be considered|be used|include)|recommend|implications? (for|of))/i,
  future: /\b(future (research|stud(y|ies)|work|trials|investigation)|further (research|stud(y|ies)|investigation|work|trials)|warrant|needed to (confirm|determine|establish|clarify)|should (investigate|examine|explore|address))/i,
};
const hasResult = s => /(\bp\s*[<=>≤]|\d+(\.\d+)?\s*%|95\s*%\s*CI|\b(OR|RR|HR|SMD|MD|ES)\s*[=:]|significant|increase|decrease|reduc|improv|higher|lower|greater|differ|associated|correlat|odds|risk)/i.test(s);
const ABS_KIND = { aim: 'intro', methods: 'methods', results: 'results', conclusion: 'conclusion', other: 'other' };

export function deepRead(abstract, full) {
  const pool = [];
  const S = sections(abstract);
  for (const [k, list] of Object.entries(S)) for (const s of list) pool.push({ s, from: 'Abstract', kind: ABS_KIND[k] });
  if (full?.sections?.length) for (const sec of full.sections) {
    const parts = [{ t: sec.title, paras: sec.paras || [] }, ...(sec.subs || []).map(ss => ({ t: ss.title ? `${sec.title} › ${ss.title}` : sec.title, paras: ss.paras || [] }))];
    for (const p of parts) {
      const own = SECTION_KIND(p.t); const kind = own === 'other' ? SECTION_KIND(sec.title) : own;
      for (const para of p.paras) for (const s of sentences(para)) if (s.length < 600) pool.push({ s, from: p.t, kind });
    }
  }
  // Specific categories claim their sentences first, so each sentence appears once.
  const seen = new Set();
  const pick = (pred, max) => { const out = []; for (const x of pool) { if (out.length >= max) break; if (!pred(x)) continue; const k = x.s.slice(0, 120).toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(x); } return out; };
  const inDisc = x => ['discussion', 'conclusion', 'limits', 'other'].includes(x.kind);
  const R = {};
  R.limits = pick(x => (x.kind === 'limits' && /limitation/i.test(x.from)) || ((inDisc(x) || x.from === 'Abstract') && CUES.limits.test(x.s)), 14);
  R.strengths = pick(x => (x.kind === 'limits' && /strength/i.test(x.from)) || CUES.strengths.test(x.s), 8);
  R.aim = pick(x => (x.kind === 'intro' || x.from === 'Abstract') && CUES.aim.test(x.s), 4);
  R.gap = pick(x => (x.kind === 'intro' || x.from === 'Abstract') && CUES.gap.test(x.s), 8);
  R.background = pick(x => x.kind === 'intro' && x.from !== 'Abstract', 6);
  R.novelty = pick(x => CUES.novelty.test(x.s) && !/\b(previous|prior) stud/i.test(x.s), 6);
  // Papers without a Results heading (e.g. Nature's 'Main'): numeric result sentences from unlabelled sections count too.
  R.results = pick(x => hasResult(x.s) && (x.kind === 'results' || (x.kind === 'other' && x.from !== 'Abstract' && /\d/.test(x.s))), 24);
  R.methods = pick(x => x.kind === 'methods', 14);
  R.comparison = pick(x => inDisc(x) && x.from !== 'Abstract' && CUES.comparison.test(x.s), 14);
  R.explain = pick(x => inDisc(x) && x.from !== 'Abstract' && CUES.explain.test(x.s), 10);
  R.implications = pick(x => inDisc(x) && CUES.implications.test(x.s), 10);
  R.future = pick(x => CUES.future.test(x.s), 8);
  R.conclusion = pick(x => x.kind === 'conclusion', 8);
  R.fromFull = !!full?.sections?.length;
  R.tables = (full?.tables || []).filter(t => t.label || t.caption).map(t => `${t.label} ${t.caption}`.trim()).slice(0, 12);
  R.figures = (full?.figures || []).filter(f => f.label || f.caption).map(f => `${f.label} ${f.caption}`.trim()).slice(0, 12);
  return R;
}

// Research words explained in plain language (standard textbook definitions; shown only when the study uses them).
const GLOSSARY = [
  [/randomi[sz]ed|randomi[sz]ation/i, 'Randomised', 'People were put into groups by chance, so the groups start out alike and differences afterwards are more likely caused by the treatment.'],
  [/\bblind(ed)?\b|\bmasked\b/i, 'Blinded', 'Participants and/or researchers did not know who got which treatment, which reduces expectation effects.'],
  [/placebo/i, 'Placebo', 'A dummy treatment with no active effect, used to compare against the real one.'],
  [/control group/i, 'Control group', 'The group that did not get the treatment being tested, used as the comparison.'],
  [/\bcohort\b/i, 'Cohort study', 'A group of people followed over time to see who develops an outcome.'],
  [/retrospective/i, 'Retrospective', 'Looks back at data that were already recorded, rather than collecting new data going forward.'],
  [/prospective/i, 'Prospective', 'Participants are followed forward in time and data are collected as things happen.'],
  [/cross-sectional/i, 'Cross-sectional', 'Measures everyone at a single point in time, like a snapshot.'],
  [/meta-analys/i, 'Meta-analysis', 'Combines the numbers from several studies into one overall estimate.'],
  [/systematic review/i, 'Systematic review', 'A review that searches for all studies on a question using a fixed, reported method.'],
  [/\bp\s*[<=>≤]|p-value|p value/i, 'p-value', 'How surprising the result would be if there were really no effect. Below 0.05 is usually called "statistically significant"; it does not tell you how big or important the effect is.'],
  [/95\s*%\s*(CI|confidence)/i, '95% confidence interval', 'The range the true effect plausibly lies in. A narrow range means a more precise estimate.'],
  [/odds ratio|\bOR\s*[=:]/i, 'Odds ratio (OR)', 'Compares the odds of an outcome between two groups. 1 means no difference; above 1 means higher odds.'],
  [/relative risk|risk ratio|\bRR\s*[=:]/i, 'Risk ratio (RR)', 'The risk in one group divided by the risk in another. 1 means no difference.'],
  [/hazard ratio|\bHR\s*[=:]/i, 'Hazard ratio (HR)', 'Compares how quickly an event happens in two groups over time. 1 means no difference.'],
  [/effect size|cohen'?s d|hedges'?\s*g|\bSMD\b/i, 'Effect size', 'How big a difference is, in standard units. Roughly: 0.2 small, 0.5 medium, 0.8 large.'],
  [/correlat/i, 'Correlation', 'Two things change together. It does not show that one causes the other.'],
  [/regression/i, 'Regression', 'A statistical model estimating how an outcome changes with one factor while accounting for others.'],
  [/confound/i, 'Confounding', 'A third factor linked to both the exposure and the outcome that can create a misleading association.'],
  [/\bbias\b/i, 'Bias', 'A systematic error in how a study was designed or run that pushes results away from the truth.'],
  [/incidence/i, 'Incidence', 'How many new cases occur in a group over a period of time.'],
  [/prevalence/i, 'Prevalence', 'How many people have a condition at a given time.'],
  [/\bsensitivity\b/i, 'Sensitivity', 'How often a test correctly picks up people who have the condition.'],
  [/\bspecificity\b/i, 'Specificity', 'How often a test correctly clears people who do not have the condition.'],
  [/\bROC\b|area under the curve|\bAUC\b/i, 'AUC (ROC)', 'How well a measure separates two groups: 0.5 is chance, 1.0 is perfect.'],
  [/eccentric/i, 'Eccentric', 'Muscle work while the muscle lengthens under load, e.g. lowering slowly in a Nordic curl.'],
  [/isokinetic/i, 'Isokinetic', 'Strength testing on a machine that keeps the joint moving at a constant speed.'],
  [/\bH:Q\b|hamstring-to-quadriceps|hamstring to quadriceps/i, 'H:Q ratio', 'Hamstring strength divided by quadriceps strength; low values are studied as a possible injury risk factor.'],
  [/in-season/i, 'In-season', 'During the competitive season, as opposed to pre-season or off-season.'],
  [/intention[- ]to[- ]treat/i, 'Intention-to-treat', 'Everyone is analysed in the group they were assigned to, even if they did not complete the treatment.'],
  [/statistically significant|significantly/i, 'Statistically significant', 'Unlikely to be due to chance alone (usually p < 0.05). It does not mean large or clinically important.'],
  [/qualitative/i, 'Qualitative', 'Research using interviews or observation to understand experiences, rather than measuring numbers.'],
  [/preprint|not (yet )?peer[- ]reviewed/i, 'Preprint', 'A paper shared before peer review; findings may change.'],
];
export const termsIn = text => GLOSSARY.filter(([re]) => re.test(text)).map(([, term, def]) => ({ term, def }));
