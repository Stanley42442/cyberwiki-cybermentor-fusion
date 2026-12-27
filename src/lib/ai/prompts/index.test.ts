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
