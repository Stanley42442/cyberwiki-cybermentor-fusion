import { describe, expect, it } from 'vitest';
import { createLessonFlow } from '@/lib/lessonFlow';
import {
  buildLessonInstruction,
  buildSupplementaryTeachingCardPrompt,
  LESSON_TEACHING_STYLE_CONTRACT,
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
    expect(LESSON_TEACHING_STYLE_CONTRACT).toContain('Pascaline (Pascal) supports addition and subtraction');
    expect(LESSON_TEACHING_STYLE_CONTRACT).toContain('Never claim Pascaline performed multiplication');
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
