import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Download, FileX2, Loader2, Printer } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { PublicLayout } from "../../components/layout/PublicLayout";
import { ResiDocument, RESI_WIDTH_PX, type ResiShipment } from "../../components/resi/ResiDocument";
import { ApiError, api } from "../../utils/apiClient";
import { resiFilename } from "../../utils/format";
import { buildResiPdf, downloadResiPdf, preparePrintWindow, printResiPdf } from "../../utils/resiPdf";
import { useSeo } from "../../utils/seo";
import { trackingUrl } from "../../utils/urls";
import type { TimelineEvent } from "../../types";

interface PublicResiResponse {
  shipment: Omit<ResiShipment, "timeline"> & { pickup: { tanggal: string; jam: string } | null };
}

/** gms-logistics.id/resi/{token}: link resi permanen tanpa login. Isi = resi "External" (sama dengan Cetak /
 * Download Resi di admin), tanpa Status Email, Keterangan Internal, atau data internal lain. */
export default function PublicResi() {
  const { token = "" } = useParams();
  const [shipment, setShipment] = useState<ResiShipment | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "notfound" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<"" | "download" | "print">("");
  const docRef = useRef<HTMLDivElement>(null);
  const previewBox = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [docHeight, setDocHeight] = useState(0);

  useSeo({
    title: shipment ? `Resi ${shipment.awb} | GMS Logistics` : "Resi | GMS Logistics",
    description: "Resi pengiriman GMS Logistics.",
    path: "/resi",
    robots: "noindex,nofollow",
  });

  useEffect(() => {
    let cancelled = false;
    api
      .get<PublicResiResponse>(`/api/public/resi/${encodeURIComponent(token)}`, { auth: false })
      .then(({ shipment: s }) => {
        if (cancelled) return;
        const { pickup, ...rest } = s;
        const timeline = pickup ? [{ id: "pickup", type: "Di pickup", tanggal: pickup.tanggal, jam: pickup.jam } as unknown as TimelineEvent] : [];
        setShipment({ ...rest, timeline });
        setState("ready");
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 404) setState("notfound");
        else {
          setErrorMsg(e instanceof ApiError ? e.message : "Tidak dapat memuat resi. Periksa koneksi lalu coba lagi.");
          setState("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // On-screen preview: the same A4-width document, scaled down to fit narrow (mobile) screens.
  useLayoutEffect(() => {
    if (state !== "ready") return;
    const update = () => {
      const w = previewBox.current?.clientWidth ?? RESI_WIDTH_PX;
      setScale(Math.min(1, w / RESI_WIDTH_PX));
      setDocHeight(docRef.current?.offsetHeight ?? 0);
    };
    update();
    const ro = new ResizeObserver(update);
    if (previewBox.current) ro.observe(previewBox.current);
    if (docRef.current) ro.observe(docRef.current);
    return () => ro.disconnect();
  }, [state]);

  async function makePdf(action: "download" | "print") {
    if (!shipment || !docRef.current || busy) return;
    const win = action === "print" ? preparePrintWindow() : null;
    setBusy(action);
    setErrorMsg(null);
    try {
      const title = resiFilename(shipment.awb, shipment.penerima.nama);
      const pdf = await buildResiPdf(docRef.current, { title });
      if (action === "print") printResiPdf(pdf, win);
      else downloadResiPdf(pdf, title);
    } catch (e) {
      win?.close();
      setErrorMsg(e instanceof Error ? `Gagal membuat PDF: ${e.message}` : "Gagal membuat PDF.");
    } finally {
      setBusy("");
    }
  }

  if (state === "loading") {
    return (
      <PublicLayout wide>
        <div className="flex items-center justify-center gap-2 py-24 text-slate-500">
          <Loader2 className="animate-spin" size={18} /> Memuat resi...
        </div>
      </PublicLayout>
    );
  }

  if (state === "notfound" || state === "error" || !shipment) {
    return (
      <PublicLayout>
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <FileX2 className="mx-auto text-slate-400" size={40} />
          <h1 className="mt-3 text-xl font-semibold text-slate-900">{state === "notfound" ? "Resi tidak ditemukan" : "Resi belum bisa dimuat"}</h1>
          <p className="mt-2 text-sm text-slate-500">
            {state === "notfound"
              ? "Link resi ini tidak valid atau resinya sudah dihapus. Silakan hubungi pengirim atau CS GMS Logistics."
              : errorMsg}
          </p>
          <Link to="/tracking" className="mt-5 inline-block rounded-lg bg-gms-navy px-4 py-2 text-sm font-semibold border border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100">
            Lacak Pengiriman
          </Link>
        </div>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout wide>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Resi {shipment.awb}</h1>
          <p className="text-sm text-slate-500">
            Status terkini dan riwayat perjalanan ada di{" "}
            <Link to={`/tracking/${shipment.awb}`} className="font-medium text-blue-700 underline">
              halaman tracking
            </Link>
            .
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => makePdf("print")}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {busy === "print" ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />} Cetak
          </button>
          <button
            type="button"
            onClick={() => makePdf("download")}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gms-navy px-3.5 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-60 border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100"
          >
            {busy === "download" ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} Download PDF
          </button>
        </div>
      </div>
      {errorMsg && <p className="mt-3 text-sm text-red-600">{errorMsg}</p>}

      <div ref={previewBox} className="mt-5 w-full">
        <div className="overflow-hidden rounded-lg shadow-md ring-1 ring-slate-200" style={{ height: docHeight * scale || undefined, width: RESI_WIDTH_PX * scale }}>
          <div style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: RESI_WIDTH_PX }} aria-hidden>
            <ResiDocument shipment={shipment} variant="external" trackingUrl={trackingUrl(shipment.awb)} />
          </div>
        </div>
      </div>

      {/* Unscaled copy for the PDF (html2canvas mis-renders scaled text). */}
      <div aria-hidden className="pointer-events-none fixed top-0 -left-[10000px]">
        <ResiDocument ref={docRef} shipment={shipment} variant="external" trackingUrl={trackingUrl(shipment.awb)} />
      </div>
    </PublicLayout>
  );
}
