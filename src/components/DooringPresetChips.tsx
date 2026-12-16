import { FileText, Truck } from "lucide-react";

/** Quick keterangan presets for "Proses Dooring". Stored text stays Indonesian (English wording lives in trackingI18n.ts). */
export const DOORING_PRESETS = [
  "Pengantaran (dooring) ke alamat penerima telah dijadwalkan",
  "Pengantaran (dooring) Terjadwal",
];

/** Chips shown above Keterangan while the status is "Proses Dooring". Picking one swaps the text; the textarea stays editable. */
export function DooringPresetChips({ onPick }: { onPick: (keterangan: string) => void }) {
  return (
    <div className="mb-2">
      <p className="mb-1.5 flex items-center gap-1 text-sm font-semibold text-slate-600">
        <Truck size={16} /> Template keterangan dooring
      </p>
      <div className="flex flex-wrap gap-2">
        {DOORING_PRESETS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => onPick(t)}
            className="inline-flex items-start gap-2 rounded-xl border border-slate-400 bg-slate-100 px-3 py-2 text-left text-[15px] font-medium leading-snug text-slate-700 shadow-sm hover:border-blue-500 hover:bg-slate-200 hover:text-blue-700"
          >
            <FileText size={16} className="mt-0.5 shrink-0 text-slate-500" aria-hidden />
            <span>{t}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
