import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { normalizeOverview, normalizeQuizQuestions, normalizeSections, parseBuilderAction, shouldSkipExisting } from "./lesson-card-builder.ts";

Deno.test("builder action defaults to cards and rejects unknown actions", () => {
  assertEquals(parseBuilderAction(undefined), "cards");
  assertEquals(parseBuilderAction("sections"), "sections");
  assertThrows(() => parseBuilderAction("rebuild"), TypeError);
});

Deno.test("overview requires all five stored overview fields", () => {
  const overview = {
    key_points: ["A", "B", "C"],
    terms: [{ term: "Term A", definition: "Meaning A" }, { term: "Term B", definition: "Meaning B" }, { term: "Term C", definition: "Meaning C" }],
    common_mistake: "A common mistake",
    simple_terms: "An explanation in simple terms",
    real_world: "A real-world use",
  };
  assertEquals(normalizeOverview(overview).terms.length, 3);
  assertThrows(() => normalizeOverview({ ...overview, terms: [] }), TypeError);
});

Deno.test("sections are bounded to one through three complete unique sections", () => {
  const section = (title: string) => ({ title, content: "x".repeat(1800), key_points: ["One", "Two"] });
  assertEquals(normalizeSections([section("A"), section("B")]).length, 2);
  assertThrows(() => normalizeSections([]), TypeError);
  assertThrows(() => normalizeSections([section("A"), section("A")]), TypeError);
  assertThrows(() => normalizeSections([section("A"), { ...section("B"), content: "short" }]), TypeError);
});

Deno.test("quiz validation requires 2-3 MCQs and one standalone written question per section", () => {
  const sections = [{ id: "s1", title: "Section One" }, { id: "s2", title: "Section Two" }];
  const questions = sections.flatMap((section) => [
    { section_title: section.title, type: "mcq", prompt: "Which statement is accurate?", options: ["A", "B", "C", "D"], correct_option: 1, explanation: "B is supported by the section." },
    { section_title: section.title, type: "mcq", prompt: "What is the next step?", options: ["A", "B", "C", "D"], correct_option: 0, explanation: "A is the next step." },
    { section_title: section.title, type: "written", prompt: "Explain the mechanism in your own words.", marking_points: ["Point one", "Point two"] },
  ]);
  assertEquals(normalizeQuizQuestions(questions, sections).length, 6);
  assertThrows(() => normalizeQuizQuestions(questions.slice(1), sections), TypeError);
  assertThrows(() => normalizeQuizQuestions(questions.map((q) => q.type === "mcq" ? { ...q, correct_option: 9 } : q), sections), TypeError);
});

Deno.test("builder never overwrites an existing phase output", () => {
  assertEquals(shouldSkipExisting([]), false);
  assertEquals(shouldSkipExisting([{ id: "existing" }]), true);
});
