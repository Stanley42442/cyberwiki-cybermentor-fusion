# Phase 3b — lesson-card fact-check review storage

## Purpose
Add a private review record for each subtopic card so the builder can preserve the pre-section source text, store exact-quote fact-check findings, and prove which version of the sections and overview was checked. This is additive and does not alter existing lesson-card content.

## Objects created/changed/dropped
- Created `public.lesson_card_reviews` with:
  - `card_id`: primary key and cascading foreign key to `lesson_cards.id`.
  - `source_content`: the card's content before the section builder replaces it with joined sections.
  - `findings`: JSON array of findings, each containing an ID, section/overview target, exact quote, finding kind, reason and review status (`open|kept|deleted`).
  - `content_hash`: SHA-256 hash of the current ordered sections and overview.
  - `checked_at`: timestamp of the successful check; null means not checked or changed since the check.
  - `writer_model`: records which model generated the sections so the fact checker can select the other model.
  - `unmatched_count`: model findings rejected because the quoted text did not occur exactly in the checked content.
  - `created_at`, `updated_at`.
- No existing columns, policies, functions or tables are changed.

## Tables touched
- `lesson_cards`: referenced only; no rows or schema changed.
- `lesson_card_reviews`: new table.

## Data touched (rows)
None. No lesson cards, sections, quizzes, student records or review rows are created or modified by the migration.

## RLS impact
- RLS is enabled on `lesson_card_reviews`.
- Authenticated admins can SELECT via `public.is_admin((select auth.uid()))`.
- Authenticated non-admin students receive no rows.
- `anon` receives no table privileges.
- Authenticated clients receive no INSERT, UPDATE or DELETE privileges. The builder Edge Function uses the service role for writes.
- `service_role` receives full table privileges and an explicit all-operations policy.
- No security-definer function is introduced.

## Rollback
Apply `supabase/migrations/down/20261226000000_lesson_card_reviews.down.sql`. This drops the new review table and permanently removes its review findings and saved source snapshots. It does not alter lesson cards or quizzes.

## Acceptance SQL
Replace the placeholders with existing user/card IDs. The card must be a draft subtopic. Run as the database owner. The fixture row is inserted before changing role; the transaction ends with ROLLBACK.

```sql
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

insert into public.lesson_card_reviews (
  card_id, source_content, findings, content_hash, checked_at, writer_model, unmatched_count
) values (
  '<CARD_UUID>'::uuid,
  'Original draft card content for the review test.',
  '[{"id":"finding-1","section_id":"overview","quote":"Unsupported example sentence.","kind":"added_fact","reason":"Not in source.","status":"open"}]'::jsonb,
  'test-hash',
  now(),
  'gemma-4-31b-it',
  1
);

-- Student: the row is not visible and review writes are not granted.
select set_config('request.jwt.claims',
  '{"sub":"<STUDENT_UUID>","role":"authenticated"}', true);
set local role authenticated;
select count(*) as student_review_rows
from public.lesson_card_reviews where card_id = '<CARD_UUID>'::uuid; -- expect 0
select has_table_privilege(current_user, 'public.lesson_card_reviews', 'INSERT') as student_can_insert; -- expect false
select has_table_privilege(current_user, 'public.lesson_card_reviews', 'UPDATE') as student_can_update; -- expect false
reset role;

-- Admin: can read the same review record, but cannot write it directly.
select set_config('request.jwt.claims',
  '{"sub":"<ADMIN_UUID>","role":"authenticated"}', true);
set local role authenticated;
select public.is_admin((select auth.uid())) as admin_claim_is_valid; -- expect true
select count(*) as admin_review_rows
from public.lesson_card_reviews where card_id = '<CARD_UUID>'::uuid; -- expect 1
select has_table_privilege(current_user, 'public.lesson_card_reviews', 'INSERT') as admin_can_insert; -- expect false
reset role;

-- Service role can read and write; the edge function uses this role.
set local role service_role;
select count(*) as service_review_rows
from public.lesson_card_reviews where card_id = '<CARD_UUID>'::uuid; -- expect 1
select has_table_privilege(current_user, 'public.lesson_card_reviews', 'INSERT') as service_can_insert; -- expect true
select has_table_privilege(current_user, 'public.lesson_card_reviews', 'UPDATE') as service_can_update; -- expect true
reset role;

rollback;
```
