// Fallback when Gemini is down. Groq's free tier allows about 8,000 tokens a minute
// per model (input and output together), so the prompt is trimmed to fit.
export interface Turn { role: string; parts: { text: string }[] }

const MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']; // separate limits
const SYSTEM_HEAD = 8_000, SYSTEM_TAIL = 2_000, HISTORY = 3_000; // characters

export function groqMessages(system: string, contents: Turn[]) {
  // The head holds the tutor rules; the tail holds the question lookup and student preferences.
  const sys = system.length > SYSTEM_HEAD + SYSTEM_TAIL
    ? `${system.slice(0, SYSTEM_HEAD)}\n\n[...]\n\n${system.slice(-SYSTEM_TAIL)}`
    : system;
  const history: { role: string; content: string }[] = [];
  let left = HISTORY;
  for (let i = contents.length - 1; i >= 0 && left > 0; i--) {
    const content = contents[i].parts.map(p => p.text).join(' ').slice(0, left);
    left -= content.length;
    history.unshift({ role: contents[i].role === 'model' ? 'assistant' : 'user', content });
  }
  return [{ role: 'system', content: sys }, ...history];
}

/** Streams a reply through onText. Throws if neither model produced anything. */
export async function streamGroq(key: string, system: string, contents: Turn[], onText: (t: string) => void): Promise<string> {
  const errs: string[] = [];
  for (const model of MODELS) {
    let sent = false;
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model, messages: groqMessages(system, contents), stream: true,
          max_completion_tokens: 2500, temperature: 0.4, reasoning_effort: 'low', include_reasoning: false,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) { errs.push(`${model} HTTP ${r.status}`); continue; }
      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          let text = '';
          try { text = JSON.parse(line.slice(6)).choices?.[0]?.delta?.content ?? ''; } catch { continue; }
          if (text) { sent = true; onText(text); }
        }
      }
      if (sent) return model;
      errs.push(`${model} empty`);
    } catch (e) {
      if (sent) throw e; // never mix two models' text
      errs.push(`${model} ${(e as Error).message}`);
    }
  }
  throw new Error(errs.join(' | '));
}
