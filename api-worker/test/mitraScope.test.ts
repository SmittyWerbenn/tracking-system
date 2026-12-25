// Integration test: Mitra accounts only see forwarded shipments, locked once delivered and gone 24 hours later.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { sha256Hex } from "../src/crypto";
import { createFakeD1 } from "./fakeD1";
import type { Env } from "../src/types";

const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 4]);
const DELIVERED = "Selesai / Terkirim";
let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];

const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

function addFile(id: string, type: string, entityId: string, by: string) {
  run(`INSERT INTO files (id, object_key, filename, mime_type, size_bytes, uploaded_by, entity_type, entity_id, created_at) VALUES (?, ?, 'f.png', 'image/png', 1, ?, ?, ?, ?)`, id, `k/${id}`, by, type, entityId, ago(1));
}

async function seed() {
  const now = ago(0);
  for (const m of ["PCI", "LAIN"]) run(`INSERT INTO mitras (kode_mitra, nama, aktif, created_at, updated_at) VALUES (?, ?, 1, ?, ?)`, m, `Mitra ${m}`, now, now);
  for (const [id, role, mitra] of [["admin", "Admin", null], ["mitra", "Mitra", "PCI"]] as const) {
    run(`INSERT INTO users (id, nama, email, password_hash, role, aktif, created_at, updated_at, mitra_id) VALUES (?, ?, ?, 'x', ?, 1, ?, ?, ?)`, id, id, `${id}@test.local`, role, now, now, mitra);
    run(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, '2099-01-01T00:00:00.000Z')`, `s-${id}`, id, await sha256Hex(`tok-${id}`), now);
  }
  // [awb, mitra, status, hours since the hand-over was recorded]
  const rows: [string, string | null, string, number | null][] = [
    ["RUNNING", "PCI", "Berangkat", null],
    ["FRESH", "PCI", DELIVERED, 23],
    ["EXPIRED", "PCI", DELIVERED, 25],
    ["OTHER", "LAIN", "Berangkat", null],
    ["NOBODY", null, "Berangkat", null],
  ];
  for (const [awb, mitra, status, h] of rows) {
    run(
      `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
         alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at, customer_id, mitra_id)
       VALUES (?, '2026-12-01', '10:00', ?, 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'FTL', 1, 1, ?, ?, 'TATA', ?)`,
      awb, status, now, now, mitra,
    );
    run(`INSERT INTO notifications (id, awb, trigger_type, subject, to_email, to_name, recipient_role, created_at) VALUES (?, ?, 'AWB_CREATED', 's', 'a@x.id', 'A', 'penerima', ?)`, `n-${awb}`, awb, now);
    run(`INSERT INTO feedback (id, awb, customer_name, rating, submitted_at) VALUES (?, ?, 'A', 5, ?)`, `f-${awb}`, awb, now);
    if (h !== null) {
      const at = ago(h);
      // Backdated event date on purpose: the 24 hours run from when it was recorded.
      run(`INSERT INTO shipment_timeline_events (id, awb, seq, type, lokasi, tanggal, jam, keterangan, input_by_user_id, input_by_name, input_at, created_at) VALUES (?, ?, 1, ?, 'Bandung', '2026-12-02', '10:00', '', 'mitra', 'mitra', ?, ?)`, `e-${awb}`, awb, DELIVERED, at, at);
      run(`INSERT INTO shipment_pod (awb, tanggal, jam, lokasi, nama_penerima, catatan, delivered_at, updated_at) VALUES (?, '2026-12-02', '10:00', 'Bandung', 'B', '', ?, ?)`, awb, at, at);
    }
  }
}

async function call(who: "admin" | "mitra", method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { Authorization: `Bearer tok-${who}` };
  if (body !== undefined && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
  const res = await worker.fetch(
    new Request(`https://api.test${path}`, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) }),
    env,
  );
  const json = (await res.json().catch(() => null)) as { data?: any; error?: { message?: string } } | null;
  return { status: res.status, data: json?.data, error: json?.error };
}
const awbsOf = (r: { data: any }) => (r.data.items as { awb: string }[]).map((x) => x.awb).sort();
function upload(who: "admin" | "mitra", entityType: string, entityId: string) {
  const f = new FormData();
  f.set("file", new File([PNG], "a.png", { type: "image/png" }));
  f.set("entityType", entityType);
  f.set("entityId", entityId);
  return call(who, "POST", "/api/files/upload", f);
}

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })));
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  const fake = createFakeD1(new URL("../migrations", import.meta.url).pathname);
  db = fake.db;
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
  };
  await seed();
});

describe("24 hours after Terkirim", () => {
  it("the list, facet, dashboard, notifications and feedback only hold running and freshly delivered shipments", async () => {
    expect(awbsOf(await call("mitra", "GET", "/api/shipments"))).toEqual(["FRESH", "RUNNING"]);
    expect(awbsOf(await call("mitra", "GET", "/api/shipments?q=EXPIRED"))).toEqual([]);
    expect((await call("mitra", "GET", "/api/shipments/clients")).data.items).toEqual([{ customerId: "TATA", count: 2 }]);
    const dash = await call("mitra", "GET", "/api/dashboard/stats");
    expect(dash.data.totalShipments).toBe(2);
    expect(dash.data.statusCounts[DELIVERED]).toBe(1);
    expect(awbsOf(await call("mitra", "GET", "/api/notifications"))).toEqual(["FRESH", "RUNNING"]);
    const feedback = await call("mitra", "GET", "/api/feedback");
    expect(awbsOf(feedback)).toEqual(["FRESH", "RUNNING"]);
    expect(feedback.data.summary.count).toBe(2);
  });
  it("detail and position answer 404, while the fresh one still opens", async () => {
    expect((await call("mitra", "GET", "/api/shipments/EXPIRED")).status).toBe(404);
    expect((await call("mitra", "GET", "/api/shipments/EXPIRED/position")).status).toBe(404);
    expect((await call("mitra", "GET", "/api/shipments/FRESH")).status).toBe(200);
    expect((await call("mitra", "GET", "/api/shipments/OTHER")).status).toBe(403);
  });
  it("photos go along, own uploads included", async () => {
    addFile("old-pod", "pod_barang", "EXPIRED", "mitra");
    addFile("old-log", "timeline_photo", "e-EXPIRED", "mitra");
    addFile("new-pod", "pod_barang", "FRESH", "admin");
    expect((await call("mitra", "GET", "/api/files/old-pod")).status).toBe(403);
    expect((await call("mitra", "GET", "/api/files/old-log")).status).toBe(403);
    expect((await call("mitra", "GET", "/api/files/new-pod")).status).toBe(200);
    expect((await call("admin", "GET", "/api/files/old-pod")).status).toBe(200);
  });
  it("the list tells per shipment whether the Receive and POD photos are uploaded", async () => {
    addFile("receive-only", "pod_barang", "FRESH", "admin");
    addFile("both-receive", "pod_barang", "EXPIRED", "admin");
    addFile("both-pod", "pod_surat_jalan", "EXPIRED", "admin");
    addFile("log-photo", "timeline_photo", "RUNNING", "admin");
    const items = (await call("admin", "GET", "/api/shipments")).data.items as { awb: string; hasReceivePhoto: boolean; hasPodPhoto: boolean }[];
    const flags = Object.fromEntries(items.map((x) => [x.awb, [x.hasReceivePhoto, x.hasPodPhoto]]));
    expect(flags).toMatchObject({ FRESH: [true, false], EXPIRED: [true, true], RUNNING: [false, false] });
  });
  it("marking notifications read leaves the hidden shipment's alone", async () => {
    expect((await call("mitra", "POST", "/api/notifications/read-all")).status).toBe(200);
    const read = db.prepare(`SELECT awb FROM notifications WHERE is_read = 1 ORDER BY awb`).all().map((r) => r.awb);
    expect(read).toEqual(["FRESH", "RUNNING"]);
  });
  it("admin still sees everything", async () => {
    expect(awbsOf(await call("admin", "GET", "/api/shipments"))).toEqual(["EXPIRED", "FRESH", "NOBODY", "OTHER", "RUNNING"]);
    expect((await call("admin", "GET", "/api/shipments/EXPIRED")).status).toBe(200);
  });
});

describe("locked once Terkirim", () => {
  const event = { type: "Transit", lokasi: "Bandung", tanggal: "2026-12-03", jam: "10:00" };
  it("no new status", async () => {
    expect((await call("mitra", "POST", "/api/shipments/FRESH/timeline", event)).status).toBe(422);
  });
  it("POD photos can be changed by an admin but not by the Mitra", async () => {
    addFile("pod1", "pod_barang", "FRESH", "mitra");
    expect((await call("mitra", "PATCH", "/api/shipments/FRESH/pod-photos", { barang: [] })).status).toBe(403);
    expect((await call("mitra", "PATCH", "/api/shipments/FRESH/pod-photo", { fotoFileId: "pod1" })).status).toBe(403);
    expect((await call("mitra", "DELETE", "/api/files/pod1")).status).toBe(403);
    expect((await upload("mitra", "pod_barang", "FRESH")).status).toBe(403);
    expect((await upload("mitra", "timeline_photo", "e-FRESH")).status).toBe(403);
    expect(db.prepare(`SELECT id FROM files`).all()).toHaveLength(1);
    expect((await call("admin", "PATCH", "/api/shipments/FRESH/pod-photos", { barang: [] })).status).toBe(200);
  });
  it("the hand-over itself still works: status first, then one photo per POD group", async () => {
    const done = await call("mitra", "POST", "/api/shipments/RUNNING/timeline", { ...event, type: DELIVERED, namaPenerima: "Budi" });
    expect(done.status).toBe(201);
    expect((await upload("mitra", "pod_barang", "RUNNING")).status).toBe(201);
    expect((await upload("mitra", "pod_surat_jalan", "RUNNING")).status).toBe(201);
    expect((await upload("mitra", "pod_barang", "RUNNING")).status).toBe(403);
  });
});

describe("photos on running shipments", () => {
  it("Mitra uploads to its own shipment only, and deletes only its own files", async () => {
    addFile("adm", "shipment_photo", "RUNNING", "admin");
    addFile("mine", "shipment_photo", "RUNNING", "mitra");
    expect((await upload("mitra", "shipment_photo", "RUNNING")).status).toBe(201);
    expect((await upload("mitra", "pod_barang", "OTHER")).status).toBe(403);
    expect((await upload("mitra", "user_avatar", "mitra")).status).toBe(201);
    expect((await call("mitra", "DELETE", "/api/files/adm")).status).toBe(403);
    expect((await call("mitra", "DELETE", "/api/files/mine")).status).toBe(200);
  });
});
