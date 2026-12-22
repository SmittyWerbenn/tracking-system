import type { Router } from "../router";
import { isCustomerScoped, customerScopeSql } from "../clientScope";
import { mitraScopeSql } from "../mitraScope";
import type { Ctx } from "../types";
import { ok } from "../http";
import { requirePermission } from "../authMiddleware";
import { driverVisibleLayananSql } from "../driverScope";
import { loadHolidays } from "../holidays";
import { lastEventBeforeSql, stagnantCutoff } from "../stagnant";

export function registerDashboardRoutes(router: Router) {
  router.get("/api/dashboard/stats", async (ctx: Ctx) => {
    const actor = requirePermission(ctx, "shipments.view");
    const url = new URL(ctx.request.url);
    const stagnantDays = Number(url.searchParams.get("stagnantDays") ?? "3") || 3;
    // Same rule as the ?macet= filter in Data Pengiriman, so the card and the list it opens agree.
    const cutoff = stagnantCutoff(stagnantDays, await loadHolidays(ctx.env.DB));
    // Client's dashboard numbers must only reflect its own customer's
    // shipments - trucks/feedback stats stay global since those aren't
    // customer-scoped data. Mitra is scoped the same way, by mitra_id.
    // Dashboard feedback stats (avgRating) must also respect scoping:
    // Client/Viewer with customerId only sees ratings for their own AWBs.
    const custScope = isCustomerScoped(actor);
    const mitraScope = actor.role === "Mitra" ? mitraScopeSql(actor) : null;
    const custScopeSql = customerScopeSql(actor, "customer_id");
    const custWhere = custScope ? `AND ${custScopeSql.sql}` : mitraScope ? `AND ${mitraScope.sql}` : "";
    const custBind = (...extra: unknown[]) =>
      custScope ? [...extra, ...custScopeSql.params] : mitraScope ? [...extra, ...mitraScope.params] : extra;
    // Cancelled orders are internal-admin/owning-customer data only - never
    // counted or listed for Viewer/Driver/Mitra, even in aggregate stats.
    const hideCancelled = actor.role === "Viewer" || actor.role === "Driver" || actor.role === "Mitra";
    const cancelWhere = (hideCancelled ? `AND status != 'Dibatalkan'` : "") + (actor.role === "Driver" || actor.role === "Mitra" ? ` AND status != 'Hold'` : "")
      // LTL / LCL / Air Express are never shown to Driver accounts (see driverScope.ts).
      + (actor.role === "Driver" ? ` AND ${driverVisibleLayananSql()}` : "");

    // Average rating: scoped for Client/Viewer/Mitra, global for others.
    const ratingWhere = custScope
      ? `WHERE f.awb IN (SELECT awb FROM shipments WHERE ${custScopeSql.sql})`
      : mitraScope
        ? `WHERE f.awb IN (SELECT awb FROM shipments WHERE ${mitraScope.sql})`
        : "";
    const ratingBind: unknown[] = custScope ? custScopeSql.params : mitraScope ? mitraScope.params : [];

    const [byStatus, total, stagnant, trucks, avgRating, recent] = await Promise.all([
      ctx.env.DB.prepare(`SELECT status, COUNT(*) as c FROM shipments WHERE deleted_at IS NULL ${custWhere} ${cancelWhere} GROUP BY status`)
        .bind(...custBind())
        .all<{ status: string; c: number }>(),
      ctx.env.DB.prepare(`SELECT COUNT(*) as c FROM shipments WHERE deleted_at IS NULL ${custWhere} ${cancelWhere}`)
        .bind(...custBind())
        .first<{ c: number }>(),
      ctx.env.DB.prepare(
        `SELECT COUNT(*) as c FROM shipments WHERE deleted_at IS NULL AND status NOT IN ('Selesai / Terkirim', 'Dibatalkan', 'Hold') AND ${lastEventBeforeSql("shipments.awb")} ${custWhere}${actor.role === "Driver" ? ` AND ${driverVisibleLayananSql()}` : ""}`,
      )
        .bind(...custBind(cutoff))
        .first<{ c: number }>(),
      // A Client's fleet numbers cover only its own dedicated units; a Mitra gets no fleet numbers at all.
      mitraScope
        ? Promise.resolve({ results: [] as { status: string; c: number }[] })
        : custScope
        ? ctx.env.DB.prepare(
            // A truck dedicated to several of the account's Client IDs is still counted once.
            `SELECT t.status, COUNT(*) as c FROM trucks t
             WHERE t.deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM fleet_client_assignments a WHERE a.truck_id = t.id AND a.status = 'ACTIVE' AND ${customerScopeSql(actor, "a.customer_id").sql})
             GROUP BY t.status`,
          ).bind(...customerScopeSql(actor, "a.customer_id").params).all<{ status: string; c: number }>()
        : ctx.env.DB.prepare(`SELECT status, COUNT(*) as c FROM trucks WHERE deleted_at IS NULL GROUP BY status`).all<{ status: string; c: number }>(),
      ctx.env.DB.prepare(
        `SELECT AVG(f.rating) as avg FROM feedback f ${ratingWhere}`,
      )
        .bind(...ratingBind)
        .first<{ avg: number | null }>(),
      ctx.env.DB.prepare(
        `SELECT awb, status, kota_asal, kota_tujuan, tanggal_dibuat FROM shipments WHERE deleted_at IS NULL ${custWhere} ${cancelWhere} ORDER BY tanggal_dibuat DESC, jam_dibuat DESC LIMIT 5`,
      )
        .bind(...custBind())
        .all(),
    ]);

    const statusCounts: Record<string, number> = {};
    for (const row of byStatus.results ?? []) statusCounts[row.status] = row.c;

    const truckCounts: Record<string, number> = {};
    for (const row of trucks.results ?? []) truckCounts[row.status] = row.c;
    const totalTrucks = Object.values(truckCounts).reduce((a, b) => a + b, 0);

    return ok({
      totalShipments: total?.c ?? 0,
      statusCounts,
      stagnantCount: stagnant?.c ?? 0,
      totalTrucks,
      truckOnTrip: truckCounts["On Trip"] ?? 0,
      avgRating: avgRating?.avg ?? null,
      recentShipments: recent.results,
    });
  });
}
