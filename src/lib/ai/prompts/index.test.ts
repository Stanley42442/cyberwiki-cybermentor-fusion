import { describe, expect, it } from "vitest";
import { buildCheckRegenerationInstruction } from "./index";
import { createLessonFlow } from "@/lib/lessonFlow";

describe("replacement Logic Check instruction", () => {
  it("uses the target flow's check number and includes blocked terms", () => {
    const flow = { ...createLessonFlow(1, 3, [], "Binary arithmetic"), phase: "check" as const, check: 2, previousQuestions: ["How is one represented?"] };
    const prompt = buildCheckRegenerationInstruction(flow, ["carry look-ahead"], "Binary addition uses a carry when a column reaches two.");
    expect(prompt).toContain("Logic Check 2 of 3");
    expect(prompt).toContain("carry look-ahead");
    expect(prompt).toContain("Binary addition uses a carry");
    expect(prompt).toContain("replacement Logic Check question");
    expect(prompt).not.toContain("sectionedState");
  });
});

import { selectLessonPrompt } from "./index";

describe("lesson prompt selection", () => {
  it("keeps the legacy prompt when structured prompting is disabled", () => {
    expect(selectLessonPrompt("legacy prompt", null, ["approved-section"])).toBe("legacy prompt");
  });
  it("uses the structured prompt only when approved sections and a prompt are both present", () => {
    expect(selectLessonPrompt("legacy prompt", "structured prompt", ["approved-section"])).toBe("structured prompt");
    expect(selectLessonPrompt("legacy prompt", "structured prompt", [])).toBe("legacy prompt");
  });
});
