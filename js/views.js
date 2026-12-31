// People, researcher profile, ID lookup, Studio, Library, Profile views.
import { h, store, toast, copyText, download, spinner, clearSiteCache } from './util.js';
import { icon } from './icons.js';
import { DOMAINS, domainByCode, newId, parseId } from './ids.js';
import { searchResearchers, getResearcher, domainResearchers } from './api.js';
import * as P from './prompts.js';
import * as Lib from './library.js';
import { profile, theme, vars } from './core.js';
import { mountNotebook } from './notebook.js';
import { verificationCard } from './admin.js';
import { online, user, api, loadMe, signOut, openSignIn } from './backend.js';
import { privacyCard } from './chat.js';
import { creditsCard, historyCard } from './learning.js';
import { mediaStore } from './mediastore.js';
import { draftFromLibrary } from './publish.js';

const view = document.getElementById('view');

// ---------------- PEOPLE ----------------
// A steady, name-derived hue so avatars are told apart at a glance.
const avHue = n => { let x = 2166136261; for (const c of String(n || '')) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; } return Math.round((x % 1000) * 137.508) % 360; };   // FNV-1a, golden-angle spread
const avatar = name => h('span', { class: 'av lg ppl-av', style: `--h:${avHue(name)}` }, (name || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase());
const statLine = r => h('div', { class: 'ppl-stats' }, ...[[r.works, 'works'], [r.cites, 'citations'], [r.h, 'h-index']].map(([n, l]) => h('span', {}, h('b', {}, n == null ? '?' : Number(n).toLocaleString()), ' ', l)));
export async function people() {
  const pr = profile();
  let dom = store.get('peopleDomain', pr.domain), country = store.get('peopleCountry', '');
  const members = h('div', { class: 'grid' }), auto = h('div', { class: 'grid' }), autoHead = h('p', { class: 'sub' });
  const q = h('input', { type: 'search', placeholder: 'Search any researcher by name', 'aria-label': 'Researcher name' });
  const idq = h('input', { type: 'text', placeholder: 'Evidara ID, e.g. CARD-7K3QX7', 'aria-label': 'Evidara ID' });
  const sel = h('select', { 'aria-label': 'Domain' }, h('option', { value: 'ALL', selected: dom === 'ALL' }, 'All fields'), ...DOMAINS.map(([c, l]) => h('option', { value: c, selected: c === dom }, `${l} (${c})`)));
  const ctry = h('div', { class: 'seg small' });
  const follows = () => store.get('follows', {});
  const followBtn = (key, name) => {
    const b = h('button', { class: 'follow' + (follows()[key] ? ' on' : ''), type: 'button', onclick: e => { e.preventDefault(); const m = follows(); m[key] ? delete m[key] : (m[key] = name); store.set('follows', m); b.classList.toggle('on', !!m[key]); b.textContent = m[key] ? 'Following' : '+ Follow'; } }, follows()[key] ? 'Following' : '+ Follow');
    return b;
  };
  const card = r => h('a', { class: 'card person-card', href: `#researcher/${r.id}` },
    h('div', { class: 'pc-top' }, avatar(r.name),
      h('div', { class: 'pc-name' }, h('b', {}, r.name), h('div', { class: 'meta' }, [r.inst, r.country].filter(Boolean).join(' · '))), followBtn('oa:' + r.id, r.name)),
    h('div', { class: 'chips' }, h('span', { class: 'chip warn' }, 'Unclaimed'), r.orcid ? h('span', { class: 'chip ok' }, 'ORCID') : null),
    statLine(r),
    h('div', { class: 'chips ppl-topics' }, ...(r.topics || []).map(t => h('span', { class: 'chip' }, t))));
  const drawCtry = () => ctry.replaceChildren(...[['', 'Worldwide'], ['IN', 'India']].map(([v, l]) => h('button', { type: 'button', class: v === country ? 'on' : '', onclick: () => { country = v; store.set('peopleCountry', v); drawCtry(); loadAuto(); } }, l)));
  drawCtry();
  async function loadAuto() {
    const d = dom === 'ALL' ? ['ALL', 'All fields'] : domainByCode(dom);
    auto.replaceChildren(...Array.from({ length: 6 }, () => h('div', { class: 'card skeleton', style: 'height:150px' })));
    try {
      const r = await domainResearchers(d[1], country);
      autoHead.textContent = r.subfield ? `${r.total.toLocaleString()} researchers in OpenAlex's "${r.subfield.name}"${country ? ' in India' : ''}, most cited first. Profiles stay "unclaimed" until the person claims theirs.` : `No matching OpenAlex subfield for ${d[1]}. Use search instead.`;
      auto.replaceChildren(...(r.list.length ? r.list.map(card) : [h('div', { class: 'empty' }, 'No researchers listed.')]));
    } catch (e) { auto.replaceChildren(h('div', { class: 'empty' }, `Could not load researchers: ${e.message}. `, h('button', { class: 'btn small', type: 'button', onclick: loadAuto }, 'Retry'))); }
  }
  sel.addEventListener('change', () => { dom = sel.value; store.set('peopleDomain', dom); loadAuto(); });
  const go = async () => {
    if (!q.value.trim()) return;
    auto.replaceChildren(spinner('Searching OpenAlex'));
    autoHead.textContent = `Search results for "${q.value.trim()}"`;
    try { const rs = await searchResearchers(q.value.trim()); auto.replaceChildren(...(rs.length ? rs.map(card) : [h('div', { class: 'empty' }, 'No researchers found.')])); }
    catch (e) { auto.replaceChildren(h('div', { class: 'empty' }, `Could not search: ${e.message}`)); }
  };
  q.addEventListener('keydown', e => e.key === 'Enter' && go());
  idq.addEventListener('keydown', e => e.key === 'Enter' && (location.hash = `#id/${encodeURIComponent(idq.value)}`));

  // ---- Community access: the owner sets whether new members join openly or by invite ----
  const canManage = !online() || !!(user() && (user().owner || user().admin));
  const invites = () => store.get('communityInvites', []);
  const inviteUrl = code => location.origin + location.pathname + '#join?invite=' + code;
  const accessBox = h('div', { class: 'card access-card' });
  const drawAccess = () => {
    const mode = store.get('communityAccess', 'public');
    const list = invites();
    const modeBtn = (val, label, desc) => h('button', { type: 'button', class: 'access-opt' + (mode === val ? ' on' : ''), 'aria-pressed': mode === val, disabled: !canManage,
      onclick: () => { store.set('communityAccess', val); drawAccess(); toast(val === 'public' ? 'Community set to public — open access.' : 'Community set to invite only.'); } },
      h('b', {}, label), h('span', { class: 'meta' }, desc));
    const makeInvite = () => { const code = (Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6)).toUpperCase(); const l = invites(); l.unshift({ code, created: Date.now() }); store.set('communityInvites', l); drawAccess(); copyText(inviteUrl(code)); toast('Invite link copied — share it to invite someone.'); };
    accessBox.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', { class: 'h3x' }, 'Community access'), h('span', { class: 'chip ' + (mode === 'public' ? 'ok' : 'warn') }, mode === 'public' ? 'Public · open access' : 'Invite only')),
      h('p', { class: 'sub' }, canManage ? 'Choose how new members join. You can switch this at any time.' : 'How new members join this community.'),
      h('div', { class: 'access-opts' },
        modeBtn('public', 'Public — open access', 'Anyone can request to join; an admin reviews each request.'),
        modeBtn('invite', 'Invite only', 'New members join only through an invite link from the owner or an existing member.')),
      ...(canManage && mode === 'invite' ? [
        h('div', { class: 'row', style: 'margin-top:12px;gap:8px;align-items:center' }, h('button', { class: 'btn small', type: 'button', onclick: makeInvite }, '+ Create invite link'), list.length ? h('span', { class: 'meta' }, `${list.length} active invite${list.length === 1 ? '' : 's'}`) : null),
        ...(list.length ? [h('div', { class: 'invite-list' }, ...list.map(iv => h('div', { class: 'invite-row' },
          h('code', { class: 'idbadge sm' }, iv.code), h('span', { class: 'meta' }, new Date(iv.created).toLocaleDateString()),
          h('button', { class: 'linkbtn', type: 'button', onclick: () => { copyText(inviteUrl(iv.code)); toast('Invite link copied.'); } }, 'Copy link'),
          h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { store.set('communityInvites', invites().filter(x => x.code !== iv.code)); drawAccess(); } }, 'Revoke')))) ] : [])
      ] : []));
  };
  drawAccess();

  const mode = store.get('communityAccess', 'public');
  const memCount = h('span', { class: 'ppl-count' });
  const searchBox = (input, label, onGo) => h('div', { class: 'ppl-field' }, icon(label === 'Search' ? 'search' : 'profile', 16), input, h('button', { class: 'ppl-go', type: 'button', onclick: onGo }, label));
  view.append(h('section', { class: 'section wide ppl' },
    h('div', { class: 'kicker' }, 'Community'), 
    h('h2', {}, 'People'),
    h('p', { class: 'sub' }, 'Verified Evidara members and researchers in your field, listed for you. Follow anyone; connect through paper discussions.',
      canManage ? null : h('span', { class: 'chip ppl-access ' + (mode === 'public' ? 'ok' : 'warn') }, mode === 'public' ? 'Open community · anyone can request to join' : 'Invite-only community')),
    h('div', { class: 'ppl-tools' },
      searchBox(q, 'Search', go),
      searchBox(idq, 'Look up ID', () => (location.hash = `#id/${encodeURIComponent(idq.value)}`))),
    h('div', { class: 'rhead ppl-head' }, h('h3', { class: 'h3x' }, 'Verified members'), memCount), members,
    h('div', { class: 'rhead ppl-head', style: 'margin-top:30px' }, h('h3', { class: 'h3x' }, 'Researchers in your field'), h('div', { class: 'row ppl-filters' }, sel, ctry)), autoHead, auto,
    canManage ? h('details', { class: 'ppl-admin' }, h('summary', {}, h('span', {}, 'Community access'), h('small', {}, 'Admin setting · how new members join')), accessBox) : null));
  loadMembers().then(ms => (memCount.textContent = ms.length ? String(ms.length) : '', members.replaceChildren(...(ms.length ? ms.map(m => h(online() ? 'a' : 'div', { class: 'card person-card', href: online() ? `#u/${encodeURIComponent(m.id)}` : null },
    h('div', { class: 'pc-top' }, avatar(m.name),
      h('div', { class: 'pc-name' }, h('b', {}, m.name), h('div', { class: 'meta' }, [m.role, m.institution].filter(Boolean).join(' · '))), followBtn('m:' + m.id, m.name)),
    h('div', { class: 'chips' }, h('span', { class: 'chip ok' }, 'Verified'), h('span', { class: 'idbadge sm' }, m.id), m.orcid ? h('a', { class: 'chip', href: `https://orcid.org/${m.orcid}`, target: '_blank', rel: 'noopener noreferrer' }, 'ORCID') : null),
    h('div', { class: 'meta' }, domainByCode(m.id.slice(0, 4))?.[1] || ''))) : [h('div', { class: 'empty' }, 'No verified members yet. Request verification from your Profile; the admin reviews it.')]))));
  loadAuto();
}

let membersCache = null;
export async function loadMembers() {
  if (membersCache) return membersCache;
  try { const r = await fetch('data/members.json', { cache: 'no-cache' }); membersCache = r.ok ? await r.json() : []; } catch { membersCache = []; }
  if (!Array.isArray(membersCache)) membersCache = [];
  if (online()) { try { const srv = (await api('/members')).members || []; const ids = new Set(srv.map(m => m.id)); membersCache = [...srv, ...membersCache.filter(m => !ids.has(m.id))]; } catch { /* static list only */ } }
  return membersCache;
}

export async function researcher([id]) {
  if (!id) { view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('p', {}, 'No researcher was chosen. Find one by name in People.'), h('div', { class: 'row', style: 'justify-content:center' }, h('a', { class: 'btn small', href: '#people' }, 'Go to People'))))); return; }
  view.append(spinner('Loading profile'));
  let r;
  try { r = await getResearcher(id); }
  catch (e) { view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'empty' }, h('p', {}, e.message || 'This researcher profile could not be loaded.'), h('div', { class: 'row', style: 'justify-content:center' }, h('a', { class: 'btn small', href: '#people' }, 'Search in People'))))); return; }
  const maxC = Math.max(1, ...r.perYear.map(y => y.cites));
  const bars = h('div', { style: 'display:flex;gap:4px;align-items:flex-end;height:120px;margin-top:10px' },
    ...r.perYear.map(y => h('div', { title: `${y.year}: ${y.cites} citations, ${y.works} works`, style: `flex:1;background:var(--accent);opacity:.85;border-radius:4px 4px 0 0;height:${Math.max(2, (y.cites / maxC) * 100)}%` })));
  const workList = ws => ws.map(w => h('div', { style: 'padding:10px 0;border-bottom:1px solid var(--line)' },
    w.retracted ? h('span', { class: 'chip bad' }, 'Retracted') : null, ' ',
    (w.pmcid || w.pmid || w.doi) ? h('a', { href: `#paper/${encodeURIComponent(w.pmcid || (w.pmid ? 'MED:' + w.pmid : w.doi))}` }, w.title) : h('span', {}, w.title),
    h('div', { class: 'meta' }, `${w.venue || w.type} · ${w.year} · cited ${w.cites}`)));
  const list = h('div', {}, ...workList(r.top));
  const tabs = h('div', { class: 'tabs' }, h('button', { class: 'tab on', type: 'button', onclick: e => { list.replaceChildren(...workList(r.top)); tabs.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t === e.target)); } }, 'Most cited'),
    h('button', { class: 'tab', type: 'button', onclick: e => { list.replaceChildren(...workList(r.recent)); tabs.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t === e.target)); } }, 'Recent'));
  view.replaceChildren(h('section', { class: 'section' },
    h('div', { class: 'chips' }, h('span', { class: 'chip warn' }, 'Unclaimed · auto-built from OpenAlex'), r.orcid ? h('a', { class: 'chip ok', href: `https://orcid.org/${r.orcid}`, target: '_blank', rel: 'noopener noreferrer' }, `ORCID ${r.orcid}`) : null),
    h('h2', {}, r.name), h('p', { class: 'sub' }, r.inst.join(' · ')),
    h('div', { class: 'split' },
      h('div', { class: 'card' }, h('h3', {}, 'Papers'), tabs, list,
        h('p', { class: 'note' }, 'Papers are matched to this person by OpenAlex. Same-name mix-ups happen; a claimed profile fixes them. Retractions are shown per paper as OpenAlex reports them.')),
      h('div', {},
        h('div', { class: 'card' }, h('h3', {}, 'Metrics'), h('div', { class: 'meta' }, `${r.works} works · ${r.cites.toLocaleString()} citations · h-index ${r.h ?? '?'} · i10 ${r.i10 ?? '?'}`), bars, h('div', { class: 'meta' }, 'Citations per year')),
        h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', {}, 'Topics'), h('div', { class: 'chips' }, ...r.topics.map(t => h('span', { class: 'chip' }, t)))),
        h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', {}, 'Is this you?'), h('p', { class: 'meta' }, 'Claiming opens with accounts: sign in, verify your credentials, link your ORCID, then hide or add papers. Anyone can ask for an auto-built profile to be removed.'))))));
}

export async function idLookup([raw]) {
  const p = parseId(raw);
  if (!p.ok) { view.replaceChildren(h('section', { class: 'section' }, h('h2', {}, 'ID lookup'), h('div', { class: 'empty' }, p.reason))); return; }
  // A valid ID should open that member's full profile with every option — not just a format check.
  if (online()) {
    view.replaceChildren(h('section', { class: 'section' }, h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ` Opening ${p.id}…`)));
    try {
      const d = await api('/u/' + encodeURIComponent(p.id));   // 404s if nobody holds this ID yet
      if (d && d.profile) { location.hash = `#u/${encodeURIComponent(p.id)}`; return; }   // router renders the full dashboard
    } catch (e) {
      const me = profile();
      const notFound = /\b404\b|not found|no such|unknown/i.test(e?.message || '');
      const reach = /reach|network|offline/i.test(e?.message || '');
      const note = me.id === p.id ? 'This is your ID.'
        : notFound ? 'No member holds this ID yet — the format and check character are valid, but nobody has claimed it.'
        : reach ? 'Couldn’t reach the member directory just now — the ID itself is valid. Check your connection and try again.'
        : `Couldn’t open this member (${e?.message || 'unknown error'}). The ID format is valid.`;
      view.replaceChildren(h('section', { class: 'section' }, h('h2', {}, 'ID lookup'),
        h('div', { class: 'card' }, h('span', { class: 'idbadge' }, p.id), h('p', {}, `Valid ID format. Domain: ${p.domain} (${p.code}).`),
          h('p', { class: 'note' }, note),
          h('div', { class: 'row', style: 'margin-top:10px' },
            reach ? h('button', { class: 'btn small', type: 'button', onclick: () => idLookup([p.id]) }, 'Retry') : null,
            h('a', { class: 'btn small ghost', href: '#people' }, 'Browse people')))));
      return;
    }
  }
  // offline: can only verify the format
  const me = profile();
  view.replaceChildren(h('section', { class: 'section' }, h('h2', {}, 'ID lookup'),
    h('div', { class: 'card' }, h('span', { class: 'idbadge' }, p.id), h('p', {}, `Valid ID format. Domain: ${p.domain} (${p.code}).`),
      me.id === p.id ? h('p', { class: 'note' }, 'This is your ID.') : h('p', { class: 'note' }, 'Open the full member profile by signing in — then any ID resolves to that person, their posts and every option.'))));
}

// ---------------- JOIN (invite landing) ----------------
export function joinPage() {
  const code = (new URLSearchParams((location.hash.split('?')[1] || '')).get('invite') || '').toUpperCase();
  if (code) store.set('invitedWith', code);
  const mode = store.get('communityAccess', 'public');
  view.replaceChildren(h('section', { class: 'section narrow' },
    h('h2', {}, code ? "You're invited to Evidara" : 'Join Evidara'),
    code ? h('p', { class: 'sub' }, h('span', { class: 'idbadge' }, code), ' Your invite is saved on this device; an admin confirms it when they verify your account.') : null,
    h('p', {}, mode === 'invite'
      ? 'This community is invite only. With an invite, request verification from your Profile — an admin reviews each one.'
      : 'This community is open. Request verification from your Profile to become a listed member — an admin reviews each one.'),
    h('div', { class: 'row', style: 'gap:10px' },
      h('a', { class: 'btn', href: '#profile' }, 'Go to my Profile'),
      h('a', { class: 'btn ghost', href: '#people' }, 'Browse people'))));
}

// ---------------- STUDIO ----------------
export function studio() {
  const pr = profile();
  let tab = /[?&]paper=/.test(location.hash) ? 'create' : store.get('studioTab', 'create');
  const body = h('div', {});
  const tabs = h('div', { class: 'tabs' }, ...[['create', 'Create (AI pipeline)'], ['notebook', 'Notebook'], ['image', 'Image prompts'], ['video', 'Video formats'], ['hooks', 'Hooks'], ['audio', 'Audio formats']].map(([k, l]) =>
    h('button', { class: 'tab' + (k === tab ? ' on' : ''), type: 'button', onclick: e => { tab = k; store.set('studioTab', k); tabs.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t === e.target)); render(); } }, l)));
  const topic = h('input', { type: 'text', placeholder: 'Topic (defaults to your domain)', 'aria-label': 'Topic', value: store.get('studioTopic', '') });
  topic.addEventListener('input', () => { store.set('studioTopic', topic.value); if (tab !== 'notebook') render(); });
  const v = () => vars(topic.value.trim() ? { topic: topic.value.trim() } : {});

  function promptCard(title, text, kind) {
    const warns = P.lint(text);
    return h('div', { class: 'card' }, h('h3', {}, title), h('pre', { class: 'mono', style: 'white-space:pre-wrap;margin:0' }, text),
      warns.length ? h('ul', { class: 'warnlist' }, ...warns.map(w => h('li', {}, w))) : null,
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => copyText(text) }, 'Copy'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => { Lib.add({ kind, title, prompt: text, platform: pr.platform }); toast('Added to Library as Idea'); } }, 'Add to Library')));
  }
  function render() {
    const vv = v();
    topic.hidden = tab === 'notebook' || tab === 'create';
    if (tab === 'create') { body.replaceChildren(h('p', { class: 'meta' }, 'Loading the Studio pipeline…')); import('./studiopipe.js').then(M => M.mountPipeline(body)).catch(e => body.replaceChildren(h('p', { class: 'note' }, 'Studio pipeline failed to load: ' + e.message))); }
    else if (tab === 'notebook') { body.replaceChildren(); mountNotebook(body); }
    else if (tab === 'image') body.replaceChildren(
      h('p', { class: 'note' }, 'Paste into any image generator. Built-in free image generation (daily limit) switches on when the cloud step is set up. Every prompt forbids real patients, identifiable people and written claims.'),
      h('div', { class: 'grid' }, ...P.IMAGE_STYLES.map(s => promptCard(s.name, P.fill(s.p, vv), 'image'))));
    else if (tab === 'video') body.replaceChildren(
      h('p', { class: 'note' }, `Format playbook, curated by hand (updated ${P.PLAYBOOK_UPDATED}). Not a live trend feed. Open any paper to render a real video abstract.`),
      h('div', { class: 'grid' }, ...P.VIDEO_FORMATS.map(f => promptCard(f.name, P.videoPlan(f, vv), 'video'))));
    else if (tab === 'hooks') body.replaceChildren(
      h('p', { class: 'note' }, 'Opening lines that stay honest: none of them promise an outcome.'),
      h('div', { class: 'grid' }, ...P.HOOKS.map((t, i) => promptCard(`Hook ${String(i + 1).padStart(2, '0')}`, P.fill(t, vv), 'hook'))));
    else body.replaceChildren(
      h('p', { class: 'note' }, 'The full audio overview (two hosts, up to about 30 minutes, with related studies and a Join button) is in the Notebook tab. Papers in the Feed also have a quick quoted Audio overview. Formats:'),
      h('div', { class: 'grid' }, ...P.AUDIO_CONCEPTS.map(c => h('div', { class: 'card' }, h('h3', {}, c.name), h('div', { class: 'meta' }, c.note)))));
  }
  view.append(h('section', { class: 'section' },
    h('h2', {}, 'Studio'),
    h('p', { class: 'sub' }, `Prompts personalised for ${domainByCode(pr.domain)?.[1] || 'your domain'}, ${P.AUDIENCES[pr.audience]}, a ${P.TONES[pr.tone]} tone and the ${theme()} theme palette. Change these in Profile.`),
    h('div', { class: 'row', style: 'margin-bottom:14px' }, topic), tabs, body));
  render();
}

// ---------------- LIBRARY ----------------
// Titles saved from Europe PMC can carry markup such as <sup>; show their text only.
const plainText = t => { const s = String(t || ''); return /<[a-z/]/i.test(s) ? (new DOMParser().parseFromString(s, 'text/html').body.textContent || s) : s; };
export function library() {
  const board = h('div', { class: 'lb-board' });
  const boardBar = h('div', { class: 'lb-bar' });
  const shelves = h('div', { class: 'lib-shelves' });
  const q = h('input', { type: 'search', placeholder: 'Search saved articles…', 'aria-label': 'Search saved articles' });
  const stats = h('div', { class: 'lib-stats' });
  const drawStats = () => {
    const reads = Lib.readings(), made = Lib.all().length - reads.length;
    const nf = new Set([...Lib.folders(), ...reads.map(r => r.folder || 'Saved articles')]).size;
    const tile = (n, l) => h('div', { class: 'lib-stat' }, h('b', {}, Number(n).toLocaleString()), h('span', {}, l));
    stats.replaceChildren(tile(reads.length, reads.length === 1 ? 'saved article' : 'saved articles'), tile(reads.length ? nf : Lib.folders().length, 'folders'), tile(made, made === 1 ? 'made item' : 'made items'));
  };
  const renderShelves = () => {
    let reads = Lib.readings();
    const term = q.value.trim().toLowerCase();
    if (term) reads = reads.filter(r => (r.title || '').toLowerCase().includes(term) || (r.folder || '').toLowerCase().includes(term));
    const names = [...new Set([...Lib.folders(), ...reads.map(r => r.folder || 'Saved articles')])];
    drawStats();
    if (!Lib.readings().length) {
      shelves.replaceChildren(h('div', { class: 'lib-empty' },
        h('span', { class: 'lib-empty-ico' }, icon('bookmark', 26)),
        h('h3', {}, 'Your library is empty'),
        h('p', {}, 'Tap Save on any paper and it lands here. Similar studies are filed together automatically: reviews with reviews, trials with trials, the rest by field.'),
        h('ol', { class: 'lib-steps' }, h('li', {}, h('b', {}, 'Find'), ' a paper in Explore or the Research hub'), h('li', {}, h('b', {}, 'Save'), ' it from the card or the paper page'), h('li', {}, h('b', {}, 'Sort'), ' it into folders and back it up any time')),
        h('div', { class: 'lib-cta' }, h('a', { class: 'btn', href: '#feed' }, 'Explore papers'), h('a', { class: 'btn ghost', href: '#hub' }, 'Open the Research hub'))));
      return;
    }
    if (!reads.length) { shelves.replaceChildren(h('p', { class: 'lib-none' }, `No saved article matches “${q.value.trim()}”.`)); return; }
    shelves.replaceChildren(...names.map(name => {
      const inF = reads.filter(r => (r.folder || 'Saved articles') === name);
      if (!inF.length) return null;
      return h('details', { class: 'lib-folder', open: true }, h('summary', {}, h('span', { class: 'lib-fico' }, icon('library', 16)), h('span', { class: 'lib-fname' }, name), h('span', { class: 'lib-fcount' }, String(inF.length)),
        name !== 'Saved articles' ? h('button', { class: 'linkbtn', type: 'button', onclick: e => { e.preventDefault(); if (confirm(`Delete folder “${name}”? Its articles move to Saved articles.`)) { Lib.deleteFolder(name); renderShelves(); } } }, 'Delete folder') : null),
        ...inF.map(r => h('div', { class: 'lib-read' },
          h('div', { class: 'lib-rmain' },
            h('a', { class: 'lib-rtitle', href: String(r.source || '').startsWith('#') ? r.source : `#paper/${encodeURIComponent(r.source)}` }, plainText(r.title) || r.source),
            h('div', { class: 'lib-rmeta' }, r.check?.retracted ? h('span', { class: 'chip bad', title: (r.check.ref || []).join(' | ') || 'Marked retracted in Europe PMC / PubMed' }, 'Retracted') : r.check?.concern ? h('span', { class: 'chip warn', title: (r.check.ref || []).join(' | ') }, 'Expression of concern') : null, r.check?.corrected && !r.check?.retracted ? h('span', { class: 'chip' }, 'Corrected') : null, r.design ? h('span', { class: 'lib-tag' }, r.design) : null, r.createdAt ? h('span', {}, 'Saved ' + new Date(r.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })) : null)),
          h('div', { class: 'row' },
            (() => { const sel = h('select', { 'aria-label': 'Move to folder' }, h('option', { value: '' }, 'Move to…'), ...names.filter(n => n !== name).map(n => h('option', { value: n }, n)), h('option', { value: '__new' }, '+ New folder…')); sel.addEventListener('change', () => { let t = sel.value; if (t === '__new') { t = (prompt('New folder name') || '').trim(); if (t) Lib.addFolder(t); } if (t) { Lib.moveToFolder(r.id, t); renderShelves(); } }); return sel; })(),
            h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { Lib.remove(r.id); renderShelves(); } }, 'Remove')))));
    }).filter(Boolean));
  };
  q.addEventListener('input', renderShelves);
  const checkOut = h('div', { class: 'card lib-check', hidden: true, 'aria-live': 'polite' });
  async function checkLib(b) {
    const C = await import('./libcheck.js'); const n = C.checkable().length;
    if (!n) { toast('No saved papers with a DOI, PMID or PMCID to check'); return; }
    b.disabled = true; checkOut.hidden = false; checkOut.replaceChildren(spinner(), ` Checking 0 of ${n}\u2026`);
    const r = await C.checkLibrary((d, t) => checkOut.replaceChildren(spinner(), ` Checking ${d} of ${t}\u2026`));
    b.disabled = false; renderShelves();
    const line = (lbl, l, cls) => l.length ? h('div', {}, h('b', { class: cls }, `${lbl} (${l.length})`), h('ul', {}, ...l.map(x => h('li', {}, h('a', { href: `#paper/${encodeURIComponent(x.source)}` }, plainText(x.title) || x.source), x.check.ref?.length ? h('span', { class: 'meta tiny' }, ' \u00b7 ' + x.check.ref.join('; ')) : null)))) : null;
    checkOut.replaceChildren(h('p', {}, `Checked ${r.total - r.failed} of ${r.total} saved papers against Europe PMC on ${new Date().toLocaleDateString()}.`, r.failed ? ` ${r.failed} could not be looked up (network); check again later.` : ''),
      !r.retracted.length && !r.concern.length && !r.corrected.length ? h('p', { class: 'meta' }, 'None is marked retracted, under an expression of concern or corrected.') : null,
      line('Retracted: do not rely on these', r.retracted, 'bad'), line('Expression of concern', r.concern, 'warn'), line('Corrected (read the correction)', r.corrected, ''),
      h('p', { class: 'meta tiny' }, 'From the notices linked to each record in Europe PMC (PubMed and publisher data). A paper with no notice can still have problems.'));
  }
  const render = () => { renderBoard(board, boardBar, render); renderShelves(); };
  const file = h('input', { type: 'file', accept: 'application/json', hidden: true, onchange: async () => {
    try { const n = Lib.importJSON(await file.files[0].text()); toast(`Imported ${n} items`); render(); } catch (e) { toast('Import failed: ' + e.message); }
  } });
  view.append(h('section', { class: 'section wide page-fill' },
    h('div', { class: 'kicker' }, 'Your reading'), 
    h('h2', {}, 'My Library'),
    h('p', { class: 'sub' }, 'Articles you save, gathered into folders. Similar studies pile together automatically; make your own folders and move things around. Stored in this browser and synced to your account; export a backup any time.'),
    stats,
    h('div', { class: 'row lib-tools' }, h('label', { class: 'lib-search' }, icon('search', 16), q),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => download('evidara-library.json', JSON.stringify(Lib.all(), null, 2), 'application/json') }, 'Backup (.json)'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => file.click() }, 'Import backup'),
      h('button', { class: 'btn ghost', type: 'button', title: 'Look every saved paper up again and flag retractions, expressions of concern and corrections', onclick: e => checkLib(e.currentTarget) }, 'Check for retractions'),
      h('button', { class: 'btn ghost', type: 'button', title: 'For Zotero, EndNote or Mendeley', onclick: async () => { const C = await import('./libcheck.js'); const ris = C.libraryRIS(); if (!ris) { toast('No saved papers to export'); return; } download('evidara-library.ris', ris, 'application/x-research-info-systems'); } }, 'Export RIS'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { const n = prompt('New folder name'); if (n && n.trim()) { Lib.addFolder(n.trim()); renderShelves(); } } }, '+ New folder'), file),
    checkOut, shelves,
    h('details', { class: 'lib-made' }, h('summary', {}, h('span', {}, 'Made content & schedule'), h('small', {}, 'Credits, history, your media and the content board')),
      h('div', { class: 'grid2', style: 'margin:12px 0' }, creditsCard(), historyCard()),
      h('div', { style: 'margin:0 0 16px' }, mediaStore()), boardBar, board)));
  render();
  fitBoard(board);
}

// ---------- Made content board: horizontal lanes, fitted to the window's right edge ----------
// Settings live in this browser: card size, sort, details on/off, which lanes show, which are folded.
const BOARD_DEF = { size: 'm', sort: 'new', details: true, hidden: [], folded: [], layout: 'rail' };
const boardCfg = () => ({ ...BOARD_DEF, ...store.get('libBoard', {}) });
const setBoardCfg = patch => store.set('libBoard', { ...boardCfg(), ...patch });
const LANE_TONE = { idea: '#8fa3bf', made: '#e0a04f', ready: '#5fb3a1', scheduled: '#8f7fe0', posted: '#E0563F' };

function fitBoard(board) {
  const fit = () => {
    if (!board.isConnected) { removeEventListener('resize', fit); return; }
    const left = board.getBoundingClientRect().left;
    if (!left && !board.offsetParent) return;                       // folded away inside <details>
    board.style.width = Math.max(320, document.documentElement.clientWidth - left - 14) + 'px';
  };
  addEventListener('resize', fit);
  const det = board.closest('details'); if (det) det.addEventListener('toggle', () => requestAnimationFrame(fit));
  requestAnimationFrame(fit);
}

// Minimal podcast-style horizontal rail: ‹ › arrows (shown only when the rail overflows) + wheel-to-scroll.
// Reuses the .ch-railwrap / .ch-arrow / .ch-scroller chrome already styled for the Podcasts rails.
function railScroll(rail) {
  rail.classList.add('ch-scroller');
  const prev = h('button', { class: 'ch-arrow prev', type: 'button', 'aria-label': 'Scroll left', tabindex: '-1' }, '‹');
  const next = h('button', { class: 'ch-arrow next', type: 'button', 'aria-label': 'Scroll right', tabindex: '-1' }, '›');
  const wrap = h('div', { class: 'ch-railwrap' }, prev, rail, next);
  const page = dir => rail.scrollBy({ left: dir * Math.max(240, Math.round(rail.clientWidth * 0.85)), behavior: 'smooth' });
  prev.addEventListener('click', () => page(-1));
  next.addEventListener('click', () => page(1));
  const upd = () => {
    const max = rail.scrollWidth - rail.clientWidth - 2;
    prev.classList.toggle('on', max > 0 && rail.scrollLeft > 2);
    next.classList.toggle('on', max > 0 && rail.scrollLeft < max);
  };
  rail.addEventListener('scroll', upd, { passive: true });
  rail.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    const dom = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!dom) return;
    const max = rail.scrollWidth - rail.clientWidth; if (max <= 0) return;
    const atStart = rail.scrollLeft <= 0, atEnd = rail.scrollLeft >= max - 1;
    if ((dom < 0 && atStart) || (dom > 0 && atEnd)) return;   // let the page scroll at the ends
    e.preventDefault(); rail.scrollLeft += dom;
  }, { passive: false });
  requestAnimationFrame(upd); setTimeout(upd, 300); setTimeout(upd, 1200);
  if (window.ResizeObserver) { try { new ResizeObserver(upd).observe(rail); } catch (_) { } }
  return wrap;
}
// Make a card accept being dropped onto a target (lane or band) to change its status.
function dropZone(el, st, rerender) {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('over'); const id = e.dataTransfer.getData('text/evidara-item'); if (id) { Lib.update(id, { status: st }); rerender(); } });
  return el;
}

function renderBoard(board, bar, rerender) {
  const cfg = boardCfg();
  const seg = (key, opts) => h('div', { class: 'lb-seg', role: 'group' }, ...opts.map(([v, l, t]) =>
    h('button', { type: 'button', class: cfg[key] === v ? 'on' : '', title: t || l, onclick: () => { setBoardCfg({ [key]: v }); rerender(); } }, l)));
  bar.replaceChildren(
    h('span', { class: 'lb-lab' }, 'Cards'), seg('size', [['s', 'S', 'Compact'], ['m', 'M', 'Comfortable'], ['l', 'L', 'Roomy']]),
    h('span', { class: 'lb-lab' }, 'Layout'), seg('layout', [['lanes', 'Lanes', 'Columns, one per stage'], ['rail', 'Rail', 'One horizontal row of cards, like the Podcasts page'], ['rows', 'Rows', 'A horizontal row per stage']]),
    h('span', { class: 'lb-lab' }, 'Sort'), seg('sort', [['new', 'Newest'], ['old', 'Oldest'], ['when', 'Schedule']]),
    h('button', { type: 'button', class: 'lb-chip' + (cfg.details ? ' on' : ''), title: 'Show where each file is stored', onclick: () => { setBoardCfg({ details: !cfg.details }); rerender(); } }, 'Details'),
    h('span', { class: 'lb-lab' }, 'Show'),
    ...Lib.STATUSES.map(([st, label]) => h('button', { type: 'button', class: 'lb-chip' + (cfg.hidden.includes(st) ? '' : ' on'), style: `--tone:${LANE_TONE[st]}`,
      title: cfg.hidden.includes(st) ? `Show ${label}` : `Hide ${label}`,
      onclick: () => { setBoardCfg({ hidden: cfg.hidden.includes(st) ? cfg.hidden.filter(x => x !== st) : [...cfg.hidden, st] }); rerender(); } }, h('i', { class: 'lb-dot' }), label)));

  const items = Lib.all().filter(x => x.kind !== 'reading');
  const order = { new: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''), old: (a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''),
    when: (a, b) => (a.scheduledAt || '9').localeCompare(b.scheduledAt || '9') }[cfg.sort];
  board.dataset.size = cfg.size;
  board.dataset.layout = cfg.layout;

  // RAIL: every made card in one horizontal, podcast-style rail; the status pill on each card moves it between stages.
  if (cfg.layout === 'rail') {
    const mine = items.filter(x => !cfg.hidden.includes(x.status)).sort(order);
    const rail = h('div', { class: 'lb-rail' }, ...(mine.length
      ? mine.map(it => itemCard(it, rerender, cfg))
      : [h('div', { class: 'lb-empty' }, 'Nothing made yet — content you build in the studio appears here.')]));
    board.replaceChildren(railScroll(rail));
    return;
  }

  // ROWS: one full-width horizontal rail per stage, stacked; drop a card onto a row to move it there.
  if (cfg.layout === 'rows') {
    board.replaceChildren(...Lib.STATUSES.filter(([st]) => !cfg.hidden.includes(st)).map(([st, label]) => {
      const mine = items.filter(x => x.status === st).sort(order);
      const rail = h('div', { class: 'lb-rail' }, ...(mine.length
        ? mine.map(it => itemCard(it, rerender, cfg))
        : [h('div', { class: 'lb-empty' }, 'Drop cards here')]));
      return dropZone(h('section', { class: 'lb-band', style: `--tone:${LANE_TONE[st]}`, 'data-st': st },
        h('header', { class: 'lb-head' }, h('i', { class: 'lb-dot' }), h('span', { class: 'lb-name' }, label), h('span', { class: 'lb-count' }, String(mine.length))),
        railScroll(rail)), st, rerender);
    }));
    return;
  }

  // LANES (default): kanban columns, one per stage.
  board.replaceChildren(...Lib.STATUSES.filter(([st]) => !cfg.hidden.includes(st)).map(([st, label]) => {
    const mine = items.filter(x => x.status === st).sort(order);
    const folded = cfg.folded.includes(st);
    const lane = dropZone(h('section', { class: 'lb-lane' + (folded ? ' folded' : ''), style: `--tone:${LANE_TONE[st]}`, 'data-st': st },
      h('header', { class: 'lb-head' },
        h('i', { class: 'lb-dot' }), h('span', { class: 'lb-name' }, label), h('span', { class: 'lb-count' }, String(mine.length)),
        h('button', { type: 'button', class: 'lb-fold', title: folded ? 'Open lane' : 'Fold lane', 'aria-label': folded ? `Open ${label}` : `Fold ${label}`,
          onclick: () => { setBoardCfg({ folded: folded ? cfg.folded.filter(x => x !== st) : [...cfg.folded, st] }); rerender(); } }, folded ? '›' : '‹')),
      folded ? null : h('div', { class: 'lb-cards' }, ...(mine.length ? mine.map(it => itemCard(it, rerender, cfg)) : [h('div', { class: 'lb-empty' }, 'Drop cards here')]))), st, rerender);
    return lane;
  }));
}

function itemCard(it, rerender, cfg = boardCfg()) {
  const st = h('select', { class: 'lb-pill', 'aria-label': 'Status', title: 'Status' }, ...Lib.STATUSES.map(([k, l]) => h('option', { value: k, selected: k === it.status }, l)));
  st.addEventListener('change', () => { Lib.update(it.id, { status: st.value }); rerender(); });
  const plat = h('select', { class: 'lb-pill', 'aria-label': 'Evidara destination', title: 'Evidara destination' }, ...Object.entries(P.PLATFORMS).map(([k, p]) => h('option', { value: k, selected: k === (P.PLATFORMS[it.platform] ? it.platform : 'reel') }, p.name)));
  plat.addEventListener('change', () => Lib.update(it.id, { platform: plat.value }));
  const when = h('input', { class: 'lb-pill', type: 'datetime-local', 'aria-label': 'Schedule time', title: 'Schedule time', value: it.scheduledAt ? toLocalInput(it.scheduledAt) : '' });
  when.addEventListener('change', () => { Lib.update(it.id, { scheduledAt: when.value ? new Date(when.value).toISOString() : '', status: when.value && it.status !== 'posted' ? 'scheduled' : it.status }); rerender(); });
  const act = (label, title, fn, cls = '') => h('button', { type: 'button', class: 'lb-act ' + cls, title, onclick: fn }, label);
  const card = h('article', { class: 'lb-card', draggable: 'true' },
    h('div', { class: 'lb-meta' }, `${it.kind} · ${new Date(it.createdAt).toLocaleDateString()}`, it.scheduledAt ? h('span', { class: 'lb-when' }, ' · ' + new Date(it.scheduledAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })) : null),
    it.source ? h('a', { class: 'lb-title', href: `#paper/${encodeURIComponent(it.source)}`, title: it.title }, it.title) : h('div', { class: 'lb-title', title: it.title }, it.title),
    cfg.details && it.link ? h('div', { class: 'lb-store', title: `Stored: ${it.storage} · ${it.link}` }, `Stored: ${it.storage} · ${decodeURIComponent(it.link)}`) : null,
    h('div', { class: 'lb-row', role: 'toolbar', 'aria-label': 'Card options' },
      it.status !== 'posted' ? act('Push', it.fileKey ? 'Send the original file to Evidara (post now or schedule)' : 'No file stored: start an Evidara post draft from this card', async () => {
        if (it.fileKey) { const { postSheet } = await import('./mediastore.js'); return postSheet(it, rerender); }
        const id = await draftFromLibrary(it); Lib.update(it.id, { status: 'ready' }); location.hash = `#publish/${id}`; }, 'go') : null,
      it.fileKey ? act('Open', 'Open it as a page in Evidara', () => { location.hash = `#read/${encodeURIComponent(it.id)}`; }) : null,
      (it.prompt || it.script) ? act('Copy', 'Copy the prompt or script', () => copyText(it.prompt || it.script)) : null,
      st, plat, when,
      act('Delete', 'Delete this card', () => { if (confirm(`Delete “${(it.title || '').slice(0, 60)}”?`)) { Lib.remove(it.id); rerender(); } }, 'del')));
  card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/evidara-item', it.id); e.dataTransfer.effectAllowed = 'move'; card.classList.add('drag'); });
  card.addEventListener('dragend', () => card.classList.remove('drag'));
  // wheel over the options row scrolls it sideways
  const row = card.querySelector('.lb-row');
  row.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && row.scrollWidth > row.clientWidth) { row.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  return card;
}
function toLocalInput(iso) { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }

// ---------------- PROFILE ----------------
export function profilePage() {
  const u = user();
  if (online() && u?.profile) { const sp = u.profile; store.set('profile', { ...profile(), name: sp.name || u.name || '', domain: sp.domain || profile().domain, id: sp.member_id || '', audience: sp.audience || profile().audience, tone: sp.tone || profile().tone }); }
  else if (online() && u && !profile().name) store.set('profile', { ...profile(), name: u.name || '' });
  const pr = profile();
  const name = h('input', { type: 'text', value: pr.name, placeholder: 'Your name', 'aria-label': 'Name' });
  const dom = h('select', { 'aria-label': 'Domain' }, ...DOMAINS.map(([c, l]) => h('option', { value: c, selected: c === pr.domain }, `${l} (${c})`)));
  const aud = h('select', { 'aria-label': 'Audience' }, ...Object.entries(P.AUDIENCES).map(([k, l]) => h('option', { value: k, selected: k === pr.audience }, l)));
  const tone = h('select', { 'aria-label': 'Tone' }, ...Object.entries(P.TONES).map(([k, l]) => h('option', { value: k, selected: k === pr.tone }, l)));
  const idBox = h('div', {});
  const dname = code => domainByCode(code)?.[1] || code;
  // showId() with a preview domain live-reflects the domain you pick: the ID prefix changes to match it before you
  // even save. Online the server keeps the random suffix unique, so the preview shows the new prefix with a masked
  // suffix that is issued on Save; offline the full new ID is generated locally.
  const showId = (preview) => {
    const cur = profile();
    const curCode = cur.id ? cur.id.slice(0, 4) : '';
    if (preview && preview !== curCode) {
      const isOnline = online() && user();
      const previewId = isOnline ? `${preview}-••••••` : newId(preview);
      idBox.replaceChildren(h('div', {},
        h('span', { class: 'idbadge preview', style: 'font-size:22px' }, previewId),
        h('p', { class: 'meta' }, `New domain ${preview}: ${dname(preview)}. ${isOnline ? 'Your new ID is issued the moment you press Save — the server keeps the suffix unique.' : 'Press Save to issue this new ID.'}`),
        cur.id ? h('p', { class: 'meta' }, `Current ID: ${cur.id}`) : null));
      return;
    }
    idBox.replaceChildren(cur.id ? h('div', {}, h('span', { class: 'idbadge', style: 'font-size:22px' }, cur.id),
      h('p', { class: 'meta' }, `Domain ${cur.id.slice(0, 4)}: ${dname(cur.id.slice(0, 4))}. The last character is a check character that catches typos.`),
      h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => copyText(cur.id) }, 'Copy ID')))
      : h('p', { class: 'meta' }, 'No ID yet. Choose your domain and save.'));
  };
  dom.addEventListener('change', () => showId(dom.value));
  const save = async () => {
    if (online() && user()) {
      try {
        const r = await api('/me/profile', { method: 'PUT', body: { name: name.value.trim(), domain: dom.value, audience: aud.value, tone: tone.value, role_title: user().profile?.role_title || '', institution: user().profile?.institution || '', orcid: user().profile?.orcid || '' } });
        store.set('profile', { ...profile(), name: name.value.trim(), domain: dom.value, audience: aud.value, tone: tone.value, id: r.profile.member_id });
        await loadMe(true); showId(); toast('Saved to your Evidara account');
      } catch (e) { toast(e.message); }
      return;
    }
    const cur = profile();
    const changedDomain = cur.id && cur.id.slice(0, 4) !== dom.value;
    const next = { ...cur, name: name.value.trim(), domain: dom.value, audience: aud.value, tone: tone.value };
    if (!cur.id || changedDomain) next.id = newId(dom.value);
    store.set('profile', next); showId(); toast(changedDomain ? 'Saved. New ID issued for your new domain.' : 'Saved');
  };
  view.append(h('section', { class: 'section' },
    h('div', { class: 'kicker' }, 'Your account'), 
    h('h2', {}, 'Profile'),
    online() && user() ? h('div', { class: 'card acctcard' }, h('div', { class: 'rhead' }, h('div', {}, h('b', {}, user().name || user().email), h('div', { class: 'meta' }, user().email)),
        h('div', { class: 'row' }, user().admin ? h('span', { class: 'chip ok' }, 'Admin') : null, user().verified ? h('span', { class: 'chip ok' }, 'Verified member') : h('span', { class: 'chip warn' }, 'Not verified yet'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { await signOut(); location.hash = '#feed'; } }, 'Sign out')))) :
      online() ? h('div', { class: 'card acctcard' }, h('div', { class: 'rhead' }, h('b', {}, 'Sign in to keep your ID, library and verification on every device'), h('button', { class: 'btn small', type: 'button', onclick: openSignIn }, 'Sign in'))) : null,
    h('p', { class: 'sub' }, online() && user() ? 'Your domain sets your feed, your prompts and the first part of your Evidara ID, which the server keeps unique.' : 'Your domain sets your feed, your prompts and the first part of your Evidara ID. Saved in this browser until you sign in.'),
    h('div', { class: 'split' },
      h('div', { class: 'card' },
        h('div', { style: 'display:grid;gap:12px' },
          h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Healthcare domain', dom),
          h('label', { class: 'f' }, 'Main audience', aud), h('label', { class: 'f' }, 'Tone', tone)),
        h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', type: 'button', onclick: save }, 'Save'))),
      h('div', { class: 'card' }, h('h3', {}, 'Your Evidara ID'), idBox,
        h('p', { class: 'note' }, 'Format: DOMAIN-XXXXXC. For example CARD-7K3QX7 is a cardiology member. The domain code lets anyone browse people by specialty.')))));
  const pc = privacyCard(); if (pc) view.querySelector('.section')?.append(h('div', { style: 'margin-top:20px' }, pc));
  if (online() && user()) view.querySelector('.section')?.append(h('div', { style: 'margin-top:20px' }, passwordCard()), h('div', { style: 'margin-top:20px' }, dataCard()));
  view.querySelector('.section')?.append(h('div', { class: 'row', style: 'margin-top:20px' }, h('a', { class: 'btn', href: '#publish' }, 'Publish a post'), h('a', { class: 'btn ghost', href: '#people' }, 'People directory'), h('a', { class: 'btn ghost', href: '#library' }, 'My Library'), user()?.admin ? h('a', { class: 'btn ghost', href: '#admin' }, 'Admin portal') : null, h('a', { class: 'btn ghost', href: '#report' }, 'Report & help'), h('a', { class: 'btn ghost', href: '#terms' }, 'Terms'),
    online() && user() ? h('button', { class: 'btn ghost danger', type: 'button', onclick: async () => { if (!confirm('Sign out of your Evidara account on this device?')) return; await signOut(); location.hash = '#feed'; } }, 'Sign out') : null,
    online() && user() ? h('button', { class: 'btn ghost danger', type: 'button', title: 'For shared or public computers', onclick: async () => { if (!confirm('Sign out and clear this device?\n\nThis removes everything Evidara keeps in this browser: your library copy, notes, reading history, AI conversations, drafts and settings. Download anything you need first (History and Library have export buttons). Your account and anything saved to your account are not affected.')) return; (await import('./backend.js')).signOutAndClear(); } }, 'Sign out & clear this device') : null), h('div', { style: 'margin-top:20px' }, verificationCard()));
  // App & updates: Evidara refreshes itself automatically (on focus, every few minutes, and weekly), but this is the
  // manual escape hatch if a browser is ever stuck on an old build — a feature not loading, stale styling. It clears
  // this browser's cached copy and reloads the latest version; the library, profile and drafts are kept.
  view.querySelector('.section')?.append(h('div', { class: 'card', style: 'margin-top:20px' },
    h('h3', {}, 'App & updates'),
    h('p', { class: 'meta' }, 'Evidara updates itself automatically. If a page looks out of date or a feature will not load, clear this browser\u2019s cached copy and reload the newest version. Your library, profile and drafts are kept.'),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { toast('Clearing cache and reloading\u2026'); await clearSiteCache(); } }, 'Clear cache & reload'))));
  showId();
}

// Your data: a copy of everything the account holds (server-side export) and a tracked deletion request.
// Deletion goes through the help desk on purpose: published work has citable Evidara IDs, so a person reviews it.
// Sign-in password: lets a member (including one who joined with Google) sign in with their Evidara ID or email.
function passwordCard() {
  const card = h('div', { class: 'card' }, h('h3', {}, 'Sign-in password'), h('p', { class: 'meta' }, 'Checking…'));
  import('./backend.js').then(B => B.passwordState()).then(st => {
    const cur = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Current password', 'aria-label': 'Current password' });
    const nw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'New password (8+ characters)', 'aria-label': 'New password', minlength: 8 });
    const nw2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Repeat the new password', 'aria-label': 'Repeat the new password' });
    const out = h('div', { role: 'status', 'aria-live': 'polite' });
    const go = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      if (nw.value.length < 8) { toast('Use at least 8 characters'); return; }
      if (nw.value !== nw2.value) { toast('The two new passwords do not match'); return; }
      go.disabled = true;
      try {
        const r = await (await import('./backend.js')).setPassword({ password: nw.value, current: cur.value });
        cur.value = nw.value = nw2.value = '';
        out.replaceChildren(h('p', { class: 'note' }, r.changed ? 'Password changed. Other devices were signed out.' : 'Password set.',
          r.memberId ? [' You can now sign in with ', h('b', {}, r.memberId), ' or your email.'] : ' You can now sign in with your email.'),
          h('p', { class: 'note bad' }, 'Save this recovery code somewhere safe. It is the only way to reset the password, and you will not see it again:'),
          h('div', { class: 'reccode' }, r.recoveryCode), h('button', { class: 'btn small ghost', type: 'button', onclick: () => copyText(r.recoveryCode) }, 'Copy code'));
      } catch (e) { toast(e.message); }
      go.disabled = false;
    } }, st.hasPassword ? 'Change password' : 'Set password');
    card.replaceChildren(h('h3', {}, 'Sign-in password'),
      h('p', { class: 'meta' }, st.hasPassword ? 'You can sign in with ' : 'Set a password to sign in with ', st.memberId ? h('b', {}, st.memberId) : 'your Evidara ID', ' (your Evidara ID) or your email, as well as with Google.'),
      h('div', { style: 'display:grid;gap:8px;max-width:380px;margin:8px 0' }, st.hasPassword ? cur : null, nw, nw2), h('div', { class: 'row' }, go), out);
  }).catch(e => card.replaceChildren(h('h3', {}, 'Sign-in password'), h('p', { class: 'meta' }, e.message || 'Not available right now.')));
  return card;
}
function dataCard() {
  const out = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
  const dl = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    dl.disabled = true; out.textContent = 'Gathering your data…';
    try {
      const d = await api('/me/export');
      download('evidara-my-data-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(d, null, 2), 'application/json');
      out.textContent = 'Downloaded. Open it in any text editor; it is plain JSON.';
    } catch (e) { out.textContent = /not found|404/i.test(e.message || '') ? 'Data export is being switched on. Please try again later today.' : (e.message || 'Could not export right now. Try again in a minute.'); }
    dl.disabled = false;
  } }, 'Download my data');
  const del = h('button', { class: 'btn small ghost danger', type: 'button', onclick: async () => {
    if (!confirm('Ask Evidara to delete your account? A member of the team will confirm by message before anything is removed. Your profile, posts, comments, messages, reviews, notes, credits and uploaded files are deleted. Grey literature already published with an Evidara ID stays public so citations keep working, but your name and IDs are removed from it. You can download your data first.')) return;
    del.disabled = true;
    try {
      const r = await api('/tickets', { method: 'POST', body: { kind: 'account', subject: 'Account deletion request', text: 'Please delete my Evidara account and the personal data linked to it.', page: '#profile' } });
      out.textContent = 'Request sent (reference ' + String(r.id || '').slice(0, 8) + '). Track it under Report & help.';
    } catch (e) { out.textContent = e.message || 'Could not send the request.'; del.disabled = false; }
  } }, 'Request account deletion');
  return h('div', { class: 'card' }, h('h3', {}, 'Your data'),
    h('p', { class: 'note' }, 'Download a copy of what Evidara holds about your account: profile, library, posts, comments, messages you sent, reviews, credits and requests. Password hashes and sign-in tokens are never included. If you delete your account, grey literature you already published stays public (it has a citable Evidara ID) with your name removed.'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, dl, del), out);
}
