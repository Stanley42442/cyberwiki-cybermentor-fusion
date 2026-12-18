import { shouldTryGroqFallback, tutorProviderOrder } from "./provider-order.ts";

Deno.test("Gemini is the default tutor provider", () => {
  const order = tutorProviderOrder(undefined);
  if (order.join(",") !== "gemini,groq") {
    throw new Error(`Unexpected order: ${order}`);
  }
});

Deno.test("TUTOR_PRIMARY=groq explicitly reverses provider order", () => {
  const order = tutorProviderOrder("groq");
  if (order.join(",") !== "groq,gemini") {
    throw new Error(`Unexpected order: ${order}`);
  }
});

Deno.test("unknown provider values safely retain Gemini as primary", () => {
  const order = tutorProviderOrder("unknown");
  if (order.join(",") !== "gemini,groq") {
    throw new Error(`Unexpected order: ${order}`);
  }
});

Deno.test("Gemini failure before visible text permits Groq fallback", () => {
  if (!shouldTryGroqFallback("gemini", false)) {
    throw new Error("Expected Groq fallback before output");
  }
});

Deno.test("Gemini mid-stream failure never falls back to Groq", () => {
  if (shouldTryGroqFallback("gemini", true)) {
    throw new Error("Must not mix providers after visible output");
  }
});

Deno.test("Groq-primary mode does not re-enter Groq as a fallback", () => {
  if (shouldTryGroqFallback("groq", false)) {
    throw new Error("Unexpected Groq fallback in Groq-primary mode");
  }
});
