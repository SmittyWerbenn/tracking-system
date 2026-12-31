// Mirrors the public Live Chat to Omnichat (repo omnichat-rextop), where CS can follow a conversation and take it over
// from the AI. Fails open: without the binding, or when Omnichat is down or slow, the chat works as it did before.
import type { Env } from "./types";

/** RPC methods of the LiveChat entrypoint in the gms-omnichat worker. */
export interface OmnichatLiveChat {
  visitorMessage(m: { sessionId: string; messageId: string; text: string; topic: string | null }): Promise<{ handler: "ai" | "human" }>;
  aiReply(m: { sessionId: string; messageId: string; text: string; answered: boolean }): Promise<void>;
  staffReplies(sessionId: string, after: number): Promise<StaffReplies>;
  rate(sessionId: string, score: number): Promise<boolean>;
}
export interface StaffReplies {
  handler: "ai" | "human";
  cursor: number;
  messages: { id: string; text: string; at: string }[];
  /** CS finished the conversation, so the widget may ask for a rating. */
  survey?: boolean;
}

const TIMEOUT_MS = 3000;

async function attempt<T>(name: string, run: () => Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
    });
    return await Promise.race([run(), timeout]);
  } catch (err) {
    console.error("omnichat_error", { name, err: err instanceof Error ? err.message : String(err) });
    return fallback;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Records a visitor message. "human" means CS has taken over, so the AI must stay silent. */
export async function mirrorVisitorMessage(env: Env, m: Parameters<OmnichatLiveChat["visitorMessage"]>[0]): Promise<"ai" | "human"> {
  const oc = env.OMNICHAT;
  if (!oc) return "ai";
  return (await attempt("visitorMessage", () => oc.visitorMessage(m), { handler: "ai" as const })).handler;
}

export async function mirrorAiReply(env: Env, m: Parameters<OmnichatLiveChat["aiReply"]>[0]): Promise<void> {
  const oc = env.OMNICHAT;
  if (oc) await attempt("aiReply", () => oc.aiReply(m), undefined);
}

export async function staffReplies(env: Env, sessionId: string, after: number): Promise<StaffReplies> {
  const none: StaffReplies = { handler: "ai", cursor: after, messages: [] };
  const oc = env.OMNICHAT;
  return oc ? attempt("staffReplies", () => oc.staffReplies(sessionId, after), none) : none;
}

export async function rateChat(env: Env, sessionId: string, score: number): Promise<boolean> {
  const oc = env.OMNICHAT;
  return oc ? attempt("rate", () => oc.rate(sessionId, score), false) : false;
}
