-- Laporan Otomatis multi Client ID: satu pengaturan laporan bisa menyertakan Client ID lain (mis. TATA + TATALK).
-- Aditif: default '[]' = perilaku lama (hanya data client_id pemilik pengaturan).
ALTER TABLE client_report_settings ADD COLUMN client_ids_tambahan TEXT NOT NULL DEFAULT '[]'; -- JSON array clients.customer_id
