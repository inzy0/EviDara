// Profile dashboard (Instagram-style header + LinkedIn-style About), member posts (image / reel / thought / study review),
// post viewer, create-post sheet and Edit profile.
import { h, store, toast, copyText, linkify } from './util.js';
export { linkify };
import { icon } from './icons.js';
import { domainByCode, validOrcid } from './ids.js';
import { getArticle, keyOf } from './api.js';
import { online, user, api, loadMe, openSignIn, requireVerified, requireSignedIn, uploadMedia } from './backend.js';
import { driveReady, uploadToDrive, driveImage, driveVideoEmbed, driveOpen, prewarmDrive } from './gdrive.js';
import { toggleLike, refreshLikeCounts } from './feed.js';
import { studyRow, refList, angleCallout, opinionPanel } from './briefs.js';
import { captionEl, formatCaption, mdToolbar } from './richtext.js';
import { coverLayer, openCoverEditor } from './profilecover.js';

const view = document.getElementById('view');
const initials = n => String(n || '?').split(/[\s@]+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
// Documents: only strong patient identifiers block (papers are full of ordinary dates and author phone numbers).
const PATIENT_DOC = [/\b\d{4}\s\d{4}\s\d{4}\b/, /\b(MRN|UHID|IP ?No\.?|OPD ?No\.?|Hospital ?No\.?)\s*[:#]?\s*\d/i];
const PATIENT = [/\b\d{4}\s?\d{4}\s?\d{4}\b/, /\b(MRN|UHID|IP ?No|OPD ?No)\b/i, /\b(DOB|date of birth)\b/i, /\b\d{2}[\/-]\d{2}[\/-](19|20)\d{2}\b/, /\b[6-9]\d{9}\b/];
const KIND = { image: 'Post', reel: 'Reel', thought: 'Thought & idea', review: 'Study review', podcast: 'Podcast' };
const MEDIA_LIMIT = { audio: 100e6, video: 80e6 }; // 100 MB audio, 80 MB video/reels (uploaded to the member's Google Drive)
const DOC_ICON = m => /pdf/.test(m) ? '📕' : /word|msword/.test(m) ? '📘' : /presentation|powerpoint/.test(m) ? '📙' : /sheet|excel|csv/.test(m) ? '📗' : /image/.test(m) ? '🖼️' : '📄';
const fmtSize = n => !n ? '' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
export function docCard(m) {
  const ext = (m.name || '').split('.').pop().toUpperCase().slice(0, 5);
  return h('a', { class: 'doccard', href: m.src || '#', target: '_blank', rel: 'noopener noreferrer', title: 'Open ' + (m.name || 'document') },
    h('span', { class: 'doc-ic' }, DOC_ICON(m.mime || '')), h('span', { class: 'doc-t' }, h('b', {}, m.name || 'Document'), h('span', { class: 'meta' }, [ext, fmtSize(m.size)].filter(Boolean).join(' · '))), h('span', { class: 'doc-go' }, 'Open ↗'));
}
const avatarSrc = a => !a ? null : a.startsWith('drive:') ? driveImage(a.slice(6), 400) : a;
function avatarEl(p, cls = 'av xl') { const s = avatarSrc(p.avatar); return s ? h('img', { class: cls + ' avimg', src: s, alt: '', referrerpolicy: 'no-referrer' }) : h('span', { class: cls }, initials(p.name)); }

// Safe text with clickable links (text nodes + <a>, never innerHTML)
export function mediaEl(m, { thumb = false } = {}) {
  if (m.type === 'image') return h('img', { src: m.src, alt: m.alt || '', loading: 'lazy' });
  if (m.type === 'audio') return thumb ? h('div', { class: 'cp-docthumb' }, '🎧', h('small', {}, m.name || 'Audio')) : h('audio', { class: 'audioplayer', controls: true, preload: 'metadata', src: m.src || m.dataUrl });
  if (m.type === 'video') return thumb ? h('video', { class: 'cp-vthumb', src: m.src || m.dataUrl, muted: true, preload: 'metadata', playsinline: true }) : h('video', { class: 'videoplayer', controls: true, preload: 'metadata', src: m.src || m.dataUrl });
  if (m.type === 'drive') {
    if (/^video\//.test(m.mime)) return thumb ? h('img', { src: driveImage(m.id, 600), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('iframe', { src: driveVideoEmbed(m.id), allow: 'autoplay; fullscreen', allowfullscreen: true, title: m.name || 'Video', loading: 'lazy' });
    if (/^image\//.test(m.mime)) return h('img', { src: driveImage(m.id, thumb ? 600 : 1600), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    if (/^audio\//.test(m.mime)) return thumb ? h('div', { class: 'cp-docthumb' }, '🎧', h('small', {}, m.name || 'Audio')) : h('iframe', { class: 'audioframe', src: driveVideoEmbed(m.id), allow: 'autoplay', title: m.name || 'Audio', loading: 'lazy' });
    return h('a', { class: 'btn small ghost', href: driveOpen(m.id), target: '_blank', rel: 'noopener noreferrer' }, `Open ${m.name || 'file'} ↗`);
  }
  if (m.type === 'file') return docCard(m);
  if (m.type === 'youtube') return thumb ? h('img', { src: `https://i.ytimg.com/vi/${m.id}/hqdefault.jpg`, alt: '', loading: 'lazy' }) : h('iframe', { src: `https://www.youtube-nocookie.com/embed/${m.id}`, allow: 'fullscreen; picture-in-picture', allowfullscreen: true, title: 'Video', loading: 'lazy' });
  return h('span', {});
}
export function musicEl(mu) {
  if (!mu) return null;
  const src = mu.provider === 'spotify' ? `https://open.spotify.com/embed/${mu.kind}/${mu.id}` : mu.provider === 'youtube' ? `https://www.youtube-nocookie.com/embed/${mu.id}` : `https://w.soundcloud.com/player/?url=${encodeURIComponent(mu.url)}&visual=false`;
  return h('div', { class: 'music' }, h('div', { class: 'meta' }, '', mu.title || 'Attached music'), h('iframe', { src, height: mu.provider === 'spotify' ? 80 : 120, allow: 'encrypted-media; autoplay', loading: 'lazy', title: 'Music' }));
}

// ---------- dashboard ----------
export async function dashboard(memberId) {
  view.replaceChildren(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Loading profile…'));
  let d;
  try { d = await api('/u/' + encodeURIComponent(memberId)); } catch (e) { view.replaceChildren(h('div', { class: 'empty' }, e.message)); return; }
  const p = d.profile, me = d.viewer.me, u = user();
  let tab = 'posts';
  const grid = h('div', { class: 'pgrid' });
  const tabs = h('div', { class: 'ptabs' });
  const counts = d.stats.kinds || {};
  const TABS = [['posts', 'Posts', 'explore'], ['reels', 'Reels', 'reels'], ['thoughts', 'Thoughts', 'chat'], ['reviews', 'Reviews', 'studio'], ['pubs', 'Publications', 'pdf'], ['about', 'About', 'profile']];
  const drawTabs = () => tabs.replaceChildren(...TABS.map(([k, l, ic]) => h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: () => { tab = k; drawTabs(); drawGrid(); } }, icon(ic, 16), ' ', l)));
  const tile = x => {
    const cover = x.media.find(m => m.type) || null;
    const el = h('button', { type: 'button', class: `ptile k-${x.kind}`, onclick: () => openPost(x.id) },
      cover ? mediaEl(cover, { thumb: true }) : h('div', { class: 'ptxt' }, x.kind === 'review' ? h('div', { class: 'stars' }, '★'.repeat(x.rating || 0) + '☆'.repeat(5 - (x.rating || 0))) : null, h('p', {}, (x.caption || '').slice(0, 160)), x.paperTitle ? h('small', {}, x.paperTitle.slice(0, 80)) : null),
      h('span', { class: 'pbadge' }, x.kind === 'reel' ? icon('reels', 16) : x.media.length > 1 ? icon('queue', 16) : null), x.ev ? h('span', { class: 'evmark', title: 'Verified & liked by Evidara' }, 'EV') : null,
      x.music ? h('span', { class: 'mbadge' }, '♫') : null, x.scheduled ? h('span', { class: 'schedtag' }, `Scheduled · ${new Date(x.at).toLocaleDateString()}`) : null);
    return el;
  };
  function drawGrid() {
    grid.className = 'pgrid';
    if (tab === 'about') { grid.className = 'pabout'; grid.replaceChildren(...aboutSections(d)); return; }
    if (tab === 'pubs') { grid.className = 'pabout'; grid.replaceChildren(h('div', { class: 'card' }, h('h3', {}, 'Publications on Evidara'), ...(d.publications.length ? d.publications.map(x => h('div', { class: 'vrow' }, h('a', { href: `#post/${encodeURIComponent(x.id)}` }, x.title), h('div', { class: 'meta' }, `${x.articleId || 'Community'} · ${new Date(x.at).toLocaleDateString()}`, x.ev ? ' · ' : '', x.ev ? h('span', { class: 'evmark inline' }, 'EV') : ''))) : [h('div', { class: 'meta' }, 'No publications yet.')])), researchCard(p)); return; }
    const want = { posts: x => true, reels: x => x.kind === 'reel', thoughts: x => x.kind === 'thought', reviews: x => x.kind === 'review' }[tab];
    const list = d.posts.filter(want);
    grid.replaceChildren(...(list.length ? list.map(tile) : [h('div', { class: 'empty pempty' }, me ? 'Share your first post: an idea, a study you\'re working on, a reel or a review.' : 'Nothing here yet.')]));
  }
  const follow = h('button', { class: 'btn' + (d.viewer.following ? ' ghost' : ''), type: 'button', onclick: async () => {
    if (!requireSignedIn('follow members')) return;
    try { const r = await api('/follows/' + encodeURIComponent('m:' + p.id), { method: 'POST', body: { name: p.name } }); d.viewer.following = r.following; d.stats.followers += r.following ? 1 : -1; follow.textContent = r.following ? 'Following' : 'Follow'; follow.classList.toggle('ghost', r.following); statsEl.replaceChildren(...stats()); } catch (e) { toast(e.message); }
  } }, d.viewer.following ? 'Following' : 'Follow');
  const stats = () => [['posts', d.stats.posts, 'posts'], ['followers', d.stats.followers, 'followers'], ['following', d.stats.following, 'following'], ['pubs', d.stats.publications, 'publications'], ['credits', d.stats.credits || 0, 'credits']].map(([, n, l]) => h('span', {}, h('b', {}, String(n)), ' ', l));
  const statsEl = h('div', { class: 'pstats' }, ...stats());
  const hl = p.highlights?.length ? h('div', { class: 'phl' }, ...p.highlights.map(x => h('button', { type: 'button', class: 'hlitem', onclick: () => sheet(x.title, h('p', { class: 'hltext' }, linkify(x.text))) }, h('span', { class: 'hlring' }, x.title.slice(0, 2).toUpperCase()), h('span', { class: 'hlt' }, x.title)))) : null;
  view.replaceChildren(h('section', { class: 'pdash' },
    h('header', { class: 'phero' }, h('div', { class: 'pav' }, avatarEl(p)),
      h('div', { class: 'pmain' },
        h('div', { class: 'prow1' }, h('h1', {}, p.name), p.verified ? h('span', { class: 'vtick', title: 'Verified member' }, icon('check', 14)) : null, p.admin ? h('span', { class: 'chip ok' }, 'Admin') : null,
          d.stats.evStars ? h('span', { class: 'evmark inline', title: `${d.stats.evStars} post(s) verified & liked by Evidara` }, `EV ×${d.stats.evStars}`) : null),
        h('div', { class: 'meta pmeta' }, p.id !== 'admin' ? idChip(p.id) : null, (p.id !== 'admin' && p.headline) ? h('span', { class: 'pmeta-sep' }, ' · ') : null, p.headline ? h('span', {}, p.headline) : null),
        statsEl,
        h('div', { class: 'pbio' }, p.role ? h('div', { class: 'meta' }, [p.role, p.institution].filter(Boolean).join(' · ')) : null, p.bio ? h('p', {}, linkify(p.bio)) : null,
          p.niche?.length ? h('div', { class: 'chips' }, ...p.niche.map(n => h('span', { class: 'chip' }, n))) : null,
          p.website ? h('a', { class: 'plink', href: p.website, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 14), ' ', p.website.replace(/^https?:\/\//, '').slice(0, 60)) : null),
        h('div', { class: 'row pbtns' },
          me ? h('a', { class: 'btn ghost', href: '#profile/edit' }, 'Edit profile') : follow,
          me ? h('button', { class: 'btn', type: 'button', onclick: () => createPost(() => dashboard(memberId)) }, '+ New post') : h('a', { class: 'btn ghost', href: `#messages/${encodeURIComponent(p.id)}` }, 'Message'),
          h('button', { class: 'btn ghost', type: 'button', onclick: () => copyText(`${location.origin}${location.pathname}#u/${encodeURIComponent(p.id)}`) }, 'Share profile'),
          !me && p.id !== 'admin' ? h('a', { class: 'btn ghost', href: `#member/${encodeURIComponent(p.id)}` }, 'Contact') : null))),
    hl, tabs, grid));
  // Cover: the header and highlights sit on a cover layer (image or video) the owner can set from the header itself.
  const coverWrap = h('div', { class: 'pcoverwrap' + (p.cover?.src ? ' has-cover' : '') }, coverLayer(p.cover));
  const coverBtn = me ? h('button', { class: 'pcover-edit', type: 'button', 'aria-label': p.cover?.src ? 'Change the profile cover' : 'Add a profile cover image or video', onclick: () => openCoverEditor(p.cover, coverWrap, sheet, c => { p.cover = c; coverBtn.lastChild.textContent = c ? 'Change cover' : 'Add cover'; }) }, icon('studio', 15), h('span', {}, p.cover?.src ? 'Change cover' : 'Add cover')) : null;
  const hero = view.querySelector('.pdash > .phero');
  hero.before(coverWrap); coverWrap.append(...[hero, hl, coverBtn].filter(Boolean));
  drawTabs(); drawGrid();
}

// The member's Evidara ID, as a bold, highlighted chip: one click copies it and opens quick-search pre-filled with it.
function idChip(id) {
  return h('button', { class: 'idchip', type: 'button', title: 'Copy this Evidara ID and search it', 'aria-label': `Evidara ID ${id} — copy and search` },
    h('span', { class: 'idchip-t' }, id), h('span', { class: 'idchip-ico', 'aria-hidden': 'true' }, icon('search', 13)));
}
// Delegated handler (survives re-renders): click an .idchip → copy + open the palette with the ID.
if (!window.__evIdChip) {
  window.__evIdChip = true;
  document.addEventListener('click', e => {
    const b = e.target.closest?.('.idchip'); if (!b) return;
    const id = b.querySelector('.idchip-t')?.textContent?.trim(); if (!id) return;
    copyText(id);
    import('./palette.js').then(P => P.openPalette(id)).catch(() => { location.hash = `#id/${encodeURIComponent(id)}`; });
  });
}

function researchCard(p) {
  const box = h('div', { class: 'card' }, h('h3', {}, 'Research (ORCID)'), h('div', { class: 'meta' }, p.orcid ? 'Loading works…' : 'Add your ORCID iD in Edit profile to show your research here.'));
  if (p.orcid && validOrcid(p.orcid)) {
    import('./api.js').then(m => fetch(m.oaUrl(`https://api.openalex.org/works?filter=author.orcid:${p.orcid}&sort=cited_by_count:desc&per-page=12&select=display_name,doi,publication_year,cited_by_count,primary_location`))).then(r => r.json()).then(j => {
      const ws = j.results || [];
      box.replaceChildren(h('h3', {}, `Research (${j.meta?.count || ws.length} works · ORCID)`), ...(ws.length ? ws.map(w => h('div', { class: 'vrow' },
        w.doi ? h('a', { href: `#paper/${encodeURIComponent(w.doi.replace('https://doi.org/', ''))}` }, w.display_name) : h('span', {}, w.display_name),
        h('div', { class: 'meta' }, `${w.primary_location?.source?.display_name || ''} · ${w.publication_year} · cited ${w.cited_by_count}`))) : [h('div', { class: 'meta' }, 'No works found for this ORCID in OpenAlex.')]),
        h('a', { class: 'btn small ghost', href: `https://orcid.org/${p.orcid}`, target: '_blank', rel: 'noopener noreferrer' }, 'ORCID profile ↗'));
    }).catch(() => box.replaceChildren(h('h3', {}, 'Research'), h('div', { class: 'meta' }, 'Could not load works right now.')));
  }
  return box;
}

function aboutSections(d) {
  const p = d.profile, cv = d.cv || {};
  const sec = (title, items, render) => h('div', { class: 'card lsec' }, h('h3', {}, title), ...(items?.length ? items.map(render) : [h('div', { class: 'meta' }, 'Nothing added yet.')]));
  const span = (a, b) => [a, b || (a ? 'Present' : '')].filter(Boolean).join(' – ');
  return [
    h('div', { class: 'card lsec' }, h('h3', {}, 'About'), p.bio ? h('p', {}, linkify(p.bio)) : h('div', { class: 'meta' }, 'No bio yet.'),
      h('div', { class: 'chips' }, p.domain ? h('span', { class: 'chip' }, domainByCode(p.domain)?.[1] || p.domain) : null, ...(p.niche || []).map(n => h('span', { class: 'chip' }, n))),
      cv.location ? h('div', { class: 'meta', style: 'margin-top:8px' }, '', [cv.location.city, cv.location.country].filter(Boolean).join(', ')) : null,
      cv.linkedin ? h('a', { class: 'btn small ghost', style: 'margin-top:8px', href: cv.linkedin, target: '_blank', rel: 'noopener noreferrer' }, 'LinkedIn profile ↗') : null),
    sec('Experience · pathway', cv.experience, x => h('div', { class: 'litem' }, h('span', { class: 'lico' }, icon('studio', 18)), h('div', {}, h('b', {}, x.title), h('div', {}, x.org), h('div', { class: 'meta' }, [span(x.start, x.end), x.place].filter(Boolean).join(' · ')), x.desc ? h('p', {}, linkify(x.desc)) : null))),
    sec('Education', cv.education, x => h('div', { class: 'litem' }, h('span', { class: 'lico' }, icon('library', 18)), h('div', {}, h('b', {}, x.school), h('div', {}, [x.degree, x.field].filter(Boolean).join(', ')), h('div', { class: 'meta' }, span(x.start, x.end)), x.desc ? h('p', {}, x.desc) : null))),
    sec('Licences & certifications', cv.certifications, x => h('div', { class: 'litem' }, h('span', { class: 'lico' }, icon('check', 18)), h('div', {}, h('b', {}, x.name), h('div', {}, x.issuer), h('div', { class: 'meta' }, x.date), x.url ? h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, 'Show credential ↗') : null))),
    sec('Honours & achievements', cv.achievements, x => h('div', { class: 'litem' }, h('span', { class: 'lico' }, '🏆'), h('div', {}, h('b', {}, x.title), h('div', {}, x.issuer), h('div', { class: 'meta' }, x.date), x.desc ? h('p', {}, x.desc) : null))),
    h('div', { class: 'card lsec' }, h('h3', {}, 'Skills'), cv.skills?.length ? h('div', { class: 'chips' }, ...cv.skills.map(s => h('span', { class: 'chip' }, s))) : h('div', { class: 'meta' }, 'Nothing added yet.')),
    researchCard(p),
  ];
}

// ---------- sheet (modal) ----------
export function sheet(title, ...content) {
  const close = () => { m.classList.add('out'); setTimeout(() => m.remove(), 250); removeEventListener('keydown', esc); };
  // User-initiated closes (backdrop, Esc, ×) ask the sheet's guard first, so unsaved work is never thrown away by a stray click.
  const userClose = () => { if (m.__guard && !m.__guard()) return; close(); };
  const esc = e => { if (e.key === 'Escape' && document.body.lastElementChild === m) userClose(); };
  let downOnBackdrop = false;
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: e => { if (e.target === m && downOnBackdrop) userClose(); downOnBackdrop = false; } },
    h('div', { class: 'modal-card glass sheet' }, h('div', { class: 'rhead' }, h('h2', {}, title), h('button', { class: 'iconbtn sm', type: 'button', 'aria-label': 'Close', onclick: userClose }, icon('close', 16))), ...content));
  m.addEventListener('pointerdown', e => { downOnBackdrop = e.target === m; });
  addEventListener('keydown', esc); document.body.append(m);
  close.el = m;
  return close;
}

// ---------- post viewer ----------
// Make a post safe to render whatever shape the backend returns (older rows may miss fields).
function normPost(x) {
  if (!x || typeof x !== 'object') return null;
  return { ...x, media: Array.isArray(x.media) ? x.media.filter(m => m && m.type) : [], caption: x.caption || '', tags: Array.isArray(x.tags) ? x.tags : [], author: x.author || {}, kind: x.kind || 'image' };
}
export async function openPost(id) {
  let x;
  try { x = normPost((await api('/mposts/' + encodeURIComponent(id))).post); } catch (e) { toast(e.message || 'Could not open this post'); return; }
  if (!x) { toast('This post is no longer available'); return; }
  let close; let body;
  try { body = postView(x, () => close && close()); } catch (e) { console.error(e); toast('Could not display this post'); return; }
  close = sheet(KIND[x.kind] || 'Post', body);
}
export async function postRoute([id]) {
  if (!online()) { view.replaceChildren(h('div', { class: 'empty' }, 'Member posts need Evidara accounts.')); return; }
  try { const x = normPost((await api('/mposts/' + encodeURIComponent(id))).post); if (!x) throw new Error('This post is no longer available'); view.replaceChildren(h('section', { class: 'section narrow' }, h('div', { class: 'card' }, postView(x)))); } catch (e) { view.replaceChildren(h('div', { class: 'empty' }, e.message)); }
}
function postView(x, onClose) {
  const u = user();
  const a = x.author || {};
  let i = 0;
  const stage = h('div', { class: 'pv-stage' });
  const draw = () => { stage.replaceChildren(mediaEl(x.media[i]), x.media.length > 1 ? h('div', { class: 'pv-dots' }, ...x.media.map((_, j) => h('span', { class: j === i ? 'on' : '' }))) : null,
    x.media.length > 1 ? h('button', { class: 'vis-nav prev', type: 'button', 'aria-label': 'Previous', onclick: () => { i = (i - 1 + x.media.length) % x.media.length; draw(); } }, '‹') : null,
    x.media.length > 1 ? h('button', { class: 'vis-nav next', type: 'button', 'aria-label': 'Next', onclick: () => { i = (i + 1) % x.media.length; draw(); } }, '›') : null); };
  if (x.media.length) draw();
  const likeB = h('button', { class: 'act', type: 'button', dataset: { like: 'mp:' + x.id }, onclick: () => toggleLike('mp:' + x.id, likeB) }, icon('heart', 18), h('span', {}, 'Like'));
  const comments = h('div', { class: 'pv-comments' });
  const loadC = async () => { try { const cs = (await api('/threads/' + encodeURIComponent('mp:' + x.id))).comments || []; comments.replaceChildren(...cs.map(c => h('div', { class: 'pvc' }, h('a', { href: c.memberId ? `#u/${encodeURIComponent(c.memberId)}` : '#' }, h('b', {}, c.name || 'Member')), ' ', linkify(c.text), h('div', { class: 'meta' }, new Date(c.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }))))); } catch { /* none */ } };
  const cin = h('input', { type: 'text', placeholder: 'Add a comment… (no patient details)', 'aria-label': 'Comment', maxlength: 2000 });
  const sendC = async () => { const t = cin.value.trim(); if (!t) return; if (!requireVerified('comment')) return; if (PATIENT.some(re => re.test(t))) { toast('Remove patient details first'); return; } try { await api('/threads/' + encodeURIComponent('mp:' + x.id), { method: 'POST', body: { text: t, kind: 'comment' } }); cin.value = ''; loadC(); } catch (e) { toast(e.message); } };
  cin.addEventListener('keydown', e => { if (e.key === 'Enter') sendC(); });
  setTimeout(() => { refreshLikeCounts(stage.parentElement || document); loadC(); }, 0);
  return h('article', { class: 'pview' + (x.media.length ? '' : ' textonly') },
    x.media.length ? stage : null,
    h('div', { class: 'pv-side' },
      h('a', { class: 'pv-author', href: `#u/${encodeURIComponent(a.id || '')}`, onclick: () => onClose?.() }, avatarEl(a, 'av lg'), h('span', {}, h('b', {}, a.name || 'Member'), a.verified ? h('span', { class: 'vtick sm' }, icon('check', 10)) : null, h('div', { class: 'meta' }, `${KIND[x.kind]} · ${new Date(x.at).toLocaleDateString()}`))),
      x.ev ? h('div', { class: 'evbanner' }, h('span', { class: 'evmark inline' }, 'EV'), ' Verified & liked by Evidara') : null,
      x.kind === 'review' ? h('div', { class: 'pv-review' }, h('div', { class: 'stars big' }, '★'.repeat(x.rating || 0) + '☆'.repeat(5 - (x.rating || 0))), x.paperKey ? h('a', { href: `#paper/${encodeURIComponent(x.paperKey)}`, onclick: () => onClose?.() }, x.paperTitle || x.paperKey) : null, h('div', { class: 'meta' }, 'Personal opinion of the author')) : null,
      x.caption ? h('div', { class: 'pv-cap cap' }, ...formatCaption(x.caption)) : null,
      postExtra(x),
      x.tags?.length ? h('div', { class: 'chips' }, ...x.tags.map(t => h('span', { class: 'chip' }, '#' + t))) : null,
      musicEl(x.music),
      h('div', { class: 'actions' }, likeB, h('button', { class: 'act', type: 'button', onclick: () => copyText(`${location.origin}${location.pathname}#mp/${x.id}`) }, icon('share', 18), h('span', {}, 'Share')),
        u?.perms?.includes('ev') ? h('button', { class: 'act' + (x.ev ? ' on' : ''), type: 'button', title: 'EV mark: verified & liked by Evidara', onclick: async e => { try { const r = await api('/admin/ev', { method: 'POST', body: { target: 'mp:' + x.id, on: !x.ev } }); x.ev = r.on; e.currentTarget.classList.toggle('on', r.on); toast(r.on ? 'EV mark added' : 'EV mark removed'); } catch (er) { toast(er.message); } } }, h('span', { class: 'evmark inline' }, 'EV'), h('span', {}, 'Star')) : null,
        u && a.id !== u.profile?.member_id ? h('button', { class: 'act', type: 'button', onclick: () => import('./help.js').then(m => m.openReport({ kind: 'content', target: `post mp:${x.id} by ${a.name || ''} (${a.id || ''})` })) }, icon('info', 16), h('span', {}, 'Report')) : null,
        (u && (u.perms?.includes('moderate') || a.id === u.profile?.member_id)) ? h('button', { class: 'act', type: 'button', onclick: () => openPostEdit(x, () => { const root = stage.parentElement || document; const cap = root.querySelector('.pv-cap'); if (cap) cap.replaceChildren(...formatCaption(x.caption)); const chips = root.querySelector('.chips'); if (chips) chips.replaceChildren(...(x.tags || []).map(t => h('span', { class: 'chip' }, '#' + t))); }) }, '✎', h('span', {}, 'Edit')) : null,
        (u && (u.perms?.includes('moderate') || a.id === u.profile?.member_id)) ? h('button', { class: 'act', type: 'button', onclick: async () => { const own = a.id === u.profile?.member_id; let reason = ''; if (own) { if (!confirm('Delete this post?')) return; } else { reason = prompt('Reason sent to the member for removing this post:', 'It did not follow the Evidara community rules.'); if (reason === null) return; } try { await api('/mposts/' + x.id + (reason ? '?reason=' + encodeURIComponent(reason) : ''), { method: 'DELETE' }); toast('Deleted'); onClose?.(); if (location.hash.startsWith('#u/') || location.hash.startsWith('#profile')) dispatchEvent(new HashChangeEvent('hashchange')); } catch (er) { toast(er.message); } } }, icon('close', 16), h('span', {}, 'Delete')) : null),
      comments, h('div', { class: 'row pv-cin' }, cin, h('button', { class: 'btn small', type: 'button', onclick: sendC }, 'Post'))));
}

// Author (or a moderator) edits their own post: caption + #tags, plus the brief-style framing
// (title, summary, angle, references, take, idea). Attached media and any linked study stay locked.
export function canEditPost(x) { const u = user(); const a = x.author || {}; return !!u && (a.id === u.profile?.member_id || u.perms?.includes('moderate')); }
export function openPostEdit(x, onDone) {
  if (!canEditPost(x)) { toast('You can only edit your own posts'); return; }
  const cap = h('textarea', { rows: 5, maxlength: 2200, placeholder: 'Your caption. Add #tags.' }); cap.value = x.caption || '';
  const tagsIn = h('input', { type: 'text', placeholder: 'extra tags, comma or space separated' }); tagsIn.value = (x.tags || []).join(' ');
  const framing = framingEditor(x.extra || {});
  const err = h('div', { class: 'meta', style: 'color:var(--danger,#d4453b)' });
  const save = h('button', { class: 'btn', type: 'button' }, 'Save changes');
  const close = sheet('Edit post', h('p', { class: 'meta' }, 'Edit your words and tags. Attached media and any linked study stay as they are.'),
    h('label', { class: 'field' }, h('span', {}, 'Caption'), mdToolbar(cap), cap, h('div', { class: 'md-hint meta' }, 'Formatting: **bold**, _italic_, __underline__, # heading, - list')),
    h('label', { class: 'field' }, h('span', {}, 'Tags'), tagsIn),
    h('details', { class: 'cp-more cp-framing-d', open: !framing.isEmpty(framing.read()) }, h('summary', {}, 'Title, summary, references & framing'), framing.node), err,
    h('div', { class: 'row', style: 'gap:8px;justify-content:flex-end;margin-top:8px' }, save));
  save.onclick = async () => {
    const caption = cap.value.trim();
    if (PATIENT.some(re => re.test(caption))) { err.textContent = 'Remove patient details first.'; return; }
    const tags = [...new Set([...(caption.match(/#[\w-]{2,40}/g) || []).map(t => t.slice(1)), ...tagsIn.value.split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean)])].slice(0, 12);
    const fr = framing.read();
    save.disabled = true; save.textContent = 'Saving…';
    try {
      const r = await api('/mposts/' + encodeURIComponent(x.id), { method: 'PUT', body: { caption, tags, title: fr.title, summary: fr.summary, angle: fr.angle, take: fr.take, idea: fr.idea, papers: fr.papers } });
      x.caption = (r.post && r.post.caption) ?? caption; x.tags = (r.post && r.post.tags) ?? tags;
      x.extra = (r.post && r.post.extra !== undefined) ? r.post.extra : (framing.isEmpty(fr) ? null : fr);
      toast('Post updated'); close(); onDone?.(x);
    } catch (e) { err.textContent = e.message || 'Could not save'; save.disabled = false; save.textContent = 'Save changes'; }
  };
}

// ---------- create post ----------
async function compress(file, max = 1600, q = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let d = c.toDataURL('image/webp', q); if (d.length * 0.75 > 1.8e6) d = c.toDataURL('image/webp', 0.6);
    return d;
  } finally { URL.revokeObjectURL(url); }
}
// A brief-style framing editor reused by the composer and the post editor: a title, a summary,
// an editor's angle, a references list (real quoted studies — same rows as a daily brief), plus a
// labelled take (a thought) and an open question (an idea). Everything here is optional; a plain
// post needs none of it. Nothing is AI-generated — the member curates and quotes each study.
export function framingEditor(initial = {}) {
  const titleI = h('input', { type: 'text', maxlength: 300, placeholder: 'A headline for your post (optional)' }); titleI.value = initial.title || '';
  const summaryI = h('textarea', { rows: 2, maxlength: 600, placeholder: 'One or two lines summing it up (optional)' }); summaryI.value = initial.summary || '';
  const angleI = h('textarea', { rows: 3, maxlength: 1200, placeholder: 'Your angle on this \u2014 the voice and framing (optional)' }); angleI.value = initial.angle || '';
  const takeI = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'Your take \u2014 clearly your opinion, not a finding (optional)' }); takeI.value = initial.take || '';
  const ideaI = h('textarea', { rows: 3, maxlength: 1500, placeholder: 'An open question the evidence points to next \u2014 what if\u2026 (optional)' }); ideaI.value = initial.idea || '';
  const studyList = h('div', { class: 'brf-studies' }, ...((initial.papers || []).map(studyRow)));
  const addBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => { const r = studyRow({}); studyList.append(r); r.querySelector('.brf-sf-title').focus(); } }, '+ Add a study');
  const node = h('div', { class: 'cp-framing' },
    h('label', { class: 'brf-edit-f' }, h('span', {}, 'Title'), titleI),
    h('label', { class: 'brf-edit-f' }, h('span', {}, 'Summary'), summaryI),
    h('label', { class: 'brf-edit-f' }, h('span', {}, 'Your angle (shown on the post)'), angleI),
    h('div', { class: 'brf-edit-sec' },
      h('div', { class: 'brf-edit-h' }, h('b', {}, 'References \u2014 the studies'), h('span', { class: 'meta' }, 'add as many as you like')),
      h('p', { class: 'brf-edit-note' }, icon('info', 13), ' Add only real studies, and ', h('b', {}, 'quote the finding from the study\u2019s own abstract'), ' \u2014 word for word, not a paraphrase. Nothing here is AI-generated; this is your curation.'),
      studyList, addBtn),
    h('label', { class: 'brf-edit-f' }, h('span', {}, 'Your take (a thought \u2014 labelled opinion)'), takeI),
    h('label', { class: 'brf-edit-f' }, h('span', {}, 'An open question (what if\u2026)'), ideaI));
  const read = () => ({
    title: titleI.value.trim(), summary: summaryI.value.trim(), angle: angleI.value.trim(),
    take: takeI.value.trim(), idea: ideaI.value.trim(),
    papers: [...studyList.querySelectorAll('.brf-study')].map(r => r._read()).filter(p => p.title || p.finding),
  });
  const isEmpty = e => !e.title && !e.summary && !e.angle && !e.take && !e.idea && !e.papers.length;
  return { node, read, isEmpty };
}
// Render a post's structured framing (title / summary / references / take / idea) on a card or in the viewer.
function postExtra(x, { compact = false } = {}) {
  const e = x.extra; if (!e || typeof e !== 'object') return null;
  const papers = Array.isArray(e.papers) ? e.papers : [];
  if (!e.title && !e.summary && !e.angle && !e.take && !e.idea && !papers.length) return null;
  return h('div', { class: 'mp-extra' + (compact ? ' compact' : '') },
    e.title ? h('h3', { class: 'mp-extra-t' }, e.title) : null,
    e.summary ? h('p', { class: 'mp-extra-sum' }, e.summary) : null,
    angleCallout(e),
    papers.length ? h('div', { class: 'mp-extra-refs' },
      h('div', { class: 'mp-extra-h' }, icon('book', 13), ' References \u00b7 ', String(papers.length), papers.length === 1 ? ' study, quoted' : ' studies, quoted'),
      compact ? null : refList(papers)) : null,
    compact ? null : opinionPanel('thought', e.take),
    compact ? null : opinionPanel('idea', e.idea));
}

export function createPost(onDone, preset = 'image') {
  if (!requireVerified('post')) return;
  let kind = KIND[preset] ? preset : 'image', rating = 0, paper = null;
  const media = [];
  const seg = h('div', { class: 'seg' });
  const body = h('div', { class: 'cp-body' });
  const preview = h('div', { class: 'cp-media' });
  const caption = h('textarea', { placeholder: 'Write a caption: your idea, thoughts or what you are studying. Add #tags.', maxlength: 2200, rows: 4 });
  const count = h('span', { class: 'meta' }, '0 / 2200'); caption.addEventListener('input', () => (count.textContent = `${caption.value.length} / 2200`));
  const music = h('input', { type: 'url', placeholder: 'Attach music: Spotify, YouTube or SoundCloud link (optional)' });
  const musicTitle = h('input', { type: 'text', placeholder: 'Music title (optional)' });
  const consent = h('input', { type: 'checkbox' });
  const when = h('input', { type: 'datetime-local', 'aria-label': 'Schedule (optional)' });
  const status = h('div', { class: 'meta' });
  const swap = (i, j) => { if (j < 0 || j >= media.length) return; [media[i], media[j]] = [media[j], media[i]]; drawMedia(); };
  const drawMedia = () => preview.replaceChildren(...media.map((m, i) => h('div', { class: 'cp-thumb' + (m.type === 'file' ? ' doc' : '') },
    m.preview ? h('img', { src: m.preview, alt: '' }) : m.type === 'file' ? h('span', { class: 'cp-docthumb' }, h('span', {}, DOC_ICON(m.mime)), h('small', {}, m.name)) : mediaEl(m, { thumb: true }),
    i === 0 && media.length > 1 ? h('span', { class: 'cp-cover' }, 'Cover') : null,
    h('div', { class: 'cp-tools' },
      i > 0 ? h('button', { class: 'iconbtn xs', type: 'button', title: 'Move left', 'aria-label': 'Move left', onclick: () => swap(i, i - 1) }, '◀') : null,
      i > 0 ? h('button', { class: 'iconbtn xs', type: 'button', title: 'Make cover', 'aria-label': 'Make cover', onclick: () => { const [it] = media.splice(i, 1); media.unshift(it); drawMedia(); } }, '★') : null,
      i < media.length - 1 ? h('button', { class: 'iconbtn xs', type: 'button', title: 'Move right', 'aria-label': 'Move right', onclick: () => swap(i, i + 1) }, '▶') : null,
      h('button', { class: 'iconbtn xs', type: 'button', title: 'Remove', 'aria-label': 'Remove', onclick: () => { media.splice(i, 1); drawMedia(); } }, icon('close', 12))))));
  const imgIn = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async () => {
    for (const f of imgIn.files) { if (media.length >= 10) break; try { const d = await compress(f); media.push({ type: 'image', dataUrl: d, preview: d }); } catch { toast(`Could not read ${f.name}`); } }
    imgIn.value = ''; drawMedia();
  } });
  const driveIn = h('input', { type: 'file', accept: 'image/*,video/*,audio/*', multiple: true, hidden: true, onchange: async () => {
    for (const f of driveIn.files) {
      if (media.length >= 10) break;
      const isAud = /^audio\//.test(f.type), isVid = /^video\//.test(f.type);
      const lim = isAud ? MEDIA_LIMIT.audio : isVid ? MEDIA_LIMIT.video : 50e6;
      if (f.size > lim) { toast(`${f.name} is ${(f.size / 1e6).toFixed(0)} MB — the limit is ${(lim / 1e6)} MB for ${isAud ? 'audio' : isVid ? 'video' : 'this file'}.`); continue; }
      try { status.textContent = `Uploading ${f.name} to your Google Drive…`; const r = await uploadToDrive(f, p => (status.textContent = `Uploading ${f.name}: ${Math.round(p * 100)}%`)); media.push({ type: 'drive', id: r.id, mime: r.mime, name: r.name }); }
      catch (e) { toast(e.message); }
    }
    status.textContent = ''; driveIn.value = ''; drawMedia();
  } });
  // Get the Google Drive token FROM the click (so the popup is allowed), then open the file picker. Without this, the
  // token popup is requested only after a file is chosen, by which point the user gesture is gone and it is blocked.
  const openDrivePicker = async () => {
    try { status.textContent = 'Connecting to Google Drive…'; await prewarmDrive(); status.textContent = ''; }
    catch (e) { status.textContent = ''; toast(e.message); return; }
    driveIn.click();
  };
  // Upload limits adapt to storage: 10 MB per file on D1 (now), 50 MB (100 MB audio) once Evidara R2 storage is enabled.
  const MLIM = { image: 10e6, video: 10e6, audio: 10e6, r2: false };
  const fmtLim = () => `up to ${MLIM.video / 1e6} MB each${MLIM.r2 ? ' (audio ' + MLIM.audio / 1e6 + ' MB)' : ''}`;
  const readDataUrl = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Could not read the file')); r.readAsDataURL(f); });
  // Add photos, videos or audio from THIS device (no Google). Images are optimised; video/audio are stored as-is.
  async function addLocalMedia(files) {
    for (const f of files) {
      if (media.length >= 10) { toast('Up to 10 items per post'); break; }
      const isImg = /^image\//.test(f.type), isVid = /^video\//.test(f.type), isAud = /^audio\//.test(f.type);
      if (!isImg && !isVid && !isAud) { toast(`${f.name}: choose an image, video or audio file`); continue; }
      const lim = isAud ? MLIM.audio : isVid ? MLIM.video : MLIM.image;
      if (f.size > lim) { toast(`${f.name} is ${(f.size / 1e6).toFixed(0)} MB — the limit is ${lim / 1e6} MB${MLIM.r2 ? '' : ' until Evidara R2 storage is switched on'}.`); continue; }
      try {
        // Photos: optimise + keep inline (small). Video/audio: upload straight to R2 so the post body stays tiny (no buffering).
        if (isImg) { try { const d = await compress(f); media.push({ type: 'image', dataUrl: d, preview: d }); continue; } catch { /* fall through */ } }
        if (MLIM.r2) {
          status.textContent = `Uploading ${f.name}… 0%`;
          const r = await uploadMedia(f, pr => { status.textContent = `Uploading ${f.name}… ${Math.round(pr * 100)}%`; });
          media.push({ type: r.type, src: r.src, name: r.name, mime: r.mime, size: r.size, preview: isImg ? r.src : undefined });
        } else {
          if (f.size > 10e6) { toast(`${f.name} needs Evidara R2 storage (over 10 MB). It is not switched on yet.`); continue; }
          status.textContent = `Reading ${f.name}…`;
          const dataUrl = await readDataUrl(f);
          media.push({ type: isVid ? 'video' : isAud ? 'audio' : 'image', dataUrl, name: f.name, mime: f.type, size: f.size, preview: isImg ? dataUrl : undefined });
        }
        status.textContent = '';
      } catch (e) { status.textContent = ''; toast(e.message); }
    }
    drawMedia();
  }
  const mediaIn = h('input', { type: 'file', accept: 'image/*,video/*,audio/*', multiple: true, hidden: true, onchange: () => { const fs = [...mediaIn.files]; mediaIn.value = ''; addLocalMedia(fs); } });
  // Podcast audio from the member's OWN device (no Google needed). Stored on Evidara; up to 10 MB until R2 is enabled.
  const audioIn = h('input', { type: 'file', accept: 'audio/*', hidden: true, onchange: async () => {
    const f = audioIn.files[0]; audioIn.value = '';
    if (!f) return;
    if (!/^audio\//.test(f.type || '')) { toast('Please choose an audio file (MP3, M4A, WAV, OGG…)'); return; }
    if (f.size > MLIM.audio) { toast(`${f.name} is ${(f.size / 1e6).toFixed(0)} MB — podcast audio is up to ${MLIM.audio / 1e6} MB${MLIM.r2 ? '' : ' until Evidara R2 storage is switched on'}.`); return; }
    const i = media.findIndex(m => m.type === 'audio'); if (i >= 0) media.splice(i, 1); // one audio per podcast
    try {
      if (MLIM.r2) {
        status.textContent = `Uploading ${f.name}… 0%`;
        const r = await uploadMedia(f, pr => { status.textContent = `Uploading ${f.name}… ${Math.round(pr * 100)}%`; });
        media.unshift({ type: 'audio', src: r.src, name: r.name, mime: r.mime, size: r.size });
      } else {
        if (f.size > 10e6) { toast(`${f.name} needs Evidara R2 storage (over 10 MB).`); return; }
        status.textContent = `Reading ${f.name}…`;
        const dataUrl = await readDataUrl(f);
        media.unshift({ type: 'audio', dataUrl, name: f.name, mime: f.type, size: f.size });
      }
      status.textContent = '';
    } catch (e) { status.textContent = ''; toast(e.message); }
    drawMedia();
  } });
  // Documents: PDF, Word, PowerPoint, Excel, CSV, text, images (up to 10 MB each). PDFs are checked for patient details.
  const docIn = h('input', { type: 'file', accept: '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,image/*', multiple: true, hidden: true, onchange: () => addDocs([...docIn.files]) });
  async function addDocs(files) {
    for (const f of files) {
      if (media.length >= 10) { toast('Up to 10 attachments'); break; }
      if (f.size > 10e6) { toast(`${f.name} is over 10 MB. Share large files through your Google Drive instead.`); continue; }
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
        try { status.textContent = `Checking ${f.name} for patient details…`; const text = (await pdfLines(f)).join(' '); if (PATIENT_DOC.some(re => re.test(text))) { toast(`${f.name} looks like it contains patient details. Remove them before sharing.`); status.textContent = ''; continue; } } catch { /* unreadable PDF: the consent box still applies */ }
      }
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
      const mime = f.type || ({ pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain' }[(f.name.split('.').pop() || '').toLowerCase()] || '');
      if (/^image\//.test(mime) && kind === 'image') { try { const d = await compress(f); media.push({ type: 'image', dataUrl: d, preview: d }); continue; } catch { /* fall through as a file */ } }
      media.push({ type: 'file', dataUrl: dataUrl.replace(/^data:[^;]*;/, `data:${mime};`), name: f.name, mime, size: f.size });
    }
    status.textContent = ''; docIn.value = ''; drawMedia();
  }
  const drop = h('div', { class: 'cp-drop', tabindex: 0, role: 'button', 'aria-label': 'Attach files', onclick: () => docIn.click(), onkeydown: e => { if (e.key === 'Enter') docIn.click(); } },
    h('b', {}, 'Attach files'), h('span', { class: 'meta' }, 'PDF, Word, PowerPoint, Excel, CSV, text or images · up to 10 MB each · drag and drop here'));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addDocs([...e.dataTransfer.files]); });
  const yt = h('input', { type: 'url', placeholder: 'YouTube link (videos and Shorts)' });
  const paperIn = h('input', { type: 'text', placeholder: 'Study: PMCID, DOI or PMID (e.g. PMC13789448)' });
  const paperBox = h('div', { class: 'meta' });
  const stars = h('div', { class: 'stars big pick' });
  const drawStars = () => stars.replaceChildren(...[1, 2, 3, 4, 5].map(n => h('button', { type: 'button', 'aria-label': `${n} stars`, class: n <= rating ? 'on' : '', onclick: () => { rating = n; drawStars(); } }, '★')));
  drawStars();
  const framing = framingEditor();
  function drawBody() {
    seg.replaceChildren(...Object.entries(KIND).map(([k, l]) => h('button', { type: 'button', class: k === kind ? 'on' : '', onclick: () => { kind = k; drawBody(); } }, l)));
    const driveBtn = driveReady() ? h('button', { class: 'btn small ghost', type: 'button', onclick: openDrivePicker }, icon('external', 14), kind === 'reel' ? ' Upload video to my Google Drive' : ' Upload originals / videos to my Google Drive') : null;
    body.replaceChildren(
      kind === 'image' ? h('div', { class: 'cp-media' }, h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => mediaIn.click() }, '+ Add media'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => imgIn.click() }, '+ Photos only')), h('p', { class: 'meta' }, `Photos, video or audio from this device · ${fmtLim()} · up to 10. Reorder and pick a cover below. Photos are optimised automatically.`)) : null,
      kind === 'reel' ? h('div', { class: 'cp-reel' }, h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => mediaIn.click() }, 'Upload a video'), h('span', { class: 'meta' }, `from this device · ${fmtLim()}`)), h('div', { class: 'row' }, yt, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { if (!/youtu/.test(yt.value)) { toast('Paste a YouTube link'); return; } media.push({ type: 'youtube', url: yt.value.trim(), id: (yt.value.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/) || [])[1] }); yt.value = ''; drawMedia(); } }, 'Add YouTube'))) : null,
      kind === 'review' ? h('div', { class: 'cp-review' }, h('div', { class: 'row' }, paperIn, h('button', { class: 'btn small', type: 'button', onclick: async () => {
        try { const a = await getArticle(paperIn.value.trim()); if (!a) throw new Error('Study not found'); paper = { key: keyOf(a), title: a.title }; paperBox.textContent = `✓ ${a.title} · ${a.journal} ${a.year}`; } catch (e) { paperBox.textContent = e.message; paper = null; }
      } }, 'Find')), paperBox, h('div', { class: 'row' }, h('span', { class: 'meta' }, 'Your rating'), stars)) : null,
      kind === 'podcast' ? h('div', { class: 'cp-pod' },
        h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => audioIn.click() }, 'Upload audio from this device (up to 10 MB)'), h('button', { class: 'btn small ghost', type: 'button', onclick: () => imgIn.click() }, '+ Cover image')),
        h('p', { class: 'meta' }, 'Pick an audio file from your device (MP3, M4A, WAV, OGG) and an optional cover image, then a title and description below. Larger files than 10 MB will be supported once Evidara file storage is switched on.')) : null,
      preview, drop, mdToolbar(caption), caption, h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;gap:8px' }, h('span', { class: 'md-hint meta' }, '**bold** · _italic_ · __underline__ · # heading · - list'), count),
      h('details', { class: 'cp-more' }, h('summary', {}, 'More: music and scheduling'), h('div', { class: 'grid2' }, music, musicTitle), h('label', { class: 'f' }, 'Schedule (optional: leave empty to post now)', when)));
    drawMedia();
  }
  drawBody();
  // Raise upload limits when Evidara file storage (R2) is enabled on the backend.
  (async () => { try { const hb = await api('/health'); if (hb?.files === 'r2') { MLIM.image = 50e6; MLIM.video = 50e6; MLIM.audio = 100e6; MLIM.r2 = true; drawBody(); } } catch { /* keep D1 limits */ } })();
  const submit = h('button', { class: 'btn', type: 'button', onclick: async () => {
    const cap = caption.value.trim();
    if (PATIENT.some(re => re.test(cap))) { toast('Looks like patient details. Remove them before posting.'); return; }
    if (!consent.checked) { toast('Confirm that no patient can be identified'); return; }
    if (kind === 'review' && !paper) { toast('Find the study first'); return; }
    if (kind === 'podcast' && !media.some(m => m.type === 'audio' || /^audio\//.test(m.mime || ''))) { toast('Add your audio file first'); return; }
    submit.disabled = true; submit.textContent = 'Posting…';
    try {
      const fr = framing.read();
      await api('/mposts', { method: 'POST', body: { kind, caption: cap, media: media.map(({ preview, ...m }) => m), paperKey: paper?.key, paperTitle: paper?.title, rating, tags: (cap.match(/#[\w-]{2,40}/g) || []).map(t => t.slice(1)),
        music: music.value.trim() ? { url: music.value.trim(), title: musicTitle.value.trim() } : null, publishAt: when.value ? new Date(when.value).toISOString() : undefined, noPatients: true,
        title: fr.title, summary: fr.summary, angle: fr.angle, take: fr.take, idea: fr.idea, papers: fr.papers } });
      toast(when.value && new Date(when.value) > new Date() ? `Scheduled for ${new Date(when.value).toLocaleString()}` : 'Posted'); posted = true; clearInterval(keep); store.set('postDraft', null); close(); onDone?.();
    } catch (e) { toast(e.message); submit.disabled = false; submit.textContent = 'Share'; }
  } }, 'Share');
  const close = sheet({ image: 'New post', reel: 'New reel', thought: 'New thought or idea', review: 'New study review' }[kind] || 'New post', seg, body, imgIn, mediaIn, driveIn, docIn, audioIn, status,
    h('details', { class: 'cp-more cp-framing-d' }, h('summary', {}, '+ Add a title, summary, references & framing'),
      h('p', { class: 'meta' }, 'Turn this into a brief-style post: a headline, a summary, your angle, the real studies behind it (each quoted), your take and an open question. All optional.'),
      framing.node),
    h('label', { class: 'row', style: 'gap:8px;margin-top:8px' }, consent, 'No patient can be identified in this post (no faces, names, IDs, records or images of patients)'),
    h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:10px' }, submit));
  // Never lose a post in progress: ask before discarding, and keep an unfinished post on this device until it is shared.
  let posted = false;
  const hasWork = () => !!(caption.value.trim() || media.length || music.value.trim());
  close.el.__guard = () => !hasWork() || confirm('Discard this post? Your caption and media will be lost. (Cancel keeps editing; it is also saved on this device.)') && (store.set('postDraft', null), true);
  const snapshot = () => {
    let items = media.map(({ preview, ...m }) => m);
    if (JSON.stringify(items).length > 3e6) items = items.filter(m => !m.dataUrl);   // too big for this browser's storage: keep uploaded items only
    return { kind, caption: caption.value, music: music.value, musicTitle: musicTitle.value, media: items, at: Date.now() };
  };
  let last = '';
  const keep = setInterval(() => {
    if (!close.el.isConnected) { clearInterval(keep); return; }
    if (posted || !hasWork()) return;
    const snap = snapshot(), sig = JSON.stringify([snap.kind, snap.caption, snap.music, snap.media.length, snap.media.map(m => m.src || (m.dataUrl || '').length)]);
    if (sig === last) return; last = sig;
    if (!store.set('postDraft', snap)) store.set('postDraft', { ...snap, media: snap.media.filter(m => !m.dataUrl) });   // storage full: keep the text and uploaded items
  }, 1500);
  const saved = store.get('postDraft', null);
  if (saved && (saved.caption || saved.media?.length) && Date.now() - (saved.at || 0) < 14 * 864e5) {
    caption.value = saved.caption || ''; caption.dispatchEvent(new Event('input'));
    music.value = saved.music || ''; musicTitle.value = saved.musicTitle || '';
    (saved.media || []).forEach(m => media.push({ ...m, preview: m.type === 'image' ? (m.dataUrl || m.src) : undefined }));
    if (KIND[saved.kind] && saved.kind !== kind) { kind = saved.kind; drawBody(); }
    drawMedia();
    toast('Restored your unfinished post');
  }
}

// ---------- Edit profile (Instagram-style top + LinkedIn-style sections) ----------
let pdfjsP = null;
function pdfjs() {
  if (pdfjsP) return pdfjsP;
  pdfjsP = new Promise((resolve, reject) => {
    if (window.pdfjsLib) { resolve(window.pdfjsLib); return; }
    const sc = document.createElement('script'); sc.src = 'vendor/pdfjs/pdf.min.js';
    sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js'; resolve(window.pdfjsLib); };
    sc.onerror = () => { pdfjsP = null; reject(new Error('Could not load the PDF reader')); };
    document.head.append(sc);
  });
  return pdfjsP;
}
// LinkedIn "Save to PDF" export -> visual lines.
async function pdfLines(file) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const lines = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent();
    let y = null, cur = '';
    for (const it of tc.items) { const ny = Math.round(it.transform[5]); if (y !== null && Math.abs(ny - y) > 3) { if (cur.trim()) lines.push(cur.trim()); cur = ''; } cur += it.str; y = ny; }
    if (cur.trim()) lines.push(cur.trim());
  }
  return lines;
}
// LinkedIn PDF lines -> CV entries. Best effort, reviewed before saving.
function cvFromPdfLines(lines, c) {
  const SEC = /^(summary|about|experience|education|licenses?\s*&?\s*certifications?|certifications?|honors?\s*&?\s*awards?|awards?|skills|projects|publications)$/i;
  const DATE = /((Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*\d{4}|\b\d{4})\s*[\u2013-]\s*((Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*\d{4}|Present|\d{4})/i;
  let sec = '', n = 0; const blocks = {};
  for (const ln of lines) {
    const low = ln.toLowerCase().replace(/\s+/g, ' ').trim();
    if (SEC.test(low)) { sec = /^(licens|cert)/.test(low) ? 'cert' : /^(honor|award)/.test(low) ? 'honor' : low.startsWith('experience') ? 'exp' : low.startsWith('education') ? 'edu' : low.startsWith('skill') ? 'skill' : /^(summary|about)/.test(low) ? 'summary' : ''; continue; }
    if (!sec) continue;
    if (sec === 'skill') { ln.split(/[\u2022\u00b7,|]/).map(x => x.trim()).filter(x => x.length > 1 && x.length < 60).forEach(x => { if (!c.skills.includes(x)) { c.skills.push(x); n++; } }); continue; }
    if (sec === 'summary') continue;
    (blocks[sec] = blocks[sec] || []).push(ln);
  }
  const chunk = arr => { const out = []; let b = []; for (const ln of arr || []) { if (DATE.test(ln) && b.length) { out.push(b); b = [ln]; } else b.push(ln); } if (b.length) out.push(b); return out; };
  for (const b of chunk(blocks.exp)) { const date = b.join(' ').match(DATE) || []; c.experience.push({ title: b[0] || '', org: b[1] || '', place: b.find(x => /,/.test(x) && !DATE.test(x)) || '', start: date[1] || '', end: date[3] || '', desc: b.slice(2).filter(x => !DATE.test(x)).join(' ') }); n++; }
  for (const b of chunk(blocks.edu)) { c.education.push({ school: b[0] || '', degree: b[1] || '', field: b[2] || '', start: '', end: (b.join(' ').match(/\b(19|20)\d{2}\b/g) || []).slice(-1)[0] || '', desc: '' }); n++; }
  for (const b of chunk(blocks.cert)) { c.certifications.push({ name: b[0] || '', issuer: b[1] || '', date: (b.join(' ').match(DATE) || b.join(' ').match(/\b(19|20)\d{2}\b/) || [''])[0], url: '' }); n++; }
  for (const b of chunk(blocks.honor)) { c.achievements.push({ title: b[0] || '', issuer: b[1] || '', date: (b.join(' ').match(/\b(19|20)\d{2}\b/) || [''])[0], desc: b.slice(2).join(' ') }); n++; }
  return n;
}

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  // LinkedIn exports can start with a notes block; the header is the first row naming a known column.
  const KNOWN = /^(Company Name|School Name|Title|Name|Authority|Issued On|Degree Name)$/;
  let hi = rows.findIndex(r => r.some(c => KNOWN.test(c.trim()))); if (hi < 0) hi = rows.findIndex(r => r.length > 1); if (hi < 0) return [];
  const head = rows[hi].map(x => x.trim());
  return rows.slice(hi + 1).filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((k, j) => [k, (r[j] || '').trim()])));
}
export async function editProfileCards() {
  if (!online() || !user()) return [];
  const u = user();
  const [ext, cv] = await Promise.all([api('/me/ext').then(r => r.ext || {}).catch(() => ({})), api('/me/cv').then(r => r.cv).catch(() => ({}))]);
  const state = { avatar: ext.avatar || null, newAvatar: null, headline: ext.headline || '', website: ext.website || '', niche: JSON.parse(ext.niche || '[]'), highlights: JSON.parse(ext.highlights || '[]'), bio: u.profile?.bio || '', orcid: u.profile?.orcid || '', role_title: u.profile?.role_title || '', institution: u.profile?.institution || '' };
  const c = { experience: cv.experience || [], education: cv.education || [], certifications: cv.certifications || [], achievements: cv.achievements || [], skills: cv.skills || [], linkedin: cv.linkedin || '', location: cv.location || null };
  const inp = (val, ph, set, type = 'text') => { const i = h('input', { type, placeholder: ph, value: val || '' }); i.addEventListener('input', () => set(i.value)); return i; };
  const ta = (val, ph, set, max) => { const t = h('textarea', { placeholder: ph, maxlength: max, rows: 3 }); t.value = val || ''; const cnt = h('span', { class: 'meta' }, `${t.value.length} / ${max}`); t.addEventListener('input', () => { set(t.value); cnt.textContent = `${t.value.length} / ${max}`; }); return h('div', {}, t, h('div', { class: 'row', style: 'justify-content:flex-end' }, cnt)); };
  // header card
  const avBox = h('div', { class: 'pav sm' });
  const drawAv = () => avBox.replaceChildren(state.newAvatar ? h('img', { class: 'av xl avimg', src: state.newAvatar, alt: '' }) : avatarEl({ avatar: state.avatar, name: u.profile?.name || u.name }));
  drawAv();
  const avIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { const f = avIn.files[0]; if (f) { state.newAvatar = await compress(f, 512, 0.85); drawAv(); } avIn.value = ''; } });
  const nicheIn = h('input', { type: 'text', placeholder: 'Add a niche and press Enter (e.g. Sports physio, ACL rehab)' });
  const nicheBox = h('div', { class: 'chips' });
  const drawNiche = () => nicheBox.replaceChildren(...state.niche.map(n => h('button', { type: 'button', class: 'chip pick on', onclick: () => { state.niche = state.niche.filter(x => x !== n); drawNiche(); } }, n + ' ×')));
  nicheIn.addEventListener('keydown', e => { if (e.key === 'Enter' && nicheIn.value.trim()) { e.preventDefault(); if (state.niche.length < 12) state.niche.push(nicheIn.value.trim()); nicheIn.value = ''; drawNiche(); } });
  drawNiche();
  const hlBox = h('div', {});
  const drawHl = () => hlBox.replaceChildren(...state.highlights.map((x, i) => h('div', { class: 'hlrow' }, inp(x.title, 'Title (e.g. MISSION)', v => (x.title = v)), inp(x.text, 'What it says', v => (x.text = v)), h('button', { class: 'linkbtn', type: 'button', onclick: () => { state.highlights.splice(i, 1); drawHl(); } }, 'Remove'))),
    state.highlights.length < 10 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { state.highlights.push({ title: '', text: '' }); drawHl(); } }, '+ Highlight') : null);
  drawHl();
  // LinkedIn-style list editors
  const listEditor = (key, fields, label) => {
    const box = h('div', { class: 'lroweds' });
    const draw = () => box.replaceChildren(...c[key].map((x, i) => h('div', { class: 'lroweds-item' }, h('div', { class: 'grid2' }, ...fields.map(([f, ph]) => f === 'desc' ? h('textarea', { placeholder: ph, rows: 2, oninput: e => (x[f] = e.target.value) }, x[f] || '') : inp(x[f], ph, v => (x[f] = v)))),
      h('button', { class: 'linkbtn', type: 'button', onclick: () => { c[key].splice(i, 1); draw(); } }, 'Remove'))),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => { c[key].push({}); draw(); } }, `+ ${label}`));
    draw(); box._redraw = draw; return box;
  };
  const exp = listEditor('experience', [['title', 'Title (e.g. Sports Physiotherapist)'], ['org', 'Organisation'], ['place', 'Location'], ['start', 'Start (YYYY-MM)'], ['end', 'End (YYYY-MM or blank = present)'], ['desc', 'What you did']], 'Experience');
  const edu = listEditor('education', [['school', 'School / university'], ['degree', 'Degree'], ['field', 'Field of study'], ['start', 'Start year'], ['end', 'End year'], ['desc', 'Notes']], 'Education');
  const cer = listEditor('certifications', [['name', 'Licence / certification'], ['issuer', 'Issuing body'], ['date', 'Date'], ['url', 'Credential URL (optional)']], 'Licence / certification');
  const ach = listEditor('achievements', [['title', 'Honour / award / achievement'], ['issuer', 'Given by'], ['date', 'Date'], ['desc', 'Description']], 'Achievement');
  const skillIn = h('input', { type: 'text', placeholder: 'Add a skill and press Enter' });
  const skillBox = h('div', { class: 'chips' });
  const drawSkills = () => skillBox.replaceChildren(...c.skills.map(s => h('button', { type: 'button', class: 'chip pick on', onclick: () => { c.skills = c.skills.filter(x => x !== s); drawSkills(); } }, s + ' ×')));
  skillIn.addEventListener('keydown', e => { if (e.key === 'Enter' && skillIn.value.trim()) { e.preventDefault(); c.skills.push(skillIn.value.trim()); skillIn.value = ''; drawSkills(); } });
  drawSkills();
  const importCsvRows = (rows, nm) => { let n = 0;
    if (/position/.test(nm)) rows.forEach(r => { c.experience.push({ title: r['Title'], org: r['Company Name'], place: r['Location'], start: r['Started On'], end: r['Finished On'], desc: r['Description'] }); n++; });
    else if (/education/.test(nm)) rows.forEach(r => { c.education.push({ school: r['School Name'], degree: r['Degree Name'], field: '', start: r['Start Date'], end: r['End Date'], desc: r['Notes'] || r['Activities'] }); n++; });
    else if (/certification/.test(nm)) rows.forEach(r => { c.certifications.push({ name: r['Name'], issuer: r['Authority'], date: r['Started On'], url: r['Url'] }); n++; });
    else if (/honor|award/.test(nm)) rows.forEach(r => { c.achievements.push({ title: r['Title'], issuer: '', date: r['Issued On'], desc: r['Description'] }); n++; });
    else if (/skill/.test(nm)) rows.forEach(r => { if (r['Name']) { c.skills.push(r['Name']); n++; } });
    return n; };
  // Read a LinkedIn data-export ZIP with no library: central directory + DecompressionStream.
  async function zipCsvs(file) {
    const buf = new Uint8Array(await file.arrayBuffer()); const dv = new DataView(buf.buffer);
    let eocd = buf.length - 22; while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--; if (eocd < 0) throw new Error('Not a valid ZIP');
    let off = dv.getUint32(eocd + 16, true); const count = dv.getUint16(eocd + 10, true); const out = [];
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
      const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nlen));
      off += 46 + nlen + elen + clen;
      if (!/\.csv$/i.test(name)) continue;
      const lnlen = dv.getUint16(lho + 26, true), lelen = dv.getUint16(lho + 28, true), dstart = lho + 30 + lnlen + lelen;
      const comp = buf.subarray(dstart, dstart + csize);
      const bytes = method === 0 ? comp : new Uint8Array(await new Response(new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      out.push({ name: name.split('/').pop(), text: new TextDecoder().decode(bytes) });
    }
    return out;
  }
  const liIn = h('input', { type: 'file', accept: '.csv,text/csv,.pdf,application/pdf,.zip,application/zip', multiple: true, hidden: true, onchange: async () => {
    let n = 0;
    try {
      for (const f of liIn.files) {
        const nm = f.name.toLowerCase();
        if (nm.endsWith('.pdf')) { n += cvFromPdfLines(await pdfLines(f), c); continue; }
        if (nm.endsWith('.zip')) { for (const e of await zipCsvs(f)) n += importCsvRows(parseCSV(e.text), e.name.toLowerCase()); continue; }
        n += importCsvRows(parseCSV(await f.text()), nm);
      }
    } catch (e) { toast(e.message); }
    liIn.value = ''; [exp, edu, cer, ach].forEach(b => b._redraw()); drawSkills(); toast(n ? `Imported ${n} item(s) from LinkedIn. Review, then Save.` : 'Nothing read. Use your LinkedIn profile PDF (Save to PDF), the data-export ZIP, or the individual CSVs.');
  } });
  // location (one-time)
  const city = inp(c.location?.city, 'City', v => { c.location = { ...(c.location || {}), city: v }; });
  const country = inp(c.location?.country, 'Country', v => { c.location = { ...(c.location || {}), country: v }; });
  const locVis = h('select', { 'aria-label': 'Location visibility' }, ...[['members', 'All members (show me on the map)'], ['connections', 'Only people I accepted'], ['private', 'Only me (and admin)']].map(([v, t]) => h('option', { value: v, selected: v === (c.location?.vis || 'members') }, t)));
  locVis.addEventListener('change', () => { c.location = { ...(c.location || {}), vis: locVis.value }; });
  const locStatus = h('div', { class: 'meta' }, c.location?.lat != null ? `Saved near ${[c.location.city, c.location.country].filter(Boolean).join(', ') || `${c.location.lat}, ${c.location.lng}`} (rounded to ~5 km)` : 'No location saved.');
  const locBtn = h('button', { class: 'btn small', type: 'button', onclick: () => {
    if (!navigator.geolocation) { toast('Location is not available in this browser'); return; }
    locStatus.textContent = 'Asking your browser for your location…';
    navigator.geolocation.getCurrentPosition(pos => { c.location = { ...(c.location || {}), lat: pos.coords.latitude, lng: pos.coords.longitude, vis: locVis.value }; locStatus.textContent = `Got it (will be rounded to ~5 km). Type your city and country, then Save.`; },
      err => { locStatus.textContent = `Location not shared: ${err.message}`; }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
  } }, 'Use my location once');
  const save = h('button', { class: 'btn', type: 'button', onclick: async () => {
    save.disabled = true;
    try {
      await api('/me/profile', { method: 'PUT', body: { name: u.profile?.name || u.name, domain: u.profile?.domain || 'CARD', audience: u.profile?.audience, tone: u.profile?.tone, bio: state.bio, orcid: state.orcid, role_title: state.role_title, institution: state.institution } });
      await api('/me/ext', { method: 'PUT', body: { avatar: state.newAvatar ? { dataUrl: state.newAvatar } : undefined, headline: state.headline, website: state.website, niche: state.niche, highlights: state.highlights.filter(x => x.title) } });
      await api('/me/cv', { method: 'PUT', body: { ...c, location: c.location?.lat != null ? { ...c.location, vis: locVis.value } : c.location === null ? null : undefined } });
      await loadMe(true); toast('Profile saved');
      location.hash = `#u/${encodeURIComponent(user().profile?.member_id || '')}`;
    } catch (e) { toast(e.message); }
    save.disabled = false;
  } }, 'Save profile');
  return [
    h('div', { class: 'card editcard' }, h('h2', { class: 'h3x' }, 'Edit profile'),
      h('div', { class: 'edithead' }, avBox, h('div', {}, h('b', {}, u.profile?.name || u.name), h('div', { class: 'meta' }, state.headline || u.profile?.member_id || '')), h('button', { class: 'btn small', type: 'button', onclick: () => avIn.click() }, 'Change photo'), avIn),
      h('label', { class: 'f' }, 'Headline', inp(state.headline, "e.g. I'M Spacodidact | Expanding Physiotherapist | India", v => (state.headline = v))),
      h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Professional role', inp(state.role_title, 'e.g. Physical Therapist', v => (state.role_title = v))), h('label', { class: 'f' }, 'Institution / organisation', inp(state.institution, 'e.g. PFS Networks', v => (state.institution = v)))),
      h('label', { class: 'f' }, 'Website', inp(state.website, 'https://…', v => (state.website = v), 'url')),
      h('label', { class: 'f' }, 'Bio', ta(state.bio, 'BEYOND PHYSIOTHERAPY…', v => (state.bio = v), 300)),
      h('label', { class: 'f' }, 'ORCID iD (shows your research)', inp(state.orcid, '0000-0000-0000-0000', v => (state.orcid = v.trim()))),
      h('label', { class: 'f' }, 'Your niche', nicheIn), nicheBox,
      h('div', { class: 'meta', style: 'margin:12px 0 6px' }, 'Highlights (circles under your profile, like Mission · Vision · Guidelines)'), hlBox),
    h('div', { class: 'card editcard' }, h('div', { class: 'rhead' }, h('h3', {}, 'Experience, education & achievements'), h('div', { class: 'row' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => liIn.click() }, 'Import from LinkedIn (PDF, ZIP or CSV)'), liIn)),
      h('p', { class: 'meta' }, 'Two easy ways: open your LinkedIn profile → More → Save to PDF and upload that PDF; or LinkedIn → Settings → Data privacy → Get a copy of your data and upload the ZIP (or the Positions/Education/Certifications/Honors/Skills CSVs). Imported items are yours to edit before saving.'),
      h('label', { class: 'f' }, 'LinkedIn profile URL', inp(c.linkedin, 'https://www.linkedin.com/in/your-name', v => (c.linkedin = v.trim()), 'url')),
      h('h4', {}, 'Experience · your pathway'), exp, h('h4', {}, 'Education'), edu, h('h4', {}, 'Licences & certifications'), cer, h('h4', {}, 'Honours & achievements'), ach, h('h4', {}, 'Skills'), skillIn, skillBox),
    h('div', { class: 'card editcard' }, h('h3', {}, 'Location (for the People map)'),
      h('p', { class: 'meta' }, 'Captured once when you press the button, never tracked. Stored rounded to about 5 km. You choose who can see it.'),
      h('div', { class: 'row' }, locBtn, h('button', { class: 'btn small ghost', type: 'button', onclick: () => { c.location = null; locStatus.textContent = 'Location will be removed when you save.'; } }, 'Remove location')),
      locStatus, h('div', { class: 'grid2' }, city, country), h('label', { class: 'f' }, 'Who can see it', locVis)),
    h('div', { class: 'row pubactions' }, save, h('a', { class: 'btn ghost', href: `#u/${encodeURIComponent(u.profile?.member_id || '')}` }, 'View profile')),
  ];
}

// Instagram-style card for the Explore → Members feed
// Reels as a research-paper-width card: portrait player + scrollable write-up + player tools and actions.
export function reelPaperCard(x) {
  const a = x.author || {};
  const vid = (x.media || []).find(m => m.type === 'video' || m.type === 'youtube' || (m.type === 'drive' && /^video\//.test(m.mime || ''))) || (x.media || []).find(m => m.type !== 'file');
  const link = `${location.origin}${location.pathname}#mp/${x.id}`;
  const title = (x.extra?.title || String(x.caption || '').split('\n').find(l => l.trim()) || 'Reel').replace(/[#*_>`]/g, '').trim().slice(0, 140);
  const words = String(x.caption || '').trim().split(/\s+/).filter(Boolean).length;
  // player
  let player = null;
  if (vid?.type === 'video') {
    player = h('video', { class: 'rp-video', src: vid.src || vid.dataUrl, controls: true, playsinline: true, muted: true, loop: true, preload: 'metadata' });
    player.muted = true;
    if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      new IntersectionObserver(es => es.forEach(e => { if (e.intersectionRatio > 0.6) player.play().catch(() => {}); else player.pause(); }), { threshold: [0, 0.6] }).observe(player);
    }
  } else if (vid) player = mediaEl(vid, { thumb: false });
  const stage = h('div', { class: 'rp-stage' }, player || h('div', { class: 'rp-empty' }, 'No video'));
  const tools = player?.tagName === 'VIDEO' ? h('div', { class: 'rp-tools' },
    ...[0.75, 1, 1.25, 1.5, 2].map(r => h('button', { type: 'button', class: 'rp-rate' + (r === 1 ? ' on' : ''), onclick: e => { player.playbackRate = r; e.currentTarget.parentNode.querySelectorAll('.rp-rate').forEach(b => b.classList.toggle('on', b === e.currentTarget)); } }, r + '×')),
    document.pictureInPictureEnabled ? h('button', { type: 'button', class: 'rp-tool', title: 'Picture in picture', onclick: () => (document.pictureInPictureElement ? document.exitPictureInPicture() : player.requestPictureInPicture()).catch(() => toast('Picture in picture is not available here')) }, '⧉ PiP') : null,
    h('button', { type: 'button', class: 'rp-tool', title: 'Full screen', onclick: () => (player.requestFullscreen?.() || player.webkitEnterFullscreen?.()) }, 'Full screen')) : null;
  // write-up
  let capEl = x.caption ? captionEl(x.caption, { max: 100000, cls: 'pblurb cap' }) : h('span');
  const capBox = h('div', { class: 'rp-cap', tabindex: '0', 'aria-label': 'Reel description (scrolls)' }, capEl);
  const more = h('button', { class: 'linkbtn rp-expand', type: 'button', onclick: () => { const on = capBox.classList.toggle('full'); more.textContent = on ? 'Collapse ▴' : 'Read all ▾'; } }, 'Read all ▾');
  const likeB = h('button', { class: 'act', type: 'button', dataset: { like: 'mp:' + x.id }, onclick: () => toggleLike('mp:' + x.id, likeB) }, icon('heart', 18), h('span', {}, 'Like'));
  const titleEl = h('h3', { class: 'rp-title' }, title);
  const editB = canEditPost(x) ? h('button', { class: 'act', type: 'button', onclick: () => openPostEdit(x, () => { const n = x.caption ? captionEl(x.caption, { max: 100000, cls: 'pblurb cap' }) : h('span'); capEl.replaceWith(n); capEl = n; }) }, '✎', h('span', {}, 'Edit')) : null;
  const shareB = h('button', { class: 'act', type: 'button', onclick: async () => {
    const S = await import('./sharecard.js');
    S.openShare({ target: 'reel', extra: [{ id: 'reel', label: title.slice(0, 48), line: `A reel by ${a.name || 'an Evidara member'}`, url: link }] });
  } }, icon('share', 18), h('span', {}, 'Share'));
  const tags = (x.tags || []).length ? h('div', { class: 'rp-tags' }, ...x.tags.slice(0, 8).map(t => h('a', { class: 'chip sm', href: `#feed?q=${encodeURIComponent(t)}` }, '#' + t))) : null;
  const card = h('article', { class: 'pcard rpcard' },
    stage,
    h('div', { class: 'rp-main' },
      h('div', { class: 'rp-head' },
        h('a', { class: 'pv-author', href: `#u/${encodeURIComponent(a.id || '')}` }, avatarEl(a, 'av lg'), h('span', {}, h('b', {}, a.name || 'Member'), a.verified ? h('span', { class: 'vtick sm' }, icon('check', 10)) : null,
          h('div', { class: 'meta' }, `Reel · ${new Date(x.at).toLocaleDateString()}${words ? ` · ${Math.max(1, Math.round(words / 200))} min read` : ''}`)),
          x.ev ? h('span', { class: 'evmark inline', title: 'Verified & liked by Evidara' }, 'EV') : null),
        h('span', { class: 'rp-badge' }, 'Reel')),
      titleEl,
      x.caption ? capBox : null,
      x.caption && String(x.caption).length > 420 ? more : null,
      postExtra(x.extra?.title ? { ...x, extra: { ...x.extra, title: '' } } : x, { compact: true }),
      tags,
      x.music ? h('div', { class: 'meta' }, '', x.music.title || 'Music attached') : null,
      tools,
      h('div', { class: 'actions' }, likeB,
        h('button', { class: 'act', type: 'button', onclick: () => openPost(x.id) }, icon('chat', 18), h('span', {}, 'Comment')),
        shareB,
        h('button', { class: 'act', type: 'button', onclick: () => { copyText(link); } }, icon('external', 18), h('span', {}, 'Copy link')),
        editB)));
  return card;
}
export function memberPostCard(x) {
  const a = x.author || {};
  const likeB = h('button', { class: 'act', type: 'button', dataset: { like: 'mp:' + x.id }, onclick: () => toggleLike('mp:' + x.id, likeB) }, icon('heart', 18), h('span', {}, 'Like'));
  const drawCap = () => x.caption ? captionEl(x.caption, { max: 500, cls: 'pblurb cap' }) : h('span');
  let capEl = drawCap();
  const editB = canEditPost(x) ? h('button', { class: 'act', type: 'button', onclick: () => openPostEdit(x, () => capEl.replaceWith(capEl = drawCap())) }, '✎', h('span', {}, 'Edit')) : null;
  // Written content first, then the images/videos/files it refers to.
  const media = (() => { const vis = x.media.filter(m => m.type !== 'file'); return vis.length ? h('button', { class: 'mp-media', type: 'button', onclick: () => openPost(x.id) }, mediaEl(vis[0], { thumb: vis[0].type !== 'image' })) : null; })();
  const docs = (() => { const d = x.media.filter(m => m.type === 'file'); return d.length ? h('div', { class: 'mp-docs' }, ...d.slice(0, 4).map(docCard), d.length > 4 ? h('button', { class: 'linkbtn', type: 'button', onclick: () => openPost(x.id) }, `+${d.length - 4} more files`) : null) : null; })();
  return h('article', { class: 'pcard mpcard' },
    h('a', { class: 'pv-author', href: `#u/${encodeURIComponent(a.id || '')}` }, avatarEl(a, 'av lg'), h('span', {}, h('b', {}, a.name || 'Member'), a.verified ? h('span', { class: 'vtick sm' }, icon('check', 10)) : null, h('div', { class: 'meta' }, `${KIND[x.kind]} · ${new Date(x.at).toLocaleDateString()}`)),
      x.ev ? h('span', { class: 'evmark inline', title: 'Verified & liked by Evidara' }, 'EV') : null),
    x.kind === 'review' ? h('div', { class: 'pv-review' }, h('span', { class: 'stars' }, '★'.repeat(x.rating || 0) + '☆'.repeat(5 - (x.rating || 0))), ' ', x.paperKey ? h('a', { href: `#paper/${encodeURIComponent(x.paperKey)}` }, x.paperTitle || x.paperKey) : null) : null,
    x.caption ? capEl : null,
    postExtra(x, { compact: true }),
    media,
    docs,
    x.music ? h('div', { class: 'meta' }, '', x.music.title || 'Music attached') : null,
    h('div', { class: 'actions' }, likeB, h('button', { class: 'act', type: 'button', onclick: () => openPost(x.id) }, icon('chat', 18), h('span', {}, 'Open')), h('button', { class: 'act', type: 'button', onclick: () => copyText(`${location.origin}${location.pathname}#mp/${x.id}`) }, icon('share', 18), h('span', {}, 'Share')), editB));
}
