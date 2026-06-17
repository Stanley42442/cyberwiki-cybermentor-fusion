-- ============================================================
-- Add extraction_failure_reason to contributions
-- Run in: Supabase SQL editor / supabase db push --linked for
--         project edksbqtouccmbvlrtnsw
--
-- extraction_status already supports an informal 'in_progress' /
-- 'complete' convention (set by supabase/functions/extract-concepts).
-- This adds a third value, 'failed_low_quality', for documents that
-- produced no real extractable content — almost always because the
-- source file had equations/diagrams/text rendered as images rather
-- than selectable text (common with Google Docs / Gemini exports).
-- extraction_failure_reason carries the human-readable explanation
-- so it can be shown directly in the admin contribution review queue.
-- ============================================================

ALTER TABLE public.contributions
  ADD COLUMN IF NOT EXISTS extraction_failure_reason TEXT;
