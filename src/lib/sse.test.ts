import { describe, expect, it } from 'vitest';
import { parseSseDataLine, splitSseLines } from './sse';

describe('SSE parsing', () => {
  it('parses complete newline-terminated events', () => {
    const split = splitSseLines('data: {"text":"hello"}\n\n');
    expect(split.lines.map(parseSseDataLine).filter(Boolean)).toEqual([{ text: 'hello' }, null]);
    expect(split.remainder).toBe('');
  });

  it('flushes a final data event that has no trailing newline', () => {
    const split = splitSseLines('data: {"text":"final chunk","finishReason":"STOP"}', true);
    expect(split.lines.map(parseSseDataLine)).toEqual([{ text: 'final chunk', finishReason: 'STOP' }]);
    expect(split.remainder).toBe('');
  });

  it('retains a partial event across network chunks, then parses it at EOF', () => {
    const first = splitSseLines('data: {"text":"split');
    expect(first.lines).toEqual([]);
    const second = splitSseLines(first.remainder + ' event"}', true);
    expect(second.lines.map(parseSseDataLine)).toEqual([{ text: 'split event' }]);
  });

  it('handles CRLF and ignores comments, [DONE], and malformed events', () => {
    const split = splitSseLines(': keepalive\r\ndata: {"usage":{"today":2}}\r\ndata: [DONE]\r\ndata: nope', true);
    expect(split.lines.map(parseSseDataLine)).toEqual([null, { usage: { today: 2 } }, null, null]);
  });
});
