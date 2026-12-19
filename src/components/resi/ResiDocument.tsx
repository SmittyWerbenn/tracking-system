import { forwardRef } from "react";
import { Package, User } from "lucide-react";
import { QRCode } from "../QRCode";
import { StatusBadge } from "../StatusBadge";
import type { Shipment } from "../../types";
import { effectiveSlaDays } from "../../utils/sla";
import { formatJam, formatTanggalPanjang } from "../../utils/format";
import gmsLogoMark from "../../assets/icon-mark.png";

/** Fields the printed resi shows. Never add internal data here (Status Email, Keterangan Internal,
 * truck/driver, mitra, claim info): this exact component is also served on the public resi link. */
export type ResiShipment = Pick<
  Shipment,
  | "awb"
  | "status"
  | "pengirim"
  | "penerima"
  | "alamatAsal"
  | "kotaAsal"
  | "alamatTujuan"
  | "kotaTujuan"
  | "deskripsiBarang"
  | "layanan"
  | "beratKg"
  | "jumlahKoli"
  | "estimasiTiba"
  | "asuransi"
  | "koliAsuransi"
  | "nilaiAsuransi"
> &
  Partial<
    Pick<
      Shipment,
      | "reference"
      | "customerId"
      | "slaValue"
      | "requiresDoBalik"
      | "doBalikStatus"
      | "woodenPackingColli"
      | "packingKayu"
      | "hasTransit"
      | "fotoBarang"
      | "fotoSuratJalan"
      | "pod"
      | "timeline"
      | "pickupAt"
    >
  >;

/** internal = lengkap; external = tanpa ETA / Estimasi Tiba / Nilai Asuransi dan tanpa telepon, email & alamat pengirim. */
export type ResiVariant = "internal" | "external";

/** A4 width in CSS px (210mm at 96dpi). The PDF page is exactly this wide; its height is the rendered height. */
export const RESI_WIDTH_PX = 794;

interface Props {
  shipment: ResiShipment;
  variant: ResiVariant;
  trackingUrl: string;
}

const LABEL = "text-[8.5px] font-semibold uppercase leading-[1.3] tracking-wide text-slate-400";
const VALUE = "text-[10.5px] font-medium leading-[1.35] text-slate-800";
const commaSpace = (v: string) => v.replace(/,(?!\s)/g, ", ");

function Field({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 [overflow-wrap:anywhere] ${wide ? "col-span-2" : ""}`}>
      <p className={LABEL}>{label}</p>
      <div className={VALUE}>{children}</div>
    </div>
  );
}

/**
 * The compact printed resi (eAWB): kop in the middle, QR AWB top-left, QR tracking top-right, 6-column details.
 * Fixed at A4 width with plain screen styles (no `print:` variants), so what is measured on screen is exactly
 * what lands in the PDF: no zoom / shrink-to-fit, long text just makes the page taller.
 */
export const ResiDocument = forwardRef<HTMLDivElement, Props>(function ResiDocument({ shipment, variant, trackingUrl }, ref) {
  const external = variant === "external";
  const pickupEvent = (shipment.timeline ?? []).find((e) => e.ltlStage === "PICKED_UP" || (e.type === "Di pickup" && !e.ltlStage));
  const pickupTanggal = pickupEvent?.tanggal?.slice(0, 10) ?? shipment.pickupAt?.slice(0, 10);
  const pickupJam = pickupEvent?.jam;
  const etaDays = shipment.slaValue != null ? effectiveSlaDays(shipment.slaValue, shipment) : null;

  return (
    <div
      ref={ref}
      style={{ width: RESI_WIDTH_PX }}
      className="box-border bg-white px-[38px] py-[30px] font-sans text-slate-900"
      data-resi-document
    >
      <div className="relative flex items-start justify-between gap-3">
        <div className="pointer-events-none absolute left-1/2 top-0 flex -translate-x-1/2 flex-col items-center text-center">
          <p className="text-[9px] font-semibold tracking-[0.2em] text-slate-500">eAWB</p>
          <div className="mt-1 flex items-center gap-1.5">
            <img src={gmsLogoMark} alt="" className="h-6 w-6 object-contain" />
            <span className="text-[15px] font-bold leading-none text-slate-900">GMS Logistics</span>
          </div>
          <p className="mt-1 text-[10px] font-medium text-slate-600">PT Gangsar Mitra Suatama</p>
        </div>
        <div className="flex items-start gap-3">
          <div className="flex shrink-0 flex-col items-center gap-0.5">
            <QRCode data={shipment.awb} size={64} className="p-1" />
            <p className="text-[8px] leading-tight text-slate-400">QR AWB</p>
          </div>
          <div>
            <p className="text-[8.5px] font-medium uppercase tracking-wide text-slate-400">Detail Resi / AWB</p>
            <p className="mt-0.5 font-mono text-[17px] font-bold leading-[1.2] text-slate-900">{shipment.awb}</p>
            {/* No CSS transform here: html2canvas drops word spacing inside scaled text. */}
            <div className="mt-1.5">
              <StatusBadge status={shipment.status} size="sm" timeline={shipment.timeline} />
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-0.5">
          <QRCode data={trackingUrl} size={78} className="p-1" />
          <p className="text-[8px] leading-tight text-slate-400">Scan untuk tracking</p>
        </div>
      </div>

      <div className="mt-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
        {/* Penerima gets the wider column so a long address wraps into fewer lines. */}
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className={`mb-0.5 flex items-center gap-1 ${LABEL}`}>
              <User size={10} /> Pengirim
            </p>
            <p className="text-[10.5px] font-medium leading-[1.35] text-slate-900">{shipment.pengirim.nama}</p>
            {!external && (
              <>
                <p className="text-[10.5px] leading-[1.35] text-slate-500">{shipment.pengirim.telepon}</p>
                <p className="text-[10.5px] leading-[1.35] text-slate-500">{shipment.pengirim.email}</p>
                <p className="mt-0.5 whitespace-pre-line text-[10.5px] leading-[1.35] text-slate-600">{shipment.alamatAsal}</p>
              </>
            )}
            <p className="whitespace-pre-line text-[10.5px] font-medium leading-[1.35] text-slate-700">{shipment.kotaAsal}</p>
          </div>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className={`mb-0.5 flex items-center gap-1 ${LABEL}`}>
              <User size={10} /> Penerima
            </p>
            <p className="text-[10.5px] font-medium leading-[1.35] text-slate-900">{shipment.penerima.nama}</p>
            <p className="text-[10.5px] leading-[1.35] text-slate-500">{shipment.penerima.telepon}</p>
            <p className="text-[10.5px] leading-[1.35] text-slate-500">{shipment.penerima.email}</p>
            <p className="mt-0.5 whitespace-pre-line text-[10.5px] leading-[1.35] text-slate-600">{shipment.alamatTujuan}</p>
            <p className="whitespace-pre-line text-[10.5px] font-medium leading-[1.35] text-slate-700">{shipment.kotaTujuan}</p>
          </div>
        </div>

        <div className="mt-[7px] grid grid-cols-6 gap-x-3 gap-y-1.5 border-t-2 border-slate-500 pt-[7px]">
          {shipment.reference && (
            <Field label="Referensi">
              <span className="break-all font-mono">{shipment.reference}</span>
            </Field>
          )}
          {shipment.customerId && <Field label="Client ID">{shipment.customerId}</Field>}
          <Field label="Layanan">{shipment.layanan}</Field>
          <Field label="Berat Final">{shipment.beratKg} Kg</Field>
          <Field label="Jumlah Koli">{shipment.jumlahKoli} Koli</Field>
          {!external && etaDays != null && <Field label="ETA">{etaDays} Hari Kerja</Field>}
          {!external && (
            <Field label="Estimasi Tiba">{shipment.estimasiTiba ? formatTanggalPanjang(shipment.estimasiTiba) : "Menunggu Pickup"}</Field>
          )}
          <Field label="Asuransi">{shipment.asuransi ? "Ya" : "Tidak"}</Field>
          <Field label="DO Balik" wide>
            {shipment.requiresDoBalik ? (shipment.doBalikStatus === "returned" ? "YA (Sudah Kembali)" : "YA") : "Tidak"}
          </Field>
          <Field label="Koli Packing Kayu">{shipment.woodenPackingColli ? commaSpace(shipment.woodenPackingColli) : "-"}</Field>
          {shipment.asuransi && (
            <>
              <Field label="Koli Diasuransi">{shipment.koliAsuransi ? commaSpace(String(shipment.koliAsuransi)) : "-"}</Field>
              {!external && <Field label="Nilai Asuransi">Rp{shipment.nilaiAsuransi?.toLocaleString("id-ID") ?? "-"}</Field>}
            </>
          )}
        </div>

        <div className="mt-[7px] border-t-2 border-slate-500 pt-[7px]">
          <p className={`mb-0.5 flex items-center gap-1 ${LABEL}`}>
            <Package size={10} /> Deskripsi Barang
          </p>
          <p className="whitespace-pre-line text-justify text-[10.5px] leading-[1.35] text-slate-700 [overflow-wrap:anywhere]">
            {commaSpace(shipment.deskripsiBarang ?? "")}
          </p>
          {(shipment.fotoBarang || shipment.fotoSuratJalan) && (
            <div className="mt-1 flex flex-wrap gap-4">
              {shipment.fotoBarang && (
                <div>
                  <p className="mb-0.5 text-[8.5px] font-medium text-slate-400">Foto Barang</p>
                  <img src={shipment.fotoBarang} crossOrigin="anonymous" alt="Foto barang" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                </div>
              )}
              {shipment.fotoSuratJalan && (
                <div>
                  <p className="mb-0.5 text-[8.5px] font-medium text-slate-400">Foto Surat Jalan</p>
                  <img src={shipment.fotoSuratJalan} crossOrigin="anonymous" alt="Foto surat jalan" className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                </div>
              )}
            </div>
          )}
        </div>

        {(pickupTanggal || pickupJam || shipment.pod) && (
          <div className="mt-[7px] grid grid-cols-4 gap-3 border-t-2 border-slate-500 pt-[7px]">
            <div className="min-w-0">
              <p className="text-[8.5px] leading-[1.3] text-slate-400">Tanggal Pickup</p>
              <p className="text-[10.5px] font-medium leading-[1.35] text-slate-700">{pickupTanggal ? formatTanggalPanjang(pickupTanggal) : "-"}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[8.5px] leading-[1.3] text-slate-400">Waktu Pickup</p>
              <p className="text-[10.5px] font-medium leading-[1.35] text-slate-700">{pickupJam ? `${pickupJam} WIB` : "-"}</p>
            </div>
            {shipment.pod && (
              <>
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="text-[8.5px] leading-[1.3] text-slate-400">Diterima oleh :</p>
                  <p className="text-[10.5px] font-semibold leading-[1.35] text-slate-900">{shipment.pod.namaPenerima}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-[8.5px] leading-[1.3] text-slate-400">Tanggal &amp; Waktu Diterima :</p>
                  <p className="text-[10.5px] font-medium leading-[1.35] text-slate-800">
                    {formatTanggalPanjang(shipment.pod.tanggal)} · {formatJam(shipment.pod.jam)}
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
