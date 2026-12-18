import { composeGeminiSystem } from "../tutor-v2/provider-order.ts";

export interface NimTurn {
  role: string;
  parts: { text: string }[];
}
export interface NimPriorityBlock {
  kind: "lesson_state" | "course_material" | "memory";
  text: string;
}
export interface NimResult {
  model: string;
  finishReason: string;
}

const ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const FIRST_TOKEN_MS = 8_000;
const SILENCE_MS = 30_000;
const HISTORY_CHARS = 3_000;
export const NIM_SYSTEM_BUDGET_DEFAULT = 24_000;
let nimCooldownUntil = 0;
let cooldownLogged = false;

function trimCoreMiddle(core: string, cap: number): string {
  if (core.length <= cap) return core;
  const marker = "\n[...middle of core instructions omitted to fit NIM system budget...]\n";
  const remaining = Math.max(0, cap - marker.length);
  const head = Math.ceil(remaining * 0.6);
  const tail = remaining - head;
  return core.slice(0, head) + marker.slice(0, cap - head - tail) + (tail ? core.slice(-tail) : "");
}

export function buildNimSystem(
  core: string,
  priority: NimPriorityBlock[] = [],
  suffix = "",
  budget = NIM_SYSTEM_BUDGET_DEFAULT,
): string {
  const safeBudget = Math.max(1_000, Math.floor(budget));
  const priorityText = priority.map((block) => block.text);
  const protectedText = [...priorityText, suffix].filter(Boolean);
  const protectedChars = protectedText.reduce((sum, value) => sum + value.length, 0)
    + Math.max(0, protectedText.length - 1) * 2;
  if (protectedChars > safeBudget) {
    throw new Error("NIM_SYSTEM_BUDGET_EXCEEDED: priority blocks and suffix exceed the configured budget");
  }
  const coreBudget = Math.max(0, safeBudget - protectedChars - (protectedText.length ? 2 : 0));
  const safeCore = trimCoreMiddle(core, coreBudget);
  return composeGeminiSystem(safeCore, priority, suffix);
}

function nimMessages(system: string, contents: NimTurn[]) {
  const messages: { role: string; content: string }[] = [
    { role: "system", content: system },
  ];
  let remaining = HISTORY_CHARS;
  const history: { role: string; content: string }[] = [];
  for (let i = contents.length - 1; i >= 0 && remaining > 0; i--) {
    const content = contents[i].parts.map((part) => part.text).join(" ").slice(0, remaining);
    remaining -= content.length;
    history.unshift({
      role: contents[i].role === "model" || contents[i].role === "assistant"
        ? "assistant"
        : "user",
      content,
    });
  }
  messages.push(...history);
  return messages;
}

function readBudget(): number {
  try {
    const configured = Number(Deno.env.get("NIM_SYSTEM_BUDGET") ?? NIM_SYSTEM_BUDGET_DEFAULT);
    return Number.isFinite(configured) && configured > 0
      ? Math.floor(configured)
      : NIM_SYSTEM_BUDGET_DEFAULT;
  } catch {
    return NIM_SYSTEM_BUDGET_DEFAULT;
  }
}

export function nimCooldownActive(now = Date.now()): boolean {
  return now < nimCooldownUntil;
}

export function tripNimCooldown(now = Date.now()): void {
  nimCooldownUntil = now + 2 * 60_000;
  if (!cooldownLogged) {
    console.warn("[tutor-v2] NIM HTTP 429 cooldown tripped for 2 minutes");
    cooldownLogged = true;
  }
}

export function resetNimCooldownForTest(): void {
  nimCooldownUntil = 0;
  cooldownLogged = false;
}

export async function streamNim(
  keys: string[],
  system: string,
  contents: NimTurn[],
  onText: (text: string) => void,
  jsonMode = false,
  priority: NimPriorityBlock[] = [],
  suffix = "",
  kind = "teach",
): Promise<NimResult> {
  const now = Date.now();
  if (nimCooldownActive(now)) {
    throw new Error("NIM_RATE_LIMITED_COOLDOWN: NVIDIA NIM is cooling down after HTTP 429");
  }
  if (nimCooldownUntil && now >= nimCooldownUntil) {
    nimCooldownUntil = 0;
    cooldownLogged = false;
    console.info("[tutor-v2] NIM 429 cooldown reset");
  }
  const usableKeys = keys.map((key) => key.trim()).filter(Boolean).slice(0, 2);
  if (!usableKeys.length) throw new Error("NVIDIA_API_KEYS is not configured");

  const jsonInstruction = jsonMode
    ? "Return only valid JSON. Do not include markdown fences, commentary, or text outside the JSON value."
    : "";
  const effectiveSuffix = [suffix, jsonInstruction].filter(Boolean).join("\n\n");
  const builtSystem = buildNimSystem(system, priority, effectiveSuffix, readBudget());
  const baseMessages = nimMessages(builtSystem, contents);
  const errors: string[] = [];

  for (const model of MODELS) {
    for (const key of usableKeys) {
      let messages = baseMessages;
      let completeText = "";
      try {
        for (let continuation = 0; continuation <= 2; continuation++) {
          const controller = new AbortController();
          let receivedText = false;
          let timer: ReturnType<typeof setTimeout> | null = setTimeout(
            () => controller.abort(new Error("NIM first token timeout after 8000ms")),
            FIRST_TOKEN_MS,
          );
          const armSilenceTimeout = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(
              () => controller.abort(new Error("NIM stream silent for 30000ms")),
              SILENCE_MS,
            );
          };
          try {
            const response = await fetch(ENDPOINT, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${key}`,
              },
              body: JSON.stringify({
                model,
                messages,
                stream: true,
                max_tokens: 4096,
                temperature: 0.4,
                reasoning_effort: "low",
              }),
              signal: controller.signal,
            });
            if (!response.ok) {
              if (timer) clearTimeout(timer);
              if (response.status === 429) {
                tripNimCooldown();
                throw new Error(`NIM ${model} HTTP 429`);
              }
              throw new Error(`NIM ${model} HTTP ${response.status}`);
            }
            if (!response.body) throw new Error(`NIM ${model} returned an empty body`);
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            let responseText = "";
            let finishReason = "";
            const processLine = (line: string) => {
              if (!line.startsWith("data:")) return;
              const data = line.slice(5).trim();
              if (!data || data === "[DONE]") return;
              try {
                const event = JSON.parse(data);
                const choice = event.choices?.[0];
                if (typeof choice?.finish_reason === "string") {
                  finishReason = choice.finish_reason;
                }
                // Deliberately ignore reasoning, reasoning_content and all non-content fields.
                const delta = choice?.delta?.content;
                const text = typeof delta === "string" ? delta : "";
                if (text) {
                  receivedText = true;
                  armSilenceTimeout();
                  responseText += text;
                  completeText += text;
                  if (!jsonMode) onText(text);
                }
              } catch {
                // Ignore malformed provider events; a missing finish reason fails closed below.
              }
            };
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) processLine(line.endsWith("\r") ? line.slice(0, -1) : line);
            }
            buffer += decoder.decode();
            if (buffer) processLine(buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer);
            if (timer) clearTimeout(timer);
            if (!receivedText) throw new Error(`NIM ${model} returned no content`);
            if (!finishReason) throw new Error(`NIM ${model} stream ended without a finish reason`);
            if (finishReason !== "length") {
              if (jsonMode) {
                JSON.parse(completeText);
                onText(completeText);
              }
              return { model, finishReason };
            }
            if (continuation === 2) throw new Error(`NIM ${model} reached the output limit after two continuations`);
            messages = [
              ...messages,
              { role: "assistant", content: responseText },
              { role: "user", content: "Continue exactly where you stopped. Do not repeat anything or add a preamble." },
            ];
          } catch (error) {
            if (timer) clearTimeout(timer);
            throw error;
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(message);
        const status = message.match(/HTTP ([0-9]{3})/)?.[1] ??
          (message.includes("timeout") || message.includes("silent") ? "timeout" : "provider_error");
        console.warn(`[tutor-v2] nim attempt failed kind=${kind} model=${model} status=${status}`);
        // JSON is buffered until validated, so a failed JSON attempt may safely yield.
        if (completeText && !jsonMode) throw error;
        if (message.includes("HTTP 429") || message.includes("NIM_RATE_LIMITED_COOLDOWN")) {
          throw error;
        }
      }
    }
  }
  throw new Error(errors.join(" | ") || "NVIDIA NIM attempts failed");
}
