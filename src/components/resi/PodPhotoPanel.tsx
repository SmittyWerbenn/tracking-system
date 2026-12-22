import { Check, Download, FileDown, Image as ImageIcon, Link2, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ImageLightbox, PhotoThumb } from "../ImageLightbox";

export interface PodPhotoPanelProps {
  /** "Receive Photo" or "POD Photo". */
  title: string;
  subtitle?: string;
  awb: string;
  urls: string[];
  /** Builds the PDF (Resi External + these photos). */
  onDownloadPdf: () => void;
  pdfBusy: boolean;
  onDownloadJpg: () => void;
  jpgBusy: boolean;
  /** Public link to just this photo group; shows a "Salin Link" button when set (admin only). */
  shareUrl?: string;
}

/** View first, then download: the POD photos of one group with "Unduh PDF" and "Unduh JPG". Used in the admin
 * detail (inside PodViewerModal) and on the public POD page. */
export function PodPhotoPanel({ title, subtitle, awb, urls, onDownloadPdf, pdfBusy, onDownloadJpg, jpgBusy, shareUrl }: PodPhotoPanelProps) {
  const [zoom, setZoom] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);
  async function copyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setManual(null);
    } catch {
      setManual(shareUrl);
    }
  }
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-700">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {shareUrl && (
            <button
              type="button"
              onClick={() => void copyLink()}
              title={`Salin link ${title} (bisa dibuka tanpa login)`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-1.5 text-sm font-medium text-cyan-800 hover:bg-cyan-100"
            >
              {copied ? <Check size={15} className="text-emerald-600" /> : <Link2 size={15} />}
              {copied ? "Link Disalin" : `Salin Link ${title}`}
            </button>
          )}
          <button
            type="button"
            onClick={onDownloadPdf}
            disabled={pdfBusy || urls.length === 0}
            title="PDF: Resi External + foto"
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-60"
          >
            {pdfBusy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} Unduh PDF
          </button>
          <button
            type="button"
            onClick={onDownloadJpg}
            disabled={jpgBusy || urls.length === 0}
            title={urls.length > 1 ? `Unduh ${urls.length} foto (JPG)` : "Unduh foto (JPG)"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
          >
            {jpgBusy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Unduh JPG
          </button>
        </div>
      </div>
      {manual && (
        <p className="mt-2 break-all rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
          Salin manual: <span className="font-mono">{manual}</span>
        </p>
      )}
      {urls.length === 0 ? (
        <p className="mt-4 flex items-center gap-2 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
          <ImageIcon size={16} /> Belum ada foto.
        </p>
      ) : (
        <div className={`mt-4 grid gap-3 grid-cols-2 sm:grid-cols-3`}>
          {urls.map((u, i) => (
            <PhotoThumb
              key={u}
              src={u}
              alt={`${title} ${awb} - Foto ${i + 1}`}
              onClick={() => setZoom(u)}
              className="aspect-[3/4] w-full"
            />
          ))}
        </div>
      )}
      <ImageLightbox src={zoom} caption={`${title} - ${awb}`} onClose={() => setZoom(null)} />
    </section>
  );
}

/** Admin "Receive Photo" / "POD Photo": a preview dialog before anything is downloaded. */
export function PodViewerModal({ open, onClose, ...panel }: PodPhotoPanelProps & { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={panel.title} className="relative w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup"
          className="absolute -top-2 -right-2 z-10 rounded-full border border-slate-200 bg-white p-1.5 text-slate-600 shadow hover:bg-slate-50"
        >
          <X size={16} />
        </button>
        <PodPhotoPanel {...panel} />
      </div>
    </div>
  );
}
