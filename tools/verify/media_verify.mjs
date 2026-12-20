// Client-side verification for the "Watch & listen" (#media) tasking and its ties into
// Mind trees and the study guide. Drives the REAL site modules in headless Chromium and
// asserts behaviour independent of any API key — so the whole client half is proven before
// the owner sets YOUTUBE_API_KEY and deploys the Worker.
//
// Covers, as shipped this session:
//   1  Per-clip notes + "add to Mind tree"  (addMediaNodeToTree / findMediaNote / listMediaNotes)
//   2  Curated YouTube channels — sport & learning groups, resolved channel IDs (allowlist.json)
//   3  Mind-tree notes shown in the study guide  ("Your notes & saved clips", #g-notes)
//   4  Note-count chip on the Study-guides hub
//   5  Clickable note count → opens that topic's single guide, scrolled to the notes
//   6  One merged store (clip note = mind-tree note; no legacy evd:media:notes)
//   7  YouTube-only hub: request contract, normalization (never re-hosted), degrade, render, live run
//   8  Attribution page matches (YouTube Live; open-media sources Not shown / Future stage)
//
// Run:  (start a static server at the site root first, e.g. port 8791)
//   BASE_URL=http://localhost:8791 CHROME=<chromium path> node tools/verify/media_verify.mjs
// Env:  BASE_URL (default http://localhost:8791), CHROME, CDP_PORT, PROFILE.  Exit code 0 = all pass.

import { launch } from './cdp.mjs';

const BASE = (process.env.BASE_URL || 'http://localhost:8791').replace(/\/$/, '');
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

// A fetch stub (installed in the page) that captures /media/* calls and returns a live-shaped
// Worker response. window.__mode switches between live / disabled / error / throw.
const STUB = `(()=>{
  window.__cap=[];
  const real=window.__realfetch||(window.__realfetch=window.fetch.bind(window));
  const liveItem=(id,cc)=>({ source: cc?'youtube_cc':'youtube', kind:'video', title:(cc?'[CC] ':'')+'Squat biomechanics explained', creator:'Squat University', published:'2024-03-01T00:00:00Z', duration:734, thumb:'https://i.ytimg.com/vi/'+id+'/mqdefault.jpg', url:'https://www.youtube.com/watch?v='+id, embed:'https://www.youtube-nocookie.com/embed/'+id, topics:['sc','physio'], license:{ code: cc?'cc-by':'youtube-std', verified: !!cc }, attribution:'Squat University', provenance:'YouTube Data API v3' });
  window.__mode='live';
  window.fetch=(u,opts)=>{
    const url=String(u);
    if(url.includes('/media/youtube')){
      window.__cap.push(url);
      if(window.__mode==='live')     return Promise.resolve(new Response(JSON.stringify({items:[liveItem('aaaaaaaaaaa',false),liveItem('bbbbbbbbbbb',true)]}),{status:200,headers:{'content-type':'application/json'}}));
      if(window.__mode==='disabled') return Promise.resolve(new Response(JSON.stringify({items:[],disabled:true}),{status:200,headers:{'content-type':'application/json'}}));
      if(window.__mode==='error')    return Promise.resolve(new Response(JSON.stringify({error:'Not found'}),{status:404,headers:{'content-type':'application/json'}}));
      if(window.__mode==='throw')    return Promise.reject(new Error('network down'));
    }
    return real(u,opts);
  };
  return 'stub';
})()`;

const RESET = `(async()=>{
  localStorage.clear(); sessionStorage.clear();
  try { const { idb } = await import('/js/idb.js'); for (const k of await idb.keys('pm:')) await idb.del(k); } catch {}
  return 'reset';
})()`;

const d = o => JSON.stringify(o);

const c = await launch();
try {
  // ======================================================================= 7a. Request contract + normalization
  await c.navigate(`${BASE}/#media`, 2400);
  await c.ev(STUB);
  const contract = await c.ev(`(async()=>{
    const A=await import('/js/media_adapters.js'); const C=(await import('/js/config.js')).CONFIG;
    window.__cap.length=0; window.__mode='live';
    const recs=await A.searchYouTube('squat biomechanics',{topics:['sc'],max:24,order:'relevance'});
    const chAt=window.__cap.length;
    const chRecs=await A.searchYouTubeChannel('UCyPYQTT20IgzVw92LDvtClw',{topics:['sc'],max:18});
    const p0=new URL(window.__cap[0]).searchParams, p1=new URL(window.__cap[chAt]).searchParams;
    const r0=recs[0]||{}, r1=recs[1]||{};
    return JSON.stringify({
      startsWithApi: window.__cap[0].startsWith(C.apiUrl+'/media/youtube?'),
      sp:{q:p0.get('q'),topics:p0.get('topics'),max:p0.get('max'),order:p0.get('order')},
      ch:{q:p1.get('q'),channel:p1.get('channel'),order:p1.get('order')},
      n:recs.length, nch:chRecs.length,
      r0:{source:r0.source,embedNoCookie:/youtube-nocookie\\.com\\/embed\\//.test(r0.embed||''),file:r0.file,rehostable:r0.rehostable},
      r1:{source:r1.source,licCode:r1.license&&r1.license.code,verified:r1.license&&r1.license.verified,file:r1.file,rehostable:r1.rehostable}
    });
  })()`);
  { const r = JSON.parse(contract);
    check('contract: request built from CONFIG.apiUrl /media/youtube', r.startsWithApi, contract.slice(0, 0));
    check('contract: search params q/topics/max/order', r.sp.q === 'squat biomechanics' && r.sp.topics === 'sc' && r.sp.max === '24' && r.sp.order === 'relevance', d(r.sp));
    check('contract: channel pull — empty q, channel id, order=date', r.ch.q === '' && r.ch.channel === 'UCyPYQTT20IgzVw92LDvtClw' && r.ch.order === 'date', d(r.ch));
    check('contract: two records mapped (search + channel)', r.n === 2 && r.nch === 2, `n=${r.n} nch=${r.nch}`);
    check('normalize: standard video → youtube, youtube-nocookie embed, never re-hosted', r.r0.source === 'youtube' && r.r0.embedNoCookie && r.r0.file === null && r.r0.rehostable === false, d(r.r0));
    check('normalize: CC-marked video → youtube_cc/cc-by/verified, STILL not re-hosted', r.r1.source === 'youtube_cc' && r.r1.licCode === 'cc-by' && r.r1.verified === true && r.r1.file === null && r.r1.rehostable === false, d(r.r1));
  }

  // ======================================================================= 7b. Adapter degrade paths
  const degrade = await c.ev(`(async()=>{
    const A=await import('/js/media_adapters.js'); const o={};
    window.__mode='disabled'; o.disabled=(await A.searchYouTube('x squat',{max:5})).length;
    window.__mode='error';    o.error   =(await A.searchYouTube('x squat',{max:5})).length;
    window.__mode='throw';    o.thrown  =(await A.searchYouTube('x squat',{max:5})).length;
    return JSON.stringify(o);
  })()`);
  { const r = JSON.parse(degrade); check('degrade: disabled/error/network-throw all return 0 records (no crash)', r.disabled === 0 && r.error === 0 && r.thrown === 0, degrade); }

  // ======================================================================= 7c. DOM render (card + player)
  const render = await c.ev(`(async()=>{
    const M=await import('/js/media.js'); const H=await import('/js/mediahub.js');
    const rec=M.normalizeRecord({source:'youtube',kind:'video',title:'Squat biomechanics explained',creator:'Squat University',duration:734,thumb:'https://i.ytimg.com/vi/aaaaaaaaaaa/mqdefault.jpg',url:'https://www.youtube.com/watch?v=aaaaaaaaaaa',embed:'https://www.youtube-nocookie.com/embed/aaaaaaaaaaa',topics:['sc'],license:{code:'youtube-std',verified:false},attribution:'Squat University'});
    const card=H.mediaCardEl(rec,{researchQ:'squat biomechanics'}); document.body.appendChild(card);
    const title=card.querySelector('.media-ctitle')?.textContent;
    const badge=card.querySelector('.chips .chip.sm')?.textContent;
    const noteBtn=!!card.querySelector('.mn-notebtn');
    H.openMediaPlayer(rec,{researchQ:'squat biomechanics'});
    const iSrc=document.querySelector('.media-modal .media-stage iframe')?.getAttribute('src');
    H.closeMediaPlayer();
    return JSON.stringify({ title, badge, noteBtn, nocookie:/youtube-nocookie\\.com\\/embed\\//.test(iSrc||'') });
  })()`);
  { const r = JSON.parse(render);
    check('render: card shows title + "YouTube" badge + a Note button', r.title === 'Squat biomechanics explained' && r.badge === 'YouTube' && r.noteBtn, d(r));
    check('render: player uses the youtube-nocookie embed', r.nocookie, d(r)); }

  // ======================================================================= 7d. Live run() end-to-end
  const liveRun = await c.ev(`(async()=>{
    window.__mode='live'; const H=await import('/js/mediahub.js'); await H.mediaPage([]);
    const input=document.querySelector('.bigsearch'); input.value='squat biomechanics';
    [...document.querySelectorAll('.media-searchrow .btn')].find(b=>/Search/.test(b.textContent)).click();
    await new Promise(r=>setTimeout(r,500));
    return JSON.stringify({ cards: document.querySelectorAll('.media-grid .media-card').length, status:(document.querySelector('.media-status')?.textContent||'').slice(0,90) });
  })()`);
  { const r = JSON.parse(liveRun); check('live run(): grid renders 2 cards with an education-first status', r.cards === 2 && /education-first/.test(r.status), d(r)); }

  // ======================================================================= 7e. Key-off fallback (UI)
  const fallback = await c.ev(`(async()=>{
    window.__mode='error'; const H=await import('/js/mediahub.js'); await H.mediaPage([]);
    const input=document.querySelector('.bigsearch'); input.value='squat biomechanics';
    [...document.querySelectorAll('.media-searchrow .btn')].find(b=>/Search/.test(b.textContent)).click();
    await new Promise(r=>setTimeout(r,400));
    const st=document.querySelector('.media-status');
    return JSON.stringify({ cards: document.querySelectorAll('.media-grid .media-card').length, text:(st?.textContent||'').slice(0,80), ytLink: !!st?.querySelector('a[href*="youtube.com/results"]') });
  })()`);
  { const r = JSON.parse(fallback); check('key-off fallback: 0 cards, "turns on once the key is set" + YouTube link-out', r.cards === 0 && /key is set/.test(r.text) && r.ytLink, d(r)); }

  // ======================================================================= 2 + 9. Curated channels & allowlist
  const allow = await c.ev(`(async()=>{
    const data=await (await fetch('${BASE}/data/media/allowlist.json',{cache:'no-cache'})).json();
    const yt=(data.sources||[]).filter(s=>s.source==='youtube');
    return JSON.stringify({
      total: yt.length,
      withGroup: yt.filter(s=>s.group==='sports'||s.group==='learning').length,
      withId: yt.filter(s=>/^UC[\\w-]{20,24}$/.test(s.channelId||'')).length,
      verified: yt.filter(s=>s.idVerified===true).length,
      groups: [...new Set(yt.map(s=>s.group))].sort()
    });
  })()`);
  { const r = JSON.parse(allow);
    check('channels: every YouTube entry is grouped sport/learning', r.total > 0 && r.withGroup === r.total, d(r));
    check('channels: every entry has a resolved UC… channel id, marked idVerified', r.withId === r.total && r.verified === r.total, d(r)); }

  const chans = await c.ev(`(async()=>{
    const H=await import('/js/mediahub.js'); await H.mediaPage([]);
    await new Promise(r=>setTimeout(r,400));
    return JSON.stringify({ cards: document.querySelectorAll('.media-ch').length, groups: document.querySelectorAll('.media-chgroup').length });
  })()`);
  { const r = JSON.parse(chans); check('channels: hub renders curated cards in 2 groups', r.cards >= 10 && r.groups === 2, d(r)); }

  const inbuilt = await c.ev(`(async()=>{
    const A=await import('/js/media_adapters.js');
    const emb=A.channelUploadsEmbed('UCyPYQTT20IgzVw92LDvtClw');
    const btn=[...document.querySelectorAll('.media-ch .btn')].find(b=>/Play in Evidara/.test(b.textContent));
    if(!btn) return JSON.stringify({noBtn:true, embOk:/videoseries\\?list=UU/.test(emb)});
    btn.click(); await new Promise(r=>setTimeout(r,400));
    const src=document.querySelector('.media-player-slot .media-chplayer .media-stage iframe')?.getAttribute('src')||'';
    return JSON.stringify({ embOk:/youtube-nocookie\\.com\\/embed\\/videoseries\\?list=UU/.test(emb), shown: !!document.querySelector('.media-chplayer'), uploads:/youtube-nocookie\\.com\\/embed\\/videoseries\\?list=UU/.test(src) });
  })()`);
  { const r = JSON.parse(inbuilt); check('in-built player: a channel plays its uploads in-site via the keyless uploads-playlist embed (no API key)', r.embOk && r.shown && r.uploads, d(r)); }

  // ======================================================================= 6. One merged store
  await c.navigate(`${BASE}/#feed`, 1600); await c.ev(RESET);
  const store = await c.ev(`(async()=>{
    const T=await import('/js/mindtree.js'); const M=await import('/js/media.js'); const N=await import('/js/media_notes.js');
    const id=T.createTree('Tendon loading');
    const rec=M.normalizeRecord({source:'youtube',kind:'video',title:'Tendon loading explained',creator:'Physiotutors',url:'https://www.youtube.com/watch?v=ccccccccccc',embed:'https://www.youtube-nocookie.com/embed/ccccccccccc',topics:['sc'],license:{code:'youtube-std',verified:false},attribution:'Physiotutors'});
    T.addMediaNodeToTree(id, rec, 'first note');
    T.addMediaNodeToTree(id, rec, 'edited note');          // re-note same url → upsert
    const list1=T.listMediaNotes();
    const savedBefore=N.clipSaved(rec);
    const legacy=localStorage.getItem('evd:media:notes');   // must never exist
    const inTrees=(localStorage.getItem('evd:trees')||'').includes('ccccccccccc');
    const found=T.findMediaNote(rec.url);
    T.removeMediaNote(found.nbId, found.node.id);
    const list2=T.listMediaNotes(); const savedAfter=N.clipSaved(rec);
    return JSON.stringify({ count1:list1.length, text:list1[0]&&list1[0].text, savedBefore, legacy, inTrees, count2:list2.length, savedAfter });
  })()`);
  { const r = JSON.parse(store);
    check('merged store: re-noting the same clip upserts one node (not two)', r.count1 === 1, d(r));
    check('merged store: the note text is editable in place', r.text === 'edited note', d(r));
    check('merged store: a clip note lives in evd:trees — NO legacy evd:media:notes key', r.legacy === null && r.inTrees, d(r));
    check('merged store: clipSaved reflects the tree store, remove clears it', r.savedBefore === true && r.count2 === 0 && r.savedAfter === false, d(r)); }

  // ======================================================================= 3 + 5. Study-guide notes section
  const guide = await c.ev(`(async()=>{
    const T=await import('/js/mindtree.js'); const M=await import('/js/media.js');
    const id=T.createTree('Achilles tendon rupture');
    const rec=M.normalizeRecord({source:'youtube',kind:'video',title:'Achilles rupture rehab',creator:'E3 Rehab',url:'https://www.youtube.com/watch?v=ddddddddddd',embed:'https://www.youtube-nocookie.com/embed/ddddddddddd',topics:['physio'],license:{code:'youtube-std',verified:false},attribution:'E3 Rehab'});
    T.addMediaNodeToTree(id, rec, 'return-to-run criteria');
    sessionStorage.setItem('mt:guidescroll:'+id,'g-notes');   // mimic "open topic notes"
    location.hash='#trees/'+id+'/guide';
    await new Promise(r=>setTimeout(r,1200));
    const sec=document.getElementById('g-notes');
    const savedClip=!!sec && /saved clip/.test(sec.textContent||'');
    const scrollConsumed=sessionStorage.getItem('mt:guidescroll:'+id)===null;
    return JSON.stringify({ hasSection: !!sec, savedClip, scrollConsumed });
  })()`);
  { const r = JSON.parse(guide);
    check('study guide: "Your notes & saved clips" section (#g-notes) renders the saved clip', r.hasSection && r.savedClip, d(r));
    check('study guide: the guidescroll hint is consumed (jump-to-notes wired)', r.scrollConsumed, d(r)); }

  // ======================================================================= 4 + 5. Study-guides hub note-count chip
  await c.navigate(`${BASE}/#feed`, 1400); await c.ev(RESET);
  const hub = await c.ev(`(async()=>{
    const { idb }=await import('/js/idb.js'); const T=await import('/js/mindtree.js'); const M=await import('/js/media.js');
    const rec0=i=>({ id:String(i), pt:[], m:[], year:2020, title:'study '+i, q:{findings:[]} });  // minimal valid scan record (hydrate reads .m/.pt)
    await idb.set('pm:tendon loading', { query:'Tendon loading', at:new Date().toISOString(), recs:[rec0(1),rec0(2),rec0(3),rec0(4),rec0(5)], exact:{total:5} });
    const id=T.createTree('Tendon loading');
    const rec=M.normalizeRecord({source:'youtube',kind:'video',title:'Tendon loading explained',creator:'Physiotutors',url:'https://www.youtube.com/watch?v=eeeeeeeeeee',embed:'https://www.youtube-nocookie.com/embed/eeeeeeeeeee',topics:['sc'],license:{code:'youtube-std',verified:false},attribution:'Physiotutors'});
    T.addMediaNodeToTree(id, rec, 'tempo eccentrics');
    location.hash='#guide'; await new Promise(r=>setTimeout(r,1300));
    const card=[...document.querySelectorAll('.mt-card')].find(x=>/Tendon loading/.test(x.querySelector('h3')?.textContent||''));
    const chip=card&&card.querySelector('.chip.linkchip');
    const isButton=chip&&chip.tagName==='BUTTON';
    const chipText=chip&&chip.textContent;
    if(chip) chip.click();
    await new Promise(r=>setTimeout(r,1200));
    const routed=/^#trees\\/.+\\/guide$/.test(location.hash);
    const gnotes=!!document.getElementById('g-notes');
    return JSON.stringify({ cardFound: !!card, isButton, chipText, routed, gnotes });
  })()`);
  { const r = JSON.parse(hub);
    check('hub chip: topic card shows a clickable "📝 N note(s)" button', r.cardFound && r.isButton && /📝\s*1\s*note/.test(r.chipText || ''), d(r));
    check('hub chip: clicking it opens that topic guide at the notes section', r.routed && r.gnotes, d(r)); }

  // ======================================================================= 8. Attribution page
  await c.navigate(`${BASE}/#attribution`, 1800);
  const attr = await c.ev(`(()=>{
    const grp=[...document.querySelectorAll('.attr-group')].find(g=>/Watch & listen/.test(g.querySelector('h3')?.textContent||''));
    if(!grp) return JSON.stringify({noGroup:true});
    const cards=[...grp.querySelectorAll('.attr-card')].map(c=>({name:c.querySelector('.attr-name')?.textContent, badge:c.querySelector('.chip.sm')?.textContent, off:c.classList.contains('attr-off')}));
    const yt=cards.find(c=>/YouTube/.test(c.name||''));
    const offOpen=cards.filter(c=>/Wikimedia|Internet Archive|Podcast/.test(c.name||'')).every(c=>c.off);
    return JSON.stringify({ ytLive: yt && !yt.off && /Live/.test(yt.badge||''), offOpen, n:cards.length });
  })()`);
  { const r = JSON.parse(attr);
    check('attribution: YouTube listed first as Live', r.ytLive, d(r));
    check('attribution: open-media sources shown as not-live', r.offOpen, d(r)); }

  // ======================================================================= page errors across the whole run
  const errs = c.pageErrors();
  check('no uncaught page errors across the whole run', errs.length === 0, errs.slice(0, 4).join(' | '));

} finally {
  c.close();
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) { console.log('FAILED:\n' + failed.map(f => '  - ' + f.name + (f.detail ? ' — ' + f.detail : '')).join('\n')); process.exit(1); }
process.exit(0);
