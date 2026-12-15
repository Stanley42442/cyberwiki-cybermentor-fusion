import type { LessonFlowState } from '@/lib/lessonFlow';
import { LESSON_TEACHING_STYLE_CONTRACT } from './style-contract';

/** Prompt for the first teaching part: establishes context, voice, and lesson depth. */
export function buildInitialTeachingPrompt(flow: LessonFlowState): string {
  const currentPart = flow.partPlan[flow.part - 1];
  const ideas = currentPart?.ideas ?? flow.partIdeas;
  return [
    'AI V2 CLIENT-DRIVEN LESSON FLOW — authoritative state.',
    'Block: "' + flow.blockName + '". Teach part 1 of ' + flow.parts + ': "' + (currentPart?.title ?? flow.partTitles[0] ?? 'Part 1') + '".',
    'Begin with a concise orientation: explain what this subtopic covers and how it fits into the parent topic. Then teach the assigned ideas in a coherent sequence.',
    'Target 250–500 words. Expand to fit the assigned ideas; do not stop at a short paragraph. Include a worked example with real numbers wherever the block has a numerical or practical mechanism.',
    'Cover ONLY this part’s ideas: ' + ideas.join('; '),
    'Do not preview, summarise, or teach a later part. Do not ask a Logic Check or emit completion markers.',
    'Do not write the understanding prompt. The client displays it exactly once after supplementary callouts.',
    LESSON_TEACHING_STYLE_CONTRACT,
  ].join('\n\n');
}
