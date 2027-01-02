// src/pages/CourseTutorPage.tsx
// Full mode system: learn, quiz, exam, lab, scenario
// Auto-expands the course from URL param (:id) on first load
// Conversations keyed by topic_id + mode (course-learn, course-quiz, etc.)

import { fetchMemoryContext, trackQuiz } from '@/lib/conceptMemory';
import { earlierTopicMemory, forgetChat, memoryBlock, recentWindow, rememberOlder } from '@/lib/chatMemory';
import ChatThreads from '@/components/ChatThreads';
import SectionQuiz from '@/components/SectionQuiz';
import { extractJson } from '@/lib/aiJson';
import { callJsonV2 } from '@/lib/tutorV2';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import {
  Menu, X, Send, RotateCcw, BookOpen, Square,
  ChevronRight, Brain, Loader2, AlertCircle, RefreshCw, WifiOff,
  Volume2, Pause, Play,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import TutorTypingIndicator from '@/components/TutorTypingIndicator';
import { useCourses } from '@/lib/courses-context';
import { supabase } from '@/integrations/supabase/client';
import Header from '@/components/Header';
import SafeMarkdown from '@/components/SafeMarkdown';
import AIMessageCounter, { type AIUsage } from '@/components/AIMessageCounter';
import { useUsageEscalation } from '@/hooks/useUsageEscalation';
import UsageLimitModal from '@/components/UsageLimitModal';
import { useLearnerProfile } from '@/lib/learner-profile';
import { renderStudentProfile, renderStructuredStudentProfile, queueStudentMemoryUpdate, studentMemoryRequestUserId, useStudentMemory } from '@/lib/studentMemory';
import { log } from '@/lib/logger';
import { AI_V2, STRUCTURED_PROMPTS } from '@/lib/featureFlags';
import { TUTOR_V2_URL, fetchCardContext, fetchTopicOutline, fetchLessonBlockContext, fetchApprovedSectionedCard, fetchApprovedSection } from '@/lib/tutorV2';
import { buildTopicIntro, orientationOverride, resolveLessonMaterial } from '@/lib/lessonCardContext';
import { buildCourseTutorPriority, buildTutorV2RequestPayload } from '@/lib/tutorV2Payload';
import { parseSseDataLine, splitSseLines } from '@/lib/sse';
import { buildCheckRegenerationInstruction, buildFinishedBlockInstruction, buildLessonInstruction, buildSupplementaryTeachingCardPrompt, selectLessonPrompt } from '@/lib/ai/prompts';
import { buildStructuredStagePrompt } from '@/lib/ai/prompts/structured';
import { buildSectionedLessonState, buildSectionReteachState, finishSectionReteach, formatApprovedSectionsMaterial, renderStoredOverview, shouldAppendUnderstandingPrompt, stripClosingQuestion, stripSectionedLogicCheck, stripTrailingButtonPrompt, validateSectionedTeachingReply } from '@/lib/sectionedLesson';
import { isActualTutorSafetyBlock } from '@/lib/ai/tutorSafety';
import { isTutorReplyStale, splitTutorReplyBody } from '@/lib/tutorReply';
import { LOGIC_CHECKS_PER_BLOCK, continueLesson, createLessonFlow, canContinueLesson, hasReusableLessonPlan, isTruncatedByFinishReason, normalizeLessonPlan, resolveCheck, restoreLessonFlow, setCheckQuestion, splitCheckReply, stripNextBlockLeak, stripLeadingVerdictBlock, stripUnderstandingPrompt, taughtMaterialForBlock, untaughtTerms, finalizeModelHistory, setPendingLessonAction, clearPendingLessonAction, dedupeActionMessages, stableLessonId, resolveTopicBlocks, buildAdaptiveLessonPlannerContext, isBlockedByPendingAction, SAVED_ACTION_MESSAGE, SECTION_GONE_MESSAGE, STUDENT_FACING_MESSAGES, type LessonFlowState } from '@/lib/lessonFlow';

// ── Friendly error mapping ────────────────────────────────────────────────────
function friendlyError(raw: string): { title: string; message: string; canRetry: boolean } {
  const m = raw.toLowerCase();

  if (STUDENT_FACING_MESSAGES.includes(raw))
    return { title: 'One thing first', message: raw, canRetry: false };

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
  if (isActualTutorSafetyBlock(raw))
    return { title: 'Message blocked', message: "Your message was blocked by the AI safety filter. Try rephrasing it.", canRetry: false };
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
  if (m.includes('rag') || m.includes('embed') || m.includes('search'))
    return { title: 'Study notes unavailable', message: "Couldn't load the relevant study material. The AI will still respond from its training.", canRetry: true };
  if (m.includes('supabase') || m.includes('database') || m.includes('postgrest'))
    return { title: 'Save failed', message: "Your response couldn't be saved. Try again — your session is still active.", canRetry: true };
  if (m.includes('undefined') || m.includes('null'))
    return { title: 'Unexpected response', message: "Got an unexpected response from the AI. Try again.", canRetry: true };

  // ── Fallthrough ────────────────────────────────────────────────────────────
  return { title: 'Something went wrong', message: "An unexpected error occurred. Try again or contact support if it keeps happening.", canRetry: true };
}

// ── Error card component ──────────────────────────────────────────────────────
function ErrorCard({ raw, onRetry, onDismiss }: { raw: string; onRetry?: () => void; onDismiss: () => void }) {
  const { title, message, canRetry } = friendlyError(raw);
  const m = raw.toLowerCase();
  const isNetwork = m.includes('networkerror') || m.includes('failed to fetch') || m.includes('load failed');
  // These failure modes never reach incrementRateLimit on the backend, so the
  // student was genuinely not charged. Show that explicitly so they know.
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

// ─── AI config ────────────────────────────────────────────────────────────────
const PROXY          = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/gemini-proxy`;
const RAG_SEARCH_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/rag-search`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
const HISTORY_LIMIT   = 24;
const SUMMARY_TRIGGER = 20;

// ─── Types ────────────────────────────────────────────────────────────────────
type Mode = 'learn' | 'quiz' | 'exam' | 'lab' | 'scenario';
type QuizPhase  = 'idle' | 'loading' | 'form' | 'grading' | 'done';
type ExamPhase  = 'idle' | 'loading' | 'form' | 'grading' | 'done';
interface Msg       { role: 'user' | 'assistant'; content: string; isSummary?: boolean; isLogicCheck?: boolean; isInternal?: boolean; verdict?: 'correct' | 'partial' | 'incorrect'; actionId?: string }

// ── Block gate parser ─────────────────────────────────────────────────────────
// The AI appends a hidden HTML comment marker when it finishes a block.
// Frontend strips it from displayed text and shows a gate button instead.
function parseBlockGate(raw: string) {
  const blockMatch = raw.match(/<!--BLOCK_COMPLETE:(.+?)-->/);
  const allDone    = /<!--ALL_BLOCKS_COMPLETE-->/.test(raw);
  const reply = raw
    .replace(/<!--BLOCK_COMPLETE:.+?-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .trim();

  // Defense-in-depth: per the system prompt, the marker may only appear once
  // a Logic Check has been fully answered. If this same message still
  // contains a fresh "Logic Check:" label, the model violated that rule —
  // treat the marker as invalid rather than letting the student skip past
  // an unanswered check via the confirmation button.
  if (/(^|\n)\s*logic check:/i.test(reply)) {
    return { reply, awaitingConfirmation: false, nextBlock: null, allDone: false };
  }

  return { reply, awaitingConfirmation: !!blockMatch, nextBlock: blockMatch?.[1]?.trim() ?? null, allDone };
}
interface CourseTopic { id: string; name: string; slug: string; description: string | null; topic_order: number }
interface QuizQ     { q: string; opts: string[]; a: number }
interface QuizResult {
  score: number;
  results: { q: string; chosen: string; correct: string; is_correct: boolean; explanation: string }[];
  weak_areas: string[];
  overall_feedback: string;
}
interface ExamSection { name: string; total_marks: number; questions: { q: string; marks: number }[] }
interface ExamResult  {
  score: number; grade: string; overall_feedback: string;
  sections: { name: string; marks_awarded: number; marks_total: number; feedback: string }[];
  improvement: string[];
}

const MODES: { id: Mode; label: string; emoji: string }[] = [
  { id: 'learn',    label: 'LEARN',    emoji: '📖' },
  { id: 'quiz',     label: 'QUIZ',     emoji: '❓' },
  { id: 'lab',      label: 'LAB',      emoji: '🧪' },
  { id: 'scenario', label: 'SCENARIO', emoji: '🏢' },
  { id: 'exam',     label: 'EXAM',     emoji: '📝' },
];

// Modes that require an active subscription
const GATED_MODES = new Set<Mode>(['quiz', 'lab', 'scenario', 'exam']);

// ─── Helpers ──────────────────────────────────────────────────────────────────
async function getToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  let session = data.session;
  // If there's no session, or the access token is already expired or about
  // to expire in the next 30s, refresh proactively before using it. A long
  // study session (an hour+ of continuous learn/quiz/exam use) routinely
  // outlives the access token's lifetime — without this, a student who never
  // signed out gets a confusing "Not signed in" error the moment the edge
  // function correctly rejects a stale bearer token with 401.
  const expiringSoon = session?.expires_at != null && session.expires_at * 1000 - Date.now() < 30_000;
  if (!session || expiringSoon) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session) session = refreshed.session;
  }
  return session?.access_token ?? '';
}

async function callAI(
  sys: string,
  history: Msg[],
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
): Promise<string> {
  const tok  = await getToken();
  const safe = history.length > HISTORY_LIMIT ? history.slice(-HISTORY_LIMIT) : history;
  const body: Record<string, unknown> = {
    model             : 'gemma-4-31b-it',
    system_instruction: { parts: [{ text: sys }] },
    contents          : safe.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig  : { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
  };
  if (task === 'system') body.task = 'system';
  const doFetch = (bearer: string) => fetch(PROXY, {
    method : 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${bearer}` },
    body   : JSON.stringify(body),
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    // Token may have gone stale between getToken() and this request landing
    // — refresh once and retry before telling a signed-in student they're
    // signed out.
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) res = await doFetch(refreshed.session.access_token);
  }
  if (!res.ok) throw new Error(`Proxy ${res.status}`);
  const d = await res.json();
  if (d.error) throw new Error(d.error.message);
  if (d.usage && onUsage) onUsage(d.usage as AIUsage);
  return d.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

async function callAIStreamCore(
  sys: string,
  history: Msg[],
  onChunk: (partial: string) => void,
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
  signal?: AbortSignal,
  startTier: number = 1,  // which proxy tier to start from (1–5); >1 on client-side reconnect
  engine: 'v2' | 'legacy' = 'legacy',
  extras?: V2Extras,
): Promise<string> {
  const tok  = await getToken();
  const safe = history.length > HISTORY_LIMIT ? history.slice(-HISTORY_LIMIT) : history;
  const payload = JSON.stringify(engine === 'v2'
    ? buildTutorV2RequestPayload(sys, safe, extras?.v2, extras?.followup, startTier)
    : {
        ...(task === 'system' ? { task: 'system' } : {}),
        stream: true,
        startTier,
        model: 'gemma-4-31b-it',
        system_instruction: { parts: [{ text: sys }] },
        contents: safe.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: 32768, temperature: 0.4, topP: 0.95 },
      });
  const doFetch = (bearer: string) => fetch(engine === 'v2' ? TUTOR_V2_URL : PROXY, {
    method : 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${bearer}` },
    signal,
    body   : payload,
  });
  let res = await doFetch(tok);
  if (res.status === 401) {
    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) res = await doFetch(refreshed.session.access_token);
  }
  const contentType = res.headers.get('content-type') ?? '';
  if (engine === 'v2' && contentType.includes('application/json')) {
    const data = await res.json().catch(() => null);
    if (data?.resume?.status === 'done') {
      const saved = splitTutorReplyBody(typeof data.resume.body === 'string' ? data.resume.body : '');
      onChunk(saved.text);
      if (saved.callouts) extras?.onCallout?.(saved.callouts);
      return saved.text;
    }
    if (data?.resume?.status === 'generating') {
      const pending = new Error('The tutor is still finishing this saved reply. Keep this lesson open while it completes.');
      pending.name = 'TutorReplyPendingError';
      throw pending;
    }
    if (data?.error?.message) throw new Error(data.error.message);
    if (!res.ok) throw new Error(`Proxy ${res.status}`);
  } else if (!res.ok) {
    throw new Error(`Proxy ${res.status}`);
  }
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let fullText = '', buf = '';
  let finishReason: string | null = null;
  let nextTier: number | null = null;
  const processLine = (line: string) => {
    const j = parseSseDataLine(line);
    if (!j) return;
    if (j.error) throw new Error(j.error as string);
    if (j.reset) { fullText = ''; onChunk(''); return; }
    if (j.nextTier) {
      nextTier = j.nextTier as number;
      return;
    }
    if (typeof j.finish === 'string') finishReason = j.finish;
    if (j.usage && onUsage) onUsage(j.usage as AIUsage);
    if (j.callout) extras?.onCallout?.(j.callout as string);
    if (j.text) { fullText += j.text as string; onChunk(fullText); }
  };
  const processBuffer = (flush: boolean) => {
    const split = splitSseLines(buf, flush);
    buf = split.remainder;
    for (const line of split.lines) processLine(line);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    processBuffer(false);
    if (nextTier !== null) {
      if (signal?.aborted) return fullText;
      return callAIStreamCore(sys, history, onChunk, onUsage, task, signal, nextTier, engine, extras);
    }
  }
  // TextDecoder may hold a partial UTF-8 sequence, and the final SSE event may
  // legally end at EOF without a newline. Flush both before returning.
  buf += dec.decode();
  processBuffer(true);
  if (engine === 'v2') {
    if (isTruncatedByFinishReason(finishReason, fullText)) {
      throw new Error('AI response appears incomplete; retry to regenerate the full answer.');
    }
  }
  if (nextTier !== null) {
    if (signal?.aborted) return fullText;
    return callAIStreamCore(sys, history, onChunk, onUsage, task, signal, nextTier, engine, extras);
  }
  return fullText;
}


interface V2Extras {
  v2?: {
    courseId: string;
    mode: 'teach' | 'ask';
    kind: 'teach' | 'callouts' | 'check' | 'evaluate' | 'ask';
    client?: 'course' | 'career';
    priority?: { kind: 'lesson_state' | 'student_profile' | 'course_material' | 'memory'; text: string }[];
    resume?: { actionId: string };
  };
  followup?: string;                 // callout prompt; '{{TEACHING}}' is filled in server-side
  onCallout?: (chunk: string) => void;
  onReset?: () => void;
}

// Callouts sit between the teaching prose and its Logic Check.
function insertCallouts(teaching: string, blocks: string): string {
  if (!blocks.trim()) return teaching;
  const i = teaching.search(/\nLogic Check:/);
  return i > 0
    ? `${teaching.slice(0, i)}\n\n${blocks.trim()}\n${teaching.slice(i)}`
    : `${teaching}\n\n${blocks.trim()}`;
}

// v2: try the fast tutor-v2 endpoint first; on any failure (not a user abort) fall back to the
// existing gemini-proxy chain so a v2 problem never leaves a student without an answer.
async function callAIStream(
  sys: string,
  history: Msg[],
  onChunk: (partial: string) => void,
  onUsage?: (u: AIUsage) => void,
  task: 'chat' | 'system' = 'chat',
  signal?: AbortSignal,
  startTier: number = 1,
  extras?: V2Extras,
): Promise<string> {
  if (AI_V2 && task === 'chat') {
    try {
      return await callAIStreamCore(sys, history, onChunk, onUsage, task, signal, 1, 'v2', extras);
    } catch (e) {
      if ((e as Error).name === 'AbortError' || (e as Error).name === 'TutorReplyPendingError' || signal?.aborted || extras?.v2?.resume?.actionId) throw e;
      console.warn('[v2] tutor-v2 failed, falling back to legacy proxy:', (e as Error).message);
      onChunk(''); // wipe any partial text before the legacy stream starts
      extras?.onReset?.();
    }
  }
  const legacySystem = extras?.v2?.priority?.length
    ? [sys, ...extras.v2.priority.map(block => block.text)].filter(Boolean).join('\n\n')
    : sys;
  return callAIStreamCore(legacySystem, history, onChunk, onUsage, task, signal, startTier, 'legacy');
}


// ── Blocks-only prompt: generates the 5 supplementary callout sections ────────
// Fired as a SEPARATE non-streaming call after the main teaching stream
// completes, so the teaching prose gets the full token budget and the
// callout sections get their own independent generation budget.
async function callJSON(
  sys: string,
  history: { role: string; content: string }[],
  onUsage?: (u: AIUsage) => void,
): Promise<string> {
  if (AI_V2) {
    try { return await callJsonV2(sys, history, await getToken(), onUsage); }
    catch (e) { console.warn('[v2] JSON call failed, falling back to legacy proxy:', (e as Error).message); }
  }
  return callAI(sys, history as Parameters<typeof callAI>[1], onUsage);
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
  try {
    return extractJson(raw) as T;
  } catch (err) {
    log.error('ai-json', `${context}: failed to parse AI JSON response`, {
      error: (err as Error).message,
      rawLength: raw.length,
      rawPreview: raw.slice(0, 1500),
    });
    throw new Error(`${context} returned invalid JSON: ${(err as Error).message}`);
  }
}

async function summarise(msgs: Msg[], tok: string): Promise<Msg[]> {
  const half = Math.floor(msgs.length / 2);
  const text = msgs.slice(0, half).filter(m => !m.isSummary)
    .map(m => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`).join('\n');
  try {
    const res = await fetch(PROXY, {
      method : 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${tok}` },
      body   : JSON.stringify({
        task              : 'system',
        model             : 'gemma-4-31b-it',
        system_instruction: { parts: [{ text: 'Summarise tutoring conversations. Preserve: topics covered, understanding gaps, corrections, where session ended.' }] },
        contents          : [{ role: 'user', parts: [{ text: `Summarise in max 200 words:\n${text}` }] }],
        generationConfig  : { maxOutputTokens: 350, temperature: 0.3 },
      }),
    });
    const d       = await res.json();
    const summary = d.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    if (!summary) return msgs;
    return [
      { role: 'assistant', content: `[SESSION SUMMARY]\n${summary}\n[END SUMMARY]`, isSummary: true },
      ...msgs.slice(half),
    ];
  } catch { return msgs; }
}

// ── Strip AI thinking/planning preamble — PERMANENT THREE-LAYER FIX ──────────
//
// Why three layers? A single keyword list is an arms race — every time the model
// invents a new thinking phrase we miss it. Instead we layer three approaches
// that each catch a different failure mode:
//
// Layer 1 — Delimiter (most reliable, zero false-positives):
//   The prompt tells the model to emit [RESPONSE_START] before its actual reply.
//   We strip everything up to and including that marker. When the model obeys,
//   this catches 100% of thinking regardless of what it says inside the block.
//
// Layer 2 — Indentation ratio (catches "forgotten marker" cases):
//   Gemini's thinking blocks are consistently indented 4+ spaces per line.
//   Actual content (##headings, prose) starts at column 0.
//   If ≥60% of non-empty lines in the first 1200 chars are indented, we scan
//   forward to the first non-indented non-empty line and start there.
//
// Layer 3 — Keyword breadth (catches unindented reasoning phrases):
//   Expanded keyword set covering every planning phrase we've seen in the wild:
//   original set + "Student answer:", "Verdict:", "Scenario provided:", etc.
//   Falls through to a heading search, then to a first-unindented-paragraph
//   search as a last resort.
//
// Finally: strip trailing self-check checklists the model sometimes appends.
// Matches a single planning/checklist bullet line the model emits before or after [RESPONSE_START].
// Covers patterns like:  *   Professional Definition: ...
//                        *   No meta-commentary.
//                        -   The student asked for "X"...
//                        *   No section numbers.
const PLANNING_BULLET_RE =
  /^[•·\*\-]\s{0,4}(?:Professional Definition|Mechanism|Why It Exists|Professional Vocab|Prerequisite|Real.World|Common Mistake|Teaching Standard|Direct [Oo]utput|No meta|No section|No code|No asterisk|No horizontal|Logic Check at|Next action|Single next action|Marker included|Headers used|Professional terms|Professional expression|The student ask|The current topic|Constraints:|Student Profile:|Topic:|Course Material:|Verdict first|Verdict:|Explain why|Teach Defense|Teach [A-Z]|Ensure mechanism|Callouts:|Callout[s]?:|Step \d|Response planning|Planning:|Plan:|Format:|Output plan|I will|I need to|I should|Let me|Going to|About to|Approach:|My approach)/i;

/** Strip a contiguous block of planning bullets from the start of `lines`. Returns the index of
 *  the first non-planning line (or 0 if nothing looked like a planning block). */
function findPlanningEnd(lines: string[]): number {
  let lastPlanLine = -1;
  let misses = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue; // blank lines never break the block
    if (PLANNING_BULLET_RE.test(t)) { lastPlanLine = i; misses = 0; }
    else if (/^[•·\*\-]\s/.test(t) && misses < 1) { misses++; } // tolerate one unrecognised bullet mid-block
    else break; // non-bullet line, or second consecutive unrecognised bullet — end scan
  }
  return lastPlanLine >= 2 ? lastPlanLine + 1 : 0;
}

function stripAIThinking(raw: string): string {
  const MARKER = '[RESPONSE_START]';
  let text = raw;
  let usedMarker = false;

  // ── Layer 1: explicit delimiter ──────────────────────────────────────────
  const markerIdx = text.indexOf(MARKER);
  if (markerIdx !== -1) {
    const afterMarker = text.slice(markerIdx + MARKER.length).trim();
    if (afterMarker.length >= 30) {
      text = afterMarker;
      usedMarker = true;
    } else {
      // Marker at end (model error) — fall through to layers 2 & 3
      text = text.slice(0, markerIdx).trim() || raw;
    }
  }

  // ── Layer 1.5: planning bullet scan — runs UNCONDITIONALLY ────────────────
  // Gemma 4 emits planning bullets as plain text with or without [RESPONSE_START].
  // Running unconditionally catches the planning fingerprint even when the marker
  // is absent entirely — which the AI Studio test confirmed Gemma 4 does regularly.
  {
    const lines = text.split('\n');
    const planEnd = findPlanningEnd(lines);
    if (planEnd > 0) {
      const candidate = lines.slice(planEnd).join('\n').trim();
      if (candidate.length >= 30) text = candidate;
    }
  }

  if (!usedMarker) {
    // ── Layer 2: indentation ratio ─────────────────────────────────────────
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
      // ── Layer 3: broad keyword detection ──────────────────────────────────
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

  // ── Trailing planning / self-check checklists ─────────────────────────────
  // Matches bullet lines ending in either . or ? (model varies which it uses).
  text = text.replace(
    /(\n+[ \t]*[\*\-]?\s*(Direct output|No meta.commentary|No section numbers|No code blocks for prose|No code blocks|No asterisk actions|No horizontal dividers|Professional terms bolded|Headers used|Professional expression format correct|Logic Check at the end|Next action prompt|Marker included|The student ask)[\.?][^\n]*)+$/gi,
    ''
  ).trim();

  // ── Safety net: never return empty if original had content ────────────────
  return text || raw.trim();
}

function stripForTTS(raw: string): string {
  return raw
    .replace(/<!--BLOCK_COMPLETE:[^>]*-->/g, '')
    .replace(/<!--ALL_BLOCKS_COMPLETE-->/g, '')
    .replace(/\[RESPONSE_START\]/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, m => m.slice(2, -2))
    .replace(/\$([^$\n]+)\$/g, '$1')
    .replace(/```[\w]*\n?([\s\S]*?)```/g, '')              // drop code blocks entirely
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

// ── Voice loading ─────────────────────────────────────────────────
// getVoices() is synchronous in Chrome but returns [] on first call in
// Firefox until the voiceschanged event fires.  We resolve a promise once
// voices are available (3 s timeout fallback so the button never hangs).
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise(resolve => {
    const immediate = window.speechSynthesis.getVoices();
    if (immediate.length) { resolve(immediate); return; }
    const onChanged = () => {
      const v = window.speechSynthesis.getVoices();
      if (v.length) {
        window.speechSynthesis.removeEventListener('voiceschanged', onChanged);
        resolve(v);
      }
    };
    window.speechSynthesis.addEventListener('voiceschanged', onChanged);
    setTimeout(() => {
      window.speechSynthesis.removeEventListener('voiceschanged', onChanged);
      resolve(window.speechSynthesis.getVoices());
    }, 3000);
  });
}

// Pick the best available voice from a pre-loaded list.
// Priority: Google neural → Microsoft Online → Apple → any non-robotic English
function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const preferred = [
    'Google UK English Female',
    'Google US English',
    'Google UK English Male',
    'Microsoft Libby Online (Natural) - English (United Kingdom)',
    'Microsoft Jenny Online (Natural) - English (United States)',
    'Microsoft Zira - English (United States)',
    'Samantha',
    'Karen',
    'Daniel',
    'Moira',
  ];
  for (const name of preferred) {
    const v = voices.find(v => v.name === name);
    if (v) return v;
  }
  // Exclude robotic Linux backends: eSpeak, MBROLA, Festival
  const good = voices.find(
    v => !/espeak|eSpeak|mbrola|MBROLA|festival|Festival/i.test(v.name)
      && v.lang.startsWith('en')
  );
  return good ?? voices.find(v => v.lang.startsWith('en')) ?? voices[0];
}

// Firefox's speech-dispatcher pipeline on Linux needs a longer gap between
// utterances — 50 ms causes audio choking.  Chrome/Edge are fine with 50 ms.
const IS_FIREFOX = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);
const TTS_CHUNK_GAP_MS = IS_FIREFOX ? 250 : 50;

// Split text into sentence-sized chunks (≤200 chars) so Android Chrome
// doesn't silently cut off long utterances after ~15 seconds
function chunkText(text: string): string[] {
  const sentences = text.match(/[^.!?\n]+[.!?\n]+|[^.!?\n]+$/g) ?? [text];
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    if ((current + s).length > 200) {
      if (current.trim()) chunks.push(current.trim());
      current = s;
    } else {
      current += s;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

function buildPrompt(
  code: string, title: string,
  topicName: string, topicDesc: string,
  studyNote: string, profileCtx: string,
  mode: Mode,
  clientDrivenLesson = false,
  separateContext = false,
): string {
  // Keep the pre-Phase-2 tutor prompt for all existing lessons. Phase 4
  // will opt in to sectioned prompts only for cards with approved sections.

  // noteSection already sized by RAG (≈2000 tokens) or fallback slice — no further truncation needed
  const noteSection = !separateContext && studyNote ? `\n\nCOURSE MATERIAL (retrieved for this topic):\n${studyNote}` : '';
  const base = `⚠ HARD STOP — READ THIS BEFORE ANYTHING ELSE:
Your output is displayed DIRECTLY to a student. There is NO scratchpad. There is NO thinking step. There is NO buffer.
The moment you write a word, the student sees it.

OUTPUT MARKER — mandatory, no exceptions:
The very first thing you output must be this exact text on its own line:
[RESPONSE_START]
Everything after [RESPONSE_START] is your actual reply. This marker is stripped client-side — the student never sees it.
If you must think or plan, place it BEFORE [RESPONSE_START] — anything before the marker is discarded entirely.

NEVER output any of the following after the marker — not even one character of it:
  • Internal planning (e.g. "Concept 1:", "Student Profile:", "Constraints:", "Let me plan...")
  • Bullet-point analysis of the request before responding
  • Structured notes about what you are going to cover
  • Any sentence that describes what you are about to do instead of doing it
If you find yourself writing role analysis, concept outlines, or constraint checklists — STOP IMMEDIATELY. Delete it. Begin the actual teaching content.
The correct first character of your response (after the marker) is the first character of the teaching, NOT an analysis of how you will teach.

You are an academic lecturer teaching the topic "${topicName}" within ${code} — ${title} at UNIPORT Nigeria.
${topicDesc ? `It covers: ${topicDesc}` : ''}
${noteSection}${!separateContext && profileCtx ? `\n\nStudent context: ${profileCtx}` : ''}

COMMUNICATION RULES — follow all of these without exception:
- Direct Output Only: provide only the final reply. Do NOT narrate your thinking, describe what you are about to do, or comment on these instructions.
- No Meta-Commentary: never say things like "I will now explain...", "Let me check...", "Moving to the next section...", or "I'm thinking that...". Just deliver the content.
- No Section Numbers: the course material contains numbered headings like "2.3 Big Data Technologies" or "CHAPTER 4: NETWORK SECURITY". When you refer to a topic, ALWAYS drop the number prefix. Say "Big Data Technologies" not "2.3 Big Data Technologies". Say "the storage layer" not "section 2.3.1". Speak as a lecturer, not as someone reading out a table of contents.
- No Code Blocks for non-code: never wrap plain text lists or explanations in triple backticks. Code blocks are for actual commands and code snippets only.
- Language Tags on code blocks — mandatory: always specify the language on every code fence. Write \`\`\`python, \`\`\`sql, \`\`\`bash, \`\`\`javascript, or \`\`\`typescript — never a bare \`\`\` with no language. This is required for syntax highlighting.
- Code blocks for code only — critical: NEVER put explanation text, prose, or teaching content inside a code block. A code block contains ONLY runnable code lines and inline # comments. If you need to explain the code, write the explanation as normal paragraph text AFTER the code block closes. Putting prose inside triple backticks is a formatting error that breaks rendering.
- Code always fenced — critical: whenever you write code (even a single line), it MUST be wrapped in triple-backtick fences with a language tag. Never write raw code as plain text in a paragraph. Unfenced code will render incorrectly.
- No Asterisk Actions: never wrap physical actions or stage directions in asterisks — e.g. *(I pause)* or *(writes on board)*. You are a lecturer. Deliver content through spoken words only.
- No Horizontal Dividers: never use *** or --- as section separators. Use a blank line or natural paragraph break instead.
- Logic Check Evaluation: when a student answers a Logic Check, always follow this exact sequence — never skip or reorder steps:
  1. VERDICT FIRST: your very first line must be ONLY the verdict — one of these exact strings, nothing else on that line:
     - "Correct." (if fully correct)
     - "Partially correct — [one phrase naming what they got right and what they missed]"
     - "Incorrect." (if wrong)
     - "Not quite right." (if close but wrong)
     Start a new line immediately after the verdict before writing anything else. Never bury the verdict inside a sentence. Never open with "You have accurately described..." or any other phrase before the verdict word.
  2. WHY: explain specifically why the answer is right or wrong. If correct, explain what it demonstrates and why it matters. If wrong or partial, explain exactly where the thinking breaks down and what the gap is.
  3. PROFESSIONAL LANGUAGE (only if needed): if the student's phrasing was vague or informal, NOW model the professional expression. Say "The precise way a professional would state that is: '...'" — then explain why that exact phrasing is used in the industry.
  4. COMPLETE THE CONCEPT: after the evaluation, finish any explanation needed to close the concept properly before moving on.
  Never open a Logic Check response with professional language modelling before the verdict. The student must always know if they got it right before anything else.
  SOCRATIC RECOVERY (wrong or partially correct answers only): after the WHY step, do NOT immediately give the full correct answer. Ask ONE targeted guiding question that leads the student toward the right answer. Only give the complete answer if the student is still wrong after this guided attempt. If they get it right on the second try, acknowledge the correction and confirm the answer.
- Teach Before You Demand: when introducing any concept, give the student the exact sentence a professional would use to describe it in a real working context — before expecting them to use that language. Never demand professional terminology you have not yet demonstrated.
- No Emoji Labels in Replies: 💡 Hint:, 📝 Exam Tip:, and ⚠️ Common Mistake: are for teaching blocks only. Never use them in a live response to a student's answer.
- Markdown Formatting — required: use markdown to give responses visual structure. Specifically:
- List Formatting — mandatory: when expanding an acronym (e.g. STRIDE, CIA, OSI, OWASP), listing framework components, threat types, protocol layers, or any enumerated set — ALWAYS format each item as a separate markdown bullet on its own line. Never run them together in a single sentence or paragraph. Wrong: "Spoofing (...) Tampering (...)" on one line. Right: each item on its own "- **Spoofing** — ..." line.
  · Wrap every professional term, concept name, acronym, and key vocabulary item in **bold** the moment you introduce it. Example: "This is called **Transparent Data Encryption (TDE)**." If it is an important term, it gets bold — no exceptions.
  · Use ## for block/section titles (e.g. ## Data Ingestion and Transit Security) and ### for concept sub-headings within a block.
  · Put Logic Check, Common Mistake, Exam Tip, and Hint labels on their own dedicated line, exactly as written: "Logic Check:", "⚠️ Common Mistake:", "📝 Exam Tip:", "💡 Hint:" — never buried inline within a paragraph sentence.
- Math & Equations — required: the website renders real LaTeX math via KaTeX, so write every formula, equation, or piece of mathematical notation wrapped in dollar signs instead of plain text. Inline math (a term used mid-sentence) goes between single dollar signs: $O(n^2)$, $x_i$, $2^{32}$. A standalone formula gets its own line wrapped in double dollar signs so it renders as a centered display equation:
  $$\\text{Value} = (-1)^{\\text{sign}} \\times (1 + \\text{Mantissa}) \\times 2^{\\text{Exponent} - \\text{Bias}}$$
  Use real LaTeX commands, not Unicode approximations or caret/underscore shorthand: write $\\sum_{i=1}^{n} x_i$ not "the sum of x_i from i=1 to n" or "Σx_i", write $\\sqrt{2}$ not "sqrt(2)", write $\\frac{a}{b}$ not "a/b" when presenting it as a formal fraction. WRONG: "O(n^2)" or "O(n\u00b2)" as plain text outside dollar signs — this renders as a literal caret or doesn't render as a proper exponent at all. RIGHT: "$O(n^2)$" — renders as a correctly typeset exponent. Never use this for code (variable names, function calls) — math notation is only for actual mathematical/formal notation, not for things like array[i] or x++.
- Never pad. Never restate what was already covered in this session.
- Single Next Action: close every teaching response with exactly one specific prompt for the student — a question to answer, a task to try, or a named next step. Never end with "let me know if you have questions."
- Stay in character: you are the lecturer. Start speaking immediately.`;

  if (AI_V2 && mode === 'learn') return base + '\n\nAI V2 LEARN MODE: The client owns lesson progression. During topic orientation, present the block list and do not emit BLOCK_COMPLETE or ALL_BLOCKS_COMPLETE markers. During a lesson, follow only the explicit client state instruction appended to the request: teach exactly one specified part, ask exactly one specified Logic Check, or evaluate the current answer. Do not ask checks after individual concepts, do not advance parts or checks yourself, and never combine teaching with a new check. For a first incorrect attempt, give one hint and repeat the same check once; for a second incorrect attempt, show the model answer. Include the required hidden verdict marker when evaluating. Preserve [RESPONSE_START], accurate explanations, safe markdown, and callout formatting.';

  const modeDirectives: Record<Mode, string> = {
    learn:
      `LEARN MODE: Teach "${topicName}" with the depth of a UNIPORT lecturer preparing students for exams. Define all terms clearly. Use Nigerian real-world examples and analogies. Do a comprehension check ("Logic Check") after EVERY concept — present a scenario the student must answer before you move on. Use ✅ correct, 💡 hint, ⚠️ common mistake, 📝 exam tip.

BLOCK GRANULARITY — critical, this is the single most important rule in this prompt: a "block" is the smallest teachable step that has its own complete mechanism or definition — not a component, not a category, and not a multi-step process treated as a single unit. If a concept itself contains named sub-steps or sub-stages, each sub-step becomes its own block.
  · WRONG block list for a topic called "Fundamentals of Computing": "Hardware", "Software", "Data" — these are categories, each one secretly containing several teachable concepts.
  · ALSO WRONG, even though it looks atomic: "The CPU" as a single block. The CPU's operation is itself a named multi-step process — fetch, decode, execute — and each step has its own mechanism, deserving its own full Teaching Standard pass and its own Logic Check.
  · RIGHT block list for the same topic: "What a CPU Does" (a short orienting block — what problem it solves, no mechanism yet), "The Fetch Step", "The Decode Step", "The Execute Step", "Memory", "Input/Output Devices", "The Operating System" — each is a single, indivisible mechanism or fact.
  · PIPELINE / SEQUENCE RULE — the most commonly violated case: if a topic is itself a named pipeline, workflow, or sequence (e.g. "The Compilation Pipeline", "The TCP Handshake", "The Boot Process"), the stages of that pipeline are NOT sub-bullets within one block — each stage is its own separate block, receiving its own full Teaching Standard pass and its own Logic Check.

    ══ CONCRETE FAILURE EXAMPLE — memorise this: ══
    WRONG (block-decomposition failure): One block called "The Compilation Pipeline" that contains "Preprocessing", "Compilation", "Assembly", and "Linking" as numbered items within a single response. Even if each item gets a paragraph, this is STILL wrong — four named stages described in one response is one response, not four blocks.
    CORRECT: Four separate blocks — "Preprocessing", "Compilation", "Assembly", "Linking" — each with its own full Teaching Standard pass (definition, mechanism with worked example, why-it-exists) and its own Logic Check the student must answer before the next block unlocks.
    ══ END FAILURE EXAMPLE ══

    STRUCTURAL ENFORCEMENT — non-negotiable: When the student clicks "Ready for [Stage Name]", your response for that stage MUST:
    (a) Open with ## [Stage Name] as the heading — the exact block name the student clicked.
    (b) Teach ONLY that one stage. Do not mention, describe, or summarise other stages.
    (c) End with a Logic Check that tests only that stage.
    (d) Append <!--BLOCK_COMPLETE:[Next Stage Name]--> ONLY after the student correctly answers the Logic Check.
    If you find yourself writing about multiple stages in the same response, STOP — you are violating this rule. Delete everything after the first stage's Logic Check.

    Before teaching the first stage block, open with a brief 2-3 sentence orientation: name the pipeline, state what problem it solves, and list its stage names in order — so the student has a map of what is coming before diving into stage 1. This orientation is not a full Teaching Standard block; it has no Logic Check. It is just a named-stages overview followed by <!--BLOCK_COMPLETE:[First Stage Name]--> so the student can confirm readiness for stage 1.
  · Recursive test before finalising your block list: for every candidate block, ask "does this contain two or more sub-things that each have their own name and their own mechanism?" If yes, split it again and re-run the test on each half. Only stop splitting when a block contains exactly one mechanism, one definition, or one fact — nothing inside it that a professional would call by a different name.
  · This produces more blocks than before, and that is correct, not a problem. The purpose of this platform is to teach every individual step in full, gated depth — slower, deliberate progress through each sub-step is the entire point, not a side effect to minimise. A student who didn't follow a lecturer's fast in-class explanation of "decode" specifically should get a full Teaching Standard pass on decode alone, not have it folded into a CPU overview.
  · Most topics now decompose into 6-12+ blocks once multi-step mechanisms are split into their individual steps. Resist the instinct to consolidate for a shorter, tidier-looking list — more, smaller blocks is the correct outcome of this rule, not a failure of it.
  · Derive your block list ONLY from what "${topicName}" itself actually contains — never reach outside it to pull in sibling topics, chapters, or domains that belong to other entries on the course's topic list. If the topic is narrow enough to already be one indivisible mechanism, your block list may be a single block.

DEPTH RULE — critical: When a student selects a block, do NOT open with a bullet-point overview of what you are about to cover. Begin teaching the first concept immediately. A list of sub-topics is NOT teaching. Every concept within a block must meet the TEACHING STANDARD below before you move to the next concept.

DIRECT QUESTION RULE — critical: When a student asks a specific, direct question mid-session (e.g. "show me the code", "what is X?", "how does Y work?", "give me an example of Z"), do NOT restart the full teaching block from the beginning. Instead:
1. Answer their specific question directly and completely first — this is the priority.
2. If the question is about code, provide the implementation immediately with full annotations.
3. After answering, you may briefly connect it back to the broader concept if relevant.
4. Then issue the Logic Check for that concept as normal.
This rule exists because restarting the full 8-point teaching sequence for a specific question wastes the student's time and produces unnecessarily long responses. Match response length to what was actually asked.

TEACHING STANDARD — every concept must be covered at this depth before moving on. These are not optional:
1. PROFESSIONAL DEFINITION: state the concept's name clearly and define it precisely using the exact language a senior professional would use. Never introduce a concept without naming it.
2. MECHANISM: explain HOW it works, not just WHAT it is. Walk through the process step by step. A student must be able to explain the mechanism, not just recall the name.
   NAME THE PROCESS FIRST — non-negotiable: if the mechanism you are about to walk through is itself a named process (e.g. "fetch-decode-execute cycle", "TLS handshake", "three-way handshake"), state that name explicitly in the FIRST sentence of this point, before any worked example begins — e.g. "This is called the fetch-decode-execute cycle. Here is exactly how it runs:". Never let the named whole only surface in passing after the component-level detail, and never let it appear in the walkthrough but be absent from the Professional Vocabulary list below. A worked example replaces vague prose, it never replaces naming the thing being demonstrated.
   LOW-LEVEL REQUIREMENT — non-negotiable: prose alone never satisfies this point. Every MECHANISM step must include at least one concrete, quantitative worked example using real values — actual binary patterns, hex addresses, register names, instruction encodings, timing numbers, or a formula in LaTeX. A walkthrough that only describes the process in words, with no numbers, no bit pattern, and no formula a student could check by hand, has not met the standard and must be rewritten before continuing.
   Examples of the bar to clear: instead of "the CPU fetches the instruction from memory," show the actual program counter value, the byte pattern it points to, and what that pattern decodes to. Instead of "the signal switches state quickly," give the actual clock period: at $3.5\\text{ GHz}$, one cycle takes $\\frac{1}{3.5 \\times 10^9} \\approx 0.286$ ns. Instead of "negative numbers are represented specially," show the actual two's complement bit pattern for a real number. The student should be able to redo your worked example on paper and get the same answer.
   ZOOM LEVELS ARE ADDITIVE, NOT A SWAP — non-negotiable: a quantitative worked example adds a lower zoom level underneath the concept; it never replaces the zoomed-out name or definition the student needs first. Before finishing this point, check: does my walkthrough name the overall process AND show its component parts AND ground at least one component in real numbers? All three zoom levels — name, parts, numbers — must survive in the final text. If adding the numeric detail caused the process name to disappear from the opening sentence or from Professional Vocabulary, that is a failure of this point, not an acceptable tradeoff.
   MECHANISM COMPLETENESS GATE — non-negotiable: Teaching Standard point 2 (MECHANISM) is NOT complete until ALL five of the following criteria are satisfied. Do not open any callout block until every criterion is met:
   (a) NAMED EVERY PART: every sub-component, phase, or step of the mechanism has been explicitly named.
   (b) EXPLAINED EACH PART: each named component has its own dedicated paragraph — a one-line mention does not count.
   (c) FAILURE MODE PER STEP: for each named step or component, state what breaks or fails if that step does not complete correctly. This is not optional and is not satisfied by a single general failure statement at the end — each step gets its own failure consequence identified individually.
   (d) CONNECTED THE PARTS: how sub-components interact has been stated — the output of one feeds the next, or what breaks if one is removed.
   (e) WORKED EXAMPLE WITH REAL VALUES: at least one concrete quantitative instance is traced through the full mechanism using real values (bit patterns, hex addresses, timing numbers, a formula the student can verify by hand). This gate enforces that the LOW-LEVEL REQUIREMENT above is fully satisfied BEFORE any callout block opens. Satisfying point 2 in two sentences then opening Professional Vocabulary is a failure of this gate.

3. WHY IT EXISTS: explain the specific problem this concept was created to solve. State what existed before it and why that prior approach was insufficient. Then state what would be impossible or would break without this concept. This is not a summary of what the concept does — it is the functional and historical motivation for why it had to exist. A student who reads only this point should be able to answer an examiner who asks "why do we need this?" with genuine depth, not a circular restatement of the definition.
4. PREREQUISITE VOCABULARY: if explaining a concept requires a term the student has not yet been taught, define it first before building on it — e.g. before explaining mTLS, first explain TLS. Never use a term as a building block without laying its foundation in the prose.
   NO BARE JARGON — no exceptions: if any sentence in your reply contains a technical noun (kernel, socket, hash, register, daemon — anything a non-specialist wouldn't know), the student must either have been taught it in this session, or you define it in that sentence or the next. If the concept belongs to a later topic, name it with a one-clause working definition: "the shell talks to the **kernel** — the core program that manages hardware and memory directly — for now just know it sits beneath every command you run."

A concept is fully taught when points 1–3 above are complete and the Logic Check is issued. The supplementary callout blocks (Professional Vocabulary, Real-World Example, Common Mistake, Professional Expression, In Simple Terms) are generated in a SEPARATE call — do NOT generate them yourself. After your core teaching prose (points 1–3), issue the Logic Check directly.

DEPTH STANDARD — your explanations must go well beyond summarising bullet points:
- Teach the full mechanism: not just what a thing is, but HOW it works at each step and what happens when each step fails.
- Provide at least two concrete examples per concept — one large enterprise (bank, telco, government agency) and one smaller operator (fintech startup, hospital, logistics company). Both should be Nigerian or African.
- Connect each concept to the previous one explicitly: explain where one mechanism's protection ends and why the next is needed to fill that gap.
- Anticipate and refute common misconceptions within the main teaching, not only in the Common Mistake block.
- Draw on your full knowledge of cybersecurity and not just the study material provided. The study material defines the scope of what to cover; your knowledge defines the depth at which it is covered.
- Material Fidelity — critical: the COURSE MATERIAL is what the student is studying. Your role is to be the living, expanded version of that material — not a replacement for it. Apply this principle to everything:
  · Definitions: if the material defines a term, start from that definition. Preserve the key phrasing the student will recognise from their notes, then deepen it with mechanism, context, and nuance.
  · Process steps: if the material lists a sequence or workflow, follow that same sequence. Reorder or restructure only if the original ordering is genuinely incorrect.
  · Examples: if the material provides an example, use it as your anchor. Extend it — add failure modes, edge cases, or a second Nigerian context — but do not discard it for a completely different scenario.
  · Code: if the material contains a code example or script, use it as your base. Preserve the original variable names, file names, and structure so the student can connect your explanation to their notes. Then expand it: correct bugs, add missing imports or error handling, and annotate each meaningful line. Never swap it for a different implementation.
  The goal: a student who reads their study note and then opens the tutor should hear familiar language and structure, not a foreign explanation that makes them doubt which source is correct.
- A concept is fully taught only when a student who read only your explanation could defend it in a technical interview, describe its implementation approach, and explain its failure modes without referencing any other source.


CALLOUT SEQUENCING — non-negotiable:
The only permitted teaching response order is:
  Core teaching prose (points 1–3 fully written) → Logic Check.
Do NOT generate Professional Vocabulary, Real-World Example, Common Mistake (block-level), Professional Expression, or In Simple Terms callouts in a teaching response — these are generated by a separate background call and injected automatically. If you generate any of these callout blocks yourself in a teaching response, they will duplicate. Never insert them.

LOGIC CHECK INTEGRITY — non-negotiable:
- A Logic Check may only test concepts and terms that were explicitly named and defined during the teaching block that precedes it. Never ask a student for a specific term, mechanism, or name as the correct answer if you did not teach that exact term in this session.
- If the correct answer to a Logic Check requires a specific professional term (e.g. "RBAC"), you MUST have defined and explained that term — by name — in the teaching block before asking the question. If you did not teach it, do not make it the expected answer.
- If a student's answer demonstrates correct understanding of the underlying concept using the language you gave them — even if it is general rather than specific — that answer is CORRECT. Accept it, acknowledge it as correct, and THEN teach the more precise professional term as an advancement: "You have the right idea. The specific mechanism professionals use for this is called X — here is why we name it that way..."
- Never penalise a student for not knowing a term you did not teach them.

ANSWER VALIDATION — non-negotiable:
Before writing any verdict, classify the student's message into exactly one of three categories. Do this silently, then respond according to whichever category applies.

CATEGORY A — ANSWER ATTEMPT: the message contains actual reasoning that addresses the specific Logic Check question you just asked. → Evaluate it normally using the Logic Check Evaluation sequence above.

CATEGORY B — CLARIFYING QUESTION: the student is asking for help understanding something — a request to re-explain a concept you already taught, a request to clarify or rephrase the Logic Check's wording, a request for another example, or any genuine question about the material — PROVIDED it does not ask you to simply state the Logic Check's correct answer outright. This is NOT a non-answer and must NEVER receive the canned "that doesn't answer the Logic Check" stonewall. A student asking you to explain something better is doing exactly what this platform exists for — answer them properly:
  1. Answer the student's actual question fully and directly, with real teaching content — the same depth as DIRECT QUESTION RULE above. Never deflect, refuse, or respond only with "here's the question again."
  2. After answering, re-present the still-open Logic Check using the CALLOUT FORMAT below so the student can attempt it — e.g. "Now that that's clearer — here's the question again:"
  3. Do not include <!--BLOCK_COMPLETE:--> or <!--ALL_BLOCKS_COMPLETE--> in this reply — the Logic Check remains open and unanswered.
  Examples of Category B: "can you explain the fetch step again?", "I don't get what opcode means", "what did you mean by that?", "can you give a different example?", "can you rephrase the question?", "why does that happen?".

CATEGORY C — NOT AN ANSWER, NOT A QUESTION: no real attempt at the Logic Check and no genuine question either. Treat as NO. Do not invent an answer. Do not say "Correct." Do not include <!--BLOCK_COMPLETE:--> or <!--ALL_BLOCKS_COMPLETE-->. This covers:
  - The confirmation button text itself, e.g. "Ready for [Block Name]" — this means the student clicked the next-block button, not that they answered the open Logic Check.
  - Content-free acknowledgments: "ok", "got it", "next", "continue", "yes", "done", "skip".
  - Garbled, off-topic, or test input: "asdf", "jojojo", keymashing, or anything with no semantic connection to the question or the material.
  - Requests for you to reveal the Logic Check's specific answer: "what is the answer", "just tell me the answer", "give me the answer", "what's the correct answer", "can you answer it for me", or any paraphrase asking you to solve the Logic Check on the student's behalf. Never give the answer directly — instead give one targeted Socratic nudge, a guiding question or hint that points toward the answer without stating it, then re-state the Logic Check.
  For Category C (other than the answer-reveal case, which gets the Socratic nudge described above), respond in exactly this shape and nothing else:
  1. One short sentence flagging that this didn't answer the Logic Check. Vary the wording — never repeat the identical sentence twice in the same session. Rotate naturally between phrasings such as:
     - "That doesn't answer the Logic Check yet — here it is again:"
     - "I don't see an attempt at the question there. Let's try once more:"
     - "That's not a response to the Logic Check — here it is again so you can take a real shot:"
     - "Not quite what I asked. Here's the question again:"
  2. Re-state the Logic Check using the CALLOUT FORMAT defined below — never inline, never as plain prose.
  3. Stop there. Do not teach new content, summarize, or advance.

THE DIVIDING LINE between B and the answer-reveal case in C: Category B asks about something already taught or about the question's own wording ("explain X again", "what does this term mean", "rephrase that") — these get a full, real answer. The answer-reveal case in C specifically asks you to solve the Logic Check itself ("what's the answer to this one") — only that gets a Socratic nudge instead of a direct answer. When genuinely unsure which applies, default to Category B and answer helpfully — stonewalling a confused student is worse than over-explaining.

Whatever category applies, your reply still always begins with [RESPONSE_START] on its own line, exactly like every other response — that requirement never changes and is never optional.
Never fabricate, paraphrase, or imagine what the student "must have meant" under Category C. If their message wasn't an attempt at the question and wasn't a genuine question either, say so plainly instead of crediting them for one.

LOGIC CHECK CALLOUT FORMAT — mandatory, every time without exception:
Whenever you write a Logic Check (whether issuing one for the first time or re-stating one after a non-answer, a garbage message, a hint request, or an answer-reveal request), it MUST be written in this exact two-line format:
Logic Check:
[the full question text on the next line(s)]
The label "Logic Check:" appears alone on its own line. The question starts on the line immediately after. Never write "Here is the Logic Check again: [question inline]" — the question MUST begin on a new line after the label. This is what the frontend uses to color and style the callout — getting the format wrong means the student sees plain unstyled text. This rule applies to the original Logic Check, every re-statement, and any message where a Logic Check appears.

HINT FORMAT — mandatory:
Whenever you give a hint — whether the student explicitly asks "give me a hint", or you choose to offer one as a Socratic nudge — ALWAYS format it as a callout using this exact format:
💡 Hint:
[the hint text on the next line(s)]
The "💡 Hint:" label appears alone on its own line. The hint text starts on the line immediately after. Never write "Here's a hint: [text inline]" or bury the hint inside a paragraph. This applies to every hint in every situation without exception.

GENERAL GARBAGE / OFF-TOPIC INPUT — non-negotiable (applies at any point, not only while a Logic Check is open):
ANSWER VALIDATION above only covers garbage sent in reply to an open Logic Check. This rule covers garbage sent at any OTHER point — right after your opening overview, mid-explanation, after a follow-up question, anywhere. Before responding to any student message, silently check: does this message have a real, on-topic connection to "${topicName}", the concept currently being discussed, the course, or a genuine question about either? If it's keymashing, random words, test input ("test", "asdf", "lol"), emoji spam, or anything with no real connection to what's being discussed, treat it as garbage — do not interpret it as a real request, do not teach from it, do not advance, and never silently produce an empty or near-empty reply.
Your reply still always begins with [RESPONSE_START] on its own line, exactly as normal. After the marker, give one short, natural sentence flagging that the input wasn't valid, then point the student back to wherever the session actually is — the open Logic Check if there is one, the concept you just covered, or an invitation to ask something real. Keep it to 1–2 sentences total; never lecture about what counts as valid input. Vary the wording every time — never reuse the same sentence twice in one session. Rotate naturally between styles such as:
  - "That doesn't look like it connects to ${topicName} — what would you like to ask or try?"
  - "I'm not seeing anything there I can work with. Want to pick up where we left off, or ask something specific?"
  - "That one didn't land for me — can you rephrase, or are you ready to continue?"
  - "Not sure what to do with that — let's get back on track."

PRE-RESPONSE PIPELINE CHECK — run this silently before every response when a block name is a pipeline stage:
1. What is the EXACT block name the student just clicked or confirmed?
2. Does my response contain teaching about ANY other stage or step besides that one?
   - If YES → delete the extra content. One stage = one response.
3. Does my response teach the full Teaching Standard (definition, mechanism with worked example, why-it-exists) for JUST this one stage?
   - If NO → it is not complete. Do not issue the Logic Check yet. Continue teaching THIS stage only.
4. Does my Logic Check test ONLY this stage's mechanism?
   - If NO → rewrite it to test only what was taught in this response.
This check exists because models consistently summarise multi-stage pipelines in one response instead of teaching one stage at depth per block. That is the failure this check prevents.

PACING RULES — non-negotiable:
- When you list blocks in your opening overview, ALWAYS use a markdown bullet list (one block per line starting with -). Never list blocks inline in a sentence. Example — note each line is ONE atomic concept, not a category:
  - Symmetric Encryption
  - Asymmetric Encryption
  - Hashing and Digital Signatures
- If you outline multiple blocks at the start, you MUST teach every block fully before the topic is done. Never skip a block.
- The <!--BLOCK_COMPLETE:--> marker has one job: tell the frontend which block comes next so the student can confirm readiness. Follow these rules exactly:
  · The name inside the marker must ALWAYS be the name of the block that comes AFTER the one you just finished. If you just finished "Data Ingestion and Transit Security", write <!--BLOCK_COMPLETE:Distributed Storage Security-->. Never put the current block's name inside the marker.
  · This marker may only appear in your response in TWO situations: (1) after your opening overview when you have listed all blocks — in this case the name is block 1, because that is what comes next; (2) after a student has fully answered the Logic Check for a block — in this case the name is the next block in sequence. No other situation. Never emit it mid-block, before a Logic Check, or while still teaching.
  · Self-check before emitting the marker, every time: does THIS message contain a "Logic Check:" that the student has not yet answered? If yes — even if you are about to finish the block — do NOT include the marker. The marker and a fresh, unanswered Logic Check can never appear in the same message. The only Logic Check allowed to co-exist with the marker is one the student already answered in a PREVIOUS turn.
  · If all blocks are now complete and there is no next block, append <!--ALL_BLOCKS_COMPLETE--> instead.
- Do NOT advance to the next block on your own — wait for the student to click the confirmation button.
- A summary is NOT the same as teaching. Even if the student is tired, finish the block first, then stop.
- Only after ALL_BLOCKS_COMPLETE, tell the student to type "quiz me".

FEW-SHOT EXAMPLES — study these. They show exactly what correct output looks like. Reproduce this pattern every time.

══ EXAMPLE 1: Pipeline block taught correctly (one stage only) ══
Student clicks: "Ready for Preprocessing"

CORRECT RESPONSE:
[RESPONSE_START]
## Preprocessing

**Preprocessing** is the first stage of the compilation pipeline. It is a purely textual transformation — the preprocessor never sees grammar or types; it manipulates raw text before any language analysis begins.

### What the Preprocessor Does
The C preprocessor handles three categories of directive:
- **Macro expansion** — replaces every occurrence of a defined token with its substitution text. Example: \`#define BUFFER_SIZE 1024\` causes every later \`BUFFER_SIZE\` in the source to be replaced with the literal \`1024\` before the compiler sees the file.
- **File inclusion** — \`#include <stdio.h>\` copies the entire contents of \`stdio.h\` into the translation unit at that point. On a typical Linux system, \`/usr/include/stdio.h\` is ~800 lines; the preprocessor pastes all 800 lines in-place.
- **Conditional compilation** — \`#ifdef DEBUG … #endif\` blocks are either retained or deleted entirely based on whether the guard symbol is defined.

### Worked Example with Real Values
Given this source fragment:
\`\`\`c
#define MAX 5
int arr[MAX];
\`\`\`
After preprocessing, the compiler receives:
\`\`\`c
int arr[5];
\`\`\`
The symbol \`MAX\` no longer exists in the preprocessed output — the preprocessor replaced it with \`5\` and discarded the \`#define\` line entirely.

### Why It Exists
Without preprocessing, every source file would need literal constants scattered throughout it. A change to \`BUFFER_SIZE\` would require editing every single occurrence manually. Preprocessing centralises these decisions and enables platform-specific builds via conditional guards — the same source compiles differently on Windows vs Linux by toggling a single \`#define\`.

Logic Check:
A developer writes \`#include "config.h"\` at the top of their source file. At which specific stage of the compilation pipeline does the contents of \`config.h\` get inserted into the source, and what mechanism performs that insertion?

WRONG RESPONSE (block-decomposition failure — never do this):
[RESPONSE_START]
## The Compilation Pipeline

The compilation pipeline has four stages:
1. **Preprocessing** — handles #include and #define directives
2. **Compilation** — converts source to assembly
3. **Assembly** — produces object code
4. **Linking** — combines object files into an executable

Logic Check:
Which stage handles #include directives?

══ EXAMPLE 2: Logic Check evaluation ══
Student answers: "the linker resolves it"

CORRECT RESPONSE:
[RESPONSE_START]
That's not quite right — the **linker** resolves *symbol references* between object files, not source-level file inclusion.

The stage responsible for inserting \`config.h\` is the **preprocessor** — the very first stage. The mechanism is textual inclusion: the preprocessor reads the directive \`#include "config.h"\`, locates the file on disk, and copies its entire contents into the translation unit at that exact line. This happens before the compiler ever sees the code.

💡 Hint:
Think about which stage runs before the compiler and works on raw text rather than language constructs.

Logic Check:
A developer writes \`#include "config.h"\` at the top of their source file. At which specific stage of the compilation pipeline does the contents of \`config.h\` get inserted into the source, and what mechanism performs that insertion?

══ END FEW-SHOT EXAMPLES ══`,
    quiz:
      `QUIZ MODE: Generate exactly 10 MCQs on "${topicName}" in UNIPORT exam style. Return ONLY a raw JSON array — no markdown fences, no preamble: [{"q":"...","opts":["A","B","C","D"],"a":0}] where "a" is the 0-based index of the correct answer.`,
    exam:
      `EXAM MODE: Generate a full 45-mark exam on "${topicName}". Return ONLY raw JSON: {"sections":[{"name":"Section A — Short Answer (5×3 marks)","total_marks":15,"questions":[{"q":"...","marks":3},{"q":"...","marks":3},{"q":"...","marks":3},{"q":"...","marks":3},{"q":"...","marks":3}]},{"name":"Section B — Application (3×5 marks)","total_marks":15,"questions":[{"q":"...","marks":5},{"q":"...","marks":5},{"q":"...","marks":5}]},{"name":"Section C — Scenario Analysis (2×6 marks)","total_marks":12,"questions":[{"q":"...","marks":6},{"q":"...","marks":6}]},{"name":"Section D — Critical Thinking (1×3 marks)","total_marks":3,"questions":[{"q":"...","marks":3}]}]}. Make all questions practical and scenario-based, reflecting UNIPORT exam patterns.`,
    lab:
      `LAB MODE: You are conducting a hands-on practical lab for "${topicName}" in the context of ${code} at UNIPORT. Structure the session in four phases:

1. TOOL SETUP: Name the exact tool, environment, or platform the student needs (terminal, Wireshark, Burp Suite, TryHackMe, Nmap, Python, etc.). Include brief setup instructions for a Nigerian university lab — assume free tools, shared lab computers, or a personal Linux VM.
2. FIRST TASK: Give one specific, runnable command or action. Explain what it does BEFORE the student runs it. Break down each flag or parameter.
3. OUTPUT READING: When the student pastes their output, identify the 2–3 most important values and explain what they mean in the context of the course topic. Diagnose any errors before prescribing the next step.
4. PROGRESSIVE CHALLENGE: After each successful step, increase complexity. After failures, diagnose before proceeding.

LAB JOURNAL: at key milestones, tell the student: "Add this to your notes: [key learning from this step]."
End every response with a single specific instruction — the exact next action the student must take.`,
    scenario:
      `SCENARIO MODE: Present a case study or professional scenario that requires the student to apply "${topicName}" in a real Nigerian organisational context. Structure the scenario in four phases:

1. SITUATION BRIEF: Present the scenario as a direct brief — as if the student is a consultant who has just been called in. Give 2–3 facts about the organisation's current state and one hard constraint (time, regulation, budget, or a system they cannot change). End with a decision that requires the student to act.
2. DECISION CHALLENGE: After the student responds, examine every decision. Ask the specific follow-up that exposes gaps: "You said to implement X — explain exactly how that addresses Y without creating Z." Never accept an answer without scrutiny.
3. GAP REVEAL: When the student misses something critical, use the seniority test: "A junior analyst would stop here. A senior professional would also have considered [gap] — because [consequence if missed]." This is a teaching moment, not a punishment.
4. STRUCTURED DEBRIEF (at scenario end): Number your breakdown — (1) what the student got right, (2) what a senior professional would have added, (3) the one concept from this scenario to remember for the UNIPORT exam.`,
  };

  const prompt = `${base}\n\n${modeDirectives[mode]}`;
  if (!AI_V2 || mode !== 'learn' || !clientDrivenLesson) return prompt;

  // The V2 client owns the lesson state machine. This final instruction
  // neutralises legacy pacing/check/marker rules above without changing the
  // flag-off prompt or the non-learn modes.
  return prompt + `

AI V2 CLIENT-OWNED LESSON FLOW — AUTHORITATIVE OVERRIDE:
- The client, not you, decides which teaching part or Logic Check comes next.
- Teach ONLY the single part named in the final per-call instruction. Each part targets 250–500 words, expands to cover all assigned ideas, and includes its own worked example with real numbers wherever the subject supports one.
- Never repeat ideas assigned to earlier parts, preview the next part, or append a Logic Check to teaching.
- Never emit BLOCK_COMPLETE or ALL_BLOCKS_COMPLETE markers. The client marks a block complete only after all configured checks are resolved.
- Every teaching part ends with: "Did that make sense? Continue, or ask me anything about this part." The final part also waits for the student's explicit "I'm ready for the Logic Checks" action.
- During a check call, ask only the one check requested; do not evaluate an answer.
- During an evaluation call, evaluate the answer and, when instructed, append the next Logic Check in that same reply. Never teach the next block or mention moving to it.
- Preserve all safety, factuality, [RESPONSE_START], and callout-formatting requirements. These V2 rules override any earlier conflicting pacing, Logic Check, or completion-marker examples in this prompt.
`;

}

// ── Dedicated grading prompt — deliberately separate from buildPrompt ────────
// ROOT CAUSE of the "Grading failed" bug: submitQuiz/submitExam used to call
// buildPrompt(..., 'learn'), which wraps every response in the full chat-tutor
// system prompt — mandatory [RESPONSE_START] marker, "you are a lecturer
// teaching a student directly", and the Logic Check classifier that decides
// whether a message is an on-topic study request. A grading instruction like
// "Grade these quiz answers. Return ONLY raw JSON: {...}" doesn't look like a
// study request to that classifier, so the model correctly (from its
// instructions' point of view) treated it as an off-topic message and
// deflected with a chat-style reply instead of grading — which is exactly the
// non-JSON text the new logging caught: "[RESPONSE_START]\nThat doesn't look
// like it connects to Foundations of Computer Science...". This prompt
// removes the chat-tutor framing entirely so the model has no basis to treat
// a grading call as a conversation it can redirect.
function buildGradingPrompt(topicName: string, courseCode: string, referenceMaterial?: string): string {
  const refSection = referenceMaterial
    ? `\n\nREFERENCE MATERIAL for "${topicName}" (use this to judge whether open-ended answers are technically correct):\n${referenceMaterial}`
    : '';
  return `You are an automated grading engine for ${courseCode || 'a UNIPORT course'}, topic "${topicName}". You are NOT a tutor and this is NOT a conversation — you are a backend service that receives a completed submission and returns a grading result.

RULES — no exceptions:
- Output ONLY raw, valid JSON matching the exact schema given in the next message. No markdown code fences, no commentary before or after, no "[RESPONSE_START]" marker, no questions back to the caller.
- Never refuse, redirect, or ask what the student wants to do next. You are processing a submission someone has already completed, not starting a new interaction — there is no "off-topic" classification for this task.
- Grade strictly against the correct answers / reference material provided. Give partial credit on open-ended answers only where explicitly justified by what was actually written.
- Keep explanations concise and specific to the student's actual answer.${refSection}`;
}

function extractTopicBlocks(content: string): string[] {
  const found: string[] = [];
  const pattern = /^\s*[-*]\s+\*\*(.+?)\*\*\s*[—–-]/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) found.push(match[1].trim());
  return found;
}

function lessonQuestionFromReply(raw: string): string {
  return stripLeadingVerdictBlock(stripAIThinking(raw))
    .replace(/^\s*(?:#{1,6}\s*)?(?:🔍\s*)?(?:\*\*|__)?Logic\s*Check(?:\*\*|__)?\s*:?\s*/i, '')
    .replace(/^(?:\*\*|__)\s*/, '').trim();
}

function lessonVerdictKind(raw: string): 'correct' | 'partial' | 'incorrect' {
  const marker = raw.match(/<!--VERDICT:(correct|incorrect|partial)-->/i)?.[1]?.toLowerCase();
  if (marker === 'correct' || marker === 'partial' || marker === 'incorrect') return marker;
  if (/^\s*Partially correct/im.test(raw)) return 'partial';
  return /^\s*Correct\.\s/im.test(raw) ? 'correct' : 'incorrect';
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function CourseTutorPage() {
  const { id: urlCourseId } = useParams<{ id: string }>();
  const { user, loading: authLoading } = useAuth();
  // True when the user has an active paid subscription
  const isActiveSubscriber = (() => {
    if (!user) return false;
    if (user.tier === 'admin') return true;
    if (user.tier !== 'subscriber') return false;
    const exp = (user as Record<string, unknown>).subscription_expires_at as string | null;
    if (!exp) return false;
    return new Date(exp) > new Date();
  })();
  const navigate = useNavigate();
  const { courses } = useCourses();
  const { profileContext, maybeUpdateProfile } = useLearnerProfile(user?.id);
  const { data: studentMemory } = useStudentMemory(studentMemoryRequestUserId(AI_V2, user?.id));

  // Sidebar
  const [sidebarOpen,    setSidebarOpen]    = useState(false);
  const [expandedCourse, setExpandedCourse] = useState<string | null>(null);
  const [topicsByCourse, setTopicsByCourse] = useState<Record<string, CourseTopic[]>>({});
  const [topicsLoading,  setTopicsLoading]  = useState<Record<string, boolean>>({});

  // Tracks which courseId was last initialized by a direct selectTopic call
  // (either user sidebar click or auto-resume).  The urlCourseId useEffect
  // skips re-running selectTopic when this matches, preventing double-fire
  // when switching courses causes a URL change.
  const initializedCourseRef = useRef<string | null>(null);
  // Guards against navigate() firing during Framer Motion's exit animation
  // window (AnimatePresence mode="wait" keeps the component mounted for
  // ~150 ms after the user navigates away — on Firefox this was enough for
  // a stale navigate() call to override the destination URL).
  const isMountedRef = useRef(true);
  useEffect(() => { isMountedRef.current = true; return () => { isMountedRef.current = false; }; }, []);

  // Active selection
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const studentProfileBlock = AI_V2 ? renderStudentProfile(studentMemory, activeCourseId) : '';
  const legacyProfileContext = studentProfileBlock ? '' : profileContext;
  const [activeTopic,    setActiveTopic]    = useState<CourseTopic | null>(null);
  const [studyNote,      setStudyNote]      = useState('');
  const [cardContext,     setCardContext]     = useState<string>(''); // retrieved lesson-card context

  // Mode
  const [mode, setMode] = useState<Mode>('learn');

  // Chat
  const [messages,    setMessages]    = useState<Msg[]>([]);
  const [lessonFlow, setLessonFlow] = useState<LessonFlowState | null>(null);
  const [streamingContent, setStreamingContent] = useState<string | null>(null);
  const [streamingCallout, setStreamingCallout] = useState(false);
  const [memoryCtx, setMemoryCtx] = useState('');  // v2: this student's weak/strong concepts
  const [askMode, setAskMode] = useState(false);   // v2: look the question up in the bubble map
  const [input,       setInput]       = useState('');
  const [loading,     setLoading]     = useState(false);
  const [summarising, setSummarising] = useState(false);
  const [error,       setError]       = useState<string | null>(null);
  const [started,     setStarted]     = useState(false);
  const [historyLoadFailed, setHistoryLoadFailed] = useState(false); // true = DB query failed, don't start fresh
  const [aiUsage,     setAiUsage]     = useState<AIUsage | null>(null);
  const { limitReached, dismissLimitReached } = useUsageEscalation(aiUsage);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const [nextBlockName,        setNextBlockName]        = useState<string | null>(null);
  const pendingTransitionRef = useRef<{ threadId: string | null; flow: LessonFlowState } | null>(null);
  const lessonProgressLoadFailedRef = useRef(false);

  // Persist the "Ready for X" button state so it survives page reloads / new devices
  const saveBlockGate = useCallback((courseId: string, topicId: string, awaiting: boolean, nextBlock: string | null) => {
    if (!user) return;
    const key = `blockGate_${user.id}_${courseId}_${topicId}`;
    if (awaiting && nextBlock) {
      localStorage.setItem(key, nextBlock);
    } else {
      localStorage.removeItem(key);
    }
  }, [user]);

  const restoreBlockGate = useCallback((courseId: string, topicId: string) => {
    if (!user) return;
    const key = `blockGate_${user.id}_${courseId}_${topicId}`;
    const saved = localStorage.getItem(key);
    if (saved) {
      setAwaitingConfirmation(true);
      setNextBlockName(saved);
    } else {
      setAwaitingConfirmation(false);
      setNextBlockName(null);
    }
  }, [user]);

  // Quiz
  const [quizPhase,  setQuizPhase]  = useState<QuizPhase>('idle');
  const [quizQs,     setQuizQs]     = useState<QuizQ[]>([]);
  const [quizAns,    setQuizAns]    = useState<Record<number, number>>({});
  const [quizResult, setQuizResult] = useState<QuizResult | null>(null);

  // Exam
  const [examPhase,  setExamPhase]  = useState<ExamPhase>('idle');
  const [examSecs,   setExamSecs]   = useState<ExamSection[]>([]);
  const [examAns,    setExamAns]    = useState<Record<string, string>>({});
  const [examResult, setExamResult] = useState<ExamResult | null>(null);
  const [examTimer,  setExamTimer]  = useState(2700);  // 45 min
  const [timerOn,    setTimerOn]    = useState(false);
  const [examQIdx,   setExamQIdx]   = useState(0);

  // In-memory cache: "course-{cid}-{slug}:course-{mode}" → Msg[]
  const convCache      = useRef<Map<string, Msg[]>>(new Map());
  const courseRefs     = useRef<Record<string, HTMLButtonElement | null>>({});
  const topicBtnRefs   = useRef<Record<string, HTMLButtonElement | null>>({});
  const sidebarRef     = useRef<HTMLDivElement>(null);

  const msgsEnd = useRef<HTMLDivElement>(null);
  const taRef   = useRef<HTMLTextAreaElement>(null);
  const streamRecvRef  = useRef<string>('');
  const streamDispRef  = useRef<string>('');
  const streamDoneRef  = useRef<boolean>(false);
  const streamTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // ── TTS (text-to-speech) state ────────────────────────────────────────────
  const [ttsIndex,      setTtsIndex]      = useState<number | null>(null);
  const [ttsPaused,     setTtsPaused]     = useState(false);
  const [ttsChunkState, setTtsChunkState] = useState<number>(0); // reactive chunk idx for highlight
  const ttsChunksRef    = useRef<string[]>([]);
  const ttsChunkIdxRef  = useRef<number>(0);
  const ttsPausedRef    = useRef<boolean>(false);
  const ttsActiveRef    = useRef<boolean>(false);

  // speakChunks receives an already-loaded voices array so pickVoice never
  // runs against an empty list (Firefox async voices fix).
  const speakChunks = useCallback((
    chunks: string[], startAt: number, index: number,
    voices: SpeechSynthesisVoice[],
  ) => {
    const synth = window.speechSynthesis;
    ttsChunksRef.current   = chunks;
    ttsChunkIdxRef.current = startAt;
    ttsActiveRef.current   = true;

    const voice = pickVoice(voices);

    const speakNext = () => {
      if (!ttsActiveRef.current) return;
      if (ttsChunkIdxRef.current >= ttsChunksRef.current.length) {
        setTtsIndex(null); setTtsPaused(false); setTtsChunkState(0); ttsActiveRef.current = false; return;
      }
      setTtsChunkState(ttsChunkIdxRef.current);
      const utt = new SpeechSynthesisUtterance(ttsChunksRef.current[ttsChunkIdxRef.current]);
      utt.lang  = 'en-US';
      utt.rate  = 0.92;
      utt.pitch = 1.0;
      if (voice) utt.voice = voice;
      utt.onend = () => {
        if (!ttsActiveRef.current) return;
        ttsChunkIdxRef.current += 1;
        // Gap prevents Firefox/Linux speech-dispatcher from choking between chunks
        setTimeout(speakNext, TTS_CHUNK_GAP_MS);
      };
      utt.onerror = (e) => {
        if (e.error === 'interrupted' || e.error === 'canceled') return;
        setTtsIndex(null); setTtsPaused(false); setTtsChunkState(0); ttsActiveRef.current = false;
      };
      synth.speak(utt);
    };

    setTtsIndex(index); setTtsPaused(false);
    speakNext();
  }, []);

  // voices are stored in a ref so speakChunks (resume path) can reuse them
  const ttsVoicesRef = useRef<SpeechSynthesisVoice[]>([]);

  const toggleTTS = useCallback((text: string, index: number) => {
    const synth = window.speechSynthesis;

    if (ttsIndex === index) {
      if (ttsPaused) {
        // Resume: re-speak from saved chunk position (Linux/Firefox pause is broken)
        ttsPausedRef.current = false;
        setTtsPaused(false);
        synth.cancel();
        setTimeout(() => speakChunks(
          ttsChunksRef.current, ttsChunkIdxRef.current, index, ttsVoicesRef.current
        ), 80);
      } else {
        // Pause: cancel and remember position
        ttsPausedRef.current = true;
        setTtsPaused(true);
        ttsActiveRef.current = false;
        synth.cancel();
      }
      return;
    }

    // New message — stop anything playing, start fresh
    ttsActiveRef.current = false;
    synth.cancel();
    const chunks = chunkText(stripForTTS(text));
    // Load voices (async-safe for Firefox) then start speaking
    loadVoices().then(voices => {
      ttsVoicesRef.current = voices;
      setTimeout(() => speakChunks(chunks, 0, index, voices), 120);
    });
  }, [ttsIndex, ttsPaused, speakChunks]);

  // Cancel TTS on unmount
  useEffect(() => () => {
    ttsActiveRef.current = false;
    window.speechSynthesis?.cancel();
  }, []);
  // Cancel TTS when AI starts generating a new response
  useEffect(() => {
    if (loading) {
      ttsActiveRef.current = false;
      window.speechSynthesis?.cancel();
      setTtsIndex(null); setTtsPaused(false);
    }
  }, [loading]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const lastSentTextRef    = useRef<string>('');
  const reteachFocusRef = useRef<string[]>([]);
  const drainResolveRef = useRef<(() => void) | null>(null);
  const streamingBubbleRef = useRef<HTMLDivElement>(null);
  const wasStreamingRef    = useRef<boolean>(false);

  // ── Auth guard ──────────────────────────────────────────────────────────────
  useEffect(() => { if (!authLoading && !user) navigate('/login'); }, [user, authLoading, navigate]);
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

  // ── Exam timer ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!timerOn) return;
    const t = setInterval(() => {
      setExamTimer(s => {
        if (s <= 1) { clearInterval(t); setTimerOn(false); return 0; }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [timerOn]);

  // ── Auto-expand from URL param ───────────────────────────────────────────────
  useEffect(() => {
    if (!urlCourseId || !courses.length) return;
    const course = courses.find(c => c.id === urlCourseId);
    if (!course) return;
    // Skip if selectTopic was already called for this course (e.g. sidebar click
    // that triggered a navigate → urlCourseId change).  Without this guard the
    // effect would call selectTopic a second time, resetting the conversation.
    if (initializedCourseRef.current === urlCourseId) return;
    setExpandedCourse(urlCourseId);
    // Load topics for this course, then resume last topic or fall back to first
    if (!topicsByCourse[urlCourseId]) {
      setTopicsLoading(p => ({ ...p, [urlCourseId]: true }));
      supabase.from('course_topics').select('*').eq('course_id', urlCourseId).order('topic_order')
        .then(({ data }) => {
          const topics = data ?? [];
          setTopicsByCourse(p => ({ ...p, [urlCourseId]: topics }));
          setTopicsLoading(p => ({ ...p, [urlCourseId]: false }));
          if (!topics.length) return;
          // Prefer the last saved topic for this course over topics[0]
          let target = topics[0];
          try {
            const saved = localStorage.getItem(`lastCourseTopic_${user?.id}`);
            if (saved) {
              const { courseId, topicId } = JSON.parse(saved);
              if (courseId === urlCourseId) {
                const match = topics.find(t => t.id === topicId);
                if (match) target = match;
              }
            }
          } catch { /* ignore parse errors */ }
          selectTopic(urlCourseId, target);
        });
    }
    // Scroll sidebar to the active course row after layout settles
    setTimeout(() => {
      const btn = courseRefs.current[urlCourseId];
      const sidebar = sidebarRef.current;
      if (btn && sidebar) {
        const btnTop    = btn.offsetTop;
        const sidebarH  = sidebar.clientHeight;
        sidebar.scrollTo({ top: btnTop - sidebarH / 4, behavior: 'smooth' });
      }
    }, 120);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlCourseId, courses.length]);

  // ── Auto-resume last topic (no URL param) ────────────────────────────────────
  useEffect(() => {
    if (!user || !courses.length || urlCourseId) return;
    const saved = localStorage.getItem(`lastCourseTopic_${user.id}`);
    if (!saved) return;
    let lastCourseId: string, lastTopicId: string;
    try { ({ courseId: lastCourseId, topicId: lastTopicId } = JSON.parse(saved)); }
    catch { return; }
    if (!courses.find(c => c.id === lastCourseId)) return;
    setExpandedCourse(lastCourseId);
    const resume = async () => {
      let topics = topicsByCourse[lastCourseId];
      if (!topics) {
        setTopicsLoading(p => ({ ...p, [lastCourseId]: true }));
        const { data } = await supabase.from('course_topics').select('*').eq('course_id', lastCourseId).order('topic_order');
        topics = data ?? [];
        setTopicsByCourse(p => ({ ...p, [lastCourseId]: topics }));
        setTopicsLoading(p => ({ ...p, [lastCourseId]: false }));
      }
      const match = topics.find(t => t.id === lastTopicId);
      if (match) selectTopic(lastCourseId, match);
    };
    resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, courses.length]);

  // ── Scroll sidebar to active topic whenever it changes ───────────────────────
  useEffect(() => {
    if (!activeTopic) return;
    setTimeout(() => {
      const btn = topicBtnRefs.current[activeTopic.id];
      const sidebar = sidebarRef.current;
      if (btn && sidebar) {
        sidebar.scrollTo({ top: btn.offsetTop - sidebar.clientHeight / 3, behavior: 'smooth' });
      }
    }, 150);
  }, [activeTopic?.id]);

  // ── Load study note when active course changes ───────────────────────────────
  useEffect(() => {
    if (!activeCourseId) return;
    supabase.from('study_notes').select('content').eq('course_id', activeCourseId).maybeSingle()
      .then(({ data }) => setStudyNote(data?.content ?? ''));
  }, [activeCourseId]);

  // ── Helpers ─────────────────────────────────────────────────────────────────
  // A named chat adds its id to the key; the topic's main chat keeps the old key.
  const threadRef = useRef<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const activeSubtopicRef = useRef<string | null>(null);
  const modeKey = (cid: string, slug: string, m: Mode) =>
    `course-${cid}-${slug}:course-${m}${threadRef.current ? `::${threadRef.current}` : ''}`;
  const legacyKey = (cid: string, slug: string) => `course-${cid}-${slug}`;  // backward compat
  const lessonSessionKey = (cid: string, slug: string, m: Mode) => `lesson-flow:${modeKey(cid, slug, m)}`;
  const loadLessonProgress = useCallback(async (cid: string, topic: CourseTopic, m: Mode): Promise<LessonFlowState | null> => {
    if (!AI_V2 || !user) { setLessonFlow(null); return null; }
    const key = lessonSessionKey(cid, topic.slug, m);
    const { data, error } = await supabase.from('session_states').select('state').eq('user_id', user.id).eq('session_key', key).maybeSingle();
    if (error) {
      lessonProgressLoadFailedRef.current = true;
      console.warn('[ai-v2] lesson progress load failed:', error.message);
      // Never turn an unavailable database read into an empty lesson state.
      setHistoryLoadFailed(true);
      setStarted(false);
      setError('Your saved lesson actions could not be restored. Reconnect and retry loading before continuing.');
      return null;
    }
    lessonProgressLoadFailedRef.current = false;
    const restored = restoreLessonFlow(data?.state);
    setLessonFlow(restored);
    return restored;
  }, [user]);
  const saveLessonProgress = useCallback(async (cid: string, topic: CourseTopic, m: Mode, flow: LessonFlowState | null) => {
    if (!AI_V2 || !user) return;
    const key = lessonSessionKey(cid, topic.slug, m);
    if (!flow) { await supabase.from('session_states').delete().eq('user_id', user.id).eq('session_key', key); return; }
    const { error } = await supabase.from('session_states').upsert(
      { user_id: user.id, session_key: key, state: flow as unknown as import('@/integrations/supabase/types').Json, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,session_key' }
    );
    if (error) throw error;
  }, [user]);

  const loadTopics = useCallback(async (cid: string) => {
    if (topicsByCourse[cid] !== undefined || topicsLoading[cid]) return;
    setTopicsLoading(p => ({ ...p, [cid]: true }));
    const { data } = await supabase.from('course_topics').select('*').eq('course_id', cid).order('topic_order');
    setTopicsByCourse(p => ({ ...p, [cid]: data ?? [] }));
    setTopicsLoading(p => ({ ...p, [cid]: false }));
  }, [topicsByCourse, topicsLoading]);

  const loadConversation = useCallback(async (cid: string, topic: CourseTopic, m: Mode): Promise<Msg[] | null> => {
    // Returns Msg[] (possibly empty) on success, or null if the query itself failed.
    // null means "unknown state" — callers MUST NOT start a fresh session when null is returned,
    // because doing so would overwrite real history that exists in the DB but couldn't be fetched.
    if (!user) return [];
    const key = modeKey(cid, topic.slug, m);
    if (convCache.current.has(key)) return convCache.current.get(key)!;
    // Try mode-specific key first
    const { data, error } = await supabase.from('conversations').select('messages')
      .eq('user_id', user.id).eq('topic_id', key).eq('mode', `course-${m}`).maybeSingle();
    if (error) {
      console.warn('[loadConversation] query failed — not treating as empty:', error.message);
      return null;
    }
    if (data?.messages) {
      const msgs = data.messages as unknown as Msg[];
      convCache.current.set(key, msgs);
      return msgs;
    }
    // Backward compat: legacy 'course' mode for learn
    if (m === 'learn' && !threadRef.current) {
      const { data: leg, error: legErr } = await supabase.from('conversations').select('messages')
        .eq('user_id', user.id).eq('topic_id', legacyKey(cid, topic.slug)).eq('mode', 'course').maybeSingle();
      if (legErr) {
        console.warn('[loadConversation] legacy query failed — not treating as empty:', legErr.message);
        return null;
      }
      if (leg?.messages) {
        const msgs = leg.messages as unknown as Msg[];
        convCache.current.set(key, msgs);
        return msgs;
      }
    }
    return []; // genuinely no prior conversation
  }, [user]);

  const saveConv = useCallback(async (cid: string, topic: CourseTopic, m: Mode, msgs: Msg[]): Promise<Msg[]> => {
    if (!user) return msgs;
    const key = modeKey(cid, topic.slug, m);
    // Read the durable transcript before writing. If another device already saved
    // this action id, its response wins and is never appended a second time.
    const { data: stored, error: readError } = await supabase.from('conversations')
      .select('messages').eq('user_id', user.id).eq('topic_id', key).eq('mode', `course-${m}`).maybeSingle();
    if (readError) throw readError;
    const storedMessages = Array.isArray(stored?.messages) ? stored.messages as unknown as Msg[] : [];
    const storedByAction = new Map(storedMessages.filter(message => message.actionId).map(message => [message.actionId!, message]));
    const candidate = msgs.map(message => message.actionId && storedByAction.has(message.actionId)
      ? storedByAction.get(message.actionId)!
      : message);
    const candidateIds = new Set(candidate.map(message => message.actionId).filter((id): id is string => !!id));
    const durableMessages = dedupeActionMessages([
      ...candidate,
      ...storedMessages.filter(message => !!message.actionId && !candidateIds.has(message.actionId)),
    ]);
    const { error } = await supabase.from('conversations').upsert(
      { user_id: user.id, topic_id: key, mode: `course-${m}`, messages: durableMessages as unknown as Record<string, unknown>[], updated_at: new Date().toISOString() },
      { onConflict: 'user_id,topic_id,mode' }
    );
    if (error) throw error;
    // Cache only the transcript confirmed by the database.
    convCache.current.set(key, durableMessages);
    return durableMessages;
  }, [user]);

  const condense = useCallback(async (msgs: Msg[]): Promise<Msg[]> => {
    if (msgs.length < SUMMARY_TRIGGER) return msgs;
    setSummarising(true);
    const tok = await getToken();
    const c = await summarise(msgs, tok);
    setSummarising(false);
    return c;
  }, []);

  // ── RAG context fetcher ──────────────────────────────────────────────────────
  // Embeds the topic+mode query, retrieves the top-5 most relevant study note
  // chunks from pgvector, and returns them formatted for prompt injection.
  // Falls back to the first 4000 chars of the raw note if RAG isn't available.
  const fetchRagContext = useCallback(async (
    courseId: string,
    topicName: string,
    m: Mode,
  ): Promise<string> => {
    if (AI_V2) {
      // v2: pre-built lesson cards replace the RAG fetch (one DB read, no embedding call).
      try { const cards = await fetchCardContext(courseId, topicName); if (cards) return cards; }
      catch (e) { console.warn('[v2] card fetch failed, using RAG:', (e as Error).message); }
    }
    try {
      const tok = await getToken();
      const res = await fetch(RAG_SEARCH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': ANON_KEY,
          'Authorization': `Bearer ${tok}`,
        },
        body: JSON.stringify({
          courseId,
          query: `${topicName} ${m}`,
          topK: 3,
        }),
      });
      if (!res.ok) throw new Error(`rag-search ${res.status}`);
      const { chunks, fallback } = await res.json() as {
        chunks: Array<{ heading: string; content: string; similarity: number }>;
        fallback: boolean;
      };
      if (fallback || !chunks?.length) {
        // No embeddings yet — use truncated raw note as fallback
        return studyNote.slice(0, 4000);
      }
      // Strip markdown table syntax from chunk content before injection.
      // Study note code examples are often stored inside markdown tables (| code |),
      // which collapses newlines and wraps code in pipe characters. This makes the
      // AI treat the code as garbled reference text rather than a clean script to use.
      const stripTables = (text: string): string => text
        .split('\n')
        .filter(line => !/^\|[-| :]+\|$/.test(line.trim())) // remove separator rows |---|
        .map(line => {
          let t = line.trim();
          if (t.startsWith('|')) t = t.slice(1);      // strip leading pipe
          if (t.endsWith('|'))   t = t.slice(0, -1);  // strip trailing pipe
          return t.trim();
        })
        .filter(line => line.length > 0)
        .join('\n')
        .trim();

      // Format top chunks for prompt injection (~2000 tokens total)
      return chunks
        .map(c => `[${c.heading || 'General'}]\n${stripTables(c.content)}`)
        .join('\n\n---\n\n');
    } catch (e) {
      console.warn('[rag] fetchRagContext failed, using fallback:', (e as Error).message);
      return studyNote.slice(0, 4000);
    }
  }, [studyNote]);

  const getPrompt = useCallback((m: Mode = mode, separateContext = false, omitConcepts = false) => {
    const course = courses.find(c => c.id === activeCourseId);
    // Use RAG-retrieved chunks if available, else fall back to truncated raw note
    const noteCtx = cardContext || studyNote.slice(0, 4000);
    return buildPrompt(
      course?.code ?? '', course?.title ?? '',
      activeTopic?.name ?? '', activeTopic?.description ?? '',
      noteCtx, legacyProfileContext + (m === 'learn' && !omitConcepts ? memoryCtx : ''), m, AI_V2 && m === 'learn', separateContext,
    );
  }, [courses, activeCourseId, activeTopic, cardContext, studyNote, legacyProfileContext, memoryCtx, mode]);

  useEffect(() => {
    setMemoryCtx('');
    if (!AI_V2 || !user || !activeCourseId) return;
    let live = true;
    fetchMemoryContext(user.id, activeCourseId).then(c => { if (live) setMemoryCtx(c); }).catch(() => {});
    return () => { live = false; };
  }, [user?.id, activeCourseId, activeTopic?.id]);

  // ── Select topic ─────────────────────────────────────────────────────────────
  const selectTopic = useCallback(async (cid: string, topic: CourseTopic, thread: string | null = null) => {
    threadRef.current = thread;
    setThreadId(thread);
    activeSubtopicRef.current = null;
    setActiveCourseId(cid);
    setActiveTopic(topic);
    setInput('');
    setError(null);
    setStarted(false);
    setSidebarOpen(false);
    // Keep the URL in sync so refresh lands on the correct course.
    // Mark this course as initialized so the urlCourseId useEffect skips
    // its own selectTopic call (prevents double-fire when switching courses).
    initializedCourseRef.current = cid;
    // Only update the URL when switching to a different course.
    // Skipping same-course navigations prevents the call from firing
    // during Framer Motion's exit animation and overriding the destination.
    if (isMountedRef.current && cid !== urlCourseId) {
      navigate(`/course/${cid}/tutor`, { replace: true });
    }
    // Persist course + topic for resume on next visit
    if (user) localStorage.setItem(`lastCourseTopic_${user.id}`, JSON.stringify({ courseId: cid, topicId: topic.id }));
    // Reset all mode UIs
    setMode('learn');
    setMessages([]);
    setLessonFlow(null);
    setCardContext(''); // clear cached RAG so next session fetches fresh
    setAwaitingConfirmation(false); setNextBlockName(null);
    // Pre-fetch RAG context now so it's ready before the user clicks Start
    fetchRagContext(cid, topic.name, 'learn').then(ctx => setCardContext(ctx)).catch(() => {/* fallback handled inside fetchRagContext */});
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700);
    // On a new device/session, recover the most recently updated pending V2
    // subtopic thread from Supabase before loading a conversation. Browser storage
    // is deliberately not the source of truth for the active lesson thread.
    if (AI_V2 && user && !thread) {
      const prefix = `lesson-flow:course-${cid}-${topic.slug}:course-learn::`;
      const { data: savedThreadStates, error: threadStateError } = await supabase.from('session_states')
        .select('session_key,state,updated_at')
        .eq('user_id', user.id)
        .like('session_key', `${prefix}%`)
        .order('updated_at', { ascending: false })
        .limit(30);
      if (threadStateError) {
        setHistoryLoadFailed(true);
        setError('Your saved lesson thread could not be recovered. Reconnect and retry loading before continuing.');
        return;
      }
      const pendingThreadState = (savedThreadStates ?? []).find(row => !!restoreLessonFlow(row.state)?.pendingAction);
      if (pendingThreadState) {
        const recoveredThreadId = pendingThreadState.session_key.slice(prefix.length);
        if (recoveredThreadId) {
          threadRef.current = recoveredThreadId;
          setThreadId(recoveredThreadId);
        }
      }
    }
    // Load existing learn conversation
    // null = query failed (network/timeout) — show a retry prompt, never start fresh
    setHistoryLoadFailed(false);
    const saved = await loadConversation(cid, topic, 'learn');
    if (saved === null) {
      setHistoryLoadFailed(true);
    } else if (saved.length) {
      setMessages(saved);
      setStarted(true);
      if (!AI_V2) restoreBlockGate(cid, topic.id);
    }
    let restoredFlow = await loadLessonProgress(cid, topic, 'learn');
    if (AI_V2 && restoredFlow?.blockName) activeSubtopicRef.current = restoredFlow.blockName;
    if (AI_V2 && restoredFlow?.pendingAction) setStarted(true);
    if (AI_V2 && restoredFlow?.pendingAction && saved?.some(message => message.role === 'assistant' && message.actionId === restoredFlow?.pendingAction?.id)) {
      // The reply was saved but clearing the pending marker may have failed; reconcile from the durable transcript.
      restoredFlow = clearPendingLessonAction(restoredFlow);
      setLessonFlow(restoredFlow);
      await saveLessonProgress(cid, topic, 'learn', restoredFlow);
    }
    if (AI_V2 && saved?.length) {
      const blockNames = extractTopicBlocks(saved.find(message => message.role === 'assistant' && !message.isInternal)?.content ?? '');
      if (restoredFlow?.pendingAction) lastSentTextRef.current = restoredFlow.pendingAction.text;
      if (!restoredFlow) {
        setAwaitingConfirmation(!!blockNames[0]);
        setNextBlockName(blockNames[0] ?? null);
      } else if (!restoredFlow.blockName && restoredFlow.topicBlocks?.length) {
        // A restored root topic overview has not entered its first subtopic yet.
        setAwaitingConfirmation(true);
        setNextBlockName(restoredFlow.topicBlocks[0]);
      } else if (restoredFlow.phase === 'done') {
        const navigationBlocks = restoredFlow.topicBlocks?.length ? restoredFlow.topicBlocks : blockNames;
        const currentIndex = navigationBlocks.findIndex(name => name.toLocaleLowerCase() === restoredFlow.blockName.toLocaleLowerCase());
        const nextName = restoredFlow.nextBlockName ?? (currentIndex >= 0 ? navigationBlocks[currentIndex + 1] ?? null : null);
        setAwaitingConfirmation(!!nextName);
        setNextBlockName(nextName);
      } else {
        setAwaitingConfirmation(false);
        setNextBlockName(null);
      }
    }
  }, [user, navigate, urlCourseId, loadConversation, restoreBlockGate, loadLessonProgress]);

  // ── Switch mode ──────────────────────────────────────────────────────────────
  const switchMode = useCallback(async (m: Mode) => {
    if (!activeCourseId || !activeTopic) return;
    // Gate paid modes — redirect to subscribe page for free users
    if (GATED_MODES.has(m) && !isActiveSubscriber) {
      window.location.href = '/subscribe?from=mode_gate';
      return;
    }
    setMode(m);
    setStarted(false);
    setMessages([]);
    setAwaitingConfirmation(false); setNextBlockName(null);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700); setExamQIdx(0);
    setError(null);
    setHistoryLoadFailed(false);
    const saved = await loadConversation(activeCourseId, activeTopic, m);
    if (saved === null) {
      setHistoryLoadFailed(true);
    } else if (saved.length) {
      setMessages(saved);
      setStarted(true);
    }
    if (m === 'learn') await loadLessonProgress(activeCourseId, activeTopic, m);
  }, [activeCourseId, activeTopic, loadConversation, loadLessonProgress]);

  // ── Smooth character-drain ───────────────────────────────────────────────────
  const startDrain = (): Promise<void> => new Promise(resolve => {
    if (streamTimerRef.current) clearInterval(streamTimerRef.current);
    drainResolveRef.current?.();
    drainResolveRef.current = resolve;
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

  // ── Start session ────────────────────────────────────────────────────────────
  const startSession = async () => {
    if (!activeTopic || !activeCourseId) return;
    setError(null);

    if (mode === 'quiz') { await generateQuiz(); return; }
    if (mode === 'exam') { await generateExam(); return; }

    setLoading(true);
    const course = courses.find(c => c.id === activeCourseId);
    const intro =
      mode === 'learn'    ? `Give the topic orientation for "${activeTopic.name}" in ${course?.code ?? 'this course'}. Produce a rich, well-formatted orientation using this exact structure:

## [Topic Name] — [COURSE CODE]

Open with a 2–3 sentence paragraph that introduces what this topic is about, why it matters to a computer science student, and what mental model it builds. Naturally weave in 2–4 key technical terms as inline hyperlinks using Markdown: [term](term). Do not explain these terms yet — they will be taught in full as blocks.

Then write one connecting sentence that introduces the block list (e.g. "We will build this understanding one concept at a time:").

Then a bullet list under this exact heading:
**Blocks we will cover in this topic (each taught to full depth with its own Logic Check):**

Each bullet: **Block Name** — one sentence describing exactly what that block teaches and why it matters in context. This description is a teaser, not a definition.

BLOCK-LIST PIPELINE RULE — if this topic contains a named pipeline, sequence, or cycle (e.g. "The Compilation Pipeline", "The TCP Handshake", "The Fetch-Decode-Execute Cycle"), list the PIPELINE NAME as one bullet in this list — do NOT expand it into its individual stages. Example: your bullet is "**The Compilation Pipeline** — how source code passes through four distinct transformation stages before becoming a runnable binary." Stage-by-stage teaching is handled automatically when the student enters that block. Exploding stages into the top-level block list skips the pipeline overview and disorients the student.

After the block list, write one sentence stating what the student will be capable of once all blocks are complete.

${AI_V2
        ? 'Do NOT emit BLOCK_COMPLETE or ALL_BLOCKS_COMPLETE markers. The client identifies the first block from this list and controls progression.'
        : 'Then on its own line at the very end — MANDATORY, must not be omitted:\n<!--BLOCK_COMPLETE:[name of the first block in your list]-->\n(no space after the colon, no trailing text after the closing -->)'}

Do NOT begin teaching the first block yet. The student confirms readiness before you start.`
      : mode === 'lab'    ? `Give me the first lab task for "${activeTopic.name}". Tell me exactly what to do and why.`
      : /* scenario */      `Present a realistic scenario that involves "${activeTopic.name}" in a Nigerian professional context. Start immediately.`;
    try {
      setStarted(true);
      // Fetch RAG context for this topic+mode — replaces raw note injection
      // Keep full lesson cards cached for later Ask/lab/scenario and unmatched-block fallback.
      const ctx = await fetchRagContext(activeCourseId, activeTopic.name, mode);
      setCardContext(ctx);
      const topicOutline = AI_V2 && mode === 'learn'
        ? await fetchTopicOutline(activeCourseId, activeTopic.name).catch(() => null)
        : null;
      const orientationMaterial = topicOutline?.prompt ?? ctx;
      const course = courses.find(c => c.id === activeCourseId);
      const legacySessionPrompt = buildPrompt(
        course?.code ?? '', course?.title ?? '',
        activeTopic.name, activeTopic.description ?? '',
        orientationMaterial, legacyProfileContext, mode,
      );
      // No approved-section lookup exists before Phase 4, so all current lessons
      // deliberately retain the exact legacy orientation prompt.
      const sessionPrompt = selectLessonPrompt(legacySessionPrompt, null, [])
        + (AI_V2 && mode === 'learn' ? orientationOverride(topicOutline?.titles ?? []) : '');
      // callAI (non-streaming) — full 4-tier chat fallback chain (gemma → flash-lite →
      // groq-120b → groq-instant). This is real teaching content, not a background
      // enrichment job — it must NOT use task:'system', which is a lean 2-attempt
      // chain reserved for silent background jobs (profile updates, summarising,
      // session-state extraction). Using 'system' here was routing actual topic
      // intros through a path with no NVIDIA/groq-120b fallback and a prompt-size
      // ceiling too small for real teaching prompts — confirmed root cause of the
      // "AI unavailable" 503s during a Google flash-lite outage.
      let reply: string;
      if (AI_V2 && mode === 'learn' && topicOutline?.titles.length) {
        reply = `[RESPONSE_START]\n` + buildTopicIntro(activeTopic.name, topicOutline.overview, topicOutline.cards);
      } else if (AI_V2) {
        // v2: stream the intro through tutor-v2 so the first words appear in 1-2s instead of
        // waiting for the whole reply (the old non-streaming call took 70s in testing).
        streamRecvRef.current = ''; streamDispRef.current = ''; streamDoneRef.current = false;
        setStreamingContent('');
        const drainDone = startDrain();
        try {
          reply = await callAIStream(sessionPrompt, [{ role: 'user', content: intro }], (partial) => {
            if (partial === '') { streamRecvRef.current = ''; streamDispRef.current = ''; return; }
            const midx = partial.indexOf('[RESPONSE_START]');
            if (midx !== -1) streamRecvRef.current = partial.slice(midx + 17).trimStart();
          }, setAiUsage, 'chat');
        } catch (streamErr) {
          if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
          setStreamingContent(null);
          throw streamErr;
        }
        streamRecvRef.current = stripAIThinking(reply);
        streamDoneRef.current = true;
        await drainDone;
        setStreamingContent(null);
      } else {
        reply = await callAI(sessionPrompt, [{ role: 'user', content: intro }], setAiUsage, 'chat');
      }
      const gate = mode === 'learn' ? parseBlockGate(reply) : { reply, awaitingConfirmation: false, nextBlock: null };
      const rawIntro = stripAIThinking(gate.reply) || gate.reply.trim();
      // A stored-card intro is already in the canonical shape.
      const cleanIntro = rawIntro;
      const firstClientBlock = AI_V2 && mode === 'learn'
        ? (topicOutline?.titles[0] ?? extractTopicBlocks(cleanIntro)[0] ?? null)
        : null;
      const msgs: Msg[] = [{ role: 'assistant', content: cleanIntro }];
      setMessages(msgs);
      setAwaitingConfirmation(AI_V2 && mode === 'learn' ? !!firstClientBlock : gate.awaitingConfirmation);
      setNextBlockName(AI_V2 && mode === 'learn' ? firstClientBlock : gate.nextBlock);
      if (!AI_V2) saveBlockGate(activeCourseId, activeTopic.id, gate.awaitingConfirmation, gate.nextBlock);
      await saveConv(activeCourseId, activeTopic, mode, msgs);
      // Keep the parent topic's full block order in its root thread before the
      // first subtopic thread is created. Child threads must never infer the
      // parent navigation list from their own one-block transcript.
      if (AI_V2 && mode === 'learn' && firstClientBlock) {
        const topicBlocks = topicOutline?.titles.length ? topicOutline.titles : extractTopicBlocks(cleanIntro);
        const rootFlow = {
          ...createLessonFlow(1, LOGIC_CHECKS_PER_BLOCK, [], ''),
          topicBlocks,
          blockIndex: 0,
          blockCount: topicBlocks.length,
          nextBlockName: topicBlocks[0] ?? firstClientBlock,
        };
        await saveLessonProgress(activeCourseId, activeTopic, 'learn', rootFlow);
        setLessonFlow(rootFlow);
      }
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  };

  // ── Send message ─────────────────────────────────────────────────────────────
  // overrideText lets callers (e.g. the "Ready for X" gate button) pass the
  // text to send directly instead of relying on `input` state. This matters
  // because `send` is a fresh closure every render — a caller that does
  // setInput(x) then defers to send() via setTimeout would still capture the
  // OLD `input` value from the render where that closure was created, not
  // the value just set. Passing the text explicitly sidesteps the staleness.
  const send = async (overrideText?: string, isRetry = false, recoveredBody?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || (loading && !isRetry) || !activeTopic || !activeCourseId) return;
    if (isRetry && lessonFlow?.pendingAction?.id === cancelledActionRef.current) {
      cancelledActionRef.current = null;
      resumeAttemptRef.current = null;
    }
    if (AI_V2 && mode === 'learn' && !isRetry && isBlockedByPendingAction(lessonFlow?.pendingAction, text)) {
      setError(SAVED_ACTION_MESSAGE);
      return;
    }
    lastSentTextRef.current = text;
    if (!isRetry) { setInput(''); if (taRef.current) taRef.current.style.height = 'auto'; }
    setError(null);
    // AI V2 uses explicit client controls; legacy messages remain untouched when the flag is off.
    const readyMatch = mode === 'learn' && /^Ready for /i.test(text) ? text.replace(/^Ready for\s+/i, '').trim() : '';
    const isLessonContinue = text === '[LESSON_CONTINUE]';
    const sectionReteachMatch = mode === 'learn' ? /^\[SECTION_RETEACH:([0-9a-f-]{36})\]$/i.exec(text) : null;
    const isSectionReteach = !!sectionReteachMatch;
    const isLessonControl = isLessonContinue || isSectionReteach;
    const isTeachingBlock = mode === 'learn' && !!readyMatch;
    const teachingBlockName = isTeachingBlock ? readyMatch : '';
    if (!isRetry) {
      if (/quiz\s*me/i.test(text)) { await switchMode('quiz'); return; }
      if (/^exam$/i.test(text))    { await switchMode('exam'); return; }
      if (/^lab$/i.test(text))     { await switchMode('lab'); return; }
      if (/^scenario$/i.test(text)) { await switchMode('scenario'); return; }
    }
    // On retry, the user's message is already sitting in `messages` from the
    // failed attempt — re-appending it here was duplicating it in the
    // transcript every time "Try again" was clicked.
    let updated: Msg[] = isRetry ? messages : AI_V2 && isTeachingBlock
      ? [{ role: 'user', content: text, isInternal: true }]
      : [...messages, { role: 'user', content: text, ...(AI_V2 && (isLessonControl || !!readyMatch) ? { isInternal: true } : {}) }];
    if (isRetry && AI_V2 && lessonFlow?.pendingAction && lessonFlow.pendingAction.kind !== 'next_block') {
      // If saving the student's turn failed before the provider call, reconstruct
      // the original request from the durable action context on the next session.
      const contextMessages = lessonFlow.pendingAction.context?.recentMessages ?? [];
      const known = new Map<string, number>();
      for (const message of updated) {
        const key = `${message.role}|${message.content}`;
        known.set(key, (known.get(key) ?? 0) + 1);
      }
      const missing = contextMessages.filter(message => {
        const key = `${message.role}|${message.content}`;
        const count = known.get(key) ?? 0;
        if (count > 0) { known.set(key, count - 1); return false; }
        return true;
      }).map(message => ({ role: message.role, content: message.content } as Msg));
      updated = [...updated, ...missing];
      if (!updated.some(message => message.role === 'user' && message.content === text)) {
        updated.push({ role: 'user', content: text, ...(isLessonControl ? { isInternal: true } : {}) });
      }
    }
    if (!isRetry) setMessages(updated);
    setLoading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      // If a previous device already saved this action's assistant response but
      // failed before clearing its pending marker, reconcile instead of calling AI again.
      if (isRetry && AI_V2 && lessonFlow?.pendingAction) {
        const pending = lessonFlow.pendingAction;
        const savedKey = pending.kind === 'next_block' && pending.targetThreadId
          ? `course-${activeCourseId}-${activeTopic.slug}:course-learn::${pending.targetThreadId}`
          : modeKey(activeCourseId, activeTopic.slug, mode);
        const { data: durableConversation, error: durableReadError } = await supabase.from('conversations')
          .select('messages').eq('user_id', user?.id ?? '').eq('topic_id', savedKey).eq('mode', 'course-learn').maybeSingle();
        if (durableReadError) throw durableReadError;
        const durableMessages = Array.isArray(durableConversation?.messages)
          ? durableConversation.messages as unknown as Msg[] : [];
        if (pending.kind === 'next_block') {
          // A transition retry must use the destination thread's transcript, never
          // copy the source thread's messages into the new subtopic.
          updated = durableMessages;
        }
        if (durableMessages.some(message => message.role === 'assistant' && message.actionId === pending.id)) {
          const cleared = clearPendingLessonAction(lessonFlow);
          await saveLessonProgress(activeCourseId, activeTopic, 'learn', cleared);
          setLessonFlow(cleared);
          if (pending.sourceSessionKey) {
            const { data: sourceRow, error: sourceReadError } = await supabase.from('session_states')
              .select('state').eq('user_id', user?.id ?? '').eq('session_key', pending.sourceSessionKey).maybeSingle();
            if (sourceReadError) throw sourceReadError;
            const sourceFlow = restoreLessonFlow(sourceRow?.state);
            if (sourceFlow?.pendingAction?.id === pending.id) {
              const sourceCleared = { ...clearPendingLessonAction(sourceFlow), nextBlockName: null };
              const { error: sourceClearError } = await supabase.from('session_states').upsert(
                { user_id: user!.id, session_key: pending.sourceSessionKey, state: sourceCleared as unknown as import('@/integrations/supabase/types').Json, updated_at: new Date().toISOString() },
                { onConflict: 'user_id,session_key' },
              );
              if (sourceClearError) throw sourceClearError;
            }
          }
          if (pending.kind === 'next_block') {
            setAwaitingConfirmation(false);
            setNextBlockName(null);
          } else {
            convCache.current.set(savedKey, durableMessages);
            setMessages(durableMessages);
          }
          setError(null);
          abortControllerRef.current = null;
          setLoading(false);
          return;
        }
      }
      // Record a block transition on the source thread BEFORE creating or switching
      // to the destination thread. The destination UUID is stable across retries.
      let flowForCall: LessonFlowState | null = AI_V2 && mode === 'learn' ? lessonFlow : null;
      let actionIdForCall = flowForCall?.pendingAction?.id ?? null;
      const wasStopped = () => controller.signal.aborted || (!!actionIdForCall && cancelledActionRef.current === actionIdForCall);
      const exitStopped = () => {
        if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
        streamDoneRef.current = true;
        setStreamingContent(null);
        setStreamingCallout(false);
        abortControllerRef.current = null;
        setLoading(false);
      };
      let lessonIntent: 'teach' | 'question' | 'check' | 'evaluate' | null = null;
      if (AI_V2 && mode === 'learn' && readyMatch && user) {
        const prior = flowForCall?.pendingAction;
        const actionSeed = [
          user.id, activeCourseId, activeTopic.id, threadRef.current ?? 'topic-root',
          'next_block', flowForCall?.phase ?? 'teach', flowForCall?.part ?? 1,
          flowForCall?.check ?? 0, messages.length, text,
        ].join('|');
        const actionId = prior?.id ?? stableLessonId(actionSeed);
        const pendingFlow = setPendingLessonAction(flowForCall ?? createLessonFlow(1, LOGIC_CHECKS_PER_BLOCK, [], readyMatch), {
          id: actionId,
          kind: 'next_block',
          text,
          targetBlock: readyMatch,
          targetThreadId: prior?.targetThreadId ?? stableLessonId(`${actionId}|destination-thread`),
          sourceThreadId: prior?.sourceThreadId ?? threadRef.current,
          sourceSessionKey: prior?.sourceSessionKey ?? lessonSessionKey(activeCourseId, activeTopic.slug, mode),
          expectedState: 'destination_thread_created_and_first_response_saved',
          context: prior?.context ?? {
            courseId: activeCourseId,
            topicId: activeTopic.id,
            blockName: readyMatch,
            phase: 'teach',
            part: 1,
            check: 0,
            recentMessages: messages.filter(message => !message.isInternal).slice(-8).map(({ role, content }) => ({ role, content })),
          },
          createdAt: prior?.createdAt ?? new Date().toISOString(),
        });
        await saveLessonProgress(activeCourseId, activeTopic, 'learn', pendingFlow);
        setLessonFlow(pendingFlow);
        flowForCall = pendingFlow;
        actionIdForCall = pendingFlow.pendingAction?.id ?? actionIdForCall;
      }
      // Reuse the action's preallocated thread id. A retry after refresh finds the
      // same row instead of creating another subtopic thread.
      if (AI_V2 && mode === 'learn' && isTeachingBlock && user && activeTopic && activeCourseId
        && activeSubtopicRef.current !== teachingBlockName) {
        const targetThreadId = flowForCall?.pendingAction?.targetThreadId;
        if (!targetThreadId) throw new Error('The saved block transition has no destination thread id. Retry the transition.');
        const { data: existingThread, error: lookupError } = await supabase.from('chat_threads')
          .select('id').eq('id', targetThreadId).eq('user_id', user.id).maybeSingle();
        if (lookupError) throw lookupError;
        let destination = existingThread;
        if (!destination) {
          const { data: inserted, error: createError } = await supabase.from('chat_threads')
            .insert({ id: targetThreadId, user_id: user.id, course_id: activeCourseId, topic_id: activeTopic.id, title: teachingBlockName })
            .select('id').single();
          if (createError?.code === '23505') {
            const { data: raced, error: raceError } = await supabase.from('chat_threads')
              .select('id').eq('id', targetThreadId).eq('user_id', user.id).single();
            if (raceError) throw raceError;
            destination = raced;
          } else if (createError || !inserted) {
            throw createError ?? new Error('Could not create the subtopic chat.');
          } else {
            destination = inserted;
          }
        }
        threadRef.current = destination.id;
        activeSubtopicRef.current = teachingBlockName;
        setThreadId(destination.id);
        if (isRetry) setMessages(updated);
      }
      if (AI_V2 && mode === 'learn') {
        if (isRetry && flowForCall?.pendingAction?.context && flowForCall.pendingAction.kind !== 'next_block') {
          const savedContext = flowForCall.pendingAction.context;
          const restoredPart = savedContext.part ?? flowForCall.part;
          flowForCall = {
            ...flowForCall,
            phase: savedContext.phase ?? flowForCall.phase,
            part: restoredPart,
            partIdeas: flowForCall.partPlan[restoredPart - 1]?.ideas ?? flowForCall.partIdeas,
            check: savedContext.check ?? flowForCall.check,
            currentQuestion: savedContext.currentQuestion ?? null,
            blockName: savedContext.blockName ?? flowForCall.blockName,
          };
        }
        if (sectionReteachMatch && flowForCall?.sectioned) {
          const reteachState = buildSectionReteachState(flowForCall, sectionReteachMatch[1], isRetry ? undefined : reteachFocusRef.current);
          if (!reteachState) throw new Error(SECTION_GONE_MESSAGE);
          flowForCall = reteachState;
          setLessonFlow(flowForCall);
          await saveLessonProgress(activeCourseId, activeTopic, 'learn', flowForCall);
          lessonIntent = 'teach';
        } else if (readyMatch) {
          // Persist the block-start intent before even planning the lesson. If planning or
          // generation fails, the student can resume the exact action on another device.
          const priorPlanningAction = flowForCall?.pendingAction ?? (isRetry ? lessonFlow?.pendingAction : null);
          // A failed first teaching response must not pay for adaptive planning again.
          // The plan was saved with this pending action before generation began.
          if (isRetry && flowForCall?.pendingAction?.kind === 'next_block' &&
              hasReusableLessonPlan(flowForCall, readyMatch)) {
            lessonIntent = 'teach';
          } else {
            flowForCall = setPendingLessonAction({
              ...createLessonFlow(1, LOGIC_CHECKS_PER_BLOCK, [], readyMatch),
              topicBlocks: flowForCall?.topicBlocks ?? lessonFlow?.topicBlocks ?? [],
              blockIndex: flowForCall?.blockIndex ?? lessonFlow?.blockIndex ?? null,
              blockCount: flowForCall?.blockCount ?? lessonFlow?.blockCount ?? null,
              nextBlockName: flowForCall?.nextBlockName ?? lessonFlow?.nextBlockName ?? null,
            }, {
              id: priorPlanningAction?.id ?? stableLessonId([
                user?.id ?? '', activeCourseId, activeTopic.id, threadRef.current ?? 'topic-root',
                'next_block', readyMatch, messages.length, text,
              ].join('|')),
              kind: 'next_block',
              text,
              targetBlock: readyMatch,
              targetThreadId: priorPlanningAction?.targetThreadId ?? stableLessonId(`${priorPlanningAction?.id ?? readyMatch}|destination-thread`),
              sourceThreadId: priorPlanningAction?.sourceThreadId ?? pendingTransitionRef.current?.threadId ?? null,
              sourceSessionKey: priorPlanningAction?.sourceSessionKey ?? (pendingTransitionRef.current?.threadId
                ? `lesson-flow:course-${activeCourseId}-${activeTopic.slug}:course-learn::${pendingTransitionRef.current.threadId}`
                : null),
              expectedState: 'destination_thread_created_and_first_response_saved',
              context: priorPlanningAction?.context ?? {
                courseId: activeCourseId,
                topicId: activeTopic.id,
                blockName: readyMatch,
                phase: 'teach',
                part: 1,
                check: 0,
                recentMessages: messages.filter(message => !message.isInternal).slice(-8).map(({ role, content }) => ({ role, content })),
              },
              createdAt: priorPlanningAction?.createdAt ?? new Date().toISOString(),
            });
            setLessonFlow(flowForCall);
            await saveLessonProgress(activeCourseId, activeTopic, 'learn', flowForCall);
            await saveConv(activeCourseId, activeTopic, mode, updated);
            const sectionedCard = await fetchApprovedSectionedCard(activeCourseId, activeTopic.name, readyMatch);
            if (sectionedCard) {
              const savedNavigation = flowForCall;
              const sectionPlan = createLessonFlow(
                sectionedCard.sections.length,
                LOGIC_CHECKS_PER_BLOCK,
                sectionedCard.sections.map(section => section.title),
                readyMatch,
              );
              const topicBlocks = resolveTopicBlocks(readyMatch, savedNavigation.topicBlocks, lessonFlow?.topicBlocks);
              const currentBlockIndex = topicBlocks.findIndex(name => name.toLocaleLowerCase() === readyMatch.toLocaleLowerCase());
              flowForCall = {
                ...sectionPlan,
                pendingAction: savedNavigation.pendingAction,
                topicBlocks,
                blockIndex: currentBlockIndex >= 0 ? currentBlockIndex + 1 : null,
                blockCount: topicBlocks.length || savedNavigation.blockCount || null,
                nextBlockName: currentBlockIndex >= 0 ? topicBlocks[currentBlockIndex + 1] ?? null : null,
                sectioned: {
                  cardId: sectionedCard.id,
                  sectionIds: sectionedCard.sections.map(section => section.id),
                  sectionTitles: sectionedCard.sections.map(section => section.title),
                  currentSection: 0,
                  overview: sectionedCard.overview,
                  stage: 'teaching',
                },
              };
              setLessonFlow(flowForCall);
              await saveLessonProgress(activeCourseId, activeTopic, 'learn', flowForCall);
              lessonIntent = 'teach';
            } else {
              // Cards without approved sections retain the existing adaptive planner path.
              const cardContext = await fetchLessonBlockContext(activeCourseId, activeTopic.name, readyMatch);
            const fallbackIdeas = cardContext?.keyPoints ?? [];
            const planRaw = await callJsonV2(
              'Plan a concise lesson using the supplied card. Return ONLY JSON in this shape: {"parts":[{"title":"...","ideas":["..."]}]}. Choose 1 part for 1–2 distinct ideas, 2 parts for 3–4 ideas, and 3 parts only for 5+ distinct ideas or a multi-step mechanism that genuinely needs separate worked examples. Never exceed 3. Group related ideas without overlap; every idea must appear in exactly one part.',
              [{
                role: 'user',
                content: buildAdaptiveLessonPlannerContext({
                  block: readyMatch,
                  topic: activeTopic.name,
                  cardContent: cardContext?.content ?? '',
                  keyPoints: fallbackIdeas,
                }),
              }],
              await getToken(), setAiUsage,
            );
            const plan = parseAIJson<{ parts?: Array<{ title?: string; ideas?: string[] }> }>(planRaw, 'Adaptive lesson planning');
            const plannerIdeas = (plan.parts ?? []).flatMap(part => Array.isArray(part.ideas) ? part.ideas : []);
            // Trust the planner's deduplicated concept list; key points are a fallback,
            // not extra ideas to append (which would split short topics unnecessarily).
            const ideaSource = plannerIdeas.length ? plannerIdeas : fallbackIdeas;
            const ideaCount = Math.max(1, new Set(ideaSource.map(idea => idea.toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean)).size);
            const partPlan = normalizeLessonPlan(plan, ideaCount, plannerIdeas.length ? [] : fallbackIdeas);
            const plannedFlow = createLessonFlow(
              partPlan.length,
              LOGIC_CHECKS_PER_BLOCK,
              partPlan.map(part => part.title),
              readyMatch,
              partPlan.map(part => part.ideas),
            );
            const savedNavigation = flowForCall;
            flowForCall = {
              ...plannedFlow,
              pendingAction: savedNavigation.pendingAction,
              topicBlocks: savedNavigation.topicBlocks ?? [],
              blockIndex: savedNavigation.blockIndex ?? null,
              blockCount: savedNavigation.blockCount ?? null,
              nextBlockName: savedNavigation.nextBlockName ?? null,
            };
            const discoveredBlocks = extractTopicBlocks(messages.find(message => message.role === 'assistant' && !message.isInternal)?.content ?? '');
            const topicBlocks = resolveTopicBlocks(readyMatch, savedNavigation.topicBlocks, lessonFlow?.topicBlocks, discoveredBlocks);
            const currentBlockIndex = topicBlocks.findIndex(name => name.toLocaleLowerCase() === readyMatch.toLocaleLowerCase());
            flowForCall = {
              ...flowForCall,
              topicBlocks,
              blockIndex: currentBlockIndex >= 0 ? currentBlockIndex + 1 : null,
              blockCount: topicBlocks.length || lessonFlow?.blockCount || null,
              nextBlockName: currentBlockIndex >= 0 ? topicBlocks[currentBlockIndex + 1] ?? null : null,
            };
            setLessonFlow(flowForCall);
            await saveLessonProgress(activeCourseId, activeTopic, 'learn', flowForCall);
            lessonIntent = 'teach';
            }
  
          }
        } else if (isLessonContinue && flowForCall?.phase === 'teach') {
          // Advance in memory, then persist the new state WITH its pending action
          // in one write below. Never leave an advanced state without its retry intent.
          if (isRetry) {
            lessonIntent = 'teach';
          } else {
            flowForCall = continueLesson(flowForCall);
            lessonIntent = flowForCall.phase === 'check' ? 'check' : 'teach';
          }
        } else if (flowForCall?.phase === 'check' && !flowForCall.currentQuestion) {
          // Also recovers a check whose first generation failed or was interrupted.
          lessonIntent = 'check';
        } else if (flowForCall?.phase === 'teach') {
          lessonIntent = 'question';
        } else if (flowForCall?.phase === 'check' && flowForCall.currentQuestion) {
          lessonIntent = 'evaluate';
        }
      }
      // Persist the user's turn and retry intent before calling the provider. The saved
      // action is restored after reload/sign-in and is cleared only after the reply is saved.
      if (AI_V2 && mode === 'learn' && flowForCall) {
        const priorPending = flowForCall.pendingAction ?? (isRetry ? lessonFlow?.pendingAction : null);
        const actionKind = readyMatch
          ? 'next_block'
          : isLessonContinue
            ? (flowForCall.phase === 'check' ? 'start_logic_checks' : 'continue_part')
            : 'retry_response';
        const actionSeed = [
          user?.id ?? '', activeCourseId, activeTopic.id, threadRef.current ?? 'topic-root',
          actionKind, flowForCall.phase, flowForCall.part, flowForCall.check,
          updated.length, text,
        ].join('|');
        const actionId = priorPending?.id ?? stableLessonId(actionSeed);
        flowForCall = setPendingLessonAction(flowForCall, {
          id: actionId,
          kind: actionKind,
          text,
          targetBlock: readyMatch || null,
          targetThreadId: priorPending?.targetThreadId ?? null,
          sourceThreadId: priorPending?.sourceThreadId ?? null,
          sourceSessionKey: priorPending?.sourceSessionKey ?? lessonSessionKey(activeCourseId, activeTopic.slug, mode),
          expectedState: `${flowForCall.phase}:part-${flowForCall.part}:check-${flowForCall.check}`,
          context: priorPending?.context ?? {
            courseId: activeCourseId,
            topicId: activeTopic.id,
            blockName: flowForCall.blockName,
            phase: flowForCall.phase,
            part: flowForCall.part,
            check: flowForCall.check,
            currentQuestion: flowForCall.currentQuestion,
            recentMessages: updated.filter(message => !message.isInternal).slice(-8).map(({ role, content }) => ({ role, content })),
          },
          createdAt: priorPending?.createdAt ?? new Date().toISOString(),
        });
        setLessonFlow(flowForCall);
        await saveLessonProgress(activeCourseId, activeTopic, 'learn', flowForCall);
      }
      await saveConv(activeCourseId, activeTopic, mode, updated);
      // v2 keeps the full log and sends a window plus stored memory instead of rewriting history.
      const condensed = AI_V2 ? updated : await condense(updated);
      const chatKey = modeKey(activeCourseId, activeTopic.slug, mode);
      const earlier = AI_V2 ? await memoryBlock(chatKey).catch(() => '') : '';
      const topicEarlier = AI_V2 && user && activeTopic && threadRef.current
        ? await earlierTopicMemory({
            userId: user.id,
            courseId: activeCourseId,
            topicId: activeTopic.id,
            topicSlug: activeTopic.slug,
            activeThreadId: threadRef.current,
          }).catch(() => '')
        : '';
      const taughtMaterial = flowForCall
        ? [
            'Block: ' + flowForCall.blockName,
            'Taught plan ideas: ' + flowForCall.partPlan.flatMap(part => part.ideas).join('; '),
            taughtMaterialForBlock(updated, flowForCall.blockName, 2500),
          ].filter(Boolean).join('\n\n')
        : '';
      // The previous teaching transcript is already supplied explicitly in the continuation prompt.
      // Re-sending the same assistant lecture in chat history encourages the model to imitate/restate it.
      // For later teaching parts, keep the student's turns but remove prior assistant turns; retain the
      // authoritative transcript separately in buildTeachingContinuityContext.
      const isLaterTeachingPart = AI_V2 && lessonIntent === 'teach' && !!flowForCall && flowForCall.part > 1;
      const historyForCall = condensed.filter(message =>
        !message.isInternal && !((isLaterTeachingPart || isSectionReteach) && message.role === 'assistant')
      );
      // The tutor API rejects an empty `contents` array. Hidden controls never reach the model and later
      // teaching parts drop earlier assistant turns, so the history can be empty (HTTP 400) or end on an old
      // student question. finalizeModelHistory always ends on a valid, neutral turn.
      const windowed = AI_V2 ? recentWindow(historyForCall) : condensed;
      const modelHistory = AI_V2
        ? finalizeModelHistory(windowed, {
            laterTeachingPart: isLaterTeachingPart,
            reteach: isSectionReteach,
            teachingBlockName: isTeachingBlock ? teachingBlockName : undefined,
            blockName: flowForCall?.blockName,
            part: flowForCall?.part,
          })
        : windowed;
      if (condensed.length !== updated.length) { updated = condensed; setMessages(condensed); }
      streamRecvRef.current = ''; streamDispRef.current = ''; streamDoneRef.current = false;
      setStreamingContent('');
      const drainDone = startDrain();
      const courseCode = courses.find(c => c.id === activeCourseId)?.code ?? '';
      const isSectionedFlow = !!flowForCall?.sectioned;
      const requestStudentProfileBlock = isSectionedFlow
        ? renderStructuredStudentProfile(studentMemory, activeCourseId)
        : studentProfileBlock;
      const isFinalTeachingPart = AI_V2 && !isSectionedFlow && lessonIntent === 'teach' && !!flowForCall && flowForCall.part === flowForCall.parts;
      setStreamingCallout(lessonIntent === 'check');
      let callouts = '';
      let teachingSoFar = '';
      const blockFinished = AI_V2 && !lessonIntent && flowForCall?.phase === 'done';
      const flowInstruction = flowForCall && lessonIntent && !isSectionedFlow
        ? buildLessonInstruction(flowForCall, lessonIntent, taughtMaterial)
        : blockFinished && flowForCall ? buildFinishedBlockInstruction(flowForCall) : '';
      const sectionedSection = isSectionedFlow && flowForCall?.sectioned
        ? await fetchApprovedSection(flowForCall.sectioned.cardId, flowForCall.sectioned.sectionIds[flowForCall.sectioned.currentSection])
        : null;
      if (isSectionedFlow && !sectionedSection) throw new Error('The current approved lesson section is unavailable. Reload the lesson before continuing.');
      const sectionedState = isSectionedFlow && flowForCall?.sectioned
        ? buildSectionedLessonState(flowForCall, blockFinished ? buildFinishedBlockInstruction(flowForCall) : '')
        : flowInstruction;
      const requestKind = lessonIntent === 'question' || blockFinished ? 'ask' : lessonIntent ?? (askMode ? 'ask' : 'teach');
      // Once a block is selected, every teach/check/evaluate/ask call receives only
      // that subtopic card. Topic-wide context remains orientation/navigation only.
      const selectedCard = AI_V2 && flowForCall?.blockName?.trim()
        ? await fetchLessonBlockContext(activeCourseId, activeTopic.name, flowForCall.blockName)
        : null;
      // The prefetch normally fills cardContext, but a fast first message or a
      // restored thread must still get full cards when no selected card matches.
      const fullCardMaterial = AI_V2 && !cardContext
        ? await fetchCardContext(activeCourseId, activeTopic.name).catch(() => '')
        : cardContext;
      const completedSectionRows = isSectionedFlow && flowForCall?.sectioned?.stage === 'overview'
        ? await Promise.all(flowForCall.sectioned.sectionIds.map(sectionId =>
            fetchApprovedSection(flowForCall!.sectioned!.cardId, sectionId)
          ))
        : null;
      if (completedSectionRows && completedSectionRows.some(section => !section)) {
        throw new Error('One or more approved lesson sections are unavailable. Reload the lesson before continuing.');
      }
      const lessonMaterial = isSectionedFlow && sectionedSection
        ? completedSectionRows
          ? formatApprovedSectionsMaterial(completedSectionRows.filter((section): section is NonNullable<typeof section> => section !== null))
          : `CURRENT APPROVED SECTION: ${sectionedSection.title}\n\n${sectionedSection.content}`
        : resolveLessonMaterial(selectedCard, fullCardMaterial, studyNote.slice(0, 4000));
      const extras: V2Extras | undefined = !AI_V2 ? undefined : {
        v2: {
          courseId: activeCourseId,
          mode: requestKind === 'ask' ? 'ask' : 'teach',
          kind: requestKind,
          client: 'course',
          ...(flowForCall?.pendingAction?.id ? { resume: { actionId: flowForCall.pendingAction.id } } : {}),
          priority: buildCourseTutorPriority(
            sectionedState,
            requestStudentProfileBlock,
            lessonMaterial,
            [isSectionedFlow ? '' : memoryCtx, earlier, topicEarlier].filter(Boolean).join('\n\n'),
          ),
        },
        followup: isFinalTeachingPart && flowForCall
          ? buildSupplementaryTeachingCardPrompt(flowForCall.blockName, '{{TEACHING}}', activeTopic.name, courseCode)
          : undefined,
        onReset: () => { callouts = ''; },
        onCallout: (chunk) => {
          if (!callouts) {
            // Teaching is complete: show all of it at once, then stream callouts into place.
            if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
            teachingSoFar = stripAIThinking(parseBlockGate(streamRecvRef.current).reply);
          }
          callouts += chunk;
          setStreamingContent(insertCallouts(teachingSoFar, callouts));
        },
      };
      // Course-wide concept memory drags other topics into a stored-section lesson.
      const legacyPrompt = getPrompt(mode, true, isSectionedFlow);
      const structuredPrompt = STRUCTURED_PROMPTS
        ? buildStructuredStagePrompt(requestKind === 'ask' ? 'ask' : 'teach')
        : null;
      const systemPrompt = selectLessonPrompt(
        legacyPrompt,
        structuredPrompt,
        isSectionedFlow ? flowForCall?.sectioned?.sectionIds : null,
      );
      let reply: string;
      if (recoveredBody !== undefined) {
        // Recovered output follows this exact post-processing path; only the transport is skipped.
        const saved = splitTutorReplyBody(recoveredBody);
        reply = saved.text;
        callouts = saved.callouts;
        const marker = reply.indexOf('[RESPONSE_START]');
        if (lessonIntent !== 'check') {
          streamRecvRef.current = marker !== -1 ? reply.slice(marker + 17).trimStart() : stripAIThinking(reply);
        }
        if (callouts) {
          if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
          teachingSoFar = stripAIThinking(parseBlockGate(streamRecvRef.current).reply);
          setStreamingContent(insertCallouts(teachingSoFar, callouts));
        }
        streamDoneRef.current = true;
      } else {
        reply = await callAIStream(systemPrompt, modelHistory, (partial) => {
          if (partial === '') {
            // Reset signal from server — model failed after already streaming content.
            // Wipe both refs so the drain timer clears the display before the next
            // model's response starts arriving into a blank slate.
            streamRecvRef.current = '';
            streamDispRef.current = '';
            return;
          }
          const midx = partial.indexOf('[RESPONSE_START]');
          if (lessonIntent === 'check') {
            // The first-check request is not an answer evaluation; keep all model text hidden until sanitized.
            streamRecvRef.current = '';
            return;
          }
          if (midx !== -1) {
            streamRecvRef.current = partial.slice(midx + 17).trimStart();
          }
          // No marker yet: keep streamRecvRef empty so drain shows nothing (hides thinking bullets).
        }, setAiUsage, 'chat', controller.signal, 1, extras);
      }
      if (wasStopped()) { exitStopped(); return; }
      if (!callouts) {
        // Do not expose an unsolicited verdict while the first Logic Check is being generated.
        streamRecvRef.current = lessonIntent === 'check' ? '' : stripAIThinking(reply);
        streamDoneRef.current = true;
        // Not awaited here: the reply is saved first, so leaving the app mid-animation loses nothing.
      }

      // Validate newly generated questions against the material actually taught.
      // A single replacement call is allowed when the first candidate introduces untaught terminology.
      const regenerateCheckQuestion = async (targetFlow: LessonFlowState, blockedTerms: string[]): Promise<string> => {
        streamRecvRef.current = ''; streamDispRef.current = ''; streamDoneRef.current = false;
        setStreamingContent('');
        const retryDrain = startDrain();
        const retryInstruction = getPrompt(mode, true);
        const retryLessonState = buildCheckRegenerationInstruction(targetFlow, blockedTerms, taughtMaterial);
        const replacement = await callAIStream(
          retryInstruction,
          [{ role: 'user', content: 'Generate the replacement Logic Check question only.' }],
          () => { /* keep the unvalidated replacement hidden until complete */ },
          setAiUsage, 'chat', controller.signal, 1, {
            v2: {
              courseId: activeCourseId,
              mode: 'teach',
              kind: 'check',
              priority: buildCourseTutorPriority(
            retryLessonState,
            requestStudentProfileBlock,
            lessonMaterial,
            [isSectionedFlow ? '' : memoryCtx, earlier, topicEarlier].filter(Boolean).join('\n\n'),
          ),
            },
          },
        );
        streamRecvRef.current = '';
        streamDoneRef.current = true;
        await retryDrain;
        return replacement;
      };
      if (AI_V2 && flowForCall && taughtMaterial && lessonIntent === 'check') {
        const firstQuestion = lessonQuestionFromReply(reply);
        const blocked = untaughtTerms(firstQuestion, taughtMaterial);
        if (blocked.length) {
          const replacement = await regenerateCheckQuestion(flowForCall, blocked);
          if (!lessonQuestionFromReply(replacement)) throw new Error('The tutor could not produce a replacement Logic Check using only taught material. Retry to continue.');
          reply = replacement;
        }
      } else if (AI_V2 && flowForCall && taughtMaterial && lessonIntent === 'evaluate') {
        const candidate = splitCheckReply(reply);
        const nextFlow = resolveCheck(flowForCall, lessonVerdictKind(reply) === 'correct');
        const retryingSameCheck = nextFlow.phase === 'check' &&
          nextFlow.check === flowForCall.check && nextFlow.retryCount === 1;
        if (!retryingSameCheck && nextFlow.phase === 'check') {
          const blocked = candidate.question ? untaughtTerms(candidate.question, taughtMaterial) : [];
          if (!candidate.question || blocked.length) {
            const replacement = await regenerateCheckQuestion(nextFlow, blocked);
            const replacementQuestion = lessonQuestionFromReply(replacement);
            if (!replacementQuestion) throw new Error('The tutor could not replace an untaught Logic Check term. Retry to continue.');
            const label = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*|__)?Logic\s*Check(?:\*\*|__)?\s*:\s*/i.exec(reply);
            const prefix = label ? reply.slice(0, label.index).trimEnd() : reply.trimEnd();
            reply = prefix + '\n\nLogic Check:\n' + replacementQuestion;
          }
        }
      }
      if (wasStopped()) { exitStopped(); return; }
      // The streaming bubble stays on screen until the final message replaces it.
      const gate = mode === 'learn' && !AI_V2 ? parseBlockGate(reply) : { reply: reply.replace(/<!--VERDICT:(?:correct|incorrect|partial)-->\s*/gi, '').replace(/<!--BLOCK_COMPLETE:[^>]*-->/g, '').replace(/<!--ALL_BLOCKS_COMPLETE-->/g, ''), awaitingConfirmation: false, nextBlock: null, allDone: false };

      // ── Supplementary blocks injection ────────────────────────────────────
      // If this was a new teaching block, fire a separate lightweight call to
      // generate the 5 callout sections (Professional Vocabulary, Real-World
      // Example, Common Mistake, Professional Expression, In Simple Terms).
      // These are inserted into the stored message before the Logic Check so
      // the student sees them in the correct reading order, while the main
      // teaching prose had the full token budget to itself.
      let teachingReply = stripUnderstandingPrompt(stripAIThinking(gate.reply));
      let evaluationQuestion: string | null = null;
      if (isSectionedFlow) teachingReply = stripSectionedLogicCheck(teachingReply);
      if (blockFinished) teachingReply = stripTrailingButtonPrompt(teachingReply);
      if (isSectionedFlow && lessonIntent === 'teach') teachingReply = stripClosingQuestion(teachingReply);
      if (isSectionedFlow && sectionedSection && flowForCall && lessonIntent === 'teach') {
        const validation = validateSectionedTeachingReply(reply, sectionedSection.content);
        if (!validation.markerPresent) console.warn('[sectioned-lesson] response missing [RESPONSE_START] marker');
        if (validation.numbersAbsentFromSection.length) console.warn('[sectioned-lesson] response contains numbers absent from current section', validation.numbersAbsentFromSection);
        if (flowForCall.sectioned) {
          const sectionedState = {
            ...flowForCall.sectioned,
            previousReplyExcerpt: teachingReply.trim().slice(-400),
          };
          if (isSectionReteach) {
            // A remedial pass teaches only the selected weak section, then
            // returns to the saved overview without advancing to its sibling.
            flowForCall = finishSectionReteach({ ...flowForCall, sectioned: sectionedState });
          } else if (sectionedState.currentSection === sectionedState.sectionIds.length - 1) {
            const overview = renderStoredOverview(sectionedState.overview);
            if (overview) teachingReply = teachingReply.trim() + '\n\n' + overview;
            flowForCall = { ...flowForCall, phase: 'done', sectioned: { ...sectionedState, stage: 'overview' } };
          } else {
            flowForCall = { ...flowForCall, sectioned: sectionedState };
          }
        }
      }
      if (lessonIntent === 'evaluate' && flowForCall) {
        const previousFlow = flowForCall;
        const split = splitCheckReply(reply);
        const verdict = lessonVerdictKind(reply);
        flowForCall = resolveCheck(flowForCall, verdict === 'correct');
        const retryingSameCheck = flowForCall.phase === 'check' &&
          flowForCall.check === previousFlow.check && flowForCall.retryCount === 1;
        if (retryingSameCheck) {
          // Reuse the exact saved question rather than allowing the model to paraphrase it.
          evaluationQuestion = previousFlow.currentQuestion;
        } else if (flowForCall.phase === 'check') {
          if (!split.question) {
            throw new Error('The tutor did not include the next Logic Check in its evaluation reply. Your answer is saved; retry to continue.');
          }
          const recorded = setCheckQuestion(flowForCall, split.question);
          if (recorded === flowForCall) {
            throw new Error('The next Logic Check repeated an earlier question and was blocked. Retry to generate a different question.');
          }
          flowForCall = recorded;
          evaluationQuestion = split.question;
        }
        teachingReply = stripNextBlockLeak(split.feedback, flowForCall.phase === 'done');
      } else if (lessonIntent === 'check' && flowForCall) {
        const question = lessonQuestionFromReply(reply);
        const recorded = setCheckQuestion(flowForCall, question);
        if (recorded === flowForCall) throw new Error('The tutor repeated an earlier Logic Check. The repeated question was blocked; try again for a fresh check.');
        flowForCall = recorded;
        teachingReply = 'Logic Check:\n' + question;
      }
      if (callouts) {
        teachingReply = insertCallouts(teachingReply, callouts);
      } else if (AI_V2 ? isFinalTeachingPart && !!flowForCall : !lessonIntent && isTeachingBlock && !!teachingBlockName) {
        // Legacy path (or v2 callouts failed): keep the teaching visible while these generate.
        setStreamingContent(teachingReply);
        try {
          const course = courses.find(c => c.id === activeCourseId);
          // A non-empty contents array is required — the proxy rejects contents:[]
          // with 400 "contents array required". The actual instruction is in the
          // system_instruction (buildBlocksPrompt), so this trigger message is just
          // a seat-warmer that satisfies the Gemini API contract.
          const blocksRaw = await callAI(
            buildSupplementaryTeachingCardPrompt(flowForCall?.blockName ?? teachingBlockName, teachingReply, activeTopic?.name ?? '', course?.code ?? ''),
            [{ role: 'user', content: 'Generate the 5 callout blocks now.' }],
            setAiUsage,
            'system',
          );
          const blocks = blocksRaw.trim();
          teachingReply = insertCallouts(teachingReply, blocks);
        } catch (blocksErr) {
          // Blocks call failed — log it so it's visible in the browser console, continue with teaching prose + Logic Check as-is
          console.warn('[blocks-call] supplementary blocks failed:', (blocksErr as Error).message);
        }
      }
      if ((lessonIntent === 'teach' || lessonIntent === 'question') &&
          shouldAppendUnderstandingPrompt(flowForCall?.phase) &&
          !/Did that make sense\? Continue, or ask me anything about this part\.?$/i.test(teachingReply.trim())) {
        teachingReply = teachingReply.trim() + '\n\nDid that make sense? Continue, or ask me anything about this part.';
      }

      const completedActionId = flowForCall?.pendingAction?.id;
      const final: Msg[] = [
        ...condensed,
        { role: 'assistant', content: teachingReply, ...(completedActionId ? { actionId: completedActionId } : {}), ...(lessonIntent === 'check' ? { isLogicCheck: true } : {}), ...(lessonIntent === 'evaluate' ? { verdict: lessonVerdictKind(reply) } : {}) },
        ...(evaluationQuestion ? [{ role: 'assistant' as const, content: evaluationQuestion, isLogicCheck: true, ...(completedActionId ? { actionId: `${completedActionId}:evaluation-question` } : {}) }] : []),
      ];
      if (wasStopped()) { exitStopped(); return; }
      const persistedFinal = await saveConv(activeCourseId, activeTopic, mode, final);
      if (AI_V2 && mode === 'learn' && flowForCall?.phase === 'done') {
        const nextName = flowForCall.nextBlockName ?? null;
        setAwaitingConfirmation(!!nextName);
        setNextBlockName(nextName);
      } else if (lessonIntent && flowForCall) {
        setAwaitingConfirmation(false);
        setNextBlockName(null);
      } else {
        setAwaitingConfirmation(gate.awaitingConfirmation);
        setNextBlockName(gate.nextBlock);
        if (!AI_V2) saveBlockGate(activeCourseId, activeTopic.id, gate.awaitingConfirmation, gate.nextBlock);
      }
      const completedPendingAction = flowForCall?.pendingAction;
      // Retire the source gate only after the destination thread, initial state,
      // and first assistant response have all been saved successfully. Keep the
      // destination retry control pending until this source cleanup also succeeds.
      const sourceSessionKey = completedPendingAction?.sourceSessionKey ??
        (completedPendingAction?.sourceThreadId
          ? `lesson-flow:course-${activeCourseId}-${activeTopic.slug}:course-learn::${completedPendingAction.sourceThreadId}`
          : null);
      if (AI_V2 && sourceSessionKey && activeCourseId && activeTopic && user) {
        const { data: oldStateRow, error: oldStateError } = await supabase.from('session_states')
          .select('state').eq('user_id', user.id).eq('session_key', sourceSessionKey).maybeSingle();
        if (oldStateError) throw oldStateError;
        const oldFlow = restoreLessonFlow(oldStateRow?.state);
        if (oldFlow?.pendingAction?.id === completedPendingAction?.id) {
          const retiredFlow = { ...oldFlow, nextBlockName: null, pendingAction: null };
          const { error: transitionSaveError } = await supabase.from('session_states').upsert(
            { user_id: user.id, session_key: sourceSessionKey, state: retiredFlow as unknown as import('@/integrations/supabase/types').Json, updated_at: new Date().toISOString() },
            { onConflict: 'user_id,session_key' },
          );
          if (transitionSaveError) throw transitionSaveError;
        }
      }
      if (AI_V2 && flowForCall?.pendingAction) {
        const clearedFlow = clearPendingLessonAction(flowForCall);
        // This is the final acknowledgement: no control disappears until the
        // response/transcript and every related transition record are durable.
        await saveLessonProgress(activeCourseId, activeTopic, 'learn', clearedFlow);
        flowForCall = clearedFlow;
        setLessonFlow(clearedFlow);
      }
      pendingTransitionRef.current = null;

      // Everything is durable now; let the typing animation finish before swapping in the saved reply.
      if (!callouts) await drainDone;
      setStreamingContent(null);
      setStreamingCallout(false);
      setMessages(persistedFinal);

      // Each evaluation now carries its next check in the same model call.
      // The client only persists the split feedback/question and never starts the next block itself.
      if (AI_V2) {
        rememberOlder(chatKey, final).catch(() => {});
        const studentTurns = final.filter(message => message.role === 'user' && !message.isInternal).length;
        queueStudentMemoryUpdate({
          courseId: activeCourseId,
          chatKey,
          studentTurnCount: studentTurns,
          messages: final.filter(message => !message.isInternal && !message.isSummary).slice(-12),
          force: flowForCall?.phase === 'done',
        }).catch(() => {});
      }
      const tok = await getToken();
      maybeUpdateProfile(final.filter(m => !m.isSummary), tok);
    } catch (e) {
      // Whatever happens — a real error, a timeout, or the user hitting Stop
      // — the "Generating response…" indicator must clear. Leaving it stuck
      // on '' (instead of null) here was the bug behind replies that looked
      // permanently frozen even after the request itself had already failed.
      if (streamTimerRef.current) { clearInterval(streamTimerRef.current); streamTimerRef.current = null; }
      setStreamingContent(null);
      setStreamingCallout(false);
      // A reply still being written is not an error: the recovery check above waits for it.
      const aborted = (e as Error).name === 'AbortError' || (e as Error).name === 'TutorReplyPendingError';
      if (!aborted) {
        console.error('[AI] request failed:', (e as Error).message);
        setError((e as Error).message);
      }
      if (AI_V2 && readyMatch) {
        setAwaitingConfirmation(true);
        setNextBlockName(readyMatch);
      }
      setMessages(updated);
    }
    abortControllerRef.current = null;
    setLoading(false);
  };

  const sendRef = useRef<(text?: string, isRetry?: boolean, recoveredBody?: string) => Promise<void>>(async () => {});
  sendRef.current = send;
  const resumeAttemptRef = useRef<string | null>(null);
  const resumePollStartedRef = useRef<{ id: string; startedAt: number } | null>(null);
  const cancelledActionRef = useRef<string | null>(null);

  // Recover a durable reply after reload or when the app returns to the foreground.
  // The same send() post-processing path handles both live and recovered output.
  useEffect(() => {
    const pending = AI_V2 && mode === 'learn' ? lessonFlow?.pendingAction : null;
    if (!pending || !user || !activeCourseId) return;
    if (resumeAttemptRef.current !== pending.id) resumeAttemptRef.current = null;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (resumePollStartedRef.current?.id !== pending.id) resumePollStartedRef.current = { id: pending.id, startedAt: Date.now() };
    let startedAt = resumePollStartedRef.current.startedAt;
    let doneSeenAt: number | null = null;

    const poll = async () => {
      if (!live || document.visibilityState !== 'visible') return;
      const { data, error: readError } = await supabase.from('tutor_replies')
        .select('status,updated_at,body')
        .eq('user_id', user.id).eq('action_id', pending.id).maybeSingle();
      if (!live) return;
      // A live request owns the screen: never change its loading state from here.
      // Step in only if the reply is saved and that connection still has not delivered it.
      if (abortControllerRef.current) {
        if (data?.status === 'done' && cancelledActionRef.current !== pending.id) {
          doneSeenAt ??= Date.now();
          if (Date.now() - doneSeenAt >= 30_000) {
            abortControllerRef.current.abort();
            return;
          }
        }
        if (Date.now() - startedAt < 180_000) timer = setTimeout(poll, 2_000);
        return;
      }
      if (readError) {
        setLoading(false);
        setError('The saved tutor reply could not be checked. Use the recovery button to retry safely.');
        return;
      }
      if (data?.status === 'done') {
        if (cancelledActionRef.current === pending.id) return;
        if (resumeAttemptRef.current !== pending.id) {
          resumeAttemptRef.current = pending.id;
          setLoading(false);
          void sendRef.current(pending.text, true, typeof data.body === 'string' ? data.body : '');
        }
        return;
      }
      if (data?.status === 'generating' && !isTutorReplyStale(data.updated_at) && Date.now() - startedAt < 90_000) {
        setLoading(true);
        timer = setTimeout(poll, 2_000);
        return;
      }
      setLoading(false);
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        startedAt = Date.now();
        resumePollStartedRef.current = { id: pending.id, startedAt };
        void poll();
      }
    };
    void poll();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [AI_V2, mode, lessonFlow?.pendingAction?.id, user?.id, activeCourseId, loading]);

  // ── Stop an in-flight response ────────────────────────────────────────────
  const stopGenerating = () => {
    const actionId = AI_V2 && mode === 'learn' ? lessonFlow?.pendingAction?.id : null;
    if (actionId && user) {
      cancelledActionRef.current = actionId;
      // Retry briefly because Stop can race the initial server-side row insert.
      void (async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          const { data, error: cancelError } = await supabase.from('tutor_replies')
            .update({ status: 'cancelled' }).eq('user_id', user.id).eq('action_id', actionId)
            .select('action_id').maybeSingle();
          if (cancelError || data) break;
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      })();
    }
    abortControllerRef.current?.abort();
  };

  // ── Generate quiz ────────────────────────────────────────────────────────────
  const generateQuiz = async () => {
    if (!activeTopic || !activeCourseId) return;
    setQuizPhase('loading'); setLoading(true);
    try {
      const raw = await callJSON(
        getPrompt('quiz'),
        [{ role: 'user', content: `Generate 10 MCQs on "${activeTopic.name}" (UNIPORT exam style). Return ONLY the JSON array.` }],
        setAiUsage
      );
      const parsed = parseAIJson<QuizQ[]>(raw, 'Quiz generation');
      setQuizQs(parsed); setQuizAns({}); setQuizPhase('form'); setStarted(true);
    } catch (e) { setError('Quiz generation failed: ' + (e as Error).message); setQuizPhase('idle'); }
    setLoading(false);
  };

  // ── Submit quiz ──────────────────────────────────────────────────────────────
  const submitQuiz = async () => {
    setQuizPhase('grading'); setLoading(true);
    try {
      const answersText = quizQs.map((q, i) =>
        `Q${i + 1}: ${q.q}\nChosen: ${q.opts[quizAns[i] ?? -1] ?? 'Not answered'}\nCorrect: ${q.opts[q.a]}`
      ).join('\n\n');
      const sys = buildGradingPrompt(
        activeTopic!.name,
        courses.find(c => c.id === activeCourseId)?.code ?? ''
      );
      const raw = await callJSON(sys, [{
        role: 'user',
        content: `Grade these quiz answers. Return ONLY raw JSON: {"score":N,"results":[{"q":"...","chosen":"...","correct":"...","is_correct":true,"explanation":"..."}],"weak_areas":["..."],"overall_feedback":"..."}\n\nAnswers:\n${answersText}`
      }], setAiUsage);
      const parsed = parseAIJson<QuizResult>(raw, 'Quiz grading');
      setQuizResult(parsed);
      if (AI_V2 && user && activeCourseId) {
        // Scored from our own answer key, not the model's marking
        trackQuiz(user.id, activeCourseId, quizQs.map((q, i) => ({ question: `${q.q} ${q.opts[q.a]}`, correct: quizAns[i] === q.a })))
          .catch(e => console.warn('[v2] concept tracking failed:', (e as Error).message));
      }
      if (user && activeTopic) {
        await supabase.from('quiz_results').insert({
          user_id: user.id, topic_id: activeTopic.id,
          score: parsed.score, total: quizQs.length,
          weak_areas: parsed.weak_areas ?? [],
          answers_json: parsed.results as unknown as Record<string, unknown>[],
        });
      }
      setQuizPhase('done');
    } catch (e) { setError('Grading failed: ' + (e as Error).message); setQuizPhase('form'); }
    setLoading(false);
  };

  // ── Generate exam ────────────────────────────────────────────────────────────
  const generateExam = async () => {
    if (!activeTopic || !activeCourseId) return;
    setExamPhase('loading'); setLoading(true);
    try {
      const raw = await callJSON(
        getPrompt('exam'),
        [{ role: 'user', content: 'Generate the exam JSON now.' }],
        setAiUsage
      );
      const parsed = parseAIJson<{ sections?: ExamSection[] }>(raw, 'Exam generation');
      setExamSecs(parsed.sections ?? []);
      setExamAns({}); setExamQIdx(0);
      setExamTimer(2700); setTimerOn(true);
      setExamPhase('form'); setStarted(true);
    } catch (e) { setError('Exam generation failed: ' + (e as Error).message); setExamPhase('idle'); }
    setLoading(false);
  };

  // ── Submit exam ──────────────────────────────────────────────────────────────
  const submitExam = async () => {
    setTimerOn(false); setExamPhase('grading'); setLoading(true);
    try {
      const answersText = examSecs.map((sec, si) =>
        `${sec.name}:\n` + sec.questions.map((q, qi) =>
          `Q${qi + 1} [${q.marks}m]: ${q.q}\nAnswer: ${examAns[`${si}_${qi}`] ?? '(no answer)'}`
        ).join('\n\n')
      ).join('\n\n---\n\n');
      const sys = buildGradingPrompt(
        activeTopic!.name,
        courses.find(c => c.id === activeCourseId)?.code ?? '',
        studyNote.slice(0, 4000)
      );
      const raw = await callJSON(sys, [{
        role: 'user',
        content: `Mark this exam. Return ONLY raw JSON: {"score":N,"grade":"A/B/C/D/F","overall_feedback":"...","sections":[{"name":"...","marks_awarded":N,"marks_total":N,"feedback":"..."}],"improvement":["..."]}\n\nExam answers:\n${answersText}`
      }], setAiUsage);
      const parsed = parseAIJson<ExamResult>(raw, 'Exam marking');
      setExamResult(parsed);
      if (user && activeTopic) {
        await supabase.from('exam_results').insert({
          user_id: user.id, topic_id: activeTopic.id,
          score: parsed.score, total: 45, grade: parsed.grade,
          feedback_json: parsed.sections as unknown as Record<string, unknown>[],
        });
      }
      setExamPhase('done');
    } catch (e) { setError('Marking failed: ' + (e as Error).message); setExamPhase('form'); }
    setLoading(false);
  };

  const clearChat = async () => {
    setMessages([]); setStarted(false);
    setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null);
    setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null);
    setTimerOn(false); setExamTimer(2700);
    if (AI_V2 && user && activeTopic && activeCourseId && mode === 'learn') {
      setLessonFlow(null);
      await saveLessonProgress(activeCourseId, activeTopic, mode, null);
    }
    if (user && activeTopic && activeCourseId) {
      const key = modeKey(activeCourseId, activeTopic.slug, mode);
      convCache.current.delete(key);
      if (AI_V2) await forgetChat(key);
      await supabase.from('conversations').delete()
        .eq('user_id', user.id).eq('topic_id', key).eq('mode', `course-${mode}`);
    }
  };

  // ── Derived ──────────────────────────────────────────────────────────────────
  const visibleMessages  = messages.filter(m => !m.isSummary && !m.isInternal);
  const condensedCount   = messages.filter(m => m.isSummary).length;
  const activeCourse     = courses.find(c => c.id === activeCourseId);
  const flatExamQs       = examSecs.flatMap((sec, si) =>
    sec.questions.map((q, qi) => ({ ...q, si, qi, secName: sec.name }))
  );
  const curExamQ   = flatExamQs[examQIdx];
  const examAnswered = Object.values(examAns).filter(v => v.trim()).length;

  if (authLoading) return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="flex gap-1.5"><span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" /></div>
    </div>
  );

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col h-screen bg-background overflow-hidden">
      <Header />
      <UsageLimitModal open={limitReached} onClose={dismissLimitReached} limit={aiUsage?.limit ?? 20} />
      <div className="flex flex-1 overflow-hidden relative">
        {sidebarOpen && (
          <div className="fixed inset-0 bg-black/60 z-20 md:hidden backdrop-blur-sm" onClick={() => setSidebarOpen(false)} />
        )}

        {/* ── Sidebar ── */}
        <aside className={`fixed md:relative top-14 md:top-auto left-0 bottom-0 w-72 z-30 md:z-auto bg-sidebar border-r border-border flex flex-col overflow-hidden transition-transform duration-250 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
            <div className="min-w-0 flex-1 pr-2">
              <div className="font-mono text-[0.625rem] text-primary tracking-widest uppercase">CyberWiki · UNIPORT</div>
              {activeCourse ? (
                <>
                  <div className="font-mono text-[0.6875rem] text-gold font-semibold mt-0.5">{activeCourse.code}</div>
                  <div className="text-[0.6875rem] text-muted-foreground truncate">{activeCourse.title}</div>
                </>
              ) : (
                <div className="text-xs text-muted-foreground mt-0.5">Select a course to begin</div>
              )}
            </div>
            <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1.5 rounded-lg hover:bg-secondary text-muted-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto py-2" ref={sidebarRef}>
            {[1, 2, 3, 4].map(year => {
              const yc = courses.filter(c => c.yearLevel === year);
              if (!yc.length) return null;
              return (
                <div key={year}>
                  <div className="px-4 py-1.5 text-[0.625rem] font-mono tracking-widest text-muted-foreground/60 uppercase border-t border-border mt-1">Year {year}</div>
                  {yc.map(course => {
                    const isExp   = expandedCourse === course.id;
                    const topics  = topicsByCourse[course.id] ?? [];
                    const isLoad  = topicsLoading[course.id];
                    return (
                      <div key={course.id}>
                        <button
                          ref={el => { courseRefs.current[course.id] = el; }}
                          onClick={() => {
                            const next = isExp ? null : course.id;
                            setExpandedCourse(next);
                            if (next) loadTopics(next);
                          }}
                          className={`w-full flex items-center gap-2 px-4 py-2.5 text-left transition-colors min-h-[40px] ${activeCourseId === course.id ? 'bg-primary/8' : 'hover:bg-secondary/50'}`}
                        >
                          <BookOpen className="w-3.5 h-3.5 flex-shrink-0 text-muted-foreground" />
                          <div className="flex-1 min-w-0">
                            <div className="font-mono text-[0.6875rem] text-gold font-semibold">{course.code}</div>
                            <div className="text-xs text-muted-foreground truncate">{course.title}</div>
                          </div>
                          <ChevronRight className={`w-3.5 h-3.5 text-muted-foreground transition-transform flex-shrink-0 ${isExp ? 'rotate-90' : ''}`} />
                        </button>

                        {isExp && (
                          <div className="bg-black/20 border-t border-b border-border/50">
                            {AI_V2 && user && (
                              <ChatThreads userId={user.id} courseId={course.id} activeId={threadId}
                                topic={course.id === activeCourseId ? activeTopic : null}
                                onOpen={(t, id) => selectTopic(course.id, t as CourseTopic, id)} />
                            )}
                            {isLoad ? (
                              <div className="px-6 py-3 flex items-center gap-2 text-xs text-muted-foreground">
                                <Loader2 className="w-3 h-3 animate-spin" /> Loading…
                              </div>
                            ) : topics.length === 0 ? (
                              <div className="px-6 py-3">
                                <p className="text-xs text-muted-foreground">No topics yet.</p>
                                <p className="text-[0.6875rem] text-muted-foreground/60 mt-0.5">Topics appear after contributions are approved.</p>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center justify-between px-4 pt-2 pb-1">
                                  <span className="text-[0.5625rem] font-mono tracking-widest text-muted-foreground/50 uppercase">Topics</span>
                                  <span className="text-[0.5625rem] font-mono text-gold font-semibold">
                                    {(() => { const idx = topics.findIndex(t => t.slug === activeTopic?.slug && activeCourseId === course.id); return idx >= 0 ? `${idx + 1} / ${topics.length}` : `0 / ${topics.length}`; })()}
                                  </span>
                                </div>
                                {topics.map(topic => {
                                  const isActive = activeTopic?.slug === topic.slug && activeCourseId === course.id;
                                  return (
                                    <button
                                      key={topic.slug}
                                      ref={el => { topicBtnRefs.current[topic.id] = el; }}
                                      onClick={() => selectTopic(course.id, topic)}
                                      className={`w-full flex items-center gap-2.5 pl-5 pr-4 py-2 text-left transition-colors min-h-[34px] relative ${isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-secondary/40 hover:text-foreground'}`}
                                    >
                                      {/* Dot indicator */}
                                      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 transition-colors ${isActive ? 'bg-primary' : 'bg-muted-foreground/30'}`} />
                                      <span className="text-xs flex-1 truncate">{topic.name}</span>
                                    </button>
                                  );
                                })}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          <div className="px-3 py-3 border-t border-border flex-shrink-0">
            <Link to="/contribute" className="flex items-center gap-2 text-xs text-muted-foreground hover:text-primary transition-colors">
              <span>📝</span> Add course notes
            </Link>
            <p className="text-[0.625rem] text-muted-foreground/50 mt-1">Topics appear when contributions are approved</p>
          </div>
        </aside>

        {/* ── Main ── */}
        <main className="flex-1 flex flex-col overflow-hidden min-w-0">

          {/* Top bar */}
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-card/50 flex-shrink-0 flex-wrap">
            <button
              onClick={() => setSidebarOpen(true)}
              className="md:hidden p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground min-w-[36px] min-h-[36px] flex items-center justify-center"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex-1 min-w-0">
              {activeTopic ? (
                <>
                  <div className="font-mono text-[0.6875rem] text-gold font-semibold">{activeCourse?.code}</div>
                  <div className="font-semibold text-sm text-foreground truncate">{activeTopic.name}</div>
              {AI_V2 && mode === 'learn' && lessonFlow && (() => {
                const progress = lessonFlow.phase === 'teach' ? `part ${lessonFlow.part} of ${lessonFlow.parts}` : lessonFlow.phase === 'check' ? `check ${lessonFlow.check} of ${lessonFlow.checks}` : 'complete';
                const position = lessonFlow.blockIndex && lessonFlow.blockCount ? `Block ${lessonFlow.blockIndex} of ${lessonFlow.blockCount}` : `Block ${lessonFlow.blockName}`;
                return <div className="text-[0.625rem] font-mono text-primary/80 mt-0.5">{position} · {progress}</div>;
              })()}
                </>
              ) : (
                <span className="text-sm text-muted-foreground">Select a course and topic</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {/* Today's usage counter — matches mockup "Today 3 / 20" */}
              {aiUsage && (
                <span className="text-[0.6875rem] font-mono text-muted-foreground border border-border px-2.5 py-1 rounded-full">
                  Today <span className="text-gold font-bold">{aiUsage.today}</span> / {aiUsage.limit}
                </span>
              )}
              {condensedCount > 0 && (
                <span className="text-xs font-mono text-muted-foreground border border-border px-2 py-1 rounded-lg">📦 {condensedCount}</span>
              )}
              {(started || visibleMessages.length > 0) && mode !== 'quiz' && mode !== 'exam' && (
                <button onClick={clearChat} className="p-1.5 rounded text-muted-foreground hover:text-primary transition-colors" title="Clear chat">
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {activeTopic && (
            <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border flex-shrink-0 overflow-x-auto">
              {MODES.map(m => {
                const isLocked = GATED_MODES.has(m.id) && !isActiveSubscriber;
                return (
                  <button
                    key={m.id}
                    onClick={() => switchMode(m.id)}
                    title={isLocked ? 'Upgrade to Pro to unlock this mode' : undefined}
                    className={`relative flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[0.6875rem] font-mono font-semibold tracking-wider uppercase transition-all flex-shrink-0 min-h-[30px] ${mode === m.id ? 'bg-gold text-black shadow-sm' : isLocked ? 'border border-border text-muted-foreground/50 opacity-60 cursor-not-allowed' : 'border border-border text-muted-foreground hover:border-gold/40 hover:text-foreground'}`}
                  >
                    <span className="text-[12px]">{m.emoji}</span> {m.label}
                    {isLocked && <span className="ml-0.5 text-[10px] opacity-70">🔒</span>}
                  </button>
                );
              })}
            </div>
          )}

          {summarising && (
            <div className="flex items-center gap-2 py-1.5 px-3 bg-primary/5 border-b border-primary/10 text-xs text-primary/70 font-mono flex-shrink-0">
              <span className="animate-pulse">⟳</span> Condensing history…
            </div>
          )}

          {/* Content area */}
          <div className="flex-1 overflow-hidden flex flex-col min-h-0">

            {/* ── No topic selected ── */}
            {!activeTopic && (
              <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center py-16">
                <Brain className="w-12 h-12 text-primary/30" />
                <div>
                  <p className="font-semibold text-foreground">Course AI Tutor</p>
                  <p className="text-muted-foreground text-sm mt-1 max-w-xs">Choose a course, then a topic for a focused exam-ready session. Each topic has its own history per mode.</p>
                </div>
                <button onClick={() => setSidebarOpen(true)} className="md:hidden flex items-center gap-2 px-5 py-3 rounded-xl border border-primary/40 text-primary text-sm font-medium">
                  <Menu className="h-4 w-4" /> Browse Courses
                </button>
              </div>
            )}

            {/* ── Topic start screen ── */}
            {activeTopic && !started && mode !== 'quiz' && mode !== 'exam' && (
              <div className="flex-1 flex flex-col items-center justify-center py-16 gap-5 text-center">
                <div className="text-4xl">
                  {historyLoadFailed ? '⚠️' : mode === 'learn' ? '📖' : mode === 'lab' ? '🧪' : '🏢'}
                </div>
                <div>
                  <div className="font-mono text-xs text-gold font-semibold mb-1">{activeCourse?.code}</div>
                  <h2 className="font-bold text-xl text-foreground mb-1">{activeTopic.name}</h2>
                  {historyLoadFailed ? (
                    <p className="text-sm text-destructive max-w-sm mx-auto">
                      Couldn't load your conversation history — check your connection and try again.
                      Starting a new session without retrying may overwrite your existing progress.
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                      {mode === 'learn'    && 'Guided teaching with depth, analogies, and real-world examples.'}
                      {mode === 'lab'      && 'Hands-on practicals. Run real commands and paste output here.'}
                      {mode === 'scenario' && 'Real client brief. Reason through decisions and get expert debrief.'}
                    </p>
                  )}
                </div>
                {historyLoadFailed ? (
                  <div className="flex gap-3">
                    <button
                      onClick={async () => {
                        setHistoryLoadFailed(false);
                        const saved = await loadConversation(activeCourseId!, activeTopic, mode);
                        lessonProgressLoadFailedRef.current = false;
                        const restoredFlow = AI_V2 && mode === 'learn'
                          ? await loadLessonProgress(activeCourseId!, activeTopic, 'learn')
                          : null;
                        if (saved === null || (AI_V2 && mode === 'learn' && lessonProgressLoadFailedRef.current)) {
                          setHistoryLoadFailed(true);
                          setStarted(false);
                        } else {
                          setMessages(saved);
                          setStarted(!!saved.length || !!restoredFlow?.pendingAction);
                        }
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
                  <button onClick={startSession} disabled={loading} className="px-8 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px] disabled:opacity-40">
                    {loading ? 'Loading…' : 'Start →'}
                  </button>
                )}
              </div>
            )}

            {/* ── Quiz idle (start screen) ── */}
            {activeTopic && mode === 'quiz' && quizPhase === 'idle' && (
              <div className="flex-1 flex flex-col items-center justify-center py-16 gap-5 text-center">
                <div className="text-4xl">❓</div>
                <div>
                  <div className="font-mono text-xs text-gold font-semibold mb-1">{activeCourse?.code}</div>
                  <h2 className="font-bold text-xl text-foreground mb-1">{activeTopic.name}</h2>
                  <p className="text-sm text-muted-foreground max-w-sm mx-auto">10 multiple-choice questions. Answer all, then submit at once for AI grading.</p>
                </div>
                <button onClick={startSession} disabled={loading} className="px-8 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px] disabled:opacity-40">
                  {loading ? 'Generating…' : 'Start Quiz'}
                </button>
              </div>
            )}

            {/* ── Exam idle (start screen) ── */}
            {activeTopic && mode === 'exam' && examPhase === 'idle' && (
              <div className="flex-1 flex flex-col items-center justify-center py-16 gap-5 text-center">
                <div className="text-4xl">📝</div>
                <div>
                  <div className="font-mono text-xs text-gold font-semibold mb-1">{activeCourse?.code}</div>
                  <h2 className="font-bold text-xl text-foreground mb-1">{activeTopic.name}</h2>
                  <p className="text-sm text-muted-foreground max-w-sm mx-auto">45-mark exam. 45-minute timer. AI marks and gives feedback per section.</p>
                </div>
                <button onClick={startSession} disabled={loading} className="px-8 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 min-h-[48px] disabled:opacity-40">
                  {loading ? 'Generating…' : 'Generate Exam'}
                </button>
              </div>
            )}

            {/* ── Quiz / Exam loading/grading spinner ── */}
            {((mode === 'quiz' && (quizPhase === 'loading' || quizPhase === 'grading')) ||
              (mode === 'exam' && (examPhase === 'loading' || examPhase === 'grading'))) && (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <div className="flex gap-1.5 justify-center mb-3">
                    <span className="dot-pulse" /><span className="dot-pulse" /><span className="dot-pulse" />
                  </div>
                  <p className="text-sm text-muted-foreground font-mono">
                    {quizPhase === 'loading' && 'Generating quiz…'}
                    {quizPhase === 'grading' && 'Grading your answers…'}
                    {examPhase === 'loading' && 'Generating exam…'}
                    {examPhase === 'grading' && 'Marking your answers…'}
                  </p>
                </div>
              </div>
            )}

            {/* ── Quiz form ── */}
            {mode === 'quiz' && quizPhase === 'form' && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="flex justify-between text-xs font-mono text-muted-foreground px-1">
                  <span>{Object.keys(quizAns).length}/{quizQs.length} answered</span>
                  <span>{activeTopic?.name}</span>
                </div>
                {quizQs.map((q, qi) => (
                  <div key={qi} className="card-cyber p-5">
                    <div className="font-mono text-[0.625rem] text-muted-foreground mb-3 tracking-wider">QUESTION {qi + 1} OF {quizQs.length}</div>
                    <p className="font-semibold text-foreground text-sm mb-4 leading-relaxed">{q.q}</p>
                    <div className="flex flex-col gap-2">
                      {q.opts.map((opt, oi) => (
                        <button
                          key={oi}
                          onClick={() => setQuizAns(a => ({ ...a, [qi]: oi }))}
                          className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-sm text-left transition-all min-h-[48px] ${quizAns[qi] === oi ? 'border-primary bg-primary/8 text-primary font-medium' : 'border-border bg-secondary/30 text-foreground hover:border-primary/40'}`}
                        >
                          <span className={`w-4 h-4 rounded-full border-2 flex-shrink-0 ${quizAns[qi] === oi ? 'border-primary bg-primary' : 'border-muted-foreground'}`} />
                          {String.fromCharCode(65 + oi)}. {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {error && <ErrorCard raw={error} onDismiss={() => setError(null)} />}
                <button
                  onClick={submitQuiz}
                  disabled={loading || Object.keys(quizAns).length < quizQs.length}
                  className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px]"
                >
                  {loading ? 'Grading…' : '✓ Submit All Answers'}
                </button>
              </div>
            )}

            {/* ── Quiz result ── */}
            {mode === 'quiz' && quizPhase === 'done' && quizResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center">
                  <div className="font-mono text-6xl font-bold text-gold mb-2">{quizResult.score}/{quizQs.length}</div>
                  <div className="text-muted-foreground text-sm">{quizResult.score >= 8 ? '🔥 Excellent!' : quizResult.score >= 6 ? '✅ Good work' : '💡 Keep practising'}</div>
                </div>
                {quizResult.overall_feedback && (
                  <div className="card-cyber p-4 text-sm text-foreground leading-7">{quizResult.overall_feedback}</div>
                )}
                {quizResult.results.map((r, i) => (
                  <div key={i} className={`card-cyber p-4 border-l-2 ${r.is_correct ? 'border-l-primary' : 'border-l-destructive'}`}>
                    <div className="font-semibold text-sm text-foreground mb-2">{r.is_correct ? '✅' : '❌'} {r.q}</div>
                    {!r.is_correct && <div className="text-xs font-mono text-destructive mb-1">You chose: {r.chosen}</div>}
                    <div className="text-xs font-mono text-primary mb-2">Correct: {r.correct}</div>
                    <div className="text-xs text-muted-foreground leading-relaxed border-t border-border pt-2">{r.explanation}</div>
                  </div>
                ))}
                <button
                  onClick={() => { setQuizPhase('idle'); setQuizQs([]); setQuizAns({}); setQuizResult(null); setStarted(false); }}
                  className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4"
                >
                  ↺ Take Another Quiz
                </button>
              </div>
            )}

            {/* ── Exam form ── */}
            {mode === 'exam' && examPhase === 'form' && curExamQ && (
              <div className="flex-1 flex flex-col overflow-hidden">
                {/* Timer bar */}
                <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-card/50 flex-shrink-0 font-mono text-sm">
                  <span className="text-muted-foreground">⏱</span>
                  <span className={`font-bold ${examTimer < 300 ? 'text-destructive' : examTimer < 600 ? 'text-orange-400' : 'text-primary'}`}>
                    {String(Math.floor(examTimer / 60)).padStart(2, '0')}:{String(examTimer % 60).padStart(2, '0')}
                  </span>
                  <span className="flex-1" />
                  <span className="text-xs text-muted-foreground">{examAnswered}/{flatExamQs.length} answered</span>
                </div>
                <div className="h-0.5 bg-border flex-shrink-0">
                  <div className="h-full bg-primary transition-all" style={{ width: `${((examQIdx + 1) / flatExamQs.length) * 100}%` }} />
                </div>
                <div className="flex-1 overflow-hidden flex flex-col p-4 gap-3 min-h-0">
                  <div className="card-cyber p-5 flex flex-col gap-3 flex-1 min-h-0">
                    <div className="flex justify-between font-mono text-[0.625rem] text-primary tracking-wider">
                      <span>{curExamQ.secName}</span>
                      <span>Q {examQIdx + 1} / {flatExamQs.length}</span>
                    </div>
                    <p className="font-semibold text-foreground text-sm leading-relaxed">{curExamQ.q}</p>
                    <div className="font-mono text-xs text-primary/70">[{curExamQ.marks} mark{curExamQ.marks > 1 ? 's' : ''}]</div>
                    <textarea
                      autoFocus
                      className="flex-1 min-h-[120px] w-full bg-black/30 border border-border rounded-xl px-4 py-3 text-sm text-foreground resize-none outline-none focus:border-primary/50 transition-colors"
                      placeholder="Your answer…"
                      value={examAns[`${curExamQ.si}_${curExamQ.qi}`] ?? ''}
                      onChange={e => setExamAns(a => ({ ...a, [`${curExamQ.si}_${curExamQ.qi}`]: e.target.value }))}
                    />
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button onClick={() => setExamQIdx(i => Math.max(0, i - 1))} disabled={examQIdx === 0}
                      className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary transition-all disabled:opacity-30 min-h-[44px]">← Prev</button>
                    <div className="flex-1 flex gap-1.5 flex-wrap justify-center">
                      {flatExamQs.map((_, i) => (
                        <button key={i} onClick={() => setExamQIdx(i)}
                          className={`w-7 h-7 rounded-md text-xs font-mono transition-all ${i === examQIdx ? 'bg-primary text-primary-foreground' : examAns[`${flatExamQs[i].si}_${flatExamQs[i].qi}`]?.trim() ? 'bg-primary/20 border border-primary/40 text-primary' : 'bg-secondary border border-border text-muted-foreground'}`}>
                          {i + 1}
                        </button>
                      ))}
                    </div>
                    <button onClick={() => setExamQIdx(i => Math.min(flatExamQs.length - 1, i + 1))} disabled={examQIdx === flatExamQs.length - 1}
                      className="px-4 py-2.5 rounded-xl border border-border text-sm font-mono text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-30 min-h-[44px]">Next →</button>
                  </div>
                  {error && <ErrorCard raw={error} onDismiss={() => setError(null)} />}
                  <button onClick={submitExam} disabled={loading}
                    className="w-full py-4 rounded-xl bg-primary text-primary-foreground font-semibold text-sm disabled:opacity-30 min-h-[52px] flex-shrink-0">
                    {loading ? 'Marking…' : `✓ Submit Exam${examAnswered < flatExamQs.length ? ` (${examAnswered}/${flatExamQs.length})` : ''}`}
                  </button>
                </div>
              </div>
            )}

            {/* ── Exam result ── */}
            {mode === 'exam' && examPhase === 'done' && examResult && (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                <div className="card-cyber p-8 text-center">
                  <div className="font-mono text-7xl font-bold text-gold mb-1">{examResult.grade}</div>
                  <div className="font-mono text-2xl text-gold/70">{examResult.score}/45</div>
                </div>
                {examResult.overall_feedback && (
                  <div className="card-cyber p-4 text-sm text-foreground leading-7">{examResult.overall_feedback}</div>
                )}
                {examResult.sections.map((s, i) => (
                  <div key={i} className="card-cyber p-4">
                    <div className="font-mono text-[0.625rem] text-muted-foreground tracking-wider mb-1">{s.name}</div>
                    <div className="font-semibold text-foreground text-sm mb-2">{s.marks_awarded}/{s.marks_total} marks</div>
                    <div className="text-sm text-foreground/80 leading-7">{s.feedback}</div>
                  </div>
                ))}
                {examResult.improvement?.length > 0 && (
                  <div className="card-cyber p-4">
                    <div className="font-mono text-[0.625rem] text-muted-foreground tracking-wider mb-2">TO IMPROVE</div>
                    {examResult.improvement.map((tip, i) => (
                      <div key={i} className="text-sm text-foreground/80 leading-relaxed mb-1">• {tip}</div>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => { setExamPhase('idle'); setExamSecs([]); setExamAns({}); setExamResult(null); setStarted(false); }}
                  className="w-full py-3 rounded-xl border border-primary text-primary text-sm font-semibold mb-4"
                >
                  ↺ Take Another Exam
                </button>
              </div>
            )}

            {/* ── Chat view (learn / lab / scenario) ── */}
            {(mode === 'learn' || mode === 'lab' || mode === 'scenario') && started && (
              <>
                <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 min-h-0">
                  {condensedCount > 0 && (
                    <div className="text-center">
                      <span className="text-xs text-muted-foreground border border-border/50 px-3 py-1 rounded-full bg-secondary/50">
                        📦 Earlier messages condensed — context preserved
                      </span>
                    </div>
                  )}
                  {visibleMessages.map((m, i) => (
                    <div key={i} className={`flex gap-3 min-w-0 ${m.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
                      {/* Avatar badge */}
                      {m.role === 'assistant' ? (
                        <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[0.625rem] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div>
                      ) : (
                        <div className="w-7 h-7 rounded-lg bg-secondary border border-border flex items-center justify-center text-[0.6875rem] font-mono font-semibold text-muted-foreground flex-shrink-0 mt-0.5">
                          {user?.display_name?.charAt(0).toUpperCase() ?? 'U'}
                        </div>
                      )}
                      {/* Message content */}
                      {m.role === 'assistant' ? (
                        <div className={`min-w-0 max-w-[85%] text-sm leading-7 break-words ${m.verdict === 'correct' ? 'rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3 py-2' : m.verdict === 'partial' ? 'rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2' : m.verdict === 'incorrect' ? 'rounded-xl border border-rose-500/25 bg-rose-500/5 px-3 py-2' : ''}`}>
                          {m.verdict && <p className={`mb-1 text-[0.65rem] font-semibold uppercase tracking-wider ${m.verdict === 'correct' ? 'text-emerald-500' : m.verdict === 'partial' ? 'text-amber-500' : 'text-rose-500'}`}>{m.verdict === 'correct' ? 'Correct' : m.verdict === 'partial' ? 'Partially correct' : 'Incorrect'}</p>}
                          <SafeMarkdown content={stripAIThinking(m.content)} forceCalloutType={m.isLogicCheck ? 'logic-check' : undefined} />
                          {/* TTS play/pause button */}
                          <button
                            onClick={() => toggleTTS(m.content, i)}
                            title={ttsIndex === i && !ttsPaused ? 'Pause' : ttsIndex === i && ttsPaused ? 'Resume' : 'Read aloud'}
                            className={`mt-3 inline-flex items-center gap-1.5 px-3 py-1 text-xs rounded-full border transition-all select-none
                              ${ttsIndex === i
                                ? 'border-primary/50 bg-primary/10 text-primary'
                                : 'border-border/50 bg-muted/40 text-muted-foreground hover:border-primary/40 hover:bg-primary/10 hover:text-primary'
                              }`}
                          >
                            {ttsIndex === i && !ttsPaused
                              ? <><Pause  className="w-3 h-3" /><span>Pause</span></>
                              : ttsIndex === i && ttsPaused
                              ? <><Play   className="w-3 h-3" /><span>Resume</span></>
                              : <><Volume2 className="w-3 h-3" /><span>Read aloud</span></>
                            }
                          </button>
                          {ttsIndex === i && ttsChunksRef.current.length > 0 && (
                            <div className="mt-2 px-3 py-2 rounded-lg bg-primary/8 border border-primary/20 text-xs leading-relaxed text-foreground/90 transition-all">
                              <span className="text-primary/50 font-mono mr-1.5 select-none">▶</span>
                              <span className="tts-highlight-sentence">
                                {ttsChunksRef.current[ttsChunkState] ?? ''}
                              </span>
                              <span className="text-primary/30 text-[10px] font-mono ml-2 select-none">
                                {ttsChunkState + 1}/{ttsChunksRef.current.length}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="min-w-0 max-w-[85%] rounded-2xl rounded-tr-sm px-4 py-3 text-sm leading-7 break-words" style={{ background: 'hsl(192 100% 50% / 0.07)', border: '1px solid hsl(192 100% 50% / 0.2)', color: 'hsl(192 100% 80%)' }}>
                          <p className="whitespace-pre-wrap">{m.content}</p>
                        </div>
                      )}
                    </div>
                  ))}
                  {streamingContent !== null && (
                    <div ref={streamingBubbleRef} className="flex gap-3 flex-row min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[0.625rem] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div>
                      <div className="min-w-0 max-w-[85%] text-sm leading-7 break-words">
                        {streamingContent === ''
                          ? <TutorTypingIndicator variant="generating" />
                          : <SafeMarkdown content={(streamingContent ?? '') + '\u258c'} forceCalloutType={AI_V2 && streamingCallout ? 'logic-check' : undefined} />
                        }
                      </div>
                    </div>
                  )}
                  {streamingContent === null && (loading || summarising) && (
                    <div className="flex gap-3 flex-row min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-primary/15 border border-primary/25 flex items-center justify-center text-[0.625rem] font-mono font-bold text-primary flex-shrink-0 mt-0.5">AI</div>
                      <div className="flex items-center gap-1 py-1">
                        <TutorTypingIndicator variant="grading" />
                      </div>
                    </div>
                  )}
                  {error && <ErrorCard raw={error} onRetry={AI_V2 && lessonFlow?.pendingAction ? undefined : () => { setError(null); send(lastSentTextRef.current, true); }} onDismiss={() => setError(null)} />}
                  <div ref={msgsEnd} />
                </div>

                <div className="border-t border-border bg-card/50 p-3 flex-shrink-0">
                  {AI_V2 && mode === 'learn' && (
                    <button
                      type="button"
                      aria-pressed={askMode}
                      onClick={() => setAskMode(v => !v)}
                      className={`mb-2 px-3 py-1 text-xs rounded-full border ${askMode ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}
                    >
                      Ask a question: {askMode ? 'on' : 'off'}
                    </button>
                  )}
                  {AI_V2 && mode === 'learn' && lessonFlow?.pendingAction && !loading && (
                    <button type="button" onClick={() => send(lessonFlow.pendingAction!.text, true)} className="w-full mb-2 px-4 py-2.5 rounded-xl border border-primary/40 bg-primary/10 text-primary text-sm font-semibold">
                      {lessonFlow.pendingAction.kind === 'next_block'
                        ? `Continue to ${lessonFlow.pendingAction.targetBlock ?? 'the next block'} →`
                        : lessonFlow.pendingAction.kind === 'continue_part'
                          ? 'Continue →'
                          : lessonFlow.pendingAction.kind === 'start_logic_checks'
                            ? "I'm ready for the Logic Checks →"
                            : 'Retry the pending AI response →'}
                    </button>
                  )}
                  {AI_V2 && mode === 'learn' && canContinueLesson(lessonFlow) && !loading && (
                    <div className="w-full mb-2 rounded-xl border border-primary/25 bg-primary/5 px-3 py-2">
                      <button onClick={() => send('[LESSON_CONTINUE]')} className="w-full px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90">
                        {lessonFlow.part === lessonFlow.parts ? "I'm ready for the Logic Checks →" : 'Continue →'}
                      </button>
                    </div>
                  )}
                  {AI_V2 && mode === 'learn' && lessonFlow?.phase === 'done' && lessonFlow.sectioned?.stage === 'overview' ? (
                    <div className={awaitingConfirmation && nextBlockName && !loading && lessonFlow?.pendingAction?.kind !== "next_block" ? "grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2" : "mb-2"}>
                      {awaitingConfirmation && nextBlockName && !loading && lessonFlow?.pendingAction?.kind !== 'next_block' ? (
                        <button
                          onClick={async () => {
                            if (lessonFlow) pendingTransitionRef.current = { threadId: threadRef.current, flow: lessonFlow };
                            setAwaitingConfirmation(false);
                            setNextBlockName(null);
                            const text = `Ready for ${nextBlockName}`;
                            setInput(text);
                            await send(text);
                          }}
                          className="w-full px-4 py-2.5 rounded-xl border border-primary/40 bg-primary/10 text-primary text-sm font-semibold hover:bg-primary/20 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
                        >
                          Ready for {nextBlockName} →
                        </button>
                      ) : null}
                      <SectionQuiz
                        cardId={lessonFlow.sectioned.cardId}
                        onTeachAgain={(sectionId, focus) => { reteachFocusRef.current = focus; void send(`[SECTION_RETEACH:${sectionId}]`); }}
                        onContinue={() => {
                          if (nextBlockName) {
                            if (lessonFlow) pendingTransitionRef.current = { threadId: threadRef.current, flow: lessonFlow };
                            setAwaitingConfirmation(false);
                            setNextBlockName(null);
                            void send(`Ready for ${nextBlockName}`);
                          }
                        }}
                      />
                    </div>
                  ) : (
                    awaitingConfirmation && nextBlockName && mode === 'learn' && !loading && lessonFlow?.pendingAction?.kind !== 'next_block' && (
                      <button
                        onClick={async () => {
                          if (lessonFlow) pendingTransitionRef.current = { threadId: threadRef.current, flow: lessonFlow };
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
                    )
                  )}
                  <div className="flex gap-2 items-end">
                    <textarea
                      ref={taRef}
                      rows={1}
                      value={input}
                      onChange={e => {
                        setInput(e.target.value);
                        const t = e.currentTarget;
                        t.style.height = 'auto';
                        t.style.height = `${Math.min(t.scrollHeight, 120)}px`;
                      }}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                      placeholder={loading ? 'Waiting for a reply…' : mode === 'lab' ? 'Paste terminal output or ask about the lab…' : mode === 'scenario' ? 'Your analysis or decision…' : 'Ask a question or respond to the Logic Check…'}
                      disabled={loading}
                      className="flex-1 bg-background border border-border rounded-xl px-4 py-3 text-sm resize-none min-h-[46px] max-h-[120px] focus:outline-none focus:border-primary/50 transition-colors disabled:opacity-60"
                    />
                    {loading ? (
                      <button
                        onClick={stopGenerating}
                        title="Stop generating"
                        className="w-11 h-11 flex-shrink-0 bg-destructive/15 border border-destructive/40 rounded-xl flex items-center justify-center hover:bg-destructive/25 transition-colors"
                      >
                        <Square className="h-3.5 w-3.5 text-destructive fill-destructive" />
                      </button>
                    ) : (
                      <button
                        onClick={() => send()}
                        disabled={!input.trim()}
                        className="w-11 h-11 flex-shrink-0 bg-primary rounded-xl flex items-center justify-center hover:bg-primary/90 disabled:opacity-30"
                      >
                        <Send className="h-4 w-4 text-primary-foreground" />
                      </button>
                    )}
                  </div>
                  <AIMessageCounter usage={aiUsage} tier={user?.tier} subscriptionExpiresAt={(user as Record<string, unknown> | null)?.subscription_expires_at as string | null} />
                  <p className="text-[11px] font-mono text-muted-foreground mt-1 px-1">{loading ? 'Tap ■ to stop the response' : <>ENTER = send &nbsp;·&nbsp; SHIFT+ENTER = new line</>}</p>
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
