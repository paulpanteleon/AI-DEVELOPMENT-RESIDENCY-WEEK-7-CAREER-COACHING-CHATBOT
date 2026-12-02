"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type ChatMessage = { role: "user" | "assistant"; content: string };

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
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading]);

  async function send(text: string) {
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next }),
      });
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

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4">
      <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--background)] py-4">
        <h1 className="text-xl font-semibold">Career Coach</h1>
        <p className="text-sm text-[var(--muted)]">
          Explore career paths and what they require.
        </p>
      </header>

      <div className="flex-1 space-y-4 py-4">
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
                "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-[15px] leading-relaxed",
                m.role === "user"
                  ? "bg-[var(--bubble-user)] text-white"
                  : "border border-[var(--border)] bg-[var(--bubble-assistant)]",
              ].join(" ")}
            >
              {m.content}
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

      <form onSubmit={onSubmit} className="sticky bottom-0 border-t border-[var(--border)] bg-[var(--background)] py-3">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a career or describe what you enjoy…"
            maxLength={4000}
            aria-label="Your message"
            className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-transparent px-4 py-3 text-[15px] outline-none focus:border-[var(--accent)]"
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
