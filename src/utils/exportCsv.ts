import type { Shipment } from "../types";
import { downloadCsv } from "./csv";
import type { DriverShipmentSummary } from "./driverApi";
import { fleetDriversLabeled, fleetPlatesLabeled, shipmentFleets } from "./fleets";
import { stripKeteranganMeta } from "./format";
import { countDeliveryDaysExcludingSunday, effectiveSlaDays, etaFromPickup } from "./sla";
import { getHolidaySet } from "./holidays";

/** Neutralizes spreadsheet formula injection: free-text cells starting with = + - @ TAB CR get a leading apostrophe.
 * Plain numbers (incl. negatives), dates and percentages are left untouched so the CSV format does not change. */
function safeCell(value: string): string {
  if (!/^[=+\-@\t\r]/.test(value)) return value;
  if (/^[-+]?\d+([.,]\d+)?%?$/.test(value)) return value;
  if (/^-+$/.test(value)) return value;
  return `'${value}`;
}

/** Quotes cells containing commas, quotes or line breaks (so lists like "62949,62951" stay in one cell).
 * Line breaks are flattened to a space first so every shipment stays on a single spreadsheet row. */
function csvEscape(value: string): string {
  const isTextForced = /^="[\d :,;\- ]+"$/.test(value);
  const flat = (isTextForced ? value : safeCell(value)).replace(/\r?\n+/g, " ");
  if (/[",\r\n]/.test(flat)) {
    return `"${flat.replace(/"/g, '""')}"`;
  }
  return flat;
}

/** One internal note per AWB. Only admins receive it from the API. */
function internalNotesText(s: Shipment): string {
  return (s.internalNotes ?? "").trim() || "-";
}

/** Dates are exported as the plain string "DD MM YYYY" (e.g. "06 11 2026"). */
function formatTanggalDDMMYYYY(tanggal: string): string {
  const [y, m, d] = tanggal.slice(0, 10).split("-");
  if (!y || !m || !d) return tanggal;
  return `${d} ${m} ${y}`;
}

/** Forces a cell to be text (="...") so Excel / Google Sheets never re-parse "06 11 2026" as a regional date
 * (11/6/2026, 6-Nov-26). Every date row therefore renders identically and left-aligned. Empty stays empty. */
function dateCell(text: string): string {
  return text ? `="${text}"` : "";
}

/** Digit-only identifiers (reference, AWB, client id) are forced to text so leading zeros / long numbers survive. */
function asText(v: string | undefined | null): string {
  const t = (v ?? "").trim();
  return /^\d+$/.test(t) ? `="${t}"` : t;
}

/** Koli lists ("62949,62951") are forced to text so Excel never reads the comma as a thousands separator and merges them into one number. Empty / "-" stay empty. */
function koliListCell(v: string | number | null | undefined): string {
  const t = String(v ?? "").trim();
  if (!t || t === "-") return "";
  return /^[\d :,;\- ]+$/.test(t) ? `="${t}"` : t;
}

/** Empty marker for optional numeric/date cells ("-" would turn the whole column into text). */
const blankIfDash = (v: string | number | null | undefined): string | number => (v == null || v === "-" ? "" : v);

function lastUpdateText(s: Shipment): string {
  const last = s.timeline[s.timeline.length - 1];
  if (!last) return "";
  return dateCell(`${formatTanggalDDMMYYYY(last.tanggal)} ${last.jam}`);
}

function receivedAtText(s: Shipment): string {
  if (!s.pod) return "";
  return dateCell(`${formatTanggalDDMMYYYY(s.pod.tanggal)} ${s.pod.jam}`);
}

const COLUMNS = [
  "Referensi",
  "AWB",
  "Client ID",
  "Tanggal Order",
  "Tanggal Di Pickup",
  "Pengirim",
  "Asal",
  "Penerima",
  "Tujuan",
  "Service",
  "Min (Kg)",
  "Berat Final (Kg)",
  "Total Koli",
  "Koli Packing Kayu",
  "Asuransi",
  "Koli Diasuransi",
  "Nilai Asuransi (Rp)",
  "DO Balik",
  "Estimasi Tiba",
  "Diterima Oleh",
  "Tanggal & Waktu Diterima",
  "Keterangan",
  "Keterangan Tracking Terbaru",
  "Keterangan Internal",
  "Status",
  "KPI Percentage",
  "Status Kendala",
  "Truck",
  "Driver",
  "Last Update",
] as const;

const INTERNAL_COLUMN = COLUMNS.indexOf("Keterangan Internal");

function pickupDateOf(s: Shipment): string | undefined {
  const events = s.timeline ?? [];
  return events.find((e) => e.ltlStage === "PICKED_UP" || (e.type === "Di pickup" && !e.ltlStage))?.tanggal ?? s.pickupAt;
}

function deliveredDateOf(s: Shipment): string | undefined {
  const events = s.timeline ?? [];
  return s.deliveredAt ?? events.find((e) => e.ltlStage === "DELIVERED")?.tanggal ?? (s.status === "Selesai / Terkirim" ? s.pod?.tanggal ?? events.find((e) => e.type === "Selesai / Terkirim")?.tanggal : undefined);
}

/** Effective SLA = base Target Hari + Packing Kayu (+1); null when no base SLA. */
function effectiveSla(s: Shipment): number | null {
  return effectiveSlaDays(s.slaValue, { packingKayu: s.packingKayu, woodenPackingColli: s.woodenPackingColli, asuransi: s.asuransi });
}

/** Estimasi Tiba = first Di-Pickup date + Target Hari (Mon-Sat, Sundays + holidays skipped). Derived here so rows saved before that rule stay consistent with KPI.
 * Before pickup there is no ETA (never the order date): undefined -> "Menunggu Pickup". */
function effectiveEta(s: Shipment): string | undefined {
  const pickup = pickupDateOf(s);
  return etaFromPickup(pickup ?? null, effectiveSla(s), getHolidaySet()) ?? undefined;
}

/** KPI Percentage: first Di-Pickup to Terkirim (Sundays excluded) vs Target Hari. Delivered: actual round(target/actual*100)% (can exceed 100% when early).
 * Picked up but not delivered: "In Progress". Not picked up: "-". Order date is only a fallback for delivered legacy rows with no Di-Pickup log. */
export function kpiPercentageText(s: Shipment): string {
  const delivered = deliveredDateOf(s);
  const pickup = pickupDateOf(s) ?? (delivered ? s.tanggalDibuat : undefined);
  if (!pickup) return "-";
  if (!delivered) return "In Progress";
  const actual = countDeliveryDaysExcludingSunday(pickup, delivered, getHolidaySet());
  const eff = effectiveSla(s);
  if (eff == null) return "100%";
  const target = eff;
  return `${Math.round((target / Math.max(1, actual)) * 100)}%`;
}

/** Status Kendala: every Kendala tracking log, oldest first, as "Kendala (dd mm yyyy): keterangan" joined by "; ". Empty when none. */
function kendalaText(s: Shipment): string {
  return (s.kendala ?? [])
    .map((k) => `Kendala (${formatTanggalDDMMYYYY(k.tanggal)}): ${k.keterangan?.trim() || k.lokasi?.trim() || "-"}`)
    .join("; ");
}

/** Builds a CSV string from the given shipments (already filtered by the
 * caller) and triggers a real browser download. `includeInternalNotes` is
 * false for the client-facing "Ringkas" export: the Keterangan Internal
 * column (vendor/subcon AWB, internal remarks) is then left out entirely. */
export function exportShipmentsCsv(
  shipments: Shipment[],
  filename = "data-pengiriman.csv",
  { includeInternalNotes = false }: { includeInternalNotes?: boolean } = {},
) {
  const keep = <T,>(cells: readonly T[]): T[] => (includeInternalNotes ? [...cells] : cells.filter((_, i) => i !== INTERNAL_COLUMN));
  const rows = shipments.map((s) => keep([
    s.reference ? asText(s.reference) : "-",
    asText(s.awb),
    s.customerId ? asText(s.customerId) : "-",
    dateCell(formatTanggalDDMMYYYY(s.tanggalDibuat)),
    pickupDateOf(s) ? dateCell(formatTanggalDDMMYYYY(pickupDateOf(s)!.slice(0, 10))) : "",
    s.pengirim.nama,
    s.kotaAsal,
    s.penerima.nama,
    s.kotaTujuan,
    s.layanan,
    "", // Min (Kg): kolom disediakan, angka dikosongkan dulu
    s.beratKg,
    s.jumlahKoli,
    koliListCell(s.woodenPackingColli),
    s.asuransi ? "Ya" : "Tidak",
    koliListCell(s.asuransi ? s.koliAsuransi : null),
    blankIfDash(s.asuransi ? s.nilaiAsuransi : null),
    !s.requiresDoBalik ? "Tidak" : s.doBalikStatus === "returned" ? "Ya (Sudah Kembali)" : "Ya (Belum Kembali)",
    (() => { const e = effectiveEta(s); return e ? dateCell(formatTanggalDDMMYYYY(e)) : ""; })(),
    s.pod?.namaPenerima ?? "-",
    receivedAtText(s),
    stripKeteranganMeta(s.deskripsiBarang),
    s.lastKeterangan?.trim() || "-",
    internalNotesText(s),
    s.status,
    blankIfDash(kpiPercentageText(s)),
    kendalaText(s),
    (() => { const l = shipmentFleets(s); return l.length > 1 ? fleetPlatesLabeled(l) : l[0]?.plate || s.truck.nomorUnit; })(),
    (() => { const l = shipmentFleets(s); return l.length > 1 ? fleetDriversLabeled(l) || "-" : l[0]?.driver || "-"; })(),
    lastUpdateText(s),
  ]));

  const lines = [keep(COLUMNS).join(","), ...rows.map((row) => row.map((v) => csvEscape(String(v))).join(","))];
  // Prefix a UTF-8 BOM so Excel opens the file with correct encoding.
  const csvContent = "﻿" + lines.join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const DRIVER_COLUMNS = [
  "AWB",
  "Tanggal",
  "Asal",
  "Tujuan",
  "Status",
  "Service",
  "Berat Final (Kg)",
  "Koli",
  "Estimasi Tiba",
  "Truck",
] as const;

/** Same CSV/Excel-friendly download as exportShipmentsCsv, but for the
 * driver portal's own shipment shape (DriverShipmentSummary), which is a
 * narrower response than the admin Shipment type. */
export function exportDriverShipmentsCsv(shipments: DriverShipmentSummary[], filename = "data-kiriman-saya.csv") {
  const rows = shipments.map((s) => [
    s.awb,
    dateCell(formatTanggalDDMMYYYY(s.tanggalDibuat)),
    s.kotaAsal,
    s.kotaTujuan,
    s.status,
    s.layanan,
    String(s.beratKg),
    String(s.jumlahKoli),
    s.estimasiTiba ? dateCell(formatTanggalDDMMYYYY(s.estimasiTiba)) : "",
    s.truckNomorUnit ?? "-",
  ]);
  downloadCsv(filename, DRIVER_COLUMNS, rows);
}
