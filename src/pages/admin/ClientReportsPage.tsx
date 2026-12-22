import { useCallback, useEffect, useMemo, useState } from "react";
import { ClientMultiPicker } from "../../components/ClientMultiPicker";
import { AdminLayout } from "../../components/layout/AdminLayout";
import { ApiError, api } from "../../utils/apiClient";

/** Konfigurasi > Laporan Otomatis: email laporan per Client ID, isi data dan jadwal diatur per client. Superadmin / Admin. */

interface ReportOptions {
  statusFilter: "semua" | "proses";
  periode: "bulan" | "dari" | "semua";
  tanggalMulai: string | null;
  frekuensi: "harian" | "mingguan";
  /** 1 = Senin .. 7 = Minggu */
  hariKirim: number;
  jam1: number;
  jam2: number | null;
}

const DEFAULT_OPTIONS: ReportOptions = { statusFilter: "semua", periode: "bulan", tanggalMulai: null, frekuensi: "harian", hariKirim: 1, jam1: 11, jam2: 17 };
const HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const JAM = Array.from({ length: 24 }, (_, h) => h);
const jamLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
const pickOptions = (s: ReportOptions): ReportOptions => ({
  statusFilter: s.statusFilter,
  periode: s.periode,
  tanggalMulai: s.tanggalMulai,
  frekuensi: s.frekuensi,
  hariKirim: s.hariKirim,
  jam1: s.jam1,
  jam2: s.jam2,
});

interface ClientRow {
  clientId: string;
  nama: string;
  configured: boolean;
  aktif: boolean;
  /** Other Client IDs included in this client's report. */
  extraClientIds: string[];
  jumlahTo: number;
  jumlahCc: number;
  diubahOleh: string | null;
  diubahPada: string | null;
  lastRun: { status: string; at: string; slot: string; error: string | null } | null;
}

interface Settings extends ReportOptions {
  clientId: string;
  extraClientIds: string[];
  aktif: boolean;
  subject: string;
  body: string;
  to: string[];
  cc: string[];
  bcc: string[];
  diubahOleh: string | null;
  diubahPada: string | null;
}

interface Run {
  id: string;
  tanggal: string;
  slot: string;
  status: string;
  jumlahPengiriman: number | null;
  penerima: string | null;
  error: string | null;
  dikirimOleh: string | null;
  createdAt: string;
}

interface Preview {
  subject: string;
  html: string;
  total: number;
  csvFilename: string;
}

const PLACEHOLDERS = ["client_id", "nama_client", "tanggal", "periode", "jam_laporan", "jumlah_pengiriman"];
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

function splitEmails(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);
}

function fmtTime(iso: string | null): string {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }) + " WIB";
}

function slotLabel(slot: string): string {
  return slot === "test" ? "Kirim Uji" : `Jadwal ${slot}:00`;
}

/** Active reports that already send this client's data: its own, and any other report that includes it. */
function activeReportsWith(clients: ClientRow[], id: string): string[] {
  return clients.filter((c) => c.aktif && (c.clientId === id || c.extraClientIds.includes(id))).map((c) => c.clientId);
}

function Choice<T extends string>({ label, name, value, options, onChange }: { label: string; name: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className="text-sm">
      <legend className="text-slate-600">{label}</legend>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 text-slate-800">
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className="h-4 w-4 accent-blue-700" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const FIELD = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

function RunStatus({ status }: { status: string }) {
  const cls =
    status === "sent"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : status === "failed"
        ? "bg-red-50 text-red-700 ring-red-200"
        : "bg-slate-50 text-slate-600 ring-slate-200";
  const label = status === "sent" ? "Terkirim" : status === "failed" ? "Gagal" : "Mengirim";
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${cls}`}>{label}</span>;
}

export default function ClientReportsPage() {
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const res = await api.get<{ items: ClientRow[] }>("/api/admin/client-reports");
      setClients(res.items);
    } catch (e) {
      setListError(e instanceof ApiError ? e.message : "Gagal memuat daftar client.");
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter((c) => !q || c.clientId.toLowerCase().includes(q) || c.nama.toLowerCase().includes(q));
  }, [clients, query]);

  return (
    <AdminLayout>
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Laporan Otomatis per Client</h1>
        <p className="mt-1 text-sm text-slate-500">
          Email laporan pengiriman per client dengan lampiran CSV yang sama seperti unduhan Data Pengiriman. Isi data, jadwal, dan penerima diatur untuk
          tiap client. Hanya client berstatus Aktif yang dikirimi laporan.
        </p>
      </div>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 p-3">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari Client ID / nama"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          {listError && <p className="p-3 text-sm text-red-600">{listError}</p>}
          <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
            {shown.map((c) => {
              const includedBy = activeReportsWith(clients, c.clientId).filter((id) => id !== c.clientId);
              return (
                <li key={c.clientId}>
                  <button
                    type="button"
                    onClick={() => setSelected(c.clientId)}
                    className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-slate-50 ${selected === c.clientId ? "bg-slate-100" : ""}`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900">{c.clientId}</div>
                      <div className="truncate text-slate-600">{c.nama}</div>
                      {c.extraClientIds.length > 0 && <div className="mt-1 text-xs text-blue-800">Menyertakan {c.extraClientIds.join(", ")}</div>}
                      {includedBy.length > 0 && <div className="mt-1 text-xs text-blue-800">Ikut laporan {includedBy.join(", ")}</div>}
                      {c.lastRun && (
                        <div className="mt-1 text-xs text-slate-500">
                          Terakhir: {fmtTime(c.lastRun.at)} · {c.lastRun.status === "sent" ? "terkirim" : c.lastRun.status === "failed" ? "gagal" : c.lastRun.status}
                        </div>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                        c.aktif ? "bg-emerald-100 text-emerald-700" : c.configured ? "bg-slate-100 text-slate-600" : "bg-slate-50 text-slate-400"
                      }`}
                    >
                      {c.aktif ? "Aktif" : c.configured ? "Non-aktif" : "Belum diatur"}
                    </span>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && !listError && <li className="px-4 py-6 text-center text-sm text-slate-500">Tidak ada client.</li>}
          </ul>
        </section>

        <section>
          {selected ? (
            <ClientReportEditor key={selected} clientId={selected} clients={clients} onSaved={loadList} />
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              Pilih client di sebelah kiri untuk mengatur laporannya.
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}

function ClientReportEditor({ clientId, clients, onSaved }: { clientId: string; clients: ClientRow[]; onSaved: () => void }) {
  const [nama, setNama] = useState("");
  const [aktif, setAktif] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [toText, setToText] = useState("");
  const [ccText, setCcText] = useState("");
  const [bccText, setBccText] = useState("");
  const [options, setOptions] = useState<ReportOptions>(DEFAULT_OPTIONS);
  const [extraIds, setExtraIds] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [meta, setMeta] = useState<{ diubahOleh: string | null; diubahPada: string | null; configured: boolean }>({
    diubahOleh: null,
    diubahPada: null,
    configured: false,
  });
  const [saved, setSaved] = useState<string>("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"" | "load" | "save" | "preview" | "test">("load");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const snapshot = (s: { aktif: boolean; subject: string; body: string; to: string; cc: string; bcc: string; extra: string[]; options: ReportOptions }) => JSON.stringify(s);
  const current = snapshot({ aktif, subject, body, to: splitEmails(toText).join(","), cc: splitEmails(ccText).join(","), bcc: splitEmails(bccText).join(","), extra: extraIds, options });
  const setOption = (patch: Partial<ReportOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const dirty = busy !== "load" && current !== saved;

  const loadRuns = useCallback(async () => {
    const res = await api.get<{ items: Run[] }>(`/api/admin/client-reports/${encodeURIComponent(clientId)}/runs`);
    setRuns(res.items);
  }, [clientId]);

  const apply = useCallback((s: Settings) => {
    setAktif(s.aktif);
    setSubject(s.subject);
    setBody(s.body);
    setToText(s.to.join("\n"));
    setCcText(s.cc.join("\n"));
    setSaved(snapshot({ aktif: s.aktif, subject: s.subject, body: s.body, to: s.to.join(","), cc: s.cc.join(","), bcc: s.bcc.join(","), extra: s.extraClientIds, options: pickOptions(s) }));
    setBccText(s.bcc.join("\n"));
    setOptions(pickOptions(s));
    setExtraIds(s.extraClientIds);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.get<{ settings: Settings; nama: string; configured: boolean }>(`/api/admin/client-reports/${encodeURIComponent(clientId)}`);
        setNama(res.nama);
        apply(res.settings);
        setMeta({ diubahOleh: res.settings.diubahOleh, diubahPada: res.settings.diubahPada, configured: res.configured });
        await loadRuns();
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Gagal memuat pengaturan.");
      } finally {
        setBusy("");
      }
    })();
  }, [clientId, apply, loadRuns]);

  const toList = splitEmails(toText);
  const ccList = splitEmails(ccText);
  const bccList = splitEmails(bccText);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
  const dataError = options.periode === "dari" && (!options.tanggalMulai || options.tanggalMulai > today) ? "Isi tanggal mulai, paling lambat hari ini." : null;
  const invalid = [...toList, ...ccList, ...bccList].filter((e) => !EMAIL_RE.test(e));
  const unknownPh = [...`${subject}\n${body}`.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => !PLACEHOLDERS.includes(k));
  const clientErrors: string[] = [];
  if (invalid.length) clientErrors.push(`Format email tidak valid: ${invalid.join(", ")}`);
  if (unknownPh.length) clientErrors.push(`Placeholder tidak dikenal: ${[...new Set(unknownPh)].map((k) => `{${k}}`).join(", ")}`);
  if (aktif && toList.length === 0) clientErrors.push("Isi minimal satu email penerima (To) untuk mengaktifkan laporan.");
  if (dataError) clientErrors.push(dataError);
  if (options.jam2 !== null && options.jam2 <= options.jam1) clientErrors.push("Jam laporan kedua harus setelah laporan pertama.");
  if (!subject.trim()) clientErrors.push("Subject wajib diisi.");
  if (!body.trim()) clientErrors.push("Isi email wajib diisi.");

  const namaOf = (id: string) => clients.find((c) => c.clientId === id)?.nama ?? id;
  // Clients whose data would reach someone twice: another active report already sends it.
  const duplicates = [clientId, ...extraIds]
    .map((id) => ({ id, reports: activeReportsWith(clients, id).filter((r) => r !== clientId) }))
    .filter((d) => d.reports.length > 0);

  async function doPreview() {
    setError(null);
    setNotice(null);
    setBusy("preview");
    try {
      setPreview(await api.post<Preview>(`/api/admin/client-reports/${encodeURIComponent(clientId)}/preview`, {
          subject,
          body,
          extraClientIds: extraIds,
          statusFilter: options.statusFilter,
          periode: options.periode,
          tanggalMulai: options.tanggalMulai,
        }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Gagal membuat pratinjau.");
    } finally {
      setBusy("");
    }
  }

  // A combined report sends other clients' data to these recipients, so show exactly who gets what first.
  function requestSave() {
    if (extraIds.length > 0) setConfirming(true);
    else void save();
  }

  async function save() {
    setConfirming(false);
    setError(null);
    setNotice(null);
    setBusy("save");
    try {
      const res = await api.patch<{ settings: Settings }>(`/api/admin/client-reports/${encodeURIComponent(clientId)}`, {
        aktif,
        subject,
        body,
        to: toList,
        cc: ccList,
        bcc: bccList,
        ...options,
        extraClientIds: extraIds,
      });
      apply(res.settings);
      setMeta({ diubahOleh: res.settings.diubahOleh, diubahPada: res.settings.diubahPada, configured: true });
      setNotice("Pengaturan disimpan.");
      setPreview(null);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Gagal menyimpan.");
    } finally {
      setBusy("");
    }
  }

  async function sendTest() {
    setError(null);
    setNotice(null);
    setBusy("test");
    try {
      const res = await api.post<{ total?: number }>(`/api/admin/client-reports/${encodeURIComponent(clientId)}/test`);
      setNotice(`Email uji terkirim ke penerima tersimpan (${res.total ?? 0} pengiriman).`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Kirim uji gagal.");
    } finally {
      setBusy("");
      void loadRuns().catch(() => {});
      onSaved();
    }
  }

  function insertPlaceholder(ph: string) {
    setBody((b) => `${b}{${ph}}`);
  }

  if (busy === "load") return <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Memuat...</div>;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              <span className="font-mono">{clientId}</span> · {nama}
            </h2>
            <p className="text-xs text-slate-500">
              {meta.configured ? `Terakhir diubah ${fmtTime(meta.diubahPada)} oleh ${meta.diubahOleh ?? "-"}` : "Belum pernah disimpan (isian di bawah adalah template bawaan)."}
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <span className={aktif ? "text-emerald-700" : "text-slate-500"}>{aktif ? "Aktif" : "Non-aktif"}</span>
            <button
              type="button"
              role="switch"
              aria-checked={aktif}
              onClick={() => setAktif((v) => !v)}
              className={`relative h-6 w-11 rounded-full transition ${aktif ? "bg-emerald-500" : "bg-slate-300"}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${aktif ? "left-[22px]" : "left-0.5"}`} />
            </button>
          </label>
        </div>
        {!aktif && <p className="mt-2 text-xs text-slate-500">Non-aktif: laporan terjadwal tidak dikirim. Pengaturan tetap tersimpan.</p>}

        <div className="mt-4 text-sm">
          <span className="block text-slate-600">Client ID lain yang disertakan (opsional)</span>
          <p className="mb-1 text-xs text-slate-500">
            Pengiriman {clientId} selalu masuk. Client ID yang dipilih di sini digabung ke email dan CSV yang sama.
          </p>
          <ClientMultiPicker
            options={clients.filter((c) => c.clientId !== clientId).map((c) => ({ customerId: c.clientId, nama: c.nama }))}
            value={extraIds}
            onChange={setExtraIds}
          />
          {aktif && duplicates.length > 0 && (
            <ul className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {duplicates.map((d) => (
                <li key={d.id}>
                  Data {d.id} juga dikirim lewat laporan aktif {d.reports.join(", ")}, jadi bisa terkirim dua kali.
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-5 grid gap-5 border-t border-slate-100 pt-4 md:grid-cols-2">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Data</h3>
            <Choice
              label="Status pengiriman"
              name="statusFilter"
              value={options.statusFilter}
              onChange={(statusFilter) => setOption({ statusFilter })}
              options={[
                { value: "proses", label: "On proses saja" },
                { value: "semua", label: "Semua status" },
              ]}
            />
            <Choice
              label="Tanggal order"
              name="periode"
              value={options.periode}
              onChange={(periode) => setOption({ periode })}
              options={[
                { value: "bulan", label: "Bulan ini" },
                { value: "dari", label: "Dari tanggal sampai sekarang" },
                { value: "semua", label: "Semua tanggal" },
              ]}
            />
            {options.periode === "dari" && (
              <label className="block text-sm">
                <span className="block text-slate-600">Dari tanggal</span>
                <input type="date" max={today} value={options.tanggalMulai ?? ""} onChange={(e) => setOption({ tanggalMulai: e.target.value || null })} className={FIELD} />
              </label>
            )}
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Jadwal (WIB)</h3>
            <Choice
              label="Laporan email"
              name="frekuensi"
              value={options.frekuensi}
              onChange={(frekuensi) => setOption({ frekuensi })}
              options={[
                { value: "harian", label: "Harian" },
                { value: "mingguan", label: "Mingguan" },
              ]}
            />
            {options.frekuensi === "mingguan" && (
              <label className="block text-sm">
                <span className="block text-slate-600">Setiap hari</span>
                <select value={options.hariKirim} onChange={(e) => setOption({ hariKirim: Number(e.target.value) })} className={FIELD}>
                  {HARI.map((h, i) => (
                    <option key={h} value={i + 1}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">
                <span className="block text-slate-600">Laporan pertama</span>
                <select value={options.jam1} onChange={(e) => setOption({ jam1: Number(e.target.value) })} className={FIELD}>
                  {JAM.map((h) => (
                    <option key={h} value={h}>
                      {jamLabel(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="block text-slate-600">Laporan kedua</span>
                <select value={options.jam2 ?? ""} onChange={(e) => setOption({ jam2: e.target.value === "" ? null : Number(e.target.value) })} className={FIELD}>
                  <option value="">Tidak ada</option>
                  {JAM.map((h) => (
                    <option key={h} value={h}>
                      {jamLabel(h)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>

        <h3 className="mt-5 border-t border-slate-100 pt-4 text-sm font-semibold text-slate-900">Penerima email</h3>
        <p className="text-xs text-slate-500">Satu email per baris, atau pisahkan dengan koma. Alamat BCC tidak terlihat oleh penerima lain.</p>
        <div className="mt-3 grid gap-4 md:grid-cols-3">
          <label className="text-sm">
            <span className="block text-slate-600">Penerima (To)</span>
            <textarea
              rows={3}
              value={toText}
              onChange={(e) => setToText(e.target.value)}
              placeholder="satu email per baris"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </label>
          <label className="text-sm">
            <span className="block text-slate-600">CC (opsional)</span>
            <textarea
              rows={3}
              value={ccText}
              onChange={(e) => setCcText(e.target.value)}
              placeholder="satu email per baris"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </label>
          <label className="text-sm">
            <span className="block text-slate-600">BCC (opsional)</span>
            <textarea
              rows={3}
              value={bccText}
              onChange={(e) => setBccText(e.target.value)}
              placeholder="satu email per baris"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </label>
        </div>

        <label className="mt-4 block text-sm">
          <span className="block text-slate-600">Subject</span>
          <input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="mt-4 block text-sm">
          <span className="block text-slate-600">Isi email</span>
          <textarea rows={9} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span>Placeholder:</span>
          {PLACEHOLDERS.map((ph) => (
            <button key={ph} type="button" onClick={() => insertPlaceholder(ph)} className="rounded px-1.5 py-0.5 font-mono border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100">
              {`{${ph}}`}
            </button>
          ))}
        </div>

        {clientErrors.length > 0 && (
          <ul className="mt-3 list-inside list-disc text-sm text-red-600">
            {clientErrors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={doPreview}
            disabled={!!busy || !subject.trim() || !body.trim() || unknownPh.length > 0 || !!dataError}
            className="rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50 border border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100"
          >
            {busy === "preview" ? "Memuat..." : "Pratinjau"}
          </button>
          <button
            type="button"
            onClick={requestSave}
            disabled={!!busy || clientErrors.length > 0 || !dirty}
            className="rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
          >
            {busy === "save" ? "Menyimpan..." : "Simpan"}
          </button>
          <button
            type="button"
            onClick={sendTest}
            disabled={!!busy || dirty || !meta.configured}
            title={dirty ? "Simpan perubahan dulu" : !meta.configured ? "Simpan pengaturan dulu" : "Kirim laporan sekarang ke penerima tersimpan"}
            className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800 disabled:opacity-50"
          >
            {busy === "test" ? "Mengirim..." : "Kirim Uji Sekarang"}
          </button>
        </div>
        {dirty && meta.configured && <p className="mt-2 text-xs text-amber-700">Ada perubahan yang belum disimpan. Kirim Uji memakai pengaturan tersimpan.</p>}
      </div>

      {confirming && (
        <div className="fixed inset-0 z-50 !m-0 flex items-center justify-center bg-black/50 p-4" onClick={() => setConfirming(false)} role="presentation">
          <div
            className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="gabung-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && setConfirming(false)}
          >
            <h2 id="gabung-title" className="text-lg font-semibold text-slate-900">Simpan laporan gabungan?</h2>
            <p className="mt-3 text-sm text-slate-600">Data pengiriman client ini:</p>
            <ul className="mt-1 space-y-1 text-sm text-slate-900">
              {[clientId, ...extraIds].map((id) => (
                <li key={id}>
                  <span className="font-mono font-semibold">{id}</span> · {id === clientId ? nama : namaOf(id)}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-slate-600">akan dikirim ke:</p>
            <p className="mt-1 break-words text-sm text-slate-900">{[...toList, ...ccList, ...bccList].join(", ") || "Belum ada penerima"}</p>
            <div className="mt-6 grid grid-cols-2 gap-2.5">
              <button type="button" autoFocus onClick={() => setConfirming(false)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                Batal
              </button>
              <button type="button" onClick={save} className="rounded-lg border border-blue-300 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-800 hover:bg-blue-100">
                Ya, simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Pratinjau (data sampai saat ini)</h3>
              <p className="mt-1 text-sm">
                <span className="text-slate-500">Subject:</span> <span className="font-medium">{preview.subject}</span>
              </p>
              <p className="text-xs text-slate-500">
                Lampiran: {preview.csvFilename} · {preview.total} pengiriman
              </p>
            </div>
            <button type="button" onClick={() => setPreview(null)} className="text-xs text-slate-500 underline">
              Tutup
            </button>
          </div>
          <iframe title="Pratinjau email" sandbox="" srcDoc={preview.html} className="mt-3 h-[480px] w-full rounded-lg border border-slate-200 bg-slate-100" />
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <h3 className="border-b border-slate-100 px-5 py-3 text-sm font-semibold text-slate-900">Riwayat Pengiriman</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Waktu</th>
                <th className="px-4 py-2 font-medium">Jenis</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Jumlah</th>
                <th className="px-4 py-2 font-medium">Penerima / Alasan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2">{fmtTime(r.createdAt)}</td>
                  <td className="whitespace-nowrap px-4 py-2">
                    {slotLabel(r.slot)}
                    {r.slot === "test" && r.dikirimOleh ? <span className="block text-xs text-slate-500">oleh {r.dikirimOleh}</span> : null}
                  </td>
                  <td className="px-4 py-2">
                    <RunStatus status={r.status} />
                  </td>
                  <td className="px-4 py-2">{r.jumlahPengiriman ?? "-"}</td>
                  <td className="px-4 py-2 text-xs">
                    <div className="break-all text-slate-600">{r.penerima}</div>
                    {r.error && <div className="mt-0.5 text-red-600">{r.error}</div>}
                  </td>
                </tr>
              ))}
              {runs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    Belum ada pengiriman.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
