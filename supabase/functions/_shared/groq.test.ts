import { groqMessages, streamGroq } from "./groq.ts";

function assert(value: unknown, message = "assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

function assertEquals<T>(actual: T, expected: T) {
  if (!Object.is(actual, expected)) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`);
}

Deno.test("trims a long prompt but keeps rules, preferences and the latest message", () => {
  const turn = (text: string) => ({ role: "user", parts: [{ text }] });
  const msgs = groqMessages("RULES" + "x".repeat(30_000) + "PREFS", [turn("old".repeat(2000)), turn("latest")]);
  assert(msgs[0].content.startsWith("RULES") && msgs[0].content.endsWith("PREFS"));
  assertEquals(msgs.at(-1)!.content, "latest");
  assert(msgs.reduce((n, m) => n + m.content.length, 0) < 13_100);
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
