import { api } from "./apiClient";

export interface FileRef {
  id: string;
  entity_type: string;
  entity_id: string;
  /** POD photos only: position 1..3 (null for other files / legacy rows). */
  slot?: number | null;
}

/** Resolves a list of file metadata refs (as returned alongside a shipment
 * detail payload) into short-lived signed view URLs, grouped by
 * "entityType:entityId" - callers take `[0]` for a single-photo field
 * (backend orders newest-first) or the full array for a photo gallery. */
export interface ResolvedFile {
  id: string;
  key: string;
  url: string;
  slot?: number | null;
}

/** Like resolveFileUrls but keeps each file's id (needed to delete a single photo). Unresolvable files are skipped. */
export async function resolveFileEntries(files: FileRef[], isPublic = false): Promise<ResolvedFile[]> {
  const resolved = await Promise.all(
    files.map(async (f) => {
      try {
        const path = isPublic ? `/api/public/files/${f.id}` : `/api/files/${f.id}`;
        const { url } = await api.get<{ url: string }>(path, { auth: !isPublic });
        return { id: f.id, key: `${f.entity_type}:${f.entity_id}`, url, slot: f.slot ?? null } as ResolvedFile;
      } catch {
        return null;
      }
    }),
  );
  return resolved.filter((r): r is ResolvedFile => r !== null);
}

export async function resolveFileUrls(files: FileRef[], isPublic = false): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (const r of await resolveFileEntries(files, isPublic)) {
    const arr = map.get(r.key) ?? [];
    arr.push(r.url);
    map.set(r.key, arr);
  }
  return map;
}

/** A saved Foto Bukti Serah Terima photo (id is needed to keep / remove it on save). */
export interface PodPhoto {
  id: string;
  url: string;
}

/** 3 positions (Foto 1..3) from the resolved files of one POD group (newest-first, as the API returns them).
 * Files with slot 1..3 sit at their position; when none has a slot (legacy / fresh hand-over upload), the newest is Foto 1. */
export function podPhotoSlots(entries: { id: string; url: string; slot?: number | null }[]): (PodPhoto | null)[] {
  const out: (PodPhoto | null)[] = [null, null, null];
  const slotted = entries.filter((e) => e.slot && e.slot >= 1 && e.slot <= 3);
  if (slotted.length === 0) {
    if (entries[0]) out[0] = { id: entries[0].id, url: entries[0].url };
    return out;
  }
  for (const e of slotted) out[(e.slot as number) - 1] = { id: e.id, url: e.url };
  return out;
}
