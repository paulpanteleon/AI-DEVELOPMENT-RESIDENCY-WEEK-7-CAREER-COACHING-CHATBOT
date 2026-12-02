import Anthropic from "@anthropic-ai/sdk";
import { runTool, tools } from "@/lib/tools";
import { SYSTEM_PROMPT } from "@/lib/prompt";

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY = 20;
const MAX_MESSAGE_CHARS = 4000;

type IncomingMessage = { role: "user" | "assistant"; content: string };

function parseMessages(body: unknown): Anthropic.MessageParam[] | null {
  const incoming = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(incoming)) return null;

  const messages: Anthropic.MessageParam[] = incoming
    .filter(
      (m): m is IncomingMessage =>
        !!m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    )
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));

  if (messages.length === 0 || messages[messages.length - 1].role !== "user") return null;
  return messages;
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }

  const messages = parseMessages(body);
  if (!messages) {
    return Response.json({ error: "Send a 'messages' array ending with a user message." }, { status: 400 });
  }

  try {
    const client = new Anthropic();
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 2000,
        system: SYSTEM_PROMPT,
        tools,
        messages,
      });

      if (response.stop_reason !== "tool_use") {
        const reply = response.content
          .filter((block): block is Anthropic.TextBlock => block.type === "text")
          .map((block) => block.text)
          .join("\n")
          .trim();
        return Response.json({ reply });
      }

      messages.push({ role: "assistant", content: response.content });

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type === "tool_use") {
          results.push({
            type: "tool_result",
            tool_use_id: block.id,
            content: await runTool(block.name, block.input as Record<string, unknown>),
          });
        }
      }
      messages.push({ role: "user", content: results });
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
