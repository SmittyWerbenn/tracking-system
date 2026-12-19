// AWB format (since Dec 2026): exactly 15 characters = Client ID + random
// characters, e.g. TATA7KX3M9QPR2HW. The random part uses only uppercase
// letters and digits that cannot be misread: O/0, I/1 and L are left out.
// Uniqueness is guaranteed by shipments.awb being the PRIMARY KEY - the caller
// retries with a fresh random value on a collision (see isDuplicateAwbError).
//
// AWBs issued earlier ("TATA0001", "G260927001") are never touched or
// renumbered; they keep working everywhere because nothing parses the AWB.

export const AWB_LENGTH = 15;
/** At least this many random characters, so a guess is never practical:
 * 31^6 ~ 887 million combinations per Client even for the longest Client ID. */
export const AWB_MIN_RANDOM = 6;
/** Longest Client ID that still leaves AWB_MIN_RANDOM random characters. */
export const AWB_MAX_CLIENT_ID = AWB_LENGTH - AWB_MIN_RANDOM;
export const AWB_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export class AwbClientIdError extends Error {}

function randomChars(count: number): string {
  // Rejection sampling: 248 = 31 * 8, so every character is equally likely.
  const out: string[] = [];
  while (out.length < count) {
    const bytes = crypto.getRandomValues(new Uint8Array(count * 2));
    for (const b of bytes) {
      if (b < 248 && out.length < count) out.push(AWB_ALPHABET[b % AWB_ALPHABET.length]);
    }
  }
  return out.join("");
}

/** A new 15-character AWB for this Client. Pure: the database check is the
 * PRIMARY KEY on insert, so this never needs a query. */
export function generateClientAwb(clientId: string): string {
  const prefix = clientId.trim().toUpperCase();
  if (!prefix) throw new AwbClientIdError("Client ID wajib diisi untuk membuat nomor AWB.");
  if (prefix.length > AWB_MAX_CLIENT_ID) {
    throw new AwbClientIdError(
      `Client ID "${prefix}" terlalu panjang untuk format AWB 15 karakter (maksimal ${AWB_MAX_CLIENT_ID} karakter).`,
    );
  }
  return prefix + randomChars(AWB_LENGTH - prefix.length);
}

/** True when `awb` has the current format for this Client. */
export function isClientAwbFormat(awb: string, clientId: string): boolean {
  const prefix = clientId.trim().toUpperCase();
  if (awb.length !== AWB_LENGTH || !awb.startsWith(prefix)) return false;
  const rest = awb.slice(prefix.length);
  return rest.length >= AWB_MIN_RANDOM && [...rest].every((c) => AWB_ALPHABET.includes(c));
}

/** True when the error is an AWB uniqueness violation. shipments.awb is the
 * PRIMARY KEY, so the database itself refuses a duplicate - this lets the
 * caller retry with the next number instead of failing the request. */
export function isDuplicateAwbError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(message) && /awb/i.test(message);
}
