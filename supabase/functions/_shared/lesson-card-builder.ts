export type BuilderAction = "cards" | "sections" | "quiz";

export function parseBuilderAction(value: unknown): BuilderAction {
  if (value === undefined || value === null || value === "") return "cards";
  if (value === "cards" || value === "sections" || value === "quiz") return value;
  throw new TypeError("action must be cards, sections, or quiz");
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
  return value.map((item) => clean(item, itemMax)).filter(Boolean).slice(0, max).length >= min
    ? value.map((item) => clean(item, itemMax)).filter(Boolean).slice(0, max)
    : [];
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
  }).filter((term) => term.term && term.definition).slice(0, 10);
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
    if (!title || content.length < 1800 || !key_points.length) {
      throw new TypeError(`section ${index + 1} must have a title, at least 1,800 characters of content, and key points`);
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

const norm = (value: string) => value.trim().toLocaleLowerCase().replace(/\\s+/g, " ");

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
    const type = row.type;
    if (type !== "mcq" && type !== "written") throw new TypeError("question type must be mcq or written");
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

export function shouldSkipExisting(rows: readonly unknown[] | null | undefined): boolean {
  return (rows?.length ?? 0) > 0;
}
