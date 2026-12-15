# BUILD_SPEC: Lecturer tier

Owner of decisions: Benjamin. Planner/reviewer/production: Claude. Builder: ChatGPT.
Supabase ref: `edksbqtouccmbvlrtnsw`. Do NOT deploy edge functions or apply migrations yourself; list them under "Needs deploy" and Claude will deploy and check logs.

## Goal
A lecturer can be invited privately, upload his course outline and materials, and have them go live immediately as the highest-authority source for the Course Tutor, RAG and lesson generation. Tests/exams for lecturers are Phase 2 (out of scope here).

## Decisions (final)
1. New `profiles.tier` value: `lecturer` (existing: `admin`, `verified_student`).
2. Signup is invite-only. No public link, no mention on the normal signup page.
3. Lecturer uploads go live immediately (no admin review, no AI validation).
4. Lecturer material is the top-priority source for AI.
5. Scanned image PDFs (no text layer) are REJECTED with a clear message. No OCR.
6. No fixed content template. Light structure only (below).

## Already done by Claude (do not redo)
- Migration `restrict_notes_topics_writes_to_admin` applied: `study_notes` and `course_topics` INSERT/UPDATE are now admin-only for authenticated users (service role unaffected). If any frontend code writes these tables directly as a non-admin, move that write into an edge function.

## 1. Database (write as migration files in the repo; Claude applies)
- `courses`: add `lecturer_id uuid references profiles(id)`, nullable.
- `lecturer_invites`: `id uuid pk`, `token_hash text unique not null` (store SHA-256 of token, never the token), `email text`, `course_id text references courses(id)` nullable, `created_by uuid`, `expires_at timestamptz not null`, `used_at timestamptz`, `used_by uuid`. RLS enabled, NO policies for anon/authenticated (service role only).
- `lecturer_materials`: `id uuid pk`, `course_id text not null`, `topic_id uuid references course_topics(id)`, `lecturer_id uuid not null`, `material_type text check in ('lecture_notes','slides','reading','past_question','practical')`, `title text`, `file_path text`, `file_name text`, `extracted_text text`, `must_know text` (optional one-liner), `status text default 'processing'` (`processing|live|failed`), `failure_reason text`, `created_at`, `updated_at`.
- `study_note_chunks`: add `source_authority text not null default 'student'` with check in (`lecturer`,`student`,`ai`); add `material_id uuid` nullable. Backfill existing rows as `student`/`ai` as appropriate (existing generated notes = `ai`; student-contribution-derived = `student`).
- `course_topics`: add `source text default 'ai'` (`lecturer|ai`) and `lecturer_confirmed boolean default false`.
- Storage bucket `lecturer-materials`, private. Policies: lecturer can insert/select/delete only under `{auth.uid()}/` path; admin can read all.
- RLS: `lecturer_materials` lecturer can select/insert/update/delete own rows (`lecturer_id = auth.uid()`) and only for courses where `courses.lecturer_id = auth.uid()`; admin full access. `courses`: lecturer can update only own course rows (title/description), not `lecturer_id`. Students read `lecturer_materials` rows with `status='live'` only via the tutor, not directly (no student select policy).

## 2. Invite flow
- Admin UI (in existing admin dashboard): "Invite lecturer" form: email, optional course. Calls edge function `lecturer-invite` (admin only, verify tier server-side). Generates a random 32-byte token, stores SHA-256 hash, expiry 7 days, returns the link `/lecturer/join?token=...` once. Show it once with a copy button.
- Page `/lecturer/join`: not linked from anywhere. Without a valid token param render a generic 404. With a token, call `lecturer-redeem` (no auth required for the check step) to validate (unused, unexpired) and show signup form (name, email prefilled/locked if invite had email, password).
- Edge function `lecturer-redeem`: on submit, re-validate token, create the auth user with the service role (email confirmed), create `profiles` row with `tier='lecturer'`, `status='verified'`, mark invite used (atomic: single UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING), assign `courses.lecturer_id` if invite had a course. Client must NEVER be able to set its own tier. Rate limit by IP; generic errors.
- Make sure no existing signup path or profile trigger can produce `tier='lecturer'` without a redeemed invite. Review any trigger on `auth.users` and any client code writing `profiles.tier`.

## 3. Lecturer area (`/lecturer`, tier `lecturer` or `admin` only; guard server side too)
- Dashboard: his course(s), topics list, materials list with status.
- **Outline step:** upload (PDF/DOCX/PPTX/MD) or paste text. Edge function `extract-topics` (extend existing) produces ordered topics; lecturer can edit/reorder/rename/delete before confirming. On confirm: write `course_topics` with `source='lecturer'`, `lecturer_confirmed=true`; replace AI topics for that course.
- **Materials step:** upload file(s) (PDF, DOCX, PPTX, MD; max 20 MB each). Required: topic (dropdown from his outline), material type. Optional: `must_know` one-liner per topic/material.
- **Scanned PDF rejection:** after text extraction, if extracted text is empty or under ~200 characters per page on average, mark `failed` with reason and show: "This file looks like a scan with no readable text. Please upload the original Word or PowerPoint file, or a text-based PDF." Same check for DOCX/PPTX with no text. Delete the stored file on failure.
- **Preview before relying on it:** after processing, show extracted topics, chunk count, and one sample tutor answer generated from his material (call tutor-v2 with a fixed test question per topic). Button "Looks right" sets `status='live'`... NOTE: per decision 3, material is live on successful processing; the preview is a visibility aid, and "Remove" must instantly set `status='failed'`/delete chunks if he spots a bad extraction.
- Delete/replace material: removes its chunks and file.

## 4. Pipeline
- New edge function `process-lecturer-material`: extract text (PDF text layer, DOCX, PPTX, MD) → store `extracted_text` → call existing chunk+embed logic (`embed-and-chunk`) writing chunks with `source_authority='lecturer'`, `material_id`, correct `course_id`/topic → set `status='live'`. On any failure set `failed` + `failure_reason`. Idempotent on re-run.
- Do not push lecturer text through the student contribution validation path.

## 5. AI priority
- `rag-search`: return `source_authority` with each chunk. Rank: lecturer chunks get a score boost (e.g. similarity + 0.15, cap at 1.0) and are always included first when above a minimum similarity threshold. Return at most N chunks as today.
- `tutor-v2` / `gemini-proxy` / `generate-study-note` / `build-lesson-cards`: when lecturer chunks exist for the course, add to the system prompt: the lecturer's material is the ground truth for this course; if student notes or general knowledge conflict, follow the lecturer; may say "per your lecturer's notes". Include each topic's `must_know` line when present.
- Course topic list and lesson-card scope come from `course_topics` where `source='lecturer'` when confirmed for that course.
- When a student contribution is validated and its extracted claims conflict with lecturer material for the same course/topic, do not merge it; set a flag (`needs_lecturer_review`) and surface it on the lecturer dashboard (simple list is enough for v1; if too large, put in "Questions" and skip).

## Acceptance tests
1. A user with no invite cannot reach lecturer signup (`/lecturer/join` without token = 404; with bad/expired/used token = generic error).
2. Valid invite creates a `lecturer` profile; the same token fails on second use; two simultaneous redeems create only one user.
3. A student (`verified_student`) calling any lecturer function or reading/writing `lecturer_materials`, other lecturers' storage paths, or another lecturer's course is denied (test via RLS and via edge function direct calls).
4. Client cannot set `profiles.tier` to `lecturer` or `admin` by any request.
5. Upload of a text PDF, DOCX and PPTX each become `live` with chunks marked `lecturer`.
6. Upload of a scanned image PDF is rejected with the exact message; no file or chunks remain.
7. Same question asked about a topic with both lecturer and student notes: tutor answer follows lecturer material and rag-search returns lecturer chunks first.
8. Removing a material removes its chunks; tutor stops using it immediately.
9. Existing flows (student contributions, Course Tutor, Career Tutor, Paystack) unchanged; `npm run build` and existing tests pass.

## Needs deploy (list here for Claude)
- Migration files, new functions: `lecturer-invite`, `lecturer-redeem`, `process-lecturer-material`; changed: `extract-topics`, `embed-and-chunk`, `rag-search`, `tutor-v2`, `gemini-proxy`, `generate-study-note`, `build-lesson-cards` as applicable. Create the `lecturer-materials` bucket via migration.

## Questions (answer inline here; do not block, pick the safer option and note it)
- (builder writes questions here)

## Report back
Branch, files changed, migrations list, functions list, anything you could not do, anything that surprised you.
