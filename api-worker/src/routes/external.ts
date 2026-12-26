// External User accounts for the gms-mobile app: sign up (email or phone), sign in (password or
// Google), profile, photo, password, self-delete. Plus the admin view of those profiles.
import type { Router } from "../router";
import type { Ctx } from "../types";
import { ok, Errors, HttpError } from "../http";
import { parseJsonBody, reqString, reqEmail, optString } from "../validate";
import { postSendReport } from "../reportEmail";
import { escapeHtml } from "../claimEmail";
import type { Env } from "../types";
import { hashPassword, verifyPassword, newId, sha256Hex } from "../crypto";
import { requirePermission } from "../authMiddleware";
import { requireExternal, createExternalSession, revokeCurrentExternalSession, normalizePhone } from "../externalAuth";
import { verifyGoogleIdToken } from "../googleAuth";
import { clientIp, rateLimit } from "../captcha";
import { putObject, deleteObject, presignGet, validateUpload } from "../storage";
import { writeAuditLog } from "../audit";
import { forgetDevicesStmt } from "../appNotify";
import { parsePagination, pageMeta, likeTerm } from "../pagination";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WINDOW_10M = 10 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;
const RESET_MAX_ATTEMPTS = 5;
const EXT_BY_MIME: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

interface ExternalRow {
  id: string;
  nama: string;
  email: string | null;
  telepon: string | null;
  password_hash: string | null;
  google_sub: string | null;
  alamat: string | null;
  foto_object_key: string | null;
  aktif: number;
  created_at: string;
  last_login_at: string | null;
}

function readEmail(body: Record<string, unknown>, field: string): string | undefined {
  const v = optString(body, field);
  if (v === undefined) return undefined;
  if (!EMAIL_RE.test(v) || v.length > 120) throw Errors.badRequest("Email tidak valid.");
  return v.toLowerCase();
}

function readPhone(body: Record<string, unknown>, field: string): string | undefined {
  const v = optString(body, field);
  if (v === undefined) return undefined;
  const p = normalizePhone(v);
  if (!p) throw Errors.badRequest("Nomor HP tidak valid. Contoh: 081234567890.");
  return p;
}

function readNewPassword(body: Record<string, unknown>, field: string): string {
  const v = body[field];
  if (typeof v !== "string" || v.length < 8) throw Errors.badRequest("Password minimal 8 karakter.");
  if (v.length > 128) throw Errors.badRequest("Password maksimal 128 karakter.");
  return v;
}

function randomDigits(n: number): string {
  let out = "";
  while (out.length < n) {
    // 250 = largest multiple of 10 in a byte: every digit stays equally likely.
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 250 && out.length < n) out += String(b % 10);
  }
  return out;
}

async function emailResetCode(env: Env, email: string, nama: string, code: string): Promise<void> {
  const res = await postSendReport(env, {
    to: email,
    toList: [email],
    subject: "Kode atur ulang kata sandi GMS",
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a">
<p>Halo ${escapeHtml(nama)},</p>
<p>Masukkan kode ini di aplikasi GMS untuk membuat kata sandi baru:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:6px;color:#0b2553;margin:16px 0">${code}</p>
<p>Kode berlaku 15 menit. Abaikan email ini kalau Anda tidak memintanya, dan jangan berikan kodenya kepada siapa pun.</p>
</div>`,
  });
  if (!res.ok) console.error(JSON.stringify({ module: "ExternalAuth", event: "reset_email_failed", error: res.error }));
}

async function publicProfile(ctx: Ctx, row: ExternalRow) {
  return {
    id: row.id,
    nama: row.nama,
    email: row.email,
    telepon: row.telepon,
    alamat: row.alamat,
    fotoUrl: row.foto_object_key ? await presignGet(ctx.env, row.foto_object_key) : null,
    hasPassword: !!row.password_hash,
    googleLinked: !!row.google_sub,
    createdAt: row.created_at,
  };
}

async function loadRow(ctx: Ctx, id: string): Promise<ExternalRow> {
  const row = await ctx.env.DB.prepare(`SELECT * FROM external_users WHERE id = ? AND deleted_at IS NULL`).bind(id).first<ExternalRow>();
  if (!row) throw Errors.unauthenticated();
  return row;
}

async function taken(ctx: Ctx, column: "email" | "telepon", value: string, exceptId = ""): Promise<boolean> {
  const row = await ctx.env.DB.prepare(`SELECT 1 FROM external_users WHERE ${column} = ? AND deleted_at IS NULL AND id != ?`)
    .bind(value, exceptId)
    .first();
  return !!row;
}

async function signedIn(ctx: Ctx, row: ExternalRow, status = 200) {
  const session = await createExternalSession(ctx, row.id);
  return ok({ ...session, user: await publicProfile(ctx, row) }, {}, status);
}

export function registerExternalRoutes(router: Router) {
  // ---------- Sign up / sign in ----------
  router.post("/api/ext/auth/register", async (ctx) => {
    await rateLimit(ctx.env, `ext-register:${clientIp(ctx)}`, 10, HOUR, "Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.");
    const body = await parseJsonBody(ctx.request);
    const nama = reqString(body, "nama", { max: 100 });
    const email = readEmail(body, "email");
    const telepon = readPhone(body, "telepon");
    if (!email && !telepon) throw Errors.badRequest("Isi email atau nomor HP.");
    const password = readNewPassword(body, "password");
    if (email && (await taken(ctx, "email", email))) throw Errors.conflict("Email sudah terdaftar. Silakan masuk.");
    if (telepon && (await taken(ctx, "telepon", telepon))) throw Errors.conflict("Nomor HP sudah terdaftar. Silakan masuk.");

    const now = new Date().toISOString();
    const id = newId();
    await ctx.env.DB.prepare(
      `INSERT INTO external_users (id, nama, email, telepon, password_hash, aktif, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(id, nama, email ?? null, telepon ?? null, await hashPassword(password), now, now)
      .run();
    return signedIn(ctx, await loadRow(ctx, id), 201);
  });

  router.post("/api/ext/auth/login", async (ctx) => {
    const body = await parseJsonBody(ctx.request);
    const identifier = reqString(body, "identifier", { max: 120 });
    const password = reqString(body, "password", { max: 128 });
    const isEmail = identifier.includes("@");
    const key = isEmail ? identifier.toLowerCase() : normalizePhone(identifier);
    await rateLimit(ctx.env, `ext-login:${clientIp(ctx)}`, 30, WINDOW_10M, "Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.");
    if (key) await rateLimit(ctx.env, `ext-login-id:${key}`, 8, WINDOW_10M, "Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.");

    const row = key
      ? await ctx.env.DB.prepare(`SELECT * FROM external_users WHERE ${isEmail ? "email" : "telepon"} = ? AND deleted_at IS NULL`).bind(key).first<ExternalRow>()
      : null;
    const valid = row?.password_hash ? await verifyPassword(password, row.password_hash) : false;
    if (!row || !valid) throw new HttpError(401, "BAD_CREDENTIALS", "Email/nomor HP atau password salah.");
    if (row.aktif !== 1) throw Errors.forbidden("Akun Anda dinonaktifkan. Hubungi admin GMS.");
    return signedIn(ctx, row);
  });

  router.post("/api/ext/auth/google", async (ctx) => {
    await rateLimit(ctx.env, `ext-google:${clientIp(ctx)}`, 30, WINDOW_10M, "Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.");
    const body = await parseJsonBody(ctx.request);
    const idToken = reqString(body, "idToken", { max: 4096 });
    const g = await verifyGoogleIdToken(ctx.env, idToken);
    const now = new Date().toISOString();

    let row = await ctx.env.DB.prepare(`SELECT * FROM external_users WHERE google_sub = ? AND deleted_at IS NULL`).bind(g.sub).first<ExternalRow>();
    if (!row) {
      const byEmail = await ctx.env.DB.prepare(`SELECT * FROM external_users WHERE email = ? AND deleted_at IS NULL`).bind(g.email).first<ExternalRow>();
      if (byEmail) {
        if (byEmail.google_sub) throw Errors.conflict("Email ini sudah terhubung ke akun Google lain.");
        // Google has verified the mailbox owner. Emails typed at sign-up are not verified, so whoever
        // registered it with a password may not own it: the password and old sessions are dropped and
        // the account continues with Google sign-in (a password can be set again from the profile).
        await ctx.env.DB.batch([
          ctx.env.DB.prepare(`UPDATE external_users SET google_sub = ?, password_hash = NULL, updated_at = ? WHERE id = ?`).bind(g.sub, now, byEmail.id),
          ctx.env.DB.prepare(`UPDATE external_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).bind(now, byEmail.id),
          forgetDevicesStmt(ctx.env, { type: "EXTERNAL", id: byEmail.id }),
        ]);
        row = await loadRow(ctx, byEmail.id);
      } else {
        const id = newId();
        await ctx.env.DB.prepare(
          `INSERT INTO external_users (id, nama, email, google_sub, aktif, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`,
        )
          .bind(id, g.nama.slice(0, 100), g.email, g.sub, now, now)
          .run();
        row = await loadRow(ctx, id);
      }
    }
    if (row.aktif !== 1) throw Errors.forbidden("Akun Anda dinonaktifkan. Hubungi admin GMS.");
    return signedIn(ctx, row);
  });

  // Forgot password, step 1: email a 6-digit code. The answer is the same whether or not the account exists.
  router.post("/api/ext/auth/forgot-password", async (ctx) => {
    const email = reqEmail(await parseJsonBody(ctx.request), "email");
    await rateLimit(ctx.env, `ext-forgot:${clientIp(ctx)}`, 10, HOUR, "Terlalu banyak permintaan kode. Coba lagi nanti.");
    await rateLimit(ctx.env, `ext-forgot-id:${email}`, 3, HOUR, "Kode sudah dikirim beberapa kali. Coba lagi dalam satu jam.");
    const row = await ctx.env.DB.prepare(`SELECT id, nama FROM external_users WHERE email = ? AND aktif = 1 AND deleted_at IS NULL`).bind(email).first<{ id: string; nama: string }>();
    if (row) {
      const code = randomDigits(6);
      await ctx.env.DB.prepare(
        `INSERT INTO external_password_resets (user_id, code_hash, attempts, expires_at) VALUES (?, ?, 0, ?)
         ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at`,
      )
        .bind(row.id, await sha256Hex(`${row.id}:${code}`), new Date(Date.now() + RESET_TTL_MS).toISOString())
        .run();
      // Sent after the answer, so the response time doesn't tell whether the account exists.
      const job = emailResetCode(ctx.env, email, row.nama, code);
      if (ctx.waitUntil) ctx.waitUntil(job);
      else await job;
    }
    return ok({ sent: true });
  });

  // Step 2: code + new password. A right code also proves the mailbox, so every old session is signed out.
  router.post("/api/ext/auth/reset-password", async (ctx) => {
    const body = await parseJsonBody(ctx.request);
    const email = reqEmail(body, "email");
    const code = reqString(body, "code", { max: 10 }).replace(/\s/g, "");
    const newPassword = readNewPassword(body, "newPassword");
    await rateLimit(ctx.env, `ext-reset:${clientIp(ctx)}`, 30, HOUR, "Terlalu banyak percobaan. Coba lagi nanti.");
    const invalid = () => Errors.badRequest("Kode salah atau sudah kedaluwarsa. Minta kode baru bila perlu.");
    const now = new Date().toISOString();
    // Count the attempt first and atomically, so parallel guesses can't get past the limit.
    const reset = await ctx.env.DB.prepare(
      `UPDATE external_password_resets SET attempts = attempts + 1
       WHERE user_id = (SELECT id FROM external_users WHERE email = ? AND aktif = 1 AND deleted_at IS NULL) AND expires_at > ? AND attempts < ?
       RETURNING user_id, code_hash`,
    )
      .bind(email, now, RESET_MAX_ATTEMPTS)
      .first<{ user_id: string; code_hash: string }>();
    if (!reset || reset.code_hash !== (await sha256Hex(`${reset.user_id}:${code}`))) throw invalid();
    const used = await ctx.env.DB.prepare(`DELETE FROM external_password_resets WHERE user_id = ? AND code_hash = ?`).bind(reset.user_id, reset.code_hash).run();
    if (!used.meta?.changes) throw invalid();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(`UPDATE external_users SET password_hash = ?, updated_at = ? WHERE id = ?`).bind(await hashPassword(newPassword), now, reset.user_id),
      ctx.env.DB.prepare(`UPDATE external_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).bind(now, reset.user_id),
      forgetDevicesStmt(ctx.env, { type: "EXTERNAL", id: reset.user_id }),
    ]);
    return signedIn(ctx, await loadRow(ctx, reset.user_id));
  });

  router.post("/api/ext/auth/logout", async (ctx) => {
    await requireExternal(ctx);
    await revokeCurrentExternalSession(ctx);
    return ok({ loggedOut: true });
  });

  // ---------- Profile ----------
  router.get("/api/ext/me", async (ctx) => {
    const me = await requireExternal(ctx);
    return ok(await publicProfile(ctx, await loadRow(ctx, me.id)));
  });

  router.patch("/api/ext/me", async (ctx) => {
    const me = await requireExternal(ctx);
    const row = await loadRow(ctx, me.id);
    const body = await parseJsonBody(ctx.request);
    const nama = body.nama !== undefined ? reqString(body, "nama", { max: 100 }) : row.nama;
    const alamat = body.alamat !== undefined ? (optString(body, "alamat") ?? null) : row.alamat;
    if (alamat && alamat.length > 300) throw Errors.badRequest("Alamat maksimal 300 karakter.");
    const telepon = body.telepon !== undefined ? (readPhone(body, "telepon") ?? null) : row.telepon;
    let email = row.email;
    if (body.email !== undefined) {
      const next = readEmail(body, "email") ?? null;
      // A Google-linked account keeps the Google email (it identifies the account).
      if (row.google_sub && next !== row.email) throw Errors.badRequest("Email akun Google tidak bisa diubah.");
      email = next;
    }
    if (!email && !telepon) throw Errors.badRequest("Akun harus punya email atau nomor HP.");
    if (email && email !== row.email && (await taken(ctx, "email", email, me.id))) throw Errors.conflict("Email sudah dipakai akun lain.");
    if (telepon && telepon !== row.telepon && (await taken(ctx, "telepon", telepon, me.id))) throw Errors.conflict("Nomor HP sudah dipakai akun lain.");

    await ctx.env.DB.prepare(`UPDATE external_users SET nama = ?, email = ?, telepon = ?, alamat = ?, updated_at = ? WHERE id = ?`)
      .bind(nama, email, telepon, alamat, new Date().toISOString(), me.id)
      .run();
    return ok(await publicProfile(ctx, await loadRow(ctx, me.id)));
  });

  router.post("/api/ext/me/foto", async (ctx) => {
    const me = await requireExternal(ctx);
    await rateLimit(ctx.env, `ext-foto:${me.id}`, 20, HOUR);
    const form = await ctx.request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw Errors.badRequest('Field "file" wajib diisi.');
    const buffer = await file.arrayBuffer();
    const mime = validateUpload(file.type, buffer.byteLength, buffer);
    const key = `external_avatar/${me.id}/${newId()}.${EXT_BY_MIME[mime] ?? "jpg"}`;
    await putObject(ctx.env, key, buffer, mime);
    const row = await loadRow(ctx, me.id);
    await ctx.env.DB.prepare(`UPDATE external_users SET foto_object_key = ?, updated_at = ? WHERE id = ?`).bind(key, new Date().toISOString(), me.id).run();
    if (row.foto_object_key) await deleteObject(ctx.env, row.foto_object_key).catch(() => {});
    return ok(await publicProfile(ctx, await loadRow(ctx, me.id)));
  });

  router.post("/api/ext/me/change-password", async (ctx) => {
    const me = await requireExternal(ctx);
    await rateLimit(ctx.env, `ext-chpw:${me.id}`, 10, WINDOW_10M);
    const row = await loadRow(ctx, me.id);
    const body = await parseJsonBody(ctx.request);
    const newPassword = readNewPassword(body, "newPassword");
    // Google-only accounts have no password yet: they may set one without a current password.
    if (row.password_hash) {
      const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
      if (!(await verifyPassword(current, row.password_hash))) throw Errors.unauthenticated("Password saat ini salah.");
    }
    const now = new Date().toISOString();
    const token = ctx.request.headers.get("Authorization")!.slice("Bearer ".length).trim();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(`UPDATE external_users SET password_hash = ?, updated_at = ? WHERE id = ?`).bind(await hashPassword(newPassword), now, me.id),
      // Sign out every other device; this one stays signed in.
      ctx.env.DB.prepare(`UPDATE external_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND token_hash != ?`).bind(now, me.id, await sha256Hex(token)),
      forgetDevicesStmt(ctx.env, { type: "EXTERNAL", id: me.id }),
    ]);
    return ok({ changed: true });
  });

  // Self-delete (required by Google Play for apps with sign-up). Personal data is wiped; claims stay
  // for GMS/client records but no longer point to a person.
  router.delete("/api/ext/me", async (ctx) => {
    const me = await requireExternal(ctx);
    const row = await loadRow(ctx, me.id);
    const body = await parseJsonBody(ctx.request).catch(() => ({}) as Record<string, unknown>);
    if (row.password_hash) {
      const pw = typeof body.password === "string" ? body.password : "";
      if (!(await verifyPassword(pw, row.password_hash))) throw Errors.unauthenticated("Password salah.");
    }
    const now = new Date().toISOString();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(
        `UPDATE external_users SET nama = 'Akun dihapus', email = NULL, telepon = NULL, password_hash = NULL, google_sub = NULL,
           alamat = NULL, foto_object_key = NULL, aktif = 0, deleted_at = ?, updated_at = ? WHERE id = ?`,
      ).bind(now, now, me.id),
      ctx.env.DB.prepare(`UPDATE external_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).bind(now, me.id),
      forgetDevicesStmt(ctx.env, { type: "EXTERNAL", id: me.id }),
      ctx.env.DB.prepare(`DELETE FROM external_password_resets WHERE user_id = ?`).bind(me.id),
      // Nobody is left to receive an unconfirmed pickup; confirmed ones stay for GMS to finish.
      ctx.env.DB.prepare(`UPDATE pickup_requests SET status = 'DIBATALKAN', updated_at = ? WHERE external_user_id = ? AND status = 'DIAJUKAN'`).bind(now, me.id),
      ctx.env.DB.prepare(`DELETE FROM app_notifications WHERE owner_type = 'EXTERNAL' AND owner_id = ?`).bind(me.id),
    ]);
    if (row.foto_object_key) await deleteObject(ctx.env, row.foto_object_key).catch(() => {});
    return ok({ deleted: true });
  });

  // ---------- Admin GMS: view External User profiles ----------
  router.get("/api/external-users", async (ctx) => {
    requirePermission(ctx, "external_users.view");
    const url = new URL(ctx.request.url);
    const { page, limit, offset } = parsePagination(url);
    const q = url.searchParams.get("q")?.trim() ?? "";
    const where = ["u.deleted_at IS NULL"];
    const params: string[] = [];
    if (q) {
      where.push(`(u.nama LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.telepon LIKE ? ESCAPE '\\')`);
      params.push(likeTerm(q), likeTerm(q.toLowerCase()), likeTerm(normalizePhone(q) ?? q));
    }
    const w = where.join(" AND ");
    const total = (await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM external_users u WHERE ${w}`).bind(...params).first<{ n: number }>())?.n ?? 0;
    const rows = await ctx.env.DB.prepare(
      `SELECT u.id, u.nama, u.email, u.telepon, u.alamat, u.google_sub IS NOT NULL AS googleLinked, u.created_at AS createdAt,
              u.last_login_at AS lastLoginAt, (SELECT COUNT(*) FROM claims c WHERE c.external_user_id = u.id) AS jumlahClaim
       FROM external_users u WHERE ${w} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    )
      .bind(...params, limit, offset)
      .all();
    return ok({ items: rows.results ?? [], meta: pageMeta(page, limit, total) });
  });

  router.get("/api/external-users/:id", async (ctx, params) => {
    const actor = requirePermission(ctx, "external_users.view");
    const row = await ctx.env.DB.prepare(`SELECT * FROM external_users WHERE id = ? AND deleted_at IS NULL`).bind(params.id).first<ExternalRow>();
    if (!row) throw Errors.notFound("Pengguna external tidak ditemukan.");
    const claims = await ctx.env.DB.prepare(
      `SELECT id, nomor, awb, jenis, status, created_at AS createdAt, updated_at AS updatedAt FROM claims WHERE external_user_id = ? ORDER BY created_at DESC LIMIT 50`,
    )
      .bind(row.id)
      .all();
    await writeAuditLog(ctx.env, actor, {
      action: "VIEW_EXTERNAL_USER",
      actionLabel: "VIEW EXTERNAL USER",
      module: "Pengguna External",
      description: `${actor.nama} membuka profil pengguna external ${row.nama}.`,
    });
    const { hasPassword: _h, ...profile } = await publicProfile(ctx, row);
    return ok({ ...profile, lastLoginAt: row.last_login_at, claims: claims.results ?? [] });
  });

  // For accounts that can't use the emailed code (no email). CS checks who is asking first, then passes the
  // temporary password on; it is shown once and never stored or logged.
  router.post("/api/external-users/:id/reset-password", async (ctx, params) => {
    const actor = requirePermission(ctx, "external_users.reset_password");
    const row = await ctx.env.DB.prepare(`SELECT * FROM external_users WHERE id = ? AND deleted_at IS NULL`).bind(params.id).first<ExternalRow>();
    if (!row) throw Errors.notFound("Pengguna external tidak ditemukan.");
    const password = `gms-${randomDigits(8)}`;
    const now = new Date().toISOString();
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(`UPDATE external_users SET password_hash = ?, updated_at = ? WHERE id = ?`).bind(await hashPassword(password), now, row.id),
      ctx.env.DB.prepare(`UPDATE external_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).bind(now, row.id),
      ctx.env.DB.prepare(`DELETE FROM external_password_resets WHERE user_id = ?`).bind(row.id),
      forgetDevicesStmt(ctx.env, { type: "EXTERNAL", id: row.id }),
    ]);
    await writeAuditLog(ctx.env, actor, {
      action: "RESET_EXTERNAL_PASSWORD",
      actionLabel: "RESET EXTERNAL PASSWORD",
      module: "Pengguna External",
      description: `${actor.nama} mereset kata sandi pengguna external ${row.nama}.`,
    });
    return ok({ password });
  });
}
