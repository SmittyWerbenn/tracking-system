import type { Shipment } from "../types";
import { isNonDeliveryDay, type HolidaySet } from "./sla";

export interface StagnantInfo {
  shipment: Shipment;
  daysSinceUpdate: number;
  lastUpdateDate: string;
  lastUpdateTime: string;
}

const WIB_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86_400_000;

/** Full working days (24h) between two moments. Sundays and active holidays (WIB calendar days) do not
 * count, Saturdays do. Counts the same way as stagnantCutoff in api-worker/src/stagnant.ts. */
export function workingDaysBetween(from: Date, to: Date, holidays: HolidaySet): number {
  let cursor = from.getTime() + WIB_OFFSET_MS;
  const end = to.getTime() + WIB_OFFSET_MS;
  let elapsed = 0;
  while (cursor < end) {
    const dayStart = Math.floor(cursor / DAY_MS) * DAY_MS;
    const next = Math.min(dayStart + DAY_MS, end);
    if (!isNonDeliveryDay(new Date(dayStart), holidays)) elapsed += next - cursor;
    cursor = next;
  }
  return Math.floor(elapsed / DAY_MS);
}

/**
 * AWBs that haven't had a status update in `thresholdDays` working days or more
 * (Sundays and holidays skipped), and aren't already finished. Threshold is
 * configurable via SettingsContext (Admin -> Pengaturan -> Tracking) rather than hard-coded.
 */
export function getStagnantShipments(
  shipments: Shipment[],
  thresholdDays: number,
  holidays: HolidaySet,
  now: Date = new Date(),
): StagnantInfo[] {
  return shipments
    .filter((s) => s.status !== "Selesai / Terkirim")
    .map((s) => {
      const last = s.timeline[s.timeline.length - 1];
      const lastDate = new Date(`${last.tanggal}T${last.jam}:00+07:00`);
      const daysSinceUpdate = workingDaysBetween(lastDate, now, holidays);
      return { shipment: s, daysSinceUpdate, lastUpdateDate: last.tanggal, lastUpdateTime: last.jam };
    })
    .filter((info) => info.daysSinceUpdate >= thresholdDays)
    .sort((a, b) => b.daysSinceUpdate - a.daysSinceUpdate);
}
