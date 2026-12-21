// Sends a report email (HTML + CSV attachment) via gms-email-api's /send-report.
//
// gms-api and gms-email-api live in the same Cloudflare account. A plain fetch() from one Worker to another
// Worker's *.workers.dev URL in the same account is answered by Cloudflare with a bare 404 (it never reaches
// gms-email-api), which is why Kirim Uji and the admin daily report failed with "HTTP 404". So we call it
// through the EMAIL_API service binding; the public URL is only a fallback for local dev without the binding.
import type { Env } from "./types";

export async function postSendReport(env: Env, payload: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const base = (env.EMAIL_API_URL || "https://gms-email-api").replace(/\/+$/, "");
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: env.REPORT_API_TOKEN, ...payload }),
  };
  try {
    const res = env.EMAIL_API ? await env.EMAIL_API.fetch(`${base}/send-report`, init) : await fetch(`${base}/send-report`, init);
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}
