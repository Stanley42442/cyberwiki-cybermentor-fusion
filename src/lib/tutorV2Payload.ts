export type TutorV2PriorityKind = "lesson_state" | "student_profile" | "course_material" | "memory";
export type TutorV2RequestKind = "teach" | "callouts" | "check" | "evaluate" | "ask" | "json";

export interface TutorV2PriorityBlock {
  kind: TutorV2PriorityKind;
  text: string;
}

export function buildCourseTutorPriority(
  lessonState: string,
  studentProfile: string,
  courseMaterial: string,
  earlierMemory: string,
): TutorV2PriorityBlock[] {
  return [
    ...(lessonState.trim() ? [{ kind: "lesson_state" as const, text: lessonState }] : []),
    ...(studentProfile.trim() ? [{ kind: "student_profile" as const, text: studentProfile }] : []),
    ...(courseMaterial.trim() ? [{ kind: "course_material" as const, text: courseMaterial }] : []),
    ...(earlierMemory.trim() ? [{ kind: "memory" as const, text: earlierMemory }] : []),
  ];
}

export interface TutorV2RequestMeta {
  courseId: string;
  mode: "teach" | "ask";
  kind: TutorV2RequestKind;
  client?: "course" | "career";
  priority?: TutorV2PriorityBlock[];
  resume?: { actionId: string };
}

export interface TutorV2HistoryMessage {
  role: string;
  content: string;
}

/** Builds the actual Edge Function request shape, keeping priority context out of system_instruction. */
export function buildTutorV2RequestPayload(
  systemInstruction: string,
  history: TutorV2HistoryMessage[],
  v2?: TutorV2RequestMeta,
  followup?: string,
  startTier = 1,
) {
  return {
    ...(v2 ? { v2 } : {}),
    ...(followup ? { followup: { system: followup } } : {}),
    stream: true,
    startTier,
    model: "gemma-4-31b-it",
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: history.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    })),
    generationConfig: { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
  };
}
