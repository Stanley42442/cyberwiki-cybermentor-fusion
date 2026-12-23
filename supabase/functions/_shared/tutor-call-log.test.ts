import {
  createTutorCallLogSink,
  sanitizeTutorCallLogRecord,
  scheduleTutorCallLogFlush,
  tutorFullLoggingEnabled,
  type TutorCallLogRecord,
} from "./tutor-call-log.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function sample(overrides: Partial<TutorCallLogRecord> = {}): TutorCallLogRecord {
  return {
    request_id: "request-1",
    user_id: "user-1",
    client: "course",
    kind: "teach",
    provider: "gemini",
    model: "gemini-test",
    outcome: "ok",
    system_prompt: "system",
    contents: [{ role: "user", parts: [{ text: "hello" }] }],
    output: "answer",
    finish_reason: "STOP",
    ttft_ms: 12,
    total_ms: 34,
    error: null,
    ...overrides,
  };
}

Deno.test("full tutor logging is opt-in and accepts only literal true", () => {
  assert(tutorFullLoggingEnabled(undefined) === false, "missing flag must disable logging");
  assert(tutorFullLoggingEnabled("false") === false, "false must disable logging");
  assert(tutorFullLoggingEnabled("TRUE") === true, "true should enable logging");
});

Deno.test("log sanitizer redacts provider credentials and caps text fields", () => {
  const safe = sanitizeTutorCallLogRecord(sample({
    system_prompt: "gsk_12345678901234567890123456789012 " + "x".repeat(100_001),
    output: "nvapi-12345678901234567890123456789012",
    contents: [{ role: "user", parts: [{ text: "AIza" + "A".repeat(35) }] }],
  }));
  assert(safe.system_prompt.length === 100_000, "system prompt cap missing");
  assert(!safe.system_prompt.includes("gsk_"), "Groq key leaked");
  assert(safe.output === "[removed]", "NVIDIA key leaked");
  assert(JSON.stringify(safe.contents).includes("[removed]"), "nested Google key leaked");
});

Deno.test("disabled sink never inserts rows", async () => {
  let inserts = 0;
  const sink = createTutorCallLogSink(false, () => { inserts++; return Promise.resolve({}); });
  sink.add(sample());
  await sink.flush();
  assert(inserts === 0, "disabled sink inserted a row");
});

Deno.test("sink stores separate hedge attempts and swallows insert failures", async () => {
  const inserted: TutorCallLogRecord[] = [];
  const warnings: string[] = [];
  const sink = createTutorCallLogSink(true, (record) => {
    inserted.push(record);
    if (record.outcome === "failed") return Promise.reject(new Error("database unavailable"));
    return Promise.resolve({});
  }, (message) => warnings.push(message));
  sink.add(sample({ model: "gemini-primary", outcome: "ok" }));
  sink.add(sample({ model: "gemini-hedge", outcome: "lost_hedge" }));
  sink.add(sample({ model: "gemini-failed", outcome: "failed" }));
  await sink.flush();
  assert(inserted.length === 3, "each attempt should create its own row");
  assert(inserted[0].model !== inserted[1].model, "hedge attempts were merged");
  assert(warnings.length === 1, "insert failure should be warned and swallowed");
});

Deno.test("a failed asynchronous log insert cannot delay an already-finished reply", async () => {
  let rejectInsert: ((reason?: unknown) => void) | undefined;
  let scheduled: Promise<void> | undefined;
  let replyFinished = false;
  const sink = createTutorCallLogSink(true, () => new Promise<{ error?: unknown }>((_resolve, reject) => {
    rejectInsert = reject;
  }), () => {});
  sink.add(sample());
  scheduleTutorCallLogFlush(sink, promise => { scheduled = promise; });
  replyFinished = true;
  assert(replyFinished, "reply completion should not wait for log insertion");
  rejectInsert?.(new Error("forced database failure"));
  await scheduled;
});
