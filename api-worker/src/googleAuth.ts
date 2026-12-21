// Verifies a Google ID token (Sign in with Google on the gms-mobile app) with Web Crypto:
// RS256 signature against Google's published keys, issuer, audience (our OAuth client IDs),
// expiry, and a verified email. No Google SDK needed.
import type { Env } from "./types";
import { Errors, HttpError } from "./http";

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const CLOCK_SKEW_S = 60;

interface Jwk extends JsonWebKey {
  kid: string;
}

let cachedKeys: { keys: Jwk[]; expiresAt: number } | null = null;

/** Test hook: forget cached Google keys. */
export function resetGoogleKeyCache() {
  cachedKeys = null;
}

async function googleKeys(): Promise<Jwk[]> {
  if (cachedKeys && cachedKeys.expiresAt > Date.now()) return cachedKeys.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw Errors.internal("Tidak bisa menghubungi Google. Coba lagi.");
  const body = (await res.json()) as { keys?: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("Cache-Control") ?? "")?.[1] ?? 3600);
  cachedKeys = { keys: body.keys ?? [], expiresAt: Date.now() + Math.min(maxAge, 6 * 3600) * 1000 };
  return cachedKeys.keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart<T>(part: string): T {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(part))) as T;
  } catch {
    throw Errors.unauthenticated("Token Google tidak valid.");
  }
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  nama: string;
}

export function googleClientIds(env: Env): string[] {
  return (env.GOOGLE_CLIENT_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function verifyGoogleIdToken(env: Env, idToken: string): Promise<GoogleIdentity> {
  const audiences = googleClientIds(env);
  if (audiences.length === 0) throw new HttpError(503, "GOOGLE_DISABLED", "Login dengan Google belum diaktifkan.");

  const parts = idToken.split(".");
  if (parts.length !== 3) throw Errors.unauthenticated("Token Google tidak valid.");
  const header = decodePart<{ alg?: string; kid?: string }>(parts[0]);
  const payload = decodePart<{
    iss?: string;
    aud?: string;
    exp?: number;
    iat?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    name?: string;
  }>(parts[1]);
  if (header.alg !== "RS256" || !header.kid) throw Errors.unauthenticated("Token Google tidak valid.");

  const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw Errors.unauthenticated("Token Google tidak valid.");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw Errors.unauthenticated("Token Google tidak valid.");

  const nowS = Math.floor(Date.now() / 1000);
  if (!payload.iss || !ISSUERS.has(payload.iss)) throw Errors.unauthenticated("Token Google tidak valid.");
  if (!payload.aud || !audiences.includes(payload.aud)) throw Errors.unauthenticated("Token Google bukan untuk aplikasi ini.");
  if (!payload.exp || payload.exp + CLOCK_SKEW_S < nowS) throw Errors.unauthenticated("Token Google sudah kedaluwarsa. Coba login lagi.");
  if (!payload.sub) throw Errors.unauthenticated("Token Google tidak valid.");
  const verified = payload.email_verified === true || payload.email_verified === "true";
  if (!payload.email || !verified) throw Errors.unauthenticated("Email akun Google belum terverifikasi.");

  return { sub: payload.sub, email: payload.email.toLowerCase(), nama: (payload.name ?? "").trim() || payload.email.split("@")[0] };
}
