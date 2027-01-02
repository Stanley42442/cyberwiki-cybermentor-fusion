function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
}

import { claimTutorReply, closeReplyStream, finishTutorReply, isTutorActionId, isTutorReplyStale, tutorReplyDisposition, type TutorReplyRow } from './tutor-replies.ts';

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

type StoredReply = TutorReplyRow & {
  user_id: string;
  action_id: string;
  body: string;
  created_at: string;
  updated_at: string;
};

class FakeReplyQuery {
  private operation: 'select' | 'insert' | 'update' = 'select';
  private values: Record<string, unknown> = {};
  private filters: Array<{ kind: 'eq' | 'lt' | 'in'; key: string; value: unknown }> = [];
  constructor(private readonly store: FakeReplyStore) {}
  insert(values: Record<string, unknown>) { this.operation = 'insert'; this.values = values; return this; }
  update(values: Record<string, unknown>) { this.operation = 'update'; this.values = values; return this; }
  select(_columns: string) { return this; }
  eq(key: string, value: unknown) { this.filters.push({ kind: 'eq', key, value }); return this; }
  lt(key: string, value: unknown) { this.filters.push({ kind: 'lt', key, value }); return this; }
  in(key: string, value: unknown[]) { this.filters.push({ kind: 'in', key, value }); return this; }
  maybeSingle(): Promise<{ data: StoredReply | null; error: { code?: string; message: string } | null }> {
    const key = String(this.values.user_id ?? this.filters.find(f => f.key === 'user_id')?.value ?? '') +
      ':' + String(this.values.action_id ?? this.filters.find(f => f.key === 'action_id')?.value ?? '');
    if (this.operation === 'insert') {
      if (this.store.rows.has(key)) return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate' } });
      const row = this.values as unknown as StoredReply;
      this.store.rows.set(key, { ...row });
      return Promise.resolve({ data: { ...row }, error: null });
    }
    const row = this.store.rows.get(key);
    if (!row || !this.filters.every(filter => {
      const actual = row[filter.key as keyof StoredReply];
      if (filter.kind === 'eq') return actual === filter.value;
      if (filter.kind === 'in') return (filter.value as unknown[]).includes(actual);
      return Date.parse(String(actual)) < Date.parse(String(filter.value));
    })) return Promise.resolve({ data: null, error: null });
    if (this.operation === 'update') Object.assign(row, this.values);
    return Promise.resolve({ data: { ...row }, error: null });
  }
}

class FakeReplyStore {
  rows = new Map<string, StoredReply>();
  from(table: string) {
    if (table !== 'tutor_replies') throw new Error('unexpected table');
    return new FakeReplyQuery(this);
  }
}

Deno.test('same action id claims once and does not reserve a second model call', async () => {
  const store = new FakeReplyStore();
  let modelCalls = 0;
  let quotaUnits = 0;
  const first = await claimTutorReply(store, 'student-1', '4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234');
  if (first.kind === 'claimed') { modelCalls++; quotaUnits++; }
  const second = await claimTutorReply(store, 'student-1', '4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234');
  if (second.kind === 'claimed') { modelCalls++; quotaUnits++; }
  assertEquals(first.kind, 'claimed');
  assertEquals(second.kind, 'generating');
  assertEquals(modelCalls, 1);
  assertEquals(quotaUnits, 1);
  await finishTutorReply(store, 'student-1', '4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234', 'saved reply');
  const completedRetry = await claimTutorReply(store, 'student-1', '4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234');
  assertEquals(completedRetry.kind, 'done');
  if (completedRetry.kind === 'done') assertEquals(completedRetry.body, 'saved reply');
  assertEquals(modelCalls, 1);
  assertEquals(quotaUnits, 1);
});

Deno.test('a disconnected stream can save its full body after the client is gone', async () => {
  const store = new FakeReplyStore();
  const actionId = '4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234';
  assertEquals((await claimTutorReply(store, 'student-1', actionId)).kind, 'claimed');
  const body = '[RESPONSE_START]\nThe complete tutor reply.\n\n<!--TUTOR_CALLOUTS_START-->\nVocabulary: gear ratio';
  assertEquals(await finishTutorReply(store, 'student-1', actionId, body), true);
  const row = store.rows.get('student-1:' + actionId);
  assertEquals(row?.status, 'done');
  assertEquals(row?.body, body);
});

Deno.test('Stop wins over a late completion so a cancelled reply is never applied', async () => {
  const store = new FakeReplyStore();
  const actionId = '4e2d1a8f-6f6d-4c21-9f2e-88e0c12a1234';
  assertEquals((await claimTutorReply(store, 'student-1', actionId)).kind, 'claimed');
  const row = store.rows.get('student-1:' + actionId)!;
  row.status = 'cancelled';
  assertEquals(await finishTutorReply(store, 'student-1', actionId, 'must not apply'), false);
  assertEquals(row.status, 'cancelled');
});

Deno.test("closing a stream the student left does not throw", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  await stream.cancel();
  closeReplyStream(controller);
});

Deno.test("tutor-v2 never closes its stream unguarded", async () => {
  const source = await Deno.readTextFile(new URL("../tutor-v2/index.ts", import.meta.url));
  if (source.includes("ctrl.close()")) throw new Error("Use closeReplyStream(ctrl)");
});
