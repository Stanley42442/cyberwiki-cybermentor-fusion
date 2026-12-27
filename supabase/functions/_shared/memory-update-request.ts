export const MEMORY_UPDATE_MODEL = "gemini-3.1-flash-lite";

export function buildGeminiMemoryUpdateRequest(
  apiKey: string,
  prompt: string,
): { url: string; init: RequestInit } {
  return {
    url:
      `https://generativelanguage.googleapis.com/v1beta/models/${MEMORY_UPDATE_MODEL}:generateContent`,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: 1024,
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
    },
  };
}
