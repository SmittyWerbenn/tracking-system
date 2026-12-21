import { describe, expect, it } from "vitest";
import {
  LTL_DELIVERED_INDEX,
  LTL_FINAL_INDEX,
  LTL_STAGES,
  canLogLtlStage,
  currentLtlIndex,
  getLtlStage,
  ltlStageIndex,
  nextLtlStages,
  renderLtlDescription,
} from "./ltl";
import { TIMELINE_EVENT_TYPES, isForwardTransition, statusForPipeline } from "./status";

const stage = (code: string) => getLtlStage(code)!;
const codes = () => LTL_STAGES.map((s) => s.code);

describe("LTL pipeline: Penanganan Khusus", () => {
  it("sits right after each hub arrival", () => {
    const c = codes();
    expect(c.indexOf("SPECIAL_HANDLING_ORIGIN")).toBe(c.indexOf("ARRIVED_ORIGIN_HUB") + 1);
    expect(c.indexOf("SPECIAL_HANDLING_DESTINATION")).toBe(c.indexOf("ARRIVED_DESTINATION_HUB") + 1);
  });

  it("keeps Terkirim / POD Kembali indexes pointing at the right codes", () => {
    expect(LTL_STAGES[LTL_DELIVERED_INDEX].code).toBe("DELIVERED");
    expect(LTL_STAGES[LTL_FINAL_INDEX].code).toBe("POD_RETURNED");
  });

  it("is optional and can be skipped: Berangkat is allowed straight from Tiba di Gudang Asal", () => {
    const atOriginHub = ltlStageIndex("ARRIVED_ORIGIN_HUB");
    const next = nextLtlStages(atOriginHub).map((s) => s.code);
    expect(next).toContain("SPECIAL_HANDLING_ORIGIN");
    expect(next).toContain("DEPARTED");
    expect(stage("SPECIAL_HANDLING_ORIGIN").optional).toBe(true);
  });

  it("can be logged twice in a row (packing kayu, then repacking) but never after leaving the warehouse", () => {
    const sh = stage("SPECIAL_HANDLING_ORIGIN");
    expect(canLogLtlStage(sh, ltlStageIndex("SPECIAL_HANDLING_ORIGIN"))).toBe(true);
    expect(canLogLtlStage(sh, ltlStageIndex("DEPARTED"))).toBe(false);
    expect(canLogLtlStage(stage("SPECIAL_HANDLING_DESTINATION"), ltlStageIndex("DOORING_SCHEDULED"))).toBe(false);
  });

  it("is stored under the coarse type of its warehouse", () => {
    expect(stage("SPECIAL_HANDLING_ORIGIN").type).toBe("Di pickup");
    expect(stage("SPECIAL_HANDLING_DESTINATION").type).toBe("Tiba di Tujuan");
  });

  it("renders the T1 / T2 keterangan per warehouse", () => {
    expect(renderLtlDescription(stage("SPECIAL_HANDLING_ORIGIN"), "Jakarta", "Medan", {}, "T1")).toBe(
      "Barang berada di gudang asal, dalam proses penanganan tambahan (packing kayu)",
    );
    expect(renderLtlDescription(stage("SPECIAL_HANDLING_DESTINATION"), "Jakarta", "Medan", {}, "T2")).toBe(
      "Barang berada di gudang tujuan, dalam proses penanganan tambahan (repacking)",
    );
    expect(renderLtlDescription(stage("SPECIAL_HANDLING_ORIGIN"), "Jakarta", "Medan")).toBe(
      "Barang berada di gudang asal, dalam proses penanganan tambahan",
    );
  });

  it("puts a shipment whose newest log is Penanganan Khusus at that status", () => {
    const events = [
      { type: "Di pickup", ltlStage: "ORDER_RECEIVED" },
      { type: "Di pickup", ltlStage: "ARRIVED_ORIGIN_HUB" },
      { type: "Di pickup", ltlStage: "SPECIAL_HANDLING_ORIGIN" },
    ];
    expect(currentLtlIndex(events, "Dalam Persiapan")).toBe(ltlStageIndex("SPECIAL_HANDLING_ORIGIN"));
  });
});

describe("Hold Delivery", () => {
  it("is a timeline event type", () => {
    expect(TIMELINE_EVENT_TYPES).toContain("Hold Delivery");
  });

  it("can be logged at any point before the hand-over, never after", () => {
    for (const s of ["Dalam Persiapan", "Berangkat", "Dalam Perjalanan", "Tiba di Tujuan", "Kendala"]) {
      expect(isForwardTransition(s, "Hold Delivery")).toBe(true);
    }
    expect(isForwardTransition("Selesai / Terkirim", "Hold Delivery")).toBe(false);
  });

  it("does not move an LTL shipment: the stage before the hold stays current", () => {
    const events = [
      { type: "Di pickup", ltlStage: "ORDER_RECEIVED" },
      { type: "Tiba di Tujuan", ltlStage: "ARRIVED_DESTINATION_HUB" },
      { type: "Hold Delivery", ltlStage: null },
    ];
    expect(currentLtlIndex(events, "Hold Delivery")).toBe(ltlStageIndex("ARRIVED_DESTINATION_HUB"));
  });

  it("resumes from the status it was held at (non-LTL forward rule)", () => {
    const heldEarly = [{ type: "Barang Diterima" }, { type: "Hold Delivery" }];
    expect(statusForPipeline("Hold Delivery", heldEarly)).toBe("Dalam Persiapan");
    expect(isForwardTransition(statusForPipeline("Hold Delivery", heldEarly), "Berangkat")).toBe(true);

    const heldLate = [{ type: "Barang Diterima" }, { type: "Berangkat" }, { type: "Tiba di Tujuan" }, { type: "Kendala" }, { type: "Hold Delivery" }];
    expect(statusForPipeline("Hold Delivery", heldLate)).toBe("Tiba di Tujuan");
    expect(isForwardTransition(statusForPipeline("Hold Delivery", heldLate), "Berangkat")).toBe(false);
    expect(isForwardTransition(statusForPipeline("Hold Delivery", heldLate), "Selesai / Terkirim")).toBe(true);
  });

  it("leaves every other status unchanged", () => {
    expect(statusForPipeline("Berangkat", [{ type: "Hold Delivery" }])).toBe("Berangkat");
  });
});
