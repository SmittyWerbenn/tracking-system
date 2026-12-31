// Public Live Chat with the Omnichat binding: CS can take over from the AI, and a broken Omnichat never breaks the chat.
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { OmnichatLiveChat } from "../src/omnichat";
import type { Env } from "../src/types";
import { createFakeD1 } from "./fakeD1";

let env: Env;
let db: ReturnType<typeof createFakeD1>["db"];
const ai = vi.fn();
const omnichat = { visitorMessage: vi.fn(), aiReply: vi.fn(), staffReplies: vi.fn(), rate: vi.fn() };

async function call(method: string, path: string, body?: unknown) {
  const res = await worker.fetch(
    new Request(`https://api.test${path}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }),
    env,
  );
  return { status: res.status, data: ((await res.json()) as { data?: any }).data };
}
const say = (message: string, sessionId?: string) => call("POST", "/api/chat/public", { message, sessionId, topic: "rusak" });

beforeEach(() => {
  const fake = createFakeD1(new URL("../migrations", import.meta.url).pathname);
  db = fake.db;
  ai.mockReset().mockResolvedValue({ choices: [{ message: { content: "Halo Kak" }, finish_reason: "stop" }], usage: {} });
  omnichat.visitorMessage.mockReset().mockResolvedValue({ handler: "ai" });
  omnichat.aiReply.mockReset().mockResolvedValue(undefined);
  omnichat.staffReplies.mockReset().mockResolvedValue({ handler: "ai", cursor: 0, messages: [] });
  env = { DB: fake.d1, ALLOWED_ORIGINS: "", AI: { run: ai }, CHAT_MONTHLY_BUDGET_USD: "3", OMNICHAT: omnichat as OmnichatLiveChat } as unknown as Env;
});

describe("Live Chat dengan Omnichat", () => {
  it("meneruskan pesan pengunjung dan jawaban AI", async () => {
    const r = await say("Barang saya rusak");
    expect(r.data.reply).toBe("Halo Kak");
    expect(omnichat.visitorMessage).toHaveBeenCalledWith(expect.objectContaining({ sessionId: r.data.sessionId, text: "Barang saya rusak", topic: "rusak" }));
    expect(omnichat.aiReply).toHaveBeenCalledWith(expect.objectContaining({ sessionId: r.data.sessionId, text: "Halo Kak", answered: true }));
  });

  it("tidak memanggil AI setelah CS mengambil alih", async () => {
    omnichat.visitorMessage.mockResolvedValue({ handler: "human" });
    const r = await say("Halo");
    expect(r.data).toMatchObject({ outcome: "human", reply: "", fallback: false });
    expect(ai).not.toHaveBeenCalled();
    expect(omnichat.aiReply).not.toHaveBeenCalled();
  });

  it("mengantar balasan CS ke widget dan menyimpannya sekali untuk konteks AI", async () => {
    const { sessionId } = (await say("Halo")).data;
    omnichat.staffReplies.mockResolvedValue({ handler: "human", cursor: 7, messages: [{ id: "s1", text: "Saya cek ya", at: "2026-12-25T10:00:00.000Z" }] });
    for (let i = 0; i < 2; i++) {
      expect((await call("GET", `/api/chat/public/${sessionId}/updates?after=0`)).data).toMatchObject({ handler: "human", cursor: 7, messages: [{ id: "s1" }] });
    }
    expect(db.prepare(`SELECT COUNT(*) AS n FROM chat_messages WHERE outcome = 'human'`).get()).toEqual({ n: 1 });
  });

  it("meneruskan nilai pelanggan, hanya 1 sampai 5 dan hanya bila diminta", async () => {
    const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    omnichat.rate.mockReset().mockResolvedValue(true);
    expect((await call("POST", `/api/chat/public/${id}/rating`, { score: 4 })).data).toEqual({ saved: true });
    expect(omnichat.rate).toHaveBeenCalledWith(id, 4);
    for (const score of [0, 6, 2.5, "5"]) expect((await call("POST", `/api/chat/public/${id}/rating`, { score })).status).toBe(400);
    omnichat.rate.mockResolvedValue(false);
    expect((await call("POST", `/api/chat/public/${id}/rating`, { score: 4 })).status).toBe(404);
  });

  it("menolak sesi yang tidak dikenal", async () => {
    expect((await call("GET", "/api/chat/public/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/updates")).status).toBe(404);
    expect(omnichat.staffReplies).not.toHaveBeenCalled();
  });

  it("tetap dijawab AI bila Omnichat mati atau belum dipasang", async () => {
    omnichat.visitorMessage.mockRejectedValue(new Error("down"));
    omnichat.aiReply.mockRejectedValue(new Error("down"));
    expect((await say("Halo")).data.reply).toBe("Halo Kak");
    env.OMNICHAT = undefined;
    const r = await say("Halo");
    expect(r.data.reply).toBe("Halo Kak");
    expect((await call("GET", `/api/chat/public/${r.data.sessionId}/updates`)).data).toEqual({ handler: "ai", cursor: 0, messages: [] });
  });
});
