import type { LessonFlowState } from '@/lib/lessonFlow';
import { buildInitialTeachingPrompt } from './teaching/initial-teaching';
import { buildContinuationTeachingPrompt } from './teaching/continuation-teaching';
import { buildStudentQuestionPrompt } from './questions/student-question';
import { buildLogicCheckPrompt, buildAnswerEvaluationPrompt } from './assessments/logic-check';

export { buildSupplementaryTeachingCardPrompt } from './teaching/teaching-card';
export { LESSON_TEACHING_STYLE_CONTRACT } from './teaching/style-contract';
export { buildTutorCore } from './core';
export { buildTeachRules, buildSectionTeachInstruction } from './steps/teach';
export { buildAskRules, buildSectionAskInstruction } from './steps/ask';
export { buildGradeRules, buildSectionGradeInstruction } from './steps/grade';

/** A message sent after the block is complete. The client, not the model, starts the next block. */
export function buildFinishedBlockInstruction(flow: LessonFlowState): string {
  return [
    'AI V2 CLIENT-DRIVEN LESSON FLOW — the block "' + flow.blockName + '" is finished.',
    'Answer only what concerns this block. Never teach another block and never ask a Logic Check.',
    'End with your answer. Do not mention any button, quiz, check or next step; the app shows its own buttons.',
    flow.nextBlockName
      ? 'Only if the student asks to move on, reply in one sentence telling them to press the "Ready for ' + flow.nextBlockName + '" button below.'
      : 'This is the last block of the topic.',
  ].join('\n\n');
}

/** Select a stage-specific prompt while keeping the public call site stable. */
export function buildLessonInstruction(
  flow: LessonFlowState,
  intent: 'teach' | 'question' | 'check' | 'evaluate',
  taughtMaterial = '',
): string {
  switch (intent) {
    case 'teach':
      return flow.part === 1
        ? buildInitialTeachingPrompt(flow)
        : buildContinuationTeachingPrompt(flow, taughtMaterial);
    case 'question':
      return buildStudentQuestionPrompt(flow);
    case 'check':
      return buildLogicCheckPrompt(flow, taughtMaterial);
    case 'evaluate':
      return buildAnswerEvaluationPrompt(flow, taughtMaterial);
  }
}

/**
 * Preserve the existing tutor prompt unless a card has approved sections.
 * Phase 4 supplies the sectioned prompt and approved section rows.
 */
export function selectLessonPrompt(
  legacyPrompt: string,
  sectionedPrompt: string | null,
  approvedSections: readonly unknown[] | null | undefined,
): string {
  return (approvedSections?.length ?? 0) > 0 && sectionedPrompt
    ? sectionedPrompt
    : legacyPrompt;
}


/** Rebuild an invalid check using the target flow's current check number and blocked terms. */
export function buildCheckRegenerationInstruction(
  flow: LessonFlowState,
  blockedTerms: string[],
  taughtMaterial: string,
): string {
  const rules = buildLessonInstruction(flow, "check", taughtMaterial);
  const avoid = blockedTerms.length
    ? "Do not use these untaught terms or close variants: " + blockedTerms.join(", ") + "."
    : "";
  return [
    rules,
    avoid,
    "Output only one replacement Logic Check question. Do not give a verdict, answer, feedback, or teaching.",
  ].filter(Boolean).join("\n\n");
}
