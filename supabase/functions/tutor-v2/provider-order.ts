// Provider order is shared by streaming and JSON requests.
export type TutorProvider = "gemini" | "groq";

export function tutorProviderOrder(
  configured?: string | null,
): TutorProvider[] {
  return configured?.trim().toLowerCase() === "groq"
    ? ["groq", "gemini"]
    : ["gemini", "groq"];
}

/** Only the default Gemini-first order may fall back to Groq, and only before text is emitted. */
export function shouldTryGroqFallback(
  primary: TutorProvider,
  anyTextEmitted: boolean,
): boolean {
  return primary === "gemini" && !anyTextEmitted;
}
