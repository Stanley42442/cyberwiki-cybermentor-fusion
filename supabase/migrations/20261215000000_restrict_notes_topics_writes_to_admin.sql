-- Already applied to production by Claude on 2026-12-15. Kept here for repo parity.
drop policy if exists "Authenticated users can update study notes" on public.study_notes;
drop policy if exists "Authenticated users can upsert study notes" on public.study_notes;
drop policy if exists "Authenticated users can update course topics" on public.course_topics;
drop policy if exists "Authenticated users can upsert course topics" on public.course_topics;

create policy "Admins can insert study notes" on public.study_notes for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.tier = 'admin'));
create policy "Admins can update study notes" on public.study_notes for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.tier = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.tier = 'admin'));
create policy "Admins can insert course topics" on public.course_topics for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.tier = 'admin'));
create policy "Admins can update course topics" on public.course_topics for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.tier = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.tier = 'admin'));
