import { ChevronRight, Search, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { Pagination } from "../../components/Pagination";
import { RefreshButton } from "../../components/RefreshButton";
import { useAuth } from "../../store/AuthContext";
import { CLAIM_JENIS_LABEL, CLAIM_STATUS_CLASS, CLAIM_STATUS_LABEL, type ClaimStatus, type ClaimSummary } from "../../utils/claims";
import { formatTimestampWib } from "../../utils/format";
import { useDebounced, usePagedList } from "../../utils/usePagedList";
import { adminPath } from "../../utils/urls";
import { ClaimEmailSetting } from "./ClaimEmailSetting";

const TABS: { key: string; label: string; statuses: ClaimStatus[] | null }[] = [
  { key: "semua", label: "Semua", statuses: null },
  { key: "baru", label: "Perlu Review", statuses: ["DIAJUKAN", "DIREVIEW_GMS"] },
  { key: "client", label: "Menunggu Client", statuses: ["MENUNGGU_CLIENT"] },
  { key: "proses", label: "Diproses", statuses: ["GMS_PROSES"] },
  { key: "tutup", label: "Selesai / Ditolak", statuses: ["SELESAI", "DITOLAK"] },
];

export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${CLAIM_STATUS_CLASS[status]}`}>
      {CLAIM_STATUS_LABEL[status]}
    </span>
  );
}

export default function ClaimList() {
  const { profile } = useAuth();
  const isClient = profile?.role === "Client";
  const [tab, setTab] = useState(isClient ? "client" : "baru");
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const statuses = TABS.find((t) => t.key === tab)?.statuses;
  const list = usePagedList<ClaimSummary>("/api/claims", { status: statuses?.join(","), q: query });
  const counts = (list.extra.counts ?? {}) as Partial<Record<ClaimStatus, number>>;
  const countFor = (s: ClaimStatus[] | null) => (s ?? (Object.keys(CLAIM_STATUS_LABEL) as ClaimStatus[])).reduce((n, k) => n + (counts[k] ?? 0), 0);
  const [refreshing, setRefreshing] = useState(false);

  return (
    <AdminLayout>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Claim</h1>
          <p className="mt-1 text-sm text-slate-500">
            {isClient ? "Claim atas pengiriman Anda yang menunggu konfirmasi." : "Claim barang rusak / tukar barang yang diajukan dari aplikasi GMS."}
          </p>
        </div>
        <RefreshButton
          refreshing={refreshing}
          onClick={async () => {
            setRefreshing(true);
            try {
              await list.reload();
            } finally {
              setRefreshing(false);
            }
          }}
        />
      </div>

      {(profile?.role === "Superadmin" || profile?.role === "Admin") && <ClaimEmailSetting canEdit={profile.role === "Superadmin"} />}

      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${
                tab === t.key ? "bg-blue-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"
              }`}
            >
              {t.label}
              <span className={`ml-1.5 text-xs ${tab === t.key ? "text-blue-100" : "text-slate-400"}`}>{countFor(t.statuses)}</span>
            </button>
          ))}
        </div>
        <label className="relative block w-full lg:w-72">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari no. claim / no. resi"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </label>
      </div>

      {list.error && <p className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{list.error}</p>}

      {/* Kartu: rapi di HP maupun desktop, tanpa tabel yang harus digeser. */}
      <div className="mt-4 space-y-2">
        {list.items.map((c) => (
          <Link
            key={c.id}
            to={adminPath(`/claim/${c.id}`)}
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30"
          >
            <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-orange-600 sm:flex">
              <ShieldAlert size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-sm font-semibold text-slate-900">{c.nomor}</span>
                <ClaimStatusBadge status={c.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600">
                Resi <span className="font-mono">{c.awb}</span>
                {c.customerId && !isClient ? <span className="text-slate-400"> · {c.customerId}</span> : null}
                {" · "}
                {c.jenis ? CLAIM_JENIS_LABEL[c.jenis] : <span className="text-slate-400">Jenis belum dipilih</span>}
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                {c.pengajuNama} · diperbarui {formatTimestampWib(c.updatedAt)}
              </p>
            </div>
            <ChevronRight size={18} className="shrink-0 text-slate-300" />
          </Link>
        ))}
        {list.items.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-400">
            <ShieldAlert size={24} className="mx-auto mb-2 text-slate-300" />
            {list.loading ? "Memuat..." : "Tidak ada claim."}
          </div>
        )}
      </div>

      <Pagination meta={list.meta} page={list.page} pageSize={list.pageSize} loading={list.loading} onPage={list.setPage} onPageSize={list.setPageSize} unit="claim" />
    </AdminLayout>
  );
}
