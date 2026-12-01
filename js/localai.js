// On-device AI: an open-source model that runs inside the reader's own browser (WebGPU) through WebLLM. Free,
// unlimited and private: questions and articles never leave the device. The model downloads once and is cached.
// Models offered are open licences that allow this use: Llama 3.2 (Llama 3.2 Community Licence, "Built with Llama"),
// Qwen2.5 1.5B / 7B (Apache-2.0). Qwen2.5-3B is NOT offered (its licence is research-only).
import { store } from './util.js';

export const MODELS = [
  { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 3B (balanced, ~1.8 GB)', licence: 'Llama 3.2 Community Licence · Built with Llama' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 1.5B (light, ~1 GB)', licence: 'Apache-2.0' },
  { id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 7B (best answers, ~4.5 GB, strong GPU)', licence: 'Apache-2.0' },
];
const LIB = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.87/+esm';
export const modelId = () => { const m = store.get('localModel', MODELS[0].id); return MODELS.some(x => x.id === m) ? m : MODELS[0].id; };
export const setModel = id => store.set('localModel', id);
export const modelInfo = (id = modelId()) => MODELS.find(x => x.id === id) || MODELS[0];

export async function supported() {
  if (!('gpu' in navigator)) return false;
  try { return !!(await navigator.gpu.requestAdapter()); } catch { return false; }
}

let engine = null, loadedId = null, loading = null;
export async function load(onProgress) {
  const id = modelId();
  if (engine && loadedId === id) return engine;
  if (loading && loadedId === id) return loading;
  if (!(await supported())) throw new Error('This browser or device has no WebGPU, so the on-device model cannot run here. Use Chrome or Edge on a computer with a graphics chip, or use the cloud engine.');
  loadedId = id;
  loading = (async () => {
    const W = await import(/* @vite-ignore */ LIB);
    if (engine) { try { await engine.unload(); } catch {} }
    engine = await W.CreateMLCEngine(id, { initProgressCallback: p => onProgress?.(p.progress ?? 0, p.text || '') });
    return engine;
  })();
  try { return await loading; } catch (e) { engine = null; loadedId = null; throw e; } finally { loading = null; }
}

// Same rules as the cloud engine: answer only from the numbered sources, cite them, never invent.
function systemFor(mode, level, sources) {
  const lv = { easy: 'Use plain words and explain technical terms.', intermediate: 'Write for a practising clinician: clear and practical.', advanced: 'Write for a researcher: precise about design, sample, effect sizes and statistics.' }[level] || '';
  const role = mode === 'study'
    ? 'You speak for this one study, answering questions about it from its own text below. '
    : 'You are a research assistant discussing the numbered studies below like a careful systematic reviewer. ';
  const docs = sources.map((s, i) => `[${i + 1}] ${s.title} (${[s.journal, s.year].filter(Boolean).join(', ')})\n${String(s.text || '(no abstract available)').slice(0, mode === 'study' ? 9000 : 1800)}`).join('\n\n');
  return role + 'Use ONLY the text below. Cite sources in square brackets like [1]. Copy numbers exactly as written; never invent studies, numbers or quotations. If the text does not answer, say so. Not advice for an individual patient. ' + lv +
    ' After the answer, write a line "Follow-up questions:" and then three short questions the reader could ask next, one per line.\n\n' + docs;
}
export async function ask({ question, sources, mode = 'study', level = 'intermediate', history = [], onProgress, onToken }) {
  const eng = await load(onProgress);
  const messages = [{ role: 'system', content: systemFor(mode, level, sources) }, ...history.slice(-6).map(m => ({ role: m.role, content: String(m.content).slice(0, 2500) })), { role: 'user', content: question }];
  let text = '';
  const stream = await eng.chat.completions.create({ messages, temperature: 0.3, max_tokens: 900, stream: true });
  for await (const ch of stream) { const d = ch.choices?.[0]?.delta?.content || ''; if (d) { text += d; onToken?.(text); } }
  const [answer, follow = ''] = text.split(/\n\s*\**follow-up questions:?\**\s*\n?/i);
  const followups = follow.split('\n').map(x => x.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim()).filter(x => x.length > 8 && x.length < 160).slice(0, 3);
  return { answer: answer.trim(), followups, model: `${modelInfo().name.split(' (')[0]} on your device (${modelInfo().licence}), free and unlimited`, engine: 'device' };
}
