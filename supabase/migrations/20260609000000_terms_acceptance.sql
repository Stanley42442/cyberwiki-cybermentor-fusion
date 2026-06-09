-- Migration: add terms_accepted_at to profiles
-- Records the exact timestamp a user accepted the Terms of Service
-- and Privacy Policy during signup. Used for NDPR compliance audits.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;

COMMENT ON COLUMN profiles.terms_accepted_at IS
  'UTC timestamp of when the user accepted the Terms of Service and Privacy Policy. NULL for accounts created before this migration.';
