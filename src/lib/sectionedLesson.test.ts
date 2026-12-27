import { describe, expect, it } from "vitest";
import { renderStoredOverview, validateSectionedTeachingReply } from "./sectionedLesson";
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
