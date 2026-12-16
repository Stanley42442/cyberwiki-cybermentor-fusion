import { describe, expect, it } from 'vitest';
import { untaughtTerms } from './lessonFlow';
import { CSC101_PART_1, CSC101_PART_2 } from './lessonFlow.fixture';

const taught = `${CSC101_PART_1} ${CSC101_PART_2}`;

describe('untaughtTerms on the real CSC 101 session', () => {
  it('flags the Leibniz stepped drum question', () => {
    const q = 'Gottfried Leibniz sought to improve upon Pascal\'s design by adding a mechanism that could perform multiplication directly. What specific gear mechanism did Leibniz invent to achieve this, and how did it change the physical representation of numbers compared to a standard Pascaline gear?';
    const found = untaughtTerms(q, taught).join(' ').toLowerCase();
    expect(found).toMatch(/stepped|drum|leibniz wheel|mechanism/);
  });

  it('flags accumulator wheels', () => {
    const q = 'In the Pascaline, what specific component, the accumulator wheels, is responsible for holding the running total?';
    expect(untaughtTerms(q, taught).join(' ').toLowerCase()).toContain('accumulator');
  });

  it('accepts the question that only used taught ideas', () => {
    const q = 'Why were the mechanical calculators built by Pascal and Leibniz considered fixed-function devices rather than general-purpose programmable computers?';
    expect(untaughtTerms(q, taught)).toEqual([]);
  });
});
