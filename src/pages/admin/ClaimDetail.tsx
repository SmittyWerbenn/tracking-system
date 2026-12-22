import { ArrowLeft, Check, CircleUser, FileText, Image as ImageIcon, Loader2, Send, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ImageLightbox } from "../../components/ImageLightbox";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { useAuth } from "../../store/AuthContext";
import { api, ApiError } from "../../utils/apiClient";
import {
  CLAIM_FLOW,
  CLAIM_JENIS_HINT,
  CLAIM_JENIS_LABEL,
  CLAIM_STATUS_LABEL,
  type ClaimDetailData,
  type ClaimJenis,
} from "../../utils/claims";
import { formatTimestampWib } from "../../utils/format";
import { adminPath } from "../../utils/urls";
import { ClaimStatusBadge } from "./ClaimList";

const ACTOR_LABEL = { EXTERNAL: "Pengaju", GMS: "GMS", CLIENT: "Client" } as const;

function Stepper({ status }: { status: ClaimDetailData["status"] }) {
  const idx = CLAIM_FLOW.indexOf(status);
  return (
    <ol className="flex items-start">
      {CLAIM_FLOW.map((s, i) => {
        const done = status !== "DITOLAK" && i <= idx;
        return (
          <li key={s} className="flex flex-1 flex-col items-center text-center">
            <div className="flex w-full items-center">
              <span className={`h-0.5 flex-1 ${i === 0 ? "invisible" : done ? "bg-blue-700" : "bg-slate-200"}`} />
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  done ? "bg-blue-800 text-white" : "bg-white text-slate-400 ring-1 ring-slate-300"
                }`}
              >
                {done && i < idx ? <Check size={14} /> : i + 1}
              </span>
              <span className={`h-0.5 flex-1 ${i === CLAIM_FLOW.length - 1 ? "invisible" : status !== "DITOLAK" && i < idx ? "bg-blue-700" : "bg-slate-200"}`} />
            </div>
            <span className={`mt-1.5 px-0.5 text-[11px] leading-tight sm:text-xs ${done ? "font-medium text-slate-800" : "text-slate-400"}`}>{CLAIM_STATUS_LABEL[s]}</span>
          </li>
        );
      })}
    </ol>
  );
}

function JenisPicker({ value, onChange }: { value: ClaimJenis | null; onChange: (v: ClaimJenis) => void }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {(Object.keys(CLAIM_JENIS_LABEL) as ClaimJenis[]).map((j) => (
        <label
          key={j}
          className={`flex cursor-pointer gap-2 rounded-lg border p-3 text-sm ${value === j ? "border-blue-600 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}
        >
          <input type="radio" name="jenis" className="mt-0.5" checked={value === j} onChange={() => onChange(j)} />
          <span>
            <span className="block font-medium text-slate-800">{CLAIM_JENIS_LABEL[j]}</span>
            <span className="text-xs text-slate-500">{CLAIM_JENIS_HINT[j]}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function Photos({ title, items, onOpen }: { title: string; items: { id: string; url: string }[]; onOpen: (url: string) => void }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-slate-700">{title}</p>
      <div className="flex flex-wrap gap-2">
        {items.map((f) => (
          <button key={f.id} type="button" onClick={() => onOpen(f.url)} className="overflow-hidden rounded-lg ring-1 ring-slate-200 hover:ring-blue-400">
            <img src={f.url} alt={title} className="h-24 w-24 object-cover" loading="lazy" />
          </button>
        ))}
        {items.length === 0 && <span className="text-sm text-slate-400">-</span>}
      </div>
    </div>
  );
}

export default function ClaimDetail() {
  const { id = "" } = useParams();
  const { profile } = useAuth();
  const role = profile?.role;
  const isGms = role === "Superadmin" || role === "Admin";
  const isClient = role === "Client";
  const [data, setData] = useState<ClaimDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [komentar, setKomentar] = useState("");
  const [jenis, setJenis] = useState<ClaimJenis | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api.get<ClaimDetailData>(`/api/claims/${encodeURIComponent(id)}`);
      setData(d);
      setJenis(d.jenis);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat claim.");
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(label: string, path: string, body: Record<string, unknown>, okText: string) {
    setBusy(label);
    setActionError(null);
    setNotice(null);
    try {
      const res = await api.post<{ emailTerkirim: boolean | null }>(path, body);
      setKomentar("");
      setNotice(res.emailTerkirim === false ? `${okText} Namun email notifikasi gagal terkirim.` : okText);
      await load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Aksi gagal. Coba lagi.");
    } finally {
      setBusy(null);
    }
  }
  const review = (aksi: string, okText: string, extra: Record<string, unknown> = {}) =>
    act(aksi, `/api/claims/${encodeURIComponent(id)}/review`, { aksi, komentar, ...extra }, okText);
  const confirm = (keputusan: "SETUJU" | "TOLAK", okText: string) =>
    act(keputusan, `/api/claims/${encodeURIComponent(id)}/confirm`, { keputusan, komentar, jenis }, okText);

  const s = data?.status;
  const closed = s === "SELESAI" || s === "DITOLAK";
  const needKomentar = !komentar.trim();
  const btn = "inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";
  const spin = (k: string) => (busy === k ? <Loader2 size={15} className="animate-spin" /> : null);

  return (
    <AdminLayout>
      <Link to={adminPath("/claim")} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={16} /> Kembali ke daftar claim
      </Link>

      {error && <p className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {!data && !error && <p className="mt-6 text-sm text-slate-400">Memuat...</p>}

      {data && (
        <div className="mt-3 grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h1 className="font-mono text-xl font-semibold text-slate-900">{data.nomor}</h1>
                  <p className="mt-1 text-sm text-slate-500">
                    Resi{" "}
                    {isGms || isClient ? (
                      <Link to={adminPath(`/resi/${data.awb}`)} className="font-mono text-blue-800 hover:underline">
                        {data.awb}
                      </Link>
                    ) : (
                      <span className="font-mono">{data.awb}</span>
                    )}
                    {data.customerId && <span> · {data.customerId}</span>} · diajukan {formatTimestampWib(data.createdAt)}
                  </p>
                </div>
                <ClaimStatusBadge status={data.status} />
              </div>
              <div className="mt-5">
                {s === "DITOLAK" ? (
                  <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">Claim ditolak. Lihat alasannya di riwayat.</p>
                ) : (
                  <Stepper status={data.status} />
                )}
              </div>
              <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-slate-500">Jenis claim</dt>
                  <dd className="font-medium text-slate-800">{data.jenis ? CLAIM_JENIS_LABEL[data.jenis] : "Belum dipilih"}</dd>
                </div>
                {data.shipment && (
                  <div>
                    <dt className="text-slate-500">Pengiriman</dt>
                    <dd className="font-medium text-slate-800">
                      {data.shipment.kotaAsal} → {data.shipment.kotaTujuan} · {data.shipment.status}
                    </dd>
                  </div>
                )}
              </dl>
              <div className="mt-4">
                <p className="text-sm text-slate-500">Komentar pengaju</p>
                <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">{data.komentar}</p>
              </div>
            </section>

            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                <ImageIcon size={18} className="text-slate-400" /> Lampiran
              </h2>
              <Photos title="Foto barang" items={data.fotoBarang} onOpen={setLightbox} />
              <Photos title="Surat jalan" items={data.suratJalan} onOpen={setLightbox} />
            </section>

            {/* Aksi sesuai peran dan status */}
            {!closed && (isGms || isClient) && (
              <section className="space-y-4 rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
                <h2 className="font-semibold text-slate-900">
                  {isClient ? (s === "MENUNGGU_CLIENT" ? "Konfirmasi claim" : "Status") : "Review GMS"}
                </h2>

                {isClient && s !== "MENUNGGU_CLIENT" && <p className="text-sm text-slate-500">Claim ini sedang ditangani GMS. Anda akan menerima email bila butuh konfirmasi.</p>}

                {((isClient && s === "MENUNGGU_CLIENT") || (isGms && !data.customerId && (s === "DIAJUKAN" || s === "DIREVIEW_GMS"))) && (
                  <div>
                    <p className="mb-2 text-sm font-medium text-slate-700">Jenis claim</p>
                    <JenisPicker value={jenis} onChange={setJenis} />
                  </div>
                )}

                {(isGms || s === "MENUNGGU_CLIENT") && (
                  <div>
                    <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="komentar">
                      Komentar <span className="text-rose-600">*</span>
                    </label>
                    <textarea
                      id="komentar"
                      rows={3}
                      maxLength={500}
                      value={komentar}
                      onChange={(e) => setKomentar(e.target.value)}
                      placeholder={isClient ? "Tanggapan Anda atas claim ini" : "Catatan review untuk client / riwayat"}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <p className="text-right text-xs text-slate-400">{komentar.length}/500</p>
                  </div>
                )}

                {actionError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{actionError}</p>}

                <div className="flex flex-wrap gap-2">
                  {isClient && s === "MENUNGGU_CLIENT" && (
                    <>
                      <button type="button" disabled={!!busy || needKomentar || !jenis} onClick={() => confirm("SETUJU", "Claim dikonfirmasi dan diteruskan ke GMS.")} className={`${btn} bg-blue-800 text-white hover:bg-blue-900`}>
                        {spin("SETUJU") ?? <Send size={15} />} Konfirmasi Claim
                      </button>
                      <button type="button" disabled={!!busy || needKomentar} onClick={() => confirm("TOLAK", "Claim ditolak.")} className={`${btn} bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50`}>
                        {spin("TOLAK") ?? <X size={15} />} Tolak
                      </button>
                    </>
                  )}
                  {isGms && s === "DIAJUKAN" && (
                    <button type="button" disabled={!!busy} onClick={() => review("MULAI_REVIEW", "Claim ditandai sedang direview.")} className={`${btn} bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50`}>
                      {spin("MULAI_REVIEW")} Mulai Review
                    </button>
                  )}
                  {isGms && (s === "DIAJUKAN" || s === "DIREVIEW_GMS") && data.customerId && (
                    <button type="button" disabled={!!busy || needKomentar} onClick={() => review("TERUSKAN_KE_CLIENT", "Claim diteruskan ke client.")} className={`${btn} bg-blue-800 text-white hover:bg-blue-900`}>
                      {spin("TERUSKAN_KE_CLIENT") ?? <Send size={15} />} Submit ke Client
                    </button>
                  )}
                  {isGms && (s === "DIAJUKAN" || s === "DIREVIEW_GMS") && !data.customerId && (
                    <button type="button" disabled={!!busy || needKomentar || !jenis} onClick={() => review("PROSES", "Claim diproses GMS.", { jenis })} className={`${btn} bg-blue-800 text-white hover:bg-blue-900`}>
                      {spin("PROSES") ?? <Send size={15} />} Proses Claim
                    </button>
                  )}
                  {isGms && (s === "DIAJUKAN" || s === "DIREVIEW_GMS") && (
                    <button type="button" disabled={!!busy || needKomentar} onClick={() => review("TOLAK", "Claim ditolak.")} className={`${btn} bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50`}>
                      {spin("TOLAK") ?? <X size={15} />} Tolak
                    </button>
                  )}
                  {isGms && s === "GMS_PROSES" && (
                    <button type="button" disabled={!!busy || needKomentar} onClick={() => review("SELESAI", "Claim selesai.")} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>
                      {spin("SELESAI") ?? <Check size={15} />} Tandai Selesai
                    </button>
                  )}
                  {isGms && (
                    <button type="button" disabled={!!busy || needKomentar} onClick={() => review("KOMENTAR", "Komentar ditambahkan.")} className={`${btn} bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50`}>
                      {spin("KOMENTAR")} Tambah Komentar Saja
                    </button>
                  )}
                </div>
                {isGms && s === "MENUNGGU_CLIENT" && <p className="text-sm text-slate-500">Menunggu konfirmasi dari client {data.customerId}.</p>}
              </section>
            )}
            {notice && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{notice}</p>}
          </div>

          <div className="space-y-5">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                <CircleUser size={18} className="text-slate-400" /> Pengaju
              </h2>
              {data.pengaju ? (
                <div className="mt-3 space-y-1 text-sm">
                  <p className="font-medium text-slate-800">
                    {isGms && data.pengaju.id && !data.pengaju.dihapus ? (
                      <Link to={adminPath(`/pengguna-external/${data.pengaju.id}`)} className="text-blue-800 hover:underline">
                        {data.pengaju.nama}
                      </Link>
                    ) : (
                      data.pengaju.nama
                    )}
                  </p>
                  {data.pengaju.email && <p className="text-slate-600">{data.pengaju.email}</p>}
                  {data.pengaju.telepon && <p className="text-slate-600">+{data.pengaju.telepon}</p>}
                  {data.pengaju.alamat && <p className="text-slate-500">{data.pengaju.alamat}</p>}
                </div>
              ) : (
                <p className="mt-2 text-sm text-slate-400">-</p>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-2 font-semibold text-slate-900">
                <FileText size={18} className="text-slate-400" /> Riwayat
              </h2>
              <ol className="mt-3 space-y-4">
                {data.events.map((e) => (
                  <li key={e.id} className="border-l-2 border-slate-200 pl-3">
                    <p className="text-xs text-slate-400">{formatTimestampWib(e.createdAt)}</p>
                    <p className="text-sm font-medium text-slate-800">
                      {ACTOR_LABEL[e.actorType]} · {e.actorNama}
                    </p>
                    {e.statusBaru && <p className="text-xs text-slate-500">Status: {CLAIM_STATUS_LABEL[e.statusBaru]}</p>}
                    {e.komentar && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{e.komentar}</p>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      )}
      <ImageLightbox src={lightbox} onClose={() => setLightbox(null)} />
    </AdminLayout>
  );
}
