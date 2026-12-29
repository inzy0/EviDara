// Registered trials & missing results — a publication-bias signal for a PICOS question.
// ClinicalTrials.gov (API v2, public, CORS) is asked for interventional trials on the same condition + intervention
// that finished (completed or terminated) more than two years ago. For each: were results posted on the registry,
// and has NLM linked a results paper to the registry record? Trials with neither are "no public results found".
// Honest limits are shown with the numbers: linkage is incomplete, and phase 1 trials need not post results.
import { h } from './util.js';

const API = 'https://clinicaltrials.gov/api/v2/studies';
const mem = new Map();
const FIELDS = 'NCTId,BriefTitle,OverallStatus,PrimaryCompletionDate,HasResults,LeadSponsorClass,EnrollmentCount,ReferencesModule,Phase';

export async function registryStats(cond, intr) {
  const cut = new Date(Date.now() - 2 * 365.25 * 864e5).toISOString().slice(0, 10);
  const key = `${cond}|${intr}|${cut}`;
  if (mem.has(key)) return mem.get(key);
  const p = (async () => {
    const studies = []; let token = '';
    for (let page = 0; page < 5; page++) {
      const u = new URLSearchParams({ 'filter.overallStatus': 'COMPLETED,TERMINATED', 'filter.advanced': `AREA[StudyType]INTERVENTIONAL AND AREA[PrimaryCompletionDate]RANGE[MIN,${cut}]`, fields: FIELDS, pageSize: '200', countTotal: 'true' });
      if (cond) u.set('query.cond', cond); if (intr) u.set('query.intr', intr); if (token) u.set('pageToken', token);
      const j = await (await fetch(`${API}?${u}`)).json();
      studies.push(...(j.studies || [])); token = j.nextPageToken; if (!token) break;
    }
    const rows = studies.map(s => {
      const ps = s.protocolSection || {};
      const refs = ps.referencesModule?.references || [];
      const phases = ps.designModule?.phases || [];
      return {
        nct: ps.identificationModule?.nctId, title: ps.identificationModule?.briefTitle || '', status: ps.statusModule?.overallStatus,
        done: ps.statusModule?.primaryCompletionDateStruct?.date || '', posted: !!s.hasResults, paper: refs.some(r => r.type === 'RESULT'),
        sponsor: ps.sponsorCollaboratorsModule?.leadSponsor?.class || 'OTHER', n: +ps.designModule?.enrollmentInfo?.count || 0,
        early: phases.length > 0 && phases.every(x => /PHASE1|EARLY_PHASE1/.test(x)),
      };
    });
    return { rows, total: rows.length, capped: !!token, cut };
  })();
  mem.set(key, p); p.catch(() => mem.delete(key));
  return p;
}

const SP = { INDUSTRY: 'industry', OTHER: 'academic/other', FED: 'US federal', OTHER_GOV: 'government', NIH: 'NIH', NETWORK: 'research network', INDIV: 'individual', AMBIG: 'unclear', UNKNOWN: 'unknown' };
const pct = (a, b) => b ? Math.round((a / b) * 100) : 0;

function bar(parts) {
  const tot = parts.reduce((s, p) => s + p.v, 0) || 1;
  return h('div', { class: 'tb-bar', role: 'img', 'aria-label': parts.map(p => `${p.l}: ${p.v}`).join(', ') },
    ...parts.filter(p => p.v).map(p => h('span', { class: 'tb-seg ' + p.c, style: `flex:${p.v}`, title: `${p.l}: ${p.v} (${pct(p.v, tot)}%)` })));
}

export function registryCard({ cond, intr }) {
  const card = h('div', { class: 'card soft tbias' }, h('h4', {}, 'Registered trials & missing results'), h('p', { class: 'meta' }, cond || intr ? 'Checking ClinicalTrials.gov…' : 'Needs a condition or intervention term.'));
  if (!cond && !intr) return card;
  registryStats(cond, intr).then(st => {
    const head = [h('h4', {}, 'Registered trials & missing results'),
      h('p', { class: 'meta' }, `Interventional trials on ClinicalTrials.gov for ${[cond && `“${cond}”`, intr && `“${intr}”`].filter(Boolean).join(' + ')} that finished before ${st.cut}.`)];
    if (!st.total) { card.replaceChildren(...head, h('p', {}, 'No finished registered trials matched these terms.')); return; }
    const main = st.rows.filter(r => !r.early), early = st.rows.length - main.length;
    const posted = main.filter(r => r.posted).length, paperOnly = main.filter(r => !r.posted && r.paper).length;
    const none = main.filter(r => !r.posted && !r.paper);
    const people = none.reduce((s, r) => s + r.n, 0);
    const bySp = cls => { const all = main.filter(r => (cls === 'INDUSTRY') === (r.sponsor === 'INDUSTRY')); return [all.filter(r => !r.posted && !r.paper).length, all.length]; };
    const [ni, ti] = bySp('INDUSTRY'), [no, to] = bySp('OTHER');
    card.replaceChildren(...head,
      ...(main.length ? [
        h('p', {}, h('b', { class: 'tb-big' }, `${none.length} of ${main.length}`), ` phase 2–4 or unphased trials (${pct(none.length, main.length)}%) have no public results found: nothing posted on the registry and no results paper linked to the record.`,
          people ? ` They enrolled about ${people.toLocaleString()} participants.` : ''),
        bar([{ l: 'Results posted on registry', v: posted, c: 'ok' }, { l: 'Results paper linked only', v: paperOnly, c: 'mid' }, { l: 'No public results found', v: none.length, c: 'bad' }]),
        h('div', { class: 'tb-legend meta' }, h('span', {}, h('i', { class: 'ok' }), `posted ${posted}`), h('span', {}, h('i', { class: 'mid' }), `paper linked ${paperOnly}`), h('span', {}, h('i', { class: 'bad' }), `none found ${none.length}`)),
        h('p', { class: 'meta' }, `${ti ? `Industry-led: ${ni} of ${ti} without public results · ` : ""}${ti ? "other sponsors" : "All non-industry sponsors"}: ${no} of ${to}.${early ? ` ${early} phase 1 trial${early === 1 ? '' : 's'} left out (not required to post results).` : ''}${st.capped ? ' Only the first 1,000 matching trials were checked.' : ''}`),
        none.length ? h('details', { class: 'tb-list' }, h('summary', {}, `Largest trials with no public results found (${Math.min(8, none.length)})`),
          h('ol', {}, ...none.sort((a, b) => b.n - a.n).slice(0, 8).map(r => h('li', {}, h('a', { href: `https://clinicaltrials.gov/study/${r.nct}`, target: '_blank', rel: 'noopener noreferrer' }, r.title),
            h('span', { class: 'meta' }, ` · ${r.nct} · ${r.status.toLowerCase()} ${r.done} · n=${r.n || '?'} · ${SP[r.sponsor] || r.sponsor.toLowerCase()}`))))) : null,
      ] : [h('p', {}, `Only phase 1 trials matched (${early}). Phase 1 trials are not required to post results.`)]),
      h('p', { class: 'meta ic-note' }, 'Why it matters: when finished trials never report, the published evidence can look more favourable than the full picture (publication bias). Limits: results may be published without the registry being linked, and terms are matched by ClinicalTrials.gov\u2019s own search. Treat this as a prompt to look, not proof of non-reporting.'));
  }).catch(() => card.replaceChildren(h('h4', {}, 'Registered trials & missing results'), h('p', { class: 'meta' }, 'ClinicalTrials.gov could not be reached right now.')));
  return card;
}

// Pick the condition (P) and intervention (I) terms that are switched on in a PICOS object from customlab.
export function termsFromPicos(P) {
  const first = k => (P?.[k] || []).find(x => x.on && !x.generic)?.t || (P?.[k] || []).find(x => x.on)?.t || '';
  return { cond: first('P'), intr: first('I') };
}
