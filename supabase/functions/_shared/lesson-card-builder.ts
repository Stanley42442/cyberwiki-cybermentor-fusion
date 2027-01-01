export type BuilderAction = "cards" | "sections" | "quiz" | "check" | "resolve" | "discard" | "approve";

export function parseBuilderAction(value: unknown): BuilderAction {
  if (value === undefined || value === null || value === "") return "cards";
  if (value === "cards" || value === "sections" || value === "quiz" ||
      value === "check" || value === "resolve" || value === "discard" ||
      value === "approve") return value;
  throw new TypeError("action must be cards, sections, quiz, check, resolve, discard, or approve");
}

export interface SectionDraft {
  title: string;
  content: string;
  key_points: string[];
}

export interface OverviewDraft {
  key_points: string[];
  terms: Array<{ term: string; definition: string }>;
  common_mistake: string;
  simple_terms: string;
  real_world: string;
}

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

const stringList = (value: unknown, min: number, max: number, itemMax = 240): string[] => {
  if (!Array.isArray(value)) return [];
  const items = value.map((item) => clean(item, itemMax)).filter(Boolean).slice(0, max);
  return items.length >= min ? items : [];
};

export function normalizeOverview(value: unknown): OverviewDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("overview must be an object");
  }
  const row = value as Record<string, unknown>;
  const key_points = stringList(row.key_points, 3, 8);
  const rawTerms = Array.isArray(row.terms) ? row.terms : [];
  const terms = rawTerms.map((entry) => {
    const term = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    return { term: clean(term.term, 120), definition: clean(term.definition, 500) };
  }).filter((term) => term.term && term.definition).slice(0, 8);
  const common_mistake = clean(row.common_mistake, 1200);
  const simple_terms = clean(row.simple_terms, 1200);
  const real_world = clean(row.real_world, 1200);
  if (!key_points.length || terms.length < 3 || !common_mistake || !simple_terms || !real_world) {
    throw new TypeError("overview is missing key points, terms, common_mistake, simple_terms, or real_world");
  }
  return { key_points, terms, common_mistake, simple_terms, real_world };
}

export function normalizeSections(value: unknown): SectionDraft[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) {
    throw new TypeError("sections must contain between one and three items");
  }
  const sections = value.map((entry, index) => {
    const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const title = clean(row.title, 160);
    const content = clean(row.content, 5000);
    const key_points = stringList(row.key_points, 2, 8);
    if (!title || content.length < 500 || !key_points.length) {
      throw new TypeError(`section ${index + 1} must have a title, at least 500 characters of content, and key points`);
    }
    return { title, content, key_points };
  });
  const titles = sections.map((section) => section.title.toLocaleLowerCase());
  if (new Set(titles).size !== titles.length) throw new TypeError("section titles must be unique");
  return sections;
}

export interface QuizSection {
  id: string;
  title: string;
}

export interface QuizDraft {
  section_id: string;
  type: "mcq" | "written";
  position: number;
  prompt: string;
  options: string[];
  correct_option: number | null;
  explanation: string;
  marking_points: string[];
}

const norm = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, " ");

// Models often name the type their own way ("MCQ", "multiple_choice", "Written answer").
function questionType(value: unknown): "mcq" | "written" | null {
  const key = typeof value === "string" ? value.toLowerCase().replace(/[^a-z]/g, "") : "";
  if (["mcq", "multiplechoice", "multiplechoicequestion", "objective"].includes(key)) return "mcq";
  if (["written", "writtenquestion", "writtenanswer", "shortanswer", "openended", "theory", "essay"].includes(key)) return "written";
  return null;
}

export const QUIZ_DISTRACTOR_GUIDANCE =
  "Each wrong option must be a believable mistake a student who half-understood this section could make: a real mix-up between ideas in this section, a true statement that does not answer this question, or cause and effect swapped. Do not use absurd, extreme, or obviously false distractors, including absolute wording such as permanent, all, or automatically upgrades. Keep all four options similar in length and grammatical structure. Exactly one option must be correct according to the supplied section text.";

export function normalizeQuizQuestions(value: unknown, sections: QuizSection[]): QuizDraft[] {
  if (!Array.isArray(value) || !sections.length) throw new TypeError("questions and sections are required");
  const sectionByTitle = new Map(sections.map((section) => [norm(section.title), section]));
  const counts = new Map<string, { mcq: number; written: number }>();
  const positions = new Map<string, number>();
  const result: QuizDraft[] = [];

  for (const entry of value) {
    const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const section = sectionByTitle.get(norm(clean(row.section_title, 160)));
    if (!section) throw new TypeError("every question must name a known section_title");
    const type = questionType(row.type);
    if (!type) throw new TypeError(`question type must be mcq or written, got ${JSON.stringify(row.type ?? null).slice(0, 60)}`);
    const prompt = clean(row.prompt, 900);
    const explanation = clean(row.explanation, 1200);
    if (prompt.length < 15) throw new TypeError("question prompt is too short");
    const count = counts.get(section.id) ?? { mcq: 0, written: 0 };
    count[type]++;
    counts.set(section.id, count);
    const position = (positions.get(`${section.id}:${type}`) ?? 0) + 1;
    positions.set(`${section.id}:${type}`, position);

    if (type === "mcq") {
      const options = stringList(row.options, 4, 4, 500);
      const correct_option = row.correct_option;
      if (options.length !== 4 || new Set(options.map((option) => norm(option))).size !== 4 ||
          !Number.isInteger(correct_option) || (correct_option as number) < 0 || (correct_option as number) > 3 ||
          !explanation) {
        throw new TypeError("each MCQ needs four distinct options, a zero-based correct_option, and an explanation");
      }
      result.push({ section_id: section.id, type, position, prompt, options, correct_option: correct_option as number, explanation, marking_points: [] });
    } else {
      const marking_points = stringList(row.marking_points, 2, 8, 400);
      if (count.written > 1 || !marking_points.length) throw new TypeError("each section needs exactly one written question with marking points");
      result.push({ section_id: section.id, type, position, prompt, options: [], correct_option: null, explanation, marking_points });
    }
  }

  for (const section of sections) {
    const count = counts.get(section.id) ?? { mcq: 0, written: 0 };
    if (count.mcq < 2 || count.mcq > 3 || count.written !== 1) {
      throw new TypeError(`section "${section.title}" needs two or three MCQs and exactly one written question`);
    }
  }
  if (result.length !== value.length) throw new TypeError("not all questions could be validated");
  return result;
}

export type FindingKind = "added_fact" | "added_explanation" | "contradiction";
export type FindingStatus = "open" | "kept" | "deleted";
export type FindingAccuracy = "correct" | "doubtful" | "wrong";
export type FindingValue = "important" | "helpful" | "minor";
export type FindingRecommendation = "Keep" | "Remove" | "Your call" | "Not rated";
export function canResolveFinding(
  cardStatus: string,
  sectionStatuses: readonly string[],
  findingStatus: FindingStatus,
  operation: "keep" | "delete",
): boolean {
  if (cardStatus !== "draft" || sectionStatuses.some((status) => status !== "draft")) return false;
  return operation === "keep"
    ? findingStatus === "open"
    : findingStatus === "open" || findingStatus === "kept";
}


export interface FactFinding {
  id: string;
  section_id: string;
  quote: string;
  kind: FindingKind;
  reason: string;
  status: FindingStatus;
  accuracy?: FindingAccuracy | null;
  value?: FindingValue | null;
  advice?: string | null;
}
export interface FactCheckTarget {
  section_id: string;
  text: string;
}
export interface NormalizedFactCheck {
  findings: FactFinding[];
  unmatched: number;
}

export function findingRecommendation(
  finding: Pick<FactFinding, "kind" | "accuracy" | "value">,
): FindingRecommendation {
  if (finding.kind === "contradiction" || finding.accuracy === "wrong" || finding.accuracy === "doubtful") {
    return "Remove";
  }
  if (finding.accuracy === "correct") {
    if (finding.value === "important" || finding.value === "helpful") return "Keep";
    if (finding.value === "minor") return "Your call";
  }
  return "Not rated";
}

function optionalRating<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? value as T
    : null;
}

function normalizeAdvice(value: unknown): string | null {
  const text = clean(value, 200);
  if (!text) return null;
  const end = text.search(/[.!?](?:\s|$)/);
  return (end >= 0 ? text.slice(0, end + 1) : text).trim() || null;
}

export function normalizeFactCheck(value: unknown, targets: FactCheckTarget[]): NormalizedFactCheck {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("fact-check response must be an object");
  }
  const row = value as Record<string, unknown>;
  if (!Array.isArray(row.findings)) throw new TypeError("fact-check response must contain a findings array");
  const targetById = new Map(targets.map((target) => [target.section_id, target.text]));
  const findings: FactFinding[] = [];
  const seen = new Set<string>();
  let unmatched = 0;
  for (const item of row.findings.slice(0, 100)) {
    const finding = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const section_id = clean(finding.section_id, 100);
    const quote = clean(finding.quote, 1500);
    const kind = finding.kind;
    const reason = clean(finding.reason, 700);
    const target = targetById.get(section_id);
    if (!target || !quote || !reason ||
        (kind !== "added_fact" && kind !== "added_explanation" && kind !== "contradiction")) {
      throw new TypeError("fact-check finding has an invalid target, quote, kind, or reason");
    }
    if (!target.includes(quote)) {
      unmatched++;
      continue;
    }
    const identity = section_id + "\u0000" + kind + "\u0000" + quote;
    if (seen.has(identity)) continue;
    seen.add(identity);
    findings.push({
      id: crypto.randomUUID(),
      section_id,
      quote,
      kind,
      reason,
      status: "open",
      accuracy: optionalRating(finding.accuracy, ["correct", "doubtful", "wrong"] as const),
      value: optionalRating(finding.value, ["important", "helpful", "minor"] as const),
      advice: normalizeAdvice(finding.advice),
    });
  }
  return { findings, unmatched };
}

export function mergeFindingStatuses(previous: FactFinding[], fresh: FactFinding[]): FactFinding[] {
  // One sentence is one decision, whatever kind a later check gives it.
  const key = (finding: FactFinding) => finding.section_id + "\u0000" + finding.quote;
  const previousByKey = new Map(previous.map((finding) => [key(finding), finding]));
  const freshKeys = new Set(fresh.map(key));
  const merged = fresh.map((finding) => {
    const old = previousByKey.get(key(finding));
    if (!old) return finding;
    const newContradiction = finding.kind === "contradiction" && old.kind !== "contradiction";
    return {
      ...finding,
      id: old.id,
      status: old.status === "deleted" || newContradiction ? "open" as const : old.status,
      accuracy: finding.accuracy ?? old.accuracy ?? null,
      value: finding.value ?? old.value ?? null,
      advice: finding.advice ?? old.advice ?? null,
    };
  });
  // Re-checking must never silently resolve a previously open finding.
  for (const old of previous) {
    if (!freshKeys.has(key(old))) merged.push({ ...old });
  }
  return merged;
}

// The checker is never the model that wrote the text. Gemma is the last resort only:
// it is slow and often overloaded.
export function factCheckerModel(writerModel: string | null | undefined): "gemini-3.1-flash-lite" | "gemini-3.5-flash-lite" {
  return writerModel === "gemini-3.1-flash-lite" ? "gemini-3.5-flash-lite" : "gemini-3.1-flash-lite";
}

export function hasOpenFindings(findings: readonly FactFinding[] | null | undefined): boolean {
  return (findings ?? []).some((finding) => finding.status === "open");
}

export function reviewIsCurrent(
  review: { content_hash?: string | null; checked_at?: string | null; findings?: FactFinding[] | null } | null | undefined,
  currentHash: string,
): boolean {
  return !!review?.checked_at && review.content_hash === currentHash && !hasOpenFindings(review.findings);
}

export function removeExactQuote(text: string, quote: string): string | null {
  if (!quote) return null;
  const index = text.indexOf(quote);
  if (index < 0) return null;
  const before = text.slice(0, index);
  const after = text.slice(index + quote.length);
  // Tidy only the seam: code blocks, indentation and lists elsewhere must stay as written.
  const head = before.replace(/[ \t]+$/, "");
  const tail = after.replace(/^[ \t]+/, "");
  const gap = !head || !tail || head.endsWith("\n") || tail.startsWith("\n") ? "" : " ";
  return (head + gap + tail)
    .replace(/^[ \t]*(?:[-*]|\d+\.)[ \t]*(?:\n|$)/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function removeQuoteFromOverview(value: unknown, quote: string): { overview: unknown; removed: boolean } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { overview: value, removed: false };
  let removed = false;
  const visit = (item: unknown): unknown => {
    if (removed) return item;
    if (typeof item === "string") {
      const next = removeExactQuote(item, quote);
      if (next !== null) {
        removed = true;
        return next;
      }
      return item;
    }
    if (Array.isArray(item)) return item.map(visit).filter((child) => child !== "");
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([key, child]) => [key, visit(child)]));
    }
    return item;
  };
  return { overview: visit(value), removed };
}

export function canDiscardCard(cardStatus: string, sectionStatuses: readonly string[]): boolean {
  return cardStatus === "draft" && sectionStatuses.every((status) => status === "draft");
}

export function sourceContentToRestore(savedSource: string | null | undefined, currentContent: string): string {
  return savedSource ?? currentContent;
}

export function buildJoinedContent(sections: Array<{ title: string; content: string }>): string {
  return sections.map((section) => "## " + section.title + "\n\n" + section.content).join("\n\n");
}

export function shouldSkipExisting(rows: readonly unknown[] | null | undefined): boolean {
  return (rows?.length ?? 0) > 0;
}

// A re-check does not have to flag an earlier sentence again, so those findings
// keep no ratings unless they are rated on their own.
export function findingsToRate(findings: FactFinding[]): FactFinding[] {
  return findings.filter((finding) => finding.status !== "deleted" && (!finding.accuracy || !finding.value));
}

export function applyRatings(findings: FactFinding[], value: unknown): FactFinding[] {
  const rows = value && typeof value === "object" ? (value as { ratings?: unknown }).ratings : null;
  if (!Array.isArray(rows)) return findings;
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (row && typeof row === "object") byId.set(String((row as { id?: unknown }).id), row as Record<string, unknown>);
  }
  return findings.map((finding) => {
    const row = byId.get(finding.id);
    if (!row) return finding;
    return {
      ...finding,
      accuracy: optionalRating(row.accuracy, ["correct", "doubtful", "wrong"] as const) ?? finding.accuracy ?? null,
      value: optionalRating(row.value, ["important", "helpful", "minor"] as const) ?? finding.value ?? null,
      advice: normalizeAdvice(row.advice) ?? finding.advice ?? null,
    };
  });
}

// Models put the correct option in the same place again and again. Positions are
// dealt from a shuffled deck so a card's answers spread over all four.
export function shuffleMcqOptions(drafts: QuizDraft[], random: () => number = Math.random): QuizDraft[] {
  const shuffle = <T>(items: T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  let deck: number[] = [];
  return drafts.map((draft) => {
    if (draft.type !== "mcq" || draft.correct_option === null) return draft;
    if (!deck.length) deck = shuffle([0, 1, 2, 3]);
    const target = deck.pop()!;
    const options = shuffle(draft.options.filter((_, index) => index !== draft.correct_option));
    options.splice(target, 0, draft.options[draft.correct_option]);
    return { ...draft, options, correct_option: target };
  });
}

// ── Answer check ─────────────────────────────────────────────────────────────
// The verifier gets the questions without the marked answer, so it has to work
// it out instead of agreeing with the writer.
export function quizForVerification(drafts: QuizDraft[]) {
  return drafts.map((draft, n) =>
    draft.type === "mcq"
      ? { n, type: draft.type, question: draft.prompt, options: draft.options.map((text, index) => ({ index, text })) }
      : { n, type: draft.type, question: draft.prompt, marking_points: draft.marking_points.map((text, index) => ({ index, text })) }
  );
}

export interface QuizVerification {
  drafts: QuizDraft[];
  problems: string[];
  answersChanged: number;
  pointsRemoved: number;
}

export function applyVerification(drafts: QuizDraft[], value: unknown): QuizVerification {
  const rows = value && typeof value === "object" ? (value as { results?: unknown }).results : null;
  if (!Array.isArray(rows)) throw new TypeError("verifier returned no results");
  const byNumber = new Map<number, Record<string, unknown>>();
  for (const row of rows) {
    if (row && typeof row === "object") byNumber.set(Number((row as { n?: unknown }).n), row as Record<string, unknown>);
  }
  const problems: string[] = [];
  let answersChanged = 0;
  let pointsRemoved = 0;
  const indexes = (list: unknown, length: number): number[] | null =>
    Array.isArray(list)
      ? [...new Set(list.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < length))]
      : null;

  const checked = drafts.map((draft, n) => {
    const row = byNumber.get(n);
    const label = `question "${draft.prompt.slice(0, 80)}"`;
    if (draft.type === "mcq") {
      const correct = indexes(row?.correct, draft.options.length);
      if (!correct) throw new TypeError("verifier skipped a question");
      if (correct.length !== 1) {
        problems.push(`${label} has ${correct.length} correct options instead of one`);
        return draft;
      }
      if (correct[0] === draft.correct_option) return draft;
      answersChanged++;
      return {
        ...draft,
        correct_option: correct[0],
        explanation: clean(row?.reason, 1200) || `The correct answer is: ${draft.options[correct[0]]}`,
      };
    }
    const bad = indexes(row?.bad_points, draft.marking_points.length);
    if (!bad) throw new TypeError("verifier skipped a question");
    const marking_points = draft.marking_points.filter((_, index) => !bad.includes(index));
    if (marking_points.length < 2) {
      problems.push(`${label} has fewer than two valid marking points`);
      return draft;
    }
    pointsRemoved += bad.length;
    return bad.length ? { ...draft, marking_points } : draft;
  });
  return { drafts: checked, problems, answersChanged, pointsRemoved };
}

// ── Sentence-by-sentence source check ────────────────────────────────────────
// Asking "what is unsupported?" let the checker answer "nothing". Instead it must
// show the words of the study note behind every sentence, and code verifies them.
export interface CheckUnit {
  section_id: string;
  sentence: string;
}

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let inCode = false;
  for (const rawLine of text.split("\n")) {
    if (rawLine.trim().startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode || /^\s*#/.test(rawLine)) continue;
    const line = rawLine.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").trim();
    // Break after . ! ? only when a new sentence clearly starts, so "e.g. a" and 0.5 stay whole.
    for (const part of line.split(/(?<=[.!?]["'”’)]?)\s+(?=["'“‘(]?[A-Z])/)) {
      const sentence = part.trim();
      if (sentence.length >= 20 && sentence.split(/\s+/).length >= 4) out.push(sentence);
    }
  }
  return out;
}

export function buildCheckUnits(
  sections: ReadonlyArray<{ id: string; content: string }>,
  overview: unknown,
): CheckUnit[] {
  const units: CheckUnit[] = [];
  const add = (section_id: string, text: unknown) => {
    if (typeof text !== "string") return;
    for (const sentence of splitSentences(text)) units.push({ section_id, sentence });
  };
  for (const section of sections) add(section.id, section.content);
  const row = overview && typeof overview === "object" ? overview as Record<string, unknown> : {};
  for (const point of Array.isArray(row.key_points) ? row.key_points : []) add("overview", point);
  for (const term of Array.isArray(row.terms) ? row.terms : []) {
    add("overview", (term as { definition?: unknown } | null)?.definition);
  }
  for (const field of ["common_mistake", "simple_terms", "real_world"]) add("overview", row[field]);
  return units;
}

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function evidenceInSource(evidence: unknown, source: string): boolean {
  if (typeof evidence !== "string") return false;
  // The model may join two places with "..."; every piece has to be real.
  const pieces = evidence.split(/\.{3}|…/).map(plain).filter(Boolean);
  const haystack = ` ${plain(source)} `;
  return pieces.length > 0 && pieces.every((piece) =>
    piece.split(" ").length >= 3 && haystack.includes(` ${piece} `)
  );
}

// Short lines can occur inside an unrelated or opposite sentence, so only a
// longer run of words counts as copied.
function quotedFromSource(sentence: string, source: string): boolean {
  const words = plain(sentence);
  return words.split(" ").length >= 8 && ` ${plain(source)} `.includes(` ${words} `);
}

export function findingsFromEvidence(units: CheckUnit[], value: unknown, source: string) {
  const rows = value && typeof value === "object" ? (value as { results?: unknown }).results : null;
  if (!Array.isArray(rows)) throw new TypeError("fact-check response must contain a results array");
  const byNumber = new Map<number, Record<string, unknown>>();
  for (const row of rows) {
    if (row && typeof row === "object") byNumber.set(Number((row as { n?: unknown }).n), row as Record<string, unknown>);
  }
  const findings = units.flatMap((unit, n) => {
    const row = byNumber.get(n);
    // A skipped sentence must not count as supported.
    if (!row) throw new TypeError("the checker skipped a sentence");
    // A sentence copied from the note is supported whatever the model answered:
    // it sometimes returns no evidence for text that is there word for word.
    if (quotedFromSource(unit.sentence, source)) return [];
    const contradiction = row.contradicts === true;
    if (!contradiction && evidenceInSource(row.evidence, source)) return [];
    // An overview line that only restates a section sentence is decided there, once.
    // If that sentence is deleted later, the next check flags the overview line itself.
    const repeated = Number.isInteger(row.repeats) ? units[row.repeats as number] : undefined;
    if (!contradiction && unit.section_id === "overview" && repeated && repeated.section_id !== "overview") return [];
    return [{
      section_id: unit.section_id,
      quote: unit.sentence,
      kind: contradiction ? "contradiction" : row.kind === "fact" ? "added_fact" : "added_explanation",
      reason: clean(row.reason, 700) || (contradiction
        ? "This conflicts with the study note."
        : "No words in the study note were found that state this."),
    }];
  });
  return { findings };
}

