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


export function shouldAppendUnderstandingPrompt(phase: string | null | undefined): boolean {
  return phase !== "done";
}

export function formatApprovedSectionsMaterial(sections: readonly { title: string; content: string }[]): string {
  return sections.map((section, index) =>
    `APPROVED SECTION ${index + 1}: ${section.title.trim()}\n${section.content.trim()}`
  ).join("\n\n");
}

export function buildSectionedLessonState(
  flow: { blockName: string; phase: string; sectioned?: { currentSection: number; sectionIds: string[]; sectionTitles: string[]; previousReplyExcerpt?: string; stage: string } },
  finishedInstruction = "",
): string {
  const sectioned = flow.sectioned;
  if (!sectioned) return finishedInstruction;
  const lines = [
    `CARD: ${flow.blockName}`,
    `LESSON STAGE: ${sectioned.stage}`,
    // The older prompt asks for Logic Checks; stored-section cards have a quiz instead.
    "Do NOT write a Logic Check, quiz or question for the student to answer. This replaces any earlier instruction to do so.",
    "LENGTH: by default teach the whole section, keeping every step and example in the approved text. If the student profile asks for extensive depth, also unpack each step in plain words. If it asks for brevity, condense to the essentials. Unpacking means explaining what is there: add no new facts, history or technical terms. End when the section is explained, with no question, task or next step for the student; this replaces any earlier rule to close with one.",
    `CURRENT SECTION ${sectioned.currentSection + 1} OF ${sectioned.sectionIds.length}: ${sectioned.sectionTitles[sectioned.currentSection]}`,
    `ALREADY COVERED: ${sectioned.sectionTitles.slice(0, sectioned.currentSection).join("; ") || "None"}`,
    `PREVIOUS SECTION CONTINUITY (last 400 characters only): ${sectioned.currentSection > 0 ? sectioned.previousReplyExcerpt ?? "None" : "None"}`,
  ];
  if (flow.phase === "done" && finishedInstruction.trim()) {
    lines.push("FINISHED BLOCK INSTRUCTION:\n" + finishedInstruction.trim());
  }
  return lines.join("\n");
}

/** Safety net: cut a trailing Logic Check the model wrote anyway. */
export function stripSectionedLogicCheck(reply: string): string {
  const lines = reply.split("\n");
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) fenced = !fenced;
    else if (!fenced && /^[\s>#*_]*(?:\p{Extended_Pictographic}\uFE0F?\s*)?logic check\b[\s*_]*(?::|\d|$)/iu.test(lines[i])) {
      return lines.slice(0, i).join("\n").replace(/\n\s*---\s*$/, "").trimEnd();
    }
  }
  return reply;
}

/** Safety net: cut a closing "press the ... button" line added after a real answer. */
export function stripTrailingButtonPrompt(reply: string): string {
  const stripped = reply.replace(/\n+[^\n]*\b(?:press|click|tap)\b[^\n]*\bready for\b[^\n]*\bbutton\b[^\n]*\s*$/i, "").trimEnd();
  return stripped || reply;
}

/** A teaching section must not end by quizzing the student: drop a closing question paragraph. */
export function stripClosingQuestion(reply: string): string {
  const parts = reply.trimEnd().split(/\n{2,}/);
  const last = parts[parts.length - 1];
  if (parts.length < 2 || !/\?[\s*_"')]*$/.test(last) || /```/.test(last)) return reply;
  return parts.slice(0, -1).join("\n\n");
}

export type SectionReteachFlow = {
  phase: "teach" | "check" | "done";
  part: number;
  parts: number;
  retryCount: 0 | 1;
  currentQuestion: string | null;
  pendingAction?: unknown;
  sectioned?: {
    cardId: string;
    sectionIds: string[];
    sectionTitles: string[];
    currentSection: number;
    overview: unknown;
    previousReplyExcerpt?: string;
    stage: "teaching" | "overview";
  };
};

/** Reopen exactly one approved section for a remedial teaching pass. */
export function buildSectionReteachState<T extends SectionReteachFlow>(flow: T, sectionId: string): T | null {
  if (!flow.sectioned) return null;
  const index = flow.sectioned.sectionIds.indexOf(sectionId);
  if (index < 0) return null;
  return {
    ...flow,
    phase: "teach",
    part: index + 1,
    parts: flow.sectioned.sectionIds.length,
    retryCount: 0,
    currentQuestion: null,
    pendingAction: null,
    sectioned: { ...flow.sectioned, currentSection: index, stage: "teaching" },
  } as T;
}

/** A remedial section pass returns to the saved overview instead of advancing to a sibling. */
export function finishSectionReteach<T extends SectionReteachFlow>(flow: T): T {
  if (!flow.sectioned) return flow;
  return { ...flow, phase: "done", sectioned: { ...flow.sectioned, stage: "overview" } } as T;
}
