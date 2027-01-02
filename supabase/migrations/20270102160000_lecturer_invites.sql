-- L1: invite-only lecturer access. No client can read or mutate invite tokens.
CREATE TABLE public.lecturer_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  email text CHECK (email IS NULL OR (email = lower(email) AND position('@' in email) > 1)),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by uuid,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lecturer_invites_usage_pair CHECK ((used_at IS NULL) = (used_by IS NULL))
);
CREATE INDEX lecturer_invites_expiry_idx ON public.lecturer_invites (expires_at) WHERE used_at IS NULL;
ALTER TABLE public.lecturer_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lecturer_invites FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.lecturer_invites TO service_role;

CREATE TABLE public.lecturer_redeem_rate_limits (
  attempt_key text PRIMARY KEY CHECK (attempt_key ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz NOT NULL,
  attempt_count integer NOT NULL CHECK (attempt_count > 0)
);
ALTER TABLE public.lecturer_redeem_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lecturer_redeem_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.lecturer_redeem_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.consume_lecturer_redeem_attempt(
  p_attempt_key text, p_now timestamptz, p_limit integer, p_window_seconds integer
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  IF p_attempt_key IS NULL OR p_attempt_key !~ '^[a-f0-9]{64}$'
     OR p_now IS NULL OR p_limit < 1 OR p_limit > 20
     OR p_window_seconds < 60 OR p_window_seconds > 3600 THEN
    RAISE EXCEPTION 'Invalid rate-limit arguments' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lecturer_redeem_rate_limits AS current_limit
    (attempt_key, window_started_at, attempt_count)
  VALUES (p_attempt_key, p_now, 1)
  ON CONFLICT (attempt_key) DO UPDATE SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= p_now - make_interval(secs => p_window_seconds)
      THEN p_now ELSE current_limit.window_started_at END,
    attempt_count = CASE
      WHEN current_limit.window_started_at <= p_now - make_interval(secs => p_window_seconds)
      THEN 1 ELSE current_limit.attempt_count + 1 END
  RETURNING attempt_count INTO v_count;
  DELETE FROM public.lecturer_redeem_rate_limits WHERE window_started_at < p_now - interval '1 day';
  RETURN v_count <= p_limit;
END;
$function$;
REVOKE ALL ON FUNCTION public.consume_lecturer_redeem_attempt(text, timestamptz, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_lecturer_redeem_attempt(text, timestamptz, integer, integer)
  TO service_role;

-- One transaction consumes the invite and promotes exactly one trigger-created profile.
CREATE OR REPLACE FUNCTION public.finalize_lecturer_invite(p_token_hash text, p_user_id uuid, p_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_invite_id uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR p_user_id IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'Invalid lecturer invite redemption' USING ERRCODE = '22023';
  END IF;
  UPDATE public.lecturer_invites
    SET used_at = now(), used_by = p_user_id
    WHERE token_hash = p_token_hash AND used_at IS NULL
      AND expires_at > now() AND (email IS NULL OR email = v_email)
    RETURNING id INTO v_invite_id;
  IF v_invite_id IS NULL THEN RETURN false; END IF;
  UPDATE public.profiles
    SET tier = 'lecturer', status = 'verified', updated_at = now()
    WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lecturer profile was not created' USING ERRCODE = '23503';
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.finalize_lecturer_invite(text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_lecturer_invite(text, uuid, text)
  TO service_role;

-- Auth creates the profile first with its ordinary student tier. Only the
-- service-role Edge Function can assign the lecturer tier during redemption.
CREATE OR REPLACE FUNCTION public.protect_profile_tier()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $protect_profile_tier$
BEGIN
  IF COALESCE(
       NULLIF(current_setting('request.jwt.claim.role', true), ''),
       NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     ) = 'service_role' THEN
    RETURN NEW;
  END IF;
  -- Only the tier is forced on insert. handle_new_user runs without a JWT and
  -- sets status 'verified'; overriding it would leave every new signup pending.
  IF TG_OP = 'INSERT' THEN
    NEW.tier := 'verified_student';
    RETURN NEW;
  END IF;
  -- Admin clients may update status, but tier changes must use service-role
  -- server functions (admin-action or the invite finalizer).
  NEW.tier := OLD.tier;
  IF NOT public.is_admin(auth.uid()) THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$protect_profile_tier$;

DROP TRIGGER IF EXISTS ensure_profile_tier_protection ON public.profiles;
CREATE TRIGGER ensure_profile_tier_protection
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_tier();

-- Lecturers have no matric number. Without this the profile insert in
-- handle_new_user fails silently and redemption can never complete.
CREATE OR REPLACE FUNCTION public.validate_mat_number()
RETURNS trigger LANGUAGE plpgsql
AS $validate_mat_number$
BEGIN
  IF NEW.mat_number IS NOT NULL
     AND NEW.mat_number <> 'deleted'
     AND NEW.mat_number !~ '^(\d{2}/[A-Z]{2,6}/\d{3,5}|U\d{4}/\d{7}|LECTURER-[0-9A-F]{20})$' THEN
    RAISE EXCEPTION 'Invalid mat number format. Expected format: YY/DEPT/NUMBER or UYYYY/NUMBER';
  END IF;
  RETURN NEW;
END;
$validate_mat_number$;
