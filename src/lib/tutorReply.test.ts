import { describe, expect, it } from 'vitest';
import {
  encodeTutorReplyBody, isTutorActionId, isTutorReplyStale,
  splitTutorReplyBody, tutorReplyDisposition,
} from './tutorReply';

describe('durable tutor replies', () => {
  it('keeps main streamed text and callouts recoverable without changing either', () => {
    const text = '[RESPONSE_START]\nA complete explanation.';
    const callouts = 'Professional Vocabulary: accumulator';
    expect(splitTutorReplyBody(encodeTutorReplyBody(text, callouts))).toEqual({ text, callouts });
    expect(splitTutorReplyBody(encodeTutorReplyBody(text))).toEqual({ text, callouts: '' });
  });

  it('returns completed replies without retrying and waits only for fresh generation', () => {
    const now = Date.parse('2027-01-02T07:00:00.000Z');
    expect(tutorReplyDisposition({ status: 'done', body: 'saved' }, now)).toBe('done');
    expect(tutorReplyDisposition({ status: 'generating', updated_at: new Date(now - 20_000).toISOString() }, now)).toBe('generating');
    expect(tutorReplyDisposition({ status: 'generating', updated_at: new Date(now - 90_000).toISOString() }, now)).toBe('retry');
    expect(tutorReplyDisposition({ status: 'failed' }, now)).toBe('retry');
    expect(tutorReplyDisposition({ status: 'cancelled' }, now)).toBe('retry');
    expect(tutorReplyDisposition(null, now)).toBe('retry');
  });

  it('treats missing and invalid heartbeats as stale', () => {
    expect(isTutorReplyStale(null, 100_000)).toBe(true);
    expect(isTutorReplyStale('not-a-date', 100_000)).toBe(true);
  });

  it('accepts UUID action ids only', () => {
    expect(isTutorActionId('4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234')).toBe(true);
    expect(isTutorActionId('not-a-uuid')).toBe(false);
  });
});
