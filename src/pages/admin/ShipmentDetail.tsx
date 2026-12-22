import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Handshake,
  Loader2,
  Mail,
  MapPin,
  Navigation,
  Package,
  Pencil,
  Printer,
  Truck,
  User,
  XCircle,
  Link2,
  Check,
  Eye,
} from "lucide-react";
import { effectiveSlaDays } from "../../utils/sla";
import { DoBalikBadge } from "../../components/DoBalikBadge";
import { DoBalikPanel } from "../../components/DoBalikPanel";
import { ForceDeleteShipmentButton } from "../../components/ForceDeleteShipmentButton";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { QRCode } from "../../components/QRCode";
import { RefreshButton } from "../../components/RefreshButton";
import { ClaimDecisionModal } from "../../components/ClaimDecisionModal";
import { EditShipmentModal } from "../../components/EditShipmentModal";
import { StatusBadge } from "../../components/StatusBadge";
import { useAuth } from "../../store/AuthContext";
import { useMitras } from "../../store/MitraContext";
import { useShipments } from "../../store/ShipmentContext";
import type { Shipment } from "../../types";
import { api } from "../../utils/apiClient";
import { formatJam, formatTanggalJam, formatTanggalPanjang, isoToWib, formatTimestampWib, resiFilename } from "../../utils/format";
import { shipmentFleets } from "../../utils/fleets";
import { adminPath, publicPodUrl, publicResiUrl } from "../../utils/urls";
import { PodViewerModal } from "../../components/resi/PodPhotoPanel";
import { downloadPhotosAsJpg } from "../../utils/podDownload";
import { fetchResiLink } from "../../utils/resiLink";
import { CancelOrderActions, CancellationInfo } from "../../components/CancelOrderActions";
import { HoldInfo, HoldOrderActions } from "../../components/HoldOrderActions";
import { ResiDocument, type ResiVariant } from "../../components/resi/ResiDocument";
import { ResiVersionToggle } from "../../components/resi/ResiVersionToggle";
import { buildResiPdf, downloadResiPdf, preparePrintWindow, printResiPdf } from "../../utils/resiPdf";
import { ResiKop } from "../../components/resi/ResiKop";

/** Last row of driver_position_reports (raw DB shape) - the driver portal's
 * "Perbarui Posisi" button writes this, the detail page only reads it. */
interface DriverPosition {
 latitude: number;
 longitude: number;
 accuracy: number | null;
 created_at: string;
 driver_nama: string | null;
}

export default function ShipmentDetail() {
  const { awb } = useParams<{ awb: string }>();
  const { getByAwb, confirmClaim, rejectClaim, unassignDriver, assignMitra } = useShipments();
  const { activeMitras } = useMitras();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [claimActionPending, setClaimActionPending] = useState(false);
  const [claimActionError, setClaimActionError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [driverPosition, setDriverPosition] = useState<DriverPosition | null>(null);
  const canManageClaims = profile?.role === "Superadmin" || profile?.role === "Admin";

  const [mitraSelect, setMitraSelect] = useState("");
  const [mitraPending, setMitraPending] = useState(false);
  const [mitraError, setMitraError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [orderDateOpen, setOrderDateOpen] = useState(false);

  function reload() {
  return getByAwb(awb ?? "").then((s) => {
  setShipment(s);
  setMitraSelect(s?.mitraId ?? "");
  return s;
  });
  }

  /** Position is supplementary - a failed fetch must never block or hide the
  * detail page, hence the swallowed error (the card simply stays absent). */
  function loadPosition() {
  return api
  .get<{ lastPosition: DriverPosition | null }>(
  `/api/shipments/${encodeURIComponent(awb ?? "")}/position`,
  )
  .then((res) => setDriverPosition(res.lastPosition))
  .catch(() => {});
  }

  async function handleRefresh() {
  setRefreshing(true);
  try {
  await Promise.all([reload(), loadPosition()]);
  } finally {
  setRefreshing(false);
  }
  }

  // Safety net so the printed AWB is always one page, whatever the device
  // (phones lay the print out differently than desktops): when the print
  // layout is taller than the printable A4 area, scale it down to fit.
  // Information is never hidden - only shrunk.

  // The print / "Save as PDF" dialog suggests document.title as the file name:
  // "{AWB} - {Nama Penerima} _ Gms Logistics" while printing (Cetak Resi,
  // Download Resi and Ctrl+P alike), the normal tab title again afterwards.
  // Resi External (for parties outside GMS) hides ETA / Estimasi Tiba and the
  // sender's phone, email and address - only the sender's name and city remain.
  // Ctrl+P prints the Internal version; the External button switches the page
  // to external mode just for that print, then back after printing.
  // POD downloads (status Selesai / Terkirim): "Receive Photo" = Resi External +
  // foto barang serah terima, "POD Photo" = Resi External + foto surat
  // jalan (bertanda tangan); the photos print on their own page after the resi.
  const [resiType, setResiType] = useState<PrintMode>("internal");
  // Default External: versi yang dikirim ke customer.
  const [resiVariant, setResiVariant] = useState<ResiVariant>("external");
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [linkState, setLinkState] = useState<"idle" | "busy" | "copied">("idle");
  const [manualLink, setManualLink] = useState<string | null>(null);
  // Receive Photo / POD Photo: preview first, then Unduh PDF / Unduh JPG from the dialog.
  const [podView, setPodView] = useState<"pod-barang" | "pod-surat-jalan" | null>(null);
  const [jpgBusy, setJpgBusy] = useState(false);
  const [podLinkCopied, setPodLinkCopied] = useState(false);
  useEffect(() => {
    if (!podLinkCopied) return;
    const t = setTimeout(() => setPodLinkCopied(false), 2500);
    return () => clearTimeout(t);
  }, [podLinkCopied]);
  useEffect(() => {
    if (linkState !== "copied") return;
    const t = setTimeout(() => setLinkState("idle"), 2500);
    return () => clearTimeout(t);
  }, [linkState]);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const internalDocRef = useRef<HTMLDivElement>(null);
  const externalDocRef = useRef<HTMLDivElement>(null);
  const resiTypeRef = useRef<PrintMode>("internal");
  const printTitle = shipment ? resiFilename(shipment.awb, shipment.penerima.nama) : null;
  useEffect(() => {
    if (!printTitle) return;
    let previousTitle: string | null = null;
    const before = () => {
      const title = `${printTitle} (${PRINT_MODE_LABEL[resiTypeRef.current]})`;
      if (previousTitle === null) previousTitle = document.title === title ? null : document.title;
      document.title = title;
    };
    const after = () => {
      if (previousTitle !== null) document.title = previousTitle;
      previousTitle = null;
      if (resiTypeRef.current !== "internal") {
        resiTypeRef.current = "internal";
        setResiType("internal");
      }
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      after();
    };
  }, [printTitle]);

  useEffect(() => {
  let cancelled = false;
  setIsLoading(true);
  getByAwb(awb ?? "").then((s) => {
  if (!cancelled) {
  setShipment(s);
  setMitraSelect(s?.mitraId ?? "");
  setIsLoading(false);
  }
  });
  api
  .get<{ lastPosition: DriverPosition | null }>(
  `/api/shipments/${encodeURIComponent(awb ?? "")}/position`,
  )
  .then((res) => {
  if (!cancelled) setDriverPosition(res.lastPosition);
  })
  .catch(() => {});
  return () => {
  cancelled = true;
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awb]);

  // Second confirmation (AWB, driver, unit) before a claim is confirmed/rejected.
  const [claimDialog, setClaimDialog] = useState<"confirm" | "reject" | null>(null);

  async function submitClaimDialog() {
    if (!claimDialog || !shipment) return;
    setClaimActionPending(true);
    setClaimActionError(null);
    const seen = { driverId: shipment.claimDriverId ?? "", truckId: shipment.claimTruck?.id ?? null };
    const result = claimDialog === "confirm" ? await confirmClaim(shipment.awb, seen) : await rejectClaim(shipment.awb, seen);
    setClaimActionPending(false);
    if (result.ok) {
      setClaimDialog(null);
      await reload();
    } else {
      setClaimActionError(result.error);
      await reload(); // show the real, current state behind the dialog
    }
  }

  async function handleUnassignDriver() {
    setClaimActionPending(true);
    setClaimActionError(null);
    const result = await unassignDriver(shipment!.awb);
    setClaimActionPending(false);
    if (result.ok) await reload();
    else setClaimActionError(result.error);
  }

  async function handleAssignMitra() {
    setMitraPending(true);
    setMitraError(null);
    const result = await assignMitra(shipment!.awb, mitraSelect || null);
    setMitraPending(false);
    if (result.ok) await reload();
    else setMitraError(result.error);
  }

  async function handleUnassignMitra() {
    setMitraPending(true);
    setMitraError(null);
    const result = await assignMitra(shipment!.awb, null);
    setMitraPending(false);
    if (result.ok) {
      setMitraSelect("");
      await reload();
    } else setMitraError(result.error);
  }

  if (isLoading) {
    return (
      <AdminLayout>
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-blue-900" />
        </div>
      </AdminLayout>
    );
  }

  if (!shipment) {
    return (
      <AdminLayout>
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-slate-500">AWB "{awb}" tidak ditemukan.</p>
          <Link to={adminPath("/pengiriman")} className="mt-3 inline-block text-sm text-blue-700 hover:underline">
            Kembali ke Data Pengiriman
          </Link>
        </div>
      </AdminLayout>
    );
  }

  // Mirrors PATCH /api/shipments/:awb: Admin/Superadmin may correct the data until the
  // shipment is closed (Selesai / Terkirim, Dibatalkan); a Client only while still preparing.
  const isAdminRole = profile?.role === "Superadmin" || profile?.role === "Admin";
  const canEditAlamat = isAdminRole
    ? shipment.status !== "Selesai / Terkirim" && shipment.status !== "Dibatalkan"
    : profile?.role === "Client" && (shipment.status === "Dalam Persiapan" || shipment.status === "Hold");
  const pickupEvent = (shipment.timeline ?? []).find((e) => e.ltlStage === "PICKED_UP" || (e.type === "Di pickup" && !e.ltlStage));
  const pickupTanggal = pickupEvent?.tanggal?.slice(0, 10) ?? shipment.pickupAt?.slice(0, 10);
  const pickupJam = pickupEvent?.jam;
  // Final statuses are locked server-side (assign-mitra rejects them) - the
  // Mitra card must not offer an action the API will refuse.
  const isFinalStatus = shipment.status === "Selesai / Terkirim" || shipment.status === "Dibatalkan";
  const isHold = shipment.status === "Hold";

  // Cetak Resi / Download Resi / POD: the resi is rendered off-screen by <ResiDocument> (A4 width) and turned
  // into a PDF whose page height equals the content height - no blank space under the resi, no shrink-to-fit.
  async function makeResiPdf(action: "print" | "download", type: PrintMode) {
    if (pdfBusy || !shipment) return;
    const win = action === "print" ? preparePrintWindow() : null;
    const el = type === "internal" ? internalDocRef.current : externalDocRef.current;
    if (!el) return;
    setPdfBusy(`${action}-${type}`);
    setPdfError(null);
    try {
      const title = `${resiFilename(shipment.awb, shipment.penerima.nama)} (${PRINT_MODE_LABEL[type]})`;
      const podPages =
        type === "pod-barang"
          ? [{ title: "Receive Photo - Foto Barang", awb: shipment.awb, urls: podBarangUrls }]
          : type === "pod-surat-jalan"
            ? [{ title: "POD Photo - Foto Surat Jalan", awb: shipment.awb, urls: podSuratJalanUrls }]
            : [];
      const pdf = await buildResiPdf(el, { title, podPages });
      if (action === "print") printResiPdf(pdf, win);
      else downloadResiPdf(pdf, title);
    } catch (err) {
      win?.close();
      setPdfError(err instanceof Error ? `Gagal membuat PDF resi: ${err.message}` : "Gagal membuat PDF resi.");
    } finally {
      setPdfBusy(null);
    }
  }
  // "Salin Link Resi": permanent public PDF link. Uses the token already in the detail response so the
  // clipboard write stays inside the click (Safari drops it after an await); fetches it only if missing.
  async function copyResiLink() {
    if (!shipment) return;
    setLinkState("busy");
    try {
      const url = shipment.resiToken ? publicResiUrl(shipment.resiToken) : await fetchResiLink(shipment.awb);
      try {
        await navigator.clipboard.writeText(url);
        setLinkState("copied");
        setManualLink(null);
      } catch {
        setManualLink(url);
        setLinkState("idle");
      }
    } catch (err) {
      setPdfError(err instanceof Error ? `Gagal mengambil link resi: ${err.message}` : "Gagal mengambil link resi.");
      setLinkState("idle");
    }
  }
  const canCopyResiLink = profile?.role !== "Mitra" && profile?.role !== "Driver";
  const isExternal = resiType !== "internal";
  const busyIcon = (key: string) => (pdfBusy === key ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />);
  const podSlotUrls = (slots: ({ url: string } | null)[] | undefined, fallback?: string) => {
    const urls = (slots ?? []).filter((x): x is { url: string } => !!x?.url).map((x) => x.url);
    return urls.length ? urls : fallback ? [fallback] : [];
  };
  const isTerkirim = shipment.status === "Selesai / Terkirim";
  const podBarangUrls = isTerkirim ? podSlotUrls(shipment.pod?.fotoBarangSlots, shipment.pod?.fotoBarang) : [];
  const podSuratJalanUrls = isTerkirim ? podSlotUrls(shipment.pod?.fotoSuratJalanSlots, shipment.pod?.fotoSuratJalan) : [];
  const hasPod = podBarangUrls.length > 0 || podSuratJalanUrls.length > 0;
  const podViewUrls = podView === "pod-barang" ? podBarangUrls : podView === "pod-surat-jalan" ? podSuratJalanUrls : [];
  async function copyPodLink() {
    if (!shipment) return;
    const url = publicPodUrl(shipment.awb);
    try {
      await navigator.clipboard.writeText(url);
      setPodLinkCopied(true);
      setManualLink(null);
    } catch {
      setManualLink(url);
    }
  }
  async function downloadPodJpg() {
    if (!shipment || !podView || jpgBusy) return;
    setJpgBusy(true);
    setPdfError(null);
    try {
      const saved = await downloadPhotosAsJpg(podViewUrls, `${shipment.awb} - ${PRINT_MODE_LABEL[podView]}`);
      if (saved < podViewUrls.length) setPdfError("Sebagian foto gagal diunduh. Coba lagi.");
    } finally {
      setJpgBusy(false);
    }
  }

  return (
    <AdminLayout>
      <button
        onClick={() => navigate(-1)}
        className="no-print mb-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 hover:text-slate-900"
      >
        <ArrowLeft size={15} /> Kembali
      </button>

      <div id="awb-print-area" className="awb-print-area">
      <div className="relative flex flex-wrap items-start justify-between gap-4 print:flex-nowrap print:gap-3">
        {/* Cetak / PDF: kop eAWB di kiri atas, blok AWB di kanan (dicerminkan). */}
        <ResiKop className="hidden print:flex" />
        <div className="flex items-start gap-3 print:flex-row-reverse print:text-right">
          {/* QR berisi nomor AWB saja (tanpa link web) - untuk scan di gudang / serah terima. */}
          <div className="flex shrink-0 flex-col items-center gap-0.5">
            <QRCode data={shipment.awb} size={64} className="p-1" />
            <p className="text-[8px] leading-tight text-slate-400">QR AWB</p>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Detail Resi / AWB
            </p>
            <h1 className="mt-0.5 font-mono text-2xl font-bold text-slate-900">{shipment.awb}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 print:justify-end">
              <StatusBadge status={shipment.status} size="lg" timeline={shipment.timeline} />
            </div>
          </div>
        </div>
        <div className="no-print">
          <RefreshButton onClick={handleRefresh} refreshing={refreshing} soft />
        </div>
      </div>
      {/* Baris aksi di bawah header: kiri = versi resi + cetak/unduh, kanan = aksi lain. */}
      <div className="no-print mt-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-start gap-2">
          {/* Versi resi = pilihan untuk Cetak & Download, dikelompokkan supaya tidak terbaca sebagai tombol aksi. */}
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="pl-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Versi resi</span>
              <ResiVersionToggle value={resiVariant} onChange={setResiVariant} />
              <span className="hidden h-6 w-px bg-slate-200 sm:block" aria-hidden="true" />
              <button
                onClick={() => makeResiPdf("print", resiVariant)}
                disabled={!!pdfBusy}
                title={`Cetak Resi ${PRINT_MODE_LABEL[resiVariant]} (lebar A4, tinggi mengikuti isi)`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-sm font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
              >
                {pdfBusy === `print-${resiVariant}` ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />} Cetak Resi
              </button>
              <button
                onClick={() => makeResiPdf("download", resiVariant)}
                disabled={!!pdfBusy}
                title={`Unduh PDF Resi ${PRINT_MODE_LABEL[resiVariant]}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2 text-sm font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-60"
              >
                {busyIcon(`download-${resiVariant}`)} Download Resi
              </button>
            </div>
            {resiVariant === "external" && (
              <p className="pl-1 text-xs text-slate-500">External: tanpa ETA, telepon &amp; alamat pengirim.</p>
            )}
          </div>
          {podBarangUrls.length > 0 && (
            <button
              onClick={() => setPodView("pod-barang")}
              title="Lihat foto barang saat diterima, lalu unduh PDF / JPG"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-3.5 py-2 text-sm font-medium text-cyan-800 hover:bg-cyan-100 disabled:opacity-60"
            >
              <Eye size={15} /> Receive Photo
            </button>
          )}
          {podSuratJalanUrls.length > 0 && (
            <button
              onClick={() => setPodView("pod-surat-jalan")}
              title="Lihat foto surat jalan bertanda tangan, lalu unduh PDF / JPG"
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3.5 py-2 text-sm font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-60"
            >
              <Eye size={15} /> POD Photo
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCopyResiLink && (
            <button
              type="button"
              onClick={copyResiLink}
              disabled={linkState === "busy"}
              title="Salin link PDF resi permanen (bisa dibuka tanpa login)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-pink-300 bg-pink-50 px-3.5 py-2 text-sm font-medium text-pink-800 hover:bg-pink-100 disabled:opacity-60"
            >
              {linkState === "busy" ? <Loader2 size={15} className="animate-spin" /> : linkState === "copied" ? <Check size={15} className="text-emerald-600" /> : <Link2 size={15} />}
              {linkState === "copied" ? "Link Disalin" : "Salin Link Resi"}
            </button>
          )}
          {canCopyResiLink && hasPod && (
            <button
              type="button"
              onClick={copyPodLink}
              title="Salin link Receive Photo & POD Photo (bisa dibuka tanpa login)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-3.5 py-2 text-sm font-medium text-cyan-800 hover:bg-cyan-100"
            >
              {podLinkCopied ? <Check size={15} className="text-emerald-600" /> : <Link2 size={15} />}
              {podLinkCopied ? "Link Disalin" : "Salin Link POD"}
            </button>
          )}
          <Link
            to={adminPath(`/resi/${shipment.awb}/email`)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3.5 py-2 text-sm font-medium text-orange-800 hover:bg-orange-100"
          >
            <Mail size={15} /> Kirim Email
          </Link>
          <Link
            to={adminPath(`/tracking/${shipment.awb}`)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2 text-sm font-medium text-teal-800 hover:bg-teal-100"
          >
            <MapPin size={15} /> Lihat Tracking
          </Link>
          <HoldOrderActions shipment={shipment} onDone={reload} variant="full" />
          <CancelOrderActions shipment={shipment} onDone={reload} variant="full" />
          {/* Pemisah sebelum aksi berbahaya (Hapus Permanen hanya tampil untuk Superadmin, sebelum Terkirim). */}
          {profile?.role === "Superadmin" && shipment.status !== "Selesai / Terkirim" && (
            <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" aria-hidden="true" />
          )}
          <ForceDeleteShipmentButton shipment={shipment} onDeleted={() => navigate(adminPath("/pengiriman"), { replace: true })} />
        </div>
      </div>
      {/* Banner DO Balik: hanya Admin & Superadmin GMS. */}
      {(profile?.role === "Superadmin" || profile?.role === "Admin") && (
        <DoBalikPanel shipment={shipment} canConfirm onDone={reload} />
      )}
      {profile?.role !== "Mitra" && <HoldInfo shipment={shipment} />}
      {profile?.role !== "Mitra" && <CancellationInfo shipment={shipment} />}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3 print:mt-2 print:grid-cols-1 print:gap-2">
        <div className="space-y-6 lg:col-span-2 print:col-span-1 print:space-y-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 print:shadow-none">
            {canEditAlamat && (
              <div className="mb-4 flex justify-end no-print print:hidden">
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                >
                  <Pencil size={13} /> Edit Data
                </button>
              </div>
            )}
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] print:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div className="min-w-0">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <User size={13} /> Pengirim
                </p>
                <p className="text-sm font-medium text-slate-900 break-words">{shipment.pengirim.nama}</p>
                <div className={isExternal ? "print:hidden" : undefined}>
                  <p className="text-sm text-slate-500 break-words">{shipment.pengirim.telepon}</p>
                  <p className="text-sm text-slate-500 break-words print:hidden">{shipment.pengirim.email}</p>
                  <p className="mt-2 text-sm text-slate-600 break-words whitespace-pre-line">{shipment.alamatAsal}</p>
                </div>
                <p className="text-sm font-medium text-slate-700 break-words whitespace-pre-line">{shipment.kotaAsal}</p>
              </div>
              <div className="min-w-0">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <User size={13} /> Penerima
                </p>
                <p className="text-sm font-medium text-slate-900 break-words">{shipment.penerima.nama}</p>
                <p className="text-sm text-slate-500 break-words">{shipment.penerima.telepon}</p>
                {/* Email penerima tidak ikut tercetak di eAWB. */}
                <p className="text-sm text-slate-500 break-words print:hidden">{shipment.penerima.email}</p>
                <p className="mt-2 text-sm text-slate-600 break-words whitespace-pre-line">{shipment.alamatTujuan}</p>
                <p className="text-sm font-medium text-slate-700 break-words whitespace-pre-line">{shipment.kotaTujuan}</p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-100 pt-5 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-6 print:gap-x-3 print:gap-y-1.5">
              {shipment.reference && (
                <div className="min-w-0 break-words">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Referensi</p>
                  <p className="break-all font-mono text-sm font-medium text-slate-800">{shipment.reference}</p>
                </div>
              )}
              {/* Keterangan Internal sengaja tidak ditampilkan di halaman resi (halaman ini yang dicetak / di-PDF-kan). */}
              {shipment.customerId && (
                <div className="min-w-0 break-words">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Client ID</p>
                  <p className="text-sm font-medium text-slate-800">{shipment.customerId}</p>
                </div>
              )}
              <div className="min-w-0 break-words">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Layanan</p>
                <p className="text-sm font-medium text-slate-800">{shipment.layanan}</p>
              </div>
              <div className="min-w-0 break-words">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Berat Final</p>
                <p className="text-sm font-medium text-slate-800">{shipment.beratKg} Kg</p>
              </div>
              <div className="min-w-0 break-words">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Jumlah Koli</p>
                <p className="text-sm font-medium text-slate-800">{shipment.jumlahKoli} Koli</p>
              </div>
              {shipment.slaValue != null && (
                <div className={`min-w-0 break-words ${isExternal ? "print:hidden" : ""}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">ETA</p>
                  <p className="text-sm font-medium text-slate-800">{effectiveSlaDays(shipment.slaValue, shipment)} Hari Kerja</p>
                </div>
              )}
              <div className={`min-w-0 break-words ${isExternal ? "print:hidden" : ""}`}>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Estimasi Tiba</p>
                <p className="text-sm font-medium text-slate-800">
                  {shipment.estimasiTiba ? formatTanggalPanjang(shipment.estimasiTiba) : "Menunggu Pickup"}
                </p>
              </div>
              <div className="min-w-0 break-words">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Asuransi</p>
                <p className="text-sm font-medium text-slate-800">
                  {shipment.asuransi ? "Ya" : "Tidak"}
                </p>
              </div>
              <div className="min-w-0 break-words print:col-span-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">DO Balik</p>
                <p className="text-sm font-medium text-slate-800">
                  {shipment.requiresDoBalik ? (
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                      {shipment.doBalikStatus === "returned" ? "YA (Sudah Kembali)" : "YA"}
                      <DoBalikBadge shipment={shipment} />
                    </span>
                  ) : (
                    "Tidak"
                  )}
                </p>
              </div>
              <div className="min-w-0 break-words">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Koli Packing Kayu</p>
                <p className="text-sm font-medium text-slate-800">{shipment.woodenPackingColli ? shipment.woodenPackingColli.replace(/,(?!\s)/g, ", ") : "-"}</p>
              </div>
              {shipment.asuransi && (
                <>
                  <div className="min-w-0 break-words">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Koli Diasuransi</p>
                    <p className="text-sm font-medium text-slate-800">{shipment.koliAsuransi ? String(shipment.koliAsuransi).replace(/,(?!\s)/g, ", ") : "-"}</p>
                  </div>
                  <div className={`min-w-0 break-words ${isExternal ? "print:hidden" : ""}`}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Nilai Asuransi</p>
                    <p className="text-sm font-medium text-slate-800">
                      Rp{shipment.nilaiAsuransi?.toLocaleString("id-ID") ?? "-"}
                    </p>
                  </div>
                </>
              )}
            </div>

            <div className="mt-5 border-t border-slate-100 pt-5">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Package size={13} /> Deskripsi Barang
              </p>
              <div className="w-full max-w-full overflow-hidden">
                <p className="break-words whitespace-pre-line text-justify text-sm text-slate-700">{(shipment.deskripsiBarang ?? "").replace(/,(?!\s)/g, ", ")}</p>
              </div>
              <div className="mt-3 flex flex-wrap gap-4">
                {shipment.fotoBarang && (
                  <div>
                    <p className="mb-1 text-[11px] font-medium text-slate-400">Foto Barang</p>
                    <img
                      src={shipment.fotoBarang}
                      alt="Foto barang"
                      className="h-40 w-40 rounded-lg border border-slate-200 object-cover print:h-24 print:w-24"
                    />
                  </div>
                )}
                {shipment.fotoSuratJalan && (
                  <div>
                    <p className="mb-1 text-[11px] font-medium text-slate-400">Foto Surat Jalan</p>
                    <img
                      src={shipment.fotoSuratJalan}
                      alt="Foto surat jalan"
                      className="h-40 w-40 rounded-lg border border-slate-200 object-cover print:h-24 print:w-24"
                    />
                  </div>
                )}
              </div>
            </div>

            {profile?.role !== "Viewer" && profile?.role !== "Mitra" && (
            <>
            <div className="mt-6 border-t border-slate-100 pt-5 print:hidden">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Truck size={13} /> Truck &amp; Driver
              </p>

              {claimActionError && (
                <p className="mb-2 text-xs font-medium text-red-600">{claimActionError}</p>
              )}

              {shipment.claimStatus === "pending" ? (
                <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                  <p className="text-sm text-violet-800">
                    Diklaim oleh <span className="font-semibold">{shipment.claimDriverNama}</span>
                    {shipment.claimDriverTelepon && ` (${shipment.claimDriverTelepon})`} - menunggu
                    konfirmasi.
                    {shipment.claimRequestedAt && (
                      <span className="mt-0.5 block text-xs text-violet-600">
                        Diajukan {formatTanggalJam(isoToWib(shipment.claimRequestedAt).tanggal, isoToWib(shipment.claimRequestedAt).jam)}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-xs text-violet-700">
                    Unit: <span className="font-semibold">{shipment.claimTruck?.nomorUnit ?? "-"}</span> · Jenis:{" "}
                    <span className="font-semibold">{shipment.claimTruck?.jenis ?? "-"}</span>
                  </p>
                  {canManageClaims && (
                    <div className="mt-3 flex items-center gap-2 no-print">
                      <button
                        type="button"
                        disabled={claimActionPending}
                        onClick={() => {
                          setClaimActionError(null);
                          setClaimDialog("reject");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                      >
                        <XCircle size={13} /> Tolak
                      </button>
                      <button
                        type="button"
                        disabled={claimActionPending}
                        onClick={() => {
                          setClaimActionError(null);
                          setClaimDialog("confirm");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
                      >
                        {claimActionPending ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                        Konfirmasi
                      </button>
                    </div>
                  )}
                </div>
              ) : shipment.armadaType === "sewa" ? (
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-700">
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">[Vendor]</span>
                  <div className="flex min-w-0 flex-col gap-0.5 break-words">
                    {shipmentFleets(shipment).length === 0 ? (
                      <p><span className="text-slate-400">Plat Nomor:</span> Belum diisi</p>
                    ) : (
                      shipmentFleets(shipment).map((f, i) => (
                        <p key={i} className="break-words">
                          <span className="text-slate-400">Armada {i + 1}:</span> {f.plate || "Belum diisi"}{" "}
                          <span className="text-slate-400">· Driver {i + 1}:</span> {f.driver || "-"}
                        </p>
                      ))
                    )}
                  </div>
                </div>
              ) : !shipment.truckId ? (
                <p className="text-sm text-slate-500">
                  Belum ditugaskan ke driver manapun - pengiriman ini masuk daftar "Pesanan Terbuka"
                  di portal driver.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700">
                    <p>
                      <span className="text-slate-400">Jenis:</span> {shipment.truck.jenis}
                    </p>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      {shipmentFleets(shipment).map((f, i) => (
                        <p key={i} className="break-words">
                          <span className="text-slate-400">{i === 0 ? "Nomor Unit" : `Armada ${i + 1}`}:</span> {f.plate || "-"}{" "}
                          {f.driver && (<><span className="text-slate-400">· Driver {i + 1}:</span> {f.driver}</>)}
                        </p>
                      ))}
                    </div>
                  </div>
                  {canManageClaims && shipment.status === "Dalam Persiapan" && (
                    <button
                      type="button"
                      disabled={claimActionPending}
                      onClick={handleUnassignDriver}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 no-print border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                    >
                      {claimActionPending ? <Loader2 size={13} className="animate-spin" /> : null}
                      Batalkan Penugasan
                    </button>
                  )}
                </>
              )}
            </div>
            </>
            )}

            {profile?.role !== "Viewer" && profile?.role !== "Client" && (
            <>

            <div className="mt-6 border-t border-slate-100 pt-5 print:hidden">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Handshake size={13} /> Mitra
              </p>

              {mitraError && <p className="mb-2 text-xs font-medium text-red-600">{mitraError}</p>}

              {isHold && (
                <p className="mb-2 text-xs font-medium text-amber-600">
                  Pesanan sedang di-Hold - lepas Hold dulu sebelum meneruskan ke Mitra.
                </p>
              )}

              {canManageClaims && !isFinalStatus ? (
                <div className="flex flex-wrap items-center gap-2 no-print">
                  <select
                    value={mitraSelect}
                    onChange={(e) => setMitraSelect(e.target.value)}
                    disabled={mitraPending || isHold}
                    className="min-w-[220px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                  >
                    <option value="">- Belum diteruskan ke Mitra -</option>
                    {activeMitras.map((m) => (
                      <option key={m.kodeMitra} value={m.kodeMitra}>
                        {m.nama} ({m.kodeMitra})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={mitraPending || isHold || mitraSelect === (shipment.mitraId ?? "")}
                    onClick={handleAssignMitra}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-60 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
                  >
                    {mitraPending ? <Loader2 size={13} className="animate-spin" /> : null}
                    Teruskan ke Mitra
                  </button>
                  {shipment.mitraId && (
                    <button
                      type="button"
                      disabled={mitraPending || isHold}
                      onClick={handleUnassignMitra}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                    >
                      Batalkan Penugasan
                    </button>
                  )}
                </div>
              ) : isFinalStatus ? (
                <>
                  <p className="text-sm text-slate-700">
                    {shipment.mitraId ? (
                      <>
                        Diteruskan ke{" "}
                        <span className="font-semibold">{shipment.mitraNama ?? shipment.mitraId}</span>
                      </>
                    ) : (
                      <>Belum diteruskan ke Mitra manapun.</>
                    )}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Pesanan sudah{" "}
                    {shipment.status === "Dibatalkan" ? "dibatalkan" : "selesai/terkirim"} dan tidak dapat
                    diteruskan ke mitra.
                  </p>
                </>
              ) : shipment.mitraId ? (
                <p className="text-sm text-slate-700">
                  Diteruskan ke <span className="font-semibold">{shipment.mitraNama ?? shipment.mitraId}</span>
                </p>
              ) : (
                <p className="text-sm text-slate-500">Belum diteruskan ke Mitra manapun.</p>
              )}
            </div>
            </>
            )}

            <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-100 pt-5 text-sm sm:grid-cols-3 lg:grid-cols-5 print:grid-cols-4">
              <div className="min-w-0 break-words">
                <p className="text-xs text-slate-400">Tanggal Pickup</p>
                <p className="flex items-center gap-1.5 font-medium text-slate-700">
                  {pickupTanggal ? formatTanggalPanjang(pickupTanggal) : "-"}
                  {profile?.role === "Superadmin" || profile?.role === "Admin" ? (
                    <button type="button" onClick={() => (canEditAlamat ? setEditOpen(true) : setOrderDateOpen(true))} title="Edit Tanggal Order" aria-label="Edit Tanggal Order" className="print:hidden text-slate-400 hover:text-brand-600">
                      <Pencil size={13} />
                    </button>
                  ) : null}
                </p>
              </div>
              <div className="min-w-0 break-words">
                <p className="text-xs text-slate-400">Waktu Pickup</p>
                <p className="font-medium text-slate-700">{pickupJam ? `${pickupJam} WIB` : "-"}</p>
              </div>
              {/* Cetak: kolom Diterima selalu ada; kalau belum diterima dibiarkan kosong untuk diisi tangan. */}
              {!shipment.pod && (
                <>
                  <div className="hidden min-w-0 print:block">
                    <p className="text-xs text-slate-400">Diterima oleh :</p>
                    <div className="h-7" />
                  </div>
                  <div className="hidden min-w-0 print:block">
                    <p className="text-xs text-slate-400">Tanggal &amp; Waktu Diterima :</p>
                    <div className="h-7" />
                  </div>
                </>
              )}
              {shipment.pod && (
                <>
                  <div className="min-w-0 break-words">
                    <p className="text-xs text-slate-400">Diterima oleh :</p>
                    <p className="font-semibold text-slate-900">{shipment.pod.namaPenerima}</p>
                  </div>
                  <div className="min-w-0 break-words">
                    <p className="text-xs text-slate-400">Tanggal &amp; Waktu Diterima :</p>
                    <p className="font-medium text-slate-700">
                      {formatTanggalPanjang(shipment.pod.tanggal)} · {formatJam(shipment.pod.jam)}
                    </p>
                  </div>
                </>
              )}
              {/* Status notifikasi email = info internal sistem: tampil di layar, tidak ikut tercetak / PDF. */}
              <div className="print:hidden">
                <p className="text-xs text-slate-400">Status Email</p>
                <p className={`font-medium ${shipment.emailTerkirim ? "text-emerald-700" : "text-slate-700"}`}>
                  {shipment.emailTerkirim ? "Terkirim" : "Belum dikirim"}
                </p>
                {shipment.emailTerkirim && shipment.emailTerkirimAt && (
                  <p className="text-xs text-slate-400">{formatTimestampWib(shipment.emailTerkirimAt)}</p>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {driverPosition && (
            <div className="no-print rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
                <Navigation size={13} /> Posisi Terakhir Driver
              </p>
              <p className="text-sm font-semibold text-slate-900">
                {driverPosition.latitude.toFixed(5)}, {driverPosition.longitude.toFixed(5)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {formatTanggalJam(
                  isoToWib(driverPosition.created_at).tanggal,
                  isoToWib(driverPosition.created_at).jam,
                )}
              </p>
              <p className="text-xs text-slate-500">
                {driverPosition.driver_nama
                  ? `Dilaporkan oleh ${driverPosition.driver_nama}`
                  : "Dilaporkan dari portal driver"}
              </p>
              {driverPosition.accuracy != null && (
                <p className="text-xs text-slate-500">
                  Akurasi ±{Math.round(driverPosition.accuracy)} m
                </p>
              )}
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  `${driverPosition.latitude},${driverPosition.longitude}`,
                )}`}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Navigation size={13} /> Buka di Google Maps
              </a>
            </div>
          )}
          {profile?.role !== "Viewer" && profile?.role !== "Client" && (
            <Link
              to={adminPath(`/update-tracking/${shipment.awb}`)}
              className="block rounded-xl border border-dashed border-blue-300 bg-blue-50 p-4 text-center text-sm font-semibold text-blue-800 hover:bg-blue-100 no-print"
            >
              + Tambah Update Tracking
            </Link>
          )}
        </div>
      </div>
      </div>

      {pdfError && (
        <div className="no-print fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-lg" role="alert" onClick={() => setPdfError(null)}>
          {pdfError}
        </div>
      )}
      {manualLink && (
        <div className="no-print fixed bottom-4 left-1/2 z-50 w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg" role="dialog" aria-label="Salin link">
          <p className="mb-1.5 font-medium text-slate-700">Salin link ini:</p>
          <input readOnly value={manualLink} onFocus={(e) => e.currentTarget.select()} autoFocus className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs" />
          <button type="button" onClick={() => setManualLink(null)} className="mt-2 text-xs font-medium text-slate-500 underline">Tutup</button>
        </div>
      )}
      {/* Off-screen A4 resi used for Cetak / Download / POD PDFs (never shown, never printed by Ctrl+P). */}
      <div aria-hidden className="no-print pointer-events-none fixed top-0 -left-[10000px]">
        <ResiDocument ref={internalDocRef} shipment={shipment} variant="internal" />
        <ResiDocument ref={externalDocRef} shipment={shipment} variant="external" />
      </div>

      {claimDialog && shipment.claimStatus === "pending" && (
        <ClaimDecisionModal
          mode={claimDialog}
          claim={{ awb: shipment.awb, driverNama: shipment.claimDriverNama ?? "-", nomorUnit: shipment.claimTruck?.nomorUnit ?? null, jenisUnit: shipment.claimTruck?.jenis ?? null }}
          pending={claimActionPending}
          error={claimActionError}
          onCancel={() => {
            setClaimDialog(null);
            setClaimActionError(null);
          }}
          onSubmit={submitClaimDialog}
        />
      )}
      {orderDateOpen && <OrderDateModal awb={shipment.awb} tanggal={shipment.tanggalDibuat} jam={shipment.jamDibuat} onClose={() => setOrderDateOpen(false)} onSaved={() => reload()} />}
      {editOpen && <EditShipmentModal shipment={shipment} onClose={() => setEditOpen(false)} onSaved={() => reload()} />}
      <PodViewerModal
        open={!!podView}
        onClose={() => setPodView(null)}
        title={podView ? PRINT_MODE_LABEL[podView] : ""}
        subtitle={podView === "pod-barang" ? "Foto barang saat diterima" : "Foto surat jalan bertanda tangan"}
        awb={shipment.awb}
        urls={podViewUrls}
        onDownloadPdf={() => podView && makeResiPdf("download", podView)}
        pdfBusy={!!podView && pdfBusy === `download-${podView}`}
        onDownloadJpg={downloadPodJpg}
        jpgBusy={jpgBusy}
        shareUrl={canCopyResiLink && podView ? publicPodUrl(shipment.awb, podView === "pod-barang" ? "receive" : "pod") : undefined}
      />
    </AdminLayout>
  );
}

type PrintMode = "internal" | "external" | "pod-barang" | "pod-surat-jalan";
const PRINT_MODE_LABEL: Record<PrintMode, string> = {
  internal: "Internal",
  external: "External",
  "pod-barang": "Receive Photo",
  "pod-surat-jalan": "POD Photo",
};

/** Superadmin/Admin: edit Tanggal & Jam Order on a Closed shipment (full Edit Resi is locked then). ETA/KPI unchanged. */
function OrderDateModal({ awb, tanggal, jam, onClose, onSaved }: { awb: string; tanggal: string; jam: string; onClose: () => void; onSaved: () => void }) {
  const [t, setT] = useState(tanggal);
  const [j, setJ] = useState(jam);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setPending(true);
    setError(null);
    try {
      await api.patch(`/api/shipments/${encodeURIComponent(awb)}`, { tanggalDibuat: t, jamDibuat: j });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold text-slate-900">Edit Tanggal Order</h2>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-slate-600">Tanggal (WIB)<input type="date" value={t} onChange={(e) => setT(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label>
          <label className="block text-xs font-medium text-slate-600">Jam (WIB)<input type="time" value={j} onChange={(e) => setJ(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">ETA/KPI tidak berubah (SLA dihitung dari Di-Pickup).</p>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-slate-600">Batal</button>
          <button type="button" disabled={pending || !t || !j} onClick={save} className="rounded-lg px-3 py-2 text-sm disabled:opacity-50 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100">{pending ? "Menyimpan…" : "Simpan"}</button>
        </div>
      </div>
    </div>
  );
}
