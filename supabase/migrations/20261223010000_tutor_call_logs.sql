set local lock_timeout = '3s';
set local statement_timeout = '30s';

create extension if not exists pg_cron with schema pg_catalog;

create table if not exists public.tutor_call_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  request_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  client text not null default 'unknown',
  kind text not null default 'teach',
  provider text not null,
  model text not null,
  outcome text not null check (outcome in ('ok', 'lost_hedge', 'failed', 'truncated')),
  system_prompt text not null default '',
  contents jsonb not null default '[]'::jsonb,
  output text not null default '',
  finish_reason text,
  ttft_ms integer check (ttft_ms is null or ttft_ms >= 0),
  total_ms integer not null default 0 check (total_ms >= 0),
  error text,
  constraint tutor_call_logs_system_prompt_length check (char_length(system_prompt) <= 100000),
  constraint tutor_call_logs_output_length check (char_length(output) <= 100000),
  constraint tutor_call_logs_error_length check (error is null or char_length(error) <= 100000)
);

create index if not exists tutor_call_logs_created_at_idx
  on public.tutor_call_logs (created_at desc);
create index if not exists tutor_call_logs_request_id_idx
  on public.tutor_call_logs (request_id);

alter table public.tutor_call_logs enable row level security;

revoke all on table public.tutor_call_logs from anon, authenticated;
grant select on table public.tutor_call_logs to authenticated;
grant all on table public.tutor_call_logs to service_role;

drop policy if exists "Admins can read tutor call logs" on public.tutor_call_logs;
create policy "Admins can read tutor call logs"
  on public.tutor_call_logs
  for select
  to authenticated
  using ((select public.is_admin()));

do $$
begin
  if not exists (
    select 1 from cron.job where jobname = 'delete-old-tutor-call-logs'
  ) then
    perform cron.schedule(
      'delete-old-tutor-call-logs',
      '0 3 * * *',
      $job$delete from public.tutor_call_logs where created_at < now() - interval '30 days'$job$
    );
  end if;
end;
$$;
