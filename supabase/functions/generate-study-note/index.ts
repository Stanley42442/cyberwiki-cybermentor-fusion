// supabase/functions/generate-study-note/index.ts
// Streams Gemini tokens back to the client as SSE so the browser never times out.
// Uses ReadableStream with start(controller) — the correct Supabase/Deno pattern.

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
  allExtractions: string
): AsyncGenerator<string> {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:streamGenerateContent?key=${key}&alt=sse`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: 'You are a world-class academic textbook author writing for Nigerian university students preparing for high-stakes exams. Your writing is clear, thorough, and exam-focused.' }] },
        contents: [{ role: 'user', parts: [{ text:
`Write a comprehensive, textbook-quality study note for "${courseCode} — ${courseTitle}" at UNIPORT, Nigeria.

Course Description: ${courseDescription || 'Not provided'}

EXTRACTED CONCEPTS FROM ALL CONTRIBUTIONS:
${allExtractions}

WRITING REQUIREMENTS:
1. Cover EVERY topic. Do not drop anything.
2. Use ALL CAPS for main section headings.
3. Use numbered sub-sections (1.1, 1.2 etc.)
4. Define every technical term when first introduced.
5. Give a real-world Nigerian example for every major concept.
6. Add an EXAM TIP at the end of each major section.
7. End with a KEY POINTS SUMMARY bullet list.
8. No markdown symbols (#, **, *). Plain text only.
9. Formal academic English. A student must be able to pass from this alone.

Write the complete study note now:` }] }],
        generationConfig: { maxOutputTokens: 8192, temperature: 0.7 },
      }),
    }
  );
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${await r.text()}`);
  if (!r.body) throw new Error('Gemini returned no stream');

  const reader = r.body.getReader();
  const decoder = new TextDecoder();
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
          if (text) yield text;
        } catch { /* skip malformed line */ }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ── Gemini non-streaming (topics only) ───────────────────────────────────────
async function callGemini(key: string, prompt: string, system: string, maxTokens: number): Promise<string> {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${key}`,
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

    const { courseId, courseTitle, courseCode, courseDescription } = await req.json();
    if (!courseId) return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });

    const { data: contribs, error: fetchErr } = await sb
      .from('contributions').select('id, title, raw_extractions, extraction_status')
      .eq('course_id', courseId).eq('status', 'admin_approved');
    if (fetchErr) throw new Error(`Fetch failed: ${fetchErr.message}`);
    if (!contribs?.length) return new Response(JSON.stringify({ error: 'No approved contributions.' }), { status: 400, headers: cors });

    const ready      = contribs.filter(c => c.extraction_status === 'complete' && c.raw_extractions);
    const inProgress = contribs.filter(c => c.extraction_status === 'in_progress');
    const legacy     = contribs.filter(c => !c.extraction_status && !c.raw_extractions);
    const warnings: string[] = [];
    if (inProgress.length) warnings.push(`${inProgress.length} contribution(s) still extracting: ${inProgress.map(c => c.title).join(', ')}`);
    if (legacy.length)     warnings.push(`${legacy.length} legacy contribution(s) used raw content: ${legacy.map(c => c.title).join(', ')}`);

    const usable = [
      ...ready.map(c => ({ title: c.title, text: c.raw_extractions as string })),
      ...legacy.map(c => ({ title: c.title, text: (c as Record<string, unknown>).content as string ?? '' })),
      ...inProgress.map(c => ({ title: c.title, text: (c.raw_extractions as string) || ((c as Record<string, unknown>).content as string) || '' })),
    ].filter(c => c.text?.trim());

    if (!usable.length) return new Response(JSON.stringify({ error: 'No usable content.' }), { status: 400, headers: cors });

    const allExtractions = usable
      .map(c => `=== CONTRIBUTION: ${c.title} ===\n${c.text}`)
      .join('\n\n' + '='.repeat(60) + '\n\n')
      .slice(0, 120_000);

    // ── Stream response — ReadableStream with start(controller) ───────────────
    // This is the correct Deno/Supabase pattern. The runtime keeps the function
    // alive until controller.close() is called.
    const stream = new ReadableStream({
      async start(controller) {
        try {
          let studyNote = '';

          // Stream Gemini tokens to client in real time
          for await (const token of streamSynthesis(KEY, courseCode, courseTitle, courseDescription || '', allExtractions)) {
            studyNote += token;
            controller.enqueue(sse({ type: 'token', text: token }));
          }

          if (!studyNote.trim()) throw new Error('Gemini returned an empty note');

          const generatedAt = new Date().toISOString();

          // Save to DB
          const { error: saveErr } = await sb.from('study_notes').upsert(
            { course_id: courseId, content: studyNote, generated_at: generatedAt, updated_at: generatedAt },
            { onConflict: 'course_id' }
          );
          if (saveErr) console.error('[gen-note] save error:', saveErr.message);

          // Extract topics
          const topicsExtracted = studyNote.length > 100
            ? await extractTopics(KEY, courseId, studyNote, generatedAt, sb)
            : false;

          // Final metadata event
          controller.enqueue(sse({ type: 'done', generatedAt, topicsExtracted, warnings }));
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
