/** POD photo keys in Foto 1..3 order, same rule as the admin (podPhotoSlots in src/utils/resolveFiles.ts):
 * files with slot 1..3 sit at their position; with no slotted file, only the newest one. */
export function podPhotoKeys(files: { object_key: string; slot: number | null }[]): string[] {
  const slotted = files.filter((f) => f.slot != null && f.slot >= 1 && f.slot <= 3);
  if (slotted.length === 0) return files[0] ? [files[0].object_key] : [];
  const bySlot = new Map<number, string>();
  for (const f of slotted) bySlot.set(f.slot as number, f.object_key);
  return [1, 2, 3].flatMap((n) => (bySlot.has(n) ? [bySlot.get(n) as string] : []));
}
