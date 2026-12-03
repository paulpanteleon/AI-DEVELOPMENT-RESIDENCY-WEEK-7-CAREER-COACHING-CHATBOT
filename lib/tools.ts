// Tools the model can call to look up O*NET data. Results are JSON strings returned to the model.
// Tool definitions use OpenAI's function-calling format, which OpenRouter passes through.
import type OpenAI from "openai";
import { getOccupationProfile, getRelatedOccupations, searchOccupations } from "@/lib/onet";

export const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "search_occupations",
      description:
        "Search O*NET for occupations by job title or by keywords describing the work. Returns matching O*NET-SOC codes and titles. Use this before any other occupation tool.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Job title or keywords, e.g. 'electrician' or 'working outdoors with plants'.",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_occupation_profile",
      description:
        "Get O*NET details for one occupation: description, Job Zone (preparation level), top skills, abilities, knowledge, work activities, work styles, interests (RIASEC) and core tasks.",
      parameters: {
        type: "object",
        properties: {
          onet_soc_code: {
            type: "string",
            description: "O*NET-SOC code from search_occupations, e.g. '29-1141.00'.",
          },
        },
        required: ["onet_soc_code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_related_occupations",
      description: "List occupations O*NET considers closely related to one occupation, useful for suggesting alternatives.",
      parameters: {
        type: "object",
        properties: {
          onet_soc_code: { type: "string", description: "O*NET-SOC code." },
        },
        required: ["onet_soc_code"],
      },
    },
  },
];

function requireString(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  if (typeof value !== "string" || value.trim() === "") throw new Error(`"${key}" must be a non-empty string`);
  return value.trim();
}

/** Runs one tool call. Errors are returned to the model as JSON so it can recover. */
export async function runTool(name: string, input: Record<string, unknown>): Promise<string> {
  try {
    switch (name) {
      case "search_occupations": {
        const results = await searchOccupations(requireString(input, "query"));
        return JSON.stringify({
          matches: results.map((r) => ({
            onet_soc_code: r.onet_soc_code,
            title: r.title,
            job_zone: r.job_zone,
            description: r.description?.slice(0, 300) ?? null,
          })),
        });
      }
      case "get_occupation_profile": {
        const profile = await getOccupationProfile(requireString(input, "onet_soc_code"));
        return JSON.stringify(profile ?? { error: "No occupation found with that O*NET-SOC code." });
      }
      case "get_related_occupations": {
        const related = await getRelatedOccupations(requireString(input, "onet_soc_code"));
        return JSON.stringify({ related });
      }
      default:
        return JSON.stringify({ error: `Unknown tool: ${name}` });
    }
  } catch (err) {
    console.error(`Tool ${name} failed:`, err);
    return JSON.stringify({ error: "The O*NET lookup failed. Try again or use a different search." });
  }
}
