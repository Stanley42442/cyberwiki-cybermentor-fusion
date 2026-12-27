import { describe, expect, it } from "vitest";
import { isStructuredPromptsEnabled } from "./featureFlags";

describe("structured prompt feature flag", () => {
  it("is disabled for missing, false, or other values", () => {
    expect(isStructuredPromptsEnabled(undefined)).toBe(false);
    expect(isStructuredPromptsEnabled("false")).toBe(false);
    expect(isStructuredPromptsEnabled("1")).toBe(false);
  });
  it("is enabled only by the literal true value", () => {
    expect(isStructuredPromptsEnabled("true")).toBe(true);
  });
});
