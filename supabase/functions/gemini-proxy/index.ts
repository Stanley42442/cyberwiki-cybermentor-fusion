// supabase/functions/gemini-proxy/index.ts
// EDGE_FN_VERSION: 2026-10-19a-ns-global-deadline — bump
// this string on every future edit so `grep EDGE_FN_VERSION` on the deployed/
// committed file always tells you, in one second, whether the version you
// think you deployed is the one that's actually there.
// ─────────────────────────────────────────────────────────────────────────────
// 2026-07-04b changes:
//   - NVIDIA NIM / OpenRouter per-key and overall timeouts increased.
//     Root cause: 550B free-tier community endpoints legitimately need 30-60s+
//     for first token. The previous 30s per-key limit was barely enough (one
//     success at ~27.4s; all others timed out at exactly 30s). Inactivity
//     timer raised from 15s to 25s — 550B models can pause mid-paragraph.
//     New streaming timeouts:
//       Tier 1 NVIDIA NIM:  60s/key → 90s overall  (was 30s/60s)
//       Tier 2 OR Ultra:    50s/key → 75s overall  (was 30s/45s)
//       Tier 3 OR Super:    35s/key → 55s overall  (was 20s/30s)
//       Tier 4 Gemma:       30s/key → 60s overall  (was 20s/45s — was timing out)
//       Tier 5 Flash-lite:  unchanged (8s/18s — fast and reliable)
//   - NVIDIA token-trimming bug fixed: callNvidia + callNvidiaStream were
//     calling buildGroqMessages(req, modelId) where modelId is the NVIDIA
//     model string. groqTpmCap() has no entry for that string and falls through
//     to the default `return 8000`, so the entire conversation history was
//     being trimmed to an 8K token budget — identical to Groq's free-tier cap.
//     The system prompt alone is ~1750 tokens, leaving very little room for
//     conversation history and causing short/truncated model responses.
//     Fix: both now pass 'openrouter-nocap' so no trimming is applied.
//
// 2026-07-04 changes:
//   - Tier order reversed: NVIDIA NIM is now tier 1 (primary), OpenRouter tiers
//     2+3, Gemma tier 4, Flash-lite tier 5. Reason: Gemma/Flash-lite have an
//     8192 max output token ceiling at Google AI Studio regardless of what we
//     request. NVIDIA Nemotron-550B supports 32K+ output, so more thorough
//     teaching blocks are possible as the PRIMARY path, not just fallback.
//     The 40 RPM shared cap on NVIDIA NIM is accepted at tier 1 by design —
//     the platform will observe real failure rates in logs and can adjust.
//   - callNvidiaStream upgraded to full Gemini-parity:
//       • perKeyTimeoutMs + overallDeadlineMs (replaces shared external signal)
//       • Per-key AbortController + two-phase timer (phase 1: first-token,
//         phase 2: 15s inactivity) — identical to callGeminiStream
//       • Consecutive 5xx fast-bail after 2 server errors
//       • Full [RESPONSE_START] marker handling with raw-forward fallback and
//         system_logs diagnostic write on marker-miss
//   - callOpenRouterStream upgraded identically — same Gemini-parity pattern
//   - callNvidia (non-streaming) upgraded: per-key AbortController + overall
//     deadline (previously outer withTimeout() covered the whole loop — one
//     slow key starved the rest of the rotation)
//   - callOpenRouter (non-streaming) upgraded: per-key AbortController + overall
//     deadline (same issue as callNvidia)
//   - Non-streaming chat path reordered to match streaming: NVIDIA first
//   - System-task branch unchanged — flash-lite is correct primary for
//     background ops (fast, cheap, no depth needed)
//   - maxOutputTokens on main teaching calls raised 8192→16384 (frontend change)
//     so NVIDIA/OR fallbacks can now produce longer responses too.
//
// 2026-07-02 changes:
//   - Groq replaced by OpenRouter at tiers 4 & 5 (streaming), tiers 3 & 4
//     (non-streaming chat), and tier 2 (system-task fallback).
//     Reason: both Groq models share an 8K TPM cap. Real tutoring prompts
//     exceed 13K tokens (confirmed in HAR), so Groq tiers were phantom —
//     they pre-flight-skipped on every real session. OpenRouter is billed
//     per-token with no burst cap, so a 13K prompt just costs more; it
//     never 413s. Using two Groq models as tiers 4+5 was also single-basket
//     — now tiers 1-5 span four independent providers: Google, Google, NVIDIA,
//     OpenRouter, OpenRouter.
//   - Added callOpenRouter (non-streaming) and callOpenRouterStream (streaming).
//     Both are OpenAI-compatible, identical structure to Groq variants but
//     without TPM cap logic (not needed). OPENROUTER_API_KEYS secret (comma-
//     separated) mirrors NVIDIA_API_KEYS / GEMINI_API_KEYS pattern.
//   - Added callNvidia (non-streaming) so NVIDIA can serve the system-task
//     branch and the non-streaming chat branch, not just streaming.
//   - System-task branch upgraded: flash-lite → NVIDIA (non-stream) →
//     OpenRouter mistral-nemo. Fast-bail added: if 2+ consecutive HTTP 5xx
//     from Google, stop retrying Google keys immediately and move on.
//   - Streaming tiers 4+5 now: OpenRouter gemini-2.0-flash-001 (tier 4,
//     30s) → OpenRouter mistral-nemo (tier 5, 20s).
//   - Non-streaming chat tiers 3+4 now: NVIDIA → OpenRouter gemini-2.0-flash.
//   - Topic-intro misroute fix: CourseTutorPage + TutorPage were calling
//     task:'system' for real teaching content (confirmed root cause of
//     "AI unavailable" 503s during Google flash-lite outages). Fixed on the
//     client side — task:'chat' for all content generation.
//   - callGroq / callGroqStream kept in source but unused — remove when Groq
//     is fully decommissioned and GROQ_API_KEY secret is revoked.
//   - Groq TPM cap functions (groqTpmCap, groqMaxTokens, buildGroqMessages)
//     retained because callNvidia + callOpenRouter reuse buildGroqMessages
//     for Gemini→OpenAI message format conversion.
//
// 2026-07-01 changes:
//   - gemma-4-31b-it per-key timeout raised 12s→20s, overall ceiling 35s→45s.
//     12s was clipping legitimate responses — gemma's real latency is 7-15s
//     per this file's own header notes, so 12s had near-zero margin. Worst-
//     case total streaming chain latency is now ~20+8+30+15+10=83s, still
//     comfortably under Supabase's 150s request-idle-timeout ceiling.
//   - Tier 3 swapped from OpenRouter (nemotron-3-super-120b-a12b:free) to
//     NVIDIA NIM direct (nemotron-3-ultra-550b-a55b via integrate.api.nvidia.com).
//     This finishes a migration that was previously only wired into the
//     diagnostic test function, not the real streaming/chat paths — see
//     callNvidiaStream() below. Kept at tier 3, NOT promoted ahead of
//     flash-lite: NVIDIA NIM's free tier has a 40 RPM cap shared across the
//     WHOLE platform, which is thin for a position that receives all
//     overflow traffic after just one failed model rather than two. Revisit
//     promotion once the new `[proxy] served by` logs give real latency/
//     success-rate data for this tier.
//
// GROQ MODEL SWAP (2026-06-30): Groq announced deprecation of
// llama-3.3-70b-versatile and llama-3.1-8b-instant on 2026-06-17. Both
// replaced below with Groq's recommended successors — openai/gpt-oss-120b
// and openai/gpt-oss-20b respectively. Tested working, but note the TPM caps
// changed too: both new models are 8,000 TPM on the free tier (the old
// models were 12,000/6,000 — see groqTpmCap() below, already updated).
//
// Two task types:
//
//   task: 'chat' (default) — student-facing AI reply, counts against daily limit.
//     Streaming path (per-tier fresh-clock architecture):
//       1. nvidia/nemotron-3-ultra-550b                NVIDIA NIM    ~30s/key, 60s overall — primary, 32K output
//       2. nvidia/nemotron-3-ultra-550b-a55b:free      OpenRouter    ~30s/key, 45s overall — OR relay, no cap
//       3. nvidia/nemotron-3-super-120b-a12b:free      OpenRouter    ~20s/key, 30s overall — fast-bail on 5xx
//       4. gemma-4-31b-it                              Google        ~20s/key, 45s overall — 8192 output ceiling
//       5. gemini-3.1-flash-lite                       Google        ~8s/key, 18s overall  — fast, 8192 ceiling
//     Non-streaming path (grading, topic intros):
//       1. nvidia/nemotron-3-ultra-550b                NVIDIA NIM
//       2. nvidia/nemotron-3-ultra-550b-a55b:free      OpenRouter
//       3. nvidia/nemotron-3-super-120b-a12b:free      OpenRouter
//       4. gemma-4-31b-it                              Google
//       5. gemini-3.1-flash-lite                       Google
//
//   task: 'system' — background operations (conversation condense, learner
//     profile update, session-state extraction). NOT counted against daily limit.
//     Fast-bail: stop retrying Google keys after 2 consecutive HTTP 5xx.
//       1. gemini-3.1-flash-lite           Google
//       2. nvidia/nemotron-3-ultra-550b    NVIDIA NIM    (non-streaming)
//       3. nvidia/nemotron-3-super-120b-a12b:free  OpenRouter    (non-streaming, last resort)
//
// Timeout strategy (per-key, not one shared clock):
//   - Previously each Google model got ONE timeout covering its entire 6-key
//     loop (e.g. 40s total for gemma). If Google was slow that day, the first
//     1-2 keys could eat the whole budget and keys 3-6 never even got tried —
//     "gemma timed out" usually meant "the first key was slow," not "gemma is
//     down." Every key deserves a fair shot.
//   - Fix: callGoogle/callGeminiStream now take (perKeyTimeoutMs,
//     overallDeadlineMs). Each key gets its own perKeyTimeoutMs slice via a
//     fresh AbortController; an overall deadline still bounds the worst case
//     (every key being slow) so the chain can't hang indefinitely and still
//     moves on to the next model in bounded time.
//   - gemma-4-31b-it: 20s/key, 45s overall ceiling (raised 2026-07-01 — 12s was clipping legitimate 7-15s responses).
//   - gemini-3.1-flash-lite: 8s/key, 18s overall ceiling.
//
// Marker-miss diagnostics:
//   - The streaming path requires the model to emit a literal [RESPONSE_START]
//     marker before anything is forwarded to the student (it filters out
//     pre-marker "thinking" text). When a model responds successfully but
//     never emits the marker, the OLD code logged only "no [RESPONSE_START]
//     emitted" and discarded the actual text — impossible to tell afterward
//     whether the model genuinely forgot, used a near-miss variant (extra
//     whitespace, bold formatting), or got safety-filtered. Rotating to a
//     different API key does NOT help here — the marker miss is a property of
//     the model's response to that prompt, not of which key carried the
//     request, so retrying with key 2-6 just asks the same question again and
//     burns quota for nothing.
//   - Fix: callGeminiStream now accepts an optional `sb` client and, on a
//     marker miss, writes a diagnostic row (model, key suffix, raw response
//     snippet) directly to `system_logs` — visible in the admin LogViewerPanel
//     — so the next occurrence is debuggable instead of a guess.
//
// Groq max_tokens reservation fix:
//   - Groq's TPM cap covers (actual input tokens sent) + (max_tokens reserved
//     for the reply) as ONE combined budget, not two separate ceilings. The
//     old code always requested the client's full maxOutputTokens (8192)
//     regardless of how much input was already trimmed — so even a
//     well-trimmed request could blow the cap purely on the output
//     reservation. Confirmed via test-groq-budget.mjs against the original
//     llama models: the smaller model (6,000 TPM cap at the time) 413'd on
//     every call because the trimmed input + the untouched 8192 max_tokens
//     always exceeded the cap by itself. Same structural risk applies to
//     openai/gpt-oss-20b and openai/gpt-oss-120b now (both 8,000 TPM).
//   - Fix: groqMaxTokens() caps max_tokens to whatever headroom is actually
//     left under the model's TPM cap after the real input size, with a
//     safety margin for Groq's real tokenizer running slightly higher than
//     our chars/4 estimate.
//   - Note: openai/gpt-oss-120b's 8,000 TPM cap is a single shared pool
//     for the WHOLE account, not per-request — two students hitting the Groq
//     fallback in the same 60s window can still 429 each other even with
//     max_tokens sized correctly. That's a capacity ceiling, not a sizing
//     bug, and isn't something this fix can solve on its own.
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
//
// perKeyTimeoutMs: each key gets its OWN AbortController slice — a slow key
//   can no longer eat the time budget meant for the other 5.
// overallDeadlineMs: still bounds the worst case (every key slow at once) so
//   the chain reliably moves on to the next model instead of grinding through
//   all keys regardless of elapsed time.
async function callGoogle(
  modelId: string,
  req: GeminiRequest,
  perKeyTimeoutMs: number,
  overallDeadlineMs: number,
): Promise<string> {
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
  const deadline = Date.now() + overallDeadlineMs;
  let consecutiveServerErrors = 0;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errs.push(`…${key.slice(-4)}: skipped — ${overallDeadlineMs}ms overall deadline exhausted`);
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${key}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }
      );
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] ${modelId} HTTP ${r.status} on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        if (r.status >= 500) consecutiveServerErrors++; else consecutiveServerErrors = 0;
        if (consecutiveServerErrors >= 2) {
          errs.push(`(bailed after ${consecutiveServerErrors} consecutive ${r.status}s — server-side issue, not key-specific)`);
          break;
        }
        continue;
      }
      consecutiveServerErrors = 0;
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
    } finally {
      clearTimeout(timer);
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
  // Conservative estimate — real tokenizers on structured English text with
  // code/markdown run at ~3 chars/token, not 4. Using 4 caused systematic
  // under-counting that left Groq's TPM cap math optimistic by ~30%, allowing
  // requests through that the actual tokenizer then rejected with HTTP 413.
  return Math.ceil(s.length / 3);
}

function buildGroqMessages(
  req: GeminiRequest,
  modelId: string,
): { messages: { role: string; content: string }[]; inputTokens: number } {
  const sys = req.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
  const sysTokens = estimateTokens(sys);
  // Leave headroom for the system prompt itself + the model's own reply.
  const cap = groqTpmCap(modelId);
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
  const messages = [
    ...(sys ? [{ role: 'system', content: sys }] : []),
    ...kept.map(c => ({
      role: c.role === 'model' ? 'assistant' : 'user',
      content: c.parts.map(p => p.text).join(''),
    })),
  ];
  // Real input size actually being sent — used by groqMaxTokens() below to
  // size the OUTPUT reservation correctly, not just the input trim.
  return { messages, inputTokens: sysTokens + used };
}

function groqTpmCap(modelId: string): number {
  // openai/gpt-oss-120b and openai/gpt-oss-20b are both 8,000 TPM on Groq's
  // free tier as of 2026-06-30. For OpenRouter (passed as 'openrouter-nocap')
  // there is no TPM cap — return a large sentinel so buildGroqMessages does
  // no trimming and passes the full prompt through.
  if (modelId === 'openrouter-nocap') return 999_999;
  if (modelId === 'openai/gpt-oss-120b' || modelId === 'openai/gpt-oss-20b') return 8000;
  return 8000;
}

// ── Groq max_tokens reservation fix ───────────────────────────────────────────
// Groq's TPM limit is (real input tokens) + (max_tokens reserved for the
// reply) as ONE combined budget per request — not two separate ceilings.
// buildGroqMessages() above only ever solved half of that: it trims the
// INPUT to fit a budget, but the old code still requested the client's full
// maxOutputTokens (typically 8192) on top, unmodified, regardless of how
// much headroom that left. A perfectly-trimmed request could still blow the
// cap purely on the output reservation — this was a structural guarantee of
// failure for llama-3.1-8b-instant (6,000 TPM), since its system prompt
// alone is already ~1,750+ tokens, well before any output is reserved.
// Confirmed via test-groq-budget.mjs: Step 1 (max_tokens unmodified) 413'd
// on 8b-instant; Step 2 (max_tokens capped to fit) returned 200 for the
// identical input.
function groqMaxTokens(modelId: string, inputTokens: number, requested: number): number {
  const cap = groqTpmCap(modelId);
  // Headroom for Groq's real tokenizer counting more tokens than our
  // chars/3 estimate (actual ratio closer to 2.5 chars/token on structured
  // English + code). 1500 keeps us safely under the cap even when the
  // system prompt is 7-8K tokens (tutor prompt is ~8500 chars ≈ 2800 tokens
  // but Groq counts higher). Prevents guaranteed 413s on the tutor endpoint.
  const safetyMargin = 1500;
  const headroom = cap - inputTokens - safetyMargin;
  // Never reserve fewer than 256 tokens for a reply, never more than what
  // was actually requested.
  return Math.max(256, Math.min(requested, headroom));
}

async function callGroq(modelId: string, req: GeminiRequest): Promise<string> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new Error('GROQ_API_KEY not set');
  const { messages: msgs, inputTokens } = buildGroqMessages(req, modelId);
  // Pre-flight: same check as callGroqStream — skip guaranteed 413s early.
  const groqCapNS = groqTpmCap(modelId);
  if (inputTokens >= groqCapNS - 500) {
    throw new Error(
      `${modelId}: prompt too large — est. ${inputTokens} tokens, cap ${groqCapNS} (skip to avoid guaranteed 413)`
    );
  }
  const maxTokens = groqMaxTokens(modelId, inputTokens, req.generationConfig?.maxOutputTokens ?? 8192);
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: modelId,
      messages: msgs,
      max_tokens: maxTokens,
      temperature: req.generationConfig?.temperature ?? 0.9,
    }),
  });
  if (!r.ok) throw new Error(`Groq/${modelId} HTTP ${r.status}: ${await r.text()}`);
  const d = await r.json();
  const t = d.choices?.[0]?.message?.content;
  if (!t) throw new Error(`Groq/${modelId} empty response`);
  return t;
}

// ── Provider: NVIDIA NIM (non-streaming) ──────────────────────────────────────
// Non-streaming equivalent of callNvidiaStream. Upgraded to match callGoogle's
// per-key AbortController pattern: each key gets its own timeout slice so one
// slow key cannot exhaust the time budget meant for the others.
async function callNvidia(
  modelId: string,
  req: GeminiRequest,
  perKeyTimeoutMs = 30_000,
  overallDeadlineMs = 60_000,
): Promise<string> {
  const keysRaw = Deno.env.get('NVIDIA_API_KEYS') ?? '';
  const keys = keysRaw.split(',').map(k => k.trim()).filter(Boolean);
  if (!keys.length) throw new Error('NVIDIA_API_KEYS not set');
  const { messages: msgs } = buildGroqMessages(req, 'openrouter-nocap');
  const maxTokens = req.generationConfig?.maxOutputTokens ?? 4096;
  const errs: string[] = [];
  const deadline = Date.now() + overallDeadlineMs;
  let consecutive5xx = 0;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { errs.push(`overall ${overallDeadlineMs}ms deadline exhausted`); break; }
    if (consecutive5xx >= 2) {
      errs.push(`fast-bail after ${consecutive5xx} consecutive 5xx`);
      console.warn('[proxy] NVIDIA NIM (non-stream): fast-bail after 2 consecutive 5xx');
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
    try {
      const r = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          messages: msgs,
          max_tokens: maxTokens,
          temperature: req.generationConfig?.temperature ?? 0.9,
          stream: false,
          ...(modelId.startsWith('nvidia/') || modelId.startsWith('deepseek-ai/') ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
      });
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] NVIDIA NIM (non-stream) HTTP ${r.status} on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        if (r.status >= 500) consecutive5xx++; else consecutive5xx = 0;
        continue;
      }
      consecutive5xx = 0;
      const d = await r.json();
      const t = d.choices?.[0]?.message?.content as string | undefined;
      if (!t) { errs.push(`…${key.slice(-4)}: empty response`); continue; }
      return t;
    } catch (e) {
      console.warn(`[proxy] NVIDIA NIM (non-stream) key …${key.slice(-4)} threw:`, (e as Error).message);
      errs.push(`…${key.slice(-4)}: ${(e as Error).message}`);
    } finally { clearTimeout(timer); }
  }
  throw new Error(`NVIDIA NIM (non-stream) all keys failed: ${errs.join(' | ')}`);
}

// ── Provider: OpenRouter (OpenAI-compatible, no TPM cap) ─────────────────────
// OpenRouter routes to many providers under one API key. No burst TPM cap —
// billed per-token. Tiers 4+5 in the streaming chain, tier 4 in non-streaming
// chat, tier 3 in the system-task branch.
// OPENROUTER_API_KEYS secret: comma-separated, same pattern as NVIDIA_API_KEYS.
const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const OPENROUTER_REFERER = 'https://uniportcyber.vercel.app';

function parseOpenRouterKeys(): string[] {
  return (Deno.env.get('OPENROUTER_API_KEYS') ?? '')
    .split(',').map(k => k.trim()).filter(Boolean);
}

async function callOpenRouter(
  modelId: string,
  req: GeminiRequest,
  perKeyTimeoutMs = 30_000,
  overallDeadlineMs = 45_000,
): Promise<string> {
  const keys = parseOpenRouterKeys();
  if (!keys.length) throw new Error('OPENROUTER_API_KEYS not set');
  const { messages: msgs } = buildGroqMessages(req, 'openrouter-nocap');
  const maxTokens = req.generationConfig?.maxOutputTokens ?? 4096;
  const errs: string[] = [];
  const deadline = Date.now() + overallDeadlineMs;
  let consecutive5xx = 0;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) { errs.push(`overall ${overallDeadlineMs}ms deadline exhausted`); break; }
    if (consecutive5xx >= 2) {
      errs.push(`fast-bail after ${consecutive5xx} consecutive 5xx on OpenRouter/${modelId}`);
      console.warn(`[proxy] OpenRouter/${modelId} (non-stream): fast-bail after ${consecutive5xx} consecutive 5xx`);
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
    try {
      const r = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': OPENROUTER_REFERER,
          'X-Title': 'CyberWiki CyberMentor',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          messages: msgs,
          max_tokens: maxTokens,
          temperature: req.generationConfig?.temperature ?? 0.9,
          stream: false,
        }),
      });
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] OpenRouter/${modelId} HTTP ${r.status} on key …${key.slice(-4)}, trying next`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        if (r.status >= 500) consecutive5xx++; else consecutive5xx = 0;
        continue;
      }
      consecutive5xx = 0;
      const d = await r.json();
      const t = d.choices?.[0]?.message?.content as string | undefined;
      if (!t) { errs.push(`…${key.slice(-4)}: empty response`); continue; }
      return t;
    } catch (e) {
      console.warn(`[proxy] OpenRouter/${modelId} key …${key.slice(-4)} threw:`, (e as Error).message);
      errs.push(`…${key.slice(-4)}: ${(e as Error).message}`);
    } finally { clearTimeout(timer); }
  }
  throw new Error(`OpenRouter/${modelId} all keys failed: ${errs.join(' | ')}`);
}

// callOpenRouterStream: upgraded to full Gemini-parity.
//   - perKeyTimeoutMs / overallDeadlineMs: replaces single shared AbortSignal.
//     Each key now gets its own AbortController so one slow key cannot exhaust
//     the time budget meant for the others.
//   - Two-phase timer: phase 1 aborts if no first token arrives within sliceMs;
//     phase 2 arms a 15s inactivity detector once the first token is forwarded.
//   - Full [RESPONSE_START] marker handling with raw-forward fallback, identical
//     to callGeminiStream — now that OR models are primary tiers they must handle
//     the marker the same way Google models do.
//   - Consecutive 5xx fast-bail retained.
async function callOpenRouterStream(
  modelId: string,
  req: GeminiRequest,
  ctrl: ReadableStreamDefaultController<Uint8Array>,
  enc: TextEncoder,
  perKeyTimeoutMs: number,
  overallDeadlineMs: number,
  sb?: ReturnType<typeof createClient>,
): Promise<void> {
  const keys = parseOpenRouterKeys();
  if (!keys.length) throw new Error('OPENROUTER_API_KEYS not set');
  const { messages: msgs } = buildGroqMessages(req, 'openrouter-nocap');
  const maxTokens = req.generationConfig?.maxOutputTokens ?? 4096;
  const errs: string[] = [];
  const deadline = Date.now() + overallDeadlineMs;
  let consecutive5xx = 0;
  const STREAM_MARKER = '[RESPONSE_START]';

  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errs.push(`…${key.slice(-4)}: skipped — ${overallDeadlineMs}ms overall deadline exhausted`);
      break;
    }
    if (consecutive5xx >= 2) {
      errs.push(`fast-bail after ${consecutive5xx} consecutive 5xx on OpenRouter/${modelId}`);
      console.warn(`[proxy] OpenRouter/${modelId}: fast-bail after ${consecutive5xx} consecutive 5xx`);
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();

    let phaseOneTimer: ReturnType<typeof setTimeout> | null = setTimeout(
      () => controller.abort(new Error(`no first token after ${sliceMs}ms`)), sliceMs
    );
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    const INACTIVITY_MS = 15_000;
    const switchToInactivityMode = () => {
      if (phaseOneTimer !== null) { clearTimeout(phaseOneTimer); phaseOneTimer = null; }
      inactivityTimer = setTimeout(
        () => controller.abort(new Error('15s inactivity mid-stream — model went silent')), INACTIVITY_MS
      );
    };
    const resetInactivity = () => {
      if (inactivityTimer !== null) {
        clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(
          () => controller.abort(new Error('15s inactivity mid-stream — model went silent')), INACTIVITY_MS
        );
      }
    };

    let forwardedAny = false;
    let rawAccum = '';
    let markerFound = false;

    try {
      const r = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': OPENROUTER_REFERER,
          'X-Title': 'CyberWiki CyberMentor',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          messages: msgs,
          max_tokens: maxTokens,
          temperature: req.generationConfig?.temperature ?? 0.9,
          stream: true,
        }),
      });
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] OpenRouter/${modelId} HTTP ${r.status} on key …${key.slice(-4)}, trying next`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        if (r.status >= 500) consecutive5xx++; else consecutive5xx = 0;
        continue;
      }
      consecutive5xx = 0;
      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let gotDone = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6).trim();
          if (payload === '[DONE]') { gotDone = true; break; }
          try {
            const j = JSON.parse(payload);
            const chunk = j.choices?.[0]?.delta?.content;
            if (chunk) {
              if (rawAccum.length < 50_000) rawAccum += chunk;
              if (markerFound) {
                resetInactivity();
                ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`));
                forwardedAny = true;
              } else if (chunk.includes(STREAM_MARKER)) {
                markerFound = true;
                const afterMarker = chunk.split(STREAM_MARKER).slice(1).join(STREAM_MARKER).trimStart();
                if (afterMarker) {
                  switchToInactivityMode();
                  ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: afterMarker })}\n\n`));
                  forwardedAny = true;
                }
              } else if (rawAccum.length >= 1500) {
                // Early-forward: same logic as Gemma path
                markerFound = true;
                switchToInactivityMode();
                const earlyPayload = rawAccum.length > chunk.length ? rawAccum : chunk;
                ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: "[RESPONSE_START]\n" + earlyPayload })}\n\n`));
                forwardedAny = true;
                console.info(`[proxy] OpenRouter/${modelId} key …${key.slice(-4)}: early-forward at ${rawAccum.length} chars — forwarding accumulated + live`);
              }
            }
          } catch { /* skip malformed SSE lines */ }
        }
        if (gotDone) break;
      }
      // Marker-miss handling — identical to callGeminiStream
      if (!forwardedAny) {
        if (rawAccum) {
          console.warn(`[proxy] OpenRouter/${modelId} key …${key.slice(-4)}: no [RESPONSE_START] marker, injecting and forwarding ${rawAccum.length}-char raw response`);
          if (sb) {
            sb.from('system_logs').insert({
              ts: new Date().toISOString(), level: 'warn',
              module: 'gemini-proxy:marker-miss',
              msg: `OpenRouter/${modelId} responded without marker — injected, raw-forwarded`,
              data: { modelId, keySuffix: key.slice(-4), rawLength: rawAccum.length, rawSnippet: rawAccum.slice(0, 300) },
            }).then(({ error }: { error: { message: string } | null }) => {
              if (error) console.error('[proxy] failed to log marker-miss:', error.message);
            });
          }
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: `[RESPONSE_START]\n${rawAccum}` })}\n\n`));
          return;
        }
        errs.push(`…${key.slice(-4)}: empty stream`);
        continue;
      }
      return;
    } catch (e) {
      if (forwardedAny) throw e;
      console.warn(`[proxy] OpenRouter/${modelId} key …${key.slice(-4)}: ${(e as Error).message}, trying next key`);
      errs.push(`…${key.slice(-4)}: ${(e as Error).message}`);
      continue;
    } finally {
      if (phaseOneTimer !== null) clearTimeout(phaseOneTimer);
      if (inactivityTimer !== null) clearTimeout(inactivityTimer);
    }
  }
  throw new Error(`OpenRouter/${modelId} all keys failed: ${errs.join(' | ')}`);
}

// ── Streaming helpers ────────────────────────────────────────────────────────
// callGeminiStream: Gemini with ?alt=sse returns standard SSE format
//
// perKeyTimeoutMs / overallDeadlineMs: same per-key + overall-deadline
// strategy as callGoogle above.
// sb (optional): when provided, a marker-miss (model responded but never
// emitted [RESPONSE_START]) is logged to `system_logs` with a raw-text
// snippet — visible in the admin LogViewerPanel — instead of just discarding
// the response with no trace of what the model actually said.
async function callGeminiStream(
  modelId: string,
  req: GeminiRequest,
  ctrl: ReadableStreamDefaultController<Uint8Array>,
  enc: TextEncoder,
  perKeyTimeoutMs: number,
  overallDeadlineMs: number,
  sb?: ReturnType<typeof createClient>,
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
  const deadline = Date.now() + overallDeadlineMs;
  let consecutiveServerErrors = 0;
  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errs.push(`…${key.slice(-4)}: skipped — ${overallDeadlineMs}ms overall deadline exhausted`);
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();

    // Two-phase timer:
    //   Phase 1 — time-to-first-token: abort if the model doesn't emit any
    //             forwarded content within sliceMs (handles stuck connections,
    //             quota exhaustion, models that never start responding).
    //   Phase 2 — inactivity: once the first token is forwarded, cancel Phase 1
    //             and arm a 15s silence detector that resets on every chunk.
    //             This lets gemma stream for several minutes as long as tokens
    //             keep flowing — the abort only fires on genuine mid-stream hangs.
    // IMPORTANT: both variables are declared here (outer block), not inside try{},
    // so switchToInactivityMode() and the finally{} can always access them.
    let phaseOneTimer: ReturnType<typeof setTimeout> | null = setTimeout(
      () => controller.abort(new Error(`no first token after ${sliceMs}ms`)), sliceMs
    );
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    const INACTIVITY_MS = 15_000;

    const switchToInactivityMode = () => {
      if (phaseOneTimer !== null) { clearTimeout(phaseOneTimer); phaseOneTimer = null; }
      inactivityTimer = setTimeout(
        () => controller.abort(new Error('15s inactivity mid-stream — model went silent')), INACTIVITY_MS
      );
    };
    const resetInactivity = () => {
      if (inactivityTimer !== null) {
        clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(
          () => controller.abort(new Error('15s inactivity mid-stream — model went silent')), INACTIVITY_MS
        );
      }
    };

    let forwardedAny = false;
    // Full-response accumulator — no length cap, unlike the old 1000-char diagnostic
    // buffer. We now use this as a FALLBACK: if the model responds but never emits
    // [RESPONSE_START], we forward the raw accumulated text rather than discarding
    // the entire response. The frontend's stripAIThinking already handles cleaning
    // up any thinking-text preamble. Discarding = "AI unavailable"; raw forward =
    // student gets an answer, maybe with a few thinking lines the frontend strips.
    let rawAccum = '';
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:streamGenerateContent?key=${key}&alt=sse`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }
      );
      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] ${modelId} HTTP ${r.status} on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        consecutiveServerErrors++;
        // HTTP 500/503 = Google server-side error — ALL keys will get the same
        // response because this is a server-side condition, not a per-key issue.
        // Retrying keys 2-6 just wastes 40+ more seconds before the inevitable
        // failure (confirmed by logs: HTTP 500 on …jFrQ then …rpbE same session).
        // Bail out to the next model after 2 consecutive 5xx errors.
        if (r.status >= 500 && consecutiveServerErrors >= 2) {
          errs.push(`(bailed after ${consecutiveServerErrors} consecutive ${r.status}s — server-side issue, not key-specific)`);
          break;
        }
        continue;
      }
      consecutiveServerErrors = 0;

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
            if (rawAccum.length < 50_000) rawAccum += t; // cap only against pathological responses

            if (markerFound) {
              // Marker already seen — forward everything normally
              resetInactivity();
              ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: t })}\n\n`));
              forwardedAny = true;
            } else if (t.includes(STREAM_MARKER)) {
              // Marker found in this chunk — forward only the part after it
              markerFound = true;
              const afterMarker = t.split(STREAM_MARKER).slice(1).join(STREAM_MARKER).trimStart();
              if (afterMarker) {
                switchToInactivityMode();  // first real token — switch to inactivity phase
                ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: afterMarker })}\n\n`));
                forwardedAny = true;
              }
            } else if (rawAccum.length >= 1500) {
              // Early-forward: model has streamed 1500+ chars without emitting the
              // marker. It's not going to. Inject the marker synthetically, discard
              // the accumulated thinking preamble, and forward this chunk and all
              // subsequent ones live. Student sees content after ~5-10s instead of
              // waiting 60-80s for the entire response to complete first.
              markerFound = true;
              switchToInactivityMode();
              // Forward rawAccum so no teaching content is lost; stripAIThinking on the
              // frontend will strip any thinking bullets that were inside it.
              const earlyPayload = rawAccum.length > t.length ? rawAccum : t;
              ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: "[RESPONSE_START]\n" + earlyPayload })}\n\n`));
              forwardedAny = true;
              console.info(`[proxy] ${modelId} key …${key.slice(-4)}: early-forward triggered at ${rawAccum.length} chars — forwarding accumulated + live`);
            }
            // else: marker not yet found and under threshold — drop this chunk (pre-marker thinking)
          } catch { /* skip malformed SSE lines */ }
        }
      }
      // ── Marker-miss handling ─────────────────────────────────────────────
      // The model responded (HTTP 200, stream complete) but never emitted
      // [RESPONSE_START]. Two cases:
      //
      // Case A — rawAccum has content: the model gave a real answer but
      //   ignored the marker instruction. Forward the raw text; the frontend's
      //   stripAIThinking already handles cleaning up any thinking preamble.
      //   "Student sees answer with possible thinking lines stripped" is far
      //   better than "AI unavailable". Don't try the next key — the marker
      //   miss is a model-level compliance issue, not a key-specific one.
      //   Key 2 of the same model will make the same choice on the same prompt.
      //
      // Case B — rawAccum is empty: the model returned an empty stream.
      //   That's a genuine key/quota issue; trying the next key is correct.
      if (!forwardedAny) {
        if (rawAccum) {
          console.warn(`[proxy] ${modelId} key …${key.slice(-4)}: no [RESPONSE_START] marker, injecting marker and forwarding ${rawAccum.length}-char raw response as fallback`);
          if (sb) {
            sb.from('system_logs').insert({
              ts: new Date().toISOString(),
              level: 'warn',
              module: 'gemini-proxy:marker-miss',
              msg: `${modelId} responded without marker — marker injected, raw-forwarded to student`,
              data: { modelId, keySuffix: key.slice(-4), rawLength: rawAccum.length, rawSnippet: rawAccum.slice(0, 300) },
            }).then(({ error }: { error: { message: string } | null }) => {
              if (error) console.error('[proxy] failed to log marker-miss diagnostic:', error.message);
            });
          }
          // Prepend the marker so the frontend's streaming display, stripAIThinking,
          // and parseBlockGate all work exactly as normal. Without the marker:
          //   • onChunk callback never sets streamRecvRef → student sees nothing live
          //   • stripAIThinking Layer 1 falls through to heuristic layers (less reliable)
          // With it, the frontend treats this identically to a model that complied.
          const markedContent = `[RESPONSE_START]\n${rawAccum}`;
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: markedContent })}\n\n`));
          return; // treated as success — student gets an answer
        }
        // Case B: empty stream — try next key
        console.warn(`[proxy] ${modelId} on key …${key.slice(-4)}: empty stream (no content, no marker), trying next key`);
        errs.push(`…${key.slice(-4)}: empty stream`);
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
    } finally {
      if (phaseOneTimer !== null) clearTimeout(phaseOneTimer);
      if (inactivityTimer !== null) clearTimeout(inactivityTimer);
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
  const { messages: msgs, inputTokens } = buildGroqMessages(req, modelId);
  // Pre-flight: skip this model entirely if the prompt is already too large.
  // If estimated input ≥ cap − 500 there's no headroom for any output at all,
  // and Groq will 413 regardless of what max_tokens we send. Throwing here
  // lets the tier fall through to the next model without burning 5-15s on a
  // guaranteed HTTP 413 round-trip.
  const groqCap = groqTpmCap(modelId);
  if (inputTokens >= groqCap - 500) {
    throw new Error(
      `${modelId}: prompt too large — est. ${inputTokens} tokens, cap ${groqCap} (skip to avoid guaranteed 413)`
    );
  }
  const maxTokens = groqMaxTokens(modelId, inputTokens, req.generationConfig?.maxOutputTokens ?? 8192);
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    signal,
    body: JSON.stringify({
      model: modelId,
      messages: msgs,
      max_tokens: maxTokens,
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

// callNvidiaStream: NVIDIA NIM direct (integrate.api.nvidia.com).
// Now tier 1 (primary model). Upgraded to full Gemini-parity:
//   - perKeyTimeoutMs / overallDeadlineMs replace the old shared AbortSignal.
//   - Per-key AbortController + two-phase timer (same pattern as callGeminiStream).
//   - Consecutive 5xx fast-bail.
//   - Full [RESPONSE_START] marker handling with raw-forward fallback and
//     system_logs diagnostic write on marker-miss.
// Key rotation: comma-separated NVIDIA_API_KEYS in Supabase Edge Function secrets.
// Thinking disabled via chat_template_kwargs — keeps streaming free of <think> blocks.
async function callNvidiaStream(
  modelId: string,
  req: GeminiRequest,
  ctrl: ReadableStreamDefaultController<Uint8Array>,
  enc: TextEncoder,
  perKeyTimeoutMs: number,
  overallDeadlineMs: number,
  sb?: ReturnType<typeof createClient>,
): Promise<void> {
  const keysRaw = Deno.env.get('NVIDIA_API_KEYS') ?? '';
  const keys = keysRaw.split(',').map(k => k.trim()).filter(Boolean);
  if (!keys.length) throw new Error('NVIDIA_API_KEYS not set');

  const { messages: msgs } = buildGroqMessages(req, 'openrouter-nocap');
  const maxTokens = req.generationConfig?.maxOutputTokens ?? 4096;
  const errs: string[] = [];
  const deadline = Date.now() + overallDeadlineMs;
  let consecutiveServerErrors = 0;
  const STREAM_MARKER = '[RESPONSE_START]';

  for (const key of keys) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errs.push(`…${key.slice(-4)}: skipped — ${overallDeadlineMs}ms overall deadline exhausted`);
      break;
    }
    if (consecutiveServerErrors >= 2) {
      errs.push(`fast-bail after ${consecutiveServerErrors} consecutive 5xx`);
      console.warn('[proxy] NVIDIA NIM: fast-bail after 2 consecutive 5xx');
      break;
    }
    const sliceMs = Math.min(perKeyTimeoutMs, remaining);
    const controller = new AbortController();

    // Two-phase timer — identical to callGeminiStream
    let phaseOneTimer: ReturnType<typeof setTimeout> | null = setTimeout(
      () => controller.abort(new Error(`no first token after ${sliceMs}ms`)), sliceMs
    );
    let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
    const INACTIVITY_MS = 25_000;
    const switchToInactivityMode = () => {
      if (phaseOneTimer !== null) { clearTimeout(phaseOneTimer); phaseOneTimer = null; }
      inactivityTimer = setTimeout(
        () => controller.abort(new Error('25s inactivity mid-stream — model went silent')), INACTIVITY_MS
      );
    };
    const resetInactivity = () => {
      if (inactivityTimer !== null) {
        clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(
          () => controller.abort(new Error('25s inactivity mid-stream — model went silent')), INACTIVITY_MS
        );
      }
    };

    let forwardedAny = false;
    let rawAccum = '';
    let markerFound = false;

    try {
      const r = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelId,
          messages: msgs,
          max_tokens: maxTokens,
          temperature: req.generationConfig?.temperature ?? 0.9,
          stream: true,
          ...(modelId.startsWith('nvidia/') || modelId.startsWith('deepseek-ai/') ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
      });

      if (!r.ok) {
        const errText = await r.text();
        console.warn(`[proxy] NVIDIA NIM HTTP ${r.status} on key …${key.slice(-4)}, trying next key`);
        errs.push(`…${key.slice(-4)}: HTTP ${r.status} ${errText.slice(0, 150)}`);
        consecutiveServerErrors++;
        if (r.status === 503 && consecutiveServerErrors >= 2) {
          errs.push(`(bailed after ${consecutiveServerErrors} consecutive 503s)`);
          break;
        }
        continue;
      }
      consecutiveServerErrors = 0;

      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let gotDone = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6).trim();
          if (payload === '[DONE]') { gotDone = true; break; }
          try {
            const j = JSON.parse(payload);
            const chunk = j.choices?.[0]?.delta?.content;
            if (chunk) {
              if (rawAccum.length < 50_000) rawAccum += chunk;
              if (markerFound) {
                resetInactivity();
                ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`));
                forwardedAny = true;
              } else if (chunk.includes(STREAM_MARKER)) {
                markerFound = true;
                const afterMarker = chunk.split(STREAM_MARKER).slice(1).join(STREAM_MARKER).trimStart();
                if (afterMarker) {
                  switchToInactivityMode();
                  ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: afterMarker })}\n\n`));
                  forwardedAny = true;
                }
              } else if (rawAccum.length >= 1500) {
                // Early-forward: same logic as Gemma path
                markerFound = true;
                switchToInactivityMode();
                const earlyPayload = rawAccum.length > chunk.length ? rawAccum : chunk;
                ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: "[RESPONSE_START]\n" + earlyPayload })}\n\n`));
                forwardedAny = true;
                console.info(`[proxy] NVIDIA key …${key.slice(-4)}: early-forward at ${rawAccum.length} chars — forwarding accumulated + live`);
              }
            }
          } catch { /* skip malformed SSE lines */ }
        }
        if (gotDone) break;
      }

      // Marker-miss handling — identical to callGeminiStream
      if (!forwardedAny) {
        if (rawAccum) {
          console.warn(`[proxy] NVIDIA NIM key …${key.slice(-4)}: no [RESPONSE_START] marker, injecting and forwarding ${rawAccum.length}-char raw response`);
          if (sb) {
            sb.from('system_logs').insert({
              ts: new Date().toISOString(), level: 'warn',
              module: 'gemini-proxy:marker-miss',
              msg: `NVIDIA NIM responded without marker — injected, raw-forwarded`,
              data: { modelId, keySuffix: key.slice(-4), rawLength: rawAccum.length, rawSnippet: rawAccum.slice(0, 300) },
            }).then(({ error }: { error: { message: string } | null }) => {
              if (error) console.error('[proxy] failed to log marker-miss:', error.message);
            });
          }
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ text: `[RESPONSE_START]\n${rawAccum}` })}\n\n`));
          return;
        }
        errs.push(`…${key.slice(-4)}: empty stream`);
        continue;
      }
      return;

    } catch (e) {
      if (forwardedAny) throw e;
      console.warn(`[proxy] NVIDIA NIM key …${key.slice(-4)}: ${(e as Error).message}, trying next key`);
      errs.push(`…${key.slice(-4)}: ${(e as Error).message}`);
      continue;
    } finally {
      if (phaseOneTimer !== null) clearTimeout(phaseOneTimer);
      if (inactivityTimer !== null) clearTimeout(inactivityTimer);
    }
  }
  throw new Error(`NVIDIA NIM all keys failed: ${errs.join(' | ')}`);
}

// ── Model test helper (used by task: 'modeltest') ─────────────────────────────
// Each model is tested with a non-streaming call. Returns { ok, ms, preview, error }.
async function testModel(label: string, fn: () => Promise<string>) {
  const t0 = Date.now();
  try {
    const text = await fn();
    return { model: label, ok: true, ms: Date.now() - t0, preview: text.trim().slice(0, 250) };
  } catch (e) {
    return { model: label, ok: false, ms: Date.now() - t0, error: (e as Error).message.slice(0, 250) };
  }
}

// ── Main handler ──────────────────────────────────────────────────────────────
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    // Parse body early — needed for modeltest gate before auth
    let rawBody: Record<string, unknown>;
    try { rawBody = await req.json(); }
    catch { return errRes('Invalid JSON', 400); }

    // ── Benchmark mode ─────────────────────────────────────────────────────────
    // Protected by service role key — triggers all 8 tiers in parallel.
    // Each tier gets 130s (fits within Supabase's 150s wall-clock limit).
    // Returns a JSON report with ms, chars, snippet, or error per tier.
    //
    // Trigger from terminal:
    //   SR=$(supabase secrets list | grep SERVICE_ROLE_KEY | awk '{print $2}')
    //   curl -s -X POST https://edksbqtouccmbvlrtnsw.supabase.co/functions/v1/gemini-proxy \
    //     -H "Authorization: Bearer $SR" \
    //     -H "Content-Type: application/json" \
    //     -d '{"task":"benchmark"}' | python3 -m json.tool
    if (rawBody.task === 'benchmark') {
      const srKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      const bearer = req.headers.get('Authorization')?.replace('Bearer ', '');
      
      // ADD THIS LINE:
      console.log("Auth Debug -> Bearer length:", bearer?.length, "| SR length:", srKey?.length, "| Bearer ends with:", bearer?.slice(-10), "| SR ends with:", srKey?.slice(-10));
      
      if (bearer !== srKey) return errRes('Unauthorised', 401);

      // Minimal probe — short enough to finish quickly, long enough to test format compliance
      const PROBE: GeminiRequest = {
        contents: [{ role: 'user', parts: [{ text: 'In exactly one sentence, what is a firewall? Start your reply with [RESPONSE_START]' }] }],
        generationConfig: { maxOutputTokens: 120, temperature: 0.3 },
      };

      type TierResult =
        | { tier: number; label: string; ms: number; chars: number; ok: true; snippet: string; hasMarker: boolean }
        | { tier: number; label: string; ms: number; ok: false; error: string };

      const runTier = async (
        tier: number,
        label: string,
        fn: () => Promise<string>
      ): Promise<TierResult> => {
        const t0 = Date.now();
        try {
          const text = await fn();
          const ms = Date.now() - t0;
          const ok = true;
          const hasMarker = text.includes('[RESPONSE_START]');
          const snippet = text.slice(0, 120).replace(/\n/g, ' ');
          console.log(`[benchmark] tier ${tier} ${label}: ${ms}ms ${text.length}ch marker=${hasMarker}`);
          return { tier, label, ms, chars: text.length, ok, snippet, hasMarker };
        } catch (e) {
          const ms = Date.now() - t0;
          const error = (e as Error).message;
          console.warn(`[benchmark] tier ${tier} ${label}: FAILED ${ms}ms — ${error}`);
          return { tier, label, ms, ok: false, error };
        }
      };

      const DEADLINE = 130_000; // per-key + overall both set to 130s — fits inside Supabase 150s clock
      console.log('[benchmark] launching all 8 tiers in parallel...');
      const t0 = Date.now();

      const results = await Promise.allSettled([
        runTier(1, 'NIM/Llama-3.3-70B',
          () => callNvidia('meta/llama-3.3-70b-instruct', PROBE, DEADLINE, DEADLINE)),
        runTier(2, 'NIM/Nemotron-Ultra-550B',
          () => callNvidia('nvidia/nemotron-3-ultra-550b-a55b', PROBE, DEADLINE, DEADLINE)),
        runTier(3, 'NIM/DeepSeek-V4-Flash',
          () => callNvidia('deepseek-ai/deepseek-v4-flash', PROBE, DEADLINE, DEADLINE)),
        runTier(4, 'NIM/Nemotron-49B-v1.5',
          () => callNvidia('nvidia/nemotron-3-super-120b-a12b', PROBE, DEADLINE, DEADLINE)),
        runTier(5, 'Google/Flash-lite',
          () => callGoogle('gemini-3.1-flash-lite', PROBE, DEADLINE, DEADLINE)),
        runTier(6, 'Google/Gemma-4-31B',
          () => callGoogle('gemma-4-31b-it', PROBE, DEADLINE, DEADLINE)),
      ]);

      const totalMs = Date.now() - t0;
      const report: TierResult[] = results.map((r, i) =>
        r.status === 'fulfilled'
          ? r.value
          : { tier: i + 1, label: '?', ms: totalMs, ok: false, error: String((r as PromiseRejectedResult).reason) }
      );

      // Sort by response time for easy reading
      const sorted = [...report].sort((a, b) => a.ms - b.ms);
      console.log(`[benchmark] all tiers settled in ${totalMs}ms`);

      return new Response(JSON.stringify({ totalMs, fastest: sorted[0], report, sorted }, null, 2), {
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }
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

    // 4. Parse + validate body (rawBody already parsed above)
    const body = rawBody as unknown as GeminiRequest;
    if (!body.contents?.length) return errRes('contents array required', 400);
    if (JSON.stringify(body).length > 200_000) return errRes('Payload too large', 413);

    // 5. Fallback chain ────────────────────────────────────────────────────────
    let text: string | null = null;
    const errs: string[] = [];

    if (body.task === 'system') {
      // ── System (condense / learner profile / session-state): background ───
      // These are silent background operations the user didn't explicitly
      // request. They must never consume a daily message slot.
      // Chain: flash-lite (Google) → NVIDIA NIM (non-stream) → OpenRouter NVIDIA Super
      // Fast-bail: if 2+ consecutive HTTP 5xx come back from Google keys, stop
      // retrying Google — a platform-wide 5xx means more keys won't help.

      // 1. flash-lite with fast-bail on consecutive 5xx
      const flashKeys = parseGeminiKeys();
      const flashBody: Record<string, unknown> = { contents: body.contents };
      if (body.system_instruction) flashBody.system_instruction = body.system_instruction;
      flashBody.generationConfig = { ...(body.generationConfig ?? {}), thinkingConfig: { thinkingBudget: 0 } };
      let consecutive5xx = 0;
      let flashText: string | null = null;
      const flashDeadline = Date.now() + 18_000;
      for (const key of flashKeys) {
        if (flashText) break;
        if (consecutive5xx >= 2) {
          errs.push('flash-lite: fast-bail after 2 consecutive 5xx — Google platform outage likely');
          console.warn('[proxy] system-task: fast-bail on flash-lite after 2 consecutive 5xx');
          break;
        }
        const remaining = flashDeadline - Date.now();
        if (remaining <= 0) { errs.push('flash-lite: overall 18s deadline exhausted'); break; }
        const sliceMs = Math.min(8_000, remaining);
        const fc = new AbortController();
        const ft = setTimeout(() => fc.abort(new Error(`timed out after ${sliceMs}ms`)), sliceMs);
        try {
          const r = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${key}`,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(flashBody), signal: fc.signal }
          );
          if (!r.ok) {
            const errText = await r.text();
            console.warn(`[proxy] system flash-lite HTTP ${r.status} on key …${key.slice(-4)}`);
            errs.push(`flash-lite …${key.slice(-4)}: HTTP ${r.status}`);
            if (r.status >= 500) consecutive5xx++; else consecutive5xx = 0;
            continue;
          }
          consecutive5xx = 0;
          const d = await r.json();
          const parts = d.candidates?.[0]?.content?.parts;
          const target = parts?.find((p: Record<string, unknown>) => p.text && !p.thought) ?? parts?.[parts.length - 1];
          if (target?.text) flashText = target.text as string;
          else errs.push(`flash-lite …${key.slice(-4)}: empty content`);
        } catch (e) {
          console.warn(`[proxy] system flash-lite key …${key.slice(-4)}: ${(e as Error).message}`);
          errs.push(`flash-lite …${key.slice(-4)}: ${(e as Error).message}`);
        } finally { clearTimeout(ft); }
      }
      if (flashText) text = flashText;

      // 2. NVIDIA NIM (non-streaming) — independent provider, no Google dependency
      // System tasks need short responses — 15s/key, 30s overall is sufficient.
      if (!text) {
        try {
          text = await callNvidia('nvidia/nemotron-3-super-120b-a12b', body, 15_000, 30_000);
        } catch (e) { errs.push(`nvidia: ${(e as Error).message}`); }
      }

      // 3. OpenRouter → nvidia/nemotron-3-super-120b-a12b:free (last resort, no cap)
      if (!text) {
        try {
          text = await callOpenRouter('nvidia/nemotron-3-super-120b-a12b:free', body, 15_000, 25_000);
        } catch (e) { errs.push(`openrouter-nvidia-super: ${(e as Error).message}`); }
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
      // ── Streaming chat: per-tier architecture ─────────────────────────────
      // Each invocation handles exactly ONE tier. If that tier fails, it emits
      // { nextTier: N } and closes the stream — the client opens a FRESH
      // connection with startTier: N, giving that tier a full new 150s clock.
      // This replaces the old nested try-catch where all 5 tiers raced against
      // a single shared Supabase function wall-clock.
      //
      // Tier map:
      //   1 → gemma-4-31b-it                          (Google AI Studio,  70s/80s — best quality, 2 keys)
      //   2 → google/gemma-4-31b-it:free              (OpenRouter,        70s     — separate OR quota)
      //   3 → meta-llama/llama-3.3-70b-instruct:free  (OpenRouter,        30s     — separate OR bucket)
      //   4 → nvidia/nemotron-3-super-120b-a12b:free  (OpenRouter,        30s     — separate OR bucket; DeepSeek free gone Jul 2026)
      //   5 → nvidia/nemotron-3-ultra-550b-a55b:free  (OpenRouter,        30s     — separate OR bucket)
      //   6 → nvidia/nemotron-3-nano-30b-a3b:free     (OpenRouter,        20s     — separate OR bucket; Nemotron Super 49B gone Jul 2026)
      //   7 → gemini-3.1-flash-lite                   (Google AI Studio,  8s/18s  — fast, reliable)
      //   8 → nvidia/nemotron-3-ultra-550b-a55b        (NVIDIA NIM direct, 12s     — shared pool)
      //   9 → nvidia/nemotron-3-super-120b-a12b        (NVIDIA NIM direct, 12s    — last resort)
      const startTier: number = ((body as Record<string, unknown>).startTier as number) ?? 1;
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(ctrl) {
          let streamed = false;
          let emittedNextTier = false;

          const emitNextTier = (n: number, failReason: string) => {
            console.warn(`[proxy] tier ${startTier} failed (${failReason}) — emitting nextTier: ${n}`);
            if (streamed) ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ reset: true })}\n\n`));
            ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ nextTier: n })}\n\n`));
            emittedNextTier = true;
          };

          try {
            switch (startTier) {
              case 1: {
                // Google/Gemma-4-31B: AI Studio 256K ctx — primary, best quality
                try {
                  await callGeminiStream('gemma-4-31b-it', body, ctrl, enc, 70_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by Google/Gemma-4-31B (tier 1)');
                } catch (e) {
                  emitNextTier(2, (e as Error).message);
                }
                break;
              }
              case 2: {
                // OpenRouter/Gemma-4-31B: same model, independent OpenRouter quota
                try {
                  await callOpenRouterStream('google/gemma-4-31b-it:free', body, ctrl, enc, 70_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by OpenRouter/Gemma-4-31B (tier 2)');
                } catch (e) {
                  emitNextTier(3, (e as Error).message);
                }
                break;
              }
              case 3: {
                // OpenRouter/Llama-3.3-70B: separate OR rate-limit bucket from Gemma
                try {
                  await callOpenRouterStream('meta-llama/llama-3.3-70b-instruct:free', body, ctrl, enc, 30_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by OpenRouter/Llama-3.3-70B (tier 3)');
                } catch (e) {
                  emitNextTier(4, (e as Error).message);
                }
                break;
              }
              case 4: {
                // OpenRouter/DeepSeek-V3: separate OR bucket, strong instruction-following
                try {
                  await callOpenRouterStream('nvidia/nemotron-3-super-120b-a12b:free', body, ctrl, enc, 30_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by OpenRouter/DeepSeek-V3 (tier 4)');
                } catch (e) {
                  emitNextTier(5, (e as Error).message);
                }
                break;
              }
              case 5: {
                // OpenRouter/Nemotron-Ultra-550B: separate OR bucket, 1M ctx
                try {
                  await callOpenRouterStream('nvidia/nemotron-3-ultra-550b-a55b:free', body, ctrl, enc, 30_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by OpenRouter/Nemotron-Ultra-550B (tier 5)');
                } catch (e) {
                  emitNextTier(6, (e as Error).message);
                }
                break;
              }
              case 6: {
                // OpenRouter/Nemotron-Super-49B: separate OR bucket, instruction-optimised
                try {
                  await callOpenRouterStream('nvidia/nemotron-3-nano-30b-a3b:free', body, ctrl, enc, 20_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by OpenRouter/Nemotron-Super-49B (tier 6)');
                } catch (e) {
                  emitNextTier(7, (e as Error).message);
                }
                break;
              }
              case 7: {
                // Google/Flash-lite: fast AI Studio fallback before hitting shared NIM pool
                try {
                  await callGeminiStream('gemini-3.1-flash-lite', body, ctrl, enc, 8_000, 18_000, sb);
                  streamed = true;
                  console.log('[proxy] served by Google/Flash-lite (tier 7)');
                } catch (e) {
                  emitNextTier(8, (e as Error).message);
                }
                break;
              }
              case 8: {
                // NIM/Nemotron-Ultra-550B: direct NIM, shared pool — 12s TTFT fast-fail
                try {
                  await callNvidiaStream('nvidia/nemotron-3-ultra-550b-a55b', body, ctrl, enc, 12_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by NIM/Nemotron-Ultra-550B (tier 8)');
                } catch (e) {
                  emitNextTier(9, (e as Error).message);
                }
                break;
              }
              case 9:
              default: {
                // NIM/Nemotron-49B-v1.5: direct NIM, last resort
                try {
                  await callNvidiaStream('nvidia/nemotron-3-super-120b-a12b', body, ctrl, enc, 12_000, 70_000, sb);
                  streamed = true;
                  console.log('[proxy] served by NIM/Nemotron-49B-v1.5 (tier 9)');
                } catch (e) {
                  const msg = (e as Error).message;
                  console.error('[proxy] ALL tiers failed — tier 9 error:', msg);
                  ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ error: `All AI backends failed (started at tier ${startTier}): ${msg}` })}\n\n`));
                }
                break;
              }
            }
          } catch (unexpected) {
            // Catch any unexpected throw that escaped the switch (should not happen,
            // but prevents Supabase from returning a blank 500 with no SSE body)
            ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ error: `Proxy unexpected error: ${(unexpected as Error).message}` })}\n\n`));
          }

          // Increment usage only when a tier actually served a response
          // (not when we're just handing off to the next tier).
          if (streamed && !emittedNextTier) {
            await incrementRateLimit(user.id, rl.bucket, sb);
            // Send the updated usage count so the frontend reflects the charge.
            ctrl.enqueue(enc.encode(`data: ${JSON.stringify({ usage: { today: rl.today + 1, limit: rl.limit } })}\n\n`));
          }
          // If we emitted nextTier, skip the usage event — the successful tier's
          // invocation will send it once it actually serves a response.
          ctrl.close();
        },
      });
      return new Response(stream, {
        headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
      });

    } else {
      // ── Non-streaming chat: 9-tier ────────────────────────────────────────────
      // GLOBAL deadline: all 9 tiers share a single 120s budget so the chain
      // can never reach Supabase's 150s wall-clock hard limit (546 error).
      // Root cause of the 546: tiers 1 and 2 each had independent 70s budgets —
      // 70 + 70 = 140s, plus auth/DB overhead pushed the total past 150s.
      // Fix: nsOverall(cap) clips each tier's budget to whatever the global
      // clock still has left, so once early tiers exhaust a large slice, later
      // tiers automatically get less time rather than each starting fresh.
      // 120s leaves a 30s buffer for Supabase's own overhead and our DB writes.
      const GLOBAL_NS_DEADLINE = Date.now() + 120_000;
      const nsRemaining = () => Math.max(0, GLOBAL_NS_DEADLINE - Date.now());
      const nsOverall   = (cap: number) => Math.min(cap, nsRemaining());

      // 1 — Google/Gemma-4-31B (AI Studio, 256K ctx — primary)
      // 20s per-key: non-streaming Gemma is slower than flash but rarely hits
      // 70s; 20s gives enough headroom while keeping the chain moving.
      try {
        text = await callGoogle('gemma-4-31b-it', body, 20_000, nsOverall(40_000));
        if (text) console.log('[proxy] served by Google/Gemma-4-31B (tier 1 non-stream)');
      } catch (e) { errs.push(`google-gemma: ${(e as Error).message}`); }

      // 2 — OpenRouter/Gemma-4-31B (same model, independent OpenRouter quota)
      if (!text) {
        try {
          text = await callOpenRouter('google/gemma-4-31b-it:free', body, 20_000, nsOverall(40_000));
          if (text) console.log('[proxy] served by OpenRouter/Gemma-4-31B (tier 2 non-stream)');
        } catch (e) { errs.push(`or-gemma4: ${(e as Error).message}`); }
      }

      // 3 — OpenRouter/Llama-3.3-70B (separate OR bucket from Gemma)
      if (!text) {
        try {
          text = await callOpenRouter('meta-llama/llama-3.3-70b-instruct:free', body, 15_000, nsOverall(25_000));
          if (text) console.log('[proxy] served by OpenRouter/Llama-3.3-70B (tier 3 non-stream)');
        } catch (e) { errs.push(`or-llama33: ${(e as Error).message}`); }
      }

      // 4 — OpenRouter/DeepSeek-V3 (separate OR bucket, strong instruction-following)
      if (!text) {
        try {
          text = await callOpenRouter('nvidia/nemotron-3-super-120b-a12b:free', body, 15_000, nsOverall(25_000));
          if (text) console.log('[proxy] served by OpenRouter/DeepSeek-V3 (tier 4 non-stream)');
        } catch (e) { errs.push(`or-nemotron-super-120b: ${(e as Error).message}`); }
      }

      // 5 — OpenRouter/Nemotron-Ultra-550B (separate OR bucket, 1M ctx)
      if (!text) {
        try {
          text = await callOpenRouter('nvidia/nemotron-3-ultra-550b-a55b:free', body, 15_000, nsOverall(25_000));
          if (text) console.log('[proxy] served by OpenRouter/Nemotron-Ultra-550B (tier 5 non-stream)');
        } catch (e) { errs.push(`or-nemotron-ultra: ${(e as Error).message}`); }
      }

      // 6 — OpenRouter/Nemotron-Super-49B (separate OR bucket, instruction-optimised)
      if (!text) {
        try {
          text = await callOpenRouter('nvidia/nemotron-3-nano-30b-a3b:free', body, 10_000, nsOverall(20_000));
          if (text) console.log('[proxy] served by OpenRouter/Nemotron-Super-49B (tier 6 non-stream)');
        } catch (e) { errs.push(`or-nemotron49: ${(e as Error).message}`); }
      }

      // 7 — Google/Flash-lite (AI Studio, fast fallback before shared NIM pool)
      // Bug fix: was incorrectly set to 70s/70s here (same as Gemma). Flash-lite
      // is the FAST tier — 8s per-key, 18s overall matches the streaming path.
      if (!text) {
        try {
          text = await callGoogle('gemini-3.1-flash-lite', body, 8_000, nsOverall(18_000));
          if (text) console.log('[proxy] served by Google/Flash-lite (tier 7 non-stream)');
        } catch (e) { errs.push(`flash-lite: ${(e as Error).message}`); }
      }

      // 8 — NIM/Nemotron-Ultra-550B (direct NIM, shared pool — 12s TTFT fast-fail)
      if (!text) {
        try {
          text = await callNvidia('nvidia/nemotron-3-ultra-550b-a55b', body, 12_000, nsOverall(30_000));
          if (text) console.log('[proxy] served by NIM/Nemotron-Ultra-550B (tier 8 non-stream)');
        } catch (e) { errs.push(`nim-ultra: ${(e as Error).message}`); }
      }

      // 9 — NIM/Nemotron-49B-v1.5 (direct NIM, last resort)
      if (!text) {
        try {
          text = await callNvidia('nvidia/nemotron-3-super-120b-a12b', body, 12_000, nsOverall(25_000));
          if (text) console.log('[proxy] served by NIM/Nemotron-49B-v1.5 (tier 9 non-stream)');
        } catch (e) { errs.push(`nim-nemotron49: ${(e as Error).message}`); }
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
