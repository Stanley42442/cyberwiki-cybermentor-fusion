// deno-lint-ignore-file no-import-prefix
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { requestWrittenGrades } from "./quiz-gemini.ts";

Deno.test("written grading rotates keys before falling back to the next Gemini model", async () => {
    await Promise.resolve();
  const calls: string[] = [];
  const result = await requestWrittenGrades("prompt", "system", ["key-a", "key-b"], async (url, init) => {
    await Promise.resolve();
    calls.push(`${new URL(String(url)).pathname}:${new Headers(init?.headers).get("x-goog-api-key")}`);
    if (calls.length === 1) return new Response("busy", { status: 429 });
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"results":[]}' }] } }] });
  });
  assertEquals(calls.length, 2);
  assertEquals(calls[0].endsWith(":key-a"), true);
  assertEquals(calls[1].endsWith(":key-b"), true);
  assertEquals(result.model, "gemini-3.1-flash-lite");
  assertEquals(result.output, '{"results":[]}');
});

Deno.test("written grading tries the fallback model after all keys fail on the first model", async () => {
  const models: string[] = [];
  const result = await requestWrittenGrades("prompt", "system", ["key-a"], async (url) => {
    await Promise.resolve();
    const model = String(url).match(/models\/([^:]+)/)?.[1] ?? "";
    models.push(model);
    if (models.length === 1) return new Response("unavailable", { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
  });
  assertEquals(models, ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"]);
  assertEquals(result.model, "gemini-3.5-flash-lite");
});

Deno.test("written grading stops on non-retryable client errors", async () => {
  let calls = 0;
  await assertRejects(() => requestWrittenGrades("p", "s", ["key"], async () => {
    await Promise.resolve();
    calls++;
    return new Response("bad request", { status: 400 });
  }));
  assertEquals(calls, 1);
});
