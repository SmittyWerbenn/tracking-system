import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Shipment } from "../types";
import { formatTanggalPendek, stripKeteranganMeta } from "../utils/format";
import { adminPath } from "../utils/urls";
import { isLtlShipment } from "../utils/trackingChoices";
import { DoBalikBadge } from "./DoBalikBadge";
import { PhotoUploadBadge } from "./PhotoUploadBadge";

function Field({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-[11px] text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-[13px] font-medium text-slate-800">{children}</dd>
    </div>
  );
}

interface Props {
  shipment: Shipment;
  /** Same extra columns as the table's "Detail" view. */
  detail: boolean;
  pickup?: string;
  lastUpdate: string;
  /** Rendered by the list, so the table and the cards always show the same status, armada and actions. */
  status: ReactNode;
  truck: ReactNode;
  driver: ReactNode;
  actions: ReactNode;
}

/** One row of Data Pengiriman as a card ("Kotak" layout). LTL cargo moves between several units, so its card has no truck / driver. */
export function ShipmentCard({ shipment: s, detail, pickup, lastUpdate, status, truck, driver, actions }: Props) {
  const delivered = s.status === "Selesai / Terkirim";
  return (
    <li className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <Link to={adminPath(`/resi/${s.awb}`)} className="break-all font-mono text-base font-bold text-slate-900 hover:underline">
              {s.awb}
            </Link>
            {s.reference && <p className="break-words text-xs text-slate-500">Ref: {s.reference}</p>}
          </div>
          <div>{status}</div>
        </div>

        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-slate-800">
          <span>{s.kotaAsal}</span>
          <ArrowRight size={15} className="shrink-0 text-slate-400" aria-label="ke" />
          <span>{s.kotaTujuan}</span>
        </p>

        <div className="flex flex-wrap gap-1.5">
          <DoBalikBadge shipment={s} />
          <PhotoUploadBadge label="Receive" uploaded={s.hasReceivePhoto} delivered={delivered} />
          <PhotoUploadBadge label="POD" uploaded={s.hasPodPhoto} delivered={delivered} />
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          <Field label="Pengirim">{s.pengirim.nama || "-"}</Field>
          <Field label="Penerima">{s.penerima.nama || "-"}</Field>
          <Field label="Tanggal order">{formatTanggalPendek(s.tanggalDibuat)}</Field>
          <Field label="Di-Pickup">{pickup ? formatTanggalPendek(pickup) : "-"}</Field>
          {!isLtlShipment(s) && (
            <>
              <Field label="Truck">{truck}</Field>
              <Field label="Driver">{driver}</Field>
            </>
          )}
          {detail && (
            <>
              <Field label="Client ID">{s.customerId ?? "-"}</Field>
              <Field label="Service">{s.layanan}</Field>
              <Field label="Berat Final (Kg)">{s.beratKg}</Field>
              <Field label="Koli">{s.jumlahKoli}</Field>
              <Field label="Estimasi Tiba">{s.estimasiTiba ? formatTanggalPendek(s.estimasiTiba) : "Menunggu Pickup"}</Field>
              <Field label="Diterima">{s.pod ? `${formatTanggalPendek(s.pod.tanggal)}, ${s.pod.jam}` : "-"}</Field>
              <Field label="Diterima Oleh" wide>{s.pod?.namaPenerima ?? "-"}</Field>
              <Field label="Keterangan" wide>{stripKeteranganMeta(s.deskripsiBarang) || "-"}</Field>
            </>
          )}
          <Field label="Last update" wide>{lastUpdate}</Field>
        </dl>

        {s.internalNotes?.trim() && (
          <p data-internal-note className="no-print break-words text-xs text-amber-700 print:hidden">
            [Internal] {s.internalNotes}
          </p>
        )}
      </div>

      {/* Finger-sized targets. Direct children only: the actions also render their own dialogs in here. */}
      <div className="no-print flex flex-wrap gap-2 border-t border-slate-100 px-4 py-3 [&>a]:h-10 [&>a]:min-w-10 [&>button]:h-10 [&>button]:min-w-10">
        {actions}
      </div>
    </li>
  );
}
