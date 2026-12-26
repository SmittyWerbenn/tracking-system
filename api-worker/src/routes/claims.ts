// Claim module (damaged / exchanged goods).
//
// Flow: External User submits (DIAJUKAN, email to GMS) -> GMS reviews (DIREVIEW_GMS) and forwards with a
// comment (MENUNGGU_CLIENT, email to the client) -> the client comments, picks the claim type and confirms
// (GMS_PROSES, email to GMS) -> GMS finishes it (SELESAI). DITOLAK ends a claim early: GMS before
// forwarding it, or the client instead of confirming. Shipments without a client are processed by GMS directly.
import type { Router } from "../router";
import type { AuthedUser, Ctx } from "../types";
import { ok, Errors } from "../http";
import { parseJsonBody, reqString, reqEnum } from "../validate";
import { requirePermission } from "../authMiddleware";
import { requireExternal, type ExternalUser } from "../externalAuth";
import { isCustomerScoped, ownsCustomer, customerScopeSql } from "../clientScope";
import { newId } from "../crypto";
import { putObject, presignGet, validateUpload } from "../storage";
import { rateLimit } from "../captcha";
import { writeAuditLog } from "../audit";
import { parsePagination, pageMeta, likeTerm } from "../pagination";
import { CLAIM_STATUS_LABEL, emailGmsNewClaim, emailClientReview, emailGmsClientDecision } from "../claimEmail";
import { notifyClient, notifyExternal, notifyGms } from "../appNotify";

export const CLAIM_JENIS = ["TUKAR_BARANG", "GANTI_BARANG_RUSAK"] as const;
export const CLAIM_STATUSES = ["DIAJUKAN", "DIREVIEW_GMS", "MENUNGGU_CLIENT", "GMS_PROSES", "SELESAI", "DITOLAK"] as const;
type ClaimStatus = (typeof CLAIM_STATUSES)[number];

const MAX_FOTO = 5;
const MAX_SURAT_JALAN = 3;
const KOMENTAR_MAX = 500;
const DAY = 24 * 60 * 60 * 1000;
const EXT_BY_MIME: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export const CLAIM_SUBMITTED_MESSAGE =
  "Claim berhasil diajukan, mohon menunggu untuk diperiksa oleh tim GMS dan client, mohon kesediaan apabila kami membutuhkan verifikasi data tambahan";

interface ClaimRow {
  id: string;
  nomor: string;
  awb: string;
  customer_id: string | null;
  external_user_id: string;
  jenis: string | null;
  status: ClaimStatus;
  komentar: string;
  created_at: string;
  updated_at: string;
}

function readKomentar(body: Record<string, unknown>, field = "komentar"): string {
  return reqString(body, field, { max: KOMENTAR_MAX });
}

function readJenis(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !(CLAIM_JENIS as readonly string[]).includes(v)) {
    throw Errors.badRequest(`Jenis claim harus salah satu dari: ${CLAIM_JENIS.join(", ")}.`);
  }
  return v;
}

/** Next KLM-YYYY-NNNNN. The UNIQUE index on nomor guards a race; the caller retries once. */
async function nextNomor(ctx: Ctx, year: number): Promise<string> {
  const prefix = `KLM-${year}-`;
  const row = await ctx.env.DB.prepare(`SELECT nomor FROM claims WHERE nomor LIKE ? ORDER BY nomor DESC LIMIT 1`).bind(`${prefix}%`).first<{ nomor: string }>();
  const n = row ? Number(row.nomor.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(5, "0")}`;
}

async function fileUrls(ctx: Ctx, claimId: string) {
  const rows = await ctx.env.DB.prepare(`SELECT id, kind, object_key FROM claim_files WHERE claim_id = ? ORDER BY created_at, id`)
    .bind(claimId)
    .all<{ id: string; kind: string; object_key: string }>();
  const out: { fotoBarang: { id: string; url: string }[]; suratJalan: { id: string; url: string }[] } = { fotoBarang: [], suratJalan: [] };
  for (const r of rows.results ?? []) {
    const item = { id: r.id, url: await presignGet(ctx.env, r.object_key) };
    (r.kind === "SURAT_JALAN" ? out.suratJalan : out.fotoBarang).push(item);
  }
  return out;
}

async function events(ctx: Ctx, claimId: string) {
  const rows = await ctx.env.DB.prepare(
    `SELECT id, actor_type AS actorType, actor_nama AS actorNama, status_baru AS statusBaru, komentar, created_at AS createdAt
     FROM claim_events WHERE claim_id = ? ORDER BY created_at, id`,
  )
    .bind(claimId)
    .all<{ id: string; actorType: string; actorNama: string; statusBaru: string | null; komentar: string | null; createdAt: string }>();
  return rows.results ?? [];
}

function summary(c: ClaimRow) {
  return { id: c.id, nomor: c.nomor, awb: c.awb, jenis: c.jenis, status: c.status, komentar: c.komentar, createdAt: c.created_at, updatedAt: c.updated_at };
}

/** Moves a claim only if it is still in one of `from` (no lost update between two reviewers). */
async function transition(
  ctx: Ctx,
  claim: ClaimRow,
  from: ClaimStatus[],
  to: ClaimStatus,
  actor: { type: "EXTERNAL" | "GMS" | "CLIENT"; id: string; nama: string },
  komentar: string | null,
  jenis?: string | null,
) {
  if (!from.includes(claim.status)) {
    throw Errors.unprocessable(`Claim berstatus ${claim.status}, aksi ini tidak bisa dilakukan.`);
  }
  const now = new Date().toISOString();
  const setJenis = jenis !== undefined;
  const res = await ctx.env.DB.prepare(
    `UPDATE claims SET status = ?, ${setJenis ? "jenis = ?, " : ""}updated_at = ? WHERE id = ? AND status IN (${from.map(() => "?").join(", ")})`,
  )
    .bind(to, ...(setJenis ? [jenis] : []), now, claim.id, ...from)
    .run();
  if (!res.meta?.changes) throw Errors.conflict("Claim baru saja diubah orang lain. Muat ulang halaman.");
  await ctx.env.DB.prepare(
    `INSERT INTO claim_events (id, claim_id, actor_type, actor_id, actor_nama, status_baru, komentar, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(newId(), claim.id, actor.type, actor.id, actor.nama, to, komentar, now)
    .run();
  return { ...claim, status: to, jenis: setJenis ? (jenis ?? null) : claim.jenis, updated_at: now };
}

function staffActor(u: AuthedUser) {
  return { type: (u.role === "Client" ? "CLIENT" : "GMS") as "CLIENT" | "GMS", id: u.id, nama: u.nama };
}

/** Tells the claimant about a new status (status only, never the internal comments). */
function notifyClaimant(ctx: Ctx, claim: ClaimRow) {
  return notifyExternal(ctx, claim.external_user_id, {
    judul: "Status claim berubah",
    isi: `${claim.nomor}: ${CLAIM_STATUS_LABEL[claim.status]}`,
    linkType: "CLAIM",
    linkId: claim.id,
  });
}

async function loadClaimForStaff(ctx: Ctx, actor: AuthedUser, id: string): Promise<ClaimRow> {
  const claim = await ctx.env.DB.prepare(`SELECT * FROM claims WHERE id = ?`).bind(id).first<ClaimRow>();
  // Client-scoped accounts only ever see claims on their own Client IDs; others get the same 404.
  if (!claim || (isCustomerScoped(actor) && !ownsCustomer(actor, claim.customer_id))) throw Errors.notFound("Claim tidak ditemukan.");
  return claim;
}

async function loadClaimForExternal(ctx: Ctx, me: ExternalUser, id: string): Promise<ClaimRow> {
  const claim = await ctx.env.DB.prepare(`SELECT * FROM claims WHERE id = ? AND external_user_id = ?`).bind(id, me.id).first<ClaimRow>();
  if (!claim) throw Errors.notFound("Claim tidak ditemukan.");
  return claim;
}

export function registerClaimRoutes(router: Router) {
  // ================= External User (gms-mobile) =================
  router.post("/api/ext/claims", async (ctx) => {
    const me = await requireExternal(ctx);
    await rateLimit(ctx.env, `ext-claim:${me.id}`, 10, DAY, "Batas pengajuan claim hari ini sudah tercapai. Coba lagi besok.");

    const form = await ctx.request.formData().catch(() => null);
    if (!form) throw Errors.badRequest("Pengajuan claim harus berupa multipart/form-data.");
    const field = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const awb = (field("awb") ?? "").trim().toUpperCase();
    if (!awb || awb.length > 40) throw Errors.badRequest("Nomor resi wajib diisi.");
    const komentar = readKomentar({ komentar: field("komentar") });
    const jenis = readJenis(field("jenis"));
    const foto = form.getAll("fotoBarang").filter((f): f is File => f instanceof File);
    const suratJalan = form.getAll("suratJalan").filter((f): f is File => f instanceof File);
    if (foto.length === 0) throw Errors.badRequest("Foto barang wajib dilampirkan.");
    if (suratJalan.length === 0) throw Errors.badRequest("Foto surat jalan wajib dilampirkan.");
    if (foto.length > MAX_FOTO) throw Errors.badRequest(`Foto barang maksimal ${MAX_FOTO}.`);
    if (suratJalan.length > MAX_SURAT_JALAN) throw Errors.badRequest(`Foto surat jalan maksimal ${MAX_SURAT_JALAN}.`);

    const ship = await ctx.env.DB.prepare(`SELECT awb, customer_id FROM shipments WHERE upper(awb) = ? AND deleted_at IS NULL`)
      .bind(awb)
      .first<{ awb: string; customer_id: string | null }>();
    if (!ship) throw Errors.notFound("Nomor resi tidak ditemukan.");
    const open = await ctx.env.DB.prepare(
      `SELECT nomor FROM claims WHERE awb = ? AND external_user_id = ? AND status NOT IN ('SELESAI', 'DITOLAK')`,
    )
      .bind(ship.awb, me.id)
      .first<{ nomor: string }>();
    if (open) throw Errors.conflict(`Anda sudah punya claim aktif untuk resi ini (${open.nomor}).`);

    // Validate every image before storing anything.
    const uploads: { kind: "FOTO_BARANG" | "SURAT_JALAN"; buf: ArrayBuffer; mime: string }[] = [];
    for (const [kind, files] of [["FOTO_BARANG", foto], ["SURAT_JALAN", suratJalan]] as const) {
      for (const f of files) {
        const buf = await f.arrayBuffer();
        uploads.push({ kind, buf, mime: validateUpload(f.type, buf.byteLength, buf) });
      }
    }

    const id = newId();
    const now = new Date().toISOString();
    let nomor = "";
    for (let attempt = 0; attempt < 3 && !nomor; attempt++) {
      const candidate = await nextNomor(ctx, new Date().getUTCFullYear());
      try {
        await ctx.env.DB.prepare(
          `INSERT INTO claims (id, nomor, awb, customer_id, external_user_id, jenis, status, komentar, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'DIAJUKAN', ?, ?, ?)`,
        )
          .bind(id, candidate, ship.awb, ship.customer_id, me.id, jenis, komentar, now, now)
          .run();
        nomor = candidate;
      } catch (err) {
        if (!/UNIQUE/i.test(String(err))) throw err;
      }
    }
    if (!nomor) throw Errors.internal();

    const stmts = [
      ctx.env.DB.prepare(
        `INSERT INTO claim_events (id, claim_id, actor_type, actor_id, actor_nama, status_baru, komentar, created_at) VALUES (?, ?, 'EXTERNAL', ?, ?, 'DIAJUKAN', ?, ?)`,
      ).bind(newId(), id, me.id, me.nama, komentar, now),
    ];
    for (const u of uploads) {
      const key = `claim/${id}/${newId()}.${EXT_BY_MIME[u.mime] ?? "jpg"}`;
      await putObject(ctx.env, key, u.buf, u.mime);
      stmts.push(
        ctx.env.DB.prepare(`INSERT INTO claim_files (id, claim_id, kind, object_key, mime_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(
          newId(),
          id,
          u.kind,
          key,
          u.mime,
          u.buf.byteLength,
          now,
        ),
      );
    }
    await ctx.env.DB.batch(stmts);

    await writeAuditLog(ctx.env, null, {
      action: "CLAIM_SUBMITTED",
      actionLabel: "CLAIM SUBMITTED",
      module: "Claim",
      awb: ship.awb,
      description: `Claim ${nomor} diajukan oleh pengguna external ${me.nama}.`,
    });
    await notifyGms(ctx, { judul: "Claim baru", isi: `${nomor} · Resi ${ship.awb}`, linkType: "CLAIM", linkId: id });
    const email = await emailGmsNewClaim(ctx.env, { id, nomor, awb: ship.awb, status: "DIAJUKAN", jenis }, me.nama, komentar);

    return ok(
      { id, nomor, awb: ship.awb, status: "DIAJUKAN", jenis, message: CLAIM_SUBMITTED_MESSAGE, emailTerkirim: email.ok },
      {},
      201,
    );
  });

  router.get("/api/ext/claims", async (ctx) => {
    const me = await requireExternal(ctx);
    const rows = await ctx.env.DB.prepare(`SELECT * FROM claims WHERE external_user_id = ? ORDER BY created_at DESC LIMIT 100`).bind(me.id).all<ClaimRow>();
    return ok({ items: (rows.results ?? []).map(summary) });
  });

  router.get("/api/ext/claims/:id", async (ctx, params) => {
    const me = await requireExternal(ctx);
    const claim = await loadClaimForExternal(ctx, me, params.id);
    // The external user sees the status history, not the internal GMS <-> client comments.
    const timeline = (await events(ctx, claim.id))
      .filter((e) => e.statusBaru)
      .map((e) => ({ status: e.statusBaru, createdAt: e.createdAt, komentar: e.actorType === "EXTERNAL" ? e.komentar : null }));
    return ok({ ...summary(claim), ...(await fileUrls(ctx, claim.id)), timeline });
  });

  // ================= GMS staff & Client (web admin) =================
  router.get("/api/claims", async (ctx) => {
    const actor = requirePermission(ctx, "claims.view");
    const url = new URL(ctx.request.url);
    const { page, limit, offset } = parsePagination(url);
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (isCustomerScoped(actor)) {
      const s = customerScopeSql(actor, "c.customer_id");
      where.push(s.sql);
      params.push(...s.params);
    }
    const status = url.searchParams.get("status");
    if (status) {
      const list = status.split(",").filter((s) => (CLAIM_STATUSES as readonly string[]).includes(s));
      if (list.length) {
        where.push(`c.status IN (${list.map(() => "?").join(", ")})`);
        params.push(...list);
      }
    }
    const q = url.searchParams.get("q")?.trim();
    if (q) {
      where.push(`(c.nomor LIKE ? ESCAPE '\\' OR c.awb LIKE ? ESCAPE '\\')`);
      params.push(likeTerm(q.toUpperCase()), likeTerm(q.toUpperCase()));
    }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (await ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM claims c ${w}`).bind(...params).first<{ n: number }>())?.n ?? 0;
    const rows = await ctx.env.DB.prepare(
      `SELECT c.*, u.nama AS pengaju_nama FROM claims c JOIN external_users u ON u.id = c.external_user_id ${w}
       ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`,
    )
      .bind(...params, limit, offset)
      .all<ClaimRow & { pengaju_nama: string }>();
    // Counters per status for the tabs (same scope, ignoring the status filter).
    const scopeOnly = isCustomerScoped(actor) ? customerScopeSql(actor, "customer_id") : null;
    const counts = await ctx.env.DB.prepare(`SELECT status, COUNT(*) AS n FROM claims ${scopeOnly ? `WHERE ${scopeOnly.sql}` : ""} GROUP BY status`)
      .bind(...(scopeOnly?.params ?? []))
      .all<{ status: string; n: number }>();
    return ok({
      items: (rows.results ?? []).map((r) => ({ ...summary(r), customerId: r.customer_id, pengajuNama: r.pengaju_nama })),
      counts: Object.fromEntries((counts.results ?? []).map((r) => [r.status, r.n])),
      meta: pageMeta(page, limit, total),
    });
  });

  router.get("/api/claims/:id", async (ctx, params) => {
    const actor = requirePermission(ctx, "claims.view");
    const claim = await loadClaimForStaff(ctx, actor, params.id);
    const pengaju = await ctx.env.DB.prepare(`SELECT id, nama, email, telepon, alamat, deleted_at FROM external_users WHERE id = ?`)
      .bind(claim.external_user_id)
      .first<{ id: string; nama: string; email: string | null; telepon: string | null; alamat: string | null; deleted_at: string | null }>();
    const ship = await ctx.env.DB.prepare(
      `SELECT awb, status, kota_asal AS kotaAsal, kota_tujuan AS kotaTujuan, penerima_nama AS penerimaNama, deskripsi_barang AS deskripsiBarang
       FROM shipments WHERE awb = ?`,
    )
      .bind(claim.awb)
      .first();
    // GMS staff see the claimant's contact details; a client sees the name only.
    const gms = !isCustomerScoped(actor);
    return ok({
      ...summary(claim),
      customerId: claim.customer_id,
      pengaju: pengaju
        ? gms
          ? { id: pengaju.id, nama: pengaju.nama, email: pengaju.email, telepon: pengaju.telepon, alamat: pengaju.alamat, dihapus: !!pengaju.deleted_at }
          : { nama: pengaju.nama }
        : null,
      shipment: ship,
      ...(await fileUrls(ctx, claim.id)),
      events: await events(ctx, claim.id),
    });
  });

  // GMS review actions.
  router.post("/api/claims/:id/review", async (ctx, params) => {
    const actor = requirePermission(ctx, "claims.review");
    const claim = await loadClaimForStaff(ctx, actor, params.id);
    const body = await parseJsonBody(ctx.request);
    const aksi = reqEnum(body, "aksi", ["MULAI_REVIEW", "TERUSKAN_KE_CLIENT", "PROSES", "TOLAK", "SELESAI", "KOMENTAR"] as const);
    const who = staffActor(actor);
    let updated: ClaimRow = claim;
    let emailTerkirim: boolean | null = null;

    if (aksi === "MULAI_REVIEW") {
      const komentar = typeof body.komentar === "string" && body.komentar.trim() ? readKomentar(body) : null;
      updated = await transition(ctx, claim, ["DIAJUKAN"], "DIREVIEW_GMS", who, komentar);
    } else if (aksi === "TERUSKAN_KE_CLIENT") {
      if (!claim.customer_id) throw Errors.unprocessable("Resi ini tidak terikat client. Gunakan aksi Proses Claim.");
      const komentar = readKomentar(body);
      updated = await transition(ctx, claim, ["DIAJUKAN", "DIREVIEW_GMS"], "MENUNGGU_CLIENT", who, komentar);
      emailTerkirim = (await emailClientReview(ctx.env, updated, claim.customer_id, komentar)).ok;
    } else if (aksi === "PROSES") {
      // Only for shipments without a client: nobody else to confirm, GMS picks the type itself.
      if (claim.customer_id) throw Errors.unprocessable("Claim ini harus dikonfirmasi client dulu.");
      const jenis = readJenis(body.jenis) ?? claim.jenis;
      if (!jenis) throw Errors.badRequest("Pilih jenis claim.");
      updated = await transition(ctx, claim, ["DIAJUKAN", "DIREVIEW_GMS"], "GMS_PROSES", who, readKomentar(body), jenis);
    } else if (aksi === "TOLAK") {
      updated = await transition(ctx, claim, ["DIAJUKAN", "DIREVIEW_GMS"], "DITOLAK", who, readKomentar(body));
    } else if (aksi === "SELESAI") {
      updated = await transition(ctx, claim, ["GMS_PROSES"], "SELESAI", who, readKomentar(body));
    } else {
      if (claim.status === "SELESAI" || claim.status === "DITOLAK") throw Errors.unprocessable("Claim sudah ditutup.");
      await ctx.env.DB.prepare(
        `INSERT INTO claim_events (id, claim_id, actor_type, actor_id, actor_nama, status_baru, komentar, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
        .bind(newId(), claim.id, who.type, who.id, who.nama, readKomentar(body), new Date().toISOString())
        .run();
    }

    await writeAuditLog(ctx.env, actor, {
      action: `CLAIM_${aksi}`,
      actionLabel: `CLAIM ${aksi.replace(/_/g, " ")}`,
      module: "Claim",
      awb: claim.awb,
      description: `${actor.nama}: ${aksi} pada claim ${claim.nomor} (${claim.status} -> ${updated.status}).`,
    });
    if (updated.status !== claim.status) {
      await notifyClaimant(ctx, updated);
      if (updated.status === "MENUNGGU_CLIENT" && claim.customer_id) {
        await notifyClient(ctx, claim.customer_id, { judul: "Claim menunggu konfirmasi Anda", isi: `${claim.nomor} · Resi ${claim.awb}`, linkType: "CLAIM", linkId: claim.id });
      }
    }
    return ok({ ...summary(updated), emailTerkirim });
  });

  // Client confirmation: comment + claim type, then confirm (to GMS) or reject.
  router.post("/api/claims/:id/confirm", async (ctx, params) => {
    const actor = requirePermission(ctx, "claims.confirm");
    const claim = await loadClaimForStaff(ctx, actor, params.id);
    if (!ownsCustomer(actor, claim.customer_id)) throw Errors.notFound("Claim tidak ditemukan.");
    const body = await parseJsonBody(ctx.request);
    const keputusan = reqEnum(body, "keputusan", ["SETUJU", "TOLAK"] as const);
    const komentar = readKomentar(body);
    let updated: ClaimRow;
    if (keputusan === "SETUJU") {
      const jenis = readJenis(body.jenis) ?? claim.jenis;
      if (!jenis) throw Errors.badRequest("Pilih jenis claim.");
      updated = await transition(ctx, claim, ["MENUNGGU_CLIENT"], "GMS_PROSES", staffActor(actor), komentar, jenis);
    } else {
      updated = await transition(ctx, claim, ["MENUNGGU_CLIENT"], "DITOLAK", staffActor(actor), komentar);
    }
    await notifyClaimant(ctx, updated);
    await notifyGms(ctx, {
      judul: keputusan === "SETUJU" ? "Claim dikonfirmasi client" : "Claim ditolak client",
      isi: `${claim.nomor} · Resi ${claim.awb}`,
      linkType: "CLAIM",
      linkId: claim.id,
    });
    const email = await emailGmsClientDecision(ctx.env, updated, actor.nama, keputusan === "SETUJU", komentar);
    await writeAuditLog(ctx.env, actor, {
      action: keputusan === "SETUJU" ? "CLAIM_CLIENT_CONFIRMED" : "CLAIM_CLIENT_REJECTED",
      actionLabel: keputusan === "SETUJU" ? "CLAIM CONFIRMED" : "CLAIM REJECTED",
      module: "Claim",
      awb: claim.awb,
      description: `${actor.nama} ${keputusan === "SETUJU" ? "mengonfirmasi" : "menolak"} claim ${claim.nomor}.`,
    });
    return ok({ ...summary(updated), emailTerkirim: email.ok });
  });
}

