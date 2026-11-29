// Deterministic study analysis from a title + abstract (no AI). Used by the article page and the Research hub.
// Everything returned is either a sentence quoted from the abstract or a number/flag found in it.

export const DESIGN_RANK = ['Systematic review / meta-analysis', 'Randomised trial', 'Cohort / longitudinal', 'Case-control', 'Cross-sectional / survey', 'Qualitative', 'Case report / series', 'Review', 'Guideline / consensus', 'Protocol', 'Other / not stated'];
export const LEVEL_NOTE = {
  'Systematic review / meta-analysis': 'Top of the evidence hierarchy when the included studies are good: it pools many studies.',
  'Randomised trial': 'Strong evidence for cause and effect: participants were allocated to groups at random.',
  'Cohort / longitudinal': 'Follows people over time; shows associations, not proof of cause.',
  'Case-control': 'Compares people with and without an outcome; useful for rare outcomes, prone to recall bias.',
  'Cross-sectional / survey': 'A snapshot at one time point; cannot show which came first.',
  'Qualitative': 'Explores experiences and reasons in depth; not designed to measure effects.',
  'Case report / series': 'Describes individual cases; useful for new or rare findings, lowest certainty.',
  'Review': 'A narrative or scoping review: a useful overview, but not a systematic pooling of evidence.',
  'Guideline / consensus': 'Expert recommendations; check what evidence they rest on.',
  'Protocol': 'A plan for a study; it has no results yet.',
  'Other / not stated': 'The design is not clear from the abstract; read the full paper.',
};

export const sentences = t => String(t || '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z0-9(])/).map(s => s.trim()).filter(s => s.length > 25);

// Sort abstract sentences into Aim / Methods / Results / Conclusion (structured abstracts keep their labels).
export function sections(abstract) {
  const out = { aim: [], methods: [], results: [], conclusion: [], other: [] };
  let current = null;
  for (let s of sentences(abstract)) {
    const lab = s.match(/^(background|introduction|objectives?|aims?|purpose|methods?|design|participants|setting|interventions?|measures|results?|findings|conclusions?|interpretation|implications)\s*[:.-]\s*/i);
    if (lab) { const l = lab[1].toLowerCase(); current = /^(back|intro|obj|aim|purp)/.test(l) ? 'aim' : /^(meth|design|partic|sett|interv|meas)/.test(l) ? 'methods' : /^(result|find)/.test(l) ? 'results' : 'conclusion'; s = s.slice(lab[0].length); }
    const k = current || (/\b(aim|objective|purpose|we (sought|aimed)|this study (examined|investigated|evaluated))\b/i.test(s) ? 'aim'
      : /\b(conclu|suggest|indicate|recommend|implication|support the use|should be)\b/i.test(s) ? 'conclusion'
      : /(\bp\s*[<=>]|\d+(\.\d+)?\s*%|significant|increase|decrease|reduc|improv|higher|lower|differ|associated|odds|risk ratio|hazard)/i.test(s) ? 'results'
      : /\b(randomi[sz]|participants|recruited|enrolled|measured|assessed|were included|cohort|design|protocol|questionnaire|search(ed)?|databases?)\b/i.test(s) ? 'methods' : 'other');
    out[k].push(s);
  }
  return out;
}

// Numbers worth seeing at a glance.
export function numbers(text) {
  const t = String(text || '');
  const uniq = a => [...new Set(a.map(x => x.trim()))].slice(0, 8);
  const sample = t.match(/\b(n\s*=\s*\d[\d,]*|\d[\d,]{1,6}\s+(?:participants|patients|athletes|players|subjects|people|adults|children|adolescents|women|men|runners|soccer players|footballers|individuals|cases|studies|trials|RCTs))\b/gi) || [];
  return {
    sample: uniq(sample),
    pvalues: uniq(t.match(/\bp\s*[<=>≤≥]\s*0?\.\d+/gi) || []),
    ci: uniq(t.match(/95\s*%\s*(?:CI|confidence interval)[^;.)]{0,40}/gi) || []),
    effects: uniq(t.match(/\b(?:OR|RR|HR|IRR|SMD|MD|ES|Hedges'?\s*g|Cohen'?s\s*d|d)\s*[=:]\s*-?\d+(?:\.\d+)?/g) || []),
    percents: uniq(t.match(/\b\d+(?:\.\d+)?\s*%(?:\s+(?:reduction|increase|decrease|lower|higher))?/gi) || []),
  };
}

// Quality checklist from what the abstract says (yes = mentioned; absence means "not stated", not "no").
export function appraisal(text) {
  const t = String(text || '');
  const n = numbers(t).sample.map(s => Number(String(s).replace(/[^\d]/g, ''))).filter(Boolean);
  return [
    ['Randomised', /randomi[sz]/i.test(t)],
    ['Blinded', /\b(blind|masked)/i.test(t)],
    ['Control or comparison group', /\b(control group|placebo|compared with|versus|vs\.?|usual care|sham)\b/i.test(t)],
    ['Registered or pre-registered', /\b(NCT\d{8}|PROSPERO|CRD\d+|ISRCTN|ACTRN|CTRI|registered|pre-?registered)\b/i.test(t)],
    ['Sample of 100 or more', n.some(x => x >= 100)],
    ['Follow-up reported', /\bfollow[- ]?up|\d+\s*(weeks?|months?|years?)\b/i.test(t)],
    ['Effect size or confidence interval', /95\s*%\s*CI|confidence interval|\b(OR|RR|HR|SMD|MD)\s*[=:]/i.test(t)],
    ['Limitations acknowledged', /\blimitation|caution|bias|further research|larger (studies|trials)/i.test(t)],
  ];
}

const scoreFinding = s => (/\d/.test(s) ? 2 : 0) + (/conclu|found|showed|demonstrat|significan|improv|reduc|increas|associat|effective|no (significant )?difference|benefit/i.test(s) ? 3 : 0) - (/^(background|objective|aim|purpose|introduction)/i.test(s) ? 3 : 0);
export const keyFinding = abstract => { const ss = sentences(abstract); return ss.length ? ss.slice().sort((a, b) => scoreFinding(b) - scoreFinding(a))[0] : ''; };
