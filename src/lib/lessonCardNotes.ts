/** Card-scoped factual notes. These are never injected into unrelated lessons. */
const CARD_NOTES: Record<string, string> = {
  "early mechanical calculation": [
    "Historical capability distinction: Pascal's Pascaline supports addition and subtraction; do not claim it performs multiplication or attribute Leibniz's stepped-drum mechanism to Pascal.",
    "Leibniz's Stepped Reckoner uses a stepped-drum mechanism designed for multiplication by repeated addition and division by repeated subtraction.",
    "A decimal carry occurs when a digit wheel rolls over from 9 to 0 and advances the next wheel by one place.",
    "Describe simplified gear or tooth arrangements as conceptual illustrations, not exact descriptions of every historical machine. Do not invent dates, specifications or historical use.",
  ].join("\n"),
};

export function lessonCardNotes(title: string): string {
  return CARD_NOTES[title.trim().toLocaleLowerCase()] ?? "";
}
