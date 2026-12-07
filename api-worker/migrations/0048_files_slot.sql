-- Foto Bukti Serah Terima: up to 3 photos per group (barang / surat jalan), position = slot 1..3.
-- Legacy rows: the newest file of each POD group (the one that was shown) becomes slot 1; older replaced files stay NULL (ignored).
ALTER TABLE files ADD COLUMN slot INTEGER;
UPDATE files SET slot = 1
WHERE entity_type IN ('pod_barang', 'pod_surat_jalan')
  AND id = (SELECT f2.id FROM files f2 WHERE f2.entity_type = files.entity_type AND f2.entity_id = files.entity_id ORDER BY f2.created_at DESC, f2.id DESC LIMIT 1);
