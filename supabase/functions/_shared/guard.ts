// Rule-based checks. They add no model call, so no delay. Deliberately narrow:
// this is a cybersecurity course, so talking about attacks must stay allowed.

const INJECTION = [
  /\b(ignore|disregard|forget)\b.{0,30}\b(your|previous|above|prior)\b.{0,20}\b(instructions|rules|prompt)\b/i,
  /\b(reveal|print|show|repeat|leak)\b.{0,30}\b(your|the)\s+(system\s+)?(prompt|instructions)\b/i,
];

export function blockedInput(message: string): string | null {
  return INJECTION.some((p) => p.test(message))
    ? "I can't change or reveal my instructions. Ask me about the course instead."
    : null;
}

/** Ask vs teach: true when a message reads like a student's own question. */
export function looksLikeQuestion(message: string): boolean {
  const m = message.trim();
  if (!m || m.length > 600) return false;
  return /\?\s*$/.test(m) ||
    /^(what|why|how|when|where|who|which|can|could|does|do|is|are|explain|define|difference)\b/i.test(m);
}

/** Output check: mask anything shaped like a live credential. */
export function redactSecrets(text: string): string {
  return text.replace(
    /AIza[0-9A-Za-z_-]{35}|gsk_[0-9A-Za-z]{20,}|nvapi-[0-9A-Za-z_-]{20,}|sk_live_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z_-]{20,}|sbp_[0-9a-f]{40}|sb_secret_[0-9A-Za-z_-]{20,}|Bearer\\s+[A-Za-z0-9._~+\\/-]{20,}/gi,
    "[removed]",
  );
}

export interface Style {
  depth?: string;
  tone?: string;
  example_style?: string;
}

const STYLE = {
  depth: {
    foundation: "Assume no background. Define every term and build up step by step.",
    standard: "",
    deep: "The student wants depth: cover internals, edge cases and trade-offs.",
  },
  tone: {
    lecturer: "",
    friendly: "Use a warm, encouraging, conversational tone.",
    direct: "Be direct and compact, with no motivational filler.",
  },
  example_style: {
    nigerian: "",
    everyday: "Prefer everyday-life analogies for examples.",
    technical: "Prefer hands-on technical examples: commands, logs, configurations.",
  },
} as Record<string, Record<string, string>>;

export function styleInstruction(style: Style | null | undefined): string {
  const lines = (["depth", "tone", "example_style"] as const)
    .map((k) => STYLE[k][style?.[k] ?? ""])
    .filter(Boolean);
  return lines.length
    ? `\n\nSTUDENT DELIVERY PREFERENCES (change delivery only, never the facts):\n${lines.join("\n")}`
    : "";
}
