-- supabase/migrations/20260515000000_contribution_dedup.sql
--
-- Prevents duplicate contributions at the database level.
-- The client-side check in contributions-context.tsx is the first line of
-- defence; this migration is the safety net for any direct API calls or
-- race conditions.
--
-- Two uniqueness rules:
--   1. Same author + same course + same title (case-insensitive) — catches
--      the same written contribution submitted more than once.
--   2. Same author + same course + same pdf_url — catches the same PDF file
--      uploaded more than once.
--
-- Both constraints are partial: they only apply to non-rejected contributions
-- so a student can resubmit after a rejection.
--
-- NOTE: Run `DELETE` to remove existing duplicates BEFORE applying these
-- constraints. The script below keeps the oldest row and removes newer copies.

-- ── 1. Remove existing duplicate titles ──────────────────────────────────────
DELETE FROM contributions
WHERE id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (
             PARTITION BY course_id, author_mat_number, lower(trim(title))
             ORDER BY submitted_at ASC  -- keep the earliest submission
           ) AS rn
    FROM contributions
    WHERE status <> 'admin_rejected'
  ) ranked
  WHERE rn > 1
);

-- ── 2. Remove existing duplicate PDF URLs ─────────────────────────────────────
DELETE FROM contributions
WHERE id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (
             PARTITION BY course_id, author_mat_number, pdf_url
             ORDER BY submitted_at ASC
           ) AS rn
    FROM contributions
    WHERE status <> 'admin_rejected'
      AND pdf_url IS NOT NULL
  ) ranked
  WHERE rn > 1
);

-- ── 3. Add unique index on title (case-insensitive, non-rejected only) ────────
CREATE UNIQUE INDEX IF NOT EXISTS contributions_unique_title
  ON contributions (course_id, author_mat_number, lower(trim(title)))
  WHERE status <> 'admin_rejected';

-- ── 4. Add unique index on pdf_url (non-rejected, non-null) ──────────────────
CREATE UNIQUE INDEX IF NOT EXISTS contributions_unique_pdf
  ON contributions (course_id, author_mat_number, pdf_url)
  WHERE status <> 'admin_rejected'
    AND pdf_url IS NOT NULL;
