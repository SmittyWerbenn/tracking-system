import type { Router } from "../router";
import { customerScopeSql, isCustomerScoped, ownsCustomer, resolveClientCustomerId } from "../clientScope";
import { mitraScopeSql, mitraVisibleShipment } from "../mitraScope";
import { customerFilterSql, parseCustomerFilter } from "../customerFilter";
import type { Ctx, AuthedUser } from "../types";
import { ok, Errors, HttpError } from "../http";
import { parseJsonBody, reqString, reqEnum, reqNumber, reqEmail, optString, optNumber } from "../validate";
import { findActiveLayanan, resolveLayananForOrder } from "../layanan";
import { newId, newResiToken } from "../crypto";
import { requireAuth, requirePermission } from "../authMiddleware";
import { writeAuditLog } from "../audit";
import { parsePagination, pageMeta, likeTerm, orderBy } from "../pagination";
import { AwbClientIdError, generateClientAwb, isDuplicateAwbError } from "../awb";
import { wibNow } from "../wib";
import { TIMELINE_EVENT_TYPES, eventTypeToShipmentStatus, isForwardTransition, statusForPipeline, timelineOrderSql, type TimelineEventType } from "../status";
import { effectiveSlaDays, etaFromPickup, firstPickupDate } from "../sla";
import { loadHolidays } from "../holidays";
import { lastEventBeforeSql, stagnantCutoff } from "../stagnant";
import { syncOrderDate } from "../shipmentStateSync";
import { deleteObjectsQuietly } from "../recycle";
import { cancelPolicy, creatorRoleOf, pickupEvidenceSql } from "../cancellation";
import { holdPolicy } from "../hold";
import { resolveArmada, parseFleetsJson } from "../armada";
import { isDriverHiddenLayanan, driverVisibleLayananSql } from "../driverScope";
import { isLtlLayanan, getLtlStage, currentLtlIndex, canLogLtlStage, LTL_STAGES, LTL_STAGE_CODES, LTL_FINAL_INDEX, renderLtlDescription } from "../ltl";

/** Default timeline description per status, used when a tracking update is submitted without keterangan. */
const DEFAULT_KETERANGAN: Partial<Record<TimelineEventType, string>> = {
  "Di pickup": "Paket telah di-pickup.",
  Berangkat: "Paket telah diberangkatkan.",
  Transit: "Paket telah tiba di gudang GMS Logistics",
  "Dalam Perjalanan": "Paket sedang dalam perjalanan ke penerima.",
  "Tiba di Tujuan": "Paket telah tiba di kota tujuan.",
  "Selesai / Terkirim": "Paket telah diterima.",
  "Transfer Unit": "Paket dipindahkan ke unit armada lain.",
  "Re-route": "Paket dialihkan ke rute lain.",
  Penarikan: "Paket ditarik kembali ke gudang asal.",
  "Hold Delivery": "Pengiriman barang ditunda sementara.",
};

const POD_EDIT_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;

/** "Keterangan Internal": private to GMS operations. Everyone else (Client, Mitra, Driver, customer-linked Viewer) never receives it. */
const INTERNAL_NOTE_ROLES = new Set(["Superadmin", "Admin"]);
const INTERNAL_NOTES_MAX = 500;
const canSeeInternalNotes = (role: string) => INTERNAL_NOTE_ROLES.has(role);

function readInternalNotes(body: Record<string, unknown>): string | null {
  const v = optString(body, "internalNotes") ?? null;
  if (v && v.length > INTERNAL_NOTES_MAX) throw Errors.badRequest(`Keterangan Internal maksimal ${INTERNAL_NOTES_MAX} karakter.`);
  return v;
}

/** Client accounts never learn which Mitra (partner agent) handles an order. */
export function forActor(rawSummary: ReturnType<typeof shipmentSummary>, role: string) {
  const summary = canSeeInternalNotes(role)
    ? rawSummary
    : { ...rawSummary, internalNotes: null as unknown };
  if (role === "Mitra") return { ...summary, resiToken: null, createdByName: null, createdByRole: null as unknown as typeof summary.createdByRole, hold: null, holdPolicy: undefined };
  return role === "Client" ? { ...summary, mitraId: null, mitraNama: null } : summary;
}

export function shipmentSummary(row: Record<string, unknown>) {
  return {
    awb: row.awb,
    reference: row.reference ?? null,
    // Public resi link token (gms-logistics.id/resi/{token}). Never part of public tracking output.
    resiToken: (row.resi_token as string | null) ?? null,
    internalNotes: row.internal_notes ?? null,
    tanggalDibuat: row.tanggal_dibuat,
    jamDibuat: row.jam_dibuat,
    status: row.status,
    pengirim: { nama: row.pengirim_nama, telepon: row.pengirim_telepon, email: row.pengirim_email },
    penerima: { nama: row.penerima_nama, telepon: row.penerima_telepon, email: row.penerima_email },
    alamatAsal: row.alamat_asal,
    kotaAsal: row.kota_asal,
    alamatTujuan: row.alamat_tujuan,
    kotaTujuan: row.kota_tujuan,
    deskripsiBarang: row.deskripsi_barang,
    layanan: row.layanan,
    beratKg: row.berat_kg,
    jumlahKoli: row.jumlah_koli,
    asuransi: !!row.asuransi,
    koliAsuransi: row.koli_asuransi ?? null,
    nilaiAsuransi: row.nilai_asuransi ?? null,
    requiresDoBalik: !!row.requires_do_balik,
    doBalikStatus: row.requires_do_balik ? (row.do_balik_status === "returned" ? "returned" : "pending") : null,
    doBalikReturnedAt: row.do_balik_returned_at ?? null,
    packingKayu: !!row.packing_kayu,
    woodenPackingColli: row.wooden_packing_colli ?? null,
    hasTransit: !!row.has_transit,
    truckId: row.truck_id,
    armadaType: row.armada_type === "sewa" ? "sewa" : "internal",
    vehiclePlate: row.vehicle_plate ?? row.truck_nomor_unit ?? null,
    driverName: row.driver_name ?? null,
    fleets: parseFleetsJson(row.fleets),
    driverId: row.driver_id ?? null,
    truckNomorUnit: row.truck_nomor_unit ?? null,
    truckJenis: row.truck_jenis ?? null,
    truckDriverNama: row.truck_driver_nama ?? null,
    customerId: row.customer_id ?? null,
    slaValue: row.sla_value ?? null,
    slaUnit: row.sla_unit ?? null,
    estimasiTiba: row.estimasi_tiba ?? null,
    claimStatus: row.claim_status ?? null,
    claimDriverNama: row.claim_driver_nama ?? null,
    claimDriverTelepon: row.claim_driver_telepon ?? null,
    claimRequestedAt: row.claim_requested_at ?? null,
    claimDriverId: row.claim_driver_id ?? null,
    claimTruck: row.claim_truck_id ? { id: row.claim_truck_id, nomorUnit: row.claim_truck_nomor_unit, jenis: row.claim_truck_jenis } : null,
    mitraId: row.mitra_id ?? null,
    mitraNama: row.mitra_nama ?? null,
    emailTerkirim: !!row.email_terkirim,
    emailTerkirimAt: row.email_terkirim_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    pod: row.pod_tanggal
      ? { tanggal: row.pod_tanggal, jam: row.pod_jam, namaPenerima: row.pod_nama_penerima }
      : null,
    pickupAt: row.first_pickup_tanggal ?? null,
    deliveredAt: row.delivered_tanggal ?? null,
    // List only (null elsewhere): is there at least one Receive Photo / POD Photo?
    hasReceivePhoto: row.has_receive_photo == null ? null : !!row.has_receive_photo,
    hasPodPhoto: row.has_pod_photo == null ? null : !!row.has_pod_photo,
    kendala: row.kendala_json ? (JSON.parse(String(row.kendala_json)) as unknown[]) : [],
    lastUpdate: row.last_tanggal
      ? { tanggal: row.last_tanggal, jam: row.last_jam, keterangan: row.last_keterangan ?? null, ltlStage: row.last_ltl_stage ?? null }
      : null,
    recovery: row.recovery_status
      ? { status: row.recovery_status, requestedAt: row.recovery_requested_at, rejectionReason: row.recovery_rejection_reason ?? null }
      : null,
    hold: row.status === "Hold" && row.h_id
      ? {
          reason: row.h_reason,
          holdAt: row.h_at,
          holdBy: row.h_by,
          holdByRole: row.h_by_role,
          previousStatus: row.h_prev,
        }
      : null,
    createdByName: row.created_by_name ?? null,
    createdByRole: creatorRoleOf({ created_by_role: row.created_by_role as string | null, customer_id: row.customer_id as string | null }),
    cancellation: row.cr_id
      ? {
          id: row.cr_id,
          status: row.cr_status,
          reason: row.cr_reason,
          requestedBy: row.cr_requested_by_name,
          requestedByRole: row.cr_requested_by_role,
          requestedAt: row.cr_requested_at,
          decidedBy: row.cr_decided_by_name ?? null,
          decidedByRole: row.cr_decided_by_role ?? null,
          decidedAt: row.cr_decided_at ?? null,
          decisionReason: row.cr_decision_reason ?? null,
        }
      : null,
  };
}

/** Whether this actor may Hold / Release this order (ownership + state, computed on the server). */
function withHoldPolicy<T extends ReturnType<typeof shipmentSummary>>(summary: T, row: Record<string, unknown>, actor: AuthedUser) {
  return {
    ...summary,
    holdPolicy: holdPolicy(
      {
        status: String(row.status),
        customer_id: (row.customer_id as string | null) ?? null,
        created_by: (row.created_by as string | null) ?? null,
        created_by_role: (row.created_by_role as string | null) ?? null,
        has_pickup: Number(row.has_pickup ?? 0),
        pending_cancel: row.cr_status === "PENDING",
      },
      actor,
    ),
  };
}

/** What this actor may do about cancelling the order (computed on the server; the UI only renders it). */
function withCancelPolicy(summary: ReturnType<typeof shipmentSummary>, row: Record<string, unknown>, actor: AuthedUser) {
  return {
    ...summary,
    cancel: cancelPolicy(
      {
        status: String(row.status),
        customer_id: (row.customer_id as string | null) ?? null,
        created_by_role: (row.created_by_role as string | null) ?? null,
        has_pickup: Number(row.has_pickup ?? 0),
        pending_request: row.cr_status === "PENDING",
      },
      actor,
    ),
  };
}

/** Pseudo status filter for GET /api/shipments: everything that is not final (delivered / POD returned / closed / cancelled). */
const ON_PROCESS_STATUS = "on_process";
export const ON_PROCESS_EXCLUDED_STATUSES = [
  "DELIVERED", "TERKIRIM", "Selesai / Terkirim",
  "POD_RETURNED", "POD Kembali",
  "CLOSED", "CANCELLED", "DIBATALKAN", "Dibatalkan",
];

/** Shared guard for changing POD photos: POD must exist, Driver/Mitra only on their own assignment (and not once Closed),
 * and the edit window (60 days; Superadmin unlimited) must still be open. */
async function assertPodPhotoAccess(ctx: Ctx, actor: { id: string; role: string; mitraId?: string | null }, awb: string): Promise<void> {
    const pod = await ctx.env.DB.prepare(`SELECT delivered_at FROM shipment_pod WHERE awb = ?`).bind(awb).first<{
      delivered_at: string;
    }>();
    if (!pod) throw Errors.notFound("POD untuk AWB ini belum ada.");

    // Anti-IDOR: a Driver / Mitra may only touch the POD of their own assignment (same rule as POST /timeline).
    if (actor.role === "Driver" || actor.role === "Mitra") {
      const sh = await ctx.env.DB.prepare(`SELECT truck_id, mitra_id, layanan FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
        .bind(awb)
        .first<{ truck_id: string | null; mitra_id: string | null; layanan: string | null }>();
      if (!sh) throw Errors.notFound("AWB tidak ditemukan.");
      if (actor.role === "Driver" && isDriverHiddenLayanan(sh.layanan)) throw Errors.notFound("AWB tidak ditemukan.");
      if (actor.role === "Mitra") {
        if (sh.mitra_id !== actor.mitraId) throw Errors.forbidden("Pengiriman ini bukan tugas Mitra Anda.");
        // A POD only exists once the shipment is delivered, and from then on it is locked for the Mitra.
        throw Errors.forbidden("Pengiriman ini sudah Terkirim dan terkunci. Hubungi admin GMS bila foto POD perlu diperbaiki.");
      } else {
        const owns = await ctx.env.DB.prepare(`SELECT 1 FROM trucks t JOIN drivers d ON d.id = t.driver_id WHERE t.id = ? AND d.user_id = ?`)
          .bind(sh.truck_id, actor.id)
          .first();
        if (!owns) throw Errors.forbidden("Pengiriman ini bukan tugas Anda.");
      }
      // Closed (POD Kembali): only Superadmin / Admin may still change POD material.
      const closed = await ctx.env.DB.prepare(`SELECT 1 FROM shipment_timeline_events WHERE awb = ? AND ltl_stage = 'POD_RETURNED' LIMIT 1`)
        .bind(awb)
        .first();
      if (closed) throw Errors.forbidden("Pengiriman ini sudah Closed (POD Kembali). Hanya Superadmin dan Admin yang dapat mengubah foto POD.");
    }

    const deliveredAtMs = new Date(pod.delivered_at).getTime();
    if (actor.role !== "Superadmin" && Date.now() - deliveredAtMs > POD_EDIT_WINDOW_MS) {
      throw Errors.unprocessable("Batas waktu 60 hari untuk mengganti foto POD sudah lewat.");
    }

}

/** SELECT + joins behind the shipment list; rows go through shipmentSummary(). Also used by Laporan Otomatis. */
export const SHIPMENT_LIST_SELECT = `SELECT s.*, t.nomor_unit as truck_nomor_unit, d.nama as truck_driver_nama,
       cd.nama as claim_driver_nama, cd.telepon as claim_driver_telepon,
       m.nama as mitra_nama,
       p.tanggal as pod_tanggal, p.jam as pod_jam, p.nama_penerima as pod_nama_penerima,
       le.tanggal as last_tanggal, le.jam as last_jam, le.keterangan as last_keterangan, le.ltl_stage as last_ltl_stage,
       rr.status as recovery_status, rr.requested_at as recovery_requested_at, rr.rejection_reason as recovery_rejection_reason,
       ${pickupEvidenceSql("s.awb")} AS has_pickup,
       (SELECT e.tanggal FROM shipment_timeline_events e WHERE e.awb = s.awb AND (e.ltl_stage = 'PICKED_UP' OR (e.type = 'Di pickup' AND e.ltl_stage IS NULL)) ORDER BY ${timelineOrderSql("ASC", "e")} LIMIT 1) AS first_pickup_tanggal,
       (SELECT e.tanggal FROM shipment_timeline_events e WHERE e.awb = s.awb AND (e.ltl_stage = 'DELIVERED' OR e.type = 'Selesai / Terkirim') ORDER BY (e.ltl_stage = 'DELIVERED') DESC, ${timelineOrderSql("ASC", "e")} LIMIT 1) AS delivered_tanggal,
       (SELECT json_group_array(json_object('tanggal', k.tanggal, 'lokasi', k.lokasi, 'keterangan', k.keterangan)) FROM (SELECT e.tanggal, e.lokasi, e.keterangan FROM shipment_timeline_events e WHERE e.awb = s.awb AND e.type = 'Kendala' ORDER BY ${timelineOrderSql("ASC", "e")}) k) AS kendala_json,
       EXISTS (SELECT 1 FROM files f WHERE f.entity_type = 'pod_barang' AND f.entity_id = s.awb) AS has_receive_photo,
       EXISTS (SELECT 1 FROM files f WHERE f.entity_type = 'pod_surat_jalan' AND f.entity_id = s.awb) AS has_pod_photo,
       cr.id as cr_id, cr.status as cr_status, cr.reason as cr_reason, cr.requested_by_name as cr_requested_by_name,
       cr.requested_by_role as cr_requested_by_role, cr.requested_at as cr_requested_at, cr.decided_by_name as cr_decided_by_name,
       cr.decided_by_role as cr_decided_by_role, cr.decided_at as cr_decided_at, cr.decision_reason as cr_decision_reason,
       h.id as h_id, h.previous_status as h_prev, h.hold_reason as h_reason, h.hold_at as h_at, h.hold_by_name as h_by, h.hold_by_role as h_by_role
FROM shipments s
LEFT JOIN trucks t ON t.id = s.truck_id
LEFT JOIN drivers d ON d.id = t.driver_id
LEFT JOIN drivers cd ON cd.id = s.claim_driver_id
LEFT JOIN mitras m ON m.kode_mitra = s.mitra_id
LEFT JOIN shipment_pod p ON p.awb = s.awb
LEFT JOIN shipment_timeline_events le ON le.id = (
  SELECT e2.id FROM shipment_timeline_events e2 WHERE e2.awb = s.awb ORDER BY ${timelineOrderSql("DESC", "e2")} LIMIT 1
)
LEFT JOIN order_recovery_requests rr ON rr.id = (
  SELECT x.id FROM order_recovery_requests x WHERE x.awb = s.awb ORDER BY x.requested_at DESC LIMIT 1
)
LEFT JOIN shipment_holds h ON h.awb = s.awb AND h.released_at IS NULL
LEFT JOIN cancellation_requests cr ON cr.id = (
  SELECT y.id FROM cancellation_requests y WHERE y.awb = s.awb ORDER BY y.requested_at DESC LIMIT 1
)`;

export function registerShipmentRoutes(router: Router) {
  router.get("/api/shipments", async (ctx: Ctx) => {
    const actor = requirePermission(ctx, "shipments.view");
    const url = new URL(ctx.request.url);
    const { page, limit, offset } = parsePagination(url);
    const status = url.searchParams.get("status");
    const search = url.searchParams.get("q")?.trim();

    const where: string[] = ["s.deleted_at IS NULL"];
    const params: unknown[] = [];
    if (status === ON_PROCESS_STATUS) {
      // "Sedang On Proses": every shipment still running - all non-final statuses (incl. future ones).
      where.push(`s.status NOT IN (${ON_PROCESS_EXCLUDED_STATUSES.map(() => "?").join(", ")})`);
      params.push(...ON_PROCESS_EXCLUDED_STATUSES);
    } else if (status) { where.push("s.status = ?"); params.push(status); }
    // Client only ever sees its own customer's shipments - forced
    // server-side, regardless of any status/search filters the client sends.
    if (isCustomerScoped(actor)) {
      const scope = customerScopeSql(actor, "s.customer_id");
      where.push(scope.sql);
      params.push(...scope.params);
    }
    // Mitra only ever sees shipments explicitly forwarded/assigned to it -
    // an unassigned (mitra_id IS NULL) shipment never shows up, and this
    // also means a Mitra with no mitraId linked yet sees nothing at all.
    if (actor.role === "Mitra") {
      // Delivered shipments drop out 24 hours after the hand-over was recorded (see mitraScope.ts).
      const scope = mitraScopeSql(actor, "s");
      where.push(scope.sql);
      params.push(...scope.params);
    }
    // Hold orders are not operational yet: Driver/Mitra never receive them (filtered in SQL, before pagination).
    if (actor.role === "Driver" || actor.role === "Mitra") where.push("s.status != 'Hold'");
    // LTL / LCL / Air Express are never shown to Driver accounts (see driverScope.ts).
    if (actor.role === "Driver") where.push(driverVisibleLayananSql("s.layanan"));
    // Cancelled orders are "data batal order" - a separate bucket, not part
    // of the everyday Data Pengiriman view. They're excluded from the
    // default ("Semua") list for every role, including Superadmin/Admin/
    // Client, and only surface when explicitly filtered by
    // status=Dibatalkan. Viewer/Driver/Mitra never see them, even then.
    if (!status) {
      where.push("s.status != 'Dibatalkan'");
    } else if (status === "Dibatalkan" && (actor.role === "Viewer" || actor.role === "Driver" || actor.role === "Mitra")) {
      where.push("1 = 0");
    }
    if (search) {
      const withInternal = canSeeInternalNotes(actor.role);
      where.push(`(s.awb LIKE ? ESCAPE '\\' OR s.reference LIKE ? ESCAPE '\\' OR s.pengirim_nama LIKE ? ESCAPE '\\' OR s.penerima_nama LIKE ? ESCAPE '\\' OR s.vehicle_plate LIKE ? ESCAPE '\\' OR s.driver_name LIKE ? ESCAPE '\\'${withInternal ? " OR s.internal_notes LIKE ? ESCAPE '\\'" : ""})`);
      const like = likeTerm(search);
      params.push(like, like, like, like, like, like);
      if (withInternal) params.push(like);
    }
    // Client ID filter ("__none__" = orders without one), created-date range
    // and stagnant ("macet" = no tracking update for N working days, not yet delivered).
    // `customer` may hold several Client IDs separated by commas (multi select), see customerFilter.ts.
    const customerFilter = customerFilterSql(parseCustomerFilter(url.searchParams.get("customer")), "s.customer_id");
    if (customerFilter) { where.push(customerFilter.sql); params.push(...customerFilter.params); }
    const dateFrom = url.searchParams.get("from");
    const dateTo = url.searchParams.get("to");
    if (dateFrom) { where.push("s.tanggal_dibuat >= ?"); params.push(dateFrom); }
    if (dateTo) { where.push("s.tanggal_dibuat <= ?"); params.push(dateTo); }
    // DO Balik monitoring: "1" = only AWB that need DO Balik, "pending" = DO Balik not yet returned.
    const doBalik = url.searchParams.get("doBalik");
    if (doBalik === "1") where.push("s.requires_do_balik = 1");
    else if (doBalik === "pending") where.push("s.requires_do_balik = 1 AND COALESCE(s.do_balik_status, 'pending') = 'pending'");
    const macet = Number(url.searchParams.get("macet"));
    if (Number.isFinite(macet) && macet > 0) {
      where.push("s.status NOT IN ('Selesai / Terkirim', 'Hold')");
      where.push(lastEventBeforeSql("s.awb"));
      params.push(stagnantCutoff(macet, await loadHolidays(ctx.env.DB)));
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const order = orderBy(
      url,
      { tanggal: "s.tanggal_dibuat", awb: "s.awb", status: "s.status", pengirim: "s.pengirim_nama COLLATE NOCASE", penerima: "s.penerima_nama COLLATE NOCASE" },
      "s.tanggal_dibuat DESC, s.jam_dibuat DESC",
    );

    const total = await ctx.env.DB.prepare(`SELECT COUNT(*) as c FROM shipments s ${whereSql}`)
      .bind(...params)
      .first<{ c: number }>();

    const rows = await ctx.env.DB.prepare(
      `${SHIPMENT_LIST_SELECT}
       ${whereSql}
       ORDER BY ${order}
       LIMIT ? OFFSET ?`,
    )
      .bind(...params, limit, offset)
      .all();

    return ok({
      items: (rows.results ?? []).map((r) => forActor(withHoldPolicy(withCancelPolicy(shipmentSummary(r), r, actor), r, actor), actor.role)),
      meta: pageMeta(page, limit, total?.c ?? 0),
    });
  });

  // Distinct Client IDs (with order counts) for the list's Client filter. Same
  // row visibility as the list itself.
  router.get("/api/shipments/clients", async (ctx: Ctx) => {
    const actor = requirePermission(ctx, "shipments.view");
    const where = ["deleted_at IS NULL", "status != 'Dibatalkan'"];
    const params: unknown[] = [];
    if (isCustomerScoped(actor)) {
      const scope = customerScopeSql(actor, "customer_id");
      where.push(scope.sql);
      params.push(...scope.params);
    }
    if (actor.role === "Mitra") {
      const scope = mitraScopeSql(actor);
      where.push(scope.sql);
      params.push(...scope.params);
    }
    const rows = await ctx.env.DB.prepare(
      `SELECT customer_id, COUNT(*) AS c FROM shipments WHERE ${where.join(" AND ")} GROUP BY customer_id ORDER BY customer_id`,
    )
      .bind(...params)
      .all<{ customer_id: string | null; c: number }>();
    return ok({ items: (rows.results ?? []).map((r) => ({ customerId: r.customer_id, count: r.c })) });
  });

  router.post("/api/shipments", async (ctx: Ctx) => {
    const actor = requirePermission(ctx, "shipments.create");
    const body = await parseJsonBody(ctx.request);

    const pengirimNama = reqString(body, "pengirimNama", { max: 100 });
    const pengirimTelepon = reqString(body, "pengirimTelepon", { max: 30 });
    const pengirimEmail = reqEmail(body, "pengirimEmail");
    const penerimaNama = reqString(body, "penerimaNama", { max: 100 });
    const penerimaTelepon = reqString(body, "penerimaTelepon", { max: 30 });
    const penerimaEmail = reqEmail(body, "penerimaEmail");
    const alamatAsal = reqString(body, "alamatAsal", { max: 300 });
    const kotaAsal = reqString(body, "kotaAsal", { max: 150 });
    const alamatTujuan = reqString(body, "alamatTujuan", { max: 300 });
    const kotaTujuan = reqString(body, "kotaTujuan", { max: 150 });
    const deskripsiBarang = optString(body, "deskripsiBarang") ?? "";
    // Validated against Master Layanan (active entries only); anything
    // unknown/inactive/missing falls back to LTL instead of failing the order.
    const { nama: layanan, fellBack: layananFellBack } = await resolveLayananForOrder(
      ctx.env,
      typeof body.layanan === "string" ? body.layanan : undefined,
    );
    const beratKg = reqNumber(body, "beratKg", { min: 0.01, max: 100000 });
    const jumlahKoli = reqNumber(body, "jumlahKoli", { min: 1, max: 100000 });
    // Armada: internal (Master Armada, or empty = Pesanan Terbuka) or sewa (vendor, free-text plate). Sewa is ops-only.
    const armada = await resolveArmada(ctx.env, body);
    if (actor.role === "Client" && armada.armadaType === "sewa") throw Errors.forbidden("Armada Vendor hanya dapat diatur oleh tim operasional.");
    const truckId = armada.truckId ?? undefined;
    const slaValue = optNumber(body, "slaValue", { min: 1, max: 365 });
    // "Referensi": the customer's own order identifier (optional). Unique per Client ID, case-insensitive.
    // Keterangan Internal is ops-only: a Client account's value is ignored, not rejected.
    const internalNotes = canSeeInternalNotes(actor.role) ? readInternalNotes(body) : null;
    const referenceRaw = optString(body, "reference");
    const reference = referenceRaw ? referenceRaw.trim().replace(/\s+/g, " ") : null;
    if (reference && reference.length > 100) throw Errors.badRequest("Referensi maksimal 100 karakter.");
    // Client can only ever create shipments tagged with one of its OWN Client IDs: one ID = automatic,
    // several = must be picked (validated against the account, never trusted from the body).
    // Every other creator role must supply one explicitly.
    let customerId: string | undefined;
    if (actor.role === "Client") {
      const resolved = resolveClientCustomerId(actor, optString(body, "customerId"));
      if ("error" in resolved) throw Errors.badRequest(resolved.error);
      customerId = resolved.id;
    } else {
      customerId = optString(body, "customerId");
    }
    if (!customerId) {
      throw Errors.badRequest("Client ID wajib diisi.");
    }
    // Mitra can never be set by a Client account - only an internal
    // Superadmin/Admin forwards a shipment to a Mitra, at creation or later
    // via POST /api/shipments/:awb/assign-mitra.
    const mitraId = actor.role === "Client" ? undefined : optString(body, "mitraId");
    // Optional "Hold Pengiriman" at creation: the AWB is issued (e.g. for invoicing) but the order is parked.
    // Needs the hold permission and a reason; the creator is the one who can release it later.
    const holdAtCreate = body.hold === true;
    let holdReason = "";
    if (holdAtCreate) {
      requirePermission(ctx, "shipments.hold");
      holdReason = typeof body.holdReason === "string" ? body.holdReason.trim() : "";
      if (!holdReason) throw Errors.badRequest("Alasan Hold wajib diisi.");
      if (holdReason.length > 500) throw Errors.badRequest("Alasan Hold maksimal 500 karakter.");
    }

    // Insurance: optional at creation. When asuransi = true, koliAsuransi
    // (free-text, e.g. "62001, 62004" or any koli identifier) and
    // nilaiAsuransi (Rupiah > 0) are required. No range validation — the
    // field accepts any text the user enters.
    const asuransi = body.asuransi === true;
    let koliAsuransi: string | null = null;
    let nilaiAsuransi: number | null = null;
    if (asuransi) {
      const rawKoli = optString(body, "koliAsuransi");
      if (!rawKoli || !rawKoli.trim()) throw Errors.badRequest("Nomor koli yang diasuransikan wajib diisi ketika Asuransi = Ya.");
      koliAsuransi = rawKoli.trim();
      if (koliAsuransi.length > 500) throw Errors.badRequest("Nomor koli yang diasuransikan maksimal 500 karakter.");
      nilaiAsuransi = optNumber(body, "nilaiAsuransi", { min: 1, max: 10_000_000_000 }) ?? null;
      if (nilaiAsuransi === null || nilaiAsuransi <= 0) {
        throw Errors.badRequest("Nilai barang yang diasuransikan wajib diisi dan lebih dari 0 ketika Asuransi = Ya.");
      }
    }

    // DO Balik: the original Surat Jalan / DO must come back after delivery. Starts as 'pending'.
    // Only a real boolean is accepted, so free text (e.g. a note pasted into the wrong import column) can never be read as a flag.
    if (body.requiresDoBalik != null && typeof body.requiresDoBalik !== "boolean") {
      throw Errors.badRequest('Field "requiresDoBalik" (DO Balik) harus bernilai true atau false.');
    }
    const requiresDoBalik = body.requiresDoBalik === true;
    const woodenPackingColliRaw = optString(body, "woodenPackingColli");
    const woodenPackingColli = woodenPackingColliRaw ? woodenPackingColliRaw.trim() || null : null;
    if (woodenPackingColli && woodenPackingColli.length > 255) throw Errors.badRequest("Koli Request Packing Kayu maksimal 255 karakter.");

    // LTL only: wooden packing / transit hub are shipment attributes (header badges, default wording), not tracking steps.
    const ltl = isLtlLayanan(layanan);
    const packingKayu = ltl && body.packingKayu === true;
    const hasTransit = ltl && body.hasTransit === true;

    // Same Referensi again (re-import, retry, double click): never a second AWB - answer with the one that exists.
    const dupReference = async () => {
      if (!reference) return;
      const existing = await ctx.env.DB.prepare(`SELECT awb FROM shipments WHERE customer_id = ? AND reference = ? COLLATE NOCASE`)
        .bind(customerId, reference)
        .first<{ awb: string }>();
      if (existing) {
        throw new HttpError(409, "DUPLICATE_REFERENCE", `Referensi ${reference} sudah digunakan oleh AWB ${existing.awb}.`, { existingAwb: existing.awb, reference });
      }
    };
    await dupReference();

    if (truckId) {
      // A Client may only use units dedicated to ITS OWN Client ID (from the session), with an ACTIVE assignment and an active unit.
      if (actor.role === "Client") {
        const own = await ctx.env.DB.prepare(
          `SELECT 1 FROM fleet_client_assignments WHERE truck_id = ? AND customer_id = ? AND status = 'ACTIVE'`,
        ).bind(truckId, customerId).first();
        if (!own || armada.truckStatus === "Inactive") throw Errors.badRequest("Armada yang dipilih tidak tersedia untuk Client Anda.");
      }
    }
    if (mitraId) {
      const mitra = await ctx.env.DB.prepare(`SELECT kode_mitra, aktif FROM mitras WHERE kode_mitra = ? AND deleted_at IS NULL`)
        .bind(mitraId)
        .first<{ kode_mitra: string; aktif: number }>();
      if (!mitra) throw Errors.badRequest("Mitra yang dipilih tidak ditemukan.");
      if (mitra.aktif !== 1) throw Errors.badRequest("Mitra yang dipilih nonaktif.");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const { tanggal: tanggalDibuat, jam: jamDibuat } = wibNow(now);
    // ETA is derived only from the first Di-Pickup log + SLA (see etaFromPickup). A new order has no
    // pickup yet, so it starts with no ETA ("Menunggu Pickup"); the order date is never used.
    const slaUnit = slaValue !== undefined ? "hari_kerja" : null;
    const estimasiTiba: string | null = null;

    // The AWB (Client ID + random characters, 15 in total) is built from the
    // Client ID resolved on the server - never taken from the request body.
    // Shipment + first timeline event are written in one transaction, and a
    // duplicate AWB - which the shipments.awb PRIMARY KEY would reject - is
    // retried with a fresh random value.
    let awb = "";
    let saved = false;
    const resiToken = newResiToken();
    for (let attempt = 0; attempt < 8 && !saved; attempt++) {
      try {
        awb = generateClientAwb(customerId);
      } catch (err) {
        if (err instanceof AwbClientIdError) throw Errors.badRequest(err.message);
        throw err;
      }
      try {
        await ctx.env.DB.batch([
          ctx.env.DB.prepare(
            `INSERT INTO shipments (
              awb, tanggal_dibuat, jam_dibuat, status,
              pengirim_nama, pengirim_telepon, pengirim_email,
              penerima_nama, penerima_telepon, penerima_email,
              alamat_asal, kota_asal, alamat_tujuan, kota_tujuan,
              deskripsi_barang, layanan, berat_kg, jumlah_koli, truck_id,
              sla_value, sla_unit, estimasi_tiba, customer_id, mitra_id,
              email_terkirim, created_at, updated_at, created_by, updated_by, created_by_role, created_by_name, reference,
              asuransi, koli_asuransi, nilai_asuransi,
              armada_type, vehicle_plate, driver_name, driver_id, fleets, internal_notes, packing_kayu, has_transit, requires_do_balik, do_balik_status, wooden_packing_colli,
              resi_token
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            awb, tanggalDibuat, jamDibuat, holdAtCreate ? "Hold" : "Dalam Persiapan",
            pengirimNama, pengirimTelepon, pengirimEmail,
            penerimaNama, penerimaTelepon, penerimaEmail,
            alamatAsal, kotaAsal, alamatTujuan, kotaTujuan,
            deskripsiBarang, layanan, beratKg, jumlahKoli, truckId ?? null,
            slaValue ?? null, slaUnit, estimasiTiba, customerId, mitraId ?? null,
            nowIso, nowIso, actor.id, actor.id, actor.role, actor.nama, reference,
            asuransi ? 1 : 0, koliAsuransi, nilaiAsuransi,
            armada.armadaType, armada.vehiclePlate, armada.driverName, armada.driverId, armada.fleetsJson, internalNotes,
            packingKayu ? 1 : 0, hasTransit ? 1 : 0, requiresDoBalik ? 1 : 0, requiresDoBalik ? "pending" : null, woodenPackingColli,
            resiToken,
          ),
          ctx.env.DB.prepare(
            `INSERT INTO shipment_timeline_events (id, awb, seq, type, lokasi, tanggal, jam, keterangan, truck_id, input_by_user_id, input_by_name, input_at, created_at, ltl_stage)
             VALUES (?, ?, 1, 'Barang Diterima', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(newId(), awb, `Gudang ${kotaAsal}`, tanggalDibuat, jamDibuat, ltl ? renderLtlDescription(getLtlStage("ORDER_RECEIVED")!, kotaAsal, kotaTujuan) : "Paket telah di-pickup.", truckId ?? null, actor.id, actor.nama, nowIso, nowIso, ltl ? "ORDER_RECEIVED" : null),
          ...(holdAtCreate
            ? [
                ctx.env.DB.prepare(
                  `INSERT INTO shipment_holds (id, awb, previous_status, hold_reason, hold_at, hold_by_user_id, hold_by_name, hold_by_role)
                   VALUES (?, ?, 'Dalam Persiapan', ?, ?, ?, ?, ?)`,
                ).bind(newId(), awb, holdReason, nowIso, actor.id, actor.nama, actor.role),
              ]
            : []),
        ]);
        saved = true;
      } catch (err) {
        // Lost a race on the same Referensi (two requests at once): report the AWB that won.
        if (reference && String((err as Error)?.message ?? "").includes("reference")) {
          await dupReference();
        }
        if (!isDuplicateAwbError(err)) throw err;
      }
    }
    if (!saved) {
      throw Errors.internal("Gagal membuat nomor AWB yang unik. Silakan coba lagi.");
    }

    await writeAuditLog(ctx.env, actor, {
      action: "CREATE_AWB",
      actionLabel: "CREATE AWB",
      module: "Shipment",
      awb,
      description:
        `Resi diterbitkan untuk pengiriman ${kotaAsal} -> ${kotaTujuan}.` +
        (armada.armadaType === "sewa" ? ` Armada Vendor: ${armada.vehiclePlate ?? "(Nopol belum diisi)"}${armada.driverName ? ` (driver: ${armada.driverName})` : ""}.` : "") +
        (holdAtCreate ? ` Langsung di-Hold. Alasan: ${holdReason}.` : "") +
        (layananFellBack
          ? typeof body.layanan === "string" && body.layanan.trim()
            ? ` Layanan "${body.layanan.trim()}" tidak tersedia di Master Layanan (tidak ditemukan atau nonaktif), otomatis memakai ${layanan}.`
            : ` Layanan tidak diisi, otomatis memakai ${layanan}.`
          : ""),
    });

    return ok({ awb, reference, layanan, layananFallback: layananFellBack, hold: holdAtCreate, resiToken }, {}, 201);
  });

  // "Salin Link Resi": the permanent public resi link token for one AWB. Created once if the row predates
  // migration 0051's backfill (e.g. inserted by the old Worker between the migration and the deploy); an
  // existing token is never replaced, so links already shared keep working.
  router.post("/api/shipments/:awb/resi-link", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.view");
    if (actor.role === "Driver" || actor.role === "Mitra") throw Errors.forbidden("Anda tidak memiliki akses ke link resi.");
    const row = await ctx.env.DB.prepare(`SELECT awb, customer_id, resi_token FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
      .bind(params.awb)
      .first<{ awb: string; customer_id: string | null; resi_token: string | null }>();
    if (!row) throw Errors.notFound("AWB tidak ditemukan.");
    if (isCustomerScoped(actor) && !ownsCustomer(actor, row.customer_id)) {
      throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
    }
    let token = row.resi_token;
    if (!token) {
      await ctx.env.DB.prepare(`UPDATE shipments SET resi_token = ? WHERE awb = ? AND resi_token IS NULL`).bind(newResiToken(), row.awb).run();
      token = (await ctx.env.DB.prepare(`SELECT resi_token FROM shipments WHERE awb = ?`).bind(row.awb).first<{ resi_token: string }>())!.resi_token;
    }
    return ok({ awb: row.awb, resiToken: token });
  });

  router.get("/api/shipments/:awb", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.view");
    const row = await ctx.env.DB.prepare(
      `SELECT s.*, t.nomor_unit as truck_nomor_unit, t.jenis as truck_jenis, d.nama as truck_driver_nama,
              cd.nama as claim_driver_nama, cd.telepon as claim_driver_telepon,
              ct.id as claim_truck_id, ct.nomor_unit as claim_truck_nomor_unit, ct.jenis as claim_truck_jenis,
              m.nama as mitra_nama,
              rr.status as recovery_status, rr.requested_at as recovery_requested_at, rr.rejection_reason as recovery_rejection_reason,
              ${pickupEvidenceSql("s.awb")} AS has_pickup,
              cr.id as cr_id, cr.status as cr_status, cr.reason as cr_reason, cr.requested_by_name as cr_requested_by_name,
              cr.requested_by_role as cr_requested_by_role, cr.requested_at as cr_requested_at, cr.decided_by_name as cr_decided_by_name,
              cr.decided_by_role as cr_decided_by_role, cr.decided_at as cr_decided_at, cr.decision_reason as cr_decision_reason,
              h.id as h_id, h.previous_status as h_prev, h.hold_reason as h_reason, h.hold_at as h_at, h.hold_by_name as h_by, h.hold_by_role as h_by_role
       FROM shipments s
       LEFT JOIN trucks t ON t.id = s.truck_id
       LEFT JOIN drivers d ON d.id = t.driver_id
       LEFT JOIN drivers cd ON cd.id = s.claim_driver_id
       LEFT JOIN trucks ct ON ct.id = (SELECT id FROM trucks WHERE driver_id = s.claim_driver_id AND deleted_at IS NULL ORDER BY nomor_unit LIMIT 1)
       LEFT JOIN mitras m ON m.kode_mitra = s.mitra_id
       LEFT JOIN order_recovery_requests rr ON rr.id = (
         SELECT x.id FROM order_recovery_requests x WHERE x.awb = s.awb ORDER BY x.requested_at DESC LIMIT 1
       )
       LEFT JOIN shipment_holds h ON h.awb = s.awb AND h.released_at IS NULL
       LEFT JOIN cancellation_requests cr ON cr.id = (
         SELECT y.id FROM cancellation_requests y WHERE y.awb = s.awb ORDER BY y.requested_at DESC LIMIT 1
       )
       WHERE s.awb = ? AND s.deleted_at IS NULL`,
    )
      .bind(params.awb)
      .first<Record<string, unknown>>();
    if (!row) throw Errors.notFound("AWB tidak ditemukan.");
    if ((actor.role === "Viewer" || actor.role === "Driver" || actor.role === "Mitra") && row.status === "Dibatalkan") {
      throw Errors.notFound("AWB tidak ditemukan.");
    }
    if (isCustomerScoped(actor) && !ownsCustomer(actor, row.customer_id as string | null)) {
      throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
    }
    if (actor.role === "Mitra" && row.mitra_id !== actor.mitraId) {
      throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
    }
    if (actor.role === "Mitra" && !(await mitraVisibleShipment(ctx.env.DB, actor, params.awb))) throw Errors.notFound("AWB tidak ditemukan.");
    if ((actor.role === "Driver" || actor.role === "Mitra") && row.status === "Hold") throw Errors.notFound("AWB tidak ditemukan.");
    if (actor.role === "Driver" && isDriverHiddenLayanan(row.layanan as string | null)) throw Errors.notFound("AWB tidak ditemukan.");

    const timeline = await ctx.env.DB.prepare(
      `SELECT e.*, t.nomor_unit as truck_nomor_unit, d.nama as truck_driver_nama,
              pt.nomor_unit as truck_sebelumnya_nomor_unit
       FROM shipment_timeline_events e
       LEFT JOIN trucks t ON t.id = e.truck_id
       LEFT JOIN drivers d ON d.id = t.driver_id
       LEFT JOIN trucks pt ON pt.id = e.truck_sebelumnya_id
       WHERE e.awb = ? ORDER BY ${timelineOrderSql("ASC", "e")}`,
    )
      .bind(params.awb)
      .all();

    const pod = await ctx.env.DB.prepare(`SELECT * FROM shipment_pod WHERE awb = ?`).bind(params.awb).first();

    // Every Hold episode, newest first (never overwritten).
    const holds = await ctx.env.DB.prepare(
      `SELECT id, previous_status as previousStatus, hold_reason as holdReason, hold_at as holdAt, hold_by_name as holdBy, hold_by_role as holdByRole,
              released_at as releasedAt, released_by_name as releasedBy, released_by_role as releasedByRole, release_reason as releaseReason
       FROM shipment_holds WHERE awb = ? ORDER BY hold_at DESC`,
    )
      .bind(params.awb)
      .all();

    const files = await ctx.env.DB.prepare(
      `SELECT id, entity_type, entity_id, slot FROM files WHERE (entity_type IN ('shipment_photo','shipment_surat_jalan','pod_barang','pod_surat_jalan') AND entity_id = ?)
         OR (entity_type = 'timeline_photo' AND entity_id IN (SELECT id FROM shipment_timeline_events WHERE awb = ?))
         ORDER BY created_at DESC`,
    )
      .bind(params.awb, params.awb)
      .all();

    return ok({ shipment: forActor(withHoldPolicy(withCancelPolicy(shipmentSummary(row), row, actor), row, actor), actor.role), timeline: (timeline.results ?? []).map((e) => ({ ...e, internal_notes: null })), pod: pod ?? null, files: files.results ?? [], holds: actor.role === "Mitra" || actor.role === "Driver" ? [] : holds.results ?? [] });
    });

    // Last position reported by the driver ("Perbarui Posisi" button on the
    // driver portal) - so the admin's detail page can show where the unit last
    // reported from, instead of only the driver ever seeing it. Row-level
    // access rules mirror GET /api/shipments/:awb exactly.
    router.get("/api/shipments/:awb/position", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.view");
    const row = await ctx.env.DB.prepare(
    `SELECT status, customer_id, mitra_id, layanan FROM shipments WHERE awb = ? AND deleted_at IS NULL`,
    )
    .bind(params.awb)
    .first<{ status: string; customer_id: string | null; mitra_id: string | null; layanan: string | null }>();
    if (row && actor.role === "Driver" && isDriverHiddenLayanan(row.layanan)) throw Errors.notFound("AWB tidak ditemukan.");
    if (!row) throw Errors.notFound("AWB tidak ditemukan.");
    if ((actor.role === "Viewer" || actor.role === "Driver" || actor.role === "Mitra") && row.status === "Dibatalkan") {
    throw Errors.notFound("AWB tidak ditemukan.");
    }
    if ((actor.role === "Driver" || actor.role === "Mitra") && row.status === "Hold") throw Errors.notFound("AWB tidak ditemukan.");
    if (isCustomerScoped(actor) && !ownsCustomer(actor, row.customer_id)) {
    throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
    }
    if (actor.role === "Mitra" && row.mitra_id !== actor.mitraId) {
    throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
    }
    if (actor.role === "Mitra" && !(await mitraVisibleShipment(ctx.env.DB, actor, params.awb))) throw Errors.notFound("AWB tidak ditemukan.");

    const lastPosition = await ctx.env.DB.prepare(
    `SELECT p.latitude, p.longitude, p.accuracy, p.created_at, u.nama as driver_nama
    FROM driver_position_reports p
    LEFT JOIN users u ON u.id = p.driver_user_id
    WHERE p.awb = ?
    ORDER BY p.created_at DESC LIMIT 1`,
    )
    .bind(params.awb)
    .first();

    return ok({ lastPosition: lastPosition ?? null });
    });

    router.patch("/api/shipments/:awb", async (ctx: Ctx, params) => {
    // Superadmin/Admin edit any open shipment. A Client may edit ALL data of its
    // own customer's shipments, but only while still "Dalam Persiapan" - and never
    // the internal fields (SLA/ETA, truck, mitra), which stay admin-only.
    const actor = requireAuth(ctx);
    const isClient = actor.role === "Client";
    if (!isClient) requirePermission(ctx, "shipments.update_info");
    const body = await parseJsonBody(ctx.request);
    const shipment = await ctx.env.DB.prepare(
      `SELECT status, tanggal_dibuat, sla_value, packing_kayu, wooden_packing_colli, asuransi, estimasi_tiba, layanan, customer_id, jumlah_koli, armada_type, truck_id, vehicle_plate, driver_name, fleets FROM shipments WHERE awb = ? AND deleted_at IS NULL`,
    )
      .bind(params.awb)
      .first<{ status: string; tanggal_dibuat: string; sla_value: number | null; packing_kayu: number | null; wooden_packing_colli: string | null; asuransi: number | null; estimasi_tiba: string | null; layanan: string; customer_id: string | null; jumlah_koli: number; armada_type: string; truck_id: string | null; vehicle_plate: string | null; driver_name: string | null; fleets: string | null }>();
    if (!shipment) throw Errors.notFound("AWB tidak ditemukan.");
    if (isClient) {
      if (!ownsCustomer(actor, shipment.customer_id)) throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
      if (shipment.status !== "Dalam Persiapan" && shipment.status !== "Hold") {
        throw Errors.unprocessable("Data pengiriman hanya bisa diubah selama status masih Dalam Persiapan.");
      }
    } else if (shipment.status === "Selesai / Terkirim" || shipment.status === "Dibatalkan") {
      // Superadmin/Admin may still correct only the order date on a Closed (Selesai) shipment.
      const onlyOrderDate = shipment.status === "Selesai / Terkirim" && Object.keys(body).length > 0 && Object.keys(body).every((k) => k === "tanggalDibuat" || k === "jamDibuat");
      if (!onlyOrderDate) throw Errors.unprocessable("Pengiriman yang sudah Selesai/Terkirim atau Dibatalkan tidak bisa diubah lagi.");
    }

    const pengirimNama = reqString(body, "pengirimNama", { max: 100 });
    const pengirimTelepon = reqString(body, "pengirimTelepon", { max: 30 });
    const pengirimEmail = reqEmail(body, "pengirimEmail");
    const penerimaNama = reqString(body, "penerimaNama", { max: 100 });
    const penerimaTelepon = reqString(body, "penerimaTelepon", { max: 30 });
    const penerimaEmail = reqEmail(body, "penerimaEmail");
    const alamatAsal = reqString(body, "alamatAsal", { max: 300 });
    const kotaAsal = reqString(body, "kotaAsal", { max: 150 });
    const alamatTujuan = reqString(body, "alamatTujuan", { max: 300 });
    const kotaTujuan = reqString(body, "kotaTujuan", { max: 150 });
    // SLA is optional in this payload (older callers won't send it) - only
    // touch sla/eta when the field is actually present in the request.
    const slaProvided = !isClient && Object.prototype.hasOwnProperty.call(body, "slaValue");
    const slaValue = slaProvided ? optNumber(body, "slaValue", { min: 1, max: 365 }) : undefined;

    const sets = [
      "pengirim_nama=?", "pengirim_telepon=?", "pengirim_email=?", "penerima_nama=?", "penerima_telepon=?", "penerima_email=?",
      "alamat_asal=?", "kota_asal=?", "alamat_tujuan=?", "kota_tujuan=?", "updated_at=?", "updated_by=?",
    ];
    const values: unknown[] = [
      pengirimNama, pengirimTelepon, pengirimEmail, penerimaNama, penerimaTelepon, penerimaEmail,
      alamatAsal, kotaAsal, alamatTujuan, kotaTujuan, new Date().toISOString(), actor.id,
    ];
    // Barang details: optional, only touched when sent (older callers omit them).
    const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
    if (has("internalNotes") && canSeeInternalNotes(actor.role)) {
      sets.push("internal_notes=?");
      values.push(readInternalNotes(body));
    }
    if (has("deskripsiBarang")) {
      sets.push("deskripsi_barang=?");
      values.push(optString(body, "deskripsiBarang") ?? "");
    }
    if (has("beratKg")) {
      sets.push("berat_kg=?");
      values.push(reqNumber(body, "beratKg", { min: 0.01, max: 100000 }));
    }
    if (has("jumlahKoli")) {
      sets.push("jumlah_koli=?");
      values.push(reqNumber(body, "jumlahKoli", { min: 1, max: 100000 }));
    }
    // Insurance: only touched when the "asuransi" key is present.
    // Asuransi fields follow the same lock as the rest of this endpoint (admin: until closed; Client: until picked up).
    // (before the cargo has been picked up). Once the order moves past preparation,
    // insurance data is locked.
    let finalAsuransi = !!shipment.asuransi;
    let finalPackingKayu = !!shipment.packing_kayu;
    let finalWoodenColli: string | null = shipment.wooden_packing_colli;
    if (has("asuransi")) {
      // Admin: editable until the shipment is closed (the guard above rejects Selesai/Dibatalkan). Client: only while preparing (guard above).
      const asuransiOn = body.asuransi === true;
      finalAsuransi = asuransiOn;
      if (asuransiOn) {
        const rawKoli = optString(body, "koliAsuransi");
        if (!rawKoli || !rawKoli.trim()) throw Errors.badRequest("Nomor koli yang diasuransikan wajib diisi ketika Asuransi = Ya.");
        const koliText = rawKoli.trim();
        if (koliText.length > 500) throw Errors.badRequest("Nomor koli yang diasuransikan maksimal 500 karakter.");
        const nilaiAsuransi = optNumber(body, "nilaiAsuransi", { min: 1, max: 10_000_000_000 }) ?? null;
        if (nilaiAsuransi === null || nilaiAsuransi <= 0) {
          throw Errors.badRequest("Nilai barang yang diasuransikan wajib diisi dan lebih dari 0 ketika Asuransi = Ya.");
        }
        sets.push("asuransi=?", "koli_asuransi=?", "nilai_asuransi=?");
        values.push(1, koliText, nilaiAsuransi);
      } else {
        sets.push("asuransi=?", "koli_asuransi=?", "nilai_asuransi=?");
        values.push(0, null, null);
      }
    }
    // Armada (admin only; a Client never touches it). Switching internal <-> sewa or picking another
    // Master Armada unit is only possible before departure - afterwards use "Transfer Unit".
    // A sewa shipment may still have its plate / driver note corrected at any open status.
    let armadaNote: string | null = null;
    if (!isClient && (has("armadaType") || has("vehiclePlate") || has("truckId") || has("fleets"))) {
      const a = await resolveArmada(ctx.env, body);
      const preDeparture = shipment.status === "Dalam Persiapan" || shipment.status === "Hold";
      const sameKind = a.armadaType === shipment.armada_type && (a.armadaType === "sewa" || (a.truckId ?? null) === shipment.truck_id);
      if (!sameKind && !preDeparture) {
        throw Errors.unprocessable("Armada hanya bisa diganti selama status Dalam Persiapan. Setelah berangkat, gunakan Transfer Unit.");
      }
      const changed = !sameKind || a.vehiclePlate !== shipment.vehicle_plate || a.driverName !== shipment.driver_name || (a.fleetsJson ?? null) !== (shipment.fleets ?? null);
      if (changed) {
        sets.push("armada_type=?", "truck_id=?", "vehicle_plate=?", "driver_name=?", "driver_id=?", "fleets=?");
        values.push(a.armadaType, a.truckId, a.vehiclePlate, a.driverName, a.driverId, a.fleetsJson);
        // Any pending driver claim is moot once ops sets the armada directly.
        if (a.truckId || a.armadaType === "sewa") sets.push("claim_status=NULL", "claim_driver_id=NULL", "claim_requested_at=NULL");
        armadaNote = a.armadaType === "sewa"
          ? `Armada diubah ke Vendor: ${a.vehiclePlate ?? "(Nopol belum diisi)"}${a.driverName ? ` (driver: ${a.driverName})` : ""}.`
          : a.truckId ? `Armada diubah ke internal: ${a.vehiclePlate}.` : "Armada internal dikosongkan - masuk Pesanan Terbuka.";
      }
    }
    let newEta: string | null = shipment.estimasi_tiba;
    if (slaProvided) {
      sets.push("sla_value=?", "sla_unit=?");
      values.push(slaValue ?? null, slaValue !== undefined ? "hari_kerja" : null);
    }

    // Layanan is optional on edit (older callers don't send it). Omitted, or
    // the same value the order already has, leaves it untouched - so editing
    // other fields never rewrites a layanan that was deactivated later. A
    // CHANGE must be to an active Master Layanan entry: unlike order
    // creation there is no silent LTL fallback here, because overwriting a
    // deliberate existing choice on a typo would be worse than an error.
    let layananChange: { from: string; to: string } | null = null;
    if (typeof body.layanan === "string" && body.layanan.trim().toLowerCase() !== shipment.layanan.toLowerCase()) {
      const valid = await findActiveLayanan(ctx.env, body.layanan);
      if (!valid) {
        throw Errors.badRequest(`Layanan "${body.layanan.trim()}" tidak tersedia atau tidak aktif di Master Layanan.`);
      }
      if (valid !== shipment.layanan) {
        sets.push("layanan=?");
        values.push(valid);
        layananChange = { from: shipment.layanan, to: valid };
      }
    }
    // Koli Request Packing Kayu: free text, optional; empty clears it.
    if (has("woodenPackingColli")) {
      const v = typeof body.woodenPackingColli === "string" ? body.woodenPackingColli.trim() : "";
      if (v.length > 255) throw Errors.badRequest("Koli Request Packing Kayu maksimal 255 karakter.");
      sets.push("wooden_packing_colli=?");
      values.push(v || null);
      finalWoodenColli = v || null;
    }
    // DO Balik flag: only touched when sent. Turning it off clears the tracking; turning it on (re)starts it as pending.
    if (has("requiresDoBalik")) {
      if (body.requiresDoBalik === true) {
        sets.push("requires_do_balik=?", "do_balik_status=COALESCE(do_balik_status, 'pending')");
        values.push(1);
      } else {
        sets.push("requires_do_balik=?", "do_balik_status=NULL", "do_balik_returned_at=NULL");
        values.push(0);
      }
    }
    // LTL handling flags (wooden packing / transit hub): shipment attributes shown as badges.
    // Editable while the shipment is open; forced off for non-LTL layanan.
    if (has("packingKayu") || has("hasTransit") || (layananChange && !isLtlLayanan(layananChange.to))) {
      const ltlNow = isLtlLayanan(layananChange?.to ?? shipment.layanan);
      if (has("packingKayu") || !ltlNow) {
        sets.push("packing_kayu=?");
        values.push(ltlNow && body.packingKayu === true ? 1 : 0);
        finalPackingKayu = ltlNow && body.packingKayu === true;
      }
      if (has("hasTransit") || !ltlNow) {
        sets.push("has_transit=?");
        values.push(ltlNow && body.hasTransit === true ? 1 : 0);
      }
    }
    // Estimasi Tiba is always re-derived from base SLA (sla_value, never overwritten with the effective value)
    // + Packing Kayu / Asuransi extras, anchored on the first Di-Pickup. Runs whenever any input changed.
    const baseSla = slaProvided ? slaValue ?? null : shipment.sla_value;
    const flagsChanged =
      finalAsuransi !== !!shipment.asuransi ||
      finalPackingKayu !== !!shipment.packing_kayu ||
      (finalWoodenColli ?? "").trim() !== (shipment.wooden_packing_colli ?? "").trim();
    if (slaProvided || flagsChanged) {
      if (baseSla != null) {
        const pickupRows = await ctx.env.DB.prepare(
          `SELECT type, tanggal, ltl_stage FROM shipment_timeline_events WHERE awb = ? ORDER BY ${timelineOrderSql("ASC")}`,
        )
          .bind(params.awb)
          .all<{ type: string; tanggal: string; ltl_stage: string | null }>();
        const pickup = firstPickupDate((pickupRows.results ?? []).map((e) => ({ type: e.type, tanggal: e.tanggal, ltlStage: e.ltl_stage })));
        newEta = etaFromPickup(
          pickup,
          effectiveSlaDays(baseSla, { packingKayu: finalPackingKayu, woodenPackingColli: finalWoodenColli, asuransi: finalAsuransi }),
          await loadHolidays(ctx.env.DB),
        );
      } else newEta = null;
      sets.push("estimasi_tiba=?");
      values.push(newEta);
    }
    // Tanggal & Jam Order (WIB): Superadmin/Admin only. Synced to the "Order Dibuat" log; ETA/KPI untouched (anchored on Di-Pickup).
    let orderChange: { from: string; to: string; tgl: string; jm: string } | null = null;
    if (has("tanggalDibuat") || has("jamDibuat")) {
      if (actor.role !== "Superadmin" && actor.role !== "Admin") throw Errors.forbidden("Hanya Superadmin dan Admin yang dapat mengubah Tanggal Order.");
      const cur = await ctx.env.DB.prepare(`SELECT tanggal_dibuat, jam_dibuat FROM shipments WHERE awb = ?`).bind(params.awb).first<{ tanggal_dibuat: string; jam_dibuat: string }>();
      const tgl = has("tanggalDibuat") ? reqString(body, "tanggalDibuat") : cur?.tanggal_dibuat ?? "";
      const jm = has("jamDibuat") ? reqString(body, "jamDibuat") : cur?.jam_dibuat ?? "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) throw Errors.badRequest('Field "tanggalDibuat" harus berformat YYYY-MM-DD.');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(jm)) throw Errors.badRequest('Field "jamDibuat" harus berformat HH:mm.');
      if (tgl !== cur?.tanggal_dibuat || jm !== cur?.jam_dibuat) {
        orderChange = { from: `${cur?.tanggal_dibuat} ${cur?.jam_dibuat}`, to: `${tgl} ${jm}`, tgl, jm };
      }
    }
    values.push(params.awb);

    await ctx.env.DB.prepare(`UPDATE shipments SET ${sets.join(", ")} WHERE awb=?`).bind(...values).run();

    if (orderChange) {
      const oc = orderChange;
      await syncOrderDate(ctx.env, params.awb, oc.tgl, oc.jm);
      await writeAuditLog(ctx.env, actor, {
        action: "EDIT_ORDER_DATE",
        actionLabel: "EDIT ORDER DATE",
        module: "Shipment",
        awb: params.awb,
        description: `Tanggal Order diubah: ${oc.from} -> ${oc.to} WIB. ETA/KPI tidak berubah.`,
      });
    }

    await writeAuditLog(ctx.env, actor, {
      action: "UPDATE_SHIPMENT_INFO",
      actionLabel: "UPDATE SHIPMENT INFO",
      module: "Shipment",
      awb: params.awb,
      description: "Data pengiriman diperbarui.",
    });

    if (armadaNote) {
      await writeAuditLog(ctx.env, actor, { action: "UPDATE_ARMADA", actionLabel: "UPDATE ARMADA", module: "Shipment", awb: params.awb, description: armadaNote });
    }

    if (layananChange) {
      await writeAuditLog(ctx.env, actor, {
        action: "UPDATE_LAYANAN_ORDER",
        actionLabel: "UPDATE LAYANAN ORDER",
        module: "Shipment",
        awb: params.awb,
        description: `Layanan: ${layananChange.from} -> ${layananChange.to}.`,
      });
    }

    if ((slaProvided && slaValue !== shipment.sla_value) || newEta !== shipment.estimasi_tiba) {
      await writeAuditLog(ctx.env, actor, {
        action: "UPDATE_ETA",
        actionLabel: "UPDATE ETA",
        module: "Shipment",
        awb: params.awb,
        description: `Target Pengiriman: ${shipment.sla_value ?? "-"} -> ${baseSla ?? "-"} Hari (dasar). ETA: ${shipment.estimasi_tiba ?? "-"} -> ${newEta ?? "-"}.`,
      });
    }

    return ok({ updated: true });
  });

  // Narrow, self-service address correction for Client - unlike the
  // full PATCH /api/shipments/:awb above (Superadmin/Admin only, any
  // field), this only ever touches alamat/kota asal & tujuan, only while
  // the shipment is still "Dalam Persiapan" (before a truck has actually
  // departed), and only for the Client's own customer_id.
  router.patch("/api/shipments/:awb/alamat", async (ctx: Ctx, params) => {
    const actor = requireAuth(ctx);
    if (actor.role !== "Client" && actor.role !== "Superadmin" && actor.role !== "Admin") {
      throw Errors.forbidden();
    }
    const shipment = await ctx.env.DB.prepare(`SELECT status, customer_id FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
      .bind(params.awb)
      .first<{ status: string; customer_id: string | null }>();
    if (!shipment) throw Errors.notFound("AWB tidak ditemukan.");
    if (actor.role === "Client") {
      if (!ownsCustomer(actor, shipment.customer_id)) throw Errors.forbidden("Anda tidak memiliki akses ke pengiriman ini.");
      if (shipment.status !== "Dalam Persiapan" && shipment.status !== "Hold") {
        throw Errors.unprocessable("Alamat hanya bisa diubah selama status masih Dalam Persiapan.");
      }
    } else if (shipment.status === "Selesai / Terkirim" || shipment.status === "Dibatalkan") {
      throw Errors.unprocessable("Pengiriman ini sudah terkunci dan tidak bisa diubah.");
    }

    const body = await parseJsonBody(ctx.request);
    const alamatAsal = reqString(body, "alamatAsal", { max: 300 });
    const kotaAsal = reqString(body, "kotaAsal", { max: 150 });
    const alamatTujuan = reqString(body, "alamatTujuan", { max: 300 });
    const kotaTujuan = reqString(body, "kotaTujuan", { max: 150 });

    await ctx.env.DB.prepare(
      `UPDATE shipments SET alamat_asal = ?, kota_asal = ?, alamat_tujuan = ?, kota_tujuan = ?, updated_at = ?, updated_by = ? WHERE awb = ?`,
    )
      .bind(alamatAsal, kotaAsal, alamatTujuan, kotaTujuan, new Date().toISOString(), actor.id, params.awb)
      .run();

    await writeAuditLog(ctx.env, actor, {
      action: "UPDATE_SHIPMENT_INFO",
      actionLabel: "UPDATE ALAMAT",
      module: "Shipment",
      awb: params.awb,
      description: `Alamat pengiriman diperbarui oleh ${actor.nama}.`,
    });

    return ok({ updated: true });
  });

  // Records that the resi/tracking email went out. The email itself is sent by
  // the separate gms-email-api worker straight from the browser, so without
  // this call nothing would ever persist email_terkirim ("Status Email").
  router.post("/api/shipments/:awb/email-sent", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.create");
    const row = await ctx.env.DB.prepare(`SELECT customer_id FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
      .bind(params.awb)
      .first<{ customer_id: string | null }>();
    if (!row) throw Errors.notFound("AWB tidak ditemukan.");
    if (actor.role === "Client" && !ownsCustomer(actor, row.customer_id)) throw Errors.notFound("AWB tidak ditemukan.");
    const nowIso = new Date().toISOString();
    await ctx.env.DB.prepare(`UPDATE shipments SET email_terkirim = 1, email_terkirim_at = ? WHERE awb = ?`)
      .bind(nowIso, params.awb)
      .run();
    await writeAuditLog(ctx.env, actor, { action: "SEND_EMAIL", actionLabel: "SEND EMAIL", module: "Shipment", awb: params.awb, description: "Email notifikasi resi terkirim." });
    return ok({ emailTerkirim: true, emailTerkirimAt: nowIso });
  });

  // Admin confirms the original DO / Surat Jalan is back: DO Balik flag turns to "selesai".
  router.post("/api/shipments/:awb/do-balik/return", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.update_info");
    const row = await ctx.env.DB.prepare(`SELECT status, requires_do_balik, do_balik_status, layanan, kota_asal, kota_tujuan FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
      .bind(params.awb)
      .first<{ status: string; requires_do_balik: number; do_balik_status: string | null; layanan: string; kota_asal: string; kota_tujuan: string }>();
    if (!row) throw Errors.notFound("AWB tidak ditemukan.");
    if (!row.requires_do_balik) throw Errors.unprocessable("Pengiriman ini tidak memiliki requirement DO Balik.");
    if (row.do_balik_status === "returned") throw Errors.unprocessable("DO Balik untuk pengiriman ini sudah dikonfirmasi diterima.");
    if (row.status !== "Selesai / Terkirim") throw Errors.unprocessable("DO Balik baru bisa dikonfirmasi setelah pengiriman Selesai / Terkirim.");
    const nowIso = new Date().toISOString();
    await ctx.env.DB.prepare(`UPDATE shipments SET do_balik_status = 'returned', do_balik_returned_at = ?, updated_at = ?, updated_by = ? WHERE awb = ?`)
      .bind(nowIso, nowIso, actor.id, params.awb)
      .run();
    await writeAuditLog(ctx.env, actor, { action: "CONFIRM_DO_BALIK", actionLabel: "CONFIRM DO BALIK", module: "Shipment", awb: params.awb, description: "Dokumen DO Balik dikonfirmasi sudah diterima kembali." });
    // LTL: the confirmation IS the final tracking step, so the timeline gets its "POD Kembali" log (unless it is already there).
    if (isLtlLayanan(row.layanan)) {
      const logged = await ctx.env.DB.prepare(`SELECT type, ltl_stage FROM shipment_timeline_events WHERE awb = ? ORDER BY ${timelineOrderSql("ASC")}`)
        .bind(params.awb)
        .all<{ type: string; ltl_stage: string | null }>();
      const stage = getLtlStage("POD_RETURNED")!;
      if (canLogLtlStage(stage, currentLtlIndex((logged.results ?? []).map((r) => ({ type: r.type, ltlStage: r.ltl_stage })), row.status))) {
        const { tanggal, jam } = wibNow();
        await ctx.env.DB.prepare(
          `INSERT INTO shipment_timeline_events (id, awb, seq, type, lokasi, tanggal, jam, keterangan, input_by_user_id, input_by_name, input_at, created_at, ltl_stage)
           SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM shipment_timeline_events WHERE awb = ?`,
        )
          .bind(newId(), params.awb, stage.type, row.kota_asal, tanggal, jam, renderLtlDescription(stage, row.kota_asal, row.kota_tujuan), actor.id, actor.nama, nowIso, nowIso, stage.code, params.awb)
          .run();
      }
    }
    return ok({ doBalikStatus: "returned", doBalikReturnedAt: nowIso });
  });

  router.post("/api/shipments/:awb/timeline", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "tracking.update");
    const shipment = await ctx.env.DB.prepare(`SELECT * FROM shipments WHERE awb = ? AND deleted_at IS NULL`).bind(params.awb).first<
      Record<string, unknown>
    >();
    if (!shipment) throw Errors.notFound("AWB tidak ditemukan.");
    const isLtl = isLtlLayanan(String(shipment.layanan));
    if (actor.role === "Driver" && isDriverHiddenLayanan(shipment.layanan as string | null)) throw Errors.notFound("AWB tidak ditemukan.");
    const ltlFlags = { packingKayu: !!shipment.packing_kayu, asuransi: !!shipment.asuransi };
    if (shipment.status === "Dibatalkan") {
      throw Errors.unprocessable("Pengiriman ini sudah Selesai/Terkirim atau Dibatalkan, dan terkunci.");
    }
    if (shipment.status === "Hold") {
      throw Errors.unprocessable("Pengiriman ini sedang di-Hold dan belum boleh diproses. Lepas Hold terlebih dahulu.");
    }
    if (actor.role === "Driver") {
      const owns = await ctx.env.DB.prepare(
        `SELECT 1 FROM trucks t JOIN drivers d ON d.id = t.driver_id WHERE t.id = ? AND d.user_id = ?`,
      )
        .bind(shipment.truck_id, actor.id)
        .first();
      if (!owns) throw Errors.forbidden("Pengiriman ini bukan tugas Anda.");
    }
    if (actor.role === "Mitra") {
      if (shipment.mitra_id !== actor.mitraId) throw Errors.forbidden("Pengiriman ini bukan tugas Mitra Anda.");
    }

    const body = await parseJsonBody(ctx.request);
    // LTL: the client picks one of the 9 pipeline statuses (ltlStage); the stored `type` is the coarse status it maps to.
    // Without ltlStage (Kendala / Transfer Unit / Re-route / Penarikan / Hold Delivery) the ordinary type rules apply.
    const ltlStageCode = isLtl ? optString(body, "ltlStage") : undefined;
    const ltlStageDef = ltlStageCode ? LTL_STAGES.find((st) => st.code === ltlStageCode) : undefined;
    if (ltlStageCode) {
      if (!ltlStageDef) throw Errors.badRequest(`Status LTL "${ltlStageCode}" tidak dikenal. Pilihan: ${LTL_STAGE_CODES.join(", ")}.`);
      // The shipment's position is its newest log by date/time (old 25-stage codes fold into the 9 statuses).
      const logged = await ctx.env.DB.prepare(`SELECT type, ltl_stage FROM shipment_timeline_events WHERE awb = ? ORDER BY ${timelineOrderSql("ASC")}`)
        .bind(params.awb)
        .all<{ type: string; ltl_stage: string | null }>();
      const ltlCurrent = currentLtlIndex((logged.results ?? []).map((r) => ({ type: r.type, ltlStage: r.ltl_stage })), String(shipment.status));
      if (!canLogLtlStage(ltlStageDef, ltlCurrent)) {
        throw Errors.unprocessable(
          ltlStageDef.code === "POD_RETURNED"
            ? ltlCurrent >= LTL_FINAL_INDEX
              ? "POD Kembali sudah tercatat untuk pengiriman ini."
              : "POD Kembali baru bisa dicatat setelah pengiriman berstatus Terkirim."
            : `Status ${ltlStageDef.label} tidak bisa dipilih: tahap ini sudah dilewati - pipeline tidak bisa dibuat mundur.`,
        );
      }
    }
    // After the hand-over only the LTL final step (POD Kembali) can still be logged, by an admin.
    const isPodReturn = ltlStageDef?.code === "POD_RETURNED";
    if (shipment.status === "Selesai / Terkirim" && !isPodReturn) {
      throw Errors.unprocessable("Pengiriman ini sudah Selesai/Terkirim atau Dibatalkan, dan terkunci.");
    }
    if (isPodReturn && (actor.role === "Driver" || actor.role === "Mitra")) {
      throw Errors.forbidden("Status POD Kembali hanya dapat dicatat oleh admin.");
    }
    // Penanganan Khusus is warehouse work (admin / mitra), not a driver step.
    if (ltlStageDef?.optional && actor.role === "Driver") {
      throw Errors.forbidden(`Status ${ltlStageDef.label} tidak dapat dicatat oleh Driver.`);
    }
    const type: TimelineEventType = ltlStageDef
      ? ltlStageDef.type
      : reqEnum(body, "type", TIMELINE_EVENT_TYPES.filter((t) => t !== "Barang Diterima") as readonly TimelineEventType[]);
    // Diverting, pulling back or holding a shipment is an operations/admin decision, like a truck transfer.
    if ((type === "Re-route" || type === "Penarikan" || type === "Hold Delivery") && (actor.role === "Driver" || actor.role === "Mitra")) {
      throw Errors.forbidden(`Status ${type} hanya dapat dicatat oleh admin.`);
    }
    // The event's own date/time (may be backdated); the timeline is ordered by it.
    const tanggal = reqString(body, "tanggal");
    const jam = reqString(body, "jam");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(tanggal))) throw Errors.badRequest('Field "tanggal" harus berformat YYYY-MM-DD.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(jam)) throw Errors.badRequest('Field "jam" harus berformat HH:mm.');
    // Optional: ops can submit a tracking update with no note (stored as an empty string).
    // When left empty the API fills in the default description of the chosen status.
    const keterangan =
      optString(body, "keterangan") ??
      (ltlStageDef ? renderLtlDescription(ltlStageDef, String(shipment.kota_asal), String(shipment.kota_tujuan), ltlFlags) : DEFAULT_KETERANGAN[type] ?? "");
    if (keterangan.length > 500) throw Errors.badRequest('Field "keterangan" maksimal 500 karakter.');
    // "Keterangan Internal" is one note per AWB (shipments.internal_notes), not per tracking log: when the form sends it
    // (admin only) it replaces the shipment's note; an empty value clears it. The log itself never stores one.
    const internalNotesSent = canSeeInternalNotes(actor.role) && Object.prototype.hasOwnProperty.call(body, "internalNotes");
    const newInternalNote = internalNotesSent ? readInternalNotes(body) : null;
    const internalNotes: string | null = null;
    const truckId = optString(body, "truckId");
    const titikId = optString(body, "titikId");
    // A driver/mitra reports their own operational progress only -
    // reassigning the truck (including via a Transfer Unit event) is a
    // dispatch/admin decision. truckId is only treated as a change attempt
    // when it actually differs from the shipment's current truck, since the
    // form always submits the current value alongside every ordinary update.
    const truckIdChanged = !!truckId && truckId !== shipment.truck_id;
    if ((actor.role === "Driver" || actor.role === "Mitra") && (type === "Transfer Unit" || truckIdChanged)) {
      throw Errors.forbidden(
        actor.role === "Driver" ? "Driver tidak dapat mengubah unit truck." : "Mitra tidak dapat mengubah unit truck.",
      );
    }
    // The hand-over to the consignee (LTL: Terkirim / DELIVERED): POD + notification + DO Balik reminder.
    // POD Kembali is the paperwork step after it: no POD, no consignee, Kota optional (defaults to the origin).
    const isSelesai = type === "Selesai / Terkirim" && !isPodReturn;
    const lokasi = isSelesai
      ? String(shipment.kota_tujuan)
      : isPodReturn
        ? optString(body, "lokasi") ?? String(shipment.kota_asal)
        : reqString(body, "lokasi", { max: 150 });
    if (lokasi.length > 150) throw Errors.badRequest('Field "lokasi" maksimal 150 karakter.');
    const namaPenerima = isSelesai ? reqString(body, "namaPenerima", { max: 100 }) : undefined;

    // LTL status logs are ordered by the 8-status pipeline (checked above), not by the coarse status rank.
    if (!ltlStageDef) {
      // Hold Delivery pauses the pipeline without moving it: a held shipment continues from the status it was held at.
      let pipelineStatus = String(shipment.status);
      if (pipelineStatus === "Hold Delivery") {
        const logged = await ctx.env.DB.prepare(`SELECT type FROM shipment_timeline_events WHERE awb = ? ORDER BY ${timelineOrderSql("ASC")}`)
          .bind(params.awb)
          .all<{ type: string }>();
        pipelineStatus = statusForPipeline(pipelineStatus, logged.results ?? []);
      }
      if (!isForwardTransition(pipelineStatus, type)) {
        throw Errors.unprocessable(
          `Status "${type}" tidak bisa dipilih dari status saat ini ("${shipment.status}") - pipeline tidak bisa dibuat mundur.`,
        );
      }
    }
    let timelineTruck: { nomor_unit: string; driver_id: string | null } | null = null;
    if (truckId) {
      timelineTruck = await ctx.env.DB.prepare(`SELECT nomor_unit, driver_id FROM trucks WHERE id = ? AND deleted_at IS NULL`).bind(truckId).first();
      if (!timelineTruck) throw Errors.badRequest("Truck yang dipilih tidak ditemukan.");
    }

    const nowIso = new Date().toISOString();
    const seqRow = await ctx.env.DB.prepare(`SELECT COALESCE(MAX(seq), 0) + 1 as next FROM shipment_timeline_events WHERE awb = ?`)
      .bind(params.awb)
      .first<{ next: number }>();
    const seq = seqRow?.next ?? 1;
    const isTransfer = type === "Transfer Unit";
    const previousTruckId = isTransfer ? (shipment.truck_id as string | null) : null;
    const eventId = newId();

    await ctx.env.DB.prepare(
      `INSERT INTO shipment_timeline_events (id, awb, seq, type, lokasi, titik_id, tanggal, jam, keterangan, truck_id, truck_sebelumnya_id, input_by_user_id, input_by_name, input_at, created_at, internal_notes, ltl_stage)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(eventId, params.awb, seq, type, lokasi, titikId ?? null, tanggal, jam, keterangan, truckId ?? shipment.truck_id ?? null, previousTruckId, actor.id, actor.nama, nowIso, nowIso, internalNotes, ltlStageDef?.code ?? null)
      .run();

    // The shipment's status follows the log with the newest date/time (the top "TERBARU" row), not the log entered last:
    // a backdated update slots into the history and leaves the status to whichever log is really the most recent.
    // A hand-over always closes the shipment.
    const latest = await ctx.env.DB.prepare(
      `SELECT type FROM shipment_timeline_events WHERE awb = ? AND type != 'Dibatalkan' ORDER BY ${timelineOrderSql("DESC")} LIMIT 1`,
    )
      .bind(params.awb)
      .first<{ type: TimelineEventType }>();
    const newStatus = type === "Selesai / Terkirim" ? "Selesai / Terkirim" : eventTypeToShipmentStatus(latest?.type ?? type);

    if (internalNotesSent && newInternalNote !== ((shipment.internal_notes as string | null) ?? null)) {
      await ctx.env.DB.prepare(`UPDATE shipments SET internal_notes = ?, updated_at = ?, updated_by = ? WHERE awb = ?`).bind(newInternalNote, nowIso, actor.id, params.awb).run();
      await writeAuditLog(ctx.env, actor, { action: "UPDATE_INTERNAL_NOTE", actionLabel: "UPDATE INTERNAL NOTE", module: "Shipment", awb: params.awb, description: "Keterangan Internal pengiriman diperbarui." });
    }

    // Picking a Master Armada unit (e.g. Transfer Unit from a sewa truck) makes the shipment internal again.
    await ctx.env.DB.prepare(
      `UPDATE shipments SET status = ?, truck_id = COALESCE(?, truck_id),
         armada_type = CASE WHEN ? IS NOT NULL THEN 'internal' ELSE armada_type END,
         vehicle_plate = CASE WHEN ? IS NOT NULL THEN ? ELSE vehicle_plate END,
         driver_id = CASE WHEN ? IS NOT NULL THEN ? ELSE driver_id END,
         driver_name = CASE WHEN ? IS NOT NULL THEN NULL ELSE driver_name END,
         fleets = CASE WHEN ? IS NOT NULL THEN NULL ELSE fleets END,
         updated_at = ?, updated_by = ? WHERE awb = ?`,
    )
      .bind(newStatus, truckId ?? null, truckId ?? null, truckId ?? null, timelineTruck?.nomor_unit ?? null, truckId ?? null, timelineTruck?.driver_id ?? null, truckId ?? null, truckId ?? null, nowIso, actor.id, params.awb)
      .run();

    // --- ETA recalculation on Di-Pickup ---
    // Estimasi Tiba = first Di-Pickup date + SLA days. Recomputed from the earliest
    // pickup log (so a backdated or repeated pickup log is handled). Before any pickup there is no ETA.
    if (type === "Di pickup") {
      const slaValue = effectiveSlaDays(shipment.sla_value as number | null, {
        packingKayu: shipment.packing_kayu as number | null,
        woodenPackingColli: shipment.wooden_packing_colli as string | null,
        asuransi: shipment.asuransi as number | null,
      });
      if (slaValue != null) {
        const rows = await ctx.env.DB.prepare(
          `SELECT type, tanggal, ltl_stage FROM shipment_timeline_events WHERE awb = ? ORDER BY ${timelineOrderSql("ASC")}`,
        )
          .bind(params.awb)
          .all<{ type: string; tanggal: string; ltl_stage: string | null }>();
        const pickup = firstPickupDate((rows.results ?? []).map((e) => ({ type: e.type, tanggal: e.tanggal, ltlStage: e.ltl_stage })));
        const newEta = etaFromPickup(pickup, slaValue, await loadHolidays(ctx.env.DB));
        if (newEta !== shipment.estimasi_tiba) {
          await ctx.env.DB.prepare(`UPDATE shipments SET estimasi_tiba = ?, updated_at = ?, updated_by = ? WHERE awb = ?`)
            .bind(newEta, nowIso, actor.id, params.awb)
            .run();
          await writeAuditLog(ctx.env, actor, {
            action: "UPDATE_ETA",
            actionLabel: "UPDATE ETA",
            module: "Shipment",
            awb: params.awb,
            description: `Log Di-Pickup dicatat. Estimasi Tiba diperbarui: ${shipment.estimasi_tiba ?? "-"} -> ${newEta ?? "Menunggu Pickup"}.`,
          });
        }
      }
    }

    // Cargo is moving: a still-pending cancellation request can no longer be honoured.
    await ctx.env.DB.prepare(
      `UPDATE cancellation_requests SET status = 'EXPIRED', decided_at = ?, decided_by_name = 'System', decided_by_role = 'System', decision_reason = ?
       WHERE awb = ? AND status = 'PENDING'`,
    )
      .bind(nowIso, `Status paket berubah menjadi ${newStatus} sebelum Client memberi keputusan.`, params.awb)
      .run();

    if (isSelesai) {
      await ctx.env.DB.prepare(
        `INSERT INTO shipment_pod (awb, tanggal, jam, lokasi, nama_penerima, catatan, delivered_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(params.awb, tanggal, jam, lokasi, namaPenerima, keterangan, nowIso, nowIso)
        .run();
    }

    // POD Kembali closes DO Balik: the original document is back, so the admin flag follows the tracking step.
    if (isPodReturn && shipment.requires_do_balik && shipment.do_balik_status !== "returned") {
      await ctx.env.DB.prepare(`UPDATE shipments SET do_balik_status = 'returned', do_balik_returned_at = ?, updated_at = ?, updated_by = ? WHERE awb = ?`)
        .bind(nowIso, nowIso, actor.id, params.awb)
        .run();
      await writeAuditLog(ctx.env, actor, { action: "CONFIRM_DO_BALIK", actionLabel: "CONFIRM DO BALIK", module: "Shipment", awb: params.awb, description: "Status POD Kembali dicatat: DO Balik otomatis dikonfirmasi sudah diterima kembali." });
    }

    const actionMap: Record<string, { action: string; label: string; description: string }> = {
      "Transfer Unit": { action: "TRANSFER_TRUCK", label: "TRANSFER TRUCK", description: `Truck dipindahkan di ${lokasi}.` },
      Kendala: { action: "ADD_ISSUE", label: "ADD ISSUE", description: keterangan ? `Kendala dicatat: ${keterangan}` : "Kendala dicatat." },
      "Re-route": { action: "REROUTE_SHIPMENT", label: "REROUTE SHIPMENT", description: `Pengiriman dialihkan (re-route) di ${lokasi}${keterangan ? `: ${keterangan}` : "."}` },
      Penarikan: { action: "PULLBACK_SHIPMENT", label: "PULLBACK SHIPMENT", description: `Penarikan barang ke gudang asal dicatat di ${lokasi}${keterangan ? `: ${keterangan}` : "."}` },
      "Hold Delivery": { action: "HOLD_DELIVERY", label: "HOLD DELIVERY", description: `Pengiriman ditunda (Hold Delivery) di ${lokasi}${keterangan ? `: ${keterangan}` : "."}` },
    };
    if (isSelesai) {
      await writeAuditLog(ctx.env, actor, { action: "UPLOAD_POD", actionLabel: "UPLOAD POD", module: "Shipment", awb: params.awb, description: "Bukti serah terima dicatat." });
      await writeAuditLog(ctx.env, actor, { action: "CLOSE_SHIPMENT", actionLabel: "CLOSE SHIPMENT", module: "Shipment", awb: params.awb, description: `Status berubah: ${shipment.status} -> Selesai / Terkirim. Data dikunci.` });
    } else if (actionMap[type]) {
      const a = actionMap[type];
      await writeAuditLog(ctx.env, actor, { action: a.action, actionLabel: a.label, module: "Shipment", awb: params.awb, description: a.description });
    } else {
      await writeAuditLog(ctx.env, actor, { action: "UPDATE_STATUS", actionLabel: "UPDATE STATUS", module: "Shipment", awb: params.awb, description: `Status berubah: ${shipment.status} -> ${newStatus}${ltlStageDef ? ` [LTL: ${ltlStageDef.label}]` : ""} (${lokasi}).` });
    }

    if (type === "Kendala" || isSelesai) {
      const trigger = type === "Kendala" ? "KENDALA" : "SELESAI";
      const subject = type === "Kendala"
        ? `Update Pengiriman - Terdapat Kendala (AWB ${params.awb})`
        : `Pengiriman Anda Telah Selesai (AWB ${params.awb})`;
      await ctx.env.DB.prepare(
        `INSERT INTO notifications (id, awb, trigger_type, subject, to_email, to_name, recipient_role, created_at) VALUES (?, ?, ?, ?, ?, ?, 'penerima', ?)`,
      )
        .bind(newId(), params.awb, trigger, subject, shipment.penerima_email, shipment.penerima_nama, nowIso)
        .run();
      await writeAuditLog(ctx.env, null, {
        action: "SEND_NOTIFICATION",
        actionLabel: "SEND NOTIFICATION",
        module: "Notification",
        awb: params.awb,
        description: `Notifikasi "${subject}" dibuat untuk customer.`,
      });
    }

    // The caller (admin portal or driver app) shows the DO Balik pop-up when this is true on a hand-over.
    return ok({ updated: true, status: newStatus, eventId, doBalikAlert: isSelesai && !!shipment.requires_do_balik && shipment.do_balik_status !== "returned" }, {}, 201);
  });

  router.patch("/api/shipments/:awb/pod-photo", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "tracking.update");
    await assertPodPhotoAccess(ctx, actor, params.awb);

    const body = await parseJsonBody(ctx.request);
    const fotoFileId = optString(body, "fotoFileId");
    const slot = optString(body, "slot");
    const isSuratJalan = slot === "suratJalan";

    await ctx.env.DB.prepare(`UPDATE shipment_pod SET updated_at = ? WHERE awb = ?`)
      .bind(new Date().toISOString(), params.awb)
      .run();

    if (fotoFileId) {
      // Only re-point a POD file that this actor uploaded (or that already belongs to this AWB) - never another user's file.
      await ctx.env.DB.prepare(
        `UPDATE files SET entity_id = ? WHERE id = ? AND entity_type IN ('pod_barang', 'pod_surat_jalan') AND (uploaded_by = ? OR entity_id = ?)`,
      )
        .bind(params.awb, fotoFileId, actor.id, params.awb)
        .run();
    }

    await writeAuditLog(ctx.env, actor, {
      action: "UPDATE_POD_PHOTO",
      actionLabel: "UPDATE POD PHOTO",
      module: "Shipment",
      awb: params.awb,
      description: isSuratJalan
        ? "Foto surat jalan (bukti serah terima) diganti."
        : "Foto barang diterima (bukti serah terima) diganti.",
    });

    return ok({ updated: true });
  });

  // Foto Bukti Serah Terima (PATCH): the admin screen saves the final state of both groups at once ("Simpan Perubahan").
  // Each array has up to 3 file ids, position = Foto 1..3 (null / missing = empty slot). Files not listed are removed.
  router.patch("/api/shipments/:awb/pod-photos", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "tracking.update");
    await assertPodPhotoAccess(ctx, actor, params.awb);
    const body = (await parseJsonBody(ctx.request)) as Record<string, unknown>;
    const groups: { key: "barang" | "suratJalan"; type: "pod_barang" | "pod_surat_jalan" }[] = [
      { key: "barang", type: "pod_barang" },
      { key: "suratJalan", type: "pod_surat_jalan" },
    ];
    const stmts: D1PreparedStatement[] = [];
    const removeKeys: string[] = [];
    for (const g of groups) {
      const raw = body[g.key];
      if (raw === undefined) continue; // group not sent: leave untouched
      if (!Array.isArray(raw) || raw.length > 3) throw Errors.badRequest(`Field "${g.key}" harus berupa array maksimal 3 foto.`);
      const ids = raw.map((v) => (typeof v === "string" && v.trim() ? v.trim() : null));
      const keep = ids.filter((v): v is string => !!v);
      if (new Set(keep).size !== keep.length) throw Errors.badRequest("Foto yang sama tidak boleh dipakai dua kali.");
      for (const id of keep) {
        const f = await ctx.env.DB.prepare(`SELECT uploaded_by, entity_id FROM files WHERE id = ? AND entity_type = ?`).bind(id, g.type).first<{ uploaded_by: string | null; entity_id: string }>();
        // Only the actor's own fresh upload or a photo that already belongs to this AWB - never another user's file.
        if (!f || (f.uploaded_by !== actor.id && f.entity_id !== params.awb)) throw Errors.badRequest("Foto tidak valid. Upload ulang foto lalu coba lagi.");
      }
      const existing = ((await ctx.env.DB.prepare(`SELECT id, object_key FROM files WHERE entity_type = ? AND entity_id = ?`).bind(g.type, params.awb).all<{ id: string; object_key: string }>()).results ?? []);
      for (const f of existing) if (!keep.includes(f.id)) {
        stmts.push(ctx.env.DB.prepare(`DELETE FROM files WHERE id = ?`).bind(f.id));
        removeKeys.push(f.object_key);
      }
      ids.forEach((id, i) => {
        if (id) stmts.push(ctx.env.DB.prepare(`UPDATE files SET entity_id = ?, slot = ? WHERE id = ? AND entity_type = ?`).bind(params.awb, i + 1, id, g.type));
      });
    }
    stmts.push(ctx.env.DB.prepare(`UPDATE shipment_pod SET updated_at = ? WHERE awb = ?`).bind(new Date().toISOString(), params.awb));
    await ctx.env.DB.batch(stmts);
    if (removeKeys.length) await deleteObjectsQuietly(ctx.env, removeKeys);
    await writeAuditLog(ctx.env, actor, {
      action: "UPDATE_POD_PHOTO",
      actionLabel: "UPDATE POD PHOTO",
      module: "Shipment",
      awb: params.awb,
      description: "Foto bukti serah terima (foto barang / surat jalan) diperbarui.",
    });
    return ok({ updated: true });
  });

  // The unit a claiming driver would run the shipment with: the truck assigned to
  // that driver in Master Armada. One definition for the list, confirm and reject
  // so what the admin sees is exactly what gets assigned.
  const CLAIM_TRUCK_ID = `(SELECT id FROM trucks WHERE driver_id = s.claim_driver_id AND deleted_at IS NULL ORDER BY nomor_unit LIMIT 1)`;

  // Shipments a driver has requested to claim - across all AWBs, so admin
  // doesn't have to open each shipment detail to notice a pending request.
  router.get("/api/shipments/claims/pending", async (ctx: Ctx) => {
    requirePermission(ctx, "shipments.update_info");
    const rows = await ctx.env.DB.prepare(
      `SELECT s.awb, s.kota_asal, s.kota_tujuan, s.alamat_tujuan, s.deskripsi_barang, s.claim_requested_at,
              d.id as driver_id, d.nama as driver_nama, d.telepon as driver_telepon,
              t.id as truck_id, t.nomor_unit as truck_nomor_unit, t.jenis as truck_jenis
       FROM shipments s
       JOIN drivers d ON d.id = s.claim_driver_id
       LEFT JOIN trucks t ON t.id = ${CLAIM_TRUCK_ID}
       WHERE s.claim_status = 'pending' AND s.deleted_at IS NULL
       ORDER BY s.claim_requested_at ASC`,
    ).all();
    return ok({
      items: (rows.results ?? []).map((row: Record<string, unknown>) => ({
        awb: row.awb,
        kotaAsal: row.kota_asal,
        kotaTujuan: row.kota_tujuan,
        alamatTujuan: row.alamat_tujuan,
        deskripsiBarang: row.deskripsi_barang,
        claimRequestedAt: row.claim_requested_at,
        driver: { id: row.driver_id, nama: row.driver_nama, telepon: row.driver_telepon },
        truck: row.truck_id ? { id: row.truck_id, nomorUnit: row.truck_nomor_unit, jenis: row.truck_jenis } : null,
      })),
    });
  });

  const CLAIM_PROCESSED = "Request sudah diproses oleh user lain.";
  const CLAIM_CHANGED = "Data driver/unit pada request ini sudah berubah sejak halaman dibuka. Muat ulang halaman lalu periksa kembali sebelum memutuskan.";

  /** Loads the pending claim exactly as it stands NOW (driver + the unit it would
   * use) and, when the caller says which driver/unit it was looking at, refuses to
   * go on if either has changed - never silently acting on stale data. */
  async function loadPendingClaim(ctx: Ctx, awb: string) {
    const row = await ctx.env.DB.prepare(
      `SELECT s.claim_status, s.claim_driver_id, d.id AS driver_id, d.nama AS driver_nama,
              t.id AS truck_id, t.nomor_unit AS truck_nomor_unit, t.jenis AS truck_jenis
       FROM shipments s
       LEFT JOIN drivers d ON d.id = s.claim_driver_id
       LEFT JOIN trucks t ON t.id = ${CLAIM_TRUCK_ID}
       WHERE s.awb = ? AND s.deleted_at IS NULL`,
    )
      .bind(awb)
      .first<{
        claim_status: string | null;
        claim_driver_id: string | null;
        driver_id: string | null;
        driver_nama: string | null;
        truck_id: string | null;
        truck_nomor_unit: string | null;
        truck_jenis: string | null;
      }>();
    if (!row) throw Errors.notFound("AWB tidak ditemukan.");
    if (row.claim_status !== "pending" || !row.claim_driver_id) throw Errors.conflict(CLAIM_PROCESSED);
    if (!row.driver_id) throw Errors.unprocessable("Driver pada request ini sudah tidak valid.");

    const body = await parseJsonBody(ctx.request).catch(() => ({}) as Record<string, unknown>);
    const expDriver = optString(body, "driverId");
    const expTruck = optString(body, "truckId");
    if ((expDriver !== undefined && expDriver !== row.driver_id) || (expTruck !== undefined && expTruck !== (row.truck_id ?? ""))) {
      throw Errors.conflict(CLAIM_CHANGED);
    }
    return row;
  }

  // Approves a driver's claim request - actually assigns the driver's
  // truck, which is what makes the shipment show up on their dashboard.
  router.post("/api/shipments/:awb/claim/confirm", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.update_info");
    const claim = await loadPendingClaim(ctx, params.awb);
    if (!claim.truck_id) throw Errors.badRequest("Driver ini belum memiliki unit truck di Master Armada.");
    const held = await ctx.env.DB.prepare(`SELECT 1 FROM shipments WHERE awb = ? AND status = 'Hold'`).bind(params.awb).first();
    if (held) throw Errors.unprocessable("Pengiriman ini sedang di-Hold, penugasan driver tidak dapat dikonfirmasi. Lepas Hold terlebih dahulu.");

    const now = new Date().toISOString();
    // Atomic: only the first reviewer's update still finds the claim pending for this driver.
    const res = await ctx.env.DB.prepare(
      `UPDATE shipments SET truck_id = ?, armada_type = 'internal', vehicle_plate = ?, driver_id = ?, driver_name = NULL, fleets = NULL, claim_status = NULL, claim_driver_id = NULL, claim_requested_at = NULL,
              updated_at = ?, updated_by = ?
       WHERE awb = ? AND claim_status = 'pending' AND claim_driver_id = ? AND status != 'Hold' AND armada_type = 'internal'`,
    )
      .bind(claim.truck_id, claim.truck_nomor_unit, claim.driver_id, now, actor.id, params.awb, claim.driver_id)
      .run();
    if ((res.meta?.changes ?? 0) === 0) throw Errors.conflict(CLAIM_PROCESSED);

    await writeAuditLog(ctx.env, actor, {
      action: "CONFIRM_CLAIM",
      actionLabel: "CONFIRM CLAIM",
      module: "Shipment",
      awb: params.awb,
      description: `Klaim driver ${claim.driver_nama} dikonfirmasi - pengiriman ditugaskan ke unit ${claim.truck_nomor_unit}${claim.truck_jenis ? ` (${claim.truck_jenis})` : ""}.`,
    });

    return ok({ confirmed: true, truckId: claim.truck_id });
  });

  // Declines a driver's claim request - shipment goes back to the open
  // pool for other drivers, unchanged otherwise.
  router.post("/api/shipments/:awb/claim/reject", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.update_info");
    const claim = await loadPendingClaim(ctx, params.awb);

    const res = await ctx.env.DB.prepare(
      `UPDATE shipments SET claim_status = NULL, claim_driver_id = NULL, claim_requested_at = NULL
       WHERE awb = ? AND claim_status = 'pending' AND claim_driver_id = ?`,
    )
      .bind(params.awb, claim.driver_id)
      .run();
    if ((res.meta?.changes ?? 0) === 0) throw Errors.conflict(CLAIM_PROCESSED);

    await writeAuditLog(ctx.env, actor, {
      action: "REJECT_CLAIM",
      actionLabel: "REJECT CLAIM",
      module: "Shipment",
      awb: params.awb,
      description: `Klaim driver ${claim.driver_nama}${claim.truck_nomor_unit ? ` (unit ${claim.truck_nomor_unit}${claim.truck_jenis ? `, ${claim.truck_jenis}` : ""})` : ""} ditolak - pengiriman dikembalikan ke daftar terbuka.`,
    });

    return ok({ rejected: true });
  });

  // Unassigns an already-confirmed driver, sending the shipment back to
  // the open pool - only while nothing has actually happened yet (still
  // "Dalam Persiapan"), so an en-route shipment can't be yanked from under
  // a driver mid-trip.
  router.post("/api/shipments/:awb/unassign", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.update_info");
    const shipment = await ctx.env.DB.prepare(`SELECT status, truck_id, armada_type FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
      .bind(params.awb)
      .first<{ status: string; truck_id: string | null; armada_type: string }>();
    if (!shipment) throw Errors.notFound("AWB tidak ditemukan.");
    if (shipment.armada_type === "sewa") throw Errors.badRequest("Pengiriman ini memakai armada Vendor, bukan driver internal. Ubah armada lewat Edit Pengiriman.");
    if (!shipment.truck_id) throw Errors.badRequest("Pengiriman ini belum ditugaskan ke driver manapun.");
    if (shipment.status !== "Dalam Persiapan") {
      throw Errors.unprocessable(
        "Pengiriman yang sudah berjalan (status selain Dalam Persiapan) tidak bisa dibatalkan penugasannya.",
      );
    }

    await ctx.env.DB.prepare(
      `UPDATE shipments SET truck_id = NULL, vehicle_plate = NULL, driver_id = NULL, fleets = NULL, updated_at = ?, updated_by = ? WHERE awb = ?`,
    )
      .bind(new Date().toISOString(), actor.id, params.awb)
      .run();

    await writeAuditLog(ctx.env, actor, {
      action: "UNASSIGN_DRIVER",
      actionLabel: "UNASSIGN DRIVER",
      module: "Shipment",
      awb: params.awb,
      description: "Penugasan driver dibatalkan - pengiriman dikembalikan ke daftar terbuka.",
    });

    return ok({ unassigned: true });
  });

  // Forwards/assigns (or reassigns/unassigns, mitraId: null) a shipment to a
  // Mitra - Superadmin/Admin only (same permission as every other
  // dispatch/assignment action here), never the Mitra itself, which has no
  // "shipments.update_info" permission at all (see rbac.ts).
  router.post("/api/shipments/:awb/assign-mitra", async (ctx: Ctx, params) => {
    const actor = requirePermission(ctx, "shipments.update_info");
    const shipment = await ctx.env.DB.prepare(`SELECT status, mitra_id FROM shipments WHERE awb = ? AND deleted_at IS NULL`)
      .bind(params.awb)
      .first<{ status: string; mitra_id: string | null }>();
    if (!shipment) throw Errors.notFound("AWB tidak ditemukan.");
    if (shipment.status === "Selesai / Terkirim" || shipment.status === "Dibatalkan") {
      throw Errors.unprocessable("Pengiriman yang sudah Selesai/Terkirim atau Dibatalkan tidak bisa diubah lagi.");
    }
    if (shipment.status === "Hold") throw Errors.unprocessable("Pengiriman yang sedang di-Hold tidak dapat diteruskan ke Mitra. Lepas Hold terlebih dahulu.");

    const body = await parseJsonBody(ctx.request);
    const mitraIdProvided = Object.prototype.hasOwnProperty.call(body, "mitraId");
    const mitraId = mitraIdProvided ? optString(body, "mitraId") ?? null : undefined;
    if (mitraId === undefined) throw Errors.badRequest("mitraId wajib dikirim (boleh null untuk membatalkan penugasan).");

    let mitraNama: string | null = null;
    if (mitraId) {
      const mitra = await ctx.env.DB.prepare(`SELECT kode_mitra, nama, aktif FROM mitras WHERE kode_mitra = ? AND deleted_at IS NULL`)
        .bind(mitraId)
        .first<{ kode_mitra: string; nama: string; aktif: number }>();
      if (!mitra) throw Errors.badRequest("Mitra yang dipilih tidak ditemukan.");
      if (mitra.aktif !== 1) throw Errors.badRequest("Mitra yang dipilih nonaktif.");
      mitraNama = mitra.nama;
    }

    await ctx.env.DB.prepare(`UPDATE shipments SET mitra_id = ?, updated_at = ?, updated_by = ? WHERE awb = ?`)
      .bind(mitraId, new Date().toISOString(), actor.id, params.awb)
      .run();

    await writeAuditLog(ctx.env, actor, {
      action: mitraId ? "ASSIGN_MITRA" : "UNASSIGN_MITRA",
      actionLabel: mitraId ? "ASSIGN MITRA" : "UNASSIGN MITRA",
      module: "Shipment",
      awb: params.awb,
      description: mitraId
        ? `Pengiriman diteruskan ke Mitra ${mitraNama} (${mitraId}).`
        : `Penugasan Mitra dibatalkan - pengiriman dikembalikan ke status belum diteruskan.`,
    });

    return ok({ mitraId, mitraNama });
  });
}
