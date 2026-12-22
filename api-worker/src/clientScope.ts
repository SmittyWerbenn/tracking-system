// Scope data per Client ID untuk akun Client / Viewer.
// Satu akun bisa memegang beberapa Client ID (tabel user_clients, migrasi 0054). Semua pengecekan
// "data ini milik client si user?" WAJIB lewat helper di file ini, jangan membandingkan satu Client ID
// sendiri-sendiri, supaya aturan isolasi data antar client ada di satu tempat.
import type { AuthedUser } from "./types";

type ScopeActor = Pick<AuthedUser, "role" | "customerIds">;

/** SQL: semua Client ID yang dipegang user `userIdExpr` (user_clients + users.customer_id lama sebagai cadangan). */
export function userClientIdsSql(userIdExpr: string): string {
  return `SELECT uc.customer_id FROM user_clients uc WHERE uc.user_id = ${userIdExpr}
          UNION SELECT u_cid.customer_id FROM users u_cid WHERE u_cid.id = ${userIdExpr} AND u_cid.customer_id IS NOT NULL AND u_cid.customer_id != ''`;
}

/** SQL kondisi: Client ID `idExpr` dibekukan (nonaktif / dihapus) di master clients. Client ID tanpa baris master = aktif. */
export function clientFrozenSql(idExpr: string): string {
  return `EXISTS (SELECT 1 FROM clients c_frz WHERE c_frz.customer_id = ${idExpr} AND (c_frz.aktif = 0 OR c_frz.deleted_at IS NOT NULL))`;
}

/** Hasil baca Client ID seorang user: semua yang ditugaskan + yang masih aktif (urutan: utama dulu). */
export interface UserClientIds {
  assigned: string[];
  active: string[];
}

export function splitClientIdRows(rows: { customer_id: string; frozen: number }[], primary: string | null): UserClientIds {
  const sorted = [...rows].sort((a, b) => {
    const pa = primary && a.customer_id.toLowerCase() === primary.toLowerCase() ? 0 : 1;
    const pb = primary && b.customer_id.toLowerCase() === primary.toLowerCase() ? 0 : 1;
    return pa - pb || a.customer_id.localeCompare(b.customer_id);
  });
  const assigned: string[] = [];
  const active: string[] = [];
  for (const r of sorted) {
    if (assigned.some((x) => x.toLowerCase() === r.customer_id.toLowerCase())) continue;
    assigned.push(r.customer_id);
    if (!r.frozen) active.push(r.customer_id);
  }
  return { assigned, active };
}

/**
 * Query + bind untuk membaca Client ID user (dipakai login dan /api/auth/me).
 * Placeholder dipakai DUA kali di SQL, jadi harus bernomor (?1), bukan "?": D1 menolak query bila
 * jumlah nilai bind tidak sama dengan jumlah parameter (login sempat 500 karena ini, 2026-12-21).
 */
export function clientIdRowsQuery(userIdPlaceholder = "?1"): string {
  return `SELECT ids.customer_id, CASE WHEN ${clientFrozenSql("ids.customer_id")} THEN 1 ELSE 0 END AS frozen
          FROM (${userClientIdsSql(userIdPlaceholder)}) ids`;
}

/** Akun yang datanya dibatasi ke Client ID-nya sendiri: semua Client, dan Viewer yang terikat client. */
export function isCustomerScoped(actor: ScopeActor): boolean {
  return actor.role === "Client" || (actor.role === "Viewer" && actor.customerIds.length > 0);
}

/** true bila `customerId` termasuk Client ID aktif milik user. null / kosong selalu false. */
export function ownsCustomer(actor: Pick<AuthedUser, "customerIds">, customerId: string | null | undefined): boolean {
  if (!customerId) return false;
  const key = customerId.toLowerCase();
  return actor.customerIds.some((id) => id.toLowerCase() === key);
}

/**
 * Kondisi SQL pembatas client untuk kolom `column` (mis. "s.customer_id").
 * Akun tanpa Client ID aktif mendapat "1 = 0" (tidak melihat apa pun), tidak pernah "semua".
 */
export function customerScopeSql(actor: Pick<AuthedUser, "customerIds">, column: string): { sql: string; params: string[] } {
  const ids = actor.customerIds;
  if (ids.length === 0) return { sql: "1 = 0", params: [] };
  if (ids.length === 1) return { sql: `${column} = ?`, params: [ids[0]] };
  return { sql: `${column} IN (${ids.map(() => "?").join(", ")})`, params: [...ids] };
}

/**
 * Client ID untuk order baru oleh akun Client: wajib salah satu Client ID aktif miliknya.
 * Satu Client ID = otomatis. Lebih dari satu = wajib dipilih (tidak ada default, supaya prefix AWB tidak salah).
 * Mengembalikan ejaan resmi milik user, atau pesan error.
 */
export function resolveClientCustomerId(actor: Pick<AuthedUser, "customerIds">, requested: string | null | undefined): { id: string } | { error: string } {
  const req = requested?.trim();
  if (!req) {
    if (actor.customerIds.length === 1) return { id: actor.customerIds[0] };
    if (actor.customerIds.length === 0) return { error: "Akun Anda belum terhubung ke Client ID aktif. Hubungi admin GMS." };
    return { error: "Pilih Client ID untuk pengiriman ini." };
  }
  const match = actor.customerIds.find((id) => id.toLowerCase() === req.toLowerCase());
  return match ? { id: match } : { error: "Client ID tidak terdaftar untuk akun Anda." };
}

/** SQL subquery: every (user_id, customer_id) link - user_clients plus legacy users.customer_id. */
export const USER_CLIENT_PAIRS_SQL = `(SELECT uc_p.user_id, uc_p.customer_id FROM user_clients uc_p
   UNION SELECT u_p.id AS user_id, u_p.customer_id FROM users u_p WHERE u_p.customer_id IS NOT NULL AND u_p.customer_id != '')`;
