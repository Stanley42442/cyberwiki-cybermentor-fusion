export type QuizQuestion = {
  id: string;
  section_id: string;
  type: "mcq" | "written";
  prompt: string;
  options: string[];
  position: number;
};

export type QuizSection = { id: string; title: string; position: number };
export type McqAnswers = Record<string, number>;
export type WrittenAnswers = Record<string, string>;
export type WrittenVerdict = "good" | "weak";

export type McqResult = {
  question_id: string;
  section_id: string;
  selected_option: number;
  correct_option: number;
  correct: boolean;
  explanation: string;
};

export type WrittenResult = {
  question_id: string;
  section_id: string;
  verdict: WrittenVerdict;
  feedback: string;
  review_required: boolean;
};

export type SectionResult = {
  section_id: string;
  title: string;
  mcq: { correct: number; total: number; questions: McqResult[] };
  written: WrittenResult[];
  understanding: "understood" | "probably_guessed" | "slip" | "reread";
};

export function validateMcqAnswers(
  questions: QuizQuestion[],
  answers: unknown,
): answers is McqAnswers {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return false;
  }
  const mcq = questions.filter((question) => question.type === "mcq");
  const record = answers as Record<string, unknown>;
  const ids = Object.keys(record);
  if (
    ids.length !== mcq.length ||
    mcq.some((question) => !Object.hasOwn(record, question.id))
  ) return false;
  return mcq.every((question) =>
    Number.isInteger(record[question.id]) &&
    (record[question.id] as number) >= 0 &&
    (record[question.id] as number) < question.options.length &&
    (record[question.id] as number) <= 3
  );
}

export function normalizeWrittenAnswers(
  questions: QuizQuestion[],
  value: unknown,
): WrittenAnswers | null {
  if (value === undefined || value === null) value = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const written = questions.filter((question) => question.type === "written");
  if (
    Object.keys(record).some((id) =>
      !written.some((question) => question.id === id)
    )
  ) return null;
  const result: WrittenAnswers = {};
  for (const question of written) {
    const answer = record[question.id] ?? "";
    if (typeof answer !== "string" || answer.length > 5000) return null;
    result[question.id] = answer.trim();
  }
  return result;
}

export function markMcqAnswers(
  questions: QuizQuestion[],
  answerKeys: Record<
    string,
    { correct_option: number | null; explanation: string }
  >,
  answers: McqAnswers,
): McqResult[] {
  return questions.filter((question) => question.type === "mcq").map(
    (question) => {
      const key = answerKeys[question.id];
      if (
        !key || !Number.isInteger(key.correct_option) ||
        key.correct_option! < 0 ||
        key.correct_option! >= question.options.length
      ) {
        throw new Error("An approved MCQ is missing a valid answer key");
      }
      const selected = answers[question.id];
      return {
        question_id: question.id,
        section_id: question.section_id,
        selected_option: selected,
        correct_option: key.correct_option!,
        correct: selected === key.correct_option,
        explanation: String(key.explanation ?? "").slice(0, 1200),
      };
    },
  );
}

export function buildWrittenGradingPrompt(
  written: Array<{
    question_id: string;
    prompt: string;
    marking_points: string[];
    answer: string;
  }>,
): string {
  return [
    'Return ONLY JSON: {"results":[{"verdict":"good|weak","question_id":"...","feedback":"...","review_required":false}]}',
    "Include every supplied question ID exactly once. Set review_required=true if the stored rubric is incomplete or ambiguous; use verdict weak and explain why human review is needed.",
    "Judge each answer only against that question's stored marking_points. Feedback must be specific, kind, concise, and at most 700 characters. Distinguish a partially correct answer from an incorrect one.",
    'When one or more stored marking points are not covered, feedback MUST end with: "You left out: <the missed ideas in plain words>". This applies even when the verdict is "good". Name the missed ideas plainly, based only on the stored marking points, and keep the complete feedback within 700 characters.',
    'When every stored marking point is covered, do not add a "You left out:" line.',
    JSON.stringify(written),
  ].join("\n\n");
}

export function parseWrittenGrades(
  raw: string,
  questions: QuizQuestion[],
): WrittenResult[] {
  if (raw.length > 50_000) {
    throw new Error("The grading model response was too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("The grading model returned invalid JSON");
  }
  if (
    parsed && typeof parsed === "object" &&
    Object.keys(parsed).some((key) => key !== "results")
  ) {
    throw new Error("The grading model returned unexpected top-level fields");
  }
  const rows = parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      Array.isArray((parsed as { results?: unknown }).results)
    ? (parsed as { results: unknown[] }).results
    : null;
  if (!rows || rows.length !== questions.length) {
    throw new Error("The grading model returned an incomplete result");
  }
  const expected = new Set(questions.map((question) => question.id));
  const seen = new Set<string>();
  const result: WrittenResult[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") {
      throw new Error("The grading model returned an invalid result");
    }
    const item = row as Record<string, unknown>;
    if (
      Object.keys(item).some((key) =>
        !["question_id", "verdict", "feedback", "review_required"].includes(key)
      )
    ) {
      throw new Error("The grading model returned unexpected fields");
    }
    const id = item.question_id;
    if (typeof id !== "string" || !expected.has(id) || seen.has(id)) {
      throw new Error(
        "The grading model returned an unknown or duplicate question ID",
      );
    }
    if (item.verdict !== "good" && item.verdict !== "weak") {
      throw new Error("The grading model returned an unknown verdict");
    }
    if (
      typeof item.feedback !== "string" || !item.feedback.trim() ||
      item.feedback.length > 700 || typeof item.review_required !== "boolean"
    ) {
      throw new Error(
        "The grading model returned invalid feedback or review status",
      );
    }
    if (item.review_required === true && item.verdict !== "weak") {
      throw new Error("Items needing human review must use the weak verdict");
    }
    seen.add(id);
    const question = questions.find((candidate) => candidate.id === id)!;
    result.push({
      question_id: id,
      section_id: question.section_id,
      verdict: item.verdict,
      feedback: item.feedback.trim(),
      review_required: item.review_required,
    });
  }
  if (seen.size !== expected.size) {
    throw new Error("The grading model omitted a written question");
  }
  return result;
}

export function buildSectionResults(
  sections: QuizSection[],
  mcqResults: McqResult[],
  writtenResults: WrittenResult[],
): SectionResult[] {
  return sections.flatMap((section) => {
    const mcq = mcqResults.filter((result) => result.section_id === section.id);
    const written = writtenResults.filter((result) =>
      result.section_id === section.id
    );
    if (mcq.length === 0 && written.length === 0) return [];
    const mcqRight = mcq.length === 0 || mcq.every((result) => result.correct);
    const writtenGood = written.length > 0 &&
      written.every((result) =>
        result.verdict === "good" && !result.review_required
      );
    const understanding: SectionResult["understanding"] = mcqRight
      ? (writtenGood || written.length === 0
        ? "understood"
        : "probably_guessed")
      : (writtenGood ? "slip" : "reread");
    return [{
      section_id: section.id,
      title: section.title,
      mcq: {
        correct: mcq.filter((result) => result.correct).length,
        total: mcq.length,
        questions: mcq,
      },
      written,
      understanding,
    }];
  });
}

export function weakConceptResults(
  questions: QuizQuestion[],
  mcqResults: McqResult[],
  writtenResults: WrittenResult[],
): Array<{ question: string; correct: boolean }> {
  const results = [
    ...mcqResults.map((result) => ({
      question: (() => {
        const question = questions.find((candidate) =>
          candidate.id === result.question_id
        );
        return question
          ? `${question.prompt} ${
            question.options[result.correct_option] ?? ""
          }`.trim()
          : "";
      })(),
      correct: result.correct,
    })),
    ...writtenResults.map((result) => ({
      question: questions.find((question) => question.id === result.question_id)
        ?.prompt ?? "",
      correct: result.verdict === "good",
    })),
  ];
  return results.filter((result) => !!result.question);
}

export function nextConceptMastery(
  previous: number | undefined,
  correct: boolean,
): number {
  return Math.round((previous ?? 50) * 0.6 + (correct ? 100 : 0) * 0.4);
}

export function isStaleGradingClaim(
  updatedAt: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!updatedAt) return true;
  const timestamp = Date.parse(updatedAt);
  return !Number.isFinite(timestamp) || now - timestamp > 90_000;
}

export function canStartQuizGrade(
  status: string,
  results: unknown,
  updatedAt?: string | null,
  now = Date.now(),
): boolean {
  if (status === "mcq_locked") return true;
  return status === "grading_pending" && (
    (!!results && typeof results === "object" &&
      (results as Record<string, unknown>).grading_error === true) ||
    isStaleGradingClaim(updatedAt, now)
  );
}

export function isCompatibleQuizAttempt(
  questions: QuizQuestion[],
  attempt: {
    mcq_answers?: unknown;
    written_answers?: unknown;
    results?: unknown;
  },
): boolean {
  if (
    !validateMcqAnswers(questions, attempt.mcq_answers) ||
    normalizeWrittenAnswers(questions, attempt.written_answers) === null
  ) return false;
  const resultRecord = attempt.results && typeof attempt.results === "object"
    ? attempt.results as Record<string, unknown>
    : null;
  if (!resultRecord || !Object.hasOwn(resultRecord, "question_ids")) {
    return true;
  }
  const snapshot = resultRecord.question_ids;
  if (
    !Array.isArray(snapshot) || snapshot.some((id) => typeof id !== "string")
  ) {
    return false;
  }
  const expected = questions.map((question) => question.id).sort();
  const stored = [...snapshot].sort();
  return expected.length === stored.length &&
    expected.every((id, index) => id === stored[index]);
}

export function canSaveQuizDraft(
  status: string,
  results: unknown,
  updatedAt: string | null | undefined,
  expectedUpdatedAt: string | null | undefined,
  now = Date.now(),
): boolean {
  return updatedAt === expectedUpdatedAt &&
    (status === "mcq_locked" ||
      (status === "grading_pending" &&
        canStartQuizGrade(status, results, updatedAt, now)));
}

export function resumableQuizAttempt<
  T extends {
    status: string;
    mcq_answers?: unknown;
    written_answers?: unknown;
  },
>(questions: QuizQuestion[], attempt: T | null | undefined): T | null {
  if (!attempt) return null;
  return attempt.status === "graded" ||
      isCompatibleQuizAttempt(questions, attempt)
    ? attempt
    : null;
}
