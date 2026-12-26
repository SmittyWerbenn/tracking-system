import { CalendarClock, ChevronRight, PackageCheck, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { Pagination } from "../../components/Pagination";
import { RefreshButton } from "../../components/RefreshButton";
import { PICKUP_STATUS_CLASS, PICKUP_STATUS_LABEL, formatJadwal, type PickupItem, type PickupStatus } from "../../utils/pickups";
import { useDebounced, usePagedList } from "../../utils/usePagedList";
import { adminPath } from "../../utils/urls";

const TABS: { key: string; label: string; statuses: PickupStatus[] | null }[] = [
  { key: "baru", label: "Perlu Konfirmasi", statuses: ["DIAJUKAN"] },
  { key: "jemput", label: "Siap Dijemput", statuses: ["DIKONFIRMASI"] },
  { key: "selesai", label: "Sudah Dijemput", statuses: ["DIJEMPUT"] },
  { key: "batal", label: "Ditolak / Batal", statuses: ["DITOLAK", "DIBATALKAN"] },
  { key: "semua", label: "Semua", statuses: null },
];

export function PickupStatusBadge({ status }: { status: PickupStatus }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${PICKUP_STATUS_CLASS[status]}`}>
      {PICKUP_STATUS_LABEL[status]}
    </span>
  );
}

export default function PickupList() {
  const [tab, setTab] = useState("baru");
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const statuses = TABS.find((t) => t.key === tab)?.statuses;
  const list = usePagedList<PickupItem>("/api/pickups", { status: statuses?.join(","), q: query });
  const counts = (list.extra.counts ?? {}) as Partial<Record<PickupStatus, number>>;
  const countFor = (s: PickupStatus[] | null) => (s ?? (Object.keys(PICKUP_STATUS_LABEL) as PickupStatus[])).reduce((n, k) => n + (counts[k] ?? 0), 0);

  return (
    <AdminLayout>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Request Pickup</h1>
          <p className="mt-1 text-sm text-slate-500">Permintaan jemput barang dari aplikasi GMS. Belum menjadi pengiriman sampai dikonfirmasi.</p>
        </div>
        <RefreshButton refreshing={list.loading} onClick={() => void list.reload()} />
      </div>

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
            placeholder="Cari no. request, resi, PIC, atau kota"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </label>
      </div>

      {list.error && <p className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{list.error}</p>}

      <div className="mt-4 space-y-2">
        {list.items.map((p) => (
          <Link
            key={p.id}
            to={adminPath(`/request-pickup/${p.id}`)}
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-300 hover:bg-blue-50/30"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-sm font-semibold text-slate-900">{p.nomor}</span>
                <PickupStatusBadge status={p.status} />
              </div>
              <p className="mt-1 text-sm text-slate-700">
                {p.kotaJemput} → {p.kotaTujuan} · {p.jumlahKoli} koli · {p.beratKg} kg
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500">
                <CalendarClock size={13} /> Jemput {formatJadwal(p.tanggalJemput, p.jamJemput)} · {p.pemohonNama}
                {p.awb && <span className="font-mono"> · Resi {p.awb}</span>}
              </p>
            </div>
            <ChevronRight size={18} className="shrink-0 text-slate-300" />
          </Link>
        ))}
        {list.items.length === 0 && !list.error && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-400">
            <PackageCheck size={24} className="mx-auto mb-2 text-slate-300" />
            {list.loading ? "Memuat..." : "Tidak ada request pickup di sini."}
          </div>
        )}
      </div>

      <Pagination meta={list.meta} page={list.page} pageSize={list.pageSize} loading={list.loading} onPage={list.setPage} onPageSize={list.setPageSize} unit="request" />
    </AdminLayout>
  );
}
