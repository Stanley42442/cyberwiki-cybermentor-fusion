-- Academic calendar events table
-- Stores semester dates, breaks, exam periods, holidays, etc.
-- Managed by admins, visible to all signed-in students.

CREATE TABLE IF NOT EXISTS academic_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  description   TEXT,
  event_type    TEXT NOT NULL CHECK (event_type IN (
                  'semester_start', 'semester_end', 'exam_period',
                  'break', 'holiday', 'registration', 'timetable', 'other'
                )),
  start_date    DATE NOT NULL,
  end_date      DATE,  -- null = single-day event
  year_levels   INTEGER[],  -- null = applies to all year levels
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- Students can read all events; only admins write
ALTER TABLE academic_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "students_read_academic_events"
  ON academic_events FOR SELECT
  USING (auth.uid() IS NOT NULL);

CREATE POLICY "admins_manage_academic_events"
  ON academic_events FOR ALL
  USING  (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin'));

-- Auto-delete expired exam_dates (past by more than 1 day)
-- Called from AdminDashboard on load; keeps the DB tidy without a cron job.
CREATE OR REPLACE FUNCTION delete_expired_exam_dates()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
  DELETE FROM exam_dates
  WHERE exam_date < (CURRENT_DATE - INTERVAL '1 day');
$$;
