// Admin portal: verify members by their Evidara ID and documents, review submissions, publish posts.
// How authority works on a free static site: members send request/submission packages (files) to the admin;
// the admin reviews them here and exports members.json / posts.json, which are published to the site's data/
// folder. Only someone who can update the site's repository can publish, so the passphrase below just keeps
// this screen private on the admin's own device. Verification documents never leave this browser.
import { h, store, toast, download, uid } from './util.js';
import { icon } from './icons.js';
import { DOMAINS, domainByCode, parseId, validOrcid } from './ids.js';
import { idb } from './idb.js';
import { verifyPost, renderPost } from './publish.js';
import { loadPosts, resetPosts } from './feed.js';
import { loadMembers } from './views.js';
import { profile } from './core.js';
import { online, user, api, requireSignedIn, signOut } from './backend.js';

const view = document.getElementById('view');
async function sha256(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join(''); }

// ---------- member side: verification request (used on the Profile page) ----------
export function verificationCard() {
  const pr = profile();
  const f = { name: pr.name || '', role: '', institution: '', orcid: '', council: '', regNo: '', consentPublic: true };
  const docs = [];
  const inp = (k, ph) => { const i = h('input', { type: 'text', placeholder: ph, value: f[k] }); i.addEventListener('input', () => (f[k] = i.value.trim())); return i; };
  const docList = h('div', { class: 'chips' });
  const fileIn = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', multiple: true, hidden: true, onchange: async () => {
    for (const file of fileIn.files) {
      if (file.size > 5 * 1048576) { toast(`${file.name} is over 5 MB`); continue; }
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
      docs.push({ name: file.name, type: file.type, dataUrl });
    }
    fileIn.value = ''; docList.replaceChildren(...docs.map((d, i) => h('button', { type: 'button', class: 'chip pick on', onclick: () => { docs.splice(i, 1); docList.children[i]?.remove(); } }, d.name + ' ×')));
  } });
  // Live face photo: taken with the camera now (no file upload), checked by an admin against the ID, then deleted.
  const face = { dataUrl: '', at: '' };
  let stream = null;
  const faceStage = h('div', { class: 'facestage' }, h('div', { class: 'meta' }, 'Camera is off'));
  const stopCam = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };
  const camBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
    if (stream) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 } }, audio: false });
      const v = h('video', { autoplay: true, playsinline: true, muted: true }); v.srcObject = stream;
      const snap = h('button', { class: 'btn small', type: 'button', onclick: () => {
        const c = document.createElement('canvas'); const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight || 1));
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        if (!c.width) { toast('Camera not ready yet'); return; }
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        face.dataUrl = c.toDataURL('image/jpeg', 0.85); face.at = new Date().toISOString(); stopCam();
        faceStage.replaceChildren(h('img', { src: face.dataUrl, alt: 'Your live face photo' }), h('div', { class: 'meta' }, 'Photo taken. It is only for this check.'));
        camBtn.textContent = 'Retake photo';
      } }, 'Take photo');
      faceStage.replaceChildren(h('div', { class: 'faceoval' }, v), h('div', { class: 'meta' }, 'Face the camera in good light, no mask or sunglasses, then take the photo.'), snap);
    } catch (e) { toast('Camera not available: ' + (e.message || 'permission denied')); }
  } }, 'Open camera');
  window.addEventListener('hashchange', stopCam, { once: true });
  const statusBox = h('div', { class: 'vstatus' });
  const drawStatus = async () => { if (!online() || !user()) return; try { const rs = (await api('/me/verification')).requests || []; statusBox.replaceChildren(...rs.slice(0, 3).map(r => h('div', { class: 'vrow' }, h('span', { class: `chip ${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn'}` }, r.status), h('span', { class: 'meta' }, `${new Date(r.created_at).toLocaleDateString()}${r.note ? ' · ' + r.note : ''}`)))); } catch { /* ignore */ } };
  drawStatus();
  const consent = h('input', { type: 'checkbox', checked: true });
  consent.addEventListener('change', () => (f.consentPublic = consent.checked));
  return h('div', { class: 'card' }, h('h3', {}, 'Get verified'),
    h('p', { class: 'meta' }, 'Verified members get a badge, appear in the People directory and can publish to Community. The admin checks your registration and documents.'),
    h('div', { class: 'grid2' },
      h('label', { class: 'f' }, 'Full name', inp('name', 'As on your registration')), h('label', { class: 'f' }, 'Professional role', inp('role', 'e.g. Consultant cardiologist, Staff nurse, PhD scholar')),
      h('label', { class: 'f' }, 'Institution', inp('institution', 'Hospital / university, city')), h('label', { class: 'f' }, 'ORCID iD (optional)', inp('orcid', '0000-0000-0000-0000')),
      h('label', { class: 'f' }, 'Registration council', inp('council', 'e.g. NMC, State Medical Council, INC, PCI')), h('label', { class: 'f' }, 'Registration number', inp('regNo', 'Only the admin sees this'))),
    h('div', { class: 'row', style: 'margin:10px 0' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => fileIn.click() }, '+ Proof documents (image/PDF, ≤5 MB)'), fileIn, docList),
    online() ? h('div', { class: 'facecheck' }, h('b', {}, 'Face check'), h('p', { class: 'meta' }, 'Take a live photo of your face. An Evidara admin compares it by eye with the photo on your ID, then deletes it. No software face matching is used.'), faceStage, h('div', { class: 'row' }, camBtn)) : null,
    h('label', { class: 'row', style: 'gap:8px' }, consent, 'List my name, ID, role, institution and ORCID publicly once verified'),
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (online()) {
        if (!requireSignedIn('request verification')) return;
        if (!f.name || !f.role || !f.council || !f.regNo) { toast('Name, role, council and registration number are required'); return; }
        if (f.orcid && !validOrcid(f.orcid)) { toast('That ORCID iD fails its check digit'); return; }
        if (!docs.length) { toast('Add at least one proof document'); return; }
        if (!face.dataUrl) { toast('Take the live face photo first'); return; }
        try { await api('/me/verification', { method: 'POST', body: { ...f, docs, selfie: face.dataUrl, selfieAt: face.at } }); toast('Request sent. The admin will review it.'); drawStatus(); } catch (e) { toast(e.message); }
        return;
      }
      const me = profile();
      if (!me.id) { toast('Save your profile first to get an Evidara ID'); return; }
      if (!f.name || !f.role || !f.council || !f.regNo) { toast('Name, role, council and registration number are required'); return; }
      if (f.orcid && !validOrcid(f.orcid)) { toast('That ORCID iD fails its check digit'); return; }
      if (!docs.length) { toast('Add at least one proof document'); return; }
      download(`evidara-verification-${me.id}.json`, JSON.stringify({ kind: 'evidara-member-request', version: 1, createdAt: new Date().toISOString(), id: me.id, domain: me.id.slice(0, 4), ...f, docs }), 'application/json');
      toast('Request downloaded. Send it privately to the Evidara admin.');
    } }, 'Create verification request')),
    statusBox,
    h('p', { class: 'note' }, online() ? 'Documents are stored privately and only the admin can open them. They are never published.' : 'Your documents go only into the file you send to the admin. They are never published.'));
}

// ---------- admin portal ----------
export async function admin() {
  if (online()) return adminOnline();
  const hash = store.get('adminHash', null);
  let unlocked = false; try { unlocked = sessionStorage.getItem('evd:adminOk') === hash && !!hash; } catch {}
  if (!unlocked) {
    const pw = h('input', { type: 'password', placeholder: hash ? 'Admin passphrase' : 'Choose an admin passphrase (12+ characters)', 'aria-label': 'Passphrase', autocomplete: 'current-password' });
    const go = async () => {
      if (!hash) { if (pw.value.length < 12) { toast('Use at least 12 characters'); return; } const hh = await sha256(pw.value); store.set('adminHash', hh); try { sessionStorage.setItem('evd:adminOk', hh); } catch {} admin(); return; }
      const hh = await sha256(pw.value);
      if (hh === hash) { try { sessionStorage.setItem('evd:adminOk', hh); } catch {} admin(); } else toast('Wrong passphrase');
    };
    pw.addEventListener('keydown', e => e.key === 'Enter' && go());
    view.replaceChildren(h('section', { class: 'section narrow' }, h('h2', {}, 'Admin portal'),
      h('p', { class: 'sub' }, hash ? 'Enter your passphrase.' : 'First use on this device: set a passphrase. It is stored only as a hash on this device.'),
      h('div', { class: 'card' }, h('div', { class: 'row' }, pw, h('button', { class: 'btn', type: 'button', onclick: go }, hash ? 'Unlock' : 'Set passphrase')),
        h('p', { class: 'note' }, 'This screen is a local review tool. Publishing to everyone happens when the exported files are added to the site\'s data folder, which needs repository access.'))));
    return;
  }
  let tab = store.get('adminTab', 'members');
  const queue = (await idb.get('adm:queue')) || [];
  const live = { members: (await idb.get('adm:members')) || await loadMembers(), posts: (await idb.get('adm:posts')) || await loadPosts() };
  const saveAll = async () => { await idb.set('adm:queue', queue); await idb.set('adm:members', live.members); await idb.set('adm:posts', live.posts); resetPosts(); };
  const body = h('div', {});
  const tabs = h('div', { class: 'seg wide' });
  const drawTabs = () => tabs.replaceChildren(...[['members', `Member requests (${queue.filter(q => q.kind === 'evidara-member-request').length})`], ['subs', `Submissions (${queue.filter(q => q.kind === 'evidara-submission').length})`],
    ['live', `Published (${live.members.length} members · ${live.posts.length} posts)`], ['export', 'Export to site']].map(([k, l]) => h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: () => { tab = k; store.set('adminTab', k); drawTabs(); draw(); } }, l)));
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', multiple: true, hidden: true, onchange: async () => {
    let n = 0;
    for (const f of fileIn.files) {
      try {
        const pkg = JSON.parse(await f.text());
        if (!['evidara-member-request', 'evidara-submission'].includes(pkg.kind)) throw new Error('not an Evidara package');
        pkg._qid = uid(); pkg._file = f.name; pkg._at = new Date().toISOString(); queue.push(pkg); n++;
      } catch (e) { toast(`${f.name}: ${e.message}`); }
    }
    fileIn.value = ''; await saveAll(); toast(`Imported ${n} package${n === 1 ? '' : 's'}`); drawTabs(); draw();
  } });

  function memberReview(q) {
    const idc = parseId(q.id);
    const checks = [
      ['Evidara ID', idc.ok ? `${q.id} · ${idc.domain}` : `Invalid: ${idc.reason}`, idc.ok ? 'ok' : 'bad'],
      ['ORCID', q.orcid ? (validOrcid(q.orcid) ? `${q.orcid} (check digit valid)` : `${q.orcid} fails check digit`) : 'Not given', q.orcid ? (validOrcid(q.orcid) ? 'ok' : 'bad') : 'warn'],
      ['Registration', `${q.council || '?'} · ${q.regNo || '?'}`, q.council && q.regNo ? 'warn' : 'bad'],
      ['Documents', `${(q.docs || []).length} attached`, (q.docs || []).length ? 'warn' : 'bad'],
      ['Public listing', q.consentPublic ? 'Consented' : 'Not consented (verify but do not list)', 'ok'],
    ];
    const note = h('input', { type: 'text', placeholder: 'Note for rejection (optional)' });
    return h('div', { class: 'card' },
      h('div', { class: 'rhead' }, h('h3', {}, q.name || 'Unnamed'), h('span', { class: 'idbadge' }, q.id)),
      h('div', { class: 'meta' }, `${q.role || ''} · ${q.institution || ''} · received ${new Date(q._at).toLocaleString()}`),
      ...checks.map(([l, d, s]) => h('div', { class: 'vrow' }, h('span', { class: `chip ${s}` }, l), h('div', { class: 'meta' }, d))),
      h('p', { class: 'note' }, 'Check the registration number yourself on the council\'s official register before approving. "warn" items need your manual check.'),
      h('div', { class: 'docgrid' }, ...(q.docs || []).map(d => /^data:image\//.test(d.dataUrl) ? h('a', { href: d.dataUrl, target: '_blank', rel: 'noopener noreferrer' }, h('img', { src: d.dataUrl, alt: d.name }))
        : h('a', { class: 'btn small ghost', href: d.dataUrl, download: d.name }, `Open ${d.name}`))),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn', type: 'button', disabled: !idc.ok, onclick: async () => {
          if (q.consentPublic) {
            live.members = live.members.filter(m => m.id !== q.id);
            live.members.push({ id: q.id, name: q.name, role: q.role, institution: q.institution, orcid: q.orcid && validOrcid(q.orcid) ? q.orcid : '', verifiedAt: new Date().toISOString() });
          }
          queue.splice(queue.indexOf(q), 1); await saveAll(); toast(q.consentPublic ? 'Verified and listed' : 'Verified (not listed)'); drawTabs(); draw();
        } }, 'Approve'),
        note, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { queue.splice(queue.indexOf(q), 1); await saveAll(); toast(`Rejected${note.value ? ': ' + note.value : ''}. Tell the member directly.`); drawTabs(); draw(); } }, 'Reject')));
  }

  function subReview(q) {
    const p = q.post; const v = verifyPost(p);
    const prev = h('div', { class: 'admin-preview', hidden: true });
    return h('div', { class: 'card' },
      h('div', { class: 'rhead' }, h('h3', {}, p.title || 'Untitled'), h('span', { class: `chip ${v.blockers ? 'bad' : v.warnings ? 'warn' : 'ok'}` }, `${v.completeness}% · ${v.blockers} blockers · ${v.warnings} warnings`)),
      h('div', { class: 'meta' }, `${p.track === 'evidara' ? 'Publish with Evidara · ' : ''}${p.type} · ${(p.authors || []).map(a => a.name + (a.memberId ? ` (${a.memberId})` : '')).join(', ')} · received ${new Date(q._at).toLocaleString()}`),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn ghost', type: 'button', onclick: async () => { prev.hidden = !prev.hidden; if (!prev.hidden) await renderPost(prev, p, { draft: true }); } }, 'Preview full post'),
        h('button', { class: 'btn', type: 'button', disabled: v.blockers > 0, title: v.blockers ? 'Has blockers' : '', onclick: async () => {
          live.posts = live.posts.filter(x => x.id !== p.id);
          const yr = new Date().getFullYear();
          const seq = live.posts.filter(x => x.articleId?.startsWith(`EVD-${yr}-`)).length + 1;
          const articleId = p.track === 'evidara' ? `EVD-${yr}-${String(seq).padStart(5, '0')}` : undefined;
          live.posts.unshift({ ...p, articleId, status: 'published', publishedAt: new Date().toISOString(), verifiedBy: 'Evidara admin', report: { completeness: v.completeness, warnings: v.warnings } });
          queue.splice(queue.indexOf(q), 1); await saveAll(); toast('Approved. Export to site to make it public.'); drawTabs(); draw();
        } }, 'Approve & publish'),
        h('button', { class: 'btn ghost', type: 'button', onclick: async () => { queue.splice(queue.indexOf(q), 1); await saveAll(); toast('Rejected. Tell the author directly.'); drawTabs(); draw(); } }, 'Reject')),
      prev);
  }

  function draw() {
    if (tab === 'members') {
      const items = queue.filter(q => q.kind === 'evidara-member-request');
      body.replaceChildren(...(items.length ? items.map(memberReview) : [h('div', { class: 'empty' }, 'No member requests. Import the files members send you.')]));
    } else if (tab === 'subs') {
      const items = queue.filter(q => q.kind === 'evidara-submission');
      body.replaceChildren(...(items.length ? items.map(subReview) : [h('div', { class: 'empty' }, 'No submissions. Import submission packages, or write your own post in Publish and import its package.')]));
    } else if (tab === 'live') {
      body.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Verified members'), ...(live.members.length ? live.members.map(m => h('div', { class: 'vrow' },
        h('div', { class: 'row' }, h('span', { class: 'idbadge sm' }, m.id), h('b', {}, m.name), h('span', { class: 'meta' }, `${m.role || ''} · ${m.institution || ''}`),
          h('button', { class: 'linkbtn', type: 'button', onclick: async () => { live.members = live.members.filter(x => x !== m); await saveAll(); drawTabs(); draw(); } }, 'Remove')))) : [h('div', { class: 'meta' }, 'None yet.')])),
        h('div', { class: 'card' }, h('h3', {}, 'Published posts'), ...(live.posts.length ? live.posts.map(p => h('div', { class: 'vrow' },
          h('div', { class: 'row' }, h('b', {}, p.title), h('span', { class: 'meta' }, `${p.type} · ${p.publishedAt ? new Date(p.publishedAt).toLocaleDateString() : ''}`),
            h('button', { class: 'linkbtn', type: 'button', onclick: async () => { live.posts = live.posts.filter(x => x !== p); await saveAll(); drawTabs(); draw(); } }, 'Unpublish')))) : [h('div', { class: 'meta' }, 'None yet.')])));
    } else {
      body.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Publish changes to the live site'),
        h('p', {}, `Download both files and put them in the site's data/ folder (replacing the old ones), then update the repository. Everyone then sees ${live.members.length} verified member(s) and ${live.posts.length} post(s).`),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', onclick: () => download('members.json', JSON.stringify(live.members, null, 1), 'application/json') }, 'Download members.json'),
          h('button', { class: 'btn', type: 'button', onclick: () => download('posts.json', JSON.stringify(live.posts.map(({ localPreview, ...x }) => x)), 'application/json') }, 'Download posts.json')),
        h('p', { class: 'note' }, 'members.json holds only public fields (ID, name, role, institution, ORCID). Registration numbers and documents are never exported.')));
    }
  }
  view.replaceChildren(h('section', { class: 'section wide' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Admin portal'), h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'button', onclick: () => fileIn.click() }, '+ Import packages'), fileIn,
      h('a', { class: 'btn ghost', href: '#publish' }, 'Write a post'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { try { sessionStorage.removeItem('evd:adminOk'); } catch {} location.hash = '#feed'; } }, 'Lock'))),
    h('p', { class: 'sub' }, 'Verify people by their Evidara ID, registration and documents. Review and publish posts. Then export to the site.'),
    tabs, body));
  drawTabs(); draw();
}

// ---------- online admin portal (server roles; no passphrase) ----------
const PERM_LABEL = { verify: 'Verify members (documents + face check)', submissions: 'Review submissions', members: 'See members & history', moderate: 'Moderate: restrict, remove, delete, message', reports: 'Reports & help desk', ev: 'Give EV stars', credits: 'See learning credits', admins: 'Manage admins' };
const PRESETS = [['Verifier', ['verify']], ['Editor', ['submissions', 'ev']], ['Moderator', ['moderate', 'reports']], ['Community manager', ['members', 'moderate', 'reports', 'ev']], ['Full admin', ['verify', 'submissions', 'members', 'moderate', 'reports', 'ev', 'credits']]];
const FEAT_LABEL = { post: 'Posting', comment: 'Commenting', message: 'Messaging', connect: 'Chat requests', profile: 'Profile edits', video: 'Video sharing' };
const initials = s => String(s || '?').split(/[\s@]+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();

async function adminOnline() {
  const u = user();
  if (!u) { view.replaceChildren(h('section', { class: 'section narrow' }, h('h2', {}, 'Admin portal'), h('div', { class: 'card' }, h('p', {}, 'Sign in with an admin account.'), h('button', { class: 'btn', type: 'button', onclick: () => import('./backend.js').then(b => b.openSignIn()) }, 'Sign in')))); return; }
  if (!u.admin) { view.replaceChildren(h('section', { class: 'section narrow' }, h('h2', {}, 'Admin portal'), h('div', { class: 'empty' }, 'This account is not an admin.'))); return; }
  const { sheet, openPost } = await import('./profiledash.js');
  const P = new Set(u.perms || []); const has = (...ps) => ps.some(x => P.has(x));
  const TABS = [['insights', 'Focus & insights', ['admins']], ['analytics', 'Analytics', ['admins']], ['site', 'Site control', ['admins']], ['aiq', 'AI quality', ['admins']], ['verif', 'Verifications', ['verify']], ['posts', 'Submissions', ['submissions']], ['members', 'Members', ['members', 'moderate']], ['mposts', 'Member posts', ['moderate', 'ev']], ['covers', 'Cover images', ['moderate']],
    ['help', 'Reports & help desk', ['reports']], ['live', 'Published', ['ev']], ['admins', 'Admins & roles', ['admins']], ['sreviews', 'Study reviews', ['moderate']], ['log', 'Action log', ['moderate', 'admins']]].filter(t => has(...t[2]));
  let tab = store.get('adminTab2', TABS[0]?.[0]); if (!TABS.some(t => t[0] === tab)) tab = TABS[0]?.[0];
  const body = h('div', {}); const tabs = h('div', { class: 'seg wide' }); const stats = h('div', { class: 'grid statgrid' });
  let q = { verifications: [], posts: [] }, st = {};
  const load = async () => {
    try {
      q = await api('/admin/queue');
      st = await api('/admin/stats');
      stats.replaceChildren(...[['Members', st.users], ['Verified', st.verified], ['Published', st.published], ['Pending verifications', st.pendingVerifications], ['Pending posts', st.pendingPosts], ['Open reports', (st.openReports || 0) + (st.openTickets || 0)], ['Restricted', st.restricted], ['Messages', st.messages]]
        .map(([l, n]) => h('div', { class: 'rcard stat' }, h('div', { class: 'meta' }, l), h('div', { class: 'bignum' }, String(n ?? 0)))));
    } catch (e) { toast(e.message); }
    drawTabs(); draw();
  };
  const count = k => k === 'verif' ? ` (${q.verifications.length})` : k === 'posts' ? ` (${q.posts.length})` : k === 'help' ? ` (${(st.openReports || 0) + (st.openTickets || 0)})` : '';
  const drawTabs = () => tabs.replaceChildren(...TABS.map(([k, l]) => h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: () => { tab = k; store.set('adminTab2', k); drawTabs(); draw(); } }, l + count(k))));
  // Opened as a blob URL on this site's origin, so anything but an image or PDF is retyped to download, never render.
  const fileBlob = async key => { const x = await (await api('/admin/file?key=' + encodeURIComponent(key))).blob(); return /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/i.test(x.type) ? x : new Blob([x], { type: 'application/octet-stream' }); };
  const docLink = d => h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { try { window.open(URL.createObjectURL(await fileBlob(d.key)), '_blank', 'noopener'); } catch (e) { toast(e.message); } } }, `Open ${d.name}`);
  const act = async (path, action, note, extra = {}) => { try { const r = await api(path, { method: 'POST', body: { action, note, ...extra } }); toast(action === 'approve' ? (r.articleId ? `Published as ${r.articleId}` : 'Approved') : 'Rejected'); await load(); } catch (e) { toast(e.message); } };

  // ----- moderation dialogs -----
  function restrictDialog(targets, done) {
    const all = h('input', { type: 'radio', name: 'rs', checked: true }), some = h('input', { type: 'radio', name: 'rs' });
    const feats = Object.entries(FEAT_LABEL).map(([k, l]) => { const c = h('input', { type: 'checkbox', value: k }); return [c, h('label', { class: 'chip pick' }, c, ' ' + l)]; });
    const days = h('select', {}, ...[['1', '1 day'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['0', 'Until lifted']].map(([v, l]) => h('option', { value: v }, l)));
    const reason = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'Reason the member will see' });
    const close = sheet(`Restrict ${targets.length} member${targets.length > 1 ? 's' : ''}`,
      h('p', { class: 'meta' }, targets.map(t => t.label).join(', ')),
      h('label', { class: 'row agree' }, all, 'Everything (suspend: they can only read and appeal)'),
      h('label', { class: 'row agree' }, some, 'Only selected features'), h('div', { class: 'chips' }, ...feats.map(f => f[1])),
      h('label', { class: 'f' }, 'For how long', days), h('label', { class: 'f' }, 'Reason', reason),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        const scope = all.checked ? ['all'] : feats.filter(f => f[0].checked).map(f => f[0].value);
        if (!scope.length) { toast('Choose at least one feature'); return; }
        try { const r = await api('/admin/restrict', { method: 'POST', body: { users: targets.map(t => t.id), scope, reason: reason.value.trim(), days: Number(days.value) } });
          const bad = r.results.filter(x => x.error); toast(bad.length ? `${r.results.length - bad.length} restricted; ${bad.map(b => b.error).join('; ')}` : `Restricted ${r.results.length}. They have been told why.`); close(); done(); } catch (e) { toast(e.message); }
      } }, 'Restrict and notify')));
    feats.forEach(f => f[0].addEventListener('change', () => { if (f[0].checked) some.checked = true; }));
  }
  function deleteDialog(t, done) {
    const reason = h('textarea', { rows: 3, maxlength: 1000, 'aria-label': 'Reason', placeholder: 'Why the account is being deleted (they see this when they try to sign in)' });
    const block = h('input', { type: 'checkbox' }); const confirmIn = h('input', { type: 'text', 'aria-label': 'Type DELETE to confirm', placeholder: 'Type DELETE to confirm' });
    const close = sheet('Delete account', h('p', {}, h('b', {}, t.label)), h('p', { class: 'note bad' }, 'This removes the profile, posts, comments, messages, reviews, notes, library, credits, verification and their uploaded files for good. It cannot be undone. Grey literature they already published keeps its Evidara ID and stays public, with their name removed.'),
      h('label', { class: 'f' }, 'Reason', reason), h('label', { class: 'row agree' }, block, 'Block this email from creating a new account'), confirmIn,
      h('div', { class: 'row' }, h('button', { class: 'btn danger', type: 'button', onclick: async () => {
        if (confirmIn.value.trim() !== 'DELETE') { toast('Type DELETE to confirm'); return; }
        try { const r = await api('/admin/delete-account', { method: 'POST', body: { user: t.id, reason: reason.value.trim(), block: block.checked } }); toast(`Account deleted${r.deattributed ? ` · ${r.deattributed} published paper${r.deattributed === 1 ? '' : 's'} kept without their name` : ''}${r.filesRemoved ? ` · ${r.filesRemoved} files removed` : ''}. The reason is shown to them at sign-in.`); close(); done(); } catch (e) { toast(e.message); }
      } }, 'Delete account')));
  }
  function messageDialog(targets, done) {
    const text = h('textarea', { rows: 4, maxlength: 1500, placeholder: 'Message from Evidara' });
    const everyone = targets === 'all';
    const close = sheet(everyone ? 'Message everyone' : `Message ${targets.length} member${targets.length > 1 ? 's' : ''}`, everyone ? h('p', { class: 'note' }, 'Every member sees this the next time they open Evidara.') : h('p', { class: 'meta' }, targets.map(t => t.label).join(', ')), text,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        try { const r = await api('/admin/notify', { method: 'POST', body: everyone ? { all: true, text: text.value.trim() } : { users: targets.map(t => t.id), text: text.value.trim() } }); toast(`Sent to ${r.sent}`); close(); done?.(); } catch (e) { toast(e.message); }
      } }, 'Send')));
  }

  async function coversPanel(box) {
    const { uploadMedia } = await import('./backend.js');
    const { getArticle } = await import('./api.js');
    const { designCover, refreshAdminCovers } = await import('./imagegen.js');
    const keyIn = h('input', { type: 'text', placeholder: 'Paper key: a PMCID (PMC1234567), MED:PMID, or a DOI', style: 'min-width:320px' });
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
    const preview = h('div', { class: 'coverprev' }); const status = h('div', { class: 'meta' });
    let pendingSrc = null;
    const setPreview = src => { pendingSrc = src; preview.replaceChildren(src ? h('img', { src, alt: 'Cover preview', style: 'max-width:360px;width:100%;border-radius:12px;border:1px solid var(--line)' }) : h('span', { class: 'meta' }, 'No image yet — upload one or generate an Evidara cover.')); };
    const listBox = h('div', { class: 'simlist' });
    const list = async () => { try { const r = await api('/covers'); const es = Object.entries(r.covers || {});
      listBox.replaceChildren(...(es.length ? es.map(([k, src]) => h('div', { class: 'simrow', style: 'display:flex;align-items:center;gap:10px' },
        h('img', { src, alt: '', style: 'width:84px;height:48px;object-fit:cover;border-radius:8px' }), h('b', { style: 'flex:1;min-width:0;overflow-wrap:anywhere' }, k),
        h('button', { class: 'linkbtn danger', type: 'button', onclick: async () => { try { await api('/cover', { method: 'POST', body: { key: k, src: '' } }); await refreshAdminCovers(); list(); toast('Cover removed'); } catch (e) { toast(e.message); } } }, 'Remove'))) : [h('div', { class: 'meta' }, 'No custom covers yet.')])); }
      catch (e) { listBox.replaceChildren(h('div', { class: 'meta' }, 'Could not load covers: ' + e.message)); } };
    file.addEventListener('change', async () => { const f = file.files[0]; if (!f) return; if (f.size > 5 * 1048576) { toast('Keep covers under 5 MB'); file.value = ''; return; }
      status.textContent = 'Uploading…'; try { const r = await uploadMedia(f); setPreview(r.src); status.textContent = 'Uploaded. Click “Save cover” to apply it.'; } catch (e) { toast(e.message); status.textContent = ''; } file.value = ''; });
    const gen = async () => { const key = keyIn.value.trim(); if (!key) { toast('Enter a paper key first'); return; }
      status.replaceChildren(h('span', { class: 'spinner' }), ' Fetching the paper and drawing an Evidara cover…');
      try { const a = await getArticle(key); if (!a) { status.textContent = 'That paper was not found in Europe PMC — upload your own image instead.'; return; }
        const cv = designCover(a, { w: 1200, h: 675, withText: true }); const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88));
        const r = await uploadMedia(new File([blob], `cover-${key.replace(/[^\w.-]/g, '_')}.jpg`, { type: 'image/jpeg' })); setPreview(r.src); status.textContent = 'Evidara cover ready. Click “Save cover” to apply it.'; }
      catch (e) { status.textContent = ''; toast(e.message); } };
    const save = async () => { const key = keyIn.value.trim(); if (!key) { toast('Enter a paper key'); return; } if (!pendingSrc) { toast('Upload or generate an image first'); return; }
      try { await api('/cover', { method: 'POST', body: { key, src: pendingSrc } }); await refreshAdminCovers(); toast('Cover set for ' + key); keyIn.value = ''; setPreview(null); status.textContent = ''; list(); } catch (e) { toast(e.message); } };
    setPreview(null); list();
    box.append(h('div', { class: 'card' }, h('h3', {}, 'Custom cover for a paper'),
      h('p', { class: 'meta' }, 'Set the image shown for one paper in the feed, its reels and its header — for everyone. Paste the paper key, then upload your own image or generate an Evidara cover from the paper. Keep it under ~5 MB, images only, nothing identifiable.'),
      h('div', { class: 'row' }, keyIn),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' }, h('button', { class: 'btn small', type: 'button', onclick: () => file.click() }, 'Upload an image'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: gen }, 'Generate Evidara cover'), h('button', { class: 'btn small', type: 'button', onclick: save }, 'Save cover')),
      file, status, preview),
      h('div', { class: 'card' }, h('h3', {}, 'Current custom covers'), listBox));
  }

  async function draw() {
    if (!tab) { body.replaceChildren(h('div', { class: 'empty' }, 'No permissions on this admin account yet.')); return; }
    if (tab === 'insights') { (await import('./adminsite.js')).insightsPanel(body, { goTab: k => { if (!TABS.some(t => t[0] === k)) return; tab = k; store.set('adminTab2', k); drawTabs(); draw(); } }); return; }
    if (tab === 'site') { (await import('./adminsite.js')).siteControlPanel(body); return; }
    if (tab === 'aiq') { (await import('./adminaiq.js')).aiqPanel(body); return; }
    if (tab === 'analytics') { (await import('./analytics.js')).analyticsPanel(body); return; }
    if (tab === 'verif') {
      body.replaceChildren(...(q.verifications.length ? q.verifications.map(v => {
        const note = h('input', { type: 'text', placeholder: 'Reason (shown to the member if rejected)' });
        const d = v.data; const idc = parseId(d.memberId);
        const selfie = v.docs.find(x => x.selfie), idDocs = v.docs.filter(x => !x.selfie);
        const compare = h('div', { class: 'facecompare' });
        const faceOk = h('input', { type: 'checkbox' });
        (async () => {
          const tiles = [];
          if (selfie) { try { tiles.push(h('figure', {}, h('img', { src: URL.createObjectURL(await fileBlob(selfie.key)), alt: 'Live face photo' }), h('figcaption', {}, `Live photo${selfie.takenAt ? ' · ' + new Date(selfie.takenAt).toLocaleString() : ''}`))); } catch { tiles.push(h('div', { class: 'meta' }, 'Live photo could not be loaded')); } }
          else tiles.push(h('div', { class: 'meta' }, 'No live photo (request sent before the face check existed)'));
          for (const x of idDocs) { try { const b = await fileBlob(x.key); tiles.push(b.type.startsWith('image/') ? h('figure', {}, h('img', { src: URL.createObjectURL(b), alt: x.name }), h('figcaption', {}, x.name)) : h('figure', {}, h('div', { class: 'meta' }, `${x.name} (PDF: open it to compare)`))); } catch { /* skip */ } }
          compare.replaceChildren(...tiles);
        })();
        return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, d.name), h('span', { class: 'idbadge' }, d.memberId)),
          h('div', { class: 'meta' }, `${v.email} · ${d.role} · ${d.institution || ''} · ${new Date(v.created_at).toLocaleString()}`),
          ...[['Evidara ID', idc.ok ? `${d.memberId} · ${idc.domain}` : 'Invalid', idc.ok ? 'ok' : 'bad'], ['ORCID', d.orcid ? (validOrcid(d.orcid) ? `${d.orcid} (check digit valid)` : 'fails check digit') : 'Not given', d.orcid ? (validOrcid(d.orcid) ? 'ok' : 'bad') : 'warn'],
            ['Registration', `${d.council} · ${d.regNo}`, 'warn'], ['Documents', `${idDocs.length} attached`, 'warn'], ['Face check', selfie ? 'Live photo attached: compare below' : 'Missing', selfie ? 'warn' : 'bad'], ['Public listing', d.consentPublic ? 'Consented' : 'Not consented', 'ok']]
            .map(([l, t, s]) => h('div', { class: 'vrow' }, h('span', { class: `chip ${s}` }, l), h('div', { class: 'meta' }, t))),
          compare,
          h('p', { class: 'note' }, 'Check the registration number on the council\'s official register, and that the live photo shows the same person as the ID. The live photo is deleted when you decide.'),
          h('div', { class: 'row' }, ...idDocs.map(docLink)),
          h('label', { class: 'row agree' }, faceOk, 'The live photo matches the photo on the ID'),
          h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn', type: 'button', onclick: () => { if (selfie && !faceOk.checked) { toast('Confirm the face matches, or reject'); return; } act('/admin/verifications/' + v.id, 'approve', '', { face: 'matched' }); } }, 'Approve'), note,
            h('button', { class: 'btn ghost', type: 'button', onclick: () => act('/admin/verifications/' + v.id, 'reject', note.value, { face: faceOk.checked ? 'matched' : 'not matched' }) }, 'Reject')));
      }) : [h('div', { class: 'empty' }, 'No pending verification requests.')]));
    } else if (tab === 'posts') {
      const delId = h('input', { type: 'text', placeholder: 'Post ID or article ID, e.g. EVD-GL-2026-00001' });
      const delCard = h('div', { class: 'card' }, h('h3', {}, 'Remove a published item'),
        h('p', { class: 'meta' }, 'Permanently delete any submission or published item — grey literature, Evidara or community — by its post ID or article ID (the ID shown on the study itself). This also removes the hosted document, extracted figures and any attached reviews. It cannot be undone.'),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' }, delId,
          h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => {
            const id = delId.value.trim(); if (!id) { toast('Enter a post ID or article ID'); return; }
            if (!confirm(`Permanently delete the item with ID "${id}"?\n\nThis removes the published article, its document, figures and reviews. It cannot be undone.`)) return;
            try { const r = await api('/admin/posts/' + encodeURIComponent(id), { method: 'DELETE' }); toast(`Deleted ${r.deleted?.articleId || r.deleted?.id || id}${r.deleted?.title ? ' — ' + r.deleted.title : ''}`); delId.value = ''; } catch (e) { toast(e.message); }
          } }, 'Delete item')));
      body.replaceChildren(delCard, ...(q.posts.length ? q.posts.map(pq => {
        const p = pq.data; const isXp = pq.track === 'experiment'; const v = isXp ? { completeness: p.experiment?.index ?? 0, blockers: 0, warnings: 0 } : verifyPost(p); const prev = h('div', { class: 'admin-preview', hidden: true });
        const note = h('input', { type: 'text', placeholder: 'Reason / requested changes' });
        const gl = pq.track === 'greylit'; const score = p.greylitScore || pq.report?.score;
        return h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, p.title), h('span', { class: `chip ${v.blockers ? 'bad' : v.warnings ? 'warn' : 'ok'}` }, `${v.completeness}% · ${v.blockers} blockers · ${v.warnings} warnings`)),
          h('div', { class: 'meta' }, `${gl ? 'Grey literature · ' : isXp ? 'Experiment Lab · ' : pq.track === 'evidara' ? 'Publish with Evidara · ' : ''}${p.type} · ${pq.email} · ${new Date(pq.created_at).toLocaleString()}`),
          gl && score ? h('div', { class: 'meta' }, h('span', { class: `chip ${score.tone || ''}` }, `Reporting ${score.pct}%`), ' ', score.band, score.type ? ` · ${score.type}` : '') : null,
          h('div', { class: 'row', style: 'margin-top:10px;flex-wrap:wrap' },
            gl && p.doc?.url ? h('a', { class: 'btn ghost', href: p.doc.url, target: '_blank', rel: 'noopener noreferrer' }, 'View PDF') : null,
            h('button', { class: 'btn ghost', type: 'button', onclick: async () => { prev.hidden = !prev.hidden; if (!prev.hidden) { if (isXp) { const X = await import('./experiment.js'); prev.replaceChildren(X.renderXp(p.experiment || {}, { post: p })); } else await renderPost(prev, p, { draft: true }); } } }, 'Preview'),
            h('button', { class: 'btn', type: 'button', disabled: v.blockers > 0, onclick: () => act('/admin/posts/' + pq.id, 'approve') }, 'Approve & publish'), note,
            h('button', { class: 'btn ghost', type: 'button', onclick: () => act('/admin/posts/' + pq.id, 'reject', note.value) }, 'Reject')), prev);
      }) : [h('div', { class: 'empty' }, 'No submissions waiting.')]));
    } else if (tab === 'members') {
      const ms = (await api('/admin/members')).members || [];
      const hist = h('div', {}); const sel = new Set();
      const search = h('input', { type: 'search', placeholder: 'Search name, email, Evidara ID, institution', 'aria-label': 'Search members' });
      const filt = h('select', { 'aria-label': 'Filter' }, ...[['all', 'All'], ['verified', 'Verified'], ['unverified', 'Not verified'], ['restricted', 'Restricted'], ['admins', 'Admins']].map(([v, l]) => h('option', { value: v }, l)));
      const list = h('div', { class: 'mtable' }); const bar = h('div', { class: 'bulkbar' });
      const label = m => `${m.name || m.uname || m.email}${m.member_id ? ' (' + m.member_id + ')' : ''}`;
      const reload = () => draw();
      const drawBar = () => {
        const picked = ms.filter(m => sel.has(m.id)).map(m => ({ id: m.id, label: label(m) }));
        bar.replaceChildren(h('span', { class: 'meta' }, picked.length ? `${picked.length} selected` : 'Select members to act on several at once'),
          P.has('moderate') && picked.length ? h('button', { class: 'btn small', type: 'button', onclick: () => restrictDialog(picked, reload) }, 'Restrict selected') : null,
          has('moderate', 'members') && picked.length ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => messageDialog(picked) }, 'Message selected') : null,
          has('moderate', 'members') ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => messageDialog('all') }, 'Message everyone') : null);
      };
      const drawList = () => {
        const qv = search.value.trim().toLowerCase(), f = filt.value;
        const rows = ms.filter(m => (!qv || [m.name, m.uname, m.email, m.member_id, m.institution].some(x => String(x || '').toLowerCase().includes(qv)))
          && (f === 'all' || (f === 'verified' && m.verified) || (f === 'unverified' && !m.verified) || (f === 'restricted' && m.restriction) || (f === 'admins' && m.perms?.length)));
        list.replaceChildren(...rows.map(m => {
          const cb = h('input', { type: 'checkbox', checked: sel.has(m.id), disabled: m.owner || m.id === u.id, 'aria-label': 'Select ' + label(m) });
          cb.addEventListener('change', () => { cb.checked ? sel.add(m.id) : sel.delete(m.id); drawBar(); });
          const t = { id: m.id, label: label(m) };
          return h('div', { class: 'mrow modrow' }, cb, h('span', { class: 'av' }, initials(m.name || m.uname || m.email)),
            h('span', {}, m.member_id ? h('a', { href: `#u/${encodeURIComponent(m.member_id)}` }, h('b', {}, m.name || m.uname || m.email)) : h('b', {}, m.name || m.uname || m.email), h('div', { class: 'meta' }, `${m.email} · ${m.member_id || 'no ID yet'} · ${m.role_title || ''}`),
              m.restriction ? h('div', { class: 'meta bad' }, `Restricted: ${m.restriction.scope.includes('all') ? 'everything' : m.restriction.scope.map(x => FEAT_LABEL[x] || x).join(', ')}${m.restriction.until ? ' until ' + new Date(m.restriction.until).toLocaleDateString() : ''} · ${m.restriction.reason}`) : null),
            h('span', { class: 'chips' }, m.owner ? h('span', { class: 'chip ok' }, 'Owner') : m.perms?.length ? h('span', { class: 'chip ok', title: m.perms.join(', ') }, 'Admin') : null, m.verified ? h('span', { class: 'chip ok' }, 'Verified') : h('span', { class: 'chip warn' }, 'Not verified'),
              m.restriction ? h('span', { class: 'chip bad' }, 'Restricted') : null, h('span', { class: 'chip' }, `${m.posts} posts`), h('span', { class: 'chip' }, `${m.credits || 0} credits`)),
            h('span', { class: 'meta' }, m.last_change ? `Changed ${new Date(m.last_change).toLocaleString()} (${m.changes})` : `Joined ${new Date(m.created_at).toLocaleDateString()}`),
            h('span', { class: 'row rowacts' },
              P.has('members') ? h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
                const hs = (await api('/admin/history?user=' + encodeURIComponent(m.id))).history || [];
                hist.replaceChildren(h('div', { class: 'card' }, h('h3', {}, `Changes by ${m.name || m.email}`), ...(hs.length ? hs.map(x => h('div', { class: 'vrow' }, h('div', { class: 'meta' }, new Date(x.at).toLocaleString()),
                  ...Object.entries(x.changes).map(([k, v]) => h('div', { class: 'chg' }, h('b', {}, k), ': ', h('span', { class: 'from' }, String(typeof v.from === 'string' ? v.from : JSON.stringify(v.from) ?? '—').slice(0, 300)), ' → ', h('span', { class: 'to' }, String(typeof v.to === 'string' ? v.to : JSON.stringify(v.to) ?? '—').slice(0, 300)))))) : [h('div', { class: 'meta' }, 'No changes recorded.')])));
                hist.scrollIntoView({ behavior: 'smooth' });
              } }, 'History') : null,
              has('moderate', 'members') && !m.owner ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => messageDialog([t]) }, 'Message') : null,
              P.has('moderate') && !m.owner && m.id !== u.id ? (m.restriction ? h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { try { await api('/admin/restrict/' + encodeURIComponent(m.id), { method: 'DELETE' }); toast('Restriction lifted. They have been told.'); reload(); } catch (e) { toast(e.message); } } }, 'Lift')
                : h('button', { class: 'btn small ghost', type: 'button', onclick: () => restrictDialog([t], reload) }, 'Restrict')) : null,
              P.has('moderate') && !m.owner && m.id !== u.id ? h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => deleteDialog(t, reload) }, 'Delete') : null));
        }));
      };
      search.addEventListener('input', drawList); filt.addEventListener('change', drawList);
      drawBar(); drawList();
      body.replaceChildren(h('div', { class: 'card' }, h('h3', {}, `All members (${ms.length})`), h('p', { class: 'meta' }, 'Newest profile changes first. Restrict some or all features, delete an account or send a message. Members always see the reason and can appeal.'),
        h('div', { class: 'row' }, search, filt), bar, list), hist);
    } else if (tab === 'mposts') {
      const all = (await api('/admin/mposts')).posts || [];
      // Live posts by default; removed ones sit in their own view, where they can be deleted for good.
      const view = store.get('adminMpView', 'live') === 'removed' ? 'removed' : 'live';
      const nRemoved = all.filter(x => x.deleted).length;
      const ps = all.filter(x => view === 'removed' ? x.deleted : !x.deleted);
      const segMp = h('div', { class: 'seg' }, ...[['live', `Live (${all.length - nRemoved})`], ['removed', `Removed (${nRemoved})`]].map(([k, l]) => h('button', { type: 'button', class: k === view ? 'on' : '', 'aria-pressed': String(k === view), onclick: () => { store.set('adminMpView', k); draw(); } }, l)));
      const sel = new Set();
      const removeBtn = P.has('moderate') ? h('button', { class: 'btn small', type: 'button', onclick: async () => {
        if (!sel.size) { toast('Select posts first'); return; }
        const reason = prompt(`Reason sent to the authors for removing ${sel.size} post${sel.size > 1 ? 's' : ''}:`, 'It did not follow the Evidara community rules.'); if (reason === null) return;
        try { const r = await api('/admin/hide', { method: 'POST', body: { targets: [...sel].map(id => 'mp:' + id), reason } }); toast(`Removed ${r.results.filter(x => x.ok).length}. Authors have been told why.`); draw(); } catch (e) { toast(e.message); }
      } }, 'Remove selected') : null;
      const purgeBtn = P.has('moderate') && view === 'removed' && ps.length ? h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!sel.size) { toast('Select removed posts first'); return; }
        if (!confirm(`Delete ${sel.size} removed post${sel.size > 1 ? 's' : ''} permanently? Their media, likes and comments are deleted too, and this cannot be undone.`)) return;
        try { const r = await api('/admin/mposts/purge', { method: 'POST', body: { ids: [...sel] } }); toast(`Deleted ${r.deleted} post${r.deleted === 1 ? '' : 's'} and ${r.files} file${r.files === 1 ? '' : 's'} for good`); draw(); } catch (e) { toast(e.message); }
      } }, 'Delete permanently') : null;
      body.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, `Member posts (${ps.length})`), h('div', { class: 'row' }, segMp, view === 'removed' ? purgeBtn : removeBtn)), h('p', { class: 'meta' }, view === 'removed' ? 'Removed posts are hidden from everyone. Select any to delete them permanently with their media, likes and comments.' : 'Give an EV star to posts Evidara verifies and likes. Select posts to remove them with a reason.'),
        ps.length ? null : h('div', { class: 'empty' }, view === 'removed' ? 'No removed posts.' : 'No live member posts.'),
        ...ps.map(x => { const star = P.has('ev') ? h('button', { class: 'btn small' + (x.ev ? '' : ' ghost'), type: 'button', onclick: async () => { try { const r = await api('/admin/ev', { method: 'POST', body: { target: 'mp:' + x.id, on: !x.ev } }); x.ev = r.on; star.classList.toggle('ghost', !r.on); star.textContent = r.on ? '★ EV starred' : '☆ Give EV star'; } catch (e) { toast(e.message); } } }, x.ev ? '★ EV starred' : '☆ Give EV star') : null;
          const cb = P.has('moderate') ? h('input', { type: 'checkbox', 'aria-label': x.deleted ? 'Select removed post' : 'Select post' }) : null;
          cb?.addEventListener('change', () => (cb.checked ? sel.add(x.id) : sel.delete(x.id)));
          return h('div', { class: 'vrow mprow' }, h('div', { class: 'row' }, cb, h('b', {}, x.author?.name || x.email), h('span', { class: 'chip' }, x.kind), x.deleted ? h('span', { class: 'chip bad' }, 'removed') : null, x.scheduled ? h('span', { class: 'chip warn' }, 'scheduled') : null, h('span', { class: 'meta' }, new Date(x.at).toLocaleString())),
            h('div', {}, (x.caption || '').slice(0, 240)), h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => openPost(x.id) }, 'Open'), x.deleted ? null : star)); })));
    } else if (tab === 'help') {
      let status = store.get('adminHelpStatus', 'open');
      const [reports, tickets] = await Promise.all([api('/admin/reports').then(r => r.reports || []).catch(() => []), api('/admin/tickets?status=' + status).then(r => r.tickets || []).catch(() => [])]);
      const KN = { issue: 'Issue', review: 'Review', content: 'Content report', account: 'Account', appeal: 'Appeal', idea: 'Idea' };
      const seg2 = h('div', { class: 'seg' }, ...[['open', 'Open'], ['closed', 'Answered']].map(([k, l]) => h('button', { type: 'button', class: k === status ? 'on' : '', onclick: () => { store.set('adminHelpStatus', k); draw(); } }, l)));
      const rated = tickets.filter(t => t.rating); const avg = rated.length ? rated.reduce((a, t) => a + t.rating, 0) / rated.length : null;
      body.replaceChildren(
        h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('h3', {}, `Help desk (${tickets.length})`), seg2),
          avg !== null ? h('p', { class: 'meta' }, `Reviews in this list: ${rated.length}, average ${avg.toFixed(2)} of 5`) : null,
          ...(tickets.length ? tickets.map(t => {
            const reply = h('textarea', { rows: 2, maxlength: 2000, placeholder: 'Reply (the member gets it as a message from Evidara)' });
            return h('div', { class: 'vrow ticket' }, h('div', { class: 'row' }, h('span', { class: 'chip' }, KN[t.kind] || t.kind), t.rating ? h('span', { class: 'chip' }, '★'.repeat(t.rating)) : null, h('b', {}, t.subject || ''), h('span', { class: 'meta' }, `${t.name || t.email} ${t.member_id ? '(' + t.member_id + ')' : ''} · ${new Date(t.created_at).toLocaleString()}${t.page ? ' · from ' + t.page : ''}`)),
              h('p', {}, t.text), t.target ? h('div', { class: 'meta' }, 'About: ' + t.target) : null,
              t.kind === 'account' && t.user_id ? h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap' }, h('span', { class: 'meta' }, `From ${t.name || 'member'}${t.member_id ? ' · ' + t.member_id : ''}${t.email ? ' · ' + t.email : ''}`),
                P.has('moderate') && /delet/i.test((t.subject || '') + ' ' + (t.text || '')) ? h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => deleteDialog({ id: t.user_id, label: t.name || t.email || t.member_id || 'Member' }, draw) }, 'Delete this account…') : null) : null, t.reply ? h('div', { class: 'reply' }, h('b', {}, `Reply by ${t.replied_by}: `), t.reply) : null,
              status === 'open' ? h('div', { class: 'row' }, reply, h('button', { class: 'btn small', type: 'button', onclick: async () => { try { await api('/admin/tickets/' + t.id, { method: 'POST', body: { reply: reply.value.trim(), status: 'closed' } }); toast(reply.value.trim() ? 'Reply sent' : 'Closed'); load(); } catch (e) { toast(e.message); } } }, 'Reply & close')) : null);
          }) : [h('div', { class: 'empty' }, status === 'open' ? 'No open reports or reviews.' : 'Nothing answered yet.')])),
        h('div', { class: 'card' }, h('h3', {}, `Reported conversations (${reports.length})`), h('p', { class: 'note' }, 'You only see a private conversation when a member reports it.'),
          ...(reports.length ? reports.map(rp => h('div', { class: 'vrow' }, h('div', { class: 'rhead' }, h('b', {}, rp.people.join(' ↔ ')), h('span', { class: 'chip warn' }, 'Reported')),
            h('div', { class: 'meta' }, `By ${rp.reporter} · ${new Date(rp.created_at).toLocaleString()}${rp.reason ? ' · "' + rp.reason + '"' : ''}`),
            h('div', { class: 'reportmsgs' }, ...rp.messages.map(m => h('div', { class: 'vrow' }, h('b', {}, m.from), h('div', {}, m.text), h('div', { class: 'meta' }, new Date(m.at).toLocaleString())))),
            h('button', { class: 'btn small', type: 'button', onclick: async () => { try { await api('/admin/reports/' + rp.id, { method: 'POST' }); toast('Report closed'); await load(); } catch (e) { toast(e.message); } } }, 'Mark resolved')))
            : [h('div', { class: 'empty' }, 'No reported conversations.')])));
    } else if (tab === 'admins') {
      const r = await api('/admin/admins');
      const who = h('input', { type: 'text', placeholder: 'Email or Evidara ID (e.g. CARD-7K3QX7)', 'aria-label': 'Email or Evidara ID' });
      const title = h('input', { type: 'text', maxlength: 80, placeholder: 'Role title, e.g. Moderator (optional)' });
      const boxes = r.all.map(k => { const c = h('input', { type: 'checkbox', value: k, disabled: k === 'admins' && !u.owner }); return [c, h('label', { class: 'chip pick' + (k === 'admins' && !u.owner ? ' off' : '') }, c, ' ' + (PERM_LABEL[k] || k))]; });
      const presets = h('div', { class: 'chips' }, h('span', { class: 'meta' }, 'Presets:'), ...PRESETS.map(([n, ps]) => h('button', { class: 'chip pick', type: 'button', onclick: () => { boxes.forEach(([c]) => (c.checked = ps.includes(c.value))); if (!title.value) title.value = n; } }, n)));
      const grant = async (email, perms, t) => { try { await api('/admin/admins', { method: 'POST', body: { who: email, perms, title: t } }); toast('Saved. They have been told.'); draw(); } catch (e) { toast(e.message); } };
      body.replaceChildren(
        h('div', { class: 'card' }, h('h3', {}, 'Give admin access'), h('p', { class: 'meta' }, 'Pick exactly what this person can do. They see the Admin button next to their profile, with only the tabs their permissions allow. Owners are set in the server settings and cannot be changed here.'),
          h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Who', who), h('label', { class: 'f' }, 'Role', title)), presets, h('div', { class: 'chips permgrid' }, ...boxes.map(b => b[1])),
          h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => { const ps = boxes.filter(([c]) => c.checked).map(([c]) => c.value); if (!who.value.trim()) { toast('Enter an email or Evidara ID'); return; } if (!ps.length) { toast('Choose at least one permission'); return; } grant(who.value.trim(), ps, title.value.trim()); } }, 'Grant access'))),
        h('div', { class: 'card' }, h('h3', {}, 'Owners'), ...r.owners.map(o => h('div', { class: 'vrow' }, h('b', {}, o.name || o.email), h('span', { class: 'meta' }, `${o.email}${o.member_id ? ' · ' + o.member_id : ''} · all permissions`)))),
        h('div', { class: 'card' }, h('h3', {}, `Admins (${r.admins.length})`), ...(r.admins.length ? r.admins.map(a => {
          const cbs = r.all.map(k => { const c = h('input', { type: 'checkbox', value: k, checked: a.perms.includes(k), disabled: k === 'admins' && !u.owner }); return [c, h('label', { class: 'chip pick' }, c, ' ' + k)]; });
          return h('div', { class: 'vrow' }, h('div', { class: 'row' }, h('b', {}, a.name || a.email), a.title ? h('span', { class: 'chip ok' }, a.title) : null, h('span', { class: 'meta' }, `${a.email}${a.member_id ? ' · ' + a.member_id : ' · not signed in yet'} · given by ${a.granted_by} on ${new Date(a.at).toLocaleDateString()}`)),
            h('div', { class: 'chips' }, ...cbs.map(c => c[1])),
            h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => grant(a.email, cbs.filter(([c]) => c.checked).map(([c]) => c.value), a.title) }, 'Save permissions'),
              h('button', { class: 'btn small ghost danger', type: 'button', onclick: async () => { if (!confirm(`Remove admin access for ${a.email}?`)) return; try { await api('/admin/admins/' + encodeURIComponent(a.email), { method: 'DELETE' }); toast('Admin access removed'); draw(); } catch (e) { toast(e.message); } } }, 'Remove access')));
        }) : [h('div', { class: 'empty' }, 'No other admins yet.')])));
    } else if (tab === 'sreviews') {
      // Member reviews of studies that someone reported (Validator → Reviews). Hide removes a review from public view.
      body.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading reported reviews…'));
      let rows = [];
      try { rows = (await api('/study-reviews/reported')).reviews || []; }
      catch (e) { body.replaceChildren(h('div', { class: 'empty' }, /not found/i.test(e.message) ? 'Study reviews switch on when the Evidara server is deployed with the /study-reviews route.' : 'Could not load: ' + e.message)); return; }
      const setHidden = async (r, hidden) => { try { await api(`/study-reviews/id/${encodeURIComponent(r.id)}/hide`, { method: 'POST', body: { hidden } }); toast(hidden ? 'Review hidden' : 'Review visible again'); draw(); } catch (e) { toast(e.message); } };
      body.replaceChildren(h('p', { class: 'meta' }, 'Member reviews of studies that at least one member reported. Hiding removes a review from the study page; it can be shown again.'),
        ...(rows.length ? rows.map(r => h('div', { class: 'card' }, h('div', { class: 'rhead' }, h('b', {}, `${r.name || 'Member'} ${r.memberId ? '· ' + r.memberId : ''}`),
          h('span', { class: 'chip ' + (r.hidden ? '' : 'warn') }, `${r.reports} report${r.reports === 1 ? '' : 's'}${r.hidden ? ' · hidden' : ''}`)),
          h('p', { class: 'meta' }, 'Study: ', h('a', { href: '#validate/' + encodeURIComponent(r.studyKey), target: '_blank', rel: 'noopener' }, r.studyKey), ` · verdict: ${r.verdict} · ${String(r.at).slice(0, 10)}`),
          h('p', {}, r.summary),
          h('div', { class: 'row' }, r.hidden ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => setHidden(r, false) }, 'Show again') : h('button', { class: 'btn small danger', type: 'button', onclick: () => setHidden(r, true) }, 'Hide review'))))
          : [h('div', { class: 'empty' }, 'No reported study reviews.')]));
    } else if (tab === 'covers') {
      body.replaceChildren(); await coversPanel(body);
    } else if (tab === 'log') {
      const lg = (await api('/admin/log')).log || [];
      const desc = x => x.action === 'restrict' ? `restricted (${(x.detail.scope || []).join(', ')}${x.detail.until ? ' until ' + x.detail.until.slice(0, 10) : ''}): ${x.detail.reason}` : x.action === 'lift' ? 'lifted a restriction' : x.action === 'delete' ? `deleted ${x.target}${x.detail.block ? ' and blocked the email' : ''}: ${x.detail.reason}` : x.action === 'notify' ? `messaged ${x.target}: ${x.detail.text}` : x.action === 'hide' ? `removed ${x.target} item(s): ${x.detail.reason}` : x.action;
      body.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Action log'), h('p', { class: 'meta' }, 'Every restriction, removal, deletion and message by any admin.'),
        ...(lg.length ? lg.map(x => h('div', { class: 'vrow' }, h('div', { class: 'meta' }, new Date(x.at).toLocaleString()), h('div', {}, h('b', {}, x.admin_email), ' ', desc(x)))) : [h('div', { class: 'empty' }, 'Nothing yet.')])));
    } else {
      const ps = (await api('/posts?limit=100')).posts || [];
      body.replaceChildren(h('div', { class: 'card' }, h('h3', {}, `Published (${ps.length})`), ...ps.map(p => { const star = h('button', { class: 'btn small' + (p.ev ? '' : ' ghost'), type: 'button', onclick: async () => { try { const r = await api('/admin/ev', { method: 'POST', body: { target: 'post:' + p.id, on: !p.ev } }); p.ev = r.on; star.classList.toggle('ghost', !r.on); star.textContent = r.on ? '★ EV starred' : '☆ Give EV star'; } catch (e) { toast(e.message); } } }, p.ev ? '★ EV starred' : '☆ Give EV star');
        return h('div', { class: 'vrow' }, h('a', { href: `#post/${encodeURIComponent(p.id)}` }, p.title), h('div', { class: 'row' }, h('span', { class: 'meta' }, `${p.articleId || 'Community'} · ${new Date(p.publishedAt).toLocaleDateString()}`), star)); })));
    }
  }
  view.replaceChildren(h('section', { class: 'section wide' },
    h('div', { class: 'rhead' }, h('h2', {}, 'Admin portal'), h('div', { class: 'row', style: 'gap:8px;align-items:center;flex-wrap:wrap' },
      h('span', { class: 'chip ok' }, `${u.owner ? 'Owner' : 'Admin'} · ${u.email}`), u.owner ? null : h('span', { class: 'chip', title: [...P].join(', ') }, `${P.size} permission${P.size === 1 ? '' : 's'}`),
      h('a', { class: 'btn ghost small', href: '#profile' }, 'Profile'),
      h('button', { class: 'btn ghost small danger', type: 'button', onclick: async () => { if (!confirm('Sign out of your Evidara admin account on this device?')) return; await signOut(); location.hash = '#feed'; } }, 'Sign out'))),
    stats, tabs, body));
  load();
}
