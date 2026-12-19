import { RefreshCw } from "lucide-react";

/** Shared style for the manual "Refresh" action used across every admin and
 * driver-portal list/detail page - soft slate, spinning icon while the
 * refetch is in flight. Each page owns its own refreshing state and
 * refetch logic; this only standardizes the button itself. */
export function RefreshButton({
  onClick,
  refreshing,
  className = "",
  soft = false,
}: {
  onClick: () => void;
  refreshing: boolean;
  className?: string;
  /** Soft tinted look (used in the AWB detail toolbar where every action has its own colour). */
  soft?: boolean;
}) {
  // Soft slate everywhere (all buttons use soft tints); `soft` is kept for existing callers.
  void soft;
  const look = "border border-slate-300 bg-slate-100 font-medium text-slate-700 hover:bg-slate-200";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={refreshing}
      title="Muat ulang data"
      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm ${look} disabled:opacity-60 ${className}`}
    >
      <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> Refresh
    </button>
  );
}
