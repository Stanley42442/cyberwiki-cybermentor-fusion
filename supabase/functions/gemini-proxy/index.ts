// supabase/functions/gemini-proxy/index.ts
// AI proxy: JWT validation + tier-based rate limiting + dual-model routing
//   CHAT        → gemma-4-31b-it (primary, long context)
//   SUMMARIZE   → gemini-flash-latest (fast)
//   FALLBACKS   → gemini-flash-latest → Groq → OpenRouter
//
// Rate limit design: check BEFORE the AI call, increment AFTER success only.
// A failed or errored AI response does NOT consume a message.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ── Tier-based daily limits ───────────────────────────────────────────────────
const RATE_PER_MINUTE = 20;
const DAILY_LIMIT: Record<string, number> = {
  admin:               999,
  trusted_contributor: 200,
  subscriber:          100,
  verified_student:    20,
};
const DEFAULT_DAILY_LIMIT = 20;

interface GeminiRequest {
  model: string;
  task?: 'chat' | 'summarize';
  system_instruction?: { parts: { text: string }[] };
  contents: { role: string; parts: { text: string }[] }[];
  generationConfig?: { maxOutputTokens?: number; temperature?: number; topP?: number };
}

const errRes = (msg: string, status: number) =>
  new Response(JSON.stringify({ error: { message: msg } }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

// ── Resolve tier-based daily limit ───────────────────────────────────────────
function resolveLimit(tier: string | null, subscriptionExpiresAt: string | null): number {
  if (!tier) return DEFAULT_DAILY_LIMIT;
  if (tier === 'subscriber') {
    if (subscriptionExpiresAt && new Date(subscriptionExpiresAt) > new Date()) {
      return DAILY_LIMIT.subscriber;
    }
    return DEFAULT_DAILY_LIMIT;
  }
  return DAILY_LIMIT[tier] ?? DEFAULT_DAILY_LIMIT;
}

// ── Rate limit CHECK (read-only — does NOT increment) ────────────────────────
// Returns the current usage + the minute bucket key so the caller can pass it
// to incrementRateLimit after a successful AI response.
async function checkRateLimit(
  userId: string,
  dayLimit: number,
  sb: ReturnType<typeof createClient>
): Promise<{ ok: boolean; reason?: string; today: number; limit: number; bucket: string }> {
  const now = new Date();
  const bucket = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();

  // Per-minute check (read current row, no write)
  const { data: minRow } = await sb
    .from('ai_rate_limits').select('call_count')
    .eq('user_id', userId).eq('minute_bucket', bucket).maybeSingle();
  if ((minRow?.call_count ?? 0) >= RATE_PER_MINUTE)
    return { ok: false, reason: `Too many requests — max ${RATE_PER_MINUTE} AI calls per minute.`, today: 0, limit: dayLimit, bucket };

  // Daily check (sum all minute buckets since day start)
  const { data: dayRows } = await sb
    .from('ai_rate_limits').select('call_count')
    .eq('user_id', userId).gte('minute_bucket', dayStart);
  const dayTotal = (dayRows ?? []).reduce((s: number, r: { call_count: number }) => s + (r.call_count ?? 0), 0);

  if (dayTotal >= dayLimit)
    return {
      ok: false,
      reason: `Daily AI limit reached (${dayLimit} messages). ${dayLimit <= 20 ? 'Subscribe for 100/day.' : 'Resets at midnight.'}`,
      today: dayTotal,
      limit: dayLimit,
      bucket,
    };

  return { ok: true, today: dayTotal, limit: dayLimit, bucket };
}

// ── Rate limit INCREMENT (called only after a successful AI reply) ─────────────
async function incrementRateLimit(
  userId: string,
  bucket: string,
  sb: ReturnType<typeof createClient>
): Promise<void> {
  const { error } = await sb.from('ai_rate_limits').upsert(
    { user_id: userId, minute_bucket: bucket, call_count: 1 },
    { onConflict: 'user_id,minute_bucket', ignoreDuplicates: false }
  );
  if (!error) {
    await sb.rpc('increment_ai_call_count', { p_user_id: userId, p_bucket: bucket });
  }
}

// ── Per-provider timeout wrapper ─────────────────────────────────────────────
// Supabase free tier kills the entire edge function after ~50 s of CPU time.
// Without a per-call timeout, a slow primary provider (e.g. large model) can
// consume all 50 s before any fallback runs — the function dies and nothing
// reaches Groq or OpenRouter.
// Fix: abort any provider that takes longer than PROVIDER_TIMEOUT_MS and let
// the next one in the chain handle it.
const PROVIDER_TIMEOUT_MS = 12_000; // 12 s — leaves room for up to 4 attempts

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

// ── Google REST helper ────────────────────────────────────────────────────────
async function callGoogle(modelId: string, req: GeminiRequest, label: string): Promise<string> {
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY not set');
  const body: Record<string, unknown> = { contents: req.contents };
  if (req.system_instruction) body.system_instruction = req.system_instruction;
  if (req.generationConfig)   body.generationConfig   = req.generationConfig;
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );
  if (!r.ok) throw new Error(`${label} ${r.status}: ${await r.text()}`);
  const d = await r.json();
  const parts = d.candidates?.[0]?.content?.parts;
  if (!parts?.length) throw new Error(`${label} empty response`);
  const answerPart = parts.find((p: Record<string, unknown>) => p.text && !p.thought) ?? parts[parts.length - 1];
  const t = answerPart?.text as string | undefined;
  if (!t) throw new Error(`${label} empty response`);
  return t;
}

// ── Groq fallback ─────────────────────────────────────────────────────────────
async function groq(req: GeminiRequest): Promise<string> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new Error('GROQ_API_KEY not set');
  const sys = req.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
  const msgs = [
    ...(sys ? [{ role: 'system', content: sys }] : []),
    ...req.contents.map(c => ({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map(p => p.text).join('') })),
  ];
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages: msgs, max_tokens: req.generationConfig?.maxOutputTokens ?? 8192, temperature: req.generationConfig?.temperature ?? 0.9 }),
  });
  if (!r.ok) throw new Error(`Groq ${r.status}: ${await r.text()}`);
  const d = await r.json();
  const t = d.choices?.[0]?.message?.content;
  if (!t) throw new Error('Groq empty');
  return t;
}

// ── OpenRouter fallback ───────────────────────────────────────────────────────
async function openRouter(req: GeminiRequest): Promise<string> {
  const key = Deno.env.get('OPENROUTER_API_KEY');
  if (!key) throw new Error('OPENROUTER_API_KEY not set');
  const sys = req.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
  const msgs = [
    ...(sys ? [{ role: 'system', content: sys }] : []),
    ...req.contents.map(c => ({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map(p => p.text).join('') })),
  ];
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'HTTP-Referer': 'https://cyberwiki-uniport.app' },
    body: JSON.stringify({ model: 'meta-llama/llama-3.1-8b-instruct:free', messages: msgs, max_tokens: req.generationConfig?.maxOutputTokens ?? 8192 }),
  });
  if (!r.ok) throw new Error(`OpenRouter ${r.status}: ${await r.text()}`);
  const d = await r.json();
  const t = d.choices?.[0]?.message?.content;
  if (!t) throw new Error('OpenRouter empty');
  return t;
}

// ── Handler ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    // 1. JWT validation
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return errRes('Unauthorised', 401);

    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) return errRes('Unauthorised — invalid session', 401);

    // 2. Resolve tier-based daily limit
    const { data: profile } = await sb
      .from('profiles')
      .select('tier, subscription_expires_at')
      .eq('id', user.id)
      .maybeSingle();

    const dayLimit = resolveLimit(
      profile?.tier ?? null,
      profile?.subscription_expires_at ?? null
    );

    // 3. Check rate limit (READ ONLY — does not count anything yet)
    const rl = await checkRateLimit(user.id, dayLimit, sb);
    if (!rl.ok) return errRes(rl.reason ?? 'Rate limit exceeded', 429);

    // 4. Parse body
    const body: GeminiRequest = await req.json();
    if (!body.contents?.length) return errRes('contents array required', 400);
    if (JSON.stringify(body).length > 200_000) return errRes('Payload too large', 413);

    // 5. Model routing: summarize → flash, chat → primary + fallbacks
    let text: string | null = null;
    const errs: string[] = [];

    if (body.task === 'summarize') {
      try { text = await withTimeout(callGoogle('gemini-flash-latest', body, 'FlashLite'), PROVIDER_TIMEOUT_MS, 'FlashLite'); } catch (e) { errs.push(`flash-lite: ${(e as Error).message}`); }
      if (!text) { try { text = await withTimeout(groq(body), PROVIDER_TIMEOUT_MS, 'Groq'); } catch (e) { errs.push(`groq: ${(e as Error).message}`); } }
    } else {
      const requestedModel = body.model ?? 'gemma-4-31b-it';
      try { text = await withTimeout(callGoogle(requestedModel, body, requestedModel), PROVIDER_TIMEOUT_MS, requestedModel); } catch (e) { errs.push(`${requestedModel}: ${(e as Error).message}`); }
      if (!text && requestedModel !== 'gemini-flash-latest') { try { text = await withTimeout(callGoogle('gemini-flash-latest', body, 'FlashLite'), PROVIDER_TIMEOUT_MS, 'FlashLite'); } catch (e) { errs.push(`flash-lite: ${(e as Error).message}`); } }
      if (!text) { try { text = await withTimeout(groq(body), PROVIDER_TIMEOUT_MS, 'Groq'); } catch (e) { errs.push(`groq: ${(e as Error).message}`); } }
      if (!text) { try { text = await withTimeout(openRouter(body), PROVIDER_TIMEOUT_MS, 'OpenRouter'); } catch (e) { errs.push(`openrouter: ${(e as Error).message}`); } }
    }

    // If all backends failed, return an error WITHOUT incrementing the counter.
    // The user's message did not get a reply, so it should not cost a message.
    if (!text) return errRes(`All backends failed: ${errs.join(' | ')}`, 503);

    // 6. AI call succeeded — NOW increment the counter.
    //    One successful reply = one message consumed.
    await incrementRateLimit(user.id, rl.bucket, sb);

    // 7. Return response with usage metadata so the frontend counter updates
    const response = {
      candidates: [{ content: { parts: [{ text }] } }],
      usage: { today: rl.today + 1, limit: rl.limit },
    };

    return new Response(JSON.stringify(response), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (e) {
    console.error('[proxy] error:', e);
    return errRes((e as Error).message, 500);
  }
});
