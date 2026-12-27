// MATRIX · full orbit of ONE condition. The condition sits at the centre; around it, on one ring, every angle the
// research has on it: internal biology, genes, host risk factors, environment, symptoms, body systems, testing,
// drugs, non-drug care, prevention, outcomes, linked conditions, study designs and rising research themes.
// Nothing is hand-written per condition: the ring is assembled live from open sources and grows as it loads —
//   Open Targets (drugs & clinical candidates by stage, genetic/target associations, phenotypes, similar diseases),
//   OpenAlex (the condition's own research keywords, and which are rising), MeSH 2026 (subtypes),
//   Europe PMC (how many papers study each parameter together with the condition, and pairs of parameters together),
//   ClinicalTrials.gov (registered trials), the Conditions lens (curated, graded links).
// Bars are research attention (papers that mention both), never proof of cause. Chords between parameters are
// "co-studied" links: their type comes from the domains (treatment → outcome reads "treats") and is labelled so.
import { h, store, toast } from './util.js';
import { epmcUrl, oaUrl } from './api.js';

const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';
const OT = 'https://api.platform.opentargets.org/api/v4/graphql';
const OA = 'https://api.openalex.org';
const CTG = 'https://clinicaltrials.gov/api/v2/studies';
const VER = 1, TTL = 24 * 3600e3, MAX_CACHE = 10;
const NOW_Y = new Date().getFullYear();

export const ORBIT_DOMAINS = [
  ['SUB', 'Subtypes & forms · MeSH'], ['CA', 'Cause & biology · internal'], ['GN', 'Genes & targets'], ['RF', 'Host & risk factors'],
  ['EN', 'Environment & external'], ['SX', 'Signs & symptoms'], ['SY', 'Body-system interaction'], ['DX', 'Testing & diagnosis'],
  ['TX', 'Treatment · drugs'], ['TN', 'Treatment · non-drug & care'], ['PV', 'Prevention & control'], ['CO', 'Outcomes & complications'],
  ['LC', 'Linked conditions'], ['ST', 'Studies & research designs'], ['RT', 'Research themes · rising'], ['USR', 'Your add-ups']];
// One colour per domain on the ring (bars), so the orbit reads as sectors.
export const ORBIT_COL = { SUB: '#c8b7ea', CA: '#b69cff', GN: '#9fb6ff', RF: '#e8cb8c', EN: '#8fd19e', SX: '#f0a37a', SY: '#ec9aa2', DX: '#8fb3e8',
  TX: '#9ed8cf', TN: '#7fcbbf', PV: '#b9e08a', CO: '#ff8f8f', LC: '#d7a6e8', ST: '#f2efe8', RT: '#ffd166', USR: '#ffffff' };

// Candidate parameters per domain: [label, [title/abstract terms]]. Only the ones the literature actually studies
// together with the condition stay on the ring (top N by papers), so every condition gets its own orbit.
const CAND = {
  CA: [['Inflammation', ['inflammation', 'inflammatory']], ['Immune response', ['immune response', 'immunity']], ['Cytokines', ['cytokine', 'interleukin']],
    ['Genetic variants', ['polymorphism', 'genetic variant', 'mutation']], ['Oxidative stress', ['oxidative stress']], ['Drug resistance', ['drug resistance', 'drug-resistant', 'antimicrobial resistance']],
    ['Microbiome', ['microbiome', 'microbiota']], ['Coagulation & endothelium', ['coagulation', 'endothelial']], ['Cell death', ['apoptosis', 'necrosis']],
    ['Metabolism', ['metabolism', 'metabolic']], ['Hormones', ['hormone', 'hormonal']], ['Autoimmunity', ['autoimmune', 'autoantibodies']],
    ['Epigenetics', ['epigenetic', 'DNA methylation']], ['Fibrosis & tissue remodelling', ['fibrosis', 'remodeling', 'remodelling']], ['Hypoxia', ['hypoxia', 'hypoxic']],
    ['Mechanical load & biomechanics', ['biomechanics', 'biomechanical', 'mechanical loading']], ['Pathogen & host invasion', ['pathogen', 'virulence', 'parasite']]],
  RF: [['Children', ['children', 'paediatric', 'pediatric']], ['Older adults', ['elderly', 'older adults']], ['Pregnancy', ['pregnancy', 'pregnant']],
    ['Sex & gender differences', ['sex differences', 'gender differences']], ['Malnutrition', ['malnutrition', 'undernutrition', 'stunting']], ['Obesity', ['obesity', 'overweight']],
    ['Smoking & tobacco', ['smoking', 'tobacco']], ['Alcohol', ['alcohol']], ['Physical inactivity', ['physical inactivity', 'sedentary']],
    ['Family history & heritability', ['family history', 'heritability']], ['Immunosuppression', ['immunosuppression', 'immunocompromised']], ['Diet', ['diet', 'dietary']],
    ['Sleep', ['sleep']], ['Psychosocial stress', ['psychosocial stress', 'chronic stress']]],
  EN: [['Climate & temperature', ['climate', 'temperature']], ['Rainfall & seasons', ['rainfall', 'seasonal', 'monsoon']], ['Altitude', ['altitude']],
    ['Air pollution', ['air pollution', 'particulate matter']], ['Water & sanitation', ['sanitation', 'drinking water']], ['Urbanisation', ['urbanization', 'urbanisation']],
    ['Poverty & socioeconomic status', ['poverty', 'socioeconomic']], ['Housing', ['housing']], ['Occupation & work', ['occupational']],
    ['Travel & migration', ['travel', 'travellers', 'migrants']], ['Vectors · mosquitoes, ticks, flies', ['mosquito', 'mosquitoes', 'tick-borne', 'sandfly']],
    ['Animals & zoonosis', ['zoonotic', 'livestock', 'animal reservoir']], ['Land use & deforestation', ['deforestation', 'land use', 'irrigation']],
    ['Conflict & displacement', ['refugee', 'refugees', 'displaced']], ['Access to care', ['access to care', 'health care access', 'healthcare access']],
    ['Rural settings', ['rural']], ['Education & literacy', ['educational level', 'health literacy']], ['Food insecurity', ['food insecurity']],
    ['Chemical exposures', ['pesticide', 'heavy metal', 'chemical exposure']], ['Hospital-acquired', ['nosocomial', 'hospital-acquired']], ['Sport & training load', ['training load', 'athletes']]],
  SX: [['Fever', ['fever', 'febrile']], ['Pain', ['pain']], ['Fatigue', ['fatigue']], ['Headache', ['headache']], ['Anaemia', ['anemia', 'anaemia']],
    ['Cough', ['cough']], ['Breathlessness', ['dyspnea', 'dyspnoea', 'shortness of breath']], ['Nausea & vomiting', ['nausea', 'vomiting']], ['Diarrhoea', ['diarrhea', 'diarrhoea']],
    ['Rash', ['rash']], ['Weight loss', ['weight loss']], ['Seizures', ['seizure', 'seizures', 'convulsions']], ['Jaundice', ['jaundice']],
    ['Coma & altered consciousness', ['coma', 'altered consciousness', 'delirium']], ['Swelling & oedema', ['edema', 'oedema', 'swelling']], ['Bleeding', ['bleeding', 'hemorrhage', 'haemorrhage']],
    ['Depression & anxiety', ['depression', 'anxiety']], ['Stiffness & reduced function', ['stiffness', 'functional limitation']], ['Itch', ['pruritus', 'itching']], ['Vision problems', ['visual impairment', 'blurred vision']]],
  SY: [['Brain & nerves', ['brain', 'neurological', 'cerebral']], ['Heart', ['cardiac', 'heart']], ['Lungs & airways', ['lung', 'pulmonary', 'respiratory']], ['Kidneys', ['kidney', 'renal']],
    ['Liver', ['liver', 'hepatic']], ['Blood & red cells', ['erythrocyte', 'red blood cell', 'hematological', 'haematological']], ['Immune system', ['immune system', 'lymphocytes', 'T cells']],
    ['Skin', ['skin', 'cutaneous']], ['Eyes', ['retina', 'ocular', 'retinal']], ['Gut', ['intestinal', 'gastrointestinal', 'gut']], ['Bones & joints', ['bone', 'joint']],
    ['Muscles & tendons', ['muscle', 'tendon']], ['Endocrine glands', ['endocrine', 'thyroid', 'insulin']], ['Placenta & reproduction', ['placenta', 'placental', 'reproductive']],
    ['Mind & cognition', ['cognitive', 'mental health']], ['Blood vessels', ['vascular', 'endothelium']], ['Spleen', ['spleen', 'splenic', 'splenomegaly']]],
  DX: [['Clinical examination', ['clinical examination', 'physical examination']], ['Microscopy & smears', ['microscopy', 'blood smear']], ['Rapid & point-of-care tests', ['rapid diagnostic test', 'rapid diagnostic tests', 'point-of-care']],
    ['PCR & molecular tests', ['PCR', 'polymerase chain reaction', 'molecular diagnosis']], ['Serology & antibodies', ['serology', 'serological', 'ELISA']], ['Culture', ['culture-positive', 'blood culture']],
    ['Blood counts & chemistry', ['complete blood count', 'hemoglobin', 'haemoglobin']], ['Biomarkers', ['biomarker', 'biomarkers']], ['X-ray', ['radiograph', 'radiography', 'X-ray']],
    ['CT', ['computed tomography']], ['MRI', ['magnetic resonance imaging']], ['Ultrasound', ['ultrasound', 'ultrasonography']], ['Biopsy & histopathology', ['biopsy', 'histopathology']],
    ['Genetic testing & sequencing', ['genetic testing', 'genome sequencing', 'whole-genome sequencing']], ['Screening', ['screening']], ['Questionnaires & scales', ['questionnaire']],
    ['Functional & movement tests', ['functional test', 'gait analysis', 'range of motion']], ['AI & machine learning', ['machine learning', 'deep learning', 'artificial intelligence']], ['ECG', ['electrocardiogram', 'electrocardiography']]],
  TN: [['Surgery', ['surgery', 'surgical']], ['Physiotherapy & rehabilitation', ['physiotherapy', 'physical therapy', 'rehabilitation']], ['Exercise therapy', ['exercise therapy', 'exercise training', 'exercise intervention']],
    ['Nutrition therapy', ['nutritional supplementation', 'dietary intervention', 'nutritional support']], ['Psychological therapy', ['cognitive behavioral therapy', 'cognitive behavioural therapy', 'psychotherapy']],
    ['Education & self-management', ['patient education', 'self-management']], ['Supportive care · fluids, transfusion', ['supportive care', 'blood transfusion', 'fluid resuscitation']], ['Intensive care', ['intensive care']],
    ['Traditional & herbal medicine', ['traditional medicine', 'herbal', 'medicinal plants']], ['Devices & orthoses', ['orthosis', 'brace', 'medical device']], ['Radiotherapy', ['radiotherapy']],
    ['Transplantation', ['transplantation']], ['Community health workers', ['community health worker', 'community health workers']], ['Telemedicine & digital health', ['telemedicine', 'mHealth', 'digital health']],
    ['Palliative care', ['palliative care']], ['Gene & cell therapy', ['gene therapy', 'cell therapy']], ['Monoclonal antibodies', ['monoclonal antibody', 'monoclonal antibodies']]],
  PV: [['Vaccination', ['vaccine', 'vaccination', 'immunization']], ['Screening programmes', ['screening program', 'screening programme', 'mass screening']], ['Health education & awareness', ['health education', 'awareness']],
    ['Vector control', ['vector control', 'indoor residual spraying', 'larviciding']], ['Insecticide-treated nets', ['bed nets', 'bednets', 'insecticide-treated nets']], ['Prophylaxis & chemoprevention', ['prophylaxis', 'chemoprevention', 'preventive therapy']],
    ['Mass drug administration', ['mass drug administration']], ['Lifestyle modification', ['lifestyle intervention', 'lifestyle modification']], ['Hand hygiene & WASH', ['hand hygiene', 'handwashing']],
    ['Surveillance', ['surveillance']], ['Policy & guidelines', ['health policy', 'guidelines']], ['Contact tracing', ['contact tracing']], ['Injury prevention', ['injury prevention']],
    ['Elimination & eradication', ['elimination', 'eradication']], ['Early detection', ['early detection', 'early diagnosis']]],
  CO: [['Mortality', ['mortality', 'death', 'case fatality']], ['Hospitalisation', ['hospitalization', 'hospitalisation', 'hospital admission']], ['Severe disease', ['severe', 'severity']],
    ['Complications', ['complication', 'complications']], ['Recurrence & relapse', ['recurrence', 'relapse']], ['Disability & function', ['disability', 'functional impairment']],
    ['Quality of life', ['quality of life']], ['Costs & economic burden', ['economic burden', 'cost of illness', 'costs']], ['Burden of disease · DALYs', ['DALY', 'disability-adjusted', 'burden of disease']],
    ['Long-term sequelae', ['sequelae', 'long-term outcomes']], ['Treatment failure', ['treatment failure']], ['Return to work or sport', ['return to sport', 'return to work']],
    ['Birth outcomes', ['low birth weight', 'preterm birth', 'stillbirth']], ['Cognitive & developmental outcomes', ['cognitive impairment', 'neurodevelopment', 'neurodevelopmental']]],
};
// Study designs: [label, Europe PMC clause]
const DESIGNS = [['Randomised controlled trials', 'PUB_TYPE:"randomized controlled trial"'], ['Systematic reviews', 'PUB_TYPE:"systematic review"'], ['Meta-analyses', 'PUB_TYPE:"meta-analysis"'],
  ['Clinical trials · any', 'PUB_TYPE:"clinical trial"'], ['Cohort studies', 'TITLE_ABS:"cohort"'], ['Case–control studies', 'TITLE_ABS:"case-control"'], ['Cross-sectional studies', 'TITLE_ABS:"cross-sectional"'],
  ['Qualitative research', 'TITLE_ABS:"qualitative"'], ['Case reports', 'PUB_TYPE:"case reports"'], ['Economic evaluations', '(TITLE_ABS:"cost-effectiveness" OR TITLE_ABS:"economic evaluation")'],
  ['Guidelines', '(PUB_TYPE:"practice guideline" OR PUB_TYPE:"guideline")'], ['Animal models', '(TITLE_ABS:"mouse model" OR TITLE_ABS:"animal model" OR TITLE_ABS:"murine")'], ['In vitro & lab studies', 'TITLE_ABS:"in vitro"'],
  ['Mathematical & modelling studies', '(TITLE_ABS:"mathematical model" OR TITLE_ABS:"modelling study" OR TITLE_ABS:"modeling study")'], ['Preprints', 'SRC:PPR']];
// Domain pairs whose top parameters are tested together for chords, and the relation the pairing reads as.
const PAIRS = [['TN', 'CO', 'TREATS', 3], ['TX', 'CO', 'TREATS', 3], ['PV', 'EN', 'PROTECTS', 3], ['DX', 'SX', 'MEASURES', 3], ['CA', 'SY', 'MEDIATES', 3], ['EN', 'CO', 'ASSOC', 3],
  ['RF', 'CO', 'ASSOC', 2], ['SX', 'SY', 'ASSOC', 2], ['PV', 'RF', 'PROTECTS', 2], ['TX', 'SY', 'ASSOC', 2], ['LC', 'SY', 'ASSOC', 2]];
const PAIR_VERB = { TREATS: 'treatment ↔ outcome', PROTECTS: 'prevention ↔ exposure', MEASURES: 'test ↔ sign', MEDIATES: 'mechanism ↔ organ', ASSOC: 'co-studied' };
const STAGE = { APPROVAL: [7, 'Approved'], PHASE_4: [6, 'Phase 4'], PHASE_3: [5, 'Phase 3'], PHASE_2_3: [4, 'Phase 2/3'], PHASE_2: [3, 'Phase 2'], PHASE_1_2: [2, 'Phase 1/2'], PHASE_1: [1, 'Phase 1'], EARLY_PHASE_1: [0.5, 'Early phase 1'] };

const normT = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const qt = s => '"' + String(s).replace(/"/g, '') + '"';
const ta = terms => '(' + terms.map(t => 'TITLE_ABS:' + qt(t)).join(' OR ') + ')';
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
const titleCase = s => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }
async function getJSON(url, opt = {}, tries = 2) {
  for (let k = 0; k < tries; k++) {
    try {
      const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(15000) });
      if (r.status === 429 || r.status >= 500) { await sleep(900 * (k + 1)); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (k === tries - 1) throw e; await sleep(600); }
  }
  throw new Error('no answer');
}
// Through the Evidara edge cache first (shared, so the next reader gets it instantly), straight to the source otherwise.
async function relayed(url, wrap, tries = 2) { const via = wrap(url); if (via && via !== url) { try { return await getJSON(via, {}, 1); } catch {} } return getJSON(url, {}, tries); }
async function epmcCount(q, tries = 3) {
  const j = await relayed(`${EPMC}?query=${encodeURIComponent(q)}&format=json&pageSize=1&resultType=idlist`, epmcUrl, tries);
  if (j?.hitCount == null) throw new Error('no count');
  return +j.hitCount;
}
async function otQuery(query, variables) {
  const j = await getJSON(OT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  if (j.errors?.length) throw new Error(j.errors[0].message);
  return j.data;
}

// The condition's Open Targets disease id: the hit whose cross-references carry its MeSH id, else a name/synonym match.
async function otDisease(cond) {
  const fits = (t, k) => { const n = normT(t), kw = k.split(' ').filter(w => w.length > 2), nw = n.split(' ').filter(w => w.length > 2); return n === k || (kw.length && kw.every(w => nw.includes(w)) && nw.length <= kw.length + 1); };
  for (const q of cond.terms.slice(0, 2)) {
    const d = await otQuery('query($q:String!){search(queryString:$q,entityNames:["disease"],page:{index:0,size:8}){hits{id name object{... on Disease{dbXRefs synonyms{terms}}}}}}', { q }).catch(() => null);
    const hits = d?.search?.hits || [];
    const byMesh = cond.meshId && hits.find(x => (x.object?.dbXRefs || []).some(r => r.toUpperCase() === 'MESH:' + cond.meshId));
    if (byMesh) return byMesh;
    const k = normT(q), hit = hits.find(x => [x.name, ...(x.object?.synonyms || []).flatMap(s => s.terms || [])].some(t => fits(t, k)));
    if (hit) return hit;
  }
  return null;
}
async function otProfile(id) {
  const d = await otQuery(`query($id:String!){disease(efoId:$id){id name description therapeuticAreas{name}
    drugAndClinicalCandidates{count rows{maxClinicalStage drug{id name drugType mechanismsOfAction{rows{mechanismOfAction targets{approvedSymbol}}}}}}
    associatedTargets(page:{index:0,size:12}){count rows{score target{id approvedSymbol approvedName}}}
    phenotypes(page:{index:0,size:30}){count rows{phenotypeHPO{id name}}}
    similarEntities(entityNames:["disease"],size:14){score object{... on Disease{id name dbXRefs}}}}}`, { id });
  return d?.disease || null;
}
// OpenAlex keywords of the condition's literature (all years since 2016, and the last three) → its own themes and momentum.
async function oaKeywords(terms) {
  const s = encodeURIComponent(terms.slice(0, 3).map(t => t.replace(/[|,"]/g, ' ').trim()).join(' OR '));
  const url = from => `${OA}/works?filter=title_and_abstract.search:${s},from_publication_date:${from}-01-01&group_by=keywords.id&per_page=60`;
  const [all, recent] = await Promise.all([relayed(url(2016), oaUrl), relayed(url(NOW_Y - 2), oaUrl)]);
  const rec = new Map((recent.group_by || []).map(g => [g.key, g.count]));
  return { total: all.meta?.count || 0, recentTotal: recent.meta?.count || 0, kws: (all.group_by || []).map(g => ({ id: g.key, name: g.key_display_name, n: g.count, r: rec.get(g.key) || 0 })) };
}
async function ctgCount(label) {
  try { const j = await getJSON(`${CTG}?query.cond=${encodeURIComponent(label)}&countTotal=true&pageSize=1`); return j.totalCount ?? null; } catch { return null; }
}

// Where an OpenAlex keyword belongs on the ring.
const KW_RULES = [['PV', /vaccin|prevent|control\b|elimination|eradicat|\bnets?\b|bednet|prophyla|surveillance|screening|chemoprevention|spraying/],
  ['TX', /\bdrugs?\b|antimalarial|antibiotic|antiviral|chemotherap|artemisinin|combination therapy|pharmaco|inhibitor|dosing|medication/],
  ['TN', /surgery|surgical|rehabilitat|physiotherap|exercise|therapy|treatment|management|care\b|nursing|medicinal plants|traditional medicine|herbal/],
  ['DX', /diagnos|\btests?\b|microscop|\bpcr\b|detection|imaging|biomarker|assay|sequencing|tomograph|ultrasound|radiograph/],
  ['EN', /vector|mosquito|anopheles|aedes|climate|transmission|africa|asia|america|europe|india|imported|travel|urban|rural|environment|season|rainfall|pollution|socioeconomic|poverty|epidemiolog|prevalence|incidence|outbreak|spatial|geograph/],
  ['RF', /children|child|pregnan|elderly|older|women|infant|adolescent|risk factor|\bage\b|obesity|smok|alcohol|nutrition/],
  ['CO', /mortality|severe|complication|outcome|burden|death|quality of life|disability|relapse|recurrence|prognos/],
  ['CA', /resistan|immun|pathogen|parasit|plasmodium|bacteri|virus|viral|gene\b|genetic|genom|mutation|inflamm|cytokine|mechanism|protein|cell|molecular|antigen|antibod|metabol|stress/]];
const kwDomain = name => { const s = name.toLowerCase(); for (const [d, re] of KW_RULES) if (re.test(s)) return d; return 'RT'; };

// ---------- the orbit itself ----------
// cond: { key, label, mesh, meshId, tree, terms[], curated:[{id,label,mesh,meshId,tree,type,grade,note,dir}], india }
// ctx:  { meshTree, meshKids, meshSize, ringIndex: label/mesh → conditions-lens node }
export async function orbitData(cond, ctx, { force = false } = {}) {
  const ck = 'orbit:' + VER + ':' + cond.key;
  const cached = force ? null : store.get(ck, null);
  const D = { lens: 'orbit', orbit: true, key: cond.key, cond, title: cond.label, center: cond.label.toUpperCase().slice(0, 28), domains: ORBIT_DOMAINS.map(d => [...d]),
    nodes: [], edges: [], treatment: [], total: 0, india: null, ctg: null, drugCount: 0, otName: '', themes: [], built: Date.now(), complete: false,
    sub: 'assembling the orbit…', findHint: 'e.g. a drug, test, symptom or exposure', sourceNote: '' };
  D.ck = ck;
  // Your add-ups: counted against the condition and put on the ring without rebuilding the rest.
  D.addUp = async label => { if (D.nodes.some(n => n.id === userId(label))) return null; const n = await userNode(D, label); D.nodes.push(n); reweight(D); finish(D); if (D.complete) save(D); return n; };
  D.dropUp = label => { const id = userId(label); D.nodes = D.nodes.filter(n => n.id !== id); D.edges = D.edges.filter(e => e.s !== id && e.t !== id); finish(D); if (D.complete) save(D); };
  const ensureAdds = async api => { for (const a of store.get('orbitAdd:' + cond.key, [])) { const n = await D.addUp(a.label).catch(() => null); if (n) api.addNodes([n]); } };
  D.grow = api => D.complete || D.growing ? ensureAdds(api).then(() => liveOnly(D)(api)) : (D.growing = true, grow(D, cond, ctx, api, ck).finally(() => { D.growing = false; }));
  if (cached && Date.now() - cached.built < TTL) { Object.assign(D, cached.D, { cond, built: cached.built, complete: true }); finish(D); return D; }
  // Phase A (fast, before the ring is shown): MeSH subtypes + curated links, so the ring opens with something real.
  const node = (d, label, extra = {}) => ({ id: d + ':' + normT(label).replace(/ /g, '-').slice(0, 60), d, label, terms: [label], grade: 'M', w: 0.3, ...extra });
  if (cond.tree && ctx.meshTree) {
    try {
      const bt = await ctx.meshTree(); const kids = ctx.meshKids(bt, cond.tree);
      const list = kids.flatMap(k => [k, ...ctx.meshKids(bt, k.tree).slice(0, 3)]).slice(0, 18);
      for (const k of list) { const size = ctx.meshSize(bt, k.tree); D.nodes.push(node('SUB', k.name, { mesh: k.name, meshId: k.id, tree: k.tree, cond: true, grade: 'B', badge: 'MeSH ' + k.tree, meta: `MeSH ${k.tree} · ${size} narrower`, desc: `A narrower MeSH heading under ${cond.label}. Open its own orbit to go deeper.`, w: Math.min(1, 0.25 + Math.log10(1 + size) / 2) })); }
    } catch {}
  }
  for (const c of cond.curated || []) {
    if (D.nodes.some(n => n.label === c.label)) continue;
    D.nodes.push(node('LC', c.label, { mesh: c.mesh, meshId: c.meshId, tree: c.tree, cond: true, ringId: c.id, grade: c.grade || 'C', badge: `Curated · ${c.type.toLowerCase()} · grade ${c.grade}`,
      meta: `curated link · grade ${c.grade}`, desc: `${c.dir === 'out' ? cond.label + ' → ' + c.label : c.label + ' → ' + cond.label}: ${c.type.toLowerCase()}${c.note ? ' (' + c.note + ')' : ''}. Curated textbook relationship in the Conditions lens, grade ${c.grade}.`, w: 0.55 }));
  }
  finish(D);
  return D;
}
const userId = label => 'USR:' + normT(label).replace(/ /g, '-').slice(0, 60);
async function userNode(D, label) {
  const c = await epmcCount(ta(D.cond.terms.slice(0, 3)) + ' AND ' + ta([label]), 3).catch(() => null);
  return { id: userId(label), d: 'USR', label, terms: [label], grade: 'M', c: c ?? 0, user: true, src: 'Europe PMC', anchor: D.cond.terms.slice(0, 3), anchorField: 'TITLE_ABS', badge: 'Your add-up', w: 0.3,
    meta: c == null ? 'could not be counted just now' : `${fmt(c)} papers with ${D.cond.label}${D.total ? ' (' + pct(c, D.total).toFixed(1) + '%)' : ''}`,
    desc: c == null ? `Added by you. Europe PMC did not answer — it will be counted on the next rebuild.` : `Added by you. ${fmt(c)} Europe PMC papers mention “${label}” together with ${D.cond.label} in the title or abstract.` };
}

function finish(D) {
  const nD = new Set(D.nodes.map(n => n.d)).size;
  D.sub = `${D.nodes.length} parameters · ${nD} domains${D.total ? ' · ' + D.total.toLocaleString() + ' papers' : ''}${D.complete ? '' : ' · assembling live…'}`;
  D.sourceNote = 'Orbit assembled live from Open Targets (drugs by clinical stage, genes, phenotypes, similar diseases), OpenAlex (research keywords and momentum), MeSH 2026, Europe PMC (papers mentioning each parameter together with the condition) and ClinicalTrials.gov. Bar length = research attention, not effect size or proof of cause. Chords = parameters studied together; their type is read from the domains and is not a graded causal claim. Curated Conditions-lens links keep their own grade.';
}
// Re-weight bars across the whole orbit (log of papers, relative to the most-studied parameter).
function reweight(D) {
  const counted = D.nodes.filter(n => n.c != null && n.d !== 'ST');
  const mx = Math.max(10, ...counted.map(n => n.c));
  for (const n of counted) n.w = Math.max(0.08, Math.min(1, Math.log10(1 + n.c) / Math.log10(1 + mx)));
  const st = D.nodes.filter(n => n.d === 'ST' && n.c != null), ms = Math.max(10, ...st.map(n => n.c));
  for (const n of st) n.w = Math.max(0.08, Math.log10(1 + n.c) / Math.log10(1 + ms));
}
const pct = (a, b) => b ? (100 * a / b) : 0;
const fmt = v => v.toLocaleString();

// Phases B–E run after the ring is on screen; api: { addNodes, addEdges, addLit, refresh, status }
async function grow(D, cond, ctx, api, ck) {
  const adds = store.get('orbitAdd:' + cond.key, []);
  const base = ta(cond.terms.slice(0, 3));
  const node = (d, label, extra = {}) => ({ id: d + ':' + normT(label).replace(/ /g, '-').slice(0, 60), d, label, terms: [label], grade: 'M', w: 0.3, anchor: cond.terms.slice(0, 3), anchorField: 'TITLE_ABS', ...extra });
  const have = new Set(D.nodes.map(n => n.id)), haveLbl = new Set(D.nodes.map(n => normT(n.label)));
  const push = list => { const fresh = list.filter(n => !have.has(n.id) && !haveLbl.has(normT(n.label))); fresh.forEach(n => { have.add(n.id); haveLbl.add(normT(n.label)); }); if (fresh.length) { D.nodes.push(...fresh); reweight(D); api.addNodes(fresh); } return fresh; };
  const steps = 8; let step = 0; const tick = t => api.status(t, ++step / steps);
  try {
    // B · totals, India share, registered trials
    api.status('Counting the literature…', 0.02);
    let [total, india, ctg] = await Promise.all([epmcCount(base, 5).catch(() => 0), epmcCount(base + ' AND AFF:"India"', 4).catch(() => null), ctgCount(cond.label)]);
    Object.assign(D, { total, india, ctg }); finish(D); api.refresh(); tick('Asking Open Targets…');
    const minC = () => Math.max(3, Math.round(total * 0.0008));

    // C · Open Targets: drugs by stage, genes, phenotypes, similar diseases
    let ot = null;
    try { const hit = await otDisease(cond); if (hit) { ot = await otProfile(hit.id); D.otName = ot?.name || ''; D.otId = hit.id; } } catch {}
    if (ot) {
      const seen = new Set();
      const drugs = (ot.drugAndClinicalCandidates?.rows || []).filter(r => STAGE[r.maxClinicalStage] && r.drug?.name).sort((a, b) => STAGE[b.maxClinicalStage][0] - STAGE[a.maxClinicalStage][0])
        .filter(r => { const k = r.drug.name.toLowerCase().replace(/ (phosphate|hydrochloride|sodium|sulfate|tetraphosphate|mesylate|citrate)$/, ''); if (seen.has(k)) return false; seen.add(k); return true; });
      D.drugCount = ot.drugAndClinicalCandidates?.count || drugs.length;
      const genes = (ot.associatedTargets?.rows || []).slice(0, 10);
      const gNodes = genes.map(r => node('GN', r.target.approvedSymbol, { terms: [r.target.approvedSymbol], grade: r.score >= 0.5 ? 'B' : r.score >= 0.3 ? 'C' : 'D', badge: `Open Targets score ${r.score.toFixed(2)}`, meta: `association ${r.score.toFixed(2)} · ${r.target.approvedName}`, desc: `${r.target.approvedName}. Open Targets association score ${r.score.toFixed(2)} (genetics, literature, animal models, pathways combined; 0–1).`, w: Math.max(0.15, r.score), ens: r.target.id }));
      const dNodes = drugs.slice(0, 16).map(r => { const [rank, st] = STAGE[r.maxClinicalStage]; const moa = (r.drug.mechanismsOfAction?.rows || [])[0];
        return node('TX', titleCase(r.drug.name), { terms: [r.drug.name.toLowerCase().replace(/ (phosphate|hydrochloride|sodium|sulfate|tetraphosphate|mesylate|citrate)$/, '')], grade: rank >= 7 ? 'A' : rank >= 5 ? 'B' : rank >= 3 ? 'C' : 'D', stage: st, badge: st + ' · ' + (r.drug.drugType || 'drug'),
          meta: `${st}${moa ? ' · ' + moa.mechanismOfAction : ''}`, desc: `${st} for ${D.otName || cond.label} (Open Targets / ChEMBL indications).${moa ? ' Mechanism: ' + moa.mechanismOfAction + (moa.targets?.length ? ' (' + moa.targets.map(t => t.approvedSymbol).slice(0, 4).join(', ') + ')' : '') + '.' : ''} Clinical stage is not proof it works for every patient.`,
          targets: (moa?.targets || []).map(t => t.approvedSymbol), w: 0.2 + rank / 9 }); });
      D.treatment = dNodes.map(n => ({ n: n.label, g: n.grade, eff: n.stage, src: 'Open Targets' }));
      const phen = (ot.phenotypes?.rows || []).map(r => r.phenotypeHPO?.name).filter(Boolean);
      const pNodes = phen.length >= 5 ? phen.slice(0, 14).map(p => node('SX', cap1(p), { terms: [p.toLowerCase()], grade: 'B', badge: 'HPO phenotype', meta: 'Human Phenotype Ontology', desc: `Listed phenotype of ${D.otName} (HPO, via Open Targets).`, hpo: true })) : [];
      const sim = (ot.similarEntities || []).map(s => s.object).filter(o => o?.name && normT(o.name) !== normT(ot.name) && !cond.terms.some(t => normT(t) === normT(o.name)))
        .filter(o => !/^(disease|infectious disease|parasitic infectious disease|genetic disease|cancer|neoplasm)$/i.test(o.name)).slice(0, 10)
        .map(o => { const m = (o.dbXRefs || []).find(x => /^MESH:D\d+$/i.test(x)); const ring = ctx.ringIndex?.(o.name, m ? m.split(':')[1].toUpperCase() : null);
          return node('LC', cap1(o.name), { cond: true, mesh: ring?.mesh, meshId: ring?.meshId || (m ? m.split(':')[1].toUpperCase() : null), tree: ring?.tree, ringId: ring?.id, grade: 'D', badge: 'Similar disease · Open Targets', meta: 'related in the literature (Open Targets)', desc: `Open Targets finds ${o.name} closely related to ${D.otName} in the literature (embedding similarity) — a research neighbour, not a causal link.` }); });
      push([...gNodes, ...dNodes, ...pNodes, ...sim]);
      // drug → gene chords where both are on the ring
      const sym = Object.fromEntries(gNodes.map(g => [g.label, g.id]));
      api.addEdges(dNodes.flatMap(dn => (dn.targets || []).filter(t => sym[t]).map(t => ({ s: dn.id, t: sym[t], type: 'TARGETS', grade: 'B', note: 'acts on this target (ChEMBL mechanism)' }))));
    }
    tick('Reading OpenAlex research themes…');

    // D · OpenAlex keywords → condition-specific parameters in the right domain, plus rising themes
    try {
      const kw = await oaKeywords(cond.terms);
      const baseRate = kw.total ? kw.recentTotal / kw.total : 0;
      const self = new Set(cond.terms.map(normT));
      const list = kw.kws.filter(k => !self.has(normT(k.name)) && k.n >= 5).map(k => ({ ...k, d: kwDomain(k.name), growth: baseRate && k.n >= 20 ? (k.r / k.n) / baseRate : null }));
      D.themes = list.filter(k => k.growth).slice(0, 40).sort((a, b) => b.growth - a.growth).map(k => ({ name: k.name, n: k.n, r: k.r, growth: k.growth }));
      const ringCond = k => ctx.ringIndex?.(k.name, null);
      push(list.slice(0, 45).map(k => { const rc = ringCond(k); const d = rc ? 'LC' : k.d;
        return node(d, cap1(k.name), { terms: [k.name], c: k.n, src: 'OpenAlex', cond: !!rc, mesh: rc?.mesh, meshId: rc?.meshId, tree: rc?.tree, ringId: rc?.id, growth: k.growth,
          badge: 'OpenAlex keyword', meta: `${fmt(k.n)} works since 2016${k.growth ? ` · ${k.growth >= 1.15 ? '↑ rising' : k.growth <= 0.85 ? '↓ cooling' : '→ steady'} (${k.growth.toFixed(2)}×)` : ''}`,
          desc: `${fmt(k.n)} OpenAlex works on ${cond.label} since 2016 carry the keyword “${k.name}”${k.r ? `, ${fmt(k.r)} of them since ${NOW_Y - 2}` : ''}.` }); }));
    } catch {}
    tick('Counting each angle in Europe PMC…');

    // E · generic candidates per domain, kept only where the literature studies them with the condition
    const jobs = [];
    for (const [d, list] of Object.entries(CAND)) { if (d === 'SX' && D.nodes.filter(n => n.hpo).length >= 5) continue; for (const [label, terms] of list) jobs.push({ d, label, terms }); }
    // drugs and linked conditions get counts too (bar = papers mentioning both)
    const counted = D.nodes.filter(n => (n.d === 'TX' || n.d === 'LC') && n.c == null);
    const res = new Map(); let done = 0;
    const N = jobs.length + counted.length + DESIGNS.length;
    // each domain goes onto the ring as soon as its own counts are in, so the orbit visibly fills sector by sector
    const left = {}; for (const j of jobs) left[j.d] = (left[j.d] || 0) + 1;
    const flush = d => {
      const top = jobs.filter(j => j.d === d && (res.get(j) || 0) >= minC()).sort((a, b) => (res.get(b) || 0) - (res.get(a) || 0)).slice(0, 10);
      push(top.map(j => { const c = res.get(j) || 0;
        return node(d, j.label, { terms: j.terms, c, src: 'Europe PMC', badge: 'Co-studied', meta: `${fmt(c)} papers with ${cond.label}${total ? ' (' + pct(c, total).toFixed(1) + '%)' : ''}`,
          desc: `${fmt(c)} Europe PMC papers mention ${j.label.toLowerCase()} (${j.terms.slice(0, 3).join(' / ')}) together with ${cond.label} in the title or abstract${total ? ` — ${pct(c, total).toFixed(1)}% of all ${fmt(total)} papers on it` : ''}.` }); }));
    };
    await pool([...jobs.map(j => ({ j })), ...counted.map(n => ({ n })), ...DESIGNS.map(x => ({ s: x }))], 10, async x => {
      try {
        if (x.j) res.set(x.j, await epmcCount(base + ' AND ' + ta(x.j.terms)));
        else if (x.n) { x.n.c = await epmcCount(base + ' AND ' + ta(x.n.mesh ? [x.n.mesh.replace(/,.*$/, ''), ...x.n.terms] : x.n.terms)); x.n.meta = `${fmt(x.n.c)} papers with ${cond.label} · ` + x.n.meta; }
        else { const c = await epmcCount(base + ' AND ' + x.s[1]); res.set(x.s, c); }
      } catch {}
      if (x.j && !--left[x.j.d] && total) flush(x.j.d);
      done++; if (done % 12 === 0) api.status(`Counting each angle in Europe PMC… ${done}/${N}`, (3 + 3 * done / N) / steps);
    });
    if (!total) { total = await epmcCount(base, 5).catch(() => 0); if (D.india == null) D.india = await epmcCount(base + ' AND AFF:"India"', 3).catch(() => null); D.total = total; finish(D); }
    if (!total) api.status('Europe PMC found no papers with these words in the title or abstract — the orbit will be thin.', 0.6);
    for (const n of counted) if (n.c != null && total) n.meta = n.meta.replace(/^([\d,]+ papers with [^·]+)· /, `$1(${pct(n.c, total).toFixed(1)}%) · `);
    for (const d of Object.keys(left)) if (!D.nodes.some(n => n.d === d && n.src === 'Europe PMC')) flush(d); // domains not flushed (no total at the time)
    reweight(D); api.refresh();
    const kept = [];
    const designs = DESIGNS.map(s => [s[0], res.get(s)]).filter(([, c]) => c != null);
    D.designs = designs;
    kept.push(...designs.filter(([, c]) => c > 0).map(([label, c]) => node('ST', label, { terms: [], c, src: 'Europe PMC', grade: 'M', badge: 'Study design', meta: `${fmt(c)} papers (${pct(c, total).toFixed(1)}%)`, desc: `${fmt(c)} papers on ${cond.label} are ${label.toLowerCase()} in Europe PMC.`, design: true })));
    if (D.ctg != null) kept.push(node('ST', 'Registered trials · ClinicalTrials.gov', { terms: [], c: D.ctg, grade: 'M', badge: 'Trial registry', meta: `${fmt(D.ctg)} registered studies`, desc: `${fmt(D.ctg)} studies registered on ClinicalTrials.gov for “${cond.label}”.`, design: true }));
    push(kept);
    for (const a of adds) { const n = await D.addUp(a.label).catch(() => null); if (n) { have.add(n.id); api.addNodes([n]); } }
    tick('Finding links between the angles…');

    // F · chords: top parameters of paired domains, studied together (with the condition)
    const top = d => D.nodes.filter(n => n.d === d && n.c > 0 && n.terms?.length).sort((a, b) => b.c - a.c);
    const pairs = PAIRS.flatMap(([a, b, type, k]) => top(a).slice(0, k).flatMap(x => top(b).slice(0, k).map(y => ({ x, y, type }))));
    let pd = 0;
    await pool(pairs, 10, async p => {
      try {
        const c = await epmcCount(base + ' AND ' + ta(p.x.terms.slice(0, 3)) + ' AND ' + ta(p.y.terms.slice(0, 3)));
        const share = c / Math.max(1, Math.min(p.x.c, p.y.c));
        if (c >= 5 && share >= 0.04) api.addEdges([{ s: p.x.id, t: p.y.id, type: p.type, grade: 'M', co: true, c, share,
          note: `co-studied in ${fmt(c)} papers on ${cond.label} (${(share * 100).toFixed(0)}% of the smaller set) · ${PAIR_VERB[p.type]}` }]);
      } catch {}
      if (++pd % 6 === 0) api.status(`Finding links between the angles… ${pd}/${pairs.length}`, (6 + pd / pairs.length) / steps);
    });
    // curated links among linked conditions that are on the Conditions ring
    if (ctx.curatedAmong) api.addEdges(ctx.curatedAmong(D.nodes.filter(n => n.ringId)));
    D.complete = true; D.built = Date.now(); finish(D); api.refresh(); tick('Orbit complete');
    save(D);
  } catch (e) { api.status('The orbit stopped early: ' + e.message, 1); }
  liveOnly(D)(api);
}
function save(D) {
  const ck = D.ck;
  const keep = ['lens', 'orbit', 'key', 'ck', 'title', 'center', 'domains', 'nodes', 'edges', 'treatment', 'total', 'india', 'ctg', 'drugCount', 'otName', 'otId', 'themes', 'designs', 'findHint'];
  const slim = Object.fromEntries(keep.map(k => [k, D[k]]));
  slim.nodes = D.nodes.map(({ out, inn, i, a, step, ...n }) => n); slim.edges = D.edges.map(({ S, T, ph, ...e }) => e);
  try {
    const idx = store.get('orbitIdx', []).filter(k => k !== ck); idx.push(ck);
    while (idx.length > MAX_CACHE) store.set(idx.shift(), null);
    store.set(ck, { built: D.built, D: slim }); store.set('orbitIdx', idx);
  } catch {}
}

// The live research loop: the newest reviews and trials on the condition, each linked to every parameter it names.
function liveOnly(D) {
  return async api => {
    const run = async () => {
      const base = '(' + D.cond.terms.slice(0, 3).map(t => 'TITLE:' + qt(t)).join(' OR ') + ')';
      const q = base + ' AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial")';
      let j; try { j = await relayed(`${EPMC}?query=${encodeURIComponent(q)}&format=json&pageSize=24&resultType=core&sort=${encodeURIComponent('P_PDATE_D desc')}`, epmcUrl); } catch { return; }
      const pats = D.nodes.filter(n => n.d !== 'ST' && n.d !== 'LIT').map(n => ({ id: n.id, res: (n.terms || []).filter(t => t.length >= 3).map(t => new RegExp('(^|[^a-z0-9])' + t.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)')) })).filter(p => p.res.length);
      const items = (j.resultList?.result || []).map(a => {
        const text = ((a.title || '') + ' ' + (a.abstractText || '')).toLowerCase().replace(/<[^>]+>/g, ' ');
        const links = pats.filter(p => p.res.some(r => r.test(text))).map(p => p.id).slice(0, 8);
        const design = (a.pubTypeList?.pubType || []).find(t => /meta|systematic|random/i.test(t)) || 'study';
        return { id: a.source + ':' + a.id, title: (a.title || '').replace(/<[^>]+>/g, ''), year: a.pubYear, journal: a.journalInfo?.journal?.title || a.bookOrReportDetails?.publisher || '', design, cited: a.citedByCount || 0, links,
          href: '#paper/' + encodeURIComponent(a.pmcid || (a.source + ':' + a.id)) };
      }).filter(it => it.links.length);
      api.addLit(items);
    };
    await run();
    const t = setInterval(() => { if (!api.alive()) return clearInterval(t); if (!document.hidden) run(); }, 10 * 60e3);
  };
}

// ---------- panels for the orbit (right-hand boards) ----------
// x: { D, byId(), focusNode, focusDom, stage, pn, rebuild(force), meshRing(), condBoard(), openOrbitOf(n) }
export function orbitPanels(x) {
  const { D, pn } = x;
  const el = {};
  const nodeBtn = (n, em) => h('button', { type: 'button', class: 'mx-rowb', onclick: () => go(n) }, h('span', {}, n.label), h('em', {}, em));
  const go = n => { const t = x.byId()[n.id]; if (!t) return; x.stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); x.focusNode(t); };
  el.status = h('div', { class: 'mx-loop' }, h('span', { class: 'mx-pulse' }), ' assembling…');
  el.prog = h('div', { class: 'rc-bar' }, h('i'));
  el.map = h('div', { class: 'mx-branches' });
  el.links = h('div', { class: 'mx-scroll' });
  el.tx = h('div', { class: 'mx-scroll' });
  el.ev = h('div', {});
  el.gaps = h('div', { class: 'mx-gaps' });
  el.rise = h('div', { class: 'mx-scroll' });
  el.live = h('div', { class: 'mx-livelist' });
  el.adds = h('div', { class: 'mx-kids' });
  const addQ = h('input', { type: 'text', class: 'mx-q', placeholder: 'add a parameter, e.g. hydroxyurea, heat waves, gait', 'aria-label': 'Add a parameter to this orbit' });
  const add = () => { const v = addQ.value.trim(); if (v.length < 3) { toast('Type at least 3 letters'); return; }
    const k = 'orbitAdd:' + D.key, list = store.get(k, []); if (list.some(a => normT(a.label) === normT(v))) { toast('Already in your add-ups'); return; }
    list.push({ label: v }); store.set(k, list); addQ.value = ''; toast('Counting “' + v + '” against ' + D.title + '…'); x.addUp(v); };
  addQ.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });

  const sections = [
    h('section', { class: 'mx-pn mx-wide', dataset: { k: 'orbit-status' } }, h('h3', {}, 'Orbit of ' + D.title, h('em', {}, 'assembled live · rebuilds every 24 h')), el.status, el.prog,
      h('div', { class: 'mx-scen' },
        h('button', { type: 'button', class: 'mx-b', onclick: () => x.rebuild(true) }, '⟳ Rebuild from sources'),
        x.condBoard ? h('button', { type: 'button', class: 'mx-b', onclick: () => x.condBoard() }, '◎ Condition dashboard') : '',
        D.cond.tree ? h('button', { type: 'button', class: 'mx-b', onclick: () => x.meshRing() }, 'MeSH hierarchy only') : '',
        h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(D.title)}` }, 'Research hub'),
        h('a', { class: 'mx-b', href: `#hub?q=${encodeURIComponent(D.title)}&ask=1` }, 'Ask Evidara AI'))),
    h('section', { class: 'mx-pn mx-wide', dataset: { k: 'orbit-map' } }, h('h3', {}, 'Every angle on ' + D.title, h('em', {}, 'domain → parameters · papers with the condition')), el.map),
    pn('Strongest connections', 'parameters studied together', el.links),
    pn('Treatment pipeline', 'Open Targets · by clinical stage', el.tx),
    pn('Evidence profile', 'study designs · registry', el.ev),
    pn('Research gaps', 'computed from the counts', el.gaps),
    pn('Rising themes', `OpenAlex keywords · since ${NOW_Y - 2} vs 2016–`, el.rise),
    pn('Research loop', 'newest reviews & trials · linked automatically', el.live),
    h('section', { class: 'mx-pn', dataset: { k: 'grow-this-orbit' } }, h('h3', {}, 'Grow this orbit', h('em', {}, 'your add-ups · kept on this device')),
      h('div', { class: 'mx-scen' }, addQ, h('button', { type: 'button', class: 'mx-b', onclick: add }, '+ Add')), el.adds,
      h('p', { class: 'mx-dim' }, 'Each add-up is counted against the condition in Europe PMC and linked to new studies that name it.')),
    h('section', { class: 'mx-pn mx-wide', dataset: { k: 'how-to-read-orbit' } }, h('h3', {}, 'How to read this orbit', h('em', {}, 'honest limits')),
      h('p', { class: 'mx-dim' }, 'Each sector is one angle on the condition. Bars show how much research studies that parameter together with the condition (words in the title or abstract), so they measure attention, not effect size, frequency in patients or cause. Drugs come from Open Targets with their highest clinical stage for this indication; approval does not mean it suits every patient. Genes carry the Open Targets association score. Chords join parameters that are studied together in papers on this condition; the label (treats, protects, measures) comes from the kind of parameters joined and is not a graded causal finding — open the papers before relying on one. Curated links from the Conditions lens keep their own grade. Word matching can miss synonyms or catch unrelated uses. Educational reference, not individual medical advice.')),
  ];

  const update = () => {
    const by = x.byId();
    // map
    el.map.replaceChildren(...D.domains.filter(([c]) => D.nodes.some(n => n.d === c)).map(([c, nm]) => { const ns = D.nodes.filter(n => n.d === c).sort((a, b) => (b.c ?? b.w * 1e6) - (a.c ?? a.w * 1e6));
      return h('div', {}, h('b', { onclick: () => x.focusDom(c), style: `color:${ORBIT_COL[c]}` }, nm + ' · ' + ns.length), h('div', { class: 'mx-kids' }, ...ns.slice(0, 24).map(n => h('button', { type: 'button', class: 'mx-chip', title: n.meta || '', onclick: () => go(n) }, n.label, n.c != null ? h('small', {}, ' ' + (n.c >= 1e4 ? Math.round(n.c / 1e3) + 'k' : n.c)) : n.stage ? h('small', {}, ' ' + n.stage) : '')))); }));
    // links
    const co = D.edges.filter(e => e.co || e.type === 'TARGETS').sort((a, b) => (b.c || 0) - (a.c || 0));
    el.links.replaceChildren(...(co.length ? co.slice(0, 24).map(e => h('div', { class: 'mx-li' }, h('span', { class: 'mx-ty' }, e.type.toLowerCase()), ' ',
      h('button', { type: 'button', class: 'mx-chip', onclick: () => by[e.s] && go(by[e.s]) }, by[e.s]?.label || e.s), ' ↔ ', h('button', { type: 'button', class: 'mx-chip', onclick: () => by[e.t] && go(by[e.t]) }, by[e.t]?.label || e.t),
      h('div', { class: 'mx-dim' }, e.note))) : [h('p', { class: 'mx-dim' }, D.complete ? 'No pair of top parameters is studied together often enough to draw a link.' : 'Links appear here as pairs are counted…')]));
    // treatment
    const drugs = D.nodes.filter(n => n.d === 'TX' && n.stage), non = D.nodes.filter(n => n.d === 'TN').sort((a, b) => b.c - a.c);
    const byStage = {}; for (const n of drugs) (byStage[n.stage] ||= []).push(n);
    el.tx.replaceChildren(
      ...(drugs.length ? Object.entries(byStage).map(([st, ns]) => h('div', { class: 'mx-cg' }, h('b', {}, st, h('em', {}, ' ' + ns.length)), h('div', { class: 'mx-kids' }, ...ns.map(n => h('button', { type: 'button', class: 'mx-chip', title: n.meta, onclick: () => go(n) }, n.label)))))
        : [h('p', { class: 'mx-dim' }, D.complete || D.otName ? 'Open Targets lists no drugs or clinical candidates for this condition.' : 'Asking Open Targets…')]),
      D.drugCount > drugs.length ? h('p', { class: 'mx-dim' }, `${drugs.length} of ${D.drugCount} drugs & candidates shown (highest stage first).`) : '',
      non.length ? h('div', { class: 'mx-cg' }, h('b', {}, 'Non-drug & care', h('em', {}, ' by papers')), h('div', { class: 'mx-kids' }, ...non.map(n => h('button', { type: 'button', class: 'mx-chip', onclick: () => go(n) }, n.label, h('small', {}, ' ' + n.c))))) : '');
    // evidence profile
    const ds = (D.designs || []).filter(([, c]) => c != null), dmax = Math.max(1, ...ds.map(([, c]) => c));
    el.ev.replaceChildren(
      h('p', {}, h('b', {}, D.total ? fmt(D.total) : '…'), ' papers name ', D.title, ' in the title or abstract', D.india != null && D.total ? [' · ', h('b', {}, pct(D.india, D.total).toFixed(1) + '%'), ' India-affiliated'] : '', D.ctg != null ? [' · ', h('b', {}, fmt(D.ctg)), ' registered trials'] : ''),
      ...ds.map(([l, c]) => h('div', { class: 'mx-dom' }, h('span', {}, l), h('i', { style: `width:${(100 * Math.log10(1 + c) / Math.log10(1 + dmax)).toFixed(1)}%;background:${ORBIT_COL.ST}` }), h('em', {}, fmt(c)))),
      ds.length ? '' : h('p', { class: 'mx-dim' }, 'Counting study designs…'));
    // gaps
    el.gaps.replaceChildren(...gapsOf(D).map(([t, s, tone]) => h('div', { class: 'mx-gap ' + (tone || '') }, h('b', {}, t), h('p', {}, s))));
    // rising
    el.rise.replaceChildren(...(D.themes?.length ? D.themes.slice(0, 14).map(t => { const n = D.nodes.find(z => normT(z.label) === normT(t.name)); return h('div', { class: 'mx-dom' }, h('span', {}, n ? h('button', { type: 'button', class: 'mx-chip', onclick: () => go(n) }, cap1(t.name)) : cap1(t.name)), h('i', { style: `width:${Math.min(100, 40 * t.growth).toFixed(0)}%;background:${t.growth >= 1 ? ORBIT_COL.RT : '#8a8a94'}` }), h('em', {}, `${t.growth.toFixed(2)}× · ${fmt(t.n)}`)); })
      : [h('p', { class: 'mx-dim' }, D.complete ? 'Too few keyworded works to measure momentum.' : 'Reading OpenAlex…')]));
    // adds
    const list = store.get('orbitAdd:' + D.key, []);
    el.adds.replaceChildren(...list.map(a => h('span', { class: 'mx-chip' }, a.label, ' ', h('button', { type: 'button', class: 'mx-x2', 'aria-label': 'Remove ' + a.label, onclick: () => { store.set('orbitAdd:' + D.key, list.filter(b => b !== a)); x.dropUp(a.label); } }, '×'))));
  };
  const status = (t, p) => { el.status.replaceChildren(h('span', { class: 'mx-pulse' + (p >= 1 ? '' : ' busy') }), ' ' + t); el.prog.firstChild.style.width = (100 * Math.min(1, p)).toFixed(0) + '%'; el.prog.hidden = p >= 1; };
  const live = items => { const by = x.byId();
    el.live.replaceChildren(...(items.length ? items.slice(0, 16).map(it => h('div', { class: 'mx-li' }, h('a', { href: it.href }, it.title), h('div', { class: 'mx-dim' }, `${it.design} · ${it.year || ''} → `, ...it.links.slice(0, 5).map(id => by[id] ? h('button', { type: 'button', class: 'mx-chip', onclick: () => go(by[id]) }, by[id].label) : ''))))
      : [h('p', { class: 'mx-dim' }, 'No recent reviews or trials matched yet.')])); };
  return { sections, update, status, live };
}

// Research gaps, from the numbers only (each stated with its basis).
function gapsOf(D) {
  const out = [], T = D.total, ds = Object.fromEntries((D.designs || []).filter(([, c]) => c != null));
  if (!T) return [['Waiting for the counts…', '', '']];
  const rct = ds['Randomised controlled trials'] || 0, sr = (ds['Systematic reviews'] || 0) + (ds['Meta-analyses'] || 0), obs = (ds['Cohort studies'] || 0) + (ds['Cross-sectional studies'] || 0) + (ds['Case–control studies'] || 0);
  if (D.designs) {
    out.push(rct / T < 0.01 ? ['Few randomised trials', `${fmt(rct)} RCTs = ${pct(rct, T).toFixed(2)}% of ${fmt(T)} papers. Most claims rest on observational or lab evidence.`, 'warn'] : ['Trials exist', `${fmt(rct)} RCTs (${pct(rct, T).toFixed(1)}% of papers).`, 'ok']);
    if (rct && sr / rct < 0.15) out.push(['Synthesis lags behind trials', `${fmt(sr)} systematic reviews / meta-analyses for ${fmt(rct)} RCTs — room for an up-to-date review.`, 'warn']);
    if (!rct && sr) out.push(['Reviews without trials', `${fmt(sr)} reviews but no RCTs — reviews here summarise weaker designs.`, 'warn']);
    if ((ds['Qualitative research'] || 0) < T * 0.003) out.push(['Patient voice is thin', `${fmt(ds['Qualitative research'] || 0)} qualitative studies.`, 'warn']);
    if ((ds['Economic evaluations'] || 0) < T * 0.002) out.push(['Little cost evidence', `${fmt(ds['Economic evaluations'] || 0)} economic evaluations — decisions on value lack data.`, 'warn']);
    if ((ds['Animal models'] || 0) + (ds['In vitro & lab studies'] || 0) > rct * 3 && rct < T * 0.02) out.push(['Bench-heavy field', `${fmt((ds['Animal models'] || 0) + (ds['In vitro & lab studies'] || 0))} animal / lab studies vs ${fmt(rct)} RCTs — translation gap.`, 'warn']);
    if (obs && rct && obs > 20 * rct) out.push(['Associations outnumber tests', `${fmt(obs)} observational studies vs ${fmt(rct)} RCTs.`, '']);
  }
  if (D.india != null) { const s = pct(D.india, T); out.push(s < 3 ? ['India under-represented', `${s.toFixed(1)}% of papers have an India affiliation.`, 'warn'] : [`India: ${s.toFixed(1)}% of papers`, 'India-affiliated share of all papers on this condition.', s >= 8 ? 'ok' : '']); }
  if (D.complete) {
    const drugs = D.nodes.filter(n => n.d === 'TX' && n.stage);
    if (D.otName && !drugs.some(n => n.stage === 'Approved')) out.push(['No approved drug listed', `Open Targets lists ${drugs.length} candidate${drugs.length === 1 ? '' : 's'}, none approved for this indication.`, 'warn']);
    if (!D.otName) out.push(['Not matched in Open Targets', 'No drugs, genes or phenotypes could be attached — the orbit relies on literature counts.', '']);
    // under-studied angles: kept parameters with the smallest share inside the main domains
    const thin = D.nodes.filter(n => ['EN', 'RF', 'SY', 'DX', 'TN', 'PV', 'CO'].includes(n.d) && n.c != null && !n.user).sort((a, b) => a.c - b.c).slice(0, 5);
    if (thin.length) out.push(['Least-studied angles on the ring', thin.map(n => `${n.label} (${fmt(n.c)})`).join(' · '), '']);
    const cooling = (D.themes || []).filter(t => t.growth < 0.8).slice(-3);  // themes are sorted fastest-rising first
    if (cooling.length) out.push(['Cooling themes', cooling.map(t => `${t.name} ${t.growth.toFixed(2)}×`).join(' · ') + ' — attention is moving elsewhere.', '']);
  }
  return out;
}
