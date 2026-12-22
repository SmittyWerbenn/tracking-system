// Integration test: External User accounts + Claim module on the real worker and an in-memory D1.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { sha256Hex } from "../src/crypto";
import { resetGoogleKeyCache } from "../src/googleAuth";
import { normalizePhone } from "../src/externalAuth";
import { createFakeD1 } from "./fakeD1";
import type { Env } from "../src/types";

const now = "2026-12-21T10:00:00.000Z";
const GOOGLE_AUD = "test-client.apps.googleusercontent.com";
let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];
let emails: { toList: string[]; subject: string; html: string }[] = [];
let googleKeys: CryptoKeyPair;
let googleJwk: JsonWebKey;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 4]);

async function seed() {
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  for (const id of ["TATA", "TEST"]) run(`INSERT INTO clients (customer_id, nama, aktif, created_at) VALUES (?, ?, 1, ?)`, id, `PT ${id}`, now);
  const users: [string, string, string, string | null][] = [
    ["u-admin", "Admin", "admin", null],
    ["u-tata", "Client", "tata", "TATA"],
    ["u-test", "Client", "test", "TEST"],
  ];
  for (const [id, role, key, cid] of users) {
    run(
      `INSERT INTO users (id, nama, email, password_hash, role, aktif, created_at, updated_at, customer_id) VALUES (?, ?, ?, 'x', ?, 1, ?, ?, ?)`,
      id, `User ${key}`, `${key}@test.local`, role, now, now, cid,
    );
    if (cid) run(`INSERT INTO user_clients (user_id, customer_id, created_at) VALUES (?, ?, ?)`, id, cid, now);
    run(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`, `s-${id}`, id, await sha256Hex(`tok-${key}`), now, "2099-01-01T00:00:00.000Z");
  }
  for (const [awb, cid] of [["TATA0001", "TATA"], ["TEST0001", "TEST"], ["NOCLIENT1", null]] as const) {
    run(
      `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
         alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at, customer_id)
       VALUES (?, '2026-12-20', '10:00', 'Selesai / Terkirim', 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'FTL', 1, 1, ?, ?, ?)`,
      awb, now, now, cid,
    );
  }
  run(`INSERT INTO settings (key, value, updated_at) VALUES ('claim_notification_email', 'claim@gms.test', ?)`, now);
}

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await worker.fetch(new Request(`https://api.test${path}`, { method, headers, body: payload }), env);
  const json = (await res.json().catch(() => null)) as { data?: any; error?: { code?: string; message?: string } } | null;
  return { status: res.status, data: json?.data, error: json?.error };
}

async function register(nama: string, extra: Record<string, string>) {
  const r = await call(null, "POST", "/api/ext/auth/register", { nama, password: "rahasia123", ...extra });
  expect(r.status).toBe(201);
  return r.data.token as string;
}

function claimForm(awb: string, opts: { foto?: number; sj?: number; jenis?: string; komentar?: string } = {}) {
  const f = new FormData();
  f.set("awb", awb);
  if (opts.komentar !== "") f.set("komentar", opts.komentar ?? "Kardus penyok, barang pecah.");
  if (opts.jenis) f.set("jenis", opts.jenis);
  for (let i = 0; i < (opts.foto ?? 1); i++) f.append("fotoBarang", new File([PNG], `foto${i}.png`, { type: "image/png" }));
  for (let i = 0; i < (opts.sj ?? 1); i++) f.append("suratJalan", new File([PNG], `sj${i}.png`, { type: "image/png" }));
  return f;
}

const b64url = (b: Uint8Array | string) =>
  Buffer.from(typeof b === "string" ? new TextEncoder().encode(b) : b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function googleToken(claims: Record<string, unknown>) {
  const header = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({ iss: "https://accounts.google.com", aud: GOOGLE_AUD, exp: Math.floor(Date.now() / 1000) + 600, sub: "g-123", email: "andi@gmail.com", email_verified: true, name: "Andi G", ...claims }),
  );
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", googleKeys.privateKey, new TextEncoder().encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64url(sig)}`;
}

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  googleKeys = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  googleJwk = { ...(await crypto.subtle.exportKey("jwk", googleKeys.publicKey)), kid: "k1" } as JsonWebKey;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://www.googleapis.com/oauth2/v3/certs")) return new Response(JSON.stringify({ keys: [googleJwk] }), { status: 200 });
      if (url.endsWith("/send-report")) {
        emails.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("", { status: 200 }); // MinIO PUT/DELETE
    }),
  );
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  const fake = createFakeD1(new URL("../migrations", import.meta.url).pathname);
  db = fake.db;
  emails = [];
  resetGoogleKeyCache();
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
    GOOGLE_CLIENT_IDS: GOOGLE_AUD,
  };
  await seed();
});

describe("phone numbers", () => {
  it("normalises Indonesian mobile numbers", () => {
    expect(normalizePhone("0812-3456-7890")).toBe("6281234567890");
    expect(normalizePhone("+62 812 3456 7890")).toBe("6281234567890");
    expect(normalizePhone("81234567890")).toBe("6281234567890");
    expect(normalizePhone("021123")).toBeNull();
  });
});

describe("External User accounts", () => {
  it("signs up with email or phone and signs in with either", async () => {
    await register("Andi", { email: "Andi@Mail.com" });
    await register("Budi", { telepon: "081234567890" });
    expect((await call(null, "POST", "/api/ext/auth/login", { identifier: "andi@mail.com", password: "rahasia123" })).status).toBe(200);
    expect((await call(null, "POST", "/api/ext/auth/login", { identifier: "+62 812-3456-7890", password: "rahasia123" })).status).toBe(200);
    const bad = await call(null, "POST", "/api/ext/auth/login", { identifier: "andi@mail.com", password: "salah12345" });
    expect(bad.status).toBe(401);
  });

  it("refuses duplicate email/phone and missing contact", async () => {
    await register("Andi", { email: "andi@mail.com" });
    expect((await call(null, "POST", "/api/ext/auth/register", { nama: "X", email: "ANDI@mail.com", password: "rahasia123" })).status).toBe(409);
    expect((await call(null, "POST", "/api/ext/auth/register", { nama: "X", password: "rahasia123" })).status).toBe(400);
    expect((await call(null, "POST", "/api/ext/auth/register", { nama: "X", email: "x@mail.com", password: "pendek" })).status).toBe(400);
  });

  it("external tokens never work on the staff API, and staff tokens never on /api/ext", async () => {
    const ext = await register("Andi", { email: "andi@mail.com" });
    expect((await call(ext, "GET", "/api/shipments")).status).toBe(401);
    expect((await call(ext, "GET", "/api/claims")).status).toBe(401);
    expect((await call("tok-admin", "GET", "/api/ext/me")).status).toBe(401);
  });

  it("updates profile, changes password, and self-deletes", async () => {
    const t = await register("Andi", { email: "andi@mail.com" });
    const p = await call(t, "PATCH", "/api/ext/me", { alamat: "Jl. Raya Bekasi Km. 21", telepon: "0812 1111 2222" });
    expect(p.data).toMatchObject({ alamat: "Jl. Raya Bekasi Km. 21", telepon: "6281211112222" });
    expect((await call(t, "POST", "/api/ext/me/change-password", { currentPassword: "salah", newPassword: "barubaru123" })).status).toBe(401);
    expect((await call(t, "POST", "/api/ext/me/change-password", { currentPassword: "rahasia123", newPassword: "barubaru123" })).status).toBe(200);
    expect((await call(t, "DELETE", "/api/ext/me", { password: "barubaru123" })).status).toBe(200);
    expect((await call(t, "GET", "/api/ext/me")).status).toBe(401);
    // Data wiped; the email can sign up again.
    expect(db.prepare(`SELECT email, nama FROM external_users`).get()).toMatchObject({ email: null, nama: "Akun dihapus" });
    await register("Andi lagi", { email: "andi@mail.com" });
  });

  it("only GMS staff can view external profiles", async () => {
    await register("Andi", { email: "andi@mail.com" });
    const list = await call("tok-admin", "GET", "/api/external-users?q=andi");
    expect(list.status).toBe(200);
    expect(list.data.items).toHaveLength(1);
    expect((await call("tok-tata", "GET", "/api/external-users")).status).toBe(403);
    const detail = await call("tok-admin", "GET", `/api/external-users/${list.data.items[0].id}`);
    expect(detail.data).toMatchObject({ nama: "Andi", email: "andi@mail.com" });
  });
});

describe("Google sign-in", () => {
  it("creates an account from a valid Google ID token and reuses it", async () => {
    const r1 = await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({}) });
    expect(r1.status).toBe(200);
    expect(r1.data.user).toMatchObject({ email: "andi@gmail.com", googleLinked: true, hasPassword: false });
    const r2 = await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({}) });
    expect(r2.data.user.id).toBe(r1.data.user.id);
  });

  it("rejects wrong audience, expired, unverified or tampered tokens", async () => {
    expect((await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({ aud: "other" }) })).status).toBe(401);
    expect((await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({ exp: 1000 }) })).status).toBe(401);
    expect((await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({ email_verified: false }) })).status).toBe(401);
    const t = (await googleToken({})).split(".");
    const forged = b64url(JSON.stringify({ iss: "https://accounts.google.com", aud: GOOGLE_AUD, exp: 9999999999, sub: "evil", email: "x@gmail.com", email_verified: true }));
    expect((await call(null, "POST", "/api/ext/auth/google", { idToken: `${t[0]}.${forged}.${t[2]}` })).status).toBe(401);
  });

  it("links an existing password account with the same email and drops its password", async () => {
    const t = await register("Andi", { email: "andi@gmail.com" });
    const r = await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({}) });
    expect(r.data.user).toMatchObject({ googleLinked: true, hasPassword: false });
    expect((await call(t, "GET", "/api/ext/me")).status).toBe(401); // old sessions revoked
  });

  it("is off when no client ID is configured", async () => {
    env.GOOGLE_CLIENT_IDS = "";
    expect((await call(null, "POST", "/api/ext/auth/google", { idToken: await googleToken({}) })).status).toBe(503);
  });
});

describe("Claim flow", () => {
  it("validates the form", async () => {
    const t = await register("Andi", { email: "andi@mail.com" });
    expect((await call(t, "POST", "/api/ext/claims", claimForm("TATA0001", { foto: 0 }))).status).toBe(400);
    expect((await call(t, "POST", "/api/ext/claims", claimForm("TATA0001", { sj: 0 }))).status).toBe(400);
    expect((await call(t, "POST", "/api/ext/claims", claimForm("TATA0001", { komentar: "" }))).status).toBe(400);
    expect((await call(t, "POST", "/api/ext/claims", claimForm("TATA0001", { jenis: "HILANG" }))).status).toBe(400);
    expect((await call(t, "POST", "/api/ext/claims", claimForm("TIDAKADA1"))).status).toBe(404);
    const bad = claimForm("TATA0001", { foto: 0 });
    bad.append("fotoBarang", new File([new TextEncoder().encode("<script>")], "x.png", { type: "image/png" }));
    expect((await call(t, "POST", "/api/ext/claims", bad)).status).toBe(400);
  });

  it("runs Diajukan > Direview GMS > Menunggu Client > GMS Proses > Selesai with emails", async () => {
    const t = await register("Andi", { email: "andi@mail.com" });
    const sub = await call(t, "POST", "/api/ext/claims", claimForm("tata0001", { foto: 2 }));
    expect(sub.status).toBe(201);
    expect(sub.data).toMatchObject({ nomor: "KLM-2026-00001", status: "DIAJUKAN", emailTerkirim: true });
    expect(sub.data.message).toContain("Claim berhasil diajukan");
    expect(emails[0].toList).toEqual(["claim@gms.test"]);
    const id = sub.data.id;
    expect((await call(t, "POST", "/api/ext/claims", claimForm("TATA0001"))).status).toBe(409); // one open claim per AWB

    expect((await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "MULAI_REVIEW" })).data.status).toBe("DIREVIEW_GMS");
    // The client can't act before GMS forwards it.
    expect((await call("tok-tata", "POST", `/api/claims/${id}/confirm`, { keputusan: "SETUJU", jenis: "TUKAR_BARANG", komentar: "ok" })).status).toBe(422);
    const fwd = await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "TERUSKAN_KE_CLIENT", komentar: "Foto valid, mohon konfirmasi." });
    expect(fwd.data.status).toBe("MENUNGGU_CLIENT");
    expect(emails[1].toList).toEqual(["tata@test.local"]);

    // Another client can't see or confirm it.
    expect((await call("tok-test", "GET", `/api/claims/${id}`)).status).toBe(404);
    expect((await call("tok-test", "POST", `/api/claims/${id}/confirm`, { keputusan: "SETUJU", jenis: "TUKAR_BARANG", komentar: "x" })).status).toBe(404);
    expect((await call("tok-test", "GET", "/api/claims")).data.items).toHaveLength(0);
    // The owning client must pick a type.
    expect((await call("tok-tata", "POST", `/api/claims/${id}/confirm`, { keputusan: "SETUJU", komentar: "ok" })).status).toBe(400);
    const conf = await call("tok-tata", "POST", `/api/claims/${id}/confirm`, { keputusan: "SETUJU", jenis: "GANTI_BARANG_RUSAK", komentar: "Setuju diganti." });
    expect(conf.data).toMatchObject({ status: "GMS_PROSES", jenis: "GANTI_BARANG_RUSAK" });
    expect(emails[2].toList).toEqual(["claim@gms.test"]);
    // A client can't review on GMS's behalf.
    expect((await call("tok-tata", "POST", `/api/claims/${id}/review`, { aksi: "SELESAI", komentar: "x" })).status).toBe(403);

    expect((await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "SELESAI", komentar: "Barang pengganti dikirim." })).data.status).toBe("SELESAI");

    const ext = await call(t, "GET", `/api/ext/claims/${id}`);
    expect(ext.data.timeline.map((e: { status: string }) => e.status)).toEqual(["DIAJUKAN", "DIREVIEW_GMS", "MENUNGGU_CLIENT", "GMS_PROSES", "SELESAI"]);
    // Internal GMS/client comments aren't shown to the external user.
    expect(ext.data.timeline.filter((e: { komentar: string | null }) => e.komentar)).toHaveLength(1);
    expect(ext.data.fotoBarang).toHaveLength(2);
    expect(ext.data.suratJalan).toHaveLength(1);

    const staff = await call("tok-admin", "GET", `/api/claims/${id}`);
    expect(staff.data.events).toHaveLength(5);
    expect(staff.data.pengaju).toMatchObject({ email: "andi@mail.com" });
    const client = await call("tok-tata", "GET", `/api/claims/${id}`);
    expect(client.data.pengaju).toEqual({ nama: "Andi" });
  });

  it("lets GMS reject, and the client reject", async () => {
    const t = await register("Andi", { email: "andi@mail.com" });
    const a = (await call(t, "POST", "/api/ext/claims", claimForm("TATA0001"))).data.id;
    expect((await call("tok-admin", "POST", `/api/claims/${a}/review`, { aksi: "TOLAK" })).status).toBe(400); // comment required
    expect((await call("tok-admin", "POST", `/api/claims/${a}/review`, { aksi: "TOLAK", komentar: "Foto tidak jelas." })).data.status).toBe("DITOLAK");
    const b = (await call(t, "POST", "/api/ext/claims", claimForm("TATA0001"))).data.id;
    await call("tok-admin", "POST", `/api/claims/${b}/review`, { aksi: "TERUSKAN_KE_CLIENT", komentar: "cek" });
    expect((await call("tok-tata", "POST", `/api/claims/${b}/confirm`, { keputusan: "TOLAK", komentar: "Bukan kerusakan saat kirim." })).data.status).toBe("DITOLAK");
  });

  it("claims on AWBs without a client are processed by GMS directly", async () => {
    const t = await register("Andi", { email: "andi@mail.com" });
    const id = (await call(t, "POST", "/api/ext/claims", claimForm("NOCLIENT1"))).data.id;
    expect((await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "TERUSKAN_KE_CLIENT", komentar: "x" })).status).toBe(422);
    expect((await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "PROSES", komentar: "ok" })).status).toBe(400); // no type yet
    expect((await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "PROSES", jenis: "TUKAR_BARANG", komentar: "ok" })).data.status).toBe("GMS_PROSES");
  });

  it("an external user only sees their own claims", async () => {
    const a = await register("Andi", { email: "andi@mail.com" });
    const b = await register("Budi", { email: "budi@mail.com" });
    const id = (await call(a, "POST", "/api/ext/claims", claimForm("TATA0001"))).data.id;
    expect((await call(b, "GET", `/api/ext/claims/${id}`)).status).toBe(404);
    expect((await call(b, "GET", "/api/ext/claims")).data.items).toHaveLength(0);
  });

  it("only Superadmin sets the claim notification email", async () => {
    db.prepare(`UPDATE users SET role = 'Superadmin' WHERE id = 'u-admin'`).run();
    expect((await call("tok-admin", "PATCH", "/api/settings", { claimNotificationEmail: "a@gms.id, bukan-email" })).status).toBe(400);
    expect((await call("tok-admin", "PATCH", "/api/settings", { claimNotificationEmail: "ops@gms.id; cs@gms.id" })).status).toBe(200);
    expect((await call("tok-admin", "GET", "/api/settings")).data.claimNotificationEmail).toBe("ops@gms.id, cs@gms.id");
    db.prepare(`UPDATE users SET role = 'Admin' WHERE id = 'u-admin'`).run();
    expect((await call("tok-admin", "PATCH", "/api/settings", { claimNotificationEmail: "x@gms.id" })).status).toBe(403);
  });
});

describe("claim email setting visibility", () => {
  it("is hidden from client accounts", async () => {
    expect((await call("tok-tata", "GET", "/api/settings")).data.claimNotificationEmail).toBeUndefined();
    expect((await call("tok-admin", "GET", "/api/settings")).data.claimNotificationEmail).toBe("claim@gms.test");
  });
});
