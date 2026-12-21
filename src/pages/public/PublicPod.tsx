import { useEffect, useRef, useState } from "react";
import { FileX2, Loader2, Search, ShieldCheck } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PublicLayout } from "../../components/layout/PublicLayout";
import { Captcha, type CaptchaHandle } from "../../components/Captcha";
import { PodPhotoPanel } from "../../components/resi/PodPhotoPanel";
import { ResiDocument, type ResiShipment } from "../../components/resi/ResiDocument";
import { useLanguage } from "../../store/LanguageContext";
import { ApiError, api } from "../../utils/apiClient";
import { CAPTCHA_MESSAGES, captchaFailureOf, clearHumanPass, getHumanPass, verifyTrackingCaptcha } from "../../utils/captchaApi";
import { formatTanggalPanjang, resiFilename } from "../../utils/format";
import { downloadPhotosAsJpg } from "../../utils/podDownload";
import { buildResiPdf, downloadResiPdf } from "../../utils/resiPdf";
import { useSeo } from "../../utils/seo";
import type { TimelineEvent } from "../../types";

interface PublicPodResponse {
  shipment: Omit<ResiShipment, "timeline"> & { pickup: { tanggal: string; jam: string } | null };
  podPhotos: { barang: string[]; suratJalan: string[] };
}

type Group = "barang" | "suratJalan";
const GROUPS: { key: Group; title: string; subtitle: string; pdfTitle: string }[] = [
  { key: "barang", title: "POD Photo", subtitle: "Foto barang saat diterima", pdfTitle: "POD Photo - Foto Barang" },
  { key: "suratJalan", title: "Photo & Signature", subtitle: "Foto surat jalan bertanda tangan", pdfTitle: "Photo & Signature - Foto Surat Jalan" },
];

/** gms-logistics.id/photo-sign/view/awb/{AWB}: POD Photo + Photo & Signature tanpa login. AWB bisa ditebak,
 * jadi halaman ini selalu minta CAPTCHA (sekali per 15 menit, lalu bebas ganti AWB di akhir link). */
export default function PublicPod() {
  const { awb = "" } = useParams();
  // key: a new AWB in the link (or "Cek AWB lain") starts fresh, reusing the pass already held.
  return <PublicPodView key={awb} awb={awb.trim().toUpperCase()} />;
}

function PublicPodView({ awb }: { awb: string }) {
  const navigate = useNavigate();
  const { language } = useLanguage();
  const [state, setState] = useState<"captcha" | "loading" | "ready" | "notfound" | "error">(() => (getHumanPass() ? "loading" : "captcha"));
  const [data, setData] = useState<{ shipment: ResiShipment; photos: PublicPodResponse["podPhotos"] } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [captchaError, setCaptchaError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const captchaRef = useRef<CaptchaHandle>(null);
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
    if (state !== "loading") return;
    const pass = getHumanPass();
    let cancelled = false;
    api
      .get<PublicPodResponse>(`/api/public/pod/${encodeURIComponent(awb)}`, { auth: false, headers: pass ? { "X-Human-Pass": pass } : undefined })
      .then(({ shipment: s, podPhotos }) => {
        if (cancelled) return;
        const { pickup, ...rest } = s;
        const timeline = pickup ? [{ id: "pickup", type: "Di pickup", tanggal: pickup.tanggal, jam: pickup.jam } as unknown as TimelineEvent] : [];
        setData({ shipment: { ...rest, timeline }, photos: podPhotos });
        setState("ready");
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 428) {
          clearHumanPass();
          setState("captcha");
        } else if (e instanceof ApiError && e.status === 404) setState("notfound");
        else {
          setErrorMsg(e instanceof ApiError ? e.message : "Tidak dapat memuat POD. Periksa koneksi lalu coba lagi.");
          setState("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [state, awb]);

  async function verify() {
    const c = code.trim();
    if (!c) {
      setCaptchaError(CAPTCHA_MESSAGES.required[language]);
      captchaRef.current?.focus();
      return;
    }
    setVerifying(true);
    setCaptchaError("");
    try {
      await verifyTrackingCaptcha(captchaRef.current?.id() ?? "", c);
      setState("loading");
    } catch (err) {
      setCaptchaError(CAPTCHA_MESSAGES[captchaFailureOf(err) ?? "server"][language]);
      captchaRef.current?.refresh();
    } finally {
      setVerifying(false);
    }
  }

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
        if (next) navigate(`/photo-sign/view/awb/${encodeURIComponent(next)}`);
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

  if (state === "captcha") {
    return (
      <PublicLayout>
        <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <ShieldCheck size={15} /> Bukti Serah Terima (POD)
          </p>
          <h1 className="mt-1 font-mono text-xl font-bold text-slate-900">{awb}</h1>
          <p className="mt-2 text-sm text-slate-600">Untuk melindungi data penerima, masukkan kode verifikasi dulu. Setelah itu Anda bisa membuka AWB lain selama 15 menit tanpa verifikasi ulang.</p>
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            <Captcha ref={captchaRef} idPrefix="pod" value={code} onChange={(v) => { setCode(v); if (v) setCaptchaError(""); }} error={captchaError} />
            <button
              type="submit"
              disabled={verifying}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-sm font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-60"
            >
              {verifying && <Loader2 size={16} className="animate-spin" />} Lihat POD
            </button>
          </form>
        </div>
      </PublicLayout>
    );
  }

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
        {GROUPS.map((g) => (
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
