-- Durable tutor output for client disconnects and app reloads.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.tutor_replies (
  user_id uuid not null references auth.users(id) on delete cascade,
  action_id uuid not null,
  status text not null default 'generating'
    check (status in ('generating', 'done', 'failed', 'cancelled')),
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, action_id)
);

create index if not exists idx_tutor_replies_updated_at
  on public.tutor_replies(user_id, updated_at desc);

alter table public.tutor_replies enable row level security;

drop policy if exists "Users read own tutor replies" on public.tutor_replies;
create policy "Users read own tutor replies" on public.tutor_replies
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users cancel own tutor replies" on public.tutor_replies;
create policy "Users cancel own tutor replies" on public.tutor_replies
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and status = 'cancelled');

revoke all on table public.tutor_replies from public, anon, authenticated;
grant select on table public.tutor_replies to authenticated;
-- Column-level permission prevents clients from changing body, ownership or timestamps.
grant update (status) on table public.tutor_replies to authenticated;
grant all on table public.tutor_replies to service_role;

-- Keep the durable reply table bounded without relying on a scheduled cleanup job.
create or replace function public.prune_old_tutor_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.tutor_replies
  where user_id = new.user_id
    and created_at < now() - interval '24 hours';
  return new;
end;
$$;

revoke all on function public.prune_old_tutor_replies() from public, anon, authenticated;

drop trigger if exists prune_old_tutor_replies_before_insert on public.tutor_replies;
create trigger prune_old_tutor_replies_before_insert
  before insert on public.tutor_replies
  for each row execute function public.prune_old_tutor_replies();
