// Integration test: Request Pickup, the app inbox and push (Firebase) on the real worker and an in-memory D1.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { sha256Hex } from "../src/crypto";
import { resetFcmTokenCache } from "../src/fcm";
import { createFakeD1 } from "./fakeD1";
import type { Env } from "../src/types";

const now = "2026-12-21T10:00:00.000Z";
let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];
let emails: { toList: string[]; subject: string; html: string }[] = [];
let pushes: { fid: string; notification: { title: string; body: string }; data: Record<string, string> }[] = [];
let serviceAccount = "";
let oauthCalls = 0;
const PHONE = "phone-aaaaaaaaaaaaaaaa";
const GONE = "gone-aaaaaaaaaaaaaaaaa";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3, 4]);
/** Tomorrow in WIB, so the schedule is always in the future. */
const besok = () => new Date(Date.now() + 31 * 3600_000).toISOString().slice(0, 10);

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const form = body instanceof FormData;
  const res = await worker.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !form ? { "Content-Type": "application/json" } : {}) },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
  const json = (await res.json()) as { data?: any; error?: { code: string; message: string } };
  return { status: res.status, data: json.data, error: json.error };
}

async function register(nama: string, email: string) {
  return (await call(null, "POST", "/api/ext/auth/register", { nama, email, password: "rahasia123" })).data.token as string;
}

const pickup = (extra: Record<string, unknown> = {}) => ({
  picNama: "Andi",
  picTelepon: "0812-3456-7890",
  alamatJemput: "Jl. Raya Bekasi Km. 21",
  kotaJemput: "Jakarta Timur",
  penerimaNama: "Budi",
  penerimaTelepon: "031 555 1234",
  alamatTujuan: "Jl. Darmo 1",
  kotaTujuan: "Surabaya",
  tanggalJemput: besok(),
  jamJemput: "09:30",
  jumlahKoli: 3,
  beratKg: 12.5,
  kemasan: "BOX",
  deskripsiBarang: "Elektronik",
  biayaOleh: "PENGIRIM",
  ...extra,
});

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const keys = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pem = Buffer.from((await crypto.subtle.exportKey("pkcs8", keys.privateKey)) as ArrayBuffer).toString("base64").replace(/(.{64})/g, "$1\n");
  serviceAccount = JSON.stringify({ project_id: "gms-test", client_email: "push@gms-test.iam", private_key: `-----BEGIN PRIVATE KEY-----\n${pem}\n-----END PRIVATE KEY-----\n` });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://oauth2.googleapis.com/token") {
        oauthCalls++;
        const jwt = new URLSearchParams(String(init?.body)).get("assertion")!;
        const [h, p, s] = jwt.split(".");
        const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", keys.publicKey, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${p}`));
        return valid ? Response.json({ access_token: "google-token", expires_in: 3600 }) : new Response("", { status: 401 });
      }
      if (url === "https://fcm.googleapis.com/v1/projects/gms-test/messages:send") {
        const { message } = JSON.parse(String(init?.body));
        if (message.fid === GONE) return Response.json({ error: { details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 });
        pushes.push(message);
        return Response.json({ name: "ok" });
      }
      if (url.endsWith("/send-report")) {
        emails.push(JSON.parse(String(init?.body)));
        return Response.json({ ok: true });
      }
      return new Response("", { status: 200 }); // MinIO
    }),
  );
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  const fake = createFakeD1(new URL("../migrations", import.meta.url).pathname);
  db = fake.db;
  emails = [];
  pushes = [];
  oauthCalls = 0;
  resetFcmTokenCache();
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
    FCM_SERVICE_ACCOUNT: serviceAccount,
    GOOGLE_CLIENT_IDS: "web.apps.googleusercontent.com, android.apps.googleusercontent.com",
  };
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  run(`INSERT INTO clients (customer_id, nama, aktif, created_at) VALUES ('TATA', 'PT TATA', 1, ?)`, now);
  for (const [id, role, cid] of [["admin", "Admin", null], ["tata", "Client", "TATA"], ["viewer", "Viewer", null]] as const) {
    run(`INSERT INTO users (id, nama, email, password_hash, role, aktif, created_at, updated_at, customer_id) VALUES (?, ?, ?, 'x', ?, 1, ?, ?, ?)`, `u-${id}`, `User ${id}`, `${id}@test.local`, role, now, now, cid);
    run(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, '2099-01-01T00:00:00.000Z')`, `s-${id}`, `u-${id}`, await sha256Hex(`tok-${id}`), now);
  }
  run(
    `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
       alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at, customer_id)
     VALUES ('TATA0001', '2026-12-20', '10:00', 'Dalam Persiapan', 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'FTL', 1, 1, ?, ?, 'TATA')`,
    now, now,
  );
  run(`INSERT INTO settings (key, value, updated_at) VALUES ('claim_notification_email', 'ops@gms.test', ?)`, now);
});

describe("request pickup", () => {
  it("goes from request to a trackable AWB, telling both sides", async () => {
    const t = await register("Andi", "andi@mail.com");
    const made = await call(t, "POST", "/api/ext/pickups", pickup({ asuransi: true, nilaiBarang: 5_000_000, packingKayu: true, deskripsiBarang: "<b>TV</b>" }));
    expect(made.status).toBe(201);
    expect(made.data).toMatchObject({ status: "DIAJUKAN", picTelepon: "6281234567890", penerimaTelepon: "62315551234", asuransi: true, nilaiBarang: 5_000_000, packingKayu: true, awb: null });
    expect(made.data.nomor).toMatch(/^PKP-\d{4}-00001$/);
    expect(emails[0].toList).toEqual(["ops@gms.test"]);
    expect(emails[0].html).toContain("&lt;b&gt;TV&lt;/b&gt;");
    expect((await call("tok-admin", "GET", "/api/app/notifications")).data).toMatchObject({ unread: 1, items: [{ linkType: "PICKUP", linkId: made.data.id }] });

    const id = made.data.id;
    const list = await call("tok-admin", "GET", "/api/pickups?status=DIAJUKAN&q=surabaya");
    expect(list.data).toMatchObject({ counts: { DIAJUKAN: 1 }, meta: { total: 1 }, items: [{ pemohonNama: "Andi" }] });

    // Not confirmed yet: it can't be collected.
    expect((await call("tok-admin", "POST", `/api/pickups/${id}/review`, { aksi: "DIJEMPUT", awb: "TATA0001" })).status).toBe(422);
    const ok = await call("tok-admin", "POST", `/api/pickups/${id}/review`, { aksi: "KONFIRMASI", tanggalJemput: besok(), jamJemput: "13:00", pesan: "Siapkan barang ya." });
    expect(ok.data).toMatchObject({ status: "DIKONFIRMASI", jamJemput: "13:00" });
    expect((await call(t, "POST", `/api/ext/pickups/${id}/cancel`)).status).toBe(422);

    expect((await call("tok-admin", "POST", `/api/pickups/${id}/review`, { aksi: "DIJEMPUT", awb: "SALAH" })).status).toBe(400);
    expect((await call("tok-admin", "POST", `/api/pickups/${id}/review`, { aksi: "DIJEMPUT", awb: "tata0001" })).data.awb).toBe("TATA0001");

    const mine = await call(t, "GET", `/api/ext/pickups/${id}`);
    expect(mine.data.timeline.map((e: { status: string }) => e.status)).toEqual(["DIAJUKAN", "DIKONFIRMASI", "DIJEMPUT"]);
    // The requester sees the message, but not which employee wrote it.
    expect(mine.data.timeline[1]).toMatchObject({ actorNama: "GMS", pesan: "Siapkan barang ya." });
    const inbox = await call(t, "GET", "/api/ext/notifications");
    expect(inbox.data.unread).toBe(2);
    expect(inbox.data.items.some((n: { isi: string }) => n.isi.includes("TATA0001"))).toBe(true);
    await call(t, "POST", "/api/ext/notifications/read-all");
    expect((await call(t, "GET", "/api/ext/notifications")).data.unread).toBe(0);
  });

  it("validates the form", async () => {
    const t = await register("Andi", "andi@mail.com");
    const bad: Record<string, unknown>[] = [
      { alamatJemput: "" },
      { picTelepon: "abc" },
      { tanggalJemput: "2020-01-01" },
      { tanggalJemput: "2027-02-31" },
      { tanggalJemput: "2099-01-01" },
      { jamJemput: "25:00" },
      { jumlahKoli: 0 },
      { jumlahKoli: 1.5 },
      { beratKg: -1 },
      { kemasan: "KARUNG" },
      { biayaOleh: "GMS" },
      { asuransi: true }, // value of the goods is required
    ];
    for (const extra of bad) expect((await call(t, "POST", "/api/ext/pickups", pickup(extra))).status, JSON.stringify(extra)).toBe(400);
    // Rejected forms don't count towards the daily limit.
    expect((await call(t, "POST", "/api/ext/pickups", pickup())).status).toBe(201);
  });

  it("keeps requests private and staff-only", async () => {
    const a = await register("Andi", "andi@mail.com");
    const b = await register("Budi", "budi@mail.com");
    const id = (await call(a, "POST", "/api/ext/pickups", pickup())).data.id;
    expect((await call(b, "GET", `/api/ext/pickups/${id}`)).status).toBe(404);
    expect((await call(b, "POST", `/api/ext/pickups/${id}/cancel`)).status).toBe(404);
    for (const tok of ["tok-tata", "tok-viewer"]) {
      expect((await call(tok, "GET", "/api/pickups")).status).toBe(403);
      expect((await call(tok, "POST", `/api/pickups/${id}/review`, { aksi: "KONFIRMASI" })).status).toBe(403);
    }
    expect((await call(a, "GET", "/api/pickups")).status).toBe(401);
    expect((await call("tok-admin", "GET", "/api/ext/pickups")).status).toBe(401);
  });

  it("can be cancelled by the requester or refused with a reason", async () => {
    const t = await register("Andi", "andi@mail.com");
    const a = (await call(t, "POST", "/api/ext/pickups", pickup())).data.id;
    expect((await call(t, "POST", `/api/ext/pickups/${a}/cancel`)).data.status).toBe("DIBATALKAN");
    expect((await call("tok-admin", "POST", `/api/pickups/${a}/review`, { aksi: "KONFIRMASI" })).status).toBe(422);
    const b = (await call(t, "POST", "/api/ext/pickups", pickup())).data;
    expect(b.nomor).toMatch(/-00002$/);
    expect((await call("tok-admin", "POST", `/api/pickups/${b.id}/review`, { aksi: "TOLAK" })).status).toBe(400);
    expect((await call("tok-admin", "POST", `/api/pickups/${b.id}/review`, { aksi: "TOLAK", pesan: "Di luar area." })).data.status).toBe("DITOLAK");
  });

  it("deleting the account cancels open requests and removes its inbox and phones", async () => {
    const t = await register("Andi", "andi@mail.com");
    const id = (await call(t, "POST", "/api/ext/pickups", pickup())).data.id;
    await call(t, "POST", "/api/ext/devices", { fid: PHONE });
    expect((await call(t, "DELETE", "/api/ext/me", { password: "rahasia123" })).status).toBe(200);
    expect((await call("tok-admin", "GET", `/api/pickups/${id}`)).data).toMatchObject({ status: "DIBATALKAN", pemohon: { nama: "Akun dihapus", dihapus: true } });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM push_devices`).get()).toEqual({ n: 0 });
  });
});

describe("push notifications", () => {
  it("reach the right phone, without internal comments, and drop uninstalled phones", async () => {
    const t = await register("Andi", "andi@mail.com");
    await call(t, "POST", "/api/ext/devices", { fid: PHONE });
    await call("tok-tata", "POST", "/api/app/devices", { fid: GONE });
    const f = new FormData();
    f.set("awb", "TATA0001");
    f.set("komentar", "Pecah");
    f.append("fotoBarang", new File([PNG], "a.png", { type: "image/png" }));
    f.append("suratJalan", new File([PNG], "b.png", { type: "image/png" }));
    const id = (await call(t, "POST", "/api/ext/claims", f)).data.id;
    expect((await call("tok-admin", "GET", "/api/app/notifications")).data.items[0]).toMatchObject({ judul: "Claim baru", linkType: "CLAIM", linkId: id });

    await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "TERUSKAN_KE_CLIENT", komentar: "RAHASIA internal" });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ fid: PHONE, data: { linkType: "CLAIM", linkId: id } });
    expect(pushes[0].notification.body).toContain("Menunggu Client");
    expect(JSON.stringify(pushes)).not.toContain("RAHASIA");
    expect((await call("tok-tata", "GET", "/api/app/notifications")).data.items[0].judul).toBe("Claim menunggu konfirmasi Anda");
    expect(db.prepare(`SELECT fid FROM push_devices`).all()).toEqual([{ fid: PHONE }]);
    expect(oauthCalls).toBe(1); // the Google token is reused

    // A comment that doesn't move the status isn't announced.
    await call("tok-admin", "POST", `/api/claims/${id}/review`, { aksi: "KOMENTAR", komentar: "catatan" });
    expect(pushes).toHaveLength(1);
  });

  it("a phone belongs to the last account that signed in on it, and only that account can remove it", async () => {
    const a = await register("Andi", "andi@mail.com");
    const b = await register("Budi", "budi@mail.com");
    await call(a, "POST", "/api/ext/devices", { fid: PHONE });
    await call(b, "POST", "/api/ext/devices", { fid: PHONE });
    const owner = () => db.prepare(`SELECT u.nama FROM push_devices d JOIN external_users u ON u.id = d.owner_id`).all();
    expect(owner()).toEqual([{ nama: "Budi" }]);
    await call(a, "POST", "/api/ext/devices/remove", { fid: PHONE });
    expect(owner()).toEqual([{ nama: "Budi" }]);
    await call(b, "POST", "/api/ext/devices/remove", { fid: PHONE });
    expect(owner()).toEqual([]);
    expect((await call(a, "POST", "/api/ext/devices", { fid: "pendek" })).status).toBe(400);
  });

  it("a Firebase or setup problem never fails the action", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    env.FCM_SERVICE_ACCOUNT = "bukan json";
    const t = await register("Andi", "andi@mail.com");
    await call("tok-admin", "POST", "/api/app/devices", { fid: PHONE });
    expect((await call(t, "POST", "/api/ext/pickups", pickup())).status).toBe(201);
    expect((await call("tok-admin", "GET", "/api/app/notifications")).data.unread).toBe(1);
  });
});

describe("forgot password", () => {
  const code = () => /letter-spacing[^>]*>(\d{6})</.exec(emails.at(-1)!.html)![1];

  it("sets a new password with the emailed code, once, and signs out old sessions", async () => {
    const old = await register("Andi", "andi@mail.com");
    expect((await call(null, "POST", "/api/ext/auth/forgot-password", { email: "Andi@mail.com" })).data).toEqual({ sent: true });
    expect(emails.at(-1)!.toList).toEqual(["andi@mail.com"]);
    const body = { email: "andi@mail.com", code: code(), newPassword: "sandibaru1" };
    expect((await call(null, "POST", "/api/ext/auth/reset-password", { ...body, newPassword: "x" })).status).toBe(400);
    const done = await call(null, "POST", "/api/ext/auth/reset-password", body);
    expect(done.status).toBe(200);
    expect((await call(done.data.token, "GET", "/api/ext/me")).status).toBe(200);
    expect((await call(old, "GET", "/api/ext/me")).status).toBe(401);
    expect((await call(null, "POST", "/api/ext/auth/reset-password", body)).status).toBe(400);
    expect((await call(null, "POST", "/api/ext/auth/login", { identifier: "andi@mail.com", password: "sandibaru1" })).status).toBe(200);
  });

  it("stops after 5 wrong codes, even for the right one, and expires", async () => {
    await register("Andi", "andi@mail.com");
    const attempt = (c: string) => call(null, "POST", "/api/ext/auth/reset-password", { email: "andi@mail.com", code: c, newPassword: "sandibaru1" });
    await call(null, "POST", "/api/ext/auth/forgot-password", { email: "andi@mail.com" });
    const wrong = code() === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await attempt(wrong)).status).toBe(400);
    expect((await attempt(code())).status).toBe(400);
    await call(null, "POST", "/api/ext/auth/forgot-password", { email: "andi@mail.com" });
    db.prepare(`UPDATE external_password_resets SET expires_at = '2020-01-01T00:00:00.000Z'`).run();
    expect((await attempt(code())).status).toBe(400);
  });

  it("answers the same for an unknown email, without sending anything", async () => {
    expect((await call(null, "POST", "/api/ext/auth/forgot-password", { email: "tidak@ada.com" })).data).toEqual({ sent: true });
    expect(emails).toHaveLength(0);
  });
});

describe("password reset by GMS staff", () => {
  it("gives a temporary password, signs out old sessions, and is staff-only", async () => {
    const t = await register("Andi", "andi@mail.com");
    const id = (await call(t, "GET", "/api/ext/me")).data.id;
    expect((await call("tok-tata", "POST", `/api/external-users/${id}/reset-password`)).status).toBe(403);
    const r = await call("tok-admin", "POST", `/api/external-users/${id}/reset-password`);
    expect(r.data.password).toMatch(/^gms-\d{8}$/);
    expect((await call(t, "GET", "/api/ext/me")).status).toBe(401);
    expect((await call(null, "POST", "/api/ext/auth/login", { identifier: "andi@mail.com", password: r.data.password })).status).toBe(200);
    // The password itself never reaches the audit log.
    expect(JSON.stringify(db.prepare(`SELECT * FROM audit_log`).all())).not.toContain(r.data.password);
  });
});

describe("app config and lists", () => {
  it("gives the app the web client ID and the oldest allowed build", async () => {
    env.APP_MIN_BUILD = "7";
    expect((await call(null, "GET", "/api/public/app-config")).data).toEqual({ googleServerClientId: "web.apps.googleusercontent.com", minBuild: 7 });
  });

  // The admin portal's list pages read `meta`; without it they show an error instead of the rows.
  it("claims and external users return paging as `meta`", async () => {
    await register("Andi", "andi@mail.com");
    expect((await call("tok-admin", "GET", "/api/claims")).data.meta).toMatchObject({ page: 1, total: 0 });
    expect((await call("tok-admin", "GET", "/api/external-users")).data.meta).toMatchObject({ page: 1, total: 1 });
  });
});
