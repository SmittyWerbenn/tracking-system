import { FileDown, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useShipments } from "../../store/ShipmentContext";
import type { Shipment } from "../../types";
import { resiFilename, sanitizeFilename, todayISO } from "../../utils/format";
import { buildResiPdf, downloadResiPdf } from "../../utils/resiPdf";
import { buildZip, downloadBlob, type ZipEntry } from "../../utils/zip";
import { ResiDocument, type ResiVariant } from "./ResiDocument";
import { ResiVersionToggle } from "./ResiVersionToggle";

/** Each eAWB is rendered and rasterised in the browser, so keep one export to a size phones can handle. */
export const MAX_PDF_EXPORT = 100;
/** How many shipment details are fetched ahead while the current PDF renders. */
const PREFETCH = 3;

const VARIANT_LABEL: Record<ResiVariant, string> = { internal: "Internal", external: "External" };

type Progress = { done: number; total: number };

interface Props {
  /** Number of shipments matching the active filters (same as Export CSV). */
  total: number;
  /** Loads every shipment matching the active filters (all pages). */
  loadShipments: () => Promise<Shipment[]>;
  /** Front of the ZIP name: client name(s) of the Client ID filter, or "Gms Logistics". */
  filePrefix: string;
}

/**
 * "Export PDF" on Data Pengiriman: asks Internal / External (same choice as "Versi resi" on the detail page),
 * then builds one eAWB PDF per shipment with the exact same <ResiDocument> + buildResiPdf as Download Resi.
 * One result = that PDF; several = a ZIP with "{AWB}.pdf" per shipment.
 */
export function ExportResiPdfButton({ total, loadShipments, filePrefix }: Props) {
  const { getByAwb } = useShipments();
  const [open, setOpen] = useState(false);
  const [variant, setVariant] = useState<ResiVariant>("internal");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [current, setCurrent] = useState<Shipment | null>(null);
  const docRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef(false);
  // Horizontal shift (px) so the popover never runs off the right edge on narrow screens.
  const [shift, setShift] = useState(0);
  const busy = progress !== null;
  const tooMany = total > MAX_PDF_EXPORT;

  useEffect(() => {
    if (!open || busy) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, busy]);

  async function runExport() {
    if (busy || total === 0 || tooMany) return;
    cancelRef.current = false;
    setMessage(null);
    setProgress({ done: 0, total });
    const failed: string[] = [];
    const files: ZipEntry[] = [];
    try {
      const list = await loadShipments();
      if (list.length > MAX_PDF_EXPORT) {
        setMessage({ tone: "error", text: `Maksimal ${MAX_PDF_EXPORT} eAWB per export. Persempit filter dulu.` });
        return;
      }
      setProgress({ done: 0, total: list.length });
      const details: (Promise<Shipment | null> | null)[] = list.map(() => null);
      const load = (i: number) => (details[i] ??= getByAwb(list[i].awb));

      let single: { title: string; pdf: Awaited<ReturnType<typeof buildResiPdf>> } | null = null;
      for (let i = 0; i < list.length; i++) {
        if (cancelRef.current) {
          setMessage({ tone: "info", text: "Export PDF dibatalkan." });
          return;
        }
        for (let j = i; j < Math.min(i + 1 + PREFETCH, list.length); j++) load(j);
        const awb = list[i].awb;
        try {
          const shipment = await load(i);
          details[i] = null;
          if (!shipment) throw new Error("detail tidak ditemukan");
          flushSync(() => setCurrent(shipment));
          const el = docRef.current;
          if (!el) throw new Error("render gagal");
          const title = `${resiFilename(shipment.awb, shipment.penerima.nama)} (${VARIANT_LABEL[variant]})`;
          const pdf = await buildResiPdf(el, { title });
          if (list.length === 1) single = { title, pdf };
          else files.push({ name: `${sanitizeFilename(awb)}.pdf`, data: new Uint8Array(pdf.output("arraybuffer")) });
        } catch {
          failed.push(awb);
        }
        setProgress({ done: i + 1, total: list.length });
      }

      if (single) downloadResiPdf(single.pdf, single.title);
      else if (files.length) downloadBlob(buildZip(files), `${filePrefix}_eAWB-${VARIANT_LABEL[variant]}_${todayISO()}.zip`);

      if (failed.length) {
        const shown = failed.slice(0, 5).join(", ") + (failed.length > 5 ? ` dan ${failed.length - 5} lainnya` : "");
        setMessage({ tone: "error", text: `${list.length - failed.length} PDF dibuat, ${failed.length} gagal: ${shown}.` });
      } else {
        setOpen(false);
      }
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? `Gagal export PDF: ${err.message}` : "Gagal export PDF." });
    } finally {
      setCurrent(null);
      setProgress(null);
    }
  }

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div ref={boxRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setMessage(null);
          const left = boxRef.current?.getBoundingClientRect().left ?? 0;
          const width = Math.min(320, window.innerWidth - 32);
          setShift(Math.min(0, window.innerWidth - 16 - width - left));
          setOpen((v) => !v);
        }}
        disabled={total === 0}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 max-sm:min-h-10 max-sm:w-full max-sm:px-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
      >
        {busy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
        {progress ? `PDF ${progress.done}/${progress.total}` : "Export PDF"}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Export PDF eAWB"
          style={{ left: shift }}
          className="absolute top-full z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-800">Export PDF eAWB</p>
            {!busy && (
              <button type="button" onClick={() => setOpen(false)} className="text-slate-400 hover:text-slate-700" aria-label="Tutup">
                <X size={16} />
              </button>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <span className="pl-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Versi resi</span>
            <div className={busy ? "pointer-events-none opacity-60" : ""}>
              <ResiVersionToggle value={variant} onChange={setVariant} />
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {total.toLocaleString("id-ID")} eAWB sesuai filter aktif. {total > 1 ? "Diunduh sebagai ZIP, satu PDF per AWB." : "Diunduh sebagai PDF."}
          </p>
          {tooMany && (
            <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
              Maksimal {MAX_PDF_EXPORT} eAWB per export. Persempit filter (tanggal, status, atau Client ID) dulu.
            </p>
          )}
          {progress && (
            <div className="mt-3">
              <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-rose-500 transition-[width]" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Membuat PDF {progress.done}/{progress.total}. Biarkan halaman ini tetap terbuka.
              </p>
            </div>
          )}
          {message && (
            <p className={`mt-2 rounded-md px-2 py-1.5 text-xs ${message.tone === "error" ? "bg-rose-50 text-rose-800" : "bg-slate-50 text-slate-600"}`}>{message.text}</p>
          )}
          <div className="mt-3 flex justify-end gap-2">
            {busy ? (
              <button
                type="button"
                onClick={() => (cancelRef.current = true)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
            ) : (
              <button
                type="button"
                onClick={runExport}
                disabled={total === 0 || tooMany}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <FileDown size={15} /> Unduh PDF
              </button>
            )}
          </div>
        </div>
      )}

      {/* Off-screen A4 resi, the same component Download Resi uses on the detail page. */}
      {current && (
        <div aria-hidden className="no-print pointer-events-none fixed top-0 -left-[10000px]">
          <ResiDocument ref={docRef} shipment={current} variant={variant} />
        </div>
      )}
    </div>
  );
}
