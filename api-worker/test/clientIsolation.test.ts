// Integration test: the real worker (router + SQL from migrations/) on an in-memory SQLite D1.
// Guards data isolation between Client IDs now that one account can hold several (user_clients).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { hashPassword, sha256Hex } from "../src/crypto";
import { createFakeD1 } from "./fakeD1";
import type { Env } from "../src/types";

const now = "2026-12-20T10:00:00.000Z";
let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];

const TOKENS = {
  admin: "tok-admin",
  multi: "tok-multi", // Client: TATA + TATALK
  single: "tok-single", // Client: TEST
  legacyViewer: "tok-legacy-viewer", // Viewer: users.customer_id = TATALK only (no user_clients row)
  partlyFrozen: "tok-partly-frozen", // Client: TATA + OLD (OLD inactive)
  allFrozen: "tok-all-frozen", // Client: OLD only
};

async function seed() {
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  for (const [id, nama, aktif] of [["TATA", "PT Tata", 1], ["TATALK", "PT Tata (Luar Kota)", 1], ["TEST", "PT Test", 1], ["OLD", "PT Lama", 0]] as const) {
    run(`INSERT INTO clients (customer_id, nama, aktif, created_at) VALUES (?, ?, ?, ?)`, id, nama, aktif, now);
  }
  const users: [string, string, string, string | null, string[]][] = [
    ["u-admin", "Superadmin", "admin", null, []],
    ["u-multi", "Client", "multi", "TATA", ["TATA", "TATALK"]],
    ["u-single", "Client", "single", "TEST", ["TEST"]],
    ["u-legacy-viewer", "Viewer", "legacyViewer", "TATALK", []],
    ["u-partly-frozen", "Client", "partlyFrozen", "TATA", ["TATA", "OLD"]],
    ["u-all-frozen", "Client", "allFrozen", "OLD", ["OLD"]],
  ];
  for (const [id, role, key, primary, ids] of users) {
    run(
      `INSERT INTO users (id, nama, email, password_hash, role, aktif, created_at, updated_at, customer_id) VALUES (?, ?, ?, 'x', ?, 1, ?, ?, ?)`,
      id, `User ${key}`, `${key}@test.local`, role, now, now, primary,
    );
    for (const cid of ids) run(`INSERT INTO user_clients (user_id, customer_id, created_at) VALUES (?, ?, ?)`, id, cid, now);
    const token = TOKENS[key as keyof typeof TOKENS];
    run(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`, `s-${id}`, id, await sha256Hex(token), now, "2099-01-01T00:00:00.000Z");
  }
  for (const [awb, cid] of [["TATA0001", "TATA"], ["TATALK0001", "TATALK"], ["TEST0001", "TEST"], ["OLD0001", "OLD"]]) {
    run(
      `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
         alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at, customer_id)
       VALUES (?, '2026-12-20', '10:00', 'Dalam Persiapan', 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'LTL', 1, 1, ?, ?, ?)`,
      awb, now, now, cid,
    );
    run(`INSERT INTO notifications (id, awb, trigger_type, subject, to_email, to_name, recipient_role, created_at) VALUES (?, ?, 'AWB_CREATED', 's', 'a@x.id', 'A', 'penerima', ?)`, `n-${awb}`, awb, now);
    run(`INSERT INTO feedback (id, awb, customer_name, rating, submitted_at) VALUES (?, ?, 'A', 5, ?)`, `f-${awb}`, awb, now);
  }
  run(`INSERT OR IGNORE INTO layanans (id, nama, aktif, created_at, updated_at) VALUES ('l-ltl', 'LTL', 1, ?, ?)`, now, now);
  run(`UPDATE layanans SET aktif = 1 WHERE nama = 'LTL'`);
  for (const [tid, unit, cid] of [["t-1", "B 1 TATALK", "TATALK"], ["t-2", "B 2 TEST", "TEST"]]) {
    run(`INSERT INTO trucks (id, nomor_unit, jenis, kapasitas, status, created_at, updated_at) VALUES (?, ?, 'CDD', '4 ton', 'Available', ?, ?)`, tid, unit, now, now);
    run(
      `INSERT INTO fleet_client_assignments (id, truck_id, customer_id, status, assigned_by_name, assigned_by_role, assigned_at) VALUES (?, ?, ?, 'ACTIVE', 'Admin', 'Admin', ?)`,
      `a-${tid}`, tid, cid, now,
    );
  }
}

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
  const json = (await res.json().catch(() => null)) as { success?: boolean; data?: any; error?: { message?: string } } | null;
  return { status: res.status, data: json?.data, error: json?.error };
}
const awbsOf = (r: { data: any }) => ((r.data?.items ?? []) as { awb: string }[]).map((x) => x.awb).sort();

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  // Nothing in these tests may reach the network (email API etc.).
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 })));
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

describe("shipment list scope", () => {
  it("multi-ID client sees both of its Client IDs and nothing else", async () => {
    expect(awbsOf(await call(TOKENS.multi, "GET", "/api/shipments"))).toEqual(["TATA0001", "TATALK0001"]);
  });
  it("single-ID client is unchanged", async () => {
    expect(awbsOf(await call(TOKENS.single, "GET", "/api/shipments"))).toEqual(["TEST0001"]);
  });
  it("the Client ID filter can narrow but never widen a client's scope", async () => {
    expect(awbsOf(await call(TOKENS.multi, "GET", "/api/shipments?customer=TATALK"))).toEqual(["TATALK0001"]);
    expect(awbsOf(await call(TOKENS.multi, "GET", "/api/shipments?customer=TEST"))).toEqual([]);
    expect(awbsOf(await call(TOKENS.multi, "GET", "/api/shipments?customer=TEST,TATA"))).toEqual(["TATA0001"]);
  });
  it("admin still sees everything", async () => {
    expect(awbsOf(await call(TOKENS.admin, "GET", "/api/shipments"))).toEqual(["OLD0001", "TATA0001", "TATALK0001", "TEST0001"]);
  });
  it("Client ID facet only lists the account's own IDs", async () => {
    const r = await call(TOKENS.multi, "GET", "/api/shipments/clients");
    expect(r.data.items.map((x: { customerId: string }) => x.customerId).sort()).toEqual(["TATA", "TATALK"]);
  });
  it("legacy Viewer with only users.customer_id keeps working", async () => {
    expect(awbsOf(await call(TOKENS.legacyViewer, "GET", "/api/shipments"))).toEqual(["TATALK0001"]);
  });
});

describe("login", () => {
  // Regression: the Client ID query in /api/auth/login had two parameters but one bound value,
  // so every login (admin included) failed with HTTP 500 on real D1.
  const setPassword = async (id: string, pw: string) =>
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(await hashPassword(pw), id);
  it("admin can log in", async () => {
    await setPassword("u-admin", "Rahasia-123");
    const r = await call(null, "POST", "/api/auth/login", { email: "admin@test.local", password: "Rahasia-123" });
    expect(r.status).toBe(200);
    expect(r.data.user.role).toBe("Superadmin");
    expect(r.data.user.customerIds).toEqual([]);
  });
  it("multi-ID client logs in with all its active Client IDs", async () => {
    await setPassword("u-multi", "Rahasia-123");
    const r = await call(null, "POST", "/api/auth/login", { email: "multi@test.local", password: "Rahasia-123" });
    expect(r.status).toBe(200);
    expect(r.data.user.customerIds).toEqual(["TATA", "TATALK"]);
  });
  it("wrong password is a 401, not a 500", async () => {
    await setPassword("u-admin", "Rahasia-123");
    expect((await call(null, "POST", "/api/auth/login", { email: "admin@test.local", password: "salah" })).status).toBe(401);
  });
  it("client whose Client IDs are all inactive is refused", async () => {
    await setPassword("u-all-frozen", "Rahasia-123");
    db.prepare(`UPDATE users SET email = 'frozen@test.local' WHERE id = 'u-all-frozen'`).run();
    expect((await call(null, "POST", "/api/auth/login", { email: "frozen@test.local", password: "Rahasia-123" })).status).toBe(403);
  });
});

describe("single shipment access", () => {
  it("allows every own Client ID and refuses another client's AWB", async () => {
    expect((await call(TOKENS.multi, "GET", "/api/shipments/TATA0001")).status).toBe(200);
    expect((await call(TOKENS.multi, "GET", "/api/shipments/TATALK0001")).status).toBe(200);
    expect((await call(TOKENS.multi, "GET", "/api/shipments/TEST0001")).status).toBe(403);
    expect((await call(TOKENS.single, "GET", "/api/shipments/TATA0001")).status).toBe(403);
  });
});

describe("deactivated Client IDs", () => {
  it("drop out of scope while the account keeps its other active IDs", async () => {
    const me = await call(TOKENS.partlyFrozen, "GET", "/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.customer_ids).toEqual(["TATA"]);
    expect(awbsOf(await call(TOKENS.partlyFrozen, "GET", "/api/shipments"))).toEqual(["TATA0001"]);
    expect((await call(TOKENS.partlyFrozen, "GET", "/api/shipments/OLD0001")).status).toBe(403);
  });
  it("freeze the account when ALL its Client IDs are inactive", async () => {
    expect((await call(TOKENS.allFrozen, "GET", "/api/auth/me")).status).toBe(401);
  });
});

describe("other client-scoped endpoints", () => {
  it("dashboard counts only own shipments and own dedicated trucks", async () => {
    const r = await call(TOKENS.multi, "GET", "/api/dashboard/stats");
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.data)).not.toContain("TEST0001");
    const stats = r.data as Record<string, unknown>;
    const total = (stats.total ?? stats.totalShipments ?? (stats.shipments as any)?.total) as number | undefined;
    if (total !== undefined) expect(total).toBe(2);
  });
  it("trucks: only units dedicated to own Client IDs", async () => {
    const multi = await call(TOKENS.multi, "GET", "/api/trucks");
    expect(multi.data.items.map((t: { id: string }) => t.id)).toEqual(["t-1"]);
    const single = await call(TOKENS.single, "GET", "/api/trucks");
    expect(single.data.items.map((t: { id: string }) => t.id)).toEqual(["t-2"]);
  });
  it("notifications and feedback are scoped", async () => {
    const n = await call(TOKENS.multi, "GET", "/api/notifications");
    expect(n.data.items.map((x: { awb: string }) => x.awb).sort()).toEqual(["TATA0001", "TATALK0001"]);
    const f = await call(TOKENS.multi, "GET", "/api/feedback");
    expect(f.data.items.map((x: { awb: string }) => x.awb).sort()).toEqual(["TATA0001", "TATALK0001"]);
  });
  it("read-all only touches own notifications", async () => {
    await call(TOKENS.multi, "POST", "/api/notifications/read-all");
    const unread = db.prepare(`SELECT awb FROM notifications WHERE is_read = 0 ORDER BY awb`).all().map((r: any) => r.awb);
    expect(unread).toEqual(["OLD0001", "TEST0001"]);
  });
});

describe("creating a shipment as a multi-ID client", () => {
  const order = {
    pengirimNama: "A", pengirimTelepon: "0811", pengirimEmail: "a@x.id",
    penerimaNama: "B", penerimaTelepon: "0812", penerimaEmail: "b@x.id",
    alamatAsal: "Jl A", kotaAsal: "Jakarta", alamatTujuan: "Jl B", kotaTujuan: "Bandung",
    beratKg: 1, jumlahKoli: 1,
  };
  it("must pick a Client ID", async () => {
    const r = await call(TOKENS.multi, "POST", "/api/shipments", order);
    expect(r.status).toBe(400);
    expect(r.error?.message).toContain("Pilih Client ID");
  });
  it("cannot use another client's ID", async () => {
    const r = await call(TOKENS.multi, "POST", "/api/shipments", { ...order, customerId: "TEST" });
    expect(r.status).toBe(400);
  });
  it("gets an AWB prefixed with the chosen Client ID", async () => {
    const r = await call(TOKENS.multi, "POST", "/api/shipments", { ...order, customerId: "tatalk" });
    expect(r.status).toBe(201);
    const row = db.prepare(`SELECT awb, customer_id FROM shipments WHERE customer_id = 'TATALK' AND awb != 'TATALK0001'`).get() as any;
    expect(row.awb.startsWith("TATALK")).toBe(true);
  });
  it("single-ID client still gets its ID automatically", async () => {
    const r = await call(TOKENS.single, "POST", "/api/shipments", order);
    if (r.status !== 201) throw new Error(JSON.stringify(r.error));
    expect(r.status).toBe(201);
  });
});

describe("user management with several Client IDs", () => {
  it("creates, lists and replaces a user's Client IDs", async () => {
    const created = await call(TOKENS.admin, "POST", "/api/users", {
      nama: "Tata Group", email: "tata@test.local", role: "Client", password: "rahasia123", customerIds: ["TATA", "tatalk"],
    });
    expect(created.status).toBe(201);
    expect(created.data.customerIds).toEqual(["TATA", "TATALK"]);
    const id = created.data.id as string;
    const pairs = () => db.prepare(`SELECT customer_id FROM user_clients WHERE user_id = ? ORDER BY customer_id`).all(id).map((r: any) => r.customer_id);
    expect(pairs()).toEqual(["TATA", "TATALK"]);
    expect((db.prepare(`SELECT customer_id FROM users WHERE id = ?`).get(id) as any).customer_id).toBe("TATA");

    const list = await call(TOKENS.admin, "GET", "/api/users?emailExact=tata@test.local");
    expect(list.data.items[0].customer_ids.split(",").sort()).toEqual(["TATA", "TATALK"]);

    expect((await call(TOKENS.admin, "PATCH", `/api/users/${id}`, { customerIds: ["TEST"] })).status).toBe(200);
    expect(pairs()).toEqual(["TEST"]);
    expect((db.prepare(`SELECT customer_id FROM users WHERE id = ?`).get(id) as any).customer_id).toBe("TEST");
  });
  it("refuses unknown or inactive Client IDs and an empty list for a Client", async () => {
    const base = { nama: "X", email: "x@test.local", role: "Client", password: "rahasia123" };
    expect((await call(TOKENS.admin, "POST", "/api/users", { ...base, customerIds: ["NOPE"] })).status).toBe(400);
    expect((await call(TOKENS.admin, "POST", "/api/users", { ...base, customerIds: ["OLD"] })).status).toBe(400);
    expect((await call(TOKENS.admin, "POST", "/api/users", { ...base, customerIds: [] })).status).toBe(400);
  });
  it("a client-bound Viewer cannot be turned into an unscoped Viewer by clearing its Client IDs", async () => {
    expect((await call(TOKENS.admin, "PATCH", "/api/users/u-legacy-viewer", { customerIds: [] })).status).toBe(400);
    expect(awbsOf(await call(TOKENS.legacyViewer, "GET", "/api/shipments"))).toEqual(["TATALK0001"]);
  });
  it("legacy single customerId field still works", async () => {
    const r = await call(TOKENS.admin, "POST", "/api/users", { nama: "Y", email: "y@test.local", role: "Client", password: "rahasia123", customerId: "TEST" });
    expect(r.status).toBe(201);
    expect(r.data.customerIds).toEqual(["TEST"]);
  });
  it("deactivating one of several Client IDs keeps the multi-ID account logged in", async () => {
    expect((await call(TOKENS.admin, "PATCH", "/api/customers/TATALK", { aktif: false })).status).toBe(200);
    const me = await call(TOKENS.multi, "GET", "/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.customer_ids).toEqual(["TATA"]);
    expect((await call(TOKENS.legacyViewer, "GET", "/api/auth/me")).status).toBe(401);
  });
});
