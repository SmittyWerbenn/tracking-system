// Filter "Client ID" di Data Pengiriman: satu parameter `customer` berisi satu atau beberapa Client ID
// dipisah koma (Client ID tidak boleh mengandung koma, lihat validasi di routes/users.ts).
// Nilai khusus "__none__" = pengiriman tanpa Client ID. Filter ini hanya mempersempit hasil:
// scope Client/Viewer tetap dipaksa terpisah di server, jadi tidak bisa dipakai menembus batas client.

export const NO_CUSTOMER = "__none__";
/** Batas jumlah Client ID per filter, supaya jumlah parameter SQL tetap jauh di bawah batas D1. */
export const MAX_CUSTOMER_FILTER = 50;

export interface CustomerFilter {
  ids: string[];
  includeNone: boolean;
}

export function parseCustomerFilter(raw: string | null | undefined): CustomerFilter {
  const ids: string[] = [];
  let includeNone = false;
  for (const part of (raw ?? "").split(",")) {
    const v = part.trim();
    if (!v) continue;
    if (v === NO_CUSTOMER) includeNone = true;
    else if (!ids.includes(v) && ids.length < MAX_CUSTOMER_FILTER) ids.push(v);
  }
  return { ids, includeNone };
}

/** SQL fragment + params for the filter, or null when nothing is selected (= semua Client ID). */
export function customerFilterSql(filter: CustomerFilter, column: string): { sql: string; params: string[] } | null {
  const parts: string[] = [];
  if (filter.ids.length === 1) parts.push(`${column} = ?`);
  else if (filter.ids.length > 1) parts.push(`${column} IN (${filter.ids.map(() => "?").join(", ")})`);
  if (filter.includeNone) parts.push(`${column} IS NULL`);
  if (!parts.length) return null;
  return { sql: parts.length === 1 ? parts[0] : `(${parts.join(" OR ")})`, params: [...filter.ids] };
}
