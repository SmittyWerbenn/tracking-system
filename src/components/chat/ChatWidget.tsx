import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Bot, Check, Copy, MessageCircle, Minimize2, Plus, X } from "lucide-react";
import { api, ApiError } from "../../utils/apiClient";
import { useLanguage } from "../../store/LanguageContext";
import { useHelpContact } from "../../store/HelpContactContext";
import { normalizeWhatsApp } from "../../utils/whatsapp";

/** Chatbot AI (public widget / admin portal). Replies are rendered as plain text only (bold markers become
 * <strong> via React text nodes, never HTML). The AI provider key/binding lives only in the Worker.
 *
 * Three states: a floating "ask anything" bar at the bottom centre, a minimised round button, and a chat
 * panel that slides in from the right as soon as a question is sent (or the bar/button is opened).
 * Phones (below Tailwind `sm`) never show the bar: it covers content and cuts off its text, so they get the
 * round button, which opens the panel directly. */
type Channel = "public" | "admin";
interface Msg { role: "user" | "assistant"; content: string; fallback?: boolean; at?: string }
interface ChatReply { sessionId: string; reply: string; outcome: string; fallback: boolean; csWhatsapp: string | null }
type Mode = "bar" | "mini" | "panel";

const MAX_CHARS = 1000;
const storeKey = (c: Channel) => `gms-chat-${c}`;
const miniKey = (c: Channel) => `gms-chat-mini-${c}`;

function load(c: Channel): { sessionId: string | null; messages: Msg[]; wa: string | null } {
  try {
    const raw = sessionStorage.getItem(storeKey(c));
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return { sessionId: null, messages: [], wa: null };
}

const fmtTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "";

/** "**bold**" -> <strong>, everything else as text. */
function richText(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i} className="font-semibold text-slate-900">
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    ),
  );
}

/** GMS assistant avatar: navy/gold rounded square with a bot glyph. */
function Avatar({ size = "sm" }: { size?: "sm" | "launcher" | "lg" }) {
  const box =
    size === "lg"
      ? "h-20 w-20 rounded-[1.6rem]"
      : size === "launcher"
        ? "h-13 w-13 rounded-full sm:h-9 sm:w-9 sm:rounded-xl"
        : "h-7 w-7 rounded-lg";
  const icon = size === "lg" ? "size-10" : size === "launcher" ? "size-6.5 sm:size-5" : "size-4";
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-blue-700 via-blue-800 to-blue-950 text-amber-200 ring-1 ring-amber-300/40 ${box} ${
        size === "lg" ? "gms-chat-glow" : ""
      }`}
    >
      <Bot className={icon} strokeWidth={2.2} />
    </span>
  );
}

export function ChatWidget({ channel, className = "" }: { channel: Channel; className?: string }) {
  const { language } = useLanguage();
  const en = channel === "public" && language === "en";
  const L = en
    ? {
        title: "GMS Assistant",
        ask: "Ask anything about GMS Logistics",
        hi: "Hi! How can I help you today?",
        placeholder: "Ask GMS Assistant anything…",
        cs: "Contact CS (WhatsApp)",
        send: "Send",
        note: "AI can make mistakes. For certainty, contact CS.",
        thinking: "Thinking",
        minimize: "Minimise",
        close: "Close",
        newChat: "New chat",
        copy: "Copy",
        suggestions: ["Track my shipment (AWB)", "What services does GMS offer?", "How do I check shipping cost?"],
      }
    : {
        title: "Asisten GMS",
        ask: channel === "admin" ? "Tanya apa saja tentang data GMS" : "Tanya apa saja tentang GMS Logistics",
        hi: "Halo! Ada yang bisa saya bantu hari ini?",
        placeholder: "Tanya Asisten GMS apa saja…",
        cs: "Hubungi CS (WhatsApp)",
        send: "Kirim",
        note: "Jawaban AI bisa keliru. Untuk kepastian, hubungi CS.",
        thinking: "Sedang berpikir",
        minimize: "Kecilkan",
        close: "Tutup",
        newChat: "Chat baru",
        copy: "Salin",
        suggestions:
          channel === "admin"
            ? ["Berapa pengiriman yang masih aktif?", "Daftar armada yang tersedia", "Pengiriman yang sedang Hold"]
            : ["Lacak pengiriman saya (AWB)", "Layanan apa saja yang ada di GMS?", "Bagaimana cara cek ongkir?"],
      };

  const { helpWhatsAppNumber, contactPhone } = useHelpContact();
  const waNumber = helpWhatsAppNumber || normalizeWhatsApp(contactPhone ?? "") || "";
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(miniKey(channel)) === "1" ? "mini" : "bar"));
  const [state, setState] = useState(() => load(channel));
  const [input, setInput] = useState("");
  const [barInput, setBarInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelInputRef = useRef<HTMLTextAreaElement>(null);
  const open = mode === "panel";

  useEffect(() => {
    sessionStorage.setItem(storeKey(channel), JSON.stringify({ ...state, messages: state.messages.slice(-40) }));
  }, [channel, state]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [state.messages, busy, open]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => panelInputRef.current?.focus(), 320);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMode("bar");
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function minimise(mini: boolean) {
    localStorage.setItem(miniKey(channel), mini ? "1" : "0");
    setMode(mini ? "mini" : "bar");
  }

  /** Round button: opens the chat on phones (no bar there), restores the bar on larger screens. */
  function openLauncher() {
    if (window.matchMedia("(min-width: 40rem)").matches) minimise(false);
    else setMode("panel");
  }

  async function ask(raw: string) {
    const text = raw.trim().slice(0, MAX_CHARS);
    if (!text || busy) return;
    setMode("panel");
    setError(null);
    const at = new Date().toISOString();
    setState((s) => ({ ...s, messages: [...s.messages, { role: "user", content: text, at }] }));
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
        messages: [...s.messages, { role: "assistant", content: r.reply, fallback: r.fallback, at: new Date().toISOString() }],
      }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : en ? "Failed to send." : "Gagal mengirim pesan.");
    } finally {
      setBusy(false);
    }
  }

  function sendPanel(e: FormEvent) {
    e.preventDefault();
    const text = input;
    setInput("");
    void ask(text);
  }

  function sendBar(e: FormEvent) {
    e.preventDefault();
    const text = barInput;
    if (!text.trim()) {
      setMode("panel");
      return;
    }
    setBarInput("");
    void ask(text);
  }

  function newChat() {
    setState({ sessionId: null, messages: [], wa: state.wa });
    setError(null);
    panelInputRef.current?.focus();
  }

  async function copy(i: number, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(i);
      window.setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500);
    } catch {
      /* ignore */
    }
  }

  const wa = state.wa ?? (waNumber ? `https://wa.me/${waNumber}` : null);
  const csButton = wa ? (
    <a
      href={wa}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
    >
      <MessageCircle size={14} /> {L.cs}
    </a>
  ) : null;

  const enterSubmits = (e: ReactKeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
    }
  };
  const empty = state.messages.length === 0;

  return (
    <>
      {/* 1. Floating "ask anything" bar (bottom centre, not on phones). */}
      <form
        onSubmit={sendBar}
        data-testid="chat-bar"
        aria-hidden={mode !== "bar"}
        inert={mode !== "bar"}
        className={`no-print fixed inset-x-3 bottom-5 z-40 mx-auto hidden max-w-[30rem] items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 p-2 pl-2.5 shadow-[0_8px_30px_rgba(6,29,56,0.18)] backdrop-blur transition-all duration-300 ease-out focus-within:border-blue-300 focus-within:ring-4 focus-within:ring-blue-100 sm:flex ${
          mode === "bar" ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-6 scale-95 opacity-0"
        } ${className}`}
      >
        <button type="button" onClick={() => setMode("panel")} aria-label={L.title} className="shrink-0">
          <Avatar size="sm" />
        </button>
        <input
          value={barInput}
          onChange={(e) => setBarInput(e.target.value.slice(0, MAX_CHARS))}
          onKeyDown={enterSubmits}
          placeholder={L.ask}
          aria-label={L.ask}
          data-testid="chat-bar-input"
          className="min-w-0 flex-1 bg-transparent px-1 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
        />
        <button
          type="submit"
          aria-label={L.send}
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
            barInput.trim() ? "bg-blue-900 text-white hover:bg-blue-800" : "bg-slate-100 text-slate-400"
          }`}
        >
          <ArrowUp size={16} />
        </button>
        <span className="h-5 w-px bg-slate-200" />
        <button
          type="button"
          onClick={() => minimise(true)}
          aria-label={L.minimize}
          title={L.minimize}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
        >
          <Minimize2 size={16} />
        </button>
      </form>

      {/* 2. Round button (bottom right): minimised state, and the default on phones. */}
      <button
        type="button"
        onClick={openLauncher}
        aria-label={L.ask}
        title={L.ask}
        data-testid="chat-launcher"
        className={`no-print fixed bottom-4 right-4 z-40 rounded-full shadow-lg transition-all duration-300 hover:scale-105 sm:bottom-5 sm:right-5 sm:rounded-2xl ${
          mode === "panel"
            ? "invisible scale-50 opacity-0"
            : mode === "bar"
              ? "sm:invisible sm:scale-50 sm:opacity-0"
              : ""
        }`}
      >
        <Avatar size="launcher" />
      </button>

      {/* 3. Chat panel (slides in from the right). */}
      <div
        role="dialog"
        aria-label={L.title}
        aria-hidden={!open}
        inert={!open}
        data-testid="chat-panel"
        className={`no-print fixed inset-0 z-50 flex flex-col overflow-hidden bg-white shadow-2xl transition-all duration-300 ease-out sm:inset-auto sm:bottom-4 sm:right-4 sm:top-4 sm:w-[25rem] sm:rounded-2xl sm:border sm:border-slate-200 ${
          open ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-[110%] opacity-0"
        }`}
      >
        <div className="flex items-center justify-between px-3 pb-2 pt-3">
          <button
            type="button"
            onClick={newChat}
            aria-label={L.newChat}
            title={L.newChat}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <Plus size={17} />
          </button>
          <div className={`flex flex-col items-center gap-1 transition-opacity duration-300 ${empty ? "opacity-0" : "opacity-100"}`}>
            <Avatar size="sm" />
            <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600">{L.title}</span>
          </div>
          <button
            type="button"
            onClick={() => setMode("bar")}
            aria-label={L.close}
            title={L.close}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <X size={17} />
          </button>
        </div>

        <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 pb-4 text-sm">
          {empty ? (
            <div className="gms-chat-in flex h-full flex-col items-center justify-center pb-6 text-center">
              <Avatar size="lg" />
              <p className="mt-5 max-w-[16rem] text-2xl font-medium leading-snug text-slate-900">{L.hi}</p>
              <div className="mt-6 w-full divide-y divide-slate-200 rounded-2xl bg-slate-50 px-4 text-left">
                {L.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void ask(s)}
                    className="flex w-full items-center gap-2.5 py-3 text-sm text-slate-700 hover:text-blue-900"
                  >
                    <ArrowUp size={14} className="rotate-45 text-amber-600" /> {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            state.messages.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="gms-chat-in flex flex-col items-end">
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-blue-50 px-3.5 py-2 text-blue-950">
                    {m.content}
                  </div>
                  {m.at && <span className="mt-1 text-[11px] text-slate-400">{fmtTime(m.at)}</span>}
                </div>
              ) : (
                <div key={i} data-testid="chat-bot-msg" className="gms-chat-in">
                  <div className="whitespace-pre-wrap break-words leading-relaxed text-slate-700">{richText(m.content)}</div>
                  {m.fallback && <div>{csButton}</div>}
                  <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-400">
                    <button
                      type="button"
                      onClick={() => void copy(i, m.content)}
                      aria-label={L.copy}
                      title={L.copy}
                      className="rounded p-1 hover:bg-slate-100 hover:text-slate-600"
                    >
                      {copied === i ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                    {fmtTime(m.at)}
                  </div>
                </div>
              ),
            )
          )}
          {busy && (
            <div className="gms-chat-in flex items-center gap-1 text-sm text-slate-500">
              {L.thinking}
              <span className="gms-chat-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        </div>

        <form onSubmit={sendPanel} className="px-3 pb-2">
          <div className="relative rounded-2xl border border-slate-300 bg-white transition-shadow focus-within:border-blue-400 focus-within:ring-4 focus-within:ring-blue-100">
            <textarea
              ref={panelInputRef}
              value={input}
              onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
              onKeyDown={enterSubmits}
              rows={2}
              maxLength={MAX_CHARS}
              placeholder={L.placeholder}
              aria-label={L.placeholder}
              className="block max-h-32 min-h-[4.5rem] w-full resize-none rounded-2xl bg-transparent px-3.5 py-3 pr-12 text-base text-slate-800 sm:text-sm placeholder:text-slate-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label={L.send}
              className="absolute bottom-2.5 right-2.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-blue-900 text-white transition-colors hover:bg-blue-800 disabled:bg-slate-100 disabled:text-slate-400"
            >
              <ArrowUp size={16} />
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-center gap-2 text-center text-[11px] text-slate-400">
            <span>{L.note}</span>
            {wa ? (
              <a href={wa} target="_blank" rel="noopener noreferrer" className="shrink-0 font-medium text-emerald-700 hover:underline">
                {L.cs}
              </a>
            ) : null}
          </div>
        </form>
      </div>
    </>
  );
}
