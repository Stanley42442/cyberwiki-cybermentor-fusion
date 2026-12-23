import { describe, expect, it } from 'vitest';
import {
  canonicalizeTopicBlockList,
  formatCardCollection,
  formatSelectedCardMaterial,
  formatTopicOutline,
  orientationOverride,
  resolveLessonMaterial,
} from './lessonCardContext';

const cards = Array.from({ length: 5 }, (_, index) => ({
  title: `Card ${index + 1}`,
  content: `Private lesson content ${index + 1}`,
  keyPoints: [`Idea ${index + 1}`],
}));

describe('selected lesson card context', () => {
  it('sends only the selected card, not its sibling cards', () => {
    const payload = formatSelectedCardMaterial(cards[3]);
    expect(payload).toContain('Card 4');
    expect(payload).toContain('Private lesson content 4');
    expect(payload).toContain('Idea 4');
    for (const index of [1, 2, 3, 5]) {
      expect(payload).not.toContain(`Card ${index}`);
      expect(payload).not.toContain(`Private lesson content ${index}`);
    }
  });

  it('uses real full card content when a block name does not match a stored card', () => {
    const fullCards = formatCardCollection(cards);
    const material = resolveLessonMaterial(null, fullCards, 'legacy note');
    expect(material).toContain('Private lesson content 1');
    expect(material).toContain('Private lesson content 5');
    expect(material).not.toContain('SUBTOPICS IN TEACHING ORDER');
    expect(material).not.toBe('legacy note');
  });

  it('keeps topic orientation free of card teaching content', () => {
    const outline = formatTopicOutline('Stored topic overview', cards.map((card, index) => ({
      title: card.title, position: index + 1,
    })));
    expect(outline.prompt).toContain('Stored topic overview');
    expect(outline.titles).toEqual(cards.map(card => card.title));
    expect(outline.prompt).toContain('Card 4');
    expect(outline.prompt).not.toContain('Private lesson content');
    expect(outline.prompt).not.toContain('Idea 4');
  });

  it.each(['lab', 'scenario'])('%s mode receives full card content when no block is selected', () => {
    const fullCards = formatCardCollection(cards);
    const material = resolveLessonMaterial(null, fullCards, 'legacy note');
    expect(material).toContain('Private lesson content 2');
    expect(material).toContain('Private lesson content 4');
  });

  it('never asks for stored titles when a topic has no cards', () => {
    expect(orientationOverride([])).not.toContain('stored subtopic titles');
    expect(orientationOverride([])).toContain('Present the requested block list');
    expect(orientationOverride(['Card 1', 'Card 2'])).toContain('Card 1 | Card 2');
  });

  it('renders the block list using exactly the stored card titles and order', () => {
    const generated = [
      '**Blocks we will cover in this topic (each taught to full depth with its own Logic Check):**',
      '- **Invented block** — first generated description',
      '- **Renamed block** — second generated description',
      '',
      'You will understand the topic by the end.',
    ].join('\n');
    const result = canonicalizeTopicBlockList(generated, ['Card 1', 'Card 2', 'Card 3']);
    expect(result).toContain('- **Card 1** — first generated description');
    expect(result).toContain('- **Card 2** — second generated description');
    expect(result).toContain('- **Card 3**');
    expect(result).not.toContain('Invented block');
    expect(result).not.toContain('Renamed block');
  });
});
