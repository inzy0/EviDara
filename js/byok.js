// Your own AI key ("bring your own key"): a member can write Records lab sections and chat answers with their own account
// at Anthropic (Claude), OpenAI, Google Gemini or OpenRouter. The key is kept only in this browser (localStorage) and is sent
// only to that provider, straight from the browser: Evidara's server prepares the prompt and the records, and saves the
// section that comes back, but never sees the key. Costs, if any, are on the member's own provider account.
// Model lists come live from the provider when the key is tested, so no model name is guessed here.
import { h, toast } from './util.js';

const STORE = 'evd:byok';
export const PROVIDERS = {
  anthropic: { label: 'Anthropic (Claude)', hint: 'sk-ant-…', keys: 'https://platform.claude.com/', note: 'Pay as you go on your Anthropic account.' },
  openai: { label: 'OpenAI', hint: 'sk-…', keys: 'https://platform.openai.com/api-keys', note: 'Pay as you go on your OpenAI account.' },
  gemini: { label: 'Google Gemini', hint: 'AIza…', keys: 'https://aistudio.google.com/apikey', note: 'Google AI Studio keys include a free tier with daily limits.' },
  openrouter: { label: 'OpenRouter (many models, some free)', hint: 'sk-or-…', keys: 'https://openrouter.ai/keys', note: 'Models ending in “(free)” cost nothing, with daily request limits.' },
};

export function getByok() { try { const v = JSON.parse(localStorage.getItem(STORE) || 'null'); return v && PROVIDERS[v.provider] && v.key && v.model ? v : null; } catch { return null; } }
const saveByok = v => localStorage.setItem(STORE, JSON.stringify({ provider: v.provider, key: v.key, model: v.model, at: new Date().toISOString() }));
export const clearByok = () => localStorage.removeItem(STORE);

// Turn a provider's HTTP error into a plain sentence. Rate limits say "busy … 429" so the Records lab waits and retries;
// a rejected key or an empty account says "your key", which stops a build instead of retrying.
async function httpError(name, res) {
  let msg = ''; try { const j = await res.json(); msg = j?.error?.message || j?.error?.metadata?.raw || j?.message || ''; } catch { /* not JSON */ }
  const s = res.status;
  if (s === 401 || s === 403) return new Error(`${name} rejected your key (${s}). Check it under “Your own AI key”.`);
  if (s === 402 || /insufficient|credit|billing|quota exceeded|exceeded your current quota/i.test(msg)) return new Error(`Your ${name} account has no credit left for this (your key). ${msg}`.trim());
  if (s === 429 || s === 529 || s === 503) return new Error(`${name} is busy (rate limit, ${s}). ${msg}`.trim());
  return new Error(`${name}: ${s}${msg ? ' ' + msg : ''}`);
}

let sdk = null;   // the official Anthropic SDK, loaded only when an Anthropic key is used (vendored, Apache-2.0)
async function anthropic(key) {
  sdk ||= (await import('../vendor/anthropic/sdk.min.mjs')).default;
  return new sdk({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1 });
}
const anthErr = e => {
  const s = e?.status;
  if (s === 401 || s === 403) return new Error(`Anthropic rejected your key (${s}). Check it under “Your own AI key”.`);
  if (/credit balance/i.test(String(e?.message))) return new Error('Your Anthropic account has no credit left (your key). Add credits in the Claude Console under Plans & Billing.');
  if (s === 429 || s === 529 || s === 503) return new Error(`Anthropic is busy (rate limit, ${s}). Try again in a minute.`);
  return e instanceof Error ? e : new Error(String(e));
};

// [{ id, name }] for the models this key can use for text, newest first where the provider says so.
export async function listModels(provider, key) {
  if (provider === 'anthropic') {
    try { const c = await anthropic(key); const out = []; for await (const m of c.models.list({ limit: 100 })) out.push({ id: m.id, name: m.display_name || m.id }); return out; }
    catch (e) { throw anthErr(e); }
  }
  if (provider === 'openai') {
    const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + key } }); if (!r.ok) throw await httpError('OpenAI', r);
    const skip = /embed|whisper|tts|audio|image|dall-e|realtime|transcribe|moderation|search|davinci|babbage|instruct|computer-use/i;
    return ((await r.json()).data || []).filter(m => /^(gpt|o\d|chatgpt)/.test(m.id) && !skip.test(m.id)).sort((a, b) => (b.created || 0) - (a.created || 0)).map(m => ({ id: m.id, name: m.id }));
  }
  if (provider === 'gemini') {
    const out = []; let page = '';
    for (let i = 0; i < 5; i++) {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200' + (page ? '&pageToken=' + encodeURIComponent(page) : ''), { headers: { 'x-goog-api-key': key } }); if (!r.ok) throw await httpError('Gemini', r);
      const j = await r.json(); for (const m of j.models || []) if ((m.supportedGenerationMethods || []).includes('generateContent') && !/embedding|aqa|imagen|tts|image/i.test(m.name)) out.push({ id: m.name.replace(/^models\//, ''), name: m.displayName || m.name });
      page = j.nextPageToken; if (!page) break;
    }
    return out;
  }
  if (provider === 'openrouter') {
    const k = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: 'Bearer ' + key } }); if (!k.ok) throw await httpError('OpenRouter', k);
    const r = await fetch('https://openrouter.ai/api/v1/models'); if (!r.ok) throw await httpError('OpenRouter', r);
    return ((await r.json()).data || []).filter(m => !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text'))
      .map(m => ({ id: m.id, name: (m.name || m.id) + (/:free$/.test(m.id) ? ' (free)' : ''), free: /:free$/.test(m.id) })).sort((a, b) => (b.free - a.free) || a.name.localeCompare(b.name));
  }
  throw new Error('Unknown provider');
}

// A sensible first pick from the live list; the member can change it.
function defaultModel(provider, list) {
  const ids = list.map(m => m.id), first = re => ids.find(id => re.test(id));
  if (provider === 'anthropic') return first(/^claude-opus-5-6$/) || first(/^claude-opus/) || first(/^claude-sonnet/) || ids[0];
  if (provider === 'openai') return first(/^gpt-\d/) || ids[0];
  if (provider === 'gemini') return first(/pro/) || first(/flash/) || ids[0];
  return list.find(m => m.free)?.id || ids[0];
}

// Write with the member's own model. prompt = { system, context, question } exactly as Evidara's server would use it.
export async function callByok(prompt, { onText, maxTokens = 12000 } = {}) {
  const cfg = getByok(); if (!cfg) throw new Error('Set up your own AI key first (“Your own AI key” in the Records lab).');
  const { provider, key, model } = cfg, system = prompt.system + '\n\n' + prompt.context, user = prompt.question;
  if (provider === 'anthropic') {
    const c = await anthropic(key);
    const gen5 = /^claude-(opus|sonnet|fable|mythos|haiku)-5/.test(model), adaptive = gen5 || /^claude-(opus|sonnet)-4-[6-9]/.test(model);
    const fallback = /^claude-(opus|sonnet|fable|mythos)-5/.test(model);   // server-side fallback when a safety check declines
    const params = { model, max_tokens: 16000, system: [{ type: 'text', text: prompt.system }, { type: 'text', text: prompt.context, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }], ...adaptive ? { thinking: { type: 'adaptive' }, output_config: { effort: 'high' } } : {}, ...fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {} };
    try {
      const stream = c.beta.messages.stream(params); if (onText) stream.on('text', onText);
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new Error('Claude declined to write this. Try rephrasing, or use another engine.');
      return msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    } catch (e) { throw anthErr(e); }
  }
  if (provider === 'gemini') {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { maxOutputTokens: maxTokens, temperature: 0.2 } }) });
    if (!r.ok) throw await httpError('Gemini', r);
    const j = await r.json(), cand = j.candidates?.[0];
    if (!cand) throw new Error('Gemini declined to write this' + (j.promptFeedback?.blockReason ? ` (${j.promptFeedback.blockReason})` : '') + '.');
    return (cand.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();
  }
  const or = provider === 'openrouter', name = or ? 'OpenRouter' : 'OpenAI';
  const r = await fetch(or ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions', { method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...or ? { 'X-Title': 'Evidara' } : {} },
    body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...or ? { max_tokens: maxTokens } : { max_completion_tokens: maxTokens } }) });
  if (!r.ok) throw await httpError(name, r);
  const j = await r.json(); if (j.error) throw new Error(`${name}: ${j.error.message || 'error'}`);
  return String(j.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>\s*/g, '').trim();
}

// "Next questions:" block at the end of an answer, the same split Evidara's server does.
export function splitFollowups(text) {
  const t = String(text || ''), m = t.match(/\n\s*\**\s*(?:#+\s*)?Next questions\s*:?\**\s*\n([\s\S]*)$/i);
  if (!m) return { answer: t.trim(), followups: [] };
  return { answer: t.slice(0, m.index).trim(), followups: m[1].split('\n').map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()).filter(l => l.length > 6).slice(0, 4) };
}

// The settings card: pick a provider, paste a key, test it (which loads the model list), choose a model, save or remove.
export function byokCard(onChange) {
  const cur = getByok();
  const prov = h('select', { 'aria-label': 'AI provider' }, ...Object.entries(PROVIDERS).map(([k, p]) => h('option', { value: k, selected: cur?.provider === k }, p.label)));
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'API key', placeholder: 'Paste your API key' });
  const show = h('button', { class: 'linkbtn', type: 'button', onclick: () => { key.type = key.type === 'password' ? 'text' : 'password'; show.textContent = key.type === 'password' ? 'Show' : 'Hide'; } }, 'Show');
  const model = h('select', { 'aria-label': 'Model', disabled: true }, h('option', {}, cur ? cur.model : 'Test the key to load its models'));
  const status = h('p', { class: 'meta', 'aria-live': 'polite' });
  const where = h('p', { class: 'meta' });
  const drawWhere = () => { const p = PROVIDERS[prov.value]; where.replaceChildren(p.note + ' Get a key: ', h('a', { href: p.keys, target: '_blank', rel: 'noopener noreferrer' }, new URL(p.keys).host)); key.placeholder = 'Paste your API key (' + p.hint + ')'; };
  prov.addEventListener('change', () => { model.replaceChildren(h('option', {}, 'Test the key to load its models')); model.disabled = true; save.disabled = true; drawWhere(); });
  const test = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    const k = key.value.trim() || (cur?.provider === prov.value ? cur.key : ''); if (k.length < 12) { toast('Paste your API key first'); return; }
    test.disabled = true; status.textContent = 'Checking the key with ' + PROVIDERS[prov.value].label + '…';
    try { const list = await listModels(prov.value, k); if (!list.length) throw new Error('The key works, but it has no text models available.');
      const pick = cur?.provider === prov.value && list.some(m => m.id === cur.model) ? cur.model : defaultModel(prov.value, list);
      model.replaceChildren(...list.slice(0, 400).map(m => h('option', { value: m.id, selected: m.id === pick }, m.name === m.id ? m.id : `${m.name} · ${m.id}`))); model.disabled = false; save.disabled = false; key.dataset.ok = k;
      status.textContent = `Key works: ${list.length} model${list.length === 1 ? '' : 's'} available. Choose one and save.`; }
    catch (e) { status.textContent = e.message; } finally { test.disabled = false; }
  } }, 'Test key');
  const save = h('button', { class: 'btn small', type: 'button', disabled: true, onclick: () => { saveByok({ provider: prov.value, key: key.dataset.ok, model: model.value }); key.value = ''; status.textContent = `Saved in this browser: ${PROVIDERS[prov.value].label}, ${model.value}. Pick “Your own AI key” as the engine.`; drawState(); onChange?.(); } }, 'Save');
  const remove = h('button', { class: 'btn small ghost danger', type: 'button', onclick: () => { clearByok(); status.textContent = 'Your key was removed from this browser.'; drawState(); onChange?.(); } }, 'Remove key');
  const state = h('p', {});
  const drawState = () => { const c = getByok(); state.replaceChildren(c ? h('span', {}, h('b', {}, 'In use: '), `${PROVIDERS[c.provider].label} · ${c.model} · key ending ${c.key.slice(-4)}`) : h('span', { class: 'meta' }, 'No key saved.')); remove.hidden = !c; };
  drawWhere(); drawState();
  return h('details', { class: 'card byok' }, h('summary', {}, h('b', {}, 'Your own AI key'), h('span', { class: 'meta' }, ' · write with your own Claude, OpenAI, Gemini or OpenRouter account')),
    h('p', {}, 'Your key stays in this browser only. Evidara prepares the prompt and the studies, your browser sends them straight to the provider you choose, and the answer comes back here. Evidara never receives or stores your key, and costs (if any) are on your own provider account.'),
    state, h('div', { class: 'row' }, prov, key, show), h('div', { class: 'row' }, test, model, save, remove), status, where,
    h('p', { class: 'meta' }, 'On a shared or public computer, remove the key when you are done. Anyone using this browser profile could use it.'));
}
