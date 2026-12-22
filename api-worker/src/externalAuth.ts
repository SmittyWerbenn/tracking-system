// Sessions for External Users (gms-mobile app). Separate from staff/client `sessions` on purpose:
// a token from one side is never valid on the other.
import type { Ctx } from "./types";
import { Errors } from "./http";
import { randomToken, sha256Hex, newId } from "./crypto";

export interface ExternalUser {
  id: string;
  nama: string;
  email: string | null;
  telepon: string | null;
}

/** Sessions last 30 days: the app keeps the user signed in like other mobile apps. */
const EXTERNAL_SESSION_DAYS = 30;

function bearer(ctx: Ctx): string | null {
  const h = ctx.request.headers.get("Authorization");
  if (!h?.startsWith("Bearer ")) return null;
  return h.slice("Bearer ".length).trim() || null;
}

export async function requireExternal(ctx: Ctx): Promise<ExternalUser> {
  const token = bearer(ctx);
  if (!token) throw Errors.unauthenticated();
  const row = await ctx.env.DB.prepare(
    `SELECT u.id, u.nama, u.email, u.telepon
     FROM external_sessions s JOIN external_users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.deleted_at IS NULL AND u.aktif = 1`,
  )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<ExternalUser>();
  if (!row) throw Errors.unauthenticated();
  return row;
}

export async function createExternalSession(ctx: Ctx, userId: string): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + EXTERNAL_SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(
      `INSERT INTO external_sessions (id, user_id, token_hash, created_at, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      newId(),
      userId,
      await sha256Hex(token),
      now.toISOString(),
      expiresAt,
      (ctx.request.headers.get("User-Agent") ?? "").slice(0, 200),
      ctx.request.headers.get("CF-Connecting-IP") ?? "unknown",
    ),
    ctx.env.DB.prepare(`UPDATE external_users SET last_login_at = ? WHERE id = ?`).bind(now.toISOString(), userId),
  ]);
  return { token, expiresAt };
}

export async function revokeCurrentExternalSession(ctx: Ctx): Promise<void> {
  const token = bearer(ctx);
  if (!token) return;
  await ctx.env.DB.prepare(`UPDATE external_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`)
    .bind(new Date().toISOString(), await sha256Hex(token))
    .run();
}

/** Indonesian phone number to 62xxxxxxxxx, or null when it isn't one. */
export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/[\s\-().]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (!/^\d+$/.test(d)) return null;
  if (d.startsWith("0")) d = `62${d.slice(1)}`;
  else if (d.startsWith("8")) d = `62${d}`;
  if (!/^628\d{7,12}$/.test(d)) return null;
  return d;
}
