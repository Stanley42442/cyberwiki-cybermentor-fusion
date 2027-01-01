import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SectionQuiz from "./SectionQuiz";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: invokeMock } },
}));

const questions = [
  { id: "mcq-1", section_id: "section-1", type: "mcq", prompt: "What is a bit?", options: ["A binary digit", "A byte"], position: 1 },
  { id: "written-1", section_id: "section-1", type: "written", prompt: "Explain a bit.", options: [], position: 1 },
];
const sections = [{ id: "section-1", title: "Bits", position: 1 }];
const lockedAttempt = {
  id: "attempt-1",
  status: "mcq_locked",
  mcq_answers: { "mcq-1": 0 },
  written_answers: { "written-1": "A bit is one binary digit." },
  results: {},
};

const gradedResults = {
  mcq_score: 1,
  mcq_total: 1,
  sections: [{
    section_id: "section-1",
    title: "Bits",
    mcq: { correct: 1, total: 1, questions: [{ question_id: "mcq-1", section_id: "section-1", selected_option: 0, correct_option: 0, correct: true, explanation: "A bit is a binary digit." }] },
    written: [{ question_id: "written-1", section_id: "section-1", verdict: "good" as const, feedback: "Clear definition." }],
    review_required: false,
    understanding: "understood" as const,
  }],
};

describe("SectionQuiz", () => {
  beforeEach(() => invokeMock.mockReset());

  it("hides the quiz launcher when no approved questions exist", async () => {
    invokeMock.mockResolvedValue({ data: { questions: [], sections: [], attempt: null }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("grade-quiz", { body: { action: "get", cardId: "card-1" } }));
    expect(screen.queryByRole("button", { name: /take the quiz/i })).not.toBeInTheDocument();
  });

  it("restores locked MCQs and written drafts after reopening the lesson thread", async () => {
    invokeMock.mockResolvedValue({ data: { questions, sections, attempt: lockedAttempt }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    const resume = await screen.findByRole("button", { name: "Resume quiz" });
    fireEvent.click(resume);
    expect(await screen.findByLabelText(/Explain a bit\./)).toHaveValue("A bit is one binary digit.");
    expect(screen.queryByText("What is a bit?")).not.toBeInTheDocument();
  });

  it("uses a narrow-screen scrollable dialog and touch-sized answer controls", async () => {
    invokeMock.mockResolvedValue({ data: { questions, sections, attempt: null }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /take the quiz/i }));
    const dialog = await screen.findByRole("dialog", { name: "Lesson quiz" });
    expect(dialog.className).toContain("max-w-3xl");
    expect(dialog.className).toContain("max-h-");
    expect(await screen.findByRole("button", { name: /A binary digit/ })).toBeInTheDocument();
  });

  it("shows saved grading-pending attempts with a retry action", async () => {
    invokeMock.mockResolvedValue({ data: {
      questions, sections,
      attempt: { ...lockedAttempt, status: "grading_pending", results: { grading_error: true, mcq_score: 1, mcq_total: 1 } },
    }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume quiz" }));
    expect(await screen.findByRole("button", { name: "Retry grading" })).toBeInTheDocument();
  });

  it("retries failed grading for the same attempt and renders stored section results", async () => {
    invokeMock
      .mockResolvedValueOnce({ data: {
        questions, sections,
        attempt: { ...lockedAttempt, status: "grading_pending", results: { grading_error: true, mcq_score: 1, mcq_total: 1 } },
      }, error: null })
      .mockResolvedValueOnce({ data: {
        attempt: { ...lockedAttempt, status: "graded", results: gradedResults },
        results: gradedResults,
      }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume quiz" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry grading" }));
    expect(await screen.findByText("Understood")).toBeInTheDocument();
    expect(invokeMock.mock.calls[1][1]).toEqual({ body: { action: "grade", cardId: "card-1", attemptId: "attempt-1", writtenAnswers: lockedAttempt.written_answers } });
  });

  it("creates a fresh attempt when a graded quiz is retaken", async () => {
    invokeMock
      .mockResolvedValueOnce({ data: {
        questions, sections,
        attempt: {
          ...lockedAttempt,
          status: "graded",
          results: { mcq_score: 1, mcq_total: 1, sections: [] },
        },
      }, error: null })
      .mockResolvedValueOnce({ data: { attempt: { ...lockedAttempt, id: "attempt-2", written_answers: {} } }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "View quiz results" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retake" }));
    fireEvent.click(await screen.findByRole("button", { name: /A. A binary digit/ }));
    fireEvent.click(screen.getByRole("button", { name: /Lock answers/ }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(2));
    expect(invokeMock.mock.calls[1][1]).toEqual({
      body: { action: "lock", cardId: "card-1", mcqAnswers: { "mcq-1": 0 }, retake: true },
    });
  });

  it("shows the server's quota message from a non-2xx function response", async () => {
    invokeMock
      .mockResolvedValueOnce({ data: { questions, sections, attempt: lockedAttempt }, error: null })
      .mockResolvedValueOnce({ data: { attempt: lockedAttempt }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: Object.assign(new Error("non-2xx status code"), {
          context: new Response(
            JSON.stringify({ error: "Daily AI limit reached (20 messages)." }),
            { status: 429 },
          ),
        }),
      });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume quiz" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Daily AI limit reached (20 messages).")).toBeInTheDocument();
  });

  it("keeps locked answers and enables retry when written grading fails", async () => {
    invokeMock
      .mockResolvedValueOnce({ data: { questions, sections, attempt: lockedAttempt }, error: null })
      .mockResolvedValueOnce({ data: { attempt: lockedAttempt }, error: null })
      .mockResolvedValueOnce({ data: { status: "grading_pending", error: "Temporary model failure", mcq_score: 1, mcq_total: 1 }, error: null })
      .mockResolvedValueOnce({ data: { attempt: { ...lockedAttempt, status: "graded", results: gradedResults }, results: gradedResults }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume quiz" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    const retry = await screen.findByRole("button", { name: "Retry grading" });
    expect(retry).toBeEnabled();
    expect(invokeMock.mock.calls[2][1]).toEqual({ body: { action: "grade", cardId: "card-1", attemptId: "attempt-1", writtenAnswers: lockedAttempt.written_answers } });
    fireEvent.click(retry);
    expect(await screen.findByText("Understood")).toBeInTheDocument();
  });

});
