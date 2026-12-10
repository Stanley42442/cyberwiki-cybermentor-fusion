// Cleans a model reply down to the JSON payload before parsing.
// The proxy's chat path asks models for a "[RESPONSE_START]" marker; its "[" used to be
// mistaken for the start of a JSON array, which broke every quiz/exam parse.
export function extractJson(raw: string): unknown {
  const marker = '[RESPONSE_START]';
  const at = raw.lastIndexOf(marker);
  let s = at === -1 ? raw : raw.slice(at + marker.length);
  s = s.replace(/```(?:json)?\n?/g, '').trim();
  const start = s.search(/[[{]/);
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (start !== -1 && end > start) s = s.slice(start, end + 1);
  try {
    return JSON.parse(s);
  } catch {
    // LaTeX such as \( or \log inside strings is an invalid JSON escape: double those backslashes.
    return JSON.parse(s.replace(/\\\\|\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, m => (m.length === 2 ? m : '\\\\')));
  }
}
