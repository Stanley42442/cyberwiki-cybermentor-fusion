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

// ── Flattened-content reflow ──────────────────────────────────────────────────
// Defends against documents that lost their line breaks entirely before
// reaching this function — the most common cause being copy-paste from a PDF
// that strips line breaks on copy, which is exactly what happened to the
// CYB305.1 study guide (a 7,608-char document with effectively zero newlines).
// Detection is gated on overall newline density, so this never touches a
// normal, properly-formatted document — it only activates when the average
// run between line breaks is implausibly long for real prose.
function reflowFlattenedContent(content: string): string {
  const newlineCount = (content.match(/\n/g) ?? []).length;
  if (newlineCount > 20) return content;
  const avgRunLength = content.length / (newlineCount + 1);
  if (avgRunLength < 600) return content;

  console.warn(`[chunkNote] content looks flattened (${newlineCount} newlines over ${content.length} chars) — reflowing heading breaks`);

  return content
    // "CHAPTER 1:" / "Chapter 12." glued directly onto preceding text
    .replace(/([a-z0-9.)"'])(\s*)(CHAPTER\s+\d+[:.])/gi, '$1\n\n$3')
    // Numbered section headers ("1.1 Title", "1.1.1 Title") glued onto the
    // end of the previous word with no separator at all (not just after
    // punctuation — e.g. "MECHANICS2.1 Magnetic Storage")
    .replace(/([a-zA-Z0-9])(\d+\.\d+(?:\.\d+)?\s+[A-Z])/g, '$1\n\n$2')
    // A run of 3+ ALL-CAPS words glued directly onto lowercase text before it
    // (e.g. "...MethodsTHE AUTHORITATIVE TECHNICAL REFERENCE")
    .replace(/([a-z0-9])([A-Z]{2,}(?:\s+[A-Z][A-Z'.]*){2,})/g, '$1\n\n$2');
}

// ── Chunker ───────────────────────────────────────────────────────────────────
// Splits study notes into ~1800-char chunks at heading boundaries.
// Each chunk preserves its nearest section heading for retrieval context.
//
// Two heading dialects are recognised:
//   1. ALL-CAPS — used by generate-study-note's AI-synthesised notes:
//        CHAPTER 1: TITLE IN CAPS / 1.1 SUBCHAPTER TITLE / EXAM TIP: ... / KEY POINTS SUMMARY
//   2. Markdown — used by contributions tagged "Study Guide" (contribution_type
//      = 'study_note'), whose original uploaded content is used verbatim and
//      bypasses AI synthesis entirely, so it keeps whatever heading style the
//      author wrote it in: # Chapter 1: ... / ## 1.1 Pre-History
// Without the Markdown case, a clean, well-structured uploaded textbook with
// normal Title Case headings would never match the ALL-CAPS-only patterns and
// would collapse into a single giant chunk for the whole document.
function chunkNote(rawContent: string, maxChars = 1800): Array<{ heading: string; content: string }> {
  const content = reflowFlattenedContent(rawContent);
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
    const markdownHeadingMatch = /^#{1,6}\s+(\S.*)$/.exec(t);

    const isHeading =
      (t.length > 5 && t.length < 140 &&
        (
          /^[A-Z][A-Z0-9\s\-\/:(),]{8,}$/.test(t) ||
          /^\d+\.\d+\s+[A-Z]/.test(t) ||
          /^(?:CHAPTER|EXAM TIP|KEY POINTS|SUPPLEMENTARY)/i.test(t)
        )
      ) || !!markdownHeadingMatch;

    if (isHeading) {
      flush();
      currentHeading = markdownHeadingMatch ? markdownHeadingMatch[1].trim() : t;
    } else {
      currentLines.push(line);

      // Split at the best available boundary once content exceeds maxChars.
      // This is a WHILE loop, not a single `if` — a document that lost all
      // its line breaks (e.g. pasted from a PDF that strips them on copy)
      // can arrive as one pathologically long "line" many multiples of
      // maxChars in size. A single check would only peel off one chunk's
      // worth and leave an oversized remainder unsplit — exactly how a
      // 7,600-character flattened document still produced one giant chunk
      // despite this guard existing, because it only ever fired once.
      // Falls through three tiers of split point, from best to guaranteed:
      //   1. blank-line paragraph break (ideal — preserves real structure)
      //   2. single newline (still respects the document's own line breaks)
      //   3. last sentence boundary, or — if there is truly no whitespace
      //      structure at all nearby — a hard cut at maxChars. This tier
      //      guarantees a chunk can never grow unbounded, regardless of how
      //      the source document was formatted.
      let joined = currentLines.join('\n');
      while (joined.length > maxChars) {
        let splitIdx = joined.lastIndexOf('\n\n', maxChars);
        let skipLen = 2;
        if (splitIdx <= 400) {
          splitIdx = joined.lastIndexOf('\n', maxChars);
          skipLen = 1;
        }
        if (splitIdx <= 400) {
          splitIdx = joined.lastIndexOf('. ', maxChars);
          skipLen = 2;
        }
        if (splitIdx <= 400) {
          splitIdx = maxChars;
          skipLen = 0;
        }
        chunks.push({ heading: currentHeading, content: joined.slice(0, splitIdx).trim() });
        joined = joined.slice(splitIdx + skipLen);
      }
      currentLines = joined.length ? [joined] : [];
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
    // ROOT CAUSE of the 401 you were seeing: Supabase's SUPABASE_SERVICE_ROLE_KEY
    // is no longer guaranteed to be a JWT. Projects on the new API key system
    // (sb_secret_... — rolling out as the legacy anon/service_role JWTs get
    // deprecated through 2026) have this same env var name auto-populated with
    // an OPAQUE sb_secret_ string instead of a JWT. The old code below tried to
    // base64-decode token.split('.')[1] as a JWT payload — for an sb_secret_ key
    // there's no second dot-segment, atob() throws, the catch swallows it,
    // isServiceRole silently stays false, and the call falls through to
    // sb.auth.getUser(token) — which also fails because an API key isn't a user
    // session JWT either. That's exactly the "HTTP 401: Unauthorised" you got.
    // Fix: compare the raw token directly against the env var instead of trying
    // to parse it as a JWT. This works identically whether the project is on
    // legacy JWT keys or the new sb_secret_ format, since both sides (caller and
    // callee) read the exact same env var value.
    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), { status: 401, headers: cors });
    }

    let isServiceRole = false;
    const serviceRoleEnvKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (serviceRoleEnvKey && token === serviceRoleEnvKey) {
      isServiceRole = true;
    } else {
      // Legacy fallback: if the token IS a JWT (old-format projects can still
      // pass one that isn't byte-identical to the env var, e.g. a differently
      // rotated copy), decode it and check the role claim the old way.
      try {
        const payloadBase64 = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
        if (payloadBase64) {
          const payload = JSON.parse(atob(payloadBase64));
          if (payload.role === 'service_role') isServiceRole = true;
        }
      } catch (e) {
        // Not a JWT at all (e.g. an sb_secret_ key that didn't match above) —
        // fine, just means it isn't a service-role credential. Falls through
        // to the admin-user check below.
      }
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