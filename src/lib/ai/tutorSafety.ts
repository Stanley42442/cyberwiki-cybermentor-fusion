/** Match only explicit provider safety-block signals; generic words are not enough. */
export function isActualTutorSafetyBlock(raw: string): boolean {
  return /(?:blockReason|block_reason)\s*[:=]\s*["']?(?:SAFETY|BLOCKLIST|PROHIBITED_CONTENT)\b/i.test(raw)
    || /(?:finishReason|finish_reason)\s*[:=]\s*["']?SAFETY\b/i.test(raw)
    || /\b(?:SAFETY_BLOCK|CONTENT_FILTER_BLOCKED|BLOCKED_BY_SAFETY_POLICY)\b/i.test(raw)
    || /(?:request|message|prompt) was blocked by (?:the )?(?:provider )?safety (?:filter|policy)/i.test(raw);
}
