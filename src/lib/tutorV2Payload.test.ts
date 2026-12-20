import { describe, expect, it } from "vitest";
import { buildTutorV2RequestPayload } from "./tutorV2Payload";

describe("buildTutorV2RequestPayload", () => {
  it("keeps lesson state in v2.priority and out of system_instruction", () => {
    const lessonInstruction = "Teach part 2 of 3. Assigned ideas: carry, gear ratios.";
    const payload = buildTutorV2RequestPayload(
      "Core tutor rules only.",
      [{ role: "user", content: "Continue" }],
      {
        courseId: "course-1",
        mode: "teach",
        kind: "teach",
        client: "course",
        priority: [
          { kind: "lesson_state", text: lessonInstruction },
          { kind: "course_material", text: "Course card material" },
          { kind: "memory", text: "Earlier topic memory" },
        ],
      },
    );
    expect(payload.system_instruction.parts[0].text).toBe("Core tutor rules only.");
    expect(payload.system_instruction.parts[0].text).not.toContain("Part 2 of 3");
    expect(payload.v2?.client).toBe("course");
    expect(payload.v2?.priority?.[0].text).toBe(lessonInstruction);
    expect(payload.v2?.priority?.map((block) => block.kind)).toEqual([
      "lesson_state",
      "course_material",
      "memory",
    ]);
  });
});
