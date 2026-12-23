import { FileDown, ImageDown, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useShipments } from "../../store/ShipmentContext";
import type { Shipment } from "../../types";
import { resiFilename, sanitizeFilename, todayISO } from "../../utils/format";
import { buildResiJpg, buildResiPdf } from "../../utils/resiPdf";
import { buildZip, downloadBlob, type ZipEntry } from "../../utils/zip";
import { ResiDocument, type ResiVariant } from "./ResiDocument";
import { ResiVersionToggle } from "./ResiVersionToggle";

/** Each eAWB is rendered and rasterised in the browser, so keep one export to a size phones can handle. */
export const MAX_RESI_EXPORT = 100;
/** How many shipment details are fetched ahead while the current eAWB renders. */
const PREFETCH = 3;

const VARIANT_LABEL: Record<ResiVariant, string> = { internal: "Internal", external: "External" };

type ExportFormat = "pdf" | "jpg";

const FORMATS: Record<ExportFormat, { label: string; icon: typeof FileDown; button: string; submit: string; bar: string }> = {
  pdf: {
    label: "PDF",
    icon: FileDown,
    button: "border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100",
    submit: "bg-rose-600 hover:bg-rose-700",
    bar: "bg-rose-500",
  },
  jpg: {
    label: "JPG",
    icon: ImageDown,
    button: "border-violet-300 bg-violet-50 text-violet-800 hover:bg-violet-100",
    submit: "bg-violet-600 hover:bg-violet-700",
    bar: "bg-violet-500",
  },
};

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
 * "Export PDF" / "Export JPG" on Data Pengiriman: asks External / Internal (same choice as "Versi resi" on the
 * detail page), then builds one eAWB file per shipment with the exact same <ResiDocument> as Download Resi.
 * One result = that file; several = a ZIP with "{AWB}.pdf" / "{AWB}.jpg" per shipment.
 * Both buttons share one popover, so only one export runs at a time.
 */
export function ExportResiButtons({ total, loadShipments, filePrefix }: Props) {
  const { getByAwb } = useShipments();
  const [open, setOpen] = useState(false);
  const [variant, setVariant] = useState<ResiVariant>("external");
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [current, setCurrent] = useState<Shipment | null>(null);
  const docRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef(false);
  // Popover position (px) under the clicked button, pulled left so it never runs off the right edge.
  const [left, setLeft] = useState(0);
  const { label, icon: FormatIcon, submit, bar } = FORMATS[format];
  const busy = progress !== null;
  const tooMany = total > MAX_RESI_EXPORT;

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

  function toggle(next: ExportFormat, button: HTMLButtonElement) {
    setMessage(null);
    const width = Math.min(320, window.innerWidth - 32);
    const overflow = Math.min(0, window.innerWidth - 16 - width - button.getBoundingClientRect().left);
    setLeft(button.offsetLeft + overflow);
    setOpen(next !== format || !open);
    setFormat(next);
  }

  async function runExport() {
    if (busy || total === 0 || tooMany) return;
    cancelRef.current = false;
    setMessage(null);
    setProgress({ done: 0, total });
    const failed: string[] = [];
    const files: ZipEntry[] = [];
    try {
      const list = await loadShipments();
      if (list.length > MAX_RESI_EXPORT) {
        setMessage({ tone: "error", text: `Maksimal ${MAX_RESI_EXPORT} eAWB per export. Persempit filter dulu.` });
        return;
      }
      setProgress({ done: 0, total: list.length });
      const details: (Promise<Shipment | null> | null)[] = list.map(() => null);
      const load = (i: number) => (details[i] ??= getByAwb(list[i].awb));

      let single: { name: string; blob: Blob } | null = null;
      for (let i = 0; i < list.length; i++) {
        if (cancelRef.current) {
          setMessage({ tone: "info", text: `Export ${label} dibatalkan.` });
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
          const blob = format === "pdf" ? (await buildResiPdf(el, { title })).output("blob") : await buildResiJpg(el);
          if (list.length === 1) single = { name: `${title}.${format}`, blob };
          else files.push({ name: `${sanitizeFilename(awb)}.${format}`, data: new Uint8Array(await blob.arrayBuffer()) });
        } catch {
          failed.push(awb);
        }
        setProgress({ done: i + 1, total: list.length });
      }

      if (single) downloadBlob(single.blob, single.name);
      else if (files.length) {
        const suffix = format === "jpg" ? "-JPG" : "";
        downloadBlob(buildZip(files), `${filePrefix}_eAWB-${VARIANT_LABEL[variant]}${suffix}_${todayISO()}.zip`);
      }

      if (failed.length) {
        const shown = failed.slice(0, 5).join(", ") + (failed.length > 5 ? ` dan ${failed.length - 5} lainnya` : "");
        setMessage({ tone: "error", text: `${list.length - failed.length} ${label} dibuat, ${failed.length} gagal: ${shown}.` });
      } else {
        setOpen(false);
      }
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? `Gagal export ${label}: ${err.message}` : `Gagal export ${label}.` });
    } finally {
      setCurrent(null);
      setProgress(null);
    }
  }

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div ref={boxRef} className="relative flex shrink-0 gap-2 sm:flex-wrap">
      {(Object.keys(FORMATS) as ExportFormat[]).map((f) => {
        const { label: name, icon: Icon, button } = FORMATS[f];
        const running = progress && f === format;
        return (
          <button
            key={f}
            type="button"
            onClick={(e) => toggle(f, e.currentTarget)}
            disabled={total === 0 || (busy && f !== format)}
            aria-label={running ? undefined : `Export ${name}`}
            aria-haspopup="dialog"
            aria-expanded={open && f === format}
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 py-2 text-sm font-semibold disabled:opacity-50 max-sm:min-h-10 max-sm:flex-1 max-sm:px-2 ${button}`}
          >
            {running ? <Loader2 size={15} className="animate-spin" /> : <Icon size={15} />}
            {running ? (
              `${name} ${progress.done}/${progress.total}`
            ) : (
              <span>
                <span className="max-sm:hidden">Export </span>
                {name}
              </span>
            )}
          </button>
        );
      })}

      {open && (
        <div
          role="dialog"
          aria-label={`Export ${label} eAWB`}
          style={{ left }}
          className="absolute top-full z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold text-slate-800">Export {label} eAWB</p>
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
            {total.toLocaleString("id-ID")} eAWB sesuai filter aktif. {total > 1 ? `Diunduh sebagai ZIP, satu ${label} per AWB.` : `Diunduh sebagai ${label}.`}
          </p>
          {tooMany && (
            <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
              Maksimal {MAX_RESI_EXPORT} eAWB per export. Persempit filter (tanggal, status, atau Client ID) dulu.
            </p>
          )}
          {progress && (
            <div className="mt-3">
              <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full transition-[width] ${bar}`} style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Membuat {label} {progress.done}/{progress.total}. Biarkan halaman ini tetap terbuka.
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
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50 ${submit}`}
              >
                <FormatIcon size={15} /> Unduh {label}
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
