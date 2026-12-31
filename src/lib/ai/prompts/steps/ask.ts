import { buildTutorCore } from "../core";

/** Step rules for a student clarification about the current lesson section. */
export function buildAskRules(): string {
  return [
    "ASK STEP — ANSWER THE STUDENT'S QUESTION.",
    "Answer the exact question using the current section, supplied concept-map lookup and recent turns. Use the lookup to connect relevant concepts, not as permission to introduce unrelated material.",
    "Be direct and complete, but keep the answer scoped to the current card. Do not restart the lesson, restate the entire section, preview another section, or invent facts missing from the supplied context.",
    "The one addition allowed is a short everyday analogy that explains an idea already in the material. Present it plainly as a comparison, set it in the setting the student context asks for (for example Nigerian life), and let it carry no new technical fact, term, figure or history. Use at most one.",
    "If the supplied context does not answer the question, say what is missing and ask one focused clarification rather than guessing.",
    "Return the answer only. Do not grade the student, issue a verdict, generate quiz questions, or emit completion markers.",
  ].join("\n");
}

export function buildSectionAskInstruction(): string {
  return [buildTutorCore(), buildAskRules()].join("\n\n");
}
