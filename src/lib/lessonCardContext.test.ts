import { describe, expect, it } from 'vitest';
import { formatSelectedCardMaterial } from './lessonCardContext';

describe('card-scoped lesson notes', () => {
  it('adds mechanical calculator facts only to the matching lesson card', () => {
    const mechanical = formatSelectedCardMaterial({
      title: 'Early Mechanical Calculation',
      content: 'The card explains early arithmetic tools.',
      keyPoints: ['Gears automated carrying.'],
    });
    expect(mechanical).toContain('Pascaline supports addition and subtraction');
    expect(mechanical).toContain("Leibniz's Stepped Reckoner");
    expect(mechanical).toContain('rolls over from 9 to 0');

    const unrelated = formatSelectedCardMaterial({
      title: 'Digital Logic',
      content: 'The card explains Boolean operations.',
      keyPoints: ['Logic gates process binary values.'],
    });
    expect(unrelated).not.toContain('Pascaline');
    expect(unrelated).not.toContain('Leibniz');
    expect(unrelated).not.toContain('stepped-drum');
  });
});
