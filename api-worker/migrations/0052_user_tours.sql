-- Tutorial tour progress, per account and per tour (one tour per role group:
-- 'admin' = Superadmin/Admin, 'client' = Client, 'driver' = Driver).
-- A row means the tour has been finished or skipped, so it is not started
-- automatically again; the "Panduan" menu can still replay it at any time.
-- Additive: new table only.
CREATE TABLE IF NOT EXISTS user_tours (
  user_id TEXT NOT NULL,
  tour_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed', 'skipped')),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, tour_key)
);
