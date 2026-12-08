-- Named chats per course, and tiered memory per conversation. Additive and re-runnable.
CREATE TABLE IF NOT EXISTS public.chat_threads (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id  text NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  topic_id   uuid NOT NULL REFERENCES public.course_topics(id) ON DELETE CASCADE,
  title      text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_threads_user_course ON public.chat_threads(user_id, course_id);
ALTER TABLE public.chat_threads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chat_threads_own ON public.chat_threads;
CREATE POLICY chat_threads_own ON public.chat_threads FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- summary = the story so far (rewritten); facts = durable records (only appended, never re-summarised)
CREATE TABLE IF NOT EXISTS public.chat_memory (
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chat_key   text NOT NULL,
  summary    text NOT NULL DEFAULT '',
  facts      jsonb NOT NULL DEFAULT '[]'::jsonb,
  covered    int  NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chat_key)
);
ALTER TABLE public.chat_memory ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chat_memory_own ON public.chat_memory;
CREATE POLICY chat_memory_own ON public.chat_memory FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
