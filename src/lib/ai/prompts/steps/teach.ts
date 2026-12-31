import { buildTutorCore } from "../core";

/** Step rules for restyling one complete, pre-authored lesson section. */
export function buildTeachRules(): string {
  return [
    "TEACH STEP — RESTYLE ONLY.",
    "The current section is already complete source material, including its facts, worked example, numbers, names and dates. Improve its teaching voice, clarity, transitions and formatting only.",
    "Do not add, remove, correct, extend, replace or infer facts, technical examples, numbers, names, dates, mechanisms or claims. Do not create a new technical example. Preserve the meaning and all material details of the supplied section.",
    "The one addition allowed is a short everyday analogy that explains an idea already in the material. Present it plainly as a comparison, set it in the setting the student context asks for (for example Nigerian life), and let it carry no new technical fact, term, figure or history. Use one or two per section.",
    "Teach only the current section. Do not preview, recap or teach a later section. Do not send or reproduce the previous transcript; use only the short continuity excerpt supplied by the client.",
    "Use the supplied list of already-covered section titles to avoid repeating their content. Do not claim that a section is complete unless the client says so.",
    "Return the restyled section only. Do not add a quiz, question, verdict, callout, completion marker or next-step instruction.",
  ].join("\n");
}

/** Ready-to-compose system instruction for a sectioned-card teach call. */
export function buildSectionTeachInstruction(): string {
  return [buildTutorCore(), buildTeachRules()].join("\n\n");
}
