import { createHash, timingSafeEqual } from "node:crypto";
import OpenAI from "openai";
import { runTool, tools } from "@/lib/tools";
import { SYSTEM_PROMPT } from "@/lib/prompt";

// The coach talks to a model through OpenRouter's OpenAI-compatible API. OpenRouter handles the
// model routing, so switching models is just a slug change (OPENROUTER_MODEL).
export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = process.env.OPENROUTER_MODEL || "anthropic/claude-sonnet-5.5";
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY = 20;
const MAX_MESSAGE_CHARS = 4000;

type IncomingMessage = { role: "user" | "assistant"; content: string };
type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function parseMessages(body: unknown): ChatMessage[] | null {
  const incoming = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(incoming)) return null;

  const history: ChatMessage[] = incoming
    .filter(
      (m): m is IncomingMessage =>
        !!m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    )
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));

  if (history.length === 0 || history[history.length - 1].role !== "user") return null;
  return history;
}

// Constant-time comparison. Both strings are hashed to equal-length buffers, so timingSafeEqual
// never throws on a length mismatch and the code's length is not leaked by timing.
function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

// Access gate: callers must send the shared secret in the x-access-code header. When
// APP_ACCESS_CODE is unset we allow requests in development (frictionless local runs) but refuse
// them in production, so a public deployment can never be left open just because the var is missing.
function accessCheck(req: Request): { ok: true } | { ok: false; status: number; error: string } {
  const configured = process.env.APP_ACCESS_CODE;
  if (!configured) {
    if (process.env.NODE_ENV === "production") {
      console.error("APP_ACCESS_CODE is not set; refusing chat requests in production.");
      return { ok: false, status: 503, error: "The career coach is not configured yet." };
    }
    return { ok: true };
  }
  const provided = req.headers.get("x-access-code") ?? "";
  if (!provided || !safeEqual(provided, configured)) {
    return { ok: false, status: 401, error: "Access code required or incorrect." };
  }
  return { ok: true };
}

// Optional headers OpenRouter uses to attribute traffic to your app (both are optional).
function openrouterHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "X-Title": "Career Coaching Chatbot" };
  if (process.env.OPENROUTER_SITE_URL) headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL;
  return headers;
}

export async function POST(req: Request) {
  const gate = accessCheck(req);
  if (!gate.ok) return Response.json({ error: gate.error }, { status: gate.status });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }

  const history = parseMessages(body);
  if (!history) {
    return Response.json({ error: "Send a 'messages' array ending with a user message." }, { status: 400 });
  }

  if (!process.env.OPENROUTER_API_KEY) {
    console.error("OPENROUTER_API_KEY is not set");
    return Response.json({ error: "The career coach is not configured yet." }, { status: 500 });
  }

  const messages: ChatMessage[] = [{ role: "system", content: SYSTEM_PROMPT }, ...history];

  try {
    const client = new OpenAI({
      apiKey: process.env.OPENROUTER_API_KEY,
      baseURL: OPENROUTER_BASE_URL,
      defaultHeaders: openrouterHeaders(),
    });

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await client.chat.completions.create({
        model: MODEL,
        max_tokens: 2000,
        tools,
        messages,
      });

      const message = response.choices[0]?.message;
      if (!message) {
        return Response.json({ error: "The career coach returned an empty response." }, { status: 502 });
      }

      const toolCalls = message.tool_calls ?? [];
      if (toolCalls.length === 0) {
        return Response.json({ reply: (message.content ?? "").trim() });
      }

      // Record the assistant turn (which asked for the tools), then answer every tool call.
      messages.push(message);
      for (const call of toolCalls) {
        if (call.type !== "function") continue;
        let input: Record<string, unknown> = {};
        try {
          input = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          // Leave input empty; runTool reports the validation error back to the model.
        }
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: await runTool(call.function.name, input),
        });
      }
    }

    return Response.json({
      reply: "That question needed more lookups than I can do at once. Could you narrow it down, for example to one job title?",
    });
  } catch (err) {
    console.error("Chat request failed:", err);
    return Response.json(
      { error: "The career coach is unavailable right now. Please try again in a moment." },
      { status: 500 },
    );
  }
}
