import {
  buildJoinedContent,
  canDiscardCard,
  canResolveFinding,
  factCheckerModel,
  findingRecommendation,
  hasOpenFindings,
  mergeFindingStatuses,
  normalizeFactCheck,
  normalizeOverview,
  normalizeQuizQuestions,
  QUIZ_DISTRACTOR_GUIDANCE,
  applyRatings,
  buildCheckUnits,
  findingsFromEvidence,
  splitSentences,
  applyVerification,
  quizForVerification,
  findingsToRate,
  shuffleMcqOptions,
  normalizeSections,
  parseBuilderAction,
  removeExactQuote,
  removeQuoteFromOverview,
  reviewIsCurrent,
  sourceContentToRestore,
  shouldSkipExisting,
} from "./lesson-card-builder.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("Expected " + JSON.stringify(expected) + ", received " + JSON.stringify(actual));
  }
}

function assertThrows(fn: () => unknown, expectedName = "TypeError"): void {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error && error.name === expectedName) return;
    throw new Error("Expected " + expectedName + ", received " + String(error));
  }
  throw new Error("Expected " + expectedName + " to be thrown");
}

Deno.test("builder action parser accepts Phase 3b operations", () => {
  assertEquals(parseBuilderAction(undefined), "cards");
  for (const action of ["sections", "quiz", "check", "resolve", "discard", "approve"]) {
    assertEquals(parseBuilderAction(action), action);
  }
  assertThrows(() => parseBuilderAction("rebuild"));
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
  assertThrows(() => normalizeOverview({ ...overview, terms: [] }), "TypeError");
});

Deno.test("sections follow the source-dependent 500-character hard minimum", () => {
  const section = (title: string, size = 1500) => ({ title, content: "x".repeat(size), key_points: ["One", "Two"] });
  assertEquals(normalizeSections([section("A", 700)]).length, 1);
  assertThrows(() => normalizeSections([section("A", 499)]), "TypeError");
  assertThrows(() => normalizeSections([section("A"), section("A")]), "TypeError");
});

Deno.test("quiz validation requires 2-3 MCQs and one standalone written question per section", () => {
  const sections = [{ id: "s1", title: "Section One" }, { id: "s2", title: "Section Two" }];
  const questions = sections.flatMap((section) => [
    { section_title: section.title, type: "mcq", prompt: "Which statement is accurate?", options: ["A", "B", "C", "D"], correct_option: 1, explanation: "B is supported by the section." },
    { section_title: section.title, type: "mcq", prompt: "What is the next step?", options: ["A", "B", "C", "D"], correct_option: 0, explanation: "A is the next step." },
    { section_title: section.title, type: "written", prompt: "Explain the mechanism in your own words.", marking_points: ["Point one", "Point two"] },
  ]);
  assertEquals(normalizeQuizQuestions(questions, sections).length, 6);
  assertThrows(() => normalizeQuizQuestions(questions.slice(1), sections), "TypeError");
  assertThrows(() => normalizeQuizQuestions(questions.map((q) => q.type === "mcq" ? { ...q, correct_option: 9 } : q), sections), "TypeError");
});

Deno.test("quiz distractor guidance requires believable, balanced misconceptions", () => {
  assertEquals(QUIZ_DISTRACTOR_GUIDANCE.includes("a real mix-up between ideas in this section"), true);
  assertEquals(QUIZ_DISTRACTOR_GUIDANCE.includes("a true statement that does not answer this question"), true);
  assertEquals(QUIZ_DISTRACTOR_GUIDANCE.includes("cause and effect swapped"), true);
  assertEquals(QUIZ_DISTRACTOR_GUIDANCE.includes("permanent, all, or automatically upgrades"), true);
  assertEquals(QUIZ_DISTRACTOR_GUIDANCE.includes("similar in length and grammatical structure"), true);
  assertEquals(QUIZ_DISTRACTOR_GUIDANCE.includes("Exactly one option must be correct"), true);
});

Deno.test("fact-check mock reports an invented date and filters quotes not found exactly", () => {
  const checkedText = "The early design used a mechanical counter. On 17 March 1890, the device entered service.";
  const mockedModelOutput = {
    findings: [
      { section_id: "section-1", quote: "On 17 March 1890, the device entered service.", kind: "added_fact", reason: "The source does not state this date or event." },
      { section_id: "section-1", quote: "The device entered service in 1890.", kind: "added_fact", reason: "This sentence is not present verbatim." },
    ],
  };
  const result = normalizeFactCheck(mockedModelOutput, [{ section_id: "section-1", text: checkedText }]);
  assertEquals(result.findings.length, 1);
  assertEquals(result.findings[0].kind, "added_fact");
  assertEquals(result.findings[0].quote, "On 17 March 1890, the device entered service.");
  assertEquals(result.unmatched, 1);
});

Deno.test("fact-check rejects malformed output instead of treating it as clean", () => {
  assertThrows(() => normalizeFactCheck({ findings: "none" }, [{ section_id: "s1", text: "text" }]), "TypeError");
  assertThrows(() => normalizeFactCheck({
    findings: [{ section_id: "s1", quote: "sentence", kind: "unknown", reason: "reason" }],
  }, [{ section_id: "s1", text: "sentence" }]), "TypeError");
});

Deno.test("finding decisions survive a re-check and new findings remain open", () => {
  const previous = [
    { id: "keep-1", section_id: "s1", quote: "An analogy.", kind: "added_explanation" as const, reason: "Review this.", status: "kept" as const },
    { id: "del-1", section_id: "s1", quote: "A false date.", kind: "added_fact" as const, reason: "Unsupported.", status: "deleted" as const },
  ];
  const fresh = [
    { id: "new-1", section_id: "s1", quote: "An analogy.", kind: "added_explanation" as const, reason: "Still noted.", status: "open" as const },
    { id: "new-2", section_id: "s1", quote: "A new claim.", kind: "added_fact" as const, reason: "Unsupported.", status: "open" as const },
  ];
  const merged = mergeFindingStatuses(previous, fresh);
  assertEquals(merged.map((finding) => finding.status), ["kept", "open", "deleted"]);
  assertEquals(merged[0].id, "keep-1");
  assertEquals(hasOpenFindings(merged), true);
  assertEquals(hasOpenFindings([merged[0], merged[2]]), false);
  const stillOpen = mergeFindingStatuses([
    { id: "open-1", section_id: "s1", quote: "Still unsupported.", kind: "added_fact", reason: "Source does not say this.", status: "open" },
  ], []);
  assertEquals(stillOpen[0].status, "open");
  assertEquals(hasOpenFindings(stillOpen), true);
  const reappeared = mergeFindingStatuses(previous, [
    { id: "again-1", section_id: "s1", quote: "A false date.", kind: "added_fact", reason: "The claim reappeared.", status: "open" },
  ]);
  assertEquals(reappeared.find(finding => finding.quote === "A false date.")?.status, "open");
});

Deno.test("fact checker selects the other model from the section writer", () => {
  assertEquals(factCheckerModel("gemma-4-31b-it"), "gemini-3.1-flash-lite");
  assertEquals(factCheckerModel("gemini-3.1-flash-lite"), "gemini-3.5-flash-lite");
  assertEquals(factCheckerModel(null), "gemini-3.1-flash-lite");
});

Deno.test("approval requires a checked current hash and no open findings", () => {
  const clean = { content_hash: "abc", checked_at: "2026-12-26T00:00:00Z", findings: [] };
  assertEquals(reviewIsCurrent(clean, "abc"), true);
  assertEquals(reviewIsCurrent(clean, "changed"), false);
  assertEquals(reviewIsCurrent({ ...clean, findings: [{ id: "x", section_id: "s1", quote: "x", kind: "added_fact" as const, reason: "r", status: "open" as const }] }, "abc"), false);
  assertEquals(reviewIsCurrent({ ...clean, checked_at: null }, "abc"), false);
});

Deno.test("sentence removal updates only an exact quote and keeps surrounding text readable", () => {
  assertEquals(removeExactQuote("First sentence. Invented date sentence. Last sentence.", "Invented date sentence."), "First sentence. Last sentence.");
  assertEquals(removeExactQuote("Keep this text.", "missing sentence"), null);
  const overview = { key_points: ["First point.", "Unsupported date."] };
  const result = removeQuoteFromOverview(overview, "Unsupported date.");
  assertEquals(result.removed, true);
  assertEquals((result.overview as { key_points: string[] }).key_points, ["First point."]);
});

Deno.test("discard is limited to draft cards and restores the saved source text", () => {
  assertEquals(canDiscardCard("draft", ["draft", "draft"]), true);
  assertEquals(canDiscardCard("approved", ["draft"]), false);
  assertEquals(canDiscardCard("draft", ["draft", "approved"]), false);
  assertEquals(sourceContentToRestore("Original source card text", "Joined section text"), "Original source card text");
  assertEquals(sourceContentToRestore(null, "Current draft content"), "Current draft content");
});

Deno.test("joined card content is deterministic and follows section order", () => {
  assertEquals(buildJoinedContent([{ title: "First", content: "A" }, { title: "Second", content: "B" }]), "## First\n\nA\n\n## Second\n\nB");
});

Deno.test("builder never overwrites an existing phase output", () => {
  assertEquals(shouldSkipExisting([]), false);
  assertEquals(shouldSkipExisting([{ id: "existing" }]), true);
});

Deno.test("quiz section titles match despite spacing differences", () => {
  const item = (type: string) => ({
    section_title: "Section   One", type, prompt: "Which statement is accurate?", options: type === "mcq" ? ["A", "B", "C", "D"] : [],
    correct_option: type === "mcq" ? 1 : null, explanation: "Supported.", marking_points: ["Point one", "Point two"],
  });
  assertEquals(normalizeQuizQuestions([item("mcq"), item("mcq"), item("written")], [{ id: "s1", title: "Section One" }]).length, 3);
});

Deno.test("deleting a sentence leaves code indentation and lists elsewhere untouched", () => {
  const text = "Intro stays.  Remove me.\n\n```\nif x:\n    run  .env\n```\n- Gone.\n- Kept.";
  assertEquals(removeExactQuote(text, "Remove me."), "Intro stays.\n\n```\nif x:\n    run  .env\n```\n- Gone.\n- Kept.");
  assertEquals(removeExactQuote(text, "Gone."), "Intro stays.  Remove me.\n\n```\nif x:\n    run  .env\n```\n- Kept.");
});

Deno.test("quiz accepts common spellings of the question type and reports unknown ones", () => {
  const item = (type: string) => ({
    section_title: "Section One", type, prompt: "Which statement is correct here?",
    options: ["a", "b", "c", "d"], correct_option: 0, explanation: "Because.", marking_points: ["point one", "point two"],
  });
  const sections = [{ id: "s1", title: "Section One" }];
  const result = normalizeQuizQuestions([item("MCQ"), item("multiple_choice"), item("Short answer")], sections);
  assertEquals(result.map((q) => q.type), ["mcq", "mcq", "written"]);
  assertThrows(() => normalizeQuizQuestions([item("true_false")], sections), "TypeError");
});

Deno.test("fact-check ratings normalize safely and recommendations are computed in code", () => {
  const target = [{ section_id: "s1", text: "A sentence supported by the source." }];
  const rated = normalizeFactCheck({
    findings: [{
      section_id: "s1", quote: "A sentence supported by the source.", kind: "added_explanation",
      reason: "It adds context.", accuracy: "correct", value: "important",
      advice: "This context helps students connect the concept to its use.",
    }],
  }, target).findings[0];
  assertEquals(rated.accuracy, "correct");
  assertEquals(rated.value, "important");
  assertEquals(findingRecommendation(rated), "Keep");

  const legacy = normalizeFactCheck({
    findings: [{
      section_id: "s1", quote: "A sentence supported by the source.", kind: "added_explanation",
      reason: "Legacy finding without ratings.",
    }],
  }, target).findings[0];
  assertEquals(legacy.accuracy, null);
  assertEquals(legacy.value, null);
  assertEquals(legacy.advice, null);
  assertEquals(findingRecommendation(legacy), "Not rated");

  const unknown = normalizeFactCheck({
    findings: [{
      section_id: "s1", quote: "A sentence supported by the source.", kind: "added_explanation",
      reason: "Unknown model labels are non-fatal.", accuracy: "excellent", value: "essential",
      advice: "A".repeat(250),
    }],
  }, target).findings[0];
  assertEquals(unknown.accuracy, null);
  assertEquals(unknown.value, null);
  assertEquals(unknown.advice?.length, 200);
  assertEquals(findingRecommendation(unknown), "Not rated");

  const oneSentence = normalizeFactCheck({
    findings: [{
      section_id: "s1", quote: "A sentence supported by the source.", kind: "added_explanation",
      reason: "Advice is one sentence.", accuracy: "correct", value: "minor",
      advice: "First sentence. Second sentence should not be shown.",
    }],
  }, target).findings[0];
  assertEquals(oneSentence.advice, "First sentence.");

  assertEquals(findingRecommendation({ kind: "added_fact", accuracy: "wrong", value: "minor" }), "Remove");
  assertEquals(findingRecommendation({ kind: "added_fact", accuracy: "doubtful", value: "helpful" }), "Remove");
  assertEquals(findingRecommendation({ kind: "added_fact", accuracy: "correct", value: "helpful" }), "Keep");
  assertEquals(findingRecommendation({ kind: "added_fact", accuracy: "correct", value: "minor" }), "Your call");
  assertEquals(findingRecommendation({ kind: "contradiction", accuracy: "correct", value: "important" }), "Remove");
});

Deno.test("a kept finding can be deleted only while its card and sections are drafts", () => {
  assertEquals(canResolveFinding("draft", ["draft"], "open", "keep"), true);
  assertEquals(canResolveFinding("draft", ["draft"], "kept", "keep"), false);
  assertEquals(canResolveFinding("draft", ["draft"], "kept", "delete"), true);
  assertEquals(canResolveFinding("draft", ["draft"], "open", "delete"), true);
  assertEquals(canResolveFinding("draft", ["draft"], "deleted", "delete"), false);
  assertEquals(canResolveFinding("approved", ["draft"], "kept", "delete"), false);
  assertEquals(canResolveFinding("draft", ["approved"], "kept", "delete"), false);
});

Deno.test("earlier unrated findings are picked up and rated", () => {
  const old = { id: "a", section_id: "overview", quote: "Entropy is used in data compression.", kind: "added_fact" as const, reason: "r", status: "kept" as const };
  assertEquals(findingsToRate([old]).length, 1);
  const rated = applyRatings([old], { ratings: [{ id: "a", accuracy: "correct", value: "important", advice: "Core use of entropy." }] });
  assertEquals([rated[0].accuracy, rated[0].value, rated[0].status], ["correct", "important", "kept"]);
  assertEquals(findingsToRate(rated).length, 0);
  assertEquals(applyRatings([old], null)[0].accuracy, undefined);
});

Deno.test("MCQ shuffle keeps the right answer and spreads positions", () => {
  const draft = { section_id: "s", type: "mcq" as const, position: 1, prompt: "p", options: ["w1", "right", "w2", "w3"], correct_option: 1, explanation: "e", marking_points: [] };
  const out = shuffleMcqOptions([draft, draft, draft, draft]);
  for (const q of out) {
    assertEquals(q.options[q.correct_option!], "right");
    assertEquals([...q.options].sort(), ["right", "w1", "w2", "w3"]);
  }
  assertEquals(out.map((q) => q.correct_option).sort(), [0, 1, 2, 3]);
});

Deno.test("answer check is blind, fixes wrong answers and reports unfixable questions", () => {
  const mcq = { section_id: "s", type: "mcq" as const, position: 1, prompt: "Which is right?", options: ["a", "b", "c", "d"], correct_option: 0, explanation: "old", marking_points: [] };
  const written = { section_id: "s", type: "written" as const, position: 1, prompt: "Explain it.", options: [], correct_option: null, explanation: "e", marking_points: ["one", "two", "extra"] };
  assertEquals(JSON.stringify(quizForVerification([mcq, written])).includes("correct_option"), false);

  const fixed = applyVerification([mcq, written], { results: [{ n: 0, correct: [2], reason: "c is right" }, { n: 1, bad_points: [2] }] });
  assertEquals([fixed.drafts[0].correct_option, fixed.drafts[0].explanation], [2, "c is right"]);
  assertEquals(fixed.drafts[1].marking_points, ["one", "two"]);
  assertEquals([fixed.answersChanged, fixed.pointsRemoved, fixed.problems.length], [1, 1, 0]);

  const bad = applyVerification([mcq, written], { results: [{ n: 0, correct: [1, 2] }, { n: 1, bad_points: [0, 1] }] });
  assertEquals(bad.problems.length, 2);
  assertThrows(() => applyVerification([mcq], { results: [] }), "TypeError");
});

Deno.test("sentences without real evidence in the note become findings", () => {
  const source = "The Operating System (OS) provides hardware abstraction and resource management.";
  const units = buildCheckUnits(
    [{ id: "s1", content: "## Heading\nThe OS provides hardware abstraction to programs. You simply click Print and the printer works." }],
    { key_points: [], real_world: "Think of the OS as a friendly translator." },
  );
  assertEquals(units.length, 3);
  const { findings } = findingsFromEvidence(units, { results: [
    { n: 0, evidence: "provides hardware abstraction" },
    { n: 1, evidence: "clicking print works everywhere" },
    { n: 2, evidence: "" },
  ] }, source);
  assertEquals(findings.map((f) => f.quote), ["You simply click Print and the printer works.", "Think of the OS as a friendly translator."]);
  assertThrows(() => findingsFromEvidence(units, { results: [{ n: 0, evidence: "" }] }, source), "TypeError");
  assertEquals(splitSentences("A coin, e.g. a fair one, gives 0.5 each. It is 1 bit of entropy.").length, 2);
});

Deno.test("overview repeats of a section sentence are not flagged twice", () => {
  const units = [
    { section_id: "s1", sentence: "The OS is a layer between hardware and software." },
    { section_id: "overview", sentence: "The OS mediates between software and hardware." },
    { section_id: "overview", sentence: "Printers hide their nozzles from you." },
  ];
  const { findings } = findingsFromEvidence(units, { results: [
    { n: 0, evidence: "", kind: "fact", reason: "The note does not call it a layer." },
    { n: 1, evidence: "", repeats: 0 },
    { n: 2, evidence: "", kind: "explanation", repeats: 1 },
  ] }, "Unrelated note text.");
  assertEquals(findings.map((f) => [f.kind, f.section_id]), [["added_fact", "s1"], ["added_explanation", "overview"]]);
  assertEquals(findings[0].reason, "The note does not call it a layer.");
});


Deno.test('a sentence copied from the note is never flagged', () => {
  const sentence = 'This system is efficient because it treats the most significant bit as a sign indicator.';
  const units = [{ section_id: 's1', sentence }, { section_id: 's1', sentence: 'It is used by every modern processor in the world today.' }];
  const results = { results: [{ n: 0, evidence: '' }, { n: 1, evidence: '' }] };
  const { findings } = findingsFromEvidence(units, results, 'Intro text. ' + sentence + ' More text.');
  if (findings.length !== 1 || findings[0].quote !== units[1].sentence) throw new Error('copied sentence was flagged');
});
