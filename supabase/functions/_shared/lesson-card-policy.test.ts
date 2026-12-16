import {
  hasApprovedLessonCards,
  parseRegenerateFlag,
} from "./lesson-card-policy.ts";

Deno.test("regenerate defaults to false and accepts explicit booleans", () => {
  if (parseRegenerateFlag(undefined) !== false) {
    throw new Error("default must be false");
  }
  if (parseRegenerateFlag(true) !== true) {
    throw new Error("true must be accepted");
  }
  if (parseRegenerateFlag(false) !== false) {
    throw new Error("false must be accepted");
  }
});

Deno.test("regenerate rejects truthy strings and other non-boolean values", () => {
  for (const value of ["false", "true", 1, 0, null, {}]) {
    let rejected = false;
    try {
      parseRegenerateFlag(value);
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error(`Expected rejection for ${String(value)}`);
    }
  }
});

Deno.test("approved cards block destructive regeneration", () => {
  if (!hasApprovedLessonCards([{ status: "draft" }, { status: "approved" }])) {
    throw new Error("approved cards must block regeneration");
  }
  if (hasApprovedLessonCards([{ status: "draft" }])) {
    throw new Error("draft-only topics should remain regenerable");
  }
  if (hasApprovedLessonCards([])) {
    throw new Error("empty topics should remain regenerable");
  }
});
