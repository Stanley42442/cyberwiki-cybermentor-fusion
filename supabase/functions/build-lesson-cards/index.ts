// deno-lint-ignore-file no-import-prefix
// supabase/functions/build-lesson-cards/index.ts
// v2 fast-AI: turns ONE topic of an existing study note into draft lesson cards
// (one card per atomic teaching block) plus bubble-map concept nodes and edges.
//
// Admin-only. Actions: cards { courseId, topicId }, sections { cardId }, quiz { cardId }.
//   - Writes draft lesson_cards, sections, overviews, quizzes and concept-map data.
//   - Cards are saved as status='draft'; nothing reaches students until approved.
//   - Reads study_notes/course_topics; writes only newly generated draft card and quiz data.
//
// Cards, one-card sections/overview, and one-card quizzes are separate requests. Gemma 4 31B
// is preferred for sections and quiz generation; each request has its own time budget.
//
// Scheduled runs: send header x-cron-secret (= CRON_SECRET) to build ONE topic that has no cards.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { redactSecrets } from '../_shared/guard.ts';
import { parseBuilderAction, normalizeOverview, normalizeQuizQuestions, normalizeSections, shouldSkipExisting } from '../_shared/lesson-card-builder.ts';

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

async function callGoogle(modelId: string, system: string, user: string, maxTokens: number, deadline: number, attemptMs = 45_000): Promise<string> {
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
        signal: AbortSignal.timeout(Math.min(attemptMs, left)),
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

type Concept = { label?: string; summary?: string };
type Edge = { from?: string; to?: string; relation?: string };

async function generateGemmaFirst(system: string, user: string, deadline: number): Promise<{ text: string; model: string }> {
  const errs: string[] = [];
  // Gemma gets one long window that ends 35 s early, so the fallback can still finish.
  for (const [model, limit] of [['gemma-4-31b-it', deadline - 35_000], ['gemini-3.1-flash-lite', deadline]] as const) {
    try {
      return { text: await callGoogle(model, system, user, 8192, limit, 70_000), model };
    } catch (e) {
      errs.push((e as Error).message);
      console.warn('[build-lesson-cards] ' + model + ' failed: ' + redactSecrets((e as Error).message));
    }
  }
  throw new Error('Section/quiz generation failed: ' + errs.join(' | '));
}

Deno.serve(async (req) => {
  const started = Date.now();
  const requestId = crypto.randomUUID();
  let actionName = 'unknown';
  const logEvent = (event: string, fields: Record<string, unknown> = {}) => {
    console.info(JSON.stringify({
      scope: 'build-lesson-cards',
      request_id: requestId,
      event,
      action: actionName,
      elapsed_ms: Date.now() - started,
      ...fields,
    }));
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const deadline = started + 105_000;
    const cronSecret = Deno.env.get('CRON_SECRET');
    const isCron = !!cronSecret && req.headers.get('x-cron-secret') === cronSecret;
    logEvent('request.started', { cron: isCron, method: req.method });
    let input: Record<string, unknown> = {};
    let action: 'cards' | 'sections' | 'quiz' = 'cards';
    let courseId = '';
    let topicId = '';

    if (isCron) {
      action = 'cards';
      actionName = action;
      const [{ data: all, error: topicsError }, { data: notes, error: notesError }, { data: done, error: cardsError }] = await Promise.all([
        sb.from('course_topics').select('id, course_id'),
        sb.from('study_notes').select('course_id'),
        sb.from('lesson_cards').select('topic_id').eq('level', 'topic'),
      ]);
      if (topicsError || notesError || cardsError) throw new Error('Could not inspect topics for the scheduled builder');
      const withNote = new Set((notes ?? []).map((n: { course_id: string }) => n.course_id));
      const built = new Set((done ?? []).map((c: { topic_id: string }) => c.topic_id));
      const todo = (all ?? []).filter((t: { id: string; course_id: string }) => withNote.has(t.course_id) && !built.has(t.id));
      if (!todo.length) return json({ success: true, skipped: true, reason: 'nothing to build' });
      const pick = todo[Math.floor(Math.random() * todo.length)];
      courseId = pick.course_id;
      topicId = pick.id;
    } else {
      const auth = req.headers.get('Authorization');
      if (!auth?.startsWith('Bearer ')) return json({ error: 'Unauthorised' }, 401);
      const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
      if (authErr || !user) {
        logEvent('auth.rejected', { reason: 'invalid_bearer' });
        return json({ error: 'Unauthorised' }, 401);
      }
      const { data: caller, error: callerError } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
      if (callerError || caller?.tier !== 'admin') {
        logEvent('auth.rejected', { reason: 'not_admin' });
        return json({ error: 'Forbidden' }, 403);
      }

      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'JSON object required' }, 400);
      input = body as Record<string, unknown>;
      try {
        action = parseBuilderAction(input.action);
      } catch (e) {
        return json({ error: (e as Error).message }, 400);
      }
      if (action === 'cards') {
        if (input.regenerate === true) {
          return json({ error: 'Regeneration is disabled. Existing cards are never replaced by this builder.' }, 409);
        }
        if (typeof input.courseId !== 'string' || !input.courseId.trim() ||
            typeof input.topicId !== 'string' || !input.topicId.trim()) {
          return json({ error: 'courseId and topicId must be non-empty strings' }, 400);
        }
        courseId = input.courseId.trim();
        topicId = input.topicId.trim();
      } else if (typeof input.cardId !== 'string' || !input.cardId.trim()) {
        return json({ error: 'cardId must be a non-empty string' }, 400);
      }
      actionName = action;
    }
    logEvent('builder.started');

    if (action === 'sections') {
      const cardId = String(input.cardId).trim();
      const { data: card, error: cardError } = await sb.from('lesson_cards')
        .select('id, course_id, topic_id, level, title, content, key_points, source_refs, status')
        .eq('id', cardId).maybeSingle();
      if (cardError) throw new Error('Could not load the selected lesson card: ' + cardError.message);
      if (!card || card.level !== 'subtopic') return json({ error: 'A subtopic lesson card is required' }, 404);
      if (card.status !== 'draft') return json({ error: 'Approved cards are immutable in the builder' }, 409);
      const { data: existingSections, error: sectionReadError } = await sb.from('lesson_cards')
        .select('id').eq('parent_id', cardId).eq('level', 'point');
      if (sectionReadError) throw new Error('Could not inspect existing sections: ' + sectionReadError.message);
      if (shouldSkipExisting(existingSections)) {
        logEvent('builder.skipped_existing', { stage: 'sections', existing: existingSections?.length ?? 0 });
        return json({ success: true, skipped: true, reason: 'sections already exist', sections: existingSections?.length ?? 0 });
      }

      const [{ data: topics, error: topicError }, { data: note, error: noteError }, { data: siblings, error: siblingError }] = await Promise.all([
        sb.from('course_topics').select('id, name, source_section').eq('course_id', card.course_id).order('topic_order', { ascending: true }),
        sb.from('study_notes').select('content').eq('course_id', card.course_id).maybeSingle(),
        sb.from('lesson_cards').select('title').eq('topic_id', card.topic_id).eq('level', 'subtopic').neq('id', card.id),
      ]);
      if (topicError || noteError || siblingError) throw new Error('Could not load the source material for this card');
      const at = (topics ?? []).findIndex((t: { id: string }) => t.id === card.topic_id);
      const topic = at === -1 ? null : topics![at];
      const next = at === -1 ? null : topics![at + 1] ?? null;
      const material = topic && note?.content
        ? sliceSection(note.content as string, topic.source_section, topic.name, next?.source_section ?? next?.name ?? null)
        : null;

      const system = 'You are a careful curriculum designer. Return only one valid JSON object, without markdown fences or commentary.';
      const user = 'Prepare the sectioned teaching version of this one subtopic card. Return exactly this shape: ' +
        '{"sections":[{"title":"...","content":"...","key_points":["...","..."]}],"overview":{"key_points":["...","...","..."],"terms":[{"term":"...","definition":"..."}],"common_mistake":"...","simple_terms":"...","real_world":"..."}}. ' +
        'Create 1 to 3 non-overlapping sections in teaching order. Each section is a complete standalone lesson with a precise explanation and any worked example supported by the source. Its length follows the material: up to 3,500 characters, never under 600, and never padded. Use a single section when the material is short. Include 2 to 6 section key points. ' +
        'The overview key_points must contain 3 to 6 concise takeaways; terms must contain 3 to 8 term/definition pairs; common_mistake, simple_terms and real_world must each be useful, specific prose. ' +
        'Use only facts, names, numbers and examples found in the source card or the study material. The card sets the scope: ' +
        'take extra depth from the study material only where it belongs to this card. Do not cover the sibling cards. ' +
        'Do not invent facts. Do not write quiz questions here. ' +
        '\n\nSIBLING CARDS (out of scope): ' + (siblings ?? []).map((s: { title: string }) => s.title).join('; ') +
        '\n\nCARD TITLE: ' + card.title + '\nCARD KEY POINTS: ' + JSON.stringify(card.key_points ?? []) +
        '\n\nSOURCE CARD CONTENT:\n' + String(card.content ?? '').slice(0, 14000) +
        (material ? '\n\nSTUDY MATERIAL FOR THE TOPIC:\n' + material : '');
      const { text: raw, model } = await generateGemmaFirst(system, user, deadline);
      const parsed = parseObject(raw);
      if (!parsed) return json({ error: 'Model returned invalid section/overview JSON', model }, 502);
      let sections;
      let overview;
      try {
        sections = normalizeSections(parsed.sections);
        overview = normalizeOverview(parsed.overview);
      } catch (e) {
        return json({ error: 'Model output failed section validation: ' + (e as Error).message, model }, 422);
      }

      const sectionRows = sections.map((section, position) => ({
        course_id: card.course_id,
        topic_id: card.topic_id,
        parent_id: card.id,
        level: 'point',
        title: section.title,
        position,
        content: section.content,
        key_points: section.key_points,
        source_refs: card.source_refs ?? [],
        status: 'draft',
      }));
      const { data: insertedSections, error: insertError } = await sb.from('lesson_cards')
        .insert(sectionRows).select('id, title, position');
      if (insertError || !insertedSections?.length) {
        throw new Error('Could not save section drafts: ' + (insertError?.message ?? 'no rows returned'));
      }

      const joinedContent = sections.map((section) =>
        '## ' + section.title + '\n\n' + section.content
      ).join('\n\n');
      const { error: updateError } = await sb.from('lesson_cards')
        .update({ content: joinedContent, overview, updated_at: new Date().toISOString() })
        .eq('id', card.id).eq('status', 'draft');
      if (updateError) {
        await sb.from('lesson_cards').delete().in('id', insertedSections.map((section: { id: string }) => section.id));
        throw new Error('Could not update the parent card: ' + updateError.message);
      }
      logEvent('builder.completed', { stage: 'sections', model, sections: insertedSections.length, overview: true });
      return json({ success: true, action, model, card: card.title, sections: insertedSections.length, overview: true });
    }

    if (action === 'quiz') {
      const cardId = String(input.cardId).trim();
      const { data: card, error: cardError } = await sb.from('lesson_cards')
        .select('id, title, level, status').eq('id', cardId).maybeSingle();
      if (cardError) throw new Error('Could not load the selected lesson card: ' + cardError.message);
      if (!card || card.level !== 'subtopic') return json({ error: 'A subtopic lesson card is required' }, 404);

      const { data: sections, error: sectionError } = await sb.from('lesson_cards')
        .select('id, title, content, key_points').eq('parent_id', cardId).eq('level', 'point').order('position');
      if (sectionError) throw new Error('Could not load card sections: ' + sectionError.message);
      if (!sections?.length) return json({ error: 'Build and review the card sections before generating its quiz' }, 409);

      const { data: existingQuestions, error: questionReadError } = await sb.from('quiz_questions')
        .select('id').eq('card_id', cardId);
      if (questionReadError) throw new Error('Could not inspect existing quiz questions: ' + questionReadError.message);
      if (shouldSkipExisting(existingQuestions)) {
        logEvent('builder.skipped_existing', { stage: 'quiz', existing: existingQuestions?.length ?? 0 });
        return json({ success: true, skipped: true, reason: 'quiz questions already exist', questions: existingQuestions?.length ?? 0 });
      }

      const sectionContext = sections.map((section: { id: string; title: string; content: string; key_points: string[] }) =>
        'SECTION ID: ' + section.id + '\nSECTION TITLE: ' + section.title +
        '\nKEY POINTS: ' + JSON.stringify(section.key_points ?? []) + '\nSECTION TEXT:\n' + section.content
      ).join('\n\n---\n\n');
      const system = 'You are an assessment designer. Return only one valid JSON object, without markdown fences or commentary.';
      const user = 'Create the end-of-subtopic quiz for this card. Return {"questions":[...]} where every item has section_title, type, prompt, options, correct_option, explanation, marking_points. ' +
        'For EACH supplied section, create 2 or 3 MCQs and exactly 1 written question. The questions for that section must assess the same ideas covered by that section, without testing facts from other sections. ' +
        'MCQ options must be four distinct plausible strings; correct_option is a zero-based integer from 0 to 3. Include a concise explanation grounded in the section text. ' +
        'For written questions, options must be [], correct_option must be null, and marking_points must contain 2 to 6 specific points found in that section text. ' +
        'The written question must be independently answerable from the section itself; it must not reveal, quote, depend on, or refer to any MCQ answer. Do not include answer hints in the written prompt. ' +
        'Do not invent facts. Return questions grouped by section in the same order as the source sections. ' +
        '\n\nCARD: ' + card.title + '\n\nSOURCE SECTIONS:\n' + sectionContext;
      const { text: raw, model } = await generateGemmaFirst(system, user, deadline);
      const parsed = parseObject(raw);
      if (!parsed || !Array.isArray(parsed.questions)) return json({ error: 'Model returned invalid quiz JSON', model }, 502);
      let normalized;
      try {
        normalized = normalizeQuizQuestions(parsed.questions, sections.map((section: { id: string; title: string }) => ({ id: section.id, title: section.title })));
      } catch (e) {
        return json({ error: 'Model output failed quiz validation: ' + (e as Error).message, model }, 422);
      }

      const questionRows = normalized.map((question: typeof normalized[number]) => ({
        card_id: cardId,
        section_id: question.section_id,
        type: question.type,
        position: question.position,
        prompt: question.prompt,
        options: question.options,
        status: 'draft',
      }));
      const { data: insertedQuestions, error: insertError } = await sb.from('quiz_questions')
        .insert(questionRows).select('id, section_id, type, position');
      if (insertError || !insertedQuestions?.length) {
        throw new Error('Could not save quiz question drafts: ' + (insertError?.message ?? 'no rows returned'));
      }

      const byKey = new Map(normalized.map((question: typeof normalized[number]) =>
        [question.section_id + ':' + question.type + ':' + question.position, question]));
      const answerKeys = insertedQuestions.map((question: { id: string; section_id: string; type: 'mcq' | 'written'; position: number }) => {
        const source = byKey.get(question.section_id + ':' + question.type + ':' + question.position);
        return {
          question_id: question.id,
          correct_option: source?.correct_option ?? null,
          explanation: source?.explanation ?? '',
          marking_points: source?.marking_points ?? [],
        };
      });
      const { error: keyError } = await sb.from('quiz_answer_keys').insert(answerKeys);
      if (keyError) {
        await sb.from('quiz_questions').delete().in('id', insertedQuestions.map((question: { id: string }) => question.id));
        throw new Error('Could not save quiz answer keys: ' + keyError.message);
      }
      logEvent('builder.completed', { stage: 'quiz', model, questions: insertedQuestions.length, status: 'draft' });
      return json({ success: true, action, model, card: card.title, questions: insertedQuestions.length, status: 'draft' });
    }

    // action === 'cards': build the topic's initial draft card list only. Sections and quizzes
    // are deliberately separate requests so each function invocation has its own time budget.
    if (!courseId || !topicId) return json({ error: 'courseId and topicId are required' }, 400);
    const { data: topics, error: topicsError } = await sb.from('course_topics')
      .select('id, name, description, source_section, topic_order')
      .eq('course_id', courseId).order('topic_order', { ascending: true });
    if (topicsError) throw new Error('Could not load course topics: ' + topicsError.message);
    const idx = (topics ?? []).findIndex((t: { id: string }) => t.id === topicId);
    if (idx === -1) return json({ error: 'Topic not found in this course' }, 404);
    const topic = topics![idx];
    const next = topics![idx + 1] ?? null;

    const { data: existingCards, error: existingCardsError } = await sb.from('lesson_cards')
      .select('id, status').eq('topic_id', topicId);
    if (existingCardsError) throw new Error('Could not inspect existing cards: ' + existingCardsError.message);
    if (shouldSkipExisting(existingCards)) {
      logEvent('builder.skipped_existing', { stage: 'cards', existing: existingCards?.length ?? 0 });
      return json({ success: true, skipped: true, reason: 'cards already exist; regeneration is disabled', existing: existingCards?.length ?? 0 });
    }

    const { data: note, error: noteError } = await sb.from('study_notes').select('content').eq('course_id', courseId).maybeSingle();
    if (noteError) throw new Error('Could not load study note: ' + noteError.message);
    if (!note?.content) return json({ error: 'No study note for this course' }, 404);
    const section = sliceSection(note.content as string, topic.source_section, topic.name, next?.source_section ?? next?.name ?? null);
    if (!section || section.trim().length < 200) {
      return json({ error: 'Could not locate enough material for "' + topic.name + '" in the study note' }, 422);
    }

    const { data: course, error: courseError } = await sb.from('courses').select('code').eq('id', courseId).maybeSingle();
    if (courseError) throw new Error('Could not load course metadata: ' + courseError.message);
    const { text: raw, model } = await generate(SYSTEM, buildPrompt(course?.code ?? '', topic.name, topic.description ?? '', section), deadline);
    const parsed = parseObject(raw);
    const subs = ((parsed?.subtopics as Sub[] | undefined) ?? [])
      .filter((s) => s.title?.trim() && (s.content?.trim().length ?? 0) > 80)
      .slice(0, 7);
    if (subs.length < 3) return json({ error: 'Model returned fewer than three usable subtopics', model }, 422);

    const { data: top, error: topErr } = await sb.from('lesson_cards').insert({
      course_id: courseId, topic_id: topicId, parent_id: null, level: 'topic',
      title: topic.name, position: topic.topic_order ?? 0,
      content: String(parsed?.overview ?? topic.description ?? ''),
      key_points: subs.map((s) => s.title!.trim()),
      source_refs: [{ section: topic.source_section ?? topic.name }],
      status: 'draft',
    }).select('id').single();
    if (topErr || !top) throw new Error('Insert topic card failed: ' + (topErr?.message ?? 'no row returned'));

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
    if (subErr || !inserted?.length) {
      await sb.from('lesson_cards').delete().eq('id', top.id);
      throw new Error('Insert subtopic cards failed: ' + (subErr?.message ?? 'no rows returned'));
    }

    const cardByLabel = new Map(inserted.map((c: { id: string; title: string }) => [norm(c.title), c.id]));
    const concepts = ((parsed?.concepts as Concept[] | undefined) ?? []).filter((c) => c.label?.trim());
    for (const sub of subs) {
      if (!concepts.some((c) => norm(c.label ?? '') === norm(sub.title ?? ''))) concepts.push({ label: sub.title, summary: '' });
    }
    const { data: nodes, error: nodeErr } = await sb.from('concept_nodes').upsert(
      concepts.map((c) => ({
        course_id: courseId, label: c.label!.trim(), summary: (c.summary ?? '').trim(),
        card_id: cardByLabel.get(norm(c.label!)) ?? null,
      })),
      { onConflict: 'course_id,label' },
    ).select('id, label');
    if (nodeErr) throw new Error('Upsert concept nodes failed: ' + nodeErr.message);

    const nodeId = new Map((nodes ?? []).map((n: { id: string; label: string }) => [norm(n.label), n.id]));
    const relations = new Set(['prerequisite', 'part_of', 'related', 'example_of']);
    const edgeRows = ((parsed?.edges as Edge[] | undefined) ?? [])
      .map((edge) => ({
        course_id: courseId,
        from_id: nodeId.get(norm(edge.from ?? '')),
        to_id: nodeId.get(norm(edge.to ?? '')),
        relation: relations.has(edge.relation ?? '') ? edge.relation! : 'related',
      }))
      .filter((edge) => edge.from_id && edge.to_id && edge.from_id !== edge.to_id);
    if (edgeRows.length) {
      const { error: edgeError } = await sb.from('concept_edges').upsert(edgeRows, {
        onConflict: 'from_id,to_id,relation', ignoreDuplicates: true,
      });
      if (edgeError) throw new Error('Upsert concept edges failed: ' + edgeError.message);
    }

    logEvent('builder.completed', { stage: 'cards', model, cards: inserted.length, concepts: nodes?.length ?? 0, edges: edgeRows.length });
    return json({ success: true, action, model, topic: topic.name, cards: inserted.length, concepts: nodes?.length ?? 0, edges: edgeRows.length });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logEvent('request.failed', { error: redactSecrets(message) });
    console.error('[build-lesson-cards] fatal:', redactSecrets(message));
    return json({ error: 'Lesson-card builder failed. Check the function logs for the request details.' }, 500);
  }
});