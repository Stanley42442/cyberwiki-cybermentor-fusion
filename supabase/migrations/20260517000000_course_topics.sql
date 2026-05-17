-- Migration: create course_topics table (idempotent)
-- Safe to run even if the table already exists from a previous session.

CREATE TABLE IF NOT EXISTS public.course_topics (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id      TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  slug           TEXT NOT NULL,
  description    TEXT,
  topic_order    INT NOT NULL DEFAULT 0,
  source_section TEXT,
  extracted_at   TIMESTAMPTZ DEFAULT now()
);

-- Add the unique constraint separately so it's applied even if the table
-- already exists without it (the upsert onConflict requires this).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'course_topics_course_id_slug_key'
      AND conrelid = 'public.course_topics'::regclass
  ) THEN
    ALTER TABLE public.course_topics ADD CONSTRAINT course_topics_course_id_slug_key UNIQUE (course_id, slug);
  END IF;
END $$;

ALTER TABLE public.course_topics ENABLE ROW LEVEL SECURITY;

-- Authenticated users can read topics (needed by TutorPage)
DROP POLICY IF EXISTS "Authenticated users can read course topics" ON public.course_topics;
CREATE POLICY "Authenticated users can read course topics"
  ON public.course_topics FOR SELECT TO authenticated USING (true);

-- Service role (edge functions) can write
DROP POLICY IF EXISTS "Service role can manage course topics" ON public.course_topics;
CREATE POLICY "Service role can manage course topics"
  ON public.course_topics FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_course_topics_course_id
  ON public.course_topics(course_id, topic_order);
