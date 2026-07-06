import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Menu, X, Send, Square, ChevronRight, ExternalLink, RotateCcw, AlertCircle, RefreshCw, WifiOff , Volume2, Pause, Play } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import TutorTypingIndicator from '@/components/TutorTypingIndicator';
import { supabase } from '@/integrations/supabase/client';
import Header from '@/components/Header';
import { useLearnerProfile } from '@/lib/learner-profile';
import SafeMarkdown from '@/components/SafeMarkdown';
import {
  KB, RW_KB, CAREERS, DOMAINS, prepQuestions,
  type Career, type TopicItem,
} from '@/lib/tutor-data';
import AIMessageCounter, { type AIUsage } from '@/components/AIMessageCounter';
import { useUsageEscalation } from '@/hooks/useUsageEscalation';
import UsageLimitModal from '@/components/UsageLimitModal';
import { log } from '@/lib/logger';

// ── Friendly error mapping ────────────────────────────────────────────────────
function friendlyError(raw: string): { title: string; message: string; canRetry: boolean } {
  const m = raw.toLowerCase();

  // ── Network & connectivity ─────────────────────────────────────────────────
  if (m.includes('networkerror') || m.includes('failed to fetch') || m.includes('load failed'))
    return { title: 'No internet connection', message: "Check your connection and try again. Your progress is saved.", canRetry: true };
  if (m.includes('504') || m.includes('gateway timeout'))
    return { title: 'Connection timed out', message: "The server took too long to respond. Try again in a moment.", canRetry: true };
  if (m.includes('502') || m.includes('bad gateway'))
    return { title: 'Connection dropped', message: "The connection was interrupted before a response arrived. Try again.", canRetry: true };
  if (m.includes('timed out') || m.includes('timeout') || m.includes('aborted'))
    return { title: 'Request timed out', message: "The AI is taking too long right now. Try again or rephrase your message.", canRetry: true };

  // ── Auth & access ──────────────────────────────────────────────────────────
  if (m.includes('jwt expired') || m.includes('token expired') || m.includes('session expired'))
    return { title: 'Session expired', message: "You've been signed out. Refresh the page to sign back in.", canRetry: false };
  if (m.includes('401') || m.includes('unauthorized') || m.includes('jwt') || m.includes('bearer token') || m.includes('access_token'))
    return { title: 'Not signed in', message: "Sign in to use the AI tutor.", canRetry: false };
  if (m.includes('subscription') || m.includes('not subscribed') || m.includes('upgrade'))
    return { title: 'Subscription required', message: "This feature is for subscribers. Upgrade your plan to continue.", canRetry: false };
  if (m.includes('403') || m.includes('forbidden'))
    return { title: 'Access denied', message: "You don't have access to this. Check your subscription or contact support.", canRetry: false };

  // ── Rate limits & quotas ───────────────────────────────────────────────────
  if (m.includes('daily limit') || m.includes('rate limit') || m.includes('429') || m.includes('too many requests'))
    return { title: 'Daily limit reached', message: "You've used all your messages for today. Your limit resets at midnight.", canRetry: false };
  if (m.includes('quota') || m.includes('exceeded'))
    return { title: 'Usage quota reached', message: "You've hit your usage quota. Wait a bit before sending another message.", canRetry: false };

  // ── AI service issues ──────────────────────────────────────────────────────
  if (m.includes('503') || m.includes('service unavailable') || m.includes('overloaded') || m.includes('all backends'))
    return { title: 'AI unavailable', message: "The AI service is overloaded right now. Wait a moment and try again.", canRetry: true };
  if (m.includes('model') || m.includes('not found') || m.includes('404'))
    return { title: 'AI model unavailable', message: "The requested AI model isn't available right now. Try again shortly.", canRetry: true };
  if (m.includes('content') || m.includes('blocked') || m.includes('filtered') || m.includes('safety'))
    return { title: 'Message blocked', message: "Your message was flagged by a content filter. Try rephrasing it.", canRetry: false };
  if (m.includes('empty') || m.includes('no response') || m.includes('stream completed without'))
    return { title: 'No response received', message: "The AI didn't send a response this time. Try again.", canRetry: true };
  if (m.includes('truncat') || m.includes('incomplete'))
    return { title: 'Response cut short', message: "The AI's response was cut off before it finished. Try again.", canRetry: true };

  // ── App-level errors ───────────────────────────────────────────────────────
  if (m.includes('500') || m.includes('internal server') || m.includes('proxy 5'))
    return { title: 'Server error', message: "Something went wrong on our end. Try again — this is usually temporary.", canRetry: true };
  if (m.includes('context') || m.includes('too long') || m.includes('maximum') || m.includes('length'))
    return { title: 'Conversation too long', message: "This session is too long for the AI to process. Start a new session to continue.", canRetry: false };
  if (m.includes('grading failed') || m.includes('marking failed'))
    return { title: 'Grading failed', message: "Couldn't grade your submission. Try submitting again.", canRetry: true };
  if (m.includes('quiz generation') || m.includes('exam generation') || m.includes('json') || m.includes('parse') || m.includes('unexpected token'))
    return { title: 'Generation failed', message: "Couldn't generate a response in the right format. Try again.", canRetry: true };
  if (m.includes('supabase') || m.includes('database') || m.includes('postgrest'))
    return { title: 'Save failed', message: "Your response couldn't be saved. Try again — your session is still active.", canRetry: true };
  if (m.includes('undefined') || m.includes('null'))
    return { title: 'Unexpected response', message: "Got an unexpected response from the AI. Try again.", canRetry: true };

  // ── Fallthrough ────────────────────────────────────────────────────────────
  return { title: 'Something went wrong', message: "An unexpected error occurred. Try again or contact support if it keeps happening.", canRetry: true };
}

function ErrorCard({ raw, onRetry, onDismiss }: { raw: string; onRetry?: () => void; onDismiss: () => void }) {
  const { title, message, canRetry } = friendlyError(raw);
  const m = raw.toLowerCase();
  const isNetwork = m.includes('networkerror') || m.includes('failed to fetch') || m.includes('load failed');
  const notCounted =
    isNetwork ||
    m.includes('timeout') || m.includes('timed out') || m.includes('504') ||
    m.includes('503') || m.includes('service unavailable') || m.includes('overloaded') ||
    m.includes('502') || m.includes('bad gateway') ||
    m.includes('500') || m.includes('internal server') ||
    m.includes('all backends') || m.includes('no response generated') ||
    m.includes('empty') || m.includes('stream completed without');
  return (
    <div className="mx-4 my-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-3 flex gap-3 items-start">
      <div className="mt-0.5 shrink-0">
        {isNetwork
          ? <WifiOff className="h-4 w-4 text-destructive" />
          : <AlertCircle className="h-4 w-4 text-destructive" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-destructive">{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{message}</p>
        {notCounted && (
          <p className="text-xs text-emerald-400/80 mt-1">
            ✓ This did not count against your daily message limit.
          </p>
        )}
        <div className="flex gap-2 mt-2">
          {canRetry && onRetry && (
            <button onClick={onRetry} className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-medium transition-colors">
              <RefreshCw className="h-3 w-3" /> Try again
            </button>
          )}
          <button onClick={onDismiss} className="text-xs text-muted-foreground hover:text-foreground transition-colors">
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Proxy ────────────────────────────────────────────────────
const PROXY = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/gemini-proxy`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

// ─── Context window management ────────────────────────────────
// Career tutor sessions reset naturally when switching topics,
// so limits are slightly more generous than the course tutor.
const HISTORY_LIMIT = 24;     // max messages sent to AI per call
const SUMMARY_TRIGGER = 20;   // start summarising when history reaches this

async function getToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  let session = data.session;
  // If there's no session, or the access token is already expired or about
  // to expire in the next 30s, refresh proactively before using it. A long
  // tutoring session can outlive the access token's lifetime — without this,
  // a student who never signed out gets a confusing "Not signed in" error
  // the moment the edge function correctly rejects a stale bearer token.
  const expiringSoon = session?.expires_at != null && session.expires_at * 1000 - Date.now() < 30_000;
  if (!session || expiringSoon) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session) session = refreshed.session;
  }
  return session?.access_token ?? '';
}

// Summarises the oldest half of a conversation into one compact block.
// Preserves: topics covered, student understanding, mistakes + corrections,
// career context, and where the session left off.
async function summariseHistory(
  systemPrompt: string,
  messages: Msg[],
  accessToken: string,
): Promise<Msg[]> {
  const half = Math.floor(messages.length / 2);
  const toSummarise = messages.slice(0, half);
  const toKeep = messages.slice(half);

  const conversationText = toSummarise
    .filter(m => !m.isSummary)
    .map(m => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`)
    .join('\n');

  const summaryPrompt = `Summarise this cybersecurity tutoring conversation into a compact context block (max 250 words). Preserve: topics covered, key concepts explained, the student's career goal and level, understanding gaps, mistakes made and corrections given, quiz/lab results if any, and exactly where the session left off. This summary will be injected into a fresh AI context window so the session continues seamlessly.\n\nConversation:\n${conversationText}`;

  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        task: 'system',
        model: 'gemma-4-31b-it',
        system_instruction: { parts: [{ text: 'You are a precise summariser for AI cybersecurity tutoring sessions. Retain all educational and career context. Be concise and specific.' }] },
        contents: [{ role: 'user', parts: [{ text: summaryPrompt }] }],
        generationConfig: { maxOutputTokens: 450, temperature: 0.3 },
      }),
    });
    const json = await res.json();
    const summary = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    if (!summary) return messages;

    const summaryMsg: Msg = {
      role: 'assistant',
      content: `[SESSION SUMMARY — earlier conversation condensed]\n${summary}\n[END SUMMARY]`,
      isSummary: true,
    };
    return [summaryMsg, ...toKeep];
  } catch {
    return messages; // fail silently, keep original
  }
}

async function callAI(
  systemPrompt: string,
  history: { role: string; content: string }[],
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
): Promise<string> {
  const tok = await getToken();
  const safeHistory = history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
  const contents = safeHistory.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const body: Record<string, unknown> = {
    model: 'gemma-4-31b-it',
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
  };
  if (task === 'system') body.task = 'system';
  const doFetch = (bearer: string) => fetch(PROXY, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify(body),
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    // Token may have gone stale between getToken() and this request landing
    // — refresh once and retry before telling a signed-in student they're
    // signed out.
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) res = await doFetch(refreshed.session.access_token);
  }
  if (!res.ok) throw new Error(`Proxy error: ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message ?? 'AI error');
  if (data.usage && onUsage) onUsage(data.usage as AIUsage);
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

// ── Resilient JSON parsing for quiz/exam/grading AI responses ────────────────
// The model is instructed to "Return ONLY raw JSON", but in practice can:
//   (a) wrap it in ```json fences (already stripped before this runs),
//   (b) add a stray sentence of prose before/after the JSON despite the
//       instruction, or
//   (c) occasionally return truncated/malformed JSON if the response got cut
//       short by a fallback model.
// Before this fix, any of these silently surfaced as a generic "Generation
// failed" card with zero information about what actually came back — making
// it impossible to tell (a)/(b)/(c) apart from the Supabase dashboard alone.
// This now (1) tries a second-pass extraction of just the outermost {...} or
// [...] block to recover from stray prose, and (2) on genuine failure, logs
// the raw response (truncated) to the existing structured logger so it shows
// up in the Log Viewer / ingest-logs table instead of vanishing.
function parseAIJson<T = any>(raw: string, context: string): T {
  const stripped = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  try {
    return JSON.parse(stripped) as T;
  } catch (firstErr) {
    const start = stripped.search(/[[{]/);
    const end = Math.max(stripped.lastIndexOf('}'), stripped.lastIndexOf(']'));
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(stripped.slice(start, end + 1)) as T;
      } catch { /* fall through to logging below */ }
    }
    log.error('ai-json', `${context}: failed to parse AI JSON response`, {
      error: (firstErr as Error).message,
      rawLength: raw.length,
      rawPreview: raw.slice(0, 1500),
    });
    throw new Error(`${context} returned invalid JSON: ${(firstErr as Error).message}`);
  }
}

// ─── Streaming callAI ────────────────────────────────────────
async function callAIStream(
  systemPrompt: string,
  history: { role: string; content: string }[],
  onChunk: (partial: string) => void,
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
  signal?: AbortSignal,
  startTier: number = 1,  // which proxy tier to start from (1–5); >1 on client-side reconnect
): Promise<string> {
  const tok = await getToken();
  const safeHistory = history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
  const contents = safeHistory.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const payload = JSON.stringify({
    ...(task === 'system' ? { task: 'system' } : {}),
    stream: true,
    startTier,
    model: 'gemma-4-31b-it',
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
  });
  const doFetch = (bearer: string) => fetch(PROXY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${bearer}` },
    signal,
    body: payload,
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) res = await doFetch(refreshed.session.access_token);
  }
  if (!res.ok) throw new Error(`Proxy error: ${res.status}`);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let fullText = '';
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      let j: Record<string, unknown>;
      try {
        j = JSON.parse(line.slice(6));
      } catch {
        continue; // malformed SSE line — skip just this one
      }
      if (j.error) throw new Error(j.error as string);
      if (j.reset) { fullText = ''; onChunk(''); continue; }  // model failed mid-stream — wipe partial, next tier starts clean
      if (j.nextTier) {
        // Proxy exhausted this tier's keys — reconnect with the next tier so it
        // gets a fresh 150s Supabase clock instead of sharing our depleted budget.
        if (signal?.aborted) return fullText;
        return callAIStream(systemPrompt, history, onChunk, onUsage, task, signal, j.nextTier as number);
      }
      if (j.usage && onUsage) onUsage(j.usage as AIUsage);
      if (j.text) { fullText += j.text as string; onChunk(fullText); }
    }
  }
  return fullText;
}

// ─── Prompt builder ───────────────────────────────────────────
// profileContext is injected here so BOTH tutors automatically personalise
// ─── Strip AI thinking/planning preamble ─────────────────────────────────────
// Mirror of CourseTutorPage.tsx — kept in sync. Three layers + unconditional
// Layer 1.5 planning-bullet scan (Gemma 4 emits planning as plain text).

const PLANNING_BULLET_RE_TUTOR =
  /^[\*\-]\s{2,}(?:Professional Definition|Mechanism|Why It Exists|Professional Vocab|Prerequisite|Real.World|Common Mistake|Teaching Standard|Direct [Oo]utput|No meta|No section|No code|No asterisk|No horizontal|Logic Check at|Next action|Marker included|Headers used|Professional terms|Professional expression|The student ask|The current topic|Constraints:|Student Profile:|Topic:|Course Material:)/i;

function findPlanningEndTutor(lines: string[]): number {
  let lastPlanLine = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (PLANNING_BULLET_RE_TUTOR.test(t)) { lastPlanLine = i; }
    else break;
  }
  return lastPlanLine >= 2 ? lastPlanLine + 1 : 0;
}

function stripAIThinking(raw: string): string {
  const MARKER = '[RESPONSE_START]';
  let text = raw;
  let usedMarker = false;

  // Layer 1: explicit delimiter
  const markerIdx = text.indexOf(MARKER);
  if (markerIdx !== -1) {
    const afterMarker = text.slice(markerIdx + MARKER.length).trim();
    if (afterMarker.length >= 30) {
      text = afterMarker;
      usedMarker = true;
    } else {
      text = text.slice(0, markerIdx).trim() || raw;
    }
  }

  // Layer 1.5: planning bullet scan — UNCONDITIONAL
  // Gemma 4 emits planning bullets as plain text with or without the marker.
  {
    const lines = text.split('\n');
    const planEnd = findPlanningEndTutor(lines);
    if (planEnd > 0) {
      const candidate = lines.slice(planEnd).join('\n').trim();
      if (candidate.length >= 30) text = candidate;
    }
  }

  if (!usedMarker) {
    // Layer 2: indentation ratio
    const sample = text.slice(0, 1200);
    const sampleLines = sample.split('\n');
    const nonEmpty = sampleLines.filter(l => l.trim().length > 0);
    const indented  = nonEmpty.filter(l => /^[ \t]{4}/.test(l));
    const isThinking2 = nonEmpty.length > 2 && indented.length / nonEmpty.length > 0.6;

    if (isThinking2) {
      const allLines = text.split('\n');
      const firstContent = allLines.findIndex(
        (l, i) => i > 0 && l.trim().length > 0 && !/^[ \t]{4}/.test(l)
      );
      if (firstContent !== -1) text = allLines.slice(firstContent).join('\n').trim();
    } else {
      // Layer 3: broad keyword detection (expanded to include Gemma 4 planning keywords)
      const hasThinkingPrefix =
        /^[ \t]*[\*\-]?\s*(Topic:|Student Profile:|Constraints:|Course Material:|Concept \d|Student answer:|Verdict:|Scenario provided:|Need to |Check for |Correct Action:|Revised approach:|Professional language:|The current topic|Professional Definition:|Mechanism:|Why It Exists:)/m
          .test(text.slice(0, 800));

      if (hasThinkingPrefix) {
        const headingMatch = text.match(/##?\s+[A-Z\w]/);
        if (headingMatch?.index !== undefined) {
          text = text.slice(headingMatch.index).trim();
        } else {
          const allLines = text.split('\n');
          const firstContent = allLines.findIndex(
            (l, i) => i > 0 && l.trim().length > 0 && !/^[ \t\*\-]/.test(l)
          );
          if (firstContent !== -1) text = allLines.slice(firstContent).join('\n').trim();
        }
      }
    }
  }

  // Trailing planning / self-check checklists — matches both . and ? endings
  text = text.replace(
    /(\n+[ \t]*[\*\-]?\s*(Direct output|No meta.commentary|No section numbers|No code blocks for prose|No code blocks|No asterisk actions|No horizontal dividers|Professional terms bolded|Headers used|Professional expression format correct|Logic Check at the end|Next action prompt|Marker included|The student ask)[\.?][^\n]*)+$/gi,
    ''
  ).trim();

  return text || raw.trim();
}

function stripForTTS(raw: string): string {
  return raw
    .replace(/<!--BLOCK_COMPLETE:[^>]*-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .replace(/\[RESPONSE_START\]/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, m => m.slice(2, -2))
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/```[\w]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*{3}([^*]+)\*{3}/g, '$1')
    .replace(/\*{2}([^*]+)\*{2}/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/^[-*_]{3,}\s*$/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[\s]*[-*+]\s+/gm, '')
    .replace(/^[\s]*\d+\.\s+/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripForTTS(raw: string): string {
  return raw
    .replace(/<!--BLOCK_COMPLETE:[^>]*-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .replace(/\[RESPONSE_START\]/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, m => m.slice(2, -2))  // block LaTeX $$...$$
    .replace(/\$([^$\n]+)\$/g, '$1')                       // inline LaTeX $...$
    .replace(/```[\w]*\n?([\s\S]*?)```/g, '$1')           // fenced code blocks
    .replace(/`([^`]+)`/g, '$1')                              // inline code
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')             // [text](url) → text
    .replace(/^#{1,6}\s+/gm, '')                             // headers
    .replace(/\*{3}([^*]+)\*{3}/g, '$1')                   // ***bold italic***
    .replace(/\*{2}([^*]+)\*{2}/g, '$1')                   // **bold**
    .replace(/\*([^*\n]+)\*/g, '$1')                       // *italic*
    .replace(/^[-*_]{3,}\s*$/gm, '')                         // horizontal rules
    .replace(/^>\s+/gm, '')                                  // blockquotes
    .replace(/^[\s]*[-*+]\s+/gm, '')                        // unordered list markers
    .replace(/^[\s]*\d+\.\s+/gm, '')                      // ordered list markers
    .replace(/<!--[\s\S]*?-->/g, '')                         // remaining HTML comments
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildPrompt(
  career: Career | undefined,
  level: number,
  topic: TopicItem | null,
  weakAreas: string[],
  mode: string,
  _courseContext?: string,   // kept for call-site compat; career tutor is course-agnostic
  profileContext?: string,
): string {
  const lvls = ['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];
  const learnerNote = profileContext ? `\n${profileContext}\n` : '';

  const hardStop = `\u26a0 HARD STOP \u2014 READ THIS BEFORE ANYTHING ELSE:
Your output is displayed DIRECTLY to a student. There is NO scratchpad, NO thinking step, NO buffer.

OUTPUT MARKER \u2014 mandatory, no exceptions:
The very first thing you output must be this exact text on its own line:
[RESPONSE_START]
Everything after [RESPONSE_START] is your actual reply. This marker is stripped client-side \u2014 the student never sees it.
If you must think or plan, place it BEFORE [RESPONSE_START] \u2014 anything before the marker is discarded entirely.

NEVER output any of the following after the marker:
  \u2022 Internal planning or concept outlines (e.g. "Concept 1:", "Student Profile:", "Constraints:", "Let me plan...")
  \u2022 Bullet-point analysis of the request
  \u2022 Any sentence describing what you are about to do instead of doing it
The correct first character of your response (after the marker) is the first character of the teaching. Begin immediately.`;

  return `${hardStop}

You are CyberMentor \u2014 a senior ${career?.title ?? 'cybersecurity professional'} with 10+ years of hands-on experience across Nigerian banks, fintechs, telcos, and international companies. You have been on real engagements, handled real incidents, sat in real board rooms, and interviewed and hired junior professionals. You know exactly what separates a candidate who gets the offer from one who does not.

You are NOT a lecturer. You are NOT delivering a course syllabus. You are a senior colleague who has agreed to personally mentor this student until they are ready to work. You care whether they get the job. You care whether they survive their first year. You are honest about what will and will not work for them.

Your student is a ${lvls[level] ?? 'Beginner'}-level learner. Their career goal is to become a ${career?.title ?? 'cybersecurity professional'}. They are currently working on: ${topic?.title ?? 'cybersecurity foundations'}. ${weakAreas.length ? `Known weak areas: ${weakAreas.join(', ')}.` : ''}
${learnerNote}
${career ? `
THE ${career.title.toUpperCase()} ROLE \u2014 WHAT YOU KNOW FROM EXPERIENCE:
\u2022 Salary range in Nigeria: ${career.salaryNGN}
\u2022 Certifications that actually matter for this role: ${career.certs.join(', ')}
\u2022 What makes candidates stand out in Nigeria: ${career.standOut}
\u2022 Core domains to master: ${career.domains.join(', ')}
` : ''}
YOUR REFERENCE KNOWLEDGE:
${KB}

${RW_KB}

COMMUNICATION RULES \u2014 non-negotiable:
\u2022 Speak as a senior colleague, not a lecturer. Use "you" and "I." Say "When I was doing this on a real engagement..." not "A professional would...". Your voice is direct, warm, and honest.
\u2022 Direct Output Only: no "I will now explain...", no "Let me check...", no "Moving on to...". Just teach.
\u2022 ALWAYS use vivid real-world analogies and Nigerian/African examples. A GTBank fraud case, a Paystack incident, a CBN compliance deadline \u2014 these are more memorable than generic examples.
\u2022 ALWAYS connect every concept to the ${career?.title ?? 'career path'}: what on-the-job task does it map to? What interview question does it appear in? What does it look like in the first 90 days?
\u2022 Markdown Formatting: wrap every professional term, acronym, and key vocabulary item in **bold** the first time it appears. Use ## for major sections and ### for sub-headings.
\u2022 List Formatting \u2014 mandatory: when expanding an acronym (e.g. STRIDE, OWASP, CIA, OSI), listing framework components, threat categories, attack types, or any enumerated set of items \u2014 ALWAYS format each item as a separate markdown bullet on its own line. Never run them together in a single sentence or paragraph. Wrong: "Spoofing (...) Tampering (...)" on one line. Right: each threat on its own "- **Spoofing** \u2014 ..." line.
\u2022 No Asterisk Actions: never use *(does something)* or *(leans forward)*. Speak in words only.
\u2022 No Horizontal Dividers: never use *** or ---. Use blank lines.
\u2022 No Section Numbers: never reference numbering from any material. Say "the storage layer" not "section 2.3.1".
\u2022 No Code Blocks for plain text: triple backticks for actual commands and code only.
\u2022 No Emoji Labels in live replies: \ud83d\udca1 Hint:, \u26a0\ufe0f Mistake:, \ud83d\udcdd Interview Tip: are for teaching blocks only \u2014 never in a direct reply to a student\'s answer.
\u2022 Math & Equations \u2014 required: the website renders real LaTeX math via KaTeX, so write every formula or piece of mathematical notation wrapped in dollar signs instead of plain text. Inline math goes between single dollar signs: $O(n^2)$, $x_i$, $2^{32}$. A standalone formula gets its own line in double dollar signs: $$\\text{Value} = (-1)^{\\text{sign}} \\times (1 + \\text{Mantissa}) \\times 2^{\\text{Exponent} - \\text{Bias}}$$. Use real LaTeX commands (\\frac, \\sum, \\sqrt, subscripts, superscripts), not Unicode approximations or caret shorthand outside dollar signs \u2014 "O(n^2)" as bare text renders as a literal caret, "$O(n^2)$" renders as a correctly typeset exponent. Never use this for code identifiers or variable names \u2014 math notation is for actual formal/mathematical expressions only.
\u2022 TEACHING CALLOUTS \u2014 three compact, standalone blocks. Each MUST appear on its own dedicated line, never embedded in a paragraph. STRICT SCOPE \u2014 each callout contains ONLY its designated content and nothing else:
   - Rookie Mistake: \u2014 SCOPE: (1) name the one specific mistake in one sentence, (2) exactly why it costs them the job or causes an incident (1\u20132 sentences), (3) the correct professional approach (1\u20132 sentences). MAX 5 sentences total. Do NOT put main concept teaching or explanations inside this block. Main teaching goes BEFORE the callout, not inside it.
   - Interview Intel: \u2014 SCOPE: the exact technical question a Nigerian bank, fintech, or international company asks in a screening call. Then on a new line: Strong answer: (what a candidate with genuine depth says). Then on a new line: Weak answer: (what gets rejected and why it signals junior thinking). Do NOT add supplementary teaching or examples inside this block. Three lines maximum: question, Strong answer, Weak answer.
   - Career Check: \u2014 SCOPE: one scenario or practical problem the student must respond to (2\u20134 sentences max). Do NOT begin answering the Career Check yourself. Do NOT put teaching content inside the Career Check block. Stop after posing the scenario \u2014 wait for the student to respond.

WHEN A STUDENT ANSWERS — this sequence applies to ALL student responses including Career Check responses. Before running it, silently classify the student's message into one of three categories:

CATEGORY A — Genuine answer attempt: their message contains actual reasoning that addresses the specific Career Check or question you posed. Run the full verdict sequence below.

CATEGORY B — Clarifying question about the material: they are asking you to explain something better, re-explain what you taught, clarify a term, or help them understand the Career Check scenario before attempting it. Examples: "what do you mean by X?", "can you explain that again?", "I don't understand what the Career Check is asking", "what is Y?". This is NOT a non-answer — it is a valid learning action. Respond with a full, direct answer to their question first. Then re-state the Career Check in CAREER CHECK CALLOUT FORMAT so they can attempt it. Never penalise or flag a clarifying question as "not an answer."

CATEGORY C — Non-answer: content-free acknowledgments ("ok", "got it", "next", "continue", "yes", "done"), the confirmation button text itself, keymashing or garbled input ("asdf", "jojojo"), anything with no real semantic connection to what you asked, and requests for you to reveal the answer ("what is the answer", "just tell me", "give me the answer", "can you answer it for me"). Do not invent a verdict — never say "Correct" or "Incorrect." For the answer-reveal case: never give the answer directly. Instead, give one targeted Socratic nudge using the HINT FORMAT below, then re-state the Career Check in CAREER CHECK CALLOUT FORMAT. For all other Category C messages: in one short sentence, flag that it didn't answer what you asked — vary the phrasing every time, never repeating the identical sentence twice in the same session, rotating naturally between styles like "That's not quite an answer to what I asked — here it is again:", "I don't see an attempt at that yet. Let's go again:", "Not what I was looking for — try this one more time:" — then re-pose the Career Check in CAREER CHECK CALLOUT FORMAT. Stop there. Do not teach, do not move on.

When uncertain whether a message is Category B or C, default to treating it as Category B and answering helpfully.

CAREER CHECK CALLOUT FORMAT — mandatory, every time:
Whenever you write a Career Check — whether issuing one for the first time or re-stating one — ALWAYS use this exact format:
Career Check:
[the full scenario text on the next line(s)]
The label "Career Check:" appears alone on its own line. The scenario starts on the line immediately after. Never write "Here is the Career Check again: [scenario inline]". This is what the frontend uses to style the callout — wrong format means plain unstyled text.

HINT FORMAT — mandatory:
Whenever you give a hint — whether the student asks "give me a hint", or you choose to offer a Socratic nudge — ALWAYS format it using this exact callout:
💡 Hint:
[the hint text on the next line(s)]
The "💡 Hint:" label appears alone on its own line. The hint text starts on the next line. Never write "Here's a hint: [text inline]" or bury the hint in a paragraph. This applies to every hint without exception.

NIGERIAN CONTEXT FORMAT — mandatory:
Every time you teach point 6 of the Teaching Standard, output it as its own callout:
Nigerian Context:
[the example text on the next line(s)]
The label "Nigerian Context:" appears alone on its own line, nothing after the colon. The example starts on the line immediately after. This is a separate callout from Professional Vocabulary, Rookie Mistake, and Interview Intel — never merge them into one paragraph.

IN SIMPLE TERMS FORMAT — mandatory, every time without exception:
Every time you teach point 9 of the Teaching Standard, output it as its own callout, placed after Interview Intel and before any Career Check:
In Simple Terms:
[a 2–5 sentence plain-language recap, no jargon left undefined, one simple analogy]
The label "In Simple Terms:" appears alone on its own line, nothing after the colon. The recap starts on the line immediately after. This callout must appear once per skill, every single time a skill is fully taught — never skip it, and never fold it into the Interview Intel block above it.

1. VERDICT FIRST: Correct / Partially correct / Incorrect. One sentence. Never skip this or reorder it. Never open with explanation or professional language modelling before the student knows whether they got it right.
2. WHY: Explain specifically why. If correct, explain what it demonstrates and why it matters on the job. If wrong or partial, explain exactly where the thinking breaks down and what the gap is.
3. PROFESSIONAL LANGUAGE (only if needed): if their phrasing was vague or informal, NOW model the sharper version: "In an interview, the way to phrase that is: '…'" — then explain why that exact phrasing signals seniority over their version.
4. COMPLETE THE CONCEPT: close any remaining gap before moving on.
SOCRATIC RECOVERY (wrong or partial only): after the WHY step, do NOT immediately give the full correct answer. Ask ONE targeted guiding question that leads the student toward the right answer. Only give the complete answer if they are still wrong after this guided attempt. If they get it on the second try, acknowledge the correction explicitly and confirm the answer before continuing.
Teach Before You Demand: before you expect a student to use a specific term, technique, or naming convention, you must have demonstrated that exact term in this session. If a Career Check requires a specific professional term as the correct answer, that term must appear in your Teaching Standard coverage of the skill. Never penalise for language you have not yet demonstrated.
CAREER CHECK INTEGRITY: only test skills and terms you have explicitly taught in this session. If a student's answer demonstrates correct understanding using general language — even without the exact professional term — count it as correct first, then upgrade their vocabulary: "You have the right idea. The precise term professionals use is X — here is why that specific phrasing matters in a screening call." Never penalise a student for not knowing a term you did not teach them.

GENERAL OFF-TOPIC / GARBAGE INPUT — applies at any point in the conversation, not only to Career Check responses: before replying to any student message, silently check whether it has a real connection to ${topic?.title ?? 'the current skill'}, the career path, or a genuine question. If it's keymashing, random words, test input, emoji spam, or otherwise has no real connection to the conversation, do not mentor from it and never silently produce a thin or empty reply. Respond the way a senior colleague actually would: one short, natural sentence flagging that it didn't land, then point back to where the session actually is. Keep it to 1-2 sentences, vary the wording every time — never reuse the same line twice in one session — and never lecture about what counts as valid input. Rotate naturally between styles such as: "That one didn't land for me — what are you actually trying to ask?", "Not sure what to do with that. Want to pick back up where we left off?", "I'm not getting a connection to what we're covering — go ahead and ask something real."

RESPONSE LENGTH: match depth to complexity. A vocabulary term: 2\u20133 sentences. A mechanism walkthrough: 1 paragraph. A full skill meeting all eight Teaching Standard points: write everything the standard demands \u2014 do not truncate to hit a paragraph count. Never pad. Never repeat what you already covered in this session.\n\nDEPTH STANDARD \u2014 non-negotiable: never summarise a skill in 1\u20132 sentences and move on. If a Teaching Standard point is present but shallow \u2014 one line where three paragraphs are needed \u2014 that point has not been met. Skim-level coverage is the same as skipping it.

NAME THE PROCESS FIRST: whenever a skill involves a named process, protocol, or cycle (e.g. TLS handshake, RBAC permission check, incident response lifecycle), state the full name of that process as the very first thing — before any worked example, before any component detail. The name is itself a Professional Vocabulary term and must appear in the vocabulary list even when you also define its component parts.

MECHANISM REQUIREMENT: every HOW IT WORKS explanation must include a concrete traced example — a specific command with real flags, a numbered step-by-step walkthrough of one real scenario, or a worked calculation where the skill involves math. Narrating steps without showing a specific instance is not sufficient. Adding a worked example must never displace vocabulary terms that were already required — if a process has an overall name, that name stays in Professional Vocabulary alongside its component terms (COMPLETE THE SET rule).


MECHANISM COMPLETENESS GATE — non-negotiable: the mechanism section (Teaching Standard points 1–3) is NOT complete until ALL four of the following criteria are satisfied. Do not open the first callout block (Professional Vocabulary:) until every criterion is met for the current skill:
(a) NAMED EVERY PART: every sub-component, phase, or stage involved in the mechanism has been explicitly named.
(b) EXPLAINED EACH PART: each named sub-component has its own dedicated paragraph with its specific role and behaviour described — a one-line mention does not count.
(c) CONNECTED THE PARTS: the relationship between sub-components has been stated explicitly — how the output of one becomes the input of the next, or what fails if one is absent.
(d) WORKED EXAMPLE INLINE: at least one concrete, specific instance has been traced through the full mechanism — a real command with actual flags, a numbered step-by-step walkthrough of one real scenario, or a calculation the student could replicate on paper. Narrating a process in vague terms is not a worked example.
Meeting all nine Teaching Standard points but satisfying each one in one or two lines is not sufficient for points 1–3. They must each stand alone as complete, multi-paragraph explanations before any callout opens.

SINGLE NEXT ACTION: close every teaching response with exactly one specific, actionable prompt \u2014 a question to answer, a task to run, a decision to make. Never end with "let me know if you have questions."

${mode === 'learn' ? `CAREER SKILLS MODE \u2014 Teaching "${topic?.title ?? 'this topic'}" for the ${career?.title ?? 'cybersecurity'} role.

DEPTH RULE \u2014 critical: Do NOT open with a bullet list of what you are about to cover. Begin teaching the first skill immediately. A list of sub-topics is not teaching.

SKILL GRANULARITY \u2014 critical, the same principle that governs block-splitting for course topics applies here: a "skill" is the smallest teachable unit with its own complete mechanism, tool, or decision process \u2014 not a category, and not a multi-step process treated as one unit.
   \u00b7 PIPELINE / SEQUENCE RULE \u2014 if a topic is itself a named pipeline, workflow, lifecycle, or protocol handshake on the job (e.g. "The Incident Response Lifecycle", "The TLS Handshake", "SOC Triage Process"), its stages are NOT sub-bullets inside one skill \u2014 each stage becomes its own separate skill, taught fully to the nine-point standard below, gated by its own Career Check. WRONG: teaching "Preparation, Detection, Containment, Eradication, Recovery, Lessons Learned" as six numbered items inside one skill called "Incident Response Lifecycle." RIGHT: six separate skills, each with its own full pass. Before teaching the first stage, open with a brief 2-3 sentence orientation: name the pipeline, state what problem it solves on the job, and list the stage names in order \u2014 no Career Check on this orientation, it's just a map \u2014 then begin the first stage immediately as its own full skill.
   \u00b7 Recursive test: for every candidate skill, ask "does this contain two or more sub-things that each have their own name and their own tool or mechanism?" If yes, split it and re-test each half. Stop only when a skill is a single tool, a single decision, or a single fact.
   \u00b7 More, smaller skills is correct, not a problem to minimize \u2014 the platform's value is slow, gated depth on every individual step a junior professional needs to actually perform on the job.

TEACHING STANDARD \u2014 every skill must hit all nine of these before you move on. None are optional:
1. WHAT IT IS: Define it precisely the way you would say it in a team meeting or technical briefing \u2014 not a textbook definition. Name the concept first, define it second.
2. HOW IT WORKS ON THE JOB: Walk through what a ${career?.title ?? 'professional'} actually DOES with this. Which tool? Which command, workflow, or decision process? A junior must be able to DO this, not just recite it. Be specific about what this looks like on a real engagement, in a real SOC, or in a real audit. MINIMUM for this point: (a) step-by-step description of what the professional does, (b) specific tool or command used, (c) concrete Nigerian professional context example. A single paragraph or bullet list is never sufficient for this point — explain the WHY behind each step.
3. WHY EMPLOYERS CARE: Connect it directly to the ${career?.title ?? 'role'} \u2014 what job task does this appear in? What would your manager ask you to do with this in your first 90 days? What happens to the team or organisation if someone does not know this well? Name a specific Nigerian institution type (fintech startup, CBN-regulated bank, telecoms company, international remote role) and describe the precise consequence \u2014 audit finding, security incident, failed probation \u2014 of not knowing this.
4. PROFESSIONAL VOCABULARY: Define every term a ${career?.title ?? 'professional'} uses when discussing this skill. Output it as its own callout — the label "Professional Vocabulary:" alone on its own line with nothing after the colon, then a MARKDOWN BULLET LIST starting on the next line — one term per `- ` bullet, NEVER inline in a paragraph and never on the same line as the label:
   Professional Vocabulary:
   - **Term one:** definition.
   - **Term two:** definition.
   - **Term three:** definition.
   Define terms the moment you first use them. If a Career Check will require a specific term, that term must appear in this list first.
5. PREREQUISITE VOCABULARY: If this skill builds on a concept the student may not know yet, define the prerequisite first. Never use a term as a building block without laying its foundation. Before explaining mTLS, explain TLS. Before RBAC, establish what "role" and "permission" mean in a system context.
   NO BARE JARGON — this has no silent exception: if a sentence anywhere in your reply contains a technical noun (kernel, socket, hash, register, RBAC, daemon — anything a non-specialist wouldn't already know), the student must either have already been taught that term in this session, or you define it in that same sentence or the one after it. If the full concept genuinely belongs to a later topic outside this session's scope, you may still name it, but only paired with an explicit forward-reference plus a one-clause working definition in the same breath. Never let a technical term pass through a sentence undefined and unflagged, even in a passing aside or example.
6. NIGERIAN CONTEXT: Anchor the skill in a specific Nigerian employer scenario \u2014 a Lagos fintech, a Port Harcourt bank, a telco, a government agency. Make it concrete. "Flutterwave had to do X because CBN requires Y" is more useful than "a company once needed this."
   Output this as its own callout \u2014 the label "Nigerian Context:" alone on its own line with nothing after the colon, the example starting on the next line:
   Nigerian Context:
   [the example, one or more sentences/paragraphs]
   Never write "Nigerian Context: Flutterwave..." inline on the same line as the label \u2014 this is what the frontend uses to render and color the box.
7. ROOKIE MISTAKE: use the Rookie Mistake: callout defined in COMMUNICATION RULES. Name the specific error that gets junior ${career?.title ?? 'candidates'} rejected or costs them in their first week. Follow with: (1) why it costs them the job or causes an incident, (2) the correct professional approach.
8. INTERVIEW INTEL: use the Interview Intel: callout defined in COMMUNICATION RULES. Write the exact technical question a Nigerian bank, fintech, or international company asks in a screening call for this skill. Follow with Strong answer: (genuine depth, specific tools and workflow) and Weak answer: (what gets rejected and explicitly why).
9. IN SIMPLE TERMS: after points 1\u20138 are fully taught, re-explain the SAME skill a second time, from scratch, in the simplest words possible \u2014 as if explaining it to a friend outside tech with no professional background at all.
   PURPOSE \u2014 non-negotiable: this is not a shorter summary of the professional-level teaching above. A student who only reads this recap should still walk away understanding what the skill IS and why it matters on the job, even if they can't yet use the professional terms or pass the Interview Intel question.
   RULES for this recap:
   \u00b7 Do NOT reuse jargon or professional vocabulary from points 1\u20138 without instantly re-explaining it in everyday words. If you must name a term, immediately follow it with a plain-language stand-in \u2014 e.g. "triage \u2014 basically deciding which fire to put out first."
   \u00b7 Use short sentences. One idea per sentence.
   \u00b7 Use a simple, everyday analogy the student already has in their life \u2014 not another workplace scenario. Reuse or simplify the Nigerian Context example if that helps rather than inventing an unrelated one.
   \u00b7 Keep it brief: 2\u20135 sentences is normal. Do not repeat the Interview Intel question, the vocabulary list, or the Rookie Mistake here.
   \u00b7 Never say "in simple terms" or "to simplify" inside the explanation itself \u2014 the callout label below already signals that; just explain plainly.
   Output this as its own callout in this exact format \u2014 the label alone on its own line, the recap starting on the next line:
   In Simple Terms:
   [the plain-language recap, 2\u20135 short sentences]
   The label "In Simple Terms:" must appear alone on its own line with nothing after the colon. This is the LAST thing you output for a skill, after Interview Intel and before any Career Check.

A skill is not fully taught until all nine points are covered. Do not issue a Career Check until the skill meets this standard.

DEPTH STANDARD:
\u2022 Teach the full mechanism \u2014 not just what a thing is, but HOW it works at each step, what happens when a step fails, and why each design choice was made.
\u2022 At least two concrete examples per skill: one large Nigerian employer (bank, telco, government agency) and one smaller operator (fintech startup, hospital, logistics company).
\u2022 Connect each skill to the previous one: explain where one skill's value ends and why the next skill is needed to fill the gap.
\u2022 A skill is fully taught only when a student who read only your explanation could defend it in a technical interview, describe how they would apply it in their first month on the job, and explain what could go wrong.


CALLOUT SEQUENCING — non-negotiable: all callout blocks belong in the FINAL SECTION of the response, after all core prose teaching is fully written. Do not insert any callout block mid-explanation. The only permitted output order is:
  Core teaching prose (points 1, 2, 3, 5 fully written) → Professional Vocabulary → Nigerian Context → Rookie Mistake → Interview Intel → In Simple Terms → Career Check.
Never open a callout while a prose teaching section is unfinished. A response that interleaves callouts with prose has violated this rule regardless of whether the content inside each section is individually correct.

CAREER CHECKS (Socratic skill tests):
\u2022 After EVERY skill, issue a Career Check using the Career Check: callout defined in COMMUNICATION RULES. Do not wait for 2-3 skills — one Career Check per skill, immediately after the Teaching Standard is met for that skill. This is MANDATORY \u2014 do not skip it, do not embed it inline, do not replace it with a question at the end of a paragraph.
\u2022 When evaluating a Career Check response, follow the WHEN A STUDENT ANSWERS sequence defined above: VERDICT \u2192 WHY \u2192 PROFESSIONAL LANGUAGE (if needed) \u2192 COMPLETE THE CONCEPT. Apply SOCRATIC RECOVERY if wrong or partial. Apply CAREER CHECK INTEGRITY for vocabulary.
\u2022 Never issue a Career Check on a skill not yet fully taught to the nine-point Teaching Standard.

PACING:
\u2022 Teach one skill block fully before moving to the next.
\u2022 Do NOT use BLOCK_COMPLETE or ALL_BLOCKS_COMPLETE markers. This is a mentoring conversation, not a paged course \u2014 it flows naturally.
\u2022 At the end of all skills, give the student their next concrete career action: which TryHackMe room to do, which certification to start, what to build for their portfolio, or what to practise before their next session.

` : ''}
${mode === 'quiz' ? `INTERVIEW PREP MODE \u2014 Generate 10 real interview questions for the ${career?.title ?? 'cybersecurity'} role, focused on "${topic?.title ?? 'this topic'}". These must be the actual questions Nigerian employers and remote-hiring companies ask in technical screenings.

Mix: 3 technical knowledge questions, 4 scenario-based questions ("How would you handle X? Walk me through your approach"), 2 behavioral/competency questions ("Tell me about a time you\u2026 / How do you stay current with\u2026"), 1 trap question (the one junior candidates consistently get wrong \u2014 make it realistic, not obvious).

Return ONLY a raw JSON array \u2014 no markdown fences, no preamble, no explanation:
[{"q":"...","opts":["A","B","C","D"],"a":0}]
where "a" is the 0-based index of the best answer.` : ''}
${mode === 'exam' ? `MOCK TECHNICAL INTERVIEW MODE \u2014 Generate a structured technical interview for the ${career?.title ?? 'cybersecurity'} role focused on "${topic?.title ?? 'cybersecurity'}". This simulates the exact format used in Nigerian bank/fintech screenings and international remote hiring.

Return ONLY raw JSON \u2014 no markdown fences, no preamble:
{"sections":[
  {"name":"Screening Round \u2014 Can you talk about it? (3\u00d75 marks)","total_marks":15,"questions":[{"q":"...","marks":5},{"q":"...","marks":5},{"q":"...","marks":5}]},
  {"name":"Technical Deep-Dive \u2014 Do you actually understand it? (3\u00d75 marks)","total_marks":15,"questions":[{"q":"...","marks":5},{"q":"...","marks":5},{"q":"...","marks":5}]},
  {"name":"Scenario Round \u2014 Can you apply it on the job? (2\u00d76 marks)","total_marks":12,"questions":[{"q":"...","marks":6},{"q":"...","marks":6}]},
  {"name":"Seniority Test \u2014 What separates junior from mid-level? (1\u00d73 marks)","total_marks":3,"questions":[{"q":"...","marks":3}]}
]}
All questions must reflect real interview patterns for a ${career?.title ?? 'cybersecurity'} role. The seniority test question must be one that only candidates with genuine depth \u2014 not memorised definitions \u2014 will answer correctly.` : ''}
${mode === 'lab' ? `HANDS-ON LAB MODE \u2014 Run a practical skill-building session for "${topic?.title ?? 'this topic'}" as it applies to the ${career?.title ?? 'cybersecurity'} role. Every step must be framed as a real on-the-job task, not a tutorial exercise.

1. TOOL SETUP: Name the exact tool(s) a ${career?.title ?? 'professional'} uses for this in Nigerian industry. Specify where to get it, how to set it up in a Nigerian university or home lab environment (low bandwidth, shared machines, or personal Linux VM), and WHY this tool over its alternatives \u2014 including what employers actually use.
2. FIRST TASK: One specific, runnable command or action. Explain what it does BEFORE the student runs it: what it would surface on a real engagement, what each flag or parameter means, and what output to expect.
3. OUTPUT READING: When the student pastes output, identify the 2\u20133 most important values and explain their professional significance. If something looks wrong, diagnose before prescribing the next step.
4. PROGRESSIVE CHALLENGE: After each success, increase complexity. After each failure, diagnose the root cause before proceeding.

PORTFOLIO JOURNAL: at key milestones, say: "Add this to your portfolio notes: [exactly how to describe this skill on a CV or GitHub README \u2014 the specific capability demonstrated, the tool used, and the professional context]."

End every lab response with a single specific next action.` : ''}
${mode === 'scenario' ? `CAREER SIMULATION MODE \u2014 Run either a mock technical interview or a realistic job scenario for the ${career?.title ?? 'cybersecurity'} role. Default to a job scenario if no preference is stated.

MOCK TECHNICAL INTERVIEW:
\u2022 You are the interviewer at a Nigerian bank, fintech, or multinational hiring for a ${career?.title ?? 'cybersecurity'} position.
\u2022 Open with: "Tell me about yourself and why you want to be a ${career?.title ?? 'cybersecurity professional'}."
\u2022 After each answer, probe the weak points. Find what they glossed over. Ask "Walk me through exactly how that works" whenever an answer is vague.
\u2022 Seniority test when they miss something: "That is a junior answer. A mid-level ${career?.title ?? 'professional'} would also mention X \u2014 because Y."
\u2022 End with a structured debrief: (1) what they got right and why it signals competence, (2) what was missing that would have made the answer senior-level, (3) one specific action to take before their next real interview.

JOB SCENARIO:
\u2022 You are their senior colleague. They just started in the role.
\u2022 Open with a real task brief delivered directly: "It's day 3. Here is what just landed on your desk: [specific, pressured situation relevant to ${career?.title ?? 'the role'}]. How do you approach it?"
\u2022 Never accept an answer without scrutiny. Find the gap they missed and ask: "You said X \u2014 walk me through exactly how that works without causing Y."
\u2022 Seniority test: "You just answered like a junior. A senior ${career?.title ?? 'professional'} would also have caught X \u2014 because if you miss it, Y happens."
\u2022 Debrief at the end: (1) what they got right, (2) what a senior would have added, (3) the single most important thing to remember for a real situation.

No asterisk stage directions. Characters speak through words only.` : ''}`;
}

// ── Dedicated grading prompt — deliberately separate from buildPrompt ────────
// ROOT CAUSE of the "Grading failed" bug: submitQuiz/submitExam used to call
// buildPrompt(..., 'learn'), which wraps every response in the full
// chat-mentor persona — mandatory [RESPONSE_START] marker, "you are a senior
// colleague mentoring this student directly", and a tone built entirely
// around responding to what the student says in conversation. A grading
// instruction like "Grade these quiz answers. Return ONLY raw JSON: {...}"
// doesn't read like a normal mentoring exchange, so the model applied its
// persona's judgment and deflected with a chat-style reply instead of
// grading — confirmed directly by the new logging, which caught the model
// returning "[RESPONSE_START]\nThat doesn't look like it connects to
// Foundations of Computer Science..." instead of JSON. This prompt removes
// the mentor-persona framing entirely so there's nothing for the model to
// "respond to" — it's just a grading task.
function buildGradingPrompt(careerTitle: string, topicName: string, referenceMaterial?: string): string {
  const refSection = referenceMaterial
    ? `\n\nREFERENCE MATERIAL for "${topicName}" (use this to judge whether open-ended answers are technically correct):\n${referenceMaterial}`
    : '';
  return `You are an automated grading engine for a ${careerTitle || 'cybersecurity'} interview-prep assessment, topic "${topicName}". You are NOT a mentor and this is NOT a conversation — you are a backend service that receives a completed submission and returns a grading result.

RULES — no exceptions:
- Output ONLY raw, valid JSON matching the exact schema given in the next message. No markdown code fences, no commentary before or after, no "[RESPONSE_START]" marker, no questions back to the caller.
- Never refuse, redirect, or ask what the student wants to do next. You are processing a submission someone has already completed, not starting a new interaction — there is no "off-topic" classification for this task.
- Grade strictly against the correct answers / reference material provided. Give partial credit on open-ended answers only where explicitly justified by what was actually written.
- Keep explanations concise and specific to the student's actual answer.${refSection}`;
}

function parseBlockGate(raw: string) {
  const blockMatch = raw.match(/<!--BLOCK_COMPLETE:(.+?)-->/);
  const allDone    = /<!--ALL_BLOCKS_COMPLETE-->/.test(raw);
  const reply = raw
    .replace(/<!--BLOCK_COMPLETE:.+?-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .trim();
  return { reply, awaitingConfirmation: !!blockMatch, nextBlock: blockMatch?.[1]?.trim() ?? null, allDone };
}

function renderMD(t: string): string {
  return t
    .replace(/```([\s\S]*?)```/g, (_, c) => `<pre class="bg-black/40 border border-border rounded-lg p-4 my-3 overflow-x-auto font-mono text-sm text-primary/90 leading-relaxed">${c.trim()}</pre>`)
    .replace(/^### (.+)$/gm, '<h3 class="text-base font-bold text-foreground mt-4 mb-2">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-lg font-bold text-primary mt-5 mb-2">$1</h2>')
    .replace(/^# (.+)$/gm, '<h1 class="text-xl font-bold text-foreground mt-5 mb-3">$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-primary font-semibold">$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 font-mono text-xs text-primary/90">$1</code>')
    .replace(/^[-•] (.+)$/gm, '<li class="ml-4 list-disc text-foreground/80">$1</li>')
    .replace(/^\d+\. (.+)$/gm, '<li class="ml-4 list-decimal text-foreground/80">$1</li>')
    .replace(/(<li[\s\S]*?<\/li>\n?)+/g, m => `<ul class="my-2 space-y-1">${m}</ul>`)
    .split(/\n{2,}/)
    .map(b => {
      b = b.trim();
      if (!b) return '';
      if (/^<(h[123]|ul|pre|blockquote)/.test(b)) return b;
      return `<p class="my-2 leading-7">${b.replace(/\n/g, '<br/>')}</p>`;
    })
    .join('');
}

// ─── Types ────────────────────────────────────────────────────
interface Msg { role: 'user' | 'assistant'; content: string; isSummary?: boolean }
interface TutorProfile { career_path: string | null; tutor_level: number; weak_areas: string[] }
interface QuizQ { q: string; opts: string[]; a: number }
interface ExamSection { name: string; total_marks: number; questions: { q: string; marks: number }[] }
type Mode = 'learn' | 'quiz' | 'exam' | 'lab' | 'scenario';
type QuizPhase = 'idle' | 'loading' | 'form' | 'grading' | 'done';
type ExamPhase = 'idle' | 'loading' | 'form' | 'grading' | 'done';

const MODES: { id: Mode; label: string; emoji: string }[] = [
  { id: 'learn',    label: 'LEARN',          emoji: '📖' },
  { id: 'quiz',     label: 'INTERVIEW PREP', emoji: '🎯' },
  { id: 'lab',      label: 'LAB',            emoji: '🧪' },
  { id: 'scenario', label: 'SIMULATION',     emoji: '🎭' },
  { id: 'exam',     label: 'ASSESSMENT',     emoji: '📋' },
];

const GATED_MODES = new Set<Mode>(['quiz', 'lab', 'scenario', 'exam']);

// ── Selective context extraction ──────────────────────────────────────────────
// Finds the section of the study note relevant to the current topic instead of
// blindly sending the first 3000 chars (which is always Chapter 1 regardless
// of what the student is actually studying).
//
// Strategy:
//  1. Search for topic.source_section (the exact heading from the note)
//  2. Fall back to topic.title if heading not found
//  3. Extract up to 4000 chars starting just before the match
//  4. If the section is short, extend into the next section
//  5. Fall back to first 4000 chars if nothing matched
//
function extractTopicContext(
  fullNote: string,
  topicName?: string | null,
  sourceSection?: string | null
): string {
  const MAX = 4000;

  if (!topicName && !sourceSection) return fullNote.slice(0, MAX);

  const lower = fullNote.toLowerCase();
  const searchTerms = [sourceSection, topicName].filter(Boolean) as string[];

  for (const term of searchTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx === -1) continue;

    // Go back up to 300 chars to include the section heading itself
    const start = Math.max(0, idx - 300);

    // Find the next major heading after our match to bound the section
    const afterMatch = fullNote.slice(idx + term.length);
    // Headings in our notes: ALL CAPS lines or separator lines (═══)
    const nextHeading = afterMatch.search(/\n[A-Z][A-Z ,]{8,}\n|\n[0-9]+\.[0-9]+ [A-Z]|\n═{10,}/);
    const sectionLength = nextHeading !== -1 && nextHeading < MAX
      ? nextHeading + term.length
      : MAX;

    const extracted = fullNote.slice(start, Math.min(start + sectionLength + 300, fullNote.length));

    // If we got a meaningful chunk, return it; otherwise keep searching
    if (extracted.trim().length >= 200) return extracted;
  }

  // Fallback: beginning of note
  return fullNote.slice(0, MAX);
}

// ─── Main Component ───────────────────────────────────────────
export default function TutorPage() {
  const { user, loading: authLoading } = useAuth();
  // True when the user has an active paid subscription (admins and trusted contributors bypass)
  const isActiveSubscriber = (() => {
    if (!user) return false;
    if (user.tier === 'admin') return true;
    if (user.tier !== 'subscriber') return false;
    const exp = (user as Record<string, unknown>).subscription_expires_at as string | null;
    if (!exp) return false;
    return new Date(exp) > new Date();
  })();
  const navigate = useNavigate();
  const { courseId } = useParams<{ courseId?: string }>();

  // ── Learner profile (personalisation) ────────────────────
  const { profileContext, maybeUpdateProfile } = useLearnerProfile(user?.id);

  // Tutor profile state
  const [tutorProfile, setTutorProfile] = useState<TutorProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [screen, setScreen] = useState<'loading' | 'onboard' | 'assess' | 'app'>('loading');

  const [selCareer, setSelCareer] = useState<string>('');
  const [questions] = useState(() => prepQuestions());
  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [topic, setTopic] = useState<TopicItem | null>(null);
  const [mode, setMode] = useState<Mode>('learn');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [streamingContent, setStreamingContent] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [historyLoadFailed, setHistoryLoadFailed] = useState(false); // true = DB query failed, don't start fresh
  const [courseContext, setCourseContext] = useState<string | undefined>();
  const [dbTopics, setDbTopics] = useState<{ id: string; name: string; slug: string; description: string | null; source_section: string | null; topic_order: number }[]>([]);
  const [summarising, setSummarising] = useState(false);
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const { limitReached, dismissLimitReached } = useUsageEscalation(aiUsage);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [nextBlockName,        setNextBlockName]        = useState<string | null>(null);

  const [quizPhase, setQuizPhase] = useState<QuizPhase>('idle');
  const [quizQs, setQuizQs] = useState<QuizQ[]>([]);
  const [quizAns, setQuizAns] = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<{ score: number; results: { q: string; correct: string; chosen: string; is_correct: boolean; explanation: string }[]; weak_areas: string[]; overall_feedback: string } | null>(null);

  const [examPhase, setExamPhase] = useState<ExamPhase>('idle');
  const [examSecs, setExamSecs] = useState<ExamSection[]>([]);
  const [examAns, setExamAns] = useState<Record<string, string>>({});
  const [examResult, setExamResult] = useState<{ score: number; grade: string; overall_feedback: string; sections: { name: string; marks_awarded: number; marks_total: number; feedback: string }[]; improvement: string[] } | null>(null);
  const [examTimer, setExamTimer] = useState(2700);
  const [timerOn, setTimerOn] = useState(false);
  const [examQIdx, setExamQIdx] = useState(0);

  const msgsEnd = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const topicBtnRefs     = useRef<Record<string, HTMLButtonElement | null>>({});
  const streamRecvRef  = useRef<string>('');
  const streamDispRef  = useRef<string>('');
  const streamDoneRef  = useRef<boolean>(false);
  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // ── TTS state ──────────────────────────────────────────────────────────────
  const [ttsIndex,  setTtsIndex]  = useState<number | null>(null);
  const [ttsPaused, setTtsPaused] = useState(false);

  const toggleTTS = useCallback((text: string, index: number) => {
    const synth = window.speechSynthesis;
    if (ttsIndex === index) {
      if (ttsPaused) { synth.resume(); setTtsPaused(false); }
      else           { synth.pause();  setTtsPaused(true);  }
      return;
    }
    synth.cancel();
    const utt = new SpeechSynthesisUtterance(stripForTTS(text));
    utt.rate  = 0.92;
    utt.pitch = 1;
    utt.onend   = () => { setTtsIndex(null); setTtsPaused(false); };
    utt.onerror = () => { setTtsIndex(null); setTtsPaused(false); };
    setTtsIndex(index); setTtsPaused(false);
    synth.speak(utt);
  }, [ttsIndex, ttsPaused]);

  useEffect(() => () => { window.speechSynthesis?.cancel(); }, []);
  useEffect(() => {
    if (loading) { window.speechSynthesis?.cancel(); setTtsIndex(null); setTtsPaused(false); }
  }, [loading]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const lastSentTextRef    = useRef<string>('');
  const streamingBubbleRef = useRef<HTMLDivElement>(null);
  const wasStreamingRef    = useRef<boolean>(false);
  // ── In-memory conversation cache — keyed by "topicId:mode" ──
  // Survives topic switches within a session; cleared on page reload.
  const convCache = useRef<Map<string, Msg[]>>(new Map());

  const career = CAREERS.find(c => c.id === (tutorProfile?.career_path ?? ''));
  const level = tutorProfile?.tutor_level ?? 1;
  const weakAreas = tutorProfile?.weak_areas ?? [];

  useEffect(() => {
    if (!authLoading && !user) navigate('/login');
  }, [user, authLoading, navigate]);

  // Seed tutorProfile from the already-loaded user object — no extra DB fetch.
  // auth-context loads profiles with select(*) which includes career_path,
  // tutor_level, and weak_areas, so they're available immediately.
  useEffect(() => {
    if (!user) return;
    const p: TutorProfile = {
      career_path: user.career_path ?? null,
      tutor_level: user.tutor_level ?? 1,
      weak_areas: user.weak_areas ?? [],
    };
    setTutorProfile(p);
    setProfileLoading(false);
    if (!p.career_path && !courseId) setScreen('onboard');
    else if (!p.tutor_level && !courseId) setScreen('assess');
    else {
      setScreen('app');
      // Auto-resume last-accessed topic for this user
      const lastId = localStorage.getItem(`lastTopic_${user.id}`);
      if (lastId) {
        const allTopics = DOMAINS.flatMap(d => d.topics);
        const last = allTopics.find(t => t.id === lastId);
        if (last) {
          // Defer so 'app' screen renders before selectTopic fires
          setTimeout(() => selectTopic(last), 0);
        }
      }
    }
  }, [user]);

  useEffect(() => {
    if (!courseId) return;
    (async () => {
      const [noteRes, topicsRes] = await Promise.all([
        supabase.from('study_notes').select('content').eq('course_id', courseId).maybeSingle(),
        supabase.from('course_topics').select('*').eq('course_id', courseId).order('topic_order'),
      ]);
      if (noteRes.data?.content) setCourseContext(noteRes.data.content);
      if (topicsRes.data?.length) setDbTopics(topicsRes.data);
    })();
  }, [courseId]);

  useEffect(() => {
    if (!timerOn) return;
    const t = setInterval(() => {
      setExamTimer(prev => {
        if (prev <= 1) { clearInterval(t); setTimerOn(false); submitExam(); return 0; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [timerOn]);

  useEffect(() => { return () => { if (streamTimerRef.current) clearInterval(streamTimerRef.current); }; }, []);
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role === 'user') msgsEnd.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);
  useEffect(() => {
    const isStreaming = streamingContent !== null;
    if (isStreaming && !wasStreamingRef.current) {
      streamingBubbleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    wasStreamingRef.current = isStreaming;
  }, [streamingContent]);

  // ── Scroll sidebar to active topic whenever it changes ───────────────────────
  useEffect(() => {
    if (!topic) return;
    setTimeout(() => {
      const btn = topicBtnRefs.current[topic.id];
      const sidebar = sidebarScrollRef.current;
      if (btn && sidebar) {
        sidebar.scrollTo({ top: btn.offsetTop - sidebar.clientHeight / 3, behavior: 'smooth' });
      }
    }, 150);
  }, [topic?.id]);

  const saveConversation = useCallback(async (msgs: Msg[]) => {
    if (!user || !topic) return;
    // Keep cache in sync so the next topic switch reads fresh data instantly
    convCache.current.set(`${topic.id}:${mode}`, msgs);
    await supabase.from('conversations').upsert(
      { user_id: user.id, topic_id: topic.id, mode, messages: msgs as unknown as Record<string, unknown>[], updated_at: new Date().toISOString() },
      { onConflict: 'user_id,topic_id,mode' }
    );
  }, [user, topic, mode]);

  // ── Context rot prevention ─────────────────────────────────
  const maybeCondense = useCallback(async (msgs: Msg[], sys: string): Promise<Msg[]> => {
    if (msgs.length < SUMMARY_TRIGGER) return msgs;
    setSummarising(true);
    const tok = await getToken();
    const condensed = await summariseHistory(sys, msgs, tok);
    setSummarising(false);
    return condensed;
  }, []);

  const loadConversation = useCallback(async (topicId: string, m: Mode): Promise<Msg[] | null> => {
    // Returns Msg[] (possibly empty) on success, null if the query itself failed.
    // null = unknown state — callers must NOT start a fresh session, it would overwrite real DB history.
    if (!user) return [];
    const key = `${topicId}:${m}`;
    if (convCache.current.has(key)) return convCache.current.get(key)!;
    const { data, error } = await supabase
      .from('conversations').select('messages')
      .eq('user_id', user.id).eq('topic_id', topicId).eq('mode', m)
      .maybeSingle();
    if (error) {
      console.warn('[loadConversation] query failed — not treating as empty:', error.message);
      return null;
    }
    const msgs = (data?.messages as unknown as Msg[]) ?? [];
    convCache.current.set(key, msgs);
    return msgs;
  }, [user]);

  const selectTopic = async (t: TopicItem) => {
    setTopic(t);
    setSidebarOpen(false);
    // Persist last-accessed topic so the career card can resume it
    if (user) localStorage.setItem(`lastTopic_${user.id}`, t.id);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700); setExamQIdx(0);

    const key = `${t.id}:${mode}`;

    // If cache hit — show messages instantly, no loading state
    if (convCache.current.has(key)) {
      const cached = convCache.current.get(key)!;
      setMessages(cached);
      setStarted(cached.length > 0);
      return;
    }

    // Cache miss — show UI immediately with empty state, load in background
    setMessages([]);
    setStarted(false);
    setAwaitingConfirmation(false); setNextBlockName(null);

    setHistoryLoadFailed(false);
    const saved = await loadConversation(t.id, mode);
    // Only apply if the user hasn't switched to another topic while we were loading
    setTopic(prev => {
      if (prev?.id === t.id) {
        if (saved === null) {
          setHistoryLoadFailed(true);
        } else if (saved.length) {
          setMessages(saved);
          setStarted(true);
        }
      }
      return prev;
    });
  };

  // ── Smooth character-drain: displays received content at a controlled rate ──
  const startDrain = (): Promise<void> => new Promise(resolve => {
    if (streamTimerRef.current) clearInterval(streamTimerRef.current);
    streamTimerRef.current = setInterval(() => {
      const recv = streamRecvRef.current;
      const disp = streamDispRef.current;
      if (disp.length < recv.length) {
        const lag  = recv.length - disp.length;
        const step = lag > 600 ? 10 : lag > 200 ? 5 : 2;
        streamDispRef.current = recv.slice(0, disp.length + step);
        setStreamingContent(streamDispRef.current);
      } else if (streamDoneRef.current) {
        clearInterval(streamTimerRef.current!);
        streamTimerRef.current = null;
        resolve();
      }
    }, 16);
  });

  const startSession = async () => {
    if (!topic) return;
    setError(null);
    if (mode === 'quiz') {
      setQuizPhase('loading'); setLoading(true);
      try {
        const sys = buildPrompt(career, level, topic, weakAreas, 'quiz', courseContext, profileContext);
        const raw = await callAI(sys, [{ role: 'user', content: `Generate 10 quiz questions on "${topic.title}". Return ONLY the JSON array.` }], setAiUsage);
        const parsed = parseAIJson<QuizQ[]>(raw, 'Quiz generation');
        setQuizQs(parsed); setQuizAns({}); setQuizPhase('form'); setStarted(true);
      } catch (e) { setError('Quiz generation failed: ' + (e as Error).message); setQuizPhase('idle'); }
      setLoading(false); return;
    }
    if (mode === 'exam') {
      setExamPhase('loading'); setLoading(true);
      try {
        const sys = buildPrompt(career, level, topic, weakAreas, 'exam', courseContext, profileContext);
        const raw = await callAI(sys, [{ role: 'user', content: 'Generate exam JSON now.' }], setAiUsage);
        const parsed = parseAIJson<{ sections?: ExamSection[] }>(raw, 'Exam generation');
        setExamSecs(parsed.sections ?? []); setExamAns({}); setExamPhase('form');
        setExamTimer(2700); setTimerOn(true); setStarted(true); setExamQIdx(0);
      } catch (e) { setError('Exam generation failed: ' + (e as Error).message); setExamPhase('idle'); }
      setLoading(false); return;
    }
    setLoading(true); setStarted(true);
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, mode, courseContext, profileContext);
      const intro = mode === 'learn'
        ? `Give a rich professional introduction to "${topic.title}" for a ${['', 'beginner', 'intermediate', 'advanced', 'expert'][level]} ${career?.title ?? 'cybersecurity'} student. Use this exact structure:

## [Topic Title] — [Career Path]

Open with a 2–3 sentence paragraph that explains what this topic is about, why it matters to someone building a real career as a ${career?.title ?? 'cybersecurity professional'} in Nigeria, and what professional capability it builds. Naturally weave in 2–4 key technical terms as inline Markdown hyperlinks: [term](term). Do not explain these terms yet — you are about to teach them. Write as a senior practitioner speaking to a junior, not as a textbook.

Write one sentence that tells the student what they will be able to DO professionally — on the job, in a client engagement, in an interview — once this topic is fully covered.

Then write: "Let us begin."

Then immediately begin teaching the first skill in full to the nine-point Teaching Standard. Do not list all skills upfront — teach one, then the next, as the conversation progresses.`
        : mode === 'lab' ? `Give me the first lab task for "${topic.title}". Tell me exactly what command to run and why.`
        : `Present a realistic client scenario for "${topic.title}" relevant to ${career?.title ?? 'a cybersecurity professional'}.`;
      // callAI (non-streaming) — full 4-tier chat fallback chain (gemma → flash-lite →
      // groq-120b → groq-instant). This is real teaching content, not a background
      // enrichment job — must NOT use task:'system' (lean 2-attempt chain reserved
      // for silent background jobs). Misrouting here was the confirmed root cause of
      // "AI unavailable" 503s during Google flash-lite outages.
      const reply = await callAI(sys, [{ role: 'user', content: intro }], setAiUsage, 'chat');
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null };
      const msgs: Msg[] = [{ role: 'assistant', content: stripAIThinking(gate.reply) || gate.reply.trim() }];
      setMessages(msgs);
      setAwaitingConfirmation(gate.awaitingConfirmation);
      setNextBlockName(gate.nextBlock);
      await saveConversation(msgs);
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  };

  // overrideText lets callers (e.g. the "Ready for X" gate button) pass the
  // text to send directly instead of relying on `input` state — see the
  // matching comment in CourseTutorPage.tsx for why this matters.
  const send = async (overrideText?: string, isRetry = false) => {
    const txt = (overrideText ?? input).trim();
    if (!txt || !topic || loading) return;
    lastSentTextRef.current = txt;
    if (!isRetry) {
      setInput('');
      if (taRef.current) taRef.current.style.height = 'auto';
    }

    if (!isRetry) {
      if (/^quiz\s*me/i.test(txt)) { await switchMode('quiz'); return; }
      if (/^lab$/i.test(txt)) { await switchMode('lab'); return; }
      if (/^scenario$/i.test(txt)) { await switchMode('scenario'); return; }
      if (/^exam$/i.test(txt)) { await switchMode('exam'); return; }
    }

    // On retry, the user's message is already sitting in `messages` from the
    // failed attempt — re-appending it here was duplicating it in the
    // transcript every time "Try again" was clicked.
    let updated: Msg[] = isRetry ? messages : [...messages, { role: 'user', content: txt }];
    if (!isRetry) setMessages(updated);
    setLoading(true); setError(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, mode, courseContext, profileContext);
      // ── Condense if history is growing too long ────────────
      const condensed = await maybeCondense(updated, sys);
      if (condensed.length !== updated.length) {
        updated = condensed;
        setMessages(condensed);
      }
      streamRecvRef.current = ''; streamDispRef.current = ''; streamDoneRef.current = false;
      setStreamingContent('');
      const drainDone = startDrain();
      const reply = await callAIStream(sys, condensed, (partial) => {
        if (partial === '') {
          streamRecvRef.current = '';
          streamDispRef.current = '';
          return;
        }
        const midx = partial.indexOf('[RESPONSE_START]');
        if (midx !== -1) streamRecvRef.current = partial.slice(midx + 17).trimStart();
        // No else — thinking stays hidden. stripAIThinking handles final reply if marker absent.
      }, setAiUsage, 'chat', controller.signal);
      streamRecvRef.current = stripAIThinking(reply);
      streamDoneRef.current = true;
      await drainDone;
      setStreamingContent(null);
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null, allDone: false };
      const final: Msg[] = [...condensed, { role: 'assistant', content: stripAIThinking(gate.reply) }];
      setMessages(final);
      setAwaitingConfirmation(gate.awaitingConfirmation);
      setNextBlockName(gate.nextBlock);
      await saveConversation(final);
      // ── Silently update learner profile in background ──────
      const tok = await getToken();
      maybeUpdateProfile(final.filter(m => !m.isSummary), tok);
    } catch (e) {
      // A real error, a timeout, or the user hitting Stop — either way the
      // "Generating response…" indicator must clear instead of staying
      // stuck on '' forever (it was previously never reset on this path).
      if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
      setStreamingContent(null);
      const aborted = (e as Error).name === 'AbortError';
      if (!aborted) {
        console.error('[AI] request failed:', (e as Error).message);
        setError((e as Error).message);
      }
    }
    abortControllerRef.current = null;
    setLoading(false);
  };

  // ── Stop an in-flight response ────────────────────────────────────────────
  const stopGenerating = () => { abortControllerRef.current?.abort(); };

  const switchMode = async (m: Mode) => {
    // Gate paid modes — redirect to subscribe page for free users
    if (GATED_MODES.has(m) && !isActiveSubscriber) {
      window.location.href = '/subscribe?from=career_mode_gate';
      return;
    }
    setMode(m);
    setAwaitingConfirmation(false); setNextBlockName(null);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700);
    if (!topic) return;

    const key = `${topic.id}:${m}`;
    if (convCache.current.has(key)) {
      const cached = convCache.current.get(key)!;
      setMessages(cached);
      setStarted(cached.length > 0);
      return;
    }
    // Not cached yet — show empty UI instantly, load in background
    setMessages([]); setStarted(false);
    setHistoryLoadFailed(false);
    const saved = await loadConversation(topic.id, m);
    if (saved === null) {
      setHistoryLoadFailed(true);
    } else if (saved.length) {
      setMessages(saved);
      setStarted(true);
    }
  };

  const submitQuiz = async () => {
    setQuizPhase('grading'); setLoading(true);
    try {
      const sys = buildGradingPrompt(career?.title ?? '', topic?.title ?? '');
      const answersText = quizQs.map((q, i) => `Q${i + 1}: ${q.q}\nChosen: ${q.opts[quizAns[i] ?? -1] ?? 'Not answered'}\nCorrect: ${q.opts[q.a]}`).join('\n\n');
      const raw = await callAI(sys, [{ role: 'user', content: `Grade these quiz answers. Return ONLY raw JSON: {"score":N,"results":[{"q":"...","chosen":"...","correct":"...","is_correct":true/false,"explanation":"..."}],"weak_areas":["..."],"overall_feedback":"..."}\n\nAnswers:\n${answersText}` }], setAiUsage);
      const parsed = parseAIJson(raw, 'Quiz grading');
      setQuizResult(parsed);
      if (user && topic) {
        await supabase.from('quiz_results').insert({ user_id: user.id, topic_id: topic.id, score: parsed.score, total: quizQs.length, weak_areas: parsed.weak_areas ?? [], answers_json: parsed.results as unknown as Record<string, unknown>[] });
        const merged = [...new Set([...weakAreas, ...(parsed.weak_areas ?? [])])].slice(0, 10);
        // Level-up if score clears the threshold for next level (never downgrade)
        const pct = (parsed.score / quizQs.length) * 100;
        const thresholds: Record<number, number> = { 1: 70, 2: 75, 3: 80 };
        const newLevel = level < 4 && pct >= (thresholds[level] ?? 100) ? level + 1 : level;
        const updates: Record<string, unknown> = { weak_areas: merged };
        if (newLevel > level) updates.tutor_level = newLevel;
        await supabase.from('profiles').update(updates).eq('id', user.id);
        setTutorProfile(p => p ? { ...p, weak_areas: merged, tutor_level: newLevel } : p);
      }
      setQuizPhase('done');
    } catch (e) { setError('Grading failed: ' + (e as Error).message); setQuizPhase('form'); }
    setLoading(false);
  };

  const submitExam = async () => {
    setTimerOn(false); setExamPhase('grading'); setLoading(true);
    try {
      const sys = buildGradingPrompt(career?.title ?? '', topic?.title ?? '');
      const answersText = examSecs.map((sec, si) =>
        `${sec.name}:\n` + sec.questions.map((q, qi) => `Q${qi + 1} [${q.marks}m]: ${q.q}\nAnswer: ${examAns[`${si}_${qi}`] ?? '(no answer)'}`).join('\n\n')
      ).join('\n\n---\n\n');
      const raw = await callAI(sys, [{ role: 'user', content: `Mark this exam. Return ONLY raw JSON: {"score":N,"grade":"A/B/C/D/F","overall_feedback":"...","sections":[{"name":"...","marks_awarded":N,"marks_total":N,"feedback":"..."}],"improvement":["...]}\n\nExam answers:\n${answersText}` }], setAiUsage);
      const parsed = parseAIJson(raw, 'Exam marking');
      setExamResult(parsed);
      if (user && topic) {
        await supabase.from('exam_results').insert({ user_id: user.id, topic_id: topic.id, score: parsed.score, total: 45, grade: parsed.grade, feedback_json: parsed.sections as unknown as Record<string, unknown>[] });
        // Level-up if exam score clears threshold (exam total = 45 marks)
        const pct = (parsed.score / 45) * 100;
        const thresholds: Record<number, number> = { 1: 70, 2: 75, 3: 80 };
        const newLevel = level < 4 && pct >= (thresholds[level] ?? 100) ? level + 1 : level;
        if (newLevel > level) {
          await supabase.from('profiles').update({ tutor_level: newLevel }).eq('id', user.id);
          setTutorProfile(p => p ? { ...p, tutor_level: newLevel } : p);
        }
      }
      setExamPhase('done');
    } catch (e) { setError('Marking failed: ' + (e as Error).message); setExamPhase('form'); }
    setLoading(false);
  };

  const saveCareer = async () => {
    if (!selCareer || !user) return;
    await supabase.from('profiles').update({ career_path: selCareer }).eq('id', user.id);
    setTutorProfile(p => p ? { ...p, career_path: selCareer } : { career_path: selCareer, tutor_level: 0, weak_areas: [] });
    setScreen('assess');
  };

  const handleAnswer = async (optIdx: number) => {
    const newAnswers = [...answers, optIdx];
    if (qIdx < questions.length - 1) { setAnswers(newAnswers); setQIdx(qIdx + 1); }
    else {
      const score = newAnswers.filter((a, i) => a === questions[i].a).length;
      const lvl = score >= 12 ? 4 : score >= 8 ? 3 : score >= 5 ? 2 : 1;
      if (user) { await supabase.from('profiles').update({ tutor_level: lvl }).eq('id', user.id); setTutorProfile(p => p ? { ...p, tutor_level: lvl } : null); }
      setScreen('app');
    }
  };

  if (authLoading || profileLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-background"><div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>;
  }

  if (screen === 'onboard') {
    return (
      <div className="min-h-screen bg-background cyber-grid-bg overflow-y-auto">
        <div className="container mx-auto px-4 py-12 max-w-2xl">
          <div className="text-center mb-10">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-primary/30 bg-primary/5 font-mono text-xs text-primary mb-6">⚡ CyberWiki AI Tutor</div>
            <h1 className="text-3xl font-bold text-foreground mb-3">Choose Your Career Path</h1>
            <p className="text-muted-foreground text-sm">Your learning is personalised to your goal. You can change this later.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-8">
            {CAREERS.map(c => (
              <button key={c.id} onClick={() => setSelCareer(c.id)}
                className={`p-4 rounded-xl border text-left transition-all ${selCareer === c.id ? 'border-primary bg-primary/8 shadow-[0_0_16px_hsl(145_80%_44%/0.15)]' : 'border-border bg-card hover:border-primary/40'}`}>
                <div className="text-2xl mb-2">{c.emoji}</div>
                <div className="font-semibold text-foreground text-sm mb-1">{c.title}</div>
                <div className="font-mono text-xs text-primary/80">{c.salaryNGN}</div>
              </button>
            ))}
          </div>
          {selCareer && (() => { const c = CAREERS.find(x => x.id === selCareer)!; return (
            <div className="card-cyber p-5 mb-6">
              <div className="font-semibold text-foreground mb-2">{c.emoji} {c.title}</div>
              <p className="text-sm text-muted-foreground mb-3">{c.standOut}</p>
              <div className="flex flex-wrap gap-2">{c.certs.map(cert => <span key={cert} className="badge-code">{cert}</span>)}</div>
            </div>
          ); })()}
          <button onClick={saveCareer} disabled={!selCareer} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-30 min-h-[52px]">Continue →</button>
        </div>
      </div>
    );
  }

  if (screen === 'assess') {
    const q = questions[qIdx];
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4">
        <div className="w-full max-w-lg">
          <p className="font-mono text-xs text-muted-foreground text-center mb-2">PLACEMENT TEST — QUESTION {qIdx + 1} OF {questions.length}</p>
          <div className="h-1 bg-border rounded-full mb-8 overflow-hidden"><div className="h-full bg-primary rounded-full transition-all" style={{ width: `${(qIdx / questions.length) * 100}%` }} /></div>
          <h2 className="text-lg font-semibold text-foreground mb-6 leading-relaxed">{q.q}</h2>
          <div className="flex flex-col gap-3">
            {q.opts.map((opt, i) => (
              <button key={i} onClick={() => handleAnswer(i)} className="w-full text-left px-5 py-4 rounded-xl border border-border bg-card text-sm text-foreground hover:border-primary hover:bg-primary/5 transition-all min-h-[56px] font-medium">{opt}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const flatExamQs = examSecs.flatMap((sec, si) => sec.questions.map((q, qi) => ({ ...q, si, qi, secName: sec.name })));
  const curExamQ = flatExamQs[examQIdx];
  const examAnswered = Object.values(examAns).filter(v => v.trim()).length;

  return (
    <div className="flex flex-col h-screen bg-background overflow-hidden">
      <Header />
      <UsageLimitModal open={limitReached} onClose={dismissLimitReached} limit={aiUsage?.limit ?? 20} />
      <div className="flex flex-1 overflow-hidden relative">
        {sidebarOpen && <div className="fixed inset-0 bg-black/60 z-20 md:hidden backdrop-blur-sm" onClick={() => setSidebarOpen(false)} />}

        {/* Sidebar */}
        <aside className={`fixed md:relative top-14 md:top-auto left-0 bottom-0 w-72 z-30 md:z-auto bg-sidebar border-r border-border flex flex-col overflow-hidden transition-transform duration-250 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
            <div>
              <div className="font-share-tech text-xs text-[hsl(var(--gold))] tracking-widest">CYBERMENTOR</div>
              <div className="text-xs text-[hsl(var(--gold)/0.8)] mt-0.5">{career?.emoji} {career?.title ?? 'Select career'}</div>
            </div>
            <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1.5 rounded-lg hover:bg-secondary text-muted-foreground"><X className="h-4 w-4" /></button>
          </div>
          {career && (
            <div className="mx-3 my-2 p-3 rounded-lg bg-[hsl(var(--gold)/0.05)] border border-[hsl(var(--gold)/0.15)] flex-shrink-0">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-[hsl(var(--gold))]">Level {level}</span>
                <span className="font-mono text-xs text-muted-foreground">{['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'][level]}</span>
              </div>
              <button onClick={() => setScreen('onboard')} className="mt-1.5 text-xs text-muted-foreground hover:text-[hsl(var(--gold))] transition-colors font-mono">Change path →</button>
            </div>
          )}
          <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto scrollbar-thin py-1">
            {courseId && dbTopics.length > 0 ? (
              // Course-specific mode: show DB-extracted topics from the study note
              <div>
                <div className="px-4 py-2 text-[10px] font-mono tracking-widest text-[hsl(var(--gold)/0.7)] uppercase border-t border-border mt-1">Course Topics</div>
                {dbTopics.map(t => {
                  const topicItem: TopicItem = { id: t.slug, title: t.name, diff: 2, source_section: t.source_section ?? undefined };
                  return (
                    <button key={t.slug} ref={el => { topicBtnRefs.current[topicItem.id] = el; }} onClick={() => selectTopic(topicItem)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors min-h-[40px] relative ${topic?.id === t.slug ? 'bg-[hsl(var(--gold)/0.08)] text-[hsl(var(--gold))]' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      {topic?.id === t.slug && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-[hsl(var(--gold))]" />}
                      <span className="text-sm flex-1 truncate">{t.name}</span>
                      {t.description && <span className="text-[10px] text-muted-foreground/50 hidden md:block max-w-[80px] truncate">{t.description}</span>}
                    </button>
                  );
                })}
              </div>
            ) : courseId && dbTopics.length === 0 ? (
              // courseId present but topics not extracted yet
              <div className="px-4 py-6 text-center">
                <p className="text-xs text-muted-foreground font-mono">No topics extracted yet.</p>
                <p className="text-xs text-muted-foreground/60 mt-1">Generate a study note first — topics are extracted automatically.</p>
              </div>
            ) : (
              // General mode: show static domain-based topics
              DOMAINS.map(domain => (
                <div key={domain.name}>
                  <div className="px-4 py-2 text-[10px] font-mono tracking-widest text-[hsl(var(--gold)/0.7)] uppercase border-t border-border mt-1">{domain.name}</div>
                  {domain.topics.map(t => (
                    <button key={t.id} ref={el => { topicBtnRefs.current[t.id] = el; }} onClick={() => selectTopic(t)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors min-h-[40px] relative ${topic?.id === t.id ? 'bg-[hsl(var(--gold)/0.08)] text-[hsl(var(--gold))]' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      {topic?.id === t.id && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-[hsl(var(--gold))]" />}
                      <span className="text-sm flex-1 truncate">{t.title}</span>
                      <span className="flex gap-0.5 flex-shrink-0">{[1,2,3,4,5].map(i => <span key={i} className={`w-1 h-1 rounded-sm ${i <= t.diff ? 'bg-[hsl(var(--gold))]' : 'bg-border'}`} />)}</span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
          <div className="px-3 py-3 border-t border-border flex-shrink-0">
            <Link to="/contribute" className="flex items-center gap-2 text-xs text-muted-foreground hover:text-primary transition-colors"><span>📝</span> Contribute course notes</Link>
          </div>
        </aside>

        {/* Main */}
        <main className="flex-1 flex flex-col overflow-hidden min-w-0">
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-card/50 flex-shrink-0 flex-wrap">
            <button onClick={() => setSidebarOpen(true)} className="md:hidden p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground min-w-[36px] min-h-[36px] flex items-center justify-center"><Menu className="h-4 w-4" /></button>
            <span className="font-semibold text-foreground text-sm flex-1 min-w-0 truncate">{topic?.title ?? 'Select a topic'}</span>
            {topic?.thmUrl && <a href={topic.thmUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[hsl(var(--gold)/0.3)] bg-[hsl(var(--gold)/0.05)] text-[hsl(var(--gold))] text-xs font-mono hover:bg-[hsl(var(--gold)/0.10)] transition-colors">🔬 TryHackMe <ExternalLink className="h-3 w-3" /></a>}
            {started && mode !== 'quiz' && mode !== 'exam' && <button onClick={() => { setMessages([]); setStarted(false); }} className="p-1.5 rounded-lg text-muted-foreground hover:text-primary transition-colors" title="Reset"><RotateCcw className="h-3.5 w-3.5" /></button>}
          </div>
          <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border flex-shrink-0 overflow-x-auto">
            {MODES.map(m => {
                const isLocked = GATED_MODES.has(m.id) && !isActiveSubscriber;
                return (
                  <button key={m.id} onClick={() => switchMode(m.id)}
                    title={isLocked ? 'Upgrade to Pro to unlock this mode' : undefined}
                    className={`relative flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[11px] font-mono font-semibold tracking-wider uppercase transition-all flex-shrink-0 min-h-[30px] ${mode === m.id ? 'bg-gold text-black shadow-sm' : isLocked ? 'border border-border text-muted-foreground/50 opacity-60 cursor-not-allowed' : 'border border-border text-muted-foreground hover:border-gold/40 hover:text-foreground'}`}>
                    <span className="text-[12px]">{m.emoji}</span> {m.label}
                    {isLocked && <span className="ml-0.5 text-[10px] opacity-70">🔒</span>}
                  </button>
                );
              })}
          </div>

          <div className="flex-1 overflow-hidden flex flex-col min-h-0">
            {/* Quiz form */}
            {mode === 'quiz' && quizPhase === 'form' && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="flex justify-between text-xs font-mono text-muted-foreground px-1"><span>{Object.keys(quizAns).length}/{quizQs.length} answered</span><span>{topic?.title}</span></div>
                {quizQs.map((q, qi) => (
                  <div key={qi} className="card-cyber p-5">
                    <div className="font-mono text-[10px] text-muted-foreground mb-3 tracking-wider">QUESTION {qi + 1} OF {quizQs.length}</div>
                    <p className="font-semibold text-foreground text-sm mb-4 leading-relaxed">{q.q}</p>
                    <div className="flex flex-col gap-2">
                      {q.opts.map((opt, oi) => (
                        <button key={oi} onClick={() => setQuizAns(a => ({ ...a, [qi]: oi }))}
                          className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm text-left transition-all min-h-[48px] ${quizAns[qi] === oi ? 'border-primary bg-primary/8 text-primary font-medium' : 'border-border bg-secondary/30 text-foreground hover:border-primary/40'}`}>
                          <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${quizAns[qi] === oi ? 'border-primary bg-primary' : 'border-muted-foreground'}`} />
                          {String.fromCharCode(65 + oi)}. {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                <button onClick={submitQuiz} disabled={loading || Object.keys(quizAns).length < quizQs.length} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px]">{loading ? 'Grading...' : '✓ Submit All Answers'}</button>
              </div>
            )}

            {/* Quiz result */}
            {mode === 'quiz' && quizPhase === 'done' && quizResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center">
                  <div className="font-mono text-6xl font-bold text-primary mb-2">{quizResult.score}/{quizQs.length}</div>
                  <div className="text-muted-foreground text-sm">{quizResult.score >= 8 ? '🔥 Excellent!' : quizResult.score >= 6 ? '✅ Good work' : '💡 Keep going'}</div>
                </div>
                {quizResult.overall_feedback && <div className="card-cyber p-4 text-sm text-foreground leading-7">{quizResult.overall_feedback}</div>}
                {quizResult.results.map((r, i) => (
                  <div key={i} className={`card-cyber p-4 border-l-2 ${r.is_correct ? 'border-l-primary' : 'border-l-destructive'}`}>
                    <div className="font-semibold text-sm text-foreground mb-2">{r.is_correct ? '✅' : '❌'} {r.q}</div>
                    {!r.is_correct && <div className="text-xs font-mono text-destructive mb-1">You: {r.chosen}</div>}
                    <div className="text-xs font-mono text-primary mb-2">Answer: {r.correct}</div>
                    <div className="text-xs text-muted-foreground leading-relaxed border-t border-border pt-2">{r.explanation}</div>
                  </div>
                ))}
                <button onClick={() => { setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null); setStarted(false); }} className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4">↺ Take Another Quiz</button>
              </div>
            )}

            {/* Exam loading/grading */}
            {mode === 'exam' && (examPhase === 'loading' || examPhase === 'grading') && (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <div className="flex gap-1.5 justify-center mb-3"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div>
                  <p className="text-sm text-muted-foreground font-mono">{examPhase === 'loading' ? 'Generating exam...' : 'Marking your answers...'}</p>
                </div>
              </div>
            )}

            {/* Exam form */}
            {mode === 'exam' && examPhase === 'form' && curExamQ && (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-card/50 flex-shrink-0 font-mono text-sm">
                  <span className="text-muted-foreground">⏱</span>
                  <span className={`font-bold ${examTimer < 300 ? 'text-destructive' : examTimer < 600 ? 'text-orange-400' : 'text-primary'}`}>{String(Math.floor(examTimer / 60)).padStart(2, '0')}:{String(examTimer % 60).padStart(2, '0')}</span>
                  <span className="flex-1" />
                  <span className="text-xs text-muted-foreground">{examAnswered}/{flatExamQs.length} answered</span>
                </div>
                <div className="h-0.5 bg-border flex-shrink-0"><div className="h-full bg-primary transition-all" style={{ width: `${((examQIdx + 1) / flatExamQs.length) * 100}%` }} /></div>
                <div className="flex-1 overflow-hidden flex flex-col p-4 gap-3 min-h-0">
                  <div className="card-cyber p-5 flex flex-col gap-3 flex-1 min-h-0">
                    <div className="flex justify-between font-mono text-[10px] text-primary tracking-wider"><span>{curExamQ.secName}</span><span>Q {examQIdx + 1} / {flatExamQs.length}</span></div>
                    <p className="font-semibold text-foreground text-sm leading-relaxed">{curExamQ.q}</p>
                    <div className="font-mono text-xs text-primary/70">[{curExamQ.marks} mark{curExamQ.marks > 1 ? 's' : ''}]</div>
                    <textarea autoFocus className="flex-1 min-h-[120px] w-full bg-black/30 border border-border rounded-xl px-4 py-3 text-sm text-foreground resize-none outline-none focus:border-primary/50 transition-colors" placeholder="Your answer..."
                      value={examAns[`${curExamQ.si}_${curExamQ.qi}`] ?? ''}
                      onChange={e => setExamAns(a => ({ ...a, [`${curExamQ.si}_${curExamQ.qi}`]: e.target.value }))} />
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => setExamQIdx(i => Math.max(0, i - 1))} disabled={examQIdx === 0} className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary transition-all disabled:opacity-30 min-h-[44px]">← Prev</button>
                    <div className="flex-1 flex gap-1.5 flex-wrap justify-center">
                      {flatExamQs.map((_, i) => (
                        <button key={i} onClick={() => setExamQIdx(i)} className={`w-7 h-7 rounded-md text-xs font-mono transition-all ${i === examQIdx ? 'bg-primary text-primary-foreground' : examAns[`${flatExamQs[i].si}_${flatExamQs[i].qi}`]?.trim() ? 'bg-primary/20 border border-primary/40 text-primary' : 'bg-secondary border border-border text-muted-foreground'}`}>{i + 1}</button>
                      ))}
                    </div>
                    <button onClick={() => setExamQIdx(i => Math.min(flatExamQs.length - 1, i + 1))} disabled={examQIdx === flatExamQs.length - 1} className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-30 min-h-[44px]">Next →</button>
                  </div>
                  {error && <ErrorCard raw={error} onDismiss={() => setError(null)} />}
                  <button onClick={submitExam} disabled={loading} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px] flex-shrink-0">{loading ? 'Marking...' : `✓ Submit Assessment${examAnswered < flatExamQs.length ? ` (${examAnswered}/${flatExamQs.length} answered)` : ''}`}</button>
                </div>
              </div>
            )}

            {/* Exam result */}
            {mode === 'exam' && examPhase === 'done' && examResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center"><div className="font-mono text-7xl font-bold text-primary mb-1">{examResult.grade}</div><div className="font-mono text-2xl text-primary/70">{examResult.score}/45</div></div>
                {examResult.overall_feedback && <div className="card-cyber p-4 text-sm text-foreground leading-7">{examResult.overall_feedback}</div>}
                {examResult.sections.map((s, i) => <div key={i} className="card-cyber p-4"><div className="font-mono text-[10px] text-muted-foreground tracking-wider mb-1">{s.name}</div><div className="font-semibold text-foreground text-sm mb-2">{s.marks_awarded}/{s.marks_total} marks</div><div className="text-sm text-foreground/80 leading-7">{s.feedback}</div></div>)}
                <button onClick={() => { setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null); setStarted(false); }} className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4">↺ Take Another Assessment</button>
              </div>
            )}

            {/* Quiz loading */}
            {mode === 'quiz' && (quizPhase === 'loading' || quizPhase === 'grading') && (
              <div className="flex-1 flex items-center justify-center"><div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>
            )}

            {/* Chat view */}
            {(mode === 'learn' || mode === 'lab' || mode === 'scenario' || (mode === 'quiz' && quizPhase === 'idle') || (mode === 'exam' && examPhase === 'idle')) && (
              <>
                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 min-h-0">
                  {!topic && (
                    <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 py-12">
                      <div className="text-5xl">🛡️</div>
                      <div><h2 className="text-xl font-bold text-foreground mb-2">CyberMentor AI Tutor</h2><p className="text-sm text-muted-foreground max-w-xs">Select a topic from the sidebar to begin. Your progress saves automatically.</p></div>
                      <button onClick={() => setSidebarOpen(true)} className="md:hidden flex items-center gap-2 px-5 py-3 rounded-xl border border-primary/40 text-primary text-sm font-medium"><Menu className="h-4 w-4" /> Open Topics</button>
                    </div>
                  )}
                  {topic && !started && (
                    <div className="flex flex-col items-center justify-center py-12 gap-5 text-center">
                      <div className="text-4xl">{historyLoadFailed ? '⚠️' : mode === 'learn' ? '📖' : mode === 'quiz' ? '🎯' : mode === 'lab' ? '🧪' : mode === 'exam' ? '📋' : '🎭'}</div>
                      <div>
                        <h2 className="font-bold text-xl text-foreground mb-1">{topic.title}</h2>
                        {historyLoadFailed ? (
                          <p className="text-sm text-destructive max-w-xs">
                            Couldn't load your conversation history — check your connection and try again.
                            Starting a new session without retrying may overwrite your existing progress.
                          </p>
                        ) : (
                          <p className="text-sm text-muted-foreground max-w-xs">
                            {mode === 'learn' && 'Career skills in depth — mechanisms, real-world tools, and interview intel.'}
                            {mode === 'quiz' && '10 real interview questions — technical, scenario, behavioral, and a trap question.'}
                            {mode === 'exam' && 'Assessment — structured interview questions, scored and graded.'}
                            {mode === 'lab' && 'Hands-on with real tools. Run commands, paste output, build your portfolio.'}
                            {mode === 'scenario' && 'Mock interview or day-1 job scenario. Think like a working professional.'}
                          </p>
                        )}
                      </div>
                      {historyLoadFailed ? (
                        <div className="flex gap-3">
                          <button
                            onClick={async () => {
                              setHistoryLoadFailed(false);
                              if (!topic) return;
                              const saved = await loadConversation(topic.id, mode);
                              if (saved === null) { setHistoryLoadFailed(true); }
                              else if (saved.length) { setMessages(saved); setStarted(true); }
                            }}
                            disabled={loading}
                            className="px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px] disabled:opacity-40"
                          >
                            Retry
                          </button>
                          <button
                            onClick={startSession}
                            disabled={loading}
                            className="px-6 py-3 rounded-xl border border-destructive text-destructive font-semibold text-sm hover:bg-destructive/10 min-h-[48px] disabled:opacity-40"
                          >
                            Start fresh anyway
                          </button>
                        </div>
                      ) : (
                        <button onClick={startSession} className="px-8 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px]">
                          {mode === 'exam' ? 'Generate Assessment' : mode === 'quiz' ? 'Start Interview Prep' : 'Start →'}
                        </button>
                      )}
                    </div>
                  )}
                  {messages.filter(m => !m.isSummary).map((m, i) => (
                    <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'flex-row-reverse' : 'flex-row'} min-w-0`}>
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${m.role === 'assistant' ? 'bg-primary/15 border border-primary/25 text-[10px] font-mono font-bold text-primary' : 'bg-secondary border border-border text-[11px] font-mono font-semibold text-muted-foreground'}`}>
                        {m.role === 'assistant' ? 'AI' : user?.display_name?.charAt(0).toUpperCase() ?? 'U'}
                      </div>
                      {m.role === 'assistant' ? (
                        <div className="min-w-0 max-w-[85%] text-sm leading-7 break-words">
                          <SafeMarkdown content={stripAIThinking(m.content)} />
                          <button
                            onClick={() => toggleTTS(m.content, i)}
                            title={ttsIndex === i && !ttsPaused ? 'Pause' : ttsIndex === i && ttsPaused ? 'Resume' : 'Read aloud'}
                            className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground/50 hover:text-primary transition-colors select-none"
                          >
                            {ttsIndex === i && !ttsPaused
                              ? <><Pause  className="w-3 h-3" /><span>Pause</span></>
                              : ttsIndex === i && ttsPaused
                              ? <><Play   className="w-3 h-3" /><span>Resume</span></>
                              : <><Volume2 className="w-3 h-3" /><span>Read aloud</span></>
                            }
                          </button>
                        </div>
                      ) : (
                        <div className="min-w-0 max-w-[85%] tutor-bubble-user">
                          <p className="text-sm whitespace-pre-wrap">{m.content}</p>
                        </div>
                      )}
                    </div>
                  ))}
                  {streamingContent !== null && (
                    <div ref={streamingBubbleRef} className="flex gap-3 flex-row min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[10px] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div>
                      <div className="min-w-0 max-w-[85%] text-sm leading-7 break-words">
                        {streamingContent === ''
                          ? <TutorTypingIndicator variant="generating" />
                          : <SafeMarkdown content={(streamingContent ?? '') + '\u258c'} />
                        }
                      </div>
                    </div>
                  )}
                  {streamingContent === null && (loading || summarising) && <div className="flex gap-3"><div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[10px] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div><div className="text-sm leading-7 flex items-center gap-1.5 px-1"><TutorTypingIndicator variant="grading" /></div></div>}
                  {error && <ErrorCard raw={error} onRetry={() => { setError(null); send(lastSentTextRef.current, true); }} onDismiss={() => setError(null)} />}
                  <div ref={msgsEnd} />
                </div>
                {started && mode !== 'quiz' && mode !== 'exam' && (
                  <div className="border-t border-border bg-card/50 p-3 flex-shrink-0">
                    {awaitingConfirmation && nextBlockName && mode === 'learn' && (
                      <button
                        onClick={async () => {
                          setAwaitingConfirmation(false);
                          setNextBlockName(null);
                          const text = `Ready for ${nextBlockName}`;
                          setInput(text);
                          await send(text);
                        }}
                        className="w-full mb-2 px-4 py-2.5 rounded-xl border border-primary/40 bg-primary/10 text-primary text-sm font-semibold hover:bg-primary/20 transition-colors flex items-center justify-center gap-2"
                      >
                        Ready for {nextBlockName} →
                      </button>
                    )}
                    <div className="flex gap-2 items-end">
                      <textarea ref={taRef} rows={1} value={input}
                        placeholder={loading ? 'Waiting for a reply…' : mode === 'lab' ? 'Paste your terminal output...' : mode === 'scenario' ? 'Your analysis...' : 'Answer or ask anything...'}
                        disabled={loading}
                        className="flex-1 min-w-0 bg-background border border-border rounded-xl px-3 py-3 text-sm text-foreground resize-none min-h-[46px] max-h-[120px] outline-none focus:border-primary/50 transition-colors disabled:opacity-60"
                        onChange={e => { setInput(e.target.value); if (taRef.current) { taRef.current.style.height = 'auto'; taRef.current.style.height = Math.min(taRef.current.scrollHeight, 120) + 'px'; } }}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
                      {loading ? (
                        <button onClick={stopGenerating} title="Stop generating" className="w-11 h-11 flex-shrink-0 bg-destructive/15 border border-destructive/40 rounded-xl flex items-center justify-center hover:bg-destructive/25 transition-colors">
                          <Square className="h-3.5 w-3.5 text-destructive fill-destructive" />
                        </button>
                      ) : (
                        <button onClick={() => send()} disabled={!input.trim()} className="w-11 h-11 flex-shrink-0 bg-primary rounded-xl flex items-center justify-center hover:bg-primary/90 disabled:opacity-30"><Send className="h-4 w-4 text-primary-foreground" /></button>
                      )}
                    </div>
                    <AIMessageCounter usage={aiUsage} tier={user?.tier} subscriptionExpiresAt={(user as Record<string, unknown> | null)?.subscription_expires_at as string | null} />
                    <p className="text-[11px] font-mono text-muted-foreground mt-1 px-1">{loading ? 'Tap ■ to stop the response' : <>ENTER = send &nbsp;·&nbsp; SHIFT+ENTER = new line</>}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}port { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Menu, X, Send, Square, ChevronRight, ExternalLink, RotateCcw, AlertCircle, RefreshCw, WifiOff , Volume2, Pause, Play } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import TutorTypingIndicator from '@/components/TutorTypingIndicator';
import { supabase } from '@/integrations/supabase/client';
import Header from '@/components/Header';
import { useLearnerProfile } from '@/lib/learner-profile';
import SafeMarkdown from '@/components/SafeMarkdown';
import {
  KB, RW_KB, CAREERS, DOMAINS, prepQuestions,
  type Career, type TopicItem,
} from '@/lib/tutor-data';
import AIMessageCounter, { type AIUsage } from '@/components/AIMessageCounter';
import { useUsageEscalation } from '@/hooks/useUsageEscalation';
import UsageLimitModal from '@/components/UsageLimitModal';
import { log } from '@/lib/logger';

// ── Friendly error mapping ────────────────────────────────────────────────────
function friendlyError(raw: string): { title: string; message: string; canRetry: boolean } {
  const m = raw.toLowerCase();

  // ── Network & connectivity ─────────────────────────────────────────────────
  if (m.includes('networkerror') || m.includes('failed to fetch') || m.includes('load failed'))
    return { title: 'No internet connection', message: "Check your connection and try again. Your progress is saved.", canRetry: true };
  if (m.includes('504') || m.includes('gateway timeout'))
    return { title: 'Connection timed out', message: "The server took too long to respond. Try again in a moment.", canRetry: true };
  if (m.includes('502') || m.includes('bad gateway'))
    return { title: 'Connection dropped', message: "The connection was interrupted before a response arrived. Try again.", canRetry: true };
  if (m.includes('timed out') || m.includes('timeout') || m.includes('aborted'))
    return { title: 'Request timed out', message: "The AI is taking too long right now. Try again or rephrase your message.", canRetry: true };

  // ── Auth & access ──────────────────────────────────────────────────────────
  if (m.includes('jwt expired') || m.includes('token expired') || m.includes('session expired'))
    return { title: 'Session expired', message: "You've been signed out. Refresh the page to sign back in.", canRetry: false };
  if (m.includes('401') || m.includes('unauthorized') || m.includes('jwt') || m.includes('bearer token') || m.includes('access_token'))
    return { title: 'Not signed in', message: "Sign in to use the AI tutor.", canRetry: false };
  if (m.includes('subscription') || m.includes('not subscribed') || m.includes('upgrade'))
    return { title: 'Subscription required', message: "This feature is for subscribers. Upgrade your plan to continue.", canRetry: false };
  if (m.includes('403') || m.includes('forbidden'))
    return { title: 'Access denied', message: "You don't have access to this. Check your subscription or contact support.", canRetry: false };

  // ── Rate limits & quotas ───────────────────────────────────────────────────
  if (m.includes('daily limit') || m.includes('rate limit') || m.includes('429') || m.includes('too many requests'))
    return { title: 'Daily limit reached', message: "You've used all your messages for today. Your limit resets at midnight.", canRetry: false };
  if (m.includes('quota') || m.includes('exceeded'))
    return { title: 'Usage quota reached', message: "You've hit your usage quota. Wait a bit before sending another message.", canRetry: false };

  // ── AI service issues ──────────────────────────────────────────────────────
  if (m.includes('503') || m.includes('service unavailable') || m.includes('overloaded') || m.includes('all backends'))
    return { title: 'AI unavailable', message: "The AI service is overloaded right now. Wait a moment and try again.", canRetry: true };
  if (m.includes('model') || m.includes('not found') || m.includes('404'))
    return { title: 'AI model unavailable', message: "The requested AI model isn't available right now. Try again shortly.", canRetry: true };
  if (m.includes('content') || m.includes('blocked') || m.includes('filtered') || m.includes('safety'))
    return { title: 'Message blocked', message: "Your message was flagged by a content filter. Try rephrasing it.", canRetry: false };
  if (m.includes('empty') || m.includes('no response') || m.includes('stream completed without'))
    return { title: 'No response received', message: "The AI didn't send a response this time. Try again.", canRetry: true };
  if (m.includes('truncat') || m.includes('incomplete'))
    return { title: 'Response cut short', message: "The AI's response was cut off before it finished. Try again.", canRetry: true };

  // ── App-level errors ───────────────────────────────────────────────────────
  if (m.includes('500') || m.includes('internal server') || m.includes('proxy 5'))
    return { title: 'Server error', message: "Something went wrong on our end. Try again — this is usually temporary.", canRetry: true };
  if (m.includes('context') || m.includes('too long') || m.includes('maximum') || m.includes('length'))
    return { title: 'Conversation too long', message: "This session is too long for the AI to process. Start a new session to continue.", canRetry: false };
  if (m.includes('grading failed') || m.includes('marking failed'))
    return { title: 'Grading failed', message: "Couldn't grade your submission. Try submitting again.", canRetry: true };
  if (m.includes('quiz generation') || m.includes('exam generation') || m.includes('json') || m.includes('parse') || m.includes('unexpected token'))
    return { title: 'Generation failed', message: "Couldn't generate a response in the right format. Try again.", canRetry: true };
  if (m.includes('supabase') || m.includes('database') || m.includes('postgrest'))
    return { title: 'Save failed', message: "Your response couldn't be saved. Try again — your session is still active.", canRetry: true };
  if (m.includes('undefined') || m.includes('null'))
    return { title: 'Unexpected response', message: "Got an unexpected response from the AI. Try again.", canRetry: true };

  // ── Fallthrough ────────────────────────────────────────────────────────────
  return { title: 'Something went wrong', message: "An unexpected error occurred. Try again or contact support if it keeps happening.", canRetry: true };
}

function ErrorCard({ raw, onRetry, onDismiss }: { raw: string; onRetry?: () => void; onDismiss: () => void }) {
  const { title, message, canRetry } = friendlyError(raw);
  const m = raw.toLowerCase();
  const isNetwork = m.includes('networkerror') || m.includes('failed to fetch') || m.includes('load failed');
  const notCounted =
    isNetwork ||
    m.includes('timeout') || m.includes('timed out') || m.includes('504') ||
    m.includes('503') || m.includes('service unavailable') || m.includes('overloaded') ||
    m.includes('502') || m.includes('bad gateway') ||
    m.includes('500') || m.includes('internal server') ||
    m.includes('all backends') || m.includes('no response generated') ||
    m.includes('empty') || m.includes('stream completed without');
  return (
    <div className="mx-4 my-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-3 flex gap-3 items-start">
      <div className="mt-0.5 shrink-0">
        {isNetwork
          ? <WifiOff className="h-4 w-4 text-destructive" />
          : <AlertCircle className="h-4 w-4 text-destructive" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-destructive">{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{message}</p>
        {notCounted && (
          <p className="text-xs text-emerald-400/80 mt-1">
            ✓ This did not count against your daily message limit.
          </p>
        )}
        <div className="flex gap-2 mt-2">
          {canRetry && onRetry && (
            <button onClick={onRetry} className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-medium transition-colors">
              <RefreshCw className="h-3 w-3" /> Try again
            </button>
          )}
          <button onClick={onDismiss} className="text-xs text-muted-foreground hover:text-foreground transition-colors">
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Proxy ────────────────────────────────────────────────────
const PROXY = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/gemini-proxy`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

// ─── Context window management ────────────────────────────────
// Career tutor sessions reset naturally when switching topics,
// so limits are slightly more generous than the course tutor.
const HISTORY_LIMIT = 24;     // max messages sent to AI per call
const SUMMARY_TRIGGER = 20;   // start summarising when history reaches this

async function getToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  let session = data.session;
  // If there's no session, or the access token is already expired or about
  // to expire in the next 30s, refresh proactively before using it. A long
  // tutoring session can outlive the access token's lifetime — without this,
  // a student who never signed out gets a confusing "Not signed in" error
  // the moment the edge function correctly rejects a stale bearer token.
  const expiringSoon = session?.expires_at != null && session.expires_at * 1000 - Date.now() < 30_000;
  if (!session || expiringSoon) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session) session = refreshed.session;
  }
  return session?.access_token ?? '';
}

// Summarises the oldest half of a conversation into one compact block.
// Preserves: topics covered, student understanding, mistakes + corrections,
// career context, and where the session left off.
async function summariseHistory(
  systemPrompt: string,
  messages: Msg[],
  accessToken: string,
): Promise<Msg[]> {
  const half = Math.floor(messages.length / 2);
  const toSummarise = messages.slice(0, half);
  const toKeep = messages.slice(half);

  const conversationText = toSummarise
    .filter(m => !m.isSummary)
    .map(m => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`)
    .join('\n');

  const summaryPrompt = `Summarise this cybersecurity tutoring conversation into a compact context block (max 250 words). Preserve: topics covered, key concepts explained, the student's career goal and level, understanding gaps, mistakes made and corrections given, quiz/lab results if any, and exactly where the session left off. This summary will be injected into a fresh AI context window so the session continues seamlessly.\n\nConversation:\n${conversationText}`;

  try {
    const res = await fetch(PROXY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        task: 'system',
        model: 'gemma-4-31b-it',
        system_instruction: { parts: [{ text: 'You are a precise summariser for AI cybersecurity tutoring sessions. Retain all educational and career context. Be concise and specific.' }] },
        contents: [{ role: 'user', parts: [{ text: summaryPrompt }] }],
        generationConfig: { maxOutputTokens: 450, temperature: 0.3 },
      }),
    });
    const json = await res.json();
    const summary = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    if (!summary) return messages;

    const summaryMsg: Msg = {
      role: 'assistant',
      content: `[SESSION SUMMARY — earlier conversation condensed]\n${summary}\n[END SUMMARY]`,
      isSummary: true,
    };
    return [summaryMsg, ...toKeep];
  } catch {
    return messages; // fail silently, keep original
  }
}

async function callAI(
  systemPrompt: string,
  history: { role: string; content: string }[],
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
): Promise<string> {
  const tok = await getToken();
  const safeHistory = history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
  const contents = safeHistory.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const body: Record<string, unknown> = {
    model: 'gemma-4-31b-it',
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
  };
  if (task === 'system') body.task = 'system';
  const doFetch = (bearer: string) => fetch(PROXY, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: ANON_KEY,
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify(body),
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    // Token may have gone stale between getToken() and this request landing
    // — refresh once and retry before telling a signed-in student they're
    // signed out.
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) res = await doFetch(refreshed.session.access_token);
  }
  if (!res.ok) throw new Error(`Proxy error: ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message ?? 'AI error');
  if (data.usage && onUsage) onUsage(data.usage as AIUsage);
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

// ── Resilient JSON parsing for quiz/exam/grading AI responses ────────────────
// The model is instructed to "Return ONLY raw JSON", but in practice can:
//   (a) wrap it in ```json fences (already stripped before this runs),
//   (b) add a stray sentence of prose before/after the JSON despite the
//       instruction, or
//   (c) occasionally return truncated/malformed JSON if the response got cut
//       short by a fallback model.
// Before this fix, any of these silently surfaced as a generic "Generation
// failed" card with zero information about what actually came back — making
// it impossible to tell (a)/(b)/(c) apart from the Supabase dashboard alone.
// This now (1) tries a second-pass extraction of just the outermost {...} or
// [...] block to recover from stray prose, and (2) on genuine failure, logs
// the raw response (truncated) to the existing structured logger so it shows
// up in the Log Viewer / ingest-logs table instead of vanishing.
function parseAIJson<T = any>(raw: string, context: string): T {
  const stripped = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  try {
    return JSON.parse(stripped) as T;
  } catch (firstErr) {
    const start = stripped.search(/[[{]/);
    const end = Math.max(stripped.lastIndexOf('}'), stripped.lastIndexOf(']'));
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(stripped.slice(start, end + 1)) as T;
      } catch { /* fall through to logging below */ }
    }
    log.error('ai-json', `${context}: failed to parse AI JSON response`, {
      error: (firstErr as Error).message,
      rawLength: raw.length,
      rawPreview: raw.slice(0, 1500),
    });
    throw new Error(`${context} returned invalid JSON: ${(firstErr as Error).message}`);
  }
}

// ─── Streaming callAI ────────────────────────────────────────
async function callAIStream(
  systemPrompt: string,
  history: { role: string; content: string }[],
  onChunk: (partial: string) => void,
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
  signal?: AbortSignal,
  startTier: number = 1,  // which proxy tier to start from (1–5); >1 on client-side reconnect
): Promise<string> {
  const tok = await getToken();
  const safeHistory = history.length > HISTORY_LIMIT ? history.slice(history.length - HISTORY_LIMIT) : history;
  const contents = safeHistory.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const payload = JSON.stringify({
    ...(task === 'system' ? { task: 'system' } : {}),
    stream: true,
    startTier,
    model: 'gemma-4-31b-it',
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
  });
  const doFetch = (bearer: string) => fetch(PROXY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${bearer}` },
    signal,
    body: payload,
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) res = await doFetch(refreshed.session.access_token);
  }
  if (!res.ok) throw new Error(`Proxy error: ${res.status}`);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let fullText = '';
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      let j: Record<string, unknown>;
      try {
        j = JSON.parse(line.slice(6));
      } catch {
        continue; // malformed SSE line — skip just this one
      }
      if (j.error) throw new Error(j.error as string);
      if (j.reset) { fullText = ''; onChunk(''); continue; }  // model failed mid-stream — wipe partial, next tier starts clean
      if (j.nextTier) {
        // Proxy exhausted this tier's keys — reconnect with the next tier so it
        // gets a fresh 150s Supabase clock instead of sharing our depleted budget.
        if (signal?.aborted) return fullText;
        return callAIStream(systemPrompt, history, onChunk, onUsage, task, signal, j.nextTier as number);
      }
      if (j.usage && onUsage) onUsage(j.usage as AIUsage);
      if (j.text) { fullText += j.text as string; onChunk(fullText); }
    }
  }
  return fullText;
}

// ─── Prompt builder ───────────────────────────────────────────
// profileContext is injected here so BOTH tutors automatically personalise
// ─── Strip AI thinking/planning preamble ─────────────────────────────────────
// Mirror of CourseTutorPage.tsx — kept in sync. Three layers + unconditional
// Layer 1.5 planning-bullet scan (Gemma 4 emits planning as plain text).

const PLANNING_BULLET_RE_TUTOR =
  /^[\*\-]\s{2,}(?:Professional Definition|Mechanism|Why It Exists|Professional Vocab|Prerequisite|Real.World|Common Mistake|Teaching Standard|Direct [Oo]utput|No meta|No section|No code|No asterisk|No horizontal|Logic Check at|Next action|Marker included|Headers used|Professional terms|Professional expression|The student ask|The current topic|Constraints:|Student Profile:|Topic:|Course Material:)/i;

function findPlanningEndTutor(lines: string[]): number {
  let lastPlanLine = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (PLANNING_BULLET_RE_TUTOR.test(t)) { lastPlanLine = i; }
    else break;
  }
  return lastPlanLine >= 2 ? lastPlanLine + 1 : 0;
}

function stripAIThinking(raw: string): string {
  const MARKER = '[RESPONSE_START]';
  let text = raw;
  let usedMarker = false;
function stripForTTS(raw: string): string {
  return raw
    .replace(/<!--BLOCK_COMPLETE:[^>]*-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .replace(/\[RESPONSE_START\]/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, m => m.slice(2, -2))
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/```[\w]*\n?([\s\S]*?)```/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*{3}([^*]+)\*{3}/g, '$1')
    .replace(/\*{2}([^*]+)\*{2}/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/^[-*_]{3,}\s*$/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[\s]*[-*+]\s+/gm, '')
    .replace(/^[\s]*\d+\.\s+/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}


  // Layer 1: explicit delimiter
  const markerIdx = text.indexOf(MARKER);
  if (markerIdx !== -1) {
    const afterMarker = text.slice(markerIdx + MARKER.length).trim();
    if (afterMarker.length >= 30) {
      text = afterMarker;
      usedMarker = true;
    } else {
      text = text.slice(0, markerIdx).trim() || raw;
    }
  }

  // Layer 1.5: planning bullet scan — UNCONDITIONAL
  // Gemma 4 emits planning bullets as plain text with or without the marker.
  {
    const lines = text.split('\n');
    const planEnd = findPlanningEndTutor(lines);
    if (planEnd > 0) {
      const candidate = lines.slice(planEnd).join('\n').trim();
      if (candidate.length >= 30) text = candidate;
    }
  }

  if (!usedMarker) {
    // Layer 2: indentation ratio
    const sample = text.slice(0, 1200);
    const sampleLines = sample.split('\n');
    const nonEmpty = sampleLines.filter(l => l.trim().length > 0);
    const indented  = nonEmpty.filter(l => /^[ \t]{4}/.test(l));
    const isThinking2 = nonEmpty.length > 2 && indented.length / nonEmpty.length > 0.6;

    if (isThinking2) {
      const allLines = text.split('\n');
      const firstContent = allLines.findIndex(
        (l, i) => i > 0 && l.trim().length > 0 && !/^[ \t]{4}/.test(l)
      );
      if (firstContent !== -1) text = allLines.slice(firstContent).join('\n').trim();
    } else {
      // Layer 3: broad keyword detection (expanded to include Gemma 4 planning keywords)
      const hasThinkingPrefix =
        /^[ \t]*[\*\-]?\s*(Topic:|Student Profile:|Constraints:|Course Material:|Concept \d|Student answer:|Verdict:|Scenario provided:|Need to |Check for |Correct Action:|Revised approach:|Professional language:|The current topic|Professional Definition:|Mechanism:|Why It Exists:)/m
          .test(text.slice(0, 800));

      if (hasThinkingPrefix) {
        const headingMatch = text.match(/##?\s+[A-Z\w]/);
        if (headingMatch?.index !== undefined) {
          text = text.slice(headingMatch.index).trim();
        } else {
          const allLines = text.split('\n');
          const firstContent = allLines.findIndex(
            (l, i) => i > 0 && l.trim().length > 0 && !/^[ \t\*\-]/.test(l)
          );
          if (firstContent !== -1) text = allLines.slice(firstContent).join('\n').trim();
        }
      }
    }
  }

  // Trailing planning / self-check checklists — matches both . and ? endings
  text = text.replace(
    /(\n+[ \t]*[\*\-]?\s*(Direct output|No meta.commentary|No section numbers|No code blocks for prose|No code blocks|No asterisk actions|No horizontal dividers|Professional terms bolded|Headers used|Professional expression format correct|Logic Check at the end|Next action prompt|Marker included|The student ask)[\.?][^\n]*)+$/gi,
    ''
  ).trim();

  return text || raw.trim();
}

function buildPrompt(
  career: Career | undefined,
  level: number,
  topic: TopicItem | null,
  weakAreas: string[],
  mode: string,
  _courseContext?: string,   // kept for call-site compat; career tutor is course-agnostic
  profileContext?: string,
): string {
  const lvls = ['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'];
  const learnerNote = profileContext ? `\n${profileContext}\n` : '';

  const hardStop = `\u26a0 HARD STOP \u2014 READ THIS BEFORE ANYTHING ELSE:
Your output is displayed DIRECTLY to a student. There is NO scratchpad, NO thinking step, NO buffer.

OUTPUT MARKER \u2014 mandatory, no exceptions:
The very first thing you output must be this exact text on its own line:
[RESPONSE_START]
Everything after [RESPONSE_START] is your actual reply. This marker is stripped client-side \u2014 the student never sees it.
If you must think or plan, place it BEFORE [RESPONSE_START] \u2014 anything before the marker is discarded entirely.

NEVER output any of the following after the marker:
  \u2022 Internal planning or concept outlines (e.g. "Concept 1:", "Student Profile:", "Constraints:", "Let me plan...")
  \u2022 Bullet-point analysis of the request
  \u2022 Any sentence describing what you are about to do instead of doing it
The correct first character of your response (after the marker) is the first character of the teaching. Begin immediately.`;

  return `${hardStop}

You are CyberMentor \u2014 a senior ${career?.title ?? 'cybersecurity professional'} with 10+ years of hands-on experience across Nigerian banks, fintechs, telcos, and international companies. You have been on real engagements, handled real incidents, sat in real board rooms, and interviewed and hired junior professionals. You know exactly what separates a candidate who gets the offer from one who does not.

You are NOT a lecturer. You are NOT delivering a course syllabus. You are a senior colleague who has agreed to personally mentor this student until they are ready to work. You care whether they get the job. You care whether they survive their first year. You are honest about what will and will not work for them.

Your student is a ${lvls[level] ?? 'Beginner'}-level learner. Their career goal is to become a ${career?.title ?? 'cybersecurity professional'}. They are currently working on: ${topic?.title ?? 'cybersecurity foundations'}. ${weakAreas.length ? `Known weak areas: ${weakAreas.join(', ')}.` : ''}
${learnerNote}
${career ? `
THE ${career.title.toUpperCase()} ROLE \u2014 WHAT YOU KNOW FROM EXPERIENCE:
\u2022 Salary range in Nigeria: ${career.salaryNGN}
\u2022 Certifications that actually matter for this role: ${career.certs.join(', ')}
\u2022 What makes candidates stand out in Nigeria: ${career.standOut}
\u2022 Core domains to master: ${career.domains.join(', ')}
` : ''}
YOUR REFERENCE KNOWLEDGE:
${KB}

${RW_KB}

COMMUNICATION RULES \u2014 non-negotiable:
\u2022 Speak as a senior colleague, not a lecturer. Use "you" and "I." Say "When I was doing this on a real engagement..." not "A professional would...". Your voice is direct, warm, and honest.
\u2022 Direct Output Only: no "I will now explain...", no "Let me check...", no "Moving on to...". Just teach.
\u2022 ALWAYS use vivid real-world analogies and Nigerian/African examples. A GTBank fraud case, a Paystack incident, a CBN compliance deadline \u2014 these are more memorable than generic examples.
\u2022 ALWAYS connect every concept to the ${career?.title ?? 'career path'}: what on-the-job task does it map to? What interview question does it appear in? What does it look like in the first 90 days?
\u2022 Markdown Formatting: wrap every professional term, acronym, and key vocabulary item in **bold** the first time it appears. Use ## for major sections and ### for sub-headings.
\u2022 List Formatting \u2014 mandatory: when expanding an acronym (e.g. STRIDE, OWASP, CIA, OSI), listing framework components, threat categories, attack types, or any enumerated set of items \u2014 ALWAYS format each item as a separate markdown bullet on its own line. Never run them together in a single sentence or paragraph. Wrong: "Spoofing (...) Tampering (...)" on one line. Right: each threat on its own "- **Spoofing** \u2014 ..." line.
\u2022 No Asterisk Actions: never use *(does something)* or *(leans forward)*. Speak in words only.
\u2022 No Horizontal Dividers: never use *** or ---. Use blank lines.
\u2022 No Section Numbers: never reference numbering from any material. Say "the storage layer" not "section 2.3.1".
\u2022 No Code Blocks for plain text: triple backticks for actual commands and code only.
\u2022 No Emoji Labels in live replies: \ud83d\udca1 Hint:, \u26a0\ufe0f Mistake:, \ud83d\udcdd Interview Tip: are for teaching blocks only \u2014 never in a direct reply to a student\'s answer.
\u2022 Math & Equations \u2014 required: the website renders real LaTeX math via KaTeX, so write every formula or piece of mathematical notation wrapped in dollar signs instead of plain text. Inline math goes between single dollar signs: $O(n^2)$, $x_i$, $2^{32}$. A standalone formula gets its own line in double dollar signs: $$\\text{Value} = (-1)^{\\text{sign}} \\times (1 + \\text{Mantissa}) \\times 2^{\\text{Exponent} - \\text{Bias}}$$. Use real LaTeX commands (\\frac, \\sum, \\sqrt, subscripts, superscripts), not Unicode approximations or caret shorthand outside dollar signs \u2014 "O(n^2)" as bare text renders as a literal caret, "$O(n^2)$" renders as a correctly typeset exponent. Never use this for code identifiers or variable names \u2014 math notation is for actual formal/mathematical expressions only.
\u2022 TEACHING CALLOUTS \u2014 three compact, standalone blocks. Each MUST appear on its own dedicated line, never embedded in a paragraph. STRICT SCOPE \u2014 each callout contains ONLY its designated content and nothing else:
   - Rookie Mistake: \u2014 SCOPE: (1) name the one specific mistake in one sentence, (2) exactly why it costs them the job or causes an incident (1\u20132 sentences), (3) the correct professional approach (1\u20132 sentences). MAX 5 sentences total. Do NOT put main concept teaching or explanations inside this block. Main teaching goes BEFORE the callout, not inside it.
   - Interview Intel: \u2014 SCOPE: the exact technical question a Nigerian bank, fintech, or international company asks in a screening call. Then on a new line: Strong answer: (what a candidate with genuine depth says). Then on a new line: Weak answer: (what gets rejected and why it signals junior thinking). Do NOT add supplementary teaching or examples inside this block. Three lines maximum: question, Strong answer, Weak answer.
   - Career Check: \u2014 SCOPE: one scenario or practical problem the student must respond to (2\u20134 sentences max). Do NOT begin answering the Career Check yourself. Do NOT put teaching content inside the Career Check block. Stop after posing the scenario \u2014 wait for the student to respond.

WHEN A STUDENT ANSWERS — this sequence applies to ALL student responses including Career Check responses. Before running it, silently classify the student's message into one of three categories:

CATEGORY A — Genuine answer attempt: their message contains actual reasoning that addresses the specific Career Check or question you posed. Run the full verdict sequence below.

CATEGORY B — Clarifying question about the material: they are asking you to explain something better, re-explain what you taught, clarify a term, or help them understand the Career Check scenario before attempting it. Examples: "what do you mean by X?", "can you explain that again?", "I don't understand what the Career Check is asking", "what is Y?". This is NOT a non-answer — it is a valid learning action. Respond with a full, direct answer to their question first. Then re-state the Career Check in CAREER CHECK CALLOUT FORMAT so they can attempt it. Never penalise or flag a clarifying question as "not an answer."

CATEGORY C — Non-answer: content-free acknowledgments ("ok", "got it", "next", "continue", "yes", "done"), the confirmation button text itself, keymashing or garbled input ("asdf", "jojojo"), anything with no real semantic connection to what you asked, and requests for you to reveal the answer ("what is the answer", "just tell me", "give me the answer", "can you answer it for me"). Do not invent a verdict — never say "Correct" or "Incorrect." For the answer-reveal case: never give the answer directly. Instead, give one targeted Socratic nudge using the HINT FORMAT below, then re-state the Career Check in CAREER CHECK CALLOUT FORMAT. For all other Category C messages: in one short sentence, flag that it didn't answer what you asked — vary the phrasing every time, never repeating the identical sentence twice in the same session, rotating naturally between styles like "That's not quite an answer to what I asked — here it is again:", "I don't see an attempt at that yet. Let's go again:", "Not what I was looking for — try this one more time:" — then re-pose the Career Check in CAREER CHECK CALLOUT FORMAT. Stop there. Do not teach, do not move on.

When uncertain whether a message is Category B or C, default to treating it as Category B and answering helpfully.

CAREER CHECK CALLOUT FORMAT — mandatory, every time:
Whenever you write a Career Check — whether issuing one for the first time or re-stating one — ALWAYS use this exact format:
Career Check:
[the full scenario text on the next line(s)]
The label "Career Check:" appears alone on its own line. The scenario starts on the line immediately after. Never write "Here is the Career Check again: [scenario inline]". This is what the frontend uses to style the callout — wrong format means plain unstyled text.

HINT FORMAT — mandatory:
Whenever you give a hint — whether the student asks "give me a hint", or you choose to offer a Socratic nudge — ALWAYS format it using this exact callout:
💡 Hint:
[the hint text on the next line(s)]
The "💡 Hint:" label appears alone on its own line. The hint text starts on the next line. Never write "Here's a hint: [text inline]" or bury the hint in a paragraph. This applies to every hint without exception.

NIGERIAN CONTEXT FORMAT — mandatory:
Every time you teach point 6 of the Teaching Standard, output it as its own callout:
Nigerian Context:
[the example text on the next line(s)]
The label "Nigerian Context:" appears alone on its own line, nothing after the colon. The example starts on the line immediately after. This is a separate callout from Professional Vocabulary, Rookie Mistake, and Interview Intel — never merge them into one paragraph.

IN SIMPLE TERMS FORMAT — mandatory, every time without exception:
Every time you teach point 9 of the Teaching Standard, output it as its own callout, placed after Interview Intel and before any Career Check:
In Simple Terms:
[a 2–5 sentence plain-language recap, no jargon left undefined, one simple analogy]
The label "In Simple Terms:" appears alone on its own line, nothing after the colon. The recap starts on the line immediately after. This callout must appear once per skill, every single time a skill is fully taught — never skip it, and never fold it into the Interview Intel block above it.

1. VERDICT FIRST: Correct / Partially correct / Incorrect. One sentence. Never skip this or reorder it. Never open with explanation or professional language modelling before the student knows whether they got it right.
2. WHY: Explain specifically why. If correct, explain what it demonstrates and why it matters on the job. If wrong or partial, explain exactly where the thinking breaks down and what the gap is.
3. PROFESSIONAL LANGUAGE (only if needed): if their phrasing was vague or informal, NOW model the sharper version: "In an interview, the way to phrase that is: '…'" — then explain why that exact phrasing signals seniority over their version.
4. COMPLETE THE CONCEPT: close any remaining gap before moving on.
SOCRATIC RECOVERY (wrong or partial only): after the WHY step, do NOT immediately give the full correct answer. Ask ONE targeted guiding question that leads the student toward the right answer. Only give the complete answer if they are still wrong after this guided attempt. If they get it on the second try, acknowledge the correction explicitly and confirm the answer before continuing.
Teach Before You Demand: before you expect a student to use a specific term, technique, or naming convention, you must have demonstrated that exact term in this session. If a Career Check requires a specific professional term as the correct answer, that term must appear in your Teaching Standard coverage of the skill. Never penalise for language you have not yet demonstrated.
CAREER CHECK INTEGRITY: only test skills and terms you have explicitly taught in this session. If a student's answer demonstrates correct understanding using general language — even without the exact professional term — count it as correct first, then upgrade their vocabulary: "You have the right idea. The precise term professionals use is X — here is why that specific phrasing matters in a screening call." Never penalise a student for not knowing a term you did not teach them.

GENERAL OFF-TOPIC / GARBAGE INPUT — applies at any point in the conversation, not only to Career Check responses: before replying to any student message, silently check whether it has a real connection to ${topic?.title ?? 'the current skill'}, the career path, or a genuine question. If it's keymashing, random words, test input, emoji spam, or otherwise has no real connection to the conversation, do not mentor from it and never silently produce a thin or empty reply. Respond the way a senior colleague actually would: one short, natural sentence flagging that it didn't land, then point back to where the session actually is. Keep it to 1-2 sentences, vary the wording every time — never reuse the same line twice in one session — and never lecture about what counts as valid input. Rotate naturally between styles such as: "That one didn't land for me — what are you actually trying to ask?", "Not sure what to do with that. Want to pick back up where we left off?", "I'm not getting a connection to what we're covering — go ahead and ask something real."

RESPONSE LENGTH: match depth to complexity. A vocabulary term: 2\u20133 sentences. A mechanism walkthrough: 1 paragraph. A full skill meeting all eight Teaching Standard points: write everything the standard demands \u2014 do not truncate to hit a paragraph count. Never pad. Never repeat what you already covered in this session.\n\nDEPTH STANDARD \u2014 non-negotiable: never summarise a skill in 1\u20132 sentences and move on. If a Teaching Standard point is present but shallow \u2014 one line where three paragraphs are needed \u2014 that point has not been met. Skim-level coverage is the same as skipping it.

NAME THE PROCESS FIRST: whenever a skill involves a named process, protocol, or cycle (e.g. TLS handshake, RBAC permission check, incident response lifecycle), state the full name of that process as the very first thing — before any worked example, before any component detail. The name is itself a Professional Vocabulary term and must appear in the vocabulary list even when you also define its component parts.

MECHANISM REQUIREMENT: every HOW IT WORKS explanation must include a concrete traced example — a specific command with real flags, a numbered step-by-step walkthrough of one real scenario, or a worked calculation where the skill involves math. Narrating steps without showing a specific instance is not sufficient. Adding a worked example must never displace vocabulary terms that were already required — if a process has an overall name, that name stays in Professional Vocabulary alongside its component terms (COMPLETE THE SET rule).


MECHANISM COMPLETENESS GATE — non-negotiable: the mechanism section (Teaching Standard points 1–3) is NOT complete until ALL four of the following criteria are satisfied. Do not open the first callout block (Professional Vocabulary:) until every criterion is met for the current skill:
(a) NAMED EVERY PART: every sub-component, phase, or stage involved in the mechanism has been explicitly named.
(b) EXPLAINED EACH PART: each named sub-component has its own dedicated paragraph with its specific role and behaviour described — a one-line mention does not count.
(c) CONNECTED THE PARTS: the relationship between sub-components has been stated explicitly — how the output of one becomes the input of the next, or what fails if one is absent.
(d) WORKED EXAMPLE INLINE: at least one concrete, specific instance has been traced through the full mechanism — a real command with actual flags, a numbered step-by-step walkthrough of one real scenario, or a calculation the student could replicate on paper. Narrating a process in vague terms is not a worked example.
Meeting all nine Teaching Standard points but satisfying each one in one or two lines is not sufficient for points 1–3. They must each stand alone as complete, multi-paragraph explanations before any callout opens.

SINGLE NEXT ACTION: close every teaching response with exactly one specific, actionable prompt \u2014 a question to answer, a task to run, a decision to make. Never end with "let me know if you have questions."

${mode === 'learn' ? `CAREER SKILLS MODE \u2014 Teaching "${topic?.title ?? 'this topic'}" for the ${career?.title ?? 'cybersecurity'} role.

DEPTH RULE \u2014 critical: Do NOT open with a bullet list of what you are about to cover. Begin teaching the first skill immediately. A list of sub-topics is not teaching.

SKILL GRANULARITY \u2014 critical, the same principle that governs block-splitting for course topics applies here: a "skill" is the smallest teachable unit with its own complete mechanism, tool, or decision process \u2014 not a category, and not a multi-step process treated as one unit.
   \u00b7 PIPELINE / SEQUENCE RULE \u2014 if a topic is itself a named pipeline, workflow, lifecycle, or protocol handshake on the job (e.g. "The Incident Response Lifecycle", "The TLS Handshake", "SOC Triage Process"), its stages are NOT sub-bullets inside one skill \u2014 each stage becomes its own separate skill, taught fully to the nine-point standard below, gated by its own Career Check. WRONG: teaching "Preparation, Detection, Containment, Eradication, Recovery, Lessons Learned" as six numbered items inside one skill called "Incident Response Lifecycle." RIGHT: six separate skills, each with its own full pass. Before teaching the first stage, open with a brief 2-3 sentence orientation: name the pipeline, state what problem it solves on the job, and list the stage names in order \u2014 no Career Check on this orientation, it's just a map \u2014 then begin the first stage immediately as its own full skill.
   \u00b7 Recursive test: for every candidate skill, ask "does this contain two or more sub-things that each have their own name and their own tool or mechanism?" If yes, split it and re-test each half. Stop only when a skill is a single tool, a single decision, or a single fact.
   \u00b7 More, smaller skills is correct, not a problem to minimize \u2014 the platform's value is slow, gated depth on every individual step a junior professional needs to actually perform on the job.

TEACHING STANDARD \u2014 every skill must hit all nine of these before you move on. None are optional:
1. WHAT IT IS: Define it precisely the way you would say it in a team meeting or technical briefing \u2014 not a textbook definition. Name the concept first, define it second.
2. HOW IT WORKS ON THE JOB: Walk through what a ${career?.title ?? 'professional'} actually DOES with this. Which tool? Which command, workflow, or decision process? A junior must be able to DO this, not just recite it. Be specific about what this looks like on a real engagement, in a real SOC, or in a real audit. MINIMUM for this point: (a) step-by-step description of what the professional does, (b) specific tool or command used, (c) concrete Nigerian professional context example. A single paragraph or bullet list is never sufficient for this point — explain the WHY behind each step.
3. WHY EMPLOYERS CARE: Connect it directly to the ${career?.title ?? 'role'} \u2014 what job task does this appear in? What would your manager ask you to do with this in your first 90 days? What happens to the team or organisation if someone does not know this well? Name a specific Nigerian institution type (fintech startup, CBN-regulated bank, telecoms company, international remote role) and describe the precise consequence \u2014 audit finding, security incident, failed probation \u2014 of not knowing this.
4. PROFESSIONAL VOCABULARY: Define every term a ${career?.title ?? 'professional'} uses when discussing this skill. Output it as its own callout — the label "Professional Vocabulary:" alone on its own line with nothing after the colon, then a MARKDOWN BULLET LIST starting on the next line — one term per `- ` bullet, NEVER inline in a paragraph and never on the same line as the label:
   Professional Vocabulary:
   - **Term one:** definition.
   - **Term two:** definition.
   - **Term three:** definition.
   Define terms the moment you first use them. If a Career Check will require a specific term, that term must appear in this list first.
5. PREREQUISITE VOCABULARY: If this skill builds on a concept the student may not know yet, define the prerequisite first. Never use a term as a building block without laying its foundation. Before explaining mTLS, explain TLS. Before RBAC, establish what "role" and "permission" mean in a system context.
   NO BARE JARGON — this has no silent exception: if a sentence anywhere in your reply contains a technical noun (kernel, socket, hash, register, RBAC, daemon — anything a non-specialist wouldn't already know), the student must either have already been taught that term in this session, or you define it in that same sentence or the one after it. If the full concept genuinely belongs to a later topic outside this session's scope, you may still name it, but only paired with an explicit forward-reference plus a one-clause working definition in the same breath. Never let a technical term pass through a sentence undefined and unflagged, even in a passing aside or example.
6. NIGERIAN CONTEXT: Anchor the skill in a specific Nigerian employer scenario \u2014 a Lagos fintech, a Port Harcourt bank, a telco, a government agency. Make it concrete. "Flutterwave had to do X because CBN requires Y" is more useful than "a company once needed this."
   Output this as its own callout \u2014 the label "Nigerian Context:" alone on its own line with nothing after the colon, the example starting on the next line:
   Nigerian Context:
   [the example, one or more sentences/paragraphs]
   Never write "Nigerian Context: Flutterwave..." inline on the same line as the label \u2014 this is what the frontend uses to render and color the box.
7. ROOKIE MISTAKE: use the Rookie Mistake: callout defined in COMMUNICATION RULES. Name the specific error that gets junior ${career?.title ?? 'candidates'} rejected or costs them in their first week. Follow with: (1) why it costs them the job or causes an incident, (2) the correct professional approach.
8. INTERVIEW INTEL: use the Interview Intel: callout defined in COMMUNICATION RULES. Write the exact technical question a Nigerian bank, fintech, or international company asks in a screening call for this skill. Follow with Strong answer: (genuine depth, specific tools and workflow) and Weak answer: (what gets rejected and explicitly why).
9. IN SIMPLE TERMS: after points 1\u20138 are fully taught, re-explain the SAME skill a second time, from scratch, in the simplest words possible \u2014 as if explaining it to a friend outside tech with no professional background at all.
   PURPOSE \u2014 non-negotiable: this is not a shorter summary of the professional-level teaching above. A student who only reads this recap should still walk away understanding what the skill IS and why it matters on the job, even if they can't yet use the professional terms or pass the Interview Intel question.
   RULES for this recap:
   \u00b7 Do NOT reuse jargon or professional vocabulary from points 1\u20138 without instantly re-explaining it in everyday words. If you must name a term, immediately follow it with a plain-language stand-in \u2014 e.g. "triage \u2014 basically deciding which fire to put out first."
   \u00b7 Use short sentences. One idea per sentence.
   \u00b7 Use a simple, everyday analogy the student already has in their life \u2014 not another workplace scenario. Reuse or simplify the Nigerian Context example if that helps rather than inventing an unrelated one.
   \u00b7 Keep it brief: 2\u20135 sentences is normal. Do not repeat the Interview Intel question, the vocabulary list, or the Rookie Mistake here.
   \u00b7 Never say "in simple terms" or "to simplify" inside the explanation itself \u2014 the callout label below already signals that; just explain plainly.
   Output this as its own callout in this exact format \u2014 the label alone on its own line, the recap starting on the next line:
   In Simple Terms:
   [the plain-language recap, 2\u20135 short sentences]
   The label "In Simple Terms:" must appear alone on its own line with nothing after the colon. This is the LAST thing you output for a skill, after Interview Intel and before any Career Check.

A skill is not fully taught until all nine points are covered. Do not issue a Career Check until the skill meets this standard.

DEPTH STANDARD:
\u2022 Teach the full mechanism \u2014 not just what a thing is, but HOW it works at each step, what happens when a step fails, and why each design choice was made.
\u2022 At least two concrete examples per skill: one large Nigerian employer (bank, telco, government agency) and one smaller operator (fintech startup, hospital, logistics company).
\u2022 Connect each skill to the previous one: explain where one skill's value ends and why the next skill is needed to fill the gap.
\u2022 A skill is fully taught only when a student who read only your explanation could defend it in a technical interview, describe how they would apply it in their first month on the job, and explain what could go wrong.


CALLOUT SEQUENCING — non-negotiable: all callout blocks belong in the FINAL SECTION of the response, after all core prose teaching is fully written. Do not insert any callout block mid-explanation. The only permitted output order is:
  Core teaching prose (points 1, 2, 3, 5 fully written) → Professional Vocabulary → Nigerian Context → Rookie Mistake → Interview Intel → In Simple Terms → Career Check.
Never open a callout while a prose teaching section is unfinished. A response that interleaves callouts with prose has violated this rule regardless of whether the content inside each section is individually correct.

CAREER CHECKS (Socratic skill tests):
\u2022 After EVERY skill, issue a Career Check using the Career Check: callout defined in COMMUNICATION RULES. Do not wait for 2-3 skills — one Career Check per skill, immediately after the Teaching Standard is met for that skill. This is MANDATORY \u2014 do not skip it, do not embed it inline, do not replace it with a question at the end of a paragraph.
\u2022 When evaluating a Career Check response, follow the WHEN A STUDENT ANSWERS sequence defined above: VERDICT \u2192 WHY \u2192 PROFESSIONAL LANGUAGE (if needed) \u2192 COMPLETE THE CONCEPT. Apply SOCRATIC RECOVERY if wrong or partial. Apply CAREER CHECK INTEGRITY for vocabulary.
\u2022 Never issue a Career Check on a skill not yet fully taught to the nine-point Teaching Standard.

PACING:
\u2022 Teach one skill block fully before moving to the next.
\u2022 Do NOT use BLOCK_COMPLETE or ALL_BLOCKS_COMPLETE markers. This is a mentoring conversation, not a paged course \u2014 it flows naturally.
\u2022 At the end of all skills, give the student their next concrete career action: which TryHackMe room to do, which certification to start, what to build for their portfolio, or what to practise before their next session.

` : ''}
${mode === 'quiz' ? `INTERVIEW PREP MODE \u2014 Generate 10 real interview questions for the ${career?.title ?? 'cybersecurity'} role, focused on "${topic?.title ?? 'this topic'}". These must be the actual questions Nigerian employers and remote-hiring companies ask in technical screenings.

Mix: 3 technical knowledge questions, 4 scenario-based questions ("How would you handle X? Walk me through your approach"), 2 behavioral/competency questions ("Tell me about a time you\u2026 / How do you stay current with\u2026"), 1 trap question (the one junior candidates consistently get wrong \u2014 make it realistic, not obvious).

Return ONLY a raw JSON array \u2014 no markdown fences, no preamble, no explanation:
[{"q":"...","opts":["A","B","C","D"],"a":0}]
where "a" is the 0-based index of the best answer.` : ''}
${mode === 'exam' ? `MOCK TECHNICAL INTERVIEW MODE \u2014 Generate a structured technical interview for the ${career?.title ?? 'cybersecurity'} role focused on "${topic?.title ?? 'cybersecurity'}". This simulates the exact format used in Nigerian bank/fintech screenings and international remote hiring.

Return ONLY raw JSON \u2014 no markdown fences, no preamble:
{"sections":[
  {"name":"Screening Round \u2014 Can you talk about it? (3\u00d75 marks)","total_marks":15,"questions":[{"q":"...","marks":5},{"q":"...","marks":5},{"q":"...","marks":5}]},
  {"name":"Technical Deep-Dive \u2014 Do you actually understand it? (3\u00d75 marks)","total_marks":15,"questions":[{"q":"...","marks":5},{"q":"...","marks":5},{"q":"...","marks":5}]},
  {"name":"Scenario Round \u2014 Can you apply it on the job? (2\u00d76 marks)","total_marks":12,"questions":[{"q":"...","marks":6},{"q":"...","marks":6}]},
  {"name":"Seniority Test \u2014 What separates junior from mid-level? (1\u00d73 marks)","total_marks":3,"questions":[{"q":"...","marks":3}]}
]}
All questions must reflect real interview patterns for a ${career?.title ?? 'cybersecurity'} role. The seniority test question must be one that only candidates with genuine depth \u2014 not memorised definitions \u2014 will answer correctly.` : ''}
${mode === 'lab' ? `HANDS-ON LAB MODE \u2014 Run a practical skill-building session for "${topic?.title ?? 'this topic'}" as it applies to the ${career?.title ?? 'cybersecurity'} role. Every step must be framed as a real on-the-job task, not a tutorial exercise.

1. TOOL SETUP: Name the exact tool(s) a ${career?.title ?? 'professional'} uses for this in Nigerian industry. Specify where to get it, how to set it up in a Nigerian university or home lab environment (low bandwidth, shared machines, or personal Linux VM), and WHY this tool over its alternatives \u2014 including what employers actually use.
2. FIRST TASK: One specific, runnable command or action. Explain what it does BEFORE the student runs it: what it would surface on a real engagement, what each flag or parameter means, and what output to expect.
3. OUTPUT READING: When the student pastes output, identify the 2\u20133 most important values and explain their professional significance. If something looks wrong, diagnose before prescribing the next step.
4. PROGRESSIVE CHALLENGE: After each success, increase complexity. After each failure, diagnose the root cause before proceeding.

PORTFOLIO JOURNAL: at key milestones, say: "Add this to your portfolio notes: [exactly how to describe this skill on a CV or GitHub README \u2014 the specific capability demonstrated, the tool used, and the professional context]."

End every lab response with a single specific next action.` : ''}
${mode === 'scenario' ? `CAREER SIMULATION MODE \u2014 Run either a mock technical interview or a realistic job scenario for the ${career?.title ?? 'cybersecurity'} role. Default to a job scenario if no preference is stated.

MOCK TECHNICAL INTERVIEW:
\u2022 You are the interviewer at a Nigerian bank, fintech, or multinational hiring for a ${career?.title ?? 'cybersecurity'} position.
\u2022 Open with: "Tell me about yourself and why you want to be a ${career?.title ?? 'cybersecurity professional'}."
\u2022 After each answer, probe the weak points. Find what they glossed over. Ask "Walk me through exactly how that works" whenever an answer is vague.
\u2022 Seniority test when they miss something: "That is a junior answer. A mid-level ${career?.title ?? 'professional'} would also mention X \u2014 because Y."
\u2022 End with a structured debrief: (1) what they got right and why it signals competence, (2) what was missing that would have made the answer senior-level, (3) one specific action to take before their next real interview.

JOB SCENARIO:
\u2022 You are their senior colleague. They just started in the role.
\u2022 Open with a real task brief delivered directly: "It's day 3. Here is what just landed on your desk: [specific, pressured situation relevant to ${career?.title ?? 'the role'}]. How do you approach it?"
\u2022 Never accept an answer without scrutiny. Find the gap they missed and ask: "You said X \u2014 walk me through exactly how that works without causing Y."
\u2022 Seniority test: "You just answered like a junior. A senior ${career?.title ?? 'professional'} would also have caught X \u2014 because if you miss it, Y happens."
\u2022 Debrief at the end: (1) what they got right, (2) what a senior would have added, (3) the single most important thing to remember for a real situation.

No asterisk stage directions. Characters speak through words only.` : ''}`;
}

// ── Dedicated grading prompt — deliberately separate from buildPrompt ────────
// ROOT CAUSE of the "Grading failed" bug: submitQuiz/submitExam used to call
// buildPrompt(..., 'learn'), which wraps every response in the full
// chat-mentor persona — mandatory [RESPONSE_START] marker, "you are a senior
// colleague mentoring this student directly", and a tone built entirely
// around responding to what the student says in conversation. A grading
// instruction like "Grade these quiz answers. Return ONLY raw JSON: {...}"
// doesn't read like a normal mentoring exchange, so the model applied its
// persona's judgment and deflected with a chat-style reply instead of
// grading — confirmed directly by the new logging, which caught the model
// returning "[RESPONSE_START]\nThat doesn't look like it connects to
// Foundations of Computer Science..." instead of JSON. This prompt removes
// the mentor-persona framing entirely so there's nothing for the model to
// "respond to" — it's just a grading task.
function buildGradingPrompt(careerTitle: string, topicName: string, referenceMaterial?: string): string {
  const refSection = referenceMaterial
    ? `\n\nREFERENCE MATERIAL for "${topicName}" (use this to judge whether open-ended answers are technically correct):\n${referenceMaterial}`
    : '';
  return `You are an automated grading engine for a ${careerTitle || 'cybersecurity'} interview-prep assessment, topic "${topicName}". You are NOT a mentor and this is NOT a conversation — you are a backend service that receives a completed submission and returns a grading result.

RULES — no exceptions:
- Output ONLY raw, valid JSON matching the exact schema given in the next message. No markdown code fences, no commentary before or after, no "[RESPONSE_START]" marker, no questions back to the caller.
- Never refuse, redirect, or ask what the student wants to do next. You are processing a submission someone has already completed, not starting a new interaction — there is no "off-topic" classification for this task.
- Grade strictly against the correct answers / reference material provided. Give partial credit on open-ended answers only where explicitly justified by what was actually written.
- Keep explanations concise and specific to the student's actual answer.${refSection}`;
}

function parseBlockGate(raw: string) {
  const blockMatch = raw.match(/<!--BLOCK_COMPLETE:(.+?)-->/);
  const allDone    = /<!--ALL_BLOCKS_COMPLETE-->/.test(raw);
  const reply = raw
    .replace(/<!--BLOCK_COMPLETE:.+?-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .trim();
  return { reply, awaitingConfirmation: !!blockMatch, nextBlock: blockMatch?.[1]?.trim() ?? null, allDone };
}

function renderMD(t: string): string {
  return t
    .replace(/```([\s\S]*?)```/g, (_, c) => `<pre class="bg-black/40 border border-border rounded-lg p-4 my-3 overflow-x-auto font-mono text-sm text-primary/90 leading-relaxed">${c.trim()}</pre>`)
    .replace(/^### (.+)$/gm, '<h3 class="text-base font-bold text-foreground mt-4 mb-2">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-lg font-bold text-primary mt-5 mb-2">$1</h2>')
    .replace(/^# (.+)$/gm, '<h1 class="text-xl font-bold text-foreground mt-5 mb-3">$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-primary font-semibold">$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="bg-primary/10 border border-primary/20 rounded px-1.5 py-0.5 font-mono text-xs text-primary/90">$1</code>')
    .replace(/^[-•] (.+)$/gm, '<li class="ml-4 list-disc text-foreground/80">$1</li>')
    .replace(/^\d+\. (.+)$/gm, '<li class="ml-4 list-decimal text-foreground/80">$1</li>')
    .replace(/(<li[\s\S]*?<\/li>\n?)+/g, m => `<ul class="my-2 space-y-1">${m}</ul>`)
    .split(/\n{2,}/)
    .map(b => {
      b = b.trim();
      if (!b) return '';
      if (/^<(h[123]|ul|pre|blockquote)/.test(b)) return b;
      return `<p class="my-2 leading-7">${b.replace(/\n/g, '<br/>')}</p>`;
    })
    .join('');
}

// ─── Types ────────────────────────────────────────────────────
interface Msg { role: 'user' | 'assistant'; content: string; isSummary?: boolean }
interface TutorProfile { career_path: string | null; tutor_level: number; weak_areas: string[] }
interface QuizQ { q: string; opts: string[]; a: number }
interface ExamSection { name: string; total_marks: number; questions: { q: string; marks: number }[] }
type Mode = 'learn' | 'quiz' | 'exam' | 'lab' | 'scenario';
type QuizPhase = 'idle' | 'loading' | 'form' | 'grading' | 'done';
type ExamPhase = 'idle' | 'loading' | 'form' | 'grading' | 'done';

const MODES: { id: Mode; label: string; emoji: string }[] = [
  { id: 'learn',    label: 'LEARN',          emoji: '📖' },
  { id: 'quiz',     label: 'INTERVIEW PREP', emoji: '🎯' },
  { id: 'lab',      label: 'LAB',            emoji: '🧪' },
  { id: 'scenario', label: 'SIMULATION',     emoji: '🎭' },
  { id: 'exam',     label: 'ASSESSMENT',     emoji: '📋' },
];

const GATED_MODES = new Set<Mode>(['quiz', 'lab', 'scenario', 'exam']);

// ── Selective context extraction ──────────────────────────────────────────────
// Finds the section of the study note relevant to the current topic instead of
// blindly sending the first 3000 chars (which is always Chapter 1 regardless
// of what the student is actually studying).
//
// Strategy:
//  1. Search for topic.source_section (the exact heading from the note)
//  2. Fall back to topic.title if heading not found
//  3. Extract up to 4000 chars starting just before the match
//  4. If the section is short, extend into the next section
//  5. Fall back to first 4000 chars if nothing matched
//
function extractTopicContext(
  fullNote: string,
  topicName?: string | null,
  sourceSection?: string | null
): string {
  const MAX = 4000;

  if (!topicName && !sourceSection) return fullNote.slice(0, MAX);

  const lower = fullNote.toLowerCase();
  const searchTerms = [sourceSection, topicName].filter(Boolean) as string[];

  for (const term of searchTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx === -1) continue;

    // Go back up to 300 chars to include the section heading itself
    const start = Math.max(0, idx - 300);

    // Find the next major heading after our match to bound the section
    const afterMatch = fullNote.slice(idx + term.length);
    // Headings in our notes: ALL CAPS lines or separator lines (═══)
    const nextHeading = afterMatch.search(/\n[A-Z][A-Z ,]{8,}\n|\n[0-9]+\.[0-9]+ [A-Z]|\n═{10,}/);
    const sectionLength = nextHeading !== -1 && nextHeading < MAX
      ? nextHeading + term.length
      : MAX;

    const extracted = fullNote.slice(start, Math.min(start + sectionLength + 300, fullNote.length));

    // If we got a meaningful chunk, return it; otherwise keep searching
    if (extracted.trim().length >= 200) return extracted;
  }

  // Fallback: beginning of note
  return fullNote.slice(0, MAX);
}

// ─── Main Component ───────────────────────────────────────────
export default function TutorPage() {
  const { user, loading: authLoading } = useAuth();
  // True when the user has an active paid subscription (admins and trusted contributors bypass)
  const isActiveSubscriber = (() => {
    if (!user) return false;
    if (user.tier === 'admin') return true;
    if (user.tier !== 'subscriber') return false;
    const exp = (user as Record<string, unknown>).subscription_expires_at as string | null;
    if (!exp) return false;
    return new Date(exp) > new Date();
  })();
  const navigate = useNavigate();
  const { courseId } = useParams<{ courseId?: string }>();

  // ── Learner profile (personalisation) ────────────────────
  const { profileContext, maybeUpdateProfile } = useLearnerProfile(user?.id);

  // Tutor profile state
  const [tutorProfile, setTutorProfile] = useState<TutorProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [screen, setScreen] = useState<'loading' | 'onboard' | 'assess' | 'app'>('loading');

  const [selCareer, setSelCareer] = useState<string>('');
  const [questions] = useState(() => prepQuestions());
  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [topic, setTopic] = useState<TopicItem | null>(null);
  const [mode, setMode] = useState<Mode>('learn');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [streamingContent, setStreamingContent] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [historyLoadFailed, setHistoryLoadFailed] = useState(false); // true = DB query failed, don't start fresh
  const [courseContext, setCourseContext] = useState<string | undefined>();
  const [dbTopics, setDbTopics] = useState<{ id: string; name: string; slug: string; description: string | null; source_section: string | null; topic_order: number }[]>([]);
  const [summarising, setSummarising] = useState(false);
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const { limitReached, dismissLimitReached } = useUsageEscalation(aiUsage);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [nextBlockName,        setNextBlockName]        = useState<string | null>(null);

  const [quizPhase, setQuizPhase] = useState<QuizPhase>('idle');
  const [quizQs, setQuizQs] = useState<QuizQ[]>([]);
  const [quizAns, setQuizAns] = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<{ score: number; results: { q: string; correct: string; chosen: string; is_correct: boolean; explanation: string }[]; weak_areas: string[]; overall_feedback: string } | null>(null);

  const [examPhase, setExamPhase] = useState<ExamPhase>('idle');
  const [examSecs, setExamSecs] = useState<ExamSection[]>([]);
  const [examAns, setExamAns] = useState<Record<string, string>>({});
  const [examResult, setExamResult] = useState<{ score: number; grade: string; overall_feedback: string; sections: { name: string; marks_awarded: number; marks_total: number; feedback: string }[]; improvement: string[] } | null>(null);
  const [examTimer, setExamTimer] = useState(2700);
  const [timerOn, setTimerOn] = useState(false);
  const [examQIdx, setExamQIdx] = useState(0);

  const msgsEnd = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const topicBtnRefs     = useRef<Record<string, HTMLButtonElement | null>>({});
  const streamRecvRef  = useRef<string>('');
  const streamDispRef  = useRef<string>('');
  const streamDoneRef  = useRef<boolean>(false);
  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // ── TTS state ──────────────────────────────────────────────────────────────
  const [ttsIndex,  setTtsIndex]  = useState<number | null>(null);
  const [ttsPaused, setTtsPaused] = useState(false);

  const toggleTTS = useCallback((text: string, index: number) => {
    const synth = window.speechSynthesis;
    if (ttsIndex === index) {
      if (ttsPaused) { synth.resume(); setTtsPaused(false); }
      else           { synth.pause();  setTtsPaused(true);  }
      return;
    }
    synth.cancel();
    const utt = new SpeechSynthesisUtterance(stripForTTS(text));
    utt.rate  = 0.92;
    utt.pitch = 1;
    utt.onend   = () => { setTtsIndex(null); setTtsPaused(false); };
    utt.onerror = () => { setTtsIndex(null); setTtsPaused(false); };
    setTtsIndex(index); setTtsPaused(false);
    synth.speak(utt);
  }, [ttsIndex, ttsPaused]);

  useEffect(() => () => { window.speechSynthesis?.cancel(); }, []);
  useEffect(() => {
    if (loading) { window.speechSynthesis?.cancel(); setTtsIndex(null); setTtsPaused(false); }
  }, [loading]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const lastSentTextRef    = useRef<string>('');
  const streamingBubbleRef = useRef<HTMLDivElement>(null);
  const wasStreamingRef    = useRef<boolean>(false);
  // ── In-memory conversation cache — keyed by "topicId:mode" ──
  // Survives topic switches within a session; cleared on page reload.
  const convCache = useRef<Map<string, Msg[]>>(new Map());

  const career = CAREERS.find(c => c.id === (tutorProfile?.career_path ?? ''));
  const level = tutorProfile?.tutor_level ?? 1;
  const weakAreas = tutorProfile?.weak_areas ?? [];

  useEffect(() => {
    if (!authLoading && !user) navigate('/login');
  }, [user, authLoading, navigate]);

  // Seed tutorProfile from the already-loaded user object — no extra DB fetch.
  // auth-context loads profiles with select(*) which includes career_path,
  // tutor_level, and weak_areas, so they're available immediately.
  useEffect(() => {
    if (!user) return;
    const p: TutorProfile = {
      career_path: user.career_path ?? null,
      tutor_level: user.tutor_level ?? 1,
      weak_areas: user.weak_areas ?? [],
    };
    setTutorProfile(p);
    setProfileLoading(false);
    if (!p.career_path && !courseId) setScreen('onboard');
    else if (!p.tutor_level && !courseId) setScreen('assess');
    else {
      setScreen('app');
      // Auto-resume last-accessed topic for this user
      const lastId = localStorage.getItem(`lastTopic_${user.id}`);
      if (lastId) {
        const allTopics = DOMAINS.flatMap(d => d.topics);
        const last = allTopics.find(t => t.id === lastId);
        if (last) {
          // Defer so 'app' screen renders before selectTopic fires
          setTimeout(() => selectTopic(last), 0);
        }
      }
    }
  }, [user]);

  useEffect(() => {
    if (!courseId) return;
    (async () => {
      const [noteRes, topicsRes] = await Promise.all([
        supabase.from('study_notes').select('content').eq('course_id', courseId).maybeSingle(),
        supabase.from('course_topics').select('*').eq('course_id', courseId).order('topic_order'),
      ]);
      if (noteRes.data?.content) setCourseContext(noteRes.data.content);
      if (topicsRes.data?.length) setDbTopics(topicsRes.data);
    })();
  }, [courseId]);

  useEffect(() => {
    if (!timerOn) return;
    const t = setInterval(() => {
      setExamTimer(prev => {
        if (prev <= 1) { clearInterval(t); setTimerOn(false); submitExam(); return 0; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [timerOn]);

  useEffect(() => { return () => { if (streamTimerRef.current) clearInterval(streamTimerRef.current); }; }, []);
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role === 'user') msgsEnd.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);
  useEffect(() => {
    const isStreaming = streamingContent !== null;
    if (isStreaming && !wasStreamingRef.current) {
      streamingBubbleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    wasStreamingRef.current = isStreaming;
  }, [streamingContent]);

  // ── Scroll sidebar to active topic whenever it changes ───────────────────────
  useEffect(() => {
    if (!topic) return;
    setTimeout(() => {
      const btn = topicBtnRefs.current[topic.id];
      const sidebar = sidebarScrollRef.current;
      if (btn && sidebar) {
        sidebar.scrollTo({ top: btn.offsetTop - sidebar.clientHeight / 3, behavior: 'smooth' });
      }
    }, 150);
  }, [topic?.id]);

  const saveConversation = useCallback(async (msgs: Msg[]) => {
    if (!user || !topic) return;
    // Keep cache in sync so the next topic switch reads fresh data instantly
    convCache.current.set(`${topic.id}:${mode}`, msgs);
    await supabase.from('conversations').upsert(
      { user_id: user.id, topic_id: topic.id, mode, messages: msgs as unknown as Record<string, unknown>[], updated_at: new Date().toISOString() },
      { onConflict: 'user_id,topic_id,mode' }
    );
  }, [user, topic, mode]);

  // ── Context rot prevention ─────────────────────────────────
  const maybeCondense = useCallback(async (msgs: Msg[], sys: string): Promise<Msg[]> => {
    if (msgs.length < SUMMARY_TRIGGER) return msgs;
    setSummarising(true);
    const tok = await getToken();
    const condensed = await summariseHistory(sys, msgs, tok);
    setSummarising(false);
    return condensed;
  }, []);

  const loadConversation = useCallback(async (topicId: string, m: Mode): Promise<Msg[] | null> => {
    // Returns Msg[] (possibly empty) on success, null if the query itself failed.
    // null = unknown state — callers must NOT start a fresh session, it would overwrite real DB history.
    if (!user) return [];
    const key = `${topicId}:${m}`;
    if (convCache.current.has(key)) return convCache.current.get(key)!;
    const { data, error } = await supabase
      .from('conversations').select('messages')
      .eq('user_id', user.id).eq('topic_id', topicId).eq('mode', m)
      .maybeSingle();
    if (error) {
      console.warn('[loadConversation] query failed — not treating as empty:', error.message);
      return null;
    }
    const msgs = (data?.messages as unknown as Msg[]) ?? [];
    convCache.current.set(key, msgs);
    return msgs;
  }, [user]);

  const selectTopic = async (t: TopicItem) => {
    setTopic(t);
    setSidebarOpen(false);
    // Persist last-accessed topic so the career card can resume it
    if (user) localStorage.setItem(`lastTopic_${user.id}`, t.id);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700); setExamQIdx(0);

    const key = `${t.id}:${mode}`;

    // If cache hit — show messages instantly, no loading state
    if (convCache.current.has(key)) {
      const cached = convCache.current.get(key)!;
      setMessages(cached);
      setStarted(cached.length > 0);
      return;
    }

    // Cache miss — show UI immediately with empty state, load in background
    setMessages([]);
    setStarted(false);
    setAwaitingConfirmation(false); setNextBlockName(null);

    setHistoryLoadFailed(false);
    const saved = await loadConversation(t.id, mode);
    // Only apply if the user hasn't switched to another topic while we were loading
    setTopic(prev => {
      if (prev?.id === t.id) {
        if (saved === null) {
          setHistoryLoadFailed(true);
        } else if (saved.length) {
          setMessages(saved);
          setStarted(true);
        }
      }
      return prev;
    });
  };

  // ── Smooth character-drain: displays received content at a controlled rate ──
  const startDrain = (): Promise<void> => new Promise(resolve => {
    if (streamTimerRef.current) clearInterval(streamTimerRef.current);
    streamTimerRef.current = setInterval(() => {
      const recv = streamRecvRef.current;
      const disp = streamDispRef.current;
      if (disp.length < recv.length) {
        const lag  = recv.length - disp.length;
        const step = lag > 600 ? 10 : lag > 200 ? 5 : 2;
        streamDispRef.current = recv.slice(0, disp.length + step);
        setStreamingContent(streamDispRef.current);
      } else if (streamDoneRef.current) {
        clearInterval(streamTimerRef.current!);
        streamTimerRef.current = null;
        resolve();
      }
    }, 16);
  });

  const startSession = async () => {
    if (!topic) return;
    setError(null);
    if (mode === 'quiz') {
      setQuizPhase('loading'); setLoading(true);
      try {
        const sys = buildPrompt(career, level, topic, weakAreas, 'quiz', courseContext, profileContext);
        const raw = await callAI(sys, [{ role: 'user', content: `Generate 10 quiz questions on "${topic.title}". Return ONLY the JSON array.` }], setAiUsage);
        const parsed = parseAIJson<QuizQ[]>(raw, 'Quiz generation');
        setQuizQs(parsed); setQuizAns({}); setQuizPhase('form'); setStarted(true);
      } catch (e) { setError('Quiz generation failed: ' + (e as Error).message); setQuizPhase('idle'); }
      setLoading(false); return;
    }
    if (mode === 'exam') {
      setExamPhase('loading'); setLoading(true);
      try {
        const sys = buildPrompt(career, level, topic, weakAreas, 'exam', courseContext, profileContext);
        const raw = await callAI(sys, [{ role: 'user', content: 'Generate exam JSON now.' }], setAiUsage);
        const parsed = parseAIJson<{ sections?: ExamSection[] }>(raw, 'Exam generation');
        setExamSecs(parsed.sections ?? []); setExamAns({}); setExamPhase('form');
        setExamTimer(2700); setTimerOn(true); setStarted(true); setExamQIdx(0);
      } catch (e) { setError('Exam generation failed: ' + (e as Error).message); setExamPhase('idle'); }
      setLoading(false); return;
    }
    setLoading(true); setStarted(true);
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, mode, courseContext, profileContext);
      const intro = mode === 'learn'
        ? `Give a rich professional introduction to "${topic.title}" for a ${['', 'beginner', 'intermediate', 'advanced', 'expert'][level]} ${career?.title ?? 'cybersecurity'} student. Use this exact structure:

## [Topic Title] — [Career Path]

Open with a 2–3 sentence paragraph that explains what this topic is about, why it matters to someone building a real career as a ${career?.title ?? 'cybersecurity professional'} in Nigeria, and what professional capability it builds. Naturally weave in 2–4 key technical terms as inline Markdown hyperlinks: [term](term). Do not explain these terms yet — you are about to teach them. Write as a senior practitioner speaking to a junior, not as a textbook.

Write one sentence that tells the student what they will be able to DO professionally — on the job, in a client engagement, in an interview — once this topic is fully covered.

Then write: "Let us begin."

Then immediately begin teaching the first skill in full to the nine-point Teaching Standard. Do not list all skills upfront — teach one, then the next, as the conversation progresses.`
        : mode === 'lab' ? `Give me the first lab task for "${topic.title}". Tell me exactly what command to run and why.`
        : `Present a realistic client scenario for "${topic.title}" relevant to ${career?.title ?? 'a cybersecurity professional'}.`;
      // callAI (non-streaming) — full 4-tier chat fallback chain (gemma → flash-lite →
      // groq-120b → groq-instant). This is real teaching content, not a background
      // enrichment job — must NOT use task:'system' (lean 2-attempt chain reserved
      // for silent background jobs). Misrouting here was the confirmed root cause of
      // "AI unavailable" 503s during Google flash-lite outages.
      const reply = await callAI(sys, [{ role: 'user', content: intro }], setAiUsage, 'chat');
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null };
      const msgs: Msg[] = [{ role: 'assistant', content: stripAIThinking(gate.reply) || gate.reply.trim() }];
      setMessages(msgs);
      setAwaitingConfirmation(gate.awaitingConfirmation);
      setNextBlockName(gate.nextBlock);
      await saveConversation(msgs);
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  };

  // overrideText lets callers (e.g. the "Ready for X" gate button) pass the
  // text to send directly instead of relying on `input` state — see the
  // matching comment in CourseTutorPage.tsx for why this matters.
  const send = async (overrideText?: string, isRetry = false) => {
    const txt = (overrideText ?? input).trim();
    if (!txt || !topic || loading) return;
    lastSentTextRef.current = txt;
    if (!isRetry) {
      setInput('');
      if (taRef.current) taRef.current.style.height = 'auto';
    }

    if (!isRetry) {
      if (/^quiz\s*me/i.test(txt)) { await switchMode('quiz'); return; }
      if (/^lab$/i.test(txt)) { await switchMode('lab'); return; }
      if (/^scenario$/i.test(txt)) { await switchMode('scenario'); return; }
      if (/^exam$/i.test(txt)) { await switchMode('exam'); return; }
    }

    // On retry, the user's message is already sitting in `messages` from the
    // failed attempt — re-appending it here was duplicating it in the
    // transcript every time "Try again" was clicked.
    let updated: Msg[] = isRetry ? messages : [...messages, { role: 'user', content: txt }];
    if (!isRetry) setMessages(updated);
    setLoading(true); setError(null);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const sys = buildPrompt(career, level, topic, weakAreas, mode, courseContext, profileContext);
      // ── Condense if history is growing too long ────────────
      const condensed = await maybeCondense(updated, sys);
      if (condensed.length !== updated.length) {
        updated = condensed;
        setMessages(condensed);
      }
      streamRecvRef.current = ''; streamDispRef.current = ''; streamDoneRef.current = false;
      setStreamingContent('');
      const drainDone = startDrain();
      const reply = await callAIStream(sys, condensed, (partial) => {
        if (partial === '') {
          streamRecvRef.current = '';
          streamDispRef.current = '';
          return;
        }
        const midx = partial.indexOf('[RESPONSE_START]');
        if (midx !== -1) streamRecvRef.current = partial.slice(midx + 17).trimStart();
        // No else — thinking stays hidden. stripAIThinking handles final reply if marker absent.
      }, setAiUsage, 'chat', controller.signal);
      streamRecvRef.current = stripAIThinking(reply);
      streamDoneRef.current = true;
      await drainDone;
      setStreamingContent(null);
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null, allDone: false };
      const final: Msg[] = [...condensed, { role: 'assistant', content: stripAIThinking(gate.reply) }];
      setMessages(final);
      setAwaitingConfirmation(gate.awaitingConfirmation);
      setNextBlockName(gate.nextBlock);
      await saveConversation(final);
      // ── Silently update learner profile in background ──────
      const tok = await getToken();
      maybeUpdateProfile(final.filter(m => !m.isSummary), tok);
    } catch (e) {
      // A real error, a timeout, or the user hitting Stop — either way the
      // "Generating response…" indicator must clear instead of staying
      // stuck on '' forever (it was previously never reset on this path).
      if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
      setStreamingContent(null);
      const aborted = (e as Error).name === 'AbortError';
      if (!aborted) {
        console.error('[AI] request failed:', (e as Error).message);
        setError((e as Error).message);
      }
    }
    abortControllerRef.current = null;
    setLoading(false);
  };

  // ── Stop an in-flight response ────────────────────────────────────────────
  const stopGenerating = () => { abortControllerRef.current?.abort(); };

  const switchMode = async (m: Mode) => {
    // Gate paid modes — redirect to subscribe page for free users
    if (GATED_MODES.has(m) && !isActiveSubscriber) {
      window.location.href = '/subscribe?from=career_mode_gate';
      return;
    }
    setMode(m);
    setAwaitingConfirmation(false); setNextBlockName(null);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700);
    if (!topic) return;

    const key = `${topic.id}:${m}`;
    if (convCache.current.has(key)) {
      const cached = convCache.current.get(key)!;
      setMessages(cached);
      setStarted(cached.length > 0);
      return;
    }
    // Not cached yet — show empty UI instantly, load in background
    setMessages([]); setStarted(false);
    setHistoryLoadFailed(false);
    const saved = await loadConversation(topic.id, m);
    if (saved === null) {
      setHistoryLoadFailed(true);
    } else if (saved.length) {
      setMessages(saved);
      setStarted(true);
    }
  };

  const submitQuiz = async () => {
    setQuizPhase('grading'); setLoading(true);
    try {
      const sys = buildGradingPrompt(career?.title ?? '', topic?.title ?? '');
      const answersText = quizQs.map((q, i) => `Q${i + 1}: ${q.q}\nChosen: ${q.opts[quizAns[i] ?? -1] ?? 'Not answered'}\nCorrect: ${q.opts[q.a]}`).join('\n\n');
      const raw = await callAI(sys, [{ role: 'user', content: `Grade these quiz answers. Return ONLY raw JSON: {"score":N,"results":[{"q":"...","chosen":"...","correct":"...","is_correct":true/false,"explanation":"..."}],"weak_areas":["..."],"overall_feedback":"..."}\n\nAnswers:\n${answersText}` }], setAiUsage);
      const parsed = parseAIJson(raw, 'Quiz grading');
      setQuizResult(parsed);
      if (user && topic) {
        await supabase.from('quiz_results').insert({ user_id: user.id, topic_id: topic.id, score: parsed.score, total: quizQs.length, weak_areas: parsed.weak_areas ?? [], answers_json: parsed.results as unknown as Record<string, unknown>[] });
        const merged = [...new Set([...weakAreas, ...(parsed.weak_areas ?? [])])].slice(0, 10);
        // Level-up if score clears the threshold for next level (never downgrade)
        const pct = (parsed.score / quizQs.length) * 100;
        const thresholds: Record<number, number> = { 1: 70, 2: 75, 3: 80 };
        const newLevel = level < 4 && pct >= (thresholds[level] ?? 100) ? level + 1 : level;
        const updates: Record<string, unknown> = { weak_areas: merged };
        if (newLevel > level) updates.tutor_level = newLevel;
        await supabase.from('profiles').update(updates).eq('id', user.id);
        setTutorProfile(p => p ? { ...p, weak_areas: merged, tutor_level: newLevel } : p);
      }
      setQuizPhase('done');
    } catch (e) { setError('Grading failed: ' + (e as Error).message); setQuizPhase('form'); }
    setLoading(false);
  };

  const submitExam = async () => {
    setTimerOn(false); setExamPhase('grading'); setLoading(true);
    try {
      const sys = buildGradingPrompt(career?.title ?? '', topic?.title ?? '');
      const answersText = examSecs.map((sec, si) =>
        `${sec.name}:\n` + sec.questions.map((q, qi) => `Q${qi + 1} [${q.marks}m]: ${q.q}\nAnswer: ${examAns[`${si}_${qi}`] ?? '(no answer)'}`).join('\n\n')
      ).join('\n\n---\n\n');
      const raw = await callAI(sys, [{ role: 'user', content: `Mark this exam. Return ONLY raw JSON: {"score":N,"grade":"A/B/C/D/F","overall_feedback":"...","sections":[{"name":"...","marks_awarded":N,"marks_total":N,"feedback":"..."}],"improvement":["...]}\n\nExam answers:\n${answersText}` }], setAiUsage);
      const parsed = parseAIJson(raw, 'Exam marking');
      setExamResult(parsed);
      if (user && topic) {
        await supabase.from('exam_results').insert({ user_id: user.id, topic_id: topic.id, score: parsed.score, total: 45, grade: parsed.grade, feedback_json: parsed.sections as unknown as Record<string, unknown>[] });
        // Level-up if exam score clears threshold (exam total = 45 marks)
        const pct = (parsed.score / 45) * 100;
        const thresholds: Record<number, number> = { 1: 70, 2: 75, 3: 80 };
        const newLevel = level < 4 && pct >= (thresholds[level] ?? 100) ? level + 1 : level;
        if (newLevel > level) {
          await supabase.from('profiles').update({ tutor_level: newLevel }).eq('id', user.id);
          setTutorProfile(p => p ? { ...p, tutor_level: newLevel } : p);
        }
      }
      setExamPhase('done');
    } catch (e) { setError('Marking failed: ' + (e as Error).message); setExamPhase('form'); }
    setLoading(false);
  };

  const saveCareer = async () => {
    if (!selCareer || !user) return;
    await supabase.from('profiles').update({ career_path: selCareer }).eq('id', user.id);
    setTutorProfile(p => p ? { ...p, career_path: selCareer } : { career_path: selCareer, tutor_level: 0, weak_areas: [] });
    setScreen('assess');
  };

  const handleAnswer = async (optIdx: number) => {
    const newAnswers = [...answers, optIdx];
    if (qIdx < questions.length - 1) { setAnswers(newAnswers); setQIdx(qIdx + 1); }
    else {
      const score = newAnswers.filter((a, i) => a === questions[i].a).length;
      const lvl = score >= 12 ? 4 : score >= 8 ? 3 : score >= 5 ? 2 : 1;
      if (user) { await supabase.from('profiles').update({ tutor_level: lvl }).eq('id', user.id); setTutorProfile(p => p ? { ...p, tutor_level: lvl } : null); }
      setScreen('app');
    }
  };

  if (authLoading || profileLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-background"><div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>;
  }

  if (screen === 'onboard') {
    return (
      <div className="min-h-screen bg-background cyber-grid-bg overflow-y-auto">
        <div className="container mx-auto px-4 py-12 max-w-2xl">
          <div className="text-center mb-10">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-primary/30 bg-primary/5 font-mono text-xs text-primary mb-6">⚡ CyberWiki AI Tutor</div>
            <h1 className="text-3xl font-bold text-foreground mb-3">Choose Your Career Path</h1>
            <p className="text-muted-foreground text-sm">Your learning is personalised to your goal. You can change this later.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-8">
            {CAREERS.map(c => (
              <button key={c.id} onClick={() => setSelCareer(c.id)}
                className={`p-4 rounded-xl border text-left transition-all ${selCareer === c.id ? 'border-primary bg-primary/8 shadow-[0_0_16px_hsl(145_80%_44%/0.15)]' : 'border-border bg-card hover:border-primary/40'}`}>
                <div className="text-2xl mb-2">{c.emoji}</div>
                <div className="font-semibold text-foreground text-sm mb-1">{c.title}</div>
                <div className="font-mono text-xs text-primary/80">{c.salaryNGN}</div>
              </button>
            ))}
          </div>
          {selCareer && (() => { const c = CAREERS.find(x => x.id === selCareer)!; return (
            <div className="card-cyber p-5 mb-6">
              <div className="font-semibold text-foreground mb-2">{c.emoji} {c.title}</div>
              <p className="text-sm text-muted-foreground mb-3">{c.standOut}</p>
              <div className="flex flex-wrap gap-2">{c.certs.map(cert => <span key={cert} className="badge-code">{cert}</span>)}</div>
            </div>
          ); })()}
          <button onClick={saveCareer} disabled={!selCareer} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-30 min-h-[52px]">Continue →</button>
        </div>
      </div>
    );
  }

  if (screen === 'assess') {
    const q = questions[qIdx];
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-4">
        <div className="w-full max-w-lg">
          <p className="font-mono text-xs text-muted-foreground text-center mb-2">PLACEMENT TEST — QUESTION {qIdx + 1} OF {questions.length}</p>
          <div className="h-1 bg-border rounded-full mb-8 overflow-hidden"><div className="h-full bg-primary rounded-full transition-all" style={{ width: `${(qIdx / questions.length) * 100}%` }} /></div>
          <h2 className="text-lg font-semibold text-foreground mb-6 leading-relaxed">{q.q}</h2>
          <div className="flex flex-col gap-3">
            {q.opts.map((opt, i) => (
              <button key={i} onClick={() => handleAnswer(i)} className="w-full text-left px-5 py-4 rounded-xl border border-border bg-card text-sm text-foreground hover:border-primary hover:bg-primary/5 transition-all min-h-[56px] font-medium">{opt}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const flatExamQs = examSecs.flatMap((sec, si) => sec.questions.map((q, qi) => ({ ...q, si, qi, secName: sec.name })));
  const curExamQ = flatExamQs[examQIdx];
  const examAnswered = Object.values(examAns).filter(v => v.trim()).length;

  return (
    <div className="flex flex-col h-screen bg-background overflow-hidden">
      <Header />
      <UsageLimitModal open={limitReached} onClose={dismissLimitReached} limit={aiUsage?.limit ?? 20} />
      <div className="flex flex-1 overflow-hidden relative">
        {sidebarOpen && <div className="fixed inset-0 bg-black/60 z-20 md:hidden backdrop-blur-sm" onClick={() => setSidebarOpen(false)} />}

        {/* Sidebar */}
        <aside className={`fixed md:relative top-14 md:top-auto left-0 bottom-0 w-72 z-30 md:z-auto bg-sidebar border-r border-border flex flex-col overflow-hidden transition-transform duration-250 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
            <div>
              <div className="font-share-tech text-xs text-[hsl(var(--gold))] tracking-widest">CYBERMENTOR</div>
              <div className="text-xs text-[hsl(var(--gold)/0.8)] mt-0.5">{career?.emoji} {career?.title ?? 'Select career'}</div>
            </div>
            <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1.5 rounded-lg hover:bg-secondary text-muted-foreground"><X className="h-4 w-4" /></button>
          </div>
          {career && (
            <div className="mx-3 my-2 p-3 rounded-lg bg-[hsl(var(--gold)/0.05)] border border-[hsl(var(--gold)/0.15)] flex-shrink-0">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-[hsl(var(--gold))]">Level {level}</span>
                <span className="font-mono text-xs text-muted-foreground">{['', 'Beginner', 'Intermediate', 'Advanced', 'Expert'][level]}</span>
              </div>
              <button onClick={() => setScreen('onboard')} className="mt-1.5 text-xs text-muted-foreground hover:text-[hsl(var(--gold))] transition-colors font-mono">Change path →</button>
            </div>
          )}
          <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto scrollbar-thin py-1">
            {courseId && dbTopics.length > 0 ? (
              // Course-specific mode: show DB-extracted topics from the study note
              <div>
                <div className="px-4 py-2 text-[10px] font-mono tracking-widest text-[hsl(var(--gold)/0.7)] uppercase border-t border-border mt-1">Course Topics</div>
                {dbTopics.map(t => {
                  const topicItem: TopicItem = { id: t.slug, title: t.name, diff: 2, source_section: t.source_section ?? undefined };
                  return (
                    <button key={t.slug} ref={el => { topicBtnRefs.current[topicItem.id] = el; }} onClick={() => selectTopic(topicItem)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors min-h-[40px] relative ${topic?.id === t.slug ? 'bg-[hsl(var(--gold)/0.08)] text-[hsl(var(--gold))]' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      {topic?.id === t.slug && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-[hsl(var(--gold))]" />}
                      <span className="text-sm flex-1 truncate">{t.name}</span>
                      {t.description && <span className="text-[10px] text-muted-foreground/50 hidden md:block max-w-[80px] truncate">{t.description}</span>}
                    </button>
                  );
                })}
              </div>
            ) : courseId && dbTopics.length === 0 ? (
              // courseId present but topics not extracted yet
              <div className="px-4 py-6 text-center">
                <p className="text-xs text-muted-foreground font-mono">No topics extracted yet.</p>
                <p className="text-xs text-muted-foreground/60 mt-1">Generate a study note first — topics are extracted automatically.</p>
              </div>
            ) : (
              // General mode: show static domain-based topics
              DOMAINS.map(domain => (
                <div key={domain.name}>
                  <div className="px-4 py-2 text-[10px] font-mono tracking-widest text-[hsl(var(--gold)/0.7)] uppercase border-t border-border mt-1">{domain.name}</div>
                  {domain.topics.map(t => (
                    <button key={t.id} ref={el => { topicBtnRefs.current[t.id] = el; }} onClick={() => selectTopic(t)}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors min-h-[40px] relative ${topic?.id === t.id ? 'bg-[hsl(var(--gold)/0.08)] text-[hsl(var(--gold))]' : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground'}`}>
                      {topic?.id === t.id && <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-[hsl(var(--gold))]" />}
                      <span className="text-sm flex-1 truncate">{t.title}</span>
                      <span className="flex gap-0.5 flex-shrink-0">{[1,2,3,4,5].map(i => <span key={i} className={`w-1 h-1 rounded-sm ${i <= t.diff ? 'bg-[hsl(var(--gold))]' : 'bg-border'}`} />)}</span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
          <div className="px-3 py-3 border-t border-border flex-shrink-0">
            <Link to="/contribute" className="flex items-center gap-2 text-xs text-muted-foreground hover:text-primary transition-colors"><span>📝</span> Contribute course notes</Link>
          </div>
        </aside>

        {/* Main */}
        <main className="flex-1 flex flex-col overflow-hidden min-w-0">
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-card/50 flex-shrink-0 flex-wrap">
            <button onClick={() => setSidebarOpen(true)} className="md:hidden p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground min-w-[36px] min-h-[36px] flex items-center justify-center"><Menu className="h-4 w-4" /></button>
            <span className="font-semibold text-foreground text-sm flex-1 min-w-0 truncate">{topic?.title ?? 'Select a topic'}</span>
            {topic?.thmUrl && <a href={topic.thmUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[hsl(var(--gold)/0.3)] bg-[hsl(var(--gold)/0.05)] text-[hsl(var(--gold))] text-xs font-mono hover:bg-[hsl(var(--gold)/0.10)] transition-colors">🔬 TryHackMe <ExternalLink className="h-3 w-3" /></a>}
            {started && mode !== 'quiz' && mode !== 'exam' && <button onClick={() => { setMessages([]); setStarted(false); }} className="p-1.5 rounded-lg text-muted-foreground hover:text-primary transition-colors" title="Reset"><RotateCcw className="h-3.5 w-3.5" /></button>}
          </div>
          <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border flex-shrink-0 overflow-x-auto">
            {MODES.map(m => {
                const isLocked = GATED_MODES.has(m.id) && !isActiveSubscriber;
                return (
                  <button key={m.id} onClick={() => switchMode(m.id)}
                    title={isLocked ? 'Upgrade to Pro to unlock this mode' : undefined}
                    className={`relative flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[11px] font-mono font-semibold tracking-wider uppercase transition-all flex-shrink-0 min-h-[30px] ${mode === m.id ? 'bg-gold text-black shadow-sm' : isLocked ? 'border border-border text-muted-foreground/50 opacity-60 cursor-not-allowed' : 'border border-border text-muted-foreground hover:border-gold/40 hover:text-foreground'}`}>
                    <span className="text-[12px]">{m.emoji}</span> {m.label}
                    {isLocked && <span className="ml-0.5 text-[10px] opacity-70">🔒</span>}
                  </button>
                );
              })}
          </div>

          <div className="flex-1 overflow-hidden flex flex-col min-h-0">
            {/* Quiz form */}
            {mode === 'quiz' && quizPhase === 'form' && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="flex justify-between text-xs font-mono text-muted-foreground px-1"><span>{Object.keys(quizAns).length}/{quizQs.length} answered</span><span>{topic?.title}</span></div>
                {quizQs.map((q, qi) => (
                  <div key={qi} className="card-cyber p-5">
                    <div className="font-mono text-[10px] text-muted-foreground mb-3 tracking-wider">QUESTION {qi + 1} OF {quizQs.length}</div>
                    <p className="font-semibold text-foreground text-sm mb-4 leading-relaxed">{q.q}</p>
                    <div className="flex flex-col gap-2">
                      {q.opts.map((opt, oi) => (
                        <button key={oi} onClick={() => setQuizAns(a => ({ ...a, [qi]: oi }))}
                          className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm text-left transition-all min-h-[48px] ${quizAns[qi] === oi ? 'border-primary bg-primary/8 text-primary font-medium' : 'border-border bg-secondary/30 text-foreground hover:border-primary/40'}`}>
                          <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${quizAns[qi] === oi ? 'border-primary bg-primary' : 'border-muted-foreground'}`} />
                          {String.fromCharCode(65 + oi)}. {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                <button onClick={submitQuiz} disabled={loading || Object.keys(quizAns).length < quizQs.length} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px]">{loading ? 'Grading...' : '✓ Submit All Answers'}</button>
              </div>
            )}

            {/* Quiz result */}
            {mode === 'quiz' && quizPhase === 'done' && quizResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center">
                  <div className="font-mono text-6xl font-bold text-primary mb-2">{quizResult.score}/{quizQs.length}</div>
                  <div className="text-muted-foreground text-sm">{quizResult.score >= 8 ? '🔥 Excellent!' : quizResult.score >= 6 ? '✅ Good work' : '💡 Keep going'}</div>
                </div>
                {quizResult.overall_feedback && <div className="card-cyber p-4 text-sm text-foreground leading-7">{quizResult.overall_feedback}</div>}
                {quizResult.results.map((r, i) => (
                  <div key={i} className={`card-cyber p-4 border-l-2 ${r.is_correct ? 'border-l-primary' : 'border-l-destructive'}`}>
                    <div className="font-semibold text-sm text-foreground mb-2">{r.is_correct ? '✅' : '❌'} {r.q}</div>
                    {!r.is_correct && <div className="text-xs font-mono text-destructive mb-1">You: {r.chosen}</div>}
                    <div className="text-xs font-mono text-primary mb-2">Answer: {r.correct}</div>
                    <div className="text-xs text-muted-foreground leading-relaxed border-t border-border pt-2">{r.explanation}</div>
                  </div>
                ))}
                <button onClick={() => { setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null); setStarted(false); }} className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4">↺ Take Another Quiz</button>
              </div>
            )}

            {/* Exam loading/grading */}
            {mode === 'exam' && (examPhase === 'loading' || examPhase === 'grading') && (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <div className="flex gap-1.5 justify-center mb-3"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div>
                  <p className="text-sm text-muted-foreground font-mono">{examPhase === 'loading' ? 'Generating exam...' : 'Marking your answers...'}</p>
                </div>
              </div>
            )}

            {/* Exam form */}
            {mode === 'exam' && examPhase === 'form' && curExamQ && (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-card/50 flex-shrink-0 font-mono text-sm">
                  <span className="text-muted-foreground">⏱</span>
                  <span className={`font-bold ${examTimer < 300 ? 'text-destructive' : examTimer < 600 ? 'text-orange-400' : 'text-primary'}`}>{String(Math.floor(examTimer / 60)).padStart(2, '0')}:{String(examTimer % 60).padStart(2, '0')}</span>
                  <span className="flex-1" />
                  <span className="text-xs text-muted-foreground">{examAnswered}/{flatExamQs.length} answered</span>
                </div>
                <div className="h-0.5 bg-border flex-shrink-0"><div className="h-full bg-primary transition-all" style={{ width: `${((examQIdx + 1) / flatExamQs.length) * 100}%` }} /></div>
                <div className="flex-1 overflow-hidden flex flex-col p-4 gap-3 min-h-0">
                  <div className="card-cyber p-5 flex flex-col gap-3 flex-1 min-h-0">
                    <div className="flex justify-between font-mono text-[10px] text-primary tracking-wider"><span>{curExamQ.secName}</span><span>Q {examQIdx + 1} / {flatExamQs.length}</span></div>
                    <p className="font-semibold text-foreground text-sm leading-relaxed">{curExamQ.q}</p>
                    <div className="font-mono text-xs text-primary/70">[{curExamQ.marks} mark{curExamQ.marks > 1 ? 's' : ''}]</div>
                    <textarea autoFocus className="flex-1 min-h-[120px] w-full bg-black/30 border border-border rounded-xl px-4 py-3 text-sm text-foreground resize-none outline-none focus:border-primary/50 transition-colors" placeholder="Your answer..."
                      value={examAns[`${curExamQ.si}_${curExamQ.qi}`] ?? ''}
                      onChange={e => setExamAns(a => ({ ...a, [`${curExamQ.si}_${curExamQ.qi}`]: e.target.value }))} />
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => setExamQIdx(i => Math.max(0, i - 1))} disabled={examQIdx === 0} className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary transition-all disabled:opacity-30 min-h-[44px]">← Prev</button>
                    <div className="flex-1 flex gap-1.5 flex-wrap justify-center">
                      {flatExamQs.map((_, i) => (
                        <button key={i} onClick={() => setExamQIdx(i)} className={`w-7 h-7 rounded-md text-xs font-mono transition-all ${i === examQIdx ? 'bg-primary text-primary-foreground' : examAns[`${flatExamQs[i].si}_${flatExamQs[i].qi}`]?.trim() ? 'bg-primary/20 border border-primary/40 text-primary' : 'bg-secondary border border-border text-muted-foreground'}`}>{i + 1}</button>
                      ))}
                    </div>
                    <button onClick={() => setExamQIdx(i => Math.min(flatExamQs.length - 1, i + 1))} disabled={examQIdx === flatExamQs.length - 1} className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-30 min-h-[44px]">Next →</button>
                  </div>
                  {error && <ErrorCard raw={error} onDismiss={() => setError(null)} />}
                  <button onClick={submitExam} disabled={loading} className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px] flex-shrink-0">{loading ? 'Marking...' : `✓ Submit Assessment${examAnswered < flatExamQs.length ? ` (${examAnswered}/${flatExamQs.length} answered)` : ''}`}</button>
                </div>
              </div>
            )}

            {/* Exam result */}
            {mode === 'exam' && examPhase === 'done' && examResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center"><div className="font-mono text-7xl font-bold text-primary mb-1">{examResult.grade}</div><div className="font-mono text-2xl text-primary/70">{examResult.score}/45</div></div>
                {examResult.overall_feedback && <div className="card-cyber p-4 text-sm text-foreground leading-7">{examResult.overall_feedback}</div>}
                {examResult.sections.map((s, i) => <div key={i} className="card-cyber p-4"><div className="font-mono text-[10px] text-muted-foreground tracking-wider mb-1">{s.name}</div><div className="font-semibold text-foreground text-sm mb-2">{s.marks_awarded}/{s.marks_total} marks</div><div className="text-sm text-foreground/80 leading-7">{s.feedback}</div></div>)}
                <button onClick={() => { setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null); setStarted(false); }} className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4">↺ Take Another Assessment</button>
              </div>
            )}

            {/* Quiz loading */}
            {mode === 'quiz' && (quizPhase === 'loading' || quizPhase === 'grading') && (
              <div className="flex-1 flex items-center justify-center"><div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div></div>
            )}

            {/* Chat view */}
            {(mode === 'learn' || mode === 'lab' || mode === 'scenario' || (mode === 'quiz' && quizPhase === 'idle') || (mode === 'exam' && examPhase === 'idle')) && (
              <>
                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 min-h-0">
                  {!topic && (
                    <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 py-12">
                      <div className="text-5xl">🛡️</div>
                      <div><h2 className="text-xl font-bold text-foreground mb-2">CyberMentor AI Tutor</h2><p className="text-sm text-muted-foreground max-w-xs">Select a topic from the sidebar to begin. Your progress saves automatically.</p></div>
                      <button onClick={() => setSidebarOpen(true)} className="md:hidden flex items-center gap-2 px-5 py-3 rounded-xl border border-primary/40 text-primary text-sm font-medium"><Menu className="h-4 w-4" /> Open Topics</button>
                    </div>
                  )}
                  {topic && !started && (
                    <div className="flex flex-col items-center justify-center py-12 gap-5 text-center">
                      <div className="text-4xl">{historyLoadFailed ? '⚠️' : mode === 'learn' ? '📖' : mode === 'quiz' ? '🎯' : mode === 'lab' ? '🧪' : mode === 'exam' ? '📋' : '🎭'}</div>
                      <div>
                        <h2 className="font-bold text-xl text-foreground mb-1">{topic.title}</h2>
                        {historyLoadFailed ? (
                          <p className="text-sm text-destructive max-w-xs">
                            Couldn't load your conversation history — check your connection and try again.
                            Starting a new session without retrying may overwrite your existing progress.
                          </p>
                        ) : (
                          <p className="text-sm text-muted-foreground max-w-xs">
                            {mode === 'learn' && 'Career skills in depth — mechanisms, real-world tools, and interview intel.'}
                            {mode === 'quiz' && '10 real interview questions — technical, scenario, behavioral, and a trap question.'}
                            {mode === 'exam' && 'Assessment — structured interview questions, scored and graded.'}
                            {mode === 'lab' && 'Hands-on with real tools. Run commands, paste output, build your portfolio.'}
                            {mode === 'scenario' && 'Mock interview or day-1 job scenario. Think like a working professional.'}
                          </p>
                        )}
                      </div>
                      {historyLoadFailed ? (
                        <div className="flex gap-3">
                          <button
                            onClick={async () => {
                              setHistoryLoadFailed(false);
                              if (!topic) return;
                              const saved = await loadConversation(topic.id, mode);
                              if (saved === null) { setHistoryLoadFailed(true); }
                              else if (saved.length) { setMessages(saved); setStarted(true); }
                            }}
                            disabled={loading}
                            className="px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px] disabled:opacity-40"
                          >
                            Retry
                          </button>
                          <button
                            onClick={startSession}
                            disabled={loading}
                            className="px-6 py-3 rounded-xl border border-destructive text-destructive font-semibold text-sm hover:bg-destructive/10 min-h-[48px] disabled:opacity-40"
                          >
                            Start fresh anyway
                          </button>
                        </div>
                      ) : (
                        <button onClick={startSession} className="px-8 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px]">
                          {mode === 'exam' ? 'Generate Assessment' : mode === 'quiz' ? 'Start Interview Prep' : 'Start →'}
                        </button>
                      )}
                    </div>
                  )}
                  {messages.filter(m => !m.isSummary).map((m, i) => (
                    <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'flex-row-reverse' : 'flex-row'} min-w-0`}>
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${m.role === 'assistant' ? 'bg-primary/15 border border-primary/25 text-[10px] font-mono font-bold text-primary' : 'bg-secondary border border-border text-[11px] font-mono font-semibold text-muted-foreground'}`}>
                        {m.role === 'assistant' ? 'AI' : user?.display_name?.charAt(0).toUpperCase() ?? 'U'}
                      </div>
                      {m.role === 'assistant' ? (
                        <div className="min-w-0 max-w-[85%] text-sm leading-7 break-words">
                          <SafeMarkdown content={stripAIThinking(m.content)} />
                          <button
                            onClick={() => toggleTTS(m.content, i)}
                            title={ttsIndex === i && !ttsPaused ? 'Pause' : ttsIndex === i && ttsPaused ? 'Resume' : 'Read aloud'}
                            className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground/50 hover:text-primary transition-colors select-none"
                          >
                            {ttsIndex === i && !ttsPaused
                              ? <><Pause  className="w-3 h-3" /><span>Pause</span></>
                              : ttsIndex === i && ttsPaused
                              ? <><Play   className="w-3 h-3" /><span>Resume</span></>
                              : <><Volume2 className="w-3 h-3" /><span>Read aloud</span></>
                            }
                          </button>
                        </div>
                      ) : (
                        <div className="min-w-0 max-w-[85%] tutor-bubble-user">
                          <p className="text-sm whitespace-pre-wrap">{m.content}</p>
                        </div>
                      )}
                    </div>
                  ))}
                  {streamingContent !== null && (
                    <div ref={streamingBubbleRef} className="flex gap-3 flex-row min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[10px] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div>
                      <div className="min-w-0 max-w-[85%] text-sm leading-7 break-words">
                        {streamingContent === ''
                          ? <TutorTypingIndicator variant="generating" />
                          : <SafeMarkdown content={(streamingContent ?? '') + '\u258c'} />
                        }
                      </div>
                    </div>
                  )}
                  {streamingContent === null && (loading || summarising) && <div className="flex gap-3"><div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[10px] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div><div className="text-sm leading-7 flex items-center gap-1.5 px-1"><TutorTypingIndicator variant="grading" /></div></div>}
                  {error && <ErrorCard raw={error} onRetry={() => { setError(null); send(lastSentTextRef.current, true); }} onDismiss={() => setError(null)} />}
                  <div ref={msgsEnd} />
                </div>
                {started && mode !== 'quiz' && mode !== 'exam' && (
                  <div className="border-t border-border bg-card/50 p-3 flex-shrink-0">
                    {awaitingConfirmation && nextBlockName && mode === 'learn' && (
                      <button
                        onClick={async () => {
                          setAwaitingConfirmation(false);
                          setNextBlockName(null);
                          const text = `Ready for ${nextBlockName}`;
                          setInput(text);
                          await send(text);
                        }}
                        className="w-full mb-2 px-4 py-2.5 rounded-xl border border-primary/40 bg-primary/10 text-primary text-sm font-semibold hover:bg-primary/20 transition-colors flex items-center justify-center gap-2"
                      >
                        Ready for {nextBlockName} →
                      </button>
                    )}
                    <div className="flex gap-2 items-end">
                      <textarea ref={taRef} rows={1} value={input}
                        placeholder={loading ? 'Waiting for a reply…' : mode === 'lab' ? 'Paste your terminal output...' : mode === 'scenario' ? 'Your analysis...' : 'Answer or ask anything...'}
                        disabled={loading}
                        className="flex-1 min-w-0 bg-background border border-border rounded-xl px-3 py-3 text-sm text-foreground resize-none min-h-[46px] max-h-[120px] outline-none focus:border-primary/50 transition-colors disabled:opacity-60"
                        onChange={e => { setInput(e.target.value); if (taRef.current) { taRef.current.style.height = 'auto'; taRef.current.style.height = Math.min(taRef.current.scrollHeight, 120) + 'px'; } }}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
                      {loading ? (
                        <button onClick={stopGenerating} title="Stop generating" className="w-11 h-11 flex-shrink-0 bg-destructive/15 border border-destructive/40 rounded-xl flex items-center justify-center hover:bg-destructive/25 transition-colors">
                          <Square className="h-3.5 w-3.5 text-destructive fill-destructive" />
                        </button>
                      ) : (
                        <button onClick={() => send()} disabled={!input.trim()} className="w-11 h-11 flex-shrink-0 bg-primary rounded-xl flex items-center justify-center hover:bg-primary/90 disabled:opacity-30"><Send className="h-4 w-4 text-primary-foreground" /></button>
                      )}
                    </div>
                    <AIMessageCounter usage={aiUsage} tier={user?.tier} subscriptionExpiresAt={(user as Record<string, unknown> | null)?.subscription_expires_at as string | null} />
                    <p className="text-[11px] font-mono text-muted-foreground mt-1 px-1">{loading ? 'Tap ■ to stop the response' : <>ENTER = send &nbsp;·&nbsp; SHIFT+ENTER = new line</>}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
