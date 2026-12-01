import type { Env } from "./types";
import { Errors } from "./http";
import { optString } from "./validate";

export type ArmadaType = "internal" | "sewa";

export interface ArmadaAssignment {
  armadaType: ArmadaType;
  /** Master Armada unit - always null for sewa. */
  truckId: string | null;
  truckStatus: string | null;
  /** Internal: snapshot of trucks.nomor_unit. Sewa: free text typed by ops. */
  vehiclePlate: string | null;
  /** Sewa only: optional free-text note. */
  driverName: string | null;
  /** Internal only: the registered driver of the unit. */
  driverId: string | null;
  /** Every armada of the AWB (Armada 1, 2, 3, ...). Mirrors vehiclePlate / driverName, which hold the joined text. */
  fleets: Fleet[];
  /** JSON of `fleets` for the shipments.fleets column; null when empty. */
  fleetsJson: string | null;
}

export interface Fleet { plate: string; driver: string }

/** Parses the shipments.fleets JSON column; bad / empty values give []. */
export function parseFleetsJson(raw: unknown): Fleet[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.map((f) => ({ plate: String(f?.plate ?? ""), driver: String(f?.driver ?? "") }));
  } catch { return []; }
}

export const FLEET_TEXT_MAX = 500;
export const FLEET_MAX_ENTRIES = 20;

const splitList = (v: string | null | undefined): string[] =>
  (v ?? "").split(/[,;\n]/).map((x) => x.replace(/\s+/g, " ").trim());

/** Reads body.fleets ([{plate, driver}]) or, when absent, splits vehiclePlate / driverName on , or ; and pairs by index. */
export function readFleets(body: Record<string, unknown>): Fleet[] {
  let out: Fleet[] = [];
  if (Array.isArray(body.fleets)) {
    out = body.fleets.map((f) => {
      const o = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
      return {
        plate: (typeof o.plate === "string" ? o.plate : "").replace(/\s+/g, " ").trim().toUpperCase(),
        driver: (typeof o.driver === "string" ? o.driver : "").replace(/\s+/g, " ").trim(),
      };
    });
  } else {
    const plates = splitList(typeof body.vehiclePlate === "string" ? body.vehiclePlate : null);
    const drivers = splitList(typeof body.driverName === "string" ? body.driverName : null);
    const n = Math.max(plates.length, drivers.length);
    for (let i = 0; i < n; i++) out.push({ plate: (plates[i] ?? "").toUpperCase(), driver: drivers[i] ?? "" });
  }
  out = out.filter((f) => f.plate || f.driver);
  if (out.length > FLEET_MAX_ENTRIES) throw Errors.badRequest(`Maksimal ${FLEET_MAX_ENTRIES} armada per pengiriman.`);
  return out;
}

/** Joined text columns: plates "A, B" and drivers "N1, N2" (an empty driver slot keeps its position as "-"). */
export function joinFleets(fleets: Fleet[]): { plate: string | null; driver: string | null } {
  const plates = fleets.map((f) => f.plate).filter(Boolean).join(", ");
  const anyDriver = fleets.some((f) => f.driver);
  const drivers = anyDriver ? fleets.map((f) => f.driver || "-").join(", ") : "";
  return { plate: plates || null, driver: drivers || null };
}

function checkLen(plate: string | null, driver: string | null) {
  if (plate && plate.length > FLEET_TEXT_MAX) throw Errors.badRequest(`Plat nomor maksimal ${FLEET_TEXT_MAX} karakter.`);
  if (driver && driver.length > FLEET_TEXT_MAX) throw Errors.badRequest(`Nama driver maksimal ${FLEET_TEXT_MAX} karakter.`);
}

/**
 * Reads the armada fields of a create/edit request and applies the rules:
 *  - internal: the unit must exist in Master Armada (by truckId, or by plate = nomor_unit).
 *              No unit = unassigned, i.e. it goes to the driver "Pesanan Terbuka" pool.
 *  - sewa (label "Vendor", DB/API value kept as "sewa"): plate is optional free text (fill in later); driver name optional; never a truck/driver id.
 * Only call when the request carries armadaType / truckId / vehiclePlate.
 */
export async function resolveArmada(env: Env, body: Record<string, unknown>): Promise<ArmadaAssignment> {
  const rawType = optString(body, "armadaType") ?? "internal";
  if (rawType !== "internal" && rawType !== "sewa") {
    throw Errors.badRequest('Field "armadaType" harus salah satu dari: internal, sewa.');
  }
  const truckIdIn = optString(body, "truckId");
  const fleetsIn = readFleets(body);
  const plateIn = optString(body, "vehiclePlate");

  if (rawType === "sewa") {
    if (truckIdIn) throw Errors.badRequest("Armada Vendor tidak boleh memakai unit dari Master Armada.");
    // Nopol may be filled in later (shipment is uploaded first), so it is optional.
    const j = joinFleets(fleetsIn);
    checkLen(j.plate, j.driver);
    return {
      armadaType: "sewa", truckId: null, truckStatus: null, vehiclePlate: j.plate, driverName: j.driver, driverId: null,
      fleets: fleetsIn, fleetsJson: fleetsIn.length ? JSON.stringify(fleetsIn) : null,
    };
  }

  if (!truckIdIn && !plateIn && !fleetsIn[0]?.plate) {
    return { armadaType: "internal", truckId: null, truckStatus: null, vehiclePlate: null, driverName: null, driverId: null, fleets: [], fleetsJson: null };
  }
  const lookupPlate = plateIn && !/[,;]/.test(plateIn) ? plateIn : fleetsIn[0]?.plate;
  const truck = truckIdIn
    ? await env.DB.prepare(`SELECT id, nomor_unit, status, driver_id FROM trucks WHERE id = ? AND deleted_at IS NULL`).bind(truckIdIn).first<TruckRow>()
    : await env.DB.prepare(`SELECT id, nomor_unit, status, driver_id FROM trucks WHERE nomor_unit = ? COLLATE NOCASE AND deleted_at IS NULL`).bind(lookupPlate ?? "").first<TruckRow>();
  if (!truck) throw Errors.badRequest("Plat nomor armada internal harus terdaftar di Master Armada.");
  // Armada 1 is the Master Armada unit (its driver comes from the unit); Armada 2+ are free-text extra units.
  const extras = fleetsIn.slice(1);
  if (extras.length === 0) {
    return { armadaType: "internal", truckId: truck.id, truckStatus: truck.status, vehiclePlate: truck.nomor_unit, driverName: null, driverId: truck.driver_id, fleets: [], fleetsJson: null };
  }
  const all: Fleet[] = [{ plate: truck.nomor_unit, driver: "" }, ...extras];
  const j = joinFleets(all);
  checkLen(j.plate, j.driver);
  return {
    armadaType: "internal", truckId: truck.id, truckStatus: truck.status, driverName: null, driverId: truck.driver_id, vehiclePlate: j.plate,
    fleets: all, fleetsJson: JSON.stringify(all),
  };
}

interface TruckRow { id: string; nomor_unit: string; status: string; driver_id: string | null }
