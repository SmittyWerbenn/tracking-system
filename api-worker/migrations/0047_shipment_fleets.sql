-- Multi-Armada & Multi-Driver per AWB.
-- fleets: JSON [{"plate":"E9733HA","driver":"Nurohman"},...], the canonical list of every armada of the AWB.
-- vehicle_plate / driver_name stay as joined text ("A, B" / "N1, N2") for search and legacy readers.
-- D1/SQLite TEXT has no length cap; the 500-char limit is enforced by the API (src/armada.ts).
-- Existing rows stay NULL: clients derive a single entry from vehicle_plate / driver_name.
ALTER TABLE shipments ADD COLUMN fleets TEXT;
