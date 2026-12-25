import type { LessonFlowState } from '@/lib/lessonFlow';

/** Prompt for a new check, restricted to the material actually taught. */
export function buildLogicCheckPrompt(flow: LessonFlowState, taughtMaterial = ''): string {
  const previous = flow.previousQuestions.length
    ? flow.previousQuestions.map((question, index) => (index + 1) + '. ' + question).join('\n')
    : '(none yet)';
  const assignedIdea = flow.partPlan.flatMap(part => part.ideas).length
    ? flow.partPlan.flatMap(part => part.ideas)[Math.max(0, flow.check - 1) % flow.partPlan.flatMap(part => part.ideas).length]
    : '(use only a clearly named idea in the taught material)';
  const taughtSection = taughtMaterial.trim()
    ? 'Taught material from this block (authoritative scope):\n' + taughtMaterial.slice(-2500)
    : 'Taught material: no teaching transcript was available; use only the listed part-plan ideas.';
  return [
    'AI V2 CLIENT-DRIVEN LESSON FLOW — ask Logic Check ' + flow.check + ' of ' + flow.checks + ' for "' + flow.blockName + '".',
    'The student has not answered anything yet. Do not give a verdict, praise, confirmation, or feedback. Output ONLY the question.',
    'This check is assigned to this taught idea: ' + assignedIdea,
    taughtSection,
    'Test ONLY ideas and terms that appear in this taught material. Do not introduce new people, devices, terms, or facts.',
    'Never repeat or paraphrase these earlier questions:',
    previous,
    'Do not teach new material. Start with "Logic Check:" and stop after the question. Do not mention the next block, emit completion markers, or write the understanding prompt.',
  ].join('\n\n');
}

/** Prompt for grading the current check and, when appropriate, producing the next check. */
export function buildAnswerEvaluationPrompt(flow: LessonFlowState, taughtMaterial = ''): string {
  const ideas = flow.partPlan.flatMap(part => part.ideas);
  const targetCheck = Math.min(flow.check + 1, flow.checks);
  const assignedIdea = ideas.length ? ideas[Math.max(0, targetCheck - 1) % ideas.length] : '(use only a clearly named idea in the taught material)';
  const taughtSection = taughtMaterial.trim()
    ? 'Taught material from this block (authoritative scope):\n' + taughtMaterial.slice(-2500)
    : 'Taught material: no teaching transcript was available; use only the listed part-plan ideas.';
  return [
    'AI V2 CLIENT-DRIVEN LESSON FLOW — evaluate the student answer to Logic Check ' + flow.check + ' of ' + flow.checks + ' for "' + flow.blockName + '".',
    'Evaluate this exact check question: ' + (flow.currentQuestion ?? '(use the latest check question in the conversation)'),
    taughtSection,
    'If advancing to another check, it is assigned to this taught idea: ' + assignedIdea + '. Test ONLY ideas and terms in the taught material. Do not introduce new people, devices, terms, or facts.',
    'First line must be the verdict, then concise, specific feedback. Include exactly one hidden marker: <!--VERDICT:correct-->, <!--VERDICT:partial-->, or <!--VERDICT:incorrect--> according to the verdict.',
    flow.retryCount === 0
      ? 'This is the FIRST attempt. If incorrect or partial, give brief feedback and one targeted hint, then repeat the EXACT SAME Logic Check under a new "Logic Check:" line. Do not show the model answer and do not ask a new check.'
      : 'This is the SECOND attempt. If incorrect or partial, give brief feedback and show the complete model answer. Do not repeat this check again.',
    flow.check < flow.checks
      ? 'This is NOT the final check. The block is not finished: do not summarise it or say it is complete.'
      : 'This is the final check.',
    flow.retryCount === 0
      ? 'If the answer is correct, and this is not the final check, append a blank line then "Logic Check:" and one new question testing a different idea. If this is the final check, finish with the verdict, feedback, and a short summary of this block only.'
      : 'After this second attempt, if another check remains, append a blank line then "Logic Check:" and one new question testing a different idea. If this was the final check, finish with the verdict, feedback, and a short summary of this block only.',
    'Never teach new material, mention the next block, say that you are moving on, or emit BLOCK_COMPLETE/ALL_BLOCKS_COMPLETE markers.',
  ].join('\n');
}
