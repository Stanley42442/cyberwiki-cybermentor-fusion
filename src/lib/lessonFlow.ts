/** Pure lesson-flow state transitions for the AI V2 course tutor. */
export const LOGIC_CHECKS_PER_BLOCK = 3;

export type LessonPhase = 'teach' | 'check' | 'done';

export interface LessonFlowState {
  part: number;
  parts: number;
  check: number;
  checks: number;
  phase: LessonPhase;
  retryCount: 0 | 1;
  currentQuestion: string | null;
  previousQuestions: string[];
  blockName: string;
  partTitles: string[];
}

export function createLessonFlow(parts: number, checks = LOGIC_CHECKS_PER_BLOCK, partTitles: string[] = [], blockName = ''): LessonFlowState {
  const safeParts = Math.max(1, Math.floor(parts));
  const safeChecks = Math.max(1, Math.floor(checks));
  return {
    part: 1,
    parts: safeParts,
    check: 0,
    checks: safeChecks,
    phase: 'teach',
    retryCount: 0,
    currentQuestion: null,
    previousQuestions: [],
    blockName,
    partTitles: Array.from({ length: safeParts }, (_, i) => partTitles[i] ?? `Part ${i + 1}`),
  };
}

/** The final teaching part opens checks after its teaching reply or a clarification reply. */
export function shouldStartChecksAfterTeachingReply(state: LessonFlowState, intent: 'teach' | 'question'): boolean {
  return state.phase === 'teach' && state.part === state.parts && (intent === 'teach' || intent === 'question');
}

/** Advances teaching only; the last part opens check 1 without asking it in the same reply. */
export function continueLesson(state: LessonFlowState): LessonFlowState {
  if (state.phase !== 'teach') return state;
  if (state.part < state.parts) return { ...state, part: state.part + 1 };
  return { ...state, phase: 'check', check: 1, retryCount: 0, currentQuestion: null };
}

/** Records the current check question and prevents a question from being reused. */
export function setCheckQuestion(state: LessonFlowState, question: string): LessonFlowState {
  if (state.phase !== 'check' || !question.trim()) return state;
  const normalize = (value: string) => value
    .toLocaleLowerCase()
    .replace(/^[\s#>*_🔍]*(?:logic\s*check)[\s*_:#-]*/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  const normalized = normalize(question);
  if (!normalized || state.previousQuestions.some(q => normalize(q) === normalized)) return state;
  return {
    ...state,
    currentQuestion: question.trim(),
    previousQuestions: [...state.previousQuestions, question.trim()],
  };
}

/** A wrong first attempt retries the same check once; every other outcome advances. */
export function resolveCheck(state: LessonFlowState, correct: boolean): LessonFlowState {
  if (state.phase !== 'check' || state.check < 1) return state;
  if (!correct && state.retryCount === 0) return { ...state, retryCount: 1 };
  const next = state.check + 1;
  if (next > state.checks) {
    return { ...state, phase: 'done', check: state.checks, retryCount: 0, currentQuestion: null };
  }
  return { ...state, check: next, retryCount: 0, currentQuestion: null };
}

/** Restores persisted data defensively; invalid or stale shapes start a fresh flow. */
export function restoreLessonFlow(value: unknown): LessonFlowState | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<LessonFlowState>;
  if (!Number.isInteger(v.part) || !Number.isInteger(v.parts) || !Number.isInteger(v.check) ||
      !Number.isInteger(v.checks) || !['teach', 'check', 'done'].includes(String(v.phase)) ||
      !Array.isArray(v.previousQuestions)) return null;
  if ((v.part as number) < 1 || (v.part as number) > (v.parts as number) ||
      (v.check as number) < 0 || (v.check as number) > (v.checks as number)) return null;
  return {
    part: v.part as number,
    parts: v.parts as number,
    check: v.check as number,
    checks: v.checks as number,
    phase: v.phase as LessonPhase,
    retryCount: v.retryCount === 1 ? 1 : 0,
    currentQuestion: typeof v.currentQuestion === 'string' ? v.currentQuestion : null,
    previousQuestions: (v.previousQuestions as unknown[]).filter((q): q is string => typeof q === 'string'),
    blockName: typeof v.blockName === 'string' ? v.blockName : '',
    partTitles: Array.isArray(v.partTitles) ? v.partTitles.filter((p): p is string => typeof p === 'string').slice(0, 3) : [],
  };
}
