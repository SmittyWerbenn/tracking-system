/** Client-side mirror of api-worker/src/sla.ts, used only for a live ETA
 * preview while the admin types an SLA - the backend recalculates and
 * stores the authoritative value, this never gets written anywhere. */

function isWeekend(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

export function addBusinessDays(startDateIso: string, days: number): string {
  const [y, m, d] = startDateIso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  let remaining = days;
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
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

function isNonDeliveryDay(date: Date, holidays?: HolidaySet): boolean {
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


/** Extra SLA days per service: Packing Kayu +1, Asuransi +2, both +3 (cumulative). Mirror of api-worker/src/sla.ts. */
export const SLA_EXTRA_PACKING_KAYU = 1;
export const SLA_EXTRA_ASURANSI = 2;

export interface SlaServiceFlags {
  packingKayu?: boolean | number | null;
  woodenPackingColli?: string | null;
  asuransi?: boolean | number | null;
}

export function slaExtraDays(f: SlaServiceFlags): number {
  const packing = !!f.packingKayu || !!(f.woodenPackingColli && String(f.woodenPackingColli).trim());
  return (packing ? SLA_EXTRA_PACKING_KAYU : 0) + (f.asuransi ? SLA_EXTRA_ASURANSI : 0);
}

/** Effective SLA = max(1, base + extra); null when no base SLA. Never stored. */
export function effectiveSlaDays(base: number | null | undefined, f: SlaServiceFlags): number | null {
  if (base == null) return null;
  return Math.max(1, base + slaExtraDays(f));
}

/** "SLA Dasar: 5 Hari + Packing Kayu (+1 Hari) + Asuransi (+2 Hari) = Total 8 Hari Kerja" */
export function slaBreakdownText(base: number | null | undefined, f: SlaServiceFlags): string | null {
  const total = effectiveSlaDays(base, f);
  if (base == null || total == null) return null;
  const packing = !!f.packingKayu || !!(f.woodenPackingColli && String(f.woodenPackingColli).trim());
  const parts = [`SLA Dasar: ${base} Hari`];
  if (packing) parts.push(`Packing Kayu (+${SLA_EXTRA_PACKING_KAYU} Hari)`);
  if (f.asuransi) parts.push(`Asuransi (+${SLA_EXTRA_ASURANSI} Hari)`);
  return `${parts.join(" + ")} = Total ${total} Hari Kerja`;
}
