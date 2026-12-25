-- Phase 3: additive storage for prebuilt lesson-card overviews and quizzes.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- Existing lesson_cards rows remain untouched. Only subtopic cards use overview.
alter table public.lesson_cards
  add column if not exists overview jsonb;

create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.lesson_cards(id) on delete cascade,
  section_id uuid not null references public.lesson_cards(id) on delete cascade,
  type text not null check (type in ('mcq', 'written')),
  position integer not null check (position > 0),
  prompt text not null check (length(btrim(prompt)) >= 15),
  options jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint quiz_questions_card_section_type_position_key unique (card_id, section_id, type, position),
  constraint quiz_questions_options_array check (jsonb_typeof(options) = 'array')
);
create index if not exists idx_quiz_questions_card_status
  on public.quiz_questions(card_id, status, position);
create index if not exists idx_quiz_questions_section_order
  on public.quiz_questions(section_id, type, position);

create table if not exists public.quiz_answer_keys (
  question_id uuid primary key references public.quiz_questions(id) on delete cascade,
  correct_option smallint,
  explanation text not null default '',
  marking_points jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint quiz_answer_keys_correct_option_range
    check (correct_option is null or correct_option between 0 and 3),
  constraint quiz_answer_keys_marking_points_array
    check (jsonb_typeof(marking_points) = 'array')
);
create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null references public.lesson_cards(id) on delete cascade,
  mcq_answers jsonb not null default '{}'::jsonb,
  written_answers jsonb not null default '{}'::jsonb,
  results jsonb not null default '{}'::jsonb,
  status text not null default 'mcq_locked'
    check (status in ('mcq_locked', 'grading_pending', 'graded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  graded_at timestamptz,
  constraint quiz_attempts_mcq_answers_object check (jsonb_typeof(mcq_answers) = 'object'),
  constraint quiz_attempts_written_answers_object check (jsonb_typeof(written_answers) = 'object'),
  constraint quiz_attempts_results_object check (jsonb_typeof(results) = 'object')
);
create index if not exists idx_quiz_attempts_user_card_created
  on public.quiz_attempts(user_id, card_id, created_at desc);
create index if not exists idx_quiz_attempts_card_status
  on public.quiz_attempts(card_id, status);

alter table public.quiz_questions enable row level security;
alter table public.quiz_answer_keys enable row level security;
alter table public.quiz_attempts enable row level security;

drop policy if exists "Students read approved quiz questions" on public.quiz_questions;
create policy "Students read approved quiz questions" on public.quiz_questions
  for select to authenticated using (
    status = 'approved'
    and exists (
      select 1 from public.lesson_cards card
      where card.id = quiz_questions.card_id and card.status = 'approved'
    )
    and exists (
      select 1 from public.lesson_cards section
      where section.id = quiz_questions.section_id
        and section.parent_id = quiz_questions.card_id
        and section.level = 'point'
        and section.status = 'approved'
    )
  );
drop policy if exists "Admins manage quiz questions" on public.quiz_questions;
create policy "Admins manage quiz questions" on public.quiz_questions
  for all to authenticated using (public.is_admin((select auth.uid())))
  with check (public.is_admin((select auth.uid())));
drop policy if exists "Service role manages quiz questions" on public.quiz_questions;
create policy "Service role manages quiz questions" on public.quiz_questions
  for all to service_role using (true) with check (true);

drop policy if exists "Admins read quiz answer keys" on public.quiz_answer_keys;
create policy "Admins read quiz answer keys" on public.quiz_answer_keys
  for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists "Service role manages quiz answer keys" on public.quiz_answer_keys;
create policy "Service role manages quiz answer keys" on public.quiz_answer_keys
  for all to service_role using (true) with check (true);

drop policy if exists "Users read own quiz attempts" on public.quiz_attempts;
create policy "Users read own quiz attempts" on public.quiz_attempts
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Admins read quiz attempts" on public.quiz_attempts;
create policy "Admins read quiz attempts" on public.quiz_attempts
  for select to authenticated using (public.is_admin((select auth.uid())));
drop policy if exists "Service role manages quiz attempts" on public.quiz_attempts;
create policy "Service role manages quiz attempts" on public.quiz_attempts
  for all to service_role using (true) with check (true);

-- Explicit grants: RLS decides which rows; grants decide whether a role can reach the table.
revoke all on table public.quiz_questions from anon, authenticated;
grant select, insert, update, delete on table public.quiz_questions to authenticated;
grant all on table public.quiz_questions to service_role;

revoke all on table public.quiz_answer_keys from anon, authenticated;
-- Authenticated admins can reach the table; the SELECT policy below denies every student row.
grant select on table public.quiz_answer_keys to authenticated;
grant all on table public.quiz_answer_keys to service_role;

revoke all on table public.quiz_attempts from anon, authenticated;
grant select on table public.quiz_attempts to authenticated;
grant all on table public.quiz_attempts to service_role;
