// Read-only queries against the O*NET tables in Supabase.
import { getSupabase } from "@/lib/supabase";

// O*NET Job Zone labels (1 = least preparation, 5 = most).
export const JOB_ZONE_LABELS: Record<number, string> = {
  1: "Little or no preparation needed",
  2: "Some preparation needed",
  3: "Medium preparation needed",
  4: "Considerable preparation needed",
  5: "Extensive preparation needed",
};

export type OccupationSummary = {
  onet_soc_code: string;
  title: string;
  job_zone: number | null;
  description: string | null;
};

export type RatedElement = { name: string; score: number };

export type OccupationProfile = {
  onet_soc_code: string;
  title: string;
  description: string | null;
  job_zone: number | null;
  job_zone_label: string | null;
  skills: RatedElement[];
  abilities: RatedElement[];
  knowledge: RatedElement[];
  work_activities: RatedElement[];
  work_styles: RatedElement[];
  interests: RatedElement[];
  core_tasks: string[];
};

const DIMENSION_LIMITS: Record<string, number> = {
  skills: 10,
  abilities: 6,
  knowledge: 6,
  work_activities: 8,
  work_styles: 5,
  interests: 6,
};

const SUMMARY_COLUMNS = "onet_soc_code,title,job_zone,description";

function cleanLike(q: string): string {
  // Strip characters that have special meaning in LIKE patterns or PostgREST filters.
  return q.replace(/[%_*(),]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

/** Finds occupations by title first, then by full-text match on title and description. */
export async function searchOccupations(query: string, limit = 8): Promise<OccupationSummary[]> {
  const q = cleanLike(query);
  if (!q) return [];
  const sb = getSupabase();

  const { data: byTitle, error: titleErr } = await sb
    .from("occupations")
    .select(SUMMARY_COLUMNS)
    .ilike("title", `%${q}%`)
    .order("title")
    .limit(limit);
  if (titleErr) throw titleErr;

  const found = new Map<string, OccupationSummary>();
  for (const row of byTitle ?? []) found.set(row.onet_soc_code, row as OccupationSummary);

  if (found.size < limit) {
    const { data: byText, error: textErr } = await sb
      .from("occupations")
      .select(SUMMARY_COLUMNS)
      .textSearch("search_tsv", q, { type: "websearch", config: "english" })
      .limit(limit);
    if (textErr) throw textErr;
    for (const row of byText ?? []) {
      if (found.size >= limit) break;
      if (!found.has(row.onet_soc_code)) found.set(row.onet_soc_code, row as OccupationSummary);
    }
  }

  return [...found.values()].slice(0, limit);
}

/** Full profile for one occupation: job zone, top skills/abilities/knowledge/activities, interests and core tasks. */
export async function getOccupationProfile(code: string): Promise<OccupationProfile | null> {
  const sb = getSupabase();

  const [occRes, ratingRes, taskRes] = await Promise.all([
    sb.from("occupations").select("onet_soc_code,title,description,job_zone").eq("onet_soc_code", code).maybeSingle(),
    sb
      .from("occupation_ratings")
      .select("dimension,element_name,data_value")
      .eq("onet_soc_code", code)
      // IM = Importance (most dimensions), WI = Work Styles Impact, OI = Occupational Interest (RIASEC).
      .in("scale_id", ["IM", "OI", "WI"]),
    sb.from("occupation_tasks").select("task,task_type,task_id").eq("onet_soc_code", code).limit(200),
  ]);
  if (occRes.error) throw occRes.error;
  if (ratingRes.error) throw ratingRes.error;
  if (taskRes.error) throw taskRes.error;
  if (!occRes.data) return null;

  const grouped: Record<string, RatedElement[]> = {};
  for (const row of ratingRes.data ?? []) {
    (grouped[row.dimension] ??= []).push({ name: row.element_name, score: Math.round(Number(row.data_value) * 10) / 10 });
  }
  const top = (dim: string): RatedElement[] =>
    (grouped[dim] ?? []).sort((a, b) => b.score - a.score).slice(0, DIMENSION_LIMITS[dim]);

  const tasks = (taskRes.data ?? [])
    .sort((a, b) => Number(a.task_type !== "Core") - Number(b.task_type !== "Core") || a.task_id - b.task_id)
    .slice(0, 10)
    .map((t) => t.task);

  const jz = occRes.data.job_zone as number | null;
  return {
    onet_soc_code: occRes.data.onet_soc_code,
    title: occRes.data.title,
    description: occRes.data.description,
    job_zone: jz,
    job_zone_label: jz ? JOB_ZONE_LABELS[jz] ?? null : null,
    skills: top("skills"),
    abilities: top("abilities"),
    knowledge: top("knowledge"),
    work_activities: top("work_activities"),
    work_styles: top("work_styles"),
    interests: top("interests"),
    core_tasks: tasks,
  };
}

/** Occupations O*NET lists as closely related to the given one. */
export async function getRelatedOccupations(code: string, limit = 8) {
  const sb = getSupabase();
  const { data, error } = await sb
    .from("related_occupations")
    .select("related_onet_soc_code,related_title,relatedness_tier")
    .eq("onet_soc_code", code)
    .order("ro_index", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    onet_soc_code: r.related_onet_soc_code,
    title: r.related_title,
    relatedness_tier: r.relatedness_tier,
  }));
}
