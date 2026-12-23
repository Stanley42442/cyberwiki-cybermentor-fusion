export interface LessonBlockContext {
  title: string;
  content: string;
  keyPoints: string[];
}

/** Formats one selected subtopic card; sibling cards must never enter a lesson request. */
export function formatSelectedCardMaterial(card: LessonBlockContext): string {
  return [
    `CURRENT LESSON CARD: ${card.title}`,
    card.content,
    card.keyPoints.length ? `Key points: ${card.keyPoints.join('; ')}` : '',
  ].filter(Boolean).join('\n\n');
}
