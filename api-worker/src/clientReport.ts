// Laporan otomatis per Client ID - extends the admin daily report (dailyReport.ts) with one email per client that
// has an ACTIVE row in client_report_settings. Each setting chooses its own data (status filter, period), schedule
// (daily / weekly, one or two whole hours WIB) and recipients (To / CC / BCC). An hourly cron sends what is due.
// Each email only carries the shipments of that client, plus any extra Client IDs an admin added to the setting
// (client_ids_tambahan). The CSV is the same file as the client-facing "Data Pengiriman" export (shipmentCsv.ts).
//
// Double sends are prevented by the unique (client_id, tanggal, slot) index on client_report_runs: the run row is
// claimed with INSERT ... ON CONFLICT DO NOTHING before anything is sent. Every send and every settings change is
// written to audit_log as well.

import type { Shipment } from "../../src/types";
import { exportFilePrefix } from "../../src/utils/format";
import { shipmentsCsvText } from "../../src/utils/shipmentCsv";
import { toShipment, type RawShipmentSummary } from "../../src/utils/shipmentMapper";
import { statusGroup } from "./dailyReport";
import { loadHolidays } from "./holidays";
import { ON_PROCESS_EXCLUDED_STATUSES, SHIPMENT_LIST_SELECT, forActor, shipmentSummary } from "./routes/shipments";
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

export type StatusFilter = "semua" | "proses";
export type Periode = "bulan" | "dari" | "semua";
export type Frekuensi = "harian" | "mingguan";

/** Which shipments a report contains. */
export interface ReportData {
  statusFilter: StatusFilter;
  periode: Periode;
  /** First order date (YYYY-MM-DD) for periode "dari", else null. */
  tanggalMulai: string | null;
}

/** When a report is sent: whole hours WIB. */
export interface ReportSchedule {
  frekuensi: Frekuensi;
  /** 1 = Senin .. 7 = Minggu; only used when frekuensi is "mingguan". */
  hariKirim: number;
  jam1: number;
  jam2: number | null;
}

export const DEFAULT_DATA: ReportData = { statusFilter: "semua", periode: "bulan", tanggalMulai: null };
export const DEFAULT_SCHEDULE: ReportSchedule = { frekuensi: "harian", hariKirim: 1, jam1: 11, jam2: 17 };

export interface ClientReportSettings extends ReportData, ReportSchedule {
  clientId: string;
  /** Other Client IDs whose shipments are included in the same email (never contains clientId itself). */
  extraClientIds: string[];
  aktif: boolean;
  subject: string;
  body: string;
  to: string[];
  cc: string[];
  bcc: string[];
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
  penerima_bcc: string;
  client_ids_tambahan: string;
  filter_status: string;
  periode: string;
  tanggal_mulai: string | null;
  frekuensi: string;
  hari_kirim: number;
  jam_1: number;
  jam_2: number | null;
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
    bcc: parseList(row.penerima_bcc),
    statusFilter: row.filter_status === "proses" ? "proses" : "semua",
    periode: row.periode === "dari" || row.periode === "semua" ? row.periode : "bulan",
    tanggalMulai: row.tanggal_mulai,
    frekuensi: row.frekuensi === "mingguan" ? "mingguan" : "harian",
    hariKirim: row.hari_kirim,
    jam1: row.jam_1,
    jam2: row.jam_2,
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

/** First order date a report covers; null = no lower limit. */
export function startDate(data: ReportData, date: string): string | null {
  if (data.periode === "semua") return null;
  if (data.periode === "dari" && data.tanggalMulai) return data.tanggalMulai;
  return awalBulan(date);
}

/** Text of {periode} for a report sent on `date`. */
export function periodeText(data: ReportData, date: string): string {
  if (data.periode === "semua") return `awal - ${tanggalPanjang(date)}`;
  if (data.periode === "dari" && data.tanggalMulai) {
    return data.tanggalMulai === date ? tanggalPanjang(date) : `${tanggalPanjang(data.tanggalMulai)} - ${tanggalPanjang(date)}`;
  }
  return periodeBulanan(date);
}

/** 1 = Senin .. 7 = Minggu for a YYYY-MM-DD date. */
export function hariKe(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Shipments of the given Client IDs up to `date` at `cutoff` (HH:mm), newest first like Data Pengiriman.
 * Rows are reduced to what a Client account may see (no Keterangan Internal, no Mitra). */
export async function fetchClientShipments(
  db: D1Database,
  clientIds: string[],
  data: ReportData,
  date: string,
  cutoff: string,
): Promise<Shipment[]> {
  const where = [
    "s.deleted_at IS NULL",
    `s.customer_id IN (${clientIds.map(() => "?").join(", ")})`,
    "(s.tanggal_dibuat < ? OR (s.tanggal_dibuat = ? AND s.jam_dibuat <= ?))",
  ];
  const params: unknown[] = [...clientIds, date, date, cutoff];
  const from = startDate(data, date);
  if (from) {
    where.push("s.tanggal_dibuat >= ?");
    params.push(from);
  }
  if (data.statusFilter === "proses") {
    where.push(`s.status NOT IN (${ON_PROCESS_EXCLUDED_STATUSES.map(() => "?").join(", ")})`);
    params.push(...ON_PROCESS_EXCLUDED_STATUSES);
  }
  const rows = await db
    .prepare(`${SHIPMENT_LIST_SELECT}\nWHERE ${where.join(" AND ")}\nORDER BY s.tanggal_dibuat DESC, s.jam_dibuat DESC, s.awb DESC`)
    .bind(...params)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => toShipment(forActor(shipmentSummary(r), "Client") as unknown as RawShipmentSummary));
}

const GROUP_LABEL: Record<string, string> = { Terikirim: "Terkirim" };

function summaryRow(label: string, count: number): string {
  return `<tr><td style="padding:6px 12px;border-bottom:1px solid #e2e8f0;">${escapeHtml(label)}</td><td style="padding:6px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600;">${count}</td></tr>`;
}

/** Email HTML: the admin's body text (escaped, line breaks kept) + a status summary, and a count per
 * Client ID (zero included) when the report combines several. */
export function buildClientHtml(bodyText: string, rows: Shipment[], namaClient: string, clientIds: string[] = [], statusFilter: StatusFilter = "semua"): string {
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
    clientIds.length > 1 ? clientIds.map((id) => summaryRow(id, rows.filter((r) => r.customerId === id).length)).join("") : "";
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
      ${statusFilter === "proses" ? `<p style="margin:16px 0 0;">Laporan ini hanya berisi pengiriman yang masih on proses (belum terkirim).</p>` : ""}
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
  tpl: ReportData & { subject: string; body: string; extraClientIds: string[] },
  date: string,
  /** HH:mm WIB: orders created later than this are not in the report. */
  cutoff: string,
): Promise<RenderedReport> {
  const clientIds = await reportClientIds(db, clientId, tpl.extraClientIds);
  const [rows, holidays, names] = await Promise.all([
    fetchClientShipments(db, clientIds, tpl, date, cutoff),
    loadHolidays(db),
    Promise.all(clientIds.map((id) => clientName(db, id))),
  ]);
  const nama = [...new Set(names)].join(", ");
  const values: PlaceholderValues = {
    client_id: clientIds.join(", "),
    nama_client: nama,
    tanggal: tanggalPanjang(date),
    periode: periodeText(tpl, date),
    jam_laporan: `${cutoff} WIB`,
    jumlah_pengiriman: String(rows.length),
  };
  const subject = fillPlaceholders(tpl.subject, values).replace(/[\r\n]+/g, " ").trim();
  const bodyText = fillPlaceholders(tpl.body, values);
  return {
    subject,
    bodyText,
    html: buildClientHtml(bodyText, rows, nama, clientIds, tpl.statusFilter),
    csv: shipmentsCsvText(rows, { holidays }),
    // Same name as the Data Pengiriman download. Mail headers are not encoded by the mailer, so keep it ASCII.
    csvFilename: `${exportFilePrefix(clientIds, (id) => names[clientIds.indexOf(id)])}_data-pengiriman-${date}.csv`.replace(/[^\x20-\x7e]/g, "_"),
    clientIds,
    total: rows.length,
    values,
  };
}

async function sendEmail(env: Env, to: string[], cc: string[], bcc: string[], r: RenderedReport): Promise<{ ok: boolean; error?: string }> {
  return postSendReport(env, {
    to: to[0],
    toList: to,
    cc,
    ...(bcc.length ? { bcc } : {}),
    subject: r.subject,
    html: r.html,
    csvContent: r.csv,
    csvFilename: r.csvFilename,
  });
}

function recipientsText({ to, cc, bcc }: Pick<ClientReportSettings, "to" | "cc" | "bcc">): string {
  return `To: ${to.join(", ")}${cc.length ? `; CC: ${cc.join(", ")}` : ""}${bcc.length ? `; BCC: ${bcc.join(", ")}` : ""}`;
}

export interface ClientRunResult {
  clientId: string;
  status: "sent" | "failed" | "skipped";
  total?: number;
  error?: string;
}

/**
 * Sends one client's report with the orders created up to `cutoff` (HH:mm). `slot` "test" = Kirim Uji Sekarang
 * (always sends, even when Non-aktif; never blocks or is blocked by the scheduled runs). Scheduled slots
 * ("00".."23") claim (client, date, slot) first so a re-fired cron
 * cannot send twice.
 */
export async function sendClientReport(
  env: Env,
  settings: ClientReportSettings,
  opts: { date: string; slot: string; cutoff: string; actor?: AuthedUser | null },
): Promise<ClientRunResult> {
  const { clientId } = settings;
  if (!settings.to.length) return { clientId, status: "failed", error: "Belum ada email penerima (To)." };
  const runId = newId();
  const now = new Date().toISOString();
  const claim = await env.DB.prepare(
    `INSERT INTO client_report_runs (id, client_id, tanggal, slot, status, penerima, dikirim_oleh, created_at)
     VALUES (?, ?, ?, ?, 'sending', ?, ?, ?)
     ON CONFLICT DO NOTHING`,
  )
    .bind(runId, clientId, opts.date, opts.slot, recipientsText(settings), opts.actor?.nama ?? "System", now)
    .run();
  if (!claim.meta.changes) return { clientId, status: "skipped", error: "Sudah dikirim pada jadwal ini." };

  let rendered: RenderedReport | null = null;
  let result: { ok: boolean; error?: string };
  try {
    rendered = await renderClientReport(env.DB, clientId, settings, opts.date, opts.cutoff);
    result = await sendEmail(env, settings.to, settings.cc, settings.bcc, rendered);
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
    description: `client=${rendered?.clientIds.join(",") ?? clientId}|date=${opts.date}|slot=${opts.slot}|count=${rendered?.total ?? "-"}|${recipientsText(settings)}${result.ok ? "" : `|error=${result.error ?? "unknown"}`}`,
  });
  return { clientId, status: result.ok ? "sent" : "failed", total: rendered?.total, error: result.error };
}

/** True when this report must go out on `date` at `hour` (WIB). */
export function isDue(s: ReportSchedule, date: string, hour: number): boolean {
  if (s.jam1 !== hour && s.jam2 !== hour) return false;
  return s.frekuensi === "harian" || s.hariKirim === hariKe(date);
}

/** Hourly cron entry: sends every ACTIVE report that is due at this WIB hour; Non-aktif ones are not touched at all. */
export async function runClientReports(env: Env, now: Date = new Date()): Promise<ClientRunResult[]> {
  const { tanggal: date, jam } = wibNow(now);
  const slot = jam.slice(0, 2);
  const rows = await env.DB.prepare(`SELECT * FROM client_report_settings WHERE aktif = 1 ORDER BY client_id`).all<SettingsRow>();
  const results: ClientRunResult[] = [];
  for (const settings of (rows.results ?? []).map(rowToSettings)) {
    if (!isDue(settings, date, Number(slot))) continue;
    try {
      results.push(await sendClientReport(env, settings, { date, slot, cutoff: `${slot}:00` }));
    } catch (err) {
      results.push({ clientId: settings.clientId, status: "failed", error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (results.length) console.log(JSON.stringify({ module: "ClientReport", event: "done", date, slot, results }));
  return results;
}
