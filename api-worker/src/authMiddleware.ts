import type { Ctx, AuthedUser } from "./types";
import { sha256Hex } from "./crypto";
import { Errors } from "./http";
import { hasPermission, type Permission } from "./rbac";
import { clientIdRowsQuery, splitClientIdRows } from "./clientScope";

export async function loadUserFromRequest(ctx: Ctx): Promise<AuthedUser | null> {
  const authHeader = ctx.request.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();

  // One round trip: the session's user + every Client ID that user holds (with frozen flag).
  const [userRes, idsRes] = await ctx.env.DB.batch([
    ctx.env.DB.prepare(
      `SELECT u.id, u.nama, u.email, u.role, u.aktif, u.customer_id as primaryCustomerId, u.mitra_id as mitraId
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM mitras m WHERE m.kode_mitra = u.mitra_id AND (m.aktif = 0 OR m.deleted_at IS NOT NULL))`,
    ).bind(tokenHash, now),
    ctx.env.DB.prepare(clientIdRowsQuery("(SELECT s2.user_id FROM sessions s2 WHERE s2.token_hash = ?1)")).bind(tokenHash),
  ]);
  const row = (userRes.results?.[0] ?? null) as (Omit<AuthedUser, "customerIds"> & { primaryCustomerId: string | null }) | null;
  if (!row || row.aktif !== 1) return null;

  const ids = splitClientIdRows((idsRes.results ?? []) as { customer_id: string; frozen: number }[], row.primaryCustomerId);
  // Account tied to Client IDs that are ALL deactivated = frozen (same as before for single-ID accounts).
  // With several IDs, a deactivated one is just left out of customerIds.
  if (ids.assigned.length > 0 && ids.active.length === 0) return null;
  const { primaryCustomerId: _primary, ...user } = row;
  return { ...user, customerIds: ids.active };
}

export function requireAuth(ctx: Ctx): AuthedUser {
  if (!ctx.user) throw Errors.unauthenticated();
  return ctx.user;
}

export function requirePermission(ctx: Ctx, permission: Permission): AuthedUser {
  const user = requireAuth(ctx);
  if (!hasPermission(user.role, permission)) throw Errors.forbidden();
  return user;
}
