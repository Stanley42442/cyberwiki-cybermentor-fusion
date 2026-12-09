// v2 fast-AI client helpers. Only used when AI_V2 is on (see featureFlags.ts).
import { supabase } from '@/integrations/supabase/client';

export const TUTOR_V2_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/tutor-v2`;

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
    .eq('topic_id', topic.id).order('position', { ascending: true });
  if (error || !data?.length) return '';

  const rows = data as CardRow[];
  const top = rows.find(r => r.level === 'topic');
  const subs = rows.filter(r => r.level !== 'topic');
  if (!subs.length) return '';

  const parts = [
    `LESSON CARDS (pre-built, in teaching order — each card is one teaching block; teach from these, do not re-derive them):`,
    top?.content ? `Overview: ${top.content}` : '',
    ...subs.map((c, i) =>
      `[Card ${i + 1}: ${c.title}]\n${c.content}${c.key_points?.length ? `\nKey points: ${c.key_points.join('; ')}` : ''}`),
  ].filter(Boolean);
  return parts.join('\n\n').slice(0, 24000);
}


/** Returns the selected block's 2–3 planned parts from its lesson-card key points. */
export async function fetchLessonPartTitles(courseId: string, topicName: string, blockName: string): Promise<string[] | null> {
  const { data: topic } = await supabase.from('course_topics')
    .select('id').eq('course_id', courseId).eq('name', topicName).maybeSingle();
  if (!topic?.id) return null;

  const { data, error } = await supabase.from('lesson_cards')
    .select('title, key_points, level, position')
    .eq('topic_id', topic.id).order('position', { ascending: true });
  if (error || !data?.length) return null;

  const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const wanted = normalize(blockName);
  const card = data.find(row => normalize(row.title) === wanted)
    ?? data.find(row => normalize(row.title).includes(wanted) || wanted.includes(normalize(row.title)));
  const rawPoints: unknown = card?.key_points;
  const points = Array.isArray(rawPoints) ? rawPoints.filter((point): point is string => typeof point === 'string' && !!point.trim()) : [];
  return points.length >= 2 && points.length <= 3 ? points.map(point => point.trim()) : null;
}

/** Non-streaming JSON generation (quiz / exam / marking). The server charges only for valid JSON. */
export async function callJsonV2(
  system: string,
  history: { role: string; content: string }[],
  token: string,
  onUsage?: (u: { today: number; limit: number }) => void,
): Promise<string> {
  const res = await fetch(TUTOR_V2_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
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
