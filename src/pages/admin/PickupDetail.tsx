import { ArrowLeft, Check, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { api, ApiError } from "../../utils/apiClient";
import { formatTimestampWib } from "../../utils/format";
import { KEMASAN_LABEL, PICKUP_STATUS_LABEL, formatJadwal, type PickupDetailData } from "../../utils/pickups";
import { adminPath } from "../../utils/urls";
import { PickupStatusBadge } from "./PickupList";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-slate-800">{children}</dd>
    </div>
  );
}

const INPUT = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";
const BTN = "inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";

export default function PickupDetail() {
  const { id = "" } = useParams();
  const [data, setData] = useState<PickupDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pesan, setPesan] = useState("");
  const [tanggal, setTanggal] = useState("");
  const [jam, setJam] = useState("");
  const [awb, setAwb] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await api.get<PickupDetailData>(`/api/pickups/${encodeURIComponent(id)}`);
      setData(d);
      setTanggal(d.tanggalJemput);
      setJam(d.jamJemput);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat request pickup.");
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(aksi: "KONFIRMASI" | "TOLAK" | "DIJEMPUT", okText: string, extra: Record<string, unknown> = {}) {
    setBusy(aksi);
    setActionError(null);
    setNotice(null);
    try {
      await api.post(`/api/pickups/${encodeURIComponent(id)}/review`, { aksi, pesan, ...extra });
      setPesan("");
      setNotice(okText);
      await load();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Aksi gagal. Coba lagi.");
    } finally {
      setBusy(null);
    }
  }
  const icon = (aksi: string, idle: ReactNode) => (busy === aksi ? <Loader2 size={15} className="animate-spin" /> : idle);
  const scheduleChanged = !!data && (tanggal !== data.tanggalJemput || jam !== data.jamJemput);

  return (
    <AdminLayout>
      <Link to={adminPath("/request-pickup")} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={16} /> Kembali ke daftar request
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
                  <p className="mt-1 text-sm text-slate-500">Diajukan {formatTimestampWib(data.createdAt)}</p>
                </div>
                <PickupStatusBadge status={data.status} />
              </div>
              <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                <Row label="Jadwal jemput">{formatJadwal(data.tanggalJemput, data.jamJemput)}</Row>
                <Row label="Resi">
                  {data.awb ? (
                    <Link to={adminPath(`/resi/${data.awb}`)} className="font-mono text-blue-800 hover:underline">
                      {data.awb}
                    </Link>
                  ) : (
                    "Belum dibuat"
                  )}
                </Row>
                <Row label="Penjemputan">
                  {data.picNama} · +{data.picTelepon}
                  <span className="block font-normal text-slate-600">
                    {data.alamatJemput}, {data.kotaJemput}
                  </span>
                </Row>
                <Row label="Tujuan">
                  {data.penerimaNama} · +{data.penerimaTelepon}
                  <span className="block font-normal text-slate-600">
                    {data.alamatTujuan}, {data.kotaTujuan}
                  </span>
                </Row>
                <Row label="Barang">
                  {data.deskripsiBarang}
                  <span className="block font-normal text-slate-600">
                    {KEMASAN_LABEL[data.kemasan] ?? data.kemasan} · {data.jumlahKoli} koli · {data.beratKg} kg{data.volumeM3 ? ` · ${data.volumeM3} m³` : ""}
                  </span>
                </Row>
                <Row label="Biaya dibebankan ke">{data.biayaOleh === "PENGIRIM" ? "Pengirim" : "Penerima"}</Row>
                <Row label="Asuransi">{data.asuransi ? `Ya, nilai barang Rp ${(data.nilaiBarang ?? 0).toLocaleString("id-ID")}` : "Tidak"}</Row>
                <Row label="Packing kayu">{data.packingKayu ? "Ya" : "Tidak"}</Row>
              </dl>
              {data.catatanDriver && (
                <div className="mt-4">
                  <p className="text-sm text-slate-500">Catatan untuk driver</p>
                  <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">{data.catatanDriver}</p>
                </div>
              )}
            </section>

            {(data.status === "DIAJUKAN" || data.status === "DIKONFIRMASI") && (
              <section className="space-y-4 rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
                <h2 className="font-semibold text-slate-900">{data.status === "DIAJUKAN" ? "Konfirmasi request" : "Catat penjemputan"}</h2>
                {data.status === "DIAJUKAN" ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-slate-700">
                      Tanggal jemput
                      <input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className={`mt-1 ${INPUT}`} />
                    </label>
                    <label className="block text-sm font-medium text-slate-700">
                      Jam (WIB)
                      <input type="time" value={jam} onChange={(e) => setJam(e.target.value)} className={`mt-1 ${INPUT}`} />
                    </label>
                  </div>
                ) : (
                  <label className="block text-sm font-medium text-slate-700">
                    Nomor resi
                    <input value={awb} onChange={(e) => setAwb(e.target.value.toUpperCase())} placeholder="Contoh: TATA1A2B3C4D5E6" className={`mt-1 font-mono ${INPUT}`} />
                    <span className="mt-1 block text-xs font-normal text-slate-500">
                      Buat dulu pengirimannya di{" "}
                      <Link to={adminPath("/pengiriman/baru")} className="text-blue-800 hover:underline">
                        Buat Pengiriman
                      </Link>
                      , lalu isi nomor resinya di sini supaya pemohon bisa melacak.
                    </span>
                  </label>
                )}
                <label className="block text-sm font-medium text-slate-700">
                  Pesan untuk pemohon
                  <textarea rows={3} maxLength={500} value={pesan} onChange={(e) => setPesan(e.target.value)} placeholder="Opsional, wajib diisi bila menolak" className={`mt-1 ${INPUT}`} />
                </label>
                {actionError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{actionError}</p>}
                <div className="flex flex-wrap gap-2">
                  {data.status === "DIAJUKAN" ? (
                    <button
                      type="button"
                      disabled={!!busy || !tanggal || !jam}
                      onClick={() => act("KONFIRMASI", "Request dikonfirmasi. Pemohon sudah diberi tahu.", scheduleChanged ? { tanggalJemput: tanggal, jamJemput: jam } : {})}
                      className={`${BTN} bg-blue-800 text-white hover:bg-blue-900`}
                    >
                      {icon("KONFIRMASI", <Check size={15} />)} Konfirmasi
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!!busy || !awb.trim()}
                      onClick={() => act("DIJEMPUT", "Penjemputan dicatat. Pemohon sudah menerima nomor resinya.", { awb })}
                      className={`${BTN} bg-emerald-700 text-white hover:bg-emerald-800`}
                    >
                      {icon("DIJEMPUT", <Check size={15} />)} Tandai Sudah Dijemput
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!!busy || !pesan.trim()}
                    onClick={() => act("TOLAK", "Request ditolak. Pemohon sudah diberi tahu.")}
                    className={`${BTN} bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50`}
                  >
                    {icon("TOLAK", <X size={15} />)} Tolak
                  </button>
                </div>
              </section>
            )}
            {notice && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{notice}</p>}
          </div>

          <div className="space-y-5">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="font-semibold text-slate-900">Pemohon</h2>
              {data.pemohon && (
                <div className="mt-3 space-y-1 text-sm">
                  <p className="font-medium text-slate-800">
                    {data.pemohon.dihapus ? (
                      data.pemohon.nama
                    ) : (
                      <Link to={adminPath(`/pengguna-external/${data.pemohon.id}`)} className="text-blue-800 hover:underline">
                        {data.pemohon.nama}
                      </Link>
                    )}
                  </p>
                  {data.pemohon.email && <p className="text-slate-600">{data.pemohon.email}</p>}
                  {data.pemohon.telepon && <p className="text-slate-600">+{data.pemohon.telepon}</p>}
                </div>
              )}
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="font-semibold text-slate-900">Riwayat</h2>
              <ol className="mt-3 space-y-4">
                {data.timeline.map((e) => (
                  <li key={e.id} className="border-l-2 border-slate-200 pl-3">
                    <p className="text-xs text-slate-400">{formatTimestampWib(e.createdAt)}</p>
                    <p className="text-sm font-medium text-slate-800">{PICKUP_STATUS_LABEL[e.status]}</p>
                    <p className="text-xs text-slate-500">{e.actorNama}</p>
                    {e.pesan && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{e.pesan}</p>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
