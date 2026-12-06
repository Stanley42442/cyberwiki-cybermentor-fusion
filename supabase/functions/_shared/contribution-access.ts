export type ContributionOperation = "extract" | "validate";
export type ContributionAccess = "allowed" | "forbidden" | "invalid_status";

const EXTRACTABLE_STATES = new Set([
  "under_review",
  "ai_rejected",
  "ai_accepted",
  "admin_approved",
]);
const VALIDATABLE_STATES = new Set(["under_review", "ai_rejected"]);

export function checkContributionAccess(
  callerId: string,
  callerTier: string | null | undefined,
  authorId: string | null | undefined,
  status: string | null | undefined,
  operation: ContributionOperation,
): ContributionAccess {
  if (callerTier === "admin") return "allowed";
  if (!callerId || !authorId || callerId !== authorId) return "forbidden";

  const permittedStates = operation === "extract"
    ? EXTRACTABLE_STATES
    : VALIDATABLE_STATES;

  return status && permittedStates.has(status) ? "allowed" : "invalid_status";
}
