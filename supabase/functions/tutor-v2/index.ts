// supabase/functions/tutor-v2/index.ts
// v2 fast-AI streaming endpoint. Drop-in for gemini-proxy's streaming path:
//   - same request body ({ system_instruction, contents, generationConfig })
//   - same SSE events ({ text } | { usage } | { error })
//
// Provider order:
//   - Gemini 3.1 Flash Lite and Gemini 3.5 Flash Lite are primary by default.
//   - NVIDIA NIM is the middle fallback, followed by Groq.
//   - TUTOR_PRIMARY may select gemini, nim, or groq as the first provider.
//
// The system prompt already carries pre-built lesson cards (client side), so the
// endpoint does not perform per-message document reading. If every provider fails
// before a usable response, the client falls back to the legacy gemini-proxy path.
//
// Optional extra field:  v2: { courseId, mode: 'teach' | 'ask' }
//   'ask' → looks up the bubble map (concept nodes + neighbours + their cards) for the
//   student's last message and appends it to the system prompt. Costs two DB reads.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { blockedInput, looksLikeQuestion, redactSecrets, styleInstruction } from '../_shared/guard.ts';
import { streamGroq } from '../_shared/groq.ts';
import { streamNim, type NimCallLog } from '../_shared/nim.ts';
import { createTutorCallLogSink, scheduleTutorCallLogFlush, tutorFullLoggingEnabled, type TutorCallLogRecord } from '../_shared/tutor-call-log.ts';
import type { GroqCallLog } from '../_shared/groq.ts';
import { forModel, TUTOR_MODELS } from '../_shared/gemini-models.ts';
import { composeGeminiSystem, sanitizeGeminiErrorText, serveWithGemini, serveWithGroq, shouldTryGroqFallback, shouldTryNimFallback, tutorProviderOrder } from './provider-order.ts';
import { onceAsync, runHedgedStream } from './hedged-stream.ts';
import { isTutorActionId, tutorReplyDisposition } from '../_shared/tutor-replies.ts';

declare const EdgeRuntime: {
  waitUntil(promise: Promise<unknown>): void;
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const FIRST_TOKEN_MS = 5_000;   // per key (typical ttft is under 2.5s)
const SILENCE_MS = 20_000;      // mid-stream inactivity
// Thinking is off, so the old 8,192 'thinking eats the budget' ceiling should not bind. Override with the
// TUTOR_V2_MAX_OUTPUT secret if a test (finishReason / output tokens) shows a different real limit.
const MAX_OUTPUT = Number(Deno.env.get('TUTOR_V2_MAX_OUTPUT') ?? '16384');
let groqCooldownUntil = 0;
let providerOrderLogged = false;
let nimSkipLogged = false;

// ── Limits (mirrors gemini-proxy so counters stay consistent) ────────────────
const RATE_PER_MINUTE = 20;
const DAILY_LIMIT: Record<string, number> = { admin: 999, trusted_contributor: 200, subscriber: 100, verified_student: 20 };
const DEFAULT_DAILY_LIMIT = 20;

function resolveLimit(tier: string | null, expiresAt: string | null): number {
  if (!tier) return DEFAULT_DAILY_LIMIT;
  if (tier === 'subscriber') return expiresAt && new Date(expiresAt) > new Date() ? DAILY_LIMIT.subscriber : DEFAULT_DAILY_LIMIT;
  return DAILY_LIMIT[tier] ?? DEFAULT_DAILY_LIMIT;
}

// deno-lint-ignore no-explicit-any
type SB = any;

// Counts the message up front in one locked step; refunded if nothing usable comes back.
async function reserveCall(userId: string, dayLimit: number, sb: SB) {
  const { data, error } = await sb.rpc('reserve_ai_call', { p_user_id: userId, p_day_limit: dayLimit, p_minute_limit: RATE_PER_MINUTE });
  const row = data?.[0];
  if (error || !row) throw new Error('Could not verify the AI quota');
  const reason = row.reason === 'minute'
    ? `Too many requests — max ${RATE_PER_MINUTE} per minute.`
    : `Daily AI limit reached (${dayLimit} messages). ${dayLimit <= 20 ? 'Subscribe for 100/day.' : 'Resets at midnight.'}`;
  return { ok: row.ok as boolean, reason, today: row.today as number, limit: dayLimit, bucket: row.bucket as string };
}

const errRes = (msg: string, status: number) =>
  new Response(JSON.stringify({ error: { message: msg } }), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// ── Ask mode: bubble-map lookup (keyword scoring, no extra model call) ───────
const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'what', 'why', 'how', 'does', 'do', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'that', 'this', 'it', 'me', 'my', 'you', 'can', 'explain', 'about', 'difference', 'between', 'mean', 'means']);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(t => t.length > 2 && !STOP.has(t));

async function askContext(sb: SB, courseId: string, question: string): Promise<string> {
  const q = new Set(tokens(question));
  if (!q.size) return '';
  const { data: nodes } = await sb.from('concept_nodes').select('id, label, summary, card_id').eq('course_id', courseId);
  if (!nodes?.length) return '';

  const scored = nodes.map((n: { id: string; label: string; summary: string; card_id: string | null }) => {
    const label = new Set(tokens(n.label));
    const sum = new Set(tokens(n.summary ?? ''));
    let score = 0;
    for (const t of q) { if (label.has(t)) score += 3; else if (sum.has(t)) score += 1; }
    return { ...n, score };
  }).filter((n: { score: number }) => n.score > 0).sort((a: { score: number }, b: { score: number }) => b.score - a.score).slice(0, 4);
  if (!scored.length) return '';

  // one hop of neighbours
  const ids = scored.map((n: { id: string }) => n.id);
  const { data: edges } = await sb.from('concept_edges').select('from_id, to_id, relation')
    .eq('course_id', courseId).or(`from_id.in.(${ids.join(',')}),to_id.in.(${ids.join(',')})`).limit(12);
  const neighbourIds = new Set<string>();
  for (const e of edges ?? []) { neighbourIds.add(e.from_id); neighbourIds.add(e.to_id); }
  for (const id of ids) neighbourIds.delete(id);
  const neighbours = nodes.filter((n: { id: string }) => neighbourIds.has(n.id)).slice(0, 4);

  const cardIds = [...scored, ...neighbours].map((n: { card_id: string | null }) => n.card_id).filter(Boolean) as string[];
  const { data: cards } = cardIds.length
    ? await sb.from('lesson_cards').select('title, content, key_points, status').in('id', cardIds).eq('status', 'approved')
    : { data: [] };

  const map = scored.map((n: { label: string; summary: string }) => `- ${n.label}: ${n.summary}`).join('\n');
  const related = neighbours.map((n: { label: string }) => n.label).join(', ');
  let used = 0;
  const body = (cards ?? []).map((c: { title: string; content: string; key_points: string[] }) => {
    const part = `### ${c.title}\n${c.content}\nKey points: ${(c.key_points ?? []).join('; ')}`;
    used += part.length;
    return used > 9000 ? '' : part;
  }).filter(Boolean).join('\n\n');

  return `\n\nQUESTION LOOKUP (from the course concept map — answer the student's question from this):\nMatched concepts:\n${map}\n${related ? `Related concepts: ${related}\n` : ''}${body ? `\nCourse material:\n${body}` : ''}\n\nIf the question is not covered above, say so plainly and answer from general cybersecurity knowledge, labelled as such.`;
}

async function runGroqProvider(
  key: string, system: string, contents: { role: string; parts: { text: string }[] }[],
  onText: (text: string) => void, jsonMode = false,
  priority: { kind: 'lesson_state' | 'student_profile' | 'course_material' | 'memory'; text: string }[] = [],
  suffix = '',
  onCall?: (record: GroqCallLog) => void,
) {
  if (Date.now() < groqCooldownUntil) throw new Error('Groq cooldown active after HTTP 429');
  if (groqCooldownUntil) {
    groqCooldownUntil = 0;
    console.info('[tutor-v2] Groq 429 cooldown reset');
  }
  try {
    return await streamGroq(key, system, contents, onText, jsonMode, priority, suffix, onCall);
  } catch (error) {
    if ((error as Error).message.includes('GROQ_RATE_LIMITED')) {
      groqCooldownUntil = Date.now() + 5 * 60_000;
      console.warn('[tutor-v2] Groq 429 cooldown tripped for 5 minutes');
    }
    throw error;
  }
}

function geminiKeys(): string[] {
  return (Deno.env.get('GEMINI_API_KEYS') ?? '').split(',').map(k => k.trim()).filter(Boolean);
}

function nimKeys(): string[] {
  return (Deno.env.get('NVIDIA_API_KEYS') ?? '').split(',').map(k => k.trim()).filter(Boolean).slice(0, 2);
}

async function runNimProvider(
  keys: string[], system: string, contents: { role: string; parts: { text: string }[] }[],
  onText: (text: string) => void, jsonMode = false,
  priority: { kind: 'lesson_state' | 'student_profile' | 'course_material' | 'memory'; text: string }[] = [],
  suffix = '', kind = 'teach', onCall?: (record: NimCallLog) => void,
) {
  return await streamNim(keys, system, contents, onText, jsonMode, priority, suffix, kind, { onCall });
}

function logNimFailure(kind: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // streamNim logs every individual model/key attempt with kind, model and status.
  void kind;
  return redactSecrets(message).slice(0, 220);
}

function geminiErrorDetail(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    const error = parsed?.error ?? {};
    const code = typeof error.status === 'string' ? error.status : String(error.code ?? 'provider_error');
    const message = typeof error.message === 'string' ? error.message : '';
    return redactSecrets(sanitizeGeminiErrorText(`${code}: ${message}`)).slice(0, 160);
  } catch {
    return redactSecrets(sanitizeGeminiErrorText(raw)).slice(0, 160) || 'unreadable provider error';
  }
}

function parseGeminiSseLine(line: string): Record<string, unknown> | null {
  if (!line.startsWith('data:')) return null;
  const raw = line.slice(5).trimStart();
  if (!raw || raw === '[DONE]') return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' ? value as Record<string, unknown> : null;
  } catch { return null; }
}

// The shared model adapter types generationConfig; the tutor endpoint also sends
// the system instruction and conversation fields required by Gemini's REST API.
type TutorGeminiPayload = Parameters<typeof forModel>[1] & {
  system_instruction?: { parts: { text: string }[] };
  contents: { role: string; parts: { text: string }[] }[];
};

type GeminiCallLog = {
  model: string;
  systemPrompt: string;
  contents: unknown;
  output: string;
  finishReason: string | null;
  ttftMs: number | null;
  totalMs: number;
  outcome: 'ok' | 'lost_hedge' | 'failed' | 'truncated';
  error: string | null;
};

type GeminiHedgeOutput = {
  model: string;
  key: string;
  full: string;
  finish: string;
  truncated: boolean;
  firstTokenMs: number;
  chunks: number;
  chars: number;
  thoughtParts: number;
};

// One streamed continuation/follow-up call. Returns the finishReason.
async function complete(
  model: string, key: string, payload: TutorGeminiPayload, onText: (t: string) => void,
  parentSignal?: AbortSignal, onCall?: (record: GeminiCallLog) => void,
): Promise<string> {
  const startedAt = Date.now();
  let firstTokenAt: number | null = null;
  let output = '';
  let finish = '';
  let logged = false;
  const requestPayload = forModel(model, payload);
  const report = (outcome: GeminiCallLog['outcome'], error: string | null = null) => {
    if (logged || !onCall) return;
    logged = true;
    onCall({
      model,
      systemPrompt: requestPayload.system_instruction?.parts?.map(part => part.text).join('\n') ?? '',
      contents: requestPayload.contents,
      output,
      finishReason: finish || null,
      ttftMs: firstTokenAt === null ? null : firstTokenAt - startedAt,
      totalMs: Date.now() - startedAt,
      outcome,
      error,
    });
  };
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, AbortSignal.timeout(45_000)])
    : AbortSignal.timeout(45_000);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${key}&alt=sse`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestPayload), signal },
    );
    if (!r.ok) {
      report('failed', `HTTP ${r.status}`);
      throw new Error(`HTTP ${r.status}`);
    }
    if (!r.body) throw new Error('Gemini returned an empty response body');
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const processLine = (line: string) => {
      const j = parseGeminiSseLine(line);
      if (!j) return;
      const candidates = j.candidates as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> | undefined;
      finish = candidates?.[0]?.finishReason ?? finish;
      const text = (candidates?.[0]?.content?.parts ?? []).filter(p => p.text && !p.thought).map(p => p.text).join('');
      if (text) {
        if (firstTokenAt === null) firstTokenAt = Date.now();
        output += text;
        onText(text);
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) processLine(line.endsWith('\r') ? line.slice(0, -1) : line);
    }
    buf += dec.decode();
    if (buf) processLine(buf.endsWith('\r') ? buf.slice(0, -1) : buf);
    report(finish === 'MAX_TOKENS' ? 'truncated' : 'ok');
    return finish;
  } catch (error) {
    report(parentSignal?.aborted ? 'lost_hedge' : 'failed', error instanceof Error ? error.message : String(error));
    throw error;
  }
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return errRes('POST only', 405);
  const t0 = Date.now();
  const requestId = crypto.randomUUID();

  try {
    const auth = req.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return errRes('Unauthorised', 401);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: { user }, error: authErr } = await sb.auth.getUser(auth.replace('Bearer ', ''));
    if (authErr || !user) return errRes('Unauthorised — invalid session', 401);

    const { data: profile } = await sb.from('profiles').select('tier, subscription_expires_at').eq('id', user.id).maybeSingle();
    const body = await req.json() as {
      system_instruction?: { parts: { text: string }[] };
      contents: { role: string; parts: { text: string }[] }[];
      generationConfig?: { maxOutputTokens?: number; temperature?: number; topP?: number };
      v2?: { courseId?: string; mode?: 'teach' | 'ask'; kind?: 'teach' | 'callouts' | 'check' | 'evaluate' | 'ask' | 'json'; client?: 'course' | 'career'; resume?: { actionId: string }; priority?: { kind: 'lesson_state' | 'student_profile' | 'course_material' | 'memory'; text: string }[] };
      json?: boolean;                  // quiz / exam / marking
      followup?: { system?: string };  // callouts, streamed after the teaching, same charge
    };
    const resumeActionId = body.v2?.resume?.actionId;
    if (body.v2?.resume && !isTutorActionId(resumeActionId)) return errRes('v2.resume.actionId must be a UUID', 400);
    if (!body.contents?.length) return errRes('contents array required', 400);
    if (JSON.stringify(body).length > 200_000) return errRes('Payload too large', 413);
    const requestKind = body.v2?.kind ?? (body.json ? 'json' : 'teach');
    const requestClient = body.v2?.client ?? 'unknown';
    const callLog = createTutorCallLogSink(
      tutorFullLoggingEnabled(Deno.env.get('TUTOR_LOG_FULL')),
      async (record) => {
        const { error } = await sb.from('tutor_call_logs').insert(record);
        return { error };
      },
    );
    const addCallLog = (
      provider: TutorCallLogRecord['provider'],
      record: { model: string; systemPrompt: string; contents: unknown; output: string; finishReason: string | null; ttftMs: number | null; totalMs: number; outcome: TutorCallLogRecord['outcome']; error: string | null },
      kind = requestKind,
    ) => callLog.add({
      request_id: requestId, user_id: user.id, client: requestClient, kind,
      provider, model: record.model, outcome: record.outcome, system_prompt: record.systemPrompt,
      contents: record.contents, output: record.output, finish_reason: record.finishReason,
      ttft_ms: record.ttftMs, total_ms: record.totalMs, error: record.error,
    });
    const recordGroq = (record: GroqCallLog) => addCallLog('groq', record);
    const recordNim = (record: NimCallLog) => addCallLog('nim', record);
    const recordGemini = (record: GeminiCallLog) => addCallLog('gemini', record);
    const recordGroqCallout = (record: GroqCallLog) => addCallLog('groq', record, 'callouts');
    const recordNimCallout = (record: NimCallLog) => addCallLog('nim', record, 'callouts');
    const recordGeminiCallout = (record: GeminiCallLog) => addCallLog('gemini', record, 'callouts');
    const flushLogs = () => {
      scheduleTutorCallLogFlush(callLog, promise => EdgeRuntime.waitUntil(promise));
    };
    console.info('[tutor-v2] request kind=' + requestKind + ' client=' + requestClient + ' request_id=' + requestId);

    const last = [...body.contents].reverse().find(c => c.role === 'user')?.parts?.map(p => p.text).join(' ') ?? '';
    // Quiz and exam prompts are built by the app, so only chat messages are gated.
    const refusal = body.json ? null : blockedInput(last);
    if (refusal) {
      return new Response(`data: ${JSON.stringify({ text: `[RESPONSE_START]\n${refusal}` })}\n\n`,
        { headers: { ...cors, 'Content-Type': 'text/event-stream' } });
    }

    let system = body.system_instruction?.parts?.map(p => p.text).join('\n') ?? '';
    const priority = body.v2?.priority ?? [];
    let suffix = '';
    // Ask mode: the student's toggle, or a message that reads like their own question.
    const ask = !!body.v2?.courseId && (body.v2.mode === 'ask' || looksLikeQuestion(last));
    if (ask) {
      try { suffix += await askContext(sb, body.v2!.courseId!, last); }
      catch (e) { console.warn('[tutor-v2] ask lookup failed, continuing without it:', (e as Error).message); }
    }
    if (!body.json) {
      const { data: studentProfile } = await sb.from('student_memory')
        .select('data').eq('user_id', user.id).maybeSingle();
      const globalStyle = studentProfile?.data && typeof studentProfile.data === 'object'
        ? (studentProfile.data as { global?: { teaching_style?: unknown } }).global?.teaching_style
        : null;
      const hasStructuredTeachingStyle = Array.isArray(globalStyle) && globalStyle.some(value => typeof value === 'string' && value.trim());
      if (!hasStructuredTeachingStyle) {
        const { data: style } = await sb.from('student_learning_prefs')
          .select('depth, tone, example_style').eq('user_id', user.id).maybeSingle();
        suffix += styleInstruction(style);
      }
    }

    const geminiSystem = composeGeminiSystem(system, priority, suffix);
    const payload = {
      ...(geminiSystem ? { system_instruction: { parts: [{ text: geminiSystem }] } } : {}),
      contents: body.contents,
      generationConfig: {
        maxOutputTokens: Math.min(body.generationConfig?.maxOutputTokens ?? MAX_OUTPUT, MAX_OUTPUT),
        temperature: body.generationConfig?.temperature ?? 0.4,
        topP: body.generationConfig?.topP ?? 0.95,
        // A little thinking for real questions only; teaching restyles cards and needs none.
        thinkingConfig: { thinkingBudget: ask ? 512 : 0 },
      },
    };

    const keys = geminiKeys();
    const groqKey = Deno.env.get('GROQ_API_KEY');
    const nimApiKeys = nimKeys();
    const providerOrder = tutorProviderOrder(Deno.env.get('TUTOR_PRIMARY'));
    const primary = providerOrder[0];
    if (!providerOrderLogged) {
      console.info(`[tutor-v2] provider order: ${providerOrder.join(' -> ')}`);
      providerOrderLogged = true;
    }
    if (!nimApiKeys.length && !nimSkipLogged) {
      console.warn('[tutor-v2] NIM skipped: no NVIDIA_API_KEYS');
      nimSkipLogged = true;
    }
    if (!keys.length && !groqKey && !nimApiKeys.length) return errRes('No AI provider keys configured', 500);
    const dbMs = Date.now() - t0;

    if (resumeActionId) {
      const cleanupBefore = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
      const { error: cleanupError } = await sb.from('tutor_replies').delete().eq('user_id', user.id).lt('created_at', cleanupBefore);
      if (cleanupError) console.warn('[tutor-v2] old reply cleanup failed:', cleanupError.message);
      const now = new Date().toISOString();
      const inserted = await sb.from('tutor_replies').insert({
        user_id: user.id, action_id: resumeActionId, status: 'generating', body: '', created_at: now, updated_at: now,
      }).select('status,body,updated_at').maybeSingle();
      let row = inserted.data;
      if (inserted.error && inserted.error.code !== '23505') {
        console.error('[tutor-v2] durable reply claim failed:', inserted.error.message);
        return errRes('Could not save the tutor reply state. Please retry.', 503);
      }
      if (!row) {
        const existing = await sb.from('tutor_replies').select('status,body,updated_at')
          .eq('user_id', user.id).eq('action_id', resumeActionId).maybeSingle();
        if (existing.error) return errRes('Could not read the saved tutor reply.', 503);
        row = existing.data;
      }
      if (!inserted.data) {
      const disposition = tutorReplyDisposition(row);
      if (disposition === 'done') {
        return new Response(JSON.stringify({ resume: { status: 'done', body: row.body ?? '' } }),
          { headers: { ...cors, 'Content-Type': 'application/json' } });
      }
      if (disposition === 'generating') {
        return new Response(JSON.stringify({ resume: { status: 'generating', updated_at: row.updated_at } }),
          { status: 202, headers: { ...cors, 'Content-Type': 'application/json' } });
      }
      let claim = sb.from('tutor_replies').update({ status: 'generating', body: '', updated_at: now })
        .eq('user_id', user.id).eq('action_id', resumeActionId);
      if (row?.status === 'generating') {
        claim = claim.eq('status', 'generating').lt('updated_at', new Date(Date.now() - 90_000).toISOString());
      } else {
        claim = claim.in('status', ['failed', 'cancelled']);
      }
      const { data: claimed, error: claimError } = await claim.select('status,body,updated_at').maybeSingle();
      if (claimError) return errRes('Could not resume the saved tutor reply.', 503);
      if (!claimed) {
        const current = await sb.from('tutor_replies').select('status,body,updated_at')
          .eq('user_id', user.id).eq('action_id', resumeActionId).maybeSingle();
        if (current.data?.status === 'done') {
          return new Response(JSON.stringify({ resume: { status: 'done', body: current.data.body ?? '' } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        }
        if (current.data?.status === 'generating') {
          return new Response(JSON.stringify({ resume: { status: 'generating', updated_at: current.data.updated_at } }),
            { status: 202, headers: { ...cors, 'Content-Type': 'application/json' } });
        }
        return errRes('The saved tutor action could not be claimed. Use the recovery button to retry.', 409);
      }
      }
    }

    let rl: Awaited<ReturnType<typeof reserveCall>>;
    try {
      rl = await reserveCall(user.id, resolveLimit(profile?.tier ?? null, profile?.subscription_expires_at ?? null), sb);
    } catch (error) {
      if (resumeActionId) await sb.from('tutor_replies').update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('user_id', user.id).eq('action_id', resumeActionId).eq('status', 'generating');
      throw error;
    }
    if (!rl.ok) {
      if (resumeActionId) await sb.from('tutor_replies').update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('user_id', user.id).eq('action_id', resumeActionId).eq('status', 'generating');
      console.warn(`[tutor-v2] quota denied request_id=${requestId} kind=${requestKind} client=${requestClient} reason=${rl.reason}`);
      return errRes(rl.reason, 429);
    }
    console.info(`[tutor-v2] quota reserved request_id=${requestId} kind=${requestKind} client=${requestClient} today=${rl.today} limit=${rl.limit}`);
    const refund = onceAsync(async () => {
      const refundStartedAt = Date.now();
      console.warn(`[tutor-v2] quota refund started request_id=${requestId} kind=${requestKind}`);
      const result = await sb.rpc('refund_ai_call', { p_user_id: user.id, p_bucket: rl.bucket });
      if (result.error) {
        console.error(`[tutor-v2] quota refund failed request_id=${requestId} duration_ms=${Date.now() - refundStartedAt} detail=${redactSecrets(result.error.message ?? String(result.error)).slice(0, 180)}`);
      } else {
        console.info(`[tutor-v2] quota refund completed request_id=${requestId} duration_ms=${Date.now() - refundStartedAt}`);
      }
      return result;
    });

    // ── JSON mode: validate first, charge only if the student gets usable JSON ──
    if (body.json) {
      const errs: string[] = [];
      if (nimApiKeys.length && primary === 'nim') {
        try {
          let jsonText = '';
          const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix, requestKind, recordNim);
          console.log(`[tutor-v2] json served by NIM ${result.model} finish=${result.finishReason}`);
          flushLogs();
          return new Response(JSON.stringify({ text: jsonText, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (error) { errs.push(logNimFailure(requestKind, error)); }
      }
      if (groqKey && primary === 'groq') {
        try {
          let jsonText = '';
          let groqResult: Awaited<ReturnType<typeof streamGroq>> | undefined;
          let groqError: Error | null = null;
          const outcome = await serveWithGroq(
            () => runGroqProvider(groqKey, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix, recordGroq),
            () => false,
            result => { groqResult = result; },
            error => { groqError = error; },
          );
          if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq failed before usable JSON');
          const result = groqResult!;
          JSON.parse(jsonText);
          console.log(`[tutor-v2] json served by Groq ${result.model} finish=${result.finishReason ?? 'unknown'}`);
          flushLogs();
          return new Response(JSON.stringify({ text: jsonText, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (e) { errs.push(`groq: ${(e as Error).message}`); }
      }
      // Two keys on each model; a malformed request (400/404) is model-level, not key-level.
      const invalidModels = new Set<string>();
      for (const [i, key] of keys.slice(0, 4).entries()) {
        const model = TUTOR_MODELS[i < 2 ? 0 : 1];
        if (invalidModels.has(model)) continue;
        const callStartedAt = Date.now();
        let rawOutput = '';
        let finishReason: string | null = null;
        let logged = false;
        const requestPayload = forModel(model, { ...payload, generationConfig: { ...payload.generationConfig, maxOutputTokens: MAX_OUTPUT, responseMimeType: 'application/json' } });
        const reportJsonAttempt = (outcome: GeminiCallLog['outcome'], error: string | null = null) => {
          if (logged) return;
          logged = true;
          recordGemini({
            model,
            systemPrompt: requestPayload.system_instruction?.parts?.map(part => part.text).join('\n') ?? '',
            contents: requestPayload.contents,
            output: rawOutput,
            finishReason,
            ttftMs: null,
            totalMs: Date.now() - callStartedAt,
            outcome,
            error,
          });
        };
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestPayload),
            signal: AbortSignal.timeout(60_000),
          });
          if (!r.ok) {
            rawOutput = await r.text();
            const detail = r.status === 400 || r.status === 404 ? geminiErrorDetail(rawOutput) : '';
            errs.push(`Gemini ${model} ${r.status}: ${detail}`);
            reportJsonAttempt('failed', `HTTP ${r.status}: ${detail}`);
            console.warn(`[tutor-v2] gemini attempt failed kind=json model=${model} key=…${key.slice(-4)} status=${r.status}${detail ? ` detail=${detail}` : ''}`);
            if (r.status === 400 || r.status === 404) invalidModels.add(model);
            continue;
          }
          const rawResponse = await r.text();
          rawOutput = rawResponse;
          const d = JSON.parse(rawResponse);
          const text = ((d.candidates?.[0]?.content?.parts ?? []) as Array<{ text?: string; thought?: boolean }>)
            .filter(p => p.text && !p.thought).map(p => p.text).join('');
          rawOutput = text;
          finishReason = d.candidates?.[0]?.finishReason ?? null;
          if (finishReason === 'MAX_TOKENS') {
            reportJsonAttempt('truncated', 'Gemini JSON output reached the token limit');
            errs.push(`Gemini ${model} JSON output truncated`);
            continue;
          }
          JSON.parse(text); // fail closed on malformed JSON
          reportJsonAttempt('ok');
          flushLogs();
          return new Response(JSON.stringify({ text, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          reportJsonAttempt('failed', message);
          errs.push(message);
        }
      }
      if (nimApiKeys.length && shouldTryNimFallback(primary, false)) {
        try {
          let jsonText = '';
          const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix, requestKind, recordNim);
          console.log(`[tutor-v2] json served by NIM fallback ${result.model} finish=${result.finishReason}`);
          flushLogs();
          return new Response(JSON.stringify({ text: jsonText, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (error) { errs.push(logNimFailure(requestKind, error)); }
      }
      if (groqKey && primary !== 'groq') {
        try {
          let jsonText = '';
          let groqResult: Awaited<ReturnType<typeof streamGroq>> | undefined;
          let groqError: Error | null = null;
          const outcome = await serveWithGroq(
            () => runGroqProvider(groqKey, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix, recordGroq),
            () => false,
            result => { groqResult = result; },
            error => { groqError = error; },
          );
          if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq fallback failed before usable JSON');
          const result = groqResult!;
          JSON.parse(jsonText);
          console.log(`[tutor-v2] json served by Groq fallback ${result.model} finish=${result.finishReason ?? 'unknown'}`);
          flushLogs();
          return new Response(JSON.stringify({ text: jsonText, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (e) { errs.push(`groq fallback: ${(e as Error).message}`); }
      }
      console.warn(`[tutor-v2] json mode failed: ${errs.join(' | ').slice(0, 900)}`);
      await refund();
      flushLogs();
      return errRes('Could not generate a valid response. You have not been charged for this attempt.', 502);
    }

    const enc = new TextEncoder();
    let streamClientClosed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        const work = (async () => {
        let durableText = '';
        let durableCallouts = '';
        let durableFailed = false;
        const send = (o: unknown) => {
          const event = o && typeof o === 'object' ? o as Record<string, unknown> : {};
          if (typeof event.text === 'string') durableText += event.text;
          if (typeof event.callout === 'string') durableCallouts += event.callout;
          if (event.reset) { durableText = ''; durableCallouts = ''; }
          if (event.error) durableFailed = true;
          if (streamClientClosed) {
            if (!resumeActionId) throw new Error('Client disconnected');
            return;
          }
          try { ctrl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`)); }
          catch {
            streamClientClosed = true;
            if (!resumeActionId) throw new Error('Client disconnected');
          }
        };
        const heartbeat = resumeActionId ? setInterval(() => {
          void sb.from('tutor_replies').update({ updated_at: new Date().toISOString() })
            .eq('user_id', user.id).eq('action_id', resumeActionId).eq('status', 'generating')
            .then(({ error }: { error: { message: string } | null }) => {
              if (error) console.warn('[tutor-v2] reply heartbeat failed:', error.message);
            });
        }, 20_000) : null;
        let sentAny = false;
        let anyTextEmitted = false;
        const errs: string[] = [];

        try {
          if (groqKey && primary === 'groq') {
            console.info(`[tutor-v2] primary provider started request_id=${requestId} kind=${requestKind} provider=groq`);
            try {
              let groqFull = '';
              let groqResult: Awaited<ReturnType<typeof streamGroq>> | undefined;
              let groqError: Error | null = null;
              const outcome = await serveWithGroq(
                () => runGroqProvider(groqKey, system, body.contents, chunk => {
                  if (!sentAny) {
                    send({ text: '[RESPONSE_START]\n' });
                    console.info(`[tutor-v2] ttft=${Date.now() - t0}ms setup_ms=${dbMs} kind=${requestKind} client=${requestClient} provider=groq request_id=${requestId}`);
                    sentAny = true;
                  }
                  anyTextEmitted = true;
                  groqFull += chunk;
                  send({ text: redactSecrets(chunk) });
                }, false, priority, suffix, recordGroq),
                () => anyTextEmitted,
                result => { groqResult = result; },
                error => { groqError = error; },
              );
              if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq failed before visible output');
              const result = groqResult!;
              console.log(`[tutor-v2] served by Groq request_id=${requestId} kind=${requestKind} client=${requestClient} model=${result.model} finish=${result.finishReason ?? 'unknown'} total_ms=${Date.now() - t0}`);
              if (body.followup?.system) {
                try {
                  console.log(`[tutor-v2] request kind=callouts parent_kind=${requestKind}`);
                  await runGroqProvider(groqKey, body.followup.system.replace('{{TEACHING}}', groqFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }), false, [], '', recordGroqCallout);
                } catch (e) { console.warn('[tutor-v2] Groq callouts failed:', redactSecrets((e as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              flushLogs();
          if (!streamClientClosed) ctrl.close();
              return;
            } catch (e) {
              errs.push(`groq: ${redactSecrets((e as Error).message).slice(0, 220)}`);
              if (sentAny) {
                await refund();
                send({ error: `stream interrupted: ${(e as Error).message}` });
                flushLogs();
          ctrl.close();
                return;
              }
            }
          } else if (nimApiKeys.length && primary === 'nim') {
            console.info(`[tutor-v2] primary provider started request_id=${requestId} kind=${requestKind} provider=nim`);
            try {
              let nimFull = '';
              const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => {
                if (!sentAny) {
                  send({ text: '[RESPONSE_START]\n' });
                  console.info(`[tutor-v2] ttft=${Date.now() - t0}ms setup_ms=${dbMs} kind=${requestKind} client=${requestClient} provider=nim request_id=${requestId}`);
                  sentAny = true;
                }
                anyTextEmitted = true;
                nimFull += chunk;
                send({ text: redactSecrets(chunk) });
              }, false, priority, suffix, requestKind, recordNim);
              console.log(`[tutor-v2] served by NIM request_id=${requestId} kind=${requestKind} client=${requestClient} model=${result.model} finish=${result.finishReason} total_ms=${Date.now() - t0}`);
              if (body.followup?.system) {
                try {
                  await runNimProvider(nimApiKeys, body.followup.system.replace('{{TEACHING}}', nimFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }), false, [], '', 'callouts', recordNimCallout);
                } catch (error) { console.warn('[tutor-v2] NIM callouts failed:', redactSecrets((error as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              flushLogs();
          ctrl.close();
              return;
            } catch (error) {
              errs.push(logNimFailure(requestKind, error));
              if (anyTextEmitted) {
                await refund();
                send({ error: 'NIM stream interrupted after visible output; retry the request.' });
                flushLogs();
          ctrl.close();
                return;
              }
            }
          } else if (!groqKey) console.warn('[tutor-v2] GROQ_API_KEY not set; using Gemini fallback');
          let geminiResult: {
            model: string;
            value: GeminiHedgeOutput;
            hedged: boolean;
            elapsedMs: number;
          } | undefined;

          if (keys.length) {
            const hedgeMsRaw = Number(Deno.env.get('GEMINI_HEDGE_MS') ?? '2500');
            const hedgeMs = Number.isFinite(hedgeMsRaw) ? Math.max(0, Math.min(10_000, hedgeMsRaw)) : 2500;
            const hedgeModels = [TUTOR_MODELS[0], TUTOR_MODELS[1]] as const;
            let hedgeStarted = false;
            try {
              geminiResult = await runHedgedStream({
                models: hedgeModels,
                hedgeMs,
                startAttempt: async (model, parentSignal, emit) => {
                  const modelIndex = hedgeModels.indexOf(model as typeof hedgeModels[number]);
                  const keyIndex = modelIndex === 0 ? 0 : Math.min(1, keys.length - 1);
                  const key = keys[keyIndex];
                  const attemptStartedAt = Date.now();
                  const timeoutController = new AbortController();
                  const abortFromParent = () => timeoutController.abort(
                    parentSignal.reason ?? new DOMException('Hedge attempt cancelled', 'AbortError'),
                  );
                  if (parentSignal.aborted) abortFromParent();
                  else parentSignal.addEventListener('abort', abortFromParent, { once: true });

                  let timeoutPhase: 'first_token' | 'silence' = 'first_token';
                  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
                    timeoutController.abort(new Error(`no first token in ${FIRST_TOKEN_MS}ms`));
                  }, FIRST_TOKEN_MS);
                  const rearmSilence = () => {
                    if (timer) clearTimeout(timer);
                    timeoutPhase = 'silence';
                    timer = setTimeout(() => {
                      timeoutController.abort(new Error(`silent for ${SILENCE_MS}ms`));
                    }, SILENCE_MS);
                  };

                  let firstTokenAt = 0;
                  let chunks = 0;
                  let chars = 0;
                  let thoughtParts = 0;
                  let blockReason = '';
                  let finish = '';
                  let full = '';
                  let initialOutput = '';
                  let truncated = false;
                  let initialLogged = false;
                  const requestPayload = forModel(model, payload);
                  const reportInitial = (outcome: GeminiCallLog['outcome'], error: string | null = null) => {
                    if (initialLogged) return;
                    initialLogged = true;
                    recordGemini({
                      model,
                      systemPrompt: requestPayload.system_instruction?.parts?.map(part => part.text).join('\n') ?? '',
                      contents: requestPayload.contents,
                      output: initialOutput,
                      finishReason: finish || null,
                      ttftMs: firstTokenAt ? firstTokenAt - attemptStartedAt : null,
                      totalMs: Date.now() - attemptStartedAt,
                      outcome,
                      error,
                    });
                  };

                  console.info(`[tutor-v2] gemini attempt started request_id=${requestId} kind=${requestKind} client=${requestClient} model=${model} key_slot=${keyIndex + 1}`);

                  try {
                    const r = await fetch(
                      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${key}&alt=sse`,
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        signal: timeoutController.signal,
                        body: JSON.stringify(requestPayload),
                      },
                    );
                    if (!r.ok) {
                      const detail = r.status === 400 || r.status === 404 ? geminiErrorDetail(await r.text()) : '';
                      throw new Error(`HTTP ${r.status}${detail ? `: ${detail}` : ''}`);
                    }
                    if (!r.body) throw new Error('Gemini returned an empty response body');

                    const reader = r.body.getReader();
                    const dec = new TextDecoder();
                    let buf = '';
                    const processGeminiLine = (line: string) => {
                      const j = parseGeminiSseLine(line);
                      if (!j) return;
                      const candidates = j.candidates as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> | undefined;
                      const feedback = j.promptFeedback as { blockReason?: string } | undefined;
                      blockReason = feedback?.blockReason ?? blockReason;
                      const parts = candidates?.[0]?.content?.parts ?? [];
                      thoughtParts += parts.filter(part => part.thought).length;
                      finish = candidates?.[0]?.finishReason ?? finish;
                      const chunk = parts.filter(part => part.text && !part.thought).map(part => part.text).join('');
                      if (!chunk) return;
                      if (!firstTokenAt) firstTokenAt = Date.now();
                      chunks++;
                      chars += chunk.length;
                      full += chunk;
                      initialOutput += chunk;
                      rearmSilence();
                      emit(chunk);
                    };

                    while (true) {
                      const { done, value } = await reader.read();
                      if (done) break;
                      buf += dec.decode(value, { stream: true });
                      const lines = buf.split('\n');
                      buf = lines.pop() ?? '';
                      for (const line of lines) processGeminiLine(line.endsWith('\r') ? line.slice(0, -1) : line);
                    }
                    buf += dec.decode();
                    if (buf) processGeminiLine(buf.endsWith('\r') ? buf.slice(0, -1) : buf);
                    if (!firstTokenAt) {
                      throw new Error(`empty stream finish=${finish || 'none'} blockReason=${blockReason || 'none'} thoughtParts=${thoughtParts}`);
                    }

                    reportInitial(finish === 'MAX_TOKENS' ? 'truncated' : 'ok');
                    for (let continuation = 0; continuation < 2 && finish === 'MAX_TOKENS'; continuation++) {
                      const continuationStartedAt = Date.now();
                      finish = await complete(model, key, {
                        ...payload,
                        contents: [...payload.contents,
                          { role: 'model', parts: [{ text: full }] },
                          { role: 'user', parts: [{ text: 'Continue exactly where you stopped. Do not repeat anything or add a preamble.' }] }],
                      }, chunk => {
                        if (!chunk) return;
                        if (!firstTokenAt) firstTokenAt = Date.now();
                        chunks++;
                        chars += chunk.length;
                        full += chunk;
                        rearmSilence();
                        emit(chunk);
                      }, timeoutController.signal, recordGemini);
                      console.info(`[tutor-v2] gemini continuation request_id=${requestId} kind=${requestKind} model=${model} attempt=${continuation + 1} duration_ms=${Date.now() - continuationStartedAt} finish=${finish || 'unknown'} chunks=${chunks} chars=${chars}`);
                    }

                    if (finish === 'MAX_TOKENS') {
                      truncated = true;
                      console.warn(`[tutor-v2] gemini continuation exhausted request_id=${requestId} kind=${requestKind} model=${model} continuation_limit=2 chars=${chars}`);
                    }

                    console.info(`[tutor-v2] gemini attempt completed request_id=${requestId} kind=${requestKind} model=${model} first_token_ms=${firstTokenAt - attemptStartedAt} duration_ms=${Date.now() - attemptStartedAt} chunks=${chunks} chars=${chars} thought_parts=${thoughtParts} finish=${finish || 'unknown'} truncated=${truncated}`);
                    return {
                      model, key, full, finish, truncated,
                      firstTokenMs: firstTokenAt - attemptStartedAt,
                      chunks, chars, thoughtParts,
                    };
                  } catch (error) {
                    const message = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 180);
                    const status = message.match(/HTTP (\d{3})/)?.[1] ?? (timeoutController.signal.aborted ? 'aborted' : 'network');
                    console.warn(`[tutor-v2] gemini attempt failed request_id=${requestId} kind=${requestKind} client=${requestClient} model=${model} key_slot=${keyIndex + 1} status=${status} phase=${timeoutPhase} first_token_ms=${firstTokenAt ? firstTokenAt - attemptStartedAt : 'none'} duration_ms=${Date.now() - attemptStartedAt} chunks=${chunks} chars=${chars} detail=${message}`);
                    throw error;
                  } finally {
                    if (timer) clearTimeout(timer);
                    parentSignal.removeEventListener('abort', abortFromParent);
                  }
                },
                onText: chunk => {
                  if (!sentAny) {
                    send({ text: '[RESPONSE_START]\n' });
                    console.info(`[tutor-v2] ttft=${Date.now() - t0}ms setup_ms=${dbMs} kind=${requestKind} client=${requestClient} request_id=${requestId}`);
                    sentAny = true;
                  }
                  anyTextEmitted = true;
                  send({ text: redactSecrets(chunk) });
                },
                onAttemptStart: model => {
                  console.info(`[tutor-v2] hedge attempt registered request_id=${requestId} kind=${requestKind} model=${model}`);
                },
                onHedgeStarted: (model, afterMs, reason) => {
                  hedgeStarted = true;
                  console.info(`[tutor-v2] hedge started kind=${requestKind} client=${requestClient} request_id=${requestId} model=${model} after=${afterMs}ms reason=${reason} hedge_count=1`);
                },
                onWinner: (model, afterMs) => {
                  console.info(`[tutor-v2] hedge winner=${model} kind=${requestKind} client=${requestClient} request_id=${requestId} after=${afterMs}ms hedged=${hedgeStarted}`);
                },
                onLoserAbort: (model, winnerModel) => {
                  console.info(`[tutor-v2] hedge loser aborted request_id=${requestId} loser=${model} winner=${winnerModel}`);
                },
              });
            } catch (error) {
              const detail = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 500);
              errs.push(`Gemini hedge: ${detail}`);
              console.warn(`[tutor-v2] gemini hedge exhausted request_id=${requestId} kind=${requestKind} client=${requestClient} duration_ms=${Date.now() - t0} attempts=2 visible_text=${anyTextEmitted} next_provider=${nimApiKeys.length ? 'nim' : groqKey ? 'groq' : 'none'} detail=${detail}`);
              if (anyTextEmitted) {
                await refund();
                send({ error: 'Gemini stream interrupted after the winning model started; retry the request.' });
                flushLogs();
          ctrl.close();
                return 'done';
              }
            }
          } else {
            console.warn(`[tutor-v2] Gemini skipped request_id=${requestId} kind=${requestKind} reason=no_GEMINI_API_KEYS`);
          }

          if (geminiResult) {
            const result = geminiResult.value;
            console.info(`[tutor-v2] gemini selected request_id=${requestId} kind=${requestKind} client=${requestClient} model=${result.model} hedge_used=${geminiResult.hedged} first_token_ms=${result.firstTokenMs} duration_ms=${geminiResult.elapsedMs} chunks=${result.chunks} chars=${result.chars} finish=${result.finish || 'unknown'}`);
            if (result.truncated) {
              send({ reset: true });
              sentAny = false;
              anyTextEmitted = false;
              console.warn(`[tutor-v2] gemini output reset request_id=${requestId} model=${result.model} reason=max_tokens_after_two_continuations next_provider=${nimApiKeys.length ? 'nim' : groqKey ? 'groq' : 'none'}`);
            } else {
              if (body.followup?.system) {
                const calloutStartedAt = Date.now();
                let calloutChunks = 0;
                let calloutChars = 0;
                console.info(`[tutor-v2] callouts started request_id=${requestId} kind=${requestKind} model=${result.model}`);
                try {
                  await complete(result.model, result.key, {
                    system_instruction: { parts: [{ text: body.followup.system.replace('{{TEACHING}}', result.full.slice(0, 6000)) }] },
                    contents: [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    generationConfig: { ...payload.generationConfig, maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 512 } },
                  }, chunk => {
                    calloutChunks++;
                    calloutChars += chunk.length;
                    send({ callout: redactSecrets(chunk) });
                  }, undefined, recordGeminiCallout);
                  console.info(`[tutor-v2] callouts completed request_id=${requestId} model=${result.model} duration_ms=${Date.now() - calloutStartedAt} chunks=${calloutChunks} chars=${calloutChars}`);
                } catch (error) {
                  console.warn(`[tutor-v2] callouts failed request_id=${requestId} model=${result.model} duration_ms=${Date.now() - calloutStartedAt} detail=${redactSecrets((error as Error).message).slice(0, 180)}`);
                }
              }
              send({ finish: result.finish });
              send({ usage: { today: rl.today, limit: rl.limit } });
              console.info(`[tutor-v2] done kind=${requestKind} client=${requestClient} request_id=${requestId} model=${result.model} hedge_used=${geminiResult.hedged} total_ms=${Date.now() - t0} chars=${result.chars}`);
              flushLogs();
          ctrl.close();
              return 'done';
            }
          }
          // NIM is the middle fallback. Only a pre-output failure or a reset truncated
          // response may continue to the next provider.
          if (nimApiKeys.length && shouldTryNimFallback(primary, anyTextEmitted)) {
            console.info(`[tutor-v2] fallback started request_id=${requestId} kind=${requestKind} provider=nim`);
            try {
              let nimFull = '';
              const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => {
                if (!sentAny) {
                  send({ text: '[RESPONSE_START]\n' });
                  console.info(`[tutor-v2] ttft=${Date.now() - t0}ms setup_ms=${dbMs} kind=${requestKind} client=${requestClient} provider=nim request_id=${requestId}`);
                  sentAny = true;
                }
                anyTextEmitted = true;
                nimFull += chunk;
                send({ text: redactSecrets(chunk) });
              }, false, priority, suffix, requestKind, recordNim);
              console.log(`[tutor-v2] served by NIM fallback request_id=${requestId} kind=${requestKind} client=${requestClient} model=${result.model} finish=${result.finishReason} total_ms=${Date.now() - t0}`);
              if (body.followup?.system) {
                try {
                  await runNimProvider(nimApiKeys, body.followup.system.replace('{{TEACHING}}', nimFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }), false, [], '', 'callouts', recordNimCallout);
                } catch (error) { console.warn('[tutor-v2] NIM fallback callouts failed:', redactSecrets((error as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              flushLogs();
          ctrl.close();
              return;
            } catch (error) {
              errs.push(logNimFailure(requestKind, error));
              if (anyTextEmitted) {
                await refund();
                send({ error: 'NIM stream interrupted after visible output; retry the request.' });
                flushLogs();
          ctrl.close();
                return;
              }
            }
          }
          // Groq is last unless explicitly configured as primary.
          if (groqKey && shouldTryGroqFallback(primary, anyTextEmitted)) {
            console.info(`[tutor-v2] fallback started request_id=${requestId} kind=${requestKind} provider=groq`);
            try {
              let groqFull = '';
              let groqResult: Awaited<ReturnType<typeof streamGroq>> | undefined;
              let groqError: Error | null = null;
              const outcome = await serveWithGroq(
                () => runGroqProvider(groqKey, system, body.contents, chunk => {
                  if (!sentAny) {
                    send({ text: '[RESPONSE_START]\n' });
                    console.info(`[tutor-v2] ttft=${Date.now() - t0}ms setup_ms=${dbMs} kind=${requestKind} client=${requestClient} provider=groq request_id=${requestId}`);
                    sentAny = true;
                  }
                  anyTextEmitted = true;
                  groqFull += chunk;
                  send({ text: redactSecrets(chunk) });
                }, false, priority, suffix, recordGroq),
                () => anyTextEmitted,
                result => { groqResult = result; },
                error => { groqError = error; },
              );
              if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq fallback failed before visible output');
              const result = groqResult!;
              console.log(`[tutor-v2] served by Groq fallback request_id=${requestId} kind=${requestKind} client=${requestClient} model=${result.model} finish=${result.finishReason ?? 'unknown'} total_ms=${Date.now() - t0}`);
              if (body.followup?.system) {
                try {
                  console.log(`[tutor-v2] request kind=callouts parent_kind=${requestKind}`);
                  await runGroqProvider(groqKey, body.followup.system.replace('{{TEACHING}}', groqFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }), false, [], '', recordGroqCallout);
                } catch (e) { console.warn('[tutor-v2] Groq fallback callouts failed:', redactSecrets((e as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              flushLogs();
          ctrl.close();
              return;
            } catch (e) {
              errs.push(`groq fallback: ${redactSecrets((e as Error).message).slice(0, 220)}`);
              if (anyTextEmitted) {
                await refund();
                send({ error: `stream interrupted: ${(e as Error).message}` });
                flushLogs();
          ctrl.close();
                return;
              }
            }
          }
          console.warn(`[tutor-v2] all providers failed request_id=${requestId} kind=${requestKind} client=${requestClient} total_ms=${Date.now() - t0} next=none errors=${errs.join(' | ').slice(0, 900)}`);
          await refund();
          send({ error: `tutor-v2 unavailable: ${errs.slice(-2).join(' | ')}` });
          flushLogs();
        } catch (unexpected) {
          durableFailed = true;
          await refund();
          send({ error: `tutor-v2 unexpected error: ${(unexpected as Error).message}` });
          flushLogs();
        } finally {
          if (heartbeat) clearInterval(heartbeat);
          if (resumeActionId) {
            const body = durableText + (durableCallouts ? '\\n\\n<!--TUTOR_CALLOUTS_START-->\\n' + durableCallouts : '');
            const update = durableFailed
              ? { status: 'failed', updated_at: new Date().toISOString() }
              : { status: 'done', body, updated_at: new Date().toISOString() };
            const { error } = await sb.from('tutor_replies').update(update)
              .eq('user_id', user.id).eq('action_id', resumeActionId).eq('status', 'generating');
            if (error) console.error('[tutor-v2] durable reply finalization failed:', error.message);
          }
        }
        if (!streamClientClosed) ctrl.close();
        })();
        if (resumeActionId) EdgeRuntime.waitUntil(work);
        else void work;
      },
      cancel() { streamClientClosed = true; },
    });

    return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
  } catch (e) {
    console.error('[tutor-v2] fatal request_id=' + requestId + ':', e);
    return errRes((e as Error).message, 500);
  }
});
