-- Laporan harian otomatis per Client ID (Konfigurasi > Laporan Otomatis, Superadmin / Admin).
-- Aditif: tabel baru saja, data lama tidak disentuh. Client tanpa baris di sini = tidak dikirimi laporan.
CREATE TABLE IF NOT EXISTS client_report_settings (
  client_id   TEXT PRIMARY KEY,               -- clients.customer_id
  aktif       INTEGER NOT NULL DEFAULT 0,     -- 0 = Non-aktif: tidak dikirim sama sekali, pengaturan tetap tersimpan
  subject     TEXT NOT NULL,                  -- boleh berisi placeholder {client_id} {nama_client} {tanggal} {jam_laporan} {jumlah_pengiriman}
  body        TEXT NOT NULL,                  -- teks biasa (baris baru dipertahankan), placeholder sama dengan subject
  penerima_to TEXT NOT NULL DEFAULT '[]',     -- JSON array email
  penerima_cc TEXT NOT NULL DEFAULT '[]',     -- JSON array email
  diubah_oleh TEXT,
  diubah_pada TEXT
);

-- Riwayat pengiriman (jadwal 11/17 + "Kirim Uji Sekarang"). Satu baris per client per tanggal per jadwal:
-- unique index di bawah mencegah kirim ganda bila cron terpicu dua kali. Kiriman uji (slot = 'test') tidak dibatasi.
CREATE TABLE IF NOT EXISTS client_report_runs (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL,
  tanggal           TEXT NOT NULL,            -- tanggal laporan (WIB) YYYY-MM-DD
  slot              TEXT NOT NULL,            -- '11' | '17' | 'test'
  status            TEXT NOT NULL,            -- 'sending' | 'sent' | 'failed'
  jumlah_pengiriman INTEGER,
  penerima          TEXT,                     -- "To: a@x; CC: b@y"
  error             TEXT,
  dikirim_oleh      TEXT,                     -- nama user untuk kiriman uji, 'System' untuk jadwal
  created_at        TEXT NOT NULL,
  finished_at       TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_report_runs_slot ON client_report_runs (client_id, tanggal, slot) WHERE slot != 'test';
CREATE INDEX IF NOT EXISTS idx_client_report_runs_client ON client_report_runs (client_id, created_at);
