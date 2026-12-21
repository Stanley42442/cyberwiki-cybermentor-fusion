-- v2 fast-AI: lesson cards + bubble map (concept graph) + per-student concept memory.
-- ADDITIVE ONLY: creates new tables, touches nothing existing. Safe to run on the live project.
-- Idempotent: safe to re-run.

-- 1. LESSON CARDS — pre-planned teaching content, hierarchical (topic > subtopic > point)
CREATE TABLE IF NOT EXISTS public.lesson_cards (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  topic_id    UUID REFERENCES public.course_topics(id) ON DELETE SET NULL,
  parent_id   UUID REFERENCES public.lesson_cards(id) ON DELETE CASCADE,
  level       TEXT NOT NULL DEFAULT 'subtopic' CHECK (level IN ('topic','subtopic','point')),
  title       TEXT NOT NULL,
  position    INT  NOT NULL DEFAULT 0,          -- teaching timeline order within parent
  content     TEXT NOT NULL DEFAULT '',          -- canonical lesson text (same for all students)
  key_points  JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_refs JSONB NOT NULL DEFAULT '[]'::jsonb, -- chunk / contribution ids it was built from
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lesson_cards_course_order ON public.lesson_cards(course_id, parent_id, position);
CREATE INDEX IF NOT EXISTS idx_lesson_cards_topic        ON public.lesson_cards(topic_id);

-- 2. BUBBLE MAP — concept nodes and edges
CREATE TABLE IF NOT EXISTS public.concept_nodes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id  TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  card_id    UUID REFERENCES public.lesson_cards(id) ON DELETE SET NULL,
  label      TEXT NOT NULL,
  summary    TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (course_id, label)
);
CREATE INDEX IF NOT EXISTS idx_concept_nodes_course ON public.concept_nodes(course_id);

CREATE TABLE IF NOT EXISTS public.concept_edges (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  from_id   UUID NOT NULL REFERENCES public.concept_nodes(id) ON DELETE CASCADE,
  to_id     UUID NOT NULL REFERENCES public.concept_nodes(id) ON DELETE CASCADE,
  relation  TEXT NOT NULL DEFAULT 'related',   -- prerequisite | part_of | related | example_of
  UNIQUE (from_id, to_id, relation)
);
CREATE INDEX IF NOT EXISTS idx_concept_edges_from ON public.concept_edges(from_id);
CREATE INDEX IF NOT EXISTS idx_concept_edges_to   ON public.concept_edges(to_id);

-- 3. PER-STUDENT CONCEPT MEMORY — what this student knows / struggled with
CREATE TABLE IF NOT EXISTS public.student_concept_state (
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  node_id    UUID NOT NULL REFERENCES public.concept_nodes(id) ON DELETE CASCADE,
  mastery    SMALLINT NOT NULL DEFAULT 0 CHECK (mastery BETWEEN 0 AND 100),
  note       TEXT,
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, node_id)
);

-- RLS
ALTER TABLE public.lesson_cards          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concept_nodes         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concept_edges         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_concept_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read approved lesson cards" ON public.lesson_cards;
CREATE POLICY "Read approved lesson cards" ON public.lesson_cards
  FOR SELECT TO authenticated USING (status = 'approved' OR public.is_admin(auth.uid()));
DROP POLICY IF EXISTS "Admins manage lesson cards" ON public.lesson_cards;
CREATE POLICY "Admins manage lesson cards" ON public.lesson_cards
  FOR ALL TO authenticated USING (public.is_admin(auth.uid())) WITH CHECK (public.is_admin(auth.uid()));
DROP POLICY IF EXISTS "Service role manages lesson cards" ON public.lesson_cards;
CREATE POLICY "Service role manages lesson cards" ON public.lesson_cards
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Read concept nodes" ON public.concept_nodes;
CREATE POLICY "Read concept nodes" ON public.concept_nodes FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Service role manages concept nodes" ON public.concept_nodes;
CREATE POLICY "Service role manages concept nodes" ON public.concept_nodes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Read concept edges" ON public.concept_edges;
CREATE POLICY "Read concept edges" ON public.concept_edges FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Service role manages concept edges" ON public.concept_edges;
CREATE POLICY "Service role manages concept edges" ON public.concept_edges
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Users manage own concept state" ON public.student_concept_state;
CREATE POLICY "Users manage own concept state" ON public.student_concept_state
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Service role manages concept state" ON public.student_concept_state;
CREATE POLICY "Service role manages concept state" ON public.student_concept_state
  FOR ALL TO service_role USING (true) WITH CHECK (true);
