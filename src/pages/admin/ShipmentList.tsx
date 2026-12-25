import { actionClass } from "../../components/ActionButton";
import { DoBalikBadge } from "../../components/DoBalikBadge";
import { adminPath } from "../../utils/urls";
import { AlertTriangle, ArrowRight, CheckCircle2, Download, Eye, FileEdit, LayoutGrid, LayoutList, ListTree, Loader2, MapPin, PackageSearch, Pencil, Printer, RefreshCw, RotateCcw, Rows3, Search, SlidersHorizontal, X, XCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { ClaimDecisionModal } from "../../components/ClaimDecisionModal";
import { EditShipmentModal } from "../../components/EditShipmentModal";
import { ShipmentCard } from "../../components/ShipmentCard";
import { StatusBadge } from "../../components/StatusBadge";
import { useAuth } from "../../store/AuthContext";
import { useSettings } from "../../store/SettingsContext";
import { fetchAllShipments, useShipments, type PendingClaim } from "../../store/ShipmentContext";
import { Pagination } from "../../components/Pagination";
import { usePageSize } from "../../utils/usePagedList";
import { useListLayout } from "../../utils/useListLayout";
import { api } from "../../utils/apiClient";
import type { Shipment, ShipmentStatus } from "../../types";
import { exportShipmentsCsv } from "../../utils/exportCsv";
import { exportFilePrefix, formatTanggalJam, formatTanggalPendek, stripKeteranganMeta, todayISO, isoToWib } from "../../utils/format";
import { shipmentFleets } from "../../utils/fleets";
import { SHIPMENT_STATUS_OPTIONS } from "../../utils/status";
import { CancelOrderActions } from "../../components/CancelOrderActions";
import { HoldOrderActions } from "../../components/HoldOrderActions";
import { ForwardMitraAction } from "../../components/ForwardMitraAction";
import { MultiSelectFilter } from "../../components/MultiSelectFilter";
import { ExportResiButtons } from "../../components/resi/ExportResiButtons";

const NO_CLIENT = "__none__";

/** Quick filter: every shipment that is still running (backend excludes Selesai / POD Kembali / Closed / Dibatalkan). */
const ON_PROCESS = "on_process";

function isShipmentStatus(value: string): value is ShipmentStatus {
  return (SHIPMENT_STATUS_OPTIONS as string[]).includes(value);
}

/** Fully server-side list: search (debounced), status, Client ID, date range
 * and "macet" are all sent to the API, which filters -> sorts -> LIMIT/OFFSETs
 * so only the visible page is ever loaded. */
function pickupOf(s: Shipment): string | undefined {
  return (s.timeline ?? []).find((e) => e.ltlStage === "PICKED_UP" || (e.type === "Di pickup" && !e.ltlStage))?.tanggal?.slice(0, 10) ?? s.pickupAt?.slice(0, 10);
}

export default function ShipmentList() {
  const { shipments, isLoading, listMeta, refresh, fetchPendingClaims, confirmClaim, rejectClaim, requestRecovery } =
    useShipments();
  const { settings } = useSettings();
  const { profile } = useAuth();
  const canCreateShipment =
    profile?.role === "Superadmin" || profile?.role === "Admin" || profile?.role === "Client";
  const canManageClaims = profile?.role === "Superadmin" || profile?.role === "Admin";
  const [searchParams, setSearchParams] = useSearchParams();
  // Search + filters live in the URL (q, client, from, to, view; status / macet already did), so opening a resi and pressing
  // "Kembali" (history back) restores the same search box, filters and list instead of an empty page.
  const [query, setQuery] = useState(() => searchParams.get("q") ?? "");
  const [debouncedQuery, setDebouncedQuery] = useState(() => (searchParams.get("q") ?? "").trim());
  const [dateFrom, setDateFrom] = useState(() => searchParams.get("from") ?? "");
  const [dateTo, setDateTo] = useState(() => searchParams.get("to") ?? "");
  // Client ID filter is multi select; kept in the URL / API as a comma-separated list ("TATA,TATALK").
  const [clientFilter, setClientFilter] = useState<string[]>(() =>
    (searchParams.get("client") ?? "").split(",").map((v) => v.trim()).filter(Boolean),
  );
  const clientFilterParam = clientFilter.join(",");
  const { layout, setLayout, canChoose: canChooseLayout } = useListLayout();
  // Phones only: DO Balik, Client ID and dates sit behind the "Filter" button. Open on arrival if one of them is active.
  const [filtersOpen, setFiltersOpen] = useState(() => ["client", "from", "to", "dobalik"].some((k) => searchParams.get(k)));
  const [viewMode, setViewMode] = useState<"ringkas" | "detail">(() => (searchParams.get("view") === "detail" ? "detail" : "ringkas"));
  const [pendingClaims, setPendingClaims] = useState<PendingClaim[]>([]);
  const [claimActionAwb, setClaimActionAwb] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);

  // "Ajukan Pemulihan": Client only, cancelled orders without an active request.
  // The order itself is not touched - GMS Admin / Superadmin decide.
  const [recoveryTargetAwb, setRecoveryTargetAwb] = useState<string | null>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  function canRequestRecovery(s: { status: ShipmentStatus; recovery?: { status: string } }): boolean {
    return profile?.role === "Client" && s.status === "Dibatalkan" && s.recovery?.status !== "PENDING";
  }

  async function handleRequestRecovery() {
    if (!recoveryTargetAwb) return;
    setRecoveryPending(true);
    setRecoveryError(null);
    const result = await requestRecovery(recoveryTargetAwb);
    setRecoveryPending(false);
    if (result.ok) setRecoveryTargetAwb(null);
    else setRecoveryError(result.error);
  }

  // Client: edit all data of an order that is still "Dalam Persiapan".
  const [editTargetAwb, setEditTargetAwb] = useState<string | null>(null);

  function canEditAlamatRow(s: { status: ShipmentStatus }): boolean {
    return profile?.role === "Client" && s.status === "Dalam Persiapan";
  }

  function loadPendingClaims() {
    if (!canManageClaims) return;
    fetchPendingClaims()
      .then(setPendingClaims)
      .catch(() => {});
  }

  useEffect(() => {
    loadPendingClaims();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Confirm / Tolak first open a second-confirmation dialog (AWB, driver, unit);
  // nothing is sent until the admin presses the explicit button inside it.
  const [claimDialog, setClaimDialog] = useState<{ mode: "confirm" | "reject"; claim: PendingClaim } | null>(null);

  async function submitClaimDialog() {
    if (!claimDialog) return;
    const { mode, claim } = claimDialog;
    setClaimActionAwb(claim.awb);
    setClaimError(null);
    const seen = { driverId: claim.driver.id, truckId: claim.truck?.id ?? null };
    const result = mode === "confirm" ? await confirmClaim(claim.awb, seen) : await rejectClaim(claim.awb, seen);
    setClaimActionAwb(null);
    if (result.ok) {
      setClaimDialog(null);
      loadPendingClaims();
    } else {
      setClaimError(result.error);
      loadPendingClaims(); // show the real, current state behind the dialog
    }
  }

  const statusParam = searchParams.get("status") ?? "";
  const statusFilter: ShipmentStatus | typeof ON_PROCESS | "Semua" =
    statusParam === ON_PROCESS ? ON_PROCESS : isShipmentStatus(statusParam) ? statusParam : "Semua";
  const macetOnly = searchParams.get("macet") === "1";
  // DO Balik filter: "1" = only DO Balik AWB, "pending" = DO Balik not returned yet.
  const doBalikParam = searchParams.get("dobalik");
  const doBalikFilter: "1" | "pending" | "" = doBalikParam === "1" || doBalikParam === "pending" ? doBalikParam : "";

  const extraFilterCount = [doBalikFilter, clientFilterParam, dateFrom || dateTo].filter(Boolean).length;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  // Mirror the search box / filters into the URL (replace, so typing does not pile up history entries).
  useEffect(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        const put = (key: string, value: string) => (value ? next.set(key, value) : next.delete(key));
        put("q", query);
        put("client", clientFilterParam);
        put("from", dateFrom);
        put("to", dateTo);
        put("view", viewMode === "detail" ? "detail" : "");
        return next.toString() === prev.toString() ? prev : next;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, clientFilterParam, dateFrom, dateTo, viewMode]);

  const [pageSize, setPageSize] = usePageSize();
  const macetDays = macetOnly ? settings.stagnantThresholdDays : undefined;
  const filterParams = {
    status: statusFilter === "Semua" ? undefined : statusFilter,
    q: debouncedQuery || undefined,
    customer: clientFilterParam || undefined,
    from: dateFrom || undefined,
    to: dateTo || undefined,
    macet: macetDays,
    doBalik: doBalikFilter || undefined,
  };
  // Page resets to 1 whenever a filter / search / page size changes.
  const filterSig = JSON.stringify([filterParams, pageSize]);
  const [pageState, setPageState] = useState({ sig: filterSig, page: 1 });
  const page = pageState.sig === filterSig ? pageState.page : 1;
  const setPage = (p: number) => setPageState({ sig: filterSig, page: Math.max(1, p) });

  const reloadList = () => refresh({ ...filterParams, page, limit: pageSize });

  useEffect(() => {
    reloadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterSig, page]);

  // Page fell off the end (e.g. the last row on it was just cancelled/deleted): go back to the last valid one.
  useEffect(() => {
    if (!isLoading && listMeta.total > 0 && page > listMeta.totalPages) setPage(listMeta.totalPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, listMeta.total, listMeta.totalPages, page]);

  const [refreshing, setRefreshing] = useState(false);
  async function handleRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([
        reloadList(),
        canManageClaims ? fetchPendingClaims().then(setPendingClaims).catch(() => {}) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  function handleStatusFilterChange(value: ShipmentStatus | typeof ON_PROCESS | "Semua") {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === "Semua") {
        next.delete("status");
      } else {
        next.set("status", value);
      }
      return next;
    });
  }

  function clearMacetFilter() {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("macet");
      return next;
    });
  }

  // Client ID options for the filter come from the API (distinct Client IDs the
  // user may see), not from whatever rows happen to be on screen.
  // Client accounts only get the filter when they hold several Client IDs (options come from their own scope).
  const showClientPicker = profile?.role !== "Client" || (profile?.customerIds?.length ?? 0) > 1;
  const [clientOptions, setClientOptions] = useState<{ value: string; count: number; label: string }[]>([]);
  useEffect(() => {
    if (!showClientPicker) return;
    api
      .get<{ items: { customerId: string | null; count: number }[] }>("/api/shipments/clients")
      .then((res) =>
        setClientOptions(
          res.items.map((r) => ({
            value: r.customerId ?? NO_CLIENT,
            count: r.count,
            label: r.customerId ?? "Tanpa Client ID",
          })),
        ),
      )
      .catch(() => {});
  }, [showClientPicker]);

  // Client names (master data) for the export file names: "PT Tata Logistik_data-pengiriman-YYYY-MM-DD.csv".
  const [clientNames, setClientNames] = useState<Record<string, string>>({});
  useEffect(() => {
    api
      .get<{ items: string[]; clients?: { customerId: string; nama: string | null }[] }>("/api/customer-ids")
      .then((res) => setClientNames(Object.fromEntries((res.clients ?? []).filter((c) => c.nama).map((c) => [c.customerId, c.nama as string]))))
      .catch(() => {});
  }, []);
  // A Client account without the picker only ever sees its own Client ID, so its file carries its own name.
  const exportClientIds = clientFilter.length
    ? clientFilter
    : profile?.role === "Client" && !showClientPicker
      ? (profile.customerIds?.length ? profile.customerIds : profile.customerId ? [profile.customerId] : [])
      : [];
  const exportPrefix = exportFilePrefix(exportClientIds, (id) => (id === NO_CLIENT ? "Tanpa Client ID" : clientNames[id]));

  const filtered = shipments;

  // Exports every order matching the active filters (all pages), not just the
  // 20 on screen.
  const [exporting, setExporting] = useState(false);
  async function handleExport() {
    if (listMeta.total === 0) return;
    setExporting(true);
    try {
      // Ringkas = the file handed to clients: no Keterangan Internal. Detail = internal archive.
      const detail = viewMode === "detail";
      const all = await fetchAllShipments(filterParams);
      // File name: "{Nama Client}_data-pengiriman-YYYY-MM-DD.csv"; "Gms Logistics_..." when not filtered by Client ID.
      exportShipmentsCsv(all, `${exportPrefix}_data-pengiriman-${todayISO()}.csv`, { includeInternalNotes: detail });
    } finally {
      setExporting(false);
    }
  }

  function lastUpdate(awb: string) {
    const s = shipments.find((x) => x.awb === awb);
    const last = s?.timeline[s.timeline.length - 1];
    if (!last) return "-";
    return `${formatTanggalPendek(last.tanggal)}, ${last.jam}`;
  }

  // Shared by the table ("Baris") and the cards ("Kotak").
  function renderStatus(s: Shipment): ReactNode {
    return (
      <>
        <StatusBadge status={s.status} size="sm" timeline={s.timeline} />
        {s.cancellation && s.status !== "Dibatalkan" && (s.cancellation.status === "PENDING" || s.cancellation.status === "REJECTED") && (
          <p className={`mt-1 text-[11px] font-medium ${s.cancellation.status === "PENDING" ? "text-amber-700" : "text-rose-600"}`}>
            Pembatalan: {s.cancellation.status === "PENDING" ? "Menunggu Konfirmasi Client" : "Ditolak Client"}
          </p>
        )}
        {s.status === "Dibatalkan" && s.recovery && (profile?.role === "Client" || profile?.role === "Superadmin" || profile?.role === "Admin") && (
          <p
            className={`mt-1 text-[11px] font-medium ${
              s.recovery.status === "PENDING" ? "text-amber-700" : s.recovery.status === "REJECTED" ? "text-rose-600" : "text-slate-500"
            }`}
          >
            Request Pemulihan:{" "}
            {s.recovery.status === "PENDING" ? "Menunggu Konfirmasi" : s.recovery.status === "REJECTED" ? "Ditolak" : "Disetujui"}
          </p>
        )}
      </>
    );
  }

  function renderTruck(s: Shipment): ReactNode {
    return (
      <>
        {s.claimStatus === "pending" ? (
          <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">
            Diklaim: {s.claimDriverNama}
          </span>
        ) : (
          <FleetCell s={s} field="plate" />
        )}
      </>
    );
  }

  // `labeled`: text next to the main icons, for touch screens where the title tooltip never shows.
  function renderActions(s: Shipment, labeled = false): ReactNode {
    return (
      <>
        <Link
          to={adminPath(`/resi/${s.awb}`)}
          title="Detail"
          className={actionClass("view", labeled)}
        >
          <Eye size={16} /> {labeled && "Detail"}
        </Link>
        <Link
          to={adminPath(`/tracking/${s.awb}`)}
          title="Tracking"
          className={actionClass("track", labeled)}
        >
          <MapPin size={16} /> {labeled && "Tracking"}
        </Link>
        {profile?.role !== "Viewer" && profile?.role !== "Client" && (
          <Link
            to={adminPath(`/update-tracking/${s.awb}`)}
            title="Update"
            className={actionClass("update", labeled)}
          >
            <FileEdit size={16} /> {labeled && "Update"}
          </Link>
        )}
        <Link
          to={adminPath(`/resi/${s.awb}`)}
          title="Cetak Resi"
          className={actionClass("print")}
        >
          <Printer size={16} />
        </Link>
        {canEditAlamatRow(s) && (
          <button
            type="button"
            onClick={() => setEditTargetAwb(s.awb)}
            title="Edit Data Pengiriman"
            className={actionClass("edit")}
          >
            <Pencil size={16} />
          </button>
        )}
        {canRequestRecovery(s) && (
          <button
            type="button"
            onClick={() => {
              setRecoveryError(null);
              setRecoveryTargetAwb(s.awb);
            }}
            title="Ajukan Pemulihan"
            className={actionClass("view", true)}
          >
            <RotateCcw size={14} /> Ajukan Pemulihan
          </button>
        )}
        <ForwardMitraAction shipment={s} onDone={reloadList} />
        <HoldOrderActions shipment={s} onDone={reloadList} />
        <CancelOrderActions shipment={s} onDone={reloadList} />
      </>
    );
  }

  return (
    <AdminLayout>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Data Pengiriman</h1>
          <p className="mt-1 text-sm text-slate-500">
            Daftar seluruh resi (AWB) yang tercatat dalam sistem.
          </p>
        </div>
        <div className="flex items-center gap-2 max-sm:w-full">
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            title="Muat ulang data"
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold disabled:opacity-60 max-sm:min-h-10 border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> Refresh
          </button>
          {canCreateShipment && (
            <Link
              to={adminPath("/pengiriman/baru")}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold max-sm:min-h-10 max-sm:flex-1 max-sm:justify-center border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            >
              Buat Pengiriman
            </Link>
          )}
        </div>
      </div>

      {profile?.role === "Client" && shipments.some((x) => x.cancel?.canDecide && x.cancellation?.status === "PENDING") && (
        <div className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">
            {shipments.filter((x) => x.cancel?.canDecide && x.cancellation?.status === "PENDING").length} request pembatalan menunggu keputusan Anda
          </p>
          <p className="mt-0.5 text-xs">
            GMS mengajukan pembatalan untuk order berikut. Buka aksi “Keputusan Pembatalan” pada baris order untuk menerima atau menolak (keterangan wajib).
          </p>
        </div>
      )}

      {canManageClaims && pendingClaims.length > 0 && (
        <div className="mt-5 rounded-xl border border-violet-200 bg-violet-50 p-4">
          <p className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-violet-800">
            <PackageSearch size={15} /> Klaim Pengiriman Menunggu Konfirmasi ({pendingClaims.length})
          </p>
          {claimError && <p className="mb-3 text-xs font-medium text-red-600">{claimError}</p>}
          <div className="flex flex-col gap-2">
            {pendingClaims.map((c) => (
              <div
                key={c.awb}
                className="flex flex-col gap-2 rounded-lg border border-violet-100 bg-white px-3.5 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-mono text-sm font-bold text-slate-900">
                    {c.awb}{" "}
                    <span className="font-sans text-xs font-normal text-slate-500">
                      {c.kotaAsal} <ArrowRight size={12} className="inline -mt-0.5 text-slate-400" aria-hidden /> {c.kotaTujuan}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500">
                    Diajukan oleh <span className="font-medium text-slate-700">{c.driver.nama}</span> (
                    {c.driver.telepon}) ·{" "}
                    {formatTanggalJam(isoToWib(c.claimRequestedAt).tanggal, isoToWib(c.claimRequestedAt).jam)}
                  </p>
                  <p className="text-xs text-slate-500">
                    Unit: <span className="font-semibold text-slate-700">{c.truck?.nomorUnit ?? "-"}</span> · Jenis:{" "}
                    <span className="font-semibold text-slate-700">{c.truck?.jenis ?? "-"}</span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={claimActionAwb === c.awb}
                    onClick={() => {
                      setClaimError(null);
                      setClaimDialog({ mode: "reject", claim: c });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                  >
                    <XCircle size={13} /> Tolak
                  </button>
                  <button
                    type="button"
                    disabled={claimActionAwb === c.awb}
                    onClick={() => {
                      setClaimError(null);
                      setClaimDialog({ mode: "confirm", claim: c });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
                  >
                    {claimActionAwb === c.awb ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                    Konfirmasi
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {macetOnly && (
        <div className="mt-5 flex items-center gap-2 rounded-lg bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-800">
          Menampilkan hanya AWB macet (tidak ada update terbaru)
          <button
            onClick={clearMacetFilter}
            className="ml-auto inline-flex items-center gap-1 rounded-md p-1 text-amber-700 hover:bg-amber-100"
            title="Hapus filter"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className={`${macetOnly ? "mt-3" : "mt-5"} flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4`}>
        <div className="relative w-full min-w-[220px] flex-1 basis-full sm:basis-64">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari AWB, nama, kota, nomor truck..."
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-base sm:text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => handleStatusFilterChange(e.target.value as ShipmentStatus | typeof ON_PROCESS | "Semua")}
          aria-label="Filter status"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 sm:flex-none sm:text-sm"
        >
          <option value="Semua">Semua Status</option>
          <option value={ON_PROCESS}>On Proses</option>
          {SHIPMENT_STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen}
          aria-controls="filter-lanjutan"
          className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold sm:hidden ${
            extraFilterCount ? "border-blue-300 bg-blue-50 text-blue-900" : "border-slate-300 bg-white text-slate-700"
          }`}
        >
          <SlidersHorizontal size={15} /> Filter{extraFilterCount > 0 && ` (${extraFilterCount})`}
        </button>
        <div id="filter-lanjutan" className={`${filtersOpen ? "flex" : "hidden"} w-full flex-col gap-2.5 max-sm:order-1 sm:contents`}>
          <select
            value={doBalikFilter}
            onChange={(e) =>
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                if (e.target.value) next.set("dobalik", e.target.value);
                else next.delete("dobalik");
                return next;
              })
            }
            aria-label="Filter DO Balik"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 sm:w-auto"
          >
            <option value="">Semua (DO Balik)</option>
            <option value="1">Hanya DO Balik</option>
            <option value="pending">DO Balik Belum Kembali</option>
          </select>
          {showClientPicker && (
            <MultiSelectFilter
              options={clientOptions}
              value={clientFilter}
              onChange={setClientFilter}
              allLabel="Semua Client ID"
              noun="Client ID"
              ariaLabel="Filter Client ID"
              className="w-full sm:w-auto sm:min-w-[11rem] sm:max-w-[16rem]"
            />
          )}
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            <input
              type="date"
              aria-label="Dari tanggal"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 max-sm:px-2 sm:flex-none"
            />
            <span className="text-xs text-slate-400">s/d</span>
            <input
              type="date"
              aria-label="Sampai tanggal"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 max-sm:px-2 sm:flex-none"
            />
          </div>
        </div>
        {(query || statusFilter !== "Semua" || dateFrom || dateTo || macetOnly || clientFilter.length > 0 || doBalikFilter) && (
          <button
            onClick={() => {
              setQuery("");
              setDateFrom("");
              setDateTo("");
              setClientFilter([]);
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.delete("status");
                next.delete("macet");
                next.delete("dobalik");
                return next;
              });
            }}
            className="shrink-0 whitespace-nowrap text-sm font-medium text-slate-500 hover:text-slate-800"
          >
            Reset
          </button>
        )}
        <div className="flex w-full gap-2 max-sm:order-1 max-sm:[&>button]:flex-1 max-sm:[&>div]:flex-[2] sm:contents">
          <button
            type="button"
            onClick={handleExport}
            aria-label="Export CSV"
            disabled={listMeta.total === 0 || exporting}
            className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold disabled:opacity-50 max-sm:px-2 sm:min-h-0 border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100"
          >
            {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            <span>
              <span className="max-sm:hidden">Export </span>CSV
            </span>
          </button>
          <ExportResiButtons total={listMeta.total} loadShipments={() => fetchAllShipments(filterParams)} filePrefix={exportPrefix} />
        </div>
        <div className="flex shrink-0 items-center gap-2 max-sm:order-1 max-sm:w-full max-sm:justify-between sm:ml-auto sm:flex-wrap sm:justify-end">
          <span className="whitespace-nowrap text-xs text-slate-500 sm:text-slate-400">{listMeta.total.toLocaleString("id-ID")} pengiriman</span>
          {canChooseLayout && (
            <div role="group" aria-label="Tampilan daftar" className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {([["baris", "Baris", Rows3], ["kotak", "Kotak", LayoutGrid]] as const).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setLayout(value)}
                  aria-pressed={layout === value}
                  title={`Tampilan ${label.toLowerCase()}`}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold ${
                    layout === value ? "bg-blue-100 text-blue-900" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Icon size={13} /> {label}
                </button>
              ))}
            </div>
          )}
          <div className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("ringkas")}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold max-sm:min-h-9 ${
                viewMode === "ringkas" ? "bg-blue-100 text-blue-900" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <LayoutList size={13} /> Ringkas
            </button>
            <button
              type="button"
              onClick={() => setViewMode("detail")}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold max-sm:min-h-9 ${
                viewMode === "detail" ? "bg-blue-100 text-blue-900" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <ListTree size={13} /> Detail
            </button>
          </div>
        </div>
      </div>

      {layout === "baris" ? (
        <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {/* Bounded height (not just overflow-x-auto) so the horizontal
              scrollbar sits right under the visible rows instead of at the
              very bottom of a wide table the user would have to scroll the
              whole page down to reach. */}
          <div className="max-h-[65vh] overflow-auto">
            <table className={`w-full text-left text-sm ${viewMode === "detail" ? "min-w-[2220px]" : "min-w-[920px]"}`}>
              <thead className="sticky top-0 z-10 border-b border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">AWB</th>
                  <th className="px-4 py-3 font-medium">Tanggal Order</th>
                  {viewMode === "detail" && (
                    <>
                      <th className="px-4 py-3 font-medium">Pengirim</th>
                      <th className="px-4 py-3 font-medium">Penerima</th>
                    </>
                  )}
                  <th className="px-4 py-3 font-medium">Rute</th>
                  {viewMode === "detail" && (
                    <>
                      <th className="px-4 py-3 font-medium">Client ID</th>
                      <th className="px-4 py-3 font-medium">Service</th>
                      <th className="px-4 py-3 font-medium">Berat Final (Kg)</th>
                      <th className="px-4 py-3 font-medium">Koli</th>
                      <th className="px-4 py-3 font-medium">Estimasi Tiba</th>
                      <th className="px-4 py-3 font-medium">Diterima Oleh</th>
                      <th className="px-4 py-3 font-medium">Diterima</th>
                      <th className="px-4 py-3 font-medium">Keterangan</th>
                    </>
                  )}
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Truck</th>
                  <th className="px-4 py-3 font-medium">Driver</th>
                  <th className="px-4 py-3 font-medium">Last Update</th>
                  <th className="sticky right-0 z-20 bg-slate-50 px-4 py-3 font-medium shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.05)]">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => (
                  <tr key={s.awb} className="group hover:bg-slate-50">
                    <td className="whitespace-nowrap bg-white px-4 py-3 font-mono font-medium text-slate-900 group-hover:bg-slate-50">
                      {s.awb}
                      <DoBalikBadge shipment={s} className="ml-2 align-middle" />
                      {s.reference && <span className="block font-sans text-[11px] font-normal text-slate-400" title="Referensi">Ref: {s.reference}</span>}
                      {s.internalNotes?.trim() && (
                        <span data-internal-note className="no-print mt-0.5 block max-w-[220px] truncate print:hidden font-sans text-[11px] font-normal text-amber-700 sm:max-w-[260px]" title={`Keterangan Internal: ${s.internalNotes}`}>
                          [Internal] {s.internalNotes}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      {formatTanggalPendek(s.tanggalDibuat)}
                      <div className="text-xs text-slate-400">
                        Di-Pickup: {pickupOf(s) ? formatTanggalPendek(pickupOf(s)!) : "-"}
                      </div>
                    </td>
                    {viewMode === "detail" && (
                      <>
                        <td className="px-4 py-3 text-slate-600">{s.pengirim.nama}</td>
                        <td className="px-4 py-3 text-slate-600">{s.penerima.nama}</td>
                      </>
                    )}
                    <td className="min-w-[220px] px-4 py-3 text-slate-600">
                      <span className="inline-flex items-start gap-1.5">
                        <span className="shrink-0">{s.kotaAsal}</span>
                        <ArrowRight size={14} className="mt-0.5 shrink-0 text-slate-400" aria-hidden />
                        <span>{s.kotaTujuan}</span>
                      </span>
                    </td>
                    {viewMode === "detail" && (
                      <>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{s.customerId ?? "-"}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{s.layanan}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{s.beratKg}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{s.jumlahKoli}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                          {s.estimasiTiba ? formatTanggalPendek(s.estimasiTiba) : "Menunggu Pickup"}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{s.pod?.namaPenerima ?? "-"}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                          {s.pod ? `${formatTanggalPendek(s.pod.tanggal)}, ${s.pod.jam}` : "-"}
                        </td>
                        <td className="max-w-[260px] whitespace-normal break-words px-4 py-3 text-slate-600">
                          {stripKeteranganMeta(s.deskripsiBarang)}
                        </td>
                      </>
                    )}
                    <td className="whitespace-nowrap px-4 py-3">
                      {renderStatus(s)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {renderTruck(s)}
                    </td>
                    <td className="px-4 py-3 text-slate-600"><FleetCell s={s} field="driver" /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                      {lastUpdate(s.awb)}
                    </td>
                    <td className="sticky right-0 z-[5] whitespace-nowrap bg-white px-4 py-2.5 shadow-[-4px_0_6px_-2px_rgba(0,0,0,0.05)] group-hover:bg-slate-50">
                      <div className="flex flex-nowrap items-center gap-1.5">
                        {renderActions(s)}
                      </div>
                    </td>
                  </tr>
                ))}
                {isLoading && (
                  <tr>
                    <td colSpan={viewMode === "detail" ? 18 : 8} className="px-4 py-10 text-center">
                      <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-blue-900" />
                    </td>
                  </tr>
                )}
                {!isLoading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={viewMode === "detail" ? 18 : 8} className="px-4 py-10 text-center text-sm text-slate-400">
                      Tidak ada data pengiriman yang cocok dengan filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((s) => (
              <ShipmentCard
                key={s.awb}
                shipment={s}
                detail={viewMode === "detail"}
                pickup={pickupOf(s)}
                lastUpdate={lastUpdate(s.awb)}
                status={renderStatus(s)}
                truck={renderTruck(s)}
                driver={<FleetCell s={s} field="driver" />}
                actions={renderActions(s, true)}
              />
            ))}
          </ul>
          {isLoading && (
            <div className="py-10" role="status" aria-label="Memuat data">
              <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-blue-900" />
            </div>
          )}
          {!isLoading && filtered.length === 0 && (
            <p className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500">
              Tidak ada data pengiriman yang cocok dengan filter.
            </p>
          )}
        </div>
      )}

      {/* Phones: keep the last controls clear of the floating chat button. */}
      <div className="max-sm:pb-20">
        <Pagination meta={listMeta} page={page} pageSize={pageSize} loading={isLoading} onPage={setPage} onPageSize={setPageSize} unit="pengiriman" />
      </div>

      {claimDialog && (
        <ClaimDecisionModal
          mode={claimDialog.mode}
          claim={{ awb: claimDialog.claim.awb, driverNama: claimDialog.claim.driver.nama, nomorUnit: claimDialog.claim.truck?.nomorUnit ?? null, jenisUnit: claimDialog.claim.truck?.jenis ?? null }}
          pending={claimActionAwb === claimDialog.claim.awb}
          error={claimError}
          onCancel={() => {
            setClaimDialog(null);
            setClaimError(null);
          }}
          onSubmit={submitClaimDialog}
        />
      )}

      {recoveryTargetAwb && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <RotateCcw size={18} className="text-blue-800" /> Ajukan Pemulihan Order?
            </h2>
            <p className="mt-3 text-sm text-slate-600">
              Order AWB <span className="font-mono font-semibold">{recoveryTargetAwb}</span> saat ini berstatus Dibatalkan. Apakah Anda
              yakin ingin mengajukan request untuk memulihkan order ini? Order baru dipulihkan setelah disetujui oleh GMS.
            </p>
            {recoveryError && (
              <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-red-600">
                <AlertTriangle size={14} /> {recoveryError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRecoveryTargetAwb(null)}
                className="rounded-lg px-4 py-2.5 text-sm font-medium border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={recoveryPending}
                onClick={handleRequestRecovery}
                className="inline-flex items-center gap-1.5 rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-60 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
              >
                {recoveryPending ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                Ajukan Request
              </button>
            </div>
          </div>
        </div>
      )}

      {editTargetAwb && shipments.find((x) => x.awb === editTargetAwb) && (
        <EditShipmentModal shipment={shipments.find((x) => x.awb === editTargetAwb)!} onClose={() => setEditTargetAwb(null)} />
      )}
    </AdminLayout>
  );
}

/** All plates / drivers of an AWB, one per line (no horizontal overflow); a single armada looks like before. */
function FleetCell({ s, field }: { s: Shipment; field: "plate" | "driver" }) {
  const list = shipmentFleets(s);
  if (list.length === 0) return <>{field === "plate" ? s.truck.nomorUnit : (s.truck.driver ?? "-")}</>;
  return (
    <div className="flex min-w-[7rem] max-w-[14rem] flex-col gap-0.5">
      {list.map((f, i) => (
        <span key={i} className="break-words">{(field === "plate" ? f.plate : f.driver) || "-"}</span>
      ))}
    </div>
  );
}
