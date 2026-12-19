import { CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { checkPhotoSize, compressImage } from "../utils/compressImage";
import type { PodPhotoDraft } from "../store/ShipmentContext";
import { PhotoPickerBox } from "./PhotoPickerBox";

type Slot = { id?: string; dataUrl?: string; url: string } | null;
type Saved = ({ id: string; url: string } | null)[] | undefined;

const EMPTY: Slot[] = [null, null, null];
const toSlots = (s: Saved): Slot[] => [0, 1, 2].map((i) => (s?.[i] ? { id: s[i]!.id, url: s[i]!.url } : null));
const sameAsSaved = (cur: Slot[], saved: Slot[]) => cur.every((c, i) => (c?.id ?? null) === (saved[i]?.id ?? null) && !c?.dataUrl);

/** Foto Bukti Serah Terima: Foto 1..3 for "Foto Barang Diterima" and "Foto Surat Jalan". Nothing is stored until "Simpan Perubahan". */
export function PodPhotoEditor({
  barang,
  suratJalan,
  canEdit,
  hideCamera,
  onSave,
}: {
  barang: Saved;
  suratJalan: Saved;
  canEdit: boolean;
  hideCamera?: boolean;
  onSave: (photos: { barang: PodPhotoDraft[]; suratJalan: PodPhotoDraft[] }) => Promise<void>;
}) {
  const [b, setB] = useState<Slot[]>(EMPTY);
  const [sj, setSj] = useState<Slot[]>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Follow the saved photos (initial load, and after a save refreshes the shipment).
  useEffect(() => setB(toSlots(barang)), [barang]);
  useEffect(() => setSj(toSlots(suratJalan)), [suratJalan]);

  const dirty = !sameAsSaved(b, toSlots(barang)) || !sameAsSaved(sj, toSlots(suratJalan));

  function pick(group: "b" | "sj", index: number, e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const sizeError = checkPhotoSize(file);
    if (sizeError) return setError(sizeError);
    setError(null);
    setSaved(false);
    compressImage(file)
      .then((dataUrl) => {
        const set = group === "b" ? setB : setSj;
        set((cur) => cur.map((s, i) => (i === index ? { dataUrl, url: dataUrl } : s)));
      })
      .catch(() => setError("Gagal memproses foto. Coba foto lain."));
  }

  function clear(group: "b" | "sj", index: number) {
    setSaved(false);
    (group === "b" ? setB : setSj)((cur) => cur.map((s, i) => (i === index ? null : s)));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const strip = (list: Slot[]): PodPhotoDraft[] => list.map((s) => (s ? (s.id ? { id: s.id } : { dataUrl: s.dataUrl }) : null));
      await onSave({ barang: strip(b), suratJalan: strip(sj) });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Gagal menyimpan foto. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  const renderGroup = (title: string, group: "b" | "sj", slots: Slot[]) => (
    <div>
      <p className="mb-2 text-xs font-semibold text-slate-600">{title}</p>
      <div className="grid grid-cols-3 gap-3">
        {slots.map((s, i) => (
          <div key={i}>
            <p className="mb-1 text-[11px] font-medium text-slate-500">Foto {i + 1}</p>
            {s ? (
              <div className="relative aspect-square w-full overflow-hidden rounded-lg border border-slate-200">
                <img src={s.url} alt={`${title} ${i + 1}`} className="h-full w-full object-cover" />
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => clear(group, i)}
                    aria-label={`Hapus Foto ${i + 1}`}
                    className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-slate-600 shadow hover:text-red-600"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            ) : (
              <div className="flex aspect-square w-full items-center justify-center rounded-lg border border-dashed border-slate-300 text-center text-[10px] text-slate-400">
                Belum ada foto
              </div>
            )}
            {canEdit && (
              <div className="mt-2">
                <PhotoPickerBox size="full" hideCamera={hideCamera} onChange={(e) => pick(group, i, e)} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {renderGroup("Foto Barang Diterima", "b", b)}
        {renderGroup("Foto Surat Jalan", "sj", sj)}
      </div>
      {error && <p className="mt-4 text-xs font-medium text-red-600">{error}</p>}
      {saved && (
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-700">
          <CheckCircle2 size={16} /> Foto berhasil disimpan.
        </div>
      )}
      {canEdit && (
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={save}
            disabled={!dirty || saving}
            className="rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100"
          >
            {saving ? "Menyimpan..." : "Simpan Perubahan"}
          </button>
        </div>
      )}
    </div>
  );
}
