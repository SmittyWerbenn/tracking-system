import { useEffect, useRef, useState } from "react";
import { FileX2, Loader2, Search } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PublicLayout } from "../../components/layout/PublicLayout";
import { PodPhotoPanel } from "../../components/resi/PodPhotoPanel";
import { ResiDocument, type ResiShipment } from "../../components/resi/ResiDocument";
import { ApiError, api } from "../../utils/apiClient";
import { formatTanggalPanjang, resiFilename } from "../../utils/format";
import { downloadPhotosAsJpg } from "../../utils/podDownload";
import { buildResiPdf, downloadResiPdf } from "../../utils/resiPdf";
import { useSeo } from "../../utils/seo";
import type { PodPhotoKind } from "../../utils/urls";
import type { TimelineEvent } from "../../types";

interface PublicPodResponse {
  shipment: Omit<ResiShipment, "timeline"> & { pickup: { tanggal: string; jam: string } | null };
  podPhotos: { barang: string[]; suratJalan: string[] };
}

type Group = "barang" | "suratJalan";
// Nama tampilan (keputusan owner 2026-12-22): foto barang = "Receive Photo", foto surat jalan bertanda tangan = "POD Photo".
const GROUPS: { key: Group; kind: PodPhotoKind; title: string; subtitle: string; pdfTitle: string }[] = [
  { key: "barang", kind: "receive", title: "Receive Photo", subtitle: "Foto barang saat diterima", pdfTitle: "Receive Photo - Foto Barang" },
  { key: "suratJalan", kind: "pod", title: "POD Photo", subtitle: "Foto surat jalan bertanda tangan", pdfTitle: "POD Photo - Foto Surat Jalan" },
];

/** gms-logistics.id/photo-sign/view/awb/{AWB}[/receive|/pod]: Receive Photo dan/atau POD Photo tanpa login dan
 * tanpa CAPTCHA (dibatasi rate limit per IP di server). Ganti AWB di link untuk membuka pengiriman lain. */
export default function PublicPod() {
  const { awb = "", kind } = useParams();
  const only = kind === "receive" || kind === "pod" ? kind : undefined;
  // key: a new AWB in the link (or "Cek AWB lain") starts fresh.
  return <PublicPodView key={`${awb}/${only ?? ""}`} awb={awb.trim().toUpperCase()} only={only} />;
}

function PublicPodView({ awb, only }: { awb: string; only?: PodPhotoKind }) {
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "ready" | "notfound" | "error">("loading");
  const [data, setData] = useState<{ shipment: ResiShipment; photos: PublicPodResponse["podPhotos"] } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [otherAwb, setOtherAwb] = useState("");
  const docRef = useRef<HTMLDivElement>(null);

  useSeo({
    title: `POD ${awb} | GMS Logistics`,
    description: "Bukti serah terima pengiriman GMS Logistics.",
    path: "/photo-sign/view/awb",
    robots: "noindex,nofollow",
  });

  useEffect(() => {
    let cancelled = false;
    api
      .get<PublicPodResponse>(`/api/public/pod/${encodeURIComponent(awb)}`, { auth: false })
      .then(({ shipment: s, podPhotos }) => {
        if (cancelled) return;
        const { pickup, ...rest } = s;
        const timeline = pickup ? [{ id: "pickup", type: "Di pickup", tanggal: pickup.tanggal, jam: pickup.jam } as unknown as TimelineEvent] : [];
        setData({ shipment: { ...rest, timeline }, photos: podPhotos });
        setState("ready");
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 404) setState("notfound");
        else {
          setErrorMsg(e instanceof ApiError ? e.message : "Tidak dapat memuat POD. Periksa koneksi lalu coba lagi.");
          setState("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [awb]);

  async function downloadPdf(g: (typeof GROUPS)[number]) {
    if (!data || !docRef.current || busy) return;
    setBusy(`pdf-${g.key}`);
    setErrorMsg(null);
    try {
      const title = `${resiFilename(data.shipment.awb, data.shipment.penerima.nama)} (${g.title})`;
      const pdf = await buildResiPdf(docRef.current, { title, podPages: [{ title: g.pdfTitle, awb: data.shipment.awb, urls: data.photos[g.key] }] });
      downloadResiPdf(pdf, title);
    } catch (e) {
      setErrorMsg(e instanceof Error ? `Gagal membuat PDF: ${e.message}` : "Gagal membuat PDF.");
    } finally {
      setBusy(null);
    }
  }

  async function downloadJpg(g: (typeof GROUPS)[number]) {
    if (!data || busy) return;
    setBusy(`jpg-${g.key}`);
    setErrorMsg(null);
    try {
      const urls = data.photos[g.key];
      const saved = await downloadPhotosAsJpg(urls, `${data.shipment.awb} - ${g.title}`);
      if (saved < urls.length) setErrorMsg("Sebagian foto gagal diunduh. Coba lagi.");
    } finally {
      setBusy(null);
    }
  }

  const awbForm = (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const next = otherAwb.trim().toUpperCase();
        if (next) navigate(`/photo-sign/view/awb/${encodeURIComponent(next)}${only ? `/${only}` : ""}`);
        setOtherAwb("");
      }}
    >
      <input
        value={otherAwb}
        onChange={(e) => setOtherAwb(e.target.value)}
        placeholder="Cek AWB lain"
        aria-label="Nomor AWB lain"
        className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase placeholder:font-sans placeholder:normal-case"
      />
      <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
        <Search size={15} /> Cek
      </button>
    </form>
  );

  if (state === "loading") {
    return (
      <PublicLayout>
        <div className="flex items-center justify-center gap-2 py-24 text-slate-500">
          <Loader2 className="animate-spin" size={18} /> Memuat POD...
        </div>
      </PublicLayout>
    );
  }

  if (state === "notfound" || state === "error" || !data) {
    return (
      <PublicLayout>
        <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <FileX2 className="mx-auto text-slate-400" size={40} />
          <h1 className="mt-3 text-xl font-semibold text-slate-900">{state === "notfound" ? "POD tidak ditemukan" : "POD belum bisa dimuat"}</h1>
          <p className="mt-2 text-sm text-slate-500">
            {state === "notfound"
              ? `AWB ${awb} tidak ditemukan atau pengirimannya belum selesai. Periksa kembali nomor AWB.`
              : errorMsg}
          </p>
          <div className="mt-5">{awbForm}</div>
          <Link to={`/tracking/${encodeURIComponent(awb)}`} className="mt-3 inline-block text-sm font-medium text-blue-700 underline">
            Lacak pengiriman ini
          </Link>
        </div>
      </PublicLayout>
    );
  }

  const { shipment, photos } = data;
  return (
    <PublicLayout>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Bukti Serah Terima (POD)</p>
          <h1 className="mt-0.5 font-mono text-2xl font-bold text-slate-900">{shipment.awb}</h1>
          <p className="mt-1 text-sm text-slate-600">
            Penerima: <span className="font-medium text-slate-800">{shipment.pod?.namaPenerima || shipment.penerima.nama}</span>
            {shipment.pod?.tanggal && (
              <>
                {" "}· Diterima {formatTanggalPanjang(shipment.pod.tanggal)}
                {shipment.pod.jam ? ` ${shipment.pod.jam}` : ""}
              </>
            )}
          </p>
        </div>
        <div className="w-full sm:w-72">{awbForm}</div>
      </div>
      {errorMsg && <p className="mt-3 text-sm text-red-600">{errorMsg}</p>}

      <div className="mt-5 space-y-4">
        {GROUPS.filter((g) => !only || g.kind === only).map((g) => (
          <PodPhotoPanel
            key={g.key}
            title={g.title}
            subtitle={g.subtitle}
            awb={shipment.awb}
            urls={photos[g.key]}
            onDownloadPdf={() => void downloadPdf(g)}
            pdfBusy={busy === `pdf-${g.key}`}
            onDownloadJpg={() => void downloadJpg(g)}
            jpgBusy={busy === `jpg-${g.key}`}
          />
        ))}
      </div>

      {/* Unscaled Resi External for the PDF (first page), same as the admin POD download. */}
      <div aria-hidden className="pointer-events-none fixed top-0 -left-[10000px]">
        <ResiDocument ref={docRef} shipment={shipment} variant="external" />
      </div>
    </PublicLayout>
  );
}
