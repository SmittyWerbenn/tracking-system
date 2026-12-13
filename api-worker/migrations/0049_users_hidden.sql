-- Hidden accounts (e.g. internal IT testing): can log in normally, but never
-- appear in Manajemen User, the admin-email lookup or the daily report recipients.
ALTER TABLE users ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
