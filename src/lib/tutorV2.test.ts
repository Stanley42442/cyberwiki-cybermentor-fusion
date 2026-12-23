import { describe, expect, it } from 'vitest';
import { formatSelectedCardMaterial } from './lessonCardContext';

describe('selected lesson card context', () => {
  it('sends only the selected card, not its sibling cards', () => {
    const cards = Array.from({ length: 5 }, (_, index) => ({
      title: `Card ${index + 1}`,
      content: `Private lesson content ${index + 1}`,
      keyPoints: [`Idea ${index + 1}`],
    }));
    const payload = formatSelectedCardMaterial(cards[3]);
    expect(payload).toContain('Card 4');
    expect(payload).toContain('Private lesson content 4');
    expect(payload).toContain('Idea 4');
    for (const index of [1, 2, 3, 5]) {
      expect(payload).not.toContain(`Card ${index}`);
      expect(payload).not.toContain(`Private lesson content ${index}`);
    }
  });
});
