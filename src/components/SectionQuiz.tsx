import { useCallback, useEffect, useMemo, useState } from "react";
import { buildReteachFocus } from '@/lib/sectionedLesson';
import { supabase } from "@/integrations/supabase/client";

type QuizQuestion = {
  id: string;
  section_id: string;
  type: "mcq" | "written";
  prompt: string;
  options: string[];
  position: number;
};
type QuizSection = { id: string; title: string; position: number };
type QuizAttempt = {
  id: string;
  status: "mcq_locked" | "grading_pending" | "graded";
  mcq_answers: Record<string, number>;
  written_answers: Record<string, string>;
  results: QuizResults | Record<string, unknown>;
  updated_at?: string;
};
type WrittenResult = { question_id: string; section_id: string; verdict: "good" | "weak"; feedback: string; review_required: boolean };
type McqResult = {
  question_id: string;
  section_id: string;
  selected_option: number;
  correct_option: number;
  correct: boolean;
  explanation: string;
};
type SectionResult = {
  section_id: string;
  title: string;
  mcq: { correct: number; total: number; questions: McqResult[] };
  written: WrittenResult[];
  understanding: "understood" | "probably_guessed" | "slip" | "reread";
};
type QuizResults = { mcq_score: number; mcq_total: number; sections: SectionResult[] };
type QuizResponse = {
  questions?: QuizQuestion[];
  sections?: QuizSection[];
  attempt?: QuizAttempt | null;
  results?: QuizResults;
  error?: string;
  status?: string;
  mcq_score?: number;
  mcq_total?: number;
};

export function formatQuizSectionHeading(section: QuizSection, sections: QuizSection[]): string {
  const index = sections.findIndex((item) => item.id === section.id);
  return `Section ${index + 1} of ${sections.length} · ${section.title}`;
}

export function numberQuizQuestions<T extends { section_id: string }>(
  sections: QuizSection[],
  questions: T[],
): Array<{ section: QuizSection; questions: Array<{ question: T; number: number }> }> {
  let number = 0;
  return sections.flatMap((section) => {
    const rows = questions.filter((question) => question.section_id === section.id);
    if (!rows.length) return [];
    return [{
      section,
      questions: rows.map((question) => ({ question, number: ++number })),
    }];
  });
}

type Props = {
  cardId: string;
  onTeachAgain: (sectionId: string, focus: string[]) => void;
  onContinue: () => void;
};

async function invokeQuiz(body: Record<string, unknown>): Promise<QuizResponse> {
  const { data, error } = await supabase.functions.invoke<QuizResponse>("grade-quiz", { body });
  if (data?.error && data.status !== "grading_pending") throw Object.assign(new Error(data.error), { response: data });
  if (error) {
    const context = (error as Error & { context?: unknown }).context;
    if (context && typeof context === "object" && "json" in context && typeof context.json === "function") {
      try {
        const payload = await (context as Response).json() as QuizResponse;
        if (payload?.error) throw Object.assign(new Error(payload.error), { response: payload });
      } catch (cause) {
        if (cause instanceof Error && "response" in cause) throw cause;
      }
    }
    throw error;
  }
  if (!data) throw new Error("The quiz service returned an empty response.");
  return data;
}

function isStaleGradingAttempt(updatedAt?: string): boolean {
  const timestamp = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  return !Number.isFinite(timestamp) || Date.now() - timestamp > 90_000;
}

const MEANING: Record<SectionResult["understanding"], string> = {
  understood: "Understood",
  probably_guessed: "Probably guessed",
  slip: "Likely a slip",
  reread: "Needs another look",
};

export default function SectionQuiz({ cardId, onTeachAgain, onContinue }: Props) {
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [sections, setSections] = useState<QuizSection[]>([]);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<"mcq" | "written" | "results" | "pending">("mcq");
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, number>>({});
  const [writtenAnswers, setWrittenAnswers] = useState<Record<string, string>>({});
  const [retake, setRetake] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftsReady, setDraftsReady] = useState(false);

  const mcqQuestions = useMemo(() => questions.filter((question) => question.type === "mcq"), [questions]);
  const writtenQuestions = useMemo(() => questions.filter((question) => question.type === "written"), [questions]);
  const mcqCount = Object.keys(mcqAnswers).length;
  const results = attempt?.results && Array.isArray((attempt.results as QuizResults).sections)
    ? attempt.results as QuizResults
    : null;
  const mcqBySection = useMemo(() => numberQuizQuestions(sections, mcqQuestions), [sections, mcqQuestions]);
  const writtenBySection = useMemo(() => numberQuizQuestions(sections, writtenQuestions), [sections, writtenQuestions]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDraftsReady(false);
    void invokeQuiz({ action: "get", cardId }).then((response) => {
      if (cancelled) return;
      const approvedQuestions = response.questions ?? [];
      setQuestions(approvedQuestions);
      setSections(response.sections ?? []);
      setAvailable(approvedQuestions.length > 0);
      const saved = response.attempt ?? null;
      setAttempt(saved);
      if (saved) {
        setMcqAnswers(saved.mcq_answers ?? {});
        setWrittenAnswers(saved.written_answers ?? {});
        if (saved.status === "graded") setStage("results");
        else if (saved.status === "grading_pending") setStage("pending");
        else setStage("written");
      } else {
        setMcqAnswers({});
        setWrittenAnswers({});
        setStage("mcq");
      }
      setDraftsReady(true);
    }).catch((cause: Error) => {
      if (!cancelled) setError(cause.message || "Could not load the quiz.");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [cardId]);

  const saveDrafts = useCallback(async (drafts = writtenAnswers) => {
    if (!attempt?.id || attempt.status === "graded") return;
    setSaving(true);
    try {
      await invokeQuiz({ action: "lock", cardId, attemptId: attempt.id, drafts });
      // The autosave endpoint persists drafts; keeping the attempt object stable avoids an autosave loop.
      setError(null);
    } catch (cause) {
      setError((cause as Error).message || "Your written draft could not be saved.");
    } finally {
      setSaving(false);
    }
  }, [attempt?.id, attempt?.status, cardId, writtenAnswers]);

  const closeQuiz = async () => {
    const shouldSave = stage === "written" && !!attempt?.id;
    if (shouldSave) {
      setStage("pending");
      await saveDrafts();
    }
    setOpen(false);
  };

  useEffect(() => {
    if (!open || stage !== "written" || !attempt?.id || !draftsReady || attempt.status === "graded") return;
    const timer = window.setTimeout(() => { void saveDrafts(); }, 500);
    return () => window.clearTimeout(timer);
  }, [writtenAnswers, open, stage, attempt?.id, attempt?.status, draftsReady, saveDrafts]);

  const lockAnswers = async () => {
    if (mcqCount !== mcqQuestions.length || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await invokeQuiz({
        action: "lock",
        cardId,
        mcqAnswers,
        ...(retake ? { retake: true } : {}),
      });
      if (!response.attempt) throw new Error("The quiz answers were not saved.");
      setAttempt(response.attempt);
      setWrittenAnswers(response.attempt.written_answers ?? {});
      setRetake(false);
      setStage("written");
      setDraftsReady(true);
    } catch (cause) {
      setError((cause as Error).message || "Could not lock your answers.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitWritten = async () => {
    if (!attempt?.id || submitting) return;
    setSubmitting(true);
    setError(null);
    setStage("pending");
    try {
      // Save the latest text before grading. The server also stores it before
      // making the model request, so a failed grading call is safely retryable.
      const saved = await invokeQuiz({ action: "lock", cardId, attemptId: attempt.id, drafts: writtenAnswers });
      if (saved.attempt) setAttempt(saved.attempt);
      const graded = await invokeQuiz({ action: "grade", cardId, attemptId: attempt.id, writtenAnswers });
      if (graded.attempt) setAttempt(graded.attempt);
      if (graded.results) setStage("results");
      else if (graded.status === "grading_pending") {
        setStage("pending");
        setAttempt((current) => current ? { ...current, status: "grading_pending", results: { grading_error: true, mcq_score: graded.mcq_score ?? 0, mcq_total: graded.mcq_total ?? 0 } } : current);
        setError(graded.error ?? "Grading is pending. Your answers are saved; retry.");
      }
      else throw new Error("The grading result was not saved.");
    } catch (cause) {
      const response = (cause as Error & { response?: QuizResponse }).response;
      if (response?.status === "grading_pending") {
        setStage("pending");
        setError(response.error ?? "Grading is pending. Your answers are saved; retry.");
      } else {
        setStage("written");
        setError((cause as Error).message || "Could not submit your written answers.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const retryGrade = async () => {
    if (!attempt?.id || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await invokeQuiz({ action: "grade", cardId, attemptId: attempt.id, writtenAnswers });
      if (response.attempt) setAttempt(response.attempt);
      if (response.results) setStage("results");
      else if (response.status === "grading_pending") {
        setStage("pending");
        setAttempt((current) => current ? { ...current, status: "grading_pending", results: { grading_error: true, mcq_score: response.mcq_score ?? 0, mcq_total: response.mcq_total ?? 0 } } : current);
        setError(response.error ?? "Grading is still pending. Retry shortly.");
      }
    } catch (cause) {
      setError((cause as Error).message || "Grading could not be retried.");
    } finally {
      setSubmitting(false);
    }
  };

  const startRetake = () => {
    setAttempt(null);
    setMcqAnswers({});
    setWrittenAnswers({});
    setRetake(true);
    setStage("mcq");
    setError(null);
  };

  const startQuiz = async () => {
    setOpen(true);
    setError(null);
    if (attempt) {
      if (attempt.status === "graded") setStage("results");
      else if (attempt.status === "grading_pending") setStage("pending");
      else setStage("written");
      return;
    }
    setStage("mcq");
    if (mcqQuestions.length === 0) {
      setSubmitting(true);
      try {
        const response = await invokeQuiz({ action: "lock", cardId, mcqAnswers: {}, ...(retake ? { retake: true } : {}) });
        setAttempt(response.attempt ?? null);
        setStage("written");
        setRetake(false);
      } catch (cause) {
        setError((cause as Error).message || "Could not start the written quiz.");
      } finally {
        setSubmitting(false);
      }
    }
  };

  if (loading) return null;
  if (!available) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void startQuiz()}
        className="w-full mb-2 px-4 py-2.5 rounded-xl border border-gold/40 bg-gold/10 text-gold text-sm font-semibold hover:bg-gold/15 transition-colors min-h-[44px]"
      >
        {attempt?.status === "graded" ? "View quiz results" : attempt ? "Resume quiz" : "Take the quiz →"}
      </button>

      {open && (
        <div className="fixed inset-0 z-[100] bg-background/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4" role="presentation">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="section-quiz-title"
            className="w-full max-w-3xl max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl flex flex-col"
          >
            <header className="flex items-center gap-3 px-4 py-3 border-b border-border flex-shrink-0">
              <div className="min-w-0 flex-1">
                <h2 id="section-quiz-title" className="font-semibold text-foreground">Lesson quiz</h2>
                <p className="text-xs text-muted-foreground">
                  {stage === "mcq" ? "Part 1 · Multiple choice" : stage === "written" ? "Part 2 · Written answers" : "Your results"}
                </p>
              </div>
              <button type="button" onClick={() => { void closeQuiz(); }} aria-label="Close quiz" className="min-h-10 min-w-10 rounded-lg border border-border text-muted-foreground hover:text-foreground">✕</button>
            </header>

            <div className="overflow-y-auto p-3 sm:p-5 flex flex-col gap-4">
              {stage === "mcq" && (
                <>
                  <p className="text-sm text-muted-foreground">Answer the multiple-choice questions from every section. Once locked, these answers cannot be changed. Correctness is hidden until you submit the written part.</p>
                  {mcqBySection.map(({ section, questions: rows }) => (
                    <section key={section.id} className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:p-4">
                      <h3 className="rounded-lg border-l-4 border-primary bg-primary/5 px-3 py-3 text-base font-bold leading-snug text-foreground">{formatQuizSectionHeading(section, sections)}</h3>
                      {rows.map(({ question, number }) => (
                        <article key={question.id} className="rounded-xl border border-border p-3 sm:p-4">
                          <p className="text-sm font-medium leading-relaxed mb-3">{number}. {question.prompt}</p>
                            <div className="grid grid-cols-1 gap-2">
                              {question.options.map((option, optionIndex) => (
                                <button
                                  key={optionIndex}
                                  type="button"
                                  aria-pressed={mcqAnswers[question.id] === optionIndex}
                                  onClick={() => setMcqAnswers((current) => ({ ...current, [question.id]: optionIndex }))}
                                  className={`min-h-11 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${mcqAnswers[question.id] === optionIndex ? "border-primary bg-primary/10 text-primary" : "border-border bg-background hover:border-primary/40"}`}
                                >
                                  <span className="font-mono mr-2">{String.fromCharCode(65 + optionIndex)}.</span>{option}
                                </button>
                              ))}
                            </div>
                          </article>
                      ))}
                    </section>
                  ))}
                  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                  <button type="button" onClick={() => void lockAnswers()} disabled={submitting || mcqCount !== mcqQuestions.length} className="w-full min-h-12 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40">
                    {submitting ? "Saving…" : `Lock answers · ${mcqCount}/${mcqQuestions.length}`}
                  </button>
                </>
              )}

              {stage === "written" && (
                <>
                  <p className="text-sm text-muted-foreground">The multiple-choice answers are locked. Explain your thinking below. You can leave an answer blank, but blank answers will be marked as weak.</p>
                  {writtenBySection.map(({ section, questions: rows }) => (
                    <section key={section.id} className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:p-4">
                      <h3 className="rounded-lg border-l-4 border-primary bg-primary/5 px-3 py-3 text-base font-bold leading-snug text-foreground">{formatQuizSectionHeading(section, sections)}</h3>
                      {rows.map(({ question, number }) => (
                        <label key={question.id} className="rounded-xl border border-border p-3 sm:p-4 flex flex-col gap-2">
                          <span className="text-sm font-medium leading-relaxed">{number}. {question.prompt}</span>
                            <textarea
                              value={writtenAnswers[question.id] ?? ""}
                              onChange={(event) => setWrittenAnswers((current) => ({ ...current, [question.id]: event.target.value.slice(0, 5000) }))}
                              rows={4}
                              maxLength={5000}
                              placeholder="Write your answer here…"
                              className="w-full min-h-24 resize-y rounded-lg border border-border bg-background px-3 py-2.5 text-sm leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                            />
                          </label>
                      ))}
                    </section>
                  ))}
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>{saving ? "Saving draft…" : "Drafts save automatically."}</span>
                    <span>{writtenQuestions.length} written question{writtenQuestions.length === 1 ? "" : "s"}</span>
                  </div>
                  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                  <button type="button" onClick={() => void submitWritten()} disabled={submitting} className="w-full min-h-12 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40">
                    {submitting ? "Submitting…" : "Submit"}
                  </button>
                </>
              )}

              {stage === "pending" && (
                <div className="rounded-xl border border-border p-4 flex flex-col gap-3">
                  <h3 className="font-semibold text-foreground">Written grading is pending</h3>
                  <p className="text-sm text-muted-foreground">Your locked choices and written drafts are safe. The written grader did not return a usable result, so no written feedback has been guessed.</p>
                  {attempt?.results && typeof (attempt.results as Record<string, unknown>).mcq_score === "number" && <p className="text-sm text-foreground">MCQ score: {(attempt.results as Record<string, number>).mcq_score}/{(attempt.results as Record<string, number>).mcq_total}</p>}
                  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                  <button type="button" onClick={() => void retryGrade()} disabled={submitting || ((attempt?.results as Record<string, unknown> | null)?.grading_error !== true && !isStaleGradingAttempt(attempt?.updated_at))} className="w-full min-h-12 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40">
                    {submitting ? "Retrying…" : (attempt?.results as Record<string, unknown> | null)?.grading_error === true || isStaleGradingAttempt(attempt?.updated_at) ? "Retry grading" : "Grading in progress…"}
                  </button>
                </div>
              )}

              {stage === "results" && results && (
                <>
                  <div className="rounded-xl border border-border p-5 text-center">
                    <p className="text-xs uppercase tracking-wider text-muted-foreground">Multiple-choice score</p>
                    <p className="text-3xl font-bold text-gold mt-1">{results.mcq_score}/{results.mcq_total}</p>
                  </div>
                  {(() => {
                    let resultQuestionNumber = 1;
                    return results.sections.map((section) => {
                      const sourceSection = sections.find((item) => item.id === section.section_id);
                      return (
                    <section key={section.section_id} className="rounded-xl border border-border p-3 sm:p-4 flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-3 rounded-lg border-l-4 border-primary bg-primary/5 px-3 py-3">
                        <h3 className="font-bold text-base leading-snug text-foreground">{sourceSection ? formatQuizSectionHeading(sourceSection, sections) : section.title}</h3>
                        <span className="text-xs text-muted-foreground text-right">{MEANING[section.understanding]}</span>
                      </div>
                      {section.mcq.questions.map((result) => {
                        const question = questions.find((item) => item.id === result.question_id);
                        return (
                          <div key={result.question_id} className="text-sm border-t border-border pt-3">
                            <p className="font-medium">{resultQuestionNumber++}. {question?.prompt}</p>
                            <p className={result.correct ? "text-emerald-600 mt-1" : "text-destructive mt-1"}>
                              Your answer: {question?.options[result.selected_option] ?? "—"} · {result.correct ? "Correct" : "Incorrect"}
                            </p>
                            <p className="text-muted-foreground mt-1">Correct answer: {question?.options[result.correct_option] ?? "Unavailable"}</p>
                            {result.explanation && <p className="text-muted-foreground mt-1">{result.explanation}</p>}
                          </div>
                        );
                      })}
                      {section.written.map((result) => {
                        const question = questions.find((item) => item.id === result.question_id);
                        return (
                          <div key={result.question_id} className="text-sm border-t border-border pt-3">
                            <p className="font-medium">{resultQuestionNumber++}. {question?.prompt}</p>
                            <p className={result.review_required ? "text-amber-600 mt-1" : result.verdict === "good" ? "text-emerald-600 mt-1" : "text-amber-600 mt-1"}>{result.review_required ? "Needs human review" : result.verdict === "good" ? "Good understanding" : "Needs improvement"}</p>
                            <p className="text-muted-foreground mt-1">{result.feedback}</p>
                          </div>
                        );
                      })}
                      {(section.understanding === "probably_guessed" || section.understanding === "reread") && (
                        <button type="button" onClick={() => { setOpen(false); onTeachAgain(section.section_id, buildReteachFocus(section, questions)); }} className="w-full min-h-11 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-semibold text-primary">
                          Teach me this section again
                        </button>
                      )}
                    </section>
                      );
                    });
                  })()}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button type="button" onClick={startRetake} className="min-h-11 rounded-xl border border-border px-4 py-3 text-sm font-semibold text-foreground">Retake</button>
                    <button type="button" onClick={() => { setOpen(false); onContinue(); }} className="min-h-11 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground">Continue</button>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
