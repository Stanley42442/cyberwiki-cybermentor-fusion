import { describe, expect, it } from 'vitest';
import {
  LOGIC_CHECKS_PER_BLOCK,
  continueLesson,
  createLessonFlow,
  resolveCheck,
  restoreLessonFlow,
  setCheckQuestion,
  shouldStartChecksAfterTeachingReply,
  normalizeLessonPlan,
  splitCheckReply,
  stripNextBlockLeak,
} from './lessonFlow';

describe('lesson flow', () => {
  it('chooses one, two, or three teaching parts from the distinct idea count', () => {
    const plan = (ideas: string[]) => ({
      parts: [{ title: 'A', ideas: ideas.slice(0, 2) }, { title: 'B', ideas: ideas.slice(2, 4) }, { title: 'C', ideas: ideas.slice(4) }],
    });
    expect(normalizeLessonPlan(plan(['abacus', 'place value']), 2)).toHaveLength(1);
    expect(normalizeLessonPlan(plan(['addition', 'carry', 'gears', 'ratios']), 4)).toHaveLength(2);
    const shortPlan = normalizeLessonPlan({
      parts: [{ title: 'Counting tools', ideas: ['Abacus', 'Place value'] }],
    }, 2, ['Abacus', 'Place value', 'Counting with beads']);
    expect(shortPlan).toEqual([{ title: 'Counting tools', ideas: ['Abacus', 'Place value'] }]);
    expect(normalizeLessonPlan(plan(['addition', 'carry', 'gears', 'ratios', 'escapement', 'failure modes']), 6)).toHaveLength(3);
    expect(normalizeLessonPlan({
      parts: [
        { title: 'Input stage', ideas: ['Input'] },
        { title: 'Processing stage', ideas: ['Processing'] },
        { title: 'Output stage', ideas: ['Output'] },
      ],
    }, 3)).toHaveLength(3);
  });

  it('splits evaluation feedback from the next Logic Check label', () => {
    expect(splitCheckReply('Correct. The answer identifies the mechanism.\n\nLogic Check:\nWhat changes when the input doubles?')).toEqual({
      feedback: 'Correct. The answer identifies the mechanism.',
      question: 'What changes when the input doubles?',
    });
  });

  it('rejects next-block teaching and questions after the client marks a block done', () => {
    const reply = 'Correct. That completes this block.\n\nWe will now move to the next block.\n\n## New material\nLogic Check:\nA new question?';
    const headingOnly = 'Correct. That completes this block.\n\n## Next stage\nNew teaching must not appear.';
    expect(stripNextBlockLeak(reply, true)).toBe('Correct. That completes this block.');
    expect(stripNextBlockLeak(headingOnly, true)).toBe('Correct. That completes this block.');
    expect(stripNextBlockLeak(reply, false)).toBe(reply);
  });


  it('teaches all parts before opening the first check', () => {
    let state = createLessonFlow(3);
    expect(state.phase).toBe('teach');
    state = continueLesson(state);
    expect(state).toMatchObject({ part: 2, phase: 'teach', check: 0, partIdeas: [] });
    state = continueLesson(state);
    expect(state).toMatchObject({ part: 3, phase: 'teach', check: 0 });
    state = continueLesson(state);
    expect(state).toMatchObject({ part: 3, phase: 'check', check: 1 });
  });

  it('opens checks after the final part even when the student asks a clarification question', () => {
    const finalPart = { ...createLessonFlow(2), part: 2 };
    expect(shouldStartChecksAfterTeachingReply(finalPart, 'question')).toBe(true);
    expect(shouldStartChecksAfterTeachingReply({ ...finalPart, part: 1 }, 'question')).toBe(false);
    expect(shouldStartChecksAfterTeachingReply(finalPart, 'teach')).toBe(true);
    expect(continueLesson(finalPart).phase).toBe('check');
    expect(continueLesson(finalPart).check).toBe(1);
  });

  it('uses three checks by default and advances one at a time', () => {
    expect(LOGIC_CHECKS_PER_BLOCK).toBe(3);
    let state = continueLesson(createLessonFlow(1));
    state = resolveCheck(state, true);
    expect(state).toMatchObject({ phase: 'check', check: 2 });
    state = resolveCheck(state, true);
    expect(state).toMatchObject({ phase: 'check', check: 3 });
    state = resolveCheck(state, true);
    expect(state).toMatchObject({ phase: 'done', check: 3 });
  });

  it('retries the same wrong check once, then advances', () => {
    let state = continueLesson(createLessonFlow(1));
    state = setCheckQuestion(state, 'Why does the gear ratio matter?');
    state = resolveCheck(state, false);
    expect(state).toMatchObject({
      phase: 'check', check: 1, retryCount: 1,
      currentQuestion: 'Why does the gear ratio matter?',
    });
    state = resolveCheck(state, false);
    expect(state).toMatchObject({ phase: 'check', check: 2, retryCount: 0, currentQuestion: null });
  });

  it('does not record duplicate check questions', () => {
    let state = continueLesson(createLessonFlow(1));
    state = setCheckQuestion(state, 'Why does the gear ratio matter?');
    const duplicate = setCheckQuestion(state, 'why does the gear ratio matter?');
    expect(duplicate).toEqual(state);
    expect(state.previousQuestions).toHaveLength(1);
  });

  it('blocks duplicate checks despite punctuation and bold formatting differences', () => {
    let state = continueLesson(createLessonFlow(1));
    state = setCheckQuestion(state, 'Why does the gear ratio matter?');
    const duplicate = setCheckQuestion(state, '**Why does the gear ratio matter**');
    expect(duplicate).toEqual(state);
    expect(state.previousQuestions).toHaveLength(1);
  });

  it('persists the planned part titles and current unanswered check', () => {
    let state = createLessonFlow(2, LOGIC_CHECKS_PER_BLOCK, ['Mechanical counting', 'Gear transmission'], 'Early Mechanical Calculation');
    state = continueLesson(state);
    state = continueLesson(state);
    state = setCheckQuestion(state, 'How does a gear ratio change the output?');
    const restored = restoreLessonFlow(JSON.parse(JSON.stringify(state)));
    expect(restored).toMatchObject({
      phase: 'check', part: 2, check: 1,
      blockName: 'Early Mechanical Calculation',
      partTitles: ['Mechanical counting', 'Gear transmission'],
      partPlan: [{ title: 'Mechanical counting', ideas: [] }, { title: 'Gear transmission', ideas: [] }],
      currentQuestion: 'How does a gear ratio change the output?',
    });
  });

  it('restores older saved lesson states without discarding their part titles', () => {
    const legacy = {
      part: 2, parts: 2, check: 0, checks: 3, phase: 'teach',
      retryCount: 0, currentQuestion: null, previousQuestions: [],
      blockName: 'Early Mechanical Calculation',
      partTitles: ['Abacus', 'Gear ratios'],
    };
    expect(restoreLessonFlow(legacy)).toMatchObject({
      partPlan: [{ title: 'Abacus', ideas: [] }, { title: 'Gear ratios', ideas: [] }],
      partIdeas: [],
    });
  });

  it('restores valid saved state and rejects invalid state', () => {
    const state = continueLesson(createLessonFlow(2));
    expect(restoreLessonFlow(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(restoreLessonFlow({ part: 9, parts: 2, check: 0, checks: 3, phase: 'teach' })).toBeNull();
  });
});
