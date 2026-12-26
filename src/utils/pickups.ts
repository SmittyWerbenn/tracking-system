// Shared types + labels for Request Pickup, mirrored from api-worker/src/routes/pickups.ts.
export type PickupStatus = "DIAJUKAN" | "DIKONFIRMASI" | "DIJEMPUT" | "DITOLAK" | "DIBATALKAN";

export const PICKUP_STATUS_LABEL: Record<PickupStatus, string> = {
  DIAJUKAN: "Menunggu Konfirmasi",
  DIKONFIRMASI: "Dikonfirmasi",
  DIJEMPUT: "Sudah Dijemput",
  DITOLAK: "Ditolak",
  DIBATALKAN: "Dibatalkan",
};

export const PICKUP_STATUS_CLASS: Record<PickupStatus, string> = {
  DIAJUKAN: "bg-amber-50 text-amber-800 ring-amber-200",
  DIKONFIRMASI: "bg-sky-50 text-sky-700 ring-sky-200",
  DIJEMPUT: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  DITOLAK: "bg-rose-50 text-rose-700 ring-rose-200",
  DIBATALKAN: "bg-slate-100 text-slate-600 ring-slate-200",
};

export const KEMASAN_LABEL: Record<string, string> = { CURAH: "Curah", BOX: "Box", PALET: "Palet", LAINNYA: "Lainnya" };

export interface PickupItem {
  id: string;
  nomor: string;
  status: PickupStatus;
  picNama: string;
  picTelepon: string;
  alamatJemput: string;
  kotaJemput: string;
  penerimaNama: string;
  penerimaTelepon: string;
  alamatTujuan: string;
  kotaTujuan: string;
  tanggalJemput: string;
  jamJemput: string;
  jumlahKoli: number;
  beratKg: number;
  volumeM3: number | null;
  kemasan: string;
  deskripsiBarang: string;
  biayaOleh: "PENGIRIM" | "PENERIMA";
  asuransi: boolean;
  nilaiBarang: number | null;
  packingKayu: boolean;
  catatanDriver: string | null;
  awb: string | null;
  createdAt: string;
  updatedAt: string;
  pemohonNama?: string;
}

export interface PickupDetailData extends PickupItem {
  pemohon: { id: string; nama: string; email: string | null; telepon: string | null; dihapus: boolean } | null;
  timeline: { id: string; actorType: "EXTERNAL" | "GMS"; actorNama: string; status: PickupStatus; pesan: string | null; createdAt: string }[];
}

/** "2026-12-28" + "09:30" -> "28/12/2026 09:30 WIB" */
export function formatJadwal(tanggal: string, jam: string): string {
  return `${tanggal.split("-").reverse().join("/")} ${jam} WIB`;
}
