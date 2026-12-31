import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowUp, Bot, Check, Copy, MessageCircle, MessageCircleMore, Minimize2, Plus, Star, X } from "lucide-react";
import { api, ApiError } from "../../utils/apiClient";
import { useLanguage } from "../../store/LanguageContext";
import { useHelpContact } from "../../store/HelpContactContext";
import { normalizeWhatsApp } from "../../utils/whatsapp";
import { CHAT_TOPICS, DEFAULT_TOPIC } from "./topics";

/** Chatbot AI (public widget / admin portal). Replies are rendered as plain text only (bold markers become
 * <strong> via React text nodes, never HTML). The AI provider key/binding lives only in the Worker.
 *
 * Three states: a floating "ask anything" bar at the bottom centre, a minimised round button, and a chat
 * panel that slides in from the right as soon as a question is sent (or the bar/button is opened).
 * Phones (below Tailwind `sm`) never show the bar: it covers content and cuts off its text, so they get the
 * round button, which opens the panel directly.
 *
 * On the public site the panel is a "Live Chat": a list of topics, each with its own conversation. The admin
 * portal keeps a single conversation. */
type Channel = "public" | "admin";
interface Msg { role: "user" | "assistant"; content: string; fallback?: boolean; at?: string; /** Written by CS (Omnichat), with its message id. */ staffId?: string }
interface StaffUpdate { handler: "ai" | "human"; cursor: number; messages: { id: string; text: string; at: string }[]; survey?: boolean }
interface ChatReply { sessionId: string; reply: string; outcome: string; fallback: boolean; csWhatsapp: string | null }
type Mode = "bar" | "mini" | "panel";

const MAX_CHARS = 1000;
const miniKey = (c: Channel) => `gms-chat-mini-${c}`;
/** The admin portal has one conversation, stored under this key. */
const ADMIN_THREAD = "admin";
/** How often an open conversation asks for CS replies: while CS is answering, and otherwise. */
const POLL_HUMAN_MS = 6_000;
const POLL_AI_MS = 15_000;
/** Topic previews need to outlive the tab; conversations idle for longer than this are dropped. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

interface Thread {
  sessionId: string | null;
  messages: Msg[];
  wa: string | null;
  /** CS has taken over from the AI. */
  human?: boolean;
  /** Last CS reply already received. */
  cursor?: number;
  /** CS finished this conversation: "ask" for a rating, then "thanks". */
  survey?: "ask" | "thanks";
}
type Threads = Record<string, Thread>;
const EMPTY: Thread = { sessionId: null, messages: [], wa: null };

const ADMIN_STORE = "gms-chat-admin";
const PUBLIC_STORE = "gms-livechat-public";

function load(c: Channel): Threads {
  try {
    if (c === "admin") {
      const raw = sessionStorage.getItem(ADMIN_STORE);
      return raw ? { [ADMIN_THREAD]: JSON.parse(raw) as Thread } : {};
    }
    const all = JSON.parse(localStorage.getItem(PUBLIC_STORE) ?? "{}") as Threads;
    const fresh = Object.entries(all).filter(([, t]) => {
      const at = t.messages.at(-1)?.at;
      return at && Date.now() - new Date(at).getTime() < KEEP_MS;
    });
    return Object.fromEntries(fresh);
  } catch {
    return {};
  }
}

function save(c: Channel, threads: Threads) {
  const trimmed = Object.fromEntries(Object.entries(threads).map(([k, t]) => [k, { ...t, messages: t.messages.slice(-40) }]));
  try {
    if (c === "admin") sessionStorage.setItem(ADMIN_STORE, JSON.stringify(trimmed[ADMIN_THREAD] ?? EMPTY));
    else localStorage.setItem(PUBLIC_STORE, JSON.stringify(trimmed));
  } catch {
    /* storage full or blocked: the chat still works for this page view */
  }
}

const fmtTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) : "";

/** Topic list timestamp: the time for today, otherwise the date. */
function fmtWhen(iso: string | undefined, en: boolean): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return fmtTime(iso);
  return d.toLocaleDateString(en ? "en-GB" : "id-ID", { day: "numeric", month: "short" });
}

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

/** Navy/gold rounded square: a chat bubble for the public Live Chat, a bot glyph for the admin assistant. */
function Avatar({ live, size = "sm" }: { live: boolean; size?: "sm" | "launcher" | "lg" }) {
  const Icon = live ? MessageCircleMore : Bot;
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
      <Icon className={icon} strokeWidth={2.2} />
    </span>
  );
}

export function ChatWidget({ channel, className = "" }: { channel: Channel; className?: string }) {
  const { language } = useLanguage();
  const live = channel === "public";
  const en = live && language === "en";
  const L = en
    ? {
        title: "Live Chat",
        always: "CS responds 24 hours via live chat",
        alwaysShort: "Responds 24 hours",
        back: "Back to topics",
        ask: "Ask anything about GMS Logistics",
        hi: "Hi! How can I help you today?",
        placeholder: "Type your message…",
        cs: "Contact CS (WhatsApp)",
        send: "Send",
        note: "Answers can be wrong. Urgent case?",
        thinking: "Typing",
        minimize: "Minimise",
        close: "Close",
        newChat: "New chat",
        staff: "CS team",
        waiting: "Your message is with our CS team. They will reply here.",
        copy: "Copy",
        rate: "How was our help?",
        rateScore: (n: number) => `${n} out of 5`,
        rated: "Thank you for the rating!",
        suggestions: [] as string[],
      }
    : {
        title: live ? "Live Chat" : "Asisten GMS",
        always: "CS akan merespons 24 jam via live chat",
        alwaysShort: "Merespons 24 jam",
        back: "Kembali ke daftar topik",
        ask: channel === "admin" ? "Tanya apa saja tentang data GMS" : "Tanya apa saja tentang GMS Logistics",
        hi: "Halo! Ada yang bisa saya bantu hari ini?",
        placeholder: live ? "Tulis pesan, Kak…" : "Tanya Asisten GMS apa saja…",
        cs: "Hubungi CS (WhatsApp)",
        send: "Kirim",
        note: live ? "Jawaban bisa keliru. Ada kasus urgent?" : "Jawaban AI bisa keliru. Untuk kepastian, hubungi CS.",
        thinking: live ? "Sedang mengetik" : "Sedang berpikir",
        minimize: "Kecilkan",
        close: "Tutup",
        newChat: "Chat baru",
        staff: "Tim CS",
        waiting: "Pesan Kakak sudah diterima tim CS. Balasannya muncul di sini, ya.",
        copy: "Salin",
        rate: "Gimana bantuan tim kami, Kak?",
        rateScore: (n: number) => `Nilai ${n} dari 5`,
        rated: "Makasih penilaiannya, Kak!",
        suggestions: ["Berapa pengiriman yang masih aktif?", "Daftar armada yang tersedia", "Pengiriman yang sedang Hold"],
      };

  const { helpWhatsAppNumber, contactPhone } = useHelpContact();
  const waNumber = helpWhatsAppNumber || normalizeWhatsApp(contactPhone ?? "") || "";
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(miniKey(channel)) === "1" ? "mini" : "bar"));
  const [threads, setThreads] = useState(() => load(channel));
  /** Open conversation; null = the public topic list. */
  const [active, setActive] = useState<string | null>(live ? null : ADMIN_THREAD);
  const [input, setInput] = useState("");
  const [barInput, setBarInput] = useState("");
  /** Conversation waiting for a reply; one at a time. */
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ thread: string; text: string } | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelInputRef = useRef<HTMLTextAreaElement>(null);
  const open = mode === "panel";
  const state = (active && threads[active]) || EMPTY;
  const topic = live ? CHAT_TOPICS.find((x) => x.key === active) : undefined;
  const topicText = topic && (en ? topic.en : topic.id);

  const update = (key: string, fn: (t: Thread) => Thread) => setThreads((all) => ({ ...all, [key]: fn(all[key] ?? EMPTY) }));

  useEffect(() => {
    save(channel, threads);
  }, [channel, threads]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [state.messages, busy, open, active]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => panelInputRef.current?.focus(), 320);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMode("bar");
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, active]);

  const pollId = live && open ? state.sessionId : null;
  const cursor = state.cursor ?? 0;
  useEffect(() => {
    if (!pollId || !active) return;
    let stopped = false;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await api.get<StaffUpdate>(`/api/chat/public/${pollId}/updates?after=${cursor}`, { auth: false });
        if (stopped) return;
        setThreads((all) => {
          const t = all[active];
          if (!t || t.sessionId !== pollId) return all;
          const human = r.handler === "human";
          const fresh = r.messages.filter((m) => !t.messages.some((x) => x.staffId === m.id));
          const survey = r.survey ? ("ask" as const) : t.survey === "thanks" ? t.survey : undefined;
          if (!fresh.length && human === !!t.human && r.cursor === (t.cursor ?? 0) && survey === t.survey) return all;
          return {
            ...all,
            [active]: {
              ...t,
              human,
              survey,
              cursor: r.cursor,
              messages: [...t.messages, ...fresh.map((m): Msg => ({ role: "assistant", content: m.text, at: m.at, staffId: m.id }))],
            },
          };
        });
      } catch {
        /* the next round tries again */
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), state.human ? POLL_HUMAN_MS : POLL_AI_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [pollId, active, cursor, state.human]);

  function minimise(mini: boolean) {
    localStorage.setItem(miniKey(channel), mini ? "1" : "0");
    setMode(mini ? "mini" : "bar");
  }

  /** Round button: opens the chat on phones (no bar there), restores the bar on larger screens. */
  function openLauncher() {
    if (window.matchMedia("(min-width: 40rem)").matches) minimise(false);
    else setMode("panel");
  }

  async function ask(raw: string, key: string) {
    const text = raw.trim().slice(0, MAX_CHARS);
    if (!text || busy) return;
    setMode("panel");
    setActive(key);
    setError(null);
    const at = new Date().toISOString();
    const sessionId = threads[key]?.sessionId;
    update(key, (s) => ({ ...s, survey: undefined, messages: [...s.messages, { role: "user", content: text, at }] }));
    setBusy(key);
    try {
      const r = await api.post<ChatReply>(
        `/api/chat/${channel}`,
        { message: text, ...(sessionId ? { sessionId } : {}), ...(live ? { topic: key } : {}) },
        { auth: channel === "admin" },
      );
      update(key, (s) => ({
        ...s,
        sessionId: r.sessionId,
        wa: r.csWhatsapp ?? s.wa,
        human: r.outcome === "human",
        messages: r.outcome === "human" ? s.messages : [...s.messages, { role: "assistant", content: r.reply, fallback: r.fallback, at: new Date().toISOString() }],
      }));
    } catch (err) {
      setError({ thread: key, text: err instanceof ApiError ? err.message : en ? "Failed to send." : "Gagal mengirim pesan." });
    } finally {
      setBusy(null);
    }
  }

  async function rate(score: number) {
    const id = state.sessionId;
    if (!active || !id) return;
    update(active, (s) => ({ ...s, survey: "thanks" }));
    try {
      await api.post(`/api/chat/public/${id}/rating`, { score }, { auth: false });
    } catch {
      /* the next poll asks again if it was not saved */
    }
  }

  function sendPanel(e: FormEvent) {
    e.preventDefault();
    if (!active || busy) return;
    const text = input;
    setInput("");
    void ask(text, active);
  }

  function sendBar(e: FormEvent) {
    e.preventDefault();
    const text = barInput;
    // Still waiting for a reply: open the panel and keep what was typed.
    if (!text.trim() || busy) {
      setMode("panel");
      return;
    }
    setBarInput("");
    void ask(text, live ? DEFAULT_TOPIC : ADMIN_THREAD);
  }

  function newChat() {
    if (!active) return;
    update(active, (s) => ({ ...EMPTY, wa: s.wa }));
    setError(null);
    panelInputRef.current?.focus();
  }

  function openTopic(key: string | null) {
    setActive(key);
    setInput("");
    setError(null);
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
  const liveHeaderButton =
    "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15 disabled:opacity-40";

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
          <Avatar live={live} size="sm" />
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
        <Avatar live={live} size="launcher" />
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
        {live ? (
          <div className="flex items-center gap-2 bg-gradient-to-r from-blue-950 via-blue-900 to-blue-800 px-3 py-3 text-white">
            {topicText ? (
              <button type="button" onClick={() => openTopic(null)} aria-label={L.back} title={L.back} className={liveHeaderButton}>
                <ArrowLeft size={19} />
              </button>
            ) : (
              <Avatar live={live} size="sm" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold leading-tight">{topicText?.title ?? L.title}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-blue-100">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" aria-hidden /> {topic ? L.alwaysShort : L.always}
              </p>
            </div>
            {topic && !empty && (
              <button
                type="button"
                onClick={newChat}
                disabled={busy === active}
                aria-label={L.newChat}
                title={L.newChat}
                className={liveHeaderButton}
              >
                <Plus size={19} />
              </button>
            )}
            <button type="button" onClick={() => setMode("bar")} aria-label={L.close} title={L.close} className={liveHeaderButton}>
              <X size={19} />
            </button>
          </div>
        ) : (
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
              <Avatar live={live} size="sm" />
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
        )}

        {live && !topic ? (
          <ul data-testid="chat-topics" className="flex-1 divide-y divide-slate-200 overflow-y-auto">
            {CHAT_TOPICS.map(({ key, icon: Icon, ...text }) => {
              const tx = en ? text.en : text.id;
              const last = threads[key]?.messages.at(-1);
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => openTopic(key)}
                    className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left hover:bg-slate-50 focus-visible:bg-blue-50 focus-visible:outline-none"
                  >
                    <Icon size={30} strokeWidth={1.9} className="shrink-0 text-blue-800" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[15px] font-semibold text-slate-900">{tx.title}</span>
                        <span className="shrink-0 text-xs text-slate-500">{fmtWhen(last?.at, en)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-slate-500">
                        {(last?.content ?? tx.greeting).replace(/\*\*/g, "").replace(/\s+/g, " ")}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <>
        <div ref={listRef} className={`flex-1 space-y-4 overflow-y-auto px-4 pb-4 text-sm ${live ? "pt-4" : ""}`}>
          {topicText && (
            <div data-testid="chat-greeting" className="gms-chat-in whitespace-pre-wrap leading-relaxed text-slate-700">
              {topicText.greeting}
            </div>
          )}
          {topicText && empty && (
            <div className="flex flex-wrap gap-2">
              {topicText.suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={!!busy}
                  onClick={() => void ask(s, active!)}
                  className="rounded-full border border-blue-200 bg-blue-50 px-3 py-2 text-left text-sm text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {empty && !live ? (
            <div className="gms-chat-in flex h-full flex-col items-center justify-center pb-6 text-center">
              <Avatar live={live} size="lg" />
              <p className="mt-5 max-w-[16rem] text-2xl font-medium leading-snug text-slate-900">{L.hi}</p>
              <div className="mt-6 w-full divide-y divide-slate-200 rounded-2xl bg-slate-50 px-4 text-left">
                {L.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void ask(s, ADMIN_THREAD)}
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
                  {m.staffId && <p className="mb-0.5 text-xs font-semibold text-blue-800">{L.staff}</p>}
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
          {state.human && state.messages.at(-1)?.role === "user" && busy !== active && (
            <p data-testid="chat-waiting" className="gms-chat-in text-sm text-slate-500">{L.waiting}</p>
          )}
          {state.survey === "ask" && busy !== active && (
            <div data-testid="chat-rating" role="group" aria-label={L.rate} className="gms-chat-in rounded-2xl bg-slate-50 px-4 py-3 text-center">
              <p className="text-sm font-medium text-slate-800">{L.rate}</p>
              <div className="mt-1.5 flex justify-center">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => void rate(n)}
                    aria-label={L.rateScore(n)}
                    title={L.rateScore(n)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-full text-amber-500 hover:bg-amber-100 hover:text-amber-600"
                  >
                    <Star size={24} aria-hidden />
                  </button>
                ))}
              </div>
            </div>
          )}
          {state.survey === "thanks" && <p className="gms-chat-in text-center text-sm text-slate-500">{L.rated}</p>}
          {busy && busy === active && !state.human && (
            <div className="gms-chat-in flex items-center gap-1 text-sm text-slate-500">
              {L.thinking}
              <span className="gms-chat-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
          {error && error.thread === active && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error.text}</div>}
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
              disabled={!!busy || !input.trim()}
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
          </>
        )}
      </div>
    </>
  );
}
