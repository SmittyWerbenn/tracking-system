import { ArrowLeft, Mail, MapPin, Phone, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { api, ApiError } from "../../utils/apiClient";
import { CLAIM_JENIS_LABEL, type ClaimSummary } from "../../utils/claims";
import { formatTimestampWib } from "../../utils/format";
import { adminPath } from "../../utils/urls";
import { ClaimStatusBadge } from "./ClaimList";

interface ExternalUserDetailData {
  id: string;
  nama: string;
  email: string | null;
  telepon: string | null;
  alamat: string | null;
  fotoUrl: string | null;
  googleLinked: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  claims: ClaimSummary[];
}

export default function ExternalUserDetail() {
  const { id = "" } = useParams();
  const [data, setData] = useState<ExternalUserDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetStep, setResetStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [newPassword, setNewPassword] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  async function resetPassword() {
    setResetStep("busy");
    setResetError(null);
    try {
      const res = await api.post<{ password: string }>(`/api/external-users/${encodeURIComponent(id)}/reset-password`);
      setNewPassword(res.password);
    } catch (err) {
      setResetError(err instanceof ApiError ? err.message : "Gagal mereset kata sandi.");
    } finally {
      setResetStep("idle");
    }
  }

  useEffect(() => {
    api
      .get<ExternalUserDetailData>(`/api/external-users/${encodeURIComponent(id)}`)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Gagal memuat profil."));
  }, [id]);

  return (
    <AdminLayout>
      <Link to={adminPath("/pengguna-external")} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft size={16} /> Kembali ke daftar
      </Link>
      {error && <p className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
      {!data && !error && <p className="mt-6 text-sm text-slate-400">Memuat...</p>}
      {data && (
        <div className="mt-3 grid gap-5 lg:grid-cols-3">
          <section className="rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            {data.fotoUrl ? (
              <img src={data.fotoUrl} alt={data.nama} className="mx-auto h-24 w-24 rounded-full object-cover ring-4 ring-blue-50" />
            ) : (
              <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <UserRound size={40} />
              </div>
            )}
            <h1 className="mt-3 text-lg font-semibold text-slate-900">{data.nama}</h1>
            <p className="text-xs text-slate-500">Pengguna External{data.googleLinked ? " · Login Google" : ""}</p>
            <div className="mt-4 space-y-2 text-left text-sm">
              <p className="flex gap-2 text-slate-700"><Mail size={16} className="mt-0.5 shrink-0 text-slate-400" /> {data.email ?? "-"}</p>
              <p className="flex gap-2 text-slate-700"><Phone size={16} className="mt-0.5 shrink-0 text-slate-400" /> {data.telepon ? `+${data.telepon}` : "-"}</p>
              <p className="flex gap-2 text-slate-700"><MapPin size={16} className="mt-0.5 shrink-0 text-slate-400" /> {data.alamat ?? "-"}</p>
            </div>
            <p className="mt-4 text-left text-xs text-slate-400">
              Daftar {formatTimestampWib(data.createdAt)}
              {data.lastLoginAt ? ` · login terakhir ${formatTimestampWib(data.lastLoginAt)}` : ""}
            </p>
            <div className="mt-4 border-t border-slate-100 pt-4 text-left text-sm">
              {newPassword ? (
                <div className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
                  Kata sandi sementara: <span className="font-mono font-semibold select-all">{newPassword}</span>
                  <p className="mt-1 text-xs">Hanya tampil sekali. Minta pengguna menggantinya setelah login.</p>
                </div>
              ) : resetStep === "idle" ? (
                <button type="button" onClick={() => setResetStep("confirm")} className="font-medium text-blue-700 hover:underline">
                  Reset kata sandi
                </button>
              ) : (
                <div className="rounded-lg bg-amber-50 p-3 text-amber-900">
                  <p>Pastikan yang meminta benar pemilik akun ini. Ia akan keluar dari semua HP.</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={resetStep === "busy"} onClick={() => void resetPassword()} className="rounded-lg bg-blue-700 px-3 py-1.5 font-medium text-white disabled:opacity-60">
                      {resetStep === "busy" ? "Memproses..." : "Ya, reset"}
                    </button>
                    <button type="button" disabled={resetStep === "busy"} onClick={() => setResetStep("idle")} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700">
                      Batal
                    </button>
                  </div>
                </div>
              )}
              {resetError && <p className="mt-2 text-xs text-rose-700">{resetError}</p>}
            </div>
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <h2 className="font-semibold text-slate-900">Riwayat Claim</h2>
            <div className="mt-3 divide-y divide-slate-100">
              {data.claims.map((c) => (
                <Link key={c.id} to={adminPath(`/claim/${c.id}`)} className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-slate-50">
                  <div>
                    <p className="font-mono text-sm font-semibold text-slate-900">{c.nomor}</p>
                    <p className="text-xs text-slate-500">
                      Resi {c.awb} · {c.jenis ? CLAIM_JENIS_LABEL[c.jenis] : "Jenis belum dipilih"} · {formatTimestampWib(c.createdAt)}
                    </p>
                  </div>
                  <ClaimStatusBadge status={c.status} />
                </Link>
              ))}
              {data.claims.length === 0 && <p className="py-6 text-center text-sm text-slate-400">Belum ada claim.</p>}
            </div>
          </section>
        </div>
      )}
    </AdminLayout>
  );
}
