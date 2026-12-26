-- Phase 3b: source-backed fact-check state for draft lesson cards.
-- Additive only. Claude applies this migration after reviewing the code.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.lesson_card_reviews (
  card_id uuid primary key references public.lesson_cards(id) on delete cascade,
  source_content text not null,
  findings jsonb not null default '[]'::jsonb
    check (jsonb_typeof(findings) = 'array'),
  content_hash text not null,
  checked_at timestamptz,
  writer_model text,
  unmatched_count integer not null default 0 check (unmatched_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.lesson_card_reviews enable row level security;

drop policy if exists "Admins read lesson card reviews" on public.lesson_card_reviews;
create policy "Admins read lesson card reviews" on public.lesson_card_reviews
  for select to authenticated
  using (public.is_admin((select auth.uid())));

drop policy if exists "Service role manages lesson card reviews" on public.lesson_card_reviews;
create policy "Service role manages lesson card reviews" on public.lesson_card_reviews
  for all to service_role
  using (true)
  with check (true);

-- Grants control table reachability; RLS limits authenticated reads to admins.
revoke all on table public.lesson_card_reviews from anon, authenticated;
grant select on table public.lesson_card_reviews to authenticated;
grant all on table public.lesson_card_reviews to service_role;
