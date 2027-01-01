import { forModel, TUTOR_MODELS } from "./gemini-models.ts";

export type GeminiGradeResponse = { output: string; model: string };

export async function requestWrittenGrades(
  prompt: string,
  system: string,
  keys: string[],
  fetcher: typeof fetch = fetch,
): Promise<GeminiGradeResponse> {
  if (!keys.length) throw new Error("No Gemini grading keys are configured");
  const deadline = Date.now() + 44_000;
  let lastError: Error | null = null;
  for (const model of TUTOR_MODELS) {
    for (const key of keys) {
      const remaining = deadline - Date.now();
      if (remaining <= 250) break;
      try {
        const payload = forModel(model, {
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: 6000,
            temperature: 0.1,
            responseMimeType: "application/json",
            thinkingConfig: { thinkingBudget: 0 },
          },
        });
        const response = await fetcher(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(Math.min(11_000, remaining)),
          },
        );
        if (!response.ok) {
          const failure = new Error(`Gemini grading failed with HTTP ${response.status}`);
          if (response.status !== 429 && response.status < 500) throw failure;
          lastError = failure;
          continue;
        }
        const data = await response.json();
        const output = data.candidates?.[0]?.content?.parts?.map(
          (part: { text?: string }) => part.text ?? "",
        ).join("") ?? "";
        if (!output) throw new Error("Gemini returned an empty grading result");
        return { output, model };
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        const timedOut = failure.name === "TimeoutError" ||
          failure.name === "AbortError";
        if (!timedOut && !/Gemini grading failed with HTTP (429|5\d\d)/.test(failure.message)) {
          throw failure;
        }
        lastError = failure;
      }
    }
  }
  throw lastError ?? new Error("Gemini grading exceeded its 44-second retry window");
}
