import { Check } from "lucide-react";
import type { ResiVariant } from "./ResiDocument";

const OPTIONS: { value: ResiVariant; label: string; title: string }[] = [
  { value: "external", label: "External", title: "Resi tanpa ETA, telepon & alamat pengirim (kota pengirim tetap tampil)" },
  { value: "internal", label: "Internal", title: "Resi lengkap untuk internal GMS" },
];

/**
 * Pilihan versi resi (bukan tombol aksi): segmented control netral berbentuk pil.
 * Opsi terpilih = pil putih dengan tanda centang, opsi lain teks abu-abu.
 */
export function ResiVersionToggle({ value, onChange }: { value: ResiVariant; onChange: (v: ResiVariant) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Versi resi"
      className="inline-flex h-[38px] items-stretch rounded-full border border-slate-300 bg-slate-100 p-0.5 text-sm font-medium"
    >
      {OPTIONS.map((o) => {
        const selected = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={selected}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={`inline-flex items-center gap-1 rounded-full px-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
              selected ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {selected && <Check size={14} aria-hidden="true" />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
