// Email to GMS for a new Request Pickup. Goes to the same inbox as claims (setting claim_notification_email).
// A failed email never fails the request.
import type { Env } from "./types";
import { postSendReport } from "./reportEmail";
import { loadClaimNotificationEmails } from "./routes/settings";
import { ADMIN_PORTAL_URL, escapeHtml } from "./claimEmail";

export interface PickupEmailInfo {
  id: string;
  nomor: string;
  picNama: string;
  picTelepon: string;
  alamatJemput: string;
  kotaJemput: string;
  alamatTujuan: string;
  kotaTujuan: string;
  tanggalJemput: string;
  jamJemput: string;
  jumlahKoli: number;
  beratKg: number;
  deskripsiBarang: string;
  asuransi: boolean;
  packingKayu: boolean;
}

export async function emailGmsNewPickup(env: Env, p: PickupEmailInfo, pemohon: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const to = await loadClaimNotificationEmails(env.DB);
    if (to.length === 0) return { ok: false, error: "Tidak ada email penerima." };
    const rows = [
      ["No. Request", p.nomor],
      ["Pemohon", pemohon],
      ["Jadwal jemput", `${p.tanggalJemput.split("-").reverse().join("/")} ${p.jamJemput} WIB`],
      ["PIC penjemputan", `${p.picNama} (+${p.picTelepon})`],
      ["Alamat jemput", `${p.alamatJemput}, ${p.kotaJemput}`],
      ["Alamat tujuan", `${p.alamatTujuan}, ${p.kotaTujuan}`],
      ["Barang", `${p.deskripsiBarang} (${p.jumlahKoli} koli, ${p.beratKg} kg)`],
      ["Layanan tambahan", [p.asuransi && "Asuransi", p.packingKayu && "Packing kayu"].filter(Boolean).join(", ") || "-"],
    ]
      .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top">${escapeHtml(k)}</td><td style="padding:4px 0"><b>${escapeHtml(v)}</b></td></tr>`)
      .join("");
    return await postSendReport(env, {
      to: to[0],
      toList: to,
      subject: `[Request Pickup] ${p.nomor} - ${p.kotaJemput} ke ${p.kotaTujuan}`.replace(/[\r\n]+/g, " "),
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a">
<h2 style="color:#0b2553;margin:0 0 12px">Request pickup baru</h2>
<table style="border-collapse:collapse">${rows}</table>
<p style="margin-top:20px"><a href="${ADMIN_PORTAL_URL}/request-pickup/${encodeURIComponent(p.id)}" style="background:#0b2553;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Buka Request</a></p>
<p style="color:#94a3b8;font-size:12px">Email otomatis dari GMS Logistics. Jangan balas email ini.</p>
</div>`,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
