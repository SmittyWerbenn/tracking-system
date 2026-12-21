// Shared labels for the Claim module (status flow and claim types), mirrored from api-worker/src/routes/claims.ts.
export type ClaimStatus = "DIAJUKAN" | "DIREVIEW_GMS" | "MENUNGGU_CLIENT" | "GMS_PROSES" | "SELESAI" | "DITOLAK";
export type ClaimJenis = "TUKAR_BARANG" | "GANTI_BARANG_RUSAK";

/** The normal flow, in order (DITOLAK ends a claim early and isn't a step). */
export const CLAIM_FLOW: ClaimStatus[] = ["DIAJUKAN", "DIREVIEW_GMS", "MENUNGGU_CLIENT", "GMS_PROSES", "SELESAI"];

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  DIAJUKAN: "Diajukan",
  DIREVIEW_GMS: "Direview GMS",
  MENUNGGU_CLIENT: "Menunggu Client",
  GMS_PROSES: "GMS Proses Claim",
  SELESAI: "Selesai",
  DITOLAK: "Ditolak",
};

export const CLAIM_STATUS_CLASS: Record<ClaimStatus, string> = {
  DIAJUKAN: "bg-sky-50 text-sky-700 ring-sky-200",
  DIREVIEW_GMS: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  MENUNGGU_CLIENT: "bg-amber-50 text-amber-800 ring-amber-200",
  GMS_PROSES: "bg-violet-50 text-violet-700 ring-violet-200",
  SELESAI: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  DITOLAK: "bg-rose-50 text-rose-700 ring-rose-200",
};

export const CLAIM_JENIS_LABEL: Record<ClaimJenis, string> = {
  TUKAR_BARANG: "Claim Tukar Barang",
  GANTI_BARANG_RUSAK: "Claim Ganti Barang Rusak",
};

export const CLAIM_JENIS_HINT: Record<ClaimJenis, string> = {
  TUKAR_BARANG: "Biaya ditanggung transport GMS",
  GANTI_BARANG_RUSAK: "Biaya penggantian ditanggung transport GMS",
};

export interface ClaimSummary {
  id: string;
  nomor: string;
  awb: string;
  jenis: ClaimJenis | null;
  status: ClaimStatus;
  komentar: string;
  createdAt: string;
  updatedAt: string;
  customerId?: string | null;
  pengajuNama?: string;
}

export interface ClaimEvent {
  id: string;
  actorType: "EXTERNAL" | "GMS" | "CLIENT";
  actorNama: string;
  statusBaru: ClaimStatus | null;
  komentar: string | null;
  createdAt: string;
}

export interface ClaimDetailData extends ClaimSummary {
  pengaju: { id?: string; nama: string; email?: string | null; telepon?: string | null; alamat?: string | null; dihapus?: boolean } | null;
  shipment: { awb: string; status: string; kotaAsal: string; kotaTujuan: string; penerimaNama: string; deskripsiBarang: string } | null;
  fotoBarang: { id: string; url: string }[];
  suratJalan: { id: string; url: string }[];
  events: ClaimEvent[];
}
