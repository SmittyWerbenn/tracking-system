// Scope data untuk akun Mitra. Semua pengecekan "resi ini boleh dilihat Mitra?" WAJIB lewat helper di file ini.
// Aturan owner (2026-12-22): Mitra hanya melihat resi yang diteruskan kepadanya; begitu Terkirim resi terkunci untuk
// Mitra, dan 24 jam setelah Terkirim dicatat resi hilang dari akunnya (data tetap utuh untuk admin dan client).
import type { AuthedUser } from "./types";

export const MITRA_VISIBLE_AFTER_DELIVERY_MS = 24 * 60 * 60 * 1000;
const DELIVERED = "Selesai / Terkirim";

type MitraActor = Pick<AuthedUser, "mitraId">;

/**
 * Kondisi SQL pembatas Mitra. `table` = nama / alias tabel shipments di query pemanggil.
 * Patokan 24 jam adalah waktu server saat Terkirim dicatat (bukan tanggal kejadian yang bisa diisi mundur).
 */
export function mitraScopeSql(actor: MitraActor, table = "shipments", nowMs = Date.now()): { sql: string; params: (string | null)[] } {
  const deliveredAt = `COALESCE(
    (SELECT p_ms.delivered_at FROM shipment_pod p_ms WHERE p_ms.awb = ${table}.awb),
    (SELECT MIN(e_ms.input_at) FROM shipment_timeline_events e_ms WHERE e_ms.awb = ${table}.awb AND e_ms.type = '${DELIVERED}'),
    ${table}.updated_at)`;
  return {
    sql: `(${table}.mitra_id = ? AND (${table}.status != '${DELIVERED}' OR ${deliveredAt} > ?))`,
    params: [actor.mitraId, new Date(nowMs - MITRA_VISIBLE_AFTER_DELIVERY_MS).toISOString()],
  };
}

/** Status resi bila masih boleh dilihat Mitra ini; null bila bukan miliknya atau sudah lewat 24 jam sejak Terkirim. */
export async function mitraVisibleShipment(db: D1Database, actor: MitraActor, awb: string): Promise<{ status: string; delivered: boolean } | null> {
  const scope = mitraScopeSql(actor);
  const row = await db
    .prepare(`SELECT status FROM shipments WHERE awb = ? AND deleted_at IS NULL AND ${scope.sql}`)
    .bind(awb, ...scope.params)
    .first<{ status: string }>();
  return row ? { status: row.status, delivered: row.status === DELIVERED } : null;
}

/** AWB pemilik sebuah file: entity_id berupa AWB, atau id log tracking (timeline_photo). null = bukan file pengiriman. */
export async function shipmentAwbOfEntity(db: D1Database, entityId: string | null): Promise<string | null> {
  if (!entityId) return null;
  const row = await db
    .prepare(`SELECT awb FROM shipments WHERE awb = ?1 UNION SELECT awb FROM shipment_timeline_events WHERE id = ?1 LIMIT 1`)
    .bind(entityId)
    .first<{ awb: string }>();
  return row?.awb ?? null;
}
