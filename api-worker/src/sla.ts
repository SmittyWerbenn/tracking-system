/** SLA/ETA calculation. Admin only ever inputs an SLA (a business-day
 * count); ETA is always derived, never entered directly - see the shipment
 * routes for where this is called. Business day = Mon-Fri; no holiday
 * calendar yet (sla_unit is kept separate from sla_value specifically so a
 * future "hari_kalender" or holiday-aware unit can be added without a
 * schema change). */

export type SlaUnit = "hari_kerja";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

/** Adds N business days to a "YYYY-MM-DD" date, skipping Sat/Sun. Parses
 * and returns pure calendar dates (UTC-anchored, no time-of-day) so this
 * is immune to server/browser timezone differences - see section 13 of the
 * spec this implements. */
export function addBusinessDays(startDateIso: string, days: number): string {
  const [y, m, d] = startDateIso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  let remaining = days;
  while (remaining > 0) {
    date.setTime(date.getTime() + MS_PER_DAY);
    if (!isWeekend(date)) remaining--;
  }
  return date.toISOString().slice(0, 10);
}

/** Adds N calendar days to a "YYYY-MM-DD" date (UTC-anchored, timezone-immune). */
export function addCalendarDays(startDateIso: string, days: number): string {
  const [y, m, d] = startDateIso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Set of active holiday dates ("YYYY-MM-DD", Tanggal Merah / cuti bersama) that are skipped like Sundays. */
export type HolidaySet = ReadonlySet<string>;

/** Sunday or active holiday; `date` is a UTC-anchored calendar day. */
export function isNonDeliveryDay(date: Date, holidays?: HolidaySet): boolean {
  return date.getUTCDay() === 0 || (holidays !== undefined && holidays.has(date.toISOString().slice(0, 10)));
}

/** Adds N delivery days to a "YYYY-MM-DD" date, skipping every Sunday AND every holiday (UTC-anchored, timezone-immune).
 * Fri 20 Nov + 3, Mon 23 Nov a holiday -> Sat 21 (1), Sun 22 + Mon 23 skipped, Tue 24 (2), Wed 25 (3) = 25 Nov. */
export function addDeliveryDaysExcludeSunday(startDateIso: string, days: number, holidays?: HolidaySet): string {
  const [y, m, d] = startDateIso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  let added = 0;
  while (added < days) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (!isNonDeliveryDay(date, holidays)) added++;
  }
  return date.toISOString().slice(0, 10);
}

/** Delivery days from start to end ("YYYY-MM-DD"), excluding Sundays and holidays; min 1. Inverse of addDeliveryDaysExcludeSunday. */
export function countDeliveryDaysExcludingSunday(startDateIso: string, endDateIso: string, holidays?: HolidaySet): number {
  const [y1, m1, d1] = startDateIso.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = endDateIso.slice(0, 10).split("-").map(Number);
  const cursor = new Date(Date.UTC(y1, m1 - 1, d1));
  const end = Date.UTC(y2, m2 - 1, d2);
  let days = 0;
  while (cursor.getTime() < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (!isNonDeliveryDay(cursor, holidays)) days++;
  }
  return Math.max(1, days);
}

/** Date ("YYYY-MM-DD") of the first Di-Pickup log - ltl stage PICKED_UP, or a legacy "Di pickup" log that carries
 * no LTL stage. Order Dibuat / Tiba di Gudang Asal also store type "Di pickup" but are not the pickup itself.
 * `events` must be chronological (oldest first). Null while the cargo has not been picked up. */
export function firstPickupDate(events: ReadonlyArray<{ type: string; tanggal: string; ltlStage?: string | null }>): string | null {
  const hit = events.find((e) => e.ltlStage === "PICKED_UP" || (e.type === "Di pickup" && !e.ltlStage));
  return hit ? hit.tanggal : null;
}

/** Estimasi Tiba = first Di-Pickup date + target days (Sundays + holidays skipped). Never uses the order date:
 * before pickup (or without a target) there is no ETA yet -> null ("Menunggu Pickup"). */
export function etaFromPickup(pickupDate: string | null, slaValue: number | null | undefined, holidays?: HolidaySet): string | null {
  if (!pickupDate || slaValue == null) return null;
  return addDeliveryDaysExcludeSunday(pickupDate.slice(0, 10), slaValue, holidays);
}

/** Named aliases: ETA / KPI day counting that skips Sundays and active national holidays. */
export const calculateEtaBusinessDays = addDeliveryDaysExcludeSunday;
export const countBusinessDeliveryDays = countDeliveryDaysExcludingSunday;

/** Returns the calculated ETA ("YYYY-MM-DD"), or null if no SLA was given -
 * never fabricates a date. */
export function calculateEta(startDateIso: string, slaValue: number | null, slaUnit: SlaUnit | null): string | null {
  if (slaValue === null || slaUnit === null) return null;
  if (slaUnit === "hari_kerja") return addBusinessDays(startDateIso, slaValue);
  return null;
}

/** Extra SLA days per service: only Packing Kayu adds (+1). Asuransi adds no days (+0). */
export const SLA_EXTRA_PACKING_KAYU = 1;

export interface SlaServiceFlags {
  packingKayu?: boolean | number | null;
  /** Free-text "Koli Request Packing Kayu"; non-empty also counts as Packing Kayu. */
  woodenPackingColli?: string | null;
  asuransi?: boolean | number | null;
}

/** Extra days added on top of the base SLA (Packing Kayu only; `asuransi` is accepted but ignored). */
export function slaExtraDays(f: SlaServiceFlags): number {
  const packing = !!f.packingKayu || !!(f.woodenPackingColli && String(f.woodenPackingColli).trim());
  return packing ? SLA_EXTRA_PACKING_KAYU : 0;
}

/** Deterministic effective SLA = max(1, base + extra). Pure: never persisted into sla_value, so edits cannot compound.
 * Returns null when there is no base SLA. */
export function effectiveSlaDays(base: number | null | undefined, f: SlaServiceFlags): number | null {
  if (base == null) return null;
  return Math.max(1, base + slaExtraDays(f));
}
