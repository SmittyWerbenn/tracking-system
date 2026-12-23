/** Prefixes a UTF-8 BOM only when the text needs it. Excel needs the BOM to read non-ASCII characters, but the Google
 * Sheets app on Android shows it as "ï»¿" in the first header cell. A plain ASCII file reads the same either way. */
export function withBom(csv: string): string {
  // eslint-disable-next-line no-control-regex
  return /[^\u0000-\u007f]/.test(csv) ? `\uFEFF${csv}` : csv;
}
