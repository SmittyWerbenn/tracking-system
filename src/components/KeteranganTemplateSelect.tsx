import type { ReactNode } from "react";
import { FileText, Ship, Truck } from "lucide-react";
import type { Shipment } from "../types";
import { isInterIslandDestination, renderTransitPreset, TRANSIT_PRESETS } from "../utils/transitPresets";

const selectClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";

/** Quick keterangan presets for "Proses Dooring". Stored text stays Indonesian (English wording lives in trackingI18n.ts). */
const DOORING_PRESETS = [
  "Pengantaran (dooring) ke alamat penerima telah dijadwalkan",
  "Pengantaran (dooring) Terjadwal",
];

interface Props {
  label?: string;
  icon?: ReactNode;
  options: string[];
  /** Current Keterangan: the matching template shows as selected; hand-edited text falls back to the placeholder. */
  value: string;
  onPick: (keterangan: string) => void;
}

/** Dropdown of Keterangan templates, shown above the textarea. Picking one fills the text, which stays editable. */
export function KeteranganTemplateSelect({ label = "Template keterangan", icon = <FileText size={16} />, options, value, onPick }: Props) {
  return (
    <label className="mb-2 block">
      <span className="mb-1.5 flex items-center gap-1 text-sm font-semibold text-slate-600">
        {icon} {label}
      </span>
      <select className={selectClass} value={options.includes(value) ? value : ""} onChange={(e) => onPick(e.target.value)}>
        <option value="" disabled>
          Pilih template keterangan
        </option>
        {options.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Templates for "Proses Dooring". */
export function DooringTemplateSelect({ value, onPick }: Pick<Props, "value" | "onPick">) {
  return <KeteranganTemplateSelect label="Template keterangan dooring" icon={<Truck size={16} />} options={DOORING_PRESETS} value={value} onPick={onPick} />;
}

interface TransitProps {
  shipment: Pick<Shipment, "kotaAsal" | "kotaTujuan" | "estimasiTiba">;
  value: string;
  /** The status' own default texts, listed first when they are not already a transit template. */
  extra?: string[];
  /** `lokasi` is a suggestion the parent applies only while Lokasi is still empty or auto-filled; undefined for `extra` texts. */
  onPick: (keterangan: string, lokasi?: string) => void;
}

/** Templates for "Dalam Perjalanan", each with a Lokasi suggestion. */
export function TransitTemplateSelect({ shipment, value, extra = [], onPick }: TransitProps) {
  const presets = TRANSIT_PRESETS.map((p) => renderTransitPreset(p, shipment));
  const options = [...new Set([...extra, ...presets.map((p) => p.keterangan)])];
  return (
    <KeteranganTemplateSelect
      label={`Template keterangan perjalanan${isInterIslandDestination(shipment.kotaTujuan) ? " (rute antar-pulau)" : ""}`}
      icon={<Ship size={16} />}
      options={options}
      value={value}
      onPick={(k) => onPick(k, presets.find((p) => p.keterangan === k)?.lokasi)}
    />
  );
}
