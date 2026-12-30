export type StudentMemoryGlobalSection = "teaching_style" | "examples" | "pace";
export type StudentMemoryCourseSection = "strengths" | "weak_areas" | "goals";
export interface StudentMemoryData {
  v: 1;
  global: Record<StudentMemoryGlobalSection, string[]>;
  courses: Record<string, Record<StudentMemoryCourseSection, string[]>>;
}
export const GLOBAL_SECTIONS: readonly StudentMemoryGlobalSection[] = ["teaching_style", "examples", "pace"];
export const COURSE_SECTIONS: readonly StudentMemoryCourseSection[] = ["strengths", "weak_areas", "goals"];
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function emptyStudentMemory(): StudentMemoryData {
  return { v: 1, global: { teaching_style: [], examples: [], pace: [] }, courses: {} };
}
export function validateStudentMemoryEntry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(raw)) return null;
  if (/(?:https?:\/\/|www\.)\S+/i.test(raw)) return null;
  if (/(?:\+?\d[\d\s().-]{7,}\d)/.test(raw)) return null;
  const clean = raw.replace(/[;{}]/g, "").split("").map((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159) ? " " : character;
  }).join("").replace(/\s+/g, " ").trim();
  return clean.length > 0 && clean.length <= 60 ? clean : null;
}
function cleanSection(value: unknown, allowed: readonly string[]): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const section of allowed) {
    const raw = isRecord(value) ? value[section] : undefined;
    const seen = new Set<string>(), clean: string[] = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      const entry = validateStudentMemoryEntry(item);
      if (!entry || seen.has(entry.toLocaleLowerCase())) continue;
      seen.add(entry.toLocaleLowerCase()); clean.push(entry);
    }
    result[section] = clean.slice(-8);
  }
  return result;
}
export function normalizeStudentMemory(value: unknown): StudentMemoryData {
  const empty = emptyStudentMemory();
  if (!isRecord(value)) return empty;
  const global = cleanSection(value.global, GLOBAL_SECTIONS) as StudentMemoryData["global"];
  const courses: StudentMemoryData["courses"] = {};
  if (isRecord(value.courses)) for (const [courseId, sections] of Object.entries(value.courses)) {
    if (!courseId || courseId.length > 128 || !isRecord(sections)) continue;
    const clean = cleanSection(sections, COURSE_SECTIONS) as Record<StudentMemoryCourseSection, string[]>;
    if (Object.values(clean).some(entries => entries.length)) courses[courseId] = clean;
  }
  return { v: 1, global, courses };
}
export function seedStudentMemory(prefs: unknown): StudentMemoryData {
  const result = emptyStudentMemory();
  if (!isRecord(prefs)) return result;
  const labels: Record<string, string> = {
    concise: "Concise", brief: "Concise", detailed: "Detailed", comprehensive: "Detailed",
    foundation: "From the basics", beginner: "From the basics", standard: "Standard depth", deep: "Go deep",
    lecturer: "Lecturer tone", friendly: "Friendly tone", direct: "Straight to the point",
    straight_to_the_point: "Straight to the point", conversational: "Conversational tone", formal: "Formal tone",
    nigerian: "Nigerian examples", everyday: "Everyday examples", technical: "Hands-on examples",
    real_world: "Real-world examples", practical: "Practical examples",
  };
  const toEntry = (value: unknown): string | undefined => {
    if (typeof value !== "string" || !value.trim()) return undefined;
    const raw = value.trim().toLocaleLowerCase();
    const mapped = labels[raw] ?? raw.replace(/[_-]+/g, " ").replace(/\b\w/g, letter => letter.toLocaleUpperCase());
    return validateStudentMemoryEntry(mapped) ?? undefined;
  };
  const depth = toEntry(prefs.depth);
  const tone = toEntry(prefs.tone);
  const example = toEntry(prefs.example_style);
  result.global.teaching_style = [depth, tone].filter((x): x is string => !!x);
  result.global.examples = example ? [example] : [];
  return result;
}
function sameEntry(a: string, b: string) { return a.toLocaleLowerCase() === b.toLocaleLowerCase(); }
export function applyStudentMemoryPatch(current: unknown, patch: { add?: unknown; remove?: unknown; clear?: boolean }): StudentMemoryData {
  const data = patch.clear ? emptyStudentMemory() : normalizeStudentMemory(current);
  const locate = (entry: unknown) => {
    if (!isRecord(entry) || typeof entry.scope !== "string" || typeof entry.section !== "string") return null;
    const scope = entry.scope, section = entry.section;
    if (!(scope === "global" ? GLOBAL_SECTIONS : COURSE_SECTIONS).includes(section as never)) return null;
    if (scope !== "global" && (!scope || scope.length > 128)) return null;
    const text = validateStudentMemoryEntry(entry.text);
    return text ? { scope, section, text } : null;
  };
  for (const raw of Array.isArray(patch.remove) ? patch.remove : []) {
    const item = locate(raw); if (!item) continue;
    const entries = item.scope === "global"
      ? data.global[item.section as StudentMemoryGlobalSection]
      : data.courses[item.scope]?.[item.section as StudentMemoryCourseSection];
    if (!entries) continue;
    const kept = entries.filter(value => !sameEntry(value, item.text));
    if (item.scope === "global") data.global[item.section as StudentMemoryGlobalSection] = kept;
    else data.courses[item.scope][item.section as StudentMemoryCourseSection] = kept;
  }
  for (const raw of Array.isArray(patch.add) ? patch.add : []) {
    const item = locate(raw); if (!item) continue;
    const entries = item.scope === "global"
      ? data.global[item.section as StudentMemoryGlobalSection]
      : (data.courses[item.scope] ??= { strengths: [], weak_areas: [], goals: [] })[item.section as StudentMemoryCourseSection];
    if (entries.some(value => sameEntry(value, item.text))) continue;
    if (entries.length >= 8) entries.shift();
    entries.push(item.text);
  }
  for (const [id, sections] of Object.entries(data.courses)) if (!Object.values(sections).some(entries => entries.length)) delete data.courses[id];
  return data;
}

/** True when the student said something that can show knowledge: not a button press or a question. */
export function hasLearningEvidence(messages: { role: string; content: string }[]): boolean {
  return messages.some(({ role, content }) => {
    const text = content.trim();
    return role === "user" && text.length > 0 && !/^(\[|ready for )/i.test(text) && !/\?\s*$/.test(text) &&
      !/^(?:(?:so|and|but|ok|okay)[\s,]+)*(how|what|why|where|when|who|which|is|are|can|could|does|do|will|would)\b/i.test(text);
  });
}

/** Without that evidence, a background update may not add strengths, weak areas or goals. */
export function dropUnsupportedAdds<T extends { add?: unknown }>(patch: T, messages: { role: string; content: string }[]): T {
  if (hasLearningEvidence(messages) || !Array.isArray(patch.add)) return patch;
  return { ...patch, add: patch.add.filter((item) => !["strengths", "weak_areas", "goals"].includes((item as { section?: string })?.section ?? "")) };
}
