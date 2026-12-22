import { AlertTriangle, Handshake, Loader2 } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../store/AuthContext";
import { useMitras } from "../store/MitraContext";
import { useShipments } from "../store/ShipmentContext";
import type { Shipment } from "../types";
import { actionClass } from "./ActionButton";
import { useToast } from "./Toast";

type Props = {
  shipment: Pick<Shipment, "awb" | "status" | "kotaAsal" | "kotaTujuan" | "mitraId" | "mitraNama">;
  onDone: () => unknown;
};

/** "Teruskan ke Mitra" in the Aksi column of Data Pengiriman (Superadmin / GMS-Admin only): forward, move or withdraw a resi.
 * Hold and closed orders are refused by the API, so there the dialog only shows who the resi was forwarded to. */
export function ForwardMitraAction({ shipment, onDone }: Props) {
  const { profile } = useAuth();
  const { activeMitras } = useMitras();
  const { assignMitra } = useShipments();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (profile?.role !== "Superadmin" && profile?.role !== "Admin") return null;
  const current = shipment.mitraId ?? "";
  const currentName = shipment.mitraNama ?? shipment.mitraId;
  const isHold = shipment.status === "Hold";
  const isFinal = shipment.status === "Selesai / Terkirim" || shipment.status === "Dibatalkan";
  if (isFinal && !current) return null;
  const readOnly = isHold || isFinal;
  const label = current ? `Mitra: ${currentName}` : "Teruskan ke Mitra";

  async function submit(mitraId: string | null) {
    setPending(true);
    setError(null);
    const result = await assignMitra(shipment.awb, mitraId);
    setPending(false);
    if (!result.ok) return setError(result.error);
    setOpen(false);
    toast(mitraId ? `Resi ${shipment.awb} diteruskan ke Mitra.` : `Resi ${shipment.awb} ditarik dari Mitra.`);
    await onDone();
  }

  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={() => {
          setSelected(current);
          setError(null);
          setOpen(true);
        }}
        className={actionClass(current ? "success" : "neutral")}
      >
        <Handshake size={16} />
      </button>

      {/* Portal: the Aksi column is sticky (own stacking context), so an overlay rendered inside it would sit under the other rows. */}
      {open && createPortal(
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" aria-label="Teruskan ke Mitra" className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <Handshake size={18} className="text-blue-800" /> Teruskan ke Mitra
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              <span className="font-mono font-semibold text-slate-900">{shipment.awb}</span> · {shipment.kotaAsal} → {shipment.kotaTujuan}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {current ? <>Saat ini diteruskan ke <span className="font-semibold">{currentName}</span>.</> : "Belum diteruskan ke Mitra manapun."}
            </p>

            {readOnly ? (
              <p className="mt-3 text-sm font-medium text-amber-700">
                {isHold ? "Pesanan sedang di-Hold. Lepas Hold dulu sebelum mengubah Mitra." : "Pengiriman sudah selesai, jadi Mitra tidak bisa diubah lagi."}
              </p>
            ) : (
              <>
                <label className="mt-4 block">
                  <span className="mb-1.5 block text-xs font-medium text-slate-600">Pilih Mitra</span>
                  <select
                    value={selected}
                    onChange={(e) => setSelected(e.target.value)}
                    disabled={pending}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">- Pilih Mitra -</option>
                    {current && !activeMitras.some((m) => m.kodeMitra === current) && <option value={current}>{currentName} (nonaktif)</option>}
                    {activeMitras.map((m) => (
                      <option key={m.kodeMitra} value={m.kodeMitra}>
                        {m.nama} ({m.kodeMitra})
                      </option>
                    ))}
                  </select>
                </label>
                <p className="mt-2 text-xs text-slate-500">
                  Setelah Terkirim, resi terkunci untuk Mitra dan hilang dari akunnya dalam 24 jam.
                </p>
              </>
            )}

            {error && (
              <p className="mt-3 flex items-start gap-1.5 text-sm font-medium text-red-600">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}
              </p>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              {!readOnly && current && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => submit(null)}
                  className="mr-auto rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
                >
                  Tarik dari Mitra
                </button>
              )}
              <button
                type="button"
                disabled={pending}
                onClick={() => setOpen(false)}
                className="rounded-lg border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
              >
                Tutup
              </button>
              {!readOnly && (
                <button
                  type="button"
                  disabled={pending || !selected || selected === current}
                  onClick={() => submit(selected)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-60"
                >
                  {pending && <Loader2 size={14} className="animate-spin" />} Teruskan
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
