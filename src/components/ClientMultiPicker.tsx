import { Check, Search, X } from "lucide-react";
import { useMemo, useState } from "react";

export interface ClientPickerOption {
  customerId: string;
  nama: string | null;
}

interface ClientMultiPickerProps {
  options: ClientPickerOption[];
  value: string[];
  onChange: (value: string[]) => void;
  invalid?: boolean;
}

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Pick one or more Client IDs for a user account: chips for the chosen ones, a searchable checkbox list below. */
export function ClientMultiPicker({ options, value, onChange, invalid }: ClientMultiPickerProps) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () => (q ? options.filter((o) => o.customerId.toLowerCase().includes(q) || (o.nama ?? "").toLowerCase().includes(q)) : options),
    [options, q],
  );
  const namaOf = (id: string) => options.find((o) => sameId(o.customerId, id))?.nama ?? null;
  const isOn = (id: string) => value.some((v) => sameId(v, id));
  const toggle = (id: string) => onChange(isOn(id) ? value.filter((v) => !sameId(v, id)) : [...value, id]);

  return (
    <div className={`rounded-lg border ${invalid ? "border-rose-300" : "border-slate-300"} bg-white`}>
      <div className="flex min-h-[2.75rem] flex-wrap items-center gap-1.5 border-b border-slate-100 p-2">
        {value.length === 0 && <span className="px-1 text-sm text-slate-400">Belum ada Client dipilih</span>}
        {value.map((id) => (
          <span key={id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-blue-900">
            <span className="truncate" title={namaOf(id) ?? id}>{id}</span>
            <button
              type="button"
              onClick={() => toggle(id)}
              aria-label={`Hapus ${id}`}
              className="rounded-full p-0.5 text-blue-500 hover:bg-blue-100 hover:text-blue-800"
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
      <div className="relative border-b border-slate-100">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari Client ID atau nama..."
          aria-label="Cari Client"
          className="w-full rounded-none bg-transparent py-2 pl-8 pr-3 text-sm focus:outline-none"
        />
      </div>
      <div role="listbox" aria-multiselectable="true" className="max-h-48 overflow-y-auto py-1">
        {shown.length === 0 && <p className="px-3 py-2 text-sm text-slate-400">Client tidak ditemukan.</p>}
        {shown.map((o) => {
          const on = isOn(o.customerId);
          return (
            <button
              key={o.customerId}
              type="button"
              role="option"
              aria-selected={on}
              onClick={() => toggle(o.customerId)}
              className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-sm hover:bg-slate-50"
            >
              <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300"}`}>
                {on && <Check size={12} strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span className="font-medium text-slate-800">{o.customerId}</span>
                {o.nama && o.nama !== o.customerId && <span className="text-slate-500"> - {o.nama}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
