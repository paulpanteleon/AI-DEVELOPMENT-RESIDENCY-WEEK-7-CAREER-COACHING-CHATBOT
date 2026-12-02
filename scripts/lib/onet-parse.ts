// Pure parsing helpers for the O*NET text database (tab-delimited .txt files).
// Kept free of I/O and network code so they can be unit tested.

export type Row = Record<string, string>;

export type OccupationRow = {
  onet_soc_code: string;
  title: string;
  description: string | null;
  job_zone: number | null;
};

export type RatingRow = {
  onet_soc_code: string;
  dimension: string;
  element_id: string;
  element_name: string;
  scale_id: string;
  scale_name: string | null;
  data_value: number;
};

export type TaskRow = {
  task_id: number;
  onet_soc_code: string;
  task: string;
  task_type: string | null;
};

export type RelatedRow = {
  onet_soc_code: string;
  related_onet_soc_code: string;
  related_title: string | null;
  relatedness_tier: string | null;
  ro_index: number | null;
};

// Rating files we import, mapped to the dimension name stored in Supabase.
export const RATING_FILES: Record<string, string> = {
  "Skills.txt": "skills",
  "Abilities.txt": "abilities",
  "Knowledge.txt": "knowledge",
  "Work Activities.txt": "work_activities",
  "Work Styles.txt": "work_styles",
  "Interests.txt": "interests",
};

// Scales we keep: Importance (IM) for most dimensions, Occupational Interest (OI) for RIASEC interests.
export const KEPT_SCALES = new Set(["IM", "OI"]);

/** Parses a tab-delimited O*NET file with a header row. Handles BOM and CRLF line endings. */
export function parseTable(text: string): Row[] {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const headers = lines[0].split("\t").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cells = line.split("\t");
    const row: Row = {};
    headers.forEach((header, i) => {
      row[header] = (cells[i] ?? "").trim();
    });
    return row;
  });
}

function toNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toOccupations(rows: Row[]): OccupationRow[] {
  const seen = new Map<string, OccupationRow>();
  for (const r of rows) {
    const code = r["O*NET-SOC Code"];
    if (!code || seen.has(code)) continue;
    seen.set(code, {
      onet_soc_code: code,
      title: r["Title"] ?? "",
      description: r["Description"] || null,
      job_zone: null,
    });
  }
  return [...seen.values()];
}

/** Returns a map of O*NET-SOC code -> job zone (1-5). */
export function toJobZoneMap(rows: Row[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of rows) {
    const zone = toNumber(r["Job Zone"]);
    if (r["O*NET-SOC Code"] && zone !== null) map.set(r["O*NET-SOC Code"], zone);
  }
  return map;
}

export function toRatings(rows: Row[], dimension: string): RatingRow[] {
  const out: RatingRow[] = [];
  for (const r of rows) {
    const scale = r["Scale ID"];
    const value = toNumber(r["Data Value"]);
    if (!r["O*NET-SOC Code"] || !KEPT_SCALES.has(scale) || value === null) continue;
    out.push({
      onet_soc_code: r["O*NET-SOC Code"],
      dimension,
      element_id: r["Element ID"],
      element_name: r["Element Name"],
      scale_id: scale,
      scale_name: r["Scale Name"] || null,
      data_value: value,
    });
  }
  return out;
}

export function toTasks(rows: Row[]): TaskRow[] {
  const out: TaskRow[] = [];
  for (const r of rows) {
    const id = toNumber(r["Task ID"]);
    if (!r["O*NET-SOC Code"] || id === null || !r["Task"]) continue;
    out.push({
      task_id: id,
      onet_soc_code: r["O*NET-SOC Code"],
      task: r["Task"],
      task_type: r["Task Type"] || null,
    });
  }
  return out;
}

export function toRelated(rows: Row[]): RelatedRow[] {
  const seen = new Map<string, RelatedRow>();
  for (const r of rows) {
    const code = r["O*NET-SOC Code"];
    const related = r["Related O*NET-SOC Code"];
    if (!code || !related) continue;
    const key = `${code}|${related}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      onet_soc_code: code,
      related_onet_soc_code: related,
      related_title: r["Related Title"] || null,
      relatedness_tier: r["Relatedness Tier"] || null,
      ro_index: toNumber(r["RO Index"]),
    });
  }
  return [...seen.values()];
}
