// Primary tutor provider. Keep prompts bounded for Groq's per-model rate limits.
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
export async function streamGroq(key: string, system: string, contents: Turn[], onText: (t: string) => void, jsonMode = false): Promise<{ model: string; finishReason: string | null }> {
  const errs: string[] = [];
  for (const model of MODELS) {
    let sent = false;
    let emittedAny = false;
    let finishReason: string | null = null;
    let conversation = groqMessages(system, contents);
    try {
      for (let continuation = 0; continuation <= 2; continuation++) {
      finishReason = null;
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model, messages: conversation, stream: true,
          max_completion_tokens: 4096, temperature: 0.4, reasoning_effort: 'low', include_reasoning: false,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) {
        errs.push(`${model} HTTP ${r.status}`);
        if (emittedAny) throw new Error(`${model} continuation failed after partial output (HTTP ${r.status})`);
        break;
      }
      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let responseText = '';
      const processLine = (line: string) => {
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trimStart();
        if (!data || data === '[DONE]') return;
        try {
          const event = JSON.parse(data);
          const choice = event.choices?.[0];
          finishReason = choice?.finish_reason ?? finishReason;
          const text = choice?.delta?.content ?? '';
          if (text) { sent = true; emittedAny = true; responseText += text; onText(text); }
        } catch { /* Ignore malformed provider events. */ }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) processLine(line.endsWith('\r') ? line.slice(0, -1) : line);
      }
      buf += dec.decode();
      if (buf) processLine(buf.endsWith('\r') ? buf.slice(0, -1) : buf);
      if (!sent) {
        if (emittedAny) throw new Error(`${model} continuation returned no content`);
        errs.push(`${model} empty`);
        break;
      }
      if (!finishReason) throw new Error(`${model} stream ended without a finish reason`);
      if (finishReason !== 'length') return { model, finishReason };
      if (jsonMode) throw new Error(`${model} JSON output reached the token limit; partial JSON cannot be safely continued`);
      if (continuation === 2) throw new Error(`${model} reached the output limit after two continuations`);
      conversation = [
        ...conversation,
        { role: 'assistant', content: responseText },
        { role: 'user', content: 'Continue exactly where you stopped. Do not repeat anything or add a preamble.' },
      ];
      sent = false;
      responseText = '';
      }
      if (emittedAny) throw new Error(`${model} continuation did not complete`);
      errs.push(`${model} empty`);
    } catch (e) {
      if (emittedAny) throw e; // never mix two models' text after any visible output
      errs.push(`${model} ${(e as Error).message}`);
    }
  }
  throw new Error(errs.join(' | '));
}
