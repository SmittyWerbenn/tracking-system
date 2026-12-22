// Laporan harian otomatis per Client ID - extends the admin daily report (dailyReport.ts) with one email per
// client that has an ACTIVE row in client_report_settings. Same schedule (11:00 / 17:00 WIB cron), but
// the period is the running month (created from the 1st up to the slot time today, any status; owner decision
// 2026-12-22, because a today-only report was empty on most days). Each email only carries the shipments of that
// client, plus any extra Client IDs an admin added to the setting (client_ids_tambahan), and only client-facing
// columns (never Keterangan Internal, truck / driver, or who created it).
//
// Double sends are prevented by the unique (client_id, tanggal, slot) index on client_report_runs: the run row is
// claimed with INSERT ... ON CONFLICT DO NOTHING before anything is sent. Every send and every settings change is
// written to audit_log as well.

import { csvCell, statusGroup, type ReportSlot } from "./dailyReport";
import { timelineOrderSql } from "./status";
import { writeAuditLog } from "./audit";
import { newId } from "./crypto";
import { wibNow } from "./wib";
import type { AuthedUser, Env } from "./types";
import { postSendReport } from "./reportEmail";

export const PLACEHOLDERS = ["client_id", "nama_client", "tanggal", "periode", "jam_laporan", "jumlah_pengiriman"] as const;
export type PlaceholderValues = Record<(typeof PLACEHOLDERS)[number], string>;

export const DEFAULT_SUBJECT = "Laporan Pengiriman {nama_client} ({client_id}) - {tanggal} {jam_laporan}";
export const DEFAULT_BODY = `Yth. Tim {nama_client},

Berikut laporan pengiriman Client ID {client_id} yang dibuat periode {periode} sampai pukul {jam_laporan}.
Jumlah pengiriman pada periode ini: {jumlah_pengiriman}.

Detail lengkap ada pada lampiran file CSV (bisa dibuka dengan Excel).

Terima kasih,
GMS Logistics`;

export const MAX_RECIPIENTS = 20;
/** Extra Client IDs per report, besides the client that owns the setting. */
export const MAX_EXTRA_CLIENTS = 20;
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export interface ClientReportSettings {
  clientId: string;
  /** Other Client IDs whose shipments are included in the same email (never contains clientId itself). */
  extraClientIds: string[];
  aktif: boolean;
  subject: string;
  body: string;
  to: string[];
  cc: string[];
  diubahOleh: string | null;
  diubahPada: string | null;
}

interface SettingsRow {
  client_id: string;
  aktif: number;
  subject: string;
  body: string;
  penerima_to: string;
  penerima_cc: string;
  client_ids_tambahan: string;
  diubah_oleh: string | null;
  diubah_pada: string | null;
}

export function parseList(json: string | null): string[] {
  try {
    const v = JSON.parse(json ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function rowToSettings(row: SettingsRow): ClientReportSettings {
  return {
    clientId: row.client_id,
    extraClientIds: parseList(row.client_ids_tambahan),
    aktif: !!row.aktif,
    subject: row.subject,
    body: row.body,
    to: parseList(row.penerima_to),
    cc: parseList(row.penerima_cc),
    diubahOleh: row.diubah_oleh,
    diubahPada: row.diubah_pada,
  };
}

export async function loadSettings(db: D1Database, clientId: string): Promise<ClientReportSettings | null> {
  const row = await db.prepare(`SELECT * FROM client_report_settings WHERE client_id = ?`).bind(clientId).first<SettingsRow>();
  return row ? rowToSettings(row) : null;
}

/** Normalises a list of emails (array, or a string split on , ; whitespace): trimmed, lower-cased, de-duplicated.
 * Returns the invalid entries separately so the API can name them. */
export function normalizeEmails(input: unknown): { emails: string[]; invalid: string[] } {
  const raw = Array.isArray(input) ? input.map(String) : typeof input === "string" ? input.split(/[\s,;]+/) : [];
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const item of raw) {
    const e = item.trim().toLowerCase();
    if (!e) continue;
    if (!EMAIL_RE.test(e) || e.length > 254) invalid.push(item.trim());
    else if (!emails.includes(e)) emails.push(e);
  }
  return { emails, invalid };
}

export function fillPlaceholders(template: string, values: PlaceholderValues): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) => (key in values ? values[key as keyof PlaceholderValues] : m));
}

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
export function tanggalPanjang(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${BULAN[m - 1] ?? ""} ${y}`;
}

/** First day of the month of `iso` (YYYY-MM-DD). */
export function awalBulan(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

/** Period label of the running month: "1 - 22 Desember 2026", or "1 Desember 2026" on the first day. */
export function periodeBulanan(iso: string): string {
  return iso === awalBulan(iso) ? tanggalPanjang(iso) : `1 - ${tanggalPanjang(iso)}`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export interface ClientShipmentRow {
  customer_id: string;
  awb: string;
  tanggal_dibuat: string;
  jam_dibuat: string;
  reference: string | null;
  pengirim_nama: string;
  penerima_nama: string;
  kota_asal: string;
  kota_tujuan: string;
  layanan: string;
  berat_kg: number;
  jumlah_koli: number;
  asuransi: number;
  estimasi_tiba: string | null;
  status: string;
  last_keterangan: string | null;
}

/** Client-facing columns only - no Keterangan Internal, truck, driver or creator. */
const CSV_COLUMNS = [
  "AWB",
  "Tanggal Dibuat",
  "Jam Dibuat",
  "Referensi",
  "Pengirim",
  "Penerima",
  "Kota Asal",
  "Kota Tujuan",
  "Layanan",
  "Berat Final (Kg)",
  "Jumlah Koli",
  "Asuransi",
  "Estimasi Tiba",
  "Status",
  "Keterangan Tracking Terbaru",
];

/** `withClientId` adds a leading Client ID column, for reports that combine several Client IDs. */
export function buildClientCsv(rows: ClientShipmentRow[], withClientId = false): string {
  const lines = [(withClientId ? ["Client ID", ...CSV_COLUMNS] : CSV_COLUMNS).join(",")];
  for (const r of rows) {
    lines.push(
      [
        ...(withClientId ? [r.customer_id] : []),
        r.awb,
        r.tanggal_dibuat,
        r.jam_dibuat,
        r.reference ?? "",
        r.pengirim_nama,
        r.penerima_nama,
        r.kota_asal,
        r.kota_tujuan,
        r.layanan,
        r.berat_kg,
        r.jumlah_koli,
        r.asuransi ? "Ya" : "Tidak",
        r.estimasi_tiba ?? "",
        r.status,
        r.last_keterangan ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\r\n");
}

/** Shipments created from the 1st of the month up to `date` at `cutoff` (HH:mm), any status. */
export async function fetchClientShipments(db: D1Database, clientIds: string[], date: string, cutoff: string): Promise<ClientShipmentRow[]> {
  const rows = await db
    .prepare(
      `SELECT s.customer_id, s.awb, s.tanggal_dibuat, s.jam_dibuat, s.reference, s.pengirim_nama, s.penerima_nama, s.kota_asal, s.kota_tujuan,
              s.layanan, s.berat_kg, s.jumlah_koli, s.asuransi, s.estimasi_tiba, s.status,
              (SELECT e.keterangan FROM shipment_timeline_events e WHERE e.awb = s.awb ORDER BY ${timelineOrderSql("DESC", "e")} LIMIT 1) AS last_keterangan
       FROM shipments s
       WHERE s.customer_id IN (${clientIds.map(() => "?").join(", ")}) 
         AND s.tanggal_dibuat >= ? AND (s.tanggal_dibuat < ? OR (s.tanggal_dibuat = ? AND s.jam_dibuat <= ?)) AND s.deleted_at IS NULL
       ORDER BY s.tanggal_dibuat ASC, s.jam_dibuat ASC, s.awb ASC`,
    )
    .bind(...clientIds, awalBulan(date), date, date, cutoff)
    .all<ClientShipmentRow>();
  return rows.results ?? [];
}

const GROUP_LABEL: Record<string, string> = { Terikirim: "Terkirim" };

function summaryRow(label: string, count: number): string {
  return `<tr><td style="padding:6px 12px;border-bottom:1px solid #e2e8f0;">${escapeHtml(label)}</td><td style="padding:6px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${count}</td></tr>`;
}

/** Email HTML: the admin's body text (escaped, line breaks kept) + a status summary, and a count per
 * Client ID (zero included) when the report combines several. */
export function buildClientHtml(bodyText: string, rows: ClientShipmentRow[], namaClient: string, clientIds: string[] = []): string {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const g = statusGroup(r.status);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const order = ["Pending", "Dalam Perjalanan", "Terikirim", "Bermasalah", "Hold", "Dibatalkan", "Lainnya"];
  const summary = order
    .filter((g) => counts.has(g))
    .map((g) => summaryRow(GROUP_LABEL[g] ?? g, counts.get(g) ?? 0))
    .join("");
  const perClient =
    clientIds.length > 1 ? clientIds.map((id) => summaryRow(id, rows.filter((r) => r.customer_id === id).length)).join("") : "";
  const body = escapeHtml(bodyText).replace(/\r?\n/g, "<br>");
  return `<!DOCTYPE html>
<html lang="id">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table style="width:100%;max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
    <tr><td style="background:#071B41;padding:20px 28px;">
      <p style="margin:0;color:#D4A72C;font-size:12px;font-weight:600;letter-spacing:1px;text-transform:uppercase;">GMS Logistics</p>
      <h1 style="margin:6px 0 0;color:#ffffff;font-size:18px;font-weight:700;">Laporan Pengiriman ${escapeHtml(namaClient)}</h1>
    </td></tr>
    <tr><td style="padding:24px 28px;font-size:14px;line-height:1.6;color:#334155;">
      <div>${body}</div>
      ${
        perClient
          ? `<h2 style="margin:24px 0 8px;font-size:14px;color:#071B41;">Jumlah per Client ID</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;color:#334155;"><tbody>${perClient}</tbody></table>`
          : ""
      }
      ${
        summary
          ? `<h2 style="margin:24px 0 8px;font-size:14px;color:#071B41;">Ringkasan Status (saat ini)</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;color:#334155;"><tbody>${summary}</tbody></table>`
          : ""
      }
      <p style="margin:24px 0 0;font-size:11px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:12px;">Email ini dikirim otomatis oleh sistem GMS Logistics.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

export function slotLabel(slot: ReportSlot): string {
  return slot === "11" ? "11:00" : "17:00";
}

export async function clientName(db: D1Database, clientId: string): Promise<string> {
  const row = await db
    .prepare(
      `SELECT COALESCE((SELECT nama FROM clients WHERE customer_id = ?),
                       (SELECT nama FROM users WHERE role = 'Client' AND customer_id = ? ORDER BY created_at ASC LIMIT 1)) AS nama`,
    )
    .bind(clientId, clientId)
    .first<{ nama: string | null }>();
  return row?.nama ?? clientId;
}

/** Client IDs a report covers: the owner first, then the extra ones that still exist in master clients. */
export async function reportClientIds(db: D1Database, clientId: string, extraClientIds: string[]): Promise<string[]> {
  if (!extraClientIds.length) return [clientId];
  const rows = await db
    .prepare(`SELECT customer_id FROM clients WHERE deleted_at IS NULL AND customer_id IN (${extraClientIds.map(() => "?").join(", ")})`)
    .bind(...extraClientIds)
    .all<{ customer_id: string }>();
  const existing = new Set((rows.results ?? []).map((r) => r.customer_id));
  return [clientId, ...extraClientIds.filter((id) => id !== clientId && existing.has(id))];
}

export interface RenderedReport {
  subject: string;
  html: string;
  bodyText: string;
  csv: string;
  csvFilename: string;
  clientIds: string[];
  total: number;
  values: PlaceholderValues;
}

export async function renderClientReport(
  db: D1Database,
  clientId: string,
  tpl: { subject: string; body: string; extraClientIds: string[] },
  date: string,
  slot: ReportSlot,
): Promise<RenderedReport> {
  const cutoff = slotLabel(slot);
  const clientIds = await reportClientIds(db, clientId, tpl.extraClientIds);
  const combined = clientIds.length > 1;
  const [rows, names] = await Promise.all([
    fetchClientShipments(db, clientIds, date, cutoff),
    Promise.all(clientIds.map((id) => clientName(db, id))),
  ]);
  const nama = [...new Set(names)].join(", ");
  const values: PlaceholderValues = {
    client_id: clientIds.join(", "),
    nama_client: nama,
    tanggal: tanggalPanjang(date),
    periode: periodeBulanan(date),
    jam_laporan: `${cutoff} WIB`,
    jumlah_pengiriman: String(rows.length),
  };
  const subject = fillPlaceholders(tpl.subject, values).replace(/[\r\n]+/g, " ").trim();
  const bodyText = fillPlaceholders(tpl.body, values);
  return {
    subject,
    bodyText,
    html: buildClientHtml(bodyText, rows, nama, clientIds),
    csv: buildClientCsv(rows, combined),
    csvFilename: `laporan_${clientIds.slice(0, 3).join("_")}${clientIds.length > 3 ? "_dll" : ""}_${date}_${slot}00.csv`,
    clientIds,
    total: rows.length,
    values,
  };
}

async function sendEmail(env: Env, to: string[], cc: string[], r: RenderedReport): Promise<{ ok: boolean; error?: string }> {
  return postSendReport(env, {
    to: to[0],
    toList: to,
    cc,
    subject: r.subject,
    html: r.html,
    csvContent: r.csv,
    csvFilename: r.csvFilename,
  });
}

function recipientsText(to: string[], cc: string[]): string {
  return `To: ${to.join(", ")}${cc.length ? `; CC: ${cc.join(", ")}` : ""}`;
}

export interface ClientRunResult {
  clientId: string;
  status: "sent" | "failed" | "skipped";
  total?: number;
  error?: string;
}

/**
 * Sends one client's report. `slot` "test" = Kirim Uji Sekarang (always sends, even when Non-aktif; never blocks
 * or is blocked by the scheduled runs). Scheduled slots claim (client, date, slot) first so a re-fired cron
 * cannot send twice.
 */
export async function sendClientReport(
  env: Env,
  settings: ClientReportSettings,
  opts: { date: string; slot: ReportSlot; test?: boolean; actor?: AuthedUser | null },
): Promise<ClientRunResult> {
  const { clientId } = settings;
  if (!settings.to.length) return { clientId, status: "failed", error: "Belum ada email penerima (To)." };
  const runId = newId();
  const now = new Date().toISOString();
  const slotKey = opts.test ? "test" : opts.slot;
  const claim = await env.DB.prepare(
    `INSERT INTO client_report_runs (id, client_id, tanggal, slot, status, penerima, dikirim_oleh, created_at)
     VALUES (?, ?, ?, ?, 'sending', ?, ?, ?)
     ON CONFLICT DO NOTHING`,
  )
    .bind(runId, clientId, opts.date, slotKey, recipientsText(settings.to, settings.cc), opts.actor?.nama ?? "System", now)
    .run();
  if (!claim.meta.changes) return { clientId, status: "skipped", error: "Sudah dikirim pada jadwal ini." };

  let rendered: RenderedReport | null = null;
  let result: { ok: boolean; error?: string };
  try {
    rendered = await renderClientReport(env.DB, clientId, settings, opts.date, opts.slot);
    result = await sendEmail(env, settings.to, settings.cc, rendered);
  } catch (err) {
    result = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  await env.DB.prepare(`UPDATE client_report_runs SET status = ?, jumlah_pengiriman = ?, error = ?, finished_at = ? WHERE id = ?`)
    .bind(result.ok ? "sent" : "failed", rendered?.total ?? null, result.ok ? null : (result.error ?? "unknown").slice(0, 500), new Date().toISOString(), runId)
    .run();
  await writeAuditLog(env, opts.actor ?? null, {
    action: result.ok ? "CLIENT_REPORT_SENT" : "CLIENT_REPORT_FAILED",
    actionLabel: result.ok ? "CLIENT REPORT SENT" : "CLIENT REPORT FAILED",
    module: "LaporanOtomatis",
    description: `client=${rendered?.clientIds.join(",") ?? clientId}|date=${opts.date}|slot=${slotKey}|count=${rendered?.total ?? "-"}|${recipientsText(settings.to, settings.cc)}${result.ok ? "" : `|error=${result.error ?? "unknown"}`}`,
  });
  return { clientId, status: result.ok ? "sent" : "failed", total: rendered?.total, error: result.error };
}

/** Cron entry: every ACTIVE client setting gets its report; Non-aktif ones are not touched at all. */
export async function runClientReports(env: Env, slot: ReportSlot, dateOverride?: string): Promise<ClientRunResult[]> {
  const date = dateOverride ?? wibNow().tanggal;
  const rows = await env.DB.prepare(`SELECT * FROM client_report_settings WHERE aktif = 1 ORDER BY client_id`).all<SettingsRow>();
  const results: ClientRunResult[] = [];
  for (const row of rows.results ?? []) {
    const settings = rowToSettings(row);
    try {
      results.push(await sendClientReport(env, settings, { date, slot }));
    } catch (err) {
      results.push({ clientId: settings.clientId, status: "failed", error: err instanceof Error ? err.message : String(err) });
    }
  }
  console.log(JSON.stringify({ module: "ClientReport", event: "done", date, slot, results }));
  return results;
}
