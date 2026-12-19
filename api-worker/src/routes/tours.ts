// In-app tutorial tours: which tour a user has already finished or skipped.
// Only the signed-in user's own rows are ever read or written.
import type { Router } from "../router";
import type { Ctx } from "../types";
import { ok, Errors } from "../http";
import { requireAuth } from "../authMiddleware";
import { parseJsonBody } from "../validate";

export type TourKey = "admin" | "client" | "driver";

/** The tour that belongs to a role; null = this role has no tour. */
export function tourKeyForRole(role: string): TourKey | null {
  if (role === "Superadmin" || role === "Admin") return "admin";
  if (role === "Client") return "client";
  if (role === "Driver") return "driver";
  return null;
}

export function registerTourRoutes(router: Router): void {
  router.get("/api/me/tours", async (ctx: Ctx) => {
    const actor = requireAuth(ctx);
    const rows = await ctx.env.DB.prepare(
      `SELECT tour_key, status, version, updated_at FROM user_tours WHERE user_id = ?`,
    )
      .bind(actor.id)
      .all<{ tour_key: string; status: string; version: number; updated_at: string }>();
    return ok({
      tourKey: tourKeyForRole(actor.role),
      items: (rows.results ?? []).map((r) => ({ tourKey: r.tour_key, status: r.status, version: r.version, updatedAt: r.updated_at })),
    });
  });

  router.post("/api/me/tours/:key", async (ctx: Ctx, params) => {
    const actor = requireAuth(ctx);
    const key = params.key;
    if (key !== tourKeyForRole(actor.role)) {
      throw Errors.badRequest("Panduan ini tidak tersedia untuk role Anda.");
    }
    const body = await parseJsonBody(ctx.request);
    const status = (body as Record<string, unknown>).status;
    if (status !== "completed" && status !== "skipped") {
      throw Errors.badRequest("Status panduan harus 'completed' atau 'skipped'.");
    }
    const rawVersion = (body as Record<string, unknown>).version;
    const version = Number.isInteger(rawVersion) && (rawVersion as number) >= 1 && (rawVersion as number) <= 1000 ? (rawVersion as number) : 1;
    const now = new Date().toISOString();
    await ctx.env.DB.prepare(
      `INSERT INTO user_tours (user_id, tour_key, status, version, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, tour_key) DO UPDATE SET status = excluded.status, version = excluded.version, updated_at = excluded.updated_at`,
    )
      .bind(actor.id, key, status, version, now)
      .run();
    return ok({ tourKey: key, status, version, updatedAt: now });
  });
}
