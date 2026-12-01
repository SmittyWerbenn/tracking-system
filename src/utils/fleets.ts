import type { FleetEntry } from "../types";

export const FLEET_TEXT_MAX = 500;
export const FLEET_MAX_ENTRIES = 20;

/** Splits "A, B; C" on comma / semicolon / newline. */
export function splitList(v: string | null | undefined): string[] {
  return (v ?? "").split(/[,;\n]/).map((x) => x.replace(/\s+/g, " ").trim());
}

/** Pairs plate / driver lists by index; fully-empty slots are dropped. */
export function pairFleets(plates: string[], drivers: string[]): FleetEntry[] {
  const out: FleetEntry[] = [];
  const n = Math.max(plates.length, drivers.length);
  for (let i = 0; i < n; i++) {
    const plate = (plates[i] ?? "").toUpperCase();
    const driver = drivers[i] ?? "";
    if (plate || driver) out.push({ plate, driver });
  }
  return out;
}

interface FleetSource {
  fleets?: FleetEntry[] | null;
  vehiclePlate?: string | null;
  driverName?: string | null;
  truck?: { nomorUnit?: string; driver?: string } | null;
}

/** Display list for a shipment: stored fleets (row 0 falls back to the unit's driver), else the single plate/driver. */
export function shipmentFleets(s: FleetSource): FleetEntry[] {
  const unitDriver = s.truck?.driver && s.truck.driver !== "-" ? s.truck.driver : "";
  if (s.fleets && s.fleets.length > 0) {
    return s.fleets.map((f, i) => ({ plate: f.plate, driver: f.driver && f.driver !== "-" ? f.driver : i === 0 ? unitDriver : "" }));
  }
  const plate = s.truck?.nomorUnit && s.truck.nomorUnit !== "-" ? s.truck.nomorUnit : s.vehiclePlate ?? "";
  const driver = unitDriver || (s.driverName && s.driverName !== "-" ? s.driverName : "");
  if (!plate && !driver) return [];
  return [{ plate, driver }];
}

/** Flat text for search / CSV: "A, B" and "N1, N2" (a missing driver is "-"). */
export function fleetPlatesText(list: FleetEntry[]): string {
  return list.map((f) => f.plate).filter(Boolean).join(", ");
}
export function fleetDriversText(list: FleetEntry[]): string {
  return list.some((f) => f.driver) ? list.map((f) => f.driver || "-").join(", ") : "";
}

/** CSV Detail style: "Driver 1: X, Driver 2: Y". */
export function fleetDriversLabeled(list: FleetEntry[]): string {
  if (!list.some((f) => f.driver)) return "";
  return list.map((f, i) => `Driver ${i + 1}: ${f.driver || "-"}`).join(", ");
}
export function fleetPlatesLabeled(list: FleetEntry[]): string {
  return list.map((f, i) => `Armada ${i + 1}: ${f.plate || "-"}`).join(", ");
}
