-- Chatbot AI (public widget + admin portal chat). Additive only.
-- chat_sessions: one row per conversation. channel 'public' = anonymous visitor (no user_id);
-- 'admin' = signed-in portal user (user_id set; only that user may continue / read it).
CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('public', 'admin')),
  user_id TEXT,
  ip_hash TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  awb_lookups INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_last ON chat_sessions(last_at);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user ON chat_sessions(user_id);

-- chat_messages: the visible transcript (user + assistant text) plus, for assistant rows,
-- which tools ran, token usage and the outcome ('ok' | 'fallback' | 'refusal' | 'error' | 'budget').
CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  tools TEXT,
  outcome TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro_usd INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, created_at);

-- chat_usage: monthly spend counter (month = 'YYYY-MM', UTC) for the monthly cost cap.
CREATE TABLE IF NOT EXISTS chat_usage (
  month TEXT PRIMARY KEY,
  requests INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro_usd INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
