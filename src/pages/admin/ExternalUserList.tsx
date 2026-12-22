import { ChevronRight, Search, UserRound } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { Pagination } from "../../components/Pagination";
import { formatTimestampWib } from "../../utils/format";
import { useDebounced, usePagedList } from "../../utils/usePagedList";
import { adminPath } from "../../utils/urls";

interface ExternalUserRow {
  id: string;
  nama: string;
  email: string | null;
  telepon: string | null;
  alamat: string | null;
  googleLinked: number;
  createdAt: string;
  lastLoginAt: string | null;
  jumlahClaim: number;
}

export default function ExternalUserList() {
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const list = usePagedList<ExternalUserRow>("/api/external-users", { q: query });

  return (
    <AdminLayout>
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Pengguna External</h1>
        <p className="mt-1 text-sm text-slate-500">Akun yang mendaftar sendiri di aplikasi GMS (di luar client).</p>
      </div>

      <label className="relative mt-5 block w-full sm:w-80">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cari nama, email, atau nomor HP"
          className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </label>

      {list.error && <p className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{list.error}</p>}

      <div className="mt-4 space-y-2">
        {list.items.map((u) => (
          <Link
            key={u.id}
            to={adminPath(`/pengguna-external/${u.id}`)}
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <UserRound size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-slate-900">
                {u.nama}
                {!!u.googleLinked && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-normal text-slate-500">Google</span>}
              </p>
              <p className="truncate text-sm text-slate-600">{[u.email, u.telepon ? `+${u.telepon}` : null].filter(Boolean).join(" · ")}</p>
              <p className="text-xs text-slate-400">
                Daftar {formatTimestampWib(u.createdAt)} · {u.jumlahClaim} claim
              </p>
            </div>
            <ChevronRight size={18} className="shrink-0 text-slate-300" />
          </Link>
        ))}
        {list.items.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-400">
            {list.loading ? "Memuat..." : "Belum ada pengguna external."}
          </div>
        )}
      </div>

      <Pagination meta={list.meta} page={list.page} pageSize={list.pageSize} loading={list.loading} onPage={list.setPage} onPageSize={list.setPageSize} unit="pengguna" />
    </AdminLayout>
  );
}
