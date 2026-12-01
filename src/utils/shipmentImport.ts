import type { LayananPengiriman } from "../types";
import { downloadCsv, normalizeHeader } from "./csv";
import type { FleetEntry } from "../types";
import { pairFleets, splitList } from "./fleets";

export { parseCsvText } from "./csv";

export const BULK_TEMPLATE_HEADERS = [
  "Referensi",
  "Nama Pengirim",
  "No HP Pengirim",
  "Email Pengirim",
  "Nama Penerima",
  "No HP Penerima",
  "Email Penerima",
  "Kota Asal",
  "Alamat Asal",
  "Kota Tujuan",
  "Alamat Tujuan",
  "Layanan",
  "Berat Final (Kg)",
  "Jumlah Koli",
  "Deskripsi Barang",
  "Koli Request Packing Kayu (Opsional)",
  "Target Pengiriman Hari (Opsional)",
  "Asuransi (Ya/Tidak)",
  "Koli Diasuransi",
  "Nilai Asuransi (Rp)",
  "DO Balik (Ya/Tidak)",
  "Plat Nomor (Opsional)",
  "Nama Driver (Opsional)",
  "Plat Nomor 2 (Opsional, alternatif)",
  "Driver 2 (Opsional, alternatif)",
  "Plat Nomor 3 (Opsional, alternatif)",
  "Driver 3 (Opsional, alternatif)",
] as const;

export interface BulkRowInput {
  /** Customer's own order id; the AWB the system issues is tied to it (never to the row position). */
  referensi: string;
  pengirimNama: string;
  pengirimTelepon: string;
  pengirimEmail: string;
  penerimaNama: string;
  penerimaTelepon: string;
  penerimaEmail: string;
  kotaAsal: string;
  alamatAsal: string;
  kotaTujuan: string;
  alamatTujuan: string;
  layanan: string;
  beratKg: string;
  jumlahKoli: string;
  deskripsiBarang: string;
  nomorPolisiTruck: string;
  slaValue: string;
  asuransi: string;
  koliAsuransi: string;
  nilaiAsuransi: string;
  /** "Ya" / "Tidak"; empty = Tidak. */
  doBalik: string;
  /** Koli numbers requested for wooden packing, free text (e.g. "63244"); empty = none. */
  koliPackingKayu: string;
  /** Driver name(s) of Armada 1.. (comma / semicolon separated, paired with the plates by position). */
  namaDriver: string;
  platNomor2: string;
  driver2: string;
  platNomor3: string;
  driver3: string;
}

const FIELD_ORDER: (keyof BulkRowInput)[] = [
  "referensi",
  "pengirimNama",
  "pengirimTelepon",
  "pengirimEmail",
  "penerimaNama",
  "penerimaTelepon",
  "penerimaEmail",
  "kotaAsal",
  "alamatAsal",
  "kotaTujuan",
  "alamatTujuan",
  "layanan",
  "beratKg",
  "jumlahKoli",
  "deskripsiBarang",
  "koliPackingKayu",
  "slaValue",
  "asuransi",
  "koliAsuransi",
  "nilaiAsuransi",
  "doBalik",
  "nomorPolisiTruck",
  "namaDriver",
  "platNomor2",
  "driver2",
  "platNomor3",
  "driver3",
];

const HEADER_LOOKUP = new Map(BULK_TEMPLATE_HEADERS.map((h, i) => [normalizeHeader(h), FIELD_ORDER[i]]));

// Backward-compatible aliases: old header names still resolve to the same field,
// so files exported with previous headers ("Berat (Kg)", "Berat Total (Kg)") keep working.
const HEADER_ALIASES: [string, keyof BulkRowInput][] = [
  [normalizeHeader("Berat (Kg)"), "beratKg"],
  [normalizeHeader("Berat Total (Kg)"), "beratKg"],
  [normalizeHeader("Nomor Polisi Truck (Opsional)"), "nomorPolisiTruck"],
  [normalizeHeader("Nomor Polisi Truck"), "nomorPolisiTruck"],
  [normalizeHeader("Plat Nomor"), "nomorPolisiTruck"],
  [normalizeHeader("Nama Driver"), "namaDriver"],
  [normalizeHeader("Plat Nomor 2"), "platNomor2"],
  [normalizeHeader("Driver 2"), "driver2"],
  [normalizeHeader("Plat Nomor 3"), "platNomor3"],
  [normalizeHeader("Driver 3"), "driver3"],
  [normalizeHeader("Plat Nomor 2 (Opsional)"), "platNomor2"],
  [normalizeHeader("Driver 2 (Opsional)"), "driver2"],
  [normalizeHeader("Plat Nomor 3 (Opsional)"), "platNomor3"],
  [normalizeHeader("Driver 3 (Opsional)"), "driver3"],
];
for (const [alias, field] of HEADER_ALIASES) {
  if (!HEADER_LOOKUP.has(alias)) HEADER_LOOKUP.set(alias, field);
}

/**
 * Converts a raw 2D table (from CSV parsing or read-excel-file) into row
 * objects, matching the header row against BULK_TEMPLATE_HEADERS
 * (case/spacing-insensitive) so column order in the uploaded file doesn't
 * matter as long as the header names match.
 */
export function tableToBulkRows(table: unknown[][]): {
  rows: BulkRowInput[];
  headerError?: string;
} {
  if (table.length === 0) return { rows: [], headerError: "File kosong." };

  const headerRow = table[0].map((c) => normalizeHeader(String(c ?? "")));
  const fieldByColumn = headerRow.map((h) => HEADER_LOOKUP.get(h));
  const matchedCount = fieldByColumn.filter(Boolean).length;

  if (matchedCount === 0) {
    return {
      rows: [],
      headerError: "Header kolom tidak dikenali. Gunakan template yang disediakan.",
    };
  }

  const rows: BulkRowInput[] = [];
  for (let r = 1; r < table.length; r++) {
    const raw = table[r];
    if (!raw || raw.every((c) => c === null || c === undefined || String(c).trim() === "")) continue;

    const record: Partial<BulkRowInput> = {};
    fieldByColumn.forEach((field, colIndex) => {
      if (!field) return;
      const cell = raw[colIndex];
      record[field] = cell === null || cell === undefined ? "" : String(cell).trim();
    });

    rows.push({
      referensi: record.referensi ?? "",
      pengirimNama: record.pengirimNama ?? "",
      pengirimTelepon: record.pengirimTelepon ?? "",
      pengirimEmail: record.pengirimEmail ?? "",
      penerimaNama: record.penerimaNama ?? "",
      penerimaTelepon: record.penerimaTelepon ?? "",
      penerimaEmail: record.penerimaEmail ?? "",
      kotaAsal: record.kotaAsal ?? "",
      alamatAsal: record.alamatAsal ?? "",
      kotaTujuan: record.kotaTujuan ?? "",
      alamatTujuan: record.alamatTujuan ?? "",
      layanan: record.layanan ?? "",
      beratKg: record.beratKg ?? "",
      jumlahKoli: record.jumlahKoli ?? "",
      deskripsiBarang: record.deskripsiBarang ?? "",
      nomorPolisiTruck: record.nomorPolisiTruck ?? "",
      slaValue: record.slaValue ?? "",
      asuransi: record.asuransi ?? "",
      koliAsuransi: record.koliAsuransi ?? "",
      nilaiAsuransi: record.nilaiAsuransi ?? "",
      doBalik: record.doBalik ?? "",
      koliPackingKayu: record.koliPackingKayu ?? "",
      namaDriver: record.namaDriver ?? "",
      platNomor2: record.platNomor2 ?? "",
      driver2: record.driver2 ?? "",
      platNomor3: record.platNomor3 ?? "",
      driver3: record.driver3 ?? "",
    });
  }

  return { rows };
}

/** Matches an imported layanan against the ACTIVE Master Layanan names
 * (case/whitespace-insensitive) and returns the stored spelling; anything
 * unmatched gets `fallback` (LTL when it's active - same rule the API
 * applies when creating the order). */
export function normalizeLayanan(value: string, activeOptions: string[], fallback: string): LayananPengiriman {
  const v = value.trim().toLowerCase();
  return activeOptions.find((o) => o.toLowerCase() === v) ?? fallback;
}

/** Sample row of the template, keyed by field (not by position) so every value always lands under its own header:
 * adding a column can no longer shift the values after it. */
const TEMPLATE_SAMPLE: BulkRowInput = {
  referensi: "ORD-001",
  pengirimNama: "Contoh Pengirim",
  pengirimTelepon: "0812-3456-7890",
  pengirimEmail: "pengirim@email.com",
  penerimaNama: "Contoh Penerima",
  penerimaTelepon: "0813-9988-2211",
  penerimaEmail: "penerima@email.com",
  kotaAsal: "Jakarta",
  alamatAsal: "Jl. Raya Cakung No. 88",
  kotaTujuan: "Bandung",
  alamatTujuan: "Jl. Soekarno Hatta No. 210",
  layanan: "Regular",
  beratKg: "10",
  jumlahKoli: "1",
  deskripsiBarang: "Contoh isi paket, 1 dus (10kg)",
  nomorPolisiTruck: "B 1234 XY; B 5678 ZZ",
  namaDriver: "Budi; Andi",
  platNomor2: "",
  driver2: "",
  platNomor3: "",
  driver3: "",
  slaValue: "3",
  asuransi: "Ya",
  koliAsuransi: "63244",
  nilaiAsuransi: "1669920",
  doBalik: "Tidak",
  koliPackingKayu: "63244",
};

/** The template's sample row, one value per header in BULK_TEMPLATE_HEADERS order. */
export function bulkTemplateSampleRow(): string[] {
  return FIELD_ORDER.map((field) => TEMPLATE_SAMPLE[field]);
}

/** All armadas of an import row: Plat Nomor / Nama Driver (comma or semicolon lists, paired by position) followed by the optional Plat/Driver 2 and 3 columns. */
export function parseRowFleets(row: Pick<BulkRowInput, "nomorPolisiTruck" | "namaDriver" | "platNomor2" | "driver2" | "platNomor3" | "driver3">): FleetEntry[] {
  const base = pairFleets(splitList(row.nomorPolisiTruck), splitList(row.namaDriver));
  const extra = pairFleets([row.platNomor2, row.platNomor3].map(squash), [row.driver2, row.driver3].map(squash));
  // Merge, then drop repeats: same plate (case/space-insensitive) or, for plate-less rows, the same driver.
  const seenPlate = new Set<string>();
  const seenDriver = new Set<string>();
  const out: FleetEntry[] = [];
  for (const f of [...base, ...extra]) {
    const pk = f.plate.toUpperCase().replace(/\s+/g, "");
    const dk = f.driver.toLowerCase();
    if (pk ? seenPlate.has(pk) : !!dk && seenDriver.has(dk)) continue;
    if (pk) seenPlate.add(pk);
    if (dk) seenDriver.add(dk);
    out.push(f);
  }
  return out;
}

const squash = (v: string) => (v ?? "").replace(/\s+/g, " ").trim();

/** "Ya"/"Tidak" columns (DO Balik, Asuransi): true / false, or null when the cell holds anything else (free text is rejected). Empty = Tidak. */
export function parseYaTidak(value: string): boolean | null {
  const v = value.trim().toLowerCase();
  if (["ya", "y", "yes", "1", "true"].includes(v)) return true;
  if (["", "tidak", "t", "n", "no", "0", "false"].includes(v)) return false;
  return null;
}

export function downloadBulkShipmentTemplate() {
  downloadCsv("template-bulk-pengiriman.csv", BULK_TEMPLATE_HEADERS, [bulkTemplateSampleRow()]);
}
