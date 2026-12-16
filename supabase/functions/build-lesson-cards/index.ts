// supabase/functions/build-lesson-cards/index.ts
// v2 fast-AI: turns ONE topic of an existing study note into draft lesson cards
// (one card per atomic teaching block) plus bubble-map concept nodes and edges.
//
// Admin-only. Call once per topic: { courseId, topicId, regenerate? }
//   - Writes ONLY to lesson_cards / concept_nodes / concept_edges (new v2 tables).
//   - Cards are saved as status='draft'; nothing reaches students until approved.
//   - Never touches study_notes, course_topics or any live table.
//
// Model chain: gemini-3.1-flash-lite → gemma-4-31b-it. One call plans the cards, then each
// card is expanded by its own call, so all of them must fit in the function's time limit.
//
// Scheduled runs: send header x-cron-secret (= CRON_SECRET) to build ONE topic that has no cards.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { hasApprovedLessonCards, parseRegenerateFlag } from '../_shared/lesson-card-policy.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// ── Gemini (non-streaming) ───────────────────────────────────────────────────
function geminiKeys(): string[] {
  return (Deno.env.get('GEMINI_API_KEYS') ?? '').split(',').map(k => k.trim()).filter(Boolean);
}

async function callGoogle(modelId: string, system: string, user: string, maxTokens: number, deadline: number): Promise<string> {
  const keys = geminiKeys();
  if (!keys.length) throw new Error('No Gemini API keys configured');
  const isFlash = modelId.includes('flash');
  let lastErr = '';
  let failures = 0;
  for (const key of keys) {
    const left = deadline - Date.now();
    if (left < 5_000) throw new Error(lastErr || `${modelId}: out of time`);
    if (failures >= 2) break; // the model is struggling, move to the next one
    let r: Response;
    try {
      r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            maxOutputTokens: Math.min(maxTokens, 8192), // Google hard ceiling for these models
            temperature: 0.3,
            ...(isFlash ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        }),
        signal: AbortSignal.timeout(Math.min(45_000, left)),
      },
    );
    } catch (e) { lastErr = `${modelId} ${(e as Error).message}`; failures++; continue; }
    if (r.status >= 500) failures++;
    if (r.status === 429) { lastErr = `${modelId} 429`; continue; }
    if (!r.ok) { lastErr = `${modelId} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`; continue; }
    const d = await r.json();
    const parts = d.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined;
    const part = parts?.filter(p => p.text && !p.thought).pop();
    if (part?.text?.trim()) return part.text;
    lastErr = `${modelId} empty response`;
  }
  throw new Error(lastErr || `${modelId}: all keys exhausted`);
}

async function generate(system: string, user: string, deadline: number): Promise<{ text: string; model: string }> {
  const errs: string[] = [];
  for (const model of ['gemini-3.1-flash-lite', 'gemma-4-31b-it']) {
    try {
      return { text: await callGoogle(model, system, user, 8192, deadline), model };
    } catch (e) {
      errs.push((e as Error).message);
      console.warn(`[build-lesson-cards] ${model} failed: ${(e as Error).message}`);
    }
  }
  throw new Error(`All models failed — ${errs.join(' | ')}`);
}

// ── Section slicing: this topic's part of the study note ─────────────────────
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

function sliceSection(note: string, heading: string | null, name: string, nextHeading: string | null): string | null {
  const lines = note.split('\n');
  const find = (needle: string, from = 0) => {
    const n = norm(needle);
    if (!n) return -1;
    for (let i = from; i < lines.length; i++) {
      const l = norm(lines[i]);
      if (l.length > 0 && l.length <= n.length + 24 && l.includes(n)) return i;
    }
    return -1;
  };
  let start = heading ? find(heading) : -1;
  if (start === -1) start = find(name);
  if (start === -1) return null;
  let end = nextHeading ? find(nextHeading, start + 1) : -1;
  if (end === -1) end = lines.length;
  return lines.slice(start, end).join('\n').slice(0, 16000);
}

// ── JSON repair (truncated output) ───────────────────────────────────────────
function parseObject(raw: string): Record<string, unknown> | null {
  const s = raw.replace(/```json\s*|```/g, '').trim();
  const start = s.indexOf('{');
  if (start === -1) return null;
  const body = s.slice(start);
  try { return JSON.parse(body.slice(0, body.lastIndexOf('}') + 1)); } catch { /* fall through */ }
  // Truncated inside "subtopics": keep complete subtopic objects, close the rest.
  const m = body.match(/"subtopics"\s*:\s*\[/);
  if (!m || m.index === undefined) return null;
  const arrStart = m.index + m[0].length;
  const cut = body.lastIndexOf('},');
  if (cut <= arrStart) return null;
  try { return JSON.parse(body.slice(0, cut + 1) + '],"concepts":[],"edges":[]}'); } catch { return null; }
}

const SYSTEM = 'You are a curriculum designer for UNIPORT cybersecurity lecturers. Return only one valid JSON object. No markdown fences, no commentary.';

function buildPrompt(courseCode: string, topicName: string, description: string, section: string): string {
  return `Convert this part of a study note into LESSON CARDS for the topic "${topicName}" (${courseCode}).

A lesson card is ONE atomic teaching block: a single concept, or a single stage of a named pipeline/sequence (e.g. "Preprocessing", "Compilation", "Assembly", "Linking" are four cards, never one). A card is later restyled by a tutor for each student, so write the canonical lesson: complete, accurate, in teaching order.

Return ONLY this JSON object:
{
  "overview": "2-3 sentences: what this topic is, what problem it solves, and the names of the cards in order.",
  "subtopics": [
    {
      "title": "Short concept or stage name",
      "content": "Markdown, 250-450 words: precise definition, how it works (mechanism with a worked example drawn from the material), why it exists, and what students commonly confuse. Use only facts present in the material.",
      "key_points": ["3-6 short exam-focused facts"]
    }
  ],
  "concepts": [{"label": "Concept name", "summary": "One sentence."}],
  "edges": [{"from": "Concept name", "to": "Concept name", "relation": "prerequisite"}]
}

Rules:
- 3-7 subtopics, in the order they should be taught. Every subtopic title must also appear as a concept label.
- concepts: 6-20 items. Include every subtopic title plus other important terms from the material.
- edges: relation is one of prerequisite | part_of | related | example_of. "from" and "to" must be labels listed in concepts.
- Do not invent facts, standards, or numbers that are not in the material.
- Topic description: ${description || 'n/a'}

MATERIAL:
${section}`;
}

type Sub = { title?: string; content?: string; key_points?: string[] };

// Second pass: each card gets its own output budget. Keeps the short draft if a call fails.
async function expandCards(subs: Sub[], section: string, deadline: number): Promise<void> {
  for (let i = 0; i < subs.length && Date.now() < deadline - 20_000; i += 3) {
    await Promise.all(subs.slice(i, i + 3).map(async s => {
      try {
        const { text } = await generate(
          'You are a curriculum designer. Return only Markdown for the lesson card, with no preamble.',
          `Expand the lesson card "${s.title}" to 700-1000 words: precise definition, mechanism step by step, a fully worked example, why it exists, and common confusions. Use only facts present in the material.\n\nCURRENT DRAFT:\n${s.content}\n\nMATERIAL:\n${section}`,
          deadline,
        );
        if (text.trim().length > (s.content?.length ?? 0)) s.content = text.trim();
      } catch (e) { console.warn(`[build-lesson-cards] expand failed for ${s.title}: ${(e as Error).message}`); }
    }));
  }
}
type Concept = { label?: string; summary?: string };
type Edge = { from?: string; to?: string; relation?: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    const started = Date.now();
    const cronSecret = Deno.env.get('CRON_SECRET');
    const isCron = !!cronSecret && req.headers.get('x-cron-secret') === cronSecret;
    let courseId: string, topicId: string, regenerate = false;

    if (isCron) {
      // Pick a random topic without cards, so one that keeps failing cannot block the rest
      const [{ data: all }, { data: notes }, { data: done }] = await Promise.all([
        sb.from('course_topics').select('id, course_id'),
        sb.from('study_notes').select('course_id'),
        sb.from('lesson_cards').select('topic_id').eq('level', 'topic'),
      ]);
      const withNote = new Set((notes ?? []).map(n => n.course_id));
      const built = new Set((done ?? []).map(c => c.topic_id));
      const todo = (all ?? []).filter(t => withNote.has(t.course_id) && !built.has(t.id));
      if (!todo.length) return json({ success: true, skipped: true, reason: 'nothing to build' });
      const pick = todo[Math.floor(Math.random() * todo.length)];
      courseId = pick.course_id; topicId = pick.id;
    } else {
      // Admin-only
      const auth = req.headers.get('Authorization');
      if (!auth?.startsWith('Bearer ')) return json({ error: 'Unauthorised' }, 401);
      const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
      if (authErr || !user) return json({ error: 'Unauthorised' }, 401);
      const { data: caller } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
      if (caller?.tier !== 'admin') return json({ error: 'Forbidden' }, 403);
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ error: 'JSON object required' }, 400);
      }
      const input = body as Record<string, unknown>;
      if (typeof input.courseId !== 'string' || !input.courseId.trim() ||
          typeof input.topicId !== 'string' || !input.topicId.trim()) {
        return json({ error: 'courseId and topicId must be non-empty strings' }, 400);
      }
      try {
        regenerate = parseRegenerateFlag(input.regenerate);
      } catch {
        return json({ error: 'regenerate must be a boolean' }, 400);
      }
      courseId = input.courseId.trim();
      topicId = input.topicId.trim();
    }

    const { data: topics } = await sb.from('course_topics')
      .select('id, name, description, source_section, topic_order')
      .eq('course_id', courseId).order('topic_order', { ascending: true });
    const idx = (topics ?? []).findIndex(t => t.id === topicId);
    if (idx === -1) return json({ error: 'Topic not found in this course' }, 404);
    const topic = topics![idx];
    const next = topics![idx + 1] ?? null;

    // Inspect all existing card states before allowing regeneration. Approved cards
    // are already student-visible and must never be removed by this endpoint.
    const { data: existingCards, error: existingCardsError } = await sb.from('lesson_cards')
      .select('status').eq('topic_id', topicId);
    if (existingCardsError) throw new Error(`Could not inspect existing cards: ${existingCardsError.message}`);
    const existing = existingCards?.length ?? 0;
    if (existing > 0 && !regenerate)
      return json({ success: true, skipped: true, reason: 'cards already exist', existing });
    if (regenerate && hasApprovedLessonCards(existingCards ?? []))
      return json({ error: 'Approved lesson cards cannot be regenerated or deleted' }, 409);

    const { data: note } = await sb.from('study_notes').select('content').eq('course_id', courseId).maybeSingle();
    if (!note?.content) return json({ error: 'No study note for this course' }, 404);

    const section = sliceSection(note.content as string, topic.source_section, topic.name, next?.source_section ?? next?.name ?? null);
    if (!section || section.trim().length < 200)
      return json({ error: `Could not locate enough material for "${topic.name}" in the study note` }, 422);

    const { data: course } = await sb.from('courses').select('code').eq('id', courseId).maybeSingle();
    const { text: raw, model } = await generate(SYSTEM, buildPrompt(course?.code ?? '', topic.name, topic.description ?? '', section), started + 100_000);

    const parsed = parseObject(raw);
    const subs = ((parsed?.subtopics as Sub[] | undefined) ?? [])
      .filter(s => s.title?.trim() && (s.content?.trim().length ?? 0) > 80);
    if (!subs.length) return json({ error: 'Model returned no usable subtopics', raw: raw.slice(0, 400), model }, 500);

    // The platform kills the function at 150s, so every call has to finish well before that.
    await expandCards(subs, section, started + 125_000);

    // Replace this topic's cards (regenerate wipes approved ones too; default only reaches here when none exist)
    const { error: deleteError } = await sb.from('lesson_cards')
      .delete().eq('topic_id', topicId).eq('status', 'draft');
    if (deleteError) throw new Error(`Could not remove draft cards: ${deleteError.message}`);

    const { data: top, error: topErr } = await sb.from('lesson_cards').insert({
      course_id: courseId, topic_id: topicId, parent_id: null, level: 'topic',
      title: topic.name, position: topic.topic_order ?? 0,
      content: String(parsed?.overview ?? topic.description ?? ''),
      key_points: subs.map(s => s.title!.trim()),
      source_refs: [{ section: topic.source_section ?? topic.name }],
      status: 'draft',
    }).select('id').single();
    if (topErr || !top) throw new Error(`Insert topic card failed: ${topErr?.message}`);

    const { data: inserted, error: subErr } = await sb.from('lesson_cards').insert(
      subs.map((s, i) => ({
        course_id: courseId, topic_id: topicId, parent_id: top.id, level: 'subtopic',
        title: s.title!.trim(), position: i,
        content: s.content!.trim(),
        key_points: (s.key_points ?? []).map(String).slice(0, 8),
        source_refs: [{ section: topic.source_section ?? topic.name }],
        status: 'draft',
      })),
    ).select('id, title');
    if (subErr) throw new Error(`Insert subtopic cards failed: ${subErr.message}`);

    // ── Bubble map ──
    const cardByLabel = new Map((inserted ?? []).map(c => [norm(c.title), c.id]));
    const concepts = ((parsed?.concepts as Concept[] | undefined) ?? []).filter(c => c.label?.trim());
    for (const s of subs) if (!concepts.some(c => norm(c.label!) === norm(s.title!))) concepts.push({ label: s.title, summary: '' });

    const { data: nodes, error: nodeErr } = await sb.from('concept_nodes').upsert(
      concepts.map(c => ({
        course_id: courseId, label: c.label!.trim(), summary: (c.summary ?? '').trim(),
        card_id: cardByLabel.get(norm(c.label!)) ?? null,
      })),
      { onConflict: 'course_id,label' },
    ).select('id, label');
    if (nodeErr) throw new Error(`Upsert concept nodes failed: ${nodeErr.message}`);

    const nodeId = new Map((nodes ?? []).map(n => [norm(n.label), n.id]));
    const RELATIONS = new Set(['prerequisite', 'part_of', 'related', 'example_of']);
    const edgeRows = ((parsed?.edges as Edge[] | undefined) ?? [])
      .map(e => ({
        course_id: courseId, from_id: nodeId.get(norm(e.from ?? '')), to_id: nodeId.get(norm(e.to ?? '')),
        relation: RELATIONS.has(e.relation ?? '') ? e.relation! : 'related',
      }))
      .filter(e => e.from_id && e.to_id && e.from_id !== e.to_id);
    if (edgeRows.length) {
      await sb.from('concept_edges').upsert(edgeRows, { onConflict: 'from_id,to_id,relation', ignoreDuplicates: true });
    }

    return json({ success: true, model, topic: topic.name, cards: subs.length, concepts: nodes?.length ?? 0, edges: edgeRows.length });
  } catch (e) {
    console.error('[build-lesson-cards] fatal:', e);
    return json({ error: (e as Error).message }, 500);
  }
});
