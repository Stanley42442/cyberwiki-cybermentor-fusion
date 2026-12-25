import { describe, expect, it } from 'vitest';
import { createLessonFlow } from '@/lib/lessonFlow';
import {
  buildLessonInstruction,
  buildSupplementaryTeachingCardPrompt,
  LESSON_TEACHING_STYLE_CONTRACT,
  buildTutorCore,
  buildTeachRules,
  buildAskRules,
  buildGradeRules,
  buildSectionTeachInstruction,
  buildSectionAskInstruction,
  buildSectionGradeInstruction,
  selectLessonPrompt,
} from './index';

const flow = createLessonFlow(
  3,
  3,
  ['Foundations', 'Mechanism', 'Applications'],
  'Early Mechanical Calculation',
  [['Abacus and place value'], ['Gear transmission and carry'], ['Limitations and applications']],
);

describe('stage-specific lesson prompts', () => {
  it('uses an opening prompt only for the first teaching part', () => {
    const prompt = buildLessonInstruction(flow, 'teach', '');
    expect(prompt).toContain('Teach part 1 of 3');
    expect(prompt).toContain('concise orientation');
    expect(prompt).toContain(LESSON_TEACHING_STYLE_CONTRACT);
    expect(LESSON_TEACHING_STYLE_CONTRACT).not.toContain('Pascaline');
    expect(LESSON_TEACHING_STYLE_CONTRACT).not.toContain('Leibniz');
    expect(prompt).not.toContain('Continue block');
  });

  it('uses a reusable continuity prompt for every later part', () => {
    const second = buildLessonInstruction({ ...flow, part: 2 }, 'teach', 'Part one explained the abacus and place value.');
    const third = buildLessonInstruction({ ...flow, part: 3 }, 'teach', 'Parts one and two explained counting and gear transmission.');
    expect(second).toContain('Continue block');
    expect(second).toContain('NOT source text to rewrite');
    expect(second).toContain('If no new idea remains, state the limitation briefly');
    expect(second).toContain('part 2 of 3');
    expect(second).toContain('ACTUAL CONTENT ALREADY TAUGHT');
    expect(second).toContain('Do not re-explain these. Cover ONLY this part’s ideas');
    expect(third).toContain('part 3 of 3');
    expect(third).toContain('Continue directly from the point where the previous part ended');
    expect(second).toContain(LESSON_TEACHING_STYLE_CONTRACT);
  });

  it('keeps student questions and assessment prompts independent from teaching prompts', () => {
    expect(buildLessonInstruction(flow, 'question')).toContain('Answer that exact question directly');
    expect(buildLessonInstruction({ ...flow, phase: 'check', check: 1 }, 'check', 'The abacus uses beads.'))
      .toContain('Output ONLY the question');
    expect(buildLessonInstruction({ ...flow, phase: 'check', check: 1 }, 'evaluate', 'The abacus uses beads.'))
      .toContain('evaluate the student answer');
  });

  it('tells the grader whether another check remains', () => {
    const at = (check: number) => buildLessonInstruction({ ...flow, phase: 'check', check }, 'evaluate', 'x');
    expect(at(2)).toContain('This is NOT the final check');
    expect(at(3)).toContain('This is the final check.');
  });

  it('generates supplementary cards from the final teaching content only', () => {
    const prompt = buildSupplementaryTeachingCardPrompt(
      'Early Mechanical Calculation',
      'The abacus represents quantities with beads.',
      'The Genesis of Computation',
      'CSC 101',
    );
    expect(prompt).toContain('Teaching content delivered to the student');
    expect(prompt).toContain('Professional Vocabulary:');
    expect(prompt).toContain('In Simple Terms:');
    expect(prompt).toContain('The abacus represents quantities with beads.');
  });
});


describe('sectioned-card prompt architecture', () => {
  const count = (value: string, phrase: string) => value.split(phrase).length - 1;

  it('keeps the shared core compact and defines shared formatting rules once', () => {
    const core = buildTutorCore();
    expect(core.length).toBeLessThanOrEqual(3500);
    expect(count(core, '[RESPONSE_START]')).toBe(1);
    expect(count(core, 'Markdown')).toBe(1);
    expect(count(core, 'KaTeX')).toBe(1);
    expect(core).toContain('\\frac{a}{b}');
    expect(count(core, 'Code fences:')).toBe(1);
    expect(core).not.toContain('Logic Check Evaluation');
    expect(core).not.toContain('SOCRATIC');
    expect(core).not.toContain('Pascaline');
    expect(core).not.toContain('Leibniz');
  });

  it('keeps each step rule short and puts grading verdicts only in grade rules', () => {
    expect(buildTeachRules().length).toBeLessThanOrEqual(2000);
    expect(buildAskRules().length).toBeLessThanOrEqual(2000);
    expect(buildGradeRules().length).toBeLessThanOrEqual(2000);
    expect(buildTeachRules()).not.toContain('VERDICT FIRST');
    expect(buildAskRules()).not.toContain('VERDICT FIRST');
    expect(buildGradeRules()).toContain('VERDICT FIRST');
  });


  it('keeps the pre-Phase-2 prompt unchanged when a card has no approved sections', () => {
    const prePhase2Prompt = [
      '⚠ HARD STOP — READ THIS BEFORE ANYTHING ELSE:',
      'You are an academic lecturer teaching the topic "The Genesis of Computation".',
      'COURSE MATERIAL (retrieved for this topic):',
      'A short legacy lesson card.',
      'AI V2 CLIENT-OWNED LESSON FLOW — AUTHORITATIVE OVERRIDE:',
    ].join('\n');
    const sectionedPrompt = buildSectionTeachInstruction();

    expect(selectLessonPrompt(prePhase2Prompt, sectionedPrompt, [])).toBe(prePhase2Prompt);
    expect(selectLessonPrompt(prePhase2Prompt, sectionedPrompt, null)).toBe(prePhase2Prompt);
    expect(selectLessonPrompt(prePhase2Prompt, sectionedPrompt, undefined)).toBe(prePhase2Prompt);
  });

  it('selects the sectioned prompt only when approved sections are present', () => {
    const legacyPrompt = 'legacy prompt';
    const sectionedPrompt = buildSectionTeachInstruction();

    expect(selectLessonPrompt(legacyPrompt, sectionedPrompt, [{ id: 'approved-section-1' }]))
      .toBe(sectionedPrompt);
    expect(selectLessonPrompt(legacyPrompt, null, [{ id: 'approved-section-1' }]))
      .toBe(legacyPrompt);
  });

  it('composes one core with exactly one step rule', () => {
    expect(buildSectionTeachInstruction()).toContain(buildTutorCore());
    expect(buildSectionTeachInstruction()).toContain(buildTeachRules());
    expect(buildSectionTeachInstruction()).not.toContain(buildAskRules());
    expect(buildSectionAskInstruction()).toContain(buildAskRules());
    expect(buildSectionAskInstruction()).not.toContain(buildGradeRules());
    expect(buildSectionGradeInstruction()).toContain(buildGradeRules());
    expect(buildSectionGradeInstruction()).not.toContain(buildTeachRules());
  });
});
