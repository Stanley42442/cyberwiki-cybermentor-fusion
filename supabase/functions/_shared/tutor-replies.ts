export const TUTOR_REPLY_STALE_MS = 90_000;
export type TutorReplyStatus = 'generating' | 'done' | 'failed' | 'cancelled';

export interface TutorReplyRow {
  status: TutorReplyStatus;
  body?: string | null;
  updated_at?: string | null;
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
