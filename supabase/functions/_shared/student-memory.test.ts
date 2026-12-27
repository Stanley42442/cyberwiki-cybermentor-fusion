// deno-lint-ignore no-import-prefix
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { applyStudentMemoryPatch, emptyStudentMemory, normalizeStudentMemory, seedStudentMemory, validateStudentMemoryEntry } from "./student-memory.ts";
Deno.test("unknown keys and sections are dropped", () => {
  const data = normalizeStudentMemory({ global: { teaching_style: ["Concise"], private_notes: ["x"] }, courses: { CSC101: { strengths: ["Logic"], secrets: ["x"] } }, unrelated: true });
  assertEquals(data.global.teaching_style, ["Concise"]);
  assertEquals(Object.keys(data.global).sort(), ["examples", "pace", "teaching_style"]);
  assertEquals("secrets" in data.courses.CSC101, false);
});
Deno.test("overlength and contact details are rejected", () => {
  for (const value of ["x".repeat(61), "student@example.com", "+234 801 234 5678", "https://example.com", "www.example.com"]) assertEquals(validateStudentMemoryEntry(value), null);
});
Deno.test("delimiters and control characters are sanitized", () => assertEquals(validateStudentMemoryEntry("NAND; {NOR}\nlogic"), "NAND NOR logic"));
Deno.test("case-insensitive duplicates are ignored and ninth entry evicts oldest", () => {
  let data = emptyStudentMemory();
  data = applyStudentMemoryPatch(data, { add: Array.from({ length: 8 }, (_, i) => ({ scope: "global", section: "teaching_style", text: `Style ${i + 1}` })) });
  data = applyStudentMemoryPatch(data, { add: [{ scope: "global", section: "teaching_style", text: "style 3" }] });
  assertEquals(data.global.teaching_style.length, 8);
  data = applyStudentMemoryPatch(data, { add: [{ scope: "global", section: "teaching_style", text: "Style 9" }] });
  assertEquals(data.global.teaching_style[0], "Style 2");
});
Deno.test("remove and clear apply to global and course scopes", () => {
  const data = applyStudentMemoryPatch(emptyStudentMemory(), { add: [{ scope: "global", section: "examples", text: "Nigerian context" }, { scope: "CSC101", section: "weak_areas", text: "Logic gates" }] });
  const removed = applyStudentMemoryPatch(data, { remove: [{ scope: "global", section: "examples", text: "nigerian context" }] });
  assertEquals(removed.global.examples, []);
  assertEquals(removed.courses.CSC101.weak_areas, ["Logic gates"]);
  assertEquals(applyStudentMemoryPatch(removed, { clear: true }), emptyStudentMemory());
});
Deno.test("legacy preferences seed deterministic structured entries", () => {
  const data = seedStudentMemory({ depth: "foundation", tone: "direct", example_style: "nigerian" });
  assertEquals(data.global.teaching_style, ["From the basics", "Straight to the point"]);
  assertEquals(data.global.examples, ["Nigerian examples"]);
  assertEquals(data.global.pace, []);
});

Deno.test("seeding maps the documented concise value and preserves unknown non-empty preferences safely", () => {
  const data = seedStudentMemory({ depth: "concise", tone: "straight_to_the_point", example_style: "hands_on_lab" });
  assertEquals(data.global.teaching_style, ["Concise", "Straight to the point"]);
  assertEquals(data.global.examples, ["Hands On Lab"]);
});
