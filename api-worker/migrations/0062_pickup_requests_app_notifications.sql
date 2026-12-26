-- Fase 3 of the gms-mobile app: Request Pickup, the in-app notification inbox and push devices.
-- Only additive changes: new tables + indexes, no existing table is touched.

-- A pickup REQUEST made by an External User. It is not a shipment: GMS confirms it first and creates the AWB
-- itself; the AWB is then linked here so the requester can track it.
-- Status flow: DIAJUKAN -> DIKONFIRMASI -> DIJEMPUT. DITOLAK (GMS) and DIBATALKAN (requester) end it early.
CREATE TABLE IF NOT EXISTS pickup_requests (
  id TEXT PRIMARY KEY,
  -- Human number shown in the app, e.g. PKP-2026-00001.
  nomor TEXT NOT NULL,
  external_user_id TEXT NOT NULL REFERENCES external_users(id),
  status TEXT NOT NULL CHECK (status IN ('DIAJUKAN', 'DIKONFIRMASI', 'DIJEMPUT', 'DITOLAK', 'DIBATALKAN')),
  pic_nama TEXT NOT NULL,
  -- Normalised to 62xxxxxxxxx.
  pic_telepon TEXT NOT NULL,
  alamat_jemput TEXT NOT NULL,
  kota_jemput TEXT NOT NULL,
  penerima_nama TEXT NOT NULL,
  penerima_telepon TEXT NOT NULL,
  alamat_tujuan TEXT NOT NULL,
  kota_tujuan TEXT NOT NULL,
  -- WIB wall-clock schedule (YYYY-MM-DD, HH:mm). GMS may change it when confirming.
  tanggal_jemput TEXT NOT NULL,
  jam_jemput TEXT NOT NULL,
  jumlah_koli INTEGER NOT NULL,
  berat_kg REAL NOT NULL,
  volume_m3 REAL,
  kemasan TEXT NOT NULL CHECK (kemasan IN ('CURAH', 'BOX', 'PALET', 'LAINNYA')),
  deskripsi_barang TEXT NOT NULL,
  biaya_oleh TEXT NOT NULL CHECK (biaya_oleh IN ('PENGIRIM', 'PENERIMA')),
  asuransi INTEGER NOT NULL DEFAULT 0,
  -- Rupiah, required when asuransi = 1.
  nilai_barang INTEGER,
  packing_kayu INTEGER NOT NULL DEFAULT 0,
  catatan_driver TEXT,
  -- Filled by GMS once the shipment exists.
  awb TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pickup_requests_nomor ON pickup_requests(nomor);
CREATE INDEX IF NOT EXISTS idx_pickup_requests_status ON pickup_requests(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_pickup_requests_external ON pickup_requests(external_user_id, created_at);

CREATE TABLE IF NOT EXISTS pickup_events (
  id TEXT PRIMARY KEY,
  pickup_id TEXT NOT NULL REFERENCES pickup_requests(id),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('EXTERNAL', 'GMS')),
  actor_id TEXT,
  actor_nama TEXT NOT NULL,
  status_baru TEXT NOT NULL,
  -- Shown to the requester.
  pesan TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pickup_events_pickup ON pickup_events(pickup_id, created_at);

-- Notification inbox of the app, one row per recipient. (`notifications` is the older, AWB-bound email log.)
CREATE TABLE IF NOT EXISTS app_notifications (
  id TEXT PRIMARY KEY,
  -- EXTERNAL = external_users.id, USER = users.id (GMS staff / Client).
  owner_type TEXT NOT NULL CHECK (owner_type IN ('EXTERNAL', 'USER')),
  owner_id TEXT NOT NULL,
  judul TEXT NOT NULL,
  isi TEXT NOT NULL,
  link_type TEXT NOT NULL CHECK (link_type IN ('CLAIM', 'PICKUP')),
  link_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_app_notifications_owner ON app_notifications(owner_type, owner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_app_notifications_created ON app_notifications(created_at);

-- Firebase Installation ID (FID) of each signed-in phone: the push address. It belongs to one account at a time.
CREATE TABLE IF NOT EXISTS push_devices (
  fid TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('EXTERNAL', 'USER')),
  owner_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_devices_owner ON push_devices(owner_type, owner_id);

-- "Lupa kata sandi" of External Users: one open 6-digit code per account, sent to its email. Only the hash is kept.
CREATE TABLE IF NOT EXISTS external_password_resets (
  user_id TEXT PRIMARY KEY REFERENCES external_users(id),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);
