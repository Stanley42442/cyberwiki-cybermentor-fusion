# Phase 3 — lesson-card sections, overview and quiz storage

## Purpose
Additive schema for prebuilt sectioned subtopic cards and end-of-subtopic quizzes. This migration is prepared for Claude to apply after review; ChatGPT must not apply it.

## Objects created/changed/dropped
- Added nullable `public.lesson_cards.overview jsonb`.
- Created `public.quiz_questions` with card/section ownership, question type, position, prompt, JSON options and draft/approved status.
- Created `public.quiz_answer_keys` for correct options, explanations and written marking points.
- Created `public.quiz_attempts` for per-user locked answers, grading state and results.
- Added indexes, grants and RLS policies. No existing tables or rows are deleted or rewritten.

## Tables touched
- `lesson_cards`: additive nullable column only.
- `quiz_questions`, `quiz_answer_keys`, `quiz_attempts`: new tables only.

## Data touched (rows)
None. No existing cards, questions, attempts, or student data are modified by this migration.

## RLS impact
- Quiz questions: authenticated students can select approved rows only; admins can read/manage drafts; service role can manage all.
- Answer keys: SELECT is granted to authenticated so the admin browser can reach the table, but the only authenticated SELECT policy is admin-only. Ordinary students receive zero rows. `anon` has no grant. Service role can manage all.
- Attempts: authenticated users can select only their own attempts; admins can read all. Authenticated users receive SELECT only; all attempt writes are service-role only.
- RLS is enabled on all three new tables. Explicit grants are included because grants and RLS are separate controls.

## Rollback
Apply `supabase/migrations/down/20261225000000_lesson_card_sections_and_quizzes.down.sql`. This drops the three new quiz tables and the nullable overview column. It is a schema rollback and will discard data written to these Phase 3 objects after deployment.

## Acceptance SQL
Replace `<ADMIN_UUID>`, `<STUDENT_UUID>`, `<OTHER_USER_UUID>`, `<CARD_UUID>` and `<SECTION_UUID>` with existing IDs. The card and section must belong to the same subtopic; the card and section must be approved for the student visibility check. The admin and two student IDs must exist in `auth.users`. Run as the database owner. Test fixtures are inserted inside the transaction and removed by the final rollback.

```sql
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- Temporary fixtures only; the final ROLLBACK removes all of them.
update public.lesson_cards set status = 'approved' where id in ('<CARD_UUID>'::uuid, '<SECTION_UUID>'::uuid);
insert into public.quiz_questions (id, card_id, section_id, type, position, prompt, options, status)
values
  ('<MCQ_ID>'::uuid, '<CARD_UUID>'::uuid, '<SECTION_UUID>'::uuid, 'mcq', 1,
   'Which statement is supported by this section?', '["A","B","C","D"]'::jsonb, 'approved'),
  ('<DRAFT_ID>'::uuid, '<CARD_UUID>'::uuid, '<SECTION_UUID>'::uuid, 'mcq', 2,
   'Which draft statement is supported?', '["A","B","C","D"]'::jsonb, 'draft');

insert into public.quiz_answer_keys (question_id, correct_option, explanation, marking_points)
values
  ('<MCQ_ID>'::uuid, 1, 'The section supports option B.', '[]'::jsonb),
  ('<DRAFT_ID>'::uuid, 0, 'Draft-only explanation.', '[]'::jsonb);

insert into public.quiz_attempts (user_id, card_id, status)
values
  ('<STUDENT_UUID>'::uuid, '<CARD_UUID>'::uuid, 'mcq_locked'),
  ('<OTHER_USER_UUID>'::uuid, '<CARD_UUID>'::uuid, 'mcq_locked');

-- Student: approved questions visible; draft questions and answer keys hidden.
select set_config('request.jwt.claims',
  '{"sub":"<STUDENT_UUID>","role":"authenticated"}', true);
set local role authenticated;
select count(*) as approved_questions_visible
from public.quiz_questions where id = '<MCQ_ID>'::uuid; -- expect 1
select count(*) as draft_questions_visible
from public.quiz_questions where id = '<DRAFT_ID>'::uuid; -- expect 0
select count(*) as answer_keys_visible
from public.quiz_answer_keys; -- expect 0
select count(*) as own_attempts_visible
from public.quiz_attempts where user_id = '<STUDENT_UUID>'::uuid; -- expect 1
select count(*) as other_attempts_visible
from public.quiz_attempts where user_id = '<OTHER_USER_UUID>'::uuid; -- expect 0
select has_table_privilege(current_user, 'public.quiz_attempts', 'INSERT') as can_insert_attempts; -- expect false
select has_table_privilege(current_user, 'public.quiz_answer_keys', 'INSERT') as can_insert_answer_keys; -- expect false

reset role;

-- Admin: draft questions, answer keys and all attempts are reviewable.
select set_config('request.jwt.claims',
  '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
set local role authenticated;
select public.is_admin((select auth.uid())) as admin_claim_is_valid; -- expect true
select count(*) as admin_can_see_draft
from public.quiz_questions where id = '<DRAFT_ID>'::uuid; -- expect 1
select count(*) as admin_can_read_answer_key
from public.quiz_answer_keys where question_id = '<MCQ_ID>'::uuid; -- expect 1
select count(*) as admin_can_read_all_attempts
from public.quiz_attempts; -- expect 2

reset role;
rollback;
```

