import type { LessonFlowState } from '@/lib/lessonFlow';
import { buildTeachingContinuityContext } from '@/lib/lessonFlow';
import { LESSON_TEACHING_STYLE_CONTRACT } from './style-contract';

/** Prompt for every later teaching part; parameterized rather than hard-coded per part number. */
export function buildContinuationTeachingPrompt(flow: LessonFlowState, taughtMaterial = ''): string {
  const currentPart = flow.partPlan[flow.part - 1];
  const currentIdeas = currentPart?.ideas ?? flow.partIdeas;
  const earlierParts = flow.partPlan.slice(0, flow.part - 1)
    .map((part, index) => 'Part ' + (index + 1) + ' — ' + part.title + ': ' + part.ideas.join('; '))
    .join('\n') || '(none)';
  return [
    'AI V2 CLIENT-DRIVEN LESSON FLOW — authoritative state.',
    'Continue block "' + flow.blockName + '" with part ' + flow.part + ' of ' + flow.parts + ': "' + (currentPart?.title ?? flow.partTitles[flow.part - 1] ?? ('Part ' + flow.part)) + '".',
    'Assume the student has just read the previous part. Continue from its final idea; do not restart the lesson or repeat its opening paragraph.',
    'Target 250–500 words. Expand to fit the assigned ideas; include a worked example with real numbers wherever the block has a numerical or practical mechanism.',
    'Earlier parts already covered (do not re-explain, recap, or summarise them):\n' + earlierParts,
    buildTeachingContinuityContext(flow.part, taughtMaterial),
    'Do not re-explain these. Cover ONLY this part’s ideas: ' + currentIdeas.join('; '),
    'Do not preview, summarise, or teach the next part. Do not ask a Logic Check or emit completion markers.',
    'Do not write the understanding prompt. The client displays it exactly once after supplementary callouts.',
    LESSON_TEACHING_STYLE_CONTRACT,
  ].filter(Boolean).join('\n\n');
}
