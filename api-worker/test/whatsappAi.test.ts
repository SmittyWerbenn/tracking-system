// AI answers for WhatsApp: same prompt and tools as the public Live Chat, plus handing a case to CS.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { router } from "../src/index";
import type { Env } from "../src/types";
import { WHATSAPP_WORDING } from "../src/chatbot";
import { whatsappReply } from "../src/whatsappAi";
import { createFakeD1 } from "./fakeD1";

type AiInput = { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] };
let env: Env;
let run: ReturnType<typeof vi.fn>;
let db: D1Database;
const ID = "conversation-0000001";
const say = (content: string) => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
const useTool = (name: string, args: unknown) => ({ choices: [{ message: { content: "", tool_calls: [{ id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
const ask = (content: string) => whatsappReply(env, router, { conversationId: ID, turns: [{ role: "user", content }] });
const input = (n = 0) => run.mock.calls[n][1] as AiInput;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  run = vi.fn(async () => say("Siap, Kak."));
  db = createFakeD1(new URL("../migrations", import.meta.url).pathname).d1 as unknown as D1Database;
  env = { DB: db, AI: { run }, CHAT_ENABLED: "true", CHAT_MONTHLY_BUDGET_USD: "3" } as unknown as Env;
});

describe("whatsapp AI", () => {
  it("talks like the Live Chat, without sending the customer to WhatsApp", async () => {
    expect(await ask("halo")).toEqual({ reply: "Siap, Kak.", outcome: "ok", handoff: null });
    const system = input().messages[0].content;
    expect(system).toContain('Sapa pengguna dengan "Kak"');
    expect(system).toContain("Jangan mengaku manusia");
    expect(system).toContain("Khusus WhatsApp");
    expect(system).not.toContain("tombol WhatsApp di bawah");
    for (const [web, wa] of WHATSAPP_WORDING) {
      expect(system).toContain(wa);
      expect(system).not.toContain(web);
    }
    expect(input().tools?.map((t) => t.function.name)).toEqual(["lacak_awb", "daftar_layanan", "cari_wilayah", "cek_ongkir", "kontak_cs", "teruskan_ke_cs"]);
  });
  it("passes a case on to CS, by tool or by promise", async () => {
    run.mockResolvedValueOnce(useTool("teruskan_ke_cs", { alasan: "Barang penyok" })).mockResolvedValueOnce(say("Tim CS lanjut di sini ya, Kak."));
    expect(await ask("barang saya penyok")).toMatchObject({ handoff: "Barang penyok", reply: "Tim CS lanjut di sini ya, Kak." });
    run.mockResolvedValueOnce(say("Waduh. Laporannya saya teruskan ke tim CS ya."));
    expect((await ask("barang hilang")).handoff).toBeTruthy();
    run.mockResolvedValueOnce(say("Iya Kak, saya asisten AI. Kalau mau ngobrol sama orangnya, nanti saya teruskan ke tim CS."));
    expect((await ask("ini bot ya?")).handoff).toBeNull();
    run.mockResolvedValueOnce(say("Paketnya **sudah** di Surabaya, Kak."));
    expect(await ask("cek")).toMatchObject({ handoff: null, reply: "Paketnya sudah di Surabaya, Kak." });
  });
  it("shares the monthly budget with the website", async () => {
    await ask("halo");
    const used = await db.prepare(`SELECT requests, cost_micro_usd AS cost FROM chat_usage`).first<{ requests: number; cost: number }>();
    expect(used?.requests).toBe(1);
    expect(used?.cost).toBeGreaterThan(0);
    await db.prepare(`UPDATE chat_usage SET cost_micro_usd = 3000000`).run();
    expect(await ask("halo")).toEqual({ reply: "", outcome: "budget", handoff: null });
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("reports a failed AI call and never answers its own message", async () => {
    run.mockRejectedValue(new Error("down"));
    expect((await ask("halo")).outcome).toBe("error");
    await expect(whatsappReply(env, router, { conversationId: ID, turns: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] })).rejects.toThrow();
  });
});
