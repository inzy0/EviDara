// Validation calls: scheduled video calls where a study's team, invited members and Evidara admins check its data
// live, from collection through entry and testing to the reported results, item by item, as proof and a clarity
// check. Video and audio go directly between the participants' browsers (WebRTC, peer to peer); Evidara's server
// only stores the schedule, passes the connection set-up messages and keeps the written validation record: who
// attended, every check with its decision and note, the data files shown (as SHA-256 fingerprints computed on the
// participant's own device; the files are never uploaded), screen shares, and recording consents.
// Recording is off unless the host allows it, and then it only starts after every participant present consents;
// the recording is saved to the host's own computer, never to Evidara.
import { h, toast, copyText, download } from './util.js';
import { icon } from './icons.js';
import { inCall } from './vcall.js';
import { readTable, sampleRows, sha256hex } from './vdata.js';

const view = document.getElementById('view');
const MAX_CALL = 8;   // shown in the help text; the call engine (js/vcall.js) uses the same limit
// Meetings this person has hidden from their list (only on this device; hiding changes nothing for anyone else).
const HIDE_KEY = 'evidara.vroom.hidden.v1';
const hiddenIds = () => { try { return new Set(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch { return new Set(); } };
const setHidden = (id, on) => { const s = hiddenIds(); if (on) s.add(id); else s.delete(id); try { localStorage.setItem(HIDE_KEY, JSON.stringify([...s].slice(-500))); } catch { /* storage off */ } };
const APP = 'https://inzy0.github.io/EviDara/app.html';

export const STATUS = { verified: ['Verified', 'ok'], query: ['Query', 'warn'], failed: ['Failed', 'bad'], na: ['Not applicable', ''] };
export const STAGES = ['Data collection', 'Data entry & cleaning', 'Testing & analysis', 'Results & reporting'];
// Good-practice checks a reviewer can ask to see. They are prompts, not a published checklist; the host edits them.
export const TEMPLATES = {
  full: { name: 'Full study, collection to results', items: [
    ['Data collection', 'Data collection forms match the variables planned in the protocol'],
    ['Data collection', 'Instruments were calibrated; test or measurement logs are shown'],
    ['Data collection', 'Ethics approval and consent records seen (not shown on camera if they identify people)'],
    ['Data collection', 'Recruitment and screening log matches the reported numbers'],
    ['Data entry & cleaning', 'A random sample of source records checked against the dataset (say how many)'],
    ['Data entry & cleaning', 'Missing data, outliers and corrections are logged, each with a reason'],
    ['Data entry & cleaning', 'The dataset shown is de-identified'],
    ['Testing & analysis', 'The analysis plan was written or registered before the data were analysed'],
    ['Testing & analysis', 'Re-running the analysis live reproduces the reported numbers'],
    ['Testing & analysis', 'Randomisation, allocation and blinding records checked (if used)'],
    ['Results & reporting', 'Every reported number traces to the dataset or the analysis output'],
    ['Results & reporting', 'Deviations from the protocol are reported'],
  ] },
  collect: { name: 'Data collection and entry', items: [
    ['Data collection', 'Data collection forms match the variables planned in the protocol'],
    ['Data collection', 'Instruments were calibrated; test or measurement logs are shown'],
    ['Data collection', 'Recruitment and screening log matches the reported numbers'],
    ['Data entry & cleaning', 'A random sample of source records checked against the dataset (say how many)'],
    ['Data entry & cleaning', 'Double entry or a second check of entered data was done'],
    ['Data entry & cleaning', 'Missing data, outliers and corrections are logged, each with a reason'],
  ] },
  rerun: { name: 'Analysis re-run', items: [
    ['Testing & analysis', 'The dataset fingerprint matches the one recorded at data lock'],
    ['Testing & analysis', 'The analysis code or steps are shown and run from the start'],
    ['Testing & analysis', 'The re-run reproduces each reported estimate and p-value'],
    ['Results & reporting', 'Tables and figures match the analysis output'],
  ] },
  blank: { name: 'Blank (write your own)', items: [] },
};

const pad = n => String(n).padStart(2, '0');
export const fmtWhen = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
export const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); };
const linkOf = id => `${APP}#vroom/${id}`;
const roleName = r => ({ host: 'Host', invited: 'Invited', admin: 'Admin', viewer: 'Watching (public)' }[r] || r);

async function backend() { const B = await import('./backend.js'); return B; }
async function signedIn() {
  const B = await backend();
  if (!B.online()) return null;
  const me = B.user() || (B.token() ? await B.loadMe().catch(() => null) : null);
  return me ? B : null;
}
const serverMissing = e => /not found|404/i.test(String(e?.message || e));
function needServer(box) {
  box.replaceChildren(h('div', { class: 'card vr-note' }, h('b', {}, 'Validation calls need the latest Evidara server update.'),
    h('p', { class: 'meta' }, 'The page is ready, but the Evidara server has not been updated with the meeting service yet. An Evidara owner deploys it with one command; then scheduling and calls work here.')));
}
function signInCard(box, what = 'schedule or join a validation call') {
  box.replaceChildren(h('div', { class: 'card vr-note' }, h('b', {}, `Sign in to ${what}.`),
    h('p', { class: 'meta' }, 'Meetings, invitations and validation records belong to Evidara accounts, so everyone in the record is a known member.'),
    h('button', { class: 'btn', type: 'button', onclick: async () => (await backend()).openSignIn({ onClose: () => location.reload() }) }, 'Sign in')));
}

// ---------- invitations: calendar file and text ----------
const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
export function icsFor(m) {
  const s = new Date(m.startsAt), e = new Date(s.getTime() + (m.durationMin || 45) * 60e3);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Evidara//Validation call//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${m.id}@evidara`, `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(s)}`, `DTEND:${icsDate(e)}`, `SUMMARY:${icsEsc('Data validation call: ' + m.title)}`,
    `DESCRIPTION:${icsEsc((m.purpose ? m.purpose + '\n\n' : '') + 'Join on Evidara: ' + linkOf(m.id) + '\nSign in with the email address this invitation was sent to.')}`,
    `URL:${linkOf(m.id)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
export const inviteText = m => `You're invited to a data validation call on Evidara.\n\n${m.title}\n${fmtWhen(m.startsAt)} (your local time), ${m.durationMin} minutes\n${m.purpose ? '\n' + m.purpose + '\n' : ''}\nJoin: ${linkOf(m.id)}\nSign in with the email address this invitation was sent to. The room opens 15 minutes before the start.`;
function inviteActions(m) {
  return h('div', { class: 'row vr-inv' },
    h('button', { class: 'btn small', type: 'button', onclick: () => { copyText(linkOf(m.id)); toast('Link copied'); } }, 'Copy link'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => { copyText(inviteText(m)); toast('Invitation text copied'); } }, 'Copy invitation'),
    h('button', { class: 'btn small ghost', type: 'button', onclick: () => download(`evidara-validation-${m.id.slice(0, 6)}.ics`, icsFor(m), 'text/calendar') }, 'Add to calendar (.ics)'));
}

// ---------- page ----------
export async function vroomPage(rest = []) {
  if (rest[0]) return room(rest[0]);
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const listBox = h('div', { class: 'vr-lists' }, h('div', { class: 'meta' }, 'Loading meetings…'));
  const formBox = h('div', {});
  view.replaceChildren(h('section', { class: 'section wide vr-home' },
    h('div', { class: 'vr-hero glass' },
      h('div', {}, h('div', { class: 'kicker' }, 'Experiment Lab · Validation calls'),
        h('h1', {}, 'Show the data. ', h('span', { class: 'grad' }, 'Check it together.')),
        h('p', { class: 'sub' }, 'A scheduled video call where your team, invited members and Evidara admins look at the study\u2019s data live: how it was collected, entered, tested and reported. Each check is marked verified, queried or failed with a note, data files are fingerprinted on your own device, and the call leaves a written validation record you can attach to the experiment as proof.'),
        h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' },
          h('button', { class: 'btn', type: 'button', onclick: () => { openForm(); } }, 'Schedule a validation call'),
          h('a', { class: 'btn ghost', href: '#lab' }, 'Back to Experiment Lab'))),
      h('ol', { class: 'vr-steps' }, ...[['Schedule', 'Time, duration, public or private, who to invite, and the checks to go through.'], ['Invite', 'Invited members and admins get an Evidara notice; send the link or a calendar file yourself.'], ['Check live', 'Camera, screen share and a shared checklist. Every decision is timed and signed.'], ['Keep the record', 'Attendance, decisions, data fingerprints and consents, printable and attached to the experiment.']]
        .map(([t, d], i) => h('li', {}, h('span', { class: 'pn' }, String(i + 1)), h('b', {}, t), h('span', { class: 'meta' }, d))))),
    formBox, listBox,
    h('details', { class: 'card vr-how' }, h('summary', {}, h('b', {}, 'How validation calls work, and what they do not do')),
      h('ul', {},
        h('li', {}, 'Video and audio go directly between participants\u2019 browsers. Evidara stores only the schedule and the written record. To find each other, browsers use free connection helpers (STUN) run by Cloudflare and Google, which see your network address but not the call.'),
        h('li', {}, 'Calls suit small groups (up to about ' + MAX_CALL + ' people on camera); public meetings can add watchers. Some strict hospital or university networks block direct connections; a phone hotspot usually works.'),
        h('li', {}, 'Never show anything that identifies a participant: names, faces, ID numbers, dates of birth or addresses. Show de-identified data.'),
        h('li', {}, 'A file fingerprint (SHA-256) is computed on your own device; the file is not uploaded. Anyone can later check that a dataset is byte-for-byte the one shown in the call.'),
        h('li', {}, 'Recording is optional. The host can record to their own computer only after everyone present agrees; each consent is in the record.'),
        h('li', {}, 'A validation call is a transparency check by the people present. It is not peer review, an audit certificate or ethics approval.')))));
  const B = await signedIn();
  if (!B) { signInCard(listBox); return; }
  let showHidden = false, ms = [];
  async function drawLists(reload = true) {
    if (reload) try { ms = (await B.api('/vmeets')).meetings || []; } catch (e) { if (serverMissing(e)) needServer(listBox); else listBox.replaceChildren(h('div', { class: 'card vr-note' }, 'Could not load meetings: ' + e.message)); return; }
    const nowT = Date.now();
    const hid = hiddenIds(), nHid = ms.filter(m => hid.has(m.id)).length;
    const vis = showHidden ? ms : ms.filter(m => !hid.has(m.id));
    const live = vis.filter(m => m.status === 'live');
    const up = vis.filter(m => m.status === 'scheduled' && new Date(m.startsAt).getTime() + m.durationMin * 60e3 > nowT).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const past = vis.filter(m => m.status === 'ended' || m.status === 'cancelled' || (m.status === 'scheduled' && new Date(m.startsAt).getTime() + m.durationMin * 60e3 <= nowT));
    const del = async m => {
      const held = m.status === 'ended' || m.status === 'live';
      if (!confirm(held ? `Delete “${m.title}” and its validation record for everyone?\n\nThe checks, notes, chat, fingerprints and attendance are removed from Evidara and cannot be recovered. Invited people are told. Print or download the record first if anyone may need it.` : `Delete “${m.title}”? Invited people are told it is cancelled.`)) return;
      try { await B.api('/vmeets/' + m.id, { method: 'DELETE' }); setHidden(m.id, false); toast('Deleted'); drawLists(); } catch (e) { toast(e.message); }
    };
    const actions = m => h('div', { class: 'vr-row-acts' },
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { setHidden(m.id, !hid.has(m.id)); toast(hid.has(m.id) ? 'Shown again' : 'Hidden from your list. Use “Show hidden” to see it.'); drawLists(false); } }, hid.has(m.id) ? 'Unhide' : 'Hide'),
      m.role === 'host' ? h('button', { class: 'linkbtn danger', type: 'button', onclick: () => del(m) }, 'Delete') : null);
    const row = m => h('div', { class: 'vr-rowwrap' + (hid.has(m.id) ? ' hidden-m' : '') }, rowLink(m), actions(m));
    const rowLink = m => h('a', { class: 'vr-row', href: '#vroom/' + m.id },
      h('span', { class: 'vr-dot ' + m.status }),
      h('div', { class: 'vr-row-main' }, h('b', {}, m.title),
        h('div', { class: 'meta' }, [fmtWhen(m.startsAt), `${m.durationMin} min`, `host ${m.hostName || ''}`, m.xpTitle ? 'experiment: ' + m.xpTitle : ''].filter(Boolean).join(' · '))),
      h('div', { class: 'chips' }, h('span', { class: 'chip sm ' + (m.status === 'live' ? 'ok' : m.status === 'cancelled' ? 'bad' : '') }, m.status === 'live' ? 'Live now' : m.status === 'ended' ? 'Record' : m.status === 'cancelled' ? 'Cancelled' : m.status === 'scheduled' && new Date(m.startsAt).getTime() + m.durationMin * 60e3 <= nowT ? 'Not held' : 'Scheduled'),
        h('span', { class: 'chip sm' }, m.visibility === 'public' ? 'Public' : 'Private'), h('span', { class: 'chip sm' }, roleName(m.role))));
    const group = (t, list, empty) => h('div', { class: 'card vr-group' }, h('h3', {}, t), list.length ? h('div', { class: 'vr-rows' }, ...list.map(row)) : h('p', { class: 'meta' }, empty));
    const hideBar = nHid ? h('div', { class: 'row vr-hidebar' }, h('span', { class: 'meta' }, `${nHid} hidden meeting${nHid === 1 ? '' : 's'}`),
      h('button', { class: 'btn small ghost', type: 'button', 'aria-pressed': String(showHidden), onclick: () => { showHidden = !showHidden; drawLists(false); } }, showHidden ? 'Hide them again' : `Show hidden (${nHid})`)) : null;
    listBox.replaceChildren(hideBar || '', live.length ? group('Live now', live, '') : '', group('Upcoming', up, 'Nothing scheduled. Schedule a call above, or ask a study team to invite you.'), group('Past calls and records', past.slice(0, 60), 'Records of finished calls appear here.'));
  }
  async function openForm(prefill = {}) {
    formBox.replaceChildren(await scheduleForm(B, prefill, m => { formBox.replaceChildren(h('div', { class: 'card vr-made' }, h('h3', {}, 'Scheduled'),
      h('p', {}, h('b', {}, m.title), ' · ', fmtWhen(m.startsAt)), h('p', { class: 'meta' }, 'Invited people with Evidara accounts see a notice when they open Evidara. Send the invitation yourself too:'), inviteActions(m),
      h('div', { class: 'row', style: 'margin-top:10px' }, h('a', { class: 'btn', href: '#vroom/' + m.id }, 'Open the room')))); drawLists(); }));
    formBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (params.get('new') || params.get('xp')) openForm({ xpId: params.get('xp') || '', title: params.get('title') || '' });
  drawLists();
}

// ---------- schedule form ----------
async function scheduleForm(B, pre, onDone) {
  let xps = [];
  try { xps = await (await import('./experiment.js')).listXp(); } catch { /* storage off */ }
  const t0 = new Date(Date.now() + 864e5); t0.setMinutes(0, 0, 0); t0.setHours(Math.max(9, Math.min(17, t0.getHours())));
  const title = h('input', { type: 'text', maxlength: 160, placeholder: 'e.g. Data check: hamstring eccentric training pilot, weeks 1 to 6', value: pre.title || '' });
  const purpose = h('textarea', { rows: 3, maxlength: 3000, placeholder: 'What will be shown and checked, and what you want reviewers to confirm.' });
  const xpSel = h('select', {}, h('option', { value: '' }, 'Not linked to an experiment'), ...xps.map(x => h('option', { value: x.id, selected: x.id === pre.xpId }, x.title || 'Untitled experiment')));
  const xpTitle = () => xps.find(x => x.id === xpSel.value)?.title || '';
  if (pre.xpId && !title.value) title.value = 'Data validation: ' + (xpTitle() || 'experiment');
  const date = h('input', { type: 'date', value: `${t0.getFullYear()}-${pad(t0.getMonth() + 1)}-${pad(t0.getDate())}` });
  const time = h('input', { type: 'time', value: `${pad(t0.getHours())}:00` });
  const dur = h('select', {}, ...[15, 30, 45, 60, 90, 120].map(n => h('option', { value: n, selected: n === 45 }, n + ' minutes')));
  const vis = h('select', {}, h('option', { value: 'private' }, 'Private: invited people and admins'), h('option', { value: 'public' }, 'Public: any signed-in Evidara member can watch'));
  const invite = h('textarea', { rows: 2, placeholder: 'Email addresses of study members and reviewers, separated by commas' });
  const admins = h('input', { type: 'checkbox', checked: true });
  const rec = h('input', { type: 'checkbox' });
  let items = TEMPLATES.full.items.map(([stage, text], i) => ({ id: 'c' + i, stage, text }));
  const listEl = h('div', { class: 'vr-cl-edit' });
  const tplSel = h('select', { 'aria-label': 'Checklist template', onchange: () => { items = TEMPLATES[tplSel.value].items.map(([stage, text], i) => ({ id: 'c' + i, stage, text })); drawItems(); } },
    ...Object.entries(TEMPLATES).map(([k, v]) => h('option', { value: k }, v.name)));
  function drawItems() {
    listEl.replaceChildren(...items.map((it, i) => h('div', { class: 'vr-cl-row' },
      h('select', { 'aria-label': 'Stage', onchange: e => { it.stage = e.target.value; } }, ...STAGES.map(s => h('option', { value: s, selected: s === it.stage }, s))),
      (() => { const inp = h('input', { type: 'text', maxlength: 300, value: it.text, 'aria-label': 'Check' }); inp.addEventListener('input', () => { it.text = inp.value; }); return inp; })(),
      h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Remove check', onclick: () => { items.splice(i, 1); drawItems(); } }, '×'))),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { items.push({ id: 'c' + Date.now().toString(36), stage: STAGES[0], text: '' }); drawItems(); listEl.querySelector('.vr-cl-row:last-of-type input')?.focus(); } }, '+ Add a check'));
  }
  drawItems();
  const status = h('span', { class: 'meta' });
  const submit = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const when = new Date(`${date.value}T${time.value}`);
    if (title.value.trim().length < 4) { toast('Give the meeting a title'); title.focus(); return; }
    if (isNaN(when)) { toast('Choose a date and time'); return; }
    if (when.getTime() < Date.now() - 5 * 60e3) { toast('Choose a time in the future'); return; }
    submit.disabled = true; status.textContent = 'Scheduling…';
    try {
      const r = await B.api('/vmeets', { method: 'POST', body: { title: title.value, purpose: purpose.value, xpId: xpSel.value || null, xpTitle: xpTitle() || null, startsAt: when.toISOString(),
        durationMin: +dur.value, visibility: vis.value, invite: invite.value, inviteAdmins: admins.checked, allowRecord: rec.checked, checklist: items.filter(x => x.text.trim()).map((x, i) => ({ ...x, id: 'c' + i })) } });
      import('./stats.js').then(S => S.track('feature', 'scheduled validation call')).catch(() => {});
      onDone(r.meeting);
    } catch (e) { status.textContent = ''; submit.disabled = false; toast(serverMissing(e) ? 'The Evidara server has not been updated for validation calls yet' : e.message); }
  } }, 'Schedule and send invitations');
  const fld = (label, el, hint) => h('label', { class: 'vr-f' }, h('span', { class: 'vr-l' }, label), el, hint ? h('span', { class: 'meta tiny' }, hint) : null);
  return h('div', { class: 'card vr-form' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Schedule a validation call'), h('span', { class: 'meta' }, `Times are in your time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'})`)),
    h('div', { class: 'vr-grid' },
      fld('Title', title), fld('Linked experiment', xpSel, xps.length ? 'From your Experiment Lab on this device' : 'No experiments on this device yet'),
      fld('What will be checked', purpose),
      h('div', { class: 'vr-when' }, fld('Date', date), fld('Start time', time), fld('Duration', dur)),
      fld('Who can join', vis, 'Private: only invited people and Evidara admins. Public: any signed-in member can join to watch and comment; only the host, invited people and admins can mark checks.'),
      fld('Invite study members and reviewers', invite, 'They sign in with these addresses to join. Each gets a notice on Evidara.'),
      h('label', { class: 'row tiny vr-chk' }, admins, ' Ask Evidara admins to review (they get a notice and can join)'),
      h('label', { class: 'row tiny vr-chk' }, rec, ' Allow the host to record to their own computer, after everyone present agrees')),
    h('div', { class: 'rhead', style: 'margin-top:14px' }, h('h4', {}, 'Checks to go through'), tplSel),
    h('p', { class: 'meta' }, 'Grouped by research stage, so the record shows how data collection and testing were each considered. Edit, add or remove checks.'),
    listEl,
    h('div', { class: 'row', style: 'margin-top:12px;gap:10px' }, submit, h('button', { class: 'btn ghost', type: 'button', onclick: e => e.target.closest('.vr-form').remove() }, 'Cancel'), status));
}

// ---------- the room ----------
async function room(id) {
  const box = h('section', { class: 'section wide vr-room' }, h('div', { class: 'meta' }, 'Opening the room…'));
  view.replaceChildren(box);
  const B = await signedIn();
  if (!B) { signInCard(box, 'join this validation call'); return; }
  let info;
  try { info = await B.api('/vmeets/' + encodeURIComponent(id)); } catch (e) { if (serverMissing(e) && !/meeting not found/i.test(e.message)) needServer(box); else box.replaceChildren(h('div', { class: 'card vr-note' }, e.message, h('p', {}, h('a', { href: '#vroom' }, 'All validation calls')))); return; }
  let m = info.meeting; const me = info.me;
  const head = () => h('div', { class: 'vr-head' },
    h('div', {}, h('a', { class: 'meta', href: '#vroom' }, '\u2190 Validation calls'), h('h2', {}, m.title),
      h('div', { class: 'meta' }, [fmtWhen(m.startsAt), `${m.durationMin} min`, `host ${m.hostName || ''}`, m.visibility === 'public' ? 'public' : 'private', 'you: ' + roleName(m.role).toLowerCase()].join(' · ')),
      m.xpId ? h('div', { class: 'meta' }, 'Experiment: ', h('a', { href: '#lab/' + m.xpId }, m.xpTitle || 'linked experiment')) : null),
    h('span', { class: 'chip ' + (m.status === 'live' ? 'ok' : m.status === 'cancelled' ? 'bad' : '') }, { live: 'Live', scheduled: 'Scheduled', ended: 'Ended', cancelled: 'Cancelled' }[m.status] || m.status));
  if (m.status === 'cancelled') { box.replaceChildren(head(), h('div', { class: 'card vr-note' }, 'This meeting was cancelled.')); return; }
  if (m.status === 'ended') { const log = (await B.api(`/vmeets/${id}/log`)).log; box.replaceChildren(head(), recordView(m, log, B, me)); return; }
  // lobby
  const opensAt = new Date(m.startsAt).getTime() - 15 * 60e3;
  const lobby = h('div', { class: 'card vr-lobby' });
  const preview = h('video', { class: 'vr-preview', autoplay: true, muted: true, playsinline: true });
  let previewStream = null;
  const stopPreview = () => { previewStream?.getTracks().forEach(t => t.stop()); previewStream = null; };
  const rsvpRow = m.role === 'invited' ? h('div', { class: 'row vr-rsvp' }, h('span', { class: 'meta' }, 'Will you attend?'),
    ...[['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']].map(([k, l]) => h('button', { class: 'btn small ' + (info.meeting.rsvp === k ? '' : 'ghost'), type: 'button', onclick: async e => { try { await B.api(`/vmeets/${id}/rsvp`, { method: 'POST', body: { rsvp: k } }); info.meeting.rsvp = k; e.target.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('ghost', b !== e.target)); toast('Reply saved'); } catch (er) { toast(er.message); } } }, l))) : null;
  const hostTools = m.role === 'host' ? h('details', { class: 'vr-hosttools' }, h('summary', {}, 'Host tools: invite more people, reschedule or cancel'), hostEditor(B, m, nm => { Object.assign(m, nm, { role: m.role, cohost: m.cohost }); box.querySelector('.vr-head')?.replaceWith(head()); })) : null;
  const joinBtns = h('div', { class: 'row vr-joins' });
  const drawLobby = () => {
    const early = Date.now() < opensAt && m.role !== 'host';
    const R = m.room || {};
    if ((R.removed || []).some(x => x.id === me.id)) { joinBtns.replaceChildren(h('p', { class: 'meta' }, 'The host removed you from this call.')); return; }
    joinBtns.replaceChildren(...(R.lock && m.role !== 'host' && !m.cohost && !early ? [h('p', { class: 'meta', style: 'width:100%' }, 'The room is locked. When you join, you wait until the host lets you in.')] : []), ...(early ? [h('p', { class: 'meta' }, `The room opens 15 minutes before the start: ${fmtWhen(new Date(opensAt).toISOString())}.`)] : [
      h('button', { class: 'btn', type: 'button', onclick: () => go('call', { video: true, audio: true }) }, icon('video', 16), ' Join with camera and mic'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => go('call', { video: false, audio: true }) }, 'Mic only'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => go('watch', null) }, 'Watch only')]));
  };
  lobby.append(h('div', { class: 'vr-lobby-grid' },
    h('div', {}, preview, h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
      try { stopPreview(); previewStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); preview.srcObject = previewStream; } catch (e) { toast('Camera or microphone not available: ' + e.message); } } }, 'Test camera and mic')),
    h('div', {}, m.purpose ? h('p', {}, m.purpose) : null,
      h('div', { class: 'vr-warn' }, h('b', {}, 'Before you join'), h('ul', {},
        h('li', {}, 'Show only de-identified data. No participant names, faces, ID numbers, dates of birth or addresses.'),
        h('li', {}, 'Your decisions, notes and file fingerprints become part of the meeting\u2019s validation record, with your name and the time.'),
        h('li', {}, 'Video goes directly between browsers, so other participants can see your network address.'),
        m.allowRecord ? h('li', {}, 'The host may ask to record. Recording only starts if everyone present agrees, and is saved on the host\u2019s computer.') : h('li', {}, 'This meeting is not recorded.'))),
      rsvpRow, joinBtns, inviteActions(m), hostTools)));
  drawLobby(); const lobbyTick = setInterval(drawLobby, 30000);
  box.replaceChildren(head(), lobby);
  const go = async (mode, media) => {
    clearInterval(lobbyTick); stopPreview();
    let stream = null;
    if (mode === 'call') {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: media.video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false }); }
      catch (e) { toast('Could not use the camera or microphone (' + e.message + '). Joining to watch.'); mode = 'watch'; }
    }
    inCall(box, B, m, me, mode, stream, head);
  };
}

// Host: invite more people; change the title, purpose, time, length, visibility or recording; cancel.
function hostEditor(B, m, onChange) {
  const inv = h('textarea', { rows: 2, placeholder: 'More email addresses, separated by commas' });
  const d = new Date(m.startsAt);
  const title = h('input', { type: 'text', value: m.title, maxlength: 160 });
  const purpose = h('textarea', { rows: 2, maxlength: 3000, placeholder: 'Purpose (optional)' }); purpose.value = m.purpose || '';
  const date = h('input', { type: 'date', value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` });
  const time = h('input', { type: 'time', value: `${pad(d.getHours())}:${pad(d.getMinutes())}` });
  const dur = h('input', { type: 'number', min: 10, max: 240, step: 5, value: m.durationMin, 'aria-label': 'Length in minutes' });
  const vis = h('select', { 'aria-label': 'Visibility' }, h('option', { value: 'private', selected: m.visibility !== 'public' }, 'Private'), h('option', { value: 'public', selected: m.visibility === 'public' }, 'Public'));
  const rec = h('input', { type: 'checkbox', checked: m.allowRecord });
  const save = async body => { try { const r = await B.api('/vmeets/' + m.id, { method: 'PATCH', body }); onChange(r.meeting); toast('Saved'); return r; } catch (e) { toast(e.message); } };
  const lab = (t, el) => h('label', { class: 'vr-f' }, h('span', { class: 'vr-l' }, t), el);
  return h('div', { class: 'vr-hostedit' },
    h('div', { class: 'row' }, inv, h('button', { class: 'btn small', type: 'button', onclick: async () => { if (await save({ invite: inv.value })) inv.value = ''; } }, 'Invite')),
    lab('Title', title), lab('Purpose', purpose),
    h('div', { class: 'row' }, lab('Date', date), lab('Time', time), lab('Minutes', dur), lab('Visibility', vis)),
    h('label', { class: 'row tiny vr-chk' }, rec, ' Allow the host to record to their own computer, after everyone present agrees'),
    h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => save({ title: title.value, purpose: purpose.value, startsAt: new Date(`${date.value}T${time.value}`).toISOString(), durationMin: Number(dur.value) || m.durationMin, visibility: vis.value, allowRecord: rec.checked }) }, 'Save changes'),
      h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm('Cancel this meeting? Invited people are told.')) return; if (await save({ cancel: true })) location.reload(); } }, 'Cancel the meeting')));
}

// ---------- shared: checklist state, file fingerprints ----------
// The latest decision on each check wins; earlier ones stay in the history.
export function checkState(m, log) {
  const by = new Map();
  for (const e of log) if (e.kind === 'check') { const k = e.data.item; if (!by.has(k)) by.set(k, []); by.get(k).push(e); }
  return m.checklist.map(it => { const hist = by.get(it.id) || []; return { ...it, last: hist[hist.length - 1] || null, hist }; });
}
export async function fingerprint(file) {
  if (file.size > 500 * 1048576) throw new Error('Files over 500 MB are too large to fingerprint in the browser');
  const buf = await file.arrayBuffer();
  const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  let rows = null;
  if (/\.(csv|tsv|txt)$/i.test(file.name) || /^text\//.test(file.type)) { const t = new TextDecoder().decode(buf); rows = t.split(/\r?\n/).filter(l => l.trim()).length; }
  return { name: file.name.slice(0, 200), size: file.size, sha256: hex, rows, type: file.type || '' };
}
export const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
export const pickFile = () => new Promise(res => { const i = h('input', { type: 'file', hidden: true }); i.addEventListener('change', () => { res(i.files[0] || null); i.remove(); }); document.body.append(i); i.click(); });

const fileTitle = e => e.data.label || e.data.name || 'Capture of ' + (e.data.of || 'a tile');
const fileWhat = e => e.kind === 'snapshot' ? `capture of ${e.data.of || 'a tile'}, PNG ${e.data.w}\u00d7${e.data.h}` : e.data.name;
export function fileRow(e) {
  const d = e.data;
  return h('div', { class: 'vr-file' }, h('b', {}, fileTitle(e)), h('div', { class: 'meta tiny' }, [fileWhat(e), kb(d.size), d.rows != null ? `${d.rows.toLocaleString()} non-empty lines` : '', `${e.name}, ${fmtWhen(e.at)}`].filter(Boolean).join(' · ')),
    h('code', { class: 'vr-hash', title: 'SHA-256' }, d.sha256));
}
export async function verifyFile(files) {
  if (!files.length) { toast('No files in the record to compare with'); return; }
  const f = await pickFile(); if (!f) return;
  try {
    const fp = await fingerprint(f);
    const hit = files.find(e => e.data.sha256 === fp.sha256);
    if (hit) alert(`Match. "${f.name}" is byte-for-byte the ${hit.kind === 'snapshot' ? 'capture' : 'file'} recorded as "${fileTitle(hit)}" by ${hit.name} on ${fmtWhen(hit.at)}.`);
    else alert(`No match. "${f.name}" (SHA-256 ${fp.sha256.slice(0, 16)}…) is not any file in this record.${files.some(e => e.data.name === f.name) ? ' A file with the same name was recorded, but its contents were different.' : ''}`);
  } catch (e) { toast(e.message); }
}
export function eventText(e) {
  const d = e.data || {};
  switch (e.kind) {
    case 'note': return d.text;
    case 'share': return d.on ? `Started sharing their screen${d.audio ? ' with sound' : ''}` : 'Stopped sharing their screen';
    case 'record-request': return 'Asked everyone to agree to recording';
    case 'consent': return d.yes ? 'Agreed to recording' : 'Declined recording';
    case 'record-start': return 'Started recording (saved on the host\u2019s computer)';
    case 'record-stop': return 'Stopped recording';
    case 'join': return `Joined (${d.mode === 'watch' ? 'watching' : [d.camera ? 'camera' : '', d.mic ? 'mic' : ''].filter(Boolean).join(' and ') || 'no camera or mic'})`;
    case 'leave': return 'Left';
    case 'file': return `Fingerprinted ${d.label || d.name}`;
    case 'check': return `Marked a check ${STATUS[d.status]?.[0].toLowerCase() || d.status}${d.note ? ': ' + d.note : ''}`;
    case 'chat': return 'Chat: ' + d.text;
    case 'hand': return d.up ? (d.why === 'share' ? 'Asked to share their screen' : 'Raised their hand') : 'Lowered their hand';
    case 'snapshot': return `Captured ${d.of || 'a tile'} as evidence${d.label ? ': ' + d.label : ''}`;
    case 'mod': {
      const who = d.name || 'someone', all = d.target === 'all';
      return ({ lock: 'Locked the room', unlock: 'Unlocked the room', share: d.value === 'mods' ? 'Let only the host, co-hosts and people allowed share screens' : 'Let everyone share screens',
        grant: `Allowed ${who} to share their screen`, ungrant: `Stopped ${who} sharing their screen`, cohost: `Made ${who} a co-host`, uncohost: `Removed ${who} as co-host`,
        admit: `Let ${who} in`, deny: `Did not let ${who} in`, remove: `Removed ${who} from the call`, unremove: `Let ${who} back`,
        mute: all ? 'Muted everyone' : `Muted ${who}`, lower: all ? 'Lowered all hands' : `Lowered ${who}\u2019s hand`,
        focus: d.value ? 'Moved everyone to a check' : 'Cleared the check focus' })[d.act] || 'Changed the room';
    }
    case 'sample': return `Drew ${d.n} random rows of ${d.name} (${Number(d.total).toLocaleString()} rows) to check against the source: rows ${(d.picked || []).join(', ')}`;
    case 'diff': return d.identical ? `Compared ${d.a?.name} with ${d.b?.name}: byte-for-byte identical` : `Compared ${d.a?.name} with ${d.b?.name}: ${d.changed} rows changed, ${d.onlyA} ${d.key ? 'removed' : 'extra in the earlier file'}, ${d.onlyB} ${d.key ? 'added' : 'extra in the later file'}, ${d.same} unchanged (${d.key ? 'matched by ' + d.key : 'matched by position'})`;
    case 'signoff': return d.agree ? `Signed off: the record reflects what they saw${d.comment ? ': ' + d.comment : ''}` : `Disagreed with the record: ${d.comment}`;
    case 'created': return 'Scheduled the meeting';
    case 'edited': return 'Changed the meeting';
    case 'cancelled': return 'Cancelled the meeting';
    case 'ended': return 'Ended the meeting';
    default: return e.kind;
  }
}

// ---------- the validation record ----------
// The record's fingerprint: SHA-256 of every event (id, person, kind, data, time) in order.
const canon = events => JSON.stringify(events.map(e => [e.id, e.user_id, e.kind, e.data, e.at]));
export function recordView(m, log, B, me = null) {
  let el;
  const reload = async () => { try { const nl = (await B.api(`/vmeets/${m.id}/log`)).log; el.replaceWith(recordView(m, nl, B, me)); } catch (e) { toast(e.message); } };
  const samples = log.filter(e => e.kind === 'sample'), diffs = log.filter(e => e.kind === 'diff');
  const signs = [...new Map(log.filter(e => e.kind === 'signoff').map(e => [e.user_id, e])).values()];
  const attendedMe = !!me && log.some(e => e.kind === 'join' && e.user_id === me.id);
  const canSign = m.status === 'ended' && !!me && (m.canCheck || m.role === 'host' || attendedMe);
  const mySign = me ? signs.find(e => e.user_id === me.id) : null;
  const fpEl = h('code', { class: 'vr-hash' }, 'computing\u2026');
  sha256hex(new TextEncoder().encode(canon(log))).then(x => { fpEl.textContent = x; });
  const recheck = async e => {
    const f = await pickFile(); if (!f) return;
    try {
      const T = await readTable(f);
      if (T.sha256 !== e.data.sha256) { alert(`Not the same file. "${f.name}" has fingerprint ${T.sha256.slice(0, 16)}\u2026; the sample was drawn from ${e.data.sha256.slice(0, 16)}\u2026. The rows cannot be compared.`); return; }
      const { picked } = await sampleRows(T.rows.length, e.data.n, e.data.seed);
      const same = picked.join() === (e.data.picked || []).join();
      const w = window.open('', '_blank');
      const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const html = `<!doctype html><meta charset="utf-8"><title>Sample re-check</title><style>body{font:13px Arial,sans-serif;margin:24px}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 6px}</style>
<h2>${same ? 'Same rows: the draw repeats exactly' : 'Different rows: the draw does not repeat'}</h2><p>${esc(f.name)} · SHA-256 ${T.sha256}<br>Seed: ${esc(e.data.seed)}</p>
<table><tr><th>Row</th>${T.header.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${picked.map(i => `<tr><td>${i}</td>${T.header.map((_, j) => `<td>${esc(T.rows[i - 1][j])}</td>`).join('')}</tr>`).join('')}</table><p>Shown only on this computer; nothing was uploaded.</p>`;
      if (w) { w.document.write(html); w.document.close(); } else alert(same ? 'Same rows: the draw repeats exactly.' : 'Different rows: the draw does not repeat.');
    } catch (er) { toast(er.message); }
  };
  const checkDownload = async () => {
    const f = await pickFile(); if (!f) return;
    try {
      const j = JSON.parse(await f.text()); const evs = Array.isArray(j.events) ? j.events : [];
      if (!evs.length || evs.some(e => e.id == null)) { alert('This file is not a downloaded Evidara validation record (or is from before records carried event ids).'); return; }
      const own = j.recordSha256 ? (await sha256hex(new TextEncoder().encode(canon(evs.map(e => ({ id: e.id, user_id: e.user, kind: e.kind, data: e.data, at: e.at })))))) === j.recordSha256 : null;
      const live = new Map(log.map(e => [e.id, e]));
      let same = 0, diff = 0, missing = 0;
      for (const e of evs) { const l = live.get(e.id); if (!l) missing++; else if (l.kind === e.kind && l.at === e.at && JSON.stringify(l.data) === JSON.stringify(e.data)) same++; else diff++; }
      const later = log.filter(e => !evs.some(x => x.id === e.id)).length;
      alert([diff || missing ? `Does not match. ${diff} event(s) differ from Evidara's record and ${missing} are not in it.` : `Matches. All ${same} events in the file are identical to Evidara's record.`,
        later ? `Evidara's record has ${later} later event(s) (for example sign-offs).` : '',
        own === false ? 'The file was changed after download: its own fingerprint no longer matches its events.' : own ? 'The file\u2019s own fingerprint matches its events.' : ''].filter(Boolean).join('\n\n'));
    } catch (er) { toast('Could not read that file: ' + er.message); }
  };
  const signBox = canSign ? (() => {
    const c = h('textarea', { rows: 2, maxlength: 1000, placeholder: 'Comment (needed if you disagree). No patient details.' });
    const go = async agree => { try { await B.api(`/vmeets/${m.id}/signoff`, { method: 'POST', body: { agree, comment: c.value } }); toast('Sign-off recorded'); reload(); } catch (e) { toast(e.message); } };
    return h('div', { class: 'vr-sign' }, h('p', { class: 'meta' }, mySign ? `You ${mySign.data.agree ? 'signed off' : 'disagreed'} on ${fmtWhen(mySign.at)}. You can change it; the latest counts and earlier ones stay in the timeline.` : 'Does this record reflect what you saw in the call?'),
      c, h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('button', { class: 'btn small', type: 'button', onclick: () => go(true) }, 'I agree it reflects what I saw'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => go(false) }, 'I disagree')));
  })() : null;
  const extra = h('div', {},
    samples.length || diffs.length ? h('div', {}, h('h4', {}, 'Data proofing'),
      ...samples.map(e => h('div', { class: 'vr-file' }, h('div', {}, eventText(e)), h('div', { class: 'meta tiny' }, `${e.name}, ${fmtWhen(e.at)} · draw ${e.data.draw} · seed "${e.data.seed}"`), h('code', { class: 'vr-hash' }, e.data.sha256),
        h('button', { class: 'linkbtn', type: 'button', onclick: () => recheck(e) }, 'Re-check with the file'))),
      ...diffs.map(e => h('div', { class: 'vr-file' }, h('div', {}, eventText(e)),
        Object.keys(e.data.colChanges || {}).length ? h('div', { class: 'meta tiny' }, 'Columns changed: ' + Object.entries(e.data.colChanges).map(([c, n]) => `${c} (${n})`).join(', ')) : null,
        e.data.colsAdded?.length || e.data.colsRemoved?.length ? h('div', { class: 'meta tiny' }, [e.data.colsAdded?.length ? 'added ' + e.data.colsAdded.join(', ') : '', e.data.colsRemoved?.length ? 'removed ' + e.data.colsRemoved.join(', ') : ''].filter(Boolean).join(' · ')) : null,
        h('div', { class: 'meta tiny' }, `${e.name}, ${fmtWhen(e.at)}`), h('code', { class: 'vr-hash' }, 'earlier ' + e.data.a?.sha256), h('code', { class: 'vr-hash' }, 'later ' + e.data.b?.sha256)))) : null,
    m.status === 'ended' || signs.length ? h('div', {}, h('h4', {}, `Sign-off (${signs.filter(e => e.data.agree).length} agree, ${signs.filter(e => !e.data.agree).length} disagree)`),
      signs.length ? h('ul', { class: 'vr-people' }, ...signs.map(e => h('li', {}, h('b', {}, e.name), ' ', eventText(e), h('span', { class: 'meta tiny' }, ` · ${fmtWhen(e.at)}${e.data.attended ? '' : ' · did not attend'}`)))) : h('p', { class: 'meta' }, 'Nobody has signed off yet.'),
      signBox) : null,
    h('div', { class: 'vr-fp' }, h('span', { class: 'meta tiny' }, 'Record fingerprint (SHA-256 of every event, in order). It changes if any event is added or altered.'), fpEl));
  const st = checkState(m, log);
  const tally = Object.fromEntries(Object.keys(STATUS).map(k => [k, st.filter(x => x.last?.data.status === k).length]));
  const open = st.filter(x => !x.last).length;
  const people = [...new Map(log.filter(e => e.kind === 'join').map(e => [e.user_id, e])).values()];
  const files = log.filter(e => e.kind === 'file' || e.kind === 'snapshot');
  const chats = log.filter(e => e.kind === 'chat');
  const consents = log.filter(e => /^record-|^consent$/.test(e.kind));
  const started = log.find(e => e.kind === 'join'), ended = log.find(e => e.kind === 'ended');
  const dlJson = () => download(`evidara-validation-record-${m.id.slice(0, 6)}.json`, JSON.stringify({ meeting: m, link: linkOf(m.id), exportedAt: new Date().toISOString(),
    checks: st.map(x => ({ stage: x.stage, check: x.text, status: x.last?.data.status || 'open', note: x.last?.data.note || '', by: x.last?.name || '', at: x.last?.at || '', history: x.hist.map(e => ({ status: e.data.status, note: e.data.note, by: e.name, at: e.at })) })),
    attendance: people.map(e => ({ name: e.name, firstJoined: e.at, mode: e.data.mode })), files: files.map(e => ({ ...e.data, by: e.name, at: e.at })),
    events: log.map(e => ({ id: e.id, at: e.at, by: e.name, user: e.user_id, kind: e.kind, data: e.data })), recordSha256: fpEl.textContent.length === 64 ? fpEl.textContent : undefined }, null, 2), 'application/json');
  const attach = async () => {
    try {
      const X = await import('./experiment.js');
      const x = await X.getXp(m.xpId);
      if (!x) { toast('That experiment is not in this browser. Open the record from the device where the experiment is saved.'); return; }
      const sec = x.sections.find(s => /data|method|results|study/i.test(s.key || s.title)) || x.sections[0];
      if (sec.items.some(it => it.url === linkOf(m.id))) { toast('Already attached'); return; }
      sec.items.push({ id: Math.random().toString(36).slice(2, 12), type: 'link', url: linkOf(m.id), caption: `Validation call record: ${m.title}`, stance: 'support',
        note: `${fmtWhen(m.startsAt)}. ${people.length} attended. Checks: ${tally.verified} verified, ${tally.query} queried, ${tally.failed} failed, ${tally.na} not applicable, ${open} not decided. ${files.length} data file fingerprint${files.length === 1 ? '' : 's'}.` });
      x.savedAt = new Date().toISOString(); await X.putXp(x);
      toast(`Attached to “${x.title || 'experiment'}” under ${sec.title}`);
    } catch (e) { toast('Could not attach: ' + e.message); }
  };
  el = h('div', { class: 'card vr-record' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Validation record'), h('span', { class: 'meta' }, m.status === 'ended' ? 'Final' : 'So far')),
    h('p', { class: 'meta' }, 'A written record of this call, kept by Evidara: who attended, each check with its decision, the data files shown (fingerprints only), data-proofing results, screen shares, recording consents and each person’s sign-off. It records what the people present saw and decided; it is not peer review or an audit certificate.'),
    h('div', { class: 'vr-tally' }, ...[['verified', 'Verified'], ['query', 'Queried'], ['failed', 'Failed'], ['na', 'Not applicable']].map(([k, l]) => h('div', { class: 'vr-t ' + k }, h('b', {}, String(tally[k])), h('span', {}, l))),
      h('div', { class: 'vr-t' }, h('b', {}, String(open)), h('span', {}, 'Not decided'))),
    h('div', { class: 'meta' }, [started ? 'first join ' + fmtWhen(started.at) : 'nobody joined', ended ? 'ended ' + fmtWhen(ended.at) : '', `${people.length} attended`].filter(Boolean).join(' · ')),
    ...STAGES.concat([...new Set(st.map(x => x.stage))].filter(s => !STAGES.includes(s))).map(stage => {
      const list = st.filter(x => x.stage === stage); if (!list.length) return null;
      return h('div', { class: 'vr-rec-stage' }, h('h4', {}, stage), h('table', { class: 'stattable vr-rec-t' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Check'), h('th', {}, 'Decision'), h('th', {}, 'By, when'), h('th', {}, 'Note'))),
        h('tbody', {}, ...list.map(x => h('tr', {}, h('td', {}, x.text), h('td', {}, h('span', { class: 'chip sm ' + (x.last ? STATUS[x.last.data.status]?.[1] : '') }, x.last ? STATUS[x.last.data.status]?.[0] : 'Not decided')),
          h('td', { class: 'meta' }, x.last ? `${x.last.name}, ${fmtWhen(x.last.at)}` : ''), h('td', {}, x.last?.data.note || '', x.hist.length > 1 ? h('div', { class: 'meta tiny' }, 'Earlier: ' + x.hist.slice(0, -1).map(e => `${STATUS[e.data.status]?.[0]} (${e.name})`).join(', ')) : null))))));
    }),
    h('h4', {}, 'Attendance'), people.length ? h('ul', { class: 'vr-people' }, ...people.map(e => h('li', {}, e.name, h('span', { class: 'meta tiny' }, ` ${eventText(e).toLowerCase()} · ${fmtWhen(e.at)}`)))) : h('p', { class: 'meta' }, 'Nobody joined.'),
    h('h4', {}, 'Data files and captures fingerprinted'), files.length ? h('div', {}, ...files.map(fileRow)) : h('p', { class: 'meta' }, 'None.'),
    consents.length ? h('div', {}, h('h4', {}, 'Recording and consent'), h('ul', {}, ...consents.map(e => h('li', {}, `${fmtWhen(e.at)} · ${e.name}: ${eventText(e)}`)))) : null,
    chats.length ? h('details', {}, h('summary', {}, `Chat (${chats.length} message${chats.length === 1 ? '' : 's'})`), h('ol', { class: 'vr-timeline' }, ...chats.map(e => h('li', {}, h('span', { class: 'meta tiny' }, fmtWhen(e.at) + ' · ' + e.name + ' · '), e.data.text)))) : null,
    extra,
    h('details', {}, h('summary', {}, `Full timeline (${log.length} events)`), h('ol', { class: 'vr-timeline' }, ...log.map(e => h('li', {}, h('span', { class: 'meta tiny' }, fmtWhen(e.at) + ' · ' + e.name + ' · '), eventText(e))))),
    h('div', { class: 'row vr-rec-actions' },
      h('button', { class: 'btn small', type: 'button', onclick: () => printRecord(m, st, people, files, consents, tally, open, chats, [...samples, ...diffs], signs) }, 'Print or save as PDF'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: dlJson }, 'Download record (JSON)'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => verifyFile(files) }, 'Check a file against the record'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: checkDownload }, 'Check a downloaded record'),
      m.xpId ? h('button', { class: 'btn small ghost', type: 'button', onclick: attach }, 'Attach to the experiment') : null,
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { copyText(linkOf(m.id)); toast('Record link copied. People who can see the meeting can open it.'); } }, 'Copy link')));
  return el;
}
function printRecord(m, st, people, files, consents, tally, open, chats = [], proofs = [], signs = []) {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rows = st.map(x => `<tr><td>${esc(x.stage)}</td><td>${esc(x.text)}</td><td>${esc(x.last ? STATUS[x.last.data.status]?.[0] : 'Not decided')}</td><td>${esc(x.last ? x.last.name + ', ' + fmtWhen(x.last.at) : '')}</td><td>${esc(x.last?.data.note || '')}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Validation record: ${esc(m.title)}</title><style>body{font:13px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f2f2f2}code{font-size:11px;word-break:break-all}.m{color:#555}</style></head><body>
<h1>Validation record: ${esc(m.title)}</h1><div class="m">${esc(fmtWhen(m.startsAt))} · ${m.durationMin} min · host ${esc(m.hostName)} · ${esc(m.visibility)}${m.xpTitle ? ' · experiment: ' + esc(m.xpTitle) : ''}<br>${esc(linkOf(m.id))}</div>
${m.purpose ? `<p>${esc(m.purpose)}</p>` : ''}
<p><b>${tally.verified}</b> verified · <b>${tally.query}</b> queried · <b>${tally.failed}</b> failed · <b>${tally.na}</b> not applicable · <b>${open}</b> not decided</p>
<h2>Checks</h2><table><tr><th>Stage</th><th>Check</th><th>Decision</th><th>By, when</th><th>Note</th></tr>${rows}</table>
<h2>Attendance</h2><ul>${people.map(e => `<li>${esc(e.name)}, first joined ${esc(fmtWhen(e.at))}</li>`).join('') || '<li>Nobody joined</li>'}</ul>
<h2>Data files and captures (SHA-256 fingerprints; files not uploaded)</h2><ul>${files.map(e => `<li>${esc(fileTitle(e))} (${esc(fileWhat(e))}, ${kb(e.data.size)}${e.data.rows != null ? ', ' + e.data.rows + ' lines' : ''}), by ${esc(e.name)}, ${esc(fmtWhen(e.at))}<br><code>${esc(e.data.sha256)}</code></li>`).join('') || '<li>None</li>'}</ul>
${proofs.length ? `<h2>Data proofing (values not uploaded)</h2><ul>${proofs.map(e => `<li>${esc(fmtWhen(e.at))} · ${esc(e.name)}: ${esc(eventText(e))}<br><code>${esc(e.data.sha256 || (e.data.a?.sha256 + ' → ' + e.data.b?.sha256))}</code></li>`).join('')}</ul>` : ''}
${signs.length ? `<h2>Sign-off</h2><ul>${signs.map(e => `<li>${esc(e.name)}: ${esc(eventText(e))} (${esc(fmtWhen(e.at))})</li>`).join('')}</ul>` : ''}
${chats.length ? `<h2>Chat</h2><ul>${chats.map(e => `<li>${esc(fmtWhen(e.at))} · ${esc(e.name)}: ${esc(e.data.text)}</li>`).join('')}</ul>` : ''}
${consents.length ? `<h2>Recording and consent</h2><ul>${consents.map(e => `<li>${esc(fmtWhen(e.at))} · ${esc(e.name)}: ${esc(eventText(e))}</li>`).join('')}</ul>` : ''}
<p class="m">Made with Evidara. This record lists what the people present saw and decided in a video call. It is not peer review, an audit certificate or ethics approval. Printed ${esc(new Date().toLocaleString())}.</p>
</body></html>`;
  const w = window.open('', '_blank'); if (!w) { download(`evidara-validation-record-${m.id.slice(0, 6)}.html`, html, 'text/html'); return; }
  w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch { /* the reader prints from the new tab */ } }, 400);
}
