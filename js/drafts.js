// Grey-literature drafts, kept in this browser (IndexedDB), including the chosen file, the extracted article
// (text, tables, figures, charts, diagrams) and attachments, so unfinished work survives a reload or a closed tab.
// Nothing here leaves the device until the author submits.
const DB = 'evidara-drafts', STORE = 'greylit';
let dbp = null;
const open = () => dbp || (dbp = new Promise((resolve, reject) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { dbp = null; reject(r.error || new Error('Drafts storage is not available in this browser')); };
}));
const tx = async (mode, fn) => { const db = await open(); return new Promise((resolve, reject) => { const t = db.transaction(STORE, mode); const out = fn(t.objectStore(STORE)); t.oncomplete = () => resolve(out?.result ?? out); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error || new Error('Draft not saved (storage full?)')); }); };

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
