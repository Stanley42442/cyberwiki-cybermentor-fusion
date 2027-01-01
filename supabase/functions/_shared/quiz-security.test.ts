// deno-lint-ignore-file no-import-prefix
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.test("quiz tables deny students answer keys and all direct attempt writes", async () => {
  const migration = await Deno.readTextFile(
    "supabase/migrations/20261225000000_lesson_card_sections_and_quizzes.sql",
  );
  assertStringIncludes(
    migration,
    'create policy "Admins read quiz answer keys"',
  );
  assertStringIncludes(
    migration,
    "using (public.is_admin((select auth.uid())))",
  );
  assertStringIncludes(
    migration,
    "grant select on table public.quiz_answer_keys to authenticated",
  );
  assertStringIncludes(
    migration,
    "grant select on table public.quiz_attempts to authenticated",
  );
  assert(
    !migration.includes(
      "grant insert, update on table public.quiz_attempts to authenticated",
    ),
  );
  assert(
    !migration.includes(
      "grant insert, update on table public.quiz_answer_keys to authenticated",
    ),
  );
  assertStringIncludes(migration, "using ((select auth.uid()) = user_id)");
});

Deno.test("grade-quiz validates JWT and scopes every attempt read/write to token user", async () => {
  const source = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  assertStringIncludes(source, "sb.auth.getUser(token)");
  assertStringIncludes(source, '.eq("user_id", userId)');
  assertStringIncludes(source, 'from("quiz_answer_keys")');
  assertStringIncludes(source, "reserve_ai_call");
  assertStringIncludes(source, "refund_ai_call");
  assert(!source.includes("body.user_id"));
});

Deno.test("quiz grading sends one batched written-answer request and stores retryable answers", async () => {
  const source = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  assertStringIncludes(source, "buildWrittenGradingPrompt");
  assertStringIncludes(source, 'status: "grading_pending"');
  assertStringIncludes(source, 'status: "graded"');
  const modelSource = await Deno.readTextFile(
    "supabase/functions/_shared/quiz-gemini.ts",
  );
  assertStringIncludes(source, "requestWrittenGrades");
  assertStringIncludes(modelSource, "x-goog-api-key");
  assertStringIncludes(source, 'if (attempt.status === "graded")');
  assertEquals((source.match(/await fetch\(/g) ?? []).length, 0);
});

Deno.test("quiz concept memory is opt-in and never writes student_memory", async () => {
  const source = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  assertStringIncludes(source, '"student_learning_prefs"');
  assertStringIncludes(source, "prefs?.monitoring !== true");
  assertStringIncludes(source, '"student_concept_state"');
  assert(!source.includes('from("student_memory")'));
});

Deno.test("approved question reads do not expose keys and active MCQ locks are immutable", async () => {
  const source = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  const getAction = source.indexOf('if (body.action === "get")');
  const answerKeyRead = source.indexOf('from("quiz_answer_keys")');
  assert(getAction >= 0 && answerKeyRead > getAction);
  assertStringIncludes(source, 'if (latest && latest.status !== "graded")');
  assertStringIncludes(source, "written_answers: drafts");
  assert(!source.includes("update({ mcq_answers:"));
});

Deno.test("approved quiz lookup scopes questions to approved parent sections", async () => {
  const source = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  assertStringIncludes(
    source,
    '.eq("level", "subtopic").eq("status", "approved")',
  );
  assertStringIncludes(
    source,
    '.eq("parent_id", card.id).eq("level", "point").eq("status", "approved")',
  );
  assertStringIncludes(
    source,
    '.eq("card_id", card.id).eq("status", "approved")',
  );
});

Deno.test("tutor and quiz grading share one marking policy", async () => {
  const rules = await Deno.readTextFile(
    "supabase/functions/_shared/grade-rules.ts",
  );
  const tutorGrade = await Deno.readTextFile(
    "src/lib/ai/prompts/steps/grade.ts",
  );
  const quizGrade = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  assertStringIncludes(
    rules,
    "GRADE STEP — ASSESS ONLY THE SUBMITTED WRITTEN ANSWERS.",
  );
  assertStringIncludes(tutorGrade, "buildGradeRules");
  assertStringIncludes(quizGrade, "buildGradeRules()");
  assert(
    !tutorGrade.includes(
      "GRADE STEP — ASSESS ONLY THE SUBMITTED WRITTEN ANSWERS.",
    ),
  );
});

Deno.test("every attempt read checked for compatibility loads the locked choices", async () => {
  const source = await Deno.readTextFile(
    "supabase/functions/grade-quiz/index.ts",
  );
  const selects = [
    ...source.matchAll(/\.select\(\s*"([^"]*written_answers[^"]*)"/g),
  ];
  assert(selects.length >= 4);
  for (const [, columns] of selects) {
    assertStringIncludes(columns, "mcq_answers");
  }
});
