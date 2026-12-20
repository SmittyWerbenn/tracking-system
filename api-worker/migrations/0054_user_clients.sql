-- Satu akun user (Client / Viewer) bisa memegang beberapa Client ID sekaligus (mis. TATA + TATALK).
-- Aditif: tabel baru + salin isi users.customer_id. Kolom users.customer_id TIDAK dihapus; tetap diisi
-- Client ID utama (pertama dipilih) supaya worker versi lama tetap jalan bila perlu rollback.
CREATE TABLE IF NOT EXISTS user_clients (
  user_id     TEXT NOT NULL,
  customer_id TEXT NOT NULL COLLATE NOCASE,   -- clients.customer_id
  created_at  TEXT NOT NULL,
  created_by  TEXT,
  PRIMARY KEY (user_id, customer_id)
);
CREATE INDEX IF NOT EXISTS idx_user_clients_customer ON user_clients (customer_id);

INSERT OR IGNORE INTO user_clients (user_id, customer_id, created_at, created_by)
  SELECT id, customer_id, COALESCE(updated_at, created_at), 'migration-0054'
  FROM users
  WHERE customer_id IS NOT NULL AND customer_id != '';
