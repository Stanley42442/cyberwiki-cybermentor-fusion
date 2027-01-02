import { describe, expect, it } from "vitest";
import { canAccessLecturerWorkspace } from "./lecturer-access";
describe("lecturer workspace access", () => {
  it("allows lecturers and admins", () => { expect(canAccessLecturerWorkspace("lecturer")).toBe(true); expect(canAccessLecturerWorkspace("admin")).toBe(true); });
  it("denies students, contributors, guests and missing profiles", () => {
    for (const tier of ["verified_student", "trusted_contributor", "guest", null, undefined]) expect(canAccessLecturerWorkspace(tier)).toBe(false);
  });
});
