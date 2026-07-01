// supabase/functions/extract-topics/index.ts
// Re-extracts course topics from an existing study note.
// Called from AdminDashboard when topics are missing or stale.
//
// Fallback chain (mirrors gemini-proxy):
//   1. Google  gemma-4-31b-it          — 1,500/day, best quality
//   2. Google  gemini-3.1-flash-lite   — 500/day,   fast + reliable
//   3. Groq    openai/gpt-oss-120b — 8K TPM free tier (post Groq deprecation 2026-06-17)
//   4. Groq    openai/gpt-oss-20b      — emergency, 8K TPM
//
// Each provider runs for its full allowed time with no artificial timeout.
// If a provider throws or returns empty, the next one is tried automatically.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function slugify(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim();
}

// Extract ALL-CAPS / numbered heading lines from the note so the model sees
// the full chapter structure rather than a blind character slice.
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

// ── Provider: Google Gemini REST ──────────────────────────────────────────────
function parseGeminiKeys(): string[] {
  // All keys (including the original) live in GEMINI_API_KEYS as a comma-separated list.
  // Set this in Supabase Edge Function secrets — never in Vercel (frontend never calls Gemini directly).
  return (Deno.env.get('GEMINI_API_KEYS') ?? '')
    .split(',').map(k => k.trim()).filter(Boolean);
}

async function callGoogle(
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
): Promise<string> {
  const keys = parseGeminiKeys();
  if (!keys.length) throw new Error('No Gemini API keys configured');

  for (const key of keys) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { maxOutputTokens: maxTokens, temperature: 0.1 },
          }),
        }
      );
      if (r.status === 429) { console.warn(`[extract-topics] ${modelId} rate-limited on key …${key.slice(-4)}, trying next key`); continue; }
      if (!r.ok) throw new Error(`Google/${modelId} HTTP ${r.status}: ${await r.text()}`);
      const d = await r.json();
      const parts = d.candidates?.[0]?.content?.parts;
      if (!parts?.length) throw new Error(`Google/${modelId} returned no content`);
      const target = parts.find((p: Record<string, unknown>) => p.text && !p.thought) ?? parts[parts.length - 1];
      const text = target?.text as string | undefined;
      if (!text?.trim()) throw new Error(`Google/${modelId} empty text`);
      return text;
    } catch (e) {
      const msg = String((e as Error)?.message ?? '');
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) { continue; }
      throw e; // non-rate-limit error: propagate immediately
    }
  }
  throw new Error(`Google/${modelId}: all keys exhausted`);
}

// ── Provider: Groq (OpenAI-compatible) ───────────────────────────────────────
async function callGroq(
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
): Promise<string> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new Error('GROQ_API_KEY not set');

  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: modelId,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: maxTokens,
      temperature: 0.1,
    }),
  });

  if (!r.ok) throw new Error(`Groq/${modelId} HTTP ${r.status}: ${await r.text()}`);
  const d = await r.json();
  const text = d.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error(`Groq/${modelId} empty response`);
  return text;
}

// ── Fallback chain ────────────────────────────────────────────────────────────
// Tries each provider in order. If one fails for any reason (network error,
// quota exceeded, empty response, bad JSON), logs the error and moves on.
// No artificial timeout — each provider gets the full remaining execution time.
const PROVIDERS: Array<{
  name: string;
  call: (sys: string, usr: string, maxTok: number) => Promise<string>;
}> = [
  {
    name: 'Google gemma-4-31b-it',
    call: (s, u, m) => callGoogle('gemma-4-31b-it', s, u, m),
  },
  {
    name: 'Google gemini-3.1-flash-lite',
    call: (s, u, m) => callGoogle('gemini-3.1-flash-lite', s, u, m),
  },
  {
    name: 'Groq openai/gpt-oss-120b',
    call: (s, u, m) => callGroq('openai/gpt-oss-120b', s, u, m),
  },
  {
    name: 'Groq openai/gpt-oss-20b',
    call: (s, u, m) => callGroq('openai/gpt-oss-20b', s, u, m),
  },
];

async function generateWithFallback(
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 800,
): Promise<{ text: string; provider: string }> {
  const errors: string[] = [];

  for (const provider of PROVIDERS) {
    try {
      console.log(`[extract-topics] Trying ${provider.name}…`);
      const text = await provider.call(systemPrompt, userPrompt, maxTokens);
      console.log(`[extract-topics] ${provider.name} succeeded`);
      return { text, provider: provider.name };
    } catch (e) {
      const msg = (e as Error).message;
      console.warn(`[extract-topics] ${provider.name} failed: ${msg}`);
      errors.push(`${provider.name}: ${msg}`);
      // Continue to next provider automatically
    }
  }

  throw new Error(`All providers exhausted — ${errors.join(' | ')}`);
}

// ── Edge Function handler ─────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Admin-only
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer '))
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });

    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user)
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });

    const { data: caller } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
    if (caller?.tier !== 'admin')
      return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: cors });

    const { courseId } = await req.json();
    if (!courseId)
      return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });

    // Fetch the existing study note
    const { data: noteRow, error: noteErr } = await sb
      .from('study_notes')
      .select('content, generated_at')
      .eq('course_id', courseId)
      .maybeSingle();

    if (noteErr || !noteRow?.content)
      return new Response(
        JSON.stringify({ error: 'No study note found for this course. Generate one first.' }),
        { status: 404, headers: cors }
      );

    const note = noteRow.content as string;

    // Build heading-only context; fall back to first 4000 chars if headings sparse
    const structure = extractHeadings(note);
    const context = structure.trim().length > 100 ? structure : note.slice(0, 4000);

    const SYSTEM = 'Return only a valid JSON array. No markdown, no fences, no explanation.';
    const PROMPT = `Extract the main study topics from this course outline/structure. Return ONLY a raw JSON array:
[{"name":"<Real Topic Title>","slug":"<real-topic-slug>","description":"<One exam-focused sentence.>","order":1,"source_section":"<Exact heading from outline>"}]

Rules:
- 5-20 topics covering ALL chapters, not just the first one
- slug must be URL-safe (lowercase, hyphens only)
- source_section must be the exact heading text as it appears in the outline
- description is one exam-focused sentence

OUTLINE:
${context}`;

    // Run the fallback chain — no timeout, no AbortController
    const { text: raw, provider } = await generateWithFallback(SYSTEM, PROMPT, 2048);

    // Parse JSON — with truncation repair.
    // When maxTokens is hit mid-array, the closing ] is missing. Repair by
    // finding the last complete object and closing the array there.
    function repairJsonArray(text: string): unknown[] {
      const stripped = text.replace(/```json\s*|\s*```/g, '').trim();

      // 1. Try greedy match as-is (handles valid + fenced responses)
      const m = stripped.match(/\[[\s\S]*\]/);
      if (m) { try { return JSON.parse(m[0]); } catch { /* fall through */ } }

      // 2. Source may be truncated — find last complete object  (},  pattern)
      const src = m?.[0] ?? stripped;
      const lastComma = src.lastIndexOf('},');
      if (lastComma !== -1) {
        try { return JSON.parse(src.slice(0, lastComma + 1) + ']'); } catch { /* try next */ }
      }

      // 3. Last-resort: close array after last }
      const lastBrace = src.lastIndexOf('}');
      if (lastBrace !== -1) {
        try { return JSON.parse(src.slice(0, lastBrace + 1) + ']'); } catch { /* give up */ }
      }
      return [];
    }

    const topics = repairJsonArray(raw) as {
      name: string; slug: string; description: string; order: number; source_section: string;
    }[];

    if (!Array.isArray(topics) || !topics.length)
      return new Response(
        JSON.stringify({ error: 'No topics parsed from model response', raw: raw.slice(0, 400), provider }),
        { status: 500, headers: cors }
      );

    // Replace stale topics atomically
    await sb.from('course_topics').delete().eq('course_id', courseId);

    // Strip any rows where the AI echoed the example template instead of real data
    const PLACEHOLDER_NAMES = new Set(['topic name', 'topic', 'untitled', '<real topic title>']);
    const PLACEHOLDER_SLUGS = new Set(['topic-name', 'topic', 'untitled', 'real-topic-slug']);
    const validTopics = topics.filter(t => {
      const n = (t.name ?? '').trim().toLowerCase();
      const s = (t.slug ?? '').trim().toLowerCase();
      return n.length > 2 && !PLACEHOLDER_NAMES.has(n) && !PLACEHOLDER_SLUGS.has(s);
    });

    if (!validTopics.length)
      return new Response(
        JSON.stringify({ error: 'All parsed topics were placeholder values — model returned the example instead of real data', raw: raw.slice(0, 400), provider }),
        { status: 500, headers: cors }
      );

    const { error: insertErr } = await sb.from('course_topics').insert(
      validTopics.map(t => ({
        course_id:      courseId,
        name:           t.name?.trim(),
        slug:           t.slug?.trim()         || slugify(t.name || 'topic'),
        description:    t.description?.trim()  || null,
        topic_order:    t.order                || 0,
        source_section: t.source_section?.trim() || null,
        extracted_at:   new Date().toISOString(),
      }))
    );

    if (insertErr) throw new Error(`DB insert failed: ${insertErr.message}`);

    return new Response(
      JSON.stringify({ success: true, count: validTopics.length, provider, topics }),
      { headers: { ...cors, 'Content-Type': 'application/json' } }
    );

  } catch (e) {
    console.error('[extract-topics] fatal:', e);
    return new Response(
      JSON.stringify({ error: (e as Error).message }),
      { status: 500, headers: cors }
    );
  }
});
