/** Pure lesson-flow state transitions for the AI V2 course tutor. */
export const LOGIC_CHECKS_PER_BLOCK = 3;

export type LessonPhase = 'teach' | 'check' | 'done';

export interface LessonPartPlan {
  title: string;
  ideas: string[];
}

export interface SectionedLessonState {
  cardId: string;
  sectionIds: string[];
  sectionTitles: string[];
  currentSection: number;
  overview: unknown;
  previousReplyExcerpt?: string;
  /** Quiz misses that the current re-teach is limited to. */
  reteachFocus?: string[];
  stage: 'teaching' | 'overview';
}

export type PendingLessonAction = {
  /** Stable id reused for every retry of this logical operation. */
  id: string;
  kind: 'retry_response' | 'continue_part' | 'start_logic_checks' | 'next_block';
  text: string;
  targetBlock?: string | null;
  /** Destination thread is allocated before creation, making retries idempotent. */
  targetThreadId?: string | null;
  sourceThreadId?: string | null;
  sourceSessionKey?: string | null;
  /** State the operation is expected to produce, captured before execution. */
  expectedState?: string;
  /** Bounded context needed to reconstruct the original request after a new session. */
  context?: {
    courseId?: string;
    topicId?: string;
    blockName?: string;
    phase?: LessonPhase;
    part?: number;
    check?: number;
    currentQuestion?: string | null;
    recentMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  };
  createdAt: string;
};

export interface LessonFlowState {
  /** Durable action intent; cleared only after its outcome is saved. */
  pendingAction?: PendingLessonAction | null;
  /** Parent-topic navigation metadata, retained when a subtopic gets its own thread. */
  blockIndex?: number | null;
  blockCount?: number | null;
  nextBlockName?: string | null;
  topicBlocks?: string[];
  sectioned?: SectionedLessonState;
  part: number;
  parts: number;
  partPlan: LessonPartPlan[];
  partIdeas: string[];
  check: number;
  checks: number;
  phase: LessonPhase;
  retryCount: 0 | 1;
  currentQuestion: string | null;
  previousQuestions: string[];
  blockName: string;
  partTitles: string[];
}

export function normalizeLessonPlan(
  plannerResult: unknown,
  ideaCount: number,
  fallbackIdeas: string[] = [],
): LessonPartPlan[] {
  const rawParts = plannerResult && typeof plannerResult === 'object' &&
    Array.isArray((plannerResult as { parts?: unknown }).parts)
    ? (plannerResult as { parts: unknown[] }).parts : [];
  const clean = rawParts.map((part, index) => {
    const item = part && typeof part === 'object' ? part as { title?: unknown; ideas?: unknown } : {};
    return {
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : `Part ${index + 1}`,
      ideas: Array.isArray(item.ideas) ? item.ideas.filter((idea): idea is string => typeof idea === 'string' && !!idea.trim()).map(idea => idea.trim()) : [],
    };
  });
  const unique = (values: string[]) => {
    const seen = new Set<string>();
    return values.filter(value => {
      const key = value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const plannedIdeas = unique(clean.flatMap(part => part.ideas));
  const ideas = plannedIdeas.length ? plannedIdeas : unique(fallbackIdeas);
  const count = Math.max(1, Math.floor(ideaCount || ideas.length || 1));
  const explicitMultiStepSplit = clean.length === 3 && clean.every(part => part.ideas.length > 0);
  const partCount = count <= 2 ? 1 : count <= 4 ? (explicitMultiStepSplit ? 3 : 2) : 3;
  const safeIdeas = ideas.length ? ideas : Array.from({ length: count }, (_, i) => `Core idea ${i + 1}`);
  const grouped: string[][] = Array.from({ length: partCount }, () => []);
  safeIdeas.forEach((idea, index) => grouped[Math.min(partCount - 1, Math.floor(index * partCount / safeIdeas.length))].push(idea));
  return grouped.map((group, index) => ({
    title: clean[index]?.title ?? (group[0] ?? `Part ${index + 1}`),
    ideas: group,
  }));
}

/**
 * Removes an unsolicited verdict/feedback paragraph from a check-generation reply.
 * A check request has no student answer to evaluate; only the question is displayable.
 */
export function stripLeadingVerdictBlock(raw: string): string {
  let text = raw.replace(/\[RESPONSE_START\]/g, '')
    .replace(/<!--VERDICT:(?:correct|incorrect|partial)-->\s*/gi, '').trim();
  const verdict = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:Correct[.!]?|Incorrect[.!]?|Partially\s+correct(?:\s*[—–-][^\n]*)?|Not\s+quite\s+(?:right|correct)\.?)[^\n]*(?:\r?\n\s*\r?\n|\r?\n(?=\s*(?:#{1,6}\s*)?(?:\*\*|__)?Logic\s*Check))/i;
  const match = verdict.exec(text);
  if (match) text = text.slice(match[0].length).trimStart();
  return text.replace(/^\s*(?:#{1,6}\s*)?(?:\*\*|__)?Logic\s*Check(?:\*\*|__)?\s*:?\s*/i, '').trim();
}

/** Removes a model-authored understanding prompt; the client appends it once after callouts. */
export function stripUnderstandingPrompt(raw: string): string {
  return raw
    .replace(/^[ \t]*(?:>\s*)?Did that make sense\? Continue, or ask me anything about this part\.?[ \t]*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Builds an explicit continuity constraint for later teaching parts. */
export function buildTeachingContinuityContext(part: number, previousTeaching: string, maxChars = 2500): string {
  const prior = previousTeaching.trim();
  if (part <= 1 || !prior) return '';
  const excerpt = prior.length > maxChars ? prior.slice(-maxChars) : prior;
  return [
    'ACTUAL CONTENT ALREADY TAUGHT IN THIS BLOCK (authoritative transcript; do not repeat it):',
    excerpt,
    'CONTINUITY RULES:',
    '- Continue directly from the point where the previous part ended; do not restart with a new overview or repeat its opening paragraph.',
    '- Do not re-explain the abacus, the origins of computation, or the automatic carry mechanism if they already appear above.',
    '- A brief linking sentence is allowed, but spend the response on the new assigned ideas only.',
    '- Do not paraphrase the previous part as an introduction, recap, or conclusion.',
    'Use only the facts in the current lesson card; if a detail is absent, do not invent it.',
  ].join('\n');
}

/** Collects only teaching replies from the active block, excluding checks and evaluations. */
export function taughtMaterialForBlock(
  messages: Array<{ role: string; content: string; isLogicCheck?: boolean; verdict?: string; isSummary?: boolean; isInternal?: boolean }>,
  blockName: string,
  maxChars = 2500,
): string {
  const normalized = (value: string) => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const target = normalized(blockName);
  let start = -1;
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message.role === 'user' && /^Ready for\s+/i.test(message.content) &&
        normalized(message.content.replace(/^Ready for\s+/i, '')) === target) start = i + 1;
  }
  const teaching = messages.slice(start >= 0 ? start : 0)
    .filter(message => message.role === 'assistant' && !message.isLogicCheck && !message.verdict && !message.isSummary && !message.isInternal)
    .map(message => stripUnderstandingPrompt(message.content))
    .filter(Boolean)
    .join('\n\n');
  return teaching.length > maxChars ? teaching.slice(-maxChars) : teaching;
}

/**
 * Finds proper names and multi-word technical phrases in a question that are absent
 * from the material actually taught in this block.
 */
export function untaughtTerms(question: string, taughtText: string): string[] {
  const candidates = new Set<string>();
  const stop = new Set([
    'a','an','and','are','as','at','be','by','can','could','did','do','does','for','from','had','has','have',
    'how','if','in','into','is','it','its','may','might','of','on','or','should','that','the','their','them',
    'then','there','these','this','those','to','was','were','what','when','where','which','who','why','will',
    'with','would','you','your','logic','check','explain','describe','compare','using','used','use',
  ]);
  const technicalHeads = new Set([
    'wheel','wheels','drum','drums','gear','gears','engine','engines','calculator','calculators',
    'accumulator','accumulators','counter','counters','register','registers','mechanism','mechanisms',
    'pulley','pulleys','lever','levers','shaft','shafts','crank','cranks','escapement','escapements',
    'circuit','circuits','protocol','protocols','algorithm','algorithms','architecture','architectures',
  ]);
  const words = question.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  for (let i = 0; i < words.length - 1; i++) {
    const first = words[i].toLocaleLowerCase();
    const second = words[i + 1].toLocaleLowerCase();
    if (!stop.has(first) && technicalHeads.has(second)) candidates.add(words[i] + ' ' + words[i + 1]);
  }
  // Proper names: a capitalised word in mid-sentence, or a pair of capitalised words at a sentence start.
  // Judged one word at a time so a sentence like "Leibniz considered ..." is not read as a technical phrase.
  const sentences = question.split(/(?<=[.?!])\s+/);
  for (const sentence of sentences) {
    const tokens: string[] = sentence.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
    tokens.forEach((word, i) => {
      if (!/^[A-Z][a-z]/.test(word) || stop.has(word.toLocaleLowerCase())) return;
      const startsSentence = i === 0;
      if (startsSentence && !/^[A-Z][a-z]/.test(tokens[1] ?? '')) return;
      candidates.add(word);
    });
  }
  const taught = taughtText.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...candidates].filter(term => {
    const normalized = term.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
    if (!normalized) return false;
    // A single name must appear as a whole word; a phrase must appear as written.
    return normalized.includes(' ') ? !taught.includes(normalized) : !(' ' + taught + ' ').includes(' ' + normalized + ' ');
  });
}

export interface SplitCheckReply {
  feedback: string;
  question: string | null;
}

/** Separates the verdict/feedback from an optional next Logic Check in one model reply. */
export function splitCheckReply(raw: string): SplitCheckReply {
  const clean = raw.replace(/\[RESPONSE_START\]/g, '').replace(/<!--VERDICT:(?:correct|incorrect|partial)-->\s*/gi, '').trim();
  const match = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*|__)?Logic\s*Check(?:\*\*|__)?\s*:\s*/i.exec(clean);
  if (!match || match.index === undefined) return { feedback: clean, question: null };
  const feedback = clean.slice(0, match.index).trim();
  const question = clean.slice(match.index + match[0].length).trim();
  return { feedback, question: question || null };
}

/** Drops model-authored block transitions or new teaching after the client has completed a block. */
export function stripNextBlockLeak(text: string, blockDone: boolean): string {
  if (!blockDone) return text;
  const transition = /\b(?:we(?:'ll| will) now|let'?s|now we can|now let'?s)\s+(?:move|go|proceed) to (?:the )?next block\b|\b(?:next block(?: is|:)|ready for the next block|moving on to the next block)\b/i.exec(text);
  const check = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*|__)?Logic\s*Check(?:\*\*|__)?\s*:/i.exec(text);
  const teachingHeading = /(?:^|\n)\s*#{1,3}\s+/.exec(text);
  const cut = [transition?.index, check?.index, teachingHeading?.index].filter((value): value is number => value !== undefined);
  return cut.length ? text.slice(0, Math.min(...cut)).trim() : text.trim();
}

export function setPendingLessonAction(
  state: LessonFlowState,
  action: PendingLessonAction,
): LessonFlowState {
  return { ...state, pendingAction: action };
}

export function clearPendingLessonAction(state: LessonFlowState): LessonFlowState {
  return { ...state, pendingAction: null };
}

/**
 * Deterministic UUID-shaped identifier for one logical lesson operation.
 * Identical state + intent on two devices produces the same action/thread id.
 */
/** Messages the app writes for students. The error card shows these word for word. */
export const SAVED_ACTION_MESSAGE = 'Finish the saved lesson action first. Its recovery button is still available below.';
export const SECTION_GONE_MESSAGE = 'That approved quiz section is no longer available. Reload the lesson.';
export const STUDENT_FACING_MESSAGES: readonly string[] = [SAVED_ACTION_MESSAGE, SECTION_GONE_MESSAGE];

/**
 * An unfinished action blocks new messages so it cannot be overwritten. Re-teaching a
 * quiz section is the exception to a stalled move to the next block: it stays in this
 * block, and the move is still offered again when the re-teach ends.
 */
export function isBlockedByPendingAction(pending: PendingLessonAction | null | undefined, text: string): boolean {
  if (!pending) return false;
  return !(pending.kind === 'next_block' && text.startsWith('[SECTION_RETEACH:'));
}

export function stableLessonId(seed: string): string {
  const hash = (value: string, initial: number) => {
    let result = initial >>> 0;
    for (let index = 0; index < value.length; index++) {
      result = Math.imul(result ^ value.charCodeAt(index), 16777619) >>> 0;
    }
    return result.toString(16).padStart(8, '0');
  };
  const hex = [
    hash(seed, 2166136261),
    hash(seed, 2246822519),
    hash(seed, 3266489917),
    hash(seed, 668265263),
  ].join('').split('');
  hex[12] = '5';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const value = hex.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

/** Keep at most one assistant result for each durable action identifier. */
export function dedupeActionMessages<T extends { actionId?: string }>(messages: T[]): T[] {
  const completed = new Set<string>();
  return messages.filter(message => {
    if (!message.actionId) return true;
    if (completed.has(message.actionId)) return false;
    completed.add(message.actionId);
    return true;
  });
}

/**
 * Picks the topic's block list when a subtopic starts. The saved list wins; text scraped from an
 * assistant reply is only a fallback, because vocabulary callouts look like a block list.
 */
export function resolveTopicBlocks(blockName: string, ...candidates: Array<string[] | null | undefined>): string[] {
  const target = blockName.trim().toLocaleLowerCase();
  const lists = candidates.filter((list): list is string[] => !!list?.length);
  return lists.find(list => list.some(name => name.trim().toLocaleLowerCase() === target)) ?? lists[0] ?? [];
}

export function createLessonFlow(parts: number, checks = LOGIC_CHECKS_PER_BLOCK, partTitles: string[] = [], blockName = '', partIdeas: string[][] = []): LessonFlowState {
  const safeParts = Math.max(1, Math.min(3, Math.floor(parts)));
  const safeChecks = Math.max(1, Math.floor(checks));
  const titles = Array.from({ length: safeParts }, (_, i) => partTitles[i] ?? `Part ${i + 1}`);
  const ideas = Array.from({ length: safeParts }, (_, i) => partIdeas[i] ?? []);
  return {
    pendingAction: null,
    blockIndex: null,
    blockCount: null,
    nextBlockName: null,
    topicBlocks: [],
    part: 1,
    parts: safeParts,
    partPlan: titles.map((title, i) => ({ title, ideas: ideas[i] })),
    partIdeas: ideas[0],
    check: 0,
    checks: safeChecks,
    phase: 'teach',
    retryCount: 0,
    currentQuestion: null,
    previousQuestions: [],
    blockName,
    partTitles: titles,
  };
}

/** The topic overview is saved as a teach-phase flow with no block; there is nothing to continue yet. */
export function canContinueLesson(state: LessonFlowState | null | undefined): boolean {
  return !!state && state.phase === 'teach' && !!state.blockName.trim() && !state.pendingAction;
}

/** A persisted adaptive plan is reusable when retrying the same block-start action. */
export function hasReusableLessonPlan(state: LessonFlowState | null | undefined, blockName: string): state is LessonFlowState {
  if (!state || state.phase !== 'teach' || state.blockName.trim().toLocaleLowerCase() !== blockName.trim().toLocaleLowerCase()) return false;
  if (state.sectioned) return state.sectioned.sectionIds.length === state.parts && state.sectioned.sectionTitles.length === state.parts;
  return state.partPlan.length === state.parts &&
    state.partPlan.length > 0 &&
    state.partPlan.every(part => typeof part.title === 'string' && !!part.title.trim() && Array.isArray(part.ideas) && part.ideas.length > 0);
}

/** The final teaching part opens checks after its teaching reply or a clarification reply. */
export function shouldStartChecksAfterTeachingReply(state: LessonFlowState, intent: 'teach' | 'question'): boolean {
  return state.phase === 'teach' && state.part === state.parts && (intent === 'teach' || intent === 'question');
}

/** Advances teaching only; the last part opens check 1 without asking it in the same reply. */
export function continueLesson(state: LessonFlowState): LessonFlowState {
  if (state.phase !== 'teach') return state;
  if (state.sectioned) {
    if (state.part < state.parts) {
      const nextPart = state.part + 1;
      return {
        ...state,
        part: nextPart,
        partIdeas: [],
        sectioned: { ...state.sectioned, currentSection: nextPart - 1 },
      };
    }
    return { ...state, phase: 'done', sectioned: { ...state.sectioned, stage: 'overview' } };
  }
  if (state.part < state.parts) {
    const nextPart = state.part + 1;
    return { ...state, part: nextPart, partIdeas: state.partPlan[nextPart - 1]?.ideas ?? [] };
  }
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
  const partTitles = Array.isArray(v.partTitles)
    ? v.partTitles.filter((p): p is string => typeof p === 'string').slice(0, 3)
    : [];
  const partPlan: LessonPartPlan[] = Array.isArray(v.partPlan)
    ? v.partPlan.slice(0, 3).map((item, i) => {
        const part = item && typeof item === 'object' ? item as { title?: unknown; ideas?: unknown } : {};
        return {
          title: typeof part.title === 'string' ? part.title : (partTitles[i] ?? `Part ${i + 1}`),
          ideas: Array.isArray(part.ideas) ? part.ideas.filter((idea): idea is string => typeof idea === 'string') : [],
        };
      })
    : partTitles.map(title => ({ title, ideas: [] }));
  const partIdeas = Array.isArray(v.partIdeas)
    ? v.partIdeas.filter((idea): idea is string => typeof idea === 'string')
    : (partPlan[(v.part as number) - 1]?.ideas ?? []);
  const pending = v.pendingAction && typeof v.pendingAction === 'object'
    ? v.pendingAction as Partial<PendingLessonAction>
    : null;
  const rawSectioned = v.sectioned && typeof v.sectioned === 'object'
    ? v.sectioned as Partial<SectionedLessonState>
    : null;
  const sectioned: SectionedLessonState | undefined = rawSectioned &&
    typeof rawSectioned.cardId === 'string' &&
    Array.isArray(rawSectioned.sectionIds) &&
    Array.isArray(rawSectioned.sectionTitles) &&
    rawSectioned.sectionIds.length >= 1 &&
    rawSectioned.sectionIds.length <= 3 &&
    rawSectioned.sectionIds.length === rawSectioned.sectionTitles.length &&
    rawSectioned.sectionIds.every(id => typeof id === 'string') &&
    rawSectioned.sectionTitles.every(title => typeof title === 'string') &&
    Number.isInteger(rawSectioned.currentSection) &&
    (rawSectioned.currentSection as number) >= 0 &&
    (rawSectioned.currentSection as number) < rawSectioned.sectionIds.length
      ? {
          cardId: rawSectioned.cardId,
          sectionIds: rawSectioned.sectionIds as string[],
          sectionTitles: rawSectioned.sectionTitles as string[],
          currentSection: rawSectioned.currentSection as number,
          overview: rawSectioned.overview,
          previousReplyExcerpt: typeof rawSectioned.previousReplyExcerpt === 'string' ? rawSectioned.previousReplyExcerpt.slice(-400) : undefined,
          reteachFocus: Array.isArray(rawSectioned.reteachFocus)
            ? rawSectioned.reteachFocus.filter((line): line is string => typeof line === 'string').slice(0, 6)
            : undefined,
          stage: rawSectioned.stage === 'overview' ? 'overview' : 'teaching',
        }
      : undefined;
  const pendingAction: PendingLessonAction | null = pending &&
    typeof pending.id === 'string' &&
    (pending.kind === 'retry_response' || pending.kind === 'continue_part' ||
      pending.kind === 'start_logic_checks' || pending.kind === 'next_block') &&
    typeof pending.text === 'string'
      ? {
          ...pending,
          id: pending.id,
          kind: pending.kind,
          text: pending.text,
          targetBlock: typeof pending.targetBlock === 'string' ? pending.targetBlock : null,
          targetThreadId: typeof pending.targetThreadId === 'string' ? pending.targetThreadId : null,
          sourceThreadId: typeof pending.sourceThreadId === 'string' ? pending.sourceThreadId : null,
          sourceSessionKey: typeof pending.sourceSessionKey === 'string' ? pending.sourceSessionKey : null,
          expectedState: typeof pending.expectedState === 'string' ? pending.expectedState : undefined,
          context: pending.context && typeof pending.context === 'object' ? pending.context as PendingLessonAction['context'] : undefined,
          createdAt: typeof pending.createdAt === 'string' ? pending.createdAt : '',
        }
      : null;
  return {
    pendingAction,
    blockIndex: Number.isInteger(v.blockIndex) ? v.blockIndex as number : null,
    blockCount: Number.isInteger(v.blockCount) ? v.blockCount as number : null,
    nextBlockName: typeof v.nextBlockName === 'string' ? v.nextBlockName : null,
    topicBlocks: Array.isArray(v.topicBlocks) ? v.topicBlocks.filter((name): name is string => typeof name === 'string').slice(0, 100) : [],
    ...(sectioned ? { sectioned } : {}),
    part: v.part as number,
    parts: v.parts as number,
    check: v.check as number,
    checks: v.checks as number,
    phase: v.phase as LessonPhase,
    retryCount: v.retryCount === 1 ? 1 : 0,
    currentQuestion: typeof v.currentQuestion === 'string' ? v.currentQuestion : null,
    previousQuestions: (v.previousQuestions as unknown[]).filter((q): q is string => typeof q === 'string'),
    blockName: typeof v.blockName === 'string' ? v.blockName : '',
    partTitles,
    partPlan,
    partIdeas,
  };
}

/** Prefer authoritative provider finish reasons; use prose heuristics only for legacy/no-reason streams. */
export function isTruncatedByFinishReason(finishReason: string | null | undefined, raw: string): boolean {
  if (finishReason) {
    const finish = finishReason.toUpperCase();
    if (finish === 'MAX_TOKENS' || finish === 'LENGTH') return true;
    if (['SAFETY', 'RECITATION', 'OTHER'].includes(finish)) return raw.trim().length < 80;
    return false;
  }
  return isLikelyTruncatedResponse(raw);
}

/** Conservative fallback guard for responses without a provider finish reason. */
export function isLikelyTruncatedResponse(raw: string): boolean {
  const text = stripUnderstandingPrompt(raw).replace(/\[RESPONSE_START\]/g, '').trim();
  if (!text) return true;
  if (/(?:\.{3}|…|[,;:]|\b(?:a|an|the|of|to|for|with|and|or|but|because|which|that|while|as|by|from|into|through|is|are|was|were|be|been|being|can|could|would|should))$/i.test(text)) return true;
  const fence = String.fromCharCode(96).repeat(3);
  const fences = (text.match(new RegExp(fence, 'g')) ?? []).length;
  return fences % 2 === 1;
}

export interface HistoryTurn { role: string; content: string }

/**
 * The tutor API rejects an empty `contents` array (HTTP 400, and the legacy fallback rejects it too).
 * Hidden control turns never reach the model, and later teaching parts also drop earlier assistant turns,
 * so the remaining history can be empty, or end on an old student question. Make it valid and unambiguous.
 */
export function finalizeModelHistory<T extends HistoryTurn>(
  history: T[],
  opts: { laterTeachingPart: boolean; reteach?: boolean; teachingBlockName?: string; blockName?: string; part?: number },
): T[] {
  if (opts.reteach) {
    return [...history, { role: 'user', content: 'Re-teach only what I missed in the quiz.' } as T];
  }
  if (opts.laterTeachingPart) {
    const where = opts.blockName ? ' of "' + opts.blockName + '"' : '';
    return [...history, { role: 'user', content: 'Continue the lesson with part ' + (opts.part ?? 'next') + where + '.' } as T];
  }
  if (history.length === 0) {
    const content = opts.teachingBlockName
      ? 'Begin teaching the subtopic "' + opts.teachingBlockName + '" as requested.'
      : 'Continue as instructed.';
    return [{ role: 'user', content } as T];
  }
  if (history[history.length - 1]?.role !== 'user') {
    return [...history, { role: 'user', content: 'Continue as instructed.' } as T];
  }
  return history;
}


/** Stable, unindented planner context; preserve the legacy paragraph separation. */
export function buildAdaptiveLessonPlannerContext(input: {
  block: string;
  topic: string;
  cardContent: string;
  keyPoints: string[];
}): string {
  return [
    "Block: " + input.block,
    "Topic: " + input.topic,
    "Lesson card content: " + (input.cardContent || "(no lesson card content available)"),
    "Lesson card key points: " + (input.keyPoints.length ? input.keyPoints.join("; ") : "(none available)"),
    "Plan 1, 2, or 3 appropriately sized teaching parts. Each part must include its own title and a list of the distinct ideas it will teach.",
  ].join("\n\n");
}
