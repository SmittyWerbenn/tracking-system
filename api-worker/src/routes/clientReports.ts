import type { Router } from "../router";
import type { Ctx } from "../types";
import { ok, Errors } from "../http";
import { requirePermission } from "../authMiddleware";
import { parseJsonBody } from "../validate";
import { writeAuditLog } from "../audit";
import { pickSlot } from "../dailyReport";
import { wibNow } from "../wib";
import {
  DEFAULT_BODY,
  DEFAULT_SUBJECT,
  MAX_EXTRA_CLIENTS,
  MAX_RECIPIENTS,
  PLACEHOLDERS,
  clientName,
  loadSettings,
  normalizeEmails,
  parseList,
  renderClientReport,
  reportClientIds,
  sendClientReport,
  type ClientReportSettings,
} from "../clientReport";

const SUBJECT_MAX = 200;
const BODY_MAX = 5000;

async function requireClient(ctx: Ctx, clientId: string): Promise<string> {
  const row = await ctx.env.DB.prepare(`SELECT customer_id FROM clients WHERE customer_id = ? AND deleted_at IS NULL`)
    .bind(clientId)
    .first<{ customer_id: string }>();
  if (!row) throw Errors.notFound("Client ID tidak ditemukan.");
  return row.customer_id;
}

function defaults(clientId: string): ClientReportSettings {
  return { clientId, extraClientIds: [], aktif: false, subject: DEFAULT_SUBJECT, body: DEFAULT_BODY, to: [], cc: [], diubahOleh: null, diubahPada: null };
}

/** Validates subject / body / To / CC from a request body. Unknown placeholders are rejected so a typo
 * like {tangal} is caught before it reaches a client's inbox. */
function parseTemplate(body: Record<string, unknown>) {
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const text = typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n").trim() : "";
  if (!subject) throw Errors.badRequest("Subject wajib diisi.");
  if (subject.length > SUBJECT_MAX) throw Errors.badRequest(`Subject maksimal ${SUBJECT_MAX} karakter.`);
  if (!text) throw Errors.badRequest("Isi email wajib diisi.");
  if (text.length > BODY_MAX) throw Errors.badRequest(`Isi email maksimal ${BODY_MAX} karakter.`);
  const unknown = [...`${subject}\n${text}`.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .filter((k) => !(PLACEHOLDERS as readonly string[]).includes(k));
  if (unknown.length) {
    throw Errors.badRequest(`Placeholder tidak dikenal: ${[...new Set(unknown)].map((k) => `{${k}}`).join(", ")}. Yang tersedia: ${PLACEHOLDERS.map((k) => `{${k}}`).join(", ")}.`);
  }
  return { subject, body: text };
}

function parseRecipients(body: Record<string, unknown>) {
  const to = normalizeEmails(body.to);
  const cc = normalizeEmails(body.cc);
  const invalid = [...to.invalid, ...cc.invalid];
  if (invalid.length) throw Errors.badRequest(`Format email tidak valid: ${invalid.join(", ")}`);
  const ccOnly = cc.emails.filter((e) => !to.emails.includes(e));
  if (to.emails.length + ccOnly.length > MAX_RECIPIENTS) throw Errors.badRequest(`Maksimal ${MAX_RECIPIENTS} email penerima (To + CC).`);
  return { to: to.emails, cc: ccOnly };
}

/** Extra Client IDs from a request body, checked against master clients. Unknown or deleted
 * IDs are rejected, so a typo can never silently drop or add a client's data. */
async function parseExtraClientIds(ctx: Ctx, clientId: string, input: unknown): Promise<string[]> {
  if (!Array.isArray(input) || input.some((x) => typeof x !== "string")) throw Errors.badRequest("Daftar Client ID tambahan tidak valid.");
  const wanted = [...new Set((input as string[]).map((x) => x.trim()).filter(Boolean))].filter((id) => id !== clientId);
  if (wanted.length > MAX_EXTRA_CLIENTS) throw Errors.badRequest(`Maksimal ${MAX_EXTRA_CLIENTS} Client ID tambahan per laporan.`);
  if (!wanted.length) return [];
  const rows = await ctx.env.DB.prepare(`SELECT customer_id FROM clients WHERE deleted_at IS NULL AND customer_id IN (${wanted.map(() => "?").join(", ")})`)
    .bind(...wanted)
    .all<{ customer_id: string }>();
  const existing = new Set((rows.results ?? []).map((r) => r.customer_id));
  const missing = wanted.filter((id) => !existing.has(id));
  if (missing.length) throw Errors.badRequest(`Client ID tidak ditemukan: ${missing.join(", ")}`);
  return wanted;
}

export function registerClientReportRoutes(router: Router) {
  // Daftar client + status laporan + kiriman terakhir.
  router.get("/api/admin/client-reports", async (ctx: Ctx) => {
    requirePermission(ctx, "client_reports.manage");
    const rows = await ctx.env.DB.prepare(
      `SELECT c.customer_id, c.nama, c.aktif AS client_aktif,
              s.aktif, s.penerima_to, s.penerima_cc, s.client_ids_tambahan, s.diubah_oleh, s.diubah_pada,
              (SELECT r.status || '|' || r.created_at || '|' || r.slot || '|' || COALESCE(r.error, '')
                 FROM client_report_runs r WHERE r.client_id = c.customer_id ORDER BY r.created_at DESC LIMIT 1) AS last_run
       FROM clients c
       LEFT JOIN client_report_settings s ON s.client_id = c.customer_id
       WHERE c.deleted_at IS NULL
       ORDER BY c.customer_id`,
    ).all<Record<string, unknown>>();
    return ok({
      items: (rows.results ?? []).map((r) => {
        const [status, at, slot, error] = r.last_run ? String(r.last_run).split("|") : [];
        const count = (j: unknown) => {
          try {
            return (JSON.parse(String(j ?? "[]")) as unknown[]).length;
          } catch {
            return 0;
          }
        };
        return {
          clientId: r.customer_id,
          nama: r.nama,
          configured: r.aktif != null,
          aktif: r.aktif === 1,
          extraClientIds: parseList((r.client_ids_tambahan as string | null) ?? null),
          jumlahTo: count(r.penerima_to),
          jumlahCc: count(r.penerima_cc),
          diubahOleh: r.diubah_oleh ?? null,
          diubahPada: r.diubah_pada ?? null,
          lastRun: status ? { status, at, slot, error: error || null } : null,
        };
      }),
      placeholders: PLACEHOLDERS,
    });
  });

  router.get("/api/admin/client-reports/:clientId", async (ctx: Ctx, params) => {
    requirePermission(ctx, "client_reports.manage");
    const clientId = await requireClient(ctx, params.clientId);
    const settings = (await loadSettings(ctx.env.DB, clientId)) ?? defaults(clientId);
    // Extra clients deleted since the last save are no longer reported on, so don't offer them back to the form.
    settings.extraClientIds = (await reportClientIds(ctx.env.DB, clientId, settings.extraClientIds)).slice(1);
    return ok({ settings, nama: await clientName(ctx.env.DB, clientId), configured: settings.diubahPada !== null });
  });

  router.patch("/api/admin/client-reports/:clientId", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "client_reports.manage");
    const clientId = await requireClient(ctx, params.clientId);
    const body = await parseJsonBody(ctx.request);
    const tpl = parseTemplate(body);
    const rcpt = parseRecipients(body);
    const aktif = body.aktif === true;
    if (aktif && rcpt.to.length === 0) throw Errors.badRequest("Isi minimal satu email penerima (To) sebelum mengaktifkan laporan.");

    const before = await loadSettings(ctx.env.DB, clientId);
    // Field absent (a page opened before this feature) = keep the saved list.
    const extra = body.extraClientIds === undefined ? (before?.extraClientIds ?? []) : await parseExtraClientIds(ctx, clientId, body.extraClientIds);
    const now = new Date().toISOString();
    await ctx.env.DB.prepare(
      `INSERT INTO client_report_settings (client_id, aktif, subject, body, penerima_to, penerima_cc, client_ids_tambahan, diubah_oleh, diubah_pada)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET aktif = excluded.aktif, subject = excluded.subject, body = excluded.body,
         penerima_to = excluded.penerima_to, penerima_cc = excluded.penerima_cc,
         client_ids_tambahan = excluded.client_ids_tambahan, diubah_oleh = excluded.diubah_oleh, diubah_pada = excluded.diubah_pada`,
    )
      .bind(clientId, aktif ? 1 : 0, tpl.subject, tpl.body, JSON.stringify(rcpt.to), JSON.stringify(rcpt.cc), JSON.stringify(extra), actor.nama, now)
      .run();

    const changes: string[] = [];
    const extraBefore = before?.extraClientIds ?? [];
    if (extraBefore.join(",") !== extra.join(",")) changes.push(`Client ID tambahan: ${extraBefore.join(", ") || "-"} -> ${extra.join(", ") || "-"}`);
    if (!before) changes.push("pengaturan dibuat");
    else {
      if (before.aktif !== aktif) changes.push(`status ${before.aktif ? "Aktif" : "Non-aktif"} -> ${aktif ? "Aktif" : "Non-aktif"}`);
      if (before.subject !== tpl.subject) changes.push("subject diubah");
      if (before.body !== tpl.body) changes.push("isi email diubah");
      if (before.to.join(",") !== rcpt.to.join(",")) changes.push(`To: ${before.to.join(", ") || "-"} -> ${rcpt.to.join(", ") || "-"}`);
      if (before.cc.join(",") !== rcpt.cc.join(",")) changes.push(`CC: ${before.cc.join(", ") || "-"} -> ${rcpt.cc.join(", ") || "-"}`);
    }
    await writeAuditLog(ctx.env, actor, {
      action: "CLIENT_REPORT_SETTINGS",
      actionLabel: "CLIENT REPORT SETTINGS",
      module: "LaporanOtomatis",
      description: `Laporan Otomatis ${clientId}: ${changes.length ? changes.join("; ") : "disimpan tanpa perubahan"}. Status: ${aktif ? "Aktif" : "Non-aktif"}.`,
    });
    return ok({ settings: await loadSettings(ctx.env.DB, clientId) });
  });

  // Pratinjau: subject + email HTML dari isian form (belum disimpan), dengan data pengiriman bulan berjalan.
  router.post("/api/admin/client-reports/:clientId/preview", async (ctx: Ctx, params) => {
    requirePermission(ctx, "client_reports.manage");
    const clientId = await requireClient(ctx, params.clientId);
    const body = await parseJsonBody(ctx.request);
    const tpl = parseTemplate(body);
    const slot = pickSlot(typeof body.slot === "string" ? body.slot : undefined);
    const extraClientIds =
      body.extraClientIds === undefined
        ? ((await loadSettings(ctx.env.DB, clientId))?.extraClientIds ?? [])
        : await parseExtraClientIds(ctx, clientId, body.extraClientIds);
    const r = await renderClientReport(ctx.env.DB, clientId, { ...tpl, extraClientIds }, wibNow().tanggal, slot);
    return ok({ subject: r.subject, html: r.html, bodyText: r.bodyText, total: r.total, csvFilename: r.csvFilename, values: r.values });
  });

  // Kirim Uji Sekarang: pengaturan TERSIMPAN, data bulan berjalan s.d. jadwal terdekat; tetap terkirim walau Non-aktif.
  router.post("/api/admin/client-reports/:clientId/test", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "client_reports.manage");
    const clientId = await requireClient(ctx, params.clientId);
    const settings = await loadSettings(ctx.env.DB, clientId);
    if (!settings) throw Errors.badRequest("Simpan pengaturan laporan client ini dulu sebelum kirim uji.");
    if (!settings.to.length) throw Errors.badRequest("Isi minimal satu email penerima (To) dulu.");
    const result = await sendClientReport(ctx.env, settings, { date: wibNow().tanggal, slot: pickSlot(), test: true, actor });
    if (result.status !== "sent") throw Errors.conflict(`Kirim uji gagal: ${result.error ?? "tidak diketahui"}`);
    return ok(result);
  });

  router.get("/api/admin/client-reports/:clientId/runs", async (ctx: Ctx, params) => {
    requirePermission(ctx, "client_reports.manage");
    const clientId = await requireClient(ctx, params.clientId);
    const rows = await ctx.env.DB.prepare(
      `SELECT id, tanggal, slot, status, jumlah_pengiriman, penerima, error, dikirim_oleh, created_at, finished_at
       FROM client_report_runs WHERE client_id = ? ORDER BY created_at DESC LIMIT 50`,
    )
      .bind(clientId)
      .all<Record<string, unknown>>();
    return ok({
      items: (rows.results ?? []).map((r) => ({
        id: r.id,
        tanggal: r.tanggal,
        slot: r.slot,
        status: r.status,
        jumlahPengiriman: r.jumlah_pengiriman,
        penerima: r.penerima,
        error: r.error,
        dikirimOleh: r.dikirim_oleh,
        createdAt: r.created_at,
        finishedAt: r.finished_at,
      })),
    });
  });
}
