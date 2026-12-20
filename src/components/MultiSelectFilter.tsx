import { Check, ChevronDown, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface MultiSelectOption {
  value: string;
  label: string;
  count?: number;
}

interface MultiSelectFilterProps {
  options: MultiSelectOption[];
  /** Selected values; empty = semua. */
  value: string[];
  onChange: (value: string[]) => void;
  /** Label shown when nothing is selected, e.g. "Semua Client ID". */
  allLabel: string;
  /** Noun used in the summary when several are picked, e.g. "Client ID" -> "3 Client ID". */
  noun: string;
  ariaLabel?: string;
  className?: string;
}

/** Compact filter dropdown with checkboxes. Nothing ticked means "semua". */
export function MultiSelectFilter({ options, value, onChange, allLabel, noun, ariaLabel, className = "" }: MultiSelectFilterProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent | TouchEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const summary =
    value.length === 0 ? allLabel : value.length <= 2 ? value.map(labelOf).join(", ") : `${value.length} ${noun}`;

  function toggle(v: string) {
    onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 ${
          value.length ? "border-blue-300 bg-blue-50 text-blue-900" : "border-slate-300 bg-white"
        }`}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown size={15} className="shrink-0 text-slate-400" />
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 z-30 mt-1 w-full min-w-[14rem] sm:left-auto sm:right-0 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg sm:w-auto"
        >
          <button
            type="button"
            role="option"
            aria-selected={value.length === 0}
            onClick={() => onChange([])}
            className="flex w-full items-center gap-2.5 border-b border-slate-100 px-3 py-2.5 text-left text-sm font-medium hover:bg-slate-50"
          >
            <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${value.length === 0 ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300"}`}>
              {value.length === 0 && <Check size={12} strokeWidth={3} />}
            </span>
            {allLabel}
          </button>
          <div className="max-h-72 overflow-y-auto py-1">
            {options.length === 0 && <p className="px-3 py-2 text-sm text-slate-400">Tidak ada pilihan.</p>}
            {options.map((o) => {
              const checked = value.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  onClick={() => toggle(o.value)}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-slate-50"
                >
                  <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300"}`}>
                    {checked && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.count !== undefined && <span className="text-xs text-slate-400">{o.count.toLocaleString("id-ID")}</span>}
                </button>
              );
            })}
          </div>
          {value.length > 0 && (
            <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-xs">
              <span className="text-slate-500">{value.length} dipilih</span>
              <button type="button" onClick={() => onChange([])} className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-slate-800">
                <X size={12} /> Hapus pilihan
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
