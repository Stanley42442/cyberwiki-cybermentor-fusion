-- Rollback Phase 3 additive quiz and overview schema.
-- This removes only objects introduced by 20261225000000_lesson_card_sections_and_quizzes.sql.
drop table if exists public.quiz_attempts;
drop table if exists public.quiz_answer_keys;
drop table if exists public.quiz_questions;
alter table public.lesson_cards drop column if exists overview;
