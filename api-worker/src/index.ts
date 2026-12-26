import type { Env, Ctx } from "./types";
import { Router } from "./router";
import { ok, errorResponse, Errors } from "./http";
import { loadUserFromRequest } from "./authMiddleware";
import { registerAuthRoutes } from "./routes/auth";
import { registerUserRoutes } from "./routes/users";
import { registerMitraRoutes } from "./routes/mitras";
import { registerLayananRoutes } from "./routes/layanan";
import { registerLocationRoutes } from "./routes/locations";
import { registerTruckRoutes } from "./routes/trucks";
import { registerShipmentRoutes } from "./routes/shipments";
import { registerTrackingHistoryRoutes } from "./routes/trackingHistory";
import { registerHolidayRoutes } from "./routes/holidays";
import { registerFeedbackRoutes } from "./routes/feedback";
import { registerNotificationRoutes } from "./routes/notifications";
import { registerAuditLogRoutes } from "./routes/auditlog";
import { registerSettingsRoutes } from "./routes/settings";
import { registerHelpRoutes } from "./routes/help";
import { registerFileRoutes } from "./routes/files";
import { registerPublicRoutes } from "./routes/public";
import { registerChatRoutes } from "./routes/chat";
import { registerCaptchaRoutes } from "./routes/captcha";
import { purgeCaptchaData } from "./captcha";
import { registerOngkirRoutes } from "./routes/ongkir";
import { registerRecoveryRoutes } from "./routes/recovery";
import { registerDashboardRoutes } from "./routes/dashboard";
import { registerDriverRoutes } from "./routes/driver";
import { registerRecycleRoutes } from "./routes/recycle";
import { registerCancellationRoutes } from "./routes/cancellation";
import { registerHoldRoutes } from "./routes/hold";
import { registerRatePublishRoutes } from "./routes/ratepublish";
import { registerClientLogoRoutes } from "./routes/clientlogos";
import { registerDailyReportRoutes } from "./routes/dailyReport";
import { runDailyReport, type ReportSlot } from "./dailyReport";
import { registerClientReportRoutes } from "./routes/clientReports";
import { registerTourRoutes } from "./routes/tours";
import { registerExternalRoutes } from "./routes/external";
import { registerClaimRoutes } from "./routes/claims";
import { registerPickupRoutes } from "./routes/pickups";
import { registerAppNotificationRoutes } from "./routes/appNotifications";
import { purgeAppNotifications } from "./appNotify";
import { runClientReports } from "./clientReport";

export const router = new Router();
registerAuthRoutes(router);
registerUserRoutes(router);
registerMitraRoutes(router);
registerLayananRoutes(router);
registerLocationRoutes(router);
registerTruckRoutes(router);
registerShipmentRoutes(router);
registerTrackingHistoryRoutes(router);
registerFeedbackRoutes(router);
registerNotificationRoutes(router);
registerAuditLogRoutes(router);
registerSettingsRoutes(router);
registerHelpRoutes(router);
registerFileRoutes(router);
registerPublicRoutes(router);
registerCaptchaRoutes(router);
registerOngkirRoutes(router);
registerRecoveryRoutes(router);
registerDashboardRoutes(router);
registerDriverRoutes(router);
registerRecycleRoutes(router);
registerCancellationRoutes(router);
registerHoldRoutes(router);
registerRatePublishRoutes(router);
registerClientLogoRoutes(router);
registerDailyReportRoutes(router);
registerClientReportRoutes(router);
registerTourRoutes(router);
registerHolidayRoutes(router);
registerChatRoutes(router);
registerExternalRoutes(router);
registerClaimRoutes(router);
registerPickupRoutes(router);
registerAppNotificationRoutes(router);

router.get("/api/health", async () => ok({ status: "ok", time: new Date().toISOString() }));

function corsHeaders(origin: string | null, allowedOrigins: string[]): HeadersInit {
  const allowed = origin !== null && allowedOrigins.includes(origin);
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Request-ID, X-Human-Pass",
    Vary: "Origin",
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=()",
  "Cache-Control": "no-store",
};

function withSecurity(headers: Headers): Headers {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (k !== "Cache-Control" || !headers.has(k)) headers.set(k, v);
  return headers;
}

/** Must match the hourly entry in wrangler.toml [triggers]. */
const CLIENT_REPORT_CRON = "0 * * * *";

export default {
  async fetch(request: Request, env: Env, exec?: ExecutionContext): Promise<Response> {
    const allowedOrigins = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin, allowedOrigins);
    const requestId = request.headers.get("X-Request-ID") || crypto.randomUUID();
    const startedAt = Date.now();

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: withSecurity(new Headers(cors)) });
    }

    const url = new URL(request.url);
    const ctx: Ctx = { env, request, user: null, requestId, waitUntil: exec ? (work) => exec.waitUntil(work) : undefined };

    try {
      ctx.user = await loadUserFromRequest(ctx);
      const response = await router.handle(ctx, url.pathname);
      const finalResponse = response ?? errorResponse(Errors.notFound("Endpoint tidak ditemukan."), requestId, cors);
      const headers = new Headers(finalResponse.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v as string);
      headers.set("X-Request-ID", requestId);
      withSecurity(headers);

      console.log(
        JSON.stringify({
          requestId,
          method: request.method,
          path: url.pathname,
          status: response ? finalResponse.status : 404,
          durationMs: Date.now() - startedAt,
          userId: ctx.user?.id ?? null,
        }),
      );

      return new Response(finalResponse.body, { status: finalResponse.status, headers });
    } catch (err) {
      const resp = errorResponse(err, requestId, cors);
      const headers = new Headers(resp.headers);
      headers.set("X-Request-ID", requestId);
      withSecurity(headers);
      console.log(
        JSON.stringify({
          requestId,
          method: request.method,
          path: url.pathname,
          status: resp.status,
          durationMs: Date.now() - startedAt,
          userId: ctx.user?.id ?? null,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return new Response(resp.body, { status: resp.status, headers });
    }
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    // Laporan Otomatis per Client ID: every setting has its own hour(s), so this cron fires every hour. It is
    // separate from the crons below, which keep driving the admin daily report and the cleanup.
    if (event.cron === CLIENT_REPORT_CRON) {
      if (env.DAILY_REPORT_ENABLED === "false") return;
      try {
        await runClientReports(env, new Date(event.scheduledTime));
      } catch (err) {
        console.error(JSON.stringify({ module: "ClientReport", event: "scheduled_error", cron: event.cron, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    // Captcha cleanup runs on the nightly 19:00 UTC cron (same as before).
    await purgeCaptchaData(env);
    await purgeAppNotifications(env);

    // Daily shipment email reports at 11:00 and 17:00 WIB.
    // Cloudflare cron fires in UTC; event.cron identifies which schedule
    // triggered, so only one report runs per fire (no concurrent duplicates).
    if (env.DAILY_REPORT_ENABLED === "false") {
      console.log(JSON.stringify({ module: "DailyReport", event: "disabled", cron: event.cron }));
      return;
    }
    let slot: ReportSlot | null = null;
    if (event.cron === "0 4 * * *") slot = "11";
    else if (event.cron === "0 10 * * *") slot = "17";
    if (slot) {
      try {
        await runDailyReport(env, slot);
      } catch (err) {
        console.error(JSON.stringify({
          module: "DailyReport",
          event: "scheduled_error",
          cron: event.cron,
          slot,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    }
  },
};
