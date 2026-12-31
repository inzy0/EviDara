// Evidara Records lab: a member's own de-identified records (notes, retrospective case data, outcome tables) turned into
// searchable vectors inside Evidara. Pure helpers only; the routes live in index.js.
//  - parseRecords: CSV (header row), JSON array, or one record per paragraph/line -> [{ text, fields }]
//  - tagRecord: physiological systems, measured parameters and the outcome direction, by plain rules (no AI call)
//  - vectors are stored L2-normalised and quantised to int8 (768 bytes for bge-base), compared by dot product.

export const EMBED_MODEL = '@cf/baai/bge-base-en-v1.5';   // MIT licence, 768 dimensions, Workers AI

export const SYSTEMS = {
  cardio: ['Cardiovascular', /\b(heart|cardiac|cardio\w*|hypertens\w*|blood pressure|\bbp\b|arrhythm\w*|atrial|myocard\w*|\bmi\b|angina|ecg|ekg|troponin|chest pain|heart rate|\bhr\b|tachycard\w*|bradycard\w*|vascular|stroke volume|vo2 ?max)\b/i],
  resp: ['Respiratory', /\b(lung|pulmonar\w*|asthma|copd|spo2|sats?|oxygen|cough|pneumon\w*|dyspn\w*|breath\w*|fev1|fvc|respirat\w*|wheez\w*)\b/i],
  renal: ['Renal & urinary', /\b(kidney|renal|creatinine|egfr|\baki\b|\bckd\b|urin\w*|dialysis|proteinuria|nephr\w*)\b/i],
  neuro: ['Nervous system', /\b(stroke|seizure|epilep\w*|headache|migraine|cognit\w*|neuropath\w*|\bgcs\b|concussion|dementia|neuro\w*|parkinson\w*|numbness|tingling|vertigo)\b/i],
  msk: ['Musculoskeletal', /\b(muscle|muscular|tendon\w*|ligament|\bacl\b|knee|hip|shoulder|ankle|back pain|spine|fracture|joint|hamstring|sprain|strain|osteo\w*|arthrit\w*|range of motion|\brom\b|strength|rehab\w*|physio\w*)\b/i],
  endo: ['Endocrine & metabolic', /\b(diabet\w*|glucose|hba1c|insulin|thyroid|tsh|obes\w*|\bbmi\b|weight|cholesterol|lipid\w*|metabolic|cortisol|vitamin d)\b/i],
  gi: ['Digestive & liver', /\b(liver|hepat\w*|\balt\b|\bast\b|bowel|gastr\w*|nausea|vomit\w*|diarrh\w*|constipat\w*|abdominal|reflux|ibs|crohn\w*|colitis|pancrea\w*)\b/i],
  haem: ['Blood', /\b(anaem\w*|anem\w*|haemoglobin|hemoglobin|\bhb\b|platelet\w*|coagul\w*|\binr\b|ferritin|iron|bleed\w*|thromb\w*|leukocyt\w*|\bwbc\b)\b/i],
  immune: ['Immune & infection', /\b(infect\w*|fever|sepsis|\bcrp\b|antibiot\w*|inflamm\w*|allerg\w*|immun\w*|viral|bacterial|covid|vaccin\w*)\b/i],
  mental: ['Mental health & sleep', /\b(depress\w*|anxi\w*|sleep|insomnia|mood|stress|burnout|psych\w*|wellbeing|fatigue)\b/i],
  skin: ['Skin', /\b(skin|derma\w*|rash|eczema|psoria\w*|wound|ulcer|lesion)\b/i],
  repro: ['Reproductive & pregnancy', /\b(pregnan\w*|obstet\w*|menstru\w*|menopaus\w*|fertil\w*|gestation\w*|postpartum|pcos)\b/i],
};

// Measured parameters: a name followed by a number, e.g. "BP 142/90", "HbA1c 7.2%", "VO2max: 48".
const PARAMS = /\b(BP|SBP|DBP|HR|RR|SpO2|Temp|HbA1c|glucose|CRP|ESR|eGFR|creatinine|Hb|WBC|platelets|INR|ALT|AST|TSH|BMI|weight|VO2 ?max|FEV1|FVC|GCS|VAS|NRS|pain score|ROM|PHQ-?9|GAD-?7|MMSE|MoCA|ODI|KOOS|WOMAC|DAS28|6MWT|6-minute walk|LVEF|EF|NIHSS|mRS|Barthel|LDL|HDL|cholesterol|troponin|ferritin|vitamin D|lactate|steps)\s*[:=]?\s*\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?/gi;
const OUT = [
  ['improved', /\b(improv\w*|resolv\w*|recover\w*|better|reduc\w* (pain|symptom\w*)|remission|normali[sz]ed|returned to (play|sport|work)|discharged well)\b/i],
  ['worsened', /\b(worse\w*|deteriorat\w*|progress\w* (of|to)|relaps\w*|readmit\w*|complicat\w*|failed|declin\w*)\b/i],
  ['unchanged', /\b(no change|unchanged|stable|persist\w*|no improvement)\b/i],
];

export function tagRecord(text) {
  const t = String(text || '');
  const sys = Object.entries(SYSTEMS).map(([k, [, re]]) => [k, (t.match(new RegExp(re.source, 'gi')) || []).length]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const params = [...new Set((t.match(PARAMS) || []).map(x => x.replace(/\s+/g, ' ').trim()))].slice(0, 12);
  const outcome = (OUT.find(([, re]) => re.test(t)) || ['unknown'])[0];
  return { system: sys[0]?.[0] || 'other', systems: sys.map(x => x[0]).slice(0, 4), params, outcome };
}

// CSV with quotes, a header row; JSON array of objects or strings; otherwise paragraphs, or lines when there are no blank lines.
export function parseRecords(raw, format = 'auto') {
  const s = String(raw || '').replace(/^\ufeff/, '').trim(); if (!s) return [];
  const fmt = format !== 'auto' ? format : /^\s*[\[{]/.test(s) ? 'json' : (s.split('\n')[0].split(',').length >= 3 && s.split('\n').length > 1 ? 'csv' : 'text');
  if (fmt === 'json') {
    let j; try { j = JSON.parse(s); } catch { throw new Error('That JSON does not parse'); }
    const arr = Array.isArray(j) ? j : Array.isArray(j.records) ? j.records : [j];
    return arr.map(o => typeof o === 'string' ? { text: o, fields: {} } : { text: Object.entries(o || {}).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('; '), fields: flat(o) });
  }
  if (fmt === 'csv') {
    const rows = csvRows(s); const head = (rows.shift() || []).map(x => x.trim() || 'field');
    return rows.filter(r => r.some(c => c.trim())).map(r => { const fields = Object.fromEntries(head.map((k, i) => [k, (r[i] || '').trim()])); return { text: head.map((k, i) => (r[i] || '').trim() ? `${k}: ${(r[i] || '').trim()}` : '').filter(Boolean).join('; '), fields }; });
  }
  const parts = /\n\s*\n/.test(s) ? s.split(/\n\s*\n/) : s.split('\n');
  return parts.map(x => x.trim()).filter(Boolean).map(text => ({ text, fields: {} }));
}
const flat = o => Object.fromEntries(Object.entries(o || {}).slice(0, 40).map(([k, v]) => [String(k).slice(0, 60), String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, 300)]));
function csvRows(s) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// L2-normalise then int8-quantise; base64 for D1.
export function packVec(v) {
  let m = 0; for (const x of v) m = Math.max(m, Math.abs(x)); m = m || 1; // scale by the largest component: keeps more precision than unit scaling
  const b = new Int8Array(v.length); for (let i = 0; i < v.length; i++) b[i] = Math.round((v[i] / m) * 127);
  let bin = ''; const u = new Uint8Array(b.buffer); for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
  return btoa(bin);
}
export function unpackVec(b64) { const bin = atob(b64); const b = new Int8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = (bin.charCodeAt(i) << 24) >> 24; return b; }
// Cosine similarity of two packed vectors.
export function sim(a, b) { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 0; }

// Plain counts over a set of tagged records, for the charts.
export function profile(items) {
  const bySys = {}, byOut = {}, sysOut = {}, params = {}, pairs = {};
  for (const r of items) {
    for (const s of (r.systems?.length ? r.systems : [r.system || 'other'])) bySys[s] = (bySys[s] || 0) + 1;
    const ss = [...new Set(r.systems || [])].sort(); for (let i = 0; i < ss.length; i++) for (let j = i + 1; j < ss.length; j++) { const k = ss[i] + '|' + ss[j]; pairs[k] = (pairs[k] || 0) + 1; }
    byOut[r.outcome || 'unknown'] = (byOut[r.outcome || 'unknown'] || 0) + 1;
    const k = r.system || 'other'; (sysOut[k] ||= {}); sysOut[k][r.outcome || 'unknown'] = (sysOut[k][r.outcome || 'unknown'] || 0) + 1;
    for (const p of r.params || []) { const name = (p.match(/^(?:6-minute walk|pain score|vitamin D|VO2 ?max|[A-Za-z][A-Za-z0-9]*(?:-\d+)?)/i)?.[0] || p).toUpperCase().replace(/\s+/g, ' '); params[name] = (params[name] || 0) + 1; }
  }
  const lab = k => SYSTEMS[k]?.[0] || 'Other';
  return {
    systems: Object.entries(bySys).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, label: lab(k), n })),
    outcomes: Object.entries(byOut).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k, n })),
    outcomeBySystem: Object.entries(sysOut).map(([k, o]) => ({ key: k, label: lab(k), ...o, n: Object.values(o).reduce((a, b) => a + b, 0) })).sort((a, b) => b.n - a.n),
    params: Object.entries(params).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([label, n]) => ({ label, n })),
    // Records that mention two body systems together: a co-mention count, not a statistical correlation.
    pairs: Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, n]) => { const [a, b] = k.split('|'); return { a, b, la: lab(a), lb: lab(b), n }; }),
  };
}

// Keyword side of the hybrid search: share of the question's content words (and measured-parameter names) found in a
// record. Catches exact clinical terms (HbA1c, ACL, FEV1) that embeddings can blur, and keeps search working without vectors.
const STOP = new Set('the a an and or of in on for to with without by at from is are was were be been what which who whom how why when where does did do than then that this these those patients patient records record show shows any all most more less vs versus between after before during their there about into over under per had has have having'.split(' '));
export const terms = q => [...new Set(String(q || '').toLowerCase().match(/[a-z0-9][a-z0-9.+-]{1,}/g) || [])].filter(w => !STOP.has(w) && w.length > 1).slice(0, 24);
export function kwScore(qTerms, text) {
  if (!qTerms.length) return 0; const t = String(text || '').toLowerCase(); let hit = 0;
  for (const w of qTerms) if (t.includes(w)) hit += w.length > 4 ? 1.2 : 1;
  return Math.min(1, hit / (qTerms.length * 1.1));
}
