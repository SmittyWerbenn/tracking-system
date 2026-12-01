import { SearchableSelect } from "./SearchableSelect";
import { Plus, X } from "lucide-react";
import type { ArmadaType, FleetEntry } from "../types";
import { FLEET_MAX_ENTRIES, FLEET_TEXT_MAX } from "../utils/fleets";

export interface ArmadaValue {
  armadaType: ArmadaType;
  truckId: string;
  vehiclePlate: string;
  driverName: string;
  /** Armada / Driver 2+ (free text). Armada 1 is truckId (internal) or vehiclePlate/driverName (vendor). */
  extraFleets?: FleetEntry[];
}

/** Builds the `fleets` API payload from the form value: vendor = every row, internal = Master unit + extras. */
export function armadaFleetsPayload(v: ArmadaValue, trucks: ArmadaTruckOption[]): FleetEntry[] {
  const extras = (v.extraFleets ?? []).filter((f) => f.plate.trim() || f.driver.trim());
  if (v.armadaType === "sewa") {
    return [{ plate: v.vehiclePlate, driver: v.driverName }, ...extras].filter((f) => f.plate.trim() || f.driver.trim());
  }
  const unit = trucks.find((t) => t.id === v.truckId);
  if (!unit || extras.length === 0) return [];
  return [{ plate: unit.nomorUnit, driver: "" }, ...extras];
}

export interface ArmadaTruckOption {
  id: string;
  nomorUnit: string;
  jenis: string;
  driver?: { nama: string; telepon?: string } | null;
}

const inputClass =
  "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";

/** Armada picker shared by Buat Pengiriman and Edit Pengiriman.
 * Internal: Master Armada unit (plate from the list; its registered driver comes with it; empty = Pesanan Terbuka).
 * Vendor (stored as armada_type "sewa"): free-text plate + optional driver note; no registered driver, never in
 * Pesanan Terbuka. The plate (Nopol) may be left empty and filled in later, for Internal and Vendor alike. */
export function ArmadaFields({
  value,
  onChange,
  trucks,
  allowSewa = true,
  internalHint,
}: {
  value: ArmadaValue;
  onChange: (next: ArmadaValue) => void;
  trucks: ArmadaTruckOption[];
  allowSewa?: boolean;
  internalHint?: string;
}) {
  const set = (patch: Partial<ArmadaValue>) => onChange({ ...value, ...patch });
  const selected = trucks.find((t) => t.id === value.truckId);
  const options = trucks.map((t) => ({
    value: t.id,
    label: `${t.nomorUnit} - ${t.jenis}`,
    description: t.driver ? `Driver: ${t.driver.nama}` : undefined,
  }));
  const isSewa = value.armadaType === "sewa";
  const extras = value.extraFleets ?? [];
  const setExtra = (i: number, patch: Partial<FleetEntry>) =>
    set({ extraFleets: extras.map((f, idx) => (idx === i ? { ...f, ...patch } : f)) });
  const canAdd = extras.length + 1 < FLEET_MAX_ENTRIES && (isSewa || !!value.truckId);
  const extraRows = extras.map((f, i) => (
    <div key={i} className="sm:col-span-2 grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <label className="block min-w-0">
        <span className="mb-1.5 block text-xs font-medium text-slate-600">Plat Nomor {i + 2}</span>
        <input maxLength={FLEET_TEXT_MAX} className={`${inputClass} uppercase`} placeholder="mis. B 9456 XYZ" value={f.plate} onChange={(e) => setExtra(i, { plate: e.target.value })} />
      </label>
      <label className="block min-w-0">
        <span className="mb-1.5 block text-xs font-medium text-slate-600">Nama Driver {i + 2} (opsional)</span>
        <input maxLength={FLEET_TEXT_MAX} className={inputClass} placeholder="Nama driver" value={f.driver} onChange={(e) => setExtra(i, { driver: e.target.value })} />
      </label>
      <button
        type="button"
        aria-label={`Hapus Armada ${i + 2}`}
        onClick={() => set({ extraFleets: extras.filter((_, idx) => idx !== i) })}
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 text-slate-500 hover:border-red-300 hover:bg-red-50 hover:text-red-600"
      >
        <X size={16} />
      </button>
    </div>
  ));
  const addButton = (
    <div className="sm:col-span-2">
      <button
        type="button"
        disabled={!canAdd}
        onClick={() => set({ extraFleets: [...extras, { plate: "", driver: "" }] })}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-blue-300 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Plus size={14} /> Tambah Armada / Driver
      </button>
      {!isSewa && !value.truckId && <span className="ml-2 text-[11px] text-slate-400">Pilih Unit Truck 1 dulu.</span>}
    </div>
  );

  return (
    <>
      {allowSewa && (
        <div className="sm:col-span-2" role="radiogroup" aria-label="Tipe Armada">
          <span className="mb-1.5 block text-xs font-medium text-slate-600">Tipe Armada</span>
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm font-semibold">
            {([["internal", "Internal"], ["sewa", "Vendor"]] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={value.armadaType === k}
                // Switching type drops the other type's input so nothing stale is submitted.
                onClick={() => (value.armadaType === k ? undefined : onChange({ armadaType: k, truckId: "", vehiclePlate: "", driverName: "", extraFleets: [] }))}
                className={`rounded-md px-4 py-1.5 transition-colors ${value.armadaType === k ? "bg-blue-900 text-white" : "text-slate-600 hover:bg-slate-50"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {isSewa ? (
        <>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">Plat Nomor 1 (Vendor)</span>
            <input
              maxLength={FLEET_TEXT_MAX}
              className={`${inputClass} uppercase`}
              placeholder="mis. B 9123 XYZ (boleh diisi belakangan)"
              value={value.vehiclePlate}
              onChange={(e) => set({ vehiclePlate: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">Nama Driver 1 (opsional)</span>
            <input
              maxLength={FLEET_TEXT_MAX}
              className={inputClass}
              placeholder="Catatan nama driver vendor"
              value={value.driverName}
              onChange={(e) => set({ driverName: e.target.value })}
            />
          </label>
          {extraRows}
          {addButton}
          <p className="sm:col-span-2 text-[11px] text-slate-400">
            Armada Vendor tidak perlu didaftarkan di Master Armada/Driver, dan pengiriman ini tidak akan muncul di
            "Pesanan Terbuka" portal driver internal.
          </p>
        </>
      ) : (
        <>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">Plat Nomor 1 / Unit Truck</span>
            <SearchableSelect
              options={options}
              value={value.truckId}
              onChange={(v) => set({ truckId: v })}
              placeholder="Pilih Unit Truck (boleh diisi belakangan)"
              emptyLabel="Tidak ada unit truck yang tersedia."
            />
            {internalHint && <p className="mt-1.5 text-[11px] text-slate-400">{internalHint}</p>}
          </div>
          {selected && (
            <div className="sm:col-span-2 flex flex-wrap items-center gap-4 rounded-lg bg-slate-50 px-3.5 py-3 text-sm">
              <span className="font-medium text-slate-700">{selected.nomorUnit}</span>
              <span className="text-slate-500">{selected.jenis}</span>
              <span className="text-slate-500">Driver: {selected.driver?.nama ?? "-"}</span>
              {selected.driver?.telepon && <span className="text-xs text-slate-400">{selected.driver.telepon}</span>}
            </div>
          )}
          {extraRows}
          {addButton}
        </>
      )}
    </>
  );
}
