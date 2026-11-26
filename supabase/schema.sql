-- 326501 case report grading: Supabase schema.
-- Run once in the Supabase SQL editor (Dashboard > SQL Editor > New query > paste > Run).
-- Then add the first coordinator at the bottom of this file.
--
-- Students never sign in: they submit under a submission code through submit_report()
-- and read released grades through status_by_code(). Staff sign in with Google and
-- must be listed in public.staff.

-- Supabase Vault stores LLM API keys encrypted (enabled by default on new Supabase projects).
create extension if not exists supabase_vault with schema vault;

-- ---------------------------------------------------------------- tables
create table if not exists public.staff (
  email text primary key,
  name  text not null,
  role  text not null check (role in ('coordinator','lecturer','ta'))
);

create table if not exists public.submissions (
  id uuid primary key,
  report_no text unique not null,
  code text not null check (code ~ '^[A-Z0-9-]{4,20}$'),
  case_type text not null,
  created_at timestamptz not null default now(),
  status text not null default 'submitted' check (status in ('submitted','read','proposed','graded')),
  transcript text,
  transcript_source text,
  parts jsonb,
  released boolean not null default false
);
create index if not exists submissions_code on public.submissions(code);
-- training data for ML graders (see the Training data page)
alter table public.submissions add column if not exists purpose text not null default 'student';
alter table public.submissions add column if not exists train_consent boolean not null default false;
alter table public.submissions add column if not exists split text;
alter table public.submissions add column if not exists source_note text;
do $$ begin
  alter table public.submissions add constraint submissions_purpose check (purpose in ('student','training'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.submissions add constraint submissions_split check (split in ('train','test'));
exception when duplicate_object then null; end $$;

create table if not exists public.pages (
  submission_id uuid references public.submissions(id) on delete cascade,
  idx int not null,
  storage_path text not null,
  content_type text not null,
  primary key (submission_id, idx)
);

create table if not exists public.graders (
  key text primary key,                 -- e.g. 'rule_based', 'ml'; each grader is its own service
  name text not null,
  kind text not null check (kind in ('rule_based','ml','llm_assisted')),
  url text,                             -- grader service base URL (contracts/grader-api.md)
  enabled boolean not null default true,
  note text
);

create table if not exists public.llm_connections (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  where_runs text not null default 'University server (on-premise)',
  url text not null default '',         -- OpenAI-compatible base URL, e.g. https://llm.example.ac.th/v1
  model text not null default '',
  secret_name text,                     -- name of the Supabase secret that holds the API key (never the key)
  use_read boolean not null default true,
  use_find boolean not null default false,
  approved boolean not null default false
);

alter table public.llm_connections add column if not exists shared_key_last4 text;   -- coordinator's shared key: only its last 4 characters are visible

-- Staff keys for approved LLM connections. The key itself is in Supabase Vault; this table holds only
-- the vault id and the last 4 characters. owner is a staff email, or '__shared__' for the coordinator's shared key.
create table if not exists public.llm_keys (
  owner text not null,
  connection_id uuid not null references public.llm_connections(id) on delete cascade,
  secret_id uuid not null,
  last4 text not null,
  updated_at timestamptz not null default now(),
  primary key (owner, connection_id)
);

create table if not exists public.settings (key text primary key, value text);

create table if not exists public.proposals (
  id bigint generated always as identity primary key,
  submission_id uuid references public.submissions(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by text not null default (auth.jwt() ->> 'email'),
  grader_key text, grader_name text, grader_version text, grader_kind text,
  result jsonb not null
);

create table if not exists public.decisions (
  id bigint generated always as identity primary key,
  submission_id uuid references public.submissions(id) on delete cascade,
  proposal_id bigint references public.proposals(id),
  part text not null check (part in ('P1','P2','P3','P4','P5','P6','P7','P8','P9')),
  ai_level int, final_level int not null check (final_level in (0,25,50,75,100)),
  changed boolean not null,
  comment text,
  grader_name text,
  decided_by text not null default (auth.jwt() ->> 'email'),
  decided_by_name text,
  decided_at timestamptz not null default now()
);

create table if not exists public.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null default coalesce(auth.jwt() ->> 'email', 'student'),
  submission_id uuid, action text not null, detail jsonb
);

-- ---------------------------------------------------------------- roles
create or replace function public.staff_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.staff where lower(email) = lower(auth.jwt() ->> 'email')
$$;

-- ---------------------------------------------------------------- Data API grants
-- Supabase projects created after 30 May 2026 do not expose tables to the Data API by default
-- ("Automatically expose new tables" unticked). Grant exactly what the app uses, so this file works
-- with that box ticked or not. Row-level security below still decides which rows each person sees.
revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on public.staff, public.graders, public.llm_connections, public.settings to authenticated;
grant select on public.submissions, public.pages, public.llm_keys to authenticated;
grant select, insert on public.proposals, public.decisions to authenticated;
grant insert on public.events to authenticated;
grant usage on all sequences in schema public to authenticated;
grant all on all tables in schema public to service_role;          -- the Edge Function
grant usage, select on all sequences in schema public to service_role;
grant usage on schema public to anon, authenticated, service_role;
grant execute on function public.staff_role() to anon, authenticated, service_role;

-- ---------------------------------------------------------------- row-level security
alter table public.staff enable row level security;
alter table public.submissions enable row level security;
alter table public.pages enable row level security;
alter table public.graders enable row level security;
alter table public.llm_connections enable row level security;
alter table public.settings enable row level security;
alter table public.proposals enable row level security;
alter table public.decisions enable row level security;
alter table public.events enable row level security;
alter table public.llm_keys enable row level security;

drop policy if exists p on public.staff;
create policy p on public.staff for select using (lower(email) = lower(auth.jwt() ->> 'email') or public.staff_role() = 'coordinator');
drop policy if exists p2 on public.staff;
create policy p2 on public.staff for all using (public.staff_role() = 'coordinator') with check (public.staff_role() = 'coordinator');

drop policy if exists p on public.submissions;
create policy p on public.submissions for select using (public.staff_role() is not null);
drop policy if exists p2 on public.submissions;
create policy p2 on public.submissions for update using (public.staff_role() is not null);
-- staff may change only these columns directly; release goes through set_released()
revoke update on public.submissions from authenticated, anon;
grant update (transcript, transcript_source, parts, status) on public.submissions to authenticated;

-- Only lecturers and the coordinator may mark a report graded or take it back out of graded.
-- (TAs may still move it to 'read' or 'proposed'.) Server functions (service_role) are not affected.
create or replace function public.guard_graded_status() returns trigger language plpgsql as $$
begin
  if current_user = 'authenticated' and new.status is distinct from old.status
     and (new.status = 'graded' or old.status = 'graded')
     and coalesce(public.staff_role(), '') not in ('lecturer','coordinator') then
    raise exception 'Only lecturers can mark a report graded.';
  end if;
  return new;
end $$;
drop trigger if exists guard_graded_status on public.submissions;
create trigger guard_graded_status before update on public.submissions for each row execute function public.guard_graded_status();

drop policy if exists p on public.pages;
create policy p on public.pages for select using (public.staff_role() is not null);

drop policy if exists p on public.graders;
create policy p on public.graders for select using (public.staff_role() is not null);
drop policy if exists p2 on public.graders;
create policy p2 on public.graders for all using (public.staff_role() = 'coordinator') with check (public.staff_role() = 'coordinator');

drop policy if exists p on public.llm_connections;
create policy p on public.llm_connections for select using (public.staff_role() is not null);
drop policy if exists p2 on public.llm_connections;
create policy p2 on public.llm_connections for all using (public.staff_role() = 'coordinator') with check (public.staff_role() = 'coordinator');

drop policy if exists p on public.settings;
create policy p on public.settings for select using (public.staff_role() is not null);
drop policy if exists p2 on public.settings;
create policy p2 on public.settings for all using (public.staff_role() = 'coordinator') with check (public.staff_role() = 'coordinator');

drop policy if exists p on public.proposals;
create policy p on public.proposals for select using (public.staff_role() is not null);
drop policy if exists p2 on public.proposals;
create policy p2 on public.proposals for insert with check (public.staff_role() is not null);

drop policy if exists p on public.decisions;
create policy p on public.decisions for select using (public.staff_role() is not null);
drop policy if exists p2 on public.decisions;
create policy p2 on public.decisions for insert with check (public.staff_role() in ('lecturer','coordinator'));

drop policy if exists p on public.llm_keys;
create policy p on public.llm_keys for select using (lower(owner) = lower(auth.jwt() ->> 'email') and public.staff_role() is not null);
revoke insert, update, delete on public.llm_keys from anon, authenticated;

drop policy if exists p on public.events;
create policy p on public.events for insert with check (public.staff_role() is not null);
drop policy if exists p2 on public.events;
create policy p2 on public.events for select using (public.staff_role() = 'coordinator');

-- ---------------------------------------------------------------- storage: private bucket for page files
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reports', 'reports', false, 15728640, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- students (anon) may only ADD files, under a new folder; they cannot list, read or overwrite
drop policy if exists reports_insert on storage.objects;
create policy reports_insert on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'reports' and name ~ '^[0-9a-f-]{36}/page[0-9]{2}\.(jpg|png|webp|pdf)$');
drop policy if exists reports_staff_read on storage.objects;
create policy reports_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'reports' and public.staff_role() is not null);

-- ---------------------------------------------------------------- functions students call
drop function if exists public.submit_report(uuid, text, text, jsonb);
create or replace function public.submit_report(p_id uuid, p_code text, p_case text, p_pages jsonb, p_train_consent boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare v_no text; v_code text := upper(trim(p_code)); v_n int; p jsonb; i int := 0;
begin
  if v_code !~ '^[A-Z0-9-]{4,20}$' then raise exception 'Submission code: 4 to 20 letters, digits or -.'; end if;
  if p_case not in ('chest_pain','dyspnea','abdominal_pain','syncope','altered_mental_status','headache','trauma','other') then
    raise exception 'Unknown case type.'; end if;
  if jsonb_array_length(p_pages) < 1 or jsonb_array_length(p_pages) > 10 then raise exception 'Upload 1 to 10 files.'; end if;
  if exists (select 1 from submissions where id = p_id) then raise exception 'Already submitted.'; end if;
  select count(*) into v_n from storage.objects where bucket_id = 'reports' and name like p_id::text || '/%';
  if v_n <> jsonb_array_length(p_pages) then raise exception 'Files did not all upload; please try again.'; end if;
  v_no := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
  insert into submissions(id, report_no, code, case_type, train_consent) values (p_id, v_no, v_code, p_case, coalesce(p_train_consent, false));
  for p in select * from jsonb_array_elements(p_pages) loop
    insert into pages(submission_id, idx, storage_path, content_type) values (p_id, i, p ->> 'path', p ->> 'type');
    i := i + 1;
  end loop;
  insert into events(actor, submission_id, action, detail) values ('code:' || v_code, p_id, 'submit', jsonb_build_object('pages', i));
  return v_no;
end $$;
grant execute on function public.submit_report(uuid, text, text, jsonb, boolean) to anon, authenticated;

create or replace function public.status_by_code(p_code text)
returns table(report_no text, case_type text, created_at timestamptz, graded boolean, decided_by text, grader_name text, levels jsonb)
language sql stable security definer set search_path = public as $$
  select s.report_no, s.case_type, s.created_at, (s.status = 'graded' and s.released),
         case when s.status = 'graded' and s.released then (select d.decided_by_name from decisions d where d.submission_id = s.id order by d.id desc limit 1) end,
         case when s.status = 'graded' and s.released then (select d.grader_name from decisions d where d.submission_id = s.id order by d.id desc limit 1) end,
         case when s.status = 'graded' and s.released then
           (select jsonb_object_agg(x.part, jsonb_build_object('level', x.final_level, 'comment', x.comment))
              from (select distinct on (part) part, final_level, comment from decisions where submission_id = s.id order by part, id desc) x)
         end
  from submissions s where s.code = upper(trim(p_code)) and s.purpose = 'student' order by s.created_at
$$;
grant execute on function public.status_by_code(text) to anon, authenticated;

-- ---------------------------------------------------------------- functions staff call
create or replace function public.set_released(p_id uuid, p_released boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.staff_role() not in ('lecturer','coordinator') then raise exception 'Only lecturers can release grades.'; end if;
  if not exists (select 1 from submissions where id = p_id and status = 'graded') then raise exception 'Grade the report first.'; end if;
  update submissions set released = p_released where id = p_id;
  insert into events(submission_id, action) values (p_id, case when p_released then 'release' else 'unrelease' end);
end $$;
grant execute on function public.set_released(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- training data (coordinator only)
-- A past report graded on paper, added for training. Consent (or ethics approval) must be confirmed.
create or replace function public.add_training_report(p_id uuid, p_case text, p_pages jsonb, p_note text, p_consent boolean)
returns text language plpgsql security definer set search_path = public as $$
declare v_no text; v_n int; p jsonb; i int := 0;
begin
  if public.staff_role() is distinct from 'coordinator' then raise exception 'Only the course coordinator can add training reports.'; end if;
  if not coalesce(p_consent, false) then raise exception 'Confirm consent or ethics approval for training use first.'; end if;
  if p_case not in ('chest_pain','dyspnea','abdominal_pain','syncope','altered_mental_status','headache','trauma','other') then raise exception 'Unknown case type.'; end if;
  if jsonb_array_length(p_pages) < 1 or jsonb_array_length(p_pages) > 10 then raise exception 'Upload 1 to 10 files.'; end if;
  select count(*) into v_n from storage.objects where bucket_id = 'reports' and name like p_id::text || '/%';
  if v_n <> jsonb_array_length(p_pages) then raise exception 'Files did not all upload; please try again.'; end if;
  v_no := 'T' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
  insert into submissions(id, report_no, code, case_type, purpose, train_consent, source_note)
    values (p_id, v_no, 'TRAINING', p_case, 'training', true, nullif(trim(p_note), ''));
  for p in select * from jsonb_array_elements(p_pages) loop
    insert into pages(submission_id, idx, storage_path, content_type) values (p_id, i, p ->> 'path', p ->> 'type');
    i := i + 1;
  end loop;
  insert into events(submission_id, action, detail) values (p_id, 'training_add', jsonb_build_object('pages', i, 'note', p_note));
  return v_no;
end $$;
grant execute on function public.add_training_report(uuid, text, jsonb, text, boolean) to authenticated;

-- Consent and train/test split. Once the split is locked, no report changes side and the test set takes no new reports.
create or replace function public.set_training(p_id uuid, p_consent boolean, p_split text) returns void
language plpgsql security definer set search_path = public as $$
declare v_old text; v_locked boolean := exists (select 1 from settings where key = 'split_locked_at');
begin
  if public.staff_role() is distinct from 'coordinator' then raise exception 'Only the course coordinator can change training data.'; end if;
  if p_split is not null and p_split not in ('train','test') then raise exception 'Split must be train or test.'; end if;
  select split into v_old from submissions where id = p_id;
  if not found then raise exception 'No such report.'; end if;
  if v_locked and v_old is not null and v_old is distinct from p_split then raise exception 'The split is locked: a report cannot change side.'; end if;
  if v_locked and v_old is null and p_split = 'test' then raise exception 'The split is locked: the test set takes no new reports.'; end if;
  update submissions set train_consent = coalesce(p_consent, false), split = p_split where id = p_id;
  insert into events(submission_id, action, detail) values (p_id, 'training_set', jsonb_build_object('consent', p_consent, 'split', p_split));
end $$;
grant execute on function public.set_training(uuid, boolean, text) to authenticated;

create or replace function public.lock_split() returns text
language plpgsql security definer set search_path = public as $$
declare v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'); v_test int; v_train int;
begin
  if public.staff_role() is distinct from 'coordinator' then raise exception 'Only the course coordinator can lock the split.'; end if;
  if exists (select 1 from settings where key = 'split_locked_at') then raise exception 'The split is already locked.'; end if;
  select count(*) filter (where split = 'test'), count(*) filter (where split = 'train') into v_test, v_train from submissions where train_consent;
  if v_test = 0 or v_train = 0 then raise exception 'Put reports in both the train and the test set first.'; end if;
  insert into settings(key, value) values ('split_locked_at', v_at);
  insert into events(action, detail) values ('split_lock', jsonb_build_object('train', v_train, 'test', v_test));
  return v_at;
end $$;
grant execute on function public.lock_split() to authenticated;

-- the lock cannot be undone from the app, so the test set stays frozen
create or replace function public.keep_split_lock() returns trigger language plpgsql as $$
begin
  if old.key = 'split_locked_at' then raise exception 'The train/test split is locked and cannot be unlocked.'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists keep_split_lock on public.settings;
create trigger keep_split_lock before update or delete on public.settings for each row execute function public.keep_split_lock();

-- ---------------------------------------------------------------- LLM keys (staff bring their own)
-- Staff (coordinator, lecturers, TAs) save their own key for a connection the coordinator approved.
-- An empty key removes it. The key goes into Supabase Vault; nobody can read it back through the app.
create or replace function public.save_llm_key(p_connection uuid, p_key text, p_shared boolean default false)
returns text language plpgsql security definer set search_path = public, vault as $$
declare v_owner text; v_id uuid; v_key text := nullif(trim(coalesce(p_key, '')), ''); v_last4 text;
begin
  if public.staff_role() is null then raise exception 'Only staff can save LLM keys.'; end if;
  if p_shared and public.staff_role() <> 'coordinator' then raise exception 'Only the course coordinator can set the shared key.'; end if;
  if not exists (select 1 from llm_connections where id = p_connection and approved) then raise exception 'Choose an LLM the coordinator has approved.'; end if;
  v_owner := case when p_shared then '__shared__' else lower(auth.jwt() ->> 'email') end;
  select secret_id into v_id from llm_keys where owner = v_owner and connection_id = p_connection;
  if v_key is null then
    if v_id is not null then delete from vault.secrets where id = v_id; end if;
    delete from llm_keys where owner = v_owner and connection_id = p_connection;
    if p_shared then update llm_connections set shared_key_last4 = null where id = p_connection; end if;
    insert into events(action, detail) values ('llm_key_removed', jsonb_build_object('connection', p_connection, 'shared', p_shared));
    return null;
  end if;
  if length(v_key) < 8 then raise exception 'That does not look like an API key.'; end if;
  v_last4 := right(v_key, 4);
  if v_id is null then
    v_id := vault.create_secret(v_key, 'llm:' || v_owner || ':' || p_connection::text, 'LLM API key for the case report app');
    insert into llm_keys(owner, connection_id, secret_id, last4) values (v_owner, p_connection, v_id, v_last4);
  else
    perform vault.update_secret(v_id, v_key);
    update llm_keys set last4 = v_last4, updated_at = now() where owner = v_owner and connection_id = p_connection;
  end if;
  if p_shared then update llm_connections set shared_key_last4 = v_last4 where id = p_connection; end if;
  insert into events(action, detail) values ('llm_key_saved', jsonb_build_object('connection', p_connection, 'shared', p_shared));
  return v_last4;
end $$;
grant execute on function public.save_llm_key(uuid, text, boolean) to authenticated;

-- Only the Edge Function (service role) can read a key: the caller's own key first, then the shared key.
create or replace function public.llm_key_for(p_connection uuid, p_email text)
returns table(api_key text, source text) language sql stable security definer set search_path = public, vault as $$
  select d.decrypted_secret, case when k.owner = '__shared__' then 'shared' else 'own' end
  from llm_keys k join vault.decrypted_secrets d on d.id = k.secret_id
  where k.connection_id = p_connection and k.owner in (lower(p_email), '__shared__')
  order by (k.owner = '__shared__') limit 1
$$;
revoke execute on function public.llm_key_for(uuid, text) from public, anon, authenticated;
grant execute on function public.llm_key_for(uuid, text) to service_role;

-- ---------------------------------------------------------------- starting data
-- Graders are separate services. Add them in the app (Staff > settings > Add a grader service).
insert into public.settings(key, value) values ('active_grader', 'off') on conflict (key) do nothing;

-- ---------------------------------------------------------------- first coordinator: edit, then run
-- insert into public.staff(email, name, role) values ('your.name@gmail.com', 'Your name', 'coordinator');
