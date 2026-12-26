// Entry point for wrangler. Kept apart from index.ts because "cloudflare:workers" does not exist in the test runner.
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "./types";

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
