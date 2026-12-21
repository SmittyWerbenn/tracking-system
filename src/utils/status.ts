import { normalizeLtlStage, type LtlStageCode } from "./ltlPipeline";
import type { ArmadaStatus, ShipmentStatus, TimelineEventType } from "../types";

export interface StatusStyle {
  bg: string;
  text: string;
  dot: string;
  ring: string;
}

const STYLES: Record<string, StatusStyle> = {
  "Dalam Persiapan": {
    bg: "bg-slate-100",
    text: "text-slate-700",
    dot: "bg-slate-400",
    ring: "ring-slate-200",
  },
  "Berangkat": {
    bg: "bg-sky-100",
    text: "text-sky-700",
    dot: "bg-sky-500",
    ring: "ring-sky-200",
  },
  "Transit": {
    bg: "bg-amber-100",
    text: "text-amber-700",
    dot: "bg-amber-500",
    ring: "ring-amber-200",
  },
  "Dalam Perjalanan": {
    bg: "bg-blue-100",
    text: "text-blue-700",
    dot: "bg-blue-500",
    ring: "ring-blue-200",
  },
  "Kendala": {
    bg: "bg-rose-100",
    text: "text-rose-700",
    dot: "bg-rose-600",
    ring: "ring-rose-200",
  },
  "Re-route": {
    bg: "bg-rose-100",
    text: "text-rose-700",
    dot: "bg-rose-600",
    ring: "ring-rose-200",
  },
  "Penarikan": {
    bg: "bg-red-100",
    text: "text-red-800",
    dot: "bg-red-600",
    ring: "ring-red-200",
  },
  "Transfer Unit": {
    bg: "bg-violet-100",
    text: "text-violet-700",
    dot: "bg-violet-500",
    ring: "ring-violet-200",
  },
  "Tiba di Tujuan": {
    bg: "bg-teal-100",
    text: "text-teal-700",
    dot: "bg-teal-500",
    ring: "ring-teal-200",
  },
  "Selesai / Terkirim": {
    bg: "bg-emerald-100",
    text: "text-emerald-700",
    dot: "bg-emerald-500",
    ring: "ring-emerald-200",
  },
  "Di pickup": {
    bg: "bg-indigo-100",
    text: "text-indigo-700",
    dot: "bg-indigo-500",
    ring: "ring-indigo-200",
  },
  "Barang Diterima": {
    bg: "bg-slate-100",
    text: "text-slate-700",
    dot: "bg-slate-400",
    ring: "ring-slate-200",
  },
  "Hold": {
    bg: "bg-orange-500",
    text: "text-white",
    dot: "bg-white",
    ring: "ring-orange-600",
  },
  // Hold Delivery: a pause mid-delivery (client request / holiday traffic restriction), distinct from the orange order Hold.
  "Hold Delivery": {
    bg: "bg-yellow-100",
    text: "text-yellow-800",
    dot: "bg-yellow-500",
    ring: "ring-yellow-300",
  },
  "Dibatalkan": {
    bg: "bg-red-100",
    text: "text-red-800",
    dot: "bg-red-600",
    ring: "ring-red-200",
  },
};

export function getStatusStyle(status: ShipmentStatus | TimelineEventType): StatusStyle {
  return STYLES[status] ?? STYLES["Dalam Persiapan"];
}

/** One distinct colour per LTL status, so the STATUS column reads at a glance (the stored coarse status only has ~5 colours). */
const LTL_STYLES: Record<LtlStageCode, StatusStyle> = {
  ORDER_RECEIVED: { bg: "bg-slate-100", text: "text-slate-700", dot: "bg-slate-500", ring: "ring-slate-200" },
  PICKED_UP: { bg: "bg-violet-100", text: "text-violet-700", dot: "bg-violet-600", ring: "ring-violet-200" },
  ARRIVED_ORIGIN_HUB: { bg: "bg-indigo-100", text: "text-indigo-700", dot: "bg-indigo-600", ring: "ring-indigo-200" },
  SPECIAL_HANDLING_ORIGIN: { bg: "bg-fuchsia-100", text: "text-fuchsia-800", dot: "bg-fuchsia-600", ring: "ring-fuchsia-200" },
  DEPARTED: { bg: "bg-sky-100", text: "text-sky-700", dot: "bg-sky-600", ring: "ring-sky-200" },
  IN_TRANSIT: { bg: "bg-blue-100", text: "text-blue-700", dot: "bg-blue-600", ring: "ring-blue-200" },
  ARRIVED_DESTINATION_HUB: { bg: "bg-cyan-100", text: "text-cyan-800", dot: "bg-cyan-600", ring: "ring-cyan-200" },
  SPECIAL_HANDLING_DESTINATION: { bg: "bg-fuchsia-100", text: "text-fuchsia-800", dot: "bg-fuchsia-600", ring: "ring-fuchsia-200" },
  DOORING_SCHEDULED: { bg: "bg-amber-100", text: "text-amber-800", dot: "bg-amber-500", ring: "ring-amber-200" },
  OUT_FOR_DELIVERY: { bg: "bg-orange-100", text: "text-orange-800", dot: "bg-orange-600", ring: "ring-orange-200" },
  DELIVERED: { bg: "bg-emerald-100", text: "text-emerald-800", dot: "bg-emerald-600", ring: "ring-emerald-200" },
  // Final / Closed: solid teal so it stands apart from Terkirim.
  POD_RETURNED: { bg: "bg-teal-600", text: "text-white", dot: "bg-white", ring: "ring-teal-700" },
};

/** Statuses that override the stage colour: problems, holds and cancellations must stay visible whatever the newest log says. */
const STATUS_OVERRIDES = new Set<string>(["Kendala", "Re-route", "Penarikan", "Hold", "Hold Delivery", "Dibatalkan"]);

/**
 * Badge colours for a shipment: the newest log's LTL status when known (e.g. Proses Dooring = amber, Sedang Diantar = orange),
 * unless the shipment is in a problem/hold/cancelled state, which keeps its own colour.
 */
export function getShipmentBadgeStyle(
  status: ShipmentStatus | TimelineEventType,
  latestLtlStage?: string | null,
): StatusStyle {
  const stage = normalizeLtlStage(latestLtlStage);
  if (stage && !STATUS_OVERRIDES.has(status)) return LTL_STYLES[stage];
  return getStatusStyle(status);
}

export const SHIPMENT_STATUS_OPTIONS: ShipmentStatus[] = [
  "Dalam Persiapan",
  "Berangkat",
  "Transit",
  "Dalam Perjalanan",
  "Kendala",
  "Tiba di Tujuan",
  "Selesai / Terkirim",
  "Re-route",
  "Penarikan",
  "Hold",
  "Hold Delivery",
  "Dibatalkan",
];

export const TIMELINE_EVENT_OPTIONS: TimelineEventType[] = [
  "Barang Diterima",
  "Di pickup",
  "Berangkat",
  "Transit",
  "Dalam Perjalanan",
  "Kendala",
  "Transfer Unit",
  "Tiba di Tujuan",
  "Selesai / Terkirim",
  "Re-route",
  "Penarikan",
  "Hold Delivery",
];

/** Maps a timeline event type to the resulting shipment-level status. */
export function eventTypeToShipmentStatus(type: TimelineEventType): ShipmentStatus {
  if (type === "Barang Diterima" || type === "Di pickup") return "Dalam Persiapan";
  if (type === "Transfer Unit") return "Dalam Perjalanan";
  return type as ShipmentStatus;
}

/**
 * Position of each status in the shipment pipeline. Statuses that can occur
 * at any point during the active transit phase (Transit, Dalam Perjalanan,
 * Kendala, Transfer Unit) share a rank so admins can log any of them while
 * the shipment is en route, but the rank only ever moves forward overall -
 * an update can never send the pipeline backward.
 */
const PIPELINE_RANK: Record<string, number> = {
  "Dalam Persiapan": 0,
  "Barang Diterima": 0,
  "Di pickup": 0,
  "Berangkat": 1,
  "Transit": 2,
  "Dalam Perjalanan": 2,
  "Kendala": 2,
  "Transfer Unit": 2,
  "Re-route": 2,
  "Penarikan": 2,
  "Tiba di Tujuan": 3,
  "Selesai / Terkirim": 4,
};

export function getPipelineRank(status: ShipmentStatus | TimelineEventType): number {
  return PIPELINE_RANK[status] ?? 0;
}

/** Hold Delivery pauses a shipment without moving it: the pipeline continues from where it was held. For the
 * forward-only rule a held shipment therefore counts as the status of its newest log before the hold
 * (`events` oldest first). Any other status is returned unchanged. */
export function statusForPipeline<S extends string>(status: S, events: ReadonlyArray<{ type: string }>): S | ShipmentStatus {
  if (status !== "Hold Delivery") return status;
  for (let i = events.length - 1; i >= 0; i--) {
    const t = events[i].type;
    if (t !== "Hold Delivery" && t !== "Kendala" && t !== "Dibatalkan") return eventTypeToShipmentStatus(t as TimelineEventType);
  }
  return "Dalam Persiapan";
}

/**
 * Timeline event types an admin may add next, given the shipment's current
 * status. Excludes anything that would move the pipeline backward, and
 * excludes "Barang Diterima" since that's only ever created automatically
 * when the shipment is first made.
 */
export function getAllowedNextEvents(currentStatus: ShipmentStatus): TimelineEventType[] {
  const currentRank = getPipelineRank(currentStatus);
  return TIMELINE_EVENT_OPTIONS.filter(
    (opt) =>
      opt !== "Barang Diterima" &&
      // Kendala and Hold Delivery stay selectable until the shipment is delivered (Terkirim).
      (getPipelineRank(opt) >= currentRank || ((opt === "Kendala" || opt === "Hold Delivery") && currentStatus !== "Selesai / Terkirim")),
  );
}

const ARMADA_STYLES: Record<ArmadaStatus, StatusStyle> = {
  Available: {
    bg: "bg-emerald-100",
    text: "text-emerald-700",
    dot: "bg-emerald-500",
    ring: "ring-emerald-200",
  },
  "On Trip": {
    bg: "bg-sky-100",
    text: "text-sky-700",
    dot: "bg-sky-500",
    ring: "ring-sky-200",
  },
  Maintenance: {
    bg: "bg-amber-100",
    text: "text-amber-700",
    dot: "bg-amber-500",
    ring: "ring-amber-200",
  },
  Inactive: {
    bg: "bg-slate-100",
    text: "text-slate-500",
    dot: "bg-slate-400",
    ring: "ring-slate-200",
  },
};

export function getArmadaStatusStyle(status: ArmadaStatus): StatusStyle {
  return ARMADA_STYLES[status];
}

export const ARMADA_STATUS_OPTIONS: ArmadaStatus[] = ["Available", "On Trip", "Maintenance", "Inactive"];
