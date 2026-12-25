// Pure mapping from the API's shipment row to the app's Shipment. Also used by gms-api (Laporan Otomatis CSV): no browser imports.
import type { RecoveryStatus, Shipment, ShipmentStatus, TimelineEventType } from "../types";

export interface RawShipmentSummary {
  awb: string;
  pickupAt?: string | null;
  kendala?: { tanggal: string; lokasi?: string | null; keterangan?: string | null }[];
  deliveredAt?: string | null;
  /** List only: at least one Receive Photo / POD Photo is uploaded. */
  hasReceivePhoto?: boolean | null;
  hasPodPhoto?: boolean | null;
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

export function toShipment(row: RawShipmentSummary): Shipment {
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
    hasReceivePhoto: row.hasReceivePhoto ?? undefined,
    hasPodPhoto: row.hasPodPhoto ?? undefined,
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
