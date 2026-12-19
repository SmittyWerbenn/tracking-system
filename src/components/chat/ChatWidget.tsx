import { useEffect, useRef, useState, type FormEvent } from "react";
import { Bot, MessageCircle, Send, X } from "lucide-react";
import { api, ApiError } from "../../utils/apiClient";
import { useLanguage } from "../../store/LanguageContext";
import { useHelpContact } from "../../store/HelpContactContext";
import { normalizeWhatsApp } from "../../utils/whatsapp";

/** Chatbot AI (public widget / admin portal). Replies are rendered as plain text only, never HTML.
 * The Claude API key lives only in the Worker; this talks to /api/chat/{public|admin}. */
type Channel = "public" | "admin";
interface Msg { role: "user" | "assistant"; content: string; fallback?: boolean }
interface ChatReply { sessionId: string; reply: string; outcome: string; fallback: boolean; csWhatsapp: string | null }

const MAX_CHARS = 1000;
const storeKey = (c: Channel) => `gms-chat-${c}`;

function load(c: Channel): { sessionId: string | null; messages: Msg[]; wa: string | null } {
  try {
    const raw = sessionStorage.getItem(storeKey(c));
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return { sessionId: null, messages: [], wa: null };
}

export function ChatWidget({ channel, className = "" }: { channel: Channel; className?: string }) {
  const { language } = useLanguage();
  const en = channel === "public" && language === "en";
  const L = en
    ? { title: "GMS Assistant", open: "Chat with GMS Assistant", hello: "Hi! I can help you track an AWB, estimate shipping cost, and answer questions about GMS Logistics services.", placeholder: "Type your question…", cs: "Contact CS (WhatsApp)", send: "Send", note: "AI answers may be inaccurate. For certainty, contact CS.", thinking: "Typing…" }
    : { title: "Asisten GMS", open: "Chat dengan Asisten GMS", hello: channel === "admin" ? "Halo! Saya bisa membantu menjelaskan data GMS sesuai hak akses Anda: pengiriman, armada, client, mitra, layanan, tarif, hari libur, dan feedback." : "Halo! Saya bisa bantu lacak AWB, cek ongkir, dan menjawab pertanyaan seputar layanan GMS Logistics.", placeholder: "Tulis pertanyaan…", cs: "Hubungi CS (WhatsApp)", send: "Kirim", note: "Jawaban AI bisa keliru. Untuk kepastian, hubungi CS.", thinking: "Mengetik…" };

  const { helpWhatsAppNumber, contactPhone } = useHelpContact();
  const waNumber = helpWhatsAppNumber || normalizeWhatsApp(contactPhone ?? "") || "";
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(() => load(channel));
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sessionStorage.setItem(storeKey(channel), JSON.stringify({ ...state, messages: state.messages.slice(-40) }));
  }, [channel, state]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [state.messages, busy, open]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setError(null);
    setState((s) => ({ ...s, messages: [...s.messages, { role: "user", content: text }] }));
    setBusy(true);
    try {
      const r = await api.post<ChatReply>(
        `/api/chat/${channel}`,
        { message: text, ...(state.sessionId ? { sessionId: state.sessionId } : {}) },
        { auth: channel === "admin" },
      );
      setState((s) => ({
        sessionId: r.sessionId,
        wa: r.csWhatsapp ?? s.wa,
        messages: [...s.messages, { role: "assistant", content: r.reply, fallback: r.fallback }],
      }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : en ? "Failed to send." : "Gagal mengirim pesan.");
    } finally {
      setBusy(false);
    }
  }

  const wa = state.wa ?? (waNumber ? `https://wa.me/${waNumber}` : null);
  const csButton = (wa: string | null) =>
    wa ? (
      <a
        href={wa}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
      >
        <MessageCircle size={14} /> {L.cs}
      </a>
    ) : null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={L.open}
        title={L.open}
        data-testid="chat-launcher"
        className={`no-print fixed bottom-5 right-5 z-40 inline-flex h-14 w-14 items-center justify-center rounded-full bg-blue-900 text-white shadow-lg hover:bg-blue-800 ${className}`}
      >
        <Bot size={26} />
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label={L.title}
      data-testid="chat-panel"
      className="no-print fixed inset-x-2 bottom-2 z-50 flex h-[min(36rem,calc(100dvh-1rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-96"
    >
      <div className="flex items-center justify-between bg-blue-900 px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Bot size={20} />
          <p className="text-sm font-semibold">{L.title}</p>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Tutup" className="rounded p-1 hover:bg-blue-800">
          <X size={18} />
        </button>
      </div>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-3 text-sm">
        <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-white px-3 py-2 text-slate-700 shadow-sm">{L.hello}</div>
        {state.messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="mr-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tl-sm bg-blue-100 px-3 py-2 text-blue-950">
              {m.content}
            </div>
          ) : (
            <div key={i} data-testid="chat-bot-msg" className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-white px-3 py-2 text-slate-700 shadow-sm">
              {m.content}
              {m.fallback && <div>{csButton(wa)}</div>}
            </div>
          ),
        )}
        {busy && <div className="ml-auto w-fit rounded-2xl bg-white px-3 py-2 text-xs text-slate-400 shadow-sm">{L.thinking}</div>}
        {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      </div>

      <form onSubmit={send} className="border-t border-slate-200 p-2">
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            rows={1}
            maxLength={MAX_CHARS}
            placeholder={L.placeholder}
            aria-label={L.placeholder}
            className="max-h-28 min-h-[2.5rem] flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-700 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label={L.send}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 disabled:opacity-40"
          >
            <Send size={16} />
          </button>
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
          <span>{L.note}</span>
          {wa ? (
            <a href={wa} target="_blank" rel="noopener noreferrer" className="shrink-0 font-medium text-emerald-700 hover:underline">
              {L.cs}
            </a>
          ) : null}
        </div>
      </form>
    </div>
  );
}
