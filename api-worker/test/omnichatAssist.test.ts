// Help for CS in Omnichat: drafts, summaries, mood, voice notes and photos.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { router } from "../src/index";
import type { Env } from "../src/types";
import { draftReply, MAX_MEDIA_BYTES, readMedia, readMood, summarize, weeklyInsight } from "../src/omnichatAssist";
import { createFakeD1 } from "./fakeD1";

type AiInput = { messages: { role: string; content: any }[]; tools?: { function: { name: string } }[]; audio?: string };
let env: Env;
let run: ReturnType<typeof vi.fn>;
let db: D1Database;
const ID = "conversation-0000001";
const say = (content: string) => ({ choices: [{ message: { content } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
const input = (n = 0) => run.mock.calls[n][1] as AiInput;
const bytes = (n = 4) => new Uint8Array(n).fill(65).buffer as ArrayBuffer;
const photo = () => readMedia(env, { conversationId: ID, kind: "image", data: bytes(), mime: "image/jpeg" });
const spent = async () => (await db.prepare(`SELECT cost_micro_usd AS c FROM chat_usage`).first<{ c: number }>())?.c ?? 0;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  run = vi.fn(async () => say("Siap, Kak."));
  db = createFakeD1(new URL("../migrations", import.meta.url).pathname).d1 as unknown as D1Database;
  env = { DB: db, AI: { run }, CHAT_ENABLED: "true", CHAT_MONTHLY_BUDGET_USD: "3" } as unknown as Env;
});

describe("omnichat assist", () => {
  it("drafts as a CS member, with the points already typed and GMS data tools", async () => {
    const q = { conversationId: ID, turns: [{ role: "user" as const, content: "barang saya mana?" }], hint: "masih di Jambi" };
    expect(await draftReply(env, router, q)).toEqual({ text: "Siap, Kak.", outcome: "ok" });
    const system = input().messages[0].content as string;
    expect(system).toContain("Khusus draf");
    expect(system).toContain("masih di Jambi");
    expect(system).not.toContain("tombol WhatsApp di bawah");
    expect(input().tools?.map((t) => t.function.name)).toContain("lacak_awb");
    expect(input().tools?.map((t) => t.function.name)).not.toContain("teruskan_ke_cs");
    await draftReply(env, router, { ...q, turns: [...q.turns, { role: "assistant", content: "sebentar" }] });
    expect(input(1).messages.at(-1)?.role).toBe("user");
  });
  it("summarises and reads the mood", async () => {
    run.mockResolvedValueOnce(say("Masalah: **telat**"));
    expect((await summarize(env, { conversationId: ID, transcript: "Pelanggan: telat" })).text).toBe("Masalah: telat");
    run.mockResolvedValueOnce(say("Keluhan utama: telat"));
    expect((await weeklyInsight(env, { conversationId: "weekly-report-2027-01-04", transcript: "1. telat" })).text).toBe("Keluhan utama: telat");
    run.mockResolvedValueOnce(say("KESAL"));
    expect((await readMood(env, { conversationId: ID, transcript: "parah" })).text).toBe("upset");
    run.mockResolvedValueOnce(say("Biasa."));
    expect((await readMood(env, { conversationId: ID, transcript: "oke" })).text).toBe("calm");
    run.mockResolvedValueOnce(say("hmm"));
    expect((await readMood(env, { conversationId: ID, transcript: "oke" })).outcome).toBe("error");
    expect(await spent()).toBeGreaterThan(0);
    run.mockResolvedValueOnce(say(""));
    expect(await summarize(env, { conversationId: ID, transcript: "a" })).toEqual({ text: "", outcome: "error" });
    // The model reasons before answering, so a tight limit would leave every answer empty.
    for (const [, sent] of run.mock.calls) expect(sent.max_tokens).toBeGreaterThanOrEqual(1024);
  });
  it("turns a voice note into text and counts its cost", async () => {
    run.mockResolvedValueOnce({ text: " paket saya sampai mana ", transcription_info: { duration: 60 } });
    expect(await readMedia(env, { conversationId: ID, kind: "audio", data: bytes(), mime: "" })).toEqual({ text: "paket saya sampai mana", outcome: "ok" });
    expect(input().audio).toBe("QUFBQQ==");
    expect(await spent()).toBe(513);
  });
  it("tells real AWB numbers from misread ones", async () => {
    await db.prepare(
      `INSERT INTO shipments (awb, tanggal_dibuat, jam_dibuat, status, pengirim_nama, pengirim_telepon, pengirim_email, penerima_nama, penerima_telepon, penerima_email,
         alamat_asal, kota_asal, alamat_tujuan, kota_tujuan, layanan, berat_kg, jumlah_koli, created_at, updated_at)
       VALUES ('TATA0001', '2026-12-20', '10:00', 'Transit', 'A', '0811', 'a@x.id', 'B', '0812', 'b@x.id', 'Jl A', 'Jakarta', 'Jl B', 'Bandung', 'FTL', 1, 1, 'x', 'x')`,
    ).run();
    run.mockResolvedValueOnce(say('```json\n{"awb":["tata7kx3m9qpr2h","TATA 0001","TATA"],"isi":"Resi GMS."}\n```'));
    expect((await photo()).text).toBe("Resi GMS. nomor yang terbaca TATA7KX3M9QPR2H, tidak ketemu di sistem. AWB TATA0001");
    expect(input().messages[1].content[1].image_url.url).toBe("data:image/jpeg;base64,QUFBQQ==");
    run.mockResolvedValueOnce(say("bukan json"));
    expect((await photo()).outcome).toBe("error");
  });
  it("stops at the budget, at the limits, and when switched off", async () => {
    expect((await readMedia(env, { conversationId: ID, kind: "image", data: bytes(MAX_MEDIA_BYTES + 1), mime: "image/jpeg" })).outcome).toBe("limit");
    for (let i = 0; i < 20; i++) await summarize(env, { conversationId: ID, transcript: "a" });
    expect((await summarize(env, { conversationId: ID, transcript: "a" })).outcome).toBe("limit");
    run.mockClear();
    await db.prepare(`UPDATE chat_usage SET cost_micro_usd = 3000000`).run();
    expect((await photo()).outcome).toBe("budget");
    expect((await readMood({ ...env, CHAT_ENABLED: "false" } as Env, { conversationId: ID, transcript: "a" })).outcome).toBe("disabled");
    expect(run).not.toHaveBeenCalled();
  });
});
