-- Career Coaching Chatbot: O*NET reference tables.
-- Run this once in the Supabase SQL editor (Project > SQL Editor > New query).
-- Data source: O*NET Database (U.S. DOL/ETA), licensed CC BY 4.0.

-- ---------------------------------------------------------------------------
-- Occupations (O*NET-SOC taxonomy)
-- ---------------------------------------------------------------------------
create table if not exists public.occupations (
  onet_soc_code text primary key,
  title         text not null,
  description   text,
  job_zone      smallint,
  search_tsv    tsvector generated always as (
                  to_tsvector('english',
                    coalesce(title, '') || ' ' || coalesce(description, ''))
                ) stored
);

create index if not exists occupations_search_idx
  on public.occupations using gin (search_tsv);

-- ---------------------------------------------------------------------------
-- Ratings: skills, abilities, knowledge, work activities, work styles, interests
-- dimension: skills | abilities | knowledge | work_activities | work_styles | interests
-- scale_id:  IM = Importance (1-5), WI = Work Styles Impact (-3 to 3), OI = Occupational Interest (RIASEC, 1-7)
-- ---------------------------------------------------------------------------
create table if not exists public.occupation_ratings (
  id            bigint generated always as identity primary key,
  onet_soc_code text not null references public.occupations (onet_soc_code) on delete cascade,
  dimension     text not null,
  element_id    text not null,
  element_name  text not null,
  scale_id      text not null,
  scale_name    text,
  data_value    numeric not null
);

create index if not exists occupation_ratings_lookup_idx
  on public.occupation_ratings (onet_soc_code, dimension, scale_id);

-- ---------------------------------------------------------------------------
-- Task statements
-- ---------------------------------------------------------------------------
create table if not exists public.occupation_tasks (
  task_id       bigint primary key,
  onet_soc_code text not null references public.occupations (onet_soc_code) on delete cascade,
  task          text not null,
  task_type     text
);

create index if not exists occupation_tasks_code_idx
  on public.occupation_tasks (onet_soc_code);

-- ---------------------------------------------------------------------------
-- Related occupations
-- ---------------------------------------------------------------------------
create table if not exists public.related_occupations (
  onet_soc_code         text not null references public.occupations (onet_soc_code) on delete cascade,
  related_onet_soc_code text not null,
  related_title         text,
  relatedness_tier      text,
  ro_index              integer,
  primary key (onet_soc_code, related_onet_soc_code)
);

-- ---------------------------------------------------------------------------
-- Row Level Security: the public (anon) key may READ reference data only.
-- Writes happen only from the import script, which uses the service role key.
-- ---------------------------------------------------------------------------
alter table public.occupations          enable row level security;
alter table public.occupation_ratings   enable row level security;
alter table public.occupation_tasks     enable row level security;
alter table public.related_occupations  enable row level security;

drop policy if exists "public read occupations" on public.occupations;
create policy "public read occupations" on public.occupations
  for select to anon, authenticated using (true);

drop policy if exists "public read ratings" on public.occupation_ratings;
create policy "public read ratings" on public.occupation_ratings
  for select to anon, authenticated using (true);

drop policy if exists "public read tasks" on public.occupation_tasks;
create policy "public read tasks" on public.occupation_tasks
  for select to anon, authenticated using (true);

drop policy if exists "public read related" on public.related_occupations;
create policy "public read related" on public.related_occupations
  for select to anon, authenticated using (true);

-- ---------------------------------------------------------------------------
-- Table privileges. Supabase usually sets these by default, but we state them
-- explicitly so a fresh project works regardless:
--   anon / authenticated  -> read only (row access still gated by the RLS policies above)
--   service_role          -> full access (the import's Secret key; service_role also bypasses RLS)
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select on all tables in schema public to anon, authenticated;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
