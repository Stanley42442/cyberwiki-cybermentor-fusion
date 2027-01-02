import { buildTopicIntro } from './lessonCardContext';
import { canContinueLesson, createLessonFlow } from './lessonFlow';
import { describe, expect, it } from "vitest";
import {
  renderStoredOverview,
  stripSectionedLogicCheck,
  stripTrailingButtonPrompt,
  stripClosingQuestion,
  validateSectionedTeachingReply,
  buildReteachFocus,
} from "./sectionedLesson";
describe("sectioned lesson helpers", () => {
  it("renders the stored overview without a model call", () => {
    expect(renderStoredOverview({
      key_points: ["Binary digits represent values."],
      terms: [{ term: "Bit", definition: "A binary digit." }],
      common_mistake: "A bit is not a byte.",
      simple_terms: "A bit is one switch.",
      real_world: "Computers store data as bits.",
    })).toContain("### Important terms\n- **Bit** — A binary digit.");
  });
  it("checks response marker and source-only numbers while ignoring ordered-list numbers", () => {
    const result = validateSectionedTeachingReply("[RESPONSE_START]\n1. Step one\nThe system uses 8 bits and 16 bytes.", "The system uses 8 bits and 16 bytes.");
    expect(result).toEqual({ markerPresent: true, numbersAbsentFromSection: [] });
  });
  it("reports missing markers and numbers without blocking the reply", () => {
    expect(validateSectionedTeachingReply("There are 42 values.", "There are 8 values.")).toEqual({
      markerPresent: false, numbersAbsentFromSection: ["42"],
    });
  });
});

import { buildSectionedLessonState, formatApprovedSectionsMaterial, shouldAppendUnderstandingPrompt } from "./sectionedLesson";

describe("sectioned lesson completion safeguards", () => {
  it("does not append the understanding prompt after the stored overview marks the flow done", () => {
    expect(shouldAppendUnderstandingPrompt("teach")).toBe(true);
    expect(shouldAppendUnderstandingPrompt("done")).toBe(false);
  });

  it("keeps the finished-block instruction in the sectioned lesson state", () => {
    const state = buildSectionedLessonState({
      blockName: "Binary numbers",
      phase: "done",
      sectioned: {
        currentSection: 1,
        sectionIds: ["s1", "s2"],
        sectionTitles: ["Representation", "Arithmetic"],
        previousReplyExcerpt: "Last section excerpt",
        stage: "overview",
      },
    }, "Answer only questions about Binary numbers. Never teach another block.");
    expect(state).toContain("LESSON STAGE: overview");
    expect(state).toContain("FINISHED BLOCK INSTRUCTION:");
    expect(state).toContain("Never teach another block");
  });

  it("formats every approved section for questions after the overview", () => {
    const material = formatApprovedSectionsMaterial([
      { title: "Representation", content: "Bits represent values." },
      { title: "Arithmetic", content: "Binary addition uses carries." },
    ]);
    expect(material).toContain("APPROVED SECTION 1: Representation");
    expect(material).toContain("Bits represent values.");
    expect(material).toContain("APPROVED SECTION 2: Arithmetic");
    expect(material).toContain("Binary addition uses carries.");
  });
});

describe("sectioned replies never carry a Logic Check", () => {
  it("cuts a trailing check in its common forms", () => {
    for (const label of ["Logic Check:", "**Logic Check**", "### 🧠 Logic Check 1:"]) {
      expect(stripSectionedLogicCheck(`Body text.\n\n${label}\nWhy?`)).toBe("Body text.");
    }
  });
  it("keeps ordinary prose and code", () => {
    const reply = "A logic check in hardware compares bits.\n```\nLogic Check:\n```";
    expect(stripSectionedLogicCheck(reply)).toBe(reply);
  });
  it("tells the model not to ask one", () => {
    const state = buildSectionedLessonState({ blockName: "A", phase: "teach", sectioned: { currentSection: 0, sectionIds: ["1"], sectionTitles: ["S"], stage: "teaching" } });
    expect(state).toContain("Do NOT write a Logic Check");
  });
});

describe("button prompts after a finished block", () => {
  it("cuts an invented button line after an answer", () => {
    expect(stripTrailingButtonPrompt('The kernel is the core.\n\nPress the "Ready for OS Fundamentals Check" button below to continue.')).toBe("The kernel is the core.");
  });
  it("keeps a reply that is only the button instruction", () => {
    const only = 'Press the "Ready for Processes and Threads" button below.';
    expect(stripTrailingButtonPrompt(only)).toBe(only);
  });
});

describe("closing questions in teaching sections", () => {
  it("drops a final question paragraph", () => {
    expect(stripClosingQuestion("Body.\n\nConsider a booking system: why use threads?")).toBe("Body.");
  });
  it("keeps statements", () => {
    expect(stripClosingQuestion("Why does it matter?\n\nBecause memory is shared.")).toBe("Why does it matter?\n\nBecause memory is shared.");
  });
});

import { buildSectionReteachState, finishSectionReteach } from "./sectionedLesson";

describe("section quiz remedial teaching", () => {
  const flow = {
    phase: "done" as const,
    part: 3,
    parts: 3,
    retryCount: 0 as const,
    currentQuestion: null,
    pendingAction: null,
    sectioned: {
      cardId: "card-1",
      sectionIds: ["s1", "s2", "s3"],
      sectionTitles: ["First", "Second", "Third"],
      currentSection: 2,
      overview: "Saved overview",
      stage: "overview" as const,
    },
  };

  it("reopens only the requested section and rejects unknown sections", () => {
    const retry = buildSectionReteachState(flow, "s2");
    expect(retry?.phase).toBe("teach");
    expect(retry?.sectioned?.currentSection).toBe(1);
    expect(retry?.sectioned?.stage).toBe("teaching");
    expect(retry?.part).toBe(2);
    expect(buildSectionReteachState(flow, "not-approved")).toBeNull();
  });

  it("finishes a remedial pass at the overview without advancing to a sibling", () => {
    const retry = buildSectionReteachState(flow, "s2");
    expect(retry).not.toBeNull();
    const finished = finishSectionReteach(retry!);
    expect(finished.phase).toBe("done");
    expect(finished.sectioned?.currentSection).toBe(1);
    expect(finished.sectioned?.stage).toBe("overview");
  });
});

describe('continue button', () => {
  it('stays hidden on the topic overview, which has no block yet', () => {
    expect(canContinueLesson(createLessonFlow(1, 3, [], ''))).toBe(false);
    expect(canContinueLesson(createLessonFlow(2, 3, [], 'OS Fundamentals'))).toBe(true);
    expect(canContinueLesson(null)).toBe(false);
  });
});

describe('topic intro from stored cards', () => {
  it('describes each block once and does not repeat titles', () => {
    const intro = buildTopicIntro('Operating Systems', 'How an OS shares hardware. The lesson sequence covers A and B.', [
      { title: 'OS Fundamentals', keyPoints: ['OS provides hardware abstraction.', 'OS performs resource management.', 'x'] },
      { title: 'Privilege Rings', keyPoints: [] },
    ]);
    expect(intro).toContain('- **OS Fundamentals** — OS provides hardware abstraction. OS performs resource management.');
    expect(intro).not.toContain('lesson sequence');
    expect(intro).not.toContain('— **');
  });
});

describe("focused re-teach", () => {
  const questions = [{ id: "m", prompt: "What gives a turn?", options: ["Scheduler", "Disk"] }, { id: "w", prompt: "How is memory shared?" }];
  const result = {
    mcq: { questions: [{ question_id: "m", selected_option: 1, correct_option: 0, correct: false, explanation: "The scheduler does." }] },
    written: [{ question_id: "w", verdict: "weak", feedback: "Good start. You left out: each program gets its own region." }],
  };
  const flow = { phase: "done" as "teach" | "check" | "done", part: 1, parts: 1, retryCount: 0 as const, currentQuestion: null as string | null, blockName: "OS",
    sectioned: { cardId: "c", sectionIds: ["s"], sectionTitles: ["Sharing"], currentSection: 0, overview: null, stage: "overview" as "teaching" | "overview", reteachFocus: undefined as string[] | undefined } };

  it("sends only what was missed, and clears it afterwards", () => {
    const focus = buildReteachFocus(result, questions);
    expect(focus).toHaveLength(2);
    expect(focus[0]).toContain("Student chose: Disk");
    expect(focus[1]).toContain("each program gets its own region");
    expect(focus[1]).not.toContain("Good start");
    const reteach = buildSectionReteachState(flow, "s", focus)!;
    const state = buildSectionedLessonState({ ...reteach, blockName: "OS" });
    expect(state).toContain("RE-TEACH, NOT A REPEAT");
    expect(state).not.toContain("teach the whole section");
    expect(buildSectionReteachState(reteach, "s")!.sectioned!.reteachFocus).toEqual(focus);
    expect(finishSectionReteach(reteach).sectioned!.reteachFocus).toBeUndefined();
  });
});
