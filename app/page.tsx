"use client";

import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type ChatMessage = { role: "user" | "assistant"; content: string };

// Assistant replies are markdown. Render them with GFM; react-markdown escapes raw HTML by default,
// so there is no injection risk. Links open safely in a new tab.
function AssistantMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ node, ...props }) => {
          void node; // drop react-markdown's AST node so it isn't spread onto the DOM element
          return <a {...props} target="_blank" rel="noopener noreferrer" />;
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

const ACCESS_CODE_KEY = "cc_access_code";

const STARTERS = [
  "I like working with my hands and being outdoors. What careers might fit?",
  "I'm good at math and enjoy solving problems. What careers could I explore?",
  "What does it take to become an electrician?",
  "What's the difference between a nurse practitioner and a physician assistant?",
];

export default function Home() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Access gate: the code is remembered locally and sent with each request. A 401 reveals the
  // prompt and stashes the attempted message so we can resend it once the code is entered.
  const [accessCode, setAccessCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [pendingText, setPendingText] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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

  async function send(text: string, code: string = accessCode) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const next: ChatMessage[] = [...messages, { role: "user", content: trimmed }];
    setMessages(next);
    setInput("");
    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-access-code": code },
        body: JSON.stringify({ messages: next }),
      });

      if (res.status === 401) {
        // Needs an access code (or the stored one is wrong). Prompt, and keep the message to resend.
        setMessages(messages);
        setInput(trimmed);
        setPendingText(trimmed);
        setNeedCode(true);
        return;
      }

      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) throw new Error(data.error ?? "Something went wrong. Please try again.");
      setMessages([...next, { role: "assistant", content: data.reply }]);
    } catch (err) {
      // Put the question back so the person can retry without retyping.
      setMessages(messages);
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

  function resetChat() {
    if (loading) return;
    setMessages([]);
    setInput("");
    setError(null);
    setPendingText(null);
    setNeedCode(false);
    textareaRef.current?.focus();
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

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[var(--border)] bg-[var(--background)] py-4">
        <div>
          <h1 className="text-xl font-semibold">Career Coach</h1>
          <p className="text-sm text-[var(--muted)]">
            Explore career paths and what they require.
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={resetChat}
            disabled={loading}
            className="shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm hover:border-[var(--accent)] disabled:opacity-50"
          >
            New chat
          </button>
        )}
      </header>

      <div className="flex-1 space-y-4 py-4" aria-live="polite" aria-atomic="false">
        {messages.length === 0 && (
          <section className="space-y-4">
            <p className="text-[15px] leading-relaxed">
              Tell me about your interests, strengths, or a job you are curious about. I will look up
              careers in the U.S. Department of Labor&apos;s O*NET database and walk you through their tasks,
              skills, and preparation levels.
            </p>
            <div className="grid gap-2">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="rounded-xl border border-[var(--border)] px-4 py-3 text-left text-sm hover:border-[var(--accent)]"
                >
                  {s}
                </button>
              ))}
            </div>
          </section>
        )}

        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={[
                "max-w-[85%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed",
                m.role === "user"
                  ? "whitespace-pre-wrap bg-[var(--bubble-user)] text-white"
                  : "markdown border border-[var(--border)] bg-[var(--bubble-assistant)]",
              ].join(" ")}
            >
              {m.role === "user" ? m.content : <AssistantMarkdown text={m.content} />}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start">
            <div className="rounded-2xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--muted)]">
              Looking up O*NET data…
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <div ref={endRef} />
      </div>

      {needCode && (
        <form
          onSubmit={onSubmitCode}
          className="mb-3 rounded-xl border border-[var(--accent)] bg-[var(--bubble-assistant)] p-3"
        >
          <p className="mb-2 text-sm">
            This career coach is private. Enter the access code to continue.
          </p>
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
            <button
              type="submit"
              disabled={!codeInput.trim()}
              className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-contrast)] disabled:opacity-50"
            >
              Unlock
            </button>
          </div>
        </form>
      )}

      <form onSubmit={onSubmit} className="sticky bottom-0 border-t border-[var(--border)] bg-[var(--background)] py-3">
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
            className="max-h-40 min-w-0 flex-1 resize-none rounded-xl border border-[var(--border)] bg-transparent px-4 py-3 text-[15px] leading-relaxed outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-contrast)] disabled:opacity-50"
          >
            Send
          </button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">
          Occupation data: O*NET Database, U.S. Department of Labor, Employment and Training Administration
          (USDOL/ETA), licensed under CC BY 4.0. This tool is not endorsed by USDOL/ETA. Pay and job-outlook
          figures: see bls.gov/ooh.
        </p>
      </form>
    </main>
  );
}
