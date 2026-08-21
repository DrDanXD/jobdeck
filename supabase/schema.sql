-- ============ REFERENCE TABLES (service role writes, you read) ============

create table employers (
  id              bigserial primary key,
  name            text not null,
  name_normalized text not null,
  e_verify        boolean default false,
  e_verify_checked_at timestamptz,
  h1b_petitions   int default 0,
  h1b_approval_rate numeric(5,2),
  cap_exempt      boolean default false,
  city            text,
  state           text,
  naics           text,
  is_target       boolean default false,   -- your 30-firm list
  tier            text,                    -- 'mbb' | 'boutique' | 'big4' | 'industry'
  notes           text,
  created_at      timestamptz default now()
);
create unique index on employers (name_normalized);
create index on employers (is_target) where is_target = true;
create index on employers (e_verify) where e_verify = true;

create table firm_windows (
  id              bigserial primary key,
  employer_id     bigint references employers(id) on delete cascade,
  role_title      text not null,
  grad_band       text,                    -- 'Dec 2026 - Jul 2027'
  opens_on        date,
  closes_on       date,
  campus_event_on date,
  source_url      text,
  excludes_f1     boolean default false,
  status          text default 'watching', -- watching|open|applied|closed|missed
  last_verified   date,
  notes           text
);
create index on firm_windows (closes_on);

create table ats_boards (
  id           bigserial primary key,
  employer_id  bigint references employers(id) on delete cascade,
  ats          text not null,              -- greenhouse|lever|ashby|workday|smartrecruiters|workable
  board_token  text not null,
  verified     boolean default false,
  last_pulled  timestamptz
);
create unique index on ats_boards (ats, board_token);

create table jobs (
  id            bigserial primary key,
  employer_id   bigint references employers(id),
  ats           text,
  external_id   text not null,
  title         text not null,
  location      text,
  description   text,
  apply_url     text,
  posted_at     date,
  salary_min    int,
  salary_max    int,
  visa_flag     text,                      -- 'red' | 'amber' | 'green'
  visa_evidence text,                      -- the matched sentence
  filtered_out  boolean default false,
  filter_reason text,
  ingested_at   timestamptz default now()
);
create unique index on jobs (ats, external_id);
create index on jobs (ingested_at desc);
create index on jobs (visa_flag);

create table scores (
  job_id        bigint primary key references jobs(id) on delete cascade,
  fit           int not null,              -- 0-100
  reasons_for   jsonb not null,            -- ["...", "...", "..."]
  reason_against text,
  missing_keywords jsonb,
  model         text,
  scored_at     timestamptz default now()
);

-- ============ USER TABLES (RLS on, owned by you) ============

create table profile (
  id            uuid primary key,
  full_name     text,
  email         text,
  phone         text,
  us_address    text,
  linkedin_url  text,
  github_url    text,
  end_goal      text,
  master_cv     jsonb not null default '{}'::jsonb,
  cover_letter_base text,
  standard_answers jsonb default '{}'::jsonb,
  opt_start_date date,
  grad_date     date default '2027-05-01',
  updated_at    timestamptz default now()
);

create table criteria (
  id          bigserial primary key,
  owner_id    uuid not null,
  rule        text not null,
  kind        text default 'soft',         -- 'hard' | 'soft'
  origin      text default 'user',         -- 'user' | 'proposed'
  accepted    boolean default true,
  created_at  timestamptz default now()
);

create table swipes (
  id          bigserial primary key,
  owner_id    uuid not null,
  job_id      bigint references jobs(id) on delete cascade,
  direction   text not null,               -- 'right' | 'left' | 'save'
  reason      text,
  swiped_at   timestamptz default now()
);
create unique index on swipes (owner_id, job_id);

create table documents (
  id          bigserial primary key,
  owner_id    uuid not null,
  job_id      bigint references jobs(id) on delete cascade,
  kind        text not null,               -- 'cv' | 'cover_letter'
  storage_path text not null,
  changed_terms jsonb,
  version     int default 1,
  created_at  timestamptz default now()
);

create table applications (
  id            bigserial primary key,
  owner_id      uuid not null,
  job_id        bigint references jobs(id),
  firm_window_id bigint references firm_windows(id),
  company_name  text not null,
  role_title    text not null,
  status        text default 'applied',    -- applied|screened|first_round|final|closed
  applied_on    date default current_date,
  cv_document_id bigint references documents(id),
  jd_snapshot   text,                      -- frozen; postings disappear
  last_activity date default current_date,
  outcome_note  text
);
create index on applications (status);

create table contacts (
  id            bigserial primary key,
  owner_id      uuid not null,
  name          text not null,
  organization  text,
  role_title    text,
  category      text,                      -- alumni|faculty|career_services|club|professional
  employer_id   bigint references employers(id),
  warmth        text,                      -- cold|warm|strong
  status        text,
  purpose       text,
  last_contact  date,
  next_action   date,
  notes         text
);
create index on contacts (employer_id);

create table reflections (
  id            bigserial primary key,
  owner_id      uuid not null,
  application_id bigint references applications(id) on delete cascade,
  mood          text,                      -- 'excited' | 'fine' | 'forced'
  week_of       date,
  enjoyed       text,
  resented      text,
  avoiding      text,
  created_at    timestamptz default now()
);

create table cases_logged (
  id          bigserial primary key,
  owner_id    uuid not null,
  done_on     date default current_date,
  partner     text,
  case_type   text,
  self_rating int,
  note        text
);

create table tips (
  id          bigserial primary key,
  phase       text not null,               -- 'aug_oct'|'nov_jan'|'feb_mar'|'apr_may'
  body        text not null,
  action_tab  text,
  active      boolean default true
);

-- ============ RLS ============

alter table profile      enable row level security;
alter table criteria     enable row level security;
alter table swipes       enable row level security;
alter table documents    enable row level security;
alter table applications enable row level security;
alter table contacts     enable row level security;
alter table reflections  enable row level security;
alter table cases_logged enable row level security;

create policy own_profile on profile
  for all using (auth.uid() = id) with check (auth.uid() = id);

-- repeat for each owner_id table
create policy own_rows on criteria     for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy own_rows on swipes       for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy own_rows on documents    for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy own_rows on applications for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy own_rows on contacts     for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy own_rows on reflections  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy own_rows on cases_logged for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- reference tables: any signed-in user reads, only service role writes
alter table employers    enable row level security;
alter table firm_windows enable row level security;
alter table jobs         enable row level security;
alter table scores       enable row level security;
alter table ats_boards   enable row level security;

create policy read_all on employers    for select using (auth.role() = 'authenticated');
create policy read_all on firm_windows for select using (auth.role() = 'authenticated');
create policy read_all on jobs         for select using (auth.role() = 'authenticated');
create policy read_all on scores       for select using (auth.role() = 'authenticated');
create policy read_all on ats_boards   for select using (auth.role() = 'authenticated');
