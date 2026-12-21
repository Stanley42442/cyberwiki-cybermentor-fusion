-- v2: atomic AI quota, per-student delivery style, reviewed theory answers. Additive and re-runnable.

-- 1. Check and count in one locked step, so parallel requests cannot pass the limit together.
CREATE OR REPLACE FUNCTION public.reserve_ai_call(p_user_id uuid, p_day_limit int, p_minute_limit int)
RETURNS TABLE (ok boolean, reason text, today int, bucket timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_bucket timestamptz := date_trunc('minute', now());
  v_minute int; v_today int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  SELECT COALESCE(SUM(r.call_count), 0) INTO v_minute FROM public.ai_rate_limits r
   WHERE r.user_id = p_user_id AND r.minute_bucket = v_bucket;
  SELECT COALESCE(SUM(r.call_count), 0) INTO v_today FROM public.ai_rate_limits r
   WHERE r.user_id = p_user_id AND r.minute_bucket >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  IF v_minute >= p_minute_limit THEN RETURN QUERY SELECT false, 'minute', v_today, v_bucket; RETURN; END IF;
  IF v_today >= p_day_limit THEN RETURN QUERY SELECT false, 'day', v_today, v_bucket; RETURN; END IF;
  PERFORM public.increment_ai_call_count(p_user_id, v_bucket);
  RETURN QUERY SELECT true, NULL::text, v_today + 1, v_bucket;
END $$;

CREATE OR REPLACE FUNCTION public.refund_ai_call(p_user_id uuid, p_bucket timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.ai_rate_limits SET call_count = call_count - 1
   WHERE user_id = p_user_id AND minute_bucket = p_bucket AND call_count > 0;
$$;

REVOKE ALL ON FUNCTION public.reserve_ai_call(uuid, int, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_ai_call(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_call(uuid, int, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_ai_call(uuid, timestamptz) TO service_role;

-- 2. Delivery style (depth matters most, then tone, then examples)
ALTER TABLE public.student_learning_prefs
  ADD COLUMN IF NOT EXISTS depth text NOT NULL DEFAULT 'standard' CHECK (depth IN ('foundation','standard','deep')),
  ADD COLUMN IF NOT EXISTS tone text NOT NULL DEFAULT 'lecturer' CHECK (tone IN ('lecturer','friendly','direct')),
  ADD COLUMN IF NOT EXISTS example_style text NOT NULL DEFAULT 'nigerian' CHECK (example_style IN ('nigerian','everyday','technical'));

-- 3. Theory answers: AI drafts, admin reviews, students see approved only
CREATE TABLE IF NOT EXISTS public.past_question_answers (
  question_id uuid PRIMARY KEY REFERENCES public.past_questions(id) ON DELETE CASCADE,
  answer      text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  model       text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.past_question_answers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pqa_read ON public.past_question_answers;
CREATE POLICY pqa_read ON public.past_question_answers FOR SELECT TO authenticated
  USING (status = 'approved' OR public.is_admin(auth.uid()));
DROP POLICY IF EXISTS pqa_admin ON public.past_question_answers;
CREATE POLICY pqa_admin ON public.past_question_answers FOR ALL TO authenticated
  USING (public.is_admin(auth.uid())) WITH CHECK (public.is_admin(auth.uid()));
