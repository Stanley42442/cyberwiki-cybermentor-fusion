-- 20260513000000_subscription.sql
-- Adds monthly subscription support and secures the ai_rate_limits table

-- ── 1. Add subscription tracking column to profiles ──────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;

-- ── 2. Secure ai_rate_limits with RLS ────────────────────────────────────────
-- The table is written by the gemini-proxy edge function (service role, bypasses RLS).
-- The frontend reads it to show the usage counter.
ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own rate limits" ON public.ai_rate_limits;
CREATE POLICY "Users can view own rate limits"
  ON public.ai_rate_limits FOR SELECT
  USING (auth.uid() = user_id);

-- ── 3. Subscription audit log ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.subscription_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type    TEXT NOT NULL,           -- 'subscribed', 'renewed', 'cancelled', 'expired'
  paystack_ref  TEXT,                    -- Paystack transaction/subscription reference
  amount_kobo   INTEGER,
  expires_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own subscription events" ON public.subscription_events;
CREATE POLICY "Users can view own subscription events"
  ON public.subscription_events FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can view all subscription events" ON public.subscription_events;
CREATE POLICY "Admins can view all subscription events"
  ON public.subscription_events FOR SELECT
  USING (public.is_admin(auth.uid()));

-- ── 4. Give every new user a 3-month free trial on signup ─────────────────────
-- Replaces the existing handle_new_user trigger function.
-- Sets tier = 'subscriber' and subscription_expires_at = now + 90 days
-- so new signups immediately get subscriber-level access (100 msgs/day)
-- for the trial period, then automatically drop to free tier (20/day) when it
-- expires without needing any cron job — the gemini-proxy checks the timestamp
-- on every call.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (
    id,
    mat_number,
    display_name,
    email,
    tier,
    subscription_expires_at
  ) VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'mat_number', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    'subscriber',
    now() + INTERVAL '90 days'
  );
  RETURN NEW;
END;
$$;
