// Request Pickup (gms-mobile). An External User asks GMS to collect goods; nothing is shipped until GMS confirms.
//
// Flow: DIAJUKAN (email + notification to GMS) -> DIKONFIRMASI (GMS, may move the schedule) -> DIJEMPUT (GMS, with
// the AWB it created, so the requester can track it). GMS can refuse (DITOLAK) until the goods are collected; the
// requester can cancel (DIBATALKAN) only while GMS hasn't confirmed yet.
import type { Router } from "../router";
import type { Ctx } from "../types";
import { ok, Errors } from "../http";
import { parseJsonBody, reqString, optString, reqEnum, reqNumber, optBool } from "../validate";
import { requirePermission } from "../authMiddleware";
import { requireExternal, normalizePhone } from "../externalAuth";
import { newId } from "../crypto";
import { rateLimit } from "../captcha";
import { writeAuditLog } from "../audit";
import { parsePagination, pageMeta, likeTerm } from "../pagination";
import { wibNow } from "../wib";
import { emailGmsNewPickup } from "../pickupEmail";
import { notifyExternal, notifyGms } from "../appNotify";

export const PICKUP_STATUSES = ["DIAJUKAN", "DIKONFIRMASI", "DIJEMPUT", "DITOLAK", "DIBATALKAN"] as const;
type PickupStatus = (typeof PICKUP_STATUSES)[number];
const KEMASAN = ["CURAH", "BOX", "PALET", "LAINNYA"] as const;
const BIAYA = ["PENGIRIM", "PENERIMA"] as const;

const DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS_AHEAD = 60;
const PESAN_MAX = 500;

interface PickupRow {
  id: string;
  nomor: string;
  external_user_id: string;
  status: PickupStatus;
  pic_nama: string;
  pic_telepon: string;
  alamat_jemput: string;
  kota_jemput: string;
  penerima_nama: string;
  penerima_telepon: string;
  alamat_tujuan: string;
  kota_tujuan: string;
  tanggal_jemput: string;
  jam_jemput: string;
  jumlah_koli: number;
  berat_kg: number;
  volume_m3: number | null;
  kemasan: string;
  deskripsi_barang: string;
  biaya_oleh: string;
  asuransi: number;
  nilai_barang: number | null;
  packing_kayu: number;
  catatan_driver: string | null;
  awb: string | null;
  created_at: string;
  updated_at: string;
}

function toJson(r: PickupRow) {
  return {
    id: r.id,
    nomor: r.nomor,
    status: r.status,
    picNama: r.pic_nama,
    picTelepon: r.pic_telepon,
    alamatJemput: r.alamat_jemput,
    kotaJemput: r.kota_jemput,
    penerimaNama: r.penerima_nama,
    penerimaTelepon: r.penerima_telepon,
    alamatTujuan: r.alamat_tujuan,
    kotaTujuan: r.kota_tujuan,
    tanggalJemput: r.tanggal_jemput,
    jamJemput: r.jam_jemput,
    jumlahKoli: r.jumlah_koli,
    beratKg: r.berat_kg,
    volumeM3: r.volume_m3,
    kemasan: r.kemasan,
    deskripsiBarang: r.deskripsi_barang,
    biayaOleh: r.biaya_oleh,
    asuransi: !!r.asuransi,
    nilaiBarang: r.nilai_barang,
    packingKayu: !!r.packing_kayu,
    catatanDriver: r.catatan_driver,
    awb: r.awb,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function reqPhone(body: Record<string, unknown>, field: string, label: string): string {
  // Receivers often only have a landline, so any plausible phone number is accepted; mobiles are normalised.
  const raw = reqString(body, field, { max: 30 });
  const mobile = normalizePhone(raw);
  if (mobile) return mobile;
  const digits = raw.replace(/[\s\-().+]/g, "");
  if (!/^\d{7,15}$/.test(digits)) throw Errors.badRequest(`${label} tidak valid. Contoh: 081234567890.`);
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
}

/** Pickup schedule in WIB: a real date + time, not in the past, at most 60 days ahead. */
function readSchedule(body: Record<string, unknown>): { tanggal: string; jam: string } {
  const tanggal = reqString(body, "tanggalJemput", { max: 10 });
  const jam = reqString(body, "jamJemput", { max: 5 });
  const parsed = new Date(`${tanggal}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== tanggal) {
    throw Errors.badRequest("Tanggal penjemputan tidak valid.");
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(jam)) throw Errors.badRequest("Jam penjemputan tidak valid.");
  const now = wibNow();
  if (`${tanggal} ${jam}` < `${now.tanggal} ${now.jam}`) throw Errors.badRequest("Jadwal penjemputan sudah lewat.");
  if (parsed.getTime() > Date.now() + MAX_DAYS_AHEAD * DAY) throw Errors.badRequest(`Jadwal penjemputan maksimal ${MAX_DAYS_AHEAD} hari ke depan.`);
  return { tanggal, jam };
}

function optPesan(body: Record<string, unknown>): string | null {
  const v = optString(body, "pesan") ?? null;
  if (v && v.length > PESAN_MAX) throw Errors.badRequest(`Pesan maksimal ${PESAN_MAX} karakter.`);
  return v;
}

async function events(ctx: Ctx, pickupId: string, withNames: boolean) {
  const rows = await ctx.env.DB.prepare(
    `SELECT id, actor_type AS actorType, actor_nama AS actorNama, status_baru AS status, pesan, created_at AS createdAt
     FROM pickup_events WHERE pickup_id = ? ORDER BY created_at, rowid`,
  )
    .bind(pickupId)
    .all<{ id: string; actorType: string; actorNama: string; status: string; pesan: string | null; createdAt: string }>();
  // The requester sees "GMS", not which employee handled it.
  return (rows.results ?? []).map((e) => (withNames || e.actorType === "EXTERNAL" ? e : { ...e, actorNama: "GMS" }));
}

function eventStmt(ctx: Ctx, pickupId: string, actor: { type: "EXTERNAL" | "GMS"; id: string; nama: string }, status: PickupStatus, pesan: string | null, now: string) {
  return ctx.env.DB.prepare(
    `INSERT INTO pickup_events (id, pickup_id, actor_type, actor_id, actor_nama, status_baru, pesan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(newId(), pickupId, actor.type, actor.id, actor.nama, status, pesan, now);
}

/** Moves a request only if it is still in the status the caller saw (no lost update between two admins). */
async function transition(
  ctx: Ctx,
  row: PickupRow,
  from: PickupStatus[],
  to: PickupStatus,
  actor: { type: "EXTERNAL" | "GMS"; id: string; nama: string },
  pesan: string | null,
  set: Partial<Pick<PickupRow, "tanggal_jemput" | "jam_jemput" | "awb">> = {},
): Promise<PickupRow> {
  if (!from.includes(row.status)) throw Errors.unprocessable(`Request pickup berstatus ${row.status}, aksi ini tidak bisa dilakukan.`);
  const now = new Date().toISOString();
  const next = { ...row, ...set, status: to, updated_at: now };
  const res = await ctx.env.DB.prepare(
    `UPDATE pickup_requests SET status = ?, tanggal_jemput = ?, jam_jemput = ?, awb = ?, updated_at = ? WHERE id = ? AND status = ?`,
  )
    .bind(to, next.tanggal_jemput, next.jam_jemput, next.awb, now, row.id, row.status)
    .run();
  if (!res.meta?.changes) throw Errors.conflict("Request pickup baru saja diubah. Muat ulang halaman.");
  await eventStmt(ctx, row.id, actor, to, pesan, now).run();
  return next;
}

export function registerPickupRoutes(router: Router) {
  // ================= External User (gms-mobile) =================
  router.post("/api/ext/pickups", async (ctx) => {
    const me = await requireExternal(ctx);
    const body = await parseJsonBody(ctx.request);
    const picNama = reqString(body, "picNama", { max: 100 });
    const picTelepon = reqPhone(body, "picTelepon", "Nomor telepon PIC");
    const alamatJemput = reqString(body, "alamatJemput", { max: 300 });
    const kotaJemput = reqString(body, "kotaJemput", { max: 150 });
    const penerimaNama = reqString(body, "penerimaNama", { max: 100 });
    const penerimaTelepon = reqPhone(body, "penerimaTelepon", "Nomor telepon penerima");
    const alamatTujuan = reqString(body, "alamatTujuan", { max: 300 });
    const kotaTujuan = reqString(body, "kotaTujuan", { max: 150 });
    const jadwal = readSchedule(body);
    const jumlahKoli = reqNumber(body, "jumlahKoli", { min: 1, max: 100000 });
    if (!Number.isInteger(jumlahKoli)) throw Errors.badRequest("Jumlah koli harus bilangan bulat.");
    const beratKg = reqNumber(body, "beratKg", { min: 0.01, max: 100000 });
    const volumeM3 = body.volumeM3 === undefined || body.volumeM3 === null || body.volumeM3 === "" ? null : reqNumber(body, "volumeM3", { min: 0.001, max: 10000 });
    const kemasan = reqEnum(body, "kemasan", KEMASAN);
    const deskripsi = reqString(body, "deskripsiBarang", { max: 300 });
    const biayaOleh = reqEnum(body, "biayaOleh", BIAYA);
    const asuransi = optBool(body, "asuransi") ?? false;
    const packingKayu = optBool(body, "packingKayu") ?? false;
    let nilaiBarang: number | null = null;
    if (asuransi) {
      nilaiBarang = reqNumber(body, "nilaiBarang", { min: 1, max: 10_000_000_000 });
      if (!Number.isInteger(nilaiBarang)) throw Errors.badRequest("Nilai barang harus bilangan bulat.");
    }
    const catatan = optString(body, "catatanDriver") ?? null;
    if (catatan && catatan.length > 300) throw Errors.badRequest("Catatan untuk driver maksimal 300 karakter.");
    // Counted only for a valid form, so fixing typos doesn't use up the day's allowance.
    await rateLimit(ctx.env, `ext-pickup:${me.id}`, 10, DAY, "Batas request pickup hari ini sudah tercapai. Coba lagi besok.");

    const id = newId();
    const now = new Date().toISOString();
    const prefix = `PKP-${wibNow().tanggal.slice(0, 4)}-`;
    let nomor = "";
    for (let attempt = 0; attempt < 5 && !nomor; attempt++) {
      const last = await ctx.env.DB.prepare(`SELECT nomor FROM pickup_requests WHERE nomor LIKE ? ORDER BY nomor DESC LIMIT 1`).bind(`${prefix}%`).first<{ nomor: string }>();
      const candidate = `${prefix}${String(last ? Number(last.nomor.slice(prefix.length)) + 1 : 1).padStart(5, "0")}`;
      try {
        await ctx.env.DB.batch([
          ctx.env.DB.prepare(
            `INSERT INTO pickup_requests (id, nomor, external_user_id, status, pic_nama, pic_telepon, alamat_jemput, kota_jemput, penerima_nama, penerima_telepon,
               alamat_tujuan, kota_tujuan, tanggal_jemput, jam_jemput, jumlah_koli, berat_kg, volume_m3, kemasan, deskripsi_barang, biaya_oleh, asuransi, nilai_barang,
               packing_kayu, catatan_driver, created_at, updated_at)
             VALUES (?, ?, ?, 'DIAJUKAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            id, candidate, me.id, picNama, picTelepon, alamatJemput, kotaJemput, penerimaNama, penerimaTelepon,
            alamatTujuan, kotaTujuan, jadwal.tanggal, jadwal.jam, jumlahKoli, beratKg, volumeM3, kemasan, deskripsi, biayaOleh, asuransi ? 1 : 0, nilaiBarang,
            packingKayu ? 1 : 0, catatan, now, now,
          ),
          eventStmt(ctx, id, { type: "EXTERNAL", id: me.id, nama: me.nama }, "DIAJUKAN", null, now),
        ]);
        nomor = candidate;
      } catch (err) {
        // Two requests at once took the same number: try the next one.
        if (!/UNIQUE/i.test(String(err))) throw err;
      }
    }
    if (!nomor) throw Errors.internal();

    await writeAuditLog(ctx.env, null, {
      action: "PICKUP_REQUESTED",
      actionLabel: "PICKUP REQUESTED",
      module: "Request Pickup",
      description: `Request pickup ${nomor} diajukan oleh pengguna external ${me.nama}.`,
    });
    const row = (await ctx.env.DB.prepare(`SELECT * FROM pickup_requests WHERE id = ?`).bind(id).first<PickupRow>())!;
    await Promise.all([
      emailGmsNewPickup(ctx.env, toJson(row), me.nama),
      notifyGms(ctx, { judul: "Request pickup baru", isi: `${nomor} · ${kotaJemput} ke ${kotaTujuan}`, linkType: "PICKUP", linkId: id }),
    ]);
    return ok(toJson(row), {}, 201);
  });

  router.get("/api/ext/pickups", async (ctx) => {
    const me = await requireExternal(ctx);
    const rows = await ctx.env.DB.prepare(`SELECT * FROM pickup_requests WHERE external_user_id = ? ORDER BY created_at DESC LIMIT 100`).bind(me.id).all<PickupRow>();
    return ok({ items: (rows.results ?? []).map(toJson) });
  });

  const loadOwn = async (ctx: Ctx, externalId: string, id: string) => {
    const row = await ctx.env.DB.prepare(`SELECT * FROM pickup_requests WHERE id = ? AND external_user_id = ?`).bind(id, externalId).first<PickupRow>();
    if (!row) throw Errors.notFound("Request pickup tidak ditemukan.");
    return row;
  };

  router.get("/api/ext/pickups/:id", async (ctx, params) => {
    const me = await requireExternal(ctx);
    const row = await loadOwn(ctx, me.id, params.id);
    return ok({ ...toJson(row), timeline: await events(ctx, row.id, false) });
  });

  router.post("/api/ext/pickups/:id/cancel", async (ctx, params) => {
    const me = await requireExternal(ctx);
    const row = await loadOwn(ctx, me.id, params.id);
    if (row.status === "DIKONFIRMASI") throw Errors.unprocessable("Request sudah dikonfirmasi GMS. Hubungi CS untuk membatalkan.");
    const updated = await transition(ctx, row, ["DIAJUKAN"], "DIBATALKAN", { type: "EXTERNAL", id: me.id, nama: me.nama }, null);
    await notifyGms(ctx, { judul: "Request pickup dibatalkan", isi: `${row.nomor} dibatalkan oleh pemohon.`, linkType: "PICKUP", linkId: row.id });
    return ok(toJson(updated));
  });

  // ================= GMS staff (web admin + app) =================
  router.get("/api/pickups", async (ctx) => {
    requirePermission(ctx, "pickups.manage");
    const url = new URL(ctx.request.url);
    const { page, limit, offset } = parsePagination(url);
    const where: string[] = [];
    const params: (string | number)[] = [];
    const statuses = (url.searchParams.get("status") ?? "").split(",").filter((s) => (PICKUP_STATUSES as readonly string[]).includes(s));
    if (statuses.length) {
      where.push(`p.status IN (${statuses.map(() => "?").join(", ")})`);
      params.push(...statuses);
    }
    const q = url.searchParams.get("q")?.trim();
    if (q) {
      where.push(`(p.nomor LIKE ? ESCAPE '\\' OR p.awb LIKE ? ESCAPE '\\' OR p.pic_nama LIKE ? ESCAPE '\\' OR p.kota_jemput LIKE ? ESCAPE '\\' OR p.kota_tujuan LIKE ? ESCAPE '\\')`);
      params.push(...Array<string>(5).fill(likeTerm(q)));
    }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const [total, rows, counts] = await Promise.all([
      ctx.env.DB.prepare(`SELECT COUNT(*) AS n FROM pickup_requests p ${w}`).bind(...params).first<{ n: number }>(),
      ctx.env.DB.prepare(
        `SELECT p.*, u.nama AS pemohon_nama FROM pickup_requests p JOIN external_users u ON u.id = p.external_user_id ${w} ORDER BY p.updated_at DESC LIMIT ? OFFSET ?`,
      )
        .bind(...params, limit, offset)
        .all<PickupRow & { pemohon_nama: string }>(),
      ctx.env.DB.prepare(`SELECT status, COUNT(*) AS n FROM pickup_requests GROUP BY status`).all<{ status: string; n: number }>(),
    ]);
    return ok({
      items: (rows.results ?? []).map((r) => ({ ...toJson(r), pemohonNama: r.pemohon_nama })),
      counts: Object.fromEntries((counts.results ?? []).map((r) => [r.status, r.n])),
      meta: pageMeta(page, limit, total?.n ?? 0),
    });
  });

  const load = async (ctx: Ctx, id: string) => {
    const row = await ctx.env.DB.prepare(`SELECT * FROM pickup_requests WHERE id = ?`).bind(id).first<PickupRow>();
    if (!row) throw Errors.notFound("Request pickup tidak ditemukan.");
    return row;
  };

  router.get("/api/pickups/:id", async (ctx, params) => {
    requirePermission(ctx, "pickups.manage");
    const row = await load(ctx, params.id);
    const pemohon = await ctx.env.DB.prepare(`SELECT id, nama, email, telepon, deleted_at FROM external_users WHERE id = ?`)
      .bind(row.external_user_id)
      .first<{ id: string; nama: string; email: string | null; telepon: string | null; deleted_at: string | null }>();
    return ok({
      ...toJson(row),
      pemohon: pemohon ? { id: pemohon.id, nama: pemohon.nama, email: pemohon.email, telepon: pemohon.telepon, dihapus: !!pemohon.deleted_at } : null,
      timeline: await events(ctx, row.id, true),
    });
  });

  router.post("/api/pickups/:id/review", async (ctx, params) => {
    const actor = requirePermission(ctx, "pickups.manage");
    const row = await load(ctx, params.id);
    const body = await parseJsonBody(ctx.request);
    const aksi = reqEnum(body, "aksi", ["KONFIRMASI", "TOLAK", "DIJEMPUT"] as const);
    const who = { type: "GMS" as const, id: actor.id, nama: actor.nama };
    let updated: PickupRow;
    let isi: string;
    if (aksi === "KONFIRMASI") {
      // No schedule in the body = the requested one stands.
      const jadwal = body.tanggalJemput !== undefined || body.jamJemput !== undefined ? readSchedule(body) : { tanggal: row.tanggal_jemput, jam: row.jam_jemput };
      updated = await transition(ctx, row, ["DIAJUKAN"], "DIKONFIRMASI", who, optPesan(body), { tanggal_jemput: jadwal.tanggal, jam_jemput: jadwal.jam });
      isi = `${row.nomor} dikonfirmasi. Jadwal jemput ${jadwal.tanggal.split("-").reverse().join("/")} pukul ${jadwal.jam} WIB.`;
    } else if (aksi === "TOLAK") {
      updated = await transition(ctx, row, ["DIAJUKAN", "DIKONFIRMASI"], "DITOLAK", who, reqString(body, "pesan", { max: PESAN_MAX }));
      isi = `${row.nomor} tidak dapat diproses. Buka aplikasi untuk melihat alasannya.`;
    } else {
      const input = reqString(body, "awb", { max: 50 }).toUpperCase();
      const ship = await ctx.env.DB.prepare(`SELECT awb FROM shipments WHERE upper(awb) = ? AND deleted_at IS NULL`).bind(input).first<{ awb: string }>();
      if (!ship) throw Errors.badRequest("Nomor resi tidak ditemukan. Buat pengirimannya dulu, lalu isi nomor resinya di sini.");
      updated = await transition(ctx, row, ["DIKONFIRMASI"], "DIJEMPUT", who, optPesan(body), { awb: ship.awb });
      isi = `${row.nomor} sudah dijemput. Nomor resi Anda ${ship.awb}.`;
    }
    await writeAuditLog(ctx.env, actor, {
      action: `PICKUP_${aksi}`,
      actionLabel: `PICKUP ${aksi}`,
      module: "Request Pickup",
      ...(updated.awb ? { awb: updated.awb } : {}),
      description: `${actor.nama}: ${aksi} pada request pickup ${row.nomor} (${row.status} -> ${updated.status}).`,
    });
    await notifyExternal(ctx, row.external_user_id, { judul: "Request pickup", isi, linkType: "PICKUP", linkId: row.id });
    return ok(toJson(updated));
  });
}
