import { WorkerMailer } from "worker-mailer";
import { buildEmailHtml, emailSubject, type EmailRecipientRole } from "../../server/emailTemplate.ts";

export interface Env {
  /** Service binding to gms-api (avoids worker-to-worker workers.dev fetch blocks). */
  API?: { fetch: (input: Request | string, init?: RequestInit) => Promise<Response> };
  BREVO_SMTP_HOST: string;
  BREVO_SMTP_PORT: string;
  BREVO_SMTP_LOGIN: string;
  BREVO_SMTP_KEY: string;
  BREVO_SENDER_EMAIL: string;
  BREVO_SENDER_NAME: string;
  BREVO_FROM_NAME?: string;
  ALLOWED_ORIGINS: string;
  /** Shared secret for server-to-server report calls from gms-api. */
  REPORT_API_TOKEN: string;
  /** gms-api base URL; used to validate session tokens on /send-email. */
  API_BASE_URL: string;
}

const EMAIL_RE = /^[^\s@<>",;]{1,64}@[^\s@<>",;]{1,255}$/;
const hasCtl = (v: string) => /[\r\n\u0000-\u001f]/.test(v);

/** Constant-time string compare. */
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Valid only if the Bearer token is a live gms-api session. */
/** Maps a raw SMTP failure to a safe, actionable message + code. Never echoes
 * secrets or the raw server response to the client. */
function classifySmtpError(err: unknown): { code: string; error: string; status: number } {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (/535|authentication|auth(?:orization)? failed|invalid login|credentials|unauthori[sz]ed/.test(msg)) {
    return {
      code: "SMTP_AUTH",
      error:
        "Autentikasi SMTP ditolak. Pastikan login SMTP sesuai format dan key yang dipakai adalah SMTP key, bukan API key.",
      status: 502,
    };
  }
  if (/sender|from address|not verified|not validated|not allowed|550 5\.7|domain/.test(msg)) {
    return {
      code: "SMTP_SENDER",
      error: "Sender email belum terverifikasi di penyedia email. Verifikasi alamat sender terlebih dahulu.",
      status: 502,
    };
  }
  if (/recipient|rcpt|mailbox|user unknown|invalid address|550 5\.1|553/.test(msg)) {
    return { code: "SMTP_RECIPIENT", error: "Alamat email penerima tidak valid atau ditolak server.", status: 422 };
  }
  if (/connect|timeout|timed out|socket|econn/.test(msg)) {
    return { code: "SMTP_CONNECT", error: "Tidak dapat terhubung ke server SMTP. Coba lagi beberapa saat.", status: 502 };
  }
  return { code: "SMTP_UNKNOWN", error: "Gagal mengirim email melalui SMTP.", status: 500 };
}

async function isAuthenticated(request: Request, env: Env): Promise<{ ok: boolean; upstream: string; role?: string }> {
  const auth = request.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+$/.test(auth)) return { ok: false, upstream: "no-token" };
  if (!env.API && !env.API_BASE_URL) return { ok: false, upstream: "no-api-config" };
  try {
    const url = `${env.API_BASE_URL || "https://gms-api.invalid"}/api/auth/me`;
    const res = env.API
      ? await env.API.fetch(url, { headers: { Authorization: auth } })
      : await fetch(url, { headers: { Authorization: auth } });
    let role: string | undefined;
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { data?: { role?: string }; role?: string } | null;
      role = body?.data?.role ?? body?.role;
    }
    return { ok: res.ok, upstream: String(res.status), role };
  } catch (e) {
    console.error("[gms-email-api] auth check failed:", e);
    return { ok: false, upstream: "fetch-error" };
  }
}

interface SendEmailBody {
  to?: string;
  toName?: string;
  awb?: string;
  kotaAsal?: string;
  kotaTujuan?: string;
  status?: string;
  tanggalDibuat?: string;
  trackingUrl?: string;
  pengirimNama?: string;
  /** Optional permanent public resi link (https://gms-logistics.id/resi/{64 hex}). */
  resiUrl?: string;
  recipientRole?: EmailRecipientRole;
}

/** Daily report email: arbitrary HTML body + CSV attachment, authenticated by
 * a shared token (REPORT_API_TOKEN) so only gms-api can call it. */
interface SendReportBody {
  token?: string;
  to?: string;
  toName?: string;
  subject?: string;
  html?: string;
  csvContent?: string;
  csvFilename?: string;
  /** Optional: several To recipients (Laporan Otomatis per client). `to` stays required for old callers. */
  toList?: string[];
  /** Optional CC recipients. */
  cc?: string[];
  /** Optional BCC recipients: they get the email, but are not visible to anyone. */
  bcc?: string[];
}

const REPORT_EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
function cleanEmailList(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 20) return null;
  const out: string[] = [];
  for (const e of v) {
    if (typeof e !== "string" || !REPORT_EMAIL_RE.test(e.trim())) return null;
    out.push(e.trim());
  }
  return out;
}

/** worker-mailer labels attachments as base64 but writes `content` as given (cut every 72 characters), so the
 * caller must encode it. Plain CSV text arrived with rows cut mid-word and a broken BOM. */
function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function corsHeaders(origin: string | null, allowedOrigins: string[]): HeadersInit {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (origin && allowedOrigins.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(body: unknown, status: number, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const allowedOrigins = env.ALLOWED_ORIGINS.split(",").map((o) => o.trim());
    const origin = request.headers.get("Origin");
    const cors = corsHeaders(origin, allowedOrigins);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);

    // ---- Superadmin/Admin: SMTP health check (connect + auth, sends nothing) ----
    if (url.pathname === "/email-health") {
      if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, cors);
      const authRes = await isAuthenticated(request, env);
      if (!authRes.ok) {
        return json({ ok: false, code: "SESSION", upstream: authRes.upstream, error: "Sesi login tidak valid atau sudah berakhir." }, 401, cors);
      }
      if (authRes.role !== "Superadmin" && authRes.role !== "Admin") {
        return json({ ok: false, error: "Hanya Superadmin/Admin." }, 403, cors);
      }
      const login = env.BREVO_SMTP_LOGIN ?? "";
      const key = env.BREVO_SMTP_KEY ?? "";
      const checks = {
        host: Boolean(env.BREVO_SMTP_HOST),
        loginFormat: login.endsWith("@smtp-brevo.com"),
        keyType: !key ? "kosong" : key.startsWith("xsmtpsib-") ? "SMTP key" : key.startsWith("xkeysib-") ? "API key (salah)" : "tidak dikenali",
        senderSet: Boolean(env.BREVO_SENDER_EMAIL),
      };
      const checkedAt = new Date().toISOString();
      try {
        const mailer = await WorkerMailer.connect({
          host: env.BREVO_SMTP_HOST,
          port: Number(env.BREVO_SMTP_PORT) || 587,
          secure: false,
          startTls: true,
          credentials: { username: login, password: key },
          authType: "plain",
        });
        await mailer.close();
        return json({ ok: true, smtp: "ok", checks, checkedAt }, 200, cors);
      } catch (err) {
        console.error("[gms-email-api] health failed:", err);
        const c = classifySmtpError(err);
        return json({ ok: false, smtp: "gagal", code: c.code, error: c.error, checks, checkedAt }, 200, cors);
      }
    }

    // ---- Existing: tracking notification email ----
    if (url.pathname === "/send-email") {
      if (request.method !== "POST") {
        return json({ ok: false, error: "Method not allowed" }, 405, cors);
      }

      const authRes = await isAuthenticated(request, env);
      if (!authRes.ok) {
        return json(
          {
            ok: false,
            code: "SESSION",
            upstream: authRes.upstream,
            error: "Sesi login tidak valid atau sudah berakhir. Silakan logout lalu login kembali.",
          },
          401,
          cors,
        );
      }

      let data: SendEmailBody;
      try {
        data = (await request.json()) as SendEmailBody;
      } catch {
        return json({ ok: false, error: "Invalid JSON body" }, 400, cors);
      }

      if (!data.to || !data.awb || !data.trackingUrl) {
        return json({ ok: false, error: "Data email tidak lengkap (to/awb/trackingUrl wajib diisi)." }, 400, cors);
      }

      // Field validation: types, lengths, no header-injection characters.
      const strFields = [data.to, data.toName, data.awb, data.kotaAsal, data.kotaTujuan, data.status, data.tanggalDibuat, data.trackingUrl, data.pengirimNama];
      if (strFields.some((v) => v !== undefined && (typeof v !== "string" || v.length > 300))) {
        return json({ ok: false, error: "Data email tidak valid." }, 400, cors);
      }
      if (!EMAIL_RE.test(data.to) || hasCtl(data.to) || hasCtl(data.awb) || (data.toName && hasCtl(data.toName))) {
        return json({ ok: false, error: "Data email tidak valid." }, 400, cors);
      }
      let trackingOrigin = "";
      try {
        const u = new URL(data.trackingUrl);
        if (u.protocol === "https:" || u.protocol === "http:") trackingOrigin = u.origin;
      } catch {
        /* invalid */
      }
      if (!trackingOrigin || !allowedOrigins.includes(trackingOrigin)) {
        return json({ ok: false, error: "trackingUrl tidak valid." }, 400, cors);
      }

      // resiUrl: same allow-list of origins as trackingUrl, and only the /resi/{token} path shape.
      let resiUrl: string | undefined;
      if (data.resiUrl !== undefined) {
        let okResi = false;
        try {
          const u = new URL(String(data.resiUrl));
          okResi = (u.protocol === "https:" || u.protocol === "http:") && allowedOrigins.includes(u.origin) && /^\/resi\/[a-f0-9]{64}$/.test(u.pathname) && !u.search && !u.hash;
          if (okResi) resiUrl = u.toString();
        } catch {
          /* invalid */
        }
        if (!okResi) return json({ ok: false, error: "resiUrl tidak valid." }, 400, cors);
      }

      const recipientRole: EmailRecipientRole =
        data.recipientRole === "pengirim" || data.recipientRole === "admin" ? data.recipientRole : "penerima";
      const senderName = env.BREVO_SENDER_NAME || "PT Gangsar Mitra Suatama";
      const fromName = env.BREVO_FROM_NAME || senderName;

      const html = buildEmailHtml({
        toName: data.toName,
        awb: data.awb,
        kotaAsal: data.kotaAsal ?? "-",
        kotaTujuan: data.kotaTujuan ?? "-",
        status: data.status ?? "Dalam Proses",
        tanggalDibuat: data.tanggalDibuat ?? new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10),
        trackingUrl: data.trackingUrl,
        senderName,
        pengirimNama: data.pengirimNama ?? "-",
        recipientRole,
        resiUrl,
      });

      try {
        const mailer = await WorkerMailer.connect({
          host: env.BREVO_SMTP_HOST,
          port: Number(env.BREVO_SMTP_PORT) || 587,
          secure: false,
          startTls: true,
          credentials: { username: env.BREVO_SMTP_LOGIN, password: env.BREVO_SMTP_KEY },
          authType: "plain",
        });

        await mailer.send({
          from: { name: fromName, email: env.BREVO_SENDER_EMAIL },
          to: { name: data.toName, email: data.to },
          subject: emailSubject(data.awb, recipientRole),
          html,
        });

        return json({ ok: true }, 200, cors);
      } catch (err) {
        console.error("[gms-email-api] send failed:", err);
        const c = classifySmtpError(err);
        return json({ ok: false, code: c.code, error: c.error }, c.status, cors);
      }
    }

    // ---- New: daily report email with CSV attachment ----
    if (url.pathname === "/send-report") {
      if (request.method !== "POST") {
        return json({ ok: false, error: "Method not allowed" }, 405, cors);
      }

      // Token auth: only gms-api (which holds the same secret) may call this.
      let data: SendReportBody;
      try {
        data = (await request.json()) as SendReportBody;
      } catch {
        return json({ ok: false, error: "Invalid JSON body" }, 400, cors);
      }

      if (!env.REPORT_API_TOKEN || typeof data.token !== "string" || !safeEqual(data.token, env.REPORT_API_TOKEN)) {
        return json({ ok: false, error: "Unauthorized" }, 403, cors);
      }
      if (!data.to || !data.subject || !data.html) {
        return json({ ok: false, error: "Data laporan tidak lengkap (to/subject/html wajib diisi)." }, 400, cors);
      }
      // The CSV attachment is optional (claim notifications send HTML only), but it comes as a pair.
      if (!!data.csvContent !== !!data.csvFilename) {
        return json({ ok: false, error: "csvContent dan csvFilename harus diisi bersamaan." }, 400, cors);
      }
      const toList = cleanEmailList(data.toList);
      const ccList = cleanEmailList(data.cc);
      const bccList = cleanEmailList(data.bcc);
      if (!toList || !ccList || !bccList) {
        return json({ ok: false, error: "Daftar email penerima (toList/cc/bcc) tidak valid." }, 400, cors);
      }

      const senderName = env.BREVO_SENDER_NAME || "PT Gangsar Mitra Suatama";
      const fromName = env.BREVO_FROM_NAME || senderName;

      try {
        const mailer = await WorkerMailer.connect({
          host: env.BREVO_SMTP_HOST,
          port: Number(env.BREVO_SMTP_PORT) || 587,
          secure: false,
          startTls: true,
          credentials: { username: env.BREVO_SMTP_LOGIN, password: env.BREVO_SMTP_KEY },
          authType: "plain",
        });

        await mailer.send({
          from: { name: fromName, email: env.BREVO_SENDER_EMAIL },
          // BCC: worker-mailer's own `bcc` option writes a visible BCC header into the message. Instead the BCC
          // addresses are only envelope recipients, and the To header is set by hand to the visible ones.
          ...(bccList.length
            ? { to: [...(toList.length ? toList : [data.to]), ...bccList], headers: { To: (toList.length ? toList : [data.to]).join(", ") } }
            : { to: toList.length ? toList : { name: data.toName || "", email: data.to } }),
          ...(ccList.length ? { cc: ccList } : {}),
          subject: data.subject,
          html: data.html,
          ...(data.csvContent && data.csvFilename
            ? {
                attachments: [
                  {
                    filename: data.csvFilename,
                    content: toBase64Utf8(data.csvContent),
                    mimeType: "text/csv; charset=utf-8",
                  },
                ],
              }
            : {}),
        });

        return json({ ok: true }, 200, cors);
      } catch (err) {
        console.error("[gms-email-api] report send failed:", err);
        const c = classifySmtpError(err);
        return json({ ok: false, code: c.code, error: c.error }, c.status, cors);
      }
    }

    return json({ ok: false, error: "Not found" }, 404, cors);
  },
};
