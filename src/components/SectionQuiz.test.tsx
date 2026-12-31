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
});
