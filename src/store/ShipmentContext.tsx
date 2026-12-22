import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type {
  RecoveryStatus,
  Shipment,
  ShipmentFormData,
  ShipmentStatus,
  TimelineEvent,
  TimelineEventType,
  TrackingUpdateFormData,
  UpdateShipmentInfoData,
} from "../types";
import { api, ApiError, uploadFile } from "../utils/apiClient";
import { resolveFileEntries, podPhotoSlots, type FileRef } from "../utils/resolveFiles";
import { sendAdminDeliveryEmail } from "../utils/sendEmail";
import { adminResiUrl } from "../utils/urls";
import { useAuth } from "./AuthContext";
import { DoBalikAlertModal } from "../components/DoBalikBadge";

/** `layanan` is the service actually stored; `layananFallback` is true when
 * the requested one wasn't an active Master Layanan entry and the API
 * substituted LTL. */
export interface CreatedShipment {
  awb: string;
  reference?: string | null;
  resiToken?: string | null;
  layanan?: string;
  layananFallback?: boolean;
}

interface RawShipmentSummary {
  awb: string;
  pickupAt?: string | null;
  kendala?: { tanggal: string; lokasi?: string | null; keterangan?: string | null }[];
  deliveredAt?: string | null;
  reference?: string | null;
  resiToken?: string | null;
  internalNotes?: string | null;
  tanggalDibuat: string;
  jamDibuat: string;
  status: ShipmentStatus;
  pengirim: { nama: string; telepon: string; email: string };
  penerima: { nama: string; telepon: string; email: string };
  alamatAsal: string;
  kotaAsal: string;
  alamatTujuan: string;
  kotaTujuan: string;
  deskripsiBarang: string;
  layanan: Shipment["layanan"];
  beratKg: number;
  jumlahKoli: number;
  asuransi?: boolean;
  koliAsuransi?: string | null;
  nilaiAsuransi?: number | null;
  requiresDoBalik?: boolean;
  doBalikStatus?: "pending" | "returned" | null;
  doBalikReturnedAt?: string | null;
  packingKayu?: boolean;
  woodenPackingColli?: string | null;
  hasTransit?: boolean;
  truckId: string | null;
  armadaType?: "internal" | "sewa";
  vehiclePlate?: string | null;
  driverName?: string | null;
  fleets?: { plate: string; driver: string }[] | null;
  driverId?: string | null;
  truckNomorUnit: string | null;
  truckJenis: string | null;
  truckDriverNama: string | null;
  customerId: string | null;
  mitraId: string | null;
  mitraNama: string | null;
  emailTerkirim: boolean;
  emailTerkirimAt: string | null;
  slaValue: number | null;
  slaUnit: string | null;
  estimasiTiba: string | null;
  claimStatus: "pending" | null;
  claimDriverNama: string | null;
  claimDriverTelepon: string | null;
  claimRequestedAt: string | null;
  claimDriverId?: string | null;
  claimTruck?: { id: string; nomorUnit: string; jenis: string } | null;
  recovery?: { status: RecoveryStatus; requestedAt: string; rejectionReason: string | null } | null;
  createdByName?: string | null;
  createdByRole?: Shipment["createdByRole"];
  cancel?: Shipment["cancel"];
  hold?: Shipment["hold"] | null;
  holdPolicy?: Shipment["holdPolicy"];
  cancellation?: Shipment["cancellation"] | null;
  pod: { tanggal: string; jam: string; namaPenerima: string } | null;
  lastUpdate: { tanggal: string; jam: string; keterangan?: string | null; ltlStage?: string | null } | null;
}

export interface ClaimSeen {
  driverId: string;
  truckId: string | null;
}

export interface PendingClaim {
  awb: string;
  kotaAsal: string;
  kotaTujuan: string;
  alamatTujuan: string;
  deskripsiBarang: string;
  claimRequestedAt: string;
  driver: { id: string; nama: string; telepon: string };
  /** The unit this driver would run the shipment with (Master Armada). */
  truck: { id: string; nomorUnit: string; jenis: string } | null;
}

interface RawTimelineRow {
  id: string;
  type: TimelineEventType;
  lokasi: string;
  titik_id: string | null;
  tanggal: string;
  jam: string;
  keterangan: string;
  truck_id: string | null;
  truck_nomor_unit: string | null;
  truck_driver_nama: string | null;
  truck_sebelumnya_nomor_unit: string | null;
  input_by_name: string | null;
  input_at: string;
  internal_notes?: string | null;
  ltl_stage?: string | null;
}

interface RawPodRow {
  tanggal: string;
  jam: string;
  lokasi: string;
  nama_penerima: string;
  catatan: string | null;
}

function toShipment(row: RawShipmentSummary): Shipment {
  return {
    awb: row.awb,
    reference: row.reference ?? undefined,
    resiToken: row.resiToken ?? undefined,
    internalNotes: row.internalNotes?.trim() || undefined,
    tanggalDibuat: row.tanggalDibuat,
    jamDibuat: row.jamDibuat,
    status: row.status,
    pengirim: row.pengirim,
    penerima: row.penerima,
    alamatAsal: row.alamatAsal,
    kotaAsal: row.kotaAsal,
    alamatTujuan: row.alamatTujuan,
    kotaTujuan: row.kotaTujuan,
    deskripsiBarang: row.deskripsiBarang,
    layanan: row.layanan,
    beratKg: row.beratKg,
    jumlahKoli: row.jumlahKoli,
    asuransi: row.asuransi ?? false,
    koliAsuransi: row.koliAsuransi ?? null,
    nilaiAsuransi: row.nilaiAsuransi ?? null,
    requiresDoBalik: row.requiresDoBalik ?? false,
    doBalikStatus: row.doBalikStatus ?? null,
    doBalikReturnedAt: row.doBalikReturnedAt ?? null,
    packingKayu: row.packingKayu ?? false,
    woodenPackingColli: row.woodenPackingColli ?? null,
    hasTransit: row.hasTransit ?? false,
    truck:
      row.armadaType === "sewa"
        ? { nomorUnit: row.vehiclePlate ?? "-", jenis: "Vendor", driver: row.driverName ?? undefined }
        : {
            nomorUnit: row.truckNomorUnit ?? "-",
            jenis: row.truckJenis ?? "-",
            driver: row.truckDriverNama ?? undefined,
          },
    truckId: row.truckId ?? undefined,
    armadaType: row.armadaType === "sewa" ? "sewa" : "internal",
    vehiclePlate: row.vehiclePlate ?? undefined,
    driverName: row.driverName ?? undefined,
    fleets: row.fleets && row.fleets.length ? row.fleets : undefined,
    driverId: row.driverId ?? undefined,
    lastKeterangan: row.lastUpdate?.keterangan ?? undefined,
    pickupAt: row.pickupAt ?? undefined,
    kendala: row.kendala ?? undefined,
    deliveredAt: row.deliveredAt ?? undefined,
    customerId: row.customerId ?? undefined,
    mitraId: row.mitraId ?? undefined,
    mitraNama: row.mitraNama ?? undefined,
    timeline: row.lastUpdate
      ? [{ id: "last", type: row.status as TimelineEventType, lokasi: "", tanggal: row.lastUpdate.tanggal, jam: row.lastUpdate.jam, keterangan: "", ltlStage: row.lastUpdate.ltlStage ?? undefined }]
      : [],
    pod: row.pod
      ? { tanggal: row.pod.tanggal, jam: row.pod.jam, namaPenerima: row.pod.namaPenerima, lokasi: "", fotoSuratJalan: "" }
      : undefined,
    emailTerkirim: row.emailTerkirim,
    emailTerkirimAt: row.emailTerkirimAt ?? undefined,
    slaValue: row.slaValue ?? undefined,
    slaUnit: row.slaUnit ?? undefined,
    estimasiTiba: row.estimasiTiba ?? undefined,
    claimStatus: row.claimStatus ?? undefined,
    claimDriverNama: row.claimDriverNama ?? undefined,
    claimDriverTelepon: row.claimDriverTelepon ?? undefined,
    claimRequestedAt: row.claimRequestedAt ?? undefined,
    claimDriverId: row.claimDriverId ?? undefined,
    claimTruck: row.claimTruck ?? undefined,
    recovery: row.recovery
      ? { status: row.recovery.status, requestedAt: row.recovery.requestedAt, rejectionReason: row.recovery.rejectionReason ?? undefined }
      : undefined,
    createdByName: row.createdByName ?? undefined,
    createdByRole: row.createdByRole,
    cancel: row.cancel,
    hold: row.hold ?? undefined,
    holdPolicy: row.holdPolicy,
    cancellation: row.cancellation ?? undefined,
  };
}

function toTimelineEvent(row: RawTimelineRow, fotoUrls: string[], fotoIds?: string[]): TimelineEvent {
  return {
    id: row.id,
    type: row.type,
    lokasi: row.lokasi,
    titikId: row.titik_id ?? undefined,
    tanggal: row.tanggal,
    jam: row.jam,
    keterangan: row.keterangan,
    foto: fotoUrls.length > 0 ? fotoUrls : undefined,
    fotoIds: fotoIds && fotoIds.length === fotoUrls.length && fotoIds.length > 0 ? fotoIds : undefined,
    truck: row.truck_nomor_unit ? { nomorUnit: row.truck_nomor_unit, jenis: "-", driver: row.truck_driver_nama ?? undefined } : undefined,
    truckId: row.truck_id ?? undefined,
    truckSebelumnya: row.truck_sebelumnya_nomor_unit ? { nomorUnit: row.truck_sebelumnya_nomor_unit, jenis: "-" } : undefined,
    inputBy: row.input_by_name ?? undefined,
    internalNotes: row.internal_notes?.trim() || undefined,
    inputAt: row.input_at,
    ltlStage: row.ltl_stage ?? undefined,
  };
}

interface ShipmentDetailResponse {
  shipment: RawShipmentSummary;
  timeline: RawTimelineRow[];
  pod: RawPodRow | null;
  files: FileRef[];
  holds?: Shipment["holds"];
}

interface ShipmentListResponse {
  items: RawShipmentSummary[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface ShipmentListParams {
  status?: string;
  q?: string;
  page?: number;
  limit?: number;
  /** Client ID, or "__none__" for orders without one. */
  customer?: string;
  /** Created-date range (YYYY-MM-DD, inclusive). */
  from?: string;
  to?: string;
  /** Only stagnant orders: no tracking update for this many working days (Sundays and holidays skipped). */
  macet?: number;
  /** "1" = only DO Balik AWB, "pending" = DO Balik not returned yet. */
  doBalik?: "1" | "pending";
}

function listQuery(params: ShipmentListParams, defaultLimit: number): URLSearchParams {
  const search = new URLSearchParams();
  search.set("limit", String(params.limit ?? defaultLimit));
  search.set("page", String(params.page ?? 1));
  if (params.status) search.set("status", params.status);
  if (params.q) search.set("q", params.q);
  if (params.customer) search.set("customer", params.customer);
  if (params.from) search.set("from", params.from);
  if (params.to) search.set("to", params.to);
  if (params.macet) search.set("macet", String(params.macet));
  if (params.doBalik) search.set("doBalik", params.doBalik);
  return search;
}

/** One page of orders matching the filters, independent of the shared list state. */
export async function fetchShipmentsPage(params: ShipmentListParams): Promise<Shipment[]> {
  const res = await api.get<ShipmentListResponse>(`/api/shipments?${listQuery(params, 20).toString()}`);
  return res.items.map(toShipment);
}

/** Every order matching the filters, fetched 100 per request (for exports). */
export async function fetchAllShipments(params: ShipmentListParams): Promise<Shipment[]> {
  const all: Shipment[] = [];
  for (let page = 1; page <= 200; page++) {
    const res = await api.get<ShipmentListResponse>(`/api/shipments?${listQuery({ ...params, page, limit: 100 }, 100).toString()}`);
    all.push(...res.items.map(toShipment));
    if (page >= res.meta.totalPages) break;
  }
  return all;
}

interface ShipmentContextValue {
  shipments: Shipment[];
  isLoading: boolean;
  listMeta: { total: number; totalPages: number; page: number; limit: number };
  refresh: (params?: ShipmentListParams) => Promise<void>;
  getByAwb: (awb: string) => Promise<Shipment | null>;
  createShipment: (data: ShipmentFormData) => Promise<CreatedShipment>;
  /** Persists "email terkirim" on the order. Resolves to the saved timestamp, or null if saving failed. */
  markEmailSent: (awb: string) => Promise<string | null>;
  addTrackingUpdate: (data: TrackingUpdateFormData) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Admin/Superadmin: correct an existing tracking log. The API re-syncs the shipment status. */
  updateTimelineEvent: (
    awb: string,
    eventId: string,
    data: { type: TimelineEventType; lokasi: string; tanggal: string; jam: string; keterangan: string; internalNotes?: string; namaPenerima?: string; addPhotos?: string[]; removePhotoIds?: string[] },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Admin/Superadmin: delete a tracking log. The API re-syncs the shipment status. */
  deleteTimelineEvent: (awb: string, eventId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Admin: confirm the original DO / Surat Jalan came back (DO Balik -> selesai). */
  confirmDoBalik: (awb: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  updateShipmentInfo: (awb: string, data: UpdateShipmentInfoData) => Promise<{ ok: true } | { ok: false; error: string }>;
  updateShipmentAlamat: (
    awb: string,
    data: { alamatAsal: string; kotaAsal: string; alamatTujuan: string; kotaTujuan: string },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Client only: asks GMS to restore a cancelled order (does not change the order). */
  requestRecovery: (awb: string, alasan?: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  updatePodPhoto: (awb: string, slot: "barang" | "suratJalan", fotoDataUrl: string | undefined) => Promise<void>;
  /** Foto Bukti Serah Terima: saves both groups (3 positions each). Item = existing file id, new data URL, or null (empty / removed). */
  savePodPhotos: (awb: string, photos: { barang: PodPhotoDraft[]; suratJalan: PodPhotoDraft[] }) => Promise<void>;
  fetchPendingClaims: () => Promise<PendingClaim[]>;
  /** `seen` = the driver/unit the admin was looking at; the API refuses if either changed since. */
  confirmClaim: (awb: string, seen?: ClaimSeen) => Promise<{ ok: true } | { ok: false; error: string }>;
  rejectClaim: (awb: string, seen?: ClaimSeen) => Promise<{ ok: true } | { ok: false; error: string }>;
  unassignDriver: (awb: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Forward/assign (mitraId) or unassign (null) a shipment to a Mitra. The caller reloads its own (filtered) list. */
  assignMitra: (awb: string, mitraId: string | null) => Promise<{ ok: true } | { ok: false; error: string }>;
}

/** One position of Foto Bukti Serah Terima while editing: an existing file (id), a newly picked photo (dataUrl) or empty. */
export type PodPhotoDraft = { id?: string; dataUrl?: string } | null;

const ShipmentContext = createContext<ShipmentContextValue | null>(null);

export function ShipmentProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [doBalikAlertAwb, setDoBalikAlertAwb] = useState<string | null>(null);
  const [listMeta, setListMeta] = useState({ total: 0, totalPages: 1, page: 1, limit: 100 });

  // Several callers refresh with different filters (the provider on login, a
  // list page with its own status/search). Only the most recent call may write
  // the list, otherwise a slower earlier answer (e.g. the unfiltered one, which
  // hides cancelled orders) could replace a filtered view.
  const refreshSeq = useRef(0);

  async function refresh(params: ShipmentListParams = {}) {
    const seq = ++refreshSeq.current;
    setIsLoading(true);
    try {
      const search = listQuery(params, 20);
      const res = await api.get<ShipmentListResponse>(`/api/shipments?${search.toString()}`);
      if (seq !== refreshSeq.current) return;
      setShipments(res.items.map(toShipment));
      setListMeta({ total: res.meta.total, totalPages: res.meta.totalPages, page: res.meta.page, limit: res.meta.limit });
    } catch {
      if (seq === refreshSeq.current) setShipments([]);
    } finally {
      if (seq === refreshSeq.current) setIsLoading(false);
    }
  }

  useEffect(() => {
    // A page that mounted first (child effects run before this one) has already
    // asked for its own filtered list - don't clobber it with the default one.
    if (isAuthenticated) {
      if (refreshSeq.current === 0) refresh();
    } else {
      refreshSeq.current = 0;
      setShipments([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  async function getByAwb(awb: string): Promise<Shipment | null> {
    try {
      const res = await api.get<ShipmentDetailResponse>(`/api/shipments/${encodeURIComponent(awb)}`);
      const entries = await resolveFileEntries(res.files);
      const urlMap = new Map<string, string[]>();
      for (const r of entries) urlMap.set(r.key, [...(urlMap.get(r.key) ?? []), r.url]);
      const fotoBarangUrls = urlMap.get(`shipment_photo:${res.shipment.awb}`) ?? [];
      const fotoSuratJalanUrls = urlMap.get(`shipment_surat_jalan:${res.shipment.awb}`) ?? [];
      const podBarangUrls = urlMap.get(`pod_barang:${res.shipment.awb}`) ?? [];
      const podSuratJalanUrls = urlMap.get(`pod_surat_jalan:${res.shipment.awb}`) ?? [];
      const podBarangSlots = podPhotoSlots(entries.filter((r) => r.key === `pod_barang:${res.shipment.awb}`));
      const podSuratJalanSlots = podPhotoSlots(entries.filter((r) => r.key === `pod_surat_jalan:${res.shipment.awb}`));

      const timeline = res.timeline.map((row) =>
        toTimelineEvent(
          row,
          urlMap.get(`timeline_photo:${row.id}`) ?? [],
          entries.filter((r) => r.key === `timeline_photo:${row.id}`).map((r) => r.id),
        ),
      );

      return {
        ...toShipment(res.shipment),
        holds: res.holds ?? [],
        fotoBarang: fotoBarangUrls[0],
        fotoSuratJalan: fotoSuratJalanUrls[0],
        timeline,
        pod: res.pod
          ? {
              tanggal: res.pod.tanggal,
              jam: res.pod.jam,
              lokasi: res.pod.lokasi,
              namaPenerima: res.pod.nama_penerima,
              catatan: res.pod.catatan ?? undefined,
              fotoBarang: podBarangSlots[0]?.url ?? podBarangUrls[0],
              fotoSuratJalan: podSuratJalanSlots[0]?.url ?? podSuratJalanUrls[0] ?? "",
              fotoBarangSlots: podBarangSlots,
              fotoSuratJalanSlots: podSuratJalanSlots,
            }
          : undefined,
      };
    } catch {
      return null;
    }
  }

  async function createShipment(data: ShipmentFormData): Promise<CreatedShipment> {
    const res = await api.post<CreatedShipment>("/api/shipments", {
      pengirimNama: data.pengirim.nama,
      pengirimTelepon: data.pengirim.telepon,
      pengirimEmail: data.pengirim.email,
      penerimaNama: data.penerima.nama,
      penerimaTelepon: data.penerima.telepon,
      penerimaEmail: data.penerima.email,
      alamatAsal: data.alamatAsal,
      kotaAsal: data.kotaAsal,
      alamatTujuan: data.alamatTujuan,
      kotaTujuan: data.kotaTujuan,
      deskripsiBarang: data.deskripsiBarang,
      reference: data.reference?.trim() || undefined,
      internalNotes: data.internalNotes?.trim() || undefined,
      layanan: data.layanan,
      beratKg: data.beratKg,
      jumlahKoli: data.jumlahKoli,
      armadaType: data.armadaType ?? "internal",
      truckId: data.armadaType === "sewa" ? undefined : data.truckId || undefined,
      vehiclePlate: data.armadaType === "sewa" ? data.vehiclePlate?.trim() : undefined,
      driverName: data.armadaType === "sewa" ? data.driverName?.trim() || undefined : undefined,
      fleets: data.fleets && data.fleets.length ? data.fleets : undefined,
      slaValue: data.slaValue,
      customerId: data.customerId || undefined,
      hold: data.hold || undefined,
      holdReason: data.hold ? data.holdReason?.trim() : undefined,
      asuransi: data.asuransi || undefined,
      koliAsuransi: data.asuransi ? data.koliAsuransi : undefined,
      nilaiAsuransi: data.asuransi ? data.nilaiAsuransi : undefined,
      packingKayu: data.packingKayu || undefined,
      woodenPackingColli: data.woodenPackingColli?.trim() || undefined,
      hasTransit: data.hasTransit || undefined,
      requiresDoBalik: data.requiresDoBalik || undefined,
    });

    if (data.fotoBarang) {
      await uploadFile(data.fotoBarang, "shipment_photo", res.awb).catch(() => {});
    }
    if (data.fotoSuratJalan) {
      await uploadFile(data.fotoSuratJalan, "shipment_surat_jalan", res.awb).catch(() => {});
    }

    await refresh();
    return res;
  }

  // The email is sent by a separate worker, so the API has to be told it went
  // out - otherwise "Status Email" stays "Belum dikirim" after the next fetch.
  async function markEmailSent(awb: string): Promise<string | null> {
    let sentAt = new Date().toISOString();
    let saved = true;
    try {
      const res = await api.post<{ emailTerkirimAt: string }>(`/api/shipments/${encodeURIComponent(awb)}/email-sent`, {});
      sentAt = res.emailTerkirimAt ?? sentAt;
    } catch {
      saved = false;
    }
    setShipments((prev) => prev.map((s) => (s.awb === awb ? { ...s, emailTerkirim: true, emailTerkirimAt: sentAt } : s)));
    return saved ? sentAt : null;
  }

  // Notifies every active Admin/Superadmin by email once a shipment reaches
  // "Selesai / Terkirim" - triggered from either the admin or driver portal
  // (both funnel through addTrackingUpdate), so admins learn a delivery
  // completed without needing to be the one who marked it done.
  async function notifyAdminsDelivered(awb: string) {
    const [shipment, adminsRes] = await Promise.all([
      getByAwb(awb),
      api.get<{ items: { nama: string; email: string }[] }>("/api/admin-emails"),
    ]);
    if (!shipment || adminsRes.items.length === 0) return;

    const detailUrl = adminResiUrl(awb);
    await Promise.all(
      adminsRes.items.map((admin) =>
        sendAdminDeliveryEmail(shipment, detailUrl, admin.email, admin.nama).catch(() => {}),
      ),
    );
  }

  async function addTrackingUpdate(data: TrackingUpdateFormData) {
    try {
      // The hand-over (LTL: Terkirim / DELIVERED): POD photos + admin email.
      const isSelesai = data.type === "Selesai / Terkirim" && data.ltlStage !== "POD_RETURNED";
      const res = await api.post<{ eventId: string; doBalikAlert?: boolean }>(`/api/shipments/${encodeURIComponent(data.awb)}/timeline`, {
        type: data.type,
        ltlStage: data.ltlStage,
        lokasi: data.lokasi,
        titikId: data.titikId,
        tanggal: data.tanggal,
        jam: data.jam,
        keterangan: data.keterangan,
        // Per-AWB note: "" clears it, undefined leaves it alone.
        internalNotes: data.internalNotes?.trim(),
        truckId: data.truckId,
        namaPenerima: data.namaPenerima,
      });

      if (data.foto && data.foto.length > 0) {
        if (isSelesai) {
          await uploadFile(data.foto[0], "pod_barang", data.awb).catch(() => {});
          await uploadFile(data.foto[1] ?? data.foto[0], "pod_surat_jalan", data.awb).catch(() => {});
        } else {
          await Promise.all(data.foto.map((f) => uploadFile(f, "timeline_photo", res.eventId).catch(() => {})));
        }
      }

      await refresh();
      // DO Balik: the delivery is saved, so remind ops right away (modal lives in the provider, so it survives page navigation).
      if (res.doBalikAlert) setDoBalikAlertAwb(data.awb);
      // Fire-and-forget - never let a slow/failed internal email delay or
      // fail the status update itself, which is already saved by this point.
      if (isSelesai) notifyAdminsDelivered(data.awb).catch(() => {});
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal menyimpan update tracking." };
    }
  }

  async function updateTimelineEvent(
    awb: string,
    eventId: string,
    data: { type: TimelineEventType; lokasi: string; tanggal: string; jam: string; keterangan: string; internalNotes?: string; namaPenerima?: string; addPhotos?: string[]; removePhotoIds?: string[] },
  ) {
    try {
      const { addPhotos, removePhotoIds, ...fields } = data;
      await api.patch(`/api/shipments/${encodeURIComponent(awb)}/timeline/${encodeURIComponent(eventId)}`, fields);
      for (const id of removePhotoIds ?? []) await api.del(`/api/files/${encodeURIComponent(id)}`);
      for (const dataUrl of addPhotos ?? []) await uploadFile(dataUrl, "timeline_photo", eventId);
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal menyimpan perubahan log tracking." };
    }
  }

  async function deleteTimelineEvent(awb: string, eventId: string) {
    try {
      await api.del(`/api/shipments/${encodeURIComponent(awb)}/timeline/${encodeURIComponent(eventId)}`);
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal menghapus log tracking." };
    }
  }

  async function confirmDoBalik(awb: string) {
    try {
      await api.post(`/api/shipments/${encodeURIComponent(awb)}/do-balik/return`, {});
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal mengonfirmasi DO Balik." };
    }
  }

  async function updateShipmentInfo(awb: string, data: UpdateShipmentInfoData) {
    try {
      await api.patch(`/api/shipments/${encodeURIComponent(awb)}`, {
        pengirimNama: data.pengirim.nama,
        pengirimTelepon: data.pengirim.telepon,
        pengirimEmail: data.pengirim.email,
        penerimaNama: data.penerima.nama,
        penerimaTelepon: data.penerima.telepon,
        penerimaEmail: data.penerima.email,
        alamatAsal: data.alamatAsal,
        kotaAsal: data.kotaAsal,
        alamatTujuan: data.alamatTujuan,
        kotaTujuan: data.kotaTujuan,
        ...(data.tanggalDibuat && data.jamDibuat ? { tanggalDibuat: data.tanggalDibuat, jamDibuat: data.jamDibuat } : {}),
        ...(data.internalNotes !== undefined ? { internalNotes: data.internalNotes.trim() } : {}),
        ...(data.layanan ? { layanan: data.layanan } : {}),
        ...(data.deskripsiBarang !== undefined ? { deskripsiBarang: data.deskripsiBarang } : {}),
        ...(data.beratKg !== undefined ? { beratKg: data.beratKg } : {}),
        ...(data.jumlahKoli !== undefined ? { jumlahKoli: data.jumlahKoli } : {}),
        ...(data.asuransi !== undefined ? { asuransi: data.asuransi, koliAsuransi: data.koliAsuransi, nilaiAsuransi: data.nilaiAsuransi } : {}),
        ...(data.slaValue !== undefined ? { slaValue: data.slaValue } : {}),
        ...(data.requiresDoBalik !== undefined ? { requiresDoBalik: data.requiresDoBalik } : {}),
        ...(data.packingKayu !== undefined ? { packingKayu: data.packingKayu } : {}),
        ...(data.woodenPackingColli !== undefined ? { woodenPackingColli: data.woodenPackingColli?.trim() || null } : {}),
        ...(data.hasTransit !== undefined ? { hasTransit: data.hasTransit } : {}),
        ...(data.armadaType
          ? {
              armadaType: data.armadaType,
              truckId: data.armadaType === "sewa" ? undefined : data.truckId || undefined,
              vehiclePlate: data.armadaType === "sewa" ? data.vehiclePlate?.trim() : undefined,
              driverName: data.armadaType === "sewa" ? data.driverName?.trim() || undefined : undefined,
              fleets: data.fleets ?? [],
            }
          : {}),
      });
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal menyimpan perubahan." };
    }
  }

  async function updateShipmentAlamat(
    awb: string,
    data: { alamatAsal: string; kotaAsal: string; alamatTujuan: string; kotaTujuan: string },
  ) {
    try {
      await api.patch(`/api/shipments/${encodeURIComponent(awb)}/alamat`, {
        alamatAsal: data.alamatAsal,
        kotaAsal: data.kotaAsal,
        alamatTujuan: data.alamatTujuan,
        kotaTujuan: data.kotaTujuan,
      });
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal menyimpan perubahan alamat." };
    }
  }

  async function requestRecovery(awb: string, alasan?: string) {
    try {
      await api.post(`/api/shipments/${encodeURIComponent(awb)}/recovery-request`, { alasan });
      await refresh({ status: "Dibatalkan" });
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal mengajukan pemulihan." };
    }
  }

  async function updatePodPhoto(awb: string, slot: "barang" | "suratJalan", fotoDataUrl: string | undefined) {
    if (!fotoDataUrl) return;
    const entityType = slot === "suratJalan" ? "pod_surat_jalan" : "pod_barang";
    const uploaded = await uploadFile(fotoDataUrl, entityType, awb);
    await api.patch(`/api/shipments/${encodeURIComponent(awb)}/pod-photo`, { fotoFileId: uploaded.id, slot });
  }

  async function savePodPhotos(awb: string, photos: { barang: PodPhotoDraft[]; suratJalan: PodPhotoDraft[] }) {
    const resolve = async (list: PodPhotoDraft[], entityType: "pod_barang" | "pod_surat_jalan") =>
      Promise.all(
        list.map(async (d) => {
          if (!d) return null;
          if (d.id) return d.id;
          if (d.dataUrl) return (await uploadFile(d.dataUrl, entityType, awb)).id;
          return null;
        }),
      );
    const barang = await resolve(photos.barang, "pod_barang");
    const suratJalan = await resolve(photos.suratJalan, "pod_surat_jalan");
    await api.patch(`/api/shipments/${encodeURIComponent(awb)}/pod-photos`, { barang, suratJalan });
  }

  async function fetchPendingClaims(): Promise<PendingClaim[]> {
    const res = await api.get<{ items: PendingClaim[] }>("/api/shipments/claims/pending");
    return res.items;
  }

  async function confirmClaim(awb: string, seen?: ClaimSeen) {
    try {
      await api.post(`/api/shipments/${encodeURIComponent(awb)}/claim/confirm`, seen ? { driverId: seen.driverId, truckId: seen.truckId ?? "" } : undefined);
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal mengonfirmasi klaim." };
    }
  }

  async function rejectClaim(awb: string, seen?: ClaimSeen) {
    try {
      await api.post(`/api/shipments/${encodeURIComponent(awb)}/claim/reject`, seen ? { driverId: seen.driverId, truckId: seen.truckId ?? "" } : undefined);
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal menolak klaim." };
    }
  }

  async function unassignDriver(awb: string) {
    try {
      await api.post(`/api/shipments/${encodeURIComponent(awb)}/unassign`);
      await refresh();
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal membatalkan penugasan." };
    }
  }

  async function assignMitra(awb: string, mitraId: string | null) {
    try {
      await api.post(`/api/shipments/${encodeURIComponent(awb)}/assign-mitra`, { mitraId });
      return { ok: true as const };
    } catch (err) {
      return { ok: false as const, error: err instanceof ApiError ? err.message : "Gagal meneruskan ke Mitra." };
    }
  }

  return (
    <ShipmentContext.Provider
      value={{
        shipments,
        isLoading,
        listMeta,
        refresh,
        getByAwb,
        createShipment,
        markEmailSent,
        addTrackingUpdate,
        updateTimelineEvent,
        deleteTimelineEvent,
        confirmDoBalik,
        updateShipmentInfo,
        updateShipmentAlamat,
        requestRecovery,
        updatePodPhoto,
        savePodPhotos,
        fetchPendingClaims,
        confirmClaim,
        rejectClaim,
        unassignDriver,
        assignMitra,
      }}
    >
      {children}
      {doBalikAlertAwb && <DoBalikAlertModal awb={doBalikAlertAwb} onClose={() => setDoBalikAlertAwb(null)} />}
    </ShipmentContext.Provider>
  );
}

export function useShipments() {
  const ctx = useContext(ShipmentContext);
  if (!ctx) throw new Error("useShipments must be used within ShipmentProvider");
  return ctx;
}
