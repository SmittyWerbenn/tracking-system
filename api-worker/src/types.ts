import type { OmnichatLiveChat } from "./omnichat";

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS: string;
  MINIO_ENDPOINT: string;
  MINIO_BUCKET: string;
  MINIO_ACCESS_KEY: string;
  MINIO_SECRET_KEY: string;
  SESSION_TTL_HOURS: string;
  /** Base URL of the gms-email-api worker (e.g. https://gms-email-api.indotrans-tracking.workers.dev). */
  EMAIL_API_URL: string;
  /** Shared secret matching gms-email-api's REPORT_API_TOKEN; authenticates /send-report calls. */
  REPORT_API_TOKEN: string;
  /** Service binding to gms-email-api (worker-to-worker fetch via workers.dev in the same account returns 404). */
  EMAIL_API?: Fetcher;
  /** "false" disables the daily report scheduler (manual trigger still works). */
  DAILY_REPORT_ENABLED: string;
  /** Claude API key for the chatbot (Worker secret; never sent to the browser). */
  ANTHROPIC_API_KEY?: string;
  /** Optional override of the Claude API base URL (local tests point it at a mock). */
  ANTHROPIC_BASE_URL?: string;
  /** Chatbot provider: "workers-ai" (Cloudflare Workers AI, default) or "anthropic" (Claude API). */
  CHAT_PROVIDER?: string;
  /** Workers AI binding (used when CHAT_PROVIDER is "workers-ai"). */
  AI?: Ai;
  /** Chatbot model id. Workers AI default @cf/google/gemma-4-26b-a4b-it; Claude default claude-opus-5-5. */
  CHAT_MODEL?: string;
  /** Monthly chatbot spend cap in USD; when reached the bot answers with the CS fallback. */
  CHAT_MONTHLY_BUDGET_USD?: string;
  /** "false" turns the chatbot off (CS fallback only). */
  CHAT_ENABLED?: string;
  /** Comma-separated Google OAuth client IDs (Android/web) accepted as the "aud" of a Google ID token
   * for External User sign-in. Not secret. Empty = Google sign-in is turned off. */
  GOOGLE_CLIENT_IDS?: string;
  /** Secret: service account JSON of the Firebase project, for push notifications. Missing = push off. */
  FCM_SERVICE_ACCOUNT?: string;
  /** Oldest gms-mobile build number still allowed to run ("0" or missing = every build). */
  APP_MIN_BUILD?: string;
  /** Service binding to Omnichat (CS inbox). Missing = Live Chat is answered by the AI only. */
  OMNICHAT?: OmnichatLiveChat;
  /** Secret "username:password" of the GOWA server, handed to gms-omnichat only (worker.ts). */
  GOWA_BASIC_AUTH?: string;
}

export type Role = "Superadmin" | "Admin" | "Driver" | "Viewer" | "Client" | "Mitra";

export interface AuthedUser {
  id: string;
  nama: string;
  email: string;
  role: Role;
  aktif: number;
  /** Active Client IDs held by a Client / client-bound Viewer (user_clients, primary first).
   * Empty for every other role. Never compare against one ID directly: use clientScope.ts. */
  customerIds: string[];
  /** Set only for role "Mitra" - scopes every shipment-visibility
   * check to just the shipments forwarded/assigned to this Mitra. */
  mitraId: string | null;
}

export interface Ctx {
  env: Env;
  request: Request;
  user: AuthedUser | null;
  requestId: string;
  /** Keeps work running after the response (Cloudflare). Missing in tests. */
  waitUntil?: (work: Promise<unknown>) => void;
}
