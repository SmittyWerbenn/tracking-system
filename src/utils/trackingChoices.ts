import type { Shipment, TimelineEventType } from "../types";
import { LTL_FINAL_INDEX, LTL_STAGES, currentLtlIndex, isLtlLayanan, nextLtlStages, normalizeLtlStage, renderLtlDescription, type LtlStageDef } from "./ltlPipeline";
import { getAllowedNextEvents, statusForPipeline } from "./status";
import { defaultLokasiFor, presetsFor } from "./trackingPresets";
import { lokasiIsSuggestion, nextTransitPreset } from "./transitPresets";

/** One entry of the "Status" dropdown. Non-LTL: a plain event type. LTL: one of the pipeline statuses (or an exception like Kendala).
 * A status with kinds (Penanganan Khusus T1/T2, Hold Delivery T1/T2) gets one entry per kind, each with its own Keterangan. */
export interface TrackingChoice {
  value: string;
  label: string;
  type: TimelineEventType;
  ltlStage?: string;
  /** Default Keterangan of this entry's kind (overrides the status default). */
  keterangan?: string;
  /** Optional step (Penanganan Khusus): listed, but never pre-selected. */
  optional?: boolean;
}

/** Exceptions an LTL shipment can still log at any point, next to the pipeline stages. */
const LTL_EXCEPTIONS: TimelineEventType[] = ["Kendala", "Transfer Unit", "Re-route", "Penarikan", "Hold Delivery"];

/** Hold Delivery reasons: T1 asked by the client, T2 a holiday traffic restriction. Both are the same status. */
export const HOLD_DELIVERY_REASONS = [
  { code: "T1", label: "Ditunda oleh client", keterangan: "Barang ditunda pengirimannya oleh client" },
  { code: "T2", label: "Pembatasan lalu lintas libur nasional", keterangan: "Barang ditunda pengirimannya, karena pembatasan lalu lintas libur nasional" },
] as const;

/** One dropdown entry per kind for statuses that have kinds; any other type stays a single entry. */
function expandType(t: TimelineEventType): TrackingChoice[] {
  if (t !== "Hold Delivery") return [{ value: t, label: t, type: t }];
  return HOLD_DELIVERY_REASONS.map((r) => ({ value: `${t}:${r.code}`, label: `${t} - ${r.label}`, type: t, keterangan: r.keterangan }));
}

function expandStage(st: LtlStageDef, s: Pick<Shipment, "kotaAsal" | "kotaTujuan">): TrackingChoice[] {
  const base: TrackingChoice = { value: st.code, label: st.label, type: st.type, ltlStage: st.code, optional: st.optional };
  if (!st.variants?.length) return [base];
  const where = st.city === "destination" ? "Gudang Tujuan" : "Gudang Asal";
  return st.variants.map((v) => ({
    ...base,
    value: `${st.code}:${v.code}`,
    label: `${st.label} (${where}) - ${v.label}`,
    keterangan: renderLtlDescription(st, s.kotaAsal, s.kotaTujuan, {}, v.code),
  }));
}

/** The entry a form starts on: the first one that is not an optional step (else simply the first). */
export function defaultChoice<C extends { optional?: boolean }>(choices: readonly C[]): C | undefined {
  return choices.find((c) => !c.optional) ?? choices[0];
}

export function isLtlShipment(s: Pick<Shipment, "layanan">): boolean {
  return isLtlLayanan(s.layanan);
}

/** Index (0-8) of the LTL status this shipment is at: the one of its newest log, i.e. the top row of the timeline. */
export function ltlIndexOf(s: Pick<Shipment, "timeline" | "status">): number {
  return currentLtlIndex(s.timeline, s.status);
}

/** The selectable statuses for a shipment, in pipeline order. `allow` filters out types the caller's role may not log. */
export function getTrackingChoices(s: Shipment, allow: (c: TrackingChoice) => boolean = () => true): TrackingChoice[] {
  if (!isLtlShipment(s)) {
    // A held shipment (Hold Delivery) continues from the status it was held at.
    return getAllowedNextEvents(statusForPipeline(s.status, s.timeline))
      .flatMap(expandType)
      .filter(allow);
  }
  const stages = nextLtlStages(ltlIndexOf(s));
  const out: TrackingChoice[] = stages.flatMap((st) => expandStage(st, s)).filter(allow);
  // Exceptions only while the cargo is still in the pipeline (not after hand-over).
  if (s.status !== "Selesai / Terkirim") {
    for (const c of LTL_EXCEPTIONS.flatMap(expandType)) {
      if (allow(c)) out.push(c);
    }
  }
  return out;
}

function stageCity(stage: LtlStageDef, s: Pick<Shipment, "kotaAsal" | "kotaTujuan" | "timeline">): string {
  if (stage.city === "origin") return s.kotaAsal;
  if (stage.city === "destination") return s.kotaTujuan;
  // In transit: the active transit point (where the last in-transit log was), else the destination.
  const lastTransit = [...s.timeline].reverse().find((e) => normalizeLtlStage(e.ltlStage) === "IN_TRANSIT" && e.lokasi);
  return lastTransit?.lokasi ?? s.kotaTujuan;
}

type DefaultsShipment = Pick<Shipment, "kotaAsal" | "kotaTujuan" | "estimasiTiba" | "timeline" | "packingKayu" | "asuransi">;

/** Auto-filled Lokasi / Keterangan for a choice; both stay editable. "Dalam Perjalanan" moves on to the template after the last logged one. */
export function choiceDefaults(c: TrackingChoice, s: DefaultsShipment, penerima: string): { lokasi: string; keterangan: string; presets: string[] } {
  const d = statusDefaults(c, s, penerima);
  const next = c.type === "Dalam Perjalanan" ? nextTransitPreset(s) : undefined;
  if (!next) return d;
  return { ...d, keterangan: next.keterangan, lokasi: lokasiIsSuggestion(d.lokasi, s) ? next.lokasi : d.lokasi };
}

function statusDefaults(c: TrackingChoice, s: DefaultsShipment, penerima: string): { lokasi: string; keterangan: string; presets: string[] } {
  const stage = LTL_STAGES.find((st) => st.code === c.ltlStage);
  if (stage) {
    const text = c.keterangan ?? renderLtlDescription(stage, s.kotaAsal, s.kotaTujuan, { packingKayu: s.packingKayu, asuransi: s.asuransi });
    return { lokasi: stageCity(stage, s), keterangan: text, presets: [text] };
  }
  const presets = c.keterangan ? [c.keterangan] : presetsFor(c.type, penerima);
  return { lokasi: defaultLokasiFor(c.type, s), keterangan: presets[0] ?? "", presets };
}

/** True when this choice is the hand-over to the consignee (needs penerima name + POD photos). LTL: Terkirim -
 * POD Kembali is the paperwork step after it and needs neither. */
export function isHandoverChoice(c: TrackingChoice | undefined): boolean {
  return !!c && c.type === "Selesai / Terkirim" && c.ltlStage !== "POD_RETURNED";
}

/** Whether the tracking form is closed for this shipment. A delivered LTL shipment stays open for its final step,
 * POD Kembali - an admin step, so pass `canLogPodReturn = false` for roles that may not log it (Mitra). */
export function isTrackingLocked(s: Shipment, canLogPodReturn = true): boolean {
  if (s.status === "Dibatalkan" || s.status === "Hold") return true;
  if (s.status !== "Selesai / Terkirim") return false;
  return !canLogPodReturn || !isLtlShipment(s) || ltlIndexOf(s) >= LTL_FINAL_INDEX;
}
