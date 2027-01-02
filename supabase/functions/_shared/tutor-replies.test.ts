import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { isTutorActionId, isTutorReplyStale, tutorReplyDisposition } from './tutor-replies.ts';

Deno.test('completed replies are reusable and never regenerated', () => {
  assertEquals(tutorReplyDisposition({ status: 'done', body: 'saved' }), 'done');
});

Deno.test('fresh generation is waited on; stale, failed and cancelled replies can retry', () => {
  const now = Date.parse('2027-01-02T07:00:00.000Z');
  assertEquals(tutorReplyDisposition({ status: 'generating', updated_at: new Date(now - 20_000).toISOString() }, now), 'generating');
  assertEquals(tutorReplyDisposition({ status: 'generating', updated_at: new Date(now - 90_000).toISOString() }, now), 'retry');
  assertEquals(tutorReplyDisposition({ status: 'failed' }, now), 'retry');
  assertEquals(tutorReplyDisposition({ status: 'cancelled' }, now), 'retry');
  assertEquals(tutorReplyDisposition(null, now), 'retry');
});

Deno.test('missing and malformed heartbeats are stale', () => {
  assertEquals(isTutorReplyStale(undefined, 100_000), true);
  assertEquals(isTutorReplyStale('invalid', 100_000), true);
});

Deno.test('only UUID action ids are accepted', () => {
  assertEquals(isTutorActionId('4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234'), true);
  assertEquals(isTutorActionId('invalid'), false);
});
