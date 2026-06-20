// supabase/functions/gemini-proxy/index.ts
// EDGE_FN_VERSION: 2026-06-20-key-ladder-fix — bump this string on every future
// edit so `grep EDGE_FN_VERSION` on the deployed/committed file always tells
// you, in one second, whether the version you think you deployed is the one
// that's actually there.
// ─────────────────────────────────────────────────────────────────────────────
// Two task types:
//
//   task: 'chat' (default) — student-facing AI reply, counts against daily limit.
//     1. gemma-4-31b-it          Google   ~7-15s   1,500/day
//     2. gemini-3.1-flash-lite   Google   ~4-5s      500/day
//     3. llama-3.3-70b-versatile Groq     ~5-6s    generous free tier
//     4. llama-3.1-8b-instant    Groq     ~0.3s    emergency last resort
//
//   task: 'system' — background operations (conversation condense, learner
//     profile update). Fast + cheap model, NOT counted against daily limit.
//     1. gemini-3.1-flash-lite   Google
//     2. llama-3.1-8b-instant    Groq
//
// Timeout strategy:
//   - gemma-4-31b-it gets 40 s — generous for the primary, handles slow days.
//     Leaves ~10 s for fallbacks if gemma is sluggish.
//   - All fallbacks are proven <10 s so no hard timeout applied to them.
//
// Rate limit: check before AI call, increment ONLY after a successful reply.
// A failed call costs the user zero messages.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ── Tier daily limits ─────────────────────────────────────────────────────────
const RATE_PER_MINUTE = 20;
const DAILY_LIMIT: Record<string, number> = {
  admin:               999,
  trusted_contributor: 200,
  subscriber:          100,
  verified_student:    20,
};
const DEFAULT_DAILY_LIMIT = 20;

interface GeminiRequest {
  model?: string;
  task?: 'chat' | 'system';
  stream?: boolean;
  system_instruction?: { parts: { text: string }[] };
  contents: { role: string; parts: { text: string }[] }[];
  generationConfig?: { maxOutputTokens?: number; temperature?: number; topP?: number };
}

const errRes = (msg: string, status: number) =>
  new Response(JSON.stringify({ error: { message: msg } }), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

// ── Tier resolver ─────────────────────────────────────────────────────────────
function resolveLimit(tier: string | null, expiresAt: string | null): number {
  if (!tier) return DEFAULT_DAILY_LIMIT;
  if (tier === 'subscriber') {
    return expiresAt && new Date(expiresAt) > new Date()
      ? DAILY_LIMIT.subscriber
      : DEFAULT_DAILY_LIMIT;
  }
  return DAILY_LIMIT[tier] ?? DEFAULT_DAILY_LIMIT;
}

// ── Rate limit check (read-only, no writes) ───────────────────────────────────
async function checkRateLimit(
  userId: string,
  dayLimit: number,
  sb: ReturnType<typeof createClient>
) {
  const now = new Date();
  const bucket = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

  const { data: minRow } = await sb
    .from('ai_rate_limits').select('call_count')
    .eq('user_id', userId).eq('minute_bucket', bucket).maybeSingle();
  if ((minRow?.call_count ?? 0) >= RATE_PER_MINUTE)
    return { ok: false, reason: `Too many requests — max ${RATE_PER_MINUTE} per minute.`, today: 0, limit: dayLimit, bucket };

  const { data: dayRows } = await sb
    .from('ai_rate_limits').select('call_count')
    .eq('user_id', userId).gte('minute_bucket', dayStart);
  const today = (dayRows ?? []).reduce(
    (s: number, r: { call_count: number }) => s + (r.call_count ?? 0), 0
  );

  if (today >= dayLimit)
    return {
      ok: false,
      reason: `Daily AI limit reached (${dayLimit} messages). ${dayLimit <= 20 ? 'Subscribe for 100/day.' : 'Resets at midnight.'}`,
      today, limit: dayLimit, bucket,
    };

  return { ok: true, today, limit: dayLimit, bucket };
}

// ── Rate limit increment (only called after successful reply) ─────────────────
// The RPC handles insert-or-increment atomically — do NOT also upsert here,
// that was causing every message to count as 2.
async function incrementRateLimit(
  userId: string,
  bucket: string,
  sb: ReturnType<typeof createClient>
) {
  await sb.rpc('increment_ai_call_count', { p_user_id: userId, p_bucket: bucket });
}

// ── Generic timeout wrapper (non-streaming calls) ─────────────────────────────
// Races a promise against a timer. Used for every non-streaming fallback, not
// just the primary, so a single-shot fetch that never resolves can't stall
// the whole chain either.
async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

// ── Streaming timeout (via AbortSignal) ───────────────────────────────────────
// The non-streaming path above can race a timeout against a plain Promise,
// but streaming calls hold an open reader loop (`while (true) { await
// reader.read() }`) with no upper bound — if the upstream stream stalls or
// never closes, that loop hangs forever with nothing to race against, and
// the student is stuck on "Generating response…" with no way out short of
// Supabase's own hard function-timeout eventually killing the whole request.
// An AbortSignal lets us actually cancel the underlying fetch + reader when
// a model takes too long, so the fallback chain can move on cleanly instead.
function withTimeoutSignal(ms: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`timed out after ${ms}ms`)),
    ms
  );
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

// ── API key pool ──────────────────────────────────────────────────────────────
// All keys (including the original) live in GEMINI_API_KEYS as a comma-separated list.
// Set this in Supabase Edge Function secrets — never in Vercel (frontend never calls Gemini directly).
function parseGeminiKeys(): string[] {
  return (Deno.env.get('GEMINI_API_KEYS') ?? '')
    .split(',').map((k: string) => k.trim()).filter(Boolean);
}

// ── Provider: Google Gemini REST ──────────────────────────────────────────────
// Rotates through every available key for THIS model on any failure — not
// just rate-limit — before giving up and letting the outer chain fall
// through to the next model (e.g. gemma exhausts all keys before flash-lite
// is ever tried; flash-lite exhausts all keys before Groq is tried).
async function callGoogle(modelId: string, req: GeminiRequest): Promise<string> {
  const keys = parseGeminiKeys();
  if (!keys.length) throw new Error('GEMINI_API_KEYS not set');
  const body: Record<string, unknown> = { contents: req.contents };
  if (req.system_instruction) body.system_instruction = req.system_instruction;
  // Disable thinking budget — prevents planning text leaking into streaming output.
  // IMPORTANT: Gemma models (gemma-4-31b-it) have no "thinking" mode at all and
  // reject this field outright with HTTP 400 "Thinking budget is not supported
  // for this model" — which was silently killing every single call to our
  // primary, best-quality model. Only attach it for genuine Gemini models.
  const generationConfig: Record<string, unknown> = { ...(req.generationConfig ?? {}) };
  if (!modelId.startsWith('gemma')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  body.generationConfig = generationConfig;
  const errs: string[] = [];
  for (const key of keys) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      );
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] ${modelId} HTTP ${r.status} on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        continue;
      }
      const d = await r.json();
      const parts = d.candidates?.[0]?.content?.parts;
      if (!parts?.length) {
        console.warn(`[proxy] ${modelId} returned no content on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: no content`);
        continue;
      }
      // Skip reasoning/thought parts that gemma sometimes emits
      const target = parts.find((p: Record<string, unknown>) => p.text && !p.thought) ?? parts[parts.length - 1];
      const t = target?.text as string | undefined;
      if (!t) {
        console.warn(`[proxy] ${modelId} empty text on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: empty text`);
        continue;
      }
      return t;
    } catch (e) {
      console.warn(`[proxy] ${modelId} exception on key …${key.slice(-4)}: ${(e as Error).message}, trying next key`);
      errs.push(`…${key.slice(-4)}: ${(e as Error).message}`);
      continue;
    }
  }
  throw new Error(`Google/${modelId}: all ${keys.length} keys failed — ${errs.join(' | ')}`);
}

// ── Provider: Groq (OpenAI-compatible) ───────────────────────────────────────
// Groq's on-demand tier caps tokens-PER-MINUTE far below what a long tutoring
// session accumulates (12,000 for the 70B model, 6,000 for 8B-instant) — and
// in practice that's a per-request ceiling too, since a single oversized
// request blows the whole minute's budget by itself regardless of how little
// else has been sent. By message 6-7 of a session the full system prompt +
// conversation history routinely hits 15,000-18,000+ tokens, which means
// every Groq fallback call guaranteed-413s once a session runs long — these
// were NOT random rate-limit hits, they were deterministic on any non-trivial
// conversation. Trim the conversation history (never the system prompt,
// never the most recent turn) to fit a safe budget before calling Groq.
function estimateTokens(s: string): number {
  // Rough but good enough for budgeting — actual tokenizer not needed here.
  return Math.ceil(s.length / 4);
}

function buildGroqMessages(req: GeminiRequest, modelId: string): { role: string; content: string }[] {
  const sys = req.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
  const sysTokens = estimateTokens(sys);
  // Leave headroom for the system prompt itself + the model's own reply.
  const cap = modelId === 'llama-3.1-8b-instant' ? 6000 : 12000;
  const budget = Math.max(500, cap - sysTokens - 1000);
  const kept: typeof req.contents = [];
  let used = 0;
  // Walk backwards from the most recent turn, keeping whole turns until the
  // budget runs out. Always keep at least the most recent turn even if it
  // alone exceeds budget — an over-budget call that might still succeed
  // beats silently dropping the student's actual question.
  for (let i = req.contents.length - 1; i >= 0; i--) {
    const t = estimateTokens(req.contents[i].parts.map(p => p.text).join(''));
    if (used + t > budget && kept.length > 0) break;
    kept.unshift(req.contents[i]);
    used += t;
  }
  return [
    ...(sys ? [{ role: 'system', content: sys }] : []),
    ...kept.map(c => ({
      role: c.role === 'model' ? 'assistant' : 'user',
      content: c.parts.map(p => p.text).join(''),
    })),
  ];
}

async function callGroq(modelId: string, req: GeminiRequest): Promise<string> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new Error('GROQ_API_KEY not set');
  const msgs = buildGroqMessages(req, modelId);
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: modelId,
      messages: msgs,
      max_tokens: req.generationConfig?.maxOutputTokens ?? 8192,
      temperature: req.generationConfig?.temperature ?? 0.9,
    }),
  });
  if (!r.ok) throw new Error(`Groq/${modelId} HTTP ${r.status}: ${await r.text()}`);
  const d = await r.json();
  const t = d.choices?.[0]?.message?.content;
  if (!t) throw new Error(`Groq/${modelId} empty response`);
  return t;
}

// ── Streaming helpers ────────────────────────────────────────────────────────
// callGeminiStream: Gemini with ?alt=sse returns standard SSE format
async function callGeminiStream(
  modelId: string,
  req: GeminiRequest,
  ctrl: ReadableStreamDefaultController<Uint8Array>,
  enc: TextEncoder,
  signal?: AbortSignal,
): Promise<void> {
  const keys = parseGeminiKeys();
  if (!keys.length) throw new Error('GEMINI_API_KEYS not set');
  const body: Record<string, unknown> = { contents: req.contents };
  if (req.system_instruction) body.system_instruction = req.system_instruction;
  // Disable thinking budget — prevents planning text leaking into streaming output.
  // Same gate as callGoogle: gemma-4-31b-it has no thinking mode and 400s on
  // this field every single time if it's present.
  const generationConfig: Record<string, unknown> = { ...(req.generationConfig ?? {}) };
  if (!modelId.startsWith('gemma')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  body.generationConfig = generationConfig;

  const errs: string[] = [];
  for (const key of keys) {
    let forwardedAny = false;
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:streamGenerateContent?key=${key}&alt=sse`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }
      );
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] ${modelId} HTTP ${r.status} on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        continue;
      }

      const reader = r.body!.getReader();
      const dec    = new TextDecoder();
      let buf = '';
      // ── Backend hard-drop ──────────────────────────────────────────────────
      // Gemma 4 streams thinking as plain text before [RESPONSE_START].
      // We drop every token until the marker appears, then strip the marker
      // itself and forward only what comes after. This is the primary wall;
      // the frontend stripAIThinking is the safety net for the rare case where
      // the model forgets the marker entirely.
      const STREAM_MARKER = '[RESPONSE_START]';
      let markerFound = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const j = JSON.parse(line.slice(6));
            const parts = j.candidates?.[0]?.content?.parts;
            if (!parts?.length) continue;
            // Filter out explicit thought parts (Gemini 2.x thinking models)
            const target = parts.find((p: Record<string, unknown>) => p.text && !p.thought) ?? parts[parts.length - 1];
            const t = target?.text as string | undefined;
            if (!t) continue;

            if (markerFound) {
              // Marker already seen — forward everything normally
              ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: t })}\n\n`));
              forwardedAny = true;
            } else if (t.includes(STREAM_MARKER)) {
              // Marker found in this chunk — forward only the part after it
              markerFound = true;
              const afterMarker = t.split(STREAM_MARKER).slice(1).join(STREAM_MARKER).trimStart();
              if (afterMarker) { ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: afterMarker })}\n\n`)); forwardedAny = true; }
            }
            // else: marker not yet found — drop this chunk (it's pre-marker thinking)
          } catch { /* skip malformed SSE lines */ }
        }
      }
      // If the model never emitted the marker (or emitted it with nothing
      // after it), every chunk in this stream was dropped as "thinking" —
      // there is nothing for the frontend to recover, since we never sent
      // it any bytes. Try the next key for this same model before giving up
      // on the model entirely.
      if (!forwardedAny) {
        console.warn(`[proxy] ${modelId} on key …${key.slice(-4)}: stream completed without emitting [RESPONSE_START], trying next key`);
        errs.push(`…${key.slice(-4)}: no [RESPONSE_START] emitted`);
        continue;
      }
      return;
    } catch (e) {
      if (forwardedAny) {
        // Content from this key's attempt has already reached the student —
        // retrying a different key now would duplicate/garble what's already
        // on screen. Fail the whole model rather than retry mid-stream.
        throw e;
      }
      console.warn(`[proxy] ${modelId} exception on key …${key.slice(-4)}: ${(e as Error).message}, trying next key`);
      errs.push(`…${key.slice(-4)}: ${(e as Error).message}`);
      continue;
    }
  }
  throw new Error(`Gemini/${modelId}: all ${keys.length} keys failed — ${errs.join(' | ')}`);
}

// callGroqStream: Groq supports standard SSE streaming (OpenAI-compat format)
async function callGroqStream(
  modelId: string,
  req: GeminiRequest,
  ctrl: ReadableStreamDefaultController<Uint8Array>,
  enc: TextEncoder,
  signal?: AbortSignal,
): Promise<void> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new Error('GROQ_API_KEY not set');
  const msgs = buildGroqMessages(req, modelId);
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    signal,
    body: JSON.stringify({
      model: modelId,
      messages: msgs,
      max_tokens: req.generationConfig?.maxOutputTokens ?? 8192,
      temperature: req.generationConfig?.temperature ?? 0.9,
      stream: true,
    }),
  });
  if (!r.ok) throw new Error(`Groq/${modelId} HTTP ${r.status}: ${await r.text()}`);
  const reader = r.body!.getReader();
  const dec    = new TextDecoder();
  let buf = '';
  let forwardedAny = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (payload === '[DONE]') {
        if (!forwardedAny) throw new Error(`Groq/${modelId}: stream completed without emitting any content`);
        return;
      }
      try {
        const j = JSON.parse(payload);
        const chunk = j.choices?.[0]?.delta?.content;
        if (chunk) { ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`)); forwardedAny = true; }
      } catch { /* skip */ }
    }
  }
  // Stream ended without a [DONE] sentinel — same check applies.
  if (!forwardedAny) throw new Error(`Groq/${modelId}: stream completed without emitting any content`);
}

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    // 1. Auth
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return errRes('Unauthorised', 401);
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) return errRes('Unauthorised — invalid session', 401);

    // 2. Resolve daily limit from tier
    const { data: profile } = await sb
      .from('profiles').select('tier, subscription_expires_at')
      .eq('id', user.id).maybeSingle();
    const dayLimit = resolveLimit(
      profile?.tier ?? null,
      profile?.subscription_expires_at ?? null
    );

    // 3. Rate limit check (read-only)
    const rl = await checkRateLimit(user.id, dayLimit, sb);
    if (!rl.ok) return errRes(rl.reason ?? 'Rate limit exceeded', 429);

    // 4. Parse + validate body
    const body: GeminiRequest = await req.json();
    if (!body.contents?.length) return errRes('contents array required', 400);
    if (JSON.stringify(body).length > 200_000) return errRes('Payload too large', 413);

    // 5. Fallback chain ────────────────────────────────────────────────────────
    let text: string | null = null;
    const errs: string[] = [];

    if (body.task === 'system') {
      // ── System (condense / learner profile): fast + cheap, NOT counted ────
      // These are background operations the user didn't explicitly request.
      // They must never consume a daily message slot.
      try { text = await withTimeout(callGoogle('gemini-3.1-flash-lite', body), 15_000, 'flash-lite'); }
      catch (e) { errs.push(`flash-lite: ${(e as Error).message}`); }

      if (!text) {
        try { text = await withTimeout(callGroq('llama-3.1-8b-instant', body), 10_000, 'groq-instant'); }
        catch (e) { errs.push(`groq-instant: ${(e as Error).message}`); }
      }

      if (!text) return errRes(`System task failed: ${errs.join(' | ')}`, 503);

      // Return immediately — intentionally skip incrementRateLimit below
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text }] } }],
          usage: { today: rl.today, limit: rl.limit },
        }),
        { headers: { ...cors, 'Content-Type': 'application/json' } }
      );

    } else if (body.stream) {
      // ── Streaming chat: Gemini SSE first, Groq as fallback ───────────────
      // Priority: gemma-4-31b-it → gemini-3.1-flash-lite → llama-3.3-70b → llama-3.1-8b
      // Rate limit already checked. Increment only after successful stream.
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(ctrl) {
          let streamed = false;
          // Collect the real per-model failure reason at each step — previously
          // these were only console.warn'd and discarded, so when all four
          // backends failed the client only ever saw a generic "no response"
          // message with zero clue which model(s) rejected what, or why.
          const errs: string[] = [];
          // 1st — gemma-4-31b-it (Gemini, best quality, same model as non-streaming)
          // 40s cap matches the non-streaming primary timeout — generous for a
          // slow day, but never indefinite.
          const t1 = withTimeoutSignal(40_000);
          try {
            await callGeminiStream('gemma-4-31b-it', body, ctrl, enc, t1.signal);
            streamed = true;
          } catch (e1) {
            const msg1 = (e1 as Error).message;
            console.warn('[proxy] streaming gemma-4-31b-it failed:', msg1);
            errs.push(`gemma-31b: ${msg1}`);
            // 2nd — gemini-3.1-flash-lite (Gemini, fast + reliable)
            const t2 = withTimeoutSignal(15_000);
            try {
              await callGeminiStream('gemini-3.1-flash-lite', body, ctrl, enc, t2.signal);
              streamed = true;
            } catch (e2) {
              const msg2 = (e2 as Error).message;
              console.warn('[proxy] streaming gemini-flash-lite failed:', msg2);
              errs.push(`flash-lite: ${msg2}`);
              // 3rd — Groq 70B (generous free tier, good quality)
              const t3 = withTimeoutSignal(15_000);
              try {
                await callGroqStream('llama-3.3-70b-versatile', body, ctrl, enc, t3.signal);
                streamed = true;
              } catch (e3) {
                const msg3 = (e3 as Error).message;
                console.warn('[proxy] streaming groq-70b failed:', msg3);
                errs.push(`groq-70b: ${msg3}`);
                // 4th — Groq 8B (emergency, ~300ms)
                const t4 = withTimeoutSignal(10_000);
                try {
                  await callGroqStream('llama-3.1-8b-instant', body, ctrl, enc, t4.signal);
                  streamed = true;
                } catch (e4) {
                  const msg4 = (e4 as Error).message;
                  console.warn('[proxy] streaming groq-instant failed:', msg4);
                  errs.push(`groq-instant: ${msg4}`);
                  console.error('[proxy] ALL streaming backends failed:', errs.join(' | '));
                  ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ error: `All backends failed: ${errs.join(' | ')}` })}\n\n`));
                } finally { t4.clear(); }
              } finally { t3.clear(); }
            } finally { t2.clear(); }
          } finally { t1.clear(); }
          // Only count against quota if something was actually streamed
          if (streamed) {
            await incrementRateLimit(user.id, rl.bucket, sb);
          }
          // Report the usage the frontend will actually see reflected in the
          // DB — if nothing streamed, the count must NOT appear to go up,
          // or the student sees their daily limit tick down for a turn they
          // were never actually charged for.
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ usage: { today: rl.today + (streamed ? 1 : 0), limit: rl.limit } })}\n\n`));
          ctrl.close();
        },
      });
      return new Response(stream, {
        headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
      });

    } else {
      // ── Chat: quality first, speed as fallback ────────────────────────────

      // 1st — gemma-4-31b-it (Google, 1500/day, best quality)
      try { text = await withTimeout(callGoogle('gemma-4-31b-it', body), 40_000, 'gemma-31b'); }
      catch (e) { errs.push(`gemma-31b: ${(e as Error).message}`); }

      // 2nd — gemini-3.1-flash-lite (Google, 500/day, fast + reliable)
      if (!text) {
        try { text = await withTimeout(callGoogle('gemini-3.1-flash-lite', body), 15_000, 'flash-lite'); }
        catch (e) { errs.push(`flash-lite: ${(e as Error).message}`); }
      }

      // 3rd — llama-3.3-70b-versatile (Groq, best Groq quality)
      if (!text) {
        try { text = await withTimeout(callGroq('llama-3.3-70b-versatile', body), 15_000, 'groq-70b'); }
        catch (e) { errs.push(`groq-70b: ${(e as Error).message}`); }
      }

      // 4th — llama-3.1-8b-instant (Groq, emergency ~257ms)
      if (!text) {
        try { text = await withTimeout(callGroq('llama-3.1-8b-instant', body), 10_000, 'groq-instant'); }
        catch (e) { errs.push(`groq-instant: ${(e as Error).message}`); }
      }
    }

    // All backends failed — do NOT charge the user a message
    if (!text) return errRes(`All backends failed: ${errs.join(' | ')}`, 503);

    // 6. Increment quota only on success
    await incrementRateLimit(user.id, rl.bucket, sb);

    // 7. Return in Gemini response shape (frontend expects this format)
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text }] } }],
        usage: { today: rl.today + 1, limit: rl.limit },
      }),
      { headers: { ...cors, 'Content-Type': 'application/json' } }
    );

  } catch (e) {
    console.error('[proxy] fatal:', e);
    return errRes((e as Error).message, 500);
  }
});
