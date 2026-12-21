/** Small SSE helpers shared by the browser stream reader and its tests. */
export function splitSseLines(buffer: string, flush = false): { lines: string[]; remainder: string } {
  const pieces = buffer.split('\n');
  const remainder = flush ? '' : (pieces.pop() ?? '');
  return {
    lines: pieces.map(line => line.endsWith('\r') ? line.slice(0, -1) : line),
    remainder,
  };
}

/** Parses one SSE data line. Comments, non-data lines, [DONE], and malformed JSON are ignored. */
export function parseSseDataLine(line: string): Record<string, unknown> | null {
  if (!line.startsWith('data:')) return null;
  const payload = line.slice(5).trimStart();
  if (!payload || payload === '[DONE]') return null;
  try {
    const value: unknown = JSON.parse(payload);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}
