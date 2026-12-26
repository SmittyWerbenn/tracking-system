// Notifications of the gms-mobile app: a row in the recipient's inbox + a push to their phones.
// A notification never fails the action that caused it, and its text never carries internal comments:
// a push is shown on a locked screen.
import type { Ctx, Env } from "./types";
import { newId } from "./crypto";
import { sendPush } from "./fcm";
import { USER_CLIENT_PAIRS_SQL } from "./clientScope";

export type NotifyOwner = { type: "EXTERNAL" | "USER"; id: string };

export interface AppNotification {
  judul: string;
  isi: string;
  linkType: "CLAIM" | "PICKUP";
  linkId: string;
}

/** Phones per push round. A Worker request may only make a limited number of subrequests. */
const MAX_PUSH_DEVICES = 30;
const KEEP_DAYS = 90;

async function deliver(env: Env, owners: NotifyOwner[], n: AppNotification): Promise<void> {
  if (owners.length === 0) return;
  const now = new Date().toISOString();
  await env.DB.batch(
    owners.map((o) =>
      env.DB.prepare(
        `INSERT INTO app_notifications (id, owner_type, owner_id, judul, isi, link_type, link_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(newId(), o.type, o.id, n.judul, n.isi, n.linkType, n.linkId, now),
    ),
  );
  if (!env.FCM_SERVICE_ACCOUNT) return;
  const devices = await env.DB.prepare(
    `SELECT token FROM push_devices WHERE (owner_type || ':' || owner_id) IN (SELECT value FROM json_each(?)) ORDER BY updated_at DESC LIMIT ?`,
  )
    .bind(JSON.stringify(owners.map((o) => `${o.type}:${o.id}`)), MAX_PUSH_DEVICES)
    .all<{ token: string }>();
  const gone = await sendPush(env, (devices.results ?? []).map((d) => d.token), {
    title: n.judul,
    body: n.isi,
    data: { linkType: n.linkType, linkId: n.linkId },
  });
  if (gone.length) await env.DB.batch(gone.map((t) => env.DB.prepare(`DELETE FROM push_devices WHERE token = ?`).bind(t)));
}

async function notify(ctx: Ctx, owners: (env: Env) => Promise<NotifyOwner[]>, n: AppNotification): Promise<void> {
  const job = (async () => {
    try {
      await deliver(ctx.env, await owners(ctx.env), n);
    } catch (err) {
      console.error(JSON.stringify({ module: "AppNotify", event: "failed", requestId: ctx.requestId, error: err instanceof Error ? err.message : String(err) }));
    }
  })();
  // On Cloudflare the answer doesn't wait for Firebase; in tests (no execution context) it does.
  if (ctx.waitUntil) ctx.waitUntil(job);
  else await job;
}

/** Every active Superadmin / Admin. */
export function notifyGms(ctx: Ctx, n: AppNotification) {
  return notify(
    ctx,
    async (env) => {
      const rows = await env.DB.prepare(`SELECT id FROM users WHERE role IN ('Superadmin', 'Admin') AND aktif = 1 AND deleted_at IS NULL`).all<{ id: string }>();
      return (rows.results ?? []).map((r) => ({ type: "USER" as const, id: r.id }));
    },
    n,
  );
}

/** Active Client accounts holding this Client ID. */
export function notifyClient(ctx: Ctx, customerId: string, n: AppNotification) {
  return notify(
    ctx,
    async (env) => {
      const rows = await env.DB.prepare(
        `SELECT DISTINCT u.id FROM ${USER_CLIENT_PAIRS_SQL} p JOIN users u ON u.id = p.user_id
         WHERE lower(p.customer_id) = lower(?) AND u.role = 'Client' AND u.aktif = 1 AND u.deleted_at IS NULL`,
      )
        .bind(customerId)
        .all<{ id: string }>();
      return (rows.results ?? []).map((r) => ({ type: "USER" as const, id: r.id }));
    },
    n,
  );
}

export function notifyExternal(ctx: Ctx, externalUserId: string, n: AppNotification) {
  return notify(
    ctx,
    async (env) => {
      const row = await env.DB.prepare(`SELECT id FROM external_users WHERE id = ? AND aktif = 1 AND deleted_at IS NULL`).bind(externalUserId).first<{ id: string }>();
      return row ? [{ type: "EXTERNAL", id: row.id }] : [];
    },
    n,
  );
}

/** Stops push to every phone of an account (password changed, account deleted). The app registers again on its next start. */
export function forgetDevicesStmt(env: Env, owner: NotifyOwner) {
  return env.DB.prepare(`DELETE FROM push_devices WHERE owner_type = ? AND owner_id = ?`).bind(owner.type, owner.id);
}

export async function purgeAppNotifications(env: Env): Promise<void> {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(`DELETE FROM app_notifications WHERE created_at < ?`).bind(cutoff).run();
}
