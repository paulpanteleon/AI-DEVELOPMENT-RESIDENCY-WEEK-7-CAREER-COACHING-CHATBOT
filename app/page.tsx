"use client";

import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// One occupation, as returned by the chat API and shown as a card.
type CareerCard = {
  onet_soc_code: string;
  title: string;
  job_zone: number | null;
  job_zone_label: string | null;
  top_skills: string[];
  top_interest: string | null;
  related_count: number | null;
};

type ChatMessage = { role: "user" | "assistant"; content: string; cards?: CareerCard[] };

// A conversation. History is kept in memory for now — switching and starting chats works within a
// session; persistence (localStorage or Supabase) is a later step, so chats reset on reload.
type Session = { id: string; title: string; messages: ChatMessage[]; savedCodes: string[]; updatedAt: number };

const ACCESS_CODE_KEY = "cc_access_code";

const STARTERS = [
  "I like working with my hands and being outdoors. What careers might fit?",
  "I'm good at math and enjoy solving problems. What careers could I explore?",
  "What does it take to become an electrician?",
  "What's the difference between a nurse practitioner and a physician assistant?",
];

function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function emptySession(): Session {
  return { id: newId(), title: "New chat", messages: [], savedCodes: [], updatedAt: Date.now() };
}

function deriveTitle(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > 42 ? `${t.slice(0, 42).trim()}…` : t;
}

function relativeTime(ts: number): string {
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

// Assistant replies are markdown. react-markdown escapes raw HTML, so there is no injection risk.
function AssistantMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ node, ...props }) => {
          void node;
          return <a {...props} target="_blank" rel="noopener noreferrer" />;
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

function CareerCardView({
  card,
  saved,
  onToggleSave,
  onExplore,
}: {
  card: CareerCard;
  saved: boolean;
  onToggleSave: () => void;
  onExplore: () => void;
}) {
  const prep = card.job_zone_label ? card.job_zone_label.replace(/ needed$/i, "").split(" ")[0] : null;
  return (
    <article className={saved ? "cc-card cc-card--saved" : "cc-card"}>
      <div className="cc-card__body">
        <div className="cc-card__top">
          <span className="cc-badge" aria-hidden="true">
            {card.job_zone ? `Z${card.job_zone}` : "O*"}
          </span>
          <span className="cc-tag">{card.top_interest ?? "O*NET"}</span>
        </div>
        <h3 className="cc-card__title">{card.title}</h3>
        <div className="cc-stats">
          {card.job_zone && (
            <p className="cc-stat">
              <b>{prep ?? "Preparation"}</b> preparation · Job Zone {card.job_zone}
            </p>
          )}
          {card.top_skills.length > 0 && (
            <p className="cc-stat">
              Top skills: <b>{card.top_skills.join(", ")}</b>
            </p>
          )}
          {card.related_count !== null && card.related_count > 0 && (
            <p className="cc-stat">
              <b>{card.related_count}</b> related careers
            </p>
          )}
        </div>
      </div>
      <div className="cc-card__footer">
        <button
          type="button"
          onClick={onToggleSave}
          className={saved ? "cc-act cc-act--saved" : "cc-act cc-act--save"}
          aria-pressed={saved}
        >
          {saved ? "✓ Saved" : "✓ Save"}
        </button>
        <button type="button" onClick={onExplore} className="cc-act cc-act--dismiss">
          Explore →
        </button>
      </div>
    </article>
  );
}

export default function Home() {
  const [sessions, setSessions] = useState<Session[]>(() => [emptySession()]);
  const [activeId, setActiveId] = useState<string>(() => sessions[0]?.id);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Access gate: the code is remembered locally and sent with each request. A 401 reveals the
  // prompt and stashes the attempted message so we can resend it once the code is entered.
  const [accessCode, setAccessCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [pendingText, setPendingText] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const active = useMemo(
    () => sessions.find((s) => s.id === activeId) ?? sessions[0],
    [sessions, activeId],
  );
  const messages = active?.messages ?? [];
  const savedCodes = useMemo(() => new Set(active?.savedCodes ?? []), [active]);
  const orderedSessions = useMemo(
    () => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions],
  );

  useEffect(() => {
    try {
      const saved = localStorage.getItem(ACCESS_CODE_KEY);
      if (saved) setAccessCode(saved);
    } catch {
      // localStorage may be unavailable (private mode); the gate still works, just without recall.
    }
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  // Grow the composer with its content, up to a few lines, then scroll.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  function updateSession(id: string, updater: (s: Session) => Session) {
    setSessions((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  }

  async function send(text: string, code: string = accessCode) {
    const trimmed = text.trim();
    if (!trimmed || loading || !active) return;

    const sessionId = active.id;
    const prevMessages = active.messages;
    const nextMessages: ChatMessage[] = [...prevMessages, { role: "user", content: trimmed }];

    updateSession(sessionId, (s) => ({
      ...s,
      messages: nextMessages,
      title: s.messages.length === 0 ? deriveTitle(trimmed) : s.title,
      updatedAt: Date.now(),
    }));
    setInput("");
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-access-code": code },
        body: JSON.stringify({ messages: nextMessages.map((m) => ({ role: m.role, content: m.content })) }),
      });

      if (res.status === 401) {
        // Needs an access code (or the stored one is wrong). Roll back, prompt, keep the message.
        updateSession(sessionId, (s) => ({ ...s, messages: prevMessages }));
        setInput(trimmed);
        setPendingText(trimmed);
        setNeedCode(true);
        return;
      }

      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string; cards?: CareerCard[] };
      if (!res.ok || !data.reply) throw new Error(data.error ?? "Something went wrong. Please try again.");

      const cards = Array.isArray(data.cards) ? data.cards : [];
      updateSession(sessionId, (s) => ({
        ...s,
        messages: [...nextMessages, { role: "assistant", content: data.reply!, cards }],
        updatedAt: Date.now(),
      }));
    } catch (err) {
      // Put the question back so the person can retry without retyping.
      updateSession(sessionId, (s) => ({ ...s, messages: prevMessages }));
      setInput(trimmed);
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    send(input);
  }

  function onComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter inserts a newline. Ignore Enter mid-IME-composition.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  }

  function newChat() {
    if (loading) return;
    setSidebarOpen(false);
    setInput("");
    setError(null);
    setPendingText(null);
    setNeedCode(false);
    // Reuse the active chat if it is already empty, instead of stacking blank chats.
    if (active && active.messages.length === 0) {
      textareaRef.current?.focus();
      return;
    }
    const fresh = emptySession();
    setSessions((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    textareaRef.current?.focus();
  }

  function selectSession(id: string) {
    setActiveId(id);
    setSidebarOpen(false);
    setError(null);
  }

  function toggleSave(code: string) {
    if (!active) return;
    updateSession(active.id, (s) => ({
      ...s,
      savedCodes: s.savedCodes.includes(code)
        ? s.savedCodes.filter((c) => c !== code)
        : [...s.savedCodes, code],
    }));
  }

  function onSubmitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = codeInput.trim();
    if (!code) return;
    try {
      localStorage.setItem(ACCESS_CODE_KEY, code);
    } catch {
      // Not fatal; we still use the code for this session.
    }
    setAccessCode(code);
    setNeedCode(false);
    setCodeInput("");
    if (pendingText) {
      const text = pendingText;
      setPendingText(null);
      send(text, code);
    }
  }

  const sidebar = (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center justify-between px-1 pt-1">
        <span className="font-[family-name:var(--font-display)] text-base font-bold">Career Coach</span>
        <button type="button" onClick={newChat} disabled={loading} className="cc-btn cc-btn--primary px-3! py-1.5!">
          + New
        </button>
      </div>
      <p className="px-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--ink-subtle)]">
        Recent chats
      </p>
      <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {orderedSessions.map((s) => {
          const saved = s.savedCodes.length;
          const meta =
            s.messages.length === 0
              ? "New chat"
              : `${saved > 0 ? `${saved} saved · ` : ""}${relativeTime(s.updatedAt)}`;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => selectSession(s.id)}
              className={s.id === active?.id ? "cc-history cc-history--active" : "cc-history"}
            >
              <span className="cc-history__title">{s.title || "New chat"}</span>
              <span className="cc-history__meta">{meta}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );

  return (
    <div className="flex min-h-dvh">
      {/* Persistent sidebar on wide screens */}
      <aside className="hidden w-72 shrink-0 self-start border-r border-[var(--border)] bg-[var(--surface)] sm:sticky sm:top-0 sm:block sm:h-dvh">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-30 sm:hidden">
          <button
            type="button"
            aria-label="Close chats"
            onClick={() => setSidebarOpen(false)}
            className="absolute inset-0 bg-black/40"
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] border-r border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-pop)]">
            {sidebar}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4">
          <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--canvas)] py-4">
            <div className="flex items-center gap-3">
              <div className="sm:hidden">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="cc-btn cc-btn--ghost px-3! py-1.5!"
                  aria-label="Open chats"
                >
                  ☰ Chats
                </button>
              </div>
              <div>
                <h1 className="font-[family-name:var(--font-display)] text-xl font-bold">Career Coach</h1>
                <p className="text-sm text-[var(--ink-muted)]">Explore career paths and what they require.</p>
              </div>
            </div>
            {messages.length > 0 && (
              <button type="button" onClick={newChat} disabled={loading} className="cc-btn cc-btn--ghost shrink-0">
                New chat
              </button>
            )}
          </header>

          <div className="flex-1 space-y-4 py-4" aria-live="polite" aria-atomic="false">
            {messages.length === 0 && (
              <section className="space-y-4">
                <p className="text-[15px] leading-relaxed">
                  Tell me about your interests, strengths, or a job you are curious about. I will look up
                  careers in the U.S. Department of Labor&apos;s O*NET database and show you cards for each one —
                  their tasks, skills, and preparation levels.
                </p>
                <div className="grid gap-2">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left text-sm transition hover:border-[var(--accent)] hover:shadow-[var(--shadow-rest)]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {messages.map((m, i) => (
              <div key={i} className="space-y-3">
                <div className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
                  <div
                    className={[
                      "max-w-[85%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed",
                      m.role === "user"
                        ? "whitespace-pre-wrap rounded-br-lg bg-[var(--accent)] text-[var(--accent-ink)]"
                        : "markdown rounded-bl-lg border border-[var(--border)] bg-[var(--surface)]",
                    ].join(" ")}
                  >
                    {m.role === "user" ? m.content : <AssistantMarkdown text={m.content} />}
                  </div>
                </div>

                {m.role === "assistant" && m.cards && m.cards.length > 0 && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {m.cards.map((card) => (
                      <CareerCardView
                        key={card.onet_soc_code}
                        card={card}
                        saved={savedCodes.has(card.onet_soc_code)}
                        onToggleSave={() => toggleSave(card.onet_soc_code)}
                        onExplore={() => send(`Tell me more about ${card.title}.`)}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--ink-muted)]">
                  Looking up O*NET data…
                </div>
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm text-[var(--danger)]">
                {error}
              </p>
            )}
            <div ref={endRef} />
          </div>

          {needCode && (
            <form
              onSubmit={onSubmitCode}
              className="mb-3 rounded-xl border border-[var(--accent)] bg-[var(--surface)] p-3"
            >
              <p className="mb-2 text-sm">This career coach is private. Enter the access code to continue.</p>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="Access code"
                  aria-label="Access code"
                  autoFocus
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-transparent px-4 py-2 text-[15px] outline-none focus:border-[var(--accent)]"
                />
                <button type="submit" disabled={!codeInput.trim()} className="cc-btn cc-btn--primary">
                  Unlock
                </button>
              </div>
            </form>
          )}

          <form onSubmit={onSubmit} className="sticky bottom-0 border-t border-[var(--border)] bg-[var(--canvas)] py-3">
            <div className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onComposerKeyDown}
                placeholder="Ask about a career or describe what you enjoy…"
                maxLength={4000}
                rows={1}
                aria-label="Your message"
                className="max-h-40 min-w-0 flex-1 resize-none rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" disabled={loading || !input.trim()} className="cc-btn cc-btn--primary py-3!">
                Send
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[var(--ink-muted)]">
              Occupation data: O*NET Database, U.S. Department of Labor, Employment and Training Administration
              (USDOL/ETA), licensed under CC BY 4.0. This tool is not endorsed by USDOL/ETA. Pay and job-outlook
              figures: see bls.gov/ooh.
            </p>
          </form>
        </main>
      </div>
    </div>
  );
}
