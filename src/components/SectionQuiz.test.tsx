import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SectionQuiz, { formatQuizSectionHeading, numberQuizQuestions } from "./SectionQuiz";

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
  it("formats lesson section positions and numbers questions continuously across sections", () => {
    const orderedSections = [
      { id: "section-1", title: "Bits", position: 0 },
      { id: "section-2", title: "Bytes", position: 1 },
    ];
    const numbered = numberQuizQuestions(orderedSections, [
      { id: "q1", section_id: "section-1" },
      { id: "q2", section_id: "section-1" },
      { id: "q3", section_id: "section-2" },
      { id: "q4", section_id: "section-2" },
    ]);
    expect(formatQuizSectionHeading(orderedSections[0], orderedSections)).toBe("Section 1 of 2 · Bits");
    expect(formatQuizSectionHeading(orderedSections[1], orderedSections)).toBe("Section 2 of 2 · Bytes");
    expect(numbered.flatMap((group) => group.questions.map((item) => item.number))).toEqual([1, 2, 3, 4]);
  });

  it("shows prominent section headings and continuous MCQ numbering on the choice screen", async () => {
    const multiSections = [
      { id: "section-1", title: "Bits", position: 0 },
      { id: "section-2", title: "Bytes", position: 1 },
    ];
    const multiQuestions = [
      { id: "m1", section_id: "section-1", type: "mcq", prompt: "Define a bit clearly?", options: ["A", "B"], position: 1 },
      { id: "m2", section_id: "section-1", type: "mcq", prompt: "What does binary mean?", options: ["A", "B"], position: 2 },
      { id: "m3", section_id: "section-2", type: "mcq", prompt: "How many bits are in a byte?", options: ["Eight", "Four"], position: 1 },
      { id: "m4", section_id: "section-2", type: "mcq", prompt: "What does a byte represent?", options: ["A group", "A single digit"], position: 2 },
    ];
    invokeMock.mockResolvedValue({ data: { questions: multiQuestions, sections: multiSections, attempt: null }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /take the quiz/i }));
    expect(await screen.findByText("Section 1 of 2 · Bits")).toBeInTheDocument();
    expect(screen.getByText("Section 2 of 2 · Bytes")).toBeInTheDocument();
    expect(screen.getByText("1. Define a bit clearly?")).toBeInTheDocument();
    expect(screen.getByText("2. What does binary mean?")).toBeInTheDocument();
    expect(screen.getByText("3. How many bits are in a byte?")).toBeInTheDocument();
    expect(screen.getByText("4. What does a byte represent?")).toBeInTheDocument();
  });

  it("numbers written questions continuously and labels their lesson sections", async () => {
    const multiSections = [
      { id: "section-1", title: "Bits", position: 0 },
      { id: "section-2", title: "Bytes", position: 1 },
    ];
    const multiQuestions = [
      { id: "w1", section_id: "section-1", type: "written", prompt: "Explain what a bit represents.", options: [], position: 1 },
      { id: "w2", section_id: "section-2", type: "written", prompt: "Explain what a byte represents.", options: [], position: 1 },
    ];
    const attempt = { ...lockedAttempt, mcq_answers: {}, written_answers: { w1: "", w2: "" } };
    invokeMock.mockResolvedValue({ data: { questions: multiQuestions, sections: multiSections, attempt }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume quiz" }));
    expect(await screen.findByText("Section 1 of 2 · Bits")).toBeInTheDocument();
    expect(screen.getByText("Section 2 of 2 · Bytes")).toBeInTheDocument();
    expect(screen.getByText("1. Explain what a bit represents.")).toBeInTheDocument();
    expect(screen.getByText("2. Explain what a byte represents.")).toBeInTheDocument();
  });

  it("numbers result questions continuously across section blocks", async () => {
    const multiSections = [
      { id: "section-1", title: "Bits", position: 0 },
      { id: "section-2", title: "Bytes", position: 1 },
    ];
    const multiQuestions = [
      { id: "m1", section_id: "section-1", type: "mcq", prompt: "Define a bit clearly?", options: ["A bit", "A byte"], position: 1 },
      { id: "w1", section_id: "section-1", type: "written", prompt: "Explain a bit.", options: [], position: 1 },
      { id: "m2", section_id: "section-2", type: "mcq", prompt: "Define a byte clearly?", options: ["Eight bits", "One bit"], position: 1 },
      { id: "w2", section_id: "section-2", type: "written", prompt: "Explain a byte.", options: [], position: 1 },
    ];
    const results = {
      mcq_score: 1,
      mcq_total: 2,
      sections: [
        { section_id: "section-1", title: "Bits", mcq: { correct: 1, total: 1, questions: [{ question_id: "m1", section_id: "section-1", selected_option: 0, correct_option: 0, correct: true, explanation: "A bit is one binary digit." }] }, written: [{ question_id: "w1", section_id: "section-1", verdict: "good", feedback: "Clear.", review_required: false }], understanding: "understood" },
        { section_id: "section-2", title: "Bytes", mcq: { correct: 0, total: 1, questions: [{ question_id: "m2", section_id: "section-2", selected_option: 1, correct_option: 0, correct: false, explanation: "A byte contains eight bits." }] }, written: [{ question_id: "w2", section_id: "section-2", verdict: "weak", feedback: "You left out the eight-bit relationship.", review_required: false }], understanding: "reread" },
      ],
    };
    invokeMock.mockResolvedValue({ data: { questions: multiQuestions, sections: multiSections, attempt: { ...lockedAttempt, status: "graded", results } }, error: null });
    render(<SectionQuiz cardId="card-1" onTeachAgain={vi.fn()} onContinue={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "View quiz results" }));
    expect(await screen.findByText("Section 1 of 2 · Bits")).toBeInTheDocument();
    expect(screen.getByText("Section 2 of 2 · Bytes")).toBeInTheDocument();
    expect(screen.getByText("1. Define a bit clearly?")).toBeInTheDocument();
    expect(screen.getByText("2. Explain a bit.")).toBeInTheDocument();
    expect(screen.getByText("3. Define a byte clearly?")).toBeInTheDocument();
    expect(screen.getByText("4. Explain a byte.")).toBeInTheDocument();
  });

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
