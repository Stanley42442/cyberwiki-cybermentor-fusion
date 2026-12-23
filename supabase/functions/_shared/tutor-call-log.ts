import { redactSecrets } from "./guard.ts";

export type TutorCallOutcome = "ok" | "lost_hedge" | "failed" | "truncated";

export interface TutorCallLogRecord {
  request_id: string;
  user_id: string | null;
  client: string;
  kind: string;
  provider: "gemini" | "nim" | "groq";
  model: string;
  outcome: TutorCallOutcome;
  system_prompt: string;
  contents: unknown;
  output: string;
  finish_reason: string | null;
  ttft_ms: number | null;
  total_ms: number;
  error: string | null;
}

const TEXT_LIMIT = 100_000;

function cleanText(value: string): string {
  return redactSecrets(value).slice(0, TEXT_LIMIT);
}

function cleanJson(value: unknown): unknown {
  if (typeof value === "string") return cleanText(value);
  if (Array.isArray(value)) return value.map(cleanJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, cleanJson(item)]),
    );
  }
  return value;
}

export function sanitizeTutorCallLogRecord(record: TutorCallLogRecord): TutorCallLogRecord {
  return {
    ...record,
    system_prompt: cleanText(record.system_prompt),
    contents: cleanJson(record.contents),
    output: cleanText(record.output),
    error: record.error ? cleanText(record.error) : null,
  };
}

export function tutorFullLoggingEnabled(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}

export interface TutorCallLogSink {
  add(record: TutorCallLogRecord): void;
  flush(): Promise<void>;
}

export function createTutorCallLogSink(
  enabled: boolean,
  insert: (record: TutorCallLogRecord) => Promise<{ error?: unknown }>,
  warn: (message: string, error?: unknown) => void = console.warn,
): TutorCallLogSink {
  const pending: TutorCallLogRecord[] = [];
  return {
    add(record) {
      if (enabled) pending.push(sanitizeTutorCallLogRecord(record));
    },
    async flush() {
      if (!enabled || pending.length === 0) return;
      const records = pending.splice(0, pending.length);
      await Promise.all(records.map(async (record) => {
        try {
          const result = await insert(record);
          if (result?.error) warn("[tutor-v2] tutor call log insert failed", result.error);
        } catch (error) {
          warn("[tutor-v2] tutor call log insert failed", error);
        }
      }));
    },
  };
}

export function scheduleTutorCallLogFlush(
  sink: TutorCallLogSink,
  waitUntil: (promise: Promise<void>) => void,
  warn: (message: string, error?: unknown) => void = console.warn,
): void {
  try {
    waitUntil(sink.flush());
  } catch (error) {
    warn("[tutor-v2] could not schedule tutor call log flush", error);
  }
}
