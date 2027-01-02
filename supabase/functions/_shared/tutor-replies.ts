export const TUTOR_REPLY_STALE_MS = 90_000;
export type TutorReplyStatus = 'generating' | 'done' | 'failed' | 'cancelled';

export interface TutorReplyRow {
  status: TutorReplyStatus;
  body?: string | null;
  updated_at?: string | null;
}

interface ReplyError { code?: string; message: string }
interface ReplyResult { data: TutorReplyRow | null; error: ReplyError | null }
interface ReplyQuery {
  select(columns: string): ReplyQuery;
  eq(column: string, value: unknown): ReplyQuery;
  lt(column: string, value: unknown): ReplyQuery;
  in(column: string, values: unknown[]): ReplyQuery;
  maybeSingle(): PromiseLike<ReplyResult>;
}
interface ReplyTable {
  insert(values: Record<string, unknown>): ReplyQuery;
  update(values: Record<string, unknown>): ReplyQuery;
  select(columns: string): ReplyQuery;
}
export interface TutorReplyClient { from(table: string): ReplyTable }

export type TutorReplyClaim =
  | { kind: 'claimed' }
  | { kind: 'done'; body: string }
  | { kind: 'generating'; updatedAt: string | null }
  | { kind: 'error'; message: string };

/**
 * Closing a stream the client already left throws. That must never turn a finished
 * reply into a failed one, so every close goes through here.
 */
export function closeReplyStream(ctrl: { close(): void }): void {
  try {
    ctrl.close();
  } catch {
    // The reader is gone; the saved reply is what matters now.
  }
}

export function isTutorReplyStale(updatedAt: string | null | undefined, now = Date.now()): boolean {
  if (!updatedAt) return true;
  const timestamp = Date.parse(updatedAt);
  return !Number.isFinite(timestamp) || now - timestamp >= TUTOR_REPLY_STALE_MS;
}

export function tutorReplyDisposition(
  row: TutorReplyRow | null | undefined,
  now = Date.now(),
): 'done' | 'generating' | 'retry' {
  if (!row) return 'retry';
  if (row.status === 'done') return 'done';
  if (row.status === 'generating' && !isTutorReplyStale(row.updated_at, now)) return 'generating';
  return 'retry';
}

export function isTutorActionId(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Atomically claims one action. Duplicate callers never both receive "claimed". */
export async function claimTutorReply(
  client: TutorReplyClient,
  userId: string,
  actionId: string,
  now = Date.now(),
): Promise<TutorReplyClaim> {
  const timestamp = new Date(now).toISOString();
  const inserted = await client.from('tutor_replies').insert({
    user_id: userId, action_id: actionId, status: 'generating', body: '',
    created_at: timestamp, updated_at: timestamp,
  }).select('status,body,updated_at').maybeSingle();

  if (!inserted.error && inserted.data) return { kind: 'claimed' };
  if (inserted.error && inserted.error.code !== '23505') {
    return { kind: 'error', message: inserted.error.message };
  }

  const existing = await client.from('tutor_replies').select('status,body,updated_at')
    .eq('user_id', userId).eq('action_id', actionId).maybeSingle();
  if (existing.error) return { kind: 'error', message: existing.error.message };
  const row = existing.data;
  const disposition = tutorReplyDisposition(row, now);
  if (disposition === 'done') return { kind: 'done', body: row?.body ?? '' };
  if (disposition === 'generating') return { kind: 'generating', updatedAt: row?.updated_at ?? null };
  if (!row) return { kind: 'error', message: 'The tutor reply row could not be read after insert conflict.' };

  let update = client.from('tutor_replies').update({
    status: 'generating', body: '', updated_at: timestamp,
  }).eq('user_id', userId).eq('action_id', actionId);
  if (row.status === 'generating') {
    update = update.eq('status', 'generating')
      .lt('updated_at', new Date(now - TUTOR_REPLY_STALE_MS).toISOString());
  } else {
    update = update.in('status', ['failed', 'cancelled']);
  }
  const claimed = await update.select('status,body,updated_at').maybeSingle();
  if (claimed.error) return { kind: 'error', message: claimed.error.message };
  if (claimed.data) return { kind: 'claimed' };

  const current = await client.from('tutor_replies').select('status,body,updated_at')
    .eq('user_id', userId).eq('action_id', actionId).maybeSingle();
  if (current.error) return { kind: 'error', message: current.error.message };
  if (current.data?.status === 'done') return { kind: 'done', body: current.data.body ?? '' };
  if (current.data?.status === 'generating') return { kind: 'generating', updatedAt: current.data.updated_at ?? null };
  return { kind: 'error', message: 'The tutor reply action could not be claimed.' };
}

export async function heartbeatTutorReply(client: TutorReplyClient, userId: string, actionId: string): Promise<void> {
  const result = await client.from('tutor_replies').update({ updated_at: new Date().toISOString() })
    .eq('user_id', userId).eq('action_id', actionId).eq('status', 'generating')
    .select('status').maybeSingle();
  if (result.error) throw new Error(result.error.message);
}

/** Conditional completion cannot overwrite an explicit Stop/cancel. */
export async function finishTutorReply(
  client: TutorReplyClient,
  userId: string,
  actionId: string,
  body: string,
  failed = false,
): Promise<boolean> {
  const update = failed
    ? { status: 'failed', updated_at: new Date().toISOString() }
    : { status: 'done', body, updated_at: new Date().toISOString() };
  const result = await client.from('tutor_replies').update(update)
    .eq('user_id', userId).eq('action_id', actionId).eq('status', 'generating')
    .select('status').maybeSingle();
  if (result.error) throw new Error(result.error.message);
  return !!result.data;
}
