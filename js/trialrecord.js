// "Trial registry record" for a paper that names a ClinicalTrials.gov ID (NCT…).
// Shows what the trial promised before it started and what the sponsor later posted to the registry:
// registration timing, registered primary outcomes, posted primary results and harms by arm
// (serious adverse events, deaths). ClinicalTrials.gov API v2: public, CORS-enabled, no key.
// Registry numbers come from the sponsor's own submission; they can differ from the paper for honest
// reasons (analysis population, data cut-off), so differences are a prompt to look, not proof of error.
import { h } from './util.js';

const API = 'https://clinicaltrials.gov/api/v2/studies/';
const mem = new Map();

export function nctIds(text) {
  return [...new Set((String(text || '').match(/\bNCT\s?0*\d{8}\b/gi) || []).map(x => 'NCT' + x.replace(/\D/g, '').slice(-8)))];
}

async function fetchStudy(nct) {
  if (mem.has(nct)) return mem.get(nct);
  const p = (async () => {
    const r = await fetch(API + nct + '?format=json', { signal: AbortSignal.timeout(15000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('ClinicalTrials.gov ' + r.status);
    return r.json();
  })();
  mem.set(nct, p);
  p.catch(() => mem.delete(nct));
  return p;
}

const dt = s => { if (!s) return null; const d = new Date(s.length === 4 ? s + '-01-01' : s.length === 7 ? s + '-15' : s); return isNaN(d) ? null : d; };
const months = (a, b) => Math.round((b - a) / (864e5 * 30.44));
const num = v => v == null || v === '' || isNaN(+v) ? null : +v;
const pc = (a, n) => n ? (a / n * 100) : null;
const f1 = x => x == null ? '—' : x.toFixed(1);
const nice = s => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase());
const PHASE = { EARLY_PHASE1: 'Early phase 1', PHASE1: 'Phase 1', PHASE2: 'Phase 2', PHASE3: 'Phase 3', PHASE4: 'Phase 4', NA: 'Not applicable' };
// Registry text arrives with mangled UTF-8 for ≤ and ≥ in some older records.
const clean = s => String(s || '').replace(/â‰¤/g, '≤').replace(/â‰¥/g, '≥').replace(/\\([<>])/g, '$1');

function timing(st) {
  const sub = dt(st.studyFirstSubmitDate), start = dt(st.startDateStruct?.date);
  if (!sub || !start) return null;
  const m = months(start, sub);
  if (m > 1) return { ok: false, text: `Registered about ${m} month${m === 1 ? '' : 's'} after enrolment began (submitted ${st.studyFirstSubmitDate}, start ${st.startDateStruct.date}). Registering late means the planned outcomes could have been written after some data existed.` };
  return { ok: true, text: `Registered before or as enrolment began (submitted ${st.studyFirstSubmitDate}, start ${st.startDateStruct.date}), so the planned outcomes were on record in advance.` };
}

function resultsLine(st, has, us) {
  const pcd = dt(st.primaryCompletionDateStruct?.date), posted = dt(st.resultsFirstPostDateStruct?.date || st.resultsFirstSubmitDate);
  if (has && posted) {
    const lag = pcd ? months(pcd, posted) : null;
    return { ok: true, text: `Results posted on the registry ${st.resultsFirstPostDateStruct?.date || st.resultsFirstSubmitDate}${lag != null && lag >= 0 ? `, ${lag} month${lag === 1 ? '' : 's'} after primary completion` : ''}.` };
  }
  if (pcd && pcd < new Date() && (st.primaryCompletionDateStruct?.type === 'ACTUAL')) {
    const ago = months(pcd, new Date());
    const base = `No results posted on the registry; primary completion was ${st.primaryCompletionDateStruct.date} (${ago} month${ago === 1 ? '' : 's'} ago).`;
    if (us && ago > 12) return { ok: false, text: base + ' This trial lists US sites. Under US law (FDAAA 801) most drug and device trials must post results within 12 months of primary completion; some trial types are exempt.' };
    return { ok: null, text: base + (us ? '' : ' It lists no US sites, so US posting rules may not apply. Results may be only in the paper.') };
  }
  return { ok: null, text: 'No results posted on the registry yet.' };
}

// Posted primary outcome(s): each group's value, and the sponsor's statistical analysis if one was posted.
function outcomeBlock(o) {
  const groups = o.groups || [];
  const denom = new Map(((o.denoms || [])[0]?.counts || []).map(c => [c.groupId, c.value]));
  const rows = [];
  (o.classes || []).forEach(cl => (cl.categories || []).forEach(cat => {
    const label = [cl.title, cat.title].filter(Boolean).join(' · ');
    const vals = new Map((cat.measurements || []).map(m => [m.groupId, m]));
    rows.push({ label, vals });
  }));
  const shown = rows.slice(0, 4);
  const isCount = /participant|patient|subject|people|person/i.test(o.unitOfMeasure || '') && /NUMBER|COUNT/.test(o.paramType || '');
  const disp = (m, gid) => {
    if (!m) return '—';
    let s = m.value ?? '—';
    const d = num(denom.get(gid)), v = num(m.value);
    if (isCount && d && v != null && m.spread == null) s += ` (${f1(v / d * 100)}%)`;
    if (m.spread != null) s += ` (${o.dispersionType ? nice(o.dispersionType).replace('Standard deviation', 'SD') + ' ' : ''}${m.spread})`;
    else if (m.lowerLimit != null && m.upperLimit != null) s += ` (${m.lowerLimit} to ${m.upperLimit})`;
    return s;
  };
  const an = (o.analyses || []).slice(0, 3).map(a => [
    a.statisticalMethod && nice(a.statisticalMethod).replace(/\bcox\b/i, 'Cox').replace(/\bmantel\b/i, 'Mantel').replace(/\bhaenszel\b/i, 'Haenszel').replace(/\bwilcoxon\b/i, 'Wilcoxon').replace(/\bfisher\b/i, 'Fisher'),
    a.paramType && a.paramValue != null ? `${a.paramType} ${a.paramValue}` : null,
    a.ciLowerLimit != null && a.ciUpperLimit != null ? `${a.ciPctValue || 95}% CI ${a.ciLowerLimit} to ${a.ciUpperLimit}` : null,
    a.pValue ? `p ${/^[<>=]/.test(a.pValue) ? a.pValue : '= ' + a.pValue}` : null,
  ].filter(Boolean).join(' · ')).filter(Boolean);
  return h('div', { class: 'tr-out' },
    h('div', { class: 'tr-otitle' }, clean(o.title)),
    o.timeFrame ? h('div', { class: 'meta' }, 'Time frame: ' + clean(o.timeFrame)) : null,
    groups.length ? h('div', { class: 'tr-scroll' }, h('table', { class: 'tr-table' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), ...groups.map(g => h('th', {}, clean(g.title), denom.get(g.id) ? h('small', {}, ` n=${denom.get(g.id)}`) : null)))),
      h('tbody', {}, ...shown.map(r => h('tr', {}, h('td', {}, r.label || (isCount ? 'Participants with the outcome' : [o.paramType ? nice(o.paramType) : 'Value', o.unitOfMeasure ? '(' + clean(o.unitOfMeasure) + ')' : ''].join(' '))), ...groups.map(g => h('td', {}, disp(r.vals.get(g.id), g.id)))))))) : null,
    rows.length > shown.length ? h('div', { class: 'meta' }, `+ ${rows.length - shown.length} more rows on the registry.`) : null,
    an.length ? h('ul', { class: 'tr-an' }, ...an.map(t => h('li', {}, t))) : null);
}

// Harms by arm: serious adverse events and deaths, with a bar per arm on a shared scale.
function harmsBlock(ae) {
  const g = (ae.eventGroups || []).filter(e => num(e.seriousNumAtRisk));
  if (!g.length) return null;
  const rows = g.map(e => ({
    title: clean(e.title), n: num(e.seriousNumAtRisk),
    sae: num(e.seriousNumAffected), saeP: pc(num(e.seriousNumAffected), num(e.seriousNumAtRisk)),
    death: num(e.deathsNumAffected), deathN: num(e.deathsNumAtRisk), deathP: pc(num(e.deathsNumAffected), num(e.deathsNumAtRisk)),
  }));
  const max = Math.max(1, ...rows.map(r => r.saeP || 0));
  const anyDeath = rows.some(r => r.death != null && r.deathN);
  return h('div', { class: 'tr-harms' },
    h('h4', {}, 'Harms posted on the registry'),
    ...rows.map(r => h('div', { class: 'tr-arm' },
      h('div', { class: 'tr-armname' }, r.title, h('small', {}, ` at risk ${r.n.toLocaleString()}`)),
      h('div', { class: 'tr-track', role: 'img', 'aria-label': `${r.title}: ${f1(r.saeP)}% had a serious adverse event` }, h('span', { style: `width:${Math.max(1.5, (r.saeP || 0) / max * 100).toFixed(1)}%` })),
      h('div', { class: 'tr-armval' }, h('b', {}, f1(r.saeP) + '%'), ` serious AE (${(r.sae ?? 0).toLocaleString()})`,
        anyDeath && r.deathN ? h('span', { class: 'meta' }, ` · deaths ${r.death.toLocaleString()} (${f1(r.deathP)}%)`) : null))),
    h('p', { class: 'meta' }, `Serious adverse event = any event the investigators classed as serious, whatever the cause${rows.length > 1 ? ', so the bars compare arms, not drug effects' : ''}.${ae.timeFrame ? ' Collected over: ' + clean(ae.timeFrame).slice(0, 160).replace(/[.\s]+$/, '') + '.' : ''} Check that the paper reports harms on the same scale.`));
}

export function trialRecordCard(ids) {
  const nct = ids[0];
  const body = h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading the ClinicalTrials.gov record…');
  const card = h('div', { class: 'card trialrec' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Trial registry record'),
      h('a', { class: 'linkbtn', href: `https://clinicaltrials.gov/study/${nct}`, target: '_blank', rel: 'noopener noreferrer' }, nct + ' ↗')),
    h('p', { class: 'meta' }, 'What the trial registered before it started, and what the sponsor later posted to ClinicalTrials.gov. Registries often hold harms data and results that the paper reports differently or not at all.'),
    body);
  fetchStudy(nct).then(j => {
    if (!j) { body.replaceWith(h('p', { class: 'meta' }, `${nct} was not found on ClinicalTrials.gov. The ID in the text may be mistyped.`)); return; }
    const ps = j.protocolSection || {}, rs = j.resultsSection || {};
    const st = ps.statusModule || {}, dm = ps.designModule || {}, sp = ps.sponsorCollaboratorsModule || {};
    const prim = (ps.outcomesModule?.primaryOutcomes || []).slice(0, 4);
    const postedPrim = (rs.outcomeMeasuresModule?.outcomeMeasures || []).filter(o => o.type === 'PRIMARY' && o.reportingStatus !== 'NOT_POSTED').slice(0, 2);
    const T = timing(st), R = resultsLine(st, !!j.hasResults, (ps.contactsLocationsModule?.locations || []).some(l => l.country === 'United States'));
    const chip = (ok, t) => h('li', { class: ok === true ? 'ok' : ok === false ? 'warn' : '' }, t);
    const enrol = dm.enrollmentInfo?.count;
    const facts = [
      st.overallStatus && nice(st.overallStatus),
      (dm.phases || []).map(p => PHASE[p] || p).join('/'),
      enrol != null ? `${(dm.enrollmentInfo?.type === 'ACTUAL' ? '' : 'planned ')}${Number(enrol).toLocaleString()} participants` : null,
      sp.leadSponsor?.name ? 'Sponsor: ' + sp.leadSponsor.name : null,
    ].filter(Boolean);
    body.replaceWith(h('div', {},
      h('div', { class: 'tr-title' }, clean(ps.identificationModule?.briefTitle || '')),
      h('div', { class: 'chips' }, ...facts.map(f => h('span', { class: 'chip' }, f))),
      h('ul', { class: 'tr-checks' }, T ? chip(T.ok, T.text) : null, chip(R.ok, R.text)),
      prim.length ? h('details', { class: 'tr-reg', open: !postedPrim.length }, h('summary', {}, `Registered primary outcome${prim.length > 1 ? 's' : ''} (${prim.length})`),
        h('ul', {}, ...prim.map(o => h('li', {}, clean(o.measure), o.timeFrame ? h('span', { class: 'meta' }, ' · ' + clean(o.timeFrame)) : null))),
        h('p', { class: 'meta' }, 'Compare with the primary outcome in the paper. If it changed, the paper should say why. The registry\'s ', h('a', { href: `https://clinicaltrials.gov/study/${nct}?tab=history`, target: '_blank', rel: 'noopener noreferrer' }, 'record history ↗'), ' shows every edit.')) : null,
      postedPrim.length ? h('div', {}, h('h4', {}, 'Primary result posted on the registry'), ...postedPrim.map(outcomeBlock)) : null,
      rs.adverseEventsModule ? harmsBlock(rs.adverseEventsModule) : null,
      ids.length > 1 ? h('p', { class: 'meta' }, 'Other registrations named in this record: ', ...ids.slice(1, 4).flatMap((id, i) => [i ? ', ' : '', h('a', { href: `https://clinicaltrials.gov/study/${id}`, target: '_blank', rel: 'noopener noreferrer' }, id)])) : null,
      h('p', { class: 'meta tr-foot' }, h('a', { href: `#feed?q=${encodeURIComponent(nct)}` }, `Other papers that mention ${nct} →`), ' · Source: ClinicalTrials.gov (U.S. National Library of Medicine), data as submitted by the sponsor.')));
  }).catch(e => body.replaceWith(h('p', { class: 'meta' }, `Could not load the registry record (${e.message}). `, h('a', { href: `https://clinicaltrials.gov/study/${nct}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open it on ClinicalTrials.gov ↗'))));
  return card;
}
