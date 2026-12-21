-- Adds the "Hold Delivery" shipment status: a delivery paused mid-way (T1 postponed by the
-- client, T2 national-holiday traffic restriction). It is a tracking exception like Kendala /
-- Re-route / Penarikan and is NOT the order-level "Hold" from 0031 (which hides an order from
-- Driver/Mitra until it is released).
--
-- shipments.status has a CHECK listing the valid values and SQLite can't alter a CHECK in place,
-- so shipments is rebuilt like 0025 and 0031 did: rows copied to shipments_backup_0055, the table
-- dropped and recreated with the same columns (in production order, incl. everything added since
-- 0031 by ALTER TABLE) and the same indexes - only the status CHECK is wider - and the rows copied
-- back with foreign-key checking deferred to COMMIT. If anything were inconsistent the whole
-- migration rolls back untouched. The backup table is intentionally kept - drop it manually
-- after verifying.
--
-- The new LTL status "Penanganan Khusus" needs no schema change: it is stored as an ordinary
-- timeline log (ltl_stage SPECIAL_HANDLING_ORIGIN / SPECIAL_HANDLING_DESTINATION).
PRAGMA defer_foreign_keys = ON;

CREATE TABLE shipments_backup_0055 AS SELECT * FROM shipments;
DROP TABLE shipments;

CREATE TABLE shipments (
  awb TEXT PRIMARY KEY,
  tanggal_dibuat TEXT NOT NULL,
  jam_dibuat TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Dalam Persiapan','Berangkat','Transit','Dalam Perjalanan','Kendala','Tiba di Tujuan','Selesai / Terkirim','Dibatalkan','Re-route','Penarikan','Hold','Hold Delivery')),
  pengirim_nama TEXT NOT NULL,
  pengirim_telepon TEXT NOT NULL,
  pengirim_email TEXT NOT NULL,
  penerima_nama TEXT NOT NULL,
  penerima_telepon TEXT NOT NULL,
  penerima_email TEXT NOT NULL,
  alamat_asal TEXT NOT NULL,
  kota_asal TEXT NOT NULL,
  alamat_tujuan TEXT NOT NULL,
  kota_tujuan TEXT NOT NULL,
  deskripsi_barang TEXT NOT NULL DEFAULT '',
  layanan TEXT NOT NULL,
  berat_kg REAL NOT NULL,
  jumlah_koli INTEGER NOT NULL,
  truck_id TEXT REFERENCES trucks(id),
  email_terkirim INTEGER NOT NULL DEFAULT 0,
  email_terkirim_at TEXT,
  estimasi_tiba TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  updated_by TEXT,
  sla_value INTEGER,
  sla_unit TEXT,
  claim_status TEXT,
  claim_driver_id TEXT REFERENCES drivers(id),
  claim_requested_at TEXT,
  customer_id TEXT,
  mitra_id TEXT REFERENCES mitras(kode_mitra),
  deleted_at TEXT,
  created_by_role TEXT,
  created_by_name TEXT,
  reference TEXT,
  asuransi INTEGER NOT NULL DEFAULT 0,
  koli_asuransi TEXT,
  nilai_asuransi REAL,
  armada_type TEXT NOT NULL DEFAULT 'internal' CHECK (armada_type IN ('internal', 'sewa')),
  vehicle_plate TEXT,
  driver_name TEXT,
  driver_id TEXT REFERENCES drivers(id),
  internal_notes TEXT,
  packing_kayu INTEGER NOT NULL DEFAULT 0,
  has_transit INTEGER NOT NULL DEFAULT 0,
  requires_do_balik INTEGER NOT NULL DEFAULT 0,
  do_balik_status TEXT CHECK (do_balik_status IN ('pending', 'returned')),
  do_balik_returned_at TEXT,
  wooden_packing_colli TEXT,
  fleets TEXT,
  resi_token TEXT
);

INSERT INTO shipments (
  awb, tanggal_dibuat, jam_dibuat, status,
  pengirim_nama, pengirim_telepon, pengirim_email,
  penerima_nama, penerima_telepon, penerima_email,
  alamat_asal, kota_asal, alamat_tujuan, kota_tujuan,
  deskripsi_barang, layanan, berat_kg, jumlah_koli, truck_id,
  email_terkirim, email_terkirim_at, estimasi_tiba,
  created_at, updated_at, created_by, updated_by,
  sla_value, sla_unit, claim_status, claim_driver_id, claim_requested_at,
  customer_id, mitra_id, deleted_at, created_by_role, created_by_name,
  reference, asuransi, koli_asuransi, nilai_asuransi,
  armada_type, vehicle_plate, driver_name, driver_id, internal_notes,
  packing_kayu, has_transit, requires_do_balik, do_balik_status, do_balik_returned_at,
  wooden_packing_colli, fleets, resi_token
)
SELECT
  awb, tanggal_dibuat, jam_dibuat, status,
  pengirim_nama, pengirim_telepon, pengirim_email,
  penerima_nama, penerima_telepon, penerima_email,
  alamat_asal, kota_asal, alamat_tujuan, kota_tujuan,
  deskripsi_barang, layanan, berat_kg, jumlah_koli, truck_id,
  email_terkirim, email_terkirim_at, estimasi_tiba,
  created_at, updated_at, created_by, updated_by,
  sla_value, sla_unit, claim_status, claim_driver_id, claim_requested_at,
  customer_id, mitra_id, deleted_at, created_by_role, created_by_name,
  reference, asuransi, koli_asuransi, nilai_asuransi,
  armada_type, vehicle_plate, driver_name, driver_id, internal_notes,
  packing_kayu, has_transit, requires_do_balik, do_balik_status, do_balik_returned_at,
  wooden_packing_colli, fleets, resi_token
FROM shipments_backup_0055;

CREATE INDEX idx_shipments_customer_id ON shipments(customer_id);
CREATE INDEX idx_shipments_kota_asal ON shipments(kota_asal);
CREATE INDEX idx_shipments_kota_tujuan ON shipments(kota_tujuan);
CREATE INDEX idx_shipments_mitra_id ON shipments(mitra_id);
CREATE INDEX idx_shipments_status ON shipments(status);
CREATE INDEX idx_shipments_tanggal_dibuat ON shipments(tanggal_dibuat);
CREATE INDEX idx_shipments_truck_id ON shipments(truck_id);
CREATE INDEX idx_shipments_deleted ON shipments(deleted_at);
CREATE INDEX idx_shipments_deleted_created ON shipments(deleted_at, tanggal_dibuat, jam_dibuat);
CREATE UNIQUE INDEX idx_shipments_customer_reference ON shipments(customer_id, reference COLLATE NOCASE) WHERE reference IS NOT NULL;
CREATE INDEX idx_shipments_armada_type ON shipments(armada_type, truck_id);
CREATE INDEX idx_shipments_do_balik ON shipments(requires_do_balik, do_balik_status);
CREATE UNIQUE INDEX idx_shipments_resi_token ON shipments (resi_token);
