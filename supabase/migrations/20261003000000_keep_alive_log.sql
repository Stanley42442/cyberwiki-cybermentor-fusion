-- Migration: keep_alive_log
-- Table written by the keep-alive edge function to register
-- genuine DB activity and prevent free-tier pausing.

CREATE TABLE IF NOT EXISTS keep_alive_log (
  id      INTEGER PRIMARY KEY,
  last_ping TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seed the single row so the first upsert always hits an UPDATE not an INSERT
INSERT INTO keep_alive_log (id, last_ping)
VALUES (1, now())
ON CONFLICT (id) DO NOTHING;

-- No RLS needed — only written by the edge function via service role key
