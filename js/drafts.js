// Grey-literature drafts, kept in this browser (IndexedDB), including the chosen file, the extracted article
// (text, tables, figures, charts, diagrams) and attachments, so unfinished work survives a reload or a closed tab.
// Signed-in members also get an account copy (fields, extracted article, Evidara-hosted upload URLs; never the
// local file bytes), so a draft started on one device can be continued on another.
const DB = 'evidara-drafts', STORE = 'greylit';
let dbp = null;
const open = () => dbp || (dbp = new Promise((resolve, reject) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { dbp = null; reject(r.error || new Error('Drafts storage is not available in this browser')); };
}));
const tx = async (mode, fn) => { const db = await open(); return new Promise((resolve, reject) => { const t = db.transaction(STORE, mode); const out = fn(t.objectStore(STORE)); t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error('Draft not saved (storage full?)')); }); };

export const putDraft = rec => tx('readwrite', s => s.put(rec));
export const getDraft = id => tx('readonly', s => s.get(id));
export const deleteDraft = id => tx('readwrite', s => s.delete(id));
export async function listDrafts() {
  const all = await tx('readonly', s => s.getAll());
  return (all || []).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

// What still stops a draft from being submitted. Same rules as the Submit button.
export function draftChecklist(st) {
  const absOk = st.abs?.mode === 'structured' ? (st.abs.parts || []).some(p => String(p.text || '').trim()) : !!String(st.abs?.text || st.article?.abstract || '').trim();
  const att = st.attachments || [];
  const items = [
    ['Title (10+ characters)', String(st.title || '').trim().length >= 10],
    ['Document uploaded', !!st.doc?.url],
    ['Abstract', absOk],
    ['At least one named author', (st.authors || []).some(a => String(a.name || '').trim())],
    ['Attachments uploaded and named', att.every(a => a.state === 'done' && String(a.label || '').trim())],
    ['All three declarations ticked', !!(st.decl?.rights && st.decl?.noPatient && st.decl?.notPeer)],
  ];
  const done = items.filter(([, ok]) => ok).length;
  return { items, done, total: items.length, pct: Math.round((done / items.length) * 100), complete: done === items.length, missing: items.filter(([, ok]) => !ok).map(([l]) => l) };
}

// ---------- account copy (cloud sync) ----------
async function cloudB() { try { const B = await import('./backend.js'); if (!B.online()) return null; const me = B.user() || (B.token() ? await B.loadMe() : null); return me ? B : null; } catch { return null; } }
const CAP = 1.5e6;
// What goes to the account: everything typed and extracted, minus local file bytes (and figure images if too large).
export function cloudCopy(rec) {
  const st = { ...rec.st, score: null };
  const fileName = st.file?.name || rec.fileName || '';
  st.file = null; st.fileAway = fileName && !st.doc?.url ? fileName : '';
  st.attachments = (st.attachments || []).map(a => ({ ...a, file: null, away: !a.url && !!a.file }));
  let out = { ...rec, st };
  if (JSON.stringify(out).length > CAP && st.article?.figures?.length) {
    st.article = { ...st.article, figures: st.article.figures.map(f => f.dataUrl ? { ...f, dataUrl: undefined, away: true } : f) };
    out = { ...rec, st };
  }
  return out;
}
export async function cloudPush(rec) {
  const B = await cloudB(); if (!B) return { state: 'off' };
  const body = { draft: cloudCopy(rec) };
  if (JSON.stringify(body).length > CAP) return { state: 'big' };
  try { const r = await B.api('/gldrafts/' + rec.id, { method: 'PUT', body }); return { state: r.stale ? 'stale' : 'ok', savedAt: r.savedAt }; }
  catch (e) { return { state: 'err', msg: e.message }; }
}
export async function cloudList() { const B = await cloudB(); if (!B) return null; try { return (await B.api('/gldrafts')).drafts || []; } catch { return null; } }
export async function cloudGet(id) { const B = await cloudB(); if (!B) return null; try { const r = await B.api('/gldrafts/' + id); return r.draft ? { ...r.draft, savedAt: r.savedAt || r.draft.savedAt } : null; } catch { return null; } }
export async function cloudDel(id) { const B = await cloudB(); if (!B) return; try { await B.api('/gldrafts/' + id, { method: 'DELETE' }); } catch { /* offline */ } }
// Newer account copy over the local one, keeping this device's file bytes (main file + attachments by id + figure images).
export function mergeCloud(local, remote) {
  if (!local?.st) return remote;
  const st = { ...remote.st };
  if (!st.file && local.st.file && (local.st.file.name || local.st.file.__file) && (!st.fileAway || st.fileAway === (local.st.file.name || ''))) { st.file = local.st.file; st.fileAway = ''; }
  const la = new Map((local.st.attachments || []).map(a => [a.id, a]));
  st.attachments = (st.attachments || []).map(a => la.get(a.id)?.file ? { ...a, file: la.get(a.id).file, away: false } : a);
  const lf = new Map((local.st.article?.figures || []).map(f => [f.id, f]));
  if (st.article?.figures) st.article = { ...st.article, figures: st.article.figures.map(f => f.away && lf.get(f.id)?.dataUrl ? { ...f, dataUrl: lf.get(f.id).dataUrl, away: false } : f) };
  return { ...remote, st };
}
