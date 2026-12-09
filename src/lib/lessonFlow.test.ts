import { describe, expect, it } from 'vitest';
import {
  LOGIC_CHECKS_PER_BLOCK,
  continueLesson,
  createLessonFlow,
  resolveCheck,
  restoreLessonFlow,
  setCheckQuestion,
  shouldStartChecksAfterTeachingReply,
} from './lessonFlow';

describe('lesson flow', () => {
  it('teaches all parts before opening the first check', () => {
    let state = createLessonFlow(3);
    expect(state.phase).toBe('teach');
    state = continueLesson(state);
    expect(state).toMatchObject({ part: 2, phase: 'teach', check: 0 });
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
      currentQuestion: 'How does a gear ratio change the output?',
    });
  });

  it('restores valid saved state and rejects invalid state', () => {
    const state = continueLesson(createLessonFlow(2));
    expect(restoreLessonFlow(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(restoreLessonFlow({ part: 9, parts: 2, check: 0, checks: 3, phase: 'teach' })).toBeNull();
  });
});
