-- ============================================================
-- FEEDBACK & ISSUE TRACKING — Database Migration
-- Safe to re-run: IF NOT EXISTS + DROP POLICY IF EXISTS
-- ============================================================

-- ── FEEDBACK TABLE ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.feedback (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  category      TEXT NOT NULL DEFAULT 'other',
  title         TEXT NOT NULL,
  description   TEXT NOT NULL,
  contact_email TEXT,
  user_id       UUID REFERENCES auth.users ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'open',
  group_key     TEXT,
  upvotes       INTEGER DEFAULT 1,
  page_url      TEXT,
  created_at    TIMESTAMPTZ DEFAULT now(),
  resolved_at   TIMESTAMPTZ
);

-- Create indexes for grouping and filtering
CREATE INDEX IF NOT EXISTS idx_feedback_group_key ON public.feedback(group_key);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON public.feedback(status);
CREATE INDEX IF NOT EXISTS idx_feedback_category ON public.feedback(category);
CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON public.feedback(created_at DESC);

ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

-- Anyone can read all feedback (it's a public issue tracker)
DROP POLICY IF EXISTS "Anyone can read feedback" ON public.feedback;
CREATE POLICY "Anyone can read feedback"
  ON public.feedback FOR SELECT USING (true);

-- Anyone (even anonymous) can insert feedback
DROP POLICY IF EXISTS "Anyone can insert feedback" ON public.feedback;
CREATE POLICY "Anyone can insert feedback"
  ON public.feedback FOR INSERT WITH CHECK (true);

-- Only admins can update feedback (change status, mark as fixed)
DROP POLICY IF EXISTS "Admins can update feedback" ON public.feedback;
CREATE POLICY "Admins can update feedback"
  ON public.feedback FOR UPDATE USING (public.is_admin(auth.uid()));

-- Only admins can delete feedback
DROP POLICY IF EXISTS "Admins can delete feedback" ON public.feedback;
CREATE POLICY "Admins can delete feedback"
  ON public.feedback FOR DELETE USING (public.is_admin(auth.uid()));

-- ── DONE ─────────────────────────────────────────────────────
