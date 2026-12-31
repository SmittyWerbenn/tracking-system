// Entry point for wrangler. Kept apart from index.ts because "cloudflare:workers" does not exist in the test runner.
import { WorkerEntrypoint } from "cloudflare:workers";
import { router } from "./index";
import type { Env } from "./types";
import { draftReply, readMedia, readMood, summarize, weeklyInsight, type DraftQuestion, type MediaQuestion } from "./omnichatAssist";
import { getObject, putObject } from "./storage";
import { whatsappReply, type WhatsAppQuestion } from "./whatsappAi";

export { default } from "./index";

/**
 * Lets gms-omnichat use the GOWA (WhatsApp) login that is stored as a secret on this worker. Only a worker in the same
 * Cloudflare account with a service binding to this entrypoint can call it; no URL leads here. Never log the value.
 */
export class GowaLogin extends WorkerEntrypoint<Env> {
  basicAuth(): string | null {
    return this.env.GOWA_BASIC_AUTH?.trim() || null;
  }
}

/** Answers WhatsApp chats for gms-omnichat with the same AI as the website Live Chat. Reachable by service binding only. */
export class WhatsAppAi extends WorkerEntrypoint<Env> {
  reply(q: WhatsAppQuestion) {
    return whatsappReply(this.env, router, q);
  }

  /** Help for CS inside Omnichat. All of it counts towards the same monthly budget. */
  draft(q: DraftQuestion) {
    return draftReply(this.env, router, q);
  }
  summary(q: { conversationId: string; transcript: string }) {
    return summarize(this.env, q);
  }
  mood(q: { conversationId: string; transcript: string }) {
    return readMood(this.env, q);
  }
  insight(q: { conversationId: string; transcript: string }) {
    return weeklyInsight(this.env, q);
  }
  read(q: MediaQuestion) {
    return readMedia(this.env, q);
  }
}

/** Files CS sends from Omnichat, kept in the GMS storage under their own folder. Reachable by service binding only. */
export class OmnichatFiles extends WorkerEntrypoint<Env> {
  put(name: string, body: ArrayBuffer, type: string) {
    return putObject(this.env, omnichatKey(name), body, type);
  }
  get(name: string) {
    return getObject(this.env, omnichatKey(name));
  }
}

function omnichatKey(name: string): string {
  if (!/^[A-Za-z0-9-]{16,64}\.[a-z0-9]{2,5}$/.test(name)) throw new Error("invalid file name");
  return `omnichat/${name}`;
}
