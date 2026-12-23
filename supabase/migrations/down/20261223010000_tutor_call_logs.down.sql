set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $$
declare
  scheduled_job_id bigint;
begin
  select jobid into scheduled_job_id
  from cron.job
  where jobname = 'delete-old-tutor-call-logs'
  limit 1;

  if scheduled_job_id is not null then
    perform cron.unschedule(scheduled_job_id);
  end if;
end;
$$;

drop policy if exists "Admins can read tutor call logs" on public.tutor_call_logs;
drop table if exists public.tutor_call_logs;
