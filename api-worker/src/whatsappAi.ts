// AI answers for WhatsApp. Omnichat (repo omnichat-rextop) owns the conversation and sends the message; this only turns
// the history into a reply, with the public tools and prompt of the website Live Chat and the same monthly budget.
import type { Ctx, Env } from "./types";
import type { Router } from "./router";
import { rateLimit } from "./captcha";
import { CHAT_MAX_MESSAGE_CHARS, chatConfigured, chatModel, costMicroUsd, runChat, type ChatResult, type ChatTurn } from "./chatbot";
import { overBudget, recordUsage } from "./routes/chat";

export interface WhatsAppQuestion {
  conversationId: string;
  /** Oldest first, starting and ending with the customer, roles alternating. */
  turns: ChatTurn[];
}
export interface WhatsAppAnswer {
  reply: string;
  outcome: ChatResult["outcome"] | "budget" | "disabled";
  /** Set when the case needs a person. */
  handoff: string | null;
}

const HOUR = 3_600_000;
const MAX_TURNS = 16;

export async function whatsappReply(env: Env, router: Router, q: WhatsAppQuestion): Promise<WhatsAppAnswer> {
  if (!/^[A-Za-z0-9-]{16,64}$/.test(q.conversationId)) throw new Error("invalid conversation id");
  const turns = q.turns.slice(-MAX_TURNS).map((t) => ({ role: t.role, content: t.content.slice(0, CHAT_MAX_MESSAGE_CHARS * 2) }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  if (turns.at(-1)?.role !== "user") throw new Error("the last turn must be the customer's");

  if (env.CHAT_ENABLED === "false" || !chatConfigured(env)) return { reply: "", outcome: "disabled", handoff: null };
  if (await overBudget(env)) return { reply: "", outcome: "budget", handoff: null };

  let handoff: string | null = null;
  // The routes behind the tools limit by IP. A chat has none, so each conversation counts as its own visitor.
  const request = new Request("https://internal/whatsapp", { headers: { "CF-Connecting-IP": `wa-${q.conversationId}` } });
  const ctx: Ctx = { env, request, user: null, requestId: crypto.randomUUID() };
  let res: ChatResult;
  try {
    res = await runChat(
      {
        router, ctx, channel: "public", topic: null,
        allowAwbLookup: () => rateLimit(env, `chat:awb:wa-${q.conversationId}`, 20, HOUR).then(() => true, () => false),
        handoff: (reason) => {
          handoff = reason || "Perlu bantuan CS";
        },
      },
      null,
      turns,
    );
  } catch (err) {
    console.error("whatsapp_ai_error", { requestId: ctx.requestId, err: err instanceof Error ? err.message : String(err) });
    return { reply: "", outcome: "error", handoff };
  }
  await recordUsage(env, res.usage, costMicroUsd(chatModel(env), res.usage)).run();
  const reply = res.reply.replace(/\*\*(.+?)\*\*/gs, "$1").replace(/^#+ +/gm, "").trim().slice(0, 4000);
  // The model sometimes promises to pass a case on without calling the tool; the promise must still be kept.
  // An offer ("kalau mau, nanti saya teruskan") is not a promise.
  const promise = reply.split(/(?<=[.!?\n])\s+/).some(
    (line) => /\b(teruskan|sambungkan|sampaikan)\b.{0,60}\b(cs|tim)\b/i.test(line) && !/\b(kalau|kalo|nanti|mau|bisa|boleh|jika)\b/i.test(line),
  );
  if (!handoff && promise) handoff = "AI menjanjikan tim CS akan melanjutkan";
  return { reply, outcome: reply ? res.outcome : "fallback", handoff };
}
