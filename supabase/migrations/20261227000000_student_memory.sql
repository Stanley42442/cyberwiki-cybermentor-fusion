-- Structured, student-controlled learning memory and background updater throttles.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.student_memory (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{"v":1,"global":{"teaching_style":[],"examples":[],"pace":[]},"courses":{}}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.student_memory enable row level security;
drop policy if exists student_memory_select_own on public.student_memory;
create policy student_memory_select_own on public.student_memory for select to authenticated
  using ((select auth.uid()) = user_id);
revoke all on table public.student_memory from anon, authenticated;
grant select on table public.student_memory to authenticated;
grant all on table public.student_memory to service_role;

create table if not exists public.student_memory_update_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  call_count integer not null default 0 check (call_count between 0 and 20),
  in_progress boolean not null default false,
  lock_at timestamptz,
  primary key (user_id, day)
);
alter table public.student_memory_update_limits enable row level security;
drop policy if exists student_memory_update_limits_deny_clients on public.student_memory_update_limits;
create policy student_memory_update_limits_deny_clients on public.student_memory_update_limits
  for all to anon, authenticated using (false) with check (false);
revoke all on table public.student_memory_update_limits from anon, authenticated;
grant all on table public.student_memory_update_limits to service_role;

create table if not exists public.student_memory_update_cursors (
  user_id uuid not null references auth.users(id) on delete cascade,
  chat_key text not null check (char_length(chat_key) between 1 and 300),
  student_turn_count integer not null default 0 check (student_turn_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, chat_key)
);
alter table public.student_memory_update_cursors enable row level security;
drop policy if exists student_memory_update_cursors_deny_clients on public.student_memory_update_cursors;
create policy student_memory_update_cursors_deny_clients on public.student_memory_update_cursors
  for all to anon, authenticated using (false) with check (false);
revoke all on table public.student_memory_update_cursors from anon, authenticated;
grant all on table public.student_memory_update_cursors to service_role;

create or replace function public.begin_student_memory_update(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare acquired boolean;
begin
  if p_user_id is null then return false; end if;
  insert into public.student_memory_update_limits(user_id, day, call_count, in_progress, lock_at)
  values (p_user_id, (now() at time zone 'utc')::date, 1, true, now())
  on conflict (user_id, day) do update
    set call_count = student_memory_update_limits.call_count + 1, in_progress = true, lock_at = now()
    where student_memory_update_limits.call_count < 20
      and (student_memory_update_limits.in_progress = false or student_memory_update_limits.lock_at < now() - interval '2 minutes')
  returning true into acquired;
  return coalesce(acquired, false);
end;
$$;
create or replace function public.finish_student_memory_update(p_user_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.student_memory_update_limits set in_progress = false, lock_at = null
  where user_id = p_user_id and day = (now() at time zone 'utc')::date;
$$;
revoke all on function public.begin_student_memory_update(uuid) from public, anon, authenticated;
revoke all on function public.finish_student_memory_update(uuid) from public, anon, authenticated;
grant execute on function public.begin_student_memory_update(uuid) to service_role;
grant execute on function public.finish_student_memory_update(uuid) to service_role;
