// supabase/functions/embed-and-chunk/index.ts
//
// Chunks a course's study note at ALL-CAPS heading boundaries (~1800 chars/chunk),
// embeds each chunk with Google gemini-embedding-001 (scaled to 768 dims), and stores the
// results in study_note_chunks for cosine similarity retrieval.
//
// Called:
//   - Automatically (background) by generate-study-note after saving a note
//   - Manually by admins via POST { courseId } with admin JWT or service role key

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// ── Chunker ───────────────────────────────────────────────────────────────────
// Splits plain-text study notes (ALL-CAPS heading format) into ~1800-char chunks.
// Each chunk preserves its nearest section heading for retrieval context.
function chunkNote(content: string, maxChars = 1800): Array<{ heading: string; content: string }> {
  const lines = content.split('\n');
  const chunks: Array<{ heading: string; content: string }> = [];
  let currentHeading = '';
  let currentLines: string[] = [];

  const flush = () => {
    const text = currentLines.join('\n').trim();
    if (text.length > 80) chunks.push({ heading: currentHeading, content: text });
    currentLines = [];
  };

  for (const line of lines) {
    const t = line.trim();

    // ALL-CAPS heading patterns used by generate-study-note:
    //   CHAPTER 1: TITLE IN CAPS
    //   1.1 SUBCHAPTER TITLE
    //   EXAM TIP: ...
    //   KEY POINTS SUMMARY
    //   SUPPLEMENTARY CONTENT — ...
    const isHeading =
      t.length > 5 && t.length < 140 &&
      (
        /^[A-Z][A-Z0-9\s\-\/:(),]{8,}$/.test(t) ||
        /^\d+\.\d+\s+[A-Z]/.test(t) ||
        /^(?:CHAPTER|EXAM TIP|KEY POINTS|SUPPLEMENTARY)/i.test(t)
      );

    if (isHeading) {
      flush();
      currentHeading = t;
    } else {
      currentLines.push(line);

      // Soft-split at paragraph boundary when approaching maxChars
      const joined = currentLines.join('\n');
      if (joined.length > maxChars) {
        const paraIdx = joined.lastIndexOf('\n\n', maxChars);
        if (paraIdx > 400) {
          chunks.push({ heading: currentHeading, content: joined.slice(0, paraIdx).trim() });
          currentLines = joined.slice(paraIdx + 2).split('\n');
        }
      }
    }
  }
  flush();
  return chunks;
}

// ── Embedding ─────────────────────────────────────────────────────────────────
async function embedText(text: string, apiKey: string): Promise<number[]> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'models/gemini-embedding-001',
        content: { parts: [{ text: text.slice(0, 8000) }] },
        outputDimensionality: 768, // Forces the new model to match our vector(768) database column
      }),
    }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Embed API ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  return data.embedding.values as number[];
}

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// ── Handler ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // ── Auth: accept service-role key (internal) OR admin JWT ─────────────────
    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), { status: 401, headers: cors });
    }

    let isServiceRole = false;
    try {
      // Decode the JWT payload (the segment between the two dots)
      const payloadBase64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const payloadJson = atob(payloadBase64);
      const payload = JSON.parse(payloadJson);
      
      // Supabase service role JWTs strictly contain "role": "service_role"
      if (payload.role === 'service_role') {
        isServiceRole = true;
      }
    } catch (e) {
      // If parsing fails (e.g., malformed token), gracefully fall through to standard user auth
    }

    if (!isServiceRole) {
      // Not a service-to-service call — verify it's an admin user
      const { data: { user }, error } = await sb.auth.getUser(token);
      if (error || !user) {
        return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
      }
      const { data: profile } = await sb.from('profiles').select('tier').eq('id', user.id).maybeSingle();
      if (profile?.tier !== 'admin') {
        return new Response(JSON.stringify({ error: 'Forbidden — admin only' }), { status: 403, headers: cors });
      }
    }

    const { courseId } = await req.json() as { courseId: string };
    if (!courseId) {
      return new Response(JSON.stringify({ error: 'courseId required' }), { status: 400, headers: cors });
    }

    // ── Load study note ───────────────────────────────────────────────────────
    const { data: noteRow, error: noteErr } = await sb
      .from('study_notes').select('content').eq('course_id', courseId).maybeSingle();
    if (noteErr) throw new Error(`study_notes fetch: ${noteErr.message}`);
    if (!noteRow?.content?.trim()) {
      return new Response(JSON.stringify({ error: 'No study note for this course' }), { status: 404, headers: cors });
    }

    // ── Parse API keys ────────────────────────────────────────────────────────
    const geminiKeys = (Deno.env.get('GEMINI_API_KEYS') ?? '')
      .split(',').map(k => k.trim()).filter(Boolean);
    if (!geminiKeys.length) {
      return new Response(JSON.stringify({ error: 'No GEMINI_API_KEYS configured' }), { status: 500, headers: cors });
    }

    // ── Chunk ─────────────────────────────────────────────────────────────────
    const rawChunks = chunkNote(noteRow.content);
    console.log(`[embed-and-chunk] ${courseId}: ${rawChunks.length} chunks from ${noteRow.content.length} chars`);

    if (!rawChunks.length) {
      return new Response(JSON.stringify({ error: 'Chunking produced no segments' }), { status: 400, headers: cors });
    }

    // ── Delete stale chunks ───────────────────────────────────────────────────
    const { error: delErr } = await sb.from('study_note_chunks').delete().eq('course_id', courseId);
    if (delErr) console.warn(`[embed-and-chunk] delete old chunks: ${delErr.message}`);

    // ── Embed each chunk ──────────────────────────────────────────────────────
    type ChunkRow = {
      course_id: string;
      chunk_index: number;
      heading: string;
      content: string;
      embedding: number[];
      token_est: number;
    };

    const results: ChunkRow[] = [];
    let keyIdx = 0;

    for (let i = 0; i < rawChunks.length; i++) {
      const chunk = rawChunks[i];
      // Include heading in embedding so similarity captures section context
      const textToEmbed = chunk.heading
        ? `${chunk.heading}\n\n${chunk.content}`
        : chunk.content;

      let embedding: number[] | null = null;
      let attempts = 0;
      const maxAttempts = geminiKeys.length * 2;

      while (!embedding && attempts < maxAttempts) {
        const key = geminiKeys[keyIdx % geminiKeys.length];
        try {
          embedding = await embedText(textToEmbed, key);
        } catch (e) {
          const msg = (e as Error).message;
          if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
            console.warn(`[embed-and-chunk] rate-limit on key …${key.slice(-4)}, rotating`);
            keyIdx++;
            await sleep(600);
          } else {
            console.error(`[embed-and-chunk] chunk ${i} embed failed:`, msg);
            break;
          }
        }
        attempts++;
      }

      if (!embedding) {
        console.warn(`[embed-and-chunk] skipping chunk ${i} — could not embed`);
        continue;
      }

      results.push({
        course_id: courseId,
        chunk_index: i,
        heading: chunk.heading,
        content: chunk.content,
        embedding,
        token_est: Math.ceil(textToEmbed.length / 4),
      });

      keyIdx++;
      // Micro-delay every 5 chunks to stay well under quota
      if (i % 5 === 4) await sleep(120);
    }

    if (!results.length) throw new Error('All chunks failed to embed — check API key quota');

    // ── Batch insert (50 rows per call) ───────────────────────────────────────
    const BATCH = 50;
    for (let i = 0; i < results.length; i += BATCH) {
      const { error: insertErr } = await sb.from('study_note_chunks').insert(results.slice(i, i + BATCH));
      if (insertErr) throw new Error(`Insert batch at ${i}: ${insertErr.message}`);
    }

    console.log(`[embed-and-chunk] ${courseId}: ${results.length}/${rawChunks.length} chunks saved`);

    return new Response(JSON.stringify({
      success: true,
      courseId,
      chunksTotal: rawChunks.length,
      chunksEmbedded: results.length,
    }), { headers: { ...cors, 'Content-Type': 'application/json' } });

  } catch (e) {
    console.error('[embed-and-chunk] fatal:', e);
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500, headers: cors });
  }
});