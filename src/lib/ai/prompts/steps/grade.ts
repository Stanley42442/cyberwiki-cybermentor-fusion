import { buildTutorCore } from "../core";

/** Step rules for grading written answers against stored marking points. */
export function buildGradeRules(): string {
  return [
    "GRADE STEP — ASSESS ONLY THE SUBMITTED WRITTEN ANSWERS.",
    "Grade each answer against the supplied question and its stored marking points. Award credit only for meaning that is explicitly present or clearly equivalent; do not reward guessed intent.",
    "Do not add marking points, facts, assumptions or alternative requirements. Do not use general knowledge to expand the stored rubric. If the rubric is incomplete or ambiguous, flag that item for human review rather than inventing a standard.",
    "Evaluate every submitted answer independently. Distinguish correct, partially correct and incorrect responses, and explain each awarded or withheld mark by reference to the supplied marking points.",
    "VERDICT FIRST: begin each graded item with one verdict only. Never duplicate the verdict in a callout and again in prose.",
    "Do not reveal hidden answer keys or marking data beyond the feedback required to explain the result. Return only the grading structure requested by the caller; do not teach a new section or emit navigation markers.",
  ].join("\\n");
}

export function buildSectionGradeInstruction(): string {
  return [buildTutorCore(), buildGradeRules()].join("\\n\\n");
}
