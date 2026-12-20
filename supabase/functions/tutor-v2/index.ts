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
import { streamNim } from '../_shared/nim.ts';
import { forModel, TUTOR_MODELS } from '../_shared/gemini-models.ts';
import { composeGeminiSystem, sanitizeGeminiErrorText, serveWithGemini, serveWithGroq, shouldTryGroqFallback, shouldTryNimFallback, tutorProviderOrder } from './provider-order.ts';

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
  priority: { kind: 'lesson_state' | 'course_material' | 'memory'; text: string }[] = [],
  suffix = '',
) {
  if (Date.now() < groqCooldownUntil) throw new Error('Groq cooldown active after HTTP 429');
  if (groqCooldownUntil) {
    groqCooldownUntil = 0;
    console.info('[tutor-v2] Groq 429 cooldown reset');
  }
  try {
    return await streamGroq(key, system, contents, onText, jsonMode, priority, suffix);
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
  priority: { kind: 'lesson_state' | 'course_material' | 'memory'; text: string }[] = [],
  suffix = '', kind = 'teach',
) {
  return await streamNim(keys, system, contents, onText, jsonMode, priority, suffix, kind);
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

// One streamed continuation/follow-up call. Returns the finishReason.
async function complete(model: string, key: string, payload: TutorGeminiPayload, onText: (t: string) => void): Promise<string> {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${key}&alt=sse`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(forModel(model, payload)), signal: AbortSignal.timeout(45_000) },
  );
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let buf = '', finish = '';
  const processLine = (line: string) => {
    const j = parseGeminiSseLine(line);
    if (!j) return;
    const candidates = j.candidates as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> | undefined;
    finish = candidates?.[0]?.finishReason ?? finish;
    const text = (candidates?.[0]?.content?.parts ?? []).filter(p => p.text && !p.thought).map(p => p.text).join('');
    if (text) onText(text);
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
  return finish;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return errRes('POST only', 405);
  const t0 = Date.now();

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
      v2?: { courseId?: string; mode?: 'teach' | 'ask'; kind?: 'teach' | 'callouts' | 'check' | 'evaluate' | 'ask' | 'json'; client?: 'course' | 'career'; priority?: { kind: 'lesson_state' | 'course_material' | 'memory'; text: string }[] };
      json?: boolean;                  // quiz / exam / marking
      followup?: { system?: string };  // callouts, streamed after the teaching, same charge
    };
    if (!body.contents?.length) return errRes('contents array required', 400);
    if (JSON.stringify(body).length > 200_000) return errRes('Payload too large', 413);
    const requestKind = body.v2?.kind ?? (body.json ? 'json' : 'teach');
    const requestClient = body.v2?.client ?? 'unknown';
    console.info('[tutor-v2] request kind=' + requestKind + ' client=' + requestClient);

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
      const { data: style } = await sb.from('student_learning_prefs')
        .select('depth, tone, example_style').eq('user_id', user.id).maybeSingle();
      suffix += styleInstruction(style);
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

    const rl = await reserveCall(user.id, resolveLimit(profile?.tier ?? null, profile?.subscription_expires_at ?? null), sb);
    if (!rl.ok) return errRes(rl.reason, 429);
    const refund = () => sb.rpc('refund_ai_call', { p_user_id: user.id, p_bucket: rl.bucket });

    // ── JSON mode: validate first, charge only if the student gets usable JSON ──
    if (body.json) {
      const errs: string[] = [];
      if (nimApiKeys.length && primary === 'nim') {
        try {
          let jsonText = '';
          const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix, requestKind);
          console.log(`[tutor-v2] json served by NIM ${result.model} finish=${result.finishReason}`);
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
            () => runGroqProvider(groqKey, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix),
            () => false,
            result => { groqResult = result; },
            error => { groqError = error; },
          );
          if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq failed before usable JSON');
          const result = groqResult!;
          JSON.parse(jsonText);
          console.log(`[tutor-v2] json served by Groq ${result.model} finish=${result.finishReason ?? 'unknown'}`);
          return new Response(JSON.stringify({ text: jsonText, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (e) { errs.push(`groq: ${(e as Error).message}`); }
      }
      // Two keys on each model; a malformed request (400/404) is model-level, not key-level.
      const invalidModels = new Set<string>();
      for (const [i, key] of keys.slice(0, 4).entries()) {
        const model = TUTOR_MODELS[i < 2 ? 0 : 1];
        if (invalidModels.has(model)) continue;
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(forModel(model, { ...payload, generationConfig: { ...payload.generationConfig, maxOutputTokens: MAX_OUTPUT, responseMimeType: 'application/json' } })),
            signal: AbortSignal.timeout(60_000),
          });
          if (!r.ok) {
            const detail = r.status === 400 || r.status === 404 ? geminiErrorDetail(await r.text()) : '';
            errs.push(`Gemini ${model} ${r.status}: ${detail}`);
            console.warn(`[tutor-v2] gemini attempt failed kind=json model=${model} key=…${key.slice(-4)} status=${r.status}${detail ? ` detail=${detail}` : ''}`);
            if (r.status === 400 || r.status === 404) invalidModels.add(model);
            continue;
          }
          const d = await r.json();
          const text = ((d.candidates?.[0]?.content?.parts ?? []) as Array<{ text?: string; thought?: boolean }>)
            .filter(p => p.text && !p.thought).map(p => p.text).join('');
          JSON.parse(text); // throws on truncated or malformed output
          return new Response(JSON.stringify({ text, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (e) { errs.push((e as Error).message); }
      }
      if (nimApiKeys.length && shouldTryNimFallback(primary, false)) {
        try {
          let jsonText = '';
          const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix, requestKind);
          console.log(`[tutor-v2] json served by NIM fallback ${result.model} finish=${result.finishReason}`);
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
            () => runGroqProvider(groqKey, system, body.contents, chunk => { jsonText += chunk; }, true, priority, suffix),
            () => false,
            result => { groqResult = result; },
            error => { groqError = error; },
          );
          if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq fallback failed before usable JSON');
          const result = groqResult!;
          JSON.parse(jsonText);
          console.log(`[tutor-v2] json served by Groq fallback ${result.model} finish=${result.finishReason ?? 'unknown'}`);
          return new Response(JSON.stringify({ text: jsonText, usage: { today: rl.today, limit: rl.limit } }),
            { headers: { ...cors, 'Content-Type': 'application/json' } });
        } catch (e) { errs.push(`groq fallback: ${(e as Error).message}`); }
      }
      console.warn(`[tutor-v2] json mode failed: ${errs.join(' | ').slice(0, 900)}`);
      await refund();
      return errRes('Could not generate a valid response. You have not been charged for this attempt.', 502);
    }

    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        const send = (o: unknown) => ctrl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
        let sentAny = false;
        let anyTextEmitted = false;
        const errs: string[] = [];

        try {
          if (groqKey && primary === 'groq') {
            try {
              let groqFull = '';
              let groqResult: Awaited<ReturnType<typeof streamGroq>> | undefined;
              let groqError: Error | null = null;
              const outcome = await serveWithGroq(
                () => runGroqProvider(groqKey, system, body.contents, chunk => {
                  if (!sentAny) { send({ text: '[RESPONSE_START]\n' }); sentAny = true; }
                  anyTextEmitted = true;
                  groqFull += chunk;
                  send({ text: redactSecrets(chunk) });
                }, false, priority, suffix),
                () => anyTextEmitted,
                result => { groqResult = result; },
                error => { groqError = error; },
              );
              if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq failed before visible output');
              const result = groqResult!;
              console.log(`[tutor-v2] served by Groq ${result.model} finish=${result.finishReason ?? 'unknown'} total=${Date.now() - t0}ms`);
              if (body.followup?.system) {
                try {
                  console.log(`[tutor-v2] request kind=callouts parent_kind=${requestKind}`);
                  await runGroqProvider(groqKey, body.followup.system.replace('{{TEACHING}}', groqFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }));
                } catch (e) { console.warn('[tutor-v2] Groq callouts failed:', redactSecrets((e as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              ctrl.close();
              return;
            } catch (e) {
              errs.push(`groq: ${redactSecrets((e as Error).message).slice(0, 220)}`);
              if (sentAny) {
                await refund();
                send({ error: `stream interrupted: ${(e as Error).message}` });
                ctrl.close();
                return;
              }
            }
          } else if (nimApiKeys.length && primary === 'nim') {
            try {
              let nimFull = '';
              const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => {
                if (!sentAny) { send({ text: '[RESPONSE_START]\n' }); sentAny = true; }
                anyTextEmitted = true;
                nimFull += chunk;
                send({ text: redactSecrets(chunk) });
              }, false, priority, suffix, requestKind);
              console.log(`[tutor-v2] served by NIM ${result.model} finish=${result.finishReason} total=${Date.now() - t0}ms`);
              if (body.followup?.system) {
                try {
                  await runNimProvider(nimApiKeys, body.followup.system.replace('{{TEACHING}}', nimFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }), false, [], '', 'callouts');
                } catch (error) { console.warn('[tutor-v2] NIM callouts failed:', redactSecrets((error as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              ctrl.close();
              return;
            } catch (error) {
              errs.push(logNimFailure(requestKind, error));
              if (anyTextEmitted) {
                await refund();
                send({ error: 'NIM stream interrupted after visible output; retry the request.' });
                ctrl.close();
                return;
              }
            }
          } else if (!groqKey) console.warn('[tutor-v2] GROQ_API_KEY not set; using Gemini fallback');
          const failures: Record<string, number> = {};
          const permanentlyFailed = new Set<string>();
          const attempts = TUTOR_MODELS.flatMap((model, m) => keys.slice(0, 2).map(key => ({ model, key, allowed: m + 1 })));
          const geminiOutcome = await serveWithGemini(async () => {
            for (const { model, key, allowed } of attempts) {
            if (permanentlyFailed.has(model) || (failures[model] ?? 0) >= allowed) continue;
            const fail = () => { failures[model] = (failures[model] ?? 0) + 1; };
            const abort = new AbortController();
            let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => abort.abort(new Error(`no first token in ${FIRST_TOKEN_MS}ms`)), FIRST_TOKEN_MS);
            const rearm = (ms: number) => { if (timer) clearTimeout(timer); timer = setTimeout(() => abort.abort(new Error(`silent for ${ms}ms`)), ms); };

            try {
              const r = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?key=${key}&alt=sse`,
                {
                  method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
                  // A retry skips thinking so it can start sooner.
                  body: JSON.stringify(forModel(model, Object.keys(failures).length
                    ? { ...payload, generationConfig: { ...payload.generationConfig, thinkingConfig: { thinkingBudget: 0 } } }
                    : payload)),
                },
              );
              if (!r.ok) {
                const detail = r.status === 400 || r.status === 404 ? geminiErrorDetail(await r.text()) : '';
                errs.push(`${model} …${key.slice(-4)} HTTP ${r.status}${detail ? `: ${detail}` : ''}`);
                console.warn(`[tutor-v2] gemini attempt failed kind=${requestKind} model=${model} key=…${key.slice(-4)} status=${r.status}${detail ? ` detail=${detail}` : ''}`);
                if (r.status === 400 || r.status === 404) permanentlyFailed.add(model);
                else if (r.status >= 500) fail();
                if (timer) clearTimeout(timer);
                continue;
              }
              const reader = r.body!.getReader();
              const dec = new TextDecoder();
              let buf = '';
              let full = '';
              let finish = '';
              let blockReason = '';
              let thoughtParts = 0;
              const processGeminiLine = (line: string) => {
                const j = parseGeminiSseLine(line);
                if (!j) return;
                const candidates = j.candidates as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> | undefined;
                const feedback = j.promptFeedback as { blockReason?: string } | undefined;
                blockReason = feedback?.blockReason ?? blockReason;
                const parts = candidates?.[0]?.content?.parts ?? [];
                thoughtParts += parts.filter(p => p.thought).length;
                finish = candidates?.[0]?.finishReason ?? finish;
                const chunk = parts.filter(p => p.text && !p.thought).map(p => p.text).join('');
                if (!chunk) return;
                if (!sentAny) {
                  send({ text: '[RESPONSE_START]\n' });
                  console.log(`[tutor-v2] ttft=${Date.now() - t0}ms (setup=${dbMs}ms) kind=${requestKind} client=${requestClient} model=${model} user=${user.id.slice(0, 8)}`);
                  sentAny = true;
                }
                anyTextEmitted = true;
                rearm(SILENCE_MS);
                full += chunk;
                send({ text: redactSecrets(chunk) });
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
              if (timer) clearTimeout(timer);
              if (!sentAny) { errs.push(`…${key.slice(-4)} empty stream`); console.warn(`[tutor-v2] gemini attempt failed kind=${requestKind} model=${model} key=…${key.slice(-4)} status=empty finish=${finish || 'none'} blockReason=${blockReason || 'none'} thoughtParts=${thoughtParts}`); continue; }

              // Cut off at the output ceiling: continue where it stopped (max 2 more calls)
              for (let n = 0; n < 2 && finish === 'MAX_TOKENS'; n++) {
                const more = await complete(model, key, {
                  ...payload,
                  contents: [...payload.contents,
                    { role: 'model', parts: [{ text: full }] },
                    { role: 'user', parts: [{ text: 'Continue exactly where you stopped. Do not repeat anything or add a preamble.' }] }],
                }, chunk => { anyTextEmitted = true; full += chunk; send({ text: redactSecrets(chunk) }); });
                finish = more;
              }

              if (finish === 'MAX_TOKENS') {
                errs.push(`${model} remained truncated after two continuation attempts`);
                if (sentAny) { send({ reset: true }); sentAny = false; }
                anyTextEmitted = false;
                fail();
                continue;
              }

              // Callouts: a second call with its own output budget. A failure here is not fatal;
              // the client then generates them the old way.
              if (body.followup?.system) {
                try {
                  await complete(model, key, {
                    system_instruction: { parts: [{ text: body.followup.system.replace('{{TEACHING}}', () => full.slice(0, 6000)) }] },
                    contents: [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    generationConfig: { ...payload.generationConfig, maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 512 } },
                  }, chunk => send({ callout: redactSecrets(chunk) }));
                } catch (e) { console.warn('[tutor-v2] callouts failed:', (e as Error).message); }
              }

              // Success: the reserved message stands
              send({ finish });
              send({ usage: { today: rl.today, limit: rl.limit } });
              console.log(`[tutor-v2] done kind=${requestKind} client=${requestClient} total=${Date.now() - t0}ms`);
              ctrl.close();
              return 'done';
            } catch (e) {
              if (timer) clearTimeout(timer);
              errs.push(`${model} …${key.slice(-4)} ${(e as Error).message}`);
              console.warn(`[tutor-v2] gemini attempt failed kind=${requestKind} model=${model} key=…${key.slice(-4)} status=network detail=${redactSecrets((e as Error).message).slice(0, 160)}`);
              fail();
              if (sentAny) {
                // Mid-stream failure: do not mix two models' text; let the client fall back and reset.
                await refund();
                send({ error: `stream interrupted: ${(e as Error).message}` });
                ctrl.close();
                return 'done';
              }
            }
            }
            return 'failed_before_text';
          });
          if (geminiOutcome === 'done') return;
          // NIM is the middle fallback. Only a pre-output failure may continue.
          if (nimApiKeys.length && shouldTryNimFallback(primary, anyTextEmitted)) {
            try {
              let nimFull = '';
              const result = await runNimProvider(nimApiKeys, system, body.contents, chunk => {
                if (!sentAny) { send({ text: '[RESPONSE_START]\n' }); sentAny = true; }
                anyTextEmitted = true;
                nimFull += chunk;
                send({ text: redactSecrets(chunk) });
              }, false, priority, suffix, requestKind);
              console.log(`[tutor-v2] served by NIM fallback ${result.model} finish=${result.finishReason} total=${Date.now() - t0}ms`);
              if (body.followup?.system) {
                try {
                  await runNimProvider(nimApiKeys, body.followup.system.replace('{{TEACHING}}', nimFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }), false, [], '', 'callouts');
                } catch (error) { console.warn('[tutor-v2] NIM fallback callouts failed:', redactSecrets((error as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              ctrl.close();
              return;
            } catch (error) {
              errs.push(logNimFailure(requestKind, error));
              if (anyTextEmitted) {
                await refund();
                send({ error: 'NIM stream interrupted after visible output; retry the request.' });
                ctrl.close();
                return;
              }
            }
          }
          // Groq is last unless explicitly configured as primary.
          if (groqKey && shouldTryGroqFallback(primary, anyTextEmitted)) {
            try {
              let groqFull = '';
              let groqResult: Awaited<ReturnType<typeof streamGroq>> | undefined;
              let groqError: Error | null = null;
              const outcome = await serveWithGroq(
                () => runGroqProvider(groqKey, system, body.contents, chunk => {
                  if (!sentAny) { send({ text: '[RESPONSE_START]\n' }); sentAny = true; }
                  anyTextEmitted = true;
                  groqFull += chunk;
                  send({ text: redactSecrets(chunk) });
                }, false, priority, suffix),
                () => anyTextEmitted,
                result => { groqResult = result; },
                error => { groqError = error; },
              );
              if (outcome === 'failed_before_text') throw groqError ?? new Error('Groq fallback failed before visible output');
              const result = groqResult!;
              console.log(`[tutor-v2] served by Groq fallback ${result.model} finish=${result.finishReason ?? 'unknown'} total=${Date.now() - t0}ms`);
              if (body.followup?.system) {
                try {
                  console.log(`[tutor-v2] request kind=callouts parent_kind=${requestKind}`);
                  await runGroqProvider(groqKey, body.followup.system.replace('{{TEACHING}}', groqFull.slice(0, 6000)),
                    [{ role: 'user', parts: [{ text: 'Generate the 5 callout blocks now.' }] }],
                    chunk => send({ callout: redactSecrets(chunk) }));
                } catch (e) { console.warn('[tutor-v2] Groq fallback callouts failed:', redactSecrets((e as Error).message).slice(0, 180)); }
              }
              send({ finish: result.finishReason });
              send({ usage: { today: rl.today, limit: rl.limit } });
              ctrl.close();
              return;
            } catch (e) {
              errs.push(`groq fallback: ${redactSecrets((e as Error).message).slice(0, 220)}`);
              if (anyTextEmitted) {
                await refund();
                send({ error: `stream interrupted: ${(e as Error).message}` });
                ctrl.close();
                return;
              }
            }
          }
          console.warn(`[tutor-v2] Groq and Gemini providers failed after ${Date.now() - t0}ms: ${errs.join(' | ').slice(0, 900)}`);
          await refund();
          send({ error: `tutor-v2 unavailable: ${errs.slice(-2).join(' | ')}` });
        } catch (unexpected) {
          await refund();
          send({ error: `tutor-v2 unexpected error: ${(unexpected as Error).message}` });
        }
        ctrl.close();
      },
    });

    return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
  } catch (e) {
    console.error('[tutor-v2] fatal:', e);
    return errRes((e as Error).message, 500);
  }
});
