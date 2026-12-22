import { isNonDeliveryDay, type HolidaySet } from "./sla";
import { timelineOrderSql } from "./status";

const WIB_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86_400_000;

/**
 * Latest WIB moment ("YYYY-MM-DDTHH:mm") that is at least `days` working days before `now`. Sundays and
 * active holidays (WIB calendar days) do not count at all, Saturdays do: with a threshold of 1, an AWB last
 * updated Sat 10:00 becomes stagnant Mon 10:00. The UI counts the same way in src/utils/stagnant.ts.
 */
export function stagnantCutoff(days: number, holidays: HolidaySet, now: Date = new Date()): string {
  let cursor = now.getTime() + WIB_OFFSET_MS;
  let remaining = Math.min(Math.max(days, 0), 365) * DAY_MS;
  for (;;) {
    const dayStart = Math.floor((cursor - 1) / DAY_MS) * DAY_MS;
    if (!isNonDeliveryDay(new Date(dayStart), holidays)) {
      const elapsed = cursor - dayStart;
      if (elapsed >= remaining) return new Date(cursor - remaining).toISOString().slice(0, 16);
      remaining -= elapsed;
    }
    cursor = dayStart;
  }
}

/** SQL condition: the newest tracking event of the shipment is at or before the bound cutoff (one parameter). */
export function lastEventBeforeSql(awbColumn: string): string {
  return `(SELECT e.tanggal || 'T' || e.jam FROM shipment_timeline_events e WHERE e.awb = ${awbColumn} ORDER BY ${timelineOrderSql("DESC", "e")} LIMIT 1) <= ?`;
}
