-- Phase 3b rollback. This removes fact-check review state and stored source snapshots.
drop table if exists public.lesson_card_reviews;
