/**
 * Canonical public-facing URLs for the GMS Logistics apps.
 *
 * The three portals are served from three origins now:
 *   - public site / tracking / cek ongkir  -> https://gms-logistics.id
 *   - admin dashboard                      -> https://admin.gms-logistics.id
 *   - driver portal                        -> https://driver.gms-logistics.id
 *
 * The API and email Workers keep their own (workers.dev) URLs, configured in
 * apiClient.ts / sendEmail.ts - those are intentionally NOT here and must not
 * be pointed at these app domains.
 */

export const PUBLIC_BASE_URL = "https://gms-logistics.id";
export const ADMIN_BASE_URL = "https://admin.gms-logistics.id";
export const DRIVER_BASE_URL = "https://driver.gms-logistics.id";

/** Public tracking page for a shipment (used in QR codes, resi, and emails). */
export function trackingUrl(awb: string): string {
  return `${PUBLIC_BASE_URL}/tracking/${awb}`;
}

/** Admin detail page for a shipment (used in admin-notification emails). */
export function adminResiUrl(awb: string): string {
  return `${ADMIN_BASE_URL}/resi/${awb}`;
}

/** Which portal the current hostname serves. Null for localhost and any
 * legacy/preview host (temp-gms.frel.cloud, *.github.io) - those keep the
 * pre-migration behaviour so local dev and the transition window still work. */
export type Portal = "public" | "admin" | "driver" | null;

export function detectPortal(): Portal {
  if (typeof window === "undefined") return null;
  const host = window.location.hostname;
  if (host === "admin.gms-logistics.id") return "admin";
  if (host === "driver.gms-logistics.id") return "driver";
  if (host === "gms-logistics.id" || host === "www.gms-logistics.id") return "public";
  return null;
}

/**
 * In-app route paths for a portal. On the portal's own subdomain the routes
 * live at the root (e.g. https://admin.gms-logistics.id/pengiriman), while on
 * localhost and legacy hosts they stay namespaced (/admin/pengiriman) so they
 * don't collide with the public routes in the single shared bundle.
 */
export function adminPath(path: string): string {
  return detectPortal() === "admin" ? path : `/admin${path}`;
}

export function driverPath(path: string): string {
  return detectPortal() === "driver" ? path : `/driver${path}`;
}

/** Permanent public resi (PDF) link for one AWB - no login needed. The token is random and stored per AWB
 * (shipments.resi_token); it is NOT the AWB, so the link can't be guessed from a tracking number. */
export function publicResiUrl(resiToken: string): string {
  return `${PUBLIC_BASE_URL}/resi/${resiToken}`;
}

/** Which POD photo a public link opens: "receive" = Receive Photo (foto barang saat diterima),
 * "pod" = POD Photo (foto surat jalan bertanda tangan). */
export type PodPhotoKind = "receive" | "pod";

/** Public POD link for one AWB (no login, rate-limited per IP). Without `kind` it shows both Receive Photo and
 * POD Photo; with `kind` only that one. Swap the AWB in the link to open another shipment. */
export function publicPodUrl(awb: string, kind?: PodPhotoKind): string {
  return `${PUBLIC_BASE_URL}/photo-sign/view/awb/${encodeURIComponent(awb)}${kind ? `/${kind}` : ""}`;
}
