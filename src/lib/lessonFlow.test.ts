import { describe, expect, it } from 'vitest';
import {
  LOGIC_CHECKS_PER_BLOCK,
  isBlockedByPendingAction,
  buildTeachingContinuityContext,
  hasReusableLessonPlan,
  isLikelyTruncatedResponse,
  isTruncatedByFinishReason,
  continueLesson,
  createLessonFlow,
  finalizeModelHistory,
  resolveCheck,
  restoreLessonFlow,
  setCheckQuestion,
  shouldStartChecksAfterTeachingReply,
  normalizeLessonPlan,
  setPendingLessonAction,
  clearPendingLessonAction,
  dedupeActionMessages,
  stableLessonId,
  splitCheckReply,
  stripNextBlockLeak,
  stripLeadingVerdictBlock,
  stripUnderstandingPrompt,
  taughtMaterialForBlock,
  untaughtTerms, resolveTopicBlocks } from './lessonFlow';

describe('lesson flow', () => {
  it('gives later teaching parts the actual earlier transcript and forbids restarting', () => {
    const earlier = 'The abacus used beads to track totals. Gear-based calculators automated carrying.';
    const context = buildTeachingContinuityContext(2, earlier);
    expect(context).toContain(earlier);
    expect(context).toContain('do not restart with a new overview');
    expect(context).toContain('spend the response on the new assigned ideas only');
    expect(context).toContain('\nCONTINUITY RULES:');
    expect(context).not.toContain('\\nCONTINUITY RULES:');
    expect(context).not.toContain('Pascaline');
    expect(context).not.toContain('Leibniz');
    expect(context).not.toContain('stepped drum');
    expect(buildTeachingContinuityContext(1, earlier)).toBe('');
    expect(buildTeachingContinuityContext(2, '   ')).toBe('');
  });

  it('bounds the earlier transcript included in a later-part instruction', () => {
    const context = buildTeachingContinuityContext(2, 'x'.repeat(3000), 1000);
    expect(context).toContain('x'.repeat(1000));
    expect(context).not.toContain('x'.repeat(1001));
  });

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

  it('advances through approved sections without opening Logic Checks and restores section state', () => {
    const sectioned = {
      ...createLessonFlow(2, 1, ['Binary representation', 'Arithmetic'], 'Binary numbers'),
      sectioned: {
        cardId: 'card-1',
        sectionIds: ['section-1', 'section-2'],
        sectionTitles: ['Binary representation', 'Arithmetic'],
        currentSection: 0,
        overview: { key_points: ['Bits represent values.'] },
        previousReplyExcerpt: 'x'.repeat(450),
        stage: 'teaching' as const,
      },
    };
    const next = continueLesson(sectioned);
    expect(next.part).toBe(2);
    expect(next.sectioned?.currentSection).toBe(1);
    expect(next.phase).toBe('teach');
    const done = continueLesson(next);
    expect(done.phase).toBe('done');
    expect(done.sectioned?.stage).toBe('overview');
    expect(restoreLessonFlow(sectioned)?.sectioned?.sectionIds).toEqual(['section-1', 'section-2']);
    expect(restoreLessonFlow(sectioned)?.sectioned?.previousReplyExcerpt).toHaveLength(400);
    expect(hasReusableLessonPlan(sectioned, 'Binary numbers')).toBe(true);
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


  it('strips an unsolicited leading verdict before recording the first check', () => {
    const raw = 'Correct. The abacus and gear-based calculators were indeed specialized.\n\nLogic Check:\nHow did the abacus represent a carry?';
    expect(stripLeadingVerdictBlock(raw)).toBe('How did the abacus represent a carry?');
  });

  it('detects untaught technical terms from the second-session example', () => {
    const taught = [
      'The abacus uses beads to represent quantities and carry values between place columns.',
      'Gear-based calculators transfer motion through gears to add and subtract numbers.',
      'The carry mechanism moves one unit into the next place when a column reaches its base.',
    ].join(' ');
    expect(untaughtTerms(
      'How do the Leibniz wheel, stepped drum, and accumulator wheels store values?',
      taught,
    )).toEqual(expect.arrayContaining(['Leibniz wheel', 'stepped drum', 'accumulator wheels']));
  });

  it('removes a duplicated client-owned understanding prompt', () => {
    const raw = 'Teaching content.\n\nDid that make sense? Continue, or ask me anything about this part.';
    expect(stripUnderstandingPrompt(raw)).toBe('Teaching content.');
  });

  it('collects only teaching material from the active block', () => {
    const material = taughtMaterialForBlock([
      { role: 'assistant', content: 'Earlier block teaching must be excluded.' },
      { role: 'user', content: 'Ready for Early Mechanical Calculation' },
      { role: 'assistant', content: 'The abacus uses beads to represent values.' },
      { role: 'assistant', content: 'Logic Check:\nWhat does a bead represent?', isLogicCheck: true },
      { role: 'assistant', content: 'Correct. The bead represents a value.', verdict: 'correct' },
      { role: 'assistant', content: 'Gear-based calculators use linked gears.' },
    ], 'Early Mechanical Calculation');
    expect(material).toContain('The abacus uses beads');
    expect(material).toContain('Gear-based calculators');
    expect(material).not.toContain('Earlier block');
    expect(material).not.toContain('Logic Check');
    expect(material).not.toContain('Correct.');
  });

  it('detects visibly unfinished clauses and unclosed code fences without rejecting complete prose', () => {
    expect(isLikelyTruncatedResponse('The Difference Engine was a dedicated calculator. It could not be')).toBe(true);
    expect(isLikelyTruncatedResponse('The Difference Engine was a dedicated calculator.')).toBe(false);
    expect(isLikelyTruncatedResponse('A complete answer?')).toBe(false);
    expect(isLikelyTruncatedResponse('A code example follows. ```ts')).toBe(true);
    expect(isLikelyTruncatedResponse('')).toBe(true);
  });

  it('reuses a complete saved plan only for the same block during a retry', () => {
    const planned = createLessonFlow(2, LOGIC_CHECKS_PER_BLOCK, ['Design', 'Operation'], 'Analytical Engine', [
      ['Difference Engine and Analytical Engine'],
      ['Mill, Store and punched cards'],
    ]);
    expect(hasReusableLessonPlan(planned, 'Analytical Engine')).toBe(true);
    expect(hasReusableLessonPlan(planned, 'Early Mechanical Calculation')).toBe(false);
    expect(hasReusableLessonPlan({ ...planned, partPlan: [] }, 'Analytical Engine')).toBe(false);
    expect(hasReusableLessonPlan({ ...planned, partPlan: [{ title: 'Design', ideas: [] }, planned.partPlan[1]] }, 'Analytical Engine')).toBe(false);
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

  it('restores the parent topic block order before the first subtopic is entered', () => {
    const rootOverview = {
      ...createLessonFlow(1, LOGIC_CHECKS_PER_BLOCK, [], ''),
      topicBlocks: ['The Genesis of Computation', 'Information Theory and Data Representation', 'Digital Logic and Microarchitecture'],
      blockIndex: 0,
      blockCount: 3,
      nextBlockName: 'The Genesis of Computation',
    };
    expect(restoreLessonFlow(JSON.parse(JSON.stringify(rootOverview)))).toMatchObject({
      blockName: '',
      blockIndex: 0,
      blockCount: 3,
      topicBlocks: rootOverview.topicBlocks,
      nextBlockName: 'The Genesis of Computation',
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


  it('persists pending retry and navigation actions until explicitly cleared', () => {
    const initial = { ...createLessonFlow(2), blockIndex: 2, blockCount: 6, nextBlockName: 'Digital Logic and Microarchitecture', topicBlocks: ['The Genesis of Computation', 'Information Theory and Data Representation', 'Digital Logic and Microarchitecture'] };
    const pending = setPendingLessonAction(initial, {
      id: 'action-123',
      kind: 'retry_response',
      text: 'Explain the carry operation again.',
      createdAt: '2026-12-15T12:00:00.000Z',
    });
    const restored = restoreLessonFlow(JSON.parse(JSON.stringify(pending)));
    expect(restored?.pendingAction).toMatchObject({ ...pending.pendingAction, targetBlock: null });
    expect(restored).toMatchObject({ blockIndex: 2, blockCount: 6, nextBlockName: 'Digital Logic and Microarchitecture', topicBlocks: ['The Genesis of Computation', 'Information Theory and Data Representation', 'Digital Logic and Microarchitecture'] });
    expect(clearPendingLessonAction(restored!).pendingAction).toBeNull();

    const navigation = setPendingLessonAction(
      { ...initial, phase: 'done', nextBlockName: 'Information Theory and Data Representation', blockIndex: 1, blockCount: 6 },
      {
        id: 'action-456',
        kind: 'next_block',
        text: 'Ready for Information Theory and Data Representation',
        targetBlock: 'Information Theory and Data Representation',
        targetThreadId: 'thread-destination',
        sourceThreadId: 'thread-previous',
        sourceSessionKey: 'lesson-flow:source-thread',
        expectedState: 'destination_thread_created_and_first_response_saved',
        context: { courseId: 'course-a', topicId: 'topic-a', blockName: 'Information Theory and Data Representation', phase: 'teach', part: 1, check: 0, recentMessages: [{ role: 'user', content: 'Continue' }] },
        createdAt: '2026-12-15T12:01:00.000Z',
      },
    );
    expect(restoreLessonFlow(JSON.parse(JSON.stringify(navigation)))).toMatchObject({
      phase: 'done',
      blockIndex: 1,
      blockCount: 6,
      nextBlockName: 'Information Theory and Data Representation',
      pendingAction: {
        id: 'action-456',
        kind: 'next_block',
        targetBlock: 'Information Theory and Data Representation',
        targetThreadId: 'thread-destination',
        sourceThreadId: 'thread-previous',
        sourceSessionKey: 'lesson-flow:source-thread',
        expectedState: 'destination_thread_created_and_first_response_saved',
        context: { courseId: 'course-a', topicId: 'topic-a', blockName: 'Information Theory and Data Representation', phase: 'teach', part: 1, check: 0, recentMessages: [{ role: 'user', content: 'Continue' }] },
      },
    });
  });


  it('generates the same action and destination ids for identical cross-device intent', () => {
    const seed = 'user-a|course-a|topic-a|thread-a|continue_part|teach:part-2|[LESSON_CONTINUE]';
    expect(stableLessonId(seed)).toBe(stableLessonId(seed));
    expect(stableLessonId(seed)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableLessonId(seed)).not.toBe(stableLessonId(seed + '|different'));
  });

  it('restores Continue and Logic Checks actions with their expected state and context', () => {
    for (const kind of ['continue_part', 'start_logic_checks'] as const) {
      const state = setPendingLessonAction(createLessonFlow(2, 3, ['Part 1', 'Part 2'], 'Test block'), {
        id: `action-${kind}`,
        kind,
        text: kind === 'continue_part' ? '[LESSON_CONTINUE]' : "I'm ready for the Logic Checks",
        expectedState: kind === 'continue_part' ? 'teach:part-2:check-0' : 'check:part-2:check-1',
        sourceSessionKey: 'lesson-flow:test-thread',
        context: {
          courseId: 'course-a',
          topicId: 'topic-a',
          blockName: 'Test block',
          phase: kind === 'continue_part' ? 'teach' : 'check',
          part: 2,
          check: kind === 'continue_part' ? 0 : 1,
          currentQuestion: null,
          recentMessages: [{ role: 'user', content: 'Please continue.' }],
        },
        createdAt: '2026-12-15T12:02:00.000Z',
      });
      expect(restoreLessonFlow(JSON.parse(JSON.stringify(state)))?.pendingAction).toMatchObject({
        kind,
        expectedState: state.pendingAction?.expectedState,
        sourceSessionKey: 'lesson-flow:test-thread',
        context: { courseId: 'course-a', topicId: 'topic-a', blockName: 'Test block', part: 2 },
      });
    }
  });

  it('deduplicates completed assistant responses by stable action id', () => {
    const messages = [
      { role: 'assistant', content: 'First saved response', actionId: 'action-1' },
      { role: 'user', content: 'Continue' },
      { role: 'assistant', content: 'Duplicate response', actionId: 'action-1' },
      { role: 'assistant', content: 'Second response', actionId: 'action-2' },
    ];
    expect(dedupeActionMessages(messages)).toEqual([
      messages[0], messages[1], messages[3],
    ]);
  });

  it('restores valid saved state and rejects invalid state', () => {
    const state = continueLesson(createLessonFlow(2));
    expect(restoreLessonFlow(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(restoreLessonFlow({ part: 9, parts: 2, check: 0, checks: 3, phase: 'teach' })).toBeNull();
  });
});

describe('finalizeModelHistory', () => {
  it('never sends an empty history for a later teaching part (the HTTP 400 regression)', () => {
    const out = finalizeModelHistory([], { laterTeachingPart: true, blockName: 'Early Mechanical Calculation', part: 2 });
    expect(out).toEqual([{ role: 'user', content: 'Continue the lesson with part 2 of "Early Mechanical Calculation".' }]);
  });

  it('ends on a neutral turn instead of an old student question', () => {
    const out = finalizeModelHistory([{ role: 'user', content: 'What is a carry?' }], { laterTeachingPart: true, blockName: 'B', part: 3 });
    expect(out).toHaveLength(2);
    expect(out[0].content).toBe('What is a carry?');
    expect(out[1]).toEqual({ role: 'user', content: 'Continue the lesson with part 3 of "B".' });
  });

  it('keeps the first-part neutral turn for a fresh subtopic thread', () => {
    expect(finalizeModelHistory([], { laterTeachingPart: false, teachingBlockName: 'The Abacus' }))
      .toEqual([{ role: 'user', content: 'Begin teaching the subtopic "The Abacus" as requested.' }]);
  });

  it('always ends on a user turn for every request kind', () => {
    expect(finalizeModelHistory([], { laterTeachingPart: false })).toHaveLength(1);
    const userEnded = [{ role: 'user', content: 'a' }];
    expect(finalizeModelHistory(userEnded, { laterTeachingPart: false })).toBe(userEnded);
    const modelEnded = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }];
    expect(finalizeModelHistory(modelEnded, { laterTeachingPart: false })).toEqual([
      ...modelEnded,
      { role: 'user', content: 'Continue as instructed.' },
    ]);
  });
});

describe('provider finish reason truncation', () => {
  it.each(['Type A', 'Plan A', 'what it is', 'to be', 'as', 'A complete explanation:'])(
    'accepts a complete response ending in "%s" when the provider says STOP',
    (ending) => {
      expect(isTruncatedByFinishReason('STOP', `This is a complete explanation ending in ${ending}`)).toBe(false);
    },
  );

  it('treats MAX_TOKENS and length as truncated', () => {
    expect(isTruncatedByFinishReason('MAX_TOKENS', 'A seemingly complete paragraph.')).toBe(true);
    expect(isTruncatedByFinishReason('length', 'A seemingly complete paragraph.')).toBe(true);
  });

  it.each(['SAFETY', 'RECITATION', 'OTHER'])('rejects short provider finish %s', (finish) => {
    expect(isTruncatedByFinishReason(finish, 'I cannot provide that response.')).toBe(true);
  });

  it.each(['SAFETY', 'RECITATION', 'OTHER'])('accepts substantial provider finish %s', (finish) => {
    expect(isTruncatedByFinishReason(finish, 'This is a longer provider response that contains enough explanatory text to be useful to the student, even though the provider returned a non-standard finish reason.')).toBe(false);
  });

  it('uses the old conservative heuristic only when no finish reason arrived', () => {
    expect(isTruncatedByFinishReason(null, 'The explanation is still waiting for')).toBe(true);
    expect(isTruncatedByFinishReason(undefined, 'The explanation is complete.')).toBe(false);
  });
});

describe('resolveTopicBlocks', () => {
  const saved = ['Early Mechanical Calculation', 'The First Programmer', 'The Turing Machine Model'];
  it('ignores vocabulary scraped from the previous block', () => {
    expect(resolveTopicBlocks('The First Programmer', saved, undefined, ['The Mill', 'The Store'])).toEqual(saved);
  });
  it('falls back to the scraped list when nothing is saved', () => {
    expect(resolveTopicBlocks('The First Programmer', [], undefined, saved)).toEqual(saved);
  });
});


import { buildAdaptiveLessonPlannerContext } from "./lessonFlow";

describe("adaptive lesson planner context", () => {
  it("keeps the legacy blank-line separation without adding indentation", () => {
    const prompt = buildAdaptiveLessonPlannerContext({
      block: "Early Mechanical Calculation",
      topic: "Genesis of Computation",
      cardContent: "The abacus uses beads.",
      keyPoints: ["Abacus", "Place value"],
    });
    expect(prompt).toContain("Block: Early Mechanical Calculation\n\nTopic: Genesis of Computation");
    expect(prompt).toContain("Lesson card content: The abacus uses beads.\n\nLesson card key points:");
    expect(prompt).not.toContain("\n  \n  ");
  });
});

describe('isBlockedByPendingAction', () => {
  const pending = (kind: 'next_block' | 'retry_response') => ({ id: 'a', kind, text: 'Ready for X', createdAt: '2027-01-01T00:00:00Z' });
  const reteach = '[SECTION_RETEACH:df11d2c3-0000-4000-8000-000000000000]';

  it('lets a section be re-taught while a move to the next block is stalled', () => {
    expect(isBlockedByPendingAction(pending('next_block'), reteach)).toBe(false);
  });

  it('still blocks other messages and other unfinished actions', () => {
    expect(isBlockedByPendingAction(pending('next_block'), 'what is a kernel?')).toBe(true);
    expect(isBlockedByPendingAction(pending('retry_response'), reteach)).toBe(true);
    expect(isBlockedByPendingAction(null, 'hello')).toBe(false);
  });
});


describe('durable tutor action message deduplication', () => {
  it('keeps only one assistant response for an action when two devices save it', () => {
    const messages = [
      { role: 'user', content: 'Continue' },
      { role: 'assistant', content: 'The saved tutor reply.', actionId: 'action-1' },
      { role: 'assistant', content: 'The saved tutor reply from another tab.', actionId: 'action-1' },
      { role: 'assistant', content: 'A later unrelated reply.', actionId: 'action-2' },
    ];
    expect(dedupeActionMessages(messages)).toEqual([
      messages[0], messages[1], messages[3],
    ]);
  });
});
