-- Track which contribution IDs were included in each study note generation.
-- This enables the incremental update feature:
-- admin can add new contributions without regenerating from scratch.

ALTER TABLE study_notes
  ADD COLUMN IF NOT EXISTS included_contribution_ids uuid[] DEFAULT '{}';

-- Index so we can quickly check membership
CREATE INDEX IF NOT EXISTS idx_study_notes_included_ids
  ON study_notes USING GIN (included_contribution_ids);
