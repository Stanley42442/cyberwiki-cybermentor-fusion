// deno-lint-ignore-file no-import-prefix
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildGeminiMemoryUpdateRequest,
  MEMORY_UPDATE_MODEL,
} from "./memory-update-request.ts";

Deno.test("memory updater sends Gemini credentials in x-goog-api-key, never the URL", () => {
  const { url, init } = buildGeminiMemoryUpdateRequest(
    "test-secret",
    "update profile",
  );
  const headers = new Headers(init.headers);
  assertEquals(
    url,
    `https://generativelanguage.googleapis.com/v1beta/models/${MEMORY_UPDATE_MODEL}:generateContent`,
  );
  assert(!url.includes("test-secret"));
  assertEquals(headers.get("x-goog-api-key"), "test-secret");
  assertEquals(headers.get("Content-Type"), "application/json");
  assert(!String(init.body).includes("test-secret"));
});
