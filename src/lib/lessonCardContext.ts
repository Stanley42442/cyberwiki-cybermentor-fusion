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
/**
 * The first screen of a topic, written from the stored cards alone (no model call).
 * The block list keeps the "**Name** — description" shape the client parses.
 */
export function buildTopicIntro(
  topicName: string,
  overview: string,
  cards: Array<{ title: string; keyPoints: string[] }>,
): string {
  // The list below already names the blocks, so drop the sentence that repeats them.
  const about = overview.replace(/\s*The lesson sequence covers[^\n]*?\.(?=\s|$)/i, '').trim();
  const blocks = cards.map(({ title, keyPoints }) => {
    const points = keyPoints.slice(0, 2).map(point => point.trim().replace(/[.;]+$/, '')).filter(Boolean);
    return points.length ? `- **${title}** — ${points.join('. ')}.` : `- **${title}** — covered in its own lesson.`;
  });
  return [
    `## ${topicName}`,
    about,
    'We will build this understanding one block at a time.',
    '### Blocks we will cover in this topic',
    blocks.join('\n'),
  ].filter(Boolean).join('\n\n');
}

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
