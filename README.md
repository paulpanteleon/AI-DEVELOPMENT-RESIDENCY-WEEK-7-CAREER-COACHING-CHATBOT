# Career Coach Chatbot

A chatbot that helps people explore career paths and learn what each career requires. Occupation facts come only from the U.S. Department of Labor's **O*NET Database**, stored in **Supabase** and served by a **Next.js** app on **Vercel**. Answers are generated through **OpenRouter** (defaulting to a Claude model), which looks up O*NET data through tools rather than relying on memory.

## How it works

1. The user describes interests, skills, or a job title.
2. Claude calls `search_occupations` (title and full-text search over O*NET), then `get_occupation_profile` (Job Zone, top skills, abilities, knowledge, work activities, work styles, RIASEC interests, core tasks) and `get_related_occupations`.
3. Claude answers in plain language using only those results.

Pay, job outlook, and licensing are not in O*NET's text database. The app points people to bls.gov/ooh and their state licensing board for those.

## Setup

### 1. Create the database tables

In the Supabase dashboard, open **SQL Editor**, paste the contents of `supabase/schema.sql`, and run it.

### 2. Load O*NET data

1. Download the **CSV** version of the O*NET database (for example `db_31_0_csv.zip`) from https://www.onetcenter.org/database.html and unzip it into a folder outside this repository. Use a plain local folder (not a cloud-synced or privacy-protected one like Dropbox, Desktop, Documents, or Downloads), for example `~/onet-data/db_31_0_csv/`.
2. Copy `.env.example` to `.env.local` and fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (Supabase: Project Settings > API). The service role key stays on your computer. Do not add it to Vercel.
3. Install and import:

```bash
npm install
npm run import:onet -- "~/onet-data/db_31_0_csv"
```

The import replaces the ratings, tasks, and related-occupation rows, and upserts occupations. Run it again whenever O*NET publishes a new release.

### 3. Run locally

Add `OPENROUTER_API_KEY`, `SUPABASE_URL`, and `SUPABASE_ANON_KEY` to `.env.local`, then:

```bash
npm run dev
```

Open http://localhost:3000.

### 4. Deploy to Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New > Project** and import the repository. The default Next.js settings work.
3. Under **Environment Variables**, add `APP_ACCESS_CODE` (the shared code that gates the app), `OPENROUTER_API_KEY`, `SUPABASE_URL`, and `SUPABASE_ANON_KEY`. Optionally add `OPENROUTER_MODEL` (defaults to `anthropic/claude-sonnet-5.5`) and `OPENROUTER_SITE_URL` (your deployed URL). Do not add `SUPABASE_SERVICE_ROLE_KEY`.
4. Deploy.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Local development server |
| `npm run build` | Production build (also used by Vercel) |
| `npm test` | Unit tests for the O*NET file parser |
| `npm run typecheck` | TypeScript check |
| `npm run import:onet -- <folder>` | Load O*NET text files into Supabase |

## Data and licensing

- Occupation data: **O*NET Database**, U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app shows this attribution on the page. It is not endorsed by USDOL/ETA.
- The importer reads the per-table CSV files: `occupation_data.csv`, `job_zones.csv`, `task_statements.csv`, `related_occupations.csv`, and the rating files `essential_skills.csv` + `transferable_skills.csv` (both → skills), `abilities.csv`, `knowledge.csv`, `work_activities.csv`, `work_styles.csv`, and `career_interest_types.csv` (RIASEC interests). It keeps each dimension's primary scale: Importance (`IM`) for skills/abilities/knowledge/work activities, Work Styles Impact (`WI`) for work styles, and Occupational Interest (`OI`) for interests. It skips Work Context, Work Values, Education, software, and the many crosswalk files. To add more, extend `RATING_FILES` in `scripts/lib/onet-parse.ts` and `KEPT_SCALES` if needed.

## Security notes

- **Access code.** The chat API requires a shared secret in the `x-access-code` header, checked against `APP_ACCESS_CODE` (constant-time). The UI prompts for it once and remembers it in the browser. In production, if `APP_ACCESS_CODE` is unset the API refuses every request (fail-closed), so a public deploy is never accidentally open; in local development an unset code means no gate. Set `APP_ACCESS_CODE` in Vercel before sharing the URL, and change it to rotate access.
- **Cost ceiling.** Because each request calls a paid model, also set a spend limit on the OpenRouter key (OpenRouter dashboard → Keys → credit/limit). That is the real upstream cap and needs no app-side state.
- The web app uses the Supabase **anon / publishable** key. Row Level Security allows read-only access to the O*NET tables.
- The service role / secret key is used only by the import script on your computer.
- The chat API caps history at 20 messages, each message at 4,000 characters, and tool-use rounds per reply.

## Project layout

```
app/page.tsx              Chat UI
app/api/chat/route.ts     Chat endpoint: OpenRouter + tool-use loop
lib/onet.ts               O*NET queries (Supabase)
lib/tools.ts              Tool definitions (OpenAI format) and runner
lib/prompt.ts             Coach system prompt
scripts/import-onet.ts    O*NET importer
scripts/lib/onet-parse.ts Parsers for O*NET text files (unit tested)
supabase/schema.sql       Database schema and RLS policies
```
