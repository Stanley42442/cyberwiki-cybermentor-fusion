-- Add contribution_type to distinguish what kind of material a student is submitting.
-- This lets us handle study guides, class notes, and past questions differently
-- during study note generation.

ALTER TABLE contributions
  ADD COLUMN IF NOT EXISTS contribution_type TEXT NOT NULL DEFAULT 'class_notes'
    CHECK (contribution_type IN (
      'study_note',        -- A complete study guide or textbook chapter
      'class_notes',       -- Notes taken during a lecture (default)
      'exam_past_questions', -- Past exam or test papers
      'assignment',        -- Coursework / assignments
      'other'              -- Anything else
    ));

COMMENT ON COLUMN contributions.contribution_type IS
  'Type of material contributed. Affects how study notes are generated from it.';
