import type { LessonFlowState } from '@/lib/lessonFlow';
import { LESSON_TEACHING_STYLE_CONTRACT } from '../teaching/style-contract';

/** Prompt for clarifications: answer the student's question without restarting the lesson. */
export function buildStudentQuestionPrompt(flow: LessonFlowState): string {
  return [
    'AI V2 CLIENT-DRIVEN LESSON FLOW — the student asked a question about part ' + flow.part + ' of ' + flow.parts + ' of "' + flow.blockName + '".',
    'Answer that exact question directly and completely. Preserve the terminology, academic level, and teaching voice already established in this block.',
    'Do not restart the lesson, repeat earlier-part ideas, introduce the next part, ask a Logic Check, or emit completion markers.',
    'Do not write the understanding prompt. The client displays it exactly once after supplementary callouts.',
    LESSON_TEACHING_STYLE_CONTRACT,
  ].join('\n\n');
}
