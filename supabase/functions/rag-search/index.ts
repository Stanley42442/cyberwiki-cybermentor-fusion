// supabase/functions/rag-search/index.ts
//
// Given a course ID and a natural-language query (e.g. "Threat Modeling LEARN"),
// embeds the query with gemini-embedding-001 (768 dims) and returns the top-K 
// most similar study note chunks via cosine similarity (pgvector <=> operator).
//
// Returns { chunks, fallback }:
//   fallback=true  → no embeddings exist for this course; caller should use raw note
//   fallback=false → chunks array populated with { heading, content, similarity }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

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
    throw new Error(`Embed API ${res.status}: ${body}`);
  }
  return ((await res.json()).embedding.values) as number[];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // ── Auth: accept service-role key (internal/curl) OR regular user JWT ─────
    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
    }

    // Compare directly against the env var first — this is correct regardless
    // of whether SUPABASE_SERVICE_ROLE_KEY holds a legacy JWT or a new opaque
    // sb_secret_ key (the latter has no dot-segments, so the old JWT-decode-only
    // check below would throw, swallow the error, and silently treat a valid
    // service-role caller as unauthenticated — same bug fixed in embed-and-chunk).
    let isServiceRole = false;
    const serviceRoleEnvKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (serviceRoleEnvKey && token === serviceRoleEnvKey) {
      isServiceRole = true;
    } else {
      try {
        const payloadBase64 = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
        if (payloadBase64) {
          const payload = JSON.parse(atob(payloadBase64));
          if (payload.role === 'service_role') isServiceRole = true;
        }
      } catch { /* not a JWT — fall through to user check */ }
    }

    if (!isServiceRole) {
      const { data: { user }, error: authErr } = await sb.auth.getUser(token);
      if (authErr || !user) {
        return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: cors });
      }
    }

    const { courseId, query, topK = 5 } = await req.json() as {
      courseId: string;
      query: string;
      topK?: number;
    };

    if (!courseId || !query?.trim()) {
      return new Response(JSON.stringify({ error: 'courseId and query are required' }), { status: 400, headers: cors });
    }

    // ── Check if embeddings exist for this course ─────────────────────────────
    const { count, error: countErr } = await sb
      .from('study_note_chunks')
      .select('*', { count: 'exact', head: true })
      .eq('course_id', courseId)
      .not('embedding', 'is', null);

    if (countErr) {
      console.error('[rag-search] count error:', countErr.message);
      return new Response(JSON.stringify({ chunks: [], fallback: true }), {
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    if (!count || count === 0) {
      // No embeddings yet — caller will fall back to truncated raw note
      return new Response(JSON.stringify({ chunks: [], fallback: true }), {
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // ── Embed the query ───────────────────────────────────────────────────────
    const geminiKeys = (Deno.env.get('GEMINI_API_KEYS') ?? '')
      .split(',').map(k => k.trim()).filter(Boolean);
    if (!geminiKeys.length) throw new Error('No GEMINI_API_KEYS configured');

    let queryEmbedding: number[] | null = null;
    for (let ki = 0; ki < geminiKeys.length; ki++) {
      try {
        queryEmbedding = await embedText(query, geminiKeys[ki]);
        break;
      } catch (e) {
        const msg = (e as Error).message;
        if (msg.includes('429') && ki < geminiKeys.length - 1) {
          await new Promise(r => setTimeout(r, 400));
        } else throw e;
      }
    }

    if (!queryEmbedding) throw new Error('Failed to embed query — all keys exhausted');

    // ── Cosine similarity search via RPC ──────────────────────────────────────
    // The search_note_chunks function returns rows ordered by vector proximity.
    // p_embedding is passed as a postgres vector literal: '[0.1, 0.2, ...]'
    const { data: chunks, error: rpcErr } = await sb.rpc('search_note_chunks', {
      p_course_id: courseId,
      p_embedding: `[${queryEmbedding.join(',')}]`,
      p_limit: Math.min(topK, 10),
    });

    if (rpcErr) throw new Error(`RPC search_note_chunks: ${rpcErr.message}`);

    return new Response(JSON.stringify({
      chunks: chunks ?? [],
      fallback: false,
    }), { headers: { ...cors, 'Content-Type': 'application/json' } });

  } catch (e) {
    console.error('[rag-search] fatal:', e);
    // Don't surface internal errors to the client — return fallback signal
    return new Response(JSON.stringify({ chunks: [], fallback: true, _error: (e as Error).message }), {
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }
});