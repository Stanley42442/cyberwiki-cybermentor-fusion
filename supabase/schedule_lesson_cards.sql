-- Run once in the Supabase SQL editor, after replacing the two <...> values.
-- Every 10 minutes from 01:00 to 03:50 UTC (02:00-04:50 Lagos): builds one missing topic per run,
-- so up to 18 topics a night. Cards are still saved as drafts for you to approve.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('build-lesson-cards-nightly', '*/10 1-3 * * *', $$
  select net.http_post(
    url     := 'https://edksbqtouccmbvlrtnsw.supabase.co/functions/v1/build-lesson-cards',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <ANON_KEY>',
      'x-cron-secret', '<CRON_SECRET>'),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);

-- To stop: select cron.unschedule('build-lesson-cards-nightly');
