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

  // ---- 1 · MCQs — server-authoritative: a set fixed to you, graded once, no re-roll, no retry (anti-falsification) ----
  // Signed in + online: the SERVER builds your personal set from the study's own text, seeded from your member id so no
  // two people get the same five, and grades it exactly once. The browser never receives the answer key until after it
  // submits, and the score the credit uses comes only from the server — it can't be re-rolled or self-reported. Offline
  // or signed out: a local practice quiz (reveal-on-click), clearly not graded and not credit-bearing.
  let quiz = [], answered = [], serverMode = false, issued = false, graded = false, reveal = null, serverScore = null, busy = false;
  const canGrade = () => online() && !!user();
  const sentencesNow = () => (typeof getSentences === 'function' ? getSentences() : []).filter(Boolean);

  function buildLocalPractice() {
    quiz = makeQuiz({ key, title, design, sentences: sentencesNow() }, 5);
    answered = quiz.map(() => null); serverMode = false; issued = true; graded = false; reveal = null; serverScore = null;
  }
  async function issueServer() {
    busy = true; drawQuiz();
    try {
      const r = await api('/quiz', { method: 'POST', body: { key, title, design, sentences: sentencesNow() } });
      serverMode = true; issued = true; graded = !!r.graded; serverScore = r.graded ? r.correct : null; reveal = r.reveal || null;
      quiz = (r.questions || []).map(q => ({ ...q, answer: null }));   // the client never holds the answer key
      answered = quiz.map(() => null);
      if (graded) answered = quiz.map(() => '✓');                      // locked view: we only know the score, not past picks
    } catch (e) { toast('Could not start the check: ' + e.message); buildLocalPractice(); }
    busy = false; drawQuiz();
  }
  async function gradeServer() {
    if (graded || busy || answered.some(v => v == null)) return;
    busy = true; drawQuiz();
    try {
      const r = await api('/quiz/grade', { method: 'POST', body: { key, picks: answered } });
      graded = true; serverScore = r.correct; reveal = r.reveal || null;
    } catch (e) { toast(e.message); }
    busy = false; drawQuiz();
  }

  const headRow = right => h('div', { class: 'rhead' }, h('h4', {}, '1 · Quick check (5 questions)'), right || null);
  const drawQuiz = () => {
    if (busy) { quizBox.replaceChildren(headRow(), h('p', { class: 'meta' }, h('span', { class: 'spinner' }), ' Working…')); return; }

    // Intro — not started yet
    if (!issued) {
      if (canGrade()) {
        quizBox.replaceChildren(headRow(),
          h('p', { class: 'meta' }, 'Your five questions are built on the server from this study’s own text and are fixed to you — different from anyone else’s. They are graded once on the server: no re-rolling to an easier set, and no retry after the answers show. That’s what makes the credit real.'),
          h('button', { class: 'btn small', type: 'button', onclick: issueServer }, 'Start my check'));
      } else {
        quizBox.replaceChildren(headRow(h('span', { class: 'chip sm' }, 'Practice')),
          h('p', { class: 'meta' }, online() ? 'Sign in to take your graded check and earn credits. You can practise meanwhile — practice is not graded and earns nothing.' : 'You’re offline, so this is practice only — not graded.'),
          h('button', { class: 'btn small ghost', type: 'button', onclick: () => { buildLocalPractice(); drawQuiz(); } }, 'Practise with sample questions'));
      }
      return;
    }

    // Issued but the study text was too thin to build a set
    if (!quiz.length) {
      quizBox.replaceChildren(headRow(),
        h('p', { class: 'meta' }, 'There isn’t enough readable text in this study yet to build the check (the full text may still be loading). You can still write your reflection below.'),
        canGrade() ? h('button', { class: 'linkbtn', type: 'button', onclick: issueServer }, '↻ Try again') : null);
      return;
    }

    const practice = !serverMode;
    const done = answered.filter(v => v != null).length;
    const right = graded ? h('span', { class: 'meta' }, `Score ${serverScore}/${quiz.length} · final`)
      : practice ? h('span', { class: 'chip sm' }, 'Practice')
      : h('span', { class: 'meta' }, `${done}/${quiz.length} answered`);

    quizBox.replaceChildren(headRow(right),
      ...quiz.map((q, qi) => {
        const picked = answered[qi];
        const revealed = practice ? picked != null : graded;         // practice reveals per click; server reveals only after grading
        const ansText = practice ? q.answer : (reveal && reveal[qi] ? reveal[qi].answer : null);
        const srcText = practice ? q.source : (reveal && reveal[qi] ? reveal[qi].source : null);
        return h('div', { class: 'reflect-q' }, h('p', { class: 'qtext' }, q.text),
          h('div', { class: 'qopts' }, ...q.options.map(o => {
            const isPicked = picked != null && String(o).toLowerCase() === String(picked).toLowerCase();
            const isAns = revealed && ansText != null && String(o).toLowerCase() === String(ansText).toLowerCase();
            let cls = 'qopt';
            if (revealed) { if (isAns) cls += ' right'; else if (isPicked) cls += ' wrong'; }
            else if (isPicked) cls += ' chosen';
            const locked = graded || (practice && picked != null);
            return h('button', { type: 'button', class: cls, disabled: locked, onclick: () => { answered[qi] = o; drawQuiz(); } }, o);
          })),
          revealed && srcText ? h('p', { class: 'meta' }, 'From the study: ', h('i', {}, srcText)) : null);
      }),
      graded ? h('p', { class: 'note' }, 'This check is graded and locked. The score above is what counts toward your credit — it was worked out on the server, not in your browser.')
      : practice ? h('div', { class: 'row' },
          h('button', { class: 'linkbtn', type: 'button', onclick: () => { buildLocalPractice(); drawQuiz(); } }, '↻ New practice questions'),
          canGrade() ? h('button', { class: 'btn small', type: 'button', onclick: issueServer }, 'Take the graded check') : null)
      : h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' },
          h('span', { class: 'meta' }, done < quiz.length ? 'Answer all five, then submit — you can’t change them afterwards.' : 'Ready to submit. This is final.'),
          h('button', { class: 'btn small', type: 'button', disabled: done < quiz.length, onclick: gradeServer }, 'Submit answers (final)')));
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
    const mcqTotal = graded ? quiz.length : 0, mcqCorrect = graded ? (serverScore || 0) : 0;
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

  drawQuiz(); drawLong();
  card.replaceChildren(
    h('div', { class: 'rhead' }, h('h3', {}, 'Reflect & earn credits'), h('a', { class: 'btn small ghost', href: '#credits' }, 'Credit race ›')),
    h('p', { class: 'meta' }, 'Check your understanding, then publish your own reflection on this study for everyone to read. Your five questions are built from the study’s own text (no AI), fixed to you and graded once on the server — so the score is earned, not gamed. Credits scale with that score and your effort.'),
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
