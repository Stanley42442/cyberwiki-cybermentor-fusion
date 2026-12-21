-- The AI tutor and its fallback share this per-user, per-minute usage counter.
-- Keep this schema in version control; the local development database previously
-- contained these objects from manual SQL that was not represented by migrations.

CREATE TABLE IF NOT EXISTS public.ai_rate_limits (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  minute_bucket timestamptz NOT NULL,
  call_count integer NOT NULL DEFAULT 0,
  CONSTRAINT ai_rate_limits_pkey PRIMARY KEY (user_id, minute_bucket)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_rate_limits_call_count_nonnegative'
      AND conrelid = 'public.ai_rate_limits'::regclass
  ) THEN
    ALTER TABLE public.ai_rate_limits
      ADD CONSTRAINT ai_rate_limits_call_count_nonnegative CHECK (call_count >= 0);
  END IF;
END
$$;

ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS arl_own_read ON public.ai_rate_limits;
CREATE POLICY arl_own_read
  ON public.ai_rate_limits
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS arl_admin_manage ON public.ai_rate_limits;
CREATE POLICY arl_admin_manage
  ON public.ai_rate_limits
  FOR ALL
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

REVOKE ALL ON TABLE public.ai_rate_limits FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ai_rate_limits TO authenticated;
GRANT ALL ON TABLE public.ai_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.increment_ai_call_count(
  p_user_id uuid,
  p_bucket timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_bucket IS NULL THEN
    RAISE EXCEPTION 'user_id and minute bucket are required'
      USING ERRCODE = '22004';
  END IF;

  INSERT INTO public.ai_rate_limits (user_id, minute_bucket, call_count)
  VALUES (p_user_id, date_trunc('minute', p_bucket), 1)
  ON CONFLICT (user_id, minute_bucket)
  DO UPDATE SET call_count = public.ai_rate_limits.call_count + 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.increment_ai_call_count(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_ai_call_count(uuid, timestamptz)
  TO service_role;
