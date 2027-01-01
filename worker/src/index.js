import Anthropic from '@anthropic-ai/sdk';
import { atlasTick, atlasLive, atlasLinks } from './atlas_live.js';
import * as QF from './qfilter.js';
import * as REC from './records.js';

// Evidara backend: one Cloudflare Worker with D1 (database) and R2 (files). Free plan.
// Accounts via Google sign-in (ID token checked with Google, audience must be our client ID), sessions as random
// tokens stored hashed. Roles: member (default), verified member (admin-approved), admin (ADMIN_EMAILS).
// Healthcare-only actions (posting, discussing, sharing videos) need a verified member. Every text is screened for
// patient identifiers on the server, not just in the browser.

const MODEL = '@cf/black-forest-labs/flux-1-schnell';
const BLOCK = /\b(nude|naked|nsfw|sexual|porn|erotic|gore|corpse|dead body|mutilat|suicide|self-harm|weapon|gun|child abuse|patient photo|x-ray of a real patient|celebrity|real person|face of)\b/i;
const PATIENT = [/\b\d{4}\s?\d{4}\s?\d{4}\b/, /\b(MRN|UHID|IP ?No|OPD ?No)\b/i, /\b(DOB|date of birth)\b/i, /\b\d{2}[\/-]\d{2}[\/-](19|20)\d{2}\b/, /\b[6-9]\d{9}\b/, /\b(mr|mrs|ms)\.?\s+[A-Z][a-z]+\s+(aged|age)\b/i];
const DOMAINS = 'ANES CARD CRIT DENT DERM EMER ENDO ENTO FMED GAST GENE GERI HAEM IDIS IMED NEPH NEUR NURS NUTR OBGY OCCU ONCO OPHT ORTH PAED PALL PATH PHAR PHYS PSYC PUBH PULM RADI RHEU RSCH SPRT SPPT SSCI SURG UROL STUD ALLD'.split(' ');
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
// Terms version: bump when the rules change; everyone accepts the new version before writing anything.
const TERMS_VERSION = '2026-11-27';
// Admin permissions. Owners (ADMIN_EMAILS) hold all of them; other admins get only what an owner grants.
const PERMS = ['verify', 'submissions', 'members', 'moderate', 'reports', 'ev', 'credits', 'admins'];
// What a restriction can block. 'all' suspends the account (sign-in still shows the reason and allows an appeal).
const FEATURES = ['post', 'comment', 'message', 'connect', 'profile', 'video'];
const FEATURE_LABEL = { post: 'posting', comment: 'commenting', message: 'messaging', connect: 'sending chat requests', profile: 'editing the profile', video: 'sharing videos' };
// 1x1 PNG used only when MOCK_AI=1 (local tests without the AI binding)
const MOCK_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const now = () => new Date().toISOString();
let VMEET_READY = false;   // validation-call tables created (once per isolate)
const uid = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
// Workers AI free plan: 10,000 neurons a day for the whole site (resets 00:00 UTC = 05:30 IST). When it runs out the
// model calls fail with code 4006; Studio routes report that plainly instead of "busy".
const ALLOWANCE = e => /4006|daily free allocation/i.test(String(e?.message || e));
const allowanceFail = () => fail(429, "Today's free AI allowance for Evidara is used up. It resets at 05:30 IST. Your script, prompt pack and the in-browser video still work.");
// One unbranded label readers see for every cloud answer, free or otherwise; the real engine stays in ai_cache for the owner.
const AI_PUBLIC = 'Evidara AI';
// Pull the answer text out of whatever shape a Workers AI text model returns: a plain `.response` string (most chat
// models), or the harmony / Responses-API array the gpt-oss models use, where the spoken answer is a `message` item and
// the model's private reasoning is a separate `reasoning` item we drop. Falls back to the OpenAI chat `.choices` shape.
function cfText(out) {
  if (!out) return '';
  if (typeof out.response === 'string') return out.response;
  const items = Array.isArray(out.output) ? out.output : (Array.isArray(out.response?.output) ? out.response.output : null);
  if (items) {
    const parts = [];
    for (const it of items) {
      if (it?.type === 'reasoning') continue;                       // never surface the model's private reasoning
      const c = it?.content;
      if (typeof c === 'string') parts.push(c);
      else if (Array.isArray(c)) for (const p of c) if (typeof p?.text === 'string') parts.push(p.text);
    }
    if (parts.length) return parts.join('');
  }
  if (Array.isArray(out.choices) && out.choices[0]?.message?.content) return out.choices[0].message.content;
  return '';
}
// Open-weight text models, tried in order until one answers, all keyless and free on the Cloudflare Workers AI binding:
// OpenAI gpt-oss-120B, then the lighter gpt-oss-20B (both Apache-2.0 — license checked at the huggingface.co model cards
// 2026-12-14, no attribution-in-UI obligation). Then, only if the owner has set their own optional keys, the same class
// of open-weight model on Groq (GROQ_API_KEY) and OpenRouter (OPENROUTER_API_KEY). Without any key only Workers AI runs.
// `light: true` prefers the smaller 20B model, to spare the shared daily neuron allowance on trivial calls. Readers only
// ever see one unbranded label (AI_PUBLIC); the real engine name below is kept for the owner's own analytics.
// Returns { response (string), usage, _label }. Throws the last error when every engine fails.
async function runLlama(env, { messages, max_tokens = 1500, temperature = 0.3, light = false }) {
  if (env.MOCK_AI === '1') { if (globalThis.__mockFail) throw new Error('429 rate limit (mock)'); return { response: 'Mock section text [1].', usage: {}, _label: 'mock engine (local test)' }; }   // local tests only
  // Every free engine, best first: the same gpt-oss-120b on each provider, then smaller or different open models as a
  // last resort. An engine that was busy (rate limit, capacity, daily allowance) is skipped for a while, so the next
  // free one answers at once instead of everyone waiting on the busy one. If every engine is cooling down, all are tried.
  const cool = globalThis.__engineCool ||= {};
  const BUSY = e => /\b429\b|rate.?limit|too many|capacity|overload|busy|too large|per minute|quota|\b503\b|\b529\b/i.test(String(e?.message || e));
  const openai = async (url, key, model, label, extra = {}, cap = 0, more = {}) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify({ model, messages, max_tokens: cap ? Math.min(max_tokens, cap) : max_tokens, temperature, ...more }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${label}: ${r.status} ${String(j?.error?.message || '').slice(0, 160)}`);
    let text = j?.choices?.[0]?.message?.content || '';
    if (j?.choices?.[0]?.finish_reason === 'length' && text.includes('\n')) text = text.slice(0, text.lastIndexOf('\n')).trimEnd();   // cut off: drop the unfinished line
    if (!text) throw new Error(`${label}: empty answer`);
    return { response: text, usage: { prompt_tokens: j.usage?.prompt_tokens || 0, completion_tokens: j.usage?.completion_tokens || 0 }, _label: label };
  };
  const cf = (model, label) => async () => {
    const out = await env.AI.run(model, { messages, max_tokens, temperature });
    const text = cfText(out);
    if (!text) throw new Error(label + ': empty answer');
    return { response: text, usage: out?.usage, _label: label };
  };
  const groq = (model, label) => async () => { const r = await openai('https://api.groq.com/openai/v1/chat/completions', env.GROQ_API_KEY, model, label, {}, Number(env.GROQ_MAX_TOKENS || 1800)); r.response = String(r.response).replace(/【([^】]*)】/g, (_, x) => `[${x.replace(/[^\w ,\-–]/g, '').trim()}]`); return r; };
  const cerCap = Math.min(max_tokens + 2500, Number(env.CEREBRAS_MAX_TOKENS || 6000));
  const E = [];   // [cooldown key, run]
  const big = env.AI && ['cf:120', cf('@cf/openai/gpt-oss-120b', 'OpenAI gpt-oss-120B (open-weight Apache-2.0, via Cloudflare Workers AI, free)')];
  const small = env.AI && ['cf:20', cf('@cf/openai/gpt-oss-20b', 'OpenAI gpt-oss-20B (open-weight Apache-2.0, via Cloudflare Workers AI, free)')];
  if (light && small) E.push(small);   // trivial calls: the light model first, to spare the shared daily allowance
  if (big) E.push(big);
  // Cerebras serves the same gpt-oss-120b. It reserves input + max_completion_tokens against its per-minute quota up front,
  // so the output cap is kept close to a section's real length.
  if (env.CEREBRAS_API_KEY) E.push(['cerebras', () => openai('https://api.cerebras.ai/v1/chat/completions', env.CEREBRAS_API_KEY, env.CEREBRAS_MODEL || 'gpt-oss-120b', 'gpt-oss-120b (OpenAI, open-weight Apache-2.0, via Cerebras, free tier)', {}, cerCap, { max_tokens: undefined, max_completion_tokens: cerCap, reasoning_effort: 'medium' })]);
  if (env.GROQ_API_KEY) E.push(['groq:oss', groq('openai/gpt-oss-120b', 'gpt-oss-120b (OpenAI, open-weight Apache-2.0, via Groq, free tier)')]);
  // Default to an Apache-2.0 open-weight model so the unbranded UI carries no model-attribution obligation; overridable.
  if (env.OPENROUTER_API_KEY) E.push(['openrouter', () => openai('https://openrouter.ai/api/v1/chat/completions', env.OPENROUTER_API_KEY, env.OPENROUTER_MODEL || 'openai/gpt-oss-120b', 'gpt-oss-120b (OpenAI, open-weight Apache-2.0, via OpenRouter, free)', { 'X-Title': 'Evidara' })]);
  // Last resorts: smaller or different free open models.
  if (!light && small) E.push(small);
  if (env.GROQ_API_KEY) E.push(['groq:qwen', groq(env.GROQ_MODEL || 'qwen/qwen3.8-27b', 'Qwen3 27B (Alibaba, open-weight Apache-2.0, via Groq, free tier)')]);
  if (env.AI && !light) E.push(['cf:gemma', cf('@cf/google/gemma-4-26b-a4b-it', 'Gemma 4 26B (Google, open-weight, via Cloudflare Workers AI, free)')]);
  const ready = E.filter(([k]) => !(cool[k] > Date.now()));
  let last = null;
  // Engines that are free first; then the cooling ones get one more try (they may have recovered).
  const order = [...ready, ...E.filter(x => !ready.includes(x))];
  for (const [k, run] of order) {
    try {
      const r = await run();
      r.response = String(r.response).replace(/<think>[\s\S]*?<\/think>\s*/g, '').trim();
      if (r.response) return r;
    } catch (e) {
      last = e; console.log('engine fail', k, String(e?.message || e).slice(0, 200));
      if (ALLOWANCE(e)) for (const c of ['cf:120', 'cf:20', 'cf:gemma']) cool[c] = Date.now() + 30 * 60e3;   // one shared daily allowance on Cloudflare
      else if (BUSY(e)) cool[k] = Date.now() + Number(env.ENGINE_COOL_SECONDS || 60) * 1000;
    }
  }
  throw last || new Error('No open-source AI engine is configured');
}
// Credits helpers: total for a user, and an AI quality check for a text contribution (0-3, strict, 0 = rubbish).
// Delete every stored file under a prefix (R2 lists 1000 at a time). keep(key) spares a file.
async function r2Purge(env, prefix, keep = () => false) {
  if (!env.FILES || !prefix || prefix.length < 6) return 0; let n = 0, cursor;
  for (let i = 0; i < 20; i++) {
    const l = await env.FILES.list({ prefix, cursor, limit: 1000 });
    const ks = (l.objects || []).map(o => o.key).filter(k => !keep(k));
    if (ks.length) { await env.FILES.delete(ks); n += ks.length; }
    if (!l.truncated) break; cursor = l.cursor;
  }
  return n;
}
async function creditTotal(env, userId) { return (await env.DB.prepare('SELECT COALESCE(SUM(points),0) n FROM credits WHERE user_id = ?1').bind(userId).first()).n; }
async function rateContribution(env, text, topic) {
  if (!(env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) return 1;   // AI off: give the minimum for a genuine try
  try {
    const sys = 'You award learning credits on a research platform for healthcare and sports-science professionals. Judge ONLY whether the contribution below is a genuine, on-topic, substantive engagement with research — a real question, insight, synthesis, critique, explanation or discussion — not empty, generic, off-topic, test text or spam. Reply with ONLY compact JSON like {"score":2}. Scale: 0 = rubbish/empty/off-topic/spam; 1 = minimal but genuine; 2 = solid, specific and on-topic; 3 = rich, insightful and well-reasoned. Be strict and default low unless it clearly shows understanding.';
    const out = await runLlama(env, { messages: [{ role: 'system', content: sys }, { role: 'user', content: (topic ? `Topic: ${topic}\n\n` : '') + 'Contribution:\n' + String(text).slice(0, 4000) }], max_tokens: 24, temperature: 0, light: true });
    const m = String(out?.response || '').match(/[0-3]/);
    return m ? Math.min(3, Math.max(0, +m[0])) : 1;
  } catch { return 1; }
}
async function sha256(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
// SHA-1 hex (Podcast Index auth needs it). ISO-8601 duration ("PT1H2M3S") → whole seconds (YouTube durations).
async function sha1hex(t) { const b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
function iso8601dur(s) { const m = String(s || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0; }
const toHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
// Password hashing: PBKDF2-SHA256, 100k iterations, per-user random salt. Returns {hash, salt} as hex.
async function pbkdf2(pw, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pw)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return { hash: toHex(bits), salt: saltHex || toHex(salt) };
}
// A memorable one-time recovery code: XXXX-XXXX-XXXX-XXXX (no email server needed to reset a password).
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function genRecoveryCode() { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; for (const b of crypto.getRandomValues(new Uint8Array(16))) s += A[b % A.length]; return s.replace(/(.{4})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4'); }
const screenText = t => PATIENT.some(re => re.test(String(t || '')));
function checkChar(body) { let sum = 0, f = 2; for (let i = body.length - 1; i >= 0; i--) { let a = f * ALPHA.indexOf(body[i]); a = Math.floor(a / 32) + (a % 32); sum += a; f = f === 2 ? 1 : 2; } return ALPHA[(32 - (sum % 32)) % 32]; }
function newMemberId(code) { const b = crypto.getRandomValues(new Uint8Array(5)); const body = [...b].map(x => ALPHA[x & 31]).join(''); return `${code}-${body}${checkChar(body)}`; }
function validOrcid(s) { s = String(s || ''); if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(s)) return false; const d = s.replace(/-/g, ''); let t = 0; for (let i = 0; i < 15; i++) t = (t + Number(d[i])) * 2; const r = (12 - (t % 11)) % 11; return d[15] === (r === 10 ? 'X' : String(r)); }
const clip = (s, n) => String(s ?? '').slice(0, n);

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

function corsHeaders(origin) { return { 'Access-Control-Allow-Origin': origin || 'null', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Evidara-Client', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' }; }

async function bump(db, day, who, limit) {
  await db.prepare('INSERT INTO quota (day, who, n) VALUES (?1, ?2, 0) ON CONFLICT(day, who) DO NOTHING').bind(day, who).run();
  const row = await db.prepare('UPDATE quota SET n = n + 1 WHERE day = ?1 AND who = ?2 AND n < ?3 RETURNING n').bind(day, who, limit).first();
  return row ? row.n : null;
}
async function rate(env, who, limit) { const n = await bump(env.DB, now().slice(0, 10), who, limit); if (n === null) fail(429, 'Daily limit reached. It refreshes at 05:30 IST.'); }
// Study keys are free text, so per-study credits need a daily ceiling: a new key per call must not mint credits.
// True when this (user, kind, key) is not yet credited and today's cap for the kind still has room.
async function creditRoom(env, uid_, kind, key, cap) {
  if (await env.DB.prepare('SELECT 1 FROM credits WHERE user_id = ?1 AND kind = ?2 AND key = ?3').bind(uid_, kind, key).first()) return false;
  return (await bump(env.DB, now().slice(0, 10), `creditcap:${kind}:${uid_}`, cap)) !== null;
}

// ---------- auth ----------
async function sessionUser(env, req) {
  const h = req.headers.get('Authorization') || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tok || tok.length > 200) return null;
  const row = await env.DB.prepare('SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1').bind(await sha256(tok)).first();
  if (!row || row.expires_at < now()) return null;
  const prof = await env.DB.prepare('SELECT * FROM profiles WHERE user_id = ?1').bind(row.id).first();
  const owner = row.role === 'admin';
  const g = owner ? null : await env.DB.prepare('SELECT perms FROM admin_grants WHERE email = ?1').bind(row.email).first();
  const perms = owner ? PERMS : g ? JSON.parse(g.perms || '[]').filter(x => PERMS.includes(x)) : [];
  const r = await env.DB.prepare('SELECT scope, reason, until, at FROM restrictions WHERE user_id = ?1').bind(row.id).first();
  const restr = r && (!r.until || r.until > now()) ? { scope: JSON.parse(r.scope || '[]'), reason: r.reason, until: r.until, at: r.at } : null;
  const terms = await env.DB.prepare('SELECT at FROM terms_accept WHERE user_id = ?1 AND version = ?2').bind(row.id, TERMS_VERSION).first();
  return { ...row, profile: prof || null, verified: !!prof?.verified, owner, perms, admin: perms.length > 0, restr, termsOk: !!terms };
}
async function startSession(env, email, name, picture, acceptTerms) {
  email = email.toLowerCase();
  const ban = await env.DB.prepare(`SELECT text FROM account_notices WHERE email = ?1 AND block = 1 ORDER BY at DESC LIMIT 1`).bind(email).first();
  if (ban) fail(403, `This account was removed by Evidara and cannot sign in again. Reason: ${ban.text}`);
  const admins = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  let u = await env.DB.prepare('SELECT * FROM users WHERE email = ?1').bind(email).first();
  if (!u) { u = { id: uid(), email }; await env.DB.prepare('INSERT INTO users (id, email, name, picture, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(u.id, email, clip(name, 120), clip(picture, 500), admins.includes(email) ? 'admin' : 'member', now()).run(); }
  else await env.DB.prepare('UPDATE users SET name = ?2, picture = ?3, role = ?4 WHERE id = ?1').bind(u.id, clip(name || u.name, 120), clip(picture || u.picture, 500), admins.includes(email) ? 'admin' : (u.role === 'admin' ? 'member' : u.role)).run();
  if (acceptTerms === TERMS_VERSION) await env.DB.prepare('INSERT OR IGNORE INTO terms_accept (user_id, version, at) VALUES (?1, ?2, ?3)').bind(u.id, TERMS_VERSION, now()).run();
  const token = uid() + uid();
  const exp = new Date(Date.now() + 30 * 864e5).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)').bind(await sha256(token), u.id, exp).run();
  return { token, expires: exp };
}
const need = (u, what = 'signed') => {
  if (!u) fail(401, 'Please sign in');
  if (what === 'verified' && !u.verified && !u.admin) fail(403, 'Only verified healthcare members can do this. Request verification from your Profile.');
  if (what === 'admin' && !u.admin) fail(403, 'Admins only');
};
const can = (u, perm) => !!u && u.perms.includes(perm);
const needPerm = (u, ...perms) => { need(u); if (!perms.some(x => can(u, x))) fail(403, `This admin account does not have the ${perms.join(' or ')} permission`); };
// Restriction check for a feature: 'all' or the named feature blocks it.
const allowed = (u, feature) => {
  if (!u?.restr) return;
  const sc = u.restr.scope;
  if (sc.includes('all') || sc.includes(feature)) fail(403, `Your account is restricted from ${FEATURE_LABEL[feature] || feature}${u.restr.until ? ' until ' + u.restr.until.slice(0, 10) : ''}. Reason: ${u.restr.reason || 'not given'}. You can appeal from Report & help.`);
};
// Sign-in name: an email, or an Evidara ID (e.g. PHYS-913Z6W) looked up to its account's email. '' when neither.
async function loginEmail(env, who) {
  who = String(who || '').trim();
  if (/@/.test(who)) return who.toLowerCase();
  if (/^[A-Z]{4}-[0-9A-Z]{6}$/i.test(who)) { const r = await env.DB.prepare('SELECT u.email FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.member_id = ?1').bind(who.toUpperCase()).first(); return r?.email ? String(r.email).toLowerCase() : ''; }
  return '';
}
// Site page rules (admin): pages hidden from everyone, and pages only premium members (and admins) can open.
// Explore, the admin portal, help, sign-in and the legal pages can never be hidden, so nobody is ever locked out.
const PAGE_LOCKED = ['feed', 'home', 'admin', 'help', 'report', 'profile', 'u', 'member', 'terms', 'privacy', 'about', 'signin'];
async function appSetting(env, k, d) {
  try { await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (k TEXT PRIMARY KEY, data TEXT, updated_at TEXT)').run();
    const r = await env.DB.prepare('SELECT data, updated_at FROM app_settings WHERE k = ?1').bind(k).first(); return r ? { ...JSON.parse(r.data), updatedAt: r.updated_at } : d; } catch { return d; }
}
// Claude for Evidara credits: members spend the credits they earned on Claude-written sections and answers, from a pool
// the owner pays for. Spending is a separate ledger, so a profile's credits keep showing what was earned. Admins set it up.
const CRED_DEF = { on: false, monthlyUsd: 10, perSection: 4, perAnswer: 2, perDay: 12 };
async function ensureSpend(env) { if (globalThis.__spendEnsured) return; await env.DB.batch([env.DB.prepare('CREATE TABLE IF NOT EXISTS credit_spend (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, points INTEGER NOT NULL, what TEXT, usd REAL DEFAULT 0, at TEXT)'), env.DB.prepare('CREATE INDEX IF NOT EXISTS credit_spend_user ON credit_spend (user_id)'), env.DB.prepare('CREATE INDEX IF NOT EXISTS credit_spend_at ON credit_spend (at)')]); globalThis.__spendEnsured = 1; }
async function credSettings(env) { const s = { ...CRED_DEF, ...(await appSetting(env, 'aiCredits', {})) }; for (const k of ['monthlyUsd', 'perSection', 'perAnswer', 'perDay']) s[k] = Math.max(0, Number(s[k]) || 0); return s; }
async function credState(env, u) {
  await ensureSpend(env); const s = await credSettings(env), month = now().slice(0, 7), day = now().slice(0, 10);
  const [earned, spent, usd, today] = await Promise.all([creditTotal(env, u.id), env.DB.prepare('SELECT COALESCE(SUM(points),0) n FROM credit_spend WHERE user_id = ?1').bind(u.id).first().then(r => r.n),
    env.DB.prepare('SELECT COALESCE(SUM(usd),0) n FROM credit_spend WHERE at >= ?1').bind(month).first().then(r => r.n), env.DB.prepare('SELECT n FROM quota WHERE day = ?1 AND who = ?2').bind(day, 'claude:cred:' + u.id).first().then(r => r?.n || 0).catch(() => 0)]);
  const claude = !!env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now());
  return { on: !!s.on, claude, earned, spent, available: Math.max(0, earned - spent), perSection: s.perSection, perAnswer: s.perAnswer, perDay: s.perDay, leftToday: Math.max(0, s.perDay - today), monthUsd: Math.round(usd * 100) / 100, monthlyUsd: s.monthlyUsd, poolOpen: usd < s.monthlyUsd };
}
// Reserve credits before a Claude call: returns { settle(usd), refund() }. The insert only succeeds when the balance covers it.
async function credReserve(env, u, what) {
  const st = await credState(env, u);
  if (!st.on) fail(403, 'Claude for Evidara credits is switched off. The free engine still works.');
  if (!st.claude) fail(503, 'Claude is unavailable right now. No credits were used; the free engine still works.');
  if (!st.poolOpen) fail(429, 'This month\u2019s Claude pool is used up. It refills on the 1st of next month; the free engine still works.');
  const cost = what === 'section' ? st.perSection : st.perAnswer, day = now().slice(0, 10), id = uid();
  if (st.available < cost) fail(402, `This needs ${cost} credits and you have ${st.available}. You earn credits by contributing to Evidara; the free engine still works.`);
  if (await bump(env.DB, day, 'claude:cred:' + u.id, st.perDay) === null) fail(429, `You have used today\u2019s ${st.perDay} Claude writes. They refresh at 05:30 IST.`);
  const r = await env.DB.prepare('INSERT INTO credit_spend (id, user_id, points, what, usd, at) SELECT ?1, ?2, ?3, ?4, 0, ?5 WHERE (SELECT COALESCE(SUM(points),0) FROM credits WHERE user_id = ?2) - (SELECT COALESCE(SUM(points),0) FROM credit_spend WHERE user_id = ?2) >= ?3').bind(id, u.id, cost, what, now()).run();
  const unday = () => env.DB.prepare('UPDATE quota SET n = MAX(0, n - 1) WHERE day = ?1 AND who = ?2').bind(day, 'claude:cred:' + u.id).run().catch(() => {});
  if (!r.meta?.changes) { await unday(); fail(402, 'You do not have enough credits for this.'); }
  return { cost, settle: usd => env.DB.prepare('UPDATE credit_spend SET usd = ?1 WHERE id = ?2').bind(Math.round((Number(usd) || 0) * 1e6) / 1e6, id).run().catch(() => {}),
    refund: () => Promise.all([env.DB.prepare('DELETE FROM credit_spend WHERE id = ?1').bind(id).run().catch(() => {}), unday()]) };
}
const putSetting = (env, k, v) => env.DB.prepare('INSERT INTO app_settings (k, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET data = ?2, updated_at = ?3').bind(k, JSON.stringify(v), now()).run();
// Answer-quality filter (worker/src/qfilter.js): settings, and one log row per scored answer for the admin's AI quality tab.
const qfLater = (ctx, pr) => (ctx && ctx.waitUntil ? ctx.waitUntil(pr) : pr);
const qfConfig = async env => QF.config(await appSetting(env, 'aifilter', {}));
async function qfLog(env, r) {
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_quality (id TEXT PRIMARY KEY, at TEXT, route TEXT, mode TEXT, intent TEXT, engine TEXT, score INTEGER, score0 INTEGER, retried INTEGER, failed TEXT, words INTEGER, user_id TEXT, question TEXT)').run();
    await env.DB.prepare('INSERT INTO ai_quality (id, at, route, mode, intent, engine, score, score0, retried, failed, words, user_id, question) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)')
      .bind(uid(), now(), r.route, r.mode || '', r.intent, r.engine || '', r.score, r.score0 ?? r.score, r.retried ? 1 : 0, JSON.stringify(r.failed || []), r.words || 0, r.user || null, String(r.question || '').slice(0, 240)).run();
  } catch { /* logging never blocks an answer */ }
}
// Admin tracking (page views, searches, AI questions, visitors...): one report built from the anonymous counters.
async function analyticsData(env, since, days) {
    const all = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results;
    const one = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).first())?.n || 0;
    const daily = await all(`SELECT day, SUM(CASE WHEN kind = 'view' THEN n ELSE 0 END) AS views, SUM(CASE WHEN kind = 'search' THEN n ELSE 0 END) AS searches, SUM(CASE WHEN kind = 'ai' THEN n ELSE 0 END) AS ai,
      SUM(CASE WHEN kind = 'listen' THEN n ELSE 0 END) AS listens, SUM(CASE WHEN kind = 'open' THEN n ELSE 0 END) AS opens FROM stats_ev WHERE day >= ?1 GROUP BY day ORDER BY day`, since);
    const vis = await all('SELECT day, COUNT(*) AS n FROM stats_vis WHERE day >= ?1 GROUP BY day', since);
    const vmap = Object.fromEntries(vis.map(r => [r.day, r.n]));
    const top = async (kind, lim = 15) => all('SELECT label, SUM(n) AS n FROM stats_ev WHERE kind = ?1 AND day >= ?2 GROUP BY label ORDER BY n DESC LIMIT ?3', kind, since, lim);
    const out = { days, since,
      daily: daily.map(r => ({ ...r, visitors: vmap[r.day] || 0 })),
      visitors: await one('SELECT COUNT(*) n FROM stats_vis WHERE day >= ?1', since),
      totals: Object.fromEntries((await all('SELECT kind, SUM(n) AS n FROM stats_ev WHERE day >= ?1 GROUP BY kind', since)).map(r => [r.kind, r.n])),
      pages: await top('view', 25), searches: await top('search', 30), ai: await top('ai'), features: await top('feature', 25), opens: await top('open'), dbfail: await top('dbfail'), errors: await top('error', 20),
      devices: await top('device'), browsers: await top('browser'), countries: await top('country', 20), refs: await top('ref', 15), translate: await top('translate'),
      signups: await all(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users WHERE substr(created_at, 1, 10) >= ?1 GROUP BY day ORDER BY day`, since),
      aiEngines: await all(`SELECT model, COUNT(*) AS n, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout FROM ai_cache WHERE substr(at, 1, 10) >= ?1 GROUP BY model ORDER BY n DESC`, since),
      content: { users: await one('SELECT COUNT(*) n FROM users'), verified: await one('SELECT COUNT(*) n FROM profiles WHERE verified = 1'), memberPosts: await one('SELECT COUNT(*) n FROM mposts WHERE deleted = 0'),
        aiPosts: await one(`SELECT COUNT(*) n FROM mposts WHERE deleted = 0 AND tags LIKE '%evidara-ai%'`), comments: await one('SELECT COUNT(*) n FROM comments WHERE deleted = 0'), messages: await one('SELECT COUNT(*) n FROM messages'),
        aiAnswers: await one('SELECT COUNT(*) n FROM ai_cache'), translations: await one('SELECT COUNT(*) n FROM tr_cache'), preprints: await one('SELECT COUNT(*) n FROM ext_items') },
      limits: await all(`SELECT who, n FROM quota WHERE day = ?1 AND (who LIKE 'tr:all' OR who LIKE 'ai:global%' OR who LIKE 'claude:global%') ORDER BY n DESC`, now().slice(0, 10)) };
    return out;
}
// Activity tracking runs one calendar month at a time: on the 1st (or when an admin presses "Save & reset"), the
// report for the period is saved as a snapshot in D1, then the anonymous day counters (stats_ev, stats_vis) are cleared
// so tracking starts fresh. Members, posts and AI answers are real records and are never touched. If the save fails,
// nothing is cleared.
async function statsSaveReset(env, { by = 'auto', label } = {}) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS stats_saves (id TEXT PRIMARY KEY, label TEXT, at TEXT, by_who TEXT, from_day TEXT, to_day TEXT, data TEXT)').run();
  const first = (await env.DB.prepare('SELECT MIN(day) AS d, MAX(day) AS e FROM stats_ev').first()) || {};
  if (!first.d) { await putSetting(env, 'statsReset', { from: now().slice(0, 10), at: now(), by }); return { saved: false }; }
  const to = now().slice(0, 10), from = first.d;
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1);
  const data = await analyticsData(env, from, days);
  const json = JSON.stringify(data);
  const id = uid(), name = label || (from.slice(0, 7) === (first.e || to).slice(0, 7) ? from.slice(0, 7) : `${from} to ${first.e || to}`);
  await env.DB.prepare('INSERT INTO stats_saves (id, label, at, by_who, from_day, to_day, data) VALUES (?1,?2,?3,?4,?5,?6,?7)').bind(id, name, now(), by, from, first.e || to, json.length < D1_MAX ? json : JSON.stringify({ ...data, daily: [], note: 'daily rows dropped to fit' })).run();
  await env.DB.batch([env.DB.prepare('DELETE FROM stats_ev'), env.DB.prepare('DELETE FROM stats_vis')]);
  await putSetting(env, 'statsReset', { from: to, at: now(), by });
  return { saved: true, id, label: name, from, to: first.e || to, views: data.totals?.view || 0, visitors: data.visitors || 0 };
}
// The score log is kept one calendar month at a time. Each finished month (or a manual "Save & reset") is saved first —
// every row as a JSON file in R2 (aiq/saved/...) plus a summary row in D1 — and only then cleared. Saved copies leave out
// member ids, so they hold no account link. If the save fails, nothing is deleted.
async function aiqSave(env, { before = null, label, by = 'auto' } = {}) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_quality (id TEXT PRIMARY KEY, at TEXT, route TEXT, mode TEXT, intent TEXT, engine TEXT, score INTEGER, score0 INTEGER, retried INTEGER, failed TEXT, words INTEGER, user_id TEXT, question TEXT)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS ai_quality_saves (id TEXT PRIMARY KEY, label TEXT, at TEXT, by_who TEXT, n INTEGER, avg INTEGER, first_at TEXT, last_at TEXT, r2_key TEXT, rows TEXT, summary TEXT)').run();
  const where = before ? 'WHERE at < ?1' : '';
  const rows = ((await env.DB.prepare(`SELECT at, route, mode, intent, engine, score, score0, retried, failed, words, question FROM ai_quality ${where} ORDER BY at`).bind(...(before ? [before] : [])).all()).results || [])
    .map(r => ({ ...r, failed: (() => { try { return JSON.parse(r.failed || '[]'); } catch { return []; } })() }));
  if (!rows.length) return { saved: false, n: 0 };
  const avg = Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length);
  const grp = k => Object.entries(rows.reduce((m, r) => ((m[r[k]] ||= []).push(r.score), m), {})).map(([key, v]) => ({ key, n: v.length, avg: Math.round(v.reduce((a, b) => a + b, 0) / v.length) }));
  const fails = {}; for (const r of rows) for (const x of r.failed) fails[x] = (fails[x] || 0) + 1;
  const summary = { byEngine: grp('engine'), byIntent: grp('intent'), fails, retried: rows.filter(r => r.retried).length, low: rows.filter(r => r.score < 60).length };
  const id = uid(), first = rows[0].at, last = rows[rows.length - 1].at;
  const name = label || (first.slice(0, 7) === last.slice(0, 7) ? first.slice(0, 7) : `${first.slice(0, 10)} to ${last.slice(0, 10)}`);
  const json = JSON.stringify({ label: name, savedAt: now(), n: rows.length, avg, summary, rows });
  let r2key = null, inline = null;
  if (env.FILES) { r2key = `aiq/saved/${name.replace(/[^\w-]+/g, '_')}-${id}.json`; await putBytes(env, r2key, new TextEncoder().encode(json), 'application/json'); }
  else if (json.length < D1_MAX) inline = json; else throw new Error('Score log too large to save without file storage');
  await env.DB.prepare('INSERT INTO ai_quality_saves (id, label, at, by_who, n, avg, first_at, last_at, r2_key, rows, summary) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)')
    .bind(id, name, now(), by, rows.length, avg, first, last, r2key, inline, JSON.stringify(summary)).run();
  await env.DB.prepare('DELETE FROM ai_quality WHERE at <= ?1').bind(last).run();
  return { saved: true, id, label: name, n: rows.length, avg };
}
async function isPremium(env, u) { if (!u) return false; const pr = await appSetting(env, 'premium', { members: [] }); return (pr.members || []).some(m => m.id === u.id); }
const publicUser = u => u && ({ id: u.id, email: u.email, name: u.name, picture: u.picture, role: u.role, verified: u.verified, admin: u.admin, owner: u.owner, perms: u.perms, restriction: u.restr, termsOk: u.termsOk, termsVersion: TERMS_VERSION, profile: u.profile });

// ---------- files: R2 when the FILES bucket is bound, otherwise D1 (files up to ~1.9 MB) ----------
const D1_MAX = 1900000;
// Running total of bytes stored in R2, kept in D1 so the free 10 GB tier can never be exceeded. We RESERVE the bytes
// before writing (so a crash leaves us over-counted, i.e. safe) and refuse once the cap is reached.
async function r2Used(env) { try { const r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'r2_bytes'").first(); return Number(r?.v || 0); } catch { return 0; } }
async function r2Add(env, delta) { try { await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('r2_bytes', MAX(0, ?1)) ON CONFLICT(k) DO UPDATE SET v = MAX(0, v + ?1)").bind(Math.round(delta)).run(); } catch { /* meta table optional */ } }
async function putBytes(env, key, bin, mime) {
  if (env.FILES) {
    const cap = Number(env.R2_CAP_BYTES || 9.3e9);
    if ((await r2Used(env)) + bin.length > cap) fail(507, 'Evidara file storage is full for now. Please upload a smaller file or try again later.');
    await r2Add(env, bin.length); // reserve first — usage can never exceed the cap even if the write below fails
    try { await env.FILES.put(key, bin, { httpMetadata: { contentType: mime } }); } catch (e) { await r2Add(env, -bin.length); throw e; }
    return key;
  }
  if (bin.length > D1_MAX) {
    // Without R2: store the file in parts of 1.8 MB (D1 rows are capped near 2 MB) plus a small manifest row.
    if (bin.length > 10.5e6) fail(413, 'Files over 10 MB need Evidara file storage (R2), which is not switched on yet. Please upload a smaller file.');
    const PART = 1.8e6, n = Math.ceil(bin.length / PART);
    for (let i = 0; i < n; i++) await env.DB.prepare('INSERT OR REPLACE INTO files (key, mime, data, size, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(`${key}#${i}`, 'application/octet-stream', bin.subarray(i * PART, (i + 1) * PART), Math.min(PART, bin.length - i * PART), now()).run();
    await env.DB.prepare('INSERT OR REPLACE INTO files (key, mime, data, size, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(key, `${mime};parts=${n}`, new Uint8Array(0), bin.length, now()).run();
    return key;
  }
  await env.DB.prepare('INSERT OR REPLACE INTO files (key, mime, data, size, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(key, mime, bin, bin.length, now()).run();
  return key;
}
async function getFile(env, key, req) {
  if (env.FILES) {
    const range = req?.headers.get('Range');
    const obj = await env.FILES.get(key, range ? { range: req.headers } : undefined);
    return obj ? { body: obj.body, mime: obj.httpMetadata?.contentType, size: obj.size, range: range ? obj.range : null } : null;
  }
  const row = await env.DB.prepare('SELECT mime, data, size FROM files WHERE key = ?1').bind(key).first();
  if (!row) return null;
  const parts = +((String(row.mime).match(/;parts=(\d+)$/) || [])[1] || 0);
  if (parts) {
    const out = new Uint8Array(row.size); let off = 0;
    for (let i = 0; i < parts; i++) { const c = await env.DB.prepare('SELECT data FROM files WHERE key = ?1').bind(`${key}#${i}`).first(); if (!c) return null; const b = new Uint8Array(c.data); out.set(b, off); off += b.length; }
    return { body: out, mime: row.mime.replace(/;parts=\d+$/, ''), size: row.size, range: null };
  }
  return { body: new Uint8Array(row.data), mime: row.mime, size: row.size, range: null };
}
// Images people upload must be raster images: an SVG or HTML file labelled as an image would otherwise be served from this origin.
const RASTER = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i;
const rasterOnly = d => { if (!RASTER.test(String(d || ''))) fail(400, 'Images must be PNG, JPEG, GIF, WebP or AVIF'); return d; };
// Served inline only for types a browser shows without running page script; everything else downloads in a sandbox.
const INLINE_OK = /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/[\w.+-]+|audio\/[\w.+-]+|application\/pdf)$/i;
async function putDataUrl(env, key, dataUrl, maxBytes) {
  const m = String(dataUrl || '').match(/^data:([\w/+.-]+);base64,(.+)$/);
  if (!m) fail(400, 'Bad file data');
  const bin = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0));
  if (bin.length > maxBytes) fail(413, 'File too large');
  return putBytes(env, key, bin, m[1]);
}

// ---------- SportRxiv local copy (D1 tables ext_items, ext_sync) ----------
const xmlText = t => String(t || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const dcAll = (rec, tag) => [...rec.matchAll(new RegExp(`<dc:${tag}[^>]*>([\\s\\S]*?)</dc:${tag}>`, 'g'))].map(m => xmlText(m[1])).filter(Boolean);
async function putExtItems(env, items, source = 'sportrxiv') {
  for (let i = 0; i < items.length; i += 40) {
    await env.DB.batch(items.slice(i, i + 40).map(it => env.DB.prepare('INSERT OR REPLACE INTO ext_items (source, id, date, title, text, data) VALUES (?1,?2,?3,?4,?5,?6)')
      .bind(source, it.id, it.date || '', it.title, `${it.abstract} ${it.tags.join(' ')} ${it.authors.join(' ')}`.slice(0, 4000), JSON.stringify(it))));
  }
}
async function syncSportRxiv(env) {
  const get = k => env.DB.prepare('SELECT * FROM ext_sync WHERE key = ?1').bind(k).first();
  const set = (k, token, last, done) => env.DB.prepare('INSERT INTO ext_sync (key, token, last, done, at) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(key) DO UPDATE SET token = ?2, last = ?3, done = ?4, at = ?5').bind(k, token, last, done ? 1 : 0, new Date().toISOString()).run();
  const ua = { 'User-Agent': 'Evidara (https://inzy0.github.io/EviDara/)' };
  // 1) current platform, OAI-PMH. Done + fresh (12 h) = nothing to do; otherwise fetch one page.
  const o = await get('sportrxiv-oai');
  const stale = !o || !o.done || (Date.now() - Date.parse(o.at)) > 12 * 3600e3;
  if (stale) {
    const base = 'https://sportrxiv.org/index.php/server/oai?verb=ListRecords';
    const u = o?.token ? `${base}&resumptionToken=${encodeURIComponent(o.token)}` : `${base}&metadataPrefix=oai_dc${o?.last ? '&from=' + o.last.slice(0, 10) : ''}`;
    const x = await (await fetch(u, { headers: ua })).text();
    const items = [], gone = [];
    let last = o?.last || '';
    for (const m of x.matchAll(/<record>([\s\S]*?)<\/record>/g)) {
      const rec = m[1];
      const id = (rec.match(/<identifier>([^<]+)<\/identifier>/) || [])[1]; if (!id) continue;
      const stamp = (rec.match(/<datestamp>([^<]+)<\/datestamp>/) || [])[1] || ''; if (stamp > last) last = stamp;
      if (/status="deleted"/.test(rec)) { gone.push(id); continue; }
      const ids = dcAll(rec, 'identifier');
      const url = ids.find(v => /^https?:\/\/sportrxiv\.org\/.+\/view\//.test(v)) || ids.find(v => /^https?:/.test(v)) || '';
      const doi = ids.find(v => /^10\.\d+\//.test(v)) || null;
      const rights = dcAll(rec, 'rights'); const lic = rights.find(v => /creativecommons/.test(v)) || '';
      const date = dcAll(rec, 'date')[0] || stamp.slice(0, 10);
      items.push({ id, title: dcAll(rec, 'title')[0] || 'Untitled', authors: dcAll(rec, 'creator').slice(0, 12), date, year: date.slice(0, 4),
        abstract: (dcAll(rec, 'description')[0] || '').slice(0, 1500), tags: dcAll(rec, 'subject').slice(0, 8), doi, url,
        license: lic ? (lic.match(/licenses\/([a-z-]+)\/([\d.]+)/) || []).slice(1).join('-').toUpperCase() || 'CC' : '', published_doi: null, journal: 'SportRxiv' });
    }
    if (items.length) await putExtItems(env, items);
    for (const id of gone) await env.DB.prepare(`DELETE FROM ext_items WHERE source = 'sportrxiv' AND id = ?1`).bind(id).run();
    const tok = (x.match(/<resumptionToken[^>]*>([^<]*)<\/resumptionToken>/) || [])[1] || '';
    await set('sportrxiv-oai', tok || null, last, !tok);
    return;
  }
  // 2) the earlier OSF archive (static): harvest once, one page per request.
  const a = await get('sportrxiv-osf');
  if (a?.done) return;
  const pageNo = Number(a?.token || 1);
  const r = await fetch(`https://api.osf.io/v2/preprints/?filter%5Bprovider%5D=sportrxiv&page%5Bsize%5D=100&page=${pageNo}&embed=contributors`, { headers: { ...ua, Accept: 'application/vnd.api+json' } });
  if (!r.ok) return;
  const j = await r.json();
  const items = (j.data || []).map(d => {
    const at = d.attributes || {};
    const date = (at.date_published || at.date_created || '').slice(0, 10);
    return { id: 'osf:' + d.id, title: at.title || 'Untitled', abstract: String(at.description || '').slice(0, 1500), date, year: date.slice(0, 4),
      authors: (d.embeds?.contributors?.data || []).filter(c => c.attributes?.bibliographic !== false).map(c => c.embeds?.users?.data?.attributes?.full_name).filter(Boolean).slice(0, 12),
      doi: (d.links?.preprint_doi || '').replace(/^https?:\/\/doi\.org\//, '') || null, published_doi: at.doi || null, url: d.links?.html || '', tags: (at.tags || []).slice(0, 8), license: '', journal: 'SportRxiv (OSF archive)' };
  });
  if (items.length) await putExtItems(env, items);
  await set('sportrxiv-osf', String(pageNo + 1), '', !j.links?.next);
}

// medRxiv preprints in three categories (sports medicine; rehabilitation medicine & physical therapy; orthopedics).
// The bioRxiv/medRxiv API returns 30 records per call, so each request advances one category by one page.
const MED_CATS = ['sports_medicine', 'rehabilitation_medicine_and_physical_therapy', 'orthopedics'];
async function syncMedrxiv(env) {
  const day = d => d.toISOString().slice(0, 10);
  for (const cat of MED_CATS) {
    const key = 'medrxiv-' + cat;
    const st = await env.DB.prepare('SELECT * FROM ext_sync WHERE key = ?1').bind(key).first();
    const fresh = st?.done && (Date.now() - Date.parse(st.at)) < 12 * 3600e3;
    if (fresh) continue;
    // window start: first run from medRxiv's launch; refreshes re-read the last week to catch late additions
    const from = st?.done ? day(new Date(Date.now() - 7 * 864e5)) : (st?.last || '2019-06-01');
    const cursor = st?.done ? 0 : Number(st?.token || 0);
    const r = await fetch(`https://api.biorxiv.org/details/medrxiv/${from}/${day(new Date())}/${cursor}?category=${cat}`, { headers: { 'User-Agent': 'Evidara (https://inzy0.github.io/EviDara/)' } });
    if (!r.ok) return;
    const j = await r.json();
    const msg = (j.messages || [])[0] || {};
    const items = (j.collection || []).map(x => ({ id: x.doi, title: x.title || 'Untitled', authors: String(x.authors || '').split(';').map(a => a.trim()).filter(Boolean).slice(0, 12),
      date: x.date, year: String(x.date || '').slice(0, 4), abstract: String(x.abstract || '').slice(0, 1500), tags: [x.category].filter(Boolean), doi: x.doi,
      url: `https://www.medrxiv.org/content/${x.doi}v${x.version}`, license: String(x.license || '').replace(/_/g, '-').toUpperCase(),
      published_doi: x.published && x.published !== 'NA' ? x.published : null, journal: `medRxiv \u00b7 ${x.category}` }));
    if (items.length) await putExtItems(env, items, 'medrxiv');
    const next = cursor + Number(msg.count || items.length || 0);
    const done = !items.length || next >= Number(msg.total || 0);
    await env.DB.prepare('INSERT INTO ext_sync (key, token, last, done, at) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(key) DO UPDATE SET token = ?2, last = ?3, done = ?4, at = ?5')
      .bind(key, done ? null : String(next), from, done ? 1 : 0, new Date().toISOString()).run();
    return; // one upstream page per request
  }
}

// Split the trailing "Next questions:" list off an AI answer.
function splitFollowups(text) {
  const t = String(text || '');
  const m = t.match(/\n\s*\**\s*(?:#+\s*)?Next questions\s*:?\**\s*\n([\s\S]*)$/i);
  if (!m) return { answer: t.trim(), followups: [] };
  const followups = m[1].split('\n').map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()).filter(l => l.length > 6).slice(0, 4);
  return { answer: t.slice(0, m.index).trim(), followups };
}

// ---------- Comprehension quiz, server-authoritative (anti-falsification) ----------
// Ported from js/learning.js makeQuiz so the SERVER builds and grades the set. The browser never receives the answer
// key until after it submits; the set is fixed per (user, study) and graded exactly once — no re-rolling to an easier
// set, no retry after the answers show, and the score the credit uses comes only from here (never a self-reported
// number). Questions are drawn from the study's own text only (no AI, nothing invented).
const QZ_DESIGNS = ['Randomised controlled trial', 'Systematic review / meta-analysis', 'Observational study', 'Case report', 'Guideline', 'Review', 'Clinical trial', 'Preprint'];
const QZ_STOP = new Set('the and for with that this from were was have has had been which their there these those into over under between among after before about would could should because while where when than then them they other such more most less least also both each many much some very only same however therefore patients study studies results using used group groups significant compared total data analysis'.split(' '));
const qzShuffle = (arr, seed) => { const a = [...arr]; let x = seed || 7; for (let i = a.length - 1; i > 0; i--) { x = (x * 9301 + 49297) % 233280; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const qzEscRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const qzBlank = (s, w) => s.replace(new RegExp(`(^|[^\\w.])${qzEscRe(w)}(?![\\w.])`), (m, pre) => pre + '_____');
const qzHash = s => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
function buildQuizSet({ key, title, design, sentences }, n = 5, salt = 0) {
  const seed = qzHash(key + title) + (salt | 0) * 100003;
  const sents = (sentences || []).filter(t => t && t.length > 50 && t.length < 320);
  const qs = []; const usedSent = new Set();
  const numRe = /\b\d+(?:\.\d+)?\s?%?/g;
  const allNums = [...new Set(sents.flatMap(t => t.match(numRe) || []).map(x => x.trim()).filter(x => !/^(19|20)\d\d$/.test(x) && x.length <= 7))];
  if (allNums.length >= 4) {
    const withNum = qzShuffle(sents.filter(t => (t.match(numRe) || []).some(x => allNums.includes(x.trim()) && !/^(19|20)\d\d$/.test(x.trim()))), seed);
    for (const s of withNum) {
      if (qs.length >= n) break; if (usedSent.has(s)) continue;
      const ans = (s.match(numRe) || []).map(x => x.trim()).find(x => allNums.includes(x)); if (!ans) continue;
      const distract = qzShuffle(allNums.filter(x => x !== ans), seed + qs.length).slice(0, 3); if (distract.length < 3) continue;
      usedSent.add(s);
      qs.push({ type: 'cloze', prompt: 'Fill the blank, from the study:', text: qzBlank(s, ans), options: qzShuffle([ans, ...distract], seed + qs.length + 1), answer: ans, source: s });
    }
  }
  const words = [...new Set(sents.flatMap(t => t.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).map(w => w.toLowerCase()).filter(w => !QZ_STOP.has(w)))];
  if (words.length >= 6) {
    const withWord = qzShuffle(sents.filter(t => (t.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).some(w => words.includes(w.toLowerCase()))), seed + 99);
    for (const s of withWord) {
      if (qs.length >= n) break; if (usedSent.has(s)) continue;
      const cand = (s.match(/\b[A-Za-z][a-z-]{6,}\b/g) || []).filter(w => words.includes(w.toLowerCase())); if (!cand.length) continue;
      const ansRaw = cand[(seed + qs.length) % cand.length]; const ans = ansRaw.toLowerCase();
      const distract = qzShuffle(words.filter(w => w !== ans), seed + qs.length).slice(0, 3); if (distract.length < 3) continue;
      usedSent.add(s);
      qs.push({ type: 'cloze', prompt: 'Fill the blank, from the study:', text: qzBlank(s, ansRaw), options: qzShuffle([ans, ...distract], seed + qs.length + 2), answer: ans, source: s });
    }
  }
  if (qs.length < n && design && QZ_DESIGNS.includes(design)) {
    qs.push({ type: 'design', prompt: 'What kind of study was this?', text: title, options: qzShuffle([design, ...qzShuffle(QZ_DESIGNS.filter(d => d !== design), seed).slice(0, 3)], seed + 3), answer: design, source: `Publication type: ${design}` });
  }
  return qs.slice(0, n);
}

// Lazily add columns the comment threads need on an existing database (fresh DBs get them from schema.sql). Runs once
// per isolate; a duplicate-column error just means it is already there.
let cmtMig = false;
async function ensureCommentCols(env) {
  if (cmtMig) return;
  try { await env.DB.prepare('ALTER TABLE comments ADD COLUMN answered INTEGER NOT NULL DEFAULT 0').run(); } catch { /* column already exists */ }
  cmtMig = true;
}
// Comment kinds a member can file (shown as chips). Keep in step with KINDS in js/paper.js.
const CMT_KINDS = ['comment', 'suggestion', 'doubt', 'question', 'insight', 'issue', 'gap'];

// ---------- handlers ----------
// Records lab topic dossiers: one shared rule set + a fixed brief per section.
const topicSystem = topic => `You are Evidara\u2019s research librarian and evidence synthesist, writing for healthcare and sports-science professionals about the topic "${String(topic).replace(/"/g, "'")}". ` +
  'You write ONLY from the numbered records below: published studies, registered trials (ClinicalTrials.gov) and Evidara community posts, found automatically by database searches. They were not appraised or graded. ' +
  'Cite every statement with its record numbers in square brackets, like [3] or [2, 5]. Never invent studies, numbers, dates, results or trial statuses; if the records do not cover something, say so plainly. ' +
  'Keep three kinds of evidence apart: completed published research, ongoing or planned registered trials (use their status as written), and community opinion. Name study designs and years when you use them; weigh systematic reviews and randomised trials above smaller or observational studies, and say when evidence is thin, old or conflicting. ' +
  'Use markdown: ## headings, short paragraphs, bullet points and markdown tables. No advice for individual patients.';
const TOPIC_SECTIONS = {
  overview: { q: 'definition classification types subtypes mechanisms physiology review', ask: 'Write the section "Overview and classification" with: ## What it is (definition, scope, who it affects); ## Classification (a markdown table: Category or type | What defines it | Records); ## Physiology and mechanisms (body systems involved and proposed mechanisms).' },
  history: { q: 'history first early development landmark', ask: 'Write the section "Research timeline: past to present" with: ## How the field developed (chronological, by era or decade, naming the earliest records and turning points with year and citation); ## Timeline (a markdown table: Year | What was done or found | Design | Records); ## How thinking has changed.' },
  evidence: { q: 'randomised trial systematic review meta-analysis effect outcome intervention', ask: 'Write the section "What has been done: approaches and findings" with: ## Approaches studied (grouped by intervention, exposure or method); ## Key findings (a markdown table: Approach | Design and size as stated | Main finding as written | Records); ## Strength of the evidence (where results agree, conflict or are thin).' },
  ongoing: { q: 'registered trial recruiting active not yet recruiting protocol planned', ask: 'Write the section "What is ongoing and planned" using only the registered trials and protocols among the records: ## Active and recruiting (what they test, phase, enrolment, sponsor, countries as written); ## Planned or not yet recruiting; ## Trials (a markdown table: Trial | Status | Phase | What it tests | Records); ## What these trials could change. If there are none, say so.' },
  views: { q: 'guideline consensus position statement review debate controversy', ask: 'Write the section "Views, debates and consensus" with: ## Where researchers agree (guidelines, consensus statements, reviews); ## Open debates and conflicting results (each side with citations); ## Implications the authors themselves draw (not your own advice).' },
  gaps: { q: 'limitations future research gap unknown protocol', ask: 'Write the section "Gaps and future directions" with: ## What is still unknown; ## Weaknesses seen across the records (designs, samples, outcomes, follow-up); ## Questions worth studying next (a numbered list, each tied to the gap and records it comes from); ## Planned work that addresses these gaps.' },
  evidara: { q: 'Evidara community post grey literature', ask: 'Write the section "On Evidara" summarising what the Evidara community posts among the records say about the topic and how that compares with the published research, with citations. If none of the records are Evidara community posts, say there are none yet and stop.' },
  systems: { q: 'physiology mechanism system interaction cellular molecular hormone inflammation neural cardiovascular metabolic', ask: 'Write the section "Body systems and how they interact" with: ## Systems involved (which body systems the records link to the topic and how); ## From micro to macro (molecular and cellular level, tissue and organ, whole-body systems, the whole person, then family and community: one short cited paragraph per level, saying where the records are silent); ## System-to-system interactions (a markdown table: From system | To system | How one affects the other | Benefit or harm | Records); ## Feedback loops (explain the loops in words). Then add a fenced code block in exactly this form, listing 6 to 14 cause-and-effect links that the records support, one per line, short node names (max 4 words), effect one of increases, decreases, modulates:\n```loops\nNode A -> Node B: increases [3]\nNode B -> Node C: decreases [5]\n```' },
  lifestyle: { q: 'habits daily life lifestyle behaviour sleep activity routine adherence quality of life', ask: 'Write the section "Daily life, habits and lifestyle" with: ## Habits linked to the topic (what the records associate with better or worse outcomes); ## Daily-life changes (a markdown table: Change | What it may bring (pros) | Costs, risks or trade-offs (cons) | Evidence strength | Records); ## Making it stick (adherence, barriers and enablers the studies describe).' },
  nutrition: { q: 'diet nutrition food nutrient supplement vitamin protein biomarker blood marker intake', ask: 'Write the section "Nutrition, food and markers" with: ## Nutrients and foods studied; ## Markers to track (a markdown table: Nutrient, food or supplement | Body marker or lab test | Direction of change reported | Quality of the evidence | Records); ## Quality check (how good the nutrition evidence is: designs, dose, duration, confounding, industry funding where stated). If the records hold no nutrition evidence, say so plainly instead of filling the table.' },
  responses: { q: 'response adaptation exposure environment heat cold altitude terrain climate season stress load condition', ask: 'Write the section "How the body responds to factors and conditions" with: ## Factors and conditions studied (load, environment, climate, altitude, terrain and geography, illness, age, sex, other conditions); ## Responses (a markdown table: Factor or condition | Body response | System | Helpful when | Harmful when | Records); ## Who responds differently (subgroups the records identify).' },
  mind: { q: 'psychology mental motivation fear confidence mindset behaviour social support community culture coach family', ask: 'Write the section "Psychology, mindset and community" with: ## Psychological factors (emotions, beliefs, motivation, fear, confidence); ## Mindsets and behaviour change (which mindsets help or hinder, as the records report); ## Community and people around (family, coaches, clinicians, peers, culture, access); ## What this means in practice, as the authors suggest.' },
  perspectives: { q: 'approach model theory perspective comparison alternative method training versus debate', ask: 'Write the section "Viewpoints and parallel angles" with: ## Schools of thought (each distinct way people approach the topic); ## Viewpoints compared (a markdown table: Viewpoint or approach | Core idea | Best supporting records | Reliability: high, moderate, low or very low | Weak spots); ## Parallel angles worth exploring (training, prevention, treatment, technology, public-health and personal angles, each tied to records); ## Where the views could be combined.' },
  practice: { q: 'implementation programme protocol practical application feasibility cost barriers facilitators intervention delivery', ask: 'Write the section "From idea to practice" with: ## What has been put into practice (programmes and protocols as described); ## Step-by-step path from idea to real-world use (a numbered roadmap: design, pilot, measure, scale; each step with the evidence behind it); ## Barriers and enablers (a markdown table: Barrier or enabler | Setting | Records); ## How to measure success (outcomes and markers the studies used).' },
  gems: { q: 'novel unexpected new emerging innovative technology future preliminary pilot', ask: 'Write the section "Hidden gems and new directions" with: ## Lesser-known findings (surprising or under-cited results, each cited and flagged as preliminary where it is); ## Links to other fields (where this topic connects to other areas of health and science); ## New directions (5 to 8 concrete, testable ideas, each tied to the records that suggest it and to the gap it would fill).' },
  learn: { q: 'review overview guideline education fundamentals', ask: 'Write the section "Learning path" as a short class for a student new to the topic: ## Learning goals (4 to 6); ## Key terms (a markdown table: Term | Plain meaning | Records); ## Lesson plan (5 to 7 numbered steps, each with what to learn and which records to read); ## Explore next. Then add a self-check quiz as a fenced code block in exactly this form, 5 questions, each answer grounded in the records:\n```quiz\nQ: question text\nA) option\nB) option\nC) option\nD) option\nAnswer: B | short explanation [3]\n```' },
  takeaways: { q: 'systematic review meta-analysis guideline randomised trial', ask: 'Write the section "Key takeaways" with: ## In brief (6 to 10 cited bullet points); ## Evidence at a glance (a markdown table: Question | What the records show | Confidence: high, moderate, low or very low, judged by design and consistency | Records); ## Bottom line (3 to 4 sentences).' },
};
async function route(req, env, url, u, ctx) {
  const p = url.pathname, M = req.method;
  const pubBase = (env.PUBLIC_URL || url.origin).replace(/\/$/, '');
  const body = async (max = 2e6) => { const t = await req.text(); if (t.length > max) fail(413, 'Request too large'); try { return JSON.parse(t || '{}'); } catch { fail(400, 'Bad JSON'); } };
  const seg = p.split('/').filter(Boolean).map(decodeURIComponent);
  const YT = s => (String(s).match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/) || [])[1];
  const DRIVE_ID = /^[\w-]{10,120}$/;
  const DOC_MIMES = /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|presentationml\.presentation|spreadsheetml\.sheet)|application\/vnd\.ms-(powerpoint|excel)|text\/(plain|csv)|image\/(png|jpe?g|webp|gif))$/;
  async function normMedia(items, keyBase) {
    const out = [];
    for (const [i, m] of (Array.isArray(items) ? items : []).slice(0, 10).entries()) {
      if ((m.type === 'image' || m.type === 'video' || m.type === 'audio') && typeof m.src === 'string' && m.src.startsWith(`${pubBase}/files/`)) {
        out.push({ type: m.type, src: m.src, mime: clip(m.mime, 80), name: clip(m.name, 160), size: Math.round(Number(m.size) || 0), ...(m.type === 'image' ? { alt: clip(m.alt, 300) } : {}) });
      } else
      if (m.type === 'image' && m.dataUrl) out.push({ type: 'image', src: `${pubBase}/files/${await putDataUrl(env, `${keyBase}/${i}-${uid().slice(0, 6)}`, rasterOnly(m.dataUrl), 1.9e6)}`, alt: clip(m.alt, 300) });
      else if (m.type === 'drive' && DRIVE_ID.test(m.id || '')) out.push({ type: 'drive', id: m.id, mime: clip(m.mime, 80), name: clip(m.name, 160) });
      else if (m.type === 'youtube' && YT(m.url)) out.push({ type: 'youtube', id: YT(m.url) });
      else if (m.type === 'video' && m.dataUrl) {
        const mime = (String(m.dataUrl).match(/^data:([\w/+.-]+);/) || [])[1] || '';
        if (!/^video\//.test(mime)) fail(400, 'That file is not a video');
        const src = `${pubBase}/files/${await putDataUrl(env, `${keyBase}/${i}-${uid().slice(0, 6)}`, m.dataUrl, env.FILES ? 60e6 : 10.5e6)}`;
        out.push({ type: 'video', src, name: clip(m.name, 160) || 'Video', mime, size: Math.round(Number(m.size) || 0) });
      }
      else if (m.type === 'audio' && m.dataUrl) {
        const mime = (String(m.dataUrl).match(/^data:([\w/+.-]+);/) || [])[1] || '';
        if (!/^audio\//.test(mime)) fail(400, 'The podcast file must be an audio file (MP3, M4A, WAV, OGG…)');
        const src = `${pubBase}/files/${await putDataUrl(env, `${keyBase}/${i}-${uid().slice(0, 6)}`, m.dataUrl, env.FILES ? 110e6 : 10.5e6)}`;
        out.push({ type: 'audio', src, name: clip(m.name, 160) || 'Audio', mime, size: Math.round(Number(m.size) || 0) });
      }
      else if (m.type === 'file' && m.dataUrl) {
        const mime = (String(m.dataUrl).match(/^data:([\w/+.-]+);/) || [])[1] || '';
        if (!DOC_MIMES.test(mime)) fail(400, `${clip(m.name, 80) || 'A file'}: only PDF, Word, PowerPoint, Excel, CSV, text and image files can be attached`);
        const src = `${pubBase}/files/${await putDataUrl(env, `${keyBase}/${i}-${uid().slice(0, 6)}`, m.dataUrl, 10.5e6)}`;
        out.push({ type: 'file', src, name: clip(m.name, 160) || 'Document', mime, size: Math.round(Number(m.size) || 0) });
      }
      else if (m.type === 'image' && /^https:\/\//.test(m.src || '') && m.src.startsWith(pubBase)) out.push({ type: 'image', src: m.src, alt: clip(m.alt, 300) });
    }
    return out;
  }
  function normMusic(m) {
    const u = String(m?.url || '').trim(); if (!u) return null;
    const sp = u.match(/open\.spotify\.com\/(track|episode|show|album|playlist)\/([A-Za-z0-9]+)/);
    if (sp) return { provider: 'spotify', kind: sp[1], id: sp[2], url: u, title: clip(m.title, 120) };
    if (YT(u)) return { provider: 'youtube', id: YT(u), url: u, title: clip(m.title, 120) };
    if (/^https:\/\/soundcloud\.com\/[\w-]+\/[\w-]+/.test(u)) return { provider: 'soundcloud', url: clip(u, 300), title: clip(m.title, 120) };
    fail(400, 'Music link must be Spotify, YouTube or SoundCloud');
  }
  const evSet = async targets => {
    if (!targets.length) return new Set();
    const ph = targets.map((_, i) => `?${i + 1}`).join(',');
    return new Set((await env.DB.prepare(`SELECT target FROM ev_marks WHERE target IN (${ph})`).bind(...targets).all()).results.map(r => r.target));
  };
  const postOut = (r, ev) => ({ id: r.id, scheduled: r.created_at > now(), kind: r.kind, caption: r.caption, media: JSON.parse(r.media || '[]'), paperKey: r.paper_key, paperTitle: r.paper_title, rating: r.rating,
    music: r.music ? JSON.parse(r.music) : null, tags: r.tags ? JSON.parse(r.tags) : [], at: r.created_at, ev: ev.has('mp:' + r.id),
    extra: (() => { try { return r.extra ? JSON.parse(r.extra) : null; } catch { return null; } })(),
    author: r.member_id ? { id: r.member_id, name: r.pname || r.uname, avatar: r.avatar || null, verified: !!r.verified } : undefined });
  const POST_COLS = `m.*, p.member_id, p.name AS pname, u.name AS uname, p.verified, x.avatar`;
  const POST_JOIN = `FROM mposts m JOIN users u ON u.id = m.user_id LEFT JOIN profiles p ON p.user_id = m.user_id LEFT JOIN profile_ext x ON x.user_id = m.user_id`;
  async function notifyUser(userId, kind, text, block = 0) {
    const t = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(userId).first(); if (!t) return;
    await env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,?5,0,?6)').bind(uid(), t.email, kind, clip(text, 1500), block ? 1 : 0, now()).run();
  }
  async function logHistory(userId, before, after) {
    const changes = {};
    for (const k of Object.keys(after)) { const a = before?.[k] ?? null, b = after[k] ?? null; if (JSON.stringify(a) !== JSON.stringify(b)) changes[k] = { from: a, to: b }; }
    if (Object.keys(changes).length) await env.DB.prepare('INSERT INTO profile_history (id, user_id, changes, at) VALUES (?1, ?2, ?3, ?4)').bind(uid(), userId, JSON.stringify(changes), now()).run();
  }

  // Evidence Atlas, live (js/atlas3d.js): PubMed counts, disease links and added concepts, filled by the cron
  if (p === '/atlas/live' && M === 'GET') return atlasLive(env, url.searchParams.get('since'));
  if (p === '/atlas/links' && M === 'GET') return atlasLinks(env, url.searchParams.get('id'));
  // a manual step of the same job, for the first fill; needs the ATLAS_KEY secret (wrangler secret put ATLAS_KEY)
  if (p === '/atlas/tick' && M === 'POST') { if (!env.ATLAS_KEY || req.headers.get('X-Atlas-Key') !== env.ATLAS_KEY) fail(404, 'Not found'); return atlasTick(env, 36); }
  if (p === '/health') return { ok: true, time: now(), ai: !!env.AI || env.MOCK_AI === '1', google: !!env.GOOGLE_CLIENT_ID, files: env.FILES ? 'r2' : 'd1', r2UsedGB: env.FILES ? Math.round((await r2Used(env)) / 1e8) / 10 : null, r2CapGB: env.FILES ? Math.round(Number(env.R2_CAP_BYTES || 9.3e9) / 1e8) / 10 : null, videos: !!env.FILES, openalex: !!env.OPENALEX_KEY, aiFree: !!env.AI, groq: !!env.GROQ_API_KEY, cerebras: !!env.CEREBRAS_API_KEY, openrouter: !!env.OPENROUTER_API_KEY, claude: !!env.ANTHROPIC_API_KEY && env.USE_CLAUDE === '1', claudeModel: env.ANTHROPIC_API_KEY ? { standard: env.CLAUDE_MODEL || 'claude-sonnet-5-5', deep: env.CLAUDE_DEEP_MODEL || 'claude-opus-5-5' } : null };

  // Admin custom covers: a server-wide cover image for a paper (by its key), shown in feeds, reels and the header.
  // Public read (small map, cached by the client). Writes need the 'moderate' admin permission.
  if (p === '/covers' && M === 'GET') {
    try { const rs = await env.DB.prepare('SELECT key, src FROM covers LIMIT 4000').all(); const covers = {}; for (const r of rs.results) covers[r.key] = r.src; return { covers }; } catch { return { covers: {} }; }
  }
  if (p === '/cover' && M === 'POST') {
    needPerm(u, 'moderate');
    const b = await body(); const key = clip(String(b.key || '').trim(), 200);
    if (!key) fail(400, 'A paper key is required');
    const src = b.src ? clip(String(b.src).trim(), 700) : '';
    if (src && !src.startsWith(`${pubBase}/files/`) && !/^https:\/\//.test(src)) fail(400, 'Cover must be an uploaded file URL');
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS covers (key TEXT PRIMARY KEY, src TEXT, by TEXT, at TEXT)').run();
    if (!src) { await env.DB.prepare('DELETE FROM covers WHERE key = ?1').bind(key).run(); return { ok: true, removed: true }; }
    await env.DB.prepare('INSERT INTO covers (key, src, by, at) VALUES (?1,?2,?3,?4) ON CONFLICT(key) DO UPDATE SET src = ?2, by = ?3, at = ?4').bind(key, src, u.email, now()).run();
    return { ok: true, key, src };
  }

  // Europe PMC relay with a shared cache: Europe PMC can take 20-60 s per request, so a paper's full text is kept
  // for 7 days and feed searches for 15 minutes; after the first reader, everyone gets it from Cloudflare's cache.
  if (seg[0] === 'epmc' && M === 'GET') {
    const rest = '/' + seg.slice(1).map(encodeURIComponent).join('/');
    const ft = /^\/PMC\d+\/fullTextXML$/.test(rest);
    if (rest !== '/search' && !ft) fail(400, 'Not an allowed Europe PMC path');
    const upstream = `https://www.ebi.ac.uk/europepmc/webservices/rest${rest}${url.search}`;
    const type = ft ? 'application/xml' : 'application/json';
    const cache = caches.default, ckey = new Request(upstream);
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: hit.status, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=300', 'X-Evidara-Cache': 'hit' } });
    await rate(env, 'epmc:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.EPMC_PER_IP || 4000));
    // Keep fetching and caching even if the visitor's browser gives up and goes direct, so the next reader gets it instantly.
    // Europe PMC occasionally hiccups with a transient 5xx/429 and then answers the identical query ~1 s later, so retry
    // a few times with a short backoff before giving up. This heals the blip at the edge (and warms the cache for the next
    // reader) instead of letting a one-off 503 cascade into the client's slow direct-fallback path. A 4xx is final (a real
    // 'not found' won't change on retry); a true timeout is not retried — it has already waited the full window.
    const job = (async () => {
      let r, text, lastErr;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise(res => setTimeout(res, 300 * attempt)); // 0, 300 ms, 600 ms
        try {
          r = await fetch(upstream, { headers: { 'User-Agent': 'Evidara (https://inzy0.github.io/EviDara/)' }, signal: AbortSignal.timeout(ft ? 90000 : 45000) });
          text = await r.text();
          if (r.ok) { await cache.put(ckey, new Response(text, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${ft ? 604800 : 900}` } })); return { status: 200, text }; }
          if (r.status < 500 && r.status !== 429) return { status: r.status, text }; // final (e.g. 404) — do not retry
          lastErr = new Error('HTTP ' + r.status);
        } catch (e) { if (e?.name === 'TimeoutError') throw e; lastErr = e; } // network blip: retry; timeout: give up now
      }
      if (r) return { status: r.status, text: text || '' };
      throw lastErr || new Error('Europe PMC could not be reached');
    })();
    ctx?.waitUntil?.(job.catch(() => {}));
    let res;
    try { res = await job; } catch (e) { fail(504, e?.name === 'TimeoutError' ? 'Europe PMC did not answer in time' : 'Europe PMC could not be reached'); }
    // A missing full text is normal (many records have no open XML). Return a clean 404 rather than passing Europe PMC's
    // 5xx through, so it is a plain 'not available' and never shows as a server error to the reader.
    if (ft && (res.status < 200 || res.status >= 300)) return new Response('', { status: 404, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=300' } });
    return new Response(res.text, { status: res.status, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=300', 'X-Evidara-Cache': 'miss' } });
  }

  // OpenAlex relay: the site asks here, and the backend adds the owner's private key (Cloudflare secret
  // OPENALEX_KEY), so the key never appears in public code. Read-only, allow-listed paths, cached for an hour,
  // and capped per network per day so nobody can drain the key's budget.
  if (seg[0] === 'oa' && M === 'GET') {
    const rest = '/' + seg.slice(1).map(encodeURIComponent).join('/');
    if (!/^\/(works|institutions|authors|subfields|sources|topics|fields|domains|publishers|funders)(\/[^/?#]+)?$/.test(rest)) fail(400, 'Not an allowed OpenAlex path');
    const qs = new URLSearchParams(url.search); qs.delete('api_key'); qs.delete('mailto');
    const upstream = `https://api.openalex.org${rest}${[...qs].length ? '?' + qs.toString() : ''}`;
    const cache = caches.default, ckey = new Request(upstream);
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: hit.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', 'X-Evidara-Cache': 'hit' } });
    await rate(env, 'oa:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    // Deep pulls (cursor pages after the first, from the hub's 20,000 / 50,000 / "all" depths) share one site-wide
    // daily allowance, so a single huge pull can never spend the whole key budget and starve everyday searches.
    // When it is used up the relay answers 429 and the browser continues on its own keyless OpenAlex allowance.
    const cur = qs.get('cursor');
    if (cur && cur !== '*') await rate(env, 'oa:deep', Number(env.OA_DEEP_PER_DAY || 600));
    const keyed = env.OPENALEX_KEY ? upstream + (upstream.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(env.OPENALEX_KEY) : upstream;
    const r = await fetch(keyed, { headers: { 'User-Agent': 'Evidara (https://inzy0.github.io/EviDara/)' } });
    const text = await r.text();
    const res = new Response(text, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } });
    if (r.ok) await cache.put(ckey, res.clone());
    // Pass OpenAlex's remaining key budget through (for the owner's monitoring; not cached).
    const left = r.headers.get('X-RateLimit-Remaining-USD');
    return new Response(text, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', 'X-Evidara-Cache': 'miss', ...(left ? { 'X-OA-Remaining-USD': left } : {}) } });
  }

  // WHO Global Health Observatory (GHO) relay. The GHO data API (ghoapi.azureedge.net) serves real burden/mortality
  // indicators but sends no CORS header, so a browser cannot call it directly. We proxy allow-listed, read-only GET
  // paths and cache them hard (the catalogue changes rarely). WHO GHO data is used under WHO's non-commercial data
  // terms with attribution; Evidara is a free, non-commercial research/education site. IHME GBD is NOT proxied here:
  // it has no public API and its non-commercial agreement restricts derivative works, so GBD is deep-linked, not embedded.
  if (seg[0] === 'who' && M === 'GET') {
    const rest = '/' + seg.slice(1).map(s => encodeURIComponent(s)).join('/');
    // Allow: the indicator catalogue, dimensions, or a single indicator's data (code = caps/digits/underscore).
    if (!/^\/(Indicator|DIMENSION(\/[A-Za-z]+(\/DimensionValues)?)?|[A-Za-z][A-Za-z0-9_-]{2,60})$/.test(rest)) fail(400, 'Not an allowed WHO GHO path');
    const upstream = `https://ghoapi.azureedge.net/api${rest}${url.search}`;
    const cache = caches.default, ckey = new Request(upstream);
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: hit.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600', 'X-Evidara-Cache': 'hit' } });
    await rate(env, 'who:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.WHO_PER_IP || 3000));
    let r; try { r = await fetch(upstream, { headers: { 'User-Agent': 'Evidara (https://inzy0.github.io/EviDara/)' }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { fail(504, e?.name === 'TimeoutError' ? 'WHO GHO did not answer in time' : 'WHO GHO could not be reached'); }
    const text = await r.text();
    if (r.ok) await cache.put(ckey, new Response(text, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } }));
    return new Response(text, { status: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600', 'X-Evidara-Cache': 'miss' } });
  }

  // SportRxiv (sports-science preprints, CC BY). Kept as a local copy in D1 so search is instant:
  //  - current platform sportrxiv.org (2022+) via its OAI-PMH feed, refreshed incrementally;
  //  - the earlier OSF archive (2017-2021), harvested once.
  // Each request advances the copy by at most one upstream page, so nobody waits for a full harvest.
  // Site analytics: anonymous, aggregated counters only (no user ids, no IPs stored). A visitor is a daily hash
  // of network + browser + a server salt, so uniques can be counted without being able to identify anyone.
  if (p === '/t' && M === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    const day = now().slice(0, 10);
    if (await bump(env.DB, day, 't:' + ip, 4000) === null) return { ok: true };
    const b = await body(12000);
    const ua = req.headers.get('User-Agent') || '';
    const vh = (await sha256([day, ip, ua, env.STATS_SALT || 'evidara-stats'].join('|'))).slice(0, 24);
    const up = (kind, label) => env.DB.prepare('INSERT INTO stats_ev (day, kind, label, n) VALUES (?1, ?2, ?3, 1) ON CONFLICT(day, kind, label) DO UPDATE SET n = n + 1').bind(day, kind, clip(label, 80));
    const stmts = [];
    const fresh = await env.DB.prepare('INSERT OR IGNORE INTO stats_vis (day, vh) VALUES (?1, ?2) RETURNING vh').bind(day, vh).first();
    if (fresh) {
      stmts.push(up('device', /Mobi|Android|iPhone/i.test(ua) ? 'mobile' : /iPad|Tablet/i.test(ua) ? 'tablet' : 'desktop'));
      stmts.push(up('browser', /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other'));
      stmts.push(up('country', String(req.cf?.country || 'unknown')));
      let ref = 'direct'; try { if (b.ref) ref = new URL(String(b.ref)).hostname.replace(/^www\./, '') || 'direct'; } catch { /* keep */ }
      stmts.push(up('ref', ref));
    }
    const KINDS = new Set(['view', 'search', 'ai', 'listen', 'video', 'translate', 'open', 'dbfail', 'feature', 'error']);
    for (const e of (Array.isArray(b.e) ? b.e : []).slice(0, 25)) {
      if (!e || !KINDS.has(e.k)) continue;
      let l = String(e.l || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80) || '-';
      if (e.k === 'search' && (screenText(l) || /\d{6,}|@/.test(l))) l = '(hidden: looked personal)';
      stmts.push(up(e.k, l));
    }
    if (stmts.length) await env.DB.batch(stmts);
    return { ok: true };
  }

  // Translation into English on Cloudflare Workers AI (free allowance, no key): the free open-weight model as a strict translator. Cached, so a
  // paper translated once is free for everyone after. Per-network and global daily caps protect the allowance.
  const TR_NAMES = { es: 'Spanish', pt: 'Portuguese', fr: 'French', de: 'German', it: 'Italian', nl: 'Dutch', pl: 'Polish', tr: 'Turkish', ru: 'Russian', uk: 'Ukrainian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', ar: 'Arabic', fa: 'Persian', he: 'Hebrew', hi: 'Hindi', cs: 'Czech', sv: 'Swedish', da: 'Danish', no: 'Norwegian', fi: 'Finnish', hu: 'Hungarian', ro: 'Romanian', el: 'Greek', id: 'Indonesian', th: 'Thai', vi: 'Vietnamese', hr: 'Croatian', sr: 'Serbian', sk: 'Slovak', sl: 'Slovenian', bg: 'Bulgarian', lt: 'Lithuanian', ca: 'Catalan', ms: 'Malay' };
  if (p === '/translate' && M === 'POST') {
    if (!env.AI) fail(503, 'Translation is not switched on yet.');
    const b = await body(60000);
    const from = String(b.from || '').toLowerCase();
    if (!/^[a-z]{2}$/.test(from) || from === 'en') fail(400, 'Unknown source language');
    const texts = (Array.isArray(b.texts) ? b.texts : []).slice(0, 10).map(t => clip(String(t || ''), 8000));
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    const day = now().slice(0, 10);
    // Split long text at sentence ends so each piece stays well inside the model's window.
    const pieces = t => { const out = []; let cur = ''; for (const sn of t.split(/(?<=[.!?。])\s+/)) { if ((cur + ' ' + sn).length > 700 && cur) { out.push(cur); cur = sn; } else cur = cur ? cur + ' ' + sn : sn; } if (cur) out.push(cur); return out.flatMap(x => x.length > 1400 ? x.match(/[\s\S]{1,1200}/g) : [x]); };
    const out = [];
    for (const t of texts) {
      if (!t.trim()) { out.push(''); continue; }
      const key = await sha256('v2|' + from + '|' + t);
      const hit = await env.DB.prepare('SELECT out FROM tr_cache WHERE key = ?1').bind(key).first();
      if (hit) { out.push(hit.out); continue; }
      if (await bump(env.DB, day, 'tr:ip:' + ip, Number(env.TR_PER_IP || 600)) === null) fail(429, 'Daily translation limit reached for this network. It refreshes at 05:30 IST.');
      if (await bump(env.DB, day, 'tr:all', Number(env.TR_GLOBAL || 20000)) === null) fail(429, 'Evidara has used today\'s free translation allowance. It refreshes at 05:30 IST.');
      const parts = [];
      for (const pc of pieces(t)) {
        // The large open-weight model keeps medical terms right (M2M100 turned "esclerose múltipla" into "M. lithium sclerosis");
        // it is told to translate only. M2M100 is the fallback if the large model is unavailable.
        let en = '';
        try {
          const r = await runLlama(env, { messages: [
            { role: 'system', content: `You are a professional medical translator. Translate the user's text from ${TR_NAMES[from] || from} into English. Output ONLY the English translation: no notes, no quotes, no explanations. Keep every number, unit, statistic, abbreviation and reference marker exactly as written. Use standard English medical terminology. Do not add, remove or summarise anything.` },
            { role: 'user', content: pc }], max_tokens: Math.min(2000, Math.ceil(pc.length / 2) + 200), temperature: 0 });
          en = String(r?.response || '').trim().replace(/^(here is|here's) the (english )?translation:?\s*/i, '');
        } catch { /* fall back */ }
        if (!en) { const r = await env.AI.run('@cf/meta/m2m100-1.2b', { text: pc, source_lang: from, target_lang: 'en' }); en = String(r?.translated_text || '').trim(); }
        parts.push(en);
      }
      const en = parts.join(' ').trim();
      if (en) await env.DB.prepare('INSERT OR REPLACE INTO tr_cache (key, src, out, at) VALUES (?1, ?2, ?3, ?4)').bind(key, from, en, now()).run();
      out.push(en);
    }
    return { texts: out, from, model: AI_PUBLIC + ' translator' };
  }

  if (seg[0] === 'ext' && ['sportrxiv', 'medrxiv'].includes(seg[1]) && !seg[2] && M === 'GET') {
    const source = seg[1];
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    await (source === 'sportrxiv' ? syncSportRxiv(env) : syncMedrxiv(env)).catch(() => {});
    const q = clip(url.searchParams.get('q') || '', 120).toLowerCase().trim();
    const page = Math.max(1, Math.min(50, Number(url.searchParams.get('page')) || 1));
    const words = q.split(/\s+/).filter(w => w.length > 2).slice(0, 5);
    const where = words.map((_, i) => `instr(lower(title || ' ' || text), ?${i + 2}) > 0`).join(' AND ') || '1=1';
    const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM ext_items WHERE source = ?1 AND ${where}`).bind(source, ...words).first())?.n || 0;
    const rows = (await env.DB.prepare(`SELECT data FROM ext_items WHERE source = ?1 AND ${where} ORDER BY date DESC LIMIT 20 OFFSET ${(page - 1) * 20}`).bind(source, ...words).all()).results;
    const st = (await env.DB.prepare(`SELECT key, done, at FROM ext_sync WHERE key LIKE ?1`).bind(source + '-%').all()).results;
    return { total, page, items: rows.map(r => JSON.parse(r.data)), sync: st };
  }
  // Dryad research-data repository — proxied because Dryad sends no CORS header. Live fetch, normalised.
  // ?count=1 returns only { total } (cheap: per_page=1) for the "searchable right now / found in" strip.
  if (seg[0] === 'ext' && seg[1] === 'dryad' && !seg[2] && M === 'GET') {
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    const q = clip(url.searchParams.get('q') || '', 200).trim();
    const countOnly = url.searchParams.get('count') === '1';
    const page = Math.max(1, Math.min(50, Number(url.searchParams.get('page')) || 1));
    try {
      const r = await fetch(`https://datadryad.org/api/v2/search?q=${encodeURIComponent(q)}&page=${countOnly ? 1 : page}&per_page=${countOnly ? 1 : 50}`, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Evidara/1.0; +https://inzy0.github.io/EviDara/)' }, signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      const total = typeof j?.total === 'number' ? j.total : null;
      if (countOnly) return { total };
      const ds = j?._embedded?.['stash:datasets'] || [];
      const items = ds.map(d => { const doi = String(d.identifier || '').replace(/^doi:/i, '');
        return { id: d.identifier || doi, title: d.title || 'Dataset', authors: (d.authors || []).map(a => [a.firstName, a.lastName].filter(Boolean).join(' ')).filter(Boolean), year: String(d.publicationDate || '').slice(0, 4),
          journal: 'Dryad', abstract: String(d.abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), doi: doi || null, url: doi ? `https://doi.org/${doi}` : (d.sharingLink || '') }; });
      return { total, items };
    } catch (e) { return { items: [], total: null, error: String(e?.message || e).slice(0, 80) }; }
  }
  // J-STAGE (Japan Science and Technology Agency) article search — keyless WebAPI, free with attribution, but no
  // CORS header → proxied. Atom XML parsed with regex (Workers has no DOMParser). ?count=1 returns only { total }.
  if (seg[0] === 'ext' && seg[1] === 'jstage' && !seg[2] && M === 'GET') {
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    const q = clip(url.searchParams.get('q') || '', 200).trim();
    const countOnly = url.searchParams.get('count') === '1';
    const page = Math.max(1, Math.min(50, Number(url.searchParams.get('page')) || 1));
    const per = 20, start = (page - 1) * per + 1;
    try {
      const r = await fetch(`https://api.jstage.jst.go.jp/searchapi/do?service=3&text=${encodeURIComponent(q)}&start=${countOnly ? 1 : start}&count=${countOnly ? 1 : per}`, { headers: { Accept: 'application/atom+xml', 'User-Agent': 'Mozilla/5.0 (compatible; Evidara/1.0; +https://inzy0.github.io/EviDara/)' }, signal: AbortSignal.timeout(15000) });
      const xml = await r.text().catch(() => '');
      const total = Number((xml.match(/<opensearch:totalResults>\s*(\d+)/i) || [])[1] || NaN);
      const totalN = Number.isFinite(total) ? total : null;
      if (countOnly) return { total: totalN };
      // J-STAGE wraps text in <![CDATA[…]]> and nests language variants (<en>/<ja>): pull the CDATA (or plain text).
      const cdata = s => { const m = String(s || '').match(/<!\[CDATA\[([\s\S]*?)\]\]>/); return (m ? m[1] : String(s || '').replace(/<[^>]+>/g, ' ')).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); };
      const tag = (block, name) => { const m = String(block || '').match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)</' + name + '>', 'i')); return m ? m[1] : ''; };
      const entries = xml.split(/<entry[>\s]/i).slice(1).slice(0, per);
      const items = entries.map(e => {
        const title = cdata(tag(tag(e, 'article_title'), 'en')) || cdata(tag(e, 'title')) || cdata(tag(tag(e, 'article_title'), 'ja'));
        const doi = (e.match(/<prism:doi>([\s\S]*?)<\/prism:doi>/i) || [])[1]?.trim() || null;
        const link1 = (cdata(tag(tag(e, 'article_link'), 'en')) || (e.match(/<link[^>]*href=["']([^"']+)/i) || [])[1] || '').trim();
        const link = /^https?:\/\//i.test(link1) ? link1 : (doi ? `https://doi.org/${doi}` : '');
        const year = (tag(e, 'pubyear').replace(/<[^>]+>/g, '').trim() || '').slice(0, 4);
        const authEn = tag(tag(e, 'author'), 'en');
        const authors = [...authEn.matchAll(/<name>([\s\S]*?)<\/name>/gi)].map(m => cdata(m[1])).filter(Boolean).slice(0, 12);
        const journal = cdata(tag(tag(e, 'material_title'), 'en')) || cdata(tag(tag(e, 'material_title'), 'ja')) || 'J-STAGE';
        return { id: doi || link, title: title || 'Untitled', authors, year, journal, abstract: '', doi, url: link };
      }).filter(x => x.title && x.title !== 'Untitled' && x.url);
      return { total: totalN, items };
    } catch (e) { return { items: [], total: null, error: String(e?.message || e).slice(0, 80) }; }
  }
  // Semantic Scholar — proxied with the owner's S2_API_KEY (free, higher rate limit). Dormant (empty) until the key is set.
  if (seg[0] === 'ext' && seg[1] === 's2' && !seg[2] && M === 'GET') {
    if (!env.S2_API_KEY) return { items: [], disabled: true };
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    const q = clip(url.searchParams.get('q') || '', 200).trim();
    const size = Math.max(1, Math.min(100, Number(url.searchParams.get('size')) || 50));
    const offset = Math.max(0, Math.min(990, Number(url.searchParams.get('offset')) || 0));
    try {
      const r = await fetch(`https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(q)}&offset=${offset}&limit=${size}&fields=title,abstract,year,authors,venue,externalIds,openAccessPdf`, { headers: { 'x-api-key': env.S2_API_KEY }, signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      const items = (j.data || []).map(x => { const ext = x.externalIds || {}; const pmc = ext.PubMedCentral ? ('PMC' + String(ext.PubMedCentral).replace(/^PMC/i, '')) : null;
        return { id: ext.DOI || x.paperId, title: x.title || 'Untitled', authors: (x.authors || []).map(a => a.name).filter(Boolean), year: String(x.year || ''), journal: x.venue || '', abstract: x.abstract || '', doi: ext.DOI || null, pmcid: pmc, pmid: ext.PubMed || null, url: x.openAccessPdf?.url || (ext.DOI ? `https://doi.org/${ext.DOI}` : '') }; });
      return { items };
    } catch (e) { return { items: [], error: String(e?.message || e).slice(0, 80) }; }
  }

  // CORE (core.ac.uk) — largest open-access aggregator (290M+). Proxied with the owner's free CORE_API_KEY
  // (api.core.ac.uk needs a Bearer key + sends no CORS). DORMANT: returns { disabled:true } until the key is set
  // with `wrangler secret put CORE_API_KEY`. ?count=1 -> { total } from totalHits. Needs a query (idle -> null).
  if (seg[0] === 'ext' && seg[1] === 'core' && !seg[2] && M === 'GET') {
    if (!env.CORE_API_KEY) return { items: [], disabled: true };
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    const q = clip(url.searchParams.get('q') || '', 200).trim();
    const countOnly = url.searchParams.get('count') === '1';
    const size = Math.max(1, Math.min(100, Number(url.searchParams.get('size')) || 50));
    const offset = Math.max(0, Math.min(9900, Number(url.searchParams.get('offset')) || 0));
    if (!q) return { total: null, items: [] };
    try {
      const r = await fetch(`https://api.core.ac.uk/v3/search/works?q=${encodeURIComponent(q)}&limit=${countOnly ? 1 : size}&offset=${offset}`, { headers: { Authorization: `Bearer ${env.CORE_API_KEY}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (r.status === 429) return { items: [], total: null, error: 'rate limited' };
      const j = await r.json().catch(() => ({}));
      const total = typeof j?.totalHits === 'number' ? j.totalHits : null;
      if (countOnly) return { total };
      const items = (j?.results || []).map(w => {
        const doi = String(w.doi || '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:/i, '') || null;
        const dl = w.downloadUrl || (Array.isArray(w.links) ? (w.links.find(l => /download|reader/i.test(l.type || '')) || {}).url : '') || '';
        return { id: doi || String(w.id || ''), title: w.title || 'Untitled', authors: (w.authors || []).map(a => a.name || '').filter(Boolean).slice(0, 12), year: String(w.yearPublished || ''), journal: w.publisher || 'CORE', abstract: String(w.abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200), doi, url: dl || (doi ? `https://doi.org/${doi}` : '') };
      }).filter(x => x.title && x.title !== 'Untitled' && x.url);
      return { total, items };
    } catch (e) { return { items: [], total: null, error: String(e?.message || e).slice(0, 80) }; }
  }

  // arXiv e-prints (q-bio, stat, physics.med-ph, cs — incl. rehab robotics & methods). Atom XML, no CORS
  // header → proxied. ?count=1 returns only { total } from <opensearch:totalResults>. Needs a query (no q → null).
  if (seg[0] === 'ext' && seg[1] === 'arxiv' && !seg[2] && M === 'GET') {
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    const q = clip(url.searchParams.get('q') || '', 200).trim();
    const countOnly = url.searchParams.get('count') === '1';
    const page = Math.max(1, Math.min(50, Number(url.searchParams.get('page')) || 1));
    const per = 20, start = (page - 1) * per;
    if (!q) return { total: null, items: [] };
    try {
      const r = await fetch(`https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=${countOnly ? 0 : start}&max_results=${countOnly ? 1 : per}&sortBy=submittedDate&sortOrder=descending`, { headers: { Accept: 'application/atom+xml', 'User-Agent': 'Mozilla/5.0 (compatible; Evidara/1.0; +https://inzy0.github.io/EviDara/)' }, signal: AbortSignal.timeout(15000) });
      const xml = await r.text().catch(() => '');
      const total = Number((xml.match(/<opensearch:totalResults[^>]*>\s*(\d+)/i) || [])[1] || NaN);
      const totalN = Number.isFinite(total) ? total : null;
      if (countOnly) return { total: totalN };
      const dec = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
      const tag = (block, name) => { const m = String(block || '').match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)</' + name + '>', 'i')); return m ? m[1] : ''; };
      const entries = xml.split(/<entry[>\s]/i).slice(1).slice(0, per);
      const items = entries.map(e => {
        const title = dec(tag(e, 'title'));
        const idUrl = dec(tag(e, 'id'));
        const doi = dec(tag(e, 'arxiv:doi')) || null;
        const year = (tag(e, 'published').match(/\d{4}/) || [])[0] || '';
        const authors = [...e.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)].map(m => dec(m[1])).filter(Boolean).slice(0, 12);
        const abstract = dec(tag(e, 'summary'));
        return { id: doi || idUrl, title: title || 'Untitled', authors, year, journal: 'arXiv', abstract, doi, url: idUrl || (doi ? `https://doi.org/${doi}` : '') };
      }).filter(x => x.title && x.title !== 'Untitled' && x.url);
      return { total: totalN, items };
    } catch (e) { return { items: [], total: null, error: String(e?.message || e).slice(0, 80) }; }
  }
  // NIH RePORTER — US federally funded biomedical research projects. POST JSON, no CORS header → proxied.
  // ?count=1 returns only { total } from meta.total. Needs a query (no q → null). Link-out to reporter.nih.gov.
  if (seg[0] === 'ext' && seg[1] === 'reporter' && !seg[2] && M === 'GET') {
    await rate(env, 'ext:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.OA_PER_IP || 3000));
    const q = clip(url.searchParams.get('q') || '', 200).trim();
    const countOnly = url.searchParams.get('count') === '1';
    const page = Math.max(1, Math.min(50, Number(url.searchParams.get('page')) || 1));
    const per = 25, offset = (page - 1) * per;
    if (!q) return { total: null, items: [] };
    const body = { criteria: { advanced_text_search: { search_text: q, operator: 'and', search_field: 'projecttitle,terms,abstracttext' } }, offset: countOnly ? 0 : offset, limit: countOnly ? 1 : per };
    try {
      const r = await fetch('https://api.reporter.nih.gov/v2/projects/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Evidara/1.0; +https://inzy0.github.io/EviDara/)' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      const total = typeof j?.meta?.total === 'number' ? j.meta.total : null;
      if (countOnly) return { total };
      const items = (j.results || []).map(p => ({ id: String(p.appl_id || p.core_project_num || ''), title: p.project_title || 'Project', authors: (p.principal_investigators || []).map(x => x.full_name).filter(Boolean).slice(0, 8), year: String(p.fiscal_year || ''), journal: (p.organization && p.organization.org_name) || 'NIH RePORTER', abstract: String(p.abstract_text || '').replace(/\s+/g, ' ').trim().slice(0, 600), doi: null, url: p.appl_id ? `https://reporter.nih.gov/project-details/${p.appl_id}` : 'https://reporter.nih.gov/' }));
      return { total, items };
    } catch (e) { return { items: [], total: null, error: String(e?.message || e).slice(0, 80) }; }
  }

  // (Harvard Dataverse proxy was removed: its WAF 301->/status->403 blocks Cloudflare's egress too, so a proxy
  // cannot fetch it. Its datasets, DOI prefix 10.7910/DVN, remain searchable via DataCite.)

  // ---- Keyed media sources (server-side keys; docs/MEDIA_PIPELINE_PLAN.md P2) -----------------------
  // The browser never sees the keys. Each returns { items: [...] } of PARTIALS shaped for the frontend's
  // normalizeRecord() (js/media.js) — the single place that decides embed/stream/re-host — or, until its
  // key(s) are set, { items: [], disabled: true } (the hub then just shows the keyless sources). Read-only,
  // rate-limited per network, and edge-cached hard so an identical query collapses to one upstream call.

  // YouTube Data API v3 — search.list (ids) then videos.list (duration / licence / embeddable). Embed-and-link
  // ONLY: we return the official youtube-nocookie player URL and never a downloadable file; CC-marked videos
  // are tagged youtube_cc / cc-by, everything else youtube / youtube-std. safeSearch=strict; optional CC-only
  // (cc=1) and channel restriction (channel=<id>) for curation. Needs env.YOUTUBE_API_KEY (the owner's key).
  if (seg[0] === 'media' && seg[1] === 'youtube' && !seg[2] && M === 'GET') {
    if (!env.YOUTUBE_API_KEY) return { items: [], disabled: true };
    const channel = /^[\w-]{10,40}$/.test(url.searchParams.get('channel') || '') ? url.searchParams.get('channel') : '';
    const q = clip(url.searchParams.get('q') || '', 120).trim();
    // need either a search term or a channel to list (channel-only = that channel's recent uploads)
    if (q.length < 2 && !channel) return { items: [] };
    const topics = clip(url.searchParams.get('topics') || '', 120).split(',').map(s => s.trim()).filter(Boolean).slice(0, 7);
    const max = Math.max(1, Math.min(25, Number(url.searchParams.get('max')) || 18));
    const order = ['relevance', 'date', 'viewCount', 'rating'].includes(url.searchParams.get('order')) ? url.searchParams.get('order') : 'relevance';
    const ccOnly = url.searchParams.get('cc') === '1';
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/youtube?' + new URLSearchParams({ q, t: topics.join(','), max: String(max), order, cc: ccOnly ? '1' : '0', ch: channel }));
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800', 'X-Evidara-Cache': 'hit' } });
    try {
      const sp = new URLSearchParams({ key: env.YOUTUBE_API_KEY, part: 'snippet', type: 'video', maxResults: String(max), order, safeSearch: 'strict', videoEmbeddable: 'true', relevanceLanguage: 'en' });
      if (q) sp.set('q', q);
      if (ccOnly) sp.set('videoLicense', 'creativeCommon');
      if (channel) sp.set('channelId', channel);
      const sr = await fetch('https://www.googleapis.com/youtube/v3/search?' + sp, { signal: AbortSignal.timeout(15000) });
      const sj = await sr.json().catch(() => ({}));
      if (!sr.ok) return { items: [], error: clip(sj?.error?.message || ('YouTube ' + sr.status), 140) };
      const ids = (sj.items || []).map(it => it.id && it.id.videoId).filter(Boolean);
      if (!ids.length) { const out = { items: [] }; ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=900' } }))); return out; }
      const vr = await fetch('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({ key: env.YOUTUBE_API_KEY, part: 'snippet,contentDetails,status', id: ids.join(',') }), { signal: AbortSignal.timeout(15000) });
      const vj = await vr.json().catch(() => ({}));
      const items = (vj.items || []).filter(v => v.status && v.status.embeddable !== false).map(v => {
        const sn = v.snippet || {}, cd = v.contentDetails || {}, th = sn.thumbnails || {}, cc = v.status.license === 'creativeCommon';
        return { source: cc ? 'youtube_cc' : 'youtube', kind: 'video', title: sn.title || 'Untitled',
          creator: sn.channelTitle || '', published: sn.publishedAt || '', duration: iso8601dur(cd.duration),
          thumb: (th.medium || th.high || th.default || {}).url || '',
          url: 'https://www.youtube.com/watch?v=' + v.id, embed: 'https://www.youtube-nocookie.com/embed/' + v.id,
          topics, license: { code: cc ? 'cc-by' : 'youtube-std', verified: cc }, attribution: sn.channelTitle || 'YouTube', provenance: 'YouTube Data API v3' };
      });
      const out = { items };
      ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800' } })));
      return out;
    } catch (e) { return { items: [], error: String(e && e.name === 'TimeoutError' ? 'YouTube did not answer in time' : (e?.message || e)).slice(0, 120) }; }
  }

  // Shared curated channel list for the Podcasts page. GET is public (every visitor sees the admin's curation —
  // domains, order and badges); PUT/POST is admin-only. Stored as one JSON row in app_settings. Validated to the
  // same keyless embed model as the rest of /media: Spotify ids, YouTube UC… ids, the Evidara tile — nothing else.
  if (seg[0] === 'media' && seg[1] === 'channels' && !seg[2]) {
    const ensure = () => env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (k TEXT PRIMARY KEY, data TEXT, updated_at TEXT)').run();
    if (M === 'GET') {
      try {
        await ensure(); const r = await env.DB.prepare("SELECT data, updated_at FROM app_settings WHERE k = 'channels'").first();
        const d = r ? JSON.parse(r.data) : null;
        // Back-compat: old rows stored a bare channels array; new rows store { channels, categories }.
        const channels = Array.isArray(d) ? d : (d && Array.isArray(d.channels) ? d.channels : null);
        const categories = d && !Array.isArray(d) && Array.isArray(d.categories) ? d.categories : null;
        return { channels, categories, updatedAt: r?.updated_at || null };
      }
      catch (e) { return { channels: null, categories: null, error: String(e?.message || e).slice(0, 120) }; }
    }
    if (M === 'PUT' || M === 'POST') {
      need(u, 'admin');
      const b = await body(5e5);
      const BDG = ['recommended', 'essentials', 'unique', 'new'];
      // Divisions are admin-defined: validate ids as slugs, cap the count, and guarantee the 'general' fallback.
      const seen = new Set();
      const categories = (Array.isArray(b.categories) ? b.categories : []).map(c => {
        const id = String(c?.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
        if (!id || !/^[a-z0-9]/.test(id) || seen.has(id)) return null; seen.add(id);
        return { id, name: clip(c?.name, 40) || id };
      }).filter(Boolean).slice(0, 20);
      if (!categories.some(c => c.id === 'general')) categories.push({ id: 'general', name: 'More channels' });
      const catIds = new Set(categories.map(c => c.id));
      const clean = (Array.isArray(b.channels) ? b.channels : []).slice(0, 300).map(c => {
        const type = ['spotify', 'youtube', 'evidara', 'podcast'].includes(c?.type) ? c.type : null; if (!type) return null;
        let id = String(c.id || '').trim();
        const feed = String(c.feed || '').trim();
        const feedOk = /^https:\/\/\S{5,590}$/.test(feed);
        if (type === 'spotify') { if (!/^[A-Za-z0-9]{1,40}$/.test(id)) return null; }
        else if (type === 'youtube') { if (!/^UC[\w-]{20,24}$/.test(id)) return null; }
        else if (type === 'podcast') { if (!feedOk) return null; id = (id || feed).slice(0, 160); }  // a generic podcast IS its RSS feed (Apple/RSS/any app)
        else { id = (id || 'daily').slice(0, 40); }
        const o = { type, id, title: clip(c.title, 160) || '', cat: catIds.has(c.cat) ? c.cat : 'general', badges: Array.isArray(c.badges) ? [...new Set(c.badges.filter(x => BDG.includes(x)))].slice(0, 4) : [] };
        if (type === 'spotify') {
          o.kind = ['show', 'episode', 'playlist'].includes(c.kind) ? c.kind : 'show';
          // Optional admin-pinned podcast RSS feed, so the in-site episode list uses the exact feed (corrects a wrong auto-match).
          if (feedOk) o.feed = feed.slice(0, 600);
        }
        if (type === 'podcast') {
          o.feed = feed.slice(0, 600);
          const img = String(c.image || '').trim(); if (/^https:\/\//.test(img)) o.image = img.slice(0, 600);
          o.source = clip(c.source, 20) || 'rss';
        }
        return o;
      }).filter(Boolean);
      await ensure();
      const payload = JSON.stringify({ channels: clean, categories });
      await env.DB.prepare("INSERT INTO app_settings (k, data, updated_at) VALUES ('channels', ?1, ?2) ON CONFLICT(k) DO UPDATE SET data = ?1, updated_at = ?2").bind(payload, now()).run();
      return { ok: true, count: clean.length, categories: categories.length, updatedAt: now() };
    }
  }

  // YouTube channel RSS — KEYLESS. The public feed (youtube.com/feeds/videos.xml?channel_id=UC…) lists a
  // channel's latest ~15 uploads with video ids, titles and thumbnails — no API key, no quota. We return the
  // same embed-and-link partials as /media/youtube (official youtube-nocookie player, nothing downloaded or
  // re-hosted), so the curated educational channels show individual, noteable videos in-site even before any
  // YouTube Data API key is set. Rate-limited per network and edge-cached 30 min.
  if (seg[0] === 'media' && seg[1] === 'ytfeed' && !seg[2] && M === 'GET') {
    const channel = url.searchParams.get('channel') || '';
    if (!/^UC[\w-]{20,24}$/.test(channel)) return { items: [], error: 'A channel id (UC…) is required' };
    const topics = clip(url.searchParams.get('topics') || '', 120).split(',').map(s => s.trim()).filter(Boolean).slice(0, 7);
    const max = Math.max(1, Math.min(15, Number(url.searchParams.get('max')) || 15));
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/ytfeed?' + new URLSearchParams({ ch: channel, t: topics.join(','), max: String(max) }));
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800', 'X-Evidara-Cache': 'hit' } });
    try {
      const r = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + channel, { headers: { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/atom+xml,text/xml' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { items: [], error: 'YouTube feed ' + r.status };
      const xml = await r.text();
      const author = (xml.match(/<author>\s*<name>([^<]*)<\/name>/i) || [, ''])[1];
      const un = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
      const items = [];
      for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const e = m[1];
        const id = (e.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/) || [])[1]; if (!id) continue;
        const title = un((e.match(/<title>([\s\S]*?)<\/title>/) || [, ''])[1]).trim();
        const published = (e.match(/<published>([^<]*)<\/published>/) || [, ''])[1];
        const thumb = (e.match(/<media:thumbnail[^>]*url="([^"]+)"/) || [])[1] || ('https://i.ytimg.com/vi/' + id + '/mqdefault.jpg');
        items.push({ source: 'youtube', kind: 'video', title: title || 'Untitled', creator: un(author), published,
          duration: 0, thumb, url: 'https://www.youtube.com/watch?v=' + id, embed: 'https://www.youtube-nocookie.com/embed/' + id,
          topics, license: { code: 'youtube-std', verified: false }, attribution: un(author) || 'YouTube', provenance: 'YouTube channel feed (keyless)' });
        if (items.length >= max) break;
      }
      const out = { items };
      ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800' } })));
      return out;
    } catch (e) { return { items: [], error: String(e && e.name === 'TimeoutError' ? 'YouTube feed did not answer in time' : (e?.message || e)).slice(0, 120) }; }
  }

  // Resolve a YouTube channel/@handle/custom/video URL to a channel id (UC…) + title. KEYLESS: reads the public
  // page server-side and extracts the canonical channelId, so the owner can paste any YouTube link in the channel
  // manager and we turn it into a feed. Rate-limited per network and edge-cached a day.
  if (seg[0] === 'media' && seg[1] === 'ytresolve' && !seg[2] && M === 'GET') {
    const raw = clip(url.searchParams.get('url') || '', 400).trim();
    if (!raw) return { error: 'A YouTube URL or @handle is required' };
    const inline = (raw.match(/^(UC[\w-]{20,24})$/) || [])[1] || (raw.match(/\/channel\/(UC[\w-]{20,24})/) || [])[1];
    if (inline) return { channelId: inline, title: '' };
    let page = raw;
    if (/^@[\w.\-]+$/.test(raw)) page = 'https://www.youtube.com/' + raw;
    else if (!/^https?:\/\//.test(raw)) page = 'https://www.youtube.com/' + raw.replace(/^\/+/, '');
    if (!/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(page)) return { error: 'Not a YouTube link' };
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/ytresolve?v=2&u=' + encodeURIComponent(page));
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Evidara-Cache': 'hit' } });
    try {
      const r = await fetch(page, { headers: { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { error: 'YouTube page ' + r.status };
      const html = await r.text();
      // Order matters: the page embeds other channels' ids (recommended videos, grid items) too. The page's OWN
      // channel is the canonical link / og:url / channel metadata; take those first, the loose matches only last.
      const cid = (html.match(/rel="canonical"\s+href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{20,24})"/) || [])[1]
        || (html.match(/<meta property="og:url" content="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{20,24})"/) || [])[1]
        || (html.match(/"externalId":"(UC[\w-]{20,24})"/) || [])[1]
        || (html.match(/"externalChannelId":"(UC[\w-]{20,24})"/) || [])[1]
        || (html.match(/\/channel\/(UC[\w-]{20,24})/) || [])[1]
        || (html.match(/"channelId":"(UC[\w-]{20,24})"/) || [])[1];
      if (!cid) return { error: 'Could not find a channel on that page' };
      const un = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\\u0026/g, '&');
      const title = (html.match(/<meta property="og:title" content="([^"]+)"/) || [])[1] || (html.match(/"title":"([^"]+)"/) || [, ''])[1] || '';
      const out = { channelId: cid, title: un(title).slice(0, 120) };
      ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })));
      return out;
    } catch (e) { return { error: String(e && e.name === 'TimeoutError' ? 'YouTube did not answer in time' : (e?.message || e)).slice(0, 120) }; }
  }

  // Podcast Index — search/byterm (shows). Auth: X-Auth-Key + X-Auth-Date (unix seconds) + Authorization =
  // SHA-1 hex of key+secret+date. Show-level records that link to the publisher; no audio re-hosted (the feed
  // itself streams at its source). Needs env.PODCASTINDEX_KEY + env.PODCASTINDEX_SECRET (the owner's).
  if (seg[0] === 'media' && seg[1] === 'podcasts' && !seg[2] && M === 'GET') {
    if (!env.PODCASTINDEX_KEY || !env.PODCASTINDEX_SECRET) return { items: [], disabled: true };
    const q = clip(url.searchParams.get('q') || '', 120).trim();
    if (q.length < 2) return { items: [] };
    const topics = clip(url.searchParams.get('topics') || '', 120).split(',').map(s => s.trim()).filter(Boolean).slice(0, 7);
    const max = Math.max(1, Math.min(20, Number(url.searchParams.get('max')) || 12));
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/podcasts?' + new URLSearchParams({ q, t: topics.join(','), max: String(max) }));
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800', 'X-Evidara-Cache': 'hit' } });
    try {
      const date = String(Math.floor(Date.now() / 1000));
      const auth = await sha1hex(env.PODCASTINDEX_KEY + env.PODCASTINDEX_SECRET + date);
      const headers = { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', 'X-Auth-Key': env.PODCASTINDEX_KEY, 'X-Auth-Date': date, Authorization: auth };
      const sr = await fetch('https://api.podcastindex.org/api/1.0/search/byterm?' + new URLSearchParams({ q, max: String(max), clean: '1', fulltext: '1' }), { headers, signal: AbortSignal.timeout(15000) });
      const sj = await sr.json().catch(() => ({}));
      if (!sr.ok) return { items: [], error: clip(sj?.description || ('Podcast Index ' + sr.status), 140) };
      const items = (sj.feeds || []).map(f => ({
        source: 'podcast', kind: 'audio', title: f.title || 'Podcast',
        creator: f.author || f.ownerName || '', published: f.newestItemPubdate ? new Date(f.newestItemPubdate * 1000).toISOString() : '',
        duration: 0, thumb: f.artwork || f.image || '', url: f.link || f.url || '', topics,
        license: { code: 'podcast-feed', verified: false }, attribution: f.author || f.ownerName || f.title || 'Publisher', provenance: 'Podcast Index',
      })).filter(x => x.url);
      const out = { items };
      ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800' } })));
      return out;
    } catch (e) { return { items: [], error: String(e && e.name === 'TimeoutError' ? 'Podcast Index did not answer in time' : (e?.message || e)).slice(0, 120) }; }
  }

  // In-site podcast episode list. KEYLESS: resolve a show to its public RSS feed via the free iTunes Search API
  // (no key), then fetch + parse the feed server-side and return a clean episode list (title, date, duration, and
  // the episode's own audio enclosure URL). The browser plays that enclosure directly in Evidara's audio mini-player
  // — full-length episodes, no login, no ads injected by us. ?feed=<rss url> pins an exact feed (admin correction);
  // otherwise ?q=<show name> is matched to the closest podcast. Rate-limited per network, edge-cached an hour.
  if (seg[0] === 'media' && seg[1] === 'podrss' && !seg[2] && M === 'GET') {
    const q = clip(url.searchParams.get('q') || '', 160).trim();
    let feed = clip(url.searchParams.get('feed') || '', 600).trim();
    if (feed && !/^https:\/\//i.test(feed)) feed = '';
    const max = Math.max(1, Math.min(300, Number(url.searchParams.get('max')) || 40));
    if (!feed && !q) return { error: 'A show name (q) or feed URL is required', episodes: [] };
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/podrss?v=1&' + new URLSearchParams({ q, feed, max: String(max) }));
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800', 'X-Evidara-Cache': 'hit' } });
    const ua = { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/rss+xml,application/xml,text/xml' };
    const un = s => String(s || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
    const attr = (tag, name) => {
      const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i')) || tag.match(new RegExp('\\b' + name + "\\s*=\\s*'([^']*)'", 'i'));
      return m ? un(m[1]) : '';
    };
    const durSecs = s => {
      s = String(s || '').trim(); if (!s) return 0;
      if (/^\d+$/.test(s)) return +s;
      const parts = s.split(':').map(n => parseInt(n, 10) || 0);
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return 0;
    };
    try {
      let show = { title: q, image: '', feedUrl: feed, itunesId: 0, creator: '' };
      // Resolve the feed URL via iTunes Search (keyless) when not pinned.
      if (!feed) {
        // NOTE: Apple rate-limits (429) the shared Cloudflare egress IP, so this server-side resolve is a fallback
        // only — the browser normally resolves the feed itself (iTunes sends CORS *) from its own un-throttled IP
        // and passes ?feed= here. Kept so a direct ?q= call still works when Apple isn't throttling.
        const sr = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ media: 'podcast', entity: 'podcast', limit: '12', country: 'US', term: q }), { headers: ua, signal: AbortSignal.timeout(15000) });
        const stxt = await sr.text();
        const sj = (() => { try { return JSON.parse(stxt); } catch { return {}; } })();
        // Pick the result whose title best matches the requested show name, not merely the first (which could be an
        // unrelated podcast) — keeps server-resolved episodes tied to the show that was actually asked for.
        const normT = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
          .replace(/\b(the|a|an|with|and|podcast|podcasts|show|radio|network|networks|official|series|episodes?)\b/g, ' ').replace(/\s+/g, ' ').trim();
        const scoreT = (term, title) => { const a = normT(term), b = normT(title); if (!a || !b) return 0; if (a === b) return 1;
          const ta = a.split(' ').filter(Boolean), tb = new Set(b.split(' ').filter(Boolean)); let i = 0; ta.forEach(t => { if (tb.has(t)) i++; });
          let s = i / (new Set([...ta, ...tb]).size || 1) * 0.7; if (b.startsWith(a) || a.startsWith(b)) s = Math.max(s, 0.88); else if (b.includes(a) || a.includes(b)) s = Math.max(s, 0.8); return s; };
        const cands = (sj.results || []).filter(x => x.feedUrl).sort((x, y) => scoreT(q, y.collectionName) - scoreT(q, x.collectionName));
        const hit0 = cands[0];
        if (!hit0 || !hit0.feedUrl) return { error: sr.status === 429 ? 'Apple is rate-limiting feed lookups right now — try again shortly' : ('No matching podcast feed found for “' + q + '”'), episodes: [], rateLimited: sr.status === 429 };
        feed = hit0.feedUrl;
        show = { title: hit0.collectionName || q, image: hit0.artworkUrl600 || hit0.artworkUrl100 || '', feedUrl: feed, itunesId: hit0.collectionId || 0, creator: hit0.artistName || '' };
      }
      const r = await fetch(feed, { headers: ua, signal: AbortSignal.timeout(20000) });
      if (!r.ok) return { error: 'Feed returned ' + r.status, episodes: [], show };
      const xml = await r.text();
      // Channel-level fallbacks (used when iTunes didn't supply them, i.e. a pinned feed).
      const chan = (xml.match(/<channel\b[^>]*>([\s\S]*?)(?:<item\b|<\/channel>)/i) || [, ''])[1];
      if (!show.title) show.title = un((chan.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]).trim();
      if (!show.image) show.image = attr((chan.match(/<itunes:image\b[^>]*>/i) || [''])[0], 'href') || un((chan.match(/<image>[\s\S]*?<url>([^<]+)<\/url>/i) || [, ''])[1]).trim();
      if (!show.creator) show.creator = un((chan.match(/<itunes:author>([\s\S]*?)<\/itunes:author>/i) || [, ''])[1]).trim();
      const episodes = [];
      for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
        const e = m[1];
        const encTag = (e.match(/<enclosure\b[^>]*>/i) || [''])[0];
        const audio = attr(encTag, 'url');
        if (!audio || !/^https?:\/\//i.test(audio)) continue; // episodes with no playable audio are skipped
        const type = attr(encTag, 'type') || 'audio/mpeg';
        if (!/audio|mpeg|mp3|m4a|aac|ogg|opus|wav/i.test(type) && !/\.(mp3|m4a|aac|ogg|opus|wav)(\?|$)/i.test(audio)) continue;
        const title = un((e.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]).trim();
        const pub = un((e.match(/<pubDate>([^<]+)<\/pubDate>/i) || [, ''])[1]).trim();
        const dur = durSecs(un((e.match(/<itunes:duration>([^<]+)<\/itunes:duration>/i) || [, ''])[1]));
        const img = attr((e.match(/<itunes:image\b[^>]*>/i) || [''])[0], 'href');
        const link0 = un((e.match(/<link>([^<]+)<\/link>/i) || [, ''])[1]).trim(), link = /^https?:\/\//i.test(link0) ? link0 : ''; // feeds are third-party: only http(s) pages
        let desc = un((e.match(/<(?:itunes:summary|description)>([\s\S]*?)<\/(?:itunes:summary|description)>/i) || [, ''])[1]);
        desc = desc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        episodes.push({ title: title || 'Untitled episode', date: pub, duration: dur, audio: audio.replace(/^http:/, 'https:'), type, image: img, link, desc: clip(desc, 600) });
        if (episodes.length >= max) break;
      }
      const out = { show, episodes, count: episodes.length, provenance: 'iTunes Search (keyless) + podcast RSS' };
      ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } })));
      return out;
    } catch (e) { return { error: String(e && e.name === 'TimeoutError' ? 'The podcast feed did not answer in time' : (e?.message || e)).slice(0, 140), episodes: [] }; }
  }

  // Resolve any podcast link to its public RSS feed. KEYLESS. Covers "Apple Podcasts and all the others": an Apple/
  // iTunes link (→ id → iTunes lookup), or any other podcast-app / show page (Pocket Casts, Overcast, Castbox, Amazon
  // Music, Google Podcasts, a show's own site) whose HTML we scrape for an RSS <link>, an Apple id, or a feed URL.
  // The browser resolves Apple + plain names itself (iTunes sends CORS and isn't IP-throttled for the visitor); this
  // route is for pages that lack CORS so the browser can't read them. Returns { feed, title, image, source }.
  // Spotify oEmbed for a SHOW returns the LATEST EPISODE's title, not the show name — so matching a show to its
  // podcast feed by that title found the wrong podcast. The show page's Open Graph og:title IS the real show name;
  // read it server-side (no CORS for the browser) and best-match the show's public RSS feed on Apple.
  if (seg[0] === 'media' && seg[1] === 'spotitle' && !seg[2] && M === 'GET') {
    const id = clip(url.searchParams.get('id') || '', 40).trim();
    if (!/^[A-Za-z0-9]{1,40}$/.test(id)) return { error: 'A Spotify show id is required' };
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/spotitle?v=1&id=' + id);
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Evidara-Cache': 'hit' } });
    const ua = { 'User-Agent': 'Mozilla/5.0 (compatible; Evidara/1.0; +https://inzy0.github.io/EviDara/)', 'Accept-Language': 'en', Accept: 'text/html,application/xhtml+xml' };
    const un = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\\u0026/g, '&');
    const save = out => { ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } }))); return out; };
    const normT = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(the|a|an|with|and|podcast|podcasts|show|radio|network|networks|official|series|episodes?)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const scoreT = (term, title) => { const a = normT(term), b = normT(title); if (!a || !b) return 0; if (a === b) return 1;
      const ta = a.split(' ').filter(Boolean), tb = new Set(b.split(' ').filter(Boolean)); let i = 0; ta.forEach(t => { if (tb.has(t)) i++; });
      let s = i / (new Set([...ta, ...tb]).size || 1) * 0.7; if (b.startsWith(a) || a.startsWith(b)) s = Math.max(s, 0.88); else if (b.includes(a) || a.includes(b)) s = Math.max(s, 0.8); return s; };
    try {
      const r = await fetch('https://open.spotify.com/show/' + id, { headers: ua, signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { error: 'Spotify returned ' + r.status };
      const html = await r.text();
      const name = un((html.match(/<meta property="og:title" content="([^"]+)"/i) || [])[1] || '').slice(0, 160);
      const image = (html.match(/<meta property="og:image" content="([^"]+)"/i) || [])[1] || '';
      const desc = un((html.match(/<meta property="og:description" content="([^"]+)"/i) || [])[1] || '').slice(0, 300);
      if (!name) return { error: 'Could not read the show name from Spotify' };
      let feed = '', feedTitle = '', feedImage = '', score = 0;
      try {
        const sr = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ media: 'podcast', entity: 'podcast', limit: '12', country: 'US', term: name }), { headers: ua, signal: AbortSignal.timeout(12000) });
        const st = await sr.text(); let sj = {}; try { sj = JSON.parse(st); } catch {}
        const best = (sj.results || []).filter(x => x.feedUrl).sort((x, y) => scoreT(name, y.collectionName) - scoreT(name, x.collectionName))[0];
        if (best) { feed = best.feedUrl; feedTitle = best.collectionName || ''; feedImage = best.artworkUrl600 || best.artworkUrl100 || ''; score = scoreT(name, best.collectionName); }
      } catch {}
      return save({ title: name, image, desc, feed, feedTitle, feedImage, score });
    } catch (e) { return { error: String(e?.name === 'TimeoutError' ? 'Spotify did not answer in time' : (e?.message || e)).slice(0, 140) }; }
  }

  if (seg[0] === 'media' && seg[1] === 'podresolve' && !seg[2] && M === 'GET') {
    const raw = clip(url.searchParams.get('url') || '', 600).trim();
    if (!raw || !/^https?:\/\//i.test(raw)) return { error: 'A podcast link (https://…) is required' };
    await rate(env, 'media:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.MEDIA_PER_IP || 2000));
    const cache = caches.default;
    const ckey = new Request('https://media.evidara/podresolve?v=3&u=' + encodeURIComponent(raw));
    const hit = await cache.match(ckey);
    if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json', 'X-Evidara-Cache': 'hit' } });
    const ua = { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', 'Accept-Language': 'en', Accept: 'text/html,application/xhtml+xml' };
    const un = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\\u0026/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
    const save = out => { ctx?.waitUntil?.(cache.put(ckey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } }))); return out; };
    // Resolve an Apple id to its real feed via iTunes lookup. Only trusts the lookup's own feedUrl (never scrapes an
    // Apple page — Apple pages embed OTHER shows' feeds, which caused a wrong match). On failure the caller/browser retries.
    const appleResolve = async aid => {
      const lr = await fetch('https://itunes.apple.com/lookup?id=' + aid, { headers: ua, signal: AbortSignal.timeout(15000) });
      const lt = await lr.text(); let lj = {}; try { lj = JSON.parse(lt); } catch {}
      const r0 = (lj.results || [])[0];
      if (r0 && r0.feedUrl) return save({ feed: r0.feedUrl, title: r0.collectionName || '', image: r0.artworkUrl600 || r0.artworkUrl100 || '', source: 'apple' });
      return { error: lr.status === 429 ? 'Apple is rate-limiting right now — paste the show’s RSS feed URL instead' : 'Could not resolve that Apple Podcasts link — paste the show’s RSS feed URL', rateLimited: lr.status === 429 };
    };
    try {
      // Apple / iTunes link → id → iTunes lookup only. Do NOT scrape apple.com (its HTML carries unrelated feeds).
      const appleId = (raw.match(/\/id(\d{3,12})/) || [])[1] || (/(?:podcasts|itunes)\.apple\.com/.test(raw) && (raw.match(/\b(\d{6,12})\b/) || [])[1]);
      if (/(?:podcasts|itunes)\.apple\.com/i.test(raw)) {
        if (!appleId) return { error: 'That Apple Podcasts link has no show id — paste the show’s RSS feed URL' };
        return await appleResolve(appleId);
      }
      // Any OTHER page (a show's own site, another app): trust only a declared RSS/Atom <link>, or an Apple id the page
      // links to. No loose "first feeds.* URL on the page" grab — that is what mis-matched one show to another.
      const r = await fetch(raw, { headers: ua, signal: AbortSignal.timeout(15000) });
      if (!r.ok) return { error: 'That page returned ' + r.status };
      const html = await r.text();
      let feed = (html.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*href=["']([^"']+)["']/i) || [])[1]
        || (html.match(/<link[^>]+href=["']([^"']+)["'][^>]*type=["']application\/(?:rss|atom)\+xml["']/i) || [])[1];
      if (feed) {
        feed = un(feed); if (feed.startsWith('/')) { try { feed = new URL(feed, raw).href; } catch {} }
        if (/^https?:\/\//i.test(feed)) {
          const title = un((html.match(/<meta property="og:title" content="([^"]+)"/i) || [])[1] || (html.match(/<title>([^<]+)<\/title>/i) || [, ''])[1] || '').slice(0, 160);
          const image = (html.match(/<meta property="og:image" content="([^"]+)"/i) || [])[1] || '';
          return save({ feed: feed.replace(/^http:/, 'https:'), title, image, source: 'rss' });
        }
      }
      const aid = (html.match(/(?:podcasts|itunes)\.apple\.com\/[^"'<>\s]*\/id(\d{3,12})/i) || [])[1];
      if (aid) { const res = await appleResolve(aid); if (res.feed) return res; }
      return { error: 'Could not find a podcast RSS feed on that page — paste the show’s RSS feed URL directly' };
    } catch (e) { return { error: String(e && e.name === 'TimeoutError' ? 'That page did not answer in time' : (e?.message || e)).slice(0, 140) }; }
  }

  // ---- Daily research brief -------------------------------------------------
  // Public list of briefs (newest first), for the site surface.
  if (p === '/briefs' && M === 'GET') {
    await ensureBriefs(env);
    const limit = Math.max(1, Math.min(60, Number(url.searchParams.get('limit')) || 30));
    // Return the full fields (take, idea, papers) so the in-site Explore surface can render each brief's
    // Post / Thought / Idea lenses from one request instead of fetching every brief separately.
    const rows = (await env.DB.prepare('SELECT slug, date, div, topic, title, dek, intro, papers, take, idea, angle, image, created_at FROM briefs WHERE deleted = 0 ORDER BY date DESC, created_at DESC LIMIT ?1').bind(limit).all()).results || [];
    const briefs = rows.map(r => ({ ...r, papers: JSON.parse(r.papers || '[]') }));
    const out = JSON.stringify({ briefs, count: briefs.length });
    return new Response(out, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } });
  }
  // Generate (or regenerate) a brief. Admin (moderate) OR a shared key for the Cron/manual trigger.
  if (p === '/brief/run' && M === 'POST') {
    const key = url.searchParams.get('key') || '';
    if (!(env.BRIEF_KEY && key && key === env.BRIEF_KEY)) needPerm(u, 'moderate');
    const b = await body(4000);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : now().slice(0, 10);
    const res = await generateBrief(env, date, !!b.force, pubBase);
    return res;
  }
  // SSR article page (SEO) or ?format=json. Soft-delete via DELETE (admin moderate).
  if (seg[0] === 'brief' && seg[1] && !seg[2]) {
    const slug = clip(seg[1], 160);
    if (M === 'DELETE') { needPerm(u, 'moderate'); await ensureBriefs(env); await env.DB.prepare('UPDATE briefs SET deleted = 1 WHERE slug = ?1').bind(slug).run(); return { ok: true }; }
    // Owner edits a brief: title, summary (dek), the editorial "angle", the clearly-labelled take & idea,
    // and the references (real studies the owner curates — see sanitizeBriefPapers). Nothing is AI-generated
    // here; the owner supplies each study and quotes its finding, so the no-invented-facts rule still holds.
    if (M === 'PATCH' || M === 'PUT') {
      needPerm(u, 'moderate'); await ensureBriefs(env);
      const existing = await getBrief(env, slug);
      if (!existing) fail(404, 'Brief not found');
      const b = await body(200000);
      const title = b.title != null ? clip(String(b.title), 300).trim() : existing.title;
      const dek = b.dek != null ? clip(String(b.dek), 600).trim() : existing.dek;
      const angle = b.angle != null ? clip(String(b.angle), 1200).trim() : (existing.angle || '');
      const take = b.take != null ? clip(String(b.take), 1500).trim() : (existing.take || '');
      const idea = b.idea != null ? clip(String(b.idea), 1500).trim() : (existing.idea || '');
      if (screenText(title) || screenText(dek) || screenText(angle) || screenText(take) || screenText(idea)) fail(400, 'Remove patient-identifying details');
      const papers = b.papers != null ? (sanitizeBriefPapers(b.papers) || existing.papers) : existing.papers;
      await env.DB.prepare('UPDATE briefs SET title = ?1, dek = ?2, angle = ?3, take = ?4, idea = ?5, papers = ?6 WHERE slug = ?7')
        .bind(title || existing.title, dek, angle, take, idea, JSON.stringify(papers), slug).run();
      return { ok: true, slug, title: title || existing.title, dek, angle, take, idea, papers };
    }
    if (M === 'GET') {
      await ensureBriefs(env);
      const b = await getBrief(env, slug);
      if (!b) return new Response(JSON.stringify({ error: 'Brief not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      if (url.searchParams.get('format') === 'json') return new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } });
      const site = (env.SITE_URL || 'https://inzy0.github.io/EviDara/');
      return new Response(renderBriefHTML(b, pubBase, site), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=1800' } });
    }
  }
  // Sitemap for the briefs (static, indexable URLs).
  if (p === '/sitemap.xml' && M === 'GET') {
    await ensureBriefs(env);
    const rows = (await env.DB.prepare('SELECT slug, date, created_at FROM briefs WHERE deleted = 0 ORDER BY date DESC LIMIT 2000').all()).results || [];
    const site = (env.SITE_URL || 'https://inzy0.github.io/EviDara/');
    const urls = [`<url><loc>${site}</loc></url>`, `<url><loc>${pubBase}/briefs</loc></url>`]
      .concat(rows.map(r => `<url><loc>${pubBase}/brief/${r.slug}</loc><lastmod>${(r.created_at || r.date || '').slice(0, 10)}</lastmod></url>`));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
    return new Response(xml, { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=1800' } });
  }

  // ---- Daily "Thoughts & Ideas" exploration (separate from the brief) -------
  if (p === '/explorations' && M === 'GET') {
    await ensureExplorations(env);
    const limit = Math.max(1, Math.min(60, Number(url.searchParams.get('limit')) || 30));
    const rows = (await env.DB.prepare('SELECT date, slug, div, topic, title, theme, cross, beats, anchor, created_at FROM explorations WHERE deleted = 0 ORDER BY date DESC, created_at DESC LIMIT ?1').bind(limit).all()).results || [];
    const explorations = rows.map(r => ({ ...r, beats: JSON.parse(r.beats || '[]'), anchor: r.anchor ? JSON.parse(r.anchor) : null }));
    return new Response(JSON.stringify({ explorations, count: explorations.length }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } });
  }
  // Generate (or regenerate) today's exploration. Admin (moderate) OR the shared Cron/manual key.
  if (p === '/exploration/run' && M === 'POST') {
    const key = url.searchParams.get('key') || '';
    if (!(env.BRIEF_KEY && key && key === env.BRIEF_KEY)) needPerm(u, 'moderate');
    const b = await body(4000);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : now().slice(0, 10);
    return await generateExploration(env, date, !!b.force);
  }
  if (seg[0] === 'exploration' && seg[1] && !seg[2]) {
    const date = clip(seg[1], 20);
    if (M === 'DELETE') { needPerm(u, 'moderate'); await ensureExplorations(env); await env.DB.prepare('UPDATE explorations SET deleted = 1 WHERE date = ?1').bind(date).run(); return { ok: true }; }
    if (M === 'GET') {
      await ensureExplorations(env);
      const e = await getExploration(env, date);
      if (!e) return new Response(JSON.stringify({ error: 'Exploration not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify(e), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } });
    }
  }

  // auth
  if (p === '/auth/google' && M === 'POST') {
    const { credential, acceptTerms } = await body();
    if (!env.GOOGLE_CLIENT_ID) fail(503, 'Google sign-in is not configured');
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential || ''));
    const t = await r.json().catch(() => ({}));
    if (!r.ok || t.aud !== env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) || t.email_verified !== 'true' && t.email_verified !== true) fail(401, 'Google sign-in could not be verified');
    return startSession(env, t.email, t.name, t.picture, acceptTerms);
  }
  if (p === '/auth/dev' && M === 'POST') {
    if (env.DEV_LOGIN !== '1') fail(404, 'Not found');
    const { email, name, acceptTerms } = await body();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '')) fail(400, 'Email required');
    return startSession(env, email, name || email.split('@')[0], '', acceptTerms === undefined ? TERMS_VERSION : acceptTerms);
  }
  if (p === '/auth/signup' && M === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    await rate(env, 'signup:' + ip, Number(env.AUTH_PER_IP || 30));
    const { email, password, name, acceptTerms } = await body();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '')) fail(400, 'Enter a valid email address');
    if (!password || String(password).length < 8) fail(400, 'Password must be at least 8 characters');
    const em = email.toLowerCase();
    const existing = await env.DB.prepare('SELECT pw_hash FROM users WHERE email = ?1').bind(em).first();
    if (existing?.pw_hash) fail(409, 'An account with this email already exists. Sign in, or use "Forgot password".');
    const pw = await pbkdf2(password); const code = genRecoveryCode(); const rec = await pbkdf2(normCode(code));
    const sess = await startSession(env, em, name, '', acceptTerms);
    await env.DB.prepare('UPDATE users SET pw_hash = ?2, pw_salt = ?3, recovery_hash = ?4, recovery_salt = ?5 WHERE email = ?1').bind(em, pw.hash, pw.salt, rec.hash, rec.salt).run();
    return { ...sess, recoveryCode: code };
  }
  if (p === '/auth/login' && M === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    await rate(env, 'login:' + ip, Number(env.AUTH_PER_IP || 60));
    const { email, password, acceptTerms } = await body();
    // The sign-in name can be the email or the member's Evidara ID.
    const raw = String(email || '').trim().toLowerCase();
    const em = await loginEmail(env, email);
    // Per account as well as per network, so guessing one member's password from many addresses stops too.
    if (raw) await rate(env, 'loginacct:' + (em || raw), Number(env.AUTH_PER_ACCOUNT || 30));
    const row = em ? await env.DB.prepare('SELECT pw_hash, pw_salt FROM users WHERE email = ?1').bind(em).first() : null;
    // One answer whether or not the account exists, so the form cannot be used to find out who is a member.
    const WRONG = 'Wrong Evidara ID, email or password. If you joined with Google and never set a password, use Sign in with Google, then set one under Profile → Your data.';
    if (!row || !row.pw_hash) { await pbkdf2(password || '', '00112233445566778899aabbccddeeff'); fail(401, WRONG); }
    const chk = await pbkdf2(password || '', row.pw_salt);
    if (chk.hash !== row.pw_hash) fail(401, WRONG);
    return startSession(env, em, undefined, undefined, acceptTerms);
  }
  if (p === '/auth/reset' && M === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    await rate(env, 'reset:' + ip, Number(env.AUTH_PER_IP || 20));
    const { email, recoveryCode, newPassword } = await body();
    if (!newPassword || String(newPassword).length < 8) fail(400, 'The new password must be at least 8 characters');
    const em = await loginEmail(env, email);
    await rate(env, 'resetacct:' + (em || String(email || '').toLowerCase()), Number(env.AUTH_PER_ACCOUNT || 30));
    const row = em ? await env.DB.prepare('SELECT id, recovery_hash, recovery_salt FROM users WHERE email = ?1').bind(em).first() : null;
    if (!row || !row.recovery_hash) fail(400, 'No recovery code is on file for this Evidara ID or email.');
    const chk = await pbkdf2(normCode(recoveryCode), row.recovery_salt);
    if (chk.hash !== row.recovery_hash) fail(401, 'That recovery code is not correct.');
    const pw = await pbkdf2(newPassword); const code = genRecoveryCode(); const rec = await pbkdf2(normCode(code));
    await env.DB.prepare('UPDATE users SET pw_hash = ?2, pw_salt = ?3, recovery_hash = ?4, recovery_salt = ?5 WHERE email = ?1').bind(em, pw.hash, pw.salt, rec.hash, rec.salt).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(row.id).run(); // sign out everywhere after a reset
    return { ...(await startSession(env, em, undefined, undefined, undefined)), recoveryCode: code };
  }
  if (p === '/auth/logout' && M === 'POST') { const h = req.headers.get('Authorization') || ''; if (h.startsWith('Bearer ')) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await sha256(h.slice(7))).run(); return { ok: true }; }
  if (p === '/me' && M === 'GET') {
    const notices = u ? (await env.DB.prepare('SELECT id, kind, text, at FROM account_notices WHERE email = ?1 AND seen = 0 ORDER BY at DESC LIMIT 20').bind(u.email).all()).results : [];
    return { user: u ? { ...publicUser(u), premium: await isPremium(env, u) } : null, notices };
  }
  // Set a password (members who joined with Google), or change it. Lets a member sign in with their Evidara ID or email.
  if (p === '/me/password' && M === 'POST') {
    need(u);
    await rate(env, 'setpw:' + u.id, Number(env.SETPW_PER_DAY || 10));
    const b = await body();
    const pwNew = String(b.password || '');
    if (pwNew.length < 8) fail(400, 'Use at least 8 characters');
    if (pwNew.length > 200) fail(400, 'That password is too long');
    const row = await env.DB.prepare('SELECT pw_hash, pw_salt FROM users WHERE id = ?1').bind(u.id).first();
    if (row?.pw_hash) {
      const chk = await pbkdf2(String(b.current || ''), row.pw_salt);
      if (chk.hash !== row.pw_hash) fail(401, 'Your current password is not correct');
    }
    const pw = await pbkdf2(pwNew); const code = genRecoveryCode(); const rec = await pbkdf2(normCode(code));
    await env.DB.prepare('UPDATE users SET pw_hash = ?2, pw_salt = ?3, recovery_hash = ?4, recovery_salt = ?5 WHERE id = ?1').bind(u.id, pw.hash, pw.salt, rec.hash, rec.salt).run();
    // A changed password signs out every other device; this one stays signed in.
    if (row?.pw_hash) { const hd = req.headers.get('Authorization') || ''; const th = hd.startsWith('Bearer ') ? await sha256(hd.slice(7)) : ''; await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND token_hash != ?2').bind(u.id, th).run(); }
    return { ok: true, changed: !!row?.pw_hash, recoveryCode: code, memberId: u.profile?.member_id || null };
  }
  if (p === '/me/password' && M === 'GET') { need(u); const row = await env.DB.prepare('SELECT pw_hash FROM users WHERE id = ?1').bind(u.id).first(); return { hasPassword: !!row?.pw_hash, memberId: u.profile?.member_id || null }; }
  if (p === '/config/pages' && M === 'GET') {
    const pg = await appSetting(env, 'pages', { hidden: [], premium: [], message: '' });
    return { hidden: pg.hidden || [], premium: pg.premium || [], message: pg.message || '', locked: PAGE_LOCKED, updatedAt: pg.updatedAt || null };
  }
  if (p === '/terms' && M === 'GET') return { version: TERMS_VERSION };
  if (p === '/me/terms' && M === 'POST') {
    need(u); const b = await body();
    if (b.version !== TERMS_VERSION || b.agree !== true) fail(400, 'Please read and accept the current terms');
    await env.DB.prepare('INSERT OR IGNORE INTO terms_accept (user_id, version, at) VALUES (?1, ?2, ?3)').bind(u.id, TERMS_VERSION, now()).run();
    return { ok: true, version: TERMS_VERSION };
  }
  if (seg[0] === 'me' && seg[1] === 'notices' && seg[2] && M === 'POST') { need(u); await env.DB.prepare('UPDATE account_notices SET seen = 1 WHERE id = ?1 AND email = ?2').bind(seg[2], u.email).run(); return { ok: true }; }

  // ---------- validation calls (js/vroom.js) ----------
  // Scheduled video calls where a study's team, invited members and Evidara admins check its data live: collection,
  // entry, testing and results, item by item. Video and audio go directly between the participants' browsers
  // (WebRTC); this server only stores the schedule, passes the connection set-up messages, and keeps the written
  // validation record (who checked what, when, with what evidence). Nothing is recorded here: a host may record to
  // their own computer, only after every participant consents, and the consents are part of the record.
  if (seg[0] === 'vmeets') {
    need(u); allowed(u, 'video');
    if (!VMEET_READY) {
      await env.DB.batch([
        env.DB.prepare('CREATE TABLE IF NOT EXISTS vmeet (id TEXT PRIMARY KEY, host_id TEXT NOT NULL, host_name TEXT, title TEXT, purpose TEXT, xp_id TEXT, xp_title TEXT, starts_at TEXT, duration_min INTEGER, visibility TEXT, status TEXT, checklist TEXT, allow_record INTEGER, invite_admins INTEGER, created_at TEXT, started_at TEXT, ended_at TEXT)'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS vmeet_inv (meet_id TEXT NOT NULL, email TEXT NOT NULL, rsvp TEXT, at TEXT, PRIMARY KEY (meet_id, email))'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS vmeet_peer (meet_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT, mode TEXT, sid TEXT, seen_at TEXT, PRIMARY KEY (meet_id, user_id))'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS vmeet_sig (id INTEGER PRIMARY KEY AUTOINCREMENT, meet_id TEXT NOT NULL, from_id TEXT, to_id TEXT, kind TEXT, data TEXT, at TEXT)'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS vmeet_log (id INTEGER PRIMARY KEY AUTOINCREMENT, meet_id TEXT NOT NULL, user_id TEXT, name TEXT, kind TEXT, data TEXT, at TEXT)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS vmeet_sig_to ON vmeet_sig (meet_id, to_id, id)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS vmeet_log_m ON vmeet_log (meet_id, id)'),
      ]);
      try { await env.DB.prepare('ALTER TABLE vmeet ADD COLUMN room TEXT').run(); } catch { /* already there */ }
      VMEET_READY = true;
    }
    // Room controls set during a call by the host or a co-host: lock (new people wait to be let in), who may share
    // a screen, co-hosts, people allowed to share, people let in while locked, and people removed from the call.
    const ids = a => (Array.isArray(a) ? a : []).map(x => clip(x, 40)).filter(Boolean).slice(0, 100);
    const roomOf = mm => { let r = {}; try { r = JSON.parse(mm?.room || '{}') || {}; } catch { /* default */ }
      return { lock: !!r.lock, share: r.share === 'mods' ? 'mods' : 'all', grants: ids(r.grants), cohosts: ids(r.cohosts), admitted: ids(r.admitted),
        removed: (Array.isArray(r.removed) ? r.removed : []).filter(x => x && x.id).map(x => ({ id: clip(x.id, 40), name: clip(x.name, 80) })).slice(0, 100) }; };
    const meName = clip(u.profile?.name || u.name || 'Member', 80);
    const adminEmails = async () => {
      const own = (await env.DB.prepare("SELECT email FROM users WHERE role = 'admin'").all()).results.map(r => r.email);
      const gr = (await env.DB.prepare('SELECT email FROM admin_grants').all()).results.map(r => r.email);
      return [...new Set([...own, ...gr].map(e => String(e).toLowerCase()))];
    };
    const link = id => `${env.SITE_URL || 'https://inzy0.github.io/EviDara/'}app.html#vroom/${id}`;
    const meetOut = (m, extra = {}) => ({ id: m.id, hostId: m.host_id, hostName: m.host_name, title: m.title, purpose: m.purpose, xpId: m.xp_id, xpTitle: m.xp_title,
      startsAt: m.starts_at, durationMin: m.duration_min, visibility: m.visibility, status: m.status, allowRecord: !!m.allow_record, inviteAdmins: !!m.invite_admins,
      checklist: (() => { try { return JSON.parse(m.checklist || '[]'); } catch { return []; } })(), createdAt: m.created_at, startedAt: m.started_at, endedAt: m.ended_at, room: roomOf(m), ...extra });
    // Who may see a meeting and what they may do. Host: everything. Invited (by email) and admins: join and check
    // items. Public meetings: any signed-in member may join, to watch and comment.
    const access = async m => {
      if (!m) fail(404, 'Meeting not found');
      const host = m.host_id === u.id;
      const inv = await env.DB.prepare('SELECT rsvp FROM vmeet_inv WHERE meet_id = ?1 AND email = ?2').bind(m.id, u.email.toLowerCase()).first();
      const admin = u.admin;
      if (!host && !inv && !admin && m.visibility !== 'public') fail(403, 'This is a private meeting. Ask the host for an invitation.');
      const cohost = roomOf(m).cohosts.includes(u.id);
      return { host, invited: !!inv, rsvp: inv?.rsvp || null, admin, cohost, mod: host || cohost, canCheck: host || !!inv || admin || cohost, role: host ? 'host' : inv ? 'invited' : admin ? 'admin' : 'viewer' };
    };
    const getMeet = id => env.DB.prepare('SELECT * FROM vmeet WHERE id = ?1').bind(id).first();
    const addLog = (id, kind, data) => env.DB.prepare('INSERT INTO vmeet_log (meet_id, user_id, name, kind, data, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(id, u.id, meName, kind, JSON.stringify(data ?? {}), now()).run();
    const cleanList = l => (Array.isArray(l) ? l : []).slice(0, 60).map((x, i) => ({ id: clip(x.id || 'c' + i, 24).replace(/[^\w-]/g, ''), stage: clip(x.stage, 60), text: clip(x.text, 300) })).filter(x => x.text.trim());
    const cleanEmails = l => [...new Set((Array.isArray(l) ? l : String(l || '').split(/[\s,;]+/)).map(e => String(e).trim().toLowerCase()).filter(e => /^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$/.test(e)))].slice(0, 40);
    const inviteAll = async (m, emails, msg) => {
      for (const e of emails) {
        await env.DB.prepare('INSERT OR IGNORE INTO vmeet_inv (meet_id, email, rsvp, at) VALUES (?1,?2,?3,?4)').bind(m.id, e, 'pending', now()).run();
        await env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,0,0,?5)').bind(uid(), e, 'vmeet', clip(msg, 1500), now()).run();
      }
    };

    // list: mine, invited, admin-visible and public; ?xp= filters to one experiment
    if (!seg[1] && M === 'GET') {
      const xp = url.searchParams.get('xp');
      const rows = (await env.DB.prepare(`SELECT DISTINCT m.* FROM vmeet m LEFT JOIN vmeet_inv i ON i.meet_id = m.id
        WHERE (m.host_id = ?1 OR i.email = ?2 OR m.visibility = 'public' OR (?3 = 1 AND m.invite_admins = 1)) ${xp ? 'AND m.xp_id = ?4' : ''}
        ORDER BY m.starts_at DESC LIMIT 200`).bind(u.id, u.email.toLowerCase(), u.admin ? 1 : 0, ...(xp ? [xp] : [])).all()).results;
      const mine = new Set((await env.DB.prepare('SELECT meet_id, rsvp FROM vmeet_inv WHERE email = ?1').bind(u.email.toLowerCase()).all()).results.map(r => r.meet_id));
      return { meetings: rows.map(m => meetOut(m, { role: m.host_id === u.id ? 'host' : mine.has(m.id) ? 'invited' : u.admin ? 'admin' : 'viewer' })) };
    }
    // create
    if (!seg[1] && M === 'POST') {
      await rate(env, 'vmeet:' + u.id, 30);
      const b = await body(40000);
      const title = clip(b.title, 160).trim(); if (title.length < 4) fail(400, 'Give the meeting a title');
      const purpose = clip(b.purpose, 3000).trim();
      if (screenText(title + ' ' + purpose)) fail(400, 'Remove patient-identifying details from the title and purpose');
      const t = new Date(b.startsAt); if (isNaN(t)) fail(400, 'Choose a date and time');
      const m = { id: uid(), host_id: u.id, host_name: meName, title, purpose, xp_id: clip(b.xpId, 40) || null, xp_title: clip(b.xpTitle, 200) || null, starts_at: t.toISOString(),
        duration_min: Math.max(10, Math.min(240, Number(b.durationMin) || 45)), visibility: b.visibility === 'public' ? 'public' : 'private', status: 'scheduled',
        checklist: JSON.stringify(cleanList(b.checklist)), allow_record: b.allowRecord ? 1 : 0, invite_admins: b.inviteAdmins ? 1 : 0, created_at: now() };
      await env.DB.prepare('INSERT INTO vmeet (id, host_id, host_name, title, purpose, xp_id, xp_title, starts_at, duration_min, visibility, status, checklist, allow_record, invite_admins, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)')
        .bind(m.id, m.host_id, m.host_name, m.title, m.purpose, m.xp_id, m.xp_title, m.starts_at, m.duration_min, m.visibility, m.status, m.checklist, m.allow_record, m.invite_admins, m.created_at).run();
      const emails = cleanEmails(b.invite).filter(e => e !== u.email.toLowerCase());
      const when = m.starts_at.slice(0, 16).replace('T', ' ') + ' UTC';
      await inviteAll(m, emails, `${meName} invited you to a data validation call: “${title}” on ${when}. Open: ${link(m.id)}`);
      if (m.invite_admins) for (const e of (await adminEmails()).filter(e => e !== u.email.toLowerCase() && !emails.includes(e)))
        await env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,0,0,?5)').bind(uid(), e, 'vmeet', clip(`Admin review requested: ${meName} scheduled a data validation call “${title}” on ${when}. Open: ${link(m.id)}`, 1500), now()).run();
      await addLog(m.id, 'created', { title, startsAt: m.starts_at, visibility: m.visibility, invited: emails.length, admins: !!m.invite_admins });
      return { meeting: meetOut(m, { role: 'host' }), link: link(m.id) };
    }
    const id = clip(seg[1], 40);
    const m = await getMeet(id);
    const A = await access(m);
    const act = seg[2] || '';
    if (!act && M === 'GET') {
      const inv = A.mod || A.admin ? (await env.DB.prepare('SELECT email, rsvp, at FROM vmeet_inv WHERE meet_id = ?1 ORDER BY at').bind(id).all()).results : [];
      const counts = (await env.DB.prepare('SELECT rsvp, COUNT(*) AS n FROM vmeet_inv WHERE meet_id = ?1 GROUP BY rsvp').bind(id).all()).results;
      return { meeting: meetOut(m, { role: A.role, canCheck: A.canCheck, rsvp: A.rsvp, cohost: A.cohost }), invites: inv, rsvpCounts: Object.fromEntries(counts.map(r => [r.rsvp, r.n])), link: link(id), me: { id: u.id, name: meName } };
    }
    if (!act && M === 'PATCH') {
      if (m.status === 'ended') fail(400, 'This meeting has ended');
      const b = await body(40000);
      if (!A.host && !(A.mod && Object.keys(b).every(k => ['checklist', 'invite'].includes(k)))) fail(403, 'Only the host can change this meeting');
      const set = {};
      if (b.title != null) { set.title = clip(b.title, 160).trim(); if (screenText(set.title)) fail(400, 'Remove patient-identifying details'); }
      if (b.purpose != null) { set.purpose = clip(b.purpose, 3000); if (screenText(set.purpose)) fail(400, 'Remove patient-identifying details'); }
      if (b.startsAt != null) { const t = new Date(b.startsAt); if (isNaN(t)) fail(400, 'Bad date'); set.starts_at = t.toISOString(); }
      if (b.durationMin != null) set.duration_min = Math.max(10, Math.min(240, Number(b.durationMin) || 45));
      if (b.visibility != null) set.visibility = b.visibility === 'public' ? 'public' : 'private';
      if (b.checklist != null) set.checklist = JSON.stringify(cleanList(b.checklist));
      if (b.allowRecord != null) set.allow_record = b.allowRecord ? 1 : 0;
      if (b.cancel) set.status = 'cancelled';
      const keys = Object.keys(set);
      if (keys.length) await env.DB.prepare(`UPDATE vmeet SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`).bind(id, ...keys.map(k => set[k])).run();
      const emails = cleanEmails(b.invite).filter(e => e !== u.email.toLowerCase());
      if (emails.length) await inviteAll(m, emails, `${meName} invited you to a data validation call: “${set.title || m.title}”. Open: ${link(id)}`);
      if (b.cancel) { const all = (await env.DB.prepare('SELECT email FROM vmeet_inv WHERE meet_id = ?1').bind(id).all()).results;
        for (const r of all) await env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,0,0,?5)').bind(uid(), r.email, 'vmeet', clip(`Cancelled: the data validation call “${m.title}”.`, 1500), now()).run(); }
      await addLog(id, b.cancel ? 'cancelled' : 'edited', { fields: keys, invited: emails.length });
      return { meeting: meetOut({ ...m, ...set }, { role: A.role, cohost: A.cohost }) };
    }
    // delete: host only, not while live; everyone invited is told
    if (!act && M === 'DELETE') {
      if (!A.host) fail(403, 'Only the host can delete this meeting');
      if (m.status === 'live' && (await env.DB.prepare('SELECT 1 FROM vmeet_peer WHERE meet_id = ?1 AND seen_at > ?2 LIMIT 1').bind(id, new Date(Date.now() - 60e3).toISOString()).first())) fail(400, 'People are still in this call. End it before deleting it.');
      const all = (await env.DB.prepare('SELECT email FROM vmeet_inv WHERE meet_id = ?1').bind(id).all()).results;
      const held = m.status === 'ended';
      await env.DB.batch([
        ...all.map(r => env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,0,0,?5)').bind(uid(), r.email, 'vmeet',
          clip(held ? `${meName} deleted the data validation call “${m.title}” and its record from Evidara.` : `Cancelled: the data validation call “${m.title}” was deleted by the host.`, 1500), now())),
        ...['vmeet_inv', 'vmeet_peer', 'vmeet_sig', 'vmeet_log'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE meet_id = ?1`).bind(id)),
        env.DB.prepare('DELETE FROM vmeet WHERE id = ?1').bind(id),
      ]);
      return { deleted: true };
    }
    if (act === 'rsvp' && M === 'POST') {
      if (!A.invited) fail(403, 'Only invited people can reply');
      const b = await body(); const r = ['yes', 'no', 'maybe'].includes(b.rsvp) ? b.rsvp : 'maybe';
      await env.DB.prepare('UPDATE vmeet_inv SET rsvp = ?3, at = ?4 WHERE meet_id = ?1 AND email = ?2').bind(id, u.email.toLowerCase(), r, now()).run();
      return { rsvp: r };
    }
    if (act === 'end' && M === 'POST') {
      if (!A.host) fail(403, 'Only the host can end the meeting');
      await env.DB.prepare("UPDATE vmeet SET status = 'ended', ended_at = ?2 WHERE id = ?1").bind(id, now()).run();
      await env.DB.prepare('DELETE FROM vmeet_sig WHERE meet_id = ?1').bind(id).run();
      await addLog(id, 'ended', {});
      return { ok: true };
    }
    if (act === 'room' && M === 'POST') {
      if (!A.mod) fail(403, 'Only the host or a co-host can do this');
      if (m.status === 'ended' || m.status === 'cancelled') fail(400, 'This meeting is over');
      const b = await body(4000);
      const R = roomOf(m), a = String(b.act || ''), tgt = clip(b.target, 40), tname = clip(b.name, 80);
      const tog = (list, on) => { const i = R[list].indexOf(tgt); if (on && i < 0) R[list].push(tgt); if (!on && i >= 0) R[list].splice(i, 1); };
      const needT = () => { if (!tgt) fail(400, 'Choose a person'); };
      if (a === 'lock' || a === 'unlock') R.lock = a === 'lock';
      else if (a === 'share') R.share = b.value === 'mods' ? 'mods' : 'all';
      else if (a === 'grant' || a === 'ungrant') { needT(); tog('grants', a === 'grant'); }
      else if (a === 'cohost' || a === 'uncohost') { needT(); if (!A.host) fail(403, 'Only the host can choose co-hosts'); if (tgt === m.host_id) fail(400, 'That is the host'); tog('cohosts', a === 'cohost'); }
      else if (a === 'admit') { needT(); tog('admitted', true); }
      else if (a === 'deny' || a === 'remove') {
        needT(); if (tgt === m.host_id) fail(400, 'The host cannot be removed'); if (tgt === u.id) fail(400, 'Use Leave instead');
        if (R.cohosts.includes(tgt) && !A.host) fail(403, 'Only the host can remove a co-host');
        for (const l of ['cohosts', 'grants', 'admitted']) tog(l, false);
        if (!R.removed.some(x => x.id === tgt)) R.removed.push({ id: tgt, name: tname });
        await env.DB.prepare('DELETE FROM vmeet_peer WHERE meet_id = ?1 AND user_id = ?2').bind(id, tgt).run();
      } else if (a === 'unremove') { needT(); if (!A.host) fail(403, 'Only the host can let someone back'); R.removed = R.removed.filter(x => x.id !== tgt); }
      else if (!['mute', 'lower', 'focus'].includes(a)) fail(400, 'Unknown action');
      await env.DB.batch([
        env.DB.prepare('UPDATE vmeet SET room = ?2 WHERE id = ?1').bind(id, JSON.stringify(R)),
        env.DB.prepare('INSERT INTO vmeet_log (meet_id, user_id, name, kind, data, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(id, u.id, meName, 'mod',
          JSON.stringify({ act: a, target: tgt || (['mute', 'lower'].includes(a) ? 'all' : ''), name: tname, value: clip(b.value, 40) }), now()),
      ]);
      return { room: R };
    }
    // after the call: people who attended or were invited say whether the record reflects what they saw
    if (act === 'signoff' && M === 'POST') {
      if (m.status !== 'ended') fail(400, 'Sign-off opens when the call has ended');
      const attended = await env.DB.prepare("SELECT 1 FROM vmeet_log WHERE meet_id = ?1 AND user_id = ?2 AND kind = 'join' LIMIT 1").bind(id, u.id).first();
      if (!A.canCheck && !attended) fail(403, 'Only people who attended or were invited can sign off');
      await rate(env, 'vsign:' + u.id, 60);
      const b = await body(4000); const comment = clip(b.comment, 1000).trim();
      if (screenText(comment)) fail(400, 'Remove patient-identifying details');
      if (!b.agree && comment.length < 5) fail(400, 'Say briefly what you disagree with');
      await addLog(id, 'signoff', { agree: !!b.agree, comment, attended: !!attended });
      return { ok: true };
    }
    if (act === 'log' && M === 'GET') {
      const rows = (await env.DB.prepare('SELECT id, user_id, name, kind, data, at FROM vmeet_log WHERE meet_id = ?1 ORDER BY id LIMIT 5000').bind(id).all()).results;
      return { log: rows.map(r => ({ ...r, data: JSON.parse(r.data || '{}') })) };
    }
    // One call while in the room: presence heartbeat, outgoing connection messages and validation entries in;
    // peers, incoming messages and new record entries out. Polled about every 1-3 seconds by each participant.
    if (act === 'sync' && M === 'POST') {
      if (m.status === 'cancelled') fail(400, 'This meeting was cancelled');
      if (m.status === 'ended') return { ended: true };
      const early = new Date(m.starts_at).getTime() - 15 * 60e3;
      if (Date.now() < early && !A.host) fail(400, 'The room opens 15 minutes before the start time');
      const R = roomOf(m);
      if (R.removed.some(x => x.id === u.id)) fail(403, 'The host removed you from this call');
      const b = await body(200000);
      const t = now(), stale = new Date(Date.now() - 10e3).toISOString();
      let mode = ['call', 'watch'].includes(b.mode) ? b.mode : 'call'; const sid = clip(b.sid, 24).replace(/[^\w]/g, '') || 'x';
      // locked room: people who were not already in wait until the host or a co-host lets them in
      if (R.lock && !A.mod && !R.admitted.includes(u.id) && !b.leave) {
        const cur = await env.DB.prepare('SELECT mode, seen_at FROM vmeet_peer WHERE meet_id = ?1 AND user_id = ?2').bind(id, u.id).first();
        if (!cur || cur.mode === 'wait' || cur.seen_at < new Date(Date.now() - 25e3).toISOString()) {
          await env.DB.prepare('INSERT INTO vmeet_peer (meet_id, user_id, name, mode, sid, seen_at) VALUES (?1,?2,?3,?4,?6,?5) ON CONFLICT(meet_id, user_id) DO UPDATE SET seen_at = ?5, mode = ?4, name = ?3, sid = ?6')
            .bind(id, u.id, meName, 'wait', sid, t).run();
          return { status: m.status, waiting: true, room: R, peers: [], signals: [], log: [] };
        }
      }
      const wr = [];
      // a fresh join: drop connection messages left over from an earlier visit
      if (b.first) wr.push(env.DB.prepare('DELETE FROM vmeet_sig WHERE meet_id = ?1 AND to_id = ?2').bind(id, u.id));
      // presence: insert, or refresh only when older than 10 s (keeps database writes low)
      wr.push(env.DB.prepare('INSERT INTO vmeet_peer (meet_id, user_id, name, mode, sid, seen_at) VALUES (?1,?2,?3,?4,?7,?5) ON CONFLICT(meet_id, user_id) DO UPDATE SET seen_at = ?5, mode = ?4, name = ?3, sid = ?7 WHERE seen_at < ?6 OR mode != ?4 OR sid != ?7')
        .bind(id, u.id, meName, mode, t, stale, sid));
      if (b.leave) wr.push(env.DB.prepare('DELETE FROM vmeet_peer WHERE meet_id = ?1 AND user_id = ?2').bind(id, u.id));
      for (const s of (Array.isArray(b.signals) ? b.signals : []).slice(0, 60)) {
        if (!s || typeof s.to !== 'string' || !['desc', 'ice', 'bye'].includes(s.kind)) continue;
        wr.push(env.DB.prepare('INSERT INTO vmeet_sig (meet_id, from_id, to_id, kind, data, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(id, u.id, clip(s.to, 40), s.kind, clip(JSON.stringify(s.data ?? null), 60000), t));
      }
      const KINDS = { check: 1, note: 1, file: 1, consent: 1, 'record-request': 1, 'record-start': 1, 'record-stop': 1, join: 1, leave: 1, share: 1, chat: 1, hand: 1, snapshot: 1, sample: 1, diff: 1 };
      const mayShare = A.mod || R.share === 'all' || R.grants.includes(u.id);
      for (const e of (Array.isArray(b.log) ? b.log : []).slice(0, 20)) {
        if (!e || !KINDS[e.kind]) continue;
        if (e.kind === 'check' && !A.canCheck) continue;
        if (/^record-/.test(e.kind) && !A.host) continue;
        if (e.kind === 'record-request' && !m.allow_record) continue;
        const d = e.data || {};
        if ((e.kind === 'note' || e.kind === 'chat') && screenText(String(d.text || ''))) continue;
        if (e.kind === 'share' && d.on && !mayShare) continue;
        const js = JSON.stringify(d); if (js.length > 6000) continue;   // never store cut-off JSON
        wr.push(env.DB.prepare('INSERT INTO vmeet_log (meet_id, user_id, name, kind, data, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(id, u.id, meName, e.kind, js, t));
      }
      if (A.host && m.status === 'scheduled' && mode === 'call') wr.push(env.DB.prepare("UPDATE vmeet SET status = 'live', started_at = ?2 WHERE id = ?1 AND status = 'scheduled'").bind(id, t));
      await env.DB.batch(wr);
      const after = Math.max(0, Number(b.after) || 0), logAfter = Math.max(0, Number(b.logAfter) || 0);
      const [peers, sigs, log] = await Promise.all([
        env.DB.prepare('SELECT user_id AS id, name, mode, sid FROM vmeet_peer WHERE meet_id = ?1 AND seen_at > ?2').bind(id, new Date(Date.now() - 25e3).toISOString()).all(),
        env.DB.prepare('SELECT id, from_id AS "from", kind, data FROM vmeet_sig WHERE meet_id = ?1 AND to_id = ?2 AND id > ?3 ORDER BY id LIMIT 300').bind(id, u.id, after).all(),
        env.DB.prepare('SELECT id, user_id, name, kind, data, at FROM vmeet_log WHERE meet_id = ?1 AND id > ?2 ORDER BY id LIMIT 300').bind(id, logAfter).all(),
      ]);
      if (Math.random() < .02) await env.DB.prepare('DELETE FROM vmeet_sig WHERE at < ?1').bind(new Date(Date.now() - 3 * 3600e3).toISOString()).run();
      return { status: A.host && m.status === 'scheduled' && mode === 'call' ? 'live' : m.status, room: R, mod: A.mod, canCheck: A.canCheck, peers: peers.results.filter(p2 => p2.id !== u.id),
        signals: sigs.results.map(s => ({ ...s, data: JSON.parse(s.data || 'null') })), log: log.results.map(r => ({ ...r, data: JSON.parse(r.data || '{}') })) };
    }
    fail(404, 'Not found');
  }

  // help desk: issues, reviews, content reports, account appeals (works while suspended)
  if (p === '/tickets' && M === 'POST') {
    need(u); await rate(env, 'ticket:' + u.id, 20);
    const b = await body(30000);
    const kind = ['issue', 'review', 'content', 'account', 'appeal', 'idea'].includes(b.kind) ? b.kind : 'issue';
    const text = clip(b.text, 4000).trim(); if (text.length < 10) fail(400, 'Please describe it in a sentence or two');
    if (screenText(text)) fail(400, 'Remove patient-identifying details');
    const rating = kind === 'review' ? Math.max(1, Math.min(5, Number(b.rating) || 0)) || null : null;
    const id = uid();
    await env.DB.prepare('INSERT INTO tickets (id, user_id, kind, subject, text, target, rating, page, status, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)')
      .bind(id, u.id, kind, clip(b.subject, 160), text, clip(b.target, 300), rating, clip(b.page, 200), 'open', now()).run();
    return { id, status: 'open' };
  }
  if (p === '/tickets/mine' && M === 'GET') { need(u); return { tickets: (await env.DB.prepare('SELECT id, kind, subject, text, target, rating, status, reply, created_at, replied_at FROM tickets WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 50').bind(u.id).all()).results }; }

  // gates: terms first, then suspension (only reading, help desk and sign-out stay open)
  if (u && !u.termsOk && M !== 'GET' && !['/auth/logout', '/me/terms'].includes(p)) fail(428, 'Please read and accept the Evidara terms first');
  if (u?.restr?.scope.includes('all') && !['/auth/logout', '/tickets', '/me/terms'].includes(p) && !(seg[0] === 'me' && seg[1] === 'notices') && (M !== 'GET' || seg[0] === 'chats' || seg[0] === 'admin')) allowed(u, 'all');

  if (p === '/me/profile' && M === 'PUT') {
    need(u); allowed(u, 'profile');
    const b = await body();
    const domain = DOMAINS.includes(b.domain) ? b.domain : 'CARD';
    for (const t of [b.name, b.bio, b.role_title, b.institution]) if (screenText(t)) fail(400, 'Remove patient-identifying details from your profile');
    if (b.orcid && !validOrcid(b.orcid)) fail(400, 'ORCID iD fails its check digit');
    const cur = u.profile;
    let memberId = cur?.member_id;
    if (!memberId || memberId.slice(0, 4) !== domain) {
      if (cur?.verified && memberId) fail(400, 'Verified members keep their ID. Ask the admin to change your domain.');
      for (let i = 0; i < 8; i++) { const cand = newMemberId(domain); const clash = await env.DB.prepare('SELECT 1 FROM profiles WHERE member_id = ?1').bind(cand).first(); if (!clash) { memberId = cand; break; } }
    }
    await logHistory(u.id, cur ? { domain: cur.domain, name: cur.name, role_title: cur.role_title, institution: cur.institution, orcid: cur.orcid, bio: cur.bio } : null,
      { domain, name: clip(b.name, 120), role_title: clip(b.role_title, 120), institution: clip(b.institution, 200), orcid: clip(b.orcid, 19), bio: clip(b.bio, 1000) });
    await env.DB.prepare(`INSERT INTO profiles (user_id, member_id, domain, name, role_title, institution, orcid, bio, audience, tone, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
      ON CONFLICT(user_id) DO UPDATE SET member_id=?2, domain=?3, name=?4, role_title=?5, institution=?6, orcid=?7, bio=?8, audience=?9, tone=?10, updated_at=?11`)
      .bind(u.id, memberId, domain, clip(b.name, 120), clip(b.role_title, 120), clip(b.institution, 200), clip(b.orcid, 19), clip(b.bio, 1000), clip(b.audience, 40), clip(b.tone, 40), now()).run();
    return { profile: await env.DB.prepare('SELECT * FROM profiles WHERE user_id = ?1').bind(u.id).first() };
  }
  if (p === '/me/verification' && M === 'GET') { need(u); return { requests: (await env.DB.prepare('SELECT id, status, note, created_at, decided_at FROM verifications WHERE user_id = ?1 ORDER BY created_at DESC').bind(u.id).all()).results }; }
  if (p === '/me/verification' && M === 'POST') {
    need(u);
    if (!u.profile?.member_id) fail(400, 'Save your profile first to get your Evidara ID');
    await rate(env, 'verif:' + u.id, 3);
    const b = await body(12e6);
    if (!b.name || !b.role || !b.council || !b.regNo) fail(400, 'Name, role, council and registration number are required');
    if (b.orcid && !validOrcid(b.orcid)) fail(400, 'ORCID iD fails its check digit');
    const docs = (b.docs || []).slice(0, 5);
    if (!docs.length) fail(400, 'Add at least one proof document');
    if (!/^data:image\/(jpeg|webp|png);base64,/.test(b.selfie || '')) fail(400, 'Take the live face photo with your camera');
    const id = uid(); const keys = [];
    // Proof documents are opened by admins, so only images and PDF: an HTML or SVG file here could act with an admin's session.
    for (const d of docs) if (!/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(String(d.dataUrl || ''))) fail(400, 'Proof documents must be PDF, JPEG, PNG or WebP');
    for (const [i, d] of docs.entries()) keys.push({ name: clip(d.name, 120), key: await putDataUrl(env, `priv/verif/${id}/${i}`, d.dataUrl, 5.5e6) });
    keys.push({ name: 'Live face photo', selfie: true, takenAt: clip(b.selfieAt, 40), key: await putDataUrl(env, `priv/verif/${id}/selfie`, b.selfie, 1.5e6) });
    const data = { name: clip(b.name, 120), role: clip(b.role, 120), institution: clip(b.institution, 200), orcid: clip(b.orcid, 19), council: clip(b.council, 120), regNo: clip(b.regNo, 60), consentPublic: !!b.consentPublic, memberId: u.profile.member_id };
    await env.DB.prepare('INSERT INTO verifications (id, user_id, data, docs, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, u.id, JSON.stringify(data), JSON.stringify(keys), 'pending', now()).run();
    return { id, status: 'pending' };
  }

  // public directory
  if (p === '/members' && M === 'GET') {
    const d = url.searchParams.get('domain');
    const rows = (await env.DB.prepare(`SELECT member_id AS id, name, role_title AS role, institution, orcid, domain, verified_at AS verifiedAt FROM profiles WHERE verified = 1 AND listed = 1 ${d ? 'AND domain = ?1' : ''} ORDER BY verified_at DESC LIMIT 500`).bind(...(d ? [d] : [])).all()).results;
    return { members: rows };
  }

  // posts
  if (p === '/posts' && M === 'GET') {
    const d = url.searchParams.get('domain'); const tr = url.searchParams.get('track');
    const lim = Math.min(100, Number(url.searchParams.get('limit') || 50));
    const where = ["p.status = 'published'"]; const binds = [];
    if (d) { binds.push(d); where.push(`p.domain = ?${binds.length + 1}`); }
    if (['greylit', 'evidara', 'community', 'experiment'].includes(tr)) { binds.push(tr); where.push(`p.track = ?${binds.length + 1}`); }
    const rows = (await env.DB.prepare(`SELECT p.data, p.article_id, p.published_at, p.track, e.target AS ev FROM posts p LEFT JOIN ev_marks e ON e.target = 'post:' || p.id WHERE ${where.join(' AND ')} ORDER BY p.published_at DESC LIMIT ?1`).bind(lim, ...binds).all()).results;
    return { posts: rows.map(r => ({ ...JSON.parse(r.data), track: r.track, articleId: r.article_id || undefined, publishedAt: r.published_at, status: 'published', ev: !!r.ev })) };
  }
  // Experiment Lab drafts synced to the member's account (private to them; never listed publicly). Text and
  // structure only — media is referenced by Evidara-hosted URLs uploaded through /pubsupp.
  // MATRIX living atlas: studies the research sweep added and linked to parameters. Public read; the sweep itself runs
  // on the 2-hourly cron, and a read also starts one in the background if none has run for 2 h (e.g. after a deploy).
  if (seg[0] === 'matrix' && seg[1] === 'intake' && !seg[2] && M === 'GET') {
    const lp = url.searchParams.get('lens') || 'health', lens = /^[a-z0-9-]{1,30}$/.test(lp) ? lp : 'health';
    await mxEnsure(env);
    const node = (url.searchParams.get('node') || '').slice(0, 60);
    const lim = Math.max(1, Math.min(500, +url.searchParams.get('limit') || 300));
    const cols = 'id, node, links, title, journal, year, design, doi, pmid, pmcid, cited, added_at';
    const rs = node
      ? await env.DB.prepare(`SELECT ${cols} FROM matrix_intake WHERE lens = ? AND (node = ? OR links LIKE ?) ORDER BY added_at DESC LIMIT 40`).bind(lens, node, '%"' + node.replace(/[%_"]/g, '') + '"%').all()
      : await env.DB.prepare(`SELECT ${cols} FROM matrix_intake WHERE lens = ? ORDER BY added_at DESC LIMIT ?`).bind(lens, lim).all();
    const tot = await env.DB.prepare('SELECT COUNT(*) AS n FROM matrix_intake WHERE lens = ?').bind(lens).first();
    const lr = await env.DB.prepare('SELECT data FROM app_settings WHERE k = ?').bind('matrix_last_' + lens).first();
    const last = lr ? JSON.parse(lr.data) : null;
    if ((!last || Date.now() - Date.parse(last.at) > 2 * 36e5) && ctx && ctx.waitUntil) ctx.waitUntil(matrixSweep(env, lens).catch(() => {}));
    return { lens, total: tot ? tot.n : 0, last, items: (rs.results || []).map(r => ({ ...r, links: JSON.parse(r.links || '[]') })) };
  }

  // Grey-literature drafts use the same design in their own table (gl_drafts): fields, extracted article and
  // Evidara-hosted upload URLs only; local file bytes never leave the device.
  if (seg[0] === 'xpdrafts' || seg[0] === 'gldrafts') {
    need(u);
    const GL = seg[0] === 'gldrafts', T = GL ? 'gl_drafts' : 'xp_drafts';
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS ${T} (user_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT, kind TEXT, data TEXT NOT NULL, saved_at TEXT NOT NULL, PRIMARY KEY (user_id, id))`).run();
    const did = seg[1] && /^[a-f0-9]{16,32}$/.test(seg[1]) ? seg[1] : null;
    if (!seg[1] && M === 'GET') {
      const rows = (await env.DB.prepare(`SELECT id, title, kind, saved_at AS savedAt, length(data) AS bytes FROM ${T} WHERE user_id = ?1 ORDER BY saved_at DESC LIMIT 200`).bind(u.id).all()).results;
      return { drafts: rows };
    }
    if (!did) fail(400, 'Bad draft id');
    if (M === 'GET') { const r = await env.DB.prepare(`SELECT data, saved_at FROM ${T} WHERE user_id = ?1 AND id = ?2`).bind(u.id, did).first(); if (!r) fail(404, 'Draft not found'); return { draft: JSON.parse(r.data), savedAt: r.saved_at }; }
    if (M === 'DELETE') { await env.DB.prepare(`DELETE FROM ${T} WHERE user_id = ?1 AND id = ?2`).bind(u.id, did).run(); return { ok: true }; }
    if (M === 'PUT') {
      await rate(env, (GL ? 'gldraft:' : 'xpdraft:') + u.id, 1500);
      const t = await req.text();
      if (t.length > 1.6e6) fail(413, GL ? 'This draft is too large to sync (over 1.6 MB of text). It stays saved on this device.' : 'This experiment is too large to sync (over 1.6 MB of text). Split it, or keep it on this device.');
      let d; try { d = JSON.parse(t || '{}').draft; } catch { fail(400, 'Bad JSON'); }
      if (!d || typeof d !== 'object' || (GL ? !d.st || typeof d.st !== 'object' : !Array.isArray(d.sections))) fail(400, GL ? 'Not a document draft' : 'Not an experiment');
      if (screenText(t)) fail(400, 'Possible patient identifiers found, so this was not synced. Remove them first.');
      const savedAt = /^\d{4}-\d\d-\d\dT/.test(String(d.savedAt || '')) ? String(d.savedAt).slice(0, 40) : now();
      const prev = await env.DB.prepare(`SELECT saved_at FROM ${T} WHERE user_id = ?1 AND id = ?2`).bind(u.id, did).first();
      if (prev && prev.saved_at > savedAt) return { ok: true, stale: true, savedAt: prev.saved_at };   // a newer copy from another device wins
      await env.DB.prepare(`INSERT INTO ${T} (user_id, id, title, kind, data, saved_at) VALUES (?1,?2,?3,?4,?5,?6)
        ON CONFLICT(user_id, id) DO UPDATE SET title=?3, kind=?4, data=?5, saved_at=?6`).bind(u.id, did, clip(d.title || '', 300), clip((GL ? d.type : d.kind) || '', 60), JSON.stringify({ ...d, id: did }), savedAt).run();
      return { ok: true, savedAt };
    }
    fail(405, 'Method not allowed');
  }
  if (p === '/posts/mine' && M === 'GET') { need(u); const rows = (await env.DB.prepare('SELECT id, track, title, status, note, article_id, created_at, published_at FROM posts WHERE user_id = ?1 ORDER BY created_at DESC').bind(u.id).all()).results; return { posts: rows }; }
  if (seg[0] === 'posts' && seg[1] && M === 'GET') {
    const r = await env.DB.prepare('SELECT * FROM posts WHERE id = ?1').bind(seg[1]).first();
    if (!r || (r.status !== 'published' && !(u && (can(u, 'submissions') || u.id === r.user_id)))) fail(404, 'Post not found');
    const evm = await env.DB.prepare('SELECT 1 FROM ev_marks WHERE target = ?1').bind('post:' + r.id).first();
    return { post: { ...JSON.parse(r.data), articleId: r.article_id || undefined, publishedAt: r.published_at, status: r.status, note: r.note, ev: !!evm } };
  }
  if (p === '/posts' && M === 'POST') {
    need(u, 'verified'); allowed(u, 'post');
    await rate(env, 'post:' + u.id, 10);
    const b = await body(16e6);
    const post = b.post || {};
    const all = [post.title, JSON.stringify(post.abstract || {}), JSON.stringify(post.experiment || {}), (post.sections || []).map(s => s.text).join(' '), post.personal, post.suggestions, post.institution, (post.keywords || []).join(' '), JSON.stringify(post.article || {})].join(' ');
    if (screenText(all)) fail(400, 'Possible patient identifiers found. Remove them before submitting.');
    if (!post.title || String(post.title).length < 10) fail(400, 'Title is required');
    const id = /^[a-f0-9]{16,32}$/.test(post.id || '') ? post.id : uid();
    const existing = await env.DB.prepare('SELECT user_id, status FROM posts WHERE id = ?1').bind(id).first();
    if (existing && existing.user_id !== u.id) fail(409, 'This post belongs to someone else');
    if (existing?.status === 'published') fail(409, 'Already published. Send a correction to the editor instead.');
    const images = [];
    for (const [i, im] of (post.images || []).slice(0, 12).entries()) {
      const src = String(im.src || '');
      images.push({ src: src.startsWith('data:') ? `${pubBase}/files/${await putDataUrl(env, `pub/posts/${id}/${i}-${uid().slice(0, 6)}`, rasterOnly(src), 3e6)}` : clip(src, 500), caption: clip(im.caption, 600), alt: clip(im.alt, 300) });
    }
    const track = ['evidara', 'greylit', 'experiment'].includes(post.track) ? post.track : 'community';
    let doc, article;
    if (track === 'greylit') {
      const durl = String(post.doc?.url || '');
      if (!durl.startsWith(`${pubBase}/files/pub/greylit/`)) fail(400, 'Attach the document (upload it first).');
      doc = { url: durl, name: clip(post.doc?.name || 'document', 200), size: Math.max(0, Number(post.doc?.size) || 0), mime: clip(post.doc?.mime || '', 120), link: clip(post.doc?.link || '', 500) };
      // Extracted, editable article content (optional). Figure/source URLs must be Evidara-hosted greylit files.
      // A chart's own numbers (categories x series), so the Analysis tab can compute from them. Numbers only.
      const chartData = d => { if (!d || typeof d !== 'object' || !Array.isArray(d.series)) return undefined;
        const cats = (Array.isArray(d.cats) ? d.cats : []).slice(0, 60).map(c => clip(String(c ?? ''), 80));
        const series = d.series.slice(0, 12).map(x => ({ name: clip(String(x?.name || ''), 80), values: (Array.isArray(x?.values) ? x.values : []).slice(0, 60).map(v => { const n = Number(v); return Number.isFinite(n) ? n : null; }) })).filter(x => x.values.some(v => v !== null));
        return series.length ? { type: clip(String(d.type || 'column'), 16), title: clip(String(d.title || ''), 160), cats, series } : undefined; };
      const a = post.article || null;
      if (a && typeof a === 'object') {
        const figPfx = `${pubBase}/files/pub/greylit/`;
        article = {
          abstract: clip(a.abstract || '', 20000),
          body: (Array.isArray(a.body) ? a.body : []).slice(0, 200).map(s => ({ heading: clip(s.heading || '', 300), text: clip(s.text || '', 80000) })).filter(s => s.text || s.heading),
          figures: (Array.isArray(a.figures) ? a.figures : []).slice(0, 80).map(f => ({ url: String(f.url || ''), caption: clip(f.caption || '', 600), data: chartData(f.data) })).filter(f => f.url.startsWith(figPfx)),
          tables: (Array.isArray(a.tables) ? a.tables : []).slice(0, 60).map(t => ({ html: clip(t.html || '', 40000), caption: clip(t.caption || '', 600) })).filter(t => t.html),
          supplementary: (Array.isArray(a.supplementary) ? a.supplementary : []).slice(0, 60).map(s => ({ title: clip(s.title || '', 300), kind: clip(s.kind || 'appendix', 40), text: clip(s.text || '', 120000) })).filter(s => s.text || s.title),
          review: a.review && typeof a.review === 'object' ? a.review : undefined,
          kind: clip(a.kind || '', 10), pages: Math.max(0, Number(a.pages) || 0),
        };
      }
    }
    // Named supplementary attachments (any format, uploaded by this member through /pubsupp).
    const attPfx = `${pubBase}/files/pub/gls/${u.id}/`;
    const attachments = track !== 'greylit' ? undefined : (Array.isArray(post.attachments) ? post.attachments : []).slice(0, 20)
      .map(x => ({ url: String(x?.url || ''), label: clip(x?.label || '', 200), name: clip(x?.name || '', 200), size: Math.max(0, Number(x?.size) || 0), mime: clip(x?.mime || '', 120), note: clip(x?.note || '', 600) }))
      .filter(x => x.url.startsWith(attPfx));
    // Experiment Lab write-up (track 'experiment'): structured, text-only apart from media this member uploaded via /pubsupp.
    let experiment;
    if (track === 'experiment') {
      const x = post.experiment && typeof post.experiment === 'object' ? post.experiment : {};
      const S = (v, n) => clip(String(v ?? ''), n), A = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
      const one = (v, list, d) => list.includes(v) ? v : d;
      const D = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : '';
      const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
      const spec = d => { if (!d || typeof d !== 'object') return undefined;
        const cats = A(d.cats, 80).map(c => S(c, 80));
        return { type: S(d.type || 'column', 16), title: S(d.title, 160), cats, series: A(d.series, 12).map(se => ({ name: S(se?.name, 80), values: A(se?.values, 80).map(num) })) }; };
      const item = it => { if (!it || typeof it !== 'object') return null;
        const type = one(it.type, ['table', 'image', 'audio', 'video', 'doc', 'link', 'note'], null); if (!type) return null;
        const base = { id: S(it.id, 40), type, caption: S(it.caption, 300), note: S(it.note, 4000), stance: one(it.stance, ['context', 'supports', 'contradicts'], 'context') };
        if (type === 'table') return { ...base, spec: spec(it.spec) };
        if (type === 'note') return { ...base, text: S(it.text, 8000) };
        if (type === 'link') { const u = S(it.url, 600); return /^https?:\/\//i.test(u) ? { ...base, url: u } : null; }
        const u = String(it.url || ''); if (!u.startsWith(attPfx)) return null;
        return { ...base, url: u, name: S(it.name, 200), mime: S(it.mime, 120), size: Math.max(0, Number(it.size) || 0) }; };
      experiment = {
        kind: one(x.kind, ['hypo', 'case', 'guideline', 'nof1', 'qi', 'protocol', 'custom'], 'custom'), question: S(x.question, 2000), hypothesis: S(x.hypothesis, 2000), summary: S(x.summary, 4000),
        tags: A(x.tags, 12).map(t => S(t, 60)), index: Math.max(0, Math.min(100, Math.round(Number(x.index) || 0))),
        time: { start: D(x.time?.start), end: D(x.time?.end), milestones: A(x.time?.milestones, 40).map(m => ({ id: S(m?.id, 40), label: S(m?.label, 200), date: D(m?.date), to: D(m?.to), done: !!m?.done })) },
        sections: A(x.sections, 40).map(s => ({ id: S(s?.id, 40), key: S(s?.key, 40), title: S(s?.title, 200), body: S(s?.body, 40000), hl: one(s?.hl, ['', 'key', 'idea', 'doubt', 'evidence', 'ok'], ''),
          status: one(s?.status, ['draft', 'testing', 'supported', 'refuted', 'revised'], 'draft'),
          why: Object.fromEntries(['just', 'reason', 'thought', 'explain', 'journey'].map(k => [k, S(s?.why?.[k], 6000)]).filter(([, v]) => v)),
          items: A(s?.items, 40).map(item).filter(Boolean) })),
        tests: A(x.tests, 20).map(t => ({ id: S(t?.id, 40), name: S(t?.name, 200), design: one(t?.design, ['two', 'paired', 'one', 'prop'], 'two'), dir: one(t?.dir, ['higher', 'lower', 'different'], 'different'),
          alpha: [0.01, 0.05, 0.1].includes(Number(t?.alpha)) ? Number(t.alpha) : 0.05, aLabel: S(t?.aLabel, 80), bLabel: S(t?.bLabel, 80), a: S(t?.a, 20000), b: S(t?.b, 20000), mu: S(t?.mu, 40), prediction: S(t?.prediction, 2000), notes: S(t?.notes, 4000) })),
        refs: A(x.refs, 80).map(r => ({ id: S(r?.id, 40), value: S(r?.value, 600), title: S(r?.title, 600), stance: one(r?.stance, ['context', 'supports', 'contradicts'], 'context'), note: S(r?.note, 2000) })),
        rigor: Object.fromEntries(['question', 'compare', 'prestated', 'measure', 'bias', 'size', 'ethics', 'limits'].map(k => [k, { on: !!x.rigor?.[k]?.on, note: S(x.rigor?.[k]?.note, 400) }])),
        log: A(x.log, 200).map(e => ({ id: S(e?.id, 40), at: S(e?.at, 40), tag: one(e?.tag, ['observation', 'decision', 'problem', 'idea', 'data'], 'observation'), text: S(e?.text, 4000) })),
      };
      if (experiment.sections.filter(s => s.body.trim().length >= 40).length < 2) fail(400, 'Write at least two sections before submitting.');
    }
    const ab = post.abstract && typeof post.abstract === 'object' ? post.abstract : {};
    const abstract = { ...ab, summary: clip(ab.summary || '', 20000), parts: (Array.isArray(ab.parts) ? ab.parts : []).slice(0, 12).map(x => ({ label: clip(x?.label || '', 80), text: clip(x?.text || '', 8000) })).filter(x => x.text) };
    const clean = { ...post, id, track, doc, article, images, abstract, attachments, experiment, authors: (post.authors || []).slice(0, 30), status: 'submitted', submittedBy: u.profile?.member_id || '' };
    await env.DB.prepare(`INSERT INTO posts (id, user_id, track, status, title, domain, data, report, created_at) VALUES (?1,?2,?3,'submitted',?4,?5,?6,?7,?8)
      ON CONFLICT(id) DO UPDATE SET track=?3, status='submitted', title=?4, domain=?5, data=?6, report=?7, note=NULL`)
      .bind(id, u.id, track, clip(post.title, 300), DOMAINS.includes(post.domain) ? post.domain : 'CARD', JSON.stringify(clean), JSON.stringify(b.report || {}), now()).run();
    return { id, status: 'submitted' };
  }

  // admin
  if (seg[0] === 'admin') {
    need(u, 'admin');
    if (p === '/admin/queue' && M === 'GET') {
      const v = !can(u, 'verify') ? [] : (await env.DB.prepare(`SELECT v.*, u.email FROM verifications v JOIN users u ON u.id = v.user_id WHERE v.status = 'pending' ORDER BY v.created_at`).all()).results.map(r => ({ ...r, data: JSON.parse(r.data), docs: JSON.parse(r.docs) }));
      const ps = !can(u, 'submissions') ? [] : (await env.DB.prepare(`SELECT p.id, p.track, p.title, p.data, p.report, p.created_at, u.email FROM posts p JOIN users u ON u.id = p.user_id WHERE p.status = 'submitted' ORDER BY p.created_at`).all()).results.map(r => ({ ...r, data: JSON.parse(r.data), report: JSON.parse(r.report || '{}') }));
      return { verifications: v, posts: ps };
    }
    if (p === '/admin/me' && M === 'GET') return { perms: u.perms, owner: u.owner, all: PERMS, features: FEATURES };
    const findUser = async who => {
      who = String(who || '').trim();
      if (/@/.test(who)) return env.DB.prepare('SELECT u.*, p.member_id FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.email = ?1').bind(who.toLowerCase()).first();
      if (/^[A-Z]{4}-[0-9A-Z]{6}$/i.test(who)) return env.DB.prepare('SELECT u.*, p.member_id FROM users u JOIN profiles p ON p.user_id = u.id WHERE p.member_id = ?1').bind(who.toUpperCase()).first();
      return env.DB.prepare('SELECT u.*, p.member_id FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?1').bind(who).first();
    };
    // Only an owner can act on another admin; nobody can act on an owner or themselves.
    const guardTarget = t => {
      if (!t) fail(404, 'Member not found');
      if (t.id === u.id) fail(400, 'You cannot do this to your own account');
      if (t.role === 'admin') fail(403, 'Owner accounts cannot be restricted or removed here');
    };
    const isGrantee = async t => !!(await env.DB.prepare('SELECT 1 FROM admin_grants WHERE email = ?1').bind(t.email).first());
    if (p === '/admin/admins' && M === 'GET') {
      needPerm(u, 'admins');
      const owners = (await env.DB.prepare(`SELECT u.email, u.name, p.member_id FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.role = 'admin'`).all()).results;
      const grants = (await env.DB.prepare('SELECT g.email, g.perms, g.title, g.granted_by, g.at, p.member_id, COALESCE(p.name, us.name) AS name FROM admin_grants g LEFT JOIN users us ON us.email = g.email LEFT JOIN profiles p ON p.user_id = us.id ORDER BY g.at DESC').all()).results;
      return { owners, admins: grants.map(g => ({ ...g, perms: JSON.parse(g.perms || '[]') })), all: PERMS };
    }
    if (p === '/admin/admins' && M === 'POST') {
      needPerm(u, 'admins');
      const b = await body();
      const who = String(b.who || '').trim();
      let email = null;
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(who)) email = who.toLowerCase();
      else { const t = await findUser(who); if (!t) fail(404, 'No member with that Evidara ID'); email = t.email; }
      const perms = [...new Set((Array.isArray(b.perms) ? b.perms : []).filter(x => PERMS.includes(x)))];
      if (!perms.length) fail(400, 'Choose at least one permission');
      if (perms.includes('admins') && !u.owner) fail(403, 'Only an owner can give the "admins" permission');
      const owners = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(x => x.trim());
      if (owners.includes(email)) fail(400, 'That person is already an owner');
      if (email === u.email) fail(400, 'You cannot change your own permissions');
      await env.DB.prepare('INSERT INTO admin_grants (email, perms, title, granted_by, at) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(email) DO UPDATE SET perms = ?2, title = ?3, granted_by = ?4, at = ?5')
        .bind(email, JSON.stringify(perms), clip(b.title, 80), u.email, now()).run();
      const t = await findUser(email); if (t) await notifyUser(t.id, 'admin', `You were given Evidara admin access (${perms.join(', ')})${b.title ? ' as ' + clip(b.title, 80) : ''}. The Admin button is next to your profile.`);
      return { ok: true, email, perms };
    }
    if (seg[1] === 'admins' && seg[2] && M === 'DELETE') {
      needPerm(u, 'admins');
      const email = seg[2].toLowerCase();
      const g = await env.DB.prepare('SELECT perms FROM admin_grants WHERE email = ?1').bind(email).first(); if (!g) fail(404, 'Not an admin');
      if (JSON.parse(g.perms).includes('admins') && !u.owner) fail(403, 'Only an owner can remove an admin manager');
      await env.DB.prepare('DELETE FROM admin_grants WHERE email = ?1').bind(email).run();
      const t = await findUser(email); if (t) await notifyUser(t.id, 'admin', 'Your Evidara admin access was removed.');
      return { ok: true };
    }
    // (page rules and premium members sit after findUser, which they use)
    // ---- AI quality: scores per answer, where answers fall short, filter settings, and a checker for any answer.
    if (p === '/admin/aiq' && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 30));
      const since = new Date(Date.now() - days * 864e5).toISOString();
      let rows = [];
      try { rows = (await env.DB.prepare('SELECT at, route, mode, intent, engine, score, score0, retried, failed, words, question FROM ai_quality WHERE at >= ?1 ORDER BY at DESC LIMIT 5000').bind(since).all()).results || []; } catch { rows = []; }
      for (const r of rows) { try { r.failed = JSON.parse(r.failed || '[]'); } catch { r.failed = []; } }
      const avg = rs => rs.length ? Math.round(rs.reduce((s, r) => s + r.score, 0) / rs.length) : null;
      const group = k => Object.entries(rows.reduce((m, r) => ((m[r[k]] ||= []).push(r), m), {})).map(([key, rs]) => ({ key, n: rs.length, avg: avg(rs), low: rs.filter(r => r.score < 60).length })).sort((a, b) => b.n - a.n);
      const fails = {}; for (const r of rows) for (const f of r.failed) fails[f] = (fails[f] || 0) + 1;
      const byDay = Object.entries(rows.reduce((m, r) => ((m[r.at.slice(0, 10)] ||= []).push(r), m), {})).map(([d, rs]) => ({ d, n: rs.length, avg: avg(rs) })).sort((a, b) => a.d < b.d ? -1 : 1);
      const ret = rows.filter(r => r.retried);
      return {
        days, n: rows.length, avg: avg(rows), low: rows.filter(r => r.score < 60).length,
        retried: { n: ret.length, gain: ret.length ? Math.round(ret.reduce((s, r) => s + (r.score - r.score0), 0) / ret.length) : 0, improved: ret.filter(r => r.score > r.score0).length },
        byEngine: group('engine'), byIntent: group('intent'), byRoute: group('route'), byDay,
        fails: Object.entries(fails).map(([id, n]) => ({ id, label: QF.CHECKS[id]?.label || id, n, pct: Math.round(100 * n / rows.length) })).sort((a, b) => b.n - a.n),
        lowest: rows.filter(r => r.score < 70).sort((a, b) => a.score - b.score).slice(0, 15).map(r => ({ at: r.at, intent: r.intent, engine: r.engine, score: r.score, score0: r.score0, retried: !!r.retried, failed: r.failed, question: r.question })),
        suggestions: QF.suggest(rows),
        config: await qfConfig(env),
        intents: QF.INTENTS.map(x => ({ id: x.id, label: x.label, sections: x.sections, rule: x.rule, checks: x.checks.map(c => ({ id: c, label: QF.CHECKS[c].label })), pattern: x.re ? x.re.source : '' })),
        checks: Object.entries(QF.CHECKS).map(([id, c]) => ({ id, label: c.label, w: c.w, fix: c.fix })),
      };
    }
    if (p === '/admin/aiq/config' && (M === 'PUT' || M === 'POST')) {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const b = await body(40000);
      const intents = {};
      for (const it of QF.INTENTS) { const o = (b.intents || {})[it.id] || {}; const extra = clip(String(o.extra || ''), 800).trim(); if (extra && screenText(extra)) fail(400, 'Remove patient-identifying details'); intents[it.id] = { on: o.on !== false, extra }; }
      const cfg = { on: b.on !== false, retry: b.retry !== false, threshold: Math.max(0, Math.min(100, Math.round(Number(b.threshold ?? 60)))), intents };
      await putSetting(env, 'aifilter', cfg);
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(uid(), u.email, 'ai-filter', 'aifilter', `on=${cfg.on} retry=${cfg.retry} threshold=${cfg.threshold}`, now()).run().catch(() => {});
      return { ok: true, config: QF.config(cfg) };
    }
    if (p === '/admin/aiq/check' && M === 'POST') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const b = await body(60000);
      const question = clip(String(b.question || ''), 800).trim(); if (question.length < 3) fail(400, 'Type a question');
      const cfg = await qfConfig(env); const intent = QF.INTENTS.some(x => x.id === b.intent) ? b.intent : QF.classify(question, cfg);
      const mode = ['study', 'review', 'chat'].includes(b.mode) ? b.mode : 'answer';
      const out = { intent, brief: QF.brief(intent, cfg, mode).trim(), keyTerms: QF.keyTerms(question) };
      const answer = clip(String(b.answer || ''), 40000);
      if (answer.trim()) out.score = QF.score(answer, { question, intent, mode, nSources: Math.max(0, Math.min(50, Number(b.sources) || 0)), words: Math.max(0, Math.min(3000, Number(b.words) || 0)), citations: !!b.citations });
      return out;
    }
    if ((p === '/admin/aiq/log' && M === 'DELETE') || (p === '/admin/aiq/reset' && M === 'POST')) {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const r = await aiqSave(env, { by: u.email });
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(uid(), u.email, 'ai-quality-reset', r.label || 'empty', `saved ${r.n} rows`, now()).run().catch(() => {});
      return { ok: true, ...r };
    }
    if (p === '/admin/aiq/saves' && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      try { return { saves: ((await env.DB.prepare('SELECT id, label, at, by_who AS byWho, n, avg, first_at AS firstAt, last_at AS lastAt, summary FROM ai_quality_saves ORDER BY at DESC LIMIT 120').all()).results || []).map(r => ({ ...r, summary: JSON.parse(r.summary || '{}') })) }; }
      catch { return { saves: [] }; }
    }
    if (seg[0] === 'admin' && seg[1] === 'aiq' && seg[2] === 'saves' && seg[3] && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const r = await env.DB.prepare('SELECT r2_key, rows FROM ai_quality_saves WHERE id = ?1').bind(seg[3]).first().catch(() => null);
      if (!r) fail(404, 'Saved log not found');
      if (r.rows) return JSON.parse(r.rows);
      const o = r.r2_key && env.FILES ? await env.FILES.get(r.r2_key) : null; if (!o) fail(404, 'Saved file is missing');
      return JSON.parse(await o.text());
    }
    if (p === '/admin/aiq/export' && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      let rows = []; try { rows = (await env.DB.prepare('SELECT at, route, mode, intent, engine, score, score0, retried, failed, words, question FROM ai_quality ORDER BY at').all()).results || []; } catch {}
      return { label: 'current', exportedAt: now(), n: rows.length, rows: rows.map(r => ({ ...r, failed: (() => { try { return JSON.parse(r.failed || '[]'); } catch { return []; } })() })) };
    }
    if (p === '/admin/pages' && (M === 'PUT' || M === 'POST')) {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const b = await body();
      const keys = v => [...new Set((Array.isArray(v) ? v : []).map(x => String(x || '').trim().toLowerCase()).filter(x => /^[a-z0-9-]{1,40}$/.test(x) && !PAGE_LOCKED.includes(x)))].slice(0, 80);
      const v = { hidden: keys(b.hidden), premium: keys(b.premium).filter(x => !keys(b.hidden).includes(x)), message: clip(String(b.message || ''), 300) };
      await putSetting(env, 'pages', v);
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(uid(), u.email, 'pages', 'site', JSON.stringify(v).slice(0, 900), now()).run().catch(() => {});
      return { ok: true, ...v };
    }
    if (p === '/admin/ai-credits' && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      await ensureSpend(env); const s = await credSettings(env), month = now().slice(0, 7);
      const m = await env.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(points),0) pts, COALESCE(SUM(usd),0) usd, COUNT(DISTINCT user_id) people FROM credit_spend WHERE at >= ?1').bind(month).first();
      return { ...s, month, used: { writes: m.n, credits: m.pts, usd: Math.round(m.usd * 100) / 100, people: m.people }, claude: !!env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now()), claudeNote: globalThis.__claudeDownUntil > Date.now() ? globalThis.__claudeLastError || '' : '', key: !!env.ANTHROPIC_API_KEY };
    }
    if (p === '/admin/ai-credits' && M === 'PUT') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const b = await body(); const n = (v, lo, hi, d) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x * 100) / 100)) : d; };
      const v = { on: !!b.on, monthlyUsd: n(b.monthlyUsd, 0, 5000, CRED_DEF.monthlyUsd), perSection: n(b.perSection, 1, 500, CRED_DEF.perSection), perAnswer: n(b.perAnswer, 1, 500, CRED_DEF.perAnswer), perDay: n(b.perDay, 0, 200, CRED_DEF.perDay) };
      await putSetting(env, 'aiCredits', v);
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(uid(), u.email, 'ai-credits', 'site', JSON.stringify(v), now()).run().catch(() => {});
      return { ok: true, ...v };
    }
    if (p === '/admin/premium' && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const pr = await appSetting(env, 'premium', { members: [] }); return { members: pr.members || [] };
    }
    if (p === '/admin/premium' && M === 'POST') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const b = await body(); const pr = await appSetting(env, 'premium', { members: [] }); let members = (pr.members || []).filter(m => m && m.id);
      const t = await findUser(b.who);
      if (!t) fail(404, 'Member not found: use their Evidara ID or email');
      members = members.filter(m => m.id !== t.id);
      if (b.on !== false) members.unshift({ id: t.id, mid: t.member_id || '', name: clip(String(t.name || ''), 80), at: now(), by: u.email });
      await putSetting(env, 'premium', { members: members.slice(0, 5000) });
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(uid(), u.email, b.on === false ? 'premium-off' : 'premium-on', t.email, t.member_id || '', now()).run().catch(() => {});
      return { ok: true, members };
    }
    if (p === '/admin/restrict' && M === 'POST') {
      needPerm(u, 'moderate');
      const b = await body();
      const scope = Array.isArray(b.scope) && b.scope.includes('all') ? ['all'] : [...new Set((b.scope || []).filter(x => FEATURES.includes(x)))];
      if (!scope.length) fail(400, 'Choose what to restrict');
      const reason = clip(b.reason, 1000).trim(); if (reason.length < 5) fail(400, 'Give the member a reason');
      const days = Math.max(0, Math.min(3650, Number(b.days) || 0));
      const until = days ? new Date(Date.now() + days * 864e5).toISOString() : null;
      const out = [];
      for (const who of (Array.isArray(b.users) ? b.users : [b.user]).slice(0, 200)) {
        const t = await findUser(who); try { guardTarget(t); } catch (e) { out.push({ who, error: e.message }); continue; }
        if (!u.owner && await isGrantee(t)) { out.push({ who, error: 'Only an owner can restrict an admin' }); continue; }
        await env.DB.prepare('INSERT INTO restrictions (user_id, scope, reason, until, by_email, at) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(user_id) DO UPDATE SET scope = ?2, reason = ?3, until = ?4, by_email = ?5, at = ?6')
          .bind(t.id, JSON.stringify(scope), reason, until, u.email, now()).run();
        if (scope.includes('all')) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(t.id).run();
        await notifyUser(t.id, 'restricted', `Your account is restricted from ${scope.includes('all') ? 'everything except reading and appeals' : scope.map(x => FEATURE_LABEL[x]).join(', ')}${until ? ' until ' + until.slice(0, 10) : ''}. Reason: ${reason}`);
        await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(uid(), u.email, 'restrict', t.id, JSON.stringify({ scope, reason, until }), now()).run();
        out.push({ who, ok: true });
      }
      return { results: out };
    }
    if (seg[1] === 'restrict' && seg[2] && M === 'DELETE') {
      needPerm(u, 'moderate');
      const t = await findUser(seg[2]); if (!t) fail(404, 'Member not found');
      await env.DB.prepare('DELETE FROM restrictions WHERE user_id = ?1').bind(t.id).run();
      await notifyUser(t.id, 'restored', 'The restriction on your account was lifted. Thank you for your patience.');
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(uid(), u.email, 'lift', t.id, '{}', now()).run();
      return { ok: true };
    }
    if (p === '/admin/delete-account' && M === 'POST') {
      needPerm(u, 'moderate');
      const b = await body();
      const reason = clip(b.reason, 1000).trim(); if (reason.length < 5) fail(400, 'Give the member a reason');
      const t = await findUser(b.user); guardTarget(t);
      if (!u.owner && await isGrantee(t)) fail(403, 'Only an owner can remove an admin');
      const id = t.id;
      // Owner's policy: published grey literature and experiments keep their citable Evidara IDs and stay public,
      // de-attributed (the deleted member's author entry is anonymised). Unpublished submissions are deleted.
      const mid = String(t.member_id || '').toUpperCase();
      const pubs = (await env.DB.prepare(`SELECT id, data FROM posts WHERE user_id = ?1 AND status = 'published'`).bind(id).all()).results || [];
      const keepFiles = pubs.map(r => r.data || '').join(' ');
      for (const r of pubs) {
        let d; try { d = JSON.parse(r.data || '{}'); } catch { continue; }
        d.authors = (d.authors || []).map(a => a && mid && String(a.memberId || '').toUpperCase() === mid
          ? { name: 'Author (account deleted)', memberId: '', orcid: '', affiliation: '', roles: a.roles || [], corresponding: false } : a);
        if (String(d.submittedBy || '').toUpperCase() === mid) d.submittedBy = '';
        d.deattributed = now();
        await env.DB.prepare(`UPDATE posts SET data = ?2, user_id = 'deleted-account' WHERE id = ?1`).bind(r.id, JSON.stringify(d)).run();
      }
      // Files: collect keys that depend on rows about to be deleted, then purge after the rows are gone.
      const ids = async (q) => { try { return ((await env.DB.prepare(q).bind(id).all()).results || []).map(x => x.id); } catch { return []; } };
      const mpIds = await ids('SELECT id FROM mposts WHERE user_id = ?1');
      const vfIds = await ids('SELECT id FROM verifications WHERE user_id = ?1');
      const msgIds = (await ids(`SELECT id FROM messages WHERE pair LIKE ?1 || ':%' OR pair LIKE '%:' || ?1`)).slice(0, 500);
      let vidKeys = []; try { vidKeys = ((await env.DB.prepare('SELECT r2_key FROM videos WHERE user_id = ?1').bind(id).all()).results || []).map(x => x.r2_key).filter(Boolean); } catch {}
      await env.DB.prepare(`DELETE FROM posts WHERE user_id = ?1 AND status != 'published'`).bind(id).run();
      // Tables created on demand may not exist yet, so each is cleared on its own.
      for (const q of ['DELETE FROM reflections WHERE user_id = ?1', 'DELETE FROM annotations WHERE user_id = ?1', 'DELETE FROM walkthroughs WHERE user_id = ?1',
        'DELETE FROM study_review_votes WHERE user_id = ?1', 'DELETE FROM study_reviews WHERE user_id = ?1', 'DELETE FROM greylit_reviews WHERE user_id = ?1',
        'DELETE FROM quiz_sets WHERE user_id = ?1', 'DELETE FROM ai_cache WHERE user_id = ?1', 'DELETE FROM ai_quality WHERE user_id = ?1', 'DELETE FROM rec_items WHERE user_id = ?1', 'DELETE FROM rec_sets WHERE user_id = ?1', 'DELETE FROM credit_spend WHERE user_id = ?1', 'DELETE FROM reports WHERE reporter = ?1'])
        { try { await env.DB.prepare(q).bind(id).run(); } catch { /* table not created yet */ } }
      const stmts = [
        'DELETE FROM sessions WHERE user_id = ?1', 'DELETE FROM profiles WHERE user_id = ?1', 'DELETE FROM profile_ext WHERE user_id = ?1', 'DELETE FROM profile_cv WHERE user_id = ?1',
        'DELETE FROM profile_history WHERE user_id = ?1', 'DELETE FROM privacy WHERE user_id = ?1', 'DELETE FROM library WHERE user_id = ?1', 'DELETE FROM likes WHERE user_id = ?1',
        'DELETE FROM follows WHERE user_id = ?1', 'DELETE FROM credits WHERE user_id = ?1', 'DELETE FROM terms_accept WHERE user_id = ?1', 'DELETE FROM restrictions WHERE user_id = ?1',
        'DELETE FROM verifications WHERE user_id = ?1', 'DELETE FROM tickets WHERE user_id = ?1', 'DELETE FROM connections WHERE from_user = ?1 OR to_user = ?1',
        `DELETE FROM msg_attach WHERE message_id IN (SELECT id FROM messages WHERE pair LIKE ?1 || ':%' OR pair LIKE '%:' || ?1)`, `DELETE FROM messages WHERE pair LIKE ?1 || ':%' OR pair LIKE '%:' || ?1`,
        'UPDATE mposts SET deleted = 1, caption = NULL, media = \'[]\', music = NULL WHERE user_id = ?1', 'UPDATE comments SET deleted = 1 WHERE user_id = ?1', 'UPDATE videos SET removed = 1 WHERE user_id = ?1',
        'DELETE FROM users WHERE id = ?1'];
      await env.DB.batch(stmts.map(q => env.DB.prepare(q).bind(id)));
      await env.DB.prepare('DELETE FROM admin_grants WHERE email = ?1').bind(t.email).run();
      let filesRemoved = 0;
      try {
        for (const pfx of [`reflect/${id}/`, `walk/${id}/`, `priv/rec/${id}/`, `pub/avatars/${id}-`, `pub/mposts/up/${id}/`, `pub/gls/${id}/`,
          ...mpIds.map(x => `pub/mposts/${x}/`), ...vfIds.map(x => `priv/verif/${x}/`), ...msgIds.map(x => `msg/${x}/`)]) filesRemoved += await r2Purge(env, pfx);
        filesRemoved += await r2Purge(env, `pub/greylit/${id}/`, k => keepFiles.includes(k));
        if (env.FILES && vidKeys.length) { await env.FILES.delete(vidKeys.slice(0, 1000)); filesRemoved += Math.min(1000, vidKeys.length); }
      } catch { /* rows are already gone; a failed file purge is logged below */ }
      await env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,?5,0,?6)').bind(uid(), t.email, 'deleted', reason, b.block ? 1 : 0, now()).run();
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(uid(), u.email, 'delete', t.email, JSON.stringify({ reason, block: !!b.block, memberId: t.member_id, deattributed: pubs.length, filesRemoved }), now()).run();
      return { ok: true, blocked: !!b.block, deattributed: pubs.length, filesRemoved };
    }
    if (p === '/admin/notify' && M === 'POST') {
      needPerm(u, 'moderate', 'members');
      const b = await body();
      const text = clip(b.text, 1500).trim(); if (text.length < 5) fail(400, 'Write the message');
      let ids;
      if (b.all) ids = (await env.DB.prepare('SELECT id FROM users').all()).results.map(r => r.id);
      else { ids = []; for (const who of (b.users || []).slice(0, 500)) { const t = await findUser(who); if (t) ids.push(t.id); } }
      for (const id of ids) await notifyUser(id, 'message', text);
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(uid(), u.email, 'notify', b.all ? 'all' : ids.length + ' members', JSON.stringify({ text }), now()).run();
      return { sent: ids.length };
    }
    if (p === '/admin/hide' && M === 'POST') {
      needPerm(u, 'moderate');
      const b = await body();
      const reason = clip(b.reason, 500).trim() || 'It did not follow the Evidara community rules.';
      const out = [];
      for (const tg of (b.targets || []).slice(0, 100)) {
        const m = String(tg).match(/^(mp|comment|video):([a-f0-9]{16,32})$/); if (!m) { out.push({ target: tg, error: 'Bad target' }); continue; }
        const [tbl, flag] = m[1] === 'mp' ? ['mposts', 'deleted'] : m[1] === 'comment' ? ['comments', 'deleted'] : ['videos', 'removed'];
        const row = await env.DB.prepare(`SELECT user_id FROM ${tbl} WHERE id = ?1`).bind(m[2]).first(); if (!row) { out.push({ target: tg, error: 'Not found' }); continue; }
        await env.DB.prepare(`UPDATE ${tbl} SET ${flag} = 1 WHERE id = ?1`).bind(m[2]).run();
        await notifyUser(row.user_id, 'content', `An admin removed your ${m[1] === 'mp' ? 'post' : m[1]}. Reason: ${reason}`);
        out.push({ target: tg, ok: true });
      }
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1,?2,?3,?4,?5,?6)').bind(uid(), u.email, 'hide', String(out.length), JSON.stringify({ reason, targets: b.targets }), now()).run();
      return { results: out };
    }
    if (p === '/admin/tickets' && M === 'GET') {
      needPerm(u, 'reports');
      const st = url.searchParams.get('status') || 'open';
      const rows = (await env.DB.prepare(`SELECT t.*, us.email, p.member_id, COALESCE(p.name, us.name) AS name FROM tickets t LEFT JOIN users us ON us.id = t.user_id LEFT JOIN profiles p ON p.user_id = t.user_id WHERE t.status = ?1 ORDER BY t.created_at DESC LIMIT 200`).bind(st).all()).results;
      return { tickets: rows };
    }
    if (seg[1] === 'tickets' && seg[2] && M === 'POST') {
      needPerm(u, 'reports');
      const b = await body();
      const t = await env.DB.prepare('SELECT user_id FROM tickets WHERE id = ?1').bind(seg[2]).first(); if (!t) fail(404, 'Not found');
      const status = ['open', 'closed'].includes(b.status) ? b.status : 'closed';
      await env.DB.prepare('UPDATE tickets SET status = ?2, reply = COALESCE(NULLIF(?3, \'\'), reply), replied_at = ?4, replied_by = ?5 WHERE id = ?1').bind(seg[2], status, clip(b.reply, 2000), now(), u.email).run();
      if (b.reply) await notifyUser(t.user_id, 'reply', `Evidara replied to your report: ${clip(b.reply, 1200)}`);
      return { ok: true };
    }
    if (p === '/admin/log' && M === 'GET') {
      needPerm(u, 'moderate', 'admins');
      return { log: (await env.DB.prepare('SELECT admin_email, action, target, detail, at FROM mod_log ORDER BY at DESC LIMIT 200').all()).results.map(r => ({ ...r, detail: JSON.parse(r.detail || '{}') })) };
    }
    if (p === '/admin/analytics' && M === 'GET') {
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 30));
      const since = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
      return { ...(await analyticsData(env, since, days)), trackingFrom: (await appSetting(env, 'statsReset', {})).from || null };
    }
    if (p === '/admin/analytics/reset' && M === 'POST') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const r = await statsSaveReset(env, { by: u.email });
      await env.DB.prepare('INSERT INTO mod_log (id, admin_email, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(uid(), u.email, 'tracking-reset', r.label || 'empty', r.saved ? `saved ${r.from} to ${r.to}` : 'nothing to save', now()).run().catch(() => {});
      return { ok: true, ...r };
    }
    if (p === '/admin/analytics/saves' && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      try { return { saves: (await env.DB.prepare('SELECT id, label, at, by_who AS byWho, from_day AS fromDay, to_day AS toDay FROM stats_saves ORDER BY at DESC LIMIT 60').all()).results || [] }; } catch { return { saves: [] }; }
    }
    if (seg[0] === 'admin' && seg[1] === 'analytics' && seg[2] === 'saves' && seg[3] && M === 'GET') {
      if (!can(u, 'admins')) fail(403, 'You need the Admins & roles permission');
      const r = await env.DB.prepare('SELECT label, from_day, to_day, data FROM stats_saves WHERE id = ?1').bind(seg[3]).first().catch(() => null);
      if (!r) fail(404, 'Saved report not found');
      return { label: r.label, from: r.from_day, to: r.to_day, ...JSON.parse(r.data) };
    }
    if (p === '/admin/stats' && M === 'GET') {
      const one = async sql => (await env.DB.prepare(sql).first())?.n || 0;
      return { users: await one('SELECT COUNT(*) n FROM users'), verified: await one('SELECT COUNT(*) n FROM profiles WHERE verified = 1'), published: await one(`SELECT COUNT(*) n FROM posts WHERE status = 'published'`),
        pendingVerifications: await one(`SELECT COUNT(*) n FROM verifications WHERE status = 'pending'`), pendingPosts: await one(`SELECT COUNT(*) n FROM posts WHERE status = 'submitted'`), comments: await one('SELECT COUNT(*) n FROM comments WHERE deleted = 0'), messages: await one('SELECT COUNT(*) n FROM messages'), openReports: await one(`SELECT COUNT(*) n FROM reports WHERE status = 'open'`), openTickets: await one(`SELECT COUNT(*) n FROM tickets WHERE status = 'open'`), restricted: await one('SELECT COUNT(*) n FROM restrictions'), videos: await one('SELECT COUNT(*) n FROM videos WHERE removed = 0') };
    }
    if (p === '/admin/file' && M === 'GET') {
      needPerm(u, 'verify');
      const key = url.searchParams.get('key') || '';
      if (!key.startsWith('priv/')) fail(400, 'Bad key');
      const obj = await getFile(env, key); if (!obj) fail(404, 'Not found');
      return new Response(obj.body, { headers: { 'Content-Type': obj.mime || 'application/octet-stream', 'Cache-Control': 'private, no-store' } });
    }
    if (p === '/admin/members' && M === 'GET') {
      needPerm(u, 'members', 'moderate');
      const rows = (await env.DB.prepare(`SELECT u.id, u.email, u.name AS uname, u.role, u.created_at, r.scope AS r_scope, r.reason AS r_reason, r.until AS r_until, g.perms AS g_perms, p.member_id, p.name, p.role_title, p.institution, p.domain, p.verified, p.listed, p.updated_at, x.avatar, x.headline,
        (SELECT COUNT(*) FROM mposts m WHERE m.user_id = u.id AND m.deleted = 0) AS posts, (SELECT MAX(at) FROM profile_history h WHERE h.user_id = u.id) AS last_change,
        (SELECT COUNT(*) FROM profile_history h WHERE h.user_id = u.id) AS changes, (SELECT COALESCE(SUM(points),0) FROM credits c WHERE c.user_id = u.id) AS credits
        FROM users u LEFT JOIN profiles p ON p.user_id = u.id LEFT JOIN profile_ext x ON x.user_id = u.id LEFT JOIN restrictions r ON r.user_id = u.id LEFT JOIN admin_grants g ON g.email = u.email ORDER BY COALESCE((SELECT MAX(at) FROM profile_history h WHERE h.user_id = u.id), u.created_at) DESC LIMIT 500`).all()).results;
      return { members: rows.map(m => ({ ...m, restriction: m.r_scope && (!m.r_until || m.r_until > now()) ? { scope: JSON.parse(m.r_scope), reason: m.r_reason, until: m.r_until } : null, perms: m.role === 'admin' ? PERMS : m.g_perms ? JSON.parse(m.g_perms) : [], owner: m.role === 'admin', r_scope: undefined, r_reason: undefined, r_until: undefined, g_perms: undefined })) };
    }
    if (p === '/admin/credits' && M === 'GET') {
      needPerm(u, 'credits');
      const uq = url.searchParams.get('user');
      const rows = (await env.DB.prepare(`SELECT c.kind, c.key, c.title, c.points, c.detail, c.at, u.email, p.member_id FROM credits c JOIN users u ON u.id = c.user_id LEFT JOIN profiles p ON p.user_id = c.user_id ${uq ? 'WHERE c.user_id = ?1' : ''} ORDER BY c.at DESC LIMIT 300`).bind(...(uq ? [uq] : [])).all()).results;
      return { credits: rows.map(r => ({ ...r, detail: JSON.parse(r.detail || '{}') })) };
    }
    if (p === '/admin/history' && M === 'GET') {
      needPerm(u, 'members');
      const uidq = url.searchParams.get('user');
      const rows = (await env.DB.prepare(`SELECT h.at, h.changes, u.email, p.member_id FROM profile_history h JOIN users u ON u.id = h.user_id LEFT JOIN profiles p ON p.user_id = h.user_id ${uidq ? 'WHERE h.user_id = ?1' : ''} ORDER BY h.at DESC LIMIT 200`).bind(...(uidq ? [uidq] : [])).all()).results;
      return { history: rows.map(r => ({ ...r, changes: JSON.parse(r.changes) })) };
    }
    if (p === '/admin/mposts' && M === 'GET') {
      needPerm(u, 'moderate', 'ev');
      const rows = (await env.DB.prepare(`SELECT ${POST_COLS}, u.email ${POST_JOIN} ORDER BY m.created_at DESC LIMIT 200`).all()).results;
      const ev = await evSet(rows.map(r => 'mp:' + r.id));
      return { posts: rows.map(r => ({ ...postOut(r, ev), email: r.email, deleted: !!r.deleted })) };
    }
    if (p === '/admin/ev' && M === 'POST') {
      needPerm(u, 'ev');
      const { target, on, note } = await body();
      if (!/^(mp|post):[a-f0-9]{16,32}$/.test(target || '')) fail(400, 'Bad target');
      if (on) await env.DB.prepare('INSERT OR REPLACE INTO ev_marks (target, by_email, note, at) VALUES (?1, ?2, ?3, ?4)').bind(target, u.email, clip(note, 300), now()).run();
      else await env.DB.prepare('DELETE FROM ev_marks WHERE target = ?1').bind(target).run();
      return { ok: true, on: !!on };
    }
    if (p === '/admin/reports' && M === 'GET') {
      needPerm(u, 'reports');
      const reps = (await env.DB.prepare(`SELECT r.id, r.pair, r.reason, r.created_at, u.email AS reporter FROM reports r JOIN users u ON u.id = r.reporter WHERE r.status = 'open' ORDER BY r.created_at DESC LIMIT 50`).all()).results;
      for (const r of reps) {
        const names = {};
        for (const id2 of r.pair.split(':')) { const o = await env.DB.prepare('SELECT u.email, p.member_id, COALESCE(p.name, u.name) AS name FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?1').bind(id2).first(); names[id2] = o ? `${o.name || o.email}${o.member_id ? ' (' + o.member_id + ')' : ''}` : id2; }
        r.people = Object.values(names);
        r.messages = (await env.DB.prepare('SELECT sender, text, created_at AS at FROM messages WHERE pair = ?1 ORDER BY created_at DESC LIMIT 50').bind(r.pair).all()).results.reverse().map(m => ({ from: names[m.sender], text: m.text, at: m.at }));
        delete r.pair;
      }
      return { reports: reps };
    }
    if (seg[1] === 'reports' && seg[2] && M === 'POST') {
      needPerm(u, 'reports'); await env.DB.prepare(`UPDATE reports SET status = 'closed' WHERE id = ?1`).bind(seg[2]).run(); return { ok: true }; }
    if (seg[1] === 'verifications' && seg[2] && M === 'POST') {
      needPerm(u, 'verify');
      const { action, note, face } = await body(); const b2face = face || 'not matched';
      const v = await env.DB.prepare('SELECT * FROM verifications WHERE id = ?1').bind(seg[2]).first(); if (!v) fail(404, 'Not found');
      if (action === 'approve') {
        const d = JSON.parse(v.data);
        await env.DB.prepare('UPDATE profiles SET verified = 1, listed = ?2, verified_at = ?3, name = COALESCE(NULLIF(?4, \'\'), name), role_title = COALESCE(NULLIF(?5, \'\'), role_title), institution = COALESCE(NULLIF(?6, \'\'), institution), orcid = COALESCE(NULLIF(?7, \'\'), orcid) WHERE user_id = ?1')
          .bind(v.user_id, d.consentPublic ? 1 : 0, now(), d.name, d.role, d.institution, validOrcid(d.orcid) ? d.orcid : '').run();
      }
      const docs = JSON.parse(v.docs || '[]');
      for (const d of docs.filter(d => d.selfie)) { if (env.FILES) { try { const o = await env.FILES.head(d.key); if (o) await r2Add(env, -o.size); } catch {} await env.FILES.delete(d.key); } else await env.DB.prepare('DELETE FROM files WHERE key = ?1').bind(d.key).run(); }
      await env.DB.prepare('UPDATE verifications SET status = ?2, note = ?3, decided_at = ?4, decided_by = ?5, docs = ?6 WHERE id = ?1').bind(v.id, action === 'approve' ? 'approved' : 'rejected', clip(note, 500), now(), u.email,
        JSON.stringify(docs.map(d => d.selfie ? { name: 'Live face photo (deleted after review)', selfie: true, deleted: true, faceMatch: action === 'approve' ? 'matched' : clip(b2face, 40) } : d))).run();
      return { ok: true };
    }
    if (seg[1] === 'posts' && seg[2] && M === 'POST') {
      needPerm(u, 'submissions');
      const { action, note } = await body();
      const r = await env.DB.prepare('SELECT * FROM posts WHERE id = ?1').bind(seg[2]).first(); if (!r) fail(404, 'Not found');
      if (action === 'approve') {
        let articleId = null;
        if (r.track === 'evidara' || r.track === 'greylit' || r.track === 'experiment') {
          const yr = new Date().getFullYear();
          const pre = r.track === 'greylit' ? `EVD-GL-${yr}` : r.track === 'experiment' ? `EVD-EX-${yr}` : `EVD-${yr}`;
          const n = (await env.DB.prepare('SELECT COUNT(*) n FROM posts WHERE article_id LIKE ?1').bind(`${pre}-%`).first()).n || 0;
          articleId = `${pre}-${String(n + 1).padStart(5, '0')}`;
        }
        await env.DB.prepare(`UPDATE posts SET status = 'published', article_id = COALESCE(article_id, ?2), published_at = ?3, note = NULL WHERE id = ?1`).bind(r.id, articleId, now()).run();
        return { ok: true, articleId };
      }
      await env.DB.prepare(`UPDATE posts SET status = 'rejected', note = ?2 WHERE id = ?1`).bind(r.id, clip(note, 500)).run();
      return { ok: true };
    }
    // Delete a submission or a published item (grey literature, Evidara or community) by its post id OR its
    // article id (e.g. EVD-GL-2026-00001). Removes the row, the hosted document, extracted figures and post
    // images, and any attached reviews / marks. Destructive and not reversible.
    if (seg[1] === 'posts' && seg[2] && M === 'DELETE') {
      needPerm(u, 'submissions');
      const who = decodeURIComponent(seg[2]).trim();
      let r = await env.DB.prepare('SELECT * FROM posts WHERE id = ?1').bind(who).first();
      if (!r) r = await env.DB.prepare('SELECT * FROM posts WHERE article_id = ?1 COLLATE NOCASE').bind(who.toUpperCase()).first();
      if (!r) fail(404, 'No submission or published item has that ID');
      let post = {}; try { post = JSON.parse(r.data || '{}'); } catch {}
      const fp = `${pubBase}/files/`; const keys = new Set();
      const addKey = s => { if (typeof s === 'string' && s.startsWith(fp)) keys.add(s.slice(fp.length)); };
      addKey(post.doc?.url); (post.article?.figures || []).forEach(f => addKey(f?.url)); (post.images || []).forEach(im => addKey(im?.src));
      let bytes = 0, files = 0;
      for (const key of keys) {
        try {
          if (env.FILES) { const o = await env.FILES.head(key); if (o) { bytes += o.size; files++; } await env.FILES.delete(key); }
          else await env.DB.prepare('DELETE FROM files WHERE key = ?1').bind(key).run();
        } catch {}
      }
      if (bytes) await r2Add(env, -bytes);
      await env.DB.prepare('DELETE FROM posts WHERE id = ?1').bind(r.id).run();
      const target = 'post:' + r.id;
      try { await env.DB.prepare('DELETE FROM greylit_reviews WHERE post_id = ?1').bind(r.id).run(); } catch {}
      try { await env.DB.prepare('DELETE FROM ev_marks WHERE target = ?1').bind(target).run(); } catch {}
      try { await env.DB.prepare('DELETE FROM likes WHERE key = ?1 OR key = ?2').bind(r.id, target).run(); } catch {}
      try { await env.DB.prepare('DELETE FROM comments WHERE thread = ?1 OR thread = ?2').bind(r.id, target).run(); } catch {}
      return { ok: true, deleted: { id: r.id, articleId: r.article_id || null, title: r.title || post.title || '', track: r.track, files } };
    }
    fail(404, 'Not found');
  }

  // discussion
  if (seg[0] === 'threads' && seg[1]) {
    const thread = clip(seg[1], 200);
    await ensureCommentCols(env);
    if (M === 'GET') {
      const rows = (await env.DB.prepare(`SELECT c.id, c.parent, c.kind, c.to_authors AS toAuthors, c.answered, c.text, c.created_at AS at, c.user_id, p.name, p.member_id AS memberId, p.verified
        FROM comments c LEFT JOIN profiles p ON p.user_id = c.user_id WHERE c.thread = ?1 AND c.deleted = 0 ORDER BY c.created_at LIMIT 500`).bind(thread).all()).results;
      return { comments: rows.map(r => ({ ...r, answered: !!r.answered, mine: !!u && r.user_id === u.id, user_id: undefined })) };
    }
    if (M === 'POST') {
      need(u, 'verified'); allowed(u, 'comment');
      await rate(env, 'cmt:' + u.id, 60);
      const b = await body(20000);
      const text = clip(b.text, 4000).trim();
      if (!text) fail(400, 'Empty message');
      if (screenText(text)) fail(400, 'Looks like patient details (ID, phone, date of birth). Remove them before posting.');
      const id = uid();
      await env.DB.prepare('INSERT INTO comments (id, thread, user_id, parent, kind, to_authors, text, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
        .bind(id, thread, u.id, b.parent ? clip(b.parent, 40) : null, CMT_KINDS.includes(b.kind) ? b.kind : 'comment', b.toAuthors ? 1 : 0, text, now()).run();
      // @mention: notify any member whose public id is named (best-effort, capped, never self).
      try {
        const ids = [...new Set((text.match(/@([A-Z]{2,5}-[0-9A-Z]{4,10})/g) || []).map(s => s.slice(1)))].slice(0, 5);
        for (const mid of ids) {
          const prof = await env.DB.prepare('SELECT u.email FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.member_id = ?1').bind(mid).first();
          if (prof?.email && prof.email !== u.email) {
            await env.DB.prepare('INSERT INTO account_notices (id, email, kind, text, block, seen, at) VALUES (?1,?2,?3,?4,0,0,?5)')
              .bind(uid(), prof.email, 'mention', clip(`${u.profile?.name || 'A member'} mentioned you in a discussion.`, 1500), now()).run();
          }
        }
      } catch { /* mentions are best-effort */ }
      return { id };
    }
  }
  // Mark (or unmark) a reply as the accepted answer to its question. Only the person who started that thread, or a
  // moderator, can set it — so an "answered" badge means the asker was satisfied, not that anyone self-declared it.
  if (seg[0] === 'comments' && seg[1] && seg[2] === 'answer' && M === 'POST') {
    need(u); await ensureCommentCols(env);
    const c = await env.DB.prepare('SELECT id, parent, answered FROM comments WHERE id = ?1 AND deleted = 0').bind(seg[1]).first();
    if (!c) fail(404, 'Not found');
    const root = await env.DB.prepare('SELECT user_id FROM comments WHERE id = ?1').bind(c.parent || c.id).first();
    if (!root || (root.user_id !== u.id && !can(u, 'moderate'))) fail(403, 'Only the person who asked, or a moderator, can mark the answer');
    const next = c.answered ? 0 : 1;
    await env.DB.prepare('UPDATE comments SET answered = ?2 WHERE id = ?1').bind(c.id, next).run();
    return { answered: !!next };
  }
  if (seg[0] === 'comments' && seg[1] && M === 'DELETE') {
    need(u);
    const c = await env.DB.prepare('SELECT user_id FROM comments WHERE id = ?1').bind(seg[1]).first(); if (!c) fail(404, 'Not found');
    if (c.user_id !== u.id && !can(u, 'moderate')) fail(403, 'Not yours');
    await env.DB.prepare('UPDATE comments SET deleted = 1 WHERE id = ?1 OR parent = ?1').bind(seg[1]).run();
    return { ok: true };
  }

  // likes
  if (p === '/likes' && M === 'GET') {
    const keys = (url.searchParams.get('keys') || '').split(',').map(k => k.trim()).filter(Boolean).slice(0, 60);
    if (!keys.length) return { counts: {}, mine: [] };
    const ph = keys.map((_, i) => `?${i + 1}`).join(',');
    const counts = Object.fromEntries((await env.DB.prepare(`SELECT key, COUNT(*) n FROM likes WHERE key IN (${ph}) GROUP BY key`).bind(...keys).all()).results.map(r => [r.key, r.n]));
    const mine = u ? (await env.DB.prepare(`SELECT key FROM likes WHERE user_id = ?${keys.length + 1} AND key IN (${ph})`).bind(...keys, u.id).all()).results.map(r => r.key) : [];
    return { counts, mine };
  }
  if (p === '/likes/top' && M === 'GET') {
    const days = Math.min(90, Number(url.searchParams.get('days') || 7)); const since = new Date(Date.now() - days * 864e5).toISOString();
    return { top: (await env.DB.prepare('SELECT key, COUNT(*) n FROM likes WHERE created_at >= ?1 GROUP BY key ORDER BY n DESC, MAX(created_at) DESC LIMIT 40').bind(since).all()).results };
  }
  if (p === '/likes/mine' && M === 'GET') { need(u); return { keys: (await env.DB.prepare('SELECT key FROM likes WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 200').bind(u.id).all()).results.map(r => r.key) }; }
  if (seg[0] === 'likes' && seg[1] && M === 'POST') {
    need(u); await rate(env, 'like:' + u.id, 500);
    const key = clip(seg[1], 200);
    const had = await env.DB.prepare('SELECT 1 FROM likes WHERE key = ?1 AND user_id = ?2').bind(key, u.id).first();
    if (had) await env.DB.prepare('DELETE FROM likes WHERE key = ?1 AND user_id = ?2').bind(key, u.id).run();
    else await env.DB.prepare('INSERT INTO likes (key, user_id, created_at) VALUES (?1, ?2, ?3)').bind(key, u.id, now()).run();
    const n = (await env.DB.prepare('SELECT COUNT(*) n FROM likes WHERE key = ?1').bind(key).first()).n;
    // Human validation: when a member post others value reaches 5 likes, credit its author (once, not for self-likes).
    if (!had && n >= 5 && key.startsWith('mp:')) {
      try {
        const post = await env.DB.prepare('SELECT user_id FROM mposts WHERE id = ?1 AND deleted = 0').bind(key.slice(3)).first();
        // Only likes from five other verified members count, so self-likes and throwaway accounts cannot farm credits.
        const real = post?.user_id ? (await env.DB.prepare('SELECT COUNT(*) n FROM likes l JOIN profiles p ON p.user_id = l.user_id WHERE l.key = ?1 AND l.user_id != ?2 AND p.verified = 1').bind(key, post.user_id).first()).n : 0;
        if (post && post.user_id && post.user_id !== u.id && real >= 5)
          await env.DB.prepare('INSERT OR IGNORE INTO credits (id, user_id, kind, key, title, points, detail, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
            .bind(uid(), post.user_id, 'liked', key, 'A post the community valued', 2, JSON.stringify({ likes: n }), now()).run();
      } catch { /* likes still succeed if the bonus can't be awarded */ }
    }
    return { liked: !had, count: n };
  }

  // follows
  if (p === '/follows' && M === 'GET') { need(u); return { follows: (await env.DB.prepare('SELECT target, name FROM follows WHERE user_id = ?1').bind(u.id).all()).results }; }
  if (seg[0] === 'follows' && seg[1] && M === 'POST') {
    need(u); const target = clip(seg[1], 120); const { name } = await body();
    const had = await env.DB.prepare('SELECT 1 FROM follows WHERE user_id = ?1 AND target = ?2').bind(u.id, target).first();
    if (had) await env.DB.prepare('DELETE FROM follows WHERE user_id = ?1 AND target = ?2').bind(u.id, target).run();
    else await env.DB.prepare('INSERT INTO follows (user_id, target, name, created_at) VALUES (?1, ?2, ?3, ?4)').bind(u.id, target, clip(name, 120), now()).run();
    return { following: !had };
  }

  // library sync
  if (p === '/library' && M === 'GET') { need(u); const r = await env.DB.prepare('SELECT data, updated_at FROM library WHERE user_id = ?1').bind(u.id).first(); return { items: r ? JSON.parse(r.data) : [], updatedAt: r?.updated_at || null }; }
  if (p === '/library' && M === 'PUT') {
    need(u); const b = await body(1.5e6);
    const items = Array.isArray(b.items) ? b.items.slice(0, 1000) : [];
    await env.DB.prepare('INSERT INTO library (user_id, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET data = ?2, updated_at = ?3').bind(u.id, JSON.stringify(items), now()).run();
    return { ok: true, count: items.length };
  }

  // shared article videos
  // Direct binary upload for post media (image/video/audio) straight to R2 — avoids sending huge base64 in the post body
  // (that was what made large posts hang). The client uploads here first, then posts only the returned src URL.
  if (p === '/mupload' && M === 'POST') {
    need(u, 'verified'); allowed(u, 'post');
    if (!env.FILES) fail(503, 'File uploads turn on when Evidara storage (R2) is enabled.');
    await rate(env, 'mupload:' + u.id, 80);
    const type = (req.headers.get('Content-Type') || '').split(';')[0];
    const isImg = /^image\//.test(type), isVid = /^video\//.test(type), isAud = /^audio\//.test(type);
    if (!isImg && !isVid && !isAud) fail(415, 'Only image, video or audio files can be uploaded here');
    const len = Number(req.headers.get('Content-Length') || 0);
    const max = (isAud ? 100 : 50) * 1048576;
    if (len > max) fail(413, `This file is over ${max / 1048576} MB`);
    const bin = new Uint8Array(await req.arrayBuffer());
    if (bin.length > max) fail(413, `This file is over ${max / 1048576} MB`);
    const key = await putBytes(env, `pub/mposts/up/${u.id}/${uid()}`, bin, type);
    const name = clip(url.searchParams.get('name') || (isVid ? 'video' : isAud ? 'audio' : 'image'), 160);
    return { type: isVid ? 'video' : isAud ? 'audio' : 'image', src: `${pubBase}/files/${key}`, mime: type, name, size: bin.length };
  }
  // Grey-literature document upload (PDF or Word .docx). The returned URL is attached to a /posts
  // submission (track 'greylit'). PDFs embed inline on the page; .docx is kept as a downloadable source.
  if (p === '/pubdoc' && M === 'POST') {
    need(u, 'verified');
    if (!env.FILES) fail(503, 'Document uploads turn on when Evidara storage (R2) is enabled.');
    await rate(env, 'pubdoc:' + u.id, 40);
    const type = (req.headers.get('Content-Type') || '').split(';')[0];
    const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const isPdf = type === 'application/pdf';
    const isDocx = type === DOCX;
    if (!isPdf && !isDocx) fail(415, 'Only PDF or Word (.docx) documents can be uploaded here');
    const max = 25 * 1048576;
    if (Number(req.headers.get('Content-Length') || 0) > max) fail(413, 'This document is over 25 MB');
    const bin = new Uint8Array(await req.arrayBuffer());
    if (bin.length > max) fail(413, 'This document is over 25 MB');
    if (isPdf) {
      // Must be a real PDF: "%PDF-" magic bytes.
      if (!(bin[0] === 0x25 && bin[1] === 0x50 && bin[2] === 0x44 && bin[3] === 0x46 && bin[4] === 0x2d)) fail(415, 'That file is not a valid PDF');
    } else {
      // .docx is a ZIP: "PK\x03\x04" magic bytes.
      if (!(bin[0] === 0x50 && bin[1] === 0x4b && (bin[2] === 0x03 || bin[2] === 0x05 || bin[2] === 0x07))) fail(415, 'That file is not a valid Word (.docx) document');
    }
    const ext = isPdf ? 'pdf' : 'docx';
    const key = await putBytes(env, `pub/greylit/${u.id}/${uid()}.${ext}`, bin, isPdf ? 'application/pdf' : DOCX);
    return { url: `${pubBase}/files/${key}`, name: clip(url.searchParams.get('name') || `document.${ext}`, 200), size: bin.length, mime: isPdf ? 'application/pdf' : DOCX };
  }
  // Grey-literature supplementary attachment: any data/document/media format (spreadsheets, datasets, slides, audio,
  // video, archives, code notebooks…), up to 25 MB each. Programs and scripts are refused. Every file is served as a
  // download (Content-Disposition: attachment + sandbox CSP, see /files), never rendered on this origin, so an uploaded
  // HTML/SVG page cannot run here. Stored type is kept only for a short allow-list of inert media; the rest are
  // application/octet-stream.
  if (p === '/pubsupp' && M === 'POST') {
    need(u, 'verified');
    if (!env.FILES) fail(503, 'Attachment uploads turn on when Evidara storage (R2) is enabled.');
    await rate(env, 'pubsupp:' + u.id, 80);
    const raw = clip(url.searchParams.get('name') || 'attachment', 160);
    const ext = (raw.match(/\.([A-Za-z0-9]{1,10})$/) || [, ''])[1].toLowerCase();
    const BLOCK = ['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'vbe', 'js', 'mjs', 'jse', 'wsf', 'wsh', 'hta', 'jar', 'apk', 'app', 'dll', 'sys', 'cpl', 'lnk', 'reg', 'sh', 'msp', 'gadget', 'pif', 'iso', 'dmg'];
    if (BLOCK.includes(ext)) fail(415, `.${ext} files (programs and scripts) cannot be attached. Zip a dataset or export it as CSV, PDF or similar instead.`);
    const max = 25 * 1048576;
    if (Number(req.headers.get('Content-Length') || 0) > max) fail(413, 'This attachment is over 25 MB');
    const bin = new Uint8Array(await req.arrayBuffer());
    if (!bin.length) fail(400, 'That file is empty');
    if (bin.length > max) fail(413, 'This attachment is over 25 MB');
    if (bin[0] === 0x4d && bin[1] === 0x5a) fail(415, 'Programs cannot be attached');   // "MZ" Windows executable
    const SAFE = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', csv: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8', tsv: 'text/plain; charset=utf-8' };
    const mime = SAFE[ext] || 'application/octet-stream';
    const safeName = raw.replace(/[^\w.\-()]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'attachment';
    const key = await putBytes(env, `pub/gls/${u.id}/${uid()}/${safeName}`, bin, mime);
    return { url: `${pubBase}/files/${key}`, name: raw, size: bin.length, mime: req.headers.get('Content-Type') || mime, ext };
  }
  // Grey-literature figure image upload (extracted from the document, hosted on Evidara).
  if (p === '/pubfig' && M === 'POST') {
    need(u, 'verified'); allowed(u, 'post');
    if (!env.FILES) fail(503, 'Figure uploads turn on when Evidara storage (R2) is enabled.');
    await rate(env, 'pubfig:' + u.id, 300);
    const type = (req.headers.get('Content-Type') || '').split(';')[0];
    if (!/^image\/(jpeg|png|gif|webp|bmp)$/.test(type)) fail(415, 'Figures must be JPEG, PNG, GIF, WebP or BMP images');
    const max = 8 * 1048576;
    if (Number(req.headers.get('Content-Length') || 0) > max) fail(413, 'This figure is over 8 MB');
    const bin = new Uint8Array(await req.arrayBuffer());
    if (bin.length > max) fail(413, 'This figure is over 8 MB');
    const key = await putBytes(env, `pub/greylit/${u.id}/fig-${uid()}`, bin, type);
    return { url: `${pubBase}/files/${key}`, size: bin.length, mime: type };
  }
  // Grey-literature AI editorial review. A strict, section-by-section review against good reporting practice,
  // using Evidara's existing open-weight AI (runLlama). This is NOT journal peer review and is labelled as an
  // automated editorial review throughout. It also returns WORDING-ONLY corrections (grammar/spelling/
  // punctuation/consistency/clarity) that are auto-applied here behind a safety filter which can never change a
  // number, result or claim — the author gets the corrected text plus a change log (and keeps the original).
  if (p === '/greylit/review' && M === 'POST') {
    need(u, 'verified'); allowed(u, 'post');
    if (!(env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) fail(503, 'Evidara AI is not switched on yet.');
    await rate(env, 'glreview:' + u.id, 30);
    const b = await body(500000);
    const art = b.article || {};
    const design = clip(b.type || b.design || '', 80);
    const sections = (Array.isArray(art.body) ? art.body : []).slice(0, 60).map((s, i) => ({ i, heading: clip(s.heading || ('Section ' + (i + 1)), 200), text: String(s.text || '') }));
    if (!sections.length && !art.abstract) fail(400, 'Nothing to review yet — extract or write the article first.');
    const sys = `You are a rigorous, meticulous editorial reviewer for grey literature (reports, theses, preprints, guidelines) on a research platform. This is an EDITORIAL and REPORTING review, NOT journal peer review, and never a verdict on whether the findings are correct. Review the document strictly, section by section, against good reporting practice for a ${design || 'research document'}: a clear objective/question, adequate methods and participants, results reported with appropriate measures of uncertainty, limitations, and ethics/consent where relevant. Be specific and cite the section. Do NOT invent facts, data, numbers, references or results. Do NOT change the author's findings or claims. You may propose WORDING-ONLY fixes (grammar, spelling, punctuation, consistency, clarity) as literal find/replace that NEVER add, remove or alter any number, statistic, result or claim.
Return STRICT JSON only, no prose, in this exact shape:
{"overall":{"assessment":"2-4 sentence summary","recommendation":"adequate reporting|minor revision|major revision","strengths":["..."],"concerns":["..."]},"sections":[{"i":<index>,"heading":"...","findings":["specific issue"],"suggestions":["concrete improvement"]}],"edits":[{"i":<index>,"find":"exact substring from that section","replace":"corrected wording","reason":"short why","kind":"grammar|spelling|punctuation|consistency|clarity"}]}`;
    const user = `Title: ${clip(b.title || '', 300)}
Type: ${design || '(unspecified)'}

Abstract:
${clip(art.abstract || '(none)', 4000)}

Sections:
${sections.map(s => `[${s.i}] ${s.heading}\n${s.text.slice(0, 2600)}`).join('\n\n').slice(0, 17000)}`;
    let parsed = null, lastErr = null;
    for (let k = 0; !parsed && k < 2; k++) {
      try {
        const { response } = await runLlama(env, { messages: [{ role: 'system', content: sys }, { role: 'user', content: user + (k ? '\n\nReturn VALID JSON only, starting with {' : '') }], max_tokens: 2800, temperature: 0.2 });
        const m = String(response).match(/\{[\s\S]*\}/);
        if (m) parsed = JSON.parse(m[0]);
      } catch (e) { lastErr = e; }
    }
    if (!parsed) fail(502, 'The review could not be generated just now. Please try again in a moment.');
    // apply wording-only edits behind the safety filter
    const numKey = s => (String(s).match(/\d[\d.,:/%-]*/g) || []).join('|');
    const out = sections.map(s => ({ ...s }));
    const applied = [];
    for (const e of (Array.isArray(parsed.edits) ? parsed.edits : []).slice(0, 300)) {
      const idx = out.findIndex(s => s.i === Number(e.i));
      if (idx < 0) continue;
      const find = String(e.find || ''), repl = String(e.replace || '');
      if (!find || find === repl || find.length > 400) continue;
      if (!/^(grammar|spelling|punctuation|consistency|clarity)$/.test(e.kind || '')) continue;
      if (numKey(find) !== numKey(repl)) continue;                                   // never change any number
      if (Math.abs(repl.length - find.length) > Math.max(40, find.length * 0.6)) continue; // a wording tweak, not a rewrite
      const at = out[idx].text.indexOf(find);
      if (at < 0) continue;                                                           // must be a real substring
      out[idx].text = out[idx].text.slice(0, at) + repl + out[idx].text.slice(at + find.length);
      applied.push({ i: Number(e.i), heading: out[idx].heading, find, replace: repl, reason: clip(e.reason || '', 300), kind: e.kind });
    }
    const review = {
      at: now(), kind: 'ai-editorial', engine: AI_PUBLIC || 'Evidara AI',
      overall: {
        assessment: clip(parsed.overall?.assessment || '', 1200),
        recommendation: clip(parsed.overall?.recommendation || '', 60),
        strengths: (parsed.overall?.strengths || []).slice(0, 12).map(x => clip(x, 300)),
        concerns: (parsed.overall?.concerns || []).slice(0, 20).map(x => clip(x, 300)),
      },
      sections: (Array.isArray(parsed.sections) ? parsed.sections : []).slice(0, 60).map(s => ({
        heading: clip(s.heading || '', 200),
        findings: (s.findings || []).slice(0, 12).map(x => clip(x, 400)),
        suggestions: (s.suggestions || []).slice(0, 12).map(x => clip(x, 400)),
      })),
      editsApplied: applied.length,
    };
    return { review, log: applied, body: out.map(s => ({ heading: s.heading, text: s.text })) };
  }
  // Human review overlay (Stage 3): a verified member (not the author) adds a structured review to a published
  // grey-lit article. Shown separately from the AI review. Still labelled community review, not journal peer review.
  if (seg[0] === 'greylit' && seg[1] && seg[1] !== 'review' && (seg[2] === 'review' || seg[2] === 'reviews')) {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS greylit_reviews (
      id TEXT PRIMARY KEY, post_id TEXT NOT NULL, user_id TEXT NOT NULL, member_id TEXT, name TEXT, verified INTEGER DEFAULT 0,
      recommendation TEXT, summary TEXT, strengths TEXT, concerns TEXT, rating INTEGER, created_at TEXT NOT NULL, updated_at TEXT, hidden INTEGER DEFAULT 0,
      UNIQUE(post_id, user_id))`).run();
    const postId = clip(seg[1], 40);
    if (seg[2] === 'reviews' && M === 'GET') {
      const rows = (await env.DB.prepare(`SELECT r.id, r.user_id, r.member_id AS memberId, r.name, r.verified, r.recommendation, r.summary, r.strengths, r.concerns, r.rating, r.created_at AS at
        FROM greylit_reviews r WHERE r.post_id = ?1 AND r.hidden = 0 ORDER BY r.created_at DESC LIMIT 200`).bind(postId).all()).results;
      return { reviews: rows.map(({ user_id, ...r }) => ({ ...r, verified: !!r.verified, strengths: JSON.parse(r.strengths || '[]'), concerns: JSON.parse(r.concerns || '[]'), mine: !!u && user_id === u.id })) };
    }
    if (seg[2] === 'review' && M === 'POST') {
      need(u, 'verified'); allowed(u, 'comment');
      await rate(env, 'glhreview:' + u.id, 20);
      const post = await env.DB.prepare(`SELECT user_id, status, track, data FROM posts WHERE id = ?1`).bind(postId).first();
      if (!post || post.status !== 'published' || !['greylit', 'experiment'].includes(post.track)) fail(404, 'Published contribution not found');
      if (post.user_id === u.id) fail(403, 'You cannot review your own contribution');
      // Co-authors listed by Evidara ID have a conflict of interest too.
      { let au = []; try { au = (JSON.parse(post.data || '{}').authors || []).map(a => String(a?.memberId || '').toUpperCase()).filter(Boolean); } catch {}
        const mid = String(u.profile?.member_id || '').toUpperCase(); if (mid && au.includes(mid)) fail(403, 'You are listed as an author of this contribution, so you cannot review it'); }
      const b = await body(60000);
      const strengths = (Array.isArray(b.strengths) ? b.strengths : []).slice(0, 12).map(x => clip(x, 400)).filter(Boolean);
      const concerns = (Array.isArray(b.concerns) ? b.concerns : []).slice(0, 20).map(x => clip(x, 400)).filter(Boolean);
      const summary = clip(b.summary || '', 4000);
      const recommendation = ['endorse', 'endorse with revisions', 'needs major revision', 'do not endorse'].includes(b.recommendation) ? b.recommendation : 'endorse with revisions';
      if (screenText([summary, strengths.join(' '), concerns.join(' ')].join(' '))) fail(400, 'Possible patient identifiers found. Remove them before posting.');
      if (summary.trim().length < 20) fail(400, 'Write at least a short review summary (20+ characters).');
      const rating = Math.max(0, Math.min(5, Number(b.rating) || 0)) || null;
      const existing = await env.DB.prepare('SELECT id FROM greylit_reviews WHERE post_id = ?1 AND user_id = ?2').bind(postId, u.id).first();
      const id = existing?.id || uid();
      await env.DB.prepare(`INSERT INTO greylit_reviews (id, post_id, user_id, member_id, name, verified, recommendation, summary, strengths, concerns, rating, created_at, updated_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?12)
        ON CONFLICT(post_id, user_id) DO UPDATE SET recommendation=?7, summary=?8, strengths=?9, concerns=?10, rating=?11, updated_at=?12`)
        .bind(id, postId, u.id, u.profile?.member_id || '', u.profile?.name || u.name || 'Member', u.verified ? 1 : 0, recommendation, summary, JSON.stringify(strengths), JSON.stringify(concerns), rating, now()).run();
      return { ok: true, id };
    }
  }
  // Member reviews of any study (Validator "Reviews" chapter). One structured review per member per study, editable;
  // verified healthcare members are marked. Community review, never journal peer review. Keyed by PMCID or DOI (query
  // parameter, since DOIs contain slashes). Uploaded manuscripts are never stored, so they cannot be reviewed here.
  if (seg[0] === 'study-reviews') {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS study_reviews (
      id TEXT PRIMARY KEY, study_key TEXT NOT NULL, user_id TEXT NOT NULL, member_id TEXT, name TEXT, verified INTEGER DEFAULT 0, role_title TEXT,
      scores TEXT, verdict TEXT, summary TEXT, strengths TEXT, concerns TEXT, coi TEXT, read_full INTEGER DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT, hidden INTEGER DEFAULT 0, reports INTEGER DEFAULT 0, UNIQUE(study_key, user_id))`).run();
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS study_review_votes (review_id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, at TEXT, PRIMARY KEY (review_id, user_id, kind))').run();
    const DOMAINS = ['question', 'methods', 'analysis', 'reporting', 'conclusions'];
    const VERDICTS = ['sound', 'sound with caveats', 'serious concerns', 'unreliable'];
    const skey = () => { const k = clip(String(url.searchParams.get('key') || '').trim(), 200); if (!/^(PMC\d+|MED:\d+|PPR:[\w.]+|10\.\d{4,9}\/\S+)$/i.test(k)) fail(400, 'Reviews need a study PMCID, PMID or DOI'); return /^10\./.test(k) ? k.toLowerCase() : k.toUpperCase().replace(/^MED:/, 'MED:'); };
    if (!seg[1] && M === 'GET') {
      const k = skey();
      const rows = (await env.DB.prepare(`SELECT r.id, r.user_id, r.member_id AS memberId, r.name, r.verified, r.role_title AS roleTitle, r.scores, r.verdict, r.summary, r.strengths, r.concerns, r.coi, r.read_full AS readFull, r.created_at AS at, r.updated_at AS updated,
        (SELECT COUNT(*) FROM study_review_votes v WHERE v.review_id = r.id AND v.kind = 'helpful') AS helpful
        FROM study_reviews r WHERE r.study_key = ?1 AND r.hidden = 0 ORDER BY r.verified DESC, helpful DESC, r.created_at DESC LIMIT 200`).bind(k).all()).results;
      const mineVotes = u ? new Set((await env.DB.prepare(`SELECT review_id FROM study_review_votes WHERE user_id = ?1 AND kind = 'helpful' AND review_id IN (SELECT id FROM study_reviews WHERE study_key = ?2)`).bind(u.id, k).all()).results.map(x => x.review_id)) : new Set();
      const reviews = rows.map(r => ({ id: r.id, memberId: r.memberId, name: r.name, verified: !!r.verified, roleTitle: r.roleTitle, scores: JSON.parse(r.scores || '{}'), verdict: r.verdict, summary: r.summary,
        strengths: JSON.parse(r.strengths || '[]'), concerns: JSON.parse(r.concerns || '[]'), coi: r.coi, readFull: !!r.readFull, at: r.at, updated: r.updated, helpful: r.helpful, votedHelpful: mineVotes.has(r.id), mine: !!u && u.id === r.user_id }));
      const mean = d => { const v = reviews.map(r => +r.scores[d]).filter(x => x >= 1 && x <= 5); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
      const verdicts = Object.fromEntries(VERDICTS.map(v => [v, reviews.filter(r => r.verdict === v).length]));
      return { key: k, reviews, summary: { n: reviews.length, verified: reviews.filter(r => r.verified).length, means: Object.fromEntries(DOMAINS.map(d => [d, mean(d)])), verdicts } };
    }
    if (!seg[1] && M === 'POST') {
      need(u); allowed(u, 'comment');
      await rate(env, 'sreview:' + u.id, 30);
      const k = skey();
      const b = await body(60000);
      const scores = {}; for (const d of DOMAINS) { const v = Math.round(Number(b.scores?.[d])); if (!(v >= 1 && v <= 5)) fail(400, 'Rate every domain from 1 to 5'); scores[d] = v; }
      const verdict = VERDICTS.includes(b.verdict) ? b.verdict : fail(400, 'Choose an overall verdict');
      const summary = clip(String(b.summary || '').trim(), 4000);
      if (summary.length < 40) fail(400, 'Write a review summary of at least 40 characters');
      const list = (x, n) => (Array.isArray(x) ? x : []).slice(0, n).map(s => clip(String(s || '').trim(), 400)).filter(Boolean);
      const strengths = list(b.strengths, 12), concerns = list(b.concerns, 20);
      const coi = clip(String(b.coi || '').trim(), 600);
      if (coi.length < 2) fail(400, 'Declare any conflicts of interest (write "None" if you have none)');
      if (!b.readFull) fail(400, 'Confirm that you read the full paper before reviewing it');
      if (screenText([summary, strengths.join(' '), concerns.join(' '), coi].join(' '))) fail(400, 'Possible patient identifiers found. Remove them before posting.');
      const existing = await env.DB.prepare('SELECT id FROM study_reviews WHERE study_key = ?1 AND user_id = ?2').bind(k, u.id).first();
      const id = existing?.id || uid();
      await env.DB.prepare(`INSERT INTO study_reviews (id, study_key, user_id, member_id, name, verified, role_title, scores, verdict, summary, strengths, concerns, coi, read_full, created_at, updated_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,1,?14,?14)
        ON CONFLICT(study_key, user_id) DO UPDATE SET name=?5, verified=?6, role_title=?7, scores=?8, verdict=?9, summary=?10, strengths=?11, concerns=?12, coi=?13, read_full=1, updated_at=?14`)
        .bind(id, k, u.id, u.profile?.member_id || '', u.profile?.name || u.name || 'Member', u.verified ? 1 : 0, clip(u.profile?.role_title || '', 120), JSON.stringify(scores), verdict, summary, JSON.stringify(strengths), JSON.stringify(concerns), coi, now()).run();
      return { ok: true, id };
    }
    if (!seg[1] && M === 'DELETE') {
      need(u); const k = skey();
      const r = await env.DB.prepare('SELECT id FROM study_reviews WHERE study_key = ?1 AND user_id = ?2').bind(k, u.id).first();
      if (!r) fail(404, 'You have no review on this study');
      await env.DB.prepare('DELETE FROM study_review_votes WHERE review_id = ?1').bind(r.id).run();
      await env.DB.prepare('DELETE FROM study_reviews WHERE id = ?1').bind(r.id).run();
      return { ok: true };
    }
    if (seg[1] === 'id' && seg[2] && M === 'POST' && ['helpful', 'report', 'hide'].includes(seg[3])) {
      need(u); const rid = clip(seg[2], 40);
      const r = await env.DB.prepare('SELECT id, user_id FROM study_reviews WHERE id = ?1').bind(rid).first(); if (!r) fail(404, 'Review not found');
      if (seg[3] === 'hide') { needPerm(u, 'moderate'); const b = await body(2000); await env.DB.prepare('UPDATE study_reviews SET hidden = ?2 WHERE id = ?1').bind(rid, b.hidden === false ? 0 : 1).run(); return { ok: true }; }
      if (r.user_id === u.id) fail(400, seg[3] === 'helpful' ? 'You cannot vote on your own review' : 'You cannot report your own review');
      await rate(env, 'srvote:' + u.id, 120);
      if (seg[3] === 'helpful') {
        const had = await env.DB.prepare(`SELECT 1 FROM study_review_votes WHERE review_id = ?1 AND user_id = ?2 AND kind = 'helpful'`).bind(rid, u.id).first();
        if (had) await env.DB.prepare(`DELETE FROM study_review_votes WHERE review_id = ?1 AND user_id = ?2 AND kind = 'helpful'`).bind(rid, u.id).run();
        else await env.DB.prepare(`INSERT INTO study_review_votes (review_id, user_id, kind, at) VALUES (?1, ?2, 'helpful', ?3)`).bind(rid, u.id, now()).run();
        return { ok: true, helpful: !had };
      }
      const had = await env.DB.prepare(`SELECT 1 FROM study_review_votes WHERE review_id = ?1 AND user_id = ?2 AND kind = 'report'`).bind(rid, u.id).first();
      if (!had) { await env.DB.prepare(`INSERT INTO study_review_votes (review_id, user_id, kind, at) VALUES (?1, ?2, 'report', ?3)`).bind(rid, u.id, now()).run(); await env.DB.prepare('UPDATE study_reviews SET reports = reports + 1 WHERE id = ?1').bind(rid).run(); }
      return { ok: true, reported: true };
    }
    if (seg[1] === 'reported' && M === 'GET') {
      needPerm(u, 'moderate');
      const rows = (await env.DB.prepare('SELECT id, study_key AS studyKey, name, member_id AS memberId, verdict, summary, reports, hidden, created_at AS at FROM study_reviews WHERE reports > 0 ORDER BY reports DESC, created_at DESC LIMIT 100').all()).results;
      return { reviews: rows };
    }
    fail(404, 'Not found');
  }
  if (seg[0] === 'videos' && seg[1] && M === 'GET' && seg[1] !== 'id') {
    const rows = (await env.DB.prepare(`SELECT v.id, v.name, v.size, v.mime, v.created_at AS at, v.r2_key, p.name AS byName, p.member_id AS memberId, v.user_id
      FROM videos v LEFT JOIN profiles p ON p.user_id = v.user_id WHERE v.paper_key = ?1 AND v.removed = 0 ORDER BY v.created_at DESC LIMIT 50`).bind(clip(seg[1], 200)).all()).results;
    return { videos: rows.map(r => ({ id: r.id, name: r.name, size: r.size, mime: r.mime, at: r.at, byName: r.byName, memberId: r.memberId, url: `${pubBase}/files/${r.r2_key}`, mine: !!u && u.id === r.user_id })) };
  }
  if (seg[0] === 'videos' && seg[1] && M === 'POST') {
    need(u, 'verified'); allowed(u, 'video');
    if (!env.FILES) fail(503, 'Video sharing turns on when Evidara file storage (R2) is enabled. It is coming soon.');
    await rate(env, 'video:' + u.id, 20);
    const type = (req.headers.get('Content-Type') || '').split(';')[0];
    if (!/^video\/(mp4|webm|quicktime)$/.test(type)) fail(415, 'Upload an MP4, WebM or MOV video');
    const len = Number(req.headers.get('Content-Length') || 0);
    if (len > 95 * 1048576) fail(413, 'Videos must be under 95 MB');
    const id = uid(); const key = `pub/videos/${id}`;
    await env.FILES.put(key, req.body, { httpMetadata: { contentType: type } });
    const name = clip(url.searchParams.get('name') || 'video', 160);
    await env.DB.prepare('INSERT INTO videos (id, paper_key, user_id, r2_key, name, size, mime, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)').bind(id, clip(seg[1], 200), u.id, key, name, len, type, now()).run();
    return { id, url: `${pubBase}/files/${key}` };
  }
  if (seg[0] === 'videos' && seg[1] === 'id' && seg[2] && M === 'DELETE') {
    need(u); const v = await env.DB.prepare('SELECT user_id FROM videos WHERE id = ?1').bind(seg[2]).first(); if (!v) fail(404, 'Not found');
    if (v.user_id !== u.id && !can(u, 'moderate')) fail(403, 'Not yours');
    await env.DB.prepare('UPDATE videos SET removed = 1 WHERE id = ?1').bind(seg[2]).run(); return { ok: true };
  }

  // public files
  if (seg[0] === 'files' && M === 'GET') {
    const key = seg.slice(1).join('/');
    if (!key.startsWith('pub/')) fail(404, 'Not found');
    const range = req.headers.get('Range');
    const obj = await getFile(env, key, req);
    if (!obj) fail(404, 'Not found');
    const h = new Headers({ 'Content-Type': obj.mime || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': env.FILES ? 'bytes' : 'none', 'X-Content-Type-Options': 'nosniff' });
    if (!INLINE_OK.test(obj.mime || '')) h.set('Content-Type', 'application/octet-stream');
    if (!/^application\/pdf$/i.test(obj.mime || '')) h.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
    if (key.startsWith('pub/gls/') || !INLINE_OK.test(obj.mime || '')) {   // attachments and unknown types: always a download, never rendered on this origin
      const fname = key.split('/').pop().replace(/["\\\r\n]/g, '_');
      h.set('Content-Disposition', `attachment; filename="${fname}"`); h.set('Content-Security-Policy', 'sandbox; default-src \'none\'');
    }
    if (range && obj.range) { h.set('Content-Range', `bytes ${obj.range.offset}-${obj.range.offset + obj.range.length - 1}/${obj.size}`); h.set('Content-Length', String(obj.range.length)); return new Response(obj.body, { status: 206, headers: h }); }
    h.set('Content-Length', String(obj.size));
    return new Response(obj.body, { headers: h });
  }

  // ---------- private chat ----------
  // People are addressed by Evidara ID (member_id) or 'admin'. A chat opens after the other person accepts a request,
  // or straight away if they allow direct messages. Admins can message anyone and anyone can message an admin.
  // Admins do not read other members' chats; a member can report a conversation, which shares it with the admins.
  const pairOf = (a, b) => [a, b].sort().join(':');
  const targetUser = async ref => {
    if (ref === 'admin') { const a = await env.DB.prepare(`SELECT u.id, u.name, u.role, p.member_id, p.name AS pname, p.verified FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.role = 'admin' ORDER BY u.created_at LIMIT 1`).first(); return a ? { ...a, admin: true } : null; }
    const r = await env.DB.prepare(`SELECT u.id, u.name, u.role, p.member_id, p.name AS pname, p.verified, p.role_title, p.institution, p.domain, p.orcid FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.member_id = ?1`).bind(clip(ref, 20)).first();
    return r ? { ...r, admin: r.role === 'admin' } : null;
  };
  const privacyOf = async uid2 => { const r = await env.DB.prepare('SELECT dm_policy, contact FROM privacy WHERE user_id = ?1').bind(uid2).first(); return { dm: r?.dm_policy || 'request', contact: JSON.parse(r?.contact || '{}') }; };
  const connBetween = async (a, b) => env.DB.prepare('SELECT * FROM connections WHERE (from_user = ?1 AND to_user = ?2) OR (from_user = ?2 AND to_user = ?1) ORDER BY created_at DESC LIMIT 1').bind(a, b).first();
  const relation = async (me, other) => {
    if (!me) return { state: 'signed-out', canMessage: false };
    if (me.id === other.id) return { state: 'self', canMessage: false };
    if (me.admin || other.admin) return { state: 'open', canMessage: true, reason: 'admin' };
    const c = await connBetween(me.id, other.id);
    if (c?.status === 'blocked') return { state: 'blocked', canMessage: false, byMe: c.to_user === me.id };
    if (c?.status === 'accepted') return { state: 'connected', canMessage: true, connId: c.id };
    const pv = await privacyOf(other.id);
    if (pv.dm === 'open' && me.verified && other.verified) return { state: 'open', canMessage: true, reason: 'open' };
    if (c?.status === 'pending') return { state: c.from_user === me.id ? 'requested' : 'incoming', canMessage: false, connId: c.id };
    if (c?.status === 'declined' && c.from_user === me.id) return { state: 'declined', canMessage: false };
    return { state: pv.dm === 'closed' ? 'closed' : 'none', canMessage: false };
  };
  const visibleContact = (contact, rel, isAdminViewer) => {
    const out = {};
    for (const [k, v] of Object.entries(contact || {})) {
      if (!v?.value) continue;
      const vis = v.vis || 'private';
      if (isAdminViewer || vis === 'members' || (vis === 'connections' && ['connected', 'open'].includes(rel.state) && rel.reason !== 'open')) out[k] = v.value;
    }
    return out;
  };

  if (p === '/me/privacy' && M === 'GET') { need(u); return await privacyOf(u.id); }
  // Download my data: every row Evidara holds about the signed-in member, as one JSON file. Password hashes, session
  // tokens and stored document files are left out; tables that do not exist yet are skipped.
  if (p === '/me/export' && M === 'GET') {
    need(u); await rate(env, 'export:' + u.id, 5);
    const q = async (label, sql, ...args) => { try { return [label, (await env.DB.prepare(sql).bind(...args).all()).results]; } catch { return [label, []]; } };
    const parse = rows => rows.map(r => { const o = { ...r }; for (const k of Object.keys(o)) if (typeof o[k] === 'string' && /^[[{]/.test(o[k])) { try { o[k] = JSON.parse(o[k]); } catch { /* keep text */ } } return o; });
    const me = await env.DB.prepare('SELECT id, email, name, picture, role, created_at FROM users WHERE id = ?1').bind(u.id).first();
    const parts = await Promise.all([
      q('profile', 'SELECT * FROM profiles WHERE user_id = ?1', u.id), q('profileExtra', 'SELECT * FROM profile_ext WHERE user_id = ?1', u.id),
      q('cv', 'SELECT * FROM profile_cv WHERE user_id = ?1', u.id), q('profileHistory', 'SELECT * FROM profile_history WHERE user_id = ?1', u.id),
      q('privacy', 'SELECT * FROM privacy WHERE user_id = ?1', u.id), q('library', 'SELECT * FROM library WHERE user_id = ?1', u.id),
      q('credits', 'SELECT kind, key, title, points, detail, at FROM credits WHERE user_id = ?1', u.id), q('follows', 'SELECT * FROM follows WHERE user_id = ?1', u.id),
      q('likes', 'SELECT * FROM likes WHERE user_id = ?1', u.id), q('connections', 'SELECT * FROM connections WHERE from_user = ?1 OR to_user = ?1', u.id),
      q('submissions', 'SELECT * FROM posts WHERE user_id = ?1', u.id), q('posts', 'SELECT * FROM mposts WHERE user_id = ?1', u.id),
      q('comments', 'SELECT id, thread, parent, kind, text, created_at, deleted FROM comments WHERE user_id = ?1', u.id),
      q('messagesSent', 'SELECT id, pair, text, created_at, read_at, deleted FROM messages WHERE sender = ?1', u.id),
      q('reflections', 'SELECT * FROM reflections WHERE user_id = ?1', u.id), q('annotations', 'SELECT * FROM annotations WHERE user_id = ?1', u.id),
      q('walkthroughs', 'SELECT * FROM walkthroughs WHERE user_id = ?1', u.id),
      q('studyReviews', 'SELECT * FROM study_reviews WHERE user_id = ?1', u.id), q('greyLitReviews', 'SELECT * FROM greylit_reviews WHERE user_id = ?1', u.id),
      q('quizzes', 'SELECT study_key, total, graded, correct, created_at, graded_at FROM quiz_sets WHERE user_id = ?1', u.id),
      q('videos', 'SELECT * FROM videos WHERE user_id = ?1', u.id),
      q('aiQuestions', 'SELECT question, answer, model, at FROM ai_cache WHERE user_id = ?1', u.id),
      q('tickets', 'SELECT * FROM tickets WHERE user_id = ?1', u.id), q('termsAccepted', 'SELECT version, at FROM terms_accept WHERE user_id = ?1', u.id),
      q('verifications', 'SELECT id, data, status, note, created_at, decided_at FROM verifications WHERE user_id = ?1', u.id),
      q('restrictions', 'SELECT scope, reason, until, at FROM restrictions WHERE user_id = ?1', u.id),
      q('notices', 'SELECT kind, text, seen, at FROM account_notices WHERE email = ?1', me?.email || ''),
    ]);
    return { exportedAt: now(), service: 'Evidara', note: 'Everything Evidara holds about your account. Password hashes, sign-in tokens and stored document files are not included; ask through Report & help for copies of your uploaded files.', account: me, ...Object.fromEntries(parts.map(([k, rows]) => [k, parse(rows)])) };
  }
  if (p === '/me/privacy' && M === 'PUT') {
    need(u); const b = await body(20000);
    const dm = ['request', 'open', 'closed'].includes(b.dm) ? b.dm : 'request';
    const contact = {};
    for (const k of ['email', 'phone', 'website', 'linkedin', 'other']) {
      const v = b.contact?.[k]; if (!v?.value) continue;
      contact[k] = { value: clip(String(v.value).trim(), 200), vis: ['members', 'connections', 'private'].includes(v.vis) ? v.vis : 'connections' };
    }
    await env.DB.prepare('INSERT INTO privacy (user_id, dm_policy, contact, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(user_id) DO UPDATE SET dm_policy = ?2, contact = ?3, updated_at = ?4').bind(u.id, dm, JSON.stringify(contact), now()).run();
    return { dm, contact };
  }
  if (seg[0] === 'people' && seg[1] && M === 'GET') {
    const t = await targetUser(seg[1]); if (!t || (!t.verified && !t.admin)) fail(404, 'Member not found');
    const rel = await relation(u, t);
    const pv = await privacyOf(t.id);
    return { member: { id: t.member_id || 'admin', name: t.pname || t.name || 'Evidara admin', role: t.admin ? 'Evidara admin' : t.role_title, institution: t.institution, domain: t.domain, orcid: t.orcid, verified: !!t.verified, admin: !!t.admin, dmPolicy: pv.dm },
      relation: rel, contact: u ? visibleContact(pv.contact, rel, can(u, 'members')) : {} };
  }
  if (seg[0] === 'connections' && seg[1] && !seg[2] && M === 'POST') {
    need(u, 'verified'); allowed(u, 'connect'); await rate(env, 'conn:' + u.id, 40);
    const t = await targetUser(seg[1]); if (!t || (!t.verified && !t.admin)) fail(404, 'Member not found');
    if (t.id === u.id) fail(400, 'That is you');
    const rel = await relation(u, t);
    if (rel.canMessage) return { state: rel.state };
    if (rel.state === 'blocked') fail(403, 'You cannot contact this member');
    if (rel.state === 'closed') fail(403, 'This member is not accepting chat requests');
    if (rel.state === 'requested') return { state: 'requested' };
    const { note } = await body(4000);
    if (screenText(note)) fail(400, 'Remove patient-identifying details from your note');
    if (rel.state === 'incoming') { await env.DB.prepare(`UPDATE connections SET status = 'accepted', decided_at = ?2 WHERE id = ?1`).bind(rel.connId, now()).run(); return { state: 'connected' }; }
    await env.DB.prepare(`INSERT INTO connections (id, from_user, to_user, status, note, created_at) VALUES (?1, ?2, ?3, 'pending', ?4, ?5)
      ON CONFLICT(from_user, to_user) DO UPDATE SET status = 'pending', note = ?4, created_at = ?5, decided_at = NULL`).bind(uid(), u.id, t.id, clip(note, 500), now()).run();
    return { state: 'requested' };
  }
  if (seg[0] === 'connections' && seg[1] && seg[2] && M === 'POST') {
    need(u);
    const c = await env.DB.prepare('SELECT * FROM connections WHERE id = ?1').bind(seg[1]).first(); if (!c) fail(404, 'Not found');
    const action = seg[2];
    if (action === 'withdraw') { if (c.from_user !== u.id) fail(403, 'Not yours'); await env.DB.prepare('DELETE FROM connections WHERE id = ?1').bind(c.id).run(); return { ok: true }; }
    // Unblock: only the person who blocked (stored as to_user) can lift it; the pair goes back to no connection.
    if (action === 'unblock') { if (c.status !== 'blocked' || c.to_user !== u.id) fail(403, 'Only the person who blocked can unblock'); await env.DB.prepare('DELETE FROM connections WHERE id = ?1').bind(c.id).run(); return { ok: true }; }
    if (c.to_user !== u.id && !(action === 'block' && c.from_user === u.id)) fail(403, 'Only the person asked can answer');
    if (action === 'accept') { if (!u.verified && !u.admin) fail(403, 'Only verified members can accept chats'); await env.DB.prepare(`UPDATE connections SET status = 'accepted', decided_at = ?2 WHERE id = ?1`).bind(c.id, now()).run(); }
    else if (action === 'decline') await env.DB.prepare(`UPDATE connections SET status = 'declined', decided_at = ?2 WHERE id = ?1`).bind(c.id, now()).run();
    else if (action === 'block') await env.DB.prepare(`UPDATE connections SET status = 'blocked', to_user = ?2, from_user = ?3, decided_at = ?4 WHERE id = ?1`).bind(c.id, u.id, c.from_user === u.id ? c.to_user : c.from_user, now()).run();
    else fail(400, 'Unknown action');
    return { ok: true };
  }
  if (p === '/connections' && M === 'GET') {
    need(u);
    const rows = (await env.DB.prepare(`SELECT c.id, c.status, c.note, c.created_at, c.from_user, c.to_user,
      pf.member_id AS fromId, COALESCE(pf.name, uf.name) AS fromName, pt.member_id AS toId, COALESCE(pt.name, ut.name) AS toName
      FROM connections c JOIN users uf ON uf.id = c.from_user JOIN users ut ON ut.id = c.to_user LEFT JOIN profiles pf ON pf.user_id = c.from_user LEFT JOIN profiles pt ON pt.user_id = c.to_user
      WHERE c.from_user = ?1 OR c.to_user = ?1 ORDER BY c.created_at DESC LIMIT 300`).bind(u.id).all()).results;
    return { incoming: rows.filter(r => r.to_user === u.id && r.status === 'pending').map(r => ({ id: r.id, memberId: r.fromId, name: r.fromName, note: r.note, at: r.created_at })),
      outgoing: rows.filter(r => r.from_user === u.id && ['pending', 'declined'].includes(r.status)).map(r => ({ id: r.id, memberId: r.toId, name: r.toName, status: r.status, at: r.created_at })),
      connected: rows.filter(r => r.status === 'accepted').map(r => r.from_user === u.id ? { id: r.id, memberId: r.toId, name: r.toName } : { id: r.id, memberId: r.fromId, name: r.fromName }),
      blocked: rows.filter(r => r.status === 'blocked' && r.to_user === u.id).map(r => ({ id: r.id, memberId: r.fromId, name: r.fromName })) };
  }
  if (p === '/chats' && M === 'GET') {
    need(u);
    const rows = (await env.DB.prepare(`SELECT m.pair, MAX(m.created_at) AS last_at,
        (SELECT text FROM messages m2 WHERE m2.pair = m.pair AND m2.deleted = 0 ORDER BY created_at DESC LIMIT 1) AS last_text,
        SUM(CASE WHEN m.sender != ?1 AND m.read_at IS NULL AND m.deleted = 0 THEN 1 ELSE 0 END) AS unread
      FROM messages m WHERE (m.pair LIKE ?2 OR m.pair LIKE ?3) GROUP BY m.pair ORDER BY last_at DESC LIMIT 100`).bind(u.id, u.id + ':%', '%:' + u.id).all()).results;
    const out = [];
    for (const r of rows) {
      const other = r.pair.split(':').find(x => x !== u.id);
      const o = await env.DB.prepare('SELECT u.name, u.role, p.member_id, p.name AS pname FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?1').bind(other).first();
      out.push({ with: o?.role === 'admin' && !o?.member_id ? 'admin' : (o?.member_id || 'admin'), name: o?.pname || o?.name || 'Member', admin: o?.role === 'admin', lastAt: r.last_at, last: clip(r.last_text, 120), unread: r.unread });
    }
    return { chats: out, unread: out.reduce((n, c) => n + c.unread, 0) };
  }
  if (seg[0] === 'chats' && seg[1] && !seg[2] && M === 'GET') {
    need(u);
    const t = await targetUser(seg[1]); if (!t) fail(404, 'Member not found');
    const rel = await relation(u, t);
    const pair = pairOf(u.id, t.id);
    const after = url.searchParams.get('after') || '';
    const has = await env.DB.prepare('SELECT 1 FROM messages WHERE pair = ?1 LIMIT 1').bind(pair).first();
    if (!rel.canMessage && !has) fail(403, 'Chat opens after the member accepts your request');
    const msgs = (await env.DB.prepare('SELECT id, sender, text, created_at AS at, read_at AS readAt FROM messages WHERE pair = ?1 AND deleted = 0 AND created_at > ?2 ORDER BY created_at LIMIT 300').bind(pair, after).all()).results
      .map(m => ({ id: m.id, mine: m.sender === u.id, text: m.text, at: m.at, read: !!m.readAt }));
    if (msgs.length) {
      const ph = msgs.map((_, i) => `?${i + 1}`).join(',');
      const atts = (await env.DB.prepare(`SELECT id, message_id, kind, name, src FROM msg_attach WHERE message_id IN (${ph})`).bind(...msgs.map(m => m.id)).all()).results;
      for (const m of msgs) m.attachments = atts.filter(a => a.message_id === m.id).map(a => a.kind === 'link' ? { kind: 'link', name: a.name, url: a.src }
        : a.kind === 'drive' ? { kind: 'drive', name: a.name, id: a.src.split('|')[0], mime: a.src.split('|')[1] || '' } : { kind: a.kind, name: a.name, url: `${pubBase}/mfile/${a.id}` });
    }
    await env.DB.prepare('UPDATE messages SET read_at = ?3 WHERE pair = ?1 AND sender != ?2 AND read_at IS NULL').bind(pair, u.id, now()).run();
    return { messages: msgs, relation: rel };
  }
  if (seg[0] === 'chats' && seg[1] && !seg[2] && M === 'POST') {
    need(u); allowed(u, 'message'); await rate(env, 'msg:' + u.id, 600);
    const t = await targetUser(seg[1]); if (!t) fail(404, 'Member not found');
    const rel = await relation(u, t);
    if (!rel.canMessage) fail(403, rel.state === 'blocked' ? 'You cannot message this member' : 'Chat opens after the member accepts your request');
    const { text, attachments } = await body(9e6);
    const t2 = clip(text, 4000).trim();
    const att = Array.isArray(attachments) ? attachments.slice(0, 6) : [];
    if (!t2 && !att.length) fail(400, 'Empty message');
    if (screenText(t2)) fail(400, 'Looks like patient details (ID, phone, date of birth). Remove them before sending.');
    const OK_FILE = /^(image\/(png|jpe?g|webp|gif)|application\/pdf|text\/(plain|csv)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|presentationml\.presentation|spreadsheetml\.sheet)|vnd\.ms-(excel|powerpoint)))$/;
    const id = uid();
    const rows = [];
    for (const [i, a] of att.entries()) {
      if ((a.kind === 'image' || a.kind === 'file') && a.dataUrl) {
        const mime = (String(a.dataUrl).match(/^data:([^;]+);/) || [])[1] || '';
        if (!OK_FILE.test(mime)) fail(415, 'That file type cannot be sent. Use images, PDF, Office documents, TXT or CSV.');
        rows.push({ kind: mime.startsWith('image/') ? 'image' : 'file', name: clip(a.name, 160), src: await putDataUrl(env, `msg/${id}/${i}`, a.dataUrl, 1.9e6) });
      } else if (a.kind === 'drive' && /^[\w-]{10,120}$/.test(a.id || '')) rows.push({ kind: 'drive', name: clip(a.name, 160), src: a.id + '|' + clip(a.mime, 80) });
      else if (a.kind === 'link' && /^https?:\/\//.test(a.url || '')) rows.push({ kind: 'link', name: clip(a.name || a.url, 160), src: clip(a.url, 1000) });
    }
    await env.DB.prepare('INSERT INTO messages (id, pair, sender, text, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, pairOf(u.id, t.id), u.id, t2, now()).run();
    for (const r of rows) await env.DB.prepare('INSERT INTO msg_attach (id, message_id, kind, name, src, size) VALUES (?1,?2,?3,?4,?5,0)').bind(uid(), id, r.kind, r.name, r.src).run();
    return { id };
  }
  if (seg[0] === 'chats' && seg[1] && seg[2] === 'report' && M === 'POST') {
    need(u); await rate(env, 'chatrep:' + u.id, 20);
    const t = await targetUser(seg[1]); if (!t) fail(404, 'Member not found');
    const { reason } = await body(4000);
    await env.DB.prepare('INSERT INTO reports (id, reporter, pair, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(uid(), u.id, pairOf(u.id, t.id), clip(reason, 500), now()).run();
    return { ok: true };
  }
  if (seg[0] === 'messages' && seg[1] && M === 'DELETE') {
    need(u);
    const m = await env.DB.prepare('SELECT sender FROM messages WHERE id = ?1').bind(seg[1]).first(); if (!m) fail(404, 'Not found');
    if (m.sender !== u.id && !can(u, 'reports')) fail(403, 'Not yours');
    await env.DB.prepare('UPDATE messages SET deleted = 1 WHERE id = ?1').bind(seg[1]).run(); return { ok: true };
  }

  // ---------- profile dashboard, member posts, EV marks ----------
  // ---------- LinkedIn-style sections + location ----------
  const cvClean = b => {
    const list = (arr, fields, max = 30) => (Array.isArray(arr) ? arr : []).slice(0, max).map(x => Object.fromEntries(fields.map(([k, n]) => [k, clip(x?.[k], n)]))).filter(x => Object.values(x).some(Boolean));
    return {
      experience: list(b.experience, [['title', 120], ['org', 160], ['place', 120], ['start', 20], ['end', 20], ['desc', 1500]]),
      education: list(b.education, [['school', 160], ['degree', 160], ['field', 120], ['start', 20], ['end', 20], ['desc', 800]]),
      certifications: list(b.certifications, [['name', 160], ['issuer', 160], ['date', 20], ['url', 300]]),
      achievements: list(b.achievements, [['title', 160], ['issuer', 160], ['date', 20], ['desc', 800]]),
      skills: (Array.isArray(b.skills) ? b.skills : []).slice(0, 50).map(s => clip(s, 60)).filter(Boolean),
      linkedin: /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[\w%-]+\/?$/.test(b.linkedin || '') ? clip(b.linkedin, 200) : '',
    };
  };
  const roundLoc = l => {
    const lat = Number(l?.lat), lng = Number(l?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat: Math.round(lat * 20) / 20, lng: Math.round(lng * 20) / 20, city: clip(l.city, 80), country: clip(l.country, 60), vis: ['members', 'connections', 'private'].includes(l.vis) ? l.vis : 'members', at: now() };
  };
  const cvOf = async uid2 => { const r = await env.DB.prepare('SELECT * FROM profile_cv WHERE user_id = ?1').bind(uid2).first(); if (!r) return null; const j = k => JSON.parse(r[k] || '[]'); return { experience: j('experience'), education: j('education'), certifications: j('certifications'), achievements: j('achievements'), skills: j('skills'), linkedin: r.linkedin || '', location: r.location ? JSON.parse(r.location) : null }; };
  const canSeeLoc = async (viewer, ownerId, loc) => {
    if (!loc) return false;
    if (viewer && (viewer.id === ownerId || viewer.admin)) return true;
    if (loc.vis === 'members') return !!viewer;
    if (loc.vis === 'connections' && viewer) { const c = await env.DB.prepare(`SELECT 1 FROM connections WHERE status = 'accepted' AND ((from_user = ?1 AND to_user = ?2) OR (from_user = ?2 AND to_user = ?1))`).bind(viewer.id, ownerId).first(); return !!c; }
    return false;
  };

  if (p === '/me/cv' && M === 'GET') { need(u); return { cv: await cvOf(u.id) || cvClean({}) }; }
  if (p === '/me/cv' && M === 'PUT') {
    need(u); const b = await body(400000);
    const c = cvClean(b);
    if (screenText(JSON.stringify(c))) fail(400, 'Remove patient-identifying details');
    const cur = await cvOf(u.id);
    const loc = b.location === null ? null : b.location ? roundLoc(b.location) : cur?.location || null;
    await logHistory(u.id, cur ? { ...cur, location: cur.location ? `${cur.location.city || ''} (${cur.location.vis})` : null } : null, { ...c, location: loc ? `${loc.city || ''} (${loc.vis})` : null });
    await env.DB.prepare(`INSERT INTO profile_cv (user_id, experience, education, certifications, achievements, skills, linkedin, location, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
      ON CONFLICT(user_id) DO UPDATE SET experience=?2, education=?3, certifications=?4, achievements=?5, skills=?6, linkedin=?7, location=?8, updated_at=?9`)
      .bind(u.id, JSON.stringify(c.experience), JSON.stringify(c.education), JSON.stringify(c.certifications), JSON.stringify(c.achievements), JSON.stringify(c.skills), c.linkedin, loc ? JSON.stringify(loc) : null, now()).run();
    return { cv: { ...c, location: loc } };
  }
  if (p === '/map/members' && M === 'GET') {
    // Members who shared a location the viewer is allowed to see, plus lines to the viewer's accepted connections.
    const rows = (await env.DB.prepare(`SELECT c.user_id, c.location, p.member_id, p.name, p.role_title, p.domain, p.verified, x.avatar FROM profile_cv c JOIN profiles p ON p.user_id = c.user_id LEFT JOIN profile_ext x ON x.user_id = c.user_id WHERE c.location IS NOT NULL AND p.member_id IS NOT NULL LIMIT 2000`).all()).results;
    const conns = u ? new Set((await env.DB.prepare(`SELECT CASE WHEN from_user = ?1 THEN to_user ELSE from_user END AS other FROM connections WHERE status = 'accepted' AND (from_user = ?1 OR to_user = ?1)`).bind(u.id).all()).results.map(r => r.other)) : new Set();
    const pts = [];
    for (const r of rows) {
      const loc = JSON.parse(r.location);
      const mine = u && r.user_id === u.id;
      const visible = mine || can(u, 'members') || (loc.vis === 'members' && u) || (loc.vis === 'connections' && conns.has(r.user_id));
      if (!visible) continue;
      pts.push({ id: r.member_id, name: r.name, role: r.role_title, domain: r.domain, avatar: r.avatar || null, verified: !!r.verified, lat: loc.lat, lng: loc.lng, city: loc.city, country: loc.country, me: !!mine, connected: conns.has(r.user_id) });
    }
    return { points: pts, signedIn: !!u, total: rows.length };
  }

  // ---------- learning credits ----------
  if (p === '/credits' && M === 'POST') {
    need(u); await rate(env, 'credit:' + u.id, 300);
    const b = await body(40000);
    const KINDS = ['listen', 'watch', 'study', 'read', 'discuss', 'contribute', 'research'];
    const kind = KINDS.includes(b.kind) ? b.kind : null; if (!kind) fail(400, 'Unknown credit type');
    const key = clip(b.key, 200); if (!key) fail(400, 'Missing key');
    const day = now().slice(0, 10);
    // The leaderboard must not be scriptable: the browser's claims are bounded per type and day (well above what one
    // person reads, hears or watches), and research credits only come from the Research hub.
    const CAP = { read: 20, listen: 15, watch: 15, research: 10 };
    if (kind === 'research' && !/^hub:[a-z0-9-]{2,120}$/.test(key)) fail(400, 'Research credits come from the Research hub');
    if (CAP[kind] && await bump(env.DB, day, `credit:${kind}:${u.id}`, Number(env['CREDIT_' + kind.toUpperCase() + '_PER_DAY'] || CAP[kind])) === null) fail(429, `Today's limit for ${kind} credits is reached. It refreshes at 05:30 IST.`);
    let detail = { progress: Math.round(Number(b.progress) || 0), question: clip(b.question, 300) };
    let points = 1;
    if (kind === 'study') {
      const review = clip(b.review, 4000).trim();
      const words = (review.match(/\S+/g) || []).length;
      if (words < 40) fail(400, 'Write your own review of at least 40 words');
      if (screenText(review)) fail(400, 'Remove patient-identifying details from your review');
      const papers = (Array.isArray(b.papers) ? b.papers : []).slice(0, 10).map(x => clip(x, 200));
      if (papers.length < 2) fail(400, 'A study path needs at least two papers');
      detail = { ...detail, review, papers, overlap: Number(b.overlap) || 0 };
      points = papers.length + 2;
    } else if (kind === 'listen' || kind === 'watch') {
      if (!b.passed) fail(400, 'Answer the question correctly to earn the credit');
      if ((Number(b.progress) || 0) < 80) fail(400, 'Listen to or watch at least 80% first');
    } else if (kind === 'read') {
      const total = Math.floor(Number(b.total) || 0), correct = Math.floor(Number(b.correct) || 0);
      if (total > 10 || correct < 0 || correct > total) fail(400, 'That score is not possible');
      if (total >= 3) {
        // Comprehension check built from the paper's own text: 70%+ earns the reading credit.
        if (!b.passed || correct / total < 0.7) fail(400, 'Score at least 70% on the comprehension check to earn the credit');
        points = 2; detail = { progress: 100, correct, total };
      } else {
        if ((Number(b.progress) || 0) < 90) fail(400, 'Read the whole article first');
        points = 2; detail = { progress: Math.round(Number(b.progress) || 0) };
      }
    } else if (kind === 'research') {
      points = 2; detail = { topic: clip(b.topic, 200), studies: Number(b.studies) || 0 };
    } else if (kind === 'discuss' || kind === 'contribute') {
      // AI-validated: genuine, on-topic, substantive engagement earns 1-3; rubbish earns 0 (not an error).
      const text = clip(b.text, 6000).trim();
      if ((text.match(/\S+/g) || []).length < 12) fail(400, 'Too short to assess — add more of your own thinking.');
      if (screenText(text)) fail(400, 'Remove patient-identifying details first');
      if (await bump(env.DB, day, 'credit:ai:' + u.id, Number(env.CREDIT_AI_PER_DAY || 20)) === null) fail(429, "You have reached today's limit for validated contribution credits. It refreshes at 05:30 IST.");
      const score = await rateContribution(env, text, clip(b.topic, 200));
      if (score <= 0) return { awarded: 0, already: false, total: await creditTotal(env, u.id), reason: 'Not substantive enough yet — add specific, on-topic detail or a real question/insight.' };
      points = score; detail = { topic: clip(b.topic, 200), words: (text.match(/\S+/g) || []).length, score };
    }
    const r = await env.DB.prepare('INSERT OR IGNORE INTO credits (id, user_id, kind, key, title, points, detail, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(uid(), u.id, kind, key, clip(b.title, 300), points, JSON.stringify(detail), now()).run();
    const total = await creditTotal(env, u.id);
    return { awarded: r.meta?.changes ? points : 0, already: !r.meta?.changes, total, points };
  }
  if (p === '/me/credits' && M === 'GET') {
    need(u);
    const rows = (await env.DB.prepare('SELECT kind, key, title, points, detail, at FROM credits WHERE user_id = ?1 ORDER BY at DESC LIMIT 500').bind(u.id).all()).results;
    // The list is capped at 500 rows; the total is the true sum (the same number the leaderboard uses).
    return { credits: rows.map(r => ({ ...r, detail: JSON.parse(r.detail || '{}') })), total: await creditTotal(env, u.id) };
  }

  // ---------- Comprehension quiz: a set fixed to the member, graded once on the server ----------
  // Issue (or re-fetch) the member's personal set for a study. The set is seeded from the member's own id, so two
  // people get different mixed questions and no one can share answers; it is stored, so re-calling returns the SAME set
  // (no re-roll). The answer key stays on the server — only prompts/options/choices go to the browser until it grades.
  if ((p === '/quiz' || p === '/quiz/grade') && M === 'POST') {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS quiz_sets (user_id TEXT, study_key TEXT, questions TEXT, total INTEGER, graded INTEGER DEFAULT 0, correct INTEGER DEFAULT 0, created_at TEXT, graded_at TEXT, PRIMARY KEY (user_id, study_key))').run();
    need(u); await rate(env, 'quiz:' + u.id, 600);
    const strip = qs => qs.map(q => ({ type: q.type, prompt: q.prompt, text: q.text, options: q.options }));
    if (p === '/quiz') {
      const b = await body(240000);
      const key = clip(b.key, 200); if (!key) fail(400, 'Missing study');
      const row = await env.DB.prepare('SELECT questions, total, graded, correct FROM quiz_sets WHERE user_id = ?1 AND study_key = ?2').bind(u.id, key).first();
      if (row) {
        const qs = JSON.parse(row.questions || '[]');
        return { questions: strip(qs), total: row.total, graded: !!row.graded, correct: row.graded ? row.correct : null, reveal: row.graded ? qs.map(q => ({ answer: q.answer, source: q.source })) : null };
      }
      const sentences = (Array.isArray(b.sentences) ? b.sentences : []).map(s => clip(s, 400)).filter(Boolean).slice(0, 400);
      const qs = buildQuizSet({ key, title: clip(b.title, 300), design: clip(b.design, 80), sentences }, 5, qzHash(u.id) % 100000);
      if (qs.length < 3) return { questions: [], total: 0, graded: false, correct: null, tooThin: true };
      await env.DB.prepare('INSERT OR IGNORE INTO quiz_sets (user_id, study_key, questions, total, graded, correct, created_at) VALUES (?1,?2,?3,?4,0,0,?5)')
        .bind(u.id, key, JSON.stringify(qs), qs.length, now()).run();
      const saved = await env.DB.prepare('SELECT questions, total, graded, correct FROM quiz_sets WHERE user_id = ?1 AND study_key = ?2').bind(u.id, key).first();
      const sq = JSON.parse(saved.questions || '[]');   // always serve the stored set (handles a lost INSERT OR IGNORE race)
      return { questions: strip(sq), total: saved.total, graded: !!saved.graded, correct: saved.graded ? saved.correct : null, reveal: null };
    }
    // /quiz/grade — grade the stored set exactly once; the score is computed here from the server's own answer key.
    const b = await body(20000);
    const key = clip(b.key, 200); if (!key) fail(400, 'Missing study');
    const row = await env.DB.prepare('SELECT questions, total, graded, correct FROM quiz_sets WHERE user_id = ?1 AND study_key = ?2').bind(u.id, key).first();
    if (!row) fail(400, 'Start the check first');
    const qs = JSON.parse(row.questions || '[]');
    const reveal = qs.map(q => ({ answer: q.answer, source: q.source }));
    if (row.graded) return { correct: row.correct, total: row.total, graded: true, reveal, already: true };
    const picks = Array.isArray(b.picks) ? b.picks : [];
    let correct = 0;
    qs.forEach((q, i) => { if (picks[i] != null && String(picks[i]).toLowerCase() === String(q.answer).toLowerCase()) correct++; });
    await env.DB.prepare('UPDATE quiz_sets SET graded = 1, correct = ?3, graded_at = ?4 WHERE user_id = ?1 AND study_key = ?2').bind(u.id, key, correct, now()).run();
    return { correct, total: row.total, graded: true, reveal, already: false };
  }

  // ---------- Study reflections (public long answer + private short/MCQ) ----------
  // Post or update your reflection on a study. Any signed-in member can post; it is screened for patient details and
  // tagged with your verified status so the public list can group it. Credits scale with MCQ score and effort.
  if (p === '/reflections' && M === 'POST') {
    need(u); allowed(u, 'comment'); await rate(env, 'reflect:' + u.id, 60);
    const b = await body(env.FILES ? 6e6 : 3e6);
    const key = clip(b.key, 200); if (!key) fail(400, 'Missing study');
    const one = clip(b.oneSentence, 400).trim();
    const short = clip(b.short, 1500).trim();
    const long = clip(b.long, 8000).trim();
    const hasAudio = typeof b.audio === 'string' && /^data:audio\/[\w.+-]+;base64,/.test(b.audio);
    for (const t of [one, short, long]) if (t && screenText(t)) fail(400, 'Remove patient-identifying details first');
    const longWords = (long.match(/\S+/g) || []).length;
    const shortWords = (short.match(/\S+/g) || []).length;
    if (!hasAudio && longWords < 15) fail(400, 'Write a reflection of at least 15 words, or record or upload audio.');
    let audioKey = null, audioMime = null;
    if (hasAudio) {
      audioMime = (b.audio.match(/^data:(audio\/[\w.+-]+);base64,/) || [])[1] || 'audio/webm';
      audioKey = await putDataUrl(env, `reflect/${u.id}/${uid().slice(0, 10)}`, b.audio, env.FILES ? 5e6 : 2.6e6);
    }
    // Score comes only from the server-graded quiz (quiz_sets), never from the browser, so it cannot be falsified.
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS quiz_sets (user_id TEXT, study_key TEXT, questions TEXT, total INTEGER, graded INTEGER DEFAULT 0, correct INTEGER DEFAULT 0, created_at TEXT, graded_at TEXT, PRIMARY KEY (user_id, study_key))').run();
    const qg = await env.DB.prepare('SELECT correct, total, graded FROM quiz_sets WHERE user_id = ?1 AND study_key = ?2').bind(u.id, key).first();
    const mcqCorrect = qg && qg.graded ? Math.max(0, Math.min(10, qg.correct)) : 0;
    const mcqTotal = qg ? Math.max(0, Math.min(10, qg.total)) : 0;
    // Credit: participation + MCQ score (server-graded, capped) + effort (short answer, length, audio).
    let points = 1 + Math.min(5, mcqCorrect);
    if (shortWords >= 20) points += 1;
    if (hasAudio) points += 3; else if (longWords >= 120) points += 3; else if (longWords >= 60) points += 2;
    points = Math.min(12, points);
    const id = uid(); const name = clip(u.profile?.name || u.name || 'Member', 120); const memberId = u.profile?.member_id || '';
    await env.DB.prepare(`INSERT INTO reflections (id, study_key, user_id, member_id, name, verified, one_sentence, short_text, long_text, audio_key, audio_mime, mcq_correct, mcq_total, points, title, hidden, created_at, updated_at)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,0,?16,?16)
      ON CONFLICT(user_id, study_key) DO UPDATE SET one_sentence=?7, short_text=?8, long_text=?9, audio_key=COALESCE(?10,audio_key), audio_mime=COALESCE(?11,audio_mime), mcq_correct=?12, mcq_total=?13, points=MAX(points,?14), name=?5, verified=?6, title=?15, updated_at=?16, hidden=0`)
      .bind(id, key, u.id, memberId, name, u.verified ? 1 : 0, one, short, long, audioKey, audioMime, mcqCorrect, mcqTotal, points, clip(b.title, 300), now()).run();
    const cr = !(await creditRoom(env, u.id, 'reflect', key, Number(env.CREDIT_REFLECT_PER_DAY || 10))) ? { meta: { changes: 0 } } : await env.DB.prepare('INSERT OR IGNORE INTO credits (id, user_id, kind, key, title, points, detail, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(uid(), u.id, 'reflect', key, clip(b.title, 300), points, JSON.stringify({ mcqCorrect, mcqTotal, audio: hasAudio, words: longWords }), now()).run();
    return { ok: true, awarded: cr.meta?.changes ? points : 0, already: !cr.meta?.changes, points, total: await creditTotal(env, u.id) };
  }
  // Read a study's public reflections (anyone). Grouped on the client into All / Verified / Members.
  if (p === '/reflections' && M === 'GET') {
    const key = clip(url.searchParams.get('key'), 200); if (!key) fail(400, 'Missing study');
    const rows = (await env.DB.prepare(`SELECT id, member_id AS memberId, name, verified, one_sentence AS oneSentence, long_text AS longText, audio_key AS audioKey, mcq_correct AS mcqCorrect, mcq_total AS mcqTotal, created_at AS at, user_id FROM reflections WHERE study_key = ?1 AND hidden = 0 ORDER BY verified DESC, created_at DESC LIMIT 200`).bind(key).all()).results;
    return { reflections: rows.map(r => ({ id: r.id, memberId: r.memberId, name: r.name || 'Member', verified: !!r.verified, oneSentence: r.oneSentence, longText: r.longText, audio: r.audioKey ? `${pubBase}/files/${r.audioKey}` : null, mcqCorrect: r.mcqCorrect, mcqTotal: r.mcqTotal, at: r.at, mine: u ? r.user_id === u.id : false })) };
  }
  // Hide a reflection: its author, or a moderator.
  if (p === '/reflections/delete' && M === 'POST') {
    need(u); const b = await body(2000); const id = clip(b.id, 64); if (!id) fail(400, 'Missing id');
    const row = await env.DB.prepare('SELECT user_id FROM reflections WHERE id = ?1').bind(id).first();
    if (!row) fail(404, 'Not found');
    if (row.user_id !== u.id && !can(u, 'moderate')) fail(403, 'You can only remove your own reflection');
    await env.DB.prepare('UPDATE reflections SET hidden = 1, updated_at = ?2 WHERE id = ?1').bind(id, now()).run();
    return { ok: true };
  }
  // Credit race: top members by total credits (only those with a public Evidara ID), plus the viewer's own rank.
  if (p === '/leaderboard' && M === 'GET') {
    const rows = (await env.DB.prepare(`SELECT c.user_id, SUM(c.points) pts, COUNT(*) items, COALESCE(p.name, u.name) name, p.member_id memberId, COALESCE(p.verified,0) verified
      FROM credits c JOIN users u ON u.id = c.user_id LEFT JOIN profiles p ON p.user_id = c.user_id
      GROUP BY c.user_id HAVING p.member_id IS NOT NULL ORDER BY pts DESC, items DESC LIMIT 50`).all()).results;
    const board = rows.map((r, i) => ({ rank: i + 1, name: r.name || 'Member', memberId: r.memberId, verified: !!r.verified, points: r.pts, items: r.items }));
    let me = null;
    if (u) {
      const mine = await env.DB.prepare('SELECT COALESCE(SUM(points),0) pts, COUNT(*) items FROM credits WHERE user_id = ?1').bind(u.id).first();
      const ahead = (await env.DB.prepare(`SELECT COUNT(*) n FROM (SELECT user_id, SUM(points) pts FROM credits GROUP BY user_id HAVING pts > ?1)`).bind(mine?.pts || 0).first())?.n || 0;
      me = { points: mine?.pts || 0, items: mine?.items || 0, rank: ahead + 1, memberId: u.profile?.member_id || '', name: u.profile?.name || u.name || 'You', verified: !!u.verified, listed: !!u.profile?.member_id };
    }
    return { board, me };
  }

  // ---------- Public "understanding" layer: shared annotations + screen-recorded walkthroughs ----------
  // A learner publishes how they read a study: highlights, underlines, questions (?), commitments (!), notes, links
  // and whole-section comments — each anchored to a quote/section. Everyone can read them, grouped by author; a study
  // page has a clean mode and an open understanding mode. No AI writes any of this; patient details are screened.
  if (p === '/annotations' && M === 'POST') {
    need(u); allowed(u, 'comment'); await rate(env, 'annot:' + u.id, 400);
    const b = await body(80000);
    const key = clip(b.key, 200); if (!key) fail(400, 'Missing study');
    const KINDS = ['highlight', 'underline', 'note', 'question', 'commitment', 'link', 'section'];
    const kind = KINDS.includes(b.kind) ? b.kind : 'note';
    const quote = clip(b.quote, 1200).trim();
    const note = clip(b.note, 3000).trim();
    const section = clip(b.section, 300).trim();
    const href = clip(b.href, 600).trim();
    const color = clip(b.color, 12);
    if (kind !== 'section' && quote.length < 3) fail(400, 'Select some text to annotate');
    if (['note', 'question', 'commitment', 'section'].includes(kind) && !note) fail(400, 'Write your note');
    if (kind === 'link' && !href && !note) fail(400, 'Add a link or a note');
    for (const t of [quote, note]) if (t && screenText(t)) fail(400, 'Remove patient-identifying details first');
    const cnt = (await env.DB.prepare('SELECT COUNT(*) n FROM annotations WHERE study_key = ?1 AND user_id = ?2 AND hidden = 0').bind(key, u.id).first())?.n || 0;
    if (cnt >= 400) fail(429, 'You already have a lot of notes on this study.');
    const id = uid(); const name = clip(u.profile?.name || u.name || 'Member', 120); const memberId = u.profile?.member_id || '';
    await env.DB.prepare(`INSERT INTO annotations (id, study_key, user_id, member_id, name, verified, kind, color, quote, section, note, href, title, hidden, created_at, updated_at)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,0,?14,?14)`)
      .bind(id, key, u.id, memberId, name, u.verified ? 1 : 0, kind, color, quote, section, note, href, clip(b.title, 300), now()).run();
    // One small contribution credit per study for publishing your understanding (not per annotation — no gaming).
    const cr = !(await creditRoom(env, u.id, 'contribute', 'understand:' + key, Number(env.CREDIT_UNDERSTAND_PER_DAY || 10))) ? { meta: { changes: 0 } } : await env.DB.prepare('INSERT OR IGNORE INTO credits (id, user_id, kind, key, title, points, detail, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(uid(), u.id, 'contribute', 'understand:' + key, clip(b.title, 300), 2, JSON.stringify({ topic: 'Published understanding of a study' }), now()).run();
    return { ok: true, id, awarded: cr.meta?.changes ? 2 : 0, total: await creditTotal(env, u.id) };
  }
  // Edit your own annotation's note/colour/href.
  if (p === '/annotations' && M === 'PUT') {
    need(u); const b = await body(80000); const id = clip(b.id, 64); if (!id) fail(400, 'Missing id');
    const row = await env.DB.prepare('SELECT user_id FROM annotations WHERE id = ?1').bind(id).first();
    if (!row) fail(404, 'Not found'); if (row.user_id !== u.id) fail(403, 'You can only edit your own note');
    const note = clip(b.note, 3000).trim(); const href = clip(b.href, 600).trim(); const color = clip(b.color, 12);
    if (note && screenText(note)) fail(400, 'Remove patient-identifying details first');
    await env.DB.prepare('UPDATE annotations SET note = ?2, href = ?3, color = COALESCE(NULLIF(?4,\'\'), color), updated_at = ?5 WHERE id = ?1').bind(id, note, href, color, now()).run();
    return { ok: true };
  }
  // Read a study's public annotations (anyone). The client groups them by author and renders them on the reader.
  if (p === '/annotations' && M === 'GET') {
    const key = clip(url.searchParams.get('key'), 200); if (!key) fail(400, 'Missing study');
    const rows = (await env.DB.prepare(`SELECT id, member_id AS memberId, name, verified, kind, color, quote, section, note, href, created_at AS at, user_id
      FROM annotations WHERE study_key = ?1 AND hidden = 0 ORDER BY created_at ASC LIMIT 2000`).bind(key).all()).results;
    return { annotations: rows.map(r => ({ id: r.id, memberId: r.memberId, name: r.name || 'Member', verified: !!r.verified, kind: r.kind, color: r.color, quote: r.quote, section: r.section, note: r.note, href: r.href, at: r.at, userId: r.user_id, mine: u ? r.user_id === u.id : false })) };
  }
  if (p === '/annotations/delete' && M === 'POST') {
    need(u); const b = await body(2000); const id = clip(b.id, 64); if (!id) fail(400, 'Missing id');
    const row = await env.DB.prepare('SELECT user_id FROM annotations WHERE id = ?1').bind(id).first();
    if (!row) fail(404, 'Not found');
    if (row.user_id !== u.id && !can(u, 'moderate')) fail(403, 'You can only remove your own note');
    await env.DB.prepare('UPDATE annotations SET hidden = 1, updated_at = ?2 WHERE id = ?1').bind(id, now()).run();
    return { ok: true };
  }
  // Publish a short screen-recorded walkthrough (you explaining the study). Stored in R2, served publicly.
  if (p === '/walkthrough' && M === 'POST') {
    need(u); allowed(u, 'comment'); await rate(env, 'walk:' + u.id, 20);
    if (!env.FILES) fail(503, 'Video walkthroughs need Evidara file storage (R2), which is not switched on yet.');
    const b = await body(85e6);
    const key = clip(b.key, 200); if (!key) fail(400, 'Missing study');
    const title = clip(b.title, 300).trim();
    if (title && screenText(title)) fail(400, 'Remove patient-identifying details from the title first');
    if (typeof b.video !== 'string' || !/^data:video\/[\w.+-]+;base64,/.test(b.video)) fail(400, 'Missing the recording');
    const mime = (b.video.match(/^data:(video\/[\w.+-]+);base64,/) || [])[1] || 'video/webm';
    const secs = Math.max(0, Math.min(1800, Math.round(Number(b.secs) || 0)));
    const videoKey = await putDataUrl(env, `walk/${u.id}/${uid().slice(0, 10)}`, b.video, 80e6);
    const id = uid(); const name = clip(u.profile?.name || u.name || 'Member', 120); const memberId = u.profile?.member_id || '';
    await env.DB.prepare(`INSERT INTO walkthroughs (id, study_key, user_id, member_id, name, verified, video_key, mime, secs, title, hidden, created_at)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,?11)`).bind(id, key, u.id, memberId, name, u.verified ? 1 : 0, videoKey, mime, secs, title, now()).run();
    const cr = !(await creditRoom(env, u.id, 'contribute', 'walk:' + key, Number(env.CREDIT_WALK_PER_DAY || 5))) ? { meta: { changes: 0 } } : await env.DB.prepare('INSERT OR IGNORE INTO credits (id, user_id, kind, key, title, points, detail, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(uid(), u.id, 'contribute', 'walk:' + key, title, 3, JSON.stringify({ topic: 'Recorded a study walkthrough' }), now()).run();
    return { ok: true, id, url: `${pubBase}/files/${videoKey}`, awarded: cr.meta?.changes ? 3 : 0, total: await creditTotal(env, u.id) };
  }
  if (p === '/walkthroughs' && M === 'GET') {
    const key = clip(url.searchParams.get('key'), 200); if (!key) fail(400, 'Missing study');
    const rows = (await env.DB.prepare(`SELECT id, member_id AS memberId, name, verified, video_key AS videoKey, mime, secs, title, created_at AS at, user_id
      FROM walkthroughs WHERE study_key = ?1 AND hidden = 0 ORDER BY verified DESC, created_at DESC LIMIT 100`).bind(key).all()).results;
    return { walkthroughs: rows.map(r => ({ id: r.id, memberId: r.memberId, name: r.name || 'Member', verified: !!r.verified, url: `${pubBase}/files/${r.videoKey}`, mime: r.mime, secs: r.secs, title: r.title, at: r.at, mine: u ? r.user_id === u.id : false })) };
  }
  if (p === '/walkthrough/delete' && M === 'POST') {
    need(u); const b = await body(2000); const id = clip(b.id, 64); if (!id) fail(400, 'Missing id');
    const row = await env.DB.prepare('SELECT user_id, video_key FROM walkthroughs WHERE id = ?1').bind(id).first();
    if (!row) fail(404, 'Not found');
    if (row.user_id !== u.id && !can(u, 'moderate')) fail(403, 'You can only remove your own walkthrough');
    await env.DB.prepare('UPDATE walkthroughs SET hidden = 1 WHERE id = ?1').bind(id).run();
    return { ok: true };
  }

  // Profile cover: an image or a short video (uploaded first through /mupload) shown behind the profile header, with
  // how it fits (fill = crop to cover, fit = whole picture over a blurred fill), the focus point and a darkening layer.
  const coverCol = async () => { if (globalThis.__coverCol) return; try { await env.DB.prepare('ALTER TABLE profile_ext ADD COLUMN cover TEXT').run(); } catch { /* exists */ } globalThis.__coverCol = 1; };
  if (p === '/me/cover' && M === 'PUT') {
    need(u); allowed(u, 'profile'); await coverCol(); const b = await body(4000);
    let cover = null;
    if (b.cover) {
      const c = b.cover, src = String(c.src || ''), mine = `${pubBase}/files/pub/mposts/up/${u.id}/`;
      if (!src.startsWith(mine) || src.length > 400) fail(400, 'Upload the cover through Evidara first');
      const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d; };
      cover = { src, kind: c.kind === 'video' ? 'video' : 'image', fit: c.fit === 'contain' ? 'contain' : 'cover', x: num(c.x, 0, 100, 50), y: num(c.y, 0, 100, 50), dim: num(c.dim, 0, 85, 45), at: now() };
    }
    await env.DB.prepare('INSERT INTO profile_ext (user_id, cover, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET cover = ?2, updated_at = ?3').bind(u.id, cover ? JSON.stringify(cover) : null, now()).run();
    return { cover };
  }
  if (p === '/me/ext' && M === 'GET') { need(u); return { ext: await env.DB.prepare('SELECT * FROM profile_ext WHERE user_id = ?1').bind(u.id).first() || {} }; }
  if (p === '/me/ext' && M === 'PUT') {
    need(u); allowed(u, 'profile'); const b = await body(2.5e6);
    for (const t of [b.headline, JSON.stringify(b.highlights || [])]) if (screenText(t)) fail(400, 'Remove patient-identifying details');
    const cur = await env.DB.prepare('SELECT * FROM profile_ext WHERE user_id = ?1').bind(u.id).first();
    let avatar = cur?.avatar || null;
    if (b.avatar?.dataUrl) avatar = `${pubBase}/files/${await putDataUrl(env, `pub/avatars/${u.id}-${uid().slice(0, 6)}`, rasterOnly(b.avatar.dataUrl), 1.2e6)}`;
    else if (b.avatar?.drive && DRIVE_ID.test(b.avatar.drive)) avatar = `drive:${b.avatar.drive}`;
    else if (b.avatar === null) avatar = null;
    const website = b.website ? clip(String(b.website).trim(), 300) : '';
    if (website && !/^https?:\/\//.test(website)) fail(400, 'Website must start with https://');
    const niche = JSON.stringify((b.niche || []).slice(0, 12).map(x => clip(x, 40)));
    const highlights = JSON.stringify((b.highlights || []).slice(0, 10).map(x => ({ title: clip(x.title, 24), text: clip(x.text, 800) })).filter(x => x.title));
    const next = { avatar, headline: clip(b.headline, 160), website, niche, highlights };
    await logHistory(u.id, cur, next);
    await env.DB.prepare(`INSERT INTO profile_ext (user_id, avatar, headline, website, niche, highlights, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7)
      ON CONFLICT(user_id) DO UPDATE SET avatar=?2, headline=?3, website=?4, niche=?5, highlights=?6, updated_at=?7`).bind(u.id, avatar, next.headline, website, niche, highlights, now()).run();
    return { ext: { ...next, niche: JSON.parse(niche), highlights: JSON.parse(highlights) } };
  }
  if (seg[0] === 'u' && seg[1] && M === 'GET') {
    const t = await targetUser(seg[1]); if (!t || (!t.verified && !t.admin)) fail(404, 'Member not found');
    const prof = await env.DB.prepare('SELECT * FROM profiles WHERE user_id = ?1').bind(t.id).first() || {};
    const ext = await env.DB.prepare('SELECT * FROM profile_ext WHERE user_id = ?1').bind(t.id).first() || {};
    const mid = prof.member_id || 'admin';
    const n = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).first())?.n || 0;
    const kinds = Object.fromEntries((await env.DB.prepare('SELECT kind, COUNT(*) n FROM mposts WHERE user_id = ?1 AND deleted = 0 GROUP BY kind').bind(t.id).all()).results.map(r => [r.kind, r.n]));
    const pubs = (await env.DB.prepare(`SELECT id, title, article_id, published_at FROM posts WHERE user_id = ?1 AND status = 'published' ORDER BY published_at DESC LIMIT 50`).bind(t.id).all()).results;
    const posts = (await env.DB.prepare(`SELECT ${POST_COLS} ${POST_JOIN} WHERE m.user_id = ?1 AND m.deleted = 0 ${u && (u.id === t.id || u.admin) ? '' : 'AND m.created_at <= ?2'} ORDER BY m.created_at DESC LIMIT 60`).bind(t.id, ...(u && (u.id === t.id || u.admin) ? [] : [now()])).all()).results;
    const ev = await evSet([...posts.map(r => 'mp:' + r.id), ...pubs.map(r => 'post:' + r.id)]);
    return {
      profile: { id: mid, name: prof.name || t.name, role: t.admin && !prof.role_title ? 'Evidara admin' : prof.role_title, institution: prof.institution, domain: prof.domain, orcid: prof.orcid, bio: prof.bio,
        verified: !!prof.verified, admin: !!t.admin, avatar: ext.avatar || null, cover: (() => { try { return ext.cover ? JSON.parse(ext.cover) : null; } catch { return null; } })(), headline: ext.headline || '', website: ext.website || '', niche: JSON.parse(ext.niche || '[]'), highlights: JSON.parse(ext.highlights || '[]') },
      stats: { posts: Object.values(kinds).reduce((a, b) => a + b, 0), kinds, publications: pubs.length, followers: await n('SELECT COUNT(*) n FROM follows WHERE target = ?1', 'm:' + mid),
        following: await n('SELECT COUNT(*) n FROM follows WHERE user_id = ?1', t.id), evStars: ev.size, credits: await n('SELECT COALESCE(SUM(points),0) n FROM credits WHERE user_id = ?1', t.id) },
      viewer: { me: !!u && u.id === t.id, following: u ? !!(await env.DB.prepare('SELECT 1 FROM follows WHERE user_id = ?1 AND target = ?2').bind(u.id, 'm:' + mid).first()) : false },
      publications: pubs.map(r => ({ id: r.id, title: r.title, articleId: r.article_id, at: r.published_at, ev: ev.has('post:' + r.id) })),
      cv: await (async () => { const c = await cvOf(t.id); if (!c) return null; if (!(await canSeeLoc(u, t.id, c.location))) c.location = null; else if (c.location && !(u && (u.id === t.id || u.admin))) c.location = { city: c.location.city, country: c.location.country }; return c; })(),
      posts: posts.map(r => postOut(r, ev)),
    };
  }
  if (p === '/mposts/feed' && M === 'GET') {
    const lim = Math.min(60, Number(url.searchParams.get('limit') || 30)); const before = url.searchParams.get('before') || '9999';
    // An unknown kind returns nothing (it used to drop the filter and return every post, e.g. reels under Podcasts).
    const kindRaw = url.searchParams.get('kind') || '';
    if (kindRaw && !['image', 'reel', 'thought', 'review', 'podcast'].includes(kindRaw)) return { posts: [] };
    const kindQ = kindRaw;
    const rows = (await env.DB.prepare(`SELECT ${POST_COLS} ${POST_JOIN} WHERE m.deleted = 0 AND m.created_at < ?2 AND m.created_at <= ?3${kindQ ? ' AND m.kind = ?4' : ''} ORDER BY m.created_at DESC LIMIT ?1`).bind(...(kindQ ? [lim, before, now(), kindQ] : [lim, before, now()])).all()).results;
    const ev = await evSet(rows.map(r => 'mp:' + r.id));
    return { posts: rows.map(r => postOut(r, ev)) };
  }
  if (seg[0] === 'mposts' && seg[1] && seg[1] !== 'feed' && M === 'GET') {
    const r = await env.DB.prepare(`SELECT ${POST_COLS} ${POST_JOIN} WHERE m.id = ?1 AND m.deleted = 0`).bind(seg[1]).first(); if (!r || (r.created_at > now() && !(u && (u.id === r.user_id || u.admin)))) fail(404, 'Post not found');
    return { post: postOut(r, await evSet(['mp:' + r.id])) };
  }
  if (p === '/mposts' && M === 'POST') {
    need(u, 'verified'); allowed(u, 'post'); await rate(env, 'mpost:' + u.id, 40);
    const b = await body(env.FILES ? 95e6 : 30e6);
    const kind = ['image', 'reel', 'thought', 'review', 'podcast'].includes(b.kind) ? b.kind : 'thought';
    const caption = clip(b.caption, 2200).trim();
    if (screenText(caption) || screenText(b.paperTitle)) fail(400, 'Possible patient identifiers found. Remove them before posting.');
    if (!b.noPatients) fail(400, 'Confirm that no patient can be identified in this post');
    const id = uid();
    const media = await normMedia(b.media, `pub/mposts/${id}`);
    if (kind === 'image' && !media.length) fail(400, 'Add at least one photo or document');
    if (kind === 'reel' && !media.some(m => m.type === 'youtube' || m.type === 'video' || (m.type === 'drive' && /^video\//.test(m.mime)))) fail(400, 'Add a video (upload one from your device or paste a YouTube link)');
    if (kind === 'thought' && !caption) fail(400, 'Write your thought');
    if (kind === 'review' && (!b.paperKey || !caption)) fail(400, 'Pick a study and write your review');
    if (kind === 'podcast' && !media.some(m => m.type === 'audio' || (m.type === 'drive' && /^audio\//.test(m.mime)))) fail(400, 'A podcast needs an audio file');
    const rating = kind === 'review' ? Math.max(1, Math.min(5, Number(b.rating) || 0)) || null : null;
    const music = normMusic(b.music);
    const tags = JSON.stringify((b.tags || []).slice(0, 10).map(t => clip(String(t).replace(/^#/, ''), 40)).filter(Boolean));
    const extra = buildPostExtra(b);
    let at = now();
    if (b.publishAt) { const t = new Date(b.publishAt); if (isNaN(t) || t.getTime() > Date.now() + 60 * 864e5) fail(400, 'Schedule within the next 60 days'); if (t.getTime() > Date.now()) at = t.toISOString(); }
    await ensureMpostExtra(env);
    await env.DB.prepare('INSERT INTO mposts (id, user_id, kind, caption, media, paper_key, paper_title, rating, music, tags, created_at, extra) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)')
      .bind(id, u.id, kind, caption, JSON.stringify(media), clip(b.paperKey, 200) || null, clip(b.paperTitle, 400) || null, rating, music ? JSON.stringify(music) : null, tags, at, extra).run();
    return { id, scheduled: at > now(), at };
  }
  // A member edits their own post's text (caption + tags). Media/kind are not changed here; moderators may fix text too.
  if (seg[0] === 'mposts' && seg[1] && (M === 'PATCH' || M === 'PUT')) {
    need(u); await rate(env, 'mpedit:' + u.id, 120); const r = await env.DB.prepare('SELECT user_id FROM mposts WHERE id = ?1 AND deleted = 0').bind(seg[1]).first(); if (!r) fail(404, 'Not found');
    if (r.user_id !== u.id && !can(u, 'moderate')) fail(403, 'Not yours');
    const b = await body(200000);
    const caption = clip(b.caption, 2200).trim();
    if (screenText(caption)) fail(400, 'Possible patient identifiers found. Remove them before saving.');
    const tags = JSON.stringify((b.tags || []).slice(0, 10).map(t => clip(String(t).replace(/^#/, ''), 40)).filter(Boolean));
    // The framing (title/summary/angle/references/take/idea) is updated only when any of those fields is sent,
    // so a plain caption-only edit from an older client never wipes it.
    const hasFraming = ['title', 'summary', 'angle', 'take', 'idea', 'papers'].some(k => b[k] !== undefined);
    const extra = hasFraming ? buildPostExtra(b) : undefined;
    if (hasFraming) { await ensureMpostExtra(env); await env.DB.prepare('UPDATE mposts SET caption = ?1, tags = ?2, extra = ?3 WHERE id = ?4').bind(caption, tags, extra, seg[1]).run(); }
    else await env.DB.prepare('UPDATE mposts SET caption = ?1, tags = ?2 WHERE id = ?3').bind(caption, tags, seg[1]).run();
    return { ok: true, id: seg[1], caption, tags: JSON.parse(tags), ...(hasFraming ? { post: { caption, tags: JSON.parse(tags), extra: extra ? JSON.parse(extra) : null } } : {}) };
  }
  if (seg[0] === 'mposts' && seg[1] && M === 'DELETE') {
    need(u); const r = await env.DB.prepare('SELECT user_id FROM mposts WHERE id = ?1').bind(seg[1]).first(); if (!r) fail(404, 'Not found');
    if (r.user_id !== u.id && !can(u, 'moderate')) fail(403, 'Not yours');
    await env.DB.prepare('UPDATE mposts SET deleted = 1 WHERE id = ?1').bind(seg[1]).run();
    if (r.user_id !== u.id) { const reason = clip(url.searchParams.get('reason'), 500) || 'It did not follow the Evidara community rules.'; await notifyUser(r.user_id, 'content', `An admin removed one of your posts. Reason: ${reason}`); }
    return { ok: true };
  }
  if (p === '/ev' && M === 'GET') { const ts = (url.searchParams.get('targets') || '').split(',').filter(Boolean).slice(0, 80); return { ev: [...await evSet(ts)] }; }

  // private message attachments: only the two people in the conversation can open them
  if (seg[0] === 'mfile' && seg[1] && M === 'GET') {
    need(u);
    const a = await env.DB.prepare('SELECT a.src, a.name, m.pair FROM msg_attach a JOIN messages m ON m.id = a.message_id WHERE a.id = ?1').bind(seg[1]).first();
    if (!a || (!a.pair.split(':').includes(u.id) && !can(u, 'reports'))) fail(404, 'Not found');
    const f = await getFile(env, a.src); if (!f) fail(404, 'Not found');
    return new Response(f.body, { headers: { 'Content-Type': f.mime || 'application/octet-stream', 'Content-Disposition': `inline; filename="${String(a.name || 'file').replace(/[^\w.\- ]/g, '_')}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  }

  // Evidara AI: answers a question from the articles the member selected, with [n] citations.
  // Engines, in order: Claude (owner's Anthropic key; Sonnet 5.5 standard, Opus 5.5 deep) while the account can
  // answer; then, if the reader picked it, Gemma 4 (Google, open-weight Apache-2.0 on Cloudflare Workers AI) —
  // free with no per-user cap, but drawing from the SAME shared daily budget as gpt-oss so it adds no extra usage
  // and can never cost more than before; then the default free engine: gpt-oss on Workers AI (free allowance, no key).
  // Credits are conserved: cached system prompt, answer cache (repeat question = free), daily caps.
  if (p === '/ai/ask' && M === 'POST') {
    need(u); allowed(u, 'post');
    if (!env.ANTHROPIC_API_KEY && !env.AI && !env.GROQ_API_KEY && !env.CEREBRAS_API_KEY && !env.OPENROUTER_API_KEY) fail(503, 'Evidara AI is not switched on yet.');
    const b = await body(200000);
    const question = clip(b.question, 800).trim();
    if (question.length < 8) fail(400, 'Ask a full question');
    if (screenText(question)) fail(400, 'Remove patient-identifying details from your question');
    const level = ['easy', 'intermediate', 'advanced'].includes(b.level) ? b.level : 'intermediate';
    // Modes: 'answer' (question over the selected articles), 'study' (the article speaks for its authors, multi-turn,
    // may include full text), 'review' (systematic-review style discussion over several articles, multi-turn).
    const mode = ['study', 'review'].includes(b.mode) ? b.mode : 'answer';
    const rawSrcs = (Array.isArray(b.sources) ? b.sources : []).slice(0, 12);
    // Study mode over a single paper (the Validator and the study chat) sends the WHOLE article so the AI reads it all;
    // 120k chars (~30k tokens) comfortably holds a full paper within the open-weight models' context. Other modes keep a
    // small per-source budget because they span many articles.
    const perSource = mode === 'study' && rawSrcs.length === 1 ? 120000 : 1800;
    const srcs = rawSrcs.map((x, i) => ({
      n: i + 1, title: clip(x.title, 300), journal: clip(x.journal, 120), year: clip(x.year, 8), doi: clip(x.doi, 120),
      text: clip(String(x.text || '').replace(/[ \t]+/g, ' '), perSource) }));
    // Earlier turns of this conversation (alternating user/assistant, newest last), trimmed.
    const history = (Array.isArray(b.history) ? b.history : []).slice(-8).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: clip(String(m.content || ''), 2500) })).filter(m => m.content.trim());
    while (history.length && history[0].role !== 'user') history.shift();
    if (!srcs.length) fail(400, 'Select at least one article to ask about');
    const deep = b.depth === 'deep';
    const claudeModel = deep ? (env.CLAUDE_DEEP_MODEL || 'claude-opus-5-5') : (env.CLAUDE_MODEL || 'claude-sonnet-5-5');
    const key = await sha256([deep ? 'deep' : 'std', level, mode, question.toLowerCase(), JSON.stringify(history), ...srcs.map(x => x.doi || x.title)].join('|'));
    const hit = await env.DB.prepare('SELECT answer, model, at FROM ai_cache WHERE key = ?1').bind(key).first();
    if (hit) { const sp = splitFollowups(hit.answer); return { answer: sp.answer, followups: sp.followups, model: AI_PUBLIC, cached: true, at: hit.at, sources: srcs.length, depth: deep ? 'deep' : 'standard', level, mode }; }
    const day = now().slice(0, 10);
    // Gemma 4 engine: free with NO per-user cap, but it draws from the SAME shared daily budget (claude:global) as the
    // other free engine — so turning Gemma on adds no extra daily Workers AI usage, and the owner's account cannot be
    // billed any more than before. When that shared budget is spent for the day, every engine stops until it resets
    // (on Cloudflare's free plan a used-up allowance just errors; it is never billed as overage).
    const gemmaReq = b.engine === 'gemma' && !!env.AI;
    if (gemmaReq) {
      if (await bump(env.DB, day, 'claude:global', Number(env.AI_GLOBAL || 400)) === null) fail(429, "Evidara AI has used today's budget. It refreshes at 05:30 IST.");
    } else {
      if (!u.admin && deep && await bump(env.DB, day, 'claude:deep:' + u.id, Number(env.AI_DEEP_PER_USER || 3)) === null) fail(429, `You have used today's ${env.AI_DEEP_PER_USER || 3} deep analyses. Standard answers are still available; deep ones refresh at 05:30 IST.`);
      if (!u.admin && !deep && await bump(env.DB, day, 'claude:u:' + u.id, Number(env.AI_PER_USER || 15)) === null) fail(429, `You have used today's ${env.AI_PER_USER || 15} Evidara AI questions. They refresh at 05:30 IST.`);
      if (await bump(env.DB, day, 'claude:global', Number(env.AI_GLOBAL || 400)) === null) fail(429, "Evidara AI has used today's budget. It refreshes at 05:30 IST.");
    }
    const words = mode === 'study' ? (deep ? 500 : 300) : mode === 'review' ? (deep ? 800 : 500) : (deep ? 800 : 450);
    const levelText = { easy: 'Write for a student or a coach: plain words, explain any technical term in brackets.',
      intermediate: 'Write for a practising clinician: clear and practical.',
      advanced: 'Write for a researcher: precise, with designs, sample sizes, effect estimates and statistical detail where the sources give them.' }[level];
    const next = ' End with a line "Next questions:" followed by exactly three short follow-up questions a reader could ask next, one per line starting with "- ".';
    const studySystem = 'You are the research article below, speaking on behalf of its authors in the first person plural ("we recruited", "we found"). ' +
      'Answer ONLY from the article text provided (title, abstract and any full-text sections). Quote numbers exactly as written and name the section or table they come from when you can. ' +
      'If the article does not report something, say "Our paper does not report that." and say what the reader could look for instead. Never invent results, numbers or references. ' +
      'Be candid about the study\'s limitations when asked. This is a discussion for professionals, not advice for an individual patient or athlete. ' +
      `Keep answers focused, up to ${words} words, in plain paragraphs or short bullets. ` + levelText + next;
    const reviewSystem = 'You are Evidara AI, leading a systematic-review style discussion of the numbered studies below with a healthcare or sports-science professional. ' +
      'Use ONLY these studies. Cite every claim with its source number in square brackets, like [2] or [1, 3]. ' +
      'Depending on what the user asks, you synthesise findings, compare designs and populations, critique methods, list limitations and risk of bias, identify evidence gaps, and propose testable research ideas (state population, intervention or exposure, comparison, outcome and design). ' +
      'Separate what the studies show from your own suggestions, and label suggestions as ideas. Never invent studies, numbers or citations. ' +
      `Use short headings where useful, up to ${words} words. ` + levelText + next;
    const system0 = mode === 'study' ? studySystem : mode === 'review' ? reviewSystem : 'You are Evidara AI, a research assistant for healthcare and sports-science professionals. ' +
      'Answer ONLY from the numbered sources the user provides (titles and abstracts of open-access articles). ' +
      'Cite every claim with its source number in square brackets, like [2] or [1, 3]. ' +
      'If the sources do not answer the question, say so plainly and say what kind of study would. Never invent studies, numbers or citations. ' +
      'This is evidence for professionals, not advice for an individual patient or athlete. ' +
      `Give a detailed, well-organised answer of up to ${words} words using these short headings: Summary; What the studies did; What they found; Strength of the evidence; Gaps and cautions; Practical takeaways. ` +
      (deep ? 'This is a deep analysis: compare the studies against each other, point out where they agree or conflict, and grade the overall certainty of the evidence. ' : '') + levelText + next;
    // Quality filter: the same brief for every engine below (Claude, Gemma, gpt-oss, Groq, OpenRouter).
    // A caller that sets its own output format (JSON, fixed headings) is left alone: no brief, no repair, no score.
    const qfOwn = b.qf === false || /\b(json|headings?:|use these|format exactly|format:|one per line|return (only|strict))/i.test(question);
    const qfc = await qfConfig(env); const qfi = QF.classify(question, qfc);
    const system = system0 + (qfc.on && !qfOwn ? QF.brief(qfi, qfc, mode) : '');
    const docs = srcs.map(x => `[${x.n}] ${x.title} (${[x.journal, x.year].filter(Boolean).join(', ')}${x.doi ? ', doi:' + x.doi : ''})\n${x.text || '(no abstract available)'}`).join('\n\n');
    const sourcesBlock = (mode === 'study' ? 'The article:\n\n' : 'Sources:\n\n') + docs;
    const convo = [...history, { role: 'user', content: question }];
    let answer = '', model = '', engine = '', usage = {};
    // 1) Claude, unless it failed in the last 10 minutes (no credit, bad key, outage)
    // Engine: the free open-weight model (gpt-oss on Workers AI) unless a caller explicitly asks for Claude.
    if (b.engine === 'claude' && env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now())) {
      try {
        const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
        const fallback = !/haiku/.test(claudeModel);
        const response = await client.beta.messages.create({
          model: claudeModel, max_tokens: deep ? 6000 : 4000,
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
          output_config: { effort: deep ? 'medium' : 'low' },
          system: [{ type: 'text', text: system }, { type: 'text', text: sourcesBlock, cache_control: { type: 'ephemeral' } }],
          messages: convo,
        });
        if (response.stop_reason !== 'refusal') {
          answer = response.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
          model = response.model || claudeModel; engine = 'claude'; usage = response.usage || {};
        }
      } catch (e) {
        if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) globalThis.__claudeDownUntil = Date.now() + 10 * 60e3;
        globalThis.__claudeLastError = e instanceof Anthropic.APIError ? `${e.status}: ${e.message}` : String(e?.message || e);
      }
    }
    // 1b) Gemma 4 (Google, open-weight Apache-2.0) on Cloudflare Workers AI — free, when the reader picked it (the
    //     shared daily budget was already charged above). On empty output or any error it falls through to gpt-oss below.
    if (!answer && gemmaReq) {
      try {
        // Gemma 4 is a reasoning model: it spends completion tokens on private reasoning_content before the answer,
        // so give a larger budget than gpt-oss or the answer can truncate to empty (which then falls through below).
        const out = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
          messages: [{ role: 'system', content: system + '\n\n' + sourcesBlock }, ...convo], max_tokens: deep ? 2600 : 1800, temperature: 0.2 });
        const text = cfText(out).replace(/<think>[\s\S]*?<\/think>\s*/g, '').trim();
        if (text) {
          answer = text; model = 'Google Gemma 4 26B (open-weight Apache-2.0, via Cloudflare Workers AI, free)'; engine = 'gemma-workers-ai';
          usage = { input_tokens: out?.usage?.prompt_tokens || 0, output_tokens: out?.usage?.completion_tokens || 0 };
        }
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); }
    }
    // 2) Free engine: open-weight gpt-oss on Cloudflare Workers AI
    if (!answer && (env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) {
      try {
        const out = await runLlama(env, {
          messages: [{ role: 'system', content: system + '\n\n' + sourcesBlock }, ...convo], max_tokens: deep ? 1800 : 1200, temperature: 0.2 });
        answer = String(out?.response || '').trim(); model = out?._label || 'Workers AI (open-weight, free)'; engine = 'workers-ai';
        usage = { input_tokens: out?.usage?.prompt_tokens || 0, output_tokens: out?.usage?.completion_tokens || 0 };
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); }
    }
    if (!answer) fail(503, u.admin ? `No AI engine answered. Claude: ${globalThis.__claudeLastError || 'not tried'}. Free engine: ${globalThis.__freeLastError || 'not tried'}.` : 'Evidara AI is unavailable right now. Please try again in a few minutes.');
    // Score the answer; below the admin's threshold, one repair pass on the free engine names exactly what was missed.
    // The repair draws from the same shared daily budget, and is skipped when that is spent. The better draft is kept.
    const qctx = { question, intent: qfi, mode, nSources: srcs.length, words, citations: mode !== 'study' };
    let qs = QF.score(answer, qctx); const qs0 = qs.score; let retried = false;
    if (!qfOwn && qfc.on && qfc.retry && qs.score < qfc.threshold && (env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY) && await bump(env.DB, day, 'claude:global', Number(env.AI_GLOBAL || 400)) !== null) {
      try {
        const out = await runLlama(env, { messages: [{ role: 'system', content: system + '\n\n' + sourcesBlock }, ...convo, { role: 'assistant', content: answer }, { role: 'user', content: QF.repairPrompt(qs) }], max_tokens: deep ? 1800 : 1200, temperature: 0.2 });
        const fixed = String(out?.response || '').trim(); retried = true;
        if (fixed) { const s2 = QF.score(fixed, qctx); if (s2.score > qs.score) { answer = fixed; qs = s2; if (engine !== 'workers-ai') engine += '+repair'; usage.output_tokens = (usage.output_tokens || 0) + (out?.usage?.completion_tokens || 0); } }
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); }
    }
    if (!qfOwn) qfLater(ctx, qfLog(env, { route: 'ask', mode, intent: qfi, engine: engine + (model ? ' · ' + String(model).split(' (')[0] : ''), score: qs.score, score0: qs0, retried, failed: qs.failed, words: qs.words, user: u.id, question }));
    await env.DB.prepare('INSERT OR REPLACE INTO ai_cache (key, user_id, question, answer, model, tokens_in, tokens_out, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(key, u.id, question, answer, model, (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0), usage.output_tokens || 0, now()).run();
    const sp = splitFollowups(answer);
    return { answer: sp.answer, followups: sp.followups, mode, model: AI_PUBLIC, engine, depth: deep ? 'deep' : 'standard', level, cached: false, sources: srcs.length,
      ...(u.admin && !qfOwn ? { quality: { score: qs.score, before: qs0, retried, intent: qfi, failed: qs.failed } } : {}),
      note: engine === 'workers-ai' && env.ANTHROPIC_API_KEY ? 'Answered by the free engine because Claude was unavailable.' : undefined };
  }
  // ---- Figure / table explainer (AI mode in the figure viewer, js/figai.js). Reads the figure image itself when a
  // vision engine is available (Claude when a key is set, else Mistral Small 3.1 on Workers AI, free); otherwise explains from the caption, the table's own cells and the paragraphs that cite it,
  // and says so (basis: 'text'). Images are fetched only from the PMC open-access bucket. Answers are cached.
  if (p === '/ai/figure' && M === 'POST') {
    need(u); allowed(u, 'post');
    if (!env.ANTHROPIC_API_KEY && !env.AI && !env.GROQ_API_KEY && !env.CEREBRAS_API_KEY && !env.OPENROUTER_API_KEY) fail(503, 'Evidara AI is not switched on yet.');
    const b = await body(200000);
    const task = b.task === 'synthesis' ? 'synthesis' : 'item';
    const label = clip(b.label, 80).trim() || 'Figure', kind = b.kind === 'table' ? 'table' : 'figure';
    const paper = { title: clip(b.title, 300), journal: clip(b.journal, 120), year: clip(b.year, 8), doi: clip(b.doi, 120) };
    const ctxText = clip(String(b.context || '').replace(/[ \t]+/g, ' '), 60000);
    const caption = clip(b.caption, 4000), tableText = clip(b.table, 20000);
    const imgs = (Array.isArray(b.images) ? b.images : [b.image]).map(x => String(x || '')).filter(x => /^https:\/\/pmc-oa-opendata\.s3\.amazonaws\.com\/PMC\d+\.\d+\/[\w.\-]+\.(jpe?g|png|gif|webp)$/i.test(x)).slice(0, 9);   // PMC open-access bucket only
    const HEAD = task === 'synthesis'
      ? ['The story the figures tell together', 'How they connect', 'The central idea', 'The authors\' mindset', 'What makes this paper distinctive', 'What stays uncertain']
      : ['In one sentence', 'What it shows', 'What it means', 'The idea behind it', 'The mindset (why it is shown this way)', 'What makes it distinctive', 'How to read it carefully'];
    const sysFor = hasImg => 'You are Evidara AI, helping a healthcare or sports-science professional understand a research paper\'s ' + (task === 'synthesis' ? 'figures and tables as a whole' : kind) + '. ' +
      'Use ONLY what you are given: ' + (hasImg ? 'the image itself, ' : '') + 'the caption, ' + (kind === 'table' ? 'the table cells, ' : '') + 'the paragraphs of the paper that cite it and the abstract' + (task === 'synthesis' ? ', and the earlier readings of each figure and the reader\'s own notes' : '') + '. ' +
      'Quote numbers exactly as written. If something cannot be read or is not reported, say so plainly. Never invent values, groups, outcomes or references. ' +
      'Separate what the paper shows from your interpretation, and keep interpretation modest. This is for professionals, not advice for an individual patient or athlete. ' +
      `Write in the third person about the study. Use exactly these headings, each on its own line starting with "## ": ${HEAD.join('; ')}. Up to ${task === 'synthesis' ? 550 : 380} words.`;
    const parts = [`Paper: ${paper.title} (${[paper.journal, paper.year].filter(Boolean).join(', ')}${paper.doi ? ', doi:' + paper.doi : ''})`,
      task === 'item' ? `${kind === 'table' ? 'Table' : 'Figure'}: ${label}\nCaption: ${caption || '(none)'}` : '',
      tableText ? 'Table cells (rows separated by new lines, cells by |):\n' + tableText : '', ctxText ? 'From the paper:\n' + ctxText : ''].filter(Boolean).join('\n\n');
    const ask = task === 'synthesis' ? 'Build an overall understanding of this paper from its figures and tables.' : `Explain ${label}.`;
    const key = await sha256(['fig2', task, imgs.length ? 'img' : 'txt', label, caption.slice(0, 300), paper.doi || paper.title, ctxText.length, tableText.length, task === 'synthesis' ? ctxText : ''].join('|'));
    const hit = await env.DB.prepare('SELECT answer, model, at FROM ai_cache WHERE key = ?1').bind(key).first();
    if (hit) { let basis = 'text'; try { basis = JSON.parse(hit.model).basis || 'text'; } catch {} return { text: hit.answer, basis, model: AI_PUBLIC, cached: true, at: hit.at }; }
    const day = now().slice(0, 10);
    if (await bump(env.DB, day, 'claude:global', Number(env.AI_GLOBAL || 400)) === null) fail(429, "Evidara AI has used today's budget. It refreshes at 05:30 IST.");
    if (!u.admin && await bump(env.DB, day, 'fig:u:' + u.id, Number(env.FIG_PER_USER || 40)) === null) fail(429, `You have used today's ${env.FIG_PER_USER || 40} figure explanations. They refresh at 05:30 IST.`);
    let bytes = null, mime = '';
    for (const img of imgs) {
      if (bytes) break;
      try {
        const r = await fetch(img, { cf: { cacheTtl: 86400 } });
        const len = +(r.headers.get('content-length') || 0);
        if (r.ok && (!len || len < 4.5e6)) { const buf = new Uint8Array(await r.arrayBuffer()); if (buf.length < 4.5e6) { bytes = buf; mime = (r.headers.get('content-type') || '').split(';')[0] || (/\.png$/i.test(img) ? 'image/png' : 'image/jpeg'); } }
      } catch { bytes = null; }
    }
    const b64 = bytes ? (() => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); })() : '';
    let text = '', basis = 'text', engine = '';
    // 1) Claude reads the image (vision) when a key is set and it has not failed recently.
    if (env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now())) {
      try {
        const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
        const content = [...(b64 && /^image\/(png|jpeg|gif|webp)$/.test(mime) ? [{ type: 'image', source: { type: 'base64', media_type: mime, data: b64 } }] : []), { type: 'text', text: parts + '\n\n' + ask }];
        const r = await client.messages.create({ model: env.CLAUDE_MODEL || 'claude-sonnet-5-5', max_tokens: 2000, system: sysFor(content.length > 1), messages: [{ role: 'user', content }] });
        if (r.stop_reason !== 'refusal') { text = r.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim(); basis = content.length > 1 ? 'image' : 'text'; engine = 'claude'; }
      } catch (e) {
        if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) globalThis.__claudeDownUntil = Date.now() + 10 * 60e3;
        globalThis.__claudeLastError = String(e?.message || e);
      }
    }
    // 2) Mistral Small 3.1 (Apache-2.0, open-weight) reads the image on Workers AI: the same free model /ai/figref uses.
    if (!text && b64 && env.AI) {
      try {
        const out = await env.AI.run('@cf/mistralai/mistral-small-3.1-24b-instruct', { messages: [{ role: 'system', content: sysFor(true) }, { role: 'user', content: [{ type: 'text', text: parts + '\n\n' + ask }, { type: 'image_url', image_url: { url: `data:${mime || 'image/jpeg'};base64,${b64}` } }] }], max_tokens: 1400, temperature: 0.2 });
        text = cfText(out).trim(); if (text) { basis = 'image'; engine = 'mistral-vision'; }
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); }
    }
    // 3) The free text engine: caption, table cells and citing paragraphs only.
    if (!text) {
      try {
        const out = await runLlama(env, { messages: [{ role: 'system', content: sysFor(false) + '\n\nThe image itself is NOT available to you: work only from the text, and say once, briefly, that the picture was not read.' }, { role: 'user', content: parts + '\n\n' + ask }], max_tokens: 1400, temperature: 0.2 });
        text = String(out?.response || '').trim(); basis = kind === 'table' && tableText ? 'table' : 'text'; engine = 'workers-ai';
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); }
    }
    if (!text) fail(503, 'Evidara AI is unavailable right now. Please try again in a few minutes.');
    await env.DB.prepare('INSERT OR REPLACE INTO ai_cache (key, user_id, question, answer, model, tokens_in, tokens_out, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(key, u.id, ask + ' ' + label, text, JSON.stringify({ engine, basis }), 0, 0, now()).run();
    return { text, basis, model: AI_PUBLIC, engine, cached: false };
  }
  // ---- Idea -> research builder. Turns an open question into research-design variations, justifications,
  // gap analysis and a PICOS plan. EVERYTHING here is a clearly-labelled PROPOSAL/idea, never a finding and
  // never training data; it is grounded only in the REAL studies the caller supplies (cited by [n]), and the
  // model is told to invent no statistics or results. Free open-weight Workers AI, shared daily budget, so it
  // never bills the owner. Three actions: /builder/variations, /builder/section (regenerate one block), /builder/picos.
  if (p.startsWith('/builder/') && M === 'POST') {
    need(u); allowed(u, 'post');
    if (!(env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) fail(503, 'Evidara AI is not switched on yet.');
    const b = await body(200000);
    const seed = clip(String(b.seed || '').trim(), 1200);
    if (seed.length < 8) fail(400, 'Give the idea or question to build from');
    if (screenText(seed)) fail(400, 'Remove patient-identifying details');
    const studies = (Array.isArray(b.studies) ? b.studies : []).slice(0, 24).map((x, i) => ({
      n: i + 1, title: clip(String(x.title || ''), 300), finding: clip(String(x.finding || ''), 600),
      authors: clip(String(x.authors || ''), 120), year: clip(String(x.year || ''), 8),
      role: ['support', 'gap'].includes(x.role) ? x.role : 'neutral' }));
    if (studies.some(s => screenText(s.title) || screenText(s.finding))) fail(400, 'Remove patient-identifying details from the studies');
    const evidence = studies.length
      ? studies.map(s => `[${s.n}] ${s.title} (${s.authors}, ${s.year}). Finding: ${s.finding}${s.role !== 'neutral' ? ` (tagged by the researcher: ${s.role === 'support' ? 'SUPPORTS the premise' : 'shows a GAP/limitation'})` : ''}`).join('\n')
      : '(no studies attached — reason from the seed alone and say where evidence is needed)';
    // Scope: up to 2 specialties (combine = intersection), plus a country of implementation with REAL,
    // live facts the client pulled from World Bank + REST Countries (used only as context, never invented).
    const specialties = (Array.isArray(b.specialties) ? b.specialties : []).slice(0, 2).map(s => clip(String(s || '').trim(), 80)).filter(Boolean);
    const country = b.country && typeof b.country === 'object' ? { name: clip(String(b.country.name || '').trim(), 80), facts: clip(String(b.country.facts || '').trim(), 1400) } : null;
    if (specialties.some(screenText) || (country && screenText(country.name + ' ' + country.facts))) fail(400, 'Remove patient-identifying details');
    let scope = '';
    if (specialties.length === 1) scope += ` Scope every question to the field of ${specialties[0]}.`;
    else if (specialties.length === 2) scope += ` Every question must sit at the genuine intersection of ${specialties[0]} and ${specialties[1]} — truly cross-disciplinary, not one field with the other merely bolted on.`;
    if (country && country.name) scope += ` Frame the feasibility and implementation for ${country.name}.${country.facts ? ` Use ONLY these real, current country facts as context, and never invent any others: ${country.facts}. Weigh how the health workforce, spending, geography and rural access shown there shape whether and how the study could actually be run in ${country.name}.` : ''}`;
    const day = now().slice(0, 10);
    if (!u.admin && await bump(env.DB, day, 'builder:u:' + u.id, Number(env.BUILDER_PER_USER || 40)) === null) fail(429, "You've used today's research-builder generations. They refresh at 05:30 IST.");
    if (await bump(env.DB, day, 'builder:global', Number(env.BUILDER_GLOBAL || 400)) === null) fail(429, "Evidara AI has used today's free budget. It refreshes at 05:30 IST.");
    const GROUND = 'You help a researcher turn an open question into research designs. Ground everything ONLY in the real study findings provided and cite them by their [n] number where relevant. NEVER invent statistics, numbers, effect sizes, sample sizes or results, and NEVER claim anything is already proven. Everything you produce is a PROPOSAL and a clearly-labelled idea — not a finding, not advice. Frame gaps as open questions. Be concrete and specific to this topic, not generic.';

    if (p === '/builder/variations') {
      const n = Math.min(10, Math.max(4, Number(b.count) || 6));
      // The idea builder: from one question, generate suitable research questions, EACH arising from a
      // different angle/lens — a limitation, an evidence gap, a point needing supporting evidence, a
      // different viewpoint, a new method, a new population/context, a mechanism, or a longer-term question.
      const sys = GROUND + ` From the seed question, generate ${n} suitable, specific research questions, EACH arising from a DIFFERENT lens. Use these lenses (one per question, spread across them, in roughly this order): Limitation, Evidence gap, Needs supporting evidence, Different angle, New method, New population or context, Mechanism, Longer-term. Each question must be a real, answerable research question on this topic. Output ONLY blocks in EXACTLY this format, separated by a line of three equals signs (===):\nLENS: <one of the lenses above>\nQUESTION: <the research question>\nWHY: <one line: the specific limitation, gap, support-need or angle this question comes from>\nNo preamble, no numbering, no commentary.` + scope;
      const { response } = await runLlama(env, { max_tokens: 1700, temperature: 0.6, messages: [{ role: 'system', content: sys }, { role: 'user', content: `Seed question:\n${seed}\n\nReal studies (use their limitations/gaps where relevant):\n${evidence}\n\nGenerate the ${n} questions now, strictly in the format.` }] });
      const variations = parseVariations(response);
      if (!variations.length) fail(502, 'The AI did not return usable questions — try again.');
      return { variations, label: 'Evidara idea builder — AI-suggested research questions, not findings' };
    }
    if (p === '/builder/section') {
      const section = ['question', 'why'].includes(b.section) ? b.section : 'question';
      const lens = clip(String(b.lens || b.type || ''), 80);
      const q = clip(String(b.question || ''), 600);
      const ask = section === 'why'
        ? `Write ONE line naming the specific limitation, gap, support-need or angle this question comes from (lens: ${lens || 'any'}).`
        : `Write ONE alternative research question on the same seed, arising from the ${lens || 'same'} lens — a different, specific, answerable question.`;
      const sys = GROUND + ' Output ONLY the requested text — plain prose, no label, no quotes, no preamble.' + scope;
      const { response } = await runLlama(env, { max_tokens: 220, temperature: 0.8, messages: [{ role: 'system', content: sys }, { role: 'user', content: `Seed:\n${seed}\n\nLens: ${lens || '(any)'}\nCurrent question: ${q}\n\nReal studies:\n${evidence}\n\n${ask}` }] });
      let t = String(response || '').replace(/^[\s\-\u2013\u2014*\u2022\u00b7"']+/, '').trim();
      if (!t) fail(502, 'No text generated — try again.');
      return { text: clip(t, 700), section };
    }
    if (p === '/builder/picos') {
      const q = clip(String(b.question || ''), 600);
      const type = clip(String(b.type || ''), 80);
      const sys = GROUND + ' Draft a PICOS study outline for the chosen question. Output ONLY labelled lines, one label per line, EXACTLY these labels:\nPOP: <population / participants>\nINT: <intervention or exposure>\nCOMP: <comparison / control>\nOUT: <primary outcome(s)>\nDESIGN: <study design and brief method>\nTIME: <timeframe / follow-up>\nMEASURES: <key outcome measures or instruments>\nRATIONALE: <1–2 sentences grounding the design in the attached studies and the gap, citing [n]>\nNo preamble, no extra lines.' + scope;
      const { response } = await runLlama(env, { max_tokens: 760, temperature: 0.4, messages: [{ role: 'system', content: sys }, { role: 'user', content: `Seed:\n${seed}\n\nChosen design: ${type || '(you choose)'}\nResearch question: ${q}\n\nReal studies:\n${evidence}\n\nDraft the PICOS outline now, strictly in the labelled format.` }] });
      const picos = parseLabelled(response, { POP: 'population', INT: 'intervention', COMP: 'comparison', OUT: 'outcome', DESIGN: 'design', TIME: 'timeframe', MEASURES: 'measures', RATIONALE: 'rationale' });
      if (!picos.population && !picos.design) fail(502, 'The AI did not return a usable outline — try again.');
      return { picos, label: 'Evidara research proposal — AI-drafted scaffold, not peer-reviewed' };
    }
    // Auto-pull real studies from Europe PMC for the seed, and suggest a support/gap tag for each
    // (labelled AI stance over the real abstract — the owner can change any tag). Nothing is invented.
    if (p === '/builder/studies') {
      const topic = clip(String(b.topic || b.query || '').trim(), 200);
      const kw = (topic || seed).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !BUILDER_STOP.has(w));
      const terms = topic || [...new Set(kw)].slice(0, 8).join(' ');
      if (!terms || terms.length < 3) fail(400, 'Add a few keywords or a clearer question to search for studies');
      const query = terms + ' AND (HAS_ABSTRACT:Y)';
      let recs = [];
      try { recs = await epmcSearch(query, 40); } catch (e) { fail(502, 'Could not reach Europe PMC: ' + e.message); }
      const have = new Set((Array.isArray(b.have) ? b.have : []).map(x => String(x || '').toLowerCase()));
      const pool = []; const seen = new Set();
      for (const r of recs) {
        const pp = briefPaper(r); if (!pp) continue;
        const key = (pp.doi || pp.pmid || pp.title).toLowerCase();
        if (seen.has(key) || have.has(key) || have.has((pp.title || '').toLowerCase())) continue;
        seen.add(key); pool.push(pp);
        if (pool.length >= 10) break;
      }
      if (!pool.length) return { studies: [], note: 'No studies with a clear quoted finding matched — refine the question or add keywords.' };
      const list = pool.map((pp, i) => `[${i + 1}] ${pp.title} (${pp.authors}, ${pp.year}). Finding: ${pp.finding}`).join('\n');
      const sys = 'You relate real study findings to a research premise. For EACH numbered study, judge ONLY from its finding whether it SUPPORTS the premise (evidence the idea builds on), shows a GAP/limitation the premise targets (an unanswered, conflicting or limited point), or is NEUTRAL. Invent nothing. Output one line per study, EXACTLY:\n<n> | support|gap|neutral | up to 15 words why, taken from the finding\nNo other text.';
      const roles = {};
      try {
        const { response } = await runLlama(env, { light: true, max_tokens: 500, temperature: 0.2, messages: [{ role: 'system', content: sys }, { role: 'user', content: `Premise / research question:\n${seed}\n\nStudies:\n${list}` }] });
        for (const line of String(response || '').split('\n')) {
          const m = line.match(/^\s*\[?(\d+)\]?\s*\|\s*(support|gap|neutral)\s*\|\s*(.*)$/i);
          if (m) roles[+m[1]] = { role: m[2].toLowerCase(), why: clip(m[3].trim(), 200) };
        }
      } catch { /* classification is best-effort; default neutral */ }
      const studies = pool.map((pp, i) => ({ ...pp, role: roles[i + 1]?.role || 'neutral', why: roles[i + 1]?.why || '' }));
      return { studies, label: 'Studies from Europe PMC \u00b7 the support/gap tags are AI suggestions you can change' };
    }
    fail(404, 'Unknown builder action');
  }
  // Notebook AI: one route, many tasks (source guide, paragraph explanations, chat, audio overview chapters, joining
  // the conversation, mind map, reports, flashcards, quiz, related-study stance). The site sends numbered passages
  // [P1]..[Pn] taken word for word from the member's sources; the model may use only those, must cite them, and the
  // site checks every citation, number and quotation on its side before showing or speaking anything.

  // ---- Records lab: a member's own de-identified records -> vectors -> similarity search -> cited synthesis. ----
  // Everything stays inside Evidara (D1 + Workers AI). Each record is screened for patient identifiers and refused if it
  // has any. Sets are private to their owner. Vectors: bge-base-en-v1.5 (MIT), int8 in D1, compared by dot product.
  if (seg[0] === 'records') {
    need(u);
    const ensure = async () => { if (globalThis.__recEnsured) return; await env.DB.batch([
      env.DB.prepare('CREATE TABLE IF NOT EXISTS rec_cache (k TEXT PRIMARY KEY, v TEXT, at TEXT)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS rec_sets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, created_at TEXT, n INTEGER DEFAULT 0)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS rec_items (id TEXT PRIMARY KEY, set_id TEXT NOT NULL, user_id TEXT NOT NULL, idx INTEGER, text TEXT, fields TEXT, system TEXT, systems TEXT, params TEXT, outcome TEXT, emb TEXT, created_at TEXT)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS rec_items_set ON rec_items (set_id, idx)')]);
      if (!globalThis.__recCols) { for (const c of ['kind TEXT', 'meta TEXT']) { try { await env.DB.prepare('ALTER TABLE rec_sets ADD COLUMN ' + c).run(); } catch {} } globalThis.__recCols = 1; } globalThis.__recEnsured = 1; };
    // Usage counters are charged before an AI call and refunded if it produces nothing, so busy engines and retries never
    // use up anyone's allowance (or the site-wide budget) without a result.
    const unbump = (day, who) => env.DB.prepare('UPDATE quota SET n = MAX(0, n - 1) WHERE day = ?1 AND who = ?2').bind(day, who).run().catch(() => {});
    const charge = async (day, list) => { const done = []; for (const [who, limit, msg] of list) { if (await bump(env.DB, day, who, limit) === null) { for (const w of done) await unbump(day, w); fail(429, msg); } done.push(who); } return () => Promise.all(done.map(w => unbump(day, w))); };
    const metaOf = set => { try { return JSON.parse(set.meta || '{}') || {}; } catch { return {}; } };
    const topicCtx = hits => 'Records (numbered; cite them as [1], [2]):\n\n' + hits.map((r, i) => `[${i + 1}] (record #${r.n}; ${r.fields?.kind === 'trial' ? 'registered trial' : r.fields?.kind === 'evidara' ? 'Evidara community post' : 'published study'})\n${r.text}`).join('\n\n');
    const synth = async ({ system, ctxBlock, question, best, maxTok = 2200, deep = true, premium = false }) => {
      const msgs = [{ role: 'system', content: system + '\n\n' + ctxBlock }, { role: 'user', content: question }];
      const qctx = { question, intent: QF.classify(question, null), mode: 'review', nSources: 12, words: 0, citations: true };
      const day = now().slice(0, 10); let answer = '', engine = '', byClaude = false, usd = 0; const drafts = [];
      const draft = async (name, fn) => { try { const t = String(await fn() || '').replace(/<think>[\s\S]*?<\/think>\s*/g, '').trim(); if (t) drafts.push({ name: fn.via || name, text: t, score: QF.score(t, qctx).score }); } catch (e) { globalThis.__freeLastError = String(e?.message || e); } };
      const gptoss = () => runLlama(env, { messages: msgs, max_tokens: maxTok, temperature: 0.2 }).then(o => { const L = String(o._label || ''), v = L.match(/via ([^,)]+)/); gptoss.via = L ? L.replace(/\s*\(.*$/, '').replace(/^OpenAI /, '') + (v ? ' via ' + v[1] : '') : 'gpt-oss'; return o.response; });
      const gemma = () => env.AI.run('@cf/google/gemma-4-26b-a4b-it', { messages: msgs, max_tokens: maxTok + 400, temperature: 0.2 }).then(cfText);
      if (!best) await draft('gpt-oss', gptoss);
      else {
        // Combined engine (admins): the free open models draft in parallel, then Claude reads every record and every
        // draft, checks each claim against the records, and writes one answer. Capped per day; falls back to the best draft.
        const claudeUp = !!env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now());
        // A second (Gemma) draft only helps when Claude will compare the drafts; otherwise it just spends the free allowance.
        await Promise.all([draft('gpt-oss-120b', gptoss), claudeUp && env.AI ? draft('gemma-4', gemma) : null]);
        const capOk = claudeUp && (premium || await bump(env.DB, day, 'claude:admin-best', Number(env.ADMIN_BEST_PER_DAY || 40)) !== null);
        if (capOk) {
          try {
            const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
            // Topic sections use Sonnet to make the credit last; the takeaways (which draw on every section) and chat use Opus.
            // Members spending credits always get the section model (Sonnet), so a credit buys the same work for everyone.
            const model = deep && !premium ? (env.CLAUDE_DEEP_MODEL || 'claude-opus-5-5') : (env.CLAUDE_SECTION_MODEL || 'claude-sonnet-5-6');
            const draftsText = drafts.length ? drafts.map((d, i) => `--- Draft ${i + 1} (${d.name}, rule score ${d.score}/100) ---\n${d.text}`).join('\n\n') : '(no drafts were produced)';
            const response = await client.beta.messages.create({
              model, max_tokens: 16000,
              betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
              thinking: { type: 'adaptive' }, output_config: { effort: 'high' },
              system: [{ type: 'text', text: system }, { type: 'text', text: ctxBlock, cache_control: { type: 'ephemeral' } }],
              messages: [{ role: 'user', content: `${question}\n\nOther models drafted answers from the same records. Use them only as leads: check every claim against the records, keep what is supported, correct or drop what is not, add what they missed, and write the single best answer in the required format.\n\n${draftsText}` }],
            });
            if (response.stop_reason !== 'refusal') { answer = response.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim(); if (answer) { engine = model + '+' + drafts.map(d => d.name).join('+'); byClaude = true; } }
            { const us = response.usage || {}, pr = /opus/.test(String(response.model || model)) ? [4, 20] : /haiku/.test(String(response.model || model)) ? [0.1, 0.5] : [2, 10];
              usd = ((us.input_tokens || 0) + 1.25 * (us.cache_creation_input_tokens || 0) + 0.1 * (us.cache_read_input_tokens || 0)) * pr[0] / 1e6 + (us.output_tokens || 0) * pr[1] / 1e6; }
          } catch (e) {
            const credit = /credit balance/i.test(String(e?.message || ''));
            if (credit || e instanceof Anthropic.BadRequestError || e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) globalThis.__claudeDownUntil = Date.now() + (credit ? 3600e3 : 10 * 60e3);
            globalThis.__claudeLastError = credit ? 'the Anthropic API account is out of credit (add credits in the Anthropic Console, Plans & Billing)' : e instanceof Anthropic.APIError ? `${e.status}: ${e.message}` : String(e?.message || e);
          }
        }
      }
      if (!answer && drafts.length) { const top = drafts.sort((a, b2) => b2.score - a.score)[0]; answer = top.text; engine = top.name + (best ? ` (best draft; Claude unavailable${globalThis.__claudeDownUntil > Date.now() ? ': ' + (globalThis.__claudeLastError || '') : ''})` : ''); }
      if (!answer && /429|rate limit|too large|per minute|4006|daily free allocation|capacity|overloaded/i.test(String(globalThis.__freeLastError || ''))) fail(429, 'The free AI engines are busy right now (rate limit). Waiting a minute and trying again usually works.');
      if (!answer) fail(503, u.admin ? `No AI engine answered. Claude: ${globalThis.__claudeLastError || 'not tried'}. Free engine: ${globalThis.__freeLastError || 'not tried'}.` : 'Evidara AI is unavailable right now. Please try again in a few minutes.');
      const qs = QF.score(answer, qctx);
      qfLater(ctx, qfLog(env, { route: 'records', mode: best ? 'best' : 'free', intent: qctx.intent, engine, score: qs.score, failed: qs.failed, words: qs.words, user: u.id, question }));
      const sp = splitFollowups(answer);
      return { answer: sp.answer, followups: sp.followups, engine: u.admin ? engine : premium && byClaude ? 'Claude (Evidara credits)' : undefined, byClaude, usd, model: AI_PUBLIC, quality: u.admin ? { score: qs.score, failed: qs.failed, drafts: drafts.map(d => ({ name: d.name, score: d.score })) } : undefined };
    };
    const saveMeta = (id, m) => env.DB.prepare('UPDATE rec_sets SET meta = ?1 WHERE id = ?2').bind(JSON.stringify(m), id).run();
    await ensure();
    const own = async id => { const r = await env.DB.prepare('SELECT * FROM rec_sets WHERE id = ?1 AND user_id = ?2').bind(String(id || ''), u.id).first(); if (!r) fail(404, 'Record set not found'); return r; };
    const embed = async texts => {
      if (!env.AI) fail(503, 'Evidara AI is not switched on yet.');
      const out = []; for (let i = 0; i < texts.length; i += 50) { let r = null; try { r = await env.AI.run(REC.EMBED_MODEL, { text: texts.slice(i, i + 50).map(t => t.slice(0, 2000)) }); } catch {} const d = r?.data || []; for (let j = 0; j < Math.min(50, texts.length - i); j++) out.push(d[j] ? REC.packVec(d[j]) : null); }
      return out; // null where the embedding service failed: the record is still found by keywords, and re-indexed on the next import
    };
    const reindex = async setId => { // fill vectors that an earlier embedding outage left empty
      const miss = (await env.DB.prepare('SELECT id, text FROM rec_items WHERE set_id = ?1 AND emb IS NULL LIMIT 200').bind(setId).all()).results || []; if (!miss.length || !env.AI) return 0;
      const v = await embed(miss.map(x => x.text)); const st = miss.map((x, i) => v[i] && env.DB.prepare('UPDATE rec_items SET emb = ?1 WHERE id = ?2').bind(v[i], x.id)).filter(Boolean);
      for (let i = 0; i < st.length; i += 50) await env.DB.batch(st.slice(i, i + 50)); return st.length;
    };
    const rows = async (setId, system) => ((await env.DB.prepare('SELECT id, idx, text, fields, system, systems, params, outcome, emb FROM rec_items WHERE set_id = ?1 ' + (system ? 'AND (system = ?2 OR systems LIKE ?3)' : '') + ' ORDER BY idx').bind(setId, ...(system ? [system, '%"' + system + '"%'] : [])).all()).results || [])
      .map(r => ({ ...r, systems: JSON.parse(r.systems || '[]'), params: JSON.parse(r.params || '[]'), fields: JSON.parse(r.fields || '{}') }));
    const search = async (set, question, system, k) => {
      const all = await rows(set.id, system); if (!all.length) return [];
      const [qv] = await embed([question]); const q = qv ? REC.unpackVec(qv) : null; const qt = REC.terms(question);
      // Hybrid: meaning (vectors) 75% + exact terms 25%; keywords alone when a vector is missing on either side
      return all.map(r => { const kw = REC.kwScore(qt, r.text + ' ' + r.params.join(' ')); return { r, s: q && r.emb ? 0.75 * Math.max(0, REC.sim(q, REC.unpackVec(r.emb))) + 0.25 * kw : kw }; }).sort((a, b) => b.s - a.s).slice(0, k).map(({ r, s }) => ({ id: r.id, n: r.idx, text: r.text, system: r.system, systems: r.systems, params: r.params, outcome: r.outcome, fields: r.fields, score: Math.round(s * 1000) / 1000 }));
    };

    if (p === '/records/sets' && M === 'GET') {
      return { sets: (await env.DB.prepare('SELECT id, name, created_at AS createdAt, n, kind FROM rec_sets WHERE user_id = ?1 ORDER BY created_at DESC').bind(u.id).all()).results || [], systems: Object.entries(REC.SYSTEMS).map(([key, [label]]) => ({ key, label })), best: !!(u.admin && env.ANTHROPIC_API_KEY) };
    }
    const BUILDS = Number(env.REC_BUILDS_PER_DAY || 3);
    if (p === '/records/quota' && M === 'GET') {
      const day = now().slice(0, 10); const used = (await env.DB.prepare('SELECT n FROM quota WHERE day = ?1 AND who = ?2').bind(day, 'rec:build:' + u.id).first().catch(() => null))?.n || 0;
      const q = Object.fromEntries(((await env.DB.prepare("SELECT who, n FROM quota WHERE day = ?1 AND who IN ('rec:global', 'claude:global', ?2)").bind(day, 'rec:notes:' + u.id).all().catch(() => ({}))).results || []).map(r => [r.who, r.n]));
      const pool = Math.max(0, Math.min(Number(env.REC_GLOBAL || 250) - (q['rec:global'] || 0), Number(env.AI_GLOBAL || 400) - (q['claude:global'] || 0)));
      const mine = u.admin ? 999 : Math.max(0, Number(env.REC_NOTES_PER_DAY || 60) - (q['rec:notes:' + u.id] || 0));
      return { builds: BUILDS, used, left: Math.max(0, BUILDS - used), sections: Math.min(pool, mine), pool, mine, claude: !!env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now()), claudeNote: globalThis.__claudeDownUntil > Date.now() ? globalThis.__claudeLastError || '' : '', credits: await credState(env, u).catch(() => null) };
    }
    if (p === '/records/sets' && M === 'POST') {
      allowed(u, 'post'); const b = await body();
      const name = clip(String(b.name || '').trim(), 120) || clip(String(b.topic || '').replace(/\s+/g, ' ').trim(), 120) || 'My records'; if (screenText(name)) fail(400, 'Remove patient-identifying details from the name');
      if (((await env.DB.prepare('SELECT COUNT(*) n FROM rec_sets WHERE user_id = ?1').bind(u.id).first())?.n || 0) >= 20) fail(400, 'You can keep up to 20 record sets');
      const topic = b.kind === 'topic' ? clip(String(b.topic || '').replace(/\s+/g, ' ').trim(), 200) : '';
      if (b.kind === 'topic' && topic.length < 3) fail(400, 'Type a topic'); if (screenText(topic)) fail(400, 'Remove patient-identifying details from the topic');
      if (b.kind === 'topic' && await bump(env.DB, now().slice(0, 10), 'rec:build:' + u.id, BUILDS) === null) fail(429, `You have used today's ${BUILDS} topic builds. They refresh at 05:30 IST; you can still write missing sections and chat with existing topics.`);
      const id = uid(); await env.DB.prepare('INSERT INTO rec_sets (id, user_id, name, created_at, n, kind, meta) VALUES (?1,?2,?3,?4,0,?5,?6)').bind(id, u.id, name, now(), topic ? 'topic' : 'records', topic ? JSON.stringify({ topic, at: now(), notes: {} }) : null).run();
      return { id, name, kind: topic ? 'topic' : 'records' };
    }
    // Edit a set: rename it, or change a topic set's topic (the next rescan uses it).
    if (seg[1] === 'sets' && seg[2] && !seg[3] && M === 'PATCH') {
      allowed(u, 'post'); const b = await body(); const set = await own(seg[2]);
      const name = b.name !== undefined ? clip(String(b.name).replace(/\s+/g, ' ').trim(), 120) : set.name; if (!name) fail(400, 'Give the set a name'); if (screenText(name)) fail(400, 'Remove patient-identifying details from the name');
      let meta = set.meta;
      if (b.topic !== undefined) { if (set.kind !== 'topic') fail(400, 'Only topic sets have a topic'); const topic = clip(String(b.topic).replace(/\s+/g, ' ').trim(), 200); if (topic.length < 3) fail(400, 'Type a topic'); if (screenText(topic)) fail(400, 'Remove patient-identifying details from the topic'); const m = metaOf(set); m.topic = topic; meta = JSON.stringify(m); }
      await env.DB.prepare('UPDATE rec_sets SET name = ?1, meta = ?2 WHERE id = ?3').bind(name, meta ?? null, set.id).run();
      return { ok: true, name };
    }
    // Browse a set's records (newest numbers last), optionally filtered by words.
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'items' && !seg[4] && M === 'GET') {
      const set = await own(seg[2]); const q = clip(url.searchParams.get('q') || '', 100).trim().toLowerCase();
      const off = Math.max(0, Number(url.searchParams.get('offset')) || 0), lim = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 25));
      const where = 'WHERE set_id = ?1' + (q ? ' AND LOWER(text) LIKE ?2' : ''); const bind = q ? [set.id, '%' + q.replace(/[%_]/g, '') + '%'] : [set.id];
      const total = (await env.DB.prepare(`SELECT COUNT(*) n FROM rec_items ${where}`).bind(...bind).first())?.n || 0;
      const items = ((await env.DB.prepare(`SELECT idx, text, system, outcome, params, emb IS NOT NULL AS vec FROM rec_items ${where} ORDER BY idx LIMIT ${lim} OFFSET ${off}`).bind(...bind).all()).results || []).map(r => ({ n: r.idx, text: r.text, system: r.system, outcome: r.outcome, params: JSON.parse(r.params || '[]'), indexed: !!r.vec }));
      return { total, items };
    }
    // Edit one record: screened again, re-tagged and re-embedded.
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'items' && seg[4] && M === 'PUT') {
      allowed(u, 'post'); const b = await body(); const set = await own(seg[2]); const n = Number(seg[4]);
      const text = clip(String(b.text || '').replace(/\s+/g, ' ').trim(), 4000); if (text.length < 8) fail(400, 'A record needs at least a few words');
      if (screenText(text)) fail(400, 'That record looks like it holds patient identifiers (IDs, dates of birth, phone numbers). Remove them and save again.');
      const row = await env.DB.prepare('SELECT id FROM rec_items WHERE set_id = ?1 AND idx = ?2').bind(set.id, n).first(); if (!row) fail(404, 'Record not found');
      const t = REC.tagRecord(text); const [v] = await embed([text]);
      await env.DB.prepare('UPDATE rec_items SET text = ?1, fields = ?2, system = ?3, systems = ?4, params = ?5, outcome = ?6, emb = ?7 WHERE id = ?8').bind(text, '{}', t.system, JSON.stringify(t.systems), JSON.stringify(t.params), t.outcome, v || null, row.id).run();
      return { ok: true, record: { n, text, system: t.system, outcome: t.outcome, params: t.params, indexed: !!v } };
    }
    // Delete one record, or (no number) every record in the set. Clearing a topic set also clears its notes, ready for a rescan.
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'items' && M === 'DELETE') {
      allowed(u, 'post'); const set = await own(seg[2]); const b4rescan = url.searchParams.get('rescan') === '1';
      if (seg[4]) { const r = await env.DB.prepare('DELETE FROM rec_items WHERE set_id = ?1 AND idx = ?2').bind(set.id, Number(seg[4])).run(); if (!r.meta?.changes) fail(404, 'Record not found'); await env.DB.prepare('UPDATE rec_sets SET n = MAX(0, n - 1) WHERE id = ?1').bind(set.id).run(); return { ok: true }; }
      if (set.kind === 'topic' && b4rescan && await bump(env.DB, now().slice(0, 10), 'rec:build:' + u.id, BUILDS) === null) fail(429, `You have used today's ${BUILDS} topic builds. They refresh at 05:30 IST.`);
      await env.DB.prepare('DELETE FROM rec_items WHERE set_id = ?1').bind(set.id).run();
      const meta = set.kind === 'topic' ? JSON.stringify({ topic: metaOf(set).topic || set.name, at: now(), notes: {} }) : set.meta;
      await env.DB.prepare('UPDATE rec_sets SET n = 0, meta = ?1 WHERE id = ?2').bind(meta ?? null, set.id).run();
      return { ok: true };
    }
    if (seg[1] === 'sets' && seg[2] && !seg[3] && M === 'DELETE') {
      const set = await own(seg[2]);
      await env.DB.batch([env.DB.prepare('DELETE FROM rec_items WHERE set_id = ?1').bind(set.id), env.DB.prepare('DELETE FROM rec_sets WHERE id = ?1').bind(set.id)]);
      try { await r2Purge(env, `priv/rec/${u.id}/${set.id}/`); } catch { /* files are swept with the account */ }
      return { ok: true };
    }
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'items' && M === 'POST') {
      allowed(u, 'post'); const set = await own(seg[2]); const b = await body(2_000_000);
      let parsed; try { parsed = REC.parseRecords(b.raw, b.format || 'auto'); } catch (e) { fail(400, e.message); }
      parsed = parsed.map(x => ({ ...x, text: clip(String(x.text || '').replace(/\s+/g, ' ').trim(), 4000) })).filter(x => x.text.length >= 8);
      if (!parsed.length) fail(400, 'No records found in that text');
      if (set.n + parsed.length > 3000) fail(400, `A set holds up to 3000 records (this one has ${set.n})`);
      const flagged = []; const keep = [];
      parsed.forEach((x, i) => (screenText(x.text) ? flagged.push(i + 1) : keep.push(x)));
      if (!keep.length) fail(400, 'Every record looked like it held patient identifiers (IDs, dates of birth, phone numbers). Remove them and try again.');
      const day = now().slice(0, 10);
      for (let i = 0; i < keep.length; i += 100) if (await bump(env.DB, day, 'rec:emb:' + u.id, Number(env.REC_PER_DAY || 60)) === null) fail(429, 'You have reached today\u2019s import limit. It refreshes at 05:30 IST.');
      const vecs = await embed(keep.map(x => x.text));
      const base = Number((await env.DB.prepare('SELECT MAX(idx) m FROM rec_items WHERE set_id = ?1').bind(set.id).first())?.m || 0);
      const stmts = keep.map((x, i) => { const t = REC.tagRecord(x.text + ' ' + Object.values(x.fields || {}).join(' ')); return env.DB.prepare('INSERT INTO rec_items (id, set_id, user_id, idx, text, fields, system, systems, params, outcome, emb, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)')
        .bind(uid(), set.id, u.id, base + i + 1, x.text, JSON.stringify(x.fields || {}), t.system, JSON.stringify(t.systems), JSON.stringify(t.params), t.outcome, vecs[i] || null, now()); });
      for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
      await env.DB.prepare('UPDATE rec_sets SET n = n + ?1 WHERE id = ?2').bind(keep.length, set.id).run();
      const unindexed = vecs.filter(v => !v).length; if (!unindexed) ctx?.waitUntil?.(reindex(set.id).catch(() => {}));
      return { ok: true, added: keep.length, skipped: flagged, total: set.n + keep.length, first: base + 1, unindexed };
    }
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'profile' && M === 'GET') {
      const set = await own(seg[2]); const all = await rows(set.id);
      return { set: { id: set.id, name: set.name, n: set.n, kind: set.kind || 'records', meta: set.kind === 'topic' ? metaOf(set) : undefined }, profile: REC.profile(all), sample: all.slice(0, 50).map(r => ({ n: r.idx, text: r.text.slice(0, 300), system: r.system, outcome: r.outcome, params: r.params })) };
    }
    if (p === '/records/search' && M === 'POST') {
      const b = await body(); const set = await own(b.set); const q = clip(String(b.question || ''), 800).trim(); if (q.length < 3) fail(400, 'Type a question');
      if (screenText(q)) fail(400, 'Remove patient-identifying details from your question');
      const hits = await search(set, q, REC.SYSTEMS[b.system] ? b.system : '', Math.max(3, Math.min(30, Number(b.k) || 12)));
      return { records: hits, profile: REC.profile(hits) };
    }
    if (p === '/records/ask' && M === 'POST') {
      allowed(u, 'post'); const b = await body(); const set = await own(b.set);
      const question = clip(String(b.question || ''), 800).trim(); if (question.length < 8) fail(400, 'Ask a full question');
      if (screenText(question)) fail(400, 'Remove patient-identifying details from your question');
      const best = b.engine === 'best', prem = b.engine === 'credits'; if (best && !u.admin) fail(403, 'The combined engine is for admins');
      const day = now().slice(0, 10), prep = b.byok === 'prepare';
      if (prep && await bump(env.DB, day, 'rec:prep:' + u.id, 400) === null) fail(429, 'Too many requests today. Try again tomorrow.');
      const refund = prep ? async () => {} : await charge(day, [...u.admin ? [] : [['claude:u:' + u.id, Number(env.AI_PER_USER || 15), `You have used today's ${env.AI_PER_USER || 15} Evidara AI questions. They refresh at 05:30 IST.`]], ['claude:global', Number(env.AI_GLOBAL || 400), "Evidara AI has used today's budget. It refreshes at 05:30 IST."]]);
      try {
      const hits = await search(set, question, REC.SYSTEMS[b.system] ? b.system : '', Math.max(3, Math.min(24, Number(b.k) || 12)));
      if (!hits.length) fail(400, 'This set has no records yet');
      const label = k => REC.SYSTEMS[k]?.[0] || 'Other';
      const isTopic = set.kind === 'topic';
      const ctxBlock = isTopic ? topicCtx(hits) : 'Records (numbered; cite them as [1], [2]):\n\n' + hits.map((r, i) => `[${i + 1}] (record #${r.n}; system: ${label(r.system)}; outcome: ${r.outcome}${r.params.length ? '; measures: ' + r.params.join(', ') : ''})\n${r.text}`).join('\n\n');
      const system = isTopic ? topicSystem(metaOf(set).topic || set.name) + ' Answer the member\u2019s question about the topic from these records, with headings and a table where useful. End with a line "Next questions:" followed by exactly three short follow-up questions, one per line starting with "- ".' : 'You are Evidara\u2019s records analyst for healthcare and sports-science professionals. You answer ONLY from the numbered de-identified records below, retrieved by similarity search from the member\u2019s own set. ' +
        'Cite every finding with its record number in square brackets, like [3] or [2, 5], quoting values exactly as written. Never invent records, values or patients; if the records do not answer the question, say so and say what data would. ' +
        'Reason in physiological terms: group findings by body system, connect measures to mechanisms, and point out patterns in treatment outcomes (what improved, what did not, and in whom). This is retrospective, de-identified data: describe associations, not causes, and give no advice for an individual patient. ' +
        'Use these headings: Summary; Findings by physiological system; Patterns in outcomes (include a markdown table with columns: Group or intervention | Records | Improved | Unchanged | Worsened | Notes); Notable records; Limitations of these records; Questions to explore next. ' +
        'End with a line "Next questions:" followed by exactly three short follow-up questions, one per line starting with "- ".';
      if (prep) return { prompt: { system, context: ctxBlock, question }, records: hits, profile: REC.profile(hits) };
      const cred = prem ? await credReserve(env, u, 'answer') : null;
      let out; try { out = await synth({ system, ctxBlock, question, best: best || prem, premium: prem, hits }); } catch (e) { if (cred) await cred.refund(); throw e; }
      let note = '';
      if (cred) { if (out.byClaude) { await cred.settle(out.usd); note = `Claude wrote this answer: ${cred.cost} credits used.`; } else { await cred.refund(); note = 'Claude was unavailable, so the free engine answered. No credits were used.'; } }
      const { byClaude, usd, ...pub } = out;
      return { ...pub, note, records: hits, profile: REC.profile(hits) };
      } catch (e) { await refund(); throw e; }
    }
    // Topic dossier sections: fixed prompts per section (the client picks a section, never the prompt). Records come from
    // the client's pick (record numbers it chose: earliest, trials, reviews…) topped up by similarity search.
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'notes' && M === 'POST') {
      allowed(u, 'post'); const b = await body(); const set = await own(seg[2]); if (set.kind !== 'topic') fail(400, 'Notes are for topic sets');
      const sec = TOPIC_SECTIONS[b.section]; if (!sec) fail(400, 'Unknown section');
      const best = b.engine === 'best', prem = b.engine === 'credits'; if (best && !u.admin) fail(403, 'The combined engine is for admins');
      // Your own key ("byok"): 'prepare' returns the exact prompt and records so the member's browser can call their own AI
      // provider (the key never reaches Evidara); 'save' stores the section that came back. Neither uses Evidara's AI allowance.
      const byok = b.byok === 'prepare' || b.byok === 'save' ? b.byok : '';
      const day = now().slice(0, 10), meta = metaOf(set), topic = meta.topic || set.name;
      const pick = [...new Set((Array.isArray(b.pick) ? b.pick : []).map(Number).filter(n => n > 0))].slice(0, 26);
      let hits = [];
      if (pick.length) { const all = await rows(set.id); const by = new Map(all.map(r => [r.idx, r])); hits = pick.map(n => by.get(n)).filter(Boolean).map(r => ({ id: r.id, n: r.idx, text: r.text, system: r.system, systems: r.systems, params: r.params, outcome: r.outcome, fields: r.fields, score: 1 })); }
      if (hits.length < 14) { const more = await search(set, topic + ' ' + sec.q, '', 24); const have = new Set(hits.map(h => h.n)); for (const m of more) if (hits.length < 24 && !have.has(m.n)) hits.push(m); }
      if (!hits.length) fail(400, 'This set has no records yet');
      const question = `Topic: ${topic}. ${sec.ask}`, system = topicSystem(topic) + ' ' + sec.ask, ctxBlock = topicCtx(hits);
      if (byok === 'prepare') { if (await bump(env.DB, day, 'rec:prep:' + u.id, 400) === null) fail(429, 'Too many requests today. Try again tomorrow.'); return { prompt: { system, context: ctxBlock, question }, records: hits }; }
      // Shared cache: two people who build the same topic from the same studies get the same section without a second AI
      // call. The key covers every input (engine tier, prompt, records), so a cached answer is only reused for identical input.
      // "Rewrite this section" sends fresh: true and always writes anew.
      const ckey = 'sec:' + await sha256([best || prem ? 'best' : 'free', system, ctxBlock, question].join('\n\u0000'));
      let out = null, note = '';
      if (byok === 'save') {
        const ans = clip(String(b.answer || ''), 60000).trim(); if (ans.length < 40) fail(400, 'The AI answer was empty, so nothing was saved.');
        if (screenText(ans)) fail(400, 'The answer seems to contain patient-identifying details, so it was not saved.');
        const sp = splitFollowups(ans); out = { answer: sp.answer, followups: sp.followups, engine: 'Your key \u00b7 ' + (clip(String(b.model || ''), 60).replace(/[^\w .:\/@-]/g, '') || 'own model') };
      }
      if (!out && !b.fresh) { try { const c = await env.DB.prepare('SELECT v, at FROM rec_cache WHERE k = ?1').bind(ckey).first(); if (c && Date.now() - Date.parse(c.at) < 14 * 864e5) out = { ...JSON.parse(c.v), cached: true }; } catch { /* no cache */ } }
      if (!out) {
        const refund = await charge(day, [...u.admin ? [] : [['rec:notes:' + u.id, Number(env.REC_NOTES_PER_DAY || 60), 'You have written today\u2019s topic sections. They refresh at 05:30 IST.']],
          ['rec:global', Number(env.REC_GLOBAL || 250), "Today's shared allowance for topic notes on Evidara is used up. It refreshes at 05:30 IST; your topic is saved and can be continued then."],
          ['claude:global', Number(env.AI_GLOBAL || 400), "Evidara AI has used today's budget. It refreshes at 05:30 IST."]]);
        const cred = prem ? await credReserve(env, u, 'section').catch(async e => { await refund(); throw e; }) : null;
        try { out = await synth({ system, ctxBlock, question, best: best || prem, premium: prem, hits, maxTok: 3200, deep: b.section === 'takeaways' }); if (!out?.answer) throw new HttpError(503, 'No AI engine wrote this section. Try again in a minute.'); }
        catch (e) { await refund(); if (cred) await cred.refund(); throw e; }
        if (cred) { if (out.byClaude) { await cred.settle(out.usd); note = `Claude wrote this section: ${cred.cost} credits used.`; } else { await cred.refund(); note = 'Claude was unavailable, so the free engine wrote this section. No credits were used.'; } }
        if (!(prem && !out.byClaude)) ctx?.waitUntil?.(env.DB.batch([env.DB.prepare('INSERT INTO rec_cache (k, v, at) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = ?2, at = ?3').bind(ckey, JSON.stringify({ answer: out.answer, followups: out.followups, engine: out.engine || out.model }), now()),
          ...Math.random() < 0.02 ? [env.DB.prepare('DELETE FROM rec_cache WHERE at < ?1').bind(new Date(Date.now() - 14 * 864e5).toISOString())] : []]).catch(() => {}));
      }
      const fresh = metaOf(await own(set.id)); (fresh.notes ||= {})[b.section] = { answer: out.answer, followups: out.followups, recs: hits.map(h => h.n), at: now(), engine: out.engine || out.model };
      await saveMeta(set.id, fresh);
      return { answer: out.answer, followups: out.followups, engine: out.engine, model: out.model, quality: out.quality, cached: out.cached, note, records: hits };
    }
    // Saved copies of a topic class: a snapshot of the notes (Markdown) kept in private file storage, which the owner can
    // download in any format later, update to the current notes, or delete. Up to 12 per topic, 3 MB each.
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'saved') {
      const set = await own(seg[2]); if (!env.FILES) fail(503, 'Saved copies are not available right now');
      const meta = metaOf(set); const list = Array.isArray(meta.saved) ? meta.saved : [];
      const key = sid => `priv/rec/${u.id}/${set.id}/${sid}.md`;
      const put = async (sid, md) => { const bin = new TextEncoder().encode(md); const old = await env.FILES.head(key(sid)); await env.FILES.put(key(sid), bin, { httpMetadata: { contentType: 'text/markdown; charset=utf-8' } }); await r2Add(env, bin.length - (old?.size || 0)); return bin.length; };
      const clean = b => { const md = String(b.md || ''); if (md.length < 20) fail(400, 'Nothing to save'); if (md.length > 3e6) fail(413, 'This copy is too large to save'); if (screenText(md)) fail(400, 'This copy looks like it contains patient-identifying details (an ID number, phone number, date of birth or similar), so it was not saved.'); return md; };
      const info = b => ({ label: String(b.label || '').slice(0, 120), sections: Math.max(0, Math.min(40, Number(b.sections) || 0)) });
      if (!seg[4] && M === 'GET') return { saved: list };
      if (!seg[4] && M === 'POST') {
        if (list.length >= 12) fail(400, 'You can keep up to 12 saved copies of a topic. Update or delete an older one.');
        const b = await body(3.2e6); const md = clean(b); const sid = uid();
        const item = { id: sid, at: now(), ...info(b), bytes: await put(sid, md) };
        const fresh = metaOf(await own(set.id)); fresh.saved = [item, ...(fresh.saved || [])]; await saveMeta(set.id, fresh);
        return { saved: fresh.saved, item };
      }
      const it = list.find(x => x.id === seg[4]); if (!it) fail(404, 'Saved copy not found');
      if (M === 'GET') { const o = await env.FILES.get(key(it.id)); if (!o) fail(404, 'Saved copy not found'); return { item: it, md: await o.text() }; }
      if (M === 'PUT') {
        const b = await body(3.2e6); const md = clean(b);
        const fresh = metaOf(await own(set.id)); const x = (fresh.saved || []).find(y => y.id === it.id); if (!x) fail(404, 'Saved copy not found');
        Object.assign(x, info({ label: b.label ?? x.label, sections: b.sections }), { bytes: await put(it.id, md), updatedAt: now() });
        await saveMeta(set.id, fresh); return { saved: fresh.saved, item: x };
      }
      if (M === 'DELETE') {
        const o = await env.FILES.head(key(it.id)); await env.FILES.delete(key(it.id)); if (o) await r2Add(env, -o.size);
        const fresh = metaOf(await own(set.id)); fresh.saved = (fresh.saved || []).filter(y => y.id !== it.id); await saveMeta(set.id, fresh);
        return { saved: fresh.saved };
      }
      fail(405, 'Method not allowed');
    }
    if (seg[1] === 'sets' && seg[2] && seg[3] === 'meta' && M === 'PUT') { // the dossier's counts and charts data, computed by the client from what it found
      allowed(u, 'post'); const b = await body(400_000); const set = await own(seg[2]); if (set.kind !== 'topic') fail(400, 'Only topic sets keep a dossier');
      const stats = b.stats && typeof b.stats === 'object' ? b.stats : {}; if (JSON.stringify(stats).length > 300_000) fail(413, 'Too much data');
      const m = metaOf(set); m.stats = stats; m.statsAt = now(); await saveMeta(set.id, m); return { ok: true };
    }
    fail(404, 'Not found');
  }
  if (p === '/ai/nb' && M === 'POST') {
    need(u); allowed(u, 'post');
    if (!env.ANTHROPIC_API_KEY && !env.AI && !env.GROQ_API_KEY && !env.CEREBRAS_API_KEY && !env.OPENROUTER_API_KEY) fail(503, 'Notebook AI is not switched on yet.');
    const b = await body(260000);
    const task = String(b.task || '');
    const prm = b.params && typeof b.params === 'object' ? b.params : {};
    const level = ['easy', 'intermediate', 'advanced'].includes(prm.level) ? prm.level : 'intermediate';
    const levelText = { easy: 'The listener or reader is a student or a coach: plain words, explain any technical term the first time it comes up.',
      intermediate: 'The listener or reader is a practising clinician or sports professional: clear, practical, precise.',
      advanced: 'The listener or reader is a researcher: precise about designs, samples, effect sizes, confidence intervals and statistical methods.' }[level];
    const focus = clip(prm.focus, 400).trim();
    if (focus && screenText(focus)) fail(400, 'Remove patient-identifying details from your instructions');
    const question = clip(b.question, 1200).trim();
    if (question && screenText(question)) fail(400, 'Remove patient-identifying details from your question');
    let budget = 46000;
    const passages = (Array.isArray(b.passages) ? b.passages : []).slice(0, 90).map(x => ({ id: clip(x.id, 8).replace(/[^PR\d]/g, ''), src: clip(x.src, 160), text: clip(String(x.text || '').replace(/\s+/g, ' '), 4000) }))
      .filter(x => x.id && x.text && (budget -= x.text.length + 40) > 0);
    if (!passages.length) fail(400, 'No source passages were sent');
    const history = (Array.isArray(b.history) ? b.history : []).slice(-6).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: clip(String(m.content || ''), 2500) })).filter(m => m.content.trim());
    while (history.length && history[0].role !== 'user') history.shift();
    const RULES = 'Ground rules: use ONLY the numbered passages below. After each sentence that states a fact from them, cite the passage ids in square brackets, like [P4] or [P2, P7]. ' +
      'Copy every number exactly as the passage writes it (same digits, decimals and units) and never compute, round or convert numbers. Never invent studies, authors, results, quotations or references. ' +
      'If the passages do not cover something, say so plainly. This is for learning and professional discussion, not advice for an individual patient or athlete. No markdown tables. ';
    const HUMAN = 'Write the way two real, thoughtful people actually talk: warm, curious and specific. Contractions, short spoken sentences, natural reactions ("Right.", "Hm, that surprised me.", "Wait, so…"), the odd rhetorical question, and plain explanations with everyday comparisons. ' +
      'No filler stacking, no "um", no stage directions, sound effects or emojis, no markdown. Avoid stock AI phrases such as "delve", "tapestry", "game-changer", "buckle up", "in today\'s fast-paced world", "it\'s important to note". ' +
      'Read every number out exactly as written in the passage. ';
    const fmtName = { deep: 'deep-dive', brief: 'brief', critique: 'critique', debate: 'debate', praise: 'appreciative discussion', vision: 'vision and direction briefing' }[prm.format] || 'deep-dive';
    const ROLE = {
      vision: 'Two thoughtful hosts give a "what to read next and where this is going" briefing. Host A summarises and connects; Host B asks the big-picture questions a reader would ask. Cover: a short summary of the study; what exactly it set out to find; where the topic is pulling — the threads it continues and which other studies it agrees with (complies with) or departs from; the views and perspectives in the field; the impact this work could have on practice, education and policy; the direction and future vision the sources point to; the hosts\' own reflections, clearly marked as reflection, not findings; and an alternative vision — another reasonable way to read or extend the evidence. Keep vision and reflection clearly apart from what the passages show, and tie every factual claim to a passage.',
      praise: 'Two warm, knowledgeable people talk the study through together. Host A walks through what was done and found; Host B reacts with genuine curiosity and appreciation. Explore the question, the methods, every main result and the studies around it. Point out what is genuinely well done (the design, sample, measurements, analysis, clarity, practical value) and say why it matters, always tied to the passages; praise is specific, never generic, and never overstates the results. Mention the authors\' stated limitations briefly and fairly.',
      deep: 'Host A guides: explains clearly what the sources say and why it matters. Host B is a sharp, curious co-host: asks what a listener would ask, restates things in plain words, connects ideas, and pushes back when something is unclear.',
      brief: 'Only Host A speaks: a single, clear, engaging narrator. Use "A:" for every line.',
      critique: 'Host A is an experienced reviewer giving a fair, constructive critique: what is strong, what is weak (design, sample, bias, measurement, statistics, generalisability), and what would make the evidence stronger. Host B probes and plays devil\'s advocate.',
      debate: 'Host A argues the case the evidence supports; Host B argues the sceptical case, using limitations, conflicting findings and gaps from the passages. Both stay fair and grounded, concede good points, and end on where the evidence really stands.' }[prm.format] || '';
    const seg = prm.segment && typeof prm.segment === 'object' ? prm.segment : {};
    const n = Math.max(1, Math.min(30, Number(seg.n) || 1)), of = Math.max(n, Math.min(30, Number(seg.of) || 1));
    const wordsTarget = Math.max(120, Math.min(700, Number(prm.words) || 350));
    const covered = (Array.isArray(prm.covered) ? prm.covered : []).slice(-24).map(x => clip(x, 120)).join('; ');
    const lastLines = clip(prm.lastLines, 700);
    const T = {
      guide: { max: 900, sys: 'You write a source guide for one document. ' + RULES + levelText + ' Format exactly:\nSUMMARY: <110-160 words, cited>\nTOPICS: <5-8 key topics separated by semicolons>\nQUESTIONS:\n- <question>\n- <question>\n- <question>' },
      explain: { max: Math.min(3200, 140 * passages.length + 200), sys: 'You explain a document paragraph by paragraph. For EACH passage, write 1-3 sentences in plain words: what the paragraph says and what it means or why it matters in this document. Add nothing that is not in the passage; keep numbers exactly as written. ' + levelText + ' Format: one line per passage, starting with its id, like:\n[P1] explanation\n[P2] explanation' },
      chat: { max: 1600, sys: 'You are the notebook assistant. Answer the question from the passages, conversationally but precisely, in short paragraphs or bullets. ' + RULES + levelText + ' End with a line "Next questions:" and three short follow-up questions, one per line starting with "- ".' },
      dialogue: { max: Math.min(3000, Math.round(wordsTarget * 2.4) + 300), sys: `You are writing part ${n} of ${of} of a ${fmtName} audio conversation about the sources below. ` + ROLE + ' ' + HUMAN + RULES + levelText + ' ' +
        `This part is about: ${clip(seg.title, 120)}. Goal: ${clip(seg.goal, 400)}. Aim for about ${wordsTarget} spoken words, turns of 1-4 sentences. ` +
        (n === 1 ? 'This is the opening: start with a hook in the first two lines (a striking finding or question from the passages), then say what the conversation will cover. ' : 'Do not greet the listener or reintroduce the show. ') +
        (n === of ? 'This is the final part: pull the threads together, give the key takeaways and the open questions, then a short, natural sign-off. ' : 'Do not wrap up or say goodbye; end on a line that leads naturally into what comes next. ') +
        (covered ? `Already covered earlier (do not repeat): ${covered}. ` : '') + (lastLines ? `The conversation so far ended with:\n${lastLines}\nContinue from there smoothly. ` : '') +
        (focus ? `The listener asked the hosts to focus on: "${focus}". ` : '') +
        'Format exactly: first a line "TITLE: <4-8 word chapter title>", then "POINTS:" followed by 2-4 lines "- <slide point of at most 14 words> [P#]", then the conversation, one turn per line, each starting with "A:" or "B:".' },
      join: { max: 900, sys: 'A listener has just joined the audio conversation and asked the hosts a question. Host A and Host B answer the listener directly ("Great question…"), in 2-6 short turns, from the passages only, then lead back into the conversation in one line. ' + HUMAN + RULES + levelText + ' Format: one turn per line starting with "A:" or "B:".' },
      mindmap: { max: 1800, sys: 'Build a mind map of the sources: one central topic, 4-7 main branches, each with 2-5 sub-points, and a third level where it helps. Labels of at most 9 words. Every sub-point ends with its citation like [P3]. ' + RULES + ' Format: an indented outline, two spaces per level, every line starting with "- ".' },
      report: { max: 3000, sys: ({
        briefing: 'Write a briefing document: ## Executive summary; ## Key themes (each with the evidence and one short quotation in quotation marks copied exactly from a passage); ## Important numbers; ## Where the sources disagree or are uncertain; ## Implications for practice and research.',
        studyguide: 'Write a study guide: ## Short-answer quiz (10 questions); ## Answer key (2-3 sentences each, cited); ## Essay questions (5, no answers); ## Glossary (key terms defined as the sources use them, cited).',
        faq: 'Write an FAQ: 8-12 questions a reader would really ask, each as "## <question>" followed by a cited answer of 2-5 sentences.',
        timeline: 'Write ## Timeline (only events and dates that appear in the passages, in order, each cited) and ## Cast (people, groups and organisations named in the passages, with their role, cited).',
        explainer: 'Write a plain-language explainer for the public: ## What this is about; ## What was found; ## What it means and what it does not mean; ## What we still do not know. Short sentences, no jargon.',
      }[prm.kind] || 'Write a briefing document with headings.') + ' Use "## " headings and "- " bullets. ' + RULES + levelText },
      cards: { max: 1800, sys: 'Write 14-20 flashcards that test the most important facts, terms and findings. One per line, exactly: Q: <question> || A: <answer of at most 30 words> [P#]. ' + RULES },
      quiz: { max: 2600, sys: `Write a ${Math.max(5, Math.min(15, Number(prm.count) || 10))}-question multiple-choice quiz with one correct answer each and plausible distractors. Format for each question:\nQ: <question>\nA) <option>\nB) <option>\nC) <option>\nD) <option>\nAnswer: <letter> [P#]\nWhy: <one sentence, cited>\n` + RULES },
      stance: { max: 1800, sys: 'Passages P# are from the MAIN source; passages R# are abstracts of RELATED studies. For each related study, compare what it found with what the main source found. One line per related study, exactly:\nR# | supports / partly supports / contradicts / different question | "<a quotation of 8-40 words copied exactly from that R# abstract that shows its finding>" | <one sentence explaining the relation>\nJudge only from the text given; if unsure, use "different question". ' },
    }[task];
    if (!T) fail(400, 'Unknown notebook task');
    const userText = task === 'chat' || task === 'join' ? question : task === 'dialogue' ? `Write part ${n} of ${of} now.` : task === 'report' ? 'Write it now.' : 'Go.';
    if ((task === 'chat' || task === 'join') && question.length < 3) fail(400, 'Ask a question');
    const sourcesBlock = 'Passages:\n\n' + passages.map(x => `[${x.id}] (${x.src})\n${x.text}`).join('\n\n');
    const deep = prm.depth === 'deep';
    const key = await sha256(['nb-v2', task, deep ? 'deep' : 'std', JSON.stringify(prm), question.toLowerCase(), JSON.stringify(history), sourcesBlock].join('|'));
    const hit = await env.DB.prepare('SELECT answer, model, at FROM ai_cache WHERE key = ?1').bind(key).first();
    if (hit) return { text: hit.answer, model: AI_PUBLIC, cached: true, task };
    const day = now().slice(0, 10);
    if (!u.admin && await bump(env.DB, day, 'nb:u:' + u.id, Number(env.NB_PER_USER || 150)) === null) fail(429, `You have used today's ${env.NB_PER_USER || 150} notebook AI steps. They refresh at 05:30 IST.`);
    if (await bump(env.DB, day, 'nb:global', Number(env.NB_GLOBAL || 4000)) === null) fail(429, "Notebook AI has used today's budget. It refreshes at 05:30 IST.");
    const convo = [...history, { role: 'user', content: userText }];
    const qfc = task === 'chat' ? await qfConfig(env) : null; const qfi = qfc ? QF.classify(question, qfc) : null;
    if (qfi && qfc.on) T.sys += QF.brief(qfi, qfc, 'chat');
    let text = '', model = '', engine = '', usage = {};
    if (env.USE_CLAUDE === '1' && env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now())) { // off by default: open-source models answer
      try {
        const claudeModel = deep ? (env.CLAUDE_DEEP_MODEL || 'claude-opus-5-5') : (env.CLAUDE_MODEL || 'claude-sonnet-5-5');
        const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
        const fallback = !/haiku/.test(claudeModel);
        const response = await client.beta.messages.create({
          model: claudeModel, max_tokens: Math.min(8000, T.max * 2),
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
          output_config: { effort: deep ? 'medium' : 'low' },
          system: [{ type: 'text', text: T.sys }, { type: 'text', text: sourcesBlock, cache_control: { type: 'ephemeral' } }],
          messages: convo,
        });
        if (response.stop_reason !== 'refusal') { text = response.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim(); model = response.model || claudeModel; engine = 'claude'; usage = response.usage || {}; }
      } catch (e) {
        if (e instanceof Anthropic.BadRequestError || e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) globalThis.__claudeDownUntil = Date.now() + 10 * 60e3;
        globalThis.__claudeLastError = e instanceof Anthropic.APIError ? `${e.status}: ${e.message}` : String(e?.message || e);
      }
    }
    if (!text && (env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) {
      try {
        const out = await runLlama(env, { messages: [{ role: 'system', content: T.sys + '\n\n' + sourcesBlock }, ...convo], max_tokens: T.max, temperature: task === 'dialogue' || task === 'join' ? 0.55 : 0.2 });
        text = String(out?.response || '').trim(); model = out?._label || 'Workers AI (open-weight, free)'; engine = 'workers-ai';
        usage = { input_tokens: out?.usage?.prompt_tokens || 0, output_tokens: out?.usage?.completion_tokens || 0 };
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); }
    }
    if (!text) fail(503, u.admin ? `No AI engine answered. Claude: ${globalThis.__claudeLastError || 'not tried'}. Free engine: ${globalThis.__freeLastError || 'not tried'}.` : 'Notebook AI is unavailable right now (the free daily allowance may be used up). Please try again later.');
    await env.DB.prepare('INSERT OR REPLACE INTO ai_cache (key, user_id, question, answer, model, tokens_in, tokens_out, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(key, u.id, clip(`[nb:${task}] ${question || seg.title || prm.kind || ''}`, 400), text, model, (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0), usage.output_tokens || 0, now()).run();
    if (qfi) { const qs = QF.score(text, { question, intent: qfi, mode: 'chat', nSources: 0, citations: false }); qfLater(ctx, qfLog(env, { route: 'notebook', mode: 'chat', intent: qfi, engine: engine + (model ? ' · ' + String(model).split(' (')[0] : ''), score: qs.score, failed: qs.failed, words: qs.words, user: u.id, question })); }
    return { text, model: AI_PUBLIC, engine, cached: false, task };
  }

  // Studio pipeline: one brief -> hooks, scenes (narration, on-screen text, image prompt, video/camera prompt, sound),
  // voice direction, music prompt, caption, hashtags. Grounded in the source text the member sends (a paper's verbatim
  // sentences, their notes); numbers must be copied from it. Claude first when switched on, else the free Workers AI model.
  if (p === '/ai/studio' && M === 'POST') {
    if (!env.ANTHROPIC_API_KEY && !env.AI && !env.GROQ_API_KEY && !env.CEREBRAS_API_KEY && !env.OPENROUTER_API_KEY) fail(503, 'Studio AI is not switched on yet.');
    const b = await body(60000);
    const brief = b.brief && typeof b.brief === 'object' ? b.brief : {};
    const s = k => clip(String(brief[k] ?? ''), 600).trim();
    const topic = s('topic'); if (topic.length < 3) fail(400, 'Give the piece a topic');
    const source = clip(String(b.source || ''), 14000).replace(/\s+/g, ' ').trim();
    for (const t of [topic, s('angle'), source]) if (t && screenText(t)) fail(400, 'Remove patient-identifying details first');
    if (BLOCK.test(topic + ' ' + s('angle'))) fail(400, 'This topic is not allowed on Evidara');
    const day = now().slice(0, 10);
    const who = u ? 'u:' + u.id : 'c:' + clip(req.headers.get('X-Evidara-Client') || 'anon', 80);
    if (!u?.admin) {
      const cap = Number(u ? env.STUDIO_PER_USER || 40 : env.STUDIO_PER_CLIENT || 6);
      if (await bump(env.DB, day, 'st:' + who, cap) === null) fail(429, `Daily limit of ${cap} Studio scripts reached. It refreshes at 05:30 IST.${u ? '' : ' Sign in for more.'}`);
      if (!u && await bump(env.DB, day, 'st:ip:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.STUDIO_PER_IP || 60)) === null) fail(429, 'Daily Studio limit reached for this network. Sign in for more.');
      if (await bump(env.DB, day, 'st:global', Number(env.STUDIO_GLOBAL || 1500)) === null) fail(429, 'Studio has used today\'s free AI budget. It refreshes at 05:30 IST.');
    }
    if (b.task === 'fix') {
      // Rewrite only the flagged scenes so every number is copied from the source and nothing overclaims.
      const items = (Array.isArray(b.scenes) ? b.scenes : []).slice(0, 12).map(x => ({ n: Number(x.n) || 0, narration: clip(String(x.narration || ''), 600), on_screen: clip(String(x.on_screen || ''), 120), problems: (Array.isArray(x.problems) ? x.problems : []).slice(0, 6).map(y => clip(String(y), 120)) })).filter(x => x.n);
      if (!items.length) fail(400, 'No scenes to fix');
      const fsys = 'You fix scenes of a short health-science video script. ' + (source ? 'Use only facts in the SOURCE; copy every number exactly as written there; if a number is not in the source, remove it or replace it with one from the source that says the same thing. ' : 'There is no source: remove every number and specific statistic. ') +
        'Remove overclaiming words (cure, miracle, guaranteed, breakthrough, proven, secret, instant, detox). Keep the meaning, length and spoken tone. Output ONLY JSON: {"scenes":[{"n":number,"narration":string,"on_screen":string}]} for the same scene numbers.';
      const fuser = `SCENES TO FIX:\n${JSON.stringify(items)}${source ? `\n\nSOURCE:\n${source}` : ''}`;
      let fixed = null;
      for (let i = 0; !fixed && (env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY) && i < 2; i++) {
        try { const out = await runLlama(env, { messages: [{ role: 'system', content: fsys }, { role: 'user', content: fuser }], max_tokens: 1800, temperature: 0.2 });
          const m = String(out?.response || '').match(/\{[\s\S]*\}/); const j = m ? JSON.parse(m[0]) : null; if (Array.isArray(j?.scenes)) fixed = j.scenes; } catch (e) { if (ALLOWANCE(e)) allowanceFail(); }
      }
      if (!fixed) fail(503, 'Could not fix the scenes right now. Edit them by hand.');
      return { scenes: fixed };
    }
    const scenes = Math.max(3, Math.min(12, Number(brief.scenes) || 6));
    const secs = Math.max(15, Math.min(600, Number(brief.seconds) || 60));
    const sys = 'You are the creative director of Evidara Studio, making short, honest, high-quality health-science media (reels, explainers, carousels, podcasts). ' +
      'Write for the audience and tone given. ' +
      (source ? 'FACTS: use only facts in the SOURCE text below; copy every number exactly as it is written there (same digits, decimals and units), never compute or round. If the source does not support a point, leave it out. ' : 'FACTS: there is no source text, so make no specific factual claims, numbers, study results or statistics; explain concepts in general, well-established terms and invite the viewer to read the evidence. ') +
      'Never promise outcomes; avoid words like cure, miracle, guaranteed, breakthrough, proven, secret, instant, detox. No advice to an individual patient. ' +
      'Hooks: three different, honest scroll-stopping opening lines (a question, a surprising-but-true contrast, a direct promise of what the viewer will learn), each under 14 words. ' +
      'Narration: spoken, warm, specific, short sentences, no stock AI phrases ("delve", "tapestry", "game-changer", "buckle up", "in today\'s world"). ' +
      'Image prompts: one vivid, concrete visual per scene for a text-to-image model: subject, composition, lighting, lens or medium, mood, colour palette; NO text, letters, logos, real or identifiable people, patients, gore; if a person is needed, describe a faceless clay mannequin, a silhouette from behind, or only hands or the body part concerned. ' +
      'Video prompts: for a text-to-video model: the same scene with camera movement, subject motion, duration in seconds, pacing and transition. ' +
      'Output ONLY one JSON object, no markdown, with keys: title (string), hooks (array of 3 strings), scenes (array of objects with keys secs (number), narration (string), on_screen (string, max 8 words), image_prompt (string), video_prompt (string), camera (one of push-in, pull-out, pan-left, pan-right, tilt-up, static), sfx (string)), ' +
      'voice_direction (string), music_prompt (string: genre, tempo in BPM, instruments, mood, no vocals), caption (string), hashtags (array of up to 8 strings without #), cta (string).';
    const user = [
      `TOPIC: ${topic}`, s('angle') ? `ANGLE / WHAT TO STRESS: ${s('angle')}` : '',
      `FORMAT: ${s('format') || 'reel'} · aspect ${s('aspect') || '9:16'} · about ${secs} seconds · exactly ${scenes} scenes`,
      `AUDIENCE: ${s('audience') || 'students and clinicians'} · TONE: ${s('tone') || 'calm expert'} · LANGUAGE: ${s('language') || 'English'}`,
      s('style') ? `VISUAL STYLE (use it in every image and video prompt): ${s('style')}` : '', s('hook') ? `HOOK FORMULA TO FOLLOW: ${s('hook')}` : '',
      s('refnote') ? `REFERENCE IMAGES THE CREATOR UPLOADED (match their look): ${s('refnote')}` : '',
      source ? `SOURCE (verbatim, the only facts allowed):\n${source}` : '',
    ].filter(Boolean).join('\n');
    const key = 'st-v1:' + await sha256(sys + user);
    const hit = await env.DB.prepare('SELECT answer, model FROM ai_cache WHERE key = ?1').bind(key).first();
    if (hit) return { plan: JSON.parse(hit.answer), model: AI_PUBLIC, cached: true };
    const parse = t => { const m = String(t || '').match(/\{[\s\S]*\}/); if (!m) return null; try { const j = JSON.parse(m[0]); return Array.isArray(j.scenes) && j.scenes.length ? j : null; } catch { return null; } };
    let plan = null, model = '';
    if (env.USE_CLAUDE === '1' && env.ANTHROPIC_API_KEY && !(globalThis.__claudeDownUntil > Date.now())) { // off by default: open-source models answer
      try {
        const claudeModel = env.CLAUDE_MODEL || 'claude-sonnet-5-5';
        const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
        const r = await client.messages.create({ model: claudeModel, max_tokens: 6000, system: sys, messages: [{ role: 'user', content: user }] });
        if (r.stop_reason !== 'refusal') { plan = parse(r.content.filter(c => c.type === 'text').map(c => c.text).join('')); model = r.model || claudeModel; }
      } catch (e) { globalThis.__claudeLastError = String(e?.message || e); }
    }
    for (let i = 0; !plan && (env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY) && i < 2; i++) {
      try {
        const out = await runLlama(env, { messages: [{ role: 'system', content: sys }, { role: 'user', content: user + (i ? '\nReturn valid JSON only.' : '') }], max_tokens: 3500, temperature: 0.6 });
        plan = parse(out?.response); model = out?._label || 'Workers AI (open-weight, free)';
      } catch (e) { globalThis.__freeLastError = String(e?.message || e); if (ALLOWANCE(e)) break; }
    }
    if (!plan && ALLOWANCE(globalThis.__freeLastError)) allowanceFail();
    if (!plan) fail(503, 'Studio AI could not write the script right now. Try again in a moment.');
    await env.DB.prepare('INSERT OR REPLACE INTO ai_cache (key, user_id, question, answer, model, tokens_in, tokens_out, at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)')
      .bind(key, u?.id || 0, clip('[studio] ' + topic, 400), JSON.stringify(plan), model, 0, 0, now()).run();
    return { plan, model: AI_PUBLIC, cached: false };
  }

  // Reference look: a vision model (Mistral Small 3.1 24B on Workers AI, Apache-2.0) describes the style of the creator's
  // own picture (medium, palette, lighting, composition; never who or what is in it), so every scene prompt can match it.
  if (p === '/ai/refstyle' && M === 'POST') {
    if (!env.AI) fail(503, 'Reference reading is not switched on yet.');
    const b = await body(1600000);
    const img = String(b.image || '');
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 1500000) fail(400, 'Send one JPEG, PNG or WebP image under about 1 MB');
    const day = now().slice(0, 10);
    const who = u ? 'u:' + u.id : 'c:' + clip(req.headers.get('X-Evidara-Client') || 'anon', 80);
    if (!u?.admin && await bump(env.DB, day, 'ref:' + who, Number(u ? 30 : 6)) === null) fail(429, 'Daily limit for reading reference images reached.');
    if (!u && await bump(env.DB, day, 'ref:ip:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.REF_PER_IP || 30)) === null) fail(429, 'Daily limit for reading reference images reached on this network. Sign in for more.');
    if (!u?.admin && await bump(env.DB, day, 'ref:global', Number(env.REF_GLOBAL || 3000)) === null) fail(429, 'Reference reading has used today\'s budget. It refreshes at 05:30 IST.');
    try {
      const out = await env.AI.run('@cf/mistralai/mistral-small-3.1-24b-instruct', { messages: [{ role: 'user', content: [
        { type: 'text', text: 'Describe only the VISUAL STYLE of this image for an image-generation prompt: medium or rendering technique, colour palette, lighting, texture, mood, camera or composition. Do not describe people, faces, identities, text or brands. One sentence, under 45 words, comma-separated phrases.' },
        { type: 'image_url', image_url: { url: img } }] }], max_tokens: 120 });
      const style = String(out?.response || out?.choices?.[0]?.message?.content || '').replace(/\s+/g, ' ').trim().slice(0, 400);
      if (!style) throw new Error('empty');
      return { style, model: AI_PUBLIC };
    } catch (e) { if (ALLOWANCE(e)) allowanceFail(); fail(502, 'Could not read the reference right now. Try again.'); }
  }

  // Screen a paper FIGURE to decide if it can inspire an abstract illustration. Returns a de-identified JSON only:
  // the kind (photo vs chart vs diagram), whether it shows a person/patient (so the client can refuse it), and a
  // SUBJECT + STYLE phrase with no people, identities, text or numbers. The figure's own pixels are never reused in a
  // generated image — the client feeds this text to the normal text-to-image route — so no patient imagery is
  // reproduced and no copyrighted figure is transformed. Mistral Small 3.1 (vision) on the free Workers AI allowance.
  if (p === '/ai/figref' && M === 'POST') {
    if (!env.AI) fail(503, 'Reference reading is not switched on yet.');
    const b = await body(1600000);
    const img = String(b.image || '');
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 1500000) fail(400, 'Send one JPEG, PNG or WebP image under about 1 MB');
    const day = now().slice(0, 10);
    const who = u ? 'u:' + u.id : 'c:' + clip(req.headers.get('X-Evidara-Client') || 'anon', 80);
    if (!u?.admin && await bump(env.DB, day, 'ref:' + who, Number(u ? 30 : 6)) === null) fail(429, 'Daily limit for reading reference images reached.');
    if (!u && await bump(env.DB, day, 'ref:ip:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.REF_PER_IP || 30)) === null) fail(429, 'Daily limit for reading reference images reached on this network. Sign in for more.');
    if (!u?.admin && await bump(env.DB, day, 'ref:global', Number(env.REF_GLOBAL || 3000)) === null) fail(429, 'Reference reading has used today\'s budget. It refreshes at 05:30 IST.');
    try {
      const out = await env.AI.run('@cf/mistralai/mistral-small-3.1-24b-instruct', { messages: [{ role: 'user', content: [
        { type: 'text', text: 'You are screening ONE figure from a scientific paper to decide whether it can inspire an abstract illustration. Reply with ONLY a compact JSON object, no prose, with exactly these keys: "kind" (one of "photo","chart","diagram" — "photo" = photograph, micrograph, microscopy, histology, gel or blot, culture plate, specimen, or a medical scan such as CT/MRI/X-ray; "chart" = any graph or plot: bar, line, scatter, pie, forest, survival/Kaplan-Meier, box, ROC, spectra; "diagram" = schematic, flowchart, pathway or drawing), "person" (true if the image shows a recognisable face, a person, or an identifiable patient or body part; else false), "subject" (under 20 words describing only the scientific content, with NO people, NO identities, NO text, NO numbers), "style" (under 20 words of visual style: medium, colour palette, lighting, texture). Example: {"kind":"photo","person":false,"subject":"branching filamentous fungal hyphae on an agar culture plate","style":"macro microscopy, warm amber tones, soft shallow focus"}' },
        { type: 'image_url', image_url: { url: img } }] }], max_tokens: 220 });
      const txt = String(out?.response || out?.choices?.[0]?.message?.content || '').trim();
      const m = txt.match(/\{[\s\S]*\}/); if (!m) throw new Error('no json');
      let j; try { j = JSON.parse(m[0]); } catch { throw new Error('bad json'); }
      const kind = ['photo', 'chart', 'diagram'].includes(j.kind) ? j.kind : 'chart';
      const person = j.person === true || j.person === 'true';
      const clean = s => String(s || '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
      return { kind, person, subject: clean(j.subject), style: clean(j.style), model: AI_PUBLIC };
    } catch (e) { if (ALLOWANCE(e)) allowanceFail(); fail(502, 'Could not read the reference right now. Try again.'); }
  }

  // Narration voice: Deepgram Aura-2 on Workers AI (MeloTTS was retired by Cloudflare on 2026-11-20), counted against the
  // free daily Workers AI allowance. Returns an MP3 the creator can keep and that the Studio mixes into the video.
  if (p === '/tts' && M === 'POST') {
    if (!env.AI) fail(503, 'Voice generation is not switched on yet.');
    const b = await body(8000);
    const text = clip(String(b.text || ''), 1500).replace(/\s+/g, ' ').trim();
    if (text.length < 2) fail(400, 'Nothing to say');
    if (screenText(text)) fail(400, 'Remove patient-identifying details first');
    const VOICES = ['thalia', 'luna', 'athena', 'asteria', 'helena', 'orion', 'apollo', 'arcas', 'zeus', 'hermes'];
    const speaker = VOICES.includes(b.voice) ? b.voice : 'thalia';
    const day = now().slice(0, 10);
    const who = u ? 'u:' + u.id : 'c:' + clip(req.headers.get('X-Evidara-Client') || 'anon', 80);
    if (!u?.admin) {
      const cap = Number(u ? env.TTS_PER_USER || 200 : env.TTS_PER_CLIENT || 30);
      if (await bump(env.DB, day, 'tts:' + who, cap) === null) fail(429, `Daily limit of ${cap} voice clips reached. It refreshes at 05:30 IST.`);
      // per network as well: the client id is chosen by the caller, so it alone cannot protect the shared budget
      if (!u && await bump(env.DB, day, 'tts:ip:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.TTS_PER_IP || 300)) === null) fail(429, 'Daily voice limit reached for this network. Sign in for more.');
      if (await bump(env.DB, day, 'tts:global', Number(env.TTS_GLOBAL || 3000)) === null) fail(429, 'Studio has used today\'s free voice budget.');
    }
    try {
      const out = await env.AI.run('@cf/deepgram/aura-2-en', { text, speaker, encoding: 'mp3' });
      const buf = new Uint8Array(await new Response(out).arrayBuffer());
      if (buf.length < 200) throw new Error('no audio');
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return { audio: btoa(bin), mime: 'audio/mpeg', model: 'Deepgram Aura-2 (via Cloudflare Workers AI, free daily allowance)', voice: speaker };
    } catch (e) { globalThis.__ttsLastError = String(e?.message || e); if (ALLOWANCE(e)) allowanceFail(); fail(502, u?.admin ? 'Voice model error: ' + globalThis.__ttsLastError : 'The voice model is busy. Try again in a moment.'); }
  }

  // Web page reader for notebooks: fetches one public page (HTML, text or PDF) for a signed-in member, the way their
  // own browser would, because browsers may not read other sites directly. Public http(s) only, size and time capped.
  if (p === '/scrape' && M === 'GET') {
    need(u);
    let target; try { target = new URL(url.searchParams.get('url') || ''); } catch { fail(400, 'Not a web address'); }
    if (!/^https?:$/.test(target.protocol) || target.username || target.password || (target.port && !['80', '443'].includes(target.port))) fail(400, 'Only public http(s) pages can be read');
    const host = target.hostname.toLowerCase();
    if (/^(localhost|.*\.local|.*\.internal|.*\.lan)$/.test(host) || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.includes(':') || /workers\.dev$/.test(host)) fail(400, 'That address is not a public website');
    if (!u.admin) await rate(env, 'scrape:' + u.id, Number(env.SCRAPE_PER_USER || 120));
    let r;
    try { r = await fetch(target.href, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EvidaraNotebook/1.0; +https://inzy0.github.io/EviDara/)', 'Accept': 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5' }, signal: AbortSignal.timeout(25000) }); }
    catch (e) { fail(504, e?.name === 'TimeoutError' ? 'The website did not answer in time' : 'The website could not be reached'); }
    if (!r.ok) fail(502, `The website answered with an error (HTTP ${r.status})${r.status === 403 ? ': it blocks automated reading. Download the page or PDF and add it as a file instead.' : ''}`);
    const type = (r.headers.get('content-type') || '').toLowerCase();
    if (!/text\/html|application\/xhtml|text\/plain|text\/markdown|application\/pdf|application\/xml|text\/xml/.test(type)) fail(415, `This kind of content (${type.split(';')[0] || 'unknown'}) cannot be read`);
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 25 * 1048576) fail(413, 'The page is larger than 25 MB');
    return new Response(buf, { headers: { 'Content-Type': r.headers.get('content-type') || 'text/html', 'X-Final-URL': r.url || target.href, 'Access-Control-Expose-Headers': 'X-Final-URL', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  // Open full text for any paper with a DOI. Finds the legal open copy the way a reader would: every open location
  // OpenAlex lists, then the DOI's own landing page (publishers move sites; the DOI always points at the current one),
  // following citation_pdf_url, meta refresh and the page's own PDF / full-text links. Each hit is checked to be the
  // article itself (a real PDF, or an article page with the paper's sections and title), never a "site moved" page or
  // an abstract-only landing. Public http(s) only, every redirect hop re-checked, size and time capped, edge-cached.
  if (p === '/fulltext' && M === 'GET') {
    const doi = String(url.searchParams.get('doi') || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').toLowerCase();
    if (!/^10\.\d{4,9}\/\S{1,300}$/.test(doi)) fail(400, 'Not a DOI');
    const cache = caches.default, ckey = new Request('https://evidara-cache.invalid/fulltext/v2/' + encodeURIComponent(doi));
    const hit = await cache.match(ckey);
    if (hit) { const r = new Response(hit.body, hit); r.headers.set('X-Evidara-Cache', 'hit'); return r; }
    const ip = req.headers.get('CF-Connecting-IP') || 'local', day = now().slice(0, 10);
    if (!u?.admin) {
      if (u) await rate(env, 'ft:' + u.id, Number(env.FULLTEXT_PER_USER || 400));
      else if (await bump(env.DB, day, 'ft:ip:' + ip, Number(env.FULLTEXT_PER_IP || 150)) === null) fail(429, 'Daily full-text limit reached for this network. Sign in for more.');
    }
    const UA = 'Mozilla/5.0 (compatible; EvidaraReader/1.0; +https://inzy0.github.io/EviDara/)';
    const MAX = 25 * 1048576, deadline = Date.now() + 26000;
    const pubHost = hn => !!hn && !/^(localhost|.*\.local|.*\.internal|.*\.lan|.*\.invalid)$/.test(hn) && !/^\d+(\.\d+){3}$/.test(hn) && !hn.includes(':') && !/workers\.dev$/.test(hn) && hn.includes('.');
    let w = null;
    try { const r = await fetch(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=display_name,open_access,best_oa_location,locations,ids`, { headers: { 'User-Agent': 'Evidara (https://inzy0.github.io/EviDara/)' }, signal: AbortSignal.timeout(8000) }); if (r.ok) w = await r.json(); } catch { /* DOI landing still works */ }
    const title = String(w?.display_name || url.searchParams.get('t') || '').slice(0, 400);
    const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ');
    const tWords = [...new Set(norm(title).split(' ').filter(x => x.length > 3))];
    const titleIn = text => { if (tWords.length < 2) return true; const t = ' ' + norm(text.slice(0, 400000)) + ' '; return tWords.filter(x => t.includes(' ' + x + ' ')).length / tWords.length >= 0.6; };
    const best = w?.best_oa_location || {};
    const locs = [best, ...((w?.locations || []).filter(l => l && l !== best))].filter(l => l && (l.is_oa !== false));
    const licence = String(best.license || (locs.find(l => l.license) || {}).license || '').toLowerCase();
    const queue = [], seen = new Set(), tried = [];
    const add = (href, why, front = false) => { if (!href) return; let t; try { t = new URL(href); } catch { return; } t.hash = ''; const k = t.href; if (seen.has(k)) return; seen.add(k); front ? queue.unshift({ href: k, why }) : queue.push({ href: k, why }); };
    for (const l of locs) add(l.pdf_url, 'open PDF listed by OpenAlex');
    for (const l of locs) add(l.landing_page_url, 'open copy listed by OpenAlex');
    add(w?.open_access?.oa_url, 'open copy listed by OpenAlex');
    add('https://doi.org/' + doi, "the DOI's current landing page");
    const baseOf = hn => hn.split('.').slice(-2).join('.');
    const okBases = new Set(); for (const q of queue) { try { okBases.add(baseOf(new URL(q.href).hostname)); } catch { } }
    async function grab(href) {
      let cur = href, jar = {};
      for (let hop = 0; hop < 7; hop++) {
        let t; try { t = new URL(cur); } catch { return { err: 'bad address' }; }
        if (!/^https?:$/.test(t.protocol) || t.username || t.password || (t.port && !['80', '443'].includes(t.port)) || !pubHost(t.hostname.toLowerCase())) return { err: 'not a public website' };
        const left = deadline - Date.now(); if (left < 2000) return { err: 'out of time' };
        const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
        let r; try { r = await fetch(t.href, { redirect: 'manual', headers: { 'User-Agent': UA, 'Accept': 'application/pdf,text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en', ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(Math.min(14000, left)) }); }
        catch (e) { return { err: e?.name === 'TimeoutError' ? 'no answer in time' : 'could not be reached' }; }
        const sc = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : (r.headers.get('set-cookie') ? [r.headers.get('set-cookie')] : []);
        for (const c of sc) { const m = /^\s*([^=;\s]+)=([^;]*)/.exec(c); if (m && Object.keys(jar).length < 20) jar[m[1]] = m[2]; }
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { try { cur = new URL(r.headers.get('location'), t.href).href; } catch { return { err: 'bad redirect' }; } continue; }
        if (!r.ok) return { err: 'HTTP ' + r.status, url: t.href };
        if (Number(r.headers.get('content-length') || 0) > MAX) return { err: 'larger than 25 MB', url: t.href };
        const buf = await r.arrayBuffer();
        if (buf.byteLength > MAX) return { err: 'larger than 25 MB', url: t.href };
        return { url: t.href, type: (r.headers.get('content-type') || '').toLowerCase(), buf };
      }
      return { err: 'too many redirects' };
    }
    const IMRAD = /\b(introduction|background|methods?|materials and methods|methodology|results|findings|discussion|conclusions?|references)\b/i;
    let found = null, fetches = 0;
    while (queue.length && !found && fetches < 9 && Date.now() < deadline - 2000) {
      const c = queue.shift(); fetches++;
      const g = await grab(c.href);
      if (g.err) { tried.push({ url: c.href, why: c.why, result: g.err }); continue; }
      const head = new Uint8Array(g.buf, 0, Math.min(1024, g.buf.byteLength));
      const isPdf = /%PDF-/.test(String.fromCharCode.apply(null, head));
      if (isPdf) {
        if (g.buf.byteLength < 12000) { tried.push({ url: g.url, why: c.why, result: 'PDF too small to be the paper' }); continue; }
        found = { kind: 'pdf', url: g.url, buf: g.buf, why: c.why }; break;
      }
      if (!/html|xml/.test(g.type)) { tried.push({ url: g.url, why: c.why, result: 'not a PDF or web page (' + (g.type.split(';')[0] || 'unknown') + ')' }); continue; }
      const html = new TextDecoder('utf-8', { fatal: false }).decode(g.buf);
      const metaC = n => { const m = new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*>`, 'i').exec(html); return m ? ((/content=["']([^"']*)["']/i.exec(m[0]) || [])[1] || '') : ''; };
      const page = new URL(g.url);
      const pdfMeta = metaC('citation_pdf_url'), ftMeta = metaC('citation_fulltext_html_url');
      const refresh = (/<meta[^>]+http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'>\s]+)/i.exec(html) || [])[1];
      const plain = html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ');
      const paraWords = (plain.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || []).reduce((n, p2) => n + (p2.replace(/<[^>]+>/g, ' ').match(/[A-Za-z]{2,}/g) || []).length, 0);
      const heads = new Set((plain.match(/<h[1-4]\b[^>]*>[\s\S]*?<\/h[1-4]>/gi) || []).map(x => (IMRAD.exec(x.replace(/<[^>]+>/g, ' ')) || [])[1]).filter(Boolean).map(x => x.toLowerCase().replace(/s$/, '')));
      const text = plain.replace(/<[^>]+>/g, ' ');
      const same = titleIn(text);
      if (paraWords > 1800 && heads.size >= 3 && same) { found = { kind: 'html', url: g.url, buf: g.buf, why: c.why }; break; }
      // follow the page's own way to the paper: meta tags first, then links that say PDF / full text / download
      const abs = x => { try { return new URL(x.replace(/&amp;/g, '&'), page).href; } catch { return null; } };
      if (same || c.why.startsWith('the DOI')) {
        if (refresh) add(abs(refresh), 'the page forwards here', true);
        if (ftMeta) add(abs(ftMeta), 'full text named by the page', true);
        if (pdfMeta) add(abs(pdfMeta), 'PDF named by the page', true);
        const links = [];
        for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) {
          const href = abs(m[1]); if (!href || !/^https?:/.test(href)) continue;
          let hn; try { hn = new URL(href).hostname.toLowerCase(); } catch { continue; }
          if (!(baseOf(hn) === baseOf(page.hostname.toLowerCase()) || okBases.has(baseOf(hn)))) continue;
          const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          if (/supplement|appendix|figure|table s\d|citation|\.ris|bibtex|endnote|license|instructions|template/i.test(href + ' ' + label)) continue;
          let s = 0;
          if (/\.pdf(\?|$)/i.test(href)) s += 3; if (/\/(pdf|pdfdirect|epdf|download)(\/|$|\?)/i.test(href)) s += 2; if (/viewcontent\.cgi|\/article\/download\//i.test(href)) s += 2;
          if (/\bpdf\b/i.test(label)) s += 2; if (/full[\s-]?text|download( article)?|read (the )?article/i.test(label)) s += 1;
          const idn = (page.pathname.match(/\d{3,}/g) || []); if (idn.some(n => href.includes(n))) s += 2;
          if (s >= 3) links.push([s, href]);
        }
        links.sort((a, b) => b[0] - a[0]);
        for (const [, href] of links.slice(0, 3).reverse()) add(href, 'link on the article page', true);
      }
      tried.push({ url: g.url, why: c.why, result: !same ? 'a different page (the title does not match)' : paraWords < 400 ? 'no article text (a moved or landing page)' : 'the abstract page, not the full paper' });
    }
    const oaInfo = { isOa: w?.open_access?.is_oa ?? null, status: w?.open_access?.oa_status || '', licence };
    if (!found) {
      const out = new Response(JSON.stringify({ found: false, title, ...oaInfo, tried: tried.slice(0, 12), landing: 'https://doi.org/' + doi }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } });
      try { ctx?.waitUntil?.(cache.put(ckey, new Response(out.clone().body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=43200' } }))); } catch { }
      return out;
    }
    const hdr = { 'Content-Type': found.kind === 'pdf' ? 'application/pdf' : 'text/html; charset=utf-8', 'X-Final-URL': found.url, 'X-Fulltext-Kind': found.kind, 'X-Fulltext-Via': encodeURIComponent(found.why), 'X-Licence': licence, 'X-OA-Status': oaInfo.status, 'Access-Control-Expose-Headers': 'X-Final-URL, X-Fulltext-Kind, X-Fulltext-Via, X-Licence, X-OA-Status, X-Evidara-Cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'public, max-age=3600' };
    try { ctx?.waitUntil?.(cache.put(ckey, new Response(found.buf.slice(0), { headers: { ...hdr, 'Cache-Control': 'public, max-age=604800' } }))); } catch { }
    return new Response(found.buf, { headers: hdr });
  }
  // Figure image proxy for the validator's image-integrity screen. The PMC Open Access S3 archive serves figures for
  // display but sends no CORS headers, so the browser cannot read their pixels (forensics need pixel access). This
  // fetches the bytes server-side and returns them same-origin. Strict allow-list to the PMC OA bucket + image paths
  // only (no SSRF), no sign-in needed (public figures), IP rate-limited, edge-cached a day. Public figures only.
  if (p === '/figproxy' && M === 'GET') {
    let target; try { target = new URL(url.searchParams.get('src') || ''); } catch { fail(400, 'Bad figure address'); }
    if (target.protocol !== 'https:' || target.hostname.toLowerCase() !== 'pmc-oa-opendata.s3.amazonaws.com' ||
      !/^\/PMC\d+\.\d+\/[A-Za-z0-9._-]+\.(jpe?g|png|gif|webp)$/i.test(target.pathname)) fail(400, 'Only public PMC Open Access figure images can be loaded');
    const cache = caches.default, ckey = new Request(target.href);
    const cached = await cache.match(ckey);
    if (cached) { const r = new Response(cached.body, cached); r.headers.set('X-Evidara-Cache', 'hit'); return r; }
    if (await bump(env.DB, now().slice(0, 10), 'figproxy:ip:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.FIGPROXY_PER_IP || 800)) === null) fail(429, 'Daily figure limit reached for this network. It refreshes at 05:30 IST.');
    let r; try { r = await fetch(target.href, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EvidaraValidator/1.0; +https://inzy0.github.io/EviDara/)', 'Accept': 'image/*,*/*;q=0.8' }, signal: AbortSignal.timeout(20000) }); }
    catch (e) { fail(502, u?.admin ? 'Could not load the figure image: ' + String(e?.message || e).slice(0, 140) : 'Could not load the figure image'); }
    // SSRF belt-and-braces: if the fetch was redirected, it must have stayed on the same allow-listed host.
    try { if (new URL(r.url).hostname.toLowerCase() !== 'pmc-oa-opendata.s3.amazonaws.com') fail(502, 'Figure request was redirected off the archive'); } catch { }
    if (!r.ok) fail(502, `The figure archive answered HTTP ${r.status}`);
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 12 * 1048576) fail(413, 'Figure image larger than 12 MB');
    // The S3 archive serves figures as binary/octet-stream, so set the image MIME from the (already-validated) extension.
    const ext = (target.pathname.toLowerCase().match(/\.(jpe?g|png|gif|webp)$/) || [, 'jpg'])[1];
    const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    const resp = new Response(buf, { headers: { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
    try { ctx?.waitUntil?.(cache.put(ckey, resp.clone())); } catch { /* cache optional */ }
    return resp;
  }
  if (p === '/ai/usage' && M === 'GET') {
    needPerm(u, 'admins', 'members');
    const rows = (await env.DB.prepare(`SELECT substr(at,1,10) AS day, COUNT(*) AS answers, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout FROM ai_cache GROUP BY day ORDER BY day DESC LIMIT 30`).all()).results;
    return { days: rows, standard: env.CLAUDE_MODEL || 'claude-sonnet-5-5', deep: env.CLAUDE_DEEP_MODEL || 'claude-opus-5-5', perUser: Number(env.AI_PER_USER || 10), deepPerUser: Number(env.AI_DEEP_PER_USER || 3), global: Number(env.AI_GLOBAL || 300) };
  }

  // AI image
  if (p === '/image' && M === 'POST') {
    const b = await body(12000);
    const prompt = clip(b.prompt, 2000).trim();
    if (prompt.length < 20) fail(400, 'Prompt too short');
    if (BLOCK.test(prompt.split(/strictly no|no text,/i)[0])) fail(400, 'This prompt is not allowed on Evidara');
    const day = now().slice(0, 10);
    const who = u ? 'u:' + u.id : 'c:' + clip(req.headers.get('X-Evidara-Client') || 'anon', 80);
    const perUser = Number(u ? env.DAILY_PER_USER || 20 : env.DAILY_PER_CLIENT || 5);
    // Admins generate without limits; members and signed-out users keep the daily caps.
    let n = 0;
    if (!u?.admin) {
      n = await bump(env.DB, day, 'ai:' + who, perUser); if (n === null) fail(429, `Daily limit of ${perUser} AI images reached. It refreshes at 05:30 IST.${u ? '' : ' Sign in for more.'}`);
      if (await bump(env.DB, day, 'ai:ip:' + (req.headers.get('CF-Connecting-IP') || 'local'), Number(env.DAILY_PER_IP || 40)) === null) fail(429, 'Daily image limit reached for this network.');
      if (await bump(env.DB, day, 'ai:global', Number(env.DAILY_GLOBAL || 400)) === null) fail(429, 'Evidara has used today\'s free image budget. It refreshes at 05:30 IST.');
    }
    if (env.MOCK_AI === '1') return { image: MOCK_PNG, mime: 'image/png', model: 'mock (local test)', left: u?.admin ? 'unlimited' : perUser - n };
    // HD: Leonardo Lucid Origin on Workers AI, at the format's own shape (counts more of the free allowance, so fewer per day).
    if (b.quality === 'hd') {
      const dims = { '9:16': [864, 1536], '16:9': [1536, 864], '4:5': [1024, 1280], '1:1': [1216, 1216] }[b.aspect] || [1216, 1216];
      if (!u?.admin && await bump(env.DB, day, 'aihd:' + who, Number(env.HD_PER_USER || 8)) === null) fail(429, `Daily limit of ${env.HD_PER_USER || 8} HD images reached. Standard images still work.`);
      try {
        const out = await env.AI.run('@cf/leonardo/lucid-origin', { prompt, width: dims[0], height: dims[1], num_steps: Math.max(10, Number(env.HD_STEPS || 22)), guidance: 4.5 });
        let image = out?.image;
        if (!image && out) { const buf = new Uint8Array(await new Response(out).arrayBuffer()); let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); image = btoa(bin); }
        if (!image) throw new Error('none');
        return { image, mime: image.startsWith('iVBOR') ? 'image/png' : 'image/jpeg', model: 'Leonardo Lucid Origin HD (Workers AI)', left: u?.admin ? 'unlimited' : perUser - n };
      } catch (e) { if (ALLOWANCE(e)) allowanceFail(); fail(502, 'The HD image model is busy. Try again, or use Standard quality.'); }
    }
    try {
      const out = await env.AI.run(MODEL, { prompt, steps: Number(env.STEPS || 6) });
      if (!out?.image) throw new Error('none');
      return { image: out.image, mime: 'image/jpeg', model: 'FLUX.1 schnell (Workers AI)', left: u?.admin ? 'unlimited' : perUser - n };
    } catch (e) { if (ALLOWANCE(e)) allowanceFail(); fail(502, 'The image model is busy. Try again in a moment.'); }
  }
  fail(404, 'Not found');
}

/* ===========================================================================
   DAILY RESEARCH BRIEF  — a cited, auto-generated sports-science digest.
   Truth rules (hard): every finding is quoted from a REAL Europe PMC study
   abstract and links to its source; no fact is invented. "Evidara's take" is
   clearly labelled editorial opinion from a free open-weight AI, based only on
   those abstracts, never presented as a research finding. Runs fully on free
   Cloudflare (D1 + Workers AI + R2), scheduled by a Cron Trigger. No owner
   machine, no paid keys, no Meridian/PARALLED model.
   =========================================================================== */

// ~4 days per topic, then the whole set is reshuffled. 24 topics across the
// three divisions: sports physiotherapy, sports performance, technique/learning.
// Each topic: a focused Europe PMC query (ranked by relevance, recent window) and a
// `kw` guard — a paper is only used if its title/abstract contains one of these terms,
// so a loosely-matching but off-topic study never lands in the digest.
const BRIEF_TOPICS = [
  { div: 'Sports physiotherapy', slug: 'acl-rehab', title: 'ACL reconstruction rehabilitation & return to sport', q: '("anterior cruciate ligament" AND (rehabilitation OR "return to sport" OR reconstruction))', kw: ['anterior cruciate', 'acl'] },
  { div: 'Sports physiotherapy', slug: 'hamstring-injury', title: 'Hamstring strain injury: prevention & rehab', q: '(hamstring AND (injury OR strain) AND (prevention OR rehabilitation OR "return to"))', kw: ['hamstring'] },
  { div: 'Sports physiotherapy', slug: 'ankle-sprain', title: 'Lateral ankle sprain management', q: '("ankle sprain" OR "ankle instability")', kw: ['ankle sprain', 'ankle instability'] },
  { div: 'Sports physiotherapy', slug: 'tendinopathy-loading', title: 'Tendinopathy & progressive loading', q: '(tendinopathy AND (loading OR exercise OR eccentric OR rehabilitation))', kw: ['tendinopathy', 'tendinopathies', 'tendinosis', 'tendon'] },
  { div: 'Sports physiotherapy', slug: 'concussion-sport', title: 'Sport-related concussion & return to play', q: '("sport-related concussion" OR ("concussion" AND ("return to play" OR sport OR athlete)))', kw: ['concussion'] },
  { div: 'Sports physiotherapy', slug: 'low-back-athlete', title: 'Low back pain in athletes', q: '("low back pain" AND (athlete OR sport OR exercise))', kw: ['low back', 'lumbar'] },
  { div: 'Sports physiotherapy', slug: 'overhead-shoulder', title: 'The overhead athlete\u2019s shoulder', q: '(shoulder AND (overhead OR throwing) AND (athlete OR injury OR rehabilitation OR pain))', kw: ['shoulder'] },
  { div: 'Sports physiotherapy', slug: 'warmup-prevention', title: 'Neuromuscular warm-up & injury prevention', q: '(("neuromuscular training" OR "warm-up" OR "warm up") AND "injury prevention")', kw: ['injury prevention', 'warm-up', 'warm up', 'neuromuscular'] },
  { div: 'Sports performance', slug: 'resistance-training', title: 'Resistance training for athletic performance', q: '(("resistance training" OR "strength training") AND (performance OR strength) AND (athlete OR sport))', kw: ['resistance training', 'strength training'] },
  { div: 'Sports performance', slug: 'plyometrics', title: 'Plyometric training & power', q: '("plyometric training" OR "plyometrics" OR "stretch-shortening" OR "drop jump")', kw: ['plyometric', 'stretch-shortening', 'drop jump', 'jump training'] },
  { div: 'Sports performance', slug: 'velocity-based', title: 'Velocity-based resistance training', q: '("velocity-based training" OR ("velocity based" AND "resistance training"))', kw: ['velocity-based', 'velocity based'] },
  { div: 'Sports performance', slug: 'sprint-mechanics', title: 'Sprint performance & acceleration', q: '(sprint AND (performance OR acceleration OR mechanics OR kinematics))', kw: ['sprint'] },
  { div: 'Sports performance', slug: 'hiit-endurance', title: 'High-intensity interval training & endurance', q: '(("high-intensity interval training" OR HIIT) AND (endurance OR VO2 OR aerobic))', kw: ['interval training', 'hiit'] },
  { div: 'Sports performance', slug: 'recovery', title: 'Recovery strategies for athletes', q: '((recovery AND (athlete OR sport OR exercise)) AND (sleep OR "cold water immersion" OR compression OR "active recovery"))', kw: ['recovery'] },
  { div: 'Sports performance', slug: 'sports-nutrition', title: 'Sports nutrition & performance', q: '("sports nutrition" OR ((nutrition OR supplementation OR "dietary") AND (athlete OR "exercise performance" OR endurance)))', kw: ['nutrition', 'supplementation', 'dietary', 'carbohydrate', 'protein'] },
  { div: 'Sports performance', slug: 'load-monitoring', title: 'Training load monitoring & injury risk', q: '(("training load" OR workload) AND (monitoring OR injury OR performance))', kw: ['training load', 'workload', 'load monitoring'] },
  { div: 'Sports performance', slug: 'force-development', title: 'Rate of force development', q: '("rate of force development")', kw: ['rate of force development', 'rfd'] },
  { div: 'Technique & learning', slug: 'motor-learning', title: 'Motor learning & skill acquisition', q: '(("motor learning" OR "skill acquisition") AND (motor OR movement OR sport OR performance))', kw: ['motor learning', 'skill acquisition', 'motor skill'] },
  { div: 'Technique & learning', slug: 'attentional-focus', title: 'Attentional focus & performance', q: '(("attentional focus" OR "external focus" OR "focus of attention") AND (motor OR performance OR learning OR movement))', kw: ['attentional focus', 'external focus', 'focus of attention'] },
  { div: 'Technique & learning', slug: 'running-gait', title: 'Running gait retraining', q: '(running AND (gait OR biomechanics) AND (retraining OR technique OR injury OR kinematics))', kw: ['gait', 'running'] },
  { div: 'Technique & learning', slug: 'jump-landing', title: 'Jump-landing mechanics', q: '(("jump landing" OR "landing mechanics" OR "drop landing") AND (technique OR biomechanics OR injury OR kinematics))', kw: ['landing'] },
  { div: 'Technique & learning', slug: 'throwing-biomechanics', title: 'Throwing biomechanics', q: '((throwing OR pitching) AND (biomechanics OR kinematics OR kinetics))', kw: ['throwing', 'pitching'] },
  { div: 'Technique & learning', slug: 'practice-design', title: 'Practice design & motor skill', q: '(("contextual interference" OR "variable practice" OR "practice schedule" OR "practice design") AND (motor OR skill OR learning))', kw: ['contextual interference', 'practice schedule', 'variable practice', 'practice design'] },
  { div: 'Technique & learning', slug: 'feedback-coaching', title: 'Feedback & coaching for skill', q: '((feedback OR "knowledge of results") AND ("motor learning" OR "skill acquisition" OR coaching OR technique))', kw: ['feedback', 'knowledge of results'] },
  // --- more sports physiotherapy ---
  { div: 'Sports physiotherapy', slug: 'groin-pain', title: 'Groin pain in athletes', q: '(("groin pain" OR adductor OR "athletic pubalgia") AND (athlete OR sport OR football OR soccer))', kw: ['groin', 'adductor', 'pubalgia'] },
  { div: 'Sports physiotherapy', slug: 'patellofemoral', title: 'Patellofemoral pain', q: '("patellofemoral pain" AND (rehabilitation OR exercise OR running OR management))', kw: ['patellofemoral'] },
  { div: 'Sports physiotherapy', slug: 'injury-epidemiology', title: 'Injury epidemiology & surveillance', q: '(("injury epidemiology" OR "injury surveillance" OR "injury incidence") AND (sport OR athlete))', kw: ['epidemiolog', 'surveillance', 'incidence'] },
  // --- sports medicine & surgery ---
  { div: 'Sports medicine & surgery', slug: 'acl-graft', title: 'ACL reconstruction: graft choice & outcomes', q: '("anterior cruciate ligament reconstruction" AND (graft OR "bone-patellar" OR hamstring OR quadriceps OR outcome))', kw: ['anterior cruciate', 'acl reconstruction'] },
  { div: 'Sports medicine & surgery', slug: 'meniscus-surgery', title: 'Meniscus injury: repair vs resection', q: '(("meniscus" OR meniscal) AND (repair OR meniscectomy OR tear) AND (knee OR sport OR outcome))', kw: ['meniscus', 'meniscal'] },
  { div: 'Sports medicine & surgery', slug: 'rotator-cuff-repair', title: 'Rotator cuff repair & outcomes', q: '("rotator cuff" AND (repair OR surgery OR tear) AND (outcome OR rehabilitation OR shoulder))', kw: ['rotator cuff'] },
  { div: 'Sports medicine & surgery', slug: 'cartilage-repair', title: 'Articular cartilage repair in athletes', q: '(("articular cartilage" OR osteochondral OR "cartilage repair") AND (repair OR restoration OR knee OR athlete))', kw: ['cartilage', 'osteochondral'] },
  { div: 'Sports medicine & surgery', slug: 'stress-fracture', title: 'Bone stress injuries in athletes', q: '(("stress fracture" OR "bone stress injury") AND (athlete OR sport OR runner OR military))', kw: ['stress fracture', 'bone stress'] },
  { div: 'Sports medicine & surgery', slug: 'achilles-rupture', title: 'Achilles tendon rupture management', q: '("achilles" AND (rupture OR tendon) AND (surgical OR management OR "return to sport" OR rehabilitation))', kw: ['achilles'] },
  { div: 'Sports medicine & surgery', slug: 'return-to-sport-surgery', title: 'Return to sport after surgery', q: '("return to sport" AND (surgery OR reconstruction OR operative OR postoperative))', kw: ['return to sport', 'return to play'] },
  { div: 'Sports medicine & surgery', slug: 'female-athlete', title: 'Female athlete health & performance', q: '(("female athlete" OR "female athletes" OR "menstrual cycle") AND (performance OR injury OR health OR training))', kw: ['female athlete', 'menstrual'] },
  // --- biomechanics ---
  { div: 'Biomechanics', slug: 'grf-biomechanics', title: 'Ground reaction forces & movement', q: '("ground reaction force" AND (running OR jumping OR landing OR gait OR walking))', kw: ['ground reaction force'] },
  { div: 'Biomechanics', slug: 'muscle-tendon-mechanics', title: 'Muscle\u2013tendon mechanics & stiffness', q: '(("tendon stiffness" OR "muscle-tendon" OR fascicle OR "muscle architecture") AND (mechanics OR stiffness OR performance OR force))', kw: ['tendon stiffness', 'muscle-tendon', 'fascicle', 'muscle architecture'] },
  { div: 'Biomechanics', slug: 'cutting-change-direction', title: 'Change-of-direction mechanics', q: '(("change of direction" OR "cutting manoeuvre" OR "cutting maneuver" OR sidestep) AND (biomechanics OR performance OR injury OR kinetics))', kw: ['change of direction', 'cutting', 'sidestep'] },
  { div: 'Biomechanics', slug: 'swimming-biomechanics', title: 'Swimming biomechanics', q: '(swimming AND (biomechanics OR technique OR propulsion OR kinematics OR stroke))', kw: ['swimming'] },
  { div: 'Biomechanics', slug: 'cycling-biomechanics', title: 'Cycling biomechanics & power', q: '(cycling AND (biomechanics OR "power output" OR pedalling OR pedaling OR economy))', kw: ['cycling'] },
  // --- sports technology & health tech ---
  { div: 'Sports technology', slug: 'wearables-monitoring', title: 'Wearables & athlete monitoring', q: '(("wearable" OR "GPS" OR accelerometer OR "inertial measurement") AND (athlete OR "training load" OR performance OR monitoring))', kw: ['wearable', 'gps', 'accelerometer', 'inertial'] },
  { div: 'Sports technology', slug: 'ai-sports-med', title: 'Machine learning in sports medicine', q: '(("machine learning" OR "artificial intelligence" OR "deep learning") AND (sport OR athlete OR injury OR rehabilitation OR performance))', kw: ['machine learning', 'artificial intelligence', 'deep learning'] },
  { div: 'Sports technology', slug: 'markerless-motion-capture', title: 'Markerless motion capture', q: '(("markerless" OR "pose estimation" OR "computer vision") AND (motion OR gait OR biomechanics OR sport OR movement))', kw: ['markerless', 'pose estimation', 'computer vision'] },
  { div: 'Sports technology', slug: 'telerehab', title: 'Tele-rehabilitation & digital physio', q: '(("telerehabilitation" OR "tele-rehabilitation" OR "digital health" OR "mobile health") AND (physiotherapy OR rehabilitation OR exercise OR musculoskeletal))', kw: ['telerehab', 'tele-rehab', 'digital health', 'mobile health'] },
  // --- nutrition & supplements ---
  { div: 'Nutrition & supplements', slug: 'protein-recovery', title: 'Protein intake & muscle recovery', q: '(("protein intake" OR "protein supplementation" OR "dietary protein") AND (muscle OR recovery OR hypertrophy OR athlete OR resistance))', kw: ['protein'] },
  { div: 'Nutrition & supplements', slug: 'creatine', title: 'Creatine supplementation', q: '("creatine" AND (supplementation OR performance OR strength OR muscle OR exercise))', kw: ['creatine'] },
  { div: 'Nutrition & supplements', slug: 'caffeine-ergogenic', title: 'Caffeine & ergogenic aids', q: '((caffeine OR "ergogenic aid") AND (performance OR exercise OR endurance OR strength))', kw: ['caffeine', 'ergogenic'] },
  { div: 'Nutrition & supplements', slug: 'carbohydrate-endurance', title: 'Carbohydrate & endurance fuelling', q: '(("carbohydrate" OR glycogen OR "carbohydrate ingestion") AND (endurance OR performance OR exercise OR cycling))', kw: ['carbohydrate', 'glycogen'] },
  { div: 'Nutrition & supplements', slug: 'hydration', title: 'Hydration & performance', q: '((hydration OR dehydration OR "fluid balance") AND (performance OR exercise OR athlete OR endurance))', kw: ['hydration', 'dehydration', 'fluid'] },
  { div: 'Nutrition & supplements', slug: 'nitrate-beetroot', title: 'Dietary nitrate (beetroot)', q: '(("dietary nitrate" OR beetroot OR "nitric oxide") AND (performance OR exercise OR endurance OR oxygen))', kw: ['nitrate', 'beetroot'] },
  { div: 'Nutrition & supplements', slug: 'red-s', title: 'Relative energy deficiency (RED-S)', q: '(("relative energy deficiency" OR "RED-S" OR "low energy availability") AND (athlete OR sport OR performance OR health))', kw: ['energy deficiency', 'energy availability', 'red-s'] },
  // --- sports psychology ---
  { div: 'Sports psychology', slug: 'sport-anxiety', title: 'Anxiety & athletic performance', q: '(("competitive anxiety" OR "sport anxiety" OR "performance anxiety") AND (athlete OR sport OR performance))', kw: ['anxiety'] },
  { div: 'Sports psychology', slug: 'mental-imagery', title: 'Mental imagery & visualisation', q: '(("mental imagery" OR "motor imagery" OR visualisation OR visualization) AND (sport OR athlete OR performance OR skill OR motor))', kw: ['imagery', 'visualis', 'visualiz'] },
  { div: 'Sports psychology', slug: 'mental-toughness', title: 'Mental toughness & resilience', q: '(("mental toughness" OR "psychological resilience" OR grit) AND (athlete OR sport OR performance))', kw: ['mental toughness', 'resilience', 'grit'] },
  { div: 'Sports psychology', slug: 'athlete-mental-health', title: 'Athlete mental health', q: '(("mental health" OR depression OR wellbeing) AND (athlete OR "elite sport" OR "professional sport"))', kw: ['mental health', 'depression', 'wellbeing'] },
  { div: 'Sports psychology', slug: 'motivation-goal', title: 'Motivation & goal-setting', q: '(("goal setting" OR motivation OR "self-efficacy" OR "self-determination") AND (sport OR athlete OR performance OR exercise))', kw: ['goal setting', 'motivation', 'self-efficacy', 'self-determination'] },
  { div: 'Sports psychology', slug: 'flow-focus', title: 'Flow states & concentration', q: '(("flow state" OR "flow experience" OR concentration OR mindfulness) AND (sport OR athlete OR performance))', kw: ['flow', 'concentration', 'mindfulness'] },
  // --- sport-specific performance & drills ---
  { div: 'Sport-specific & drills', slug: 'small-sided-games', title: 'Small-sided games & conditioning', q: '("small-sided games" AND (football OR soccer OR conditioning OR training OR physiological))', kw: ['small-sided'] },
  { div: 'Sport-specific & drills', slug: 'agility-training', title: 'Agility & reactive drills', q: '((agility OR "reactive agility") AND (training OR drill OR "change of direction") AND (sport OR athlete OR performance))', kw: ['agility'] },
  { div: 'Sport-specific & drills', slug: 'repeated-sprint', title: 'Repeated-sprint ability', q: '(("repeated sprint" OR "repeated-sprint ability") AND (training OR performance OR "team sport" OR fatigue))', kw: ['repeated sprint', 'repeated-sprint'] },
  { div: 'Sport-specific & drills', slug: 'basketball-performance', title: 'Basketball demands & performance', q: '(basketball AND (performance OR demands OR physical OR training OR jump))', kw: ['basketball'] },
  { div: 'Sport-specific & drills', slug: 'tennis-performance', title: 'Tennis performance & technique', q: '(tennis AND (performance OR serve OR technique OR biomechanics OR match))', kw: ['tennis'] },
  { div: 'Sport-specific & drills', slug: 'football-match-demands', title: 'Football match running demands', q: '(("football" OR soccer) AND ("match demands" OR "running demands" OR "high-speed running" OR "match performance"))', kw: ['football', 'soccer'] },
  { div: 'Sport-specific & drills', slug: 'periodization', title: 'Periodisation & training design', q: '((periodization OR periodisation OR "block periodization" OR "training periodization") AND (strength OR performance OR athlete OR endurance))', kw: ['periodization', 'periodisation'] },
  // --- more sports performance ---
  { div: 'Sports performance', slug: 'heat-altitude', title: 'Heat & altitude training', q: '(("heat acclimatization" OR "heat acclimation" OR "altitude training" OR "hypoxic training") AND (performance OR athlete OR endurance))', kw: ['heat accl', 'altitude', 'hypoxic'] },
  { div: 'Sports performance', slug: 'blood-flow-restriction', title: 'Blood-flow restriction training', q: '(("blood flow restriction" OR "occlusion training" OR kaatsu) AND (training OR muscle OR strength OR rehabilitation))', kw: ['blood flow restriction', 'occlusion', 'kaatsu'] },
  { div: 'Sports performance', slug: 'sleep-athlete', title: 'Sleep & athletic performance', q: '((sleep OR "sleep extension" OR "sleep deprivation") AND (athlete OR sport OR performance OR recovery))', kw: ['sleep'] },
  { div: 'Sports performance', slug: 'youth-athlete', title: 'Youth athlete development', q: '(("youth athlete" OR "long-term athlete development" OR adolescent OR "young athletes") AND (training OR sport OR development OR maturation))', kw: ['youth', 'adolescent', 'long-term athlete', 'young athlete'] },
  // --- para-sport & adaptive ---
  { div: 'Para-sport & adaptive', slug: 'para-sport-performance', title: 'Para-sport performance & classification', q: '(("para-athlete" OR paralympic OR parasport OR "para sport" OR "wheelchair sport") AND (performance OR classification OR training OR injury))', kw: ['paralympic', 'para-athlete', 'para athlete', 'parasport', 'wheelchair'] },
  { div: 'Para-sport & adaptive', slug: 'wheelchair-athletics', title: 'Wheelchair sport & propulsion', q: '(("wheelchair racing" OR "wheelchair propulsion" OR "wheelchair basketball" OR "wheelchair rugby") AND (performance OR biomechanics OR injury OR training))', kw: ['wheelchair'] },
  { div: 'Para-sport & adaptive', slug: 'amputee-prosthetics-sport', title: 'Amputee & prosthetic sport', q: '(("amputee" OR prosthesis OR "running-specific prosthesis" OR "prosthetic limb") AND (sport OR athlete OR running OR performance))', kw: ['amputee', 'prosth', 'blade'] },
  { div: 'Para-sport & adaptive', slug: 'spinal-cord-athlete', title: 'Spinal cord injury & athletic performance', q: '("spinal cord injury" AND (exercise OR athlete OR sport OR wheelchair OR performance))', kw: ['spinal cord'] },
  // --- individual sports ---
  { div: 'Individual sports', slug: 'golf-performance', title: 'Golf swing & performance', q: '(golf AND (swing OR biomechanics OR performance OR clubhead OR injury))', kw: ['golf'] },
  { div: 'Individual sports', slug: 'combat-sports', title: 'Combat sports performance & injury', q: '(("combat sport" OR judo OR boxing OR "mixed martial arts" OR taekwondo OR wrestling OR karate) AND (performance OR injury OR weight OR training))', kw: ['combat sport', 'judo', 'boxing', 'martial arts', 'mma', 'taekwondo', 'wrestling', 'karate'] },
  { div: 'Individual sports', slug: 'weight-making-combat', title: 'Rapid weight loss in combat sports', q: '(("rapid weight loss" OR "weight making" OR "weight cutting") AND (combat OR judo OR boxing OR wrestling OR "mixed martial arts" OR athlete))', kw: ['weight loss', 'weight cutting', 'weight making'] },
  { div: 'Individual sports', slug: 'running-distance', title: 'Distance running performance & economy', q: '(("distance running" OR marathon OR "running economy") AND (performance OR training OR economy OR physiology))', kw: ['running economy', 'marathon', 'distance running'] },
  { div: 'Individual sports', slug: 'athletics-jumps-throws', title: 'Track & field jumps and throws', q: '(("track and field" OR "long jump" OR "high jump" OR "shot put" OR javelin OR "pole vault") AND (biomechanics OR performance OR technique))', kw: ['long jump', 'high jump', 'shot put', 'javelin', 'pole vault', 'track and field'] },
  { div: 'Individual sports', slug: 'weightlifting-technique', title: 'Olympic weightlifting technique', q: '(("weightlifting" OR snatch OR "clean and jerk" OR "olympic lifting") AND (technique OR biomechanics OR performance OR injury))', kw: ['weightlifting', 'snatch', 'clean and jerk'] },
  { div: 'Individual sports', slug: 'gymnastics', title: 'Gymnastics performance & injury', q: '(gymnastics AND (performance OR injury OR biomechanics OR training))', kw: ['gymnast'] },
  { div: 'Individual sports', slug: 'rowing', title: 'Rowing performance & biomechanics', q: '(rowing AND (performance OR biomechanics OR ergometer OR technique OR physiology))', kw: ['rowing'] },
  { div: 'Individual sports', slug: 'climbing', title: 'Sport climbing performance', q: '(("sport climbing" OR bouldering OR "rock climbing") AND (performance OR finger OR injury OR training))', kw: ['climbing', 'bouldering'] },
  // --- extreme & action sports (incl. high-risk) ---
  { div: 'Extreme & action sports', slug: 'surfing', title: 'Surfing performance & injury', q: '(surfing AND (performance OR injury OR biomechanics OR paddling))', kw: ['surf'] },
  { div: 'Extreme & action sports', slug: 'skateboarding', title: 'Skateboarding injury & biomechanics', q: '(skateboarding AND (injury OR biomechanics OR performance OR epidemiology))', kw: ['skateboard'] },
  { div: 'Extreme & action sports', slug: 'mountain-biking', title: 'Mountain biking performance & injury', q: '(("mountain biking" OR "mountain bike") AND (injury OR performance OR physiology OR downhill))', kw: ['mountain bik'] },
  { div: 'Extreme & action sports', slug: 'bmx', title: 'BMX cycling performance', q: '(BMX AND (performance OR start OR sprint OR injury OR biomechanics))', kw: ['bmx'] },
  { div: 'Extreme & action sports', slug: 'parkour', title: 'Parkour & freerunning biomechanics', q: '((parkour OR freerunning OR "free running") AND (biomechanics OR landing OR injury OR performance))', kw: ['parkour', 'freerunning', 'free running'] },
  { div: 'Extreme & action sports', slug: 'freediving', title: 'Freediving & breath-hold physiology', q: '(("freediving" OR "breath-hold diving" OR "apnea diving") AND (physiology OR performance OR hypoxia OR safety))', kw: ['freediving', 'breath-hold', 'apnea'] },
  { div: 'Extreme & action sports', slug: 'equestrian', title: 'Equestrian performance & injury', q: '(equestrian AND (performance OR injury OR rider OR biomechanics))', kw: ['equestrian'] },
  { div: 'Extreme & action sports', slug: 'motorsport', title: 'Motorsport driver demands', q: '((motorsport OR "motor racing" OR "race driver" OR "formula one") AND (physiology OR neck OR performance OR injury))', kw: ['motorsport', 'motor racing', 'race driver', 'formula'] },
  // --- winter sports ---
  { div: 'Winter sports', slug: 'alpine-skiing', title: 'Alpine skiing performance & injury', q: '(("alpine skiing" OR "downhill skiing") AND (performance OR injury OR biomechanics OR knee))', kw: ['alpine ski', 'downhill ski'] },
  { div: 'Winter sports', slug: 'snowboarding', title: 'Snowboarding injury & performance', q: '(snowboarding AND (injury OR performance OR biomechanics OR epidemiology))', kw: ['snowboard'] },
  { div: 'Winter sports', slug: 'cross-country-skiing', title: 'Cross-country skiing physiology', q: '(("cross-country skiing" OR "nordic skiing") AND (performance OR physiology OR VO2 OR technique))', kw: ['cross-country ski', 'nordic ski', 'cross country ski'] },
  { div: 'Winter sports', slug: 'ice-hockey', title: 'Ice hockey performance & injury', q: '("ice hockey" AND (performance OR injury OR skating OR concussion))', kw: ['ice hockey'] },
  { div: 'Winter sports', slug: 'figure-skating', title: 'Figure skating biomechanics & injury', q: '("figure skating" AND (injury OR biomechanics OR jump OR performance))', kw: ['figure skating'] },
  { div: 'Winter sports', slug: 'speed-skating', title: 'Speed skating performance', q: '("speed skating" AND (performance OR biomechanics OR physiology OR technique))', kw: ['speed skating'] },
  // --- team & field sports ---
  { div: 'Team & field sports', slug: 'rugby', title: 'Rugby collisions, performance & injury', q: '(rugby AND (performance OR injury OR collision OR concussion OR tackling))', kw: ['rugby'] },
  { div: 'Team & field sports', slug: 'volleyball', title: 'Volleyball performance & injury', q: '(volleyball AND (performance OR injury OR jump OR spike OR shoulder))', kw: ['volleyball'] },
  { div: 'Team & field sports', slug: 'cricket', title: 'Cricket: fast bowling & injury', q: '(cricket AND (bowling OR "fast bowler" OR batting OR injury OR biomechanics))', kw: ['cricket'] },
  { div: 'Team & field sports', slug: 'field-hockey', title: 'Field hockey performance & injury', q: '("field hockey" AND (performance OR injury OR physical OR demands))', kw: ['field hockey'] },
  { div: 'Team & field sports', slug: 'baseball', title: 'Baseball pitching & arm injury', q: '(baseball AND (pitching OR elbow OR shoulder OR injury OR biomechanics))', kw: ['baseball'] },
  { div: 'Team & field sports', slug: 'handball', title: 'Handball performance & injury', q: '(handball AND (performance OR injury OR throwing OR shoulder))', kw: ['handball'] },
  // --- racquet & precision sports ---
  { div: 'Racquet & precision sports', slug: 'badminton', title: 'Badminton performance & injury', q: '(badminton AND (performance OR injury OR biomechanics OR lunge))', kw: ['badminton'] },
  { div: 'Racquet & precision sports', slug: 'squash', title: 'Squash performance & injury', q: '(squash AND (performance OR injury OR physiology OR demands))', kw: ['squash'] },
  { div: 'Racquet & precision sports', slug: 'table-tennis', title: 'Table tennis performance', q: '(("table tennis" OR "ping pong") AND (performance OR biomechanics OR training OR skill))', kw: ['table tennis', 'ping pong'] },
  { div: 'Racquet & precision sports', slug: 'archery-shooting', title: 'Archery & shooting steadiness', q: '((archery OR "rifle shooting" OR "pistol shooting") AND (performance OR steadiness OR technique OR postural))', kw: ['archery', 'shooting'] },
  // --- endurance & multisport ---
  { div: 'Endurance & multisport', slug: 'triathlon', title: 'Triathlon performance & demands', q: '(triathlon AND (performance OR training OR physiology OR transition))', kw: ['triathlon'] },
  { div: 'Endurance & multisport', slug: 'ultra-endurance', title: 'Ultra-endurance physiology', q: '(("ultra-endurance" OR ultramarathon OR "ultra running" OR "ultra-marathon") AND (performance OR physiology OR fatigue OR nutrition))', kw: ['ultra'] },
];

// Deterministic PRNG + Fisher-Yates so the topic order is stable for a given cycle
// (same input -> same plan) but reshuffles each full pass through the list.
function briefRng(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function briefOrder(n, seed) { const r = briefRng(seed >>> 0); const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const BRIEF_BLOCK = 1; // days per topic — 1 = a brand-new topic every day (block advances daily)
function briefPlan(dateStr) {
  const EPOCH = Date.UTC(2026, 0, 1);
  const d = Date.parse(dateStr + 'T00:00:00Z');
  const day = Math.floor((d - EPOCH) / 86400000);
  const n = BRIEF_TOPICS.length;
  const blockIndex = Math.floor(day / BRIEF_BLOCK);
  const dayInBlock = ((day % BRIEF_BLOCK) + BRIEF_BLOCK) % BRIEF_BLOCK;
  const cycle = Math.floor(blockIndex / n);
  const pos = ((blockIndex % n) + n) % n;
  const order = briefOrder(n, ((cycle + 1) * 2654435761) >>> 0);
  return { topic: BRIEF_TOPICS[order[pos]], blockIndex, dayInBlock, day };
}

function briefEsc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// Pull the most informative real sentences out of a study abstract. Prefers the
// results/conclusion section when the abstract is structured; never rewrites.
function briefFinding(abstract) {
  let a = String(abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!a) return '';
  // Prefer the conclusion/interpretation section, then results, of a structured abstract.
  const grab = re => { const m = a.match(re); return m ? m[1].trim() : ''; };
  const stop = '(?=\\b(?:CONCLUSIONS?|FUNDING|TRIAL REGISTRATION|CLINICAL TRIAL|KEYWORDS|REGISTRATION|\\u00a9|COPYRIGHT|PROSPERO)\\b|$)';
  let s = grab(new RegExp('\\b(?:CONCLUSIONS?|INTERPRETATION)\\b[\\s:.\\-]+([\\s\\S]+?)' + '(?=\\b(?:FUNDING|TRIAL REGISTRATION|KEYWORDS|REGISTRATION|\\u00a9|COPYRIGHT)\\b|$)', 'i'))
    || grab(new RegExp('\\b(?:RESULTS?|FINDINGS?)\\b[\\s:.\\-]+([\\s\\S]+?)' + stop, 'i'))
    || a;
  const sentences = s.match(/[^.!?]+[.!?]+/g) || [s];
  let out = '';
  for (const x of sentences) { out += x; if (out.length > 300) break; }
  return clip((out || s).replace(/\s+/g, ' ').trim(), 420);
}

// ---------- MATRIX research sweep ----------
// Each run takes the next few parameters of a lens (round robin, cursor in app_settings), asks Europe PMC for recent
// systematic reviews, meta-analyses and RCTs with the parameter's terms in the TITLE, and stores the top-cited ones,
// linked to that parameter and to any other parameter whose terms appear in the title/abstract. Links are automatic
// and labelled as such in the client; nothing here grades evidence.
const mxCache = {};
// Lenses the 2-hourly cron rotates through (each gets a turn every 8 h).
const MX_LENSES = ['health', 'conditions', 'sports', 'oa', 'psychiatry', 'nutrition', 'care', 'cardio', 'women', 'infect', 'child', 'cancer', 'ageing', 'lungs', 'kidliv', 'neuro', 'gut', 'skin', 'eyes', 'bones', 'emerg', 'blood', 'teeth', 'ent', 'meds', 'env', 'tech', 'addict', 'uro', 'sleep', 'rehab', 'endo', 'sexual', 'neurodev', 'palliat', 'surg', 'vacc', 'food', 'lgbtq', 'occ', 'hum', 'menmh', 'pgx', 'fert', 'pain', 'transp', 'allergy', 'injury', 'genetic', 'finance', 'violence'];
async function mxLens(env, lens) {
  const c = mxCache[lens]; if (c && Date.now() - c.at < 36e5) return c.d;
  const base = (env.SITE_URL || 'https://inzy0.github.io/EviDara/').replace(/\/?$/, '/');
  const r = await fetch(base + 'data/matrix/' + lens + '.json', { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('lens ' + r.status);
  const d = await r.json(); mxCache[lens] = { at: Date.now(), d }; return d;
}
async function mxEnsure(env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS matrix_intake (lens TEXT NOT NULL, id TEXT NOT NULL, node TEXT NOT NULL, links TEXT, title TEXT, journal TEXT, year TEXT, design TEXT, doi TEXT, pmid TEXT, pmcid TEXT, cited INTEGER, added_at TEXT NOT NULL, PRIMARY KEY (lens, id))').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (k TEXT PRIMARY KEY, data TEXT, updated_at TEXT)').run();
}
const mxQ = t => '"' + String(t).replace(/["()\[\]]/g, ' ').replace(/\s+/g, ' ').trim() + '"';
function mxDesign(rec) {
  const pt = ((rec.pubTypeList && rec.pubTypeList.pubType) || []).join(' ').toLowerCase(), t = (rec.title || '').toLowerCase();
  if (/meta-analysis/.test(pt) || /meta-analy/.test(t)) return 'Meta-analysis';
  if (/systematic review/.test(pt) || /systematic review/.test(t)) return 'Systematic review';
  if (/randomi[sz]ed controlled trial/.test(pt) || /randomi[sz]ed/.test(t)) return 'RCT';
  return 'Study';
}
function mxMatch(nodes, text, self) {
  const low = ' ' + text.toLowerCase() + ' ', out = [];
  for (const n of nodes) {
    if (n.id === self || n.d === 'LIT') continue;
    for (const t of n.terms || []) {
      const w = String(t).toLowerCase(); if (w.length < 5) continue;
      if (new RegExp('[^a-z0-9]' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^a-z0-9]').test(low)) { out.push(n.id); break; }
    }
    if (out.length >= 6) break;
  }
  return out;
}
async function matrixSweep(env, lens = 'health', count = 4) {
  await mxEnsure(env);
  const d = await mxLens(env, lens);
  const nodes = d.nodes.filter(n => n.d !== 'LIT');
  const ck = 'matrix_cursor_' + lens, lk = 'matrix_last_' + lens;
  const row = await env.DB.prepare('SELECT data FROM app_settings WHERE k = ?').bind(ck).first();
  const cur = row ? (JSON.parse(row.data).i || 0) % nodes.length : 0;
  const picked = Array.from({ length: Math.min(count, nodes.length) }, (_, j) => nodes[(cur + j) % nodes.length]);
  // Claim these slots and stamp the run first, so overlapping triggers move on instead of repeating them.
  const put = (k, v) => env.DB.prepare('INSERT OR REPLACE INTO app_settings (k, data, updated_at) VALUES (?, ?, ?)').bind(k, JSON.stringify(v), now()).run();
  await put(ck, { i: (cur + picked.length) % nodes.length, of: nodes.length });
  await put(lk, { at: now(), nodes: picked.map(n => n.id), added: 0, running: true });
  const from = new Date(Date.now() - 5 * 365 * 864e5).toISOString().slice(0, 10), to = now().slice(0, 10);
  let added = 0;
  for (const n of picked) {
    try {
      const terms = (n.terms && n.terms.length ? n.terms : [n.label]).slice(0, 4).map(t => 'TITLE:' + mxQ(t)).join(' OR ');
      // Conditions carry a MeSH heading: indexers assign it only when a paper is about the condition. Europe PMC's KW: holds
      // MeSH headings and author keywords and matches any that contain the words, so it is broader than one heading (it
      // has no exact-heading search; its MESH: field finds few: tuberculosis reviews and trials since 2016, MESH: 319,
      // KW: 2,033, title only 2,067). The title terms below keep the results on the condition.
      // KW: drops the stopword "a": KW:"Hemophilia A" = KW:"Hemophilia". Such headings use the title terms only.
      const q = n.mesh && !/(^|[\s,])A($|[\s,])/.test(n.mesh) ? `KW:${mxQ(n.mesh)} AND (${terms}) AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial") AND FIRST_PDATE:[${from} TO ${to}]` : `(${terms})${[].concat(n.anchor || []).length ? ' AND (' + [].concat(n.anchor).map(x => (n.anchorField === 'TITLE' ? 'TITLE:' : 'TITLE_ABS:') + mxQ(x)).join(' OR ') + ')' : ''} AND (PUB_TYPE:"systematic review" OR PUB_TYPE:"meta-analysis" OR PUB_TYPE:"randomized controlled trial") AND FIRST_PDATE:[${from} TO ${to}]`;
      const r = await fetch('https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + new URLSearchParams({ query: q, format: 'json', resultType: 'core', pageSize: '3', sort: 'CITED desc' }),
        { headers: { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) continue;
      const recs = ((await r.json()).resultList || {}).result || [];
      for (const rec of recs) {
        const id = rec.pmcid || (rec.pmid ? 'MED:' + rec.pmid : (rec.source || 'X') + ':' + rec.id);
        const links = [n.id, ...mxMatch(nodes, (rec.title || '') + ' ' + (rec.abstractText || '').replace(/<[^>]+>/g, ' '), n.id)];
        const journal = (rec.journalInfo && rec.journalInfo.journal && rec.journalInfo.journal.title) || rec.bookOrReportDetails?.publisher || '';
        const res = await env.DB.prepare('INSERT OR IGNORE INTO matrix_intake (lens, id, node, links, title, journal, year, design, doi, pmid, pmcid, cited, added_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(lens, id, n.id, JSON.stringify(links), String(rec.title || '').replace(/<[^>]+>/g, '').slice(0, 400), journal.slice(0, 200), String(rec.pubYear || ''), mxDesign(rec), rec.doi || '', rec.pmid || '', rec.pmcid || '', rec.citedByCount || 0, now()).run();
        if (res.meta && res.meta.changes) added++;
      }
    } catch { /* one parameter failing must not stop the run */ }
  }
  await put(lk, { at: now(), nodes: picked.map(n => n.id), added });
  return added;
}

// Ranked by Europe PMC relevance (default sort) so on-topic studies come first.
async function epmcSearch(query, pageSize) {
  const url = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + new URLSearchParams({
    query, format: 'json', resultType: 'core', pageSize: String(pageSize || 40),
  });
  const r = await fetch(url, { headers: { 'User-Agent': 'Evidara/1.0 (+https://inzy0.github.io/EviDara/)', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('Europe PMC ' + r.status);
  const j = await r.json();
  return (j.resultList && j.resultList.result) || [];
}

// Turn a Europe PMC core record into a clean citation + a quoted finding.
function briefPaper(rec) {
  const abstract = rec.abstractText || '';
  const finding = briefFinding(abstract);
  if (!finding) return null;
  const authorsRaw = rec.authorString || '';
  const first = authorsRaw.split(',')[0] || '';
  const authors = authorsRaw.includes(',') ? (first + ' et al.') : (first || 'Authors n/a');
  const year = rec.pubYear || (rec.firstPublicationDate || '').slice(0, 4) || '';
  const journal = (rec.journalInfo && rec.journalInfo.journal && rec.journalInfo.journal.title) || rec.bookOrReportDetails?.publisher || '';
  const doi = rec.doi || '';
  const pmid = rec.pmid || '';
  const pmcid = rec.pmcid || '';
  const url = doi ? ('https://doi.org/' + doi)
    : pmcid ? ('https://europepmc.org/article/PMC/' + pmcid)
    : pmid ? ('https://europepmc.org/article/MED/' + pmid)
    : ('https://europepmc.org/article/' + (rec.source || 'MED') + '/' + (rec.id || ''));
  return {
    title: clip(String(rec.title || '').replace(/\s+/g, ' ').replace(/\.$/, '').trim(), 300),
    authors: clip(authors, 120), journal: clip(journal, 160), year: String(year),
    pmid: String(pmid), pmcid: String(pmcid), doi: String(doi), url,
    open: !!(rec.isOpenAccess === 'Y' || pmcid), finding,
  };
}

// Sanitise an owner-edited references list. The owner curates REAL studies: each row is cleaned,
// length-capped and screened for patient identifiers, and a source URL is derived from the DOI/PMID/
// PMCID when one isn't given. Nothing is generated here — the owner supplies the study and quotes the
// finding from its own abstract (kept as data, clearly an editorial reference, never an AI invention).
// The member-post "extra" column is added lazily (the table shipped before it). Guarded ALTER.
async function ensureMpostExtra(env) {
  try { await env.DB.prepare('ALTER TABLE mposts ADD COLUMN extra TEXT').run(); } catch { /* already present */ }
}
// Optional brief-style framing a member attaches to a post: a title, summary, editor's angle, curated
// references (real quoted studies — same sanitiser as a daily brief), a labelled take and an open
// question. Returns a JSON string, or null when nothing was filled in. Nothing here is AI-generated.
function buildPostExtra(b) {
  const e = {
    title: clip(b.title, 300).trim(), summary: clip(b.summary, 600).trim(), angle: clip(b.angle, 1200).trim(),
    take: clip(b.take, 1500).trim(), idea: clip(b.idea, 1500).trim(),
    papers: b.papers != null ? (sanitizeBriefPapers(b.papers) || []) : [],
  };
  for (const t of [e.title, e.summary, e.angle, e.take, e.idea]) if (t && screenText(t)) fail(400, 'Remove patient-identifying details from the title, summary or framing');
  if (!e.title && !e.summary && !e.angle && !e.take && !e.idea && !e.papers.length) return null;
  return JSON.stringify(e);
}
function sanitizeBriefPapers(arr) {
  if (!Array.isArray(arr)) return null;
  const out = [];
  for (const raw of arr.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue;
    const title = clip(String(raw.title || '').replace(/\s+/g, ' ').trim(), 300);
    const finding = clip(String(raw.finding || '').replace(/\s+/g, ' ').trim(), 900);
    if (!title && !finding) continue; // skip empty rows
    const doi = clip(String(raw.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim(), 160);
    const pmid = clip(String(raw.pmid || '').replace(/\D/g, ''), 20);
    const pmcid = clip(String(raw.pmcid || '').trim(), 20);
    let url = clip(String(raw.url || '').trim(), 400);
    if (url && !/^https?:\/\//i.test(url)) url = '';
    if (!url) url = doi ? 'https://doi.org/' + doi : pmcid ? 'https://europepmc.org/article/PMC/' + pmcid : pmid ? 'https://europepmc.org/article/MED/' + pmid : '';
    const p = {
      title, authors: clip(String(raw.authors || '').trim(), 160),
      journal: clip(String(raw.journal || '').trim(), 160), year: clip(String(raw.year || '').trim(), 8),
      pmid, pmcid, doi, url, open: !!raw.open, finding,
    };
    if (screenText(p.title) || screenText(p.finding) || screenText(p.authors) || screenText(p.journal)) fail(400, 'Remove patient-identifying details from the references');
    out.push(p);
  }
  return out;
}

// Parse the research-builder model output (robust to the free model's formatting). parseLabelled reads
// "LABEL: value" lines (values may wrap onto following lines) into a flat object by a label->key map.
function parseLabelled(text, map) {
  const out = {}; let curKey = null;
  for (const line of String(text || '').split('\n')) {
    // Tolerate what free models add around a label: leading bullets/markdown, **bold**, and single-letter
    // labels (e.g. "Q:"). The previous {2,10} regex silently dropped "Q:", which broke the idea builder.
    const probe = line.replace(/^[\s>#*_\u2013\u2014\u2022\u00b7-]+/, '');
    const m = probe.match(/^\*{0,2}([A-Za-z][A-Za-z ]{0,14}?)\*{0,2}\s*:\s*(.*)$/);
    const key = m ? m[1].toUpperCase().replace(/\s+/g, '') : null;
    if (key && map[key]) { curKey = map[key]; out[curKey] = (m[2] || '').replace(/^\*+\s*/, '').replace(/\*+$/, '').trim(); }
    else if (curKey && line.trim()) out[curKey] += ' ' + line.trim();
  }
  for (const k of Object.values(map)) if (out[k]) out[k] = clip(out[k].replace(/\s+/g, ' ').trim(), 600);
  return out;
}
function parseVariations(text) {
  const t = String(text || '');
  let blocks = t.split(/^\s*={3,}\s*$/m).map(s => s.trim()).filter(Boolean);
  // Fallback: the model skipped the === separators — split on each LENS: line (start of a new question).
  if (blocks.length <= 1) {
    const parts = t.split(/\n(?=\s*\*{0,2}lens\s*:)/i).map(s => s.trim()).filter(Boolean);
    if (parts.length > 1) blocks = parts;
  }
  const map = { LENS: 'lens', QUESTION: 'question', Q: 'question', WHY: 'why' };
  return blocks.map(blk => parseLabelled(blk, map)).filter(v => v.question).slice(0, 8);
}
// Stop words for turning a free-text research question into a Europe PMC keyword query.
const BUILDER_STOP = new Set('what when where which while would could should does will there their about into with that this than then from have been being more most some such other between across over under after before during whether versus their they them your you our are was were how why the and for but not can may might using used use within also only each both into onto more less study studies research question idea effect effects impact role'.split(' '));

async function briefPickPapers(topic, dayInBlock) {
  const yr = new Date().getUTCFullYear();
  const from = (yr - 4) + '-01-01', to = (yr + 1) + '-01-01';
  const q = topic.q + ` AND (HAS_ABSTRACT:Y) AND (FIRST_PDATE:[${from} TO ${to}])`;
  const recs = await epmcSearch(q, 60);
  // Keyword guard: only keep studies whose title/abstract actually mentions the topic.
  const kw = (topic.kw || []).map(s => s.toLowerCase());
  const onTopic = r => { if (!kw.length) return true; const hay = ((r.title || '') + ' ' + (r.abstractText || '')).toLowerCase(); return kw.some(k => hay.includes(k)); };
  const pool = []; const seen = new Set();
  for (const r of recs) {
    if (!onTopic(r)) continue;
    const id = r.id || r.doi || r.pmid; if (!id || seen.has(id)) continue;
    const p = briefPaper(r); if (p) { seen.add(id); pool.push(p); }
  }
  if (pool.length < 2) return pool; // caller skips rather than publish a thin brief
  // Window into the relevance-ranked pool. With BRIEF_BLOCK=1 (new topic daily) dayInBlock is
  // always 0, so this takes the top-ranked slice; kept general in case a topic ever spans days.
  const start = (dayInBlock * 3) % pool.length;
  const out = []; const s2 = new Set();
  for (let i = 0; i < pool.length && out.length < 4; i++) {
    const p = pool[(start + i) % pool.length]; const k = p.doi || p.title;
    if (s2.has(k)) continue; s2.add(k); out.push(p);
  }
  return out;
}

// Labelled editorial reflection from a free open-weight AI, grounded ONLY in the
// quoted findings. Best-effort: null on any failure or empty answer.
async function briefTake(env, topic, papers) {
  if (!(env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) return null;
  const evidence = papers.map((p, i) => `[${i + 1}] ${p.title} (${p.authors}, ${p.year}). Finding: ${p.finding}`).join('\n');
  try {
    const { response } = await runLlama(env, {
      light: true, max_tokens: 320, temperature: 0.4,
      messages: [
        { role: 'system', content: 'You write a short, clearly-labelled editorial note for a sports-science audience, titled "Evidara\u2019s take". Base every sentence ONLY on the findings provided. Do NOT invent statistics, numbers, effect sizes or claims that are not in the findings. No citations of your own. Be measured and honest about uncertainty. 2\u20134 sentences, plain prose, no headings, no lists.' },
        { role: 'user', content: `Topic: ${topic.title}\n\nFindings from recent studies:\n${evidence}\n\nWrite "Evidara\u2019s take": what these studies, taken together, suggest for practice, and where the evidence is still thin. Stay strictly within the findings above.` },
      ],
    });
    let t = String(response || '').replace(/^["'\s]*Evidara['\u2019]?s take[:\-\s]*/i, '').trim();
    // Strip any leading bullet/dash the model emitted, and turn line-leading dashes into clean breaks,
    // so the take reads as plain prose.
    t = t.replace(/^[\s\-\u2013\u2014*\u2022\u00b7]+/, '').replace(/\n[ \t]*[-\u2013\u2014*\u2022\u00b7]+[ \t]*/g, '\n').trim();
    // The free model under load occasionally returns a fragment (e.g. echoes a title). Require a
    // real sentence or two; otherwise drop the take so the page omits the editorial block cleanly.
    if (t.length < 80 || !/[.!?]/.test(t)) return null;
    return clip(t, 900);
  } catch { return null; }
}

// Labelled, forward-looking "Evidara's idea": one concrete research question or testable
// hypothesis the quoted findings point to next — strictly grounded in them, never a claim of
// fact. Made the same way as the take (free open-weight AI, best-effort, null on any failure).
async function briefIdea(env, topic, papers) {
  if (!(env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) return null;
  const evidence = papers.map((p, i) => `[${i + 1}] ${p.title} (${p.authors}, ${p.year}). Finding: ${p.finding}`).join('\n');
  try {
    const { response } = await runLlama(env, {
      light: true, max_tokens: 300, temperature: 0.5,
      messages: [
        { role: 'system', content: 'You propose ONE forward-looking research idea for a sports-science audience, titled "Evidara\u2019s idea". It must be a question, hypothesis or study the provided findings point to NEXT \u2014 an open gap, not a restatement of what is already known. Ground it ONLY in the findings given; do NOT invent statistics, numbers or results, and do NOT claim anything is already proven. Frame it as a question or a proposed study. 2\u20133 sentences, plain prose, no headings, no lists.' },
        { role: 'user', content: `Topic: ${topic.title}\n\nFindings from recent studies:\n${evidence}\n\nWrite "Evidara\u2019s idea": the single most interesting open question or testable hypothesis these findings raise for the future \u2014 what should be studied next, and why it matters. Stay strictly within the findings above; this is a question for the field, not a finding.` },
      ],
    });
    let t = String(response || '').replace(/^["'\s]*Evidara['\u2019]?s idea[:\-\s]*/i, '').trim();
    t = t.replace(/^[\s\-\u2013\u2014*\u2022\u00b7]+/, '').replace(/\n[ \t]*[-\u2013\u2014*\u2022\u00b7]+[ \t]*/g, '\n').trim();
    if (t.length < 80 || !/[.!?]/.test(t)) return null;
    return clip(t, 900);
  } catch { return null; }
}

// One small hero image via free Workers AI (FLUX.1 schnell). Monthly-byte budget
// guard keeps briefs well under the owner's 500 MB/month ceiling; skips (returns
// '') rather than failing the brief when the budget or the model is unavailable.
async function briefImage(env, topic, slug, pubBase) {
  if (!env.AI) return '';
  const month = now().slice(0, 7);
  const cap = Number(env.BRIEF_IMG_MONTHLY || 60e6); // ~60 MB/mo of brief images; a FLUX JPEG is ~40-90 KB
  const usedRow = await env.DB.prepare("SELECT v FROM meta WHERE k = ?1").bind('brief:img:' + month).first().catch(() => null);
  if (Number(usedRow?.v || 0) >= cap) return '';
  const prompt = `Editorial hero illustration for a sports-science article about ${topic.title}. Clean modern flat vector style, abstract athletic motion and anatomy motifs, calm teal and slate colour palette, soft gradient background, no people's faces. Absolutely no text, no words, no letters, no numbers.`;
  try {
    const out = await env.AI.run(MODEL, { prompt, steps: Number(env.STEPS || 4) });
    if (!out?.image) return '';
    const bin = Uint8Array.from(atob(out.image), c => c.charCodeAt(0));
    const key = 'pub/briefs/' + slug + '.jpg'; // /files/ only serves keys under pub/
    await putBytes(env, key, bin, 'image/jpeg');
    await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = v + ?2").bind('brief:img:' + month, bin.length).run().catch(() => {});
    return pubBase + '/files/' + key;
  } catch (e) { return ''; }
}

async function ensureBriefs(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS briefs (
    slug TEXT PRIMARY KEY, date TEXT, div TEXT, topic TEXT, title TEXT, dek TEXT,
    intro TEXT, papers TEXT, take TEXT, image TEXT, created_at TEXT, deleted INTEGER DEFAULT 0
  )`).run();
  // Columns added after the table shipped. ADD COLUMN throws if it already exists, so swallow that one case.
  try { await env.DB.prepare('ALTER TABLE briefs ADD COLUMN idea TEXT').run(); } catch { /* present */ }
  // "angle" = the owner's optional editorial note/framing on a brief (editable; quoted findings stay locked).
  try { await env.DB.prepare('ALTER TABLE briefs ADD COLUMN angle TEXT').run(); } catch { /* present */ }
}

async function getBrief(env, slug) {
  const row = await env.DB.prepare('SELECT * FROM briefs WHERE slug = ?1 AND deleted = 0').bind(slug).first();
  if (!row) return null;
  return { ...row, papers: JSON.parse(row.papers || '[]') };
}

// Build (or return the existing) brief for a given date. Never publishes an empty
// brief: if fewer than 2 real sourced findings are available, it reports and skips.
async function generateBrief(env, dateStr, force, pubBase) {
  await ensureBriefs(env);
  const { topic, dayInBlock } = briefPlan(dateStr);
  const slug = topic.slug + '-' + dateStr;
  const existing = await getBrief(env, slug);
  if (existing && !force) return { ...existing, reused: true };
  const papers = await briefPickPapers(topic, dayInBlock);
  if (papers.length < 2) return { error: 'Not enough recent sourced studies for "' + topic.title + '" today; brief skipped.', slug, topic: topic.title };
  const open = papers.filter(p => p.open).length;
  const dek = `${papers.length} recent peer-reviewed studies on ${topic.title.toLowerCase()}, each quoted and linked to its source.`;
  const intro = `Today's brief pulls the ${papers.length} most recent indexed studies on ${topic.title.toLowerCase()} from Europe PMC. Every point below is quoted from a study's own abstract and links to the source${open ? `; ${open} ${open === 1 ? 'is' : 'are'} open access` : ''}. Nothing here is generated or paraphrased by AI. Editorial opinion now lives separately in the daily "Thoughts & Ideas" exploration.`;
  // The brief is the cited post only. Evidara's editorial voice (the old "take" and "idea") moved to the
  // standalone daily "Thoughts & Ideas" exploration (generateExploration), fully decoupled from any post.
  const take = '';
  const idea = '';
  const image = await briefImage(env, topic, slug, pubBase);
  const row = {
    slug, date: dateStr, div: topic.div, topic: topic.title,
    title: topic.title, dek, intro, papers: JSON.stringify(papers),
    take: take || '', idea: idea || '', image: image || '', created_at: now(),
  };
  await env.DB.prepare(`INSERT OR REPLACE INTO briefs (slug, date, div, topic, title, dek, intro, papers, take, idea, image, created_at, deleted)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,0)`)
    .bind(row.slug, row.date, row.div, row.topic, row.title, row.dek, row.intro, row.papers, row.take, row.idea, row.image, row.created_at).run();
  return { ...row, papers };
}

// ---- Daily "Thoughts & Ideas": one self-contained exploration arc per day --------------------------
// Completely separate from the daily brief (which is the cited post). Each day Evidara generates ONE
// short journey of connected "beats" that starts from a real quoted finding and takes deliberate turns:
// a reality of the field -> a paradigm shift -> impact across another domain -> a reflective turn off the
// path -> a planned thought that could help practice -> how it expands into a system. Every beat is clearly
// labelled opinion / an open question, NEVER a research finding; no statistics, numbers or results are
// invented; the only factual anchor is one real study quoted from its own abstract and linked to its source.
const CROSS_FIELDS = [
  'antibiotic stewardship', 'aviation safety checklists', 'machine-learning overfitting', 'supply-chain resilience',
  'urban traffic flow', 'jazz improvisation', 'evolutionary trade-offs', 'materials fatigue', 'behavioural economics',
  'ecosystem restoration', 'air-traffic control', 'software refactoring', 'firefighting incident command',
  'chess opening theory', 'crop rotation', 'orchestra rehearsal', 'disaster logistics', 'immune tolerance',
  'coral reef recovery', 'spacecraft redundancy',
];
const EXPLORE_BEATS = [
  ['ground', 'Reality of the field'],
  ['turn', 'A paradigm shift'],
  ['cross', 'Across another domain'],
  ['wander', 'A turn off the path'],
  ['build', 'A thought that could help'],
  ['system', 'Where it expands'],
];
// A fresh seed topic every day, on an order independent of the brief's 4-day blocks, plus a rotating
// cross-domain field — so the exploration rarely lands on the same topic the brief shows that day.
function explorationPlan(dateStr) {
  const EPOCH = Date.UTC(2026, 0, 1);
  const day = Math.floor((Date.parse(dateStr + 'T00:00:00Z') - EPOCH) / 86400000);
  const n = BRIEF_TOPICS.length;
  const cycle = Math.floor(day / n);
  const order = briefOrder(n, (cycle ^ 0x9e3779b9) >>> 0);
  const topic = BRIEF_TOPICS[order[((day % n) + n) % n]];
  const cross = CROSS_FIELDS[(((day * 7 + 3) % CROSS_FIELDS.length) + CROSS_FIELDS.length) % CROSS_FIELDS.length];
  return { topic, cross, day };
}
async function ensureExplorations(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS explorations (
    date TEXT PRIMARY KEY, slug TEXT, div TEXT, topic TEXT, title TEXT, theme TEXT,
    cross TEXT, beats TEXT, anchor TEXT, created_at TEXT, deleted INTEGER DEFAULT 0
  )`).run();
}
async function getExploration(env, date) {
  const row = await env.DB.prepare('SELECT * FROM explorations WHERE date = ?1 AND deleted = 0').bind(date).first();
  if (!row) return null;
  return { ...row, beats: JSON.parse(row.beats || '[]'), anchor: row.anchor ? JSON.parse(row.anchor) : null };
}
// The free open-weight model sometimes emits fancy Unicode punctuation that arrives mis-encoded
// ("UTF-8 read as Latin-1" mojibake: smart quotes -> â€œ, non-breaking hyphen -> â€‘). Repair those
// sequences and fold the smart punctuation to plain ASCII so beats always read cleanly.
function tidyModelText(s) {
  let t = String(s || '');
  const fixes = [
    [/\u00e2\u20ac\u2122/g, "'"], [/\u00e2\u20ac\u02dc/g, "'"], [/\u00e2\u20ac\u2018/g, '-'],
    [/\u00e2\u20ac\u0153/g, '"'], [/\u00e2\u20ac(?:\u009d|\udc9d)/g, '"'],
    [/\u00e2\u20ac\u201c/g, '-'], [/\u00e2\u20ac\u201d/g, '-'], [/\u00e2\u20ac\u2011/g, '-'],
    [/\u00e2\u20ac\u00a6/g, '...'],
  ];
  for (const [re, ch] of fixes) t = t.replace(re, ch);
  t = t.replace(/\u00e2\u20ac[\u0080-\uffff]?/g, '');      // drop any remaining mojibake prefix
  t = t.replace(/[\u2018\u2019\u201a\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u2033]/g, '"')
       .replace(/[\u2010\u2011\u2012\u2013\u2014]/g, '-').replace(/\u2026/g, '...');
  return t.replace(/\s+/g, ' ').trim();
}
async function generateExploration(env, dateStr, force) {
  await ensureExplorations(env);
  const existing = await getExploration(env, dateStr);
  if (existing && !force) return { ...existing, reused: true };
  if (!(env.AI || env.GROQ_API_KEY || env.CEREBRAS_API_KEY || env.OPENROUTER_API_KEY)) return { error: 'No AI binding for explorations', date: dateStr };
  const { topic, cross } = explorationPlan(dateStr);
  // One real study as the factual anchor for the GROUND beat (its finding is quoted, nothing added). Best-effort.
  let anchor = null;
  try { const papers = await briefPickPapers(topic, 0); anchor = papers[0] || null; } catch { anchor = null; }
  const findingLine = anchor
    ? `A real recent finding in this field (restate it plainly in GROUND, add nothing to it, invent no numbers): "${anchor.finding}" — ${anchor.title} (${anchor.authors}, ${anchor.year}).`
    : `(No single study is provided; for GROUND, state one cautious, widely-accepted reality of this field in plain words, with NO numbers or statistics.)`;
  const sys = [
    'You write "Thoughts & Ideas" for Evidara: ONE short daily exploration for a sports-science audience - a connected journey of beats that starts concrete and takes deliberate turns, pulling the reader along a path.',
    'Hard rules: every beat is clearly editorial opinion or an open question, NEVER a research finding. Do NOT invent statistics, numbers, effect sizes, study results or claims of fact. The ONLY factual statement allowed is a plain restatement of the one real finding provided (in GROUND). No medical advice. Do NOT invent real people, real quotes or real events; the WANDER beat must be a reflective hypothetical ("imagine", "suppose a clinician..."), never a claimed real anecdote.',
    'Voice: thoughtful, a little bold, plain prose. Each beat 1-2 sentences. Each beat must turn from the one before it so the whole reads as a trajectory that lands on something worth chasing.',
    'Output EXACTLY these labelled lines and nothing else:',
    'THEME: <a 4-8 word title for today\'s exploration>',
    'GROUND: <reality of the field, anchored only in the provided finding>',
    'TURN: <a paradigm shift - flip the usual framing>',
    'CROSS: <how the same logic shows up in ' + cross + ' - a cross-domain parallel, as analogy, not fact>',
    'WANDER: <a reflective turn off the path - a clearly imagined, hypothetical moment>',
    'BUILD: <a planned thought: how this could change or support real practice>',
    'SYSTEM: <how it would expand into a system or protocol if it held up>',
  ].join('\n');
  const user = `Topic / speciality: ${topic.title} (${topic.div}).\nCross-domain field for CROSS: ${cross}.\n${findingLine}\n\nWrite today's exploration now, strictly in the labelled format.`;
  let parsed = {};
  try {
    const { response } = await runLlama(env, { max_tokens: 900, temperature: 0.8, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] });
    parsed = parseLabelled(response, { THEME: 'theme', GROUND: 'ground', TURN: 'turn', CROSS: 'cross', WANDER: 'wander', BUILD: 'build', SYSTEM: 'system' });
  } catch (e) { return { error: 'generation failed: ' + e.message, date: dateStr }; }
  const beats = EXPLORE_BEATS.map(([k, label]) => ({ lens: k, label, text: clip(tidyModelText(parsed[k]), 600) })).filter(b => b.text.length > 12);
  if (beats.length < 4) return { error: 'Exploration came back too thin; skipped.', date: dateStr };
  const theme = (clip(tidyModelText(parsed.theme).replace(/^["'\s]+|["'\s]+$/g, ''), 120) || topic.title);
  const slug = topic.slug + '-' + dateStr;
  const row = {
    date: dateStr, slug, div: topic.div, topic: topic.title, title: theme, theme,
    cross, beats: JSON.stringify(beats), anchor: anchor ? JSON.stringify(anchor) : '', created_at: now(),
  };
  await env.DB.prepare(`INSERT OR REPLACE INTO explorations (date, slug, div, topic, title, theme, cross, beats, anchor, created_at, deleted)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0)`)
    .bind(row.date, row.slug, row.div, row.topic, row.title, row.theme, row.cross, row.beats, row.anchor, row.created_at).run();
  return { ...row, beats: JSON.parse(row.beats), anchor };
}

// Server-side-rendered, fully indexable article page (SEO: canonical, Open Graph,
// Twitter card, JSON-LD Article + citations). Content is static HTML so crawlers
// read the whole brief without running JavaScript.
function renderBriefHTML(b, pubBase, siteUrl) {
  const canon = pubBase + '/brief/' + b.slug;
  const img = b.image || '';
  const papersHTML = b.papers.map((p, i) => `
      <li class="bp">
        <div class="bp-n">${i + 1}</div>
        <div class="bp-main">
          <a class="bp-title" href="${briefEsc(p.url)}" target="_blank" rel="noopener">${briefEsc(p.title)}</a>
          <div class="bp-meta">${briefEsc(p.authors)}${p.journal ? ' \u00b7 <em>' + briefEsc(p.journal) + '</em>' : ''}${p.year ? ' \u00b7 ' + briefEsc(p.year) : ''}${p.open ? ' \u00b7 <span class="bp-oa">Open access</span>' : ''}</div>
          <p class="bp-find">\u201c${briefEsc(p.finding)}\u201d</p>
          <div class="bp-links">${p.doi ? `<a href="https://doi.org/${briefEsc(p.doi)}" target="_blank" rel="noopener">doi.org/${briefEsc(p.doi)}</a>` : ''}${p.pmid ? ` <a href="https://europepmc.org/article/MED/${briefEsc(p.pmid)}" target="_blank" rel="noopener">Europe PMC</a>` : ''}</div>
        </div>
      </li>`).join('');
  const ld = {
    '@context': 'https://schema.org', '@type': 'Article',
    headline: b.title, description: b.dek, datePublished: b.date, dateModified: (b.created_at || '').slice(0, 10) || b.date,
    author: { '@type': 'Organization', name: 'Evidara' }, publisher: { '@type': 'Organization', name: 'Evidara' },
    mainEntityOfPage: canon, ...(img ? { image: img } : {}),
    citation: b.papers.map(p => ({ '@type': 'CreativeWork', name: p.title, url: p.url, ...(p.doi ? { sameAs: 'https://doi.org/' + p.doi } : {}) })),
    about: b.topic, articleSection: b.div, keywords: ['sports physiotherapy', 'sports performance', 'sports science', b.topic].join(', '),
  };
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${briefEsc(b.title)} \u2014 Evidara Daily Brief</title>
<meta name="description" content="${briefEsc(b.dek)}">
<link rel="canonical" href="${canon}">
<meta name="robots" content="index,follow">
<meta property="og:type" content="article"><meta property="og:title" content="${briefEsc(b.title)}">
<meta property="og:description" content="${briefEsc(b.dek)}"><meta property="og:url" content="${canon}"><meta property="og:site_name" content="Evidara">
${img ? `<meta property="og:image" content="${briefEsc(img)}">` : ''}
<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${briefEsc(b.title)}"><meta name="twitter:description" content="${briefEsc(b.dek)}">${img ? `<meta name="twitter:image" content="${briefEsc(img)}">` : ''}
<meta property="article:published_time" content="${b.date}"><meta property="article:section" content="${briefEsc(b.div)}">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
<style>
  :root{--bg:#0f1720;--card:#16212e;--ink:#e8eef4;--mut:#9fb0c0;--line:#243445;--accent:#2ec4b6;--accent2:#3a7bd5}
  @media(prefers-color-scheme:light){:root{--bg:#f3f6f9;--card:#fff;--ink:#17222e;--mut:#5a6b7a;--line:#e1e8ef}}
  *{box-sizing:border-box}body{margin:0;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--ink)}
  .wrap{max-width:760px;margin:0 auto;padding:28px 20px 72px}
  a{color:var(--accent2)}a:hover{color:var(--accent)}
  .top{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--mut);margin-bottom:18px}
  .badge{background:linear-gradient(90deg,var(--accent),var(--accent2));color:#031018;font-weight:700;padding:3px 10px;border-radius:999px;font-size:12px}
  h1{font-size:30px;line-height:1.2;margin:.1em 0 .3em}
  .dek{color:var(--mut);font-size:17px;margin:0 0 18px}
  .hero{width:100%;border-radius:16px;border:1px solid var(--line);margin:8px 0 22px;display:block}
  .intro{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;color:var(--mut);font-size:14.5px}
  .angle{background:linear-gradient(180deg,rgba(58,123,213,.1),transparent);border:1px solid var(--line);border-left:3px solid var(--accent2);border-radius:12px;padding:14px 16px;margin-top:12px}
  .angle .lab{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--accent2);font-weight:700}
  h2{font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin:34px 0 14px}
  ul.bps{list-style:none;padding:0;margin:0;display:grid;gap:14px}
  .bp{display:flex;gap:14px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
  .bp-n{flex:0 0 28px;height:28px;border-radius:8px;background:var(--accent);color:#031018;font-weight:800;display:grid;place-items:center;font-size:14px}
  .bp-title{font-weight:650;font-size:16.5px;text-decoration:none;display:inline-block;margin-bottom:4px}
  .bp-meta{color:var(--mut);font-size:13px;margin-bottom:8px}
  .bp-oa{color:var(--accent);font-weight:600}
  .bp-find{margin:0 0 8px;font-size:15px}
  .bp-links{font-size:12.5px;display:flex;gap:14px;flex-wrap:wrap}
  .take{background:linear-gradient(180deg,rgba(46,196,182,.08),transparent);border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:12px;padding:16px 18px;margin-top:14px}
  .take h3{margin:0 0 8px;font-size:15px}
  .take .lab{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--accent);font-weight:700}
  .take.idea{background:linear-gradient(180deg,rgba(58,123,213,.1),transparent);border-left-color:var(--accent2)}
  .take.idea .lab{color:var(--accent2)}
  .foot{margin-top:40px;padding-top:18px;border-top:1px solid var(--line);color:var(--mut);font-size:13px}
  .foot a{font-weight:600}
</style>
</head><body>
<div class="wrap">
  <div class="top"><span class="badge">${briefEsc(b.div)}</span><span>Daily research brief \u00b7 ${briefEsc(b.date)}</span></div>
  <h1>${briefEsc(b.title)}</h1>
  <p class="dek">${briefEsc(b.dek)}</p>
  ${img ? `<img class="hero" src="${briefEsc(img)}" alt="Illustration for ${briefEsc(b.title)}" loading="lazy">` : ''}
  <div class="intro">${briefEsc(b.intro)}</div>
  ${b.angle ? `<div class="angle"><span class="lab">Editor\u2019s angle</span><p style="margin:.4em 0 0">${briefEsc(b.angle)}</p></div>` : ''}
  <h2>What the recent studies report</h2>
  <ul class="bps">${papersHTML}
  </ul>
  ${(b.take || b.idea) ? '<h2>Editorial</h2>' : ''}
  ${b.take ? `<div class="take"><span class="lab">Evidara\u2019s take \u2014 opinion, not a research finding</span><h3 style="display:none">Evidara's take</h3><p style="margin:.4em 0 0">${briefEsc(b.take)}</p></div>` : ''}
  ${b.idea ? `<div class="take idea"><span class="lab">Evidara\u2019s idea \u2014 an open question for the field, not a finding</span><h3 style="display:none">Evidara's idea</h3><p style="margin:.4em 0 0">${briefEsc(b.idea)}</p></div>` : ''}
  <div class="foot">
    <p>Every finding above is quoted from the study's own abstract and links to its source on Europe PMC or the publisher. Findings are not paraphrased or generated by AI. \u201cEvidara\u2019s take\u201d, when present, is editorial opinion written by a free open-weight AI model from those abstracts \u2014 it is labelled as opinion and is not itself a research finding. This brief is for education and is not medical advice.</p>
    <p><a href="${briefEsc(siteUrl)}">\u2190 Evidara</a> \u00b7 <a href="${pubBase}/briefs">All briefs</a> \u00b7 <a href="${pubBase}/sitemap.xml">Sitemap</a></p>
  </div>
</div>
</body></html>`;
}

export default {
  async scheduled(event, env, ctx) {
    // MATRIX research sweep has its own 2-hourly trigger; everything else below is the daily 02:00 run.
    // Alternate lenses: even runs sweep the health-system lens, odd runs the conditions lens.
    if (event.cron === '* * * * *') { // Evidence Atlas, live: NCBI asks large jobs to run off-peak (weekends, 21:00-05:00 ET)
      const d = new Date(event.scheduledTime || Date.now()), et = new Date(d.getTime() - 5 * 3600e3), h = et.getUTCHours(), wd = et.getUTCDay();
      const offPeak = wd === 0 || wd === 6 || h >= 21 || h < 5;
      if (offPeak || d.getUTCMinutes() % 5 === 0) ctx.waitUntil(atlasTick(env, 36).catch(() => {}));
      return;
    }
    if (event.cron === '23 */2 * * *') { const lens = MX_LENSES[Math.floor(new Date().getUTCHours() / 2) % MX_LENSES.length]; ctx.waitUntil(matrixSweep(env, lens).catch(() => {})); return; }
    // Cloud Cron Trigger: generate today's brief. No owner machine involved.
    const pub = (env.PUBLIC_URL || 'https://evidara-api.evidara-health.workers.dev').replace(/\/$/, '');
    ctx.waitUntil(generateBrief(env, now().slice(0, 10), false, pub).catch(() => {}));
    // The daily "Thoughts & Ideas" exploration, generated independently of the brief.
    ctx.waitUntil(generateExploration(env, now().slice(0, 10), false).catch(() => {}));
    // Admin tracking: once a month, save last month's report and start the counters fresh.
    ctx.waitUntil((async () => { const r = await appSetting(env, 'statsReset', {}); if (!r.from) await putSetting(env, 'statsReset', { from: now().slice(0, 10), at: now(), by: 'start' }); else if (r.from.slice(0, 7) < now().slice(0, 7)) await statsSaveReset(env, { by: 'auto' }); })().catch(() => {}));
    // AI quality log: save and clear everything before the 1st of this month (one saved file per finished month).
    ctx.waitUntil(aiqSave(env, { before: now().slice(0, 7) + '-01T00:00:00.000Z' }).catch(() => {}));
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const origin = req.headers.get('Origin') || '';
    const okOrigin = allowed.includes(origin) ? origin : '';
    const isFile = url.pathname.startsWith('/files/');
    if (req.method === 'OPTIONS') return new Response(null, { status: okOrigin ? 204 : 403, headers: corsHeaders(okOrigin) });
    // Browsers send Origin on cross-site API calls; refuse unknown sites (files are public and may be embedded anywhere).
    if (origin && !okOrigin && !isFile) return new Response(JSON.stringify({ error: 'Origin not allowed' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    // Edge-cache public, non-personalised read endpoints so a burst of identical requests (e.g. 1000 people loading the
    // same feed) collapses to one D1 query. Only cached for signed-out GETs; short TTLs keep counts fresh.
    const CACHEABLE = { '/mposts/feed': 45, '/members': 180, '/posts': 180, '/likes/top': 30, '/ev': 25, '/map/members': 300, '/health': 30, '/matrix/intake': 120, '/atlas/links': 300, '/atlas/live': 60 };
    const edgeTtl = req.method === 'GET' && !req.headers.get('Authorization') ? CACHEABLE[url.pathname] : 0;
    if (edgeTtl) { try { const hit = await caches.default.match(req); if (hit) { const r = new Response(hit.body, hit); r.headers.set('X-Evidara-Cache', 'hit'); for (const [k, v] of Object.entries(corsHeaders(okOrigin || '*'))) r.headers.set(k, v); return r; } } catch { /* no cache */ } }
    try {
      const u = await sessionUser(env, req);
      const out = await route(req, env, url, u, ctx);
      if (out instanceof Response) { const r = new Response(out.body, out); for (const [k, v] of Object.entries(corsHeaders(okOrigin || '*'))) r.headers.set(k, v); return r; }
      const body = JSON.stringify(out);
      if (edgeTtl) { try { ctx?.waitUntil?.(caches.default.put(req, new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${edgeTtl}` } }))); } catch { /* ignore */ } }
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': edgeTtl ? `public, max-age=${edgeTtl}` : 'no-store', ...corsHeaders(okOrigin) } });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      return new Response(JSON.stringify({ error: e instanceof HttpError ? e.message : 'Server error' }), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders(okOrigin) } });
    }
  },
};
