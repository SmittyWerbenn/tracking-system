// Layanan that are never shown to Driver accounts: not in the open pool, not
// claimable, not in their own list / detail / dashboard, even when a truck is
// assigned. These services are run by Admin.
//   LTL / LCL   - the name itself or "<name> ..." (e.g. "LTL Domestik")
//   Air Express - exact name
// Names are compared case-insensitively, ignoring surrounding spaces.

const PREFIX_NAMES = ["LTL", "LCL"];
const EXACT_NAMES = ["AIR EXPRESS"];

export function isDriverHiddenLayanan(layanan: string | null | undefined): boolean {
  const name = (layanan ?? "").trim().toUpperCase();
  return EXACT_NAMES.includes(name) || PREFIX_NAMES.some((p) => name === p || name.startsWith(`${p} `));
}

/** SQL twin of isDriverHiddenLayanan: true when the row MAY be shown to a Driver. */
export function driverVisibleLayananSql(column = "layanan"): string {
  const v = `UPPER(TRIM(COALESCE(${column}, '')))`;
  const conds = [
    ...EXACT_NAMES.map((n) => `${v} = '${n}'`),
    ...PREFIX_NAMES.flatMap((p) => [`${v} = '${p}'`, `${v} LIKE '${p} %'`]),
  ];
  return `NOT (${conds.join(" OR ")})`;
}
