-- Track embed-and-chunk outcome on study_notes so RAG failures are visible
-- instead of disappearing into edge function logs nobody reads.

alter table study_notes
  add column if not exists embedding_status text not null default 'pending',
  add column if not exists embedding_error text,
  add column if not exists embedding_chunk_count integer,
  add column if not exists embedding_updated_at timestamptz;

alter table study_notes
  drop constraint if exists study_notes_embedding_status_check;

alter table study_notes
  add constraint study_notes_embedding_status_check
  check (embedding_status in ('pending', 'success', 'failed'));

-- Backfill: anything with content but no chunk-count info yet is unknown,
-- not "pending" in the sense of "about to run" — flag distinctly so it's
-- easy to tell apart from genuinely new/in-flight rows.
update study_notes
set embedding_status = 'failed',
    embedding_error = 'pre-existing row, status unknown before tracking was added'
where embedding_status = 'pending'
  and embedding_updated_at is null
  and content is not null
  and length(content) > 0;

comment on column study_notes.embedding_status is
  'pending = not yet attempted or in flight; success = chunks embedded; failed = embed-and-chunk errored or never completed. Drives the RAG health indicator in Admin Dashboard.';
