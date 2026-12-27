import { buildGroqSystem, groqMessages, streamGroq, GROQ_SYSTEM_BUDGET_DEFAULT } from "./groq.ts";

function assert(value: unknown, message = "assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

function assertEquals<T>(actual: T, expected: T) {
  if (!Object.is(actual, expected)) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`);
}

Deno.test("trims a long prompt but keeps rules, preferences and the latest message", () => {
  const turn = (text: string) => ({ role: "user", parts: [{ text }] });
  const msgs = groqMessages("RULES" + "x".repeat(30_000) + "PREFS", [turn("old".repeat(2000)), turn("latest")]);
  assert(msgs.messages[0].content.startsWith("RULES") && msgs.messages[0].content.endsWith("PREFS"));
  assertEquals(msgs.messages.at(-1)!.content, "latest");
  assert(msgs.messages.reduce((n, m) => n + m.content.length, 0) < 17_100);
});


function streamResponse(text: string, finishReason: string | null): Response {
  const first = { choices: [{ delta: { content: text }, finish_reason: null }] };
  const last = { choices: [{ delta: {}, finish_reason: finishReason }] };
  return new Response(`data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(last)}\n\n`);
}

async function withMockedFetch(
  mock: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>,
) {
  const original = globalThis.fetch;
  globalThis.fetch = mock as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

Deno.test("Groq streaming rejects partial continuations and accepts a completed continuation", async () => {
  let calls = 0;
  await withMockedFetch(async () => {
    calls++;
    return calls === 1
      ? streamResponse("partial lesson", "length")
      : new Response("rate limited", { status: 429 });
  }, async () => {
    let visible = "";
    let failure: unknown;
    try {
      await streamGroq("test-key", "rules", [{ role: "user", parts: [{ text: "teach" }] }], chunk => { visible += chunk; });
    } catch (error) {
      failure = error;
    }
    assert(failure instanceof Error);
    assert((failure as Error).message.includes("continuation failed"));
    assertEquals(visible, "partial lesson");
    assertEquals(calls, 2);
  });

  let requestBodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  let call = 0;
  await withMockedFetch(async (_input, init) => {
    requestBodies.push(JSON.parse(String(init?.body)));
    call++;
    return call === 1 ? streamResponse("first half", "length") : streamResponse("second half", "stop");
  }, async () => {
    let visible = "";
    const result = await streamGroq("test-key", "rules", [{ role: "user", parts: [{ text: "teach" }] }], chunk => { visible += chunk; });
    assertEquals(result.finishReason, "stop");
    assertEquals(visible, "first halfsecond half");
    assertEquals(requestBodies.length, 2);
    assert(requestBodies[1].messages.some(message => message.role === "assistant" && message.content === "first half"));
  });

  await withMockedFetch(async () => streamResponse("possibly partial", null), async () => {
    let failure: unknown;
    try {
      await streamGroq("test-key", "rules", [{ role: "user", parts: [{ text: "teach" }] }], () => {});
    } catch (error) {
      failure = error;
    }
    assert(failure instanceof Error);
    assert((failure as Error).message.includes("finish reason"));
  });
});

Deno.test("Groq streaming requests reserve the reviewed 3,000 completion-token ceiling", async () => {
  const requestBodies: { max_completion_tokens?: number }[] = [];
  await withMockedFetch(async (_input, init) => {
    requestBodies.push(JSON.parse(String(init?.body)));
    return streamResponse("ok", "stop");
  }, async () => {
    await streamGroq("test-key", "rules", [{ role: "user", parts: [{ text: "teach" }] }], () => {});
  });
  assertEquals(requestBodies[0]?.max_completion_tokens, 3000);
});

Deno.test("priority prompt preserves lesson state and trims core before priority", () => {
  const core = "CORE-HEAD " + "c".repeat(39_970) + " CORE-TAIL";
  const transcript = "T".repeat(2_000);
  const lesson = "LESSON STATE HEADER\nPart 2 of 3\nAssigned ideas: carry mechanism, gear ratios, decimal wheels\nACTUAL CONTENT ALREADY TAUGHT IN THIS BLOCK\n" + transcript;
  const built = groqMessages(core, [{ role: "user", parts: [{ text: "continue" }] }],
    [{ kind: "lesson_state", text: lesson }], "student style suffix");
  const system = built.messages[0].content;
  assert(system.includes("Part 2 of 3"));
  assert(system.includes("carry mechanism") && system.includes("gear ratios") && system.includes("decimal wheels"));
  assert(system.includes(transcript.slice(-500)));
  assert(built.metrics.droppedChars > 0);
  assertEquals(built.metrics.priorityChars, lesson.length);
});

Deno.test("legacy short Groq prompt remains unchanged without priority blocks", () => {
  const legacy = "short system prompt";
  const built = groqMessages(legacy, [{ role: "user", parts: [{ text: "hello" }] }]);
  assertEquals(built.messages[0].content, legacy);
});

Deno.test("priority caps preserve lesson header and ideas while bounding course and memory", () => {
  const lesson = "LESSON STATE HEADER\nPart 2 of 3\nAssigned ideas: carry mechanism, gear ratios\nACTUAL CONTENT ALREADY TAUGHT IN THIS BLOCK\n" + "oldest ".repeat(900);
  const course = "COURSE-MATERIAL-" + "C".repeat(3000);
  const memory = "MEMORY-" + "M".repeat(2000);
  const built = buildGroqSystem("CORE-" + "R".repeat(30_000), [
    { kind: "lesson_state", text: lesson },
    { kind: "course_material", text: course },
    { kind: "memory", text: memory },
  ], "S".repeat(1200));
  assert(built.system.includes("Part 2 of 3"));
  assert(built.system.includes("carry mechanism") && built.system.includes("gear ratios"));
  assert(built.system.includes("COURSE-MATERIAL-"));
  assert(built.system.includes("MEMORY-"));
  assert(built.metrics.priorityChars <= 7_200);
  assert(built.metrics.suffixChars <= 800);
  assert(built.metrics.droppedChars > 0);
});

Deno.test("check prompt trims the oldest taught transcript and keeps its newest section", () => {
  const newest = "NEWEST TAUGHT CHECK MATERIAL";
  const checkPrompt = [
    "AI V2 CLIENT-DRIVEN LESSON FLOW — ask Logic Check 2 of 3.",
    "This check is assigned to this taught idea: gear ratios.",
    "Taught material from this block (authoritative scope):",
    "OLD MATERIAL ".repeat(500),
    newest,
  ].join("\n");
  const built = buildGroqSystem("core".repeat(3000), [
    { kind: "lesson_state", text: checkPrompt },
  ]);
  assert(built.system.includes("Logic Check 2 of 3"));
  assert(built.system.includes("gear ratios"));
  assert(built.system.includes(newest));
  assert(!built.system.includes("OLD MATERIAL ".repeat(300)));
});


Deno.test("Groq keeps the end of a 5,000-character current lesson card", () => {
  const card = "CARD-START-" + "x".repeat(4_970) + "CARD-END";
  const built = buildGroqSystem("CORE-RULES-" + "r".repeat(8_000), [
    { kind: "course_material", text: card },
  ]);
  assert(built.system.includes("CARD-START-"));
  assert(built.system.includes("CARD-END"));
  assertEquals(built.metrics.priorityChars, card.length);
  assert(built.system.length <= GROQ_SYSTEM_BUDGET_DEFAULT);
  assertEquals(GROQ_SYSTEM_BUDGET_DEFAULT, 12_000);
});


Deno.test("configured Groq budget stays bounded without trimming a fitting current card", () => {
  const card = "CURRENT-CARD-START-" + "c".repeat(5_000) + "CURRENT-CARD-END";
  const built = buildGroqSystem("CORE-" + "r".repeat(8_000), [
    { kind: "lesson_state", text: "LESSON-STATE-" + "s".repeat(3_500) },
    { kind: "course_material", text: card },
    { kind: "memory", text: "MEMORY-" + "m".repeat(600) },
  ], "SUFFIX-" + "x".repeat(800), 10_000);
  assert(built.system.length <= 10_000);
  assert(built.system.includes("CURRENT-CARD-START-"));
  assert(built.system.includes("CURRENT-CARD-END"));
  assertEquals(built.system.length <= 10_000, true);
});

Deno.test("Groq reports each HTTP continuation with the exact request and partial output", async () => {
  const calls: Array<{ outcome: string; output: string; contents: unknown; finishReason: string | null }> = [];
  let fetches = 0;
  await withMockedFetch(async () => {
    fetches++;
    return fetches === 1 ? streamResponse("partial", "length") : new Response("provider unavailable", { status: 503 });
  }, async () => {
    try {
      await streamGroq("test-key", "exact system", [{ role: "user", parts: [{ text: "exact question" }] }], () => {}, false, [], "", record => calls.push(record));
    } catch { /* expected */ }
  });
  assertEquals(calls.length, 2);
  assertEquals(calls[0].outcome, "truncated");
  assertEquals(calls[0].output, "partial");
  assertEquals(calls[1].outcome, "failed");
  assert(JSON.stringify(calls[1].contents).includes("Continue exactly where you stopped"));
});

Deno.test("Groq trims lower-priority blocks first and preserves student profile ahead of course material", () => {
  const built = buildGroqSystem("CORE-RULES", [
    { kind: "lesson_state", text: "STATE-START-" + "s".repeat(3_479) + "STATE-END" },
    { kind: "student_profile", text: "STUDENT-PROFILE-START-" + "p".repeat(559) + "STUDENT-PROFILE-END" },
    { kind: "course_material", text: "CURRENT-CARD-START-" + "c".repeat(5_960) + "CURRENT-CARD-END" },
    { kind: "memory", text: "EARLIER-MEMORY-START-" + "m".repeat(560) + "EARLIER-MEMORY-END" },
  ]);
  assert(built.system.includes("CURRENT-CARD-START-"));
  assert(!built.system.includes("CURRENT-CARD-END"));
  assert(built.system.includes("STATE-END"));
  assert(built.system.includes("STUDENT-PROFILE-END"));
  assert(!built.system.includes("EARLIER-MEMORY-END"));
  assert(built.system.length <= GROQ_SYSTEM_BUDGET_DEFAULT);
});

Deno.test("Groq caps the student profile memory block at 600 characters while preserving the current card", () => {
  const profile = "PROFILE-START-" + "p".repeat(700) + "PROFILE-END";
  const card = "CARD-START-" + "c".repeat(5_000) + "CARD-END";
  const built = buildGroqSystem("CORE", [
    { kind: "lesson_state", text: "CURRENT-STATE" },
    { kind: "student_profile", text: profile },
    { kind: "course_material", text: card },
  ]);
  assert(built.system.includes("PROFILE-START-"));
  assert(!built.system.includes("PROFILE-END"));
  assert(built.system.includes("CARD-END"));
});
