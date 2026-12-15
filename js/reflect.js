// Study reflections: a learner's activity shown under each study / article.
//  1 · five MCQs built from the study's own text (no AI; a random salt asks different ones each attempt),
//  2 · a one-sentence takeaway, 3 · a short answer (both private, for your own learning),
//  4 · a long reflection — typed, live audio recording, or uploaded audio — PUBLISHED under the study for all to read.
// Everyone can read the public reflections (grouped All / Verified professionals / Members); posting needs sign-in.
// Patient-identifying text is blocked. Credits scale with the MCQ score and effort, and feed the credit race.
import { h, toast, splitSentences } from './util.js';
import { makeQuiz } from './learning.js';
import { studyDesign } from './verify.js';
import { online, user, api, openSignIn } from './backend.js';

const PATIENT = [/\b\d{4}\s?\d{4}\s?\d{4}\b/, /\b(MRN|UHID|IP ?No|OPD ?No)\b/i, /\b(DOB|date of birth)\b/i, /\b\d{2}[\/-]\d{2}[\/-](19|20)\d{2}\b/, /\b[6-9]\d{9}\b/];
const screen = t => PATIENT.some(re => re.test(String(t || '')));
const wc = t => (String(t).match(/\S+/g) || []).length;
const blobToDataUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });

export function reflectionCard(a, getSentences) {
  const key = a.pmcid || a.doi || a.id || a.title;
  const title = a.title || '';
  let design = ''; try { design = studyDesign(a); } catch { design = a.pubTypes?.[0] || ''; }
  const card = h('div', { class: 'card reflect' });
  const quizBox = h('div', { class: 'reflect-quiz' });
  const listBox = h('div', { class: 'reflect-list' });

  // ---- 1 · MCQs ----
  let quiz = [], answered = [], salt = Math.floor(Math.random() * 1e6);
  const buildQuiz = () => {
    const sentences = (typeof getSentences === 'function' ? getSentences() : []).filter(Boolean);
    quiz = makeQuiz({ key, title, design, sentences }, 5, salt);
    answered = quiz.map(() => null);
  };
  const scoreNow = () => answered.filter((v, i) => v != null && String(v).toLowerCase() === String(quiz[i]?.answer).toLowerCase()).length;
  const drawQuiz = () => {
    if (!quiz.length) { quizBox.replaceChildren(h('div', { class: 'rhead' }, h('h4', {}, '1 · Quick check')), h('p', { class: 'meta' }, 'Not enough text in this study yet to build questions (the full text may still be loading). You can still write your reflection below.')); return; }
    const done = answered.filter(v => v != null).length;
    quizBox.replaceChildren(
      h('div', { class: 'rhead' }, h('h4', {}, '1 · Quick check (5 questions)'), h('span', { class: 'meta' }, done === quiz.length ? `Score ${scoreNow()}/${quiz.length}` : `${done}/${quiz.length} answered`)),
      ...quiz.map((q, qi) => {
        const picked = answered[qi];
        return h('div', { class: 'reflect-q' }, h('p', { class: 'qtext' }, q.text),
          h('div', { class: 'qopts' }, ...q.options.map(o => {
            const isPicked = picked != null && String(o).toLowerCase() === String(picked).toLowerCase();
            const isAns = String(o).toLowerCase() === String(q.answer).toLowerCase();
            const cls = 'qopt' + (picked != null ? (isAns ? ' right' : (isPicked ? ' wrong' : '')) : '');
            return h('button', { type: 'button', class: cls, disabled: picked != null, onclick: () => { answered[qi] = o; drawQuiz(); } }, o);
          })),
          picked != null ? h('p', { class: 'meta' }, 'From the study: ', h('i', {}, q.source)) : null);
      }),
      h('div', { class: 'row' }, h('button', { class: 'linkbtn', type: 'button', onclick: () => { salt = Math.floor(Math.random() * 1e6); buildQuiz(); drawQuiz(); } }, '↻ Ask different questions')));
  };

  // ---- 2/3 · written answers ----
  const oneIn = h('input', { type: 'text', maxlength: 300, placeholder: 'One sentence: the single most important takeaway, in your words' });
  const shortTa = h('textarea', { rows: 3, maxlength: 1400, placeholder: 'Short answer: what did this study show, and how strong is it? (your words, ~25+ words)' });

  // ---- 4 · long answer: type / record / upload ----
  let mode = 'type', audioBlob = null, audioUrl = null, rec = null, recChunks = [], recTimer = null, recSecs = 0;
  const longTa = h('textarea', { rows: 6, maxlength: 7000, placeholder: 'Your reflection (published for everyone): your perspective, what it changes, how you would apply it, what to study next. ~60+ words earns more.' });
  const audioArea = h('div', { class: 'reflect-audio' });
  const longWrap = h('div', {});
  const modeTabs = h('div', { class: 'seg small' }, ...[['type', 'Type'], ['record', 'Record'], ['upload', 'Upload']].map(([m, l]) =>
    h('button', { type: 'button', class: m === mode ? 'on' : '', onclick: () => { mode = m; drawLong(); } }, l)));
  const clearAudio = () => { if (audioUrl) URL.revokeObjectURL(audioUrl); audioBlob = null; audioUrl = null; };
  const audioPreview = () => audioUrl ? h('div', { class: 'row' }, h('audio', { src: audioUrl, controls: true }), h('button', { class: 'linkbtn', type: 'button', onclick: () => { clearAudio(); drawLong(); } }, 'Remove')) : null;
  function drawLong() {
    modeTabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === ({ type: 'Type', record: 'Record', upload: 'Upload' }[mode])));
    if (mode === 'type') { clearAudio(); longWrap.replaceChildren(longTa); }
    else { longWrap.replaceChildren(audioArea); mode === 'record' ? drawRecord() : drawUpload(); }
  }
  function drawRecord() {
    const recording = !!rec && rec.state === 'recording';
    audioArea.replaceChildren(
      h('p', { class: 'meta' }, recording ? `Recording… ${recSecs}s (tap stop)` : (audioUrl ? 'Recorded. Play it back or re-record.' : 'Record your reflection with your microphone (up to 3 minutes).')),
      h('div', { class: 'row' }, recording
        ? h('button', { class: 'btn small', type: 'button', onclick: stopRec }, '■ Stop')
        : h('button', { class: 'btn small', type: 'button', onclick: startRec }, audioUrl ? '● Re-record' : '● Start recording')),
      audioPreview());
  }
  async function startRec() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      clearAudio(); recChunks = []; recSecs = 0;
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => { if (e.data.size) recChunks.push(e.data); };
      rec.onstop = () => { stream.getTracks().forEach(t => t.stop()); audioBlob = new Blob(recChunks, { type: rec.mimeType || 'audio/webm' }); audioUrl = URL.createObjectURL(audioBlob); clearInterval(recTimer); drawRecord(); };
      rec.start(); recTimer = setInterval(() => { recSecs++; if (recSecs >= 180) stopRec(); else drawRecord(); }, 1000); drawRecord();
    } catch (e) { toast('Could not use the microphone: ' + e.message); }
  }
  function stopRec() { try { if (rec && rec.state === 'recording') rec.stop(); } catch { /* ignore */ } }
  function drawUpload() {
    const fin = h('input', { type: 'file', accept: 'audio/*', onchange: () => {
      const f = fin.files[0]; if (!f) return;
      if (f.size > 2.6e6) { toast('Audio must be under ~2.5 MB. Record a shorter clip or compress it.'); return; }
      clearAudio(); audioBlob = f; audioUrl = URL.createObjectURL(f); drawUpload();
    } });
    audioArea.replaceChildren(h('p', { class: 'meta' }, 'Upload an audio file (under ~2.5 MB).'), fin, audioPreview());
  }

  // ---- submit ----
  const creditNote = h('span', { class: 'meta' });
  const submitBtn = h('button', { class: 'btn', type: 'button' }, 'Submit & publish reflection');
  submitBtn.addEventListener('click', async () => {
    if (!online() || !user()) { openSignIn?.(); toast('Sign in to post your reflection and earn credits'); return; }
    const one = oneIn.value.trim(), short = shortTa.value.trim(), long = mode === 'type' ? longTa.value.trim() : '';
    const hasAudio = mode !== 'type' && !!audioBlob;
    if (!hasAudio && wc(long) < 15) { toast('Write at least 15 words, or record/upload audio for your reflection.'); return; }
    for (const t of [one, short, long]) if (screen(t)) { toast('Looks like patient details — remove them first.'); return; }
    const mcqTotal = quiz.length, mcqCorrect = scoreNow();
    submitBtn.disabled = true; const old = submitBtn.textContent; submitBtn.textContent = 'Publishing…';
    try {
      let audio = null;
      if (hasAudio) { if (audioBlob.size > 2.6e6) { toast('Audio too large (~2.5 MB max).'); submitBtn.disabled = false; submitBtn.textContent = old; return; } audio = await blobToDataUrl(audioBlob); }
      const r = await api('/reflections', { method: 'POST', body: { key, title, oneSentence: one, short, long, mcqCorrect, mcqTotal, audio } });
      toast(r.already ? `Reflection updated · ${mcqCorrect}/${mcqTotal} on the check` : `+${r.awarded} credits · ${mcqCorrect}/${mcqTotal} on the check · ${r.total} total`);
      creditNote.textContent = r.already ? 'Updated. (Credit for this study already counted.)' : `Earned ${r.awarded} credits.`;
      await loadList();
    } catch (e) { toast(e.message); }
    submitBtn.disabled = false; submitBtn.textContent = old;
  });

  // ---- public list, grouped into 3 divisions ----
  let division = 'all';
  async function loadList() {
    listBox.replaceChildren(h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading reflections…'));
    if (!online()) { listBox.replaceChildren(h('p', { class: 'meta' }, 'Reflections from the community appear here once the Evidara server is connected.')); return; }
    try { drawList((await api('/reflections?key=' + encodeURIComponent(key))).reflections || []); }
    catch (e) { listBox.replaceChildren(h('p', { class: 'meta' }, 'Could not load reflections: ' + e.message)); }
  }
  function drawList(all) {
    const verified = all.filter(x => x.verified), members = all.filter(x => !x.verified);
    const pick = division === 'verified' ? verified : division === 'members' ? members : all;
    const tabs = h('div', { class: 'seg small' }, ...[['all', `All (${all.length})`], ['verified', `Verified professionals (${verified.length})`], ['members', `Members (${members.length})`]].map(([d, l]) =>
      h('button', { type: 'button', class: d === division ? 'on' : '', onclick: () => { division = d; drawList(all); } }, l)));
    const items = pick.length ? pick.map(reflItem) : [h('div', { class: 'empty' }, division === 'all' ? 'No reflections yet. Be the first to share your understanding.' : 'None in this group yet.')];
    listBox.replaceChildren(h('div', { class: 'rhead' }, h('h4', {}, 'Reflections from the community'), h('span', { class: 'meta' }, 'Individual learner perspectives · not peer-reviewed')), tabs, h('div', { class: 'reflect-items' }, ...items));
  }
  function reflItem(x) {
    return h('div', { class: 'reflect-item card' },
      h('div', { class: 'reflect-by' }, h('span', { class: 'av' }, String(x.name || 'M').slice(0, 2).toUpperCase()),
        h('b', {}, x.name || 'Member'), x.memberId ? h('span', { class: 'idbadge sm' }, x.memberId) : null,
        x.verified ? h('span', { class: 'chip ok sm' }, 'Verified pro') : h('span', { class: 'chip sm' }, 'Member'),
        x.mcqTotal ? h('span', { class: 'meta' }, `check ${x.mcqCorrect}/${x.mcqTotal}`) : null,
        h('span', { class: 'meta' }, new Date(x.at).toLocaleDateString())),
      x.oneSentence ? h('p', { class: 'reflect-one' }, '“', x.oneSentence, '”') : null,
      x.audio ? h('audio', { src: x.audio, controls: true, preload: 'none' }) : null,
      x.longText ? h('p', { class: 'reflect-long' }, x.longText) : null,
      x.mine ? h('button', { class: 'linkbtn', type: 'button', onclick: async () => { if (!confirm('Remove your reflection?')) return; try { await api('/reflections/delete', { method: 'POST', body: { id: x.id } }); await loadList(); } catch (e) { toast(e.message); } } }, 'Remove') : null);
  }

  buildQuiz(); drawQuiz(); drawLong();
  card.replaceChildren(
    h('div', { class: 'rhead' }, h('h3', {}, 'Reflect & earn credits'), h('a', { class: 'btn small ghost', href: '#credits' }, 'Credit race ›')),
    h('p', { class: 'meta' }, 'Check your understanding, then publish your own reflection on this study for everyone to read. Questions are built from the study’s own text (no AI). Credits scale with your score and effort.'),
    quizBox,
    h('div', { class: 'reflect-write' },
      h('h4', {}, '2 · One-sentence takeaway'), oneIn,
      h('h4', {}, '3 · Short answer'), shortTa,
      h('h4', {}, '4 · Your reflection (published)'), modeTabs, longWrap,
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:8px' }, creditNote, submitBtn)),
    h('p', { class: 'note' }, 'Published reflections are visible to everyone and screened for patient-identifying details. They are individual perspectives, not peer-reviewed or medical advice. Credits are an Evidara learning record, not accredited CME/CPD.'),
    listBox);
  loadList();
  return card;
}

// Credit race leaderboard (used on #credits).
export function leaderboardWidget() {
  const box = h('div', { class: 'card leaderboard' }, h('div', { class: 'rhead' }, h('h3', {}, 'Credit race'), h('span', { class: 'meta' }, 'Top learners by credits')), h('div', { class: 'meta' }, h('span', { class: 'spinner' }), ' Loading…'));
  if (!online()) { box.replaceChildren(h('h3', {}, 'Credit race'), h('p', { class: 'meta' }, 'The leaderboard appears once the Evidara server is connected.')); return box; }
  api('/leaderboard').then(r => {
    const rows = r.board || [], me = r.me;
    box.replaceChildren(
      h('div', { class: 'rhead' }, h('h3', {}, 'Credit race'), h('span', { class: 'meta' }, 'Top learners by credits')),
      me ? h('p', { class: 'meta' }, me.listed ? `You are #${me.rank} with ${me.points} credit${me.points === 1 ? '' : 's'}.` : `You have ${me.points} credit${me.points === 1 ? '' : 's'}. Set your Evidara ID in your profile to appear on the public board.`) : null,
      rows.length ? h('ol', { class: 'lb' }, ...rows.map(x => h('li', { class: 'lb-row' + (me && x.memberId === me.memberId ? ' me' : '') },
        h('span', { class: 'lb-rank' }, '#' + x.rank),
        h('span', { class: 'av' }, String(x.name || 'M').slice(0, 2).toUpperCase()),
        h('b', {}, x.name || 'Member'), x.verified ? h('span', { class: 'chip ok sm' }, 'Verified') : null, h('span', { class: 'idbadge sm' }, x.memberId),
        h('span', { class: 'lb-pts' }, x.points + ' cr'), h('span', { class: 'meta' }, x.items + ' items')))) : h('p', { class: 'meta' }, 'No ranked learners yet — earn credits to get on the board.'));
  }).catch(e => box.replaceChildren(h('h3', {}, 'Credit race'), h('p', { class: 'meta' }, 'Could not load the leaderboard: ' + e.message)));
  return box;
}
