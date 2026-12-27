// Groq is the fallback tutor provider. Keep its prompt within the account's
// organization-level token budget while reserving lesson-critical context.
export interface Turn { role: string; parts: { text: string }[] }
export interface GroqPriorityBlock { kind: "lesson_state" | "student_profile" | "course_material" | "memory"; text: string }
export interface GroqSystemMetrics { coreChars: number; priorityChars: number; suffixChars: number; droppedChars: number }
const MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
const SYSTEM_HEAD = 8_000;
const SYSTEM_TAIL = 2_000;
const HISTORY = 3_000;
export const GROQ_SYSTEM_BUDGET_DEFAULT = 12_000;
const PRIORITY_CAPS: Record<GroqPriorityBlock["kind"], number> = {
  lesson_state: 3_500, student_profile: 600, course_material: 6_000, memory: 600,
};

function trimOldestTranscript(text: string, cap: number): string {
  if (text.length <= cap) return text;
  const markers = [
    "ACTUAL CONTENT ALREADY TAUGHT IN THIS BLOCK",
    "Taught material from this block (authoritative scope):",
  ];
  const marker = markers.find((candidate) => text.includes(candidate));
  const at = marker ? text.indexOf(marker) : -1;
  if (!marker || at < 0) return text.slice(0, cap);
  const head = text.slice(0, at);
  const transcript = text.slice(at + marker.length);
  const prefix = head + marker + "\n[earlier teaching omitted]\n";
  const keep = Math.max(0, cap - prefix.length);
  return prefix.slice(0, cap) + transcript.slice(-keep);
}

function capPriority(block: GroqPriorityBlock): string {
  const cap = PRIORITY_CAPS[block.kind];
  return block.kind === "lesson_state" ? trimOldestTranscript(block.text, cap) : block.text.slice(0, cap);
}

export function buildGroqSystem(
  core: string,
  priority: GroqPriorityBlock[] = [],
  suffix = "",
  budget = GROQ_SYSTEM_BUDGET_DEFAULT,
): { system: string; metrics: GroqSystemMetrics } {
  const safeBudget = Math.max(5_000, Math.floor(budget));
  const safeSuffix = suffix.slice(-800);
  const capped = priority.map(block => ({ ...block, text: capPriority(block) }));
  const separatorCost = 2 * (capped.length + (safeSuffix ? 1 : 0));
  // Keep a small core-rule reserve. If a deployment has a lower configured
  // budget, trim memory first and lesson state second; the selected card stays
  // intact whenever the card itself fits within the remaining budget.
  const priorityBudget = Math.max(0, safeBudget - safeSuffix.length - separatorCost - Math.min(2_000, Math.max(0, safeBudget - safeSuffix.length - separatorCost)));
  let priorityChars = capped.reduce((n, block) => n + block.text.length, 0);
  let excess = Math.max(0, priorityChars - priorityBudget);
  // Legacy requests keep their established trim order. When student profile is
  // present, preserve it ahead of course material as Task E requires.
  const trimOrder: GroqPriorityBlock["kind"][] = capped.some(block => block.kind === "student_profile")
    ? ["memory", "course_material", "student_profile", "lesson_state"]
    : ["memory", "lesson_state", "course_material"];
  for (const kind of trimOrder) {
    for (const block of capped.filter(item => item.kind === kind)) {
      if (!excess) break;
      const remove = Math.min(excess, block.text.length);
      block.text = block.text.slice(0, block.text.length - remove);
      excess -= remove;
    }
    if (!excess) break;
  }
  const priorityText = capped.map(block => block.text);
  priorityChars = priorityText.reduce((n, value) => n + value.length, 0);
  const priorityDropped = priority.reduce((total, block, index) => total + Math.max(0, block.text.length - priorityText[index].length), 0);
  const suffixChars = safeSuffix.length;
  const coreBudget = Math.max(0, safeBudget - priorityChars - suffixChars - separatorCost);
  const coreText = core.length <= coreBudget
    ? core
    : coreBudget <= 7
      ? core.slice(0, coreBudget)
      : core.slice(0, Math.floor((coreBudget - 7) * 0.7)) + "\n[...]\n" + core.slice(-(coreBudget - Math.floor((coreBudget - 7) * 0.7) - 7));
  const system = [coreText, ...priorityText, safeSuffix].filter(Boolean).join("\n\n");
  return {
    system,
    metrics: {
      coreChars: coreText.length,
      priorityChars,
      suffixChars,
      droppedChars: Math.max(0, core.length - coreText.length) + priorityDropped,
    },
  };
}

export function groqMessages(
  system: string,
  contents: Turn[],
  priority: GroqPriorityBlock[] = [],
  suffix = "",
  budget = GROQ_SYSTEM_BUDGET_DEFAULT,
) {
  const built = priority.length || suffix
    ? buildGroqSystem(system, priority, suffix, budget)
    : { system: system.length > SYSTEM_HEAD + SYSTEM_TAIL
        ? system.slice(0, SYSTEM_HEAD) + "\n[...]\n" + system.slice(-SYSTEM_TAIL)
        : system,
      metrics: {
        coreChars: Math.min(system.length, SYSTEM_HEAD + SYSTEM_TAIL + 7),
        priorityChars: 0,
        suffixChars: 0,
        droppedChars: Math.max(0, system.length - SYSTEM_HEAD - SYSTEM_TAIL),
      },
    };
  const history: { role: string; content: string }[] = [];
  let left = HISTORY;
  for (let i = contents.length - 1; i >= 0 && left > 0; i--) {
    const content = contents[i].parts.map(p => p.text).join(' ').slice(0, left);
    left -= content.length;
    history.unshift({ role: contents[i].role === 'model' ? 'assistant' : 'user', content });
  }
  return { messages: [{ role: "system", content: built.system }, ...history], metrics: built.metrics };
}

export interface GroqCallLog {
  model: string;
  systemPrompt: string;
  contents: unknown;
  output: string;
  finishReason: string | null;
  ttftMs: number | null;
  totalMs: number;
  outcome: "ok" | "failed" | "truncated";
  error: string | null;
}

/** Streams a reply through onText. Throws if neither model produced anything. */
export async function streamGroq(
  key: string, system: string, contents: Turn[], onText: (t: string) => void,
  jsonMode = false, priority: GroqPriorityBlock[] = [], suffix = "",
  onCall?: (record: GroqCallLog) => void,
): Promise<{ model: string; finishReason: string | null; systemMetrics: GroqSystemMetrics }> {
  const errs: string[] = [];
  let configuredBudget = GROQ_SYSTEM_BUDGET_DEFAULT;
  try {
    configuredBudget = Number(Deno.env.get("GROQ_SYSTEM_BUDGET") ?? GROQ_SYSTEM_BUDGET_DEFAULT);
  } catch {
    // Unit tests run without environment permissions; production Edge Functions have them.
  }
  const built = groqMessages(system, contents, priority, suffix, configuredBudget);
  console.log(`[tutor-v2] groq system core=${built.metrics.coreChars} priority=${built.metrics.priorityChars} suffix=${built.metrics.suffixChars} dropped=${built.metrics.droppedChars}`);
  priority.forEach((block, index) => {
    if (block.text.length > PRIORITY_CAPS[block.kind]) console.warn(`[tutor-v2] groq priority block index=${index} kind=${block.kind} trimmed`);
  });
  for (const model of MODELS) {
    let emittedAny = false;
    let conversation = built.messages;
    for (let continuation = 0; continuation <= 2; continuation++) {
      const startedAt = Date.now();
      let firstTokenAt: number | null = null;
      let responseText = "";
      let finishReason: string | null = null;
      let logged = false;
      const report = (outcome: GroqCallLog["outcome"], error: string | null = null) => {
        if (logged || !onCall) return;
        logged = true;
        onCall({
          model,
          systemPrompt: typeof conversation[0]?.content === "string" ? conversation[0].content : built.messages[0].content,
          contents: conversation,
          output: responseText,
          finishReason,
          ttftMs: firstTokenAt === null ? null : firstTokenAt - startedAt,
          totalMs: Date.now() - startedAt,
          outcome,
          error,
        });
      };
      try {
        const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model, messages: conversation, stream: true,
            max_completion_tokens: 3000, temperature: 0.4, reasoning_effort: "low", include_reasoning: false,
            ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
          }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) {
          const error = `${model} HTTP ${r.status}`;
          report("failed", error);
          errs.push(error);
          if (r.status === 429) throw new Error(`GROQ_RATE_LIMITED: ${model} continuation failed after partial output (HTTP 429)`);
          if (emittedAny) throw new Error(`${model} continuation failed after partial output (HTTP ${r.status})`);
          break;
        }
        const reader = r.body!.getReader();
        const dec = new TextDecoder();
        let buf = "";
        const processLine = (line: string) => {
          if (!line.startsWith("data:")) return;
          const data = line.slice(5).trimStart();
          if (!data || data === "[DONE]") return;
          try {
            const event = JSON.parse(data), choice = event.choices?.[0];
            finishReason = choice?.finish_reason ?? finishReason;
            const text = choice?.delta?.content ?? "";
            if (text) {
              if (firstTokenAt === null) firstTokenAt = Date.now();
              emittedAny = true;
              responseText += text;
              onText(text);
            }
          } catch {
            // Ignore malformed provider events; a missing finish reason fails closed below.
          }
        };
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) processLine(line.endsWith("\r") ? line.slice(0, -1) : line);
        }
        buf += dec.decode();
        if (buf) processLine(buf.endsWith("\r") ? buf.slice(0, -1) : buf);
        if (!responseText) {
          report("failed", `${model} returned no content`);
          errs.push(`${model} empty`);
          break;
        }
        if (!finishReason) {
          report("failed", `${model} stream ended without a finish reason`);
          throw new Error(`${model} stream ended without a finish reason`);
        }
        if (finishReason === "length") {
          report("truncated", `${model} output reached the token limit`);
          if (jsonMode) throw new Error(`${model} JSON output reached the token limit; partial JSON cannot be safely continued`);
          if (continuation === 2) throw new Error(`${model} reached the output limit after two continuations`);
          conversation = [
            ...conversation,
            { role: "assistant", content: responseText },
            { role: "user", content: "Continue exactly where you stopped. Do not repeat anything or add a preamble." },
          ];
          continue;
        }
        report("ok");
        return { model, finishReason, systemMetrics: built.metrics };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        report("failed", message);
        if (message.includes("GROQ_RATE_LIMITED")) throw error;
        if (emittedAny) throw error;
        errs.push(`${model} ${message}`);
        break;
      }
    }
    if (emittedAny) throw new Error(`${model} continuation did not complete`);
  }
  throw new Error(errs.join(" | ") || "Groq attempts failed");
}
