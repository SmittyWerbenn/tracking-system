import { api } from "./apiClient";
import { publicResiUrl } from "./urls";

/** Permanent public resi link for an AWB (created once server-side if missing). */
export async function fetchResiLink(awb: string): Promise<string> {
  const res = await api.post<{ resiToken: string }>(`/api/shipments/${encodeURIComponent(awb)}/resi-link`);
  return publicResiUrl(res.resiToken);
}

/** Same, but never throws: the resi email still goes out (without the PDF link) if the lookup fails. */
export async function fetchResiLinkSafe(awb: string): Promise<string | undefined> {
  try {
    return await fetchResiLink(awb);
  } catch {
    return undefined;
  }
}
