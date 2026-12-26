// Inbox + push device registration of the gms-mobile app. The same three routes exist twice, because External
// Users and GMS/Client accounts sign in through separate sessions: /api/ext/* and /api/app/*.
import type { Router } from "../router";
import type { Ctx } from "../types";
import { ok, Errors } from "../http";
import { parseJsonBody, reqString } from "../validate";
import { requireAuth } from "../authMiddleware";
import { requireExternal } from "../externalAuth";
import { googleClientIds } from "../googleAuth";
import { rateLimit } from "../captcha";
import { parsePagination, pageMeta } from "../pagination";
import type { NotifyOwner } from "../appNotify";

const HOUR = 60 * 60 * 1000;
/** Firebase tokens are ~160 characters of this alphabet. */
const PUSH_TOKEN_RE = /^[A-Za-z0-9_:-]{20,512}$/;

function readToken(body: Record<string, unknown>): string {
  const token = reqString(body, "token", { max: 512 });
  if (!PUSH_TOKEN_RE.test(token)) throw Errors.badRequest("Token notifikasi tidak valid.");
  return token;
}

export function registerAppNotificationRoutes(router: Router) {
  // Read by the app at start. Nothing here is secret: a Google client ID is public by design.
  router.get("/api/public/app-config", async (ctx) =>
    ok({
      // First entry = the "Web application" client ID, which is the audience of the ID token on Android.
      googleServerClientId: googleClientIds(ctx.env)[0] ?? null,
      // Builds older than this must update before they can be used.
      minBuild: Number(ctx.env.APP_MIN_BUILD) || 0,
    }),
  );

  const owners: { prefix: string; who: (ctx: Ctx) => Promise<NotifyOwner> }[] = [
    { prefix: "/api/ext", who: async (ctx) => ({ type: "EXTERNAL", id: (await requireExternal(ctx)).id }) },
    { prefix: "/api/app", who: async (ctx) => ({ type: "USER", id: requireAuth(ctx).id }) },
  ];

  for (const { prefix, who } of owners) {
    router.get(`${prefix}/notifications`, async (ctx) => {
      const me = await who(ctx);
      const { page, limit, offset } = parsePagination(new URL(ctx.request.url));
      const count = await ctx.env.DB.prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(read_at IS NULL), 0) AS unread FROM app_notifications WHERE owner_type = ? AND owner_id = ?`,
      )
        .bind(me.type, me.id)
        .first<{ n: number; unread: number }>();
      const rows = await ctx.env.DB.prepare(
        `SELECT id, judul, isi, link_type AS linkType, link_id AS linkId, created_at AS createdAt, read_at AS readAt
         FROM app_notifications WHERE owner_type = ? AND owner_id = ? ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      )
        .bind(me.type, me.id, limit, offset)
        .all();
      return ok({ items: rows.results ?? [], unread: count?.unread ?? 0, meta: pageMeta(page, limit, count?.n ?? 0) });
    });

    router.post(`${prefix}/notifications/read-all`, async (ctx) => {
      const me = await who(ctx);
      await ctx.env.DB.prepare(`UPDATE app_notifications SET read_at = ? WHERE owner_type = ? AND owner_id = ? AND read_at IS NULL`)
        .bind(new Date().toISOString(), me.type, me.id)
        .run();
      return ok({ updated: true });
    });

    router.post(`${prefix}/devices`, async (ctx) => {
      const me = await who(ctx);
      await rateLimit(ctx.env, `push-device:${me.type}:${me.id}`, 60, HOUR);
      const token = readToken(await parseJsonBody(ctx.request));
      // Same phone, other account: the token moves to whoever signed in last.
      await ctx.env.DB.prepare(
        `INSERT INTO push_devices (token, owner_type, owner_id, platform, updated_at) VALUES (?, ?, ?, 'android', ?)
         ON CONFLICT(token) DO UPDATE SET owner_type = excluded.owner_type, owner_id = excluded.owner_id, updated_at = excluded.updated_at`,
      )
        .bind(token, me.type, me.id, new Date().toISOString())
        .run();
      return ok({ registered: true });
    });

    // POST, not DELETE: the token travels in the body so it never ends up in a URL log.
    router.post(`${prefix}/devices/remove`, async (ctx) => {
      const me = await who(ctx);
      const token = readToken(await parseJsonBody(ctx.request));
      await ctx.env.DB.prepare(`DELETE FROM push_devices WHERE token = ? AND owner_type = ? AND owner_id = ?`).bind(token, me.type, me.id).run();
      return ok({ removed: true });
    });
  }
}
