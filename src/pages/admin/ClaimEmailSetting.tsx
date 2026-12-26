import { Mail, Pencil } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../utils/apiClient";

/** Email GMS penerima notifikasi claim. Dilihat Superadmin + Admin, hanya Superadmin yang bisa mengubah (ditegakkan di API). */
export function ClaimEmailSetting({ canEdit }: { canEdit: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  const [fallback, setFallback] = useState("");
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ claimNotificationEmail: string; contactEmail: string }>("/api/settings")
      .then((s) => {
        setValue(s.claimNotificationEmail ?? "");
        setFallback(s.contactEmail);
      })
      .catch(() => setValue(""));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.patch("/api/settings", { claimNotificationEmail: draft });
      const s = await api.get<{ claimNotificationEmail: string }>("/api/settings");
      setValue(s.claimNotificationEmail);
      setEditing(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal menyimpan.");
    } finally {
      setSaving(false);
    }
  }

  if (value === null) return null;
  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm">
      {editing ? (
        <form onSubmit={save} className="space-y-2">
          <label className="block text-xs font-medium text-slate-600" htmlFor="claim-email">
            Email GMS penerima notifikasi claim dan request pickup (pisahkan dengan koma, kosongkan untuk memakai email CS)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="claim-email"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="claim@gms-logistics.id, ops@gms-logistics.id"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="rounded-lg bg-blue-800 px-4 py-2 font-medium text-white hover:bg-blue-900 disabled:opacity-50">
                {saving ? "Menyimpan..." : "Simpan"}
              </button>
              <button type="button" onClick={() => setEditing(false)} className="rounded-lg px-3 py-2 text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50">
                Batal
              </button>
            </div>
          </div>
          {error && <p className="text-rose-700">{error}</p>}
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-slate-600">
            <Mail size={16} className="shrink-0 text-slate-400" />
            <span>
              Notifikasi claim dan request pickup dikirim ke <b className="text-slate-800">{value || fallback}</b>
              {!value && <span className="text-slate-400"> (email CS)</span>}
            </span>
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setDraft(value);
                setEditing(true);
              }}
              className="inline-flex items-center gap-1 text-blue-800 hover:underline"
            >
              <Pencil size={14} /> Ubah
            </button>
          )}
        </div>
      )}
    </div>
  );
}
