import { CameraOff, Check } from "lucide-react";

interface Props {
  /** Short name of the photo: "Receive" or "POD". */
  label: string;
  /** undefined = the API did not say, nothing is shown. */
  uploaded?: boolean;
  /** Once delivered the photo is due, so a missing one turns amber; before that it is only grey. */
  delivered: boolean;
}

/** Tells whether a hand-over photo is uploaded yet. */
export function PhotoUploadBadge({ label, uploaded, delivered }: Props) {
  if (uploaded === undefined) return null;
  const tone = uploaded
    ? "bg-emerald-50 text-emerald-700 ring-emerald-300"
    : delivered
      ? "bg-amber-50 text-amber-800 ring-amber-400"
      : "bg-slate-50 text-slate-500 ring-slate-300";
  return (
    <span
      title={`${label} Photo ${uploaded ? "sudah" : "belum"} diupload`}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ${tone}`}
    >
      {uploaded ? <Check size={11} aria-hidden /> : <CameraOff size={11} aria-hidden />}
      {label}: {uploaded ? "sudah" : "belum"}
    </span>
  );
}
