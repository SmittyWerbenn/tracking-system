// Sends push notifications through Firebase Cloud Messaging (HTTP v1) with plain fetch + Web Crypto.
// Needs the secret FCM_SERVICE_ACCOUNT (the service account JSON of the Firebase project). Without it push is
// simply off: the in-app inbox keeps working.
import type { Env } from "./types";

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface PushMessage {
  title: string;
  body: string;
  data: Record<string, string>;
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

let cached: { email: string; token: string; expiresAt: number } | null = null;

/** Test hook: forget the cached Google access token. */
export function resetFcmTokenCache() {
  cached = null;
}

function serviceAccount(env: Env): ServiceAccount | null {
  if (!env.FCM_SERVICE_ACCOUNT) return null;
  try {
    const sa = JSON.parse(env.FCM_SERVICE_ACCOUNT) as Partial<ServiceAccount>;
    if (sa.project_id && sa.client_email && sa.private_key) return sa as ServiceAccount;
  } catch {
    /* reported below, without the value */
  }
  console.error(JSON.stringify({ module: "Push", event: "invalid_service_account" }));
  return null;
}

function b64url(data: string | ArrayBuffer): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.email === sa.client_email && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }),
  )}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(signature)}` }).toString(),
  });
  if (!res.ok) throw new Error(`Google OAuth HTTP ${res.status}`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  cached = { email: sa.client_email, token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return body.access_token;
}

/** Sends one message to every phone (Firebase Installation ID). Returns the ones Firebase no longer knows (app uninstalled). */
export async function sendPush(env: Env, fids: string[], msg: PushMessage): Promise<string[]> {
  const sa = serviceAccount(env);
  if (!sa || fids.length === 0) return [];
  const bearer = await accessToken(sa);
  const results = await Promise.all(
    fids.map(async (fid) => {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: { fid, notification: { title: msg.title, body: msg.body }, data: msg.data, android: { priority: "HIGH" } },
        }),
      });
      if (res.ok) return null;
      const text = await res.text().catch(() => "");
      if (res.status === 404 || text.includes("UNREGISTERED")) return fid;
      console.error(JSON.stringify({ module: "Push", event: "send_failed", status: res.status }));
      return null;
    }),
  );
  return results.filter((f): f is string => f !== null);
}
