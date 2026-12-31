// Chatbot AI endpoints (public widget + admin portal). See chatbot.ts for the tool / safety model.
//   POST /api/chat/public                 anonymous; tools = public routes only
//   POST /api/chat/admin                  signed in; tools run with the caller's own session (RBAC)
//   GET  /api/chat/public/:id             history of a public session (by its unguessable id)
//   GET  /api/chat/public/:id/updates     replies written by CS in Omnichat (polled by the widget)
//   POST /api/chat/public/:id/rating      1 to 5, after CS finished the conversation
//   GET  /api/chat/admin/history/:id      history of the caller's own admin session
//   GET  /api/chat/logs[/:id]             all sessions / one transcript (audit.view)
import type { Router } from "../router";
import type { Ctx, Env } from "../types";
import { ok, Errors } from "../http";
import { requireAuth, requirePermission } from "../authMiddleware";
import { parseJsonBody } from "../validate";
import { rateLimit, clientIp } from "../captcha";
import { writeAuditLog } from "../audit";
import { newId, sha256Hex } from "../crypto";
import { loadContactInfo } from "./settings";
import { normalizeWhatsApp } from "../help";
import { parsePagination, pageMeta } from "../pagination";
import {
  CHAT_MAX_MESSAGE_CHARS, MAX_AWB_LOOKUPS_PER_SESSION, chatConfigured, chatModel, chatTopic, costMicroUsd, runChat,
  type ChatChannel, type ChatResult, type ChatTurn,
} from "../chatbot";
import { mirrorAiReply, mirrorVisitorMessage, rateChat, staffReplies } from "../omnichat";

const SESSION_RE = /^[A-Za-z0-9-]{16,64}$/;
const HISTORY_TURNS = 12;
const MIN = 60_000;

/** Public: usually a passing AI failure, so ask to resend first; the CS button under it stays as a way out. */
const FALLBACK_PUBLIC_ID =
  "Maaf Kak, barusan ada gangguan sebentar. Boleh kirim ulang pesannya? Kalau urgent, bisa lewat tombol WhatsApp di bawah.";
const FALLBACK_PUBLIC_EN =
  "Sorry, something went wrong just now. Could you send that again? If it's urgent, use the WhatsApp button below.";
const FALLBACK_ID =
  "Maaf, saya belum bisa menjawab pertanyaan itu dengan pasti. Silakan hubungi tim CS kami lewat tombol \"Hubungi CS (WhatsApp)\" di bawah.";
const FALLBACK_EN =
  "Sorry, I can't answer that reliably right now. Please contact our CS team using the \"Hubungi CS (WhatsApp)\" button below.";

/** Rough language guess for canned replies (the model handles language itself). */
function looksEnglish(text: string): boolean {
  const w = text.toLowerCase().match(/[a-z']+/g) ?? [];
  const en = w.filter((x) => ["the", "is", "my", "where", "what", "how", "please", "package", "shipment", "track", "price", "hello", "hi", "can", "you", "when", "does", "i", "to"].includes(x)).length;
  const id = w.filter((x) => ["yang", "saya", "di", "apa", "berapa", "kapan", "paket", "kirim", "ongkir", "dan", "ke", "tolong", "bisa", "halo", "mau", "ini", "itu"].includes(x)).length;
  return en > id;
}

const monthKey = () => new Date().toISOString().slice(0, 7);

export async function overBudget(env: Env): Promise<boolean> {
  const cap = Number(env.CHAT_MONTHLY_BUDGET_USD ?? "25");
  if (!Number.isFinite(cap) || cap <= 0) return true;
  const row = await env.DB.prepare(`SELECT cost_micro_usd FROM chat_usage WHERE month = ?`).bind(monthKey()).first<{ cost_micro_usd: number }>();
  return (row?.cost_micro_usd ?? 0) >= cap * 1_000_000;
}

/** Adds one AI answer to this month's spend, which overBudget() checks for every channel together. */
export function recordUsage(env: Env, usage: ChatResult["usage"], cost: number): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO chat_usage (month, requests, input_tokens, output_tokens, cost_micro_usd, updated_at) VALUES (?, 1, ?, ?, ?, ?)
     ON CONFLICT(month) DO UPDATE SET requests = requests + 1, input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens, cost_micro_usd = cost_micro_usd + excluded.cost_micro_usd, updated_at = excluded.updated_at`,
  ).bind(monthKey(), usage.input + usage.cacheWrite + usage.cacheRead, usage.output, cost, new Date().toISOString());
}

async function csWhatsapp(ctx: Ctx): Promise<string | null> {
  const c = await loadContactInfo(ctx.env.DB);
  const n = normalizeWhatsApp(c.helpPhoneNumber ?? "") ?? normalizeWhatsApp(c.contactPhone ?? "");
  return n ? `https://wa.me/${n}` : null;
}

interface SessionRow { id: string; channel: string; user_id: string | null; message_count: number; awb_lookups: number }

async function handleMessage(ctx: Ctx, router: Router, channel: ChatChannel): Promise<Response> {
  const user = channel === "admin" ? requireAuth(ctx) : null;
  const ip = clientIp(ctx);
  const body = await parseJsonBody<{ sessionId?: unknown; message?: unknown; topic?: unknown }>(ctx.request);
  const message = typeof body.message === "string" ? body.message.replace(/\u0000/g, "").trim() : "";
  if (!message) throw Errors.badRequest("Pesan tidak boleh kosong.");
  if (message.length > CHAT_MAX_MESSAGE_CHARS) throw Errors.badRequest(`Pesan terlalu panjang (maks ${CHAT_MAX_MESSAGE_CHARS} karakter).`);

  // Per-IP / per-user limits before anything else costs money.
  const tooMany = "Terlalu banyak pesan. Coba lagi beberapa menit lagi.";
  if (channel === "public") {
    await rateLimit(ctx.env, `chat:ip:${ip}`, 20, 10 * MIN, tooMany);
    await rateLimit(ctx.env, `chat:ipday:${ip}`, 150, 24 * 60 * MIN, tooMany);
  } else {
    await rateLimit(ctx.env, `chat:user:${user!.id}`, 60, 60 * MIN, tooMany);
  }

  const now = new Date().toISOString();
  let session: SessionRow | null = null;
  const requested = typeof body.sessionId === "string" && SESSION_RE.test(body.sessionId) ? body.sessionId : null;
  if (requested) {
    session = await ctx.env.DB.prepare(`SELECT id, channel, user_id, message_count, awb_lookups FROM chat_sessions WHERE id = ?`)
      .bind(requested).first<SessionRow>();
    // A session id from another channel / another user is never reused; start a fresh one instead.
    if (session && (session.channel !== channel || (channel === "admin" && session.user_id !== user!.id))) session = null;
  }
  if (!session) {
    const id = crypto.randomUUID();
    const ipHash = (await sha256Hex(`chat:${ip}`)).slice(0, 32);
    await ctx.env.DB.prepare(
      `INSERT INTO chat_sessions (id, channel, user_id, ip_hash, message_count, awb_lookups, created_at, last_at) VALUES (?, ?, ?, ?, 0, 0, ?, ?)`,
    ).bind(id, channel, user?.id ?? null, ipHash, now, now).run();
    session = { id, channel, user_id: user?.id ?? null, message_count: 0, awb_lookups: 0 };
    if (user) {
      await writeAuditLog(ctx.env, user, {
        action: "chat_session_start", actionLabel: "Mulai Chat AI", module: "Chatbot", description: `Memulai sesi Chatbot AI (${id})`,
      }, ip);
    }
  }
  const sessionId = session.id;
  await rateLimit(ctx.env, `chat:session:${sessionId}`, channel === "public" ? 30 : 60, 60 * MIN, tooMany);

  const prior = await ctx.env.DB.prepare(
    `SELECT role, content FROM chat_messages WHERE session_id = ? AND outcome IS NOT 'excluded' ORDER BY created_at DESC LIMIT ?`,
  ).bind(sessionId, HISTORY_TURNS).all<{ role: "user" | "assistant"; content: string }>();
  const history: ChatTurn[] = (prior.results ?? []).reverse();
  // Messages API needs strict user/assistant alternation starting with user.
  while (history.length && history[0].role !== "user") history.shift();
  const compact: ChatTurn[] = [];
  for (const t of history) {
    if (compact.length && compact[compact.length - 1].role === t.role) compact[compact.length - 1] = t;
    else compact.push(t);
  }
  if (compact.length && compact[compact.length - 1].role === "user") compact.pop();
  compact.push({ role: "user", content: message });

  const messageId = newId();
  await ctx.env.DB.prepare(
    `INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)`,
  ).bind(messageId, sessionId, message, now).run();

  const topic = channel === "public" ? chatTopic(body.topic) : null;
  const whatsapp = await csWhatsapp(ctx);
  if (channel === "public" && (await mirrorVisitorMessage(ctx.env, { sessionId, messageId, text: message, topic })) === "human") {
    // CS has taken this conversation over: no AI answer. Their reply reaches the widget through /updates.
    await ctx.env.DB.prepare(`UPDATE chat_sessions SET message_count = message_count + 1, last_at = ? WHERE id = ?`).bind(now, sessionId).run();
    return ok({ sessionId, reply: "", outcome: "human", fallback: false, csWhatsapp: whatsapp });
  }

  const english = looksEnglish(message);
  let reply = "";
  let outcome: "ok" | "fallback" | "refusal" | "error" | "budget" | "disabled" = "ok";
  let tools: string[] = [];
  let usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const model = chatModel(ctx.env);

  if (ctx.env.CHAT_ENABLED === "false" || !chatConfigured(ctx.env)) outcome = "disabled";
  else if (await overBudget(ctx.env)) outcome = "budget";
  else {
    let lookups = session.awb_lookups;
    try {
      const res = await runChat(
        {
          router, ctx, channel,
          topic,
          allowAwbLookup: async () => {
            if (lookups >= MAX_AWB_LOOKUPS_PER_SESSION) return false;
            try {
              await rateLimit(ctx.env, `chat:awb:${ip}`, 30, 60 * MIN);
            } catch {
              return false;
            }
            lookups++;
            return true;
          },
        },
        user?.role ?? null,
        compact,
      );
      reply = res.reply;
      outcome = res.outcome;
      tools = res.tools;
      usage = res.usage;
    } catch (err) {
      console.error("chat_llm_error", { requestId: ctx.requestId, err: err instanceof Error ? err.message : String(err) });
      outcome = "error";
    }
    if (lookups !== session.awb_lookups) {
      await ctx.env.DB.prepare(`UPDATE chat_sessions SET awb_lookups = ? WHERE id = ?`).bind(lookups, sessionId).run();
    }
  }

  const fallback = outcome !== "ok";
  if (fallback) {
    if (channel === "public") reply = english ? FALLBACK_PUBLIC_EN : FALLBACK_PUBLIC_ID;
    else reply = english ? FALLBACK_EN : FALLBACK_ID;
    if (outcome === "budget" || outcome === "disabled") {
      reply = english
        ? "The virtual assistant is unavailable right now. Please contact our CS team via WhatsApp."
        : "Maaf Kak, live chat sedang ada kendala. Sementara ini langsung chat tim CS kami lewat WhatsApp, ya.";
    }
  }
  reply = reply.slice(0, 4000);
  const cost = costMicroUsd(model, usage);
  const done = new Date().toISOString();
  const replyId = newId();
  await ctx.env.DB.batch([
    ctx.env.DB.prepare(
      `INSERT INTO chat_messages (id, session_id, role, content, tools, outcome, input_tokens, output_tokens, cost_micro_usd, created_at)
       VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(replyId, sessionId, reply, tools.length ? JSON.stringify(tools) : null, outcome,
      usage.input + usage.cacheWrite + usage.cacheRead, usage.output, cost, done),
    ctx.env.DB.prepare(`UPDATE chat_sessions SET message_count = message_count + 2, last_at = ? WHERE id = ?`).bind(done, sessionId),
    recordUsage(ctx.env, usage, cost),
  ]);

  if (channel === "public") await mirrorAiReply(ctx.env, { sessionId, messageId: replyId, text: reply, answered: !fallback });

  return ok({ sessionId, reply, outcome, fallback, csWhatsapp: whatsapp });
}

async function transcript(ctx: Ctx, id: string) {
  const rows = await ctx.env.DB.prepare(
    `SELECT role, content, tools, outcome, created_at FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC, role DESC LIMIT 200`,
  ).bind(id).all<{ role: string; content: string; tools: string | null; outcome: string | null; created_at: string }>();
  return (rows.results ?? []).map((r) => ({
    role: r.role, content: r.content, outcome: r.outcome, tools: r.tools ? (JSON.parse(r.tools) as string[]) : [], createdAt: r.created_at,
  }));
}

export function registerChatRoutes(router: Router) {
  router.post("/api/chat/public", (ctx) => handleMessage(ctx, router, "public"));
  router.post("/api/chat/admin", (ctx) => handleMessage(ctx, router, "admin"));

  router.get("/api/chat/public/:id", async (ctx, params) => {
    await rateLimit(ctx.env, `chat:hist:${clientIp(ctx)}`, 60, 10 * MIN);
    const id = params.id;
    if (!SESSION_RE.test(id)) throw Errors.notFound("Sesi tidak ditemukan.");
    const s = await ctx.env.DB.prepare(`SELECT channel FROM chat_sessions WHERE id = ?`).bind(id).first<{ channel: string }>();
    if (!s || s.channel !== "public") throw Errors.notFound("Sesi tidak ditemukan.");
    return ok({ sessionId: id, messages: (await transcript(ctx, id)).map(({ role, content, createdAt }) => ({ role, content, createdAt })) });
  });

  // Replies CS wrote in Omnichat, polled by the widget while it is open.
  router.get("/api/chat/public/:id/updates", async (ctx, params) => {
    await rateLimit(ctx.env, `chat:upd:${clientIp(ctx)}`, 400, 10 * MIN);
    const id = params.id;
    const after = Number(new URL(ctx.request.url).searchParams.get("after") ?? "0");
    if (!SESSION_RE.test(id) || !Number.isSafeInteger(after) || after < 0) throw Errors.notFound("Sesi tidak ditemukan.");
    const s = await ctx.env.DB.prepare(`SELECT channel FROM chat_sessions WHERE id = ?`).bind(id).first<{ channel: string }>();
    if (!s || s.channel !== "public") throw Errors.notFound("Sesi tidak ditemukan.");
    const res = await staffReplies(ctx.env, id, after);
    if (res.messages.length) {
      // Also kept in the transcript, so the AI knows what CS said if the conversation goes back to it.
      await ctx.env.DB.batch(
        res.messages.map((m) =>
          ctx.env.DB.prepare(
            `INSERT OR IGNORE INTO chat_messages (id, session_id, role, content, outcome, created_at) VALUES (?, ?, 'assistant', ?, 'human', ?)`,
          ).bind(m.id, id, m.text, m.at),
        ),
      );
    }
    return ok(res);
  });

  router.post("/api/chat/public/:id/rating", async (ctx, params) => {
    await rateLimit(ctx.env, `chat:rate:${clientIp(ctx)}`, 20, 10 * MIN);
    const { score } = await parseJsonBody<{ score?: unknown }>(ctx.request);
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) throw Errors.badRequest("Nilai harus 1 sampai 5.");
    if (!SESSION_RE.test(params.id) || !(await rateChat(ctx.env, params.id, score))) throw Errors.notFound("Percakapan ini belum bisa dinilai.");
    return ok({ saved: true });
  });

  router.get("/api/chat/admin/history/:id", async (ctx, params) => {
    const user = requireAuth(ctx);
    const id = params.id;
    const s = SESSION_RE.test(id)
      ? await ctx.env.DB.prepare(`SELECT channel, user_id FROM chat_sessions WHERE id = ?`).bind(id).first<{ channel: string; user_id: string | null }>()
      : null;
    if (!s || s.channel !== "admin" || s.user_id !== user.id) throw Errors.notFound("Sesi tidak ditemukan.");
    return ok({ sessionId: id, messages: (await transcript(ctx, id)).map(({ role, content, createdAt }) => ({ role, content, createdAt })) });
  });

  router.get("/api/chat/logs", async (ctx) => {
    requirePermission(ctx, "audit.view");
    const url = new URL(ctx.request.url);
    const { page, limit, offset } = parsePagination(url);
    const channel = url.searchParams.get("channel");
    const where = channel === "public" || channel === "admin" ? "WHERE s.channel = ?" : "";
    const binds = where ? [channel] : [];
    const total = await ctx.env.DB.prepare(`SELECT COUNT(*) AS c FROM chat_sessions s ${where}`).bind(...binds).first<{ c: number }>();
    const rows = await ctx.env.DB.prepare(
      `SELECT s.id, s.channel, s.message_count, s.awb_lookups, s.created_at, s.last_at, u.nama AS user_nama, u.role AS user_role,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id AND m.role = 'assistant' AND m.outcome NOT IN ('ok', 'human')) AS fallbacks,
              (SELECT COALESCE(SUM(cost_micro_usd), 0) FROM chat_messages m WHERE m.session_id = s.id) AS cost
       FROM chat_sessions s LEFT JOIN users u ON u.id = s.user_id ${where} ORDER BY s.last_at DESC LIMIT ? OFFSET ?`,
    ).bind(...binds, limit, offset).all<Record<string, unknown>>();
    const usage = await ctx.env.DB.prepare(`SELECT * FROM chat_usage WHERE month = ?`).bind(monthKey()).first<Record<string, unknown>>();
    return ok({
      items: (rows.results ?? []).map((r) => ({
        id: r.id, channel: r.channel, messageCount: r.message_count, awbLookups: r.awb_lookups, fallbacks: r.fallbacks,
        costUsd: Number(r.cost) / 1_000_000, user: r.user_nama ? { nama: r.user_nama, role: r.user_role } : null,
        createdAt: r.created_at, lastAt: r.last_at,
      })),
      meta: pageMeta(page, limit, total?.c ?? 0),
      usage: {
        month: monthKey(), requests: usage?.requests ?? 0, costUsd: Number(usage?.cost_micro_usd ?? 0) / 1_000_000,
        budgetUsd: Number(ctx.env.CHAT_MONTHLY_BUDGET_USD ?? "25"), model: chatModel(ctx.env),
      },
    });
  });

  router.get("/api/chat/logs/:id", async (ctx, params) => {
    requirePermission(ctx, "audit.view");
    const s = SESSION_RE.test(params.id)
      ? await ctx.env.DB.prepare(`SELECT id, channel FROM chat_sessions WHERE id = ?`).bind(params.id).first()
      : null;
    if (!s) throw Errors.notFound("Sesi tidak ditemukan.");
    return ok({ session: s, messages: await transcript(ctx, params.id) });
  });
}
