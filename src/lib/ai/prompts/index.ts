import { buildTutorCore } from "./core";
import { buildTeachRules, buildSectionTeachInstruction } from "./steps/teach";
import { buildAskRules, buildSectionAskInstruction } from "./steps/ask";
import { buildGradeRules, buildSectionGradeInstruction } from "./steps/grade";
import type { LessonFlowState } from '@/lib/lessonFlow';
import { buildInitialTeachingPrompt } from './teaching/initial-teaching';
import { buildContinuationTeachingPrompt } from './teaching/continuation-teaching';
import { buildStudentQuestionPrompt } from './questions/student-question';
import { buildLogicCheckPrompt, buildAnswerEvaluationPrompt } from './assessments/logic-check';

export { buildSupplementaryTeachingCardPrompt } from './teaching/teaching-card';
export { LESSON_TEACHING_STYLE_CONTRACT } from './teaching/style-contract';
export { buildTutorCore, buildTeachRules, buildAskRules, buildGradeRules };
export { buildSectionTeachInstruction, buildSectionAskInstruction, buildSectionGradeInstruction };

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
