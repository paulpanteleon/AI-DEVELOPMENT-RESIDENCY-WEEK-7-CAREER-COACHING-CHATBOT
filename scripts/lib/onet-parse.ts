// Pure parsing helpers for the O*NET database CSV distribution (comma-delimited .csv files,
// each with a header row). Kept free of I/O and network code so they can be unit tested.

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
// O*NET 31.0 split the old Skills file into essential (Basic) and transferable (Cross-Functional)
// skills; both go into the "skills" dimension. The RIASEC interests are in career_interest_types.
export const RATING_FILES: Record<string, string> = {
  "essential_skills.csv": "skills",
  "transferable_skills.csv": "skills",
  "abilities.csv": "abilities",
  "knowledge.csv": "knowledge",
  "work_activities.csv": "work_activities",
  "work_styles.csv": "work_styles",
  "career_interest_types.csv": "interests",
};

// Scales we keep as each dimension's primary rating:
//   IM = Importance (1-5) for skills, abilities, knowledge and work activities
//   WI = Work Styles Impact (-3 to 3) for work styles (31.0 dropped Importance here)
//   OI = Occupational Interest (1-7, RIASEC) for interests
// Each of these scales appears in only its own file(s), so one shared set is unambiguous.
export const KEPT_SCALES = new Set(["IM", "WI", "OI"]);

/** Splits CSV text into records (arrays of raw field strings), following RFC 4180: fields may be
 * double-quoted to contain commas, newlines or quotes (escaped as ""). Handles a UTF-8 BOM and
 * both CRLF and LF line endings. */
function parseCsvRecords(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false; // did this record begin a field (so a lone "" record isn't dropped wrongly)

  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
    fieldStarted = false;
  };

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      fieldStarted = true;
    } else if (c === ",") {
      endField();
      fieldStarted = true;
    } else if (c === "\n") {
      endRecord();
    } else if (c === "\r") {
      // part of CRLF; the following \n ends the record
    } else {
      field += c;
      fieldStarted = true;
    }
  }
  // Flush a final record that has no trailing newline.
  if (fieldStarted || field.length > 0 || record.length > 0) {
    endRecord();
  }
  // Drop blank records produced by trailing or repeated newlines.
  return records.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** Parses a CSV file with a header row into rows keyed by column name. */
export function parseCsv(text: string): Row[] {
  const records = parseCsvRecords(text);
  if (records.length === 0) return [];
  const headers = records[0].map((h) => h.trim());
  return records.slice(1).map((cells) => {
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
      // The CSV column is named "Index" (the ordering of related occupations within a tier).
      ro_index: toNumber(r["Index"]),
    });
  }
  return [...seen.values()];
}
