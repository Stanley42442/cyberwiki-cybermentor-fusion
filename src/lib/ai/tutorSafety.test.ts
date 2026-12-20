import { describe, expect, it } from 'vitest';
import { isActualTutorSafetyBlock } from './tutorSafety';

describe('isActualTutorSafetyBlock', () => {
  it.each([
    'blockReason: SAFETY',
    'blockReason="BLOCKLIST"',
    'finishReason: SAFETY',
    'CONTENT_FILTER_BLOCKED',
    'The prompt was blocked by the provider safety policy',
  ])('recognizes explicit safety signal: %s', (message) => {
    expect(isActualTutorSafetyBlock(message)).toBe(true);
  });

  it.each([
    'content stream failed',
    'request blocked by upstream gateway',
    'filtered response could not be parsed',
    'unexpected safety-related provider error',
  ])('does not mislabel generic errors: %s', (message) => {
    expect(isActualTutorSafetyBlock(message)).toBe(false);
  });
});
