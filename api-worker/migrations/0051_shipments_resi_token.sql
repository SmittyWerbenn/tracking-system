-- Link resi publik permanen (gms-logistics.id/resi/{token}). Aditif: kolom baru + index unik.
-- Token = 64 karakter hex acak (256 bit), dibuat sekali per AWB dan tidak pernah berubah.
ALTER TABLE shipments ADD COLUMN resi_token TEXT;
-- Backfill resi lama (termasuk yang di Recycle Bin, agar tetap punya link bila dipulihkan).
UPDATE shipments SET resi_token = lower(hex(randomblob(32))) WHERE resi_token IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_shipments_resi_token ON shipments (resi_token);
