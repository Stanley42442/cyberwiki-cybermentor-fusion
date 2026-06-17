-- ============================================================
-- Notifications table — replaces localStorage-only notifications
-- Run in: Supabase SQL editor / supabase db push --linked for
--         project edksbqtouccmbvlrtnsw
--
-- PROBLEM THIS FIXES:
-- Notifications were only ever written to localStorage, keyed by
-- whichever browser/device happened to be running the code that
-- created them. A student's browser calling notifyAdmins() saved
-- the "for admin X" notification into the STUDENT's own localStorage,
-- not the admin's — so the admin never actually saw it unless they
-- coincidentally generated the same notification themselves. Nothing
-- was shared across users or devices. This table makes notifications
-- a real, queryable, per-recipient record instead.
--
-- NOTE ON user_id: the existing notification-creation call sites use
-- two different identifiers interchangeably — a real auth.users UUID
-- for admin-targeted notifications (notifyAdmins uses admin.id), and
-- the student's matriculation number for student-targeted ones
-- (e.g. "Your contribution was approved" uses authorMatNumber). This
-- table keeps that exact existing convention (TEXT, not a UUID FK)
-- rather than redesigning notification targeting as part of this fix.
-- The RLS policy below checks both forms against the requesting user.
--
-- NOTE ON contribution_id (2026-06-17 fix): the live contributions.id
-- column is TEXT, not UUID — confirmed via information_schema against
-- the actual remote database, despite migration files elsewhere
-- declaring it UUID. The original version of this migration assumed
-- UUID and failed with SQLSTATE 42804 (incompatible FK types) before
-- this table was ever created. contribution_id is now TEXT to match
-- reality. If contributions.id is ever migrated to UUID, this FK
-- should be revisited at the same time.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.notifications (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id         TEXT NOT NULL,
  type            TEXT NOT NULL,
  message         TEXT NOT NULL,
  contribution_id TEXT REFERENCES public.contributions(id) ON DELETE CASCADE,
  read            BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON public.notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON public.notifications(created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- A user can see their own notifications, matched either by their UUID
-- (admin-targeted notifications) or their mat_number (student-targeted
-- notifications) — mirrors the exact OR-check the frontend already does.
DROP POLICY IF EXISTS "Users can view own notifications" ON public.notifications;
CREATE POLICY "Users can view own notifications" ON public.notifications
  FOR SELECT USING (
    user_id = auth.uid()::text
    OR user_id = (SELECT mat_number FROM public.profiles WHERE id = auth.uid())
  );

-- Same identity check for marking a notification read.
DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
CREATE POLICY "Users can update own notifications" ON public.notifications
  FOR UPDATE USING (
    user_id = auth.uid()::text
    OR user_id = (SELECT mat_number FROM public.profiles WHERE id = auth.uid())
  );

-- Any authenticated user can create a notification — this mirrors the
-- existing pattern where, e.g., a student's own session calls
-- notifyAdmins() to flag a contribution, or the system notifies a
-- different user of an AI review outcome. Low risk (a notification
-- row, not a privileged action); only the recipient can ever read it.
DROP POLICY IF EXISTS "Authenticated users can insert notifications" ON public.notifications;
CREATE POLICY "Authenticated users can insert notifications" ON public.notifications
  FOR INSERT WITH CHECK (auth.role() = 'authenticated');
