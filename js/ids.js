// Member IDs: <DOMAIN>-<5 random chars><1 check char>, e.g. CARD-7K3QX7.
// Crockford base32 (no I, L, O, U) so IDs read aloud and type without confusion.
// The check char catches one-character typos and swapped neighbours.
// Final uniqueness is enforced by the server when accounts go live; in the browser it is a preview.

export const DOMAINS = [
  // code, label, Europe PMC query terms (used for the domain feed)
  ['ANES', 'Anaesthesiology', 'anesthesia OR anaesthesia OR anesthesiology'],
  ['CARD', 'Cardiology', 'cardiology OR cardiovascular OR "heart failure" OR arrhythmia'],
  ['CRIT', 'Critical care', '"critical care" OR "intensive care" OR sepsis'],
  ['DENT', 'Dentistry', 'dentistry OR dental OR periodontal OR "oral health"'],
  ['DERM', 'Dermatology', 'dermatology OR psoriasis OR eczema OR melanoma'],
  ['EMER', 'Emergency medicine', '"emergency medicine" OR "emergency department" OR trauma'],
  ['ENDO', 'Endocrinology', 'endocrinology OR diabetes OR thyroid OR obesity'],
  ['ENTO', 'ENT / Otorhinolaryngology', 'otolaryngology OR otorhinolaryngology OR "hearing loss" OR sinusitis'],
  ['FMED', 'Family medicine / General practice', '"primary care" OR "general practice" OR "family medicine"'],
  ['GAST', 'Gastroenterology & Hepatology', 'gastroenterology OR hepatology OR "inflammatory bowel" OR cirrhosis'],
  ['GENE', 'Medical genetics', '"medical genetics" OR "genetic testing" OR "rare disease" OR "genomic medicine"'],
  ['GERI', 'Geriatrics', 'geriatric OR "older adults" OR frailty OR "dementia care"'],
  ['HAEM', 'Haematology', 'hematology OR haematology OR anemia OR leukemia OR lymphoma'],
  ['IDIS', 'Infectious diseases', '"infectious disease" OR tuberculosis OR HIV OR malaria OR "antimicrobial resistance"'],
  ['IMED', 'Internal medicine', '"internal medicine" OR multimorbidity OR "hospital medicine"'],
  ['NEPH', 'Nephrology', 'nephrology OR "chronic kidney disease" OR dialysis'],
  ['NEUR', 'Neurology', 'neurology OR stroke OR epilepsy OR "multiple sclerosis" OR parkinson'],
  ['NURS', 'Nursing', 'nursing OR nurse-led OR "nursing care"'],
  ['NUTR', 'Nutrition & Dietetics', 'nutrition OR dietetics OR "dietary intervention"'],
  ['OBGY', 'Obstetrics & Gynaecology', 'obstetrics OR gynecology OR pregnancy OR "maternal health"'],
  ['OCCU', 'Occupational therapy', '"occupational therapy"'],
  ['ONCO', 'Oncology', 'oncology OR cancer OR tumour OR chemotherapy OR immunotherapy'],
  ['OPHT', 'Ophthalmology', 'ophthalmology OR glaucoma OR retina OR cataract'],
  ['ORTH', 'Orthopaedics', 'orthopedic OR orthopaedic OR fracture OR arthroplasty'],
  ['PAED', 'Paediatrics & Neonatology', 'pediatric OR paediatric OR neonatal OR "child health"'],
  ['PALL', 'Palliative care', '"palliative care" OR "end of life" OR hospice'],
  ['PATH', 'Pathology & Lab medicine', 'pathology OR histopathology OR "laboratory medicine"'],
  ['PHAR', 'Pharmacy & Pharmacology', 'pharmacology OR pharmacy OR "adverse drug" OR pharmacovigilance'],
  ['PHYS', 'Physiotherapy & Rehabilitation (general)', 'physiotherapy OR "physical therapy" OR "physical therapist" OR physiotherapist OR rehabilitation'],
  ['KINE', 'Kinesiology & kinesiotherapy', 'kinesiology OR kinesiotherapy OR "human movement science" OR "movement therapy"'],
  ['BIOM', 'Biomechanics', 'biomechanics OR biomechanical OR "gait analysis" OR kinematics OR "motion analysis"'],
  ['ADVP', 'Advanced physiotherapy practice', '"advanced practice physiotherapy" OR "advanced physiotherapy practitioner" OR "first contact physiotherapy" OR "extended scope physiotherapy" OR "advanced practice physical therapy"'],
  // Physiotherapy practice areas (WCPT / IFOMPT-recognised specialties and common sub-fields). Sports
  // physiotherapy is SPPT, below. Each is a full domain: valid member-ID prefix, its own Europe PMC feed.
  ['MSKP', 'Musculoskeletal / Orthopaedic physiotherapy', '"musculoskeletal physiotherapy" OR "orthopaedic physical therapy" OR "manual therapy" OR "low back pain" physiotherapy OR "joint mobilization"'],
  ['NEUP', 'Neurological physiotherapy', '"neurological physiotherapy" OR "neurological rehabilitation" OR "stroke rehabilitation" OR "gait training" OR "spinal cord injury" rehabilitation'],
  ['CRDP', 'Cardiorespiratory physiotherapy', '"cardiorespiratory physiotherapy" OR "cardiopulmonary rehabilitation" OR "pulmonary rehabilitation" OR "chest physiotherapy" OR "airway clearance"'],
  ['PAEP', 'Paediatric physiotherapy', '"paediatric physiotherapy" OR "pediatric physical therapy" OR "cerebral palsy" rehabilitation OR "developmental delay" OR "neurodevelopmental therapy"'],
  ['GERP', 'Geriatric physiotherapy', '"geriatric physiotherapy" OR "falls prevention" OR (frailty AND rehabilitation) OR ("balance training" AND "older adults")'],
  ['PELP', 'Pelvic, women\u2019s & men\u2019s health physiotherapy', '"pelvic floor" physiotherapy OR "women\u2019s health physiotherapy" OR "urinary incontinence" rehabilitation OR "pelvic pain" OR "antenatal" physiotherapy'],
  ['ICUP', 'Critical care & ICU physiotherapy', '"ICU physiotherapy" OR "early mobilization" critical care OR "critical illness" rehabilitation OR "mechanical ventilation" physiotherapy'],
  ['VESP', 'Vestibular & balance rehabilitation', '"vestibular rehabilitation" OR "balance rehabilitation" OR (vertigo AND physiotherapy) OR (dizziness AND rehabilitation) OR BPPV'],
  ['ONCP', 'Oncology & lymphoedema physiotherapy', '"oncology rehabilitation" OR "cancer rehabilitation" OR lymphoedema OR lymphedema OR "exercise oncology"'],
  ['WNDP', 'Integumentary & wound physiotherapy', '"wound care" physiotherapy OR "integumentary rehabilitation" OR "burn rehabilitation" OR "scar management"'],
  ['HNDT', 'Hand therapy', '"hand therapy" OR "upper limb rehabilitation" OR "tendon injury" rehabilitation OR "hand rehabilitation"'],
  ['AMPP', 'Amputee & prosthetic rehabilitation', '"amputee rehabilitation" OR "prosthetic rehabilitation" OR "gait rehabilitation" amputation OR "limb loss"'],
  ['MANP', 'Manual therapy & manipulative physiotherapy', '"manual therapy" OR "manipulative physiotherapy" OR "spinal manipulation" OR mobilization OR "soft tissue" therapy'],
  ['EXMP', 'Exercise & movement therapy', '"therapeutic exercise" OR "exercise therapy" OR "movement rehabilitation" OR "motor control" exercise'],
  ['ELTP', 'Electrophysical agents / electrotherapy', 'electrotherapy OR "electrophysical agents" OR TENS OR "therapeutic ultrasound" OR "laser therapy" rehabilitation'],
  ['ERGP', 'Occupational & ergonomic physiotherapy', '"occupational physiotherapy" OR ergonomics OR "work-related musculoskeletal" OR "return to work" rehabilitation'],
  ['CBRP', 'Community-based & tele-rehabilitation', '"community-based rehabilitation" OR telerehabilitation OR "home-based rehabilitation" OR "community physiotherapy"'],
  ['PSYC', 'Psychiatry & Mental health', 'psychiatry OR depression OR schizophrenia OR "mental health"'],
  ['PUBH', 'Public health & Epidemiology', '"public health" OR epidemiology OR "health policy"'],
  ['PULM', 'Pulmonology', 'pulmonology OR asthma OR COPD OR "respiratory disease"'],
  ['RADI', 'Radiology & Imaging', 'radiology OR imaging OR MRI OR "computed tomography"'],
  ['RHEU', 'Rheumatology', 'rheumatology OR "rheumatoid arthritis" OR lupus OR gout'],
  ['RSCH', 'Biomedical research', '"translational research" OR "clinical trial methodology" OR biomedical'],
  ['SPRT', 'Sports & Exercise medicine', '"sports medicine" OR "exercise training" OR athletes'],
  ['SPPT', 'Sports physiotherapy', '"sports physiotherapy" OR "sports physical therapy" OR "return to sport" OR "sports injury" OR "athletic injury" OR "injury prevention"'],
  ['SSCI', 'Sports science', '"sports science" OR "exercise physiology" OR biomechanics OR "strength and conditioning" OR "athletic performance" OR "training load"'],
  ['SURG', 'Surgery', 'surgery OR surgical OR laparoscopic OR perioperative'],
  ['UROL', 'Urology', 'urology OR prostate OR "urinary tract" OR "kidney stones"'],
  ['CTSU', 'Cardiothoracic surgery', '"cardiac surgery" OR "thoracic surgery" OR "cardiothoracic surgery" OR CABG'],
  ['NSUR', 'Neurosurgery', 'neurosurgery OR neurosurgical OR craniotomy OR "spine surgery"'],
  ['PLAS', 'Plastic & reconstructive surgery', '"plastic surgery" OR "reconstructive surgery" OR "burn care" OR "skin graft"'],
  ['VASC', 'Vascular surgery', '"vascular surgery" OR "aortic aneurysm" OR "peripheral arterial disease" OR endovascular'],
  ['PSUR', 'Paediatric surgery', '"pediatric surgery" OR "paediatric surgery" OR "neonatal surgery"'],
  ['COLR', 'Colorectal & GI surgery', '"colorectal surgery" OR "bariatric surgery" OR "hernia repair" OR "hepatobiliary surgery"'],
  ['TRAN', 'Transplant surgery', 'transplantation OR "organ transplant" OR "kidney transplant" OR "liver transplant"'],
  ['TRSU', 'Trauma & acute care surgery', '"trauma surgery" OR "acute care surgery" OR "damage control" OR polytrauma'],
  ['SONC', 'Surgical oncology', '"surgical oncology" OR mastectomy OR "cancer surgery" OR "resection margin"'],
  ['MAXF', 'Oral & maxillofacial surgery', '"maxillofacial surgery" OR "oral surgery" OR orthognathic'],
  ['ROBO', 'Minimally invasive & robotic surgery', '"robotic surgery" OR "robot-assisted" OR laparoscopy OR "minimally invasive surgery"'],
  ['PERI', 'Perioperative care & ERAS', 'perioperative OR "enhanced recovery after surgery" OR "surgical site infection" OR "postoperative complications"'],
  ['ALLI', 'Allergy & Immunology', 'allergy OR immunology OR anaphylaxis OR "immunodeficiency"'],
  ['SLEE', 'Sleep medicine', '"sleep medicine" OR "sleep apnea" OR insomnia OR "sleep disorders"'],
  ['PAIN', 'Pain medicine', '"pain medicine" OR "chronic pain" OR analgesia OR "pain management"'],
  ['TOXI', 'Toxicology & Poisoning', 'toxicology OR poisoning OR overdose OR envenomation'],
  ['FORE', 'Forensic medicine', '"forensic medicine" OR "forensic pathology" OR autopsy OR "medicolegal"'],
  ['TROP', 'Tropical & travel medicine', '"tropical medicine" OR dengue OR "neglected tropical" OR "travel medicine"'],
  ['SEXH', 'Sexual & reproductive health', '"sexual health" OR "sexually transmitted" OR contraception OR infertility'],
  ['ADOL', 'Adolescent medicine', '"adolescent health" OR "adolescent medicine" OR teenagers'],
  ['NUCM', 'Nuclear medicine', '"nuclear medicine" OR PET OR scintigraphy OR radiopharmaceutical'],
  ['RONC', 'Radiation oncology', '"radiation oncology" OR radiotherapy OR brachytherapy'],
  ['AVSP', 'Aerospace & occupational medicine', '"occupational medicine" OR "occupational health" OR "aviation medicine" OR "workplace injury"'],
  ['PARA', 'Paramedic & prehospital care', 'paramedic OR "emergency medical services" OR prehospital OR ambulance'],
  ['MIDW', 'Midwifery', 'midwifery OR midwife OR "labour care" OR "birth attendant"'],
  ['SLPT', 'Speech-language therapy', '"speech therapy" OR "speech-language" OR dysphagia OR aphasia'],
  ['AUDI', 'Audiology', 'audiology OR "hearing aid" OR "cochlear implant" OR tinnitus'],
  ['OPTO', 'Optometry', 'optometry OR "refractive error" OR "contact lens" OR myopia'],
  ['RADT', 'Radiography & imaging technology', 'radiographer OR radiography OR "radiologic technologist" OR "imaging technology"'],
  ['MLAB', 'Medical laboratory science', '"medical laboratory" OR "clinical laboratory" OR "laboratory technician" OR "point-of-care testing"'],
  ['RESP', 'Respiratory therapy', '"respiratory therapy" OR "mechanical ventilation" OR "oxygen therapy" OR spirometry'],
  ['ANTE', 'Anaesthesia & OT technology', '"anesthesia technician" OR "operating room" OR "operating theatre" OR "surgical technologist" OR perfusionist'],
  ['PROS', 'Prosthetics & orthotics', 'prosthetics OR orthotics OR prosthesis OR orthosis OR amputee'],
  ['PODI', 'Podiatry', 'podiatry OR "diabetic foot" OR "foot orthoses" OR podiatric'],
  ['CHIR', 'Chiropractic & manual therapy', 'chiropractic OR "manual therapy" OR "spinal manipulation" OR osteopathic'],
  ['DHYG', 'Dental hygiene & dental technology', '"dental hygiene" OR "dental hygienist" OR "dental technology" OR "oral hygiene"'],
  ['CPSY', 'Clinical psychology & counselling', '"clinical psychology" OR psychotherapy OR counselling OR "cognitive behavioural therapy"'],
  ['SOCW', 'Medical social work', '"social work" OR "social worker" OR "social determinants of health"'],
  ['HINF', 'Health informatics & digital health', '"health informatics" OR "digital health" OR telemedicine OR "electronic health record"'],
  ['DIAL', 'Dialysis & renal technology', 'hemodialysis OR haemodialysis OR "dialysis technician" OR "peritoneal dialysis"'],
  ['CVTE', 'Cardiovascular technology', 'echocardiography OR electrocardiography OR "cardiac catheterization" OR "cardiovascular technologist"'],
  ['NEUT', 'Neurophysiology technology', 'electroencephalography OR "nerve conduction" OR electromyography OR polysomnography'],
  ['PHLE', 'Phlebotomy & transfusion', 'phlebotomy OR "blood transfusion" OR "blood bank" OR venipuncture'],
  ['COMH', 'Community health workers', '"community health worker" OR "lay health worker" OR ASHA OR "village health"'],
  ['HADM', 'Health administration & quality', '"health administration" OR "hospital management" OR "quality improvement" OR "patient safety"'],
  ['YOGA', 'Yoga, AYUSH & integrative care', 'yoga OR ayurveda OR "integrative medicine" OR "traditional medicine"'],
  ['STUD', 'Student (medical / allied)', '"medical education" OR "medical students" OR curriculum'],
  ['ALLD', 'Allied health (other)', '"allied health" OR paramedic OR "speech therapy"'],
];

export const domainByCode = code => DOMAINS.find(d => d[0] === code);

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32

// Luhn mod 32: the check character is always a letter or digit, and it catches every single-character typo
// and most swaps of neighbouring characters.
function checkChar(body) {
  let sum = 0, factor = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    let add = factor * ALPHA.indexOf(body[i]);
    add = Math.floor(add / 32) + (add % 32);
    sum += add; factor = factor === 2 ? 1 : 2;
  }
  return ALPHA[(32 - (sum % 32)) % 32];
}

export function newId(code) {
  if (!domainByCode(code)) throw new Error('Unknown domain ' + code);
  const b = new Uint8Array(5); crypto.getRandomValues(b);
  const body = Array.from(b, x => ALPHA[x & 31]).join('');
  return `${code}-${body}${checkChar(body)}`;
}

export function parseId(raw) {
  const s = String(raw || '').toUpperCase().replace(/\s+/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  const m = s.match(/^([A-Z]{4})-([0-9A-HJKMNP-TV-Z]{5})([0-9A-HJKMNP-TV-Z])$/);
  if (!m) return { ok: false, reason: 'Format is DOMAIN-XXXXXC, e.g. CARD-7K3QX7' };
  const d = domainByCode(m[1]);
  if (!d) return { ok: false, reason: `Unknown domain code ${m[1]}` };
  if (checkChar(m[2]) !== m[3]) return { ok: false, reason: 'Check character does not match: probably a typo' };
  return { ok: true, id: `${m[1]}-${m[2]}${m[3]}`, code: m[1], domain: d[1] };
}

// ORCID iD check digit (ISO 7064 MOD 11-2), as specified by ORCID.
export function validOrcid(raw) {
  const s = String(raw || '').trim().replace(/^https?:\/\/orcid\.org\//i, '');
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(s)) return false;
  const d = s.replace(/-/g, '');
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(d[i])) * 2;
  const r = (12 - (total % 11)) % 11;
  return d[15] === (r === 10 ? 'X' : String(r));
}
