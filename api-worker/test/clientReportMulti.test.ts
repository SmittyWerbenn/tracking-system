// Laporan Otomatis covering several Client IDs: the email must carry exactly the chosen clients' data.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { fetchClientShipments, periodeBulanan, runClientReports } from "../src/clientReport";
import { sha256Hex } from "../src/crypto";
import { wibNow } from "../src/wib";
import type { Env } from "../src/types";
import { createFakeD1 } from "./fakeD1";

const now = "2026-12-20T10:00:00.000Z";
const URL_TATA = "/api/admin/client-reports/TATA";
const form = { aktif: true, subject: "Laporan {client_id}", body: "{nama_client}: {jumlah_pengiriman}", to: ["a@tata.id"], cc: [] };
let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];
let sent: { subject: string; html: string; csvContent: string; csvFilename: string }[];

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
    await runClientReports(env, "17");
    expect(sent).toHaveLength(1);
    const lines = csvLines(sent[0].csvContent);
    expect(lines[0]).toMatch(/^AWB,/);
    expect(lines).toHaveLength(2);
    expect(sent[0].subject).toBe("Laporan TATA");
    expect(sent[0].csvFilename).toMatch(/^laporan_TATA_\d{4}/);
    expect(sent[0].html).not.toContain("Jumlah per Client ID");
  });

  it("sends one email with one CSV holding only the chosen Client IDs", async () => {
    expect((await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TATALK"] })).status).toBe(200);
    await runClientReports(env, "17");
    await runClientReports(env, "17"); // a re-fired cron must not send again
    expect(sent).toHaveLength(1);
    const lines = csvLines(sent[0].csvContent);
    expect(lines[0]).toMatch(/^Client ID,AWB,/);
    expect(lines.slice(1).map((l) => l.split(",").slice(0, 2).join())).toEqual(["TATA,TATA0001", "TATALK,TATALK0001"]);
    expect(sent[0].csvContent).not.toContain("TEST0001");
    expect(sent[0].subject).toBe("Laporan TATA, TATALK");
    expect(sent[0].html).toContain("PT Tata, PT Tata (Luar Kota): 2");
    expect(sent[0].html).toContain("Jumlah per Client ID");
  });

  it("a client deleted after saving is dropped from the report and from the form", async () => {
    await call("PATCH", URL_TATA, { ...form, extraClientIds: ["TATALK"] });
    db.prepare(`UPDATE clients SET deleted_at = ? WHERE customer_id = 'TATALK'`).run(now);
    await runClientReports(env, "17");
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

  it("covers the running month up to the slot time, oldest first", async () => {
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
    const awbs = async (date: string, cutoff: string) => (await fetchClientShipments(env.DB, ["TATA"], date, cutoff)).map((r) => r.awb);
    expect(await awbs("2026-12-22", "11:00")).toEqual(["FIRST", "LATE", "TODAY"]);
    expect(await awbs("2026-12-22", "17:00")).toEqual(["FIRST", "LATE", "TODAY", "AFTER"]);
    expect(await awbs("2026-12-01", "11:00")).toEqual(["FIRST"]);
  });

  it("labels the period", () => {
    expect(periodeBulanan("2026-12-22")).toBe("1 - 22 Desember 2026");
    expect(periodeBulanan("2026-12-01")).toBe("1 Desember 2026");
  });
});
