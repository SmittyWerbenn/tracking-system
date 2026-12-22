// Claim notification emails (HTML only) through gms-email-api's /send-report.
// A failed email never fails the claim action: the claim is saved and the result is returned to the caller.
import type { Env } from "./types";
import { postSendReport } from "./reportEmail";
import { loadClaimNotificationEmails } from "./routes/settings";
import { USER_CLIENT_PAIRS_SQL } from "./clientScope";

export const ADMIN_PORTAL_URL = "https://admin.gms-logistics.id";

export const CLAIM_STATUS_LABEL: Record<string, string> = {
  DIAJUKAN: "Diajukan",
  DIREVIEW_GMS: "Direview GMS",
  MENUNGGU_CLIENT: "Menunggu Client",
  GMS_PROSES: "GMS Proses Claim",
  SELESAI: "Selesai",
  DITOLAK: "Ditolak",
};

export const CLAIM_JENIS_LABEL: Record<string, string> = {
  TUKAR_BARANG: "Claim Tukar Barang",
  GANTI_BARANG_RUSAK: "Claim Ganti Barang Rusak",
};

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export interface ClaimEmailInfo {
  id: string;
  nomor: string;
  awb: string;
  status: string;
  jenis: string | null;
}

function render(claim: ClaimEmailInfo, heading: string, lines: [string, string][], komentar: string | null): string {
  const rows = [
    ["No. Claim", claim.nomor],
    ["No. Resi", claim.awb],
    ["Status", CLAIM_STATUS_LABEL[claim.status] ?? claim.status],
    ["Jenis Claim", claim.jenis ? (CLAIM_JENIS_LABEL[claim.jenis] ?? claim.jenis) : "Belum dipilih"],
    ...lines,
  ]
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b">${escapeHtml(k)}</td><td style="padding:4px 0"><b>${escapeHtml(v)}</b></td></tr>`)
    .join("");
  const link = `${ADMIN_PORTAL_URL}/claim/${encodeURIComponent(claim.id)}`;
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a">
<h2 style="color:#0b2553;margin:0 0 12px">${escapeHtml(heading)}</h2>
<table style="border-collapse:collapse">${rows}</table>
${komentar ? `<p style="margin:16px 0 4px;color:#64748b">Komentar:</p><blockquote style="margin:0;padding:8px 12px;background:#f1f5f9;border-left:3px solid #0b2553">${escapeHtml(komentar).replace(/\n/g, "<br>")}</blockquote>` : ""}
<p style="margin-top:20px"><a href="${link}" style="background:#0b2553;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Buka Claim</a></p>
<p style="color:#94a3b8;font-size:12px">Email otomatis dari GMS Logistics. Jangan balas email ini.</p>
</div>`;
}

async function send(env: Env, to: string[], subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  if (to.length === 0) return { ok: false, error: "Tidak ada email penerima." };
  return postSendReport(env, { to: to[0], toList: to, subject, html });
}

/** Active Client accounts holding this Client ID. */
export async function clientEmailsFor(env: Env, customerId: string): Promise<string[]> {
  const rows = await env.DB.prepare(
    `SELECT DISTINCT u.email FROM ${USER_CLIENT_PAIRS_SQL} p JOIN users u ON u.id = p.user_id
     WHERE lower(p.customer_id) = lower(?) AND u.role = 'Client' AND u.aktif = 1 AND u.deleted_at IS NULL`,
  )
    .bind(customerId)
    .all<{ email: string }>();
  return (rows.results ?? []).map((r) => r.email).filter(Boolean);
}

export async function emailGmsNewClaim(env: Env, claim: ClaimEmailInfo, pengaju: string, komentar: string) {
  const to = await loadClaimNotificationEmails(env.DB);
  return send(env, to, `[Claim Baru] ${claim.nomor} - Resi ${claim.awb}`, render(claim, "Claim baru diajukan", [["Diajukan oleh", pengaju]], komentar));
}

export async function emailClientReview(env: Env, claim: ClaimEmailInfo, customerId: string, komentar: string) {
  const to = await clientEmailsFor(env, customerId);
  return send(
    env,
    to,
    `[Claim] ${claim.nomor} menunggu konfirmasi Anda - Resi ${claim.awb}`,
    render(claim, "Claim menunggu konfirmasi client", [["Catatan", "Mohon isi komentar, pilih jenis claim, lalu konfirmasi."]], komentar),
  );
}

export async function emailGmsClientDecision(env: Env, claim: ClaimEmailInfo, clientNama: string, disetujui: boolean, komentar: string) {
  const to = await loadClaimNotificationEmails(env.DB);
  return send(
    env,
    to,
    `[Claim] ${claim.nomor} ${disetujui ? "dikonfirmasi" : "ditolak"} client - Resi ${claim.awb}`,
    render(claim, disetujui ? "Client mengonfirmasi claim" : "Client menolak claim", [["Oleh", clientNama]], komentar),
  );
}
