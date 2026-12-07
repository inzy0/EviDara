// Evidara evidence score: a transparent SIGNAL of a study's evidence strength from its design and reporting — never a
// verdict on whether its findings are true. Computed only from real, checkable attributes (study design, the appraisal
// checklist in study.js, open-access/adaptation licence, recency). No AI, no fabrication.
import { appraisal } from './study.js';
import { studyDesign, reuse } from './verify.js';

const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

export function evidaraScore(a, full) {
  const text = [a.title, strip(a.abstractHtml) || a.abstract || '', ...((full?.sections || []).map(s => s.text))].join(' ');
  const checks = appraisal(text);
  const met = checks.filter(([, v]) => v).length;            // 0–8 reporting criteria
  const design = studyDesign(a);
  const d = design.toLowerCase();
  const designPts = /meta-analysis|systematic review/.test(d) ? 25
    : /randomi/.test(d) ? 22
      : /guideline/.test(d) ? 20
        : /cohort|observational|case-control|cross-sectional|prospective|longitudinal/.test(d) ? 14
          : /review/.test(d) ? 12
            : /case report|case series/.test(d) ? 6 : 10;
  const lic = reuse(a);
  const oaPts = (lic.derivatives || /open|cc[ -]?by|public domain/i.test(lic.label || '')) ? 10 : 0;
  const yr = Number(a.year) || 0, thisYr = new Date().getFullYear();
  const recencyPts = yr >= thisYr - 3 ? 10 : yr >= thisYr - 7 ? 6 : yr ? 3 : 0;
  const apprPts = Math.round((met / checks.length) * 45);     // up to 45
  const score = Math.max(1, Math.min(100, designPts + apprPts + oaPts + recencyPts + 10)); // +10 base (real, indexed record)
  const stars = Math.max(1, Math.min(5, Math.round(score / 20)));
  const band = score >= 80 ? 'Strong' : score >= 60 ? 'Good' : score >= 40 ? 'Moderate' : 'Limited';
  return { score, stars, band, met, total: checks.length, design, checks };
}

export const scoreStars = s => '★'.repeat(s.stars) + '☆'.repeat(5 - s.stars);
