import { describe, expect, it } from "vitest";
import { choiceDefaults, type TrackingChoice } from "../../src/utils/trackingChoices";
import { TRANSIT_PRESETS } from "../../src/utils/transitPresets";

const inTransit: TrackingChoice = { value: "IN_TRANSIT", label: "Dalam Perjalanan", type: "Dalam Perjalanan", ltlStage: "IN_TRANSIT" };

type Log = { keterangan: string; lokasi?: string; jam?: string; type?: string };
function defaults(logs: Log[], choice = inTransit) {
  const timeline = logs.map((l, i) => ({
    id: String(i), tanggal: "2026-12-25", jam: l.jam ?? `1${i}:00`, lokasi: l.lokasi ?? "Pelabuhan", keterangan: l.keterangan,
    type: l.type ?? "Dalam Perjalanan", ltlStage: l.type ? undefined : "IN_TRANSIT",
  }));
  const s = { kotaAsal: "Cikarang", kotaTujuan: "Plaju, Palembang", estimasiTiba: "2026-12-29", timeline, packingKayu: false, asuransi: false };
  return choiceDefaults(choice, s as unknown as Parameters<typeof choiceDefaults>[1], "Budi");
}

describe("next Keterangan template for Dalam Perjalanan", () => {
  it("starts on the first template when none was logged", () => {
    expect(defaults([]).keterangan).toBe(TRANSIT_PRESETS[0].text);
    expect(defaults([{ keterangan: "Teks bebas" }]).keterangan).toBe(TRANSIT_PRESETS[0].text);
  });

  it("moves to the template after each logged one", () => {
    for (let i = 0; i < TRANSIT_PRESETS.length - 2; i++) {
      expect(defaults([{ keterangan: TRANSIT_PRESETS[i].text }]).keterangan).toBe(TRANSIT_PRESETS[i + 1].text);
    }
    expect(defaults([{ keterangan: TRANSIT_PRESETS[7].text }]).keterangan).toBe("Estimasi tiba di Plaju, Palembang pada 29 Desember 2026");
  });

  it("stays on the ETA template, also when the logged ETA differs", () => {
    expect(defaults([{ keterangan: "Estimasi tiba di Plaju, Palembang pada 27 Desember 2026" }]).keterangan).toBe("Estimasi tiba di Plaju, Palembang pada 29 Desember 2026");
  });

  it("follows event time, and looks past free text and Kendala", () => {
    const berthed = TRANSIT_PRESETS[6].text;
    expect(defaults([{ keterangan: TRANSIT_PRESETS[5].text, jam: "15:00" }, { keterangan: TRANSIT_PRESETS[1].text, jam: "09:00" }]).keterangan).toBe(berthed);
    expect(defaults([{ keterangan: TRANSIT_PRESETS[5].text }, { keterangan: "Teks bebas" }, { keterangan: "Ombak tinggi", type: "Kendala" }]).keterangan).toBe(berthed);
  });

  it("suggests the template's Lokasi but keeps a hand-typed one", () => {
    expect(defaults([{ keterangan: TRANSIT_PRESETS[3].text }]).lokasi).toBe("Laut");
    expect(defaults([{ keterangan: TRANSIT_PRESETS[3].text, lokasi: "Dermaga 3" }]).lokasi).toBe("Dermaga 3");
  });

  it("leaves other statuses alone", () => {
    const kendala: TrackingChoice = { value: "Kendala", label: "Kendala", type: "Kendala" };
    expect(defaults([{ keterangan: TRANSIT_PRESETS[1].text }], kendala).keterangan).toMatch(/^Penerima tidak ditempat/);
  });
});
