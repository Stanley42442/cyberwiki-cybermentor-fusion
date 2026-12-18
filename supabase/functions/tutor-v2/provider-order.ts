// Shared provider policy for tutor-v2. Provider callbacks return "failed_before_text"
// only when they can safely yield to the next provider. A thrown error represents
// a failure after output has started and must never trigger a provider switch.
export type TutorProvider = "gemini" | "nim" | "groq";
export type ProviderOutcome = "done" | "failed_before_text";
export type ProviderAttempt = () => Promise<ProviderOutcome>;

export function tutorProviderOrder(
  configured?: string | null,
): TutorProvider[] {
  const defaults: TutorProvider[] = ["gemini", "nim", "groq"];
  const selected = configured?.trim().toLowerCase();
  if (selected !== "gemini" && selected !== "nim" && selected !== "groq") {
    return defaults;
  }
  return [selected, ...defaults.filter((provider) => provider !== selected)];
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

/** Run providers in configured order; only failed-before-text outcomes may continue. */
export async function serveTutorProviders(
  configured: string | null | undefined,
  handlers: Record<TutorProvider, ProviderAttempt>,
): Promise<"done" | "failed"> {
  for (const provider of tutorProviderOrder(configured)) {
    const outcome = await handlers[provider]();
    if (outcome === "done") return "done";
  }
  return "failed";
}

export function shouldTryNimFallback(
  primary: TutorProvider,
  anyTextEmitted: boolean,
): boolean {
  return primary !== "nim" && !anyTextEmitted;
}

export function shouldTryGroqFallback(
  primary: TutorProvider,
  anyTextEmitted: boolean,
): boolean {
  return primary !== "groq" && !anyTextEmitted;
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
