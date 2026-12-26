// "Discuss this study" card: two AI hosts discuss the paper (and the studies around it), every line checked against
// the paper's own text. Shared by #paper and #article. Each generated discussion is KEPT as a record on this device
// (IndexedDB), so it survives a reload and can be replayed, read as a transcript, or removed — it is not thrown away
// when the player closes. No content is authored here: makeAudio quotes the sources and removes any line it cannot
// verify. The record is the same audio overview object the Notebook Studio produces.
import { h, toast } from './util.js';
import { idb } from './idb.js';

const DKEY = k => 'aidisc:' + k;
export async function savedDiscussions(key) { return (await idb.get(DKEY(key))) || []; }
async function persistDiscussion(key, out) {
  const list = await savedDiscussions(key);
  if (!list.some(x => x.id === out.id)) list.unshift(out);
  await idb.set(DKEY(key), list.slice(0, 12));
}
async function removeDiscussion(key, id) {
  await idb.set(DKEY(key), (await savedDiscussions(key)).filter(x => x.id !== id));
}

// A minimal Notebook-Studio context built from one paper, enough for makeAudio / playSaved / transcriptView.
async function studioCtx(a, getFull) {
  const N = await import('./nbsrc.js');
  let doc = null;
  const kid = a.pmcid || a.doi;
  if (kid) { try { doc = N.makeDoc(await N.readPaper(kid)); } catch { /* build from what we already have */ } }
  if (!doc || !(doc.sections || []).some(s => (s.paras || []).length > 2)) {
    const full = (typeof getFull === 'function' ? getFull() : null) || null;
    const abs = String(a.abstractHtml || a.abstract || '').replace(/<[^>]+>/g, ' ');
    const secs = [{ title: 'Abstract', paras: abs.split(/\n+/).map(s => s.trim()).filter(Boolean) },
      ...(((full && full.sections) || []).map(s => ({ title: s.title, paras: String(s.text || '').split(/\n+/).filter(Boolean) })))];
    doc = N.makeDoc({ kind: 'Paper', title: a.title, sections: secs }, { name: a.title });
    doc.meta = { doi: a.doi, journal: a.journal, year: a.year, oa: a.license || '', findRelated: true };
  }
  let docs = [doc];
  return { included: () => docs.filter(d => d.on !== false), docs: () => docs, addDocs: async more => { docs = docs.concat(more); },
    persist: async () => {}, save: async () => {}, title: () => a.title, bookId: () => 'paper:' + (a.pmcid || a.doi || a.id || 'x'), openRef: () => {} };
}

export function discussCard(a, getFull) {
  const key = a.pmcid || a.doi || a.id || a.title || 'x';
  const recordsBox = h('div', { class: 'aidisc-records' });
  let ctxP = null;
  const getCtx = () => (ctxP ||= studioCtx(a, getFull));

  async function drawRecords() {
    const list = await savedDiscussions(key);
    if (!list.length) { recordsBox.replaceChildren(); return; }
    const St = await import('./nbstudio.js');
    const ctx = await getCtx();
    recordsBox.replaceChildren(
      h('h4', {}, `Your AI discussions (${list.length})`),
      h('p', { class: 'meta' }, 'Kept on this device. Play again, read the transcript, or remove.'),
      ...list.map(out => h('details', { class: 'card aidisc-rec' },
        h('summary', {},
          h('span', {}, `${out.formatName || 'AI discussion'} · ${new Date(out.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${out.chapters?.length || 0} chapters`),
          h('button', { class: 'linkbtn', type: 'button', onclick: e => { e.preventDefault(); e.stopPropagation(); removeDiscussion(key, out.id).then(drawRecords); } }, 'Remove')),
        St.transcriptView(ctx, out))));
  }

  const FMT = [['vision', 'Vision & direction briefing'], ['praise', 'Appreciative discussion'], ['debate', 'Debate'], ['critique', 'Critique']];
  const fmtSel = h('select', { 'aria-label': 'Kind of discussion' }, ...FMT.map(([k, l]) => h('option', { value: k }, l)));
  fmtSel.value = localStorage.getItem('evd:discFmt') || 'vision';
  fmtSel.addEventListener('change', () => localStorage.setItem('evd:discFmt', fmtSel.value));
  const btn = h('button', { class: 'btn', type: 'button' }, '🎧 Start an AI discussion');
  btn.addEventListener('click', async () => {
    const B = await import('./backend.js');
    if (!B.online()) { toast('The AI discussion needs the Evidara server'); return; }
    if (!B.user()) { B.openSignIn(); return; }
    btn.disabled = true; const old = btn.textContent;
    try {
      const St = await import('./nbstudio.js');
      const ctx = await getCtx();
      ctx.save = async (kind, out) => { if (kind === 'audio' && out) { try { out.formatName = (FMT.find(f => f[0] === fmtSel.value) || FMT[0])[1]; await persistDiscussion(key, out); } catch { /* record is best-effort */ } } };
      const ui = { step: t => { btn.textContent = t.slice(0, 70); }, plan: chs => { btn.textContent = `Writing ${chs.length} chapters… it starts playing soon`; },
        chapter: () => {}, playing: () => toast('The discussion is playing in the bar below — and kept here as a record') };
      await St.makeAudio(ctx, { format: fmtSel.value, length: 'normal', level: 'intermediate', focus: '', related: true, deep: false }, ui);
      btn.textContent = '🎧 Start another AI discussion';
      await drawRecords();
    } catch (e) { toast(e.message); btn.textContent = old; }
    btn.disabled = false;
  });

  const card = h('div', { class: 'card' }, h('h3', {}, 'Discuss this study'),
    h('p', { class: 'meta' }, 'Two hosts discuss this study and the studies around it — open-source AI, every line checked against the paper’s own text, played with natural voices. Each discussion is kept here as a record you can replay.'),
    h('p', { class: 'meta' }, 'The Vision & direction briefing covers: a read-next summary, what the study is looking for, where the topic is heading, which studies agree or differ, views in the field, impact, future direction, the hosts’ thoughts and an alternative vision. Reflections are labelled as the hosts’ own, not findings.'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' }, fmtSel, btn), recordsBox);
  drawRecords();
  return card;
}
