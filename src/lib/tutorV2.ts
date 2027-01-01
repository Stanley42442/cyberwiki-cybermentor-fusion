// v2 fast-AI client helpers. Only used when AI_V2 is on (see featureFlags.ts).
import { supabase } from '@/integrations/supabase/client';
import { formatCardCollection, formatTopicOutline, type LessonBlockContext, type TopicOutlineContext } from './lessonCardContext';

const TUTOR_V2_FN = import.meta.env.VITE_TUTOR_V2_FN || 'tutor-v2';
export const TUTOR_V2_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${TUTOR_V2_FN}`;

/**
 * Full subtopic card material. Used as the safe fallback when no exact card
 * is selected, and by lab/scenario/ask modes that have no active lesson block.
 */
export async function fetchCardContext(courseId: string, topicName: string): Promise<string> {
  const { data: topic } = await supabase.from('course_topics')
    .select('id').eq('course_id', courseId).eq('name', topicName).maybeSingle();
  if (!topic?.id) return '';

  const { data, error } = await supabase.from('lesson_cards')
    .select('title, content, key_points, level, position')
    .eq('topic_id', topic.id).eq('level', 'subtopic')
    .order('position', { ascending: true });
  if (error || !data?.length) return '';

  return formatCardCollection(data.map(card => ({
    title: card.title,
    content: typeof card.content === 'string' ? card.content : '',
    keyPoints: Array.isArray(card.key_points)
      ? card.key_points.filter((point): point is string => typeof point === 'string' && !!point.trim()).map(point => point.trim())
      : [],
  })));
}

/** Navigation-only topic outline: stored overview plus ordered subtopic titles. */
export async function fetchTopicOutline(courseId: string, topicName: string): Promise<(TopicOutlineContext & { overview: string; cards: Array<{ title: string; keyPoints: string[] }> }) | null> {
  const { data: topic } = await supabase.from('course_topics')
    .select('id').eq('course_id', courseId).eq('name', topicName).maybeSingle();
  if (!topic?.id) return null;

  const { data, error } = await supabase.from('lesson_cards')
    .select('level, title, content, key_points, position')
    .eq('topic_id', topic.id).in('level', ['topic', 'subtopic'])
    .order('position', { ascending: true });
  if (error || !data?.length) return null;

  const overview = data.find(row => row.level === 'topic')?.content ?? '';
  const cards = data.filter(row => row.level === 'subtopic').map(row => ({
    title: row.title,
    position: row.position,
    keyPoints: Array.isArray(row.key_points)
      ? row.key_points.filter((point): point is string => typeof point === 'string' && !!point.trim())
      : [],
  }));
  if (!cards.length) return null;
  return { ...formatTopicOutline(overview, cards), overview, cards };
}


export interface ApprovedSectionedCardContext {
  id: string;
  title: string;
  overview: unknown;
  sections: Array<{ id: string; title: string; content: string; position: number }>;
}

/** Sectioned flow is enabled only when the parent card and every selected section are approved. */
export async function fetchApprovedSectionedCard(
  courseId: string,
  topicName: string,
  blockName: string,
): Promise<ApprovedSectionedCardContext | null> {
  const { data: topic } = await supabase.from('course_topics')
    .select('id').eq('course_id', courseId).eq('name', topicName).maybeSingle();
  if (!topic?.id) return null;
  const { data: cards, error: cardError } = await supabase.from('lesson_cards')
    .select('id, title, overview, status, level')
    .eq('topic_id', topic.id).eq('level', 'subtopic').eq('status', 'approved');
  if (cardError || !cards?.length) return null;
  const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const wanted = normalize(blockName);
  const card = cards.find(row => normalize(row.title) === wanted)
    ?? cards.find(row => normalize(row.title).includes(wanted) || wanted.includes(normalize(row.title)));
  if (!card || card.status !== 'approved') return null;
  const { data: sections, error } = await supabase.from('lesson_cards')
    .select('id, title, content, position, status, level, parent_id')
    .eq('parent_id', card.id).eq('level', 'point').eq('status', 'approved')
    .order('position', { ascending: true });
  if (error || !sections?.length || sections.length > 3) return null;
  return {
    id: card.id,
    title: card.title,
    overview: card.overview,
    sections: sections.map(section => ({
      id: section.id,
      title: section.title,
      content: typeof section.content === 'string' ? section.content : '',
      position: section.position,
    })),
  };
}

/** Re-read the current approved section at call time; stale or unapproved rows fail closed. */
export async function fetchApprovedSection(cardId: string, sectionId: string) {
  const { data, error } = await supabase.from('lesson_cards')
    .select('id, title, content, status, level, parent_id, position')
    .eq('id', sectionId).eq('parent_id', cardId).eq('level', 'point').eq('status', 'approved')
    .maybeSingle();
  if (error || !data || typeof data.content !== 'string' || !data.content.trim()) return null;
  return { id: data.id, title: data.title, content: data.content, position: data.position };
}

export type { LessonBlockContext } from './lessonCardContext';

/** Reads the selected lesson card so the adaptive planner can use its full content and key points. */
export async function fetchLessonBlockContext(
  courseId: string,
  topicName: string,
  blockName: string,
): Promise<LessonBlockContext | null> {
  const { data: topic } = await supabase.from('course_topics')
    .select('id').eq('course_id', courseId).eq('name', topicName).maybeSingle();
  if (!topic?.id) return null;

  const { data, error } = await supabase.from('lesson_cards')
    .select('title, content, key_points, level, position')
    .eq('topic_id', topic.id).eq('level', 'subtopic')
    .order('position', { ascending: true });
  if (error || !data?.length) return null;

  const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const wanted = normalize(blockName);
  const card = data.find(row => normalize(row.title) === wanted)
    ?? data.find(row => normalize(row.title).includes(wanted) || wanted.includes(normalize(row.title)));
  if (!card) return null;
  const rawPoints: unknown = card.key_points;
  const keyPoints = Array.isArray(rawPoints)
    ? rawPoints.filter((point): point is string => typeof point === 'string' && !!point.trim()).map(point => point.trim())
    : [];
  return {
    title: card.title,
    content: typeof card.content === 'string' ? card.content : '',
    keyPoints,
  };
}

/** Non-streaming JSON generation (quiz / exam / marking). The server charges only for valid JSON. */
export async function callJsonV2(
  system: string,
  history: { role: string; content: string }[],
  token: string,
  onUsage?: (u: { today: number; limit: number }) => void,
  client: 'course' | 'career' = 'career',
): Promise<string> {
  const res = await fetch(TUTOR_V2_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      v2: { client },
      json: true,
      system_instruction: { parts: [{ text: system }] },
      contents: history.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.text) throw new Error(data?.error?.message ?? `tutor-v2 ${res.status}`);
  if (data.usage) onUsage?.(data.usage);
  return data.text as string;
}
