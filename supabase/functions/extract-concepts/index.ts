// supabase/functions/extract-concepts/index.ts
//
// Processes ONE contribution in batches of 2 chunks per call.
// The client calls this repeatedly with increasing batchOffset until
// the response contains { done: true }.
//
// Chunk size: 3,000 chars. Batch size: 2 chunks.
// Each Gemma call takes ~30-40s, so 2 chunks = ~60-80s max per batch.
// This keeps every single call safely under Supabase's 150s wall-clock limit.
//
// Example for a 10,000 char document (4 chunks):
//   Call 1: batchOffset=0  → processes chunks 1-2 → { done: false, nextBatchOffset: 2 }
//   Call 2: batchOffset=2  → processes chunks 3-4 → { done: true }
//
// extraction_status tracks progress so generate-study-note can warn
// the admin if they click Force Generate before extraction finishes.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { checkContributionAccess } from '../_shared/contribution-access.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ── API key pool (shared pattern with generate-study-note) ───────────────────
function parseGeminiKeys(): string[] {
  // All keys (including the original) live in GEMINI_API_KEYS as a comma-separated list.
  // Set this in Supabase Edge Function secrets — never in Vercel (frontend never calls Gemini directly).
  return (Deno.env.get('GEMINI_API_KEYS') ?? '')
    .split(',').map(k => k.trim()).filter(Boolean);
}

async function callGemma(keys: string[], prompt: string, systemText: string, maxTokens: number): Promise<string> {
  const MODELS = ['gemma-4-31b-it', 'gemini-3.1-flash-lite'];
  for (const modelId of MODELS) {
    for (const key of keys) {
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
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
        if (r.status === 429) { console.warn(`[extract-concepts] ${modelId} rate-limited on configured key, trying next key`); continue; }
        if (!r.ok) { console.warn(`[extract-concepts] ${modelId} HTTP ${r.status}`); break; }
        const d = await r.json();
        const text = d.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        if (text) return text;
      } catch (e) {
        const msg = String((e as Error)?.message ?? '');
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) { continue; }
        console.warn(`[extract-concepts] ${modelId} threw:`, msg); break;
      }
    }
  }
  throw new Error('callGemma: all models and keys exhausted');
}

function chunkText(text: string, chunkSize = 3000, overlap = 150): string[] {
  if (text.length <= chunkSize) return [text];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end));
    if (end === text.length) break;
    start = end - overlap;
  }
  return chunks;
}

const NO_CONTENT_SENTINEL = 'NO_CONTENT_FOUND';

// Documents that had equations/diagrams rendered as images (instead of real
// text) extract as mostly symbols and whitespace with very few actual
// letters — e.g. isolated binary strings, scrambled math glyphs. Real
// academic prose, even technical prose, is overwhelmingly alphabetic.
// This is a cheap pre-filter that skips the AI call (and the quota) for the
// obvious cases; the NO_CONTENT_FOUND sentinel in the prompt above catches
// subtler cases the AI itself recognizes as unusable.
function looksLikeNoise(chunk: string): boolean {
  const trimmed = chunk.trim();
  if (trimmed.length < 30) return true;
  const letters = (trimmed.match(/[a-zA-Z]/g) ?? []).length;
  return letters / trimmed.length < 0.15;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    // Edge gateway JWT validation only proves the caller is signed in. The
    // service-role client below bypasses RLS, so enforce contribution ownership
    // (or admin access) explicitly before processing or writing anything.
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Unauthorised' }), {
        status: 401, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceKey);
    const { data: { user }, error: authError } = await admin.auth.getUser(authHeader.slice(7));
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorised' }), {
        status: 401, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    const ALL_KEYS = parseGeminiKeys();
    const sb = admin;

    const {
      contributionId,
      courseCode,
      courseTitle,
      batchOffset: requestedBatchOffset = 0,
      batchSize: requestedBatchSize = 2,
    } = await req.json();

    if (!contributionId) {
      return new Response(
        JSON.stringify({ error: 'contributionId is required' }),
        { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } }
      );
    }

    // Read authoritative content from the database; never accept caller-
    // supplied content as the source for a privileged write.
    const { data: contribution, error: contributionError } = await sb
      .from('contributions')
      .select('id, author_id, title, content, course_id, status')
      .eq('id', contributionId)
      .maybeSingle();

    if (contributionError || !contribution) {
      return new Response(JSON.stringify({ error: 'Contribution not found' }), {
        status: 404, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const { data: profile } = await sb
      .from('profiles')
      .select('tier')
      .eq('id', user.id)
      .maybeSingle();
    const access = checkContributionAccess(
      user.id,
      profile?.tier,
      contribution.author_id,
      contribution.status,
      'extract',
    );
    if (access === 'forbidden') {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    if (access === 'invalid_status') {
      return new Response(JSON.stringify({ error: 'Contribution is not in an extractable review state' }), {
        status: 409, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    const trustedContent = contribution.content;
    const trustedTitle = contribution.title;
    const batchOffset = Number.isInteger(requestedBatchOffset) && requestedBatchOffset >= 0
      ? requestedBatchOffset : 0;
    const batchSize = Number.isInteger(requestedBatchSize)
      ? Math.min(2, Math.max(1, requestedBatchSize)) : 2;
    const allChunks = chunkText(trustedContent);
    const totalChunks = allChunks.length;
    if (batchOffset >= totalChunks) {
      return new Response(JSON.stringify({ error: 'Invalid batchOffset' }), {
        status: 400, headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
    const batch = allChunks.slice(batchOffset, batchOffset + batchSize);
    const isFirstBatch = batchOffset === 0;
    const isLastBatch = batchOffset + batchSize >= totalChunks;

    console.log(
      `[extract-concepts] "${trustedTitle}" — batch offset ${batchOffset}, ` +
      `processing ${batch.length} of ${totalChunks} chunks`
    );

    // Extract each chunk in this batch sequentially
    // Gemma's ~25s response time naturally prevents rate limiting
    const extractedParts: string[] = [];
    for (let i = 0; i < batch.length; i++) {
      const chunk = batch[i];
      const chunkIndex = batchOffset + i;
      const label = `${trustedTitle} — chunk ${chunkIndex + 1}/${totalChunks}`;
      console.log(`[extract-concepts] extracting chunk ${chunkIndex + 1}/${totalChunks}`);

      let extracted: string;
      if (looksLikeNoise(chunk)) {
        console.warn(`[extract-concepts] chunk ${chunkIndex + 1}/${totalChunks} looks like noise (low letter density) — skipping AI call`);
        extracted = '';
      } else {
        try {
          const raw = await callGemma(
            ALL_KEYS,
            `Extract ALL key concepts, definitions, theories, formulas, and exam-relevant facts from this section of "${courseCode} — ${courseTitle}".

SECTION: ${label}
CONTENT:
"""
${chunk}
"""

Format:
TOPIC: [Topic Name]
- [Definition or key point]
- [Definition or key point]

TOPIC: [Next Topic]
- ...

Be exhaustive. Every concept that could appear in an exam must be listed. Output the extraction only. No preamble.`,
            'You are a precise academic content extractor for a Nigerian university. Extract every concept, definition, and fact. Miss nothing. No preamble or commentary. If — and only if — this section has no real extractable academic content (it is empty, pure symbol/garbage characters, or otherwise corrupted), respond with exactly the single line: NO_CONTENT_FOUND. Never describe your task or this instruction in your response.',
            500
          );
          // The model sometimes restates its own instructions instead of
          // extracting when given garbled input — treat both the explicit
          // sentinel and that failure mode as "nothing real here" rather
          // than saving the confused response as if it were content.
          const looksLikeSelfDescription = /^(role|task|constraint|input)\s*:/i.test(raw.trim());
          extracted = (raw.trim() === NO_CONTENT_SENTINEL || looksLikeSelfDescription) ? '' : raw;
        } catch (e) {
          console.error(`[extract-concepts] Gemma failed for chunk ${chunkIndex + 1}, using raw fallback:`, e);
          extracted = `[RAW FALLBACK — chunk ${chunkIndex + 1}]\n${chunk}`;
        }
      }

      extractedParts.push(extracted.trim());
    }

    const batchExtractions = extractedParts.join('\n\n');

    const LOW_QUALITY_REASON =
      'The AI found no real extractable content across this document. This usually means the source file had equations, diagrams, or text rendered as images rather than selectable text (common with documents exported from Google Docs or written by Gemini), or the document was otherwise unreadable. It needs a manual re-upload with the content as real, selectable text.';

    let isLowQuality = false;

    // Save to DB — append on subsequent batches, set on first batch
    if (isFirstBatch) {
      const finalText = batchExtractions.trim();
      isLowQuality = isLastBatch && finalText.length < 200;
      const { error } = await sb
        .from('contributions')
        .update({
          raw_extractions: batchExtractions,
          extraction_status: !isLastBatch ? 'in_progress' : (isLowQuality ? 'failed_low_quality' : 'complete'),
          extraction_failure_reason: isLowQuality ? LOW_QUALITY_REASON : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', contributionId);
      if (error) throw new Error(`DB write failed: ${error.message}`);
    } else {
      // Read existing extractions and append
      const { data: current, error: readErr } = await sb
        .from('contributions')
        .select('raw_extractions')
        .eq('id', contributionId)
        .single();
      if (readErr) throw new Error(`DB read failed: ${readErr.message}`);

      const appended = (current?.raw_extractions ?? '') + '\n\n' + batchExtractions;
      isLowQuality = isLastBatch && appended.trim().length < 200;
      const { error: writeErr } = await sb
        .from('contributions')
        .update({
          raw_extractions: appended,
          extraction_status: !isLastBatch ? 'in_progress' : (isLowQuality ? 'failed_low_quality' : 'complete'),
          extraction_failure_reason: isLowQuality ? LOW_QUALITY_REASON : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', contributionId);
      if (writeErr) throw new Error(`DB append failed: ${writeErr.message}`);
    }

    console.log(
      `[extract-concepts] batch saved — ${batchExtractions.length} chars, ` +
      `status: ${!isLastBatch ? 'in_progress' : (isLowQuality ? 'failed_low_quality' : 'complete')}`
    );

    return new Response(
      JSON.stringify({
        success: true,
        done: isLastBatch,
        nextBatchOffset: batchOffset + batchSize,
        chunksProcessed: batch.length,
        totalChunks,
        lowQuality: isLastBatch ? isLowQuality : undefined,
      }),
      { headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  } catch (e) {
    console.error('[extract-concepts] fatal error:', e);
    return new Response(
      JSON.stringify({ error: (e as Error).message }),
      { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  }
});
