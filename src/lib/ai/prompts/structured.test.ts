import { describe, expect, it } from "vitest";
import { buildStructuredStagePrompt } from "./structured";
import { buildTutorCore } from "./core";
import { buildTeachRules } from "./steps/teach";
import { buildAskRules } from "./steps/ask";
import { buildGradeRules } from "./steps/grade";
describe("structured stage prompts", () => {
  it("retains every core and teach rule inside key/value fields", () => {
    const prompt = buildStructuredStagePrompt("teach");
    for (const rule of [...buildTutorCore().split("\n"), ...buildTeachRules().split("\n")]) expect(prompt).toContain(rule);
    expect(prompt).toContain("step: teach");
    expect(prompt).toContain("instruction: |");
    expect(prompt).toContain("style: |");
    expect(prompt).toContain("never_add:");
    expect(prompt).toContain('first_line: "[RESPONSE_START]"');
  });
  it("keeps ask and grade rules isolated to their own stage", () => {
    const ask = buildStructuredStagePrompt("ask"), grade = buildStructuredStagePrompt("grade");
    for (const rule of buildAskRules().split("\n")) expect(ask).toContain(rule);
    for (const rule of buildGradeRules().split("\n")) expect(grade).toContain(rule);
    expect(ask).not.toContain("TEACH STEP");
    expect(grade).not.toContain("ASK STEP");
  });
  it("keeps student profile as a separate priority data source, not an instruction", () => {
    const prompt = buildStructuredStagePrompt("teach");
    expect(prompt).toContain("student_context: a separate priority data block");
    expect(prompt).not.toContain("student:\\n");
    expect(prompt).not.toContain("teaching_style {");
  });
});

import { chooseStructuredStagePrompt } from "./structured";

describe("structured prompt comparison switch", () => {
  it("keeps the legacy prompt when the flag is off or no approved sections exist", () => {
    expect(chooseStructuredStagePrompt("legacy", "teach", false, ["section-1"])).toBe("legacy");
    expect(chooseStructuredStagePrompt("legacy", "teach", true, [])).toBe("legacy");
  });

  it("selects the structured prompt only for approved sectioned cards when enabled", () => {
    expect(chooseStructuredStagePrompt("legacy", "teach", true, ["section-1"])).toContain("step: teach");
  });
});
