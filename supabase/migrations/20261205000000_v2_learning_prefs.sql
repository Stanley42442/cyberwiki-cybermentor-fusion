-- v2: per-student choices for the starting test and progress tracking. Additive and safe to re-run.
CREATE TABLE IF NOT EXISTS public.student_learning_prefs (
  user_id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  monitoring       BOOLEAN NOT NULL DEFAULT false,
  placement_status TEXT NOT NULL DEFAULT 'skipped' CHECK (placement_status IN ('taken','skipped')),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.student_learning_prefs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own learning prefs" ON public.student_learning_prefs;
CREATE POLICY "Users manage own learning prefs" ON public.student_learning_prefs
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
