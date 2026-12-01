// Free research-learning: courses, programmes, handbooks, tools and textbooks that cost nothing to learn from.
// Hand-picked; every link was opened and answered on 2026-12-01. "FREE" = free to learn and free certificate (or no
// certificate); "Free to learn" = the course is free, only an optional certificate costs money (clearly labelled).
// Links only: Evidara does not copy any course content.
import { h } from './util.js';

export const CHECKED = '2026-12-01';
export const FREE_LEARNING = [
  { group: 'Research methods & clinical research', items: [
    { name: 'Understanding Clinical Research: Behind the Statistics', by: 'University of Cape Town (Coursera)', url: 'https://www.coursera.org/learn/clinical-research', free: 'audit', what: 'Reading and interpreting the statistics in clinical papers.' },
    { name: 'Design and Interpretation of Clinical Trials', by: 'Johns Hopkins University (Coursera)', url: 'https://www.coursera.org/learn/clinical-trials', free: 'audit', what: 'Trial design, randomisation, masking, outcomes and analysis.' },
    { name: 'Introduction to Systematic Review and Meta-Analysis', by: 'Johns Hopkins University (Coursera)', url: 'https://www.coursera.org/learn/systematic-review', free: 'audit', what: 'Framing the question, searching, bias, and pooling results.' },
    { name: 'Global Health Training Centre', by: 'The Global Health Network', url: 'https://globalhealthtrainingcentre.tghn.org/', free: 'free', what: 'Short free courses on research ethics, GCP, data management and study design, with free certificates.' },
    { name: 'Good Clinical Practice (GCP) course', by: 'NIDA Clinical Trials Network (US NIH)', url: 'https://gcp.nihtraining.com/', free: 'free', what: 'Free GCP training with a free certificate.' },
    { name: 'NIHR Learn', by: 'National Institute for Health and Care Research (UK)', url: 'https://learn.nihr.ac.uk/', free: 'free', what: 'Free research-delivery courses, including GCP (free account).' },
    { name: 'TDR research capacity resources', by: 'WHO Special Programme for Research and Training in Tropical Diseases', url: 'https://tdr.who.int/', free: 'free', what: 'Free implementation-research and research-capacity training materials.' },
    { name: 'SWAYAM / NPTEL courses (incl. biomedical research methods)', by: 'Government of India', url: 'https://onlinecourses.swayam2.ac.in/', free: 'audit', what: 'Free Indian university courses; only the proctored exam for a certificate has a fee.' },
  ] },
  { group: 'Evidence-based practice & appraisal', items: [
    { name: 'Cochrane Evidence Essentials', by: 'Cochrane Training', url: 'https://training.cochrane.org/essentials', free: 'free', what: 'Free introduction to evidence and systematic reviews for everyone.' },
    { name: 'Cochrane Handbook for Systematic Reviews', by: 'Cochrane', url: 'https://training.cochrane.org/handbook', free: 'free', what: 'The reference manual for doing systematic reviews, free online.' },
    { name: 'PEDro: learn evidence-based physiotherapy', by: 'Physiotherapy Evidence Database', url: 'https://pedro.org.au/english/learn/', free: 'free', what: 'Free tutorials on finding and appraising physiotherapy evidence.' },
    { name: 'CASP appraisal checklists', by: 'Critical Appraisal Skills Programme', url: 'https://casp-uk.net/casp-tools-checklists/', free: 'free', what: 'Free checklists for appraising trials, reviews, cohorts, qualitative studies and more.' },
    { name: 'GRADE Handbook', by: 'GRADE Working Group', url: 'https://gdt.gradepro.org/app/handbook/handbook.html', free: 'free', what: 'How to rate the certainty of evidence and strength of recommendations.' },
    { name: 'EQUATOR Network reporting guidelines', by: 'EQUATOR Network', url: 'https://www.equator-network.org/', free: 'free', what: 'Every reporting guideline (CONSORT, STROBE, PRISMA and more) in one place.' },
    { name: 'PRISMA statement', by: 'PRISMA', url: 'https://www.prisma-statement.org/', free: 'free', what: 'How to report systematic reviews: checklist and flow diagram.' },
    { name: 'CONSORT and SPIRIT', by: 'CONSORT-SPIRIT group', url: 'https://consort-spirit.org/', free: 'free', what: 'How to report randomised trials and write trial protocols.' },
  ] },
  { group: 'Statistics & data', items: [
    { name: 'Introductory Statistics 2e (textbook)', by: 'OpenStax', url: 'https://openstax.org/details/books/introductory-statistics-2e', free: 'free', what: 'A complete free statistics textbook.' },
    { name: 'R for Data Science (2e)', by: 'Wickham, Çetinkaya-Rundel & Grolemund', url: 'https://r4ds.hadley.nz/', free: 'free', what: 'Free online book for analysing data in R.' },
    { name: 'jamovi', by: 'The jamovi project', url: 'https://www.jamovi.org/', free: 'free', what: 'Free, point-and-click statistics software (t-tests, ANOVA, regression, meta-analysis add-ons).' },
  ] },
  { group: 'Writing, publishing & research tools', items: [
    { name: 'Writing in the Sciences', by: 'Stanford University (Coursera)', url: 'https://www.coursera.org/learn/sciwrite', free: 'audit', what: 'Clear scientific writing, peer review and publishing.' },
    { name: 'Researcher Academy', by: 'Elsevier', url: 'https://researcheracademy.elsevier.com/', free: 'free', what: 'Free modules on research preparation, writing, peer review and communicating research.' },
    { name: 'Zotero', by: 'Corporation for Digital Scholarship', url: 'https://zotero.org/', free: 'free', what: 'Free reference manager: collect, cite and build bibliographies.' },
  ] },
  { group: 'Global & public health', items: [
    { name: 'OpenWHO', by: 'World Health Organization', url: 'https://openwho.org', free: 'free', what: 'Free WHO courses on outbreaks, clinical management and public health, with free certificates.' },
    { name: 'WHO e-Library of Evidence for Nutrition Actions (eLENA)', by: 'World Health Organization', url: 'https://www.who.int/tools/elena', free: 'free', what: 'Evidence and guidance on nutrition interventions.' },
    { name: 'Global Health eLearning Center', by: 'USAID / Knowledge SUCCESS', url: 'https://www.globalhealthlearning.org/', free: 'free', what: 'Free public-health courses with free certificates.' },
    { name: 'The Global Health Network', by: 'TGHN', url: 'https://www.tghn.org/', free: 'free', what: 'Free communities, toolkits and resources for running health research.' },
  ] },
];
const BADGE = { free: ['FREE', 'Free to learn, free (or no) certificate'], audit: ['Free to learn', 'Free to learn; an optional certificate costs money'] };

export function freeLearningSection() {
  let filter = 'all';
  const grid = h('div', {});
  const draw = () => grid.replaceChildren(...FREE_LEARNING.map(g => {
    const items = g.items.filter(x => filter === 'all' || x.free === filter);
    if (!items.length) return null;
    return h('div', { class: 'fl-group' }, h('h3', { class: 'h3x' }, g.group),
      h('div', { class: 'fl-grid' }, ...items.map(x => h('a', { class: 'card fl-card', href: x.url, target: '_blank', rel: 'noopener noreferrer' },
        h('span', { class: 'fl-badge ' + x.free, title: BADGE[x.free][1] }, BADGE[x.free][0]),
        h('b', {}, x.name), h('span', { class: 'meta' }, x.by), h('span', {}, x.what), h('span', { class: 'fl-go' }, 'Open ↗')))));
  }).filter(Boolean));
  const seg = h('div', { class: 'seg small' }, ...[['all', 'All'], ['free', 'Completely free'], ['audit', 'Free to learn']].map(([k, l]) => h('button', { type: 'button', class: k === filter ? 'on' : '', onclick: e => { filter = k; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw(); } }, l)));
  draw();
  const n = FREE_LEARNING.reduce((a, g) => a + g.items.length, 0);
  return h('section', { class: 'fl' }, h('div', { class: 'rhead' }, h('h2', {}, `Free research learning · ${n} courses, programmes and tools`), seg),
    h('p', { class: 'meta' }, `No paid courses. "FREE" means free to learn with a free (or no) certificate; "Free to learn" means the course is free and only an optional certificate costs money. Links checked ${CHECKED}.`), grid);
}
