-- Laporan Otomatis: opsi data (status, periode), jadwal (harian / mingguan, jam) dan BCC per laporan client.
-- Aditif: nilai default = perilaku sebelumnya (semua status, bulan berjalan, harian pukul 11 dan 17 WIB, tanpa BCC).
ALTER TABLE client_report_settings ADD COLUMN filter_status TEXT NOT NULL DEFAULT 'semua';   -- 'semua' | 'proses' (belum selesai / dibatalkan)
ALTER TABLE client_report_settings ADD COLUMN periode TEXT NOT NULL DEFAULT 'bulan';         -- 'bulan' (bulan berjalan) | 'dari' (tanggal_mulai s.d. sekarang) | 'semua'
ALTER TABLE client_report_settings ADD COLUMN tanggal_mulai TEXT;                            -- YYYY-MM-DD, hanya untuk periode 'dari'
ALTER TABLE client_report_settings ADD COLUMN frekuensi TEXT NOT NULL DEFAULT 'harian';      -- 'harian' | 'mingguan'
ALTER TABLE client_report_settings ADD COLUMN hari_kirim INTEGER NOT NULL DEFAULT 1;         -- 1 = Senin .. 7 = Minggu, hanya untuk 'mingguan'
ALTER TABLE client_report_settings ADD COLUMN jam_1 INTEGER NOT NULL DEFAULT 11;             -- jam laporan pertama, 0-23 WIB
ALTER TABLE client_report_settings ADD COLUMN jam_2 INTEGER DEFAULT 17;                      -- jam laporan kedua, NULL = tidak ada
ALTER TABLE client_report_settings ADD COLUMN penerima_bcc TEXT NOT NULL DEFAULT '[]';       -- JSON array email
