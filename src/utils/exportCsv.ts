import type { Shipment } from "../types";
import { downloadCsv } from "./csv";
import type { DriverShipmentSummary } from "./driverApi";
import { getHolidaySet } from "./holidays";
import { dateCell, formatTanggalDDMMYYYY, shipmentsCsvText } from "./shipmentCsv";

/** Builds a CSV string from the given shipments (already filtered by the
 * caller) and triggers a real browser download. See shipmentCsv.ts for the columns. */
export function exportShipmentsCsv(
  shipments: Shipment[],
  filename = "data-pengiriman.csv",
  { includeInternalNotes = false }: { includeInternalNotes?: boolean } = {},
) {
  const csvContent = shipmentsCsvText(shipments, { includeInternalNotes, holidays: getHolidaySet() });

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
