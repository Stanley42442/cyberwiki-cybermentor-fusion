import {
  buildNimSystem,
  nimCooldownActive,
  resetNimCooldownForTest,
  streamNim,
  tripNimCooldown,
} from "./nim.ts";

function sse(events: unknown[]): Response {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(body + "data: [DONE]\n\n", {
    headers: { "Content-Type": "text/event-stream" },
  });
}

Deno.test("NIM system budget trims only the middle of core and preserves priority blocks", () => {
  const core = "A".repeat(20_000) + "CORE-END";
  const result = buildNimSystem(core, [{ kind: "lesson_state", text: "LESSON-STATE" }], "SUFFIX", 1_000);
  if (
    result.length > 1_000 || !result.includes("LESSON-STATE") ||
    !result.includes("SUFFIX") || !result.includes("CORE-END") ||
    !result.endsWith("SUFFIX")
  ) {
    throw new Error("NIM prompt budget dropped protected context or exceeded its cap");
  }
});

Deno.test("NIM budget fails closed rather than dropping priority blocks", () => {
  let rejected = false;
  try {
    buildNimSystem("core", [{ kind: "lesson_state", text: "P".repeat(1_100) }], "", 1_000);
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Oversized priority block must not be silently truncated");
});

Deno.test("NIM HTTP 429 activates a two-minute cooldown", () => {
  resetNimCooldownForTest();
  tripNimCooldown(1_000);
  if (!nimCooldownActive(120_999) || nimCooldownActive(121_000)) {
    throw new Error("NIM cooldown duration is not two minutes");
  }
  resetNimCooldownForTest();
});

Deno.test("NIM retries length-limited output and excludes reasoning fields", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  const calls: string[] = [];
  const output: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    await Promise.resolve();
    const body = JSON.parse(String(init?.body));
    calls.push(body.model);
    if (calls.length === 1) {
      return sse([
        { choices: [{ delta: { reasoning: "hidden chain", content: "Part one " }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "length" }] },
      ]);
    }
    return sse([
      { choices: [{ delta: { reasoning: "still hidden", content: "part two" }, finish_reason: "stop" }] },
    ]);
  }) as typeof fetch;
  try {
    const result = await streamNim(["test-key"], "core", [{ role: "user", parts: [{ text: "question" }] }], (text) => output.push(text));
    if (result.finishReason !== "stop" || calls.length !== 2 || output.join("") !== "Part one part two") {
      throw new Error("NIM continuation or reasoning filtering failed");
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

Deno.test("NIM JSON mode continues truncated JSON and validates before emitting", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  const output: string[] = [];
  let calls = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    await Promise.resolve();
    const body = JSON.parse(String(init?.body));
    calls++;
    if (body.reasoning_effort !== "low" || body.max_tokens !== 4096) {
      throw new Error("NIM request did not use documented reasoning and token settings");
    }
    if (!body.messages[0].content.includes("Return only valid JSON")) {
      throw new Error("NIM JSON mode did not add its JSON-only instruction");
    }
    if (calls === 1) {
      return sse([
        { choices: [{ delta: { content: '{"ok":' }, finish_reason: null }] },
        { choices: [{ delta: {}, finish_reason: "length" }] },
      ]);
    }
    return sse([
      { choices: [{ delta: { content: "true}" }, finish_reason: "stop" }] },
    ]);
  }) as typeof fetch;
  try {
    const result = await streamNim(
      ["test-key"],
      "Return JSON",
      [{ role: "user", parts: [{ text: "json" }] }],
      (text) => output.push(text),
      true,
    );
    if (result.finishReason !== "stop" || calls !== 2 || output.join("") !== '{"ok":true}') {
      throw new Error("NIM JSON continuation or validation failed");
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

Deno.test("NIM tries the 20B model after a pre-output 120B failure", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  const models: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    await Promise.resolve();
    const body = JSON.parse(String(init?.body));
    models.push(body.model);
    if (models.length === 1) return new Response("unavailable", { status: 503 });
    return sse([{ choices: [{ delta: { content: "ready" }, finish_reason: "stop" }] }]);
  }) as typeof fetch;
  try {
    const result = await streamNim(["test-key"], "core", [{ role: "user", parts: [{ text: "question" }] }], () => {});
    if (result.model !== "openai/gpt-oss-20b" || models.join(",") !== "openai/gpt-oss-120b,openai/gpt-oss-20b") {
      throw new Error("NIM model fallback order is incorrect");
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

Deno.test("NIM HTTP 429 trips cooldown and the next request is skipped", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  let calls = 0;
  globalThis.fetch = (async () => {
    await Promise.resolve();
    calls++;
    return new Response("rate limited", { status: 429 });
  }) as typeof fetch;
  try {
    let rejected = false;
    try {
      await streamNim(["test-key"], "core", [{ role: "user", parts: [{ text: "question" }] }], () => {});
    } catch (error) {
      rejected = String(error).includes("HTTP 429");
    }
    if (!rejected || !nimCooldownActive()) throw new Error("NIM 429 did not trip cooldown");
    try {
      await streamNim(["test-key"], "core", [{ role: "user", parts: [{ text: "question" }] }], () => {});
    } catch {
      // Expected: cooldown prevents another request.
    }
    if (calls !== 1) throw new Error("NIM request was not skipped during cooldown");
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});
