// "AWB macet" counts working days only: Sundays and active holidays are skipped, Saturdays count.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { sha256Hex } from "../src/crypto";
import { stagnantCutoff } from "../src/stagnant";
import type { Env } from "../src/types";
import { workingDaysBetween } from "../../src/utils/stagnant";
import { createFakeD1 } from "./fakeD1";

const wib = (s: string) => new Date(`${s}:00+07:00`);
// 2026-12-20 is a Sunday; 24 and 25 Dec (Thu, Fri) are holidays; 27 Dec is a Sunday.
const NATAL = new Set(["2026-12-24", "2026-12-25"]);

describe("stagnantCutoff", () => {
  it.each([
    ["plain weekdays", "2026-12-18T10:00", 3, "2026-12-15T10:00"],
    ["skips Sunday, counts Saturday", "2026-12-21T10:00", 1, "2026-12-19T10:00"],
    ["skips holidays and Sunday", "2026-12-28T10:00", 3, "2026-12-22T10:00"],
    ["stands still during a holiday", "2026-12-25T15:00", 1, "2026-12-23T00:00"],
    ["uses the WIB calendar day just after midnight", "2026-12-21T00:30", 1, "2026-12-19T00:30"],
  ])("%s", (_name, now, days, expected) => {
    expect(stagnantCutoff(days, NATAL, wib(now))).toBe(expected);
  });

  it("agrees with the day count shown in the UI for every hour of two weeks", () => {
    for (const now of ["2026-12-21T09:00", "2026-12-25T15:30", "2026-12-27T00:00", "2026-12-28T10:15"]) {
      for (const days of [1, 2, 3, 7]) {
        const cutoff = stagnantCutoff(days, NATAL, wib(now));
        for (let h = 0; h < 14 * 24; h++) {
          const event = new Date(wib(now).getTime() - h * 3600_000);
          const local = new Date(event.getTime() + 7 * 3600_000).toISOString().slice(0, 16);
          expect(workingDaysBetween(event, wib(now), NATAL) >= days, `${local} -> ${now} (${days})`).toBe(local <= cutoff);
        }
      }
    }
  });
});

describe("API", () => {
  let env: Env;
  let db: ReturnType<typeof createFakeD1>["db"];
  const created = "2026-12-01T00:00:00.000Z";

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: wib("2026-12-28T10:00") });
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fake = createFakeD1(new URL("../migrations", import.meta.url).pathname);
    db = fake.db;
    env = { DB: fake.d1 as unknown as D1Database, ALLOWED_ORIGINS: "https://admin.test", SESSION_TTL_HOURS: "24" } as Env;
    db.prepare(`INSERT INTO users (id, nama, email, password_hash, role, aktif, created_at, updated_at) VALUES ('u', 'Admin', 'a@test.local', 'x', 'Superadmin', 1, ?, ?)`).run(created, created);
    db.prepare(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES ('s', 'u', ?, ?, '2099-01-01T00:00:00.000Z')`).run(await sha256Hex("tok"), created);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function addShipment(awb: string, status: string, lastEvent: string, updatedAt: string) {
    db.prepare(
      `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
         alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, jumlah_koli, berat_kg, created_at, updated_at)
       VALUES (?, '2026-12-10', '08:00', ?, 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'LTL', 1, 1, ?, ?)`,
    ).run(awb, status, created, updatedAt);
    db.prepare(
      `INSERT INTO shipment_timeline_events (id, awb, seq, type, lokasi, tanggal, jam, keterangan, input_at, created_at) VALUES (?, ?, 1, 'Dalam Perjalanan', 'Jakarta', ?, ?, '', ?, ?)`,
    ).run(`e-${awb}`, awb, lastEvent.slice(0, 10), lastEvent.slice(11), created, created);
  }

  async function get(path: string) {
    const res = await worker.fetch(new Request(`https://api.test${path}`, { headers: { Authorization: "Bearer tok" } }), env);
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: any }).data;
  }
  async function macet() {
    const list = await get("/api/shipments?macet=3");
    const stats = await get("/api/dashboard/stats?stagnantDays=3");
    expect(stats.stagnantCount).toBe(list.items.length);
    return list.items.map((x: { awb: string }) => x.awb).sort();
  }

  it("list and dashboard count skip Sundays and active holidays", async () => {
    // Mon 28 Dec 10:00, threshold 3 -> cutoff Tue 22 Dec 10:00 (24, 25 holiday; 27 Sunday).
    addShipment("LAMA", "Dalam Perjalanan", "2026-12-22T10:00", "2026-12-28T02:00:00.000Z"); // edited today, still no tracking update
    addShipment("BARU", "Dalam Perjalanan", "2026-12-22T10:01", created); // 6 calendar days, not yet 3 working days
    addShipment("SELESAI", "Selesai / Terkirim", "2026-12-11T10:00", created);
    addShipment("HOLD", "Hold", "2026-12-11T10:00", created);
    addShipment("BATAL", "Dibatalkan", "2026-12-11T10:00", created);
    expect(await macet()).toEqual(["LAMA"]);
  });

  it("a holiday switched off in Hari Libur counts again", async () => {
    addShipment("BARU", "Dalam Perjalanan", "2026-12-22T10:01", created);
    expect(await macet()).toEqual([]);
    db.prepare(`UPDATE holidays SET is_active = 0 WHERE date = '2026-12-24'`).run();
    expect(await macet()).toEqual(["BARU"]);
  });
});
