// Conversations with research: talk to one study (it answers for its authors, from its own text) or discuss many
// studies like a systematic review (critique, limitations, gaps, ideas), then post the result to Evidara.
// Multi-turn; follow-up questions after every reply; the conversation survives navigating away (sessionStorage).
import { h, toast } from './util.js';
import * as Hist from './history.js';
const plain = t => String(t || '').replace(/^#+\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^\s*[-*•]\s+/gm, '• ').trim();

// opts: { mode: 'study'|'review', sources: [{title, journal, year, doi, text, id, url, inside}], key, title, intro, starters: [], postable }
export function talkPanel(opts) {
  const { mode, sources, key, title, intro, starters = [], postable = false } = opts;
  const cid = Hist.convoId(mode, key);
  const metaFor = () => ({ mode, title: opts.subject ? `${opts.subject}` : undefined, subject: opts.subject || (mode === 'study' ? sources[0]?.title : ''), href: opts.href || (mode === 'study' ? location.hash.split('?')[0] : ''), sources });
  let history = Hist.loadMessages(cid);          // [{role, content, meta?, followups?}]
  const persist = () => Hist.saveConversation(cid, history, metaFor());
  let depth = 'standard', level = opts.level || 'intermediate', busy = false;
  // Engines (no Claude): the free open-source cloud model, or an open-source model on the reader's own device.
  let engineSel = localStorage.getItem('evd:talkEngine') || 'auto';
  const log = h('div', { class: 'talklog', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 2, maxlength: 800, placeholder: mode === 'study' ? 'Ask the study anything: methods, numbers, limitations, who it applies to…' : 'Discuss these studies: ask, challenge, compare…' });
  const sendB = h('button', { class: 'btn', type: 'button', onclick: () => ask(input.value) }, mode === 'study' ? 'Ask the study' : 'Send');
  const startersEl = h('div', { class: 'chips talkstarters' });
  const depthSeg = h('div', { class: 'seg small', title: 'Where the answer is written' }, ...[['auto', 'Auto'], ['cloud', 'Cloud · free AI'], ['gemma', 'Cloud · Gemma 4'], ['device', 'On my device · unlimited']].map(([k, l]) =>
    h('button', { type: 'button', class: k === engineSel ? 'on' : '', onclick: e => { engineSel = k; localStorage.setItem('evd:talkEngine', k); e.currentTarget.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); engNote(); } }, l)));
  const engHint = h('div', { class: 'meta talkeng' });
  const engNote = async () => {
    const L = await import('./localai.js');
    const sel = h('select', { 'aria-label': 'On-device model' }, ...L.MODELS.map(m => h('option', { value: m.id, selected: m.id === L.modelId() }, m.name)));
    sel.addEventListener('change', () => L.setModel(sel.value));
    engHint.replaceChildren(engineSel === 'cloud' ? 'Free open-source AI in the Evidara cloud (daily allowance; needs sign-in).'
      : engineSel === 'gemma' ? 'Google Gemma 4 (26B, open-weight Apache-2.0) in the Evidara cloud: free and unlimited, needs sign-in.'
      : engineSel === 'device' ? h('span', {}, 'Open-source model running in your browser: free, unlimited and private. First use downloads it once. Model: ', sel)
      : h('span', {}, 'Auto: the free Evidara cloud AI first; if it is busy, used up or you are signed out, the open-source model on your device answers instead. On-device model: ', sel));
  };
  engNote();
  const postB = postable ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => postSheet() }, 'Post to Evidara') : null;
  const clearB = h('button', { class: 'linkbtn danger', type: 'button', onclick: () => { if (!confirm('Delete this conversation? This cannot be undone.')) return; history = []; Hist.deleteConversation(cid); draw(); toast('Conversation deleted'); } }, 'Delete conversation');
  const saveB = h('button', { class: 'linkbtn', type: 'button', title: 'Keep it pinned in History and download it as a Markdown file', onclick: () => { persist(); Hist.exportConversation(cid); toast('Saved: pinned in History and downloaded'); } }, 'Save');
  const histA = h('a', { class: 'linkbtn', href: '#history/conversations', title: 'All your searches and AI conversations' }, 'History');
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input.value); } });

  async function draw() {
    const { renderAnswer } = await import('./hub.js');
    log.replaceChildren(...history.map((m, i) => m.role === 'user'
      ? h('div', { class: 'bubble me' }, m.content)
      : h('div', { class: 'bubble ai' }, renderAnswer(m.content, sources),
          m.meta ? h('div', { class: 'meta' }, m.meta) : null,
          i === history.length - 1 && m.followups?.length ? h('div', { class: 'chips followups' }, h('span', { class: 'meta' }, 'Ask next:'), ...m.followups.map(f => h('button', { type: 'button', class: 'chip pick', onclick: () => ask(f) }, f))) : null)));
    startersEl.hidden = history.length > 0;
    if (postB) postB.hidden = !history.some(m => m.role === 'assistant');
    clearB.hidden = saveB.hidden = !history.length;
  }
  startersEl.append(...starters.map(s => h('button', { type: 'button', class: 'chip pick', onclick: () => ask(s) }, s)));

  async function ask(text) {
    const q = String(text || '').trim();
    if (busy) return;
    if (q.length < 4) { toast('Type a question'); return; }
    const { online, user } = await import('./backend.js');
    if (!sources.some(s => s.text)) { toast('These articles have no text the AI can read'); return; }
    const cloudOk = online() && !!user();
    if ((engineSel === 'cloud' || engineSel === 'gemma') && !cloudOk) { const { openSignIn } = await import('./backend.js'); if (online()) openSignIn(); else toast('The cloud engine needs Evidara accounts; choose On my device'); return; }
    busy = true; sendB.disabled = true; input.value = '';
    import('./stats.js').then(S => S.track('ai', `${mode} · ${depth}`)).catch(() => {});
    const prior = history.map(m => ({ role: m.role, content: m.content }));
    history.push({ role: 'user', content: q }); draw();
    const wait = h('div', { class: 'bubble ai' }, h('span', { class: 'spinner' }), mode === 'study' ? ' The study is answering…' : ' Evidara AI is reading the studies…');
    log.append(wait); wait.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const src = sources.map(s => ({ title: s.title, journal: s.journal, year: s.year, doi: s.doi, text: s.text }));
    const onDevice = async (why) => {
      const L = await import('./localai.js');
      wait.replaceChildren(h('span', { class: 'spinner' }), ` ${why ? why + ' ' : ''}Answering on your device…`);
      const r = await L.ask({ question: q, sources: src, mode, level, history: prior,
        onProgress: (p, txt) => { wait.replaceChildren(h('span', { class: 'spinner' }), ` Preparing the open-source model on your device (first time only): ${Math.round(p * 100)}% · ${String(txt).slice(0, 80)}`); },
        onToken: txt => { wait.textContent = txt; } });
      return r;
    };
    try {
      let r = null;
      if (engineSel !== 'device' && cloudOk) {
        try { const A = await import('./api.js'); r = await A.askAI(q, src, depth, level, { mode, history: prior, engine: engineSel === 'gemma' ? 'gemma' : 'free' }); }
        catch (e) { if (engineSel === 'cloud' || engineSel === 'gemma') throw e; r = await onDevice(`The cloud engine is unavailable (${e.message.slice(0, 80)}).`); }
      } else r = await onDevice(engineSel === 'auto' && !cloudOk ? 'Not signed in, so' : '');
      history.push({ role: 'assistant', content: r.answer, followups: r.followups || [],
        meta: `${r.model}${r.cached ? ' · from cache' : ''} · open-source AI: check citations against the paper${r.quality ? ` · quality ${r.quality.score}/100 (${r.quality.intent}${r.quality.retried ? ', repaired from ' + r.quality.before : ''}; admins only)` : ''}` });
    } catch (e) { history.pop(); toast(e.message); input.value = q; }
    persist(); busy = false; sendB.disabled = false; draw();
    // Credit a substantive discussion once per conversation — the server AI-checks it is genuine, on-topic engagement.
    { const userMsgs = history.filter(m => m.role === 'user'); if (userMsgs.length >= 2) import('./credits.js').then(C => C.awardCredit('discuss', 'talk:' + cid, { text: userMsgs.map(m => m.content).join('\n').slice(0, 4000), topic: (opts.subject || sources[0]?.title || title || '').slice(0, 160) })).catch(() => {}); }
  }

  // Turn the discussion into a member post others can comment on and build from.
  function postSheet() {
    const lastA = [...history].reverse().find(m => m.role === 'assistant');
    const lastQ = [...history].reverse().find(m => m.role === 'user');
    const srcList = sources.slice(0, 12).map((s, i) => `[${i + 1}] ${s.title}${s.doi ? ' doi:' + s.doi : ''}`).join('\n');
    const titleIn = h('input', { type: 'text', maxlength: 120, value: lastQ ? lastQ.content.slice(0, 120) : (title || 'Research idea') });
    const body = h('textarea', { rows: 12, maxlength: 2200 });
    body.value = `${plain(lastA?.content || '')}\n\nSources:\n${srcList}\n\n(Drafted with Evidara AI from the sources above; edited and posted by me.)`.slice(0, 2150);
    const tags = h('input', { type: 'text', value: '#idea #evidence', placeholder: '#tags' });
    const ok = h('input', { type: 'checkbox' });
    const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Post to Evidara' });
    const close = () => m.remove();
    m.append(h('div', { class: 'modal-card glass' }, h('div', { class: 'rhead' }, h('h2', {}, 'Post to Evidara'), h('button', { class: 'btn ghost small', type: 'button', onclick: close }, 'Close')),
      h('p', { class: 'meta' }, 'Share your synthesis, critique or idea so other members can discuss and build on it. Edit it so it says what you mean; it is posted under your name and labelled as drafted with AI.'),
      h('label', { class: 'f' }, 'Title', titleIn), h('label', { class: 'f' }, 'Post', body), h('label', { class: 'f' }, 'Tags', tags),
      h('label', { class: 'row agree' }, ok, 'I have checked this against the studies, and no patient can be identified'),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        if (!ok.checked) { toast('Please confirm the check first'); return; }
        try {
          const { api } = await import('./backend.js');
          const caption = `${titleIn.value.trim()}\n\n${body.value.trim()}`.slice(0, 2200);
          const tg = (tags.value.match(/#[\w-]{2,40}/g) || []).map(t => t.slice(1)).concat(['evidara-ai']).slice(0, 8);
          const r = await api('/mposts', { method: 'POST', body: { kind: 'thought', caption, tags: tg, noPatients: true } });
          import('./stats.js').then(S => S.track('feature', 'posted AI discussion')).catch(() => {});
          import('./credits.js').then(C => C.awardCredit('contribute', 'mp:' + r.id, { text: body.value.trim().slice(0, 4000), topic: titleIn.value.trim().slice(0, 160), title: titleIn.value.trim().slice(0, 120) })).catch(() => {});
          toast('Posted. Members can now discuss it.'); close(); location.hash = `#mp/${r.id}`;
        } catch (e) { toast(e.message); }
      } }, 'Post'))));
    m.addEventListener('click', e => { if (e.target === m) close(); });
    document.body.append(m);
  }

  const el = h('div', { class: 'card talk' },
    h('div', { class: 'rhead' }, h('h3', {}, title || (mode === 'study' ? 'Talk to this study' : 'Discuss these studies')), h('div', { class: 'row' }, depthSeg, saveB, clearB, histA)),
    intro ? h('p', { class: 'meta' }, intro) : null,
    engHint, log, startersEl, h('div', { class: 'talkinput' }, input, h('div', { class: 'row' }, sendB, postB)));
  el.ask = ask; el.setLevel = l => { level = l; };
  draw();
  return el;
}
