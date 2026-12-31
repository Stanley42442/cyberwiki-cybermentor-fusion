import { redactSecrets } from "./guard.ts";
import { composeGeminiSystem } from "../tutor-v2/provider-order.ts";

export interface NimTurn {
  role: string;
  parts: { text: string }[];
}
export interface NimPriorityBlock {
  kind: "lesson_state" | "student_profile" | "course_material" | "memory";
  text: string;
}
export interface NimResult {
  model: string;
  finishReason: string;
}

const ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";
// NVIDIA retires free models often (gpt-oss answers 410 since late 2026). A retired or
// rejected model falls through to the next one.
const SUPER = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const LIGHTNING = "nvidia/nemotron-3.5-lightning-30b-a3b";
// Lightning first: the student has already waited for Gemini by the time NIM is tried.
const MODELS = [LIGHTNING, SUPER];
const reasoningParams = (model: string) =>
  model === LIGHTNING ? { chat_template_kwargs: { enable_thinking: false } } : { reasoning_effort: "low" };
const FIRST_TOKEN_MS = 8_000;
const FIRST_TOKEN_BUDGET_DEFAULT_MS = 12_000;
const SILENCE_MS = 30_000;
const HISTORY_CHARS_DEFAULT = 12_000;
export const NIM_SYSTEM_BUDGET_DEFAULT = 24_000;
let nimCooldownUntil = 0;
let cooldownLogged = false;

export interface NimCallLog {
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

export interface NimStreamOptions {
  firstTokenMs?: number;
  firstTokenBudgetMs?: number;
  historyChars?: number;
  onCall?: (record: NimCallLog) => void;
}

function readPositiveEnv(name: string, fallback: number): number {
  try {
    const value = Number(Deno.env.get(name) ?? fallback);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
  } catch {
    return fallback;
  }
}

function nimErrorDetail(raw: string, keys: string[]): string {
  let detail = raw;
  try {
    const parsed = JSON.parse(raw);
    const error = parsed?.error ?? {};
    const code = typeof error.code === "string" ? error.code : "provider_error";
    const message = typeof error.message === "string" ? error.message : raw;
    detail = `${code}: ${message}`;
  } catch {
    // Keep the bounded raw response detail when NVIDIA does not return JSON.
  }
  for (const key of keys) {
    if (key) detail = detail.replaceAll(key, "[removed]");
  }
  return redactSecrets(detail).replace(/[\r\n]+/g, " ").slice(0, 160) || "unreadable provider error";
}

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

function nimMessages(system: string, contents: NimTurn[], historyLimit: number) {
  const messages: { role: string; content: string }[] = [
    { role: "system", content: system },
  ];
  let remaining = historyLimit;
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
  options: NimStreamOptions = {},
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
  const firstTokenMs = options.firstTokenMs ?? FIRST_TOKEN_MS;
  const firstTokenBudgetMs = options.firstTokenBudgetMs ??
    readPositiveEnv("NIM_FIRST_TOKEN_BUDGET_MS", FIRST_TOKEN_BUDGET_DEFAULT_MS);
  const historyLimit = options.historyChars ?? readPositiveEnv("NIM_HISTORY_CHARS", HISTORY_CHARS_DEFAULT);
  const firstTokenDeadline = Date.now() + firstTokenBudgetMs;
  let firstTokenReceived = false;

  const jsonInstruction = jsonMode
    ? "Return only valid JSON. Do not include markdown fences, commentary, or text outside the JSON value."
    : "";
  const effectiveSuffix = [suffix, jsonInstruction].filter(Boolean).join("\n\n");
  const builtSystem = buildNimSystem(system, priority, effectiveSuffix, readBudget());
  const baseMessages = nimMessages(builtSystem, contents, historyLimit);
  const errors: string[] = [];

  for (const model of MODELS) {
    for (const key of usableKeys) {
      let messages = baseMessages;
      let completeText = "";
      let activeCall: {
        startedAt: number;
        messages: { role: string; content: string }[];
        responseText: string;
        finishReason: string | null;
        firstTokenAt: number | null;
        logged: boolean;
      } | null = null;
      const reportCall = (outcome: NimCallLog["outcome"], error: string | null = null) => {
        if (!activeCall || activeCall.logged || !options.onCall) return;
        activeCall.logged = true;
        options.onCall({
          model,
          systemPrompt: activeCall.messages[0]?.content ?? builtSystem,
          contents: activeCall.messages,
          output: activeCall.responseText,
          finishReason: activeCall.finishReason,
          ttftMs: activeCall.firstTokenAt === null ? null : activeCall.firstTokenAt - activeCall.startedAt,
          totalMs: Date.now() - activeCall.startedAt,
          outcome,
          error,
        });
      };
      try {
        for (let continuation = 0; continuation <= 2; continuation++) {
          activeCall = {
            startedAt: Date.now(),
            messages,
            responseText: "",
            finishReason: null,
            firstTokenAt: null,
            logged: false,
          };
          const controller = new AbortController();
          let receivedText = false;
          let timer: ReturnType<typeof setTimeout> | null = null;
          const armSilenceTimeout = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(
              () => controller.abort(new Error("NIM stream silent for 30000ms")),
              SILENCE_MS,
            );
          };
          const armFirstTokenTimeout = () => {
            if (timer) clearTimeout(timer);
            if (firstTokenReceived) {
              armSilenceTimeout();
              return;
            }
            const remaining = firstTokenDeadline - Date.now();
            if (remaining <= 0) {
              controller.abort(new Error("NIM_FIRST_TOKEN_BUDGET_EXHAUSTED"));
              return;
            }
            timer = setTimeout(
              () => controller.abort(new Error(
                Date.now() >= firstTokenDeadline
                  ? "NIM_FIRST_TOKEN_BUDGET_EXHAUSTED"
                  : "NIM first token timeout",
              )),
              Math.min(firstTokenMs, remaining),
            );
          };
          if (firstTokenReceived) armSilenceTimeout();
          else armFirstTokenTimeout();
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
                // The two models take different reasoning switches, and Lightning rejects unknown fields.
                ...reasoningParams(model),
              }),
              signal: controller.signal,
            });
            if (!response.ok) {
              if (timer) clearTimeout(timer);
              reportCall("failed", `NIM ${model} HTTP ${response.status}`);
              if (response.status === 429) {
                tripNimCooldown();
                throw new Error(`NIM ${model} HTTP 429`);
              }
              const detail = response.status === 400 ? nimErrorDetail(await response.text(), usableKeys) : "";
              throw new Error(`NIM ${model} HTTP ${response.status}${detail ? ` detail=${detail}` : ""}`);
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
                  activeCall!.finishReason = finishReason;
                }
                // Deliberately ignore reasoning, reasoning_content and all non-content fields.
                const delta = choice?.delta;
                const reasoning = typeof delta?.reasoning_content === "string"
                  ? delta.reasoning_content
                  : typeof delta?.reasoning === "string" ? delta.reasoning : "";
                if (reasoning && !firstTokenReceived) armFirstTokenTimeout();
                const content = delta?.content;
                const text = typeof content === "string" ? content : "";
                if (text) {
                  receivedText = true;
                  if (activeCall!.firstTokenAt === null) activeCall!.firstTokenAt = Date.now();
                  firstTokenReceived = true;
                  armSilenceTimeout();
                  responseText += text;
                  activeCall!.responseText = responseText;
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
              reportCall("ok");
              return { model, finishReason };
            }
            reportCall("truncated", `NIM ${model} output reached the token limit`);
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
        reportCall("failed", message);
        errors.push(message);
        const status = message.match(/HTTP ([0-9]{3})/)?.[1] ??
          (message.includes("timeout") || message.includes("silent") ? "timeout" : "provider_error");
        const detail = message.match(/ detail=(.*)$/)?.[1];
        console.warn(`[tutor-v2] nim attempt failed kind=${kind} model=${model} status=${status}${detail ? ` detail=${detail.slice(0, 160)}` : ""}`);
        if (message.includes("NIM_FIRST_TOKEN_BUDGET_EXHAUSTED")) throw error;
        if (status === "401" || status === "403") throw error;
        // The model itself is unusable: another key will not help.
        if (status === "400" || status === "404" || status === "410") break;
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
