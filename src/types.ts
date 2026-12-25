export type ShipmentStatus =
  | "Dalam Persiapan"
  | "Berangkat"
  | "Transit"
  | "Dalam Perjalanan"
  | "Kendala"
  | "Tiba di Tujuan"
  | "Selesai / Terkirim"
  | "Dibatalkan"
  | "Re-route"
  | "Penarikan"
  | "Hold"
  | "Hold Delivery";

/** A Master Layanan name (e.g. "Regular", "LTL", or any custom layanan) - the
 * valid set is managed in Master Layanan and enforced by the API. */
export type LayananPengiriman = string;

export type TimelineEventType =
  | "Barang Diterima"
  | "Di pickup"
  | "Berangkat"
  | "Transit"
  | "Dalam Perjalanan"
  | "Kendala"
  | "Transfer Unit"
  | "Tiba di Tujuan"
  | "Selesai / Terkirim"
  | "Re-route"
  | "Penarikan"
  | "Hold Delivery";

export interface PersonInfo {
  nama: string;
  telepon: string;
  email: string;
}

/** Snapshot of a truck/driver as it was at a point in time (embedded in a
 * timeline event). See `Truck` for the master-data record it's sourced from. */
export type ArmadaType = "internal" | "sewa";

export interface TruckInfo {
  nomorUnit: string;
  jenis: string;
  driver?: string;
}

export interface TimelineEvent {
  id: string;
  type: TimelineEventType;
  lokasi: string;
  titikId?: string; // links to TitikLokasi master data, when chosen from it
  tanggal: string; // ISO date, e.g. 2026-09-11
  jam: string; // HH:mm
  keterangan: string;
  foto?: string[];
  /** File ids matching `foto` by index (timeline photos only; used to delete a single photo). */
  fotoIds?: string[];
  truck?: TruckInfo;
  truckId?: string; // links to Truck master data, when chosen from it
  truckSebelumnya?: TruckInfo;
  inputBy?: string;
  /** "Keterangan Internal": admin-only note on this log; never sent by the public API. */
  internalNotes?: string;
  inputAt?: string; // system timestamp ISO
  /** LTL only: fine-grained pipeline stage code (e.g. "PICKED_UP"); `type` is the coarse status it maps to. */
  ltlStage?: string;
}

export interface ProofOfDelivery {
  tanggal: string;
  jam: string;
  lokasi: string;
  fotoBarang?: string;
  fotoSuratJalan: string;
  /** Foto Bukti Serah Terima: 3 positions (Foto 1..3), null = empty. Admin detail only. */
  fotoBarangSlots?: ({ id: string; url: string } | null)[];
  fotoSuratJalanSlots?: ({ id: string; url: string } | null)[];
  namaPenerima: string;
  catatan?: string;
}

export interface Shipment {
  awb: string;
  /** "Referensi": the customer's own order identifier from the order template (unique per Client ID). */
  /** Token of the permanent public resi link (gms-logistics.id/resi/{token}); staff + own Client only. */
  resiToken?: string;
  reference?: string;
  /** "Keterangan Internal (Khusus Internal GMS)": vendor waybill / vendor name / ops note. Superadmin & Admin only. */
  internalNotes?: string;
  tanggalDibuat: string; // ISO date
  jamDibuat: string;
  status: ShipmentStatus;
  pengirim: PersonInfo;
  penerima: PersonInfo;
  alamatAsal: string;
  kotaAsal: string;
  alamatTujuan: string;
  kotaTujuan: string;
  deskripsiBarang: string;
  layanan: LayananPengiriman;
  beratKg: number;
  jumlahKoli: number;
  asuransi: boolean;
  koliAsuransi: string | null;
  nilaiAsuransi: number | null;
  /** List only: keterangan / internal note of the latest tracking log (for the CSV export). */
  lastKeterangan?: string;
  /** First Di-Pickup / Terkirim log dates, supplied by the list API (no full timeline there). */
  pickupAt?: string;
  deliveredAt?: string;
  /** List only: at least one Receive Photo (goods) / POD Photo (signed Surat Jalan) is uploaded. */
  hasReceivePhoto?: boolean;
  hasPodPhoto?: boolean;
  /** List only: every tracking log with status Kendala, oldest first (for the CSV export). */
  kendala?: { tanggal: string; lokasi?: string | null; keterangan?: string | null }[];
  /** DO Balik: the original Surat Jalan / DO must be returned after delivery. */
  requiresDoBalik?: boolean;
  /** null when not required; "pending" until ops confirm the document is back. */
  doBalikStatus?: "pending" | "returned" | null;
  doBalikReturnedAt?: string | null;
  /** LTL only: cargo needs wooden packing (enables the PACKING_* stages). */
  /** Koli numbers requested for wooden packing (free text, e.g. "63242,63243"). */
  woodenPackingColli?: string | null;
  packingKayu?: boolean;
  /** LTL only: route passes a transit hub (enables the TRANSIT_HUB stage). */
  hasTransit?: boolean;
  fotoBarang?: string;
  fotoSuratJalan?: string;
  truck: TruckInfo;
  truckId?: string; // links to Truck master data
  /** "internal" (Master Armada) or "sewa" (vendor, free-text plate; never in Pesanan Terbuka). */
  armadaType: ArmadaType;
  vehiclePlate?: string;
  /** Sewa only: optional free-text driver note. */
  driverName?: string;
  /** Multi-armada / multi-driver per AWB, null/empty when single. Internal: row 0 is the Master unit (driver empty = unit's driver). */
  fleets?: FleetEntry[];
  /** Internal only: registered driver of the assigned unit. */
  driverId?: string;
  /** Client ID this shipment is tagged to - mandatory on every
   * shipment, scopes visibility for Client accounts server-side. */
  customerId?: string | null;
  /** Kode Mitra this shipment has been forwarded/assigned to, if any -
   * scopes visibility for Mitra accounts server-side. Independent of
   * truckId: Client -> Shipment -> Mitra -> Driver. */
  mitraId?: string | null;
  mitraNama?: string | null;
  timeline: TimelineEvent[];
  pod?: ProofOfDelivery;
  emailTerkirim: boolean;
  emailTerkirimAt?: string;
  /** Admin only ever sets slaValue/slaUnit - estimasiTiba is always derived
   * server-side from those + tanggalDibuat, never entered directly. */
  slaValue?: number;
  slaUnit?: string;
  estimasiTiba?: string; // ISO date, ditampilkan ke customer bila tersedia
  /** Set while a driver has requested to claim this (still-unassigned)
   * shipment and is waiting for admin to confirm or reject it. */
  claimStatus?: "pending";
  claimDriverNama?: string;
  claimDriverTelepon?: string;
  claimRequestedAt?: string;
  claimDriverId?: string;
  /** Unit the claiming driver would use (Master Armada). */
  claimTruck?: { id: string; nomorUnit: string; jenis: string };
  /** Latest "Request Pemulihan" for a cancelled order. This is a process, not an
   * order status - the order itself stays Dibatalkan until GMS approves. */
  recovery?: { status: RecoveryStatus; requestedAt: string; rejectionReason?: string };
  /** Who created the order and in which role - cancellation rules follow the creator. */
  createdByName?: string;
  createdByRole?: "Client" | "Admin" | "Superadmin";
  /** What the signed-in user may do about cancelling, decided by the API. */
  cancel?: CancelPolicy;
  /** Active Hold (order parked, hidden from Driver/Mitra); only present while status is "Hold". */
  hold?: { reason: string; holdAt: string; holdBy: string; holdByRole: string; previousStatus: string };
  /** What the signed-in user may do about Hold/Release, decided by the API (creator ownership). */
  holdPolicy?: HoldPolicy;
  /** Every Hold episode, newest first (detail only). */
  holds?: HoldRecord[];
  /** Latest cancellation request (a process, separate from the order status). */
  cancellation?: CancellationRequest;
}

export interface HoldPolicy {
  canHold: boolean;
  canRelease: boolean;
  blockedReason: string | null;
}

export interface HoldRecord {
  id: string;
  previousStatus: string;
  holdReason: string;
  holdAt: string;
  holdBy: string;
  holdByRole: string;
  releasedAt: string | null;
  releasedBy: string | null;
  releasedByRole: string | null;
  releaseReason: string | null;
}

export interface CancelPolicy {
  canDirect: boolean;
  canRequest: boolean;
  canDecide: boolean;
  blockedReason: string | null;
}

export type CancellationStatus = "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN" | "EXPIRED";

export interface CancellationRequest {
  id: string;
  status: CancellationStatus;
  reason: string;
  requestedBy: string;
  requestedByRole: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedByRole: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
}

export type RecoveryStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ShipmentFormData {
  /** Optional "Referensi" (customer order id). The API refuses a second AWB for the same one. */
  reference?: string;
  /** Optional internal note (Superadmin/Admin only; ignored by the API for other roles). */
  internalNotes?: string;
  pengirim: PersonInfo;
  penerima: PersonInfo;
  alamatAsal: string;
  kotaAsal: string;
  alamatTujuan: string;
  kotaTujuan: string;
  deskripsiBarang: string;
  layanan: LayananPengiriman;
  beratKg: number;
  jumlahKoli: number;
  fotoBarang?: string;
  fotoSuratJalan?: string;
  /** Optional - leave empty to create an unassigned ("Pesanan Terbuka")
   * shipment any driver can request to claim. */
  truckId?: string;
  /** Default "internal". "sewa" needs vehiclePlate; driverName optional. */
  armadaType?: ArmadaType;
  vehiclePlate?: string;
  driverName?: string;
  /** Multi-armada: [{plate, driver}]; sewa = all rows, internal = Master unit first then extras. */
  fleets?: FleetEntry[];
  /** SLA in business days; ETA is calculated server-side from this. */
  slaValue?: number;
  /** Client ID - mandatory. A Client's value is ignored by the
   * server and force-replaced with its own; other creator roles must
   * supply one explicitly. */
  customerId?: string;
  /** Create the AWB already parked on Hold (needs holdReason). */
  hold?: boolean;
  holdReason?: string;
  /** Insurance: when true, koliAsuransi (comma-separated koli numbers) +
   * nilaiAsuransi (Rupiah > 0) are required. */
  asuransi?: boolean;
  koliAsuransi?: string;
  nilaiAsuransi?: number;
  /** DO Balik (Delivery Order Kembali). */
  requiresDoBalik?: boolean;
  /** LTL only: wooden packing / transit hub on the route. */
  /** Koli numbers requested for wooden packing (free text, e.g. "63242,63243"). */
  woodenPackingColli?: string | null;
  packingKayu?: boolean;
  hasTransit?: boolean;
}

export interface TrackingUpdateFormData {
  awb: string;
  type: TimelineEventType;
  /** LTL only: the pipeline stage picked; `type` is then its coarse legacy status. */
  ltlStage?: string;
  lokasi: string;
  titikId?: string;
  tanggal: string;
  jam: string;
  keterangan: string;
  foto?: string[];
  truckId?: string;
  /** Who actually signed for/received the package - only captured (and
   * required) when type is "Selesai / Terkirim"; can differ from the
   * shipment's named penerima (e.g. a colleague receiving on their behalf). */
  namaPenerima?: string;
  /** Optional internal note for this log (Superadmin/Admin only). */
  internalNotes?: string;
}

export interface UpdateShipmentInfoData {
  /** Superadmin/Admin only: Tanggal (YYYY-MM-DD) & Jam (HH:mm) order, WIB. Syncs the "Order Dibuat" log; ETA/KPI unchanged. */
  tanggalDibuat?: string;
  jamDibuat?: string;
  /** Sent only by Superadmin/Admin; an empty string clears the note. */
  internalNotes?: string;
  pengirim: PersonInfo;
  penerima: PersonInfo;
  alamatAsal: string;
  kotaAsal: string;
  alamatTujuan: string;
  kotaTujuan: string;
  /** Omit to leave the layanan untouched; a changed value must be an active
   * Master Layanan entry (the API rejects anything else). */
  layanan?: LayananPengiriman;
  /** Barang details - omit to leave untouched. */
  deskripsiBarang?: string;
  beratKg?: number;
  jumlahKoli?: number;
  /** Insurance: omit to leave untouched. When present, asuransi=true requires
   * koliAsuransi + nilaiAsuransi; asuransi=false clears them. */
  asuransi?: boolean;
  koliAsuransi?: string;
  nilaiAsuransi?: number;
  /** DO Balik: omit to leave untouched. */
  requiresDoBalik?: boolean;
  /** LTL only: omit to leave untouched. */
  /** Koli numbers requested for wooden packing (free text, e.g. "63242,63243"). */
  woodenPackingColli?: string | null;
  packingKayu?: boolean;
  hasTransit?: boolean;
  /** Armada (admin only) - omit to leave untouched. */
  armadaType?: ArmadaType;
  truckId?: string;
  vehiclePlate?: string;
  driverName?: string;
  fleets?: FleetEntry[];
  /** Omit to leave SLA/ETA untouched; pass a number to set/change it, or
   * null to clear it - either recalculates estimasiTiba server-side. */
  slaValue?: number | null;
}

// ---------------------------------------------------------------------------
// Master Armada (Truck / Driver)
// ---------------------------------------------------------------------------

export type ArmadaStatus = "Available" | "On Trip" | "Maintenance" | "Inactive";

export interface Driver {
  id: string;
  nama: string;
  telepon: string;
}

export interface Truck {
  id: string;
  nomorUnit: string;
  jenis: string;
  kapasitas: string;
  driverId: string;
  status: ArmadaStatus;
  keterangan?: string;
  /** Staff only: the Client this unit is currently dedicated to (null/undefined = not assigned). */
  dedicatedCustomerId?: string;
  dedicatedCustomerNama?: string;
}

// ---------------------------------------------------------------------------
// Master Kota / Titik Transit
// ---------------------------------------------------------------------------

export type TitikJenis = "Gudang" | "Hub" | "Transit" | "Cabang" | "Tujuan";

export interface TitikLokasi {
  id: string;
  /** "Kota / Kabupaten" - also the value order forms/tracking store as city. */
  namaKota: string;
  /** Provinsi (optional). */
  provinsi: string;
  /** Nama Titik Transit (legacy, no longer shown or edited in the UI). Often empty. */
  namaTitik: string;
  /** Optional code (e.g. province code). */
  kodeKota: string;
  /** Optional area name, shown right after Kode. */
  namaArea: string;
  jenis: TitikJenis;
  aktif: boolean;
}

// ---------------------------------------------------------------------------
// Multi-role user management
// ---------------------------------------------------------------------------

/** Superadmin: full access, including managing other users. Admin: can
 * create/edit shipments, fleet, locations, etc. but not manage users.
 * Driver: can only open Update Tracking to log an in-transit status or mark
 * a shipment as delivered - no access to create shipments, fleet/location
 * master data, settings, or user management. Viewer: read-only everywhere. */
export type UserRole = "Superadmin" | "Admin" | "Driver" | "Viewer" | "Client" | "Mitra";

/** Roles assignable to OTHER team members via Manajemen User - Superadmin
 * itself isn't assignable there, it's the single account signed in. */
export const ASSIGNABLE_USER_ROLES: UserRole[] = ["Admin", "Driver", "Viewer", "Client", "Mitra"];

/** Display-only label for a role - the underlying value stays "Admin"
 * everywhere in code/DB/API (permission checks, ROLES arrays, etc.); only
 * user-facing text should route through this, to show "GMS-Admin" instead
 * without touching any functional role comparison. */
const ROLE_DISPLAY_LABEL: Record<UserRole, string> = {
  Superadmin: "Superadmin",
  Admin: "GMS-Admin",
  Driver: "Driver",
  Viewer: "Viewer",
  "Client": "Client",
  Mitra: "Mitra",
};

export function roleLabel(role: UserRole): string {
  return ROLE_DISPLAY_LABEL[role];
}

export interface AppUser {
  id: string;
  nama: string;
  email: string;
  role: UserRole;
  aktif: boolean;
  lastLogin?: string;
  /** File id of the user's avatar (see api-worker's `files` table) -
   * resolve to a viewable URL with `useFileUrl`, never a raw image itself. */
  foto?: string;
  /** Client ID - set only for role "Client", scopes that account
   * to just its own customer's shipments. Primary (first) of customerIds. */
  customerId?: string | null;
  /** Every Client ID the account holds (Client / Viewer can hold several). */
  customerIds?: string[];
  /** Kode Mitra - set only for role "Mitra", scopes that account to just
   * the shipments forwarded/assigned to this Mitra. */
  mitraId?: string | null;
  /** Nopol - the plate number(s) of the truck(s) linked to a Driver account
   * (user -> driver -> truck). Null for accounts without a truck. */
  nopol?: string | null;
  /** Phone number from the linked driver record. */
  driverTelepon?: string | null;
  createdAt?: string;
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export type AuditAction =
  | "CREATE_AWB"
  | "UPDATE_STATUS"
  | "UPDATE_TRUCK"
  | "TRANSFER_TRUCK"
  | "ADD_ISSUE"
  | "UPLOAD_POD"
  | "CLOSE_SHIPMENT"
  | "SEND_NOTIFICATION"
  | "CREATE_TRUCK"
  | "UPDATE_TRUCK_MASTER"
  | "CREATE_LOCATION"
  | "UPDATE_LOCATION"
  | "CREATE_USER"
  | "UPDATE_USER"
  | "UPDATE_SHIPMENT_INFO"
  | "UPDATE_POD_PHOTO"
  | "CANCEL_SHIPMENT"
  | "REROUTE_SHIPMENT"
  | "PULLBACK_SHIPMENT"
  | "REQUEST_ORDER_RECOVERY"
  | "APPROVE_ORDER_RECOVERY"
  | "REJECT_ORDER_RECOVERY"
  | "RECOVER_ORDER"
  | "LOGIN_SUCCESS"
  | "LOGIN_FAILED"
  | "PASSWORD_CHANGED"
  | "FILE_UPLOADED"
  | "FILE_DELETED";

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO
  userName: string;
  role: UserRole;
  action: AuditAction;
  actionLabel: string; // human readable, e.g. "UPDATE STATUS"
  module: string; // e.g. "Shipment", "Master Armada", "Master Kota", "User"
  awb?: string;
  description: string;
}

// ---------------------------------------------------------------------------
// Notification center (mock email triggers)
// ---------------------------------------------------------------------------

export type NotificationTrigger = "AWB_CREATED" | "KENDALA" | "SELESAI";

export interface NotificationItem {
  id: string;
  awb: string;
  trigger: NotificationTrigger;
  subject: string;
  toEmail: string;
  toName: string;
  recipientRole: "penerima" | "pengirim";
  createdAt: string;
  isRead: boolean;
}

// ---------------------------------------------------------------------------
// Customer feedback
// ---------------------------------------------------------------------------

export interface Feedback {
  id: string;
  awb: string;
  customerName: string;
  rating: number; // 1-5
  comment?: string;
  submittedAt: string;
}

export interface FleetEntry {
  plate: string;
  driver: string;
}
