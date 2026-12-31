-- Evidara backend schema (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, picture TEXT,
  role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY, member_id TEXT UNIQUE, domain TEXT, name TEXT, role_title TEXT, institution TEXT,
  orcid TEXT, bio TEXT, audience TEXT, tone TEXT, verified INTEGER NOT NULL DEFAULT 0, listed INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS verifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, data TEXT NOT NULL, docs TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  note TEXT, created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, track TEXT NOT NULL DEFAULT 'community', status TEXT NOT NULL DEFAULT 'submitted',
  title TEXT, domain TEXT, data TEXT NOT NULL, article_id TEXT UNIQUE, report TEXT, note TEXT,
  created_at TEXT NOT NULL, published_at TEXT
);
CREATE INDEX IF NOT EXISTS posts_status ON posts (status, published_at);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY, thread TEXT NOT NULL, user_id TEXT NOT NULL, parent TEXT, kind TEXT, to_authors INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL, created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, answered INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS comments_thread ON comments (thread, created_at);
CREATE TABLE IF NOT EXISTS likes (
  key TEXT NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (key, user_id)
);
CREATE INDEX IF NOT EXISTS likes_time ON likes (created_at);
CREATE TABLE IF NOT EXISTS follows (
  user_id TEXT NOT NULL, target TEXT NOT NULL, name TEXT, created_at TEXT NOT NULL, PRIMARY KEY (user_id, target)
);
CREATE TABLE IF NOT EXISTS library (
  user_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY, paper_key TEXT NOT NULL, user_id TEXT NOT NULL, r2_key TEXT NOT NULL, name TEXT, size INTEGER, mime TEXT,
  created_at TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS videos_paper ON videos (paper_key, created_at);
CREATE TABLE IF NOT EXISTS quota (
  day TEXT NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, who)
);
-- Fallback file store used until R2 is enabled (files up to ~1.9 MB)
CREATE TABLE IF NOT EXISTS files (
  key TEXT PRIMARY KEY, mime TEXT, data BLOB NOT NULL, size INTEGER, created_at TEXT NOT NULL
);
-- Private chat: privacy settings, chat requests, messages, reports
CREATE TABLE IF NOT EXISTS privacy (
  user_id TEXT PRIMARY KEY, dm_policy TEXT NOT NULL DEFAULT 'request', contact TEXT NOT NULL DEFAULT '{}', updated_at TEXT
);
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY, from_user TEXT NOT NULL, to_user TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  note TEXT, created_at TEXT NOT NULL, decided_at TEXT, UNIQUE (from_user, to_user)
);
CREATE INDEX IF NOT EXISTS conn_to ON connections (to_user, status);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, pair TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT, deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS msg_pair ON messages (pair, created_at);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, reporter TEXT NOT NULL, pair TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open'
);
-- Profile dashboard, member posts, EV marks, change history, message attachments
CREATE TABLE IF NOT EXISTS profile_ext (
  user_id TEXT PRIMARY KEY, avatar TEXT, headline TEXT, website TEXT, niche TEXT, highlights TEXT, updated_at TEXT, cover TEXT
);
CREATE TABLE IF NOT EXISTS profile_history (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, changes TEXT NOT NULL, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ph_user ON profile_history (user_id, at);
CREATE TABLE IF NOT EXISTS mposts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, caption TEXT, media TEXT NOT NULL DEFAULT '[]',
  paper_key TEXT, paper_title TEXT, rating INTEGER, music TEXT, tags TEXT, created_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  extra TEXT -- optional brief-style framing: {title, summary, angle, papers[], take, idea}; added lazily on existing DBs
);
CREATE INDEX IF NOT EXISTS mposts_user ON mposts (user_id, created_at);
CREATE INDEX IF NOT EXISTS mposts_time ON mposts (created_at);
CREATE TABLE IF NOT EXISTS ev_marks (
  target TEXT PRIMARY KEY, by_email TEXT, note TEXT, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS msg_attach (
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT, src TEXT NOT NULL, size INTEGER
);
CREATE INDEX IF NOT EXISTS msg_attach_msg ON msg_attach (message_id);
-- LinkedIn-style profile sections + one-time location
CREATE TABLE IF NOT EXISTS profile_cv (
  user_id TEXT PRIMARY KEY, experience TEXT, education TEXT, certifications TEXT, achievements TEXT, skills TEXT,
  linkedin TEXT, location TEXT, updated_at TEXT
);
-- Learning credits (self-paced; not accredited CME/CPD)
CREATE TABLE IF NOT EXISTS credits (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, title TEXT, points INTEGER NOT NULL DEFAULT 1,
  detail TEXT, at TEXT NOT NULL, UNIQUE (user_id, kind, key)
);
CREATE INDEX IF NOT EXISTS credits_user ON credits (user_id, at);
-- Terms acceptance, delegated admins, restrictions, account notices, help desk, moderation log
CREATE TABLE IF NOT EXISTS terms_accept (
  user_id TEXT NOT NULL, version TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (user_id, version)
);
CREATE TABLE IF NOT EXISTS admin_grants (
  email TEXT PRIMARY KEY, perms TEXT NOT NULL, title TEXT, granted_by TEXT, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS restrictions (
  user_id TEXT PRIMARY KEY, scope TEXT NOT NULL, reason TEXT, until TEXT, by_email TEXT, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_notices (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, block INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notices_email ON account_notices (email, seen);
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT, text TEXT NOT NULL, target TEXT, rating INTEGER, page TEXT,
  status TEXT NOT NULL DEFAULT 'open', reply TEXT, created_at TEXT NOT NULL, replied_at TEXT, replied_by TEXT
);
CREATE INDEX IF NOT EXISTS tickets_status ON tickets (status, created_at);
CREATE TABLE IF NOT EXISTS mod_log (
  id TEXT PRIMARY KEY, admin_email TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, at TEXT NOT NULL
);
-- Local copies of external open databases (SportRxiv), for instant search
CREATE TABLE IF NOT EXISTS ext_items (
  source TEXT NOT NULL, id TEXT NOT NULL, date TEXT, title TEXT, text TEXT, data TEXT NOT NULL, PRIMARY KEY (source, id)
);
CREATE INDEX IF NOT EXISTS ext_items_date ON ext_items (source, date);
CREATE TABLE IF NOT EXISTS ext_sync (
  key TEXT PRIMARY KEY, token TEXT, last TEXT, done INTEGER NOT NULL DEFAULT 0, at TEXT
);
-- Evidara AI (Claude) answers: cache so the same question on the same articles costs nothing, and token usage
CREATE TABLE IF NOT EXISTS ai_cache (
  key TEXT PRIMARY KEY, user_id TEXT, question TEXT, answer TEXT NOT NULL, model TEXT, tokens_in INTEGER, tokens_out INTEGER, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_cache_at ON ai_cache (at);

-- Translations into English (Workers AI M2M100), cached per source text
CREATE TABLE IF NOT EXISTS tr_cache (
  key TEXT PRIMARY KEY, src TEXT, out TEXT NOT NULL, at TEXT NOT NULL
);
-- Site analytics: aggregated daily counters, and daily hashed visitors (no ids or IPs stored)
CREATE TABLE IF NOT EXISTS stats_ev (
  day TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind, label)
);
CREATE TABLE IF NOT EXISTS stats_vis (
  day TEXT NOT NULL, vh TEXT NOT NULL, PRIMARY KEY (day, vh)
);

CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER DEFAULT 0);

CREATE TABLE IF NOT EXISTS covers (
  key TEXT PRIMARY KEY,
  src TEXT,
  by TEXT,
  at TEXT
);

-- Study reflections: a learner's public long-answer understanding of a study (typed or audio), plus private
-- one-sentence/short answers and their MCQ score. One per member per study (updatable). Everyone can read; the
-- public list is grouped into All / Verified professionals / Members. Credits (kind 'reflect') flow into the race.
CREATE TABLE IF NOT EXISTS reflections (
  id TEXT PRIMARY KEY,
  study_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  member_id TEXT,
  name TEXT,
  verified INTEGER DEFAULT 0,
  one_sentence TEXT,
  short_text TEXT,
  long_text TEXT,
  audio_key TEXT,
  audio_mime TEXT,
  mcq_correct INTEGER DEFAULT 0,
  mcq_total INTEGER DEFAULT 0,
  points INTEGER DEFAULT 0,
  title TEXT,
  hidden INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  UNIQUE(user_id, study_key)
);
CREATE INDEX IF NOT EXISTS reflections_study ON reflections(study_key, hidden, created_at);

-- Public "understanding" layer: a learner's shared annotations on a study (highlights, underlines, questions,
-- commitments, notes, links, whole-section comments), each anchored to a quote + section. Everyone can read; the
-- study page groups them by author. No AI; patient details are screened. kind: highlight|underline|note|question|
-- commitment|link|section.
CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  study_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  member_id TEXT,
  name TEXT,
  verified INTEGER DEFAULT 0,
  kind TEXT NOT NULL,
  color TEXT,
  quote TEXT,
  section TEXT,
  note TEXT,
  href TEXT,
  title TEXT,
  hidden INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS annotations_study ON annotations(study_key, hidden, created_at);
CREATE INDEX IF NOT EXISTS annotations_user ON annotations(user_id, study_key);

-- A short screen-recorded walkthrough (a learner explaining a study). Video lives in R2 (files served publicly);
-- the row holds the metadata. One per row; a study page lists them under the understanding mode.
CREATE TABLE IF NOT EXISTS walkthroughs (
  id TEXT PRIMARY KEY,
  study_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  member_id TEXT,
  name TEXT,
  verified INTEGER DEFAULT 0,
  video_key TEXT NOT NULL,
  mime TEXT,
  secs INTEGER DEFAULT 0,
  title TEXT,
  hidden INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS walkthroughs_study ON walkthroughs(study_key, hidden, created_at);

-- Claude for Evidara credits: what members spent (credits earned stay in "credits"; available = earned - spent).
CREATE TABLE IF NOT EXISTS credit_spend (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, points INTEGER NOT NULL, what TEXT, usd REAL DEFAULT 0, at TEXT
);
CREATE INDEX IF NOT EXISTS credit_spend_user ON credit_spend (user_id);
CREATE INDEX IF NOT EXISTS credit_spend_at ON credit_spend (at);
