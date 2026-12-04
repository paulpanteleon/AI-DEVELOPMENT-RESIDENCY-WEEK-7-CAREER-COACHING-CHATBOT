// Loads the O*NET database (CSV distribution) into Supabase.
//
// Usage (run on your own computer, not on Vercel):
//   1. Download the "CSV" database zip from https://www.onetcenter.org/database.html
//      (for example db_31_0_csv.zip) and unzip it into a folder.
//   2. Put SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local (or export them).
//   3. Run:  npm run import:onet -- /path/to/unzipped/folder
//
// The import replaces all ratings, tasks and related-occupation rows and upserts occupations.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import {
  RATING_FILES,
  RatingRow,
  parseCsv,
  toJobZoneMap,
  toOccupations,
  toRatings,
  toRelated,
  toTasks,
} from "./lib/onet-parse";

const BATCH_SIZE = 1000;

function loadEnvFile(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
}

function readOnetFile(dir: string, name: string): ReturnType<typeof parseCsv> {
  const file = path.join(dir, name);
  if (!existsSync(file)) throw new Error(`Missing "${name}" in ${dir}`);
  return parseCsv(readFileSync(file, "utf8"));
}

const MAX_TRIES = 6;

function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}

// Runs one Supabase write, retrying on a returned error or a thrown network error
// (e.g. "fetch failed") with exponential backoff. The builder is rebuilt each attempt.
async function withRetry(label: string, run: () => PromiseLike<{ error: unknown }>) {
  for (let attempt = 1; ; attempt++) {
    let error: unknown = null;
    try {
      ({ error } = await run());
    } catch (e) {
      error = e;
    }
    if (!error) return;
    if (attempt >= MAX_TRIES) throw new Error(`${label}: ${errMessage(error)}`);
    const delay = Math.min(8000, 400 * 2 ** (attempt - 1));
    console.warn(`  ${label}: ${errMessage(error)} — retry ${attempt}/${MAX_TRIES - 1} in ${delay}ms`);
    await new Promise((r) => setTimeout(r, delay));
  }
}

async function insertInBatches<T extends object>(
  sb: SupabaseClient,
  table: string,
  rows: T[],
  onConflict?: string,
) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    await withRetry(`${table} batch at ${i}`, () =>
      onConflict ? sb.from(table).upsert(batch, { onConflict }) : sb.from(table).insert(batch),
    );
  }
  console.log(`  ${table}: ${rows.length} rows`);
}

async function clearChildTable(sb: SupabaseClient, table: string) {
  // Every child table has onet_soc_code, so "is not null" matches all rows.
  await withRetry(`clearing ${table}`, () => sb.from(table).delete().not("onet_soc_code", "is", null));
}

async function main() {
  loadEnvFile(path.join(process.cwd(), ".env.local"));
  loadEnvFile(path.join(process.cwd(), ".env"));

  const dir = process.argv[2] ?? process.env.ONET_DIR;
  if (!dir) throw new Error("Pass the unzipped O*NET folder: npm run import:onet -- /path/to/folder");

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");

  const sb = createClient(url, key, { auth: { persistSession: false } });

  console.log(`Reading O*NET files from ${dir}`);
  const occupationRows = toOccupations(readOnetFile(dir, "occupation_data.csv"));
  const jobZones = toJobZoneMap(readOnetFile(dir, "job_zones.csv"));
  for (const occ of occupationRows) occ.job_zone = jobZones.get(occ.onet_soc_code) ?? null;

  const ratings: RatingRow[] = [];
  for (const [file, dimension] of Object.entries(RATING_FILES)) {
    ratings.push(...toRatings(readOnetFile(dir, file), dimension));
  }
  const tasks = toTasks(readOnetFile(dir, "task_statements.csv"));
  const related = toRelated(readOnetFile(dir, "related_occupations.csv"));

  console.log(`Parsed: ${occupationRows.length} occupations, ${ratings.length} ratings, ${tasks.length} tasks, ${related.length} related pairs`);

  console.log("Clearing child tables...");
  for (const table of ["occupation_ratings", "occupation_tasks", "related_occupations"]) {
    await clearChildTable(sb, table);
  }

  console.log("Writing...");
  await insertInBatches(sb, "occupations", occupationRows, "onet_soc_code");
  await insertInBatches(sb, "occupation_ratings", ratings);
  await insertInBatches(sb, "occupation_tasks", tasks, "task_id");
  await insertInBatches(sb, "related_occupations", related, "onet_soc_code,related_onet_soc_code");

  console.log("Done.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
