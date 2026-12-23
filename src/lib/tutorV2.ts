// v2 fast-AI client helpers. Only used when AI_V2 is on (see featureFlags.ts).
import { supabase } from '@/integrations/supabase/client';

const TUTOR_V2_FN = import.meta.env.VITE_TUTOR_V2_FN || 'tutor-v2';
export const TUTOR_V2_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${TUTOR_V2_FN}`;

interface CardRow {
  id: string; parent_id: string | null; level: string; title: string;
  position: number; content: string; key_points: string[] | null;
}

/**
 * Pre-built lesson cards for a topic, formatted for the system prompt.
 * Replaces the per-topic RAG fetch: one cheap DB read, no embedding call.
 * Returns '' when the topic has no (visible) cards — caller then uses the old RAG path.
 * Admins see drafts (RLS), students only see approved cards.
 */
export async function fetchCardContext(courseId: string, topicName: string): Promise<string> {
  const { data: topic } = await supabase.from('course_topics')
    .select('id').eq('course_id', courseId).eq('name', topicName).maybeSingle();
  if (!topic?.id) return '';

  const { data, error } = await supabase.from('lesson_cards')
    .select('id, parent_id, level, title, position, content, key_points')
    .eq('topic_id', topic.id).in('level', ['topic', 'subtopic'])
    .order('position', { ascending: true });
  if (error || !data?.length) return '';

  const rows = data as CardRow[];
  const top = rows.find(r => r.level === 'topic');
  const subs = rows.filter(r => r.level === 'subtopic');
  if (!subs.length) return '';

  // Orientation is navigation only: expose the stored overview and card titles,
  // never the teaching content of every sibling card.
  return [
    top?.content ? `TOPIC OVERVIEW:\n${top.content}` : '',
    'SUBTOPICS IN TEACHING ORDER:',
    ...subs.map((card, index) => `${index + 1}. ${card.title}`),
  ].filter(Boolean).join('\n\n').slice(0, 8000);
}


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
