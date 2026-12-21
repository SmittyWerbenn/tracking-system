-- External User accounts (people outside GMS's clients, e.g. recipients of a shipment) and the
-- Claim module (damaged / exchanged goods) used by the gms-mobile app.
--
-- External accounts live in their OWN tables (external_users / external_sessions), never in
-- users/sessions: an external token is therefore never accepted by the staff/client API
-- (loadUserFromRequest only reads `sessions`), and a staff token is never accepted by /api/ext/*.
-- Only additive changes: new tables + indexes, no existing table is touched.

CREATE TABLE IF NOT EXISTS external_users (
  id TEXT PRIMARY KEY,
  nama TEXT NOT NULL,
  -- Lowercased. NULL when the account signed up with a phone number only.
  email TEXT,
  -- Normalised to 62xxxxxxxxx. NULL when not given.
  telepon TEXT,
  -- NULL for Google-only accounts.
  password_hash TEXT,
  -- Google account id ("sub" of the ID token) once linked.
  google_sub TEXT,
  alamat TEXT,
  foto_object_key TEXT,
  aktif INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT,
  -- Self-deleted account: personal data is wiped, the row stays so claims keep their history.
  deleted_at TEXT
);
-- Unique only among live accounts, so a deleted account's email/phone can sign up again.
CREATE UNIQUE INDEX IF NOT EXISTS idx_external_users_email ON external_users(email) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_external_users_telepon ON external_users(telepon) WHERE telepon IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_external_users_google ON external_users(google_sub) WHERE google_sub IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_external_users_created ON external_users(created_at);

CREATE TABLE IF NOT EXISTS external_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES external_users(id),
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  user_agent TEXT,
  ip TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_external_sessions_token ON external_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_external_sessions_user ON external_sessions(user_id);

-- Status flow: DIAJUKAN -> DIREVIEW_GMS -> MENUNGGU_CLIENT -> GMS_PROSES -> SELESAI.
-- DITOLAK ends a claim early (GMS before forwarding it, or the client when confirming).
CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  -- Human number shown in the app, e.g. KLM-2026-00001.
  nomor TEXT NOT NULL,
  awb TEXT NOT NULL,
  -- Snapshot of shipments.customer_id: which client confirms the claim (client scope).
  customer_id TEXT,
  external_user_id TEXT NOT NULL REFERENCES external_users(id),
  -- TUKAR_BARANG / GANTI_BARANG_RUSAK. Optional when submitted; the client may pick or change it when confirming.
  jenis TEXT CHECK (jenis IS NULL OR jenis IN ('TUKAR_BARANG', 'GANTI_BARANG_RUSAK')),
  status TEXT NOT NULL CHECK (status IN ('DIAJUKAN', 'DIREVIEW_GMS', 'MENUNGGU_CLIENT', 'GMS_PROSES', 'SELESAI', 'DITOLAK')),
  komentar TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_nomor ON claims(nomor);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_claims_customer ON claims(customer_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_claims_external_user ON claims(external_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_claims_awb ON claims(awb);

-- Photos attached to a claim. Kept apart from `files` (whose uploaded_by references users).
CREATE TABLE IF NOT EXISTS claim_files (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims(id),
  kind TEXT NOT NULL CHECK (kind IN ('FOTO_BARANG', 'SURAT_JALAN')),
  object_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_claim_files_claim ON claim_files(claim_id);

-- Timeline: every status change and comment, by whom.
CREATE TABLE IF NOT EXISTS claim_events (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claims(id),
  -- EXTERNAL / GMS / CLIENT
  actor_type TEXT NOT NULL CHECK (actor_type IN ('EXTERNAL', 'GMS', 'CLIENT')),
  actor_id TEXT,
  actor_nama TEXT NOT NULL,
  -- NULL for a plain comment that doesn't move the status.
  status_baru TEXT,
  komentar TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_claim_events_claim ON claim_events(claim_id, created_at);
