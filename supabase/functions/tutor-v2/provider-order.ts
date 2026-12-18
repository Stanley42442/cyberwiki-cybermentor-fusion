// Shared provider policy for tutor-v2. Provider callbacks return "failed_before_text"
// only when they can safely yield to the next provider. A thrown error represents
// a failure after output has started and must never trigger a provider switch.
export type TutorProvider = "gemini" | "groq";
export type ProviderOutcome = "done" | "failed_before_text";
export type ProviderAttempt = () => Promise<ProviderOutcome>;

export function tutorProviderOrder(
  configured?: string | null,
): TutorProvider[] {
  return configured?.trim().toLowerCase() === "groq"
    ? ["groq", "gemini"]
    : ["gemini", "groq"];
}

export async function serveWithGemini(
  attempt: ProviderAttempt,
): Promise<ProviderOutcome> {
  return await attempt();
}

export async function serveWithGroq<T>(
  attempt: () => Promise<T>,
  hasVisibleText: () => boolean,
  onSuccess: (result: T) => void,
  onFailure: (error: Error) => void,
): Promise<ProviderOutcome> {
  try {
    onSuccess(await attempt());
    return "done";
  } catch (value) {
    const error = value instanceof Error ? value : new Error(String(value));
    onFailure(error);
    if (hasVisibleText()) throw error;
    return "failed_before_text";
  }
}

/** Run the configured primary, then its fallback only after a pre-output failure. */
export async function serveTutorProviders(
  primary: TutorProvider,
  handlers: Record<TutorProvider, ProviderAttempt>,
): Promise<"done" | "failed"> {
  const first = primary === "gemini"
    ? await serveWithGemini(handlers.gemini)
    : await serveWithGroq(handlers.groq);
  if (first === "done") return "done";
  const second = primary === "gemini"
    ? await serveWithGroq(handlers.groq)
    : await serveWithGemini(handlers.gemini);
  return second === "done" ? "done" : "failed";
}

export function shouldTryGroqFallback(
  primary: TutorProvider,
  anyTextEmitted: boolean,
): boolean {
  return primary === "gemini" && !anyTextEmitted;
}

export function sanitizeGeminiErrorText(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

export function composeGeminiSystem(
  core: string,
  priority: { text: string }[] = [],
  suffix = "",
): string {
  return [core, ...priority.map((block) => block.text), suffix]
    .filter(Boolean)
    .join("\n\n");
}
