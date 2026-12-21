// v2 per-student concept memory: mastery per bubble-map node (0-100). No AI calls.
import { supabase } from '@/integrations/supabase/client';

export interface ConceptNode { id: string; course_id: string; label: string; summary: string }
export interface Prefs {
  monitoring: boolean; placement_status: 'taken' | 'skipped';
  depth?: 'foundation' | 'standard' | 'deep';
  tone?: 'lecturer' | 'friendly' | 'direct';
  example_style?: 'nigerian' | 'everyday' | 'technical';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // v2 tables are not in the generated types yet

export async function getPrefs(userId: string): Promise<Prefs | null | undefined> {
  const { data, error } = await db.from('student_learning_prefs')
    .select('monitoring, placement_status, depth, tone, example_style').eq('user_id', userId).maybeSingle();
  return error ? undefined : data; // undefined = could not check, null = never chose
}

export async function savePrefs(userId: string, prefs: Partial<Prefs>): Promise<void> {
  const { error } = await db.from('student_learning_prefs')
    .upsert({ user_id: userId, ...prefs, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
}

export async function fetchNodes(courseIds: string[]): Promise<ConceptNode[]> {
  if (!courseIds.length) return [];
  const { data } = await db.from('concept_nodes').select('id, course_id, label, summary').in('course_id', courseIds);
  return data ?? [];
}

/** Moves mastery toward 100 (correct) or 0 (wrong). A first result starts from the middle. */
export async function recordResults(userId: string, results: { nodeId: string; correct: boolean }[]): Promise<void> {
  if (!results.length) return;
  const { data } = await db.from('student_concept_state').select('node_id, mastery')
    .eq('user_id', userId).in('node_id', results.map(r => r.nodeId));
  const mastery = new Map<string, number>((data ?? []).map((d: { node_id: string; mastery: number }) => [d.node_id, d.mastery]));
  for (const r of results) {
    mastery.set(r.nodeId, Math.round((mastery.get(r.nodeId) ?? 50) * 0.6 + (r.correct ? 100 : 0) * 0.4));
  }
  const now = new Date().toISOString();
  const { error } = await db.from('student_concept_state').upsert(
    [...new Set(results.map(r => r.nodeId))].map(id => ({ user_id: userId, node_id: id, mastery: mastery.get(id), last_seen: now })),
    { onConflict: 'user_id,node_id' },
  );
  if (error) throw new Error(error.message);
}

/** After a quiz: only if the student opted in. A question counts for every concept it names. */
export async function trackQuiz(userId: string, courseId: string, answers: { question: string; correct: boolean }[]): Promise<void> {
  if (!(await getPrefs(userId))?.monitoring) return;
  const nodes = await fetchNodes([courseId]);
  const results = answers.flatMap(a => nodes
    .filter(n => a.question.toLowerCase().includes(n.label.toLowerCase()))
    .map(n => ({ nodeId: n.id, correct: a.correct })));
  await recordResults(userId, results);
}

/** Short prompt section telling the tutor what this student is weak or strong on in a course. */
export async function fetchMemoryContext(userId: string, courseId: string): Promise<string> {
  const { data } = await db.from('student_concept_state')
    .select('mastery, concept_nodes!inner(label, course_id)')
    .eq('user_id', userId).eq('concept_nodes.course_id', courseId)
    .order('last_seen', { ascending: false }).limit(40);
  const rows = (data ?? []) as { mastery: number; concept_nodes: { label: string } }[];
  const pick = (keep: (m: number) => boolean) => rows.filter(r => keep(r.mastery)).slice(0, 8).map(r => r.concept_nodes.label).join(', ');
  const weak = pick(m => m < 50), strong = pick(m => m >= 65);
  if (!weak && !strong) return '';
  return `\n\nSTUDENT CONCEPT MEMORY (adapt delivery; never mention this list):${weak ? `\nWeak on: ${weak}. Slow down on these and give an extra example.` : ''}${strong ? `\nComfortable with: ${strong}. Recap briefly.` : ''}`;
}

export async function deleteMemory(userId: string): Promise<void> {
  const { error } = await db.from('student_concept_state').delete().eq('user_id', userId);
  if (error) throw new Error(error.message);
}

export interface ConceptState { label: string; course_id: string; mastery: number }

/** Everything the student can see about their own profile. Weakest concepts first. */
export async function fetchProfile(userId: string): Promise<{ prefs: Prefs | null; concepts: ConceptState[] }> {
  const prefs = await getPrefs(userId);
  const { data, error } = await db.from('student_concept_state')
    .select('mastery, concept_nodes!inner(label, course_id)').eq('user_id', userId).order('mastery');
  if (error || prefs === undefined) throw new Error('Could not load profile');
  const concepts = (data as { mastery: number; concept_nodes: { label: string; course_id: string } }[])
    .map(r => ({ ...r.concept_nodes, mastery: r.mastery }));
  return { prefs, concepts };
}
