import { lessonCardNotes } from "./lessonCardNotes";

export interface LessonBlockContext {
  title: string;
  content: string;
  keyPoints: string[];
}

export interface TopicCardSummary {
  title: string;
  position: number;
}

export interface TopicOutlineContext {
  prompt: string;
  titles: string[];
}

/** Formats one selected subtopic card; sibling cards must never enter a selected-card request. */
export function formatSelectedCardMaterial(card: LessonBlockContext): string {
  return [
    `LESSON CARD (restyle this; do not add facts): ${card.title}`,
    card.content,
    card.keyPoints.length ? `Key points: ${card.keyPoints.join('; ')}` : '',
    lessonCardNotes(card.title) ? `CARD-SPECIFIC NOTES:\n${lessonCardNotes(card.title)}` : '',
  ].filter(Boolean).join('\n\n');
}

/** Full card content is the safe fallback for requests without a selected card. */
export function formatCardCollection(cards: LessonBlockContext[]): string {
  return cards.map(formatSelectedCardMaterial).join('\n\n---\n\n');
}

/** Topic orientation gets navigation metadata only, never sibling lesson content. */
export function formatTopicOutline(
  overview: string,
  cards: TopicCardSummary[],
): TopicOutlineContext {
  const titles = cards.slice().sort((a, b) => a.position - b.position).map(card => card.title);
  return {
    titles,
    prompt: [
      overview.trim() ? `TOPIC OVERVIEW:\n${overview.trim()}` : '',
      'SUBTOPICS IN TEACHING ORDER:',
      ...titles.map((title, index) => `${index + 1}. ${title}`),
    ].filter(Boolean).join('\n\n').slice(0, 8000),
  };
}

/** Topics without stored cards keep a model-written block list. */
export function orientationOverride(titles: string[]): string {
  return [
    '\n\nAI V2 OVERRIDE: This is topic orientation only. Do not emit BLOCK_COMPLETE or ALL_BLOCKS_COMPLETE markers.',
    titles.length
      ? `List exactly these stored subtopic titles, in this order, without adding, renaming, merging or splitting any block: ${titles.join(' | ')}.`
      : 'Present the requested block list.',
    'The client controls progression.',
  ].join(' ');
}

/** Replace model-invented block names with the canonical stored card titles. */
export function canonicalizeTopicBlockList(content: string, titles: string[]): string {
  if (!titles.length) return content;
  const lines = content.split('\n');
  const headingIndex = lines.findIndex(line => /blocks we will cover in this topic/i.test(line));
  if (headingIndex < 0) return content;
  let end = headingIndex + 1;
  while (end < lines.length && (!lines[end].trim() || /^\s*[-*]\s+/.test(lines[end]))) end++;
  const descriptions = lines.slice(headingIndex + 1, end)
    .filter(line => /^\s*[-*]\s+/.test(line))
    .map(line => line.replace(/^\s*[-*]\s+/, '').replace(/^\*\*(.+?)\*\*\s*[—–-]\s*/, '').trim());
  const canonical = titles.map((title, index) =>
    `- **${title}**${descriptions[index] ? ` — ${descriptions[index]}` : ''}`
  );
  return [...lines.slice(0, headingIndex + 1), ...canonical, '', ...lines.slice(end)].join('\n');
}

/** A missing or unmatched block must fall back to full card material, not the outline. */
export function resolveLessonMaterial(
  selectedCard: LessonBlockContext | null,
  fullCardMaterial: string,
  legacyMaterial: string,
): string {
  return selectedCard
    ? formatSelectedCardMaterial(selectedCard)
    : (fullCardMaterial || legacyMaterial);
}
