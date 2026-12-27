export interface StoredLessonOverview {
  key_points?: unknown;
  terms?: unknown;
  common_mistake?: unknown;
  simple_terms?: unknown;
  real_world?: unknown;
}
export interface SectionedReplyValidation {
  markerPresent: boolean;
  numbersAbsentFromSection: string[];
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && !!item.trim()) : [];
}
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
export function renderStoredOverview(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const overview = value as StoredLessonOverview;
  const parts = ["## Topic overview"];
  const keyPoints = strings(overview.key_points);
  if (keyPoints.length) parts.push("### Key points\n" + keyPoints.map(point => `- ${point}`).join("\n"));
  const terms = Array.isArray(overview.terms) ? overview.terms.filter((item): item is { term: string; definition: string } =>
    !!item && typeof item === "object" && typeof (item as { term?: unknown }).term === "string" &&
    typeof (item as { definition?: unknown }).definition === "string"
  ) : [];
  if (terms.length) parts.push("### Important terms\n" + terms.map(item => `- **${item.term}** — ${item.definition}`).join("\n"));
  const mistake = text(overview.common_mistake);
  if (mistake) parts.push("### Common mistake\n" + mistake);
  const simple = Array.isArray(overview.simple_terms) ? strings(overview.simple_terms).join("\n") : text(overview.simple_terms);
  if (simple) parts.push("### In simple terms\n" + simple);
  const realWorld = Array.isArray(overview.real_world) ? strings(overview.real_world).join("\n") : text(overview.real_world);
  if (realWorld) parts.push("### Real-world connection\n" + realWorld);
  return parts.length > 1 ? parts.join("\n\n") : "";
}
function numericTokens(value: string): string[] {
  const withoutListNumbers = value.split("\n").map(line => line.replace(/^\s*(?:[-*+]\s*)?\d+[.)]\s+/, "")).join("\n");
  return (withoutListNumbers.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? []).map(number => number.replace(/,/g, ""));
}
export function validateSectionedTeachingReply(reply: string, sectionText: string): SectionedReplyValidation {
  const sourceNumbers = new Set(numericTokens(sectionText));
  return {
    markerPresent: reply.includes("[RESPONSE_START]"),
    numbersAbsentFromSection: [...new Set(numericTokens(reply).filter(number => !sourceNumbers.has(number)))],
  };
}
