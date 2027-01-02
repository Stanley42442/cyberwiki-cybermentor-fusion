export const TUTOR_REPLY_STALE_MS = 90_000;
export const TUTOR_REPLY_CALLOUT_MARKER = '\n\n<!--TUTOR_CALLOUTS_START-->\n';

export type TutorReplyStatus = 'generating' | 'done' | 'failed' | 'cancelled';
export interface TutorReplySnapshot {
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
  row: TutorReplySnapshot | null | undefined,
  now = Date.now(),
): 'done' | 'generating' | 'retry' {
  if (!row) return 'retry';
  if (row.status === 'done') return 'done';
  if (row.status === 'generating' && !isTutorReplyStale(row.updated_at, now)) return 'generating';
  return 'retry';
}

/** Stores the exact client-visible text stream, followed by any separately streamed callouts. */
export function encodeTutorReplyBody(text: string, callouts = ''): string {
  return text + (callouts ? TUTOR_REPLY_CALLOUT_MARKER + callouts : '');
}

export function splitTutorReplyBody(body: string): { text: string; callouts: string } {
  const marker = body.indexOf(TUTOR_REPLY_CALLOUT_MARKER);
  return marker < 0
    ? { text: body, callouts: '' }
    : { text: body.slice(0, marker), callouts: body.slice(marker + TUTOR_REPLY_CALLOUT_MARKER.length) };
}

export function isTutorActionId(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
