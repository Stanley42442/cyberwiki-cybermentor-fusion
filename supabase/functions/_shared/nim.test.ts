import {
  buildNimSystem,
  nimCooldownActive,
  resetNimCooldownForTest,
  streamNim,
  tripNimCooldown,
} from "./nim.ts";
import { serveTutorProviders } from "../tutor-v2/provider-order.ts";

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
    if (body.chat_template_kwargs?.enable_thinking !== false || body.max_tokens !== 4096) {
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

Deno.test("NIM tries the second model after a pre-output failure of the first", async () => {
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
    if (result.model !== "nvidia/nemotron-3.5-super-vl-120b-a12b" || models.join(",") !== "nvidia/nemotron-3.5-lightning-30b-a3b,nvidia/nemotron-3.5-super-vl-120b-a12b") {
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


Deno.test("NIM first-token budget exhaustion yields to Groq", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  let groqCalled = false;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) reject(signal.reason);
      else signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    })) as typeof fetch;
  try {
    const result = await serveTutorProviders("gemini", {
      gemini: () => Promise.resolve("failed_before_text" as const),
      nim: async () => {
        try {
          await streamNim(
            ["test-key"],
            "core",
            [{ role: "user", parts: [{ text: "question" }] }],
            () => {},
            false,
            [],
            "",
            "teach",
            { firstTokenMs: 15, firstTokenBudgetMs: 35 },
          );
          return "done";
        } catch {
          return "failed_before_text";
        }
      },
      groq: () => {
        groqCalled = true;
        return Promise.resolve("done" as const);
      },
    });
    if (result !== "done" || !groqCalled) {
      throw new Error("NIM budget exhaustion did not yield to Groq");
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

Deno.test("NIM HTTP 400 skips to the next model without trying another key", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    return Promise.resolve(new Response(JSON.stringify({ error: { message: "invalid request" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    }));
  }) as typeof fetch;
  try {
    let rejected = false;
    try {
      await streamNim(
        ["first-key", "second-key"],
        "core",
        [{ role: "user", parts: [{ text: "question" }] }],
        () => {},
      );
    } catch (error) {
      rejected = String(error).includes("HTTP 400");
    }
    if (!rejected || calls !== 2) {
      throw new Error(`NIM HTTP 400 should try each model once; calls=${calls}`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

Deno.test("NIM reasoning-only events re-arm liveness and are never forwarded", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  const output: string[] = [];
  const encoder = new TextEncoder();
  globalThis.fetch = (() => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "private reasoning" }, finish_reason: null }] })}\n\n`));
        setTimeout(() => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: "more private reasoning" }, finish_reason: null }] })}\n\n`));
          setTimeout(() => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "student answer" }, finish_reason: "stop" }] })}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          }, 15);
        }, 15);
      },
    });
    return Promise.resolve(new Response(stream, { headers: { "Content-Type": "text/event-stream" } }));
  }) as typeof fetch;
  try {
    await streamNim(
      ["test-key"],
      "core",
      [{ role: "user", parts: [{ text: "question" }] }],
      (text) => output.push(text),
      false,
      [],
      "",
      "teach",
      { firstTokenMs: 20, firstTokenBudgetMs: 100 },
    );
    if (output.join("") !== "student answer") {
      throw new Error("NIM reasoning content leaked or the final answer was lost");
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

Deno.test("NIM reports each continuation and preserves failed partial output", async () => {
  const originalFetch = globalThis.fetch;
  resetNimCooldownForTest();
  const calls: Array<{ outcome: string; output: string; contents: unknown }> = [];
  let fetches = 0;
  globalThis.fetch = (() => {
    fetches++;
    return Promise.resolve(fetches === 1 ? sse([
      { choices: [{ delta: { content: "partial NIM" }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: "length" }] },
    ]) : new Response("unavailable", { status: 503 }));
  }) as typeof fetch;
  try {
    let failed = false;
    try {
      await streamNim(["test-key"], "exact system", [{ role: "user", parts: [{ text: "exact question" }] }], () => {}, false, [], "", "teach", { onCall: record => calls.push(record) });
    } catch { failed = true; }
    if (!failed || calls.length !== 2 || calls[0].outcome !== "truncated" || calls[0].output !== "partial NIM" || calls[1].outcome !== "failed") {
      throw new Error("NIM per-call telemetry missed a continuation or failure");
    }
  } finally {
    globalThis.fetch = originalFetch;
    resetNimCooldownForTest();
  }
});

for (const status of [404, 410]) {
  Deno.test(`NIM HTTP ${status} moves to the next model`, async () => {
    const originalFetch = globalThis.fetch;
    resetNimCooldownForTest();
    const bodies: Record<string, unknown>[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      await Promise.resolve();
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) return new Response("gone", { status });
      return sse([{ choices: [{ delta: { content: "ready" }, finish_reason: "stop" }] }]);
    }) as typeof fetch;
    try {
      await streamNim(["first-key", "second-key"], "core", [{ role: "user", parts: [{ text: "question" }] }], () => {});
      if (bodies.length !== 2 || bodies[0].model === bodies[1].model) {
        throw new Error("retired model was not skipped");
      }
      if ("reasoning_effort" in bodies[0]) throw new Error("Lightning got an unsupported field");
    } finally {
      globalThis.fetch = originalFetch;
      resetNimCooldownForTest();
    }
  });
}
