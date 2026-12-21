export type LessonCardStatus = { status?: unknown };

export function parseRegenerateFlag(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new TypeError("regenerate must be a boolean");
  }
  return value;
}

export function hasApprovedLessonCards(cards: LessonCardStatus[]): boolean {
  return cards.some((card) => card.status === "approved");
}
