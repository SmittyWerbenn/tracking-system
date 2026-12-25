import { forwardRef } from "react";
import { Package, User } from "lucide-react";
import { Barcode } from "../Barcode";
import { QRCode } from "../QRCode";
import { StatusBadge } from "../StatusBadge";
import type { Shipment } from "../../types";
import { effectiveSlaDays } from "../../utils/sla";
import { formatJam, formatTanggalPanjang } from "../../utils/format";
import { publicPodUrl } from "../../utils/urls";
import { ResiKop } from "./ResiKop";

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

/** internal = lengkap; external = tanpa ETA / Estimasi Tiba dan tanpa telepon & alamat pengirim (email tidak pernah tampil di resi). */
export type ResiVariant = "internal" | "external";

/** A4 width in CSS px (210mm at 96dpi). The PDF page is exactly this wide; its height is the rendered height. */
export const RESI_WIDTH_PX = 794;

interface Props {
  shipment: ResiShipment;
  variant: ResiVariant;
}

// Label tebal & gelap supaya tetap terbaca saat dicetak hitam-putih.
const LABEL = "text-[8.5px] font-bold uppercase leading-[1.3] tracking-wide text-slate-700";
const VALUE = "text-[10.5px] font-medium leading-[1.35] text-slate-900";
const DIVIDER = "border-t-2 border-slate-800";
const NAVY = "#0B2A5B";
const commaSpace = (v: string) => v.replace(/,(?!\s)/g, ", ");
/** "Banjarmasin Timur, Banjarmasin" -> "Banjarmasin": kota (bagian terakhir) untuk kotak Origin / Destination. */
const cityOf = (v: string | null | undefined) => {
  const parts = (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "-";
};

function Field({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 [overflow-wrap:anywhere] ${wide ? "col-span-2" : ""}`}>
      <p className={LABEL}>{label}</p>
      <div className={VALUE}>{children}</div>
    </div>
  );
}

/**
 * The compact printed resi (eAWB): kop top-left, Resi/AWB + QR AWB center, Origin/Destination + status top-right, 6-column details. No tracking QR, no email (pengirim & penerima).
 * Fixed at A4 width with plain screen styles (no `print:` variants), so what is measured on screen is exactly
 * what lands in the PDF: no zoom / shrink-to-fit, long text just makes the page taller.
 */
export const ResiDocument = forwardRef<HTMLDivElement, Props>(function ResiDocument({ shipment, variant }, ref) {
  const external = variant === "external";
  const pickupEvent = (shipment.timeline ?? []).find((e) => e.ltlStage === "PICKED_UP" || (e.type === "Di pickup" && !e.ltlStage));
  const pickupTanggal = pickupEvent?.tanggal?.slice(0, 10) ?? shipment.pickupAt?.slice(0, 10);
  const pickupJam = pickupEvent?.jam;
  const etaDays = shipment.slaValue != null ? effectiveSlaDays(shipment.slaValue, shipment) : null;

  return (
    <div
      ref={ref}
      style={{ width: RESI_WIDTH_PX }}
      className="box-border bg-white px-[38px] pb-[30px] pt-[40px] font-sans text-slate-900"
      data-resi-document
    >
      {/* Header 3 kolom: kop | Resi/AWB + barcode | Origin/Destination + status (+ QR POD Photo, Internal saja). */}
      <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1.05fr)_minmax(0,1fr)] items-start gap-3">
        <ResiKop className="flex" />
        <div className="flex flex-col items-center text-center">
          <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-700">Resi / AWB</p>
          <p className="mt-0.5 whitespace-nowrap text-[19px] font-extrabold leading-[1.15] tracking-wide text-slate-900">{shipment.awb}</p>
          <Barcode data={shipment.awb} height={38} barWidth={1.3} className="mt-1.5 max-w-full" />
        </div>
        <div className="flex flex-col items-stretch">
          <div className="grid grid-cols-2 overflow-hidden rounded-[3px] border-2 text-center" style={{ borderColor: NAVY }}>
            <p className="py-1 text-[9.5px] font-bold uppercase tracking-wide text-white" style={{ backgroundColor: NAVY }}>Origin</p>
            <p className="border-l-2 py-1 text-[9.5px] font-bold uppercase tracking-wide text-white" style={{ backgroundColor: NAVY, borderColor: "#fff" }}>Destination</p>
            <p className="px-1 py-1.5 text-[13px] font-bold leading-tight text-slate-900 [overflow-wrap:anywhere]">{cityOf(shipment.kotaAsal)}</p>
            <p className="border-l-2 px-1 py-1.5 text-[13px] font-bold leading-tight text-slate-900 [overflow-wrap:anywhere]" style={{ borderColor: NAVY }}>{cityOf(shipment.kotaTujuan)}</p>
          </div>
          {/* No CSS transform here: html2canvas drops word spacing inside scaled text. */}
          <div className={`mt-1.5 flex items-start ${external ? "justify-center" : "justify-between gap-2"}`}>
            <StatusBadge status={shipment.status} size="sm" timeline={shipment.timeline} />
            {/* Internal only: QR to the public POD Photo link (foto surat jalan / DO balik bertanda tangan). Never on External/public. */}
            {!external && (
              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <QRCode data={publicPodUrl(shipment.awb, "pod")} size={46} className="!rounded-none !border-0 !p-0" />
                <p className="text-[7.5px] font-semibold uppercase leading-tight text-slate-700">POD Photo</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-xl border-2 border-slate-800 bg-white px-3.5 py-2.5">
        {/* Penerima gets the wider column so a long address wraps into fewer lines. */}
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className={`mb-0.5 flex items-center gap-1 ${LABEL}`}>
              <User size={10} /> Pengirim
            </p>
            <p className="text-[12px] font-bold leading-[1.3] text-slate-900">{shipment.pengirim.nama}</p>
            {!external && (
              <>
                <p className="text-[10.5px] leading-[1.35] text-slate-800">{shipment.pengirim.telepon}</p>
                <p className="mt-0.5 whitespace-pre-line text-[10.5px] leading-[1.35] text-slate-800">{shipment.alamatAsal}</p>
              </>
            )}
            <p className="whitespace-pre-line text-[10.5px] font-medium leading-[1.35] text-slate-900">{shipment.kotaAsal}</p>
          </div>
          <div className="min-w-0 border-l-2 border-slate-800 pl-4 [overflow-wrap:anywhere]">
            <p className={`mb-0.5 flex items-center gap-1 ${LABEL}`}>
              <User size={10} /> Penerima
            </p>
            <p className="text-[12px] font-bold leading-[1.3] text-slate-900">{shipment.penerima.nama}</p>
            <p className="text-[10.5px] leading-[1.35] text-slate-800">{shipment.penerima.telepon}</p>
            <p className="mt-0.5 whitespace-pre-line text-[10.5px] leading-[1.35] text-slate-800">{shipment.alamatTujuan}</p>
            <p className="whitespace-pre-line text-[10.5px] font-medium leading-[1.35] text-slate-900">{shipment.kotaTujuan}</p>
          </div>
        </div>

        <div className={`mt-[7px] grid grid-cols-6 gap-x-3 gap-y-1.5 ${DIVIDER} pt-[7px]`}>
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
            {shipment.requiresDoBalik ? (
              shipment.doBalikStatus === "returned" ? (
                "YA (Sudah Kembali)"
              ) : (
                <>
                  YA <span className="rounded-[3px] px-1 font-semibold text-slate-900" style={{ backgroundColor: "#FCD34D" }}>(DO BALIK)</span>
                </>
              )
            ) : (
              "Tidak"
            )}
          </Field>
          <Field label="Koli Packing Kayu">{shipment.woodenPackingColli ? commaSpace(shipment.woodenPackingColli) : "-"}</Field>
          {shipment.asuransi && (
            <>
              <Field label="Koli Diasuransi">{shipment.koliAsuransi ? commaSpace(String(shipment.koliAsuransi)) : "-"}</Field>
              {/* Internal & External sama-sama menampilkan Nilai Asuransi; link publik tidak menerima nilainya (null) jadi disembunyikan di sana. */}
              {(!external || shipment.nilaiAsuransi != null) && (
                <Field label="Nilai Asuransi">Rp{shipment.nilaiAsuransi?.toLocaleString("id-ID") ?? "-"}</Field>
              )}
            </>
          )}
        </div>

        <div className={`mt-[7px] ${DIVIDER} pt-[7px]`}>
          <p className={`mb-0.5 flex items-center gap-1 ${LABEL}`}>
            <Package size={10} /> Deskripsi Barang
          </p>
          <p className="whitespace-pre-line text-justify text-[10.5px] leading-[1.35] text-slate-900 [overflow-wrap:anywhere]">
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

        {/* Selalu tampil. Kolom Diterima lebih lebar & tinggi (min-h) supaya ada ruang tanda tangan penerima di resi cetak. */}
        <div className={`mt-[7px] grid grid-cols-[minmax(0,0.9fr)_minmax(0,0.7fr)_minmax(0,1.4fr)_minmax(0,1.2fr)] gap-3 ${DIVIDER} pt-3`}>
            <div className="min-w-0">
              <p className="text-[8.5px] leading-[1.3] text-slate-700">Tanggal Pickup</p>
              <p className="text-[10.5px] font-medium leading-[1.35] text-slate-900">{pickupTanggal ? formatTanggalPanjang(pickupTanggal) : "-"}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[8.5px] leading-[1.3] text-slate-700">Waktu Pickup</p>
              <p className="text-[10.5px] font-medium leading-[1.35] text-slate-900">{pickupJam ? `${pickupJam} WIB` : "-"}</p>
            </div>
            <div className="min-h-[52px] min-w-0 [overflow-wrap:anywhere]">
              <p className="text-[8.5px] leading-[1.3] text-slate-700">Diterima oleh :</p>
              {shipment.pod ? (
                <p className="text-[10.5px] font-semibold leading-[1.35] text-slate-900">{shipment.pod.namaPenerima}</p>
              ) : (
                <div className="h-[28px]" />
              )}
            </div>
            <div className="min-h-[52px] min-w-0">
              <p className="text-[8.5px] leading-[1.3] text-slate-700">Tanggal &amp; Waktu Diterima :</p>
              {shipment.pod ? (
                <p className="text-[10.5px] font-medium leading-[1.35] text-slate-800">
                  {formatTanggalPanjang(shipment.pod.tanggal)} · {formatJam(shipment.pod.jam)}
                </p>
              ) : (
                <div className="h-[28px]" />
              )}
            </div>
          </div>
      </div>
    </div>
  );
});
