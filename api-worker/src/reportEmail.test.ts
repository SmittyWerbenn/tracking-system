import { describe, expect, it, vi, afterEach } from "vitest";
import { postSendReport } from "./reportEmail";
import type { Env } from "./types";

const baseEnv = { EMAIL_API_URL: "https://gms-email-api.example.workers.dev/", REPORT_API_TOKEN: "tok" } as unknown as Env;

afterEach(() => vi.unstubAllGlobals());

describe("postSendReport", () => {
  it("uses the EMAIL_API service binding when present (not global fetch)", async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    const binding = { fetch: vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) };
    const r = await postSendReport({ ...baseEnv, EMAIL_API: binding } as unknown as Env, { to: "a@b.co", subject: "s" });
    expect(r).toEqual({ ok: true });
    expect(globalFetch).not.toHaveBeenCalled();
    const [url, init] = binding.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://gms-email-api.example.workers.dev/send-report");
    expect(JSON.parse(init.body as string)).toEqual({ token: "tok", to: "a@b.co", subject: "s" });
  });

  it("falls back to fetch(EMAIL_API_URL) without a binding", async () => {
    const globalFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", globalFetch);
    expect(await postSendReport(baseEnv, {})).toEqual({ ok: true });
    expect(globalFetch).toHaveBeenCalledWith("https://gms-email-api.example.workers.dev/send-report", expect.anything());
  });

  it("reports the worker's error message, or HTTP status for non-JSON replies", async () => {
    const mk = (res: Response) => ({ ...baseEnv, EMAIL_API: { fetch: async () => res } }) as unknown as Env;
    expect(await postSendReport(mk(new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), { status: 403 })), {})).toEqual({ ok: false, error: "Unauthorized" });
    expect(await postSendReport(mk(new Response("Not Found", { status: 404 })), {})).toEqual({ ok: false, error: "HTTP 404" });
  });

  it("returns the network error message when the call throws", async () => {
    const env = { ...baseEnv, EMAIL_API: { fetch: async () => { throw new Error("boom"); } } } as unknown as Env;
    expect(await postSendReport(env, {})).toEqual({ ok: false, error: "boom" });
  });
});
