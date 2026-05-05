CREATE TABLE IF NOT EXISTS public.system_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL,
  level TEXT NOT NULL,
  module TEXT NOT NULL,
  msg TEXT NOT NULL,
  data JSONB,
  correlation_id TEXT,
  session_id TEXT,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  url TEXT,
  user_agent TEXT,
  duration INTEGER,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Index for searching and filtering logs
CREATE INDEX idx_system_logs_level ON public.system_logs(level);
CREATE INDEX idx_system_logs_module ON public.system_logs(module);
CREATE INDEX idx_system_logs_ts ON public.system_logs(ts DESC);
CREATE INDEX idx_system_logs_session ON public.system_logs(session_id);

-- Restrict access to admins only
ALTER TABLE public.system_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view system logs" ON public.system_logs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid() AND profiles.tier = 'admin'
    )
  );

-- No insert from client side; ingestion happens via edge function using service role
