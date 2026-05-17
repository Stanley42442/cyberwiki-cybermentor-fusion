// supabase/functions/generate-study-note/index.ts
// Supports two modes:
//   mode: 'full' (default) — synthesise from ALL approved contributions
//   mode: 'incremental'    — synthesise only from newContribIds, append to existingNote
//
// Streams Gemini tokens as SSE so the browser never times out.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function slugify(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim();
}

// ── Gemini streaming ──────────────────────────────────────────────────────────
async function* streamSynthesis(
  key: string,
  courseCode: string,
  courseTitle: string,
  courseDescription: string,
  allExtractions: string,
  isIncremental: boolean,
  hasPastQuestions: boolean,
  hasSingleStudyNote: boolean
): AsyncGenerator<string> {

  // ── System instruction ────────────────────────────────────────────────────
  // Preservative: explicitly forbid summarising tables, code blocks, chapters.
  // This fixes the "7 chapters → 5 chapters" lossy compression problem.
  const SYSTEM = `You are a world-class academic textbook author writing for Nigerian university students at the University of Port Harcourt preparing for high-stakes exams.

CRITICAL PRESERVATION RULES — you MUST follow these exactly:
1. Do NOT merge, combine, or drop any chapters or major sections from the source material. Preserve every numbered chapter and section heading.
2. Recreate every table completely — do not convert a table into a bulleted list. Keep all rows and columns.
3. Copy all code blocks and scripts exactly as written — do not paraphrase or summarise them.
4. Do not omit specific tool names, parameter values, function names, or Nigerian-specific references (NDPR, Cybercrimes Act, NCC, etc.).
5. After each major section, add an EXAM TIP that highlights the most likely exam question from that section.
6. Use ALL CAPS for major section headings. Use numbered sub-sections (1.1, 1.2 etc.).
7. Plain text only — no markdown symbols (#, **, *, backticks).

Your writing is thorough, clear, and exam-focused.`;

  const prompt = isIncremental
    ? `Write a focused supplementary study note for "${courseCode} — ${courseTitle}" at UNIPORT covering ONLY the new material from these recently added contributions.

Course Description: ${courseDescription || 'Not provided'}

NEW CONTRIBUTION CONTENT:
${allExtractions}

Rules: Same preservation rules as above. Do not repeat content already covered. End with a KEY POINTS SUMMARY.`

    : hasPastQuestions
    ? `You are examining past exam and test questions for "${courseCode} — ${courseTitle}" at UNIPORT. Your task is NOT to list the questions — instead, write a comprehensive study guide by explaining and providing thorough answers to each topic these questions cover.

Course Description: ${courseDescription || 'Not provided'}

EXAM QUESTIONS AND MATERIAL:
${allExtractions}

For each question or topic area:
1. Explain the concept thoroughly as if teaching it for the first time.
2. Provide the model answer a student should give.
3. Give a Nigerian/African real-world example.
4. Add an EXAM TIP highlighting common mistakes students make.

End with a KEY POINTS SUMMARY of all topics covered.`

    : `Write a comprehensive, textbook-quality study note for "${courseCode} — ${courseTitle}" at UNIPORT, Nigeria.

Course Description: ${courseDescription || 'Not provided'}

SOURCE MATERIAL FROM STUDENT CONTRIBUTIONS:
${allExtractions}

Follow the CRITICAL PRESERVATION RULES in your system instructions exactly. Cover EVERY topic. A student must be able to pass their exam from this note alone. End with a KEY POINTS SUMMARY.`;

  // ── Model chain for generation ────────────────────────────────────────────
  // gemma-4-31b-it: confirmed working, high quality, 1500/day
  // gemini-3.1-flash-lite: fallback, 500/day
  const MODELS = ['gemma-4-31b-it', 'gemini-3.1-flash-lite'];
  const MAX_TOKENS = isIncremental ? 4096 : 8192;

  for (const modelId of MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:streamGenerateContent?key=${key}&alt=sse`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: SYSTEM }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              maxOutputTokens: MAX_TOKENS,
              temperature: 0.1,   // Low temperature = preserves structure, less "creative" loss
            },
          }),
        }
      );
      if (!r.ok) throw new Error(`${modelId} HTTP ${r.status}: ${await r.text()}`);
      if (!r.body) throw new Error(`${modelId} returned no stream`);

      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let yielded = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const line of decoder.decode(value, { stream: true }).split('\n')) {
            if (!line.startsWith('data: ')) continue;
            const raw = line.slice(6).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const text = JSON.parse(raw)?.candidates?.[0]?.content?.parts?.[0]?.text;
              if (text) { yield text; yielded = true; }
            } catch { /* skip malformed line */ }
          }
        }
        if (yielded) return; // success — don't try fallback
      } finally {
        reader.releaseLock();
      }
    } catch (e) {
      console.error(`[gen-note] ${modelId} failed:`, (e as Error).message);
      // fall through to next model
    }
  }
  throw new Error('All models failed to generate study note');
}

// ── Gemini non-streaming (topics only) ───────────────────────────────────────
async function callGemini(key: string, prompt: string, system: string, maxTokens: number): Promise<string> {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${key}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens, temperature: 0.1 } }) }
  );
  if (!r.ok) throw new Error(`Gemini ${r.status}`);
  return (await r.json())?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

async function extractTopics(key: string, courseId: string, note: string, generatedAt: string, sb: ReturnType<typeof createClient>): Promise<boolean> {
  try {
    const raw = await callGemini(key,
      `Extract main topics from this study note. Return ONLY a raw JSON array:\n[{"name":"Topic Name","slug":"topic-name","description":"One sentence.","order":1,"source_section":"Heading"}]\n5-15 topics. URL-safe slugs.\n\n${note.slice(0, 6000)}`,
      'Return only a valid JSON array. No markdown.',
      600
    );
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return false;
    const topics = JSON.parse(match[0]) as { name: string; slug: string; description: string; order: number; source_section: string }[];
    if (!Array.isArray(topics) || !topics.length) return false;
    const { error } = await sb.from('course_topics').upsert(
      topics.map(t => ({ course_id: courseId, name: t.name?.trim() || 'Topic', slug: t.slug?.trim() || slugify(t.name || 'topic'), description: t.description?.trim() || null, topic_order: t.order || 0, source_section: t.source_section?.trim() || null, extracted_at: generatedAt })),
      { onConflict: 'course_id,slug' }
    );
    return !error;
  } catch { return false; }
}

// ── SSE helper ────────────────────────────────────────────────────────────────
const enc = new TextEncoder();
const sse = (data: unknown) => enc.encode(`data: ${JSON.stringify(data)}\n\n`);

// Separator used in incremental mode between existing and new content
const SECTION_SEPARATOR = (date: string, titles: string[]) =>
  `\n\n${'═'.repeat(72)}\nSUPPLEMENTARY CONTENT — Updated ${date}\nNew material from: ${titles.join(', ')}\n${'═'.repeat(72)}\n\n`;

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Auth: admin only
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    const { data: caller } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
    if (caller?.tier !== 'admin') return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: cors });

    const {
      courseId,
      courseTitle,
      courseCode,
      courseDescription,
      mode = 'full',
      newContribIds = [],
      existingNote = '',
      existingContribIds = [],
    } = await req.json();

    if (!courseId) return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });

    const isIncremental = mode === 'incremental' && newContribIds.length > 0;

    // ── Fetch contributions ───────────────────────────────────────────────────
    let query = sb.from('contributions')
      .select('id, title, raw_extractions, extraction_status, content, contribution_type')
      .eq('course_id', courseId)
      .eq('status', 'admin_approved');

    if (isIncremental) {
      query = query.in('id', newContribIds);
    }

    const { data: contribs, error: fetchErr } = await query;
    if (fetchErr) throw new Error(`Fetch failed: ${fetchErr.message}`);
    if (!contribs?.length) return new Response(JSON.stringify({ error: 'No contributions found.' }), { status: 400, headers: cors });

    // ── Single study_note shortcut ─────────────────────────────────────────
    // If there is exactly ONE approved contribution and it is typed as a
    // study_note, use its content directly — no AI generation needed.
    // This avoids the "summary of a summary" quality loss entirely.
    if (!isIncremental && contribs.length === 1 && contribs[0].contribution_type === 'study_note') {
      const directContent = (contribs[0].raw_extractions as string) || (contribs[0].content as string) || '';
      if (directContent.trim()) {
        const generatedAt = new Date().toISOString();
        const { error: saveErr } = await sb.from('study_notes').upsert(
          { course_id: courseId, content: directContent, generated_at: generatedAt, updated_at: generatedAt, included_contribution_ids: [contribs[0].id] },
          { onConflict: 'course_id' }
        );
        if (saveErr) console.error('[gen-note] save error:', saveErr.message);
        await extractTopics(KEY, courseId, directContent, generatedAt, sb);

        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'token', text: directContent })}\n\n`));
            controller.enqueue(enc.encode(`data: ${JSON.stringify({ type: 'done', generatedAt, topicsExtracted: true, warnings: ['Used study guide directly — no generation needed'], includedContribIds: [contribs[0].id] })}\n\n`));
            controller.close();
          },
        });
        return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
      }
    }

    const ready      = contribs.filter(c => c.extraction_status === 'complete' && c.raw_extractions);
    const inProgress = contribs.filter(c => c.extraction_status === 'in_progress');
    const legacy     = contribs.filter(c => !c.extraction_status && !c.raw_extractions);
    const warnings: string[] = [];
    if (inProgress.length) warnings.push(`${inProgress.length} contribution(s) still extracting: ${inProgress.map(c => c.title).join(', ')}`);
    if (legacy.length)     warnings.push(`${legacy.length} legacy contribution(s) used raw content: ${legacy.map(c => c.title).join(', ')}`);

    const usable = [
      ...ready.map(c => ({ id: c.id as string, title: c.title as string, text: c.raw_extractions as string, type: c.contribution_type as string })),
      ...legacy.map(c => ({ id: c.id as string, title: c.title as string, text: (c as Record<string, unknown>).content as string ?? '', type: c.contribution_type as string })),
      ...inProgress.map(c => ({ id: c.id as string, title: c.title as string, text: (c.raw_extractions as string) || ((c as Record<string, unknown>).content as string) || '', type: c.contribution_type as string })),
    ].filter(c => c.text?.trim());

    if (!usable.length) return new Response(JSON.stringify({ error: 'No usable content.' }), { status: 400, headers: cors });

    const hasPastQuestions = usable.some(c => c.type === 'exam_past_questions');
    const hasSingleStudyNote = !isIncremental && usable.length === 1 && usable[0].type === 'study_note';

    const allExtractions = usable
      .map(c => `=== ${c.type?.toUpperCase()?.replace(/_/g, ' ') ?? 'CONTRIBUTION'}: ${c.title} ===\n${c.text}`)
      .join('\n\n' + '='.repeat(60) + '\n\n')
      .slice(0, isIncremental ? 40_000 : 120_000);

    // All IDs that will be in the final note
    const allIncludedIds = isIncremental
      ? [...new Set([...existingContribIds, ...usable.map(c => c.id)])]
      : usable.map(c => c.id);

    // ── Stream response ───────────────────────────────────────────────────────
    const stream = new ReadableStream({
      async start(controller) {
        try {
          let deltaNote = '';

          // For incremental: first send a header event so client can show progress
          if (isIncremental) {
            // Incremental mode: client already has existingNote — just stream the delta tokens
          }

          // Stream Gemini tokens
          for await (const token of streamSynthesis(KEY, courseCode, courseTitle, courseDescription || '', allExtractions, isIncremental, hasPastQuestions, hasSingleStudyNote)) {
            deltaNote += token;
            controller.enqueue(sse({ type: 'token', text: token }));
          }

          if (!deltaNote.trim()) throw new Error('Gemini returned an empty note');

          const generatedAt = new Date().toISOString();
          const displayDate = new Date(generatedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });

          // Build the final note to save
          let finalNote: string;
          if (isIncremental && existingNote.trim()) {
            const separator = SECTION_SEPARATOR(displayDate, usable.map(c => c.title));
            finalNote = existingNote + separator + deltaNote;
          } else {
            finalNote = deltaNote;
          }

          // Save to DB with included IDs
          const { error: saveErr } = await sb.from('study_notes').upsert(
            {
              course_id: courseId,
              content: finalNote,
              generated_at: generatedAt,
              updated_at: generatedAt,
              included_contribution_ids: allIncludedIds,
            },
            { onConflict: 'course_id' }
          );
          if (saveErr) console.error('[gen-note] save error:', saveErr.message);

          // Extract topics from the full note
          const topicsExtracted = finalNote.length > 100
            ? await extractTopics(KEY, courseId, finalNote, generatedAt, sb)
            : false;

          controller.enqueue(sse({
            type: 'done',
            generatedAt,
            topicsExtracted,
            warnings,
            includedContribIds: allIncludedIds,
            // finalNote intentionally omitted — client reconstructs it from streamed tokens // only send back for incremental (client needs full note)
          }));
        } catch (e) {
          console.error('[gen-note] stream error:', e);
          try { controller.enqueue(sse({ type: 'error', message: (e as Error).message })); } catch { /* ignore */ }
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    });

  } catch (e) {
    console.error('[gen-note] fatal:', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: cors });
  }
});
