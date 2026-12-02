-- Dan's Hunter. Run once in the Supabase SQL Editor, after schema.sql.
-- Safe to run again: every statement checks before it changes anything.

-- 1. Contacts can now hold what Hunter finds.
alter table contacts add column if not exists email        text;
alter table contacts add column if not exists phone        text;
alter table contacts add column if not exists linkedin_url text;
alter table contacts add column if not exists email_source text;   -- where the address was seen

-- 2. Lookup history. Doubles as a 30-day cache, so a repeat search
--    costs no provider credits.
create table if not exists hunter_lookups (
  id          bigserial primary key,
  owner_id    uuid not null,
  mode        text not null,               -- 'person' | 'domain'
  query_key   text not null,               -- hash of the normalised query
  query       jsonb not null,
  result      jsonb not null,
  best_email  text,
  created_at  timestamptz default now()
);
create index if not exists hunter_lookups_recent on hunter_lookups (owner_id, created_at desc);
create index if not exists hunter_lookups_key    on hunter_lookups (owner_id, query_key);

alter table hunter_lookups enable row level security;
drop policy if exists own_rows on hunter_lookups;
create policy own_rows on hunter_lookups
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
