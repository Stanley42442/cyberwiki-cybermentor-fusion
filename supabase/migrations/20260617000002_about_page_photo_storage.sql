-- Storage for the About page founder photo, uploaded from the admin
-- dashboard (drag-and-drop or click-to-browse). Public read since /about
-- is a public page; writes restricted to admins, same convention as the
-- about_page_content table itself.

INSERT INTO storage.buckets (id, name, public)
VALUES ('about-page', 'about-page', true)
ON CONFLICT (id) DO NOTHING;

-- Anyone can view files in this bucket — it's rendered on the public About page.
DROP POLICY IF EXISTS "about_page_public_read" ON storage.objects;
CREATE POLICY "about_page_public_read"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'about-page');

-- Only admins can upload a new photo.
DROP POLICY IF EXISTS "about_page_admin_write" ON storage.objects;
CREATE POLICY "about_page_admin_write"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'about-page'
    AND EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin')
  );

-- Only admins can replace the existing photo (upsert).
DROP POLICY IF EXISTS "about_page_admin_update" ON storage.objects;
CREATE POLICY "about_page_admin_update"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'about-page'
    AND EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin')
  );

-- Only admins can remove a photo.
DROP POLICY IF EXISTS "about_page_admin_delete" ON storage.objects;
CREATE POLICY "about_page_admin_delete"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'about-page'
    AND EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND tier = 'admin')
  );
