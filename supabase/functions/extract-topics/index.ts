// supabase/functions/extract-topics/index.ts
// Re-extracts course topics from an existing study note.
// Called from AdminDashboard when topics are missing or stale.
// Lightweight — no study note regeneration, just a single Gemini call.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function slugify(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim();
}

// Pull heading lines from the full note so Gemini sees the whole structure,
// not just the first N characters.
function extractHeadings(note: string): string {
  const headings: string[] = [];
  for (const line of note.split('\n')) {
    const t = line.trim();
    if (!t || t.length < 3) continue;
    if (
      /^[A-Z][A-Z0-9\s\-\/:(),]{8,}$/.test(t) ||
      /^\d+\.\d*\s+[A-Z]/.test(t) ||
      /^(?:CHAPTER|Chapter)\s+\d+/i.test(t) ||
      /^EXAM TIP/i.test(t)
    ) headings.push(t);
  }
  return headings.join('\n').slice(0, 4000);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Admin-only
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    const { data: caller } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
    if (caller?.tier !== 'admin') return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: cors });

    const { courseId } = await req.json();
    if (!courseId) return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });

    // Fetch the existing study note
    const { data: noteRow, error: noteErr } = await sb
      .from('study_notes')
      .select('content, generated_at')
      .eq('course_id', courseId)
      .maybeSingle();
    if (noteErr || !noteRow?.content) {
      return new Response(JSON.stringify({ error: 'No study note found for this course. Generate one first.' }), { status: 404, headers: cors });
    }

    const note = noteRow.content as string;
    const generatedAt = noteRow.generated_at as string ?? new Date().toISOString();

    // Build heading-only context
    const structure = extractHeadings(note);
    const context = structure.trim().length > 100 ? structure : note.slice(0, 4000);

    // Call Gemini — gemma-4-31b-it primary (1500/day), gemini-3.1-flash-lite fallback (500/day)
    const TOPIC_MODELS = ['gemma-4-31b-it', 'gemini-3.1-flash-lite'];
    const PROMPT = `Extract the main study topics from this course outline/structure. Return ONLY a raw JSON array:\n[{"name":"Topic Name","slug":"topic-name","description":"One sentence.","order":1,"source_section":"Exact heading from outline"}]\n\nRules:\n- 5-20 topics covering ALL chapters, not just the first one\n- slug must be URL-safe (lowercase, hyphens only)\n- source_section must be the exact heading text as it appears in the outline\n- description is one exam-focused sentence\n\nOUTLINE:\n${context}`;

    let raw = '';
    for (const modelId of TOPIC_MODELS) {
      try {
        // 18 s timeout — Supabase Edge Functions have a hard limit and Gemini
        // sometimes hangs on quota exhaustion without returning an error.
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 18_000);
        let r: Response;
        try {
          r = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${KEY}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                system_instruction: { parts: [{ text: 'Return only a valid JSON array. No markdown, no fences, no explanation.' }] },
                contents: [{ role: 'user', parts: [{ text: PROMPT }] }],
                generationConfig: { maxOutputTokens: 800, temperature: 0.1 },
              }),
              signal: ctrl.signal,
            }
          );
        } finally {
          clearTimeout(timer);
        }
        if (!r.ok) { console.warn(`[extract-topics] ${modelId} HTTP ${r.status}`); continue; }
        raw = (await r.json())?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        if (raw) break;
      } catch (e) {
        const msg = (e as Error).message;
        console.warn(`[extract-topics] ${modelId} threw: ${msg}`);
        if (msg.includes('aborted') || msg.includes('AbortError')) {
          console.warn(`[extract-topics] ${modelId} timed out after 18s — trying next model`);
        }
      }
    }
    if (!raw) throw new Error('All models returned empty — check API quotas');

    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return new Response(JSON.stringify({ error: 'Gemini returned no JSON', raw }), { status: 500, headers: cors });

    const topics = JSON.parse(match[0]) as { name: string; slug: string; description: string; order: number; source_section: string }[];
    if (!Array.isArray(topics) || !topics.length) {
      return new Response(JSON.stringify({ error: 'No topics parsed from Gemini response' }), { status: 500, headers: cors });
    }

    // Delete stale topics for this course before upserting fresh ones
    await sb.from('course_topics').delete().eq('course_id', courseId);

    const { error: upsertErr } = await sb.from('course_topics').insert(
      topics.map(t => ({
        course_id: courseId,
        name: t.name?.trim() || 'Topic',
        slug: t.slug?.trim() || slugify(t.name || 'topic'),
        description: t.description?.trim() || null,
        topic_order: t.order || 0,
        source_section: t.source_section?.trim() || null,
        extracted_at: new Date().toISOString(),
      }))
    );
    if (upsertErr) throw new Error(`DB insert failed: ${upsertErr.message}`);

    return new Response(JSON.stringify({ success: true, count: topics.length, topics }), { headers: { ...cors, 'Content-Type': 'application/json' } });

  } catch (e) {
    console.error('[extract-topics] fatal:', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: cors });
  }
});
