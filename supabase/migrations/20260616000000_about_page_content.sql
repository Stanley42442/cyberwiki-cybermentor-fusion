-- About page content — single editable row, managed from the admin dashboard.
-- Public read (including anonymous visitors, since /about is linked from
-- the pre-login Signup and Subscribe pages); writes restricted to admins.

CREATE TABLE IF NOT EXISTS about_page_content (
  id                TEXT PRIMARY KEY DEFAULT 'main',
  founder_name      TEXT NOT NULL DEFAULT 'Your Name Here',
  founder_title     TEXT NOT NULL DEFAULT 'Cybersecurity Student, UNIPORT • Sole Builder',
  founder_photo_url TEXT,
  founder_story     TEXT NOT NULL DEFAULT 'Write your story here.',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

-- Seed the single row so the frontend can always rely on it existing.
INSERT INTO about_page_content (id) VALUES ('main')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE about_page_content ENABLE ROW LEVEL SECURITY;

-- Anyone — including signed-out visitors — can read the About page content.
CREATE POLICY "anyone_reads_about_page"
  ON about_page_content FOR SELECT
  USING (true);

-- Only admins can write.
CREATE POLICY "admins_manage_about_page"
  ON about_page_content FOR ALL
  USING  (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin'));
