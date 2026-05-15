// supabase/functions/generate-study-note/index.ts
//
// Streams the Gemini synthesis response back to the client as Server-Sent Events
// so the browser receives the first token within seconds instead of waiting up
// to 90s for the full note — fixing the "NetworkError after 90179ms" timeout.
//
// Flow:
//   1. Auth + fetch approved contributions (same as before)
//   2. Open an SSE stream to the client
//   3. Call Gemini streamGenerateContent — pipe tokens → client in real time
//   4. After stream ends: save note to DB, extract topics, send final metadata event
//   5. Close stream
//
// Client reads events:
//   { type: 'token',    text: '...' }          — append to displayed note
//   { type: 'done',     generatedAt, warnings, topicsExtracted }  — finished
//   { type: 'error',    message: '...' }        — something went wrong

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function slugify(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim();
}

// ── Gemini streaming synthesis ────────────────────────────────────────────────
async function* streamSynthesis(
  key: string,
  courseCode: string,
  courseTitle: string,
  courseDescription: string,
  allExtractions: string
): AsyncGenerator<string> {
  const prompt = `Write a comprehensive, textbook-quality study note for "${courseCode} — ${courseTitle}" at the University of Port Harcourt (UNIPORT), Nigeria.

Course Description: ${courseDescription || 'Not provided'}

Below are structured concept extractions from every page and chapter of every approved student contribution. Merge all of this into one authoritative, well-organised academic document covering EVERY topic present. Do not drop anything.

EXTRACTED CONCEPTS FROM ALL CONTRIBUTIONS:
${allExtractions}

WRITING REQUIREMENTS:
1. Cover EVERY topic and concept found above. Do not drop anything.
2. Use ALL CAPS for main section headings (e.g. INTRODUCTION TO CRYPTOGRAPHY).
3. Use numbered sub-sections (1.1, 1.2 etc.) for sub-topics.
4. Define every technical term clearly when first introduced.
5. For every major concept, provide a real-world Nigerian example (UNIPORT, banks, government offices, markets etc.).
6. Add an EXAM TIP at the end of each major section — what examiners typically ask and how to answer well.
7. End with a KEY POINTS SUMMARY bullet list covering the entire document.
8. Do NOT use markdown symbols like #, **, or *. Plain text only.
9. Write in formal academic English. A student should be able to pass the exam from this document alone.

Write the complete study note now:`;

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:streamGenerateContent?key=${key}&alt=sse`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: 'You are a world-class academic textbook author writing for Nigerian university students preparing for high-stakes exams. Your writing is clear, thorough, and exam-focused.' }],
        },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 8192, temperature: 0.7 },
      }),
    }
  );

  if (!r.ok) throw new Error(`Gemini stream ${r.status}: ${await r.text()}`);
  if (!r.body) throw new Error('Gemini returned no stream body');

  const reader = r.body.getReader();
  const decoder = new TextDecoder();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const data = JSON.parse(raw);
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) yield text;
        } catch { /* skip malformed SSE line */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ── Gemini non-streaming (topics only — small, fast) ─────────────────────────
async function callGemini(key: string, prompt: string, systemText: string, maxTokens: number): Promise<string> {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${key}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemText }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens, temperature: 0.1 },
      }),
    }
  );
  if (!r.ok) throw new Error(`Gemini ${r.status}`);
  const d = await r.json();
  return d.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

// ── Extract sidebar topics ────────────────────────────────────────────────────
async function extractTopics(
  key: string,
  courseId: string,
  studyNote: string,
  generatedAt: string,
  sb: ReturnType<typeof createClient>
): Promise<boolean> {
  try {
    const raw = await callGemini(
      key,
      `Extract the main topics from this study note. Return ONLY a raw JSON array (no markdown, no code fences):
[{"name":"Topic Name","slug":"topic-name","description":"One exam-focused sentence.","order":1,"source_section":"Exact heading from note"}]

Rules: 5-15 topics, proper case names, URL-safe slugs, order from 1.

Study Note (first 6000 chars):
${studyNote.slice(0, 6000)}`,
      'You extract topics from study notes. Return only a valid JSON array. No markdown. No commentary.',
      600
    );

    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) throw new Error('No JSON array');
    const topics = JSON.parse(match[0]) as {
      name: string; slug: string; description: string; order: number; source_section: string;
    }[];
    if (!Array.isArray(topics) || !topics.length) throw new Error('Empty array');

    const rows = topics.map(t => ({
      course_id: courseId,
      name: t.name?.trim() || 'Unnamed Topic',
      slug: t.slug?.trim() || slugify(t.name || 'unnamed'),
      description: t.description?.trim() || null,
      topic_order: t.order || 0,
      source_section: t.source_section?.trim() || null,
      extracted_at: generatedAt,
    }));

    const { error } = await sb.from('course_topics').upsert(rows, { onConflict: 'course_id,slug' });
    if (error) { console.error('[gen-note] topic upsert:', error.message); return false; }
    return true;
  } catch (e) {
    console.error('[gen-note] topic extraction (non-fatal):', e);
    return false;
  }
}

// ── SSE helpers ───────────────────────────────────────────────────────────────
function sseEvent(data: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);
}

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Auth: admin only
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer '))
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });

    const { data: { user }, error: authErr } = await sb.auth.getUser(authHeader.replace('Bearer ', ''));
    if (authErr || !user)
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });

    const { data: caller } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
    if (caller?.tier !== 'admin')
      return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: cors });

    const { courseId, courseTitle, courseCode, courseDescription } = await req.json();
    if (!courseId)
      return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });

    // Fetch approved contributions
    const { data: contribs, error: fetchErr } = await sb
      .from('contributions')
      .select('id, title, raw_extractions, extraction_status')
      .eq('course_id', courseId)
      .eq('status', 'admin_approved');

    if (fetchErr) throw new Error(`Fetch failed: ${fetchErr.message}`);
    if (!contribs?.length)
      return new Response(JSON.stringify({ error: 'No approved contributions.' }), { status: 400, headers: cors });

    const ready      = contribs.filter(c => c.extraction_status === 'complete' && c.raw_extractions);
    const inProgress = contribs.filter(c => c.extraction_status === 'in_progress');
    const legacy     = contribs.filter(c => !c.extraction_status && !c.raw_extractions);

    const warnings: string[] = [];
    if (inProgress.length > 0)
      warnings.push(`${inProgress.length} contribution(s) still extracting — regenerate after: ${inProgress.map(c => c.title).join(', ')}`);
    if (legacy.length > 0)
      warnings.push(`${legacy.length} legacy contribution(s) used raw content (approve again to enable full extraction): ${legacy.map(c => c.title).join(', ')}`);

    const usable = [
      ...ready.map(c => ({ title: c.title, text: c.raw_extractions as string })),
      ...legacy.map(c => ({ title: c.title, text: (c as Record<string,unknown>).content as string ?? '' })),
      ...inProgress.map(c => ({ title: c.title, text: (c.raw_extractions as string) || ((c as Record<string,unknown>).content as string) || '' })),
    ].filter(c => c.text?.trim().length > 0);

    if (!usable.length)
      return new Response(JSON.stringify({ error: 'No usable content in any contribution.' }), { status: 400, headers: cors });

    const allExtractions = usable
      .map(c => `=== CONTRIBUTION: ${c.title} ===\n${c.text}`)
      .join('\n\n' + '='.repeat(60) + '\n\n')
      .slice(0, 120_000); // cap to stay within Gemini context

    // ── Open SSE stream to client ────────────────────────────────────────────
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writer = writable.getWriter();

    const streamResponse = new Response(readable, {
      headers: {
        ...cors,
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no',
      },
    });

    // Run the synthesis + save in the background so we can return the stream
    // response immediately (EdgeRuntime.waitUntil keeps the process alive)
    const work = async () => {
      try {
        let studyNote = '';

        // Stream Gemini tokens → client
        for await (const token of streamSynthesis(KEY, courseCode, courseTitle, courseDescription || '', allExtractions)) {
          studyNote += token;
          await writer.write(sseEvent({ type: 'token', text: token }));
        }

        if (!studyNote.trim()) throw new Error('Gemini returned empty note');

        const generatedAt = new Date().toISOString();

        // Save note to DB
        const { error: saveErr } = await sb.from('study_notes').upsert(
          { course_id: courseId, content: studyNote, generated_at: generatedAt, updated_at: generatedAt },
          { onConflict: 'course_id' }
        );
        if (saveErr) console.error('[gen-note] save error:', saveErr.message);

        // Extract topics
        let topicsExtracted = false;
        if (studyNote.length > 100) {
          topicsExtracted = await extractTopics(KEY, courseId, studyNote, generatedAt, sb);
        }

        // Send final metadata event
        await writer.write(sseEvent({ type: 'done', generatedAt, topicsExtracted, warnings }));
      } catch (e) {
        console.error('[gen-note] stream error:', e);
        try {
          await writer.write(sseEvent({ type: 'error', message: (e as Error).message }));
        } catch { /* stream may already be closed */ }
      } finally {
        try { await writer.close(); } catch { /* ignore */ }
      }
    };

    // Keep the edge function alive until work completes
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime.waitUntil) {
      EdgeRuntime.waitUntil(work());
    } else {
      work(); // fallback: fire-and-forget (Deno will keep running)
    }

    return streamResponse;

  } catch (e) {
    console.error('[gen-note] fatal:', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500, headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }
});
