// Laporan Otomatis covering several Client IDs: the email must carry exactly the chosen clients' data.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { DEFAULT_DATA, fetchClientShipments, isDue, periodeText, runClientReports } from "../src/clientReport";
import { sha256Hex } from "../src/crypto";
import { wibNow } from "../src/wib";
import type { Env } from "../src/types";
import { createFakeD1 } from "./fakeD1";

const now = "2026-12-20T10:00:00.000Z";
const URL_TATA = "/api/admin/client-reports/TATA";
/** Header of the client-facing "Data Pengiriman" download. */
const DOWNLOAD_HEADER =
  "Referensi,AWB,Client ID,Tanggal Order,Tanggal Di Pickup,Pengirim,Asal,Penerima,Tujuan,Service,Min (Kg),Berat Final (Kg),Total Koli,Koli Packing Kayu,Asuransi,Koli Diasuransi,Nilai Asuransi (Rp),DO Balik,Estimasi Tiba,Diterima Oleh,Tanggal & Waktu Diterima,Keterangan,Keterangan Tracking Terbaru,Status,KPI Percentage,Status Kendala,Truck,Driver,Last Update";
const form = { aktif: true, subject: "Laporan {client_id}", body: "{nama_client}: {jumlah_pengiriman}", to: ["a@tata.id"], cc: [] };
let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];
let sent: { subject: string; html: string; csvContent: string; csvFilename: string; to: string; toList: string[]; cc: string[]; bcc?: string[] }[];

async function call(method: string, path: string, body?: unknown, token = "tok-admin") {
  const res = await worker.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
  const json = (await res.json()) as { data?: any; error?: { message?: string } };
  return { status: res.status, data: json.data, error: json.error };
}
/** Today at `hour` WIB, as the cron's Date. */
const wib = (hour: number, date = wibNow().tanggal) => new Date(Date.parse(`${date}T00:00:00Z`) + (hour - 7) * 3_600_000);
const csvLines = (csv: string) => csv.replace("\uFEFF", "").split("\r\n");

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(() => vi.restoreAllMocks());

beforeEach(async () => {
  const fake = createFakeD1(new URL("../migrations", import.meta.url).pathname);
  db = fake.db;
  sent = [];
  env = {
    DB: fake.d1 as unknown as D1Database,
    ALLOWED_ORIGINS: "https://admin.test",
    MINIO_ENDPOINT: "https://minio.test",
    MINIO_BUCKET: "b",
    MINIO_ACCESS_KEY: "k",
    MINIO_SECRET_KEY: "s",
    SESSION_TTL_HOURS: "24",
    EMAIL_API_URL: "https://email.test",
    REPORT_API_TOKEN: "t",
    DAILY_REPORT_ENABLED: "false",
    CHAT_ENABLED: "false",
    EMAIL_API: {
      fetch: async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(init.body as string));
        return new Response(JSON.stringify({ ok: true }));
      },
    } as unknown as Env["EMAIL_API"],
  };
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  for (const [id, nama] of [["TATA", "PT Tata"], ["TATALK", "PT Tata (Luar Kota)"], ["TEST", "PT Test"]]) {
    run(`INSERT INTO clients (customer_id, nama, aktif, created_at) VALUES (?, ?, 1, ?)`, id, nama, now);
    run(
      `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
         alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at, customer_id)
       VALUES (?, ?, '00:00', 'Dalam Persiapan', 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'LTL', 1, 1, ?, ?, ?)`,
      `${id}0001`, wibNow().tanggal, now, now, id,
    );
  }
  for (const [id, role, token] of [["u-admin", "Superadmin", "tok-admin"], ["u-client", "Client", "tok-client"]]) {
    run(`INSERT INTO users (id, nama, email, password_hash, role, aktif, created_at, updated_at, customer_id) VALUES (?, ?, ?, 'x', ?, 1, ?, ?, ?)`,
      id, id, `${id}@test.local`, role, now, now, role === "Client" ? "TATA" : null);
    run(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, '2099-01-01T00:00:00.000Z')`, `s-${id}`, id, await sha256Hex(token), now);
  }
});

describe("Laporan Otomatis multi Client ID", () => {
  it("a report without extra Client IDs is unchanged", async () => {
    expect((await call("PATCH", URL_TATA, form)).status).toBe(200);
    await runClientReports(env, wib(17));
    expect(sent).toHaveLength(1);
    const lines = csvLines(sent[0].csvContent);
    expect(lines[0]).toBe(DOWNLOAD_HEADER);
    expect(lines).toHaveLength(2);
    expect(sent[0].subject).toBe("Laporan TATA");
    expect(sent[0].csvFilename).toBe(`PT Tata_data-pengiriman-${wibNow().tanggal}.csv`);
    expect(sent[0].html).not.toContain("Jumlah per Client ID");
  });

  it("sends one email with one CSV holding only the chosen Client IDs", async () => {
    expect((await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TATALK"] })).status).toBe(200);
    await runClientReports(env, wib(17));
    await runClientReports(env, wib(17)); // a re-fired cron must not send again
    expect(sent).toHaveLength(1);
    const lines = csvLines(sent[0].csvContent);
    expect(lines[0]).toBe(DOWNLOAD_HEADER);
    expect(lines.slice(1).map((l) => l.split(",").slice(1, 3).join())).toEqual(["TATALK0001,TATALK", "TATA0001,TATA"]);
    expect(sent[0].csvContent).not.toContain("TEST0001");
    expect(sent[0].subject).toBe("Laporan TATA, TATALK");
    expect(sent[0].html).toContain("PT Tata, PT Tata (Luar Kota): 2");
    expect(sent[0].html).toContain("Jumlah per Client ID");
  });

  it("a client deleted after saving is dropped from the report and from the form", async () => {
    await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TATALK"] });
    db.prepare(`UPDATE clients SET deleted_at = ? WHERE customer_id = 'TATALK'`).run(now);
    await runClientReports(env, wib(17));
    expect(sent[0].csvContent).not.toContain("TATALK0001");
    expect((await call("GET", URL_TATA)).data.settings.extraClientIds).toEqual([]);
  });

  it("rejects unknown Client IDs, ignores its own ID and duplicates, keeps the list when the field is absent", async () => {
    const bad = await call("PATCH", URL_TATA, { ...form, extraClientIds: ["SALAH"] });
    expect(bad.status).toBe(400);
    expect(bad.error?.message).toContain("SALAH");
    expect((await call("PATCH", URL_TATA, { ...form, extraClientIds: "TATALK" })).status).toBe(400);
    const okRes = await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TATA", "TATALK", "TATALK"] });
    expect(okRes.data.settings.extraClientIds).toEqual(["TATALK"]);
    expect((await call("PATCH", URL_TATA, form)).data.settings.extraClientIds).toEqual(["TATALK"]);
    expect((await call("PATCH", URL_TATA, { ...form, extraClientIds: [] })).data.settings.extraClientIds).toEqual([]);
  });

  it("preview uses the unsaved selection, the list exposes it after saving, and clients have no access", async () => {
    const p = await call("POST", `${URL_TATA}/preview`, { ...form, extraClientIds: ["TATALK"] });
    expect(p.data.total).toBe(2);
    await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TATALK"] });
    const list = await call("GET", "/api/admin/client-reports");
    expect(list.data.items.find((c: { clientId: string }) => c.clientId === "TATA").extraClientIds).toEqual(["TATALK"]);
    expect((await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TEST"] }, "tok-client")).status).toBe(403);
  });

  it("covers the chosen period and status up to the slot time, newest first", async () => {
    db.prepare(`DELETE FROM shipments WHERE customer_id = 'TATA'`).run();
    const add = (awb: string, tanggal: string, jam: string, status = "Berangkat") =>
      db.prepare(
        `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
           alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at, customer_id)
         VALUES (?, ?, ?, ?, 'A', '1', 'a@x.id', 'B', '2', 'b@x.id', 'A', 'Jakarta', 'B', 'Bandung', 'LTL', 1, 1, ?, ?, 'TATA')`,
      ).run(awb, tanggal, jam, status, now, now);
    add("PREV", "2026-11-30", "10:00");
    add("LATE", "2026-12-17", "21:24"); // after 17:00 on an earlier day: must not be lost
    add("FIRST", "2026-12-01", "00:00", "Selesai / Terkirim");
    add("TODAY", "2026-12-22", "11:00");
    add("AFTER", "2026-12-22", "11:01");
    add("NEXT", "2026-12-23", "08:00");
    const awbs = async (date: string, cutoff: string, opts: Partial<typeof DEFAULT_DATA> = {}) =>
      (await fetchClientShipments(env.DB, ["TATA"], { ...DEFAULT_DATA, ...opts }, date, cutoff)).map((r) => r.awb);
    expect(await awbs("2026-12-22", "11:00")).toEqual(["TODAY", "LATE", "FIRST"]);
    expect(await awbs("2026-12-22", "17:00")).toEqual(["AFTER", "TODAY", "LATE", "FIRST"]);
    expect(await awbs("2026-12-22", "11:00", { statusFilter: "proses" })).toEqual(["TODAY", "LATE"]);
    expect(await awbs("2026-12-22", "11:00", { periode: "semua" })).toEqual(["TODAY", "LATE", "FIRST", "PREV"]);
    expect(await awbs("2026-12-22", "11:00", { periode: "dari", tanggalMulai: "2026-12-17" })).toEqual(["TODAY", "LATE"]);
    expect(await awbs("2026-12-01", "11:00")).toEqual(["FIRST"]);
  });

  it("labels the period", () => {
    expect(periodeText(DEFAULT_DATA, "2026-12-22")).toBe("1 - 22 Desember 2026");
    expect(periodeText(DEFAULT_DATA, "2026-12-01")).toBe("1 Desember 2026");
    expect(periodeText({ ...DEFAULT_DATA, periode: "semua" }, "2026-12-22")).toBe("awal - 22 Desember 2026");
    expect(periodeText({ ...DEFAULT_DATA, periode: "dari", tanggalMulai: "2026-11-05" }, "2026-12-22")).toBe("5 November 2026 - 22 Desember 2026");
  });

  it("knows when a report is due", () => {
    const harian = { frekuensi: "harian" as const, hariKirim: 1, jam1: 8, jam2: null };
    expect([isDue(harian, "2026-12-23", 8), isDue(harian, "2026-12-23", 17)]).toEqual([true, false]);
    const rabu = { frekuensi: "mingguan" as const, hariKirim: 3, jam1: 8, jam2: 20 };
    expect([isDue(rabu, "2026-12-23", 8), isDue(rabu, "2026-12-23", 20), isDue(rabu, "2026-12-24", 8)]).toEqual([true, true, false]);
    expect(isDue({ ...rabu, hariKirim: 7 }, "2026-12-27", 8)).toBe(true);
  });

  it("sends only at the chosen hours, through the hourly cron", async () => {
    await call("PATCH", URL_TATA, { ...form, jam1: 8, jam2: 20 });
    for (const h of [7, 8, 9, 11, 17, 20]) await runClientReports(env, wib(h));
    expect(db.prepare(`SELECT slot FROM client_report_runs ORDER BY slot`).all().map((r) => r.slot)).toEqual(["08", "20"]);
    sent = [];
    db.exec(`DELETE FROM client_report_runs`);
    const cron = (c: string, h: number) => worker.scheduled({ cron: c, scheduledTime: wib(h).getTime(), noRetry() {} } as ScheduledController, env);
    env.DAILY_REPORT_ENABLED = "true";
    await cron("0 * * * *", 8);
    expect(sent.filter((m) => m.subject === "Laporan TATA")).toHaveLength(1);
    await cron("0 4 * * *", 11);
    expect(sent.filter((m) => m.subject === "Laporan TATA")).toHaveLength(1);
    expect(readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8")).toContain('"0 * * * *"');
  });

  it("saves the options, keeps them when absent, and rejects invalid ones", async () => {
    const opts = { statusFilter: "proses", periode: "dari", tanggalMulai: "2026-01-31", frekuensi: "mingguan", hariKirim: 5, jam1: 6, jam2: null, bcc: ["b@gms.id", "a@tata.id"] };
    const saved = { ...opts, bcc: ["b@gms.id"] }; // already in To
    expect((await call("PATCH", URL_TATA, { ...form, ...opts })).data.settings).toMatchObject(saved);
    expect((await call("PATCH", URL_TATA, form)).data.settings).toMatchObject(saved);
    for (const bad of [{ jam1: 24 }, { jam1: 9, jam2: 9 }, { hariKirim: 8 }, { periode: "dari", tanggalMulai: "2026-02-31" }, { periode: "dari", tanggalMulai: "2999-01-01" }, { statusFilter: "x" }, { bcc: ["salah"] }]) {
      expect((await call("PATCH", URL_TATA, { ...form, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call("PATCH", URL_TATA, { ...form, periode: "semua" })).data.settings.tanggalMulai).toBeNull();
  });

  it("passes BCC separately and never leaks internal notes", async () => {
    db.prepare(`UPDATE shipments SET internal_notes = 'RAHASIA' WHERE awb = 'TATA0001'`).run();
    await call("PATCH", URL_TATA, { ...form, statusFilter: "proses", bcc: ["b@gms.id"] });
    expect((await call("POST", `${URL_TATA}/test`)).status).toBe(200);
    expect(sent[0]).toMatchObject({ toList: ["a@tata.id"], cc: [], bcc: ["b@gms.id"] });
    expect(sent[0].csvContent + sent[0].html).not.toMatch(/RAHASIA|b@gms\.id/);
    expect(sent[0].csvContent).toContain("TATA0001");
    expect(sent[0].html).toContain("masih on proses");
  });

  it("adds a BOM to the CSV only when it has non-ASCII text", async () => {
    await call("PATCH", URL_TATA, form);
    await call("POST", `${URL_TATA}/test`);
    expect(sent[0].csvContent.startsWith("Referensi,")).toBe(true);
    db.prepare(`UPDATE shipments SET penerima_nama = 'Café' WHERE awb = 'TATA0001'`).run();
    await call("POST", `${URL_TATA}/test`);
    expect(sent[1].csvContent.startsWith("\uFEFFReferensi,")).toBe(true);
  });
});
