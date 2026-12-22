-- Laporan Otomatis kini berisi semua pengiriman bulan berjalan (keputusan owner 2026-12-22), bukan hanya hari ini.
-- Kalimat bawaan di isi email yang sudah tersimpan disesuaikan; kalimat yang sudah diubah admin tidak disentuh.
-- Jalankan SETELAH deploy gms-api yang mengenal placeholder {periode}.
UPDATE client_report_settings
SET body = replace(body,
  'Berikut laporan pengiriman Client ID {client_id} tanggal {tanggal} sampai pukul {jam_laporan}.',
  'Berikut laporan pengiriman Client ID {client_id} yang dibuat periode {periode} sampai pukul {jam_laporan}.');
