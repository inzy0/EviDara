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

const view = document.getElementById('view');
const APP = 'https://inzy0.github.io/EviDara/app.html';
const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const MAX_CALL = 8;   // peer-to-peer: every participant sends to every other, so groups stay small

export const STATUS = { verified: ['Verified', 'ok'], query: ['Query', 'warn'], failed: ['Failed', 'bad'], na: ['Not applicable', ''] };
const STAGES = ['Data collection', 'Data entry & cleaning', 'Testing & analysis', 'Results & reporting'];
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
const fmtWhen = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); };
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
  async function drawLists() {
    let ms;
    try { ms = (await B.api('/vmeets')).meetings || []; } catch (e) { if (serverMissing(e)) needServer(listBox); else listBox.replaceChildren(h('div', { class: 'card vr-note' }, 'Could not load meetings: ' + e.message)); return; }
    const nowT = Date.now();
    const live = ms.filter(m => m.status === 'live');
    const up = ms.filter(m => m.status === 'scheduled' && new Date(m.startsAt).getTime() + m.durationMin * 60e3 > nowT).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const past = ms.filter(m => m.status === 'ended' || m.status === 'cancelled' || (m.status === 'scheduled' && new Date(m.startsAt).getTime() + m.durationMin * 60e3 <= nowT));
    const row = m => h('a', { class: 'vr-row', href: '#vroom/' + m.id },
      h('span', { class: 'vr-dot ' + m.status }),
      h('div', { class: 'vr-row-main' }, h('b', {}, m.title),
        h('div', { class: 'meta' }, [fmtWhen(m.startsAt), `${m.durationMin} min`, `host ${m.hostName || ''}`, m.xpTitle ? 'experiment: ' + m.xpTitle : ''].filter(Boolean).join(' · '))),
      h('div', { class: 'chips' }, h('span', { class: 'chip sm ' + (m.status === 'live' ? 'ok' : m.status === 'cancelled' ? 'bad' : '') }, m.status === 'live' ? 'Live now' : m.status === 'ended' ? 'Record' : m.status === 'cancelled' ? 'Cancelled' : m.status === 'scheduled' && new Date(m.startsAt).getTime() + m.durationMin * 60e3 <= nowT ? 'Not held' : 'Scheduled'),
        h('span', { class: 'chip sm' }, m.visibility === 'public' ? 'Public' : 'Private'), h('span', { class: 'chip sm' }, roleName(m.role))));
    const group = (t, list, empty) => h('div', { class: 'card vr-group' }, h('h3', {}, t), list.length ? h('div', { class: 'vr-rows' }, ...list.map(row)) : h('p', { class: 'meta' }, empty));
    listBox.replaceChildren(live.length ? group('Live now', live, '') : '', group('Upcoming', up, 'Nothing scheduled. Schedule a call above, or ask a study team to invite you.'), group('Past calls and records', past.slice(0, 60), 'Records of finished calls appear here.'));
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
  if (m.status === 'ended') { const log = (await B.api(`/vmeets/${id}/log`)).log; box.replaceChildren(head(), recordView(m, log, B)); return; }
  // lobby
  const opensAt = new Date(m.startsAt).getTime() - 15 * 60e3;
  const lobby = h('div', { class: 'card vr-lobby' });
  const preview = h('video', { class: 'vr-preview', autoplay: true, muted: true, playsinline: true });
  let previewStream = null;
  const stopPreview = () => { previewStream?.getTracks().forEach(t => t.stop()); previewStream = null; };
  const rsvpRow = m.role === 'invited' ? h('div', { class: 'row vr-rsvp' }, h('span', { class: 'meta' }, 'Will you attend?'),
    ...[['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']].map(([k, l]) => h('button', { class: 'btn small ' + (info.meeting.rsvp === k ? '' : 'ghost'), type: 'button', onclick: async e => { try { await B.api(`/vmeets/${id}/rsvp`, { method: 'POST', body: { rsvp: k } }); info.meeting.rsvp = k; e.target.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('ghost', b !== e.target)); toast('Reply saved'); } catch (er) { toast(er.message); } } }, l))) : null;
  const hostTools = m.role === 'host' ? h('details', { class: 'vr-hosttools' }, h('summary', {}, 'Host tools: invite more people, reschedule or cancel'), hostEditor(B, m, nm => { m = { ...m, ...nm }; })) : null;
  const joinBtns = h('div', { class: 'row vr-joins' });
  const drawLobby = () => {
    const early = Date.now() < opensAt && m.role !== 'host';
    joinBtns.replaceChildren(...(early ? [h('p', { class: 'meta' }, `The room opens 15 minutes before the start: ${fmtWhen(new Date(opensAt).toISOString())}.`)] : [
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

// Host: add invitations, change time, cancel.
function hostEditor(B, m, onChange) {
  const inv = h('textarea', { rows: 2, placeholder: 'More email addresses, separated by commas' });
  const d = new Date(m.startsAt);
  const date = h('input', { type: 'date', value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` });
  const time = h('input', { type: 'time', value: `${pad(d.getHours())}:${pad(d.getMinutes())}` });
  const vis = h('select', {}, h('option', { value: 'private', selected: m.visibility !== 'public' }, 'Private'), h('option', { value: 'public', selected: m.visibility === 'public' }, 'Public'));
  const save = async body => { try { const r = await B.api('/vmeets/' + m.id, { method: 'PATCH', body }); onChange(r.meeting); toast('Saved'); return r; } catch (e) { toast(e.message); } };
  return h('div', { class: 'vr-hostedit' },
    h('div', { class: 'row' }, inv, h('button', { class: 'btn small', type: 'button', onclick: async () => { if (await save({ invite: inv.value })) inv.value = ''; } }, 'Invite')),
    h('div', { class: 'row' }, date, time, vis, h('button', { class: 'btn small ghost', type: 'button', onclick: () => save({ startsAt: new Date(`${date.value}T${time.value}`).toISOString(), visibility: vis.value }) }, 'Save changes')),
    h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { if (!confirm('Cancel this meeting? Invited people are told.')) return; if (await save({ cancel: true })) location.reload(); } }, 'Cancel the meeting'));
}

// ---------- in the call ----------
function inCall(box, B, m, me, mode, localStream, head) {
  const sid = Math.random().toString(36).slice(2, 12);
  const peers = new Map();            // userId -> { sid, name, mode, pc, polite, makingOffer, ignoreOffer, pendingIce, tile, video, stream }
  const outSig = [], outLog = [];
  let after = 0, logAfter = 0, first = true, left = false, timer = 0, busy = false, status = m.status;
  const log = [];
  let screen = null, camTrack = localStream?.getVideoTracks()[0] || null;
  // layout
  const grid = h('div', { class: 'vr-grid-v' });
  const side = h('div', { class: 'vr-side' });
  const bar = h('div', { class: 'vr-bar' });
  const netNote = h('div', { class: 'vr-net meta' });
  box.replaceChildren(head(), h('div', { class: 'vr-call' }, h('div', { class: 'vr-stage' }, grid, netNote, bar), side));
  const tile = (name, stream, self) => {
    const v = h('video', { autoplay: true, playsinline: true, muted: !!self });
    if (stream) v.srcObject = stream;
    const t = h('div', { class: 'vr-tile' + (self ? ' self' : '') }, v, h('span', { class: 'vr-name' }, name + (self ? ' (you)' : '')));
    t.addEventListener('dblclick', () => t.classList.toggle('big'));
    return { t, v };
  };
  const selfTile = tile(me.name, localStream, true);
  if (!localStream) selfTile.t.classList.add('noav');
  grid.append(selfTile.t);
  const layout = () => { grid.dataset.n = String(grid.children.length); };
  layout();
  const send = (to, kind, data) => { const p = peers.get(to); outSig.push({ to, kind, data: { s: sid, t: p?.sid, d: data } }); kick(); };
  const addLog = (kind, data) => { outLog.push({ kind, data }); kick(); };

  // Perfect negotiation (W3C WebRTC pattern): both sides may offer; the "polite" side yields on a collision.
  function makePeer(pi) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const p = { sid: pi.sid, name: pi.name, mode: pi.mode, pc, polite: me.id < pi.id, makingOffer: false, ignoreOffer: false, pendingIce: [], ...tile(pi.name, null, false) };
    if (pi.mode === 'watch') p.t.classList.add('noav');
    peers.set(pi.id, p);
    grid.append(p.t); layout();
    if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
    else { pc.addTransceiver('audio', { direction: 'recvonly' }); pc.addTransceiver('video', { direction: 'recvonly' }); }
    if (screen) { const vs = pc.getSenders().find(s => s.track?.kind === 'video'); if (vs) vs.replaceTrack(screen.getVideoTracks()[0]); else pc.addTrack(screen.getVideoTracks()[0], screen); }
    pc.onnegotiationneeded = async () => { try { p.makingOffer = true; await pc.setLocalDescription(); send(pi.id, 'desc', pc.localDescription.toJSON()); } catch { /* retried on next change */ } finally { p.makingOffer = false; } };
    pc.onicecandidate = ({ candidate }) => { if (candidate) send(pi.id, 'ice', candidate.toJSON()); };
    pc.ontrack = ({ track, streams }) => {
      const s = streams[0] || p.stream || new MediaStream(); if (!streams[0]) s.addTrack(track);
      p.stream = s; p.v.srcObject = s; p.t.classList.toggle('noav', !s.getVideoTracks().length); p.v.play?.().catch(() => {}); rec?.addStream(s);
    };
    pc.onconnectionstatechange = () => {
      p.t.dataset.state = pc.connectionState;
      if (pc.connectionState === 'failed') { pc.restartIce?.(); netNote.textContent = `Could not connect to ${p.name} directly. A network may be blocking peer-to-peer video; a phone hotspot or another network usually works.`; }
      if (pc.connectionState === 'connected') netNote.textContent = '';
    };
    return p;
  }
  function dropPeer(uidv) { const p = peers.get(uidv); if (!p) return; try { p.pc.close(); } catch { /* */ } p.t.remove(); peers.delete(uidv); layout(); }
  async function onSignal(s) {
    const p = peers.get(s.from); const env = s.data || {};
    if (!p || env.s !== p.sid || (env.t && env.t !== sid)) return;     // from an older session of theirs or mine
    const pc = p.pc;
    try {
      if (s.kind === 'bye') { dropPeer(s.from); return; }
      if (s.kind === 'desc') {
        const desc = env.d;
        const collision = desc.type === 'offer' && (p.makingOffer || pc.signalingState !== 'stable');
        p.ignoreOffer = !p.polite && collision; if (p.ignoreOffer) return;
        await pc.setRemoteDescription(desc);
        for (const c of p.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        if (desc.type === 'offer') { await pc.setLocalDescription(); send(s.from, 'desc', pc.localDescription.toJSON()); }
      } else if (s.kind === 'ice') {
        if (!pc.remoteDescription) p.pendingIce.push(env.d); else await pc.addIceCandidate(env.d).catch(e => { if (!p.ignoreOffer) throw e; });
      }
    } catch { /* a failed step is recovered by the next offer or an ICE restart */ }
  }
  // the sync loop
  const kick = () => { if (!busy && !left) { clearTimeout(timer); timer = setTimeout(tick, 120); } };
  async function tick() {
    if (left) return; busy = true;
    const body = { sid, mode, first, after, logAfter, signals: outSig.splice(0), log: outLog.splice(0) };
    if (first) body.log.unshift({ kind: 'join', data: { mode, camera: !!camTrack, mic: !!localStream?.getAudioTracks().length } });
    try {
      const r = await B.api(`/vmeets/${m.id}/sync`, { method: 'POST', body });
      first = false;
      if (r.ended) { m.status = 'ended'; finish('The host ended the meeting.'); return; }
      if (m.status !== r.status) { m.status = r.status; box.querySelector('.vr-head')?.replaceWith(head()); }
      status = r.status;
      // peers: connect to new ones (two watchers need no connection), drop the ones that left or rejoined
      const seen = new Set();
      for (const pi of r.peers.slice(0, 40)) {
        seen.add(pi.id);
        const cur = peers.get(pi.id);
        if (cur && cur.sid !== pi.sid) dropPeer(pi.id);
        if (!peers.has(pi.id) && !(mode === 'watch' && pi.mode === 'watch')) {
          if ([...peers.values()].filter(x => x.mode === 'call').length >= MAX_CALL - 1 && pi.mode === 'call') { netNote.textContent = `More than ${MAX_CALL} people are on camera; some are not shown.`; continue; }
          makePeer(pi);
        }
        const p2 = peers.get(pi.id); if (p2) p2.mode = pi.mode;
      }
      for (const k of [...peers.keys()]) if (!seen.has(k)) dropPeer(k);
      for (const s of r.signals) { after = Math.max(after, s.id); await onSignal(s); }
      if (r.log.length) { for (const e of r.log) { logAfter = Math.max(logAfter, e.id); log.push(e); } onLog(); }
      present = r.peers;
    } catch (e) {
      netNote.textContent = /cancel/i.test(e.message) ? e.message : 'Connection to Evidara interrupted; retrying…';
    }
    busy = false;
    if (left) return;
    const settling = [...peers.values()].some(p => !['connected', 'closed'].includes(p.pc.connectionState));
    timer = setTimeout(tick, outSig.length || outLog.length ? 150 : settling ? 1000 : 2500);
  }
  let present = [];
  // controls
  const btn = (ic, label, fn, cls = '') => { const b = h('button', { class: 'vr-ctl ' + cls, type: 'button', title: label, 'aria-label': label, onclick: () => fn(b) }, icon(ic, 18), h('span', {}, label)); return b; };
  const micB = btn('mic', 'Mute', b => { const t = localStream?.getAudioTracks()[0]; if (!t) return toast('No microphone in use'); t.enabled = !t.enabled; b.classList.toggle('off', !t.enabled); b.lastChild.textContent = t.enabled ? 'Mute' : 'Unmute'; });
  const camB = btn('video', 'Camera off', b => { if (!camTrack) return toast('No camera in use'); camTrack.enabled = !camTrack.enabled; b.classList.toggle('off', !camTrack.enabled); b.lastChild.textContent = camTrack.enabled ? 'Camera off' : 'Camera on'; });
  const shareB = btn('share', 'Share screen', async b => {
    if (screen) { stopShare(); return; }
    if (mode === 'watch') return toast('Join with camera or mic to share your screen');
    try { screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false }); } catch { return; }
    const st = screen.getVideoTracks()[0];
    for (const p of peers.values()) { const vs = p.pc.getSenders().find(s => s.track?.kind === 'video' || (!s.track && s === p.vsender)); if (vs) await vs.replaceTrack(st); else p.vsender = p.pc.addTrack(st, screen); }
    selfTile.v.srcObject = screen; selfTile.t.classList.remove('noav'); b.classList.add('on'); b.lastChild.textContent = 'Stop sharing';
    st.onended = stopShare;
    addLog('share', { on: true, label: st.label || 'screen' });
  });
  async function stopShare() {
    if (!screen) return; screen.getTracks().forEach(t => t.stop()); screen = null;
    for (const p of peers.values()) { const vs = p.pc.getSenders().find(s => s.track?.kind === 'video' || s === p.vsender); if (vs) await vs.replaceTrack(camTrack || null); }
    selfTile.v.srcObject = localStream; selfTile.t.classList.toggle('noav', !camTrack); shareB.classList.remove('on'); shareB.lastChild.textContent = 'Share screen';
    addLog('share', { on: false });
  }
  const recB = m.role === 'host' && m.allowRecord ? btn('record', 'Record', () => recordFlow()) : null;
  const leaveB = btn('leave', 'Leave', () => finish(), 'danger');
  const endB = m.role === 'host' ? btn('stop', 'End for all', async () => { if (!confirm('End the meeting for everyone? The validation record is then final.')) return; try { await B.api(`/vmeets/${m.id}/end`, { method: 'POST' }); m.status = 'ended'; } catch (e) { toast(e.message); } finish('Meeting ended.'); }, 'danger') : null;
  bar.append(...[mode === 'call' ? micB : null, mode === 'call' ? camB : null, mode === 'call' ? shareB : null, recB, leaveB, endB].filter(Boolean));
  if (mode === 'watch') bar.prepend(h('span', { class: 'meta' }, 'Watching'));
  // recording (host only, after every present participant consents)
  let rec = null, recRid = null;
  function recordFlow() {
    if (rec) { rec.stop(); return; }
    recRid = Math.random().toString(36).slice(2, 8);
    addLog('record-request', { rid: recRid });
    toast('Asked everyone to agree to recording. It starts when all present have agreed.');
  }
  function consentState() {
    if (!recRid) return null;
    const yes = new Set(log.filter(e => e.kind === 'consent' && e.data.rid === recRid && e.data.yes).map(e => e.user_id));
    const no = log.filter(e => e.kind === 'consent' && e.data.rid === recRid && !e.data.yes);
    const others = present.map(p => p.id);
    return { all: others.every(x => yes.has(x)), no, waiting: present.filter(p => !yes.has(p.id)) };
  }
  function checkRecording() {
    const c = consentState(); if (!c || !recB) return;
    if (c.no.length) { if (rec) rec.stop(); recB.lastChild.textContent = 'Record'; recRid = null; toast(`${c.no[0].name} declined recording. Not recording.`); return; }
    if (!rec && c.all) startRec();
    else if (!rec) recB.lastChild.textContent = `Waiting for ${c.waiting.length}…`;
    else if (!c.all) { rec.stop(); toast('Someone joined without agreeing to recording, so recording stopped.'); }
  }
  function startRec() {
    rec = recorder(grid, [localStream, ...[...peers.values()].map(p => p.stream)].filter(Boolean), blob => {
      download(`evidara-validation-${m.id.slice(0, 6)}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`, blob, 'video/webm');
      addLog('record-stop', { rid: recRid }); rec = null; recRid = null; recB.classList.remove('on'); recB.lastChild.textContent = 'Record';
    });
    if (!rec) { toast('This browser cannot record calls'); return; }
    addLog('record-start', { rid: recRid }); recB.classList.add('on'); recB.lastChild.textContent = 'Stop recording';
  }
  const asked = new Set();
  function consentPrompts() {
    for (const e of log) {
      if (e.kind !== 'record-request' || asked.has(e.data.rid) || e.user_id === me.id) continue;
      asked.add(e.data.rid);
      const pop = h('div', { class: 'vr-consent card', role: 'alertdialog', 'aria-label': 'Recording consent' },
        h('b', {}, `${e.name} (host) asks to record this call`), h('p', { class: 'meta' }, 'The recording is saved on the host\u2019s computer, not on Evidara. Your answer is kept in the validation record.'),
        h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { addLog('consent', { rid: e.data.rid, yes: true }); pop.remove(); } }, 'I agree'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { addLog('consent', { rid: e.data.rid, yes: false }); pop.remove(); } }, 'No')));
      box.append(pop);
    }
  }
  // side panel: checklist, evidence, notes, people
  const panel = sidePanel(m, me, log, addLog, () => present);
  side.append(panel.el);
  const recBadge = h('span', { class: 'vr-recbadge', hidden: true }, '\u25cf Recording');
  bar.append(recBadge);
  function onLog() {
    panel.refresh(); consentPrompts(); checkRecording();
    const recOn = (() => { let on = false; for (const e of log) { if (e.kind === 'record-start') on = true; if (e.kind === 'record-stop') on = false; } return on; })();
    recBadge.hidden = !recOn;
  }
  // leaving
  async function finish(msg) {
    if (left) return; left = true; clearTimeout(timer);
    if (rec) rec.stop();
    for (const [k] of peers) outSig.push({ to: k, kind: 'bye', data: { s: sid, t: peers.get(k)?.sid } });
    try { await B.api(`/vmeets/${m.id}/sync`, { method: 'POST', body: { sid, mode, after, logAfter, leave: true, signals: outSig.splice(0), log: [{ kind: 'leave', data: {} }] } }); } catch { /* best effort */ }
    for (const k of [...peers.keys()]) dropPeer(k);
    localStream?.getTracks().forEach(t => t.stop()); screen?.getTracks().forEach(t => t.stop());
    window.removeEventListener('pagehide', onHide); mo.disconnect();
    if (document.body.contains(box)) {
      let fullLog = log; try { fullLog = (await B.api(`/vmeets/${m.id}/log`)).log; } catch { /* keep what we have */ }
      box.replaceChildren(head(), h('div', { class: 'card vr-note' }, msg || 'You left the call.', ' ', m.status !== 'ended' ? h('a', { href: '#vroom/' + m.id, onclick: () => setTimeout(() => location.reload(), 30) }, 'Rejoin') : null), recordView(m, fullLog, B));
    }
  }
  const onHide = () => { if (!left) finish(); };
  window.addEventListener('pagehide', onHide);
  const mo = new MutationObserver(() => { if (!document.body.contains(box) && !left) finish(); });
  mo.observe(view, { childList: true });
  tick();
}

// Records the call on this computer: a grid of the visible tiles drawn on a canvas plus every audio track, mixed.
function recorder(grid, streams, onDone) {
  if (typeof MediaRecorder === 'undefined') return null;
  const W = 1280, H = 720, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const ac = new (window.AudioContext || window.webkitAudioContext)(), dest = ac.createMediaStreamDestination();
  const wired = new Set();
  const addStream = s => { if (!s || wired.has(s) || !s.getAudioTracks().length) return; wired.add(s); try { ac.createMediaStreamSource(s).connect(dest); } catch { /* */ } };
  streams.forEach(addStream);
  let on = true;
  const draw = () => {
    if (!on) return;
    const vids = [...grid.querySelectorAll('.vr-tile')].map(t => [t.querySelector('video'), t.querySelector('.vr-name')?.textContent || '']);
    const n = Math.max(1, vids.length), cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), w = W / cols, hh = H / rows;
    c.fillStyle = '#111'; c.fillRect(0, 0, W, H);
    vids.forEach(([v, name], i) => {
      const x = (i % cols) * w, y = Math.floor(i / cols) * hh;
      if (v.videoWidth) { const r = Math.min(w / v.videoWidth, hh / v.videoHeight), dw = v.videoWidth * r, dh = v.videoHeight * r; c.drawImage(v, x + (w - dw) / 2, y + (hh - dh) / 2, dw, dh); }
      c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(x + 8, y + hh - 34, Math.min(w - 16, 14 + name.length * 9), 26); c.fillStyle = '#fff'; c.font = '16px sans-serif'; c.fillText(name, x + 15, y + hh - 16);
    });
    c.fillStyle = 'rgba(255,80,80,.9)'; c.font = 'bold 15px sans-serif'; c.fillText('\u25cf Recorded with everyone\u2019s consent \u00b7 Evidara validation call \u00b7 ' + new Date().toLocaleString(), 14, 24);
    setTimeout(draw, 66);
  };
  draw();
  const out = new MediaStream([...cv.captureStream(15).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported?.(t)) || '';
  let mr; try { mr = new MediaRecorder(out, type ? { mimeType: type } : {}); } catch { on = false; return null; }
  const parts = [];
  mr.ondataavailable = e => e.data.size && parts.push(e.data);
  mr.onstop = () => { on = false; ac.close().catch(() => {}); onDone(new Blob(parts, { type: 'video/webm' })); };
  mr.start(2000);
  return { stop: () => { if (mr.state !== 'inactive') mr.stop(); }, addStream };
}

// ---------- shared: checklist state, file fingerprints ----------
// The latest decision on each check wins; earlier ones stay in the history.
function checkState(m, log) {
  const by = new Map();
  for (const e of log) if (e.kind === 'check') { const k = e.data.item; if (!by.has(k)) by.set(k, []); by.get(k).push(e); }
  return m.checklist.map(it => { const hist = by.get(it.id) || []; return { ...it, last: hist[hist.length - 1] || null, hist }; });
}
async function fingerprint(file) {
  if (file.size > 500 * 1048576) throw new Error('Files over 500 MB are too large to fingerprint in the browser');
  const buf = await file.arrayBuffer();
  const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  let rows = null;
  if (/\.(csv|tsv|txt)$/i.test(file.name) || /^text\//.test(file.type)) { const t = new TextDecoder().decode(buf); rows = t.split(/\r?\n/).filter(l => l.trim()).length; }
  return { name: file.name.slice(0, 200), size: file.size, sha256: hex, rows, type: file.type || '' };
}
const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const pickFile = () => new Promise(res => { const i = h('input', { type: 'file', hidden: true }); i.addEventListener('change', () => { res(i.files[0] || null); i.remove(); }); document.body.append(i); i.click(); });

// ---------- side panel in the call ----------
function sidePanel(m, me, log, addLog, presentFn) {
  const tabs = [['checks', 'Checklist'], ['files', 'Data files'], ['notes', 'Notes'], ['people', 'People']];
  let cur = 'checks';
  const body = h('div', { class: 'vr-pbody' });
  const tabBar = h('div', { class: 'seg small vr-tabs' }, ...tabs.map(([k, l]) => h('button', { type: 'button', class: k === cur ? 'on' : '', onclick: e => { cur = k; tabBar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw(); } }, l)));
  const canCheck = m.role !== 'viewer';
  const noteIn = h('textarea', { rows: 2, placeholder: 'Add a note to the record (no patient details)' });
  let openItem = null;
  function draw() {
    const keepScroll = body.scrollTop;
    if (cur === 'checks') {
      const st = checkState(m, log);
      const done = st.filter(x => x.last).length;
      body.replaceChildren(h('div', { class: 'meta' }, `${done} of ${st.length} checks decided${canCheck ? '' : ' · you are watching; the host, invited people and admins mark checks'}`),
        ...STAGES.concat([...new Set(st.map(x => x.stage))].filter(s => !STAGES.includes(s))).map(stage => {
          const list = st.filter(x => x.stage === stage); if (!list.length) return null;
          return h('div', { class: 'vr-stage-g' }, h('h4', {}, stage), ...list.map(it => {
            const s = it.last ? STATUS[it.last.data.status] : null;
            const note = h('input', { type: 'text', maxlength: 400, placeholder: 'Note or evidence shown (optional)' });
            const mark = k => { addLog('check', { item: it.id, status: k, note: note.value.trim() }); openItem = null; note.value = ''; };
            return h('div', { class: 'vr-item' + (it.last ? ' ' + it.last.data.status : '') },
              h('button', { class: 'vr-item-h', type: 'button', onclick: () => { openItem = openItem === it.id ? null : it.id; draw(); } },
                h('span', { class: 'chip sm ' + (s ? s[1] : '') }, s ? s[0] : 'Open'), h('span', {}, it.text)),
              it.last ? h('div', { class: 'meta tiny' }, `${it.last.name}, ${fmtTime(it.last.at)}${it.last.data.note ? ': ' + it.last.data.note : ''}${it.hist.length > 1 ? ` · ${it.hist.length} decisions` : ''}`) : null,
              canCheck && openItem === it.id ? h('div', { class: 'vr-mark' }, note, h('div', { class: 'row' }, ...Object.entries(STATUS).map(([k, [l, c]]) => h('button', { class: 'btn small ' + (c === 'ok' ? '' : 'ghost'), type: 'button', onclick: () => mark(k) }, l)))) : null);
          }));
        }));
    } else if (cur === 'files') {
      const files = log.filter(e => e.kind === 'file');
      body.replaceChildren(
        h('p', { class: 'meta' }, 'Fingerprint a data file shown in the call. Its SHA-256 is computed on this device and the file is not uploaded; only the name, size, row count and fingerprint go into the record. Later, anyone can check a dataset against it.'),
        h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: async () => {
          const f = await pickFile(); if (!f) return;
          toast('Fingerprinting ' + f.name + '…');
          try { const fp = await fingerprint(f); const label = prompt('What is this file? (e.g. "Locked dataset v3", "Raw device export, site A")', '') || ''; addLog('file', { ...fp, label: label.slice(0, 200) }); } catch (e) { toast(e.message); }
        } }, 'Fingerprint a file'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => verifyFile(files) }, 'Check a file against the record')),
        ...files.map(e => fileRow(e)), files.length ? null : h('p', { class: 'meta' }, 'No files fingerprinted yet.'));
    } else if (cur === 'notes') {
      const notes = log.filter(e => ['note', 'share', 'record-start', 'record-stop', 'consent', 'record-request'].includes(e.kind));
      body.replaceChildren(h('div', { class: 'vr-notes' }, ...notes.map(e => h('div', { class: 'vr-noteline' }, h('span', { class: 'meta tiny' }, fmtTime(e.at) + ' · ' + e.name), h('span', {}, eventText(e))))),
        h('div', { class: 'vr-noteadd' }, noteIn, h('button', { class: 'btn small', type: 'button', onclick: () => { const t = noteIn.value.trim(); if (!t) return; addLog('note', { text: t.slice(0, 2000) }); noteIn.value = ''; } }, 'Add note')));
    } else {
      const pr = presentFn();
      const joined = [...new Map(log.filter(e => e.kind === 'join').map(e => [e.user_id, e])).values()];
      body.replaceChildren(h('h4', {}, `Here now (${pr.length + 1})`), h('ul', { class: 'vr-people' }, h('li', {}, me.name + ' (you)'), ...pr.map(p => h('li', {}, p.name, h('span', { class: 'meta tiny' }, p.mode === 'watch' ? ' watching' : '')))),
        h('h4', {}, 'Joined during this meeting'), h('ul', { class: 'vr-people' }, ...joined.map(e => h('li', {}, e.name, h('span', { class: 'meta tiny' }, ' first joined ' + fmtTime(e.at))))));
    }
    body.scrollTop = keepScroll;
  }
  return { el: h('div', { class: 'vr-panel card' }, tabBar, body), refresh: () => { if (!body.contains(document.activeElement) || cur === 'people') draw(); } };
}
function fileRow(e) {
  const d = e.data;
  return h('div', { class: 'vr-file' }, h('b', {}, d.label || d.name), h('div', { class: 'meta tiny' }, [d.name, kb(d.size), d.rows != null ? `${d.rows.toLocaleString()} non-empty lines` : '', `${e.name}, ${fmtWhen(e.at)}`].filter(Boolean).join(' · ')),
    h('code', { class: 'vr-hash', title: 'SHA-256' }, d.sha256));
}
async function verifyFile(files) {
  if (!files.length) { toast('No files in the record to compare with'); return; }
  const f = await pickFile(); if (!f) return;
  try {
    const fp = await fingerprint(f);
    const hit = files.find(e => e.data.sha256 === fp.sha256);
    if (hit) alert(`Match. "${f.name}" is byte-for-byte the file recorded as "${hit.data.label || hit.data.name}" by ${hit.name} on ${fmtWhen(hit.at)}.`);
    else alert(`No match. "${f.name}" (SHA-256 ${fp.sha256.slice(0, 16)}…) is not any file in this record.${files.some(e => e.data.name === f.name) ? ' A file with the same name was recorded, but its contents were different.' : ''}`);
  } catch (e) { toast(e.message); }
}
function eventText(e) {
  const d = e.data || {};
  switch (e.kind) {
    case 'note': return d.text;
    case 'share': return d.on ? 'Started sharing their screen' : 'Stopped sharing their screen';
    case 'record-request': return 'Asked everyone to agree to recording';
    case 'consent': return d.yes ? 'Agreed to recording' : 'Declined recording';
    case 'record-start': return 'Started recording (saved on the host\u2019s computer)';
    case 'record-stop': return 'Stopped recording';
    case 'join': return `Joined (${d.mode === 'watch' ? 'watching' : [d.camera ? 'camera' : '', d.mic ? 'mic' : ''].filter(Boolean).join(' and ') || 'no camera or mic'})`;
    case 'leave': return 'Left';
    case 'file': return `Fingerprinted ${d.label || d.name}`;
    case 'check': return `Marked a check ${STATUS[d.status]?.[0].toLowerCase() || d.status}${d.note ? ': ' + d.note : ''}`;
    case 'created': return 'Scheduled the meeting';
    case 'edited': return 'Changed the meeting';
    case 'cancelled': return 'Cancelled the meeting';
    case 'ended': return 'Ended the meeting';
    default: return e.kind;
  }
}

// ---------- the validation record ----------
export function recordView(m, log, B) {
  const st = checkState(m, log);
  const tally = Object.fromEntries(Object.keys(STATUS).map(k => [k, st.filter(x => x.last?.data.status === k).length]));
  const open = st.filter(x => !x.last).length;
  const people = [...new Map(log.filter(e => e.kind === 'join').map(e => [e.user_id, e])).values()];
  const files = log.filter(e => e.kind === 'file');
  const consents = log.filter(e => /^record-|^consent$/.test(e.kind));
  const started = log.find(e => e.kind === 'join'), ended = log.find(e => e.kind === 'ended');
  const dlJson = () => download(`evidara-validation-record-${m.id.slice(0, 6)}.json`, JSON.stringify({ meeting: m, link: linkOf(m.id), exportedAt: new Date().toISOString(),
    checks: st.map(x => ({ stage: x.stage, check: x.text, status: x.last?.data.status || 'open', note: x.last?.data.note || '', by: x.last?.name || '', at: x.last?.at || '', history: x.hist.map(e => ({ status: e.data.status, note: e.data.note, by: e.name, at: e.at })) })),
    attendance: people.map(e => ({ name: e.name, firstJoined: e.at, mode: e.data.mode })), files: files.map(e => ({ ...e.data, by: e.name, at: e.at })),
    events: log.map(e => ({ at: e.at, by: e.name, kind: e.kind, data: e.data })) }, null, 2), 'application/json');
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
  return h('div', { class: 'card vr-record' },
    h('div', { class: 'rhead' }, h('h3', {}, 'Validation record'), h('span', { class: 'meta' }, m.status === 'ended' ? 'Final' : 'So far')),
    h('p', { class: 'meta' }, 'A written record of this call, kept by Evidara: who attended, each check with its decision, the data files shown (fingerprints only), screen shares and recording consents. It records what the people present saw and decided; it is not peer review or an audit certificate.'),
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
    h('h4', {}, 'Data files fingerprinted'), files.length ? h('div', {}, ...files.map(fileRow)) : h('p', { class: 'meta' }, 'None.'),
    consents.length ? h('div', {}, h('h4', {}, 'Recording and consent'), h('ul', {}, ...consents.map(e => h('li', {}, `${fmtWhen(e.at)} · ${e.name}: ${eventText(e)}`)))) : null,
    h('details', {}, h('summary', {}, `Full timeline (${log.length} events)`), h('ol', { class: 'vr-timeline' }, ...log.map(e => h('li', {}, h('span', { class: 'meta tiny' }, fmtWhen(e.at) + ' · ' + e.name + ' · '), eventText(e))))),
    h('div', { class: 'row vr-rec-actions' },
      h('button', { class: 'btn small', type: 'button', onclick: () => printRecord(m, st, people, files, consents, tally, open) }, 'Print or save as PDF'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: dlJson }, 'Download record (JSON)'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => verifyFile(files) }, 'Check a file against the record'),
      m.xpId ? h('button', { class: 'btn small ghost', type: 'button', onclick: attach }, 'Attach to the experiment') : null,
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { copyText(linkOf(m.id)); toast('Record link copied. People who can see the meeting can open it.'); } }, 'Copy link')));
}
function printRecord(m, st, people, files, consents, tally, open) {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rows = st.map(x => `<tr><td>${esc(x.stage)}</td><td>${esc(x.text)}</td><td>${esc(x.last ? STATUS[x.last.data.status]?.[0] : 'Not decided')}</td><td>${esc(x.last ? x.last.name + ', ' + fmtWhen(x.last.at) : '')}</td><td>${esc(x.last?.data.note || '')}</td></tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Validation record: ${esc(m.title)}</title><style>body{font:13px/1.45 Arial,Helvetica,sans-serif;color:#111;margin:28px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f2f2f2}code{font-size:11px;word-break:break-all}.m{color:#555}</style></head><body>
<h1>Validation record: ${esc(m.title)}</h1><div class="m">${esc(fmtWhen(m.startsAt))} · ${m.durationMin} min · host ${esc(m.hostName)} · ${esc(m.visibility)}${m.xpTitle ? ' · experiment: ' + esc(m.xpTitle) : ''}<br>${esc(linkOf(m.id))}</div>
${m.purpose ? `<p>${esc(m.purpose)}</p>` : ''}
<p><b>${tally.verified}</b> verified · <b>${tally.query}</b> queried · <b>${tally.failed}</b> failed · <b>${tally.na}</b> not applicable · <b>${open}</b> not decided</p>
<h2>Checks</h2><table><tr><th>Stage</th><th>Check</th><th>Decision</th><th>By, when</th><th>Note</th></tr>${rows}</table>
<h2>Attendance</h2><ul>${people.map(e => `<li>${esc(e.name)}, first joined ${esc(fmtWhen(e.at))}</li>`).join('') || '<li>Nobody joined</li>'}</ul>
<h2>Data files (SHA-256 fingerprints; files not uploaded)</h2><ul>${files.map(e => `<li>${esc(e.data.label || e.data.name)} (${esc(e.data.name)}, ${kb(e.data.size)}${e.data.rows != null ? ', ' + e.data.rows + ' lines' : ''}), by ${esc(e.name)}, ${esc(fmtWhen(e.at))}<br><code>${esc(e.data.sha256)}</code></li>`).join('') || '<li>None</li>'}</ul>
${consents.length ? `<h2>Recording and consent</h2><ul>${consents.map(e => `<li>${esc(fmtWhen(e.at))} · ${esc(e.name)}: ${esc(eventText(e))}</li>`).join('')}</ul>` : ''}
<p class="m">Made with Evidara. This record lists what the people present saw and decided in a video call. It is not peer review, an audit certificate or ethics approval. Printed ${esc(new Date().toLocaleString())}.</p>
</body></html>`;
  const w = window.open('', '_blank'); if (!w) { download(`evidara-validation-record-${m.id.slice(0, 6)}.html`, html, 'text/html'); return; }
  w.document.write(html); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch { /* the reader prints from the new tab */ } }, 400);
}
