const migrationPath = "supabase/migrations/20261225000000_lesson_card_sections_and_quizzes.sql";
const reviewMigrationPath = "supabase/migrations/20261226000000_lesson_card_reviews.sql";
const reviewRollbackPath = "supabase/migrations/down/20261226000000_lesson_card_reviews.down.sql";

Deno.test("Phase 3 migration is additive and installs the expected quiz tables", async () => {
  const sql = (await Deno.readTextFile(migrationPath)).toLowerCase();
  const required = [
    "add column if not exists overview jsonb",
    "create table if not exists public.quiz_questions",
    "create table if not exists public.quiz_answer_keys",
    "create table if not exists public.quiz_attempts",
    "alter table public.quiz_questions enable row level security",
    "alter table public.quiz_answer_keys enable row level security",
    "alter table public.quiz_attempts enable row level security",
    "grant select on table public.quiz_answer_keys to authenticated",
    "using (public.is_admin((select auth.uid())))",
    "grant all on table public.quiz_attempts to service_role",
  ];
  for (const fragment of required) {
    if (!sql.includes(fragment)) throw new Error("Phase 3 migration is missing: " + fragment);
  }
  for (const forbidden of ["drop table", "drop column", "truncate ", "delete from public.lesson_cards", "update public.lesson_cards"]) {
    if (sql.includes(forbidden)) throw new Error("Phase 3 migration must remain additive; found: " + forbidden);
  }
});

Deno.test("Phase 3 migration denies student writes and answer-key rows through RLS", async () => {
  const sql = (await Deno.readTextFile(migrationPath)).toLowerCase();
  const checks = [
    'create policy "students read approved quiz questions"',
    "status = 'approved'",
    "card.status = 'approved'",
    "section.status = 'approved'",
    'create policy "admins read quiz answer keys"',
    'create policy "users read own quiz attempts"',
    'using ((select auth.uid()) = user_id)',
    "revoke all on table public.quiz_questions from anon, authenticated",
    "revoke all on table public.quiz_answer_keys from anon, authenticated",
    "revoke all on table public.quiz_attempts from anon, authenticated",
    "grant select on table public.quiz_attempts to authenticated",
  ];
  for (const fragment of checks) {
    if (!sql.includes(fragment)) throw new Error("Phase 3 RLS/grant safeguard is missing: " + fragment);
  }
});


Deno.test("Phase 3b review migration is additive and admin-only", async () => {
  const sql = (await Deno.readTextFile(reviewMigrationPath)).toLowerCase();
  const required = [
    "create table if not exists public.lesson_card_reviews",
    "source_content text not null",
    "findings jsonb not null default '[]'::jsonb",
    "content_hash text not null",
    "checked_at timestamptz",
    "writer_model text",
    "unmatched_count integer not null default 0",
    "alter table public.lesson_card_reviews enable row level security",
    'create policy "admins read lesson card reviews"',
    "using (public.is_admin((select auth.uid())))",
    'create policy "service role manages lesson card reviews"',
    "revoke all on table public.lesson_card_reviews from anon, authenticated",
    "grant select on table public.lesson_card_reviews to authenticated",
    "grant all on table public.lesson_card_reviews to service_role",
  ];
  for (const fragment of required) {
    if (!sql.includes(fragment)) throw new Error("Phase 3b migration is missing: " + fragment);
  }
  for (const forbidden of ["drop table", "drop column", "truncate ", "delete from public.lesson_cards", "update public.lesson_cards"]) {
    if (sql.includes(forbidden)) throw new Error("Phase 3b migration must remain additive; found: " + forbidden);
  }
});

Deno.test("Phase 3b rollback removes only the new review table", async () => {
  const sql = (await Deno.readTextFile(reviewRollbackPath)).toLowerCase().replace(/^--.*$/gm, "").trim();
  if (sql !== "drop table if exists public.lesson_card_reviews;") {
    throw new Error("Phase 3b rollback must only drop lesson_card_reviews");
  }
});
